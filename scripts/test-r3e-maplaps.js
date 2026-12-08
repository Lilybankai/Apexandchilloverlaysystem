/**
 * scripts/test-r3e-maplaps.js — RaceRoom track map, radar, lap log, traces and
 * pace deltas (telemetry/r3e/r3eMapRadar.ts + r3eLaps.ts), plus the r3e
 * branches of carClass.normalizeClassFor and lapDetail.mapKeyForLap.
 * -----------------------------------------------------------------------------
 * The failures that matter are silent:
 *   - a MIRRORED map (the circuit drawn as its own reflection) or a radar that
 *     puts a car on your left on the right;
 *   - the Leaderboard-Challenge ghost drawn as a car;
 *   - a cut lap filed clean, or a valid lap's CUMULATIVE sectors stored as
 *     splits;
 *   - a counter that ticks without a line crossing (pit exit, return to pits,
 *     a reset) logged as a short lap;
 *   - a trace whose lapMs is not EXACTLY its record's (board Compare rule);
 *   - a test run writing laps, traces, maps or PBs into the driver's home.
 *
 * Part 1 replays the committed anonymised fixture (scripts/fixtures/
 * r3e-imola-lbc.json: Imola GP, Leaderboard Challenge, Super Touring, player +
 * ghost, ~9 Hz, extracted from the 2026-12-08 live capture) through both
 * modules as contract views. Part 2 drives them with synthetic laps where the
 * right answer is known exactly. Nothing here depends on the shared-memory
 * reader (r3eProvider); the modules are fed the contract's plain views.
 *
 * Run: npm run build && node scripts/test-r3e-maplaps.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-r3e-maplaps-'));
process.env.USERPROFILE = home;
process.env.HOME = home;

const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { R3eMapRadar, r3eMapKey, r3eForward, isR3eGhost } = dist('r3e/r3eMapRadar.js');
const { R3eLaps, r3eSessionType, r3eSectorBoundaries, r3eTrackName } = dist('r3e/r3eLaps.js');
const { normalizeClassFor, isFasterClass } = dist('carClass.js');
const { mapKeyForLap } = dist('lapDetail.js');
const { trackKey, getPublishedTrackMap } = dist('trackMap.js');
const { UNKNOWN_VALUE } = dist('types.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

/* ------------------------------------------------------------------------- */
/*  Contract-view builders                                                    */
/* ------------------------------------------------------------------------- */

function sessionView(o = {}) {
  return {
    gameMode: 'leaderboardChallenge',
    sessionType: 'qualify',
    sessionIteration: 1,
    sessionKey: 'k1',
    trackId: 1,
    layoutId: 7,
    trackName: 'Testring',
    layoutName: 'GP',
    layoutLength: 1000,
    sectorStarts: [0, 0.33, 0.66],
    inMenus: false,
    inReplay: false,
    paused: false,
    ...o,
  };
}

function driverView(o = {}) {
  return {
    slotId: 0, userId: 1001, name: 'Driver 1', classId: 1710, modelId: 1, className: 'Super Touring', carName: 'Car A',
    carNumber: 7, place: 1, placeClass: 1, completedLaps: 0, lapDistance: 0, lapFraction: 0,
    x: 0, y: 0, z: 0, yaw: 0, speed: 0, inPitlane: false, finishStatus: 0, currentLapValid: true,
    timeDeltaFront: -1, timeDeltaBehind: -1, numPitstops: 0, carWidth: 1.8, carLength: 4.5, isPlayer: false,
    ...o,
  };
}

function playerView(o = {}) {
  return {
    slotId: 0, userId: 1001, classId: 1710, simTime: 1, lapDistance: 0, lapFraction: 0, completedLaps: 0,
    lapTimeCurrent: 0, currentLapValid: true, sectorCurrentCum: [-1, -1, -1], sectorPreviousCum: [-1, -1, -1],
    lapTimePrevious: -1, lapTimeBest: -1, timeDeltaBestSelf: -1000, x: 0, y: 0, z: 0, yaw: 0, speedMs: 0,
    throttle: 0, brake: 0, clutch: 0, steer: 0, gear: 3, rpm: 5000, inPitlane: false, fuelLeft: 30, incidentPoints: 0,
    ...o,
  };
}

const SESSION_TYPES = { 0: 'practice', 1: 'qualify', 2: 'race', 3: 'warmup' };

/* ------------------------------------------------------------------------- */
console.log('\n1) Classes and keys');

