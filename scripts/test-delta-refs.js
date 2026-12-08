/**
 * scripts/test-delta-refs.js — the Delta bar's reference lap (iRacing).
 * -----------------------------------------------------------------------------
 * iRacing publishes a live delta to five references (own best, session best,
 * own optimal, session optimal, own last lap — `LapDeltaToSessionLastlLap`, the
 * SDK's spelling), each with an `_OK` flag. The provider reads them into
 * `player.lap.deltaRefs` (irDeltaRefs.ts) and the Delta card's REFERENCE
 * dropdown picks which the bar shows. This checks every half of that:
 *
 *   1. readDeltaRefs: `_OK` gating, absent vars, the spelling, the -1 nudge;
 *   2. the provider over the real capture fixture — which predates these vars,
 *      so they read UNKNOWN there and `best` must equal LapDeltaToBestLap — and
 *      over the same frames with the four new channels written in;
 *   3. the widget, run in a vm: each choice, the fallback chain and its amber
 *      tag, `?ref=` pinning, and an LMU frame (no deltaRefs) left untouched;
 *   4. the card's dropdown, the real designRow run in a vm (a new panel control
 *      needs a render test, not an id test): REFERENCE label, iRacing-only
 *      `data-sims`, and the change writing widgetModes — the speedo's DESIGN
 *      row unchanged; and main.js's catalog and WIDGET_MODES in step.
 *
 * Run: npm run test:delta-refs   (after npm run build)
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));
const { readDeltaRefs } = dist('iracing/irDeltaRefs.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');

const UNKNOWN = -1;
let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/** An IrsdkFrame over a plain object, with the real reader's absent-var rules. */
function frameOf(o) {
  return {
    tick: 0,
    has: (n) => o[n] !== undefined,
    count: (n) => (o[n] === undefined ? 0 : 1),
    num: (n) => (typeof o[n] === 'number' ? o[n] : typeof o[n] === 'boolean' ? (o[n] ? 1 : 0) : NaN),
    bool: (n) => !!o[n],
  };
}

/* -------------------------------------------------------------------------- */
console.log('\n1) readDeltaRefs');
{
  const all = readDeltaRefs(frameOf({
    LapDeltaToBestLap: -0.2346, LapDeltaToBestLap_OK: true,
    LapDeltaToSessionBestLap: 0.81, LapDeltaToSessionBestLap_OK: true,
    LapDeltaToOptimalLap: 0.4, LapDeltaToOptimalLap_OK: true,
    LapDeltaToSessionOptimalLap: 1.2, LapDeltaToSessionOptimalLap_OK: true,
    LapDeltaToSessionLastlLap: -0.05, LapDeltaToSessionLastlLap_OK: true,
  }));
  check('all five read, rounded to ms', all.best === -0.235 && all.sessionBest === 0.81 && all.optimal === 0.4 &&
    all.sessionOptimal === 1.2 && all.last === -0.05, JSON.stringify(all));

  const notOk = readDeltaRefs(frameOf({
    LapDeltaToBestLap: -0.2, LapDeltaToBestLap_OK: false,
    LapDeltaToSessionBestLap: 0.81, LapDeltaToSessionBestLap_OK: true,
    LapDeltaToOptimalLap: 0.4, LapDeltaToOptimalLap_OK: false,
  }));
  check('_OK false reads UNKNOWN, the valid one still reads', notOk.best === UNKNOWN && notOk.optimal === UNKNOWN &&
    notOk.sessionBest === 0.81, JSON.stringify(notOk));
  check('vars the build does not publish read UNKNOWN', notOk.sessionOptimal === UNKNOWN && notOk.last === UNKNOWN);

  const none = readDeltaRefs(frameOf({}));
  check('an empty frame: all UNKNOWN, no throw', Object.values(none).every((v) => v === UNKNOWN), JSON.stringify(none));

  const fixed = readDeltaRefs(frameOf({ LapDeltaToSessionLastLap: 0.3, LapDeltaToSessionLastLap_OK: true }));
  check('a corrected "LastLap" spelling is read when "Lastl" is absent', fixed.last === 0.3);

  const minus1 = readDeltaRefs(frameOf({ LapDeltaToOptimalLap: -1, LapDeltaToOptimalLap_OK: true }));
  check('a real -1.000 is nudged off the UNKNOWN sentinel', minus1.optimal === -1.001);

  const nan = readDeltaRefs(frameOf({ LapDeltaToSessionBestLap: NaN, LapDeltaToSessionBestLap_OK: true }));
  check('NaN with _OK set still reads UNKNOWN', nan.sessionBest === UNKNOWN);
}

