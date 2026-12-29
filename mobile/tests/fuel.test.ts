import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { COEFFS } from '../src/features/fuel/coefficients.ts';
import { clampTo, DEFAULT_INPUTS, derive, FALLBACKS, fromRelay, groupStints, ownNumbers, parseLapTime, parseNumber, sanitise, solve, type FuelInputs, type LapRow, type Pick } from '../src/features/fuel/model.ts';
import * as E from '../src/features/fuel/strategy.ts';
import { LMU_CIRCUITS, typicalFor } from '../src/features/fuel/typical.ts';

const PC = path.join(import.meta.dirname, '..', '..', 'electron', 'control-panel');
const skip = existsSync(path.join(PC, 'fuel-strategy.js')) ? false : 'desktop source not here';
const need = createRequire(import.meta.url);

// ── The desktop's own checks (scripts/test-fuelcalc.js, part 1) ──
const b = (i: E.StrategyInputs) => { const p = E.buildStrategy(i); assert.ok(p); return p; };
test('1 h Virtual Energy race', () => {
  const p = b({ raceMode: 'time', raceMinutes: 60, lapTimeSec: 104, consumptionPerLap: 5.2, tankCapacity: 100, useVirtualEnergy: true });
  assert.equal(p.stops, 1);
  assert.ok(p.raceLaps >= 33 && p.raceLaps <= 37);
  assert.equal(p.stints.reduce((a, s) => a + s.laps, 0), p.raceLaps);
  assert.ok(p.warnings.some((w) => w.includes('stop-and-go')));
});
test('24 h race loses laps to the pits', () => {
  const p = b({ raceMode: 'time', raceMinutes: 1440, lapTimeSec: 210, consumptionPerLap: 5.5, tankCapacity: 100, useVirtualEnergy: true });
  assert.ok(p.raceLaps < Math.ceil(86400 / 210));
  assert.ok(p.stops >= 20 && p.stops <= 30);
  assert.ok(p.totalTimeSec <= 86400 + 210);
});
test('sprint without a stop', () => {
  const p = b({ raceMode: 'laps', raceLaps: 10, lapTimeSec: 100, consumptionPerLap: 2, tankCapacity: 60, safetyLaps: 1 });
  assert.equal(p.stops, 0); assert.equal(p.stints[0]!.stopAfter, null); assert.equal(p.totalPitTimeSec, 0);
  assert.ok(Math.abs(p.startingFill - 22) < 0.01);
});
test('the tank is a ceiling', () => {
  const p = b({ raceMode: 'laps', raceLaps: 100, lapTimeSec: 220, consumptionPerLap: 6.2, tankCapacity: 75 });
  assert.equal(p.maxLapsPerStint, 12);
  assert.ok(p.stints.every((s) => s.fill <= 75 + 1e-9));
});
test('formation lap costs one lap and can force a stop', () => {
  const base = { raceMode: 'laps', raceLaps: 20, lapTimeSec: 100, consumptionPerLap: 3, tankCapacity: 60 } as const;
  const a = b(base), f = b({ ...base, formationLap: true });
  assert.ok(Math.abs(f.totalUnits - a.totalUnits - 3) < 0.01);
  assert.deepEqual([a.stops, f.stops], [0, 1]);
});
test('even stints', () => {
  const laps = b({ raceMode: 'laps', raceLaps: 50, lapTimeSec: 100, consumptionPerLap: 3, tankCapacity: 60, stintMode: 'even' }).stints.map((s) => s.laps);
  assert.ok(Math.max(...laps) - Math.min(...laps) <= 1);
});
test('a stop is lane + refuel + tyres', () => {
  const p = b({ raceMode: 'laps', raceLaps: 40, lapTimeSec: 100, consumptionPerLap: 3, tankCapacity: 60, pit: { pitLaneLossSec: 25, refuelRatePerSec: 2.5, tyreChangeSec: 30, tyresEveryStints: 1 } });
  const s = p.stints[0]!.stopAfter!;
  assert.equal(s.totalSec, 25 + s.refuelSec + 30);
  assert.equal(s.refuelSec, Math.ceil(p.stints[1]!.fill / 2.5));
});
test('tyres every second stop', () => {
  const p = b({ raceMode: 'laps', raceLaps: 60, lapTimeSec: 100, consumptionPerLap: 3, tankCapacity: 60, pit: { tyresEveryStints: 2 } });
  assert.deepEqual(p.stints.filter((s) => s.stopAfter).map((s) => s.stopAfter!.tyreSec), [0, 30]);
});
test('one stop fewer', () => {
  const inputs = { raceMode: 'time', raceMinutes: 360, lapTimeSec: 104, consumptionPerLap: 5.2, tankCapacity: 100, useVirtualEnergy: true } as const;
  const o = E.compareStopOptions(inputs);
  assert.equal(o.find((x) => x.current)!.deltaSec, 0);
  const fewer = o.find((x) => !x.current && x.savingPct != null);
  if (fewer) { assert.ok(fewer.perLapTarget < 5.2); assert.ok(fewer.deltaSec < 0); assert.equal(fewer.feasible, fewer.savingPct! <= 12); }
});
test('durations', () => assert.deepEqual([3725, 125, 42].map(E.formatDuration), ['1h 02m 05s', '2m 05s', '42s']));

