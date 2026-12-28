/**
 * scripts/test-delta-sectors.js — purple / green / yellow sectors on the Delta bar.
 * -----------------------------------------------------------------------------
 * The Delta bar's strip of sector colours (Carl's list, 2026-12-28). Checks
 * every half of it:
 *
 *   1. SectorStatusTracker: the colour rules (purple = class best, green = own
 *      best, yellow = slower, none = untimed), ties, gaps, the pit lane, the
 *      few seconds the finished lap stays up, restarts, the live sector;
 *   2. SectorCrossingClock: sectors timed off a lap fraction — interpolation,
 *      the wrap over the line, teleports and pit road breaking the chain;
 *   3. the LMU glue on synthetic REST rows: our own sectors from
 *      currentSectorTime1/2 and the last lap, the class's laps as purple, a
 *      stale boundary clock ignored, other classes ignored;
 *   4. the RaceRoom glue on a synthetic player block;
 *   5. iRacing over the real capture (Winton, four sectors): marks appear,
 *      and the sectors timed off position agree with the lap recorder's own;
 *   6. the widget in a vm: segments, colours, the live outline, the setting
 *      and `?sectors=` pin, and an older frame without marks left alone;
 *   7. the settings plumbing: main.js default/normaliser/merge, server,
 *      appearance.js, the card row and the gallery.
 *
 * Run: npm run build && node scripts/test-delta-sectors.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));
const { SectorStatusTracker, SectorCrossingClock, splitsOf, sectorIndexOf, HOLD_SEC } = dist('sectorStatus.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};
const J = (v) => JSON.stringify(v);

/* -------------------------------------------------------------------------- */
console.log('\n1) SectorStatusTracker');
{
  const t = new SectorStatusTracker();
  t.session('a');
  // Lap 1: nothing known yet — the first time a sector is driven it is the best.
  check('first sector ever is purple', t.completeOwn(1, 0, 30) === 'purple');
  t.noteField(1, 40); // a rival in our class has done S2 in 40.0
  check('slower than the class, but our first: green', t.completeOwn(1, 1, 41) === 'green');
  check('faster than the class: purple', t.completeOwn(1, 2, 39) === 'purple');
  check('a repeat call keeps the first verdict', t.completeOwn(1, 2, 99) === 'purple');
  let s = t.snapshot(1, 2, 3, 100);
  check('snapshot: three done, nothing being driven', J(s.done) === J(['purple', 'green', 'purple']) && s.current === -1, J(s));

  // Lap 2 begins: the finished lap stays up for HOLD_SEC, then clears.
  s = t.snapshot(2, 0, 3, 1.0);
  check('the finished lap holds into the next', J(s.done) === J(['purple', 'green', 'purple']) && s.current === -1, J(s));
  s = t.snapshot(2, 0, 3, HOLD_SEC + 0.1);
  check('then the strip clears', J(s.done) === J([]) && s.current === 0, J(s));
  check('slower than our own best: yellow', t.completeOwn(2, 0, 30.5) === 'yellow');
  check('a tie with our best counts as the best (green)', t.completeOwn(2, 1, 41.0004) === 'green');
  t.noteField(2, 38); // someone in class goes quicker in S3
  check('our best but not the class best: green', t.completeOwn(2, 2, 38.5) === 'green');
  s = t.snapshot(3, 0, 3, 0.5);
  check('hold shows lap 2', J(s.done) === J(['yellow', 'green', 'green']), J(s));

  // A lap with an untimed sector, and a sector never seen finishing.
  check('untimed (NaN) is none', t.completeOwn(3, 1, NaN) === 'none');
  s = t.snapshot(3, 2, 3, 60);
  check('the sector before it, never seen, is a grey gap', J(s.done) === J(['none', 'none']) && s.current === 2, J(s));

  // Pit lane: the sector we are in and the rest of the lap are untimed.
  t.snapshot(4, 0, 3, 10);
  check('S1 before the pit entry still judged', t.completeOwn(4, 0, 29) === 'purple');
  t.pit(4, 2);
  t.completeOwn(4, 1, 40.5);
  check('S3 of an in-lap is none', t.completeOwn(4, 2, 30) === 'none');
  check('and did not become a best', t.completeOwn(5, 2, 38.4) === 'green');

  // Field references fold from cumulative clocks, all-or-nothing.
  check('splitsOf: cumulative clocks to splits', J(splitsOf(30, 70, 108)) === J([30, 40, 38]));
  check('splitsOf: a missing clock is no lap', splitsOf(30, -1, 108) === null && splitsOf(30, 70, 60) === null);

  // A new session forgets everything.
  t.session('b');
  check('new session: first sector purple again', t.completeOwn(1, 0, 35) === 'purple');
  // Laps going backwards (a restart) start a fresh lap.
  t.completeOwn(9, 0, 30);
  t.snapshot(9, 1, 3, 40);
  s = t.snapshot(2, 0, 3, 5);
  check('the lap count going back restarts the strip', s && J(s.done) === J([]), J(s));
  check('fewer than two sectors is no strip', t.snapshot(2, 0, 1, 5) === undefined);
}
{
  console.log('   live sector (iRacing optimal deltas)');
  const t = new SectorStatusTracker();
  t.session('live');
  // Sector 0 seen from its start: base taken on its first frame.
  t.snapshot(1, 0, 3, 0.1, 0, 0); // first ever frame: no trusted base
  t.completeOwn(1, 0, 30);
  let s = t.snapshot(1, 1, 3, 30.1, 0.1, 0.4); // S2's first frame: base
  check('no colour on the sector\'s first frame', s.live === undefined, J(s));
  s = t.snapshot(1, 1, 3, 35, 0.05, 0.45);
  check('gaining on our best sectors: green', s.live === 'green', J(s));
  s = t.snapshot(1, 1, 3, 36, 0.05, 0.35);
  check('gaining on the session optimal too: purple', s.live === 'purple', J(s));
  s = t.snapshot(1, 1, 3, 37, 0.2, 0.5);
  check('losing to our best: yellow', s.live === 'yellow', J(s));
  s = t.snapshot(1, 1, 3, 38, NaN, NaN);
  check('the sim\'s delta invalid: no live colour', s.live === undefined, J(s));

  const u = new SectorStatusTracker();
  u.session('mid');
  u.snapshot(1, 1, 3, 40, 0.3, 0.3); // arrived mid-sector
  s = u.snapshot(1, 1, 3, 41, 0.1, 0.1);
  check('a base picked up mid-sector is never trusted', s.live === undefined, J(s));
}

