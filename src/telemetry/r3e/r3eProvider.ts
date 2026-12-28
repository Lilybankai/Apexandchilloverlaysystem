/**
 * @file src/telemetry/r3e/r3eProvider.ts
 * @module telemetry/r3e/r3eProvider
 *
 * Live telemetry provider for **RaceRoom** (R3E). Reads the `$R3E` shared
 * memory (`r3eMem.ts`) and produces the same {@link TelemetryFrame} the LMU and
 * iRacing overlays consume, so every overlay works unchanged.
 *
 * Shaped like the iRacing provider: synchronous decoding inside `poll()`, a
 * demo frame (r3eDemo.ts) whenever no session is running, and the shared
 * engines (`assignClassPositions`, `FuelCalculator`, `PaceAverageTracker`,
 * `predictLapsToFlag`, the yield rules) reused rather than re-derived.
 *
 * Each poll decodes the struct ONCE into the plain views of `contract.ts` and
 * hands them to the three modules other builders own: {@link R3eMapRadar}
 * (track map + radar from world positions), {@link R3eLaps} (lap log, traces,
 * pace deltas) and {@link R3eRanked} (ratings, projections, the quali board).
 *
 * ## What is RaceRoom-specific here
 * - **Menus blank everything.** Out of a session every field is -1
 *   (`r3eInSession`); that is "no session", not a broken read.
 * - **Ghosts.** The Leaderboard Challenge (ranked "qualifying") puts the
 *   player's own ghost in the driver array: `user_id` -1, the player's name,
 *   speed 0. It is dropped everywhere — standings, relative, radar, map.
 * - **Body axes** (derived from the 2026-12-08 capture, 1,600 samples at
 *   speed): `local_acceleration` is +X left, +Y up, +Z back, gravity already
 *   removed; `steer_input_raw` is + right; `local_angular_velocity.y` is + when
 *   the nose swings right; `orientation.x` (pitch) + nose up; `orientation.z`
 *   (roll) + in a LEFT turn, i.e. left side up — the contract wants right side
 *   up, hence the negation; `local_velocity` -Z is forward.
 * - **Sectors** are cumulative from the lap start (`sector_time_*[2]` is the
 *   lap); `track_sector` is 1, 2, then 0 for sector 3 on the player block.
 * - **Damage** is published as component HEALTH (1 = intact, -1 = damage off),
 *   so severity = 1 − value.
 * - **Weather** is not published at all: the block is neutral and unknown.
 * - **Tyre temps are live** (three points across the tread + the compound's
 *   optimal window), unlike iRacing's pit-only readings.
 */

import * as os from 'node:os';
import * as path from 'node:path';
import type { TelemetryProvider } from '../provider';
import { SimulatorProvider } from '../simulatorProvider';
import { cleanSectorFractions } from '../sectorLines';
import { SectorStatusTracker } from '../sectorStatus';
import { FuelCalculator } from '../fuelCalculator';
import { PaceAverageTracker } from '../paceAverage';
import { predictLapsToFlag } from '../lapsToFlag';
import { shouldWarnTraffic, shouldYield } from '../yieldAlert';
import { assignClassPositions, copyClassPositions } from '../carClass';
import { damageGrade } from '../damage';
import {
  TELEMETRY_SCHEMA_VERSION,
  UNKNOWN_VALUE,
  isPreGreen,
  type DamageState,
  type DriverFlagState,
  type FlagState,
  type FuelState,
  type LapSectorMarks,
  type MotionState,
  type PitPhase,
  type PitState,
  type R3eGameMode,
  type R3eSessionInfo,
  type RelativeEntry,
  type SessionPhase,
  type SessionType,
  type StandingEntry,
  type TelemetryFrame,
  type TrackLimitsState,
  type TyreSet,
  type TyreState,
  type WeatherState,
} from '../types';
import type { ServerConfig } from '../../server/config';
import type { GhostReference } from '../ghostReference';
import type { LapAtLine } from '../lmuRestProvider';
import type {
  R3eDriverView,
  R3eLapsModule,
  R3eMapRadarModule,
  R3ePlayerView,
  R3eRankedModule,
  R3eRankedOutput,
  R3eSessionView,
} from './contract';
import { LiveR3eSource, r3eDrvNum, r3eDrvStr, r3eHeader, r3eInSession, r3eNum, r3eStr, type R3eSource } from './r3eMem';
import { R3eData, sharedR3eData } from './r3eData';
import { R3eMapRadar } from './r3eMapRadar';
import { R3eLaps } from './r3eLaps';
import { R3eRanked, type R3eFetchJson } from './ranked';
import { toR3eDemo } from './r3eDemo';
import { R3ePitWall, r3eFuelUseOff, r3eFuelUseOffState, withR3eFuelUse } from './r3ePit';
import { R3eRaceControlReader } from './r3eRaceControl';

/* -------------------------------------------------------------------------- */
/*  Constants and enums                                                       */
/* -------------------------------------------------------------------------- */

const G = 9.80665;
const DEG = 180 / Math.PI;
const RPS_TO_RPM = 60 / (2 * Math.PI);
/** Window over which the relative closing rate is measured (as LMU's). */
const CLOSING_WINDOW_MS = 800;
/** Bucket size of the player's distance → time profile, metres. */
const PROFILE_STEP_M = 10;
/** How many recent incident charges the Track Limits block carries. */
const INCIDENT_HISTORY = 6;

/** `r3e_gamemode` → contract name. */
const GAME_MODES: Record<number, R3eGameMode> = {
  0: 'trackTest',
  1: 'leaderboardChallenge',
  2: 'competition',
  3: 'singleRace',
  4: 'championship',
  5: 'multiplayer',
  6: 'multiplayerRanked',
  7: 'tryBeforeYouBuy',
};

/** `r3e_session_phase`. */
const PHASE = { garage: 1, gridwalk: 2, formation: 3, countdown: 4, green: 5, checkered: 6 } as const;
/** `r3e_control`. */
const CONTROL = { player: 0, ai: 1, remote: 2, replay: 3 } as const;
/** `r3e_finish_status`. */
const FINISH = { none: 0, finished: 1, dnf: 2, dnq: 3, dns: 4, dq: 5 } as const;
/** `r3e_session_length_format`. */
const LENGTH = { time: 0, laps: 1, timeAndLap: 2 } as const;

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                   */
/* -------------------------------------------------------------------------- */

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const or = (v: number, fallback: number): number => (fin(v) ? v : fallback);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number): number => clamp(v, 0, 1);
const round1 = (v: number): number => Math.round(v * 10) / 10;
const round2 = (v: number): number => Math.round(v * 100) / 100;
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
/** A time the sim publishes as -1 when absent. */
const timeOrUnknown = (v: number): number => (fin(v) && v > 0 ? round3(v) : UNKNOWN_VALUE);

/**
 * `r3e_session` → contract session type. Track Test is a test day whatever it
 * says. The Leaderboard Challenge reports itself as qualifying, but it is an
 * open-ended hot-lap session — the driver laps alone against their own ghost
 * for as long as they like — so it is PRACTICE to the app (Carl, 2026-12-08):
 * Practice tab, live coach, training overlays. Its ranked-qualifying board
 * keys on the game mode, not on this.
 */
export function mapR3eSessionType(sessionType: number, gameMode: R3eGameMode): SessionType {
  if (gameMode === 'trackTest') return 'testday';
  if (gameMode === 'leaderboardChallenge') return 'practice';
  switch (sessionType) {
    case 0:
      return 'practice';
    case 1:
      return 'qualifying';
    case 2:
      return 'race';
    case 3:
      return 'warmup';
    default:
      return 'unknown';
  }
}

/** `r3e_session_phase` → contract phase. */
export function mapR3ePhase(phase: number): SessionPhase {
  switch (phase) {
    case PHASE.garage:
      return 'garage';
    case PHASE.gridwalk:
      return 'gridwalk';
    case PHASE.formation:
      return 'formation';
    case PHASE.countdown:
      return 'countdown';
    case PHASE.green:
      return 'green';
    case PHASE.checkered:
      return 'checkered';
    default:
      return 'unknown';
  }
}

/** Tyre compound label from `tire_subtype_*` / `tire_type_*`. */
export function r3eCompound(type: number, subtype: number): string | undefined {
  switch (subtype) {
    case 2:
      return 'Soft';
    case 3:
      return 'Medium';
    case 4:
      return 'Hard';
    default:
      break;
  }
  if (type === 0) return 'Option';
  if (type === 1) return 'Prime';
  return undefined;
}

/* -------------------------------------------------------------------------- */
/*  Distance → time profile (relative gaps)                                    */
/* -------------------------------------------------------------------------- */

/**
 * The player's own lap as "seconds into the lap at each 10 m", from the last
 * lap seen (nearly) whole. A relative gap is then `T(car) − T(me)`: how long
 * until I am where that car is now, at my own pace through every corner in
 * between — the same idea as iRacing's `CarIdxEstTime`. Before a lap has been
 * seen it falls back to the lap fraction times a reference lap time.
 */
class LapProfile {
  private cur: Float64Array = new Float64Array(0);
  private ref: Float64Array | null = null;
  private refLapSec = 0;
  private lengthM = 0;
  private lastLaps = -1;

  /** The layout length the profile is sized for (0 = none yet). */
  public get length(): number {
    return this.lengthM;
  }

  public reset(lengthM: number): void {
    this.lengthM = lengthM > 0 ? lengthM : 0;
    const n = this.lengthM > 0 ? Math.ceil(this.lengthM / PROFILE_STEP_M) + 1 : 0;
    this.cur = new Float64Array(n).fill(NaN);
    this.ref = null;
    this.refLapSec = 0;
    this.lastLaps = -1;
  }

  /** Feed the player's distance and seconds into the lap. */
  public update(distM: number, lapSec: number, completedLaps: number, lastLapSec: number): void {
    if (this.cur.length === 0 || !fin(distM) || distM < 0) return;
    if (this.lastLaps >= 0 && completedLaps === this.lastLaps + 1) {
      const filled = this.cur.reduce((n, v) => n + (fin(v) ? 1 : 0), 0);
      if (filled >= this.cur.length * 0.9 && lastLapSec > 0) {
        this.ref = this.cur;
        this.refLapSec = lastLapSec;
        this.fillGaps(this.ref);
      }
      this.cur = new Float64Array(this.cur.length).fill(NaN);
    } else if (this.lastLaps >= 0 && completedLaps !== this.lastLaps) {
      this.cur.fill(NaN);
    }
    this.lastLaps = completedLaps;
    if (!fin(lapSec) || lapSec < 0) return;
    const i = Math.round(distM / PROFILE_STEP_M);
    if (i >= 0 && i < this.cur.length && !fin(this.cur[i] as number)) this.cur[i] = lapSec;
  }

