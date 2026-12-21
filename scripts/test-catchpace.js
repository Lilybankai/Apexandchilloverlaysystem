/**
 * scripts/test-catchpace.js — "pace needed to catch the car ahead".
 * -----------------------------------------------------------------------------
 * `telemetry/catchPace.ts`: the tracker (when it speaks, about whom, and the
 * arithmetic), its words, the settings that reach it from the Engineer tab,
 * and the call going through the real `EngineerTriggers` gates and phrasebook.
 *
 * The world is a small GT3 race driven in 500 ms frames. Every car crosses the
 * line once per 100 s; the gaps, paces and flags a frame REPORTS are set by
 * each test, so the tracker is judged on what the timing sheet says — and,
 * where the sheet says nothing, on the crossings it timed itself.
 *
 *   npm run build && node scripts/test-catchpace.js
 */

'use strict';

const {
  CatchPaceTracker, catchPaceSentence, normalizeCatchPace, speakablePerLap, cleanPace, sheetPace, lapsLeft, maxGainSec,
  DEFAULT_CATCH_PACE, SETTLE_MS, MAX_WAIT_MS,
} = require('../dist/telemetry/catchPace');
const { EngineerTriggers, TRIGGER_PRIORITY } = require('../dist/telemetry/triggers');
const phrases = require('../dist/telemetry/engineerPhrases');
const { speakableLapTime } = require('../dist/telemetry/engineerCommands');
const gate = require('../dist/telemetry/radioGate');
const { TRIGGER_TIERS } = require('../electron/engineer');
const {
  DEFAULT_ENGINEER_SETTINGS, sanitizeEngineer, catchPaceSettingsOf,
  CATCH_PACE_MODES, CATCH_PACE_STYLES, CATCH_PACE_EVERY_LAPS, CATCH_PACE_GAP_LIMITS,
} = require('../electron/engineer-settings');
const tsCatch = require('../dist/telemetry/catchPace');

const UNKNOWN = -1;
const LAP = 100; // seconds between a car's line crossings
const STEP = 500; // ms per frame

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

/* -------------------------------------------------------------------------- */
/*  The world                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A car. `ahead` = seconds it crosses the line BEFORE the player (its gap at
 * the line); `gap` = the gap to the class leader the sheet reports (UNKNOWN to
 * withhold it); `avg`/`avgLaps`/`best` = its reported pace. `times(lap)` = the
 * lap time it publishes for each lap (default: `avg`, never changing — a car
 * the tracker has watched set no laps); `noSheet` withholds the sheet average.
 */
function car(slotId, name, clsPos, ahead, over) {
  return {
    slotId, name, cls: 'GT3', clsPos, ahead, gap: UNKNOWN, avg: 100, avgLaps: 5, best: 99.5,
    inPit: false, retired: false, lapsExtra: 0, ...over,
  };
}

/** The player P4 in GT3, 8 s behind P3, 21 s behind the class leader; 20 laps to run. */
function world(over) {
  return {
    type: 'race', phase: 'green', flag: 'green', notStarted: false, finalLap: false,
    timeRemainingSec: null, // null = derive "20 laps left" from the clock below
    lapsToRun: 20,
    totalLaps: 0,
    sectorFlags: undefined,
    pitThisLap: false,
    pitPhase: 'none',
    focus: null,
    me: car(1, 'Carl Driver', 4, 0, { gap: 21 }),
    rivals: [
      car(2, 'Ana Ferreira', 1, 21, { gap: 0 }),
      car(3, 'Luc Moreau', 2, 15, { gap: 6 }),
      car(4, 'Ben Hale', 3, 8, { gap: 13 }),
      car(5, 'Kai Lund', 5, -4, { gap: 25 }),
      car(20, 'Hyper One', 1, 60, { cls: 'HYPERCAR', gap: 0, avg: 90, best: 89.5 }),
    ],
    ...over,
  };
}

/** Laps a car has completed at `tSec` — it crosses `ahead` seconds before the player. */
function lapsAt(c, tSec) {
  return Math.max(0, Math.floor((tSec + c.ahead) / LAP)) + c.lapsExtra;
}

