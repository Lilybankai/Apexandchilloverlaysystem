#!/usr/bin/env node
/**
 * The RaceRoom pit wall (src/telemetry/r3e/r3ePit.ts + overlay/js/widgets/r3epit.js).
 *
 *  1. R3ePitWall on SYNTHETIC buffers (the 2026-12-08 capture has no real stop
 *     and no pit-menu ticks beyond one PENALTY frame, so these follow r3e.h
 *     v3.6's semantics): the menu latch (all -1 never overwrites a booking,
 *     N/A lines dropped), a full stop with `pit_action` progress, the release
 *     and the lane exit, the repair selection, the pit window in minutes and
 *     laps with the mandatory stop from our own driver row, the minimum stop
 *     and the pit-lane limit;
 *  2. the fuel block when the session burns no fuel, and the multiplier;
 *  3. the provider against the REAL drive-through (fixture r3e-pitlane, cut
 *     from the ranked race: pit_state 2 → 4 under AI control, PENALTY ticked
 *     for one frame, served on the lane exit), the Leaderboard Challenge's
 *     fuel-off session (r3e-quali) and the race's seeded burn (r3e-mid);
 *  4. the catalog / shell / in-game slot / binding wiring;
 *  5. the r3epit widget against a DOM stub, and the fuel widget's "fuel use
 *     off" line.
 *
 * Run: `npm run test:r3e-pitwall` (after `npm run build`).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const dist = (m) => require(path.join(root, 'dist', 'telemetry', m));
const L = dist('r3e/r3eLayout.js');
const { R3ePitWall, readPitWindow, r3eFuelUseOff, r3eFuelUseOffState, withR3eFuelUse, dressR3eDemoPit, R3E_PIT_ACTION } = dist('r3e/r3ePit.js');
const { R3eCaptureSource } = dist('r3e/captureSource.js');
const { R3eProvider } = dist('r3e/r3eProvider.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};
const UNKNOWN = -1;

/* -------------------------------------------------------------------------- */
/*  Synthetic buffers                                                          */
/* -------------------------------------------------------------------------- */

/** A full r3e_shared with every field at -1 (RaceRoom's "n/a"), then `set`. */
function shared(set) {
  const b = Buffer.alloc(L.R3E_SHARED_SIZE);
  for (const f of Object.values(L.R3E)) {
    if (f.t === 'u8') continue;
    for (let i = 0; i < f.n; i++) write(b, f, 0, i, -1);
  }
  write(b, L.R3E.version_major, 0, 0, 3);
  write(b, L.R3E.version_minor, 0, 0, 6);
  write(b, L.R3E.all_drivers_offset, 0, 0, L.R3E_NUM_CARS_OFFSET);
  write(b, L.R3E.driver_data_size, 0, 0, L.R3E_DRIVER_DATA_SIZE);
  write(b, L.R3E.num_cars, 0, 0, 0);
  if (set) apply(b, set);
  return b;
}
function write(b, f, base, i, v) {
  const o = base + f.o + i * (f.t === 'f64' ? 8 : 4);
  if (f.t === 'i32') b.writeInt32LE(v, o);
  else if (f.t === 'f32') b.writeFloatLE(v, o);
  else if (f.t === 'f64') b.writeDoubleLE(v, o);
}
/** `{ key: value | [values] }` onto a buffer. */
function apply(b, set) {
  for (const [k, v] of Object.entries(set)) {
    const f = L.R3E[k];
    if (!f) throw new Error('no field ' + k);
    (Array.isArray(v) ? v : [v]).forEach((x, i) => write(b, f, 0, i, x));
  }
  return b;
}
/** Adds driver rows: `[{ slot, pitstop_status }]`. */
function drivers(b, rows) {
  write(b, L.R3E.num_cars, 0, 0, rows.length);
  rows.forEach((r, n) => {
    const base = L.R3E_DRIVERS_ARRAY_OFFSET + n * L.R3E_DRIVER_DATA_SIZE;
    write(b, L.R3E_DRIVER['driver_info.slot_id'], base, 0, r.slot);
    write(b, L.R3E_DRIVER.pitstop_status, base, 0, r.pitstop_status);
  });
  return b;
}
const MENU_NA = Array(12).fill(-1);
/** A menu with these lines (index → 0/1), the rest -1. */
const menu = (lines) => {
  const m = MENU_NA.slice();
  for (const [i, v] of Object.entries(lines)) m[i] = v;
  return m;
};
const onTrack = {
  in_pitlane: 0,
  pit_state: 0,
  pit_action: 0,
  num_pitstops: 0,
  pit_menu_selection: -1,
  pit_menu_state: MENU_NA,
  pit_window_status: 2,
  session_length_format: 0,
  session_time_duration: 1800,
  session_time_remaining: 1500,
  session_pit_speed_limit: 22.2222,
  pit_limiter: 0,
  fuel_use_active: 1,
};
const ids = (svc) => svc.items.map((i) => `${i.id}:${i.state}${i.current ? '*' : ''}`).join(' ');

