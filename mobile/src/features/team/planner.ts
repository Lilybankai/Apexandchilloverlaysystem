/** The stint planner's tables (`planner` schema): row level security is the boundary, writes are plain updates. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { uuid } from '@/lib/companion';
import { ApiError, rpc, source, toApiError } from '@/lib/data';
import { usePref } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { useMyTeams } from './live';
import type { TellReply } from './plan-words';
import { demoRaces } from './planner-demo';
import { HOUR, pickEvent, resizePlan, type Avail, type Bundle, type Change, type DraftStint, type PlanDriver, type PlanEvent, type Stint, type Strategy, type TyreChange } from './planner-calc';

const db = () => supabase.schema('planner' as 'public');
export type PlanTeam = { id: string; name: string; role: 'manager' | 'driver' };
type Overview = { teams: PlanTeam[]; events: PlanEvent[] };
type Res<T> = { data: T | null; error: { code?: string; message: string } | null };
function must<T>(r: Res<T>): T { if (r.error) throw wording(r.error); return r.data as T; }
function wording(e: { code?: string; message: string }) {
  if (e.code === '42501') return new Error('Only a team manager can change that.');
  return toApiError(e);
}
const limit = () => AbortSignal.timeout(12_000);

let demo: Bundle[] | null = null;
const demoState = () => (demo ??= demoRaces(Date.now()));
const demoRace = (id: string) => demoState().find((b) => b.event.id === id)!;

/** `ready` is false until planner_open is on the server: plans can be read but not made. `teams` pairs an Apex team with its planner side. */
type Opened = { ready: boolean; teams: { apex: string; id: string }[] };
type OpenReply = { ok: boolean; reason?: string; team_id?: string };
/** Gives each of my Apex teams its planner side and brings the members up to date. Kept away from the ['planner'] key, which is refetched at every change. */
function useOpened() {
  const { userId } = useAuth(), teams = useMyTeams(), ids = teams.data?.map((t) => t.id) ?? [];
  const opened = useQuery({
    queryKey: ['planner-open', userId, ids.join()], enabled: !!userId && !!teams.data, staleTime: 30 * 60_000, retry: false,
    queryFn: () => source<Opened>({
      demo: () => ({ ready: true, teams: [{ apex: ids[0]!, id: 'demo-planner' }] }),
      live: async () => {
        // Alerts give their times in this zone.
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        try {
          const got = await Promise.all(ids.map(async (apex) => ({ apex, r: await rpc<OpenReply>('planner_open', { p_team: apex, p_tz: zone }) })));
          return { ready: true, teams: got.flatMap(({ apex, r }) => (r.ok && r.team_id ? [{ apex, id: r.team_id }] : [])) };
        } catch (e) {
          if (e instanceof ApiError && e.kind === 'not_deployed') return { ready: false, teams: [] };
          throw e;
        }
      },
    }),
  });
  return { teams, opened, settled: teams.isError || (!!teams.data && !opened.isPending) };
}

