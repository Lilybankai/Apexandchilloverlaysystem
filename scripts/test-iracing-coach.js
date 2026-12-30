/**
 * scripts/test-iracing-coach.js — coaching on iRacing (claude/iracing-coaching).
 * -----------------------------------------------------------------------------
 * The Practice tab, the AI coach, the live practice coach and the Training
 * overlays (all but Ghost HUD) on iRacing — beta only — with REAL iRacing laps:
 *
 *   scripts/fixtures/iracing-coach-laps.json.gz   14 practice laps as
 *       iracing/irLapTrace.ts recorded them (lap record + trace, the
 *       dead-reckoned driven line where its fit passed): 8 at the Red Bull
 *       Ring in a GR86, 6 at Brands Hatch Indy in a BMW M2 whose series
 *       publishes a BLANK class. Built by scripts/make-iracing-coach-fixture.js.
 *
 *   §0 fixture    anonymised, small, real.
 *   §1 gates      Practice (and Review's Coach) offered on iRacing — on beta
 *                 only, gated on the channel itself; LMU and RaceRoom unchanged.
 *   §2 practice   the Red Bull Ring session → practice review, the session
 *                 coach report, one lap's coach breakdown, driving habits (TC
 *                 "not recorded", ABS "approx."), corners cut by the driven
 *                 line; the blank-class session reviewed too; the class
 *                 fallback; the practice watcher's track name; the cloud
 *                 request names iRacing and the prompt says iRacing.
 *   §3 live coach the iRacing provider takes the coaching hooks; each lap is
 *                 handed over AT THE LINE (the Winton capture replayed), the
 *                 server wires it; the real live-coach engine on the Red Bull
 *                 Ring laps: radio lines, a work list, an approach cue; the
 *                 Focus card and the live coach's switches offered on iRacing.
 *   §4 training   the ghost: the Winton capture's own laps as the lap store,
 *                 replayed with the ghost wanted — frames carry player.ghost,
 *                 the fastest clean lap chased, corners scored; the Training
 *                 reference's iRacing combo keyed as the laps and ghost are;
 *                 no ghost when nothing wants one; the cards on beta, never
 *                 Ghost HUD or Reference Pace.
 *
 * Run: npm run build && npm run test:iracing-coach
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const vm = require('node:vm');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
}

const FIX_PATH = path.join(__dirname, 'fixtures', 'iracing-coach-laps.json.gz');
const FIX = JSON.parse(zlib.gunzipSync(fs.readFileSync(FIX_PATH)).toString('utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-ir-coach-'));
// A private home: the provider's replays below must never read or write the
// driver's own laps, traces, maps or PBs.
process.env.USERPROFILE = path.join(TMP, 'home');
process.env.HOME = path.join(TMP, 'home');
fs.mkdirSync(process.env.HOME, { recursive: true });

/** A fixture lap as the trace store holds it (irLapTrace.ts `attach`). */
function traceFileOf(l) {
  return { ...l.file, lapId: l.record.id, at: l.record.at, sim: 'iracing', trace: l.trace };
}

/** A temp lap log (`<root>/laps`) + trace store (`<root>/traces`) holding `laps`. */
function store(name, laps) {
  const { appendLap } = dist('lapLog.js');
  const { writeTrace } = dist('lapTrace.js');
  const root = path.join(TMP, name);
  const lapDir = path.join(root, 'laps');
  const traceDir = path.join(root, 'traces');
  fs.mkdirSync(lapDir, { recursive: true });
  for (const l of laps) {
    appendLap(l.record, lapDir);
    writeTrace(traceFileOf(l), traceDir);
  }
  return { root, lapDir, traceDir };
}

/** The bracketed run starting at `at`, by depth (comments and strings skipped). */
function balanced(src, at) {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') if (--depth === 0) return src.slice(at, i + 1);
  }
  throw new Error('unterminated');
}
function fnSource(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`no function ${name}`);
  const open = src.indexOf('{', src.indexOf(')', at));
  return src.slice(at, open) + balanced(src, open);
}
const frozen = (src, name) => balanced(src, src.indexOf('Object.freeze(', src.indexOf(`const ${name} =`)) + 'Object.freeze'.length);

