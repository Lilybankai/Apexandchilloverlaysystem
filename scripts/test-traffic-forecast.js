/**
 * scripts/test-traffic-forecast.js — the lap's traffic forecast
 * (src/telemetry/trafficForecast.ts).
 * -----------------------------------------------------------------------------
 * "trigger at the start of the lap or mid lap, to let us know how many faster
 * cars are going to be passing us this lap, or when we have clean laps of no
 * faster car traffic." — a tester.
 *
 * Everything here runs a small multiclass race on a 5.5 km lap with a real
 * speed profile per class (the same two profiles as test-traffic.js section
 * 13) through the REAL EngineerTriggers + phrasebook, and then checks what was
 * said against what the cars went on to do: a "clear" line must never be
 * followed by a faster car getting past, and a counted car must arrive.
 *
 *   node scripts/test-traffic-forecast.js
 */

'use strict';

const F = require('../dist/telemetry/trafficForecast');
const T = require('../dist/telemetry/trafficCalls');
const { EngineerTriggers } = require('../dist/telemetry/triggers');
const { phraseForCue, spokenWordCount, MAX_SPOKEN_WORDS } = require('../dist/telemetry/engineerPhrases');

const UNKNOWN = -1;
const PLAYER = 1;
let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

/* -------------------------------------------------------------------------- */
/*  The track and the two speed profiles                                       */
/* -------------------------------------------------------------------------- */

const L = 5500;
const CORNERS = [[700, 25, 50], [1500, 45, 70], [2100, 30, 50], [3400, 22, 40], [3900, 55, 80], [4500, 38, 60], [5100, 28, 50]];
function profile(hyp) {
  const vmax = hyp ? 92 : 75;
  const brake = hyp ? 21 : 15;
  const a0 = hyp ? 11 : 7.5;
  const cap = new Float64Array(L).fill(vmax);
  for (const [x0, v0, h] of CORNERS) {
    const vc = hyp ? v0 * (v0 > 40 ? 1.14 : 1.07) : v0;
    for (let x = x0 - h; x <= x0 + h; x++) cap[x] = Math.min(cap[x], vc);
  }
  const v = Float64Array.from(cap);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < 2 * L; i++) {
      const a = i % L, b = (i + 1) % L;
      v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * a0 * Math.max(0, 1 - (v[a] / vmax) ** 2)));
    }
    for (let i = 2 * L; i > 0; i--) {
      const a = i % L, b = (i - 1) % L;
      v[b] = Math.min(v[b], Math.sqrt(v[a] * v[a] + 2 * brake));
    }
  }
  let lap = 0;
  for (let i = 0; i < L; i++) lap += 1 / v[i];
  return { v, lap };
}
const SLOW = profile(false); // a GT3: ~110 s
const FAST = profile(true); // a Hypercar: ~95 s
const vAt = (pr, x) => pr.v[Math.floor(((x % L) + L) % L)];
/** Metres a car on `pr` covers in `sec` seconds up to the start/finish line. */
function metresBehindLine(pr, sec) {
  let x = L;
  let t = 0;
  while (t < sec) { x -= 1; t += 1 / vAt(pr, x); }
  return L - x;
}

/* -------------------------------------------------------------------------- */
/*  The race                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Run a race and return every cue with what happened next.
 *
 * `cars`: [{ slot, cls, fast, behindSec, scale?, jitter?, pace?, joinAt?, pit?, retired?, yieldTo? }]
 *   - `fast`: on the Hypercar profile (else the GT3 one); `scale` multiplies its speed.
 *   - `behindSec`: seconds behind the player on the road at the first line crossing
 *     (the player's own time from there to the line).
 *   - `jitter`: ± fraction its speed varies lap to lap around `scale` (its
 *     published best lap stays the nominal one).
 *   - `pace`: published best lap (default: its true nominal lap); `null` = none yet.
 *   - `joinAt`: { lap, frac, behindSec } — in the pits until the player reaches
 *     that point, then on the road that far behind.
 */