/* -------------------------------------------------------------------------- */
console.log('\n2) SectorCrossingClock');
{
  const c = new SectorCrossingClock();
  const bounds = [0.3, 0.65];
  // A car lapping at a steady 100 s a lap, sampled at 60 Hz from pct 0.9.
  const events = [];
  let t = 0;
  for (let k = 0; k <= 60 * 230; k++) {
    t = k / 60;
    const pct = (0.9 + t / 100) % 1;
    for (const e of c.update(7, pct, t, bounds)) events.push(e);
  }
  const timed = events.filter((e) => Number.isFinite(e.sec));
  check('the first crossing is untimed (no line before it)', events.length > 0 && !Number.isFinite(events[0].sec));
  check('sectors timed to the millisecond', timed.length >= 4 &&
    timed.every((e) => Math.abs(e.sec - [30, 35, 35][e.sector] ) < 0.001), timed.map((e) => e.sector + ':' + e.sec.toFixed(4)).join(' '));
  check('the line is the last sector', events.some((e) => e.line && e.sector === 2));
  check('laps counted at each line', c.lapOf(7) === events.filter((e) => e.line).length, c.lapOf(7));
  check('lap clock runs from the line', Math.abs(c.lapClock(7, t) - ((t - 10) % 100)) < 0.01, c.lapClock(7, t).toFixed(3));

  // A teleport breaks the chain and starts a fresh lap.
  const lapsBefore = c.lapOf(7);
  c.update(7, 0.1, t + 1 / 60, bounds);
  check('a jump starts a fresh lap', c.lapOf(7) === lapsBefore + 1);
  const after = [];
  for (let k = 2; k < 60 * 30; k++) for (const e of c.update(7, 0.1 + (k - 1) / 6000, t + k / 60, bounds)) after.push(e);
  check('the first line after a jump is untimed', after.length && !Number.isFinite(after[0].sec), J(after[0]));

  // Pit road breaks the chain.
  const d = new SectorCrossingClock();
  let out = [];
  for (let k = 0; k < 60 * 40; k++) {
    const tt = k / 60;
    const pct = 0.2 + tt / 100;
    out = out.concat(d.update(1, pct, tt, bounds, tt > 5 && tt < 8));
  }
  check('a sector through pit road is untimed', out.length && out.every((e) => !Number.isFinite(e.sec)), J(out));
  check('off-world (-1) is no sample', d.update(1, -1, 50, bounds).length === 0);
  check('sectorIndexOf', sectorIndexOf(0.1, bounds) === 0 && sectorIndexOf(0.3, bounds) === 1 && sectorIndexOf(0.99, bounds) === 2 && sectorIndexOf(-1, bounds) === -1);
}

