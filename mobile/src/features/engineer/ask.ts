/** Asking: the phone's own data first, then the `engineer` function. The conversation outlives the sheet. */
import { useSyncExternalStore } from 'react';
import { isDemo } from '@/lib/data';
import { supabase } from '@/lib/supabase';
import { firstName } from '../team/model';
import { relaySummary } from './summary';
import { demoAnswer, failOf, localAnswer, previousOf, type Exchange, type Moment } from './talk';

const talks = new Map<string, Exchange[]>(), subs = new Set<() => void>();
const NONE: Exchange[] = [], KEEP = 30;
let nextId = 1;
function write(key: string, f: (t: Exchange[]) => Exchange[]) { talks.set(key, f(talks.get(key) ?? NONE).slice(-KEEP)); subs.forEach((s) => s()); }
const patch = (key: string, id: number, v: Partial<Exchange>) => write(key, (t) => t.map((x) => (x.id === id ? { ...x, ...v } : x)));

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useTalk(key: string) {
  const read = () => talks.get(key) ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
export const markSent = (key: string, id: number) => patch(key, id, { sentAt: Date.now() });

/** The function may call its model twice. */
const TIMEOUT_MS = 20_000;
type Reply = { ok?: boolean; answer?: string; code?: string; remaining?: number };

/** `retry`: the failed exchange this replaces. */
export async function ask(key: string, question: string, o: Moment & { driver: string }, retry?: number) {
  if (talks.get(key)?.some((x) => x.state === 'pending')) return;
  const id = nextId++, at = Date.now();
  const previous = previousOf(talks.get(key) ?? NONE, at);
  write(key, (t) => [...t.filter((x) => x.id !== retry), { id, question, at, state: 'pending' }]);
  const done = (v: Partial<Exchange>) => patch(key, id, v);
  const answered = (answer: string, remaining?: number) => done({ state: 'answered', answer, answeredAt: Date.now(), remaining });

  const own = localAnswer(question, o);
  if (own) return answered(own);
  if (isDemo()) { setTimeout(() => answered(demoAnswer(question, o)), 700); return; }
  const summary = relaySummary(o.p, o);
  if (!summary) return done({ state: 'failed', fail: 'server' });
  try {
    const { data, error } = await supabase.functions.invoke<Reply>('engineer', {
      // Named so "is Reed all right on fuel?" is understood. Never used to address anyone: the reader may not be the driver.
      body: { question, summary, ...(previous ? { previous } : {}), driverName: firstName(o.driver), nameOk: false },
      timeout: TIMEOUT_MS,
    });
    if (error) return done({ state: 'failed', fail: failOf(error) });
    if (data?.code === 'budget') return done({ state: 'failed', fail: 'budget', remaining: 0 });
    if (!data?.ok || !data.answer) return done({ state: 'failed', fail: 'server' });
    answered(data.answer, data.remaining);
  } catch { done({ state: 'failed', fail: 'server' }); }
}
