/**
 * @file src/server/irPitCursor.ts
 * @module server/irPitCursor
 *
 * The iRacing pit panel from four buttons: row up, row down, value +, value −.
 *
 * The same four bindable actions that walk LMU's MFD (`pit.rowUp`, `pit.rowDown`,
 * `pit.valueInc`, `pit.valueDec` in electron/actions.js) land here when the
 * active sim is iRacing, so a driver binds four buttons once and they work in
 * both sims. This module owns the one piece of state that needs: which row of
 * the iRacing Pit panel the ± is aimed at. It is the iRacing counterpart of
 * server/pitCursor.ts and follows its rules where they apply.
 *
 * ## The rows, in the order the panel draws them
 *
 * Seven by default, grouped like iRacing's own pit black box (Fuel page, then
 * Tires page). 2026-12-29: fifteen were "a bit finicky" — a tyre's tick and
 * its pressure sat on neighbouring rows, so one ▼ too many changed a
 * pressure, and a live probe caught CLEAR ALL wiping a booked 26.5 L by
 * accident:
 *
 *   fuel        FUEL            + / − one litre, or half a gallon when the sim
 *                               shows gallons (0 unticks fuel)
 *   finish      ADD TO FINISH   + books the fuel to finish; − does nothing
 *   fastRepair  FAST REPAIR     + yes, − no; + with none left is refused unsent
 *   tyres       TYRES           + / − steps through {@link TYRE_CYCLE}:
 *                               None, All four, Fronts, Rears, Lefts, Rights
 *   pressure    PRESSURE        + / − the tyres TYRES has ticked by about
 *                               1 psi (7 kPa) each, every corner keeping its
 *                               own offset; all four when none are ticked
 *   compound    COMPOUND        + / − next / previous compound (cars with 2+)
 *   tearoff     TEAR-OFF        + yes, − no
 *
 * The "Every tyre on its own row" setting ({@link setIrPitPerTyreRows}, off by
 * default) swaps TYRES and PRESSURE for the old per-corner rows and puts CLEAR
 * ALL back at the end:
 *
 *   lf          LF TYRE         + change it, − keep it        (and rf, lr, rr)
 *   lf.p        LF pressure     + / − about 1 psi (7 kPa)     (and rf, lr, rr)
 *   clear       CLEAR ALL       + clears the whole stop; − does nothing
 *
 * TYRES shows the read-back as one of the cycle's words, or CUSTOM when the
 * ticked tyres match none of them (only LF, say, ticked in the sim's own box).
 * The cycle does not wrap: − at None and + at Rights do nothing, so a run of −
 * always ends on None. From CUSTOM, + goes to All four and − to None (CUSTOM
 * sits between the two). iRacing takes a pressure WITH a tyre change, so
 * PRESSURE moves only the tyres already ticked (Fronts moves LF and RF and
 * stays Fronts); with none ticked it moves all four, which ticks all four.
 *
 * On / off rows take + for on and − for off rather than toggling on either:
 * a second press of the same button is then harmless, which matters for a
 * control pressed without looking.
 *
 * ## Read-back, never a local copy
 * Every step is planned against the pit menu as the sim last published it
 * (`player.pitService`, see server/irPitControl.ts), and what the panel shows
 * is that read-back and nothing else. The one thing kept locally is the target
 * of a BURST: an encoder spun through five detents arrives faster than the
 * sim's answer to the first, so presses closer together than {@link BURST_MS}
 * step from the last target sent, not from a read-back that has not caught up.
 * The burst also lasts until the read-back has caught up with the target (or
 * {@link VERIFY_MS} after the last send, for a step the sim refused), and while
 * a merged value is still waiting to go: 2026-12-29 a tester's fuel "didn't
 * land where expected", and a press 0.4 s after the last one stepped from the
 * stale read-back (one step lost) or overwrote a queued final figure. On / off
 * rows keep the same memory: + then − before the sim has answered the + sends
 * the −, where the read-back alone would have called it a no-op.
 * A burst is also merged: at most one message per {@link MIN_GAP_MS} per value,
 * the last carrying the final target (fuel and pressure are absolute, so the
 * skipped ones are not missed). Once the buttons go still the read-back is the
 * only truth again.
 *
 * iRacing has no acknowledgement and publishes no limits (tank space, the
 * car's pressure range, whether this car or session allows a tyre change), so
 * a refused step can only be seen as a read-back that did not move:
 * {@link stampIrPitCursor} watches for that and flags the row for a few
 * seconds so the panel can say so.
 *
 * ## A hidden panel
 * In its default mode the panel is out of the way on track. Following the
 * Screens-style MFD (server/mfdScreens.ts `revealForPress`): the first press
 * while it is hidden only brings it up and changes nothing, so the driver sees
 * the row before anything is sent; for + and −, usually an encoder, the whole
 * spin is the reveal. It then stays up for {@link HOLD_MS} after the last press.
 */