function race({
  cls = 'GT3', playerFast = false, cars = [], laps = 8, type = 'race', source = 'lmu',
  options, mutate, playerPitLap = null, flagLap = null, trig = new EngineerTriggers(),
} = {}) {
  if (options) trig.setTrafficForecast(options);
  const P = playerFast ? FAST : SLOW;
  const dt = 0.05;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const st = cars.map((c) => {
    const pr = c.fast ? FAST : SLOW;
    const scale = c.scale ?? 1;
    // Placed for the player's FIRST line crossing (the player starts at the
    // line with a lap to run first): start from where the car must be then
    // and drive it backwards for one player lap.
    let x0 = L - metresBehindLine(P, c.behindSec ?? 0);
    for (let i = Math.round(P.lap / dt); i > 0; i--) x0 -= vAt(pr, x0 - 0.5) * scale * dt;
    return {
      ...c, pr, scale,
      x: c.joinAt ? 0 : x0,
      mult: scale, lapNo: Math.floor(x0 / L), joined: !c.joinAt,
      published: c.pace === null ? UNKNOWN : c.pace ?? pr.lap / scale,
    };
  });
  let xp = 0;
  let tl = 0;
  const cues = [];
  const passes = [];
  const steps = Math.round((laps * P.lap) / dt);
  for (let i = 1; i <= steps; i++) {
    const t = i * dt;
    const before = xp;
    xp += vAt(P, xp) * dt;
    tl += dt;
    const lapNo = Math.floor(xp / L);
    if (lapNo > Math.floor(before / L)) tl = (xp - lapNo * L) / vAt(P, xp);
    for (const c of st) {
      if (!c.joined) {
        const j = c.joinAt;
        if (lapNo > j.lap || (lapNo === j.lap && (xp % L) / L >= j.frac)) {
          c.joined = true;
          c.x = xp - metresBehindLine(P, j.behindSec);
        }
        continue;
      }
      const was = Math.floor((c.x - before) / L + 1e-9);
      const k = Math.floor(c.x / L);
      if (k !== c.lapNo) { c.lapNo = k; c.mult = c.scale * (1 + (c.jitter ?? 0) * rnd()); }
      c.x += vAt(c.pr, c.x) * c.mult * dt;
      const now = Math.floor((c.x - xp) / L + 1e-9);
      if (now > was) passes.push({ slot: c.slot, t, lap: lapNo });
    }
    if (i % 4) continue; // 5 Hz frames
    const frac = (x) => Math.round(((((x % L) + L) % L) / L) * 10000) / 10000;
    const inPitNow = playerPitLap !== null && lapNo === playerPitLap;
    const yellow = flagLap !== null && lapNo === flagLap;
    const f = {
      schemaVersion: 1, source, timestamp: Math.round(t * 1000), connected: true,
      session: { type, phase: yellow ? 'fullCourseYellow' : 'green', flag: yellow ? 'yellow' : 'green', track: 'Test Ring',
        numCars: st.length + 1, currentLap: lapNo + 1, lapsRemaining: 30, notStarted: false },
      player: { slotId: PLAYER, position: 5, lap: { current: tl, last: P.lap, best: P.lap, delta: UNKNOWN, sector: 1 },
        ...(inPitNow ? { pit: { phase: 'pitLane' } } : {}) },
      standings: [
        { slotId: PLAYER, position: 5, classPosition: 2, driverName: 'Me Player', carClass: cls, bestLapSec: P.lap,
          lastLapSec: P.lap, lapsCompleted: lapNo, gapToLeaderSec: 40, inPit: inPitNow, isPlayer: true, lapFraction: frac(xp) },
        ...st.map((c, n) => ({
          slotId: c.slot, position: 10 + n, classPosition: 1 + n, driverName: `Driver ${c.slot}`, carClass: c.cls,
          bestLapSec: c.published, lastLapSec: c.published, lapsCompleted: 3, gapToLeaderSec: UNKNOWN,
          inPit: !c.joined || c.pit === true, isPlayer: false, ...(c.retired ? { retired: true } : {}),
          ...(c.joined && c.noFraction !== true ? { lapFraction: frac(c.x) } : {}),
        })),
      ],
      relative: [
        { slotId: PLAYER, position: 5, driverName: 'Me Player', carClass: cls, relativeGapSec: 0, lapsDifference: 0, inPit: inPitNow, isPlayer: true },
        ...st.filter((c) => c.yieldTo && c.joined).map((c) => {
          const gap = ((c.x - xp) / L - Math.round((c.x - xp) / L)) * P.lap;
          return { slotId: c.slot, position: 11, driverName: `Driver ${c.slot}`, carClass: c.cls, relativeGapSec: gap,
            lapsDifference: 0, inPit: false, isPlayer: false, yieldTo: gap < 0 && gap > -3 && lapNo >= (c.yieldFromLap ?? 0), isFasterClass: true };
        }),
      ],
    };
    if (mutate) mutate(f, lapNo, (xp % L) / L);
    const cue = trig.update(f);
    if (cue) cues.push({ cue, t, lap: lapNo, frac: (xp % L) / L, line: phraseForCue(cue, f, 0), facts: cue.triggers[0].facts });
  }
  const fc = cues.filter((c) => c.cue.kind === 'trafficForecast');
  /** Faster-class passes on the player in laps [lap, lap + n), after time t0. */
  const passesIn = (lap, n, t0 = 0) => passes.filter((p) => p.lap >= lap && p.lap < lap + n && p.t >= t0).length;
  return { cues, fc, passes, passesIn, P };
}

