/**
 * Answers a call from its alert, whether the app is open, in the background or closed.
 *
 *   iPhone    the alert is an ordinary push. iOS starts the app unseen for a button and
 *             hands it to the listener below. It gives only a few seconds.
 *   Android   a push with a title is drawn by the system, which leaves the buttons off.
 *             So the server sends data only, and the task here puts the alert up. The
 *             same task gets the button when the app is not on screen.
 *
 * An answer is written down, and its "not sent" notices booked, BEFORE the first try:
 * the phone may stop us at any moment, and silence would read as "sent".
 */
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { onBeforeSignOut } from '@/lib/auth';
import type { Command } from '@/lib/companion';
import { ApiError, rpc } from '@/lib/data';
import { readPref, writePref } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { CATEGORIES, contentData, isOver, LOST, readAlert, readAnswer, refusal, requestFor, taskData, WAITING, type Entry, type Note } from './core';

const TASK = 'apex-answers';
const QUEUE = 'answers.queue';
const WAITS = [0, 2_000, 5_000, 10_000];
const NOTICE_SEC = 20;

let started = false;
/** Android runs the task with no screen at all, so only a start from index.js counts. */
let fromEntry = false;
const answered = new Set<() => void>();
export const onAnswered = (f: () => void) => { answered.add(f); return () => { answered.delete(f); }; };

/* ---- the answers still to send ---- */

let line: Promise<unknown> = Promise.resolve();
/** One change to the list at a time. */
function queue(change: (list: Entry[]) => Entry[]): Promise<Entry[]> {
  const next = line.then(async () => {
    const list = await readPref<Entry[]>(QUEUE, []);
    const out = change(list);
    if (out !== list) await writePref(QUEUE, out);
    return out;
  });
  line = next.catch(() => {});
  return next;
}
const same = (a: Entry, b: Entry) => a.alert.id === b.alert.id && a.said === b.said && a.text === b.text;
const drop = (e: Entry) => queue((l) => l.filter((x) => !same(x, e)));

/* ---- notices on this phone ---- */

const CHANNEL = 'race';
const say = (note: Note, id?: string) => Notifications.scheduleNotificationAsync({
  identifier: id, content: { ...note, data: { url: '/team' } }, trigger: Platform.OS === 'android' ? { channelId: CHANNEL } : null,
});
const book = (note: Note, id: string, seconds: number) => Notifications.scheduleNotificationAsync({
  identifier: id, content: { ...note, data: { url: '/team' } },
  trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: Math.max(1, Math.ceil(seconds)), channelId: CHANNEL },
});
const waitId = (e: Entry) => `apex-answer-wait-${e.alert.id}`;
const lostId = (e: Entry) => `apex-answer-lost-${e.alert.id}`;
async function settle(e: Entry) {
  await drop(e);
  await Promise.allSettled([waitId(e), lostId(e)].flatMap((id) => [Notifications.cancelScheduledNotificationAsync(id), Notifications.dismissNotificationAsync(id)]));
}
/** Take down whatever is on the phone about these calls or stints. */
async function dismiss(over: (data: unknown) => boolean) {
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.allSettled(shown.filter((n) => over(contentData(n.request.content))).map((n) => Notifications.dismissNotificationAsync(n.request.identifier)));
}

/* ---- sending ---- */

/** Who is signed in; null for nobody; undefined when the phone cannot say just now (locked, or no signal to renew). */
async function whoami(): Promise<string | null | undefined> {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) return error.name === 'AuthRetryableFetchError' ? undefined : null;
    return data.session?.user.id ?? null;
  } catch { return undefined; }
}
async function post(e: Entry): Promise<'sent' | 'offline' | (string & {})> {
  const me = await whoami();
  if (me === undefined) return 'offline';
  if (!me) return 'signed_out';
  // The phone changed hands: the answer belongs to somebody else.
  if (me !== e.alert.to) return 'wrong_person';
  try {
    const { fn, args } = requestFor(e);
    const r = await rpc<{ ok: boolean; reason?: string }>(fn, args);
    return r.ok ? 'sent' : r.reason ?? 'failed';
  } catch (err) { return err instanceof ApiError ? (err.kind === 'server' ? 'failed' : err.kind) : 'failed'; }
}

const sending = new Set<string>();
/** Try now and a few times more. An answer that cannot get out stays on the list while its call is alive. */
async function deliver(e: Entry, booked: boolean) {
  const key = `${e.alert.id}|${e.said}|${e.text}`;
  if (sending.has(key)) return;
  sending.add(key);
  try {
    let result = 'offline';
    for (const wait of WAITS) {
      if (wait) {
        if (Date.now() + wait >= e.alert.until) break;
        await new Promise((r) => setTimeout(r, wait));
        // Signed out, or a different button since.
        if (!(await queue((l) => l)).some((x) => same(x, e))) return;
      }
      result = await post(e);
      if (result !== 'offline') break;
    }
    if (result === 'offline') {
      if (Date.now() < e.alert.until) return;
      await drop(e);
      // Otherwise the notice booked for this moment says it.
      if (!booked) await say(LOST);
      return;
    }
    await settle(e);
    if (result !== 'sent') await say(refusal(result, e));
    answered.forEach((f) => f());
  } finally { sending.delete(key); }
}