/** My planner teams and their events. Light: Home reads this too. */
export function usePlannerOverview(every: number | false = 60_000) {
  const { userId } = useAuth(), { settled } = useOpened();
  return useQuery({
    queryKey: ['planner', 'overview', userId], enabled: !!userId && settled, refetchInterval: every, staleTime: 30_000,
    queryFn: () => source<Overview>({
      demo: () => ({ teams: [{ id: 'demo-planner', name: 'Apex Endurance', role: 'manager' }], events: demoState().map((b) => b.event) }),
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
  const best = pickEvent(events, Date.now());
  const event = events.find((e) => e.id === picked && e.status !== 'finished') ?? best ?? null;
  const team = overview.data?.teams.find((t) => t.id === event?.team_id) ?? null;
  return { overview, events, event, team, manager: team?.role === 'manager', pick };
}
/** What making and sending a plan needs: is it switched on, and who is in the teams I manage. */
export function usePlannerSetup() {
  const qc = useQueryClient(), { teams, opened } = useOpened(), overview = usePlannerOverview();
  const managed = (opened.data?.teams ?? []).flatMap((o) => {
    const t = teams.data?.find((x) => x.id === o.apex), mine = overview.data?.teams.find((x) => x.id === o.id);
    return t && mine?.role === 'manager' ? [{ id: o.id, name: t.name, members: t.members }] : [];
  });
  return {
    ready: opened.data?.ready ?? null, managed, noTeam: teams.data?.length === 0,
    refresh: () => { void teams.refetch(); void qc.invalidateQueries({ queryKey: ['planner-open'] }); void qc.invalidateQueries({ queryKey: ['planner'] }); },
  };
}

const bundleKey = (id: string | undefined) => ['planner', 'event', id];
export function useBundle(id: string | undefined, every: number | false = 60_000) {
  return useQuery({
    queryKey: bundleKey(id), enabled: !!id, refetchInterval: every, staleTime: 10_000,
    queryFn: () => source<Bundle>({
      demo: () => { const d = demoRace(id!); return { ...d, stints: d.stints.map((s) => ({ ...s })), availability: [...d.availability], event: { ...d.event } }; },
      live: async () => {
        const [event, drivers, availability, stints, link] = await Promise.all([
          db().from('events').select('*').eq('id', id!).abortSignal(limit()).single(), db().from('event_drivers').select('*').eq('event_id', id!).order('sort').abortSignal(limit()),
          db().from('availability').select('*').eq('event_id', id!).abortSignal(limit()), db().from('stints').select('*').eq('event_id', id!).order('seq').abortSignal(limit()),
          db().from('event_links').select('*').eq('event_id', id!).abortSignal(limit()),
        ]) as unknown as [Res<Bundle['event']>, Res<Bundle['drivers']>, Res<Bundle['availability']>, Res<Bundle['stints']>, Res<NonNullable<Bundle['live']>[]>];
        return { event: must(event), drivers: must(drivers), availability: must(availability), stints: must(stints), live: link.data?.[0] ?? null };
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
    for (const table of ['event_drivers', 'availability', 'stints', 'event_links']) ch = ch.on('postgres_changes', { event: '*', schema: 'planner', table, filter: `event_id=eq.${id}` }, bump);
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
/** All the rows in one statement, so a lost connection never leaves half a plan. Only the columns given are changed. */
async function putStints(event: string, rows: (Partial<DraftStint> & Pick<Stint, 'id' | 'seq' | 'planned_min'>)[]) {
  must(await db().from('stints').upsert(rows.map((r) => ({ ...r, event_id: event })) as never, { onConflict: 'id' }).abortSignal(limit()) as unknown as Res<null>);
}
const blank = (event_id: string) => ({ event_id, actual_start_at: null, actual_end_at: null, laps: null, tyre_change: null, status: 'planned' as const });
/** Swap the planned stints for these, keeping the rows that are there. Left over rows go last: they are only ever after the flag. */
async function replacePlan(b: Bundle, rows: DraftStint[]) {
  const old = [...b.stints].sort((x, y) => x.seq - y.seq), put = rows.map((r, i) => ({ ...r, id: old[i]?.id ?? uuid() })), extra = old.slice(rows.length).map((s) => s.id);
  await source({
    demo: () => {
      demoRace(b.event.id).stints = put.map((r, i) => ({ ...(old[i] ?? blank(b.event.id)), ...r }));
    },
    live: async () => {
      await putStints(b.event.id, put);
      if (extra.length) must(await db().from('stints').delete().in('id', extra).eq('status', 'planned').abortSignal(limit()) as unknown as Res<null>);
    },
  });
}
async function patchEvent(id: string, patch: Partial<PlanEvent>) {
  must(await db().from('events').update(patch as never).eq('id', id).abortSignal(limit()) as unknown as Res<null>);
}
const demoPatch = (s: Stint, patch: Patch) => { const id = s.id, d = demoRace(s.event_id); d.stints = d.stints.map((s) => (s.id === id ? { ...s, ...patch } : s)); };

export type PlanAction =
  | { kind: 'drivers'; bundle: Bundle; changes: Change[] }
  | { kind: 'plan'; bundle: Bundle; rows: DraftStint[]; strategy: Strategy }
  | { kind: 'sets'; bundle: Bundle; rows: (DraftStint & { id: string })[] }
  | { kind: 'add'; bundle: Bundle; count: number }
  | { kind: 'remove'; stint: Stint }
  | { kind: 'start'; bundle: Bundle }
  | { kind: 'end'; bundle: Bundle; current: Stint; next: Stint | null }
  | { kind: 'undo_end'; bundle: Bundle; current: Stint; next: Stint | null }
  | { kind: 'tyres'; stint: Stint; change: TyreChange };
export function usePlanAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: PlanAction) => {
      const put = (s: Stint, p: Patch) => source({ demo: () => demoPatch(s, p), live: () => patchStint(s, p) });
      const event = (id: string, p: Partial<PlanEvent>) => source({ demo: () => { const d = demoRace(id); d.event = { ...d.event, ...p }; }, live: () => patchEvent(id, p) });
      const at = new Date().toISOString();
      if (a.kind === 'drivers') for (const c of a.changes) await put(a.bundle.stints.find((s) => s.id === c.stintId)!, { driver_id: c.to });
      if (a.kind === 'plan') {
        await replacePlan(a.bundle, a.rows);
        if (a.strategy !== a.bundle.event.strategy) await event(a.bundle.event.id, { strategy: a.strategy });
      }
      if (a.kind === 'add') {
        const e = a.bundle.event, seq = Math.max(0, ...a.bundle.stints.map((s) => s.seq)), set = Math.max(0, ...a.bundle.stints.map((s) => s.planned_tyre_set ?? 0));
        const rows = Array.from({ length: a.count }, (_, i) => ({ id: uuid(), seq: seq + i + 1, driver_id: null, planned_min: e.planned_stint_min, planned_tyre_set: set + i + 1 }));
        await source({ demo: () => { demoRace(e.id).stints.push(...rows.map((x) => ({ ...blank(e.id), ...x }))); }, live: () => putStints(e.id, rows) });
      }
      if (a.kind === 'remove') {
        await source({
          demo: () => { const d = demoRace(a.stint.event_id); d.stints = d.stints.filter((s) => s.id !== a.stint.id); },
          live: async () => must(await db().from('stints').delete().eq('id', a.stint.id).eq('status', 'planned').abortSignal(limit()) as unknown as Res<null>),
        });
      }
      if (a.kind === 'sets') {
        await source({
          demo: () => a.rows.forEach((x) => demoPatch(a.bundle.stints.find((s) => s.id === x.id)!, { planned_tyre_set: x.planned_tyre_set })),
          live: () => putStints(a.bundle.event.id, a.rows.map(({ id, seq, planned_min, planned_tyre_set }) => ({ id, seq, planned_min, planned_tyre_set }))),
        });
      }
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
        if (a.next) await put({ ...a.next, status: 'on_track' }, { status: a.next.status, actual_start_at: a.next.actual_start_at }); else await event(a.bundle.event.id, { status: 'live' });
      }
      if (a.kind === 'tyres') await put({ ...a.stint, status: 'done' }, { tyre_change: a.change });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
/** My own hours, one or a run of them. Shown at once, put back if the save fails. */
export function useSetHours(b: Bundle | undefined) {
  const qc = useQueryClient(), key = bundleKey(b?.event.id);
  type Hours = { driver: string; hours: number[]; value: Avail };
  const merged = (o: Bundle, v: Hours) => [
    ...o.availability.filter((a) => a.driver_id !== v.driver || !v.hours.includes(a.hour_index)),
    ...v.hours.map((hour_index) => ({ event_id: o.event.id, driver_id: v.driver, hour_index, value: v.value })),
  ];
  return useMutation({
    scope: { id: 'planner-hours' },
    mutationFn: (v: Hours) => source<unknown>({
      demo: () => { const d = demoRace(b!.event.id); d.availability = merged(d, v); },
      live: async () => must(await db().from('availability').upsert(v.hours.map((hour_index) => ({ event_id: b!.event.id, driver_id: v.driver, hour_index, value: v.value })) as never, { onConflict: 'driver_id,hour_index' }).abortSignal(limit()) as unknown as Res<null>),
    }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<Bundle>(key, (o) => o && { ...o, availability: merged(o, v) });
    },
    onSettled: () => { if (qc.isMutating({ mutationKey: ['planner-hours'] }) <= 1) void qc.invalidateQueries({ queryKey: key }); },
    mutationKey: ['planner-hours'],
  });
}

export type RaceDraft = { event: Partial<PlanEvent> & Pick<PlanEvent, 'id' | 'team_id' | 'length_min' | 'planned_stint_min'>; drivers: PlanDriver[]; old: Bundle | null };
/** A new race, or changes to one. The ids are made on the phone, so trying again after a lost connection cannot make it twice. */
export function useSaveRace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ event, drivers, old }: RaceDraft) => {
      const gone = old?.drivers.filter((d) => !drivers.some((x) => x.id === d.id)).map((d) => d.id) ?? [];
      await source({
        demo: () => {
          const was = old && demoRace(event.id);
          const race: Bundle = { stints: [], availability: [], ...was, event: { ...was?.event, ...event } as PlanEvent, drivers };
          race.stints = race.stints.map((s) => (gone.includes(s.driver_id ?? '') ? { ...s, driver_id: null } : s));
          demo = [...demoState().filter((b) => b.event.id !== event.id), race];
        },
        live: async () => {
          must(await db().from('events').upsert(event as never, { onConflict: 'id' }).abortSignal(limit()) as unknown as Res<null>);
          must(await db().from('event_drivers').upsert(drivers.map(({ id, user_id, display_name, sort }) => ({ id, user_id, display_name, sort, event_id: event.id })) as never, { onConflict: 'id' }).abortSignal(limit()) as unknown as Res<null>);
          if (gone.length) must(await db().from('event_drivers').delete().in('id', gone).abortSignal(limit()) as unknown as Res<null>);
        },
      });
      // Before the start, the stints follow a new race or stint length.
      if (old?.stints.length && old.stints.every((s) => s.status === 'planned') && (old.event.length_min !== event.length_min || old.event.planned_stint_min !== event.planned_stint_min)) {
        await replacePlan(old, resizePlan({ ...old, event: { ...old.event, ...event }, stints: old.stints.map((s) => (gone.includes(s.driver_id ?? '') ? { ...s, driver_id: null } : s)) }));
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
export function useDeleteRace() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => source<unknown>({
      demo: () => { demo = demoState().filter((b) => b.event.id !== id); },
      live: async () => must(await db().from('events').delete().eq('id', id).abortSignal(limit()) as unknown as Res<null>),
    }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
/** Send the plan to its drivers, or ask the ones who have not filled in their hours. */
export function useTell(b: Bundle) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (kind: 'send' | 'ask') => source<TellReply>({
      demo: () => {
        const d = demoRace(b.event.id), apex = d.drivers.filter((x) => x.user_id);
        if (kind === 'ask') return { ok: true, told: apex.filter((x) => !d.availability.some((a) => a.driver_id === x.id)).length };
        d.event = { ...d.event, sent_at: new Date().toISOString() };
        return { ok: true, told: apex.filter((x) => d.stints.some((s) => s.driver_id === x.id)).length };
      },
      live: () => rpc<TellReply>(kind === 'send' ? 'planner_send' : 'planner_ask_hours', { p_event: b.event.id }),
    }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['planner'] }),
  });
}
