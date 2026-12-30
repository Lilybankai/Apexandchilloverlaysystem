#!/usr/bin/env node
/**
 * The iRacing pit panel from four bound buttons (server/irPitCursor.ts).
 *
 * "On the iRacing pit menu can we bind buttons to change values" (2026-12-21).
 * The four pit-menu actions that walk LMU's MFD (pit.rowUp / rowDown /
 * valueInc / valueDec) drive the iRacing Pit panel when the sim is iRacing.
 * Nothing here talks to iRacing: every message goes to a FAKE transport that
 * records it, and the "sim" is a pit-service object this script edits by hand
 * to play the read-back.
 *
 *  1. the rows the cursor walks (seven by default, per-tyre with the switch),
 *     and that it survives the list changing shape
 *  2. the gate: commands off, not in the car — refused, nothing sent
 *  3. a hidden panel: the first press only reveals it; an encoder spin is one reveal
 *  4. every row: the exact pit command(s) each + and − sends, and the no-ops
 *  5. bursts: steps from the last target, merged, never faster than the gap
 *  6. read-back: the panel's figures are the sim's; a step the sim did not take is flagged
 *  7. units and the compound list off the telemetry (irPit.ts)
 *  8. the actions: one set of four for LMU and iRacing, routed by the active sim
 *  9. the widget: highlight, which half of a tyre row, reveal, gallons
 * 10. the simple rows (2026-12-29): the tyre cycle and CUSTOM, PRESSURE moving
 *     all four, half-gallon fuel steps, fast repair with none left, settings
 *
 * Run: `npm run test:irpit-cursor` (after `npm run build`).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const dist = (rel) => require(path.join(root, 'dist', rel));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};

const C = dist('server/irPitControl.js');
const K = dist('server/irPitCursor.js');
const B = dist('telemetry/iracing/irsdkBroadcast.js');
const { IR_PIT } = B;

/* ------------------------------ the fake sim ------------------------------ */

/** Every message "sent", decoded back to { cmd, param }. */
const sent = [];
C.setIrPitBroadcaster(
  new B.IrsdkBroadcaster({
    transport: {
      register: () => 0xc001,
      send: (_h, _m, w, l) => {
        // wParam = MAKELONG(PitCommand = 9, pitCmd); lParam = the parameter.
        sent.push({ msg: w & 0xffff, cmd: w >>> 16, param: l });
        return true;
      },
    },
  }),
);
const take = () => sent.splice(0, sent.length).map((m) => `${m.cmd}:${m.param}`).join(' ');

let now = 100000;
K._setIrPitCursorClock(() => now);

const IDS = ['lf', 'rf', 'lr', 'rr', 'fuel', 'tearoff', 'fastRepair'];
const LABEL = { lf: 'LF', rf: 'RF', lr: 'LR', rr: 'RR', fuel: 'FUEL', tearoff: 'TEAR-OFF', fastRepair: 'FAST REPAIR' };
/** The pit menu "in the sim". Edit it, then tick(), to play the read-back. */
let menu;
const reset = (over = {}) => {
  menu = {
    on: new Set(over.on || []),
    fuelAddL: -1,
    pressuresKpa: [165, 165, 160, 160],
    inPit: false,
    ...over,
  };
  menu.on = new Set(over.on || []);
};
const service = () => ({
  items: IDS.map((id) => ({ id, label: LABEL[id], state: menu.on.has(id) ? 'requested' : 'off' })),
  fuelAddL: menu.on.has('fuel') ? menu.fuelAddL : -1,
  autoFuel: false,
  pressuresKpa: menu.pressuresKpa.slice(),
  ...(menu.compounds ? { compounds: menu.compounds.slice(), compoundIdx: menu.compoundIdx } : {}),
  ...(menu.imperial ? { imperial: true } : {}),
  status: 'none',
  active: false,
  elapsedSec: -1,
  lastStopSec: -1,
});
/** One server frame: what index.ts does with every poll. */
const tick = (source = 'iracing', inCar = true) => {
  const frame = {
    source,
    connected: true,
    standings: [{ isPlayer: true, inPit: menu.inPit }],
    player: inCar ? { pitService: service(), ...(menu.repair ? { repair: { ...menu.repair } } : {}) } : {},
    fuel: { addToFinishLiters: menu.addToFinishL },
  };
  C.stampIrPit(frame);
  K.stampIrPitCursor(frame);
  return frame;
};
const cursorOf = (frame) => frame.player.pitService && frame.player.pitService.bindCursor;
/** A press, then a frame — the order the app sees them in. */
const press = (kind, dir) => {
  const r = K.irPitCursorPress(kind, dir);
  return r;
};
const up = () => press('move', -1);
const down = () => press('move', 1);
const plus = () => press('value', 1);
const minus = () => press('value', -1);
/** Walk the cursor to a row (panel always shown, so no press is a reveal). */
const goto = (id) => {
  for (let i = 0; i < 40; i++) {
    if (K.irPitCursorRow(service()) === id) return true;
    down();
  }
  return false;
};
/** A fresh start: commands on, panel always up, a quiet second since any send. */
const fresh = (over) => {
  K._resetIrPitCursor();
  K.setIrPitPanelMode('always');
  C.setIracingPitCommands(true);
  reset(over);
  now += 5000;
  tick();
  take();
};
/** The same, with "Every tyre on its own row" on. */
const freshPT = (over) => {
  fresh(over);
  K.setIrPitPerTyreRows(true);
};

