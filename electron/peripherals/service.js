'use strict';
/**
 * Peripherals service (main process). Thin on purpose: settings, which devices
 * to drive, and the tab's IPC. Everything that touches hardware or runs at
 * 30 Hz lives in the worker (peripheralsWorker.js), so nothing here can block
 * the main thread.
 *
 * Which devices get connected:
 *  - a driver says autoConnect (a MOZA base; a board named "SHd,..." built
 *    with SimHub's firmware builder): straight away
 *  - a device the user found before with "Find lights" (remembered by
 *    vid:pid@port): straight away
 *  - Arduino-type boards a driver mayProbe: only when the user presses "Find
 *    lights". Opening one can reset it, and it might be something else (a 3D
 *    printer, a button box), so we never knock on those ports unasked. A board
 *    that doesn't answer is left alone for the rest of the session.
 *
 * It does nothing unless allowed() says so (main: signed in + entitled; every
 * channel since stable 1.3.27, beta-only before).
 */
const path = require('path');
const { Worker } = require('worker_threads');
const led = require('./ledEngine');
const catalog = require('./catalog');
const drivers = require('./drivers');
const { PREVIEWS } = require('./ledLoop');

const SCAN_IDLE_MS = 5000;       // look for devices / retry a busy port
const SCAN_CONNECTED_MS = 15000; // notice an unplug
const MAX_REMEMBERED = 16;
const RETRY_NO_REPLY_MS = 15000; // e.g. a MOZA base with no rim on it yet

const deviceKey = (d) => `${d.vid}:${d.pid}@${d.port}`;

function normalizeSettings(s) {
  const src = s && typeof s === 'object' ? s : {};
  const remembered = Array.isArray(src.remembered)
    ? src.remembered
      .filter((r) => r && typeof r.key === 'string' && /^[0-9a-f]{4}:[0-9a-f]{4}@COM\d+$/i.test(r.key) && drivers.byId(r.driver))
      .slice(0, MAX_REMEMBERED)
      .map((r) => ({ key: r.key, driver: r.driver }))
    : [];
  return { enabled: typeof src.enabled === 'boolean' ? src.enabled : true, profile: led.normalizeProfile(src.profile), remembered };
}