const seen = new Set<string>();
type Touched = { actionIdentifier?: string; userText?: string; notification?: { date?: number; request?: { identifier?: string; content?: unknown } } | null };
/** A button on an alert. Android can report the same touch to the task and to the listener. */
async function touched(r: Touched) {
  const request = r.notification?.request;
  const alert = readAlert(contentData(request?.content));
  if (!alert || !r.actionIdentifier || r.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  const key = `${request?.identifier}|${r.notification?.date}|${r.actionIdentifier}|${r.userText ?? ''}`;
  if (seen.has(key)) return;
  seen.add(key);
  try { Notifications.clearLastNotificationResponse(); } catch { /* only tidiness: `seen` already stops a repeat */ }
  const e = readAnswer(alert, r.actionIdentifier, r.userText);
  if (!e) return;
  // A second answer to the same thing replaces one that has not got out yet.
  await queue((l) => [...l.filter((x) => x.alert.id !== alert.id), e]);
  const left = (alert.until - Date.now()) / 1000;
  const booked = left > 1;
  if (booked) await Promise.allSettled([book(LOST, lostId(e), left), ...(left > NOTICE_SEC ? [book(WAITING, waitId(e), NOTICE_SEC)] : [])]);
  await dismiss((d) => readAlert(d)?.id === alert.id).catch(() => {});
  await deliver(e, booked);
}

/** Send what is waiting. Called when the app is opened and while it is on screen. */
export async function flush() {
  for (const e of await queue((l) => l)) {
    // Its "did not send" notice has gone off by now.
    if (e.alert.until <= Date.now()) await drop(e);
    else await deliver(e, true);
  }
}

/** Take down alerts that were answered elsewhere, ran out, or belong to another account. */
export async function tidy(commands?: Command[]) {
  const shown = (await Notifications.getPresentedNotificationsAsync()).map((n) => readAlert(contentData(n.request.content))).filter((a) => a !== null);
  if (!shown.length) return;
  const me = await whoami();
  if (!me) return;
  const known = commands ?? (shown.some((a) => a.act !== 'next') ? await rpc<{ commands?: Command[] }>('companion_commands', { p_limit: 50 }).then((r) => r.commands, () => undefined) : undefined);
  await dismiss((d) => { const a = readAlert(d); return !!a && isOver(a, me, Date.now(), known?.find((c) => c.id === a.id)?.status); });
}

/* ---- pushes that arrive as data ---- */

async function received(data: Record<string, unknown>) {
  if (data.kind === 'calls_clear') {
    if (typeof data.id === 'string') await dismiss((d) => readAlert(d)?.id === data.id);
    return;
  }
  const alert = readAlert(data);
  if (Platform.OS !== 'android' || !alert || alert.until <= Date.now()) return;
  const me = await whoami();
  if (me !== undefined && me !== alert.to) return;
  const { title, body, ...rest } = data;
  await Notifications.scheduleNotificationAsync({
    // The tag is the subject: a newer call from the same person takes the old one's place.
    identifier: `apex-${alert.tag}`,
    content: { title: String(title ?? 'Apex'), body: String(body ?? ''), data: rest, categoryIdentifier: CATEGORIES[alert.act].id, priority: Notifications.AndroidNotificationPriority.HIGH },
    trigger: { channelId: CHANNEL },
  });
}

/** From index.js, so it is in place before anything is drawn, or never will be. Safe to call again. */
export function start(entry = false) {
  fromEntry ||= entry;
  if (started) return;
  started = true;
  // Other tasks are handed the same pushes, and this one theirs: anything we do not know is left alone.
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
    if (!data) return;
    if ('actionIdentifier' in data) await touched(data as unknown as Touched);
    else { const d = taskData(data); if (d) await received(d); }
  });
  Notifications.addNotificationResponseReceivedListener((r) => { void touched(r); });
  // The button that started the app can beat the listener above.
  const first = Notifications.getLastNotificationResponse();
  if (first) void touched(first);
  onBeforeSignOut(async () => {
    const waiting = await queue((l) => l);
    await Promise.allSettled([...waiting.map(settle), dismiss((d) => readAlert(d) !== null)]);
  });
}

/** Set the buttons up. True when this phone can draw them, which the server is told with its address. */
export async function prepare(): Promise<boolean> {
  try {
    start();
    for (const { id, buttons } of Object.values(CATEGORIES)) {
      await Notifications.setNotificationCategoryAsync(id, buttons.map((b) => ({
        identifier: b.identifier, buttonTitle: b.buttonTitle,
        ...(b.reply ? { textInput: { submitButtonTitle: 'Send', placeholder: 'Your reply' } } : {}),
        options: { opensAppToForeground: false, isDestructive: !!b.destructive },
      })));
    }
    const task = Notifications.registerTaskAsync(TASK).then(() => true, () => false);
    // On an iPhone the task only takes answered alerts down; the buttons work without it.
    return Platform.OS === 'ios' ? (await task, true) : fromEntry && (await task);
  } catch { return false; }
}

