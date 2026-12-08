/**
 * @file src/telemetry/r3e/r3ePit.ts
 * @module telemetry/r3e/r3ePit
 *
 * The RaceRoom pit wall's READ side: what the in-car pit menu has booked, the
 * crew's progress through a stop, the pit window, the pit-lane limit and
 * minimum stop, and the penalty a visit serves. RaceRoom has no API to SET the
 * pit menu, so this is a mirror only.
 *
 * It fills the generic blocks the iRacing pit wall made (`player.pitService`,
 * the `PitState` extras) plus `player.pitWindow`, so the widgets and the
 * engineer read RaceRoom through the same shapes.
 *
 * ## What was measured (ranked capture, 2026-12-08, Imola GP) vs taken on trust
 * Measured:
 * - `pit_window_status` 0 (disabled) in the Leaderboard Challenge, 2 (open)
 *   with `pit_window_start/end` -1 through a ranked practice and race.
 * - `session_pit_speed_limit` 22.2 m/s (80 km/h); `pit_limiter` 1 in the lane.
 * - **The menu is published only while it is up.** `pit_menu_selection` -1 and
 *   every `pit_menu_state` -1 the whole session, except: on the start
 *   drive-through, the frame the car entered the lane (`pit_state` 2) showed
 *   the cursor on PENALTY with PENALTY ticked (1); the next frame the cursor
 *   read 12 (= nothing selected) with every state -1 again. So the booking is
 *   LATCHED from the last frame that had any state ≥ 0, an all -1 menu
 *   never overwrites it, and it is dropped when the car leaves the pit lane
 *   (whatever was ticked has been done or served by then).
 * - Drive-through: `pit_state` 2 → 4 (no 3 — no stop) under `control_type` 1
 *   (the game drives), `pit_action` 0 all the way, `pit_total_duration` /
 *   `pit_elapsed_time` -1, `num_pitstops` +1 and `penalties.drive_through`
 *   back to -1 on the frame the car left the lane.
 * - Spawning from the garage reads `in_pitlane` 1 with `pit_state` 4.
 * - `fuel_use_active` 0 in the Leaderboard Challenge (tank constant), 1 in
 *   the ranked race (`fuel_per_lap` 2.01 from the first frame).
 * - `pit_min_duration_total/left` -1 in every frame.
 * Header only (r3e.h v3.6), not seen live: a real stop (`pit_state` 3,
 * `pit_action` bits, the stop clock), the menu's fuel/tyre/repair ticks,
 * `pit_window_status` 1/3/4 and its start/end, the per-driver
 * `pitstop_status` (mandatory two/four-tyre stop), the minimum stop length.
 *
 * Per-frame cost: a few dozen buffer reads and one short scan of the driver
 * array for our own row; no allocation beyond the published objects.
 */

import {
  UNKNOWN_VALUE,
  type DamageState,
  type FuelState,
  type PitMenuCursor,
  type PitServiceItem,
  type PitServiceState,
  type PitState,
  type PitWindowState,
  type TelemetryFrame,
} from '../types';
import { r3eDrvNum, r3eNum } from './r3eMem';

/** `pit_menu_state` indices (`r3e_pit_menu_selection`). */
export const R3E_MENU = {
  preset: 0,
  penalty: 1,
  driverChange: 2,
  fuel: 3,
  frontTyres: 4,
  rearTyres: 5,
  body: 6,
  frontWing: 7,
  rearWing: 8,
  suspension: 9,
  buttonTop: 10,
  buttonBottom: 11,
} as const;
/** `R3E_PIT_MENU_MAX`: the cursor value for "nothing selected". */
const MENU_MAX = 12;

/** `pit_action` bits ("combination of …"). 1 alone = preparing. */
export const R3E_PIT_ACTION = {
  preparing: 1,
  penalty: 2,
  driverChange: 4,
  fuel: 8,
  frontTyres: 16,
  rearTyres: 32,
  body: 64,
  frontWing: 128,
  rearWing: 256,
  suspension: 512,
} as const;

