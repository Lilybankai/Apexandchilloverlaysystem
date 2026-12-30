/**
 * scripts/test-plannerlink.js: our pit stops into the stint plan, end to end offline.
 * -----------------------------------------------------------------------------
 * src/telemetry/plannerLink.ts (session identity, link choice, our pit edges, the
 * tyre change) and electron/planner-link.js (which PC sends, the queue, the
 * switch), against a pretend server that enforces what the real functions do: the
 * link key is compared word for word, and (event, phase, lap) is unique.
 *
 * The centrepiece is a driver swap across two PCs: `in` must come from the old
 * driver's PC and `out` from the new driver's, each judged by team-cloud's own
 * eligibleToPublish on the frame the edge lands on.
 *
 * Run: node scripts/test-plannerlink.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PL = require('../dist/telemetry/plannerLink.js');
const { createPlannerLink, transientFailure, describeStop, MAX_REPLAY_AGE_MS } = require('../electron/planner-link.js');
const { eligibleToPublish } = require('../electron/team-cloud.js');
const { buildTeamSnapshot } = require('../electron/team-snapshot.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
};
const near = (a, b, tol = 1) => typeof a === 'number' && Math.abs(a - b) <= tol;

/* -------------------------------------------------------------------------- */
/*  Pure pieces                                                               */
/* -------------------------------------------------------------------------- */

console.log('\nSession identity');
{
  const t = Date.parse('2026-10-24T14:30:10Z');
  const s = { type: 'race', track: 'Circuit de la Sarthe', serverName: 'League', elapsedSec: 600 };
  const k = PL.sessionKeyOf(s, t);
  check('track|type|server|start', k === 'Circuit de la Sarthe|race|League|2026-10-24T14:20Z', k);
  check('a PC 50 s skewed is the same session', PL.sameSession(k, PL.sessionKeyOf(s, t + 50_000)));
  check('another race an hour later is not', !PL.sameSession(k, PL.sessionKeyOf(s, t + 3_600_000)));
  check('qualifying at the same start is not', !PL.sameSession(k, PL.sessionKeyOf({ ...s, type: 'qualifying' }, t)));
  check('another server is not', !PL.sameSession(k, PL.sessionKeyOf({ ...s, serverName: 'Other' }, t)));
  check('no session, no key', PL.sessionKeyOf(null, t) === '' && PL.sessionKeyOf({ type: 'race', track: '' }, t) === '');
}

{
  const f = (o, top = {}) => ({ connected: true, session: { type: 'race', scheduledLengthSec: 6 * 3600, ...o }, ...top });
  check('six hours is an endurance race', PL.isEnduranceRace(f({})) && PL.isEnduranceRace(f({ scheduledLengthSec: 3590 })));
  check('a sprint, practice, a replay, demo and a race to laps are not', ![f({ scheduledLengthSec: 1800 }), f({ type: 'practice' }), f({ replay: true }), f({}, { connected: false }), f({ scheduledLengthSec: -1 }), null].some((x) => PL.isEnduranceRace(x)));
  const ir = { type: 'race', track: 'Spa', sessionId: 'ir-1-2', elapsedSec: 60 };
  check('iRacing sessions are told apart by their own id', !PL.sameSession(PL.sessionKeyOf(ir, 6e10), PL.sessionKeyOf({ ...ir, sessionId: 'ir-1-3' }, 6e10)));
  check('a bar in a server name does not break the key', PL.sameSession(PL.sessionKeyOf({ ...ir, serverName: 'A|B' }, 6e10), PL.sessionKeyOf({ ...ir, serverName: 'A|B' }, 6e10 + 50_000)));
}

console.log('\nWhen the car will stop');
{
  const f = (fuel, row = {}, session = {}) => ({ session: { phase: 'green', timeRemainingSec: 7200, ...session }, fuel, standings: [{ isOwn: true, avg5Sec: 100, lapFraction: 0.25, inPit: false, ...row }] });
  const both = PL.liveCarOf(f({ lapsRemaining: 12.9, virtualEnergyLapsRemaining: 8.5 }));
  check('the one that runs out first decides, at the end of a whole lap', both.lapsLeft === 8.5 && both.boxInSec === 775 && both.flagInSec === 7200, JSON.stringify(both));
  check('less than a lap left: the end of this one', PL.liveCarOf(f({ lapsRemaining: 0.3 })).boxInSec === 75);
  check('no pace yet, a guessed burn or none: only the flag', [f({ lapsRemaining: 9 }, { avg5Sec: undefined }), f({ lapsRemaining: 9, perLapEstimated: true }), f({ lapsRemaining: -1 }), f(undefined)].every((x) => { const c = PL.liveCarOf(x); return c.boxInSec === undefined && c.flagInSec === 7200; }));
  check('nothing in the pit lane, before the start or after the flag', [f({ lapsRemaining: 9 }, { inPit: true }), f({ lapsRemaining: 9 }, {}, { phase: 'formation' }), f({ lapsRemaining: 9 }, {}, { phase: 'checkered' }), null].every((x) => PL.liveCarOf(x) === null));
}

