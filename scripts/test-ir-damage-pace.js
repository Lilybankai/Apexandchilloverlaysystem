#!/usr/bin/env node
/**
 * scripts/test-ir-damage-pace.js — iRacing's stand-in for a damage figure.
 *
 * iRacing publishes no per-component damage, only that a repair is needed. The
 * Damage widget therefore measures what the damage COSTS: clean laps since the
 * repair bit rose against clean laps before (src/telemetry/iracing/irDamagePace.ts).
 *
 *   1. The tracker: baseline, measuring, figure, what spoils a lap, the hit's
 *      lap, a repair stop ending it, a stop that leaves the car flagged.
 *   2. The widget: PACE LOST and "lap N" on LAST HIT drawn from the frame.
 *
 * Run after `npm run build`.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', m));
const { DamagePaceTracker } = dist('telemetry/iracing/irDamagePace.js');
const UNKNOWN = -1;

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++;
  else fail++;
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name}${ok || detail === undefined ? '' : `  → ${JSON.stringify(detail)}`}`);
}

/* -------------------------------------------------------------------------- */
/*  A small driving simulator over the tracker's input                         */
/* -------------------------------------------------------------------------- */

/**
 * Drives laps of `sec` seconds at 10 Hz. The lap TIME arrives 1.5 s after the
 * line, like iRacing's, through a gate that publishes the count only then.
 */
function makeDriver() {
  const t = new DamagePaceTracker();
  const s = {
    now: 1_000_000,
    crossings: 0,
    gateLaps: 0,
    gateLast: UNKNOWN,
    pending: null, // { laps, sec, at }
    required: 'none',
    impactAtMs: 0,
    incidents: 0,
    inPit: false,
    stopActive: false,
  };
  const frame = (over = {}) => {
    if (s.pending && s.now >= s.pending.at) {
      s.gateLaps = s.pending.laps;
      s.gateLast = s.pending.sec;
      s.pending = null;
    }
    t.update({
      crossings: s.crossings,
      gateLaps: s.gateLaps,
      gateLastSec: s.gateLast,
      inPit: s.inPit,
      offTrack: false,
      caution: false,
      incidents: s.incidents,
      stopActive: s.stopActive,
      required: s.required,
      impactAtMs: s.impactAtMs,
      nowMs: s.now,
      ...over,
    });
  };
  /** One lap; `during(frac)` runs at each tick for events part-way round. */
  const lap = (sec, during) => {
    const ticks = Math.round(sec * 10);
    for (let k = 0; k < ticks; k++) {
      s.now += 100;
      if (during) during(k / ticks);
      frame();
    }
    s.crossings++;
    s.pending = { laps: s.crossings, sec, at: s.now + 1500 };
    s.now += 100;
    frame();
  };
  return { t, s, frame, lap };
}

/* -------------------------------------------------------------------------- */
console.log('\n1. The tracker');

{
  const d = makeDriver();
  d.lap(95); // out-lap from the first sighting: not seen from its start
  for (let i = 0; i < 4; i++) d.lap(92 + i * 0.1); // 92.0 92.1 92.2 92.3
  check('no episode, no state', d.t.state() === undefined);

  // The hit, part-way round: 5 crossings in, so lap 5 as the standings count it: impact + repair bit together.
  let hit = false;
  d.lap(97, (f) => {
    if (!hit && f > 0.5) {
      hit = true;
      d.s.impactAtMs = d.s.now;
      d.s.incidents += 4;
      d.s.required = 'optional';
    }
  });
  let st = d.t.state();
  check('episode starts on the repair bit', !!st, st);
  check('hit lap = the lap in progress (5)', st && st.hitLap === 5, st && st.hitLap);
  check('impact lap reported', d.t.impactLapNo() === 5, d.t.impactLapNo());
  check('baseline of 4 clean laps (out-lap excluded)', st && st.lapsBefore === 4, st && st.lapsBefore);
  check('baseline is their median (92.15)', st && Math.abs(st.beforeSec - 92.15) < 1e-6, st && st.beforeSec);
  check('the hit lap is not an "after" lap', st && st.lapsAfter === 0, st && st.lapsAfter);
  check('measuring: no figure yet', st && st.lostSec === UNKNOWN, st && st.lostSec);

  d.lap(93.5);
  d.s.now += 2000; // let the time through the gate
  d.frame();
  st = d.t.state();
  check('one lap after: measured', st && st.lapsAfter === 1, st && st.lapsAfter);
  check('lost = 93.5 - 92.15 = 1.4 s', st && st.lostSec === 1.4, st && st.lostSec);

  // An off-track lap does not count.
  d.lap(99, (f) => d.frame({ offTrack: f > 0.3 && f < 0.35 }));
  d.s.now += 2000;
  d.frame();
  st = d.t.state();
  check('a lap with an off does not count', st && st.lapsAfter === 1, st && st.lapsAfter);

  d.lap(93.3);
  d.lap(93.7);
  d.s.now += 2000;
  d.frame();
  st = d.t.state();
  check('three after-laps, median 93.5 → 1.4 s', st && st.lapsAfter === 3 && st.lostSec === 1.4, st);

  // A new incident spoils the lap it happens on.
  d.lap(93.4, (f) => {
    if (f > 0.2 && f < 0.21) d.s.incidents += 1;
  });
  d.s.now += 2000;
  d.frame();
  st = d.t.state();
  check('an incident lap is skipped (still the same three)', st && st.lostSec === 1.4, st);

  // Repair stop: in the pits, stop active then done, required clears, leave.
  d.s.inPit = true;
  d.frame();
  d.s.stopActive = true;
  d.s.now += 100;
  d.frame();
  d.s.required = 'none';
  d.s.stopActive = false;
  d.s.now += 100;
  d.frame();
  check('still in the pits: episode held', !!d.t.state());
  d.s.inPit = false;
  d.s.now += 100;
  d.frame();
  check('repaired and out: episode over', d.t.state() === undefined);
}