/** `pit_state`. */
const PIT = { none: 0, requested: 1, entering: 2, stopped: 3, exiting: 4 } as const;

const CURSOR: Record<number, PitMenuCursor> = {
  0: 'preset',
  1: 'penalty',
  2: 'driverChange',
  3: 'fuel',
  4: 'frontTyres',
  5: 'rearTyres',
  6: 'body',
  7: 'frontWing',
  8: 'rearWing',
  9: 'suspension',
  10: 'buttonTop',
  11: 'buttonBottom',
};

/** One service line: its menu index, its `pit_action` bit, the items it publishes as. */
const LINES: ReadonlyArray<{ menu: number; bit: number; items: ReadonlyArray<{ id: PitServiceItem['id']; label: string }> }> = [
  { menu: R3E_MENU.penalty, bit: R3E_PIT_ACTION.penalty, items: [{ id: 'penalty', label: 'PENALTY' }] },
  { menu: R3E_MENU.driverChange, bit: R3E_PIT_ACTION.driverChange, items: [{ id: 'driverChange', label: 'DRIVER CHANGE' }] },
  { menu: R3E_MENU.fuel, bit: R3E_PIT_ACTION.fuel, items: [{ id: 'fuel', label: 'FUEL' }] },
  // RaceRoom books tyres per AXLE; both corners are published so every reader
  // of the corner ids (the engineer's "four tyres" / "fronts") counts right.
  { menu: R3E_MENU.frontTyres, bit: R3E_PIT_ACTION.frontTyres, items: [{ id: 'lf', label: 'LF' }, { id: 'rf', label: 'RF' }] },
  { menu: R3E_MENU.rearTyres, bit: R3E_PIT_ACTION.rearTyres, items: [{ id: 'lr', label: 'LR' }, { id: 'rr', label: 'RR' }] },
  { menu: R3E_MENU.body, bit: R3E_PIT_ACTION.body, items: [{ id: 'body', label: 'BODY' }] },
  { menu: R3E_MENU.frontWing, bit: R3E_PIT_ACTION.frontWing, items: [{ id: 'frontWing', label: 'FRONT WING' }] },
  { menu: R3E_MENU.rearWing, bit: R3E_PIT_ACTION.rearWing, items: [{ id: 'rearWing', label: 'REAR WING' }] },
  { menu: R3E_MENU.suspension, bit: R3E_PIT_ACTION.suspension, items: [{ id: 'suspension', label: 'SUSPENSION' }] },
];

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const round1 = (v: number): number => Math.round(v * 10) / 10;

/** The penalty a pit-lane visit serves, in RaceRoom's words, or undefined. */
export function r3ePitPenalty(buf: Buffer): string | undefined {
  const on = (k: 'penalties.drive_through' | 'penalties.stop_and_go' | 'penalties.pit_stop'): boolean => {
    const v = r3eNum(buf, k);
    return fin(v) && v >= 0;
  };
  if (on('penalties.drive_through')) return 'DRIVE THROUGH';
  if (on('penalties.stop_and_go')) return 'STOP/GO';
  if (on('penalties.pit_stop')) return 'PIT STOP';
  return undefined;
}

/** `fuel_use_active` 0: the session does not burn fuel. */
export function r3eFuelUseOff(buf: Buffer): boolean {
  return r3eNum(buf, 'fuel_use_active') === 0;
}

/**
 * The fuel block for a session that burns no fuel: the level and the tank,
 * and NOTHING planned — a strategy for a tank that never drains would be a
 * made-up number on every line.
 */
export function r3eFuelUseOffState(level: number, capacity: number): FuelState {
  return {
    levelLiters: round1(level),
    capacityLiters: capacity,
    perLapAvgLiters: UNKNOWN_VALUE,
    lapsRemaining: UNKNOWN_VALUE,
    lapsToFinish: UNKNOWN_VALUE,
    fuelToFinishLiters: UNKNOWN_VALUE,
    fuelDeltaLiters: UNKNOWN_VALUE,
    refuelToFinishLiters: UNKNOWN_VALUE,
    fuelUseOff: true,
  };
}

