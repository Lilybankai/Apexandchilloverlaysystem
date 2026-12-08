/**
 * @file src/telemetry/r3e/r3eMem.ts
 * @module telemetry/r3e/r3eMem
 *
 * Reader for RaceRoom's shared memory (`$R3E`, also reachable as `Local\$R3E`),
 * plus the small typed accessors every R3E module decodes with.
 *
 * ## Layout
 * One fixed `#pragma pack(1)` struct, `r3e_shared` v3.6 (44,024 bytes; the
 * mapping's committed region is 45,056). Offsets come from the generated
 * `r3eLayout.ts`. Two things are taken from the LIVE header rather than the
 * table, so a minor-version bump that grows the struct keeps working:
 * `all_drivers_offset` (byte 8) and `driver_data_size` (byte 12). TRAP:
 * `all_drivers_offset` points at `num_cars`, not at the array — the first
 * driver is 4 bytes further on (2,012 in v3.6). A major version other than 3
 * is refused outright.
 *
 * ## Reading without stalling the main process
 * The server runs inside Electron's main process, which has a history of
 * main-thread stalls. So this reader never blocks and never allocates per
 * poll: the whole mapping is copied with `RtlMoveMemory` straight into one
 * Node-owned Buffer (a ~45 KB `memcpy`) and decoded with `Buffer.readXxxLE`.
 *
 * **Never `koffi.view` here.** It wraps foreign memory in an external
 * ArrayBuffer, which plain Node allows but Electron's V8 memory cage does not:
 * in the app's main process it is a FATAL napi error that no try/catch can
 * stop, and the app exits silently the moment the sim is chosen (that is what
 * happened to iRacing in 1.3.16-beta.3, 2026-11-10 — see irsdk.ts). Every
 * plain-node test passes either way, so `scripts/test-r3e-electron.js` runs this
 * reader inside Electron itself.
 *
 * ## Torn reads
 * RaceRoom writes the struct while we copy. After the copy the 4-byte
 * `player.game_simulation_ticks` (400 Hz) is read again straight from the
 * mapping; if it moved, the copy may be torn and is taken once more.
 *
 * ## The game closing and reopening
 * A mapping outlives the process that made it for as long as anyone holds a
 * handle — so after RaceRoom exits, OUR handle keeps the last frame alive and
 * it would read as a frozen session forever. Whenever the physics clock has
 * not moved for {@link FROZEN_MS}, the reader drops its handle and re-opens:
 * if the game is gone the open fails (the object died with our handle) and the
 * source reads as closed; if it is merely paused or in its menus, the re-open
 * succeeds and nothing changes.
 *
 * ## Menus
 * Out of a session RaceRoom sets every field to -1 (`game_mode`, `num_cars`, …).
 * {@link r3eInSession} is the one test for that.
 */

import {
  R3E,
  R3E_DRIVER,
  R3E_DRIVER_DATA_SIZE,
  R3E_DRIVERS_MAX,
  R3E_SHARED_SIZE,
  type R3eDriverKey,
  type R3eField,
  type R3eKey,
} from './r3eLayout';

/* -------------------------------------------------------------------------- */
/*  Typed accessors                                                            */
/* -------------------------------------------------------------------------- */

const WIDTH = { i32: 4, f32: 4, f64: 8, u8: 1 } as const;

function readAt(buf: Buffer, f: R3eField, base: number, index: number): number {
  const o = base + f.o + index * WIDTH[f.t];
  if (index < 0 || index >= f.n || o < 0 || o + WIDTH[f.t] > buf.length) return NaN;
  switch (f.t) {
    case 'i32':
      return buf.readInt32LE(o);
    case 'f32':
      return buf.readFloatLE(o);
    case 'f64':
      return buf.readDoubleLE(o);
    default:
      return buf[o] as number;
  }
}

function strAt(buf: Buffer, f: R3eField, base: number): string {
  const start = base + f.o;
  const end = Math.min(start + f.n, buf.length);
  if (start < 0 || start >= end) return '';
  let z = start;
  while (z < end && buf[z] !== 0) z++;
  return buf.toString('utf8', start, z).trim();
}

