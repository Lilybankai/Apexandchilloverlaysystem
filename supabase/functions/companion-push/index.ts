// companion-push — turn due companion alerts into phone notifications.
// -----------------------------------------------------------------------------
// Woken by public.companion_push_poke() (pg_cron, each minute, and only when
// something is due; see migration 0055). It decides nothing: who hears about
// what, in which words and until when is all SQL. This claims the due rows,
// hands them to Expo's push service, and writes the outcome back.
//
//   1. IT CANNOT SEND TWICE. companion_push_due() claims with `skip locked` and
//      flips the row to 'sending' in the same statement. A row goes back in the
//      queue only when Expo took it for NONE of the person's phones.
//   2. LATE IS WORSE THAN NEVER. Each message carries the row's remaining life
//      as its ttl, so a phone that was off does not buzz about an old pit stop.
//   3. A DEAD PHONE REMOVES ITSELF. DeviceNotRegistered deletes the token.
//   4. IT STOPS ON A BAD KEY. A refused request (401/403/400) fails its rows and
//      says why in the outbox instead of retrying for ever.
//
// The caller's key is checked against the database vault (migration 0057).
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
//      EXPO_ACCESS_TOKEN (only when "enhanced push security" is on in Expo).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { type Clear, type Due, type Outcome, chunk, clearsFor, messagesFor, outcomesOf, settle } from './push.ts';

const EXPO_TOKEN = (Deno.env.get('EXPO_ACCESS_TOKEN') ?? '').trim();
const EXPO_URL = 'https://exp.host/--/api/v2/push/send';

const BATCH = 100; // rows per claim
const MAX_ROUNDS = 5; // claims per wake-up; the next minute takes the rest

const db = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
);

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  // Fails closed: no key, a wrong key or no answer from the vault, and nobody gets in.
  const given = (req.headers.get('x-dispatch-key') ?? '').trim();
  if (given.length < 32 || given.length > 200) return json({ error: 'forbidden' }, 403);
  const { data: known, error: keyError } = await db.rpc('companion_push_key_ok', { p_key: given });
  if (keyError || known !== true) return json({ error: 'forbidden' }, 403);

  const total = { claimed: 0, sent: 0, failed: 0, dropped: 0 };

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const { data, error } = await db.rpc('companion_push_due', { p_limit: BATCH });
    if (error) {
      console.error('[companion-push] claim failed:', error.message);
      return json({ error: 'claim failed', ...total }, 500);
    }
    const rows = (data ?? []) as Due[];
    if (!rows.length) break;
    total.claimed += rows.length;

    const outcomes: Outcome[] = [];
    let slowDown = false;
    for (const batch of chunk(messagesFor(rows), 100)) {
      const got = await send(batch.map((m) => m.message));
      slowDown ||= got.retryLater;
      outcomes.push(...outcomesOf(batch, got));
    }

    const s = settle(rows, outcomes);
    if (s.dropTokens.length) {
      await write('companion_devices_drop', { p_tokens: s.dropTokens });
      total.dropped += s.dropTokens.length;
    }
    if (s.sent.length) {
      await write('companion_push_sent', { p_ids: s.sent });
      total.sent += s.sent.length;
    }
    for (const f of s.failed) {
      await write('companion_push_failed', {
        p_ids: f.ids,
        p_error: f.error,
        p_permanent: f.permanent,
        p_retry_sec: f.retrySec,
      });
      total.failed += f.ids.length;
    }
    // Expo asked for room: leave the rest for the next minute.
    if (slowDown || rows.length < BATCH) break;
  }

  // Alerts answered elsewhere. Best effort, and not there before migration 0059.
  const { data: clears } = await db.rpc('companion_push_clears', {});
  if (clears?.length) {
    for (const batch of chunk(clearsFor(clears as Clear[]), 100)) await send(batch);
  }

  return json(total);
});

/** One request to Expo. Never throws: a dead network is an answer like any other. */
async function send(messages: unknown[]) {
  try {
    const res = await fetch(EXPO_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(EXPO_TOKEN ? { Authorization: `Bearer ${EXPO_TOKEN}` } : {}),
      },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(15_000),
    });
    const retryLater = res.status === 429 || res.status >= 500;
    const body = await res.json().catch(() => null);
    const after = Number(res.headers.get('retry-after'));
    return {
      status: res.status,
      tickets: Array.isArray(body?.data) ? body.data : null,
      error: String(body?.errors?.[0]?.message ?? '').slice(0, 200),
      retryLater,
      retrySec: Number.isFinite(after) && after > 0 ? Math.min(Math.ceil(after), 900) : null,
    };
  } catch (err) {
    return { status: 0, tickets: null, error: String(err).slice(0, 200), retryLater: true, retrySec: null };
  }
}

async function write(fn: string, args: Record<string, unknown>) {
  const { error } = await db.rpc(fn, args);
  // Left 'sending', the rows are offered again in three minutes.
  if (error) console.error(`[companion-push] ${fn} failed:`, error.message);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