check("normalizeClassFor('r3e') trims and keeps RaceRoom's spelling", normalizeClassFor('r3e', '  Super Touring ') === 'Super Touring');
check("normalizeClassFor('r3e') does not alias (GTR 3 stays GTR 3)", normalizeClassFor('r3e', 'GTR 3') === 'GTR 3');
check("normalizeClassFor('r3e') of nothing is undefined", normalizeClassFor('r3e', '  ') === undefined && normalizeClassFor('r3e', null) === undefined);
check('LMU path unchanged (gt3 -> GT3, LMDh -> HYPERCAR)', normalizeClassFor('lmu', 'gt3') === 'GT3' && normalizeClassFor('lmu', 'LMDh') === 'HYPERCAR');
check('iRacing path unchanged (GTP stays GTP)', normalizeClassFor('iracing', 'GTP') === 'GTP');
{
  const r3eClasses = ['Super Touring', 'GTR 3', 'GTR 4', 'P1', 'P2', 'GTE', 'DTM 2026', 'Hypercars', 'Group C'];
  let any = false;
  for (const a of r3eClasses) for (const b of r3eClasses) {
    if (isFasterClass(normalizeClassFor('r3e', a), normalizeClassFor('r3e', b))) any = true;
  }
  check('isFasterClass never fires between two RaceRoom classes (unknown to the LMU order)', !any);
}
check('r3e map key is r3e-<layoutId> + length', r3eMapKey(1850, 4897) === 'r3e-1850-4900', r3eMapKey(1850, 4897));
check('mapKeyForLap(r3e lap) rebuilds the map key from trackKey', mapKeyForLap({ sim: 'r3e', trackKey: 'r3e-1850', track: 'Imola - Grand Prix', trackConfig: 'Grand Prix', trackLengthM: 4897 }) === 'r3e-1850-4900');
check('mapKeyForLap(lmu lap) unchanged', mapKeyForLap({ sim: 'lmu', track: 'Autodromo Nazionale Monza', trackLengthM: 5793 }) === trackKey('Autodromo Nazionale Monza', undefined, 5793));
check('mapKeyForLap(iracing lap) unchanged', mapKeyForLap({ sim: 'iracing', track: 'Winton - National', trackConfig: 'National', trackLengthM: 3000 }) === trackKey('iracing-Winton', 'National', 3000));
check('session types map onto the app\'s', r3eSessionType('qualify') === 'qualifying' && r3eSessionType('race') === 'race' && r3eSessionType('practice') === 'practice' && r3eSessionType('x') === 'unknown');
check('track display name is Venue - Layout', r3eTrackName({ trackName: 'Imola', layoutName: 'Grand Prix' }) === 'Imola - Grand Prix' && r3eTrackName({ trackName: 'Mantorp', layoutName: 'Mantorp' }) === 'Mantorp');
check('cumulative sectors -> boundaries only when all three close on the lap',
  JSON.stringify(r3eSectorBoundaries([33.571, 75.262, 113.471], 113.471)) === JSON.stringify({ sector1Sec: 33.571, sector2Sec: 75.262 }) &&
  Object.keys(r3eSectorBoundaries([33.513, 75.178, -1], 113.4)).length === 0 &&
  Object.keys(r3eSectorBoundaries([-1, -1, -1], -1)).length === 0);

/* ------------------------------------------------------------------------- */
console.log('\n2) Fixture replay: Imola GP Leaderboard Challenge (player + ghost)');