/* -------------------------------------------------------------------------- */
console.log('\n1) the rows');
{
  K._resetIrPitCursor();
  reset();
  const ids = (s) => K.irPitCursorRows(s).map((r) => r.id).join(' ');
  check(
    'default: seven rows in the black box\'s order — fuel, add to finish, fast repair, tyres, pressure, tear-off',
    ids(service()) === 'fuel finish fastRepair tyres pressure tearoff',
    ids(service()),
  );
  check('default: no CLEAR ALL (a live probe caught it wiping 26.5 L by accident)', !/clear/.test(ids(service())));
  check('default: PRESSURE is never straight after a tyre-change row', !/\b(lf|rf|lr|rr) /.test(ids(service())));
  reset({ compounds: ['Dry', 'Wet'], compoundIdx: 0 });
  check('a car with two compounds gains a COMPOUND row after PRESSURE', /tyres pressure compound tearoff$/.test(ids(service())), ids(service()));
  check('…which makes the default list seven rows', K.irPitCursorRows(service()).length === 7);
  reset({ compounds: ['Hard'], compoundIdx: 0 });
  check('one compound: no row to choose from', !/compound/.test(ids(service())));
  reset({ pressuresKpa: [-1, -1, -1, -1] });
  check('no pressure published at all: no PRESSURE row', !/pressure/.test(ids(service())), ids(service()));

  K.setIrPitPerTyreRows(true);
  reset();
  check(
    'every tyre on its own row: each tyre then its pressure, and CLEAR ALL at the end',
    ids(service()) === 'fuel finish fastRepair lf lf.p rf rf.p lr lr.p rr rr.p tearoff clear',
    ids(service()),
  );
  reset({ compounds: ['Dry', 'Wet'], compoundIdx: 0 });
  check('per-tyre: COMPOUND after the tyres', /rr\.p compound tearoff clear$/.test(ids(service())), ids(service()));
  reset({ pressuresKpa: [165, -1, 160, 160] });
  check('per-tyre: a pressure the sim does not publish is not a stop', !/rf\.p/.test(ids(service())) && /lf\.p/.test(ids(service())), ids(service()));
  K.setIrPitPerTyreRows(false);

  fresh();
  check('starts on FUEL', K.irPitCursorRow(service()) === 'fuel');
  check('▲ from the top wraps to TEAR-OFF', up().row === 'tearoff');
  check('▼ from the bottom wraps to FUEL', down().row === 'fuel');
  check('moving sends nothing', take() === '');
  freshPT();
  check('per-tyre: ▲ from the top wraps to CLEAR ALL', up().row === 'clear');
  check('per-tyre: ▼ from the bottom wraps to FUEL', down().row === 'fuel');
  goto('rf.p');
  menu.pressuresKpa[1] = -1;
  check('its row vanishing leaves the cursor beside where it was, not at the top', K.irPitCursorRow(service()) === 'lr', K.irPitCursorRow(service()));

  // The switch turned off under the cursor: the list shrinks from 13 to 6.
  freshPT();
  goto('clear');
  K.setIrPitPerTyreRows(false);
  check('switch off while on CLEAR ALL: clamped to the last row, TEAR-OFF', K.irPitCursorRow(service()) === 'tearoff', K.irPitCursorRow(service()));
  check('…and a press acts on that row, not past the end', (plus(), take()) === `${IR_PIT.WS}:0`);
  freshPT();
  goto('lf.p');
  K.setIrPitPerTyreRows(false);
  check('switch off while on LF PRESSURE: lands on PRESSURE (same place in the list)', K.irPitCursorRow(service()) === 'pressure', K.irPitCursorRow(service()));
  check('the stamped cursor is a row that exists', cursorOf(tick()).row === 'pressure');
  fresh();
  goto('tyres');
  K.setIrPitPerTyreRows(true);
  check('switch on while on TYRES: clamped beside it, on a real row', K.irPitCursorRows(service()).some((r) => r.id === K.irPitCursorRow(service())), K.irPitCursorRow(service()));
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the gate');
{
  K._resetIrPitCursor();
  K.setIrPitPanelMode('always');
  reset();
  C.setIracingPitCommands(false);
  let f = tick();
  check('commands off: no cursor is drawn', cursorOf(f) === undefined);
  let r = plus();
  check('commands off: + refused with the reason', !r.ok && /pit commands are off/.test(r.error), JSON.stringify(r));
  r = down();
  check('commands off: ▼ refused too, cursor not moved', !r.ok && K.irPitCursorRow(service()) === 'fuel');
  C.setIracingPitCommands(true);
  tick('iracing', false);
  r = plus();
  check('not in the car: refused', !r.ok && /not in an iRacing car/.test(r.error), JSON.stringify(r));
  tick('lmu', true);
  check('an LMU frame: refused', !plus().ok);
  check('nothing was sent by any of that', take() === '');
  f = tick();
  check('on + in the car: the cursor is stamped on the frame', cursorOf(f) && cursorOf(f).row === 'fuel' && cursorOf(f).reveal === false, JSON.stringify(cursorOf(f)));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) a hidden panel is revealed before anything changes');
{
  K._resetIrPitCursor(); // mode 'pits', the default
  C.setIracingPitCommands(true);
  reset({ on: ['fuel'], fuelAddL: 20 });
  now += 5000;
  tick();
  take();
  let r = down();
  check('on track, panel hidden: the first ▼ only reveals', r.ok && r.revealed === true && r.row === 'fuel', JSON.stringify(r));
  check('…and the frame holds the panel up', cursorOf(tick()).reveal === true);
  now += 500;
  r = down();
  check('the second ▼ moves', r.ok && !r.revealed && r.row === 'finish', JSON.stringify(r));
  now += K.HOLD_MS + 1;
  check('after the hold the panel may hide again', cursorOf(tick()).reveal === false);
  up(); // reveal
  now += 500;
  up(); // back on FUEL
  now += K.HOLD_MS + 1;
  tick();

  r = plus();
  check('hidden again: the first + only reveals, nothing sent', r.revealed === true && take() === '', JSON.stringify(r));
  now += 40;
  r = plus();
  now += 40;
  const r3 = plus();
  check('the rest of the same encoder spin is swallowed too', r.revealed === true && r3.revealed === true && take() === '');
  now += K.REVEAL_GESTURE_MS + 50;
  r = plus();
  check('a + after the spin has stopped changes the value', r.ok && !r.revealed && take() === `${IR_PIT.Fuel}:21`, JSON.stringify(r));

  now += K.HOLD_MS + 1;
  menu.inPit = true;
  tick();
  r = down();
  check('on pit road the panel is already up: ▼ acts at once', r.ok && !r.revealed && r.row === 'finish');
  menu.inPit = false;
  now += K.HOLD_MS + 1;
  K.setIrPitPanelMode('always');
  tick();
  r = down();
  check("panel mode 'always': ▼ acts at once", r.ok && !r.revealed && r.row === 'fastRepair', JSON.stringify(r));
  take();
}

/* -------------------------------------------------------------------------- */
console.log('\n4) every row, the exact commands');
{
  // FUEL
  fresh({ on: ['fuel'], fuelAddL: 12 });
  plus();
  check('FUEL +: Fuel 13 (whole litres)', take() === `${IR_PIT.Fuel}:13`);
  fresh({ on: ['fuel'], fuelAddL: 1 });
  minus();
  check('FUEL − from 1 L: ClearFuel (unticks fuel)', take() === `${IR_PIT.ClearFuel}:0`);
  fresh();
  let r = minus();
  check('FUEL − with no fuel booked: nothing to send', r.ok && take() === '', JSON.stringify(r));
  plus();
  check('FUEL + with no fuel booked: Fuel 1', take() === `${IR_PIT.Fuel}:1`);
  fresh({ on: ['fuel'], fuelAddL: 999 });
  r = plus();
  check('FUEL + at 999 L: clamped, nothing sent', r.ok && take() === '');
  fresh({ on: ['fuel'], fuelAddL: 37.9 });
  plus();
  check('a fractional read-back (set in gallons in the sim) still steps to a whole litre', take() === `${IR_PIT.Fuel}:39`);

  // ADD TO FINISH
  fresh({ addToFinishL: 22.3 });
  goto('finish');
  plus();
  check('ADD TO FINISH +: Fuel 23 (rounded up)', take() === `${IR_PIT.Fuel}:23`);
  r = minus();
  check('ADD TO FINISH −: does nothing', r.ok && take() === '');
  fresh();
  goto('finish');
  r = plus();
  check('ADD TO FINISH + before it is known: refused with the reason, nothing sent', !r.ok && /not known/.test(r.error) && take() === '', JSON.stringify(r));

  // TYRES (the cycle has its own section, 10)
  fresh();
  goto('tyres');
  plus();
  check('TYRES + from NONE: ALL FOUR — ClearTires, then LF RF LR RR', take() === `${IR_PIT.ClearTires}:0 ${IR_PIT.LF}:0 ${IR_PIT.RF}:0 ${IR_PIT.LR}:0 ${IR_PIT.RR}:0`);
  fresh({ on: ['lf', 'rf', 'lr', 'rr'] });
  goto('tyres');
  minus();
  check('TYRES − from ALL FOUR: NONE — ClearTires', take() === `${IR_PIT.ClearTires}:0`);
  fresh();
  goto('tyres');
  r = minus();
  check('TYRES − with none booked: nothing to send', r.ok && take() === '');

  // one tyre (every tyre on its own row)
  freshPT({ on: ['lf', 'rf'] });
  goto('lr');
  plus();
  check('LR TYRE + (was keep): LR, keep its pressure', take() === `${IR_PIT.LR}:0`);
  goto('lf');
  r = plus();
  check('LF TYRE + (already changing): nothing to send', r.ok && take() === '');
  minus();
  check('LF TYRE −: ClearTires, then re-tick RF only', take() === `${IR_PIT.ClearTires}:0 ${IR_PIT.RF}:0`);
  goto('rr');
  r = minus();
  check('RR TYRE − (already keep): nothing to send', r.ok && take() === '');

  // pressures (every tyre on its own row)
  freshPT();
  goto('lf.p');
  plus();
  check('LF PRESSURE +: LF at 172 kPa (165 + 7)', take() === `${IR_PIT.LF}:172`);
  freshPT();
  goto('rr.p');
  minus();
  check('RR PRESSURE −: RR at 153 kPa (160 − 7)', take() === `${IR_PIT.RR}:153`);
  freshPT({ pressuresKpa: [199.9, 199.9, 199.9, 199.9] });
  goto('rf.p');
  plus();
  check('a fractional read-back steps to whole kPa', take() === `${IR_PIT.RF}:207`);

  // tear-off, fast repair
  fresh();
  goto('tearoff');
  plus();
  check('TEAR-OFF +: WS', take() === `${IR_PIT.WS}:0`);
  r = minus();
  check('TEAR-OFF − straight after + (the sim has not shown it yet): ClearWS — the undo is not lost', r.ok && take() === `${IR_PIT.ClearWS}:0`);
  fresh();
  goto('tearoff');
  r = minus();
  check('TEAR-OFF − while off: nothing to send', r.ok && take() === '');
  fresh({ on: ['tearoff', 'fastRepair'] });
  goto('tearoff');
  r = plus();
  check('TEAR-OFF + while on: nothing to send (a second press is harmless)', r.ok && take() === '');
  minus();
  check('TEAR-OFF −: ClearWS', take() === `${IR_PIT.ClearWS}:0`);
  goto('fastRepair');
  minus();
  check('FAST REPAIR −: ClearFR', take() === `${IR_PIT.ClearFR}:0`);
  fresh();
  goto('fastRepair');
  plus();
  check('FAST REPAIR +: FR', take() === `${IR_PIT.FR}:0`);

  // clear (every tyre on its own row only)
  freshPT({ on: ['lf', 'fuel'], fuelAddL: 30 });
  goto('clear');
  r = minus();
  check('CLEAR ALL −: does nothing', r.ok && take() === '');
  plus();
  check('CLEAR ALL +: Clear', take() === `${IR_PIT.Clear}:0`);

  // compound
  fresh({ compounds: ['Dry', '', 'Wet'], compoundIdx: 0 });
  goto('compound');
  plus();
  check('COMPOUND +: TC with the next TireIndex, skipping a hole in the list', take() === `${IR_PIT.TC}:2`);
  menu.compoundIdx = 2;
  now += 1000;
  tick();
  plus();
  check('COMPOUND + from the last: wraps to the first', take() === `${IR_PIT.TC}:0`);
  now += 1000;
  minus();
  check('COMPOUND − from the last: the one before', take() === `${IR_PIT.TC}:0`);
  check('every message was a pit command', sent.every((m) => m.msg === B.IR_BROADCAST.PitCommand));
}

/* -------------------------------------------------------------------------- */
console.log('\n5) a burst: an encoder spun faster than the sim answers');
{
  fresh({ on: ['fuel'], fuelAddL: 10 });
  const first = plus();
  const queued = [];
  for (let i = 0; i < 5; i++) {
    now += 15;
    queued.push(plus());
  }
  check('the first detent goes out at once', first.ok && !first.queued);
  check('the next five inside the gap are merged, not sent one by one', queued.every((q) => q.ok && q.queued) && take() === `${IR_PIT.Fuel}:11`);
  now += K.MIN_GAP_MS;
  check('…and go out as ONE message carrying the final figure', K.flushIrPitCursor() === 1 && take() === `${IR_PIT.Fuel}:16`);
  check('nothing left to flush', K.flushIrPitCursor() === 0 && take() === '');

  // The read-back has still not moved (menu says 10). A press inside the burst
  // window steps from the target; one after it steps from the read-back.
  now += 150;
  plus();
  check('still inside the burst: steps from the last target (17), not the stale read-back', take() === `${IR_PIT.Fuel}:17`);
  now += K.BURST_MS + 1;
  plus();
  check('a press after the burst window, the read-back STILL behind: steps from the target (17 → 18), no step lost', take() === `${IR_PIT.Fuel}:18`);
  menu.fuelAddL = 18; // the sim catches up
  tick();
  now += K.BURST_MS + 1;
  plus();
  check('read-back caught up: steps from it (18 → 19)', take() === `${IR_PIT.Fuel}:19`);
  now += K.VERIFY_MS + 1;
  plus();
  check('a target the sim never showed (refused): after the verify wait the read-back is the truth (18 → 19)', take() === `${IR_PIT.Fuel}:19`);

  // Steady presses at the tester's pace (2 a second), the read-back always a
  // beat behind: every press counts (2026-12-29 "didn't land where expected").
  fresh({ on: ['fuel'], fuelAddL: 10 });
  for (let i = 0; i < 4; i++) {
    plus();
    now += 250;
    tick(); // nothing yet
    now += 250;
  }
  check('four presses half a second apart with a lagging read-back: 11 12 13 14', take() === `${IR_PIT.Fuel}:11 ${IR_PIT.Fuel}:12 ${IR_PIT.Fuel}:13 ${IR_PIT.Fuel}:14`);

  // A final figure still queued behind the rate cap is not overwritten.
  fresh({ on: ['fuel'], fuelAddL: 10 });
  plus();
  now += 10;
  plus();
  plus();
  now += K.BURST_MS + 5; // the queued 13 has not gone yet (no flush ran)
  plus();
  K.flushIrPitCursor();
  check('a press after a pause while the last figure is still queued: steps from it (13 → 14), not from the read-back', /2:14$/.test(take()));

  // Spin up then straight back down.
  fresh({ on: ['fuel'], fuelAddL: 10 });
  plus();
  now += 10;
  minus();
  now += K.MIN_GAP_MS;
  K.flushIrPitCursor();
  check('up one then down one in a burst: ends on the starting figure', take() === `${IR_PIT.Fuel}:11 ${IR_PIT.Fuel}:10`);

  // Rate: a second of continuous spinning at 50 detents a second.
  fresh({ on: ['fuel'], fuelAddL: 0 });
  let errors = 0;
  for (let i = 0; i < 50; i++) {
    const r = plus();
    if (!r.ok) errors++;
    now += 20;
    K.flushIrPitCursor(now) && 0;
  }
  const n = sent.length;
  const last = sent[sent.length - 1];
  check('50 detents in a second: no "slow down" error, and under the 12 a second gate', errors === 0 && n <= 12, `errors ${errors}, sent ${n}`);
  K.flushIrPitCursor();
  const final = sent[sent.length - 1] || last;
  check('…and the last message carries all 50 (Fuel 50)', final.cmd === IR_PIT.Fuel && final.param === 50, JSON.stringify(final));
  take();

  // Pressures merge the same way, each corner on its own.
  freshPT();
  goto('lf.p');
  plus();
  now += 10;
  plus();
  now += 10;
  plus();
  now += K.MIN_GAP_MS;
  K.flushIrPitCursor();
  check('three pressure clicks in a burst: 172, then 186 (not three sevens off a stale 165)', take() === `${IR_PIT.LF}:172 ${IR_PIT.LF}:186`);
}

/* -------------------------------------------------------------------------- */
console.log('\n6) read-back');
{
  fresh({ on: ['fuel'], fuelAddL: 10 });
  plus();
  take();
  let f = tick();
  check('the frame still shows what the SIM holds (10 L), not what was asked for', f.player.pitService.fuelAddL === 10);
  menu.fuelAddL = 11; // the sim took it
  now += 200;
  f = tick();
  check('the sim took it: the figure moves on the read-back, no flag', f.player.pitService.fuelAddL === 11 && !cursorOf(f).rejected);
  now += K.VERIFY_MS + 500;
  check('…and no flag later either', !cursorOf(tick()).rejected);

  // A step the sim refuses: the tank is full, the read-back never moves.
  now += 1000;
  plus();
  check('a refused step is still sent (the limit is the sim\'s to enforce)', take() === `${IR_PIT.Fuel}:12`);
  now += 500;
  check('not flagged while the answer could still be on its way', !cursorOf(tick()).rejected);
  now += K.VERIFY_MS;
  f = tick();
  check('read-back unmoved after the wait: the row is flagged', cursorOf(f).rejected === true && cursorOf(f).row === 'fuel', JSON.stringify(cursorOf(f)));
  now += K.REJECT_SHOW_MS + 1;
  check('the flag clears by itself', !cursorOf(tick()).rejected);

  // Pressure at the car's limit.
  freshPT();
  goto('lf.p');
  plus();
  take();
  now += K.VERIFY_MS + 1;
  check('a pressure at the car\'s limit: flagged on the pressure row', cursorOf(tick()).rejected === true && cursorOf(tick()).row === 'lf.p');

  // No tyre change allowed on this car / session.
  freshPT();
  goto('lf');
  plus();
  take();
  now += K.VERIFY_MS + 1;
  check('a tyre change the sim does not allow: flagged', cursorOf(tick()).rejected === true);

  // Presses that send nothing must never be flagged.
  fresh();
  goto('tearoff');
  minus();
  now += K.VERIFY_MS + 1;
  check('a no-op press is not a refusal', !cursorOf(tick()).rejected);
  // CLEAR with nothing booked is sent (harmless) but cannot change anything.
  freshPT();
  goto('clear');
  plus();
  now += K.VERIFY_MS + 1;
  check('CLEAR ALL with nothing booked: sent, and not called a refusal', take() === `${IR_PIT.Clear}:0` && !cursorOf(tick()).rejected);
  // Booking the fuel to finish a second time.
  fresh({ on: ['fuel'], fuelAddL: 23, addToFinishL: 22.3 });
  goto('finish');
  plus();
  now += K.VERIFY_MS + 1;
  check('the same fuel-to-finish again: not called a refusal', !cursorOf(tick()).rejected);
}

/* -------------------------------------------------------------------------- */
console.log('\n7) units and compounds off the telemetry');
{
  const { IrPitTracker } = dist('telemetry/iracing/irPit.js');
  const frame = (st) => ({ has: (n) => n in st, num: (n) => (n in st ? Number(st[n]) : NaN), bool: (n) => !!st[n] });
  const base = {
    PitSvFlags: 0x10, PitstopActive: false, PlayerCarPitSvStatus: 0, SessionTime: 10, PitSvFuel: 37.854,
    PitSvLFP: 165, PitSvRFP: 165, PitSvLRP: 160, PitSvRRP: 160, PitSvTireCompound: 1,
  };
  const svc = (st, tires) => new IrPitTracker().service(frame(st), false, tires);
  let s = svc({ ...base, DisplayUnits: 0 }, ['Dry', 'Wet']);
  check('DisplayUnits 0 (English): imperial, the fuel still in litres', s.imperial === true && s.fuelAddL === 37.9, JSON.stringify(s.fuelAddL));
  check('two compounds: the list and the booked index', s.compounds.join() === 'Dry,Wet' && s.compoundIdx === 1 && s.compound === 'Wet');
  s = svc({ ...base, DisplayUnits: 1 }, ['Hard']);
  check('DisplayUnits 1 (metric): not imperial', s.imperial === undefined);
  check('one compound: no list', s.compounds === undefined && s.compoundIdx === undefined);
  s = svc(base, []);
  check('no DisplayUnits published: says nothing', s.imperial === undefined);

  const plan = (intent, service) => {
    try {
      return C.planPitIntent(intent, { service });
    } catch (e) {
      return String(e && e.message);
    }
  };
  reset();
  check('compound on a one-compound car: refused with the reason', /one tyre compound/.test(plan({ kind: 'compound', delta: 1 }, service())));
  check('pressureSet rounds to whole kPa', JSON.stringify(plan({ kind: 'pressureSet', corner: 'lr', kpa: 171.6 }, service())) === JSON.stringify([{ cmd: IR_PIT.LR, param: 172 }]));
  check('pressureSet refuses a nonsense pressure', typeof plan({ kind: 'pressureSet', corner: 'lr', kpa: 0 }, service()) === 'string');
}

/* -------------------------------------------------------------------------- */
(async () => {
  console.log('\n8) the actions: one set of four, routed by the sim');
  {
    const { createActions } = require(path.join(root, 'electron', 'actions.js'));
    let sim = 'iracing';
    const acts = createActions({ loadSettings: () => ({}), getActiveSim: () => sim });
    const four = ['pit.rowUp', 'pit.rowDown', 'pit.valueInc', 'pit.valueDec'];
    const list = acts.list();
    check('the four pit-menu actions exist', four.every((id) => list.some((a) => a.id === id)));
    check(
      'each is offered in LMU and iRacing, not RaceRoom',
      four.every((id) => (list.find((a) => a.id === id).sims || []).join() === 'lmu,iracing'),
      four.map((id) => (list.find((a) => a.id === id).sims || []).join()).join(' / '),
    );
    check('they are single presses, so a keyboard key or Stream Deck can carry each', four.every((id) => list.find((a) => a.id === id).kind === 'pulse'));
    check(
      'the rest of Pit strategy stays LMU-only',
      list.filter((a) => a.group === 'Pit strategy' && !four.includes(a.id)).every((a) => a.sims.join() === 'lmu'),
    );

    fresh({ on: ['fuel'], fuelAddL: 10 });
    let r = await acts.run('pit.valueInc');
    check('iRacing: pit.valueInc steps the selected row (Fuel 11)', r.ok && take() === `${IR_PIT.Fuel}:11`, JSON.stringify(r));
    r = await acts.run('pit.rowDown');
    check('iRacing: pit.rowDown moves the cursor', r.ok && r.row === 'finish', JSON.stringify(r));
    r = await acts.run('pit.rowUp');
    check('iRacing: pit.rowUp moves it back', r.ok && r.row === 'fuel');
    menu.fuelAddL = 11; // the sim took the +
    tick();
    now += 1000;
    r = await acts.run('pit.valueDec');
    check('iRacing: pit.valueDec lowers it (Fuel 10)', r.ok && take() === `${IR_PIT.Fuel}:10`, JSON.stringify(r));
    C.setIracingPitCommands(false);
    r = await acts.run('pit.valueInc');
    check('iRacing, commands off: the press answers with where to turn them on', !r.ok && /pit commands are off/.test(r.error));
    C.setIracingPitCommands(true);

    sim = 'lmu';
    now += 1000;
    r = await acts.run('pit.valueInc');
    check('LMU: the same action does not touch iRacing', take() === '', JSON.stringify(r));

    const comp = list.find((a) => a.id === 'irpit.compound');
    check('a direct compound binding exists, iRacing-only, ±', !!comp && comp.kind === 'delta' && comp.sims.join() === 'iracing');
    const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
    check('main.js hands the registry the active sim', /createActions\(\{[\s\S]{0,400}getActiveSim,/.test(main));
    const index = fs.readFileSync(path.join(root, 'src', 'server', 'index.ts'), 'utf8');
    check('the server stamps the cursor after the pit stamp', /stampIrPit\(frame\);[\s\S]{0,200}stampIrPitCursor\(frame\);/.test(index));
    check('the server passes the panel mode on with the appearance', /setIrPitPanelMode\(clean\.irpit\)/.test(index));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n9) the widget');
  {
    function el(tag) {
      return {
        tagName: tag, className: '', textContent: '', innerHTML: '', type: '', disabled: false,
        children: [], attrs: {}, style: {},
        appendChild(c) { this.children.push(c); return c; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        removeAttribute(k) { delete this.attrs[k]; },
        addEventListener() {},
        querySelector() { return null; },
      };
    }
    let def = null;
    const sandbox = {
      window: { location: { search: '' }, ApexOverlay: { registerWidget: (_n, d) => { def = d; } } },
      document: { createElement: el, body: { classList: { contains: () => false } } },
      URLSearchParams,
      setTimeout: () => 0,
      clearTimeout: () => {},
      fetch: () => Promise.resolve({ json: () => ({}) }),
      Math,
      console,
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(root, 'overlay', 'js', 'widgets', 'irpit.js'), 'utf8'), sandbox);
    const meta = el('span');
    const mount = el('div');
    const section = el('section');
    section.querySelector = (sel) => (sel.indexOf('meta') !== -1 ? meta : mount);
    def.init(section, {});
    const all = (n, out = []) => {
      out.push(n);
      (n.children || []).forEach((c) => all(c, out));
      return out;
    };
    const rowsEl = () => all(mount).filter((n) => n.className === 'mfd__row');
    const selected = () => rowsEl().filter((r) => r.attrs['data-selected'] === 'true');
    const label = (r) => r.children[0].textContent;
    const note = () => all(mount).find((n) => /irpit__note/.test(n.className));

    fresh({ on: ['fuel'], fuelAddL: 37.9 });
    K.setIrPitPanelMode('pits');
    const draw = (patch) => {
      const f = tick();
      Object.assign(f.player.pitService, patch || {});
      def.update(f, {});
      return f;
    };
    draw();
    check('the cursor row is drawn selected: FUEL', selected().length === 1 && label(selected()[0]) === 'FUEL', selected().map(label).join());
    check('on track in pits mode with no press: hidden', section.attrs['data-autohide'] === 'true');
    plus(); // the reveal
    draw();
    check('a press brings the hidden panel up', section.attrs['data-autohide'] === 'false');
    now += K.HOLD_MS + 1;
    draw();
    check('…and it goes away again after the hold', section.attrs['data-autohide'] === 'true');

    K.setIrPitPanelMode('always');
    K.setIrPitPerTyreRows(true);
    goto('lf');
    draw();
    check('on a tyre: the row reads LF TYRE and marks the change half', selected().length === 1 && label(selected()[0]) === 'LF TYRE' && selected()[0].attrs['data-part'] === 'tyre');
    down();
    draw();
    check('one ▼ on: the SAME row now reads LF PRESSURE and marks the pressure half', selected().length === 1 && label(selected()[0]) === 'LF PRESSURE' && selected()[0].attrs['data-part'] === 'pressure');
    down();
    draw();
    const lf = rowsEl().find((r) => r.attrs['data-part'] === undefined && /^LF /.test(label(r)));
    check('moving off puts its label back', label(selected()[0]) === 'RF TYRE' && !!lf && label(lf) === 'LF TYRE');
    const shown = () => rowsEl().filter((r) => r.attrs.hidden === undefined && r.children.length > 2).map(label);
    check(
      'per-tyre: the panel shows exactly the rows the buttons walk',
      shown().join() === 'FUEL,ADD TO FINISH,FAST REPAIR,LF TYRE,RF TYRE,LR TYRE,RR TYRE,TEAR-OFF,CLEAR ALL',
      shown().join(),
    );
    K.setIrPitPerTyreRows(false);
    goto('fuel');
    draw();
    check(
      'default: TYRES and PRESSURE instead of the tyre rows, and no CLEAR ALL',
      shown().join() === 'FUEL,ADD TO FINISH,FAST REPAIR,TYRES,PRESSURE,TEAR-OFF',
      shown().join(),
    );
    const groups = all(mount).filter((n) => n.className === 'mfd__group-title').map((n) => n.textContent);
    check('grouped like the black box: Fuel, Tyres, Service', groups.slice(groups.indexOf('Fuel'), groups.indexOf('Fuel') + 3).join() === 'Fuel,Tyres,Service', groups.join());
    const valueOf = (name) => {
      const row = rowsEl().find((x) => label(x) === name && x.children.length > 2);
      return row ? row.children[1].textContent : '(no row)';
    };
    menu.on = new Set(['fuel', 'lf', 'rf']);
    draw();
    check('TYRES reads the choice as a word: FRONTS', valueOf('TYRES') === 'FRONTS', valueOf('TYRES'));
    menu.on = new Set(['fuel', 'lf']);
    draw();
    check('…and CUSTOM for a mix with no name', valueOf('TYRES') === 'CUSTOM', valueOf('TYRES'));
    draw();
    check('PRESSURE with a CUSTOM pick names the corners it moves', valueOf('PRESSURE') === 'LF 165 kPa', valueOf('PRESSURE'));
    menu.on = new Set(['fuel']);
    draw();
    check('PRESSURE with no tyres ticked: all four, the spread, metric', valueOf('PRESSURE') === 'ALL FOUR 160–165 kPa', valueOf('PRESSURE'));
    draw({ imperial: true });
    check('PRESSURE: in psi on English units', valueOf('PRESSURE') === 'ALL FOUR 23.2–23.9 psi', valueOf('PRESSURE'));
    menu.on = new Set(['fuel', 'lr', 'rr']);
    draw({ imperial: true });
    check('PRESSURE with REARS: only the rears, so one figure', valueOf('PRESSURE') === 'REARS 23.2 psi', valueOf('PRESSURE'));
    menu.on = new Set(['fuel']);
    menu.pressuresKpa = [165, 165, 165, 165];
    draw();
    check('PRESSURE: one figure when all four match', valueOf('PRESSURE') === 'ALL FOUR 165 kPa', valueOf('PRESSURE'));
    menu.pressuresKpa = [165, 165, 160, 160];
    menu.repair = { fastRepairsLeft: 0, fastRepairsUsed: 1 };
    draw();
    check('FAST REPAIR with none left says so', valueOf('FAST REPAIR') === 'NONE LEFT', valueOf('FAST REPAIR'));
    menu.repair = { fastRepairsLeft: 2, fastRepairsUsed: 0 };
    draw();
    check('…and the count otherwise', valueOf('FAST REPAIR') === 'NO (2 left)', valueOf('FAST REPAIR'));
    delete menu.repair;
    menu.on = new Set(['fuel']);

    C.setIracingPitCommands(false);
    draw();
    check('commands off: no row is selected', selected().length === 0);
    C.setIracingPitCommands(true);

    // The booking row (it has controls), not the stall view's FUEL readout.
    const fuelRow = rowsEl().find((r) => label(r) === 'FUEL' && r.children.length > 2);
    draw({ imperial: true });
    check('English units: gallons first, as the sim shows them, the litres beside', fuelRow.children[1].textContent === '+10.0 gal · 38 L', fuelRow.children[1].textContent);
    draw();
    check('metric: litres alone', fuelRow.children[1].textContent === '+38 L', fuelRow.children[1].textContent);

    const next = rowsEl().find((r) => label(r) === 'NEXT COMPOUND');
    check('NEXT COMPOUND is hidden on a one-compound car', !!next && next.attrs.hidden !== undefined);
    menu.compounds = ['Dry', 'Wet'];
    menu.compoundIdx = 1;
    draw();
    check('…and shown with the booked compound where there is a choice', next.attrs.hidden === undefined && next.children[1].textContent === 'WET', next.children[1].textContent);
    goto('compound');
    draw();
    check('the cursor\'s COMPOUND row is that row', selected().length === 1 && selected()[0] === next);

    goto('tearoff');
    draw({ bindCursor: { row: 'tearoff', reveal: false, rejected: true } });
    const sel = selected()[0];
    check('a refused step: the row is flagged and the note says why', sel.attrs['data-rejected'] === 'true' && /did not change that/.test(note().textContent), note().textContent);

    const css = fs.readFileSync(path.join(root, 'overlay', 'css', 'overlay.css'), 'utf8');
    check('the MFD selected-row style exists for it to borrow', /\.mfd__row\[data-selected="true"\]\s*\{/.test(css));
    check('the half-of-a-tyre-row ring is styled', /#widget-irpit \.mfd__row\[data-selected="true"\]\[data-part="tyre"\] \.irpit__toggle/.test(css));
    check('a hidden row really hides', /#widget-irpit \.mfd__row\[hidden\] \{ display: none; \}/.test(css));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n10) the simple rows');
  {
    const T = IR_PIT;
    const set = (...cs) => `${T.ClearTires}:0` + cs.map((c) => ` ${T[c]}:0`).join('');
    /** Book the tyres in the "sim" and let a quiet moment pass. */
    const sim = (on) => {
      menu.on = new Set([...[...menu.on].filter((x) => !['lf', 'rf', 'lr', 'rr'].includes(x)), ...on]);
      now += K.VERIFY_MS + 1;
      tick();
    };
    const word = () => {
      const i = K.irPitTyreChoice(service());
      return i < 0 ? 'CUSTOM' : K.TYRE_CYCLE[i].label;
    };

    // The cycle, forward, the sim answering each step.
    fresh();
    goto('tyres');
    check('the read-back names the choice: NONE', word() === 'NONE');
    plus();
    check('+ from NONE: ALL FOUR', take() === set('LF', 'RF', 'LR', 'RR'));
    sim(['lf', 'rf', 'lr', 'rr']);
    plus();
    check('+ from ALL FOUR: FRONTS', take() === set('LF', 'RF') && (sim(['lf', 'rf']), word() === 'FRONTS'));
    plus();
    check('+ from FRONTS: REARS', take() === set('LR', 'RR') && (sim(['lr', 'rr']), word() === 'REARS'));
    plus();
    check('+ from REARS: LEFTS', take() === set('LF', 'LR') && (sim(['lf', 'lr']), word() === 'LEFTS'));
    plus();
    check('+ from LEFTS: RIGHTS', take() === set('RF', 'RR') && (sim(['rf', 'rr']), word() === 'RIGHTS'));
    let r = plus();
    check('+ at RIGHTS: the end of the list, nothing sent (no wrap)', r.ok && take() === '');
    minus();
    check('− from RIGHTS: back to LEFTS', take() === set('LF', 'LR'));
    sim([]);
    r = minus();
    check('− at NONE: nothing sent, so a run of − always ends on NONE', r.ok && take() === '');

    // CUSTOM: a mix the cycle has no word for.
    fresh({ on: ['lf'] });
    goto('tyres');
    check('only LF ticked (set in the sim\'s own box): CUSTOM', word() === 'CUSTOM');
    plus();
    check('+ from CUSTOM: the next named choice, ALL FOUR', take() === set('LF', 'RF', 'LR', 'RR'));
    fresh({ on: ['lf', 'rf', 'lr'] });
    goto('tyres');
    check('three tyres: CUSTOM too', word() === 'CUSTOM');
    minus();
    check('− from CUSTOM: the previous named choice, NONE', take() === `${T.ClearTires}:0`);
    fresh({ on: ['lf', 'rr'] });
    check('a diagonal pair is not a named choice either: CUSTOM', word() === 'CUSTOM');

    // A burst through the cycle before the sim answers.
    fresh();
    goto('tyres');
    plus();
    now += 20;
    plus();
    now += 20;
    plus();
    now += K.MIN_GAP_MS;
    K.flushIrPitCursor();
    check('three quick + from NONE: ALL FOUR at once, then one merged REARS (not ALL FOUR three times)', take() === `${set('LF', 'RF', 'LR', 'RR')} ${set('LR', 'RR')}`);

    // PRESSURE with no tyres ticked: all four together, each keeping its split.
    fresh();
    goto('pressure');
    plus();
    check('PRESSURE +: all four up 7 kPa, the front/rear split kept (172 172 167 167)', take() === `${T.LF}:172 ${T.RF}:172 ${T.LR}:167 ${T.RR}:167`);
    menu.pressuresKpa = [172, 172, 167, 167];
    now += K.VERIFY_MS + 1;
    tick();
    minus();
    check('PRESSURE −: all four down 7 from the read-back', take() === `${T.LF}:165 ${T.RF}:165 ${T.LR}:160 ${T.RR}:160`);
    fresh();
    goto('pressure');
    plus();
    now += 20;
    plus();
    now += K.MIN_GAP_MS;
    K.flushIrPitCursor();
    check('two quick PRESSURE + (read-back stale): +7 then +14 on every corner', take() === `${T.LF}:172 ${T.RF}:172 ${T.LR}:167 ${T.RR}:167 ${T.LF}:179 ${T.RF}:179 ${T.LR}:174 ${T.RR}:174`);
    menu.pressuresKpa = [179, 179, 174, 174];
    tick();
    now += K.BURST_MS + 1;
    plus();
    check('the sim caught up: the next + steps from the read-back (186 …)', take() === `${T.LF}:186 ${T.RF}:186 ${T.LR}:181 ${T.RR}:181`);
    // Only the tyres TYRES has ticked: a driver on Fronts stays on Fronts.
    fresh({ on: ['lf', 'rf'] });
    goto('pressure');
    plus();
    check('PRESSURE + on FRONTS: only LF and RF move', take() === `${T.LF}:172 ${T.RF}:172`);
    fresh({ on: ['lf', 'rf'] });
    goto('pressure');
    minus();
    now += 20;
    menu.on = new Set(['lf', 'rf', 'lr', 'rr']); // the sim ticks more mid-burst
    minus();
    now += K.MIN_GAP_MS;
    K.flushIrPitCursor();
    check('…and the burst keeps to the corners it started with', take() === `${T.LF}:158 ${T.RF}:158 ${T.LF}:151 ${T.RF}:151`);
    fresh({ on: ['lf', 'rr'] });
    goto('pressure');
    plus();
    check('PRESSURE + on a CUSTOM pick (LF + RR): the ticked ones', take() === `${T.LF}:172 ${T.RR}:167`);
    fresh({ on: ['rf', 'rr'] });
    check('irPitPressureCorners: RIGHTS', K.irPitPressureCorners(service()).join() === 'rf,rr');
    fresh();
    check('irPitPressureCorners: none ticked = all four', K.irPitPressureCorners(service()).join() === 'lf,rf,lr,rr');
    fresh({ pressuresKpa: [165, -1, 160, 160] });
    goto('pressure');
    plus();
    check('a corner whose pressure is not published is left alone', take() === `${T.LF}:172 ${T.LR}:167 ${T.RR}:167`);
    fresh();
    goto('pressure');
    plus();
    take();
    now += K.VERIFY_MS + 1;
    check('PRESSURE at the car\'s limit: flagged on the PRESSURE row', cursorOf(tick()).rejected === true && cursorOf(tick()).row === 'pressure');

    // Fuel in the sim's unit: half gallons when iRacing shows gallons.
    const G = K.L_PER_GAL;
    fresh({ on: ['fuel'], fuelAddL: 37.9, imperial: true }); // 10.0 gal
    plus();
    check('English units: FUEL + is half a gallon (10.0 → 10.5 gal = 39.7 L, sent as 40)', take() === `${T.Fuel}:40`);
    menu.fuelAddL = 40;
    now += K.VERIFY_MS + 1;
    tick();
    plus();
    check('…the next from the read-back 40 L (10.57 gal ≈ 10.5): 11.0 gal = 42 L', take() === `${T.Fuel}:42`);
    fresh({ on: ['fuel'], fuelAddL: 37.9, imperial: true });
    minus();
    check('English units: FUEL − to 9.5 gal = 36 L', take() === `${T.Fuel}:36`);
    fresh({ on: ['fuel'], fuelAddL: 1.9, imperial: true }); // 0.5 gal
    minus();
    check('English units: − from half a gallon unticks fuel', take() === `${T.ClearFuel}:0`);
    fresh({ on: ['fuel'], fuelAddL: 10, imperial: true });
    for (let i = 0; i < 4; i++) {
      plus();
      now += 15;
    }
    now += K.MIN_GAP_MS;
    K.flushIrPitCursor();
    const lastFuel = sent.length ? sent[sent.length - 1].param : -1;
    take();
    check('four quick half-gallon steps from 2.6 gal land on 4.5 gal (17 L)', lastFuel === Math.round(9 * (G / 2)), String(lastFuel));
    fresh({ on: ['fuel'], fuelAddL: 12 });
    plus();
    check('metric stays one litre', take() === `${T.Fuel}:13`);

    // Fast repair: a request iRacing ignores when there are none left.
    fresh({ repair: { fastRepairsLeft: 0, fastRepairsUsed: 1 } });
    goto('fastRepair');
    r = plus();
    check('FAST REPAIR + with none left: refused with the reason, nothing sent', !r.ok && /no fast repairs left/.test(r.error) && take() === '', JSON.stringify(r));
    fresh({ repair: { fastRepairsLeft: 0, fastRepairsUsed: 0, fastRepairsUnlimited: true } });
    goto('fastRepair');
    plus();
    check('unlimited fast repairs: + sends FR', take() === `${T.FR}:0`);
    fresh({ repair: { fastRepairsLeft: 1, fastRepairsUsed: 0 } });
    goto('fastRepair');
    plus();
    check('one left: + sends FR', take() === `${T.FR}:0`);
    now += 50;
    r = minus();
    check('− straight after (the sim has not shown the +): ClearFR, so the last press wins', take() === `${T.ClearFR}:0`);
    now += K.VERIFY_MS + 1;
    check('…and the undo is not called a refusal', !cursorOf(tick()).rejected);
    fresh({ on: ['fastRepair'], repair: { fastRepairsLeft: 0, fastRepairsUsed: 1 } });
    goto('fastRepair');
    minus();
    check('booked with none left: − still clears it', take() === `${T.ClearFR}:0`);

    // The planner's new intents.
    const plan = (intent) => {
      try {
        return C.planPitIntent(intent, { service: service() });
      } catch (e) {
        return String(e && e.message);
      }
    };
    reset();
    check('pressuresSet: one message per corner given', JSON.stringify(plan({ kind: 'pressuresSet', kpa: [170.4, -1, 160, 160.6] })) === JSON.stringify([{ cmd: T.LF, param: 170 }, { cmd: T.LR, param: 160 }, { cmd: T.RR, param: 161 }]));
    check('pressuresSet with nothing to set: refused', typeof plan({ kind: 'pressuresSet', kpa: [-1, -1, -1, -1] }) === 'string');
    check('fastRepair off when already off: nothing, unless forced', plan({ kind: 'fastRepair', on: false }).length === 0 && plan({ kind: 'fastRepair', on: false, force: true }).length === 1);

    // The layout stamp and the setting's path from the panel to the server.
    K._resetIrPitCursor();
    C.setIracingPitCommands(false);
    let f = tick();
    check('perTyreRows stamped false by default, even with commands off (the mirror follows it)', f.player.pitService.perTyreRows === false);
    K.setIrPitPerTyreRows(true);
    f = tick();
    check('…and true with the switch', f.player.pitService.perTyreRows === true);
    K.setIrPitPerTyreRows('yes');
    check('only a real true turns it on', tick().player.pitService.perTyreRows === false);
    C.setIracingPitCommands(true);
    const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
    check('main.js: the setting defaults off', /iracingPitPerTyre: false,/.test(main));
    check('main.js: stored as a strict boolean', /iracingPitPerTyre: stored\.iracingPitPerTyre === true,/.test(main));
    check('main.js: updateSettings takes it', /typeof partial\.iracingPitPerTyre === 'boolean'/.test(main));
    check('main.js: pushed to the server', /serverModule\.setIrPitPerTyreRows\(settings\.iracingPitPerTyre === true\)/.test(main));
    check('main.js: re-pushed when it changes', /next\.iracingPitPerTyre !== current\.iracingPitPerTyre/.test(main));
    const index = fs.readFileSync(path.join(root, 'src', 'server', 'index.ts'), 'utf8');
    check('the server exports the switch', /export \{ setIrPitPerTyreRows \} from '\.\/irPitCursor'/.test(index));
    const html = fs.readFileSync(path.join(root, 'electron', 'control-panel', 'index.html'), 'utf8');
    const block = html.slice(html.indexOf('data-ov-for="irpit"'), html.indexOf('data-ov-for="irpit"') + 4000);
    check('the switch sits on the iRacing Pit card, next to pit commands', /id="irpit-commands-toggle"[\s\S]*id="irpit-pertyre-toggle"/.test(block) && /Every tyre on its own row/.test(block));
    const cp = fs.readFileSync(path.join(root, 'electron', 'control-panel', 'control-panel.js'), 'utf8');
    check('the panel loads and saves it', /irPitPerTyreToggle\.checked = settings\.iracingPitPerTyre === true/.test(cp) && /updateSettings\(\{ iracingPitPerTyre: irPitPerTyreToggle\.checked \}\)/.test(cp));
  }

  C.setIrPitBroadcaster(null);
  C.setIracingPitCommands(false);
  K._setIrPitCursorClock(null);
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
