/**
 * Which car this phone has on its lock screen. The card goes up at once from
 * the reading on show; the server is then told where to send updates, and until
 * it answers the card is kept fresh by the open app alone.
 */
import { onBeforeSignOut } from '@/lib/auth';
import { ApiError, rpc } from '@/lib/data';
import { readPref, usePref, writePref } from '@/lib/store';
import { isNews, sameFace, type Card, type LivePush } from './card';
import { skipFor } from './skip';
import { surface } from './surface';
import { wakeOnPush } from './task-control';

export type Follow = {
  key: string; team: string | null; driver: string | null;
  /** The server's name for it; null until it has answered. */
  id: string | null;
  /** Why updates stop when Apex is closed, or null when they do not. */
  note: string | null;
};
const PREF = 'lockscreen.follow';
export const useFollow = () => usePref<Follow | null>(PREF, null)[0];
export const readFollow = () => readPref<Follow | null>(PREF, null);
const save = (f: Follow | null) => writePref(PREF, f);

const OPEN_ONLY = 'It updates while Apex is open.';
const NOTES: Record<string, string> = {
  not_entitled: `${OPEN_ONLY} Your Apex membership is not active.`,
  rate_limited: `${OPEN_ONLY} That was a lot of starts, so try again in an hour.`,
  no_device: `${OPEN_ONLY} This phone could not be registered for alerts.`,
  not_teammate: 'You are not in that team any more.',
};
type Reply = { ok: boolean; reason?: string; id?: string; paused?: boolean; why?: string };

let shown: { card: Card; at: number } | null = null;
let queue: Promise<unknown> = Promise.resolve();
/** One thing at a time: starting, stopping and registering all rewrite the same record. */
const inTurn = <T>(f: () => Promise<T>): Promise<T> => { const p = queue.then(f, f); queue = p.catch(() => {}); return p; };

async function stop(last?: Card) {
  const f = await readFollow();
  shown = null;
  await save(null);
  if (!f) return;
  await surface?.end(f.key, last).catch(() => {});
  await wakeOnPush(false);
  if (f.id) await rpc<Reply>('live_race_stop', { p_id: f.id }).catch(() => {});
}
export const stopFollow = (last?: Card) => inTurn(() => stop(last));

/** Taken off by the person looking at it, so it does not come back for this race. */
async function dismissed(team: string | null) {
  await stop();
  await skipFor(team);
}
export const takeOff = () => inTurn(async () => dismissed((await readFollow())?.team ?? null));

export const startFollow = (team: string | null, driver: string | null, card: Card) => inTurn(async () => {
  if (!surface) return;
  await stop();
  const key = await surface.start(card);
  shown = { card, at: Date.now() };
  await save({ key, team, driver, id: null, note: null });
  await wakeOnPush(true);
});

/** Tell the server about this card, or ask whether it still knows it. Safe to call often. */
export const syncFollow = (newToken?: string) => inTurn(async () => {
  const f = await readFollow();
  if (!f || !surface) return;
  const put = async (note: string | null, id = f.id) => { if (note !== f.note || id !== f.id) await save({ ...f, id, note }); };
  try {
    if (f.id) {
      const r = await rpc<Reply>('live_race_refresh', { p_id: f.id, ...(newToken ? { p_token: newToken } : {}) });
      if (r.ok) return void await put(r.paused ? OPEN_ONLY : null);
      if (r.reason !== 'ended') return;
      // The server has already left the last word on a race that ran its course.
      if (!['finished', 'no_signal', 'expired'].includes(r.why ?? '')) await surface.end(f.key);
      shown = null;
      await wakeOnPush(false);
      return void await save(null);
    }
    const token = newToken ?? await surface.token(f.key);
    // An iPhone gives its address a moment later; the bridge is listening for it.
    if (!token) return;
    const r = await rpc<Reply>('live_race_start', { p_platform: process.env.EXPO_OS, p_token: token, p_team: f.team, p_driver: f.driver, p_sandbox: __DEV__ });
    await put(r.ok ? null : NOTES[r.reason ?? ''] ?? OPEN_ONLY, r.id ?? null);
  } catch (e) {
    if (e instanceof ApiError && e.kind === 'offline') return;
    await put(OPEN_ONLY);
  }
});

/** While the app is open, the card follows the pit wall's own reading. */
export const showCard = (card: Card) => inTurn(async () => {
  const f = await readFollow();
  if (!f || !surface) return;
  if (card.over) return stop(card);
  if (shown && (sameFace(shown.card, card) || Date.now() - shown.at < 3000)) return;
  shown = { card, at: Date.now() };
  if (!await surface.update(f.key, card)) await dismissed(f.team);
});

/** A push, on Android. Runs with the app shut, so it leans on nothing but storage. */
export const takePush = (p: LivePush) => inTurn(async () => {
  const f = await readFollow();
  // Meant for a card this phone has since put away.
  if (!f || f.id !== p.id || !surface) return;
  if (p.end) {
    shown = null;
    await save(null);
    await surface.end(f.key, p.end === 'not_member' ? undefined : p.card);
    return wakeOnPush(false);
  }
  if (!isNews(shown?.card ?? null, p.card)) return;
  shown = { card: p.card, at: Date.now() };
  if (!await surface.update(f.key, p.card)) await dismissed(f.team);
});

// The next person to sign in on this phone must not inherit the card.
onBeforeSignOut(async () => {
  if (surface) await Promise.race([stopFollow(), new Promise((r) => { setTimeout(r, 4000); })]);
});
