/**
 * @file src/telemetry/catchPace.ts
 * @module telemetry/catchPace
 *
 * **Pace needed to catch the car ahead** — a tester's request (2026-12):
 * "pace needed to catch cars ahead in the same class and leader, trigger at the
 * start/stop line, margin adjustable by the team." One line as the player
 * crosses the start/finish line in a RACE:
 *
 * - `need`    — "P4, 8.2 ahead. You need 1 42.3, three tenths a lap quicker."
 *               The lap time that closes the gap by the flag.
 * - `closing` — "P4, 8.2 ahead. You catch them in about 6 laps at this pace."
 *               We are already quick enough; say when we arrive.
 * - `pace`    — "P4, 8.2 ahead, two tenths a lap quicker than you." The gap and
 *               the pace difference only: the race length is unknown, or the
 *               two cars are matched within what a lap average can resolve.
 *
 * Like its siblings this is mostly a list of reasons to stay quiet. A number
 * spoken here is acted on for the next twenty laps, so nothing is guessed.
 *
 * ## Where each number comes from
 * - **The gap** is the timing sheet's, never distance × pace: the two cars'
 *   `gapToClassLeaderSec` differenced (the chain `rivalStop.ts` and the Tier-1
 *   answers use), then `gapToLeaderSec` for two cars on the same lap. LMU
 *   zeroes its leader gap for every lapped car, so in a long multiclass race
 *   neither exists for most of a class — there the gap is **timed at the
 *   line**: this module notes the moment every car completes a lap, and the
 *   gap is our crossing minus the target's crossing of the same lap. That is
 *   how a timing loop measures it; its resolution is the standings poll
 *   (150 ms on LMU).
 * - **A lapped target is never called.** Laps apart come off the unfloored
 *   `classLapsBehindExact` (two floored `classLapsBehind` values cannot be
 *   subtracted), and the line timing only pairs crossings of the SAME lap.
 * - **Pace** is each car's own recent CLEAN laps, averaged: the last
 *   {@link PACE_WINDOW} lap times this module watched each car set, leaving
 *   out lap 1, laps through the pit lane and any lap more than
 *   {@link CLEAN_LAP_RATIO} off the quickest of them (a spin, a yellow, a lap
 *   stuck behind traffic), and it needs {@link MIN_PACE_LAPS} of them. One
 *   slow lap in a plain five-lap mean moves it by seconds, and the target lap
 *   time spoken here is that mean minus a few tenths. Until two such laps
 *   have been watched (the app attached mid-race) the standings' own rolling
 *   average (`avg5Sec`, telemetry/paceAverage) stands in, when it is of at
 *   least {@link FALLBACK_PACE_LAPS} laps and near the car's best. Never
 *   LMU's `estimatedLapTime`, which is one field-wide value.
 * - **Laps left** is `predictLapsToFlag` (timed and lap-limited races) on our
 *   own pace. Unknown → the `pace` form, which claims nothing about the flag.
 *
 * ## When it stays quiet
 * Not a race; before green, under a full-course yellow, red or any local
 * yellow; the flag is out; lap 1; a lap we did not watch from the line; our
 * out-lap, our in-lap (in the pit lane at the line, or `fuel.pitThisLap`); the
 * target in the pits or retired; either car without a believable pace; the gap
 * outside the driver's window (under ~1.5 s you are already in the fight);
 * and when the gain needed is more than {@link maxGainSec} a lap — "you need
 * 1 39.0, three seconds a lap quicker" is not information.
 *
 * ## How often
 * At most one line per crossing, every {@link CatchPaceSettings.everyLaps}
 * laps. With the class leader switched on as well, the two targets take turns
 * (the one not heard for longest goes first), and a P2 car hears one line —
 * the car ahead IS the leader.
 *
 * The call is held {@link SETTLE_MS} after the line so the standings carry the
 * lap just finished (the gap, the lap time, the average), then waits up to
 * {@link MAX_WAIT_MS} for a free channel rather than being offered into a shut
 * gate. It is built at the moment it is offered, so the gap is seconds old.
 *
 * Pure and headless: no audio, no I/O, no clock of its own.
 */

import { UNKNOWN_VALUE } from './types';
import type { StandingEntry, TelemetryFrame } from './types';
import { predictLapsToFlag } from './lapsToFlag';