const lines = (r) => r.fc.map((c) => `L${c.lap + 1}@${c.frac.toFixed(2)} ${c.line}`).join(' | ') || 'none';
const HYPER = (slot, behindSec, extra = {}) => ({ slot, cls: 'Hypercar', fast: true, behindSec, ...extra });

console.log(`\n[GT3 ${SLOW.lap.toFixed(1)} s, Hypercar ${FAST.lap.toFixed(1)} s — closes ${(((SLOW.lap - FAST.lap) / FAST.lap) * 100).toFixed(1)}% a lap, ${(SLOW.lap * (SLOW.lap - FAST.lap) / FAST.lap).toFixed(1)} s per GT3 lap]`);

/* -------------------------------------------------------------------------- */
/*  1) The lines, at the line                                                  */
/* -------------------------------------------------------------------------- */

console.log('\n1) At the start/finish line: how many faster cars come through this lap');

{
  // Two Hypercars 6 s and 10 s behind as the lap starts: both arrive this lap.
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 10)], laps: 3 });
  const first = r.fc[0];
  check('two Hypercars 6 s and 10 s back → "Two Hypercars will come through this lap."',
    !!first && first.line === 'Two Hypercars will come through this lap.', lines(r));
  check('…said on the lap they arrive, within a few seconds of the line', !!first && first.lap === 1 && first.frac < 0.06,
    first && `lap ${first.lap + 1}, ${(first.frac * 100).toFixed(1)}% round`);
  check('…and both DID come through on that lap', !!first && r.passesIn(first.lap, 1) === 2, r.passes.map((p) => `#${p.slot} L${p.lap + 1}`).join());
  check('…the cue is a trafficForecast with the cars in its facts', !!first && first.facts.verdict === 'traffic' &&
    first.facts.count === 2 && first.facts.slots === '7,8', first && JSON.stringify(first.facts));
}
{
  const r = race({ cars: [{ slot: 4, cls: 'LMP2', fast: true, scale: 0.955, behindSec: 9 }], laps: 3 });
  const first = r.fc[0];
  check('one LMP2 that needs most of the lap → "One LMP2 will catch you late in the lap."',
    !!first && first.line === 'One LMP2 will catch you late in the lap.', lines(r));
  const pass = r.passes[0];
  const passFrac = pass ? ((pass.t / r.P.lap) % 1) : -1;
  check('…and it arrived in the last third of that lap', !!first && !!pass && pass.lap === first.lap && passFrac > 0.66,
    pass && `lap ${pass.lap + 1}, ${(passFrac * 100).toFixed(0)}% round`);
}
{
  const r = race({ cars: [HYPER(7, 4)], laps: 3 });
  check('one Hypercar 4 s back → "…will catch you early in the lap."', r.fc[0] && r.fc[0].line === 'One Hypercar will catch you early in the lap.', lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6), { slot: 4, cls: 'LMP2', fast: true, scale: 0.955, behindSec: 3 }], laps: 3 });
  check('mixed classes → "Two faster cars will come through this lap."', r.fc[0] && r.fc[0].line === 'Two faster cars will come through this lap.', lines(r));
}

/* -------------------------------------------------------------------------- */
/*  2) The boundary is hedged, never counted                                   */
/* -------------------------------------------------------------------------- */

console.log('\n2) A car on the boundary is hedged — and "clear" has margin');