/* -------------------------------------------------------------------------- */
console.log('\n3) LMU (synthetic REST rows)');
{
  const { LmuRestProvider } = dist('lmuRestProvider.js');
  const p = new LmuRestProvider({ verbose: false });
  const me = (o) => ({ slotID: 1, player: true, carClass: 'GT3', lapsCompleted: 4, lastLapTime: 110, lastSectorTime1: 31, lastSectorTime2: 72,
    bestLapTime: 109, bestLapSectorTime1: 30.5, bestLapSectorTime2: 71, sector: 'SECTOR1', ...o });
  const rival = { slotID: 2, carClass: 'GT3', lapsCompleted: 5, lastLapTime: 108, lastSectorTime1: 30, lastSectorTime2: 70,
    bestLapTime: 108, bestLapSectorTime1: 30, bestLapSectorTime2: 70 };
  const hyper = { slotID: 3, carClass: 'Hypercar', lapsCompleted: 6, lastLapTime: 95, lastSectorTime1: 25, lastSectorTime2: 60,
    bestLapTime: 95, bestLapSectorTime1: 25, bestLapSectorTime2: 60 };
  const cars = (m) => [m, rival, hyper];
  const step = (o, clock) => { const m = me(o); return p.updateSectorMarks(cars(m), m, 'spa|PRACTICE', clock); };

  let s = step({}, 2);
  check('three sectors; a lap never seen is not invented', s && s.count === 3 && s.done.length === 0, J(s));
  // Start of lap 5: currentSectorTime1 still holds last lap's S1 (31) — ignored.
  s = step({ lapsCompleted: 4, sector: 'SECTOR2', currentSectorTime1: 31 }, 31.5);
  check('a boundary clock equal to last lap\'s is not believed', J(s.done.slice(0, 1)) !== J(['green']) || s.done.length === 0, J(s));
  const p2 = new LmuRestProvider({ verbose: false });
  const step2 = (o, clock) => { const m = me(o); return p2.updateSectorMarks(cars(m), m, 'spa|PRACTICE', clock); };
  step2({ lapsCompleted: 4, sector: 'SECTOR1' }, 5);
  s = step2({ lapsCompleted: 4, sector: 'SECTOR2', currentSectorTime1: 30.2 }, 30.3);
  check('S1 30.2: our best (best lap had 30.5) but the rival did 30.0 — green', s.done[0] === 'green', J(s));
  s = step2({ lapsCompleted: 4, sector: 'SECTOR3', currentSectorTime1: 30.2, currentSectorTime2: 69.5 }, 69.6);
  check('S2 39.3: quicker than the class (40) — purple', s.done[1] === 'purple', J(s));
  check('the Hypercar\'s 35 s S2 is another class — ignored', s.done[1] === 'purple');
  // Over the line: lap count up, last lap = 107.9, S3 = 107.9 - 69.5 = 38.4 (rival 38, ours 38 best-lap bound).
  s = step2({ lapsCompleted: 5, sector: 'SECTOR1', lastLapTime: 107.9, lastSectorTime1: 30.2, lastSectorTime2: 69.5 }, 0.4);
  check('at the line the lap stays up with its S3 judged', s.current === -1 && s.done.length === 3 && s.done[2] === 'yellow', J(s));
  s = step2({ lapsCompleted: 5, sector: 'SECTOR1', lastLapTime: 107.9, lastSectorTime1: 30.2, lastSectorTime2: 69.5 }, 5);
  check('and clears after the hold', s.done.length === 0 && s.current === 0, J(s));
  // A voided lap: LMU withholds the clocks.
  s = step2({ lapsCompleted: 6, sector: 'SECTOR1', lastLapTime: -1, lastSectorTime1: -1, lastSectorTime2: -1 }, 1);
  check('a voided lap\'s last sector is none', s.done[2] === 'none', J(s));
  // The pit lane.
  step2({ lapsCompleted: 6, sector: 'SECTOR2', pitState: 'ENTERING', currentSectorTime1: 31.5 }, 40);
  s = step2({ lapsCompleted: 6, sector: 'SECTOR3', pitState: 'ENTERING', currentSectorTime1: 31.5, currentSectorTime2: 75 }, 76);
  check('S1 finished before the pit lane is judged; the pit-lane sector is none', s.done[0] === 'yellow' && s.done[1] === 'none', J(s));
}

