/** The demo's races: the one running now, and a 24 hour race still being planned. Nothing here is a real person. */
import { demoBundle, DEMO_ME } from './demo.ts';
import { generateDraft, type Avail, type Bundle } from './planner-calc.ts';

const ID = 'demo-next';
/** Saturday at 16:00 on this phone, at least two days off. */
function saturday(now: number): string {
  const d = new Date(now + 2 * 86_400_000);
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7));
  d.setHours(16, 0, 0, 0);
  return d.toISOString();
}
function nextRace(now: number): Bundle {
  const drivers = [['n-you', DEMO_ME, 'You'], ['n-carl', 'demo-carl', 'Reed'], ['n-dev', 'demo-dev', 'Dev'], ['n-mara', null, 'Mara'], ['n-ollie', 'demo-ollie', 'Ollie']] as const;
  // Hour by hour from 16:00. Ollie has not said yet.
  const free: Record<string, string> = { 'n-you': 'YYYYYYYYNNNNNNNNYYYYYYYY', 'n-carl': 'YYYYYYMMNNNNNNYYYYYYYYYY', 'n-dev': 'NNYYYYYYYYYYNNNNNNNNYYYY', 'n-mara': 'NNNNNNMYYYYYYYYYYYNNNNNN' };
  const b: Bundle = {
    event: {
      id: ID, team_id: 'demo-planner', name: 'Le Mans 24 Hours', car_number: '46', start_at_utc: saturday(now), actual_start_at_utc: null, length_min: 1440, planned_stint_min: 42,
      min_drivers_per_hour: 2, max_continuous_min: 180, strategy: 'doubles', status: 'draft', track_id: 'circuit-de-la-sarthe_13624', class: 'GT3', tyre_allocation: 72,
      basis: { tank: 100, perLap: 9.24, lapSec: 242.3, pitSec: 75, tyreSec: 12 }, notes: 'Meet in voice 45 minutes before the start.', sent_at: null,
    },
    drivers: drivers.map(([id, user_id, display_name], sort) => ({ id, user_id, display_name, sort })),
    availability: Object.entries(free).flatMap(([driver_id, v]) => [...v].map((value, hour_index) => ({ event_id: ID, driver_id, hour_index, value: value as Avail }))),
    stints: [],
  };
  b.stints = generateDraft(b, 'doubles').map((s) => ({ ...s, id: `demo-n${s.seq}`, event_id: ID, actual_start_at: null, actual_end_at: null, laps: null, tyre_change: null, status: 'planned' }));
  return b;
}
export function demoRaces(now: number): Bundle[] {
  const live = demoBundle();
  return [{ ...live, event: { ...live.event, track_id: 'circuit-de-spa-francorchamps-endurance_6982', class: 'GT3', tyre_allocation: 28 } }, nextRace(now)];
}
