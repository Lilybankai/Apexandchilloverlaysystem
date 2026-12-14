/**
 * @file src/telemetry/iracing/irDamagePace.ts
 * @module telemetry/iracing/irDamagePace
 *
 * How much a hit is costing, in the one unit iRacing lets us measure it in:
 * lap time.
 *
 * ## Why lap time and not a damage figure
 * iRacing publishes no per-component damage at all: no aero, no suspension, no
 * percentage. What it does publish is that a repair is NEEDED (`EngineWarnings`
 * optional / mandatory bits, see irPit.ts), and it flips on the same tick as
 * the impact. So the damage widget can say WHEN the car was hurt with
 * certainty, and the honest answer to "how badly" is what the stopwatch says
 * since: the driver's clean laps after the damage against their clean laps
 * before it.
 *
 * ## The damage episode
 * An episode starts when iRacing first asks for a repair (`required` rises from
 * `none`), not on the g-meter alone: a big kerb can spike past the impact
 * threshold without hurting anything, whereas the repair bit is the sim's own
 * word that something is broken. The hit's lap is taken from the impact when
 * one landed in the last few seconds (the bit and the g-spike arrive together),
 * otherwise from the lap in progress.
 *
 * It ends when the car is whole again (`required` back to `none` off pit
 * road — a repair stop), or with the session. A stop that leaves the car still
 * flagged (optional repairs skipped) keeps the episode and its baseline, but
 * only laps after that stop count as "after" from then on: the car changed.
 *
 * ## What counts as a lap
 *   - Lap boundaries come from the raw `LapCompleted` crossing, so a hit a
 *     second after the line belongs to the new lap. The TIME comes through the
 *     provider's {@link LapGate}, which waits for iRacing's late lap time.
 *   - A lap is clean when nothing in it would slow it for a reason other than
 *     the car's condition: pit road, off track, a new incident, a caution, a
 *     gap in our view of it, or the hit itself.
 *   - Before = the last {@link BEFORE_LAPS} clean laps that FINISHED before the
 *     episode began; after = the last {@link AFTER_LAPS} clean laps that
 *     STARTED after it. Medians, so one scrappy lap does not move the answer.
 *
 * Fuel burn and tyre wear move lap times too, a few tenths over a stint, so
 * the figure is "about this much a lap", and the widget words it that way.
 */

import { UNKNOWN_VALUE } from '../types';
import type { DamagePaceState, RepairState } from '../types';

/** Clean laps before the damage that make up the baseline. */
export const BEFORE_LAPS = 5;
/** Clean laps after the damage that make up the measurement. */
export const AFTER_LAPS = 3;
/** Fewest clean laps before the damage that count as a baseline. */
export const MIN_BEFORE_LAPS = 2;
/** An impact this recent is the hit that raised the repair bit. */
export const IMPACT_LINK_MS = 5_000;
/** A longer gap between frames means we did not see the whole lap. */
const FRAME_GAP_MS = 2_000;
/** Lap history kept per session. */
const HISTORY_CAP = 80;

/** One frame of what the tracker needs; the provider fills it. */
export interface DamagePaceInput {
  /** Raw line crossings: `LapCompleted + 1`, or NaN when not in the world. */
  crossings: number;
  /** The provider's lap gate: laps whose time has settled, and that time (s). */
  gateLaps: number;
  gateLastSec: number;
  /** On pit road or in the stall. */
  inPit: boolean;
  offTrack: boolean;
  /** A caution (or any non-green running) is out: laps are not race pace. */
  caution: boolean;
  /** `PlayerCarMyIncidentCount`, or NaN. */
  incidents: number;
  /** `PitstopActive`. */
  stopActive: boolean;
  required: RepairState['required'];
  /** When the latest hard impact began (IrPitTracker), or 0 for none. */
  impactAtMs: number;
  nowMs: number;
}

interface LapEntry {
  lapNo: number;
  startMs: number;
  endMs: number;
  sec: number;
  clean: boolean;
}

interface OpenLap {
  lapNo: number;
  startMs: number;
  endMs: number;
  clean: boolean;
}

interface Episode {
  startMs: number;
  hitLap: number;
  /** Laps that started at or after this count as "after". */
  afterFromMs: number;
}

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const round1 = (v: number): number => Math.round(v * 10) / 10;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  const hi = s[m] ?? 0;
  return s.length % 2 ? hi : ((s[m - 1] ?? hi) + hi) / 2;
}

export class DamagePaceTracker {
  private history: LapEntry[] = [];
  /** Closed laps waiting for iRacing's lap time. */
  private waiting: OpenLap[] = [];
  private lapNo = -1;
  private lapStartMs = -1;
  private lapClean = true;
  private lastFrameMs = -1;
  private prevIncidents = NaN;
  private seenImpactMs = 0;
  private impactLap = -1;
  private prevRequired: RepairState['required'] = 'none';
  private wasStopActive = false;
  private stopDone = false;
  private gateSeen = -1;
  private episode: Episode | null = null;

  public reset(): void {
    this.history = [];
    this.waiting = [];
    this.lapNo = -1;
    this.lapStartMs = -1;
    this.lapClean = true;
    this.lastFrameMs = -1;
    this.prevIncidents = NaN;
    this.seenImpactMs = 0;
    this.impactLap = -1;
    this.prevRequired = 'none';
    this.wasStopActive = false;
    this.stopDone = false;
    this.gateSeen = -1;
    this.episode = null;
  }

