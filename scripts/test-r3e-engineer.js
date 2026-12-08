/**
 * The race engineer on RaceRoom, checked against REAL captures (plain node, run
 * with `npm run test:r3e-engineer` after a build).
 *
 * Every fixture is a window of the 2026-12-08 ranked race at Imola (anonymised
 * by scripts/make-r3e-fixture.js), replayed through the R3E provider and the
 * engineer's trigger engine exactly as the app runs them:
 *
 *  1. r3e-start — lights out with a jumped start: the start, the drive-through
 *     "for a jumped start", and incident points rising (+4, +4: contact).
 *  2. r3e-slowdown / r3e-mid / r3e-dtserve — a slow-down for cutting named as
 *     a slow-down (not the pending drive-through), served with the
 *     drive-through still owed; cut warnings with the running total; the
 *     drive-through served at the lane exit.
 *  3. r3e-white — flags.white pulses WITH a yellow mid-race: no last-lap call.
 *  4. r3e-lastlap / r3e-finish — the last lap called at the line from the
 *     clock, once; the flag, once; no "served" when the flag blanks the block.
 *  5. finalLapNow on synthetic standings; a ranked flag with the projected
 *     rating; the phrase-list answers on RaceRoom frames; the UI gates.
 *
 * Set APEX_R3E_CAPTURE=<cap.bin> to also replay the full raw capture.
 * `--log` prints every call with its time.
 */
const fs = require('fs');
const path = require('path');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { R3eCaptureSource } = dist('r3e/captureSource.js');
const { R3eData, parseR3eData } = dist('r3e/r3eData.js');
const { R3eProvider } = dist('r3e/r3eProvider.js');
const { r3eNum } = dist('r3e/r3eMem.js');
const { finalLapNow } = dist('r3e/r3eRaceControl.js');
const { R3eEngineerCalls } = dist('r3eEngineerCalls.js');
const { R3E_UNAVAILABLE_INTENTS } = dist('r3eEngineerAnswers.js');
const { EngineerTriggers } = dist('triggers.js');
const { phraseForCue, spokenWordCount, MAX_SPOKEN_WORDS } = dist('engineerPhrases.js');
const { EngineerCommands, COMMAND_INTENTS } = dist('engineerCommands.js');

const LOG = process.argv.includes('--log');
let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};
const fx = (name) => path.join(__dirname, 'fixtures', `r3e-${name}.bin.gz`);

function testData() {
  const d = new R3eData();
  d.setTables(
    parseR3eData({
      classes: { 1710: { Id: 1710, Name: 'Super Touring', PerformanceIndex: 353 } },
      tracks: { 1849: { Id: 1849, Name: 'Imola' } },
      layouts: { 1850: { Id: 1850, Name: 'Grand Prix', Track: 1849 } },
      cars: {},
      manufacturers: {},
    }),
  );
  return d;
}

/**
 * Replay a capture through a fresh provider + trigger engine. `onFrame(frame,
 * buf, t)` sees (and may amend) every frame before the triggers do.
 */
function replay(file, onFrame) {
  const src = new R3eCaptureSource(file);
  const p = new R3eProvider({ verbose: false }, { source: src, data: testData() });
  const log = console.log;
  console.log = () => {};
  p.start();
  console.log = log;
  const trig = new EngineerTriggers();
  const calls = [];
  const frames = [];
  let t0 = null;
  while (!src.done()) {
    const now = src.wallMsAt(src.index + 1);
    const f = p.poll(now, 100);
    if (t0 === null) t0 = now;
    const t = (now - t0) / 1000;
    const buf = src.index >= 0 ? src.recordAt(src.index) : null;
    if (onFrame) onFrame(f, buf, t);
    frames.push(f);
    const cue = trig.update(f, now);
    if (!cue) continue;
    const call = {
      t: Math.round(t * 10) / 10,
      session: f.session.type,
      kind: cue.kind,
      kinds: cue.triggers.map((x) => x.kind),
      byKind: Object.fromEntries(cue.triggers.map((x) => [x.kind, x.facts])),
      text: phraseForCue(cue, f, 0) || '',
    };
    calls.push(call);
    if (LOG) console.log(`        ${String(call.t).padStart(7)} [${call.session}] ${call.kinds.join('+')}: ${call.text}`);
  }
  p.stop();
  return { calls, frames };
}
const has = (calls, kind) => calls.filter((c) => c.kinds.includes(kind));
const lead = (calls, kind) => calls.filter((c) => c.kind === kind);

