/** The stint planner's tables (`planner` schema): row level security is the boundary, writes are plain updates. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { rpc, source, toApiError } from '@/lib/data';
import { usePref } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { demoBundle } from './demo';
import { HOUR, pickEvent, type Avail, type Bundle, type Change, type PlanEvent, type Stint, type TyreChange } from './planner-calc';

const db = () => supabase.schema('planner' as 'public');
export type PlanTeam = { id: string; name: string; role: 'manager' | 'driver' };
type Overview = { teams: PlanTeam[]; events: PlanEvent[] };
type Res<T> = { data: T | null; error: { code?: string; message: string } | null };
function must<T>(r: Res<T>): T { if (r.error) throw wording(r.error); return r.data as T; }
function wording(e: { code?: string; message: string }) {
  if (e.code === '42501') return new Error('Only a team manager can change that.');
  if (e.code === 'P0002') return new Error('No team has that code. Check it with whoever shared it.');
  return toApiError(e);
}
const limit = () => AbortSignal.timeout(12_000);

let demo: Bundle | null = null;
const demoState = () => (demo ??= demoBundle());

/** My planner teams and their events. Light: Home reads this too. */
export function usePlannerOverview(every: number | false = 60_000) {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['planner', 'overview', userId], enabled: !!userId, refetchInterval: every, staleTime: 30_000,
    queryFn: () => source<Overview>({
      demo: () => ({ teams: [{ id: 'demo-planner', name: 'Apex Endurance', role: 'manager' }], events: [demoState().event] }),
      live: async () => {
        const rows = must(await db().from('team_members').select('role, teams(id, name)').eq('user_id', userId!).abortSignal(limit()) as unknown as Res<{ role: PlanTeam['role']; teams: { id: string; name: string } | null }[]>);
        const teams = rows.flatMap((r) => (r.teams ? [{ ...r.teams, role: r.role }] : []));
        if (!teams.length) return { teams, events: [] };
        const events = must(await db().from('events').select('*').in('team_id', teams.map((t) => t.id))
          .gte('start_at_utc', new Date(Date.now() - 60 * 24 * HOUR).toISOString()).order('start_at_utc', { ascending: false }).limit(40).abortSignal(limit()) as unknown as Res<PlanEvent[]>);
        return { teams, events };
      },
    }),
  });
}
/** The event on show: the one picked by hand, else the one running or next. */
export function usePlannerEvent(every?: number | false) {
  const overview = usePlannerOverview(every);
  const [picked, pick] = usePref<string>('planner.event', '');
  const events = overview.data?.events ?? [];
  // A race under way always wins over an old choice.
  const best = pickEvent(events, Date.now());
  const event = events.find((e) => e.id === picked && e.status !== 'finished') ?? best ?? null;
  const team = overview.data?.teams.find((t) => t.id === event?.team_id) ?? null;
  return { overview, events, event, team, manager: team?.role === 'manager', pick };
}

const bundleKey = (id: string | undefined) => ['planner', 'event', id];
export function useBundle(id: string | undefined, every: number | false = 60_000) {
  return useQuery({
    queryKey: bundleKey(id), enabled: !!id, refetchInterval: every, staleTime: 10_000,
    queryFn: () => source<Bundle>({
      demo: () => { const d = demoState(); return { ...d, stints: d.stints.map((s) => ({ ...s })), availability: [...d.availability], event: { ...d.event } }; },
      live: async () => {
        const [event, drivers, availability, stints] = await Promise.all([
          db().from('events').select('*').eq('id', id!).abortSignal(limit()).single(), db().from('event_drivers').select('*').eq('event_id', id!).order('sort').abortSignal(limit()),
          db().from('availability').select('*').eq('event_id', id!).abortSignal(limit()), db().from('stints').select('*').eq('event_id', id!).order('seq').abortSignal(limit()),
        ]) as unknown as [Res<Bundle['event']>, Res<Bundle['drivers']>, Res<Bundle['availability']>, Res<Bundle['stints']>];
        return { event: must(event), drivers: must(drivers), availability: must(availability), stints: must(stints) };
      },
    }),
  });
}
let topic = 0;
/** Changes made by anyone else arrive at once while the plan is on screen. */
export function usePlannerLive(id: string | undefined) {
  const qc = useQueryClient(), focused = useIsFocused(), { demo: isDemo } = useAuth();
  useEffect(() => {
    if (!id || !focused || isDemo) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const bump = () => { clearTimeout(t); t = setTimeout(() => void qc.invalidateQueries({ queryKey: ['planner'] }), 200); };
    let ch = supabase.channel(`phone-planner-${id}-${++topic}`).on('postgres_changes', { event: '*', schema: 'planner', table: 'events', filter: `id=eq.${id}` }, bump);
    for (const table of ['event_drivers', 'availability', 'stints']) ch = ch.on('postgres_changes', { event: '*', schema: 'planner', table, filter: `event_id=eq.${id}` }, bump);
    ch.subscribe();
    return () => { clearTimeout(t); void supabase.removeChannel(ch); };
  }, [id, focused, isDemo, qc]);
}

