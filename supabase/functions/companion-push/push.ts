// The pure half of companion-push: rows to Expo messages, tickets to outcomes.
// No Deno and no network, so scripts/test-companion-sql.mjs runs it under Node.

/** `buttons`: this version of the app can draw an alert's buttons itself (migration 0059). */
export type Phone = { token: string; platform: string; buttons: boolean };
export type Due = {
  id: number;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  ttl_sec: number;
  tokens: string[];
  /** Missing until migration 0059: then every alert is a plain one. */
  phones?: Phone[];
};
export type Clear = { id: string; phones: Phone[] };
export type Addressed = { id: number; token: string; message: Record<string, unknown> };
export type Ticket = { status?: string; message?: string; details?: { error?: string } };
export type Reply = {
  status: number;
  tickets: Ticket[] | null;
  error: string;
  retryLater: boolean;
  retrySec: number | null;
};
export type Outcome = {
  id: number;
  token: string;
  ok: boolean;
  dead: boolean;
  retry: boolean;
  retrySec: number | null;
  error: string;
};

// Worth breaking through for: somebody has to act within minutes.
const URGENT = new Set(['next_up', 'pit_window', 'fuel_off', 'damage_rain', 'calls']);
// The button sets the app registers (src/features/answers/core.ts).
const CATEGORY: Record<string, string> = { pit_call: 'apex_pit_call', message: 'apex_message', next: 'apex_next' };

/** One message per phone, so each ticket belongs to exactly one token. */
export function messagesFor(rows: Due[]): Addressed[] {
  return rows.flatMap((row) => {
    const category = CATEGORY[String(row.data?.act)];
    const phones = row.phones ?? row.tokens.map((token) => ({ token, platform: '', buttons: false }));
    return phones.map((phone) => ({
      id: row.id,
      token: phone.token,
      // Android draws a push with a title itself, without buttons. So the words go
      // in the data, and the app puts the alert up (answers/background.native.ts).
      message: category && phone.buttons && phone.platform === 'android'
        ? { to: phone.token, data: { ...row.data, title: row.title, body: row.body }, ttl: row.ttl_sec, priority: 'high' }
        : { ...plain(row, phone.token), ...(category ? { categoryId: category } : {}) },
    }));
  });
}

function plain(row: Due, token: string) {
  // The same alert arriving twice replaces itself (iOS, then Android), and so does
  // a newer one about the same thing.
  const id = `apex-${row.data?.tag ?? row.id}`;
  return {
    to: token,
    title: row.title,
    body: row.body,
    data: row.data,
    ttl: row.ttl_sec,
    sound: 'default',
    // The app makes both channels (src/features/alerts/push.ts); 'race' is the loud one.
    channelId: URGENT.has(row.kind) ? 'race' : 'default',
    priority: URGENT.has(row.kind) ? 'high' : 'default',
    collapseId: id,
    tag: id,
  };
}

/**
 * Silent requests to take an alert down. Not high priority: Apple refuses that
 * for a silent push, and Google slows an app whose urgent pushes show nothing.
 */
export function clearsFor(rows: Clear[]): Record<string, unknown>[] {
  return rows.flatMap((row) => row.phones.filter((p) => p.buttons).map((p) => (
    { to: p.token, data: { kind: 'calls_clear', id: row.id }, contentAvailable: true, ttl: 600, priority: 'normal' })));
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Expo answers in the order it was asked, one ticket per message. */
export function outcomesOf(batch: Addressed[], reply: Reply): Outcome[] {
  return batch.map(({ id, token }, i) => {
    const base = { id, token, ok: false, dead: false, retry: false, retrySec: reply.retrySec };
    if (!reply.tickets) {
      const why = reply.error || (reply.status ? `HTTP ${reply.status}` : 'no answer');
      return { ...base, retry: reply.retryLater, error: `Expo: ${why}` };
    }
    const t = reply.tickets[i];
    if (t?.status === 'ok') return { ...base, ok: true, error: '' };
    const code = t?.details?.error ?? '';
    return {
      ...base,
      dead: code === 'DeviceNotRegistered',
      retry: code === 'MessageRateExceeded',
      error: `Expo: ${code || t?.message || 'no ticket'}`.slice(0, 300),
    };
  });
}

/**
 * One verdict per row. A person with two phones has been told once ONE of them
 * has it: retrying for the other would buzz the first again.
 */
export function settle(rows: Due[], outcomes: Outcome[]) {
  const sent: number[] = [];
  const groups = new Map<string, { ids: number[]; error: string; permanent: boolean; retrySec: number | null }>();
  for (const row of rows) {
    const mine = outcomes.filter((o) => o.id === row.id);
    if (mine.some((o) => o.ok)) {
      sent.push(row.id);
      continue;
    }
    const again = mine.find((o) => o.retry);
    const error = (again ?? mine[0])?.error ?? 'no phone registered';
    const retrySec = again?.retrySec ?? null;
    const key = `${!again}|${retrySec}|${error}`;
    const g = groups.get(key) ?? { ids: [], error, permanent: !again, retrySec };
    g.ids.push(row.id);
    groups.set(key, g);
  }
  return {
    sent,
    failed: [...groups.values()],
    dropTokens: [...new Set(outcomes.filter((o) => o.dead).map((o) => o.token))],
  };
}
