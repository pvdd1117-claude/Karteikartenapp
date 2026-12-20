const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  load: () => ipcRenderer.invoke('data:load'),
  save: state => ipcRenderer.invoke('data:save', state),
  sync: () => ipcRenderer.invoke('sync:run'),
  chooseSyncFolder: () => ipcRenderer.invoke('sync:choose'),
  clearSyncFolder: () => ipcRenderer.invoke('sync:clear'),
  setConfig: patch => ipcRenderer.invoke('config:set', patch),
  exportFile: (content, name, ext) => ipcRenderer.invoke('file:export', { content, name, ext }),
  importFile: exts => ipcRenderer.invoke('file:import', { exts }),
  onDataChanged: cb => ipcRenderer.on('data:changed', (_e, st) => cb(st)),
  onAiProgress: cb => ipcRenderer.on('ai:progress', (_e, p) => cb(p)),
  aiGenerate: () => ipcRenderer.invoke('ai:generate'),
  openDataFolder: () => ipcRenderer.invoke('folder:open'),
});