// ── Phone against PC, over a spread of races ──
test('the phone and the desktop give the same plan', { skip }, () => {
  const pc = need(path.join(PC, 'fuel-strategy.js'));
  let n = 0;
  for (const raceMode of ['time', 'laps'] as const) for (const len of [1, 20, 45, 144, 360, 1440]) for (const lapTimeSec of [49.054, 109.457, 243.655])
    for (const [consumptionPerLap, tankCapacity, useVirtualEnergy] of [[3.08, 100, true], [9.32, 100, true], [2.6, 75, false], [60, 50, false]] as const)
      for (const formationLap of [false, true]) for (const safetyLaps of [0, 2]) for (const stintMode of ['maxFirst', 'even'] as const) {
        const i = { raceMode, raceMinutes: len, raceLaps: len, lapTimeSec, consumptionPerLap, tankCapacity, useVirtualEnergy, formationLap, safetyLaps, stintMode, pit: { pitLaneLossSec: 34.9, refuelFixedSec: 0.9 } };
        assert.deepEqual(E.buildStrategy(i), pc.buildStrategy(i));
        assert.deepEqual(E.compareStopOptions(i), pc.compareStopOptions(i));
        n++;
      }
  assert.ok(n > 500);
});
test('measured pit numbers match the desktop', { skip }, () => {
  const pc = need(path.join(PC, 'fuel-strategy.js')), full = need(path.join(PC, 'fuel-coefficients.js'));
  for (const k of ['version', 'fittedAt', 'byClass', 'byLayout', 'byTrackKey', 'unresolved'] as const) assert.deepEqual(COEFFS[k], full[k], `${k}: copy fuel-coefficients.js again`);
  for (const classId of ['lmgt3', 'hypercar', 'lmp2', 'lmp3']) for (const layoutId of ['lemans_full', 'spa_gp', '']) for (const useVirtualEnergy of [true, false]) {
    const strip = ({ provenance, ...r }: any) => [r, Object.values(provenance).map((p: any) => p.source).sort()];
    assert.deepEqual(strip(E.pitParamsFor({ coeffs: COEFFS, classId, layoutId, useVirtualEnergy })), strip(pc.pitParamsFor({ coeffs: full, classId, layoutId, useVirtualEnergy })));
  }
});