/* -------------------------------------------------------------------------- */
/*  Settings                                                                    */
/* -------------------------------------------------------------------------- */

/** Off, the next car ahead in class, or that car and the class leader. */
export type CatchPaceMode = 'off' | 'ahead' | 'both';
/** `coach` = the engineer's sentence; `info` = just the numbers. */
export type CatchPaceStyle = 'coach' | 'info';

export const CATCH_PACE_MODES: readonly CatchPaceMode[] = ['off', 'ahead', 'both'];
export const CATCH_PACE_STYLES: readonly CatchPaceStyle[] = ['coach', 'info'];
/** How many laps apart the calls may be. */
export const CATCH_PACE_EVERY_LAPS: readonly number[] = [1, 2, 3];

/** The gap window's limits, seconds (the tester's "-100 to -1.2 sec"). */
export const GAP_MIN_FLOOR_SEC = 1;
export const GAP_MIN_CEIL_SEC = 30;
export const GAP_MAX_FLOOR_SEC = 2;
export const GAP_MAX_CEIL_SEC = 100;

export interface CatchPaceSettings {
  mode: CatchPaceMode;
  /** Only call when the target is at least this far up the road, seconds. */
  minGapSec: number;
  /** …and no further than this, seconds. */
  maxGapSec: number;
  style: CatchPaceStyle;
  /** Laps between calls: 1 = every crossing. */
  everyLaps: number;
}

/** What the app ships with (mirrored in electron/engineer-settings.js). */
export const DEFAULT_CATCH_PACE: Readonly<CatchPaceSettings> = Object.freeze({
  mode: 'ahead',
  minGapSec: 1.5,
  maxGapSec: 30,
  style: 'coach',
  everyLaps: 2,
});

/** Any input → valid settings; a bad field takes the default, never throws. */
export function normalizeCatchPace(
  raw: Partial<Record<keyof CatchPaceSettings, unknown>> | null | undefined,
): CatchPaceSettings {
  const r = raw ?? {};
  const clamp = (v: unknown, lo: number, hi: number, dflt: number): number => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
    return Number.isFinite(n) ? Math.round(Math.max(lo, Math.min(hi, n)) * 10) / 10 : dflt;
  };
  const minGapSec = clamp(r.minGapSec, GAP_MIN_FLOOR_SEC, GAP_MIN_CEIL_SEC, DEFAULT_CATCH_PACE.minGapSec);
  let maxGapSec = clamp(r.maxGapSec, GAP_MAX_FLOOR_SEC, GAP_MAX_CEIL_SEC, DEFAULT_CATCH_PACE.maxGapSec);
  if (maxGapSec <= minGapSec) maxGapSec = Math.min(GAP_MAX_CEIL_SEC, minGapSec + 1);
  const every = Number(r.everyLaps);
  return {
    mode: CATCH_PACE_MODES.includes(r.mode as CatchPaceMode) ? (r.mode as CatchPaceMode) : DEFAULT_CATCH_PACE.mode,
    minGapSec,
    maxGapSec,
    style: CATCH_PACE_STYLES.includes(r.style as CatchPaceStyle) ? (r.style as CatchPaceStyle) : DEFAULT_CATCH_PACE.style,
    everyLaps: CATCH_PACE_EVERY_LAPS.includes(every) ? every : DEFAULT_CATCH_PACE.everyLaps,
  };
}

/* -------------------------------------------------------------------------- */
/*  Tunables                                                                    */
/* -------------------------------------------------------------------------- */

/** Wait after the line before the call is built, ms (standings carry the lap). */
export const SETTLE_MS = 1200;
/**
 * A call still unsaid this long after the line is dropped, ms. Longer than the
 * trigger layer's 15 s global gate, so a cue that fired at the line (a
 * position change, a fastest lap) delays this call instead of deleting it.
 */
