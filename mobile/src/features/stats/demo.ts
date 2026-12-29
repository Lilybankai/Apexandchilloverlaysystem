/** The sample season's driving. The last seven days add up to the 41 clean laps Home shows. */
import { demoMyLaps } from '@/features/compete/demo';
import type { Sessions } from './data';
import { addDays, bounds, between, totals, utcDay, type ActivityRow, type BestRow } from './model';

const TRACKS: [string, string, string, number, number, string][] = [
  ['imola', 'lmu', 'Autodromo Enzo e Dino Ferrari', 4901, 104600, 'GT3'], ['monza', 'lmu', 'Autodromo Nazionale Monza', 5781, 110100, 'GT3'],
  ['spa', 'lmu', 'Circuit de Spa-Francorchamps', 6982, 140900, 'GT3'], ['bahrain', 'lmu', 'Bahrain International Circuit', 5387, 124500, 'GT3'],
  ['lemans', 'lmu', 'Circuit de la Sarthe', 13624, 243100, 'GT3'], ['fuji', 'lmu', 'Fuji Speedway', 4536, 102300, 'GT3'],
  ['ir-wgi', 'iracing', 'Watkins Glen International', 5423, 105900, 'GT3 CLASS'], ['monza', 'lmu', 'Autodromo Nazionale Monza', 5781, 101500, 'LMP2'],
];
const SLUGS: Record<string, string> = {
  imola: 'autodromo-enzo-e-dino-ferrari_4901', monza: 'autodromo-nazionale-monza_5781', spa: 'circuit-de-spa-francorchamps_6982',
  bahrain: 'bahrain-international-circuit_5387', lemans: 'circuit-de-la-sarthe_13624', fuji: 'fuji-speedway_4536',
};
const row = (day: string, t: number, laps: number, clean: number): ActivityRow => {
  const [id, sim, name, len, ms, cls] = TRACKS[t]!;
  return { day, car_class: cls, laps, clean_laps: clean, distance_m: laps * len, driving_ms: Math.round(laps * ms * 0.98), track: { id, sim, name, slug: SLUGS[id] } };
};
/** Oldest to newest: Home's week of clean laps, by track. */
const WEEK: [number, number, number][] = [[1, 7, 6], [6, 11, 9], [3, 5, 4], [0, 17, 14], [2, 10, 8]];
const WEEK_DAYS = [6, 4, 3, 1, 0];
export function demoActivity(): ActivityRow[] {
  const today = utcDay(new Date());
  const out = WEEK.map(([t, laps, cl], i) => row(addDays(today, -WEEK_DAYS[i]!), t, laps, cl));
  for (let d = 7; d < 260; d++) {
    const r = (d * 7919) % 97;
    if (r > 44 || (d > 72 && d < 84)) continue;
    const laps = 6 + ((d * 31) % 29), t = [0, 1, 2, 3, 1, 4, 5, 6, 0, 7][(d * 13) % 10]!;
    out.push(row(addDays(today, -d), t, t === 4 ? Math.ceil(laps / 3) : laps, Math.round((t === 4 ? Math.ceil(laps / 3) : laps) * (0.74 + (r % 16) / 100))));
  }
  return out;
}
export const demoBests = (): BestRow[] => [
  ...demoMyLaps().map((l) => ({ track_id: l.track_id, car_class: l.car_class, lap_ms: l.lap_ms, car: 'BMW M4', sim: l.sim, set_at: l.set_at, condition: l.condition, track: { id: l.track_id, name: l.track_name } })),
  { track_id: 'monza', car_class: 'LMP2', lap_ms: 99872, car: 'Oreca 07', sim: 'lmu', set_at: new Date(Date.now() - 33 * 86_400_000).toISOString(), condition: 'dry', track: { id: 'monza', name: 'Autodromo Nazionale Monza' } },
];
export function demoSessions(from: string | null): Sessions {
  const n = totals(between(demoActivity(), from, bounds('all', utcDay(new Date())).to)).laps;
  const race = Math.round(n * 0.52), qualifying = Math.round(n * 0.11);
  return { race, qualifying, practice: n - race - qualifying, stops: Math.round(race / 19) };
}
