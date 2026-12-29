import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demoPayload } from '../src/features/team/demo.ts';
import {
  clockNow, damageOf, fitTrack, GapTrend, gapTo, gapWord, HeavyBlocks, meOf, pickActiveSource, rainLine, rangeOf, readDelay, rivals,
  suggestCall, teamCode, timingRows, tyreRuns, type Payload, type RelayRow, type Row,
} from '../src/features/team/model.ts';

const row = (id: string, age: number, wear: number | null = 0.8, key = 'spa', extra: Partial<RelayRow> = {}): RelayRow => ({
  user_id: id, name: id, age_sec: age, payload: { car: { tyres: wear === null ? null : { frontLeft: { wear }, frontRight: null, rearLeft: null, rearRight: null } }, trackMap: { key } }, ...extra,
});

test('the car being driven wins over a fresher PC that is only watching', () => {
  assert.equal(pickActiveSource([row('watcher', 0, null), row('driver', 3)])!.user_id, 'driver');
  assert.equal(pickActiveSource([row('a', 9, null), row('b', 2, null)])!.user_id, 'b');
  assert.equal(pickActiveSource([]), null);
});
test('two drivers at once: stays on the one on show until they go quiet; a hand pick wins', () => {
  const rows = [row('a', 0), row('b', 4)];
  assert.equal(pickActiveSource(rows, 'b')!.user_id, 'b');
  assert.equal(pickActiveSource([row('a', 0), row('b', 7)], 'b')!.user_id, 'a');
  assert.equal(pickActiveSource(rows, 'a', 'b')!.user_id, 'b');
  assert.equal(pickActiveSource(rows, 'a', 'gone')!.user_id, 'a');
});
test('shapes are kept by circuit: revision 1 of another track is never drawn', () => {
  const h = new HeavyBlocks(), spa = { key: 'spa', revision: 1, points: [] }, monza = { key: 'monza', revision: 1, points: [] };
  assert.equal(h.shapeRev(100_000), null);
  let r = row('a', 0, 0.8, 'spa', { map_shape: spa });
  assert.equal(h.absorb([r], r), spa);
  assert.equal(h.shapeRev(100_000), 1);
  r = row('a', 0, 0.8, 'monza');
  assert.equal(h.absorb([r], r), null);
  assert.equal(h.shapeRev(100_000), null, 'asks for every shape again');
  assert.equal(h.shapeRev(101_000), 1, 'but not every second');
  assert.equal(h.shapeRev(116_000), null);
  r = row('a', 0, 0.8, 'monza', { map_shape: monza });
  assert.equal(h.absorb([r], r), monza);
});
test('reads back off and recover', () => {
  assert.deepEqual([0, 1, 2, 9].map(readDelay), [1000, 2000, 4000, 30_000]);
  assert.equal(clockNow(100, 3), 97);
  assert.equal(clockNow(-1, 3), null);
});
test('what runs out first', () => {
  const r = rangeOf({ virtualEnergyPct: 12, virtualEnergyLapsRemaining: 3.4, levelLiters: 18, capacityLiters: 100, lapsRemaining: 5.1, lapsToFinish: 71 })!;
  assert.equal(r.laps, 3.4); assert.equal(r.limiting, 'energy'); assert.equal(r.makesIt, false); assert.equal(r.fuel!.frac, 0.18);
  assert.equal(rangeOf({ virtualEnergyPct: 60, virtualEnergyLapsRemaining: 17, lapsRemaining: 5, levelLiters: 18 })!.limiting, 'fuel');
  const noVe = rangeOf({ levelLiters: 30, capacityLiters: 100, perLapAvgLiters: 3, lapsRemaining: -1, lapsToFinish: 8 })!;
  assert.equal(noVe.energy, null); assert.equal(noVe.laps, 10); assert.equal(noVe.makesIt, true);
  assert.equal(rangeOf({ levelLiters: 30, capacityLiters: -1, perLapAvgLiters: -1, lapsRemaining: -1, virtualEnergyPct: -1 })!.laps, null);
  assert.equal(rangeOf(null), null);
});
test('the suggested call', () => {
  const p = demoPayload(Date.now());
  const s = suggestCall(p, { repair: true, swap: true });
  assert.equal(s.title, 'Box in 3 laps'); assert.equal(s.sub, 'Energy, tyres, repair, swap');
  assert.deepEqual(suggestCall(p, { repair: false, swap: false }).jobs, ['energy', 'tyres', 'no_repair']);
  assert.equal(suggestCall({ ...p, fuel: { ...p.fuel, pitThisLap: true } }, { repair: true, swap: false }).title, 'Box this lap');
  assert.equal(suggestCall({ ...p, fuel: { ...p.fuel, lapsToFinish: 2 } }, { repair: true, swap: false }).kind, 'none');
  assert.equal(suggestCall({ fuel: { levelLiters: 40, lapsRemaining: -1 } }, { repair: true, swap: false }).kind, 'unknown');
});
test('damage names the worst part and never prints -1', () => {
  assert.deepEqual(damageOf({ hasDamage: true, aero: 0.13, suspension: [0, 0.4, 0, 0], worst: 0.4, repairSeconds: -1 }), { title: 'Front right suspension damage', pct: 40, repairSec: null });
  assert.equal(damageOf({ hasDamage: false, aero: 0, suspension: [] }), null);
});