export const MAX_WAIT_MS = 20_000;
/** No call until we have completed this many laps (lap 1 is the start's story). */
export const MIN_LAPS_COMPLETED = 2;
/** How many of a car's recent lap times are kept. */
export const PACE_WINDOW = 5;
/** A pace needs at least this many clean laps. */
export const MIN_PACE_LAPS = 2;
/** A lap slower than the window's quickest by more than this is not pace. */
export const CLEAN_LAP_RATIO = 1.03;
/** The standings' average stands in only when it is of this many laps… */
export const FALLBACK_PACE_LAPS = 3;
/** …and within this ratio of the car's best lap (it cannot be cleaned). */
export const PACE_SANITY_RATIO = 1.03;
/** With fewer laps than this to the flag there is nothing to pace — silent. */
export const MIN_LAPS_LEFT = 2;
/** A pace edge smaller than this is inside a lap average's noise, s/lap. */
export const MIN_CLOSING_SEC = 0.1;
/** Line timing: a feed silence longer than this voids the crossings it hid, ms. */
export const LINE_MAX_FRAME_GAP_MS = 1000;

/**
 * The largest per-lap gain worth asking for, seconds: 1% of the lap, never
 * less than a second. Beyond it the target is out of reach on pace and the
 * call says nothing.
 */
export function maxGainSec(lapSec: number): number {
  return Math.max(1, lapSec * 0.01);
}

/* -------------------------------------------------------------------------- */
/*  Types                                                                       */
/* -------------------------------------------------------------------------- */

export type CatchPaceTarget = 'ahead' | 'leader';
export type CatchPaceForm = 'need' | 'closing' | 'pace';

/** One call the tracker wants made — the trigger layer gates it. */
export interface CatchPaceCall {
  target: CatchPaceTarget;
  /** Our lap count at the crossing this call belongs to. */
  lap: number;
  /** Tuning-log rendering — never the engineer's words. */
  detail: string;
  /** Facts for {@link catchPaceSentence}. */
  facts: Record<string, string | number | boolean>;
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function known(n: number | undefined | null): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** OUR row, and only while the camera is on it (see sessionCalls.playerRow). */
function ownRow(frame: TelemetryFrame): StandingEntry | undefined {
  const rows = frame.standings;
  if (!rows) return undefined;
  const me = rows.find((s) => s.isOwn === true) ?? rows.find((s) => s.isPlayer);
  return me && me.isPlayer === true ? me : undefined;
}

/** A lap time worth believing. */
function lapTimeOk(sec: number | undefined): sec is number {
  return known(sec) && sec > 20 && sec < 900;
}

/**
 * The mean of the clean laps in a car's recent lap times, or null when fewer
 * than {@link MIN_PACE_LAPS} of them are clean. "Clean" is relative to the
 * window's own quickest lap, so it follows a drying track or a fuel burn
 * without a fixed reference.
 */
export function cleanPace(laps: readonly number[]): number | null {
  if (laps.length < MIN_PACE_LAPS) return null;
  let min = Infinity;
  for (const t of laps) if (t < min) min = t;
  let sum = 0;
  let n = 0;
  for (const t of laps) {
    if (t <= min * CLEAN_LAP_RATIO) {
      sum += t;
      n++;
    }
  }
  return n >= MIN_PACE_LAPS ? sum / n : null;
}

/**
 * The standings' rolling average as a pace, or null when it cannot be vouched
 * for: too few laps in it (the standing-start lap is still a third of it), or
 * dragged off the car's best by a lap it cannot be cleaned of.
 */
export function sheetPace(row: StandingEntry | undefined): number | null {
  if (!row) return null;
  const avg = row.avg5Sec;
  if (!lapTimeOk(avg)) return null;
  if (!known(row.avg5Laps) || row.avg5Laps < FALLBACK_PACE_LAPS) return null;
  const best = row.bestLapSec;
  if (lapTimeOk(best) && avg > best * PACE_SANITY_RATIO) return null;
  return avg;
}

/** One car's lap-time history, as this module watched it. */
interface CarLaps {
  /** The `lastLapSec` last seen — a change is a newly published lap. */
  last: number;
  /** Seen in the pit lane since that lap was published. */
  pitted: boolean;
  /** Who was driving: a swap starts the window again. */
  driver: string;
  /** Kept lap times, newest first, at most {@link PACE_WINDOW}. */
  times: number[];
}

/** Any yellow, anywhere: the lap ahead is not one to set a target on. */
function neutralised(frame: TelemetryFrame): boolean {
  const s = frame.session;
  if (s.phase !== 'green' || s.notStarted === true) return true;
  if (s.flag === 'yellow' || s.flag === 'doubleYellow' || s.flag === 'red') return true;
  const sf = s.sectorFlags;
  if (sf) {
    for (let i = 0; i < sf.length; i++) {
      if (sf[i] === 'yellow' || sf[i] === 'doubleYellow') return true;
    }
  }
  return false;
}

/** Whether the field has another class in it (so "class leader" means something). */
function multiclass(frame: TelemetryFrame, me: StandingEntry): boolean {
  if (!me.carClass) return false;
  return frame.standings.some((e) => !!e.carClass && e.carClass !== me.carClass);
}

/** Position in class, or overall in a field with no classes. */
function racePos(e: StandingEntry, classed: boolean): number {
  if (classed) return known(e.classPosition) ? e.classPosition : UNKNOWN_VALUE;
  return known(e.position) ? e.position : UNKNOWN_VALUE;
}

/**
 * Laps we still run before the flag, counting the one just started — or null
 * when the race length cannot be read. `0` once the flag is out.
 */
export function lapsLeft(frame: TelemetryFrame, myPace: number, leaderPaceSec?: number | null): number | null {
  const s = frame.session;
  if (s.finalLap === true || s.phase === 'checkered' || frame.player?.finished === true) return 0;
  const leader = frame.standings.find((e) => e.position === 1);
  const totalLaps = known(s.totalLaps) && s.totalLaps > 0 ? s.totalLaps : 0;
  if (totalLaps > 0 && (!leader || !known(leader.lapsCompleted))) return null;
  const leaderPace =
    leaderPaceSec ?? sheetPace(leader) ?? (leader && lapTimeOk(leader.bestLapSec) ? leader.bestLapSec : UNKNOWN_VALUE);
  const res = predictLapsToFlag({
    totalLaps,
    timeRemainingSec: known(s.timeRemainingSec) ? s.timeRemainingSec : UNKNOWN_VALUE,
    leaderLapsCompleted: leader && known(leader.lapsCompleted) ? leader.lapsCompleted : 0,
    leaderPaceSec: leaderPace,
    paceSec: myPace,
  });
  return res.laps === UNKNOWN_VALUE ? null : res.laps;
}

/* -------------------------------------------------------------------------- */
/*  The tracker                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Feed it every frame; it returns the (rare) call worth offering. Stateful —
 * the player's lap, every car's last line crossing — so {@link reset} on a
 * session change.
 */
export class CatchPaceTracker {
  private settings: CatchPaceSettings;

