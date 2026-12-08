/**
 * @file src/telemetry/r3e/racelogData.ts
 * @module telemetry/r3e/racelogData
 *
 * What the RaceRoom race log needs from the disk beyond the results files:
 * where the game keeps its user data, and the names behind the ids
 * (`r3e-data.json`: cars, classes, liveries, tracks, layouts).
 *
 * Deliberately standalone (not `r3eData.ts`, the provider's loader) so the
 * race log works with the game shut and has no load-order tie to the live
 * reader. Everything here is async: the install is found from
 * `GameInstallDir.ini`, the default Steam folders, and only then the
 * registry, through an ASYNC `reg query` with a timeout (a sync reg.exe spawn
 * on main once froze the app for 130 s). The 2.3 MB `r3e-data.json` is parsed
 * once per process (and again only if its mtime moves) and kept as small
 * id → name tables.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

/** The id → name tables the race log reads. Keys are ids as strings. */
export interface R3eNameTables {
  /** car id → [name, class id]. */
  cars: Record<string, [string, number]>;
  classes: Record<string, string>;
  tracks: Record<string, string>;
  /** layout id → [layout name, track id]. */
  layouts: Record<string, [string, number]>;
  /** livery id → its name, `#4`. */
  liveries: Record<string, string>;
}

/** Name lookups with fallbacks, so a missing data file still reads sensibly. */
export interface R3eNames {
  /** `Silverstone Circuit - 2001 (National)`; `Layout 12389` when unknown. */
  track(trackId: number, layoutId: number): string;
  car(carId: number): string;
  /** The class of a car: `{ id, name }` (id 0 / '' when unknown). */
  carClass(carId: number): { id: number; name: string };
  className(classId: number): string;
  /** The livery's race number without the `#`, or ''. */
  number(liveryId: number): string;
}

/* -------------------------------------------------------------------------- */
/*  Pure                                                                      */
/* -------------------------------------------------------------------------- */

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const int = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0);

/** The parsed `r3e-data.json`, boiled down to the tables. Never throws. */
export function compactR3eData(raw: unknown): R3eNameTables {
  const out: R3eNameTables = { cars: {}, classes: {}, tracks: {}, layouts: {}, liveries: {} };
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const each = (k: string, fn: (v: Record<string, unknown>, id: string) => void): void => {
    const o = root[k];
    if (!o || typeof o !== 'object') return;
    for (const [id, v] of Object.entries(o as Record<string, unknown>)) {
      if (v && typeof v === 'object') fn(v as Record<string, unknown>, id);
    }
  };
  each('cars', (v, id) => {
    out.cars[id] = [str(v.Name), int(v.Class)];
  });
  each('classes', (v, id) => {
    out.classes[id] = str(v.Name);
  });
  each('tracks', (v, id) => {
    out.tracks[id] = str(v.Name);
  });
  each('layouts', (v, id) => {
    out.layouts[id] = [str(v.Name), int(v.Track)];
  });
  each('liveries', (v, id) => {
    out.liveries[id] = str(v.Name);
  });
  return out;
}

/** Lookups over the tables (or none: every lookup then falls back). */
export function namesFrom(t: R3eNameTables | null): R3eNames {
  const tb = t ?? { cars: {}, classes: {}, tracks: {}, layouts: {}, liveries: {} };
  return {
    track(trackId, layoutId) {
      const lay = tb.layouts[String(layoutId)];
      const track = tb.tracks[String(trackId)] || (lay ? tb.tracks[String(lay[1])] : '') || '';
      const layout = lay ? lay[0] : '';
      if (track && layout) return `${track} (${layout})`;
      return track || layout || `Layout ${layoutId}`;
    },
    car(carId) {
      return tb.cars[String(carId)]?.[0] || '';
    },
    carClass(carId) {
      const id = tb.cars[String(carId)]?.[1] ?? 0;
      return { id, name: id ? tb.classes[String(id)] || '' : '' };
    },
    className(classId) {
      return tb.classes[String(classId)] || '';
    },
    number(liveryId) {
      return (tb.liveries[String(liveryId)] || '').replace(/^#\s*/, '');
    },
  };
}

/** `GameInstallDir=c:\…\raceroom racing experience\game` → the game folder, or null. */
export function parseGameInstallDir(text: string): string | null {
  const m = /^\s*GameInstallDir\s*=\s*(.+?)\s*$/im.exec(text);
  return m && m[1] ? m[1] : null;
}

/** `reg query` output → the InstallLocation value, or null. */
export function parseRegInstallLocation(text: string): string | null {
  const m = /InstallLocation\s+REG_\w+\s+(.+?)\s*$/im.exec(text);
  return m && m[1] ? m[1] : null;
}

/* -------------------------------------------------------------------------- */
/*  Where things are                                                          */
/* -------------------------------------------------------------------------- */

/**
 * The folders RaceRoom's user data may be in (`…\RaceRoom Racing Experience`,
 * holding `UserData\` and `GameInstallDir.ini`): `APEX_R3E_USERDATA` first
 * (tests, odd setups), then Documents and OneDrive's Documents.
 */
export function r3eUserRootCandidates(home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const out: string[] = [];
  if (env.APEX_R3E_USERDATA) out.push(env.APEX_R3E_USERDATA);
  for (const docs of [path.join(home, 'Documents'), path.join(home, 'OneDrive', 'Documents')]) {
    out.push(path.join(docs, 'My Games', 'SimBin', 'RaceRoom Racing Experience'));
  }
  return out;
}

async function isDir(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isFile();
  } catch {
    return false;
  }
}

