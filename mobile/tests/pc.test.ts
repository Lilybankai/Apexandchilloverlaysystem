import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command, Pc } from '../src/lib/companion';
import { doing, effectiveStatus, facts, overlaysView, reasonText, sentLine } from '../src/features/pc/logic.ts';

const NOW = Date.now();
const at = (ms: number) => new Date(NOW - ms).toISOString();
const cmd = (x: Partial<Command>): Command => ({ id: 'c', kind: 'overlays', payload: { on: false }, status: 'pending', result: null, to_user: 'me', from_user: 'me', to_name: 'You', from_name: 'You', created_at: at(5000), answered_at: null, ...x });
const pc = (state: Pc['state'], online = true): Pc => ({ pc_id: 'p', online, age_sec: 5, state });
const on = pc({ overlaysOn: true });

test('what the PC is doing', () => {
  assert.equal(doing(pc({}, false)), 'Apex is closed');
  assert.equal(doing(pc({ simRunning: false })), 'Apex is open, no sim running');
  assert.equal(doing(pc({ simRunning: true, onTrack: true })), 'On track now');
  assert.deepEqual(facts({ sim: 'lmu', simRunning: false, track: 'old', appVersion: '1.3.35' }), [['Sim', 'Le Mans Ultimate (not running)'], ['Apex version', '1.3.35']]);
  assert.deepEqual(facts({}), []);
});
test('commands expire on time even if the server has not said so', () => {
  assert.equal(effectiveStatus(cmd({ created_at: at(121_000) }), NOW), 'expired');
  assert.equal(effectiveStatus(cmd({ created_at: at(119_000) }), NOW), 'pending');
  assert.equal(effectiveStatus(cmd({ created_at: at(9e8), status: 'done' }), NOW), 'done');
});
test('the overlays switch shows the PC, not the wish', () => {
  assert.deepEqual(overlaysView(on, [], NOW, NOW - 5000), { on: true, waiting: false, note: null });
  const w = overlaysView(on, [cmd({})], NOW, NOW - 5000);
  assert.equal(w.on, true); assert.equal(w.waiting, true);
  // Done after the last report: the answer is newer. Done before it: the report is.
  assert.equal(overlaysView(on, [cmd({ status: 'done', answered_at: at(1000) })], NOW, NOW - 5000).on, false);
  assert.equal(overlaysView(on, [cmd({ status: 'done', answered_at: at(8000) })], NOW, NOW - 5000).on, true);
  const f = overlaysView(on, [cmd({ status: 'failed', result: 'The overlay window is closed.', answered_at: at(1000) })], NOW, NOW - 5000);
  assert.deepEqual(f, { on: true, waiting: false, note: 'The overlay window is closed.' });
  assert.equal(overlaysView(on, [cmd({ from_user: 'someone' })], NOW, NOW, 'me').waiting, false);
  assert.equal(overlaysView(pc({}), [], NOW, NOW).on, null);
});
test('lines for things sent', () => {
  assert.deepEqual(sentLine(cmd({ kind: 'pit_call', payload: { inLaps: 2, jobs: ['fuel', 'no_repair'] }, status: 'confirmed' }), NOW), { title: 'Box in 2 laps: fuel, no repair', status: 'Confirmed', tone: 'good', reason: null });
  assert.equal(sentLine(cmd({ kind: 'pit_call', payload: { inLaps: 0, jobs: [] } }), NOW).title, 'Box this lap');
  assert.equal(sentLine(cmd({ kind: 'setup_install', payload: { name: 'A' }, status: 'failed', result: 'no_game' }), NOW).reason, 'Your PC could not do that.');
  assert.equal(sentLine(cmd({ created_at: at(200_000) }), NOW).status, 'Not picked up');
  assert.equal(reasonText(null, 'x'), 'x');
});
