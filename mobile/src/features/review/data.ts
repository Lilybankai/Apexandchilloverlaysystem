/** Reads for the review screen: my traced laps, who else is on that board with a trace, and the traces. */
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import { DEMO_USER, useAuth } from '@/lib/auth';
import { rpc, source, toApiError } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import type { Lap, TraceData, TraceSetup } from './compare.ts';
import { demoLaps, DEMO_TRACK } from './demo.ts';

export type MyLap = {
  trackId: string; trackName: string; lengthM: number | null; sim: string; cls: string; car: string; condition: string;
  /** When I last set a board time here. */
  setAt: string;
  boardMs: number;
  /** The lap my PC sent a trace for; it can be another lap than the board's. */
  traceMs: number | null;
};
export type Rival = { id: string; name: string; car: string; boardMs: number; traceMs: number; setAt: string };

const MIN = 60_000;
type Res<T> = { data: T | null; error: { code?: string; message?: string } | null };
async function rows<T>(q: { abortSignal: (s: AbortSignal) => PromiseLike<unknown> }): Promise<T[]> {
  const { data, error } = (await q.abortSignal(AbortSignal.timeout(12000))) as Res<T[]>;
  if (error) throw toApiError(error);
  return data ?? [];
}

type BestRow = { track_id: string; car_class: string; lap_ms: number; car: string; sim: string; set_at: string; condition: string; tracks: { name: string; length_m: number | null } | null };
type TraceMeta = { driver_id: string; track_id: string; car_class: string; lap_ms: number; car: string; set_at: string };

async function fetchMyLaps(uid: string): Promise<MyLap[]> {
  const [best, traced] = await Promise.all([
    rows<BestRow>(supabase.from('driver_best_laps').select('track_id,car_class,lap_ms,car,sim,set_at,condition,tracks(name,length_m)').eq('driver_id', uid).order('set_at', { ascending: false }).limit(500)),
    rows<TraceMeta>(supabase.from('lap_traces').select('driver_id,track_id,car_class,lap_ms,car,set_at').eq('driver_id', uid).limit(500)),
  ]);
  const seen = new Map<string, MyLap>();
  for (const b of best) {
    const key = `${b.track_id}|${b.car_class}`;
    const t = traced.find((x) => x.track_id === b.track_id && x.car_class === b.car_class);
    const had = seen.get(key);
    // One lap per track and class. A track can have dry, damp and wet bests: use the one the trace belongs to.
    if (had && t?.lap_ms !== b.lap_ms) continue;
    seen.set(key, {
      trackId: b.track_id, trackName: b.tracks?.name ?? 'Unknown track', lengthM: b.tracks?.length_m ?? null, sim: b.sim, cls: b.car_class,
      car: b.car, condition: b.condition, setAt: had?.setAt ?? b.set_at, boardMs: b.lap_ms, traceMs: t?.lap_ms ?? null,
    });
  }
  return [...seen.values()];
}

type BoardRow = { driver_id: string; display_name: string; car: string; lap_ms: number; set_at: string };
async function fetchRivals(uid: string, lap: MyLap): Promise<Rival[]> {
  const [board, traced] = await Promise.all([
    rpc<BoardRow[]>('leaderboard', { p_sim: lap.sim, p_track_id: lap.trackId, p_car_class: lap.cls, p_car: null, p_limit: 500, p_condition: lap.condition }),
    rows<TraceMeta>(supabase.from('lap_traces').select('driver_id,track_id,car_class,lap_ms,car,set_at').eq('track_id', lap.trackId).eq('car_class', lap.cls).limit(1000)),
  ]);
  const byDriver = new Map(traced.map((t) => [t.driver_id, t]));
  return board.flatMap((b) => {
    const t = byDriver.get(b.driver_id);
    return t && b.driver_id !== uid ? [{ id: b.driver_id, name: b.display_name, car: t.car, boardMs: b.lap_ms, traceMs: t.lap_ms, setAt: t.set_at }] : [];
  }).sort((a, b) => a.traceMs - b.traceMs);
}

