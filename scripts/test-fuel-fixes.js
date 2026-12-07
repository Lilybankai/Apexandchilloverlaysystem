/**
 * scripts/test-fuel-fixes.js — regression checks for the Fuel widget fixes
 * (plain node, run with `npm run test:fuelfixes` after a build).
 *
 *   1. A seeded prior (iRacing's fueldata.ini history) drives per-lap, laps
 *      left, to-finish and the pit alarm before the first lap, is flagged as an
 *      estimate, and is REPLACED (not averaged) by the first clean lap.
 *   2. A timed race converts the clock into laps with the session strip's
 *      prediction (rolling own pace), not the best lap.
 *   4. iRacing caution laps stay out of the burn average, like pit laps.
 *   5. The Pit panel's SET books the shortfall + one lap, capped at free tank.
 *   6. The Fuel widget says "Pit by L35" (the last lap the tank reaches).
 *   7. The Fuel widget shows the fuel to add, in races, when there is any.
 *   8. LMU: a real 0 % virtual energy keeps the energy row (provider-level).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const vm = require('vm');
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

/* ------------------------------------------------------------------------ */
/*  The widgets, headless: a vm sandbox over a minimal fake DOM              */
/* ------------------------------------------------------------------------ */

class El {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.style = {};
    this.hidden = false;
    this._text = '';
    this._html = null;
    this.className = '';
    const self = this;
    this.classList = {
      contains: (c) => self.className.split(/\s+/).includes(c),
      add: (c) => { if (!self.classList.contains(c)) self.className = (self.className + ' ' + c).trim(); },
      remove: (c) => { self.className = self.className.split(/\s+/).filter((x) => x !== c).join(' '); },
      toggle: (c, on) => ((on === undefined ? !self.classList.contains(c) : on) ? self.classList.add(c) : self.classList.remove(c)),
    };
  }
  appendChild(c) { this.children.push(c); c.parentNode = this; this._html = null; return c; }
  insertBefore(c, ref) {
    const i = this.children.indexOf(ref);
    if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
    c.parentNode = this; return c;
  }
  removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; }
  get firstChild() { return this.children[0] || null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener() {}
  set textContent(t) { this._text = String(t); this._html = null; this.children = []; }
  get textContent() {
    if (this._html !== null) return this._html.replace(/<[^>]*>/g, '');
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set innerHTML(h) { this._html = String(h); this._text = ''; this.children = []; }
  get innerHTML() { return this._html !== null ? this._html : this._text; }
  /** Only `[data-role="x"]` and `[data-stat="x"]` lookups are needed. */
  querySelector(sel) {
    const m = /^\[([\w-]+)="([^"]+)"\]$/.exec(sel);
    if (!m) return null;
    const walk = (n) => {
      for (const c of n.children) {
        if (c.attrs[m[1]] === m[2]) return c;
        const r = walk(c);
        if (r) return r;
      }
      return null;
    };
    return walk(this);
  }
  /** Find a descendant by className token, depth first. */
  find(cls, pred) {
    const out = [];
    const walk = (n) => n.children.forEach((c) => { if (c.classList.contains(cls) && (!pred || pred(c))) out.push(c); walk(c); });
    walk(this);
    return out;
  }
}

/** Load a widget file in a sandbox; returns { init, update, root, ctx }. */
function loadWidget(file, name) {
  let reg = null;
  const fmt = {
    UNKNOWN: -1,
    has: (v) => typeof v === 'number' && v > -1,
    liters: (l) => (typeof l === 'number' && l > -1 ? l.toFixed(1) : '—'),
  };
  const window = {
    location: { search: '' },
    ApexOverlay: {
      registerWidget: (n, w) => { if (n === name) reg = w; },
      sessionStrip: () => () => {},
      alarmBar: () => () => {},
      playerLapsCompleted: () => 0,
    },
  };
  const sandbox = {
    window, console, setTimeout, clearTimeout, URLSearchParams,
    document: { createElement: (t) => new El(t), body: new El('body') },
    fetch: () => Promise.resolve({ json: () => Promise.resolve({ ok: true }) }),
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'widgets', file), 'utf8'), sandbox, { filename: file });
  const root = new El('div');
  for (const role of ['tank', 'mount', 'meta']) {
    const e = new El('div');
    e.setAttribute('data-role', role);
    root.appendChild(e);
  }
  const ctx = { fmt };
  reg.init(root, ctx);
  return { update: (frame) => reg.update(frame, ctx), root };
}

const fuelFrame = (fuel, sessionType) => ({
  session: { type: sessionType || 'race', totalLaps: 20, currentLap: 8 },
  standings: [],
  fuel: {
    levelLiters: 40, capacityLiters: 100, perLapAvgLiters: 3, lapsRemaining: 13.3,
    lapsToFinish: 20, fuelToFinishLiters: 60, fuelDeltaLiters: -20, refuelToFinishLiters: 20,
    pitWindowOpenLap: 21, ...fuel,
  },
});

