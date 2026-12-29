import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { endsLine, isOn, keepTokens, linkUrl, openedLine, reasonText, type GuestLink } from '../src/features/guest/logic.ts';

const NOW = new Date(2026, 11, 29, 20, 0).getTime(), H = 3_600_000;
const link = (o: Partial<GuestLink> = {}): GuestLink => ({ id: 'a', race_only: true, created_at: new Date(NOW).toISOString(), expires_at: new Date(NOW + 2 * H).toISOString(), finished: false, opened_at: null, ...o });

test('the token goes after the #, never in the part a server sees', () => {
  const u = new URL(linkUrl('T0ken'));
  assert.equal(u.hash, '#T0ken');
  assert.ok(!(u.origin + u.pathname + u.search).includes('T0ken'));
});
test('when a link ends', () => {
  assert.equal(endsLine(link(), NOW), 'Ends with this race, or at 22:00 at the latest.');
  assert.equal(endsLine(link({ race_only: false, expires_at: new Date(NOW + 5 * H).toISOString() }), NOW), 'Ends at 01:00 tomorrow.');
  assert.match(endsLine(link({ finished: true }), NOW), /^Race finished/);
  assert.equal(isOn(link(), NOW), true);
  assert.equal(isOn(link(), NOW + 3 * H), false);
  assert.equal(isOn(link({ finished: true }), NOW), false);
});
test('whether anyone is watching', () => {
  const seen = (ms: number) => openedLine(link({ opened_at: new Date(NOW - ms).toISOString() }), NOW);
  assert.equal(openedLine(link(), NOW), 'Nobody has opened it yet.');
  assert.equal(seen(20_000), 'Someone is watching now.');
  assert.equal(seen(12 * 60_000), 'Last watched 12 min ago.');
  assert.equal(seen(3 * H), 'Last watched 3 h ago.');
});
test('tokens go when their link does; an unknown refusal still reads well', () => {
  assert.deepEqual(keepTokens({ a: '1', b: '2' }, [link()]), { a: '1' });
  assert.match(reasonText('too_many'), /three links/);
  assert.equal(reasonText('new_reason'), 'That did not work. Try again.');
});

/* ---- The page itself (web/src/follow.js), without a browser ---- */
/* eslint-disable @typescript-eslint/no-explicit-any */
const read = (f: string) => readFileSync(new URL(`../../web/${f}`, import.meta.url), 'utf8');
const ctx: any = vm.createContext({});
vm.runInContext(read('src/follow.js'), ctx);
const page: any = ctx.ApexFollow;
const car = (o = {}) => ({ type: 'race', started: true, class: 'LMGT3', class_pos: 4, pos: 7, class_of: 8, laps: 83, last_sec: 139.4, best_sec: 138.6, ahead: { sec: 3.8 }, behind: { sec: 11.2 }, in_pit: false, ...o });
const live = (o = {}, age = 1) => page.describe({ state: 'live', driver: 'Carl', age, car: car(o) }, age, false);