/* -------------------------------------------------------------------------- */
console.log('\n1) lights out with a jumped start (r3e-start)');
{
  const { calls, frames } = replay(fx('start'));
  const rcFrames = frames.filter((f) => f.r3e && f.r3e.raceControl);
  check('the race-control block rides on our own car', rcFrames.length > 0, `${rcFrames.length}/${frames.length}`);
  check('the start lights count 1..5 then out', [1, 2, 3, 4, 5, 6].every((n) => rcFrames.some((f) => f.r3e.raceControl.startLights === n)));
  const start = has(calls, 'raceStart');
  check('the race start fires once', start.length === 1, calls.map((c) => c.kinds.join('+')).join(','));
  const pen = has(calls, 'penalty');
  const dt = pen[0] && pen[0].byKind.penalty;
  check('a drive-through is issued at the green, for a jumped start', !!dt && dt.penalty === 'driveThrough' && dt.reason === 'falseStart', JSON.stringify(dt));
  check('…and is said that way', pen[0] && /Drive-through for a jumped start/.test(pen[0].text), pen[0] && pen[0].text);
  const inc = has(calls, 'r3eIncident').map((c) => c.byKind.r3eIncident);
  check('incident points rise: 4 then 8 of 30', inc.length >= 2 && inc[0].points === 4 && inc[1].points === 8 && inc[0].pointsLimit === 30, inc.map((f) => f.points).join(','));
  check('…each +4 with no cut is contact', inc.slice(0, 2).every((f) => f.added === 4 && f.type === 'contact' && !f.cut));
  check('…said in incident points', /4 of 30 points/.test(has(calls, 'r3eIncident')[0].text), has(calls, 'r3eIncident')[0].text);
  check('no LMU track-limits wording on RaceRoom', has(calls, 'trackLimits').length === 0);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) slow-downs, cut warnings and serving (r3e-slowdown, r3e-mid, r3e-dtserve)');
{
  const sd = replay(fx('slowdown')).calls;
  const p = has(sd, 'penalty')[0];
  const f = p && p.byKind.penalty;
  check('a slow-down is issued while the drive-through is still owed', !!f && f.penalty === 'slowDown' && f.reason === 'cutTrack' && f.outstanding === 2, JSON.stringify(f));
  check('…named a slow-down (not the drive-through), with the second to give back', p && /Slow-down for cutting — give back a second/.test(p.text) && !/drive-through/i.test(p.text), p && p.text);

  // The Track Limits widget's penalty line: the seconds still to give back, both
  // penalties named, no "2×" count (it read "2× DRIVE THROUGH" before).
  const tls = [];
  replay(fx('slowdown'), (fr) => { const tl = fr.player && fr.player.trackLimits; if (tl && tl.penalties === 2) tls.push(tl); });
  const both = tls.filter((tl) => /^GIVE BACK \d\.\ds \+ DT$/.test(tl.penaltyType || ''));
  check('Track Limits: "GIVE BACK n.ns + DT" while both are owed', both.length > 0 && both.every((tl) => tl.penaltyTypeComplete === true), tls.slice(0, 3).map((tl) => tl.penaltyType).join(' | '));
  const client = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'client.js'), 'utf8');
  const fn = client.slice(client.indexOf('function penaltyLabel'), client.indexOf('/* penalty-badge:begin'));
  const penaltyLabel = new Function('penaltyText', fn + '; return penaltyLabel;')((n) => n + ' PENS');
  check('…shown as it is, with no "2×" in front', both.length > 0 && penaltyLabel(both[0], 2) === both[0].penaltyType, both.length ? penaltyLabel(both[0], 2) : 'none');
  check('…while two of one kind keep their count', penaltyLabel({ penaltyType: 'DRIVE THROUGH' }, 2) === '2× DRIVE THROUGH');

  const mid = replay(fx('mid')).calls;
  const served = has(mid, 'penaltyServed')[0];
  const sf = served && served.byKind.penaltyServed;
  check('the slow-down served, the drive-through still to serve', !!sf && sf.penalty === 'slowDown' && sf.stillToServe === 'driveThrough', JSON.stringify(sf));
  check('…said so', served && /slow-down cleared/.test(served.text) && /Drive-through still to serve/.test(served.text), served && served.text);
  const cuts = has(mid, 'r3eIncident').map((c) => c.byKind.r3eIncident);
  check('cut warnings: +1 with the running total', cuts.length >= 1 && cuts.every((c) => c.cut === true && c.added === 1 && c.cuts > 0), JSON.stringify(cuts));
  check('…said as a cut warning', has(mid, 'r3eIncident').every((c) => /^Cut warning|cut warning/.test(c.text)), has(mid, 'r3eIncident').map((c) => c.text).join(' | '));
  const gaps = has(mid, 'r3eIncident').map((c) => c.t);
  check('…at most one plain cut call every 45 s', gaps.every((t, i) => i === 0 || t - gaps[i - 1] >= 45), gaps.join(','));

  const dt = replay(fx('dtserve')).calls;
  const ds = has(dt, 'penaltyServed')[0];
  check('the drive-through served at the lane exit, nothing left', ds && ds.byKind.penaltyServed.penalty === 'driveThrough' && ds.byKind.penaltyServed.outstanding === 0, ds && ds.text);
}

