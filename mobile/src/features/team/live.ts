/** Reading the relay: one request at a time, once a second while the pit wall is on screen. */
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth';
import { rpc, source } from '@/lib/data';
import { readPref, usePref, writePref } from '@/lib/store';
import { DEMO_TEAMS, demoPayload, demoRows, type Team } from './demo';
import { gapTo, GapTrend, HeavyBlocks, pickActiveSource, readDelay, rivals, type History, type Payload, type RelayRow, type Shape } from './model';

export type { Team };
export const teamsKey = ['team', 'teams'];
export function useMyTeams() {
  return useQuery({ queryKey: teamsKey, queryFn: () => source<Team[]>({ demo: () => DEMO_TEAMS, live: async () => (await rpc<Team[] | null>('my_teams')) ?? [] }) });
}

/** Which car the pit wall shows: a team's, or my own. Falls back to the first team I am still in. */
export function useWallSource() {
  const teams = useMyTeams();
  const [pick, setPick, loaded] = usePref<string>('team.source', '');
  const list = teams.data ?? [];
  const team = pick === 'me' ? null : list.find((t) => t.id === pick) ?? list[0] ?? null;
  return { teams, team, mine: !team, setPick, ready: loaded && (!teams.isPending || pick === 'me') };
}

export type Wall = {
  /** Phone clock when the read landed. */
  at: number; rows: { user_id: string; name: string; driving: boolean }[]; active: { user_id: string; name: string; ageSec: number; payload: Payload } | null;
  shape: Shape | null; history: History | null;
};
export type LastKnown = { at: number; name: string; track: string; car: string; pos: number | null };

class Reader {
  heavy = new HeavyBlocks();
  trend = new GapTrend();
  prev: string | null = null;
  fails = 0;
  lastSaved = 0;
  note(t: number, p: Payload) {
    const { me, ahead, behind } = rivals(p.standings);
    if (me) for (const r of [ahead, behind]) if (r) this.trend.add(r.slotId, t, r.inPit || me.inPit ? null : gapTo(r, me).sec);
  }
}
const readers = new Map<string, Reader>();
function readerFor(key: string, demo: boolean) {
  let r = readers.get(key);
  if (!r) {
    readers.set(key, r = new Reader());
    if (demo) for (let s = 80; s > 0; s -= 4) r.note(Date.now() - s * 1000, demoPayload(Date.now() - s * 1000));
  }
  return r;
}

type TeamRead = { ok: boolean; reason?: string; sources?: RelayRow[] };
type OwnRead = { ok: boolean; reason?: string; source?: RelayRow | null };

/** `pinned`: a driver picked by hand when several are out at once. */
export function useWall(team: Team | null, ready: boolean, pinned: string | null) {
  const { userId, demo } = useAuth();
  const focused = useIsFocused();
  const id = `${userId}|${team?.id ?? 'me'}`;
  const reader = readerFor(id, demo);
  const q = useQuery({
    queryKey: ['team', 'wall', id, pinned], enabled: ready && focused, retry: false, staleTime: 0, structuralSharing: false, gcTime: 60_000,
    refetchInterval: () => readDelay(reader.fails),
    queryFn: async (): Promise<Wall> => {
      try {
        const now = Date.now(), history = reader.heavy.historyRev();
        const args = { p_shape_rev: reader.heavy.shapeRev(now), p_history_rev: history };
        const rows = await source<RelayRow[]>({
          demo: () => (team ? demoRows(now, history) : []),
          live: async () => {
            if (!team) {
              const r = await rpc<OwnRead>('driver_relay_read', args);
              return r.source ? [r.source] : [];
            }
            const r = await rpc<TeamRead>('team_relay_read', { p_team_id: team.id, ...args });
            if (!r.ok) throw new Error(r.reason === 'not_member' ? 'You are not in that team any more.' : 'The pit wall did not answer. Trying again.');
            return r.sources ?? [];
          },
        });
        const active = pickActiveSource(rows, reader.prev, pinned);
        reader.prev = active?.user_id ?? null;
        const shape = reader.heavy.absorb(rows, active);
        const at = Date.now();
        if (active) {
          reader.note(at - active.age_sec * 1000, active.payload);
          if (!demo && at - reader.lastSaved > 15_000) {
            reader.lastSaved = at;
            const p = active.payload;
            void writePref<LastKnown>(`team.last.${id}`, { at: at - active.age_sec * 1000, name: p.car?.driverName ?? active.name, track: p.session?.track ?? '', car: p.car?.carNumber ?? '', pos: p.car?.classPosition ?? null });
          }
        }
        reader.fails = 0;
        return {
          at, shape, history: reader.heavy.history,
          rows: rows.map((r) => ({ user_id: r.user_id, name: r.name, driving: typeof r.payload?.car?.tyres?.frontLeft?.wear === 'number' })),
          active: active && { user_id: active.user_id, name: active.name, ageSec: active.age_sec, payload: active.payload },
        };
      } catch (e) { reader.fails++; throw e; }
    },
  });
  return { ...q, trend: reader.trend, id };
}

export function useLastKnown(id: string, show: boolean) {
  const [v, set] = useState<LastKnown | null>(null);
  useEffect(() => { if (show) void readPref<LastKnown | null>(`team.last.${id}`, null).then(set); }, [id, show]);
  return v;
}
/** Re-renders each `ms` while the screen is on show, and returns the time. */
export function useNow(ms = 1000) {
  const [now, set] = useState(() => Date.now());
  const focused = useIsFocused();
  useEffect(() => { if (!focused) return; set(Date.now()); const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t); }, [ms, focused]);
  return now;
}
