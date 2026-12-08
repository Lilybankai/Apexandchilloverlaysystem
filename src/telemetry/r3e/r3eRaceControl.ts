/**
 * @file src/telemetry/r3e/r3eRaceControl.ts
 * @module telemetry/r3e/r3eRaceControl
 *
 * Builds the frame's {@link R3eRaceControl} block (`frame.r3e.raceControl`):
 * the RaceRoom facts the race engineer needs that no generic block carries —
 * the player's own flags, each pending penalty with its reason, incident
 * points and cut warnings, the finish status, and the LAST LAP worked out from
 * the clock and the leader's pace. Kept out of `r3eProvider.ts` (like
 * `iracing/irRaceControl.ts`) so the provider only calls it; the calls are
 * `r3eEngineerCalls.ts`, the answers `r3eEngineerAnswers.ts`.
 *
 * ## What the 2026-12-08 ranked race capture showed (cap1, 22 cars, Imola, 15 min)
 * - **`flags.white` is NOT the last lap.** It pulsed for 1–2 s mid-race (9 and
 *   5 minutes to go), each time with `flags.yellow` — a slow car ahead. It is
 *   never read here; {@link R3eRaceControl.finalLap} comes from the clock.
 * - **The last lap.** Time format: the race ends when the leader crosses the
 *   line after the clock reaches 0 (clock 0.00, leader across 8 s later). So
 *   our last lap is the one during which the LEADER takes the flag: the
 *   player crossed the line with 46.7 s on the clock, the leader 60 s up the
 *   road — the leader finishes before the player is round again, so that lap
 *   was the last. Measured here as "the leader's projected finish comes before
 *   our next arrival at the line" (see {@link finalLapNow}).
 * - **Penalties.** A drive-through appeared ON the green frame: `penalties.
 *   drive_through` -1 → 0, `num_penalties` 1, the driver record's
 *   `penaltyType` 0 / `penaltyReason` 3 (FalseStart) — a jumped start. It was
 *   served on lap 3 (`control_type` 1 while the game drove the lane), and the
 *   count dropped at the lane exit. Two slow-downs for cutting (type 4,
 *   reason 1): `penalties.slow_down` = seconds to give back, 1.0 counting down
 *   to 0 in bursts while the driver lifted, then -1 (served) ~46 s later.
 *   The driver record's type/reason are the LATEST penalty and go back to -1
 *   when that one is served even with another pending, so a reason is read
 *   once, as its penalty appears, and kept.
 * - **Incidents.** `incident_points` -1 in practice, 0 at the start of the
 *   race, +4 three seconds after the green (and twice more, contact), +1 on
 *   every cut together with `cut_track_warnings` +1 in the same frame;
 *   `max_incident_points` 30. `flags.black_and_white` = 4 (cutting) for
 *   ~0.5 s per cut.
 * - **The flag.** `flags.checkered` 1 from ~16 s after the leader finished
 *   until we crossed; then `finish_status` 1 and every flag -1.
 * - **Yellows.** `closest_yellow_distance_into_track` is SIGNED metres from us
 *   to the nearest incident (+ ahead, − behind, FLT_MAX when none); it counted
 *   206 → 29 → −30 as we drove past one, and `flags.yellow` was 1 from ~350 m
 *   before it to ~30 m after.
 * - `pit_window_status` read 2 (open) all race with start/end -1: no window
 *   was set, so nothing here calls one.
 */

import { UNKNOWN_VALUE } from '../types';
import type { R3ePendingPenalty, R3ePenaltyKind, R3eRaceControl, SessionPhase, StandingEntry } from '../types';
import { r3eDrvNum, r3eHeader, r3eNum } from './r3eMem';

type R3eFinish = R3eRaceControl['finishStatus'];

/** `r3e_session_length_format`. */
const LENGTH = { time: 0, laps: 1, timeAndLap: 2 } as const;

/** `r3e_finish_status` → name. */
const FINISH: Record<number, R3eFinish> = { 0: 'none', 1: 'finished', 2: 'dnf', 3: 'dnq', 4: 'dns', 5: 'dq' };

/** `flags.black_and_white` → warning. */
const WARNINGS: Record<number, R3eRaceControl['warning']> = { 1: 'blueFlag', 2: 'blueFlagFinal', 3: 'wrongWay', 4: 'cut' };

