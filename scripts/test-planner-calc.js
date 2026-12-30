/**
 * scripts/test-planner-calc.js: the stint plan's sums (control-panel/planner-calc.js).
 * -----------------------------------------------------------------------------
 * The phone does the same sums in mobile/src/features/team/planner-calc.ts and
 * both show the same plan, so the first job here is that they agree: on a
 * race made up by hand, and on a few hundred made up by a seeded dice. Then the
 * things a team would notice in a 24 hour race, and the desktop-only parts.
 *
 * Run: npm run test:planner-calc
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const P = require('../electron/control-panel/planner-calc.js');

const { MIN, HOUR } = P;
const PHONE = path.join(__dirname, '..', 'mobile', 'src', 'features');
/** The phone's own file, compiled as it stands. */
const phone = {};
new Function('exports', ts.transpileModule(
  fs.readFileSync(path.join(PHONE, 'team', 'planner-calc.ts'), 'utf8'),
  { compilerOptions: { target: 'ES2022', module: 'CommonJS' } },
).outputText)(phone);
let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(err.message).split('\n').slice(0, 6).join('\n        ')}`);
  }
}

const START = Date.parse('2027-06-12T14:00:00Z');
const iso = (t) => new Date(t).toISOString();
const NAMES = ['Alex Hart', 'Bea Lindqvist', 'Dario Conti', 'Mika Sato', 'Tom Okafor'];

function race({ hours = 24, stint = 40, drivers = 5, away = [], event = {} } = {}) {
  const b = {
    event: {
      id: 'e', team_id: 't', name: 'Test race', car_number: '46', start_at_utc: iso(START), actual_start_at_utc: null,
      length_min: hours * 60, planned_stint_min: stint, min_drivers_per_hour: 2, max_continuous_min: 180,
      strategy: null, status: 'draft', tyre_allocation: 80, tyres_left_override: null, ...event,
    },
    drivers: NAMES.slice(0, drivers).map((display_name, i) => ({ id: `d${i}`, user_id: null, display_name, sort: i })),
    availability: [],
    stints: [],
  };
  for (const d of b.drivers) {
    for (let h = 0; h < hours; h++) b.availability.push({ event_id: 'e', driver_id: d.id, hour_index: h, value: away.some(([who, from, to]) => who === d.id && h >= from && h < to) ? 'N' : 'Y' });
  }
  return b;
}
const planned = (rows) => rows.map((r) => ({
  id: `s${r.seq}`, event_id: 'e', actual_start_at: null, actual_end_at: null, laps: null, tyre_change: null, status: 'planned', extra_tyres: 0, ...r,
}));
/** The race under way with `done` stints behind it, each `real` minutes long. */
function drive(b, done, real) {
  b.event.actual_start_at_utc = iso(START);
  b.event.status = 'live';
  b.stints.forEach((s, i) => {
    if (i > done) return;
    s.actual_start_at = iso(START + i * real * MIN);
    s.status = i < done ? 'done' : 'on_track';
    if (i < done) {
      s.actual_end_at = iso(START + (i + 1) * real * MIN);
      s.tyre_change = b.stints[i + 1].planned_tyre_set !== s.planned_tyre_set ? 'new4' : 'none';
    }
  });
  return START + (done * real + 10) * MIN;
}

/** Everything both apps work out about one race, as plain data. */
function answers(C, b, now) {
  const r = C.computeRace(b, now);
  return JSON.parse(JSON.stringify({
    race: r,
    cover: C.coverByHour(b),
    clashes: [...C.findClashes(b, r)],
    ifs: r.rows.map((x) => b.drivers.map((d) => C.clashIf(b, r, x.index, d.id))),
    fix: C.fixClashes(b, r),
    tyres: C.tyresOf(b, r),
    late: C.lateBy(r),
    uncovered: C.uncovered(r),
    drafts: ['singles', 'doubles', 'triples', 'triples_doubles_ends'].map((s) => C.generateDraft(b, s)),
    usual: C.usualStrategy(b.event),
    resized: C.resizePlan({ ...b, event: { ...b.event, length_min: b.event.length_min + 90, planned_stint_min: b.event.planned_stint_min + 5 } }),
    swaps: b.stints.map((_, i) => [C.setTyres(b, i, true), C.setTyres(b, i, false)]),
  }));
}

check('the phone and the desktop agree on one race, before, during and after it', () => {
  const b = race({ away: [['d0', 8, 16], ['d2', 0, 4]] });
  b.stints = planned(P.generateDraft(b, 'doubles'));
  assert.deepEqual(answers(P, b, START - HOUR), answers(phone, b, START - HOUR));
  const now = drive(b, 12, 44);
  b.stints[14].driver_id = 'd0';
  assert.deepEqual(answers(P, b, now), answers(phone, b, now));
  assert.deepEqual(answers(P, b, START + 30 * HOUR), answers(phone, b, START + 30 * HOUR));
});

check('and on 200 races made up by a dice', () => {
  let seed = 7;
  const dice = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let k = 0; k < 200; k++) {
    const b = race({
      hours: 2 + dice(23), stint: 25 + dice(50), drivers: 1 + dice(5),
      event: { max_continuous_min: 60 + dice(180), tyre_allocation: dice(3) * 30, min_drivers_per_hour: dice(4) },
    });
    for (const a of b.availability) a.value = 'YYYYMNN'[dice(7)];
    b.stints = planned(P.generateDraft(b, ['singles', 'doubles', 'triples', 'triples_doubles_ends'][dice(4)]));
    for (const s of b.stints) if (!dice(6)) s.driver_id = dice(3) ? b.drivers[dice(b.drivers.length)].id : null;
    const now = dice(3) && b.stints.length > 2 ? drive(b, dice(b.stints.length - 1), 20 + dice(60)) : START - HOUR;
    const on = b.stints.find((s) => s.status === 'on_track');
    if (on && dice(2)) b.live = { live_stint: dice(5) ? on.id : 'another', live_at: iso(now - dice(15) * MIN), box_at: dice(4) ? iso(now + dice(60) * MIN) : null, flag_at: dice(2) ? iso(now + dice(900) * MIN) : null, laps_left: dice(20) };
    assert.deepEqual(answers(P, b, now), answers(phone, b, now), `race ${k}`);
  }
});

check('and on how long a stint is', () => {
  for (const b of [
    { tank: 100, perLap: 6.3, lapSec: 236, pitSec: 70, tyreSec: 12 }, { tank: 75, perLap: 2.5, lapSec: 95, pitSec: null, tyreSec: null },
    { tank: 100, perLap: null, lapSec: 90, pitSec: 60, tyreSec: 0 }, { tank: 5, perLap: 6, lapSec: 90, pitSec: 60, tyreSec: 0 },
  ]) assert.deepEqual(P.stintLength(b), phone.stintLength(b));
  assert.deepEqual(P.stintLength({ tank: 100, perLap: 6.3, lapSec: 236, pitSec: 70, tyreSec: 12 }), { laps: 15, min: 60 });
});

check('the draft shares 24 hours out fairly and keeps to everybody’s hours', () => {
  const b = race({ away: [['d0', 8, 16], ['d1', 12, 18], ['d4', 9, 12]] });
  b.stints = planned(P.generateDraft(b, 'doubles'));
  const r = P.computeRace(b, START - HOUR);
  assert.equal(b.stints.length, 36);
  assert.equal(P.findClashes(b, r).size, 0);
  assert.equal(P.uncovered(r), 0);
  const shares = [...P.sharesOf(b, r).values()];
  assert.equal(shares.reduce((n, s) => n + s.min, 0), 1440);
  assert.ok(shares.every((s) => s.fair === 288 && Math.abs(s.min - s.fair) <= 80), JSON.stringify(shares));
});

check('the car’s own word moves every stint to come, and is dropped when it no longer holds', () => {
  const b = race();
  b.stints = planned(P.generateDraft(b, 'doubles'));
  const now = drive(b, 0, 40); // ten minutes into the first stint
  const say = (o) => { b.live = { live_stint: b.stints[0].id, live_at: iso(now), box_at: iso(START + 46 * MIN), flag_at: null, laps_left: 9.4, ...o }; return P.computeRace(b, now); };
  const r = say({});
  assert.equal(r.rows[1].start, START + 46 * MIN);
  assert.equal(r.rows[3].start, START + 3 * 46 * MIN);
  assert.equal(P.lateBy(r), 6);
  assert.deepEqual(r.live, { boxAt: START + 46 * MIN, lapsLeft: 9.4 });
  // Coming in early for damage says nothing about the stints after it.
  assert.equal(say({ box_at: iso(START + 12 * MIN) }).rows[2].start, START + 52 * MIN);
  assert.equal(say({ flag_at: iso(START + 5 * HOUR) }).flagAt, START + 5 * HOUR);
  for (const old of [{ live_at: iso(now - 11 * MIN) }, { live_stint: b.stints[1].id }, { box_at: null }]) {
    assert.equal(say(old).rows[1].start, START + 40 * MIN);
    assert.equal(say(old).live, null);
  }
});

check('stints running 4 minutes long push every later one back', () => {
  const b = race();
  b.stints = planned(P.generateDraft(b, 'doubles'));
  const r = P.computeRace(b, drive(b, 12, 44));
  assert.equal(r.avgStintMs, 44 * MIN);
  assert.equal(P.lateBy(r), 48);
  assert.equal(r.current, 12);
  assert.equal(r.rows[13].start, START + 13 * 44 * MIN);
  assert.equal(r.flagAt, START + 24 * HOUR); // the flag does not move
  assert.equal(r.rows.filter((x) => !x.beyondFinish).length, 33); // three planned stints are no longer needed
  assert.ok(Math.abs([...P.sharesOf(b, r).values()].reduce((n, s) => n + s.min, 0) - 1440) < 1e-6);
});

check('running late finds the driver who has to go before their stint ends', () => {
  const b = race({ away: [['d3', 10, 24]] });
  b.stints = planned(Array.from({ length: 36 }, (_, i) => ({ seq: i + 1, driver_id: i === 14 ? 'd3' : `d${i % 3}`, planned_min: 40, planned_tyre_set: i + 1 })));
  const before = P.computeRace(b, START - HOUR);
  assert.equal(P.findClashes(b, before).size, 0); // 9:20 to 10:00
  const r = P.computeRace(b, drive(b, 12, 44));
  const clash = P.findClashes(b, r).get(14); // now 10:16
  assert.equal(clash && clash.kind, 'away');
  const fix = P.fixClashes(b, r);
  assert.equal(fix.left, 0);
  assert.ok(fix.changes.length >= 1 && fix.changes.every((c) => c.to !== 'd3'));
});

check('the last stop can be taken back, whoever logged it', () => {
  const b = race({ hours: 2 });
  b.stints = planned(P.generateDraft(b, 'singles'));
  assert.equal(P.lastStop(b), null);
  drive(b, 1, 40);
  assert.deepEqual([P.lastStop(b).ended.seq, P.lastStop(b).next.seq], [1, 2]);
  b.stints[1].status = 'done';
  b.event.status = 'finished';
  assert.deepEqual([P.lastStop(b).ended.seq, P.lastStop(b).next], [2, null]);
});

check('clock changes are found, with the right direction', () => {
  const at = (from, zone) => P.clockChange(Date.parse(from), Date.parse(from) + 24 * HOUR, zone);
  assert.deepEqual(at('2027-03-27T15:00:00Z', 'Europe/London'), { at: Date.parse('2027-03-28T01:00:00Z'), forward: true });
  assert.deepEqual(at('2027-10-30T14:00:00Z', 'Europe/Paris'), { at: Date.parse('2027-10-31T01:00:00Z'), forward: false });
  assert.equal(at('2027-03-27T15:00:00Z', 'Asia/Tokyo'), null);
  assert.equal(at('2027-06-12T14:00:00Z', 'Europe/London'), null);
});

check('a new race starts from the Fuel tab’s own numbers', () => {
  const data = require('../electron/control-panel/fuel-data.js');
  const strategy = require('../electron/control-panel/fuel-strategy.js');
  const coeffs = require('../electron/control-panel/fuel-coefficients.js');
  const layouts = data.CIRCUITS.flatMap((c) => c.layouts.map((l) => l.id));
  for (const layout of layouts) {
    for (const c of data.CAR_CLASSES) {
      const g = P.guessBasis(data, strategy, coeffs, layout, c.id);
      assert.ok(g && P.stintLength(g), `${layout} ${c.id} ${JSON.stringify(g)}`);
    }
  }
  assert.equal(P.guessBasis(data, strategy, coeffs, 'nowhere', 'nothing'), null);

  // The track is stored under the name the phone and the automatic stops look for.
  const source = fs.readFileSync(path.join(PHONE, 'fuel', 'typical.ts'), 'utf8');
  const slugs = [...source.matchAll(/\['([a-z0-9-]+_\d{4,5})',/g)].map((m) => m[1]);
  assert.ok(slugs.length > 30);
  assert.deepEqual(layouts.filter((l) => !slugs.includes(P.TRACK_KEYS[l])), []);
  for (const slug of slugs) assert.ok(P.layoutOfTrack(slug), slug);
  assert.equal(P.layoutOfTrack('circuit-de-la-sarthe-13620'), 'lemans_full'); // the map's spelling
  assert.equal(P.layoutOfTrack('a track of our own'), undefined);
  assert.equal(P.fuelClassOf('LMP2_ELMS'), 'lmp2');
});

console.log(failed ? `\n${failed} FAILED` : '\nAll planner sums passed');
process.exitCode = failed ? 1 : 0;