/** main.js's channel gates, run in a sandbox (as scripts/test-stable-gates.js). */
function mainGates() {
  const MAIN = read('electron', 'main.js');
  const SIMS = require('../electron/control-panel/sims.js');
  const ctx = vm.createContext({ SIMS: SIMS.SIMS, SIM_FACTS: SIMS, app: { getVersion: () => '9.9.9' }, updateChannel: { isPrereleaseVersion: () => false }, dashOverlayAllowed: () => false });
  vm.runInContext([
    `var OVERLAY_CATALOG = ${balanced(MAIN, MAIN.indexOf('[', MAIN.indexOf('const OVERLAY_CATALOG = [')))};`,
    `var TRAINING_CATALOG = ${balanced(MAIN, MAIN.indexOf('[', MAIN.indexOf('const TRAINING_CATALOG = [')))};`,
    `var COACHING_SIMS = ${frozen(MAIN, 'COACHING_SIMS')};`,
    `var COACHING_BETA_SIMS = ${frozen(MAIN, 'COACHING_BETA_SIMS')};`,
    fnSource(MAIN, 'betaOnThisChannel'),
    fnSource(MAIN, 'simOf'),
    fnSource(MAIN, 'overlayOnThisChannel'),
    fnSource(MAIN, 'practiceOnThisChannel'),
    fnSource(MAIN, 'trainingOnThisChannel'),
  ].join('\n'), ctx, { filename: 'main.js (extract)' });
  const run = (code) => vm.runInContext(code, ctx);
  return {
    MAIN,
    ctx,
    SIMS,
    gate: (fn, sim, ch) => run(`${fn}(${JSON.stringify({ sim, updateChannel: ch })})`),
    training: (sim, ch) => run(`TRAINING_CATALOG.filter((o) => overlayOnThisChannel(${JSON.stringify({ sim, updateChannel: ch })}, o)).map((o) => o.id)`),
  };
}

