/**
 * scripts/test-fuel-fixes.js — regression checks for the Fuel widget fixes
 * (plain node, run with `npm run test:fuelfixes` after a build).
 *
 *   1. A seeded prior (iRacing's fueldata.ini history) drives per-lap, laps
 *      left, to-finish and the pit alarm before the first lap, is flagged as an
 *      estimate, and is REPLACED (not averaged) by the first clean lap.
 *   2. A timed race converts the clock into laps with the session strip's
 *      prediction (rolling own pace), not the best lap.
 */
'use strict';

const path = require('path');
const dist = (m) => require(path.join(__dirname, '..', 'dist', m));
const { FuelCalculator } = dist('telemetry/fuelCalculator.js');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/** One frame of a race at 100 L capacity unless overridden. */
const upd = (o) => ({
  currentFuelLiters: 50, capacityLiters: 100, lapsCompleted: 0,
  totalRaceLaps: 20, timeRemainingSec: -1, avgLapTimeSec: 90,
  lapFraction: 0, isRace: true, ...o,
});

/** Run whole laps of `burn` litres, 20 frames each, from `fuel` at lap `lap`. */
function laps(c, n, burn, startFuel, startLap, extra) {
  let fuel = startFuel, s;
  for (let l = 0; l < n; l++) {
    for (let i = 0; i < 20; i++) {
      s = c.update(upd({ currentFuelLiters: fuel, lapsCompleted: startLap + l, lapFraction: i / 20, ...(extra || {}) }));
      fuel -= burn / 20;
    }
  }
  s = c.update(upd({ currentFuelLiters: fuel, lapsCompleted: startLap + n, lapFraction: 0, ...(extra || {}) }));
  return { s, fuel };
}

console.log('\n1) Cold start: the history prior seeds the calculator');
{
  const c = new FuelCalculator();
  c.seedPerLap(2.5);
  const s0 = c.update(upd({ currentFuelLiters: 40 }));
  check('per-lap known before any lap', s0.perLapAvgLiters === 2.5, 'perLap=' + s0.perLapAvgLiters);
  check('…flagged as an estimate', s0.perLapEstimated === true);
  check('laps left from the prior', s0.lapsRemaining === 16, 'lapsRemaining=' + s0.lapsRemaining);
  check('to-finish from the prior', s0.fuelToFinishLiters === 50, 'toFinish=' + s0.fuelToFinishLiters);

  // One clean lap at 3.0 L: the measurement replaces the prior outright.
  const { s } = laps(c, 1, 3.0, 40, 0);
  check('first clean lap replaces the prior (not averaged)', Math.abs(s.perLapAvgLiters - 3.0) < 0.02,
    'perLap=' + s.perLapAvgLiters);
  check('…and the estimate flag drops', s.perLapEstimated === undefined);

  // A measured lap 3x the prior is still accepted — the outlier guard judges
  // against measured laps only.
  const c2 = new FuelCalculator();
  c2.seedPerLap(1.0);
  c2.update(upd({ currentFuelLiters: 60 }));
  const r2 = laps(c2, 1, 3.5, 60, 0).s;
  check('a first lap far from the prior is not rejected as an outlier', Math.abs(r2.perLapAvgLiters - 3.5) < 0.02,
    'perLap=' + r2.perLapAvgLiters);

  // The prior arms the pit alarm from lap 1.
  const c3 = new FuelCalculator();
  c3.seedPerLap(3.0);
  c3.update(upd({ currentFuelLiters: 5, lapsCompleted: 0, lapFraction: 0.98 }));
  const a = c3.update(upd({ currentFuelLiters: 4.9, lapsCompleted: 1, lapFraction: 0 }));
  check('pit alarm works off the prior', a.pitThisLap === true, 'lapsRemaining=' + a.lapsRemaining);

  // A session restart (laps backwards) keeps the prior; reset() drops it.
  const c4 = new FuelCalculator();
  c4.seedPerLap(2.0);
  c4.update(upd({ lapsCompleted: 5 }));
  const back = c4.update(upd({ lapsCompleted: 0 }));
  check('laps going backwards keeps the prior', back.perLapAvgLiters === 2.0 && back.perLapEstimated === true);
  c4.reset();
  const gone = c4.update(upd({}));
  check('reset() forgets it', gone.perLapAvgLiters === -1 && gone.perLapEstimated === undefined);
  const c5 = new FuelCalculator();
  c5.seedPerLap(0);
  check('a zero prior seeds nothing', c5.update(upd({})).perLapAvgLiters === -1);
}