/** Stamps the fuel-use multiplier on a computed fuel block when it is above 1×. */
export function withR3eFuelUse(buf: Buffer, state: FuelState): FuelState {
  const rate = r3eNum(buf, 'fuel_use_active');
  if (fin(rate) && rate > 1) state.fuelUseRate = rate;
  return state;
}

/** What {@link R3ePitWall.update} adds to `frame.player`. */
export interface R3ePitWallOut {
  pitService: PitServiceState;
  pitWindow?: PitWindowState;
}

/**
 * Per-session tracker: the latched menu booking, the stop in progress and the
 * last penalty served. One instance per provider.
 */
export class R3ePitWall {
  private key = '';
  /** Latched booking: menu index → 0/1; absent = unavailable / never seen. */
  private readonly booked = new Map<number, 0 | 1>();
  private planKnown = false;
  /** Menu lines booked for the stop in progress (or just finished); empty outside one. */
  private stopLines = new Set<number>();
  /** Lines whose `pit_action` bit has been seen during the stop. */
  private seenLines = new Set<number>();
  private inStop = false;
  /** The stop finished and the car is still in the lane. */
  private holdDone = false;
  private lastElapsed = -1;
  private lastStopSec: number = UNKNOWN_VALUE;
  private wasInLane = false;
  private visitStopped = false;
  private visitPenalty: string | undefined;
  private prevPenalty: string | undefined;
  private served: string | undefined;
  private servedAtMs = 0;

  public reset(): void {
    this.booked.clear();
    this.planKnown = false;
    this.stopLines = new Set();
    this.seenLines = new Set();
    this.inStop = false;
    this.holdDone = false;
    this.lastElapsed = -1;
    this.lastStopSec = UNKNOWN_VALUE;
    this.wasInLane = false;
    this.visitStopped = false;
    this.visitPenalty = undefined;
    this.prevPenalty = undefined;
    this.served = undefined;
    this.servedAtMs = 0;
  }

