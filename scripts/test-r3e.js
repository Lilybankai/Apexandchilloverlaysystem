/**
 * The RaceRoom provider, checked against REAL captures (plain node, run with
 * `npm run test:r3e` after a build).
 *
 * The fixtures (scripts/fixtures/r3e-*.bin.gz) are short windows of a live
 * `$R3E` capture — a Leaderboard Challenge lap at Imola, the menus between
 * sessions, and a 22-car ranked multiplayer race (grid, start, traffic, pits,
 * the flag) — cut and ANONYMISED by scripts/make-r3e-fixture.js (every driver
 * is "Driver N", every user id 100000 + N).
 * Set APEX_R3E_CAPTURE=<cap.bin> to also replay a full raw capture.
 *
 * Covers:
 *  1. the generated layout against the capture's own header;
 *  2. pure helpers: session type / phase / compound mapping, race-gap chain;
 *  3. no-session detection (menus: game_mode / num_cars -1) → demo, not live;
 *  4. Leaderboard Challenge: the ghost dropped, player row, lap time, tyres;
 *  5. ranked race start: grid order, phases, start lights, ratings;
 *  6. race traffic: standings order, gaps, laps, relative, pits;
 *  7. the finish: finish_status → finished flag, chequered;
 *  8. the RaceRoom-dressed demo.
 */
'use strict';

const path = require('path');
const fs = require('fs');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const L = dist('r3e/r3eLayout.js');
const { r3eNum, r3eStr, r3eHeader, r3eInSession, r3eDrvNum, r3eDrvStr } = dist('r3e/r3eMem.js');
const { R3eCaptureSource } = dist('r3e/captureSource.js');
const { R3eData, parseR3eData, parseRegSz, parseGameInstallDir } = dist('r3e/r3eData.js');
const { R3eProvider, mapR3eSessionType, mapR3ePhase, r3eCompound, raceGapsToLeader } = dist('r3e/r3eProvider.js');
const { R3eDemoProvider, demoRatingDeltas } = dist('r3e/r3eDemo.js');

const UNKNOWN = -1;
let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};
const near = (a, b, eps) => Math.abs(a - b) <= eps;
const fx = (name) => path.join(__dirname, 'fixtures', `r3e-${name}.bin.gz`);

/** The slice of r3e-data.json the fixtures need (the real file is not in the repo). */
function testData() {
  const d = new R3eData();
  d.setTables(
    parseR3eData({
      classes: {
        1710: { Id: 1710, Name: 'Super Touring', PerformanceIndex: 353 },
        1713: { Id: 1713, Name: 'DTM 2016 ', PerformanceIndex: 313 },
      },
      tracks: { 1849: { Id: 1849, Name: 'Imola' } },
      layouts: { 1850: { Id: 1850, Name: 'Grand Prix', Track: 1849 } },
      cars: {},
      manufacturers: {},
    }),
  );
  return d;
}

/** Replay a fixture through a fresh provider; `each(frame, buf, i)` sees every frame. */
function replay(file, each) {
  const src = new R3eCaptureSource(file);
  const p = new R3eProvider({ verbose: false }, { source: src, data: testData() });
  const log = console.log;
  console.log = () => {};
  p.start();
  console.log = log;
  const frames = [];
  let i = 0;
  while (!src.done()) {
    const now = src.wallMsAt(src.index + 1);
    const f = p.poll(now, 100);
    const buf = src.index >= 0 ? src.recordAt(src.index) : null;
    if (each) each(f, buf, i, p);
    frames.push(f);
    i++;
  }
  p.stop();
  return frames;
}

