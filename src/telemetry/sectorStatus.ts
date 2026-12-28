/**
 * telemetry/sectorStatus.ts — purple / green / yellow sectors for the Delta bar.
 * -----------------------------------------------------------------------------
 * The colour every sim paints a finished sector:
 *
 *   - **purple** — the fastest that sector has been done this session by any
 *     car in OUR class (ours included), as far as the app knows;
 *   - **green**  — our own best of the session in that sector, not the class's;
 *   - **yellow** — slower than our own best;
 *   - **none**   — a sector we could not time (a lap the sim voided, an out-lap
 *     or in-lap through the pit lane, a teleport).
 *
 * "As far as the app knows" is the honest limit of the purple test. LMU and
 * RaceRoom publish every car's best-lap splits and LMU every car's last-lap
 * splits, so laps set before Apex was opened still count there. iRacing
 * publishes no per-car sector times at all: the field's sectors are timed here
 * from each car's track position ({@link SectorCrossingClock}), so on iRacing a
 * sector only counts once Apex has watched it being driven.
 *
 * The tracker is fed by the providers — completed sectors of our own lap
 * ({@link SectorStatusTracker.completeOwn}), the field's sector times
 * ({@link SectorStatusTracker.noteField}) — and asked once per frame for the
 * marks of the lap in progress ({@link SectorStatusTracker.snapshot}). When a
 * lap ends its marks stay up for {@link HOLD_SEC} into the next one, so the
 * last sector's colour is actually seen before the bar resets.
 *
 * Pure: no sim, no clock of its own. Tested by scripts/test-delta-sectors.js.
 */

import type { LapSectorMarks, SectorMark } from './types';

export type { LapSectorMarks, SectorMark } from './types';

/** Two sector times this close (s) are a tie — a tie with the best IS the best. */
const TIE_SEC = 0.0005;
/** How long (s of the new lap) the finished lap's marks stay up. */
export const HOLD_SEC = 4;

interface LapMarks {
  lap: number;
  marks: SectorMark[];
  /** The lap went through the pit lane from this sector on; see {@link SectorStatusTracker.pit}. */
  taintFrom: number;
}

const valid = (v: number | undefined): v is number => typeof v === 'number' && isFinite(v) && v > 0;

export class SectorStatusTracker {
  private sessionKey = '';
  private ownBest: number[] = [];
  private fieldBest: number[] = [];
  private cur: LapMarks | null = null;
  private prev: LapMarks | null = null;
  /** The live sector's reference deltas when it began; see snapshot(). */
  private liveBase: { lap: number; idx: number; own: number; field: number } | null = null;

  /** Forget everything when the session changes; a no-op while it does not. */
  public session(key: string): void {
    if (key === this.sessionKey) return;
    this.sessionKey = key;
    this.ownBest = [];
    this.fieldBest = [];
    this.cur = null;
    this.prev = null;
    this.liveBase = null;
  }

  /** A sector time (s) by any car in our class — the purple reference. */
  public noteField(i: number, sec: number): void {
    if (i < 0 || !valid(sec)) return;
    const b = this.fieldBest[i];
    if (!valid(b) || sec < b) this.fieldBest[i] = sec;
  }

  /**
   * The field's sectors from a lap's CUMULATIVE boundary clocks (LMU's and
   * RaceRoom's convention: the clock at the S1 line, at the S2 line, the lap).
   * All three or nothing: a part-published lap is a lap the sim did not time.
   */
  public noteFieldCumulative(c1: number, c2: number, lapSec: number): void {
    const s = splitsOf(c1, c2, lapSec);
    if (!s) return;
    for (let i = 0; i < 3; i++) this.noteField(i, s[i] as number);
  }

  /** An upper bound on our own best in sector `i` — e.g. our best lap's split. */
  public noteOwnBest(i: number, sec: number): void {
    if (i < 0 || !valid(sec)) return;
    const b = this.ownBest[i];
    if (!valid(b) || sec < b) this.ownBest[i] = sec;
    this.noteField(i, sec);
  }

