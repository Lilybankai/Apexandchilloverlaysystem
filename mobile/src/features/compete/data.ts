/** Every read for the Compete tab. */
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '@/lib/auth';
import { rpc, source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { boardsFrom, type BoardOption, type BoardPick, type BoardRow, type FilterRow, type MyLap } from './board';
import { demoBoard, demoFeed, demoFilters, demoLaps, demoMyLaps, demoNames } from './demo';
import { SIMS, type Sim } from './names';
import type { ClassPick, LapRow } from './rivals';
import type { Feed } from './scheduleCore';

const MIN = 60_000;
const PAGE = 1000;
type Page = PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
/** PostgREST stops at 1000 rows without saying so. The order must be stable across pages. */
async function pages<T>(get: (from: number, to: number) => Page): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 20 * PAGE; from += PAGE) {
    const { data, error } = await get(from, from + PAGE - 1);
    if (error) throw toApiError(error);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}
const soon = () => AbortSignal.timeout(12000);

/** All my best laps, newest first: the default board, my main class and Home's badge come from this one read. */
export function useMyLaps() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['compete', 'mine', userId], enabled: !!userId, staleTime: 5 * MIN,
    queryFn: () => source<MyLap[]>({
      demo: demoMyLaps,
      live: async () => {
        type Raw = Omit<MyLap, 'track_name'> & { tracks: { name: string } | null };
        const rows = await pages<Raw>((a, b) => supabase.from('driver_best_laps').select('sim,track_id,car_class,condition,lap_ms,set_at,tracks(name)')
          .eq('driver_id', userId!).order('set_at', { ascending: false }).order('id').range(a, b).abortSignal(soon()));
        return rows.map(({ tracks, ...r }) => ({ ...r, track_name: tracks?.name ?? '' }));
      },
    }),
  });
}

/** The boards that hold laps, per sim. A sim without any is not offered. */
export function useBoards() {
  const { userId } = useAuth();
  const qs = useQueries({
    queries: SIMS.map(({ key }) => ({
      queryKey: ['compete', 'boards', key, userId], staleTime: 10 * MIN,
      queryFn: () => source<BoardOption[]>({
        demo: () => boardsFrom(demoFilters(key)),
        live: async () => boardsFrom(await pages<FilterRow>((a, b) => supabase.rpc('leaderboard_filters', { p_sim: key }).range(a, b).abortSignal(soon()))),
      }),
    })),
  });
  const bySim = new Map<Sim, BoardOption[]>();
  SIMS.forEach(({ key }, i) => { const d = qs[i]!.data; if (d?.length) bySim.set(key, d); });
  return {
    bySim, sims: SIMS.filter((s) => bySim.has(s.key)), loading: qs.some((q) => q.isPending),
    error: qs.find((q) => q.error)?.error ?? null, refetch: () => Promise.all(qs.map((q) => q.refetch())),
  };
}

export function useBoard(sim: Sim, b: BoardPick | null) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['compete', 'board', sim, b?.trackId, b?.cls, b?.condition, userId], enabled: !!b, staleTime: 2 * MIN,
    // Whole board at once (the server's own ceiling): my place and my neighbours have to be in it.
    queryFn: () => source<BoardRow[]>({
      demo: () => demoBoard(sim, b!.trackId, b!.condition),
      live: () => rpc<BoardRow[]>('leaderboard', { p_sim: sim, p_track_id: b!.trackId, p_car_class: b!.cls, p_car: null, p_limit: 500, p_condition: b!.condition }),
    }),
  });
}

/** Everyone's laps in one class, at the tracks I have a lap at. */
export function useClassLaps(pick: ClassPick | null, tracks: string[]) {
  const { userId } = useAuth();
  const ids = useMemo(() => [...tracks].sort(), [tracks]);
  return useQuery({
    queryKey: ['compete', 'class', pick?.sim, pick?.cls, pick?.condition, ids, userId], enabled: !!pick && ids.length > 0, staleTime: 5 * MIN, placeholderData: keepPreviousData,
    queryFn: () => source<{ laps: LapRow[]; names: Map<string, string> }>({
      demo: () => ({ laps: pick!.sim === 'lmu' && pick!.condition === 'dry' ? demoLaps() : ids.flatMap((t) => demoBoard(pick!.sim, t, pick!.condition).filter((r) => !r.is_you).map((r) => ({ ...r, track_id: t }))), names: new Map(demoNames().map((n) => [n.id, n.display_name])) }),
      live: async () => {
        const laps = await pages<LapRow>((a, b) => supabase.from('driver_best_laps').select('driver_id,track_id,lap_ms,set_at')
          .eq('sim', pick!.sim).eq('car_class', pick!.cls).eq('condition', pick!.condition).in('track_id', ids).neq('driver_id', userId!).order('id').range(a, b).abortSignal(soon()));
        const who = [...new Set(laps.map((l) => l.driver_id))];
        const names = new Map<string, string>();
        // Ids go in the address, so a hundred at a time.
        for (let i = 0; i < who.length; i += 100) {
          const { data, error } = await supabase.from('public_drivers').select('id,display_name').in('id', who.slice(i, i + 100)).abortSignal(soon());
          if (error) throw toApiError(error);
          for (const d of data ?? []) names.set(d.id, d.display_name || 'Driver');
        }
        return { laps, names };
      },
    }),
  });
}

export function useFeed() {
  const { userId } = useAuth();
  return useQuery({ queryKey: ['compete', 'feed', userId], staleTime: 30 * MIN, queryFn: () => source<Feed>({ demo: demoFeed, live: () => rpc<Feed>('schedule_feed_read') }) });
}

/** My place on the last board I set a time on. Counts the quicker laps instead of reading the board. */
export function useBoardRank(): number | null {
  const { userId } = useAuth();
  const last = useMyLaps().data?.[0];
  return useQuery({
    queryKey: ['compete', 'rank', userId, last?.track_id, last?.car_class, last?.condition, last?.lap_ms], enabled: !!last, staleTime: 15 * MIN,
    queryFn: () => source<number>({
      demo: () => demoBoard(last!.sim, last!.track_id, last!.condition).find((r) => r.is_you)?.rank ?? 1,
      live: async () => {
        const { count, error } = await supabase.from('driver_best_laps').select('id', { count: 'exact', head: true })
          .eq('sim', last!.sim).eq('track_id', last!.track_id).eq('car_class', last!.car_class).eq('condition', last!.condition).lt('lap_ms', last!.lap_ms).abortSignal(soon());
        if (error) throw toApiError(error);
        return (count ?? 0) + 1;
      },
    }),
  }).data ?? null;
}
/** Is the "race about to start" alert on? Unknown counts as on: it is on in every preset. */
export function useRaceAlerts() {
  const { userId } = useAuth();
  const q = useQuery({
    queryKey: ['compete', 'race_soon', userId], staleTime: MIN, retry: false,
    queryFn: () => source<boolean>({
      demo: () => true,
      live: async () => (await rpc<{ prefs?: { alerts?: Record<string, boolean> } | null }>('companion_prefs_get')).prefs?.alerts?.race_soon !== false,
    }),
  });
  return { on: q.data ?? true, known: !q.isPending };
}
