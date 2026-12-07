/**
 * scripts/test-iracing-sectors.js — an iRacing lap's N sectors, all the way to
 * the Review tab.
 * -----------------------------------------------------------------------------
 * iRacing cuts each circuit into its own number of sectors (SplitTimeInfo):
 * Winton has four, some circuits ten. The recorder (irLapTrace.ts) writes
 * those as `sectorsMs` and leaves `s1Ms..s3Ms` absent — four sectors under
 * three names would be a lie. Until 2026-12 nothing downstream read
 * `sectorsMs`, so every such lap showed "—" for S1-S3 in Review and drew no
 * sector lines on its charts. The failures here are all silent:
 *   - the list lost between the lap log / trace file and the lap view;
 *   - lost on the round trip through the league (`lap_traces` only has
 *     s1_ms..s3_ms columns, so the list rides inside the trace payload);
 *   - the uploaded list leaking into the channels a board lap is drawn from;
 *   - best-sector purple taken across laps of different sector counts;
 *   - a three-sector (LMU) lap rendering any differently from before.
 *
 * Part 1 replays the committed anonymised capture (scripts/fixtures/
 * iracing-cap1, Winton, four sectors) through the real provider, writes what
 * it logs into a private home, and reads it back the way Review does.
 *
 * Run: npm run build && node scripts/test-iracing-sectors.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-irsectors-test-'));
process.env.USERPROFILE = home;
process.env.HOME = home;

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));
const { CaptureSource } = dist('iracing/captureSource.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const { appendLap } = dist('lapLog.js');
const { writeTrace } = dist('lapTrace.js');
const LD = dist('lapDetail.js');
const SR = dist('stintReview.js');
const upload = require(path.join(ROOT, 'electron', 'lapUpload.js'));
const CHARTS = require(path.join(ROOT, 'electron', 'control-panel', 'review-charts.js'));

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

const lapsDir = path.join(home, 'laps');
const traceDir = path.join(home, 'traces');

/* ------------------------------------------------------------------------- */
console.log('\n1) Winton (four sectors), from the capture to the lap view');

const records = [];
const files = [];
{
  const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
  const p = new IRacingProvider(
    { verbose: false },
    { source: src, lapSink: (r) => records.push(r), traceSink: (f) => files.push(f), persistReferences: false },
  );
  p.start();
  let lastNow = 0;
  while (!src.done()) {
    const t = src.peekTime();
    const now = Number.isFinite(t) ? t : lastNow + 100;
    lastNow = now;
    p.poll(now, 100);
  }
  p.stop();
}
for (const r of records) appendLap(r, lapsDir);
for (const f of files) writeTrace(f, traceDir);

const four = records.filter((r) => Array.isArray(r.sectorsMs) && r.sectorsMs.length === 4);
check('the capture logs laps with four sectors', four.length >= 3, four.map((r) => r.sectorsMs.join('/')).join(' '));
const lap = four.find((r) => files.some((f) => f.lapId === r.id));
check('one of them has a trace to study', !!lap);

const res = LD.loadLapDetail(lap.id, lap.at, '', { laps: lapsDir, traces: traceDir });
const det = res.detail;
check('the lap view loads', !!det, res.reason);
check('it carries the four sector times', det && JSON.stringify(det.sectorsMs) === JSON.stringify(lap.sectorsMs),
  det && (det.sectorsMs || []).join('/'));
const lines = det ? det.sectors.lines : null;
check('three sector lines are placed for four sectors', Array.isArray(lines) && lines.length === 3 && lines.every((d) => typeof d === 'number'),
  JSON.stringify(lines));
check('in order, strictly inside the lap', lines && lines.every((d, i) => d > 0 && d < 1 && (i === 0 || d > lines[i - 1])));
check('s1/s2 stay null — they name the lines of a THREE-sector lap', det && det.sectors.s1 === null && det.sectors.s2 === null);
// The lines are the same road on every lap: a correct derivation agrees to
// well under a percent lap to lap (lapDetail's module note shows Spa at 0.1%).
const allLines = four.filter((r) => files.some((f) => f.lapId === r.id))
  .map((r) => LD.loadLapDetail(r.id, r.at, '', { laps: lapsDir, traces: traceDir }).detail.sectors.lines);