// ── The phone's own parts ──
test('lap times as typed', () => {
  const ok: [string, number][] = [['1:42.814', 102814], ['1.42.814', 102814], ['142814', 102814], ['1428', 102800], ['142', 102000], ['1:42', 102000], ['102.8', 102800], ['95', 95000], ['49.054', 49054], ['1:42,8', 102800], ['1 42 8', 102800], ['1142814', 702814], ['4:03.655', 243655]];
  for (const [t, ms] of ok) assert.equal(parseLapTime(t), ms, t);
  for (const t of ['', 'abc', '1:75', '9', '0', '199', '1:42.8145', '-95', 'NaN', '1e5', '19', '20:01']) assert.equal(parseLapTime(t), null, t);
});
test('numbers as typed', () => {
  assert.deepEqual(['3,25', '3.', '.5', ' 12 '].map(parseNumber), [3.25, 3, 0.5, 12]);
  for (const t of ['', '.', '-1', '1e3', 'NaN', '3.2.1', 'Infinity']) assert.equal(parseNumber(t), null, t);
  assert.equal(clampTo('raceLaps', NaN), null); assert.equal(clampTo('raceLaps', 5000), 999);
});
test('saved inputs cannot break the screen', () => {
  for (const bad of [null, 3, 'x', [], { raceMinutes: NaN, perLap: 'a', pit: 7 }, { pick: { sim: 1 } }, { raceLaps: -4, lapMs: 0, pit: { refuelRatePerSec: 0 } }]) {
    const s = sanitise(bad);
    assert.ok(s.raceMinutes >= 1 && s.raceLaps >= 1);
    assert.ok(!JSON.stringify(solve(derive({ ...s, lapMs: 100000, perLap: 3, tank: 60 }, null))).includes('null,"totalUnits"'));
  }
  assert.deepEqual(sanitise(JSON.parse(JSON.stringify(DEFAULT_INPUTS))), DEFAULT_INPUTS);
});
const spa: Pick = { sim: 'lmu', slug: 'circuit-de-la-sarthe_13624', trackId: null, track: 'Le Mans', cls: 'GT3' };
const at = (o: Partial<FuelInputs>): FuelInputs => ({ ...DEFAULT_INPUTS, pick: spa, unit: 'energy', ...o });
test('typed beats mine beats typical', () => {
  const row = (o: Partial<LapRow> = {}): LapRow => ({ lap_ms: 240000, fuel_used_l: 7.5, ve_start_pct: 50, ve_end_pct: 41, capacity_l: 120, session_type: 'race', car: 'BMW', ...o });
  const own = ownNumbers([row(), row(), row({ lap_ms: 241000 }), row({ car: 'Ford', fuel_used_l: 90 })])!;
  assert.deepEqual([own.laps, own.lapMs, own.energy, own.litres], [3, 240000, 9, 7.5]);
  assert.deepEqual(derive(at({}), null).perLap, { value: 9.32, from: 'typical' });
  assert.deepEqual(derive(at({}), own).perLap, { value: 9, from: 'own' });
  assert.deepEqual(derive(at({ perLap: 8.8 }), own).perLap, { value: 8.8, from: 'you' });
  assert.equal(derive(at({ unit: 'fuel' }), own).perLap.value, 7.5);
  assert.equal(ownNumbers([row(), row()]), null);
  assert.equal(ownNumbers([]), null);
  const gaps = ownNumbers([row({ ve_end_pct: null, capacity_l: null }), row({ ve_end_pct: null, capacity_l: null }), row({ ve_end_pct: null, capacity_l: null })])!;
  assert.deepEqual([gaps.energy, gaps.tank], [null, null]);
});
test('ten race laps push practice out', () => {
  const rows = Array.from({ length: 22 }, (_, i): LapRow => ({ lap_ms: i < 12 ? 100000 : 90000, fuel_used_l: 3, ve_start_pct: null, ve_end_pct: null, capacity_l: 75, session_type: i < 12 ? 'race' : 'qualifying', car: 'A' }));
  assert.deepEqual([ownNumbers(rows)!.laps, ownNumbers(rows)!.lapMs, ownNumbers(rows)!.race], [12, 100000, true]);
});
test('assumed stops are borrowed from measurements, never the old constants', () => {
  assert.deepEqual(FALLBACKS, { pitLaneLossSec: 34, tyreChangeSec: 12, energyRefuelRate: 2.52, fuelRefuelRate: 1.59 });
  const d = derive(at({}), null);
  assert.deepEqual([d.pit.pitLaneLossSec, d.pit.provenance.pitLaneLossSec.source], [34.9, 'measured']);
  const wec = derive({ ...at({}), pick: { ...spa, slug: 'silverstone-grand-prix-circuit-wec_5869' } }, null);
  assert.equal(wec.pit.pitLaneLossSec, 23.6);
  const ir = derive({ ...DEFAULT_INPUTS, pick: { sim: 'iracing', slug: 'ir-9', trackId: null, track: 'Summit Point', cls: 'GT3' } }, null);
  assert.equal(ir.pit.provenance.refuelRatePerSec.source, 'estimate'); assert.equal(ir.energy, false);
});
test('a plan that cannot be driven says so', () => {
  const s = { ...DEFAULT_INPUTS, lapMs: 100000, tank: 60, raceMode: 'laps' as const };
  assert.equal(solve(derive({ ...s, perLap: 61 }, null)).kind, 'impossible');
  assert.equal(solve(derive({ ...s, perLap: 60, raceLaps: 2, formationLap: true }, null)).kind, 'impossible');
  assert.deepEqual(solve(derive(DEFAULT_INPUTS, null)), { kind: 'need', missing: ['a lap time', 'fuel per lap', 'the tank size'] });
});
test('margin that does not fit is reported, not dropped', () => {
  const r = solve(derive({ ...DEFAULT_INPUTS, raceMode: 'laps', raceLaps: 20, lapMs: 100000, perLap: 3, tank: 60, safetyLaps: 1 }, null));
  assert.ok(r.kind === 'plan'); assert.equal(r.marginShort, 3); assert.equal(r.plan.stops, 0);
});
test('no NaN anywhere across the input limits', () => {
  for (const perLap of [0.05, 3, 99]) for (const lapMs of [20000, 1200000]) for (const tank of [5, 250]) for (const raceMinutes of [1, 1440]) for (const safetyLaps of [0, 10]) for (const formationLap of [true, false]) {
    const r = solve(derive({ ...DEFAULT_INPUTS, perLap, lapMs, tank, raceMinutes, safetyLaps, formationLap }, null));
    JSON.stringify(r, (_k, v) => { assert.ok(typeof v !== 'number' || Number.isFinite(v)); return v; });
  }
});
test('like stints are one line', () => {
  const p = b({ raceMode: 'time', raceMinutes: 1440, lapTimeSec: 243.655, consumptionPerLap: 9.32, tankCapacity: 100, useVirtualEnergy: true, safetyLaps: 1 });
  const g = groupStints(p.stints);
  assert.ok(g.length <= 4, String(g.length));
  assert.equal(g.reduce((a, x) => a + (x.to - x.from + 1) * x.laps, 0), p.raceLaps);
});
test('relay: -1 is unknown', () => {
  const live = fromRelay({ source: 'lmu', session: { track: 'Fuji Speedway', type: 'race', scheduledLengthSec: 3600 }, car: { carClass: 'GT3' }, fuel: { perLapAvgLiters: -1, capacityLiters: 120 } });
  assert.deepEqual(live, { sim: 'lmu', track: 'Fuji Speedway', cls: 'GT3', perLap: null, tank: 120, minutes: 60 });
  assert.equal(fromRelay(null), null); assert.equal(fromRelay({ session: {} }), null);
});
test('circuits are unique and Monza has numbers', () => {
  assert.equal(new Set(LMU_CIRCUITS.map((c) => c.slug)).size, LMU_CIRCUITS.length);
  assert.equal(typicalFor('autodromo-nazionale-monza_5781', 'GT3')!.lapMs, 112324);
  assert.ok(typicalFor('circuit-de-la-sarthe_13624', 'LMP2_ELMS')); assert.equal(typicalFor(null, 'GT3'), null);
});
