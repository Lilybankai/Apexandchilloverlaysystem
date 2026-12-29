import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoResult, demoResults } from '../src/features/results/demo.ts';
import type { Entry, EventResult, Me } from '../src/features/results/model.ts';
import { lineOf, pbCard, resultCard, reviewCard, weekCard, type ShareCard } from '../src/features/share/cards.ts';
import { ems, fitText, widthOf } from '../src/features/share/fit.ts';
import { sceneOf, SIZE, type Shape } from '../src/features/share/scene.ts';
import type { BestRow } from '../src/features/stats/model.ts';

const me = (o: Partial<Me> = {}): Me => ({ pos: 5, classPos: 5, gridPos: 9, carClass: 'GT3', car: 'BMW M4', laps: 20, bestLapMs: 100123, status: 'Finished Normally', totalMs: 2_000_000, ...o });
const rival = (carClass: string, pos: number): Entry => ({ ...me({ carClass, pos, classPos: pos }), name: 'Someone Else' });
const race = (m: Partial<Me> | null = {}, others: Entry[] = Array.from({ length: 11 }, (_, i) => rival('GT3', i + 20)), o: Partial<EventResult> = {}): EventResult =>
  ({ event_key: 'k', name: 'Sprint Cup', track: 'MonzaWEC', sim: 'lmu', event_type: 'daily', started_at: '2026-12-28T12:00:00Z', entries: 12, me: m && me(m), classification: m ? [...others, { ...me(m), name: 'You' }] : others, ...o });
const best = (o: Partial<BestRow> = {}): BestRow => ({ track_id: 't', car_class: 'GT3', lap_ms: 102814, car: 'BMW M4', sim: 'lmu', set_at: '2026-12-20T12:00:00Z', condition: 'dry', track: { id: 't', name: 'Circuit de Spa-Francorchamps' }, ...o });
const labels = (c: ShareCard | null) => c!.facts.map((f) => `${f.value} ${f.label}`);
const now = new Date('2026-12-24T12:00:00Z'); // a Thursday
const day = (d: string, clean: number, laps = clean, o = {}) => ({ day: d, laps, clean_laps: clean, driving_ms: laps * 100_000, distance_m: laps * 5000, ...o });

test('a result says what the results page says', () => {
  const c = resultCard(race())!;
  assert.deepEqual([c.hero, c.tier, c.note, c.title, c.sub, c.head, c.date, c.file], ['P5', 'finish', 'In a field of 12', 'Monza', 'BMW M4, LMGT3', 'Sprint Cup', '28 Dec 2026', 'apex-monza-p5']);
  assert.deepEqual(labels(c), ['+4 places', '1:40.123 best lap', '20 laps']);
});
test('wins and podiums, in class and outright', () => {
  const hyper = [rival('Hyper', 1), rival('Hyper', 2)];
  assert.equal(resultCard(race({ pos: 1, classPos: 1 }))!.note, 'Race win in a field of 12');
  assert.equal(resultCard(race({ pos: 3, classPos: 1 }, hyper))!.note, 'Class win');
  assert.equal(resultCard(race({ pos: 4, classPos: 2 }, [...hyper, rival('GT3', 3)]))!.note, 'Class podium in a field of 2');
  const c = resultCard(race({ pos: 2, classPos: null }))!;
  assert.deepEqual([c.hero, c.tier, c.note], ['P2', 'podium', 'Podium in a field of 12']);
  assert.equal(resultCard(race({ pos: 9, classPos: null }))!.note, 'Overall place in a field of 12');
});
test('the entry list is never passed off as the class', () => {
  const { classification: _, ...head } = race({ pos: 15, classPos: 5 }, [], { entries: 40 });
  assert.equal(resultCard(head)!.note, null);
});
test('a DNF is said plainly and claims no place', () => {
  const c = resultCard(race({ status: 'DNF', pos: 1, classPos: 1, laps: 1 }))!;
  assert.deepEqual([c.hero, c.tier, c.note, labels(c)], ['DNF', 'dnf', 'Did not finish', ['1:40.123 best lap', '1 lap done']]);
});
test('nothing to share', () => {
  for (const m of [null, { status: 'DQ' }, { status: 'None' }, { pos: null, classPos: null }]) assert.equal(resultCard(race(m)), null);
  assert.equal(pbCard(best({ lap_ms: 0 })), null);
  assert.equal(weekCard([], [], now), null);
  assert.equal(weekCard([day('2026-12-20', 9)], [], now), null, 'last week');
});
test('unknowns and lost places are left out', () => {
  const c = resultCard(race({ gridPos: null, bestLapMs: null, laps: null, car: null, carClass: null, totalMs: null }, [], { started_at: null, name: '' }))!;
  assert.deepEqual([c.facts, c.sub, c.date, c.head], [[], null, null, 'LMU race']);
  assert.deepEqual(labels(resultCard(race({ gridPos: 2 }))), ['1:40.123 best lap', '20 laps']);
});
test('a long race says how long', () => assert.ok(labels(resultCard(race({ totalMs: 86_492_000, laps: 372 }))).includes('372 laps in 24:01:32')));

