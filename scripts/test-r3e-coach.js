/**
 * scripts/test-r3e-coach.js — coaching on RaceRoom (claude/r3e-coach).
 * -----------------------------------------------------------------------------
 * The Practice tab, the AI coach, the live practice coach, the Training
 * overlays (Ghost HUD + the training widgets) and Review's Coach sub-tab, on
 * the third sim — with REAL RaceRoom laps:
 *
 *   scripts/fixtures/r3e-coach-laps.json.gz   11 laps (3 clean) as r3e/r3eLaps.ts
 *       records them, lap record + v2 trace (driven line, latG), Imola GP,
 *       Super Touring: 4 Leaderboard Challenge laps (incl. the clean 1:53.471)
 *       then 7 ranked-race laps. Built by scripts/make-r3e-coach-fixture.js.
 *   scripts/fixtures/r3e-quali.bin.gz         the 1:53.471 lap as raw `$R3E`
 *       records, replayed through the real provider.
 *
 *   §1 gates      Training widgets + Practice/Training/live coach offered on
 *                 RaceRoom (beta only, as on LMU); Reference Pace stays LMU;
 *                 iRacing gets none; LMU unchanged. Panel tags, Review Coach.
 *   §2 provider   the quali lap replayed: v2 trace with latG, the lap handed
 *                 over AT THE LINE, Ghost HUD's ghost on the frame (chasing the
 *                 fastest clean local lap of the combo, corners scored), the
 *                 heading in Ghost HUD's convention, the server wiring.
 *   §3 practice   a RaceRoom practice session → practice review, the session
 *                 coach report, one lap's coach breakdown, the corner
 *                 catalogue built from RaceRoom traces and snapped to.
 *   §4 review     Review's Coach on the Leaderboard Challenge (qualifying):
 *                 a cut lap against the clean one.
 *   §5 live coach each lap measured at the line exactly as the service does
 *                 (live-coach-measure.js), stepped through the real engine:
 *                 radio lines, a work list, an approach cue on the next lap.
 *   §6 the cloud  coach requests name the sim (not for LMU: unchanged keys);
 *                 the coach function words its prompt for RaceRoom.
 *   §7 the combo  the Training reference's combo and the practice watcher's
 *                 track name for a RaceRoom frame; LMU's unchanged.
 *
 * Run: npm run build && npm run test:r3e-coach
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const Module = require('node:module');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const FIX = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'r3e-coach-laps.json.gz'))).toString('utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-r3e-coach-'));

/** A fixture lap as the trace store writes it (r3eLaps.ts `attach`). */
function traceFileOf(rec, trace) {
  return {
    v: 2, lapId: rec.id, at: rec.at, sim: rec.sim, trackKey: rec.trackKey, track: rec.track,
    trackLengthM: rec.trackLengthM, car: rec.car, carClass: rec.carClass, lapMs: rec.lapMs,
    ...(rec.s1Ms ? { s1Ms: rec.s1Ms } : {}), ...(rec.s2Ms ? { s2Ms: rec.s2Ms } : {}), ...(rec.s3Ms ? { s3Ms: rec.s3Ms } : {}),
    trace,
  };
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
    writeTrace(traceFileOf(l.record, l.trace), traceDir);
  }
  return { root, lapDir, traceDir };
}