console.log('\nLink selection');
{
  const key = 'Spa|race|League|2026-10-24T14:00Z';
  const START = Date.parse('2026-10-24T14:00:00Z');
  const ev = (id, match, extra = {}) => ({ event_id: id, event_name: `Event ${id}`, match, start_at_utc: '2026-10-24T14:00:00+00:00', ...extra });
  const one = PL.decideLink([ev('a', 2), ev('b', 1), ev('c', 0)], key, START);
  check('single match = 2 → link automatically', one.kind === 'auto' && one.candidate.event_id === 'a', one.kind);
  const two = PL.decideLink([ev('a', 2), ev('b', 2)], key, START);
  check('two full matches → the driver chooses', two.kind === 'choose' && two.candidates.length === 2, two.kind);
  const partial = PL.decideLink([ev('a', 1), ev('b', 0)], key, START);
  check('only partial matches → the driver chooses', partial.kind === 'choose', partial.kind);
  const at = (min) => PL.decideLink([ev('a', 2)], key, START + min * 60_000).kind;
  check('a practice race two hours before does not start the plan', at(-120) === 'choose' && at(-21) === 'choose' && at(-19) === 'auto' && at(300) === 'auto');
  check('no events → none', PL.decideLink([], key, START).kind === 'none' && PL.decideLink(null, key, START).kind === 'none');
  const adopt = PL.decideLink(
    [ev('a', 2), ev('b', 1, { linked_session: 'Spa|race|League|2026-10-24T14:01Z' })],
    key, START,
  );
  check('an event already linked to THIS session wins, with its key', adopt.kind === 'adopt' && adopt.candidate.event_id === 'b'
    && adopt.sessionKey === 'Spa|race|League|2026-10-24T14:01Z', adopt.kind);
  const stale = PL.decideLink([ev('a', 2, { linked_session: 'Spa|race|League|2026-10-23T14:00Z' })], key, START);
  check('linked to yesterday\'s race → still auto (re-link)', stale.kind === 'auto');
}

console.log('\ntyre_change from wear');
{
  const W = [0.6, 0.62, 0.58, 0.61];
  check('all four rose → new4', PL.tyreChangeFromWear(W, [1, 1, 1, 1]) === 'new4');
  check('FL + FR → fronts', PL.tyreChangeFromWear(W, [1, 1, 0.58, 0.61]) === 'fronts');
  check('RL + RR → rears', PL.tyreChangeFromWear(W, [0.6, 0.62, 1, 1]) === 'rears');
  check('FL + RL → left', PL.tyreChangeFromWear(W, [1, 0.62, 1, 0.61]) === 'left');
  check('FR + RR → right', PL.tyreChangeFromWear(W, [0.6, 1, 0.58, 1]) === 'right');
  check('none rose → none', PL.tyreChangeFromWear(W, [0.6, 0.62, 0.58, 0.61]) === 'none');
  check('a sampling wobble is not a change', PL.tyreChangeFromWear(W, [0.61, 0.63, 0.59, 0.62]) === 'none');
  check('one corner → no word for it (left empty)', PL.tyreChangeFromWear(W, [1, 0.62, 0.58, 0.61]) === undefined);
  check('diagonal → no word for it', PL.tyreChangeFromWear(W, [1, 0.62, 0.58, 1]) === undefined);
  check('no reading either side → undefined', PL.tyreChangeFromWear(undefined, [1, 1, 1, 1]) === undefined);
}

console.log('\nHelpers');
check('offline is retried', transientFailure({ ok: false, status: 0 }));
check('5xx is retried', transientFailure({ ok: false, status: 503 }));
check('RPC not deployed yet (404) is retried', transientFailure({ ok: false, status: 404 }));
check('a 400 is not', !transientFailure({ ok: false, status: 400 }));
check('"Stint 27 ended"', describeStop('in', { status: 'ended', stint_seq: 27 }) === 'Stint 27 ended');

