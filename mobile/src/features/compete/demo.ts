/** The design's sample season, as rows of the same shape the server returns. One set of laps feeds the boards and the rivals. */
import { DEMO_USER } from '@/lib/auth';
import type { BoardRow, FilterRow, MyLap } from './board';
import type { LapRow } from './rivals';
import type { Feed } from './scheduleCore';

const DAY = 86400000;
/** [id, name as the game writes it, my lap, days ago I set it] */
const TRACKS: [string, string, number, number][] = [
  ['imola', 'Autodromo Enzo e Dino Ferrari', 102814, 2], ['monza', 'Autodromo Nazionale Monza', 108220, 5], ['spa', 'Circuit de Spa-Francorchamps', 138655, 9],
  ['bahrain', 'Bahrain International Circuit', 122310, 12], ['lemans', 'Circuit de la Sarthe', 238904, 16], ['fuji', 'Fuji Speedway', 100532, 24],
  ['cota', 'Circuit of the Americas', 126981, 31], ['interlagos', 'Autódromo José Carlos Pace', 94677, 38], ['portimao', 'Algarve International Circuit', 102233, 45],
  ['silverstone', 'Silverstone Grand Prix Circuit - WEC', 119874, 52], ['sebring', 'Sebring International Raceway', 120318, 60],
];
/** My lap minus theirs in ms, by track in the order above; null is no lap there. */
const DRIVERS: [string, string, (number | null)[]][] = [
  ['Varga', 'Ferrari 296', [912, 640, 871, 702, 1410, 588, 760, 495, 612, 830, 574]],
  ['Lindqvist', 'BMW M4', [437, 512, 390, 288, 905, 341, 420, null, 365, 402, null]],
  ['Hale', 'Porsche 992', [204, 112, -341, -87, -612, -140, 96, 73, -58, 131, -205]],
  ['Marsh', 'McLaren 720S', [-61, 402, 218, 95, 733, 210, 184, -44, 156, -92, 121]],
  ['Novak', 'Ferrari 296', [-122, -255, -480, -310, 90, -164, -201, -83, 47, -266, -190]],
  ['Okoro', 'Porsche 992', [-305, -140, 66, -222, 118, -174, -260, 81, -97, 54, -133]],
  ['Brandt', 'Mercedes', [null, 260, 302, null, 640, 118, null, 90, null, 205, 166]],
];
const REST = ['Ferreira', 'Costa', 'Dubois', 'Keller', 'Santos', 'Moreau', 'Byrne', 'Nilsson', 'Romano', 'Petrov', 'Walsh', 'Ito', 'Schmid', 'Garnier', 'Reyes', 'Jansen', 'Kowalski', 'Murray', 'Bianchi', 'Hansen', 'Lowe', 'Vidal', 'Amari', 'Quinn'];
const CARS = ['Ferrari 296', 'BMW M4', 'Porsche 992', 'McLaren 720S', 'Corvette Z06', 'Aston Martin Vantage', 'Mercedes', 'Lexus RC F'];
REST.forEach((n, i) => DRIVERS.push([n, CARS[i % CARS.length]!, TRACKS.map((_, t) => ((i * 5 + t * 3) % 7 < 3 && t > 0 ? null : -(380 + i * 131 + ((i * 37 + t * 53) % 90))))]));

const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const id = (n: string) => `demo-${n.toLowerCase()}`;
export const demoNames = () => DRIVERS.map(([n]) => ({ id: id(n), display_name: n }));

const IRACING: [string, string, number][] = [['Okoro', 'Porsche 992', 103551], ['You', 'BMW M4', 103819], ['Varga', 'Ferrari 296', 103904], ['Brandt', 'Mercedes', 104360], ['Hale', 'Porsche 992', 104712], ['Marsh', 'McLaren', 105020], ['Costa', 'Ferrari 296', 105388], ['Walsh', 'BMW M4', 105941], ['Reyes', 'Porsche 992', 106702]];
const WGI = 'Watkins Glen International';

