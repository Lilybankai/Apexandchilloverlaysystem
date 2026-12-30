/**
 * @file src/telemetry/plannerLink.ts
 * @module telemetry/plannerLink
 *
 * The pure half of the **stint plan link** (mobile/docs/PLANNER.md, "Stops are
 * recorded by the car itself"): which planned race this session feeds, and when
 * OUR car's stint ends. `electron/planner-link.js` owns the network,
 * the persisted queue and the driving-PC gate; everything here is frames in,
 * decisions out, so `scripts/test-plannerlink.js` can drive it offline.
 *
 * ## Our car, on every PC
 * The tracker follows our entry off the standings row (`isOwn`, or
 * `teammateDriving` while a teammate has it), not off the player block, so the
 * PC of a driver waiting for their stint sees the same pit entry the driving
 * PC does. That is what lets a driver swap split one stop across two machines:
 * the old driver's PC is still the driving PC when the car enters the lane
 * (`in`), the new driver's PC is the driving PC when it leaves (`out`), and
 * both computed the same lap from the same row. Which of them may actually
 * SEND is decided by the caller, at the moment of each edge.
 *
 * Fuel, wear and compound come off the player block whenever it describes our
 * car — locally while driving, relayed from the teammate while watching them
 * (`player.relayed`) — so the new driver's PC has a "before" to compare with.
 */

import type { SessionState, StandingEntry, TelemetryFrame } from './types';
import { UNKNOWN_VALUE } from './types';
import { trackKey } from './trackMap';

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

const num = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v !== UNKNOWN_VALUE;

const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Our entry's row: the car we are in, else our car with a teammate in it. */
export function ourRow(frame: TelemetryFrame | null | undefined): StandingEntry | undefined {
  const rows = frame && Array.isArray(frame.standings) ? frame.standings : [];
  return rows.find((r) => r && r.isOwn === true) ?? rows.find((r) => r && r.teammateDriving === true);
}

/* -------------------------------------------------------------------------- */
/*  Session identity                                                          */
/* -------------------------------------------------------------------------- */

/**
 * The session fingerprint the planner link is filed under:
 * `track|sessionType|serverName|sessionStart` (docs/TEAM-ENGINEER-PAGE.md
 * "Identity"). The start is derived — frame time minus the session clock — and
 * rounded to the minute, so two PCs in the same race land on the same text in
 * nearly every case; {@link sameSession} absorbs the rest.
 */
export function sessionKeyOf(session: SessionState | null | undefined, frameMs: number): string {
  if (!session) return '';
  const track = String(session.track || '').trim();
  if (!track) return '';
  const type = String(session.type || 'unknown');
  // LMU names its server; iRacing gives every session an id of its own.
  const server = String(session.serverName || session.sessionId || '').trim().replace(/\|/g, '/').slice(0, 200);
  let start = '';
  if (num(session.elapsedSec) && session.elapsedSec >= 0 && num(frameMs)) {
    const ms = Math.round((frameMs - session.elapsedSec * 1000) / 60_000) * 60_000;
    start = new Date(ms).toISOString().slice(0, 16) + 'Z';
  }
  return `${track}|${type}|${server}|${start}`;
}

/** How far apart two derived session starts may be and still be one session. */
export const SAME_SESSION_TOL_SEC = 180;

/**
 * Whether two session keys describe the same session. Track, type and server
 * must match exactly; the starts may differ by clock skew between PCs and the
 * minute rounding. A key with no start only matches another with none.
 */
export function sameSession(a: string | null | undefined, b: string | null | undefined, tolSec = SAME_SESSION_TOL_SEC): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const pa = a.split('|');
  const pb = b.split('|');
  if (pa.length !== 4 || pb.length !== 4) return false;
  if (pa[0] !== pb[0] || pa[1] !== pb[1] || pa[2] !== pb[2]) return false;
  if (!pa[3] || !pb[3]) return false;
  const ta = Date.parse(pa[3]);
  const tb = Date.parse(pb[3]);
  return Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) <= tolSec * 1000;
}

/** A race this long or longer is an endurance race; nothing is looked up for any other. */
export const ENDURANCE_MIN_SEC = 60 * 60;

/** Whether this frame is a live endurance race: not a replay, not a sprint, not a race run to laps. */
export function isEnduranceRace(frame: TelemetryFrame | null | undefined): boolean {
  const s = frame && frame.connected !== false ? frame.session : undefined;
  // The sims round the length, and some count the grid in it: a minute's grace.
  return !!s && s.replay !== true && s.type === 'race' && num(s.scheduledLengthSec) && s.scheduledLengthSec >= ENDURANCE_MIN_SEC - 60;
}

