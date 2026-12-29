import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, bestsByTrack, between, bounds, clean, heat, inSim, rank, shortDay, simsIn, totals, utcDay, weekStreak, type ActivityRow, type BestRow } from '../src/features/stats/model.ts';

process.env.TZ = 'Europe/London';
const T = { monza: { id: 'm', sim: 'lmu', name: 'Monza' }, ring: { id: 'r', sim: 'iracing', name: 'Red Bull Ring' } };
const row = (day: string, laps: number, o: Partial<ActivityRow> = {}): ActivityRow => ({ day, car_class: 'GT3', laps, clean_laps: Math.floor(laps / 2), distance_m: laps * 5000, driving_ms: laps * 100000, track: T.monza, ...o });

test('day arithmetic ignores clock changes', () => {
  assert.equal(addDays('2026-03-28', 1), '2026-03-29'); assert.equal(addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(addDays('2026-10-24', 2), '2026-10-26'); assert.equal(addDays('2026-10-26', -2), '2026-10-24');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29'); assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  // 00:30 British Summer Time is still yesterday for the desktop's day files.
  assert.equal(utcDay(new Date('2026-07-01T00:30:00+01:00')), '2026-06-30');
});
test('ranges are whole and back to back', () => {
  assert.deepEqual(bounds('week', '2026-04-01'), { from: '2026-03-26', to: '2026-04-01', prevFrom: '2026-03-19', prevTo: '2026-03-25' });
  assert.deepEqual(bounds('month', '2026-03-01'), { from: '2026-01-31', to: '2026-03-01', prevFrom: '2026-01-01', prevTo: '2026-01-30' });
  assert.equal(bounds('all', '2026-03-01').from, null);
  const rows = Array.from({ length: 60 }, (_, i) => row(addDays('2026-04-10', -i), 1));
  for (const [k, n] of [['week', 7], ['month', 30]] as const) {
    const b = bounds(k, '2026-04-10');
    assert.equal(between(rows, b.from, b.to).length, n);
    assert.equal(between(rows, b.prevFrom, b.prevTo).length, n);
  }
});
test('totals', () => {
  const t = totals([row('2026-12-01', 10), row('2026-12-01', 6, { car_class: 'LMP2' }), row('2026-12-02', 0)]);
  assert.deepEqual([t.laps, t.clean, t.cleanPct, t.distanceKm, t.drivingMs, t.days], [16, 8, 50, 80, 1_600_000, 1]);
  assert.equal(totals([]).cleanPct, null);
});
test('a 24-hour row is a fault, and said so', () => {
  const c = clean([row('2026-11-10', 1343, { driving_ms: 86_400_000 }), row('2026-11-10', 5)]);
  assert.deepEqual([c.rows.length, c.broken], [1, 1]);
});
test('sims are kept apart', () => {
  const rows = [row('2026-12-01', 3, { track: T.ring }), row('2026-12-01', 4)];
  assert.deepEqual(simsIn(rows), ['lmu', 'iracing']);
  assert.equal(totals(inSim(rows, 'lmu')).laps, 4); assert.equal(totals(inSim(rows, 'all')).laps, 7);
});
test('ranking joins days', () => {
  const r = rank([row('2026-12-01', 3), row('2026-12-02', 4), row('2026-12-02', 5, { track: T.ring }), row('2026-12-03', 0, { track: null })], 'track');
  assert.deepEqual(r.map((x) => [x.label, x.laps]), [['Monza', 7], ['Red Bull Ring', 5]]);
});
test('heat strip: whole weeks from Monday, across the spring clock change', () => {
  const g = heat([row('2026-03-29', 8), row('2026-03-30', 2)], '2026-04-01', 3); // a Wednesday
  assert.equal(g.length, 3); assert.ok(g.every((w) => w.length === 7));
  assert.equal(g[0]![0]!.day, '2026-03-16'); assert.equal(g[2]![0]!.day, '2026-03-30');
  assert.equal(new Set(g.flat().map((c) => c.day)).size, 21);
  assert.deepEqual([g[1]![6]!.level, g[2]![0]!.level, g[2]![1]!.level], [4, 1, 0]);
  assert.deepEqual(g[2]!.map((c) => c.future), [false, false, false, true, true, true, true]);
  assert.equal(shortDay('2026-03-29'), 'Sun 29 Mar');
});
test('week streak', () => {
  const rows = [row('2026-12-22', 1), row('2026-12-20', 1), row('2026-12-07', 1), row('2026-11-24', 1)];
  assert.equal(weekStreak(rows, '2026-12-23'), 3); // Mon 21, 14, 7 Dec
  assert.equal(weekStreak(rows, '2026-12-28'), 3); // new week, not driven yet
  assert.equal(weekStreak(rows, '2027-01-05'), 0);
  assert.equal(weekStreak([row('2026-12-28', 0)], '2026-12-28'), 0);
});
test('bests by track', () => {
  const b = (track_id: string, lap_ms: number, o: Partial<BestRow> = {}): BestRow => ({ track_id, car_class: 'GT3', lap_ms, car: '', sim: 'lmu', set_at: '2026-12-01T00:00:00Z', condition: 'dry', track: { id: track_id, name: track_id }, ...o });
  const g = bestsByTrack([b('a', 100), b('b', 120, { condition: 'wet' }), b('b', 130, { set_at: '2026-12-05T00:00:00Z' }), b('b', 110)]);
  assert.deepEqual(g.map((x) => x.trackId), ['b', 'a']);
  assert.deepEqual(g[0]!.rows.map((r) => r.lap_ms), [110, 130, 120]);
});