/** The penalty slots, in the struct's order, with their `penaltyType` number. */
const SLOTS: ReadonlyArray<{ kind: R3ePenaltyKind; key: 'penalties.drive_through' | 'penalties.stop_and_go' | 'penalties.pit_stop' | 'penalties.time_deduction' | 'penalties.slow_down'; type: number }> = [
  { kind: 'driveThrough', key: 'penalties.drive_through', type: 0 },
  { kind: 'stopAndGo', key: 'penalties.stop_and_go', type: 1 },
  { kind: 'pitStop', key: 'penalties.pit_stop', type: 2 },
  { kind: 'timeDeduction', key: 'penalties.time_deduction', type: 3 },
  { kind: 'slowDown', key: 'penalties.slow_down', type: 4 },
];

/** `penaltyReason` per `penaltyType` (r3e.h v3.6), as keys the phrasebook words. */
const REASONS: Record<number, Record<number, string>> = {
  0: {
    1: 'cutTrack',
    2: 'pitSpeeding',
    3: 'falseStart',
    4: 'ignoredBlue',
    5: 'drivingTooSlow',
    6: 'passedBeforeGreen',
    7: 'passedBeforeFinish',
    8: 'passedBeforePitEntrance',
    9: 'ignoredSlowDown',
  },
  1: { 1: 'cutTrack', 2: 'cutTrack', 3: 'yellowOvertake', 4: 'virtualEnergy' },
  2: { 1: 'ignoredPitWindow' },
  3: { 1: 'lateMandatoryStop', 2: 'shortPitStop' },
  4: { 1: 'cutTrack', 2: 'cutTrack' },
  5: {
    0: 'falseStart',
    1: 'pitSpeeding',
    2: 'wrongWay',
    3: 'pitUnderRed',
    4: 'pitUnderRed',
    5: 'failedDriverChange',
    6: 'threeDriveThroughs',
    7: 'lappedField',
    8: 'ignoredDriveThrough',
    9: 'ignoredStopAndGo',
    10: 'ignoredPitStop',
    11: 'ignoredTimePenalty',
    12: 'excessiveCutting',
    13: 'ignoredBlue',
  },
};

/** A projected finish closer than this to our arrival at the line is not trusted, s. */
export const FINAL_LAP_MARGIN_SEC = 1.5;

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const round1 = (v: number): number => Math.round(v * 10) / 10;

/** A car's representative lap, s: recent average, then last, then best; else the fallback. */
function paceOf(s: StandingEntry | undefined, fallback: number): number {
  if (!s) return fallback;
  if (fin(s.avg5Sec as number) && (s.avg5Sec as number) > 0) return s.avg5Sec as number;
  if (fin(s.lastLapSec) && s.lastLapSec > 0) return s.lastLapSec;
  if (fin(s.bestLapSec) && s.bestLapSec > 0) return s.bestLapSec;
  return fallback;
}

/** Seconds until `s` next reaches the line at `pace`, or NaN without a lap fraction. */
function toLine(s: StandingEntry | undefined, pace: number): number {
  const f = s?.lapFraction;
  if (!s || typeof f !== 'number' || !fin(f) || f < 0 || f > 1) return NaN;
  return (1 - f) * pace;
}

/** What {@link finalLapNow} needs about the session. */
export interface FinalLapInput {
  /** 0 time, 1 laps, 2 time + one lap. */
  lengthFormat: number;
  /** The race's lap limit (lap races), else 0. */
  totalLaps: number;
  /** `session_time_remaining`, s (≤ 0 = the clock has run out). */
  timeRemainingSec: number;
  /** In a time + lap race: whether the leader has crossed the line since the clock ran out. */
  leaderCrossedSinceExpiry: boolean;
  /** Standings in place order (the leader first). */
  standings: readonly StandingEntry[];
  /** Lap time to assume for a car with no lap yet, s. */
  refLapSec: number;
}

/**
 * Whether the player's CURRENT lap is the race's last: the leader takes the
 * flag before we next reach the line. The leader's flag lap is the lap in
 * progress when the clock reaches 0 (timed), or lap `totalLaps` (lap races);
 * its time from now is the leader's time to the line plus the whole laps
 * still to run after it. For the leader himself the answer is just "no laps
 * after this one". A projection within {@link FINAL_LAP_MARGIN_SEC} of our
 * own arrival is left undecided (false) — the chequered call follows anyway.
 */
