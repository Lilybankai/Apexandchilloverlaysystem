#!/usr/bin/env node
/**
 * scripts/test-speedo-classic.js — the Classic analogue rev counter.
 * -----------------------------------------------------------------------------
 * speedo-classic.js is a canvas design on the shared kit (speedo-gt3.js), with
 * the two things no other design has: a rev scale PRINTED for the car (so the
 * plate is re-baked when the car's maximum changes) and a damped needle drawn
 * on animation frames. This pins both, plus the contract every design keeps —
 * it registers, it is wired into the dropdown and the allow-list, and it draws
 * dashes rather than throwing when the feed has nothing.
 *
 * The stub canvas records every fillText WITH the fill colour it was painted
 * in, and every rotate(): the numerals' colours are how the red band is seen
 * from here, and the rotation is the needle.
 *
 * Run: node scripts/test-speedo-classic.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}
const near = (a, b, eps) => Math.abs(a - b) <= (eps || 1e-9);

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

/* ------------------------------- the stub ------------------------------- */

/** Every string painted since the last reset, with the colour it was painted in. */
const TEXTS = [];
/** Every rotate() since the last reset — the needle is the only thing rotated. */
const ROTS = [];

function ctx2d() {
  const grad = { addColorStop() {} };
  const noop = () => {};
  const c = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left',
    textBaseline: 'alphabetic', globalAlpha: 1, globalCompositeOperation: 'source-over',
    shadowColor: '', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, lineCap: 'butt',
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arcTo: noop, arc: noop,
    rect: noop, quadraticCurveTo: noop, bezierCurveTo: noop, fill: noop, stroke: noop,
    clip: noop, save: noop, restore: noop, translate: noop, scale: noop, setTransform: noop,
    clearRect: noop, fillRect: noop, strokeRect: noop, drawImage: noop,
    rotate: (a) => ROTS.push(a),
    fillText(t) {
      TEXTS.push({ t: String(t), fill: c.fillStyle });
    },
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => '#000',
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: noop,
  };
  return c;
}

function makeCanvas() {
  const c = {
    width: 0, height: 0, style: {}, className: '',
    getContext: () => ctx2d(),
    get offsetWidth() {
      return parseFloat(c.style.width) || 0;
    },
    getBoundingClientRect: () => ({ width: c.offsetWidth, height: parseFloat(c.style.height) || 0 }),
  };
  return c;
}

const stage = {
  clientWidth: 600,
  clientHeight: 600,
  getBoundingClientRect: () => ({ width: 600, height: 600 }),
};
const mount = { innerHTML: '', last: null, appendChild(c) { mount.last = c; } };
const rootEl = {
  querySelector: (sel) =>
    sel === '[data-role="stage"]' ? stage : sel === '[data-role="cluster"]' ? mount : null,
};

/* A controllable clock + animation frame, switched on for the damping test. */
let NOW = 0;
let RAF = [];
const win = {
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  ApexOverlay: { registerWidget() {}, playerLapsCompleted: () => 24 },
};
win.window = win;
const sandbox = {
  window: win,
  document: { createElement: () => makeCanvas() },
  Math,
  getComputedStyle: () => ({ getPropertyValue: () => '1' }),
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
  console,
};
vm.createContext(sandbox);

function load(file) {
  vm.runInContext(read('overlay', 'js', ...file.split('/')), sandbox, { filename: file });
}
load('raster.js');
load('widgets/tyres.js');
load('widgets/speedo-gt3.js');
load('widgets/speedo-classic.js');
// The real speedo.js, for BAND_RED / BAND_SHIFT / revFraction: the dial's red
// band is defined as the family's own red stage, so it is tested against it.
// It registers through the stubbed ApexOverlay and builds nothing on load.
let speedoLoaded = true;
try {
  load('widgets/speedo.js');
} catch (e) {
  speedoLoaded = false;
  console.log('  (speedo.js did not load in the stub: ' + e.message + ')');
}

const C = win.ApexSpeedoClassic;
const design = win.ApexSpeedoDesigns && win.ApexSpeedoDesigns.classic;
const S = win.ApexSpeedo || {};

/* ------------------------------ fmt + frames ----------------------------- */

const UNKNOWN = -1;
let SPEED_UNIT = 'kph';
let TEMP_UNIT = 'c';
const has = (v) => typeof v === 'number' && isFinite(v) && v !== UNKNOWN;
const fmt = {
  has,
  lapTime: (s) => String(s),
  gearLabel: (g) => (g === 0 ? 'N' : g === -1 ? 'R' : typeof g === 'number' ? String(g) : '—'),
  speedValue: (k) => (SPEED_UNIT === 'mph' ? k / 1.609344 : k),
  speedUnitLabel: () => SPEED_UNIT,
  tempValue: (c) => (has(c) ? (TEMP_UNIT === 'f' ? c * 1.8 + 32 : c) : null),
  tempUnitLabel: () => (TEMP_UNIT === 'f' ? '°F' : '°C'),
};
const wctx = { fmt, crit() {} };

function frame(over, tyres) {
  return {
    connected: true,
    player: Object.assign(
      {
        gear: 4, rpm: 4500, maxRpm: 8000, speedKph: 187,
        tyres: tyres || {
          frontLeft: { tempC: 84, optimalTempC: 85 },
          frontRight: { tempC: 96, optimalTempC: 85 },
          rearLeft: { tempC: 71, optimalTempC: 85 },
          rearRight: { tempC: 104, optimalTempC: 85 },
        },
      },
      over || {},
    ),
    fuel: { levelLiters: 38.5, capacityLiters: 120, lapsRemaining: 11.3 },
  };
}

