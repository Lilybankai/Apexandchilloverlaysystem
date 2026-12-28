/**
 * scripts/test-standings-columns.js — every element of a standings / relative
 * row can be switched off, and the relative panel draws VE.
 * -----------------------------------------------------------------------------
 * A streamer's ask (2026-12): "If I have the text the size I want it, it crops
 * the names. I would turn off the gap … best lap and possibly last lap. I would
 * have the name and VE in standings and that's about it." And: "add a VE option
 * to the relative." The pins:
 *
 *   1. main.js: the normalisers keep every new switch, default it ON, and turn
 *      anything but 'off' back into the default (a config from before the
 *      switches existed is the tower it always was).
 *   2. the server: setAppearance carries every switch through — the trap that
 *      has silently cost OBS sources three settings before — and one switch
 *      sent alone changes that switch alone.
 *   3. the tower, run from the real source against a DOM stub: each column
 *      switch collapses its <col> to 0 and sets its data-* attribute (the pit
 *      column keeps its 8px gutter); the in-cell marks are not drawn; the
 *      `?standings=` URL pins them; VE is still LMU-only.
 *   4. the stylesheet: an off column is collapsed, never display:none, and the
 *      relative name is no longer capped at a fixed 200px.
 *   5. the relative panel: VE on an LMU frame (the tower's % and states), not
 *      on iRacing / RaceRoom, not when the field has no energy; the ve / gap /
 *      pit / num switches from the app and the URL.
 *   6. the control panel's real builders, in a vm: the chips show the stored
 *      state, VE / RATINGS are LMU-tagged, a click sends one field.
 *
 * Run: npm run test:standings-columns (after `npm run build`, for section 2).
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
};

const TOWER_KEYS = ['place', 'gained', 'num', 'classdot', 'brand', 'ratings', 'gapcol', 'last', 'best', 've', 'pit'];
const REL_KEYS = ['ve', 'gap', 'pit', 'num'];

/* -------------------------------------------------------------------------- */
/*  A DOM small enough to run the widgets                                     */
/* -------------------------------------------------------------------------- */

function makeElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    title: '',
    id: '',
    type: '',
    value: '',
    children: [],
    attrs: {},
    dataset: {},
    listeners: {},
    parentNode: null,
    style: {
      setProperty() {},
      removeProperty() {},
    },
    appendChild(c) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    get childNodes() {
      return this.children;
    },
    insertBefore(c, ref) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.push(c);
      return c;
    },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    querySelector(sel) {
      const m = /\[data-role="([^"]+)"\]/.exec(sel);
      if (!m) return null;
      return find(this, (e) => e.attrs && e.attrs['data-role'] === m[1]);
    },
    toggled: new Set(),
    classList: {
      add(c) { el.toggled.add(c); },
      remove(c) { el.toggled.delete(c); },
      contains(c) { return el.toggled.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !el.toggled.has(c) : !!force;
        if (on) el.toggled.add(c); else el.toggled.delete(c);
        return on;
      },
    },
  };
  return el;
}

function find(root, pred) {
  if (pred(root)) return root;
  for (const c of root.children || []) {
    const hit = find(c, pred);
    if (hit) return hit;
  }
  return null;
}
const byClass = (root, cls) => find(root, (e) => typeof e.className === 'string' && e.className.split(' ').includes(cls));
const byId = (root, id) => find(root, (e) => e.id === id);