/** A numeric field of `r3e_shared` (`index` for primitive arrays); NaN when out of range. */
export function r3eNum(buf: Buffer, key: R3eKey, index = 0): number {
  return readAt(buf, R3E[key], 0, index);
}

/** A string (u8 array) field of `r3e_shared`, NUL-trimmed UTF-8. */
export function r3eStr(buf: Buffer, key: R3eKey): string {
  return strAt(buf, R3E[key], 0);
}

/** A numeric field of the driver entry that starts at byte `base`. */
export function r3eDrvNum(buf: Buffer, base: number, key: R3eDriverKey, index = 0): number {
  return readAt(buf, R3E_DRIVER[key], base, index);
}

/** A string field of the driver entry that starts at byte `base`. */
export function r3eDrvStr(buf: Buffer, base: number, key: R3eDriverKey): string {
  return strAt(buf, R3E_DRIVER[key], base);
}

/* -------------------------------------------------------------------------- */
/*  Header                                                                     */
/* -------------------------------------------------------------------------- */

/** What the live header says about where the drivers are. */
export interface R3eHeader {
  versionMajor: number;
  versionMinor: number;
  /** `all_drivers_offset` + 4: byte offset of `all_drivers_data_1[0]`. */
  driversOffset: number;
  /** `driver_data_size`. */
  driverSize: number;
}

/**
 * Validates the header of a copied struct. `null` for anything this reader
 * cannot decode: a major version other than 3, or offsets that do not fit.
 */
export function r3eHeader(buf: Buffer): R3eHeader | null {
  if (buf.length < 16) return null;
  const versionMajor = buf.readInt32LE(0);
  const versionMinor = buf.readInt32LE(4);
  const numCarsAt = buf.readInt32LE(8);
  const driverSize = buf.readInt32LE(12);
  if (versionMajor !== 3) return null;
  // The driver struct may only grow (fields are appended); the numbers have
  // to be sane enough that 128 entries still lie inside the copy.
  if (driverSize < R3E_DRIVER_DATA_SIZE || driverSize > 4096) return null;
  if (numCarsAt < 16 || numCarsAt + 4 + R3E_DRIVERS_MAX * driverSize > Math.max(buf.length, R3E_SHARED_SIZE)) {
    return null;
  }
  return { versionMajor, versionMinor, driversOffset: numCarsAt + 4, driverSize };
}

/**
 * Whether the copy describes a live session. In RaceRoom's menus every field
 * is -1; `game_mode` and `num_cars` are the two that say so unambiguously.
 */
export function r3eInSession(buf: Buffer): boolean {
  const mode = r3eNum(buf, 'game_mode');
  const cars = r3eNum(buf, 'num_cars');
  return Number.isFinite(mode) && Number.isFinite(cars) && mode >= 0 && cars >= 0;
}

/* -------------------------------------------------------------------------- */
/*  Source contract                                                            */
/* -------------------------------------------------------------------------- */

/**
 * A source of `r3e_shared` snapshots: the live shared memory, or a recorded
 * capture (captureSource.ts).
 *
 * Contract: every method is synchronous, cheap, and never throws.
 */
export interface R3eSource {
  /** Try to (re)open the source. Returns whether it is open now. */
  open(): boolean;
  /** Release the source. Safe to call when not open. */
  close(): void;
  /** Whether the source is open (the mapping exists / the capture is loaded). */
  isOpen(): boolean;
  /**
   * A full copy of `r3e_shared` (at least {@link R3E_SHARED_SIZE} bytes) with a
   * valid v3 header, or `null` when closed or unreadable. The buffer may be
   * reused by the next call: decode what you need before calling again. A
   * session-less (menus) copy IS returned — see {@link r3eInSession}.
   */
  read(): Buffer | null;
}

/** RaceRoom's mapping name. `Local\$R3E` is the same object in a normal session. */
export const R3E_MEMMAP_NAME = '$R3E';

/* -------------------------------------------------------------------------- */
/*  Live shared-memory source                                                  */
/* -------------------------------------------------------------------------- */

