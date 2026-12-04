const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronBridge', {
  ready: () => ipcRenderer.send('renderer-ready'),
  onProgress: (callback) => ipcRenderer.on('startup-progress', (_event, state) => callback(state)),
});