  /** Our best-lap's cumulative splits as own-best bounds (all three or none). */
  public noteOwnBestCumulative(c1: number, c2: number, lapSec: number): void {
    const s = splitsOf(c1, c2, lapSec);
    if (!s) return;
    for (let i = 0; i < 3; i++) this.noteOwnBest(i, s[i] as number);
  }

  /**
   * Whether lap `lap` is the one in progress or the one just finished — so a
   * provider can file the last sector of the lap just finished without
   * inventing a lap it never saw (Apex opened mid-session).
   */
  public knows(lap: number): boolean {
    return (!!this.cur && this.cur.lap === lap) || (!!this.prev && this.prev.lap === lap);
  }

  /**
   * Our car is in the pit lane on lap `lap`: the sector it is in, and every one
   * after it on that lap, is not a timed sector (out-lap, in-lap).
   */
  public pit(lap: number, sectorIdx: number): void {
    const l = this.lapFor(lap, true);
    if (!l) return;
    const from = sectorIdx >= 0 ? sectorIdx : l.marks.length;
    if (from < l.taintFrom) l.taintFrom = from;
  }

  /**
   * Our car finished sector `i` (0-based) of lap `lap` in `sec` seconds — NaN
   * or ≤ 0 for a sector the sim did not time. Each sector is judged once; a
   * repeat call for it is ignored (providers may call every poll). Returns its
   * mark, or null when the lap is no longer on show.
   */
  public completeOwn(lap: number, i: number, sec: number): SectorMark | null {
    if (i < 0) return null;
    const l = this.lapFor(lap, true);
    if (!l) return null;
    if (l.marks[i] !== undefined) return l.marks[i];
    // A sector we never saw finish (Apex opened mid-lap, a missed poll) is a
    // gap, not a colour.
    for (let k = l.marks.length; k < i; k++) l.marks[k] = 'none';
    const mark = i >= l.taintFrom ? 'none' : this.judge(i, sec);
    l.marks[i] = mark;
    return mark;
  }

  /**
   * The marks to draw for lap `lap`.
   * @param current   0-based sector being driven, or -1 when unknown.
   * @param count     Sectors on this circuit; under 2 is "no sectors" (undefined).
   * @param lapClockSec Time into the lap (s), for the hold; NaN when unknown.
   * @param liveOwn   The sim's live delta to OUR best sectors (iRacing's
   *                  `LapDeltaToOptimalLap`), NaN when it has none.
   * @param liveField The sim's live delta to the session's best sectors
   *                  (`LapDeltaToSessionOptimalLap`), NaN when it has none.
   */
  public snapshot(
    lap: number,
    current: number,
    count: number,
    lapClockSec: number,
    liveOwn = NaN,
    liveField = NaN,
  ): LapSectorMarks | undefined {
    if (!(count >= 2) || !isFinite(lap)) return undefined;
    const l = this.lapFor(lap, true);
    if (!l) return undefined;
    const done = l.marks.slice(0, count);
    let idx = current >= 0 && current < count ? Math.max(current, done.length) : done.length;
    if (idx >= count) idx = -1;
    // Before the hold below: the live base must be taken on the sector's first
    // frame even while the finished lap is still what is drawn.
    const live = this.liveMark(lap, idx, liveOwn, liveField, l);
    const p = this.prev;
    // The finished lap stays up for a moment, until this lap has a mark of its own.
    if (
      l.marks.length === 0 &&
      p &&
      p.lap === lap - 1 &&
      p.marks.length > 0 &&
      isFinite(lapClockSec) &&
      lapClockSec >= 0 &&
      lapClockSec < HOLD_SEC
    ) {
      return { count, done: p.marks.slice(0, count), current: -1 };
    }
    const out: LapSectorMarks = { count, done, current: idx };
    if (live) out.live = live;
    return out;
  }

  /* ------------------------------------------------------------------------ */

