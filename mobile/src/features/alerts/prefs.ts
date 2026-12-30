/** The alert switches, saved to the account; kept on the phone while the server has nowhere to put them. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/auth';
import { PRESETS, unwrap, type AlertKey, type Prefs, type Role } from '@/lib/companion';
import { ApiError, rpc, source } from '@/lib/data';
import { readPref, writePref } from '@/lib/store';
import { outbox } from './outbox';
import { LATER, normalise, withLater } from './prefs-core';

type Reply<T> = { ok: true } & T | { ok: false; reason: string };
/** `unsent`: chosen here, and not on the account yet. */
type Data = { prefs: Prefs; deployed: boolean; unsent?: boolean };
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

const boxes = new Map<string, ReturnType<typeof outbox<Prefs>>>();
function boxOf(userId: string) {
  let b = boxes.get(userId);
  if (!b) {
    const key = `alertsToSend.${userId}`;
    b = outbox<Prefs>({
      read: async () => read(await readPref<unknown>(key, null)), write: (v) => writePref(key, v), send: put,
      // Out of signal, signed out or not switched on yet can all come right later. The rest cannot.
      refused: (e) => !(e instanceof ApiError) || e.kind === 'server',
    });
    boxes.set(userId, b);
  }
  return b;
}
/** Send a choice that has not reached the account. Quiet: the switch already shows it. */
export async function sendWaitingPrefs(userId: string) {
  if (await boxOf(userId).waiting()) await boxOf(userId).flush().catch(() => {});
}

const prefsKey = (userId: string | null | undefined) => ['alert-prefs', userId];
const first = (): Prefs => ({ role: 'driver', alerts: { ...PRESETS.driver } });

/** The one copy of the switches on this phone. Any screen that needs one reads it here, so a change shows everywhere at once. */
export function useAlertPrefsQuery() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: prefsKey(userId), enabled: !!userId,
    queryFn: () => source<Data>({
      demo: () => ({ prefs: demoPrefs, deployed: true }),
      live: async () => {
        const box = boxOf(userId!);
        // What was chosen here wins over the account until the account has it.
        const mine = await box.waiting();
        if (mine) {
          try { await box.flush(); }
          catch (e) {
            const kept = await box.waiting();
            if (kept) return { prefs: kept, deployed: !missing(e), unsent: true };
          }
        }
        try { return { prefs: read(unwrap(await rpc<Reply<{ prefs: unknown }>>('companion_prefs_get')).prefs) ?? first(), deployed: true }; }
        catch (e) { if (missing(e)) return { prefs: first(), deployed: false }; throw e; }
      },
    }),
  });
}

export function useAlertPrefs() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const key = prefsKey(userId);
  const query = useAlertPrefsQuery();

  const save = useMutation({
    mutationFn: (prefs: Prefs) => source<void>({
      demo: () => { demoPrefs = prefs; },
      live: async () => { const box = boxOf(userId!); void box.put(prefs); await box.flush(); },
    }),
    onSuccess: () => { qc.setQueryData<Data>(key, (d) => d && { ...d, deployed: true, unsent: false }); },
    onError: async (e) => {
      const kept = userId ? await boxOf(userId).waiting() : null;
      if (kept) qc.setQueryData<Data>(key, (d) => d && { ...d, deployed: !missing(e), unsent: true });
      else void qc.invalidateQueries({ queryKey: key });
    },
  });
  const change = (prefs: Prefs) => {
    const now = qc.getQueryData<Data>(key);
    if (!now) return;
    void qc.cancelQueries({ queryKey: key });
    qc.setQueryData<Data>(key, { ...now, prefs });
    save.mutate(prefs);
  };
  return {
    ...query,
    /** Only a refusal: a choice that is merely waiting for signal is not lost. */
    saveError: query.data?.unsent ? null : save.error,
    pickRole: (role: Exclude<Role, 'custom'>) => change({ role, alerts: { ...PRESETS[role] } }),
    flip: (k: AlertKey, on: boolean) => { const p = qc.getQueryData<Data>(key)?.prefs; if (p) change({ role: 'custom', alerts: { ...p.alerts, [k]: on } }); },
  };
}