function paint(f) {
  TEXTS.length = 0;
  ROTS.length = 0;
  C.reset();
  design.init(rootEl, wctx);
  design.update(f, wctx);
}
const texts = () => TEXTS.map((x) => x.t);
/** The texts of the LAST live pass only (init repaints the previous frame). */
const lastLive = () => {
  const t = texts();
  return t.slice(t.lastIndexOf('km/h') + 1);
};
const colourOf = (t) => (TEXTS.filter((x) => x.t === t).pop() || {}).fill;

/* ------------------------------ registration ----------------------------- */

console.log('\nregistration');
check('registers as design "classic" with init + update + stop',
  !!design && typeof design.init === 'function' && typeof design.update === 'function' && typeof design.stop === 'function');
check('exports its pure helpers', !!C && typeof C.dialScale === 'function' && typeof C.needleAngle === 'function');
check('the design box is square', C && C.DESIGN.w === C.DESIGN.h, C && C.DESIGN.w + 'x' + C.DESIGN.h);
check('the real speedo.js supplied the rev bands', speedoLoaded && typeof S.BAND_RED === 'number');
check('tyres.js exports its operating-window verdict', !!win.ApexTyres && typeof win.ApexTyres.tempLamp === 'function');

/* ------------------------------- the scale ------------------------------- */

console.log('\nthe dial is printed for the car');
{
  const gt3 = C.dialScale(8000);
  check('GT3 at 8000: a 0–9 dial in thousands', gt3.top === 9000 && gt3.major === 1000, JSON.stringify(gt3));
  check('GT3 at 8000: red band from the family\'s red stage (93% → 7400)', gt3.redFrom === Math.floor((8000 * S.BAND_RED) / 100) * 100 && gt3.redFrom === 7400, gt3.redFrom);
  const hy = C.dialScale(9500);
  check('Hypercar at 9500: the scale runs on to 10', hy.top === 10000, hy.top);
  check('Hypercar at 9500: the redline MOVES with the car (8800)', hy.redFrom === 8800 && hy.redFrom !== gt3.redFrom, hy.redFrom);
  const near8600 = C.dialScale(8600);
  check('the top is always at least 400 rpm clear of the maximum', near8600.top - 8600 >= 400 && gt3.top - 8000 >= 400, near8600.top);
  const scream = C.dialScale(12400);
  check('a 12,400 rpm engine numbers every 2000 to 14', scream.major === 2000 && scream.top === 14000, JSON.stringify(scream));
  const none = C.dialScale(null);
  check('no published maximum: a plain 0–9 dial and NO red band', none.top === 9000 && none.redFrom === null);
  check('an implausible maximum is no maximum', C.dialScale(UNKNOWN).redFrom === null && C.dialScale(0).redFrom === null);
}

console.log('\nthe needle maps rpm to angle');
{
  const top = 9000;
  check('0 rpm sits at the start of the sweep (−135°)', near(C.needleAngle(0, top), (-135 * Math.PI) / 180));
  check('half the scale points straight up', near(C.needleAngle(4500, top), 0));
  check('the top of the scale is the end of the sweep (+135°)', near(C.needleAngle(9000, top), (135 * Math.PI) / 180));
  check('past the top it rests on the stop, not beyond', near(C.needleAngle(12000, top), C.needleAngle(9000, top)));
  check('no reading rests at zero', near(C.needleAngle(null, top), C.START) && near(C.needleAngle(-5, top), C.START));
  check('linear in between', near(C.needleAngle(3000, top) - C.needleAngle(1500, top), C.needleAngle(1500, top) - C.START));
}

/* ------------------------------- drawing --------------------------------- */

console.log('\nit draws, and survives an empty feed');
{
  let err = null;
  try {
    design.init(rootEl, wctx);
    design.update(frame(), wctx);
    design.update({}, wctx);
    design.update({ player: { rpm: null, maxRpm: null, tyres: { frontLeft: {} } } }, wctx);
    design.update(null, wctx);
  } catch (e) {
    err = e;
  }
  check('full, empty, half-empty and null frames draw without throwing', !err, err && err.message);

  paint(frame());
  const dashes = texts().filter((t) => t.indexOf('—') >= 0);
  check('a full frame paints no dash', dashes.length === 0, dashes.join(' | ') || 'none');
  check('the gear is printed', texts().includes('4'));
  check('the speed is printed', texts().includes('187'));

  paint({ connected: true, player: { maxRpm: null, rpm: null } });
  const n = texts().filter((t) => t === '—').length;
  check('an empty frame falls to dashes (gear, speed, four tyres)', n >= 6, n + ' dashes');
  check('…and the needle rests at zero', ROTS.length > 0 && near(ROTS[ROTS.length - 1], C.START, 1e-3), ROTS[ROTS.length - 1]);
}

console.log('\nthe printed scale follows maxRpm (re-baked per car)');
{
  paint(frame({ maxRpm: 8000 }));
  check('8000: "8" printed red', /ff3b2e/i.test(colourOf('8') || ''), colourOf('8'));
  check('8000: "7" printed white', !/ff3b2e/i.test(colourOf('7') || ''), colourOf('7'));
  check('8000: the scale ends at 9', texts().includes('9') && !texts().includes('10'));
  // Same design instance, a different car: the plate must be re-printed.
  TEXTS.length = 0;
  design.update(frame({ maxRpm: 9500, rpm: 6000 }), wctx);
  check('9500: re-baked to a 0–10 dial on the next frame', texts().includes('10'), texts().filter((t) => /^\d+$/.test(t)).join(','));
  check('9500: "8" is no longer red', !/ff3b2e/i.test(colourOf('8') || ''), colourOf('8'));
  check('9500: "9" and "10" are', /ff3b2e/i.test(colourOf('9') || '') && /ff3b2e/i.test(colourOf('10') || ''));
  TEXTS.length = 0;
  design.update(frame({ maxRpm: 9500, rpm: 6100 }), wctx);
  check('an unchanged car does not re-print the scale', !texts().includes('10'), texts().join(','));
}