const fmt = {
  UNKNOWN: -1,
  has: (v) => typeof v === 'number' && v > -1,
  gap: (v) => (typeof v === 'number' ? `+${v.toFixed(1)}` : '—'),
  intVal: (v) => (typeof v === 'number' ? String(Math.round(v)) : '—'),
  lapTime: (v) => (typeof v === 'number' && v > 0 ? v.toFixed(3) : '—'),
  delta: (v) => (typeof v === 'number' ? v.toFixed(2) : '—'),
  relGap: (v) => (typeof v === 'number' ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'),
};

const applyRankBadge = (img, cache, key, kind, rank) => {
  const id = rank && rank.rank && typeof rank.tier === 'number' ? rank.rank + rank.tier : '';
  if (cache[key] === id) return;
  cache[key] = id;
  if (id) {
    img.src = `/rankbadges/${kind}/${id}.svg`;
    img.hidden = false;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
  }
};
const ctxBase = {
  fmt,
  critPulse: () => {},
  penaltyBadge: () => '',
  penaltyBadgeTitle: () => '',
  driverBadgeLabel: (b) => b || '',
  applyRankBadge,
  classAbbrev: (c) => String(c).slice(0, 3),
  classColor: () => '#fff',
  classLabel: (c) => String(c),
};

/* -------------------------------------------------------------------------- */
console.log('1) main.js — the normalisers');
/* -------------------------------------------------------------------------- */
{
  const main = read('electron', 'main.js');
  const block = (name) => {
    const m = new RegExp('\\n    ' + name + ': (\\{[\\s\\S]*?\\n    \\}),').exec(main);
    return m ? m[1] : '{}';
  };
  const fn = (name) => {
    const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\r?\\n\\}\\r?\\n').exec(main);
    return m ? m[0] : '';
  };
  const src = `
    ${fn('clamp')}
    function defaultSettings() { return { standings: ${block('standings')}, relative: ${block('relative')} }; }
    ${fn('normalizeStandings')}
    ${fn('normalizeRelative')}
    this.defaultSettings = defaultSettings; this.normalizeStandings = normalizeStandings; this.normalizeRelative = normalizeRelative;`;
  const ctx = {};
  vm.createContext(ctx);
  try {
    vm.runInContext(src, ctx, { filename: 'main-normalisers' });
  } catch (e) {
    check('normalisers extracted and evaluated', false, e.message);
  }
  if (ctx.normalizeStandings) {
    const d = ctx.defaultSettings();
    check('standings defaults: every switch on', TOWER_KEYS.every((k) => d.standings[k] === 'on'), JSON.stringify(d.standings));
    check('relative defaults: ve/gap/pit/num on', REL_KEYS.every((k) => d.relative[k] === 'on'), JSON.stringify(d.relative));
    const old = ctx.normalizeStandings({ standings: { limit: 'all', avg: 'on' } });
    check('a pre-switch config normalises to all on', TOWER_KEYS.every((k) => old[k] === 'on') && old.avg === 'on');
    const offAll = {};
    for (const k of TOWER_KEYS) offAll[k] = 'off';
    const off = ctx.normalizeStandings({ standings: offAll });
    check('every switch round-trips off', TOWER_KEYS.every((k) => off[k] === 'off'), JSON.stringify(off));
    const junk = ctx.normalizeStandings({ standings: { ve: 'maybe', last: 0, best: null } });
    check('junk values fall back to on', junk.ve === 'on' && junk.last === 'on' && junk.best === 'on');
    check('existing keys untouched (gap / pos keep their meaning)',
      off.gap === 'leader' && off.pos === 'overall' && off.pen === 'on');
    const r = ctx.normalizeRelative({ relative: { ve: 'off', gap: 'off', pit: 'off', num: 'off', pen: 'off' } });
    check('relative switches round-trip off', REL_KEYS.every((k) => r[k] === 'off') && r.pen === 'off' && r.ir === 'on');
    const r0 = ctx.normalizeRelative({});
    check('relative with nothing stored: all on', REL_KEYS.every((k) => r0[k] === 'on'));
    // iRacing nationality chip: opt-in on both panels.
    check('nationality: off by default on both panels', d.standings.flag === 'off' && d.relative.flag === 'off' &&
      old.flag === 'off' && r0.flag === 'off');
    const fl = ctx.normalizeStandings({ standings: { flag: 'on' } });
    const rf = ctx.normalizeRelative({ relative: { flag: 'on' } });
    const fj = ctx.normalizeStandings({ standings: { flag: 'yes' } });
    check('nationality: "on" round-trips, junk falls back to off', fl.flag === 'on' && rf.flag === 'on' && fj.flag === 'off');
  }
}

