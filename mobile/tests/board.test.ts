import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { ACTIONS, actionFor, worksIn, type Sim } from '../src/features/board/actions.ts';
import { reading, run, START } from '../src/features/board/demo-pc.ts';
import * as L from '../src/features/board/layout.ts';
import { blocked, judge, PRESS_LIVES_MS, settle, type Mark } from '../src/features/board/press.ts';
import { demoRace, strip } from '../src/features/board/race.ts';

const SIMS: Sim[] = ['lmu', 'iracing', 'r3e'];
const root = path.join(import.meta.dirname, '..', '..');
// The registry leaves an action out when its module is not built, so this needs dist/ as well.
const skip = existsSync(path.join(root, 'electron', 'actions.js')) && existsSync(path.join(root, 'dist', 'server', 'irPitControl.js')) ? false : 'the built desktop is not here';

test('every button is a real desktop action, of the same kind, in the same sims', { skip }, () => {
  const f = () => ({});
  const { createActions } = createRequire(import.meta.url)(path.join(root, 'electron', 'actions.js'));
  const list: { id: string; kind: string; sims?: string[] }[] = createActions({
    loadSettings: f, applySettings: f, cycleIngame: f, toggleIngameInteract: f, refreshOverlays: f, resetLayout: f, cycleWidgetMode: f,
    toggleVrMfd: f, confirmPitCall: f, rescanWheels: f, engineerAsk: f, engineerSpeak: f, showOverlays: f, hideOverlays: f,
  }).list();
  for (const a of ACTIONS) {
    const real = list.find((r) => r.id === a.id);
    assert.ok(real, `${a.id} is not in the registry`);
    assert.equal(real.kind === 'delta', !!a.step, `${a.id}: step`);
    for (const s of SIMS) assert.equal(worksIn(a, s), !real.sims || real.sims.includes(s), `${a.id} in ${s}`);
  }
});

test('ready-made pages only hold buttons that work in that sim, and ids are never shared', () => {
  for (const s of SIMS) {
    const b = L.starter(s);
    const keys = b.pages.flatMap((p) => p.keys);
    assert.ok(keys.every((k) => worksIn(actionFor(k.action)!, s)));
    const ids = [...b.pages.map((p) => p.id), ...keys.map((k) => k.id)];
    assert.equal(new Set(ids).size, ids.length);
  }
  assert.deepEqual(L.starter('lmu').pages.map((p) => p.name), ['Pit stop', 'Overlays', 'Radio', 'Driving aids']);
  assert.deepEqual(L.starter('r3e').pages.map((p) => p.name), ['Overlays', 'Radio']);
});

test('editing: add, move, resize, colour, remove', () => {
  let b = L.addBlank({ pages: [] });
  const page = b.pages[0]!.id;
  for (const a of ['overlay.toggle', 'pit.clearService', 'pit.virtualEnergy']) b = L.addKey(b, page, a);
  b = L.addKey(b, page, 'os.shutdown');
  const keys = () => b.pages[0]!.keys;
  assert.deepEqual(keys().map((k) => [k.action, k.span, k.hold]), [['overlay.toggle', 1, false], ['pit.clearService', 1, true], ['pit.virtualEnergy', 2, false]]);
  const [first, , third] = keys();
  b = L.moveKey(b, page, first!.id, third!.id);
  assert.deepEqual(keys().map((k) => k.action), ['pit.clearService', 'pit.virtualEnergy', 'overlay.toggle']);
  b = L.changeKey(b, page, first!.id, { span: 2, colour: 'amber', hold: true });
  assert.deepEqual(keys()[2], { id: first!.id, action: 'overlay.toggle', span: 2, colour: 'amber', hold: true });
  b = L.changeKey(b, page, third!.id, { span: 1, hold: true });
  assert.equal(keys()[1]!.span, 2, 'minus and plus need both halves');
  b = L.removeKey(b, page, first!.id);
  assert.equal(keys().length, 2);
  assert.equal(L.removePage(b, page).pages.length, 1, 'the last page stays');
});

test('a saved board comes back safe', () => {
  const b = L.starter('lmu');
  assert.deepEqual(L.clean(JSON.parse(JSON.stringify(b)), 'lmu').pages.map((p) => p.keys.map((k) => k.action)), b.pages.map((p) => p.keys.map((k) => k.action)));
  for (const bad of [null, 7, {}, { pages: [] }, { pages: 'x' }]) assert.deepEqual(L.clean(bad, 'lmu'), b);
  const odd = L.clean({ pages: [null, { name: 'x'.repeat(99), keys: [{ action: 'gone' }, { action: 'irpit.clear' }, { action: 'pit.request', span: 9, colour: 'pink' }, null] }] }, 'lmu');
  assert.equal(odd.pages[1]!.name.length, L.NAME_MAX);
  assert.deepEqual(odd.pages[1]!.keys.map((k) => [k.action, k.span, k.colour, k.hold]), [['pit.request', 1, 'white', false]]);
});