  /** Call every frame the player is driving (own car, on track, not a replay). */
  public update(i: DamagePaceInput): void {
    const now = i.nowMs;
    if (this.lastFrameMs >= 0 && now - this.lastFrameMs > FRAME_GAP_MS) this.lapClean = false;
    this.lastFrameMs = now;

    /* --- lap boundaries, from the raw crossing ---------------------------- */
    if (fin(i.crossings) && i.crossings >= 0) {
      if (this.lapNo < 0 || i.crossings < this.lapNo) {
        // First sighting, or the count went backwards (reset to the pits):
        // the lap in progress was not seen from its start.
        this.lapNo = i.crossings;
        this.lapStartMs = now;
        this.lapClean = false;
      } else if (i.crossings > this.lapNo) {
        // A jump of more than one is laps we never saw; only a single step
        // closes a lap we watched.
        if (i.crossings === this.lapNo + 1 && this.lapStartMs >= 0) {
          this.waiting.push({ lapNo: i.crossings, startMs: this.lapStartMs, endMs: now, clean: this.lapClean });
          if (this.waiting.length > 4) this.waiting.shift();
        }
        this.lapNo = i.crossings;
        this.lapStartMs = now;
        this.lapClean = true;
      }
    }

    /* --- what spoils the lap in progress ---------------------------------- */
    if (i.inPit || i.offTrack || i.caution) this.lapClean = false;
    if (fin(i.incidents)) {
      if (fin(this.prevIncidents) && i.incidents > this.prevIncidents) this.lapClean = false;
      this.prevIncidents = i.incidents;
    }
    if (i.impactAtMs > 0 && i.impactAtMs !== this.seenImpactMs) {
      this.seenImpactMs = i.impactAtMs;
      this.impactLap = this.lapInProgress();
      this.lapClean = false;
    }

    /* --- the damage episode ----------------------------------------------- */
    if (!this.episode && i.required !== 'none' && this.prevRequired === 'none') {
      const linked = this.seenImpactMs > 0 && now - this.seenImpactMs <= IMPACT_LINK_MS;
      const startMs = linked ? this.seenImpactMs : now;
      this.episode = { startMs, hitLap: linked ? this.impactLap : this.lapInProgress(), afterFromMs: startMs };
      this.lapClean = false;
    }
    if (this.wasStopActive && !i.stopActive) this.stopDone = true;
    this.wasStopActive = i.stopActive;
    if (this.episode && !i.inPit) {
      if (i.required === 'none') {
        // Whole again: the repair stop (or a reset) took the damage away.
        this.episode = null;
      } else if (this.stopDone) {
        // Out of a stop still flagged: the car is not the one that was hit.
        this.episode.afterFromMs = now;
      }
    }
    if (!i.inPit) this.stopDone = false;
    this.prevRequired = i.required;

    /* --- lap times arrive late, through the gate -------------------------- */
    if (fin(i.gateLaps) && i.gateLaps !== this.gateSeen) {
      this.gateSeen = i.gateLaps;
      const k = this.waiting.findIndex((w) => w.lapNo === i.gateLaps);
      const w = k >= 0 ? this.waiting[k] : undefined;
      if (w) {
        this.waiting.splice(0, k + 1);
        const timed = fin(i.gateLastSec) && i.gateLastSec > 0;
        this.history.push({
          lapNo: w.lapNo,
          startMs: w.startMs,
          endMs: w.endMs,
          sec: timed ? i.gateLastSec : UNKNOWN_VALUE,
          clean: w.clean && timed,
        });
        if (this.history.length > HISTORY_CAP) this.history.shift();
      }
    }
  }

  /**
   * The lap in progress as the standings number it: `LapCompleted + 1`, which
   * is exactly {@link DamagePaceInput.crossings} (a race's first crossing is
   * the start, not a lap). The out-lap from the pits reads as lap 1.
   */
  private lapInProgress(): number {
    return Math.max(1, this.lapNo);
  }

  /** The measurement, or `undefined` outside a damage episode. */
  public state(): DamagePaceState | undefined {
    const e = this.episode;
    if (!e) return undefined;
    const before = this.history.filter((l) => l.clean && l.endMs <= e.startMs).slice(-BEFORE_LAPS);
    const after = this.history.filter((l) => l.clean && l.startMs >= e.afterFromMs).slice(-AFTER_LAPS);
    const beforeSec = before.length >= MIN_BEFORE_LAPS ? round3(median(before.map((l) => l.sec))) : UNKNOWN_VALUE;
    const afterSec = after.length ? round3(median(after.map((l) => l.sec))) : UNKNOWN_VALUE;
    const lostSec = beforeSec !== UNKNOWN_VALUE && afterSec !== UNKNOWN_VALUE ? round1(round3(afterSec - beforeSec)) : UNKNOWN_VALUE;
    return {
      hitLap: e.hitLap > 0 ? e.hitLap : UNKNOWN_VALUE,
      lapsBefore: before.length,
      lapsAfter: after.length,
      beforeSec,
      afterSec,
      lostSec,
    };
  }

  /** The lap (1-based, in progress at the time) of the latest impact, or unknown. */
  public impactLapNo(): number {
    return this.seenImpactMs > 0 && this.impactLap > 0 ? this.impactLap : UNKNOWN_VALUE;
  }
}