/* -------------------------------------------------------------------------- */
console.log('\n2) server — setAppearance keeps every switch');
/* -------------------------------------------------------------------------- */
{
  let srv = null;
  try {
    srv = require(path.join(ROOT, 'dist', 'server', 'index.js'));
  } catch (e) {
    check('dist/server/index.js loads (run npm run build first)', false, e.message);
  }
  if (srv) {
    const before = srv.getAppearance();
    check('defaults: every tower switch on', TOWER_KEYS.every((k) => before.standings[k] === 'on'));
    check('defaults: relative ve/gap/pit/num on', REL_KEYS.every((k) => before.relative[k] === 'on'));
    const offAll = {};
    for (const k of TOWER_KEYS) offAll[k] = 'off';
    const a = srv.setAppearance({ standings: { ...before.standings, ...offAll } });
    check('every tower switch survives the rebuild', TOWER_KEYS.every((k) => a.standings[k] === 'off'), JSON.stringify(a.standings));
    check('the old switches still do too', a.standings.avg === before.standings.avg && a.standings.pen === 'on');
    check('nationality: off by default in the served appearance', before.standings.flag === 'off' && before.relative.flag === 'off');
    const fa = srv.setAppearance({ standings: { flag: 'on' }, relative: { flag: 'on' } });
    check('nationality: survives the rebuild on both panels', fa.standings.flag === 'on' && fa.relative.flag === 'on');
    const b = srv.setAppearance({ standings: { ve: 'on' } });
    check('one switch sent alone changes that one alone',
      b.standings.ve === 'on' && b.standings.last === 'off' && b.standings.limit === before.standings.limit);
    const c = srv.setAppearance({ standings: { best: 'nonsense' } });
    check('an illegal value keeps the current one', c.standings.best === 'off');
    const rel = srv.setAppearance({ relative: { ve: 'off', gap: 'off' } });
    check('relative switches survive the rebuild', rel.relative.ve === 'off' && rel.relative.gap === 'off' &&
      rel.relative.pit === 'on' && rel.relative.num === 'on' && rel.relative.pen === 'on');
    // Back to the defaults, so nothing leaks into a later require.
    srv.setAppearance({ standings: before.standings, relative: before.relative });
  }
}

/* -------------------------------------------------------------------------- */
console.log('\n3) the tower — columns collapse, marks are not drawn');
/* -------------------------------------------------------------------------- */

const TOWER = read('overlay', 'js', 'widgets', 'standings.js');

