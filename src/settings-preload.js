const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settingsApi', {
  getState: () => ipcRenderer.invoke('settings-get-state'),
  updateConfig: (patch) => ipcRenderer.send('settings-update-config', patch),
  sendAction: (action) => ipcRenderer.send('settings-action', action),
  onStatusUpdate: (cb) => ipcRenderer.on('settings-status', (_e, st) => cb(st)),
  onConfigUpdate: (cb) => ipcRenderer.on('settings-config', (_e, cfg) => cb(cfg)),
});