function frameOf(w, tMs) {
  const tSec = tMs / 1000;
  const all = [w.me, ...w.rivals];
  const overall = [...all].sort((a, b) => (a.cls === b.cls ? a.clsPos - b.clsPos : a.cls === 'HYPERCAR' ? -1 : 1));
  const row = (c) => {
    const laps = lapsAt(c, tSec);
    const mine = c === w.me;
    const r = {
      slotId: c.slotId, position: overall.indexOf(c) + 1, driverName: c.name,
      gapToLeaderSec: UNKNOWN, gapToAheadSec: UNKNOWN, lapsBehind: 0,
      bestLapSec: c.best, lastLapSec: c.times ? (laps > 0 ? c.times(laps) : UNKNOWN) : c.avg, lapsCompleted: laps,
      inPit: c.inPit, isPlayer: w.focus ? c.slotId === w.focus : mine,
    };
    if (c.cls) {
      r.carClass = c.cls;
      r.classPosition = c.clsPos;
      r.gapToClassLeaderSec = c.gap;
    }
    if (c.overallGap !== undefined) r.gapToLeaderSec = c.overallGap;
    if (c.exact !== undefined) r.classLapsBehindExact = c.exact;
    if (c.avg > 0 && !c.noSheet) { r.avg5Sec = c.avg; r.avg5Laps = c.avgLaps; }
    if (c.retired) r.retired = true;
    if (w.focus && mine) r.isOwn = true;
    return r;
  };
  const myLaps = lapsAt(w.me, tSec);
  const timeRemaining = w.timeRemainingSec !== null
    ? w.timeRemainingSec
    : w.totalLaps > 0 ? UNKNOWN : Math.max(0, (w.lapsToRun - 0.5) * w.me.avg - (tSec % LAP));
  return {
    timestamp: tMs, source: 'lmu', connected: true,
    session: {
      type: w.type, phase: w.phase, flag: w.flag, track: 'Testring', notStarted: w.notStarted,
      timeRemainingSec: timeRemaining, totalLaps: w.totalLaps, lapsRemaining: UNKNOWN,
      currentLap: myLaps + 1, numCars: all.length, finalLap: w.finalLap,
      ...(w.sectorFlags ? { sectorFlags: w.sectorFlags } : {}),
    },
    player: {
      slotId: w.me.slotId, position: overall.indexOf(w.me) + 1,
      pit: { phase: w.pitPhase }, finished: false,
    },
    fuel: { pitThisLap: w.pitThisLap },
    standings: overall.map(row),
    relative: [],
  };
}

/**
 * Drive `tracker` from `fromSec` to `toSec`. `hook(w, tSec)` may change the
 * world before each frame. Returns every call, each marked as accepted.
 */
function drive(tracker, w, fromSec, toSec, hook, channelFree) {
  const calls = [];
  for (let t = fromSec * 1000; t <= toSec * 1000; t += STEP) {
    if (hook) hook(w, t / 1000);
    const call = tracker.update(frameOf(w, t), t, channelFree ? channelFree(t / 1000) : true);
    if (call) {
      tracker.markCalled(call);
      calls.push({ ...call, atSec: t / 1000 });
    }
  }
  return calls;
}

/** A tracker speaking every lap unless told otherwise — most tests want each crossing. */
function tracker(over) {
  return new CatchPaceTracker({ everyLaps: 1, ...over });
}

const say = (call, v = 0) => catchPaceSentence(call.facts, v, speakableLapTime);

/* -------------------------------------------------------------------------- */
console.log('\n1) The call: the lap time that catches the car ahead by the flag');
{
  const w = world();
  const calls = drive(tracker(), w, 50, 350);
  // Attached at t=50 on lap 1 (0 complete): the crossing at 100 ends a lap we
  // did not watch from the line; 200 is the first lap seen whole.
  check('nothing at the first crossing (the lap was not watched from the line)', !calls.some((c) => c.atSec < 200));
  const c = calls[0];
  check('one call per crossing', calls.length === 2, calls.map((x) => x.atSec).join(','));
  check('…offered once the standings have settled', c && c.atSec >= 200 + SETTLE_MS / 1000 && c.atSec <= 202, c && c.atSec);
  check('it is about the car ahead in class', c && c.target === 'ahead' && c.facts.targetPosition === 3 && c.facts.name === 'Ben Hale');
  check('the gap is the timing sheet\'s (class-leader gaps differenced)', c && c.facts.gapSec === 8 && c.facts.gapSource === 'class', c && `${c.facts.gapSec} ${c.facts.gapSource}`);
  check('20 laps left, same pace: 0.4 a lap, so a 1:39.6', c && c.facts.form === 'need' && c.facts.lapsLeft === 20 && c.facts.needSec === 0.4 && c.facts.lapSec === 99.6,
    c && JSON.stringify(c.facts));
  check('spoken', say(c) === 'P3, 8.0 ahead. You need 1 39.6, four tenths a lap quicker.', say(c));
  check('…and the other wordings carry the same numbers', [1, 2].every((v) => /8\.0/.test(say(c, v)) && /1 39\.6/.test(say(c, v)) && /four tenths/.test(say(c, v))),
    `${say(c, 1)} | ${say(c, 2)}`);
}

console.log('\n2) The target is slower already: say when we arrive');
{
  const w = world();
  w.me.avg = 99.5;
  w.me.best = 99.2;
  w.rivals[2].ahead = 3;
  w.rivals[2].gap = 18;
  const [c] = drive(tracker(), w, 50, 250);
  check('closing form, half a second a lap on a 3 s gap = 6 laps', c && c.facts.form === 'closing' && c.facts.catchLaps === 6 && c.facts.edgeSec === 0.5, c && JSON.stringify(c.facts));
  check('spoken', say(c) === 'P3, 3.0 ahead. You catch them in about 6 laps at this pace.', say(c));
  w.rivals[2].ahead = 1.6;
  w.rivals[2].gap = 19.4;
  w.me.avg = 98;
  w.me.best = 97.8;
  const [d] = drive(tracker(), w, 50, 250);
  check('one lap away reads "about a lap", never "1 laps"', d && d.facts.catchLaps === 1 && /about a lap/.test(say(d)) && !/1 laps/.test(say(d)), d && say(d));
}

