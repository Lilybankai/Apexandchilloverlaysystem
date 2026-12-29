/**
 * What a share card says. Pure. Every figure comes from the functions the screens use, so a card
 * can never disagree with the page it was shared from. Unknowns are left out. No other driver is named.
 */
import { lapTime } from '../../lib/format.ts';
import { weekKeys, type ActivityRow } from '../home/week.ts';
import { classesIn, gained, headline, outcome, raceTime, summarise, type EventResult, type ResultHead } from '../results/model.ts';
import { carName, className, simName, trackName } from '../results/names.ts';
import type { TraceData } from '../review/compare.ts';
import type { MyLap } from '../review/data.ts';
import { clean, totals, type BestRow } from '../stats/model.ts';

export type Fact = { value: string; label: string };
type Base = {
  /** Top line: what this is. */
  head: string; date: string | null;
  /** The one enormous fact. Digits, ':', '.', 'P' and 'DNF' only: these are drawn as outlines. */
  hero: string;
  note: string | null; title: string; sub: string | null; facts: Fact[];
  /** File name, without the ending. */
  file: string;
};
export type Line = { x: number[]; z: number[]; d: number[] };
export type ResultCard = Base & { kind: 'result'; tier: 'win' | 'podium' | 'finish' | 'dnf' };
export type PbCard = Base & { kind: 'pb'; lap: { trackId: string; cls: string; lapMs: number }; line: Line | null };
/** `days`: clean laps (or laps, when none were clean) from Monday to the last day so far. */
export type WeekCard = Base & { kind: 'week'; days: number[] };
export type ShareCard = ResultCard | PbCard | WeekCard;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function dateOf(iso: string | null): string | null {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? null : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
const slug = (...parts: string[]) => ['apex', ...parts].join(' ').normalize('NFD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const words = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(', ') || null;
const n0 = (n: number) => Math.round(n).toLocaleString('en-GB');
const count = (n: number, one: string): Fact => ({ value: n0(n), label: n === 1 ? one : `${one}s` });
const classOf = (cls: string | null, sim: string) => (cls?.trim() ? className(cls, sim) : null);

/** Null without a place to show: not in the race, disqualified, or a finish the server never confirmed. */
export function resultCard(r: ResultHead | EventResult): ResultCard | null {
  const me = r.me, state = outcome(me?.status), h = headline(me);
  if (!me || (state !== 'finished' && state !== 'DNF') || h.text === '–') return null;
  const sim = r.sim ?? 'lmu', dnf = state === 'DNF', place = Number(h.text);
  const classes = 'classification' in r ? classesIn(r.classification) : [];
  // A place in class needs the size of the class. The entry count is the whole race.
  const field = h.overall ? r.entries : classes.find((c) => c.cls === me.carClass)?.n ?? null;
  // First in class is a race win when nobody else, or no other class, was ahead.
  const inClass = !h.overall && classes.length !== 1 && (me.pos === null || me.pos > place);
  const tier = dnf ? 'dnf' : place === 1 ? 'win' : place <= 3 ? 'podium' : 'finish';
  const name = { win: inClass ? 'Class win' : 'Race win', podium: inClass ? 'Class podium' : 'Podium', finish: h.overall ? 'Overall place' : '', dnf: 'Did not finish' }[tier];
  const inField = !dnf && field && field > 1 && field >= place ? `in a field of ${field}` : '';
  const note = `${name} ${inField}`.trim();
  const up = gained(me), track = trackName(r.track, sim), hours = !dnf && me.totalMs && me.totalMs >= 3_600_000 ? raceTime(me.totalMs) : null;
  const facts: Fact[] = [];
  if (up && up > 0) facts.push({ value: `+${up}`, label: `${up === 1 ? 'place' : 'places'}${inClass ? ' overall' : ''}` });
  if (me.bestLapMs && me.bestLapMs > 0) facts.push({ value: lapTime(me.bestLapMs), label: 'best lap' });
  if (me.laps && me.laps > 0) facts.push({ value: n0(me.laps), label: `${me.laps === 1 ? 'lap' : 'laps'}${dnf ? ' done' : hours ? ` in ${hours}` : ''}` });
  const hero = dnf ? 'DNF' : `P${place}`;
  return {
    kind: 'result', tier, hero, head: r.name?.trim() || `${simName(sim)} race`, date: dateOf(r.started_at),
    note: note ? note[0]!.toUpperCase() + note.slice(1) : null, title: track, sub: words(carName(me.car), classOf(me.carClass, sim)), facts, file: slug(track, hero),
  };
}

type Best = { trackId: string; track: string; sim: string; cls: string; car: string | null; condition: string | null; lapMs: number; setAt: string };
function best(b: Best, previousMs?: number | null, trace?: TraceData | null): PbCard | null {
  const hero = lapTime(b.lapMs), track = trackName(b.track, b.sim);
  if (hero === '–') return null;
  const wet = b.condition && b.condition !== 'dry' ? `${b.condition} track` : null;
  return {
    kind: 'pb', hero, head: 'Personal best', date: dateOf(b.setAt), note: null, title: track, sub: words(carName(b.car), classOf(b.cls, b.sim), wet),
    facts: previousMs && previousMs > b.lapMs ? [{ value: `-${lapTime(previousMs - b.lapMs)}`, label: 'off my old best' }] : [],
    lap: { trackId: b.trackId, cls: b.cls, lapMs: b.lapMs }, line: lineOf(trace), file: slug(track, hero),
  };
}
/** From My stats. `previousMs`: the best this lap beat, where it is known. */
export const pbCard = (r: BestRow, previousMs?: number | null) =>
  best({ trackId: r.track_id, track: r.track?.name ?? '', sim: r.sim, cls: r.car_class, car: r.car, condition: r.condition, lapMs: r.lap_ms, setAt: r.set_at }, previousMs);
/** From Review, where the lap's own trace is already loaded. */
export const reviewCard = (l: MyLap, trace?: TraceData | null) =>
  best({ trackId: l.trackId, track: l.trackName, sim: l.sim, cls: l.cls, car: l.car, condition: l.condition, lapMs: l.boardMs, setAt: l.setAt }, null, trace);

/** The driven line, if the trace has a whole lap of it. */
export function lineOf(t: TraceData | null | undefined): Line | null {
  if (!t?.x || !t.z || !Array.isArray(t.d)) return null;
  const { x, z, d } = t, n = d.length, ok = (a: unknown[]) => a.length === n && a.every((v) => Number.isFinite(v));
  if (n < 40 || !ok(x) || !ok(z) || !ok(d) || d[0]! > 0.05 || d[n - 1]! < 0.95) return null;
  return x.some((v) => v !== x[0]) && z.some((v) => v !== z[0]) ? { x, z, d } : null;
}

/** Home's week, Monday to Sunday, from Home's rows. Null until a lap is driven. `results` undefined: not loaded, so not mentioned. */
export function weekCard(rows: ActivityRow[], results: ResultHead[] | undefined, now: Date): WeekCard | null {
  const keys = weekKeys(now), today = now.toISOString().slice(0, 10);
  // The sums only read the numbers, which Home's rows share with My stats' rows.
  const mine = clean(rows.filter((r) => keys.includes(String(r.day).slice(0, 10))) as Parameters<typeof clean>[0]).rows;
  const t = totals(mine);
  if (!t.laps) return null;
  const perDay = keys.map((k) => { const d = totals(mine.filter((r) => String(r.day).slice(0, 10) === k)); return t.clean ? d.clean : d.laps; });
  const last = Math.max(keys.indexOf(today), perDay.findLastIndex((n) => n > 0));

  const raced = (results ?? []).filter((r) => { const at = Date.parse(r.started_at ?? ''); return Number.isFinite(at) && keys.includes(new Date(at).toISOString().slice(0, 10)); });
  const races = summarise(raced).races;
  const top = raced.filter((r) => outcome(r.me?.status) === 'finished').map((r) => ({ r, h: headline(r.me) })).filter((x) => x.h.text !== '–')
    .sort((a, b) => Number(a.h.overall) - Number(b.h.overall) || Number(a.h.text) - Number(b.h.text))[0];
  const facts: Fact[] = [];
  const h = t.drivingMs / 3_600_000;
  if (h >= 0.05) facts.push({ value: `${h < 10 ? h.toFixed(1) : n0(h)} h`, label: 'on track' });
  if (t.distanceKm >= 1) facts.push({ value: `${n0(t.distanceKm)} km`, label: 'driven' });
  if (races) facts.push(count(races, 'race'));
  const [from, to] = [keys[0]!, keys[6]!].map((k) => [Number(k.slice(8, 10)), MONTHS[Number(k.slice(5, 7)) - 1]!] as const);
  const n = t.clean || t.laps;
  return {
    kind: 'week', hero: String(n), head: 'My week', date: `${from![0]}${from![1] === to![1] ? '' : ` ${from![1]}`} to ${to![0]} ${to![1]}`, note: null,
    title: `${t.clean ? 'clean ' : ''}${n === 1 ? 'lap' : 'laps'}`,
    sub: top ? `Best result P${top.h.text}${top.h.overall ? ' overall' : ''} at ${trackName(top.r.track, top.r.sim ?? 'lmu')}` : null,
    facts, days: perDay.slice(0, last + 1), file: slug('week', keys[0]!),
  };
}
