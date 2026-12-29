import { useEffect } from 'react';
import { setBadge } from '@/lib/badges';
import { usePref } from '@/lib/store';
import { useMyLaps, useRivals } from './data.ts';
import { isFresh, pickLap, pickRival, seenKey } from './pick.ts';
import { nameOf } from './tips.ts';
import { shortTrack } from './tracks.ts';

/** What Home and the tab bar show about this section. Owned by the review builder. */
export type Summary = {
  /** Hale is quicker at Imola */
  title: string;
  sub: string;
  /** Positive: they are quicker. */
  gapMs: number;
  href: string;
  /** Set within the last few days and not opened yet. */
  isNew: boolean;
};
/** Comparisons already opened, newest last. */
export const SEEN_PREF = 'review.seen';

export function useReviewSummary(): Summary | null {
  const mine = useMyLaps().data;
  const lap = mine ? pickLap(mine, {}) : null;
  const rivals = useRivals(lap).data;
  const [seen, , loaded] = usePref<string[]>(SEEN_PREF, []);
  const rival = lap?.traceMs && rivals ? pickRival(rivals, lap.traceMs) : null;
  const gapMs = rival ? lap!.traceMs! - rival.traceMs : 0;
  const isNew = !!rival && loaded && gapMs > 0 && isFresh(rival.setAt) && !seen.includes(seenKey(lap!.trackId, lap!.cls, rival.id, rival.traceMs));
  useEffect(() => { setBadge('review', isNew ? '1 new' : null); }, [isNew]);
  if (!lap || !rival) return null;
  const who = nameOf(rival.name), where = shortTrack(lap.trackName);
  return {
    title: gapMs > 0 ? `${who} is quicker at ${where}` : gapMs < 0 ? `You're quicker than ${who} at ${where}` : `You and ${who} are level at ${where}`,
    sub: gapMs > 0 ? 'See where you lose it, corner by corner' : 'See where you gain it, corner by corner',
    gapMs, isNew,
    href: `/review?track=${encodeURIComponent(lap.trackId)}&cls=${encodeURIComponent(lap.cls)}&rival=${encodeURIComponent(rival.id)}`,
  };
}