console.log('\n1b) iRacing provider seeds from fueldata.ini (committed capture)');
{
  const { CaptureSource } = dist('telemetry/iracing/captureSource.js');
  const { IRacingProvider } = dist('telemetry/iracing/iracingProvider.js');
  const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: null });
  // Stand-in for the user's fueldata.ini, so the check does not depend on
  // what this PC happens to have recorded.
  p.fuelHistory.lookup = () => ({ perLapLiters: 9.99, laps: 12 });
  p.start();
  let t = 1e12, firstFuel = null, measured = null, mixed = 0;
  while (!src.done()) {
    t += 100;
    const fr = p.poll(t, 100);
    if (fr.source !== 'iracing' || !fr.connected || !fr.fuel || !(fr.fuel.levelLiters > 0)) continue;
    if (!firstFuel) firstFuel = fr.fuel;
    if (fr.fuel.perLapAvgLiters > 0 && fr.fuel.perLapAvgLiters !== 9.99 && !measured) measured = fr.fuel;
    // Estimated must always mean "exactly the prior" — never a blend.
    if (fr.fuel.perLapEstimated && fr.fuel.perLapAvgLiters !== 9.99) mixed++;
    if (!fr.fuel.perLapEstimated && fr.fuel.perLapAvgLiters === 9.99) mixed++;
  }
  p.stop();
  check('first fuel frame already has the history burn', firstFuel && firstFuel.perLapAvgLiters === 9.99,
    firstFuel && 'perLap=' + firstFuel.perLapAvgLiters);
  check('…marked as an estimate, with laps left from it', firstFuel && firstFuel.perLapEstimated === true && firstFuel.lapsRemaining > 0);
  check('the measured average takes over (~1.4 L BMW M2)', measured && measured.perLapAvgLiters > 1.2 && measured.perLapAvgLiters < 1.7 && !measured.perLapEstimated,
    measured && 'perLap=' + measured.perLapAvgLiters);
  check('the estimate flag is exactly "the prior is in use" — never a blend', mixed === 0, mixed);
}

console.log('\n2) Timed races count the strip\'s laps, not clock / best lap');
{
  const { predictLapsToFlag } = dist('telemetry/lapsToFlag.js');
  // 50 min left, best lap 100 s, rolling race pace 104 s: the old division
  // says 30 laps, the strip 29 (3000 / 104 = 28.8, rounded up).
  const pred = predictLapsToFlag({ totalLaps: 0, timeRemainingSec: 3000, leaderLapsCompleted: 10, leaderPaceSec: 100, paceSec: 104 });
  const c = new FuelCalculator();
  c.seedPerLap(3);
  const old = c.update(upd({ totalRaceLaps: 0, timeRemainingSec: 3000, avgLapTimeSec: 100 }));
  const c2 = new FuelCalculator();
  c2.seedPerLap(3);
  const fixed = c2.update(upd({ totalRaceLaps: 0, timeRemainingSec: 3000, avgLapTimeSec: 100, lapsToFlag: pred.laps }));
  check('without a prediction: the old clock / best-lap division (30)', old.lapsToFinish === 30, 'lapsToFinish=' + old.lapsToFinish);
  check('with the strip prediction: its laps (29)', pred.laps === 29 && fixed.lapsToFinish === 29, 'pred=' + pred.laps + ' lapsToFinish=' + fixed.lapsToFinish);
  check('…and fuel to finish follows it', fixed.fuelToFinishLiters === 87, 'toFinish=' + fixed.fuelToFinishLiters);
  const lapRace = new FuelCalculator();
  lapRace.seedPerLap(3);
  const lr = lapRace.update(upd({ totalRaceLaps: 20, lapsCompleted: 4, lapsToFlag: 99 }));
  check('ignored in a lap-limited race', lr.lapsToFinish === 16, 'lapsToFinish=' + lr.lapsToFinish);
  const unk = new FuelCalculator();
  unk.seedPerLap(3);
  const u = unk.update(upd({ totalRaceLaps: 0, timeRemainingSec: 3000, avgLapTimeSec: 100, lapsToFlag: -1 }));
  check('an unknown prediction falls back to the division', u.lapsToFinish === 30, 'lapsToFinish=' + u.lapsToFinish);
  const prac = new FuelCalculator();
  prac.seedPerLap(3);
  check('practice still projects nothing',
    prac.update(upd({ totalRaceLaps: 0, timeRemainingSec: 3000, lapsToFlag: 29, isRace: false })).lapsToFinish === -1);
}