async function main() {
  /* ======================================================================= */
  console.log('\n§1 Gates — what RaceRoom is offered (main.js, the panel)');
  /* ======================================================================= */
  const MAIN = read('electron', 'main.js');
  const SIMS = require('../electron/control-panel/sims.js');
  const arrayAt = (src, at) => {
    // The bracketed run starting at `at`, by depth (comments and strings skipped).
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
  };
  const fnAt = (src, name) => {
    const at = src.indexOf(`function ${name}(`);
    if (at < 0) throw new Error(`no function ${name}`);
    return src.slice(at, src.indexOf('{', src.indexOf(')', at))) + arrayAt(src, src.indexOf('{', src.indexOf(')', at)));
  };
  const ctx = vm.createContext({ SIMS: SIMS.SIMS, SIM_FACTS: SIMS, app: { getVersion: () => '9.9.9' }, updateChannel: { isPrereleaseVersion: () => false } });
  vm.runInContext(
    [
      `var OVERLAY_CATALOG = ${arrayAt(MAIN, MAIN.indexOf('[', MAIN.indexOf('const OVERLAY_CATALOG = [')))};`,
      `var TRAINING_CATALOG = ${arrayAt(MAIN, MAIN.indexOf('[', MAIN.indexOf('const TRAINING_CATALOG = [')))};`,
      `var COACHING_SIMS = ${arrayAt(MAIN, MAIN.indexOf('Object.freeze(', MAIN.indexOf('const COACHING_SIMS =')) + 'Object.freeze'.length)};`,
      `var COACHING_BETA_SIMS = ${arrayAt(MAIN, MAIN.indexOf('Object.freeze(', MAIN.indexOf('const COACHING_BETA_SIMS =')) + 'Object.freeze'.length)};`,
      fnAt(MAIN, 'betaOnThisChannel'),
      fnAt(MAIN, 'simOf'),
      fnAt(MAIN, 'overlayOnThisChannel'),
      fnAt(MAIN, 'practiceOnThisChannel'),
      fnAt(MAIN, 'trainingOnThisChannel'),
    ].join('\n'),
    ctx,
    { filename: 'main.js (extract)' },
  );
  const run = (code) => vm.runInContext(code, ctx);
  const training = (sim, ch) =>
    run(`TRAINING_CATALOG.filter((o) => overlayOnThisChannel({ sim: ${JSON.stringify(sim)}, updateChannel: ${JSON.stringify(ch)} }, o)).map((o) => o.id)`);
  const COACH_WIDGETS = ['ghosthud', 'traininginputs', 'trainingcorner', 'trainingsectors', 'trainingcoach', 'trainingbrake', 'trainingfocus'];
  const r3eBeta = training('r3e', 'beta');
  check('RaceRoom (beta) is offered every coaching widget', COACH_WIDGETS.every((id) => r3eBeta.includes(id)), r3eBeta.join(','));
  check('…but not Reference Pace (Ohne Speed\'s LMU sheet)', !r3eBeta.includes('trainingrefpace'));
  check('RaceRoom on stable: every coaching widget too (training is stable since 1.3.27)', COACH_WIDGETS.every((id) => training('r3e', 'stable').includes(id)), training('r3e', 'stable').join(','));
  check('LMU on stable: all eight', training('lmu', 'stable').join(',') === [...COACH_WIDGETS, 'trainingrefpace'].join(','), training('lmu', 'stable').join(','));
  check('LMU (beta) unchanged: all eight', training('lmu', 'beta').join(',') === [...COACH_WIDGETS, 'trainingrefpace'].join(','), training('lmu', 'beta').join(','));
  // iRacing's coaching (beta) is scripts/test-iracing-coach.js's to check.
  check('iRacing never gets Ghost HUD or Reference Pace', !training('iracing', 'beta').includes('ghosthud') && !training('iracing', 'beta').includes('trainingrefpace'));
  const gate = (fn, sim, ch) => run(`${fn}({ sim: ${JSON.stringify(sim)}, updateChannel: ${JSON.stringify(ch)} })`);
  for (const fn of ['practiceOnThisChannel', 'trainingOnThisChannel']) {
    check(`${fn}: RaceRoom on, beta and stable`, gate(fn, 'r3e', 'beta') === true && gate(fn, 'r3e', 'stable') === true);
    check(`${fn}: LMU on, beta and stable`, gate(fn, 'lmu', 'beta') === true && gate(fn, 'lmu', 'stable') === true);
  }
  const HTML = read('electron', 'control-panel', 'index.html');
  const tag = (re) => (HTML.match(re) || [])[1];
  for (const [what, re] of [
    ['Practice tab', /data-tab="practice" data-sims="([^"]*)"/],
    ['Practice view', /data-view="practice" data-sims="([^"]*)"/],
    ['Training tab', /data-tab="training" data-sims="([^"]*)"/],
    ['Training view', /data-view="training" data-sims="([^"]*)"/],
    ['Race/Training switch', /id="mode-seg" data-sims="([^"]*)"/],
    ['live coach switch', /id="eng-live-coach-field" data-sims="([^"]*)"/],
    ['live coach cues', /id="eng-live-coach-approach-field" data-sims="([^"]*)"/],
    ['live coach corners', /id="eng-live-coach-corners-field" data-sims="([^"]*)"/],
  ]) {
    check(`${what} tagged lmu and r3e`, !!tag(re) && tag(re).split(' ').includes('lmu') && tag(re).split(' ').includes('r3e'), tag(re));
  }
  check('Practice header names RaceRoom on RaceRoom', /data-sims="r3e" title="Practice reviews are built from RaceRoom/.test(HTML));
  {
    const RP = read('electron', 'control-panel', 'review-panel.js');
    const def = (RP.match(/const COACH_SIM = ([^;]+);/) || [])[1] || '';
    const coachFor = (sim) => new Function('activeSim', `return ${def};`)(() => sim);
    check("Review's Coach sub-tab: LMU and RaceRoom", coachFor('lmu') && coachFor('r3e'), def);
    check('Review gates the Coach tab on COACH_SIM', /if \(!COACH_SIM\) return TABS\.filter\(\(t\) => !t\.coach/.test(RP));
  }
  check('main hands coach-ipc the active sim', MAIN.split('\n').some((l) => l.includes("require('./coach-ipc').register(") && l.includes('sim: () => getActiveSim()')));

  /* ======================================================================= */
  console.log('\n§2 Provider — the 1:53.471 replayed from raw $R3E (Ghost HUD, lap at the line)');
  /* ======================================================================= */
  const { R3eCaptureSource } = dist('r3e/captureSource.js');
  const { R3eData, parseR3eData } = dist('r3e/r3eData.js');
  const { R3eProvider, r3eHeadingDeg } = dist('r3e/r3eProvider.js');
  const { R3eLaps } = dist('r3e/r3eLaps.js');
  const { GhostSelector } = dist('ghostSelector.js');
  const { getPublishedGhost } = dist('ghostLap.js');
  const data = new R3eData();
  data.setTables(parseR3eData({
    classes: { 1710: { Id: 1710, Name: 'Super Touring', PerformanceIndex: 353 } },
    tracks: { 1849: { Id: 1849, Name: 'Imola' } },
    layouts: { 1850: { Id: 1850, Name: 'Grand Prix', Track: 1849 } },
    cars: {},
    manufacturers: {},
  }));
  // The driver's lap store: every fixture lap, as the provider would have written them.
  const ghostStore = store('ghost', FIX.laps);
  const published = [];
  const selector = new GhostSelector({
    dirs: { laps: ghostStore.lapDir, traces: ghostStore.traceDir },
    publish: (lap) => published.push(lap),
    catalog: async () => null,
  });
  const recs = [];
  const files = [];
  const atLine = [];
  const laps = new R3eLaps({ persist: false, lapSink: (r) => recs.push(r), traceSink: (f) => files.push(f), ghost: selector });
  const quali = path.join(__dirname, 'fixtures', 'r3e-quali.bin.gz');
  async function replayQuali(onFrame) {
    const src = new R3eCaptureSource(quali);
    const p = new R3eProvider({ verbose: false }, { source: src, data, laps });
    const log = console.log;
    console.log = () => {};
    p.start();
    console.log = log;
    let i = 0;
    while (!src.done()) {
      const f = p.poll(src.wallMsAt(src.index + 1), 100);
      onFrame(f, i++, p);
      if (i % 50 === 0) await selector.settled();
    }
    laps.reset();
    p.stop();
    return p;
  }
  // Pass 1: Ghost HUD on (as the server's setGhostWanted would), the listener set.
  let provider = null;
  const frames = [];
  await replayQuali((f, i, p) => {
    if (i === 0) {
      provider = p;
      p.setGhostWanted(true);
      p.setLapCompleteListener((lap) => atLine.push(lap));
    }
    frames.push(f);
  });
  check('provider exposes the three coaching hooks', provider && ['setGhostWanted', 'setGhostReference', 'setLapCompleteListener'].every((k) => typeof provider[k] === 'function'));
  check('the lap is recorded with a v2 trace', recs.length === 1 && files.length === 1 && files[0].v === 2 && files[0].lapMs === 113471, `${recs.length} recs, ${files.map((f) => `v${f.v} ${f.lapMs}`).join(',')}`);
  const tr = files[0] && files[0].trace;
  check('the trace carries the driven line', tr && tr.x && tr.z && tr.x.length === tr.d.length);
  check('…and lateral / longitudinal g (driving habits, corner phases)', tr && tr.latG.some((v) => Math.abs(v) > 0.5) && tr.lonG.some((v) => Math.abs(v) > 0.3),
    tr && `max |latG| ${Math.max(...tr.latG.map(Math.abs)).toFixed(2)}`);
  check('the lap is handed over AT THE LINE, once, with its trace', atLine.length === 1 && atLine[0].trace && atLine[0].trace.d.length === tr.d.length, atLine.length);
  check('…under the id the lap log writes it with', atLine[0] && recs[0] && atLine[0].record.id === recs[0].id && atLine[0].record.sim === 'r3e' && atLine[0].record.condition === 'dry');
  check('…well before the lap log has it (the verdict hold)', atLine[0] && recs[0] && Date.parse(recs[0].at) <= atLine[0].wallMs + 5000);
  await selector.settled();
  const chased = published.filter(Boolean).pop() || getPublishedGhost();
  check('Ghost HUD chases the fastest clean local lap of the combo', chased && chased.lapId === 'r3e-coach-4' && Math.abs(chased.lapSec - 113.47) < 0.05, chased && `${chased.lapId} ${chased.lapSec}`);
  check('…with its driven line for the road view (/ghost.json)', chased && Array.isArray(chased.x) && chased.x.length > 100);
  const ghosted = frames.filter((f) => f.player && f.player.ghost);
  const active = ghosted.filter((f) => f.player.ghost.active);
  check('frames carry player.ghost once the line is crossed', ghosted.length > 0 && active.length > 100, `${ghosted.length} with a ghost, ${active.length} active`);
  // The timed lap (no lap completed yet): the replay IS the chased lap, so the
  // gap sits at ~0 all lap. After the line the driver slows on the in-lap and
  // the ghost rightly runs away.
  const timed = active.filter((f) => f.player.lap && !(f.player.lap.last > 0));
  const gaps = timed.map((f) => f.player.ghost.gapSec).filter(Number.isFinite);
  check('the gap is the chased lap against itself: ~0 s all lap', gaps.length > 400 && gaps.every((g) => Math.abs(g) < 0.1), gaps.length && `${gaps.length} frames, max |gap| ${Math.max(...gaps.map(Math.abs)).toFixed(3)} s`);
  const verdicts = new Map();
  for (const f of timed) {
    const v = f.player.ghost.corner && f.player.ghost.corner.last;
    if (v) verdicts.set(v.seq, v);
  }
  const vs = [...verdicts.values()];
  check('Corner Analysis: the live lap scored corner by corner', vs.length >= 8 && new Set(vs.map((v) => v.index)).size === vs.length, `${vs.length} corners scored`);
  check('…each within a few hundredths of itself', vs.every((v) => v.deltaSec === null || Math.abs(v.deltaSec) < 0.05), vs.map((v) => v.deltaSec).join(','));
  check('…with the braking point compared (metres)', vs.some((v) => typeof v.brakeDeltaM === 'number') && vs.every((v) => v.brakeDeltaM === null || Math.abs(v.brakeDeltaM) < 10));
  {
    // Ghost HUD turns its camera by `motion.heading` (ghost-geom.js: 0 = nose
    // along +Z, +90 = along +X, forward = (sin h, cos h)). Check it against
    // where the car actually went, from the map's own positions.
    let agree = 0;
    let n = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1];
      const b = frames[i];
      const me = (f) => f.trackMap && f.trackMap.cars.find((c) => c.isPlayer);
      const pa = me(a);
      const pb = me(b);
      const h = b.player.motion && b.player.motion.heading;
      if (!pa || !pb || typeof h !== 'number' || !Number.isFinite(pa.x) || !Number.isFinite(pb.x)) continue;
      const dx = pb.x - pa.x;
      const dz = pb.z - pa.z;
      const ds = Math.hypot(dx, dz);
      if (ds < 2 || ds > 30) continue;
      const r = (h * Math.PI) / 180;
      agree += (Math.sin(r) * dx + Math.cos(r) * dz) / ds;
      n++;
    }
    check("motion.heading points where the car goes, in Ghost HUD's convention", n > 100 && agree / n > 0.98, n && `mean cos ${(agree / n).toFixed(4)} over ${n}`);
    check('r3eHeadingDeg: yaw 0 (nose along −Z) → 180; −π/2 (nose along +X) → 90', Math.abs(Math.abs(r3eHeadingDeg(0)) - 180) < 1e-9 && Math.abs(r3eHeadingDeg(-Math.PI / 2) - 90) < 1e-9);
  }
  {
    // Ghost not wanted: nothing chosen, nothing read, no ghost on any frame.
    const quiet = new GhostSelector({ dirs: { laps: path.join(TMP, 'none'), traces: path.join(TMP, 'none') }, publish: () => { throw new Error('published'); } });
    const l2 = new R3eLaps({ persist: false, lapSink: null, traceSink: null, ghost: quiet });
    const src = new R3eCaptureSource(quali);
    const p = new R3eProvider({ verbose: false }, { source: src, data, laps: l2 });
    const log = console.log;
    console.log = () => {};
    p.start();
    console.log = log;
    let any = false;
    while (!src.done()) if (p.poll(src.wallMsAt(src.index + 1), 100).player.ghost) any = true;
    p.stop();
    check('Ghost HUD off: no ghost on any frame, the lap store never read', !any);
  }
  {
    const SRV = read('src', 'server', 'index.ts');
    check('the server hands RaceRoom the coaching hooks (ghost, reference, lap at the line)',
      /provider instanceof R3eProvider(?: \|\| provider instanceof IRacingProvider)? \? provider : null/.test(SRV) && /coaching\?\.setLapCompleteListener\(lapCompleteListener\)/.test(SRV) && /ghostProvider = coaching;/.test(SRV));
  }

  /* ======================================================================= */
  console.log('\n§3 Practice — review, coach report, corner catalogue from RaceRoom laps');
  /* ======================================================================= */
  // RaceRoom's own practice / test-day laps are filed exactly like these;
  // the capture has none, so its laps are filed as one practice session.
  const asPractice = FIX.laps.map((l) => ({ record: { ...l.record, sessionType: 'practice' }, trace: l.trace }));
  const prac = store('practice', asPractice);
  const { listSessions } = dist('stintReview.js');
  const sessions = listSessions(prac.lapDir);
  const ps = sessions.find((s) => s.sessionType === 'practice');
  check('the lap log groups them into one RaceRoom practice session', sessions.length === 1 && ps && ps.sim === 'r3e' && ps.trackKey === 'r3e-1850' && ps.laps === 11 && ps.cleanLaps === 3,
    ps && `${sessions.length} sessions, ${ps.sim} ${ps.trackKey} ${ps.laps} laps / ${ps.cleanLaps} clean`);
  const { buildCatalog } = require('./build-corner-catalog.js');
  const { cornersForLap, loadCornerCatalog } = dist('cornerCatalog.js');
  const { mapKeyForLap } = dist('lapDetail.js');
  const mapKey = mapKeyForLap(FIX.laps[3].record);
  check("the corner catalogue's key is the RaceRoom map key", mapKey === 'r3e-1850-4900', mapKey);
  check('no RaceRoom catalogue ships yet: corners come from the reference lap', loadCornerCatalog(mapKey) === null);
  const built = buildCatalog(
    FIX.laps.map((l) => ({ source: 'local', lapId: l.record.id, mapKey, trackLengthM: l.record.trackLengthM, lapMs: l.record.lapMs, carClass: l.record.carClass, trace: l.trace })),
    { mapKey, at: '2026-12-08' },
  );
  const cat = built.catalog;
  check('build-corner-catalog votes RaceRoom laps into a catalogue (cut by the driven line)', cat.builtFrom === 11 && cat.built.cutBy.line === 11 && cat.corners.length >= 9 && cat.corners.length <= 14,
    `${cat.corners.length} corners from ${cat.builtFrom} laps, per-lap ${built.perLapCounts.join(',')}`);
  {
    // Imola is Imola: the same circuit's LMU catalogue (votes from LMU laps) —
    // where the two sims put the start line differs a little, so compare the
    // corner count and spacing, not the fractions.
    const lmu = JSON.parse(read('data', 'corners', 'autodromo-enzo-e-dino-ferrari-4900.json'));
    check('…with about as many corners as the LMU Imola catalogue', Math.abs(cat.corners.length - lmu.corners.length) <= 2, `${cat.corners.length} vs LMU ${lmu.corners.length}`);
  }
  const cornerDir = path.join(TMP, 'corners');
  fs.mkdirSync(cornerDir, { recursive: true });
  fs.writeFileSync(path.join(cornerDir, `${mapKey}.json`), JSON.stringify(cat));
  {
    const { lossInput } = dist('coachLoad.js');
    const ref = lossInput('r3e-coach-4', 113.471, FIX.laps[3].trace);
    const own = cornersForLap({ mapKey, trackLengthM: 4897, ref: ref.cols });
    const snapped = cornersForLap({ mapKey, trackLengthM: 4897, ref: ref.cols, dir: cornerDir });
    check('a RaceRoom reference lap is cut into its own corners without a catalogue', own.source === 'reference' && own.corners.length >= 8, `${own.corners.length}`);
    check('…and snaps onto a RaceRoom catalogue when one exists', snapped.source === 'catalog' && snapped.corners.length === cat.corners.length, `${snapped.source} ${snapped.corners.length}`);
  }
  const { loadPracticeReview } = dist('practiceReviewLoad.js');
  const reviewDir = path.join(TMP, 'reviews');
  const review = loadPracticeReview(ps.id, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir });
  check('practice review built', review && review.laps.length === 11, review && review.laps.length);
  check('…on the RaceRoom circuit and class', review && review.track === 'Autódromo Internazionale Enzo e Dino Ferrari - Grand Prix' && review.carClass === 'Super Touring' && review.trackLengthM > 4800,
    review && `${review.track} / ${review.carClass} / ${review.trackLengthM}`);
  check('…against the session best (the clean 1:53.471)', review && review.target && Math.abs(review.target.lapSec - 113.471) < 0.02 && Math.abs(review.bestLapSec - 113.471) < 0.002,
    review && review.target && `${review.target.kind} ${review.target.lapSec}`);
  check('…with per-corner summaries', review && review.corners.length >= 8, review && review.corners.length);
  const { loadSessionCoach, loadLapCoach, loadReviewCoach } = dist('coachLoad.js');
  const sc = loadSessionCoach({ sessionId: ps.id, targetLapId: null }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir });
  check('session coach report: facts, takeaways and the corners worth work', sc && sc.report.facts.length >= 5 && sc.report.takeaways.length >= 1 && sc.report.worst.length >= 1,
    sc && `${sc.report.facts.length} facts, ${sc.report.takeaways.length} takeaways, worst ${sc.report.worst.map((w) => w.id).join(',')}`);
  check('…numbered as the practice grid numbers them', sc && sc.report.worst.every((w) => review.corners.some((c) => c.id === w.id)));
  if (sc) console.log(`        headline: ${sc.report.headline}`);
  const lap9 = asPractice.find((l) => l.record.id === 'r3e-coach-9').record;
  const lc = loadLapCoach({ sessionId: ps.id, lapId: lap9.id, at: lap9.at, targetLapId: null }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir });
  check('one lap coached: 1:55.153 against 1:53.471, loss split by corner and phase',
    lc && lc.breakdown && lc.breakdown.corners.length === review.corners.length && Math.abs(lc.breakdown.totalSec + lc.breakdown.residualSec - 1.68) < 0.4,
    lc && lc.breakdown && `${lc.breakdown.corners.length} corners, ${(lc.breakdown.totalSec + lc.breakdown.residualSec).toFixed(2)} s`);
  check('…with "Show me" steps', lc && Array.isArray(lc.show) && lc.show.length >= 1, lc && lc.show.length);
  {
    const { loadDrivingHabits } = dist('drivingHabitsLoad.js');
    const habits = await loadDrivingHabits({ trackKey: 'r3e-1850', carClass: 'Super Touring' }, { reviewDir, lapDir: prac.lapDir, traceDir: prac.traceDir, cornerDir, cacheDir: path.join(TMP, 'habits') });
    check('driving habits: the RaceRoom combo, its clean laps, per-corner spreads', habits && habits.trackKey === 'r3e-1850' && habits.carClass === 'Super Touring' && habits.habitLaps === 3 && habits.corners.length >= 8 && habits.corners.some((c) => typeof c.brakeSpreadM === 'number'),
      habits && `${habits.laps} laps, ${habits.habitLaps} habit laps, ${habits.corners.length} corners (${habits.cornerSource})`);
    check('…and facts for the AI coach', habits && habits.facts.length >= 5, habits && habits.facts.length);
  }

  /* ======================================================================= */
  console.log("\n§4 Review — the Coach sub-tab on the Leaderboard Challenge (qualifying)");
  /* ======================================================================= */
  const lbc = store('lbc', FIX.laps.filter((l) => l.record.sessionType === 'qualifying'));
  const cut = FIX.laps[0].record;
  const clean = FIX.laps[3].record;
  const rc = loadReviewCoach({ id: cut.id, at: cut.at, vs: { id: clean.id, at: clean.at } }, { lapDir: lbc.lapDir, traceDir: lbc.traceDir, cornerDir });
  check('a cut 1:55.697 coached against the clean 1:53.471', rc && rc.breakdown && rc.breakdown.corners.length >= 8 && rc.report.facts.length > 0,
    rc && rc.breakdown && `${rc.breakdown.corners.length} corners, ${rc.report.facts.length} facts, ${(rc.breakdown.totalSec + rc.breakdown.residualSec).toFixed(2)} s`);
  {
    const RC = require('../electron/control-panel/review-coach.js');
    check('the Coach tab is offered for the qualifying session (beta)', RC.allowed({ followingBeta: true, hasApi: true, sessionType: 'qualifying' }));
  }

  /* ======================================================================= */
  console.log('\n§5 Live coach — each lap measured at the line, the real engine, an approach cue');
  /* ======================================================================= */
  {
    const M = require('../electron/live-coach-measure.js');
    const C = dist('liveCoach.js');
    const live = store('live', []);
    const measurer = M.createMeasurer({ lapDir: live.lapDir, traceDir: live.traceDir });
    const { appendLap } = dist('lapLog.js');
    const { writeTrace } = dist('lapTrace.js');
    let state = C.initLiveCoach('live:r3e');
    const said = [];
    let measured = 0;
    let provisional = 0;
    let lastFocusWork = null;
    for (const l of asPractice) {
      // The lap at the line, as R3eLaps hands it over (before the log has it).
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
      if (state.work && state.work.length) lastFocusWork = state.work;
      // …and 40 s later the log has it.
      appendLap(l.record, live.lapDir);
      writeTrace(traceFileOf(l.record, l.trace), live.traceDir);
    }
    check('every lap is found AT THE LINE (provisional: not in the log yet)', provisional === asPractice.length, provisional);
    check('both clean laps after the first are measured against the best so far', measured === 2, measured);
    check('the engine speaks: at least one coach line on the radio', said.length >= 1, said.length);
    for (const s of said) console.log(`        radio → ${s}`);
    const work = state.work || (state.focus ? [state.focus] : []);
    check('…and keeps a work list of corners', work.length >= 1, work.map((w) => w.cornerId).join(','));
    // The next lap: drive the clean lap's own trace and ask for a cue.
    const tr4 = FIX.laps[3].trace;
    let cue = null;
    const cued = [];
    for (let k = 0; k < tr4.d.length && !cue; k++) {
      const c = C.approachCueAt(state, { lapD: tr4.d[k], speedKph: tr4.speedKph[k], lapNo: 99, inPit: false, trackLengthM: 4897 }, cued);
      if (c) cue = c;
    }
    check('an approach cue is due before a work-list corner on the next lap', !!cue && typeof cue.text === 'string' && cue.text.length > 0, cue && `${cue.cornerId || ''} "${cue.text}"`);
    if (lastFocusWork === null && !state.focus) console.log('        (no work list)');
  }

  /* ======================================================================= */
  console.log('\n§6 The cloud — the coach request names RaceRoom; the prompt says RaceRoom');
  /* ======================================================================= */
  {
    const { _test: T } = require('../electron/coach-ipc.js');
    const base = { track: 'Imola - Grand Prix', car: 'Volvo', carClass: 'Super Touring', targetLabel: 'your best', lapSec: 115.1, refSec: 113.4 };
    const facts = [{ id: 'C3.loss', kind: 'cornerLoss', value: 0.2, unit: 's', text: 'C3 costs 0.2 s' }];
    const r3eReq = T.requestFromRaw({ kind: 'lap', context: base, facts }, 1, 'r3e');
    const lmuReq = T.requestFromRaw({ kind: 'lap', context: base, facts }, 1, 'lmu');
    const oldReq = T.requestFromRaw({ kind: 'lap', context: base, facts }, 1);
    check('a RaceRoom request carries sim: r3e (from the active sim)', r3eReq.context.sim === 'r3e');
    check('…or from the caller\'s own context', T.requestFromRaw({ kind: 'lap', context: { ...base, sim: 'r3e' }, facts }, 1, 'lmu').context.sim === 'r3e');
    check('an LMU request carries no sim and hashes exactly as before', !('sim' in lmuReq.context) && lmuReq.inputHash === oldReq.inputHash && JSON.stringify(lmuReq.context) === JSON.stringify(oldReq.context));
    check('RaceRoom and LMU answers never share a cache key', r3eReq.inputHash !== lmuReq.inputHash);
    check('an unknown sim is no sim', !('sim' in T.wireContext({ ...base, sim: 'f1' }, 'nope')));

    const ts = require('typescript');
    const file = path.join(ROOT, 'supabase', 'functions', 'coach', 'validate.ts');
    const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2021 }, fileName: file });
    const m = new Module(file);
    m._compile(out.outputText, file);
    const V = m.exports;
    check('coach function: RaceRoom gets a RaceRoom prompt', /driving coach for RaceRoom\./.test(V.coachSystemFor('r3e')) && !/Le Mans Ultimate/.test(V.coachSystemFor('r3e')));
    check('…with every rule kept', V.coachSystemFor('r3e').replace('RaceRoom', 'Le Mans Ultimate') === V.COACH_SYSTEM);
    check('…and LMU / no sim get the prompt byte-for-byte (PROMPT_V unchanged)', V.coachSystemFor('lmu') === V.COACH_SYSTEM && V.coachSystemFor(undefined) === V.COACH_SYSTEM);
    check('the function words its system prompt by context.sim', /content: coachSystemFor\(context\.sim\)/.test(read('supabase', 'functions', 'coach', 'index.ts')));
  }

  /* ======================================================================= */
  console.log('\n§7 The combo — Training reference and practice watcher on a RaceRoom frame');
  /* ======================================================================= */
  {
    const TR = require('../electron/trainingReference.js');
    const { trackNameOf } = require('../electron/practiceSession.js');
    const helpers = {
      trackKeyOf: dist('paceDelta.js').trackKeyOf,
      conditionOf: dist('lapLog.js').conditionOf,
      normalizeClass: dist('carClass.js').normalizeClass,
    };
    const r3eFrame = {
      source: 'r3e',
      connected: true,
      session: { type: 'practice', track: 'Autódromo Internazionale Enzo e Dino Ferrari', trackConfig: 'Grand Prix', trackLengthM: 4897.4 },
      standings: [{ isOwn: true, isPlayer: true, carClass: 'Super Touring ' }],
      weather: { trackWetness: 0.9 },
      r3e: { layoutId: 1850 },
    };
    const combo = TR.comboFromFrame(r3eFrame, helpers);
    check('RaceRoom combo keyed as its laps and ghost are (r3e | r3e-1850 | class | dry)',
      combo && combo.sim === 'r3e' && combo.trackKey === 'r3e-1850' && combo.carClass === 'Super Touring' && combo.condition === 'dry',
      combo && JSON.stringify(combo));
    check('…named as the lap log names the circuit', combo && combo.track === 'Autódromo Internazionale Enzo e Dino Ferrari - Grand Prix');
    check('…and keyed exactly as R3eLaps keys the ghost', combo && `${combo.sim}|${combo.trackKey}|${combo.carClass}|${combo.condition}` === `r3e|${FIX.laps[3].record.trackKey}|${FIX.laps[3].record.carClass}|dry`);
    check('no combo without a layout id', TR.comboFromFrame({ ...r3eFrame, r3e: {} }, helpers) === null);
    check('the demo (connected false) is no combo', TR.comboFromFrame({ ...r3eFrame, connected: false }, helpers) === null);
    check('an iRacing frame without its ir- layout key is no combo', TR.comboFromFrame({ ...r3eFrame, source: 'iracing' }, helpers) === null);
    const lmuFrame = {
      source: 'lmu', connected: true,
      session: { type: 'practice', track: 'Autodromo Enzo e Dino Ferrari', trackLengthM: 4909 },
      standings: [{ isOwn: true, carClass: 'GT3' }],
      weather: { trackWetness: 0 },
    };
    const lc2 = TR.comboFromFrame(lmuFrame, helpers);
    check('LMU combo unchanged', lc2 && lc2.sim === 'lmu' && lc2.trackKey === helpers.trackKeyOf('Autodromo Enzo e Dino Ferrari', 4909) && lc2.carClass === 'GT3' && lc2.condition === 'dry', lc2 && JSON.stringify(lc2));
    check("practice watcher: RaceRoom's track is the lap log's name", trackNameOf(r3eFrame) === 'Autódromo Internazionale Enzo e Dino Ferrari - Grand Prix');
    check('practice watcher: LMU track unchanged', trackNameOf(lmuFrame) === 'Autodromo Enzo e Dino Ferrari');
    const { createPracticeWatch } = require('../electron/practiceSession.js');
    const lapsSeen = [];
    const w = createPracticeWatch({ onLap: (l) => lapsSeen.push(l) });
    w.update({ ...r3eFrame, player: { lap: { last: -1 } } }, 1000);
    w.update({ ...r3eFrame, player: { lap: { last: 113.471 } } }, 2000);
    check('a RaceRoom practice lap reaches the live coach under the lap log\'s track name', lapsSeen.length === 1 && lapsSeen[0].track === 'Autódromo Internazionale Enzo e Dino Ferrari - Grand Prix' && lapsSeen[0].sessionType === 'practice',
      lapsSeen[0] && lapsSeen[0].track);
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
