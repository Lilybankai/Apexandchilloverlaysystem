/**
 * scripts/test-sector-lines.js — where the track map's sector lines come from.
 * -----------------------------------------------------------------------------
 * LMU publishes no sector geometry, so the lines are bracketed from the poll
 * each car's `sector` changes on (src/telemetry/sectorLines.ts). The rule that
 * matters is that a line is only ever a MEASURED place: these cases drive the
 * learner with a synthetic field at LMU's real poll rate and check that
 *
 *   - nothing is published before a car has crossed a line,
 *   - one crossing places a line inside its bracket and more only narrow it,
 *   - the things that are not crossings (the start/finish line, a pit lane, a
 *     teleport, a torn row, a replay) never move a line,
 *   - the result survives a restart through its cache, and
 *   - the Sector lines setting reaches every surface that draws it.
 *
 * Run: npm run test:sector-lines   (needs `npm run build` first)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const S = require(path.join(ROOT, 'dist', 'telemetry', 'sectorLines.js'));

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.error(`  FAIL ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'apex-sectors-'));
const KEY = 'test-circuit-5000';
const L = 5000;
/** The true lines of the synthetic circuit, metres. */
const LINE1 = 1612.4;
const LINE2 = 3340.9;
const sectorAt = (d) => (d < LINE1 ? 1 : d < LINE2 ? 2 : 3);
const car = (slotId, d, extra) => ({ slotId, sector: sectorAt(d), lapDistM: d, inPit: false, ...extra });

/* --------------------------- cleanSectorFractions ------------------------- */
{
  const c = S.cleanSectorFractions;
  check('clean: sorted and rounded', JSON.stringify(c([0.66668, 0.31234567])) === '[0.3123,0.6667]');
  check('clean: the start/finish line is not a sector line', c([0, 0.01, 0.5, 0.99, 1]).join() === '0.5');
  check('clean: garbage and duplicates dropped', c([NaN, '0.4', null, 0.4, 0.40001]).join() === '0.4');
  check('clean: not a list → none', c(undefined).length === 0 && c(null).length === 0);
  check('clean: capped', c(Array.from({ length: 40 }, (_, i) => 0.03 + i * 0.02)).length === S.MAX_SECTOR_LINES);
}