console.log('\nneedle position (no clock: snaps)');
{
  paint(frame({ rpm: 4500, maxRpm: 8000 }));
  const a = ROTS[ROTS.length - 1];
  check('4500 on a 0–9 dial points straight up', near(a, 0, 1e-3), a);
  paint(frame({ rpm: 9000, maxRpm: 8000 }));
  check('9000 on a 0–9 dial is the end stop', near(ROTS[ROTS.length - 1], (135 * Math.PI) / 180, 1e-3));
}

console.log('\nunits');
{
  SPEED_UNIT = 'kph';
  paint(frame());
  check('kph prints as "km/h"', texts().includes('km/h'));
  SPEED_UNIT = 'mph';
  paint(frame({ speedKph: 160.9344 }));
  check('mph prints as "mph"', texts().includes('mph') && !texts().includes('km/h'));
  check('…with the speed converted', texts().includes('100'), texts().join(','));
  SPEED_UNIT = 'kph';
  TEMP_UNIT = 'f';
  paint(frame());
  check('°F: tyre temps printed in the driver\'s unit (104 °C → 219°)', texts().includes('219°'), texts().filter((t) => /°$/.test(t)).join(','));
  check('°F: the verdict is still judged in Celsius (219° is the burning colour)', colourOf('219°') === '#ff5470', colourOf('219°'));
  TEMP_UNIT = 'c';
}

console.log('\ntyre colours are the Tyre temps widget\'s verdict');
{
  paint(frame());
  check('84 against 85: in the window = plain text (as tyres.js)', colourOf('84°') === '#f3f0e8', colourOf('84°'));
  check('96 against 85: hot = warn', colourOf('96°') === '#ffb020', colourOf('96°'));
  check('71 against 85: 14 under is in the window now (green reaches 18 under)', colourOf('71°') === '#f3f0e8', colourOf('71°'));
  paint(frame({}, {
    frontLeft: { tempC: 84, optimalTempC: 85 }, frontRight: { tempC: 96, optimalTempC: 85 },
    rearLeft: { tempC: 62, optimalTempC: 85 }, rearRight: { tempC: 104, optimalTempC: 85 },
  }));
  check('62 against 85: cold = cyan', colourOf('62°') === '#22d3ee', colourOf('62°'));
  paint(frame());
  check('104 against 85: burning = loss', colourOf('104°') === '#ff5470', colourOf('104°'));
  paint(frame({}, { frontLeft: { tempC: 104 }, frontRight: { tempC: 96 }, rearLeft: { tempC: 71 }, rearRight: { tempC: 84 } }));
  check('no published optimum: no verdict, plain numbers', ['104°', '96°', '71°', '84°'].every((t) => colourOf(t) === '#f3f0e8'));
  const stale = frame();
  stale.player.tyres.readingAgeSec = 40;
  paint(stale);
  check('an iRacing pit reading (not live) prints dimmed, unjudged', colourOf('104°') === '#8b9096', colourOf('104°'));
  const map = ['freezing', 'cold', 'ok', 'hot', 'burning', 'unknown'].map((l) => C.tyreColours(l)[0]);
  check('pill colours: tyres.css lamp colours, hollow when unknown', map.join(',') === '#2f6fd0,#22d3ee,#35d07f,#ffb020,#ff5470,', map.join(','));
}

console.log('\nthe shift lamp');
{
  const red = S.BAND_RED, shift = S.BAND_SHIFT;
  check('dark well below the red band', C.lampLevel(0.8, null).level === 0);
  check('fading in just before it', C.lampLevel(red - 0.02, null).level > 0 && C.lampLevel(red - 0.02, null).level < 1);
  check('fully lit inside the red band', C.lampLevel(red + 0.01, null).level === 1 && !C.lampLevel(red + 0.01, null).flashing);
  const on = C.lampLevel(shift, 0);
  const off = C.lampLevel(shift, 115);
  check('flashing at the shift point (on, then off a flash later)', on.flashing && on.level === 1 && off.level === 0);
  check('no clock: holds lit instead of flashing', C.lampLevel(shift, null).level === 1);
}

