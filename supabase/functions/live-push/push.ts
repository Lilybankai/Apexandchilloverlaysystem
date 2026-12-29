// The pure half of live-push: cards to APNs and Expo messages, answers to
// outcomes. No Deno and no network, so scripts/test-live-race-sql.mjs runs it.

export type Due = {
  id: string;
  platform: 'ios' | 'android';
  token: string;
  sandbox: boolean;
  card: Record<string, unknown> & { live?: boolean };
  high: boolean;
  /** Why this is the last one, or null. */
  end: string | null;
  /** Database clock, epoch seconds. */
  at: number;
};
export type Outcome = {
  id: string;
  status: 'ok' | 'dead' | 'retry' | 'off';
  error?: string;
  sandbox?: boolean;
  retry_sec?: number;
};

/** Must match CARD_NAME in mobile/src/features/lockscreen/card.ts. */
export const CARD_NAME = 'ApexRace';
export const BUNDLE = 'uk.co.apexandchillracing.aio';
// The database refreshes a good card every two minutes, so five without one is news.
const STALE_SEC = 300;
// A finished race is worth a last look; a card we may no longer show is not.
const LINGER_SEC: Record<string, number> = { finished: 1800, no_signal: 600, expired: 600 };

export const apnsHost = (sandbox: boolean) => (sandbox ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com');

/** One Live Activity push. expo-widgets' ContentState is { name, props }, props being a JSON string. */
export function apnsRequest(d: Due) {
  const aps: Record<string, unknown> = {
    timestamp: d.at,
    event: d.end ? 'end' : 'update',
    'content-state': { name: CARD_NAME, props: JSON.stringify(d.card) },
  };
  if (d.end) aps['dismissal-date'] = d.at + (LINGER_SEC[d.end] ?? -1);
  else if (d.card.live) aps['stale-date'] = d.at + STALE_SEC;
  return {
    path: `/3/device/${d.token}`,
    headers: {
      'apns-topic': `${BUNDLE}.push-type.liveactivity`,
      'apns-push-type': 'liveactivity',
      // 5 is not counted against the phone's hourly allowance; 10 is.
      'apns-priority': d.high ? '10' : '5',
      // An old gap is worth nothing. The last card is, whenever the phone comes back.
      'apns-expiration': String(d.at + (d.end ? 3600 : d.high ? 300 : 60)),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ aps }),
  };
}

/** Refusals that are about our key or settings, not about this phone. */
const OURS = new Set(['InvalidProviderToken', 'MissingProviderToken', 'BadTopic', 'TopicDisallowed', 'InvalidPushType', 'Forbidden', 'UnrelatedKeyIdInToken']);
/** A development build's token on the live service, or the other way round. */
export const wrongService = (status: number, reason: string) =>
  (status === 400 && reason === 'BadDeviceToken') || reason === 'BadEnvironmentKeyIdInToken' || reason === 'BadEnvironmentKeyInToken';

export function apnsOutcome(id: string, status: number, reason: string, sandbox: boolean): Outcome {
  if (status === 200) return { id, status: 'ok', sandbox };
  const error = `APNs: ${reason || (status ? `HTTP ${status}` : 'no answer')}`;
  if (status === 410 || reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic') return { id, status: 'dead', error };
  if (OURS.has(reason) || reason.startsWith('BadEnvironment')) return { id, status: 'retry', error, retry_sec: 900 };
  return { id, status: 'retry', error, retry_sec: status === 429 || status >= 500 ? 120 : 30 };
}

/** Silent: no title or body, so Android shows nothing and wakes the app's background task. */
export const expoMessage = (d: Due) => ({
  to: d.token,
  data: { kind: 'live_race', id: d.id, card: d.card, end: d.end },
  priority: d.high ? 'high' : 'normal',
  ttl: d.end ? 3600 : d.high ? 300 : 60,
});

export type Ticket = { status?: string; message?: string; details?: { error?: string } };
/** Expo answers in the order it was asked. `tickets` null: the whole request failed. */
export function expoOutcomes(batch: Due[], status: number, tickets: Ticket[] | null, error: string): Outcome[] {
  return batch.map(({ id }, i) => {
    if (!tickets) return { id, status: 'retry', error: `Expo: ${error || (status ? `HTTP ${status}` : 'no answer')}`, retry_sec: status === 429 || status >= 500 ? 60 : status ? 600 : 30 };
    const t = tickets[i], code = t?.details?.error ?? '';
    if (t?.status === 'ok') return { id, status: 'ok' };
    if (code === 'DeviceNotRegistered') return { id, status: 'dead', error: `Expo: ${code}` };
    return { id, status: 'retry', error: `Expo: ${code || t?.message || 'no ticket'}`.slice(0, 200), retry_sec: code === 'MessageRateExceeded' ? 60 : 600 };
  });
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/* ---- Apple's sign-in token ---- */

const b64url = (b: Uint8Array | string) =>
  btoa(typeof b === 'string' ? b : String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function signJwt(pem: string, keyId: string, teamId: string, nowSec: number): Promise<string> {
  // Secrets pasted into a dashboard often keep their line breaks as \n.
  const der = Uint8Array.from(atob(pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = `${b64url(JSON.stringify({ alg: 'ES256', kid: keyId }))}.${b64url(JSON.stringify({ iss: teamId, iat: nowSec }))}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head));
  return `${head}.${b64url(new Uint8Array(sig))}`;
}

/** Apple refuses a token over an hour old, and one replaced within 20 minutes. */
export function jwtCache(make: (nowSec: number) => Promise<string>, keepSec = 45 * 60) {
  let at = 0, token: Promise<string> | null = null;
  return (nowSec: number): Promise<string> => {
    if (!token || nowSec - at >= keepSec) {
      at = nowSec;
      token = make(nowSec).catch((e) => { token = null; throw e; });
    }
    return token;
  };
}
