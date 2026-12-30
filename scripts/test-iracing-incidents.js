#!/usr/bin/env node
/**
 * scripts/test-iracing-incidents.js — the standings INC column (iRacing): each
 * driver's incident points, where iRacing publishes them.
 *
 *   1. sessionInfo.ts reads `CurDriverIncidentCount` / `TeamIncidentCount` off
 *      every `DriverInfo.Drivers[]` entry, keeping iRacing's -1 ("not
 *      published to you").
 *   2. irIncidentCount (irStandingsExtras.ts): our car from the live
 *      `PlayerCar*IncidentCount` vars (team count in a team race), every other
 *      car from the YAML (team count in a team race), -1 → no figure at all.
 *   3. Real captures (scripts/fixtures/iracing-cap2-dq, -cap4-race: official
 *      races, 2026-11-10): while the race is live the YAML reads -1 for every
 *      car but ours, so only our row carries `incidents`, and it follows the
 *      live count (0 → 17 in the DQ race), never the YAML's slower copy. cap4's
 *      first YAML (qualifying, just official) carried EVERY driver's count —
 *      read through for that session, dropped once telemetry is in the race.
 *   4. Settings: main.js and the server default `incidents` OFF and carry it.
 *   5. The tower: an INC column, iRacing only, off by default; "4x"; blank for
 *      a car iRacing does not publish (never a confident 0x); a real 0 dim;
 *      amber near the limit, red at it; `?standings=inc=on`; the panel's
 *      minimum width grows with it.
 *   6. The control panel: an INC chip, iRacing-tagged, off by default.
 *
 * Run: npm run test:iracing-incidents (after `npm run build`).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};

const { parseSessionInfo } = dist('iracing/sessionInfo.js');
const { irIncidentCount } = dist('iracing/irStandingsExtras.js');

/* -------------------------------------------------------------------------- */
console.log('\n1) sessionInfo — the per-driver counts');
/* -------------------------------------------------------------------------- */
const yaml = (team, drivers) => `---
WeekendInfo:
 TeamRacing: ${team ? 1 : 0}
 WeekendOptions:
  IncidentLimit: 17
DriverInfo:
 DriverCarIdx: 1
 Drivers:
${drivers.map((d) => ` - CarIdx: ${d.idx}
   UserName: Driver ${d.idx}
${d.cur !== undefined ? `   CurDriverIncidentCount: ${d.cur}\n` : ''}${d.team !== undefined ? `   TeamIncidentCount: ${d.team}\n` : ''}`).join('')}
SessionInfo:
 Sessions: []
...
`;
{
  const info = parseSessionInfo(yaml(false, [{ idx: 0, cur: -1, team: -1 }, { idx: 1, cur: 6, team: 6 }, { idx: 2 }]));
  check('parsed', !!info && info.drivers.length === 3);
  const [a, b, c] = info.drivers;
  check('-1 kept as -1 (not published)', a.curDriverIncidents === -1 && a.teamIncidents === -1, JSON.stringify(a));
  check('a real count read', b.curDriverIncidents === 6 && b.teamIncidents === 6);
  check('no key → no field', !('curDriverIncidents' in c) && !('teamIncidents' in c));
  check('incident limit still parsed', info.incidentLimit === 17);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) irIncidentCount — which number for which car');
