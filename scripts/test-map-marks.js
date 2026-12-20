/**
 * scripts/test-map-marks.js — the track map's markers.
 * -----------------------------------------------------------------------------
 * In a team event, between our own stints, the map used to draw our car as one
 * class dot among thirty: LMU marks no car as the player while a teammate
 * drives, and the map's highlight was keyed on that flag alone. These cases pin
 * the fix where it can be checked without a sim:
 *
 *   1. `markerKind` (overlay/js/map-marks.js): which marker each car gets.
 *   2. The overlay widget itself, run against a recording canvas: our entry is
 *      painted white, last, with the player's rings — in both designs — and a
 *      frame with us driving paints exactly what it always did.
 *   3. The Team tab: the snapshot carries the flag, and the map painter picks
 *      our entry by it (which is also what the web pit wall draws).
 *   4. Every overlay host that loads the widget loads the helper first.
 *
 * Run: npm run test:map-marks
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'overlay', 'js', 'map-marks.js'));
const CHARTS = require(path.join(ROOT, 'electron', 'control-panel', 'team-charts.js'));
const { buildTeamSnapshot } = require(path.join(ROOT, 'electron', 'team-snapshot.js'));

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.error(`  FAIL ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
}

/* ------------------------------ 1. markerKind ----------------------------- */
{
  check('driven car: the player marker', M.markerKind({ isPlayer: true }, { isOwn: true }) === 'ego');
  check('driven car with no standings row: still the player', M.markerKind({ isPlayer: true }, undefined) === 'ego');
  check('another car: a class dot', M.markerKind({ isPlayer: false }, { carClass: 'LMGT3' }) === 'field');
  check('LMU, teammate driving (no player car on the map): our entry is the team marker',
    M.markerKind({ isPlayer: false }, { teammateDriving: true }) === 'team');
  check('iRacing, teammate driving (isPlayer stays on the team car): the row wins',
    M.markerKind({ isPlayer: true }, { teammateDriving: true }) === 'team');
  check('a truthy-but-not-true flag is not trusted', M.markerKind({ isPlayer: false }, { teammateDriving: 'yes' }) === 'field');
  check('the camera car while a teammate drives ANOTHER row: still a class dot',
    M.markerKind({ isPlayer: false }, { isPlayer: true }) === 'field');
  check('nothing at all: a class dot', M.markerKind(undefined, undefined) === 'field');
}

/* ------------------------- 2. the widget, recorded ------------------------ */

/** A 2-D context that remembers every fill and stroke with the paint it used. */
function recordingContext(log) {
  const state = { fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1 };
  let pathPts = [];
  const noop = () => {};
  const ctx = {
    canvas: null,
    beginPath() { pathPts = []; },
    moveTo(x, y) { pathPts.push(['M', x, y]); },
    lineTo(x, y) { pathPts.push(['L', x, y]); },
    arc(x, y, r) { pathPts.push(['A', x, y, r]); },
    ellipse(x, y) { pathPts.push(['E', x, y]); },
    closePath: noop,
    fill() { log.push({ op: 'fill', style: state.fillStyle, alpha: state.globalAlpha, path: pathPts.slice() }); },
    stroke() { log.push({ op: 'stroke', style: state.strokeStyle, width: state.lineWidth, alpha: state.globalAlpha, path: pathPts.slice() }); },
    fillText(text, x, y) { log.push({ op: 'text', text, style: state.fillStyle, x, y }); },
    drawImage() { log.push({ op: 'blit' }); },
    clearRect: noop, setTransform: noop, save: noop, restore: noop, translate: noop, scale: noop,
    createLinearGradient() { return { addColorStop: noop, gradient: true }; },
    createRadialGradient() { return { addColorStop: noop, gradient: true }; },
  };
  for (const k of Object.keys(state)) {
    Object.defineProperty(ctx, k, { get: () => state[k], set: (v) => { state[k] = v; } });
  }
  for (const k of ['lineJoin', 'lineCap', 'font', 'textAlign', 'textBaseline', 'shadowColor', 'shadowBlur', 'shadowOffsetY', 'filter']) {
    ctx[k] = '';
  }
  return ctx;
}

