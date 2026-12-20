const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Merge = require('./core/merge');
const AICards = require('./core/aicards');
const McpApi = require('./core/mcpapi');

const SYNC_SUBDIR = 'Karteikarten-Sync';
let win;
let config;
let state;
let writeQueue = Promise.resolve();

const userFile = name => path.join(app.getPath('userData'), name);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

// Erst temporär schreiben, dann umbenennen: bei Absturz bleibt die alte Datei heil.
function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function queue(fn) {
  writeQueue = writeQueue.then(fn, fn);
  return writeQueue;
}

function backup() {
  const dir = userFile('backups');
  const file = path.join(dir, 'daten-' + new Date().toISOString().slice(0, 10) + '.json');
  if (fs.existsSync(file) || !fs.existsSync(userFile('data.json'))) return;
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(userFile('data.json'), file);
  const old = fs.readdirSync(dir).filter(f => f.startsWith('daten-')).sort().reverse().slice(14);
  for (const f of old) fs.unlinkSync(path.join(dir, f));
}

function saveConfig() { writeJsonAtomic(userFile('config.json'), config); }

function saveState(next) {
  state = Merge.validate(next);
  return queue(() => { backup(); writeJsonAtomic(userFile('data.json'), state); });
}

// Jedes Gerät schreibt nur seine eigene Datei in den Sync-Ordner und liest die der anderen.
// So überschreiben sich Geräte nie gegenseitig, auch nicht über OneDrive/Dropbox/Syncthing.
function runSync() {
  return queue(() => {
    if (!config.syncFolder) return { ok: false, error: 'Kein Sync-Ordner gewählt' };
    const dir = path.join(config.syncFolder, SYNC_SUBDIR);
    if (!fs.existsSync(config.syncFolder)) return { ok: false, error: 'Sync-Ordner nicht erreichbar' };
    fs.mkdirSync(dir, { recursive: true });
    const devices = [];
    const problems = [];
    let merged = state;
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) {
      if (f === config.deviceId + '.json') continue;
      try {
        const remote = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        merged = Merge.merge(merged, Merge.validate(remote.state));
        devices.push({ name: remote.deviceName || f, writtenAt: remote.writtenAt });
      } catch (e) {
        problems.push(f + ': ' + e.message); // z. B. Datei wird gerade noch hochgeladen
      }
    }
    state = merged;
    backup();
    writeJsonAtomic(userFile('data.json'), state);
    writeJsonAtomic(path.join(dir, config.deviceId + '.json'), { deviceName: config.deviceName, writtenAt: Date.now(), state });
    config.lastSync = Date.now();
    saveConfig();
    return { ok: true, state, devices, problems, lastSync: config.lastSync };
  });
}


const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const MAX_FILE = 25 * 1024 * 1024;
const MAX_CHARS = 60000; // shortcut: Obergrenze pro Import, damit das Gratis-Kontingent nicht leerläuft

async function readSource(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (fs.statSync(file).size > MAX_FILE) throw new Error('Datei zu groß (max. 25 MB)');
  const buf = fs.readFileSync(file);
  if (ext in IMG_MIME) return { image: 'data:' + IMG_MIME[ext] + ';base64,' + buf.toString('base64') };
  if (ext === 'docx') return { text: (await require('mammoth').extractRawText({ buffer: buf })).value };
  if (ext === 'pdf') {
    const { extractText, getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(buf));
    return { text: (await extractText(pdf, { mergePages: true })).text }; // shortcut: Scan-PDFs ohne Text als Bilder hochladen
  }
  return { text: buf.toString('utf8') };
}

async function askModel(content) {
  const ai = config.ai || {};
  const base = (ai.url || 'http://localhost:3001/v1').replace(/\/+$/, '');
  const res = await fetch(base + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ai.key ? { Authorization: 'Bearer ' + ai.key } : {}) },
    body: JSON.stringify({ model: ai.model || 'auto', messages: [{ role: 'system', content: AICards.SYSTEM }, { role: 'user', content }] }),
    signal: AbortSignal.timeout(180000),
  }).catch(e => {
    if (e.name === 'TimeoutError') throw new Error('KI-Server antwortet nicht (Zeitlimit)');
    throw new Error('KI-Server unter ' + base + ' nicht erreichbar (' + ((e.cause && e.cause.code) || e.message) + '). Läuft FreeLLMAPI? URL in Einstellungen → KI-Import prüfen.');
  });
  if (!res.ok) throw new Error('KI-Server: HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const j = await res.json();
  return AICards.parseCards(j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content || '');
}

async function aiGenerate() {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF, Word, Bilder, Text', extensions: ['pdf', 'docx', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'md'] }] });
  if (r.canceled) return null;
  const progress = (done, total, label) => win.webContents.send('ai:progress', { done, total, label });
  const problems = [];
  const jobs = [];
  let budget = MAX_CHARS;
  progress(0, 0, 'Dateien lesen …');
  for (const file of r.filePaths) {
    const name = path.basename(file);
    try {
      const src = await readSource(file);
      if (src.image) jobs.push({ name, content: [{ type: 'text', text: 'Erstelle Karteikarten aus diesem Bild.' }, { type: 'image_url', image_url: { url: src.image } }] });
      else {
        const parts = AICards.chunk(src.text.slice(0, Math.max(0, budget)));
        if (!parts.length) throw new Error('kein Text gefunden');
        budget -= src.text.length;
        parts.forEach((t, i) => jobs.push({ name: name + (parts.length > 1 ? ' (' + (i + 1) + '/' + parts.length + ')' : ''), content: 'Material:\n\n' + t }));
      }
    } catch (e) { problems.push(name + ': ' + e.message); }
  }
  const cards = [];
  for (let i = 0; i < jobs.length; i++) {
    progress(i, jobs.length, jobs[i].name);
    try { cards.push(...await askModel(jobs[i].content)); } catch (e) { problems.push(e.message); if (/nicht erreichbar/.test(e.message)) break; }
  }
  progress(jobs.length, jobs.length, 'Fertig');
  const seen = new Set();
  return { name: path.basename(r.filePaths[0]).replace(/\.[^.]+$/, ''), problems: [...new Set(problems)], cards: cards.filter(c => !seen.has(c.front.toLowerCase()) && seen.add(c.front.toLowerCase())) };
}