import type { PitServiceState, TelemetryFrame } from '../telemetry/types';
import {
  IRPIT_OFF_ERROR,
  iracingPitCommandsEnabled,
  liveIrPitService,
  runPitIntent,
  type Corner,
  type PitIntent,
  type PitRunResult,
} from './irPitControl';

/** Litres in a US gallon: FUEL steps a gallon when the sim shows gallons. */
export const L_PER_GAL = 3.785411784;
/** One click of pressure: about 1 psi, the panel's own ± step. */
export const PRESSURE_STEP_KPA = 7;
/** Presses closer together than this step from the last target, not the read-back. */
export const BURST_MS = 400;
/** At most one message per value this often (the gate allows 12 a second in all). */
export const MIN_GAP_MS = 100;
/** How long a press keeps a hidden panel up. */
export const HOLD_MS = 8000;
/** A reveal by + or − swallows the rest of the spin: presses this close together. */
export const REVEAL_GESTURE_MS = 300;
/** A read-back that has not moved this long after a press was refused by the sim. */
export const VERIFY_MS = 2000;
/** How long the "not taken" flag stays on the row. */
export const REJECT_SHOW_MS = 3500;

const CORNERS: Corner[] = ['lf', 'rf', 'lr', 'rr'];

/** The TYRES row's choices, in the order + steps through them. `set` is the `tyres` intent's. */
export const TYRE_CYCLE: ReadonlyArray<{ set: 'none' | 'all' | 'front' | 'rear' | 'left' | 'right'; label: string; corners: Corner[] }> = [
  { set: 'none', label: 'NONE', corners: [] },
  { set: 'all', label: 'ALL FOUR', corners: ['lf', 'rf', 'lr', 'rr'] },
  { set: 'front', label: 'FRONTS', corners: ['lf', 'rf'] },
  { set: 'rear', label: 'REARS', corners: ['lr', 'rr'] },
  { set: 'left', label: 'LEFTS', corners: ['lf', 'lr'] },
  { set: 'right', label: 'RIGHTS', corners: ['rf', 'rr'] },
];

/** A row the cursor can stop on. */
export interface IrPitCursorRow {
  /** `fuel`, `finish`, `tyres`, `pressure`, `compound`, `fastRepair`, `tearoff`; per-tyre: `lf`, `lf.p`, …, `clear`. */
  id: string;
  label: string;
}

/** What a press answers. Never throws. */
export interface IrPitCursorResult extends PitRunResult {
  /** The row the cursor is on after the press. */
  row?: string;
  /** The press only brought the hidden panel up; nothing moved, nothing was sent. */
  revealed?: boolean;
  /** Merged into a burst: the value goes out with the next message. */
  queued?: boolean;
}

interface Pending {
  target: number;
  setAt: number;
  sentAt: number;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  row: string;
  intent: (target: number) => PitIntent;
}

/* ------------------------------ module state ------------------------------ */

let anchor = 'fuel';
let anchorIndex = 0;
let panelMode: 'pits' | 'always' = 'pits';
let revealUntil = -Infinity;
let gestureUntil = -Infinity;
const pending = new Map<string, Pending>();
let verify: { sig: string; at: number; row: string } | null = null;
let rejectedUntil = -Infinity;
let rejectedRow = '';
let perTyre = false;
/** The four pressures a PRESSURE burst steps from (its target is an offset). */
let pressureBase: number[] = [];
/** On / off rows: the state last asked for, until the read-back shows it. */
const toggles = new Map<string, { on: boolean; at: number }>();
let clock: () => number = () => Date.now();