check('the lines fall on the same road every lap (<1.5% apart)', allLines.length >= 2 && [0, 1, 2].every((k) => {
  const v = allLines.map((l) => l[k]);
  return Math.max(...v) - Math.min(...v) < 0.015;
}), allLines.map((l) => l.map((d) => (d * 100).toFixed(1)).join('/')).join('  '));

/* ------------------------------------------------------------------------- */
console.log('\n2) The stint reviewer: sector columns, bests, optimal');

const sessions = SR.groupSessions(records.filter((r) => r.sim === 'iracing'), traceDir)
  .map((s) => ({ ...s, laps: s.stints.flatMap((t) => t.laps) }));
const withFour = sessions.filter((s) => s.laps.some((l) => Array.isArray(l.sectorsMs)));
check('the sessions with split laps carry them per lap', withFour.length >= 1 &&
  withFour.every((s) => s.laps.filter((l) => l.sectorsMs).every((l) => l.sectorsMs.length === 4 && l.s1Ms === undefined)));
for (const s of withFour) {
  const st = s.stats;
  const clean = s.laps.filter((l) => l.clean && l.timed && l.sectorsMs);
  check(`${s.type || 'session'}: bestSectorsN has four entries`, Array.isArray(st.bestSectorsN) && st.bestSectorsN.length === 4,
    JSON.stringify(st.bestSectorsN));
  const want = [0, 1, 2, 3].map((k) => (clean.length ? Math.min(...clean.map((l) => l.sectorsMs[k])) : null));
  check('…each the fastest clean lap\'s time in that sector', JSON.stringify(want) === JSON.stringify(st.bestSectorsN));
  if (clean.length) {
    check('…and the optimal lap is their sum, never slower than the best lap',
      st.optimalMs === Math.min(want.reduce((a, b) => a + b, 0), st.bestMs), `${st.optimalMs} vs best ${st.bestMs}`);
  }
}

{
  // Synthetic: one session at a ten-split circuit, one lap from a stray layout.
  const T = Date.parse('2026-12-01T12:00:00Z');
  const mk = (i, sectorsMs, over = {}) => ({
    v: 6, id: `x${i}`, at: new Date(T + i * 90_000).toISOString(), sim: 'iracing', track: 'Somewhere',
    trackKey: 'ir-1', trackLengthM: 5000, car: 'Car', carClass: 'GT3',
    lapMs: sectorsMs.reduce((a, b) => a + b, 0), distanceM: 5000, sessionType: 'practice', clean: true,
    sectorsMs, ...over,
  });
  const ten = (base, faster) => Array.from({ length: 10 }, (_, k) => base + (k === faster ? -100 : 0));
  const recs = [
    mk(1, ten(9000, 2)),
    mk(2, ten(9000, 7)),
    mk(3, ten(8000, -1), { clean: false, dirty: ['track-limits'] }),
    mk(4, [30000, 30000, 30000, 30000]), // a lap of a different count
  ];
  const lapsOf = (rs) => SR.groupSessions(rs, '')[0].stints.flatMap((t) => t.laps);
  const st = SR.statsOf(lapsOf(recs));
  check('ten splits: the count most laps carry wins', st.bestSectorsN && st.bestSectorsN.length === 10);
  check('…bests taken per sector across laps, dirty laps excluded',
    st.bestSectorsN[2] === 8900 && st.bestSectorsN[7] === 8900 && st.bestSectorsN[0] === 9000, JSON.stringify(st.bestSectorsN));
  check('…optimal is their sum', st.optimalMs === 90000 - 200, String(st.optimalMs));

  const lmu = SR.statsOf(lapsOf([mk(5, [1, 1, 1], { sim: 'lmu', sectorsMs: undefined, s1Ms: 30000, s2Ms: 30000, s3Ms: 30000, lapMs: 90000 })]));
  check('a three-sector lap has no bestSectorsN at all', !('bestSectorsN' in lmu) && lmu.bestSectors.join() === '30000,30000,30000');
}