/* -------------------------------------------------------------------------- */
/*  A mocked planner                                                          */
/* -------------------------------------------------------------------------- */

function mockServer({ candidates } = {}) {
  const srv = {
    link: null,
    linkEvent: null,
    calls: [],
    stops: new Map(),
    seq: 1,
    offline: false,
    refuse: false,
    candidates:
      candidates ||
      (() => [{ event_id: 'ev1', event_name: 'LMU 24 Hours of Le Mans', team_name: 'Apex & Chill', match: 2, start_at_utc: '2026-10-24T14:00:00+00:00', linked_session: srv.link }]),
    auth(pc) {
      return {
        stateForUi: () => ({ signedIn: true }),
        rpc: async (fn, body) => {
          srv.calls.push({ pc, fn, body: JSON.parse(JSON.stringify(body)) });
          if (srv.offline) return { ok: false, status: 0, error: 'offline' };
          if (srv.refuse && fn === 'planner_report_stop') return { ok: false, status: 400, error: 'bad data' };
          const ok = (b) => ({ ok: true, status: 200, body: b });
          switch (fn) {
            case 'planner_link_candidates':
              return ok(srv.candidates());
            case 'planner_link_event':
              srv.link = body.p_session_key;
              srv.linkEvent = body.p_event;
              return ok(null);
            case 'planner_report_stop': {
              if (body.p_session_key !== srv.link || body.p_event !== srv.linkEvent) return ok({ status: 'not_linked' });
              const id = `${body.p_phase}|${body.p_lap}`;
              if (srv.stops.has(id)) return ok({ status: 'duplicate' });
              srv.stops.set(id, body);
              if (body.p_phase === 'start') return ok({ status: 'started' });
              if (body.p_phase === 'in') return ok({ status: 'ended', stint_seq: srv.seq++ });
              return ok({ status: body.p_data && body.p_data.drive_through ? 'reverted' : 'filled' });
            }
            case 'planner_report_live':
              return ok({ status: body.p_session_key === srv.link && body.p_event === srv.linkEvent ? 'ok' : 'not_linked' });
            default:
              return { ok: false, status: 404, error: `no ${fn}` };
          }
        },
      };
    },
    of(pc, fn) {
      return srv.calls.filter((c) => (!pc || c.pc === pc) && c.fn === fn);
    },
  };
  return srv;
}

/* -------------------------------------------------------------------------- */
/*  A scripted race seen from one or two PCs                                  */
/* -------------------------------------------------------------------------- */

const STEP = 250;
const T0 = Date.parse('2026-10-24T14:00:00Z');

/** Shared truth about the race; each PC renders its own frame of it. */
function race() {
  return {
    t: T0,
    phase: 'formation',
    length: 24 * 3600,
    source: 'lmu',
    driver: 'Alice',
    laps: 0,
    inPit: false,
    speed: 60,
    wear: [1, 1, 1, 1],
    fuel: 90,
  };
}

function corner(w) {
  return { wear: w, tempC: 80, compound: 'Medium' };
}

/** The frame PC `user` (clock skew `skewMs`) would see right now. */
function frameFor(r, user, skewMs = 0) {
  const local = r.driver === user;
  const us = {
    slotId: 1, position: 1, classPosition: 1, driverName: r.driver, carNumber: '12', teamName: 'Apex & Chill',
    carClass: 'GT3', lapsCompleted: r.laps, inPit: r.inPit, speedMps: r.speed, virtualEnergy: 0.5,
    lastLapSec: 120, bestLapSec: 119, gapToLeaderSec: 0, gapToAheadSec: 0, lapsBehind: 0, isPlayer: true,
    ...(local ? { isOwn: true } : { teammateDriving: true }),
  };
  return {
    connected: true,
    source: r.source,
    timestamp: r.t + skewMs,
    session: {
      type: 'race', phase: r.phase, flag: 'green', track: 'Circuit de la Sarthe', serverName: 'League',
      elapsedSec: (r.t - T0) / 1000, scheduledLengthSec: r.length, trackLengthM: 13626, onTrack: true,
    },
    player: {
      slotId: 1, position: 1, speedKph: r.speed * 3.6,
      tyres: { frontLeft: corner(r.wear[0]), frontRight: corner(r.wear[1]), rearLeft: corner(r.wear[2]), rearRight: corner(r.wear[3]) },
      ...(local ? {} : { relayed: { driverName: r.driver, ageSec: 1 } }),
    },
    fuel: { levelLiters: r.fuel, perLapAvgLiters: 3 },
    standings: [us],
  };
}