/* -------------------------------------------------------------------------- */
const frame = (vars) => ({
  tick: 0,
  has: (n) => n in vars,
  count: () => 1,
  num: (n) => (n in vars ? vars[n] : NaN),
  bool: (n) => !!vars[n],
});
{
  const solo = { teamRacing: false };
  const team = { teamRacing: true };
  const f = frame({ PlayerCarMyIncidentCount: 5, PlayerCarTeamIncidentCount: 9 });
  check('solo, our car: the live var, not the YAML', irIncidentCount(f, solo, { curDriverIncidents: 3, teamIncidents: 3 }, 1, 1) === 5);
  check('team, our car: the TEAM live var', irIncidentCount(f, team, { curDriverIncidents: 3, teamIncidents: 7 }, 1, 1) === 9);
  check('solo, a rival: CurDriverIncidentCount', irIncidentCount(f, solo, { curDriverIncidents: 4, teamIncidents: 8 }, 2, 1) === 4);
  check('team, a rival: TeamIncidentCount', irIncidentCount(f, team, { curDriverIncidents: 4, teamIncidents: 8 }, 2, 1) === 8);
  check('a rival at -1 (official session): no figure', irIncidentCount(f, solo, { curDriverIncidents: -1, teamIncidents: -1 }, 2, 1) === undefined);
  check('a rival with no key at all: no figure', irIncidentCount(f, solo, {}, 2, 1) === undefined);
  check('a rival at a real 0: 0', irIncidentCount(f, solo, { curDriverIncidents: 0, teamIncidents: 0 }, 2, 1) === 0);
  const noVars = frame({});
  check('our car, vars missing: falls back to the YAML', irIncidentCount(noVars, solo, { curDriverIncidents: 3 }, 1, 1) === 3);
  check('our car, vars missing and YAML -1: no figure', irIncidentCount(noVars, solo, { curDriverIncidents: -1 }, 1, 1) === undefined);
  const noTeamVar = frame({ PlayerCarMyIncidentCount: 2 });
  check('team race, team var missing, YAML team count present: the YAML team count', irIncidentCount(noTeamVar, team, { teamIncidents: 6 }, 1, 1) === 6);
  check('team race, team var missing, YAML -1: our own count rather than nothing', irIncidentCount(noTeamVar, team, { teamIncidents: -1 }, 1, 1) === 2);
}

/* -------------------------------------------------------------------------- */
console.log('\n3) real captures — official races');
/* -------------------------------------------------------------------------- */
{
  const { IRacingProvider } = dist('iracing/iracingProvider.js');
  const { CaptureSource } = dist('iracing/captureSource.js');
  for (const [name, finalCount] of [['iracing-cap2-dq', 17], ['iracing-cap4-race', null]]) {
    console.log(`\n${name}`);
    const src = new CaptureSource(path.join(__dirname, 'fixtures', name));
    const p = new IRacingProvider({ verbose: false }, { source: src });
    p.start();
    let frames = 0;
    let ownSeen = 0;
    let rivalsWithCount = 0;
    let rivalYamlPublished = 0;
    let wentDown = null;
    let belowYaml = null;
    let aheadOfYaml = 0;
    let last = -1;
    let lastNow = 0;
    while (!src.done()) {
      const t = src.peekTime();
      const now = Number.isFinite(t) ? t : lastNow + 100;
      lastNow = now;
      let fr;
      try {
        fr = p.poll(now, 100);
      } catch {
        continue;
      }
      if (src.done()) break;
      if (!fr.connected || !fr.standings.length) continue;
      frames++;
      const info = p.sessionInfo.current();
      const ownIdx = info.driverCarIdx;
      const cur = info.sessions.find((x) => x.num === info.currentSessionNum);
      if (!cur || cur.resultsOfficial) continue; // a live session only
      for (const d of info.drivers) {
        if (d.carIdx !== ownIdx && typeof d.curDriverIncidents === 'number' && d.curDriverIncidents >= 0) rivalYamlPublished++;
      }
      for (const r of fr.standings) {
        if (r.slotId === ownIdx) {
          if (typeof r.incidents !== 'number') continue;
          ownSeen++;
          if (r.incidents < last && !wentDown) wentDown = `${last} → ${r.incidents}`;
          last = r.incidents;
          const y = info.drivers.find((d) => d.carIdx === ownIdx);
          if (y && y.curDriverIncidents >= 0) {
            if (r.incidents < y.curDriverIncidents && !belowYaml) belowYaml = `${r.incidents} < YAML ${y.curDriverIncidents}`;
            if (r.incidents > y.curDriverIncidents) aheadOfYaml++;
          }
        } else if ('incidents' in r) {
          rivalsWithCount++;
        }
      }
    }
    p.stop();
    check('frames with standings seen', frames > 0, frames);
    check('live session: the YAML publishes no rival\'s count (all -1) — the case the column must survive', rivalYamlPublished === 0, rivalYamlPublished);
    check('so no rival row carries incidents (blank, never 0x)', rivalsWithCount === 0, rivalsWithCount);
    check('our row carries a count', ownSeen > 0, ownSeen);
    check('our count never goes down', wentDown === null, wentDown);
    check('our count is never behind the YAML\'s copy', belowYaml === null, belowYaml);
    if (finalCount !== null) check(`our count ends at the DQ limit (${finalCount}x)`, last === finalCount, last);
    console.log(`  (info: ${aheadOfYaml} frames where the live count was ahead of the YAML)`);
  }
}