const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'r3e-imola-lbc.json'), 'utf8'));
const C = fx.cols;
const mapDir = path.join(home, 'maps');
const mr = new R3eMapRadar({ trackMapDir: mapDir });
const laps = [];
const files = [];
const lr = new R3eLaps({ persist: false, lapSink: (r) => laps.push(r), traceSink: (f) => files.push(f) });
const S = fx.session;
const session = sessionView({
  gameMode: 'leaderboardChallenge',
  sessionType: SESSION_TYPES[S.sessionTypeRaw] || 'unknown',
  sessionIteration: S.sessionIteration,
  sessionKey: `${S.gameModeRaw}|${S.sessionTypeRaw}|${S.sessionIteration}|${S.layoutId}`,
  trackId: S.trackId,
  layoutId: S.layoutId,
  trackName: S.trackName,
  layoutName: S.layoutName,
  layoutLength: S.layoutLength,
  sectorStarts: S.sectorStarts,
});
const P = fx.player;
const wall0 = Date.parse('2026-12-08T09:55:00Z');
const out = [];
let readyAt = -1;
const radarSeen = [];
for (let i = 0; i < fx.frames; i++) {
  const nowMs = wall0 + C.t[i];
  const L = S.layoutLength;
  const sec = [C.sp1[i], C.sp2[i], C.sp3[i]];
  const me = driverView({
    slotId: P.slotId, userId: P.userId, name: P.name, classId: P.classId, modelId: P.modelId, className: 'Super Touring',
    carName: 'Super Touring Car', carNumber: P.carNumber, completedLaps: C.laps[i], lapDistance: C.ld[i], lapFraction: C.ld[i] / L,
    x: C.x[i], y: C.y[i], z: C.z[i], yaw: C.yaw[i], speed: C.spd[i], inPitlane: C.pit[i] === 1, currentLapValid: C.valid[i] === 1,
    carWidth: P.carWidth, carLength: P.carLength, isPlayer: true,
  });
  const drivers = [me];
  if (C.gx[i] !== null) {
    drivers.push(driverView({
      slotId: fx.ghost.slotId, userId: -1, name: fx.ghost.name, className: 'Super Touring', completedLaps: 0,
      lapDistance: C.gld[i], lapFraction: C.gld[i] / L, x: C.gx[i], y: C.gy[i], z: C.gz[i], speed: 0,
    }));
  }
  const m = mr.update({ session, drivers, player: me, nowMs });
  if (readyAt < 0 && m.trackMap && m.trackMap.ready) readyAt = i;
  if (m.radar) radarSeen.push(m.radar);
  const pv = playerView({
    slotId: P.slotId, userId: P.userId, classId: P.classId, simTime: C.simT[i], lapDistance: C.ld[i], lapFraction: C.ld[i] / L,
    completedLaps: C.laps[i], currentLapValid: C.valid[i] === 1, sectorPreviousCum: sec, lapTimePrevious: C.lprev[i],
    lapTimeBest: C.lbest[i], timeDeltaBestSelf: C.dbest[i], x: C.x[i], y: C.y[i], z: C.z[i], yaw: C.yaw[i], speedMs: C.spd[i],
    throttle: C.thr[i], brake: C.brk[i], steer: C.steer[i], gear: C.gear[i], inPitlane: C.pit[i] === 1, fuelLeft: C.fuel[i],
    incidentPoints: -1,
  });
  const l = lr.update({ session, player: pv, carName: 'Super Touring Car', className: 'Super Touring', nowMs });
  out.push({ i, map: m.trackMap, l, laps: C.laps[i], ld: C.ld[i], dbest: C.dbest[i] });
}
// The session ends (the driver pauses and leaves): the provider resets.
lr.reset();

const lastMap = out[out.length - 1].map;
check('map block published every frame on track', out.every((o) => o.map), `${out.filter((o) => o.map).length}/${out.length}`);
check('map learned from the driven car within ~one lap', readyAt > 0 && C.laps[readyAt] <= 5, `ready at frame ${readyAt}, lap ${C.laps[readyAt]}`);
check('map key is r3e-1850-4900', lastMap.key === 'r3e-1850-4900', lastMap.key);
const shape = getPublishedTrackMap();
check('published shape is the learned one', shape && shape.key === 'r3e-1850-4900' && shape.points.length >= 500, shape && shape.points.length);
check('learned shape was cached in the injected dir only', fs.existsSync(path.join(mapDir, 'r3e-1850-4900.json')) &&
  !fs.existsSync(path.join(home, '.apex-overlay', 'tracks')));
{
  // Handedness: Imola runs ANTICLOCKWISE. In the widget's frame (x right, z up)
  // that is a positive shoelace area; a mirrored map would be negative.
  const pts = shape.points;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  check('Imola is drawn anticlockwise (not mirrored)', a > 0, `area ${Math.round(a / 2)} m2`);
  // Real extent of the circuit's footprint (~1.84 x 0.96 km).
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  const ex = Math.max(...xs) - Math.min(...xs), ez = Math.max(...zs) - Math.min(...zs);
  check('outline footprint matches Imola (~1840 x ~960 m)', Math.abs(ex - 1840) < 60 && Math.abs(ez - 960) < 60, `${Math.round(ex)} x ${Math.round(ez)}`);
}
check('the ghost is never on the map', out.every((o) => !o.map || o.map.cars.every((c) => c.slotId !== fx.ghost.slotId)));
check('the player is on the map with world x/z and lap fraction', out.every((o) => !o.map || o.map.cars.some((c) => c.isPlayer && typeof c.x === 'number' && typeof c.lapFraction === 'number')));
check('radar published while driving, and empty (alone: the ghost is not a car)', radarSeen.length === fx.frames && radarSeen.every((r) => Array.isArray(r) && r.length === 0));

