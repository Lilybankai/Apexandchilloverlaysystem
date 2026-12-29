/**
 * Driving totals. Pure. The desktop files each lap under its UTC day, so every
 * sum here is done on UTC day stamps: a clock change or a month end cannot
 * lose or double a day.
 */
export type ActivityRow = { day: string; car_class: string; laps: number; clean_laps: number; distance_m: number; driving_ms: number; track: { id: string; sim: string; name: string; slug?: string } | null };
export type RangeKey = 'week' | 'month' | 'year' | 'all';
export const RANGE_DAYS: Record<RangeKey, number | null> = { week: 7, month: 30, year: 365, all: null };

const DAY = 86_400_000;
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY));
export const weekday = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const shortDay = (day: string) => `${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][weekday(day)]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
export const monthOf = (day: string) => MON[Number(day.slice(5, 7)) - 1]!;

/** A row at the server's 24-hour ceiling is a counting fault, not a day's driving. */
export const isBroken = (r: ActivityRow) => r.driving_ms >= DAY;
export function clean(rows: ActivityRow[]): { rows: ActivityRow[]; broken: number } {
  const ok = rows.filter((r) => !isBroken(r));
  return { rows: ok, broken: rows.length - ok.length };
}
export const inSim = (rows: ActivityRow[], sim: string | 'all') => (sim === 'all' ? rows : rows.filter((r) => (r.track?.sim ?? 'lmu') === sim));
export function simsIn(rows: ActivityRow[]): string[] {
  return [...new Set(rows.map((r) => r.track?.sim).filter((s): s is string => !!s))].sort((a, b) => ['lmu', 'iracing', 'r3e'].indexOf(a) - ['lmu', 'iracing', 'r3e'].indexOf(b));
}

/** Inclusive day bounds; `from` null means since the start. */
export function bounds(range: RangeKey, today: string): { from: string | null; to: string; prevFrom: string | null; prevTo: string | null } {
  const n = RANGE_DAYS[range];
  if (n === null) return { from: null, to: today, prevFrom: null, prevTo: null };
  const from = addDays(today, 1 - n);
  return { from, to: today, prevFrom: addDays(from, -n), prevTo: addDays(from, -1) };
}
/** The upper bound is loose by a day: near midnight the PC may already be on tomorrow. */
export const between = (rows: ActivityRow[], from: string | null, to: string | null) => rows.filter((r) => (from === null || r.day >= from) && (to === null || r.day <= to));

export type Totals = { laps: number; clean: number; cleanPct: number | null; distanceKm: number; drivingMs: number; days: number };
export function totals(rows: ActivityRow[]): Totals {
  let laps = 0, cl = 0, m = 0, ms = 0;
  const days = new Set<string>();
  for (const r of rows) { laps += r.laps; cl += r.clean_laps; m += r.distance_m; ms += r.driving_ms; if (r.laps > 0) days.add(r.day); }
  return { laps, clean: cl, cleanPct: laps ? (cl / laps) * 100 : null, distanceKm: m / 1000, drivingMs: ms, days: days.size };
}

export type Ranked = { key: string; label: string; sim: string; laps: number; drivingMs: number };
export function rank(rows: ActivityRow[], by: 'track' | 'class'): Ranked[] {
  const m = new Map<string, Ranked>();
  for (const r of rows) {
    const sim = r.track?.sim ?? 'lmu';
    const label = by === 'track' ? r.track?.name ?? '' : r.car_class;
    const key = `${sim}|${by === 'track' ? r.track?.id ?? '' : label}`;
    const g = m.get(key) ?? { key, label, sim, laps: 0, drivingMs: 0 };
    g.laps += r.laps; g.drivingMs += r.driving_ms;
    m.set(key, g);
  }
  return [...m.values()].filter((g) => g.laps > 0).sort((a, b) => b.laps - a.laps || a.label.localeCompare(b.label));
}

export type HeatCell = { day: string; laps: number; level: 0 | 1 | 2 | 3 | 4; future: boolean };
/** `weeks` columns, Monday at the top, this week last. Levels are quarters of the busiest day shown. */
export function heat(rows: ActivityRow[], today: string, weeks: number): HeatCell[][] {
  const per = new Map<string, number>();
  for (const r of rows) per.set(r.day, (per.get(r.day) ?? 0) + r.laps);
  const start = addDays(today, -weekday(today) - (weeks - 1) * 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const max = Math.max(1, ...days.map((d) => per.get(d) ?? 0));
  const cells = days.map((day): HeatCell => {
    const laps = per.get(day) ?? 0;
    return { day, laps, level: laps ? (Math.min(4, Math.ceil((laps / max) * 4)) as 1 | 2 | 3 | 4) : 0, future: day > today };
  });
  return Array.from({ length: weeks }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/**
 * Weeks in a row with at least one lap. Weeks, not days: laps are filed under UTC
 * days, so an evening either side of midnight would break or invent a day streak.
 * A week that has only just started does not end the run.
 */
export function weekStreak(rows: ActivityRow[], today: string): number {
  const driven = new Set(rows.filter((r) => r.laps > 0).map((r) => addDays(r.day, -weekday(r.day))));
  let w = addDays(today, -weekday(today)), n = 0;
  if (!driven.has(w)) w = addDays(w, -7);
  while (driven.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

export type BestRow = { track_id: string; car_class: string; lap_ms: number; car: string | null; sim: string; set_at: string; condition: string | null; track: { id: string; name: string } | null };
export type BestGroup = { trackId: string; track: string; sim: string; rows: BestRow[]; newest: string };
/** One group per track, the track with the newest best first; dry before wet, then quickest. */
export function bestsByTrack(rows: BestRow[]): BestGroup[] {
  const m = new Map<string, BestGroup>();
  for (const r of rows) {
    const g = m.get(r.track_id) ?? { trackId: r.track_id, track: r.track?.name ?? '', sim: r.sim, rows: [], newest: '' };
    g.rows.push(r);
    if (r.set_at > g.newest) g.newest = r.set_at;
    m.set(r.track_id, g);
  }
  const wet = (r: BestRow) => ['dry', 'damp', 'wet'].indexOf(r.condition ?? 'dry');
  const out = [...m.values()].sort((a, b) => b.newest.localeCompare(a.newest));
  for (const g of out) g.rows.sort((a, b) => wet(a) - wet(b) || a.lap_ms - b.lap_ms);
  return out;
}
