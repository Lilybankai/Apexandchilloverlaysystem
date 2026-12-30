/**
 * What the lock screen says about a car. Pure: no React, no native modules.
 * public.live_race_card() in 0058_live_race.sql builds the same object for the
 * pushes sent while the app is shut; scripts/test-live-race-sql.mjs holds the
 * two together. The numbers come from the pit wall's own model.
 */
import { known, lapTime } from '../../lib/format.ts';
import { clockNow, gapText, gapTo, rangeOf, rivals, suggestCall, type Payload, type Row } from '../team/model.ts';

/** Names the layout on the phone. live-push sends the same name to iPhones. */
export const CARD_NAME = 'ApexRace';
/** Older than this and the card says so. The pit wall warns sooner, but it reads once a second. */
export const QUIET_SEC = 45;

export type CardTone = 'now' | 'soon' | 'ok' | 'plain';
export type Card = {
  live: boolean; over: boolean;
  /** "P4", in class. */
  pos: string; cls: string;
  /** "Reed in #46" */
  who: string; track: string;
  /** "Box in 3 laps" */
  call: string; tone: CardTone;
  laps: string; unit: 'energy' | 'fuel' | '';
  ahead: string; aheadCar: string; behind: string; behindCar: string;
  last: string;
  /** "2 h 45 min" or "12 laps". */
  left: string;
  /** When the clock runs out, for a phone that can count down by itself. Epoch seconds. */
  ends: number | null;
  /** When the car was last heard from. Epoch seconds. */
  seen: number;
};

const NONE = '–';
/** One line, capped by characters: this text came from somebody's PC. */
const clean = (s: string | undefined, max: number) =>
  [...(s ?? '').replace(/[\s\x00-\x1f\x7f]+/g, ' ').trim()].slice(0, max).join('').trim();

function timeLeft(p: Payload, seen: number, age: number): { left: string; ends: number | null } {
  const s = p.session;
  if (clockNow(s?.timeRemainingSec, 0) !== null) {
    const whole = Math.floor(s!.timeRemainingSec!);
    const min = Math.floor(clockNow(whole, age)! / 60), h = Math.floor(min / 60);
    return { left: h ? `${h} h ${min % 60} min` : min ? `${min} min` : 'Under a minute', ends: seen + whole };
  }
  if (known(s?.lapsRemaining) && s.lapsRemaining >= 0) {
    const n = Math.floor(s.lapsRemaining);
    return { left: `${n} ${n === 1 ? 'lap' : 'laps'}`, ends: null };
  }
  return { left: NONE, ends: null };
}

/** `seen` is when the reading was made (epoch seconds), `age` how many seconds ago that is. */
export function cardOf(p: Payload, name: string, seen: number, age: number): Card {
  const { session: s } = p;
  // The app sends `finished` too; the pit wall has no use for it, so its type leaves it out.
  const car = p.car as (NonNullable<Payload['car']> & { finished?: boolean }) | null | undefined;
  const { me, ahead, behind } = rivals(p.standings);
  const r = rangeOf(p.fuel);
  const pos = [car?.classPosition, car?.position].find((n) => known(n) && n > 0);
  const race = s?.type === 'race', over = race && car?.finished === true;
  const inPit = !!car?.inPit || (!!car?.pit?.phase && car.pit.phase !== 'none');
  const off = over ? 'Finished' : race && s?.phase === 'checkered' ? 'Chequered flag' : inPit ? 'In the pit lane' : null;
  const laps = r?.laps ?? null;
  const tone: CardTone = off || laps === null ? 'plain' : r!.boxNow ? 'now' : r!.makesIt ? 'ok' : laps < 1.5 ? 'now' : laps < 6 ? 'soon' : 'plain';
  const side = (them: Row | null) => ({ gap: me && them ? gapText(gapTo(them, me)) : NONE, car: them?.carNumber ? `#${clean(them.carNumber, 6)}` : '' });
  const a = side(ahead), b = side(behind);
  const number = clean(car?.carNumber, 6);
  const driver = clean(clean(car?.driverName || name, 80).split(' ')[0], 16) || 'Driver';
  const lastSec = car?.lap?.last;
  return {
    live: true, over,
    pos: pos ? `P${pos}` : NONE, cls: clean(car?.carClass, 20),
    who: number ? `${driver} in #${number}` : driver, track: clean(s?.track, 40),
    call: off ?? suggestCall(p, { repair: true, swap: false }).title, tone,
    laps: laps === null ? NONE : laps.toFixed(1), unit: r?.limiting ?? '',
    ahead: a.gap, aheadCar: a.car, behind: b.gap, behindCar: b.car,
    last: lapTime(known(lastSec) ? lastSec * 1000 : null),
    ...(over ? { left: NONE, ends: null } : timeLeft(p, seen, age)), seen,
  };
}

