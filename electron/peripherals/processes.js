'use strict';
/**
 * Which programs are running, by exe name, through kernel32's Toolhelp
 * snapshot (via koffi). Peripherals worker only: koffi calls block.
 *
 * Used to step aside for a vendor app that needs the same port: MOZA Pit
 * House opens the base's serial port exclusively, so while Apex holds it Pit
 * House can't change force-feedback settings (2026-12-16, tester report).
 *
 *   running(['moza pit house.exe']) -> Set of the given names (lower case) that are running
 *
 * Reads process names only: no handles to other processes are opened.
 */

let koffi = null;
let api = null;

function loadApi() {
  if (api) return api;
  koffi = require('koffi');
  const k32 = koffi.load('kernel32.dll');
  const ENTRY = koffi.struct('PROCESSENTRY32W', {
    dwSize: 'uint32', cntUsage: 'uint32', th32ProcessID: 'uint32', th32DefaultHeapID: 'uintptr',
    th32ModuleID: 'uint32', cntThreads: 'uint32', th32ParentProcessID: 'uint32', pcPriClassBase: 'int32',
    dwFlags: 'uint32', szExeFile: koffi.array('uint16', 260),
  });
  api = {
    ENTRY,
    size: koffi.sizeof(ENTRY),
    nameAt: koffi.offsetof(ENTRY, 'szExeFile'),
    Snapshot: k32.func('void *CreateToolhelp32Snapshot(uint32 flags, uint32 pid)'),
    First: k32.func('bool Process32FirstW(void *snap, _Inout_ uint8_t *entry)'),
    Next: k32.func('bool Process32NextW(void *snap, _Inout_ uint8_t *entry)'),
    CloseHandle: k32.func('bool CloseHandle(void *h)'),
  };
  return api;
}

const isBad = (h) => { if (!h) return true; const a = koffi.address(h); return a === 0n || a === 0xffffffffffffffffn; };

function running(names) {
  const want = new Set((names || []).map((n) => String(n).toLowerCase()));
  const found = new Set();
  if (!want.size || process.platform !== 'win32') return found;
  const a = loadApi();
  const snap = a.Snapshot(0x2, 0); // TH32CS_SNAPPROCESS
  if (isBad(snap)) return found;
  try {
    const e = Buffer.alloc(a.size);
    e.writeUInt32LE(a.size, 0);
    for (let ok = a.First(snap, e); ok; ok = a.Next(snap, e)) {
      const raw = e.toString('utf16le', a.nameAt, a.nameAt + 520);
      const z = raw.indexOf('\0');
      const name = (z < 0 ? raw : raw.slice(0, z)).toLowerCase();
      if (want.has(name)) { found.add(name); if (found.size === want.size) break; }
    }
  } finally { a.CloseHandle(snap); }
  return found;
}

module.exports = { running };
