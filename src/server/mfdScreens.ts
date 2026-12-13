/**
 * @file src/server/mfdScreens.ts
 * @module server/mfdScreens
 *
 * Which page the MFD's **Screens** style is showing — the LMU-like MFD that
 * flicks between Relative, Pit stop, Tyres, Energy & fuel and Aids in one
 * panel, instead of drawing the whole pit menu all the time (the Classic
 * style, which never consults this module).
 *
 * ## Why the page lives here and not in the widget
 * The same reason the pit cursor does (server/pitCursor): the MFD can be on
 * screen in more than one place at once — the in-game layer, an OBS Browser
 * Source, a browser tab — and a wheel button has to flick ALL of them. A page
 * kept per widget would let the stream show Tyres while the driver looks at
 * the Relative. So the page is one piece of state in the server, the widgets
 * poll it on the cursor poll they already make (GET /api/mfd/cursor, ~120 ms),
 * and every input — wheel, keyboard, Stream Deck, a click on the page dots —
 * changes it here.
 *
 * ## The rules (LMU's own MFD, near enough)
 *   - `mfd.screenNext` / `mfd.screenPrev` step through the driver's list,
 *     wrapping at both ends.
 *   - A pit-menu button (▲ ▼ + −) pressed while another page is up does not
 *     change anything: it REVEALS the page the cursor is on (Pit stop, or Aids
 *     when the cursor sits on an aid and that page is in the list). The driver
 *     sees what the next press will change before it changes it. Once that page
 *     is up, presses pass straight through — and a ▼ that walks the cursor from
 *     the last pit row into the aids turns the page with it.
 *   - **A reveal by + or − is a whole gesture, not one pulse.** The + and −
 *     actions are usually on a rotary encoder, which sends a burst of short
 *     pulses — one per detent, 20–40 ms apart. Swallowing only the first pulse
 *     made a spin started on the Relative change the value by "the spin minus
 *     one", and by the whole spin when the Pit page happened to be up already:
 *     the same movement of the hand did different things depending on the
 *     page. So once + or − has revealed a page, every further + or − is also
 *     swallowed until the encoder has been still for {@link REVEAL_GESTURE_MS}.
 *     A spin that starts on another page brings the row up and changes
 *     NOTHING; the next spin changes it by exactly one step per detent. A
 *     single button press behaves as before (the reveal), and the next press
 *     after a short pause acts.
 *
 *     Why reveal at all, rather than let + and − act blind and turn the page
 *     to show what they did: the cursor can be parked on SERVE (any + strips
 *     the whole stop) or PIT REQUEST, and the panel's resting page does not
 *     show it. A blind + is an unrecoverable mistake made from the wheel; a
 *     reveal costs one flick of the wrist. ▲ and ▼ only move the highlight,
 *     so they stay one press = one reveal.
 *   - **+ and − never turn the page themselves.** Only a move (▲ ▼, a click
 *     on a row) makes the page follow the cursor ({@link followCursor}); a
 *     value step leaves the page where it is, so a burst still being written
 *     when the driver flicks to Tyres cannot drag the panel back to Pit.
 *   - After `returnSec` seconds with no MFD input the panel goes back to the
 *     home page (default Relative). 0 = never. Every pit-menu press, including
 *     a swallowed one, restarts that clock, so the panel never goes home in
 *     the middle of an adjustment. Evaluated lazily on read, so there is no
 *     timer to leak and the tests can drive it with a fake clock.
 *
 * ## Only while somebody is looking
 * The first-press reveal swallows a press. That is only acceptable when the
 * driver can SEE the page change — with Screens chosen but no Screens-style MFD
 * on any surface (widget switched off in game, no OBS source), a swallowed
 * press would just be a dead button. So the reveal (and the whole state
 * machine) only acts while a Screens-style widget has polled within
 * {@link VIEWER_TTL_MS}: the widget says so with `?screens=1` on its cursor
 * poll. Classic widgets, and the VR page (which always draws Classic), poll
 * without it.
 */

import { getCursor } from './pitCursor';

/** Every page the Screens style knows, in the default order. */
export const MFD_SCREEN_IDS = ['relative', 'pit', 'tyres', 'energy', 'aids'] as const;
export type MfdScreenId = (typeof MFD_SCREEN_IDS)[number];

/** The driver's choices: which pages, in what order, which is home, and when to go back. */
export interface MfdScreensConfig {
  /** The pages in the panel, in flick order. Never empty. */
  screens: MfdScreenId[];
  /** Where the panel rests and returns to. Always one of {@link screens}. */
  home: MfdScreenId;
  /** Seconds without MFD input before returning home; 0 = never. */
  returnSec: number;
}