export function finalLapNow(i: FinalLapInput): boolean {
  const leader = i.standings[0];
  const me = i.standings.find((s) => s.isPlayer);
  if (!leader || !me) return false;
  const leaderPace = paceOf(leader, i.refLapSec);
  const myPace = paceOf(me, leaderPace);
  const leaderTtl = toLine(leader, leaderPace);
  if (!fin(leaderTtl) || !(leaderPace > 0)) return false;

  let after: number; // whole laps the leader runs after the one he is on
  if (i.lengthFormat === LENGTH.laps) {
    if (!(i.totalLaps > 0)) return false;
    after = Math.max(0, i.totalLaps - (Math.max(0, leader.lapsCompleted) + 1));
  } else if (i.lengthFormat === LENGTH.time || i.lengthFormat === LENGTH.timeAndLap) {
    if (!fin(i.timeRemainingSec)) return false;
    const rem = i.timeRemainingSec;
    after = rem <= 0 ? 0 : Math.ceil(Math.max(0, rem - leaderTtl) / leaderPace);
    if (i.lengthFormat === LENGTH.timeAndLap) after += rem <= 0 && i.leaderCrossedSinceExpiry ? 0 : 1;
  } else {
    return false;
  }
  if (me === leader) return after === 0;
  const leaderDone = leaderTtl + after * leaderPace;
  const myTtl = toLine(me, myPace);
  if (!fin(myTtl)) return false;
  return leaderDone < myTtl - FINAL_LAP_MARGIN_SEC;
}

/** What the provider hands the reader each poll, beyond the struct. */
export interface R3eRaceControlInput {
  isRace: boolean;
  phase: SessionPhase;
  /** `session_length_format`. */
  lengthFormat: number;
  /** Lap races: the limit; else 0. */
  totalLaps: number;
  /** Fallback lap time, s. */
  refLapSec: number;
  /** The frame's standings, place order. */
  standings: readonly StandingEntry[];
  /** `vehicle_info.slot_id` — our record in the driver array. */
  playerSlot: number;
}

/** Stateful (the latched reasons and the last lap); one per provider, reset per session. */
export class R3eRaceControlReader {
  private reasons = new Map<R3ePenaltyKind, string>();
  private finalLap = false;
  private finalLapAt: number = UNKNOWN_VALUE;
  private expiryLeaderLaps = -1;
  private dqReason: string | undefined;

  public reset(): void {
    this.reasons.clear();
    this.finalLap = false;
    this.finalLapAt = UNKNOWN_VALUE;
    this.expiryLeaderLaps = -1;
    this.dqReason = undefined;
  }