console.log('\n1/6/7) Fuel widget: est tag, "Pit by", fuel to add');
{
  const w = loadWidget('fuel.js', 'fuel');
  const margin = w.root.find('fuel__margin')[0];
  const [refuelEl, pitEl] = margin.children;
  const statVal = (key) => w.root.find('fuel__stat', (c) => c.attrs['data-stat'] === key)[0].children[1];
  const cube = (res) => w.root.find('fuel__cube', (c) => c.attrs['data-res'] === 'fuel')[res === 'laps' ? 1 : 0].children[1];

  w.update(fuelFrame({}));
  check('race, short: "Add 20.0 L to finish"', refuelEl.textContent === 'Add 20.0 L to finish', refuelEl.textContent);
  check('"Pit by L21" (not "Pit window")', pitEl.textContent === 'Pit by L21', pitEl.textContent);
  check('measured burn: no est tag', statVal('perLap').innerHTML === '3.0<small> L</small>', statVal('perLap').innerHTML);
  check('measured burn: laps cube plain', cube('laps').innerHTML === '13.3', cube('laps').innerHTML);

  w.update(fuelFrame({ perLapEstimated: true }));
  check('estimated burn: "L · est" on per lap', statVal('perLap').innerHTML === '3.0<small> L · est</small>', statVal('perLap').innerHTML);
  check('estimated burn: "~" on the laps cube', cube('laps').innerHTML === '~13.3', cube('laps').innerHTML);

  w.update(fuelFrame({ refuelToFinishLiters: 0, fuelDeltaLiters: 5 }));
  check('nothing to add: blank', refuelEl.textContent === '', refuelEl.textContent);
  w.update(fuelFrame({ refuelToFinishLiters: -1 }));
  check('unknown: blank', refuelEl.textContent === '', refuelEl.textContent);
  w.update(fuelFrame({ refuelToFinishLiters: 20 }, 'practice'));
  check('practice: blank even with a number', refuelEl.textContent === '', refuelEl.textContent);
  w.update(fuelFrame({ pitWindowOpenLap: undefined }));
  check('no burn yet: no "Pit by"', pitEl.textContent === '', pitEl.textContent);
}

console.log('\n5) iRacing Pit panel: ADD TO FINISH row');
{
  const w = loadWidget('irpit.js', 'irpit');
  const row = w.root.find('mfd__row').find((r) => r.children[0].textContent === 'ADD TO FINISH');
  check('row labelled "ADD TO FINISH"', !!row);
  check('no "FUEL TO FINISH" label left', !w.root.find('mfd__label').some((l) => l.textContent === 'FUEL TO FINISH'));
  const svc = {
    items: [{ id: 'fuel', label: 'FUEL', state: 'off' }], fuelAddL: -1, autoFuel: false,
    pressuresKpa: [-1, -1, -1, -1], status: 'none', active: false, elapsedSec: -1, lastStopSec: -1,
  };
  const fr = (fuel) => ({ source: 'iracing', connected: true, session: { type: 'race' }, standings: [],
    player: { pitService: svc }, fuel: { perLapAvgLiters: 3, refuelToFinishLiters: 20, ...fuel } });
  w.update(fr({ addToFinishLiters: 22.3 }));
  check('shows add-to-finish rounded up, with the +1 lap hint', row && row.children[1].textContent === '23 L · +1 LAP', row && row.children[1].textContent);
  w.update(fr({ addToFinishLiters: undefined }));
  check('unknown → em dash', row && row.children[1].textContent === '—', row && row.children[1].textContent);
  const burn = w.root.find('mfd__row').find((r) => r.children[0].textContent === 'FUEL / LAP');
  w.update(fr({ perLapEstimated: true, perLapAvgLiters: 2.5, historyPerLapLiters: 2.5 }));
  check('burn row keeps HISTORY while the prior is in use', burn && burn.children[1].textContent === '2.50 L · HISTORY', burn && burn.children[1].textContent);
  w.update(fr({ perLapAvgLiters: 2.81, historyPerLapLiters: 2.5 }));
  check('…and drops it once measured', burn && burn.children[1].textContent === '2.81 L', burn && burn.children[1].textContent);
}

console.log('\n2b/8) LMU provider: strip laps reach the fuel block; a real 0 % VE keeps the energy row');
{
  const { LmuRestProvider } = dist('telemetry/lmuRestProvider.js');
  // Constructed, never started: buildFuel touches no timer, socket or mapping.
  const p = new LmuRestProvider({ verbose: false });
  const car = (o) => ({
    slotID: 3, position: 2, driverName: 'X', carClass: 'Hypercar', bestLapTime: 100, lastLapTime: 104,
    lapsCompleted: 10, lapDistance: 0, fuelFraction: 0.5, veFraction: 0.4, pitting: false, inGarageStall: false, ...o,
  });
  const session = (o) => ({ type: 'race', track: 'Spa', totalLaps: 0, timeRemainingSec: 3000, lapsRemaining: 29, ...o });
  const run = (c, s) => p.buildFuel(c, s, null, [c], 7000, c);

  let f = run(car({}), session({}));
  check('timed race: fuel laps-to-finish is the strip\'s 29, not 3000 s / 100 s best', f.lapsToFinish === 29, 'lapsToFinish=' + f.lapsToFinish);
  check('energy row present at 40 %', f.virtualEnergyPct === 40, f.virtualEnergyPct);
  f = run(car({ veFraction: 0 }), session({}));
  check('the same car at exactly 0 %: row kept, reads 0', f.virtualEnergyPct === 0, String(f.virtualEnergyPct));

  // A car that never had a budget (LMP2 reads a flat 0 all race).
  f = run(car({ slotID: 9, veFraction: 0, carClass: 'LMP2' }), session({}));
  check('a car with no budget (flat 0 from the start): no energy row', f.virtualEnergyPct === undefined, String(f.virtualEnergyPct));

  // A new session forgets which cars had one.
  f = run(car({ veFraction: 0 }), session({ track: 'Monza' }));
  check('new session: a first reading of 0 is "no budget" again', f.virtualEnergyPct === undefined, String(f.virtualEnergyPct));
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
