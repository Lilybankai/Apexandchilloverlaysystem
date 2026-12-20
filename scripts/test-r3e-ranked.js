#!/usr/bin/env node
/**
 * scripts/test-r3e-ranked.js — RaceRoom ranked (src/telemetry/r3e/ranked.ts,
 * rankedMath.ts) and its rendering in the standings + relative widgets.
 * -----------------------------------------------------------------------------
 * Fixtures (scripts/fixtures/r3e-ranked/) are real game.raceroom.com answers
 * from 2026-12-08, anonymised: every name is "Driver N", user ids and race
 * hashes are remapped consistently, and every number (ratings, reputations,
 * positions, incidents, laps, lap times) is untouched. `meta.json` names the
 * player's remapped id.
 *
 *   • Rating: every starter of six real ranked races (131 driver-races,
 *     11–26-car grids, one multiclass) is reproduced by the SEQUENTIAL fitted
 *     Elo to within ±0.6. Historical RacesCompleted is not in the results, so
 *     the new-driver factor (×2 under 21 races) is derived per driver by trying
 *     ×1 and ×2 and asserting one fits; a race where everyone is on their first
 *     (1500 / 70 rep) must need ×2 for every driver.
 *   • Reputation: every starter on the four known layouts within ±0.02, and
 *     the corner back-solve recovers 17 / 7 / 12 / 12.
 *   • Parsers, board windowing, projected rank.
 *   • The module end to end against a fake game.raceroom.com on a fake clock:
 *     request rates, in-flight caps, back-off, 404 defaults, garbage answers,
 *     no network without a fetcher, corner learning + persistence.
 *   • Rendering: standings (RTG / R± / REP columns, VE off, the ranked-quali
 *     board) and relative, through the real widget sources in a DOM stub.
 *
 * Run: `npm run test:r3e-ranked` (after `npm run build`).
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', 'r3e', m));
const M = dist('rankedMath.js');
const { R3eRanked } = dist('ranked.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
};

const FIX = path.join(__dirname, 'fixtures', 'r3e-ranked');
const load = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));
const META = load('meta.json');
const PLAYER = META.playerUserId;
const RESULT_FILES = fs.readdirSync(FIX).filter((f) => /^result_.*\.json$/.test(f)).sort();
const results = RESULT_FILES.map((f) => ({ file: f, body: load(f), parsed: M.parseRaceResult(load(f)) }));

/* ========================================================================== */
console.log('\nRating — sequential fitted Elo vs six real ranked races');
/* ========================================================================== */

/**
 * Fit one race: starters in finish order, the new-driver factor chosen per
 * driver (greedy down the order is exact — a driver's change depends only on
 * the drivers ahead of them). Returns per-driver residuals and factors.
 */
function fitRace(starters) {
  const sorted = starters.slice().sort((a, b) => a.finishPosition - b.finishPosition);
  const ents = sorted.map((s, i) => ({ userId: s.userId, rating: s.ratingBefore, races: 99, order: i }));
  for (let i = 0; i < ents.length; i++) {
    const old = M.projectRatingDeltas(ents)[i];
    ents[i].races = 0;
    const neu = M.projectRatingDeltas(ents)[i];
    if (Math.abs(old - sorted[i].ratingChange) <= Math.abs(neu - sorted[i].ratingChange)) ents[i].races = 99;
  }
  const d = M.projectRatingDeltas(ents);
  return sorted.map((s, i) => ({
    userId: s.userId,
    res: d[i] - s.ratingChange,
    newbie: ents[i].races < M.NEW_DRIVER_RACES,
    before: s.ratingBefore,
    repBefore: s.repBefore,
  }));
}

/** The first fit (simultaneous sum, no grid factor): kept to show what it missed. */
function plainFit(starters) {
  const n = starters.length;
  return starters.map((i) => {
    let sum = 0;
    for (const o of starters) {
      if (o === i) continue;
      const s = i.finishPosition < o.finishPosition ? 1 : i.finishPosition > o.finishPosition ? 0 : 0.5;
      sum += s - 1 / (1 + 10 ** ((o.ratingBefore - i.ratingBefore) / 400));
    }
    const base = 1.6 * (i.ratingBefore < 1900 ? 2 : 1) * sum;
    return { sum, err: Math.min(Math.abs(base - i.ratingChange), Math.abs(2 * base - i.ratingChange)), n };
  });
}

{
  let all = 0;
  let within = 0;
  let maxRes = 0;
  let sq = 0;
  let bigSum = 0;
  let bigSumOk = 0;
  let plainBig = 0;
  let plainOk = 0;
  for (const r of results) {
    const st = r.parsed.starters;
    const fit = fitRace(st);
    const worst = Math.max(...fit.map((f) => Math.abs(f.res)));
    for (const f of fit) {
      all++;
      sq += f.res * f.res;
      if (Math.abs(f.res) <= 0.6) within++;
      maxRes = Math.max(maxRes, Math.abs(f.res));
    }
    const plain = plainFit(st);
    for (const p of plain) {
      if (Math.abs(p.sum) > 1) {
        plainBig++;
        if (p.err <= 0.6) plainOk++;
      }
    }
    // |Σ| > 1 rows, as the brief asks (Σ under the sequential model).
    const sorted = st.slice().sort((a, b) => a.finishPosition - b.finishPosition);
    fit.forEach((f, i) => {
      const s = plain.find((p, j) => st[j] === sorted[i]);
      if (s && Math.abs(s.sum) > 1) {
        bigSum++;
        if (Math.abs(f.res) <= 0.6) bigSumOk++;
      }
    });
    const newbies = fit.filter((f) => f.newbie).length;
    check(`${r.file}: ${st.length} starters, layout ${r.parsed.layoutId}, worst residual ${worst.toFixed(3)}`,
      worst <= 0.6, `new-driver ×2 on ${newbies}`);
    if (fit.every((f) => f.before === 1500 && f.repBefore === 70)) {
      check(`${r.file}: an all-first-race grid needs ×2 for every driver`, newbies === st.length, `${newbies}/${st.length}`);
    }
    const own = fit.find((f) => f.userId === PLAYER);
    if (own) check(`${r.file}: the player (2 ranked races) fits as a new driver`, own.newbie);
  }
  const rms = Math.sqrt(sq / all);
  check(`all ${all} starters within ±0.6`, within === all, `${within}/${all}, max ${maxRes.toFixed(3)}`);
  check('RMS under 0.1', rms < 0.1, rms.toFixed(3));
  check(`|Σ| > 1 rows within ±0.6 (the brief's bar)`, bigSumOk === bigSum, `${bigSumOk}/${bigSum}`);
  console.log(`  info  the plain simultaneous-sum fit: ${plainOk}/${plainBig} |Σ|>1 rows within ±0.6 — why the sequential form`);
}