  /* ---- the player's lap --------------------------------------------------- */
  private lapNo: number = UNKNOWN_VALUE;
  /** We watched the current lap begin at the line. */
  private lapStartKnown = false;
  /** The current lap has touched the pit lane (an out-lap, or a stop). */
  private lapPitted = false;

  /* ---- every car's last line crossing (the timed gap) --------------------- */
  private readonly carLaps = new Map<number, number>();
  private readonly lineLap = new Map<number, number>();
  private readonly lineAtMs = new Map<number, number>();
  private prevFrameMs = 0;

  /* ---- every car's recent lap times (the pace) ------------------------------ */
  private readonly carTimes = new Map<number, CarLaps>();

  /* ---- the call ------------------------------------------------------------ */
  /** A crossing waiting to be built: the lap it belongs to, and its window. */
  private pending: { lap: number; readyAt: number; expiresAt: number } | null = null;
  /** Our lap count at the last accepted call (any target). */
  private lastCallLap: number = UNKNOWN_VALUE;
  /** …and per target, for taking turns. */
  private lastAheadLap: number = UNKNOWN_VALUE;
  private lastLeaderLap: number = UNKNOWN_VALUE;

  public constructor(settings?: Partial<CatchPaceSettings>) {
    this.settings = normalizeCatchPace({ ...DEFAULT_CATCH_PACE, ...settings });
  }

  /** Change the settings live; the session's history is kept. */
  public setSettings(settings: Partial<CatchPaceSettings>): void {
    this.settings = normalizeCatchPace({ ...this.settings, ...settings });
    if (this.settings.mode === 'off') this.pending = null;
  }

  public getSettings(): CatchPaceSettings {
    return { ...this.settings };
  }

