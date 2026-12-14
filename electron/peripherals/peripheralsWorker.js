'use strict';
/**
 * Peripherals worker thread. Owns everything that touches the OS:
 *  - listing USB devices (SetupAPI only, names Windows already cached, so no
 *    USB control transfer and nothing a wedged device can block on; see the
 *    2026-08-28 TONOR-mic stall)
 *  - the MOZA serial port (open, write LED frames, read replies, restore)
 *
 *  - the 30 Hz light loop, fed by its own client of the app's telemetry WS
 *    (like the engineer's), so main never parses frames at 30 Hz (main's
 *    status feed deliberately parses at ~4 Hz)
 *
 * Messages in (from main):
 *   { cmd: 'scan' }
 *   { cmd: 'connect', port }            open + save telemetry-mode + set mode 1
 *   { cmd: 'disconnect', exit? }        blank, restore saved mode, close
 *   { cmd: 'profile', profile }         light profile to run
 *   { cmd: 'telemetry', url }           ws://127.0.0.1:<port>/ws, or null to drop
 *   { cmd: 'preview', kind, profile?, led? }
 * Messages out:
 *   { ev: 'devices', devices }          [{ vid, pid, name, instanceId, port }]
 *   { ev: 'status', state, detail }     state: idle|connecting|connected|busy|error
 *   { ev: 'reason', reason }            what the lights show (rpm, shift, blue, preview...)
 *   { ev: 'telemetry', live }           whether the WS feed is up
 *   { ev: 'log', text }                 firmware log lines from the wheel
 */
const { parentPort } = require('worker_threads');
const moza = require('./mozaProtocol');
const { createLedLoop } = require('./ledLoop');

let koffi = null;
let api = null;