{
  // DNF / DQ to the back, DNS / DNQ out.
  const o = M.liveFinishOrder([
    { userId: 1, place: 1, finishStatus: 2 },
    { userId: 2, place: 2, finishStatus: 0 },
    { userId: 3, place: 3, finishStatus: 4 },
    { userId: 4, place: 4, finishStatus: 1 },
    { userId: 5, place: 5, finishStatus: 5 },
  ]);
  check('live order: DNF/DQ at the back, DNS dropped',
    o.map((x) => x.car.userId).join(',') === '2,4,1,5', o.map((x) => x.car.userId).join(','));
  check('K at a 26-car grid, ≥1900, veteran = 1.6', Math.abs(M.eloK(2000, 50, 26) - 1.6) < 1e-9);
  check('K doubles under 1900 and again under 21 races', Math.abs(M.eloK(1500, 3, 26) - 6.4) < 1e-9);
  check('one decimal, −0 folded', M.round1(-0.04) === 0 && Object.is(M.round1(-0.04), 0) && M.round1(2.26) === 2.3);
}

/* ========================================================================== */
console.log('\nReputation — exact formula and the corner back-solve');
/* ========================================================================== */
{
  const expectCorners = { 1850: 17, 12389: 7, 12506: 12, 6010: 12 };
  let n = 0;
  let ok = 0;
  let worst = 0;
  let capped = 0;
  let quitters = 0;
  for (const r of results) {
    const corners = M.KNOWN_CORNERS[r.parsed.layoutId];
    for (const s of r.parsed.starters) {
      const e = [1, 50].map((races) => {
        const d = M.projectReputationDelta(s.repBefore, races, s.incidentPoints, s.laps, corners);
        // A driver who left the server gains nothing (losses stand).
        return Math.abs((s.disconnected ? Math.min(0, d) : d) - s.repChange);
      });
      const best = Math.min(...e);
      n++;
      if (best <= 0.02) ok++;
      worst = Math.max(worst, best);
      if (s.laps === 0 && s.incidentPoints > 0) capped++;
      if (s.disconnected) quitters++;
    }
    const solved = M.solveCorners(r.parsed.starters);
    check(`${r.file}: layout ${r.parsed.layoutId} back-solves to ${expectCorners[r.parsed.layoutId]} corners`,
      solved === expectCorners[r.parsed.layoutId], solved);
  }
  check(`every starter's ReputationChange within ±0.02 (m = 1 or 2)`, ok === n, `${ok}/${n}, worst ${worst.toFixed(4)}`);
  check('incl. a retiree on 0 COMPLETED laps (Time −1000) taking the min(99) cap', capped >= 1, capped);
  check('incl. drivers who disconnected (no gain, losses stand)', quitters >= 3, quitters);
  const own = results.flatMap((r) => r.parsed.starters.map((s) => ({ s, l: r.parsed.layoutId }))).filter((x) => x.s.userId === PLAYER);
  for (const { s, l } of own) {
    const d = M.projectReputationDelta(s.repBefore, 1, s.incidentPoints, s.laps, M.KNOWN_CORNERS[l]);
    check(`the player's own race on ${l}: ${d.toFixed(3)} vs ${s.repChange} (m = 2)`, Math.abs(d - s.repChange) <= 0.02);
  }
  check('clean race: m·0.1·(100 − rep)', Math.abs(M.projectReputationDelta(80, 50, 0, 10, 12) - 2) < 1e-9);
  check('incidents on no completed lap take the cap (max loss)',
    Math.abs(M.projectReputationDelta(80, 50, 4, 0, 12) - 0.1 * (100 - 99 - 80)) < 1e-9);
  check('no corners → no projection', M.projectReputationDelta(80, 50, 4, 5, undefined) === undefined);
  check('a race with no incidents anywhere solves nothing',
    M.solveCorners([{ incidentPoints: 0, laps: 5, repBefore: 80, repChange: 2 }]) === undefined);
}

/* ========================================================================== */
console.log('\nParsers');
/* ========================================================================== */
{
  const lt = [
    ['1m 54.282s, +04.268s', 114282], ['1m 50.014s', 110014], ['54.282s', 54282], ['2m 08.334s, +18.320s', 128334],
    ['1:54.282', 114282], ['', undefined], ['n/a', undefined], [null, undefined], [12, undefined],
  ];
  for (const [s, want] of lt) check(`laptime ${JSON.stringify(s)} → ${want}`, M.parseLaptimeMs(s) === want, M.parseLaptimeMs(s));
  check('avatar → user id', M.parseAvatarUserId('https://game.raceroomracing.com/game/user_avatar/9182804') === 9182804);
  check('avatar with a query string', M.parseAvatarUserId('https://x/game/user_avatar/77?s=1') === 77);
  check('unparseable avatar → -1',
    M.parseAvatarUserId('https://fra1.digitaloceanspaces.com/apex-production/DefaultAvatar:20:default.webp') === -1 &&
      M.parseAvatarUserId(undefined) === -1);

  const page = M.parseBoardPage(load('page_raw.json'));
  const p0 = page[0];
  check('board page: 5 rows, rank/name/user/lap/division/car/country/date',
    page.length === 5 && p0.rank === 1 && p0.name === 'Driver 27' && p0.userId === 100027 && p0.lapMs === 110014 &&
      p0.division === 'A' && p0.car === 'Volvo S40 Super Touring' && p0.country === 'GB' &&
      p0.setAt === Date.parse('2026-12-07T18:49:19Z'),
    JSON.stringify(p0));
  check('board total', M.parseBoardTotal(load('total_raw.json')) === 847);
  check('garbage → [] / undefined, no throw',
    M.parseBoardPage('<html>').length === 0 && M.parseBoardPage({ context: { c: { results: [1, null, {}] } } }).length === 0 &&
      M.parseBoardTotal([]) === undefined && M.parseServers(42).length === 0 && M.parseCareer(null).length === 0 &&
      M.parseRaceResult('x') === undefined && M.parseUserRating([], 1) === undefined);

  const u = M.parseUserRating(load('user.json'), PLAYER);
  check('rating record', u && u.rating === 1539.503 && u.reputation === 78.641 && u.races === 2, JSON.stringify(u));
  check('a record for another user is refused', M.parseUserRating(load('user.json'), PLAYER + 1) === undefined);

  const srv = M.parseServers(load('servers2.json'));
  check('servers: 5 ranked servers with layouts + players',
    srv.length === 5 && srv.every((s) => s.ranked && s.layoutIds.length && s.players.length));
  const someone = srv[0].players[3];
  check('our split = ranked server on our layout listing us',
    M.findSplit(srv, srv[0].layoutIds[0], someone) === srv[0] && M.findSplit(srv, 1850, someone) === undefined);

  const career = M.parseCareer(load('career.json'));
  check('career: newest first, hash + layout',
    career.length === 2 && career[0].finishTime > career[1].finishTime && career[0].layoutId === 12389 && /^race\d+$/.test(career[0].hash),
    JSON.stringify(career));
}

