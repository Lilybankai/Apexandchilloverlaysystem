'use strict';
/**
 * Windows HID for the peripherals worker (koffi; never on main). Written for
 * the Fanatec rev lights (drivers/fanatec.js), and deliberately narrow:
 *
 *  - lists only HID paths whose vendor is Fanatec (vid_0eb7); nothing else on
 *    the PC is opened, not even to read its caps (2026-08-28: a HID device
 *    that never answers can block a caller for ~10 s)
 *  - never asks a device for strings (no HidD_Get*String)
 *  - caps come from HidD_GetPreparsedData / HidP_*, which read the report
 *    descriptor Windows already holds (no USB traffic)
 *  - every transfer is overlapped with a timeout (write 100 ms, read 150 ms)
 *    and cancelled if the device doesn't finish, so a stuck base can't stall
 *    the 30 Hz light loop
 *
 * A Fanatec base shows Windows several HID collections (one path each). The
 * command report (id 01, 7 bytes) and the 64-byte rev report (id ff) can sit
 * in different collections; open() finds each by the output report ids the
 * collection declares, and the rim-id input report (id 01) the same way.
 *
 *   list()      → [{ path, pid, usagePage, usage, inLen, outLen, inIds, outIds }]
 *   open(pid)   → { err } | { port }
 *   port.command(bytes7) / port.rev(buf64) → bool    (output reports)
 *   port.input() → Buffer|null                        (one input report, read)
 *   port.read()  → empty Buffer while healthy, null once the device is gone
 *   port.close()
 */

let koffi = null;
let api = null;

const FANATEC = /vid_0eb7&pid_([0-9a-f]{4})/i;
// GUID_DEVINTERFACE_HID {4D1E55B2-F16F-11CF-88CB-001111000030}
const HID_GUID = Buffer.from([0xb2, 0x55, 0x1e, 0x4d, 0x6f, 0xf1, 0xcf, 0x11, 0x88, 0xcb, 0x00, 0x11, 0x11, 0x00, 0x00, 0x30]);
const IOCTL_HID_SET_OUTPUT_REPORT = 0xb0195;
const IOCTL_HID_GET_INPUT_REPORT = 0xb01a2;
const HIDP_STATUS_SUCCESS = 0x00110000;
const ERROR_IO_PENDING = 997;
const WAIT_OBJECT_0 = 0;
const WRITE_TIMEOUT_MS = 100;
const READ_TIMEOUT_MS = 150;
const FAILS_BEFORE_GONE = 3;

function loadApi() {
  if (api) return api;
  koffi = require('koffi');
  const k32 = koffi.load('kernel32.dll');
  const setupapi = koffi.load('setupapi.dll');
  const hid = koffi.load('hid.dll');
  api = {
    GetClassDevs: setupapi.func('void *SetupDiGetClassDevsW(void *g, void *enumerator, void *hwnd, uint32 flags)'),
    EnumInterfaces: setupapi.func('bool SetupDiEnumDeviceInterfaces(void *set, void *dev, void *g, uint32 idx, void *data)'),
    InterfaceDetail: setupapi.func('bool SetupDiGetDeviceInterfaceDetailW(void *set, void *data, void *detail, uint32 size, _Out_ uint32 *req, void *dev)'),
    Destroy: setupapi.func('bool SetupDiDestroyDeviceInfoList(void *set)'),
    CreateFileW: k32.func('void *CreateFileW(str16 path, uint32 access, uint32 share, void *sa, uint32 disp, uint32 flags, void *tmpl)'),
    CloseHandle: k32.func('bool CloseHandle(void *h)'),
    CreateEventW: k32.func('void *CreateEventW(void *sa, bool manual, bool initial, void *name)'),
    ResetEvent: k32.func('bool ResetEvent(void *h)'),
    ReadFile: k32.func('bool ReadFile(void *h, void *buf, uint32 n, _Out_ uint32 *got, void *ov)'),
    DeviceIoControl: k32.func('bool DeviceIoControl(void *h, uint32 code, void *inBuf, uint32 inLen, void *outBuf, uint32 outLen, _Out_ uint32 *ret, void *ov)'),
    WaitForSingleObject: k32.func('uint32 WaitForSingleObject(void *h, uint32 ms)'),
    GetOverlappedResult: k32.func('bool GetOverlappedResult(void *h, void *ov, _Out_ uint32 *n, bool wait)'),
    CancelIoEx: k32.func('bool CancelIoEx(void *h, void *ov)'),
    GetLastError: k32.func('uint32 GetLastError()'),
    GetPreparsedData: hid.func('bool HidD_GetPreparsedData(void *h, _Out_ void **pp)'),
    FreePreparsedData: hid.func('bool HidD_FreePreparsedData(void *pp)'),
    GetCaps: hid.func('int32 HidP_GetCaps(void *pp, void *caps)'),
    GetValueCaps: hid.func('int32 HidP_GetValueCaps(int32 type, void *caps, _Inout_ uint16 *len, void *pp)'),
    GetButtonCaps: hid.func('int32 HidP_GetButtonCaps(int32 type, void *caps, _Inout_ uint16 *len, void *pp)'),
  };
  return api;
}

