/** The alert switches, saved to the account; kept on the phone while the server has nowhere to put them. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { useAuth } from '@/lib/auth';
import { PRESETS, unwrap, type AlertKey, type Prefs, type Role } from '@/lib/companion';
import { ApiError, rpc, source } from '@/lib/data';
import { readPref, writePref } from '@/lib/store';
import { LATER, normalise, withLater } from './prefs-core';

type Reply<T> = { ok: true } & T | { ok: false; reason: string };
type Data = { prefs: Prefs; deployed: boolean };
let demoPrefs: Prefs = { role: 'driver', alerts: { ...PRESETS.driver } };

const read = (raw: unknown): Prefs | null => withLater(raw, normalise(raw));
const put = async (p: Prefs) => {
  const save = (alerts: object) => rpc<Reply<object>>('companion_prefs_set', { p_role: p.role, p_alerts: alerts });
  const alerts: Record<string, boolean> = { ...p.alerts };
  let r = await save(alerts);
  // A server from before one of these keys refuses the lot over it.
  for (const k of LATER) {
    if (r.ok || r.reason !== 'bad_alerts') break;
    delete alerts[k];
    r = await save(alerts);
  }
  unwrap(r);
};
const missing = (e: unknown) => e instanceof ApiError && e.kind === 'not_deployed';

const prefsKey = (userId: string | null | undefined) => ['alert-prefs', userId];

/** The one copy of the switches on this phone. Any screen that needs one reads it here, so a change shows everywhere at once. */
export function useAlertPrefsQuery() {
  const { userId } = useAuth();
  const localKey = `alertPrefs.${userId}`;
  return useQuery({
    queryKey: prefsKey(userId), enabled: !!userId,
    queryFn: () => source<Data>({
      demo: () => ({ prefs: demoPrefs, deployed: true }),
      live: async () => {
        const local = read(await readPref<unknown>(localKey, null));
        try {
          const saved = read(unwrap(await rpc<Reply<{ prefs: unknown }>>('companion_prefs_get')).prefs);
          if (saved) return { prefs: saved, deployed: true };
          // Choices made before the server could hold them move up the first time it can.
          if (local) await put(local);
          return { prefs: local ?? { role: 'driver', alerts: { ...PRESETS.driver } }, deployed: true };
        } catch (e) {
          if (missing(e)) return { prefs: local ?? { role: 'driver', alerts: { ...PRESETS.driver } }, deployed: false };
          throw e;
        }
      },
    }),
  });
}

export function useAlertPrefs() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const key = prefsKey(userId);
  const localKey = `alertPrefs.${userId}`;
  const query = useAlertPrefsQuery();

  const latest = useRef(0);
  const confirmed = useRef<Data | null>(null);
  const save = useMutation({
    // One write at a time and in order, so quick taps cannot land out of order.
    scope: { id: 'alert-prefs' },
    mutationFn: ({ prefs }: { prefs: Prefs; n: number }) => source<Data>({
      demo: () => { demoPrefs = prefs; return { prefs, deployed: true }; },
      live: async () => {
        try { await put(prefs); return { prefs, deployed: true }; }
        catch (e) { if (!missing(e)) throw e; await writePref(localKey, prefs); return { prefs, deployed: false }; }
      },
    }),
    onSuccess: (d, { n }) => { confirmed.current = d; if (n === latest.current) qc.setQueryData(key, d); },
    // Every write carries every switch, so only the last one failing leaves the screen wrong.
    onError: (_e, { n }) => { if (n === latest.current && confirmed.current) qc.setQueryData(key, confirmed.current); },
  });
  const change = (prefs: Prefs) => {
    const now = qc.getQueryData<Data>(key);
    if (!now) return;
    if (!save.isPending) confirmed.current = now;
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData<Data>(key, { ...now, prefs });
    save.mutate({ prefs, n: ++latest.current });
  };
  return {
    ...query,
    saveError: save.error,
    pickRole: (role: Exclude<Role, 'custom'>) => change({ role, alerts: { ...PRESETS[role] } }),
    flip: (k: AlertKey, on: boolean) => { const p = qc.getQueryData<Data>(key)?.prefs; if (p) change({ role: 'custom', alerts: { ...p.alerts, [k]: on } }); },
  };
}