  public read(buf: Buffer, input: R3eRaceControlInput): R3eRaceControl {
    const flag = (k: 'flags.yellow' | 'flags.yellowCausedIt' | 'flags.blue' | 'flags.black' | 'flags.checkered'): boolean =>
      r3eNum(buf, k) === 1;

    /* --- penalties: one entry per pending type, its reason read as it appears */
    const pending: R3ePendingPenalty[] = [];
    let record: number | null = null; // our driver record, looked up only when needed
    const seen = new Set<R3ePenaltyKind>();
    for (const s of SLOTS) {
      const v = r3eNum(buf, s.key);
      if (!(fin(v) && v >= 0)) continue;
      seen.add(s.kind);
      if (!this.reasons.has(s.kind)) {
        if (record === null) record = this.recordOf(buf, input.playerSlot);
        const reason = record >= 0 ? this.reasonAt(buf, record, s.type) : undefined;
        if (reason) this.reasons.set(s.kind, reason);
      }
      const reason = this.reasons.get(s.kind);
      pending.push({ kind: s.kind, value: round1(v), ...(reason ? { reason } : {}) });
    }
    for (const k of [...this.reasons.keys()]) if (!seen.has(k)) this.reasons.delete(k);

    /* --- the finish --------------------------------------------------------- */
    const fsRaw = r3eNum(buf, 'finish_status');
    const finishStatus: R3eFinish = FINISH[fsRaw] ?? 'unknown';
    if (finishStatus === 'dq' && this.dqReason === undefined) {
      if (record === null) record = this.recordOf(buf, input.playerSlot);
      this.dqReason = (record >= 0 ? this.reasonAt(buf, record, 5) : undefined) ?? '';
    }

    /* --- the last lap -------------------------------------------------------- */
    const rem = r3eNum(buf, 'session_time_remaining');
    const leaderLaps = input.standings[0]?.lapsCompleted ?? 0;
    const clockOut = fin(rem) && rem <= 0 && input.phase === 'green';
    if (!clockOut) this.expiryLeaderLaps = -1;
    else if (this.expiryLeaderLaps < 0) this.expiryLeaderLaps = leaderLaps;
    const me = input.standings.find((s) => s.isPlayer);
    if (!input.isRace || finishStatus !== 'none') {
      this.finalLap = false;
    } else if (!this.finalLap) {
      const now =
        // The leader has finished and we have not: whatever lap we are on ends at the flag.
        input.phase === 'checkered' ||
        (input.phase === 'green' &&
          finalLapNow({
            lengthFormat: input.lengthFormat,
            totalLaps: input.totalLaps,
            timeRemainingSec: rem,
            leaderCrossedSinceExpiry: this.expiryLeaderLaps >= 0 && leaderLaps > this.expiryLeaderLaps,
            standings: input.standings,
            refLapSec: input.refLapSec,
          }));
      if (now) {
        this.finalLap = true;
        const f = me?.lapFraction;
        this.finalLapAt = typeof f === 'number' && fin(f) && f >= 0 && f <= 1 ? Math.round(f * 1000) / 1000 : UNKNOWN_VALUE;
      }
    }

    /* --- the rest: plain reads ---------------------------------------------- */
    const closest = r3eNum(buf, 'flags.closest_yellow_distance_into_track');
    const gained = r3eNum(buf, 'flags.yellowPositionsGained');
    const numPen = r3eNum(buf, 'num_penalties');
    const engine = r3eNum(buf, 'car_damage.engine');
    const trans = r3eNum(buf, 'car_damage.transmission');
    const aero = r3eNum(buf, 'car_damage.aerodynamics');
    const susp = r3eNum(buf, 'car_damage.suspension');
    const health = (v: number): number => (fin(v) && v >= 0 ? Math.round(Math.min(1, v) * 1000) / 1000 : 1);
    const hasDamage = [engine, trans, aero, susp].some((v) => fin(v) && v >= 0);
    const aid = (v: number): number => (v === 5 ? 1 : fin(v) && v >= 0 ? v : -1);
    const lights = r3eNum(buf, 'start_lights');
    const intOr = (v: number, d: number): number => (fin(v) ? v : d);

    return {
      yellow: flag('flags.yellow'),
      yellowCausedIt: flag('flags.yellowCausedIt'),
      yellowPositionsGained: fin(gained) && gained > 0 ? gained : 0,
      // FLT_MAX (3.4e38) = no yellow anywhere.
      closestYellowM: fin(closest) && Math.abs(closest) < 1e6 ? Math.round(closest) : UNKNOWN_VALUE,
      blue: flag('flags.blue'),
      black: flag('flags.black'),
      checkered: flag('flags.checkered'),
      warning: WARNINGS[r3eNum(buf, 'flags.black_and_white')] ?? 'none',
      pending,
      numPenalties: fin(numPen) && numPen >= 0 ? numPen : pending.length,
      incidentPoints: intOr(r3eNum(buf, 'incident_points'), -1),
      maxIncidentPoints: intOr(r3eNum(buf, 'max_incident_points'), -1),
      cutWarnings: intOr(r3eNum(buf, 'cut_track_warnings'), -1),
      finishStatus,
      ...(finishStatus === 'dq' && this.dqReason ? { dqReason: this.dqReason } : {}),
      finalLap: this.finalLap,
      finalLapAtFraction: this.finalLap ? this.finalLapAt : UNKNOWN_VALUE,
      startLights: intOr(lights, -1),
      inPitlane: r3eNum(buf, 'in_pitlane') === 1,
      gameDriving: r3eNum(buf, 'control_type') === 1,
      fuelUse: intOr(r3eNum(buf, 'fuel_use_active'), -1),
      tyreWear: intOr(r3eNum(buf, 'tire_wear_active'), -1),
      ...(hasDamage ? { damage: { engine: health(engine), transmission: health(trans), aero: health(aero), suspension: health(susp) } } : {}),
      tc: aid(r3eNum(buf, 'aid_settings.tc')),
      abs: aid(r3eNum(buf, 'aid_settings.abs')),
    };
  }

  /** Byte offset of our record in the driver array, or -1. */
  private recordOf(buf: Buffer, slot: number): number {
    const h = r3eHeader(buf);
    if (!h) return -1;
    const n = Math.max(0, Math.min(128, Math.floor(r3eNum(buf, 'num_cars'))));
    for (let i = 0; i < n; i++) {
      const at = h.driversOffset + i * h.driverSize;
      if (at + h.driverSize > buf.length) break;
      if (r3eDrvNum(buf, at, 'driver_info.slot_id') === slot) return at;
    }
    return -1;
  }

  /** The record's reason key when its `penaltyType` is `type`. */
  private reasonAt(buf: Buffer, at: number, type: number): string | undefined {
    if (r3eDrvNum(buf, at, 'penaltyType') !== type) return undefined;
    return REASONS[type]?.[r3eDrvNum(buf, at, 'penaltyReason')];
  }
}