type TraceReply = { found: false } | { found: true; lapMs: number; car: string; setAt: string; s1Ms: number | null; s2Ms: number | null; s3Ms: number | null; data: TraceData; setup: TraceSetup | null };
async function fetchLap(driverId: string, name: string, lap: MyLap): Promise<Lap | null> {
  const r = await rpc<TraceReply>('get_lap_trace', { p_driver_id: driverId, p_track_id: lap.trackId, p_car_class: lap.cls });
  if (!r.found) return null;
  const s = [r.s1Ms, r.s2Ms, r.s3Ms];
  return {
    driverId, name, lapMs: r.lapMs, car: r.car, setAt: r.setAt, data: r.data, setup: r.setup,
    // iRacing circuits can have more than three sectors; those come with the trace.
    sectorsMs: r.data.sectorsMs?.length ? r.data.sectorsMs : s.every((v): v is number => typeof v === 'number' && v > 0) ? s as number[] : null,
  };
}

const demoMine = (): MyLap[] => {
  const you = demoLaps().find((l) => l.driverId === DEMO_USER)!;
  const base = { trackId: DEMO_TRACK.id, trackName: DEMO_TRACK.name, lengthM: DEMO_TRACK.lengthM, sim: 'lmu', cls: 'GT3', car: you.car, condition: 'dry', setAt: you.setAt, boardMs: you.lapMs, traceMs: you.lapMs };
  // The same laps the sample leaderboards show; only Imola has traces to compare.
  const rest: [string, string, number, number, number][] = [
    ['monza', 'Autodromo Nazionale Monza', 5781, 108220, 5], ['spa', 'Circuit de Spa-Francorchamps', 6982, 138655, 9],
    ['bahrain', 'Bahrain International Circuit', 5387, 122310, 12], ['lemans', 'Circuit de la Sarthe', 13624, 238904, 16], ['fuji', 'Fuji Speedway', 4536, 100532, 24],
  ];
  return [base, ...rest.map(([t, trackName, lengthM, boardMs, days]) => ({ ...base, trackId: `demo-${t}`, trackName, lengthM, boardMs, traceMs: null, setAt: new Date(Date.now() - days * 864e5).toISOString() }))];
};

type Opts = Pick<UseQueryOptions, 'enabled'>;
export function useMyLaps(o: Opts = {}) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['review', 'mine', userId], enabled: !!userId && o.enabled !== false, staleTime: 10 * MIN, gcTime: 24 * 60 * MIN,
    queryFn: () => source({ demo: demoMine, live: () => fetchMyLaps(userId!) }),
  });
}
export function useRivals(lap: MyLap | null) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['review', 'rivals', userId, lap?.trackId, lap?.cls, lap?.condition], enabled: !!userId && !!lap?.traceMs, staleTime: 10 * MIN, gcTime: 24 * 60 * MIN,
    queryFn: () => source<Rival[]>({
      demo: () => demoLaps().filter((l) => l.driverId !== DEMO_USER).map((l) => ({ id: l.driverId, name: l.name, car: l.car, boardMs: l.lapMs, traceMs: l.lapMs, setAt: l.setAt })).sort((a, b) => a.traceMs - b.traceMs),
      live: () => fetchRivals(userId!, lap!),
    }),
  });
}
/** One driver's trace. Keyed by the lap time too, so a new lap is fetched and an old one never is twice. */
export function useLap(driverId: string | null, name: string, lap: MyLap | null, lapMs: number | null) {
  return useQuery({
    queryKey: ['review', 'lap', driverId, lap?.trackId, lap?.cls, lapMs], enabled: !!driverId && !!lap && lapMs !== null, staleTime: 60 * MIN, gcTime: 6 * 60 * MIN,
    queryFn: () => source<Lap | null>({
      demo: () => demoLaps().find((l) => l.driverId === driverId) ?? null,
      live: () => fetchLap(driverId!, name, lap!),
    }),
  });
}