/* -------------------------------------------------------------------------- */
console.log('\n4) RaceRoom (synthetic player block)');
{
  const { R3eProvider } = dist('r3e/r3eProvider.js');
  const p = new R3eProvider({}, { source: { open() { return false; }, read() { return null; }, close() {} } });
  const player = (o) => ({ classId: 10, completedLaps: 2, lapTimeCurrent: 10, sectorCurrentCum: [-1, -1, -1],
    sectorPreviousCum: [-1, -1, -1], lapTimePrevious: -1, lapTimeBest: -1, inPitlane: false, ...o });
  const rivalRow = { view: { classId: 10, bestLapMs: 100000 }, bestS1: 30, bestS2: 65 };
  const otherClass = { view: { classId: 11, bestLapMs: 80000 }, bestS1: 20, bestS2: 45 };
  const meRow = { view: { classId: 10 }, bestS1: -1, bestS2: -1 };
  const rows = [rivalRow, otherClass, meRow];
  const step = (o, sector) => p.updateSectorMarks('k', player(o), sector, rows, meRow);
  let s = step({}, 1);
  check('three sectors', s && s.count === 3 && s.current === 0, J(s));
  // Stale values from the lap before, ahead of the lap clock: ignored.
  s = step({ lapTimeCurrent: 3, sectorCurrentCum: [31, 70, -1] }, 2);
  check('a clock ahead of the lap time is stale', s.done.length === 0, J(s));
  s = step({ lapTimeCurrent: 29.5, sectorCurrentCum: [29.4, -1, -1] }, 2);
  check('S1 29.4 beats the class (30): purple', s.done[0] === 'purple', J(s));
  s = step({ lapTimeCurrent: 66, sectorCurrentCum: [29.4, 65.9, -1] }, 0);
  check('S2 36.5 slower than the class (35): green (our first)', s.done[1] === 'green', J(s));
  s = step({ completedLaps: 3, lapTimeCurrent: 0.5, sectorCurrentCum: [-1, -1, -1], sectorPreviousCum: [29.4, 65.9, 101], lapTimePrevious: 101 }, 1);
  check('the line: S3 from the previous lap', s.done.length === 3 && s.done[2] === 'green' && s.current === -1, J(s));
  s = step({ completedLaps: 4, lapTimeCurrent: 0.5, sectorPreviousCum: [29, 66, 100], lapTimePrevious: 115 }, 1);
  check('previous-lap clocks that do not close on the lap time are none', s.done[2] === 'none', J(s));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) iRacing over the capture (Winton, four sectors)');
{
  const { CaptureSource } = dist('iracing/captureSource.js');
  const { IRacingProvider } = dist('iracing/iracingProvider.js');
  const records = [];
  const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: (r) => records.push(r), persistReferences: false });
  const own = []; // [lap, sector, sec, mark]
  const orig = p.sectorStatus.completeOwn.bind(p.sectorStatus);
  p.sectorStatus.completeOwn = (lap, i, sec) => {
    const before = p.sectorStatus.cur && p.sectorStatus.cur.lap === lap ? p.sectorStatus.cur.marks[i] : undefined;
    const m = orig(lap, i, sec);
    if (before === undefined && m !== null) own.push([lap, i, sec, m]);
    return m;
  };
  p.start();
  const marks = new Set();
  let four = 0;
  let last = 0;
  while (!src.done()) {
    const t = src.peekTime();
    const now = Number.isFinite(t) ? t : last + 100;
    last = now;
    const fr = p.poll(now, 100);
    const m = fr && fr.player && fr.player.lap && fr.player.lap.sectorMarks;
    if (m) {
      if (m.count === 4) four++;
      for (const x of m.done) marks.add(x);
    }
  }
  p.stop();
  check('marks ride on the frame, four sectors', four > 100, four);
  check('green, purple and yellow all appear over the session', marks.has('green') && marks.has('purple') && marks.has('yellow'), [...marks].join(','));
  // Our sectors timed off position against the lap recorder's (trace clock).
  const rec = records.filter((r) => Array.isArray(r.sectorsMs) && r.sectorsMs.length === 4);
  const timed = own.filter((o) => Number.isFinite(o[2]));
  let matched = 0;
  let worst = 0;
  for (const r of rec) {
    const hit = [0, 1, 2, 3].map((i) => timed.find((o) => o[1] === i && Math.abs(o[2] * 1000 - r.sectorsMs[i]) < 30));
    if (hit.every(Boolean)) {
      matched++;
      hit.forEach((o, i) => { worst = Math.max(worst, Math.abs(o[2] * 1000 - r.sectorsMs[i])); });
    }
  }
  check('every recorded lap\'s four sectors are matched within 30 ms', rec.length >= 3 && matched === rec.length, `${matched}/${rec.length}, worst ${worst.toFixed(1)} ms`);
  check('the out-lap (pit lane) sectors are none', own.some((o) => o[3] === 'none' && Number.isFinite(o[2])));
}