// Auto-Update über GitHub Releases ("latest"). Portable-Version kann sich nicht selbst ersetzen.
function startUpdater() {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_DIR) return;
  const { autoUpdater } = require('electron-updater');
  autoUpdater.on('update-downloaded', info => {
    dialog.showMessageBox(win, { type: 'info', message: 'Neue Version ' + info.version + ' ist bereit.', buttons: ['Jetzt neu starten', 'Später'], defaultId: 0 })
      .then(r => { if (r.response === 0) autoUpdater.quitAndInstall(); }); // "Später": wird beim Beenden installiert
  });
  autoUpdater.on('error', e => console.error('Update:', e.message));
  autoUpdater.checkForUpdates().catch(() => {});
}

// Lokaler MCP-Server (nur 127.0.0.1, Token nötig): Claude kann Decks/Karten lesen und anlegen.
const MCP_PORT = 38765;
function startMcp() {
  const http = require('http');
  http.createServer((req, res) => {
    const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(body ? JSON.stringify(body) : ''); };
    if (req.headers.authorization !== 'Bearer ' + config.mcpToken) return send(401, { error: 'Token falsch' });
    if (req.method !== 'POST' || req.url !== '/mcp') return send(405, { error: 'Nur POST /mcp' });
    let body = '';
    req.on('data', d => { body += d; if (body.length > 5e6) req.destroy(); });
    req.on('end', () => queue(() => {
      let msg;
      try { msg = JSON.parse(body); } catch { return send(400, { error: 'JSON ungültig' }); }
      if (Array.isArray(msg)) return send(400, { error: 'Batch nicht unterstützt' });
      const r = McpApi.handle(state, msg, { now: Date.now(), uid: () => crypto.randomUUID() });
      if (r.state !== state) {
        state = Merge.validate(r.state);
        backup();
        writeJsonAtomic(userFile('data.json'), state);
        if (win && !win.isDestroyed()) win.webContents.send('data:changed', state);
      }
      r.response ? send(200, r.response) : send(202);
    }));
  }).on('error', e => console.error('MCP-Port belegt:', e.message)).listen(MCP_PORT, '127.0.0.1');
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600,
    title: 'Karteikarten',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  config = readJson(userFile('config.json'), {});
  if (!config.deviceId) {
    config.deviceId = crypto.randomUUID();
    config.deviceName = require('os').hostname();
    saveConfig();
  }
  if (!config.mcpToken) { config.mcpToken = crypto.randomBytes(24).toString('hex'); saveConfig(); }
  state = Object.assign(Merge.emptyState(), readJson(userFile('data.json'), Merge.emptyState()));

  ipcMain.handle('data:load', () => ({ state, config }));
  ipcMain.handle('data:save', (_e, next) => saveState(next).then(() => true));
  ipcMain.handle('sync:run', () => runSync());
  ipcMain.handle('sync:choose', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Sync-Ordner wählen (z. B. in OneDrive)', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled) return config;
    config.syncFolder = r.filePaths[0];
    saveConfig();
    return config;
  });
  ipcMain.handle('sync:clear', () => { delete config.syncFolder; saveConfig(); return config; });
  ipcMain.handle('config:set', (_e, patch) => {
    for (const k of ['deviceName', 'theme']) if (k in patch) config[k] = String(patch[k]).slice(0, 80);
    if (patch.ai) config.ai = { url: String(patch.ai.url || '').slice(0, 200), key: String(patch.ai.key || '').slice(0, 300), model: String(patch.ai.model || '').slice(0, 100) };
    if ('typeAnswer' in patch) config.typeAnswer = !!patch.typeAnswer;
    saveConfig();
    return config;
  });
  ipcMain.handle('file:export', async (_e, { content, name, ext }) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled) return false;
    fs.writeFileSync(r.filePath, content, 'utf8');
    return true;
  });
  ipcMain.handle('file:import', async (_e, { exts }) => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Dateien', extensions: exts }] });
    if (r.canceled) return null;
    return { name: path.basename(r.filePaths[0]), content: fs.readFileSync(r.filePaths[0], 'utf8') };
  });
  ipcMain.handle('ai:generate', () => aiGenerate().catch(e => ({ cards: [], problems: [e.message] })));
  ipcMain.handle('folder:open', () => shell.openPath(app.getPath('userData')));

  createWindow();
  startMcp();
  startUpdater();
});

// Beim Beenden noch einmal synchronisieren, damit andere Geräte den letzten Stand sehen.
let quitting = false;
app.on('before-quit', e => {
  if (quitting || !config || !config.syncFolder) return;
  e.preventDefault();
  quitting = true;
  runSync().catch(() => {}).finally(() => app.quit());
});
app.on('window-all-closed', () => app.quit());