/* --------------------------------- learner -------------------------------- */
{
  const dir = tmp();
  const lr = new S.SectorLineLearner(dir);
  check('nothing known at a new circuit', lr.update(KEY, L, []).length === 0);
  check('a car sitting in sector 1: still nothing', lr.update(KEY, L, [car(1, 1500)]).length === 0 &&
    lr.update(KEY, L, [car(1, 1600)]).length === 0);
  // 1600 → 1620: the line is between them.
  let out = lr.update(KEY, L, [car(1, 1620)]);
  check('one crossing publishes that line, inside its bracket', out.length === 1 && out[0] * L >= 1600 && out[0] * L <= 1620, out.join());
  check('…and only that line: S2/S3 is not guessed', out.length === 1);
  // A second car narrows it: 1608 → 1615.
  lr.update(KEY, L, [car(2, 1608)]);
  out = lr.update(KEY, L, [car(2, 1615)]);
  // The bracket is now 1608..1615 (middle 1611.5). The PUBLISHED line only
  // moves when the estimate has moved 3 m — each move redraws the map's road —
  // so it may still read 1610; either way it is inside the new bracket.
  check('a second crossing narrows the bracket', out[0] * L >= 1608 && out[0] * L <= 1615, String(out[0] * L));
  // The other line.
  lr.update(KEY, L, [car(1, 3335)]);
  out = lr.update(KEY, L, [car(1, 3345)]);
  check('the second line arrives when a car crosses it', out.length === 2 && Math.abs(out[1] * L - 3340) < 0.6, out.join());
  check('lines come out in lap order', out[0] < out[1]);

  // Not crossings.
  const before = out.join();
  lr.update(KEY, L, [car(1, 4990)]);
  out = lr.update(KEY, L, [car(1, 8)]);
  check('3 → 1 is the start/finish line, not a sector line', out.join() === before);
  lr.update(KEY, L, [car(3, 900)]);
  out = lr.update(KEY, L, [car(3, 2400)]);
  check('a jump wider than a poll can cover is a teleport, not a crossing', out.join() === before);
  lr.update(KEY, L, [car(4, 1500)]);
  lr.update(KEY, L, [car(4, 1580, { inPit: true })]);
  out = lr.update(KEY, L, [car(4, 1700)]);
  check('a gap in a car\'s samples (pit lane) is not bridged', out.join() === before);
  lr.update(KEY, L, [car(5, 1590)]);
  lr.update(KEY, L, [{ slotId: 5, sector: undefined, lapDistM: 1605, inPit: false }]);
  out = lr.update(KEY, L, [car(5, 1625)]);
  check('nor is a row with no sector', out.join() === before);
  lr.update(KEY, L, [car(6, 3300)]);
  out = lr.update(KEY, L, [{ slotId: 6, sector: 1, lapDistM: 3310, inPit: false }]);
  check('a sector going backwards is not a crossing', out.join() === before);
  lr.update(KEY, L, [car(7, 1000)]);
  out = lr.update(KEY, L, [{ slotId: 7, sector: 3, lapDistM: 1010, inPit: false }]);
  check('nor is a jump of two sectors', out.join() === before);

  // One torn row far from the bracket does not move a line twenty cars agreed on.
  lr.update(KEY, L, [{ slotId: 8, sector: 1, lapDistM: 2000, inPit: false }]);
  out = lr.update(KEY, L, [{ slotId: 8, sector: 2, lapDistM: 2010, inPit: false }]);
  check('one contradicting crossing does not move an agreed line', out.join() === before, out.join());

  // The cache: a new learner (a restart) knows the lines before any car moves.
  const lr2 = new S.SectorLineLearner(dir);
  const cached = lr2.update(KEY, L, []);
  const live = before.split(',').map(Number);
  check('a restart reads the lines back from the cache', cached.length === 2 &&
    cached.every((f, i) => Math.abs(f - live[i]) * L < 3), cached.join());
  const again = cached.join();
  const file = S.loadSectorLines(KEY, dir);
  check('the cache keeps the bracket, so later sessions go on narrowing it',
    file && file.lines[0] && file.lines[0].lo === 1608 && file.lines[0].hi === 1615 && file.lines[0].n === 2);
  check('the cache is one file per circuit', fs.existsSync(path.join(dir, `${KEY}.json`)));
  check('…in a folder of its own, not among the learned circuits (the importer reads every .json there)',
    path.basename(S.sectorLinesDir()) === 'sectors' && S.sectorLinesDir() !== require(path.join(ROOT, 'dist', 'telemetry', 'trackMap.js')).trackMapDir());

  // Another circuit starts from nothing; coming back reads the cache again.
  check('a different circuit knows nothing', lr2.update('other-circuit-4000', 4000, []).length === 0);
  check('…and back at the first, its lines return', lr2.update(KEY, L, []).join() === again);
  check('a wrong-length cache is not used (another layout under the same name)',
    new S.SectorLineLearner(dir).update(KEY, L + 400, []).length === 0);
  check('garbage in the cache file is ignored', (() => {
    const d = tmp();
    fs.writeFileSync(path.join(d, `${KEY}.json`), '{"key":"test-circuit-5000","lengthM":5000,"lines":[{"lo":900,"hi":100}]}');
    return new S.SectorLineLearner(d).update(KEY, L, []).length === 0;
  })());
  check('no lap length, no lines', new S.SectorLineLearner(tmp()).update(KEY, 0, [car(1, 1600)]).length === 0);
}

/* --- contradictions outnumbering the agreements replace a bad first read --- */
{
  const lr = new S.SectorLineLearner(tmp());
  // A bad first crossing at 2000 m, then the field crossing the real line.
  lr.update(KEY, L, [{ slotId: 90, sector: 1, lapDistM: 2000, inPit: false }]);
  lr.update(KEY, L, [{ slotId: 90, sector: 2, lapDistM: 2010, inPit: false }]);
  let out = [];
  for (let i = 0; i < 3; i++) {
    lr.update(KEY, L, [car(i, 1605 + i)]);
    out = lr.update(KEY, L, [car(i, 1618 + i)]);
  }
  check('a bad first reading is replaced once the field disagrees with it',
    out.length === 1 && Math.abs(out[0] * L - LINE1) < 12, out.map((f) => f * L).join());
}

