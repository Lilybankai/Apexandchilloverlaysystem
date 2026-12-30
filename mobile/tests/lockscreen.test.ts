/** The lock-screen card: `node --test tests/lockscreen.test.ts`. scripts/test-live-race-sql.mjs checks the server agrees. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { cardAt, cardLine, cardOf, iosTooOld, isNews, pillOf, quietCard, readPush, sameFace, worthShowing, type Card } from '../src/features/lockscreen/card.ts';
import { demoPayload } from '../src/features/team/demo.ts';
import type { Payload } from '../src/features/team/model.ts';

const NOW = Date.UTC(2026, 11, 29, 18, 0, 0);
const base = () => structuredClone(demoPayload(NOW)) as any;
const make = (f: (p: any) => void = () => {}): Card => { const p = base(); f(p); return cardOf(p as Payload, 'Carl Marsh', NOW / 1000, 0); };

test('the demo reads as the pit wall does', () => {
  const c = make();
  assert.equal(c.pos, 'P4');
  assert.equal(c.who, 'Reed in #46');
  assert.match(c.call, /^(Box (this lap|in \d+ laps?)|No stop needed)$/);
  assert.match(c.last, /^\d:\d\d\.\d{3}$/);
  assert.match(c.ahead, /^\d+\.\dL?$/);
  assert.match(c.aheadCar, /^#\d+$/);
});
test('nothing known, nothing made up', () => {
  const c = cardOf({} as Payload, '', 100, 0);
  assert.deepEqual([c.pos, c.laps, c.ahead, c.behind, c.last, c.left, c.ends], ['–', '–', '–', '–', '–', '–', null]);
  assert.equal(c.who, 'Driver');
  assert.equal(c.call, 'No box lap yet');
  const minus = make((p) => { p.car.classPosition = p.car.position = p.car.lap.last = -1; for (const k in p.fuel) p.fuel[k] = -1; p.session.timeRemainingSec = p.session.lapsRemaining = -1; p.standings = []; });
  assert.deepEqual([minus.pos, minus.laps, minus.last, minus.left, minus.ahead], ['–', '–', '–', '–', '–']);
});
test('the call', () => {
  assert.deepEqual([make((p) => { p.fuel.pitThisLap = true; })].map((c) => [c.call, c.tone]), [['Box this lap', 'now']]);
  assert.equal(make((p) => { p.car.inPit = true; }).call, 'In the pit lane');
  assert.equal(make((p) => { p.session.type = 'race'; p.session.phase = 'checkered'; }).call, 'Chequered flag');
  const over = make((p) => { p.session.type = 'race'; p.car.finished = true; });
  assert.deepEqual([over.over, over.call, over.ends], [true, 'Finished', null]);
  assert.equal(make((p) => { p.session.type = 'qualifying'; p.car.finished = true; }).over, false);
});
test("Android's live pill", () => {
  const c = make(), p = pillOf(c);
  assert.equal(p.chip, 'P4');
  assert.match(p.title, /^P4, /);
  assert.match(p.lines, /^Reed in #46, /);
  assert.equal(p.endsAt, c.ends! * 1000);
  const box = (pos: number) => pillOf(make((x) => { x.fuel.pitThisLap = true; x.car.classPosition = pos; })).chip;
  assert.deepEqual([box(4), box(12), box(112)], ['P4 BOX', 'P12 BOX', 'P112']);
  for (const x of [box(4), box(12), box(112)]) assert.ok(x.length <= 7);
  const quiet = pillOf(quietCard(c));
  assert.deepEqual([quiet.chip, quiet.endsAt], ['', null]);
  assert.match(quiet.title, /No signal since/);
  const none = pillOf(cardOf({} as Payload, '', 100, 0));
  assert.equal(none.chip, '');
  assert.ok(none.title && none.text && !/–/.test(none.title + none.text + none.lines));
  assert.deepEqual([worthShowing(c), worthShowing(quietCard(c)), worthShowing({ ...c, over: true }), worthShowing({ ...c, call: 'Chequered flag' })], [true, false, false, false]);
});
test('time and laps left', () => {
  const left = (sec: number, laps = -1) => make((p) => { p.session.timeRemainingSec = sec; p.session.lapsRemaining = laps; }).left;
  assert.deepEqual([left(9900), left(2700), left(41), left(-1, 1), left(-1, 12)], ['2 h 45 min', '45 min', 'Under a minute', '1 lap', '12 laps']);
  assert.equal(make((p) => { p.session.timeRemainingSec = 600; }).ends, NOW / 1000 + 600);
});
test('an old reading says so', () => {
  const c = cardAt(base(), 'Carl', NOW, 46);
  assert.deepEqual([c.live, c.left, c.ends, c.seen], [false, '–', null, NOW / 1000 - 46]);
  assert.equal(c.pos, 'P4');
  assert.match(cardLine(c), /^No signal since \d\d:\d\d\. Last seen P4$/);
  assert.equal(cardAt(base(), 'Carl', NOW, 45).live, true);
});
test('only a visible change counts, and never a step back', () => {
  const c = make();
  assert.ok(sameFace(c, { ...c, seen: c.seen + 60, ends: (c.ends ?? 0) + 5 }));
  assert.ok(!sameFace(c, { ...c, pos: 'P3' }));
  assert.ok(!sameFace(null, c));
  assert.ok(!isNews(c, { ...c, seen: c.seen - 1, pos: 'P9' }));
  assert.ok(isNews(c, quietCard(c)));
});
test('pushes: ours understood, everything else ignored', () => {
  const card = make();
  assert.deepEqual(readPush(JSON.stringify({ kind: 'live_race', id: 'a', card, end: null })), { id: 'a', card, end: null });
  for (const bad of [undefined, null, '', '{', '[]', '{"kind":"chat"}', { kind: 'live_race', id: 'a' }, { kind: 'live_race', id: 'a', card: {} }]) assert.equal(readPush(bad), null);
});
test('Live Activities need iOS 16.2', () => {
  assert.deepEqual(['15.8', '16.1.2', '16.2', '16.10', '17', 26].map(iosTooOld), [true, true, false, false, false, false]);
});

/** Build a layout as Expo does, then run its text with nothing but stand-ins for @expo/ui, as the phone will. */
function widget(file: string): (c: Card, env: object) => Record<string, unknown> {
  const need = createRequire(import.meta.url), url = new URL(`../src/features/lockscreen/${file}`, import.meta.url);
  const src = readFileSync(url, 'utf8');
  const platform = file.includes('ios') ? 'ios' : 'android';
  const expo = createRequire(need.resolve('expo/package.json'));
  const babel = createRequire(expo.resolve('babel-preset-expo/package.json'))('@babel/core') as typeof import('@babel/core');
  const code = babel.transformSync(src, {
    filename: url.pathname.slice(1), babelrc: false, configFile: false, presets: [[expo.resolve('babel-preset-expo'), {}]],
    caller: { name: 'metro', bundler: 'metro', platform, isDev: false, engine: 'hermes' } as never,
  })!.code!;
  let layout = '';
  const mod = { exports: {} };
  const grab = (_name: string, text: string) => { layout = text; return {}; };
  new Function('require', 'module', 'exports', code)((id: string) => (id === 'expo-widgets' ? { createLiveActivity: grab, createCustomNotification: grab } : id === './card' ? { CARD_NAME: 'ApexRace' } : new Proxy({}, { get: (_t, k) => k })), mod, mod.exports);
  assert.equal(typeof layout, 'string');
  const names = [...src.matchAll(/^import \{([^}]+)\} from '@expo\/ui[^']*';/gms)].flatMap((m) => m[1]!.split(',').map((s) => s.trim()).filter(Boolean));
  const el = (type: unknown, props: object) => ({ type, props });
  const stand = names.map((n) => (/^[A-Z]/.test(n) ? n : (...args: unknown[]) => ({ [n]: args })));
  return new Function('_jsx', '_jsxs', ...names, `return (${layout})`)(el, el, ...stand);
}
const words = (tree: unknown): string => JSON.stringify(tree);
for (const [file, env, sections] of [
  ['layout-ios.tsx', { colorScheme: 'dark', isStale: false }, ['banner', 'bannerSmall', 'compactLeading', 'compactTrailing', 'minimal', 'expandedLeading', 'expandedTrailing', 'expandedCenter', 'expandedBottom']],
  ['layout-android.tsx', { colorScheme: 'dark' }, ['collapsed', 'expanded']],
] as const) {
  test(`${file} runs on its own, as the phone runs it`, () => {
    const draw = widget(file), card = make((p) => { p.fuel.pitThisLap = true; });
    const live = draw(card, env);
    assert.deepEqual(Object.keys(live), [...sections]);
    for (const w of [card.pos, card.call, card.ahead, card.behind]) assert.ok(words(live).includes(w), w);
    const quiet = words(draw(quietCard(card), env));
    assert.match(quiet, /No signal since \d\d:\d\d/);
    assert.ok(!quiet.includes('Box this lap'));
    if (file.includes('ios')) assert.match(words(draw(card, { ...env, isStale: true })), /No signal since/);
    draw(cardOf({} as Payload, '', 1, 0), env);
  });
}
