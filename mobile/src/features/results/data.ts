import { useQuery } from '@tanstack/react-query';
import { unwrap } from '@/lib/companion';
import { useAuth } from '@/lib/auth';
import { rpc, source } from '@/lib/data';
import { demoResult, demoResults } from './demo';
import type { EventResult, ResultHead } from './model';

type Reply<T> = ({ ok: true } & T) | { ok: false; reason: string };
export function useResults() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['results', userId], enabled: !!userId, staleTime: 60_000,
    queryFn: () => source<ResultHead[]>({
      demo: demoResults,
      live: async () => unwrap(await rpc<Reply<{ results: ResultHead[] | null }>>('my_results', { p_limit: 100 })).results ?? [],
    }),
  });
}
/** A classification never changes once it is in, so it is only read once. */
export function useEventResult(key: string | null) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['result', userId, key], enabled: !!userId && !!key, staleTime: Infinity,
    queryFn: () => source<EventResult>({
      demo: () => demoResult(key!),
      live: async () => {
        const r = unwrap(await rpc<Reply<{ result: EventResult }>>('event_result', { p_event_key: key! })).result;
        return { ...r, classification: Array.isArray(r.classification) ? r.classification : [] };
      },
    }),
  });
}