{
  // cap4's first YAML: qualifying (session 1) official, the race (2) next.
  const zlib = require('node:zlib');
  const { decodeSessionInfo } = dist('iracing/sessionInfo.js');
  const dir = path.join(__dirname, 'fixtures', 'iracing-cap4-race');
  const load = (f) => parseSessionInfo(decodeSessionInfo(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))));
  const q = load('session-32.yaml.gz');
  console.log('\niracing-cap4-race: the YAML once qualifying is official');
  check('current session = qualifying, official', q.currentSessionNum === 1 && q.sessions.find((x) => x.num === 1).resultsOfficial);
  const field = q.drivers.filter((d) => !d.isPaceCar && d.carIdx !== q.driverCarIdx).map((d) => d.curDriverIncidents);
  check('every rival\'s count published (none -1)', field.length > 0 && field.every((n) => n >= 0), field.join(','));
  const inQuali = frame({ SessionNum: 1 });
  const inRace = frame({ SessionNum: 2 });
  const d6 = q.drivers.find((d) => d.userName === 'Driver 6');
  check('a rival\'s qualifying count passes through while telemetry is in qualifying', irIncidentCount(inQuali, q, d6, d6.carIdx, q.driverCarIdx) === 3);
  check('…and is dropped once telemetry is in the race (the YAML is a session behind)', irIncidentCount(inRace, q, d6, d6.carIdx, q.driverCarIdx) === undefined);
  const r = load('session-33.yaml.gz');
  check('the next YAML (the race, live): rivals back to -1', r.drivers.filter((d) => !d.isPaceCar && d.carIdx !== r.driverCarIdx).every((d) => d.curDriverIncidents === -1));
}

