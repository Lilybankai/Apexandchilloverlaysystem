/**
 * @file src/telemetry/r3e/r3eLaps.ts
 * @module telemetry/r3e/r3eLaps
 *
 * Lap log, lap traces and pace deltas for **RaceRoom** — the producer behind
 * Review / Compare, the board uploads and the pacedelta widget on the third
 * sim (docs/r3e-plan.md §B2). The template is iRacing's
 * (`iracing/irLapTrace.ts` + `IRacingProvider.recordLap`): the shared
 * {@link LapRecorder}, {@link LapTraceRecorder} and
 * {@link LocalPaceDeltaTracker}, fed with what `$R3E` says.
 *
 * ## What RaceRoom makes easy
 * - Lap fraction and the 400 Hz physics clock (`game_simulation_time`) come out
 *   of the SAME shared-memory block, so the trace's `d` and `t` are coherent
 *   as read (no RoadPosition observer, as for iRacing).
 * - Every car has a real world position, so the driven line (`trace.x/z`, v2
 *   traces) is the car's own position in the map's frame — the frame
 *   `r3eMapRadar.ts` verified against RaceRoom's own layout outline. Nothing is
 *   fitted, nothing is dead-reckoned.
 * - Sector times are the sim's, CUMULATIVE from the lap start
 *   (`[S1, S1+S2, lap]`); {@link LapRecorder} turns the two boundary times into
 *   the three splits it stores, which is LMU's convention exactly.
 * - The cut verdict is immediate: `current_lap_valid` drops to 0 the moment a
 *   lap is invalidated, and an invalid lap completes with
 *   `lap_time_previous_self` = −1. Either makes the lap `limits` (dirty).
 *
 * ## What it has to guard against
 * A lap is only credited when the completed-lap counter steps by ONE and the
 * car was seen crossing the line (lap fraction wrapping forward, at a distance
 * the car could have covered) within {@link STEP_WRAP_WINDOW_S} of it. A step
 * with no crossing — a return to the pits, a reset onto the track, a counter
 * that ticks in the pit lane (the iRacing phantom-lap trap) — is passed to the
 * recorder as a jump of two, which it treats as "missed a boundary": the lap in
 * progress is dropped and the next one is marked `partial`. A teleport with no
 * step does the same. Neither can ever produce a short "lap" or a fragment
 * adopted as a best.
 *
 * An invalid lap has no time from the sim. It is still recorded (dirty, as LMU
 * records a cut lap) with the time measured on the physics clock between the
 * two interpolated line crossings — the same arithmetic the trace and the
 * delta engine use, to a few milliseconds.
 *
 * RaceRoom has no weather: every lap is stamped `condition: 'dry'`.
 *
 * `persist: false` (tests, capture replays) writes nothing: no lap file, no
 * trace file, no all-time-best reference.
 *
 * ## Coaching (Ghost HUD, training widgets, the live practice coach)
 * The same three hooks the LMU provider has, on the same engines:
 *   - a {@link GhostSelector} chases the fastest clean local lap (or a board
 *     lap set with {@link R3eLaps.setGhostReference}) for `r3e | r3e-<layoutId>
 *     | class | dry`, keyed exactly as every lap record here is written, and
 *     numbered by the layout's corner catalogue (`r3e-<layoutId>-<len>`, the
 *     map key) when one ships — the reference's own corners otherwise. Nothing
 *     is chosen and no lap is read while nothing shows the ghost;
 *   - the ghost rides the delta engine's own clock (`lapClock`), so a mid-lap
 *     join places no ghost, and a {@link CornerTracker} scores the live lap
 *     corner by corner against it;
 *   - each lap is handed AT THE LINE, with its trace, to the live coach's
 *     listener ({@link R3eLaps.setLapCompleteListener}) — the recorder holds
 *     the record ~40 s like every sim's.
 */

