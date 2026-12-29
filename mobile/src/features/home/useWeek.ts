import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { buildWeek, weekKeys, type ActivityRow } from './week';

/** The demo always shows the finished week from the design, so it reads as Sunday. */
const DEMO_CLEAN = [6, 0, 9, 4, 0, 14, 8];
const DEMO_MIN = [19, 0, 29, 13, 0, 44, 25];

export function useWeek() {
  const { userId, demo } = useAuth();
  const now = new Date();
  const keys = weekKeys(now);
  const q = useQuery({
    queryKey: ['week', userId, keys[0]],
    enabled: !!userId,
    queryFn: () => source<ActivityRow[]>({
      demo: () => keys.map((day, i) => ({ day, laps: Math.round(DEMO_CLEAN[i]! * 1.2), clean_laps: DEMO_CLEAN[i]!, driving_ms: DEMO_MIN[i]! * 60000, distance_m: DEMO_CLEAN[i]! * 5400 })),
      live: async () => {
        const { data, error } = await supabase.from('driver_activity_days')
          .select('day,laps,clean_laps,driving_ms,distance_m')
          .eq('driver_id', userId!).gte('day', keys[0]!).lte('day', keys[6]!)
          .retry(false).abortSignal(AbortSignal.timeout(12000)); // React Query does the retrying
        if (error) throw toApiError(error);
        return data as ActivityRow[];
      },
    }),
  });
  const shown = demo ? new Date(`${keys[6]}T12:00:00Z`) : now;
  return { ...q, week: q.data ? buildWeek(q.data, shown) : null };
}