const eligible = (frame) => eligibleToPublish(frame, buildTeamSnapshot(frame, frame.timestamp));

function pc(srv, r, user, { skewMs = 0, storePath = null, allowed } = {}) {
  const inst = createPlannerLink({
    auth: srv.auth(user),
    lib: PL,
    storePath,
    now: () => r.t + skewMs,
    eligible,
    ...(allowed ? { allowed } : {}),
  });
  return {
    user,
    inst,
    async step() {
      inst.noteFrame(frameFor(r, user, skewMs));
      await inst.tick();
      await inst.settled();
    },
  };
}

async function advance(r, pcs, n, mutate) {
  for (let i = 0; i < n; i++) {
    r.t += STEP;
    if (mutate) mutate(i);
    for (const p of pcs) await p.step();
  }
}

async function lap(r, pcs, n = 1) {
  for (let i = 0; i < n; i++) {
    r.laps++;
    r.wear = r.wear.map((w) => Math.round((w - 0.03) * 1000) / 1000);
    r.fuel -= 3;
    await advance(r, pcs, 4);
  }
}

/** Our stop: crawl in, stand `stillSec`, maybe swap driver / tyres / fuel, crawl out. */
async function ourStop(r, pcs, { stillSec = 30, swapTo = null, tyres = true, fuelTo = 85, serviced = true } = {}) {
  r.inPit = true;
  r.speed = 16;
  await advance(r, pcs, 8);
  r.speed = 0;
  const n = (stillSec * 1000) / STEP;
  const fuelFrom = r.fuel;
  await advance(r, pcs, n, (i) => {
    if (serviced) r.fuel = fuelFrom + ((fuelTo - fuelFrom) * (i + 1)) / n;
    if (swapTo && i === Math.floor(n / 2)) r.driver = swapTo;
    if (tyres && i === n - 4) r.wear = [1, 1, 1, 1];
  });
  r.speed = 16;
  await advance(r, pcs, 8);
  r.inPit = false;
  r.speed = 60;
  await advance(r, pcs, 8);
}

/* -------------------------------------------------------------------------- */
/*  Driver swap across two PCs                                                */
/* -------------------------------------------------------------------------- */