console.log('\n3) Quicker, but not by enough: the extra that is still needed');
{
  const w = world();
  w.me.avg = 99.8; // 0.2 a lap quicker; 8 s over 20 laps needs 0.4
  w.me.best = 99.5;
  const [c] = drive(tracker(), w, 50, 250);
  check('need form: two more tenths, a 1:39.6', c && c.facts.form === 'need' && c.facts.needSec === 0.2 && c.facts.lapSec === 99.6, c && JSON.stringify(c.facts));
}

console.log('\n4) Out of reach on pace: silence, not a fantasy lap time');
{
  const w = world({ lapsToRun: 4 });
  w.rivals[2].ahead = 28;
  w.rivals[2].gap = -7; // sheet gap 28 s
  w.me.gap = 21;
  const calls = drive(tracker(), w, 50, 350);
  check('28 s with 4 laps left needs 7 s a lap: nothing said', calls.length === 0, calls.map((c) => c.detail).join(' | '));
  check('the limit is 1% of the lap, never under a second', maxGainSec(100) === 1 && maxGainSec(80) === 1 && Math.abs(maxGainSec(210) - 2.1) < 1e-9);
  const w2 = world({ lapsToRun: 20 });
  w2.rivals[2].avg = 99.2; // 0.8 a lap quicker than us, +0.4 for the gap = 1.2 needed
  const none = drive(tracker(), w2, 50, 250);
  check('a car pulling away at 0.8 a lap is out of reach too', none.length === 0, none.map((c) => c.detail).join(' | '));
}

console.log('\n5) The gap window');
{
  const near = world();
  near.rivals[2].ahead = 1.2;
  near.rivals[2].gap = 19.8;
  check('1.2 s is a fight, not a chase: silent at the default 1.5 s floor', drive(tracker(), near, 50, 250).length === 0);
  check('…and called when the driver lowers the floor to 1.2 (the tester\'s figure)', drive(tracker({ minGapSec: 1.2 }), near, 50, 250).length === 1);
  const far = world({ lapsToRun: 60 });
  far.rivals[2].ahead = 40;
  far.rivals[2].gap = -19;
  check('40 s is beyond the default 30 s ceiling', drive(tracker(), far, 50, 250).length === 0);
  const [c] = drive(tracker({ maxGapSec: 100 }), far, 50, 250);
  check('…and called with the window opened to 100 s', c && c.facts.gapSec === 40 && /^P3, 40 ahead\./.test(say(c)), c && say(c));
}

console.log('\n6) When it stays quiet');
{
  const quiet = (name, w, hook, t) => {
    const calls = drive(t || tracker(), w, 50, 350, hook);
    check(name, calls.length === 0, calls.map((c) => `${c.atSec}: ${c.detail}`).join(' | '));
  };
  quiet('switched off', world(), null, tracker({ mode: 'off' }));
  quiet('qualifying', world({ type: 'qualifying' }));
  quiet('practice', world({ type: 'practice' }));
  quiet('under a full-course yellow', world({ phase: 'fullCourseYellow', flag: 'yellow' }));
  quiet('a local yellow in any sector', world({ sectorFlags: ['green', 'yellow', 'green'] }));
  quiet('a red flag', world({ phase: 'redFlag', flag: 'red' }));
  quiet('before the start', world({ notStarted: true }));
  quiet('the flag is out (last lap)', world({ finalLap: true }));
  quiet('one lap to run', world({ lapsToRun: 1 }));
  quiet('"box this lap" is showing — this is the in-lap', world({ pitThisLap: true }));
  quiet('crossing the line in the pit lane', world(), (w, t) => { w.me.inPit = t % LAP > 95 || t % LAP < 5; });
  quiet('the car ahead is in the pits', world(), (w) => { w.rivals[2].inPit = true; });
  quiet('the car ahead has retired', world(), (w) => { w.rivals[2].retired = true; });
  quiet('we are leading the class', (() => { const w = world(); w.me.clsPos = 1; w.rivals[0].clsPos = 4; return w; })());
  quiet('our own pace is one lap old', (() => { const w = world(); w.me.avgLaps = 1; return w; })());
  quiet('the target has no pace yet', (() => { const w = world(); w.rivals[2].avg = UNKNOWN; return w; })());
  quiet('our average is carrying a spin (8% off our best)', (() => { const w = world(); w.me.avg = 107.5; return w; })());
  quiet('the camera is on another car', world({ focus: 4 }));

  // Lap 1 and the out-lap, from the grid.
  const start = world();
  const fromGrid = drive(tracker(), start, 0, 250);
  check('from the grid: nothing at the end of lap 1, the first call ends lap 2', fromGrid.length === 1 && fromGrid[0].atSec > 200, fromGrid.map((c) => c.atSec).join(','));
  const stop = world();
  const outLap = drive(tracker(), stop, 50, 550, (w, t) => { w.me.inPit = t > 300 && t < 320; w.pitPhase = w.me.inPit ? 'stopped' : 'none'; });
  check('a lap that began in the pit lane (the out-lap) is not called', !outLap.some((c) => c.atSec > 400 && c.atSec < 500) && outLap.some((c) => c.atSec > 500),
    outLap.map((c) => c.atSec).join(','));
  check('…nor is the in-lap crossing', !outLap.some((c) => c.atSec > 300 && c.atSec < 400));

  // A yellow that appears between the line and the call still kills it.
  const late = world();
  const lateCalls = drive(tracker(), late, 50, 250, (w, t) => { w.sectorFlags = t > 200.4 ? ['yellow', 'green', 'green'] : undefined; });
  check('a yellow out a second after the line: no call', lateCalls.length === 0);
}

