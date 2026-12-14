'use strict';
/**
 * Preload for the hidden bass-shaker window (shakers.html). The page gets
 * exactly two things: commands from main, and a way to report back.
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apexShakerHost', {
  onCommand(cb) {
    const h = (_e, msg) => { try { cb(msg); } catch { /* the page logs its own */ } };
    ipcRenderer.on('shakers:cmd', h);
  },
  report(msg) { ipcRenderer.send('shakers:report', msg); },
});
