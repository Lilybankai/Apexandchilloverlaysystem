'use strict';
/**
 * shakerService.js — bass shakers, main-process side.
 *
 * Owns the shaker settings (top-level `shakers` in settings.json; see
 * shakerEngine.normalizeSettings) and the hidden synth window
 * (electron/shakers/shakers.html). The window exists only while it has work:
 * shakers switched on (and the panel's gate open), or their page open in the
 * panel (to list sound outputs and play Feel it). It reads the telemetry WS
 * itself, so main never parses frames.
 *
 * Panel IPC (preload: apex.peripherals.shakers):
 *   shakers:getState              → state
 *   shakers:setConfig  (patch)    → state   (saved, pushed to the window)
 *   shakers:page       (open)     → state   (page open: list outputs)
 *   shakers:outputs               → state   (list again)
 *   shakers:feel       (id)       → true
 * Pushed: 'shakers:state' through onChange, at most ~10 Hz.
 *
 * The pedal haptics run the same service with { engine: pedalEngine,
 * key: 'pedals', channel: 'pedals' }: their own settings key, IPC channels
 * (pedals:getState …) and hidden window (shakers.html?rig=pedals). Both
 * windows share one preload, so both report on 'shakers:report' and each
 * service takes only its own window's reports (isOurs).
 */

const shakerEngine = require('./shakerEngine');

const IDLE_CLOSE_MS = 20000; // page closed and shakers off: keep the window this long, then close it