console.log('\ndamping (with a clock and animation frames)');
{
  // Switch the animation path on: a fresh kit instance picks up rAF at creation.
  win.requestAnimationFrame = (fn) => {
    RAF.push(fn);
    return RAF.length;
  };
  win.cancelAnimationFrame = () => {};
  win.performance = { now: () => NOW };
  load('widgets/speedo-classic.js');
  const d = win.ApexSpeedoDesigns.classic;
  const pump = (ms) => {
    NOW += ms;
    const q = RAF;
    RAF = [];
    q.forEach((fn) => fn());
  };
  const angle = () => ROTS[ROTS.length - 1];
  const upright = 0; // 4500 on the 0-9 dial
  NOW = 1000;
  win.ApexSpeedoClassic.reset();
  d.init(rootEl, wctx);
  d.update(frame({ rpm: 0 }), wctx);
  check('first frame snaps', near(angle(), C.START, 1e-3), angle());
  NOW += 16;
  d.update(frame({ rpm: 4500 }), wctx);
  const a1 = angle();
  check('a step is eased, not jumped: part-way after one frame', a1 > C.START + 0.05 && a1 < upright - 0.05, a1.toFixed(3));
  check('…and the kit asked for another frame to keep settling', RAF.length === 1);
  for (let i = 0; i < 4; i++) pump(16);
  const a5 = angle();
  check('after ~80 ms it is most of the way (no sluggish lag)', a5 > C.START + 0.8 * (upright - C.START), a5.toFixed(3));
  for (let i = 0; i < 30 && RAF.length; i++) pump(16);
  check('it settles exactly on the reading', near(angle(), upright, 2e-3), angle().toFixed(4));
  check('…and stops asking for frames once settled (a parked car costs nothing)', RAF.length === 0);
  // Jitter: a reading wobbling ±30 rpm at 60 Hz must not shake the needle.
  const seen = [];
  for (let i = 0; i < 20; i++) {
    // One display frame: the feed delivers, then any queued settle frame runs.
    NOW += 16;
    d.update(frame({ rpm: 4500 + (i % 2 ? 30 : -30) }), wctx);
    pump(0);
    if (i >= 4) seen.push(angle());
  }
  const swing = Math.max(...seen) - Math.min(...seen);
  const raw = C.needleAngle(4530, 9000) - C.needleAngle(4470, 9000);
  check('60 Hz ±30 rpm jitter is smoothed (needle swing < half the raw swing)', swing < raw / 2, swing.toFixed(4) + ' vs raw ' + raw.toFixed(4));
  d.stop();
  delete win.requestAnimationFrame;
  delete win.performance;
}

/* ------------------------- fuel and energy gauges ------------------------- */

console.log('\nfuel and energy gauges');
{
  const kit = win.ApexDashKit;
  const HY = { levelLiters: 61.4, capacityLiters: 95, lapsRemaining: 9.64, virtualEnergyPct: 47.2, virtualEnergyLapsRemaining: 7.41 };
  const GT = { levelLiters: 38.5, capacityLiters: 120, lapsRemaining: 11.3 };
  const pullOf = (fuel) => kit.pull(Object.assign(frame(), { fuel }), wctx);
  const hv = pullOf(HY);
  const gv = pullOf(GT);
  check('the kit publishes the tank size and the energy range', hv.fuelCap === 95 && near(hv.veLaps, 7.41), hv.fuelCap + ' / ' + hv.veLaps);
  check('an unpublished tank size is null, not a guess', pullOf(Object.assign({}, GT, { capacityLiters: -1 })).fuelCap === null);
  check('a negative energy range (unknown) is null', pullOf(Object.assign({}, HY, { virtualEnergyLapsRemaining: -1 })).veLaps === null);

  check('a Hypercar gets both gauges, fuel then energy', C.gaugesFor(hv).map((g) => g.k).join() === 'fuel,ve');
  check('a car with no energy budget gets the fuel gauge only (no empty "out of energy" one)', C.gaugesFor(gv).map((g) => g.k).join() === 'fuel');
  check('…and its plate is baked apart from a Hypercar one at the same scale',
    C.bakeKey(Object.assign({}, hv, { maxRpm: 8000 })) !== C.bakeKey(Object.assign({}, gv, { maxRpm: 8000 })));

  const f = C.gaugeReading('fuel', hv);
  check('fuel level is litres over the tank: 61.4 / 95', near(f.frac, 61.4 / 95), f.frac);
  check('fuel prints the laps it is good for, one decimal', f.text === '9.6' && f.low === false, f.text);
  const e = C.gaugeReading('ve', hv);
  check('energy level is its own percent', near(e.frac, 0.472) && e.text === '7.4', e.frac + ' ' + e.text);
  const nocap = C.gaugeReading('fuel', Object.assign({}, gv, { fuelCap: null }));
  check('no tank size: no bar, the laps still print', nocap.frac === null && nocap.text === '11.3');
  check('an over-full reading clamps to F', C.gaugeReading('fuel', Object.assign({}, gv, { fuelL: 130 })).frac === 1);
  check('an estimated burn is hedged with ~', C.gaugeReading('fuel', Object.assign({}, gv, { fuelEst: true })).text === '~11.3');
  const off = C.gaugeReading('fuel', Object.assign({}, gv, { fuelOff: true }));
  check('a session that burns no fuel reads OFF, never in the red', off.text === 'OFF' && off.low === false && off.laps === null);
  check('no range known: a dash, not a zero', C.gaugeReading('fuel', Object.assign({}, gv, { fuelLaps: null })).text === '—');
  check(`under ${C.LOW_LAPS} laps of range the gauge is in the red`, C.gaugeReading('fuel', Object.assign({}, gv, { fuelLaps: 1.4 })).low === true);
  check('energy is judged on its own range, not the fuel one',
    C.gaugeReading('ve', Object.assign({}, hv, { veLaps: 1.2, fuelLaps: 9 })).low === true &&
    C.gaugeReading('fuel', Object.assign({}, hv, { veLaps: 1.2, fuelLaps: 9 })).low === false);

  const deg = (a) => Math.round((a * 180) / Math.PI);
  check('fuel sits left of the hub, empty at the bottom', deg(C.subAngle(-1, 0)) === -122 && deg(C.subAngle(-1, 1)) === -58);
  check('energy mirrors it on the right', deg(C.subAngle(1, 0)) === 122 && deg(C.subAngle(1, 1)) === 58);

  paint(Object.assign(frame({ maxRpm: 9500 }), { fuel: HY }));
  check('painted: both ranges and their captions', lastLive().includes('9.6') && lastLive().includes('7.4') && lastLive().filter((t) => t === 'laps').length === 2, lastLive().join(' '));
  paint(Object.assign(frame(), { fuel: GT }));
  check('painted, GT3: the fuel range only', lastLive().includes('11.3') && lastLive().filter((t) => t === 'laps').length === 1, lastLive().join(' '));
  paint(Object.assign(frame(), { fuel: Object.assign({}, GT, { lapsRemaining: 1.4 }) }));
  check('painted, low: the range is in the redline red', colourOf('1.4') === '#ff3b2e', colourOf('1.4'));
  paint(Object.assign(frame(), { fuel: undefined }));
  check('painted, no fuel feed at all: a dash and no caption', lastLive().includes('—') && !lastLive().includes('laps'), lastLive().join(' '));
}