/* -------------------------------------------------------------------------- */
console.log('\n1) layout vs the capture header');
{
  const src = new R3eCaptureSource(fx('quali'));
  const b = src.recordAt(0);
  check('r3e_shared is 44 024 bytes, driver_data 328', L.R3E_SHARED_SIZE === 44024 && L.R3E_DRIVER_DATA_SIZE === 328);
  check('header v3.6', r3eNum(b, 'version_major') === 3 && r3eNum(b, 'version_minor') === 6, `${r3eNum(b, 'version_major')}.${r3eNum(b, 'version_minor')}`);
  const h = r3eHeader(b);
  check('all_drivers_offset → num_cars at 2008, array at 2012', !!h && h.driversOffset === L.R3E_DRIVERS_ARRAY_OFFSET && L.R3E_NUM_CARS_OFFSET === 2008, h && h.driversOffset);
  check('driver_data_size published as 328', !!h && h.driverSize === 328, h && h.driverSize);
  check('layout_length is Imola GP (≈4.9 km)', near(r3eNum(b, 'layout_length'), 4897, 5), r3eNum(b, 'layout_length'));
  check('track / layout ids', r3eNum(b, 'track_id') === 1849 && r3eNum(b, 'layout_id') === 1850);
  check('anonymised: player_name is "Driver N"', /^Driver \d+$/.test(r3eStr(b, 'player_name')), r3eStr(b, 'player_name'));
  const n = r3eNum(b, 'num_cars');
  let anon = true;
  for (let k = 0; k < n; k++) {
    const at = h.driversOffset + k * h.driverSize;
    const nm = r3eDrvStr(b, at, 'driver_info.name');
    const uid = r3eDrvNum(b, at, 'driver_info.user_id');
    if (!/^Driver \d+$/.test(nm) || !(uid === -1 || uid === 0 || (uid > 100000 && uid < 100200))) anon = false;
  }
  check('anonymised: every driver_info name / user id', anon);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) pure helpers');
{
  check('session type: 0 practice, 1 qualifying, 2 race, 3 warmup',
    mapR3eSessionType(0, 'multiplayer') === 'practice' && mapR3eSessionType(1, 'leaderboardChallenge') === 'qualifying' &&
    mapR3eSessionType(2, 'multiplayerRanked') === 'race' && mapR3eSessionType(3, 'singlePlayer') === 'warmup');
  check('session type: Track Test is a test day', mapR3eSessionType(0, 'trackTest') === 'testday');
  check('phase: 1 garage, 4 countdown, 5 green, 6 checkered',
    mapR3ePhase(1) === 'garage' && mapR3ePhase(4) === 'countdown' && mapR3ePhase(5) === 'green' && mapR3ePhase(6) === 'checkered',
    [1, 4, 5, 6].map(mapR3ePhase).join(','));
  check('compound: subtype 2/3/4 → Soft/Medium/Hard', r3eCompound(0, 2) === 'Soft' && r3eCompound(0, 3) === 'Medium' && r3eCompound(0, 4) === 'Hard');
  check('compound: unknown → undefined', r3eCompound(-1, -1) === undefined);
  const g = raceGapsToLeader([
    { slot: 1, place: 1, front: -1, laps: 5 },
    { slot: 2, place: 2, front: 1.5, laps: 5 },
    { slot: 3, place: 3, front: 2.25, laps: 5 },
    { slot: 4, place: 4, front: -1, laps: 5 },
    { slot: 5, place: 5, front: 1, laps: 5 },
  ].map((r) => ({ view: { slotId: r.slot }, deltaFront: r.front })));
  check('gap chain: leader 0, then cumulative time_delta_front', g.get(1) === 0 && g.get(2) === 1.5 && g.get(3) === 3.75, JSON.stringify([...g]));
  check('gap chain: a missing link breaks it for everyone behind', !g.has(4) && !g.has(5), JSON.stringify([...g]));
  check('registry REG_SZ parse', parseRegSz('    InstallLocation    REG_SZ    C:\\Games\\raceroom racing experience\r\n') === 'C:\\Games\\raceroom racing experience');
  check('GameInstallDir.ini parse', parseGameInstallDir('[x]\r\nGameInstallDir=D:\\R3E\\game\r\n') === 'D:\\R3E\\game');
  const d = demoRatingDeltas([{ key: 1, rating: 1500, place: 1 }, { key: 2, rating: 1500, place: 2 }]);
  check('demo Elo: equal ratings, winner +K/2, loser -K/2 (K = 3.2 under 1900)', d.get(1) === 1.6 && d.get(2) === -1.6, JSON.stringify([...d]));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) no session (menus) → not live');
{
  const src = new R3eCaptureSource(fx('idle'));
  const b = src.recordAt(0);
  check('menus record: game_mode -1 / num_cars -1', r3eNum(b, 'game_mode') === -1 && r3eNum(b, 'num_cars') === -1);
  check('r3eInSession() false in menus', r3eInSession(b) === false);
  check('header still valid in menus (struct, not a session)', !!r3eHeader(b));
  let live = 0;
  let sources = new Set();
  const frames = replay(fx('idle'), (f, _b, _i, p) => {
    if (p.isConnected()) live++;
    sources.add(f.source);
  });
  check('every menus frame is the demo, not connected', live === 0 && frames.every((f) => f.connected === false), `${live} live`);
  check('…dressed as RaceRoom', sources.size === 1 && sources.has('r3e'), [...sources].join(','));
}