{
  // The Hypercar gains ~17 s a lap. 22 s behind: nominally next lap, but close.
  const r = race({ cars: [HYPER(7, 22)], laps: 4 });
  const first = r.fc[0];
  check('a Hypercar 22 s back (gains ~17 s a lap) → "may catch you late in the lap"',
    !!first && first.line === 'One Hypercar may catch you late in the lap.', lines(r));
  check('…it is NOT counted', !!first && first.facts.count === 0 && first.facts.maybe === 1, first && JSON.stringify(first.facts));
  const second = r.fc[1];
  check('…and the next lap it is counted, and it arrives', !!second && second.lap === first.lap + 1 && /^One Hypercar will (catch you|come through)/.test(second.line) &&
    r.passesIn(second.lap, 1) === 1, lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 22)], laps: 3 });
  check('one certain + one borderline → "…this lap, maybe one more."',
    r.fc[0] && r.fc[0].line === 'One Hypercar will come through this lap, maybe one more.', lines(r));
}
{
  // Where the line between "may" and "clear" falls, straight off the projection.
  const at = (behindSec) => {
    const frame = {
      source: 'lmu', session: { type: 'race', phase: 'green' }, relative: [],
      standings: [
        { slotId: 1, isPlayer: true, carClass: 'GT3', bestLapSec: 110, lapFraction: 0, inPit: false },
        { slotId: 7, isPlayer: false, carClass: 'Hypercar', bestLapSec: 95, lapFraction: 1 - behindSec / 110, inPit: false },
      ],
    };
    return F.forecastLap(frame, null);
  };
  const band = [10, 14, 16, 20, 24, 26, 40, 46, 49, 69, 72].map((b) => {
    const f = at(b);
    return `${b}s:${f.verdict === 'clear' ? `clear×${f.clearLaps}` : f.definite.length ? 'counted' : 'maybe'}`;
  }).join(' ');
  check('110 s GT3 / 95 s Hypercar: counted to ~14 s back, hedged to ~24 s, clear beyond',
    at(14).definite.length === 1 && at(16).maybe.length === 1 && at(24).maybe.length === 1 && at(26).verdict === 'clear', band);
  check('…"clear for two laps" needs it ~48 s back, three laps ~71 s',
    at(46).clearLaps === 1 && at(49).clearLaps === 2 && at(69).clearLaps === 2 && at(72).clearLaps === 3, band);
  const nominal = 110 * ((110 - 95) / 95); // what it truly gains in one GT3 lap
  check('…so a "clear lap" always has ≥ 8 s in hand over what the car gains in a lap', 26 - nominal >= 8, `${nominal.toFixed(1)} s gained a lap`);
}

/* -------------------------------------------------------------------------- */
/*  3) Clear laps: said when it changes, not every lap                         */
/* -------------------------------------------------------------------------- */

console.log('\n3) Clear laps — said on a change, promised with margin, not repeated every lap');

{
  // One Hypercar most of a lap behind: several clear laps before it arrives.
  const r = race({ cars: [HYPER(7, 82)], laps: 9 });
  const first = r.fc[0];
  check('nothing within reach → "Clear for the next three laps."', !!first && first.line === 'Clear for the next three laps.', lines(r));
  check('…and no faster car got past in those three laps', !!first && r.passesIn(first.lap, 3) === 0, r.passes.map((p) => `L${p.lap + 1}`).join());
  const clears = r.fc.filter((c) => c.facts.verdict === 'clear');
  check('…not repeated on the laps it already covered', clears.length >= 1 && (clears.length < 2 || clears[1].lap - clears[0].lap >= 3),
    clears.map((c) => `L${c.lap + 1}`).join());
  const pass = r.passes[0];
  const warned = r.fc.find((c) => c.facts.verdict === 'traffic' && c.lap === (pass && pass.lap));
  check('…and the lap it does arrive is announced as traffic at the line', !!pass && !!warned, lines(r));
  const after = pass && r.fc.find((c) => c.lap > pass.lap);
  check('…then, once it is through: clear again (a change of state)', !!after && after.facts.verdict === 'clear' && after.lap === pass.lap + 1, lines(r));
}
{
  // Truth check over many spacings: no "clear" line is ever followed by a pass
  // inside the laps it promised, even with the faster cars 1.5% up or down on
  // their published pace from lap to lap.
  let clearLines = 0;
  let broken = 0;
  let counted = 0;
  let missed = 0;
  let unannounced = 0;
  let passesTotal = 0;
  for (let k = 0; k < 14; k++) {
    const r = race({
      cars: [HYPER(7, 3 + k * 7.3, { jitter: 0.015 }), HYPER(8, 31 + k * 5.1, { jitter: 0.015 }),
        { slot: 4, cls: 'LMP2', fast: true, scale: 0.955, behindSec: 12 + k * 6.7, jitter: 0.015 }],
      laps: 10,
    });
    for (const c of r.fc) {
      if (c.facts.verdict === 'clear') {
        clearLines++;
        if (r.passesIn(c.lap, c.facts.clearLaps, c.t) > 0) broken++;
      } else if (c.facts.verdict === 'traffic') {
        counted += c.facts.count;
        missed += Math.max(0, c.facts.count - r.passesIn(c.lap, 1, c.t - 3));
      }
    }
    // A pass on a lap that had no traffic line at all (laps after the first flying one).
    for (const p of r.passes) {
      if (p.lap < 1) continue;
      passesTotal++;
      const told = r.fc.some((c) => c.lap === p.lap && c.facts.verdict !== 'clear' && String(c.facts.slots).split(',').includes(String(p.slot)));
      if (!told) unannounced++;
    }
  }
  check('14 races × 10 laps, three faster cars, ±1.5% pace: enough "clear" lines to judge', clearLines >= 10, clearLines);
  check('…NO "clear" line was followed by a faster car getting past in the laps it promised', broken === 0, `${broken}/${clearLines}`);
  check('…and every car counted for a lap did arrive on that lap', missed === 0 && counted >= 20, `${counted - missed}/${counted}`);
  check('…at least 85% of all passes were named in that lap\'s forecast', unannounced <= passesTotal * 0.15, `${passesTotal - unannounced}/${passesTotal}`);
}

