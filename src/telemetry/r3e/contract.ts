/**
 * @file src/telemetry/r3e/contract.ts
 * @module telemetry/r3e/contract
 *
 * The seams between the RaceRoom builders (see docs/r3e-plan.md). The provider
 * (`r3eProvider.ts`) decodes `$R3E` once per poll into the plain views below and
 * hands them to three independent modules:
 *
 * - {@link R3eMapRadarModule} — `r3eMapRadar.ts` (track map + radar from world
 *   positions, which RaceRoom publishes for EVERY car).
 * - {@link R3eLapsModule} — `r3eLaps.ts` (lap log, traces, pace deltas).
 * - {@link R3eRankedModule} — `ranked.ts` (rating/reputation + projections,
 *   Leaderboard-Challenge quali board).
 *
 * Every module is synchronous from the provider's point of view and never
 * throws: network work is started in the background and its result shows up on
 * a later `update`.
 */

import type { GhostReference } from '../ghostReference';
import type { LapAtLine } from '../lmuRestProvider';
import type {
  GhostState,
  PaceDeltas,
  R3eGameMode,
  R3eQualiBoard,
  RadarBlip,
  TrackMapState,
} from '../types';

/** One car, decoded from `all_drivers_data_1[i]` (+ name lookups). */
export interface R3eDriverView {
  /** `driver_info.slot_id` — stable for the session; the key for per-car state. */
  slotId: number;
  /** RaceRoom user id; 0 = AI, -1 = ghost / leaderboard car. */
  userId: number;
  name: string;
  classId: number;
  modelId: number;
  /** Class name from r3e-data.json (`classes[id].Name`), or `Class <id>`. */
  className: string;
  /** Car name from r3e-data.json, or ''. */
  carName: string;
  carNumber: number;
  /** Overall place, 1-based. */
  place: number;
  placeClass: number;
  completedLaps: number;
  /** Metres into the lap. */
  lapDistance: number;
  /** 0..1 into the lap. */
  lapFraction: number;
  /** World position, metres. RaceRoom's ground plane is x/z (y is up). */
  x: number;
  y: number;
  z: number;
  /** Heading, radians (`orientation.y`). */
  yaw: number;
  /** m/s; 0 for ghosts. */
  speed: number;
  inPitlane: boolean;
  /** `r3e_finish_status`: 0 none, 1 finished, 2 DNF, 3 DNQ, 4 DNS, 5 DQ. */
  finishStatus: number;
  /** Current lap still valid (no cut). */
  currentLapValid: boolean;
  /** Best lap ms (`sector_time_best_self[2]` is the cumulative lap), undefined if none. */
  bestLapMs?: number;
  /** Previous lap ms, undefined when none or invalid. */
  lastLapMs?: number;
  /** Seconds to the car ahead / behind on the road in race order (-1 = n/a). */
  timeDeltaFront: number;
  timeDeltaBehind: number;
  numPitstops: number;
  /**
   * `driver_info.rating` / `reputation` as the GAME publishes them — filled
   * per driver in ranked multiplayer (game_mode 6), absent when the struct
   * says -1 (Leaderboard Challenge, unrated drivers). Authoritative over the
   * web profile when present.
   */
  rating?: number;
  reputation?: number;
  /** Car width/length, metres (radar footprints). */
  carWidth: number;
  carLength: number;
  /** `true` for the player's own car (slot_id === vehicle_info.slot_id). */
  isPlayer: boolean;
}

/** Session-level view shared by every module. */
export interface R3eSessionView {
  gameMode: R3eGameMode;
  /** 'practice' | 'qualify' | 'race' | 'warmup' | 'unknown'. */
  sessionType: string;
  /** `session_iteration`, combined with type into a session key. */
  sessionIteration: number;
  /** Stable key for "same session": changes on track/layout/session switch. */
  sessionKey: string;
  trackId: number;
  layoutId: number;
  trackName: string;
  layoutName: string;
  /** Metres. */
  layoutLength: number;
  /** Sector start fractions [s1, s2, s3] (s1 is 0). */
  sectorStarts: [number, number, number];
  /**
   * The two sector lines as RaceRoom itself published them (lap fractions),
   * for the track map. Absent when the sim gave none: {@link sectorStarts}
   * falls back to thirds for the lap timer, and a map never draws a line at a
   * fallback.
   */
  sectorLines?: number[];
  inMenus: boolean;
  inReplay: boolean;
  paused: boolean;
}