{
  // Radar left/right against the circuit: on an anticlockwise lap the infield
  // is on the driver's LEFT. Put a marker at the infield centroid and read
  // which side the radar says it is on.
  let cx = 0, cz = 0;
  for (const p of shape.points) { cx += p[0]; cz += p[1]; }
  cx /= shape.points.length; cz /= shape.points.length;
  const probe = new R3eMapRadar({ trackMapDir: mapDir });
  let left = 0, n = 0, ahead = 0, moving = 0;
  for (let i = 0; i < fx.frames; i += 3) {
    const me = driverView({ slotId: 0, isPlayer: true, x: C.x[i], y: C.y[i], z: C.z[i], yaw: C.yaw[i], lapFraction: C.ld[i] / S.layoutLength, lapDistance: C.ld[i] });
    const f = r3eForward(C.yaw[i]);
    const marker = driverView({ slotId: 50, userId: 5, x: cx, y: C.y[i], z: cz });
    const ahead20 = driverView({ slotId: 51, userId: 6, x: C.x[i] + f.x * 20, y: C.y[i], z: C.z[i] + f.z * 20 });
    const r = probe.radar(me, [me, marker, ahead20]);
    if (!r) continue;
    const bm = r.find((b) => b.slotId === 50);
    if (bm) { n++; if (bm.lateralM < 0) left++; }
    const ba = r.find((b) => b.slotId === 51);
    if (ba && C.spd[i] > 5) { moving++; if (ba.longitudinalM > 19 && Math.abs(ba.lateralM) < 0.5) ahead++; }
  }
  check('radar: the infield is on the driver\'s left for most of the lap', n > 0 && left / n > 0.8, `${left}/${n}`);
  check('radar: a point 20 m along the heading is dead ahead', moving > 0 && ahead === moving, `${ahead}/${moving}`);
  // Heading vs the direction the car actually moved, over the fixture.
  let cosSum = 0, k = 0;
  for (let i = 1; i < fx.frames; i++) {
    const dx = C.x[i] - C.x[i - 1], dz = C.z[i] - C.z[i - 1], d = Math.hypot(dx, dz);
    if (d < 2) continue;
    const f = r3eForward(C.yaw[i]);
    cosSum += (dx * f.x + dz * f.z) / d;
    k++;
  }
  check('r3eForward(yaw) points the way the car moves', k > 500 && cosSum / k > 0.99, (cosSum / k).toFixed(4));
}

check('ghost detection: userId -1 and not the player', isR3eGhost({ userId: -1, isPlayer: false }) && !isR3eGhost({ userId: -1, isPlayer: true }) && !isR3eGhost({ userId: 0, isPlayer: false }));

/* --- laps --------------------------------------------------------------- */
const timed = laps.filter((r) => r.lapMs > 0);
check('two laps logged: the cut lap 4 and the valid lap 5 (lap 3 joined mid-way, lap 6 unfinished)', laps.length === 2, laps.map((r) => `${r.lapMs}${r.clean ? '' : '[' + r.dirty.join(',') + ']'}`).join(' '));
const [cut, good] = laps;
check('every record is r3e on r3e-1850, Super Touring, qualifying, dry', laps.every((r) => r.sim === 'r3e' && r.trackKey === 'r3e-1850' &&
  r.carClass === 'Super Touring' && r.sessionType === 'qualifying' && r.condition === 'dry' && r.wet === false && r.track === `${S.trackName} - ${S.layoutName}` && r.trackConfig === S.layoutName && r.trackLengthM === 4897));
check('the cut lap is dirty [limits], timed on the physics clock, no sectors', cut && !cut.clean && cut.dirty.includes('limits') &&
  cut.lapMs > 110000 && cut.lapMs < 125000 && cut.s1Ms === undefined, cut && `${cut.lapMs} ms`);
check('the valid lap is clean with the sim\'s time 1:53.471', good && good.clean && good.lapMs === 113471, good && `${good.lapMs} ${good.dirty}`);
check('cumulative sectors became splits (33.571 / 41.691 / 38.209)', good && good.s1Ms === 33571 && good.s2Ms === 41691 && good.s3Ms === 38209,
  good && `${good.s1Ms}/${good.s2Ms}/${good.s3Ms}`);
check('splits sum to the lap time', good && good.s1Ms + good.s2Ms + good.s3Ms === good.lapMs);