/* -------------------------------------------------------------------------- */
/*  4) When it stays quiet                                                     */
/* -------------------------------------------------------------------------- */

console.log('\n4) Quiet: single class, the fastest class, the pits, a flag, the switches');

{
  const r = race({ cars: [{ slot: 7, cls: 'GT3', fast: true, behindSec: 6 }], laps: 4 });
  check('single-class session (even with a much faster car behind) → silent', r.fc.length === 0, lines(r));
}
{
  const r = race({ cls: 'HYPERCAR', playerFast: true, cars: [{ slot: 9, cls: 'GT3', fast: false, behindSec: 30 }], laps: 4 });
  check('the player is in the fastest class → silent (no "clear lap" noise)', r.fc.length === 0, lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6)], laps: 3, playerPitLap: 1 });
  check('the player in the pit lane at the line → silent that lap', !r.fc.some((c) => c.lap === 1), lines(r));
}
{
  const r = race({ cars: [HYPER(7, 82)], laps: 3, flagLap: 1 });
  check('not green → silent that lap', !r.fc.some((c) => c.lap === 1), lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 82)], laps: 5, options: { enabled: false } });
  check('forecast switched off → silent', r.fc.length === 0, lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 60)], laps: 6, options: { clearLaps: false } });
  check('"announce clear laps" off → traffic lines only',
    r.fc.length > 0 && r.fc.every((c) => c.facts.verdict !== 'clear') && r.fc.some((c) => c.facts.verdict === 'traffic'), lines(r));
}
{
  const r = race({ cars: [HYPER(7, 60, { pace: null })], laps: 3 });
  check('a faster-class car on track with no lap time, and no class pace to borrow → no "clear"', r.fc.length === 0, lines(r));
}
{
  const r = race({ cars: [HYPER(7, 6, { pace: null }), HYPER(8, 82)], laps: 3 });
  check('…but with a classmate\'s pace to borrow it is counted', r.fc[0] && /^One Hypercar will/.test(r.fc[0].line), lines(r));
}
{
  const r = race({ cars: [HYPER(7, 5, { retired: true, pit: true }), HYPER(8, 82)], laps: 3 });
  check('a retired car is nobody\'s traffic', r.fc[0] && r.fc[0].facts.verdict === 'clear', lines(r));
}
{
  const r = race({ cars: [HYPER(7, 5, { pit: true }), HYPER(8, 82)], laps: 3 });
  check('a faster car in the pits: not counted, and "clear" is promised for ONE lap only',
    r.fc[0] && r.fc[0].line === 'Clear lap, no faster traffic behind.', lines(r));
}
{
  // LMU leaves the player's lap fraction out for a frame or two at the line.
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 10)], laps: 3, mutate: (f, lap, frac) => { if (frac < 0.004 || frac > 0.998) delete f.standings[0].lapFraction; } });
  check('frames with no player position at the line do not lose the forecast',
    r.fc[0] && r.fc[0].line === 'Two Hypercars will come through this lap.', lines(r));
}
{
  const r = race({ cars: [HYPER(7, 30, { noFraction: true })], laps: 3 });
  check('a faster car on track with no position → no "clear"', r.fc.length === 0, lines(r));
}

/* -------------------------------------------------------------------------- */
/*  5) One car, one telling                                                    */
/* -------------------------------------------------------------------------- */

console.log('\n5) De-duplicated against the blue flag and the timed call');

{
  // The Hypercar is 2 s back at the line: the blue flag has already named it.
  const r = race({ cars: [HYPER(7, 2, { yieldTo: true })], laps: 3 });
  const blue = r.cues.filter((c) => c.cue.kind === 'yieldTo');
  check('a car the blue flag already named is not forecast as well', blue.length >= 1 && !r.fc.some((c) => c.facts.verdict === 'traffic'),
    r.cues.map((c) => `${c.cue.kind}@L${c.lap + 1}`).join());
}
{
  const r = race({ cars: [HYPER(7, 1.0)], laps: 3 });
  check('a car already in the mirrors at the line (1 s back) is not forecast', !r.fc.some((c) => c.facts.verdict === 'traffic' && c.lap === 1), lines(r));
}
{
  // …but one more behind it is news: the count covers both.
  const r = race({ cars: [HYPER(7, 1.0), HYPER(8, 9)], laps: 3 });
  check('…unless there is another behind it: "Two Hypercars will come through this lap."',
    r.fc[0] && r.fc[0].line === 'Two Hypercars will come through this lap.', lines(r));
}
{
  const r = race({ cars: [HYPER(7, 8)], laps: 5 });
  const kinds = r.cues.map((c) => c.cue.kind);
  check('a lone Hypercar: one forecast on its lap, no second forecast about it',
    r.fc.filter((c) => c.facts.verdict !== 'clear').length === 1, kinds.join());
}