/** `FILE_MAP_READ`. */
const FILE_MAP_READ = 0x0004;
/** Re-open attempts are throttled to one per this many ms while closed. */
const REOPEN_EVERY_MS = 2000;
/** Physics clock unchanged this long → check the game is still there. */
const FROZEN_MS = 3000;
/** …at most this often. */
const FROZEN_RECHECK_MS = 5000;
/** Byte offset of `player.game_simulation_ticks`. */
const TICKS_AT = R3E['player.game_simulation_ticks'].o;
/** Byte offset of `player.game_simulation_time`. */
const SIMTIME_AT = R3E['player.game_simulation_time'].o;

/** Minimal koffi-bound Win32 surface. */
interface Win32 {
  OpenFileMappingW: (access: number, inherit: boolean, name: string) => unknown;
  MapViewOfFile: (h: unknown, a: number, hi: number, lo: number, bytes: number) => unknown;
  UnmapViewOfFile: (addr: unknown) => boolean;
  CloseHandle: (h: unknown) => boolean;
  /** Committed size of the region at `addr` (VirtualQuery), 0 when unknown. */
  regionSize: (addr: unknown) => number;
  /** memcpy `len` bytes at `addr + offset` into `dst` (a Node-owned Buffer). */
  copy: (dst: Buffer, addr: unknown, offset: number, len: number) => void;
}

function loadWin32(): Win32 | null {
  if (process.platform !== 'win32') return null;
  // Typed as `any`: koffi is an optional dependency.
  let koffi: any;
  try {
    koffi = require('koffi');
  } catch {
    return null;
  }
  try {
    const k32 = koffi.load('kernel32.dll');
    const OpenFileMappingW = k32.func('void* __stdcall OpenFileMappingW(uint32, bool, str16)');
    const MapViewOfFile = k32.func('void* __stdcall MapViewOfFile(void*, uint32, uint32, uint32, size_t)');
    const UnmapViewOfFile = k32.func('bool __stdcall UnmapViewOfFile(void*)');
    const CloseHandle = k32.func('bool __stdcall CloseHandle(void*)');
    const VirtualQuery = k32.func('size_t __stdcall VirtualQuery(void*, void*, size_t)');
    const regionSize = (addr: unknown): number => {
      try {
        const mbi = Buffer.alloc(48);
        if (VirtualQuery(addr, mbi, 48) === 0) return 0;
        return Number(mbi.readBigUInt64LE(24)); // RegionSize @ 24 (x64)
      } catch {
        return 0;
      }
    };
    // memcpy into a Node-owned Buffer: the destination is ordinary JS memory,
    // so nothing foreign is ever wrapped (see the file header on koffi.view).
    const move = k32.func('void __stdcall RtlMoveMemory(void *dst, uintptr_t src, size_t len)');
    if (typeof koffi.address !== 'function') return null;
    const copy = (dst: Buffer, addr: unknown, offset: number, len: number): void => {
      if (len > 0) move(dst, (koffi.address(addr) as bigint) + BigInt(offset), len);
    };
    return { OpenFileMappingW, MapViewOfFile, UnmapViewOfFile, CloseHandle, regionSize, copy };
  } catch {
    return null;
  }
}

/**
 * The live RaceRoom shared memory. Construct freely on any platform: without
 * Windows, koffi, or a running sim it simply stays closed.
 */
export class LiveR3eSource implements R3eSource {
  private readonly win32: Win32 | null;
  private readonly names: string[];
  private handle: unknown = null;
  private addr: unknown = null;
  /** Bytes copied per read: the committed region, at least the v3.6 struct. */
  private size = 0;
  private lastOpenAttempt = -Infinity;
  private buf: Buffer = Buffer.alloc(0);
  private readonly tick = Buffer.alloc(4);
  private lastTicks = NaN;
  private lastSimTime = NaN;
  private lastMoveAt = 0;
  private lastFrozenCheck = 0;
  private warnedVersion = false;

  /**
   * @param mappingName the shared-memory name; only tests pass anything else,
   * so they can exercise this reader without touching a running RaceRoom.
   */
  public constructor(mappingName: string = R3E_MEMMAP_NAME) {
    this.win32 = loadWin32();
    this.names = mappingName === R3E_MEMMAP_NAME ? [R3E_MEMMAP_NAME, `Local\\${R3E_MEMMAP_NAME}`] : [mappingName];
  }

