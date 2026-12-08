/**
 * @file src/telemetry/r3e/r3eData.ts
 * @module telemetry/r3e/r3eData
 *
 * Names for RaceRoom's numeric ids, from the game's own
 * `Game\GameData\General\r3e-data.json` (2.3 MB: cars, liveries, tracks,
 * layouts, classes, manufacturers, teams — the same file as
 * sector3studios/r3e-spectator-overlay). Shared memory carries only ids for the
 * other cars' models and classes, so this is where "Super Touring" and
 * "Volvo S40 Super Touring" come from.
 *
 * ## Finding the install — without blocking
 * 1. `HKLM\SOFTWARE\[WOW6432Node\]Microsoft\Windows\CurrentVersion\Uninstall\Steam App 211500`
 *    `InstallLocation` (the game root; the data is under `Game\`);
 * 2. else `Documents\My Games\SimBin\RaceRoom Racing Experience\GameInstallDir.ini`
 *    `GameInstallDir=…\game`.
 * The registry is read with an ASYNC `reg query` child process: a synchronous
 * reg.exe spawn on the Electron main thread once froze the whole app for
 * seconds at a time (lmuKeybinds.ts, 2026-09-19). The JSON is read with
 * `fs.promises` and parsed once, on a later macrotask (~6 ms, measured), never
 * inside a poll. Until it lands every lookup answers `undefined` and the
 * provider falls back to what shared memory says itself.
 */

import { execFile } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** The id → name tables the provider uses. */
export interface R3eDataTables {
  /** Car (model) id → `{ name, classId, manufacturerId }`. */
  cars: Map<number, { name: string; classId: number; manufacturerId: number }>;
  /** Class id → `{ name, performanceIndex }`. */
  classes: Map<number, { name: string; performanceIndex: number }>;
  /** Track id → name. */
  tracks: Map<number, string>;
  /** Layout id → `{ name, trackId }`. */
  layouts: Map<number, { name: string; trackId: number }>;
  /** Manufacturer id → name. */
  manufacturers: Map<number, string>;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : -1);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Builds the lookup tables from a parsed r3e-data.json. Total: bad input → empty maps. */
export function parseR3eData(json: unknown): R3eDataTables {
  const t: R3eDataTables = {
    cars: new Map(),
    classes: new Map(),
    tracks: new Map(),
    layouts: new Map(),
    manufacturers: new Map(),
  };
  if (!json || typeof json !== 'object') return t;
  const o = json as Record<string, Record<string, Record<string, unknown>> | undefined>;
  for (const c of Object.values(o.cars ?? {})) {
    const id = num(c.Id);
    if (id >= 0) t.cars.set(id, { name: str(c.Name), classId: num(c.Class), manufacturerId: num(c.CarManufacturer) });
  }
  for (const c of Object.values(o.classes ?? {})) {
    const id = num(c.Id);
    if (id >= 0) t.classes.set(id, { name: str(c.Name), performanceIndex: num(c.PerformanceIndex) });
  }
  for (const c of Object.values(o.tracks ?? {})) {
    const id = num(c.Id);
    if (id >= 0) t.tracks.set(id, str(c.Name));
  }
  for (const c of Object.values(o.layouts ?? {})) {
    const id = num(c.Id);
    if (id >= 0) t.layouts.set(id, { name: str(c.Name), trackId: num(c.Track) });
  }
  for (const c of Object.values(o.manufacturers ?? {})) {
    const id = num(c.Id);
    if (id >= 0) t.manufacturers.set(id, str(c.Name));
  }
  return t;
}

/* -------------------------------------------------------------------------- */
/*  Install discovery                                                          */
/* -------------------------------------------------------------------------- */

const UNINSTALL_KEYS = [
  'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 211500',
  'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 211500',
];

/** `REG_SZ    <value>` out of `reg query` output. */
export function parseRegSz(text: string): string | null {
  const m = /REG_SZ\s+(.+)/.exec(text);
  const p = m?.[1]?.trim();
  return p || null;
}

/** `GameInstallDir=<path>` out of GameInstallDir.ini. */
export function parseGameInstallDir(text: string): string | null {
  const m = /^\s*GameInstallDir\s*=\s*(.+?)\s*$/im.exec(text);
  return m?.[1] ? m[1] : null;
}