async function swapScenario() {
  console.log('\nDriver swap across two PCs');
  const srv = mockServer();
  const r = race();
  // Bob's clock runs 40 s ahead: his derived session start rounds to the next
  // minute, so his own key differs from Alice's and he must ADOPT hers.
  const A = pc(srv, r, 'Alice');
  const B = pc(srv, r, 'Bob', { skewMs: 40_000 });
  const both = [A, B];

  await advance(r, both, 8);
  check('Alice\'s PC auto-linked the single full match', srv.of('Alice', 'planner_link_event').length === 1
    && A.inst.linkState('ev1').linked && A.inst.linkState('ev1').auto);
  const keyA = srv.link;
  const keyB = PL.sessionKeyOf(frameFor(r, 'Bob', 40_000).session, r.t + 40_000);
  check('the two PCs derive different keys for the same race', keyA !== keyB && PL.sameSession(keyA, keyB), `${keyA} / ${keyB}`);
  check('Bob\'s PC adopted Alice\'s key instead of re-linking its own', srv.link === keyA && B.inst.linkState('ev1').linked
    && srv.of('Bob', 'planner_link_event').length === 0);

  r.phase = 'green';
  await advance(r, both, 4);
  const starts = srv.of(null, 'planner_report_stop').filter((c) => c.body.p_phase === 'start');
  check('start sent once, from the driving PC', starts.length === 1 && starts[0].pc === 'Alice', starts.map((c) => c.pc).join());
  check('… for lap 0, just now', starts[0] && starts[0].body.p_lap === 0 && starts[0].body.p_ago_sec < 2);

  await lap(r, both, 10);
  const callsBefore = srv.calls.length;
  await ourStop(r, both, { stillSec: 30, swapTo: 'Bob', tyres: true, fuelTo: 85 });
  const stopCalls = srv.calls.slice(callsBefore).filter((c) => c.fn === 'planner_report_stop');
  const ins = stopCalls.filter((c) => c.body.p_phase === 'in');
  const outs = stopCalls.filter((c) => c.body.p_phase === 'out');
  check('in: once, from the OLD driver\'s PC', ins.length === 1 && ins[0].pc === 'Alice', ins.map((c) => c.pc).join());
  check('… at the laps completed at pit entry, with the stint\'s laps', ins[0] && ins[0].body.p_lap === 10 && ins[0].body.p_data.laps === 10);
  check('out: once, from the NEW driver\'s PC', outs.length === 1 && outs[0].pc === 'Bob', outs.map((c) => c.pc).join());
  const d = outs[0] ? outs[0].body.p_data : {};
  check('… same lap as in', outs[0] && outs[0].body.p_lap === 10);
  check('… tyre_change new4 (Bob saw Alice\'s wear over the relay)', d.tyre_change === 'new4', d.tyre_change);
  check('… fuel added', near(d.fuel_added_l, 85 - 60, 1), d.fuel_added_l);
  check('… stationary and lane times', near(d.stationary_sec, 30, 0.6) && d.lane_sec > d.stationary_sec, `${d.stationary_sec} / ${d.lane_sec}`);
  check('… drivers either side', d.driver_in === 'Alice' && d.driver_out === 'Bob');
  check('… not a drive-through', d.drive_through === false);
  check('… in_ago_sec covers the whole visit', d.in_ago_sec >= d.lane_sec, d.in_ago_sec);
  check('… stamped with the session key the server holds', outs[0] && outs[0].body.p_session_key === keyA);
  check('the server took both (no not_linked)', srv.stops.has('in|10') && srv.stops.has('out|10'));
  check('Alice\'s PC says "Stint 1 ended"', A.inst.linkState('ev1').lastSent.text === 'Stint 1 ended');

}

/* -------------------------------------------------------------------------- */
/*  Retry queue                                                               */
/* -------------------------------------------------------------------------- */