/* ------------------------------------------------------------------------- */
console.log('\n3) Through the league and back (lap_traces has s1_ms..s3_ms only)');

const file = files.find((f) => f.lapId === lap.id);
const payload = upload.tracePayload(file);
check('the uploaded trace carries the sector list inside p_data', JSON.stringify(payload.sectorsMs) === JSON.stringify(lap.sectorsMs));
check('…without touching the file\'s own trace', !('sectorsMs' in file.trace));
check('…and it costs a few bytes, not a size class', JSON.stringify(payload).length - JSON.stringify(file.trace).length < 80);
const lmuFile = { ...file, sectorsMs: undefined, s1Ms: 1, s2Ms: 2, s3Ms: 3 };
check('a three-sector lap uploads its trace exactly as before (same object)', upload.tracePayload(lmuFile) === file.trace);

// What get_lap_trace answers: the row's columns plus `data` as stored (jsonb
// round trip = JSON round trip). s1Ms..s3Ms are null: the RPC nulls a partial
// or absent set (0047).
const answer = JSON.parse(JSON.stringify({
  found: true, driverId: 'd-1', car: file.car, carClass: file.carClass, lapMs: file.lapMs,
  s1Ms: null, s2Ms: null, s3Ms: null, setAt: file.at, data: payload,
}));
const board = LD.detailFromCloudTrace(answer, { track: det.track, mapKey: det.mapKey });
check('the board lap comes back with its four sectors', board && JSON.stringify(board.sectorsMs) === JSON.stringify(lap.sectorsMs));
check('…and the same three lines as the local copy', board && JSON.stringify(board.sectors.lines) === JSON.stringify(lines));
check('…with the list NOT left among its channels', board && !('sectorsMs' in board.channels));
const old = LD.detailFromCloudTrace({ ...answer, data: file.trace }, { track: det.track, mapKey: det.mapKey });
check('a trace uploaded by an older build still loads, without lines', old && !old.sectors.lines && old.sectors.s1 === null);

/* ------------------------------------------------------------------------- */
console.log('\n4) The charts: sector lines for any count, three unchanged');

check('three sectors: S1-S3 at 0, s1, s2', JSON.stringify(CHARTS.sectorMarksOf({ s1: 0.3, s2: 0.7 })) ===
  JSON.stringify([{ d: 0, name: 'S1' }, { d: 0.3, name: 'S2' }, { d: 0.7, name: 'S3' }]));
check('N sectors: S1..SN at 0 and each line', CHARTS.sectorMarksOf(det.sectors).map((m) => m.name).join() === 'S1,S2,S3,S4');
check('a line that could not be placed is skipped, not guessed',
  CHARTS.sectorMarksOf({ s1: null, s2: null, lines: [0.2, null] })[2].d === null);