/* -------------------------------------------------------------------------- */
console.log('\n4) settings — default off, carried through');
/* -------------------------------------------------------------------------- */
{
  const main = read('electron', 'main.js');
  const block = (name) => {
    const m = new RegExp('\\n    ' + name + ': (\\{[\\s\\S]*?\\n    \\}),').exec(main.replace(/\r\n/g, '\n'));
    return m ? m[1] : '{}';
  };
  const fn = (name) => {
    const m = new RegExp('function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(main.replace(/\r\n/g, '\n'));
    return m ? m[0] : '';
  };
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(`${fn('clamp')}
    function defaultSettings() { return { standings: ${block('standings')} }; }
    ${fn('normalizeStandings')}
    this.d = defaultSettings; this.n = normalizeStandings;`, ctx);
  check('main.js: incidents defaults off', ctx.d().standings.incidents === 'off');
  check('main.js: an old config (no key) normalises off', ctx.n({ standings: { limit: 'all' } }).incidents === 'off');
  check('main.js: on round-trips', ctx.n({ standings: { incidents: 'on' } }).incidents === 'on');
  check('main.js: junk falls back off', ctx.n({ standings: { incidents: 'yes' } }).incidents === 'off');

  const srv = require(path.join(ROOT, 'dist', 'server', 'index.js'));
  const before = srv.getAppearance();
  check('server: incidents defaults off', before.standings.incidents === 'off');
  const a = srv.setAppearance({ standings: { incidents: 'on' } });
  check('server: incidents on survives the rebuild (OBS would ignore it otherwise)', a.standings.incidents === 'on');
  const b = srv.setAppearance({ standings: { last: 'off' } });
  check('server: another switch sent alone leaves incidents on', b.standings.incidents === 'on' && b.standings.last === 'off');
  srv.setAppearance({ standings: before.standings });
  check('server: back off', srv.getAppearance().standings.incidents === 'off');
}

/* -------------------------------------------------------------------------- */
console.log('\n5) the tower — the INC column');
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
    // fitNameColumn reads the <col>s to size the panel's floor.
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const c of n.children || []) { if (c.tagName === String(sel).toUpperCase()) out.push(c); walk(c); } };
      walk(this);
      return out;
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
    Date, Set, Map, Math, JSON, isFinite, parseInt, parseFloat, URLSearchParams,
    document: { createElement: makeElement },
    window: {
      location: { search: search || '' },
      getComputedStyle: () => ({ fontSize: '12px', paddingLeft: '0', paddingRight: '0' }),
      ApexOverlay: {
        registerWidget: (_id, w) => { widget = w; }, classColor: () => '#fff', classLabel: (c) => String(c),
        sessionStrip: () => () => {}, playerLapsCompleted: () => -1,
      },
      ApexAppearance: { onStandings: (cb) => { push = cb; } },
    },
  };
  sandbox.window.window = sandbox.window;
  sandbox.window.parent = sandbox.window;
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
// A field where iRacing published everyone (a session that does), and one
// where it published only ours (every official capture).
const FIELD = [car(1, { incidents: 0 }), car(2, { incidents: 4 }), car(3, { incidents: 13 }), car(4, { incidents: 17 }), car(5)];
const OFFICIAL = [car(1), car(2, { incidents: 4 }), car(3), car(4)];
const IR = (extra) => ({ source: 'iracing', iracing: { incidentLimit: 17 }, ...(extra || {}) });
const INC = 12;
const PIT = 13;
const incCell = (tr) => byClass(tr, 'standings__inc');
const incText = (tr) => byClass(incCell(tr), 'standings__inc-text').textContent;
{
  const t = mountTower('');
  check('14 columns, INC heading between DMG and the pit column', t.cols.length === 14 && t.head[INC].textContent === 'INC' && t.head[INC - 1].textContent === 'DMG' && t.head[PIT].textContent === '');
  check('the heading says a blank is "not published", not clean', /not published, not clean/.test(t.head[INC].title) && /team/.test(t.head[INC].title), t.head[INC].title);
  check('init: INC collapsed before any frame', t.root.getAttribute('data-inc') === 'off');
  t.update(FIELD, IR());
  check('default: INC collapsed on an iRacing frame', t.root.getAttribute('data-inc') === 'off' && t.cols[INC].style.width === '0px', t.cols[INC].style.width);
  const minOff = Number(t.root.getAttribute('data-min-w'));

  t.push({ incidents: 'on' });
  t.update(FIELD, IR());
  check('on: INC opens on an iRacing frame', t.root.getAttribute('data-inc') === 'on' && t.cols[INC].style.width === (36 / 12).toFixed(3) + 'em', t.cols[INC].style.width);
  const minOn = Number(t.root.getAttribute('data-min-w'));
  check('the panel\'s minimum width grows by the column (36px at the base text)', minOff > 0 && minOn - minOff === 36, `${minOff} → ${minOn}`);
  const rows = t.rows();
  check('the INC cell sits second from the right', rows[0].children.indexOf(incCell(rows[0])) === INC && rows[0].children.length === 14);
  check('a real 0: a dim "0x"', incText(rows[0]) === '0x' && incCell(rows[0]).getAttribute('data-inc') === 'zero', incText(rows[0]));
  check('4 of 17: "4x", plain', incText(rows[1]) === '4x' && incCell(rows[1]).getAttribute('data-inc') === 'some');
  check('13 of 17 (within 4): amber', incText(rows[2]) === '13x' && incCell(rows[2]).getAttribute('data-inc') === 'near');
  check('17 of 17: red', incText(rows[3]) === '17x' && incCell(rows[3]).getAttribute('data-inc') === 'over');
  check('not published: blank, not 0x', incText(rows[4]) === '' && incCell(rows[4]).getAttribute('data-inc') === 'hidden', `"${incText(rows[4])}"`);
  check('tooltips: the count against the limit, and "does not publish"',
    /13x incident points of a 17x limit/.test(incCell(rows[2]).title) && /does not publish/.test(incCell(rows[4]).title), incCell(rows[2]).title);

  t.update(OFFICIAL, IR());
  const o = t.rows();
  check('official race (only ours published): our "4x", every other row blank',
    incText(o[1]) === '4x' && [0, 2, 3].every((i) => incText(o[i]) === ''), o.map(incText).join('|'));

  t.update(FIELD, { source: 'iracing' });
  check('no limit known: no colour (13x plain, 17x plain)',
    incCell(t.rows()[2]).getAttribute('data-inc') === 'some' && incCell(t.rows()[3]).getAttribute('data-inc') === 'some');
  t.update(FIELD, { source: 'iracing', player: { trackLimits: { points: 4, pointsLimit: 17, pointsLimitEnforced: true } } });
  check('the limit off the Track Limits block when frame.iracing is absent', incCell(t.rows()[3]).getAttribute('data-inc') === 'over');

  t.update(FIELD, { source: 'lmu' });
  check('on, but an LMU frame: collapsed', t.root.getAttribute('data-inc') === 'off' && t.cols[INC].style.width === '0px');
  t.update(FIELD, { source: 'r3e' });
  check('on, but a RaceRoom frame: collapsed', t.root.getAttribute('data-inc') === 'off');
  t.push({ incidents: 'off' });
  t.update(FIELD, IR());
  check('switched back off: collapsed', t.root.getAttribute('data-inc') === 'off');
  check('…and the minimum width back where it was', Number(t.root.getAttribute('data-min-w')) === minOff);
}
{
  const t = mountTower('?standings=all,inc=on');
  t.update(FIELD, IR());
  check('URL pin inc=on opens it', t.root.getAttribute('data-inc') === 'on');
  const t2 = mountTower('?standings=all,incidents=on');
  t2.update(FIELD, IR());
  check('URL pin incidents=on too', t2.root.getAttribute('data-inc') === 'on');
  const t3 = mountTower('?standings=all');
  t3.update(FIELD, IR());
  check('a URL pin without it: off', t3.root.getAttribute('data-inc') === 'off');
}
{
  const css = read('overlay', 'css', 'overlay.css');
  check('css: collapsed off its root attribute, never display:none', /\[data-inc="off"\] \.standings__inc,[^{]*\{\s*padding: 0;/.test(css));
  check('css: zero muted, near amber, over red',
    /\.standings__inc\[data-inc="zero"\] \.standings__inc-text \{ color: var\(--text-muted\); \}/.test(css) &&
    /\.standings__inc\[data-inc="near"\] \.standings__inc-text \{ color: var\(--warn\); \}/.test(css) &&
    /\.standings__inc\[data-inc="over"\] \.standings__inc-text \{ color: var\(--pos-loss\)/.test(css));
}

/* -------------------------------------------------------------------------- */
console.log('\n6) the control panel');
/* -------------------------------------------------------------------------- */
{
  const cp = read('electron', 'control-panel', 'control-panel.js');
  const m = /\{\s*key: 'incidents',[\s\S]*?\}/.exec(cp);
  check('an INC chip on the standings COLUMNS row', !!m && /text: 'INC'/.test(m[0]));
  check('…iRacing-tagged and off by default', !!m && /sims: 'iracing'/.test(m[0]) && /defaultOff: true/.test(m[0]));
  check('…after DMG, before PIT', cp.indexOf("key: 'damage'") < cp.indexOf("key: 'incidents'") && cp.indexOf("key: 'incidents'") < cp.indexOf("{ key: 'pit', text: 'PIT'"));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