/* -------------------------------------------------------------------------- */
console.log('\n6) The widget (vm)');
function el(tag) {
  const attrs = {};
  return {
    tagName: String(tag).toUpperCase(),
    children: [],
    className: '',
    textContent: '',
    title: '',
    style: { setProperty() {} },
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    removeAttribute(k) { delete attrs[k]; },
    querySelector(sel) {
      const m = /data-role="(\w+)"/.exec(sel);
      return m && this.__roles ? this.__roles[m[1]] : null;
    },
    set innerHTML(_v) { this.children = []; },
    get innerHTML() { return ''; },
  };
}
const findClass = (root, cls) => {
  if (root.className === cls) return root;
  for (const c of root.children) {
    const f = findClass(c, cls);
    if (f) return f;
  }
  return null;
};
function bootWidget(search, view) {
  let widget = null;
  const ctx = {
    window: {
      location: { search: search || '' },
      ApexOverlay: { registerWidget: (id, w) => { if (id === 'delta') widget = w; } },
      ApexAppearance: { onModes: (cb) => cb({}), deltaView: () => view.v },
    },
    document: { createElement: el },
    URLSearchParams,
    isFinite,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'overlay', 'js', 'widgets', 'delta.js'), 'utf8'), ctx, { filename: 'delta.js' });
  const root = el('section');
  root.__roles = { mount: el('div'), ref: el('span') };
  widget.init(root, {});
  const strip = findClass(root.__roles.mount, 'delta__sectors');
  return {
    root,
    strip,
    update: (lap) => widget.update({ player: { lap: { current: 10, last: -1, best: -1, delta: 0.2, sector: 1, ...lap } } }, { fmt: { UNKNOWN: -1 } }),
    segs: () => strip.children.map((c) => c.getAttribute('data-mark') + (c.getAttribute('data-live') ? '/' + c.getAttribute('data-live') : '')),
  };
}
{
  const view = { v: { sectors: 'on' } };
  const w = bootWidget('', view);
  check('the strip is in the widget, under the bar', !!w.strip);
  w.update({});
  check('no marks on the frame (older app): strip hidden', w.root.getAttribute('data-sectors') === 'off');
  w.update({ sectorMarks: { count: 3, done: ['purple', 'yellow'], current: 2 } });
  check('three segments: purple, yellow, the live one', J(w.segs()) === J(['purple', 'yellow', 'live']) && w.root.getAttribute('data-sectors') === 'on', J(w.segs()));
  w.update({ sectorMarks: { count: 4, done: ['green'], current: 1, live: 'purple' } });
  check('iRacing four sectors, live heading purple', J(w.segs()) === J(['green', 'live/purple', 'todo', 'todo']), J(w.segs()));
  w.update({ sectorMarks: { count: 4, done: ['green', 'none'], current: 2 } });
  check('the live colour clears when the sim has none; grey for untimed', J(w.segs()) === J(['green', 'none', 'live', 'todo']), J(w.segs()));
  view.v = { sectors: 'off' };
  w.update({ sectorMarks: { count: 4, done: ['green', 'none'], current: 2 } });
  check('the card\'s Sectors switch off hides the strip', w.root.getAttribute('data-sectors') === 'off');
  const pinned = bootWidget('?sectors=on', view);
  pinned.update({ sectorMarks: { count: 3, done: [], current: 0 } });
  check('?sectors=on pins it over the setting', pinned.root.getAttribute('data-sectors') === 'on');
  const off = bootWidget('?sectors=off', { v: { sectors: 'on' } });
  off.update({ sectorMarks: { count: 3, done: [], current: 0 } });
  check('?sectors=off pins it off', off.root.getAttribute('data-sectors') === 'off');
  const noApi = bootWidget('', { v: null });
  noApi.update({ sectorMarks: { count: 3, done: ['green'], current: 1 } });
  check('no setting yet: on by default', noApi.root.getAttribute('data-sectors') === 'on');
}