/** The car has gone quiet: the last numbers stay, dimmed, and the clock stops being a promise. */
export const quietCard = (c: Card): Card => ({ ...c, live: false, left: NONE, ends: null });

/** The card for a reading of any age. */
export const cardAt = (p: Payload, name: string, nowMs: number, ageSec: number): Card => {
  const age = Math.max(0, Math.floor(ageSec)), c = cardOf(p, name, Math.floor(nowMs / 1000) - age, age);
  return age > QUIET_SEC ? quietCard(c) : c;
};

/** Would somebody looking at it see a difference? */
export const sameFace = (a: Card | null, b: Card) => !!a && (Object.keys(b) as (keyof Card)[]).every((k) =>
  k === 'seen' ? b.live || a.seen === b.seen : k === 'ends' ? Math.abs((a.ends ?? 0) - (b.ends ?? 0)) <= 10 : a[k] === b[k]);

const clockOf = (sec: number) => { const d = new Date(sec * 1000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
export const quietText = (c: Card) => `No signal since ${clockOf(c.seen)}`;
/** The whole card in one sentence, for screen readers and phones that cannot draw it. */
export function cardLine(c: Card): string {
  if (!c.live) return `${quietText(c)}. Last seen ${c.pos}`;
  return [c.call, c.laps === NONE ? '' : `${c.laps} laps of ${c.unit}`, c.ahead === NONE ? '' : `${c.ahead} to the car ahead`, c.left === NONE ? '' : `${c.left} left`].filter(Boolean).join(', ');
}

/**
 * Android's live pill. The chip beside the clock holds 7 characters and is
 * dropped if they do not fit, so it is the position and, on the lap it matters, the stop.
 */
export function pillOf(c: Card) {
  const known = c.pos !== NONE, now = c.live && c.tone === 'now';
  const gaps = [c.ahead === NONE ? '' : `${c.ahead} to ${c.aheadCar || 'the car ahead'}`, c.behind === NONE ? '' : `${c.behind} to ${c.behindCar || 'the car behind'}`].filter(Boolean);
  const range = c.laps === NONE ? '' : `${c.laps} laps of ${c.unit || 'fuel'}`;
  return {
    chip: !c.live ? '' : !known ? (now ? 'BOX' : '') : now && c.pos.length < 4 ? `${c.pos} BOX` : c.pos,
    title: [known ? c.pos : '', c.live ? c.call : quietText(c)].filter(Boolean).join(', '),
    text: [range, gaps[0]].filter(Boolean).join(', ') || c.who,
    lines: [[c.who, c.cls].filter(Boolean).join(', '), range, gaps.join(', '), c.last === NONE ? '' : `Last lap ${c.last}`].filter(Boolean).join('\n'),
    endsAt: c.live && c.ends !== null ? c.ends * 1000 : null,
  };
}
/** Worth putting up without being asked again: heard from just now, and not over. */
export const worthShowing = (c: Card) => c.live && !c.over && c.call !== 'Chequered flag';

/** A push for the phone's background task, or null when it is not one of ours. */
export type LivePush = { id: string; card: Card; end: string | null };
export function readPush(raw: unknown): LivePush | null {
  try {
    const d = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, unknown> | null;
    if (!d || d.kind !== 'live_race' || typeof d.id !== 'string') return null;
    const c = d.card as Card | null;
    if (!c || typeof c !== 'object' || typeof c.pos !== 'string' || typeof c.call !== 'string' || typeof c.seen !== 'number') return null;
    return { id: d.id, card: c, end: typeof d.end === 'string' ? d.end : null };
  } catch { return null; }
}
/** Pushes can overtake each other: an older picture never replaces a newer one. */
export const isNews = (shown: Card | null, next: Card) => !shown || next.seen > shown.seen || (next.seen === shown.seen && !sameFace(shown, next));

/** The two reasons a phone may not manage this, in words. */
export function iosTooOld(version: string | number): boolean {
  const [major = 0, minor = 0] = String(version).split('.').map(Number);
  return major < 16 || (major === 16 && minor < 2);
}
