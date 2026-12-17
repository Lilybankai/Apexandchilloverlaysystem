'use strict';
/**
 * Peripherals worker thread. Owns everything that touches the OS:
 *  - listing USB devices (SetupAPI only, names Windows already cached, so no
 *    USB control transfer and nothing a wedged device can block on; see the
 *    2026-08-28 TONOR-mic stall)
 *  - serial ports, one session per connected device, each run by a driver
 *    (drivers/: MOZA, SimHub-compatible bars), and Fanatec bases over USB HID
 *    (hidPort.js; their "port" is HID:0eb7:<pid>)
 *  - one 30 Hz light loop per device, fed by this worker's own client of the
 *    app's telemetry WS (like the engineer's), so main never parses frames at
 *    30 Hz (main's status feed deliberately parses at ~4 Hz)
 *
 * Messages in (from main):
 *   { cmd: 'scan' }
 *   { cmd: 'connect', port, driver }    open the port, run the driver's start()
 *                                       (refused as busy while the driver's
 *                                       yieldTo app runs; a live session is
 *                                       stopped within a second of it starting)
 *   { cmd: 'disconnect', port?, exit? } driver stop() (restore), close; no port = all
 *   { cmd: 'profile', profile }         light profile to run (fitted to each device)
 *   { cmd: 'telemetry', url }           ws://127.0.0.1:<port>/ws, or null to drop
 *   { cmd: 'preview', kind, profile?, led? }
 * Messages out:
 *   { ev: 'devices', devices }          [{ vid, pid, name, instanceId, port }]
 *   { ev: 'status', port, driver, state, detail, name?, ledCount? }
 *                                       state: idle|connecting|connected|busy|error
 *   { ev: 'reason', port, reason }      what a device's lights show (rpm, shift, blue, preview...)
 *   { ev: 'telemetry', live }           whether the WS feed is up
 *   { ev: 'log', port, text }           firmware log lines (MOZA)
 *   { ev: 'closed' }                    after disconnect { exit: true }
 */
const { parentPort } = require('worker_threads');
const serial = require('./serialPort');
const hidPort = require('./hidPort');
const processes = require('./processes');
const drivers = require('./drivers');
const { createLedLoop } = require('./ledLoop');

let koffi = null;
let api = null;

function loadApi() {
  if (api) return api;
  koffi = require('koffi');
  const setupapi = koffi.load('setupapi.dll');
  const GUID = koffi.struct({ Data1: 'uint32', Data2: 'uint16', Data3: 'uint16', Data4: koffi.array('uint8', 8) });
  const DEVINFO = koffi.struct({ cbSize: 'uint32', ClassGuid: GUID, DevInst: 'uint32', Reserved: 'uintptr' });
  const PROPKEY = koffi.struct({ fmtid: GUID, pid: 'uint32' });
  api = {
    PROPKEY, DEVINFO,
    GetClassDevs: setupapi.func('void *SetupDiGetClassDevsW(void *g, str16 enumerator, void *hwnd, uint32 flags)'),
    EnumDeviceInfo: setupapi.func('bool SetupDiEnumDeviceInfo(void *set, uint32 idx, void *d)'),
    GetInstanceId: setupapi.func('bool SetupDiGetDeviceInstanceIdW(void *set, void *d, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req)'),
    GetProperty: setupapi.func('bool SetupDiGetDevicePropertyW(void *set, void *d, void *key, _Out_ uint32 *type, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req, uint32 flags)'),
    GetRegProp: setupapi.func('bool SetupDiGetDeviceRegistryPropertyW(void *set, void *d, uint32 prop, _Out_ uint32 *type, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req)'),
    Destroy: setupapi.func('bool SetupDiDestroyDeviceInfoList(void *set)'),
  };
  return api;
}

const wstr = (buf) => { const s = buf.toString('utf16le'); const i = s.indexOf('\0'); return (i < 0 ? s : s.slice(0, i)).trim(); };
const isBad = (h) => { if (!h) return true; const a = koffi.address(h); return a === 0n || a === 0xffffffffffffffffn; };

// DEVPKEY_Device_BusReportedDeviceDesc {540b947e-8b40-45bc-a8a2-6a0b894cbda2}, 4
const BUS_DESC_KEY = { fmtid: { Data1: 0x540b947e, Data2: 0x8b40, Data3: 0x45bc, Data4: [0xa8, 0xa2, 0x6a, 0x0b, 0x89, 0x4c, 0xbd, 0xa2] }, pid: 4 };
const SPDRP_FRIENDLYNAME = 0x0c;
const SPDRP_DEVICEDESC = 0x00;