console.log('\n7) A lapped target is never called');
{
  const w = world();
  w.me.exact = 1.4;
  w.me.gap = UNKNOWN;
  w.rivals[2].exact = 0.3; // 1.1 laps up the road
  w.rivals[2].gap = 13;
  check('1.1 laps apart (unfloored): silent', drive(tracker(), w, 50, 350).length === 0);
  // Both a lap down on the class leader but 8 s apart: floored counts would
  // read 1 and 1; the sheet has no seconds for either — see the line timing.
  const w2 = world();
  w2.me.exact = 1.31;
  w2.me.gap = UNKNOWN;
  w2.rivals[2].exact = 1.23;
  w2.rivals[2].gap = UNKNOWN;
  const [c] = drive(tracker(), w2, 50, 350);
  check('both lapped by the class leader, 8 s apart: timed at the line', c && c.facts.gapSource === 'line' && Math.abs(c.facts.gapSec - 8) <= 0.5, c && JSON.stringify(c.facts));
  check('…the leader, a lap up, is not offered in its place', c && c.target === 'ahead');
  // The line timing never pairs crossings of different laps.
  const w3 = world();
  w3.me.gap = UNKNOWN;
  w3.rivals[2].gap = UNKNOWN;
  w3.rivals[2].lapsExtra = 1; // a lap up, crossing 8 s before us
  check('a car a lap up crossing 8 s ahead is not "8 s ahead"', drive(tracker(), w3, 50, 350).length === 0);
  // A feed gap hides when the crossing really happened.
  const w4 = world();
  w4.me.gap = UNKNOWN;
  w4.rivals[2].gap = UNKNOWN;
  const t4 = tracker();
  drive(t4, w4, 50, 190);
  const after = drive(t4, w4, 196, 260); // the target crossed at 192, unseen
  check('a crossing hidden by a feed gap has no time: silent that lap', !after.some((c) => c.atSec < 260), after.map((c) => c.atSec).join(','));
}

console.log('\n8) Where the gap comes from');
{
  const w = world();
  w.me.gap = UNKNOWN;
  w.rivals[2].gap = UNKNOWN;
  w.me.overallGap = 95;
  w.rivals[2].overallGap = 86.5;
  const [c] = drive(tracker(), w, 50, 250);
  check('no class gap: the overall-leader gaps of two cars on the same lap', c && c.facts.gapSource === 'overall' && c.facts.gapSec === 8.5, c && JSON.stringify(c.facts));
  const single = world();
  for (const c2 of [single.me, ...single.rivals]) c2.cls = '';
  single.rivals = single.rivals.filter((r) => r.slotId !== 20);
  single.me.overallGap = 21;
  single.rivals[2].overallGap = 13;
  const [s] = drive(tracker(), single, 50, 250);
  check('a field with no classes uses overall positions', s && s.facts.targetPosition === 3 && s.facts.gapSec === 8 && s.facts.multiclass === false, s && JSON.stringify(s.facts));
}

console.log('\n9) Race length');
{
  const laps = world({ totalLaps: 30 });
  // Lap-limited: the Hypercar leader decides the flag. It has done 2 at the
  // call (crossing 60 s before us); 28 left at 90 s is 2520 s = 26 of our laps.
  const [c] = drive(tracker(), laps, 50, 250);
  check('lap-limited race: our laps to the flag come off the overall leader', c && c.facts.lapsLeft === 26 && c.facts.form === 'need', c && JSON.stringify(c.facts));
  const f = frameOf(laps, 201500);
  check('lapsLeft() agrees', lapsLeft(f, 100) === 26, lapsLeft(f, 100));
  const unknown = world({ timeRemainingSec: UNKNOWN });
  const [u] = drive(tracker(), unknown, 50, 250);
  check('race length unknown: the gap and the pace difference, no flag claim', u && u.facts.form === 'pace' && u.facts.lapsLeft === undefined, u && JSON.stringify(u.facts));
  check('…spoken', say(u) === 'P3, 8.0 ahead, matching your pace.', say(u));
  unknown.rivals[2].avg = 99.7;
  const [q] = drive(tracker(), unknown, 50, 250);
  check('…and when they are quicker it says so', say(q) === 'P3, 8.0 ahead, three tenths a lap quicker than you.', say(q));
}