  /** Forget the session. */
  public reset(): void {
    this.lapNo = UNKNOWN_VALUE;
    this.lapStartKnown = false;
    this.lapPitted = false;
    this.carLaps.clear();
    this.lineLap.clear();
    this.lineAtMs.clear();
    this.prevFrameMs = 0;
    this.carTimes.clear();
    this.pending = null;
    this.lastCallLap = UNKNOWN_VALUE;
    this.lastAheadLap = UNKNOWN_VALUE;
    this.lastLeaderLap = UNKNOWN_VALUE;
  }

  /** The trigger layer accepted this call: it counts as said. */
  public markCalled(call: CatchPaceCall): void {
    this.lastCallLap = call.lap;
    if (call.target === 'ahead') this.lastAheadLap = call.lap;
    else this.lastLeaderLap = call.lap;
    // A P2 car's "car ahead" is the leader: one line covers both turns.
    if (call.facts.isLeader === true) this.lastLeaderLap = call.lap;
  }

  /**
   * Advance one frame.
   *
   * @param channelFree - Whether a call offered now would be emitted soon (the
   *   trigger layer's global gate about to open). A ready call waits while it
   *   is false, up to {@link MAX_WAIT_MS} from the line.
   * @returns The call to offer, or null — which is nearly every frame.
   */
  public update(frame: TelemetryFrame, nowMs: number, channelFree = true): CatchPaceCall | null {
    if (frame.session.type !== 'race') {
      this.pending = null;
      return null;
    }
    this.noteCrossings(frame, nowMs);

    const me = ownRow(frame);
    if (!me || !known(me.lapsCompleted)) {
      // Not in (or not watching) our car: the lap in progress cannot be trusted.
      this.lapNo = UNKNOWN_VALUE;
      this.lapStartKnown = false;
      this.pending = null;
      return null;
    }
    const laps = me.lapsCompleted;
    const inPit = me.inPit === true || (frame.player?.pit?.phase ?? 'none') !== 'none';

    if (!known(this.lapNo) || laps < this.lapNo || laps > this.lapNo + 1) {
      // First sight, a reset or a jump: re-anchor and wait for a whole lap.
      this.lapNo = laps;
      this.lapStartKnown = false;
      this.lapPitted = inPit;
      this.pending = null;
    } else if (laps === this.lapNo) {
      if (inPit) this.lapPitted = true;
    } else {
      // ---- THE LINE --------------------------------------------------------
      const clean = this.lapStartKnown && !this.lapPitted && !inPit;
      this.lapNo = laps;
      this.lapStartKnown = true;
      this.lapPitted = inPit;
      this.pending = null;
      if (clean && this.settings.mode !== 'off' && laps >= MIN_LAPS_COMPLETED && this.due(laps)) {
        this.pending = { lap: laps, readyAt: nowMs + SETTLE_MS, expiresAt: nowMs + MAX_WAIT_MS };
      }
    }

    const p = this.pending;
    if (!p) return null;
    if (nowMs > p.expiresAt || nowMs < p.readyAt - SETTLE_MS) {
      this.pending = null; // too late to be "at the line" (or the clock went back)
      return null;
    }
    if (nowMs < p.readyAt) return null;
    // Conditions are read when the call is built, not at the line: a yellow
    // that came out two seconds later still makes the target a bad idea.
    if (inPit || neutralised(frame) || frame.fuel?.pitThisLap === true) {
      this.pending = null;
      return null;
    }
    if (!channelFree) return null;

    this.pending = null; // one attempt per crossing, whatever comes of it
    return this.build(frame, me, p.lap);
  }

  /** Whether enough laps have passed since the last call. */
  private due(laps: number): boolean {
    return !known(this.lastCallLap) || laps < this.lastCallLap || laps - this.lastCallLap >= this.settings.everyLaps;
  }

  /**
   * This car's race pace: its own clean laps as this module watched them, or
   * — before two have been seen — the standings' average. Null when neither
   * can be vouched for.
   */
  public paceOf(row: StandingEntry | undefined): number | null {
    if (!row) return null;
    const times = this.carTimes.get(row.slotId)?.times;
    if (times && times.length >= MIN_PACE_LAPS) return cleanPace(times);
    return sheetPace(row);
  }