const isBad = (h) => { if (!h) return true; const a = koffi.address(h); return a === 0n || a === 0xffffffffffffffffn; };
const wstr = (buf, from) => { const s = buf.subarray(from).toString('utf16le'); const i = s.indexOf('\0'); return i < 0 ? s : s.slice(0, i); };

/** HID interface paths of Fanatec devices. SetupAPI only. */
function fanatecPaths() {
  const a = loadApi();
  const set = a.GetClassDevs(HID_GUID, null, null, 0x2 | 0x10); // PRESENT | DEVICEINTERFACE
  if (isBad(set)) return [];
  const out = [];
  try {
    for (let i = 0; i < 256; i++) {
      const data = Buffer.alloc(32); // SP_DEVICE_INTERFACE_DATA (x64)
      data.writeUInt32LE(32, 0);
      if (!a.EnumInterfaces(set, null, HID_GUID, i, data)) break;
      const detail = Buffer.alloc(4 + 2 * 1024);
      detail.writeUInt32LE(8, 0); // cbSize of SP_DEVICE_INTERFACE_DETAIL_DATA_W on x64
      if (!a.InterfaceDetail(set, data, detail, detail.length, [0], null)) continue;
      const path = wstr(detail, 4);
      const m = FANATEC.exec(path);
      if (m) out.push({ path, pid: m[1].toLowerCase() });
    }
  } finally { a.Destroy(set); }
  return out;
}

/** Report ids a collection declares for one direction (0 = input, 1 = output). */
function reportIds(pp, type, nValue, nButton) {
  const a = loadApi();
  const ids = new Set();
  const take = (fn, n) => {
    if (!n) return;
    const buf = Buffer.alloc(72 * n); // HIDP_VALUE_CAPS / HIDP_BUTTON_CAPS are both 72 bytes
    const len = [n];
    if (fn(type, buf, len, pp) !== HIDP_STATUS_SUCCESS) return;
    for (let i = 0; i < len[0]; i++) ids.add(buf[72 * i + 2]); // ReportID at offset 2
  };
  take(a.GetValueCaps, nValue);
  take(a.GetButtonCaps, nButton);
  return [...ids].sort((x, y) => x - y);
}

/** Caps of one path, opened with no access (allowed even while another app holds it). */
function capsOf(path) {
  const a = loadApi();
  const h = a.CreateFileW(path, 0, 3, null, 3, 0, null);
  if (isBad(h)) return null;
  try {
    const pp = [null];
    if (!a.GetPreparsedData(h, pp) || !pp[0]) return null;
    try {
      const c = Buffer.alloc(64); // HIDP_CAPS
      if (a.GetCaps(pp[0], c) !== HIDP_STATUS_SUCCESS) return null;
      return {
        usage: c.readUInt16LE(0), usagePage: c.readUInt16LE(2),
        inLen: c.readUInt16LE(4), outLen: c.readUInt16LE(6),
        inIds: reportIds(pp[0], 0, c.readUInt16LE(48), c.readUInt16LE(46)),
        outIds: reportIds(pp[0], 1, c.readUInt16LE(54), c.readUInt16LE(52)),
      };
    } finally { a.FreePreparsedData(pp[0]); }
  } finally { a.CloseHandle(h); }
}

function list() {
  return fanatecPaths().map((p) => ({ ...p, ...(capsOf(p.path) || { usage: 0, usagePage: 0, inLen: 0, outLen: 0, inIds: [], outIds: [] }) }));
}