/* -------------------------------------------------------------------------- */
console.log('\n2b) running up to the limit: 20 → 21 → 25 → 29 → 30 = DQ (r3e-limit, 2026-12-08 race 2)');
{
  // A cut call, then +4 and +4 inside its 8 s cooldown: both used to be
  // DROPPED, so the radio's last word before the DQ was "21 of 30".
  const lim = replay(fx('limit')).calls;
  const inc = has(lim, 'r3eIncident').map((c) => c.byKind.r3eIncident);
  const at29 = inc.find((f) => f.points === 29);
  check('29 of 30 is called (held through the cooldown, not dropped)', !!at29, JSON.stringify(inc));
  check('…as the merged rise since the last call, with the last-points warning', !!at29 && at29.added === 8 && at29.warn === 'last' && at29.left === 1, JSON.stringify(at29));
  const c29 = has(lim, 'r3eIncident').find((c) => c.byKind.r3eIncident.points === 29);
  check('…said before the DQ', !!c29 && /29 of 30/.test(c29.text) && has(lim, 'penalty').every((x) => x.t > c29.t), c29 && c29.text);
  const dq = has(lim, 'penalty').find((c) => /DQ/.test(c.text));
  check('the DQ at 30 points is called', !!dq && /30 incident points/.test(dq.text), dq && dq.text);
}

console.log('\n3) flags.white pulsing with a yellow mid-race (r3e-white)');
{
  let white = 0;
  let latched = 0;
  const { calls } = replay(fx('white'), (f, buf) => {
    if (buf && r3eNum(buf, 'flags.white') === 1) white++;
    if (f.r3e && f.r3e.raceControl && f.r3e.raceControl.finalLap) latched++;
  });
  check('the fixture really has the white flag up', white > 0, `${white} frames`);
  check('…with ten minutes still on the clock: not the last lap', latched === 0);
  check('no last-lap call during the pulse', has(calls, 'finalLap').length === 0, calls.map((c) => c.kinds.join('+')).join(','));
  const y = has(calls, 'sectorYellow')[0];
  check('the yellow says how far up the road', y && y.byKind.sectorYellow.aheadM > 0 && /metres up the road/.test(y.text), y && y.text);
}