  /**
   * Keep each car's newly published lap time. A lap is new when `lastLapSec`
   * CHANGES — not when the lap count steps, which on some feeds happens a
   * moment before the time is published. Left out: the lap that was already
   * on the sheet when we first saw the car (nothing is known about it), lap 1,
   * and any lap on which the car was seen in the pit lane.
   */
  private noteLapTime(e: StandingEntry): void {
    const driver = e.driverName ?? '';
    let c = this.carTimes.get(e.slotId);
    if (!c) {
      this.carTimes.set(e.slotId, { last: e.lastLapSec, pitted: e.inPit === true, driver, times: [] });
      return;
    }
    if (c.driver !== driver) {
      c.driver = driver;
      c.times = [];
    }
    if (e.lastLapSec !== c.last) {
      c.last = e.lastLapSec;
      if (!c.pitted && lapTimeOk(e.lastLapSec) && known(e.lapsCompleted) && e.lapsCompleted > 1) {
        c.times.unshift(e.lastLapSec);
        if (c.times.length > PACE_WINDOW) c.times.length = PACE_WINDOW;
      }
      c.pitted = e.inPit === true;
    } else if (e.inPit) {
      c.pitted = true;
    }
  }

  /**
   * Note the moment each car completes a lap. Only a clean single step on a
   * live feed counts: a jump, or a crossing hidden by a feed gap, has no time.
   */
  private noteCrossings(frame: TelemetryFrame, nowMs: number): void {
    const live = this.prevFrameMs > 0 && nowMs >= this.prevFrameMs && nowMs - this.prevFrameMs <= LINE_MAX_FRAME_GAP_MS;
    this.prevFrameMs = nowMs;
    const rows = frame.standings;
    for (let i = 0; i < rows.length; i++) {
      const e = rows[i]!;
      this.noteLapTime(e);
      if (!known(e.lapsCompleted)) continue;
      const seen = this.carLaps.get(e.slotId);
      if (seen === e.lapsCompleted) continue;
      this.carLaps.set(e.slotId, e.lapsCompleted);
      if (seen !== undefined && live && e.lapsCompleted === seen + 1 && !e.inPit) {
        this.lineLap.set(e.slotId, e.lapsCompleted);
        this.lineAtMs.set(e.slotId, nowMs);
      } else {
        this.lineLap.delete(e.slotId);
        this.lineAtMs.delete(e.slotId);
      }
    }
  }

  /**
   * Seconds `target` is ahead of us on the road of the race — or null when the
   * sheet cannot say, or the two are a lap or more apart.
   */
  private gapTo(me: StandingEntry, target: StandingEntry, classed: boolean): { sec: number; source: string } | null {
    if (known(me.classLapsBehindExact) && known(target.classLapsBehindExact)) {
      if (me.classLapsBehindExact - target.classLapsBehindExact >= 1) return null;
    }
    if (classed && known(me.gapToClassLeaderSec) && known(target.gapToClassLeaderSec)) {
      return { sec: me.gapToClassLeaderSec - target.gapToClassLeaderSec, source: 'class' };
    }
    if (known(me.gapToLeaderSec) && known(target.gapToLeaderSec) && me.lapsBehind === target.lapsBehind) {
      return { sec: me.gapToLeaderSec - target.gapToLeaderSec, source: 'overall' };
    }
    // Timed at the line: both cars' crossings of the SAME lap. A target less
    // than a lap ahead has completed exactly the laps we have.
    const myLap = this.lineLap.get(me.slotId);
    const theirLap = this.lineLap.get(target.slotId);
    const myAt = this.lineAtMs.get(me.slotId);
    const theirAt = this.lineAtMs.get(target.slotId);
    if (
      myLap !== undefined && theirLap !== undefined && myAt !== undefined && theirAt !== undefined &&
      myLap === theirLap && myLap === me.lapsCompleted && target.lapsCompleted === myLap
    ) {
      return { sec: (myAt - theirAt) / 1000, source: 'line' };
    }
    return null;
  }

