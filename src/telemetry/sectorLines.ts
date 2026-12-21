/**
 * @file src/telemetry/sectorLines.ts
 * @module telemetry/sectorLines
 *
 * Where the timing-sector lines are on the lap, as lap fractions, for the track
 * map to draw a tick at.
 *
 * ## Why they are learned (LMU)
 * LMU publishes no sector geometry: not in the REST session, not in shared
 * memory, and the track files are closed (see `telemetry/trackMap.ts`). What it
 * does publish, for EVERY car on every standings poll, is the sector the car is
 * in (`"SECTOR1"`..`"SECTOR3"`) beside its lap distance. A car that was in
 * sector 1 at 1 812 m on one poll and in sector 2 at 1 823 m on the next has
 * bracketed the line between those two distances. Every further crossing, by
 * any car, can only narrow that bracket, so with a field on track both lines
 * are placed to within a few metres inside the first lap.
 *
 * ## Never a guess
 * A line is published only from a measured bracket. Until a car has crossed a
 * line there is no value for it, and the map draws the start/finish line alone.
 * Thirds of the lap, or a neighbouring layout's lines, are never substituted:
 * a tick in the wrong place is worse than none.
 *
 * The result is cached per circuit (`~/.apex-overlay/sectors/<key>.json`,
 * keyed like the learned circuits), bracket included, so the next session at
 * that circuit draws the lines at once and goes on narrowing them. A folder of
 * its own, not the circuits' one: `scripts/import-trackmaps.js` reads every
 * `.json` in that as a circuit.
 *
 * Sims that DO publish their sector lines (iRacing's `SplitTimeInfo`,
 * RaceRoom's `sector_start_factors`) skip the learner and go through
 * {@link cleanSectorFractions} only.
 *
 * Pure except {@link loadSectorLines} / {@link saveSectorLines}; the learner
 * takes its directory so tests never touch `$HOME`.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { trackMapDir } from './trackMap';

/* -------------------------------------------------------------------------- */
/*  Tuning                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The widest bracket one crossing may contribute, metres. LMU's standings are
 * polled about every 150 ms, which is 14 m at 340 km/h; four times that covers
 * a slow poll. Wider than this the two samples are not either side of a line,
 * they are either side of a teleport (a car reset to its garage) or a rewind.
 */
const MAX_BRACKET_M = 60;
/** A line this close to the start/finish line is the start/finish line. */
const EDGE_FRACTION = 0.02;
/** The published value only moves when the estimate has moved this far, metres. */
const REPUBLISH_M = 3;
/** Most sector lines a lap is ever drawn with (iRacing publishes up to ~10). */
export const MAX_SECTOR_LINES = 12;

/* -------------------------------------------------------------------------- */
/*  Shapes                                                                     */
/* -------------------------------------------------------------------------- */

/** One car on one standings poll, as the learner needs it. */
export interface SectorCarSample {
  slotId: number;
  /** The timing sector the sim says the car is in, 1..3. Anything else is skipped. */
  sector: number | undefined;
  /** Lap distance in metres from the start/finish line. */
  lapDistM: number | undefined;
  /** In the pit lane or garage: its lap distance is not along the road. */
  inPit: boolean;
}

/** What is known about one line: the bracket every crossing has agreed on. */
interface LineState {
  /** Furthest a car has been seen still in the sector BEFORE the line, metres. */
  lo: number;
  /** Nearest a car has been seen in the sector AFTER the line, metres. */
  hi: number;
  /** Crossings that agreed with the bracket. */
  n: number;
  /** Crossings that contradicted it since it was last reset. */
  bad: number;
}

/** The on-disk cache; see {@link saveSectorLines}. */
export interface SectorLinesFile {
  key: string;
  lengthM: number;
  /** Index 0 is the S1/S2 line, index 1 the S2/S3 line; `null` where not yet crossed. */
  lines: Array<LineState | null>;
  savedAt: string;
}

/* -------------------------------------------------------------------------- */
/*  Pure helpers                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A list of sector-line lap fractions made safe to draw: finite, strictly
 * inside the lap (the start/finish line is not a sector line here), sorted,
 * without duplicates, at most {@link MAX_SECTOR_LINES}. Rounded to 0.0001 of
 * a lap, which is under a metre and a half at Le Mans.
 */
