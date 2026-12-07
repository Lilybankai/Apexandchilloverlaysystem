/**
 * iRacing in-car driver controls (`dc*` vars → frame.driverAids), checked end
 * to end (plain node, run with `npm run test:iracing-driveraids` after a build).
 *
 *  1. The reader (irDriverControls.ts): a var the car does not publish is no
 *     row, never a 0; a bias that cannot be a front share is dropped; settings
 *     are shown as the sim gives them.
 *  2. The provider: the real ir-cap1 capture (whose cut kept no dc* var) gives
 *     an EMPTY driverAids on the driven car and never an `mfd`; the same capture
 *     with dc* vars injected gives the rows — and still never an `mfd`, which
 *     is what keeps the MFD widget, the fuel planner's pit rows and the MFD
 *     cursor (aidRows.noteLiveAids) from thinking an LMU MFD exists.
 *  3. The engineer: brake bias and TC answered on iRacing in the LMU words;
 *     a car without the control is told so; brake wear stays LMU-only; the
 *     panel's iRacing question filter matches irEngineerAnswers.
 *  4. The speedo kit (speedo-gt3.js pull, shared by speedo-real): reads the
 *     rows off driverAids, hides what is absent, and LMU's mfd still wins.
 *
 * No committed capture carries a dc* var, so the injected values are
 * synthetic: they prove the plumbing, not iRacing's per-car meaning.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { readIrDriverAids } = dist('iracing/irDriverControls.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const { EngineerCommands } = dist('engineerCommands.js');
const { LMU_ONLY_INTENTS } = dist('irEngineerAnswers.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/** An IrsdkFrame over a plain object (absent var → NaN, like the real reader). */
const fake = (o) => ({
  tick: 1,
  has: (n) => o[n] !== undefined,
  count: (n) => (o[n] === undefined ? 0 : 1),
  num: (n) => (typeof o[n] === 'number' ? o[n] : NaN),
  bool: (n) => typeof o[n] === 'number' && o[n] !== 0,
});
const byKey = (rows, k) => rows.find((r) => r.key === k);

/* -------------------------------------------------------------------------- */
console.log('\n1) The reader');
{
  check('a car publishing nothing gives no rows', readIrDriverAids(fake({})).length === 0);
  const r = readIrDriverAids(fake({ dcBrakeBias: 52.5, dcTractionControl: 3, dcTractionControl2: 5, dcABS: 2 }));
  check('bias as front:rear, like the LMU row', byKey(r, 'BRAKE_BIAS') && byKey(r, 'BRAKE_BIAS').text === '52.5:47.5', byKey(r, 'BRAKE_BIAS') && byKey(r, 'BRAKE_BIAS').text);
  check('two-decimal bias kept', byKey(readIrDriverAids(fake({ dcBrakeBias: 56.25 })), 'BRAKE_BIAS').text === '56.25:43.75');
  check('TC / TC2 / ABS as the sim gives them', byKey(r, 'tc').text === '3' && byKey(r, 'tc2').text === '5' && byKey(r, 'abs').text === '2');
  check('row order: bias, TC, TC2, ABS', r.map((x) => x.key).join(',') === 'BRAKE_BIAS,tc,tc2,abs', r.map((x) => x.key).join(','));
  check('an offset-style bias (-1.5) is dropped, not shown as a ratio', !byKey(readIrDriverAids(fake({ dcBrakeBias: -1.5 })), 'BRAKE_BIAS'));
  check('a bias of 0 is dropped', !byKey(readIrDriverAids(fake({ dcBrakeBias: 0 })), 'BRAKE_BIAS'));
  const t0 = byKey(readIrDriverAids(fake({ dcTractionControl: 0 })), 'tc');
  check('a published TC of 0 is a real setting, shown as 0', t0 && t0.text === '0' && t0.value === 0);
  check('only the published controls appear', readIrDriverAids(fake({ dcABS: 4 })).map((x) => x.key).join(',') === 'abs');
  check('no engine/throttle map is claimed', !byKey(readIrDriverAids(fake({ dcFuelMixture: 2, dcThrottleShape: 1 })), 'motorMap'));
}

/* -------------------------------------------------------------------------- */
/** A CaptureSource whose frames gain `extra` dc vars (a function of the frame number). */
class InjectingSource extends CaptureSource {
  constructor(dir, extra) {
    super(dir);
    this.extra = extra;
    this.n = 0;
  }
  read() {
    const f = super.read();
    if (!f) return f;
    const add = this.extra ? this.extra(++this.n) : {};
    return {
      tick: f.tick,
      has: (k) => add[k] !== undefined || f.has(k),
      count: (k) => (add[k] !== undefined ? 1 : f.count(k)),
      num: (k, i) => (add[k] !== undefined && !i ? add[k] : f.num(k, i)),
      bool: (k, i) => (add[k] !== undefined && !i ? add[k] !== 0 : f.bool(k, i)),
    };
  }
}

function replay(extra) {
  const src = new InjectingSource(path.join(__dirname, 'fixtures', 'iracing-cap1'), extra);
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
  p.start();
  const frames = [];
  let last = 0;
  while (!src.done()) {
    const t = src.peekTime();
    const now = Number.isFinite(t) ? t : last + 100;
    last = now;
    let fr;
    try {
      fr = p.poll(now, 100);
    } catch {
      break;
    }
    if (fr && fr.source === 'iracing' && fr.connected) frames.push(fr);
  }
  p.stop();
  return frames;
}