/* ----- lines out of order: neither is drawn until a crossing settles it ---- */
{
  const lr = new S.SectorLineLearner(tmp());
  lr.update(KEY, L, [{ slotId: 1, sector: 2, lapDistM: 1000, inPit: false }]);
  lr.update(KEY, L, [{ slotId: 1, sector: 3, lapDistM: 1010, inPit: false }]);
  lr.update(KEY, L, [{ slotId: 2, sector: 1, lapDistM: 3000, inPit: false }]);
  const out = lr.update(KEY, L, [{ slotId: 2, sector: 2, lapDistM: 3010, inPit: false }]);
  check('S2/S3 before S1/S2 is a contradiction: draw neither', out.length === 0, out.join());
}

/* ------------- a field at LMU's poll rate: how good, how quickly ----------- */
{
  const lr = new S.SectorLineLearner(tmp());
  // 24 cars, 55–85 m/s, spread round the lap, polled every 150 ms for one lap
  // of the slowest. Deterministic: no Math.random.
  const cars = Array.from({ length: 24 }, (_, i) => ({ id: i, d: (i * 211.7) % L, v: 55 + ((i * 7) % 31) }));
  let out = [];
  let changes = 0;
  let last = '';
  let firstBothAt = -1;
  const steps = Math.ceil(L / 55 / 0.15);
  for (let s = 0; s < steps; s++) {
    for (const c of cars) c.d = (c.d + c.v * 0.15) % L;
    out = lr.update(KEY, L, cars.map((c) => car(c.id, c.d)));
    const sig = out.join();
    if (sig !== last) { last = sig; changes++; }
    if (firstBothAt < 0 && out.length === 2) firstBothAt = s * 0.15;
  }
  check('a field places both lines', out.length === 2, out.join());
  check('…to within 3 m of the truth', Math.abs(out[0] * L - LINE1) < 3 && Math.abs(out[1] * L - LINE2) < 3,
    `${(out[0] * L - LINE1).toFixed(2)} m, ${(out[1] * L - LINE2).toFixed(2)} m`);
  check('…within the first half-minute', firstBothAt >= 0 && firstBothAt < 30, `${firstBothAt.toFixed(1)} s`);
  // Every change re-renders the map's cached road once. A handful is fine; one
  // per crossing (48 here) would be a stutter through the first lap.
  check('…and the published lines move only a handful of times', changes <= 10, String(changes));

  // A solo driver: one car, one lap.
  const solo = new S.SectorLineLearner(tmp());
  let d = 10;
  let o = [];
  for (let s = 0; s < 600 && d < L - 20; s++) { d += 62 * 0.15; o = solo.update(KEY, L, [car(1, d)]); }
  check('one car, one lap: both lines, each within its 10 m bracket',
    o.length === 2 && Math.abs(o[0] * L - LINE1) < 6 && Math.abs(o[1] * L - LINE2) < 6, o.map((f) => (f * L).toFixed(1)).join());
}

/* ----------------------- the frame, sim by sim ---------------------------- */
{
  const { SimulatorProvider } = require(path.join(ROOT, 'dist', 'telemetry', 'simulatorProvider.js'));
  const sim = new SimulatorProvider();
  let frame = null;
  for (let i = 0; i < 5; i++) frame = sim.poll ? sim.poll(i * 0.05, 0.05) : null;
  check('demo mode publishes its own two lines', frame && frame.trackMap && Array.isArray(frame.trackMap.sectors) &&
    frame.trackMap.sectors.length === 2 && frame.trackMap.sectors[0] < frame.trackMap.sectors[1]);

  const src = (f) => fs.readFileSync(path.join(ROOT, 'src', 'telemetry', f), 'utf8');
  const lmu = src('lmuRestProvider.ts');
  check('LMU: the learner is fed every car\'s sector and lap distance',
    /this\.sectorLines\.update\(/.test(lmu) && /sector: speedAndSectorOf\(c\)\.sector/.test(lmu) && /lapDistM: c\.lapDistance/.test(lmu));
  check('LMU: a replay reads the lines but teaches none', /replayPositions\s*\?\s*\[\]/.test(lmu));
  check('LMU: no list on the wire until a line is known', /\.\.\.\(sectors\.length \? \{ sectors \} : \{\}\)/.test(lmu));
  const ir = src(path.join('iracing', 'iracingProvider.ts'));
  check('iRacing: its own SplitTimeInfo lines, however many', /cleanSectorFractions\(sectorStartPcts\)/.test(ir) && /info\.sectorStartPcts,\s*\);/.test(ir));
  const r3e = src(path.join('r3e', 'r3eProvider.ts'));
  check('RaceRoom: only the lines the sim published, never the lap timer\'s fallback thirds',
    /sector_start_factors\.sector2/.test(r3e) && /lines\.length === 2 \? \{ sectorLines: lines \} : \{\}/.test(r3e));
}

