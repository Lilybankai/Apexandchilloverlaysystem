/**
 * @file src/telemetry/r3e/r3eDemo.ts
 * @module telemetry/r3e/r3eDemo
 *
 * The demo feed, dressed as a RaceRoom session — the R3E counterpart of
 * `iracing/irDemo.ts`. The simulator (`simulatorProvider.ts`) produces an
 * LMU-shaped field; in RaceRoom mode the demo has to show what the R3E provider
 * publishes instead:
 *
 *  - `source: 'r3e'` (still `connected: false`, so the DEMO badge stays);
 *  - RaceRoom class names ("DTM 2016", "GTR 3", "GTR 4", "Super Touring"),
 *    every car with a ranked rating (1300–2400) and reputation (50–99), and in
 *    races the projected rating change from the fitted Elo of docs/r3e-plan.md
 *    §2 plus OUR projected reputation change;
 *  - incident points in the Track Limits block against a ranked-style limit;
 *  - `frame.r3e` (multiplayer ranked in a race, the Leaderboard Challenge
 *    otherwise) so the R3E-only widgets have something to draw;
 *  - LMU-only extras removed: Virtual Energy, brand / driver / rank badges,
 *    the LMU MFD, hybrid; and the weather neutral, because RaceRoom publishes
 *    none.
 *
 * Pure: a function of the simulator's frame and its session clock. Every
 * rating is derived from the car's slot, never from a real person.
 */

import {
  UNKNOWN_VALUE,
  type DriverFlagState,
  type R3eSessionInfo,
  type StandingEntry,
  type TelemetryFrame,
  type TrackLimitsState,
} from '../types';
import { SimulatorProvider } from '../simulatorProvider';
import type { TelemetryProvider } from '../provider';
import { dressR3eDemoPit } from './r3ePit';

/** LMU class labels → a RaceRoom multiclass grid. */
const CLASS_MAP: Record<string, string> = {
  HYPERCAR: 'DTM 2016',
  LMH: 'DTM 2016',
  LMDH: 'DTM 2016',
  LMP2: 'GTR 3',
  LMP3: 'GTR 4',
  GT3: 'Super Touring',
  LMGT3: 'Super Touring',
  GTE: 'Super Touring',
};

/** Rating bands per class: faster classes carry higher-rated drivers. */
const RATING_BAND: Record<string, [number, number]> = {
  'DTM 2016': [1800, 2400],
  'GTR 3': [1600, 2200],
  'GTR 4': [1450, 2000],
  'Super Touring': [1300, 1900],
};

/** Imola GP (the layout the plan's reputation constants were fitted on). */
const DEMO_CORNERS = 17;
const DEMO_LAYOUT_ID = 1850;
const DEMO_TRACK_ID = 1849;
const DEMO_CLASS_ID = 1710;

/** The incidents a demo session "has", on a fixed 10-minute loop. */
const INCIDENT_SCRIPT: ReadonlyArray<{ atSec: number; x: number }> = [
  { atSec: 120, x: 1 },
  { atSec: 300, x: 2 },
  { atSec: 470, x: 1 },
];
const INCIDENT_LOOP_SEC = 600;
const INCIDENT_LIMIT = 30;

