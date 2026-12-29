import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEMO_ME, demoBundle } from '../src/features/team/demo.ts';
import { at, clashText, nameOf, stintNote } from '../src/features/team/plan-words.ts';
import { applyChanges, clashIf, computeRace, coverByHour, findClashes, fixClashes, HOUR, MIN, nextAvail, pickEvent, type Bundle, type Stint } from '../src/features/team/planner-calc.ts';

const T0 = Date.parse('2026-06-01T12:00:00Z');
const iso = (min: number) => new Date(T0 + min * MIN).toISOString();
/** drivers 'abc…', one stint per letter of `plan`, tyre sets per digit of `sets`. */
function plan(drivers: string, seq: string, o: { sets?: string; avail?: Record<string, string>; max?: number; done?: number; min?: number } = {}): Bundle {
  const min = o.min ?? 60, done = o.done ?? 0;
  return {
    event: { id: 'e', team_id: 't', name: 'Race', car_number: null, start_at_utc: iso(0), actual_start_at_utc: done ? iso(0) : null, length_min: seq.length * min, planned_stint_min: min, min_drivers_per_hour: 1, max_continuous_min: o.max ?? 180, status: done ? 'live' : 'draft' },
    drivers: [...drivers].map((d, i) => ({ id: d, user_id: d, display_name: d.toUpperCase(), sort: i })),
    availability: Object.entries(o.avail ?? {}).flatMap(([d, v]) => [...v].flatMap((x, h) => (x === '-' ? [] : [{ event_id: 'e', driver_id: d, hour_index: h, value: x as 'Y' }]))),
    stints: [...seq].map((d, i): Stint => ({
      id: `s${i}`, event_id: 'e', seq: i + 1, driver_id: d === '_' ? null : d, planned_min: min, planned_tyre_set: Number(o.sets?.[i] ?? i + 1), laps: null, tyre_change: null,
      actual_start_at: i <= done && done ? iso(i * min) : null, actual_end_at: i < done ? iso((i + 1) * min) : null, status: i < done ? 'done' : i === done && done ? 'on_track' : 'planned',
    })),
  };
}
const kinds = (b: Bundle, now = T0) => [...findClashes(b, computeRace(b, now))].map(([i, c]) => `${i}:${c.kind}`);

