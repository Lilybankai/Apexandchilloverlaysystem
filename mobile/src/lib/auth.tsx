import type { Session } from '@supabase/supabase-js';
import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { rpc, setDemo } from './data';
import { supabase } from './supabase';

export type Entitlement = { entitled: boolean; source: 'free' | 'stripe' | null; status: string; trialEnd: string | null; currentPeriodEnd: string | null; cancelAtPeriodEnd?: boolean };
export type Phase = 'loading' | 'signed_out' | 'locked' | 'ready';
type Auth = {
  phase: Phase; demo: boolean; userId: string | null; email: string | null; name: string; entitlement: Entitlement | null;
  signIn: (email: string, password: string) => Promise<void>;
  startDemo: () => void; signOut: () => Promise<void>; recheck: () => Promise<void>;
  /** After a rename, so every screen has the new name without a restart. */
  setName: (name: string) => void;
};
const Ctx = createContext<Auth | null>(null);
export const DEMO_USER = 'demo-user';
/** `?demo=1` on the web build opens straight into the demo: how screens are screenshotted. */
const WEB_DEMO = Platform.OS === 'web' && typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === '1';

function wording(msg: string) {
  if (/invalid login credentials/i.test(msg)) return "That email and password don't match.";
  if (/rate limit|too many|security purposes/i.test(msg)) return 'Too many attempts. Wait a minute and try again.';
  if (/network|fetch/i.test(msg)) return 'No connection. Check your signal and try again.';
  return msg;
}
export const authWording = wording;

/** Called before the session is dropped, so the phone stops getting this account's alerts. */
const beforeSignOut: (() => Promise<void>)[] = [];
export const onBeforeSignOut = (f: () => Promise<void>) => {
  beforeSignOut.push(f);
  return () => { const i = beforeSignOut.indexOf(f); if (i >= 0) beforeSignOut.splice(i, 1); };
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [booted, setBooted] = useState(false);
  const [demo, setDemoState] = useState(() => { if (WEB_DEMO) setDemo(true); return WEB_DEMO; });
  const [ent, setEnt] = useState<Entitlement | null>(null);
  const [name, setName] = useState('');
  const userId = session?.user.id ?? null;

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setBooted(true); }, () => setBooted(true));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const recheck = useCallback(async () => {
    if (!userId) return;
    try { setEnt(await rpc<Entitlement>('entitlement_status')); }
    catch {
      // Offline at launch must not lock a member out; every server read is still guarded by the server.
      setEnt((e) => e ?? { entitled: true, source: null, status: 'unknown', trialEnd: null, currentPeriodEnd: null });
    }
  }, [userId]);

  useEffect(() => {
    setEnt(null); setName('');
    if (!userId) return;
    void recheck();
    void supabase.from('profiles').select('display_name').eq('id', userId).maybeSingle().then(({ data }) => setName(data?.display_name ?? ''));
  }, [userId, recheck]);

  const value = useMemo<Auth>(() => ({
    demo,
    userId: demo ? DEMO_USER : userId,
    email: demo ? null : session?.user.email ?? null,
    name: demo ? 'You' : name,
    entitlement: demo ? { entitled: true, source: 'free', status: 'demo', trialEnd: null, currentPeriodEnd: null } : ent,
    phase: demo ? 'ready' : !booted ? 'loading' : !session ? 'signed_out' : !ent ? 'loading' : ent.entitled ? 'ready' : 'locked',
    signIn: async (email, password) => {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error(wording(error.message));
    },
    startDemo: () => { qc.clear(); setDemo(true); setDemoState(true); },
    signOut: async () => {
      if (demo) { setDemo(false); setDemoState(false); qc.clear(); return; }
      await Promise.all(beforeSignOut.map((f) => f().catch(() => {})));
      await supabase.auth.signOut({ scope: 'local' });
      qc.clear();
    },
    recheck, setName,
  }), [demo, userId, session, name, ent, booted, qc, recheck]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
