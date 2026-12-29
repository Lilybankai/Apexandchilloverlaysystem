/** Results maths and wording. Pure. Real rows have gaps: no class place, no best lap, no total, a blank name. */
import { trackName } from './names.ts';

export type Me = { pos: number | null; classPos: number | null; gridPos: number | null; carClass: string | null; car: string | null; laps: number | null; bestLapMs: number | null; status: string | null; totalMs: number | null };
export type ResultHead = { event_key: string; name: string | null; track: string | null; sim: string | null; event_type: string | null; started_at: string | null; entries: number | null; me: Me | null };
export type Entry = Me & { name: string | null };
export type EventResult = ResultHead & { classification: Entry[] };

const place = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) && n >= 1 ? n : null);

export type Outcome = 'finished' | 'DNF' | 'DQ' | 'unknown';
/** LMU says "Finished Normally", iRacing "Finished"; "None" means the server never recorded a finish. */
export function outcome(status: string | null | undefined): Outcome {
  const s = (status ?? '').trim().toLowerCase();
  if (s.startsWith('finished')) return 'finished';
  if (s === 'dnf' || s === 'retired' || s === 'disconnected') return 'DNF';
  if (s === 'dq' || s === 'dsq' || s === 'disqualified') return 'DQ';
  return 'unknown';
}

/** The place to print large: in class, or overall when the feed had no class place. */
export function headline(me: Me | null): { text: string; overall: boolean } {
  if (!me) return { text: '–', overall: false };
  const o = outcome(me.status);
  if (o === 'DNF' || o === 'DQ') return { text: o, overall: false };
  const c = place(me.classPos), p = place(me.pos);
  return c ? { text: String(c), overall: false } : p ? { text: String(p), overall: true } : { text: '–', overall: false };
}
/** Overall grid to overall finish. Null unless the race was finished and both are known. */
export function gained(me: Me | null): number | null {
  if (!me || outcome(me.status) !== 'finished') return null;
  const g = place(me.gridPos), p = place(me.pos);
  return g && p ? g - p : null;
}
export function gainedText(n: number | null): string | null {
  if (n === null) return null;
  if (n === 0) return 'held place';
  return `${n > 0 ? 'up' : 'down'} ${Math.abs(n)}`;
}

export type TypeKey = 'league' | 'daily' | 'special' | 'race';
export const TYPE_NAMES: Record<TypeKey, string> = { league: 'League', daily: 'Daily', special: 'Special', race: 'Race' };
export function typeKey(t: string | null | undefined): TypeKey {
  const s = (t ?? '').toLowerCase();
  if (s === 'championship' || s === 'league') return 'league';
  if (s === 'daily') return 'daily';
  if (s.startsWith('special')) return 'special';
  return 'race';
}
export function eventTitle(r: Pick<ResultHead, 'name' | 'track' | 'sim'>): string {
  return r.name?.trim() || `${trackName(r.track, r.sim ?? 'lmu')} race`;
}

const time = (r: ResultHead) => { const t = Date.parse(r.started_at ?? ''); return Number.isFinite(t) ? t : 0; };
export function filterResults(rows: ResultHead[], f: { type: TypeKey | 'all'; sim: string | 'all' }): ResultHead[] {
  return rows.filter((r) => (f.type === 'all' || typeKey(r.event_type) === f.type) && (f.sim === 'all' || (r.sim ?? 'lmu') === f.sim)).sort((a, b) => time(b) - time(a));
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** By the phone's own calendar, newest first. `rows` are already sorted. */
export function byMonth(rows: ResultHead[], now = new Date()): { title: string; rows: ResultHead[] }[] {
  const out: { title: string; rows: ResultHead[] }[] = [];
  for (const r of rows) {
    const t = time(r), d = new Date(t);
    const title = !t ? 'No date' : d.getFullYear() === now.getFullYear() ? MONTHS[d.getMonth()]! : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    const g = out[out.length - 1];
    if (g?.title === title) g.rows.push(r); else out.push({ title, rows: [r] });
  }
  return out;
}

export type Summary = { races: number; wins: number; podiums: number; average: number | null; counted: number };
/**
 * Only races I was classified as finishing count as wins, podiums and in the average.
 * Without a class place, third overall is still a class podium; it cannot join the average.
 */
export function summarise(rows: ResultHead[]): Summary {
  let wins = 0, podiums = 0, sum = 0, counted = 0;
  const mine = rows.filter((r) => r.me);
  for (const { me } of mine) {
    if (outcome(me!.status) !== 'finished') continue;
    const c = place(me!.classPos), best = c ?? place(me!.pos);
    if (best === 1) wins++;
    if (best !== null && best <= 3) podiums++;
    if (c) { sum += c; counted++; }
  }
  return { races: mine.length, wins, podiums, average: counted ? sum / counted : null, counted };
}

export type Row = Entry & { key: string; mine: boolean; place: number | null; /** Grid place among the rows shown. */ grid: number | null; gap: string };
/**
 * The classification, whole or for one class. Gaps are to the first car shown:
 * seconds when it did the same laps, else laps down.
 */
export function classification(rows: Entry[], cls: string | null, me: Me | null): Row[] {
  const shown = rows.filter((r) => cls === null || (r.carClass ?? '') === cls)
    .sort((a, b) => (place(a.pos) ?? 1e6) - (place(b.pos) ?? 1e6));
  const lead = shown[0];
  const grid = shown.map((r) => place(r.gridPos)).filter((n): n is number => n !== null).sort((a, b) => a - b);
  return shown.map((r, i) => {
    const g = place(r.gridPos);
    return {
      ...r, key: `${r.pos ?? 'x'}-${i}`, mine: !!me && place(me.pos) !== null && r.pos === me.pos,
      place: cls === null ? place(r.pos) : place(r.classPos) ?? i + 1, grid: g ? grid.indexOf(g) + 1 : null, gap: gapTo(lead!, r, i === 0),
    };
  });
}
function gapTo(lead: Entry, r: Entry, first: boolean): string {
  const o = outcome(r.status);
  if (o === 'DNF' || o === 'DQ') return o;
  const laps = r.laps ?? 0, down = (lead.laps ?? 0) - laps;
  if (first) return r.totalMs ? raceTime(r.totalMs) : laps ? `${laps} laps` : '–';
  if (down > 0 && outcome(lead.status) === 'finished') return `+${down} lap${down === 1 ? '' : 's'}`;
  if (r.totalMs && lead.totalMs && r.totalMs >= lead.totalMs) {
    const ms = r.totalMs - lead.totalMs;
    return ms < 60000 ? `+${(ms / 1000).toFixed(3)}` : `+${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, '0')}`;
  }
  return '–';
}
export function raceTime(ms: number): string {
  const t = Math.round(ms / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
/** Classes in finishing order, with how many cars each had. */
export function classesIn(rows: Entry[]): { cls: string; n: number }[] {
  const m = new Map<string, number>();
  for (const r of [...rows].sort((a, b) => (a.pos ?? 1e6) - (b.pos ?? 1e6))) if (r.carClass) m.set(r.carClass, (m.get(r.carClass) ?? 0) + 1);
  return [...m].map(([cls, n]) => ({ cls, n }));
}