export const demoMyLaps = (): MyLap[] => [
  ...TRACKS.map(([t, name, ms, d]) => ({ sim: 'lmu', track_id: t, track_name: name, car_class: 'GT3', condition: 'dry', lap_ms: ms, set_at: ago(d) })),
  { sim: 'lmu', track_id: 'spa', track_name: TRACKS[2]![1], car_class: 'GT3', condition: 'wet', lap_ms: 155120, set_at: ago(20) },
  { sim: 'iracing', track_id: 'ir-wgi', track_name: WGI, car_class: 'GT3 CLASS', condition: 'dry', lap_ms: 103819, set_at: ago(4) },
];
/** Everyone else's LMGT3 dry laps. */
export const demoLaps = (): LapRow[] => DRIVERS.flatMap(([n, , gaps], i) => gaps.flatMap((g, t) => (g === null ? [] : [{ driver_id: id(n), track_id: TRACKS[t]![0], lap_ms: TRACKS[t]![2] - g, set_at: ago(TRACKS[t]![3] + (i % 3)) }])));

export function demoBoard(sim: string, trackId: string, condition: string): BoardRow[] {
  const mk = (n: string, car: string, lap_ms: number, days: number, trace: boolean): Omit<BoardRow, 'rank'> => ({
    driver_id: n === 'You' ? DEMO_USER : id(n), display_name: n, car, lap_ms, set_at: ago(days), is_you: n === 'You', has_trace: trace, condition, wetness: condition === 'dry' ? null : 0.62, legacy_wet: false,
  });
  let rows: Omit<BoardRow, 'rank'>[] = [];
  const t = TRACKS.findIndex((x) => x[0] === trackId);
  if (sim === 'iracing') rows = IRACING.map(([n, c, ms], i) => mk(n, c, ms, n === 'You' ? 4 : 5 + i, true));
  else if (condition === 'wet') rows = [mk('Lindqvist', 'BMW M4', 154380, 20, false), mk('You', 'BMW M4', 155120, 20, false), mk('Hale', 'Porsche 992', 155934, 20, false)];
  else if (t >= 0) {
    const [, , mine, d] = TRACKS[t]!;
    rows = [mk('You', 'BMW M4', mine, d, true), ...DRIVERS.flatMap(([n, car, g], i) => (g[t] === null ? [] : [mk(n, car, mine - g[t]!, d + 1 + (i % 9), i % 6 !== 5)]))];
  }
  return rows.sort((a, b) => a.lap_ms - b.lap_ms).map((r, i) => ({ ...r, rank: i + 1 }));
}
export function demoFilters(sim: string): FilterRow[] {
  const f = (track_id: string, track_name: string, car_class: string, condition: string, laps: number) => ({ track_id, track_name, car_class, car: 'Any', condition, laps });
  if (sim === 'lmu') return [...TRACKS.map(([t, n]) => f(t, n, 'GT3', 'dry', demoBoard('lmu', t, 'dry').length)), f('spa', TRACKS[2]![1], 'GT3', 'wet', 3)];
  return sim === 'iracing' ? [f('ir-wgi', WGI, 'GT3 CLASS', 'dry', IRACING.length)] : [];
}