/** What the widgets poll — the config plus the live page. */
export interface MfdScreenState extends MfdScreensConfig {
  /** Whether a Screens-style MFD is on screen anywhere right now. */
  active: boolean;
  /** The page up now. */
  current: MfdScreenId;
  /** `Date.now()` of the last page change, so a widget can tell a flick from a poll. */
  updatedAt: number;
}

export const DEFAULT_MFD_SCREENS: MfdScreensConfig = {
  screens: [...MFD_SCREEN_IDS],
  home: 'relative',
  returnSec: 8,
};

/** The return delays the panel offers; anything else is clamped into 0..60. */
export const MFD_RETURN_CHOICES = [0, 5, 8, 10, 15, 20, 30] as const;

/** How long a Screens-style poll keeps the state machine live, ms. */
export const VIEWER_TTL_MS = 2000;

/**
 * After + or − reveals a page, how long the encoder must be still before the
 * next + or − acts, ms. Longer than the gap between two detents of a spin
 * (20–40 ms fast, ~150 ms turned slowly), shorter than a deliberate second
 * press after looking at the panel.
 */
export const REVEAL_GESTURE_MS = 300;

/** Which pit-menu button a press is: a move (▲ ▼) or a value step (+ −). */
export type MfdPressKind = 'move' | 'value';

const isScreenId = (v: unknown): v is MfdScreenId =>
  typeof v === 'string' && (MFD_SCREEN_IDS as readonly string[]).includes(v);

/**
 * Clean a stored or posted config. Unknown pages and duplicates are dropped
 * (first wins, so the order the driver chose survives), an empty list falls
 * back to every page, a home that is not in the list becomes the list's first
 * page, and the return delay is a whole number of seconds in 0..60.
 *
 * Accepts `undefined`/junk and returns the defaults, so a config written by an
 * older or newer build can never put the panel in a state it cannot draw.
 */
export function normalizeMfdScreens(raw: unknown): MfdScreensConfig {
  const from = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const screens: MfdScreenId[] = [];
  if (Array.isArray(from.screens)) {
    for (const s of from.screens) if (isScreenId(s) && !screens.includes(s)) screens.push(s);
  }
  if (screens.length === 0) screens.push(...DEFAULT_MFD_SCREENS.screens);
  const wantHome = isScreenId(from.home) ? from.home : DEFAULT_MFD_SCREENS.home;
  const home = screens.includes(wantHome) ? wantHome : screens[0]!;
  const n = Number(from.returnSec);
  const returnSec = Number.isFinite(n)
    ? Math.min(60, Math.max(0, Math.round(n)))
    : DEFAULT_MFD_SCREENS.returnSec;
  return { screens, home, returnSec };
}

/* ------------------------------- the state ------------------------------- */

let config: MfdScreensConfig = normalizeMfdScreens(undefined);
let current: MfdScreenId = config.home;
let updatedAt = 0;
let lastInputAt = 0;
let lastViewerAt = -Infinity;
/** + and − presses before this time are part of a reveal gesture (swallowed). */
let gestureUntil = -Infinity;
let clock: () => number = () => Date.now();

/** Test seam: drive the module from a fake clock. `null` restores Date.now. */
export function _setClock(fn: (() => number) | null): void {
  clock = fn ?? (() => Date.now());
}

/** Test seam: back to a fresh process. */
export function _reset(): void {
  config = normalizeMfdScreens(undefined);
  current = config.home;
  updatedAt = 0;
  lastInputAt = 0;
  lastViewerAt = -Infinity;
  gestureUntil = -Infinity;
}

function setCurrent(id: MfdScreenId, t: number): void {
  if (id === current) return;
  current = id;
  updatedAt = t;
}

/** Whether a Screens-style widget has polled recently enough to count as on screen. */
export function screensActive(t: number = clock()): boolean {
  return t - lastViewerAt <= VIEWER_TTL_MS;
}

/** Send the panel home if it has sat idle past the delay. */
function settle(t: number): void {
  if (config.returnSec <= 0 || current === config.home) return;
  if (t - lastInputAt >= config.returnSec * 1000) setCurrent(config.home, t);
}

/** Apply the driver's settings. A page that left the list hands the panel back home. */
export function configureMfdScreens(raw: unknown): MfdScreensConfig {
  config = normalizeMfdScreens(raw);
  if (!config.screens.includes(current)) setCurrent(config.home, clock());
  return { ...config, screens: [...config.screens] };
}