/* -------------------------------------------------------------------------- */
const FIXTURE = path.join(__dirname, 'fixtures', 'iracing-cap1');

/** Replay a capture dir; call `each(lap, raw)` on every connected own-car frame. */
function replay(dir, each) {
  const src = new CaptureSource(dir);
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
  p.start();
  let lastNow = 0;
  let threw = 0;
  while (!src.done()) {
    const t = src.peekTime();
    const now = Number.isFinite(t) ? t : lastNow + 100;
    lastNow = now;
    let fr;
    try {
      fr = p.poll(now, 100);
    } catch {
      threw++;
      continue;
    }
    if (src.done()) break;
    if (!fr.connected) continue;
    const lap = fr.player && fr.player.lap;
    if (lap) each(lap, src.raw());
  }
  p.stop && p.stop();
  return threw;
}

console.log('\n2) The provider over the capture fixture');
{
  let frames = 0;
  let withRefs = 0;
  let okFrames = 0;
  let bestMatches = 0;
  let newOnes = 0;
  const threw = replay(FIXTURE, (lap, raw) => {
    frames++;
    if (!lap.deltaRefs) return;
    withRefs++;
    const r = lap.deltaRefs;
    if (r.sessionBest !== UNKNOWN || r.optimal !== UNKNOWN || r.sessionOptimal !== UNKNOWN || r.last !== UNKNOWN) newOnes++;
    if (raw && raw.LapDeltaToBestLap_OK) {
      okFrames++;
      // A real -0.9998 rounds onto the -1 sentinel and is nudged to -1.001 —
      // it happens in this very capture.
      const want = Math.round(raw.LapDeltaToBestLap * 1000) / 1000 === UNKNOWN ? -1.001 : raw.LapDeltaToBestLap;
      if (Math.abs(r.best - want) < 0.0006) bestMatches++;
    } else if (r.best === UNKNOWN) bestMatches++;
  });
  check('replays without a throw', threw === 0, `${threw} threw`);
  check('own-car frames carry deltaRefs', frames > 0 && withRefs > 0, `${withRefs}/${frames}`);
  check('the fixture predates the new vars: they read UNKNOWN, gracefully', newOnes === 0, `${newOnes} frames`);
  check('best = LapDeltaToBestLap when _OK, UNKNOWN when not', okFrames > 0 && bestMatches === withRefs,
    `${bestMatches}/${withRefs}, ${okFrames} with _OK`);
}