  /** Whether the platform can read shared memory at all. */
  public get available(): boolean {
    return this.win32 !== null;
  }

  public isOpen(): boolean {
    return this.addr !== null;
  }

  public open(): boolean {
    if (this.addr !== null) return true;
    const now = Date.now();
    if (now - this.lastOpenAttempt < REOPEN_EVERY_MS) return false;
    this.lastOpenAttempt = now;
    return this.openNow();
  }

  private openNow(): boolean {
    const w = this.win32;
    if (w === null) return false;
    try {
      for (const name of this.names) {
        const h = w.OpenFileMappingW(FILE_MAP_READ, false, name);
        if (!h) continue;
        // Length 0 maps the whole object; asking for more than exists fails.
        const addr = w.MapViewOfFile(h, FILE_MAP_READ, 0, 0, 0);
        if (!addr) {
          w.CloseHandle(h);
          continue;
        }
        const region = w.regionSize(addr);
        if (region > 0 && region < R3E_SHARED_SIZE) {
          // Too small to be r3e_shared (an older major version, or not ours).
          w.UnmapViewOfFile(addr);
          w.CloseHandle(h);
          continue;
        }
        this.handle = h;
        this.addr = addr;
        this.size = region > 0 ? region : R3E_SHARED_SIZE;
        if (this.buf.length !== this.size) this.buf = Buffer.alloc(this.size);
        this.lastTicks = NaN;
        this.lastSimTime = NaN;
        this.lastMoveAt = Date.now();
        return true;
      }
    } catch {
      this.close();
    }
    return false;
  }

  public close(): void {
    const w = this.win32;
    if (w !== null) {
      try {
        if (this.addr) w.UnmapViewOfFile(this.addr);
      } catch {
        /* best effort */
      }
      try {
        if (this.handle) w.CloseHandle(this.handle);
      } catch {
        /* best effort */
      }
    }
    this.addr = null;
    this.handle = null;
  }

  public read(): Buffer | null {
    if (this.addr === null || this.win32 === null) return null;
    try {
      return this.readNow();
    } catch {
      return null;
    }
  }

  private readNow(): Buffer | null {
    const w = this.win32 as Win32;
    const now = Date.now();
    for (let attempt = 0; attempt < 2; attempt++) {
      w.copy(this.buf, this.addr, 0, this.size);
      w.copy(this.tick, this.addr, TICKS_AT, 4);
      if (this.tick.readInt32LE(0) === this.buf.readInt32LE(TICKS_AT)) break;
      // The sim ticked mid-copy: take it once more (the second copy is used
      // either way — a frame a few microseconds torn beats a stale one).
    }
    if (!r3eHeader(this.buf)) {
      // 0 / -1: not initialised yet (or the menus blanking the header too) —
      // only a REAL other version is worth a log line.
      if (!this.warnedVersion && this.buf.readInt32LE(0) > 0) {
        this.warnedVersion = true;
        console.log(`[r3e] unsupported shared-memory version ${this.buf.readInt32LE(0)}.${this.buf.readInt32LE(4)} — need 3.x`);
      }
      return null;
    }

    // Frozen physics clock: paused, in the menus — or the game has gone and
    // only our handle keeps the last frame alive. Re-opening tells them apart.
    const ticks = this.buf.readInt32LE(TICKS_AT);
    const simTime = this.buf.readDoubleLE(SIMTIME_AT);
    if (ticks !== this.lastTicks || simTime !== this.lastSimTime) {
      this.lastTicks = ticks;
      this.lastSimTime = simTime;
      this.lastMoveAt = now;
    } else if (now - this.lastMoveAt > FROZEN_MS && now - this.lastFrozenCheck > FROZEN_RECHECK_MS) {
      this.lastFrozenCheck = now;
      this.close();
      if (!this.openNow()) return null; // the game is gone
      this.lastMoveAt = now;
      w.copy(this.buf, this.addr, 0, this.size);
      if (!r3eHeader(this.buf)) return null;
    }
    return this.buf;
  }
}
