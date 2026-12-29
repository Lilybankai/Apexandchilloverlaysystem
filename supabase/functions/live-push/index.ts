// live-push — carry changed race cards to the phones showing them.
// -----------------------------------------------------------------------------
// Woken by public.live_race_poke() (pg_cron, every 15 s, and only when a card
// has changed; see migration 0058). It decides nothing: who, what and how often
// is all SQL. iPhones are reached through Apple directly, because Expo's push
// service does not carry Live Activity updates; Android through Expo, as a
// silent message the app's background task turns into the new card.
//
//   1. NOTHING IS QUEUED. A card that did not arrive is not sent again; the next
//      pass works out a fresh one.
//   2. A DEAD PHONE REMOVES ITSELF. So does a card swiped off an iPhone.
//   3. NO APPLE KEY IS NOT AN ERROR. iPhones are marked "not set up", which
//      rests them for ten minutes at a time and tells the app to say so.
//
// The caller's key is checked against the database vault, as in companion-push.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, EXPO_ACCESS_TOKEN (optional),
//      APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY (the whole .p8 file).

import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  type Due, type Outcome, type Ticket, apnsHost, apnsOutcome, apnsRequest, chunk, expoMessage, expoOutcomes, jwtCache, signJwt, wrongService,
} from './push.ts';

const env = (k: string) => (Deno.env.get(k) ?? '').trim();
const EXPO_TOKEN = env('EXPO_ACCESS_TOKEN');
const APNS = { key: env('APNS_KEY_ID'), team: env('APNS_TEAM_ID'), pem: env('APNS_PRIVATE_KEY') };
const apnsReady = !!(APNS.key && APNS.team && APNS.pem);
const bearer = jwtCache((now) => signJwt(APNS.pem, APNS.key, APNS.team, now));

const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'));

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  // Fails closed: no key, a wrong key or no answer from the vault, and nobody gets in.
  const given = (req.headers.get('x-dispatch-key') ?? '').trim();
  if (given.length < 32 || given.length > 200) return json({ error: 'forbidden' }, 403);
  const { data: known, error: keyError } = await db.rpc('companion_push_key_ok', { p_key: given });
  if (keyError || known !== true) return json({ error: 'forbidden' }, 403);

  const { data, error } = await db.rpc('live_race_due', { p_limit: 200 });
  if (error) {
    console.error('[live-push] claim failed:', error.message);
    return json({ error: 'claim failed' }, 500);
  }
  const due = (data ?? []) as Due[];
  const [ios, android] = [due.filter((d) => d.platform === 'ios'), due.filter((d) => d.platform === 'android')];
  const outcomes = (await Promise.all([toApple(ios), toExpo(android)])).flat();

  if (outcomes.length) {
    const { error: e } = await db.rpc('live_race_sent', { p_results: outcomes });
    // Left on their way, the cards are worked out again in a minute.
    if (e) console.error('[live-push] live_race_sent failed:', e.message);
  }
  const count = (s: Outcome['status']) => outcomes.filter((o) => o.status === s).length;
  const why = outcomes.find((o) => o.status === 'retry')?.error;
  if (why) console.warn('[live-push] not delivered:', why);
  return json({
    claimed: due.length, sent: count('ok'), dropped: count('dead'), later: count('retry'),
    ...(ios.length && !apnsReady ? { ios: 'not set up: add APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY' } : {}),
  });
});

async function toApple(due: Due[]): Promise<Outcome[]> {
  if (!due.length) return [];
  if (!apnsReady) return due.map(({ id }) => ({ id, status: 'off' }));
  let jwt: string;
  try { jwt = await bearer(Math.floor(Date.now() / 1000)); } catch (e) {
    console.error('[live-push] APNS_PRIVATE_KEY cannot be used:', String(e).slice(0, 200));
    return due.map(({ id }) => ({ id, status: 'off' }));
  }
  const out: Outcome[] = [];
  for (const batch of chunk(due, 25)) out.push(...await Promise.all(batch.map((d) => appleOne(d, jwt))));
  return out;
}

/** A build's push service is hard to know from the phone, so a mismatch tries the other one once. */
async function appleOne(d: Due, jwt: string): Promise<Outcome> {
  const { path, headers, body } = apnsRequest(d);
  const send = async (sandbox: boolean) => {
    try {
      const res = await fetch(apnsHost(sandbox) + path, {
        method: 'POST', headers: { ...headers, authorization: `bearer ${jwt}` }, body, signal: AbortSignal.timeout(8_000),
      });
      const said = await res.json().catch(() => null);
      return { status: res.status, reason: String(said?.reason ?? ''), sandbox };
    } catch (e) {
      return { status: 0, reason: String(e).slice(0, 120), sandbox };
    }
  };
  let r = await send(d.sandbox);
  if (wrongService(r.status, r.reason)) {
    const other = await send(!d.sandbox);
    // Only "bad token" from both means the phone is gone. A key that is wrong for
    // one service proves nothing about the phone.
    if (r.reason === 'BadDeviceToken' || other.reason !== 'BadDeviceToken') r = other;
  }
  return apnsOutcome(d.id, r.status, r.reason, r.sandbox);
}

async function toExpo(due: Due[]): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (const batch of chunk(due, 100)) {
    try {
      const res = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(EXPO_TOKEN ? { Authorization: `Bearer ${EXPO_TOKEN}` } : {}) },
        body: JSON.stringify(batch.map(expoMessage)),
        signal: AbortSignal.timeout(8_000),
      });
      const said = await res.json().catch(() => null);
      out.push(...expoOutcomes(batch, res.status, Array.isArray(said?.data) ? said.data as Ticket[] : null, String(said?.errors?.[0]?.message ?? '').slice(0, 150)));
    } catch (e) {
      out.push(...expoOutcomes(batch, 0, null, String(e).slice(0, 150)));
    }
  }
  return out;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