  /**
   * Call every frame our own car is in focus. `pit` / `damage` are this
   * frame's freshly built blocks: the pit-lane limit and minimum stop go onto
   * `pit`, the booked repair onto `damage.repairSelection`.
   */
  public update(
    buf: Buffer,
    sessionKey: string,
    nowMs: number,
    pit?: PitState,
    damage?: DamageState,
  ): R3ePitWallOut {
    if (sessionKey !== this.key) {
      this.key = sessionKey;
      this.reset();
    }

    /* --- the menu, latched -------------------------------------------------- */
    const sel = r3eNum(buf, 'pit_menu_selection');
    const states: number[] = [];
    let readable = false;
    for (let i = 0; i < MENU_MAX; i++) {
      const v = r3eNum(buf, 'pit_menu_state', i);
      states.push(v);
      if (i !== R3E_MENU.preset && i < R3E_MENU.buttonTop && (v === 0 || v === 1)) readable = true;
    }
    if (readable) {
      this.booked.clear();
      for (const line of LINES) {
        const v = states[line.menu];
        if (v === 0 || v === 1) this.booked.set(line.menu, v);
      }
      this.planKnown = true;
    }
    const menuOpen = fin(sel) && sel >= 0 && sel <= MENU_MAX;

    /* --- the stop ---------------------------------------------------------- */
    const pitState = r3eNum(buf, 'pit_state');
    const inLane = r3eNum(buf, 'in_pitlane') === 1;
    const action = r3eNum(buf, 'pit_action');
    const actionBits = fin(action) && action > 0 ? action >>> 0 : 0;
    const elapsedRaw = r3eNum(buf, 'pit_elapsed_time');
    const totalRaw = r3eNum(buf, 'pit_total_duration');
    const stopped = pitState === PIT.stopped;

    if (stopped && !this.inStop) {
      // The stop starts: what is booked is what the crew will do.
      this.stopLines = new Set(LINES.filter((l) => this.booked.get(l.menu) === 1).map((l) => l.menu));
      this.seenLines = new Set();
      this.holdDone = false;
      this.lastElapsed = -1;
    }
    if (stopped) {
      this.visitStopped = true;
      for (const l of LINES) {
        if ((actionBits & l.bit) !== 0) {
          // An item the latch did not have (the menu was never opened) is
          // still booked: the crew is doing it.
          this.stopLines.add(l.menu);
          this.seenLines.add(l.menu);
        }
      }
      if (fin(elapsedRaw) && elapsedRaw >= 0) this.lastElapsed = elapsedRaw;
    } else if (this.inStop) {
      // Released. The sim's own total first; else the last clock reading.
      this.lastStopSec =
        fin(totalRaw) && totalRaw > 0 ? round1(totalRaw) : this.lastElapsed >= 0 ? round1(this.lastElapsed) : UNKNOWN_VALUE;
      this.holdDone = true;
    }
    this.inStop = stopped;

    /* --- penalties served in the lane -------------------------------------- */
    const penalty = r3ePitPenalty(buf);
    if (inLane && penalty) this.visitPenalty = penalty;
    if (this.prevPenalty && !penalty && (inLane || this.wasInLane)) {
      this.served = this.prevPenalty;
      this.servedAtMs = nowMs;
    }
    this.prevPenalty = penalty;

    // Leaving the lane ends the visit: whatever was ticked has been done (or
    // served), so the latched ticks go with it and the next plan is read
    // afresh the next time the menu is up — a stale PENALTY tick after a served
    // drive-through would otherwise sit there all race.
    if (this.wasInLane && !inLane) {
      this.booked.clear();
      this.planKnown = false;
      this.holdDone = false;
      this.stopLines = new Set();
      this.seenLines = new Set();
      this.visitStopped = false;
      this.visitPenalty = undefined;
    }
    this.wasInLane = inLane;

    /* --- items ------------------------------------------------------------- */
    const showStop = stopped || this.holdDone;
    const items: PitServiceItem[] = [];
    for (const l of LINES) {
      const b = this.booked.get(l.menu);
      const inThisStop = showStop && this.stopLines.has(l.menu);
      if (b === undefined && !inThisStop) continue;
      let state: PitServiceItem['state'];
      let current = false;
      if (showStop) {
        if (!inThisStop) state = 'off';
        else if (!stopped) state = 'done';
        else if ((actionBits & l.bit) !== 0) {
          state = 'requested';
          current = true;
        } else state = this.seenLines.has(l.menu) ? 'done' : 'requested';
      } else {
        state = b === 1 ? 'requested' : 'off';
      }
      for (const it of l.items) items.push({ id: it.id, label: it.label, state, ...(current ? { current: true } : {}) });
    }

    const stops = r3eNum(buf, 'num_pitstops');
    const visit: PitServiceState['visit'] =
      stopped || this.visitStopped
        ? 'stop'
        : inLane && (pitState === PIT.entering || pitState === PIT.exiting) && this.visitPenalty === 'DRIVE THROUGH'
          ? 'driveThrough'
          : undefined;
    const pitService: PitServiceState = {
      items,
      fuelAddL: UNKNOWN_VALUE,
      autoFuel: false,
      pressuresKpa: [UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE],
      status: stopped ? 'inProgress' : this.holdDone ? 'complete' : 'none',
      active: stopped,
      elapsedSec: stopped && fin(elapsedRaw) && elapsedRaw >= 0 ? round1(elapsedRaw) : UNKNOWN_VALUE,
      lastStopSec: this.lastStopSec,
      planKnown: this.planKnown,
      menuOpen,
      ...(menuOpen ? { cursor: CURSOR[sel] ?? 'none' } : {}),
      ...(penalty ? { penalty } : {}),
      ...(this.served ? { penaltyServed: this.served, msSinceServed: Math.max(0, nowMs - this.servedAtMs) } : {}),
      ...(visit ? { visit } : {}),
      ...(fin(stops) && stops >= 0 ? { stops } : {}),
    };

    /* --- extras on the generic blocks -------------------------------------- */
    if (pit) {
      const limit = r3eNum(buf, 'session_pit_speed_limit');
      if (fin(limit) && limit > 0) pit.speedLimitKph = Math.round(limit * 3.6);
      const minTotal = r3eNum(buf, 'pit_min_duration_total');
      const minLeft = r3eNum(buf, 'pit_min_duration_left');
      if (fin(minTotal) && minTotal > 0) {
        pit.minStopSec = round1(minTotal);
        if (fin(minLeft) && minLeft >= 0) pit.minStopLeftSec = round1(minLeft);
      }
    }
    if (damage && this.planKnown) {
      const sel2 = repairSelection(this.booked);
      if (sel2) damage.repairSelection = sel2;
    }

    const pitWindow = readPitWindow(buf);
    return { pitService, ...(pitWindow ? { pitWindow } : {}) };
  }
}