/** A 400 m-radius circle of 240 points: a circuit with no surprises in it. */
function circleShape() {
  const points = [];
  for (let i = 0; i < 240; i++) {
    const a = (i / 240) * Math.PI * 2;
    points.push([Math.round(Math.cos(a) * 4000) / 10, Math.round(Math.sin(a) * 2500) / 10, 0]);
  }
  return { key: 'test-circuit-2000', lengthM: 2000, halfWidthM: 6, binM: 8.3, points, revision: 1 };
}

/**
 * Load the real widget into a sandbox and hand back `{ frame(f) → log }`:
 * each call paints one frame and returns what was drawn on the VISIBLE canvas
 * (the offscreen road bitmap has its own log, `road`).
 */
async function loadWidget(search, appearance) {
  const visible = [];
  const road = [];
  let made = 0;
  const el = (tag) => {
    const node = {
      tagName: tag, style: {}, className: '', textContent: '', children: [],
      clientWidth: 360, clientHeight: 0, offsetHeight: 0, width: 0, height: 0,
      appendChild(c) { this.children.push(c); },
      set innerHTML(v) { this.children = []; },
    };
    if (tag === 'canvas') {
      // The first canvas is the widget's own; every later one is offscreen.
      const log = made++ === 0 ? visible : road;
      const ctx = recordingContext(log);
      node.getContext = () => ctx;
    }
    return node;
  };
  let registered = null;
  const shape = circleShape();
  const win = {
    ApexOverlay: {
      classColor: (cls) => (cls === 'LMGT3' ? '#35d07f' : cls === 'LMP2' ? '#4d7cfe' : '#8aa0b8'),
      registerWidget: (id, w) => { registered = w; },
    },
    ApexMapMarks: M,
    ApexRaster: { backingScale: () => 1 },
    ApexAppearance: appearance || undefined,
    location: { search: search || '' },
    addEventListener() {},
  };
  const sandbox = {
    window: win,
    document: { createElement: el },
    URLSearchParams,
    fetch: () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(shape) }),
    Date, Math, isFinite, parseFloat, parseInt, console,
  };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'overlay', 'js', 'widgets', 'trackmap.js'), 'utf8'), sandbox);
  const mount = el('div');
  registered.init({ querySelector: (sel) => (sel.includes('mount') ? mount : el('span')) });
  return {
    road,
    async frame(f) {
      registered.update(f); // first sight of a ready map starts the fetch
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
      visible.length = 0;
      registered.update(f);
      return visible.slice();
    },
  };
}

function frameWith(cars, standings, sessionType, sectors) {
  return {
    session: { track: 'Test Circuit', type: sessionType || 'practice' },
    standings,
    trackMap: {
      key: 'test-circuit-2000', revision: 1, ready: true, progress: 1,
      ...(sectors ? { sectors } : {}),
      cars,
    },
  };
}

const FIELD = [
  { slotId: 1, lapFraction: 0.10, inPit: false, isPlayer: false },
  { slotId: 2, lapFraction: 0.35, inPit: false, isPlayer: false },
  { slotId: 3, lapFraction: 0.60, inPit: false, isPlayer: false },
];
const ROWS = [
  { slotId: 1, carClass: 'LMGT3', classPosition: 1, position: 1 },
  { slotId: 2, carClass: 'LMGT3', classPosition: 2, position: 2 },
  { slotId: 3, carClass: 'LMP2', classPosition: 1, position: 3 },
];
const withRow = (slot, extra) => ROWS.map((r) => (r.slotId === slot ? { ...r, ...extra } : r));
const withCar = (slot, extra) => FIELD.map((c) => (c.slotId === slot ? { ...c, ...extra } : c));

/** The filled discs of a frame, in paint order: [{style, r, x, y}]. */
function discs(log) {
  return log
    .filter((e) => e.op === 'fill' && e.path.length === 1 && e.path[0][0] === 'A')
    .map((e) => ({ style: e.style, x: e.path[0][1], y: e.path[0][2], r: e.path[0][3] }));
}
const isWhite = (s) => typeof s === 'string' && /^#fff(fff)?$/i.test(s);