test('every ready-made page fits without scrolling, with buttons of 64 pt or more', () => {
  // The room left for buttons on a 390 x 844 phone, the same on its side with both notches, and an 11 inch tablet both ways.
  for (const [w, h] of [[366, 560], [726, 240], [1154, 610], [794, 930]] as const) for (const s of SIMS) for (const p of L.starter(s).pages) {
    const f = L.fit(p.keys.map((k) => k.span), w, h, 10);
    const where = `${s} ${p.name} in ${w}x${h}`;
    assert.ok(f.h >= L.MIN_KEY && f.w >= L.MIN_WIDTH, where);
    assert.ok(f.rows * f.h + (f.rows - 1) * 10 <= h + 0.5, where);
    assert.ok(f.slots.every((x) => x.col + x.span <= f.cols), where);
  }
  assert.ok(L.fit(Array(24).fill(1), 366, 240, 10).h >= L.MIN_KEY, 'too many buttons scroll, they do not shrink');
});

test('a press runs once, and never late', () => {
  const seen = new Set<string>(), p = { id: 'a', action: 'pit.request', dir: 1 as const, at: 10_000 };
  assert.equal(judge(p, 10_100, seen), 'run');
  assert.equal(judge(p, 10_200, seen), 'repeat');
  assert.equal(judge({ ...p, id: 'b' }, 10_001 + PRESS_LIVES_MS, seen), 'late');
  assert.equal(judge({ ...p, id: 'b' }, 10_100, seen), 'repeat', 'thrown away means gone');
  assert.equal(judge({ ...p, id: 'c' }, 5_000, seen), 'late', 'a clock that far out is not trusted');
});

test('double presses: one-shot buttons wait, steps count every touch', () => {
  const waiting: Mark = { phase: 'waiting', press: 'a', at: 0 };
  assert.equal(blocked(undefined, false, 0), false);
  assert.equal(blocked(waiting, false, 900), true);
  assert.equal(blocked(waiting, true, 1), false);
  const done = settle(waiting, 'a', 100)!;
  assert.equal(done.phase, 'done');
  assert.equal(blocked(done, false, 300), true);
  assert.equal(blocked(done, false, 600), false);
  assert.equal(settle(waiting, 'older', 100), waiting);
  assert.equal(settle(waiting, 'a', 100, 'No link')!.phase, 'failed');
  assert.equal(blocked(settle(waiting, 'a', 100, 'No link'), false, 101), false, 'a failure can be tried again at once');
});

test('the strip: a flag beats damage, damage beats the pit window, and news settles', () => {
  const base = demoRace(0, 'calm');
  const pit = { inLaps: 2, since: 0 }, damage = { repairSec: 9, words: 'x', since: 0 }, flag = demoRace(0, 'yellow').flag;
  assert.deepEqual(strip(base), { kind: 'calm', grown: false });
  assert.deepEqual(strip({ ...base, pit, damage, flag }), { kind: 'flag', grown: true });
  assert.deepEqual(strip({ ...base, pit, damage }), { kind: 'damage', grown: true });
  assert.deepEqual(strip({ ...base, pit }), { kind: 'pit', grown: true });
  assert.deepEqual(strip({ ...base, pit: { inLaps: 2, since: 30 }, damage: { ...damage, since: 30 } }), { kind: 'pit', grown: false });
  assert.deepEqual([4, 10, 20, 26, 40, 50, 59].map((t) => strip(demoRace(t)).kind), ['calm', 'pit', 'pit', 'flag', 'flag', 'damage', 'calm']);
});

test('the made-up PC: a second pit request cancels, a stop/go strips the stop', () => {
  const once = run(START, 'pit.request', 1, 'lmu').state;
  assert.deepEqual(reading(once, 'pit.request', 'lmu'), { on: true, value: 'Requested' });
  assert.equal(run(once, 'pit.request', 1, 'lmu').state.requested, false);
  const served = run(START, 'pit.serveStopGo', 1, 'lmu').state;
  assert.deepEqual([served.tyre, served.energy, served.requested], [0, 0, true]);
  for (const s of SIMS) for (const a of ACTIONS.filter((x) => worksIn(x, s))) run(START, a.id, 1, s);
});