import { normalizeClassFor } from '../carClass';
import { CornerTracker } from '../cornerTracker';
import { ghostGap, setPublishedGhost } from '../ghostLap';
import type { GhostReference } from '../ghostReference';
import { GhostSelector } from '../ghostSelector';
import { LapRecorder, appendLap, type LapRecord } from '../lapLog';
import { LapTraceRecorder, writeTrace, type CompletedTrace, type TraceFile } from '../lapTrace';
import type { LapAtLine } from '../lmuRestProvider';
import { LocalPaceDeltaTracker, refKeyOf } from '../paceDelta';
import { UNKNOWN_VALUE, type GhostState, type PaceDeltas, type SessionType } from '../types';
import type { R3eLapsInput, R3eLapsModule, R3eLapsOutput, R3ePlayerView, R3eSessionView } from './contract';
import { r3eMapKey } from './r3eMapRadar';

export interface R3eLapsOptions {
  /** Write laps/traces to disk (false when replaying a capture in tests). */
  persist?: boolean;
  /**
   * Where completed laps go. Defaults to {@link appendLap} when persisting,
   * else nowhere. A test passes a collector.
   */
  lapSink?: ((rec: LapRecord) => void) | null;
  /** Where each lap's trace goes. Defaults to {@link writeTrace} when persisting. */
  traceSink?: ((file: TraceFile) => void) | null;
  /**
   * The Ghost HUD selector. Defaults to one publishing to `/ghost.json`
   * (`setPublishedGhost`) over the real lap store; a test hands in one over a
   * temp directory.
   */
  ghost?: GhostSelector;
}

/** How far apart (sim seconds) the counter step and the line crossing may land and still be one lap. */
export const STEP_WRAP_WINDOW_S = 2;
/**
 * How long (wall ms) a genuine step waits for the sim's lap time when the lap
 * was never seen invalid. Measured live it lands on the step frame; this only
 * covers a reader that saw the counter a frame before the time.
 */