const PORTIMAO = 'M37.2 68.9L20.6 11.9L20.9 8.5L22.4 5.6L26.1 2.5L30.1 0.6L34.2 0L39 0.6L42.8 1.9L44.3 3.6L43.6 5.5L39 8.1L37.2 10L36 13.3L35.8 16.8L48 58.2L50 59.1L51.9 57.2L53.1 43.7L52 38.3L46.3 26.6L45.4 21.6L46.1 18.7L47.7 16L50 13.5L52.1 12.7L54.5 13.5L56.2 16.5L57.9 34.7L58.8 38.5L60.3 41.6L64.6 46.2L75.6 52.3L78 54.6L79.3 56.9L79.3 59.4L77.7 61.6L74.9 63L65.7 65.5L62.9 67.8L60.5 71.7L59.3 75.5L58.5 81.6L59 83.7L60.4 84.9L62.5 85.1L64.4 84.1L69 77.1L72.2 74.8L74.2 74.6L76.3 75.7L77.6 77.4L78.3 79.9L77.9 82.8L76.6 85.7L70.1 93.9L66.5 97.1L61.3 99.3L57.2 100L53 99.5L49.1 97.6L45.8 94.6L42.9 89.1L37.3 69.4Z';
const SPA = 'M46.2 47.6L42 37.6L40.4 29.6L40.3 25.9L40.9 25.2L42.7 24.7L42.8 23L29.6 3L28.9 0.5L29.9 0L32.1 0.5L40.8 5.6L44.5 8.9L52.1 17.2L57.8 21.9L61.6 30.5L67.4 38.8L70 43.8L80.6 75.3L81.1 78.9L78.7 83.3L79.8 87.8L79 90.8L67.7 99.5L65.6 100L64 99.1L63.5 97.8L63.9 96.2L65.1 94.9L69.4 92.4L70.3 90.8L70.3 88.9L67.5 81L64.4 68.1L61.8 65.3L58.3 64.3L54.2 65.3L50.8 68.4L49.5 71.1L45.7 82.8L43.7 85.5L41.2 86.1L37.3 84.8L34.8 85.5L32.8 87.7L29.4 94.2L27.2 95.6L25 95.2L21.5 93L19.1 89.6L18.8 86.9L19.5 84.3L23.3 77.9L28.7 72.9L39.2 66.5L42.8 62.5L46.5 54.2L46.8 51L46.3 47.9Z';
const every = (step: number, from: number) => Array.from({ length: Math.ceil((1440 - from) / step) }, (_, i) => from + i * step);
/** The next such weekday at that hour, phone time. */
function nextAt(weekday: number, hour: number) {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7));
  if (d.getTime() < Date.now() + 3600000) d.setDate(d.getDate() + 7);
  return d.toISOString();
}
export function demoFeed(): Feed {
  const site = 'https://www.thesimgrid.com/championships';
  const at = new Date(Date.now() - 1200000).toISOString();
  const round = (rid: number, name: string, track: string, startsAt: string) => ({ id: rid, name, startsAt, ended: false, status: 'upcoming', track: { name: track }, signupUrl: site });
  return {
    ok: true,
    league: { fetched_at: at, age_sec: 1200, payload: { ok: true, leagues: [
      { id: 1, name: 'Thursday league', label: 'Thursday league', hint: 'LMGT3', url: site, resultsUrl: site, accepting: true, races: [round(11, 'League round 4', 'Bahrain (WEC)', nextAt(4, 20))] },
      { id: 2, name: 'Saturday league', label: 'Saturday league', hint: 'Hypercar & LMGT3', url: site, resultsUrl: site, accepting: true, races: [round(21, 'Multi-class round 6', 'Spa-Francorchamps (WEC)', nextAt(6, 20))] },
      { id: 3, name: 'Team endurance', label: 'Team endurance', hint: 'LMGT3', url: site, accepting: true, races: [round(31, 'Team endurance', 'Le Mans (WEC)', nextAt(0, 14))] },
    ] } },
    dailies: { fetched_at: at, age_sec: 1200, payload: { ok: true, weekStart: new Date(Date.now() - 2 * DAY).toISOString(), series: [], tiers: [
      { key: 'beginner', label: 'Beginner', badge: 'Bronze', events: [
        { title: 'LMGT3 fixed', track: '6 Hours of Portimao', classes: ['LMGT3'], raceMin: 20, fixedSetup: true, minutesUtc: every(45, 5), map: { d: PORTIMAO, view: 100 } },
        { title: 'LMP3 sprint', track: '4 Hours of Imola', classes: ['LMP3'], raceMin: 20, fixedSetup: true, minutesUtc: every(45, 25) }] },
      { key: 'intermediate', label: 'Intermediate', badge: 'Silver', events: [
        { title: 'LMP2 open', track: '6 Hours of Monza', classes: ['LMP2'], raceMin: 30, fixedSetup: false, minutesUtc: every(60, 40) },
        { title: 'LMGT3 open', track: '4 Hours of Spa-Francorchamps', classes: ['LMGT3'], raceMin: 30, fixedSetup: false, minutesUtc: every(60, 15), map: { d: SPA, view: 100 } }] },
      { key: 'advanced', label: 'Advanced', badge: 'Gold', events: [
        { title: 'Hypercar', track: 'Rolex 6 Hours Of Sao Paulo', classes: ['Hypercar'], raceMin: 40, fixedSetup: false, minutesUtc: every(90, 30) },
        { title: 'Multi-class', track: '8 Hours of Bahrain', classes: ['Hypercar', 'LMGT3'], raceMin: 60, fixedSetup: false, minutesUtc: every(90, 55) }] },
    ] } },
  };
}