  /** Build the call for this crossing, or null (silence). */
  private build(frame: TelemetryFrame, me: StandingEntry, lap: number): CatchPaceCall | null {
    const classed = !!me.carClass;
    const myPos = racePos(me, classed);
    if (!known(myPos) || myPos <= 1) return null; // leading: nobody to catch
    const myPace = this.paceOf(me);
    if (myPace === null) return null;
    const left = lapsLeft(frame, myPace, this.paceOf(frame.standings.find((e) => e.position === 1)));
    if (left !== null && left < MIN_LAPS_LEFT) return null;

    const mates = classed ? frame.standings.filter((e) => e.carClass === me.carClass) : frame.standings;
    const ahead = mates.find((e) => racePos(e, classed) === myPos - 1);
    const leader = mates.find((e) => racePos(e, classed) === 1);
    const multi = multiclass(frame, me);

    // Who speaks this lap: the car ahead, or — with the leader switched on —
    // whichever of the two has waited longest (the car ahead on a tie).
    const order: Array<{ target: CatchPaceTarget; row: StandingEntry | undefined }> = [{ target: 'ahead', row: ahead }];
    if (this.settings.mode === 'both' && leader && leader !== ahead) {
      const aheadLast = known(this.lastAheadLap) ? this.lastAheadLap : -Infinity;
      const leaderLast = known(this.lastLeaderLap) ? this.lastLeaderLap : -Infinity;
      if (leaderLast < aheadLast) order.unshift({ target: 'leader', row: leader });
      else order.push({ target: 'leader', row: leader });
    }

    for (const { target, row } of order) {
      if (!row || row.slotId === me.slotId) continue;
      const call = this.read(me, row, target, myPace, left, classed, multi, lap);
      if (call) return call;
    }
    return null;
  }

  /** One target's call, or null when there is nothing honest to say about it. */
  private read(
    me: StandingEntry,
    row: StandingEntry,
    target: CatchPaceTarget,
    myPace: number,
    left: number | null,
    classed: boolean,
    multi: boolean,
    lap: number,
  ): CatchPaceCall | null {
    if (row.inPit || row.retired === true) return null;
    const gap = this.gapTo(me, row, classed);
    if (!gap) return null;
    // To the tenth the driver sets the window in (and the sheet shows): a
    // differenced 1.1999… is the 1.2 on the screen.
    const g = r1(gap.sec);
    if (!(g >= this.settings.minGapSec && g <= this.settings.maxGapSec)) return null;
    const theirPace = this.paceOf(row);
    if (theirPace === null) return null;

    /** Seconds a lap we are quicker than the target (negative = slower). */
    const edge = theirPace - myPace;
    const pos = racePos(row, classed);
    const isLeader = pos === 1;
    const facts: Record<string, string | number | boolean> = {
      target,
      isLeader,
      targetPosition: pos,
      name: row.driverName,
      gapSec: g,
      gapSource: gap.source,
      edgeSec: r2(edge),
      myPaceSec: r2(myPace),
      style: this.settings.style,
      multiclass: multi,
    };
    if (left !== null) facts.lapsLeft = left;

    let form: CatchPaceForm;
    if (left === null) {
      form = 'pace';
    } else {
      const need = g / left - edge; // extra seconds a lap to be there by the flag
      if (need <= 0) {
        // Already quick enough — but only say "you catch them" on an edge a
        // lap average can actually resolve.
        if (edge >= MIN_CLOSING_SEC) {
          form = 'closing';
          facts.catchLaps = Math.max(1, Math.round(g / edge));
        } else {
          form = 'pace';
        }
      } else if (need > maxGainSec(myPace)) {
        return null; // out of reach on pace: silence, not a fantasy lap time
      } else {
        form = 'need';
        facts.needSec = r2(need);
        facts.lapSec = r1(myPace - need);
      }
    }
    facts.form = form;

    const who = isLeader ? 'class leader' : `P${pos}`;
    const what =
      form === 'need'
        ? `need ${String(facts.lapSec)} (${String(facts.needSec)}/lap quicker, ${left} laps left)`
        : form === 'closing'
          ? `catching in ~${String(facts.catchLaps)} laps`
          : `pace edge ${edge.toFixed(2)}/lap`;
    return { target, lap, detail: `catch pace — ${who} ${g.toFixed(1)} s ahead, ${what}`, facts };
  }
}

/* -------------------------------------------------------------------------- */
/*  Words                                                                       */
/* -------------------------------------------------------------------------- */

function pick(variant: number, bank: readonly string[]): string {
  return bank[Math.abs(variant) % bank.length]!;
}

/**
 * A per-lap margin as the radio says it: "a tenth", "three tenths", "half a
 * second", "a second", "1.3 seconds". Under half a tenth is "a few hundredths".
 */
export function speakablePerLap(sec: number): string {
  const s = Math.abs(sec);
  if (s < 0.05) return 'a few hundredths';
  const t = Math.round(s * 10);
  if (t === 1) return 'a tenth';
  if (t === 5) return 'half a second';
  if (t < 10) return `${TENTHS[t]} tenths`;
  if (t === 10) return 'a second';
  return `${(t / 10).toFixed(1)} seconds`;
}

const TENTHS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** The gap for speech: a decimal while it is tight, whole seconds beyond 20. */
function speakableCatchGap(sec: number): string {
  return sec < 20 ? sec.toFixed(1) : String(Math.round(sec));
}

/** A lap time as bare digits — the fallback when no speech formatter is passed. */
function plainLapTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m > 0 ? `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}` : s.toFixed(1);
}