  /** Purple / green / yellow for a finished sector, then fold it into the bests. */
  private judge(i: number, sec: number): SectorMark {
    if (!valid(sec)) return 'none';
    const own = this.ownBest[i];
    const fieldRef = valid(this.fieldBest[i]) ? this.fieldBest[i] : own;
    const mark: SectorMark =
      !valid(fieldRef) || sec <= fieldRef + TIE_SEC ? 'purple' : !valid(own) || sec <= own + TIE_SEC ? 'green' : 'yellow';
    this.noteOwnBest(i, sec);
    return mark;
  }

  /**
   * The live sector's colour from the sim's two optimal-lap deltas: how much
   * each has moved since the sector began is this sector against our best
   * (and the session's best) so far. Only for a sector whose start we saw with
   * the delta valid — a base picked up mid-sector would be meaningless.
   */
  private liveMark(lap: number, idx: number, own: number, field: number, l: LapMarks): SectorMark | undefined {
    if (idx < 0 || idx >= l.taintFrom) {
      this.liveBase = null;
      return undefined;
    }
    const b = this.liveBase;
    if (!b || b.lap !== lap || b.idx !== idx) {
      // The sector just began (or we just arrived): take the base now, and
      // only trust it if this is the sector's first frame — that is, the
      // previous sector was the one we were tracking, or this is a fresh lap.
      const fresh = !!b && ((b.lap === lap && b.idx === idx - 1) || (b.lap === lap - 1 && idx === 0));
      this.liveBase = { lap, idx, own: fresh && isFinite(own) ? own : NaN, field: fresh && isFinite(field) ? field : NaN };
      return undefined;
    }
    if (!isFinite(b.own) || !isFinite(own)) return undefined;
    const dField = isFinite(b.field) && isFinite(field) ? field - b.field : NaN;
    if (isFinite(dField) && dField <= 0) return 'purple';
    return own - b.own <= 0 ? 'green' : 'yellow';
  }

  /** The lap record for `lap`, rolling the current lap over when a new one starts. */
  private lapFor(lap: number, create: boolean): LapMarks | null {
    if (!isFinite(lap)) return null;
    if (this.cur && this.cur.lap === lap) return this.cur;
    if (this.prev && this.prev.lap === lap) return this.prev;
    if (this.cur && lap < this.cur.lap) {
      // Older than anything on show: only the lap just finished is kept.
      if (lap === this.cur.lap - 1 && !this.prev && create) {
        this.prev = { lap, marks: [], taintFrom: Infinity };
        return this.prev;
      }
      // The count went backwards for real (a restart): start again.
      if (lap < this.cur.lap - 1) {
        this.prev = null;
        this.cur = { lap, marks: [], taintFrom: Infinity };
        return this.cur;
      }
      return null;
    }
    if (!create) return null;
    this.prev = this.cur;
    this.cur = { lap, marks: [], taintFrom: Infinity };
    return this.cur;
  }
}

/** Three sector times from cumulative boundary clocks, or null if any is missing. */
export function splitsOf(c1: number, c2: number, lapSec: number): [number, number, number] | null {
  if (!valid(c1) || !valid(c2) || !valid(lapSec)) return null;
  if (!(c2 > c1 && lapSec > c2)) return null;
  return [c1, c2 - c1, lapSec - c2];
}

/* -------------------------------------------------------------------------- */
/*  Timing sectors off a track position (iRacing)                             */
/* -------------------------------------------------------------------------- */

/** One sector line crossed, as {@link SectorCrossingClock.update} reports it. */
export interface SectorCrossing {
  /** The sector that ended at this line, 0-based (the last one ends at the start/finish). */
  sector: number;
  /** Its time (s), or NaN when the car was not tracked since the line before. */
  sec: number;
  /** The clock at the crossing, interpolated between samples. */
  at: number;
  /** This was the start/finish line. */
  line: boolean;
}