/* -------------------------------------------------------------------------- */
console.log('\n4) the last lap and the flag (r3e-lastlap, r3e-finish)');
{
  const { calls } = replay(fx('lastlap'));
  const fl = has(calls, 'finalLap');
  check('the last lap is called once, at the line', fl.length === 1 && fl[0].byKind.finalLap.sim === 'r3e', calls.map((c) => c.kinds.join('+')).join(','));
  check('…without claiming a white flag or the chequer', fl[0] && /Last lap/.test(fl[0].text) && !/white|chequer/i.test(fl[0].text), fl[0] && fl[0].text);

  const fin = replay(fx('finish')).calls;
  check('the flag is called once', has(fin, 'checkered').length === 1, fin.map((c) => c.kinds.join('+')).join(','));
  check('no "served" when the flag blanks the penalty block', has(fin, 'penaltyServed').length === 0);
  check('no second last-lap call at the flag', has(fin, 'finalLap').length === 0);

  // Ranked: the projected rating and reputation ride the flag call.
  const ranked = replay(fx('finish'), (f) => {
    if (!f.r3e) return;
    f.r3e.ranked = true;
    const me = f.standings.find((s) => s.isOwn) || f.standings.find((s) => s.isPlayer);
    if (me) {
      me.r3eRatingDelta = -12.4;
      me.r3eReputationDelta = 1.27;
    }
  }).calls;
  const ck = has(ranked, 'checkered')[0];
  check('a ranked flag carries the projected rating change', ck && ck.byKind.checkered.ratingDelta === -12 && ck.byKind.checkered.reputationDelta === 1.3, ck && JSON.stringify(ck.byKind.checkered));
  check('…and says it', ck && /Projected rating minus 12, rep plus 1\.3/.test(ck.text), ck && ck.text);

  const q = replay(fx('quali')).calls;
  check('qualifying: no incident or penalty calls', has(q, 'r3eIncident').length === 0 && has(q, 'penalty').length === 0, q.map((c) => c.kinds.join('+')).join(','));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) finalLapNow');
{
  const car = (o) => Object.assign({ isPlayer: false, lapsCompleted: 5, lapFraction: 0.5, lastLapSec: 100, bestLapSec: 99 }, o);
  const base = { lengthFormat: 0, totalLaps: 0, timeRemainingSec: 300, leaderCrossedSinceExpiry: false, refLapSec: 100 };
  // Timed: the leader at half-lap, 30 s left → he crosses at 50 s with the clock out; one more lap.
  check('timed: the leader with the clock about to run out is on his last lap',
    finalLapNow({ ...base, timeRemainingSec: 30, standings: [car({ isPlayer: true })] }));
  check('timed: five minutes left is not the last lap', !finalLapNow({ ...base, standings: [car({ isPlayer: true })] }));
  // Us just past the line, the leader 60 s from finishing his last lap: we can't lap again.
  const leaderLast = car({ lapFraction: 0.4 });
  check('timed: we are on our last lap when the leader finishes before we return',
    finalLapNow({ ...base, timeRemainingSec: 10, standings: [leaderLast, car({ isPlayer: true, lapFraction: 0.01 })] }));
  check('timed: but not when we reach the line first',
    !finalLapNow({ ...base, timeRemainingSec: 10, standings: [car({ lapFraction: 0.05 }), car({ isPlayer: true, lapFraction: 0.9 })] }));
  check('laps: lap 10 of 10 is the last', finalLapNow({ ...base, lengthFormat: 1, totalLaps: 10, standings: [car({ isPlayer: true, lapsCompleted: 9 })] }));
  check('laps: lap 9 of 10 is not', !finalLapNow({ ...base, lengthFormat: 1, totalLaps: 10, standings: [car({ isPlayer: true, lapsCompleted: 8 })] }));
  check('time + lap: the clock out is not yet the last lap',
    !finalLapNow({ ...base, lengthFormat: 2, timeRemainingSec: 0, standings: [car({ isPlayer: true })] }));
  check('time + lap: the leader across after the clock: it is',
    finalLapNow({ ...base, lengthFormat: 2, timeRemainingSec: 0, leaderCrossedSinceExpiry: true, standings: [car({ isPlayer: true })] }));
  check('no lap fraction: no guess', !finalLapNow({ ...base, timeRemainingSec: 10, standings: [car({ isPlayer: true, lapFraction: undefined })] }));
}