function fakeCanvas(w = 800, h = 400) {
  const calls = [];
  const ctx = {
    setTransform() {}, clearRect() {}, fillRect() {}, closePath() {}, save() {}, restore() {}, clip() {},
    rect() {}, drawImage() {}, translate() {}, beginPath() {}, arc() {}, fill() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    moveTo(x) { calls.push(['moveTo', x]); }, lineTo() {}, stroke() {},
    fillText(t, x) { calls.push(['fillText', t, x]); }, setLineDash() {},
    strokeStyle: '', fillStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
  };
  return { calls, canvas: { width: 0, height: 0, getBoundingClientRect: () => ({ width: w, height: h }), getContext: () => ctx } };
}
{
  const { canvas, calls } = fakeCanvas();
  CHARTS.drawChannels(canvas, det.channels, CHARTS.channelBands({}), { sectors: det.sectors, lengthM: lap.trackLengthM });
  const names = calls.filter(([op]) => op === 'fillText').map(([, t]) => String(t));
  check('the Winton lap\'s charts name all four sectors', ['S1', 'S2', 'S3', 'S4'].every((n) => names.includes(n)), names.filter((n) => /^S\d/.test(n)).join(' '));
  const ten = fakeCanvas();
  CHARTS.drawChannels(ten.canvas, det.channels, CHARTS.channelBands({}), {
    sectors: { s1: null, s2: null, lines: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9] },
  });
  const tn = ten.calls.filter(([op]) => op === 'fillText').map(([, t]) => String(t)).filter((n) => /^S\d+$/.test(n));
  check('ten sectors: S1..S10, once each', tn.length === 10 && tn[9] === 'S10', tn.join(' '));
  const three = fakeCanvas();
  CHARTS.drawChannels(three.canvas, det.channels, CHARTS.channelBands({}), { sectors: { s1: 0.3, s2: 0.7 } });
  const t3 = three.calls.filter(([op]) => op === 'fillText').map(([, t]) => String(t)).filter((n) => /^S\d+$/.test(n));
  check('three sectors still S1 S2 S3', t3.join(' ') === 'S1 S2 S3', t3.join(' '));
}

/* ------------------------------------------------------------------------- */
console.log('\n5) The panel\'s sector helpers (lifted out of review-panel.js)');
{
  // Line endings normalised: a Windows checkout has CRLF in the working copy.
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'review-panel.js'), 'utf8').replace(/\r\n/g, '\n');
  const fn = (name) => {
    const m = src.match(new RegExp(`\\n  function ${name}\\([\\s\\S]*?\\n  }\\n`));
    if (!m) throw new Error(`no ${name} in review-panel.js`);
    return m[0];
  };
  // eslint-disable-next-line no-new-func
  const H = new Function(`
    const known = (v) => typeof v === 'number' && Number.isFinite(v);
    ${fn('sectorCountOf')}${fn('sectorsOf')}${fn('bestSectorsOf')}${fn('sectorAt')}
    return { sectorCountOf, sectorsOf, bestSectorsOf, sectorAt };`)();
  const s4 = withFour[0].stats;
  check('Winton session: four columns', H.sectorCountOf(s4) === 4);
  check('an LMU session: three columns', H.sectorCountOf({ bestSectors: [1, 2, 3] }) === 3);
  check('a split lap reads its own list', H.sectorsOf(lap, 4).join() === lap.sectorsMs.join());
  check('the start lap (no splits) shows four dashes, not three', H.sectorsOf({ lapMs: 1 }, 4).length === 4 &&
    H.sectorsOf({ lapMs: 1 }, 4).every((v) => v === undefined));
  check('a three-sector lap reads s1..s3 exactly as before', H.sectorsOf({ s1Ms: 1, s2Ms: 2, s3Ms: 3, sectorsMs: [9, 9] }, 3).join() === '1,2,3');
  check('bests for ranking follow the count', H.bestSectorsOf(s4, 4) === s4.bestSectorsN &&
    H.bestSectorsOf({ bestSectors: [1, 2, 3] }, 3).join() === '1,2,3' && H.bestSectorsOf({ bestSectors: [1, 2, 3] }, 4).length === 0);
  const L = { s1: null, s2: null, lines: [0.25, 0.5, 0.75] };
  check('the cursor pill names N sectors', [0.1, 0.3, 0.6, 0.9].map((d) => H.sectorAt(d, L)).join() === 'S1,S2,S3,S4');
  check('…and three as before', [0.1, 0.5, 0.9].map((d) => H.sectorAt(d, { s1: 0.3, s2: 0.7 })).join() === 'S1,S2,S3');
}

try {
  fs.rmSync(home, { recursive: true, force: true });
} catch {
  /* a temp dir the OS will clean */
}
console.log(`\niracing sectors: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