/* -------------------------------------------------------------------------- */
console.log('\n1) R3ePitWall on synthetic frames');
{
  const pw = new R3ePitWall();
  let t = 1000;
  const step = (set, pit, damage) => pw.update(shared({ ...onTrack, ...set }), 'S1', (t += 100), pit, damage);

  let o = step({});
  check('no menu seen: plan not known, no items', o.pitService.planKnown === false && o.pitService.items.length === 0, ids(o.pitService));
  check('menu closed: menuOpen false, no cursor', o.pitService.menuOpen === false && o.pitService.cursor === undefined);
  check('fuel/pressures not published as numbers', o.pitService.fuelAddL === UNKNOWN && o.pitService.pressuresKpa.every((v) => v === UNKNOWN));
  check('no stop: status none, not active', o.pitService.status === 'none' && o.pitService.active === false);
  check('stops from num_pitstops', o.pitService.stops === 0);

  // The driver opens the menu: fuel + fronts + body ticked, rears and wings
  // off, suspension unavailable (-1), driver change N/A.
  o = step({ pit_menu_selection: 3, pit_menu_state: menu({ 0: 1, 1: 0, 3: 1, 4: 1, 5: 0, 6: 1, 7: 0, 8: 0, 10: 1, 11: 1 }) });
  check('menu open: cursor on fuel', o.pitService.menuOpen === true && o.pitService.cursor === 'fuel', o.pitService.cursor);
  check('plan known', o.pitService.planKnown === true);
  check(
    'booking read: penalty off, fuel + both fronts + body requested, rears/wings off',
    ids(o.pitService) === 'penalty:off fuel:requested lf:requested rf:requested lr:off rr:off body:requested frontWing:off rearWing:off',
    ids(o.pitService),
  );
  check('N/A lines (driver change, suspension) dropped', !o.pitService.items.some((i) => i.id === 'driverChange' || i.id === 'suspension'));

  // The menu closes (every state back to -1): the booking is latched.
  o = step({ pit_menu_selection: -1, pit_menu_state: MENU_NA });
  check('all -1 menu never overwrites the latch', ids(o.pitService).startsWith('penalty:off fuel:requested lf:requested'), ids(o.pitService));
  // Open again with the cursor on "nothing" (12) and every state -1 (seen live).
  o = step({ pit_menu_selection: 12, pit_menu_state: MENU_NA });
  check('cursor 12 = none, booking still latched', o.pitService.cursor === 'none' && o.pitService.items.length === 9, o.pitService.cursor);

  // Request → enter → stop.
  o = step({ pit_state: 1 });
  check('requested: still the plan', o.pitService.status === 'none' && o.pitService.items.find((i) => i.id === 'fuel').state === 'requested');
  o = step({ pit_state: 2, in_pitlane: 1, pit_limiter: 1 });
  const pit = { phase: 'stopped', working: true, elapsedSec: 1, plannedSec: 20, slackSec: UNKNOWN };
  o = step({ pit_state: 3, in_pitlane: 1, pit_action: R3E_PIT_ACTION.preparing, pit_elapsed_time: 0.5, pit_total_duration: 22.4 }, pit);
  check('stopped: active, inProgress', o.pitService.active && o.pitService.status === 'inProgress');
  check('preparing: every booked line still to do', ids(o.pitService).includes('fuel:requested lf:requested') && !/\*/.test(ids(o.pitService)), ids(o.pitService));
  check('elapsed from pit_elapsed_time', o.pitService.elapsedSec === 0.5, o.pitService.elapsedSec);
  check('pit-lane limit onto PitState (80 km/h)', pit.speedLimitKph === 80, pit.speedLimitKph);
  check('no minimum stop published → none on PitState', pit.minStopSec === undefined && pit.minStopLeftSec === undefined);

  o = step({ pit_state: 3, in_pitlane: 1, pit_action: R3E_PIT_ACTION.fuel | R3E_PIT_ACTION.frontTyres, pit_elapsed_time: 4 });
  check('fuel + fronts being worked: current', ids(o.pitService).includes('fuel:requested* lf:requested* rf:requested*'), ids(o.pitService));
  check('body not started yet: to do', ids(o.pitService).includes('body:requested') && !ids(o.pitService).includes('body:requested*'));
  check('unbooked lines read off during the stop', ids(o.pitService).includes('lr:off'));

  o = step({ pit_state: 3, in_pitlane: 1, pit_action: R3E_PIT_ACTION.fuel | R3E_PIT_ACTION.body, pit_elapsed_time: 12 });
  check('fronts finished → done; body now current', ids(o.pitService).includes('lf:done rf:done') && ids(o.pitService).includes('body:requested*'), ids(o.pitService));
  // An item the latch never had (suspension) shows up in pit_action: booked.
  o = step({ pit_state: 3, in_pitlane: 1, pit_action: R3E_PIT_ACTION.suspension, pit_elapsed_time: 18 });
  check('an unlatched line the crew works on is added', ids(o.pitService).includes('suspension:requested*'), ids(o.pitService));
  check('fuel and body done once their bits clear', ids(o.pitService).includes('fuel:done') && ids(o.pitService).includes('body:done'));

  o = step({ pit_state: 4, in_pitlane: 1, pit_action: 0, pit_elapsed_time: -1, pit_total_duration: 22.4, num_pitstops: 1 });
  check('released: complete, not active', o.pitService.status === 'complete' && !o.pitService.active);
  check('last stop = the sim total', o.pitService.lastStopSec === 22.4, o.pitService.lastStopSec);
  check('every booked line done after release', ['fuel', 'lf', 'rf', 'body', 'suspension'].every((id) => o.pitService.items.find((i) => i.id === id).state === 'done'), ids(o.pitService));
  check('the visit was a stop', o.pitService.visit === 'stop');

  o = step({ pit_state: 0, in_pitlane: 0, num_pitstops: 1 });
  check('lane exit: the plan is dropped (read afresh next time)', o.pitService.planKnown === false && o.pitService.items.length === 0, ids(o.pitService));
  check('lane exit: status none, last stop kept', o.pitService.status === 'none' && o.pitService.lastStopSec === 22.4);
  check('lane exit: no visit', o.pitService.visit === undefined);

  // A stop with no total published: the last clock reading.
  step({ pit_state: 3, in_pitlane: 1, pit_action: R3E_PIT_ACTION.fuel, pit_elapsed_time: 9.36, pit_total_duration: -1 });
  o = step({ pit_state: 4, in_pitlane: 1, pit_total_duration: -1 });
  check('no total → last elapsed', o.pitService.lastStopSec === 9.4, o.pitService.lastStopSec);
  check('menu never read, crew bits still make the item list', ids(o.pitService) === 'fuel:done', ids(o.pitService));

  // A new session resets everything.
  o = pw.update(shared({ ...onTrack }), 'S2', (t += 100));
  check('new session: last stop forgotten', o.pitService.lastStopSec === UNKNOWN);
}