/* -------------------------------------------------------------------------- */
console.log('\n6) the calls module alone (synthetic race-control blocks)');
{
  const rc = (o) => Object.assign({
    yellow: false, yellowCausedIt: false, yellowPositionsGained: 0, closestYellowM: -1, blue: false, black: false, checkered: false,
    warning: 'none', pending: [], numPenalties: 0, incidentPoints: 0, maxIncidentPoints: 30, cutWarnings: 0, finishStatus: 'none',
    finalLap: false, finalLapAtFraction: -1, startLights: 6, inPitlane: false, gameDriving: true, fuelUse: 1, tyreWear: 1, tc: 0, abs: 0,
  }, o);
  const frame = (r, extra) => Object.assign({
    source: 'r3e', session: { type: 'race', phase: 'green' }, standings: [{ isPlayer: true, isOwn: true, position: 4 }],
    relative: [], player: { position: 4, finished: false }, r3e: { ranked: false, raceControl: r },
  }, extra || {});
  const run = (seq) => {
    const c = new R3eEngineerCalls();
    const offered = [];
    const host = { offer: (kind, at, d, facts) => (offered.push({ kind, at, facts }), true), cooling: () => false };
    c.observe(frame(seq[0][1]));
    for (const [at, r, extra] of seq) c.detect(frame(r, extra), at, host);
    return offered;
  };
  const dq = run([[0, rc({ incidentPoints: 28 })], [100, rc({ incidentPoints: 31, finishStatus: 'dq', dqReason: 'excessiveCutting' })], [5000, rc({ incidentPoints: 35, finishStatus: 'dq' })]]);
  check('a DQ is one penalty call with its reason, and nothing after', dq.length === 1 && dq[0].facts.flag === 'dq' && dq[0].facts.reason === 'excessiveCutting', JSON.stringify(dq));
  const blk = run([[0, rc()], [100, rc({ black: true })], [9000, rc({ black: false })]]);
  check('the black flag, then cleared', blk.map((o) => `${o.kind}:${o.facts.flag}`).join() === 'penalty:black,penaltyServed:black', JSON.stringify(blk));
  const warn = run([[0, rc()], [100, rc({ warning: 'blueFlag' })], [200, rc({ warning: 'cut' })], [300, rc({ warning: 'wrongWay' })]]);
  check('black-and-white warnings: blue flags and wrong way, not cuts', warn.map((o) => o.facts.warning).join() === 'blueFlag,wrongWay', JSON.stringify(warn));
  const blue = run([[0, rc()], [100, rc({ blue: true }), { relative: [{ isPlayer: false, driverName: 'Driver 9', relativeGapSec: -0.8, lapsDifference: 1 }] }]]);
  check('the blue flag names the car behind', blue.length === 1 && blue[0].kind === 'yieldTo' && blue[0].facts.blueFlag && blue[0].facts.name === 'Driver 9', JSON.stringify(blue));
  const yg = run([[0, rc()], [100, rc({ yellowPositionsGained: 1 })]]);
  check('a place gained under yellow: give it back', yg.length === 1 && yg[0].facts.flag === 'yellowGain' && yg[0].facts.places === 1);
  const near = run([[0, rc({ incidentPoints: 20, cutWarnings: 5 })], [100, rc({ incidentPoints: 21, cutWarnings: 6 })], [3000, rc({ incidentPoints: 21, cutWarnings: 6 })]]);
  check('crossing 70 % of the limit carries the warning', near.length === 1 && near[0].facts.warn === 'near' && near[0].facts.left === 9, JSON.stringify(near));
  const last = run([[0, rc({ incidentPoints: 24 })], [100, rc({ incidentPoints: 28 })], [3000, rc({ incidentPoints: 28 })]]);
  check('crossing 90 %: the last warning', last.length === 1 && last[0].facts.warn === 'last', JSON.stringify(last));
  const offline = run([[0, rc({ incidentPoints: -1, maxIncidentPoints: -1, cutWarnings: 0 })], [100, rc({ incidentPoints: -1, maxIncidentPoints: -1, cutWarnings: 1 })], [3000, rc({ incidentPoints: -1, maxIncidentPoints: -1, cutWarnings: 1 })]]);
  check('no incident points (offline): cut warnings still counted', offline.length === 1 && offline[0].facts.cut === true && offline[0].facts.cuts === 1 && offline[0].facts.points === undefined, JSON.stringify(offline));
  const late = run([[0, rc()], [100, rc({ finalLap: true, finalLapAtFraction: 0.7 })]]);
  check('a last lap established late in the lap is not called', late.length === 0);
  const notRace = run([[0, rc()], [100, rc({ incidentPoints: 1, cutWarnings: 1 }), { session: { type: 'practice', phase: 'green' } }], [3000, rc({ incidentPoints: 1, cutWarnings: 1 }), { session: { type: 'practice', phase: 'green' } }]]);
  check('practice: a cut is not called (the lap call says deleted)', notRace.length === 0);
}

