/** Which lap and which rival to open on. */
import type { MyLap, Rival } from './data.ts';

type Want = { track?: string; cls?: string; sim?: string };
/** Demo links from other screens may use a track or driver by name; live ones are always ids. */
const same = (id: string, name: string, want: string) => id === want || (id.startsWith('demo-') && (id.includes(want.toLowerCase().replace(/^demo-/, '')) || name.toLowerCase() === want.toLowerCase()));

/** The lap asked for; failing that my newest with a trace, then simply my newest. `null`: asked for one I have not driven. */
export function pickLap(mine: MyLap[], w: Want): MyLap | null {
  let pool = mine;
  if (w.track) pool = pool.filter((l) => same(l.trackId, l.trackName, w.track!));
  if (w.sim && !w.track) pool = pool.filter((l) => l.sim === w.sim);
  if (w.cls) { const c = w.cls.toUpperCase().replace(/^LMGT3$/, 'GT3'); pool = pool.filter((l) => l.cls === c); }
  return pool.find((l) => l.traceMs !== null) ?? pool[0] ?? null;
}
/** The rival asked for, else the nearest faster, else the nearest behind. Rivals come fastest first. */
export function pickRival(rivals: Rival[], myMs: number, want?: string): Rival | null {
  if (want) return rivals.find((r) => same(r.id, r.name, want)) ?? null;
  return rivals.filter((r) => r.traceMs < myMs).at(-1) ?? rivals.find((r) => r.traceMs >= myMs) ?? null;
}
export const seenKey = (track: string, cls: string, rival: string, lapMs: number) => `${track}|${cls}|${rival}|${lapMs}`;
export const WEEK_MS = 7 * 864e5;
export const isFresh = (setAt: string, now = Date.now()) => now - Date.parse(setAt) < WEEK_MS;