/* ========================================================================== */
console.log('\nBoard windowing and projected rank (Imola GP · Super Touring, 848 rows)');
/* ========================================================================== */
const BOARD = load('board_1850_1710.json');
const boardRows = BOARD.rows.map(([rank, name, userId, laptime, div, country, dt, car]) => ({
  rank, name, userId, lapMs: M.parseLaptimeMs(laptime), car, division: div || undefined, country,
}));
{
  const own = boardRows.find((r) => r.userId === PLAYER);
  check('the player is on the board at 453', own && own.rank === 453, own && own.rank);
  const win = M.windowRows(boardRows, PLAYER);
  const ranks = win.map((r) => r.rank);
  check('window = top 10 + 448..458', ranks.join(',') === [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 448, 449, 450, 451, 452, 453, 454, 455, 456, 457, 458].join(','), ranks.join(','));
  check('no player → top 10 only', M.windowRows(boardRows, -1).length === 10);

  const brute = (lap) => 1 + boardRows.filter((r) => r.userId !== PLAYER && r.lapMs < lap).length;
  let okAll = true;
  let firstBad = '';
  for (const lap of [100000, 110014, 112000, 113500, own.lapMs - 1, own.lapMs, own.lapMs + 500, 125000, 140000]) {
    const got = M.projectRank(boardRows, lap, PLAYER);
    if (got !== brute(lap)) {
      okAll = false;
      firstBad = firstBad || `${lap}: ${got} vs ${brute(lap)}`;
    }
  }
  check('projected rank on the full board = brute-force count of faster OTHER drivers', okAll, firstBad);

  // The module only ever holds the top 100 and the 100 around the player.
  const held = boardRows.filter((r) => r.rank <= 100 || Math.abs(r.rank - own.rank) <= 50);
  let worstGap = 0;
  const lastHeld = held[held.length - 1].lapMs;
  for (let lap = 111000; lap < lastHeld; lap += 100) {
    const got = M.projectRank(held, lap, PLAYER);
    const want = brute(lap);
    worstGap = Math.max(worstGap, Math.abs(got - want) / want);
  }
  check('with only the top 100 + 100 round the player held, the interpolated rank is within 10%', worstGap <= 0.1,
    `${(worstGap * 100).toFixed(1)}%`);
  check('inside a held block the rank is exact',
    M.projectRank(held, own.lapMs - 200, PLAYER) === brute(own.lapMs - 200) && M.projectRank(held, 111500, PLAYER) === brute(111500));
}

/* ========================================================================== */
/*  A fake game.raceroom.com on a fake clock                                  */
/* ========================================================================== */

function boardPage(start, count, rows = BOARD.rows) {
  return {
    context: {
      c: {
        results: rows.slice(start, start + count).map(([rank, name, userId, laptime, div, country, dt, car]) => ({
          global_index: rank,
          driver: { name, avatar: `https://game.raceroomracing.com/game/user_avatar/${userId}`, rank: div },
          laptime,
          rank: div,
          country: { code: String(country).toLowerCase() },
          date_time: dt,
          car_class: { car: { name: car } },
        })),
      },
    },
  };
}

/**
 * `routes(url)` answers a body, `{ status }` to reject with an HTTP status,
 * or `{ throws: true }` for a network error. Answers land `latencyMs` later.
 */
function makeNet(routes, latencyMs = 200) {
  const net = { log: [], pending: [], inflightMax: 0, now: 0 };
  net.fetchJson = (url) => {
    net.log.push({ url, t: net.now });
    return new Promise((resolve, reject) => {
      net.pending.push({ due: net.now + latencyMs, url, resolve, reject });
    });
  };
  net.settle = () => {
    const due = net.pending.filter((p) => p.due <= net.now);
    net.pending = net.pending.filter((p) => p.due > net.now);
    for (const p of due) {
      let ans;
      try {
        ans = routes(p.url);
      } catch (e) {
        ans = { throws: true };
      }
      if (ans && ans.status) {
        const err = new Error(`HTTP ${ans.status}`);
        err.status = ans.status;
        p.reject(err);
      } else if (ans && ans.throws) p.reject(new Error('fetch failed'));
      else p.resolve(ans);
    }
  };
  net.count = (re) => net.log.filter((l) => re.test(l.url)).length;
  return net;
}

const flush = () => new Promise((r) => setImmediate(r));

/** Drive the module: `ticks` polls `stepMs` apart. */
async function run(mod, net, input, { from = 0, ms, stepMs = 50, each } = {}) {
  let out;
  let maxMs = 0;
  for (let t = from; t <= from + ms; t += stepMs) {
    if (net) {
      net.now = t;
      net.settle();
    }
    const inp = typeof input === 'function' ? input(t) : input;
    inp.nowMs = t;
    const t0 = process.hrtime.bigint();
    out = mod.update(inp);
    const dt = Number(process.hrtime.bigint() - t0) / 1e6;
    if (t > from + 5000) maxMs = Math.max(maxMs, dt);
    if (each) each(out, t);
    if (net && (t / stepMs) % 4 === 0) await flush();
  }
  await flush();
  return { out, maxMs };
}

function session(over) {
  return {
    gameMode: 'leaderboardChallenge', sessionType: 'practice', sessionIteration: 1, sessionKey: 'k1',
    trackId: 1849, layoutId: 1850, trackName: 'Imola', layoutName: 'Grand Prix', layoutLength: 4909,
    sectorStarts: [0, 0.33, 0.66], inMenus: false, inReplay: false, paused: false, ...over,
  };
}
function drv(over) {
  return {
    slotId: 0, userId: -1, name: '', classId: 1710, modelId: 0, className: 'Super Touring', carName: '', carNumber: 0,
    place: 1, placeClass: 1, completedLaps: 0, lapDistance: 0, lapFraction: 0, x: 0, y: 0, z: 0, yaw: 0, speed: 0,
    inPitlane: false, finishStatus: 0, currentLapValid: true, timeDeltaFront: -1, timeDeltaBehind: -1, numPitstops: 0,
    carWidth: 1.8, carLength: 4.5, isPlayer: false, ...over,
  };
}