function createPeripheralsService({
  getSettings, saveSettings, allowed = () => true, log = () => {}, onChange = () => {},
  workerPath, workerData, tap,
}) {
  let worker = null;
  let settingsCache = null; // read lazily: the service is built while main.js is still loading
  const cur = () => settingsCache || (settingsCache = normalizeSettings(getSettings()));
  let devices = [];
  /** port -> { state, detail, port, driver, name, ledCount, reason, key, probe } */
  const conns = new Map();
  const notAnswering = new Set(); // device keys that failed a probe (or were forgotten) this session
  let probing = false;
  let scanTimer = null;
  let telemetryUrl = null;
  let telemetryLive = false;
  let firmwareLog = [];
  const loggedOnce = new Set();
  let stopping = false;
  let emitTimer = null;
  let gateOpen = false; // last allowed() verdict; status() must not re-read settings from disk

  const IDLE = { state: 'idle', detail: '', port: '', driver: '', name: '', ledCount: 0, reason: 'idle', key: '', probe: false };
  const connList = () => [...conns.values()];
  function primary() {
    const list = connList();
    return list.find((c) => c.state === 'connected')
      || list.find((c) => c.state === 'busy' || c.state === 'connecting' || c.state === 'error')
      || list[0] || IDLE;
  }

  function status() {
    const p = primary();
    const target = p.port ? devices.find((d) => d.port === p.port) : devices.find((d) => d.support === 'supported');
    return {
      available: gateOpen,
      enabled: cur().enabled,
      devices,
      connection: { state: p.state, detail: p.detail, port: p.port, driver: p.driver, name: p.name, ledCount: p.ledCount },
      connections: connList().map(({ state, detail, port, driver, name, ledCount, reason }) => ({ state, detail, port, driver, name, ledCount, reason })),
      target: target ? { key: target.key, name: target.name, port: target.port } : null,
      reason: p.state === 'connected' ? p.reason : 'idle',
      telemetry: telemetryLive,
      probing,
      canProbe: devices.some((d) => d.support === 'probe'),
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

  /** Which driver (if any) should run this device without asking. */
  function autoDriver(d) {
    if (!d.port) return null;
    const key = deviceKey(d);
    if (notAnswering.has(key)) return null;
    const rem = cur().remembered.find((r) => r.key === key);
    if (rem) return rem.driver;
    const drv = drivers.DRIVERS.find((x) => x.autoConnect(d));
    return drv ? drv.id : null;
  }

  /** catalog rows + what the drivers and this session know about each one. */
  function annotate(list) {
    return list.map((d) => {
      const c = d.port ? conns.get(d.port) : null;
      const auto = autoDriver(d);
      const out = { ...d, driver: auto || '' };
      if (c && c.state === 'connected') {
        return { ...out, driver: c.driver, support: 'supported', note: `${c.name}: ${c.ledCount} lights, run by Apex` };
      }
      if (auto) return { ...out, support: 'supported', note: d.support === 'supported' ? d.note : 'Light bar Apex found before' };
      if (d.port && drivers.DRIVERS.some((x) => x.mayProbe(d))) {
        return notAnswering.has(deviceKey(d))
          ? { ...out, support: 'planned', note: 'Checked: not a SimHub light bar' }
          : { ...out, support: 'probe', note: 'Could be a SimHub-compatible light bar. Press Find lights' };
      }
      return out;
    });
  }

  function onWorker(m) {
    if (m.ev === 'devices') {
      devices = annotate(catalog.classify(m.devices));
      // a device that vanished from the scan: let the worker go
      const ports = new Set(devices.filter((d) => d.port).map((d) => d.port));
      for (const c of connList()) {
        if (!ports.has(c.port)) {
          if (c.state === 'connected' || c.state === 'connecting') post({ cmd: 'disconnect', port: c.port });
          conns.delete(c.port);
        }
      }
      maybeConnect();
      emit();
    } else if (m.ev === 'status') {
      if (!m.port) return;
      const was = conns.get(m.port);
      const d = devices.find((x) => x.port === m.port);
      const c = {
        ...IDLE, ...(was || {}),
        state: m.state, detail: m.detail || '', port: m.port, driver: m.driver || (was && was.driver) || '',
        name: m.name || (was && was.name) || (d && d.name) || '', ledCount: m.ledCount || (was && was.ledCount) || 0,
        key: d ? deviceKey(d) : (was && was.key) || '',
      };
      if (m.state !== 'connected') c.reason = 'idle';
      // log each change once (a busy port is retried every scan: don't log every retry)
      const line = `${c.driver} ${m.state}${m.detail ? `: ${m.detail}` : ''}`;
      if (['error', 'busy', 'connected'].includes(m.state) && c.logged !== line) log(`[peripherals] ${m.port} ${line}`);
      if (m.state !== 'connecting') c.logged = line;
      if (c.probe && m.state === 'connected') { remember(c.key, c.driver); c.probe = false; }
      if (c.probe && m.state === 'idle') {
        // no SimHub reply: not ours, don't knock again this session
        notAnswering.add(c.key);
        conns.delete(m.port);
      } else {
        conns.set(m.port, c);
      }
      if (probing && !connList().some((x) => x.probe && x.state === 'connecting')) probing = false;
      devices = annotate(devices);
      scheduleScan();
      emit();
    } else if (m.ev === 'reason') {
      const c = conns.get(m.port);
      if (c) { c.reason = m.reason; emit(); }
    } else if (m.ev === 'telemetry') {
      telemetryLive = !!m.live;
      emit();
    } else if (m.ev === 'log') {
      firmwareLog.push(m.text);
      // a Fanatec base's HID layout: into the app log once, so a first test tells us what it has
      if (/^HID collections/.test(String(m.text)) && !loggedOnce.has(m.text)) { loggedOnce.add(m.text); log(`[peripherals] ${m.port} ${m.text}`); }
      if (firmwareLog.length > 20) firmwareLog = firmwareLog.slice(-20);
    }
  }

  function remember(key, driver) {
    if (!key || cur().remembered.some((r) => r.key === key && r.driver === driver)) return;
    const remembered = [{ key, driver }, ...cur().remembered.filter((r) => r.key !== key)].slice(0, MAX_REMEMBERED);
    settingsCache = { ...cur(), remembered };
    saveSettings(cur());
  }

  function connectTo(d, driver, probe = false) {
    const c = conns.get(d.port);
    if (c && (c.state === 'connected' || c.state === 'connecting')) return;
    // a busy or failed port is retried on each scan (the user may close Pit House / SimHub)
    conns.set(d.port, { ...IDLE, ...(c || {}), state: 'connecting', detail: '', port: d.port, driver, name: d.name, key: deviceKey(d), probe, triedAt: Date.now() });
    post({ cmd: 'connect', port: d.port, driver });
  }

  function maybeConnect() {
    if (stopping || !worker || !cur().enabled) return;
    for (const d of devices) {
      const drv = autoDriver(d);
      if (!drv) continue;
      const c = conns.get(d.port);
      if (c && c.state === 'idle' && c.detail && Date.now() - (c.triedAt || 0) < RETRY_NO_REPLY_MS) continue; // didn't answer: not every scan
      connectTo(d, drv);
    }
  }

  /** "Find lights": knock on every Arduino-type port once. */
  function probe() {
    if (stopping || !worker || !cur().enabled) return status();
    let any = false;
    for (const d of devices) {
      if (d.support !== 'probe') continue;
      const drv = drivers.DRIVERS.find((x) => x.mayProbe(d));
      if (!drv) continue;
      any = true;
      connectTo(d, drv.id, true);
    }
    probing = any;
    emit();
    return status();
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    if (stopping || !worker) return;
    const anyConnected = connList().some((c) => c.state === 'connected');
    scanTimer = setTimeout(() => { post({ cmd: 'scan' }); scheduleScan(); }, anyConnected ? SCAN_CONNECTED_MS : SCAN_IDLE_MS);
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
      for (const c of connList()) conns.set(c.port, { ...c, state: 'error', detail: 'worker stopped', reason: 'idle' });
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
      const done = setTimeout(resolve, 1200);
      w.on('message', (m) => { if (m.ev === 'closed') { clearTimeout(done); resolve(); } });
      w.postMessage({ cmd: 'disconnect', exit: true });
    });
    worker = null;
    try { await w.terminate(); } catch { /* ignore */ }
    conns.clear();
    probing = false;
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
    probe,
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
    /** Stop driving a device Apex found, and don't connect to it again. */
    forget(port) {
      const c = conns.get(String(port || ''));
      if (!c) return status();
      if (c.key) {
        settingsCache = { ...cur(), remembered: cur().remembered.filter((r) => r.key !== c.key) };
        saveSettings(cur());
        notAnswering.add(c.key);
      }
      post({ cmd: 'disconnect', port: c.port });
      devices = annotate(devices);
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
      ipcMain.handle('peripherals:probe', () => this.probe());
      ipcMain.handle('peripherals:forget', (_e, port) => this.forget(typeof port === 'string' && /^COM\d+$/i.test(port) ? port : ''));
      ipcMain.handle('peripherals:getProfile', () => ({ profile: cur().profile, defaults: led.normalizeProfile(null) }));
      ipcMain.handle('peripherals:saveProfile', (_e, p) => this.saveProfile(p));
      ipcMain.handle('peripherals:resetProfile', () => this.resetProfile());
      ipcMain.handle('peripherals:preview', (_e, kind, p, i) => this.preview(String(kind || ''), p && typeof p === 'object' ? p : null, Number.isInteger(i) ? i : undefined));
    },
    /** Give every device its own light settings back before the app exits. */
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

module.exports = { createPeripheralsService, normalizeSettings, deviceKey };