/* -------------------------------------------------------------------------- */
console.log('\n7) Settings plumbing');
{
  const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const main = read('electron/main.js');
  check('main: default is on', /delta: \{ sectors: 'on' \}/.test(main));
  const fnSrc = /function normalizeDeltaView\(v\) \{[\s\S]*?\r?\n\}/.exec(main);
  const normalizeDeltaView = vm.runInNewContext('(' + (fnSrc ? fnSrc[0] : 'function(){return{}}') + ')');
  check('main: normaliser keeps off, defaults the rest to on',
    normalizeDeltaView({ sectors: 'off' }).sectors === 'off' && normalizeDeltaView({ sectors: 'x' }).sectors === 'on' &&
      normalizeDeltaView(undefined).sectors === 'on');
  check('main: loaded, sent to overlays, merged, and on the delta card',
    /delta: normalizeDeltaView\(stored\.delta\)/.test(main) && /delta: normalizeDeltaView\(s\.delta\)/.test(main) &&
      /partial\.delta && typeof partial\.delta === 'object'/.test(main) &&
      /deltaView: o\.id === 'delta' \? normalizeDeltaView\(settings\.delta\)/.test(main));
  const server = read('src/server/index.ts');
  check('server: copies delta into the OBS appearance', /next\?\.delta && typeof next\.delta === 'object'/.test(server) && /delta: \{ sectors: 'on' \}/.test(server));
  const ap = read('overlay/js/appearance.js');
  check('appearance.js: applied on push and poll, with a getter', /applyDelta\(appearance\.delta\)/.test(ap) && /applyDelta\(cfg\.delta\)/.test(ap) && /deltaView: function/.test(ap));
  const panel = read('electron/control-panel/control-panel.js');
  check('card: SECTORS row exists and is offered on the delta card', /function deltaRow\(o\)/.test(panel) && /if \(o\.deltaView\) li\.appendChild\(deltaRow\(o\)\)/.test(panel) && /trackmapRow, deltaRow \}/.test(panel));
  // Render the real row in a vm and flip it.
  const s0 = panel.indexOf('  function deltaRow(o) {');
  const s1 = panel.slice(s0).search(/\r?\n  \}\r?\n/) + s0;
  const sent = [];
  const ctx = { document: { createElement: (t) => { const e = el(t); e.addEventListener = (k, fn) => { e['on' + k] = fn; }; return e; } },
    window: { apex: { updateSettings: (v) => { sent.push(v); return Promise.resolve(); } } } };
  vm.createContext(ctx);
  vm.runInContext(panel.slice(s0, s1 + 6) + '\nthis.deltaRow = deltaRow;', ctx);
  const row = ctx.deltaRow({ id: 'delta', label: 'Delta', deltaView: { sectors: 'on' } });
  const select = row.children[1];
  check('card row: label SECTORS, On/Off, shows the stored value', row.children[0].textContent === 'SECTORS' && select.children.length === 2 && select.value === 'on');
  select.value = 'off';
  select.onchange();
  check('card row: a change writes settings.delta', J(sent) === J([{ delta: { sectors: 'off' } }]), J(sent));
  const gallery = read('electron/control-panel/overlay-gallery.js');
  check('gallery: the detail page shows it under What to show', /rows\.deltaRow\(o\)/.test(gallery));
  const css = read('overlay/css/overlay.css');
  check('css: the four colours are styled', ['purple', 'green', 'yellow', 'none'].every((m) => css.includes(`.delta__sec[data-mark="${m}"]`)));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