{
  // A stop that leaves the car flagged: baseline kept, "after" restarts.
  const d = makeDriver();
  d.lap(95);
  for (let i = 0; i < 3; i++) d.lap(90);
  let hit = false;
  d.lap(95, (f) => {
    if (!hit && f > 0.5) {
      hit = true;
      d.s.impactAtMs = d.s.now;
      d.s.required = 'optional';
    }
  });
  d.lap(92);
  d.s.now += 2000;
  d.frame();
  check('flagged: +2.0 s', d.t.state() && d.t.state().lostSec === 2, d.t.state());
  d.s.inPit = true;
  d.frame();
  d.s.stopActive = true;
  d.s.now += 100;
  d.frame();
  d.s.stopActive = false;
  d.s.now += 100;
  d.frame();
  d.s.inPit = false;
  d.s.now += 100;
  d.frame();
  const st = d.t.state();
  check('still flagged after the stop: episode kept', !!st);
  check('baseline kept (3 laps of 90)', st && st.lapsBefore === 3 && st.beforeSec === 90, st);
  check('after-laps restart from the stop', st && st.lapsAfter === 0 && st.lostSec === UNKNOWN, st);
}

{
  // Repair bit with no recent impact (e.g. damage from a slow knock): hit lap
  // = lap in progress, and fewer than 2 clean laps = no baseline.
  const d = makeDriver();
  d.lap(95);
  d.lap(90);
  d.lap(95, (f) => {
    if (f > 0.5) d.s.required = 'mandatory';
  });
  const st = d.t.state();
  check('no linked impact: hit lap = lap in progress (2)', st && st.hitLap === 2, st && st.hitLap);
  check('one clean lap before: no baseline', st && st.lapsBefore === 1 && st.beforeSec === UNKNOWN, st);
  d.lap(93);
  d.s.now += 2000;
  d.frame();
  check('no baseline: still no figure', d.t.state().lostSec === UNKNOWN, d.t.state());
}

{
  // A big kerb (impact, no repair bit) starts nothing.
  const d = makeDriver();
  d.lap(95);
  d.lap(90);
  d.lap(90, (f) => {
    if (f > 0.5 && !d.s.impactAtMs) d.s.impactAtMs = d.s.now;
  });
  check('impact without a repair bit: no episode', d.t.state() === undefined);
  check('but the impact lap is known', d.t.impactLapNo() === 2, d.t.impactLapNo());
}

{
  // reset() forgets everything.
  const d = makeDriver();
  d.lap(95);
  d.s.required = 'optional';
  d.frame();
  d.t.reset();
  check('reset clears the episode', d.t.state() === undefined && d.t.impactLapNo() === UNKNOWN);
}

/* -------------------------------------------------------------------------- */
console.log('\n2. The widget');