/* ------------------------------ the centre ------------------------------ */

console.log('\nthe centre: ×1000 r/min, a delta, or nothing');
{
  let CENTRE = 'rpm';
  win.ApexAppearance = { speedoClassic: () => ({ centre: CENTRE }) };
  const withDelta = (d) => {
    const f = frame();
    f.player.lap = { delta: d };
    return f;
  };
  check('no setting yet = the legend (today\'s look)', (() => {
    const save = win.ApexAppearance;
    delete win.ApexAppearance;
    const c = C.centreChoice();
    win.ApexAppearance = save;
    return c === 'rpm';
  })());
  CENTRE = 'nonsense';
  check('an unknown choice falls back to the legend', C.centreChoice() === 'rpm');

  CENTRE = 'rpm';
  paint(withDelta(-0.42));
  check('×1000 r/min: legend printed, no delta', texts().includes('×1000') && texts().includes('r/min') && !lastLive().includes('−0.42'));
  CENTRE = 'delta';
  paint(withDelta(-0.42));
  {
    // The plate is baked last of all on a choice change: its texts run from
    // the scale's own '0' onward.
    const t = texts();
    const bake = t.slice(t.lastIndexOf('0'));
    check('delta: the legend is not printed on the plate', !bake.includes('×1000') && !bake.includes('r/min'), bake.join(' '));
  }
  check('delta: gaining prints with a true minus, in the gain green', lastLive().includes('−0.42') && colourOf('−0.42') === '#35d07f', colourOf('−0.42'));
  paint(withDelta(1.37));
  check('delta: losing prints with a plus, in the loss red', lastLive().includes('+1.37') && colourOf('+1.37') === '#ff5470', colourOf('+1.37'));
  paint(withDelta(undefined));
  check('delta: none yet = a dim dash, not a zero', lastLive().includes('—') && !lastLive().includes('0.00'));
  CENTRE = 'off';
  paint(withDelta(-0.42));
  check('nothing: neither the legend nor the delta', !lastLive().includes('−0.42') && !lastLive().includes('×1000'));

  check('format: two decimals under ten seconds', C.deltaText(-0.4) === '−0.40' && C.deltaText(9.99) === '+9.99');
  check('format: one decimal from ten', C.deltaText(12.345) === '+12.3' && C.deltaText(-10) === '−10.0');
  check('format: capped at 99.9', C.deltaText(250) === '+99.9');
  check('format: a rounding zero has no sign', C.deltaText(0.004) === '0.00' && C.deltaText(-0.004) === '0.00');
  check('colour: plain at zero', C.deltaColour(0.001) === '#f4efe4');

  CENTRE = 'rpm';
  const k1 = C.bakeKey({ maxRpm: 8000 });
  CENTRE = 'delta';
  const k2 = C.bakeKey({ maxRpm: 8000 });
  check('the plate is re-baked when the choice changes (the legend is printed)', k1 !== k2);
  const src = read('overlay', 'js', 'widgets', 'speedo-classic.js');
  const live = /function live\([^]*?\n  \}/.exec(src);
  check('the delta is drawn BEFORE the needle, so the needle sweeps over it',
    !!live && live[0].indexOf('drawDelta') > -1 && live[0].indexOf('drawDelta') < live[0].indexOf('drawNeedle'));
  delete win.ApexAppearance;
}

console.log('\nthe centre setting reaches every surface');
{
  const main = read('electron', 'main.js');
  check('main: default is the legend', /speedoClassic: \{ centre: 'rpm', info: 'laps' \}/.test(main));
  check('main: normalised on load', /speedoClassic: normalizeSpeedoClassic\(stored\.speedoClassic\)/.test(main));
  check('main: on the appearance push', /speedoClassic: normalizeSpeedoClassic\(s\.speedoClassic\)/.test(main));
  check('main: a panel update is merged, not dropped', /partial\.speedoClassic && typeof partial\.speedoClassic === 'object'/.test(main));
  check('main: a change re-tells the overlays', /JSON\.stringify\(next\.speedoClassic\) !== JSON\.stringify\(current\.speedoClassic\)/.test(main));
  check('main: the speedo card gets it', /speedoClassic: o\.id === 'speedo' \? settings\.speedoClassic : undefined/.test(main));
  const app = read('overlay', 'js', 'appearance.js');
  check('overlay: applied from the in-game push AND the OBS poll',
    /applySpeedoClassic\(appearance\.speedoClassic\)/.test(app) && /applySpeedoClassic\(cfg\.speedoClassic\)/.test(app));
  const cp = read('electron', 'control-panel', 'control-panel.js');
  check('panel: a CENTRE row, shown only for Classic', /function speedoClassicRow/.test(cp) && /row\.hidden = o\.design !== 'classic'/.test(cp));
  const gal = read('electron', 'control-panel', 'overlay-gallery.js');
  check('gallery: the row sits under Style', /rows\.speedoClassicRow\(o\)/.test(gal));
  let srv = null;
  try {
    srv = require(path.join(root, 'dist', 'server', 'index.js'));
  } catch (e) {
    check('dist/server/index.js loads (run npm run build first)', false, e.message);
  }
  if (srv) {
    check('server: default is the legend', srv.getAppearance().speedoClassic.centre === 'rpm');
    check('server: carries a choice to OBS', srv.setAppearance({ speedoClassic: { centre: 'delta' } }).speedoClassic.centre === 'delta');
    check('server: ignores nonsense', srv.setAppearance({ speedoClassic: { centre: 'huge' } }).speedoClassic.centre === 'delta');
    srv.setAppearance({ speedoClassic: { centre: 'rpm' } });
  }
}