function hostRoutes(extra) {
  return (url) => {
    if (/ratings\.json|\/iapi\//.test(url)) throw new Error('forbidden URL');
    if (extra) {
      const a = extra(url);
      if (a !== undefined) return a;
    }
    let m = /\/leaderboard\/listing\/0\?track=1850&car_class=class-1710&start=(\d+)&count=(\d+)&json=1$/.exec(url);
    if (m) return boardPage(Number(m[1]), Number(m[2]));
    if (/\/leaderboard\/\?track=1850&car_class=class-1710&json=1$/.test(url)) return load('total_raw.json');
    if (/\/multiplayer-rating\/servers\/$/.test(url)) return load('servers2.json');
    m = /\/multiplayer-rating\/user\/(\d+)\.json$/.exec(url);
    if (m) return Number(m[1]) === PLAYER ? load('user.json') : { status: 404 };
    return { status: 404 };
  };
}

/* ========================================================================== */
(async () => {
  console.log('\nModule — Leaderboard Challenge: the board, at modest rates');
  {
    const net = makeNet(hostRoutes());
    const mod = new R3eRanked({ fetchJson: net.fetchJson });
    const input = () => ({
      session: session(),
      drivers: [drv({ slotId: 0, userId: PLAYER, isPlayer: true }), drv({ slotId: 1, userId: -1, name: 'ghost' })],
      userId: PLAYER, classId: 1710, incidentPoints: -1, sessionBestMs: 113000,
    });
    const listingAt = [];
    let firstBoard = -1;
    let firstOwn = -1;
    const { out, maxMs } = await run(mod, net, input, {
      ms: 10 * 60 * 1000,
      each: (o, t) => {
        if (o.qualiBoard && firstBoard < 0) firstBoard = t;
        if (o.qualiBoard && o.qualiBoard.rows.some((r) => r.isOwn) && firstOwn < 0) firstOwn = t;
      },
    });
    for (const l of net.log) if (/\/leaderboard\//.test(l.url)) listingAt.push(l.t);
    const qb = out.qualiBoard;
    check('never ratings.json, never /iapi/', net.count(/ratings\.json|\/iapi\//) === 0);
    check('board appears after the first answer', firstBoard >= 0 && firstBoard < 2000, firstBoard);
    check('the player is found by the lazy page search within 3 min', firstOwn > 0 && firstOwn < 3 * 60 * 1000, `${(firstOwn / 1000).toFixed(0)} s`);
    check('rows = top 10 + the player ±5, player marked',
      qb && qb.rows.length === 21 && qb.rows.filter((r) => r.isOwn).length === 1 && qb.rows.find((r) => r.isOwn).rank === 453,
      qb && qb.rows.map((r) => r.rank).join(','));
    check('total from the board\'s total endpoint', qb && qb.total === 847, qb && qb.total);
    // 1:53.000 falls between the top 100 and the block round the player, so
    // the module interpolates; compare with the same math on what it held,
    // and with the truth.
    const truth = 1 + boardRows.filter((r) => r.userId !== PLAYER && r.lapMs < 113000).length;
    const heldRows = boardRows.filter((r) => r.rank <= 100 || (r.rank >= 403 && r.rank <= 502));
    const est = M.projectRank(heldRows, 113000, PLAYER);
    check('projected rank of this session\'s 1:53.000 (interpolated, within 3% of the truth)',
      qb && qb.projectedRank === est && Math.abs(est - truth) / truth <= 0.03, `${qb && qb.projectedRank} est ${est} truth ${truth}`);
    check('session best carried', qb && qb.sessionBestMs === 113000);
    let gapsOk = true;
    for (let i = 1; i < listingAt.length; i++) if (listingAt[i] - listingAt[i - 1] < 15000) gapsOk = false;
    check('≥ 15 s between any two board requests', gapsOk);
    const perMin = [];
    for (let m = 0; m < 10; m++) perMin.push(listingAt.filter((t) => t >= m * 60000 && t < (m + 1) * 60000).length);
    check('≤ 4 board requests in any minute', perMin.every((n) => n <= 4), perMin.join(','));
    const steady = listingAt.filter((t) => t >= 5 * 60000).length;
    check('steady state (player found): ~2 a minute (top + window) + the total every 5 min', steady <= 12, `${steady} in 5 min`);
    const top = net.log.filter((l) => /start=0&/.test(l.url)).map((l) => l.t);
    let topOk = true;
    for (let i = 1; i < top.length; i++) if (top[i] - top[i - 1] < 60000) topOk = false;
    check('top 100 refreshed no more than once a minute', topOk && top.length >= 9, `${top.length} in 10 min`);
    const srv = net.log.filter((l) => /servers\/$/.test(l.url)).map((l) => l.t);
    let srvOk = true;
    for (let i = 1; i < srv.length; i++) if (srv[i] - srv[i - 1] < 60000) srvOk = false;
    check('servers/ no more than once a minute', srvOk && srv.length >= 5 && srv.length <= 11, srv.length);
    check('the player\'s rating fetched once (ghost never)', net.count(/multiplayer-rating\/user\//) === 1 && out.ratings.get(PLAYER).rating === 1539.503);
    check('update() stays cheap (max poll after warm-up < 5 ms)', maxMs < 5, `${maxMs.toFixed(3)} ms`);
  }

  console.log('\nModule — our split marks the board rows');
  {
    const splitPlayers = [PLAYER, BOARD.rows[2][2], BOARD.rows[455][2]];
    const net = makeNet(hostRoutes((url) => (/servers\/$/.test(url)
      ? { result: [{ Server: { Players: splitPlayers, Settings: { TrackLayoutId: [1850], IsRanked: true } } }] }
      : undefined)));
    const mod = new R3eRanked({ fetchJson: net.fetchJson });
    const input = {
      session: session(), drivers: [drv({ userId: PLAYER, isPlayer: true })], userId: PLAYER, classId: 1710, incidentPoints: -1,
    };
    const { out } = await run(mod, net, input, { ms: 4 * 60 * 1000 });
    const flagged = out.qualiBoard.rows.filter((r) => r.inSplit).map((r) => r.rank).sort((a, b) => a - b);
    check('rows in our split carry inSplit (P3, us, P456)', flagged.join(',') === '3,453,456', flagged.join(','));
  }

  console.log('\nModule — ranked race: ratings, projections, request discipline');
  {
    // Race 1 of the fixtures: Brands National, 26 starters, the player 18th.
    const race = results.find((r) => r.parsed.starters.some((s) => s.userId === PLAYER) && r.parsed.layoutId === 12389);
    const st = race.parsed.starters.slice().sort((a, b) => a.finishPosition - b.finishPosition);
    const fit = fitRace(race.parsed.starters);
    const newbie = new Map(fit.map((f) => [f.userId, f.newbie]));
    const byId = new Map(st.map((s) => [s.userId, s]));
    let inflight = 0;
    let inflightMax = 0;
    const net = makeNet((url) => {
      const m = /\/multiplayer-rating\/user\/(\d+)\.json$/.exec(url);
      inflight--;
      if (!m) return { status: 404 };
      const s = byId.get(Number(m[1]));
      return { UserId: s.userId, Rating: s.ratingBefore, Reputation: s.repBefore, RacesCompleted: newbie.get(s.userId) ? 1 : 60 };
    }, 400);
    const raw = net.fetchJson;
    net.fetchJson = (url) => {
      inflight++;
      inflightMax = Math.max(inflightMax, inflight);
      return raw(url);
    };
    const mod = new R3eRanked({ fetchJson: (u) => net.fetchJson(u) });
    const own = st.find((s) => s.userId === PLAYER);
    const input = (key) => () => ({
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race', layoutId: 12389, sessionKey: key }),
      drivers: st.map((s, i) => drv({
        slotId: i, userId: s.userId, place: s.finishPosition, classId: 1710, isPlayer: s.userId === PLAYER,
        completedLaps: s.laps,
      })),
      userId: PLAYER, classId: 1710, incidentPoints: own.incidentPoints,
    });
    const { out } = await run(mod, net, input('race'), { ms: 60 * 1000 });
    const reqs = net.count(/multiplayer-rating\/user\//);
    check('one rating request per driver', reqs === st.length, `${reqs} for ${st.length}`);
    check('never more than 4 in flight', inflightMax <= 4, inflightMax);
    let worst = 0;
    for (const s of st) worst = Math.max(worst, Math.abs(out.ratingDelta.get(s.userId) - s.ratingChange));
    check('projected R± for every starter within ±0.6 of what RaceRoom awarded', out.ratingDelta.size === st.length && worst <= 0.6,
      `worst ${worst.toFixed(3)}`);
    check('R± is one decimal', [...out.ratingDelta.values()].every((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9));
    check(`our Rep± ${out.reputationDelta} vs awarded ${own.repChange} (corners ${out.corners})`,
      out.corners === 7 && Math.abs(out.reputationDelta - own.repChange) <= 0.02);
    check('ratings map carries rating / rep / races', out.ratings.get(PLAYER).reputation === own.repBefore);

    // Same session, minutes later: nothing refetched.
    await run(mod, net, input('race'), { from: 60 * 1000, ms: 9 * 60 * 1000, stepMs: 250 });
    check('no refetch within the session', net.count(/multiplayer-rating\/user\//) === st.length);
    // Next session (≥ 5 min after the fetch): one refresh each.
    await run(mod, net, input('race2'), { from: 10 * 60 * 1000, ms: 60 * 1000 });
    check('next session after 5 min: refreshed once', net.count(/multiplayer-rating\/user\//) === 2 * st.length,
      net.count(/multiplayer-rating\/user\//));

    // A practice session: ratings shown, no projection.
    const prac = await run(mod, net, () => ({ ...input('race2')(), session: session({ gameMode: 'multiplayerRanked', sessionType: 'practice', layoutId: 12389, sessionKey: 'race2' }) }), { from: 11 * 60 * 1000, ms: 1000 });
    check('practice: ratings yes, R± / Rep± no', prac.out.ratings.size === st.length && prac.out.ratingDelta.size === 0 && prac.out.reputationDelta === undefined);
  }

  console.log('\nModule — 404 means a first-timer; failures back off');
  {
    const net = makeNet((url) => (/\/user\/1\.json/.test(url) ? { status: 404 } : { throws: true }));
    const mod = new R3eRanked({ fetchJson: net.fetchJson });
    const input = {
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race' }),
      drivers: [drv({ userId: 1, isPlayer: true, place: 1 }), drv({ slotId: 1, userId: 2, place: 2 }), drv({ slotId: 2, userId: 3, place: 3 })],
      userId: 1, classId: 1710, incidentPoints: 0,
    };
    const { out } = await run(mod, net, input, { ms: 10 * 60 * 1000, stepMs: 100 });
    const r1 = out.ratings.get(1);
    check('404 → 1500 / 70 / 0 races', r1 && r1.rating === 1500 && r1.reputation === 70 && r1.races === 0, JSON.stringify(r1));
    check('…fetched once', net.count(/\/user\/1\.json/) === 1);
    const fails = net.count(/\/user\/2\.json/);
    check('network failures back off (≤ 8 tries in 10 min)', fails >= 3 && fails <= 8, fails);
    check('unfetched drivers: no rating shown, no delta', !out.ratings.has(2) && !out.ratingDelta.has(2));
    check('a rated driver still gets a projection against them (default 1500)', out.ratingDelta.has(1), out.ratingDelta.get(1));
  }

  console.log('\nModule — garbage, throws and no network');
  {
    const junk = [null, undefined, '', 'oops', 42, [], [1, 2], { context: 5 }, { result: 'x' }, { UserId: 'a', Rating: {} },
      { context: { c: { results: [{ global_index: 'x' }, null, 7] } } }];
    let i = 0;
    const net = makeNet(() => junk[i++ % junk.length], 50);
    const mod = new R3eRanked({ fetchJson: net.fetchJson });
    let threw = null;
    try {
      for (const mode of ['leaderboardChallenge', 'multiplayerRanked']) {
        await run(mod, net, {
          session: session({ gameMode: mode, sessionType: 'race' }),
          drivers: [drv({ userId: PLAYER, isPlayer: true }), drv({ slotId: 1, userId: 5, place: 2 })],
          userId: PLAYER, classId: 1710, incidentPoints: 3, sessionBestMs: 115000,
        }, { ms: 3 * 60 * 1000, stepMs: 100 });
      }
      // Nonsense input.
      mod.update({});
      mod.update({ session: null, drivers: null, nowMs: NaN });
      mod.update({ session: session(), drivers: [null, 5, {}], userId: 'x', classId: null, nowMs: 1 });
    } catch (e) {
      threw = e;
    }
    check('never throws on garbage answers or input', threw === null, threw && threw.message);

    const throwing = new R3eRanked({ fetchJson: () => { throw new Error('sync boom'); } });
    const notPromise = new R3eRanked({ fetchJson: () => 17 });
    let t2 = null;
    try {
      for (const m of [throwing, notPromise]) {
        await run(m, null, { session: session(), drivers: [drv({ userId: PLAYER, isPlayer: true })], userId: PLAYER, classId: 1710, incidentPoints: -1 }, { ms: 2000 });
      }
    } catch (e) {
      t2 = e;
    }
    check('a fetcher that throws or returns a non-promise is survived', t2 === null, t2 && t2.message);

    const off = new R3eRanked();
    const o = off.update({
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race', layoutId: 1850 }),
      drivers: [drv({ userId: PLAYER, isPlayer: true })], userId: PLAYER, classId: 1710, incidentPoints: 0, nowMs: 1,
    });
    check('no fetchJson: no ratings, corners still known', o.ratings.size === 0 && o.corners === 17);

    // The game's own ratings (driver_info, ranked races) need no network at all.
    const mem = new R3eRanked();
    const field = [
      drv({ userId: PLAYER, isPlayer: true, place: 2, rating: 2052, reputation: 98, completedLaps: 4 }),
      drv({ userId: 501, place: 1, rating: 1902, reputation: 71 }),
      drv({ userId: 502, place: 3, rating: 2094, reputation: 63 }),
    ];
    const om = mem.update({
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race', layoutId: 1850 }),
      drivers: field, userId: PLAYER, classId: 1710, incidentPoints: 0, nowMs: 1,
    });
    check('shared-memory ratings are used with no web profile', om.ratings.get(PLAYER)?.rating === 2052 && om.ratings.get(501)?.reputation === 71);
    check('...and drive the projection (winner up, 3rd down)', om.ratingDelta.get(501) > 0 && om.ratingDelta.get(502) < 0, JSON.stringify([...om.ratingDelta]));
    check('...and the reputation projection', typeof om.reputationDelta === 'number', String(om.reputationDelta));
  }

  console.log('\nModule — corners learned from published results, persisted');
  {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r3e-ranked-'));
    const file = path.join(tmp, 'sub', 'r3e-corners.json');
    const src = load(RESULT_FILES.find((f) => results.find((r) => r.file === f).parsed.layoutId === 1850));
    src.GetMpRaceResultResult.TrackLayoutId.Id = 99999; // pretend Imola is an unknown layout
    const career = {
      context: { c: { raceList: { GetUserMpRatingProgressResult: { Entries: [
        { RaceHash: 'old', RaceFinishTime: 100, TrackLayoutId: { Id: 5 } },
        { RaceHash: 'imola', RaceFinishTime: 200, TrackLayoutId: { Id: 99999 } },
      ] } } } },
    };
    const net = makeNet((url) => {
      if (/\/career\?json$/.test(url)) return career;
      if (/\/multiplayer\/results\/imola$/.test(url)) return src;
      if (/\/user\//.test(url)) return { UserId: PLAYER, Rating: 1600, Reputation: 80, RacesCompleted: 40 };
      return { status: 404 };
    });
    const mod = new R3eRanked({ fetchJson: net.fetchJson, cornersFile: file });
    const input = {
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race', layoutId: 99999 }),
      drivers: [drv({ userId: PLAYER, isPlayer: true, completedLaps: 4 })], userId: PLAYER, classId: 1710, incidentPoints: 4,
    };
    const { out } = await run(mod, net, input, { ms: 20 * 1000 });
    check('unknown layout → career → results → 17 corners', out.corners === 17, out.corners);
    check('…and Rep± appears', typeof out.reputationDelta === 'number');
    check('one career request, one results request', net.count(/career/) === 1 && net.count(/multiplayer\/results/) === 1);
    await flush();
    await new Promise((r) => setTimeout(r, 50));
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    check('written to cornersFile', saved && saved.corners && saved.corners['99999'] === 17, JSON.stringify(saved));
    const again = new R3eRanked({ cornersFile: file });
    check('a new instance reads it back', again.cornersFor(99999) === 17);
    check('memory-only without cornersFile', new R3eRanked().cornersFor(99999) === undefined);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  {
    // First race on a layout: no past race to learn from until this one is
    // published — which happens after the race, in the menus (user id -1).
    const src = load(RESULT_FILES.find((f) => results.find((r) => r.file === f).parsed.layoutId === 12389));
    src.GetMpRaceResultResult.TrackLayoutId.Id = 88888;
    let published = false;
    const net = makeNet((url) => {
      if (/\/career\?json$/.test(url)) {
        return { context: { c: { raceList: { GetUserMpRatingProgressResult: { Entries: published
          ? [{ RaceHash: 'new', RaceFinishTime: 300, TrackLayoutId: { Id: 88888 } }] : [] } } } } };
      }
      if (/\/multiplayer\/results\/new$/.test(url)) return src;
      if (/\/user\//.test(url)) return { UserId: PLAYER, Rating: 1600, Reputation: 80, RacesCompleted: 40 };
      return { status: 404 };
    });
    const mod = new R3eRanked({ fetchJson: net.fetchJson });
    const racing = {
      session: session({ gameMode: 'multiplayerRanked', sessionType: 'race', layoutId: 88888, sessionKey: 'r' }),
      drivers: [drv({ userId: PLAYER, isPlayer: true })], userId: PLAYER, classId: 1710, incidentPoints: 0,
    };
    await run(mod, net, racing, { ms: 5 * 60 * 1000, stepMs: 200 });
    check('first race on a layout: nothing to learn yet', mod.cornersFor(88888) === undefined && net.count(/career/) === 1, net.count(/career/));
    published = true;
    const menus = {
      session: session({ gameMode: 'unknown', sessionType: 'unknown', layoutId: -1, sessionKey: 'menu', inMenus: true }),
      drivers: [], userId: -1, classId: -1, incidentPoints: -1,
    };
    await run(mod, net, menus, { from: 5 * 60 * 1000 + 200, ms: 3 * 60 * 1000, stepMs: 200 });
    check('after the race (in the menus, user id -1) its result teaches the layout: 7 corners', mod.cornersFor(88888) === 7, mod.cornersFor(88888));
    check('…within a few career requests', net.count(/career/) <= 4, net.count(/career/));
  }

  renderTests();
  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

/* ========================================================================== */
/*  Rendering                                                                 */
/* ========================================================================== */

function makeElement(tag) {
  const el = {
    tagName: tag,
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    title: '',
    children: [],
    attrs: {},
    parentNode: null,
    style: { setProperty() {}, removeProperty() {} },
    appendChild(c) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    get childNodes() {
      return this.children;
    },
    insertBefore(c, ref) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.push(c);
      return c;
    },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    querySelector(sel) {
      const m = /\[data-role="([^"]+)"\]/.exec(sel);
      if (!m) return null;
      const walk = (e) => {
        if (e.attrs && e.attrs['data-role'] === m[1]) return e;
        for (const c of e.children) {
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    toggled: new Set(),
    classList: {
      add(c) { el.toggled.add(c); },
      remove(c) { el.toggled.delete(c); },
      contains(c) { return el.toggled.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !el.toggled.has(c) : !!force;
        if (on) el.toggled.add(c);
        else el.toggled.delete(c);
        return on;
      },
    },
  };
  return el;
}

const fmt = {
  UNKNOWN: -1,
  has: (v) => typeof v === 'number' && v > -1,
  gap: (v) => (typeof v === 'number' ? `+${v.toFixed(1)}` : '—'),
  intVal: (v) => (typeof v === 'number' ? String(Math.round(v)) : '—'),
  lapTime: (v) => (typeof v === 'number' && v > 0 ? v.toFixed(3) : '—'),
  delta: (v) => (typeof v === 'number' ? v.toFixed(2) : '—'),
  relGap: (v) => (typeof v === 'number' ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'),
};

function sandboxFor(search, register) {
  const sb = {
    console, Date, Set, Map, Math, JSON, isFinite, parseInt, URLSearchParams,
    setInterval: () => 0,
    clearInterval: () => {},
    fetch: () => Promise.reject(new Error('no server')),
    document: { createElement: makeElement, createElementNS: (_ns, tag) => makeElement(tag) },
    window: {
      location: { search: search || '' },
      ApexOverlay: {
        registerWidget: register,
        classColor: () => '#fff',
        classLabel: (c) => String(c),
        sessionStrip: () => () => {},
        playerLapsCompleted: () => -1,
      },
      ApexAppearance: { onStandings() {}, onRelative() {} },
    },
  };
  sb.window.window = sb.window;
  return sb;
}

const ctxBase = {
  fmt,
  penaltyBadge: () => '',
  penaltyBadgeTitle: () => '',
  driverBadgeLabel: (b) => b || '',
  applyRankBadge: () => {},
  critPulse: () => {},
  classAbbrev: (c) => String(c).slice(0, 3),
  classColor: () => '#fff',
  classLabel: (c) => String(c),
};

function mountWidget(file, search) {
  let widget = null;
  const sb = sandboxFor(search, (_id, w) => { widget = w; });
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'widgets', file), 'utf8'), sb, { filename: file });
  const root = makeElement('div');
  const m = makeElement('div');
  m.setAttribute('data-role', 'mount');
  root.appendChild(m);
  widget.init(root);
  const all = (pred) => {
    const out = [];
    const walk = (e, hidden) => {
      const h = hidden || e.hidden;
      if (pred(e, h)) out.push(e);
      for (const c of e.children) walk(c, h);
    };
    walk(root, false);
    return out;
  };
  return { widget, root, all, update: (frame) => widget.update(frame, ctxBase) };
}

function renderTests() {
  console.log('\nStandings — RaceRoom ranked race columns');
  const field = [
    { r3eRating: 2282.5, r3eRatingDelta: 2.26, r3eReputation: 93.7 },
    { r3eRating: 1530.3, r3eRatingDelta: 9.2, r3eReputation: 74.2, r3eReputationDelta: 4.447, isPlayer: true },
    { r3eRating: 1975.2, r3eRatingDelta: -30.13, r3eReputation: 66.5 },
    { r3eRating: 1500, r3eRatingDelta: 0.02, r3eReputation: 70 },
    {},
  ].map((x, i) => ({
    slotId: i, position: i + 1, classPosition: i + 1, driverName: `Driver ${i + 1}`, carNumber: String(i + 1),
    carClass: 'Super Touring', lapsCompleted: 5, gapToLeaderSec: i, gapToClassLeaderSec: i, isPlayer: false, ...x,
  }));
  const frame = (over) => ({ source: 'r3e', standings: field, session: {}, player: {}, r3e: { gameMode: 'multiplayerRanked' }, ...over });

  const s = mountWidget('standings.js');
  s.update(frame());
  const attrs = ['data-vecol', 'data-ir', 'data-irdelta', 'data-rep'].map((k) => s.root.getAttribute(k)).join(',');
  check('VE off, RTG / R± / REP open', attrs === 'off,on,on,on', attrs);
  const heads = s.all((e) => /standings__head /.test(e.className)).map((e) => e.textContent);
  check('headings relabelled RTG / R± and REP', heads.includes('RTG') && heads.includes('R±') && heads.includes('REP') && !heads.includes('IR'), heads.join(' '));
  const cells = (cls) => s.all((e) => e.className === 'standings__cell standings__' + cls).map((e) => e);
  // The figure sits in the cell's value span (the iRacing pill's left half,
  // drawn plain on RaceRoom: data-irpill off).
  const irText = (e) => (e.children && e.children.length ? e.children.map((c) => c.textContent).join('') : e.textContent);
  check('rating written whole', cells('ir').map(irText).join('|') === '2283|1530|1975|1500|—', cells('ir').map(irText).join('|'));
  check('…plain, not the iRacing pill', s.root.getAttribute('data-irpill') === 'off');
  const chips = s.all((e) => e.className === 'standings__irchip');
  check('R± one decimal, signed, coloured',
    chips[0].textContent === '+2.3' && chips[0].getAttribute('data-state') === 'gain' &&
      chips[2].textContent === '−30.1' && chips[2].getAttribute('data-state') === 'loss' &&
      chips[3].textContent === '0.0' && chips[3].getAttribute('data-state') === 'flat' && chips[4].textContent === '',
    chips.map((c) => c.textContent).join('|'));
  const reps = cells('rep');
  check('REP whole, banded good / ok / warn',
    reps.map((e) => e.getAttribute('data-rep')).join(',') === 'good,ok,warn,ok,none' &&
      s.all((e) => e.className === 'standings__rep-text').map((e) => e.textContent).join('|') === '94|74|67|70|—',
    reps.map((e) => e.getAttribute('data-rep')).join(','));
  const repd = s.all((e) => e.className === 'standings__repchip');
  check('Rep± on our row only', repd.filter((e) => !e.hidden).length === 1 && repd[1].textContent === '+4.4' && repd[1].getAttribute('data-state') === 'gain',
    repd.map((e) => (e.hidden ? '' : e.textContent)).join('|'));

  const off = mountWidget('standings.js', '?standings=all,lic=off,irdelta=off');
  off.update(frame());
  check('?standings=lic=off drops REP, irdelta=off drops R±',
    ['data-ir', 'data-irdelta', 'data-rep'].map((k) => off.root.getAttribute(k)).join(',') === 'on,off,off');

  s.update({ source: 'lmu', standings: field.map((r) => ({ ...r, r3eRating: undefined, r3eRatingDelta: undefined, r3eReputation: undefined, r3eReputationDelta: undefined })), session: {}, player: {} });
  const back = ['data-vecol', 'data-ir', 'data-irdelta', 'data-rep'].map((k) => s.root.getAttribute(k)).join(',');
  const heads2 = s.all((e) => /standings__head /.test(e.className)).map((e) => e.textContent);
  check('an LMU frame after it restores VE and the IR headings', back === 'on,off,off,off' && heads2.includes('IR'), back);

  console.log('\nStandings — ranked qualifying board');
  const lcField = [
    { slotId: 0, position: 1, driverName: 'Driver 1', carClass: 'Super Touring', isPlayer: true, lapsCompleted: 3 },
    { slotId: 1, position: 2, driverName: 'Driver 1', carClass: 'Super Touring', isPlayer: false, lapsCompleted: 0 },
  ];
  const lc = mountWidget('standings.js');
  const mainHidden = () => lc.all((e) => e.className === 'standings__table')[0].hidden;
  const boardTbl = () => lc.all((e) => e.className === 'standings__table standings__board')[0];
  const note = () => lc.all((e) => e.className === 'standings__board-note')[0];
  lc.update({ source: 'r3e', standings: lcField, session: {}, player: {}, r3e: { gameMode: 'leaderboardChallenge' } });
  check('no board yet: the tower (player + ghost) with a loading note',
    !mainHidden() && boardTbl().hidden && !note().hidden && lc.all((e, h) => !h && /standings__row\b/.test(e.className)).length === 2);

  const ownRow = boardRows.find((r) => r.userId === PLAYER);
  const shown = M.windowRows(boardRows, PLAYER).map((r) => ({ ...r, isOwn: r.userId === PLAYER || undefined, inSplit: r.rank === 3 || undefined }));
  const sessionBest = ownRow.lapMs - 1500;
  const projectedRank = M.projectRank(boardRows, sessionBest, PLAYER);
  const qb = { fetchedAt: 1, total: 847, rows: shown, sessionBestMs: sessionBest, projectedRank };
  lc.update({ source: 'r3e', standings: lcField, session: {}, player: {}, r3e: { gameMode: 'leaderboardChallenge', qualiBoard: qb } });
  check('board replaces the tower, note gone', mainHidden() && !boardTbl().hidden && note().hidden);
  const head = lc.all((e, h) => !h && (e.className === 'standings__group-label' || e.className === 'standings__group-count')).map((e) => e.textContent);
  check('header "RANKED QUALI · 847 DRIVERS"', head.join(' · ') === 'RANKED QUALI · 847 DRIVERS', head.join(' · '));
  const bRows = boardTbl().children[2].children.slice(1);
  const kinds = bRows.map((r) => (/board-gap/.test(r.className) ? '~' : /--session/.test(r.className) ? 'S' + r.children[0].textContent : r.children[0].textContent));
  check(`rows: top 10, a gap, the session row at ${projectedRank}, a gap, 448–458`,
    kinds.join(',') === ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '~', 'S' + projectedRank, '~', '448', '449', '450', '451', '452', '453', '454', '455', '456', '457', '458'].join(','),
    kinds.join(','));
  const me = bRows.find((r) => /--player/.test(r.className));
  check('our board row highlighted', me && me.children[0].textContent === '453');
  const p1 = bRows[0];
  const p2 = bRows[1];
  check('P1 gap "—", others "+x.xxx" to P1',
    p1.children[4].textContent === '—' && p2.children[4].textContent === '+' + ((boardRows[1].lapMs - boardRows[0].lapMs) / 1000).toFixed(3),
    `${p1.children[4].textContent} ${p2.children[4].textContent}`);
  check('lap time column', p1.children[3].textContent === (boardRows[0].lapMs / 1000).toFixed(3));
  const div = p1.children[1].children[0];
  check('division chip', div && div.className === 'standings__div' && div.textContent === boardRows[0].division && div.getAttribute('data-div') === boardRows[0].division.toLowerCase());
  check('split marker on P3 only', bRows.filter((r) => r.children[5] && r.children[5].children[0] && !/is-off/.test(r.children[5].children[0].className)).map((r) => r.children[0].textContent).join(',') === '3');

  // Session best not better than the board time: no session row, no gap for it.
  lc.update({ source: 'r3e', standings: lcField, session: {}, player: {}, r3e: { gameMode: 'leaderboardChallenge', qualiBoard: { ...qb, sessionBestMs: ownRow.lapMs + 300, projectedRank: 460 } } });
  const kinds2 = boardTbl().children[2].children.slice(1).map((r) => (/board-gap/.test(r.className) ? '~' : /--session/.test(r.className) ? 'S' : r.children[0].textContent));
  check('slower session lap: no session row', !kinds2.includes('S') && kinds2.filter((k) => k === '~').length === 1, kinds2.join(','));

  // Out of the Leaderboard Challenge: the tower comes back.
  lc.update(frame());
  check('back in a race: tower shown, board hidden', !mainHidden() && boardTbl().hidden && note().hidden);

  console.log('\nRelative — RaceRoom rating and reputation');
  const rel = mountWidget('relative.js');
  const relField = [
    { r3eRating: 1539.5, r3eRatingDelta: 3.21, r3eReputation: 78.6, r3eReputationDelta: 0.42, isPlayer: true },
    { r3eRating: 2282.5, r3eReputation: 93.7 },
    { r3eRating: 980, r3eReputation: 55 },
    {},
  ].map((x, i) => ({ slotId: i, position: i + 1, driverName: `D${i}`, carClass: 'ST', relativeGapSec: i, isPlayer: false, ...x }));
  rel.update({ source: 'r3e', relative: relField, standings: relField, player: {}, session: {} });
  const irs = rel.all((e) => e.className === 'relative__cell relative__ir').map((e) => e.textContent);
  check('IR cell carries the rating (short form)', rel.root.getAttribute('data-ir') === 'on' && irs.join('|') === '1.5k|2.3k|980|', irs.join('|'));
  const chipsR = rel.all((e) => e.className === 'relative__lic');
  check('the chip carries the reputation, banded',
    chipsR.map((c) => (c.hidden ? '' : c.textContent + ':' + c.getAttribute('data-rep'))).join('|') === '79:ok|94:good|55:warn|',
    chipsR.map((c) => (c.hidden ? '' : c.textContent + ':' + c.getAttribute('data-rep'))).join('|'));
  check('projections on the tooltips', /\+3\.2 if the race finished now/.test(rel.all((e) => e.className === 'relative__cell relative__ir')[0].title) &&
    /\+0\.42/.test(chipsR[0].title), chipsR[0].title);
  const relOff = mountWidget('relative.js', '?relative=ir=off,lic=off');
  relOff.update({ source: 'r3e', relative: relField, standings: relField, player: {}, session: {} });
  check('?relative=ir=off,lic=off drops both', relOff.root.getAttribute('data-ir') === 'off' && relOff.all((e) => e.className === 'relative__lic').every((c) => c.hidden));

  console.log('\nStylesheet');
  const css = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'css', 'overlay.css'), 'utf8');
  for (const sel of ['[data-rep="off"] .standings__rep', '.standings__repchip[hidden]', '.standings__row--session', '.standings__div', '.standings__splitflag.is-off', '.relative__lic[data-rep="warn"]']) {
    check(`overlay.css has ${sel}`, css.includes(sel));
  }
}