console.log('\n3) The same frames with the four new channels written in');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-deltarefs-'));
  try {
    for (const f of fs.readdirSync(FIXTURE)) fs.copyFileSync(path.join(FIXTURE, f), path.join(tmp, f));
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(FIXTURE, 'frames.ndjson.gz'))).toString('utf8').split('\n');
    let n = 0;
    const out = lines.map((line) => {
      if (!line.trim()) return line;
      const o = JSON.parse(line);
      if (typeof o.LapDeltaToBestLap === 'number') {
        n++;
        const ok = !!o.LapDeltaToBestLap_OK;
        o.LapDeltaToSessionBestLap = o.LapDeltaToBestLap + 0.5;
        o.LapDeltaToSessionBestLap_OK = ok;
        o.LapDeltaToOptimalLap = o.LapDeltaToBestLap + 0.25;
        o.LapDeltaToOptimalLap_OK = ok && n % 2 === 0; // invalid on alternate frames
        o.LapDeltaToSessionOptimalLap = o.LapDeltaToBestLap + 0.75;
        o.LapDeltaToSessionOptimalLap_OK = ok;
        o.LapDeltaToSessionLastlLap = o.LapDeltaToBestLap - 0.125;
        o.LapDeltaToSessionLastlLap_OK = ok;
      }
      return JSON.stringify(o);
    });
    fs.writeFileSync(path.join(tmp, 'frames.ndjson.gz'), zlib.gzipSync(out.join('\n')));

    let seen = 0;
    let right = 0;
    let optOff = 0;
    replay(tmp, (lap, raw) => {
      if (!lap.deltaRefs || !raw || !raw.LapDeltaToBestLap_OK) return;
      seen++;
      const r = lap.deltaRefs;
      const b = raw.LapDeltaToBestLap;
      const near = (a, want) => Math.abs(a - want) < 0.0006;
      const optOk = raw.LapDeltaToOptimalLap_OK;
      if (!optOk && r.optimal === UNKNOWN) optOff++;
      if (near(r.sessionBest, b + 0.5) && near(r.sessionOptimal, b + 0.75) && near(r.last, b - 0.125) &&
        (optOk ? near(r.optimal, b + 0.25) : r.optimal === UNKNOWN)) right++;
    });
    check('every channel lands on its field', seen > 0 && right === seen, `${right}/${seen}`);
    check('an _OK false frame reads UNKNOWN through the provider', optOff > 0, `${optOff} frames`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* -------------------------------------------------------------------------- */
/** A small DOM element: enough for delta.js and designRow. */
function el(tag) {
  const attrs = {};
  const e = {
    tagName: String(tag).toUpperCase(),
    children: [],
    className: '',
    textContent: '',
    title: '',
    id: '',
    value: '',
    dataset: {},
    style: { setProperty() {} },
    listeners: {},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    addEventListener(k, fn) { this.listeners[k] = fn; },
    querySelector(sel) {
      const m = /data-role="(\w+)"/.exec(sel);
      if (m && this.__roles) return this.__roles[m[1]];
      return null;
    },
    set innerHTML(_v) { this.children = []; },
    get innerHTML() { return ''; },
  };
  return e;
}
const findClass = (root, cls) => {
  if (root.className === cls) return root;
  for (const c of root.children) {
    const f = findClass(c, cls);
    if (f) return f;
  }
  return null;
};

/** Boot widgets/delta.js in a vm; returns { update(frame), setModes(map), root, ref }. */
function bootWidget(search) {
  let widget = null;
  const listeners = [];
  const ctx = {
    window: {
      location: { search: search || '' },
      ApexOverlay: { registerWidget: (id, w) => { if (id === 'delta') widget = w; } },
      ApexAppearance: { onModes: (cb) => { listeners.push(cb); cb({}); } },
    },
    document: { createElement: el },
    URLSearchParams,
    isFinite,
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'overlay', 'js', 'widgets', 'delta.js'), 'utf8'), ctx, { filename: 'delta.js' });
  const root = el('section');
  root.__roles = { mount: el('div'), ref: el('span') };
  root.__roles.ref.textContent = 'vs BEST'; // the shell's header text
  widget.init(root, {});
  const value = findClass(root.__roles.mount, 'delta__value');
  const ref = root.__roles.ref;
  return {
    root,
    ref,
    value,
    update: (frame) => widget.update(frame, { fmt: { UNKNOWN } }),
    setModes: (m) => listeners.forEach((cb) => cb(m)),
  };
}

const lapFrame = (delta, refs, tLast) => ({
  player: {
    lap: { current: 40, last: 90, best: 89, delta, sector: 2, ...(refs ? { deltaRefs: refs } : {}) },
    paceDeltas: { predictedLapSec: 89.5, tSession: delta, tAllTime: UNKNOWN, tLast: tLast === undefined ? UNKNOWN : tLast },
  },
});
const REFS = { best: -0.2, sessionBest: 0.6, optimal: 0.3, sessionOptimal: 0.9, last: -0.4 };

