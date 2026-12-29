import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compareLaps, curve, deltaAt, headline, mapPieces, planOf, readAt, windowOf, type Lap } from '../src/features/review/compare.ts';
import { demoLaps, DEMO_TRACK } from '../src/features/review/demo.ts';
import { isFresh, pickLap, pickRival } from '../src/features/review/pick.ts';
import { tipFor } from '../src/features/review/tips.ts';
import { shortTrack, trackKey, cleanName } from '../src/features/review/tracks.ts';

const laps = demoLaps(), you = laps.find((l) => l.name === 'You')!, hale = laps.find((l) => l.name === 'Hale')!;
const near = (a: number, b: number, eps: number, m = '') => assert.ok(Math.abs(a - b) <= eps, `${m} ${a} vs ${b}`);
const total = (c: NonNullable<ReturnType<typeof compareLaps>>) => c.leadInMs + c.rows.reduce((n, r) => n + r.lossMs, 0);
const thin = (l: Lap, k: number): Lap => ({ ...l, data: Object.fromEntries(Object.entries(l.data).map(([key, v]) => [key, Array.isArray(v) ? v.filter((_, i) => i % k === 0 || i === v.length - 1) : v])) as Lap['data'] });

test('the demo costs what the design says, corner by corner', () => {
  const c = compareLaps(you, hale, DEMO_TRACK)!;
  assert.equal(c.gapMs, 204);
  if (process.env.SHOW) for (const r of c.rows) console.log(r.name, r.lossMs.toFixed(1), JSON.stringify(tipFor(r, c.lengthM, 'Hale')));
  const want: Record<string, number> = { Tamburello: 20, Tosa: 110, 'Acque Minerali': 90, Rivazza: -16 };
  for (const [n, ms] of Object.entries(want)) near(c.rows.find((r) => r.name === n)!.lossMs, ms, 3, n);
  near(total(c), 204, 1.5, 'sum');
  assert.deepEqual(headline(c.rows).map((r) => r.name), ['Tosa', 'Acque Minerali', 'Tamburello', 'Rivazza']);
});
test('every demo trace runs to its own lap time', () => {
  for (const l of laps) near(l.data.t.at(-1)! * 1000, l.lapMs, 2, l.name);
  for (const l of laps) assert.equal(l.sectorsMs!.reduce((a, b) => a + b, 0), l.lapMs);
});
test('rows and the lead-in always add up to the trace gap', () => {
  for (const a of laps) for (const b of laps) { const c = compareLaps(a, b, DEMO_TRACK)!; near(total(c), deltaAt(c, 1) * 1000, 1e-6); near(total(c) + c.residualMs, c.gapMs, 1e-6); }
});
test('identical laps: zero everywhere and no advice', () => {
  const c = compareLaps(hale, { ...hale }, DEMO_TRACK)!;
  for (const r of c.rows) { assert.ok(Math.abs(r.lossMs) < 1e-9); assert.equal(tipFor(r, c.lengthM, 'Hale').tip, 'Nothing in it'); }
  assert.deepEqual(headline(c.rows), []);
  assert.deepEqual(mapPieces(c).map((p) => p.kind), ['even']);
});
test('different sample counts barely move the answer', () => {
  const a = compareLaps(you, hale, DEMO_TRACK)!, b = compareLaps(thin(you, 2), hale, DEMO_TRACK)!, c = compareLaps(you, thin(hale, 3), DEMO_TRACK)!;
  assert.notEqual(b.mine.n, b.theirs.n);
  near(total(b), total(a), 3); near(total(c), total(a), 6);
  near(b.rows[2]!.lossMs, a.rows[2]!.lossMs, 8);
});
test('no driven line: same corners by speed, no map', () => {
  const bare = (l: Lap): Lap => ({ ...l, data: { ...l.data, x: undefined, z: undefined } });
  const c = compareLaps(bare(you), bare(hale), DEMO_TRACK)!;
  assert.equal(c.line, null);
  assert.equal(c.rows.length, 7);
  near(total(c), 204, 1.5);
  assert.ok(compareLaps(bare(you), hale, DEMO_TRACK)!.line);
});
test('a circuit the catalogue does not know numbers its own corners', () => {
  const c = compareLaps(you, hale, { name: 'Somewhere', lengthM: null })!;
  near(c.lengthM, 4901, 15);
  assert.ok(c.rows.length > 5); assert.equal(c.rows[0]!.name, 'Turn 1');
  near(total(c), 204, 2);
});
test('missing channels and broken traces do not throw', () => {
  const bare: Lap = { ...you, data: { d: you.data.d, t: you.data.t, speedKph: you.data.speedKph }, sectorsMs: null };
  const c = compareLaps(bare, hale, DEMO_TRACK)!;
  assert.equal(c.sectors, null);
  for (const r of c.rows) assert.ok(!/NaN|null|undefined/.test(JSON.stringify(tipFor(r, c.lengthM, 'Hale'))));
  assert.deepEqual([readAt(c.mine, bare.data, 0.5).gear, readAt(c.mine, bare.data, 0.5).brake], [null, null]);
  assert.equal(compareLaps({ ...you, data: { d: [], t: [], speedKph: [] } }, hale, DEMO_TRACK), null);
  assert.equal(compareLaps({ ...you, data: {} as never }, hale, DEMO_TRACK), null);
});
test('braking and apex advice carries the numbers in the trace', () => {
  const c = compareLaps(you, hale, DEMO_TRACK)!;
  assert.match(tipFor(c.rows[2]!, c.lengthM, 'Hale').tip, /^Brake \d+ m later$/);
  assert.match(tipFor(c.rows[2]!, c.lengthM, 'Hale').detail, /km\/h slower at the apex/);
  assert.equal(tipFor(c.rows[4]!, c.lengthM, 'Hale').tip, 'Carry more speed in');
  assert.equal(tipFor(c.rows[6]!, c.lengthM, 'Hale').tip, 'This one is yours');
  for (const r of c.rows) assert.ok(!/\b(he|him|his|she|her)\b/i.test(Object.values(tipFor(r, c.lengthM, 'Hale')).join(' ')));
});
test('drawing stays inside its box', () => {
  const c = compareLaps(you, hale, DEMO_TRACK)!, p = planOf(c.line!, 320, 200, 16);
  assert.ok(Math.min(...p.px) >= 15.9 && Math.max(...p.px) <= 304.1 && Math.min(...p.py) >= 15.9 && Math.max(...p.py) <= 184.1);
  for (const r of c.rows) { const [a, b] = windowOf(c, r); assert.ok(a >= 0 && b <= 1 && a < r.apexD && b > r.apexD); }
  assert.ok(!/NaN/.test(curve((d) => readAt(c.mine, you.data, d).speed, [0, 1], 320, (v) => v)));
  assert.equal(mapPieces(c).at(-1)!.to, 1);
});
test('real laps from the desktop fixtures: every second is accounted for', () => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../../scripts/fixtures/${f}`, import.meta.url), 'utf8'));
  for (const [ref, mine] of [['trace-road-atlanta-gt3', 'trace-road-atlanta-gt3-slow'], ['trace-le-mans-lmp2-ref', 'trace-le-mans-lmp2-slow'], ['trace-laguna-seca-gt3-v1', 'trace-laguna-seca-gt3-v1-slow']]) {
    const R = read(`${ref}.json`), M = read(`${mine}.json`);
    const asLap = (o: { lapMs: number; s1Ms: number; s2Ms: number; s3Ms: number; trace: Lap['data'] }, name: string): Lap => ({ ...you, name, lapMs: o.lapMs, sectorsMs: [o.s1Ms, o.s2Ms, o.s3Ms], data: o.trace });
    const L = R.trackLengthM, c = compareLaps(asLap(M, 'A'), asLap(R, 'B'), { name: R.track, lengthM: L })!;
    near(total(c) + c.residualMs, c.gapMs, 1e-6);
    assert.ok(Math.abs(c.residualMs) < 60, `${ref} residual ${c.residualMs}`);
    if (process.env.SHOW) { console.log(ref, L, c.gapMs, c.residualMs.toFixed(1), c.leadInMs.toFixed(1)); for (const r of c.rows) console.log(' ', r.name, r.lossMs.toFixed(0), JSON.stringify(tipFor(r, c.lengthM, 'Hale'))); }
    for (const r of c.rows) assert.ok(!/NaN|null|undefined/.test(JSON.stringify(tipFor(r, c.lengthM, 'Hale'))));
  }
});
test('which lap and rival it opens on', () => {
  const l = (trackId: string, cls: string, traceMs: number | null, sim = 'lmu') => ({ trackId, trackName: trackId, lengthM: 1, sim, cls, car: '', condition: 'dry', setAt: '', boardMs: 1, traceMs });
  const mine = [l('a', 'GT3', null), l('b', 'GT3', 100), l('b', 'LMP2', 90), l('c', 'MX5', 80, 'iracing')];
  assert.equal(pickLap(mine, {})!.trackId, 'b');
  assert.equal(pickLap(mine, { track: 'a' })!.traceMs, null);
  assert.equal(pickLap(mine, { track: 'b', cls: 'lmp2' })!.traceMs, 90);
  assert.equal(pickLap(mine, { sim: 'iracing' })!.trackId, 'c');
  assert.equal(pickLap(mine, { track: 'zz' }), null);
  const r = [95, 99, 101, 105].map((traceMs) => ({ id: `r${traceMs}`, name: '', car: '', boardMs: traceMs, traceMs, setAt: '' }));
  assert.equal(pickRival(r, 100)!.traceMs, 99);
  assert.equal(pickRival(r, 90)!.traceMs, 95);
  assert.equal(pickRival(r, 100, 'r105')!.traceMs, 105);
  assert.equal(pickRival(r, 100, 'gone'), null);
  assert.equal(pickRival([], 100), null);
  assert.ok(isFresh(new Date(Date.now() - 6 * 864e5).toISOString()) && !isFresh(new Date(Date.now() - 8 * 864e5).toISOString()));
});
test('track names', () => {
  assert.equal(shortTrack('Autodromo Enzo e Dino Ferrari'), 'Imola');
  assert.equal(shortTrack('Bahrain International Circuit'), 'Bahrain');
  assert.equal(shortTrack('Bahrain Outer Circuit'), 'Bahrain outer');
  assert.equal(shortTrack('Silverstone Grand Prix Circuit - ELMS'), 'Silverstone ELMS');
  assert.equal(shortTrack('Paul Ricard - 1A-V2'), 'Paul Ricard 1A-V2');
  assert.equal(shortTrack('Lime Rock Park - Grand Prix'), 'Lime Rock Park');
  assert.equal(cleanName('AutÃ³dromo JosÃ© Carlos Pace'), 'Autódromo José Carlos Pace');
  assert.equal(cleanName('Autódromo José'), 'Autódromo José');
  assert.equal(trackKey('Autódromo José Carlos Pace', 4273), 'aut-dromo-jos-carlos-pace-4270');
});
