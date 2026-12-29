import { useQuery } from '@tanstack/react-query';
import { className, trackName } from '@/features/results/names';
import { useActivity } from '@/features/stats/data';
import { useAuth } from '@/lib/auth';
import { ApiError, rpc, source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { fromRelay, type LapRow, type Live, ownNumbers, type Own, type Pick } from './model';

export const pickKey = (p: Pick) => `${p.sim}|${p.slug ?? p.trackId ?? p.track}|${p.cls}`;
export const pickLabel = (p: Pick) => `${p.track}, ${className(p.cls, p.sim)}`;

/** Track and class pairs I have driven, newest first. */
export function useRecent(): Pick[] {
  const { data } = useActivity();
  const seen = new Map<string, Pick>();
  for (const r of data ?? []) {
    if (!r.track || !r.laps || r.car_class === 'UNKNOWN') continue;
    const p: Pick = { sim: r.track.sim, slug: r.track.slug ?? null, trackId: r.track.id, track: trackName(r.track.name, r.track.sim), cls: r.car_class };
    if (!seen.has(pickKey(p))) seen.set(pickKey(p), p);
    if (seen.size >= 12) break;
  }
  return [...seen.values()];
}

/** `null` is "looked, and there are not enough laps"; the caller keeps its last answer while this is loading or offline. */
export function useOwn(pick: Pick | null) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['fuel', 'own', userId, pick && pickKey(pick)], enabled: !!userId && !!pick, staleTime: 300_000,
    queryFn: () => source<Own | null>({
      demo: () => demoOwn(pick!),
      live: async () => {
        let id = pick!.trackId;
        if (!id) {
          if (!pick!.slug) return null;
          const { data, error } = await supabase.from('tracks').select('id').eq('sim', pick!.sim).eq('slug', pick!.slug).abortSignal(AbortSignal.timeout(12000)).maybeSingle();
          if (error) throw toApiError(error);
          if (!data) return null;
          id = data.id as string;
        }
        const { data, error } = await supabase.from('lap_consumption')
          .select('lap_ms,fuel_used_l,ve_start_pct,ve_end_pct,capacity_l,session_type,car')
          .eq('driver_id', userId!).eq('track_id', id).eq('car_class', pick!.cls).eq('clean', true).eq('is_out_lap', false).eq('is_in_lap', false).eq('wet', false)
          .order('set_at', { ascending: false }).limit(60).abortSignal(AbortSignal.timeout(12000));
        if (error) throw toApiError(error);
        return ownNumbers(data as LapRow[]);
      },
    }),
  });
}

/** My own car, if it is being relayed now. Checked when the screen opens. */
export function useLive() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['fuel', 'live', userId], enabled: !!userId, staleTime: 60_000,
    queryFn: () => source<Live | null>({
      demo: () => fromRelay({ source: 'lmu', session: { track: 'Bahrain International Circuit', type: 'practice', scheduledLengthSec: 3600 }, car: { carClass: 'GT3' }, fuel: { perLapAvgLiters: 3.28, capacityLiters: 120 } }),
      live: async () => {
        const r = await rpc<{ ok: boolean; source: { age_sec: number; payload: unknown } | null }>('driver_relay_read').catch((e) => {
          if (e instanceof ApiError && e.kind === 'not_deployed') return null;
          throw e;
        });
        return r?.source ? fromRelay(r.source.payload) : null;
      },
    }),
  });
}

function demoOwn(p: Pick): Own | null {
  const t: Record<string, [number, number, number, number]> = { Imola: [42, 104210, 2.96, 3.61], Monza: [31, 109640, 3.38, 3.97], Spa: [24, 140480, 3.94, 4.68], Bahrain: [28, 123870, 3.28, 3.9], 'Le Mans': [18, 242300, 7.62, 9.24], Fuji: [16, 101900, 2.48, 2.99] };
  const r = p.sim === 'lmu' && p.cls === 'GT3' ? t[p.track] : undefined;
  return r ? { laps: r[0], race: true, car: 'BMW GT3 Custom Team 2026 #397', lapMs: r[1], litres: r[2], energy: r[3], tank: 120 } : null;
}