console.log('\n10) Car ahead + class leader');
{
  const w = world({ lapsToRun: 40 });
  const calls = drive(tracker({ mode: 'both' }), w, 50, 550);
  check('the two targets take turns, the car ahead first', calls.map((c) => c.target).join(',') === 'ahead,leader,ahead,leader', calls.map((c) => c.target).join(','));
  const lead = calls[1];
  check('the leader call: 21 s, needs about half a second a lap', lead && lead.facts.isLeader === true && lead.facts.gapSec === 21 && lead.facts.form === 'need', lead && JSON.stringify(lead.facts));
  check('…spoken', lead && /^Class leader, 21 ahead\. You need 1 39\.5, half a second a lap quicker\.$/.test(say(lead)), lead && say(lead));
  const only = drive(tracker({ mode: 'ahead' }), world({ lapsToRun: 40 }), 50, 550);
  check('"Car ahead in class" never mentions the leader', only.every((c) => c.target === 'ahead') && only.length === 4);

  const p2 = world({ lapsToRun: 40 });
  p2.me.clsPos = 2;
  p2.me.gap = 6;
  p2.rivals[1].clsPos = 4;
  p2.rivals[1].gap = 21;
  p2.rivals[1].ahead = -15;
  p2.rivals[0].ahead = 6;
  const p2Calls = drive(tracker({ mode: 'both' }), p2, 50, 450);
  check('P2: the car ahead IS the leader — one line a lap, not two', p2Calls.length === 3 && p2Calls.every((c) => c.target === 'ahead' && c.facts.isLeader === true), p2Calls.map((c) => c.target).join(','));
  check('…and it is called the class leader', /^Class leader, 6\.0 ahead\./.test(say(p2Calls[0])), say(p2Calls[0]));

  // The car ahead is too close to call: the leader gets the lap.
  const fight = world({ lapsToRun: 40 });
  fight.rivals[2].ahead = 0.8;
  fight.rivals[2].gap = 20.2;
  const fc = drive(tracker({ mode: 'both' }), fight, 50, 350);
  check('in a fight with the car ahead: the leader call still comes', fc.length === 2 && fc.every((c) => c.target === 'leader'), fc.map((c) => c.target).join(','));
}

console.log('\n11) How often');
{
  const every2 = drive(new CatchPaceTracker(), world({ lapsToRun: 40 }), 50, 750);
  check('default: every second lap', every2.map((c) => Math.floor(c.atSec / 100)).join(',') === '2,4,6', every2.map((c) => Math.floor(c.atSec / 100)).join(','));
  const every3 = drive(new CatchPaceTracker({ everyLaps: 3 }), world({ lapsToRun: 40 }), 50, 950);
  check('every third lap', every3.map((c) => Math.floor(c.atSec / 100)).join(',') === '2,5,8', every3.map((c) => Math.floor(c.atSec / 100)).join(','));
  // A busy channel delays the call; a channel busy past the limit drops it.
  const held = drive(tracker(), world(), 50, 250, null, (t) => t > 208);
  check('a shut gate holds the call until it opens', held.length === 1 && held[0].atSec > 208 && held[0].atSec < 210, held.map((c) => c.atSec).join(','));
  const dropped = drive(tracker(), world(), 50, 290, null, (t) => t > 200 + MAX_WAIT_MS / 1000 + 1);
  check(`…and a call that cannot go out within ${MAX_WAIT_MS / 1000} s of the line is dropped`, dropped.length === 0, dropped.map((c) => c.atSec).join(','));
  const t = tracker();
  const first = drive(t, world(), 50, 250);
  t.setSettings({ mode: 'off' });
  const second = drive(t, world(), 250.5, 450);
  t.setSettings({ mode: 'ahead' });
  const third = drive(t, world(), 450.5, 650);
  check('switching it off and on mid-race takes effect at once', first.length === 1 && second.length === 0 && third.length === 2, `${first.length},${second.length},${third.length}`);
}