{
  // The forecast must never cost the driver the blue flag it was a forecast
  // OF: the trigger layer's 15 s between cues does not apply to that pair.
  const r = race({ cars: [HYPER(7, 4.5, { yieldTo: true, yieldFromLap: 1 }), HYPER(8, 10)], laps: 3 });
  const fcst = r.cues.find((c) => c.cue.kind === 'trafficForecast' && c.lap === 1);
  const blue = r.cues.find((c) => c.cue.kind === 'yieldTo' && c.lap === 1);
  check('a blue flag inside 15 s of the forecast still goes out',
    !!fcst && !!blue && blue.t > fcst.t && blue.t - fcst.t < 15, fcst && blue ? `forecast ${fcst.t.toFixed(1)} s, blue flag ${blue.t.toFixed(1)} s` : r.cues.map((c) => c.cue.kind).join());
}

/* -------------------------------------------------------------------------- */
/*  6) Mid-lap: only to correct itself                                         */
/* -------------------------------------------------------------------------- */

console.log('\n6) Mid-lap — only when the picture changed');

{
  // Clear at the line; then a Hypercar leaves the pits 9 s behind at 30% round.
  const r = race({ cars: [HYPER(8, 82), HYPER(7, 0, { joinAt: { lap: 1, frac: 0.3, behindSec: 9 } })], laps: 4 });
  const atLine = r.fc.find((c) => c.lap === 1 && c.frac < 0.2);
  const upd = r.fc.find((c) => c.lap === 1 && c.facts.verdict === 'update');
  check('"Clear lap" at the line (one lap only: a faster car is in the pits)', !!atLine && atLine.line === 'Clear lap, no faster traffic behind.', lines(r));
  check('…then it rejoins behind → "Update — one Hypercar will catch you before the end of the lap."',
    !!upd && upd.line === 'Update — one Hypercar will catch you before the end of the lap.' && upd.frac >= 0.5 && upd.frac <= 0.75, lines(r));
  check('…and it did', !!upd && r.passesIn(1, 1, upd.t) === 1, r.passes.map((p) => `#${p.slot} L${p.lap + 1}`).join());
}
{
  const r = race({ cars: [HYPER(7, 6), HYPER(8, 10)], laps: 3 });
  check('nothing new mid-lap → nothing said mid-lap', !r.fc.some((c) => c.facts.verdict === 'update'), lines(r));
}

/* -------------------------------------------------------------------------- */
/*  7) The gate: it waits its turn, and is re-timed when it speaks             */
/* -------------------------------------------------------------------------- */

console.log('\n7) Behind other news at the line it waits for the gate — and still tells the truth');