  private fillGaps(a: Float64Array): void {
    let last = -1;
    for (let i = 0; i < a.length; i++) {
      if (!fin(a[i] as number)) continue;
      if (last >= 0 && i - last > 1) {
        const v0 = a[last] as number;
        const v1 = a[i] as number;
        for (let k = last + 1; k < i; k++) a[k] = v0 + ((v1 - v0) * (k - last)) / (i - last);
      }
      last = i;
    }
    for (let i = 0; i < a.length && !fin(a[i] as number); i++) a[i] = 0;
    for (let i = a.length - 1; i >= 0 && !fin(a[i] as number); i--) a[i] = this.refLapSec;
  }

  /** Seconds the reference lap took to reach `distM`, or NaN. */
  private at(distM: number): number {
    if (!this.ref) return NaN;
    const x = clamp(distM / PROFILE_STEP_M, 0, this.ref.length - 1);
    const i = Math.floor(x);
    const f = x - i;
    const a = this.ref[i] as number;
    const b = this.ref[Math.min(i + 1, this.ref.length - 1)] as number;
    return a + (b - a) * f;
  }

  /**
   * Signed time gap from `myDist` to `carDist` (+ = the car is ahead on the
   * road), wrapped to ±half a lap. `fallbackLapSec` scales the fraction when
   * no profile exists yet.
   */
  public gap(myDist: number, carDist: number, fallbackLapSec: number): number {
    const L = this.ref ? this.refLapSec : fallbackLapSec;
    let dt: number;
    if (this.ref) dt = this.at(carDist) - this.at(myDist);
    else if (this.lengthM > 0) dt = ((carDist - myDist) / this.lengthM) * L;
    else dt = 0;
    if (dt > L / 2) dt -= L;
    else if (dt < -L / 2) dt += L;
    return dt;
  }
}

/* -------------------------------------------------------------------------- */
/*  Provider                                                                  */
/* -------------------------------------------------------------------------- */

/** Options, mostly for tests and the replay harness. */
export interface R3eProviderOptions {
  /**
   * Data source; defaults to the live shared memory. Supplying one (a capture)
   * also switches off everything that writes to disk or the network: the lap
   * log and traces (R3eLaps `persist: false`) and the ranked fetches.
   */
  source?: R3eSource;
  /** Name tables; defaults to the install's r3e-data.json, loaded in the background. */
  data?: R3eData;
  /** Module overrides (tests). */
  mapRadar?: R3eMapRadarModule;
  laps?: R3eLapsModule;
  ranked?: R3eRankedModule;
  /** The ranked module's fetcher; defaults to `fetch` live, none with a `source`. */
  fetchJson?: R3eFetchJson;
}

/** Per-car raw readings the frame needs beyond the contract view. */
interface CarRow {
  view: R3eDriverView;
  sector: number;
  /** Cumulative last-lap sectors (s), -1 when withheld. */
  prevS1: number;
  prevS2: number;
  /** Cumulative sectors of this car's best lap (s), -1 when none. */
  bestS1: number;
  bestS2: number;
  tyreType: number;
  tyreSubtype: number;
  /** Seconds to the car placed in front / behind, -1 = n/a. */
  deltaFront: number;
  deltaBehind: number;
  penDriveThrough: number;
  penStopGo: number;
  penPitStop: number;
  penTime: number;
  penSlowDown: number;
  /** `driver_info.rating` / `reputation` as the game publishes them (ranked races; -1 otherwise). */
  memRating: number;
  memReputation: number;
}

/** Rating/reputation straight from shared memory, when the game publishes them. */
function memRating(r: CarRow): { rating: number; reputation: number } | undefined {
  if (!(r.memRating > 0)) return undefined;
  return { rating: Math.round(r.memRating), reputation: Math.round(r.memReputation * 10) / 10 };
}

/** `driver_info.rating`/`reputation` at a driver record, when the game publishes them. */
function memRatingOf(buf: Buffer, b: number): { rating: number; reputation: number } | undefined {
  const rating = r3eDrvNum(buf, b, 'driver_info.rating');
  const reputation = r3eDrvNum(buf, b, 'driver_info.reputation');
  if (!(fin(rating) && rating > 0)) return undefined;
  return { rating: round1(rating), reputation: fin(reputation) && reputation > 0 ? round1(reputation) : UNKNOWN_VALUE };
}

/**
 * The ranked module's live fetcher: public JSON, 8 s cap, never on the poll
 * path. Resolves the parsed body on 2xx, `null` on 404 (a user who has never
 * raced ranked — the module defaults them to 1500 / 70), and rejects with an
 * Error carrying the numeric `status` on any other HTTP error.
 */
