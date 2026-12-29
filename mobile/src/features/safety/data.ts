/** Reporting and blocking. Reports go the same way as a bug report from the PC, so they reach the league at once. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { useAuth } from '@/lib/auth';
import { ApiError, rpc, source } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { reportMessage, type Subject } from './words';

type Blocked = { people: { user_id: string; name: string }[]; setups: string[]; ready: boolean };
type Reply = { ok: boolean; reason?: string };
let demoBlocked: Blocked = { people: [], setups: [], ready: true };
const key = (userId: string | null) => ['blocked', userId];

export function useBlocked() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: key(userId), enabled: !!userId, staleTime: 5 * 60_000,
    queryFn: () => source<Blocked>({
      demo: () => demoBlocked,
      live: async () => {
        try {
          const r = await rpc<Reply & Omit<Blocked, 'ready'>>('companion_blocked');
          if (!r.ok) throw new Error('Could not load who you have blocked.');
          return { people: r.people, setups: r.setups, ready: true };
        } catch (e) {
          // A server from before blocking: everything else must carry on.
          if (e instanceof ApiError && e.kind === 'not_deployed') return { people: [], setups: [], ready: false };
          throw e;
        }
      },
    }),
  });
}

export type Who = { name: string; user?: string; setup?: string };
export function useBlock() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ who, on }: { who: Who; on: boolean }) => source<void>({
      demo: () => {
        const id = who.user ?? `demo-${who.name}`, rest = demoBlocked.people.filter((p) => p.user_id !== id);
        demoBlocked = { ready: true, people: on ? [{ user_id: id, name: who.name }, ...rest] : rest,
          setups: on ? [...demoBlocked.setups, ...(who.setup ? [who.setup] : [])] : [] };
      },
      live: async () => {
        const r = await rpc<Reply>('companion_block', { p_on: on, p_user: who.user ?? null, p_setup: who.user ? null : who.setup ?? null });
        if (!r.ok) throw new Error(r.reason === 'rate_limited' ? 'You have blocked as many people as you can.' : 'That did not work. Try again.');
      },
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key(userId) }),
  });
}

export function useReport() {
  return useMutation({
    mutationFn: ({ subject, reason, note }: { subject: Subject; reason: string; note: string }) => source<void>({
      demo: () => {},
      live: async () => {
        const { data, error } = await supabase.functions.invoke<{ ok?: boolean }>('report-problem', {
          body: { message: reportMessage(subject, reason, note), appVersion: Constants.expoConfig?.version ?? '', os: `${Platform.OS} ${Platform.Version}`, channel: 'phone' }, timeout: 20_000,
        });
        if (!error && data?.ok) return;
        const body = await (error as { context?: { json?: () => Promise<{ error?: string }> } } | null)?.context?.json?.().catch(() => null);
        throw new Error(body?.error ?? 'Your report was not sent. Check your signal and try again.');
      },
    }),
  });
}
