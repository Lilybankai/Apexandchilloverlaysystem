/** What Home and the tab bar show about this section. Owned by the team builder. */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { useAuth } from '@/lib/auth';
import { setBadge } from '@/lib/badges';
import { rpc, source, toApiError } from '@/lib/data';
import { dayLabel, known } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { demoPayload } from './demo';
import { useWallSource } from './live';
import { firstName, type RelayRow } from './model';
import { at as clockAt } from './plan-words';
import { computeRace } from './planner-calc';
import { useBundle, usePlannerEvent } from './planner';

export type Summary = {
  /** A team car is being relayed right now. */
  live: boolean;
  position: number | null;
  /** Small line: Your team is racing, P4 */
  line: string;
  /** Big line: You're in next / Reed is driving */
  headline: string;
  /** Clock time of my next stint, or time left; null when unknown. */
  clock: string | null;
};
type Lite = { user_id: string; published_at: string; driver: string | null; cls: number | null; pos: number | null; wear: number | null; type: string | null };

/** My own row cannot be selected, only read whole, so this asks once a minute and sends back the revisions it has seen. */
const seen: { user?: string; shape: number | null; history: number | null } = { shape: null, history: null };
async function ownLite(userId: string): Promise<Lite | null> {
  if (seen.user !== userId) Object.assign(seen, { user: userId, shape: null, history: null });
  const { source: r } = await rpc<{ source?: RelayRow | null }>('driver_relay_read', { p_shape_rev: seen.shape, p_history_rev: seen.history });
  if (!r) return null;
  seen.shape = r.map_shape?.revision ?? seen.shape;
  seen.history = r.history?.revision ?? seen.history;
  const c = r.payload.car;
  return {
    user_id: r.user_id, published_at: new Date(Date.now() - r.age_sec * 1000).toISOString(), driver: c?.driverName ?? null,
    cls: c?.classPosition ?? null, pos: c?.position ?? null, wear: c?.tyres?.frontLeft?.wear ?? null, type: r.payload.session?.type ?? null,
  };
}

/** Six small values out of the relay row, shared by everything that is always mounted. */
function useLite() {
  const { userId } = useAuth();
  const { team, mine, ready } = useWallSource();
  const relay = useQuery({
    queryKey: ['team', 'lite', userId, team?.id ?? 'me'], enabled: ready && !!userId, refetchInterval: mine ? 60_000 : 15_000, staleTime: 10_000, retry: false,
    queryFn: () => source<Lite | null>({
      demo: () => { const p = demoPayload(Date.now()); return { user_id: 'demo-carl', published_at: new Date().toISOString(), driver: 'Reed', cls: p.car!.classPosition!, pos: p.car!.position!, wear: 1, type: 'race' }; },
      live: async () => {
        if (mine) return ownLite(userId!);
        const q = supabase.from('team_relay')
          .select('user_id, published_at, driver:payload->car->>driverName, cls:payload->car->classPosition, pos:payload->car->position, wear:payload->car->tyres->frontLeft->wear, type:payload->session->>type')
          .eq('team_id', team!.id)
          .gt('published_at', new Date(Date.now() - 120_000).toISOString()).order('published_at', { ascending: false }).limit(6).abortSignal(AbortSignal.timeout(12_000));
        const { data, error } = await q;
        if (error) throw toApiError(error);
        const rows = (data ?? []) as unknown as Lite[];
        return rows.find((r) => known(r.wear)) ?? rows[0] ?? null;
      },
    }),
  });
  const r = relay.data;
  return { userId, team, mine, r, fresh: !!r && Date.now() - Date.parse(r.published_at) < 150_000 };
}
/** My team's car is in a race right now. */
export function useTeamRacing(): boolean {
  const { team, r, fresh } = useLite();
  return !!team && fresh && r!.type === 'race';
}

/**
 * Home is always mounted, so this never touches the full relay read (a race
 * history is ~170 KB): it asks for six small values out of the row.
 */
export function useTeamSummary(): Summary | null {
  const { userId, team, mine, r, fresh } = useLite();
  const { event } = usePlannerEvent(120_000);
  const bundle = useBundle(event && event.status !== 'finished' ? event.id : undefined, 60_000);

  const s = useMemo<Summary | null>(() => {
    const now = Date.now();
    const pos = fresh ? [r!.cls, r!.pos].find((p) => known(p) && p > 0) ?? null : null;
    const b = event && bundle.data?.event.id === event.id ? bundle.data : null;
    const race = b ? computeRace(b, now) : null;
    const running = !!race?.started && !race.over && b!.event.status !== 'finished';
    const me = b?.drivers.find((d) => d.user_id === userId);
    const next = race?.next != null ? race.rows[race.next]! : null;
    const inNext = running && !!me && !!next && next.stint.driver_id === me.id && !next.beyondFinish;
    const driver = fresh ? r!.driver || team?.members.find((m) => m.user_id === r!.user_id)?.name || 'Driver' : null;
    const mineNow = fresh && r!.user_id === userId;
    if (fresh || running) {
      const cur = race?.current != null ? race.rows[race.current]!.stint.driver_id : null;
      const curName = b?.drivers.find((d) => d.id === cur);
      const who = driver ?? (curName ? curName.display_name : null);
      const racing = running || r?.type === 'race';
      return {
        live: fresh, position: pos,
        line: `${mine && !running ? 'Your car is' : 'Your team is'} ${racing ? 'racing' : 'on track'}${pos ? `, P${pos}` : ''}`,
        headline: inNext ? "You're in next" : mineNow || (curName && curName.user_id === userId && !driver) ? "You're driving" : who ? `${firstName(who)} is driving` : 'Race under way',
        clock: inNext ? clockAt(next!.start) : null,
      };
    }
    if (event && race && !race.started && race.start > now && race.start - now < 7 * 86_400_000) {
      return { live: false, position: null, line: 'Next team race', headline: event.name, clock: `${dayLabel(new Date(race.start))} ${clockAt(race.start)}` };
    }
    return null;
  }, [r, fresh, event, bundle.data, userId, team, mine]);

  const badge = s?.live ? (s.position ? `P${s.position}` : 'Live') : null;
  useEffect(() => { setBadge('team', badge); }, [badge]);
  return s;
}