interface CarClock {
  pct: number;
  t: number;
  /** Last line crossed (index into the edges) and when; -1 = chain broken. */
  edge: number;
  edgeAt: number;
  /** Laps begun since tracking started, counting every broken chain as a new lap. */
  laps: number;
  lineAt: number;
}

/** A sample that moves further than this (lap fraction) in one step is a teleport. */
const MAX_STEP = 0.2;

/**
 * Sector times measured from a car's lap fraction and a session clock —
 * iRacing's field publishes position (`CarIdxLapDistPct`) and `SessionTime`
 * but no sector times. Each line crossing is interpolated between the two
 * samples either side of it, so at iRacing's 60 Hz a sector is timed to a few
 * milliseconds. A sector only has a time when the car was tracked across both
 * of its lines without a break: a jump (tow, reset, the car leaving the
 * world), the pit lane (when asked), or the clock going backwards breaks it.
 */
export class SectorCrossingClock {
  private readonly cars = new Map<number, CarClock>();

  public reset(): void {
    this.cars.clear();
  }

  /**
   * One sample for car `key`.
   * @param bounds The sector lines strictly inside the lap, sorted (0 excluded).
   * @param breakChain Treat this sample as untimed (e.g. the car is on pit road).
   */
  public update(key: number, pct: number, t: number, bounds: readonly number[], breakChain = false): SectorCrossing[] {
    const c = this.cars.get(key);
    if (!(pct >= 0 && pct <= 1) || !isFinite(t)) {
      if (c) this.broke(c);
      return [];
    }
    if (!c) {
      this.cars.set(key, { pct, t, edge: -1, edgeAt: NaN, laps: 0, lineAt: NaN });
      return [];
    }
    const out: SectorCrossing[] = [];
    const p0 = c.pct;
    const t0 = c.t;
    c.pct = pct;
    c.t = t;
    if (breakChain || !(t > t0)) {
      if (breakChain || t < t0) this.broke(c);
      return out;
    }
    // Forward progress, allowing for the wrap over the line.
    let p1 = pct;
    if (p1 < p0 - 0.5) p1 += 1;
    const step = p1 - p0;
    if (step < 0 || step > MAX_STEP) {
      this.broke(c);
      return out;
    }
    if (step === 0) return out;
    const edges = [...bounds, 1];
    const n = edges.length;
    // Every line in (p0, p1], in order — at most a couple at 60 Hz.
    for (let lapOff = 0; lapOff <= 1; lapOff++) {
      for (let k = 0; k < n; k++) {
        const e = (edges[k] as number) + lapOff;
        if (!(e > p0 && e <= p1)) continue;
        const at = t0 + ((e - p0) / step) * (t - t0);
        const chained = c.edge >= 0 && c.edge === (k - 1 + n) % n;
        const line = k === n - 1;
        out.push({ sector: k, sec: chained ? at - c.edgeAt : NaN, at, line });
        c.edge = k;
        c.edgeAt = at;
        if (line) {
          c.laps++;
          c.lineAt = at;
        }
      }
    }
    return out;
  }

  /** Laps begun for car `key` since tracking started (a key for the lap in progress). */
  public lapOf(key: number): number {
    const c = this.cars.get(key);
    return c ? c.laps : 0;
  }

  /** Time into the lap in progress for car `key` at clock `t`, NaN when unknown. */
  public lapClock(key: number, t: number): number {
    const c = this.cars.get(key);
    return c && isFinite(c.lineAt) ? t - c.lineAt : NaN;
  }

  /** A break: the next crossing is untimed, and a fresh lap starts. */
  private broke(c: CarClock): void {
    if (c.edge !== -1) c.laps++;
    c.edge = -1;
    c.edgeAt = NaN;
    c.lineAt = NaN;
  }
}

/** The 0-based sector a lap fraction lies in, given the inside lines; -1 if unknown. */
export function sectorIndexOf(pct: number, bounds: readonly number[]): number {
  if (!(pct >= 0 && pct <= 1)) return -1;
  let i = 0;
  while (i < bounds.length && pct >= (bounds[i] as number)) i++;
  return i;
}
