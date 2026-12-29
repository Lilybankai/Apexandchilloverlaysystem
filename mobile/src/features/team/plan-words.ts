/** The stint plan in words. Pure. */
import { duration, hhmm } from '../../lib/format.ts';
import type { Bundle, Clash, PlanRow, Race } from './planner-calc';

export const at = (t: number) => hhmm(new Date(t));
/** "You" for my own seat, the name on the lineup for everybody else. */
export function nameOf(b: Bundle, id: string | null, me: string | null): string {
  const d = b.drivers.find((x) => x.id === id);
  return !d ? 'No driver' : d.user_id && d.user_id === me ? 'You' : d.display_name;
}
export function clashText(c: Clash, name: string): string {
  const you = name === 'You';
  if (c.kind === 'nobody') return 'Nobody picked yet';
  if (c.kind === 'back_to_back') return 'Back to back stints';
  if (c.kind === 'too_long') return `Over ${duration(c.min * 60_000).replace(' 0 min', '')} without a break`;
  if (c.away.kind === 'leaves') return `${name} ${you ? 'leave' : 'leaves'} at ${at(c.away.at!)}`;
  return c.away.at ? `${name} ${you ? 'are' : 'is'} away until ${at(c.away.at)}` : `${name} ${you ? 'are' : 'is'} away then`;
}
/** What the stint is: what goes on the car before it, or a short one to the flag. */
export function stintNote(race: Race, r: PlanRow): string {
  if (r.beyondFinish) return 'After the flag, not needed';
  const before = race.rows[r.index - 1];
  if (!before) return 'Starts the race';
  if (r.end >= race.flagAt && race.flagAt - r.start < race.avgStintMs * 0.75) return 'Short run to the flag';
  return before.pitCall === 'fuel_tyres' ? 'Full tank, four tyres' : 'Full tank, same tyres';
}
export function doneNote(r: PlanRow): string {
  const len = r.actualStart !== null && r.actualEnd !== null ? duration(r.actualEnd - r.actualStart) : null;
  return [r.stint.laps ? `${r.stint.laps} laps` : null, len].filter(Boolean).join(', ') || 'Finished';
}