async function queueScenario() {
  console.log('\nRetry queue');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-planner-'));
  const storePath = path.join(dir, 'planner-link.json');
  try {
    const srv = mockServer();
    const r = race();
    const A = pc(srv, r, 'Alice', { storePath });
    await advance(r, [A], 4);
    r.phase = 'green';
    await advance(r, [A], 4);
    await lap(r, [A], 6);
    check('linked and started', srv.stops.has('start|0'));

    srv.offline = true;
    await ourStop(r, [A], { stillSec: 20, tyres: false });
    const saved = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    check('offline: in and out wait in the persisted queue', saved.queue.length === 2
      && saved.queue[0].phase === 'in' && saved.queue[1].phase === 'out', saved.queue.map((q) => q.phase).join());
    check('… and the switch says so', A.inst.linkState('ev1').queued === 2);

    // The app restarts while still offline; the network comes back 40 s later.
    const B = pc(srv, r, 'Alice', { storePath });
    srv.offline = false;
    r.t += 40_000;
    const n0 = srv.of(null, 'planner_report_stop').length;
    await advance(r, [B], 2);
    const replay = srv.of(null, 'planner_report_stop').slice(n0).filter((c) => c.body.p_lap === 6);
    check('replayed after restart, in order: in then out', replay.map((c) => c.body.p_phase).join() === 'in,out',
      replay.map((c) => c.body.p_phase).join());
    check('… with how long ago it really happened', replay[0] && replay[0].body.p_ago_sec >= 40 + 20, replay[0] && replay[0].body.p_ago_sec);
    check('… out says it was not a tyre stop', replay[1] && replay[1].body.p_data.tyre_change === 'none');
    check('… queue empty and saved', B.inst.linkState('ev1').queued === 0
      && JSON.parse(fs.readFileSync(storePath, 'utf8')).queue.length === 0);
    // The same calls again are harmless: the server answers duplicate.
    check('server idempotency respected (each phase stored once)', srv.stops.size === 3);

    // Too old to stamp honestly.
    srv.offline = true;
    await lap(r, [B], 2);
    await ourStop(r, [B], { stillSec: 20, tyres: false });
    srv.offline = false;
    r.t += MAX_REPLAY_AGE_MS + 60_000;
    const n1 = srv.of(null, 'planner_report_stop').length;
    await advance(r, [B], 2);
    check('a phase older than the replay limit is dropped, not sent', srv.of(null, 'planner_report_stop').length === n1
      && B.inst.linkState('ev1').queued === 0);

    // Refused outright: dropped, not retried for ever.
    srv.refuse = true;
    await lap(r, [B], 2);
    await ourStop(r, [B], { stillSec: 20, tyres: false });
    check('a refused report (400) is dropped', B.inst.linkState('ev1').queued === 0);
    srv.refuse = false;

    // The planner's link moved to a teammate's key for the same session.
    srv.link = PL.sessionKeyOf(frameFor(r, 'Alice', 50_000).session, r.t + 50_000);
    await lap(r, [B], 2);
    await ourStop(r, [B], { stillSec: 20, tyres: false });
    await advance(r, [B], 8);
    const last = srv.of(null, 'planner_report_stop').slice(-1)[0];
    check('not_linked → re-looks, adopts the server\'s key, resends', last && last.body.p_session_key === srv.link
      && last.body.p_phase === 'out' && B.inst.linkState('ev1').queued === 0, last && last.body.p_session_key);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* -------------------------------------------------------------------------- */
/*  Choosing, no match, opt-out, drive-through                                */
/* -------------------------------------------------------------------------- */

async function choiceScenario() {
  console.log('\nSeveral candidates: the driver picks');
  const srv = mockServer({
    candidates: () => [
      { event_id: 'evA', event_name: 'Le Mans practice', match: 1, linked_session: null },
      { event_id: 'evB', event_name: 'LMU 24 Hours of Le Mans', match: 1, linked_session: srv.link },
    ],
  });
  const r = race();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-planner-'));
  const storePath = path.join(dir, 'planner-link.json');
  const A = pc(srv, r, 'Alice', { storePath });
  await advance(r, [A], 4);
  r.phase = 'green';
  await advance(r, [A], 4);
  const st = A.inst.linkState('evB');
  check('offered, not linked', st.available && !st.linked && !A.inst.linkState('evX').available);
  check('the start waits', srv.of(null, 'planner_report_stop').length === 0);
  check('a race not offered is refused', (await A.inst.link('evX', true)).ok === false);
  srv.offline = true;
  check('offline says so', (await A.inst.link('evB', true)).ok === false);
  srv.offline = false;
  const res = await A.inst.link('evB', true);
  check('linking the pick', res.ok && res.linked && !res.auto && srv.linkEvent === 'evB' && !A.inst.linkState('evA').linked);
  await advance(r, [A], 2);
  check('the held start goes to it', srv.stops.has('start|0') && srv.stops.get('start|0').p_event === 'evB');

  const off = await A.inst.link('evB', false);
  check('switched off', off.ok && !off.linked && off.available);
  const sent = srv.of(null, 'planner_report_stop').length;
  await lap(r, [A], 3);
  await ourStop(r, [A]);
  const again = pc(srv, r, 'Alice', { storePath });
  await advance(r, [again], 8);
  check('nothing is sent, even after a restart', srv.of(null, 'planner_report_stop').length === sent && !again.inst.linkState('evB').linked);
  check('and back on', (await again.inst.link('evB', true)).linked);
  fs.rmSync(dir, { recursive: true, force: true });

  console.log('\nA teammate links by hand later');
  const srv5 = mockServer({ candidates: () => [{ event_id: 'ev1', match: 1, linked_session: srv5.link }] });
  const r5 = race();
  const [E1, E2] = [pc(srv5, r5, 'Alice'), pc(srv5, r5, 'Bob')];
  await advance(r5, [E1, E2], 4);
  await E1.inst.link('ev1', true);
  r5.t += 121_000;
  await advance(r5, [E1, E2], 2);
  check('the other PC follows within two minutes', E2.inst.linkState('ev1').linked);

  console.log('\nNo network for anybody else');
  const quiet = async (name, set, max, opts = {}) => {
    const s = mockServer({ candidates: () => [] });
    const x = Object.assign(race(), set);
    const P = pc(s, x, 'Alice', opts);
    await advance(x, [P], 4);
    x.phase = 'green';
    await lap(x, [P], 5);
    await ourStop(x, [P]);
    x.t += 3_600_000;
    await advance(x, [P], 4);
    check(name, s.calls.length === max, s.calls.map((c) => c.fn).join());
    return [s, x, P];
  };
  await quiet('a sprint race: nothing', { length: 1800 }, 0);
  await quiet('the stint plan not in this build: nothing', {}, 0, { allowed: () => false });
  const [s6, x6, P6] = await quiet('an endurance race with no plan: one question, ever', {}, 1);
  s6.candidates = () => [{ event_id: 'new', match: 1, linked_session: null }];
  check('a plan made during the race is not there yet', !P6.inst.linkState('new').available);
  await advance(x6, [P6], 2);
  check('and is, once the plan has been opened', P6.inst.linkState('new').available);

  console.log('\nOur drive-through');
  const srv4 = mockServer();
  const r4 = race();
  const E = pc(srv4, r4, 'Alice');
  await advance(r4, [E], 4);
  r4.phase = 'green';
  await advance(r4, [E], 4);
  await lap(r4, [E], 4);
  // Through the lane at the limiter, nothing serviced.
  r4.inPit = true;
  r4.speed = 16;
  await advance(r4, [E], 60);
  r4.inPit = false;
  r4.speed = 60;
  await advance(r4, [E], 8);
  const out = srv4.stops.get('out|4');
  check('in then out with drive_through: true', srv4.stops.has('in|4') && out && out.p_data.drive_through === true,
    out && JSON.stringify(out.p_data));
  check('… the server reverts the stint', E.inst.linkState('ev1').lastSent.text === 'Drive-through, stint kept');
  // A one-frame pit flag on track is not a stop.
  await lap(r4, [E], 2);
  r4.inPit = true;
  await advance(r4, [E], 1);
  r4.inPit = false;
  await advance(r4, [E], 8);
  check('a flickered pit flag sends nothing', !srv4.stops.has('in|6'));

  console.log('\niRacing: wear is only read in the stall');
  const srv7 = mockServer();
  const r7 = Object.assign(race(), { source: 'iracing' });
  const F = pc(srv7, r7, 'Alice');
  await advance(r7, [F], 4);
  r7.phase = 'green';
  await advance(r7, [F], 4);
  await lap(r7, [F], 4);
  await ourStop(r7, [F], { fuelTo: r7.fuel });
  const o7 = srv7.stops.get('out|4');
  check('a tyres-only stop ends the stint and leaves the tyres to be typed', o7 && o7.p_data.drive_through === false && !('tyre_change' in o7.p_data), o7 && JSON.stringify(o7.p_data));
}

async function liveScenario() {
  console.log('\nThe plan follows the car');
  const run = async (o = {}, open = false) => {
    const srv = mockServer(), r = Object.assign(race(), o), A = pc(srv, r, 'Alice'), B = pc(srv, r, 'Bob');
    await advance(r, [A, B], 4);
    if (open) { A.inst.linkState('ev1'); await advance(r, [A, B], 2); }
    return { srv, r, A, B, said: () => srv.of(null, 'planner_report_live') };
  };
  const w = await run();
  w.r.phase = 'green';
  await advance(w.r, [w.A, w.B], 4);
  // The scripted frame has no clock of its own, so give it one.
  const add = (p) => { const n = p.inst.noteFrame; p.inst.noteFrame = (f) => n({ ...f, session: { ...f.session, timeRemainingSec: 3600 } }); };
  add(w.A); add(w.B);
  await advance(w.r, [w.A, w.B], 4 * 185);
  check('about once a minute, and only from the PC in the car', w.said().length >= 3 && w.said().length <= 4 && w.said().every((c) => c.pc === 'Alice'), w.said().map((c) => c.pc).join());
  check('under the key the race was linked with', w.said().every((c) => c.body.p_session_key === w.srv.link && c.body.p_flag_in_sec === 3600));
  const n = w.said().length;
  w.r.t += 120_000;
  await w.A.inst.tick();
  check('a game that was closed says nothing', w.said().length === n);

  const s = await run({ length: 1800 });
  check('a half hour race is left alone', s.srv.calls.length === 0);
  const t = await run({ length: 1800 }, true);
  check('until the plan is opened: then it is offered, never linked by itself', t.A.inst.linkState('ev1').available && !t.srv.link);
  await t.A.inst.link('ev1', true);
  t.r.phase = 'green';
  await advance(t.r, [t.A], 8);
  check('linked by hand, the start goes to the plan', t.srv.stops.has('start|0'));
}

(async () => {
  await liveScenario();
  await swapScenario();
  await queueScenario();
  await choiceScenario();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