/**
 * The state as a widget should draw it. `viewer` is the widget saying it is a
 * Screens-style MFD — the poll is what keeps the state machine live.
 */
export function getMfdScreen(opts: { viewer?: boolean } = {}): MfdScreenState {
  const t = clock();
  if (opts.viewer) {
    // A viewer arriving after a gap starts on the home page with a fresh idle
    // clock, rather than on whatever page was left up an hour ago.
    if (!screensActive(t)) {
      setCurrent(config.home, t);
      lastInputAt = t;
    }
    lastViewerAt = t;
  }
  settle(t);
  return {
    screens: [...config.screens],
    home: config.home,
    returnSec: config.returnSec,
    active: screensActive(t),
    current,
    updatedAt,
  };
}

/** Driver input that does not change the page (a hover, a row click): restarts the idle clock. */
export function touchMfdScreen(): MfdScreenState {
  const t = clock();
  settle(t);
  lastInputAt = t;
  return getMfdScreen();
}

/** Next (+1) / previous (−1) page, wrapping. */
export function stepMfdScreen(dir: number): MfdScreenState {
  const t = clock();
  settle(t);
  lastInputAt = t;
  gestureUntil = -Infinity;
  const list = config.screens;
  const at = Math.max(0, list.indexOf(current));
  const step = dir < 0 ? -1 : 1;
  setCurrent(list[(at + step + list.length) % list.length]!, t);
  return getMfdScreen();
}

/** Straight to a page (a click on its tab). Unknown or unlisted ids are ignored. */
export function selectMfdScreen(id: unknown): MfdScreenState {
  const t = clock();
  settle(t);
  lastInputAt = t;
  gestureUntil = -Infinity;
  if (isScreenId(id) && config.screens.includes(id)) setCurrent(id, t);
  return getMfdScreen();
}

/**
 * The page that shows the row a cursor key belongs to, or null when no page
 * in the list draws it.
 *
 * Aid rows live on the Aids page; when that page is not in the list, the Pit
 * stop page draws the aids under the strategy (see widgets/mfd.js), so they
 * are still on screen somewhere. Everything else — the race-control rows and
 * the sim's pit menu, and a cursor that has not landed yet — is Pit stop.
 */
export function screenForCursor(section: string | null | undefined, key?: string | null): MfdScreenId | null {
  const isAid = section === 'aid' || (typeof key === 'string' && key.startsWith('aid:'));
  if (isAid && config.screens.includes('aids')) return 'aids';
  if (config.screens.includes('pit')) return 'pit';
  return null;
}

/**
 * Call BEFORE acting on a pit-menu button (▲ ▼ + −). Returns `true` when the
 * press was spent revealing the page the cursor is on and must NOT be acted
 * on; `false` when it should go through as normal (Classic style, nobody
 * looking, or the right page is already up).
 *
 * `kind` says which button: a `value` press (+ −) that reveals opens a
 * gesture, and further value presses inside it are swallowed too — see "A
 * reveal by + or − is a whole gesture" in the module comment. Defaults to
 * `move`, the one-press reveal.
 */
export function revealForPress(kind: MfdPressKind = 'move'): boolean {
  const t = clock();
  if (!screensActive(t)) return false;
  settle(t);
  lastInputAt = t;
  const c = getCursor();
  const target = screenForCursor(c.section, c.key);
  if (kind === 'value' && t < gestureUntil) {
    // Still the spin that did the revealing. Keep its page up (a flick in the
    // middle of it is honoured by stepMfdScreen clearing the gesture) and
    // stretch the window: the gesture ends when the encoder goes still.
    gestureUntil = t + REVEAL_GESTURE_MS;
    if (target && target !== current) setCurrent(target, t);
    return true;
  }
  if (!target || target === current) return false;
  setCurrent(target, t);
  gestureUntil = kind === 'value' ? t + REVEAL_GESTURE_MS : -Infinity;
  return true;
}

/**
 * Call AFTER a cursor MOVE went through (▲ ▼, a row aimed at): if the cursor
 * walked onto a row another page draws (▼ off the last pit row into the
 * aids), turn the page with it, so the highlight never disappears off the
 * panel. Not after + or −: a value step does not move the cursor, and
 * following it would let a write that finishes late drag the panel back to
 * the menu after the driver had flicked away.
 */
export function followCursor(): void {
  const t = clock();
  if (!screensActive(t)) return;
  lastInputAt = t;
  const c = getCursor();
  const target = screenForCursor(c.section, c.key);
  if (target) setCurrent(target, t);
}