/** The player's high-rate inputs, for traces and deltas. */
export interface R3ePlayerView {
  slotId: number;
  userId: number;
  classId: number;
  /** Sim time, seconds (`player.game_simulation_time`, 400 Hz physics). */
  simTime: number;
  lapDistance: number;
  lapFraction: number;
  completedLaps: number;
  /** Current lap time so far, seconds; -1 when the lap is already invalid. */
  lapTimeCurrent: number;
  currentLapValid: boolean;
  /** Sector times of the current lap, CUMULATIVE seconds from lap start (-1 = not yet). */
  sectorCurrentCum: [number, number, number];
  /** Previous lap, cumulative (-1 when invalid / none). */
  sectorPreviousCum: [number, number, number];
  lapTimePrevious: number;
  lapTimeBest: number;
  /** Sim's own delta to personal best, seconds (-1000 when no best yet). */
  timeDeltaBestSelf: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speedMs: number;
  throttle: number;
  brake: number;
  clutch: number;
  steer: number;
  gear: number;
  rpm: number;
  inPitlane: boolean;
  fuelLeft: number;
  incidentPoints: number;
  /**
   * Coaching channels for the lap trace (Practice, driving habits, the coach):
   * lateral / longitudinal acceleration in g as `MotionState` signs them
   * (+lat = toward the car's right), and ABS / TC "intervening now" (0/1, the
   * pedals block's reading). Optional: absent reads as 0, as before.
   */
  latG?: number;
  lonG?: number;
  abs?: number;
  tc?: number;
  /** Steering wheel lock-to-lock range, degrees, when the sim publishes it. */
  steerRangeDeg?: number;
  /** Track wetness is not published by RaceRoom; always 'dry' for boards. */
}

/* ------------------------------------------------------------------ */

export interface R3eMapRadarInput {
  session: R3eSessionView;
  drivers: R3eDriverView[];
  /** The car being driven on this PC, if it is on track and not a replay. */
  player?: R3eDriverView;
  nowMs: number;
}
export interface R3eMapRadarOutput {
  trackMap?: TrackMapState;
  /** Omit when the player is not driving (spectating, replay, menus). */
  radar?: RadarBlip[];
}
export interface R3eMapRadarModule {
  update(input: R3eMapRadarInput): R3eMapRadarOutput;
  reset(): void;
}

export interface R3eLapsInput {
  session: R3eSessionView;
  player: R3ePlayerView;
  /** Car/class names for the lap record. */
  carName: string;
  className: string;
  nowMs: number;
}
export interface R3eLapsOutput {
  paceDeltas?: PaceDeltas;
  /** Live delta to the reference (seconds, +slower), when known. */
  lapDelta?: number;
  /** Ghost HUD / training: the chased lap against the live one (`player.ghost`). */
  ghost?: GhostState;
}
export interface R3eLapsModule {
  update(input: R3eLapsInput): R3eLapsOutput;
  reset(): void;
  /** Whether anything shows Ghost HUD (no ghost is chosen, no lap read, while not). */
  setGhostWanted?(on: boolean): void;
  /** A board lap to chase instead of the own best, or `null`. */
  setGhostReference?(ref: GhostReference | null): void;
  /** Hear each lap of the driven car at the line, with its trace (the live coach). */
  setLapCompleteListener?(fn: ((lap: LapAtLine) => void) | null): void;
}

export interface R3eRankedInput {
  session: R3eSessionView;
  drivers: R3eDriverView[];
  /** Player's user id (-1 unknown). */
  userId: number;
  classId: number;
  incidentPoints: number;
  /** Player's best VALID lap this session, ms. */
  sessionBestMs?: number;
  nowMs: number;
}
export interface R3eRankedOutput {
  /** Keyed by user id. */
  ratings: Map<number, { rating: number; reputation: number; races: number }>;
  /** Projected rating change by user id (ranked races only). */
  ratingDelta: Map<number, number>;
  /** Player's projected reputation change (needs a known corner count). */
  reputationDelta?: number;
  corners?: number;
  qualiBoard?: R3eQualiBoard;
}
export interface R3eRankedModule {
  update(input: R3eRankedInput): R3eRankedOutput;
  reset(): void;
}