console.log('\n4) Caution laps stay out of the burn average');
{
  const c = new FuelCalculator();
  c.update(upd({ currentFuelLiters: 80, lapsCompleted: 0 }));
  let r = laps(c, 3, 3.0, 80, 0);
  check('three green laps: 3.0 L/lap', Math.abs(r.s.perLapAvgLiters - 3.0) < 0.02, 'perLap=' + r.s.perLapAvgLiters);
  // Two laps behind the pace car at 1.2 L.
  r = laps(c, 2, 1.2, r.fuel, 3, { caution: true });
  check('caution laps do not drag it down', Math.abs(r.s.perLapAvgLiters - 3.0) < 0.02, 'perLap=' + r.s.perLapAvgLiters);
  // A lap where caution clears half way round (restart lap) is still dirty.
  let fuel = r.fuel, s;
  for (let i = 0; i < 20; i++) {
    s = c.update(upd({ currentFuelLiters: fuel, lapsCompleted: 5, lapFraction: i / 20, caution: i < 10 }));
    fuel -= (i < 10 ? 1.2 : 3.0) / 20;
  }
  s = c.update(upd({ currentFuelLiters: fuel, lapsCompleted: 6, lapFraction: 0 }));
  check('the restart lap (caution for part of it) is excluded too', Math.abs(s.perLapAvgLiters - 3.0) < 0.02, 'perLap=' + s.perLapAvgLiters);
  r = laps(c, 1, 3.3, fuel, 6);
  check('the next green lap counts again', r.s.perLapAvgLiters > 3.05, 'perLap=' + r.s.perLapAvgLiters);
  // Control: the same laps without the flag WOULD have dragged it.
  const ctl = new FuelCalculator();
  ctl.update(upd({ currentFuelLiters: 80, lapsCompleted: 0 }));
  const g = laps(ctl, 3, 3.0, 80, 0);
  const d = laps(ctl, 2, 1.2, g.fuel, 3);
  check('(control: unflagged, the slow laps do drag it)', d.s.perLapAvgLiters < 2.5, 'perLap=' + d.s.perLapAvgLiters);
}

console.log('\n5) Pit panel "add to finish": shortfall + one lap, capped at free tank space');
{
  // 20 laps to go at 3 L = 60 L needed, 40 L in a 100 L tank: short 20 L.
  const c = new FuelCalculator();
  c.seedPerLap(3);
  const s = c.update(upd({ currentFuelLiters: 40 }));
  check('bare shortfall unchanged (refuelToFinish 20)', s.refuelToFinishLiters === 20, 'refuel=' + s.refuelToFinishLiters);
  check('add-to-finish carries one lap of burn (23)', s.addToFinishLiters === 23, 'add=' + s.addToFinishLiters);
  // 40 laps to go: 120 L needed, only 60 L of room.
  const c2 = new FuelCalculator();
  c2.seedPerLap(3);
  const s2 = c2.update(upd({ currentFuelLiters: 40, totalRaceLaps: 40 }));
  check('capped at the tank\'s free space (60)', s2.addToFinishLiters === 60, 'add=' + s2.addToFinishLiters);
  // Enough to finish but less than a lap in hand: tops up to a lap of margin.
  const c3 = new FuelCalculator();
  c3.seedPerLap(3);
  const s3 = c3.update(upd({ currentFuelLiters: 61 }));
  check('no shortfall, under a lap spare → tops up to +1 lap (2)', s3.refuelToFinishLiters === 0 && s3.addToFinishLiters === 2,
    'refuel=' + s3.refuelToFinishLiters + ' add=' + s3.addToFinishLiters);
  const c4 = new FuelCalculator();
  c4.seedPerLap(3);
  check('plenty in hand → 0', c4.update(upd({ currentFuelLiters: 90 })).addToFinishLiters === 0);
  const c5 = new FuelCalculator();
  c5.seedPerLap(3);
  check('outside a race: absent', c5.update(upd({ isRace: false })).addToFinishLiters === undefined);

  // The plan books it (rounded up) — and it is what the panel's SET sends.
  const C = dist('server/irPitControl.js');
  const B = dist('telemetry/iracing/irsdkBroadcast.js');
  const svc = {
    items: [{ id: 'fuel', label: 'FUEL', state: 'off' }],
    fuelAddL: -1, autoFuel: false, pressuresKpa: [-1, -1, -1, -1], status: 'none',
    active: false, elapsedSec: -1, lastStopSec: -1,
  };
  const plan = C.planPitIntent({ kind: 'fuelToFinish' }, { service: svc, addToFinishL: 22.3 });
  check('plan: SET books add-to-finish, rounded up (23)', plan.length === 1 && plan[0].cmd === B.IR_PIT.Fuel && plan[0].param === 23,
    JSON.stringify(plan));
  let threw = false;
  try { C.planPitIntent({ kind: 'fuelToFinish' }, { service: svc }); } catch { threw = true; }
  check('plan: unknown → refused', threw);
  const sent = [];
  C.setIrPitBroadcaster(new B.IrsdkBroadcaster({ transport: { register: () => 1, send: (h, m, w, l) => (sent.push(l), true) } }));
  C.setIracingPitCommands(true);
  C.stampIrPit({ source: 'iracing', connected: true, player: { pitService: { ...svc } }, fuel: { ...s } });
  const r = C.runPitIntent({ kind: 'fuelToFinish' }, 1000);
  check('run: the frame\'s add-to-finish reaches the sim (23 L, not 20)', r.ok && sent[0] === 23, JSON.stringify(r) + ' ' + sent);
  C.setIracingPitCommands(false);
  C.setIrPitBroadcaster(null);
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