function mountTower(search) {
  let widget = null;
  let push = null;
  const sandbox = {
    console, setInterval: () => 0, clearInterval: () => {},
    fetch: () => Promise.reject(new Error('no server')),
    Date, Set, Map, Math, JSON, isFinite, parseInt, URLSearchParams,
    document: { createElement: makeElement },
    window: {
      location: { search: search || '' },
      ApexOverlay: {
        registerWidget: (_id, w) => { widget = w; },
        classColor: () => '#fff',
        classLabel: (c) => String(c),
        sessionStrip: () => () => {},
        playerLapsCompleted: () => -1,
      },
      ApexAppearance: { onStandings: (cb) => { push = cb; } },
    },
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(TOWER, sandbox, { filename: 'standings.js' });
  const root = makeElement('section');
  const m = makeElement('div');
  m.setAttribute('data-role', 'mount');
  root.appendChild(m);
  widget.init(root);
  const table = byClass(root, 'standings__table');
  const cols = table.children[0].children; // colgroup
  return {
    root,
    cols,
    push: (v) => push && push(v),
    update: (standings, frame) => widget.update({ standings, session: {}, player: {}, ...(frame || {}) }, ctxBase),
    rows: () => byClass(root, 'standings__table').children[2].children.filter((tr) => /standings__row/.test(tr.className)),
  };
}

function car(slot, extra) {
  return {
    slotId: slot, position: slot, classPosition: slot, gridPosition: slot, carClass: 'Hypercar',
    driverName: 'Driver Number ' + slot, carNumber: String(slot * 10 + 1), manufacturer: 'Ferrari',
    driverBadge: 'goodDriver', driverRank: { rank: 'Gold', tier: 2 },
    gapToLeaderSec: slot === 1 ? 0 : slot * 1.5, gapToClassLeaderSec: slot === 1 ? 0 : slot * 1.5,
    bestLapSec: 100 + slot, lastLapSec: 101 + slot, lapsCompleted: 10, lapsBehind: 0, classLapsBehind: 0,
    inPit: slot === 2, virtualEnergy: 0.5, isPlayer: slot === 2, ...(extra || {}),
  };
}
const FIELD = [car(1), car(2), car(3, { virtualEnergy: 0.1 })];
// colgroup indices (standings.js init): 0 pos, 1 ±, 3 gap, 4 last, 6 best, 7 VE, 11 DMG, 12 pit.
const COLS = { place: 0, gained: 1, gapcol: 3, last: 4, best: 6, ve: 7, pit: 12 };
const ATTR = { place: 'data-place', gained: 'data-gained', gapcol: 'data-gapcol', last: 'data-last', best: 'data-best', ve: 'data-vecol', pit: 'data-pit' };
{
  const t = mountTower('');
  t.update(FIELD, { source: 'lmu' });
  for (const [k, i] of Object.entries(COLS)) {
    check(`all on: ${k} column open`, t.cols[i].style.width && t.cols[i].style.width !== '0px' && t.root.getAttribute(ATTR[k]) === 'on',
      `${t.cols[i].style.width} ${t.root.getAttribute(ATTR[k])}`);
  }
  const r = t.rows()[0];
  const name = byClass(r, 'standings__driver').children.find((c) => c.tagName === 'SPAN' && !c.className);
  check('all on: number in the name', /^#11 /.test(name.textContent), name.textContent);
  check('all on: class square, brand, DR, badge drawn',
    !byClass(r, 'standings__class').hidden && !byClass(r, 'standings__badge').hidden &&
    !byClass(r, 'standings__rank').hidden && !byClass(r, 'standings__srbadge').hidden);
  check('all on: driver cell does not lead the row', t.root.getAttribute('data-lead') === 'on');

  const off = {};
  for (const k of TOWER_KEYS) off[k] = 'off';
  t.push(off);
  t.update(FIELD, { source: 'lmu' });
  for (const [k, i] of Object.entries(COLS)) {
    const want = k === 'pit' ? (8 / 12).toFixed(3) + 'em' : '0px';
    check(`all off: ${k} column collapsed`, t.cols[i].style.width === want && t.root.getAttribute(ATTR[k]) === 'off',
      `${t.cols[i].style.width} ${t.root.getAttribute(ATTR[k])}`);
  }
  check('all off: driver column has no width of its own (takes the rest)', !t.cols[2].style.width);
  const r2 = t.rows()[0];
  const name2 = byClass(r2, 'standings__driver').children.find((c) => c.tagName === 'SPAN' && !c.className);
  check('all off: no number in the name', name2.textContent === 'Driver Number 1', name2.textContent);
  check('all off: class square, brand, DR, badge hidden',
    byClass(r2, 'standings__class').hidden && byClass(r2, 'standings__badge').hidden &&
    byClass(r2, 'standings__rank').hidden && byClass(r2, 'standings__srbadge').hidden);
  check('all off: the driver cell leads the row', t.root.getAttribute('data-lead') === 'off');

  // The streamer's tower: name + VE.
  const nameVe = { ...off, ve: 'on' };
  t.push(nameVe);
  t.update(FIELD, { source: 'lmu' });
  check('name + VE: VE open, the rest shut',
    t.root.getAttribute('data-vecol') === 'on' && t.cols[7].style.width !== '0px' &&
    ['place', 'gained', 'gapcol', 'last', 'best'].every((k) => t.cols[COLS[k]].style.width === '0px'));
  check('name + VE: VE still shut on an iRacing frame', (t.update(FIELD, { source: 'iracing' }), t.root.getAttribute('data-vecol') === 'off'));

  // Back on: everything returns, including badges whose cache said "none".
  t.push({});
  t.update(FIELD, { source: 'lmu' });
  const r3 = t.rows()[0];
  check('back on: columns reopen', Object.values(COLS).every((i) => t.cols[i].style.width !== '0px'));
  check('back on: marks redrawn', !byClass(r3, 'standings__badge').hidden && !byClass(r3, 'standings__rank').hidden &&
    !byClass(r3, 'standings__class').hidden);

  // Only one off: the GAP column, at a decimal setting that resizes it.
  t.push({ gapcol: 'off', decimals: 1 });
  t.update(FIELD, { source: 'lmu' });
  check('gapcol off beats the decimal width', t.cols[3].style.width === '0px');
  t.push({ decimals: 1 });
  t.update(FIELD, { source: 'lmu' });
  check('gapcol on at 1 dp: 46px in em', t.cols[3].style.width === (46 / 12).toFixed(3) + 'em', t.cols[3].style.width);
}
{
  const t = mountTower('?standings=all,gapcol=off,last=off,best=off,num=no,ve=0');
  t.update(FIELD, { source: 'lmu' });
  check('URL pin: gapcol/last/best/ve off', ['gapcol', 'last', 'best', 've'].every((k) => t.root.getAttribute(ATTR[k]) === 'off'));
  check('URL pin: pos and pit untouched', t.root.getAttribute('data-place') === 'on' && t.root.getAttribute('data-pit') === 'on');
  check('URL pin: whole field still drawn', t.rows().length === 3);
  t.push({});
  t.update(FIELD, { source: 'lmu' });
  check('URL pin is deaf to the app', t.root.getAttribute('data-last') === 'off');
}
{
  // Off before the first frame: no flash of a column the operator turned off.
  const t = mountTower('?standings=all,last=off');
  check('init: an off column is collapsed before any frame', t.root.getAttribute('data-last') === 'off' && t.cols[4].style.width === '0px');
}

/* -------------------------------------------------------------------------- */
console.log('\n4) the stylesheet');
/* -------------------------------------------------------------------------- */
{
  const css = read('overlay', 'css', 'overlay.css');
  for (const [attr, cls] of [['data-place', 'pos'], ['data-gained', 'delta'], ['data-gapcol', 'gap'], ['data-last', 'last'], ['data-best', 'best']]) {
    check(`${attr} collapses .standings__${cls} (scoped off the RaceRoom board)`,
      css.includes(`[${attr}="off"] .standings__table:not(.standings__board) .standings__${cls}`));
  }
  const m = /\[data-place="off"\][\s\S]*?\{([^}]*)\}/.exec(css);
  check('the column collapse zeroes the box, never display:none', !!m && /padding: 0/.test(m[1]) && !/display:\s*none/.test(m[1]));
  check('pit off hides only the chip', /\[data-pit="off"\] \.standings__table:not\(\.standings__board\) \.standings__pit \.pit-flag \{\s*visibility: hidden;/.test(css));
  check('class square honours [hidden] on the OBS pages', /\.standings__class\[hidden\] \{ display: none; \}/.test(css));
  check('relative name: no fixed 200px cap', !/\.relative__driver \{[^}]*max-width: 200px/.test(css));
  check('relative name takes the free width', /\.relative__driver \{\s*width: 100%;\s*max-width: 0;/.test(css));
  check('relative VE shares the tower VE rules', /\.standings__ve,\s*\.relative__ve \{/.test(css) &&
    /\.relative__ve\[data-ve="crit"\] \.relative__ve-text/.test(css));
  check('relative ve/gap/pit collapse off their root attributes',
    /\[data-vecol="off"\] \.relative__ve,\s*\[data-gap="off"\] \.relative__delta,\s*\[data-pit="off"\] \.relative__pit \{ display: none; \}/.test(css));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) the relative panel — VE and its switches');
/* -------------------------------------------------------------------------- */

const REL = read('overlay', 'js', 'widgets', 'relative.js');

function mountRel(search) {
  let widget = null;
  let push = null;
  const sandbox = {
    console, Date, Set, Map, Math, isFinite, URLSearchParams,
    document: { createElement: makeElement, createElementNS: (_ns, tag) => makeElement(tag) },
    window: {
      location: { search: search || '' },
      ApexOverlay: { registerWidget: (_id, w) => { widget = w; } },
      ApexAppearance: { onRelative: (cb) => { push = cb; } },
    },
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(REL, sandbox, { filename: 'relative.js' });
  const root = makeElement('section');
  const m = makeElement('div');
  m.setAttribute('data-role', 'mount');
  root.appendChild(m);
  widget.init(root);
  const tbody = byClass(root, 'relative__table').children[0];
  return {
    root,
    push: (v) => push && push(v),
    update: (frame) => widget.update(frame, ctxBase),
    row: (i) => tbody.children[i],
  };
}
function relCar(slot, gap, ve, extra) {
  return {
    slotId: slot, position: slot, driverName: 'Rel Driver ' + slot, carNumber: String(slot), carClass: 'GT3',
    relativeGapSec: gap, lapsDifference: 0, inPit: false, isPlayer: gap === 0,
    ...(ve === undefined ? {} : { virtualEnergy: ve }), ...(extra || {}),
  };
}
const REL_FIELD = [relCar(1, 2.5, 0.62), relCar(2, 0, 0.3), relCar(3, -1.2, 0.1), relCar(4, -3, undefined)];
const lmuFrame = (rel) => ({
  source: 'lmu',
  player: {},
  relative: rel || REL_FIELD,
  standings: REL_FIELD.map((r) => ({ slotId: r.slotId, carClass: r.carClass, virtualEnergy: r.virtualEnergy })),
});
const veOf = (row) => byClass(row, 'relative__ve-text').textContent;
const veState = (row) => byClass(row, 'relative__ve').getAttribute('data-ve');
{
  const p = mountRel('');
  check('init: VE shut until a frame says otherwise', p.root.getAttribute('data-vecol') === 'off');
  check('init: gap and pit open', p.root.getAttribute('data-gap') === 'on' && p.root.getAttribute('data-pit') === 'on');
  p.update(lmuFrame());
  check('LMU frame: VE column open', p.root.getAttribute('data-vecol') === 'on');
  check('VE text: 62% / 30% / 10% / —', [0, 1, 2, 3].map((i) => veOf(p.row(i))).join(' ') === '62% 30% 10% —',
    [0, 1, 2, 3].map((i) => veOf(p.row(i))).join(' '));
  check('VE states: ok / low / crit / none (the tower thresholds)',
    [0, 1, 2, 3].map((i) => veState(p.row(i))).join(' ') === 'ok low crit none');
  const bar = byClass(p.row(0), 'relative__ve-bar');
  check('VE bar width follows the %', bar.style.width === '62%', bar.style.width);
  const nm = byClass(p.row(0), 'relative__driver').children.find((c) => c.tagName === 'SPAN' && !c.className);
  check('name carries the number, full name on its tooltip', nm.textContent === '#1 Rel Driver 1' && nm.title === '#1 Rel Driver 1');

  p.update({ ...lmuFrame(), source: 'iracing' });
  check('iRacing frame: VE shut', p.root.getAttribute('data-vecol') === 'off');
  p.update({ ...lmuFrame(), source: 'r3e' });
  check('RaceRoom frame: VE shut', p.root.getAttribute('data-vecol') === 'off');
  p.update({ ...lmuFrame(), standings: REL_FIELD.map((r) => ({ slotId: r.slotId })) });
  check('LMU field with no energy at all (LMP2-only, replay): no column of dashes', p.root.getAttribute('data-vecol') === 'off');

  p.push({ ve: 'off', gap: 'off', pit: 'off', num: 'off' });
  p.update(lmuFrame());
  check('app: ve/gap/pit off', ['data-vecol', 'data-gap', 'data-pit'].every((a) => p.root.getAttribute(a) === 'off'));
  const nm2 = byClass(p.row(0), 'relative__driver').children.find((c) => c.tagName === 'SPAN' && !c.className);
  check('app: num off drops the number (tooltip keeps it)', nm2.textContent === 'Rel Driver 1' && nm2.title === '#1 Rel Driver 1');
  p.push({ pen: 'on' });
  p.update(lmuFrame());
  check('app: a view without the new keys reads them as on',
    ['data-vecol', 'data-gap', 'data-pit'].every((a) => p.root.getAttribute(a) === 'on'));
}
{
  const p = mountRel('?relative=ve=off,num=no');
  p.update(lmuFrame());
  check('URL pin: ve off, gap/pit on', p.root.getAttribute('data-vecol') === 'off' && p.root.getAttribute('data-gap') === 'on');
  const nm = byClass(p.row(0), 'relative__driver').children.find((c) => c.tagName === 'SPAN' && !c.className);
  check('URL pin: num off', nm.textContent === 'Rel Driver 1');
  p.push({});
  p.update(lmuFrame());
  check('URL pin is deaf to the app', p.root.getAttribute('data-vecol') === 'off');
}
{
  const p = mountRel('?relative=gap=off');
  check('URL pin: gap off before the first frame', p.root.getAttribute('data-gap') === 'off');
}

/* -------------------------------------------------------------------------- */
console.log('\n6) the control panel — the real builders, in a vm');
/* -------------------------------------------------------------------------- */
{
  const panel = read('electron', 'control-panel', 'control-panel.js');
  const slice = (name) => {
    const a = panel.indexOf(`  function ${name}(`);
    const b = panel.indexOf('\n  function ', a + 10);
    const c = panel.indexOf('\n  /**', a + 10);
    return a < 0 ? '' : panel.slice(a, Math.min(...[b, c].filter((x) => x > a)));
  };
  const names = ['standingsRow', 'relativeRow', 'irOnOffRow', 'flagRow', 'viewChipsRow'];
  const parts = names.map(slice);
  check('builders found in control-panel.js', parts.every((p) => p.length > 0), names.filter((_, i) => !parts[i]).join());
  const sent = [];
  const RANKED_ROWS = {
    ir: { label: 'IRATING', standings: 's', relative: 'r' },
    irdelta: { label: 'IR ±', standings: 's' },
    lic: { label: 'LICENCE', standings: 's', relative: 'r' },
  };
  const ctx = { document: { createElement: makeElement }, window: { apex: { updateSettings: (p) => { sent.push(p); return Promise.resolve({}); } } }, RANKED_ROWS };
  vm.createContext(ctx);
  try {
    vm.runInContext(parts.join('\n') + '\nthis.standingsRow = standingsRow; this.relativeRow = relativeRow;', ctx, { filename: 'panel-builders' });
  } catch (e) {
    check('builders evaluate', false, e.message);
  }
  if (ctx.standingsRow) {
    const view = { limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader', fastest: 'class', pos: 'overall', decimals: 3, names: 'full', avg: 'off', pen: 'on', ir: 'on', irdelta: 'on', lic: 'on' };
    for (const k of TOWER_KEYS) view[k] = 'on';
    view.last = 'off';
    view.gapcol = 'off';
    const card = ctx.standingsRow({ id: 'standings', view });
    const chip = (k) => byId(card, `standings-col-${k}`) || byId(card, `standings-mark-${k}`);
    check('a chip for every tower switch', TOWER_KEYS.every((k) => chip(k)), TOWER_KEYS.filter((k) => !chip(k)).join());
    check('chips are toggle buttons', TOWER_KEYS.every((k) => chip(k).tagName === 'BUTTON' && chip(k).type === 'button'));
    check('chips show the stored state', chip('last').getAttribute('aria-pressed') === 'false' &&
      chip('last').getAttribute('data-active') === 'false' && chip('best').getAttribute('aria-pressed') === 'true');
    check('VE and RATINGS chips are LMU-only', chip('ve').dataset.sims === 'lmu' && chip('ratings').dataset.sims === 'lmu');
    check('the rest show in every sim', ['place', 'gained', 'num', 'classdot', 'brand', 'gapcol', 'last', 'best', 'pit'].every((k) => chip(k).dataset.sims === undefined));
    const gapSel = byId(card, 'standings-gap');
    const dpSel = byId(card, 'standings-decimals');
    check('GAP + DECIMALS rows hidden while the gap column is off', gapSel.parentNode.hidden && dpSel.parentNode.hidden);
    chip('gapcol').listeners.click();
    check('clicking GAP sends one field', sent.length === 1 && JSON.stringify(sent[0]) === '{"standings":{"gapcol":"on"}}', JSON.stringify(sent));
    check('…flips the chip and shows GAP + DECIMALS again', chip('gapcol').getAttribute('aria-pressed') === 'true' && !gapSel.parentNode.hidden && !dpSel.parentNode.hidden);
    chip('ve').listeners.click();
    check('clicking VE sends ve off', JSON.stringify(sent[1]) === '{"standings":{"ve":"off"}}', JSON.stringify(sent[1]));
    check('the existing selects are still there', ['standings-limit', 'standings-avg', 'standings-pen', 'standings-names'].every((id) => byId(card, id)));
    const fsel = byId(card, 'standings-flag');
    check('NATIONALITY row: iRacing only, Hidden unless stored on', fsel && fsel.parentNode.dataset.sims === 'iracing' && fsel.value === 'off');
    sent.length = 0;
    fsel.value = 'on';
    fsel.listeners.change();
    check('NATIONALITY sends standings.flag', JSON.stringify(sent[0]) === '{"standings":{"flag":"on"}}', JSON.stringify(sent));
  }
  if (ctx.relativeRow) {
    sent.length = 0;
    const card = ctx.relativeRow({ id: 'relative', relativeView: { pen: 'on', ir: 'on', lic: 'on', ve: 'off', gap: 'on', pit: 'on', num: 'on' } });
    const chip = (k) => byId(card, `relative-col-${k}`);
    check('relative: a chip for ve/gap/pit/num', REL_KEYS.every((k) => chip(k)));
    check('relative: VE chip LMU-only and shown off', chip('ve').dataset.sims === 'lmu' && chip('ve').getAttribute('aria-pressed') === 'false');
    chip('ve').listeners.click();
    chip('num').listeners.click();
    check('relative: clicks send one field each', JSON.stringify(sent) === '[{"relative":{"ve":"on"}},{"relative":{"num":"off"}}]', JSON.stringify(sent));
    check('relative: penalty select still there', !!byId(card, 'relative-pen'));
    const rsel = byId(card, 'relative-flag');
    check('relative: NATIONALITY row, iRacing only, Hidden by default', rsel && rsel.parentNode.dataset.sims === 'iracing' && rsel.value === 'off');
    const old = ctx.relativeRow({ id: 'relative', relativeView: { pen: 'on' } });
    check('relative: a view from an older build shows every chip on',
      REL_KEYS.every((k) => byId(old, `relative-col-${k}`).getAttribute('aria-pressed') === 'true'));
  }
  const hub = read('electron', 'control-panel', 'hub.css');
  check('hub.css: chip layout and hidden view rows', /\.ovcard__chips \{/.test(hub) && /\.ovcard__view-head\[hidden\] \{ display: none; \}/.test(hub));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