/** One opened collection with timed, cancellable transfers. */
function openHandle(path) {
  const a = loadApi();
  const h = a.CreateFileW(path, 0xc0000000, 3, null, 3, 0x40000000, null); // RW, shared, OVERLAPPED
  if (isBad(h)) return { err: a.GetLastError() };
  const ev = a.CreateEventW(null, true, false, null);
  const ov = Buffer.alloc(32); // OVERLAPPED (x64), hEvent at 24
  ov.writeBigUInt64LE(BigInt(koffi.address(ev)), 24);
  function io(code, inBuf, outBuf, timeoutMs) {
    ov.fill(0, 0, 24);
    a.ResetEvent(ev);
    const n = [0];
    let ok = code === 'read'
      ? a.ReadFile(h, outBuf, outBuf.length, n, ov)
      : a.DeviceIoControl(h, code, inBuf, inBuf ? inBuf.length : 0, outBuf, outBuf ? outBuf.length : 0, n, ov);
    if (!ok) {
      const e = a.GetLastError();
      if (e !== ERROR_IO_PENDING) return { ok: false, err: `error ${e}` };
      if (a.WaitForSingleObject(ev, timeoutMs) !== WAIT_OBJECT_0) {
        a.CancelIoEx(h, ov);
        a.GetOverlappedResult(h, ov, n, true); // wait for the cancel, so ov and the buffers are free
        return { ok: false, err: 'timed out' };
      }
      ok = a.GetOverlappedResult(h, ov, n, false);
      if (!ok) return { ok: false, err: `error ${a.GetLastError()}` };
    }
    return { ok: true, n: n[0] };
  }
  return {
    setOutput: (buf) => io(IOCTL_HID_SET_OUTPUT_REPORT, buf, null, WRITE_TIMEOUT_MS),
    getInput: (buf) => io(IOCTL_HID_GET_INPUT_REPORT, buf, buf, READ_TIMEOUT_MS),
    readStream: (buf) => io('read', null, buf, READ_TIMEOUT_MS),
    close() { try { a.CloseHandle(h); } catch { /* gone */ } try { a.CloseHandle(ev); } catch { /* gone */ } },
  };
}

/**
 * Open the Fanatec base with this product id: the collections that carry the
 * command report (01), the rev report (ff) and the rim-id input report (01).
 */
function open(pid) {
  const want = String(pid || '').toLowerCase();
  if (!/^[0-9a-f]{4}$/.test(want)) return { err: 'not a Fanatec product id' };
  const cols = list().filter((c) => c.pid === want);
  if (!cols.length) return { err: 'base not found' };
  const cmdCol = cols.find((c) => c.outIds.includes(0x01));
  const revCol = cols.find((c) => c.outIds.includes(0xff));
  const inCol = cols.find((c) => c.inIds.includes(0x01)) || cols.find((c) => c.inIds.includes(0xff));
  const describe = cols.map((c) => `${c.usagePage.toString(16)}:${c.usage.toString(16)} in[${c.inIds.map((x) => x.toString(16))}]/${c.inLen} out[${c.outIds.map((x) => x.toString(16))}]/${c.outLen}`).join('; ');
  if (!cmdCol && !revCol) return { err: `no light channel found (${describe})` };
  const handles = new Map();
  const handleFor = (col) => {
    if (!col) return null;
    if (handles.has(col.path)) return handles.get(col.path);
    const r = openHandle(col.path);
    if (r.err) return { failed: r.err };
    handles.set(col.path, r);
    return r;
  };
  const cmd = handleFor(cmdCol);
  const rev = handleFor(revCol);
  const inp = handleFor(inCol);
  const failed = [cmd, rev, inp].find((x) => x && x.failed);
  if (failed) {
    for (const h of handles.values()) h.close();
    return { err: failed.failed === 5 ? 'busy' : `open failed (${failed.failed})` };
  }
  let fails = 0;
  let gone = false;
  const send = (h, col, bytes) => {
    if (!h || gone) return false;
    const buf = Buffer.alloc(Math.max(col.outLen, bytes.length));
    bytes.copy(buf, 0);
    const r = h.setOutput(buf);
    if (r.ok) { fails = 0; return true; }
    port.lastError = `write failed (${r.err})`;
    if (++fails >= FAILS_BEFORE_GONE) gone = true;
    return false;
  };
  const port = {
    name: `HID:0eb7:${want}`,
    lastError: '',
    describe,
    hasCommand: !!cmd, hasRev: !!rev,
    command(bytes7) {
      const b = Buffer.alloc(8); b[0] = 0x01; Buffer.from(bytes7).copy(b, 1);
      return send(cmd, cmdCol, b);
    },
    rev(buf64) { return send(rev, revCol, Buffer.from(buf64)); },
    // One input report: from the stream the base sends anyway (axes, buttons),
    // else asked for. Either way a read, never a write.
    input() {
      if (!inp || gone) return null;
      const buf = Buffer.alloc(Math.max(inCol.inLen, 1));
      let r = inp.readStream(buf);
      if (r.ok && r.n) return buf.subarray(0, r.n);
      buf.fill(0);
      buf[0] = inCol.inIds.includes(0x01) ? 0x01 : 0xff;
      r = inp.getInput(buf);
      return r.ok ? buf : null;
    },
    read() { return gone ? null : Buffer.alloc(0); },
    close() { for (const h of handles.values()) h.close(); handles.clear(); gone = true; },
  };
  return { port };
}

module.exports = { list, open };