test('personal bests', () => {
  const c = pbCard(best({ condition: 'wet' }), 103_126)!;
  assert.deepEqual([c.hero, c.title, c.sub, labels(c), c.lap], ['1:42.814', 'Spa', 'BMW M4, LMGT3, wet track', ['-0.312 off my old best'], { trackId: 't', cls: 'GT3', lapMs: 102814 }]);
  assert.deepEqual([pbCard(best())!.facts, pbCard(best(), 102_000)!.facts], [[], []]);
  const lap = { trackId: 't', trackName: 'Fuji Speedway', lengthM: 4500, sim: 'lmu', cls: 'GT3', car: 'BMW', condition: 'dry', setAt: '', boardMs: 100532, traceMs: 100999 };
  assert.equal(reviewCard(lap)!.hero, '1:40.532', 'the best on the board, not the traced lap');
});
test('only a whole, finite lap makes an outline', () => {
  const n = 100, d = Array.from({ length: n }, (_, i) => i / (n - 1)), x = d.map((v) => Math.cos(v * 6.28)), z = d.map((v) => Math.sin(v * 6.28)), t = { d, t: d, speedKph: d };
  assert.ok(lineOf({ ...t, x, z }));
  for (const bad of [null, t, { ...t, x: x.slice(1), z }, { ...t, x: [NaN, ...x.slice(1)], z }, { ...t, x: x.map(() => 0), z }, { ...t, d: d.map((v) => v / 2), x, z }]) assert.equal(lineOf(bad), null);
});

test("the week is Home's week", () => {
  const rows = [day('2026-12-21', 6, 8), day('2026-12-23', 9, 10), day('2026-12-20', 50), day('2026-12-22', 1, 1, { driving_ms: 86_400_000 })];
  const results = [race({ classPos: 3 }, [], { started_at: '2026-12-22T20:00:00Z' }), race({ status: 'DNF' }, [], { started_at: '2026-12-23T20:00:00Z' }), race({ classPos: 1 }, [], { started_at: '2026-12-19T20:00:00Z' })];
  const c = weekCard(rows, results, now)!;
  assert.deepEqual([c.hero, c.title, c.sub, c.date, c.days], ['15', 'clean laps', 'Best result P3 at Monza', '21 to 27 Dec', [6, 0, 9, 0]]);
  assert.deepEqual(labels(c), ['0.5 h on track', '90 km driven', '2 races']);
  assert.deepEqual(labels(weekCard(rows, undefined, now)), ['0.5 h on track', '90 km driven'], 'results not loaded: not mentioned');
  const dirty = weekCard([day('2026-12-21', 0, 1)], [], now)!;
  assert.deepEqual([dirty.hero, dirty.title], ['1', 'lap']);
  assert.equal(weekCard([day('2026-12-28', 3)], [], new Date('2026-12-29T12:00:00Z'))!.date, '28 Dec to 3 Jan');
});

test('text shrinks, then takes two lines, and always fits', () => {
  assert.deepEqual(fitText('Spa', 'display', 118, 936), { lines: ['Spa'], size: 118 });
  assert.deepEqual(fitText('Nürburgring Combined - Gesamtstrecke VLN', 'display', 118, 936).lines, ['Nürburgring Combined', 'Gesamtstrecke VLN']);
  assert.ok(fitText('x'.repeat(200), 'semi', 44, 936).size * ems('x'.repeat(200), 'semi') <= 936);
  assert.equal(ems('鈴', 'semi'), 1);
});
test('no words leave any card, run into each other, or name another driver', () => {
  const long = 'Nürburgring Combined - Gesamtstrecke VLN Endurance Layout With No End';
  const monster = race({ classPos: 58, pos: 58, gridPos: 60, laps: 1372, totalMs: 86_492_000, car: 'Mercedes-AMG LMGT3 Evo Iron Dames Proton Competition And Friends' }, undefined, { sim: 'iracing', track: long, name: `${long} ${long}` });
  const cards = [
    ...demoResults().map((r) => resultCard(demoResult(r.event_key))), resultCard(monster), resultCard(race({ pos: 1, classPos: 1 })), resultCard(race({ status: 'DNF' })),
    pbCard(best({ sim: 'iracing', lap_ms: 3_599_999, track: { id: 't', name: long } }), 3_600_100), pbCard(best({ lap_ms: 59_001 })),
    weekCard([day('2026-12-21', 1234, 1234, { driving_ms: 8e7 })], [monster], now), weekCard([day('2026-12-21', 3), day('2026-12-24', 888, 888, { driving_ms: 8e7 })], demoResults(), now),
  ];
  for (const c of cards) for (const shape of ['post', 'story'] as Shape[]) {
    const s = sceneOf(c!, shape), at = `${c!.file} ${shape}`;
    const boxes = s.texts.map((t) => { const w = widthOf(t.text, t.face, t.size), x = t.align === 'right' ? t.x - w : t.align === 'center' ? t.x - w / 2 : t.x; return { t: t.text, x, r: x + w, top: t.y - t.size * 0.72, y: t.y }; });
    boxes.push({ t: c!.hero, x: s.hero.x, r: s.hero.x + s.hero.w, top: s.hero.y - s.hero.h, y: s.hero.y });
    assert.ok(s.hero.h > 120, `${at}: the big figure is ${s.hero.h}`);
    boxes.forEach((a, i) => {
      assert.ok(a.x >= 40 && a.r <= SIZE[shape].w - 40 && a.top >= 40 && a.y <= SIZE[shape].h - 40, `${at}: ${a.t}`);
      for (const b of boxes.slice(i + 1)) assert.ok(a.r <= b.x || b.r <= a.x || a.y <= b.top || b.y <= a.top, `${at}: ${a.t} / ${b.t}`);
      assert.doesNotMatch(a.t, /Someone Else|Varga|Lindqvist|–|NaN|undefined|null/);
    });
    for (const p of s.paths) assert.doesNotMatch(p.d, /NaN|undefined|Infinity/, at);
  }
});