/** The shortest timed race a driver may link by hand, to try a plan out. */
export const SHORT_MIN_SEC = 15 * 60;

/** A live timed race too short for {@link isEnduranceRace}: nothing is asked about it until the driver opens the plan. */
export function isShortRace(frame: TelemetryFrame | null | undefined): boolean {
  const s = frame && frame.connected !== false ? frame.session : undefined;
  return !!s && s.replay !== true && s.type === 'race' && num(s.scheduledLengthSec)
    && s.scheduledLengthSec >= SHORT_MIN_SEC - 60 && !isEnduranceRace(frame);
}

/** What the car itself says about the stint it is on, in seconds from now. */
export interface LiveCar {
  /** Until it crosses the line on its last lap of fuel or energy. Absent until both the burn and the pace are measured. */
  boxInSec?: number;
  flagInSec?: number;
  lapsLeft?: number;
}

/**
 * When OUR car will have to stop, from the frame of the PC driving it. Fuel and
 * energy count down together and whichever runs out first decides. A car stops
 * at the end of a lap, so part laps are dropped. Null in the pit lane, where the
 * tank is on its way up, and before the start.
 */
export function liveCarOf(frame: TelemetryFrame | null | undefined): LiveCar | null {
  const row = ourRow(frame);
  if (!frame || !frame.session || !row || row.inPit) return null;
  const phase = frame.session.phase;
  if (phase === 'garage' || phase === 'gridwalk' || phase === 'formation' || phase === 'countdown' || phase === 'checkered') return null;
  const out: LiveCar = {};
  const left = frame.session.timeRemainingSec;
  if (num(left) && left > 0) out.flagInSec = Math.round(left);
  const f = frame.fuel;
  const laps = [
    // A prior from before the race is not this car's burn today.
    f && f.perLapEstimated !== true ? f.lapsRemaining : undefined,
    f ? f.virtualEnergyLapsRemaining : undefined,
  ].filter((n): n is number => num(n) && n >= 0);
  const lapSec = row.avg5Sec;
  if (laps.length && num(lapSec) && lapSec > 0) {
    const lapsLeft = Math.min(...laps);
    const done = num(row.lapFraction) ? Math.max(0, Math.min(1, row.lapFraction)) : 0;
    out.lapsLeft = round1(lapsLeft);
    out.boxInSec = Math.round((Math.max(1, Math.floor(done + lapsLeft)) - done) * lapSec);
  }
  return out.boxInSec === undefined && out.flagInSec === undefined ? null : out;
}

/** The AIO trackmap key the planner's `track_id` uses, or `''`. */
export function trackIdOf(frame: TelemetryFrame | null | undefined): string {
  if (!frame) return '';
  const k = frame.trackMap && frame.trackMap.key;
  if (k) return k;
  const s = frame.session;
  if (!s || !s.track || !num(s.trackLengthM) || s.trackLengthM <= 0) return '';
  return trackKey(s.track, s.trackConfig, s.trackLengthM);
}

/* -------------------------------------------------------------------------- */
/*  Link selection                                                            */
/* -------------------------------------------------------------------------- */

/** One row of `public.planner_link_candidates`. */
export interface LinkCandidate {
  event_id: string;
  event_name: string;
  team_name?: string | null;
  track_id?: string | null;
  car_number?: string | null;
  start_at_utc?: string | null;
  status?: string | null;
  linked_session?: string | null;
  match: number;
}

export type LinkDecision =
  /** Exactly one event matches track and car: link it. */
  | { kind: 'auto'; candidate: LinkCandidate }
  /** An event is already linked to THIS session (a teammate's PC did it): use its key. */
  | { kind: 'adopt'; candidate: LinkCandidate; sessionKey: string }
  /** Several (or only partial) matches: the driver picks. */
  | { kind: 'choose'; candidates: LinkCandidate[] }
  | { kind: 'none' };

/** A race well before the planned start is the team practising, and must not start the plan. */
export const EARLIEST_MS = 20 * 60_000;

/**
 * What to do with the candidates for this session.
 *
 * An event a teammate's PC already linked to this same session wins outright,
 * and its STORED key is adopted rather than ours re-linked: the server checks
 * the key verbatim, so two PCs re-linking their own (skewed) keys would knock
 * each other's reports out in turn.
 */