/* -------------------------------------------------------------------------- */
console.log('\n4) Leaderboard Challenge lap');
{
  const q = new R3eCaptureSource(fx('quali'));
  check('in session', r3eInSession(q.recordAt(0)) === true);
  check('two cars in the array (the player + the LBC ghost)', r3eNum(q.recordAt(0), 'num_cars') === 2, r3eNum(q.recordAt(0), 'num_cars'));
  let maxCars = 0;
  let tyresOk = 0;
  let tyreFrames = 0;
  let pedalsOk = true;
  let liveFrames = 0;
  let bestSeen = UNKNOWN;
  let lastSeen = UNKNOWN;
  let gm = '';
  let carClass = '';
  let ownRow = 0;
  const frames = replay(fx('quali'), (f) => {
    if (!f.connected) return;
    liveFrames++;
    maxCars = Math.max(maxCars, f.standings.length);
    gm = f.r3e && f.r3e.gameMode;
    const me = f.standings.find((s) => s.isPlayer);
    if (me && me.isOwn) ownRow++;
    if (me && me.carClass) carClass = me.carClass;
    const t = f.player.tyres;
    if (f.player.speedKph > 30) {
      tyreFrames++;
      if (['frontLeft', 'frontRight', 'rearLeft', 'rearRight'].every((k) => t[k] && t[k].tempC > 40 && t[k].tempC < 140 && t[k].pressureKpa > 100)) tyresOk++;
    }
    const pd = f.player.pedals;
    if (!(pd.throttle >= 0 && pd.throttle <= 1 && pd.brake >= 0 && pd.brake <= 1 && pd.steer >= -1 && pd.steer <= 1)) pedalsOk = false;
    if (f.player.lap.best > 0) bestSeen = f.player.lap.best;
    if (f.player.lap.last > 0) lastSeen = f.player.lap.last;
  });
  const first = frames.find((f) => f.connected);
  check('frames are live RaceRoom', liveFrames > 100 && first.source === 'r3e', `${liveFrames} live`);
  check('session: qualifying, Leaderboard Challenge', first.session.type === 'qualifying' && gm === 'leaderboardChallenge', `${first.session.type}/${gm}`);
  check('track name from the struct, layout as the config', /Enzo e Dino Ferrari/.test(first.session.track) && first.session.trackConfig === 'Grand Prix', `${first.session.track} / ${first.session.trackConfig}`);
  check('the ghost is dropped: one standings row', maxCars === 1, maxCars);
  check('player row is ours (isOwn)', ownRow === liveFrames, `${ownRow}/${liveFrames}`);
  check('class name from r3e-data (class_id 1710)', carClass === 'Super Touring', carClass);
  check('lap completed: last = best = 113.471 s', near(lastSeen, 113.471, 0.002) && near(bestSeen, 113.471, 0.002), `${lastSeen}/${bestSeen}`);
  check('tyre temps / pressures plausible on every moving frame', tyreFrames > 50 && tyresOk === tyreFrames, `${tyresOk}/${tyreFrames}`);
  check('pedals inside 0..1, steer inside -1..1', pedalsOk);
  check('no incident system in LBC (points -1 → limit 0)', first.player.trackLimits.pointsLimit === 0);
  const tail = frames[frames.length - 1];
  check('back to the menus at the end → not connected', tail.connected === false);
}

/* -------------------------------------------------------------------------- */
console.log('\n5) ranked race: grid and start');
{
  const phases = [];
  let lightsMax = -1;
  let lightsMonotone = true;
  let lastLights = -1;
  let gridOk = true;
  let rated = 0;
  let rows = 0;
  let playerPosOk = true;
  let ranked = false;
  let emptyGarage = 0;
  replay(fx('start'), (f, b) => {
    if (!f.connected) return;
    if (phases[phases.length - 1] !== f.session.phase) phases.push(f.session.phase);
    ranked = ranked || (f.r3e && f.r3e.ranked === true);
    const sl = f.session.startLights;
    if (f.session.phase === 'countdown' && sl) {
      if (sl.frame < lastLights) lightsMonotone = false;
      lastLights = sl.frame;
      lightsMax = Math.max(lightsMax, sl.frame);
    }
    const pos = f.standings.map((s) => s.position);
    if (!pos.every((p, i) => p === i + 1)) gridOk = false;
    for (const s of f.standings) {
      rows++;
      if (s.r3eRating > 0) rated++;
    }
    if (f.session.phase === 'garage') {
      if (f.standings.length === 0) emptyGarage++;
      return;
    }
    const me = f.standings.find((s) => s.isPlayer);
    if (!me || me.position !== r3eNum(b, 'position')) playerPosOk = false;
  });
  check('phase sequence garage → countdown → green', phases.join('>') === 'garage>countdown>green', phases.join('>'));
  check('start lights count up during the countdown, reach 5', lightsMonotone && lightsMax === 5, `max ${lightsMax}`);
  check('ranked multiplayer', ranked);
  check('standings positions are 1..N on every frame', gridOk);
  check('pre-race garage: num_cars 0, no standings (RaceRoom fills the grid at the countdown)', emptyGarage > 0, emptyGarage);
  check('player row position = shared-memory position', playerPosOk);
  check('ratings from driver_info on (nearly) every row', rows > 0 && rated / rows > 0.9, `${rated}/${rows}`);
}

