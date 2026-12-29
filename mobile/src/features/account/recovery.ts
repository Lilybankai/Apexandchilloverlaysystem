/**
 * Forgotten password: code by email, then a new password.
 *
 * This runs on its own throwaway client. Verifying the code signs that client in;
 * on the app's own client that would flip the route guards and unmount the screen
 * between "code accepted" and "password changed", hiding a failure in the second half.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { authWording } from '@/lib/auth';
import { SUPABASE_KEY, SUPABASE_URL } from '@/lib/supabase';

export class ResetError extends Error {
  field: 'code' | 'password';
  constructor(field: 'code' | 'password', message: string) { super(message); this.field = field; }
}
let client: SupabaseClient | null = null;
/** A code works once. If only the password was refused, the next try must not spend the code again. */
let accepted = '';

function recovery() {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { storageKey: 'apex.recovery', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return client;
}

export async function requestCode(email: string) {
  accepted = '';
  const { error } = await recovery().auth.resetPasswordForEmail(email.trim());
  if (error) throw new Error(authWording(error.message));
}

export async function setNewPassword(email: string, code: string, password: string) {
  const { auth } = recovery();
  const id = `${email.trim().toLowerCase()} ${code}`;
  if (accepted !== id) {
    const { error } = await auth.verifyOtp({ email: email.trim(), token: code, type: 'recovery' });
    if (error) throw new ResetError('code', /expired|invalid|not found/i.test(error.message) ? 'That code is wrong or has run out. Check it, or ask for a new one.' : authWording(error.message));
    accepted = id;
  }
  const { error } = await auth.updateUser({ password });
  if (error) {
    if (error.status === 401 || error.status === 403) { accepted = ''; throw new ResetError('code', 'That code has run out. Ask for a new one.'); }
    throw new ResetError('password', /different from the old/i.test(error.message) ? 'That is your current password. Choose a new one, or go back and sign in with it.' : authWording(error.message));
  }
  accepted = '';
  await auth.signOut({ scope: 'local' }).catch(() => {});
}