/* ------------------------- the two readout modes ------------------------- */

console.log('\nreadout modes: LAPS · TEMP ⇄ % · LIFE');
{
  let INFO = 'laps';
  win.ApexAppearance = { speedoClassic: () => ({ centre: 'rpm', info: INFO }) };
  check('no setting yet = laps + temps (today\'s look)', (() => {
    const save = win.ApexAppearance;
    delete win.ApexAppearance;
    const i = C.infoChoice();
    win.ApexAppearance = save;
    return i === 'laps';
  })());
  INFO = 'nonsense';
  check('an unknown mode falls back to laps + temps', C.infoChoice() === 'laps');
  INFO = 'pct';
  check('pct is read', C.infoChoice() === 'pct');

  check('percent: a fraction as whole percent', C.pctText(0.3208) === '32%' && C.pctText(1) === '100%' && C.pctText(0) === '0%');
  check('percent: clamped to 0..100', C.pctText(1.2) === '100%' && C.pctText(-0.1) === '0%');
  check('percent: nothing = a dash', C.pctText(null) === '—' && C.pctText(undefined) === '—' && C.pctText(NaN) === '—');
  check('life: remaining tread as whole percent', C.lifePct(0.874) === 87 && C.lifePct(1) === 100 && C.lifePct(0) === 0);
  check('life: over-range clamps, unknown (-1) / missing is null', C.lifePct(1.5) === 100 && C.lifePct(-1) === null && C.lifePct(undefined) === null && C.lifePct(NaN) === null);
  const W = win.ApexTyres.wearBucket;
  check('life buckets are the Tyre temps widget\'s own', typeof W === 'function' &&
    [87, 41, 40, 30, 16, 15, 3].every((p) => C.lifeBucket(p) === W(p / 100)), [87, 30, 3].map(C.lifeBucket).join());
  check('life buckets: good / low / crit / unknown', C.lifeBucket(87) === 'good' && C.lifeBucket(30) === 'low' && C.lifeBucket(10) === 'crit' && C.lifeBucket(null) === 'unknown');
  check('life colours: plain while good, amber low, red crit, hollow unknown',
    C.lifeColours('good')[1] === '#f3f0e8' && C.lifeColours('good')[0] === '#35d07f' &&
    C.lifeColours('low')[1] === '#ffb020' && C.lifeColours('crit')[1] === '#ff5470' && C.lifeColours('unknown')[0] === null);

  const GT = { fuelL: 38.5, fuelCap: 120, fuelLaps: 11.3 };
  const g1 = C.gaugeReading('fuel', GT, 'pct');
  check('fuel gauge in %: litres over capacity', g1.text === '32%' && g1.caption === 'left', g1.text + ' ' + g1.caption);
  const g0 = C.gaugeReading('fuel', GT, 'laps');
  check('fuel gauge in laps: unchanged', g0.text === '11.3' && g0.caption === 'laps');
  const gNoCap = C.gaugeReading('fuel', { fuelL: 38.5, fuelLaps: 11.3 }, 'pct');
  check('fuel gauge in %, no capacity published: a dash, no caption', gNoCap.text === '—' && gNoCap.caption === '');
  check('fuel gauge in %, a no-fuel session stays OFF', C.gaugeReading('fuel', { fuelOff: true }, 'pct').text === 'OFF');
  const gVe = C.gaugeReading('ve', { vePct: 64.4, veLaps: 7.4 }, 'pct');
  check('energy gauge in %: its own percent', gVe.text === '64%' && gVe.caption === 'left', gVe.text);
  const gLow = C.gaugeReading('fuel', { fuelL: 30, fuelCap: 120, fuelLaps: 1.4 }, 'pct');
  check('low range still turns the gauge red in %', gLow.low === true && gLow.text === '25%');

  const WORN = {
    frontLeft: { tempC: 84, optimalTempC: 85, wear: 0.874 },
    frontRight: { tempC: 96, optimalTempC: 85, wear: 0.33 },
    rearLeft: { tempC: 71, optimalTempC: 85, wear: 0.12 },
    rearRight: { tempC: 104, optimalTempC: 85, wear: -1 },
  };
  const HYF = { levelLiters: 61.4, capacityLiters: 95, lapsRemaining: 9.64, virtualEnergyPct: 47.2, virtualEnergyLapsRemaining: 7.41 };
  INFO = 'laps';
  paint(Object.assign(frame({ maxRpm: 9500 }, WORN), { fuel: HYF }));
  let L = lastLive();
  check('painted, laps: temps, laps and no mode label', L.includes('84°') && L.includes('9.6') && L.includes('7.4') &&
    !L.includes('87%') && !L.includes(C.INFO_LABEL.laps) && !L.includes(C.INFO_LABEL.pct), L.join(' '));
  INFO = 'pct';
  paint(Object.assign(frame({ maxRpm: 9500 }, WORN), { fuel: HYF }));
  L = lastLive();
  check('painted, %: fuel and energy percent left', L.includes('65%') && L.includes('47%') && L.filter((t) => t === 'left').length === 2, L.join(' '));
  check('painted, %: tyre life per corner, a dash where none is published', L.includes('87%') && L.includes('33%') && L.includes('12%') && L.includes('—') && !L.some((t) => /°$/.test(t)), L.join(' '));
  check('painted, %: life coloured by bucket', colourOf('87%') === '#f3f0e8' && colourOf('33%') === '#ffb020' && colourOf('12%') === '#ff5470');
  check('painted, %: the mode label is up', L.includes('% · LIFE'));
  paint(frame({}, { frontLeft: { tempC: 84 }, frontRight: { tempC: 84 }, rearLeft: { tempC: 84 }, rearRight: { tempC: 84 } }));
  L = lastLive();
  check('painted, %, a car with no wear channel: four dashes', L.filter((t) => t === '—').length >= 4 && !L.includes('84°'), L.join(' '));
  check('the mode does not re-bake the plate', (() => {
    INFO = 'laps';
    const a = C.bakeKey({ maxRpm: 8000 });
    INFO = 'pct';
    return a === C.bakeKey({ maxRpm: 8000 });
  })());

  check('switch animation: at rest with no clock', (() => { const a = C.infoAnim(null); return a.swap === 1 && a.flash === 0; })());
  const src = read('overlay', 'js', 'widgets', 'speedo-classic.js');
  check('the label is drawn under the needle', (() => {
    const live = /function live\([^]*?\n  \}/.exec(src);
    return !!live && live[0].indexOf('drawInfoLabel') > -1 && live[0].indexOf('drawInfoLabel') < live[0].indexOf('drawNeedle');
  })());

  // With a clock: a switch fades the readouts in and lights the label, then
  // settles and stops asking for frames.
  win.requestAnimationFrame = (fn) => {
    RAF.push(fn);
    return RAF.length;
  };
  win.cancelAnimationFrame = () => {};
  win.performance = { now: () => NOW };
  load('widgets/speedo-classic.js');
  const C2 = win.ApexSpeedoClassic;
  const d = win.ApexSpeedoDesigns.classic;
  const pump = (ms) => {
    NOW += ms;
    const q = RAF;
    RAF = [];
    q.forEach((fn) => fn());
  };
  NOW = 5000;
  INFO = 'laps';
  C2.reset();
  RAF = [];
  d.init(rootEl, wctx);
  d.update(frame({ rpm: 0 }, WORN), wctx);
  for (let i = 0; i < 40 && RAF.length; i++) pump(16);
  check('first frame: no flash for the mode it starts in', RAF.length === 0 && !lastLive().includes(C2.INFO_LABEL.laps));
  INFO = 'pct';
  NOW += 16;
  TEXTS.length = 0;
  d.update(frame({ rpm: 0 }, WORN), wctx);
  check('a switch lights the label in the accent', lastLive().includes('% · LIFE') && colourOf('% · LIFE') === '#22d3ee', colourOf('% · LIFE'));
  check('…and keeps drawing while it animates', RAF.length === 1);
  for (let i = 0; i < 200 && RAF.length; i++) pump(16);
  check('it settles: label back to the dim ink, no more frames', RAF.length === 0 && colourOf('% · LIFE') === '#f2efe8', colourOf('% · LIFE'));
  INFO = 'laps';
  NOW += 16;
  TEXTS.length = 0;
  d.update(frame({ rpm: 0 }, WORN), wctx);
  check('switching back names LAPS · TEMP for a moment', lastLive().includes('LAPS · TEMP'));
  for (let i = 0; i < 200 && RAF.length; i++) pump(16);
  TEXTS.length = 0;
  NOW += 16;
  d.update(frame({ rpm: 10 }, WORN), wctx);
  check('…then the default look has no label again', !lastLive().includes('LAPS · TEMP') && lastLive().includes('84°'), lastLive().join(' '));
  const a0 = C2.infoAnim(NOW);
  check('infoAnim at rest once settled', a0.swap === 1 && a0.flash === 0);
  d.stop();
  delete win.requestAnimationFrame;
  delete win.performance;
  delete win.ApexAppearance;
}