export function liveFetch(url: string): Promise<unknown> {
  return fetch(url, { signal: AbortSignal.timeout(8000) }).then((r) => {
    if (r.status === 404) return null;
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} for ${url}`), { status: r.status });
    return r.json() as Promise<unknown>;
  });
}

/**
 * Where the ranked module keeps the corner counts it learns from results:
 * beside the server's other state (`~/.apex-overlay/` — laps, pb, tracks).
 */
export function r3eCornersFile(): string {
  return path.join(os.homedir(), '.apex-overlay', 'r3e-corners.json');
}

export class R3eProvider implements TelemetryProvider {
  public readonly name = 'r3e';

  private readonly source: R3eSource;
  private readonly data: R3eData;
  private readonly mapRadar: R3eMapRadarModule;
  private readonly laps: R3eLapsModule;
  private readonly ranked: R3eRankedModule;
  private readonly fallback = new SimulatorProvider();
  private readonly fuel = new FuelCalculator();
  /** Pit menu, stop progress, pit window (r3ePit.ts). */
  private readonly pitWall = new R3ePitWall();
  private readonly paceAvg = new PaceAverageTracker();
  private readonly profile = new LapProfile();
  /** The race engineer's block (r3eRaceControl.ts). */
  private readonly raceControl = new R3eRaceControlReader();
  /** Our RaceRoom user id, learned while we (or the pit-lane AI) drive; -1 until then. */
  private ownUserId = -1;
  /** Leader's lap count when a timed race's clock ran out (-1 = not yet). */
  private expiryLeaderLaps = -1;
  /** Per car: last lap count / fraction and whether a wrap is being credited. */
  private readonly progressState = new Map<number, { laps: number; frac: number; bump: number }>();
  private readonly verbose: boolean;
  private live = false;
  private demoStartedAt = -1;

  /* --- session identity --------------------------------------------------- */
  private baseKey = '';
  private epoch = 0;
  private sessionKey = '';
  private lastPlayerLaps = -1;
  private lastTimeRemaining = NaN;
  private lastPhase = -1;

  /* --- per-session state; cleared by resetSession() ------------------------ */
  private readonly gapHistory = new Map<number, { gap: number; at: number; rate: number }>();
  private readonly finishLatch = new Map<number, { pos: number; cls?: number }>();
  /** Purple / green / yellow sectors for the Delta bar; see updateSectorMarks. */
  private readonly sectorStatus = new SectorStatusTracker();
  private lapStartSim = NaN;
  private lapStartLaps = -1;
  private incCount = -1;
  private incCharges: number[] = [];
  private incLaps: number[] = [];
  private incEvents = 0;
  private incAt = 0;
  private penCount = -1;
  private penAt = 0;
  private penServedAt = 0;
  private absUntilMs = 0;
  private tcUntilMs = 0;
  private fuelKey = '';

  public constructor(config: Pick<ServerConfig, 'verbose'>, opts: R3eProviderOptions = {}) {
    this.verbose = config.verbose;
    const offline = opts.source !== undefined;
    this.source = opts.source ?? new LiveR3eSource();
    this.data = opts.data ?? sharedR3eData();
    this.mapRadar = opts.mapRadar ?? new R3eMapRadar();
    this.laps = opts.laps ?? new R3eLaps({ persist: !offline });
    const fetchJson = opts.fetchJson ?? (offline ? undefined : liveFetch);
    // Live: network + the learned-corners file + the server log. Offline
    // (capture / tests): none of them. A variable, not a literal, so the
    // contract stub's narrower options type still accepts it.
    const rankedOpts = offline
      ? { ...(fetchJson ? { fetchJson } : {}) }
      : { ...(fetchJson ? { fetchJson } : {}), cornersFile: r3eCornersFile(), log: (m: string): void => console.log(`[r3e] ${m}`) };
    this.ranked = opts.ranked ?? new R3eRanked(rankedOpts);
  }

  public start(): void {
    this.fallback.start();
    void this.data.load();
    const open = this.source.open();
    console.log(
      open
        ? '[r3e] shared memory found.'
        : '[r3e] shared memory not found (RaceRoom not running) — using the demo until it is.',
    );
  }

  public stop(): void {
    this.fallback.stop();
    this.source.close();
    this.live = false;
  }

  public isConnected(): boolean {
    return this.live;
  }

  /*
   * Coaching hooks — the three the server hands LMU's provider (Ghost HUD's
   * switch and board reference, the live coach's lap at the line). The work
   * lives in the laps module (r3eLaps.ts), which owns the trace and the
   * delta clock the ghost rides.
   */

  /** Whether anything is showing Ghost HUD; while not, no ghost is chosen and no lap read. */
  public setGhostWanted(on: boolean): void {
    this.laps.setGhostWanted?.(on);
  }

  /** A board lap for Ghost HUD to chase instead of the own best, or `null`. */
  public setGhostReference(ref: GhostReference | null): void {
    this.laps.setGhostReference?.(ref);
  }

  /** Hear each lap of the driven car at the line, with its trace; `null` stops it. */
  public setLapCompleteListener(fn: ((lap: LapAtLine) => void) | null): void {
    this.laps.setLapCompleteListener?.(fn);
  }

  private demo(nowMs: number, dtMs: number): TelemetryFrame {
    if (this.demoStartedAt < 0) this.demoStartedAt = nowMs;
    return toR3eDemo(this.fallback.poll(nowMs, dtMs), (nowMs - this.demoStartedAt) / 1000);
  }

  public poll(nowMs: number, dtMs: number): TelemetryFrame {
    try {
      if (!this.source.isOpen()) this.source.open();
      const buf = this.source.isOpen() ? this.source.read() : null;
      const hdr = buf ? r3eHeader(buf) : null;
      if (!buf || !hdr || !r3eInSession(buf)) {
        // Menus, a closed game, or an unreadable struct: the demo, flagged as
        // not connected. Session state is kept — RaceRoom blanks the struct
        // in some menus mid-session, and the identity checks in buildFrame
        // decide on return whether it is still the same session.
        this.live = false;
        return this.demo(nowMs, dtMs);
      }
      const frame = this.buildFrame(buf, hdr.driversOffset, hdr.driverSize, nowMs);
      this.live = true;
      return frame;
    } catch (err) {
      if (this.verbose) console.log(`[r3e] frame build failed: ${(err as Error).message}`);
      this.live = false;
      return this.demo(nowMs, dtMs);
    }
  }

  /**
   * Feed the sector tracker and return our lap's marks. RaceRoom times every
   * sector itself, CUMULATIVE from the lap start (`sector_time_current_self`,
   * set at each line; `track_sector` 1, 2, then 0 for sector 3). The last
   * sector of the lap just finished comes from `sector_time_previous_self`,
   * believed only when it closes on `lap_time_previous_self` (a cut lap leaves
   * them -1, or the times of an older lap). The purple reference is every car
   * in our class's best-lap splits — RaceRoom moves those only on a valid lap.
   */
  private updateSectorMarks(
    key: string,
    p: R3ePlayerView,
    sectorRaw: number,
    rows: readonly CarRow[],
    playerRow: CarRow | undefined,
  ): LapSectorMarks | undefined {
    const t = this.sectorStatus;
    t.session(key);
    const laps = p.completedLaps;
    if (!fin(laps) || laps < 0) return undefined;
    for (const r of rows) {
      if (r === playerRow || r.view.classId !== p.classId) continue;
      t.noteFieldCumulative(r.bestS1, r.bestS2, r.view.bestLapMs !== undefined ? r.view.bestLapMs / 1000 : NaN);
    }
    if (playerRow) {
      t.noteOwnBestCumulative(playerRow.bestS1, playerRow.bestS2, p.lapTimeBest);
    }
    const sector = sectorRaw === 0 ? 3 : sectorRaw === 1 || sectorRaw === 2 ? sectorRaw : 0;
    if (p.inPitlane) t.pit(laps, sector - 1);
    const clock = p.lapTimeCurrent >= 0 ? p.lapTimeCurrent : NaN;
    if (laps > 0 && t.knows(laps - 1)) {
      const [, q2, q3] = p.sectorPreviousCum;
      const lap = p.lapTimePrevious;
      const closes = lap > 0 && Math.abs(q3 - lap) <= 0.002 && q2 > 0 && lap > q2;
      t.completeOwn(laps - 1, 2, closes ? lap - q2 : NaN);
    }
    const [c1, c2] = p.sectorCurrentCum;
    // Past its line and not ahead of the lap clock: a value from the lap before
    // (not yet cleared at the line) fails the second test.
    const fresh = (c: number): boolean => c > 0 && (!isFinite(clock) || c <= clock + 0.5);
    if ((sector === 2 || sector === 3) && fresh(c1)) t.completeOwn(laps, 0, c1);
    if (sector === 3 && fresh(c1) && fresh(c2) && c2 > c1) t.completeOwn(laps, 1, c2 - c1);
    return t.snapshot(laps, sector - 1, 3, clock);
  }

  /* ------------------------------------------------------------------------ */

  /**
   * A car's race progress (laps + fraction). RaceRoom wraps
   * `lap_distance_fraction` a tick or more BEFORE it bumps `completed_laps`
   * (seen on every car in the race capture), which reads as a one-lap jump
   * backwards — "lapped" for a frame. Until the lap count catches up the wrap
   * is credited by hand.
   */
  private progress(v: R3eDriverView): number {
    const laps = Math.max(0, v.completedLaps);
    const frac = v.lapFraction >= 0 && v.lapFraction <= 1 ? v.lapFraction : 0;
    const prev = this.progressState.get(v.slotId);
    let bump = 0;
    if (prev && prev.laps === laps) {
      if (prev.bump === 1 && frac < 0.5) bump = 1;
      else if (prev.frac > 0.9 && frac < 0.1) bump = 1;
    }
    this.progressState.set(v.slotId, { laps, frac, bump });
    return laps + frac + bump;
  }

  private resetSession(): void {
    this.gapHistory.clear();
    this.progressState.clear();
    this.finishLatch.clear();
    this.lapStartSim = NaN;
    this.lapStartLaps = -1;
    this.incCount = -1;
    this.incCharges = [];
    this.incLaps = [];
    this.incEvents = 0;
    this.incAt = 0;
    this.penCount = -1;
    this.penAt = 0;
    this.penServedAt = 0;
    this.paceAvg.reset();
    this.mapRadar.reset();
    this.laps.reset();
    this.ranked.reset();
    this.profile.reset(0);
    this.raceControl.reset();
  }

  /**
   * The session key: track, layout, mode, session type and iteration, plus an
   * epoch bumped whenever the SAME session restarts — the player's lap count
   * going backwards, the clock jumping back up, or the phase going back from
   * green/chequered to the grid. (Two ranked races in a row at one track are
   * otherwise indistinguishable.)
   */
  private updateSessionKey(base: string, playerLaps: number, timeRemaining: number, phase: number): boolean {
    let restart = false;
    if (base === this.baseKey) {
      if (this.lastPlayerLaps >= 0 && playerLaps >= 0 && playerLaps < this.lastPlayerLaps) restart = true;
      // The clock jumping back up means a restart — except at the flag: when
      // the leader finishes RaceRoom goes to phase 6 and re-arms the clock for
      // the post-race period (0 → 359.9 s in the race capture).
      if (
        fin(this.lastTimeRemaining) &&
        this.lastTimeRemaining >= 0 &&
        timeRemaining > this.lastTimeRemaining + 30 &&
        phase < PHASE.checkered &&
        this.lastPhase < PHASE.checkered
      ) {
        restart = true;
      }
      if (this.lastPhase >= PHASE.green && phase >= PHASE.garage && phase < PHASE.green) restart = true;
    }
    const changed = base !== this.baseKey || restart;
    if (changed) {
      this.baseKey = base;
      this.epoch++;
      this.sessionKey = `${base}|${this.epoch}`;
    }
    if (playerLaps >= 0) this.lastPlayerLaps = playerLaps;
    this.lastTimeRemaining = timeRemaining;
    if (phase > 0) this.lastPhase = phase;
    return changed;
  }

  /** Decodes every car slot (ghosts included; the caller filters). */
  private readDrivers(buf: Buffer, at: number, size: number, numCars: number, playerSlot: number): CarRow[] {
    const out: CarRow[] = [];
    const n = clamp(Math.floor(numCars), 0, 128);
    for (let i = 0; i < n; i++) {
      const b = at + i * size;
      if (b + size > buf.length) break;
      const slotId = r3eDrvNum(buf, b, 'driver_info.slot_id');
      const classId = r3eDrvNum(buf, b, 'driver_info.class_id');
      const modelId = r3eDrvNum(buf, b, 'driver_info.model_id');
      const best = r3eDrvNum(buf, b, 'sector_time_best_self', 2);
      const prev = r3eDrvNum(buf, b, 'sector_time_previous_self', 2);
      const view: R3eDriverView = {
        slotId,
        userId: r3eDrvNum(buf, b, 'driver_info.user_id'),
        name: r3eDrvStr(buf, b, 'driver_info.name'),
        classId,
        modelId,
        className: this.data.className(classId) ?? `Class ${classId}`,
        carName: this.data.carName(modelId) ?? '',
        carNumber: r3eDrvNum(buf, b, 'driver_info.car_number'),
        place: r3eDrvNum(buf, b, 'place'),
        placeClass: r3eDrvNum(buf, b, 'place_class'),
        completedLaps: r3eDrvNum(buf, b, 'completed_laps'),
        lapDistance: r3eDrvNum(buf, b, 'lap_distance'),
        lapFraction: r3eDrvNum(buf, b, 'lap_distance_fraction'),
        x: r3eDrvNum(buf, b, 'position.x'),
        y: r3eDrvNum(buf, b, 'position.y'),
        z: r3eDrvNum(buf, b, 'position.z'),
        yaw: r3eDrvNum(buf, b, 'orientation.y'),
        speed: or(r3eDrvNum(buf, b, 'car_speed'), 0),
        inPitlane: r3eDrvNum(buf, b, 'in_pitlane') === 1,
        finishStatus: r3eDrvNum(buf, b, 'finish_status'),
        currentLapValid: r3eDrvNum(buf, b, 'current_lap_valid') === 1,
        ...(fin(best) && best > 0 ? { bestLapMs: Math.round(best * 1000) } : {}),
        ...(fin(prev) && prev > 0 ? { lastLapMs: Math.round(prev * 1000) } : {}),
        timeDeltaFront: or(r3eDrvNum(buf, b, 'time_delta_front'), -1),
        timeDeltaBehind: or(r3eDrvNum(buf, b, 'time_delta_behind'), -1),
        numPitstops: r3eDrvNum(buf, b, 'num_pitstops'),
        ...(memRatingOf(buf, b) ?? {}),
        carWidth: or(r3eDrvNum(buf, b, 'driver_info.car_width'), 1.9),
        carLength: or(r3eDrvNum(buf, b, 'driver_info.car_length'), 4.5),
        isPlayer: slotId === playerSlot,
      };
      out.push({
        view,
        sector: r3eDrvNum(buf, b, 'track_sector'),
        prevS1: r3eDrvNum(buf, b, 'sector_time_previous_self', 0),
        prevS2: r3eDrvNum(buf, b, 'sector_time_previous_self', 1),
        bestS1: r3eDrvNum(buf, b, 'sector_time_best_self', 0),
        bestS2: r3eDrvNum(buf, b, 'sector_time_best_self', 1),
        tyreType: r3eDrvNum(buf, b, 'tire_type_front'),
        tyreSubtype: r3eDrvNum(buf, b, 'tire_subtype_front'),
        memRating: r3eDrvNum(buf, b, 'driver_info.rating'),
        memReputation: r3eDrvNum(buf, b, 'driver_info.reputation'),
        deltaFront: view.timeDeltaFront,
        deltaBehind: view.timeDeltaBehind,
        penDriveThrough: r3eDrvNum(buf, b, 'penalties.drive_through'),
        penStopGo: r3eDrvNum(buf, b, 'penalties.stop_and_go'),
        penPitStop: r3eDrvNum(buf, b, 'penalties.pit_stop'),
        penTime: r3eDrvNum(buf, b, 'penalties.time_deduction'),
        penSlowDown: r3eDrvNum(buf, b, 'penalties.slow_down'),
      });
    }
    return out;
  }

  /** Builds the frame. Public for the replay test; may throw (poll catches). */
  public buildFrame(buf: Buffer, driversAt: number, driverSize: number, nowMs: number): TelemetryFrame {
    /* --- session ------------------------------------------------------------ */
    const gameModeRaw = r3eNum(buf, 'game_mode');
    const gameMode: R3eGameMode = GAME_MODES[gameModeRaw] ?? 'unknown';
    const sessionTypeRaw = r3eNum(buf, 'session_type');
    const sessionType = mapR3eSessionType(sessionTypeRaw, gameMode);
    const isRace = sessionType === 'race';
    const phaseRaw = r3eNum(buf, 'session_phase');
    const phase = mapR3ePhase(phaseRaw);
    const iteration = r3eNum(buf, 'session_iteration');
    const trackId = r3eNum(buf, 'track_id');
    const layoutId = r3eNum(buf, 'layout_id');
    const layoutLength = or(r3eNum(buf, 'layout_length'), 0);
    const trackName = r3eStr(buf, 'track_name') || this.data.trackName(trackId) || 'Unknown';
    const layoutName = r3eStr(buf, 'layout_name') || this.data.layoutName(layoutId) || '';
    const inReplay = r3eNum(buf, 'game_in_replay') === 1;
    const inMenus = r3eNum(buf, 'game_in_menus') === 1;
    const paused = r3eNum(buf, 'game_paused') === 1;
    const inGarage = r3eNum(buf, 'game_player_in_garage') === 1;
    const lengthFormat = r3eNum(buf, 'session_length_format');
    const timeRemainingRaw = r3eNum(buf, 'session_time_remaining');
    const durationRaw = r3eNum(buf, 'session_time_duration');
    const playerLapsRaw = r3eNum(buf, 'completed_laps');

    const base = `r3e|${trackId}|${layoutId}|${gameModeRaw}|${sessionTypeRaw}|${iteration}`;
    if (this.updateSessionKey(base, playerLapsRaw, timeRemainingRaw, phaseRaw)) this.resetSession();
    if (layoutLength > 0 && this.profile.length !== layoutLength) this.profile.reset(layoutLength);
    const key = this.sessionKey;

    const sectorStarts: [number, number, number] = [
      or(r3eNum(buf, 'sector_start_factors.sector1'), 0),
      or(r3eNum(buf, 'sector_start_factors.sector2'), 1 / 3),
      or(r3eNum(buf, 'sector_start_factors.sector3'), 2 / 3),
    ];
    const sessionView: R3eSessionView = {
      gameMode,
      sessionType: sessionType === 'qualifying' ? 'qualify' : sessionType === 'testday' ? 'practice' : sessionType,
      sessionIteration: iteration,
      sessionKey: key,
      trackId,
      layoutId,
      trackName,
      layoutName,
      layoutLength,
      sectorStarts,
      ...(() => {
        // Only what the sim said, never the thirds `sectorStarts` falls back to.
        const lines = cleanSectorFractions([
          r3eNum(buf, 'sector_start_factors.sector2'),
          r3eNum(buf, 'sector_start_factors.sector3'),
        ]);
        return lines.length === 2 ? { sectorLines: lines } : {};
      })(),
      inMenus,
      inReplay,
      paused,
    };

    /* --- cars --------------------------------------------------------------- */
    const playerSlot = r3eNum(buf, 'vehicle_info.slot_id');
    const playerName = r3eStr(buf, 'player_name');
    const controlType = r3eNum(buf, 'control_type');
    const all = this.readDrivers(buf, driversAt, driverSize, r3eNum(buf, 'num_cars'), playerSlot);
    // The Leaderboard Challenge's ghost: user -1, the player's own name.
    const isGhost = (r: CarRow): boolean =>
      !r.view.isPlayer &&
      r.view.userId === -1 &&
      (gameMode === 'leaderboardChallenge' || (r.view.speed === 0 && r.view.name === playerName));
    const rows = all.filter((r) => !isGhost(r));
    rows.sort((a, b) => {
      const pa = a.view.place > 0 ? a.view.place : 1e6;
      const pb = b.view.place > 0 ? b.view.place : 1e6;
      return pa !== pb ? pa - pb : a.view.slotId - b.view.slotId;
    });
    const drivers = rows.map((r) => r.view);
    const playerRow = rows.find((r) => r.view.isPlayer);
    // Whose car is in focus. vehicle_info follows the FOCUSED car: spectating
    // in multiplayer switches it to another driver (control_type 2 = remote,
    // game_in_menus 1, sim time 0). In a race the game itself drives OUR car
    // down the pit lane (control_type 1 = AI) — still our car, still our in-lap.
    // So: our car is the one carrying our user id, learned while control_type
    // is 0/1; slot alone is trusted only until that id is known.
    const focusUserId = r3eNum(buf, 'vehicle_info.user_id');
    const ourControl = (controlType === CONTROL.player || controlType === CONTROL.ai) && !inReplay;
    if (ourControl && focusUserId > 0) this.ownUserId = focusUserId;
    const ownIsFocus = ourControl && (this.ownUserId <= 0 || focusUserId <= 0 || focusUserId === this.ownUserId);
    const driving = ownIsFocus && !inMenus && !inGarage;
    const isOwnCar = (v: R3eDriverView): boolean =>
      this.ownUserId > 0 && v.userId > 0 ? v.userId === this.ownUserId : v.isPlayer && ownIsFocus;

    /* --- player view ------------------------------------------------------- */
    const simTime = or(r3eNum(buf, 'player.game_simulation_time'), NaN);
    const lapDist = or(r3eNum(buf, 'lap_distance'), -1);
    const lapFrac = or(r3eNum(buf, 'lap_distance_fraction'), -1);
    const lapCurRaw = r3eNum(buf, 'lap_time_current_self');
    // RaceRoom blanks the current lap time once a lap is cut; our own clock
    // from the line crossing keeps the readout alive.
    if (playerLapsRaw !== this.lapStartLaps) {
      if (this.lapStartLaps >= 0 && playerLapsRaw === this.lapStartLaps + 1 && fin(simTime)) this.lapStartSim = simTime;
      else this.lapStartSim = NaN;
      this.lapStartLaps = playerLapsRaw;
    }
    if (fin(lapCurRaw) && lapCurRaw >= 0 && fin(simTime)) this.lapStartSim = simTime - lapCurRaw;
    const lapCurrent =
      fin(lapCurRaw) && lapCurRaw >= 0 ? lapCurRaw : fin(this.lapStartSim) && fin(simTime) ? simTime - this.lapStartSim : -1;
    const lapBest = r3eNum(buf, 'lap_time_best_self');
    const lapPrev = r3eNum(buf, 'lap_time_previous_self');
    const deltaBestSelf = r3eNum(buf, 'time_delta_best_self');
    const speedMs = or(r3eNum(buf, 'car_speed'), 0);
    const gear = r3eNum(buf, 'gear');
    const rps = r3eNum(buf, 'engine_rps');
    const maxRps = r3eNum(buf, 'max_engine_rps');
    const fuelLeft = r3eNum(buf, 'fuel_left');
    const incidentPoints = r3eNum(buf, 'incident_points');
    const maxIncidents = r3eNum(buf, 'max_incident_points');
    const cutWarnings = r3eNum(buf, 'cut_track_warnings');
    const inPitlane = r3eNum(buf, 'in_pitlane') === 1;
    const playerUserId = r3eNum(buf, 'vehicle_info.user_id');
    const playerClassId = r3eNum(buf, 'vehicle_info.class_id');
    const playerModelId = r3eNum(buf, 'vehicle_info.model_id');
    const pedals = driving ? this.readPedals(buf, nowMs) : { throttle: 0, brake: 0, clutch: 0, steer: 0 };
    // Read once, here, so the lap trace carries the same g the frame does.
    const motion = driving ? readMotion(buf) : undefined;
    const steerRangeDeg = r3eNum(buf, 'steer_wheel_range_degrees');

    const playerView: R3ePlayerView = {
      slotId: playerSlot,
      userId: fin(playerUserId) ? playerUserId : -1,
      classId: playerClassId,
      simTime: or(simTime, 0),
      lapDistance: lapDist,
      lapFraction: lapFrac,
      completedLaps: playerLapsRaw,
      lapTimeCurrent: fin(lapCurRaw) ? lapCurRaw : -1,
      currentLapValid: r3eNum(buf, 'current_lap_valid') === 1,
      sectorCurrentCum: [0, 1, 2].map((i) => or(r3eNum(buf, 'sector_time_current_self', i), -1)) as [number, number, number],
      sectorPreviousCum: [0, 1, 2].map((i) => or(r3eNum(buf, 'sector_time_previous_self', i), -1)) as [number, number, number],
      lapTimePrevious: or(lapPrev, -1),
      lapTimeBest: or(lapBest, -1),
      timeDeltaBestSelf: or(deltaBestSelf, -1000),
      x: or(r3eNum(buf, 'player.position.x'), 0),
      y: or(r3eNum(buf, 'player.position.y'), 0),
      z: or(r3eNum(buf, 'player.position.z'), 0),
      yaw: or(r3eNum(buf, 'player.orientation.y'), 0),
      speedMs,
      throttle: pedals.throttle,
      brake: pedals.brake,
      clutch: pedals.clutch,
      steer: pedals.steer,
      gear: fin(gear) && gear >= -1 ? gear : 0,
      rpm: fin(rps) && rps > 0 ? rps * RPS_TO_RPM : 0,
      inPitlane,
      fuelLeft: or(fuelLeft, -1),
      incidentPoints: or(incidentPoints, -1),
      // The coaching channels of the lap trace (r3eLaps.ts).
      ...(motion ? { latG: motion.latG, lonG: motion.lonG } : {}),
      ...(pedals.abs !== undefined ? { abs: pedals.abs } : {}),
      ...(pedals.tc !== undefined ? { tc: pedals.tc } : {}),
      ...(fin(steerRangeDeg) && steerRangeDeg > 0 ? { steerRangeDeg: Math.round(steerRangeDeg) } : {}),
    };

    /* --- modules ------------------------------------------------------------ */
    const playerDriver = playerRow?.view;
    const mr = this.mapRadar.update({
      session: sessionView,
      drivers,
      ...(driving && playerDriver ? { player: playerDriver } : {}),
      nowMs,
    });
    const lapOut = driving
      ? this.laps.update({
          session: sessionView,
          player: playerView,
          carName: this.data.carName(playerModelId) ?? r3eStr(buf, 'vehicle_info.name'),
          className: this.data.className(playerClassId) ?? `Class ${playerClassId}`,
          nowMs,
        })
      : {};
    const rk: R3eRankedOutput = this.ranked.update({
      session: sessionView,
      drivers,
      userId: playerView.userId,
      classId: playerClassId,
      incidentPoints: playerView.incidentPoints,
      ...(fin(lapBest) && lapBest > 0 ? { sessionBestMs: Math.round(lapBest * 1000) } : {}),
      nowMs,
    });

    /* --- standings ---------------------------------------------------------- */
    const avg = this.paceAvg.update(
      rows.map((r) => ({
        slotId: r.view.slotId,
        lapsCompleted: Math.max(0, r.view.completedLaps),
        lastLapSec: r.view.lastLapMs !== undefined ? r.view.lastLapMs / 1000 : UNKNOWN_VALUE,
        inPit: r.view.inPitlane,
        driverName: r.view.name,
      })),
      key,
    );
    const leader = rows[0];
    const leaderBest = leader?.view.bestLapMs;
    const raceGaps = isRace ? raceGapsToLeader(rows) : null;

    const prog = new Map<number, number>();
    for (const r of rows) prog.set(r.view.slotId, this.progress(r.view));
    const leaderProg = leader ? (prog.get(leader.view.slotId) as number) : 0;
    const standings: StandingEntry[] = rows.map((r, n) => {
      const v = r.view;
      const lapsBehind = isRace && leader ? Math.max(0, Math.floor(leaderProg - (prog.get(v.slotId) as number) + 1e-6)) : 0;
      let gapToLeader: number = UNKNOWN_VALUE;
      if (n === 0) gapToLeader = 0;
      else if (isRace) gapToLeader = raceGaps?.get(v.slotId) ?? UNKNOWN_VALUE;
      else if (v.bestLapMs !== undefined && leaderBest !== undefined) gapToLeader = round3((v.bestLapMs - leaderBest) / 1000);
      const pa = avg.get(v.slotId);
      const compound = r3eCompound(r.tyreType, r.tyreSubtype);
      const pens = penaltyCount(r);
      const retired = v.finishStatus === FINISH.dnf || v.finishStatus === FINISH.dns || v.finishStatus === FINISH.dq;
      // The game's own driver_info values first — RaceRoom fills them for
      // every driver in ranked multiplayer (§1a race findings); the ranked
      // module's web profile fills the gaps (LBC, unrated / -1 drivers).
      const rating = memRating(r) ?? (v.userId > 0 ? rk.ratings.get(v.userId) : undefined);
      const rDelta = v.userId > 0 ? rk.ratingDelta.get(v.userId) : undefined;
      const sector = r.sector === 0 ? 3 : r.sector;
      const row: StandingEntry = {
        slotId: v.slotId,
        position: n + 1,
        driverName: v.name || `#${v.carNumber}`,
        ...(v.carNumber >= 0 ? { carNumber: String(v.carNumber) } : {}),
        ...(this.data.className(v.classId) ? { carClass: (this.data.className(v.classId) as string).trim() } : {}),
        gapToLeaderSec: gapToLeader,
        gapToAheadSec: UNKNOWN_VALUE,
        lapsBehind,
        bestLapSec: v.bestLapMs !== undefined ? round3(v.bestLapMs / 1000) : UNKNOWN_VALUE,
        lastLapSec: v.lastLapMs !== undefined ? round3(v.lastLapMs / 1000) : UNKNOWN_VALUE,
        ...(v.lastLapMs !== undefined && r.prevS1 > 0 && r.prevS2 > 0
          ? { lastSector1Sec: round3(r.prevS1), lastSector2Sec: round3(r.prevS2) }
          : {}),
        ...(pa ? { avg5Sec: round3(pa.avgSec), avg5Laps: pa.laps } : {}),
        lapsCompleted: Math.max(0, v.completedLaps),
        ...(v.lapFraction >= 0 && v.lapFraction <= 1 ? { lapFraction: Math.round(v.lapFraction * 10000) / 10000 } : {}),
        speedMps: round2(v.speed),
        ...(sector === 1 || sector === 2 || sector === 3 ? { sector: sector as 1 | 2 | 3 } : {}),
        inPit: v.inPitlane,
        ...(retired ? { retired: true } : {}),
        ...(!retired && pens.count > 0 ? { penalties: pens.count, ...(pens.kind ? { penaltyKind: pens.kind } : {}) } : {}),
        pitStops: v.numPitstops >= 0 ? v.numPitstops : 0,
        ...(compound ? { tyreCompound: compound } : {}),
        isPlayer: v.isPlayer,
        ...(isOwnCar(v) ? { isOwn: true } : {}),
        ...(rating ? { r3eRating: rating.rating, r3eReputation: rating.reputation } : {}),
        ...(rDelta !== undefined ? { r3eRatingDelta: round1(rDelta) } : {}),
        ...(v.isPlayer && rk.reputationDelta !== undefined ? { r3eReputationDelta: round1(rk.reputationDelta) } : {}),
      };
      return row;
    });
    for (let n = 1; n < standings.length; n++) {
      const a = standings[n - 1] as StandingEntry;
      const b = standings[n] as StandingEntry;
      if (a.gapToLeaderSec !== UNKNOWN_VALUE && b.gapToLeaderSec !== UNKNOWN_VALUE) {
        b.gapToAheadSec = round3(Math.max(0, b.gapToLeaderSec - a.gapToLeaderSec));
      }
    }
    if (standings[0]) standings[0].gapToAheadSec = 0;
    assignClassPositions(standings);

    /* --- finish latch ------------------------------------------------------- */
    for (const s of standings) {
      const r = rows.find((x) => x.view.slotId === s.slotId);
      if (r && r.view.finishStatus === FINISH.finished && !this.finishLatch.has(s.slotId)) {
        this.finishLatch.set(s.slotId, {
          pos: s.position,
          ...(s.classPosition !== undefined ? { cls: s.classPosition } : {}),
        });
      }
    }

    /* --- relative ----------------------------------------------------------- */
    const refLap =
      lapBest > 0 ? lapBest : leaderBest !== undefined ? leaderBest / 1000 : layoutLength > 0 ? layoutLength / 40 : 90;
    if (driving) this.profile.update(lapDist, lapCurrent, playerLapsRaw, or(lapPrev, -1));
    const relative = playerRow ? this.buildRelative(rows, playerRow, standings, isRace, refLap, nowMs, prog) : [];
    copyClassPositions(standings, relative);

    /* --- session block ------------------------------------------------------ */
    const playerStanding = standings.find((s) => s.isPlayer);
    const timed = lengthFormat === LENGTH.time || lengthFormat === LENGTH.timeAndLap;
    // After the flag the struct's clock counts the post-race period; the race's own clock is out.
    const timeRemainingSec =
      timed && phase === 'checkered'
        ? 0
        : timed && fin(timeRemainingRaw) && timeRemainingRaw >= 0
          ? round1(timeRemainingRaw)
          : UNKNOWN_VALUE;
    const numberOfLaps = r3eNum(buf, 'number_of_laps');
    const totalLaps = lengthFormat === LENGTH.laps && numberOfLaps > 0 ? numberOfLaps : 0;
    // The last lap, from the clock / lap count. NOT from flags.white: in the
    // ranked race capture RaceRoom raised it for seconds at a time mid-race,
    // alongside local yellows (a slow car ahead), nowhere near the end.
    const leaderLaps = standings[0]?.lapsCompleted ?? 0;
    const clockOut = timed && fin(timeRemainingRaw) && timeRemainingRaw <= 0 && phase === 'green';
    if (!clockOut) this.expiryLeaderLaps = -1;
    else if (this.expiryLeaderLaps < 0) this.expiryLeaderLaps = leaderLaps;
    const finalLap =
      isRace &&
      phase === 'green' &&
      ((lengthFormat === LENGTH.time && clockOut) ||
        (lengthFormat === LENGTH.timeAndLap && clockOut && leaderLaps > this.expiryLeaderLaps) ||
        (totalLaps > 0 && leaderLaps >= totalLaps - 1));
    const classLeader = playerStanding?.carClass
      ? standings.find((s) => s.carClass === playerStanding.carClass)
      : standings[0];
    const paceOf = (s: StandingEntry | undefined): number =>
      !s ? -1 : s.avg5Sec !== undefined && s.avg5Sec > 0 ? s.avg5Sec : s.bestLapSec > 0 ? s.bestLapSec : -1;
    const toFlag = predictLapsToFlag({
      totalLaps,
      timeRemainingSec: isRace ? timeRemainingSec : UNKNOWN_VALUE,
      leaderLapsCompleted: standings[0]?.lapsCompleted ?? 0,
      leaderPaceSec: paceOf(standings[0]) > 0 ? paceOf(standings[0]) : refLap,
      paceSec: paceOf(playerStanding) > 0 ? paceOf(playerStanding) : paceOf(classLeader) > 0 ? paceOf(classLeader) : refLap,
    });
    const startLightsRaw = r3eNum(buf, 'start_lights');
    const flagGreen = r3eNum(buf, 'flags.green');
    const flagYellow = r3eNum(buf, 'flags.yellow');
    const flagBlue = r3eNum(buf, 'flags.blue');
    const flagBlack = r3eNum(buf, 'flags.black');
    const flagChequer = r3eNum(buf, 'flags.checkered');
    const flagBw = r3eNum(buf, 'flags.black_and_white');
    const sectorYellow = [0, 1, 2].map((i) => r3eNum(buf, 'flags.sector_yellow', i));
    const flag: FlagState =
      flagChequer === 1 || phase === 'checkered'
        ? 'checkered'
        : flagYellow === 1
          ? 'yellow'
          : finalLap
            ? 'white'
            : flagBlue === 1
              ? 'blue'
              : flagGreen === 1 || phase === 'green'
                ? 'green'
                : 'none';
    const elapsed =
      timed && phase !== 'checkered' && fin(durationRaw) && durationRaw >= 0 && fin(timeRemainingRaw) && timeRemainingRaw >= 0
        ? round2(durationRaw - timeRemainingRaw)
        : undefined;

    /* --- player blocks ------------------------------------------------------ */
    const fuel = this.buildFuel(buf, key, playerSlot, ownIsFocus && !inGarage, {
      lapsCompleted: Math.max(0, playerLapsRaw),
      totalLaps,
      timeRemainingSec,
      lapsToFlag: toFlag.laps,
      isRace,
      inPit: inPitlane,
      lapFraction: lapFrac,
      avgLap: paceOf(playerStanding) > 0 ? paceOf(playerStanding) : refLap,
    });
    const tyres = ownIsFocus ? readTyres(buf) : unknownTyres();
    const damage = ownIsFocus ? readDamage(buf) : undefined;
    const pit = ownIsFocus ? readPit(buf) : undefined;
    const pitWall = ownIsFocus ? this.pitWall.update(buf, key, nowMs, pit, damage) : undefined;
    const trackLimits = ownIsFocus ? this.buildTrackLimits(buf, incidentPoints, maxIncidents, cutWarnings, playerLapsRaw, nowMs) : undefined;
    const finishStatus = r3eNum(buf, 'finish_status');
    const driverFlags: DriverFlagState = {
      checkered: flagChequer === 1,
      white: finalLap && flagChequer !== 1,
      green: flagGreen === 1,
      localYellow: flagYellow === 1,
      caution: false,
      blue: flagBlue === 1,
      debris: false,
      black: flagBlack === 1,
      furled: flagBw > 0,
      meatball: false,
      disqualified: finishStatus === FINISH.dq,
    };
    const finish = this.finishLatch.get(playerSlot);
    const sectorRaw = r3eNum(buf, 'track_sector');
    const sectorNow = sectorRaw === 0 ? 3 : sectorRaw === 1 || sectorRaw === 2 ? sectorRaw : UNKNOWN_VALUE;
    const lapDelta =
      lapOut.lapDelta !== undefined && fin(lapOut.lapDelta)
        ? round3(lapOut.lapDelta)
        : fin(deltaBestSelf) && deltaBestSelf > -999
          ? round3(deltaBestSelf)
          : UNKNOWN_VALUE;

    const r3eInfo: R3eSessionInfo = {
      gameMode,
      ranked: gameMode === 'multiplayerRanked',
      trackId,
      layoutId,
      classId: playerClassId,
      userId: playerView.userId,
      incidentPoints: or(incidentPoints, -1),
      maxIncidentPoints: or(maxIncidents, -1),
      cutTrackWarnings: or(cutWarnings, -1),
      ...(rk.corners !== undefined ? { corners: rk.corners } : {}),
      ...(rk.qualiBoard ? { qualiBoard: rk.qualiBoard } : {}),
      ...(ownIsFocus && !inReplay
        ? { raceControl: this.raceControl.read(buf, { isRace, phase, lengthFormat, totalLaps, refLapSec: refLap, standings, playerSlot }) }
        : {}),
    };

    // Delta bar sector colours: our own car, live, only.
    const sectorMarks = driving ? this.updateSectorMarks(key, playerView, sectorRaw, rows, playerRow) : undefined;

    const maxRpm = fin(maxRps) && maxRps > 0 ? Math.round(maxRps * RPS_TO_RPM) : 8000;
    if (driving && fin(steerRangeDeg) && steerRangeDeg > 0) pedals.steerRangeDeg = Math.round(steerRangeDeg);

    return {
      schemaVersion: TELEMETRY_SCHEMA_VERSION,
      source: 'r3e',
      timestamp: nowMs,
      connected: true,
      session: {
        type: sessionType,
        phase,
        flag,
        track: trackName,
        ...(layoutName ? { trackConfig: layoutName } : {}),
        timeRemainingSec,
        totalLaps,
        lapsRemaining: toFlag.estimated ? toFlag.laps : UNKNOWN_VALUE,
        currentLap: (standings[0]?.lapsCompleted ?? 0) + 1,
        classLeaderLap: classLeader ? classLeader.lapsCompleted + 1 : UNKNOWN_VALUE,
        numCars: standings.length,
        sessionId: key,
        notStarted: isPreGreen(phase),
        scheduledLengthSec: timed && fin(durationRaw) && durationRaw > 0 ? Math.round(durationRaw) : UNKNOWN_VALUE,
        ...(isRace && fin(startLightsRaw) && startLightsRaw >= 0 ? { startLights: { frame: startLightsRaw, total: 5 } } : {}),
        ...(sectorYellow.some((v) => v >= 0)
          ? { sectorFlags: sectorYellow.map((v) => (v === 1 ? 'yellow' : 'none')) as [FlagState, FlagState, FlagState] }
          : {}),
        ...(layoutLength > 0 ? { trackLengthM: round1(layoutLength) } : {}),
        ...(isRace ? { finalLap: finalLap || flagChequer === 1 } : {}),
        onTrack: !inMenus && !inGarage && !inReplay,
        ...(elapsed !== undefined ? { elapsedSec: elapsed } : {}),
        ...(inReplay ? { replay: true as const } : {}),
      },
      player: {
        slotId: playerSlot,
        position: playerStanding?.position ?? or(r3eNum(buf, 'position'), UNKNOWN_VALUE),
        pedals,
        gear: playerView.gear,
        speedKph: Math.round(speedMs * 3.6),
        rpm: Math.round(playerView.rpm),
        maxRpm,
        lap: {
          current: lapCurrent >= 0 ? round3(lapCurrent) : UNKNOWN_VALUE,
          last: timeOrUnknown(lapPrev),
          best: timeOrUnknown(lapBest),
          delta: lapDelta,
          sector: sectorNow,
          ...(sectorMarks ? { sectorMarks } : {}),
        },
        tyres,
        ...(lapOut.paceDeltas ? { paceDeltas: lapOut.paceDeltas } : {}),
        ...(lapOut.ghost ? { ghost: lapOut.ghost } : {}),
        finished: finish !== undefined || finishStatus === FINISH.finished,
        ...(finish ? { finishPosition: finish.pos } : {}),
        ...(finish && finish.cls !== undefined ? { finishClassPosition: finish.cls } : {}),
        ...(motion ? { motion } : {}),
        ...(damage ? { damage } : {}),
        ...(pit ? { pit } : {}),
        ...(pitWall ?? {}),
        flags: driverFlags,
        ...(trackLimits ? { trackLimits } : {}),
      },
      standings,
      relative,
      ...(mr.radar && driving ? { radar: mr.radar } : {}),
      ...(mr.trackMap ? { trackMap: mr.trackMap } : {}),
      weather: neutralWeather(),
      fuel,
      r3e: r3eInfo,
    };
  }

  /* ------------------------------------------------------------------------ */

  /**
   * The relative panel: the nearest three cars each way on the road, ordered
   * furthest-ahead → … → YOU → … → furthest-behind (the LMU order). Gaps come
   * from the player's own distance → time profile ({@link LapProfile}).
   */
  private buildRelative(
    rows: CarRow[],
    me: CarRow,
    standings: StandingEntry[],
    isRace: boolean,
    refLapSec: number,
    nowMs: number,
    prog: Map<number, number>,
  ): RelativeEntry[] {
    const mv = me.view;
    if (!(mv.lapDistance >= 0) || !(mv.lapFraction >= 0)) return [];
    const bySlot = new Map<number, StandingEntry>();
    for (const s of standings) bySlot.set(s.slotId, s);
    const myProgress = prog.get(mv.slotId) ?? Math.max(0, mv.completedLaps) + mv.lapFraction;
    const myPerf = this.data.classPerformance(mv.classId);

    const cand: Array<{ r: CarRow; gap: number; laps: number }> = [];
    for (const r of rows) {
      const v = r.view;
      if (v.isPlayer || !(v.lapDistance >= 0) || !(v.lapFraction >= 0) || v.lapFraction > 1) continue;
      if (v.finishStatus >= FINISH.dnf) continue; // parked for the rest of the session
      let dPct = v.lapFraction - mv.lapFraction;
      if (dPct > 0.5) dPct -= 1;
      else if (dPct < -0.5) dPct += 1;
      const gap = this.profile.gap(mv.lapDistance, v.lapDistance, refLapSec);
      const carProgress = prog.get(v.slotId) ?? Math.max(0, v.completedLaps) + v.lapFraction;
      const laps = isRace ? Math.round(carProgress - myProgress - dPct) : 0;
      cand.push({ r, gap, laps });
    }
    cand.sort((a, b) => b.gap - a.gap);

    if (this.gapHistory.size > rows.length + 8) {
      const live = new Set(rows.map((r) => r.view.slotId));
      for (const k of this.gapHistory.keys()) if (!live.has(k)) this.gapHistory.delete(k);
    }

    const toEntry = (r: CarRow, gap: number, laps: number, isPlayer: boolean): RelativeEntry => {
      const v = r.view;
      const s = bySlot.get(v.slotId);
      const e: RelativeEntry = {
        slotId: v.slotId,
        position: s?.position ?? UNKNOWN_VALUE,
        driverName: s?.driverName ?? v.name,
        ...(s?.carNumber ? { carNumber: s.carNumber } : {}),
        ...(s?.carClass ? { carClass: s.carClass } : {}),
        relativeGapSec: round2(gap),
        lapsDifference: isPlayer ? 0 : laps,
        inPit: v.inPitlane,
        isPlayer,
        ...(s?.penalties ? { penalties: s.penalties } : {}),
        ...(s?.penaltyKind ? { penaltyKind: s.penaltyKind } : {}),
        ...(s?.r3eRating !== undefined ? { r3eRating: s.r3eRating } : {}),
        ...(s?.r3eReputation !== undefined ? { r3eReputation: s.r3eReputation } : {}),
        ...(s?.r3eRatingDelta !== undefined ? { r3eRatingDelta: s.r3eRatingDelta } : {}),
        ...(s?.r3eReputationDelta !== undefined ? { r3eReputationDelta: s.r3eReputationDelta } : {}),
      };
      if (isPlayer) return e;
      // Faster/slower from the classes' PerformanceIndex in r3e-data.json
      // (lower = quicker), and only between different classes.
      const otherPerf = this.data.classPerformance(v.classId);
      const differentClass = v.classId !== mv.classId;
      const faster = differentClass && myPerf !== undefined && otherPerf !== undefined && otherPerf < myPerf;
      const slower = differentClass && myPerf !== undefined && otherPerf !== undefined && otherPerf > myPerf;
      const closing = this.closingRate(v.slotId, gap, nowMs);
      e.isFasterClass = faster;
      e.closingRateSec = closing;
      const traffic = { gapSec: gap, lapsDifference: laps, fasterClass: faster, slowerClass: slower, closingRateSec: closing, inPit: v.inPitlane };
      e.yieldTo = shouldYield(traffic);
      e.trafficAhead = shouldWarnTraffic(traffic);
      return e;
    };

    const ahead = cand.filter((c) => c.gap > 0).slice(-3);
    const behind = cand.filter((c) => c.gap <= 0).slice(0, 3);
    return [
      ...ahead.map((c) => toEntry(c.r, c.gap, c.laps, false)),
      toEntry(me, 0, 0, true),
      ...behind.map((c) => toEntry(c.r, c.gap, c.laps, false)),
    ];
  }

  /** As LMU's: seconds of gap closed per second, over an 800 ms window. */
  private closingRate(slotId: number, gap: number, nowMs: number): number {
    const prev = this.gapHistory.get(slotId);
    if (!prev) {
      this.gapHistory.set(slotId, { gap, at: nowMs, rate: UNKNOWN_VALUE });
      return UNKNOWN_VALUE;
    }
    const dtMs = nowMs - prev.at;
    if (dtMs < CLOSING_WINDOW_MS) return prev.rate;
    const jumped = Math.abs(Math.abs(gap) - Math.abs(prev.gap)) > 10;
    const rate = jumped ? UNKNOWN_VALUE : round2(((Math.abs(prev.gap) - Math.abs(gap)) * 1000) / dtMs);
    this.gapHistory.set(slotId, { gap, at: nowMs, rate });
    return rate;
  }

  /** Driver inputs, plus ABS/TC "currently active" (aid value 5) held 150 ms. */
  private readPedals(buf: Buffer, nowMs: number): TelemetryFrame['player']['pedals'] {
    const pos = (v: number): number => (fin(v) && v >= 0 ? round3(clamp01(v)) : 0);
    const steer = r3eNum(buf, 'steer_input_raw');
    const pedals: TelemetryFrame['player']['pedals'] = {
      throttle: pos(r3eNum(buf, 'throttle')),
      brake: pos(r3eNum(buf, 'brake')),
      clutch: pos(r3eNum(buf, 'clutch')),
      // steer_input_raw is already + = right (capture: −0.86 correlation with
      // the +X-left lateral acceleration).
      steer: fin(steer) ? round3(clamp(steer, -1, 1)) : 0,
    };
    const abs = r3eNum(buf, 'aid_settings.abs');
    const tc = r3eNum(buf, 'aid_settings.tc');
    if (abs === 5) this.absUntilMs = nowMs + 150;
    if (tc === 5) this.tcUntilMs = nowMs + 150;
    // 5 = "active now" is all RaceRoom says — no amount. `abs`/`tc` mean what
    // the aid took off the pedal, so a bare 1 drew a full-height line from 0
    // to 100 on every intervention. Report each at its own pedal's height
    // instead (the iRacing rule, 2026-12-14): the trace shades where the aid
    // worked, sized to the pedal, and the chips light as before.
    if (fin(abs) && abs >= 0) pedals.abs = nowMs < this.absUntilMs ? pedals.brake : 0;
    if (fin(tc) && tc >= 0) pedals.tc = nowMs < this.tcUntilMs ? pedals.throttle : 0;
    return pedals;
  }

  private buildFuel(
    buf: Buffer,
    key: string,
    slot: number,
    own: boolean,
    u: {
      lapsCompleted: number;
      totalLaps: number;
      timeRemainingSec: number;
      lapsToFlag: number;
      isRace: boolean;
      inPit: boolean;
      lapFraction: number;
      avgLap: number;
    },
  ): FuelState {
    const level = r3eNum(buf, 'fuel_left');
    const capRaw = r3eNum(buf, 'fuel_capacity');
    const capacity = fin(capRaw) && capRaw > 0 ? round2(capRaw) : UNKNOWN_VALUE;
    const fuelKey = `${key}|${slot}`;
    if (fuelKey !== this.fuelKey) {
      this.fuelKey = fuelKey;
      this.fuel.reset();
    }
    if (!own || !fin(level) || level < 0) return unknownFuel(capacity);
    if (r3eFuelUseOff(buf)) return r3eFuelUseOffState(level, capacity);
    // RaceRoom's own estimate ("estimation when not enough data, then max
    // recorded per lap") is the prior until a lap is measured here.
    const simPerLap = r3eNum(buf, 'fuel_per_lap');
    this.fuel.seedPerLap(fin(simPerLap) && simPerLap > 0 ? simPerLap : 0);
    return withR3eFuelUse(buf, this.fuel.update({
      currentFuelLiters: level,
      capacityLiters: capacity,
      lapsCompleted: u.lapsCompleted,
      totalRaceLaps: u.totalLaps,
      timeRemainingSec: u.timeRemainingSec,
      avgLapTimeSec: u.avgLap > 0 ? u.avgLap : 90,
      lapsToFlag: u.lapsToFlag,
      isRace: u.isRace,
      inPit: u.inPit,
      ...(u.lapFraction >= 0 && u.lapFraction <= 1 ? { lapFraction: u.lapFraction } : {}),
    }));
  }

  /**
   * The Track Limits block from RaceRoom's own numbers: incident points (the
   * ranked/multiplayer sanction count, against `max_incident_points`) where the
   * session tracks them, else the cut-track warning count (offline / the
   * Leaderboard Challenge, where incident points read -1). Penalties pending
   * from `num_penalties`, named from the `penalties` block.
   */
  private buildTrackLimits(
    buf: Buffer,
    incidents: number,
    maxIncidents: number,
    cuts: number,
    lap: number,
    nowMs: number,
  ): TrackLimitsState | undefined {
    const useIncidents = fin(incidents) && incidents >= 0;
    const count = useIncidents ? incidents : fin(cuts) && cuts >= 0 ? cuts : NaN;
    if (!fin(count)) return undefined;
    if (this.incCount >= 0 && count > this.incCount) {
      this.incCharges.unshift(count - this.incCount);
      this.incLaps.unshift(lap + 1);
      this.incCharges.length = Math.min(this.incCharges.length, INCIDENT_HISTORY);
      this.incLaps.length = Math.min(this.incLaps.length, INCIDENT_HISTORY);
      this.incEvents++;
      this.incAt = nowMs;
    } else if (this.incCount >= 0 && count < this.incCount) {
      this.incCharges = [];
      this.incLaps = [];
      this.incEvents = 0;
      this.incAt = 0;
    }
    this.incCount = count;

    const numPen = r3eNum(buf, 'num_penalties');
    const pens = fin(numPen) && numPen >= 0 ? numPen : UNKNOWN_VALUE;
    if (pens !== UNKNOWN_VALUE) {
      if (this.penCount >= 0 && pens > this.penCount) this.penAt = nowMs;
      if (this.penCount >= 0 && pens < this.penCount) this.penServedAt = nowMs;
      this.penCount = pens;
    }
    const named = pens > 0 ? penaltySummary(buf, pens) : undefined;
    const limit = useIncidents && fin(maxIncidents) && maxIncidents > 0 ? maxIncidents : 0;
    const validState = r3eNum(buf, 'current_lap_valid');
    return {
      points: count,
      pointsLimit: limit,
      pointsLimitEnforced: limit > 0,
      charges: this.incCharges.slice(),
      charged: this.incEvents,
      chargedLaps: this.incLaps.slice(),
      msSinceCharge: this.incAt > 0 ? nowMs - this.incAt : UNKNOWN_VALUE,
      penalties: pens,
      msSincePenalty: this.penAt > 0 ? nowMs - this.penAt : UNKNOWN_VALUE,
      msSinceServed: this.penServedAt > 0 ? nowMs - this.penServedAt : UNKNOWN_VALUE,
      ...(named ? { penaltyType: named.type, ...(named.complete ? { penaltyTypeComplete: true } : {}) } : {}),
      ...(r3eNum(buf, 'finish_status') === FINISH.dq ? { disqualified: true } : {}),
      ...(validState === 0 || validState === 1 ? { lapValid: validState === 1 } : {}),
    };
  }
}