async function widgetCases() {
  // ── The ribbon (3D) design ────────────────────────────────────────────────
  {
    const w = await loadWidget('?design=ribbon');
    const solo = discs(await w.frame(frameWith(withCar(2, { isPlayer: true }), withRow(2, { isOwn: true }))));
    check('ribbon, we are driving: no white disc anywhere', !solo.some((d) => isWhite(d.style)),
      solo.map((d) => d.style).join(' '));
    const ego = solo[solo.length - 1];
    check('ribbon, we are driving: our dot is last and wears the gradient',
      ego && typeof ego.style === 'object' && ego.style.gradient === true && ego.r > 6);

    const none = discs(await w.frame(frameWith(FIELD, ROWS)));
    check('ribbon, spectating a stranger: every dot is a class colour',
      none.length === 3 && none.every((d) => typeof d.style === 'string' && !isWhite(d.style)));

    const log = await w.frame(frameWith(FIELD, withRow(2, { teammateDriving: true })));
    const team = discs(log);
    const last = team[team.length - 1];
    check('ribbon, teammate driving: exactly one white disc', team.filter((d) => isWhite(d.style)).length === 1,
      team.map((d) => d.style).join(' '));
    check('ribbon, teammate driving: it is drawn last (on top) at the player size', last && isWhite(last.style) && last.r > 6);
    check('ribbon, teammate driving: the rest keep their class colours',
      team.slice(0, -1).every((d) => d.style === '#35d07f' || d.style === '#4d7cfe'));
    const rings = log.filter((e) => e.op === 'stroke' && e.path.length === 1 && e.path[0][0] === 'A' &&
      Math.abs(e.path[0][1] - last.x) < 0.01 && Math.abs(e.path[0][2] - last.y) < 0.01);
    check('ribbon, teammate driving: the player\'s outline and both rings are on it', rings.length === 3,
      rings.map((r) => r.style).join(' | '));

    // iRacing keeps isPlayer on the team car through a swap.
    const ir = discs(await w.frame(frameWith(withCar(2, { isPlayer: true }), withRow(2, { teammateDriving: true }))));
    check('ribbon, iRacing shape (isPlayer + teammateDriving): white, once, last',
      ir.filter((d) => isWhite(d.style)).length === 1 && isWhite(ir[ir.length - 1].style));
  }

  // ── The flat (2D) design ──────────────────────────────────────────────────
  {
    const w = await loadWidget('?design=flat');
    // The player's teardrop is a path, not a disc; its white fill is a 'fill'
    // whose path opens with a moveTo (the nose).
    const nose = (log) => log.filter((e) => e.op === 'fill' && isWhite(e.style) && e.path[0] && e.path[0][0] === 'M');
    const solo = await w.frame(frameWith(withCar(2, { isPlayer: true }), withRow(2, { isOwn: true })));
    const team = await w.frame(frameWith(FIELD, withRow(2, { teammateDriving: true })));
    const none = await w.frame(frameWith(FIELD, ROWS));
    check('flat, we are driving: one white teardrop', nose(solo).length === 1);
    check('flat, teammate driving: our entry gets the same white teardrop', nose(team).length === 1);
    check('flat, spectating a stranger: no white marker', nose(none).length === 0 && !discs(none).some((d) => isWhite(d.style)));
    const teamDiscs = discs(team);
    check('flat, teammate driving: the two other cars are class discs, dimmed behind ours',
      teamDiscs.filter((d) => d.style === '#35d07f' || d.style === '#4d7cfe').length === 2);
    const lastFill = team.filter((e) => e.op === 'fill').pop();
    check('flat, teammate driving: our marker is painted after every other car', lastFill && isWhite(lastFill.style));
    const num = team.filter((e) => e.op === 'text').pop();
    check('flat, teammate driving: its class position is written on it, in dark ink', num && num.text === '2' && num.style === '#0a0b12');
  }
}