test('says what is happening in plain words', () => {
  assert.equal(live().line, 'Carl is 3.8 seconds behind the car in 3rd.');
  assert.equal(live({ ahead: { sec: 0.6 } }).line, 'Carl is right behind the car in front, fighting for 3rd.');
  assert.match(live({ ahead: { sec: 0.6 }, behind: { sec: 0.9 } }).line, /close fight/);
  assert.match(live({ class_pos: 1, ahead: null, behind: { sec: 5.2 } }).line, /leading the class, 5.2 seconds clear/);
  assert.match(live({ in_pit: true }).line, /in the pits/);
  assert.match(live({ started: false }).line, /about to start/);
  assert.match(live({ type: 'practice', ahead: null, behind: null }).line, /Practice/);
  assert.match(live({ ahead: { laps: 1 }, behind: null }).line, /1 lap further on/);
  assert.match(live({ class_pos: null, pos: null, ahead: null, behind: null }).line, /out on track/);
});
test('quiet, finished, handed over, waiting and ended are told apart', () => {
  const say = (d: object, age = 1, trouble = false) => page.describe({ driver: 'Carl', ...d }, age, trouble);
  assert.match(live({}, 40).line, /^Back soon, no signal for 40 s/);
  assert.match(say({ state: 'finished', car: car({ class_pos: 3 }) }).line, /^The race has finished\. Carl came home 3rd in class, 7th overall, after 83 laps\.$/);
  assert.equal(say({ state: 'finished', car: car({ class_pos: 3 }) }).say, 'The race has finished: 3rd in class');
  assert.match(say({ state: 'handed_over', car: car() }).big, /teammate/);
  assert.equal(say({ state: 'handed_over', age: 2000, car: null }, 2000).view, 'resting');
  assert.equal(say({ state: 'waiting', age: null }).big, 'Not on track yet');
  assert.match(say({ state: 'waiting', age: 1300 }, 1300).line, /22 min ago/);
  assert.equal(say({ state: 'ended' }).big, 'This link has ended');
  assert.match(say({ state: 'live', car: car() }, 1, true).line, /cannot reach Apex/);
});
test('reads gently: 2.5 s at the quickest, slower when hidden or failing, never after the end', () => {
  const d = { state: 'live' };
  assert.equal(page.nextRead(d, { fails: 0, age: 1, hidden: false }), 2500);
  assert.equal(page.nextRead(d, { fails: 0, age: 1, hidden: true }), 15_000);
  assert.deepEqual([1, 2, 3, 9].map((fails) => page.nextRead(d, { fails, age: 1 })), [5000, 10_000, 20_000, 60_000]);
  assert.equal(page.nextRead({ state: 'waiting' }, { fails: 0, age: 0 }), 10_000);
  assert.equal(page.nextRead({ state: 'ended' }, { fails: 0, age: 0 }), null);
});
test('the last lap against their best', () => {
  assert.equal(page.lapNote(car()).text, '0.8 s slower than their best');
  assert.equal(page.lapNote(car({ last_sec: 138.6 })).best, true);
  assert.equal(page.lapNote(car({ best_sec: null })), null);
  assert.equal(page.lapTime(139.4), '2:19.400');
});
test('dots glide between reads, over the line too, and never slide across the infield', () => {
  const g = new page.Glide();
  g.add(0, [{ f: 0.98, me: true }, { f: 0.5 }]);
  g.add(2000, [{ f: 0.02, me: true }, { f: 0.1 }]);
  assert.ok(Math.abs(((g.at(1000)[0].f + 0.5) % 1) - 0.5) < 1e-9);
  assert.equal(g.at(500)[1].f, 0.5, 'a car that went backwards jumps');
  assert.equal(g.at(1500)[1].f, 0.1);
  assert.equal(g.at(9000)[0].f, 0.02, 'and stops where it was last seen');
  g.add(4000, [{ f: 0.06, me: true }]);
  assert.equal(g.at(3000).length, 1, 'a different field starts again');
});
test('the gap says which way it is going, only once it is sure', () => {
  const t = new page.Trend();
  for (let s = 0; s <= 15; s += 5) t.add(s * 1000, 5 - s * 0.03);
  assert.equal(t.way, 0);
  for (let s = 20; s <= 40; s += 5) t.add(s * 1000, 5 - s * 0.03);
  assert.equal(t.way, -1);
  t.add(45_000, 25);
  assert.equal(t.way, 0, 'a stop is not a trend');
});
test('the map is not a mirror image: more Z is further up', () => {
  const f = page.fit([0, 0, 100, 0, 100, 100, 0, 100], 220, 220, 10);
  assert.deepEqual([...f.at(0, 0)], [10, 210]);
  assert.deepEqual([...f.at(100, 100)], [210, 10]);
  assert.deepEqual([...f.on(0.125)], [110, 210]);
});
test('the page cannot run a stranger\'s text and asks nothing but Apex', () => {
  const js = read('src/follow.js'), html = read('src/follow.html');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(js));
  assert.ok(!/<script(?![^>]*\bsrc=)/.test(html) && !/\sstyle=|\son\w+=/.test(html));
  assert.match(html, /name="robots" content="noindex/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  const csp = /content="(default-src[^"]*)"/.exec(html)![1]!;
  assert.match(csp, /default-src 'none'/);
  assert.ok(!csp.includes('unsafe'));
  const bridge = read('src/web-bridge.js');
  for (const k of ['SUPABASE_URL', 'SUPABASE_KEY']) {
    const v = (s: string) => new RegExp(`${k} = '([^']+)'`).exec(s)![1];
    assert.equal(v(js), v(bridge));
  }
});