/* -------------------------------------------------------------------------- */
/*  Race gaps                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Gap to the leader for every car on the lead lap, by chaining each car's
 * `time_delta_front` (seconds to the car placed directly ahead) down the
 * order. A car whose own link is missing (-1), or that sits behind such a car,
 * gets no gap: one unknown link makes every gap below it a guess.
 */
export function raceGapsToLeader(rows: ReadonlyArray<{ view: R3eDriverView; deltaFront: number }>): Map<number, number> {
  const out = new Map<number, number>();
  let acc = 0;
  let chain = true;
  rows.forEach((r, n) => {
    if (n === 0) {
      out.set(r.view.slotId, 0);
      return;
    }
    // A retired car keeps its slot (parked, frozen fraction) with garbage
    // deltas — 195 s, 255 s, -2.7 s in the race capture: no gap from there on.
    const retired = r.view.finishStatus === FINISH.dnf || r.view.finishStatus === FINISH.dns || r.view.finishStatus === FINISH.dq;
    if (!chain || retired || !(r.deltaFront >= 0)) {
      chain = false;
      return;
    }
    acc += r.deltaFront;
    out.set(r.view.slotId, round3(acc));
  });
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Block readers                                                             */
/* -------------------------------------------------------------------------- */

/** Pending penalties on a car (each `penalties.*` is -1 when none is pending). */
function penaltyCount(r: CarRow): { count: number; kind?: 'drive-through' | 'stop-go' } {
  const on = (v: number): boolean => fin(v) && v >= 0;
  const list = [r.penDriveThrough, r.penStopGo, r.penPitStop, r.penTime, r.penSlowDown].filter(on);
  const count = list.length;
  if (count === 0) return { count: 0 };
  if (count === 1 && on(r.penDriveThrough)) return { count, kind: 'drive-through' };
  if (count === 1 && on(r.penStopGo)) return { count, kind: 'stop-go' };
  return { count };
}

/**
 * Every outstanding penalty, named, in the order a driver must act on them.
 * `penalties.*` is -1 when none is pending, else the penalty's own time: a
 * drive-through 0, a stop-and-go the seconds to stand, a slow-down the seconds
 * STILL TO GIVE BACK (1.0 → 0 while slower than RaceRoom's reference — it took
 * 45 s to clear in the 2026-12-08 ranked race with nothing on screen saying
 * so), a time deduction its seconds.
 *
 * `complete` when the labels name every penalty `num_penalties` counts, so the
 * widget must not prefix a count: a drive-through plus a slow-down used to
 * read "2× DRIVE THROUGH". Two of a KIND (the count above the named kinds)
 * stays incomplete and keeps the "2×" prefix; two kinds we cannot pair with
 * the count name nothing (the type is never guessed).
 */
export function penaltySummary(buf: Buffer, count: number): { type: string; complete: boolean } | undefined {
  const val = (k: 'penalties.drive_through' | 'penalties.stop_and_go' | 'penalties.pit_stop' | 'penalties.time_deduction' | 'penalties.slow_down'): number => {
    const v = r3eNum(buf, k);
    return fin(v) && v >= 0 ? v : -1;
  };
  const sd = val('penalties.slow_down');
  const dt = val('penalties.drive_through');
  const sg = val('penalties.stop_and_go');
  const ps = val('penalties.pit_stop');
  const td = val('penalties.time_deduction');
  const long: string[] = [];
  const short: string[] = [];
  if (sd >= 0) {
    const s = `GIVE BACK ${(Math.ceil(sd * 10) / 10).toFixed(1)}s`;
    long.push(s);
    short.push(s);
  }
  if (dt >= 0) {
    long.push('DRIVE THROUGH');
    short.push('DT');
  }
  if (sg >= 0) {
    long.push(sg > 0 ? `STOP/GO ${Math.round(sg)}s` : 'STOP/GO');
    short.push(sg > 0 ? `SG ${Math.round(sg)}s` : 'SG');
  }
  if (ps >= 0) {
    long.push('PIT STOP');
    short.push('PIT STOP');
  }
  if (td >= 0) {
    long.push(td > 0 ? `+${Math.round(td)}s TIME` : 'TIME PENALTY');
    short.push(td > 0 ? `+${Math.round(td)}s` : 'TIME');
  }
  if (!long.length) return undefined;
  if (long.length === 1) return { type: long[0]!, complete: !(count > 1) };
  if (long.length === count) return { type: short.join(' + '), complete: true };
  return undefined;
}

/**
 * The four tyres, live. `current_temp[0..2]` is left/centre/right across the
 * tread as seen from the driver's seat, so on the LEFT tyres index 0 is the
 * outer shoulder and on the RIGHT tyres the inner one (the iRacing convention;
 * not yet confirmed against a camber change on R3E).
 */
function readTyres(buf: Buffer): TyreSet {
  const subF = r3eNum(buf, 'tire_subtype_front');
  const subR = r3eNum(buf, 'tire_subtype_rear');
  const typeF = r3eNum(buf, 'tire_type_front');
  const typeR = r3eNum(buf, 'tire_type_rear');
  const one = (i: 0 | 1 | 2 | 3): TyreState => {
    const key = `tire_temp[${i}].current_temp` as const;
    const l = r3eNum(buf, key, 0);
    const m = r3eNum(buf, key, 1);
    const r = r3eNum(buf, key, 2);
    const right = i === 1 || i === 3;
    const haveT = [l, m, r].every((v) => fin(v) && v > -1);
    const opt = r3eNum(buf, `tire_temp[${i}].optimal_temp` as const);
    const press = r3eNum(buf, 'tire_pressure', i);
    const wear = r3eNum(buf, 'tire_wear', i);
    const brake = r3eNum(buf, `brake_temp[${i}].current_temp` as const);
    const compound = i < 2 ? r3eCompound(typeF, subF) : r3eCompound(typeR, subR);
    return {
      tempC: haveT ? round1((l + m + r) / 3) : UNKNOWN_VALUE,
      ...(haveT ? { innerC: round1(right ? l : r), middleC: round1(m), outerC: round1(right ? r : l) } : {}),
      ...(fin(opt) && opt > 0 ? { optimalTempC: round1(opt) } : {}),
      ...(fin(press) && press > 0 ? { pressureKpa: round1(press) } : {}),
      ...(fin(brake) && brake > -1 ? { brakeTempC: round1(brake) } : {}),
      wear: fin(wear) && wear >= 0 ? round3(clamp01(wear)) : UNKNOWN_VALUE,
      ...(compound ? { compound } : {}),
    };
  };
  return { frontLeft: one(0), frontRight: one(1), rearLeft: one(2), rearRight: one(3) };
}

function unknownTyres(): TyreSet {
  const t = (): TyreState => ({ tempC: UNKNOWN_VALUE, wear: UNKNOWN_VALUE });
  return { frontLeft: t(), frontRight: t(), rearLeft: t(), rearRight: t() };
}

function unknownFuel(capacity: number): FuelState {
  return {
    levelLiters: UNKNOWN_VALUE,
    capacityLiters: capacity,
    perLapAvgLiters: UNKNOWN_VALUE,
    lapsRemaining: UNKNOWN_VALUE,
    lapsToFinish: UNKNOWN_VALUE,
    fuelToFinishLiters: UNKNOWN_VALUE,
    fuelDeltaLiters: UNKNOWN_VALUE,
    refuelToFinishLiters: UNKNOWN_VALUE,
  };
}

/** RaceRoom publishes no weather: neutral, temperatures unknown. */
function neutralWeather(): WeatherState {
  return {
    trackTempC: UNKNOWN_VALUE,
    ambientTempC: UNKNOWN_VALUE,
    rainIntensity: 0,
    trackWetness: 0,
    forecast: [{ minutesAhead: 0, rainChance: 0, rainIntensity: 0, trackTempC: UNKNOWN_VALUE, sky: 'clear' }],
  };
}

/**
 * A RaceRoom yaw (radians) as the contract's heading in degrees: 0 = nose
 * along world +Z, +90 = along +X, in (−180, 180]. Exported for the tests.
 */
export function r3eHeadingDeg(yawRad: number): number {
  let h = yawRad * DEG + 180;
  h = ((h % 360) + 360) % 360;
  return h > 180 ? h - 360 : h;
}

/** The motion block; axis conventions in the module note. */
function readMotion(buf: Buffer): MotionState | undefined {
  const ax = r3eNum(buf, 'player.local_acceleration.x');
  const ay = r3eNum(buf, 'player.local_acceleration.y');
  const az = r3eNum(buf, 'player.local_acceleration.z');
  const vx = r3eNum(buf, 'player.local_velocity.x');
  const vz = r3eNum(buf, 'player.local_velocity.z');
  if (![ax, ay, az, vx, vz].every(fin)) return undefined;
  const speedMs = Math.hypot(vx, vz);
  return {
    latG: round3(-ax / G),
    lonG: round3(az / G),
    vertG: round3(ay / G),
    yawRate: round3(or(r3eNum(buf, 'player.local_angular_velocity.y'), 0)),
    pitchRate: round3(or(r3eNum(buf, 'player.local_angular_velocity.x'), 0)),
    rollRate: round3(-or(r3eNum(buf, 'player.local_angular_velocity.z'), 0)),
    pitch: round2(or(r3eNum(buf, 'player.orientation.x'), 0) * DEG),
    roll: round2(-or(r3eNum(buf, 'player.orientation.z'), 0) * DEG),
    // The contract's heading: 0 = nose along world +Z, +90 = along +X (what
    // Ghost HUD's camera turns by, ghost-geom.js). RaceRoom's yaw points the
    // nose along (−sin yaw, −cos yaw) (r3eMapRadar.ts `r3eForward`), half a
    // turn from that — so add 180°, wrapped to (−180, 180].
    heading: round1(r3eHeadingDeg(or(r3eNum(buf, 'player.orientation.y'), 0))),
    // + = travelling to the RIGHT of the nose; +X is left, −Z forward.
    slipAngle: speedMs > 2 ? round2(Math.atan2(-vx, -vz) * DEG) : 0,
    speedMs: round2(speedMs),
  };
}

/**
 * Damage from `car_damage`: component HEALTH 0..1 (1 = intact), -1 when the
 * session runs without damage — then the block is omitted. RaceRoom has one
 * suspension figure for the whole car, so all four corners carry it.
 */
function readDamage(buf: Buffer): DamageState | undefined {
  const engine = r3eNum(buf, 'car_damage.engine');
  const trans = r3eNum(buf, 'car_damage.transmission');
  const aeroH = r3eNum(buf, 'car_damage.aerodynamics');
  const suspH = r3eNum(buf, 'car_damage.suspension');
  const sev = (h: number): number => (fin(h) && h >= 0 ? round3(clamp01(1 - h)) : 0);
  if (![engine, trans, aeroH, suspH].some((v) => fin(v) && v >= 0)) return undefined;
  const aero = sev(aeroH);
  const susp = sev(suspH);
  const worst = Math.max(aero, susp, sev(engine), sev(trans));
  const g = damageGrade(susp);
  return {
    aero,
    suspension: [susp, susp, susp, susp],
    brakeThicknessMm: [UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE],
    partsDetached: UNKNOWN_VALUE,
    worst,
    hasDamage: damageGrade(worst) !== 'none',
    grades: { aero: damageGrade(aero), suspension: [g, g, g, g] },
    repairSeconds: UNKNOWN_VALUE,
    repairBodySeconds: UNKNOWN_VALUE,
    repairSelection: 'unavailable',
    repairOptions: [],
    tyreChangeSeconds: UNKNOWN_VALUE,
    tyreCornersSelected: 0,
    stopLengthSeconds: UNKNOWN_VALUE,
    randomDelayMaxSeconds: UNKNOWN_VALUE,
  };
}

/** `pit_state` (0 none, 1 requested, 2 entering, 3 stopped, 4 exiting) + the crew clock. */
function readPit(buf: Buffer): PitState | undefined {
  const state = r3eNum(buf, 'pit_state');
  if (!fin(state) || state < 0) return undefined;
  const phases: PitPhase[] = ['none', 'request', 'entering', 'stopped', 'exiting'];
  const phase = phases[state] ?? 'none';
  const action = r3eNum(buf, 'pit_action');
  const working = phase === 'stopped' && fin(action) && action > 1;
  const elapsed = r3eNum(buf, 'pit_elapsed_time');
  const total = r3eNum(buf, 'pit_total_duration');
  const limiter = r3eNum(buf, 'pit_limiter');
  return {
    phase,
    working,
    elapsedSec: working && fin(elapsed) && elapsed >= 0 ? round1(elapsed) : UNKNOWN_VALUE,
    plannedSec: working && fin(total) && total > 0 ? round1(total) : UNKNOWN_VALUE,
    slackSec: UNKNOWN_VALUE,
    ...(limiter === 0 || limiter === 1 ? { limiterOn: limiter === 1 } : {}),
  };
}

/* -------------------------------------------------------------------------- */
/*  Demo provider                                                              */
/* -------------------------------------------------------------------------- */

export { R3eDemoProvider } from './r3eDemo';