/**
 * The demo's pit wall (r3eDemo.ts): the simulator's stop dressed as a RaceRoom
 * one — fuel and four tyres booked (plus body when the demo car is damaged),
 * the crew working through them in order across the booked length, an open
 * pit window and an 80 km/h lane. Pure; mutates `frame.player`.
 */
export function dressR3eDemoPit(frame: TelemetryFrame): void {
  const p = frame.player;
  const pit = p.pit;
  const me = frame.standings.find((s) => s.isPlayer);
  p.pitWindow = { status: 'open', unit: 'minute' };
  if (pit) pit.speedLimitKph = 80;
  const phase = pit ? pit.phase : 'none';
  const stopped = phase === 'stopped';
  const released = phase === 'exiting';
  const planned = pit && pit.plannedSec > 0 ? pit.plannedSec : 25;
  const elapsed = stopped && pit && pit.elapsedSec >= 0 ? pit.elapsedSec : -1;
  const frac = elapsed >= 0 ? elapsed / planned : 0;
  const body = !!(p.damage && p.damage.hasDamage);
  if (body && p.damage) p.damage.repairSelection = 'body';
  /** [id, label, share of the stop it starts at, share it ends at]. */
  const plan: Array<[PitServiceItem['id'], string, number, number]> = [
    ['fuel', 'FUEL', 0, 0.6],
    ['lf', 'LF', 0, 0.4],
    ['rf', 'RF', 0, 0.4],
    ['lr', 'LR', 0.4, 0.8],
    ['rr', 'RR', 0.4, 0.8],
    ...(body ? ([['body', 'BODY', 0.8, 1]] as Array<[PitServiceItem['id'], string, number, number]>) : []),
  ];
  const items: PitServiceItem[] = plan.map(([id, label, a, b]) => {
    if (released) return { id, label, state: 'done' };
    if (!stopped) return { id, label, state: 'requested' };
    if (frac >= b) return { id, label, state: 'done' };
    return frac >= a ? { id, label, state: 'requested', current: true } : { id, label, state: 'requested' };
  });
  p.pitService = {
    items,
    fuelAddL: UNKNOWN_VALUE,
    autoFuel: false,
    pressuresKpa: [UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE],
    status: stopped ? 'inProgress' : released ? 'complete' : 'none',
    active: stopped,
    elapsedSec: elapsed >= 0 ? round1(elapsed) : UNKNOWN_VALUE,
    lastStopSec: UNKNOWN_VALUE,
    planKnown: true,
    menuOpen: false,
    ...(stopped || released ? { visit: 'stop' as const } : {}),
    ...(me ? { stops: me.pitStops ?? 0 } : {}),
  };
}

