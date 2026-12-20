/* global SRS, Model, Stats, Merge, CSV, Charts */
const $ = sel => document.querySelector(sel);
const esc = Charts.esc;
const uid = () => crypto.randomUUID();

let S;          // Datenstand (wird gespeichert und synchronisiert)
let config;     // Geräte-Einstellungen (nur lokal)
let view = 'home';
let ui = { deckId: null, search: '', tag: '', status: '', selected: new Set(), statDeck: '', statDays: 30 };
let session = null;
let syncing = false;

// ---------- Hilfen ----------
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}

// Einfache Formatierung: **fett**, *kursiv*, `code`, Zeilenumbruch
function rich(text) {
  return esc(text)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\*(.+?)\*/g, '<i>$1</i>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br>');
}
const plain = t => t.replace(/[*`]/g, '').replace(/\s+/g, ' ').trim();
const pct = v => v == null ? '–' : Math.round(v * 100) + ' %';
const num = v => v.toLocaleString('de-DE');

async function commit() {
  try { await window.api.save(S); } catch (e) { toast('Speichern fehlgeschlagen: ' + e.message); }
  scheduleSync();
}

function touch(obj) { obj.updatedAt = Date.now(); return obj; }

function deckOptions(selected, withAll) {
  const decks = Model.liveDecks(S).map(d => ({ id: d.id, name: Model.deckPath(S, d.id) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
  return (withAll ? `<option value="">Alle Decks</option>` : '') + decks.map(d => `<option value="${d.id}" ${d.id === selected ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
}

function allTags() {
  const t = new Set();
  for (const c of Object.values(S.cards)) if (!c.deleted) (c.tags || []).forEach(x => t.add(x));
  return [...t].sort((a, b) => a.localeCompare(b, 'de'));
}

// ---------- Sync ----------
let syncTimer;
function scheduleSync() {
  if (!config.syncFolder) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, 15000);
}

async function sync(manual) {
  if (!config.syncFolder || syncing) return;
  syncing = true;
  renderSyncStatus('Synchronisiere …');
  try {
    const r = await window.api.sync();
    if (!r.ok) { renderSyncStatus(r.error); if (manual) toast(r.error); return; }
    // Was während des Syncs lokal geändert wurde, bleibt erhalten (Merge ist reihenfolgeunabhängig).
    const before = JSON.stringify(S);
    const merged = Merge.merge(S, r.state);
    const changedLocally = JSON.stringify(merged) !== JSON.stringify(r.state);
    S = merged;
    if (changedLocally) await window.api.save(S);
    config.lastSync = r.lastSync;
    config.devices = r.devices;
    renderSyncStatus();
    if (r.problems.length) toast('Sync: ' + r.problems.length + ' Datei(en) übersprungen');
    else if (manual) toast('Synchronisiert mit ' + r.devices.length + ' anderen Gerät(en)');
    if (JSON.stringify(S) !== before && !session) render();
  } catch (e) {
    renderSyncStatus('Sync-Fehler');
    if (manual) toast('Sync-Fehler: ' + e.message);
  } finally {
    syncing = false;
  }
}

function renderSyncStatus(msg) {
  const el = $('#syncStatus');
  if (!config.syncFolder) { el.textContent = 'Sync aus'; return; }
  el.textContent = msg || ('Sync: ' + (config.lastSync ? new Date(config.lastSync).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : 'noch nie'));
}

// ---------- Navigation ----------
function go(v) {
  if (session && v !== 'study') endSession(true);
  view = v;
  document.querySelectorAll('aside nav button').forEach(b => b.classList.toggle('active', b.dataset.view === v));
  render();
}

function render() {
  const main = $('#main');
  if (view === 'home') main.innerHTML = homeView();
  else if (view === 'cards') main.innerHTML = cardsView();
  else if (view === 'stats') main.innerHTML = statsView();
  else if (view === 'settings') main.innerHTML = settingsView();
  else if (view === 'study') main.innerHTML = studyView();
}

// ---------- Übersicht ----------
function deckCounts(deckId, now) {
  const q = Model.buildQueue(S, deckId ? Model.deckDescendants(S, deckId) : null, now);
  return { neu: q.fresh.length, lernen: q.learn.length, faellig: q.review.length };
}

function homeView() {
  const now = Date.now();
  const st = Stats.compute(S, { now, days: 1 });
  const decks = Model.liveDecks(S);
  const rows = [];
  const walk = (parentId, depth) => {
    decks.filter(d => (d.parentId || null) === parentId).sort((a, b) => a.name.localeCompare(b.name, 'de')).forEach(d => {
      const c = deckCounts(d.id, now);
      rows.push(`<tr><td>${'&nbsp;'.repeat(depth * 5)}${esc(d.name)}</td><td class="num">${c.neu}</td><td class="num">${c.lernen}</td><td class="num">${c.faellig}</td>
        <td><div class="row"><button class="primary" data-act="study" data-deck="${d.id}" ${c.neu + c.lernen + c.faellig ? '' : 'disabled'}>Lernen</button><button data-act="cram" data-deck="${d.id}">Pauken</button></div></td></tr>`);
      walk(d.id, depth + 1);
    });
  };
  walk(null, 0);
  const all = deckCounts(null, now);
  return `<h2>Übersicht</h2>
    <div class="kpis">
      <div class="kpi"><div class="v">${all.faellig + all.lernen}</div><div class="l">heute fällig</div></div>
      <div class="kpi"><div class="v">${all.neu}</div><div class="l">neue Karten heute</div></div>
      <div class="kpi"><div class="v">${st.reviewsToday}</div><div class="l">heute gelernt</div></div>
      <div class="kpi"><div class="v">${st.streak}</div><div class="l">Tage in Folge</div></div>
      <div class="kpi"><div class="v">${num(st.counts.total)}</div><div class="l">Abfragen gesamt</div></div>
    </div>
    <div class="row" style="margin:16px 0"><button class="primary" data-act="study" data-deck="" ${all.neu + all.lernen + all.faellig ? '' : 'disabled'}>Alle Decks lernen</button><button data-act="newDeck">Neues Deck</button><button data-act="newCard">Neue Karte</button></div>
    ${decks.length ? `<table><tr><th>Deck</th><th class="num">Neu</th><th class="num">Lernen</th><th class="num">Fällig</th><th></th></tr>${rows.join('')}</table>`
      : `<div class="card-box">Noch keine Decks. Lege ein Deck an oder importiere eine CSV-Datei unter <b>Karten</b>.</div>`}`;
}

// ---------- Lernen ----------
function startSession(deckId, cram) {
  const deckIds = deckId ? Model.deckDescendants(S, deckId) : null;
  const now = Date.now();
  let items;
  if (cram) {
    items = Model.buildItems(S, deckIds).filter(i => !i.suspended);
    for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
  } else {
    const q = Model.buildQueue(S, deckIds, now);
    // Wiederholungen und neue Karten abwechselnd mischen
    const mix = [];
    const r = q.review.slice(), f = q.fresh.slice();
    while (r.length || f.length) { if (r.length) mix.push(r.shift()); if (r.length) mix.push(r.shift()); if (f.length) mix.push(f.shift()); }
    items = q.learn.concat(mix);
  }
  if (!items.length) { toast('Nichts zu lernen'); return; }
  session = { deckId, deckIds, cram, queue: items.map(i => i.key), done: 0, ok: 0, ms: 0, current: null, shown: false, start: 0, typed: null, history: [], type: !!config.typeAnswer };
  view = 'study';
  nextCard();
}

function itemByKey(key) {
  const [cardId, dir] = key.split(':');
  const card = S.cards[cardId];
  if (!card || card.deleted) return null;
  const revs = Model.liveReviews(S).filter(r => r.cardId === cardId && (r.dir || 'f') === dir);
  return { key, card, dir, srs: SRS.replay(revs, S.settings) };
}

function nextCard() {
  const now = Date.now();
  if (!session.cram) {
    // Lern-Items, die noch nicht wieder dran sind, nach hinten schieben
    const ready = session.queue.findIndex(k => { const it = itemByKey(k); return it && (it.srs.state !== 'learn' || it.srs.due <= now); });
    if (ready > 0) session.queue.push(...session.queue.splice(0, ready));
  }
  while (session.queue.length && !itemByKey(session.queue[0])) session.queue.shift();
  if (!session.queue.length) { session.current = null; render(); return; }
  session.current = session.queue[0];
  session.shown = false;
  session.typed = null;
  session.start = Date.now();
  render();
  const inp = $('#typeInput');
  if (inp) inp.focus();
}

function studyView() {
  if (!session.current) {
    return `<div class="study"><h2>Geschafft!</h2><div class="card-box">
      <p>${session.done} Abfragen · ${pct(session.done ? session.ok / session.done : null)} richtig · ${Math.round(session.ms / 60000)} Min</p>
      <div class="row"><button class="primary" data-act="home">Zur Übersicht</button>${session.history.length ? '<button data-act="undo">Letzte Bewertung rückgängig</button>' : ''}</div></div></div>`;
  }
  const it = itemByKey(session.current);
  const q = it.dir === 'r' ? it.card.back : it.card.front;
  const a = it.dir === 'r' ? it.card.front : it.card.back;
  const remaining = session.queue.map(itemByKey).filter(Boolean);
  const cnt = s => remaining.filter(i => i.srs.state === s).length;
  const prev = SRS.preview(it.srs, Date.now(), S.settings);
  let typedHtml = '';
  if (session.shown && session.typed != null) {
    const ok = plain(session.typed).toLowerCase() === plain(a).toLowerCase();
    typedHtml = `<p class="${ok ? 'diff-ok' : 'diff-bad'}">Deine Antwort: ${esc(session.typed || '(leer)')} ${ok ? '✓' : '✗'}</p>`;
  }
  return `<div class="study">
    <div class="row" style="margin-bottom:12px">
      <div class="counts muted">${session.cram ? `<span>Pauken: noch ${remaining.length}</span>` : `<span>Neu ${cnt('new')}</span><span>Lernen ${cnt('learn')}</span><span>Fällig ${cnt('review')}</span>`}</div>
      <div class="spacer"></div>
      <span class="muted">${esc(Model.deckPath(S, it.card.deckId))}${it.dir === 'r' ? ' · rückwärts' : ''}</span>
      <button data-act="editCurrent" title="Karte bearbeiten (E)">Bearbeiten</button>
      ${session.history.length ? '<button data-act="undo" title="Strg+Z">Rückgängig</button>' : ''}
      <button data-act="home">Beenden</button>
    </div>
    <div class="flash"><div>${rich(q)}</div>
      ${session.shown ? `<hr><div class="answer">${rich(a)}</div>${typedHtml}` : ''}</div>
    ${session.shown ? `<div class="rate">
        ${[[1, 'Nochmal'], [2, 'Schwer'], [3, 'Gut'], [4, 'Leicht']].map(([n, l]) => `<button data-act="rate" data-r="${n}">${l} <kbd>${n}</kbd><small>${session.cram ? '' : SRS.formatSpan(prev[n])}</small></button>`).join('')}
      </div>`
      : session.type ? `<div class="row" style="margin-top:16px"><input id="typeInput" class="spacer" placeholder="Antwort eintippen, Enter zum Prüfen"><button class="primary" data-act="show">Prüfen</button></div>`
      : `<div class="row" style="margin-top:16px;justify-content:center"><button class="primary" data-act="show">Antwort zeigen <kbd>Leertaste</kbd></button></div>`}
    <p class="muted" style="text-align:center;margin-top:18px"><label style="display:inline"><input type="checkbox" id="typeToggle" ${session.type ? 'checked' : ''}> Antwort eintippen</label></p>
  </div>`;
}

function showAnswer() {
  if (!session || session.shown || !session.current) return;
  const inp = $('#typeInput');
  if (inp) session.typed = inp.value;
  session.shown = true;
  render();
}

function rate(rating) {
  if (!session || !session.shown || !session.current) return;
  const it = itemByKey(session.current);
  const now = Date.now();
  const r = {
    id: uid(), cardId: it.card.id, dir: it.dir, ts: now, updatedAt: now, rating,
    durationMs: now - session.start, prevState: it.srs.state, prevInterval: it.srs.interval,
    firstReview: it.srs.state === 'new' && !session.cram, cram: session.cram || undefined, device: config.deviceName,
  };
  S.reviews[r.id] = r;
  session.history.push({ id: r.id, key: session.current, queue: session.queue.slice(), done: session.done, ok: session.ok, ms: session.ms });
  session.done++;
  if (rating > 1) session.ok++;
  session.ms += Math.min(r.durationMs, 5 * 60 * 1000);
  session.queue.shift();
  if (session.cram) {
    if (rating === 1) session.queue.splice(Math.min(session.queue.length, 5), 0, it.key); // bald nochmal
  } else {
    const after = itemByKey(it.key);
    if (after.srs.state === 'learn' && after.srs.due <= Model.endOfDay(now)) session.queue.push(it.key);
  }
  commit();
  nextCard();
}

function undo() {
  const h = session && session.history.pop();
  if (!h) return;
  const r = S.reviews[h.id];
  if (r) { r.deleted = true; r.updatedAt = Date.now(); }
  Object.assign(session, { queue: h.queue, done: h.done, ok: h.ok, ms: h.ms });
  commit();
  nextCard();
  toast('Bewertung zurückgenommen');
}

function endSession(silent) {
  session = null;
  if (!silent) go('home');
}

// ---------- Karten ----------
function filteredCards() {
  const deckIds = ui.deckId ? Model.deckDescendants(S, ui.deckId) : null;
  const s = ui.search.toLowerCase();
  const items = Model.buildItems(S, deckIds);
  const byCard = new Map();
  for (const i of items) { if (!byCard.has(i.card.id)) byCard.set(i.card.id, []); byCard.get(i.card.id).push(i); }
  return [...byCard.values()].filter(list => {
    const c = list[0].card;
    if (s && !(c.front + ' ' + c.back + ' ' + (c.tags || []).join(' ')).toLowerCase().includes(s)) return false;
    if (ui.tag && !(c.tags || []).includes(ui.tag)) return false;
    if (ui.status === 'gesperrt') return c.suspended;
    if (ui.status === 'faellig') return list.some(i => i.srs.state !== 'new' && i.srs.due <= Model.endOfDay(Date.now()));
    if (ui.status) return list.some(i => SRS.maturity(i.srs) === ui.status);
    return true;
  }).map(list => ({ card: list[0].card, items: list }))
    .sort((a, b) => b.card.createdAt - a.card.createdAt);
}

function cardsView() {
  const decks = Model.liveDecks(S);
  const tree = [];
  const walk = (parentId, depth) => decks.filter(d => (d.parentId || null) === parentId).sort((a, b) => a.name.localeCompare(b.name, 'de')).forEach(d => {
    tree.push(`<button class="${ui.deckId === d.id ? 'active' : ''}" data-act="pickDeck" data-deck="${d.id}">${'&nbsp;'.repeat(depth * 4)}${esc(d.name)}</button>`);
    walk(d.id, depth + 1);
  });
  walk(null, 0);
  const list = filteredCards();
  const shown = list.slice(0, 500);
  for (const id of [...ui.selected]) if (!S.cards[id] || S.cards[id].deleted) ui.selected.delete(id);
  const sel = ui.selected.size;
  return `<h2>Karten</h2>
  <div class="split">
    <div class="card-box tree">
      <button class="${ui.deckId ? '' : 'active'}" data-act="pickDeck" data-deck="">Alle Decks</button>${tree.join('')}
      <div class="row" style="margin-top:12px"><button data-act="newDeck">+ Deck</button>
      ${ui.deckId ? '<button data-act="newSubDeck">+ Unterdeck</button><button data-act="renameDeck">Umbenennen</button><button class="danger" data-act="deleteDeck">Löschen</button>' : ''}</div>
    </div>
    <div>
      <div class="row" style="margin-bottom:10px">
        <input id="search" placeholder="Suchen …" value="${esc(ui.search)}">
        <select id="tagFilter"><option value="">Alle Tags</option>${allTags().map(t => `<option ${t === ui.tag ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>
        <select id="statusFilter">${[['', 'Alle Zustände'], ['neu', 'Neu'], ['lernen', 'Lernen'], ['jung', 'Jung'], ['reif', 'Reif'], ['faellig', 'Heute fällig'], ['gesperrt', 'Gesperrt']].map(([v, l]) => `<option value="${v}" ${v === ui.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <div class="spacer"></div>
        <button class="primary" data-act="newCard">Neue Karte</button>
        <button data-act="importCsv">CSV-Import</button>
        <button data-act="importAi">KI-Import (PDF, Word, Bild)</button>
        <button data-act="exportCsv">CSV-Export</button>
      </div>
      ${sel ? `<div class="row card-box" style="margin-bottom:10px;padding:8px 12px"><b>${sel} ausgewählt</b>
        <select id="moveTarget">${deckOptions(null)}</select><button data-act="bulkMove">Verschieben</button>
        <button data-act="bulkSuspend">Sperren/Entsperren</button><button data-act="bulkReset">Lernstand zurücksetzen</button>
        <button class="danger" data-act="bulkDelete">Löschen</button><button data-act="bulkClear">Auswahl aufheben</button></div>` : ''}
      <p class="muted">${list.length} Karten${list.length > shown.length ? ' (erste 500 angezeigt, Suche eingrenzen)' : ''}</p>
      <table><tr><th><input type="checkbox" id="selAll"></th><th>Vorderseite</th><th>Rückseite</th><th>Deck</th><th>Tags</th><th>Fällig</th></tr>
      ${shown.map(({ card, items }) => {
        const nextDue = items.filter(i => i.srs.state !== 'new').map(i => i.srs.due).sort((a, b) => a - b)[0];
        return `<tr class="clickable" data-act="editCard" data-card="${card.id}">
          <td><input type="checkbox" data-sel="${card.id}" ${ui.selected.has(card.id) ? 'checked' : ''}></td>
          <td class="clip">${esc(plain(card.front))}</td><td class="clip">${esc(plain(card.back))}</td>
          <td class="muted">${esc(Model.deckPath(S, card.deckId))}</td>
          <td>${(card.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</td>
          <td class="muted">${card.suspended ? 'gesperrt' : nextDue ? new Date(nextDue).toLocaleDateString('de-DE') : 'neu'}${card.reverse ? ' ⇄' : ''}</td></tr>`;
      }).join('')}</table>
    </div>
  </div>`;
}

function openDialog(html, onSubmit) {
  const d = $('#dialog');
  d.innerHTML = `<form method="dialog">${html}<div class="row" style="margin-top:16px;justify-content:flex-end"><button value="cancel" formnovalidate>Abbrechen</button><button class="primary" value="ok">Speichern</button></div></form>`;
  d.onclose = () => { if (d.returnValue === 'ok') onSubmit(new FormData(d.querySelector('form'))); };
  d.returnValue = '';
  d.showModal();
  const first = d.querySelector('textarea, input');
  if (first) first.focus();
}

function editCard(cardId, presetDeck) {
  const c = cardId ? S.cards[cardId] : null;
  if (!Model.liveDecks(S).length) { toast('Lege zuerst ein Deck an'); return; }
  openDialog(`<h3>${c ? 'Karte bearbeiten' : 'Neue Karte'}</h3>
    <label>Deck</label><select name="deck">${deckOptions(c ? c.deckId : presetDeck || ui.deckId || Model.liveDecks(S)[0].id)}</select>
    <label>Vorderseite (Frage)</label><textarea name="front" required>${c ? esc(c.front) : ''}</textarea>
    <label>Rückseite (Antwort)</label><textarea name="back" required>${c ? esc(c.back) : ''}</textarea>
    <label>Tags (mit Komma trennen)</label><input name="tags" value="${c ? esc((c.tags || []).join(', ')) : ''}" style="width:100%">
    <label><input type="checkbox" name="reverse" ${c && c.reverse ? 'checked' : ''}> Auch rückwärts abfragen (Antwort → Frage)</label>
    <p class="muted">Formatierung: **fett**, *kursiv*, \`code\`. ${c ? '' : 'Nach dem Speichern öffnet sich direkt die nächste neue Karte.'}</p>
    ${c ? '<button type="button" class="danger" id="delCard">Karte löschen</button>' : ''}`, fd => {
    const now = Date.now();
    const card = c || { id: uid(), createdAt: now };
    card.deckId = fd.get('deck');
    card.front = fd.get('front').trim();
    card.back = fd.get('back').trim();
    card.tags = fd.get('tags').split(',').map(t => t.trim()).filter(Boolean);
    card.reverse = fd.get('reverse') === 'on';
    if (!card.front || !card.back) return;
    S.cards[card.id] = touch(card);
    commit();
    render();
    if (!c) { toast('Karte gespeichert'); editCard(null, card.deckId); }
  });
  const del = $('#delCard');
  if (del) del.onclick = () => { if (confirm('Karte wirklich löschen?')) { touch(Object.assign(c, { deleted: true })); $('#dialog').close(); commit(); if (session) nextCard(); else render(); } };
}

function editDeck(deckId, parentId) {
  const d = deckId ? S.decks[deckId] : null;
  openDialog(`<h3>${d ? 'Deck umbenennen' : parentId ? 'Neues Unterdeck' : 'Neues Deck'}</h3><label>Name</label><input name="name" required value="${d ? esc(d.name) : ''}" style="width:100%">`, fd => {
    const name = fd.get('name').trim();
    if (!name) return;
    const deck = d || { id: uid(), createdAt: Date.now(), parentId: parentId || null };
    deck.name = name;
    S.decks[deck.id] = touch(deck);
    ui.deckId = deck.id;
    commit();
    render();
  });
}

function deleteDeck(deckId) {
  const ids = Model.deckDescendants(S, deckId);
  const cards = Object.values(S.cards).filter(c => !c.deleted && ids.has(c.deckId));
  if (!confirm(`Deck „${S.decks[deckId].name}“ mit ${ids.size - 1} Unterdecks und ${cards.length} Karten löschen?`)) return;
  for (const id of ids) touch(Object.assign(S.decks[id], { deleted: true }));
  for (const c of cards) touch(Object.assign(c, { deleted: true }));
  ui.deckId = null;
  commit();
  render();
}

function bulk(fn) {
  for (const id of ui.selected) if (S.cards[id]) fn(S.cards[id]);
  commit();
  render();
}

function resetCards(cards) {
  const now = Date.now();
  for (const c of cards) for (const dir of c.reverse ? ['f', 'r'] : ['f']) {
    const r = { id: uid(), cardId: c.id, dir, ts: now, updatedAt: now, rating: 0, device: config.deviceName };
    S.reviews[r.id] = r;
  }
}

async function importCsv() {
  const f = await window.api.importFile(['csv', 'txt', 'tsv']);
  if (!f) return;
  let rows;
  try { rows = CSV.parse(f.content); } catch (e) { toast('CSV nicht lesbar'); return; }
  if (!rows.length) { toast('Datei ist leer'); return; }
  const header = rows[0].map(h => h.trim().toLowerCase());
  const hasHeader = header.includes('vorderseite') || header.includes('front') || header.includes('frage');
  const col = (names, def) => { const i = header.findIndex(h => names.includes(h)); return hasHeader && i >= 0 ? i : def; };
  const iF = col(['vorderseite', 'front', 'frage'], 0), iB = col(['rückseite', 'back', 'antwort'], 1), iT = col(['tags'], 2), iD = col(['deck'], -1);
  const data = hasHeader ? rows.slice(1) : rows;
  openDialog(`<h3>CSV-Import: ${esc(f.name)}</h3><p>${data.length} Zeilen gefunden. Spalten: Vorderseite, Rückseite, Tags${iD >= 0 ? ', Deck' : ''}.</p>
    <label>Ziel-Deck${iD >= 0 ? ' (für Zeilen ohne Deck-Spalte)' : ''}</label>
    <select name="deck"><option value="__new">Neues Deck „${esc(f.name.replace(/\.[^.]+$/, ''))}“</option>${deckOptions(ui.deckId)}</select>
    <label><input type="checkbox" name="reverse"> Alle auch rückwärts abfragen</label>`, fd => {
    const now = Date.now();
    let deckId = fd.get('deck');
    const byName = new Map(Model.liveDecks(S).map(d => [Model.deckPath(S, d.id), d.id]));
    const makeDeck = name => { const d = touch({ id: uid(), name, parentId: null, createdAt: now }); S.decks[d.id] = d; byName.set(name, d.id); return d.id; };
    if (deckId === '__new') deckId = makeDeck(f.name.replace(/\.[^.]+$/, ''));
    let n = 0;
    data.forEach((row, idx) => {
      const front = (row[iF] || '').trim(), back = (row[iB] || '').trim();
      if (!front || !back) return;
      let target = deckId;
      const dn = iD >= 0 ? (row[iD] || '').trim() : '';
      if (dn) target = byName.get(dn) || makeDeck(dn);
      const c = { id: uid(), deckId: target, front, back, tags: (row[iT] || '').split(/[,\s]+/).map(t => t.trim()).filter(Boolean), reverse: fd.get('reverse') === 'on', createdAt: now + idx, updatedAt: now };
      S.cards[c.id] = c;
      n++;
    });
    commit();
    render();
    toast(n + ' Karten importiert');
  });
}

window.api.onAiProgress(({ done, total, label }) => {
  $('#progress').hidden = false;
  $('#progressLabel').textContent = label;
  $('#progressBar').style.width = (total ? Math.round(done / total * 100) : 0) + '%';
  $('#progressText').textContent = total ? done + ' von ' + total + ' Teilen fertig' : 'Bitte warten …';
});

async function importAi() {
  const r = await window.api.aiGenerate().finally(() => { $('#progress').hidden = true; });
  if (!r) return;
  if (r.problems.length) toast(r.problems.join(' | '));
  if (!r.cards.length) { if (!r.problems.length) toast('Keine Karten erzeugt'); return; }
  openDialog(`<h3>KI-Import: ${r.cards.length} Karten</h3><p class="muted">Abwählen, was du nicht willst. Bearbeiten geht später.</p>
    <label>Ziel-Deck</label>
    <select name="deck"><option value="__new">Neues Deck anlegen</option>${deckOptions(ui.deckId)}</select>
    <label>Name des neuen Decks</label><input name="deckName" value="${esc(r.name)}" style="width:100%">
    <div style="max-height:300px;overflow:auto;margin-top:8px">${r.cards.map((c, i) => `<label><input type="checkbox" name="pick" value="${i}" checked> <b>${esc(c.front)}</b> → ${esc(c.back)}</label>`).join('')}</div>`, fd => {
    const now = Date.now();
    let deckId = fd.get('deck');
    if (deckId === '__new') { const d = touch({ id: uid(), name: (fd.get('deckName') || '').trim() || r.name, parentId: null, createdAt: now }); S.decks[d.id] = d; deckId = d.id; }
    const picks = fd.getAll('pick').map(Number);
    picks.forEach((i, idx) => {
      const c = { id: uid(), deckId, front: r.cards[i].front, back: r.cards[i].back, tags: [], reverse: false, createdAt: now + idx, updatedAt: now };
      S.cards[c.id] = c;
    });
    commit();
    render();
    toast(picks.length + ' Karten importiert');
  });
}

function exportCsv() {
  const list = filteredCards();
  const rows = [['Vorderseite', 'Rückseite', 'Tags', 'Deck']].concat(list.map(({ card }) => [card.front, card.back, (card.tags || []).join(' '), Model.deckPath(S, card.deckId)]));
  window.api.exportFile(CSV.stringify(rows), 'karteikarten.csv', 'csv').then(ok => ok && toast(list.length + ' Karten exportiert'));
}

// ---------- Statistik ----------
function statsView() {
  const now = Date.now();
  const deckIds = ui.statDeck ? Model.deckDescendants(S, ui.statDeck) : null;
  const st = Stats.compute(S, { now, deckIds, days: ui.statDays });
  const C = n => `var(--series-${n})`;
  const short = k => k.slice(8, 10) + '.' + k.slice(5, 7) + '.';
  const perDay = st.perDay.map(d => ({ label: short(d.date) + d.date.slice(0, 4), short: short(d.date), ok: d.ok, fail: d.fail, min: Math.round(d.ms / 6000) / 10 }));
  const forecast = st.forecast.map((d, i) => ({ label: i === 0 ? 'heute (inkl. überfällig)' : short(d.date), short: i === 0 ? 'heute' : short(d.date), count: d.count }));
  const hours = st.hours.map(h => ({ label: h.hour + ' Uhr', short: String(h.hour), ok: h.ok, fail: h.count - h.ok }));
  const ratingNames = ['Nochmal', 'Schwer', 'Gut', 'Leicht'];
  const ratings = st.ratings.map(r => ({ label: ratingNames[r.rating - 1], count: r.count }));
  const total = st.counts.total || 1;
  const periods = [[7, '7 Tage'], [30, '30 Tage'], [90, '3 Monate'], [365, '1 Jahr'], ['all', 'Gesamt']];
  return `<h2>Statistik</h2>
  <div class="row" style="margin-bottom:16px">
    <select id="statDeck">${deckOptions(ui.statDeck, true)}</select>
    ${periods.map(([v, l]) => `<button class="${String(ui.statDays === Infinity ? 'all' : ui.statDays) === String(v) ? 'primary' : ''}" data-act="statDays" data-days="${v}">${l}</button>`).join('')}
    <div class="spacer"></div><button data-act="exportStats">Als CSV exportieren</button>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="v">${num(st.reviewsInPeriod)}</div><div class="l">Abfragen im Zeitraum</div></div>
    <div class="kpi"><div class="v">${pct(st.retention)}</div><div class="l">Behaltensquote (reife Abfragen)</div></div>
    <div class="kpi"><div class="v">${Math.round(st.totalMinutes)} Min</div><div class="l">Lernzeit im Zeitraum</div></div>
    <div class="kpi"><div class="v">${st.avgSeconds == null ? '–' : st.avgSeconds.toFixed(1).replace('.', ',') + ' s'}</div><div class="l">Ø Zeit pro Karte</div></div>
    <div class="kpi"><div class="v">${st.activeDaysInPeriod}</div><div class="l">Lerntage im Zeitraum</div></div>
    <div class="kpi"><div class="v">${st.streak}</div><div class="l">Tage in Folge</div></div>
    <div class="kpi"><div class="v">${st.dueToday}</div><div class="l">heute fällig</div></div>
  </div>
  <h3>Kartenbestand</h3>
  <div class="kpis">${[['neu', 'Neu'], ['lernen', 'Lernen'], ['jung', 'Jung (< 21 Tage)'], ['reif', 'Reif (≥ 21 Tage)'], ['gesperrt', 'Gesperrt']].map(([k, l]) =>
    `<div class="kpi"><div class="v">${num(st.counts[k])}</div><div class="l">${l} · ${Math.round(st.counts[k] / total * 100)} %</div></div>`).join('')}</div>
  <div class="grid2">
    <div class="card-box"><h3>Abfragen pro Tag</h3>${Charts.bars(perDay, [{ key: 'ok', name: 'Gewusst', color: C(1) }, { key: 'fail', name: 'Nicht gewusst', color: C(2) }], { title: 'Abfragen pro Tag' })}</div>
    <div class="card-box"><h3>Lernzeit pro Tag (Minuten)</h3>${Charts.bars(perDay, [{ key: 'min', name: 'Minuten', color: C(1) }], { title: 'Lernzeit pro Tag' })}</div>
    <div class="card-box"><h3>Prognose: fällig in den nächsten 30 Tagen</h3>${Charts.bars(forecast, [{ key: 'count', name: 'Fällig', color: C(1) }], { title: 'Prognose' })}</div>
    <div class="card-box"><h3>Intervalle (Abstand bis zur nächsten Abfrage)</h3>${Charts.bars(st.intervals, [{ key: 'count', name: 'Karten', color: C(1) }], { title: 'Intervalle' })}</div>
    <div class="card-box"><h3>Bewertungen im Zeitraum</h3>${Charts.bars(ratings, [{ key: 'count', name: 'Antworten', color: C(1) }], { title: 'Bewertungen', height: 160 })}</div>
    <div class="card-box"><h3>Tageszeit</h3>${Charts.bars(hours, [{ key: 'ok', name: 'Gewusst', color: C(1) }, { key: 'fail', name: 'Nicht gewusst', color: C(2) }], { title: 'Tageszeit', height: 160 })}</div>
  </div>
  <div class="card-box" style="margin-top:16px"><h3>Lernkalender (365 Tage)</h3>${Charts.heatmap(st.heat, now, Model.dayKey)}</div>
  <h3>Decks</h3>
  <table><tr><th>Deck</th><th class="num">Abfragen</th><th class="num">Neu</th><th class="num">Fällig</th><th class="num">Reif</th><th class="num">Abfragen im Zeitraum</th><th class="num">Behaltensquote</th></tr>
    ${st.deckRows.map(d => `<tr><td>${esc(d.name)}</td><td class="num">${d.items}</td><td class="num">${d.neu}</td><td class="num">${d.due}</td><td class="num">${d.reif}</td><td class="num">${d.reviews}</td><td class="num">${pct(d.retention)}</td></tr>`).join('')}</table>
  <h3>Schwierigste Karten</h3>
  ${st.hardest.length ? `<table><tr><th>Frage</th><th>Deck</th><th class="num">Falsch</th><th class="num">Abfragen</th><th class="num">Fehlerquote</th><th class="num">Leichtigkeit</th></tr>
    ${st.hardest.map(h => `<tr class="clickable" data-act="editCard" data-card="${h.card.id}"><td class="clip">${esc(plain(h.dir === 'r' ? h.card.back : h.card.front))}${h.dir === 'r' ? ' ⇄' : ''}</td><td class="muted">${esc(Model.deckPath(S, h.card.deckId))}</td><td class="num">${h.fails}</td><td class="num">${h.total}</td><td class="num">${pct(h.total ? h.fails / h.total : null)}</td><td class="num">${Math.round(h.ease * 100)} %</td></tr>`).join('')}</table>`
    : '<p class="muted">Noch keine Fehler – stark!</p>'}`;
}

function exportStats() {
  const deckIds = ui.statDeck ? Model.deckDescendants(S, ui.statDeck) : null;
  const st = Stats.compute(S, { now: Date.now(), deckIds, days: ui.statDays });
  const rows = [['Datum', 'Gewusst', 'Nicht gewusst', 'Minuten']].concat(st.perDay.map(d => [d.date, d.ok, d.fail, (d.ms / 60000).toFixed(1).replace('.', ',')]));
  window.api.exportFile(CSV.stringify(rows), 'lernstatistik.csv', 'csv').then(ok => ok && toast('Statistik exportiert'));
}

// ---------- Einstellungen ----------
function settingsView() {
  const devs = (config.devices || []).map(d => `<li>${esc(d.name)} – zuletzt ${d.writtenAt ? new Date(d.writtenAt).toLocaleString('de-DE') : '?'}</li>`).join('');
  return `<h2>Einstellungen</h2>
  <div class="card-box"><h3 style="margin-top:0">Synchronisation zwischen Geräten</h3>
    <p class="muted">Wähle auf jedem Gerät denselben Ordner, der über OneDrive, Dropbox, Google Drive, Nextcloud oder Syncthing abgeglichen wird.
    Jedes Gerät schreibt nur seine eigene Datei. Änderungen werden zusammengeführt, Lernfortschritt geht nicht verloren.</p>
    <p>Ordner: <b>${config.syncFolder ? esc(config.syncFolder) : 'keiner'}</b></p>
    <div class="row"><button class="primary" data-act="chooseSync">Ordner wählen</button>${config.syncFolder ? '<button data-act="syncNow">Jetzt synchronisieren</button><button data-act="clearSync">Sync ausschalten</button>' : ''}</div>
    <label>Name dieses Geräts</label><input id="deviceName" value="${esc(config.deviceName || '')}">
    ${devs ? `<p>Andere Geräte:</p><ul>${devs}</ul>` : ''}
  </div>
  <div class="card-box" style="margin-top:16px"><h3 style="margin-top:0">Lernen</h3>
    <label>Neue Karten pro Tag</label><input id="newPerDay" type="number" min="0" max="9999" value="${S.settings.newPerDay}">
    <label>Lernschritte in Minuten (mit Leerzeichen getrennt)</label><input id="learnSteps" value="${(S.settings.learnSteps || [1, 10]).join(' ')}">
    <label><input type="checkbox" id="typeAnswerDefault" ${config.typeAnswer ? 'checked' : ''}> Antwort standardmäßig eintippen</label>
  </div>
  <div class="card-box" style="margin-top:16px"><h3 style="margin-top:0">KI-Import</h3>
    <p class="muted">Jeder OpenAI-kompatible Server, z. B. FreeLLMAPI (Standard: http://localhost:3001/v1, Modell „auto“). Bilder brauchen ein Vision-Modell.</p>
    <label>Server-URL</label><input class="aiField" id="aiUrl" value="${esc((config.ai || {}).url || '')}" placeholder="http://localhost:3001/v1" style="width:100%">
    <label>API-Schlüssel</label><input class="aiField" id="aiKey" type="password" value="${esc((config.ai || {}).key || '')}" style="width:100%">
    <label>Modell</label><input class="aiField" id="aiModel" value="${esc((config.ai || {}).model || '')}" placeholder="auto" style="width:100%">
  </div>
  <div class="card-box" style="margin-top:16px"><h3 style="margin-top:0">Claude-Zugriff (MCP)</h3>
    <p class="muted">Claude kann Decks und Karten lesen und anlegen, solange die App läuft. Nur auf diesem PC erreichbar. Claude Code:</p>
    <textarea readonly rows="3" onclick="this.select()">claude mcp add --transport http karteikarten http://127.0.0.1:38765/mcp --header "Authorization: Bearer ${esc(config.mcpToken || '')}"</textarea>
    <p class="muted">Claude Desktop (claude_desktop_config.json, braucht Node):</p>
    <textarea readonly rows="8" onclick="this.select()">{"mcpServers":{"karteikarten":{"command":"npx","args":["-y","mcp-remote","http://127.0.0.1:38765/mcp","--header","Authorization:Bearer ${esc(config.mcpToken || '')}"]}}}</textarea>
  </div>
  <div class="card-box" style="margin-top:16px"><h3 style="margin-top:0">Darstellung</h3>
    <select id="theme">${[['system', 'Wie Windows'], ['light', 'Hell'], ['dark', 'Dunkel']].map(([v, l]) => `<option value="${v}" ${(config.theme || 'system') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
  </div>
  <div class="card-box" style="margin-top:16px"><h3 style="margin-top:0">Daten</h3>
    <p class="muted">Die App legt täglich automatisch eine Sicherung an (14 Tage).</p>
    <div class="row"><button data-act="exportJson">Komplette Sicherung exportieren</button><button data-act="importJson">Sicherung einspielen (zusammenführen)</button><button data-act="openFolder">Datenordner öffnen</button></div>
  </div>`;
}

function applyTheme() {
  const t = config.theme || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}

// ---------- Ereignisse ----------
const actions = {
  home: () => endSession(),
  study: el => startSession(el.dataset.deck || null, false),
  cram: el => startSession(el.dataset.deck || null, true),
  show: showAnswer,
  rate: el => rate(Number(el.dataset.r)),
  undo,
  editCurrent: () => session && session.current && editCard(session.current.split(':')[0]),
  newDeck: () => editDeck(null, null),
  newSubDeck: () => editDeck(null, ui.deckId),
  renameDeck: () => editDeck(ui.deckId),
  deleteDeck: () => deleteDeck(ui.deckId),
  pickDeck: el => { ui.deckId = el.dataset.deck || null; ui.selected.clear(); render(); },
  newCard: () => editCard(null),
  editCard: el => editCard(el.dataset.card),
  importCsv, importAi, exportCsv, exportStats,
  bulkMove: () => { const t = $('#moveTarget').value; bulk(c => touch(Object.assign(c, { deckId: t }))); },
  bulkSuspend: () => bulk(c => touch(Object.assign(c, { suspended: !c.suspended }))),
  bulkReset: () => { if (confirm('Lernstand der ausgewählten Karten zurücksetzen?')) { resetCards([...ui.selected].map(id => S.cards[id]).filter(Boolean)); commit(); render(); } },
  bulkDelete: () => { if (confirm(ui.selected.size + ' Karten löschen?')) { bulk(c => touch(Object.assign(c, { deleted: true }))); ui.selected.clear(); render(); } },
  bulkClear: () => { ui.selected.clear(); render(); },
  statDays: el => { ui.statDays = el.dataset.days === 'all' ? Infinity : Number(el.dataset.days); render(); },
  chooseSync: async () => { config = await window.api.chooseSyncFolder(); renderSyncStatus(); render(); sync(true); },
  clearSync: async () => { config = await window.api.clearSyncFolder(); renderSyncStatus(); render(); },
  syncNow: () => sync(true),
  exportJson: () => window.api.exportFile(JSON.stringify(S, null, 1), 'karteikarten-sicherung.json', 'json').then(ok => ok && toast('Sicherung gespeichert')),
  importJson: async () => {
    const f = await window.api.importFile(['json']);
    if (!f) return;
    try { S = Merge.merge(S, Merge.validate(JSON.parse(f.content))); await commit(); render(); toast('Sicherung eingespielt'); }
    catch (e) { toast('Datei ungültig: ' + e.message); }
  },
  openFolder: () => window.api.openDataFolder(),
};

document.addEventListener('click', e => {
  const nav = e.target.closest('aside nav button');
  if (nav) return go(nav.dataset.view);
  if (e.target.matches('input[type=checkbox][data-sel]')) {
    e.stopPropagation();
    const id = e.target.dataset.sel;
    if (e.target.checked) ui.selected.add(id); else ui.selected.delete(id);
    render();
    return;
  }
  if (e.target.id === 'selAll') { filteredCards().slice(0, 500).forEach(({ card }) => e.target.checked ? ui.selected.add(card.id) : ui.selected.delete(card.id)); render(); return; }
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act] && !el.closest('dialog')) actions[el.dataset.act](el);
});

document.addEventListener('input', e => {
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    clearTimeout(ui.st);
    ui.st = setTimeout(() => { render(); const s = $('#search'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 250);
  }
});

document.addEventListener('change', async e => {
  const t = e.target;
  if (t.id === 'tagFilter') { ui.tag = t.value; render(); }
  else if (t.id === 'statusFilter') { ui.status = t.value; render(); }
  else if (t.id === 'statDeck') { ui.statDeck = t.value; render(); }
  else if (t.id === 'typeToggle') { session.type = t.checked; render(); }
  else if (t.id === 'typeAnswerDefault') { config = await window.api.setConfig({ typeAnswer: t.checked }); }
  else if (t.classList.contains('aiField')) { config = await window.api.setConfig({ ai: { url: $('#aiUrl').value.trim(), key: $('#aiKey').value.trim(), model: $('#aiModel').value.trim() } }); }
  else if (t.id === 'deviceName') { config = await window.api.setConfig({ deviceName: t.value.trim() || 'Gerät' }); }
  else if (t.id === 'theme') { config = await window.api.setConfig({ theme: t.value }); applyTheme(); }
  else if (t.id === 'newPerDay') { S.settings = touch(Object.assign({}, S.settings, { newPerDay: Math.max(0, Math.min(9999, parseInt(t.value, 10) || 0)) })); commit(); }
  else if (t.id === 'learnSteps') {
    const steps = t.value.split(/[\s,;]+/).map(Number).filter(n => n > 0 && n < 1440);
    S.settings = touch(Object.assign({}, S.settings, { learnSteps: steps.length ? steps : [1, 10] }));
    t.value = S.settings.learnSteps.join(' ');
    commit();
  }
});

document.addEventListener('keydown', e => {
  if (view !== 'study' || !session || $('#dialog').open) return;
  const typing = e.target.tagName === 'INPUT' && e.target.type !== 'checkbox';
  if (typing) { if (e.key === 'Enter') { e.preventDefault(); showAnswer(); } return; }
  if ((e.key === ' ' || e.key === 'Enter') && !session.shown) { e.preventDefault(); showAnswer(); }
  else if (session.shown && ['1', '2', '3', '4'].includes(e.key)) rate(Number(e.key));
  else if (session.shown && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); rate(3); }
  else if (e.key === 'z' && e.ctrlKey) undo();
  else if (e.key.toLowerCase() === 'e' && session.current) editCard(session.current.split(':')[0]);
  else if (e.key === 'Escape') endSession();
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

window.api.onDataChanged(remote => { S = Merge.merge(S, remote); if (!session) render(); toast('Neue Karten von Claude'); });

(async function init() {
  const r = await window.api.load();
  S = r.state;
  config = r.config;
  applyTheme();
  renderSyncStatus();
  go('home');
  setInterval(sync, 2 * 60 * 1000); // sync() tut nichts ohne Ordner
  await sync();
})();