export function cleanSectorFractions(list: readonly unknown[] | null | undefined): number[] {
  if (!Array.isArray(list)) return [];
  const out: number[] = [];
  for (const v of list) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (v <= EDGE_FRACTION || v >= 1 - EDGE_FRACTION) continue;
    const r = Math.round(v * 10000) / 10000;
    if (!out.includes(r)) out.push(r);
  }
  out.sort((a, b) => a - b);
  return out.slice(0, MAX_SECTOR_LINES);
}

/* -------------------------------------------------------------------------- */
/*  Learner                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Brackets the two sector lines from the field's own crossings.
 *
 * One instance per provider. Feed it {@link update} on every poll with the
 * whole field; it answers with the lines known so far (lap fractions, sorted)
 * or an empty list.
 */
export class SectorLineLearner {
  private key = '';
  private lengthM = 0;
  private lines: Array<LineState | null> = [null, null];
  /** Each car's last usable sample, to spot the poll its sector changed on. */
  private readonly prev = new Map<number, { sector: number; dist: number }>();
  /** The fractions last handed out, and the metres they were computed from. */
  private published: number[] = [];
  private publishedM: Array<number | null> = [null, null];

  public constructor(private readonly dir: string = sectorLinesDir()) {}

  /**
   * Fold one poll in.
   *
   * @param key     The circuit's map key (`trackMap.trackKey`); a change of key
   *                starts over, from that circuit's cache when it has one.
   * @param lengthM Lap length in metres.
   * @param cars    The field. Pass an empty list to read the lines without
   *                learning (a replay: its rows are not live crossings).
   */
  public update(key: string, lengthM: number, cars: readonly SectorCarSample[]): number[] {
    if (!key || !Number.isFinite(lengthM) || lengthM < 500) return [];
    if (key !== this.key || Math.abs(lengthM - this.lengthM) > 10) this.reset(key, lengthM);

    let moved = false;
    for (const c of cars) {
      const sector = c.sector;
      const dist = c.lapDistM;
      const usable =
        !c.inPit &&
        (sector === 1 || sector === 2 || sector === 3) &&
        typeof dist === 'number' &&
        Number.isFinite(dist) &&
        dist > 0 &&
        dist < this.lengthM;
      if (!usable) {
        // A gap in a car's samples (pit lane, garage, a torn row) must not be
        // bridged: the next usable sample is not the poll after this one.
        this.prev.delete(c.slotId);
        continue;
      }
      const was = this.prev.get(c.slotId);
      this.prev.set(c.slotId, { sector: sector as number, dist: dist as number });
      if (!was || was.sector === sector) continue;
      // Only 1→2 and 2→3. 3→1 is the start/finish line, and anything else (a
      // jump of two sectors, a step backwards) is not a crossing of one line.
      if (sector !== was.sector + 1) continue;
      if (this.cross(was.sector - 1, was.dist, dist as number)) moved = true;
    }
    if (moved) this.republish();
    return this.published;
  }

  /** The lines known so far, as lap fractions. */
  public get fractions(): number[] {
    return this.published;
  }

  private reset(key: string, lengthM: number): void {
    this.key = key;
    this.lengthM = lengthM;
    this.lines = [null, null];
    this.prev.clear();
    this.published = [];
    this.publishedM = [null, null];
    const cached = loadSectorLines(key, this.dir);
    if (cached && Math.abs(cached.lengthM - lengthM) <= 10) {
      this.lines = [cached.lines[0] ?? null, cached.lines[1] ?? null];
      this.republish(false);
    }
  }