{
  // A fake host that keeps the gate shut for the first 15 s of the lap (as a
  // lap-time call does in practice and qualifying).
  const fc = new F.TrafficForecaster();
  const offers = [];
  let lapStartT = null;
  let prevFrac = null;
  const frames = [];
  race({ cars: [HYPER(7, 6), HYPER(8, 10)], laps: 3, trig: { setTrafficForecast() {}, update(f) { frames.push(f); return null; } } });
  for (const f of frames) {
    const me = f.standings[0];
    if (prevFrac !== null && prevFrac - me.lapFraction > 0.5) lapStartT = f.timestamp;
    prevFrac = me.lapFraction;
    fc.update(f, f.timestamp, {
      canOffer: (t) => lapStartT !== null && t - lapStartT >= 15000,
      claims: () => false,
      offer: (detail, facts) => { offers.push({ t: f.timestamp, frac: me.lapFraction, facts }); fc.delivered(); return true; },
    });
  }
  const first = offers[0];
  check('gate shut for 15 s → the forecast is offered when it opens, not dropped', !!first && first.frac > 0.1 && first.frac < 0.2, first && first.frac);
  check('…with the verdict worked out for what is LEFT of the lap (both still arrive)', !!first && first.facts.count === 2, first && JSON.stringify(first.facts));
  check('…once per lap', offers.filter((o) => o.facts.verdict === 'traffic').length <= 2, offers.length);
}
{
  // An offer that is taken but never led a cue (it lost the coalesce) is retried.
  const fc = new F.TrafficForecaster();
  const frames = [];
  race({ cars: [HYPER(7, 82)], laps: 3, trig: { setTrafficForecast() {}, update(f) { frames.push(f); return null; } } });
  let offers = 0;
  let delivered = 0;
  for (const f of frames) {
    fc.update(f, f.timestamp, {
      canOffer: () => true,
      claims: () => false,
      offer: () => { offers++; if (offers === 3) { delivered++; fc.delivered(); } return true; },
    });
  }
  check('an offer that never led a cue is retried until it does', offers >= 3 && delivered === 1, `${offers} offers`);
  const fc2 = new F.TrafficForecaster();
  let late = 0;
  for (const f of frames) {
    fc2.update(f, f.timestamp, { canOffer: () => f.standings[0].lapFraction > 0.46, claims: () => false, offer: () => { late++; return true; } });
  }
  check('…but never later than 45% round the lap', late === 0, late);
}
{
  // Through the real trigger layer: the player's own fastest lap lands at the
  // line and takes the cue; the forecast follows when the 15 s gate reopens.
  let lowered = false;
  const r = race({
    cars: [HYPER(7, 82)], laps: 4,
    mutate: (f, lap) => { if (lap >= 2) { f.standings[0].bestLapSec -= 0.4; lowered = true; } },
  });
  const story = r.cues.filter((c) => c.lap === 2).map((c) => `${c.cue.kind}@${c.frac.toFixed(2)}`);
  const other = r.cues.find((c) => c.lap === 2 && c.cue.kind !== 'trafficForecast');
  check('(a fastest-lap call does land at that line)', lowered && !!other, story.join() || 'none');
  const fcs = r.fc.filter((c) => c.lap === 1 || c.lap === 2);
  check('the forecast is not lost to it', r.fc.length >= 1 && fcs.every((c) => c.frac <= 0.45), lines(r));
}

/* -------------------------------------------------------------------------- */
/*  8) Practice and qualifying; other sims                                     */
/* -------------------------------------------------------------------------- */

console.log('\n8) Practice, qualifying, and sims with their own class names');

for (const type of ['practice', 'qualifying']) {
  const r = race({ type, cars: [HYPER(7, 82)], laps: 3 });
  check(`${type}: a clear lap is announced`, r.fc[0] && r.fc[0].facts.verdict === 'clear', lines(r));
}
{
  // The first flying lap after an out lap: quiet in the pit lane, then the forecast at the line.
  const r = race({ type: 'practice', cars: [HYPER(7, 82)], laps: 5, playerPitLap: 2 });
  check('a pit lap is silent, and the lap after it gets a fresh "clear"',
    !r.fc.some((c) => c.lap === 2) && r.fc.some((c) => c.lap === 3 && c.facts.verdict === 'clear'), lines(r));
}
{
  // iRacing spells its own classes; none of these is on LMU's class order, so
  // "faster" comes from the classes' best laps.
  const r = race({ source: 'iracing', cls: 'GT3 Class', cars: [{ slot: 7, cls: 'GTP', fast: true, behindSec: 6 }, { slot: 8, cls: 'GTP', fast: true, behindSec: 10 }], laps: 3 });
  check('iRacing class names: ranked by pace, said as iRacing spells them', r.fc[0] && r.fc[0].line === 'Two GTPs will come through this lap.', lines(r));
  const none = race({ source: 'iracing', cls: 'GT3 Class', cars: [{ slot: 7, cls: 'GTP', fast: true, behindSec: 6, pace: null }], laps: 3 });
  check('…and with no lap time to rank the other class by → silent', none.fc.length === 0, lines(none));
  const slower = race({ source: 'r3e', cls: 'GTR 3', playerFast: true, cars: [{ slot: 7, cls: 'Super Touring', fast: false, behindSec: 6 }], laps: 3 });
  check('RaceRoom: a slower class behind is not faster traffic', slower.fc.length === 0, lines(slower));
}

/* -------------------------------------------------------------------------- */
/*  9) Words, tier, urgency                                                    */
/* -------------------------------------------------------------------------- */

console.log('\n9) Short lines; a count and a hedge, never a time');