/** All present USB devices and interfaces. Pure SetupAPI: never talks to the device. */
function scanUsb() {
  const a = loadApi();
  const set = a.GetClassDevs(null, 'USB', null, 0x2 | 0x4); // PRESENT | ALLCLASSES
  if (isBad(set)) return [];
  const out = [];
  try {
    const keyBuf = Buffer.alloc(koffi.sizeof(a.PROPKEY));
    koffi.encode(keyBuf, a.PROPKEY, BUS_DESC_KEY);
    for (let i = 0; i < 512; i++) {
      const di = Buffer.alloc(koffi.sizeof(a.DEVINFO));
      di.writeUInt32LE(koffi.sizeof(a.DEVINFO), 0);
      if (!a.EnumDeviceInfo(set, i, di)) break;
      const idBuf = Buffer.alloc(1024);
      if (!a.GetInstanceId(set, di, idBuf, 512, [0])) continue;
      const instanceId = wstr(idBuf);
      const m = /VID_([0-9A-F]{4})&PID_([0-9A-F]{4})(?:&MI_([0-9A-F]{2}))?/i.exec(instanceId);
      if (!m) continue;
      const text = Buffer.alloc(1024);
      let busDesc = '';
      if (a.GetProperty(set, di, keyBuf, [0], text, text.length, [0], 0)) busDesc = wstr(text);
      text.fill(0);
      let friendly = '';
      if (a.GetRegProp(set, di, SPDRP_FRIENDLYNAME, [0], text, text.length, [0])) friendly = wstr(text);
      text.fill(0);
      let desc = '';
      if (a.GetRegProp(set, di, SPDRP_DEVICEDESC, [0], text, text.length, [0])) desc = wstr(text);
      const port = (/\((COM\d+)\)/i.exec(friendly) || [])[1] || '';
      out.push({
        vid: m[1].toLowerCase(), pid: m[2].toLowerCase(), mi: m[3] || '',
        name: busDesc || friendly || desc, friendly, port, instanceId,
      });
    }
  } finally { a.Destroy(set); }
  return out;
}

// ---- device sessions --------------------------------------------------------