/** A stable 0..1 pseudo-random from a slot id (a demo is repeatable). */
function unit(slot: number, salt: number): number {
  const x = Math.sin((slot + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function r3eClass(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  return CLASS_MAP[raw.toUpperCase()] ?? raw;
}

export function demoRating(slot: number, cls: string | undefined): number {
  const [lo, hi] = RATING_BAND[cls ?? ''] ?? [1300, 2400];
  return Math.round(lo + unit(slot, 1) * (hi - lo));
}

export function demoReputation(slot: number): number {
  return Math.round(50 + unit(slot, 4) * 49);
}

/**
 * Projected rating change for every car if the race ended in this OVERALL
 * order — the fitted Elo of docs/r3e-plan.md §2:
 * `ΔR_i = K_i · Σ_j (S_ij − 1/(1+10^((R_j−R_i)/400)))`,
 * `K = 1.6 × (R < 1900 ? 2 : 1)` (the demo field has no new drivers).
 */
export function demoRatingDeltas(field: ReadonlyArray<{ key: number; rating: number; place: number }>): Map<number, number> {
  const out = new Map<number, number>();
  for (const a of field) {
    let sum = 0;
    for (const b of field) {
      if (a === b) continue;
      const s = a.place < b.place ? 1 : a.place > b.place ? 0 : 0.5;
      sum += s - 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
    }
    const k = 1.6 * (a.rating < 1900 ? 2 : 1);
    out.set(a.key, Math.round(k * sum * 10) / 10);
  }
  return out;
}

/** The plan's exact reputation rule for our row (m = 1: an established driver). */
export function demoReputationDelta(incidents: number, laps: number, rep: number): number | undefined {
  if (!(laps > 0)) return undefined;
  const perCorner = Math.min(99, ((incidents / laps) / DEMO_CORNERS) * 100);
  return Math.round(0.1 * (100 - perCorner - rep) * 10) / 10;
}

/** Strip the LMU-only extras from a standings or relative row, in place. */
function stripLmu(row: Record<string, unknown>): void {
  delete row.virtualEnergy;
  delete row.manufacturer;
  delete row.driverBadge;
  delete row.driverRank;
  delete row.safetyRank;
}

/** The scripted incidents up to `elapsed` seconds, newest first. */
function incidentsAt(elapsed: number): { count: number; charges: number[]; lastAt: number } {
  const loops = Math.floor(elapsed / INCIDENT_LOOP_SEC);
  const inLoop = elapsed - loops * INCIDENT_LOOP_SEC;
  const charges: number[] = [];
  let lastAt = -1;
  for (const e of INCIDENT_SCRIPT) {
    if (e.atSec <= inLoop) {
      charges.unshift(e.x);
      lastAt = loops * INCIDENT_LOOP_SEC + e.atSec;
    }
  }
  return { count: charges.reduce((a, b) => a + b, 0), charges, lastAt };
}

/**
 * Turn one simulator frame into a RaceRoom-shaped demo frame. Mutates and
 * returns the frame it is given (the simulator builds a fresh one per poll).
 */
export function toR3eDemo(frame: TelemetryFrame, clockSec?: number): TelemetryFrame {
  const f = frame as TelemetryFrame & Record<string, unknown>;
  f.source = 'r3e';
  const rawElapsed = typeof clockSec === 'number' ? clockSec : frame.session.elapsedSec;
  const elapsed = typeof rawElapsed === 'number' && Number.isFinite(rawElapsed) && rawElapsed > 0 ? rawElapsed : 0;
  const isRace = frame.session.type === 'race';
  const inc = incidentsAt(elapsed);

  /* --- the field ----------------------------------------------------------- */
  for (const s of frame.standings) {
    s.carClass = r3eClass(s.carClass);
    stripLmu(s as unknown as Record<string, unknown>);
    s.r3eRating = demoRating(s.slotId, s.carClass);
    s.r3eReputation = demoReputation(s.slotId);
  }
  if (isRace) {
    const deltas = demoRatingDeltas(
      frame.standings.map((s) => ({ key: s.slotId, rating: s.r3eRating ?? 1500, place: s.position })),
    );
    for (const s of frame.standings) {
      const d = deltas.get(s.slotId);
      if (d !== undefined) s.r3eRatingDelta = d;
      if (s.isPlayer) {
        const rep = demoReputationDelta(inc.count, Math.max(1, s.lapsCompleted), s.r3eReputation ?? 70);
        if (rep !== undefined) s.r3eReputationDelta = rep;
      }
    }
  }
  const bySlot = new Map<number, StandingEntry>(frame.standings.map((s) => [s.slotId, s]));
  for (const r of frame.relative) {
    r.carClass = r3eClass(r.carClass);
    stripLmu(r as unknown as Record<string, unknown>);
    const s = bySlot.get(r.slotId);
    if (s) {
      if (s.r3eRating !== undefined) r.r3eRating = s.r3eRating;
      if (s.r3eReputation !== undefined) r.r3eReputation = s.r3eReputation;
      if (s.r3eRatingDelta !== undefined) r.r3eRatingDelta = s.r3eRatingDelta;
      if (s.r3eReputationDelta !== undefined) r.r3eReputationDelta = s.r3eReputationDelta;
    }
  }
  if (frame.radar) for (const b of frame.radar) b.carClass = r3eClass(b.carClass);

  /* --- fuel: no Virtual Energy -------------------------------------------- */
  const fuel = frame.fuel as unknown as Record<string, unknown>;
  for (const k of Object.keys(fuel)) if (/^(virtualEnergy|ve)/.test(k)) delete fuel[k];

  /* --- weather: RaceRoom publishes none ------------------------------------ */
  frame.weather = {
    trackTempC: UNKNOWN_VALUE,
    ambientTempC: UNKNOWN_VALUE,
    rainIntensity: 0,
    trackWetness: 0,
    forecast: [{ minutesAhead: 0, rainChance: 0, rainIntensity: 0, trackTempC: UNKNOWN_VALUE, sky: 'clear' }],
  };

  /* --- the player's blocks -------------------------------------------------- */
  const p = frame.player;
  delete f.mfd;
  delete (p as unknown as Record<string, unknown>).chassis;
  delete (p as unknown as Record<string, unknown>).hybrid;

  const trackLimits: TrackLimitsState = {
    points: inc.count,
    pointsLimit: INCIDENT_LIMIT,
    pointsLimitEnforced: isRace,
    charges: inc.charges,
    charged: inc.charges.length,
    msSinceCharge: inc.lastAt >= 0 ? Math.round((elapsed - inc.lastAt) * 1000) : UNKNOWN_VALUE,
    penalties: 0,
    msSincePenalty: UNKNOWN_VALUE,
    msSinceServed: UNKNOWN_VALUE,
    lapValid: !(inc.lastAt >= 0 && elapsed - inc.lastAt < 60),
  };
  p.trackLimits = trackLimits;

  const flag = frame.session.flag;
  const flags: DriverFlagState = {
    checkered: flag === 'checkered',
    white: !!frame.session.finalLap && flag !== 'checkered',
    green: flag === 'green',
    localYellow: flag === 'yellow',
    caution: false,
    blue: flag === 'blue',
    debris: false,
    black: false,
    furled: false,
    meatball: false,
    disqualified: false,
  };
  p.flags = flags;
  dressR3eDemoPit(frame);

  const r3e: R3eSessionInfo = {
    gameMode: isRace ? 'multiplayerRanked' : 'leaderboardChallenge',
    ranked: isRace,
    trackId: DEMO_TRACK_ID,
    layoutId: DEMO_LAYOUT_ID,
    classId: DEMO_CLASS_ID,
    userId: -1,
    incidentPoints: inc.count,
    maxIncidentPoints: INCIDENT_LIMIT,
    cutTrackWarnings: inc.charges.length,
    corners: DEMO_CORNERS,
  };
  frame.r3e = r3e;
  return frame;
}

/**
 * Demo mode in RaceRoom mode: the simulator's field dressed as a RaceRoom
 * session, so the demo shows the R3E overlays (ratings, reputation, incident
 * points) rather than LMU's.
 */
export class R3eDemoProvider implements TelemetryProvider {
  public readonly name = 'r3e-demo';
  private readonly sim = new SimulatorProvider();
  private startedAt = -1;
  public start(): void {
    this.sim.start();
  }
  public isConnected(): boolean {
    return false;
  }
  public poll(nowMs: number, dtMs: number): TelemetryFrame {
    if (this.startedAt < 0) this.startedAt = nowMs;
    return toR3eDemo(this.sim.poll(nowMs, dtMs), (nowMs - this.startedAt) / 1000);
  }
  public stop(): void {
    this.sim.stop();
  }
}
