/** Rivals logic: who I share boards with, how we compare, and the head to head. Pure. */
import type { MyLap } from './board';
export type LapRow = { driver_id: string; track_id: string; lap_ms: number; set_at: string };
export type ClassPick = { sim: string; cls: string; condition: string };
export type Rival = { id: string; name: string; tracks: number; /** my average minus theirs: positive, they are quicker */ avgMs: number };

/** Classes I have laps in, the one with the most tracks first; that is my main class. */
export function myClasses(mine: MyLap[], condition = 'dry'): (ClassPick & { tracks: number; last: number })[] {
  const m = new Map<string, ClassPick & { tracks: number; last: number }>();
  for (const l of mine) {
    if (l.condition !== condition) continue;
    const k = `${l.sim}|${l.car_class}`, at = Date.parse(l.set_at) || 0, c = m.get(k);
    if (c) { c.tracks++; c.last = Math.max(c.last, at); }
    else m.set(k, { sim: l.sim, cls: l.car_class, condition, tracks: 1, last: at });
  }
  return [...m.values()].sort((a, b) => b.tracks - a.tracks || b.last - a.last);
}

/** One shared lap says little, so a place in the order takes three shared tracks (or all of mine, if I have fewer). */
export const MIN_SHARED = 3;
export function rank(mine: LapRow[], laps: LapRow[], names: Map<string, string>, me: string) {
  const my = new Map(mine.map((l) => [l.track_id, l.lap_ms]));
  const by = new Map<string, number[]>();
  for (const l of laps) {
    const m = my.get(l.track_id);
    if (m === undefined || l.driver_id === me) continue;
    const a = by.get(l.driver_id);
    if (a) a.push(m - l.lap_ms); else by.set(l.driver_id, [m - l.lap_ms]);
  }
  const all: Rival[] = [...by].map(([id, g]) => ({ id, name: names.get(id) ?? 'Driver', tracks: g.length, avgMs: g.reduce((a, b) => a + b, 0) / g.length }));
  const min = Math.min(MIN_SHARED, my.size);
  const ranked = all.filter((r) => r.tracks >= min).sort((a, b) => b.avgMs - a.avgMs || b.tracks - a.tracks);
  const pos = ranked.filter((r) => r.avgMs > 0).length + 1;
  return { all, ranked, pos, min, above: ranked.slice(Math.max(0, pos - 3), pos - 1), below: ranked.slice(pos - 1, pos + 1) };
}

export type HeadLine = { trackId: string; /** mine minus theirs: minus means I am quicker */ gapMs: number; at: number };
export function headToHead(mine: LapRow[], laps: LapRow[], rival: string) {
  const theirs = new Map(laps.filter((l) => l.driver_id === rival).map((l) => [l.track_id, l]));
  const lines: HeadLine[] = [];
  for (const m of mine) {
    const t = theirs.get(m.track_id);
    if (t) lines.push({ trackId: m.track_id, gapMs: m.lap_ms - t.lap_ms, at: Math.max(Date.parse(m.set_at) || 0, Date.parse(t.set_at) || 0) });
  }
  lines.sort((a, b) => b.at - a.at);
  return { lines, me: lines.filter((l) => l.gapMs < 0).length, them: lines.filter((l) => l.gapMs > 0).length };
}
/** Bar from the middle, in percent of the whole width. Scaled to the biggest gap on show, but never so far that hundredths look like a rout. */
export function bar(gapMs: number, biggestMs: number) {
  const w = Math.min(48, (Math.abs(gapMs) / Math.max(800, biggestMs)) * 48);
  return { width: w, left: gapMs < 0 ? 50 - w : 50 };
}
export const secondsApart = (ms: number) => (Math.abs(ms) / 1000).toFixed(2);
