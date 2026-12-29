/** Keeps the home-screen widget in step with the app. Mount once, whoever is signed in: it also clears the widget when nobody is. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useFeed } from '@/features/compete/data';
import { localKey } from '@/features/compete/reminders';
import type { Reminder } from '@/features/compete/remindersCore';
import { useWeek } from '@/features/home/useWeek';
import { onBeforeSignOut, useAuth } from '@/lib/auth';
import { unwrap, type Pc } from '@/lib/companion';
import { ApiError, rpc } from '@/lib/data';
import { usePref } from '@/lib/store';
import { gather } from './gather';
import { show } from './show';
import { buildTimeline, type WidgetData, type WidgetState } from './widget';

const put = (s: WidgetState) => show(buildTimeline(s, Date.now()));
/** With no signal and nothing read yet, what the widget already says is better than a blank. */
const settled = (q: { data: unknown; error: unknown }) => q.data !== undefined || (!!q.error && !(q.error instanceof ApiError && q.error.kind === 'offline'));

function Feeder() {
  const week = useWeek(), feed = useFeed();
  const [bells, , bellsRead] = usePref<Reminder[]>(localKey('reminders'), []);
  // The same read as useMyPcs, without its polling: once when Apex opens or comes to the front.
  const pcs = useQuery({ queryKey: ['pcs'], staleTime: 10_000, queryFn: async () => unwrap(await rpc<{ ok: true; pcs: Pc[] } | { ok: false; reason: string }>('my_pcs')).pcs });
  const latest = useRef<WidgetData | null>(null), closed = useRef(false);

  const data = bellsRead && settled(week) && settled(feed) && settled(pcs)
    ? gather({ feed: { data: feed.data, at: feed.dataUpdatedAt }, week: { data: week.week, at: week.dataUpdatedAt }, pcs: { data: pcs.data, at: pcs.dataUpdatedAt }, bells }, Date.now()) : null;
  // Home rereads the PC every 15 s. Only a real change redraws the widget; the time it was seen is written on the way out.
  const key = data && JSON.stringify([data.races, data.calendar, data.week && { ...data.week, at: 0 }, data.pc?.on]);
  useEffect(() => { latest.current = data; });
  useEffect(() => {
    const write = () => { if (latest.current && !closed.current) put(latest.current); };
    if (key) write();
    const sub = AppState.addEventListener('change', (s) => { if (s !== 'inactive') write(); });
    return () => sub.remove();
  }, [key]);
  // Closed first, so a read that lands during sign-out cannot put the figures back.
  useEffect(() => onBeforeSignOut(async () => { closed.current = true; put('signed_out'); }), []);
  return null;
}

export function WidgetBridge() {
  const { phase, demo, userId } = useAuth();
  const qc = useQueryClient();
  const off = Platform.OS === 'web' || demo;
  useEffect(() => {
    if (off || (phase !== 'signed_out' && phase !== 'locked')) return;
    // A session that ran out never went through signOut, and this read is not filed under the account.
    if (phase === 'signed_out') qc.removeQueries({ queryKey: ['pcs'] });
    put(phase);
  }, [off, phase, qc]);
  return off || phase !== 'ready' ? null : <Feeder key={userId} />;
}