/**
 * The spoken line for a catch-pace cue, or null when its facts are incomplete.
 * Every line is ≤ 14 spoken words (scripts/test-radio-gate.js sweeps it).
 *
 * @param lapTime - The radio's lap-time formatter (`speakableLapTime`), passed
 *   in by the phrase layer so every number on the radio is formatted in one
 *   place — and so this module does not import the command layer.
 */
export function catchPaceSentence(
  facts: Readonly<Record<string, string | number | boolean>>,
  variant: number,
  lapTime: (sec: number) => string = plainLapTime,
): string | null {
  const g = facts.gapSec;
  if (typeof g !== 'number' || !Number.isFinite(g) || g <= 0) return null;
  const pos = facts.targetPosition;
  const leader = facts.isLeader === true;
  if (!leader && (typeof pos !== 'number' || pos < 1)) return null;
  const Who = leader ? (facts.multiclass === true ? 'Class leader' : 'Leader') : `P${String(pos)}`;
  const who = leader ? Who.toLowerCase() : Who;
  const gap = speakableCatchGap(g);
  const info = facts.style === 'info';
  const v = variant;

  if (facts.form === 'need') {
    const need = facts.needSec;
    const lap = facts.lapSec;
    if (typeof need !== 'number' || typeof lap !== 'number' || !(lap > 0)) return null;
    const time = lapTime(lap);
    const gain = speakablePerLap(need);
    if (info) {
      return pick(v, [
        `${Who} ${gap} ahead. Pace needed ${time}, ${gain} quicker.`,
        `${gap} to ${who}. Need ${time}, ${gain} a lap.`,
      ]);
    }
    return pick(v, [
      `${Who}, ${gap} ahead. You need ${time}, ${gain} a lap quicker.`,
      `${gap} to ${who}. ${time} gets you there — ${gain} a lap.`,
      `Gap to ${who}, ${gap}. Target ${time}, ${gain} a lap quicker.`,
    ]);
  }

  if (facts.form === 'closing') {
    const n = facts.catchLaps;
    const edge = facts.edgeSec;
    if (typeof n !== 'number' || n < 1) return null;
    const laps = n === 1 ? 'a lap' : `${n} laps`;
    if (info) {
      const rate = typeof edge === 'number' ? `Closing ${speakablePerLap(edge)} a lap, ` : 'Closing, ';
      return pick(v, [`${Who} ${gap} ahead. ${rate}about ${laps}.`, `${gap} to ${who}. ${rate}about ${laps}.`]);
    }
    return pick(v, [
      `${Who}, ${gap} ahead. You catch them in about ${laps} at this pace.`,
      `${gap} to ${who} and closing. With them in about ${laps}.`,
      `Gap to ${who}, ${gap}. Keep this pace — about ${laps} to catch.`,
    ]);
  }

  if (facts.form === 'pace') {
    const edge = facts.edgeSec;
    if (typeof edge !== 'number' || !Number.isFinite(edge)) return null;
    if (Math.abs(edge) < MIN_CLOSING_SEC) {
      return pick(v, [`${Who}, ${gap} ahead, matching your pace.`, `${gap} to ${who}. Same pace as you.`]);
    }
    const d = speakablePerLap(edge);
    return edge > 0
      ? pick(v, [`${Who}, ${gap} ahead. You're ${d} a lap quicker.`, `${gap} to ${who}. You have ${d} a lap on them.`])
      : pick(v, [`${Who}, ${gap} ahead, ${d} a lap quicker than you.`, `${gap} to ${who}. They have ${d} a lap on you.`]);
  }
  return null;
}