/**
 * The booked repair in the damage widget's words — only where it says it
 * exactly: every available repair line ticked = "all", none = "none", body and
 * wings without the suspension = "body". Anything else (suspension alone)
 * has no honest label there and is left as the reader built it.
 */
function repairSelection(booked: ReadonlyMap<number, 0 | 1>): DamageState['repairSelection'] | undefined {
  const lines = [R3E_MENU.body, R3E_MENU.frontWing, R3E_MENU.rearWing, R3E_MENU.suspension].filter((m) => booked.has(m));
  if (lines.length === 0) return undefined;
  const on = lines.filter((m) => booked.get(m) === 1);
  if (on.length === 0) return 'none';
  if (on.length === lines.length) return 'all';
  if (!on.includes(R3E_MENU.suspension)) return 'body';
  return undefined;
}

/** Our own row's `pitstop_status` (the mandatory stop), or -1. */
function ownPitstopStatus(buf: Buffer): number {
  const at = r3eNum(buf, 'all_drivers_offset');
  const size = r3eNum(buf, 'driver_data_size');
  const n = r3eNum(buf, 'num_cars');
  const slot = r3eNum(buf, 'vehicle_info.slot_id');
  if (!(at > 0) || !(size > 0) || !(n > 0) || !fin(slot) || slot < 0) return -1;
  const base0 = at + 4; // all_drivers_offset points at num_cars; the array is 4 bytes on
  const count = Math.min(n, 128);
  for (let i = 0; i < count; i++) {
    const b = base0 + i * size;
    if (b + size > buf.length) break;
    if (r3eDrvNum(buf, b, 'driver_info.slot_id') === slot) return r3eDrvNum(buf, b, 'pitstop_status');
  }
  return -1;
}

const WINDOW: Record<number, PitWindowState['status']> = {
  0: 'disabled',
  1: 'closed',
  2: 'open',
  3: 'stopped',
  4: 'completed',
};

/**
 * The pit window. Start/end count minutes in a timed race and laps in a lap
 * race (`session_length_format` 1); "time and lap" is timed. Omitted when the
 * sim says -1 (no session).
 */
export function readPitWindow(buf: Buffer): PitWindowState | undefined {
  const status = WINDOW[r3eNum(buf, 'pit_window_status')];
  if (!status) return undefined;
  const unit: PitWindowState['unit'] = r3eNum(buf, 'session_length_format') === 1 ? 'lap' : 'minute';
  const start = r3eNum(buf, 'pit_window_start');
  const end = r3eNum(buf, 'pit_window_end');
  let now = NaN;
  if (unit === 'lap') {
    const laps = r3eNum(buf, 'completed_laps');
    if (fin(laps) && laps >= 0) now = laps + 1; // the lap being driven
  } else {
    const dur = r3eNum(buf, 'session_time_duration');
    const rem = r3eNum(buf, 'session_time_remaining');
    if (fin(dur) && dur > 0 && fin(rem) && rem >= 0 && rem <= dur) now = (dur - rem) / 60;
  }
  const until = (at: number): number | undefined => {
    if (!fin(now) || !(at >= 0) || at <= now) return undefined;
    return unit === 'lap' ? Math.round(at - now) : round1(at - now);
  };
  const ps = ownPitstopStatus(buf);
  const mandatory: PitWindowState['mandatory'] =
    ps === 0 ? 'twoTyres' : ps === 1 ? 'fourTyres' : ps === 2 ? 'served' : undefined;
  const opensIn = start >= 0 && status === 'closed' ? until(start) : undefined;
  const closesIn = end >= 0 && (status === 'closed' || status === 'open') ? until(end) : undefined;
  return {
    status,
    unit,
    ...(fin(start) && start >= 0 ? { opensAt: start } : {}),
    ...(fin(end) && end >= 0 ? { closesAt: end } : {}),
    ...(opensIn !== undefined ? { opensIn } : {}),
    ...(closesIn !== undefined ? { closesIn } : {}),
    ...(mandatory ? { mandatory } : {}),
  };
}