console.log('\n2) The provider over ir-cap1');
let injected = [];
{
  const plain = replay(null);
  const own = plain.filter((f) => f.driverAids);
  check('replayed some connected frames', plain.length > 100, plain.length);
  check('the driven car carries driverAids', own.length > 0, own.length);
  check('…empty: the capture kept no dc* var, and nothing is invented', own.every((f) => f.driverAids.length === 0));
  check('never an mfd block on iRacing', plain.every((f) => f.mfd === undefined));

  injected = replay((n) => ({ dcBrakeBias: n < 400 ? 54 : 53.5, dcTractionControl: 4, dcTractionControl2: 6, dcABS: 3 }));
  const withRows = injected.filter((f) => f.driverAids && f.driverAids.length);
  check('injected dc* vars reach the frame', withRows.length > 0, withRows.length);
  check('…as four rows', withRows.every((f) => f.driverAids.length === 4));
  check('a bias change is seen live', withRows.some((f) => byKey(f.driverAids, 'BRAKE_BIAS').text === '54.0:46.0') && withRows.some((f) => byKey(f.driverAids, 'BRAKE_BIAS').text === '53.5:46.5'));
  check('still never an mfd block (the MFD widget / cursor stay LMU-only)', injected.every((f) => f.mfd === undefined));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) The engineer');
{
  const ask = (fr, intent) => {
    const c = new EngineerCommands();
    c.update(fr);
    return c.answer(intent);
  };
  const fr = injected.filter((f) => f.driverAids && f.driverAids.length).pop();
  if (fr) {
    const b = ask(fr, 'brakeBias');
    check('"brake bias" answered on iRacing, LMU wording', b.ok && b.text === 'Brake bias 53.5 front.', b.text);
    const t = ask(fr, 'tractionControl');
    check('"traction control" answered with both TC dials', t.ok && t.text === 'Traction Control 4, TC2 6.', t.text);
    const w = ask(fr, 'brakes');
    check('brake wear stays LMU-only', !w.ok && /Le Mans Ultimate only/.test(w.text), w.text);
    const tcOnly = { ...fr, driverAids: fr.driverAids.filter((a) => a.key !== 'tc2') };
    check('one TC dial: "Traction Control 4."', ask(tcOnly, 'tractionControl').text === 'Traction Control 4.');
  } else check('found an injected frame', false);
  const empty = replay(null).filter((f) => f.driverAids).pop();
  if (empty) {
    const b = ask(empty, 'brakeBias');
    check('a car with no bias control is told so', !b.ok && /doesn't give us a brake bias/.test(b.text), b.text);
    const t = ask(empty, 'tractionControl');
    check('a car with no TC is told so', !t.ok && /No traction control on this car/.test(t.text), t.text);
  } else check('found an empty-aids frame', false);
  const spect = { ...(fr || empty) };
  delete spect.driverAids;
  check('spectating / replay: "not in the car"', /not in the car/.test(ask(spect, 'brakeBias').text), ask(spect, 'brakeBias').text);

  // The panel hides LMU-only questions in iRacing mode with its own copy of the list.
  const panel = fs.readFileSync(path.join(__dirname, '..', 'electron', 'control-panel', 'engineer-panel.js'), 'utf8');
  const m = /const LMU_ONLY_INTENTS = new Set\(\[([\s\S]*?)\]\)/.exec(panel);
  const panelSet = m ? new Set((m[1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1))) : new Set();
  const same = panelSet.size === LMU_ONLY_INTENTS.size && [...panelSet].every((x) => LMU_ONLY_INTENTS.has(x));
  check('engineer-panel LMU_ONLY_INTENTS matches irEngineerAnswers', same, [...panelSet].join(','));
  check('bias and TC are offered on iRacing now', !panelSet.has('brakeBias') && !panelSet.has('tractionControl'));
}

/* -------------------------------------------------------------------------- */
console.log('\n4) The speedo kit');
{
  const sandbox = { window: {}, document: {} };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'widgets', 'speedo-gt3.js'), 'utf8'), sandbox);
  const kit = sandbox.window.ApexDashKit;
  const fmt = {
    has: (v) => typeof v === 'number' && isFinite(v) && v !== -1e9,
    lapTime: (s) => String(s),
    gearLabel: (g) => String(g),
    speedValue: (k) => k,
    speedUnitLabel: () => 'kph',
    tempValue: (c) => (typeof c === 'number' ? c : null),
    tempUnitLabel: () => '°C',
  };
  const ctx = { fmt, crit() {} };
  const fr = injected.filter((f) => f.driverAids && f.driverAids.length).pop();
  const v = kit.pull(fr, ctx);
  check('TC read off driverAids', v.tc && v.tc.value === 4, v.tc && v.tc.text);
  check('ABS read off driverAids', v.abs && v.abs.value === 3);
  check('bias front share for the plates', v.bias === '53.5', v.bias);
  check('no MAP / SLIP / PWR / ARB invented', v.map === null && v.tcSlip === null && v.tcCut === null && v.arbF === null);
  const lmu = { ...fr, mfd: { pit: [], aids: [{ key: 'tc', label: 'Traction Control', value: 9, minValue: 0, maxValue: 11, text: '9' }] } };
  check("LMU's mfd still wins when present", kit.pull(lmu, ctx).tc.value === 9);
  const none = { ...fr };
  delete none.driverAids;
  check('no block → no aids', kit.pull(none, ctx).tc === null && kit.pull(none, ctx).bias === null);

  // The other two designs read inline; pin the fallback text so it cannot drift.
  for (const f of ['speedo.js', 'speedo-lmp2.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'widgets', f), 'utf8');
    check(`${f} falls back to driverAids`, /frame\.mfd \|\| \(frame\.driverAids \? \{ aids: frame\.driverAids \} : null\)/.test(src));
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