/* -------------------------------------------------------------------------- */
console.log('\n7) phrase-list answers on RaceRoom frames');
{
  let pendingFrame = null;
  let midLast = null;
  replay(fx('mid'), (f) => {
    const r = f.r3e && f.r3e.raceControl;
    if (r) midLast = f;
    if (r && r.pending.length === 1 && r.pending[0].kind === 'driveThrough' && !pendingFrame) pendingFrame = f;
  });
  let lastFrame = null;
  replay(fx('finish'), (f) => {
    if (f.r3e && f.r3e.raceControl) lastFrame = f;
  });
  const ask = (f, intent) => {
    const c = new EngineerCommands();
    c.update(f);
    return c.answer(intent);
  };
  check('a mid-race frame with the drive-through owed', !!pendingFrame);
  if (pendingFrame) {
    const tl = ask(pendingFrame, 'trackLimits');
    check('"track limits": incident points of the limit, cuts, the drive-through', tl.ok && /Incident points — \d+ of 30/.test(tl.text) && /cut warnings?/.test(tl.text) && /drive-through to serve/i.test(tl.text), tl.text);
    const en = ask(pendingFrame, 'energy');
    check('virtual energy: refused, naming the sim', !en.ok && /RaceRoom/.test(en.text), en.text);
    const bb = ask(pendingFrame, 'brakeBias');
    check('brake bias: refused (the field is ambiguous)', !bb.ok && /RaceRoom/.test(bb.text), bb.text);
    const dmg = ask(pendingFrame, 'damage');
    check('damage answers from the health figures', dmg.ok && /damage|clean/i.test(dmg.text), dmg.text);
    const fuel = ask(pendingFrame, 'fuel');
    check('fuel answers', typeof fuel.text === 'string' && fuel.text.length > 0, fuel.text);
    const pos = ask(pendingFrame, 'position');
    check('position answers', pos.ok, pos.text);
    const gap = ask(pendingFrame, 'gapAhead');
    check('gap ahead answers', gap.ok, gap.text);
    // A lap later (the window starts on lap 0).
    const sec = midLast && ask(midLast, 'sectors');
    check('sector times answer after a lap (RaceRoom publishes them)', !!sec && sec.ok, sec && sec.text);
    const fl = ask(pendingFrame, 'flags');
    check('flags answer', fl.ok, fl.text);
    const rt = ask(pendingFrame, 'rating');
    check('rating: an honest answer offline', typeof rt.text === 'string' && /rating/i.test(rt.text), rt.text);
    const tc = ask(pendingFrame, 'tractionControl');
    check('traction control answers from the aid state', /[Tt]raction control/.test(tc.text), tc.text);
  }
  if (lastFrame) {
    const ranked = JSON.parse(JSON.stringify(lastFrame));
    ranked.r3e.ranked = true;
    const me = ranked.standings.find((s) => s.isOwn) || ranked.standings.find((s) => s.isPlayer);
    me.r3eRating = 1623.4;
    me.r3eReputation = 71.25;
    me.r3eRatingDelta = 8;
    me.r3eReputationDelta = -0.4;
    const r = ask(ranked, 'rating');
    check('rating: the game rating, reputation and projection', r.ok && /Rating 1623, reputation 71\.3\. If it finished now, plus 8, reputation minus 0\.4\./.test(r.text), r.text);
  }
  const answers = [];
  if (pendingFrame) for (const i of COMMAND_INTENTS) answers.push([i, ask(pendingFrame, i)]);
  check('every intent answers on a RaceRoom frame without throwing', answers.length === COMMAND_INTENTS.length && answers.every(([, a]) => a && typeof a.text === 'string'));
}

