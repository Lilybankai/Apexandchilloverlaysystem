'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dash', {
  onData: (fn) => ipcRenderer.on('dash:data', (_e, d) => fn(d)),
  onSettings: (fn) => ipcRenderer.on('dash:settings', (_e, s) => fn(s)),
});