function el(tag) {
  const attrs = {};
  return {
    tagName: String(tag).toUpperCase(),
    children: [],
    className: '',
    textContent: '',
    hidden: false,
    style: { setProperty() {} },
    parentElement: null,
    appendChild(c) {
      this.children.push(c);
      c.parentElement = this;
      return c;
    },
    insertBefore(c) {
      return this.appendChild(c);
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return k in attrs ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    addEventListener() {},
    querySelector(sel) {
      const m = /data-role="(\w+)"/.exec(sel);
      if (m) return this.__roles ? this.__roles[m[1]] : null;
      if (sel[0] === '.') return findClass(this, sel.slice(1));
      return null;
    },
    set innerHTML(_v) {
      this.children = [];
    },
    get innerHTML() {
      return '';
    },
  };
}
function findClass(root, cls) {
  for (const c of root.children) {
    if (String(c.className).split(/\s+/).includes(cls)) return c;
    const f = findClass(c, cls);
    if (f) return f;
  }
  return null;
}
function rows(root) {
  const out = {};
  (function walk(n) {
    for (const c of n.children) {
      if (c.className === 'damage__tyre' && c.children.length === 3) {
        out[c.children[0].textContent] = { row: c, note: c.children[1], val: c.children[2] };
      }
      walk(c);
    }
  })(root);
  return out;
}

let widget = null;
const ctx = {
  window: {
    location: { search: '' },
    ApexOverlay: { registerWidget: (id, w) => { if (id === 'damage') widget = w; } },
  },
  document: { createElement: el, createElementNS: (_ns, tag) => el(tag) },
  localStorage: { getItem: () => null, setItem() {} },
  URLSearchParams,
  Date,
  Math,
};
ctx.window.localStorage = ctx.localStorage;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'overlay', 'js', 'widgets', 'damage.js'), 'utf8'), ctx, {
  filename: 'damage.js',
});
const root = el('section');
root.__roles = { mount: el('div'), meta: el('span') };
root.appendChild(root.__roles.mount);
widget.init(root, {});

const repair = (over) => ({
  required: 'optional',
  meatball: false,
  repairSec: UNKNOWN,
  optionalRepairSec: UNKNOWN,
  fastRepairsLeft: 1,
  fastRepairsUsed: 0,
  fastRepairQueued: false,
  towSec: 0,
  lastImpactG: 7.2,
  msSinceImpact: 30_000,
  lastImpactLap: 6,
  ...over,
});
const draw = (r) => widget.update({ player: { repair: r } }, {});
const pace = (o) => ({ hitLap: 6, lapsBefore: 4, lapsAfter: 2, beforeSec: 92, afterSec: 93.4, lostSec: 1.4, ...o });

draw(repair({ pace: pace() }));
let R = rows(root.__roles.mount);
check('PACE LOST row exists', !!R['PACE LOST'], Object.keys(R));
check('figure: +1.4 s/lap', R['PACE LOST'] && R['PACE LOST'].val.textContent === '+1.4 s/lap', R['PACE LOST'] && R['PACE LOST'].val.textContent);
check('red from 1 s a lap', R['PACE LOST'].row.getAttribute('data-state') === 'alarm');
check('says how many laps', R['PACE LOST'].note.textContent === '~ over 2 laps', R['PACE LOST'].note.textContent);
check('LAST HIT names its lap', /^lap 6 · /.test(R['LAST HIT'].note.textContent), R['LAST HIT'].note.textContent);

draw(repair({ pace: pace({ lostSec: 0.5, lapsAfter: 1 }) }));
check('amber under 1 s', R['PACE LOST'].row.getAttribute('data-state') === 'warn' && R['PACE LOST'].note.textContent === '~ over 1 lap');

draw(repair({ pace: pace({ lostSec: 0.1 }) }));
check('under 0.2 s reads "no loss"', R['PACE LOST'].val.textContent === 'no loss' && R['PACE LOST'].row.getAttribute('data-state') === 'ok');

draw(repair({ pace: pace({ lapsAfter: 0, afterSec: UNKNOWN, lostSec: UNKNOWN }) }));
check('measuring before the first clean lap', R['PACE LOST'].val.textContent === 'measuring', R['PACE LOST'].val.textContent);

draw(repair({ pace: pace({ lapsBefore: 1, beforeSec: UNKNOWN, lostSec: UNKNOWN }) }));
check('no baseline says so', R['PACE LOST'].note.textContent === 'no clean laps before the hit', R['PACE LOST'].note.textContent);

draw(repair({ required: 'none', lastImpactLap: undefined }));
check('whole car: no PACE LOST row', R['PACE LOST'].row.hidden === true);
check('LAST HIT without a lap still reads', /ago$/.test(R['LAST HIT'].note.textContent) && !/lap/.test(R['LAST HIT'].note.textContent), R['LAST HIT'].note.textContent);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