function createShakerService({
  createWindow, getSettings, saveSettings, allowed = () => true, log = () => {}, onChange = () => {},
  engine = shakerEngine, key = 'shakers', channel = 'shakers',
}) {
  const S = engine;
  const tag = `[${channel}]`;
  let settingsCache = null;
  const cur = () => settingsCache || (settingsCache = S.normalizeSettings(getSettings()));
  let win = null;
  let ready = false;
  let pageOpen = false;
  let gateOpen = false;
  let wsUrl = null;
  let outputs = [];
  let synth = { state: 'idle', detail: '', output: null };
  let levels = { live: false, why: 'no telemetry', meters: S.meters(null) };
  let idleTimer = null;
  let emitTimer = null;
  let lastEmit = 0;
  let lastLogged = '';

  const play = () => gateOpen && cur().enabled;

  function status() {
    const s = cur();
    return {
      rig: channel,
      available: gateOpen,
      settings: s,
      effects: S.EFFECTS.map((e) => ({ id: e.id, name: e.name, from: e.from, feel: e.feel })),
      outputs,
      output: S.resolveOutput(outputs, s.deviceId, s.deviceLabel),
      synth,
      live: levels.live,
      why: levels.why,
      meters: levels.meters,
    };
  }

  function emit(now) {
    const send = () => { emitTimer = null; lastEmit = Date.now(); onChange(status()); };
    if (now) { clearTimeout(emitTimer); send(); return; }
    if (emitTimer) return;
    emitTimer = setTimeout(send, Math.max(0, 100 - (Date.now() - lastEmit)));
  }

  function send(msg) {
    if (win && ready && !win.isDestroyed()) {
      try { win.webContents.send('shakers:cmd', msg); } catch { /* closing */ }
    }
  }
  function pushConfig() { send({ type: 'config', settings: cur(), wsUrl, play: play() }); }

  function openWindow() {
    if (win && !win.isDestroyed()) return;
    ready = false;
    try { win = createWindow(); } catch (e) { win = null; log(`${tag} window failed: ${e && e.message}`); return; }
    win.on('closed', () => { win = null; ready = false; synth = { state: 'idle', detail: '', output: null }; emit(); });
  }
  function closeWindow() {
    clearTimeout(idleTimer); idleTimer = null;
    if (win && !win.isDestroyed()) { try { win.destroy(); } catch { /* gone */ } }
    win = null; ready = false;
    levels = { live: false, why: 'no telemetry', meters: S.meters(null) };
  }

  /** Window wanted? Open it, push config; not wanted: close it after a while. */
  function sync(settings) {
    if (settings) settingsCache = S.normalizeSettings(settings[key] !== undefined ? settings[key] : null);
    let ok = false;
    try { ok = !!allowed(settings); } catch { ok = false; }
    gateOpen = ok;
    const want = gateOpen && (cur().enabled || pageOpen);
    if (want) {
      clearTimeout(idleTimer); idleTimer = null;
      openWindow();
      pushConfig();
    } else if (win) {
      pushConfig(); // stop the sound now
      if (!gateOpen) closeWindow();
      else if (!idleTimer) idleTimer = setTimeout(closeWindow, IDLE_CLOSE_MS);
    }
    emit();
  }

  /** From the hidden window (main checks the sender). */
  function onReport(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ready') { ready = true; pushConfig(); send({ type: 'listOutputs' }); return; }
    if (msg.type === 'outputs' && Array.isArray(msg.list)) {
      outputs = msg.list.slice(0, 64)
        .filter((o) => o && typeof o.deviceId === 'string' && o.deviceId.length <= 200)
        .map((o) => ({ deviceId: o.deviceId, label: String(o.label || 'Sound output').slice(0, 120) }));
      emit(true);
      return;
    }
    if (msg.type === 'status') {
      synth = { state: String(msg.state || 'idle'), detail: String(msg.detail || '').slice(0, 200), output: msg.output && msg.output.label ? { label: String(msg.output.label).slice(0, 120) } : null };
      const line = `${synth.state}${synth.detail ? `: ${synth.detail}` : ''}${synth.output ? ` (${synth.output.label})` : ''}`;
      if (line !== lastLogged) { lastLogged = line; log(`${tag} ${line}`); }
      emit(true);
      return;
    }
    if (msg.type === 'levels') {
      const m = msg.meters && typeof msg.meters === 'object' ? msg.meters : {};
      const meters = {};
      for (const id of S.IDS) meters[id] = Math.max(0, Math.min(1, Number(m[id]) || 0));
      levels = { live: msg.live === true, why: String(msg.why || '').slice(0, 60), meters };
      emit();
    }
  }

  function setConfig(patch) {
    const before = cur();
    const next = S.applyPatch(before, patch);
    // a newly picked output: keep its label so a changed id can still find it
    if (patch && typeof patch.deviceId === 'string' && patch.deviceId !== before.deviceId) {
      const o = outputs.find((x) => x.deviceId === patch.deviceId);
      next.deviceLabel = !patch.deviceId ? '' : o ? o.label : before.deviceLabel;
    }
    settingsCache = S.normalizeSettings(next);
    saveSettings(settingsCache);
    sync();
    return status();
  }

  return {
    status,
    sync,
    onReport,
    setConfig,
    setTelemetryPort(httpPort, wsPath) {
      wsUrl = httpPort ? `ws://127.0.0.1:${httpPort}${wsPath || '/ws'}` : null;
      pushConfig();
    },
    setPage(open) { pageOpen = !!open; sync(); if (pageOpen) send({ type: 'listOutputs' }); return status(); },
    feel(id) { if (S.IDS.includes(id)) send({ type: 'feel', id }); return true; },
    /** The window is ours only if the report came from it. */
    isOurs(webContents) { return !!(win && !win.isDestroyed() && webContents === win.webContents); },
    close: closeWindow,
    registerIpc(ipcMain) {
      ipcMain.handle(`${channel}:getState`, () => status());
      ipcMain.handle(`${channel}:setConfig`, (_e, patch) => setConfig(patch));
      ipcMain.handle(`${channel}:page`, (_e, open) => this.setPage(open));
      ipcMain.handle(`${channel}:outputs`, () => { send({ type: 'listOutputs' }); return status(); });
      ipcMain.handle(`${channel}:feel`, (_e, id) => this.feel(String(id || '')));
      // shared by both rigs' windows (one preload): take only our own window's
      ipcMain.on('shakers:report', (e, msg) => { if (this.isOurs(e.sender)) onReport(msg); });
    },
  };
}

module.exports = { createShakerService };