{
  const cases = [
    { verdict: 'clear', clearLaps: 1 }, { verdict: 'clear', clearLaps: 2 }, { verdict: 'clear', clearLaps: 3 }, { verdict: 'clear', clearLaps: 9 },
    { verdict: 'traffic', count: 1, maybe: 0, carClass: 'Hypercar', when: '' },
    { verdict: 'traffic', count: 1, maybe: 0, carClass: 'Hypercar', when: 'early' },
    { verdict: 'traffic', count: 1, maybe: 0, carClass: 'LMP2', when: 'mid' },
    { verdict: 'traffic', count: 1, maybe: 0, carClass: 'LMP2', when: 'late' },
    { verdict: 'traffic', count: 1, maybe: 2, carClass: 'Garage 56', when: '' },
    { verdict: 'traffic', count: 4, maybe: 1, carClass: 'mixed', when: '' },
    { verdict: 'traffic', count: 0, maybe: 1, carClass: 'Hypercar', when: '' },
    { verdict: 'traffic', count: 0, maybe: 3, carClass: 'mixed', when: '' },
    { verdict: 'update', count: 1, maybe: 0, carClass: 'Hypercar', when: '' },
    { verdict: 'update', count: 2, maybe: 0, carClass: 'mixed', when: '' },
  ];
  let worst = 0;
  let worstLine = '';
  let ok = true;
  for (const facts of cases) {
    for (let v = 0; v < 4; v++) {
      const line = F.forecastSentence(facts, v);
      const w = line ? spokenWordCount(line) : 99;
      if (w > worst) { worst = w; worstLine = line; }
      if (!line || /\d|second|minute/.test(line.replace(/LMP2|Garage 56/g, ''))) ok = false;
    }
  }
  check('every variant is a sentence with no time in it', ok);
  check(`every variant is ≤ 12 words (the radio allows ${MAX_SPOKEN_WORDS})`, worst <= 12, `${worst}: ${worstLine}`);
  check('"clear" never promises more than three laps', F.forecastSentence({ verdict: 'clear', clearLaps: 9 }, 0) === 'Clear for the next three laps.');
  check('no facts, no line', F.forecastSentence({}, 0) === null && F.forecastSentence({ verdict: 'traffic', count: 0, maybe: 0 }, 0) === null);
}
{
  const os = require('node:os');
  const path = require('node:path');
  const { EngineerService } = require('../electron/engineer');
  const gate = require('../dist/telemetry/radioGate.js');
  const rig = (engineer) => {
    const settings = { engineerEnabled: true, engineerVoice: 'en_GB-alan-medium', engineer };
    const svc = new EngineerService({ dir: path.join(os.tmpdir(), 'apex-forecast-test'), loadSettings: () => settings, onStatus: () => {} });
    svc.running = true;
    const spoken = [];
    svc.speak = (text) => spoken.push(text);
    svc.lastFrame = { session: {}, player: { pedals: { brake: 0 } }, standings: [], relative: [], radar: [] };
    return { svc, spoken };
  };
  const cue = {
    atMs: 0, kind: 'trafficForecast', line: 'x',
    triggers: [{ kind: 'trafficForecast', atMs: 0, priority: 23, detail: 'x', facts: { verdict: 'traffic', count: 2, maybe: 0, carClass: 'Hypercar', when: '' } }],
    context: { sessionType: 'race', phase: 'green', flag: 'green', track: 'T', position: 7, classPosition: 3, carClass: 'GT3', numCars: 10, currentLap: 4, lapsRemaining: 10 },
  };
  const e = rig({ readouts: 'essential' });
  e.svc.onCue(cue, e.svc.lastFrame);
  check('Essential (the default dial): the forecast speaks', e.spoken.join() === 'Two Hypercars will come through this lap.', e.spoken.join('|'));
  const q = rig({ readouts: 'off' });
  q.svc.onCue(cue, q.svc.lastFrame);
  check('Quiet: it does not', q.spoken.length === 0, q.spoken.join('|'));
  check('routine urgency: it waits for a straight, and "keep quiet" mutes it',
    gate.urgencyOf('trafficForecast') === 'normal' && gate.breaksQuiet('trafficForecast') === false);
  const st = e.svc.status();
  check('status carries both switches, on by default', st.trafficForecast === true && st.trafficForecastClear === true);
  const off = rig({ readouts: 'essential', trafficForecast: false, trafficForecastClear: false });
  check('…and the saved "off" values', off.svc.status().trafficForecast === false && off.svc.status().trafficForecastClear === false);
  check('the service hands the switches to the trigger layer', JSON.stringify(off.svc.trafficForecastOptions()) === '{"enabled":false,"clearLaps":false}',
    JSON.stringify(off.svc.trafficForecastOptions()));
  const { sanitizeEngineer, DEFAULT_ENGINEER_SETTINGS } = require('../electron/engineer-settings');
  check('settings: default on, kept when saved, garbage falls back',
    DEFAULT_ENGINEER_SETTINGS.trafficForecast === true && DEFAULT_ENGINEER_SETTINGS.trafficForecastClear === true &&
      sanitizeEngineer({ trafficForecast: false }).trafficForecast === false &&
      sanitizeEngineer({ trafficForecastClear: 'no' }).trafficForecastClear === true &&
      sanitizeEngineer({}, { trafficForecast: false }).trafficForecast === false);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