console.log('\n4) The widget (vm)');
{
  const w = bootWidget('');
  w.update(lapFrame(-0.2, null));
  check('LMU frame (no deltaRefs): own delta, header stays vs BEST', w.value.textContent === '−0.20' && w.ref.textContent === 'vs BEST',
    `${w.value.textContent} / "${w.ref.textContent}"`);
  check('and the bar state is ahead as before', w.root.getAttribute('data-delta') === 'ahead');

  w.update(lapFrame(-0.2, REFS));
  check('iRacing default: my best, header vs BEST', w.value.textContent === '−0.20' && w.ref.textContent === 'vs BEST' &&
    w.ref.getAttribute('data-fallback') === '0', `${w.value.textContent} ${w.ref.textContent}`);

  const want = { sessbest: ['+0.60', 'SESS BEST'], optimal: ['+0.30', 'OPTIMAL'], sessopt: ['+0.90', 'SESS OPT'], last: ['−0.40', 'LAST'] };
  for (const [mode, [txt, tag]] of Object.entries(want)) {
    w.setModes({ delta: mode });
    w.update(lapFrame(-0.2, REFS));
    check(`${mode}: ${txt} tagged ${tag}`, w.value.textContent === txt && w.ref.textContent === 'vs ' + tag &&
      w.ref.getAttribute('data-fallback') === '0', `${w.value.textContent} ${w.ref.textContent}`);
  }

  w.setModes({ delta: 'sessbest' });
  w.update(lapFrame(-0.2, { ...REFS, sessionBest: UNKNOWN }));
  check('session best invalid: falls back to my best, amber', w.value.textContent === '−0.20' &&
    w.ref.textContent === 'vs BEST' && w.ref.getAttribute('data-fallback') === '1', `${w.value.textContent} ${w.ref.textContent}`);

  w.setModes({ delta: 'sessopt' });
  w.update(lapFrame(-0.2, { ...REFS, sessionOptimal: UNKNOWN }));
  check('session optimal invalid: my optimal next', w.value.textContent === '+0.30' && w.ref.textContent === 'vs OPTIMAL' &&
    w.ref.getAttribute('data-fallback') === '1');

  w.setModes({ delta: 'last' });
  w.update(lapFrame(-0.2, { ...REFS, last: UNKNOWN }, 0.15));
  check("last invalid: the app's own last-lap delta, still LAST, not amber", w.value.textContent === '+0.15' &&
    w.ref.textContent === 'vs LAST' && w.ref.getAttribute('data-fallback') === '0', `${w.value.textContent} ${w.ref.textContent}`);
  w.update(lapFrame(-0.2, { ...REFS, last: UNKNOWN }));
  check('and with neither: my best, amber', w.value.textContent === '−0.20' && w.ref.textContent === 'vs BEST' &&
    w.ref.getAttribute('data-fallback') === '1');

  w.setModes({ delta: 'optimal' });
  w.update(lapFrame(UNKNOWN, { best: UNKNOWN, sessionBest: UNKNOWN, optimal: UNKNOWN, sessionOptimal: UNKNOWN, last: UNKNOWN }));
  check('nothing valid: a blank bar that still names the pick', w.value.textContent === '—' &&
    w.ref.textContent === 'vs OPTIMAL' && w.root.getAttribute('data-delta') === 'none');

  w.setModes({ delta: 'best' });
  w.update(lapFrame(UNKNOWN, { ...REFS, best: -1.001 }));
  check("my best at a real -1.000 (lap.delta can't carry it) still shows", w.value.textContent === '−1.00' &&
    w.ref.textContent === 'vs BEST', w.value.textContent);

  w.setModes({ delta: 'bogus' });
  w.update(lapFrame(-0.2, REFS));
  check('an unknown mode reads as my best', w.ref.textContent === 'vs BEST');

  w.setModes({ delta: 'sessbest' });
  w.update(lapFrame(-0.2, null));
  check('a picked reference does nothing on LMU', w.value.textContent === '−0.20' && w.ref.textContent === 'vs BEST');

  const pinned = bootWidget('?ref=last');
  pinned.setModes({ delta: 'sessbest' });
  pinned.update(lapFrame(-0.2, REFS));
  check('?ref= pins the reference over the card', pinned.value.textContent === '−0.40' && pinned.ref.textContent === 'vs LAST');
}

