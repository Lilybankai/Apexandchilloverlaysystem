/**
 * scripts/test-iracing-coach.js — coaching on iRacing (claude/iracing-coaching).
 * -----------------------------------------------------------------------------
 * The Practice tab, the AI coach, the live practice coach and the Training
 * overlays (all but Ghost HUD) on iRacing — beta only — with REAL iRacing laps:
 *
 *   scripts/fixtures/iracing-coach-laps.json.gz   16 practice laps as
 *       iracing/irLapTrace.ts recorded them (lap record + trace, the
 *       dead-reckoned driven line where its fit passed): 10 at the Red Bull
 *       Ring in a GR86, 6 at Brands Hatch Indy in a BMW M2 whose series
 *       publishes a BLANK class. Built by scripts/make-iracing-coach-fixture.js.
 *
 *   §0 fixture    anonymised, small, real.
 *
 * Run: npm run build && npm run test:iracing-coach
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
}

const FIX_PATH = path.join(__dirname, 'fixtures', 'iracing-coach-laps.json.gz');
const FIX = JSON.parse(zlib.gunzipSync(fs.readFileSync(FIX_PATH)).toString('utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-ir-coach-'));

async function main() {
  /* ======================================================================= */
  console.log('\n§0 Fixture — real iRacing practice laps, anonymised');
  /* ======================================================================= */
  {
    const laps = FIX.laps;
    const json = JSON.stringify(FIX);
    check('16 laps, small enough to commit', laps.length === 16 && fs.statSync(FIX_PATH).size < 400 * 1024, `${laps.length} laps, ${fs.statSync(FIX_PATH).size} bytes`);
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