function loadApi() {
  if (api) return api;
  koffi = require('koffi');
  const setupapi = koffi.load('setupapi.dll');
  const k32 = koffi.load('kernel32.dll');
  const GUID = koffi.struct({ Data1: 'uint32', Data2: 'uint16', Data3: 'uint16', Data4: koffi.array('uint8', 8) });
  const DEVINFO = koffi.struct({ cbSize: 'uint32', ClassGuid: GUID, DevInst: 'uint32', Reserved: 'uintptr' });
  const PROPKEY = koffi.struct({ fmtid: GUID, pid: 'uint32' });
  const DCB = koffi.struct({
    DCBlength: 'uint32', BaudRate: 'uint32', flags: 'uint32', wReserved: 'uint16', XonLim: 'uint16', XoffLim: 'uint16',
    ByteSize: 'uint8', Parity: 'uint8', StopBits: 'uint8', XonChar: 'int8', XoffChar: 'int8', ErrorChar: 'int8',
    EofChar: 'int8', EvtChar: 'int8', wReserved1: 'uint16',
  });
  const TIMEOUTS = koffi.struct({ ReadInterval: 'uint32', ReadMult: 'uint32', ReadConst: 'uint32', WriteMult: 'uint32', WriteConst: 'uint32' });
  api = {
    GUID, DEVINFO, PROPKEY, DCB, TIMEOUTS,
    GetClassDevs: setupapi.func('void *SetupDiGetClassDevsW(void *g, str16 enumerator, void *hwnd, uint32 flags)'),
    EnumDeviceInfo: setupapi.func('bool SetupDiEnumDeviceInfo(void *set, uint32 idx, void *d)'),
    GetInstanceId: setupapi.func('bool SetupDiGetDeviceInstanceIdW(void *set, void *d, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req)'),
    GetProperty: setupapi.func('bool SetupDiGetDevicePropertyW(void *set, void *d, void *key, _Out_ uint32 *type, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req, uint32 flags)'),
    GetRegProp: setupapi.func('bool SetupDiGetDeviceRegistryPropertyW(void *set, void *d, uint32 prop, _Out_ uint32 *type, _Out_ uint8_t *buf, uint32 size, _Out_ uint32 *req)'),
    Destroy: setupapi.func('bool SetupDiDestroyDeviceInfoList(void *set)'),
    CreateFileW: k32.func('void *CreateFileW(str16 path, uint32 access, uint32 share, void *sa, uint32 disp, uint32 flags, void *tmpl)'),
    CloseHandle: k32.func('bool CloseHandle(void *h)'),
    WriteFile: k32.func('bool WriteFile(void *h, uint8_t *buf, uint32 n, _Out_ uint32 *written, void *ov)'),
    ReadFile: k32.func('bool ReadFile(void *h, _Out_ uint8_t *buf, uint32 n, _Out_ uint32 *read, void *ov)'),
    GetCommState: k32.func('bool GetCommState(void *h, _Inout_ void *dcb)'),
    SetCommState: k32.func('bool SetCommState(void *h, void *dcb)'),
    SetCommTimeouts: k32.func('bool SetCommTimeouts(void *h, void *t)'),
    PurgeComm: k32.func('bool PurgeComm(void *h, uint32 flags)'),
    GetLastError: k32.func('uint32 GetLastError()'),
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

// ---- serial session --------------------------------------------------------

let port = null;        // { h, name }
let savedMode = null;   // telemetry-mode before we took over
let lastColorsKey = '';
let readTimer = null;
const parser = new moza.FrameParser();
let pendingModeRead = null;

const post = (m) => { if (parentPort) parentPort.postMessage(m); };
const status = (state, detail = '') => post({ ev: 'status', state, detail, port: port ? port.name : '' });

function openPort(name) {
  const a = loadApi();
  const h = a.CreateFileW(`\\\\.\\${name}`, 0xc0000000, 0, null, 3, 0, null); // RW, exclusive, OPEN_EXISTING
  if (isBad(h)) {
    const err = a.GetLastError();
    return { err: err === 5 ? 'busy' : `open failed (${err})` };
  }
  const dcb = Buffer.alloc(koffi.sizeof(a.DCB));
  dcb.writeUInt32LE(dcb.length, 0);
  a.GetCommState(h, dcb);
  dcb.writeUInt32LE(115200, 4);
  // fBinary=1, fDtrControl=ENABLE(1<<4), fRtsControl=ENABLE(1<<12)
  dcb.writeUInt32LE(0x1 | (1 << 4) | (1 << 12), 8);
  const o = koffi.offsetof(a.DCB, 'ByteSize');
  dcb.writeUInt8(8, o); dcb.writeUInt8(0, o + 1); dcb.writeUInt8(0, o + 2);
  if (!a.SetCommState(h, dcb)) { a.CloseHandle(h); return { err: `port setup failed (${a.GetLastError()})` }; }
  const t = Buffer.alloc(20);
  t.writeUInt32LE(0xffffffff, 0); // reads return at once with whatever is there
  t.writeUInt32LE(0, 4); t.writeUInt32LE(0, 8);
  t.writeUInt32LE(0, 12); t.writeUInt32LE(100, 16); // writes give up after 100 ms
  a.SetCommTimeouts(h, t);
  a.PurgeComm(h, 0x0f);
  return { h };
}

function write(buf) {
  if (!port) return false;
  const a = loadApi();
  const n = [0];
  const ok = a.WriteFile(port.h, buf, buf.length, n, null);
  if (!ok || n[0] !== buf.length) { lost(`write failed (${a.GetLastError()})`); return false; }
  return true;
}

function pump() {
  if (!port) return;
  const a = loadApi();
  const buf = Buffer.alloc(512);
  const n = [0];
  if (!a.ReadFile(port.h, buf, buf.length, n, null)) { lost(`read failed (${a.GetLastError()})`); return; }
  if (!n[0]) return;
  for (const f of parser.push(buf.subarray(0, n[0]))) {
    if (f.log) { post({ ev: 'log', text: f.log }); continue; }
    const mode = moza.parseTelemetryModeReply(f);
    if (mode != null && pendingModeRead) { const r = pendingModeRead; pendingModeRead = null; r(mode); }
  }
}

function lost(why) {
  if (!port) return;
  try { loadApi().CloseHandle(port.h); } catch { /* ignore */ }
  port = null;
  stopLoop();
  clearInterval(readTimer); readTimer = null;
  status('error', why);
}

function readMode(timeoutMs) {
  return new Promise((resolve) => {
    pendingModeRead = resolve;
    write(moza.readTelemetryMode());
    setTimeout(() => { if (pendingModeRead === resolve) { pendingModeRead = null; resolve(null); } }, timeoutMs);
  });
}

async function connect(name) {
  if (port && port.name === name) { status('connected'); return; }
  if (port) await disconnect();
  status('connecting');
  const r = openPort(name);
  if (r.err) { status(r.err === 'busy' ? 'busy' : 'error', r.err); return; }
  port = { h: r.h, name };
  readTimer = setInterval(pump, 20);
  const mode = await readMode(400);
  if (!port) return;
  if (mode == null) {
    // No reply: not a wheel we know how to drive, or no rim attached.
    await disconnect('no reply from the wheel');
    return;
  }
  savedMode = mode;
  lastColorsKey = '';
  write(moza.writeTelemetryMode(1));
  status('connected', `mode was ${mode}`);
}

function frame(colors, mask) {
  if (!port) return;
  const key = colors.map((c) => `${c.r},${c.g},${c.b}`).join(';');
  if (key !== lastColorsKey) {
    for (const f of moza.writeColors(colors)) if (!write(f)) return;
    lastColorsKey = key;
  }
  write(moza.writeMask(mask));
}

async function disconnect(reason = '') {
  if (!port) { status('idle', reason); return; }
  write(moza.writeMask(0));
  if (savedMode != null && port) write(moza.writeTelemetryMode(savedMode));
  await new Promise((r) => setTimeout(r, 60));
  pump();
  if (port) {
    clearInterval(readTimer); readTimer = null;
    try { loadApi().CloseHandle(port.h); } catch { /* ignore */ }
    port = null;
  }
  savedMode = null;
  status('idle', reason);
}

// ---- light loop + telemetry feed -------------------------------------------

const loop = createLedLoop({
  send: (colors, mask) => frame(colors, mask),
  onReason: (reason) => post({ ev: 'reason', reason }),
});
let loopTimer = null;
function startLoop() {
  if (loopTimer) return;
  loop.resync();
  loopTimer = setInterval(() => { if (port) loop.tick(); }, 33);
}
function stopLoop() { clearInterval(loopTimer); loopTimer = null; }

let ws = null, wsUrl = null, wsRetry = null;
function setTelemetry(url) {
  if (url === wsUrl) return;
  wsUrl = url;
  clearTimeout(wsRetry); wsRetry = null;
  if (ws) { try { ws.removeAllListeners(); ws.terminate(); } catch { /* ignore */ } ws = null; }
  loop.setFrame(null);
  if (url) dialTelemetry();
}
function dialTelemetry() {
  if (!wsUrl) return;
  let WebSocket;
  try { WebSocket = require('ws'); } catch (e) { post({ ev: 'status', state: 'error', detail: 'ws module missing' }); return; }
  const sock = new WebSocket(wsUrl);
  ws = sock;
  sock.on('open', () => post({ ev: 'telemetry', live: true }));
  sock.on('message', (data) => {
    if (!port) return; // nothing to drive: don't spend the parse
    let f = null;
    try { f = JSON.parse(String(data)); } catch { return; }
    if (f && f.player) loop.setFrame(f);
  });
  sock.on('error', () => { /* close follows */ });
  sock.on('close', () => {
    if (ws !== sock) return;
    ws = null;
    loop.setFrame(null);
    post({ ev: 'telemetry', live: false });
    if (wsUrl) wsRetry = setTimeout(dialTelemetry, 3000);
  });
}

if (parentPort) parentPort.on('message', async (m) => {
  try {
    if (m.cmd === 'scan') post({ ev: 'devices', devices: scanUsb() });
    else if (m.cmd === 'connect') { await connect(m.port); if (port) startLoop(); }
    else if (m.cmd === 'disconnect') { stopLoop(); await disconnect(); if (m.exit) { setTelemetry(null); post({ ev: 'closed' }); } }
    else if (m.cmd === 'profile') loop.setProfile(m.profile);
    else if (m.cmd === 'telemetry') setTelemetry(m.url || null);
    else if (m.cmd === 'preview') loop.preview(m.kind, m.profile || null, m.led);
  } catch (e) {
    post({ ev: 'status', state: 'error', detail: String(e && e.message || e) });
  }
});

module.exports = { scanUsb }; // for the standalone probe/test
