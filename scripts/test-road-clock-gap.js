/**
 * The relative's gap to a car the sim is not timing (src/telemetry/roadClockGap.ts).
 *
 * A synthetic 5 km, 100 s lap with a long straight and a hairpin: the same
 * road distance must read as the time the focus car takes to drive it there,
 * not the lap-average conversion the relative used to fall back to.
 *
 *   npm run build && node scripts/test-road-clock-gap.js
 */
'use strict';
const path = require('path');
const fs = require('fs');
const dist = (f) => require(path.join(__dirname, '..', 'dist', 'telemetry', f));
const { roadClockGap, FocusLapClock } = dist('roadClockGap.js');

let passed = 0;
let failed = 0;
function ok(name, cond, detail) {
  if (cond) passed++;
  else {
    failed++;
    console.log(`  FAIL ${name}${detail !== undefined ? ` [${detail}]` : ''}`);
  }
}
const near = (a, b, tol) => typeof a === 'number' && Math.abs(a - b) <= tol;

const TRACK = 5000;
// Straight 0–3000 m at 75 m/s (40 s), hairpin 3000–3600 m at 20 m/s (30 s),
// the rest at 46.67 m/s (30 s): a 100 s lap, 50 m/s on average.
const SECTIONS = [
  { to: 3000, v: 75 },
  { to: 3600, v: 20 },
  { to: 5000, v: 1400 / 30 },
];
const speedAt = (d) => SECTIONS.find((s) => d < s.to).v;

/** Drive `laps` laps at 30 Hz, feeding the clock. */
function drive(fc, key, laps, opts = {}) {
  const dt = 1 / 30;
  let d = 0;
  let t = 0;
  for (let lap = 0; lap < laps; ) {
    fc.observe(key, d, TRACK, t, opts.dirty === true);
    d += speedAt(d) * dt;
    t += dt;
    if (d >= TRACK) {
      d -= TRACK;
      t = d / speedAt(d);
      lap++;
    }
  }
  fc.observe(key, d, TRACK, t, opts.dirty === true);
}

console.log('road clock gap');

{
  const fc = new FocusLapClock();
  ok('no gap before a lap is learned', roadClockGap(fc.clock, 900, 1000, TRACK) === null);
  drive(fc, 's|1|5000', 2);
  ok('a clean lap is learned', fc.clock.ready());
  ok('the learned lap is 100 s', near(fc.clock.lapSec(), 100, 0.2), fc.clock.lapSec());

  // 150 m behind on the straight: 2 s of driving, where the average says 3 s.
  const straight = roadClockGap(fc.clock, 1850, 2000, TRACK);
  ok('behind on the straight reads the straight time', near(straight, -2, 0.1), straight);
  // 150 m behind in the hairpin: 7.5 s, where the average says 3 s.
  const hairpin = roadClockGap(fc.clock, 3300, 3450, TRACK);
  ok('behind in the hairpin reads the hairpin time', near(hairpin, -7.5, 0.2), hairpin);
  // Ahead is positive and the same size.
  const ahead = roadClockGap(fc.clock, 2000, 1850, TRACK);
  ok('ahead is positive', near(ahead, 2, 0.1), ahead);
  // Across the line: car 100 m before it, focus 50 m after.
  const wrap = roadClockGap(fc.clock, 4900, 50, TRACK);
  ok('behind across the line', near(wrap, -(100 / (1400 / 30) + 50 / 75), 0.15), wrap);
  const wrapAhead = roadClockGap(fc.clock, 50, 4900, TRACK);
  ok('ahead across the line', near(wrapAhead, 100 / (1400 / 30) + 50 / 75, 0.15), wrapAhead);
  // Distances past a lap (dead reckoning can step over the line) still work.
  const over = roadClockGap(fc.clock, 5050, 4900, TRACK);
  ok('a distance past the line wraps', near(over, wrapAhead, 0.01), over);
  // Spanning the braking zone: 2900 m → 3100 m is 100 m at 75 and 100 m at 20.
  const span = roadClockGap(fc.clock, 2900, 3100, TRACK);
  ok('a gap spanning two speeds adds both', near(span, -(100 / 75 + 100 / 20), 0.2), span);

  ok('unusable inputs give no gap', roadClockGap(fc.clock, NaN, 100, TRACK) === null);
  ok('no track length gives no gap', roadClockGap(fc.clock, 100, 200, 0) === null);

  // Another car, session or track throws the lap away.
  fc.observe('s|2|5000', 10, TRACK, 0.1, false);
  ok('a change of focus car forgets the lap', !fc.clock.ready());
}

{
  const fc = new FocusLapClock();
  drive(fc, 'k', 2, { dirty: true });
  ok('pit and yellow laps are never learned', !fc.clock.ready());
}

{
  // The provider uses the clock for untimed cars and still keeps the average as the fallback.
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'telemetry', 'lmuRestProvider.ts'), 'utf8');
  ok('buildRelative converts untimed cars with the lap clock',
    /roadClockGap\(this\.focusLapClock\.clock, roadDist\(c\), focusDist, trackLength\) \?\? roadGap/.test(src));
  ok('the clock is fed from the built lap', /this\.focusLapClock\.observe\(/.test(src));
  ok('the sim-timed gap still wins when present', /if \(!disagrees\) gap = sim;/.test(src));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