async function main() {
  /* ======================================================================= */
  console.log('\n§0 Fixture — real iRacing practice laps, anonymised');
  /* ======================================================================= */
  {
    const laps = FIX.laps;
    const json = JSON.stringify(FIX);
    check('14 laps, small enough to commit', laps.length === 14 && fs.statSync(FIX_PATH).size < 400 * 1024, `${laps.length} laps, ${fs.statSync(FIX_PATH).size} bytes`);
    check('every lap is iRacing practice with a trace', laps.every((l) => l.record.sim === 'iracing' && l.record.sessionType === 'practice' && l.trace && l.trace.d.length > 500));
    check('ids renumbered (ir-coach-N)', laps.every((l, i) => l.record.id === `ir-coach-${i + 1}`));
    const allowed = new Set(['id', 'v', 'at', 'sim', 'track', 'trackConfig', 'trackLengthM', 'trackKey', 'car', 'carClass', 'lapMs', 'distanceM',
      'sessionType', 'clean', 'dirty', 'wet', 'wetness', 'condition', 's1Ms', 's2Ms', 's3Ms', 'sectorsMs']);
    check('records carry whitelisted fields only (no setup, tyres, fuel)', laps.every((l) => Object.keys(l.record).every((k) => allowed.has(k))));
    check('no user name, home path or subsession id', !json.includes(os.userInfo().username) && !/Users[\\/]+\w/.test(json) && !/"sub"|custId|CustID|UserName/i.test(json));
    const lined = laps.filter((l) => Array.isArray(l.trace.x) && l.trace.x.length === l.trace.d.length).length;
    check('most laps carry the dead-reckoned driven line; some do not (fit failed)', lined >= 12 && lined < laps.length, `${lined}/${laps.length}`);
    check('two combos: a named class and a BLANK one', laps.some((l) => l.record.carClass === 'Toyota GR86') && laps.some((l) => l.record.carClass === ''));
    check('iRacing publishes no TC: every tc sample is 0', laps.every((l) => l.trace.tc.every((v) => v === 0)));
  }

  /* ======================================================================= */
  console.log('\n§1 Gates — Practice on iRacing, beta only');
  /* ======================================================================= */
  const G = mainGates();
  check('practiceOnThisChannel: iRacing on beta', G.gate('practiceOnThisChannel', 'iracing', 'beta') === true);
  check('…LMU and RaceRoom on, stable and beta (unchanged)', ['lmu', 'r3e'].every((s) => ['stable', 'beta'].every((ch) => G.gate('practiceOnThisChannel', s, ch) === true)));
  {
    // Promote iRacing itself to stable (hypothetically): its coaching must stay beta.
    G.ctx.SIM_FACTS = { ...G.SIMS, isOffered: (sim) => G.SIMS.SIMS.includes(sim) };
    check('iRacing offered on stable: Practice still OFF there (the channel gate, not the sim gate)', G.gate('practiceOnThisChannel', 'iracing', 'stable') === false);
    G.ctx.SIM_FACTS = G.SIMS;
  }
  check('Ghost HUD and Reference Pace never offered on iRacing', !G.training('iracing', 'beta').includes('ghosthud') && !G.training('iracing', 'beta').includes('trainingrefpace'));
  const HTML = read('electron', 'control-panel', 'index.html');
  const tag = (re) => (HTML.match(re) || [])[1];
  check('Practice tab and view tagged lmu r3e iracing', tag(/data-tab="practice" data-sims="([^"]*)"/) === 'lmu r3e iracing' && tag(/data-view="practice" data-sims="([^"]*)"/) === 'lmu r3e iracing');
  check('Practice header names iRacing on iRacing', /data-sims="iracing" title="Practice reviews are built from iRacing/.test(HTML));
  {
    const RP = read('electron', 'control-panel', 'review-panel.js');
    const def = (RP.match(/const COACH_SIM = ([^;]+);/) || [])[1] || '';
    const coachFor = (sim) => new Function('activeSim', `return ${def};`)(() => sim);
    check("Review's Coach sub-tab offered on iRacing (and still LMU, RaceRoom)", coachFor('iracing') && coachFor('lmu') && coachFor('r3e'), def);
  }

  /* ======================================================================= */
  console.log('\n§2 Practice — review, coach, habits on real iRacing laps');
  /* ======================================================================= */
  const rbr = FIX.laps.filter((l) => l.record.track === 'Red Bull Ring - Grand Prix');
  const brands = FIX.laps.filter((l) => l.record.carClass === '');
  const prac = store('practice', rbr);
  const { listSessions } = dist('stintReview.js');
  const sessions = listSessions(prac.lapDir);
  const ps = sessions.find((x) => x.sessionType === 'practice');
  check('the lap log groups the GR86 laps into one iRacing practice session',
    sessions.length === 1 && ps && ps.sim === 'iracing' && ps.trackKey === rbr[0].record.trackKey && ps.laps === rbr.length,
    ps && `${sessions.length} sessions, ${ps.sim} ${ps.trackKey} ${ps.laps} laps / ${ps.cleanLaps} clean`);
  const { mapKeyForLap } = dist('lapDetail.js');
  const { cornersForLap, loadCornerCatalog } = dist('cornerCatalog.js');
  const mapKey = mapKeyForLap(rbr[0].record);
  check("the map key is the iRacing provider's (iracing-<display>-<len>)", /^iracing-red-bull-ring/.test(mapKey), mapKey);
  check('no iRacing corner catalogue ships: corners come from the reference lap', loadCornerCatalog(mapKey) === null);
  const { loadPracticeReview } = dist('practiceReviewLoad.js');
  const reviewDir = path.join(TMP, 'reviews');
  const cornerDir = path.join(TMP, 'corners-none');
  fs.mkdirSync(cornerDir, { recursive: true });
  const review = loadPracticeReview(ps.id, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir });
  const best = Math.min(...rbr.filter((l) => l.record.clean).map((l) => l.record.lapMs)) / 1000;
  check('practice review built for every lap', review && review.laps.length === rbr.length, review && review.laps.length);
  check('…on the iRacing circuit and class', review && review.track === 'Red Bull Ring - Grand Prix' && review.carClass === 'Toyota GR86' && review.trackLengthM > 4000,
    review && `${review.track} / ${review.carClass} / ${review.trackLengthM}`);
  check('…against the session best clean lap', review && review.target && Math.abs(review.target.lapSec - best) < 0.02, review && review.target && `${review.target.kind} ${review.target.lapSec} vs ${best}`);
  check('…with per-corner summaries (corners cut by the driven line)', review && review.corners.length >= 7, review && review.corners.length);
  {
    const { lossInput } = dist('coachLoad.js');
    const ref = rbr.find((l) => l.record.clean && Math.abs(l.record.lapMs / 1000 - best) < 0.001);
    const li = lossInput(ref.record.id, best, ref.trace);
    const own = cornersForLap({ mapKey, trackLengthM: ref.record.trackLengthM, ref: li.cols });
    check("a lined iRacing lap is cut into the Red Bull Ring's corners", own.source === 'reference' && own.corners.length >= 7 && own.corners.length <= 12, `${own.corners.length}`);
    // A lap without a line falls back to speed minima: fewer corners, never none.
    const noLine = { ...ref.trace };
    delete noLine.x;
    delete noLine.z;
    const li2 = lossInput('noline', best, noLine);
    const flat = cornersForLap({ mapKey, trackLengthM: ref.record.trackLengthM, ref: li2.cols });
    check('…and a lap whose line failed its fit is still cut (by speed)', flat.corners.length >= 4, `${flat.corners.length}`);
  }
  const { loadSessionCoach, loadLapCoach } = dist('coachLoad.js');
  const sc = loadSessionCoach({ sessionId: ps.id, targetLapId: null }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir });
  check('session coach report: facts, takeaways and the corners worth work', sc && sc.report.facts.length >= 5 && sc.report.takeaways.length >= 1 && sc.report.worst.length >= 1,
    sc && `${sc.report.facts.length} facts, ${sc.report.takeaways.length} takeaways, worst ${sc.report.worst.map((w) => w.id).join(',')}`);
  if (sc) console.log(`        headline: ${sc.report.headline}`);
  const slow = rbr.find((l) => l.record.clean && l.record.lapMs / 1000 > best + 1);
  const lc = slow && loadLapCoach({ sessionId: ps.id, lapId: slow.record.id, at: slow.record.at, targetLapId: null }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir });
  check('one lap coached against the best: loss split by corner', lc && lc.breakdown && lc.breakdown.corners.length === review.corners.length && lc.breakdown.totalSec + lc.breakdown.residualSec > 0.5,
    lc && lc.breakdown && `${lc.breakdown.corners.length} corners, ${(lc.breakdown.totalSec + lc.breakdown.residualSec).toFixed(2)} s`);
  {
    const { loadDrivingHabits } = dist('drivingHabitsLoad.js');
    const habits = await loadDrivingHabits({ trackKey: rbr[0].record.trackKey, carClass: 'Toyota GR86' }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir, cacheDir: path.join(TMP, 'habits') });
    check('driving habits: the iRacing combo, its clean laps, per-corner spreads', habits && habits.habitLaps >= 5 && habits.corners.length >= 7 && habits.corners.some((c) => typeof c.brakeSpreadM === 'number'),
      habits && `${habits.laps} laps, ${habits.habitLaps} habit laps, ${habits.corners.length} corners`);
    check('…TC: "not recorded", never a figure', habits && /Traction control: not recorded/.test(habits.aidsNote || '') && !habits.lap.some((l) => l.kind === 'tcSec') && !habits.facts.some((x) => x.kind === 'tcSec'), habits && habits.aidsNote);
    const abs = habits && habits.lap.find((l) => l.kind === 'absSec');
    check('…ABS, when it shows, is marked approx.', !abs || (abs.title === 'ABS (approx.)' && /approx\./.test(abs.text)), abs ? abs.title : 'no ABS card (no ABS use)');
    check('…no LMU reference pace on an iRacing session', habits && habits.trend.every((t) => t.refPct === null || t.refPct === undefined));
    const { aidsNoteFor } = dist('drivingHabits.js');
    check('LMU and RaceRoom habits carry no aids note', aidsNoteFor('lmu') === null && aidsNoteFor('r3e') === null && aidsNoteFor(undefined) === null);
  }
  {
    // The blank-class series: reviewed all the same.
    const bs = store('brands', brands);
    const s2 = listSessions(bs.lapDir).find((x) => x.sessionType === 'practice');
    const r2 = s2 && loadPracticeReview(s2.id, { reviewDir: path.join(TMP, 'reviews2'), lapDir: bs.lapDir, traceDir: bs.traceDir });
    check('a blank-class session (Brands Hatch Indy) is reviewed', r2 && r2.laps.length === brands.length && r2.corners.length >= 4, r2 && `${r2.laps.length} laps, ${r2.corners.length} corners`);
  }
  {
    const { irCarClass } = dist('iracing/iracingProvider.js');
    check('class fallback: CarClassShortName when published', irCarClass({ carClassShortName: 'GT3 Class', carScreenName: 'Ferrari 296 GT3' }) === 'GT3 Class');
    check("…else the car's own name (blank short name)", irCarClass({ carClassShortName: ' ', carScreenName: 'BMW M2 Racing (G87)' }) === 'BMW M2 Racing (G87)');
    check('…else empty', irCarClass({ carClassShortName: '', carScreenName: '' }) === '');
    const PROV = read('src', 'telemetry', 'iracing', 'iracingProvider.ts');
    check('lap records and standings both use the fallback', /carClass: irCarClass\(own\)/.test(PROV) && /irCarClass\(d\) \? \{ carClass: irCarClass\(d\) \}/.test(PROV));
  }
  {
    const { trackNameOf, createPracticeWatch } = require('../electron/practiceSession.js');
    const frame = { source: 'iracing', connected: true, session: { type: 'practice', track: 'Brands Hatch Circuit', trackConfig: 'Indy' }, standings: [] };
    check("practice watcher: iRacing's track is the lap log's name", trackNameOf(frame) === 'Brands Hatch Circuit - Indy');
    check('…and a configless circuit is its display name', trackNameOf({ ...frame, session: { ...frame.session, track: 'Winton Motor Raceway - National', trackConfig: undefined } }) === 'Winton Motor Raceway - National');
    check('…LMU unchanged', trackNameOf({ source: 'lmu', session: { track: 'Sebring International Raceway', trackConfig: 'x' } }) === 'Sebring International Raceway');
    const seen = [];
    const w = createPracticeWatch({ onLap: (l) => seen.push(l) });
    w.update({ ...frame, player: { lap: { last: -1 } } }, 1000);
    w.update({ ...frame, player: { lap: { last: 52.308 } } }, 2000);
    check('an iRacing practice lap reaches the live coach under the lap log\'s name', seen.length === 1 && seen[0].track === 'Brands Hatch Circuit - Indy', seen[0] && seen[0].track);
    const rp = { ...frame, session: { ...frame.session, replay: true } };
    const w2 = createPracticeWatch({ onLap: (l) => seen.push(l) });
    w2.update({ ...rp, player: { lap: { last: -1 } } }, 1000);
    w2.update({ ...rp, player: { lap: { last: 52.0 } } }, 2000);
    check('a watched iRacing replay is not practice (THE-35 guard)', seen.length === 1);
  }
  {
    const { _test: T } = require('../electron/coach-ipc.js');
    const base = { track: 'Red Bull Ring - Grand Prix', car: 'Toyota GR86', carClass: 'Toyota GR86', targetLabel: 'your best', lapSec: 110.5, refSec: 109.9 };
    const facts = [{ id: 'C3.loss', kind: 'cornerLoss', value: 0.2, unit: 's', text: 'C3 costs 0.2 s' }];
    const req = T.requestFromRaw({ kind: 'lap', context: base, facts }, 1, 'iracing');
    const lmu = T.requestFromRaw({ kind: 'lap', context: base, facts }, 1, 'lmu');
    check('an iRacing coach request carries sim: iracing', req.context.sim === 'iracing');
    check('…and never shares a cache key with LMU', req.inputHash !== lmu.inputHash);
    const ts = require('typescript');
    const file = path.join(ROOT, 'supabase', 'functions', 'coach', 'validate.ts');
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 }, fileName: file });
    const m = new Module(file);
    m._compile(out.outputText, file);
    check('the coach function words its prompt for iRacing (no deploy needed)', /driving coach for iRacing\./.test(m.exports.coachSystemFor('iracing')));
  }

  /* ======================================================================= */
  console.log('\n§3 Live coach — the lap at the line, the engine, the Focus card');
  /* ======================================================================= */
  {
    const G3 = mainGates();
    check('the Focus card is offered on iRacing (beta)', G3.training('iracing', 'beta').includes('trainingfocus'));
    check('trainingOnThisChannel: iRacing on beta; LMU and RaceRoom unchanged', G3.gate('trainingOnThisChannel', 'iracing', 'beta') === true &&
      ['lmu', 'r3e'].every((x) => ['stable', 'beta'].every((ch) => G3.gate('trainingOnThisChannel', x, ch) === true)));
    G3.ctx.SIM_FACTS = { ...G3.SIMS, isOffered: (sim) => G3.SIMS.SIMS.includes(sim) };
    check('…and never on stable, even with iRacing offered there', G3.gate('trainingOnThisChannel', 'iracing', 'stable') === false && G3.training('iracing', 'stable').length === 0);
    G3.ctx.SIM_FACTS = G3.SIMS;
    const HTML3 = read('electron', 'control-panel', 'index.html');
    const tag3 = (re) => (HTML3.match(re) || [])[1];
    for (const [what, re] of [
      ['live coach switch', /id="eng-live-coach-field" data-sims="([^"]*)"/],
      ['live coach cues', /id="eng-live-coach-approach-field" data-sims="([^"]*)"/],
      ['live coach corners', /id="eng-live-coach-corners-field" data-sims="([^"]*)"/],
      ['Race/Training switch', /id="mode-seg" data-sims="([^"]*)"/],
      ['Training tab', /data-tab="training" data-sims="([^"]*)"/],
      ['Training view', /data-view="training" data-sims="([^"]*)"/],
    ]) check(`${what} tagged for iRacing too`, tag3(re) === 'lmu r3e iracing', tag3(re));
    const SRV = read('src', 'server', 'index.ts');
    check('the server hands iRacing the coaching hooks', /provider instanceof R3eProvider \|\| provider instanceof IRacingProvider \? provider : null/.test(SRV) && /coaching\?\.setLapCompleteListener\(lapCompleteListener\)/.test(SRV));
  }
  {
    const { CaptureSource } = dist('iracing/captureSource.js');
    const { IRacingProvider } = dist('iracing/iracingProvider.js');
    const events = [];
    const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
    const p = new IRacingProvider({ verbose: false }, {
      source: src,
      lapSink: (r) => events.push({ kind: 'log', rec: r }),
      traceSink: (file) => events.push({ kind: 'trace', file }),
      persistReferences: false,
    });
    check('the iRacing provider exposes the three coaching hooks', ['setGhostWanted', 'setGhostReference', 'setLapCompleteListener'].every((k) => typeof p[k] === 'function'));
    p.setLapCompleteListener((lap) => events.push({ kind: 'line', lap }));
    const log = console.log;
    console.log = () => {};
    p.start();
    console.log = log;
    let lastNow = 0;
    while (!src.done()) {
      const t = src.peekTime();
      const now = Number.isFinite(t) ? t : lastNow + 100;
      lastNow = now;
      p.poll(now, 100);
    }
    p.stop();
    const logged = events.filter((e) => e.kind === 'log' && e.rec.lapMs > 0);
    const traced = new Set(events.filter((e) => e.kind === 'trace').map((e) => e.file.lapId));
    const atLine = events.filter((e) => e.kind === 'line');
    check('every traced lap is handed over AT THE LINE, once', atLine.length === traced.size && traced.size >= 3 && new Set(atLine.map((e) => e.lap.record.id)).size === atLine.length,
      `${atLine.length} at the line, ${traced.size} traced, ${logged.length} logged`);
    check('…under the id the lap log writes it with, before it writes it', atLine.every((e) => {
      const li = events.findIndex((x) => x.kind === 'log' && x.rec.id === e.lap.record.id);
      return li > events.indexOf(e);
    }));
    check('…with the iRacing record and its trace', atLine.every((e) => e.lap.record.sim === 'iracing' && e.lap.trace && e.lap.trace.d.length > 100));
    check('…never with the raw dead-reckoned frame (a line only once fitted onto the map)', atLine.every((e) => !e.lap.trace.x || e.lap.trace.x.length === e.lap.trace.d.length));
    // No listener: nothing is paired early, the log is unchanged.
    const quiet = [];
    const src2 = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
    const p2 = new IRacingProvider({ verbose: false }, { source: src2, lapSink: (r) => quiet.push(r), traceSink: () => {}, persistReferences: false });
    console.log = () => {};
    p2.start();
    console.log = log;
    lastNow = 0;
    while (!src2.done()) {
      const t = src2.peekTime();
      const now = Number.isFinite(t) ? t : lastNow + 100;
      lastNow = now;
      p2.poll(now, 100);
    }
    p2.stop();
    check('without a listener the lap log is exactly the same', quiet.length === events.filter((e) => e.kind === 'log').length &&
      quiet.every((r, i) => r.lapMs === events.filter((e) => e.kind === 'log')[i].rec.lapMs));
  }
  {
    const M = require('../electron/live-coach-measure.js');
    const C = dist('liveCoach.js');
    const live = store('live', []);
    const measurer = M.createMeasurer({ lapDir: live.lapDir, traceDir: live.traceDir });
    const { appendLap } = dist('lapLog.js');
    const { writeTrace } = dist('lapTrace.js');
    let state = C.initLiveCoach('live:iracing');
    const said = [];
    let measured = 0;
    let provisional = 0;
    for (const l of rbr) {
      const res = measurer.attempt({
        lapSec: l.record.lapMs / 1000,
        atMs: Date.parse(l.record.at),
        track: l.record.track,
        target: null,
        extra: { record: l.record, trace: l.trace },
      });
      if (res.found && res.lap.valid && res.lap.breakdown) measured++;
      if (res.found && res.lap.provisional) provisional++;
      const step = C.stepLiveCoach(state, { ...res.lap, refKind: 'sessionBest' });
      state = step.state;
      for (const c of step.calls) said.push(`${c.kind}: ${c.text}`);
      appendLap(l.record, live.lapDir);
      writeTrace(traceFileOf(l), live.traceDir);
    }
    check('every iRacing lap is measured AT THE LINE (provisional)', provisional === rbr.length, provisional);
    check('clean laps after the first are measured against the best so far', measured >= 3, measured);
    check('the engine speaks: coach lines on the radio', said.length >= 1, said.length);
    for (const x of said) console.log(`        radio → ${x}`);
    const work = state.work || (state.focus ? [state.focus] : []);
    check('…and keeps a work list of corners', work.length >= 1, work.map((w) => w.cornerId).join(','));
    const ref = rbr.find((l) => l.record.clean);
    let cue = null;
    for (let k = 0; k < ref.trace.d.length && !cue; k++) {
      cue = C.approachCueAt(state, { lapD: ref.trace.d[k], speedKph: ref.trace.speedKph[k], lapNo: 99, inPit: false, trackLengthM: ref.record.trackLengthM }, []);
    }
    check('an approach cue is due before a work-list corner on the next lap', !!cue && typeof cue.text === 'string' && cue.text.length > 0, cue && `${cue.cornerId || ''} "${cue.text}"`);
  }

  /* ======================================================================= */
  console.log('\n§4 Training — the ghost on iRacing, the combo, the cards');
  /* ======================================================================= */
  {
    const { CaptureSource } = dist('iracing/captureSource.js');
    const { IRacingProvider } = dist('iracing/iracingProvider.js');
    const { GhostSelector } = dist('ghostSelector.js');
    const { appendLap } = dist('lapLog.js');
    const { writeTrace } = dist('lapTrace.js');
    const cap1 = path.join(__dirname, 'fixtures', 'iracing-cap1');
    const log = console.log;
    async function replay(opts, onFrame, settle) {
      const src = new CaptureSource(cap1);
      const p = new IRacingProvider({ verbose: false }, { source: src, persistReferences: false, ...opts });
      console.log = () => {};
      p.start();
      console.log = log;
      let lastNow = 0;
      let i = 0;
      while (!src.done()) {
        const t = src.peekTime();
        const now = Number.isFinite(t) ? t : lastNow + 100;
        lastNow = now;
        const fr = p.poll(now, 100);
        if (onFrame) onFrame(fr, i, p);
        if (settle && ++i % 20 === 0) await settle();
      }
      p.stop();
    }
    // Pass 1: no ghost wanted. The driver's lap store is what this pass writes.
    const winton = { lapDir: path.join(TMP, 'winton', 'laps'), traceDir: path.join(TMP, 'winton', 'traces') };
    fs.mkdirSync(winton.lapDir, { recursive: true });
    const recs = [];
    const quietFrames = [];
    let quietPublished = 0;
    const quietSel = new GhostSelector({ dirs: { laps: winton.lapDir, traces: winton.traceDir }, publish: () => quietPublished++, catalog: async () => null });
    await replay({
      ghost: quietSel,
      lapSink: (r) => { recs.push(r); appendLap(r, winton.lapDir); },
      traceSink: (file) => writeTrace(file, winton.traceDir),
    }, (fr) => { if (fr.connected) quietFrames.push(fr); });
    check('nothing wants the ghost: none on any frame, nothing chosen', quietFrames.every((fr) => !fr.player.ghost) && quietPublished === 0, `${quietPublished} published`);
    check('the frame names the layout by its board key (session.trackKey)', quietFrames.length > 0 && quietFrames.every((fr) => fr.session.trackKey === recs[0].trackKey) && /^ir-\d+$/.test(recs[0].trackKey), recs[0] && recs[0].trackKey);
    const clean = recs.filter((r) => r.clean && r.lapMs > 0);
    const fastest = clean.slice().sort((a, b) => a.lapMs - b.lapMs)[0];
    check('the capture logged clean laps to chase', clean.length >= 2 && !!fastest, clean.map((r) => r.lapMs).join(' '));

    // Pass 2: the ghost wanted, as the server's setGhostWanted would.
    const published = [];
    const sel = new GhostSelector({ dirs: { laps: winton.lapDir, traces: winton.traceDir }, publish: (lap) => published.push(lap), catalog: async () => null });
    const frames = [];
    let provider = null;
    await replay({ ghost: sel, lapSink: null, traceSink: null }, (fr, i, p) => {
      if (i === 0) { provider = p; p.setGhostWanted(true); }
      if (fr.connected) frames.push(fr);
    }, () => sel.settled());
    await sel.settled();
    const chased = published.filter(Boolean).pop();
    check('the ghost chases the fastest clean local lap of the combo', chased && chased.lapId === fastest.id, chased && `${chased.lapId} ${chased.lapSec}`);
    const ghosted = frames.filter((fr) => fr.player.ghost);
    const active = ghosted.filter((fr) => fr.player.ghost.active);
    check('frames carry player.ghost once the line is crossed', active.length > 50, `${ghosted.length} with a ghost, ${active.length} active`);
    check('…never before the first line crossing (no mid-lap join)', !frames[0].player.ghost);
    const gaps = active.map((fr) => fr.player.ghost.gapSec).filter(Number.isFinite);
    check('the gap is a sane number of seconds', gaps.length > 50 && gaps.every((g) => Math.abs(g) < 30), gaps.length && `max |gap| ${Math.max(...gaps.map(Math.abs)).toFixed(2)} s`);
    const verdicts = new Map();
    for (const fr of active) {
      const v = fr.player.ghost.corner && fr.player.ghost.corner.last;
      if (v) verdicts.set(`${fr.session.type}:${v.seq}`, v);
    }
    check('Corner Analysis: the live lap scored corner by corner', verdicts.size >= 5, `${verdicts.size} corners scored`);

    // The Training reference's combo, from a real frame of the replay.
    const TR = require('../electron/trainingReference.js');
    const helpers = {
      trackKeyOf: dist('paceDelta.js').trackKeyOf,
      conditionOf: dist('lapLog.js').conditionOf,
      normalizeClass: dist('carClass.js').normalizeClass,
    };
    const drivenFrame = frames.find((fr) => fr.standings.some((r) => r.isOwn));
    const combo = drivenFrame && TR.comboFromFrame(drivenFrame, helpers);
    check('Training reference: the iRacing combo keyed as the laps and ghost are', combo && combo.sim === 'iracing' &&
      `${combo.sim}|${combo.trackKey}|${combo.carClass}|${combo.condition}` === `iracing|${fastest.trackKey}|${fastest.carClass}|${fastest.condition || 'dry'}`,
      combo && JSON.stringify(combo));
    check('…named as the lap log names the circuit', combo && combo.track === fastest.track, combo && `${combo.track} / ${fastest.track}`);
    check('no combo without the ir- key, or without our own row', drivenFrame &&
      TR.comboFromFrame({ ...drivenFrame, session: { ...drivenFrame.session, trackKey: undefined } }, helpers) === null &&
      TR.comboFromFrame({ ...drivenFrame, standings: drivenFrame.standings.map((r) => ({ ...r, isOwn: false })) }, helpers) === null);
    const blank = drivenFrame && { ...drivenFrame, standings: [{ isOwn: true, carClass: 'BMW M2 Racing (G87)' }] };
    check('blank-class series: the combo carries the car name, as the laps do', blank && TR.comboFromFrame(blank, helpers).carClass === 'BMW M2 Racing (G87)');
    check('the provider takes a board reference to chase', provider && (() => { provider.setGhostReference(null); return true; })());

    const G4 = mainGates();
    const cards = G4.training('iracing', 'beta');
    check('beta: iRacing gets Telemetry, Corner Analysis, Lap Strip, Coach, Brake Cue and Focus',
      cards.join() === 'traininginputs,trainingcorner,trainingsectors,trainingcoach,trainingbrake,trainingfocus', cards.join());
    check('…never Ghost HUD (no live position) or Reference Pace (LMU sheet)', !cards.includes('ghosthud') && !cards.includes('trainingrefpace'));
    check('LMU and RaceRoom cards unchanged', G4.training('lmu', 'stable').join() === 'ghosthud,traininginputs,trainingcorner,trainingsectors,trainingcoach,trainingbrake,trainingfocus,trainingrefpace' &&
      G4.training('r3e', 'stable').join() === 'ghosthud,traininginputs,trainingcorner,trainingsectors,trainingcoach,trainingbrake,trainingfocus',
      `${G4.training('lmu', 'stable').join()} | ${G4.training('r3e', 'stable').join()}`);
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  process.exit(1);
});