function queryRegistry(key: string, value: string): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      execFile(
        'reg',
        ['query', key, '/v', value],
        { encoding: 'utf8', windowsHide: true, timeout: 3000 },
        (err, stdout) => resolve(err ? null : parseRegSz(String(stdout))),
      );
    } catch {
      resolve(null);
    }
  });
}

/** RaceRoom's user-data folders (Documents may be redirected into OneDrive). */
export function r3eUserDataDirs(home: string = os.homedir()): string[] {
  const tail = path.join('My Games', 'SimBin', 'RaceRoom Racing Experience');
  return [path.join(home, 'Documents', tail), path.join(home, 'OneDrive', 'Documents', tail)];
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/** Relative path of the data file under the `Game` folder. */
const DATA_UNDER_GAME = path.join('GameData', 'General', 'r3e-data.json');

/**
 * Where r3e-data.json is on this PC, or `null`. Never blocks: async registry
 * query, async file checks.
 */
export async function findR3eDataFile(): Promise<string | null> {
  const candidates: string[] = [];
  for (const key of UNINSTALL_KEYS) {
    const root = await queryRegistry(key, 'InstallLocation');
    if (root) candidates.push(path.join(root, 'Game', DATA_UNDER_GAME));
  }
  for (const dir of r3eUserDataDirs()) {
    try {
      const ini = await fsp.readFile(path.join(dir, 'GameInstallDir.ini'), 'utf8');
      const game = parseGameInstallDir(ini);
      if (game) candidates.push(path.join(game, DATA_UNDER_GAME));
    } catch {
      /* no ini there */
    }
  }
  candidates.push(
    path.join('C:\\Program Files (x86)', 'Steam', 'steamapps', 'common', 'raceroom racing experience', 'Game', DATA_UNDER_GAME),
  );
  for (const c of candidates) if (await exists(c)) return c;
  return null;
}

/* -------------------------------------------------------------------------- */
/*  The loaded names                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The game's id → name data, loaded once in the background.
 *
 * Call {@link load} (cheap, idempotent) from `start()`; lookups answer
 * `undefined` until the file has been read, and forever if it cannot be.
 */
export class R3eData {
  private tables: R3eDataTables | null = null;
  private loading: Promise<void> | null = null;

  /** @param file an explicit r3e-data.json (tests); omit to find the install. */
  public constructor(private readonly file?: string) {}

  /** Whether the tables have loaded. */
  public get ready(): boolean {
    return this.tables !== null;
  }

  /** Start the background load (once). Resolves when done; never rejects. */
  public load(): Promise<void> {
    if (!this.loading) {
      this.loading = (async () => {
        try {
          const file = this.file ?? (await findR3eDataFile());
          if (!file) return;
          const text = await fsp.readFile(file, 'utf8');
          // Parse on a later macrotask, never inside whatever kicked the load.
          await new Promise<void>((r) => setImmediate(r));
          this.tables = parseR3eData(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text));
        } catch {
          /* names stay unknown; shared memory's own strings still work */
        }
      })();
    }
    return this.loading;
  }

  /** Use already-built tables (tests). */
  public setTables(t: R3eDataTables): void {
    this.tables = t;
  }

  public carName(modelId: number): string | undefined {
    return this.tables?.cars.get(modelId)?.name || undefined;
  }

  public className(classId: number): string | undefined {
    return this.tables?.classes.get(classId)?.name || undefined;
  }

  public classPerformance(classId: number): number | undefined {
    const p = this.tables?.classes.get(classId)?.performanceIndex;
    return p !== undefined && p >= 0 ? p : undefined;
  }

  public manufacturer(id: number): string | undefined {
    return this.tables?.manufacturers.get(id) || undefined;
  }

  public trackName(trackId: number): string | undefined {
    return this.tables?.tracks.get(trackId) || undefined;
  }

  public layoutName(layoutId: number): string | undefined {
    return this.tables?.layouts.get(layoutId)?.name || undefined;
  }
}

/** One process-wide instance (the file never changes while the app runs). */
let shared: R3eData | null = null;
export function sharedR3eData(): R3eData {
  if (!shared) shared = new R3eData();
  return shared;
}
