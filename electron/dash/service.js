'use strict';
/**
 * The Apex dash: a full-screen dash on a 1920x720 screen fitted to the rig.
 *
 * Offered to beta (channel or build) and, on every channel, to an account that
 * registered the code from a hardware dash box (hardwareDash.js); `allowed` is
 * that rule and main owns it. The window and its worker exist only while the
 * dash is on, allowed and has somewhere to go, so it costs nothing otherwise.
 */
const path = require('node:path');

const LOOKS = ['apex', 'alien'];
const PANEL = { width: 1920, height: 720 };
const BG = { apex: '#070d16', alien: '#050706' };

function normalizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return { enabled: s.enabled === true, look: LOOKS.includes(s.look) ? s.look : 'apex' };
}

/** The 1920x720 screen, either way up, whatever Windows scaling it has. */
function findPanel(displays) {
  return (
    displays.find((d) => {
      const w = Math.round(d.size.width * d.scaleFactor);
      const h = Math.round(d.size.height * d.scaleFactor);
      return (w === PANEL.width && h === PANEL.height) || (w === PANEL.height && h === PANEL.width);
    }) || null
  );
}

/**
 * @param {object} o
 * @param {() => Electron.BrowserWindow} o.createWindow  a hidden dash window
 * @param {() => Worker} o.createWorker
 * @param {() => object[]} o.getDisplays
 * @param {() => object} o.getSettings       the whole settings object
 * @param {(slice: object) => void} o.saveSettings
 * @param {(settings: object) => boolean} o.allowed
 * @param {() => boolean} o.owned            this account registered a hardware dash
 */
function createDashService({ createWindow, createWorker, getDisplays, getSettings, saveSettings, allowed, owned, onChange, log = () => {} }) {
  let win = null;
  let worker = null;
  let telemetryUrl = null;
  let preview = false; // a window on the desktop; never remembered
  let demo = false;
  let mode = ''; // where the open window is: 'panel' | 'preview'
  let lastMsg = null;
  let sent = '';

  const alive = () => win && !win.isDestroyed();
  const slice = (settings) => normalizeSettings((settings || getSettings()).dash);
  const open = (settings) => {
    try { return !!allowed(settings || getSettings()); } catch { return false; }
  };

  function status(settings) {
    const s = slice(settings);
    const ok = open(settings);
    return { available: ok, owned: owned(), ...s, panel: !!findPanel(getDisplays()), preview, showing: alive() ? mode : '' };
  }
  function emit(settings) {
    const st = status(settings);
    const key = JSON.stringify(st);
    if (key === sent) return;
    sent = key;
    onChange(st);
  }

  function pushLook(settings) {
    const all = settings || getSettings();
    if (alive()) win.webContents.send('dash:settings', { theme: slice(all).look, speedUnit: all.speedUnit === 'mph' ? 'mph' : 'kph' });
  }

  function startWorker() {
    if (worker) return;
    const w = createWorker();
    worker = w;
    w.unref();
    w.on('message', (m) => {
      if (worker !== w) return;
      lastMsg = m;
      if (alive()) win.webContents.send('dash:data', m);
    });
    w.on('error', (e) => log(`[dash] worker error: ${e && e.message}`));
    w.on('exit', () => {
      if (worker !== w) return;
      worker = null;
      const t = setTimeout(() => { if (alive()) startWorker(); }, 2000);
      if (t.unref) t.unref();
    });
    w.postMessage({ cmd: 'telemetry', url: telemetryUrl });
    w.postMessage({ cmd: 'demo', on: demo });
  }
  function stopWorker() {
    const w = worker;
    worker = null;
    lastMsg = null;
    if (w) void w.terminate();
  }

  function closeWindow() {
    const w = win;
    win = null;
    mode = '';
    if (w && !w.isDestroyed()) w.destroy();
    stopWorker();
  }

  function openWindow(where, settings) {
    const w = createWindow({ where, background: BG[slice(settings).look] });
    win = w;
    mode = where;
    w.webContents.on('did-finish-load', () => {
      if (win !== w) return;
      pushLook();
      if (lastMsg) w.webContents.send('dash:data', lastMsg);
    });
    w.webContents.on('render-process-gone', () => { if (win === w && !w.isDestroyed()) w.reload(); });
    w.on('closed', () => { // the preview's own close button
      if (win !== w) return;
      win = null;
      mode = '';
      preview = false;
      stopWorker();
      emit();
    });
    startWorker();
  }

  /** Make the window match the settings, the gate and the screens. Cheap. */
  function sync(settings) {
    const all = settings || getSettings();
    const s = slice(all);
    if (!open(all)) preview = false;
    const panel = findPanel(getDisplays());
    const want = !open(all) ? '' : preview ? 'preview' : s.enabled && panel ? 'panel' : '';
    if (mode !== want) closeWindow();
    demo = want === 'preview' || all.forceSimulator === true;
    if (want && !alive()) openWindow(want, all);
    if (want) {
      if (worker) worker.postMessage({ cmd: 'demo', on: demo });
      if (want === 'panel') {
        win.setBounds(panel.bounds);
        win.setBounds(panel.bounds); // the second call corrects sizing after a DPI change
        if (!win.isVisible()) win.showInactive();
      } else if (!win.isVisible()) win.show();
      pushLook(all);
    }
    emit(all);
  }

  return {
    sync,
    status,
    close() { preview = false; closeWindow(); },
    setTelemetryPort(httpPort, wsPath = '/ws') {
      telemetryUrl = httpPort ? `ws://127.0.0.1:${httpPort}${wsPath}` : null;
      if (worker) worker.postMessage({ cmd: 'telemetry', url: telemetryUrl });
    },
    registerIpc(ipcMain) {
      ipcMain.handle('dash:getState', () => status());
      ipcMain.handle('dash:set', (_e, patch) => {
        const p = patch && typeof patch === 'object' ? patch : {};
        if (!open()) return status();
        const next = { ...slice() };
        if (typeof p.enabled === 'boolean') next.enabled = p.enabled;
        if (LOOKS.includes(p.look)) next.look = p.look;
        saveSettings(next); // main's saveSettings calls sync()
        return status();
      });
      ipcMain.handle('dash:preview', (_e, on) => {
        preview = on === true && open();
        sync();
        return status();
      });
    },
  };
}

module.exports = { LOOKS, normalizeSettings, findPanel, createDashService };
