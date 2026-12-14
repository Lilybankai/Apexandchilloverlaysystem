'use strict';
/**
 * Peripherals service (main process). Thin on purpose: settings, which device
 * to drive, and the tab's IPC. Everything that touches hardware or runs at
 * 30 Hz lives in the worker (peripheralsWorker.js), so nothing here can block
 * the main thread.
 *
 * Beta-only: it does nothing unless allowed() says so (channel gate in main).
 */
const path = require('path');
const { Worker } = require('worker_threads');
const led = require('./ledEngine');
const catalog = require('./catalog');
const { PREVIEWS } = require('./ledLoop');

const SCAN_IDLE_MS = 5000;       // look for devices / retry a busy port
const SCAN_CONNECTED_MS = 15000; // notice an unplug

function normalizeSettings(s) {
  const src = s && typeof s === 'object' ? s : {};
  return { enabled: typeof src.enabled === 'boolean' ? src.enabled : true, profile: led.normalizeProfile(src.profile) };
}

function createPeripheralsService({
  getSettings, saveSettings, allowed = () => true, log = () => {}, onChange = () => {},
  workerPath, workerData, tap,
}) {
  let worker = null;
  let settingsCache = null; // read lazily: the service is built while main.js is still loading
  const cur = () => settingsCache || (settingsCache = normalizeSettings(getSettings()));
  let devices = [];
  let conn = { state: 'idle', detail: '', port: '' };
  let target = null;
  let scanTimer = null;
  let reason = 'idle';
  let telemetryUrl = null;
  let telemetryLive = false;
  let firmwareLog = [];
  let stopping = false;
  let emitTimer = null;
  let gateOpen = false; // last allowed() verdict; status() must not re-read settings from disk

  function status() {
    return {
      available: gateOpen,
      enabled: cur().enabled,
      devices,
      connection: conn,
      target: target ? { key: target.key, name: target.name, port: target.port } : null,
      reason,
      telemetry: telemetryLive,
      firmwareLog: firmwareLog.slice(-5),
    };
  }
  // coalesce bursts (scan + status + reason arrive together)
  const emit = () => {
    if (emitTimer) return;
    emitTimer = setTimeout(() => { emitTimer = null; try { onChange(status()); } catch { /* ignore */ } }, 50);
    if (emitTimer.unref) emitTimer.unref();
  };
  const post = (m) => { if (worker) worker.postMessage(m); };

  function onWorker(m) {
    if (m.ev === 'devices') {
      devices = catalog.classify(m.devices);
      const next = devices.find((d) => d.support === 'supported' && d.port) || null;
      if (target && (!next || next.key !== target.key || next.port !== target.port)) {
        post({ cmd: 'disconnect' });
        target = null;
      }
      if (next && !target) target = next;
      maybeConnect();
      emit();
    } else if (m.ev === 'status') {
      const was = conn.state;
      conn = { state: m.state, detail: m.detail || '', port: m.port || '' };
      if (m.state !== was && (m.state === 'error' || m.state === 'busy' || m.state === 'connected')) log(`[peripherals] ${m.state}${m.detail ? `: ${m.detail}` : ''}`);
      if (m.state !== 'connected') reason = 'idle';
      scheduleScan();
      emit();
    } else if (m.ev === 'reason') {
      reason = m.reason;
      emit();
    } else if (m.ev === 'telemetry') {
      telemetryLive = !!m.live;
      emit();
    } else if (m.ev === 'log') {
      firmwareLog.push(m.text);
      if (firmwareLog.length > 20) firmwareLog = firmwareLog.slice(-20);
    }
  }

  function maybeConnect() {
    if (stopping || !worker || !cur().enabled || !target) return;
    if (conn.state === 'connected' || conn.state === 'connecting') return;
    post({ cmd: 'connect', port: target.port });
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    if (stopping || !worker) return;
    scanTimer = setTimeout(() => { post({ cmd: 'scan' }); scheduleScan(); }, conn.state === 'connected' ? SCAN_CONNECTED_MS : SCAN_IDLE_MS);
    if (scanTimer.unref) scanTimer.unref();
  }

  function startWorker() {
    if (worker) return;
    stopping = false;
    const w = new Worker(workerPath || path.join(__dirname, 'peripheralsWorker.js'), workerData ? { workerData } : undefined);
    worker = w;
    w.unref();
    w.on('message', (m) => { if (worker === w) onWorker(m); });
    if (tap) w.on('message', tap);
    w.on('error', (e) => {
      if (worker !== w) return;
      log(`[peripherals] worker error: ${e && e.message}`);
      worker = null;
      conn = { state: 'error', detail: 'worker stopped', port: '' };
      emit();
    });
    w.on('exit', () => { if (worker === w) worker = null; });
    post({ cmd: 'profile', profile: cur().profile });
    if (telemetryUrl) post({ cmd: 'telemetry', url: telemetryUrl });
    post({ cmd: 'scan' });
    scheduleScan();
  }

  async function stopWorker() {
    stopping = true;
    clearTimeout(scanTimer);
    if (!worker) return;
    const w = worker;
    await new Promise((resolve) => {
      const done = setTimeout(resolve, 800);
      w.on('message', (m) => { if (m.ev === 'closed') { clearTimeout(done); resolve(); } });
      w.postMessage({ cmd: 'disconnect', exit: true });
    });
    worker = null;
    try { await w.terminate(); } catch { /* ignore */ }
    conn = { state: 'idle', detail: '', port: '' };
    target = null;
    reason = 'idle';
    telemetryLive = false;
    emit();
  }

  /**
   * Start or stop to match the gate. Cheap; call whenever the channel, auth or
   * settings may have changed (main's saveSettings passes the new settings).
   */
  function sync(appSettings) {
    let open = false;
    try { open = !!allowed(appSettings); } catch { open = false; }
    const changed = open !== gateOpen;
    gateOpen = open;
    if (open) startWorker(); else if (worker) void stopWorker();
    if (changed) emit();
  }

  return {
    sync,
    start: sync,
    stop: stopWorker,
    status,
    /** The app's telemetry server came up (or went away: port null). */
    setTelemetryPort(httpPort, wsPath = '/ws') {
      telemetryUrl = httpPort ? `ws://127.0.0.1:${httpPort}${wsPath}` : null;
      post({ cmd: 'telemetry', url: telemetryUrl });
    },
    rescan() { post({ cmd: 'scan' }); return status(); },
    setEnabled(on) {
      settingsCache = { ...cur(), enabled: !!on };
      saveSettings(cur());
      if (!cur().enabled) post({ cmd: 'disconnect' }); else maybeConnect();
      emit();
      return status();
    },
    getProfile() { return cur().profile; },
    defaultProfile() { return led.normalizeProfile(null); },
    saveProfile(p) {
      settingsCache = { ...cur(), profile: led.normalizeProfile(p) };
      saveSettings(cur());
      post({ cmd: 'profile', profile: cur().profile });
      return cur().profile;
    },
    resetProfile() { return this.saveProfile(null); },
    preview(kind, profile, ledIndex) {
      if (!PREVIEWS.includes(kind)) return false;
      post({ cmd: 'preview', kind, profile: profile ? led.normalizeProfile(profile) : null, led: Number.isInteger(ledIndex) ? ledIndex : undefined });
      return true;
    },
    /** ipcMain.handle only; every input is validated here. */
    registerIpc(ipcMain) {
      ipcMain.handle('peripherals:getState', () => status());
      ipcMain.handle('peripherals:setEnabled', (_e, on) => this.setEnabled(on === true));
      ipcMain.handle('peripherals:rescan', () => this.rescan());
      ipcMain.handle('peripherals:getProfile', () => ({ profile: cur().profile, defaults: led.normalizeProfile(null) }));
      ipcMain.handle('peripherals:saveProfile', (_e, p) => this.saveProfile(p));
      ipcMain.handle('peripherals:resetProfile', () => this.resetProfile());
      ipcMain.handle('peripherals:preview', (_e, kind, p, i) => this.preview(String(kind || ''), p && typeof p === 'object' ? p : null, Number.isInteger(i) ? i : undefined));
    },
    /** Give the wheel its own light mode back before the app exits. */
    installQuitHooks(app) {
      // Other services (wheel.js) also hold quit once for their own cleanup and
      // call app.quit() when done; keep holding until OUR restore has finished.
      let phase = 'running';
      app.on('before-quit', (e) => {
        if (phase === 'done' || (!worker && phase === 'running')) return;
        e.preventDefault();
        if (phase === 'stopping') return;
        phase = 'stopping';
        stopWorker().finally(() => { phase = 'done'; app.quit(); });
      });
    },
  };
}

module.exports = { createPeripheralsService, normalizeSettings };