/** The first candidate that has a `UserData` folder, or null. */
export async function findR3eUserRoot(candidates: string[] = r3eUserRootCandidates()): Promise<string | null> {
  for (const c of candidates) {
    if (await isDir(path.join(c, 'UserData'))) return c;
  }
  return null;
}

/** `reg query` for Steam App 211500's InstallLocation: async, 5 s at most. Null on any failure. */
function regInstallLocation(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  const keys = [
    'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 211500',
    'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 211500',
  ];
  const one = (key: string) =>
    new Promise<string | null>((resolve) => {
      try {
        execFile('reg', ['query', key, '/v', 'InstallLocation'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
          resolve(err ? null : parseRegInstallLocation(String(stdout)));
        });
      } catch {
        resolve(null);
      }
    });
  return keys.reduce<Promise<string | null>>(async (prev, key) => (await prev) ?? one(key), Promise.resolve(null));
}

const DATA_REL = path.join('GameData', 'General', 'r3e-data.json');

/**
 * `r3e-data.json`, or null: from `GameInstallDir.ini` (the `game` folder),
 * the default Steam libraries, then the registry's install location.
 */
export async function findR3eDataFile(userRoot: string | null, opts: { registry?: boolean } = {}): Promise<string | null> {
  if (userRoot) {
    try {
      const ini = await fs.promises.readFile(path.join(userRoot, 'GameInstallDir.ini'), 'utf8');
      const game = parseGameInstallDir(ini);
      if (game && (await isFile(path.join(game, DATA_REL)))) return path.join(game, DATA_REL);
    } catch {
      /* no ini: try the usual places */
    }
  }
  const steam = ['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam'];
  for (const s of steam) {
    const f = path.join(s, 'steamapps', 'common', 'raceroom racing experience', 'Game', DATA_REL);
    if (await isFile(f)) return f;
  }
  if (opts.registry === false) return null;
  const loc = await regInstallLocation();
  if (loc && (await isFile(path.join(loc, 'Game', DATA_REL)))) return path.join(loc, 'Game', DATA_REL);
  return null;
}

/* -------------------------------------------------------------------------- */
/*  Loading the names                                                         */
/* -------------------------------------------------------------------------- */

let memo: { file: string; mtimeMs: number; tables: R3eNameTables } | null = null;
let missUntil = 0;

/**
 * The name tables, or null when the data file is nowhere to be found (the
 * race log then prints ids). Parsed once per process; a miss is not retried
 * for 10 minutes, so a PC without the game installed pays one search.
 */
export async function loadR3eNames(
  opts: { userRoot?: string | null; dataFile?: string | null; now?: number } = {},
): Promise<R3eNameTables | null> {
  const now = opts.now ?? Date.now();
  try {
    let file = opts.dataFile ?? null;
    if (!file) {
      if (memo && (await isFile(memo.file))) file = memo.file;
      else if (now < missUntil) return null;
      else {
        const root = opts.userRoot === undefined ? await findR3eUserRoot() : opts.userRoot;
        file = await findR3eDataFile(root);
      }
    }
    if (!file) {
      missUntil = now + 10 * 60_000;
      return null;
    }
    const st = await fs.promises.stat(file);
    if (memo && memo.file === file && memo.mtimeMs === st.mtimeMs) return memo.tables;
    const text = await fs.promises.readFile(file, 'utf8');
    // One parse of ~2 MB, once per process: a few tens of ms, then tables only.
    const tables = compactR3eData(JSON.parse(text.replace(/^\uFEFF/, '')));
    memo = { file, mtimeMs: st.mtimeMs, tables };
    return tables;
  } catch {
    missUntil = now + 10 * 60_000;
    return null;
  }
}
