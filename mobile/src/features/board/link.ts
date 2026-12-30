/**
 * The phone's half of docs/BOARD-LINK.md: codes, signatures, the PC's clock and what the PC says.
 * Pure: no React Native here, so the tests can hold it to the same figures as the desktop.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { actionFor, type Sim } from './actions.ts';
import type { Flag } from './race.ts';

export const CODE_LENGTH = 12, BODY_MAX = 8192;
export const HI_EVERY_MS = 5000, LINK_LIVES_MS = 8000;

/* ---- codes and keys ---- */

/** As the PC reads it: upper case, letters and digits only, O is 0, I and L are 1. */
export const cleanCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
/** What the box shows while the driver types: ABCD-EFGH-JKMN. */
export const groupCode = (raw: string) => (cleanCode(raw).slice(0, CODE_LENGTH).match(/.{1,4}/g) ?? []).join('-');
/** As hex, which is how it is kept. */
export const makeKey = (userId: string, pcId: string, code: string) =>
  bytesToHex(sha256(utf8ToBytes(`apex-board-v1|${userId.toLowerCase()}|${pcId.toLowerCase()}|${cleanCode(code)}`)));
export const isKey = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/* ---- envelopes ---- */

export type Envelope = { v: 1; to: string; from: string; body: string; mac: string };
export const macOf = (key: string, to: string, from: string, body: string) => bytesToHex(hmac(sha256, hexToBytes(key), utf8ToBytes(`1|${to}|${from}|${body}`)));
export function seal(key: string, to: string, from: string, message: object): Envelope {
  const body = JSON.stringify(message);
  return { v: 1, to, from, body, mac: macOf(key, to, from, body) };
}
/** Looks at every character whatever it finds, so the time taken says nothing. */
export function same(a: string, b: string) {
  let odd = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) odd |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0);
  return odd === 0;
}

/* ---- what the PC says ---- */

export type Reading = { value?: string; on?: boolean };
export type Readings = Record<string, Reading>;
/** The strip's figures. Any of them may be missing. */
export type LiveRace = {
  lap: number | null; fuelLaps: number | null; gapAhead: number | null;
  pit: { inLaps: number | null } | null; damage: { repairSec: number | null; words: string } | null; flag: Flag | null;
};
export type State = { t: 'state'; now: number; sim: Sim | null; onTrack: boolean; r: Readings; race: LiveRace | null };
export type FromPc = { t: 'here'; n: string; now: number } | { t: 'ans'; id: string; ok: boolean; why?: string } | State | { t: 'gone'; off: boolean } | { t: 'who' };

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// eslint-disable-next-line no-control-regex
const line = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max * 4).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const SIMS: unknown[] = ['lmu', 'iracing', 'r3e'];

function readings(v: unknown): Readings {
  const out: Readings = {};
  for (const [id, raw] of Object.entries(obj(v) ?? {})) {
    const x = obj(raw);
    if (!x || !actionFor(id)) continue;
    const value = line(x.value, 40);
    out[id] = { ...(value ? { value } : null), ...(typeof x.on === 'boolean' ? { on: x.on } : null) };
  }
  return out;
}
function race(v: unknown): LiveRace | null {
  const x = obj(v);
  if (!x) return null;
  const pit = obj(x.pit), damage = obj(x.damage), flag = obj(x.flag);
  return {
    lap: num(x.lap), fuelLaps: num(x.fuelLaps), gapAhead: num(x.gapAhead),
    pit: pit && { inLaps: num(pit.inLaps) },
    damage: damage && { repairSec: num(damage.repairSec), words: line(damage.words, 40) },
    flag: flag && (flag.kind === 'yellow' || flag.kind === 'blue') ? { kind: flag.kind, words: line(flag.words, 40) || (flag.kind === 'yellow' ? 'Yellow flag' : 'Blue flag'), detail: line(flag.detail, 60) } : null,
  };
}

/** A message for this phone, signed by its PC, or null. Only `who` comes unsigned: there is no key to sign it with. */
export function fromPc(payload: unknown, key: string, phoneId: string): FromPc | null {
  const e = obj(payload);
  if (!e || e.v !== 1 || e.to !== phoneId || e.from !== 'pc') return null;
  if (e.who === true && e.body === undefined && e.mac === undefined) return { t: 'who' };
  if (typeof e.body !== 'string' || e.body.length > BODY_MAX || !isKey(e.mac) || !same(macOf(key, phoneId, 'pc', e.body), e.mac)) return null;
  let m: Loose | null;
  try { m = obj(JSON.parse(e.body)); } catch { return null; }
  if (!m) return null;
  const now = num(m.now);
  switch (m.t) {
    case 'here': return typeof m.n === 'string' && now !== null ? { t: 'here', n: m.n, now } : null;
    case 'ans': return typeof m.id === 'string' && typeof m.ok === 'boolean' ? { t: 'ans', id: m.id, ok: m.ok, ...(m.ok ? null : { why: line(m.why, 80) || 'That did not work' }) } : null;
    case 'state': return now === null ? null : { t: 'state', now, sim: SIMS.includes(m.sim) ? (m.sim as Sim) : null, onTrack: m.onTrack === true, r: readings(m.r), race: race(m.race) };
    case 'gone': return { t: 'gone', off: m.off === true };
    default: return null;
  }
}

/* ---- the PC's clock ---- */

/** The last six round trips. */
export type Clock = { offset: number; trip: number }[];
const best = (c: Clock) => c.reduce((a, b) => (b.trip <= a.trip ? b : a));
export function tick(c: Clock, sent: number, received: number, pcNow: number): Clock {
  const r = { offset: pcNow - (sent + received) / 2, trip: received - sent };
  if (!(r.trip >= 0)) return c;
  // Each reading is out by half its trip at most. Two further apart than that means the PC's clock was set: start again.
  const moved = c.length > 0 && Math.abs(r.offset - best(c).offset) > (r.trip + best(c).trip) / 2 + 100;
  return [...(moved ? [] : c), r].slice(-6);
}
/** What to add to the phone's clock to get the PC's. Null before the first answer. */
export const offsetOf = (c: Clock) => (c.length ? best(c).offset : null);

/* ---- is the link up? ---- */

export type LinkFacts = { joined: boolean; everJoined: boolean; /** When `joined` last changed. */ changedAt: number; /** The last `here` or `state`. */ heardAt: number | null; gone: 'off' | 'removed' | null; who: boolean };
/** Why there is no link: no signal, no word from the PC, the board switched off there, this phone taken off its list, or never on it. */
export type Trouble = 'signal' | 'silent' | 'off' | 'removed' | 'unknown';
export type LinkState = 'joining' | 'up' | Trouble;
export const NO_FACTS = (now: number): LinkFacts => ({ joined: false, everJoined: false, changedAt: now, heardAt: null, gone: null, who: false });
export function linkState(f: LinkFacts, now: number): LinkState {
  if (f.gone) return f.gone;
  if (f.joined && f.heardAt !== null && now - f.heardAt < LINK_LIVES_MS) return 'up';
  if (f.who) return 'unknown';
  if (!f.joined && f.everJoined) return 'signal';
  if (now - f.changedAt < LINK_LIVES_MS) return 'joining';
  return f.joined ? 'silent' : 'signal';
}