const byId = new Map(files.map((f) => [f.lapId, f]));
check('both laps have a trace file', timed.every((r) => byId.has(r.id)), `${files.length} files`);
check('trace lapMs is EXACTLY the record lapMs', files.every((f) => laps.find((r) => r.id === f.lapId).lapMs === f.lapMs));
check('trace measured time agrees with the sim to <30 ms on the valid lap', good && byId.get(good.id) && Math.abs(byId.get(good.id).trace.lapSec * 1000 - good.lapMs) < 30,
  good && byId.get(good.id) && `${Math.round(byId.get(good.id).trace.lapSec * 1000 - good.lapMs)} ms`);
check('traces are v2 with the driven line (world x/z)', files.every((f) => f.v === 2 && f.trace.x && f.trace.x.length === f.trace.count && f.trace.z.length === f.trace.count));
check('trace distance coverage complete (starts <1%, ends >99%, no gap >1.5%)', files.every((f) => {
  const d = f.trace.d;
  let gap = 0;
  for (let i = 1; i < d.length; i++) gap = Math.max(gap, d[i] - d[i - 1]);
  return d[0] < 0.01 && d[d.length - 1] > 0.99 && gap < 0.015;
}));
check('trace channels populated (speed, throttle, brake, gear)', files.every((f) => {
  const t = f.trace;
  return Math.max(...t.speedKph) > 180 && Math.max(...t.throttle) > 0.9 && Math.max(...t.brake) > 0.3 && Math.max(...t.gear) >= 5;
}));
{
  // The driven line sits on the learned map (same frame, nothing fitted).
  const pts = shape.points;
  const f = byId.get(good.id);
  let worst = 0;
  for (let i = 0; i < f.trace.count; i += 5) {
    const j = Math.min(pts.length - 1, Math.round(f.trace.d[i] * pts.length) % pts.length);
    let best = Infinity;
    for (let k = -6; k <= 6; k++) {
      const p = pts[(j + k + pts.length) % pts.length];
      best = Math.min(best, Math.hypot(p[0] - f.trace.x[i], p[1] - f.trace.z[i]));
    }
    worst = Math.max(worst, best);
  }
  check('the valid lap\'s driven line lies on the learned map (<15 m everywhere)', worst < 15, `${worst.toFixed(1)} m`);
}
check('trace files carry the record\'s sectors', files.every((f) => {
  const r = laps.find((x) => x.id === f.lapId);
  return f.s1Ms === r.s1Ms && f.s2Ms === r.s2Ms && f.s3Ms === r.s3Ms;
}));

/* --- pace deltas ---------------------------------------------------------- */
const lap6 = out.filter((o) => o.laps === 6 && o.l.paceDeltas);
const lastPd = lap6.length ? lap6[lap6.length - 1].l.paceDeltas : null;
check('paceDeltas published while driving', out.every((o) => o.l.paceDeltas));
check('the valid lap became the session reference; the cut lap did not', lastPd && Math.abs(lastPd.refSessionSec - 113.471) < 0.03,
  lastPd && lastPd.refSessionSec);
{
  // Lap 6 is a flying start that ends in a stop: compare while the car is
  // still at racing speed (the first 200 m). As the car stops, the sim's delta
  // grows faster than the engine's slew filter lets the readout move at this
  // capture's ~9 Hz (paceDelta.ts SMOOTH_SLEW/TAU) — a property of the shared
  // filter, not of RaceRoom's feed.
  const atSpeed = lap6.filter((o) => o.ld < 200 && o.dbest > -999);
  const worst = Math.max(...atSpeed.map((o) => Math.abs(o.l.paceDeltas.tSession - o.dbest)));
  check('session delta tracks RaceRoom\'s own delta-to-best at speed (<0.05 s)', atSpeed.length > 20 && worst < 0.05, `${atSpeed.length} frames, worst ${worst.toFixed(3)} s`);
  const o = lap6[lap6.length - 1];
  check('lapDelta is RaceRoom\'s own delta once it has a best', o && o.l.lapDelta === o.dbest, o && `${o.l.lapDelta}`);
}
check('lapDelta omitted before any reference exists', out.filter((o) => o.laps === 4).every((o) => o.l.lapDelta === undefined));
check('persist:false wrote nothing into the home directory',
  ['laps', 'traces', 'pb'].every((d) => !fs.existsSync(path.join(home, '.apex-overlay', d))));

/* ------------------------------------------------------------------------- */
console.log('\n3) Synthetic laps (circle, 1000 m)');

const R = 1000 / (2 * Math.PI);
/**
 * Drive the circle (anticlockwise, `v` m/s, `hz` ticks/s). `events[lapIndex]`
 * scripts what happens during that lap: { teleportAt, teleportTo,
 * phantomStepAt, invalidAt, noTime, stepLagTicks, timeLagTicks, inPit }.
 * `gridStart`: the car sits "invalid" before the first crossing, which (like a
 * RaceRoom race start) does not step the counter.
 */