{
  console.log('\n   penalties, minimum stop, repair selection');
  const pw = new R3ePitWall();
  let t = 0;
  const step = (set, pit, damage) => pw.update(shared({ ...onTrack, ...set }), 'P', (t += 100), pit, damage);
  let o = step({ 'penalties.drive_through': 0 });
  check('pending drive-through named', o.pitService.penalty === 'DRIVE THROUGH');
  o = step({ 'penalties.drive_through': 0, in_pitlane: 1, pit_state: 2 });
  check('in the lane with it, no stop: a drive-through visit', o.pitService.visit === 'driveThrough');
  o = step({ 'penalties.drive_through': 0, in_pitlane: 1, pit_state: 4 });
  check('still a drive-through on the way out', o.pitService.visit === 'driveThrough');
  o = step({ in_pitlane: 0, pit_state: 0 });
  check('served on the exit frame', o.pitService.penaltyServed === 'DRIVE THROUGH' && o.pitService.msSinceServed === 0 && !o.pitService.penalty);
  o = step({});
  check('served stays, with its age', o.pitService.penaltyServed === 'DRIVE THROUGH' && o.pitService.msSinceServed === 100);
  o = step({ 'penalties.stop_and_go': 0 });
  check('stop/go named', o.pitService.penalty === 'STOP/GO');

  const pit = { phase: 'stopped', working: true, elapsedSec: 1, plannedSec: 30, slackSec: UNKNOWN };
  step({ pit_min_duration_total: 30, pit_min_duration_left: 12.34, pit_state: 3, in_pitlane: 1 }, pit);
  check('minimum stop onto PitState', pit.minStopSec === 30 && pit.minStopLeftSec === 12.3, `${pit.minStopSec}/${pit.minStopLeftSec}`);

  const dmg = () => ({ repairSelection: 'unavailable' });
  const sel = (lines) => {
    const w = new R3ePitWall();
    const d = dmg();
    w.update(shared({ ...onTrack, pit_menu_selection: 6, pit_menu_state: menu(lines) }), 'D', 1, undefined, d);
    return d.repairSelection;
  };
  check('every repair line ticked → all', sel({ 6: 1, 7: 1, 8: 1, 9: 1 }) === 'all');
  check('none ticked → none', sel({ 6: 0, 7: 0, 8: 0, 9: 0 }) === 'none');
  check('body + wings, no suspension → body', sel({ 6: 1, 7: 1, 8: 0, 9: 0 }) === 'body');
  check('suspension alone has no honest label → left', sel({ 6: 0, 7: 0, 8: 0, 9: 1 }) === 'unavailable');
  check('repair lines all N/A → left', sel({ 3: 1 }) === 'unavailable');
  const d = dmg();
  new R3ePitWall().update(shared({ ...onTrack }), 'D', 1, undefined, d);
  check('plan never read → damage untouched', d.repairSelection === 'unavailable');
}

