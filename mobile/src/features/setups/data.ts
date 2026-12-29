/** Reads and the one write (a rating). The phone never calls download_setup: the PC does when it installs. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBlocked } from '@/features/safety/data';
import { useAuth } from '@/lib/auth';
import { rpc, source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { demoFile, demoLaps, demoRecent, demoSetups } from './demo';
import { className, clean, venue, type MyLap, type RawSetup, type Recent, type Setup } from './logic';

const demoStars = new Map<string, number>();
const withDemoStars = (rows: RawSetup[]) => rows.map((r) => {
  const mine = demoStars.get(r.id);
  return mine ? { ...r, myStars: mine, avgStars: Math.round((((r.avgStars ?? 0) * r.ratingCount + mine) / (r.ratingCount + 1)) * 10) / 10, ratingCount: r.ratingCount + 1 } : r;
});

export function useSetups(staleTime = 5 * 60_000) {
  const hidden = useBlocked().data?.setups;
  return useQuery({
    queryKey: ['setups', 'browse'], staleTime,
    queryFn: () => source<Setup[]>({ demo: () => clean(withDemoStars(demoSetups())), live: async () => clean(await rpc<RawSetup[]>('browse_setups')) }),
    // Setups from people you have blocked are left out.
    select: (rows) => (hidden?.length ? rows.filter((s) => !hidden.includes(s.id)) : rows),
  });
}

type Joined = { car_class: string | null; tracks: { name: string } | { name: string }[] | null };
const trackOf = (r: Joined) => (Array.isArray(r.tracks) ? r.tracks[0] : r.tracks)?.name ?? '';

/** The track and class I drove last in Le Mans Ultimate. */
export function useRecent() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['setups', 'recent', userId], staleTime: 10 * 60_000, enabled: !!userId,
    queryFn: () => source<Recent | null>({
      demo: () => demoRecent,
      live: async () => {
        const day = await supabase.from('driver_activity_days').select('car_class, tracks!inner(name, sim)').eq('driver_id', userId!).eq('tracks.sim', 'lmu')
          .order('day', { ascending: false }).order('updated_at', { ascending: false }).limit(1);
        if (day.error) throw toApiError(day.error);
        let row = day.data[0] as Joined | undefined;
        if (!row) {
          const lap = await supabase.from('driver_best_laps').select('car_class, tracks!inner(name, sim)').eq('driver_id', userId!).eq('tracks.sim', 'lmu').order('set_at', { ascending: false }).limit(1);
          if (lap.error) throw toApiError(lap.error);
          row = lap.data[0] as Joined | undefined;
        }
        return row ? { track: venue(trackOf(row)), cls: className(row.car_class) } : null;
      },
    }),
  });
}
export function useMyLaps(enabled: boolean) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['setups', 'mylaps', userId], staleTime: 10 * 60_000, enabled: enabled && !!userId,
    queryFn: () => source<MyLap[]>({
      demo: () => demoLaps,
      live: async () => {
        const { data, error } = await supabase.from('driver_best_laps').select('car_class, lap_ms, condition, tracks!inner(name, sim)').eq('driver_id', userId!).eq('tracks.sim', 'lmu');
        if (error) throw toApiError(error);
        return (data as (Joined & { lap_ms: number; condition: string | null })[]).map((r) => ({ track: trackOf(r), cls: className(r.car_class), ms: r.lap_ms, condition: r.condition }));
      },
    }),
  });
}
/** The setup file itself, for its values. */
export const useSetupFile = (id: string | null) => useQuery({
  queryKey: ['setups', 'file', id], enabled: !!id, staleTime: 60 * 60_000,
  queryFn: () => source<string>({
    demo: () => demoFile(id!),
    live: async () => {
      const { data, error } = await supabase.from('setups').select('svm').eq('id', id!).maybeSingle();
      if (error) throw toApiError(error);
      if (!data) throw new Error('This setup is no longer shared.');
      return (data.svm as string | null) ?? '';
    },
  }),
});

const REASONS: Record<string, string> = {
  not_downloaded: 'You can rate it once it is installed on your PC.', own_setup: 'You cannot rate your own setup.', not_found: 'This setup is no longer shared.',
};
export function useRate() {
  const qc = useQueryClient();
  const { userId } = useAuth();
  return useMutation({
    mutationFn: ({ setup, stars, lapMs }: { setup: Setup; stars: number; lapMs: number | null }) => source<void>({
      demo: () => { demoStars.set(setup.id, stars); },
      live: async () => {
        // A new score replaces the whole row. Keep the lap the PC proved on this setup, if there is one.
        const old = await supabase.from('setup_ratings').select('lap_ms, lap_on_setup').eq('setup_id', setup.id).eq('user_id', userId!).maybeSingle();
        if (old.error) throw toApiError(old.error);
        const keep = !!old.data?.lap_on_setup;
        const r = await rpc<{ ok: boolean; reason?: string }>('rate_setup', { p_id: setup.id, p_stars: stars, p_lap_ms: keep ? old.data!.lap_ms : lapMs ?? old.data?.lap_ms ?? null, p_lap_on_setup: keep });
        if (!r.ok) throw new Error(REASONS[r.reason ?? ''] ?? 'Your rating was not saved. Try again.');
      },
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['setups', 'browse'] }),
  });
}