function drive({ nLaps = 4, v = 40, hz = 30, startPct = 0.5, events = {}, sessionKey = 'k1', lr: given, gridStart = false, nowStart = Date.parse('2026-12-08T12:00:00Z') } = {}) {
  const recs = [];
  const tf = [];
  const mod = given || new R3eLaps({ persist: false, lapSink: (r) => recs.push(r), traceSink: (f) => tf.push(f) });
  const L = 1000;
  const lapSec = L / v;
  const dt = 1 / hz;
  let simT = 50;
  let now = nowStart;
  let progress = startPct;
  let laps = 3;
  let lastLap = -1;
  let best = -1;
  let lapStart = NaN;
  let valid = !gridStart;
  let firstCross = true;
  let shownLast = -1;
  let timeLag = -1;
  let pendingStepTicks = -1;
  const sess = sessionView({ sessionKey, layoutLength: L });
  const outs = [];
  const end = startPct + nLaps;
  while (progress < end) {
    const before = Math.floor(progress);
    progress += (v * dt) / L;
    simT += dt;
    now += dt * 1000;
    const ev = events[Math.floor(progress)] || {};
    // Teleport mid-lap
    if (ev.teleportAt !== undefined && progress % 1 > ev.teleportAt && !ev._done) {
      ev._done = true;
      progress = Math.floor(progress) + ev.teleportTo;
      lapStart = NaN;
    }
    if (ev.phantomStepAt !== undefined && progress % 1 > ev.phantomStepAt && !ev._phantom) {
      ev._phantom = true;
      laps += 1; // the counter ticks with no crossing (pit lane)
    }
    if (ev.invalidAt !== undefined && progress % 1 > ev.invalidAt) valid = false;
    if (Math.floor(progress) > before) {
      // crossing the line
      const crossT = simT - ((progress % 1) * L) / v;
      const lapTime = Number.isFinite(lapStart) ? crossT - lapStart : -1;
      const evPrev = events[before] || {};
      const timeGiven = valid && !evPrev.noTime && lapTime > 0;
      lastLap = timeGiven ? Math.round(lapTime * 1000) / 1000 : -1;
      if (timeGiven && (best < 0 || lastLap < best)) best = lastLap;
      if (evPrev.timeLagTicks) {
        shownLast = -1;
        timeLag = evPrev.timeLagTicks;
      } else {
        shownLast = lastLap;
      }
      lapStart = crossT;
      valid = true;
      const lag = evPrev.stepLagTicks || 0;
      if (gridStart && firstCross) {
        // a race start: the line is crossed, the counter stays at 0
      } else if (lag === 0) laps += 1;
      else pendingStepTicks = lag;
      firstCross = false;
    } else {
      if (pendingStepTicks > 0) {
        pendingStepTicks--;
        if (pendingStepTicks === 0) laps += 1;
      }
      if (timeLag > 0) {
        timeLag--;
        if (timeLag === 0) shownLast = lastLap;
      }
    }
    const pct = progress % 1;
    const th = pct * 2 * Math.PI;
    const x = R * Math.cos(th), z = R * Math.sin(th);
    // Moving anticlockwise in (x, z): velocity (-sin, cos); yaw such that (-sin yaw, -cos yaw) = that.
    const yaw = Math.atan2(Math.sin(th), -Math.cos(th));
    const s1 = shownLast > 0 ? Math.round(shownLast * 0.3 * 1000) / 1000 : -1;
    const s2 = shownLast > 0 ? Math.round(shownLast * 0.65 * 1000) / 1000 : -1;
    const pv = playerView({
      simTime: simT, lapDistance: pct * L, lapFraction: pct, completedLaps: laps, currentLapValid: valid,
      sectorPreviousCum: shownLast > 0 ? [s1, s2, shownLast] : [-1, -1, -1], lapTimePrevious: shownLast, lapTimeBest: best,
      x, z, yaw, speedMs: v, throttle: 1, gear: 4, inPitlane: !!ev.inPit,
    });
    outs.push(mod.update({ session: sess, player: pv, carName: 'Car A', className: 'Super Touring', nowMs: now }));
  }
  return { recs, tf, mod, outs, now };
}

