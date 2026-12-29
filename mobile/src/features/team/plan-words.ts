/** The stint plan in words. Pure. */
import { dayLabel, duration, hhmm } from '../../lib/format.ts';
import { LMU_CIRCUITS } from '../fuel/typical.ts';
import { HOUR, type Bundle, type Clash, type Cover, type PlanRow, type Race, type Strategy } from './planner-calc.ts';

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

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const weekday = (t: number) => WEEKDAY[new Date(t).getDay()]!;
/** "21:10", with the day when it is most of a day away. */
export const when = (t: number, now: number) => (t - now < 20 * HOUR ? at(t) : `${weekday(t)} ${at(t)}`);
/** "Sat 3 Jan", always with the date; near days can be Today and Tomorrow. */
export function dayName(t: number, near = true): string {
  const d = new Date(t), label = dayLabel(d);
  return near && /^To/.test(label) ? label : dayLabel(d, new Date(0));
}
/** 90 -> "1 h 30 min", 120 -> "2 h" */
export const long = (min: number) => duration(min * 60_000).replace(' 0 min', '');
export const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
/** "You drive 21:10 and 03:40", from when each of my turns starts. */
export function youDrive(starts: number[], now: number): string {
  // The day is said once, not with every time, and stays on the same line as its time.
  const show = starts.slice(0, starts.length > 6 ? 5 : 6).map((t, i) => (i && weekday(t) === weekday(starts[i - 1]!) ? at(t) : when(t, now).replace(' ', '\u00a0'))), more = starts.length - show.length;
  return `You drive ${list(more ? [...show, `${more} more`] : show)}`;
}
export const lateText = (min: number): string => (Math.abs(min) < 2 ? 'On the planned times' : `${long(Math.abs(min))} ${min > 0 ? 'later' : 'earlier'} than planned`);

export const STRATEGY: Record<Strategy, string> = { singles: 'Every stint', doubles: 'Every 2 stints', triples: 'Every 3 stints', triples_doubles_ends: 'Every 3, first and last after 2' };
/** The desktop writes a track map's key and the phone a track's slug: the same name with a length on the end, rounded differently. */
const plain = (id: string) => id.replace(/[-_]\d{4,5}$/, '');
export const circuitOf = (id: string | null | undefined) => (id ? LMU_CIRCUITS.find((c) => plain(c.slug) === plain(id)) ?? null : null);

export type TellReply = { ok: boolean; reason?: string; told?: number };
/** What "Send plan to team" and "Ask for hours" did, in one line. */
export function tellText(kind: 'send' | 'ask', r: TellReply): { text: string; good: boolean } {
  const n = r.told ?? 0;
  if (r.ok && n > 0) return { text: `${n} ${n === 1 ? 'driver' : 'drivers'} ${kind === 'send' ? 'told' : 'asked'}`, good: true };
  // `told` counts only the drivers an alert can reach.
  if (r.ok) return { good: true, text: kind === 'send' ? 'Plan sent, but nobody has alerts switched on for it' : 'No alert went out: everyone has filled in their hours or has alerts switched off' };
  if (r.reason === 'nothing_changed') return { good: true, text: "Nobody told: no driver's stints have changed since last time" };
  if (r.reason === 'no_drivers') return { good: true, text: kind === 'send' ? 'Nobody to tell: no driver with Apex has a stint' : 'Nobody to ask: no driver with Apex is in this race' };
  return { good: false, text: r.reason === 'too_soon' ? 'You asked a short while ago. You can ask again 6 hours after the last time.' : r.reason === 'not_manager' ? 'Only a team manager can do that.' : r.reason === 'not_member' ? 'You are not in this team any more.' : 'That race is not there any more.' };
}
/** 20:00, 2000, 930 or 9 as minutes past midnight. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(text.trim());
  const h = Number(m?.[1]), min = Number(m?.[2] ?? 0);
  return m && h < 24 && min < 60 ? h * 60 + min : null;
}
/** "Too few drivers from 02:00 to 05:00", the worst stretch first in words, the rest counted. Null when every hour is covered. */
export function coverText(cover: Cover[], now: number): string | null {
  const runs: Cover[][] = [];
  for (const c of cover) {
    if (c.level === 'ok' || c.at + HOUR <= now) continue;
    const last = runs.at(-1);
    if (last && last.at(-1)!.hour === c.hour - 1 && last[0]!.level === c.level) last.push(c); else runs.push([c]);
  }
  const r = runs.find((x) => x[0]!.level === 'gap') ?? runs[0];
  if (!r) return null;
  const more = runs.length - 1;
  return `${r[0]!.level === 'gap' ? 'Too few drivers' : 'Only maybes'} from ${when(r[0]!.at, now)} to ${at(r.at(-1)!.at + HOUR)}${more ? `, and ${more} more ${more === 1 ? 'stretch' : 'stretches'}` : ''}`;
}
