/** The scrubber's place on the lap. Moves on the UI thread; only what prints numbers re-renders. */
import { useMemo, useSyncExternalStore } from 'react';
import { useSharedValue, type SharedValue } from 'react-native-reanimated';

export type Cursor = { sv: SharedValue<number>; set: (d: number) => void; get: () => number; sub: (f: () => void) => () => void };
export function useCursor(): Cursor {
  const sv = useSharedValue(0);
  return useMemo(() => {
    let now = 0;
    const subs = new Set<() => void>();
    return {
      sv, get: () => now,
      set: (d) => { if (d === now) return; now = d; sv.value = d; subs.forEach((f) => f()); },
      sub: (f) => { subs.add(f); return () => { subs.delete(f); }; },
    };
  }, [sv]);
}
export const useCursorAt = (c: Cursor) => useSyncExternalStore(c.sub, c.get, c.get);
