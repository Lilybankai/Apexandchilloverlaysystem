/**
 * Polling that stops when nobody is looking. The shared hooks poll for as long as they are
 * mounted and a tab stays mounted for ever, so <PcFeed> is rendered only while the screen is
 * focused, and the screen reads what it brought in straight from the cache.
 */
import { useQueryClient, type QueryState } from '@tanstack/react-query';
import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useCommands, useMyPcs, type Command, type Pc } from '@/lib/companion';

export function PcFeed({ fast = false }: { fast?: boolean }) {
  useMyPcs();
  useCommands(fast);
  return null;
}
function useCache<T>(key: string) {
  const cache = useQueryClient().getQueryCache();
  // An unwatched query is dropped after a few minutes; keep the last answer until there is a new one.
  const last = useRef<QueryState<T> | undefined>(undefined);
  const state = useSyncExternalStore(
    // Deferred: the cache speaks up while other components are still rendering.
    useCallback((f) => cache.subscribe((e) => { if (e.query.queryKey[0] === key) queueMicrotask(f); }), [cache, key]),
    () => {
      const s = cache.find<T>({ queryKey: [key] })?.state as QueryState<T> | undefined;
      if (s && (s.data !== undefined || s.status === 'error' || !last.current)) last.current = s;
      return last.current;
    },
  );
  return { data: state?.data, error: state?.error ?? null, isError: state?.status === 'error', isPending: !state || state.status === 'pending', dataUpdatedAt: state?.dataUpdatedAt ?? 0 };
}
export const usePcsCache = () => useCache<Pc[]>('pcs');
export const useCommandsCache = () => useCache<Command[]>('commands');
