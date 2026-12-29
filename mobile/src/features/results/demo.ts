/** The sample season's races. Each classification is built around the same result the list shows. */
import type { Entry, EventResult, Me, ResultHead } from './model';

const DAY = 86_400_000;
type Seed = { key: string; days: number; name: string; track: string; sim?: string; type: string; laps: number; lap: number; cars: number; hyper?: number; place: number; grid: number; status?: string; done?: number };
const RACES: Seed[] = [
  { key: 'd1', days: 1, name: 'League round 3', track: 'SpaELMS', type: 'championship', laps: 25, lap: 139900, cars: 22, hyper: 12, place: 2, grid: 5 },
  { key: 'd2', days: 2, name: 'LMGT3 Sprint Cup', track: 'ImolaELMS', type: 'daily', laps: 11, lap: 103650, cars: 24, place: 4, grid: 9 },
  { key: 'd3', days: 5, name: 'LMGT3 Fixed', track: 'MonzaWEC', type: 'daily', laps: 11, lap: 109100, cars: 28, place: 1, grid: 3 },
  { key: 'd4', days: 4, name: '', track: 'Watkins Glen International', sim: 'iracing', type: 'race', laps: 17, lap: 104700, cars: 19, place: 3, grid: 4, status: 'Finished' },
  { key: 'd5', days: 8, name: 'League round 2', track: 'FujiWEC', type: 'championship', laps: 35, lap: 101400, cars: 21, hyper: 10, place: 6, grid: 4 },
  { key: 'd6', days: 12, name: 'WEC-Xperience', track: 'BahrainWEC', type: 'daily', laps: 14, lap: 123300, cars: 20, hyper: 14, place: 14, grid: 7, status: 'DNF', done: 5 },
  { key: 'd7', days: 16, name: '2.4 Before the 24', track: 'LeMansWEC', type: 'specialevent', laps: 35, lap: 241800, cars: 25, hyper: 17, place: 3, grid: 8 },
  { key: 'd8', days: 34, name: 'League round 1', track: 'COTAWEC', type: 'championship', laps: 28, lap: 128300, cars: 20, hyper: 9, place: 5, grid: 5 },
  { key: 'd9', days: 38, name: 'LMGT3 Sprint Cup', track: 'InterlagosWEC', type: 'daily', laps: 12, lap: 95600, cars: 26, place: 7, grid: 16 },
  { key: 'd10', days: 45, name: 'LMGT3 Fixed', track: 'PortimaoELMS', type: 'daily', laps: 11, lap: 103400, cars: 23, place: 2, grid: 2 },
];
const NAMES = ['Varga', 'Lindqvist', 'Hale', 'Marsh', 'Novak', 'Okoro', 'Brandt', 'Ferreira', 'Costa', 'Dubois', 'Keller', 'Santos', 'Moreau', 'Byrne', 'Nilsson', 'Romano', 'Petrov', 'Walsh', 'Ito', 'Schmid', 'Garnier', 'Reyes', 'Jansen', 'Kowalski', 'Murray', 'Bianchi', 'Hansen', 'Lowe', 'Vidal', 'Amari', 'Quinn', 'Sato', 'Lund', 'Meyer', 'Rossi', 'Clarke', 'Duarte', 'Falk', 'Grant', 'Horvat', 'Ivanov', 'Jokic'];
const GT = ['Ferrari 296', 'BMW M4', 'Porsche 992', 'McLaren 720S', 'Corvette Z06', 'Mercedes', 'Lexus RC F'];
const HY = ['Toyota TR010', 'Porsche 963', 'Ferrari 499P', 'Cadillac V-Series.R', 'BMW M Hybrid V8'];

function field(r: Seed): Entry[] {
  const hyper = r.hyper ?? 0, cls = r.sim === 'iracing' ? 'GT3 CLASS' : 'GT3';
  const raceMs = r.laps * r.lap + r.place * 4_000;
  const out: Entry[] = [];
  for (let i = 0; i < hyper; i++) {
    const lap = r.lap * 0.87, out1 = i === hyper - 1, laps = out1 ? 3 : Math.floor(raceMs / lap) - (i > 6 ? 1 : 0);
    out.push({ pos: i + 1, classPos: i + 1, gridPos: ((i * 5) % hyper) + 1, carClass: 'Hyper', car: HY[i % HY.length]!, name: NAMES[(i + 22) % NAMES.length]!, laps, bestLapMs: Math.round(lap - 1400 + i * 173), status: out1 ? 'DNF' : 'Finished Normally', totalMs: out1 ? null : Math.round(laps * lap + i * 6_340) });
  }
  const grids = Array.from({ length: r.cars }, (_, i) => i + 1).filter((g) => g !== r.grid);
  let other = 0;
  for (let i = 1; i <= r.cars; i++) {
    const mine = i === r.place, dnf = mine ? r.status === 'DNF' : i > r.cars - 2 || (r.status === 'DNF' && i > r.place);
    const n = other, laps = mine && r.done ? r.done : dnf ? Math.max(0, r.cars - i) * 2 : r.laps - (i > 16 ? 1 : 0);
    out.push({
      pos: hyper + i, classPos: r.sim === 'iracing' ? null : i, gridPos: hyper + (mine ? r.grid : grids[(n * 7 + 2) % grids.length]!), carClass: cls, car: mine ? 'BMW M4' : GT[n % GT.length]!,
      name: mine ? 'You' : NAMES[n]!, laps, bestLapMs: laps < 1 ? null : r.lap - 700 + Math.round(Math.abs(i - 3) * 61), status: dnf ? 'DNF' : r.status === 'Finished' ? 'Finished' : 'Finished Normally',
      totalMs: dnf ? null : Math.round(laps * r.lap + (i - 1) * 3_427 + (i * i * 211) % 1700),
    });
    if (!mine) other++;
  }
  // Two cars whose grid slots clash under the stride above would look wrong: hand out what is left in order.
  const seen = new Set<number>(), spare: number[] = [];
  for (let g = hyper + 1; g <= hyper + r.cars; g++) if (!out.some((e) => e.gridPos === g && e.carClass === cls)) spare.push(g);
  for (const e of out) { if (e.carClass !== cls) continue; if (seen.has(e.gridPos!)) e.gridPos = spare.shift() ?? null; seen.add(e.gridPos ?? -1); }
  return out;
}
function head(r: Seed, rows: Entry[]): ResultHead {
  const { name: _n, ...me } = rows.find((e) => e.name === 'You')!;
  const d = new Date(Date.now() - r.days * DAY);
  d.setHours(20, 0, 0, 0);
  return { event_key: r.key, name: r.name, track: r.track, sim: r.sim ?? 'lmu', event_type: r.type, started_at: d.toISOString(), entries: rows.length, me: me as Me };
}
export const demoResults = (): ResultHead[] => RACES.map((r) => head(r, field(r)));
export function demoResult(key: string): EventResult {
  const r = RACES.find((x) => x.key === key) ?? RACES[0]!;
  const classification = field(r);
  return { ...head(r, classification), classification };
}