/* ------------------------------ 3. Team tab ------------------------------- */
{
  const cars = [
    { slotId: 4, lapFraction: 0.2, inPit: false, isPlayer: false },
    { slotId: 9, lapFraction: 0.5, inPit: false, isPlayer: false },
  ];
  check('team map: nobody ours when no car is the player and no slot is named', CHARTS.ourMapCar(cars, null) === null);
  check('team map: the named team slot is ours', CHARTS.ourMapCar(cars, 9) === cars[1]);
  const driven = [{ ...cars[0], isPlayer: true }, cars[1]];
  check('team map: the driven car is ours when no slot is named', CHARTS.ourMapCar(driven, undefined) === driven[0]);
  check('team map: the team slot beats the player flag', CHARTS.ourMapCar(driven, 9) === driven[1]);
  check('team map: a slot that is not on the map falls back to the player', CHARTS.ourMapCar(driven, 77) === driven[0]);
  check('team map: slot 0 is a slot, not "none"', CHARTS.ourMapCar([{ slotId: 0, isPlayer: false }], 0) !== null);

  const frame = {
    connected: true, source: 'lmu',
    session: { track: 'Spa', type: 'race' },
    player: { lap: {}, tyres: {} },
    standings: [
      { slotId: 4, position: 1, driverName: 'Leader', carClass: 'LMP2', isPlayer: true },
      { slotId: 9, position: 2, driverName: 'Micky', carClass: 'LMGT3', isPlayer: false, teammateDriving: true },
    ],
    trackMap: { key: 'spa-7000', revision: 1, ready: true, progress: 1, cars },
  };
  const snap = buildTeamSnapshot(frame, 1000);
  const ours = snap && snap.standings.find((r) => r.slotId === 9);
  const theirs = snap && snap.standings.find((r) => r.slotId === 4);
  check('snapshot: our entry carries teammateDriving', !!ours && ours.teammateDriving === true);
  check('snapshot: no other row does, and it adds nothing to their JSON',
    !!theirs && theirs.teammateDriving === undefined && !JSON.stringify(theirs).includes('teammateDriving'));

  // The painter, on a recording canvas: white marker on slot 9, drawn last.
  const log = [];
  const ctx = recordingContext(log);
  const canvas = { clientWidth: 400, clientHeight: 300, width: 0, height: 0, getContext: () => ctx };
  const row = snap.standings.find((r) => r.teammateDriving === true);
  CHARTS.drawTrackMap(canvas, circleShape(), snap.trackMap.cars, () => 'LMGT3', { teamSlotId: row.slotId });
  const d = discs(log);
  check('team map painter: one white marker, painted last', d.filter((x) => isWhite(x.style)).length === 1 && isWhite(d[d.length - 1].style),
    d.map((x) => x.style).join(' '));
  const log2 = [];
  const ctx2 = recordingContext(log2);
  CHARTS.drawTrackMap({ ...canvas, getContext: () => ctx2 }, circleShape(), snap.trackMap.cars, () => 'LMGT3', {});
  check('team map painter: without the flag nothing is white', !discs(log2).some((x) => isWhite(x.style)));

  const panel = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'team-panel.js'), 'utf8');
  check('team panel: names our entry to the painter from the teammateDriving row',
    /rows\.find\(\(r\) => r\.teammateDriving === true\)/.test(panel) && /teamSlotId: teamRow \? teamRow\.slotId : null/.test(panel));
}

/* ------------------------------- 4. hosts --------------------------------- */
{
  const dir = path.join(ROOT, 'overlay');
  let hosts = 0;
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, name), 'utf8');
    const widget = html.indexOf('src="js/widgets/trackmap.js"');
    if (widget < 0) continue;
    hosts++;
    const helper = html.indexOf('src="js/map-marks.js"');
    check(`${name} loads map-marks.js before the track map`, helper > 0 && helper < widget);
  }
  check('the widget is hosted somewhere (ingame, widget, vr)', hosts >= 3, String(hosts));
}

widgetCases()
  .catch((e) => { failed++; console.error('  FAIL widget harness threw —', e && e.stack ? e.stack : e); })
  .then(() => {
    console.log(`test-map-marks: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