const STALE = 'Somebody changed the plan first. Have another look and try again.';
type Patch = Partial<Stint>;
/** Update one stint, only if it is still as we saw it. Row level security hides a refused row, so no row back = not done. */
async function patchStint(s: Stint, patch: Patch) {
  let q = db().from('stints').update(patch as never).eq('id', s.id).eq('status', s.status);
  if (patch.driver_id) q = s.driver_id ? q.eq('driver_id', s.driver_id) : q.is('driver_id', null);
  const rows = must(await q.select('id').abortSignal(limit()) as unknown as Res<{ id: string }[]>);
  if (!rows.length) throw new Error(STALE);
}
async function patchEvent(id: string, patch: Partial<PlanEvent>) {
  must(await db().from('events').update(patch as never).eq('id', id).abortSignal(limit()) as unknown as Res<null>);
}
const demoPatch = (id: string, patch: Patch) => { const d = demoState(); d.stints = d.stints.map((s) => (s.id === id ? { ...s, ...patch } : s)); };

export type PlanAction =
  | { kind: 'drivers'; bundle: Bundle; changes: Change[] }
  | { kind: 'start'; bundle: Bundle }
  | { kind: 'end'; bundle: Bundle; current: Stint; next: Stint | null }
  | { kind: 'undo_end'; bundle: Bundle; current: Stint; next: Stint | null }
  | { kind: 'tyres'; stint: Stint; change: TyreChange };
export function usePlanAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: PlanAction) => {
      const put = (s: Stint, p: Patch) => source({ demo: () => demoPatch(s.id, p), live: () => patchStint(s, p) });
      const event = (id: string, p: Partial<PlanEvent>) => source({ demo: () => { const d = demoState(); d.event = { ...d.event, ...p }; }, live: () => patchEvent(id, p) });
      const at = new Date().toISOString();
      if (a.kind === 'drivers') for (const c of a.changes) await put(a.bundle.stints.find((s) => s.id === c.stintId)!, { driver_id: c.to });
      if (a.kind === 'start') {
        const first = [...a.bundle.stints].sort((x, y) => x.seq - y.seq)[0];
        if (!first) throw new Error('Add stints to the plan first.');
        await event(a.bundle.event.id, { actual_start_at_utc: at, status: 'live' });
        await put(first, { status: 'on_track', actual_start_at: at });
      }
      // The same writes as the web app's End stint button, in the same order.
      if (a.kind === 'end') {
        await put(a.current, { status: 'done', actual_end_at: at });
        if (a.next) await put(a.next, { status: 'on_track' }); else await event(a.bundle.event.id, { status: 'finished' });
      }
      if (a.kind === 'undo_end') {
        await put({ ...a.current, status: 'done' }, { status: a.current.status, actual_end_at: a.current.actual_end_at });
        if (a.next) await put({ ...a.next, status: 'on_track' }, { status: a.next.status }); else await event(a.bundle.event.id, { status: 'live' });
      }
      if (a.kind === 'tyres') await put({ ...a.stint, status: 'done' }, { tyre_change: a.change });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
/** My own hours. Shown at once, put back if the save fails. */
export function useSetHour(b: Bundle | undefined) {
  const qc = useQueryClient(), key = bundleKey(b?.event.id);
  return useMutation({
    scope: { id: 'planner-hours' },
    mutationFn: (v: { driver: string; hour: number; value: Avail }) => source<unknown>({
      demo: () => { const d = demoState(); d.availability = [...d.availability.filter((a) => !(a.driver_id === v.driver && a.hour_index === v.hour)), { event_id: d.event.id, driver_id: v.driver, hour_index: v.hour, value: v.value }]; },
      live: async () => must(await db().from('availability').upsert({ event_id: b!.event.id, driver_id: v.driver, hour_index: v.hour, value: v.value } as never, { onConflict: 'driver_id,hour_index' }).abortSignal(limit()) as unknown as Res<null>),
    }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<Bundle>(key, (o) => o && { ...o, availability: [...o.availability.filter((a) => !(a.driver_id === v.driver && a.hour_index === v.hour)), { event_id: o.event.id, driver_id: v.driver, hour_index: v.hour, value: v.value }] });
    },
    onSettled: () => { if (qc.isMutating({ mutationKey: ['planner-hours'] }) <= 1) void qc.invalidateQueries({ queryKey: key }); },
    mutationKey: ['planner-hours'],
  });
}
export function useJoinPlanner() {
  const qc = useQueryClient(), { userId, name } = useAuth();
  return useMutation({
    mutationFn: (code: string) => source<unknown>({
      demo: () => { throw new Error('This is the demo. Sign in to join a team.'); },
      live: async () => {
        // The web app makes this profile on first sign-in; teammates see its name.
        must(await db().from('profiles').upsert({ user_id: userId!, display_name: (name || 'Driver').slice(0, 60) } as never, { onConflict: 'user_id', ignoreDuplicates: true }).abortSignal(limit()) as unknown as Res<null>);
        try { return await rpc('join_team', { p_code: code.trim() }, 'planner'); }
        catch (e) { throw e instanceof Error && /invite code/i.test(e.message) ? new Error('No team has that code. Check it with whoever shared it.') : e; }
      },
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