{
  console.log('\n   pit window');
  const w = (set, rows) => {
    const b = shared({ ...onTrack, ...set });
    if (rows) drivers(b, rows);
    return readPitWindow(b);
  };
  check('-1 → no block', w({ pit_window_status: -1 }) === undefined);
  check('0 → disabled', w({ pit_window_status: 0 }).status === 'disabled');
  const open = w({ pit_window_status: 2 });
  check('ranked race as captured: open, minutes, no start/end', open.status === 'open' && open.unit === 'minute' && open.opensAt === undefined && open.closesAt === undefined, JSON.stringify(open));
  // 30-minute race, 5 min in, window 10–20 min.
  const closed = w({ pit_window_status: 1, pit_window_start: 10, pit_window_end: 20 });
  check('closed: opens in 5 min, closes in 15', closed.opensIn === 5 && closed.closesIn === 15 && closed.opensAt === 10, JSON.stringify(closed));
  const open2 = w({ pit_window_status: 2, pit_window_start: 10, pit_window_end: 20, session_time_remaining: 1800 - 12.5 * 60 });
  check('open: closes in 7.5 min, no opensIn', open2.closesIn === 7.5 && open2.opensIn === undefined, JSON.stringify(open2));
  const laps = w({ pit_window_status: 1, session_length_format: 1, pit_window_start: 8, pit_window_end: 15, completed_laps: 4 });
  check('lap race: on lap 5 → opens in 3 laps, closes in 10', laps.unit === 'lap' && laps.opensIn === 3 && laps.closesIn === 10, JSON.stringify(laps));
  const done = w({ pit_window_status: 4, pit_window_start: 10, pit_window_end: 20 });
  check('completed: no countdowns', done.status === 'completed' && done.opensIn === undefined && done.closesIn === undefined);
  const mand = w({ pit_window_status: 2, 'vehicle_info.slot_id': 7 }, [{ slot: 3, pitstop_status: 2 }, { slot: 7, pitstop_status: 1 }]);
  check('mandatory stop from OUR driver row (slot 7): four tyres owed', mand.mandatory === 'fourTyres', mand.mandatory);
  check('…served', w({ pit_window_status: 4, 'vehicle_info.slot_id': 3 }, [{ slot: 3, pitstop_status: 2 }]).mandatory === 'served');
  check('-1 → no mandatory stop', w({ pit_window_status: 2, 'vehicle_info.slot_id': 3 }, [{ slot: 3, pitstop_status: -1 }]).mandatory === undefined);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the fuel block when the session burns no fuel');
{
  check('fuel_use_active 0 → off', r3eFuelUseOff(shared({ fuel_use_active: 0 })) === true);
  check('fuel_use_active 1 → on', r3eFuelUseOff(shared({ fuel_use_active: 1 })) === false);
  check('-1 (n/a) is not "off"', r3eFuelUseOff(shared({})) === false);
  const s = r3eFuelUseOffState(25.04, 70);
  check('level and tank kept', s.levelLiters === 25 && s.capacityLiters === 70);
  check('every strategy figure unknown', [s.perLapAvgLiters, s.lapsRemaining, s.lapsToFinish, s.fuelToFinishLiters, s.fuelDeltaLiters, s.refuelToFinishLiters].every((v) => v === UNKNOWN));
  check('no alarm, no window', s.pitThisLap === undefined && s.pitWindowOpenLap === undefined && s.addToFinishLiters === undefined);
  check('flagged', s.fuelUseOff === true);
  check('3× stamped', withR3eFuelUse(shared({ fuel_use_active: 3 }), {}).fuelUseRate === 3);
  check('1× not stamped', withR3eFuelUse(shared({ fuel_use_active: 1 }), {}).fuelUseRate === undefined);
}

/* -------------------------------------------------------------------------- */
console.log('\n3) the provider against real captures');
function replay(name) {
  const src = new R3eCaptureSource(path.join(__dirname, 'fixtures', `r3e-${name}.bin.gz`));
  const p = new R3eProvider({ verbose: false }, { source: src });
  const log = console.log;
  console.log = () => {};
  p.start();
  console.log = log;
  const out = [];
  while (!src.done()) {
    const f = p.poll(src.wallMsAt(src.index + 1), 100);
    out.push(f);
  }
  p.stop();
  return out.filter((f) => f.source === 'r3e' && f.connected);
}
{
  const fr = replay('pitlane');
  check(`drive-through fixture replayed (${fr.length} frames)`, fr.length > 200, fr.length);
  const own = fr.filter((f) => f.player.pitService);
  check('pitService on every own-car frame', own.length === fr.length, `${own.length}/${fr.length}`);
  const before = fr[0].player;
  check('before the lane: drive-through pending, no visit', before.pitService.penalty === 'DRIVE THROUGH' && before.pitService.visit === undefined);
  check('pit window: open, minutes, no mandatory window', before.pitWindow && before.pitWindow.status === 'open' && before.pitWindow.unit === 'minute' && before.pitWindow.opensAt === undefined, JSON.stringify(before.pitWindow));
  check('pit-lane limit 80 km/h on player.pit', before.pit && before.pit.speedLimitKph === 80, before.pit && before.pit.speedLimitKph);
  const menuFrame = fr.find((f) => f.player.pitService.menuOpen && f.player.pitService.cursor === 'penalty');
  check('the one live menu frame: cursor on PENALTY', !!menuFrame);
  check('…PENALTY ticked, nothing else available', menuFrame && ids(menuFrame.player.pitService) === 'penalty:requested', menuFrame && ids(menuFrame.player.pitService));
  const lane = fr.filter((f) => f.player.pitService.visit === 'driveThrough');
  check(`drive-through visit on the lane frames (${lane.length})`, lane.length > 200, lane.length);
  check('no stop on a drive-through (never active, no crew clock)', fr.every((f) => !f.player.pitService.active && f.player.pitService.elapsedSec === UNKNOWN));
  check('limiter on in the lane', lane.every((f) => f.player.pit && f.player.pit.limiterOn === true));
  check('pit phase entering/exiting in the lane, never stopped', lane.every((f) => ['entering', 'exiting'].includes(f.player.pit.phase)));
  check('in the lane the booking is still the PENALTY tick', lane.every((f) => ids(f.player.pitService) === 'penalty:requested'));
  const after = fr[fr.length - 1].player.pitService;
  check('after the exit: served', after.penaltyServed === 'DRIVE THROUGH' && !after.penalty, JSON.stringify({ s: after.penaltyServed, p: after.penalty }));
  check('after the exit: one stop counted, visit over, plan dropped', after.stops === 1 && after.visit === undefined && after.planKnown === false);
  check('the race burns fuel: not flagged off', fr.every((f) => f.fuel.fuelUseOff === undefined));
}
{
  const fr = replay('quali');
  const own = fr.filter((f) => f.fuel.levelLiters !== UNKNOWN);
  check(`Leaderboard Challenge own-car fuel frames (${own.length})`, own.length > 100, own.length);
  check('fuel_use_active 0 → fuelUseOff on every one', own.every((f) => f.fuel.fuelUseOff === true));
  check('…with the real level (25 L) and no plan', own.every((f) => f.fuel.levelLiters === 25 && f.fuel.lapsRemaining === UNKNOWN && f.fuel.perLapAvgLiters === UNKNOWN));
  check('pit window disabled in the Leaderboard Challenge', own.every((f) => f.player.pitWindow && f.player.pitWindow.status === 'disabled'));
}
{
  const fr = replay('mid');
  const own = fr.filter((f) => f.fuel.levelLiters !== UNKNOWN);
  check('race: the sim estimate seeds the burn until a lap is measured', own.length > 0 && own.some((f) => f.fuel.perLapEstimated === true && Math.abs(f.fuel.perLapAvgLiters - 2.01) < 0.05), own[0] && own[0].fuel.perLapAvgLiters);
  check('race at 1×: no multiplier stamped', own.every((f) => f.fuel.fuelUseRate === undefined));
}

{
  console.log('\n   the RaceRoom demo');
  const { R3eDemoProvider } = dist('r3e/r3eDemo.js');
  const d = new R3eDemoProvider();
  d.start();
  let f = null;
  for (let t = 0; t < 30; t++) f = d.poll(1e12 + t * 1000, 1000);
  d.stop();
  check('demo frame carries the pit service + window', !!(f.player.pitService && f.player.pitWindow && f.player.pitWindow.status === 'open'));
  check('demo: fuel and four tyres booked', ['fuel', 'lf', 'rf', 'lr', 'rr'].every((id) => f.player.pitService.items.some((i) => i.id === id)), ids(f.player.pitService));
  const frame = {
    standings: [{ isPlayer: true, pitStops: 1 }],
    player: { pit: { phase: 'stopped', working: true, elapsedSec: 12, plannedSec: 24, slackSec: -1 } },
  };
  dressR3eDemoPit(frame);
  check('demo stop half-way: fronts done, fuel and rears being worked', ids(frame.player.pitService) === 'fuel:requested* lf:done rf:done lr:requested* rr:requested*', ids(frame.player.pitService));
  check('demo stop: active, stops from the standings', frame.player.pitService.active && frame.player.pitService.stops === 1);
}

/* -------------------------------------------------------------------------- */
console.log('\n4) wiring');
{
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  const main = read('electron/main.js');
  const at = main.indexOf("id: 'r3epit'");
  const entry = at < 0 ? '' : main.slice(at, main.indexOf('\n  },', at));
  check('catalog entry', entry.length > 0);
  check("…sims: ['r3e']", /sims:\s*\[\s*'r3e'\s*\]/.test(entry));
  check('…pits / always designs', /id: 'pits'/.test(entry) && /id: 'always'/.test(entry));
  check("WIDGET_MODES.r3epit = ['pits', 'always']", /r3epit:\s*\['pits',\s*'always'\]/.test(main));
  check('shell', /r3epit:\s*\n\s*'<section class="widget panel" id="widget-r3epit" data-widget="r3epit"/.test(read('overlay/js/shells.js')));
  check('in-game slot', /r3epit:\s*\{\s*x:/.test(read('overlay/js/ingame.js')));
  check('in-game page loads the script', read('overlay/ingame.html').includes('js/widgets/r3epit.js'));
  check('widget page loads the script', read('overlay/widget.html').includes('js/widgets/r3epit.js'));
  check('card icon', /r3epit:\s*'[a-z-]+'/.test(read('electron/control-panel/icons.js')));
  const actions = read('electron/actions.js');
  const a = actions.indexOf("id: 'r3epit.toggle'");
  check("binding r3epit.toggle, RaceRoom only, cycles the mode", a > 0 && /sims: \['r3e'\]/.test(actions.slice(a, a + 300)) && actions.slice(a, a + 300).includes("cycleWidgetMode('r3epit')"));
  check('autohide CSS', /#widget-r3epit\[data-autohide="true"\]/.test(read('overlay/css/overlay.css')));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) the widgets against a DOM stub');
function el(tag) {
  return {
    tagName: tag,
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    children: [],
    attrs: {},
    style: {},
    appendChild(c) {
      this.children.push(c);
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k);
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    addEventListener() {},
    querySelector() {
      return null;
    },
  };
}
function load(file, id, extra) {
  let def = null;
  const sandbox = {
    window: {
      location: { search: extra && extra.search ? extra.search : '' },
      ApexOverlay: {
        registerWidget: (name, d) => {
          def = { name, d };
        },
        sessionStrip: () => () => {},
        alarmBar: () => () => {},
        playerLapsCompleted: () => 0,
      },
    },
    document: { createElement: el, body: { classList: { contains: () => false } } },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Math,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'overlay', 'js', 'widgets', file), 'utf8'), sandbox);
  const meta = el('span');
  const tank = el('span');
  const mount = el('div');
  const section = el('section');
  section.querySelector = (sel) => (sel.indexOf('meta') !== -1 ? meta : sel.indexOf('tank') !== -1 ? tank : mount);
  def.d.init(section, {});
  const all = (n, out = []) => {
    out.push(n);
    (n.children || []).forEach((c) => all(c, out));
    return out;
  };
  const row = (label) => {
    const lab = all(mount).find((n) => n.className === 'mfd__label' && n.textContent === label);
    return lab ? all(mount).find((n) => n.children && n.children.includes(lab)) : undefined;
  };
  return { def, id: def && def.name, meta, tank, mount, section, all, row, value: (l) => (row(l) ? row(l).children[1].textContent : undefined) };
}
{
  const w = load('r3epit.js');
  check('registers as "r3epit"', w.id === 'r3epit');
  const fmt = { speed: (k) => Math.round(k) + ' kph' };
  const base = (player, extra) => ({ source: 'r3e', player, standings: [{ isPlayer: true, inPit: false }], fuel: { perLapAvgLiters: 2.04, addToFinishLiters: 11.2 }, ...extra });
  const status = () => w.all(w.mount).find((n) => /r3epit__status/.test(n.className)).textContent;
  const note = () => w.all(w.mount).find((n) => /irpit__note/.test(n.className)).textContent;
  const chips = () => w.all(w.mount).filter((n) => n.className === 'damage__svc-chip').map((n) => n.textContent + ':' + n.attrs['data-state']).join(' ');

  w.def.d.update(base({}), { fmt });
  check('no pit block: NOT IN CAR', w.meta.textContent === 'NOT IN CAR' && /get in the car/.test(status()), w.meta.textContent);
  check('on track in pits mode: hidden', w.section.attrs['data-autohide'] === 'true');

  const svc = (over) => ({
    items: [],
    fuelAddL: -1,
    autoFuel: false,
    pressuresKpa: [-1, -1, -1, -1],
    status: 'none',
    active: false,
    elapsedSec: -1,
    lastStopSec: -1,
    planKnown: false,
    menuOpen: false,
    stops: 0,
    ...over,
  });
  const pit = { phase: 'none', working: false, elapsedSec: -1, plannedSec: -1, slackSec: -1, speedLimitKph: 80, limiterOn: false };
  const win = { status: 'open', unit: 'minute' };
  const dmg = { aero: 0.031, suspension: [0, 0, 0, 0] };

  w.def.d.update(base({ pitService: svc(), pit, pitWindow: win, damage: dmg }), { fmt });
  check('plan never read: PLAN NOT READ', w.meta.textContent === 'PLAN NOT READ', w.meta.textContent);
  check('…and the note says why', /only while its menu is open/.test(note()), note());
  check('…fuel line reads —', w.value('FUEL') === '—', w.value('FUEL'));
  check('…body carries its damage', w.value('BODY') === '—  · 3% DMG', w.value('BODY'));
  check('…penalty / driver-change lines hidden', w.row('PENALTY') && w.row('DRIVER CHANGE').hidden === true);
  check('window: OPEN', w.value('WINDOW') === 'OPEN', w.value('WINDOW'));
  check('pit lane: limit in the driver\'s unit + limiter', w.value('PIT LANE') === '80 KPH · LIMITER OFF', w.value('PIT LANE'));
  check('no mandatory stop / min stop: rows hidden', w.row('MANDATORY').hidden === true && w.row('MIN STOP').hidden === true);
  check('burn + add to finish', w.value('FUEL / LAP') === '2.04 L' && w.value('ADD TO FINISH') === '12 L · +1 LAP', `${w.value('FUEL / LAP')} | ${w.value('ADD TO FINISH')}`);

  const items = [
    { id: 'fuel', label: 'FUEL', state: 'requested' },
    { id: 'lf', label: 'LF', state: 'requested' },
    { id: 'rf', label: 'RF', state: 'requested' },
    { id: 'lr', label: 'LR', state: 'off' },
    { id: 'rr', label: 'RR', state: 'off' },
    { id: 'body', label: 'BODY', state: 'requested' },
    { id: 'frontWing', label: 'FRONT WING', state: 'off' },
  ];
  w.def.d.update(
    base({ pitService: svc({ planKnown: true, menuOpen: true, cursor: 'frontTyres', items }), pit, pitWindow: { status: 'closed', unit: 'lap', opensAt: 8, opensIn: 3 }, damage: dmg }),
    { fmt },
  );
  check('booked: BOOKED', w.meta.textContent === 'BOOKED', w.meta.textContent);
  check('fuel YES, rears NO, body YES with damage', w.value('FUEL') === 'YES' && w.value('REAR TYRES') === 'NO' && w.value('BODY') === 'YES  · 3% DMG', `${w.value('FUEL')} ${w.value('REAR TYRES')} ${w.value('BODY')}`);
  check('lines the menu said N/A are hidden (rear wing, suspension)', w.row('REAR WING').hidden === true && w.row('SUSPENSION').hidden === true);
  check('cursor row marked', w.row('FRONT TYRES').attrs['data-cursor'] === 'true' && w.row('FUEL').attrs['data-cursor'] === 'false');
  check('menu open note', /menu open/i.test(note()), note());
  check('window closed, opens in 3 laps', w.value('WINDOW') === 'CLOSED · OPENS IN 3 LAPS', w.value('WINDOW'));
  check('chips per axle', chips() === 'FUEL:requested FRONTS:requested REARS:off BODY:requested FRONT WING:off', chips());

  const inStop = items.map((i) => (i.id === 'fuel' ? { ...i, current: true } : i.id === 'lf' || i.id === 'rf' ? { ...i, state: 'done' } : i));
  w.def.d.update(
    base(
      {
        pitService: svc({ planKnown: true, items: inStop, active: true, status: 'inProgress', elapsedSec: 12.3 }),
        pit: { ...pit, phase: 'stopped', working: true, plannedSec: 22.4, limiterOn: true, minStopSec: 30, minStopLeftSec: 17.7 },
        pitWindow: { status: 'stopped', unit: 'minute', mandatory: 'fourTyres' },
        damage: dmg,
      },
      { standings: [{ isPlayer: true, inPit: true }] },
    ),
    { fmt },
  );
  check('in the box: BOX 12s', w.meta.textContent === 'BOX 12s', w.meta.textContent);
  check('crew clock against the published total', status() === 'Crew working — 12.3 s of 22.4 s', status());
  check('fuel ON IT, fronts ✓ DONE, body TO DO', w.value('FUEL') === 'ON IT' && w.value('FRONT TYRES') === '✓ DONE' && w.value('BODY') === 'TO DO  · 3% DMG', `${w.value('FUEL')} ${w.value('FRONT TYRES')} ${w.value('BODY')}`);
  check('mandatory: 4 TYRES OWED', w.value('MANDATORY') === '4 TYRES OWED' && w.row('MANDATORY').hidden === false);
  check('min stop with time left', w.value('MIN STOP') === '30.0 s · 17.7 s LEFT', w.value('MIN STOP'));
  check('in the pit lane: shown', w.section.attrs['data-autohide'] === 'false');

  w.def.d.update(
    base({ pitService: svc({ planKnown: true, items: [{ id: 'penalty', label: 'PENALTY', state: 'requested' }], penalty: 'DRIVE THROUGH', visit: 'driveThrough' }), pit: { ...pit, phase: 'entering', limiterOn: true } }),
    { fmt },
  );
  check('drive-through: DRIVE THROUGH', w.meta.textContent === 'DRIVE THROUGH' && /drives the car/.test(status()), w.meta.textContent);
  check('penalty rows: pending penalty + its tick', w.value('PENALTY') === 'DRIVE THROUGH' && w.row('PENALTY').hidden === false, w.value('PENALTY'));

  w.def.d.update(base({ pitService: svc({ penaltyServed: 'DRIVE THROUGH', msSinceServed: 2000, stops: 1 }), pit, pitWindow: win }), { fmt });
  check('served: SERVED, said once', w.meta.textContent === 'SERVED' && status() === 'Drive through served.', `${w.meta.textContent} | ${status()}`);
  check('stops counted', w.value('STOPS') === '1');
  w.def.d.update(base({ pitService: svc({ penaltyServed: 'DRIVE THROUGH', msSinceServed: 60000, stops: 1 }), pit, pitWindow: win }), { fmt });
  check('served fades after 30 s', w.meta.textContent === 'PLAN NOT READ' && w.value('PENALTY') === 'NONE', `${w.meta.textContent} ${w.value('PENALTY')}`);

  w.def.d.update(base({ pitService: svc({ status: 'complete', lastStopSec: 24.1, planKnown: true, items: [{ id: 'fuel', label: 'FUEL', state: 'done' }] }), pit }), { fmt });
  check('released', w.meta.textContent === 'RELEASED' && status() === 'Stop complete — 24.1 s. Go!', status());

  w.def.d.update(base({ pitService: svc(), pit: { ...pit, phase: 'request' } }), { fmt });
  check('stop requested: BOX THIS LAP', w.meta.textContent === 'BOX THIS LAP');

  w.def.d.update(base({ pitService: svc(), pit, pitWindow: { status: 'disabled', unit: 'minute' } }, { fuel: { fuelUseOff: true, levelLiters: 25 } }), { fmt });
  check('no stops this session', w.value('WINDOW') === 'NO STOPS');
  check('fuel use off: FUEL USE OFF, burn rows hidden', w.value('FUEL') === 'FUEL USE OFF' && w.row('FUEL / LAP').hidden === true && w.row('ADD TO FINISH').hidden === true);

  const pinned = load('r3epit.js', 'r3epit', { search: '?r3epit=always' });
  pinned.def.d.update(base({}), { fmt });
  check('?r3epit=always keeps it up on track', pinned.section.attrs['data-autohide'] === 'false');
}
{
  const w = load('fuel.js');
  const fmt = {
    UNKNOWN: -1,
    has: (v) => typeof v === 'number' && isFinite(v) && v !== -1,
    liters: (v) => (typeof v === 'number' && v !== -1 ? v.toFixed(1) : '—'),
  };
  const statOf = (key) => w.all(w.mount).find((n) => n.attrs && n.attrs['data-stat'] === key).children[1].innerHTML;
  const cubes = () => w.all(w.mount).filter((n) => n.className && /fuel__cube-value/.test(n.className)).map((n) => n.innerHTML);
  const line = () => w.all(w.mount).find((n) => n.className === 'fuel__margin').children[0].textContent;
  w.def.d.update({ session: { type: 'qualifying' }, fuel: r3eFuelUseOffState(25, 70) }, { fmt });
  check('fuel widget: laps cube OFF', cubes()[1] === 'OFF', cubes().join(' | '));
  check('fuel widget: per lap OFF', statOf('perLap') === 'OFF', statOf('perLap'));
  check('fuel widget: says fuel use is off', line() === 'Fuel use off this session', line());
  check('fuel widget: the level is still shown', cubes()[0] === '25.0<small> L</small>', cubes()[0]);
  w.def.d.update({ session: { type: 'race' }, fuel: { levelLiters: 40, capacityLiters: 70, perLapAvgLiters: 6.1, lapsRemaining: 6.5, fuelToFinishLiters: -1, fuelDeltaLiters: -1, refuelToFinishLiters: -1, fuelUseRate: 3 } }, { fmt });
  check('fuel widget: 3× shown beside the burn', statOf('perLap') === '6.1<small> L · 3×</small>', statOf('perLap'));
  check('fuel widget: a burning session reads normally', cubes()[1] === '6.5' && line() === '', `${cubes()[1]} | ${line()}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