console.log('\nthe readout mode reaches every surface, and a wheel button flips it');
{
  const main = read('electron', 'main.js');
  const fnSrc = /function normalizeSpeedoClassic\(raw\) \{[^]*?\n\}/.exec(main);
  check('main: normalizeSpeedoClassic found', !!fnSrc);
  if (fnSrc) {
    const norm = vm.runInNewContext(`const SPEEDO_CLASSIC_CENTRES = ['rpm', 'delta', 'off'];\n${fnSrc[0]}\nnormalizeSpeedoClassic;`);
    check('main: an old config (no info) loads as laps', norm({ centre: 'delta' }).info === 'laps' && norm({ centre: 'delta' }).centre === 'delta');
    check('main: pct is kept', norm({ centre: 'rpm', info: 'pct' }).info === 'pct');
    check('main: junk is laps', norm({ info: 'huge' }).info === 'laps' && norm(null).info === 'laps');
  }
  const app = read('overlay', 'js', 'appearance.js');
  const sbx = { window: {} };
  const applySrc = /var speedoClassic = [^]*?\n  function applySpeedoClassic\(next\) \{[^]*?\n  \}/.exec(app);
  check('overlay: applySpeedoClassic found', !!applySrc);
  if (applySrc) {
    const api = vm.runInNewContext(`${applySrc[0]}\n({ apply: applySpeedoClassic, get: function () { return speedoClassic; } });`, sbx);
    check('overlay: starts on laps', api.get().info === 'laps');
    api.apply({ centre: 'delta', info: 'pct' });
    check('overlay: takes both keys', api.get().centre === 'delta' && api.get().info === 'pct');
    api.apply({ centre: 'off' });
    check('overlay: an older payload with only centre keeps the mode', api.get().centre === 'off' && api.get().info === 'pct');
    api.apply({ info: 'nope' });
    check('overlay: junk changes nothing', api.get().info === 'pct' && api.get().centre === 'off');
  }

  let srv = null;
  try {
    srv = require(path.join(root, 'dist', 'server', 'index.js'));
  } catch (e) {
    srv = null;
  }
  if (srv) {
    check('server: default is laps', srv.getAppearance().speedoClassic.info === 'laps');
    check('server: carries pct to OBS', srv.setAppearance({ speedoClassic: { centre: 'rpm', info: 'pct' } }).speedoClassic.info === 'pct');
    check('server: a centre-only payload keeps the mode', srv.setAppearance({ speedoClassic: { centre: 'delta' } }).speedoClassic.info === 'pct');
    const after = srv.setAppearance({ speedoClassic: { info: 'huge' } }).speedoClassic;
    check('server: nonsense changes nothing', after.info === 'pct' && after.centre === 'delta');
    srv.setAppearance({ speedoClassic: { centre: 'rpm', info: 'laps' } });
  }

  // The action, against an in-memory settings store standing in for main.js.
  const { createActions } = require(path.join(root, 'electron', 'actions.js'));
  let store = { speedoClassic: { centre: 'delta' }, widgetModes: { speedo: 'classic' } };
  const applied = [];
  const acts = createActions({
    loadSettings: () => store,
    applySettings: (partial) => {
      applied.push(partial);
      store = { ...store, ...partial };
      return store;
    },
    cycleWidgetMode: () => {},
  });
  const a = acts.list().find((x) => x.id === 'dash.infoToggle');
  check('dash.infoToggle is registered as a pulse in Widgets', !!a && a.kind === 'pulse' && a.group === 'Widgets', a && a.group);
  check('…bindable in every sim (no sims gate)', !!a && !a.sims);
  check('…with a label naming both modes', !!a && /Classic dash/.test(a.label) && /laps/.test(a.label) && /tyre life/.test(a.label), a && a.label);
  (async () => {
    let r = await acts.run('dash.infoToggle');
    check('press 1: laps → pct, persisted through applySettings', r.ok && r.info === 'pct' && store.speedoClassic.info === 'pct');
    check('…the centre choice rides along untouched', store.speedoClassic.centre === 'delta');
    check('…no in-game notice while the speedo is Classic (the dash is the feedback)', !r.notice);
    r = await acts.run('dash.infoToggle');
    check('press 2: back to laps', r.ok && r.info === 'laps' && store.speedoClassic.info === 'laps');
    store = { ...store, widgetModes: {} };
    r = await acts.run('dash.infoToggle');
    check('speedo on another style: still switches, and says so', r.ok && r.info === 'pct' && /Classic dash/.test(r.notice || ''), r.notice);
    store = {};
    r = await acts.run('dash.infoToggle');
    check('no speedoClassic stored at all: starts from laps → pct', r.ok && store.speedoClassic.info === 'pct');
    const ids = acts.list().map((x) => x.id);
    check('it sits right after the tyre readout (one Widgets heading in Bindings)',
      ids.includes('widget.tyres.mode') && ids.indexOf('dash.infoToggle') === ids.indexOf('widget.tyres.mode') + 1);
    const gal = read('electron', 'control-panel', 'overlay-gallery.js');
    check('gallery: the Classic dash\'s Style section points at the binding', /bind “Classic dash: switch laps\/temps ⇄ % left\/tyre life” in Bindings/.test(gal) && /info\.dataset\.speedoCentreFor = o\.id/.test(gal));
    finish();
  })();
}

