/** The small second line under each tab ("P4", "1 new"). The feature that owns a tab sets its own. */
import { useSyncExternalStore } from 'react';
export type TabKey = 'index' | 'team' | 'review' | 'compete' | 'setups';
let state: Partial<Record<TabKey, string>> = {};
const subs = new Set<() => void>();
export function setBadge(tab: TabKey, text: string | null) {
  if ((state[tab] ?? null) === text) return;
  state = { ...state, [tab]: text ?? undefined };
  subs.forEach((f) => f());
}
export const useBadges = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state, () => state);