/* -------------------------------------------------------------------------- */
console.log('\n5) The card dropdown (real designRow, vm)');
{
  const panel = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'control-panel.js'), 'utf8');
  const a = panel.indexOf('  function designRow(o) {');
  const b = panel.indexOf('\n  function ', a + 10);
  check('designRow found in control-panel.js', a > 0 && b > a);
  const sent = [];
  const ctx = { document: { createElement: el }, window: { apex: { updateSettings: (p) => sent.push(p) } } };
  vm.createContext(ctx);
  vm.runInContext(panel.slice(a, b) + '\nthis.designRow = designRow;', ctx, { filename: 'designRow' });

  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  const cat = /\{\s*id: 'delta',[\s\S]*?designs: \[([\s\S]*?)\],\s*\},/.exec(main);
  const ids = cat ? [...cat[1].matchAll(/id: '(\w+)', label: '([^']+)'/g)].map((m) => ({ id: m[1], label: m[2] })) : [];
  const modes = /\n  delta: \[([^\]]*)\]/.exec(main);
  const modeIds = modes ? [...modes[1].matchAll(/'(\w+)'/g)].map((m) => m[1]) : [];
  check('catalog designs and WIDGET_MODES.delta agree, best first', ids.length === 5 &&
    ids.map((d) => d.id).join() === modeIds.join() && modeIds[0] === 'best', `${ids.map((d) => d.id)} | ${modeIds}`);
  check('every mode is a server-safe slug', modeIds.every((m) => /^[a-z][a-z0-9]{0,23}$/i.test(m)));
  check("the delta entry is iRacing-gated and labelled", /id: 'delta',[\s\S]{0,900}designsLabel: 'REFERENCE',\s*designsSims: \['iracing'\]/.test(main));

  let row;
  try {
    row = ctx.designRow({ id: 'delta', label: 'Delta', designs: ids, design: 'optimal', designsLabel: 'REFERENCE', designsSims: ['iracing'] });
  } catch (e) {
    check('renders without a throw', false, e.message);
  }
  if (row) {
    const [label, select] = row.children;
    check('renders: label REFERENCE', label.textContent === 'REFERENCE');
    check('row tagged data-sims="iracing" (hidden on LMU by hub.css)', row.dataset.sims === 'iracing');
    check('five options, current selection shown', select.children.length === 5 && select.value === 'optimal');
    check('aria label names the reference', /reference/.test(select.getAttribute('aria-label') || ''));
    select.value = 'sessbest';
    select.listeners.change();
    select.value = 'best';
    select.listeners.change();
    check('a change writes widgetModes; the default clears it', sent.length === 2 &&
      sent[0].widgetModes.delta === 'sessbest' && sent[1].widgetModes.delta === null, JSON.stringify(sent));
  }
  const speedo = ctx.designRow({ id: 'speedo', label: 'Speedo Cluster', designs: [{ id: 'apex', label: 'Apex' }] });
  check("the speedo's row is unchanged: DESIGN, every sim", speedo.children[0].textContent === 'DESIGN' &&
    speedo.dataset.sims === undefined && /design/.test(speedo.children[1].getAttribute('aria-label')));
  const css = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'hub.css'), 'utf8');
  check('hub.css still hides [data-sims] rows for other sims', /html\[data-sim="iracing"\] \[data-sims\]:not\(\[data-sims~="iracing"\]\)/.test(css) &&
    /html:not\(\[data-sim="iracing"\]\)(?::not\(\[data-sim="\w+"\]\))* \[data-sims\]:not\(\[data-sims~="lmu"\]\)/.test(css));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