  /** One crossing of line `idx`, bracketed by `lo`..`hi` metres. True if the bracket changed. */
  private cross(idx: number, lo: number, hi: number): boolean {
    if (idx !== 0 && idx !== 1) return false;
    const width = hi - lo;
    if (!(width > 0) || width > MAX_BRACKET_M) return false;
    const edge = EDGE_FRACTION * this.lengthM;
    if (lo < edge || hi > this.lengthM - edge) return false;

    const cur = this.lines[idx];
    if (!cur) {
      this.lines[idx] = { lo, hi, n: 1, bad: 0 };
      return true;
    }
    // A crossing that cannot be reconciled with the bracket: its whole span
    // lies outside it. One of the two is wrong, and a single torn row must not
    // undo twenty good crossings — so it only counts against the bracket, and
    // replaces it once the contradictions outnumber the agreements.
    if (lo >= cur.hi || hi <= cur.lo) {
      cur.bad++;
      if (cur.bad > cur.n) {
        this.lines[idx] = { lo, hi, n: 1, bad: 0 };
        return true;
      }
      return false;
    }
    cur.n++;
    const nlo = Math.max(cur.lo, lo);
    const nhi = Math.min(cur.hi, hi);
    if (nlo === cur.lo && nhi === cur.hi) return false;
    cur.lo = nlo;
    cur.hi = nhi;
    return true;
  }

  /** Recompute what is handed out; saves when it changed (unless told not to). */
  private republish(save = true): void {
    const est = this.lines.map((l) => (l ? (l.lo + l.hi) / 2 : null));
    // The two lines must come in lap order. If they do not, one of them is
    // wrong and there is no telling which: draw neither until a crossing fixes it.
    if (est[0] !== null && est[1] !== null && !((est[0] as number) < (est[1] as number))) {
      est[0] = null;
      est[1] = null;
    }
    let changed = false;
    for (let i = 0; i < 2; i++) {
      const was = this.publishedM[i] ?? null;
      const now = est[i] ?? null;
      if (now === null ? was !== null : was === null || Math.abs(now - was) >= REPUBLISH_M) {
        this.publishedM[i] = now;
        changed = true;
      }
    }
    if (!changed) return;
    this.published = cleanSectorFractions(
      this.publishedM.filter((m): m is number => m !== null).map((m) => m / this.lengthM),
    );
    if (save) {
      saveSectorLines(
        { key: this.key, lengthM: this.lengthM, lines: this.lines, savedAt: new Date().toISOString() },
        this.dir,
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Storage                                                                    */
/* -------------------------------------------------------------------------- */

/** Directory holding the learned sector lines, one JSON file per circuit. */
export function sectorLinesDir(): string {
  return path.join(path.dirname(trackMapDir()), 'sectors');
}

function fileFor(key: string, dir: string): string {
  const safe = key.replace(/[^a-z0-9._-]/gi, '_').slice(0, 120) || 'unknown';
  return path.join(dir, `${safe}.json`);
}

function validLine(l: unknown): LineState | null {
  if (!l || typeof l !== 'object') return null;
  const { lo, hi, n, bad } = l as Partial<LineState>;
  if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  if (!(hi > lo) || hi - lo > MAX_BRACKET_M || lo <= 0) return null;
  return {
    lo,
    hi,
    n: typeof n === 'number' && n >= 1 ? Math.floor(n) : 1,
    bad: typeof bad === 'number' && bad >= 0 ? Math.floor(bad) : 0,
  };
}

/** Read a circuit's cached sector lines; `null` when there are none fit to use. */
export function loadSectorLines(key: string, dir = sectorLinesDir()): SectorLinesFile | null {
  try {
    const f = JSON.parse(fs.readFileSync(fileFor(key, dir), 'utf8')) as SectorLinesFile;
    if (!f || f.key !== key || !Number.isFinite(f.lengthM) || !Array.isArray(f.lines)) return null;
    const lines = [validLine(f.lines[0]), validLine(f.lines[1])];
    for (const l of lines) if (l && l.hi >= f.lengthM) return null;
    if (!lines[0] && !lines[1]) return null;
    return { key, lengthM: f.lengthM, lines, savedAt: String(f.savedAt || '') };
  } catch {
    return null;
  }
}

/** Write a circuit's sector lines. Best-effort: never throws at the caller. */
export function saveSectorLines(f: SectorLinesFile, dir = sectorLinesDir()): void {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileFor(f.key, dir), JSON.stringify(f), 'utf8');
  } catch {
    /* lines that cannot be cached are learned again next session */
  }
}