/** For tests: a controllable clock (null restores the wall clock). */
export function _setIrPitCursorClock(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

/** For tests: back to a fresh process. */
export function _resetIrPitCursor(): void {
  for (const p of pending.values()) if (p.timer) clearTimeout(p.timer);
  pending.clear();
  anchor = 'fuel';
  anchorIndex = 0;
  panelMode = 'pits';
  revealUntil = -Infinity;
  gestureUntil = -Infinity;
  verify = null;
  rejectedUntil = -Infinity;
  rejectedRow = '';
  perTyre = false;
  pressureBase = [];
  toggles.clear();
}

/**
 * The "Every tyre on its own row" setting (`iracingPitPerTyre`, default off),
 * pushed by the app: per-corner tyre and pressure rows plus CLEAR ALL instead
 * of the one TYRES and one PRESSURE row.
 */
export function setIrPitPerTyreRows(on: unknown): void {
  perTyre = on === true;
}

/**
 * The panel's display mode (`widgetModes.irpit`): `always`, or anything else
 * for the default "pit lane only". Pushed by the app with the appearance.
 */
export function setIrPitPanelMode(mode: unknown): void {
  panelMode = mode === 'always' ? 'always' : 'pits';
}

/* --------------------------------- rows ---------------------------------- */

const isOn = (s: PitServiceState, id: string): boolean => s.items.some((i) => i.id === id && i.state === 'requested');
const pos = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** The tyres ticked for a change (requested, or already done mid-stop). */
function tickedCorners(s: PitServiceState): Corner[] {
  return CORNERS.filter((c) => s.items.some((i) => i.id === c && (i.state === 'requested' || i.state === 'done')));
}

/**
 * The corners a PRESSURE press moves: the ticked tyres, or all four when none
 * are (iRacing takes a pressure with a change, so that ticks all four).
 */
export function irPitPressureCorners(s: PitServiceState): Corner[] {
  const on = tickedCorners(s);
  return on.length ? on : CORNERS.slice();
}

/**
 * Which of {@link TYRE_CYCLE} the ticked tyres are, or -1 for a mix that is
 * none of them (CUSTOM). Ticked = requested; during a stop a changed tyre
 * also counts (`done`), so the word does not flicker as the crew works.
 */
export function irPitTyreChoice(s: PitServiceState): number {
  const on = tickedCorners(s);
  return TYRE_CYCLE.findIndex((t) => t.corners.length === on.length && t.corners.every((c) => on.includes(c)));
}

/** The rows the cursor walks for this menu, in the panel's order. */
export function irPitCursorRows(s: PitServiceState): IrPitCursorRow[] {
  const rows: IrPitCursorRow[] = [
    { id: 'fuel', label: 'FUEL' },
    { id: 'finish', label: 'ADD TO FINISH' },
    { id: 'fastRepair', label: 'FAST REPAIR' },
  ];
  if (perTyre) {
    CORNERS.forEach((c, i) => {
      rows.push({ id: c, label: `${c.toUpperCase()} TYRE` });
      // A pressure the sim does not publish cannot be stepped from.
      if (pos(s.pressuresKpa[i])) rows.push({ id: `${c}.p`, label: `${c.toUpperCase()} PRESSURE` });
    });
  } else {
    rows.push({ id: 'tyres', label: 'TYRES' });
    if (s.pressuresKpa.some((v) => pos(v))) rows.push({ id: 'pressure', label: 'PRESSURE' });
  }
  if ((s.compounds ?? []).filter((n) => !!n).length >= 2) rows.push({ id: 'compound', label: 'COMPOUND' });
  rows.push({ id: 'tearoff', label: 'TEAR-OFF' });
  if (perTyre) rows.push({ id: 'clear', label: 'CLEAR ALL' });
  return rows;
}

/**
 * Where the cursor is in `rows`: by id, and by its old index when that row is
 * gone (a pressure no longer published), so it lands next to where it was
 * rather than back at the top.
 */
function resolve(rows: IrPitCursorRow[]): number {
  const at = rows.findIndex((r) => r.id === anchor);
  return at >= 0 ? at : Math.min(anchorIndex, rows.length - 1);
}

/** The row the cursor is on for this menu. */
export function irPitCursorRow(s: PitServiceState): string {
  const rows = irPitCursorRows(s);
  return (rows[resolve(rows)] as IrPitCursorRow).id;
}

/* -------------------------------- reveal --------------------------------- */

/** On pit road, in the stall, or mid-stop — when `pits` mode shows the panel (widgets/irpit.js). */
function inPitLane(frame: TelemetryFrame, s: PitServiceState): boolean {
  if (s.active || s.status === 'inProgress') return true;
  const phase = frame.player.pit ? frame.player.pit.phase : undefined;
  if (phase && phase !== 'none') return true;
  for (const row of frame.standings ?? []) if (row && row.isPlayer) return !!row.inPit;
  return false;
}

/** `true` when the press was spent bringing the panel up and must not act. */
function revealForPress(kind: 'move' | 'value', frame: TelemetryFrame, s: PitServiceState, now: number): boolean {
  if (kind === 'value' && now < gestureUntil) {
    // Still the spin that did the revealing.
    gestureUntil = now + REVEAL_GESTURE_MS;
    revealUntil = now + HOLD_MS;
    return true;
  }
  const up = panelMode === 'always' || inPitLane(frame, s) || now < revealUntil;
  revealUntil = now + HOLD_MS;
  if (up) {
    gestureUntil = -Infinity;
    return false;
  }
  gestureUntil = kind === 'value' ? now + REVEAL_GESTURE_MS : -Infinity;
  return true;
}

/* ------------------------------- the press ------------------------------- */

/** Everything a refused step would have changed, as one comparable string. */
function signature(s: PitServiceState): string {
  return [
    s.items.map((i) => `${i.id}:${i.state}`).join(','),
    s.fuelAddL,
    s.pressuresKpa.join(','),
    s.compoundIdx ?? '',
  ].join('|');
}

function send(intent: PitIntent, row: string, s: PitServiceState, now: number, expectChange = true): IrPitCursorResult {
  const before = signature(s);
  const r = runPitIntent(intent, now);
  if (r.ok && r.sent && r.sent.length) {
    if (!expectChange) verify = null;
    else if (verify) verify.at = now;
    else verify = { sig: before, at: now, row };
  }
  return { ...r, row };
}

/** Arms the timer that sends a waiting value when its slot comes round. */
function arm(key: string, p: Pending, now: number): void {
  if (p.timer) return;
  p.timer = setTimeout(
    () => {
      p.timer = null;
      if (p.dirty) flush(key, clock());
    },
    Math.max(1, p.sentAt + MIN_GAP_MS - now),
  );
  if (typeof p.timer.unref === 'function') p.timer.unref();
}

function flush(key: string, now: number): IrPitCursorResult {
  const p = pending.get(key);
  if (!p) return { ok: true, sent: [] };
  if (p.timer) clearTimeout(p.timer);
  p.timer = null;
  p.dirty = false;
  const live = liveIrPitService();
  if (!live) return { ok: false, error: 'not in an iRacing car', row: p.row };
  p.sentAt = now;
  const r = send(p.intent(p.target), p.row, live.service, now);
  if (!r.ok && r.rateLimited) {
    // The per-second cap, shared with the panel's buttons and the direct
    // bindings: the target is absolute, so it simply goes with the next slot.
    p.dirty = true;
    arm(key, p, now);
    return { ok: true, queued: true, row: p.row };
  }
  return r;
}

/**
 * Sends every merged value whose slot has come round. Returns how many went.
 * The timers do this by themselves; it is exported for the tests' fake clock.
 */
export function flushIrPitCursor(now: number = clock()): number {
  let n = 0;
  for (const [key, p] of pending) {
    if (!p.dirty || now - p.sentAt < MIN_GAP_MS) continue;
    flush(key, now);
    n++;
  }
  return n;
}

/**
 * Whether a numeric row is still mid-burst, so the next press steps from the
 * last target rather than the read-back: pressed within {@link BURST_MS}, a
 * merged value still waiting to go, or a target the read-back has not shown
 * yet (until {@link VERIFY_MS} after the last send — past that the sim refused
 * it and the read-back is the truth).
 */
function burstLive(p: Pending | undefined, now: number, settled: (target: number) => boolean): boolean {
  if (!p) return false;
  if (now - p.setAt < BURST_MS || p.dirty) return true;
  return !settled(p.target) && now - p.sentAt < VERIFY_MS;
}

/** A numeric row: step from the burst's target or the read-back, merge, send. */
function stepValue(
  row: string,
  dir: number,
  current: number,
  stepSize: number,
  min: number,
  max: number,
  intent: (target: number) => PitIntent,
  now: number,
  settled: (target: number) => boolean = (t) => Math.round(current) === t,
): IrPitCursorResult {
  let p = pending.get(row);
  const inBurst = burstLive(p, now, settled);
  const base = p && inBurst ? p.target : current;
  const target = Math.min(max, Math.max(min, Math.round(base + dir * stepSize)));
  // Already there, with nothing of ours in flight: − on a fuel row that is
  // off, + at 999. Nothing to send, and nothing for the sim to refuse.
  if (!inBurst && target === Math.round(current)) return { ok: true, sent: [], row };
  if (!p) {
    p = { target, setAt: now, sentAt: -Infinity, dirty: false, timer: null, row, intent };
    pending.set(row, p);
  }
  p.target = target;
  p.setAt = now;
  p.intent = intent;
  if (now - p.sentAt >= MIN_GAP_MS) return flush(row, now);
  p.dirty = true;
  arm(row, p, now);
  return { ok: true, queued: true, row };
}

function stepRow(row: string, dir: number, s: PitServiceState, frame: TelemetryFrame, now: number): IrPitCursorResult {
  const up = dir > 0;
  const nothing: IrPitCursorResult = { ok: true, sent: [], row };
  if (row === 'fuel') {
    const cur = isOn(s, 'fuel') && s.fuelAddL >= 0 ? s.fuelAddL : 0;
    if (s.imperial) {
      // The sim shows gallons: step half gallons (the target counts halves),
      // so the box reads 9.5 → 10.0 → 10.5 rather than litres' uneven 0.26
      // gal. The command carries whole litres, so a step lands within 0.5 L
      // (0.13 gal) of the round figure.
      const halves = L_PER_GAL / 2;
      return stepValue(row, up ? 1 : -1, cur / halves, 1, 0, Math.floor(999 / halves), (h) => ({ kind: 'fuel', litres: h * halves }), now);
    }
    return stepValue(row, up ? 1 : -1, cur, 1, 0, 999, (litres) => ({ kind: 'fuel', litres }), now);
  }
  if (row === 'finish') {
    if (!up) return nothing;
    const need = frame.fuel && typeof frame.fuel.addToFinishLiters === 'number' ? frame.fuel.addToFinishLiters : -1;
    // Booked already: the same figure again is not a refusal.
    const same = need >= 0 && isOn(s, 'fuel') && Math.round(s.fuelAddL) === Math.ceil(need);
    return send({ kind: 'fuelToFinish' }, row, s, now, !same);
  }
  if (row === 'tyres') {
    // An index into TYRE_CYCLE, merged like a number. CUSTOM sits between
    // None (0) and All four (1): stepping from 0 or 1 lands on the other.
    const at = irPitTyreChoice(s);
    const cur = at >= 0 ? at : up ? 0 : 1;
    return stepValue(
      row,
      up ? 1 : -1,
      cur,
      1,
      0,
      TYRE_CYCLE.length - 1,
      (i) => ({ kind: 'tyres', set: (TYRE_CYCLE[i] ?? TYRE_CYCLE[0]!).set }),
      now,
      (i) => at === i,
    );
  }
  if (row === 'pressure') {
    // The target is an offset in kPa added to every corner's pressure as it
    // stood when the burst began, so each keeps its own split.
    const cur = s.pressuresKpa.slice(0, 4);
    const settled = (off: number): boolean =>
      pressureBase.every((b, i) => !pos(b) || (pos(cur[i]) && Math.round(cur[i] as number) === Math.round(b + off)));
    const p = pending.get(row);
    if (!burstLive(p, now, settled)) {
      if (p && p.timer) clearTimeout(p.timer);
      pending.delete(row);
      // Only the tyres TYRES has ticked (all four when none are), fixed for
      // the burst so the sim ticking tyres mid-burst cannot widen it.
      const move = irPitPressureCorners(s);
      pressureBase = CORNERS.map((c, i) => (move.includes(c) && pos(cur[i]) ? (cur[i] as number) : -1));
    }
    const pub = pressureBase.filter((b) => pos(b));
    if (!pub.length) return { ok: false, error: 'tyre pressures are not published', row };
    const base = pressureBase.slice();
    return stepValue(
      row,
      up ? 1 : -1,
      0,
      PRESSURE_STEP_KPA,
      1 - Math.min(...pub),
      999 - Math.max(...pub),
      (off) => ({ kind: 'pressuresSet', kpa: base.map((b) => (pos(b) ? b + off : -1)) }),
      now,
      settled,
    );
  }
  if (row === 'compound') return send({ kind: 'compound', delta: up ? 1 : -1 }, row, s, now);
  if (row === 'tearoff' || row === 'fastRepair') {
    // Planned against what was last ASKED for while the sim has not shown it
    // yet, so + then − inside one read-back still ends on −.
    const read = isOn(s, row);
    // iRacing ignores a fast repair the driver has none of; say so rather
    // than send it and flag a refusal.
    const rep = frame.player.repair;
    if (row === 'fastRepair' && up && !read && rep && !rep.fastRepairsUnlimited && rep.fastRepairsLeft === 0) {
      return { ok: false, error: 'no fast repairs left', row };
    }
    const t = toggles.get(row);
    const asked = t && t.on !== read && now - t.at < VERIFY_MS ? t.on : read;
    if (asked === up) return nothing;
    toggles.set(row, { on: up, at: now });
    // Undoing a press the sim never showed leaves the read-back where it was:
    // not a refusal.
    return send({ kind: row, on: up, force: true }, row, s, now, up !== read);
  }
  if (row === 'clear') {
    if (!up) return nothing;
    return send({ kind: 'clear' }, row, s, now, s.items.some((i) => i.state === 'requested'));
  }
  const corner = row.slice(0, 2) as Corner;
  const i = CORNERS.indexOf(corner);
  if (i < 0) return { ok: false, error: `unknown pit row ${row}`, row };
  if (row.endsWith('.p')) {
    const cur = s.pressuresKpa[i];
    if (!pos(cur)) return { ok: false, error: `${corner.toUpperCase()} pressure is not published`, row };
    return stepValue(row, up ? 1 : -1, cur, PRESSURE_STEP_KPA, 1, 999, (kpa) => ({ kind: 'pressureSet', corner, kpa }), now);
  }
  return send({ kind: 'tyre', corner, on: up }, row, s, now);
}

/**
 * One press of a pit-menu button with iRacing as the sim.
 *
 * `move` is ▲ (dir −1) / ▼ (dir +1), wrapping at both ends like the MFD's
 * cursor; `value` is + (dir +1) / − (dir −1) on the selected row. Gated like
 * every pit command: the setting on and the driver in an iRacing car.
 */
export function irPitCursorPress(kind: 'move' | 'value', dir: number): IrPitCursorResult {
  const now = clock();
  if (!iracingPitCommandsEnabled()) return { ok: false, error: IRPIT_OFF_ERROR };
  const live = liveIrPitService();
  if (!live) return { ok: false, error: 'not in an iRacing car' };
  const rows = irPitCursorRows(live.service);
  let at = resolve(rows);
  const here = (): string => (rows[at] as IrPitCursorRow).id;
  if (revealForPress(kind, live.frame, live.service, now)) return { ok: true, revealed: true, sent: [], row: here() };
  if (kind === 'move') {
    at = (at + (dir < 0 ? -1 : 1) + rows.length) % rows.length;
    anchor = here();
    anchorIndex = at;
    return { ok: true, sent: [], row: anchor };
  }
  // Pin the anchor to the row acted on, so a list that changes shape under
  // the cursor cannot slide the next press onto a neighbour.
  anchor = here();
  anchorIndex = at;
  return stepRow(anchor, dir < 0 ? -1 : 1, live.service, live.frame, now);
}

/**
 * Called by the server loop with every frame, after `stampIrPit`: writes the
 * cursor onto `pitService.bindCursor` and the row layout onto
 * `pitService.perTyreRows` for the panel, and settles whether the last
 * press was taken. No cursor is stamped while commands are off — the panel is
 * a read-only mirror then and has nothing to aim at.
 */
export function stampIrPitCursor(frame: TelemetryFrame, now: number = clock()): void {
  const svc = frame.source === 'iracing' ? frame.player.pitService : undefined;
  if (!svc) return;
  if (verify) {
    if (signature(svc) !== verify.sig) verify = null;
    else if (now - verify.at > VERIFY_MS) {
      rejectedUntil = now + REJECT_SHOW_MS;
      rejectedRow = verify.row;
      verify = null;
    }
  }
  // The layout follows the setting whether or not commands are on: the panel
  // draws the same rows as a read-only mirror.
  svc.perTyreRows = perTyre;
  if (!iracingPitCommandsEnabled()) return;
  const row = irPitCursorRow(svc);
  svc.bindCursor = {
    row,
    reveal: now < revealUntil,
    ...(now < rejectedUntil && rejectedRow === row ? { rejected: true } : {}),
  };
}