const post = (m) => { if (parentPort) parentPort.postMessage(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** port name -> { port, driver, session, loop, state } */
const live = new Map();
let profile = null;

function status(portName, driverId, state, detail = '', extra = {}) {
  post({ ev: 'status', port: portName, driver: driverId, state, detail, ...extra });
}

/**
 * A driver's vendor app (driver.yieldTo, e.g. MOZA Pit House) is running: its
 * detail line, else ''. That app needs the same port, so Apex lets go.
 */
function yieldingTo(driver) {
  if (!driver || !driver.yieldTo) return '';
  try { return processes.running(driver.yieldTo.exe).size ? driver.yieldTo.detail : ''; } catch { return ''; }
}

const YIELD_CHECK_MS = 1000;
let yieldCheckAt = 0;
function checkYield(now) {
  if (now - yieldCheckAt < YIELD_CHECK_MS) return;
  yieldCheckAt = now;
  const seen = new Map(); // driver id -> detail ('' = carry on)
  for (const [name, s] of live) {
    if (s.state !== 'connected' || !s.driver.yieldTo) continue;
    if (!seen.has(s.driver.id)) seen.set(s.driver.id, yieldingTo(s.driver));
    const why = seen.get(s.driver.id);
    if (why) disconnect(name, 'busy', why); // clean stop: MOZA gets its telemetry mode back
  }
}

let pumpTimer = null;
function pumpAll() {
  const now = Date.now();
  checkYield(now);
  for (const [name, s] of live) {
    const buf = s.port.read();
    if (buf === null) { drop(name, s.port.lastError || 'device unplugged'); continue; }
    if (buf.length) s.session.onData(buf);
    if (s.session.tick) s.session.tick(now);
    if (s.session.failed) drop(name, s.session.failed);
  }
}
let loopTimer = null;
function tickAll() {
  for (const s of live.values()) if (s.state === 'connected') s.loop.tick();
}
function ensureTimers() {
  if (live.size && !pumpTimer) { pumpTimer = setInterval(pumpAll, 20); loopTimer = setInterval(tickAll, 33); }
  if (!live.size && pumpTimer) { clearInterval(pumpTimer); clearInterval(loopTimer); pumpTimer = loopTimer = null; }
}

/** Lost without a clean stop (unplugged, write failed). */
function drop(name, why) {
  const s = live.get(name);
  if (!s) return;
  live.delete(name);
  s.port.close();
  ensureTimers();
  status(name, s.driver.id, 'error', why);
}

async function connect(portName, driverId) {
  const driver = drivers.byId(driverId);
  if (!driver) { status(portName, driverId, 'error', 'unknown driver'); return; }
  const have = live.get(portName);
  if (have && have.driver.id === driverId && have.state !== 'stopping') { if (have.state === 'connected') status(portName, driverId, 'connected', '', { name: have.name, ledCount: have.loop.ledCount }); return; }
  if (have) await disconnect(portName);
  const yieldWhy = yieldingTo(driver);
  if (yieldWhy) { status(portName, driverId, 'busy', yieldWhy); return; } // never touch the port while its vendor app runs
  status(portName, driverId, 'connecting');
  const hid = driver.transport === 'hid';
  const hidPid = hid ? (/^HID:[0-9a-f]{4}:([0-9a-f]{4})$/i.exec(portName) || [])[1] : '';
  if (hid && !hidPid) { status(portName, driverId, 'error', 'not a HID device'); return; }
  const r = hid ? hidPort.open(hidPid) : serial.open(portName, driver.serial);
  if (r.err) { status(portName, driverId, r.err === 'busy' ? 'busy' : 'error', r.err); return; }
  const port = r.port;
  const base = { log: (text) => post({ ev: 'log', port: portName, text }), sleep, now: () => Date.now() };
  const io = hid
    ? { ...base, command: (b) => port.command(b), rev: (b) => port.rev(b), input: () => port.input(), hasCommand: port.hasCommand, hasRev: port.hasRev }
    : { ...base, write: (b) => port.write(b) };
  if (hid) base.log(`HID collections: ${port.describe}`);
  const s = { port, driver, session: driver.createSession(io), loop: null, state: 'starting', name: '' };
  live.set(portName, s);
  ensureTimers();
  let res;
  try { res = await s.session.start(); } catch (e) { res = { ok: false, detail: String(e && e.message || e) }; }
  if (live.get(portName) !== s) return; // dropped while starting
  if (!res.ok) {
    live.delete(portName);
    port.close();
    ensureTimers();
    status(portName, driverId, 'idle', res.detail || 'no reply');
    return;
  }
  s.name = res.name || driver.label;
  s.loop = createLedLoop({
    ledCount: res.ledCount,
    send: (colors, lit) => s.session.frame(colors, lit),
    onReason: (reason) => post({ ev: 'reason', port: portName, reason }),
  });
  if (profile) s.loop.setProfile(profile);
  if (lastFrame && Date.now() - lastFrameAt < 1000) s.loop.setFrame(lastFrame);
  s.state = 'connected';
  status(portName, driverId, 'connected', res.detail || '', { name: s.name, ledCount: s.loop.ledCount });
}

async function disconnect(portName, endState = 'idle', endDetail = '') {
  const names = portName ? [portName] : [...live.keys()];
  await Promise.all(names.map(async (name) => {
    const s = live.get(name);
    if (!s) return;
    s.state = 'stopping';
    try { await s.session.stop(); } catch { /* restore is best effort */ }
    pumpAll(); // drain replies (MOZA logs the restore)
    if (live.get(name) === s) { live.delete(name); s.port.close(); }
    status(name, s.driver.id, endState, endDetail);
  }));
  ensureTimers();
}

// ---- telemetry feed ----------------------------------------------------------

let lastFrame = null;
let lastFrameAt = 0;
function setFrame(f) {
  lastFrame = f;
  lastFrameAt = Date.now();
  for (const s of live.values()) {
    if (!s.loop) continue;
    s.loop.setFrame(f);
    if (s.state === 'connected') s.loop.tick(); // light the bar on the new frame now, not on the next 33 ms tick
  }
}

let ws = null, wsUrl = null, wsRetry = null;
function setTelemetry(url) {
  if (url === wsUrl) return;
  wsUrl = url;
  clearTimeout(wsRetry); wsRetry = null;
  if (ws) { try { ws.removeAllListeners(); ws.terminate(); } catch { /* ignore */ } ws = null; }
  setFrame(null);
  if (url) dialTelemetry();
}
function dialTelemetry() {
  if (!wsUrl) return;
  let WebSocket;
  try { WebSocket = require('ws'); } catch (e) { post({ ev: 'log', port: '', text: 'ws module missing' }); return; }
  const sock = new WebSocket(wsUrl);
  ws = sock;
  sock.on('open', () => post({ ev: 'telemetry', live: true }));
  sock.on('message', (data) => {
    if (!live.size) return; // nothing to drive: don't spend the parse
    let f = null;
    try { f = JSON.parse(String(data)); } catch { return; }
    if (f && f.player) setFrame(f);
  });
  sock.on('error', () => { /* close follows */ });
  sock.on('close', () => {
    if (ws !== sock) return;
    ws = null;
    setFrame(null);
    post({ ev: 'telemetry', live: false });
    if (wsUrl) wsRetry = setTimeout(dialTelemetry, 3000);
  });
}

if (parentPort) parentPort.on('message', async (m) => {
  try {
    if (m.cmd === 'scan') post({ ev: 'devices', devices: scanUsb() });
    else if (m.cmd === 'connect') await connect(String(m.port || ''), String(m.driver || ''));
    else if (m.cmd === 'disconnect') { await disconnect(m.port || null); if (m.exit) { setTelemetry(null); post({ ev: 'closed' }); } }
    else if (m.cmd === 'profile') { profile = m.profile; for (const s of live.values()) if (s.loop) s.loop.setProfile(profile); }
    else if (m.cmd === 'telemetry') setTelemetry(m.url || null);
    else if (m.cmd === 'preview') { for (const s of live.values()) if (s.loop) s.loop.preview(m.kind, m.profile || null, m.led); }
  } catch (e) {
    post({ ev: 'log', port: m && m.port || '', text: `worker: ${String(e && e.message || e)}` });
  }
});

module.exports = { scanUsb }; // for the standalone probe/test
