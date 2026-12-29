/** Every word on the home-screen widget, and when it changes. Pure: `now` is always passed in. */
import { dayLabel, duration, hhmm, known } from '../../lib/format.ts';
import { alertPath } from '../alerts/links.ts';

export type NextRace = { title: string; track: string; startsAt: string; /** I asked for a reminder: Home puts these first, so this does too. */ belled: boolean };
export type WidgetData = {
  /** When this was read. */
  at: number;
  races: NextRace[];
  /** False when the calendar could not be read, so an empty list proves nothing. */
  calendar: boolean;
  week: { monday: string; clean: number; laps: number; drivingMs: number; at: number } | null;
  pc: { on: boolean; at: number } | null;
};
export type WidgetState = WidgetData | 'signed_out' | 'locked';

/** Flat, and never null: iOS keeps these in UserDefaults, which throws on a null. Unknown is ''. */
export type WidgetProps = {
  /** Shown instead of a race. */
  note: string; noteSub: string;
  name: string; track: string; startsAt: number; /** Under a day away, so it counts down by the second. */ soon: boolean;
  /** The line above the name, or above the note. `when` is right until the next timeline entry; `date` is right for ever. Android has no timeline, so it uses the `date` ones. */
  when: string; date: string;
  week: string; weekUnit: string; weekTime: string; weekLabel: string; weekDate: string;
  pc: string; pcDate: string; pcOn: boolean;
  url: string; weekUrl: string; pcUrl: string;
};
export type WidgetEntry = { at: number; props: WidgetProps };

const DAY = 86400000;
/** Past this, whether the PC was on says nothing about now. */
const PC_FRESH = 2 * 3600000;
const MAX_RACES = 8;

/** Only what an alert may open. */
const link = (path: string) => `apexaio:/${alertPath(path) ?? '/'}`;
const EMPTY: WidgetProps = {
  note: '', noteSub: '', name: '', track: '', startsAt: 0, soon: false, when: '', date: '',
  week: '', weekUnit: '', weekTime: '', weekLabel: '', weekDate: '', pc: '', pcDate: '', pcOn: false,
  url: link('/'), weekUrl: link('/'), pcUrl: link('/pc'),
};

const APEX = { when: 'Apex AIO', date: 'Apex AIO' };

/** "Tue 30 Dec", whatever today is: dayLabel only shortens dates near its `now`. */
const dated = (d: Date) => dayLabel(d, new Date(0));
export function clip(s: string, max = 60): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1), space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
const start = (r: NextRace) => Date.parse(r.startsAt);
const upcoming = (races: NextRace[], now: number) => races.filter((r) => start(r) > now).sort((a, b) => start(a) - start(b));
const nextOf = (races: NextRace[], now: number) => { const l = upcoming(races, now); return l.find((r) => r.belled) ?? l[0]; };
/** What the timeline needs to keep: the reminders first, as `nextOf` picks them, then the calendar. */
export function keep(races: NextRace[], now: number): NextRace[] {
  const l = upcoming(races, now);
  return [...l.filter((r) => r.belled), ...l.filter((r) => !r.belled)].slice(0, MAX_RACES);
}

function raceWords(d: WidgetData, now: number): Partial<WidgetProps> {
  const url = link('/compete/schedule'), race = nextOf(d.races, now);
  if (race) {
    const at = new Date(start(race));
    return {
      url, name: clip(race.title) || 'Your next race', track: clip(race.track, 40), startsAt: at.getTime(), soon: at.getTime() - now <= DAY,
      when: `${dayLabel(at, new Date(now))} ${hhmm(at)}`, date: `${dated(at)} ${hhmm(at)}`,
    };
  }
  // A list that has run out, or was read yesterday, is not proof that nothing is on.
  const sure = d.calendar && !d.races.length && now - d.at < DAY, top = { url, when: 'Next race', date: 'Next race' };
  return sure ? { ...top, note: 'Nothing coming up', noteSub: 'Set a reminder in Apex and it shows here' } : { ...top, note: 'Open Apex to update' };
}
const weekEnd = (monday: string) => Date.parse(`${monday}T00:00:00Z`) + 7 * DAY; // the desktop's week turns over in UTC
function weekWords({ week }: WidgetData, now: number): Partial<WidgetProps> {
  if (!week || !known(week.clean) || week.clean < 0 || !(now < weekEnd(week.monday))) return {};
  const read = new Date(week.at), sameDay = dayLabel(read, new Date(now)) === 'Today';
  return {
    week: String(week.clean), weekUnit: week.clean === 1 ? 'clean lap' : 'clean laps',
    weekTime: week.laps > 0 && week.drivingMs > 0 ? duration(week.drivingMs) : '',
    weekLabel: sameDay ? 'Your week' : `Your week to ${dated(read).slice(0, 3)}`,
    weekDate: `week of ${dated(new Date(`${week.monday}T12:00:00`)).slice(4)}`,
  };
}
function pcWords({ pc }: WidgetData, now: number): Partial<WidgetProps> {
  if (!pc || !Number.isFinite(pc.at) || now - pc.at >= PC_FRESH) return {};
  const at = new Date(pc.at), is = pc.on ? 'PC on' : 'PC off';
  return { pcOn: pc.on, pc: `${is} at ${hhmm(at)}`, pcDate: `${is} at ${hhmm(at)}, ${dated(at).slice(4)}` };
}

export function buildWidget(s: WidgetState, now: number): WidgetProps {
  if (s === 'signed_out') return { ...EMPTY, ...APEX, note: 'Open Apex to sign in' };
  if (s === 'locked') return { ...EMPTY, ...APEX, note: 'Open Apex', noteSub: 'Your membership needs a look' };
  return { ...EMPTY, ...raceWords(s, now), ...weekWords(s, now), ...pcWords(s, now) };
}

/** One entry for each moment the words change. The phone draws the countdown itself. */
export function buildTimeline(s: WidgetState, now: number): WidgetEntry[] {
  const at = [now];
  if (typeof s === 'object') {
    for (const r of s.races) at.push(start(r) - DAY, start(r));
    const d = new Date(now);
    for (let i = 1; i <= 8; i++) at.push(new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getTime());
    at.push(s.at + DAY);
    if (s.pc) at.push(s.pc.at + PC_FRESH);
    if (s.week) at.push(weekEnd(s.week.monday));
  }
  const out: WidgetEntry[] = [];
  for (const t of [...new Set(at)].filter((x) => x >= now).sort((a, b) => a - b)) {
    const props = buildWidget(s, t);
    if (!out.length || JSON.stringify(props) !== JSON.stringify(out.at(-1)!.props)) out.push({ at: t, props });
  }
  return out;
}
