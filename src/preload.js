const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopCat', {
  setIgnoreMouseEvents: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  openContextMenu: () => ipcRenderer.send('open-context-menu'),
  notifyState: (state) => ipcRenderer.send('cat-state-changed', state),
  notifyStatus: (status) => ipcRenderer.send('cat-status-update', status),
  setToysActive: (active) => ipcRenderer.send('set-toys-active', Boolean(active)),
  getDisplayInfo: () => ipcRenderer.invoke('get-display-info'),
  onCommand: (callback) => ipcRenderer.on('cat-command', (_e, payload) => callback(payload)),
  onCursorMove: (callback) => ipcRenderer.on('cursor-move', (_e, pt) => callback(pt)),
  onDisplayChanged: (callback) => ipcRenderer.on('display-changed', (_e, info) => callback(info)),
  onWindowLedges: (callback) => ipcRenderer.on('window-ledges', (_e, ledges) => callback(ledges)),
  onAiAppStatus: (callback) => ipcRenderer.on('ai-app-status', (_e, status) => callback(status)),
});