test('projection: real average, overrun pushes the rest back', () => {
  const b = plan('ab', 'abab', { done: 1 });
  b.stints[0]!.actual_end_at = iso(50); b.stints[1]!.actual_start_at = null;
  const r = computeRace(b, T0 + 60 * MIN);
  assert.equal(r.current, 1); assert.equal(r.next, 2); assert.equal(r.avgStintMs, 50 * MIN);
  assert.equal(r.rows[1]!.start, T0 + 50 * MIN); assert.equal(r.rows[2]!.start, T0 + 100 * MIN);
  assert.equal(computeRace(b, T0 + 120 * MIN).rows[2]!.start, T0 + 120 * MIN);
  assert.equal(computeRace(b, T0 + 241 * MIN).over, true);
});
test('clash: marked no, by when they leave', () => {
  const b = plan('ab', 'aba', { avail: { a: 'YYN', b: 'NYY' } });
  assert.deepEqual(kinds(b), ['2:away']);
  const c = findClashes(b, computeRace(b, T0)).get(2)!;
  assert.equal(clashText(c, 'A'), `A leaves at ${at(T0 + 2 * HOUR)}`);
  assert.equal(clashText(c, 'You'), `You leave at ${at(T0 + 2 * HOUR)}`);
  const early = plan('ab', 'ba', { avail: { b: 'NY' } });
  assert.equal(clashText(findClashes(early, computeRace(early, T0)).get(0)!, 'B'), `B is away until ${at(T0 + HOUR)}`);
  assert.deepEqual(kinds(plan('ab', 'ab', { avail: { a: 'M' } })), [], 'maybe and unmarked are not clashes');
});
test('clash: back to back on new tyres, but a planned double is fine', () => {
  assert.deepEqual(kinds(plan('ab', 'aab')), ['1:back_to_back']);
  assert.deepEqual(kinds(plan('ab', 'aab', { sets: '112' })), []);
});
test('clash: too long in the car, and nobody picked', () => {
  assert.deepEqual(kinds(plan('ab', 'aaab', { sets: '1112', max: 150 })), ['2:too_long']);
  assert.deepEqual(kinds(plan('ab', 'a_b')), ['1:nobody']);
});
test('stints already driven are never a clash', () => {
  assert.deepEqual(kinds(plan('ab', 'aabb', { done: 2, sets: '1234' }), T0 + 125 * MIN), ['3:back_to_back']);
});
test('fixing changes as little as it can', () => {
  const b = plan('abc', 'abab', { avail: { a: 'YYYY', b: 'YYYN', c: 'YYYY' } });
  const f = fixClashes(b, computeRace(b, T0));
  assert.deepEqual(f.changes.map((c) => [c.index, c.to]), [[3, 'c']]); assert.equal(f.left, 0);
  const after = applyChanges(b, f.changes);
  assert.equal(findClashes(after, computeRace(after, T0)).size, 0);
  const clean = plan('ab', 'abab');
  assert.deepEqual(fixClashes(clean, computeRace(clean, T0)), { changes: [], left: 0 });
});
test('fixing says so when nobody is free, and never touches what has been driven', () => {
  const b = plan('ab', 'aba', { avail: { a: 'YYN', b: 'YYN' } });
  assert.deepEqual(fixClashes(b, computeRace(b, T0)), { changes: [], left: 1 });
  const live = plan('abc', 'aabbcc', { done: 2, sets: '123456' });
  const g = fixClashes(live, computeRace(live, T0 + 125 * MIN));
  assert.ok(g.changes.every((c) => c.index > 2)); assert.equal(g.left, 0);
});
test('fixing a 24 hour plan is quick', () => {
  const b = plan('abcdef', 'aab_ccaabbddeeffaab_ccaabbddee', { sets: '123456789123456789123456789123', avail: { a: 'YYYYNNNNNNNNYYYYYYYYYYYY', b: 'NNNNYYYYYYYYYYYYNNNNNNNN' }, min: 48 });
  const t = performance.now(), f = fixClashes(b, computeRace(b, T0));
  assert.equal(f.left, 0); assert.ok(performance.now() - t < 1000);
});
test('the demo plan', () => {
  const b = demoBundle(), race = computeRace(b, Date.now());
  assert.equal(race.current, 2); assert.equal(nameOf(b, race.rows[race.next!]!.stint.driver_id, DEMO_ME), 'You');
  assert.deepEqual([...findClashes(b, race).keys()], [4]);
  assert.equal(stintNote(race, race.rows[5]!), 'Short run to the flag'); assert.equal(stintNote(race, race.rows[3]!), 'Full tank, four tyres');
  const f = fixClashes(b, race);
  assert.deepEqual(f.changes.map((c) => c.to), ['d-dev']); assert.equal(f.left, 0);
  assert.equal(clashIf(b, race, 3, 'd-carl')!.kind, 'back_to_back');
});
test('which race, cover, and tapping an hour', () => {
  const e = (id: string, start: number, status: 'draft' | 'live' | 'finished') => ({ id, start_at_utc: iso(start), actual_start_at_utc: null, length_min: 60, status });
  const old = e('old', -9000, 'finished'), soon = e('soon', 100, 'draft'), later = e('later', 9000, 'draft'), live = e('live', -30, 'live');
  assert.equal(pickEvent([later, soon, old], T0)!.id, 'soon'); assert.equal(pickEvent([later, live, soon], T0)!.id, 'live');
  assert.equal(pickEvent([old], T0)!.id, 'old'); assert.equal(pickEvent([], T0), null);
  assert.deepEqual(coverByHour(plan('ab', 'ab', { avail: { a: 'YN' } })).map((c) => c.gap), [false, true]);
  assert.deepEqual([nextAvail(null), nextAvail('Y'), nextAvail('M'), nextAvail('N')], ['Y', 'M', 'N', 'Y']);
});
