/**
 * Every read and write goes through here, so the demo and the real thing run
 * the same screens. `source({ demo, live })` picks the side; `rpc()` turns
 * PostgREST's errors into one typed error the screens can word.
 */
import { supabase } from './supabase';

let demo = false;
export const isDemo = () => demo;
export const setDemo = (v: boolean) => { demo = v; };

export type ApiErrorKind = 'offline' | 'signed_out' | 'not_deployed' | 'server';
export class ApiError extends Error {
  kind: ApiErrorKind;
  constructor(kind: ApiErrorKind, message: string) { super(message); this.kind = kind; }
}

export function toApiError(e: { code?: string; message?: string; status?: number } | null | undefined): ApiError {
  const msg = e?.message ?? 'Something went wrong.';
  // PGRST202/205: the function or table is not in the API yet (companion migration not applied).
  if (e?.code === 'PGRST202' || e?.code === 'PGRST205' || e?.code === '42P01') return new ApiError('not_deployed', 'This part of Apex is not switched on yet.');
  if (/network|failed to fetch|timed? ?out|abort/i.test(msg)) return new ApiError('offline', 'No connection. Check your signal and try again.');
  if (e?.code === 'PGRST301' || /not.?authenticated|jwt/i.test(msg)) return new ApiError('signed_out', 'Please sign in again.');
  return new ApiError('server', msg);
}

export async function rpc<T>(name: string, args: Record<string, unknown> = {}, schema: 'public' | 'planner' = 'public'): Promise<T> {
  const { data, error } = await supabase.schema(schema as 'public').rpc(name, args).abortSignal(AbortSignal.timeout(12000));
  if (error) throw toApiError(error);
  return data as T;
}

export async function source<T>(s: { demo: () => T | Promise<T>; live: () => Promise<T> }): Promise<T> {
  return demo ? s.demo() : s.live();
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');
