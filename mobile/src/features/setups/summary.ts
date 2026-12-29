import { useMemo } from 'react';
import { usePref } from '@/lib/store';
import { useRecent, useSetups } from './data';
import { summarise } from './logic';

/** What Home and the tab bar show about this section. Owned by the setups builder. */
export type Summary = {
  /** Two new Bahrain setups */
  title: string;
  sub: string;
  rating: number | null;
  newCount: number;
};
export const OPENED = 'setups.openedAt';
export const WEEK = 7 * 86400000;

export function useSetupsSummary(): Summary | null {
  const setups = useSetups(30 * 60_000);
  const recent = useRecent();
  const [opened, , loaded] = usePref<number>(OPENED, 0);
  return useMemo(() => {
    if (!setups.data || recent.isPending || !loaded) return null;
    return summarise(setups.data, recent.data ?? null, opened || Date.now() - WEEK);
  }, [setups.data, recent.isPending, recent.data, opened, loaded]);
}
