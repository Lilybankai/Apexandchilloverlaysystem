import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import * as core from '../src/features/answers/core.ts';
import { CATEGORIES, contentData, isOver, readAlert, readAnswer, refusal, replyId, requestFor, taskData, type Act, type Alert } from '../src/features/answers/core.ts';

const id = (n: number) => `10000000-0000-4000-8000-00000000000${n}`;
const NOW = Date.parse('2026-12-29T20:00:00Z');
const push = (act: Act, o: object = {}) => ({ url: '/team', kind: 'calls', act, id: id(1), to: id(2), from: id(3), until: '2026-12-29T20:10:00+00:00', tag: 'call:x', ...o });
const alert = (act: Act, o: object = {}) => readAlert(push(act, o)) as Alert;

test('only a whole alert of ours can be answered', () => {
  assert.equal(alert('pit_call').until, NOW + 600_000);
  for (const bad of [null, 'x', {}, push('pit_call', { act: 'shell' }), push('pit_call', { act: 'toString' }), push('pit_call', { id: '1' }), push('next', { to: undefined }), push('next', { until: 'soon' }), push('message', { from: null })]) assert.equal(readAlert(bad), null);
  assert.equal(readAlert({ kind: 'live', race: 1 }), null);
});
test('each button makes the right request', () => {
  const ask = (act: Act, button: string, text?: string) => { const e = readAnswer(alert(act), button, text); return e && requestFor(e); };
  assert.deepEqual(ask('pit_call', 'confirmed'), { fn: 'pc_command_ack', args: { p_id: id(1), p_status: 'confirmed', p_result: '' } });
  assert.deepEqual(ask('pit_call', 'declined')?.args.p_status, 'declined');
  assert.deepEqual(ask('message', 'got_it'), { fn: 'pc_command_ack', args: { p_id: id(1), p_status: 'confirmed', p_result: '' } });
  assert.deepEqual(ask('next', 'cannot'), { fn: 'companion_next_answer', args: { p_stint: id(1), p_answer: 'cannot' } });
  const reply = ask('message', 'reply', '  On my\n way ')!;
  assert.equal(reply.fn, 'companion_send');
  assert.deepEqual([reply.args.p_kind, reply.args.p_payload, reply.args.p_to], ['message', { text: 'On my way' }, id(3)]);
});
test('a plain tap, a button from another alert and an empty reply do nothing', () => {
  assert.equal(readAnswer(alert('pit_call'), 'expo.modules.notifications.actions.DEFAULT'), null);
  assert.equal(readAnswer(alert('pit_call'), 'ready'), null);
  assert.equal(readAnswer(alert('message'), 'reply', '  '), null);
  assert.equal(readAnswer(alert('message'), 'reply', 'x'.repeat(300))!.text.length, 120);
});
test('the same reply twice is one message, a different one is not', () => {
  const r = (t: string, o = {}) => replyId(readAnswer(alert('message', o), 'reply', t)!);
  assert.match(r('ok'), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(r('ok'), r(' ok '));
  assert.notEqual(r('ok'), r('no'));
  assert.notEqual(r('ok'), r('ok', { id: id(4) }));
});
test('data is found however the phone hands it over', () => {
  const d = push('next');
  assert.deepEqual(taskData({ notification: null, data: { dataString: JSON.stringify(d) } }), d);
  assert.deepEqual(contentData({ data: d }), d);
  assert.deepEqual(contentData({ dataString: JSON.stringify(d) }), d);
  for (const bad of [null, {}, { data: {} }, { data: { dataString: '{' } }, { data: { dataString: '4' } }]) assert.equal(taskData(bad), null);
});
test('every refusal says something', () => {
  const e = readAnswer(alert('pit_call'), 'confirmed')!;
  assert.equal(refusal('expired', e).title, 'Too late, that call has expired');
  for (const why of ['expired', 'superseded', 'already_answered', 'not_next', 'not_found', 'not_teammate', 'signed_out', 'wrong_person', 'rate_limited', 'not_entitled', 'not_deployed', 'anything'])
    for (const act of ['pit_call', 'message', 'next'] as const) {
      const n = refusal(why, { ...e, alert: alert(act) });
      assert.ok(n.title && n.body && !/[–—]/.test(n.title + n.body), why);
    }
});
test("an alert is over when answered, late or somebody else's", () => {
  const a = alert('pit_call');
  assert.equal(isOver(a, id(2), NOW), false);
  assert.equal(isOver(a, id(2), NOW, 'delivered'), false);
  assert.equal(isOver(a, id(2), NOW, 'confirmed'), true);
  assert.equal(isOver(a, id(2), NOW, 'superseded'), true);
  assert.equal(isOver(a, id(2), a.until), true);
  assert.equal(isOver(a, id(9), NOW), true);
});
test('button names and categories are ones both phones accept', () => {
  // The sender uses the same three; scripts/test-answers-sql.mjs holds them together.
  for (const c of Object.values(CATEGORIES)) { assert.match(c.id, /^[a-z_]+$/); assert.equal(c.buttons.length, 2); }
});

/** background.native.ts itself, on a pretend phone: its imports and the clock's waits are swapped for doubles. */
function phone(o: { me?: string | null; reply?: (fn: string) => unknown; os?: string; entry?: boolean } = {}) {
  const p = { me: o.me === undefined ? id(2) : o.me, reply: o.reply ?? (() => ({ ok: true })), locked: false,
    calls: [] as [string, any][], shown: new Map<string, any>(), booked: new Map<string, any>(), said: [] as string[], store: new Map<string, any>(), task: null as any, listener: null as any, signOut: null as any, api: null as any };
  class ApiError extends Error { kind = 'offline'; }
  const Notifications = {
    DEFAULT_ACTION_IDENTIFIER: 'DEFAULT', SchedulableTriggerInputTypes: { TIME_INTERVAL: 'timeInterval' }, AndroidNotificationPriority: { HIGH: 'high' },
    scheduleNotificationAsync: async (n: any) => { if (n.trigger?.seconds) p.booked.set(n.identifier, n); else { p.shown.set(n.identifier ?? n.content.title, n.content); p.said.push(n.content.title); } },
    cancelScheduledNotificationAsync: async (i: string) => { p.booked.delete(i); }, dismissNotificationAsync: async (i: string) => { p.shown.delete(i); },
    getPresentedNotificationsAsync: async () => [...p.shown].map(([identifier, content]) => ({ request: { identifier, content } })),
    clearLastNotificationResponse: () => {}, getLastNotificationResponse: () => null, addNotificationResponseReceivedListener: (f: any) => { p.listener = f; },
    setNotificationCategoryAsync: async () => {}, registerTaskAsync: async () => null,
  };
  const deps = {
    Notifications, TaskManager: { defineTask: (_: string, f: any) => { p.task = f; } }, Platform: { OS: o.os ?? 'android' },
    onBeforeSignOut: (f: any) => { p.signOut = f; }, ApiError, setTimeout: (f: () => void) => setImmediate(f),
    rpc: async (fn: string, args: any) => { p.calls.push([fn, args]); const r = p.reply(fn); if (r === 'offline') throw new ApiError(); return r; },
    readPref: async (k: string, d: any) => p.store.get(k) ?? d, writePref: async (k: string, v: any) => { p.store.set(k, v); },
    supabase: { auth: { getSession: async () => { if (p.locked) throw new Error('keychain'); return { data: { session: p.me ? { user: { id: p.me } } : null }, error: null }; } } },
    ...core,
  };
  const src = stripTypeScriptTypes(readFileSync(new URL('../src/features/answers/background.native.ts', import.meta.url), 'utf8')).replace(/^import .*$/gm, '').replace(/^export /gm, '');
  p.api = new Function(...Object.keys(deps), `${src}\nreturn { start, prepare, flush, tidy };`)(...Object.values(deps));
  p.api.start(o.entry ?? true);
  return p;
}
const live = (act: Act, o: object = {}) => push(act, { until: new Date(Date.now() + 600_000).toISOString(), ...o });
const touch = (d: object, actionIdentifier: string, userText?: string) => ({ actionIdentifier, userText, notification: { date: 1, request: { identifier: 'n1', content: { dataString: JSON.stringify(d) } } } });
const arrive = (p: ReturnType<typeof phone>, d: object) => p.task({ data: { notification: null, data: { dataString: JSON.stringify(d) } } });
const settled = () => new Promise((r) => setTimeout(r, 40));

test('phone: Android puts the alert up with its buttons, and only for its owner', async () => {
  const p = phone();
  await arrive(p, live('pit_call', { title: 'Marsh: box this lap', body: 'Fuel' }));
  const n = p.shown.get('apex-call:x');
  assert.deepEqual([n.title, n.categoryIdentifier, n.data.title, n.data.id], ['Marsh: box this lap', 'apex_pit_call', undefined, id(1)]);
  await arrive(p, { kind: 'live_race', id: id(1) });
  await arrive(p, live('pit_call', { tag: 'b', to: id(9), title: 'x' }));
  await arrive(p, push('pit_call', { tag: 'c', until: '2020-01-01T00:00:00Z', title: 'x' }));
  assert.equal(p.shown.size, 1);
  await arrive(p, { kind: 'calls_clear', id: id(1) });
  assert.equal(p.shown.size, 0);
});
test('phone: one touch reported twice is one answer, and nothing is left behind', async () => {
  const p = phone();
  await arrive(p, live('pit_call', { title: 't' }));
  p.listener(touch(live('pit_call'), 'confirmed'));
  await p.task({ data: touch(live('pit_call'), 'confirmed') });
  await settled();
  assert.deepEqual(p.calls.map((c) => c[0]), ['pc_command_ack']);
  assert.deepEqual([p.shown.size, p.booked.size, p.store.get('answers.queue').length], [0, 0, 0]);
});
test('phone: no signal keeps the answer and says so; it goes when signal is back', async () => {
  const p = phone({ reply: () => 'offline' });
  await p.task({ data: touch(live('pit_call'), 'declined') });
  assert.equal(p.calls.length, 4);
  assert.deepEqual([...p.booked.values()].map((n) => n.content.title).sort(), ['Your answer did not send', 'Your answer has not sent yet']);
  p.reply = () => ({ ok: true });
  await p.api.flush();
  assert.deepEqual([p.calls.length, p.booked.size, p.store.get('answers.queue').length], [5, 0, 0]);
});
test('phone: a call that has run out is never retried', async () => {
  const p = phone({ reply: () => 'offline' });
  await p.task({ data: touch(live('pit_call', { until: new Date(Date.now() - 1000).toISOString() }), 'confirmed') });
  assert.equal(p.calls.length, 1);
  assert.deepEqual(p.said, ['Your answer did not send']);
  p.reply = () => ({ ok: true });
  await p.api.flush();
  assert.equal(p.calls.length, 1);
});
test('phone: a refusal is said out loud', async () => {
  const p = phone({ reply: () => ({ ok: false, reason: 'expired' }) });
  await p.task({ data: touch(live('pit_call'), 'confirmed') });
  assert.deepEqual([p.said, p.booked.size], [['Too late, that call has expired'], 0]);
});
test('phone: another account, or nobody, never answers for the first', async () => {
  for (const [me, words] of [[id(9), 'wrong_person'], [null, 'signed_out']] as const) {
    const p = phone({ me });
    await p.task({ data: touch(live('message'), 'reply', 'hi') });
    assert.equal(p.calls.length, 0, words);
    assert.equal(p.said.length, 1);
  }
  // A locked phone that cannot read who is signed in is not the same as nobody.
  const p = phone();
  p.locked = true;
  await p.task({ data: touch(live('pit_call'), 'confirmed') });
  assert.deepEqual([p.calls.length, p.said.length, p.booked.size], [0, 0, 2]);
});
test('phone: signing out drops waiting answers and their alerts', async () => {
  const p = phone({ reply: () => 'offline' });
  await arrive(p, live('next', { id: id(5), title: 't' }));
  await p.task({ data: touch(live('pit_call'), 'confirmed') });
  await p.signOut();
  assert.deepEqual([p.shown.size, p.booked.size, p.store.get('answers.queue').length], [0, 0, 0]);
});
test('phone: a changed answer replaces the one still waiting', async () => {
  const p = phone({ reply: () => 'offline' });
  await p.task({ data: touch(live('next'), 'ready') });
  await p.task({ data: { ...touch(live('next'), 'cannot') } });
  assert.deepEqual(p.store.get('answers.queue').map((e: any) => e.said), ['cannot']);
});
test('phone: Android claims buttons only when started from index.js', async () => {
  assert.equal(await phone().api.prepare(), true);
  assert.equal(await phone({ entry: false }).api.prepare(), false);
  assert.equal(await phone({ entry: false, os: 'ios' }).api.prepare(), true);
});