/* -------------------------------- wiring --------------------------------- */

console.log('\nwiring');
{
  const main = read('electron', 'main.js');
  const modes = /speedo: \[([^\]]+)\]/.exec(main);
  check('WIDGET_MODES.speedo allows "classic"', !!modes && /'classic'/.test(modes[1]));
  check('the catalog dropdown lists it', /\{ id: 'classic', label: '[^']+' \}/.test(main));
  check('Text size still skips the speedo (it scales with the widget)', /return id !== 'speedo'/.test(main));
  const css = read('overlay', 'css', 'overlay.css');
  check('css parks the core artwork for classic', /\.speedo\[data-design="classic"\] \.speedo__bg/.test(css));
  check('css gives classic a square box', /\.speedo\[data-design="classic"\] \{[^}]*aspect-ratio: 1 \/ 1/.test(css));
  ['ingame.html', 'widget.html', 'vr.html'].forEach((p) => {
    const html = read('overlay', p);
    const kit = html.indexOf('speedo-gt3.js');
    const cl = html.indexOf('speedo-classic.js');
    const core = html.indexOf('widgets/speedo.js');
    const ty = html.indexOf('widgets/tyres.js');
    check(`${p} loads classic after the kit and before speedo.js`, kit > -1 && cl > kit && core > cl);
    check(`${p} loads tyres.js (the verdict) before it`, ty > -1 && ty < cl);
  });
}

function finish() {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