export function decideLink(candidates: LinkCandidate[] | null | undefined, sessionKey: string, nowMs: number): LinkDecision {
  const list = Array.isArray(candidates) ? candidates.filter((c) => c && c.event_id) : [];
  if (!list.length) return { kind: 'none' };
  const linked = list.filter((c) => c.linked_session && sameSession(c.linked_session, sessionKey));
  if (linked.length === 1) {
    const c = linked[0]!;
    return { kind: 'adopt', candidate: c, sessionKey: String(c.linked_session) };
  }
  const exact = list.filter((c) => Number(c.match) === 2);
  if (exact.length === 1 && nowMs >= Date.parse(exact[0]!.start_at_utc ?? '') - EARLIEST_MS) return { kind: 'auto', candidate: exact[0]! };
  return { kind: 'choose', candidates: list };
}

/* -------------------------------------------------------------------------- */
/*  Tyres                                                                     */
/* -------------------------------------------------------------------------- */

export type TyreChange = 'none' | 'new4' | 'fronts' | 'rears' | 'left' | 'right';

/** Wear rise (fraction of tread) that counts as a fresh tyre — stopLog's floor. */
export const WEAR_RISE = 0.02;

/**
 * The planner's `tyre_change` from wear either side of a stop, `[FL, FR, RL, RR]`
 * as remaining tread (1 = new). A corner whose wear went back UP was changed.
 * Combinations the planner has no word for (one or three corners) are
 * `undefined`, which leaves the field for a human rather than guessing.
 */