/* -------------------------------------------------------------------------- */
console.log('\n6) ranked race: traffic, laps, pits');
{
  let n = 0;
  let gapsMonotone = 0;
  let gapFrames = 0;
  let relOk = 0;
  let relFrames = 0;
  let lastLapSeen = false;
  let inPitSeen = false;
  let classPos = true;
  replay(fx('mid'), (f) => {
    if (!f.connected) return;
    n++;
    const st = f.standings;
    const known = st.filter((s) => s.gapToLeaderSec >= 0 && s.lapsBehind === 0);
    gapFrames++;
    if (known.every((s, i) => i === 0 || s.gapToLeaderSec >= known[i - 1].gapToLeaderSec - 1e-6)) gapsMonotone++;
    if (st.some((s) => s.lastLapSec > 60 && s.lastLapSec < 200)) lastLapSeen = true;
    if (st.some((s) => s.inPit)) inPitSeen = true;
    if (!st.every((s) => s.classPosition >= 1)) classPos = false;
    const rel = f.relative;
    const me = rel.findIndex((r) => r.isPlayer);
    if (rel.length >= 5 && me >= 0) {
      relFrames++;
      const gaps = rel.map((r) => r.relativeGapSec);
      const ordered = gaps.every((g, i) => i === 0 || g <= gaps[i - 1] + 1e-6);
      const signs = rel.every((r, i) => (i < me ? r.relativeGapSec >= 0 : i > me ? r.relativeGapSec <= 0 : r.relativeGapSec === 0));
      const sane = gaps.every((g) => Math.abs(g) < 70);
      if (ordered && signs && sane) relOk++;
    }
  });
  check('race frames replayed', n > 100, n);
  check('gap to leader never decreases down the order (same lap)', gapsMonotone === gapFrames, `${gapsMonotone}/${gapFrames}`);
  check('lap times published for the field', lastLapSeen);
  check('a car in the pit lane is flagged', inPitSeen);
  check('class positions assigned', classPos);
  check('relative: ahead ≥ 0 ≥ behind, ordered, within half a lap', relFrames > 50 && relOk === relFrames, `${relOk}/${relFrames}`);
}

/* -------------------------------------------------------------------------- */
console.log('\n7) the finish');
if (fs.existsSync(fx('finish'))) {
  let chequered = false;
  let finished = 0;
  let playerFinished = false;
  replay(fx('finish'), (f) => {
    if (!f.connected) return;
    if (f.session.flag === 'checkered' || f.player.flags.checkered) chequered = true;
    finished = Math.max(finished, f.standings.filter((s) => s.finished).length);
    if (f.standings.some((s) => s.isPlayer && s.finished)) playerFinished = true;
  });
  check('chequered flag shown', chequered);
  check('finishers latched from finish_status', finished > 0, finished);
  check('the player is marked finished', playerFinished);
} else {
  check('finish fixture present', false, 'scripts/fixtures/r3e-finish.bin.gz missing');
}

/* -------------------------------------------------------------------------- */
console.log('\n8) RaceRoom-dressed demo');
{
  const p = new R3eDemoProvider();
  p.start();
  let f = null;
  for (let i = 0; i < 40; i++) f = p.poll(1_000_000 + i * 100, 100);
  const classes = new Set(f.standings.map((s) => s.carClass));
  const known = ['DTM 2016', 'GTR 3', 'GTR 4', 'Super Touring'];
  check('source r3e, not connected', f.source === 'r3e' && f.connected === false && p.isConnected() === false);
  check('RaceRoom class names only', [...classes].every((c) => known.includes(c)), [...classes].join(','));
  check('ratings 1300–2400 on every row', f.standings.every((s) => s.r3eRating >= 1300 && s.r3eRating <= 2400));
  check('reputation 50–99 on every row', f.standings.every((s) => s.r3eReputation >= 50 && s.r3eReputation <= 99));
  check('no Virtual Energy / LMU badges', f.standings.every((s) => s.virtualEnergy === undefined && s.driverBadge === undefined));
  check('frame.r3e block present', !!f.r3e && typeof f.r3e.ranked === 'boolean');
  p.stop();
}

/* -------------------------------------------------------------------------- */
const extra = process.env.APEX_R3E_CAPTURE;
if (extra && fs.existsSync(extra)) {
  console.log(`\n9) full capture ${extra}`);
  let n = 0;
  let threw = 0;
  try {
    replay(extra, (f) => {
      n++;
      if (!f || !f.session) threw++;
    });
  } catch (e) {
    threw++;
    console.log(e);
  }
  check('every record yields a frame', threw === 0 && n > 0, `${n} frames`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