const car = (slotId: number, pos: number, o: Partial<Row> = {}): Row => ({ slotId, position: pos, classPosition: pos, carClass: 'LMGT3', lapsCompleted: 10, lapFraction: 0.5, ...o });
test('gaps and rivals', () => {
  const me = car(1, 2, { isPlayer: true, gapToClassLeaderSec: 10 });
  assert.equal(gapTo(car(2, 1, { gapToClassLeaderSec: 0 }), me).sec, 10);
  assert.equal(gapTo(car(3, 3, { gapToClassLeaderSec: 21.2 }), me).sec!.toFixed(1), '-11.2');
  assert.equal(gapTo(car(4, 5, { lapsCompleted: 8 }), me).laps, -2);
  // A lapped car's line gap is zeroed: fall back to where it is on track.
  const lapped = gapTo(car(5, 6, { gapToClassLeaderSec: 0, lapsCompleted: 10, lapFraction: 0.4, avg5Sec: 100 }), me);
  assert.equal(Math.round(lapped.sec!), -10);
  const rows = [me, car(2, 1), car(3, 3, { retired: true }), car(6, 4), car(9, 1, { carClass: 'Hypercar', position: 0 })];
  const r = rivals(rows);
  assert.equal(r.ahead!.slotId, 2); assert.equal(r.behind!.slotId, 6);
  assert.equal(timingRows(rows, false).length, 4); assert.equal(timingRows(rows, true).length, 5);
  // With a teammate at the wheel the entry is ours, not whatever the camera follows.
  assert.equal(meOf([car(1, 1, { isPlayer: true }), car(2, 2, { teammateDriving: true })])!.slotId, 2);
});
test('gap trend needs time, shrugs off jitter, and forgets across a stop', () => {
  const t = new GapTrend();
  for (let s = 0; s <= 10; s++) t.add(1, s * 1000, 5 - s * 0.01);
  assert.equal(t.trend(1), null, 'ten seconds is not a trend');
  for (let s = 11; s <= 60; s++) t.add(1, s * 1000, 5 - s * 0.01 + (s % 2 ? 0.05 : -0.05));
  assert.equal(t.trend(1), 'closing');
  t.add(1, 61_000, 40);
  assert.equal(t.trend(1), null);
  for (let s = 0; s <= 60; s++) t.add(2, s * 1000, -11.2 + (s % 2 ? 0.05 : -0.05));
  assert.equal(t.trend(2), 'steady');
  assert.deepEqual(gapWord('behind', car(2, 3), -11.2, 'steady'), { word: 'safe', tone: 'plain' });
  assert.equal(gapWord('behind', car(2, 3), -11.2, 'closing').tone, 'warn');
  assert.equal(gapWord('ahead', car(2, 3), 3.8, 'closing').tone, 'good');
});
test('fresh tyres start a new run', () => {
  const w = (lap: number, v: number) => ({ lap, fl: v, fr: v, rl: v, rr: v });
  const runs = tyreRuns({ wear: [w(1, 1), w(2, 0.95), w(3, 0.9), w(4, 1), w(5, 0.95)], cars: [{ slotId: 7, laps: [{ lap: 2, lastSec: 100 }, { lap: 3, lastSec: 99 }, { lap: 5, lastSec: 98 }] }] }, 7);
  assert.deepEqual(runs.map((r) => [r.from, r.to, r.bestSec]), [[1, 3, 99], [4, 5, 98]]);
  assert.deepEqual(tyreRuns(null, 7), []);
});
test('the map is flipped the right way up and cars sit on it', () => {
  const f = fitTrack([[0, 0], [100, 0], [100, 100], [0, 100]], 128, 128);
  assert.deepEqual(f.car({ slotId: 1, x: 0, z: 100 }), [14, 14]);
  assert.deepEqual(f.car({ slotId: 1, lapFraction: 0.125 }), [64, 114]);
});
test('rain and team codes', () => {
  assert.equal(rainLine({ rainIntensity: 0, forecast: [{ minutesAhead: 0, rainChance: 0.1 }, { minutesAhead: 30, rainChance: 0.6 }] }), '60% chance of rain in 30 min');
  assert.equal(rainLine({ rainIntensity: -1, forecast: [] }), null);
  assert.equal(teamCode(' 7kq4md '), 'APX-7KQ4MD'); assert.equal(teamCode('nope'), '');
});
test('the demo race matches the design and stays sane for an hour', () => {
  const p: Payload = demoPayload(Date.now());
  assert.equal(p.car!.classPosition, 4); assert.equal(rangeOf(p.fuel)!.laps!.toFixed(1), '3.4');
  const { me, ahead, behind } = rivals(p.standings);
  assert.equal(ahead!.carNumber, '92'); assert.equal(behind!.carNumber, '31');
  assert.equal(gapTo(ahead!, me!).sec!.toFixed(1), '3.8'); assert.equal(gapTo(behind!, me!).sec!.toFixed(1), '-11.2');
  for (let m = 0; m <= 60; m++) {
    const q = demoPayload(Date.now() + m * 60_000), r = rangeOf(q.fuel)!;
    assert.ok(r.laps! > 0 && r.energy!.pct <= 100 && r.fuel!.frac! <= 1.05, `minute ${m}`);
    for (const c of Object.values(q.car!.tyres!)) assert.ok(c!.wear! > 0.3 && c!.wear! <= 1);
  }
});