console.log('\n12) Words');
{
  check('per-lap margins', ['a few hundredths', 'a tenth', 'three tenths', 'half a second', 'nine tenths', 'a second', '1.3 seconds'].join('|') ===
    [0.03, 0.1, 0.34, 0.5, 0.9, 1.0, 1.3].map(speakablePerLap).join('|'), [0.03, 0.1, 0.34, 0.5, 0.9, 1.0, 1.3].map(speakablePerLap).join('|'));
  const base = { target: 'ahead', isLeader: false, targetPosition: 4, gapSec: 8.2, multiclass: true };
  const need = { ...base, form: 'need', needSec: 0.3, lapSec: 102.3, style: 'coach' };
  check('the brief\'s example', catchPaceSentence(need, 0, speakableLapTime) === 'P4, 8.2 ahead. You need 1 42.3, three tenths a lap quicker.', catchPaceSentence(need, 0, speakableLapTime));
  const info = { ...need, style: 'info' };
  check('info only: just the numbers', catchPaceSentence(info, 0, speakableLapTime) === 'P4 8.2 ahead. Pace needed 1 42.3, three tenths quicker.', catchPaceSentence(info, 0, speakableLapTime));
  const closing = { ...base, form: 'closing', catchLaps: 6, edgeSec: 0.2, style: 'info' };
  check('info only, closing', catchPaceSentence(closing, 0, speakableLapTime) === 'P4 8.2 ahead. Closing two tenths a lap, about 6 laps.', catchPaceSentence(closing, 0, speakableLapTime));
  check('a single-class field says "Leader"', /^Leader, 8\.2 ahead\./.test(catchPaceSentence({ ...need, isLeader: true, multiclass: false }, 0, speakableLapTime)));
  check('incomplete facts say nothing', catchPaceSentence({ ...need, lapSec: undefined }, 0) === null && catchPaceSentence({ form: 'need' }, 0) === null &&
    catchPaceSentence({ ...base, form: 'closing' }, 0) === null && catchPaceSentence({ ...base, form: 'nonsense' }, 0) === null);

  // Every wording, every form, both styles, awkward numbers: ≤ 14 spoken words.
  const long = [];
  let lines = 0;
  for (const style of ['coach', 'info']) {
    for (const who of [{ isLeader: false, targetPosition: 14 }, { isLeader: true, targetPosition: 1, multiclass: true }, { isLeader: true, targetPosition: 1, multiclass: false }]) {
      for (const gapSec of [1.5, 8.2, 19.9, 21.4, 100]) {
        const forms = [
          ...[0.03, 0.1, 0.3, 0.5, 1, 1.3, 2.1].map((needSec) => ({ form: 'need', needSec, lapSec: 222.3 })),
          { form: 'need', needSec: 0.5, lapSec: 58.3 },
          ...[1, 6, 30].map((catchLaps) => ({ form: 'closing', catchLaps, edgeSec: 0.5 })),
          ...[-1.3, -0.5, 0, 0.5].map((edgeSec) => ({ form: 'pace', edgeSec })),
        ];
        for (const f of forms) {
          for (let v = 0; v < 6; v++) {
            const text = catchPaceSentence({ target: 'ahead', gapSec, style, multiclass: true, ...who, ...f }, v, speakableLapTime);
            if (!text) { long.push(`NULL ${JSON.stringify(f)}`); continue; }
            lines++;
            if (phrases.lineTooLong(text)) long.push(`${phrases.spokenWordCount(text)}: ${text}`);
            if (/undefined|NaN|null/.test(text)) long.push(`BAD: ${text}`);
          }
        }
      }
    }
  }
  check(`${lines} lines, none over ${phrases.MAX_SPOKEN_WORDS} words, none with a hole in it`, long.length === 0, long.slice(0, 6).join(' || ') || 'all short');
}

console.log('\n13) Through the real gates and phrasebook');
{
  const runTriggers = (config, w, toSec, hook) => {
    const trig = new EngineerTriggers(config);
    const cues = [];
    for (let t = 50_000; t <= toSec * 1000; t += STEP) {
      if (hook) hook(w, t / 1000);
      const f = frameOf(w, t);
      const cue = trig.update(f, t);
      if (cue) cues.push({ cue, frame: f, atSec: t / 1000 });
    }
    return { trig, cues };
  };
  const off = runTriggers({}, world(), 450);
  check('a bare EngineerTriggers() never makes the call (replay tools keep their radio)', !off.cues.some((c) => c.cue.triggers.some((t) => t.kind === 'catchPace')));
  const on = runTriggers({ catchPace: { ...DEFAULT_CATCH_PACE, everyLaps: 1 } }, world(), 450);
  const mine = on.cues.filter((c) => c.cue.kind === 'catchPace');
  check('with the setting on: one cue a lap, from the first whole lap', mine.length === 3, mine.map((c) => c.atSec).join(','));
  const text = mine[0] && phrases.phraseForCue(mine[0].cue, mine[0].frame, 0);
  check('the phrasebook speaks it', text === 'P3, 8.0 ahead. You need 1 39.6, four tenths a lap quicker.', text);
  check('…the same in every Mature radio tone (it is not a mistake to roast)', mine[0] && ['banter', 'savage'].every((tone) => phrases.phraseForCue(mine[0].cue, mine[0].frame, 0, tone) === text));
  check('it reaches the driver a few seconds after the line', mine[0] && mine[0].atSec - 200 < 4, mine[0] && mine[0].atSec - 200);
  const quali = runTriggers({ catchPace: { ...DEFAULT_CATCH_PACE, everyLaps: 1 } }, world({ type: 'qualifying' }), 450);
  check('never in qualifying', !quali.cues.some((c) => c.cue.triggers.some((t) => t.kind === 'catchPace')));

  // A personal best lands on the same crossing: one cue, and catch pace leads it.
  const pb = world();
  const withPb = runTriggers({ catchPace: { ...DEFAULT_CATCH_PACE, everyLaps: 1 } }, pb, 250, (w, t) => { if (t >= 200) w.me.best = 99.0; });
  const both = withPb.cues.find((c) => c.cue.triggers.some((t) => t.kind === 'catchPace'));
  check('a fastest lap at the same crossing: the catch-pace line leads the cue', !!both && both.cue.kind === 'catchPace', both ? both.cue.triggers.map((t) => t.kind).join('+') : withPb.cues.map((c) => c.cue.kind).join(','));

  // Live settings.
  const live = new EngineerTriggers({ catchPace: { mode: 'off' } });
  let said = 0;
  const lw = world();
  for (let t = 50_000; t <= 450_000; t += STEP) {
    if (t === 250_000) live.setCatchPace({ mode: 'ahead', everyLaps: 1 });
    const cue = live.update(frameOf(lw, t), t);
    if (cue && cue.kind === 'catchPace') said++;
  }
  check('setCatchPace() turns it on mid-session', said === 2, said);

  check('priority: above the fastest laps and position changes, below fuel and the pit window',
    TRIGGER_PRIORITY.catchPace > TRIGGER_PRIORITY.fastestLapSelf && TRIGGER_PRIORITY.catchPace > TRIGGER_PRIORITY.positionChange &&
      TRIGGER_PRIORITY.catchPace < TRIGGER_PRIORITY.pitWindowOpen && TRIGGER_PRIORITY.catchPace < TRIGGER_PRIORITY.fuelWindow);
  check('essential on the readouts dial (it has its own switch)', TRIGGER_TIERS.catchPace === 'essential');
  check('normal urgency: waits for a straight, muted by "keep quiet"', gate.urgencyOf('catchPace') === 'normal' &&
    Object.prototype.hasOwnProperty.call(gate.KIND_URGENCY, 'catchPace') && !gate.breaksQuiet('catchPace'));
}