/* ------------------- the setting, on every surface ------------------------ */
{
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  const main = read('electron', 'main.js');
  check('main: default is Practice only', /trackmap: \{ sectors: 'practice' \}/.test(main));
  check('main: normalised on load', /trackmap: normalizeTrackmap\(stored\.trackmap\)/.test(main));
  check('main: on the appearance push', /trackmap: normalizeTrackmap\(s\.trackmap\)/.test(main));
  check('main: a panel update is merged, not dropped', /partial\.trackmap && typeof partial\.trackmap === 'object'/.test(main));
  check('main: a change re-tells the overlays', /JSON\.stringify\(next\.trackmap\) !== JSON\.stringify\(current\.trackmap\)/.test(main) &&
    /partial\.trackmap !== undefined/.test(main));
  check('main: the track map card gets it', /trackmapView: o\.id === 'trackmap' \? normalizeTrackmap\(settings\.trackmap\) : undefined/.test(main));
  // The normaliser itself, lifted out of main.js (which needs Electron to load).
  const fn = /function normalizeTrackmap\(v\) \{[^]*?\n\}/.exec(main);
  const norm = fn ? new Function(`${fn[0]}; return normalizeTrackmap;`)() : null;
  check('main: normaliser keeps the three values and defaults the rest', !!norm &&
    norm({ sectors: 'off' }).sectors === 'off' && norm({ sectors: 'always' }).sectors === 'always' &&
    norm({ sectors: 'practice' }).sectors === 'practice' && norm({ sectors: 'race' }).sectors === 'practice' &&
    norm(undefined).sectors === 'practice' && norm('always').sectors === 'practice');

  const app = read('overlay', 'js', 'appearance.js');
  check('overlay: carried by both delivery routes (in-game push and the OBS poll)',
    /applyTrackmap\(appearance\.trackmap\)/.test(app) && /applyTrackmap\(cfg\.trackmap\)/.test(app));
  check('overlay: the widget reads it through ApexAppearance.trackmapView()',
    /trackmapView: function \(\)/.test(app) && /A\.trackmapView\(\)/.test(read('overlay', 'js', 'widgets', 'trackmap.js')));

  const cp = read('electron', 'control-panel', 'control-panel.js');
  check('panel: a SECTOR LINES row with the three choices',
    /function trackmapRow/.test(cp) && /\['off', 'Off'\]/.test(cp) && /\['practice', 'Practice only'\]/.test(cp) && /\['always', 'Always'\]/.test(cp));
  check('panel: it saves through settings.trackmap', /updateSettings\(\{ trackmap: \{ sectors: select\.value \} \}\)/.test(cp));
  check('panel: on the card and handed to the gallery', /if \(o\.trackmapView\) li\.appendChild\(trackmapRow\(o\)\)/.test(cp) &&
    /speedoClassicRow, trackmapRow(, \w+)* \}/.test(cp));
  check('gallery: the row sits under What to show', /rows\.trackmapRow\(o\)/.test(read('electron', 'control-panel', 'overlay-gallery.js')));

  try {
    const srv = require(path.join(ROOT, 'dist', 'server', 'index.js'));
    check('server: default is Practice only', srv.getAppearance().trackmap.sectors === 'practice');
    check('server: carries a choice to OBS', srv.setAppearance({ trackmap: { sectors: 'always' } }).trackmap.sectors === 'always');
    check('server: ignores nonsense', srv.setAppearance({ trackmap: { sectors: 'sometimes' } }).trackmap.sectors === 'always');
    check('server: an unrelated update leaves it alone', srv.setAppearance({ panelOpacity: 80 }).trackmap.sectors === 'always');
    srv.setAppearance({ trackmap: { sectors: 'practice' } });
  } catch (e) {
    check('server module loads', false, e && e.message);
  }
}

console.log(`test-sector-lines: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
