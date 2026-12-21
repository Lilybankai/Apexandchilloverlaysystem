#!/usr/bin/env node
/**
 * The iRacing Pit panel's IN PIT STALL view (2026-12-21).
 *
 * The frames below are the owner's damaged stop as recorded from the SDK at
 * 10 Hz that night (probe-ir-damage-long): the values and their times are the
 * recording's; only `PitstopActive`, `SessionTime` and the fuel figures were
 * not in the probe and are filled in (marked SYNTHETIC). What the recording
 * showed, and what this pins:
 *
 *  - on pit road the repair clocks are 0; they appear 0.3 s BEFORE
 *    PlayerCarInPitStall (t=264.7: 312.5 required, 162.913 optional);
 *  - the required clock HOLDS at 312.5 for ~40 s while the crew does the
 *    service, then runs slower than real time (227.152 at t=420);
 *  - the optional clock never moved while the required one was running;
 *  - PitSvFlags clears bit by bit as each job is done:
 *    63 → 31 (tear-off) → 15 (fuel) → 13 (RF) → 12 (LF) → 4 (RR) → 0 (LR);
 *  - an earlier visit was a reset to the pits: in the stall with both clocks
 *    0 and the repair bits cleared, which must show no repair rows.
 *
 *  1. the tracker (irPit.ts): `pitService.stall` over that timeline
 *  2. the widget: the stall block, its clocks and bars, and the way back
 *
 * Run: `npm run test:irpit-stall` (after `npm run build`).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const { IrPitTracker, PIT_SV } = require(path.join(root, 'dist', 'telemetry', 'iracing', 'irPit.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};

const frame = (st) => ({ has: (n) => n in st, num: (n) => (n in st ? Number(st[n]) : NaN), bool: (n) => !!st[n] });

/* -------------------------------------------------------------------------- */
console.log('\n1) the tracker over the recorded stop');
const t = new IrPitTracker();
let st = {
  PitSvFlags: 63, PitstopActive: false, PlayerCarPitSvStatus: 0, PlayerCarInPitStall: 0,
  PitRepairLeft: 0, PitOptRepairLeft: 0, EngineWarnings: 400,
  PitSvFuel: 15.9, PitSvLFP: 165, PitSvRFP: 165, PitSvLRP: 160, PitSvRRP: 160, DisplayUnits: 0,
};
/** One recorded line: probe time (used as SessionTime — SYNTHETIC), the changes, OnPitRoad. */
const step = (time, patch, onPitRoad) => {
  st = { ...st, ...patch, SessionTime: time };
  return t.service(frame(st), onPitRoad || !!st.PlayerCarInPitStall, ['Dry']);
};
const states = (s) => s.items.map((i) => `${i.id}:${i.state[0]}`).join(' ');
let s;
{
  check('the SDK bits: tear-off 0x20, fuel 0x10, RR 0x08, LR 0x04, RF 0x02, LF 0x01', PIT_SV.tearoff === 0x20 && PIT_SV.fuel === 0x10 && PIT_SV.rr === 8 && PIT_SV.lr === 4 && PIT_SV.rf === 2 && PIT_SV.lf === 1);

  s = step(237.3, {}, false);
  check('on track, repair bits set, clocks 0: no stall block', s.stall === undefined);
  s = step(246.5, {}, true);
  check('on pit road, clocks still 0: no stall block', s.stall === undefined);
  s = step(264.7, { PitRepairLeft: 312.5, PitOptRepairLeft: 162.913 }, true);
  check('t=264.7 the clocks appear before the stall flag: still no stall block', s.stall === undefined);
  // PitstopActive is SYNTHETIC: the probe did not record it.
  s = step(265.0, { PlayerCarInPitStall: 1, PitstopActive: true }, true);
  check(
    't=265.0 in the stall: both clocks, each its own starting value',
    s.stall && s.stall.repairSec === 312.5 && s.stall.repairTotalSec === 312.5 && s.stall.optRepairSec === 162.9 && s.stall.optRepairTotalSec === 162.9,
    JSON.stringify(s.stall),
  );
  check('the stop clock starts at stall entry', s.stall.elapsedSec === 0);
  check('everything booked (63) is still to do', states(s) === 'lf:r rf:r lr:r rr:r fuel:r tearoff:r fastRepair:o', states(s));

  s = step(267.2, { PitSvFlags: 31 }, true);
  check('t=267.2 flags 31: the tear-off is done', states(s) === 'lf:r rf:r lr:r rr:r fuel:r tearoff:d fastRepair:o', states(s));
  s = step(296.9, {}, true);
  check('31.9 s in (the screenshot): required still HOLDING at 312.5, elapsed 31.9', s.stall.repairSec === 312.5 && s.stall.elapsedSec === 31.9, JSON.stringify(s.stall));
  s = step(305.1, { PitSvFlags: 15 }, true);
  check('t=305.1 flags 15: fuel done', states(s) === 'lf:r rf:r lr:r rr:r fuel:d tearoff:d fastRepair:o', states(s));
  s = step(306.2, { PitSvFlags: 13, PitRepairLeft: 312.337 }, true);
  check('t=306.2 flags 13: RF done, and the required clock has started to move', /rf:d/.test(states(s)) && /lf:r/.test(states(s)) && s.stall.repairSec === 312.3, states(s));
  s = step(307.5, { PitSvFlags: 12, PitRepairLeft: 312.014 }, true);
  check('t=307.5 flags 12: LF done', /lf:d rf:d lr:r rr:r/.test(states(s)), states(s));
  s = step(325.6, { PitSvFlags: 4, PitRepairLeft: 307.447 }, true);
  check('t=325.6 flags 4: RR done', /lf:d rf:d lr:r rr:d/.test(states(s)), states(s));
  s = step(326.6, { PitSvFlags: 0, PitRepairLeft: 307.204 }, true);
  check('t=326.6 flags 0: the whole service is done', states(s) === 'lf:d rf:d lr:d rr:d fuel:d tearoff:d fastRepair:o', states(s));
  s = step(420.0, { PitRepairLeft: 227.152 }, true);
  check(
    't=420.0: required 227.2 of 312.5, optional has not moved',
    s.stall.repairSec === 227.2 && s.stall.repairTotalSec === 312.5 && s.stall.optRepairSec === 162.9 && s.stall.elapsedSec === 155,
    JSON.stringify(s.stall),
  );
  // Past the end of the recording (SYNTHETIC): required finishes, optional runs.
  s = step(700, { PitRepairLeft: 0, PitOptRepairLeft: 150.2, EngineWarnings: 0x100 }, true);
  check(
    'required finished: no time left, its total kept (so the panel can say done); optional now counting',
    s.stall.repairSec === -1 && s.stall.repairTotalSec === 312.5 && s.stall.optRepairSec === 150.2 && s.stall.optRepairTotalSec === 162.9,
    JSON.stringify(s.stall),
  );
  s = step(705, { PlayerCarInPitStall: 0, PitstopActive: false }, true);
  check('pulling out of the stall: the stall block is gone', s.stall === undefined);
  s = step(720, { PitOptRepairLeft: 0, PitSvFlags: 63 }, false);
  check('back on track: gone', s.stall === undefined);

  // The reset to the pits (t=112.8–116.4 in the recording): in the stall, the
  // car already mended, both clocks 0.
  s = step(900, { PlayerCarInPitStall: 1, PitSvFlags: 0, EngineWarnings: 0, PitRepairLeft: 0, PitOptRepairLeft: 0 }, true);
  check(
    'a reset to the pits: a stall block with NO repair on the clock, and none remembered from the last visit',
    s.stall && s.stall.repairSec === -1 && s.stall.repairTotalSec === -1 && s.stall.optRepairSec === -1 && s.stall.optRepairTotalSec === -1,
    JSON.stringify(s.stall),
  );
  check('…and its own stop clock', s.stall.elapsedSec === 0);
  s = step(903.6, {}, true);
  check('…which runs', s.stall.elapsedSec === 3.6);
  t.reset();
  s = t.service(frame({ ...st, PlayerCarInPitStall: 0, SessionTime: 5 }), false, []);
  check('a new session: nothing carried over', s.stall === undefined);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the widget');
{
  function el(tag) {
    return {
      tagName: tag, className: '', textContent: '', innerHTML: '', type: '', disabled: false,
      children: [], attrs: {}, style: {},
      appendChild(c) { this.children.push(c); return c; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
      removeAttribute(k) { delete this.attrs[k]; },
      addEventListener() {},
      querySelector() { return null; },
    };
  }
  let def = null;
  const sandbox = {
    window: { location: { search: '' }, ApexOverlay: { registerWidget: (_n, d) => { def = d; } } },
    document: { createElement: el, body: { classList: { contains: () => false } } },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    fetch: () => Promise.resolve({ json: () => ({}) }),
    Math,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'overlay', 'js', 'widgets', 'irpit.js'), 'utf8'), sandbox);
  const meta = el('span');
  const mount = el('div');
  const section = el('section');
  section.querySelector = (sel) => (sel.indexOf('meta') !== -1 ? meta : mount);
  def.init(section, {});
  const all = (n, out = []) => {
    out.push(n);
    (n.children || []).forEach((c) => all(c, out));
    return out;
  };
  const groupOf = (title) => all(mount).find((n) => /mfd__group\b/.test(n.className) && n.children[0] && n.children[0].textContent === title);
  const stallGroup = groupOf('In pit stall');
  const stopGroup = groupOf('This stop');
  const hidden = (n) => n.attrs.hidden !== undefined;
  const row = (label) => all(stallGroup).find((n) => n.className === 'mfd__row' && n.children[0].textContent === label);
  const value = (label) => row(label).children[1].textContent;
  const bars = all(stallGroup).filter((n) => n.className === 'irpit__bar');
  const barOf = (kind) => bars.find((b) => b.attrs['data-kind'] === kind);
  const width = (kind) => barOf(kind).children[0].style.width;
  const chips = () => all(stallGroup).find((n) => n.className === 'damage__svc').children.slice(-7).map((c) => `${c.textContent}:${c.attrs['data-state'][0]}`).join(' ');

  // The tracker again, so the widget is fed exactly what the provider publishes.
  const tr = new IrPitTracker();
  st = {
    PitSvFlags: 63, PitstopActive: false, PlayerCarPitSvStatus: 0, PlayerCarInPitStall: 0,
    PitRepairLeft: 0, PitOptRepairLeft: 0, EngineWarnings: 400,
    PitSvFuel: 15.9, PitSvLFP: 165, PitSvRFP: 165, PitSvLRP: 160, PitSvRRP: 160, DisplayUnits: 0,
  };
  // The compound booked for the stop (SYNTHETIC: not in the probe; the
  // screenshot shows D » D).
  st.PitSvTireCompound = 0;
  /** FuelLevel 104.1 L = the screenshot's 27.5 gal; 15.9 L = its +4.2 (SYNTHETIC litres). */
  let level = 104.1;
  const draw = (time, patch, onPitRoad) => {
    st = { ...st, ...patch, SessionTime: time };
    const svc = tr.service(frame(st), onPitRoad || !!st.PlayerCarInPitStall, ['Dry']);
    def.update({
      source: 'iracing', connected: true, standings: [{ isPlayer: true, inPit: onPitRoad }],
      player: { pitService: svc, tyres: { frontLeft: { compound: 'Dry', tempC: -1, wear: -1 } } },
      fuel: { levelLiters: level, capacityLiters: 110 },
    }, {});
    return svc;
  };

  check('the stall block is built, first in the panel', !!stallGroup && all(mount).filter((n) => /mfd__group\b/.test(n.className))[0] === stallGroup);
  draw(246.5, {}, true);
  check('on pit road: the normal view (stall block hidden, This stop shown)', hidden(stallGroup) && !hidden(stopGroup));
  draw(264.7, { PitRepairLeft: 312.5, PitOptRepairLeft: 162.913 }, true);
  draw(265.0, { PlayerCarInPitStall: 1, PitstopActive: true }, true);
  check('in the stall: the stall block replaces This stop', !hidden(stallGroup) && hidden(stopGroup));
  check('the header says IN PIT STALL', meta.textContent === 'IN PIT STALL', meta.textContent);
  draw(296.9, { PitSvFlags: 31 }, true);
  check('elapsed is our stop clock: 31.9 s', value('ELAPSED') === '31.9 s', value('ELAPSED'));
  check('required repairs 312.5 s reads 5:13, as iRacing shows it', value('REQ REPAIRS') === '5:13', value('REQ REPAIRS'));
  check('optional repairs 162.913 s reads 2:43, and says it is waiting', value('OPT REPAIRS') === '2:43 · WAITING', value('OPT REPAIRS'));
  check('both bars full at the first value seen', width('req') === '100%' && width('opt') === '100%', `${width('req')} / ${width('opt')}`);
  check('service: 1 of 6 done, the tear-off chip filled', value('SERVICE') === '1 OF 6 DONE' && chips() === 'LF:r RF:r LR:r RR:r FUEL:r TEAR-OFF:d FR:o', `${value('SERVICE')} / ${chips()}`);
  check('tyres: none changed yet of four, same compound going back on', value('TYRES') === '0 OF 4  DRY » DRY', value('TYRES'));
  check('fuel in the driver\'s unit: 27.5 gal in the tank, +4.2 to go in', value('FUEL') === '27.5 gal · +4.2', value('FUEL'));
  check('the fuel bar is the tank', width('fuel') === '94.6%', width('fuel'));

  level = 120;
  draw(307.5, { PitSvFlags: 12, PitRepairLeft: 312.014 }, true);
  check('fuel done: says filled, no amount left to add', value('FUEL') === '31.7 gal · ✓ FILLED', value('FUEL'));
  check('two tyres on', value('TYRES') === '2 OF 4  DRY » DRY', value('TYRES'));
  draw(326.6, { PitSvFlags: 0, PitRepairLeft: 307.204 }, true);
  check('the service is done while the repair goes on', value('SERVICE') === '✓ DONE' && value('TYRES') === '✓ 4 CHANGED  DRY » DRY' && value('REQ REPAIRS') === '5:08', `${value('SERVICE')} / ${value('TYRES')} / ${value('REQ REPAIRS')}`);
  draw(420.0, { PitRepairLeft: 227.152 }, true);
  check('t=420: required 3:48, its bar drained to 72.7 %', value('REQ REPAIRS') === '3:48' && width('req') === '72.7%', `${value('REQ REPAIRS')} ${width('req')}`);
  check('…optional untouched and still waiting', value('OPT REPAIRS') === '2:43 · WAITING' && width('opt') === '100%');
  check('no stop estimate is shown anywhere in the block', !all(stallGroup).some((n) => /estimate/i.test(n.textContent || '')));

  draw(700, { PitRepairLeft: 0, PitOptRepairLeft: 150.2 }, true);
  check('required finished: DONE, bar empty', value('REQ REPAIRS') === '✓ DONE' && width('req') === '0%', `${value('REQ REPAIRS')} ${width('req')}`);
  check('optional now counting, no longer "waiting"', value('OPT REPAIRS') === '2:31' && width('opt') === '92.2%', `${value('OPT REPAIRS')} ${width('opt')}`);

  draw(705, { PlayerCarInPitStall: 0, PitstopActive: false }, true);
  check('leaving the stall: the normal view is back', hidden(stallGroup) && !hidden(stopGroup));
  check('…and the header no longer says IN PIT STALL', meta.textContent !== 'IN PIT STALL', meta.textContent);
  draw(720, { PitOptRepairLeft: 0, PitSvFlags: 63 }, false);

  // Metric driver, and the reset to the pits.
  level = 40;
  draw(900, { PlayerCarInPitStall: 1, PitSvFlags: 0, EngineWarnings: 0, DisplayUnits: 1 }, true);
  check('a reset to the pits: the stall block with NO repair rows or bars', !hidden(stallGroup) && hidden(row('REQ REPAIRS')) && hidden(row('OPT REPAIRS')) && hidden(barOf('req')) && hidden(barOf('opt')));
  check('nothing booked reads as that', value('SERVICE') === 'NOTHING BOOKED' && value('TYRES') === 'KEEP', `${value('SERVICE')} / ${value('TYRES')}`);
  check('metric: litres', value('FUEL') === '40.0 L', value('FUEL'));
  def.update({ source: 'iracing', connected: true, standings: [], player: {} }, {});
  check('out of the car: the stall block is hidden', hidden(stallGroup));

  const css = fs.readFileSync(path.join(root, 'overlay', 'css', 'overlay.css'), 'utf8');
  check('a hidden group really hides', /#widget-irpit \.mfd__group\[hidden\],\s*#widget-irpit \.irpit__bar\[hidden\] \{ display: none; \}/.test(css));
  check('the bars are styled', /\.irpit__bar-fill \{/.test(css) && /\.irpit__bar\[data-kind="req"\] \.irpit__bar-fill/.test(css));
  const dmg = require('child_process').execSync('git diff --name-only HEAD -- overlay/js/widgets/damage.js', { cwd: root }).toString().trim();
  check('damage.js is left alone (a parallel branch owns it)', dmg === '', dmg);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