export function tyreChangeFromWear(
  before: readonly number[] | null | undefined,
  after: readonly number[] | null | undefined,
): TyreChange | undefined {
  if (!before || !after || before.length !== 4 || after.length !== 4) return undefined;
  if (![...before, ...after].every(num)) return undefined;
  const up = [0, 1, 2, 3].map((i) => (after[i] as number) > (before[i] as number) + WEAR_RISE);
  const [fl, fr, rl, rr] = up;
  const n = up.filter(Boolean).length;
  if (n === 0) return 'none';
  if (n === 4) return 'new4';
  if (n === 2) {
    if (fl && fr) return 'fronts';
    if (rl && rr) return 'rears';
    if (fl && rl) return 'left';
    if (fr && rr) return 'right';
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */
/*  Our stops                                                                 */
/* -------------------------------------------------------------------------- */

export type StopPhase = 'start' | 'in' | 'out';

/** One phase to report, timed at the moment it happened (not when sent). */
export interface OwnStopEvent {
  phase: StopPhase;
  /** Completed laps at pit entry (same for `in` and `out`); 0 for `start`. */
  lap: number;
  /** When it happened, epoch ms (frame clock). */
  atMs: number;
  /** For `out`: when the car entered the lane, so the sender can fill `in_ago_sec`. */
  inAtMs?: number;
  /** `p_data` keys, minus the time-relative ones the sender computes. */
  data: Record<string, unknown>;
}

/** Road speed (m/s) at or below which a car in the lane is standing still (rivalStop.ts). */
export const STATIONARY_MPS = 1;
/** Clear samples AND time before a lane visit counts as over — the pit flags flutter. */
export const EXIT_SAMPLES = 3;
export const EXIT_MS = 1000;
/**
 * Consecutive in-lane frames before `in` is emitted. `in` ends a stint in the
 * planner, so a single flickered pit flag on track must not be able to send it.
 */
export const IN_SAMPLES = 2;
/** A shorter visit is a torn read, not a stop: its `out` reverts the stint. */
const MIN_LANE_SEC = 3;
/** Fuel or energy rises below these are sampling noise, not service. */
const FUEL_ADDED_MIN_L = 0.5;
const VE_ADDED_MIN = 0.005;

type Wear4 = [number, number, number, number];

interface CarReadings {
  wear?: Wear4;
  fuelL?: number;
  compound?: string;
}

interface Visit {
  /** `in` has been emitted — the visit survived {@link IN_SAMPLES} frames. */
  confirmed: boolean;
  inFor: number;
  enteredAtMs: number;
  lastInLaneMs: number;
  lap: number;
  stintLaps?: number;
  driverIn: string;
  before: CarReadings;
  veIn?: number;
  stillMs: number;
  sawSpeed: boolean;
  clearFor: number;
  clearSinceMs: number;
}

function wearOf(frame: TelemetryFrame): Wear4 | undefined {
  const t = frame.player && frame.player.tyres;
  if (!t) return undefined;
  const w = [t.frontLeft, t.frontRight, t.rearLeft, t.rearRight].map((c) => (c ? c.wear : NaN));
  return w.every(num) ? (w as Wear4) : undefined;
}

/** Fuel/wear/compound of OUR car, when the player block is describing it. */
function readingsOf(frame: TelemetryFrame, row: StandingEntry): CarReadings | null {
  const focus = Array.isArray(frame.standings) ? frame.standings.find((r) => r && r.isPlayer) : undefined;
  if (!focus || focus.slotId !== row.slotId) return null;
  const out: CarReadings = {};
  // iRacing refreshes wear only in the pit stall, so out on track it still shows the
  // last stop's tyres. Comparing that would call every new set "none": leave it unknown.
  const wear = frame.source === 'iracing' ? undefined : wearOf(frame);
  if (wear) out.wear = wear;
  const fuel = frame.fuel && frame.fuel.levelLiters;
  if (num(fuel) && fuel >= 0) out.fuelL = fuel;
  const compound = frame.player && frame.player.tyres && frame.player.tyres.frontLeft
    ? frame.player.tyres.frontLeft.compound
    : undefined;
  if (compound) out.compound = compound;
  return out;
}

function speedMpsOf(frame: TelemetryFrame, row: StandingEntry): number | undefined {
  if (num(row.speedMps)) return row.speedMps;
  if (row.isPlayer && frame.player && num(frame.player.speedKph)) return frame.player.speedKph / 3.6;
  return undefined;
}

/**
 * Watches OUR car and emits the planner's stop phases.
 *
 *   - `start` once, at the green flag of a race (or on the first green frame
 *     if the app came up on the grid of lap one);
 *   - `in` on the frame our car enters the pit lane, with the stint's laps;
 *   - `out` once it has been clear of the lane for {@link EXIT_SAMPLES} frames
 *     and {@link EXIT_MS}, with what was measured.
 *
 * Every PC runs one; the caller decides which may send.
 */
export class OwnStopTracker {
  private key = '';
  private sawPreGreen = false;
  private startSent = false;
  private stintStartLap: number | null = null;
  private visit: Visit | null = null;
  private lastReadings: CarReadings = {};
  private lastVe: number | undefined;
  private lastMs = 0;

  public update(frame: TelemetryFrame | null | undefined, nowMs?: number): OwnStopEvent[] {
    if (!frame || !frame.session) return [];
    const at = num(frame.timestamp) && frame.timestamp > 0 ? frame.timestamp : (nowMs ?? Date.now());
    const key = sessionKeyOf(frame.session, at);
    if (!sameSession(key, this.key) && key !== this.key) this.reset(key);
    const out: OwnStopEvent[] = [];
    const session = frame.session;
    const isRace = session.type === 'race';

    // Green flag.
    if (isRace && !this.startSent) {
      const phase = session.phase;
      if (phase === 'garage' || phase === 'gridwalk' || phase === 'formation' || phase === 'countdown') {
        this.sawPreGreen = true;
      } else if (phase === 'green') {
        const row = ourRow(frame);
        if (this.sawPreGreen || (row && row.lapsCompleted === 0)) {
          out.push({ phase: 'start', lap: 0, atMs: at, data: {} });
          this.stintStartLap = 0;
        }
        this.startSent = true;
      } else if (phase !== 'unknown') {
        // Joined under yellow or after the flag: the start already happened.
        this.startSent = true;
      }
    }

    const row = ourRow(frame);
    if (!row) return out;
    if (this.stintStartLap === null && row.lapsCompleted === 0) this.stintStartLap = 0;
    const readings = readingsOf(frame, row);
    const dt = this.lastMs ? Math.max(0, Math.min(at - this.lastMs, 2000)) : 0;
    this.lastMs = at;
    const ve = num(row.virtualEnergy) && row.virtualEnergy > 0 ? row.virtualEnergy : undefined;

    if (row.inPit) {
      if (!this.visit) {
        // Entering. "Before" is the last on-track reading: by the time the pit
        // flag is up the car may already be taking fuel.
        const lap = Math.max(0, row.lapsCompleted | 0);
        const stintLaps = this.stintStartLap !== null && lap >= this.stintStartLap ? lap - this.stintStartLap : undefined;
        this.visit = {
          confirmed: false,
          inFor: 0,
          enteredAtMs: at,
          lastInLaneMs: at,
          lap,
          ...(stintLaps !== undefined ? { stintLaps } : {}),
          driverIn: row.driverName || '',
          before: Object.keys(this.lastReadings).length ? this.lastReadings : (readings ?? {}),
          ...(this.lastVe !== undefined ? { veIn: this.lastVe } : ve !== undefined ? { veIn: ve } : {}),
          stillMs: 0,
          sawSpeed: false,
          clearFor: 0,
          clearSinceMs: 0,
        };
      } else {
        this.visit.lastInLaneMs = at;
      }
      const v = this.visit;
      v.clearFor = 0;
      v.inFor++;
      if (!v.confirmed && v.inFor >= IN_SAMPLES) {
        v.confirmed = true;
        out.push({
          phase: 'in',
          lap: v.lap,
          atMs: v.enteredAtMs,
          data: v.stintLaps !== undefined ? { laps: v.stintLaps } : {},
        });
      }
      const sp = speedMpsOf(frame, row);
      if (sp !== undefined) {
        v.sawSpeed = true;
        if (sp <= STATIONARY_MPS && v.inFor > 1) v.stillMs += dt;
      }
      return out;
    }

    // On track.
    if (this.visit && !this.visit.confirmed) {
      // A flicker that never became a visit: nothing was sent, nothing to undo.
      this.visit = null;
    }
    if (this.visit) {
      const v = this.visit;
      if (v.clearFor === 0) v.clearSinceMs = at;
      v.clearFor++;
      if (v.clearFor < EXIT_SAMPLES || at - v.clearSinceMs < EXIT_MS) return out;
      this.visit = null;
      const done = this.close(v, row, readings, ve);
      if (done) out.push(done);
    }
    if (readings) this.lastReadings = readings;
    if (ve !== undefined) this.lastVe = ve;
    return out;
  }

  private close(v: Visit, row: StandingEntry, after: CarReadings | null, veOut: number | undefined): OwnStopEvent | null {
    const laneSec = (v.lastInLaneMs - v.enteredAtMs) / 1000;
    if (!(laneSec >= MIN_LANE_SEC)) {
      // A torn read, not a stop — but `in` has already ended the stint in the
      // planner, so the `out` says nothing was serviced and the server puts it back.
      return { phase: 'out', lap: v.lap, atMs: v.lastInLaneMs, inAtMs: v.enteredAtMs, data: { drive_through: true } };
    }
    const data: Record<string, unknown> = { lane_sec: round1(laneSec) };
    const stationary = v.sawSpeed ? v.stillMs / 1000 : undefined;
    if (stationary !== undefined) data.stationary_sec = round1(stationary);

    const fuelBefore = v.before.fuelL;
    const fuelAfter = after ? after.fuelL : undefined;
    let fuelAdded: number | undefined;
    if (num(fuelBefore) && num(fuelAfter)) {
      fuelAdded = Math.max(0, fuelAfter - fuelBefore);
      if (fuelAdded >= FUEL_ADDED_MIN_L) data.fuel_added_l = round1(fuelAdded);
    }
    const tyre = tyreChangeFromWear(v.before.wear, after ? after.wear : undefined);
    if (tyre) data.tyre_change = tyre;
    const tyresKnownChanged = tyre !== undefined ? tyre !== 'none' : undefined;
    const compound = after && after.compound;
    if (compound) data.compound = compound;
    if (v.stintLaps !== undefined) data.laps = v.stintLaps;
    const driverOut = row.driverName || '';
    if (v.driverIn) data.driver_in = v.driverIn;
    if (driverOut) data.driver_out = driverOut;

    // Drive-through: nothing was serviced and nobody changed seats. With the
    // car's own readings the answer is direct; without them (a PC that never
    // saw our fuel or tyres) the only evidence is whether it ever stood still.
    const swapped = !!v.driverIn && !!driverOut && v.driverIn !== driverOut;
    const veAdded = num(v.veIn) && num(veOut) ? veOut - v.veIn : undefined;
    let driveThrough: boolean;
    if (fuelAdded !== undefined || tyresKnownChanged !== undefined) {
      driveThrough =
        !swapped &&
        !((fuelAdded ?? 0) >= FUEL_ADDED_MIN_L) &&
        !(veAdded !== undefined && veAdded >= VE_ADDED_MIN) &&
        tyresKnownChanged !== true &&
        // Standing still with the tyres unknown may well have been for tyres.
        (tyresKnownChanged === false || (stationary ?? 0) < 1);
    } else {
      driveThrough = !swapped && stationary !== undefined && stationary < 1;
    }
    data.drive_through = driveThrough;

    // A serviced stop starts the next stint at the lap the car came in on; a
    // drive-through leaves the stint running.
    if (!driveThrough) this.stintStartLap = v.lap;
    return { phase: 'out', lap: v.lap, atMs: v.lastInLaneMs, inAtMs: v.enteredAtMs, data: { ...data } };
  }

  private reset(key: string): void {
    this.key = key;
    this.sawPreGreen = false;
    this.startSent = false;
    this.stintStartLap = null;
    this.visit = null;
    this.lastReadings = {};
    this.lastVe = undefined;
    this.lastMs = 0;
  }
}

/** `p_ago_sec` for an event that happened at `atMs`, seen from `nowMs`. */
export function agoSec(atMs: number, nowMs: number): number {
  return round2(Math.max(0, (nowMs - atMs) / 1000));
}
