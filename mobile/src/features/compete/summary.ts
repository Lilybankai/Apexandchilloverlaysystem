/** What Home and the tab bar show about this section. Owned by the compete builder. */
import { useEffect, useMemo } from 'react';
import { setBadge } from '@/lib/badges';
import { dayLabel, hhmm, ordinal } from '@/lib/format';
import { useBoardRank, useFeed } from './data';
import { leagueRaces, raceLine } from './races';
import { useReminders } from './reminders';
import { leagueFromFeed } from './scheduleCore';
import { useNow } from './useNow';

export type Summary = {
  nextRace: { title: string; sub: string; when: string; startsAt: string; reminder: boolean } | null;
  /** My place on the last board I set a time on, e.g. 5. */
  boardRank: number | null;
};
/** Keeps the tab's small line in step, whichever screen opened first. */
export function useCompeteBadge(): number | null {
  const rank = useBoardRank();
  useEffect(() => { setBadge('compete', rank ? ordinal(rank) : null); }, [rank]);
  return rank;
}
export function useCompeteSummary(): Summary | null {
  const boardRank = useCompeteBadge();
  const feed = useFeed().data;
  const { list } = useReminders();
  const now = useNow(60_000);
  return useMemo(() => {
    const belled = list.filter((r) => Date.parse(r.startsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0];
    const race = leagueRaces(leagueFromFeed(feed, now)?.payload).find((r) => Date.parse(r.startsAt) > now);
    if (!feed && !belled && boardRank === null) return null;
    const pick = belled ? { title: belled.title, sub: belled.track, startsAt: belled.startsAt } : race ? { title: race.title, sub: raceLine({ ...race, facts: [] }), startsAt: race.startsAt } : null;
    const at = pick && new Date(pick.startsAt);
    return { boardRank, nextRace: pick && at ? { ...pick, when: `${dayLabel(at, new Date(now))} ${hhmm(at)}`, reminder: !!belled } : null };
  }, [boardRank, feed, list, now]);
}
