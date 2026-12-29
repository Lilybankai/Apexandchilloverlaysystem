import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { demoActivity, demoBests, demoSessions } from './demo';
import type { ActivityRow, BestRow } from './model';

const PAGE = 1000; // PostgREST returns at most this many rows
const limit = () => AbortSignal.timeout(12000);

/** One small row per day, track and class: a year of driving is a few hundred. */
export function useActivity() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['stats', 'activity', userId], enabled: !!userId, staleTime: 120_000,
    queryFn: () => source<ActivityRow[]>({
      demo: demoActivity,
      live: async () => {
        const out: ActivityRow[] = [];
        for (let from = 0; ; from += PAGE) {
          const { data, error } = await supabase.from('driver_activity_days')
            .select('day,car_class,laps,clean_laps,distance_m,driving_ms,track:tracks(id,sim,slug,name)').eq('driver_id', userId!)
            .order('day', { ascending: false }).order('track_id').order('car_class').range(from, from + PAGE - 1).abortSignal(limit());
          if (error) throw toApiError(error);
          out.push(...(data as unknown as ActivityRow[]));
          if (data.length < PAGE) return out;
        }
      },
    }),
  });
}
/** Everyone's bests are readable, so this must ask for mine. */
export function useBests() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['stats', 'bests', userId], enabled: !!userId, staleTime: 120_000,
    queryFn: () => source<BestRow[]>({
      demo: demoBests,
      live: async () => {
        const { data, error } = await supabase.from('driver_best_laps')
          .select('track_id,car_class,lap_ms,car,sim,set_at,condition,track:tracks(id,name)').eq('driver_id', userId!)
          .order('set_at', { ascending: false }).limit(PAGE).abortSignal(limit());
        if (error) throw toApiError(error);
        return data as unknown as BestRow[];
      },
    }),
  });
}
export type Sessions = { race: number; practice: number; qualifying: number; stops: number };
/** Counted by the database: a busy driver has thousands of these rows. */
export function useSessions(from: string | null, sim: string) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['stats', 'sessions', userId, from, sim], enabled: !!userId, staleTime: 120_000,
    queryFn: () => source<Sessions>({
      demo: () => demoSessions(from),
      live: async () => {
        const count = async (table: 'lap_consumption' | 'pit_stops', at: string, session: string) => {
          let q = supabase.from(table).select('id', { count: 'exact', head: true }).eq('driver_id', userId!).eq('session_type', session);
          if (from) q = q.gte(at, `${from}T00:00:00Z`);
          if (sim !== 'all') q = q.eq('sim', sim);
          const { count: n, error } = await q.abortSignal(limit());
          if (error) throw toApiError(error);
          return n ?? 0;
        };
        const [race, practice, qualifying, stops] = await Promise.all([count('lap_consumption', 'set_at', 'race'), count('lap_consumption', 'set_at', 'practice'), count('lap_consumption', 'set_at', 'qualifying'), count('pit_stops', 'stopped_at', 'race')]);
        return { race, practice, qualifying, stops };
      },
    }),
  });
}