console.log('\n14) Settings');
{
  const D = DEFAULT_ENGINEER_SETTINGS;
  check('defaults: car ahead in class, 1.5–30 s, engineer wording, every 2 laps',
    D.catchPace === 'ahead' && D.catchPaceMinGap === 1.5 && D.catchPaceMaxGap === 30 && D.catchPaceStyle === 'coach' && D.catchPaceEveryLaps === 2);
  check('…the same defaults as the trigger layer', JSON.stringify(catchPaceSettingsOf({})) === JSON.stringify({ ...DEFAULT_CATCH_PACE }),
    JSON.stringify(catchPaceSettingsOf({})));
  check('the lists and limits match catchPace.ts',
    CATCH_PACE_MODES.join() === tsCatch.CATCH_PACE_MODES.join() && CATCH_PACE_STYLES.join() === tsCatch.CATCH_PACE_STYLES.join() &&
      CATCH_PACE_EVERY_LAPS.join() === tsCatch.CATCH_PACE_EVERY_LAPS.join() &&
      CATCH_PACE_GAP_LIMITS.minLo === tsCatch.GAP_MIN_FLOOR_SEC && CATCH_PACE_GAP_LIMITS.minHi === tsCatch.GAP_MIN_CEIL_SEC &&
      CATCH_PACE_GAP_LIMITS.maxLo === tsCatch.GAP_MAX_FLOOR_SEC && CATCH_PACE_GAP_LIMITS.maxHi === tsCatch.GAP_MAX_CEIL_SEC);
  const older = sanitizeEngineer({ readouts: 'standard', volume: 80 });
  check('settings saved by an older version gain the defaults', older.catchPace === 'ahead' && older.catchPaceMinGap === 1.5 && older.catchPaceMaxGap === 30 && older.readouts === 'standard');
  const set = sanitizeEngineer({ catchPace: 'both', catchPaceMinGap: 1.2, catchPaceMaxGap: 100, catchPaceStyle: 'info', catchPaceEveryLaps: 1 });
  check('the tester\'s window (1.2 to 100 s) survives', set.catchPace === 'both' && set.catchPaceMinGap === 1.2 && set.catchPaceMaxGap === 100 && set.catchPaceStyle === 'info' && set.catchPaceEveryLaps === 1);
  const junk = sanitizeEngineer({ catchPace: 'loud', catchPaceMinGap: 'abc', catchPaceMaxGap: null, catchPaceStyle: 7, catchPaceEveryLaps: 9 }, set);
  check('junk keeps what was saved before', JSON.stringify([junk.catchPace, junk.catchPaceMinGap, junk.catchPaceMaxGap, junk.catchPaceStyle, junk.catchPaceEveryLaps]) === JSON.stringify(['both', 1.2, 100, 'info', 1]),
    JSON.stringify(junk));
  const clamp = sanitizeEngineer({ catchPaceMinGap: 0.2, catchPaceMaxGap: 500 });
  check('out-of-range numbers are clamped (1 to 100 s)', clamp.catchPaceMinGap === 1 && clamp.catchPaceMaxGap === 100);
  const flipped = sanitizeEngineer({ catchPaceMinGap: 12, catchPaceMaxGap: 5 });
  check('a window the wrong way round is righted', flipped.catchPaceMinGap === 12 && flipped.catchPaceMaxGap === 13, `${flipped.catchPaceMinGap}-${flipped.catchPaceMaxGap}`);
  // A partial save (one field from the panel) must not disturb the others.
  const merged = sanitizeEngineer({ ...set, catchPaceMaxGap: 45 }, set);
  check('saving one field leaves the rest', merged.catchPace === 'both' && merged.catchPaceMinGap === 1.2 && merged.catchPaceMaxGap === 45 && merged.catchPaceStyle === 'info');
  const n = normalizeCatchPace({ mode: 'both', minGapSec: '2.26', maxGapSec: 1, everyLaps: '3', style: 'x' });
  check('normalizeCatchPace(): the same rules on the trigger side', n.mode === 'both' && n.minGapSec === 2.3 && n.maxGapSec === 3.3 && n.everyLaps === 3 && n.style === 'coach', JSON.stringify(n));
}

