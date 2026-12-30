/**
 * scripts/test-field-damage.js — the standings DMG column (LMU): every car's
 * body damage off the shared-memory dent block.
 * -----------------------------------------------------------------------------
 * The pins:
 *
 *   1. telemetry/fieldDamage: the percentage is sum(dents) / 16, graded on the
 *      app's one damage scale; a byte outside the dent block's range drops the
 *      record (never clamped); the FIRST record per slot wins, so a dead copy
 *      left behind by a car that quit can never stand in; no reading is no
 *      field, never a 0.
 *   2. the LMU provider: the dent read reaches the standings rows, is re-read
 *      at most once a second, busts the standings memo when a car is hit, and
 *      is never used in a replay (shared memory is frozen there).
 *   3. settings: main.js and the server default `damage` OFF and carry it.
 *   4. the tower, run from the real source against a DOM stub: the column is
 *      collapsed by default, opens on the setting on an LMU frame only, draws
 *      blank / amber / red / dash and the detached mark, and the `?standings=`
 *      URL can pin it on.
 *   5. the control panel: a DMG chip, LMU-tagged, off by default.
 *
 * Run: npm run test:field-damage (after `npm run build`).
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const dist = path.join(ROOT, 'dist', 'telemetry');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
};
const show = (v) => JSON.stringify(v);

const fd = require(path.join(dist, 'fieldDamage.js'));
const { LmuRestProvider } = require(path.join(dist, 'lmuRestProvider.js'));

/* -------------------------------------------------------------------------- */
console.log('1) telemetry/fieldDamage');
/* -------------------------------------------------------------------------- */
{
  const clean = fd.bodyDamageFrom([0, 0, 0, 0, 0, 0, 0, 0], 0);
  check('clean car: 0, grade none, nothing detached',
    clean && clean.frac === 0 && clean.grade === 'none' && clean.detached === false, show(clean));
  const one = fd.bodyDamageFrom([1, 0, 0, 0, 0, 0, 0, 0], 0);
  check('one zone "some": 1/16, minor', one && one.frac === 1 / 16 && one.grade === 'minor', show(one));
  // The values probe-lmu-spectator.js read off a remote car with earlier contact.
  const remote = fd.bodyDamageFrom([2, 2, 0, 0, 0, 0, 0, 1], 0);
  check('the live remote-car reading (2,2,0,0,0,0,0,1): 5/16, major',
    remote && remote.frac === 5 / 16 && remote.grade === 'major', show(remote));
  const two = fd.bodyDamageFrom([2, 0, 0, 0, 0, 0, 0, 0], 0);
  check('one zone "more": 2/16 is still minor (major starts at 0.15)', two && two.grade === 'minor', show(two));
  const three = fd.bodyDamageFrom([1, 1, 1, 0, 0, 0, 0, 0], 0);
  check('three levels: 3/16 ≥ 0.15 → major', three && three.grade === 'major', show(three));
  const all = fd.bodyDamageFrom([2, 2, 2, 2, 2, 2, 2, 2], 1);
  check('every zone at "more": 1.0, critical, detached', all && all.frac === 1 && all.grade === 'critical' && all.detached === true, show(all));
  check('detached alone: 0 % but the part flag', (() => { const d = fd.bodyDamageFrom([0, 0, 0, 0, 0, 0, 0, 0], 1); return d && d.frac === 0 && d.detached; })());
  check('a dent byte of 3 → no reading (layout guard)', fd.bodyDamageFrom([3, 0, 0, 0, 0, 0, 0, 0], 0) === null);
  check('a dent byte of 255 → no reading', fd.bodyDamageFrom([0, 0, 0, 0, 0, 0, 0, 255], 0) === null);
  check('a detached byte of 2 → no reading', fd.bodyDamageFrom([0, 0, 0, 0, 0, 0, 0, 0], 2) === null);
  check('too few zones → no reading', fd.bodyDamageFrom([0, 0, 0], 0) === null);

  const map = fd.bodyDamageMap([
    { slotId: 4, dents: [1, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 7, dents: [0, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 9, dents: [9, 9, 9, 9, 9, 9, 9, 9], detached: 0 }, // garbage
    { slotId: 4, dents: [2, 2, 2, 2, 2, 2, 2, 2], detached: 1 }, // a dead copy of 4
    { slotId: 9, dents: [1, 1, 1, 1, 1, 1, 1, 1], detached: 0 }, // a dead copy of 9
    { slotId: -1, dents: [1, 0, 0, 0, 0, 0, 0, 0], detached: 0 }, // empty slot
  ]);
  check('first record per slot wins (a dead copy behind it is ignored)', map.get(4).frac === 1 / 16 && !map.get(4).detached, show(map.get(4)));
  check('a garbage first record leaves the car with NO reading — the dead copy does not stand in', !map.has(9));
  check('a clean car is in the map (0, not missing)', map.has(7) && map.get(7).frac === 0);
  check('negative slot ids skipped', !map.has(-1) && map.size === 2);

  check('bodyDamageFields: no reading → no fields at all', show(fd.bodyDamageFields(undefined)) === '{}');
  const f = fd.bodyDamageFields(remote);
  check('bodyDamageFields: fraction + grade, no detached key when false',
    f.bodyDamage === 5 / 16 && f.bodyDamageGrade === 'major' && !('partDetached' in f), show(f));
  check('bodyDamageFields: partDetached only when true', fd.bodyDamageFields(all).partDetached === true);

  const k0 = fd.bodyDamageKey(map);
  const hit = fd.bodyDamageMap([
    { slotId: 4, dents: [1, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 7, dents: [1, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
  ]);
  check('the key changes when a car takes a hit', fd.bodyDamageKey(hit) !== k0);
  check('the key is stable for the same damage', fd.bodyDamageKey(fd.bodyDamageMap([
    { slotId: 7, dents: [0, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 4, dents: [0, 1, 0, 0, 0, 0, 0, 0], detached: 0 },
  ])) === k0);
  check('no map → empty key', fd.bodyDamageKey(null) === '');
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the LMU provider');
/* -------------------------------------------------------------------------- */
{
  const UNKNOWN = -1;
  const rest = (slotID, position, extra) => ({
    slotID, position, driverName: 'Driver ' + slotID, carNumber: String(slotID), carClass: 'GT3',
    bestLapTime: 100, lastLapTime: 101, timeBehindLeader: position - 1, timeBehindNext: position === 1 ? 0 : 1,
    lapsBehindLeader: 0, lapsCompleted: 10, ...extra,
  });
  const cars = [rest(1, 1), rest(2, 2, { player: true }), rest(3, 3), rest(4, 4)];
  const p = new LmuRestProvider({ verbose: false });
  let reads = 0;
  let dents = [
    { slotId: 1, dents: [0, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 2, dents: [1, 0, 0, 0, 0, 0, 0, 0], detached: 0 },
    { slotId: 3, dents: [2, 2, 0, 0, 0, 0, 0, 1], detached: 1 },
    // slot 4 has no record (not spawned): no reading.
  ];
  p.localCar.readFieldDents = () => { reads++; return dents; };

  p.refreshFieldDamage(10_000, false);
  const rows = p.buildStandings(cars, 2, 2, 'x|RACE1', 4000, UNKNOWN);
  const by = new Map(rows.map((r) => [r.slotId, r]));
  check('clean car: bodyDamage 0 (a reading, not missing)', by.get(1).bodyDamage === 0 && by.get(1).bodyDamageGrade === 'none', show(by.get(1)));
  check('our own car uses the same source', by.get(2).bodyDamage === 1 / 16 && by.get(2).bodyDamageGrade === 'minor');
  check('a damaged rival: 5/16, major, part detached',
    by.get(3).bodyDamage === 5 / 16 && by.get(3).bodyDamageGrade === 'major' && by.get(3).partDetached === true, show(by.get(3)));
  check('a car with no record carries no damage field', !('bodyDamage' in by.get(4)) && !('partDetached' in by.get(4)));

  p.refreshFieldDamage(10_400, false);
  check('re-read at most once a second', reads === 1, reads);
  check('same damage → the memoised rows', p.buildStandings(cars, 2, 2, 'x|RACE1', 4000, UNKNOWN) === rows);

  dents = dents.map((d) => (d.slotId === 1 ? { ...d, dents: [1, 1, 1, 0, 0, 0, 0, 0] } : d));
  p.refreshFieldDamage(11_100, false);
  check('a second later it reads again', reads === 2, reads);
  const hitRows = p.buildStandings(cars, 2, 2, 'x|RACE1', 4000, UNKNOWN);
  check('a hit busts the standings memo (same REST snapshot)', hitRows !== rows);
  check('…and the leader now reads 3/16, major', hitRows.find((r) => r.slotId === 1).bodyDamageGrade === 'major');

  p.refreshFieldDamage(12_500, true);
  const replayRows = p.buildStandings(cars, 2, UNKNOWN, 'x|RACE1|replay#1', 4000, UNKNOWN);
  check('replay: no damage on any row (shared memory is frozen there)', replayRows.every((r) => !('bodyDamage' in r)));
  check('replay: the mapping is not even read', reads === 2, reads);

  p.localCar.readFieldDents = () => null;
  p.refreshFieldDamage(20_000, false);
  const closed = p.buildStandings(cars, 2, 2, 'x|RACE1', 4000, UNKNOWN);
  check('mapping closed: no damage fields, not zeros', closed.every((r) => !('bodyDamage' in r)));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) settings — default off, carried through');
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
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fn('clamp')}
    function defaultSettings() { return { standings: ${block('standings')} }; }
    ${fn('normalizeStandings')}
    this.d = defaultSettings; this.n = normalizeStandings;`, ctx);
  check('main.js: damage defaults off', ctx.d().standings.damage === 'off');
  check('main.js: an old config (no key) normalises off', ctx.n({ standings: { limit: 'all' } }).damage === 'off');
  check('main.js: on round-trips', ctx.n({ standings: { damage: 'on' } }).damage === 'on');
  check('main.js: junk falls back off', ctx.n({ standings: { damage: 'yes' } }).damage === 'off');

  const srv = require(path.join(ROOT, 'dist', 'server', 'index.js'));
  const before = srv.getAppearance();
  check('server: damage defaults off', before.standings.damage === 'off');
  const a = srv.setAppearance({ standings: { damage: 'on' } });
  check('server: damage on survives the rebuild', a.standings.damage === 'on');
  const b = srv.setAppearance({ standings: { last: 'off' } });
  check('server: another switch sent alone leaves damage on', b.standings.damage === 'on' && b.standings.last === 'off');
  srv.setAppearance({ standings: before.standings });
  check('server: back off', srv.getAppearance().standings.damage === 'off');
}

/* -------------------------------------------------------------------------- */
console.log('\n4) the tower — the DMG column');
/* -------------------------------------------------------------------------- */

function makeElement(tag) {
  const el = {
    tagName: String(tag).toUpperCase(), className: '', textContent: '', innerHTML: '', hidden: false,
    title: '', id: '', children: [], attrs: {}, dataset: {}, parentNode: null,
    style: { setProperty() {}, removeProperty() {} },
    appendChild(c) {
      if (c.parentNode) { const i = c.parentNode.children.indexOf(c); if (i >= 0) c.parentNode.children.splice(i, 1); }
      c.parentNode = this; this.children.push(c); return c;
    },
    get childNodes() { return this.children; },
    insertBefore(c, ref) {
      if (c.parentNode) { const i = c.parentNode.children.indexOf(c); if (i >= 0) c.parentNode.children.splice(i, 1); }
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c); else this.children.push(c);
      return c;
    },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; },
    addEventListener() {},
    querySelector(sel) {
      const m = /\[data-role="([^"]+)"\]/.exec(sel);
      return m ? find(this, (e) => e.attrs && e.attrs['data-role'] === m[1]) : null;
    },
    toggled: new Set(),
    classList: {
      add(c) { el.toggled.add(c); }, remove(c) { el.toggled.delete(c); }, contains(c) { return el.toggled.has(c); },
      toggle(c, force) { const on = force === undefined ? !el.toggled.has(c) : !!force; if (on) el.toggled.add(c); else el.toggled.delete(c); return on; },
    },
  };
  return el;
}
function find(root, pred) {
  if (pred(root)) return root;
  for (const c of root.children || []) { const hit = find(c, pred); if (hit) return hit; }
  return null;
}
const byClass = (root, cls) => find(root, (e) => typeof e.className === 'string' && e.className.split(' ').includes(cls));

const fmt = {
  UNKNOWN: -1,
  has: (v) => typeof v === 'number' && v > -1,
  gap: (v) => (typeof v === 'number' ? `+${v.toFixed(1)}` : '—'),
  intVal: (v) => (typeof v === 'number' ? String(Math.round(v)) : '—'),
  lapTime: (v) => (typeof v === 'number' && v > 0 ? v.toFixed(3) : '—'),
  delta: (v) => (typeof v === 'number' ? v.toFixed(2) : '—'),
};
const ctxBase = {
  fmt, critPulse: () => {}, penaltyBadge: () => '', penaltyBadgeTitle: () => '', driverBadgeLabel: (b) => b || '',
  applyRankBadge: () => {}, classAbbrev: (c) => String(c).slice(0, 3), classColor: () => '#fff', classLabel: (c) => String(c),
};

const TOWER = read('overlay', 'js', 'widgets', 'standings.js');
function mountTower(search) {
  let widget = null;
  let push = null;
  const sandbox = {
    console, setInterval: () => 0, clearInterval: () => {}, fetch: () => Promise.reject(new Error('no server')),
    Date, Set, Map, Math, JSON, isFinite, parseInt, URLSearchParams,
    document: { createElement: makeElement },
    window: {
      location: { search: search || '' },
      ApexOverlay: {
        registerWidget: (_id, w) => { widget = w; }, classColor: () => '#fff', classLabel: (c) => String(c),
        sessionStrip: () => () => {}, playerLapsCompleted: () => -1,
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
  return {
    root,
    cols: table.children[0].children,
    head: table.children[1].children[0].children,
    push: (v) => push && push(v),
    update: (standings, frame) => widget.update({ standings, session: {}, player: {}, ...(frame || {}) }, ctxBase),
    rows: () => byClass(root, 'standings__table').children[2].children.filter((tr) => /standings__row/.test(tr.className)),
  };
}
const car = (slot, extra) => ({
  slotId: slot, position: slot, classPosition: slot, gridPosition: slot, carClass: 'GT3',
  driverName: 'Driver ' + slot, carNumber: String(slot), gapToLeaderSec: slot === 1 ? 0 : slot, gapToClassLeaderSec: slot === 1 ? 0 : slot,
  bestLapSec: 100 + slot, lastLapSec: 101 + slot, lapsCompleted: 10, lapsBehind: 0, classLapsBehind: 0,
  isPlayer: slot === 2, ...(extra || {}),
});
const FIELD = [
  car(1, { bodyDamage: 0, bodyDamageGrade: 'none' }),
  car(2, { bodyDamage: 1 / 16, bodyDamageGrade: 'minor' }),
  car(3, { bodyDamage: 5 / 16, bodyDamageGrade: 'major', partDetached: true }),
  car(4),
];
const DMG = 11;
const PIT = 13;
const dmgCell = (tr) => byClass(tr, 'standings__dmg');
{
  const t = mountTower('');
  check('14 columns, DMG heading before INC and the pit column', t.cols.length === 14 && t.head[DMG].textContent === 'DMG' && t.head[PIT].textContent === '');
  check('init: DMG collapsed before any frame', t.root.getAttribute('data-dmg') === 'off');
  t.update(FIELD, { source: 'lmu' });
  check('default: DMG collapsed on an LMU frame', t.root.getAttribute('data-dmg') === 'off' && t.cols[DMG].style.width === '0px', t.cols[DMG].style.width);
  check('default: the pit column is untouched', t.cols[PIT].style.width && t.cols[PIT].style.width !== '0px');
  check('the class subheader spans every column', (() => {
    const g = byClass(t.root, 'standings__group');
    return g && g.colSpan === 14;
  })());

  t.push({ damage: 'on' });
  t.update(FIELD, { source: 'lmu' });
  check('on: DMG opens on an LMU frame', t.root.getAttribute('data-dmg') === 'on' && t.cols[DMG].style.width === (46 / 12).toFixed(3) + 'em', t.cols[DMG].style.width);
  const rows = t.rows();
  const cell = (i) => dmgCell(rows[i]);
  const text = (i) => byClass(cell(i), 'standings__dmg-text').textContent;
  const part = (i) => byClass(cell(i), 'standings__dmg-part');
  check('the DMG cell sits third from the right, before INC', rows[0].children.indexOf(cell(0)) === 11 && rows[0].children.length === 14);
  check('clean car: blank, not 0%', text(0) === '' && cell(0).getAttribute('data-dmg') === 'clean', `"${text(0)}"`);
  check('one dent level: 6%, amber (light)', text(1) === '6%' && cell(1).getAttribute('data-dmg') === 'light', text(1));
  check('5/16: 31%, red (heavy)', text(2) === '31%' && cell(2).getAttribute('data-dmg') === 'heavy', text(2));
  check('detached mark shown on the car that lost a part, not the others', !part(2).hidden && part(0).hidden && part(1).hidden);
  check('no reading: a dash', text(3) === '—' && cell(3).getAttribute('data-dmg') === 'none', text(3));
  check('tooltips say what the number is', /dent levels/.test(cell(2).title) && /part has come off/.test(cell(2).title) && /No damage reading/.test(cell(3).title), cell(2).title);

  // Repaired: the reading falls back to clean and the mark goes.
  t.update([FIELD[0], FIELD[1], car(3, { bodyDamage: 0, bodyDamageGrade: 'none' }), FIELD[3]], { source: 'lmu' });
  const r3 = dmgCell(t.rows()[2]);
  check('back to clean: blank and the mark hidden', byClass(r3, 'standings__dmg-text').textContent === '' && byClass(r3, 'standings__dmg-part').hidden);

  t.update(FIELD, { source: 'iracing' });
  check('on, but an iRacing frame: collapsed', t.root.getAttribute('data-dmg') === 'off' && t.cols[DMG].style.width === '0px');
  t.update(FIELD, { source: 'r3e' });
  check('on, but a RaceRoom frame: collapsed', t.root.getAttribute('data-dmg') === 'off');
  t.update(FIELD.map((e) => ({ ...e, bodyDamage: undefined, bodyDamageGrade: undefined, partDetached: undefined })), { source: 'lmu' });
  check('on, LMU, no readings at all: column open, every cell a dash (says it is on but has nothing)',
    t.root.getAttribute('data-dmg') === 'on' && t.rows().every((tr) => byClass(dmgCell(tr), 'standings__dmg-text').textContent === '—'));
  t.push({ damage: 'off' });
  t.update(FIELD, { source: 'lmu' });
  check('switched back off: collapsed', t.root.getAttribute('data-dmg') === 'off');
}
{
  const t = mountTower('?standings=all,dmg=on');
  t.update(FIELD, { source: 'lmu' });
  check('URL pin dmg=on opens it', t.root.getAttribute('data-dmg') === 'on');
  const t2 = mountTower('?standings=all,damage=on');
  t2.update(FIELD, { source: 'lmu' });
  check('URL pin damage=on too', t2.root.getAttribute('data-dmg') === 'on');
  const t3 = mountTower('?standings=all');
  t3.update(FIELD, { source: 'lmu' });
  check('a URL pin without it: off', t3.root.getAttribute('data-dmg') === 'off');
}
{
  const css = read('overlay', 'css', 'overlay.css');
  check('css: collapsed off its root attribute, never display:none',
    /\[data-dmg="off"\] \.standings__dmg \{\s*padding: 0;/.test(css));
  check('css: light amber, heavy red', /\.standings__dmg\[data-dmg="light"\] \.standings__dmg-text \{ color: var\(--warn\); \}/.test(css) &&
    /\.standings__dmg\[data-dmg="heavy"\] \.standings__dmg-text \{ color: var\(--pos-loss\)/.test(css));
  check('css: the detached mark honours [hidden]', /\.standings__dmg-part\[hidden\] \{ display: none; \}/.test(css));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) the control panel');
/* -------------------------------------------------------------------------- */
{
  const cp = read('electron', 'control-panel', 'control-panel.js');
  const m = /\{\s*key: 'damage',[\s\S]*?\}/.exec(cp);
  check('a DMG chip on the standings COLUMNS row', !!m && /text: 'DMG'/.test(m[0]));
  check('…LMU-tagged and off by default', !!m && /sims: 'lmu'/.test(m[0]) && /defaultOff: true/.test(m[0]));
  check('viewChipsRow honours defaultOff', /it\.defaultOff \? !!view && view\[it\.key\] === 'on'/.test(cp));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