const LAP_TIME_SETTLE_MS = 1500;
/** A record and its trace pair only within this many wall-clock ms … */
const PAIR_WINDOW_MS = 5000;
/** … and only when the two lap times agree this well. */
const PAIR_LAP_TOLERANCE_MS = 1000;
/** Pending traces older than this are never paired (the recorder holds a lap ~40 s). */
const PENDING_MAX_AGE_MS = 120_000;
/** A sentinel stint that makes the recorder hand back a held lap (see {@link R3eLaps.flushRecorder}). */
const FLUSH_TRACK = '\u0000r3e-flush';

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
/** An optional channel as a trace sample: the number, or 0. */
const num0 = (v: number | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** RaceRoom's session names → the app's {@link SessionType}. */
export function r3eSessionType(t: string): SessionType {
  switch (t) {
    case 'practice':
      return 'practice';
    case 'qualify':
    case 'qualifying':
      return 'qualifying';
    case 'race':
      return 'race';
    case 'warmup':
      return 'warmup';
    default:
      return 'unknown';
  }
}

/** The board/lap key for a RaceRoom layout: `r3e-<layoutId>` (docs/r3e-plan.md §0). */
export function r3eTrackKey(layoutId: number): string {
  return `r3e-${layoutId}`;
}

/** Display name a lap is filed under: `Venue - Layout`, or the venue alone. */
export function r3eTrackName(s: Pick<R3eSessionView, 'trackName' | 'layoutName'>): string {
  const venue = (s.trackName || '').trim();
  const layout = (s.layoutName || '').trim();
  if (!layout || layout === venue) return venue;
  return venue ? `${venue} - ${layout}` : layout;
}

/**
 * The sim's cumulative sector times → LapRecorder's two boundary inputs, or
 * nothing. All three must be present, strictly increasing and closing on the
 * lap time — anything else is a lap the sim did not fully time.
 */
export function r3eSectorBoundaries(
  cum: readonly number[],
  lapSec: number,
): { sector1Sec: number; sector2Sec: number } | Record<string, never> {
  const [c1, c2, c3] = cum as [number, number, number];
  if (![c1, c2, c3, lapSec].every(fin)) return {};
  if (!(c1 > 0 && c2 > c1 && c3 > c2 && lapSec > 0)) return {};
  if (Math.abs(c3 - lapSec) > 0.002) return {};
  return { sector1Sec: c1, sector2Sec: c2 };
}

/** A completed trace waiting for its lap record. */
interface PendingTrace {
  trace: CompletedTrace;
  wallMs: number;
}

/** A counter step waiting to be confirmed as a line crossing. */
interface PendingStep {
  simT: number;
  wallMs: number;
  /** Raw completed-lap count after the step. */
  laps: number;
}

export class R3eLaps implements R3eLapsModule {
  private readonly lapSink: ((rec: LapRecord) => void) | null;
  private readonly traceSink: ((file: TraceFile) => void) | null;
  private readonly persist: boolean;

  private readonly recorder = new LapRecorder();
  private trace = new LapTraceRecorder();
  private pace = new LocalPaceDeltaTracker();
  private pending: PendingTrace[] = [];

  private sessionKey = '';
  /** Previous frame's lap fraction / physics clock, NaN before the first. */
  private prevFrac = NaN;
  private prevSimT = NaN;
  /** Raw `completedLaps` at the previous frame; -1 before the first. */
  private prevLaps = -1;
  /** Added to the raw count fed to the recorder; see the module note. */
  private offset = 0;
  /** The count the recorder was last fed (raw + offset, held while a step is pending). */
  private fedLaps = -1;
  private step: PendingStep | null = null;
  /** Physics clock of the last forward line crossing, NaN when none observed. */
  private lastWrapSimT = NaN;
  /** Interpolated physics-clock instant of the last crossing, NaN when the lap did not start at one. */
  private lapStartT = NaN;
  /** Measured duration of the lap that ended at the last crossing, seconds, NaN when unknown. */
  private measuredLapSec = NaN;
  /** Times the sim invalidated a lap this stint — the recorder's/delta's cut counter. */
  private invalidations = 0;
  /** The lap in progress has been seen invalid. */
  private lapSeenInvalid = false;
  /** …and the lap that ended at the last line crossing had been. */
  private endedInvalid = false;
  private wasValid = true;

  /** The lap Ghost HUD chases (see the module note). */
  private readonly ghost: GhostSelector;
  /** The live lap scored corner by corner against {@link ghost}. */
  private readonly ghostCorners = new CornerTracker();
  /** Who hears each lap at the line, and the last lap they heard. */
  private lapListener: ((lap: LapAtLine) => void) | null = null;
  private lapAnnounced = '';

  public constructor(opts: R3eLapsOptions = {}) {
    this.persist = opts.persist !== false;
    this.lapSink = opts.lapSink !== undefined ? opts.lapSink : this.persist ? appendLap : null;
    this.traceSink = opts.traceSink !== undefined ? opts.traceSink : this.persist ? writeTrace : null;
    this.ghost = opts.ghost ?? new GhostSelector({ publish: setPublishedGhost });
  }

  /** Whether anything is showing Ghost HUD; see `GhostSelector.setWanted`. */
  public setGhostWanted(on: boolean): void {
    this.ghost.setWanted(on);
  }

  /** A board lap to chase instead of the local best (`null`: the local best). */
  public setGhostReference(ref: GhostReference | null): void {
    this.ghost.setReference(ref);
  }

  /** Hear each lap of the driven car at the line, with its trace; `null` stops it. */
  public setLapCompleteListener(fn: ((lap: LapAtLine) => void) | null): void {
    this.lapListener = typeof fn === 'function' ? fn : null;
  }

  public update(input: R3eLapsInput): R3eLapsOutput {
    try {
      return this.tick(input);
    } catch {
      return {};
    }
  }

  /** Disconnect / provider reset: emit any held lap, drop the lap in progress. */
  public reset(): void {
    this.flushRecorder(Date.now());
    this.resetSession();
    this.sessionKey = '';
  }

  /* ------------------------------------------------------------------------ */

  private resetSession(): void {
    this.trace.reset();
    this.ghostCorners.reset();
    this.pace = new LocalPaceDeltaTracker();
    this.prevFrac = NaN;
    this.prevSimT = NaN;
    this.prevLaps = -1;
    this.offset = 0;
    this.fedLaps = -1;
    this.step = null;
    this.lastWrapSimT = NaN;
    this.lapStartT = NaN;
    this.measuredLapSec = NaN;
    this.invalidations = 0;
    this.lapSeenInvalid = false;
    this.endedInvalid = false;
    this.wasValid = true;
  }

  /** Drop the lap in progress everywhere (teleport, rewind): traces, delta, lap clock. */
  private abandon(): void {
    this.trace.reset();
    this.pace.abandonLap();
    this.ghostCorners.reset();
    this.lapStartT = NaN;
    this.measuredLapSec = NaN;
    this.lastWrapSimT = NaN;
    this.step = null;
    this.endedInvalid = false;
  }

  /**
   * Hand back the lap the recorder is holding for its verdict (RaceRoom's is
   * already in, so waiting longer cannot change it) by showing it a stint of
   * its own — the recorder flushes on any stint change.
   */
  private flushRecorder(nowMs: number): void {
    const rec = this.recorder.update(
      {
        sim: 'r3e',
        track: FLUSH_TRACK,
        trackLengthM: 0,
        car: '',
        carClass: '',
        sessionType: 'unknown',
        lapsCompleted: -1,
        lastLapSec: UNKNOWN_VALUE,
        inPit: false,
        limitWarnings: UNKNOWN_VALUE,
        penalties: UNKNOWN_VALUE,
      },
      nowMs,
    );
    if (rec) this.emit(rec);
  }

  private tick(input: R3eLapsInput): R3eLapsOutput {
    const { session, player: p, nowMs } = input;
    if (session.sessionKey !== this.sessionKey) {
      // A new session: whatever the recorder holds belongs to the old one and
      // goes out now; the session-best and last references go too (the
      // all-time best is reloaded by key inside the delta engine).
      if (this.sessionKey) this.flushRecorder(nowMs);
      this.sessionKey = session.sessionKey;
      this.resetSession();
    }

    const L = session.layoutLength;
    const frac = p.lapFraction;
    const simT = p.simTime;
    const driving =
      !session.inMenus && !session.inReplay && L > 0 && session.layoutId >= 0 &&
      fin(frac) && frac >= 0 && frac <= 1 && fin(simT) && simT > 0;
    if (!driving) {
      if (fin(this.prevSimT)) this.abandon();
      this.prevFrac = NaN;
      this.prevSimT = NaN;
      return {};
    }

    const valid = p.currentLapValid !== false;

    /* --- line crossings, teleports, rewinds -------------------------------- */
    if (fin(this.prevSimT)) {
      const dt = simT - this.prevSimT;
      if (dt < 0) {
        // The physics clock went back: a restart the session key did not
        // catch. Nothing in progress is a lap any more.
        this.abandon();
        this.offset += 2;
      } else if (dt > 0 && fin(this.prevFrac)) {
        let dFrac = frac - this.prevFrac;
        if (dFrac > 0.5) dFrac -= 1;
        else if (dFrac < -0.5) dFrac += 1;
        const movedM = Math.abs(dFrac) * L;
        const couldM = Math.abs(fin(p.speedMs) ? p.speedMs : 0) * dt * 2 + 30;
        if (movedM > couldM) {
          // Teleport (return to pits, reset to track): the lap in progress is
          // not a lap, and the next one starts somewhere other than the line.
          this.abandon();
          this.offset += 2;
        } else if (this.prevFrac > 0.5 && frac < this.prevFrac - 0.5) {
          // A forward crossing of the line, interpolated as the trace and the
          // delta engine interpolate it.
          const before = 1 - this.prevFrac;
          const covered = before + frac;
          const k = covered > 0 ? before / covered : 0;
          const crossT = this.prevSimT + dt * k;
          this.measuredLapSec = fin(this.lapStartT) ? crossT - this.lapStartT : NaN;
          this.lapStartT = crossT;
          this.lastWrapSimT = simT;
          // The verdict on the lap that just ended travels with it to the
          // counter step (which may land a frame or two either side of this);
          // the lap starting now is judged afresh — so a race start, which
          // crosses the line with no step after a grid spent "invalid", does
          // not hand that to lap 1.
          this.endedInvalid = this.lapSeenInvalid;
          this.lapSeenInvalid = !valid;
        }
      }
    }

    /* --- validity: the sim's own verdict, counted ------------------------- */
    if (!valid && this.wasValid) {
      this.invalidations++;
      this.lapSeenInvalid = true;
    }
    this.wasValid = valid;

    /* --- the completed-lap counter, gated on a crossing ------------------- */
    const laps = fin(p.completedLaps) ? p.completedLaps : -1;
    if (laps >= 0 && this.prevLaps >= 0 && laps !== this.prevLaps) {
      if (laps === this.prevLaps + 1) {
        this.step = { simT, wallMs: nowMs, laps };
      } else {
        // Backwards (restart) or a jump: the recorder handles both from the
        // raw count; nothing pending survives it.
        this.step = null;
      }
    }
    if (laps >= 0) this.prevLaps = laps;

    let fed = this.fedLaps < 0 ? laps + this.offset : this.fedLaps;
    let lastLapSec: number = UNKNOWN_VALUE;
    let sectors: { sector1Sec?: number; sector2Sec?: number } = {};
    if (this.step) {
      const s = this.step;
      const crossed = fin(this.lastWrapSimT) && Math.abs(this.lastWrapSimT - s.simT) <= STEP_WRAP_WINDOW_S;
      const simLap = fin(p.lapTimePrevious) && p.lapTimePrevious > 0 ? p.lapTimePrevious : NaN;
      if (crossed && (fin(simLap) || this.endedInvalid || nowMs - s.wallMs > LAP_TIME_SETTLE_MS)) {
        // A real lap. Timed by the sim when valid; otherwise the measured
        // crossing-to-crossing time, and charged as a cut.
        if (fin(simLap)) {
          lastLapSec = simLap;
          sectors = r3eSectorBoundaries(p.sectorPreviousCum, simLap);
        } else {
          if (!this.endedInvalid) this.invalidations++;
          lastLapSec = fin(this.measuredLapSec) && this.measuredLapSec > 0 ? this.measuredLapSec : UNKNOWN_VALUE;
        }
        fed = s.laps + this.offset;
        this.step = null;
        this.endedInvalid = false;
        this.lastWrapSimT = NaN;
      } else if (!crossed && simT - s.simT > STEP_WRAP_WINDOW_S) {
        // The counter moved with no crossing: not a lap.
        this.offset += 1;
        fed = s.laps + this.offset;
        this.step = null;
      }
    } else if (laps >= 0) {
      fed = laps + this.offset;
    }
    if (laps >= 0) this.fedLaps = fed;

    /* --- lap log ----------------------------------------------------------- */
    if (laps >= 0) {
      const rec = this.recorder.update(
        {
          sim: 'r3e',
          track: r3eTrackName(session),
          ...(session.layoutName ? { trackConfig: session.layoutName } : {}),
          trackLengthM: L,
          trackKey: r3eTrackKey(session.layoutId),
          car: input.carName || '',
          carClass: normalizeClassFor('r3e', input.className) ?? '',
          sessionType: r3eSessionType(session.sessionType),
          lapsCompleted: fed,
          lastLapSec,
          inPit: p.inPitlane === true,
          limitWarnings: this.invalidations,
          penalties: fin(p.incidentPoints) && p.incidentPoints >= 0 ? p.incidentPoints : UNKNOWN_VALUE,
          wet: false,
          ...sectors,
          ...(fin(p.fuelLeft) && p.fuelLeft > 0 ? { fuelL: p.fuelLeft } : {}),
        },
        nowMs,
      );
      if (rec) this.emit(rec);
    }

    /* --- trace + pace deltas ---------------------------------------------- */
    const done = this.trace.update(frac, simT, {
      throttle: p.throttle,
      brake: p.brake,
      steer: p.steer,
      gear: p.gear,
      speedKph: fin(p.speedMs) ? Math.abs(p.speedMs) * 3.6 : 0,
      // The coaching channels (driving habits' turn-in and aid use, the
      // corner phases' fallback curvature); 0 when the provider has none.
      latG: num0(p.latG),
      lonG: num0(p.lonG),
      tc: num0(p.tc),
      abs: num0(p.abs),
      ...(fin(p.steerRangeDeg as number) && (p.steerRangeDeg as number) > 0 ? { steerRangeDeg: p.steerRangeDeg as number } : {}),
      ...(fin(p.x) && fin(p.z) && !(p.x === 0 && p.z === 0) ? { x: p.x, z: p.z } : {}),
    });
    if (done) {
      this.pending.push({ trace: done, wallMs: nowMs });
      this.pending = this.pending.filter((q) => nowMs - q.wallMs < PENDING_MAX_AGE_MS).slice(-4);
    }
    // The lap the recorder has just started holding, with its trace, to the
    // live coach — ~40 s before the lap log writes it.
    this.emitLapAtLine(nowMs);

    const refKey =
      this.persist && (input.carName || input.className)
        ? refKeyOf(r3eTrackKey(session.layoutId), L, input.carName || '', input.className || '')
        : '';
    const paceDeltas = this.pace.update(frac, simT, fin(p.lapTimeBest) && p.lapTimeBest > 0 ? p.lapTimeBest : -1, refKey, {
      cuts: this.invalidations,
      ...(fin(p.incidentPoints) && p.incidentPoints >= 0 ? { penalties: p.incidentPoints } : {}),
      inPit: p.inPitlane === true,
    });

    /* --- Ghost HUD --------------------------------------------------------- */
    // On the delta engine's own clock and road position, gated on a seen line
    // crossing (`lapClock` is null before one), as LMU's.
    const ghost = this.ghostAt(session, input.className, p, nowMs);

    this.prevFrac = frac;
    this.prevSimT = simT;
    const lapDelta = liveDelta(p, paceDeltas);
    return { paceDeltas, ...(lapDelta !== undefined ? { lapDelta } : {}), ...(ghost ? { ghost } : {}) };
  }

  /**
   * Keep the ghost on the combo being driven and place it on the live lap.
   * No I/O here: a changed combo starts an async load inside the selector,
   * and with the ghost not wanted `sync` returns at once.
   */
  private ghostAt(session: R3eSessionView, className: string, p: R3ePlayerView, nowMs: number): GhostState | undefined {
    const L = session.layoutLength;
    const carClass = normalizeClassFor('r3e', className);
    this.ghost.sync(
      carClass && L > 0
        ? {
            sim: 'r3e',
            trackKey: r3eTrackKey(session.layoutId),
            carClass,
            // RaceRoom publishes no weather: every lap is filed dry.
            condition: 'dry',
            trackLengthM: L,
            mapKey: r3eMapKey(session.layoutId, L),
          }
        : null,
      nowMs,
    );
    const at = this.pace.lapClock();
    const lap = this.ghost.lap;
    const ghost = at ? ghostGap(lap, at.t, at.d) : undefined;
    if (ghost && at && lap) {
      const corner = this.ghostCorners.update(
        lap,
        at.d,
        ghost.active ? ghost.gapSec : NaN,
        p.brake,
        fin(p.speedMs) ? Math.abs(p.speedMs) * 3.6 : 0,
      );
      if (corner) ghost.corner = corner;
    }
    if (!ghost) this.ghostCorners.reset();
    return ghost;
  }

  /**
   * Hand the listener the lap the recorder has just started holding, once its
   * trace is here too — paired as {@link attach} will pair them (the crossing's
   * wall clock, the lap times agreeing). Once per lap; a lap whose trace does
   * not turn up within a few seconds is never announced (the listener falls
   * back to the lap log). A listener that throws is the listener's problem.
   */
  private emitLapAtLine(nowMs: number): void {
    if (!this.lapListener) return;
    const rec = this.recorder.pending();
    if (!rec || !rec.id || rec.id === this.lapAnnounced) return;
    const atMs = Date.parse(rec.at);
    if (!fin(atMs)) return;
    let best: PendingTrace | null = null;
    let bestGap = PAIR_WINDOW_MS;
    for (const q of this.pending) {
      const gap = Math.abs(atMs - q.wallMs);
      if (gap < bestGap && !(rec.lapMs > 0 && Math.abs(q.trace.lapSec * 1000 - rec.lapMs) > PAIR_LAP_TOLERANCE_MS)) {
        bestGap = gap;
        best = q;
      }
    }
    if (!best) {
      if (nowMs - atMs > PAIR_WINDOW_MS) this.lapAnnounced = rec.id; // no trace is coming
      return;
    }
    this.lapAnnounced = rec.id;
    try {
      this.lapListener({ record: { ...rec, wet: false, condition: 'dry' }, trace: best.trace, wallMs: best.wallMs });
    } catch {
      /* a listener must never take a frame down */
    }
  }

  /** Stamp, pair with its trace, and hand a finished record to the sinks. */
  private emit(raw: LapRecord): void {
    // A stretch we never saw whole AND nobody timed is not a lap worth a record.
    if (raw.lapMs <= 0 && raw.dirty.includes('partial')) return;
    const rec: LapRecord = { ...raw, wet: false, condition: 'dry' };
    const file = this.attach(rec);
    try {
      if (this.lapSink) this.lapSink(rec);
      if (file && this.traceSink) this.traceSink(file);
    } catch {
      /* a lap that cannot be written must not take the frame down */
    }
    // After the trace is on disk, so a re-check this triggers can read it.
    this.ghost.noteLap(rec);
  }

  /**
   * The trace recorded for a record: same crossing (wall clock within
   * {@link PAIR_WINDOW_MS}) and the same lap time. The file's `lapMs` IS the
   * record's — the board refuses a trace whose `lap_ms` differs.
   */
  private attach(rec: LapRecord): TraceFile | null {
    const atMs = Date.parse(rec.at);
    if (!rec.id || !fin(atMs)) return null;
    let best = -1;
    let bestGap = PAIR_WINDOW_MS;
    for (let i = 0; i < this.pending.length; i++) {
      const gap = Math.abs(atMs - (this.pending[i] as PendingTrace).wallMs);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    }
    if (best < 0) return null;
    const q = this.pending[best] as PendingTrace;
    this.pending.splice(best, 1);
    if (!(rec.lapMs > 0) || Math.abs(q.trace.lapSec * 1000 - rec.lapMs) > PAIR_LAP_TOLERANCE_MS) return null;
    return {
      v: q.trace.x ? 2 : 1,
      lapId: rec.id,
      at: rec.at,
      sim: rec.sim,
      trackKey: rec.trackKey,
      track: rec.track,
      trackLengthM: rec.trackLengthM,
      car: rec.car,
      carClass: rec.carClass,
      lapMs: rec.lapMs,
      ...(rec.s1Ms ? { s1Ms: rec.s1Ms } : {}),
      ...(rec.s2Ms ? { s2Ms: rec.s2Ms } : {}),
      ...(rec.s3Ms ? { s3Ms: rec.s3Ms } : {}),
      trace: q.trace,
    };
  }

  /** Traces still waiting for a record — for tests and diagnostics. */
  public pendingTraceCount(): number {
    return this.pending.length;
  }
}

/**
 * The live delta: RaceRoom's own delta to the personal best when it has one
 * (−1000 = no best yet), else the delta engine's session-best delta.
 */
function liveDelta(p: R3ePlayerView, pd: PaceDeltas): number | undefined {
  const own = p.timeDeltaBestSelf;
  if (fin(own) && own > -999 && Math.abs(own) < 600) return own;
  if (fin(pd.tSession) && pd.tSession !== UNKNOWN_VALUE) return pd.tSession;
  return undefined;
}
