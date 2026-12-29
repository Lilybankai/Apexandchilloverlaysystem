/** Turns what the app has read into what the widget needs. Pure. */
import { leagueRaces } from '@/features/compete/races';
import type { Reminder } from '@/features/compete/remindersCore';
import { leagueFromFeed, type Feed } from '@/features/compete/scheduleCore';
import type { Week } from '@/features/home/week';
import type { Pc } from '@/lib/companion';
import { keep, type NextRace, type WidgetData } from './widget';

/** A reading and when it was made; undefined when it could not be had. */
type Read<T> = { data: T | null | undefined; at: number };
export function gather(r: { feed: Read<Feed>; week: Read<Week>; pcs: Read<Pc[]>; bells: Reminder[] }, now: number): WidgetData {
  const row = (belled: boolean) => (x: { title: string; track: string; startsAt: string }): NextRace => ({ title: x.title, track: x.track, startsAt: x.startsAt, belled });
  const w = r.week.data, on = r.pcs.data?.find((p) => p.online);
  return {
    at: r.feed.at || now, calendar: !!r.feed.data?.league,
    races: keep([...r.bells.map(row(true)), ...leagueRaces(leagueFromFeed(r.feed.data, now)?.payload).map(row(false))], now),
    week: w ? { monday: w.days[0]!.key, clean: w.clean, laps: w.laps, drivingMs: w.drivingMs, at: r.week.at } : null,
    pc: r.pcs.data?.length ? { on: !!on, at: r.pcs.at - (on?.age_sec ?? 0) * 1000 } : null,
  };
}