console.log('\n15) Pace is the car\'s own clean laps');
{
  check('cleanPace(): the mean of the laps within 3% of the quickest', Math.abs(cleanPace([100.4, 109, 100]) - 100.2) < 1e-9 && cleanPace([100]) === null && cleanPace([100, 104]) === null && cleanPace([]) === null);
  check('sheetPace(): the sheet average needs three laps and to be near the best',
    sheetPace({ avg5Sec: 100, avg5Laps: 3, bestLapSec: 99 }) === 100 && sheetPace({ avg5Sec: 100, avg5Laps: 2, bestLapSec: 99 }) === null &&
      sheetPace({ avg5Sec: 103, avg5Laps: 5, bestLapSec: 99 }) === null && sheetPace({ bestLapSec: 99 }) === null && sheetPace(undefined) === null);

  /** A race from the grid with no sheet averages: only what the tracker watched. */
  const watched = (mine, theirs) => {
    const w = world();
    for (const c of [w.me, ...w.rivals]) c.noSheet = true;
    w.me.times = mine;
    w.rivals[2].times = theirs || ((n) => 100.3 + n * 0.001);
    return w;
  };
  const steady = (n) => 100 + n * 0.001;
  const a = drive(tracker(), watched(steady), 0, 450);
  check('from the grid: lap 1 is not pace — the first call ends lap 3 (two clean laps)', a.length === 2 && a[0].atSec > 300 && a[0].atSec < 305, a.map((c) => c.atSec).join(','));
  check('…on our pace and theirs as watched: 0.3 quicker than them, 0.1 still to find', a[0] && a[0].facts.edgeSec === 0.3 && a[0].facts.needSec === 0.1 && Math.abs(a[0].facts.myPaceSec - 100) < 0.01,
    a[0] && JSON.stringify(a[0].facts));

  const spun = drive(tracker(), watched((n) => (n === 4 ? 109 : steady(n))), 0, 650);
  const afterSpin = spun.filter((c) => c.atSec > 400);
  check('a spin lap (+9 s) is left out of the pace, not averaged into it', afterSpin.length === 3 && afterSpin.every((c) => Math.abs(c.facts.myPaceSec - 100) < 0.01 && c.facts.needSec === 0.1),
    afterSpin.map((c) => `${c.facts.myPaceSec}/${c.facts.needSec}`).join(' '));

  const slowTarget = drive(tracker(), watched(steady, (n) => (n === 3 ? 131 : 100.3 + n * 0.001)), 0, 550, (w, t) => { w.rivals[2].inPit = t > 250 && t < 270; });
  const later = slowTarget.filter((c) => c.atSec > 400);
  check('the target\'s pit lap (2:11) is not its pace', later.length === 2 && later.every((c) => c.facts.edgeSec === 0.3), later.map((c) => c.facts.edgeSec).join(','));

  const erratic = drive(tracker(), watched((n) => (n === 3 ? 104 : steady(n))), 0, 450);
  check('two laps 4% apart are not a pace yet: silent until a third agrees', erratic.length === 1 && erratic[0].atSec > 400, erratic.map((c) => c.atSec).join(','));

  // Attached mid-race: the sheet average stands in until two laps are watched.
  const mid = world();
  mid.me.times = (n) => 99 + n * 0.001; // the tracker's own read will say 99.0
  mid.me.best = 98.9;
  mid.rivals[2].times = (n) => 100 + n * 0.001;
  const m = drive(tracker(), mid, 50, 450);
  check('attached mid-race: the first call uses the sheet average (100.0)', m[0] && m[0].atSec < 205 && m[0].facts.myPaceSec === 100, m[0] && JSON.stringify(m[0].facts));
  check('…and the watched laps (99.0) take over once there are two', m[1] && Math.abs(m[1].facts.myPaceSec - 99) < 0.01 && m[1].facts.form === 'closing', m[1] && JSON.stringify(m[1].facts));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