{
  const d = drive({ nLaps: 4 });
  d.mod.reset();
  const t = d.recs.filter((r) => r.lapMs > 0);
  check('clean laps at 25.000 s each, first (joined mid-lap) dropped', d.recs.length === 3 && t.every((r) => Math.abs(r.lapMs - 25000) <= 2 && r.clean),
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  check('synthetic sectors: splits from cumulative', t.every((r) => r.s1Ms + r.s2Ms + r.s3Ms === r.lapMs && Math.abs(r.s1Ms - 7500) <= 2));
  check('every lap has a trace', d.tf.length === 3 && d.tf.every((f) => f.v === 2));
}
{
  const d = drive({ nLaps: 4, events: { 1: { invalidAt: 0.4 } } });
  d.mod.reset();
  const bad = d.recs[0];
  check('a lap invalidated mid-way is dirty [limits] with the measured time', bad && bad.dirty.includes('limits') && Math.abs(bad.lapMs - 25000) <= 5 && !bad.s1Ms,
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  check('…and the next lap is clean again', d.recs[1] && d.recs[1].clean);
}
{
  const d = drive({ nLaps: 4, events: { 1: { noTime: true } } });
  d.mod.reset();
  const bad = d.recs[0];
  check('a lap the sim never timed (lap_time_previous -1) is dirty [limits] even if never seen invalid', bad && bad.dirty.includes('limits') && Math.abs(bad.lapMs - 25000) <= 5,
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
}
{
  const d = drive({ nLaps: 4, events: { 1: { stepLagTicks: 3 }, 2: { stepLagTicks: 1 } } });
  d.mod.reset();
  check('counter landing a few frames after the crossing still logs every lap correctly', d.recs.length === 3 && d.recs.every((r) => Math.abs(r.lapMs - 25000) <= 2 && r.clean),
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
}
{
  const d = drive({ nLaps: 4, events: { 1: { timeLagTicks: 4 } } });
  d.mod.reset();
  check('a lap time landing a few frames after the step is waited for (lap stays clean, sectors kept)',
    d.recs.length === 3 && d.recs.every((r) => r.clean && Math.abs(r.lapMs - 25000) <= 2 && r.s1Ms > 0),
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
}
{
  // Race start: on the grid "invalid", the start crossing does not step the
  // counter; lap 1's time arrives two frames late. The grid's invalid state
  // must not be handed to lap 1.
  const d = drive({ nLaps: 3.4, startPct: 0.97, gridStart: true, events: { 0: { timeLagTicks: 2 } } });
  d.mod.reset();
  const lap1 = d.recs[0];
  check('race start: lap 1 is timed by the sim and not charged with the grid\'s invalid state',
    // (sectors present = the sim's late time was waited for, not replaced by
    // the measured one as for a lap already judged invalid)
    lap1 && Math.abs(lap1.lapMs - 25000) <= 2 && !lap1.dirty.includes('limits') && lap1.s1Ms > 0,
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  check('race start: the laps after lap 1 are clean', d.recs.length === 3 && d.recs[1].clean && d.recs[2].clean,
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
}
{
  const d = drive({ nLaps: 4, events: { 1: { phantomStepAt: 0.5, inPit: true } } });
  d.mod.reset();
  check('a counter step with no crossing (pit lane) logs no short lap', d.recs.every((r) => r.lapMs === 0 || Math.abs(r.lapMs - 25000) <= 5),
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  check('…the lap it happened in is not filed clean, the two after it are',
    d.recs.length === 3 && d.recs[0].dirty.includes('partial') && d.recs[1].clean && d.recs[2].clean,
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
}
{
  const d = drive({ nLaps: 4, events: { 1: { teleportAt: 0.3, teleportTo: 0.9 } } });
  d.mod.reset();
  const shortLap = d.recs.some((r) => r.lapMs > 0 && r.lapMs < 24000);
  check('a teleport (reset/return to pits) never becomes a short lap', !shortLap, d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  // The lap it happened in is dropped; the stretch from the landing point to
  // the line was never timed and is not a lap; the two after it are clean.
  check('…only the two whole laps after it are logged, both clean', d.recs.length === 2 && d.recs.every((r) => r.clean && Math.abs(r.lapMs - 25000) <= 2),
    d.recs.map((r) => `${r.lapMs}${r.clean ? '' : r.dirty}`).join(' '));
  check('no short trace is adopted as a reference', d.outs.every((o) => !o.paceDeltas || o.paceDeltas.refSessionSec === UNKNOWN_VALUE || o.paceDeltas.refSessionSec > 24.5));
}
{
  // Session change flushes the held lap into the sink at once.
  const recs = [];
  const mod = new R3eLaps({ persist: false, lapSink: (r) => recs.push(r), traceSink: null });
  const a = drive({ nLaps: 2.2, lr: mod });
  const before = recs.length;
  drive({ nLaps: 0.2, lr: mod, sessionKey: 'k2', nowStart: a.now + 1000 });
  check('a held lap is written when the session changes (not lost)', before === 0 && recs.length === 1 && recs[0].lapMs > 0, `${before} -> ${recs.length}`);
}
{
  // Menus / replay: nothing published, lap abandoned.
  const mod = new R3eLaps({ persist: false, lapSink: null, traceSink: null });
  const o = mod.update({ session: sessionView({ inMenus: true }), player: playerView({ simTime: 10, lapFraction: 0.2 }), carName: 'A', className: 'B', nowMs: 1 });
  check('in menus: no pace deltas, no delta', !o.paceDeltas && o.lapDelta === undefined);
}

/* --- radar / map synthetic --------------------------------------------------- */
{
  const mod = new R3eMapRadar({ trackMapDir: path.join(home, 'maps2') });
  const sess = sessionView({ layoutLength: 1000, layoutId: 9 });
  // Player heading +z (yaw = pi), so right is +x on the map.
  const me = driverView({ slotId: 1, isPlayer: true, x: 100, y: 0, z: 100, yaw: Math.PI, completedLaps: 5, lapFraction: 0.1, lapDistance: 100, carLength: 4.5 });
  const right = driverView({ slotId: 2, userId: 2, x: 103, y: 0, z: 101, carNumber: 22, className: 'Super Touring', completedLaps: 4, carLength: 4.5 });
  const left = driverView({ slotId: 3, userId: 3, x: 97, y: 0, z: 104, carNumber: 0, className: 'GTR 3', completedLaps: 5, carLength: 4.5 });
  const behind = driverView({ slotId: 4, userId: 4, x: 100, y: 0, z: 90, carLength: 4.5 });
  const ghost = driverView({ slotId: 5, userId: -1, x: 100.5, y: 0, z: 100 });
  const far = driverView({ slotId: 6, userId: 6, x: 600, y: 0, z: 600 });
  const unspawned = driverView({ slotId: 7, userId: 7, x: 0, y: 0, z: 0, lapFraction: -1 });
  const o = mod.update({ session: sess, drivers: [me, right, left, behind, ghost, far, unspawned], player: me, nowMs: 1 });
  const by = new Map((o.radar || []).map((b) => [b.slotId, b]));
  check('radar: heading +z, a car at +x is to the RIGHT', by.get(2) && by.get(2).lateralM > 2.9 && by.get(2).lateralM < 3.1, by.get(2) && by.get(2).lateralM);
  check('radar: a car at -x is to the LEFT and ahead', by.get(3) && by.get(3).lateralM < -2.9 && by.get(3).longitudinalM > 3.9, by.get(3) && `${by.get(3).lateralM},${by.get(3).longitudinalM}`);
  check('radar: a car 10 m back is behind', by.get(4) && Math.abs(by.get(4).longitudinalM + 10) < 0.01);
  check('radar: alongside from the two car lengths (1 m overlap -> yes; 4 m ahead of 4.5 m cars -> yes; 10 m -> no)',
    by.get(2).alongside === true && by.get(3).alongside === true && by.get(4).alongside === false);
  check('radar: ghost, far and unspawned cars excluded', !by.has(5) && !by.has(6) && !by.has(7) && !by.has(1));
  check('radar: class, number, laps down carried', by.get(2).carClass === 'Super Touring' && by.get(2).carNumber === '22' && by.get(2).lapsDown === 1 && by.get(3).carNumber === undefined);
  check('radar: no faster/slower flags between RaceRoom classes', [...by.values()].every((b) => !b.isFasterClass && !b.slowerClass));
  const cars = o.trackMap ? o.trackMap.cars : [];
  check('map: ghost excluded, unspawned excluded, far car kept', cars.length === 5 && !cars.some((c) => c.slotId === 5 || c.slotId === 7) && cars.some((c) => c.slotId === 6));
  const o2 = mod.update({ session: sess, drivers: [me, right], nowMs: 2 });
  check('spectating (no player): map cars, no radar', o2.trackMap && o2.trackMap.cars.length === 2 && o2.radar === undefined);
  const o3 = mod.update({ session: { ...sess, inMenus: true }, drivers: [me], player: me, nowMs: 3 });
  check('in menus: nothing', !o3.trackMap && !o3.radar);
  const o4 = mod.update({ session: { ...sess, inReplay: true }, drivers: [me, right], player: me, nowMs: 4 });
  check('replay: no radar', o4.radar === undefined && !!o4.trackMap);
}

/* ------------------------------------------------------------------------- */
try {
  fs.rmSync(home, { recursive: true, force: true });
} catch {
  /* best effort */
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
