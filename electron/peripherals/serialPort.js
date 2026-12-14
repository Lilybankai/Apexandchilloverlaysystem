'use strict';
/**
 * Windows serial ports through kernel32, via koffi. Runs in the peripherals
 * worker only (koffi calls block, never on main).
 *
 *   const r = open('COM3', { baud: 115200, dtr: true, rts: true });
 *   r.err  -> 'busy' (another app holds it) or a message
 *   r.port -> { name, write(buf) -> bool, read() -> Buffer|null (null = port gone), close() }
 *
 * Reads never wait: they return what has arrived (possibly an empty Buffer).
 * Writes give up after 100 ms so a stuck device can't stall the light loop.
 */

let koffi = null;
let api = null;

function loadApi() {
  if (api) return api;
  koffi = require('koffi');
  const k32 = koffi.load('kernel32.dll');
  const DCB = koffi.struct({
    DCBlength: 'uint32', BaudRate: 'uint32', flags: 'uint32', wReserved: 'uint16', XonLim: 'uint16', XoffLim: 'uint16',
    ByteSize: 'uint8', Parity: 'uint8', StopBits: 'uint8', XonChar: 'int8', XoffChar: 'int8', ErrorChar: 'int8',
    EofChar: 'int8', EvtChar: 'int8', wReserved1: 'uint16',
  });
  api = {
    DCB,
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

const isBad = (h) => { if (!h) return true; const a = koffi.address(h); return a === 0n || a === 0xffffffffffffffffn; };

function open(name, { baud = 115200, dtr = true, rts = true } = {}) {
  if (!/^COM\d+$/i.test(String(name || ''))) return { err: 'not a COM port' };
  const a = loadApi();
  const h = a.CreateFileW(`\\\\.\\${name}`, 0xc0000000, 0, null, 3, 0, null); // RW, exclusive, OPEN_EXISTING
  if (isBad(h)) {
    const err = a.GetLastError();
    return { err: err === 5 ? 'busy' : `open failed (${err})` };
  }
  const dcb = Buffer.alloc(koffi.sizeof(a.DCB));
  dcb.writeUInt32LE(dcb.length, 0);
  a.GetCommState(h, dcb);
  dcb.writeUInt32LE(baud, 4);
  // fBinary=1, fDtrControl ENABLE (1<<4) or DISABLE, fRtsControl ENABLE (1<<12) or DISABLE
  dcb.writeUInt32LE(0x1 | (dtr ? 1 << 4 : 0) | (rts ? 1 << 12 : 0), 8);
  const o = koffi.offsetof(a.DCB, 'ByteSize');
  dcb.writeUInt8(8, o); dcb.writeUInt8(0, o + 1); dcb.writeUInt8(0, o + 2); // 8N1
  if (!a.SetCommState(h, dcb)) { const e = a.GetLastError(); a.CloseHandle(h); return { err: `port setup failed (${e})` }; }
  const t = Buffer.alloc(20);
  t.writeUInt32LE(0xffffffff, 0); // MAXDWORD/0/0: reads return at once with whatever is there
  t.writeUInt32LE(0, 4); t.writeUInt32LE(0, 8);
  t.writeUInt32LE(0, 12); t.writeUInt32LE(100, 16);
  a.SetCommTimeouts(h, t);
  a.PurgeComm(h, 0x0f);

  let handle = h;
  const rx = Buffer.alloc(1024);
  const port = {
    name,
    lastError: '',
    write(buf) {
      if (!handle) return false;
      const n = [0];
      const ok = a.WriteFile(handle, buf, buf.length, n, null);
      if (!ok || n[0] !== buf.length) { port.lastError = `write failed (${a.GetLastError()})`; return false; }
      return true;
    },
    read() {
      if (!handle) return null;
      const n = [0];
      if (!a.ReadFile(handle, rx, rx.length, n, null)) { port.lastError = `read failed (${a.GetLastError()})`; return null; }
      return Buffer.from(rx.subarray(0, n[0]));
    },
    close() {
      if (!handle) return;
      try { a.CloseHandle(handle); } catch { /* ignore */ }
      handle = null;
    },
  };
  return { port };
}

module.exports = { open };