/* -------------------------------------------------------------------------- */
console.log('\n8) gates and UI');
{
  const gates = require('../electron/sim-gates.js');
  check('the engineer runs on RaceRoom', gates.engineerSim('r3e'));
  const { GRAMMAR } = require('../electron/engineer.js');
  check('the grammar asks for the rating', GRAMMAR.some((g) => g.intent === 'rating' && g.phrases.includes('my rating')));
  check('…and incident points', GRAMMAR.some((g) => g.intent === 'trackLimits' && g.phrases.includes('incident points')));
  const panel = fs.readFileSync(path.join(__dirname, '..', 'electron', 'control-panel', 'engineer-panel.js'), 'utf8');
  const m = /const R3E_HIDDEN_INTENTS = new Set\(\[([\s\S]*?)\]\);/.exec(panel);
  const hidden = m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort().join() : '';
  check('the panel hides exactly what RaceRoom cannot answer', hidden === [...R3E_UNAVAILABLE_INTENTS].sort().join(), hidden);
  check('the panel hides the rating on LMU', /LMU_HIDDEN_INTENTS = new Set\(\['rating'\]\)/.test(panel));
}

/* -------------------------------------------------------------------------- */
const extra = process.env.APEX_R3E_CAPTURE;
if (extra && fs.existsSync(extra)) {
  console.log(`\n9) full capture ${extra}`);
  const { calls } = replay(extra);
  const race = calls.filter((c) => c.session === 'race');
  check('one race start, one last lap, one flag', has(race, 'raceStart').length === 1 && has(race, 'finalLap').length === 1 && has(race, 'checkered').length === 1);
  const fl = has(race, 'finalLap')[0];
  const ck = has(race, 'checkered')[0];
  check('the last lap comes a lap before the flag', fl && ck && ck.t - fl.t > 90 && ck.t - fl.t < 140, fl && ck && `${fl.t} → ${ck.t}`);
  const kinds = has(race, 'penalty').map((c) => c.byKind.penalty.penalty);
  check('penalties: the drive-through and both slow-downs, by name', kinds.join() === 'driveThrough,slowDown,slowDown', kinds.join());
  const served = has(race, 'penaltyServed').map((c) => c.byKind.penaltyServed.penalty);
  check('…each served', served.join() === 'slowDown,slowDown,driveThrough', served.join());
  const inc = has(race, 'r3eIncident').map((c) => c.byKind.r3eIncident.points);
  check('incident points only ever rise in the calls', inc.every((p, i) => i === 0 || p > inc[i - 1]), inc.join(','));
  const long = calls.filter((c) => spokenWordCount(c.text) > MAX_SPOKEN_WORDS + 4);
  check('no runaway lines', long.length === 0, long.map((c) => c.text).join(' | '));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
