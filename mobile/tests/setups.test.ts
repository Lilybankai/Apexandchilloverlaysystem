import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Command } from '../src/lib/companion';
import { ALL, apply, className, clean, defaultFilter, describe, filterLabel, installState, myLapFor, ratingText, shortName, summarise, venue, type RawSetup } from '../src/features/setups/logic.ts';
import { byTab, diffSetups, readable, readSetup } from '../src/features/setups/values.ts';
import { demoFile, demoSetups } from '../src/features/setups/demo.ts';

const NOW = Date.now(), DAY = 86400000;
const rows = clean(demoSetups());
const raw = (x: Partial<RawSetup>): RawSetup => ({ ...demoSetups()[0]!, ...x });
const cmd = (x: Partial<Command>): Command => ({ id: 'c', kind: 'setup_install', payload: { setupId: 'd1' }, status: 'pending', result: null, to_user: 'u', from_user: 'u', to_name: '', from_name: '', created_at: new Date(NOW - 1000).toISOString(), answered_at: null, ...x });

test('track and class names as they are really stored', () => {
  assert.equal(venue('Autodromo Enzo e Dino Ferrari'), 'Imola');
  assert.equal(venue('Algarve International Circuit'), venue('Portimao'));
  assert.equal(venue('Autódromo José Carlos Pace'), 'Interlagos');
  assert.equal(venue('Lemans'), venue('Circuit de la Sarthe'));
  assert.equal(venue('Daytonarc'), 'Daytona');
  assert.equal(venue('Bahrain (WEC)'), 'Bahrain');
  assert.equal(venue('Somewhere New'), 'Somewhere New');
  assert.equal(className('BMW_M4_LMGT3', 'BMW_M4_LMGT3 GT3 WEC2026'), 'LMGT3');
  assert.equal(className('ELMS2025', 'ELMS2025 LMP2_ELMS Oreca_07'), 'LMP2 ELMS');
  assert.equal(className('LMGT3'), className('GT3'));
});
test('a missing car is filled in from the same car elsewhere', () => {
  const r = clean([raw({ id: 'a', car: 'Lexus RCF LMGT3', vehicleClass: 'GT3 Lexus_RCF_GT3 WEC2026' }), raw({ id: 'b', car: '', vehicleClass: 'GT3 Lexus_RCF_GT3 WEC2025' }), raw({ id: 'c', car: '', vehicleClass: 'Ferrari_296_LMGT3 GT3 WEC2025' })]);
  assert.deepEqual(r.map((s) => s.carName), ['Lexus RCF LMGT3', 'Lexus RCF LMGT3', 'Ferrari 296 LMGT3']);
});
test('auto-made names lose the track', () => {
  const at = { trackName: 'Watkins Glen International', trackFolder: 'Watkins Glen International' };
  assert.equal(shortName({ ...at, name: 'Watkins Glen International — GT3 — 8 19 2026' }), 'GT3, 8 19 2026');
  assert.equal(shortName({ ...at, name: 'Watkins Glen International —BMW GT3 —' }), 'BMW GT3');
  assert.equal(shortName({ ...at, name: 'glenn1' }), 'glenn1');
  assert.equal(shortName({ ...at, name: ' ' }), 'Untitled setup');
});
test('filter, search and sort', () => {
  assert.deepEqual(apply(rows, { ...ALL, track: 'Bahrain', sort: 'rating' }).slice(0, 2).map((s) => s.id), ['d1', 'd2']);
  assert.deepEqual(apply(rows, { ...ALL, sort: 'newest' }).slice(0, 2).map((s) => s.id), ['d1', 'd2']);
  assert.equal(apply(rows, { ...ALL, sort: 'used' })[1]!.id, 'd5');
  assert.deepEqual(apply(rows, { ...ALL, tags: ['Endurance', 'Low drag'] }).map((s) => s.id), ['d5']);
  assert.deepEqual(apply(rows, { ...ALL, session: 'quali' }).map((s) => s.id), ['d2']);
  assert.deepEqual(apply(rows, { ...ALL, q: 'varga LE MANS' }).map((s) => s.id), ['d5']);
  // Postgres numerics can arrive as strings, and unrated goes last.
  const odd = clean([raw({ id: 'x', avgStars: null, ratingCount: 0 }), raw({ id: 'y', avgStars: '3.0' as unknown as number, ratingCount: 1 })]);
  assert.deepEqual(apply(odd, ALL).map((s) => s.id), ['y', 'x']);
});
test('the first filter is what I drove, widened until something shows', () => {
  assert.equal(filterLabel(defaultFilter(rows, { track: 'Bahrain', cls: 'LMGT3', car: 'BMW M4 LMGT3' })), 'Bahrain, BMW M4 LMGT3');
  assert.equal(filterLabel(defaultFilter(rows, { track: 'Bahrain', cls: 'LMGT3', car: 'Ford Mustang LMGT3' })), 'Bahrain, LMGT3');
  assert.equal(filterLabel(defaultFilter(rows, { track: 'Monza', cls: 'LMGT3' })), 'Monza');
  assert.equal(filterLabel(defaultFilter(rows, { track: 'Fuji', cls: 'LMGT3' })), 'LMGT3');
  assert.equal(defaultFilter(rows, { track: 'Fuji', cls: 'LMP3' }), ALL);
  assert.equal(defaultFilter(rows, null), ALL);
  assert.equal(defaultFilter(rows, { track: '', cls: '' }), ALL);
});
test('the line under a name', () => {
  assert.equal(describe(rows[0]!, { ...ALL, track: 'Bahrain', car: 'BMW M4 LMGT3' }), 'Varga, race, stable & safe, endurance');
  assert.match(describe(rows[0]!, ALL), /^Varga, Bahrain, BMW M4 LMGT3, race/);
});
test('an old setup with no ratings is not called new', () => {
  assert.deepEqual(ratingText(rows[2]!, NOW), { big: 'New', small: 'No ratings', fresh: true });
  assert.equal(ratingText(rows.find((s) => s.id === 'd7')!, NOW).big, '–');
});
test('the send button follows the PC', () => {
  const s = { id: 'd1', downloaded: false };
  const st = (c: Command[], down = false) => installState(c, { ...s, downloaded: down }, NOW, false);
  assert.equal(st([]).label, 'Send to PC');
  assert.equal(st([], true).label, 'Send again');
  assert.equal(st([cmd({ payload: { setupId: 'other' } })]).state, 'idle');
  assert.equal(st([cmd({})]).state, 'waiting');
  assert.equal(st([cmd({ status: 'delivered' })]).state, 'waiting');
  assert.equal(st([cmd({ status: 'done' })]).label, 'Installed');
  assert.deepEqual(st([cmd({ status: 'failed', result: 'Le Mans Ultimate was not found.' })]), { state: 'failed', label: 'Try again', note: 'Le Mans Ultimate was not found.' });
  assert.equal(st([cmd({ status: 'failed', result: 'ENOENT' })]).note, 'Your PC could not install it.');
  assert.equal(st([cmd({ status: 'expired' })]).label, 'Try again');
  assert.equal(st([cmd({ created_at: new Date(NOW - 15 * DAY).toISOString() })]).state, 'failed');
  // A retry after a failure wins, whatever order they come in.
  const old = cmd({ status: 'failed', created_at: new Date(NOW - 60000).toISOString() });
  assert.equal(st([old, cmd({})]).state, 'waiting');
  assert.equal(st([cmd({}), old]).state, 'waiting');
});
test('summary counts other people\'s setups since the last visit', () => {
  const r = { track: 'Bahrain', cls: 'LMGT3' };
  assert.deepEqual(summarise(rows, r, NOW - 7 * DAY), { title: 'Two new Bahrain setups', sub: 'For LMGT3, ready to send to your PC', rating: 4.8, newCount: 2 });
  assert.equal(summarise(rows, r, NOW)!.newCount, 0);
  assert.equal(summarise(rows, r, NOW)!.title, 'Four Bahrain setups');
  assert.equal(summarise(rows, { track: 'Monza', cls: 'LMP2' }, NOW - 60 * DAY)!.rating, null);
  assert.equal(summarise(rows, { track: 'Fuji', cls: 'LMP3' }, 0), null);
});
test('my lap for a rating matches layout, class and weather', () => {
  const laps = [{ track: 'Bahrain International Circuit', cls: 'LMGT3', ms: 120000, condition: 'dry' }, { track: 'Bahrain International Circuit', cls: 'LMGT3', ms: 131000, condition: 'wet' }, { track: 'Bahrain Outer Circuit', cls: 'LMGT3', ms: 70000, condition: 'dry' }];
  assert.equal(myLapFor(rows[0]!, laps), 120000);
  assert.equal(myLapFor(rows[3]!, laps), 131000);
  assert.equal(myLapFor(rows[6]!, laps), null);
});
const real = `VehicleClassSetting="LMP2 Oreca_07 WEC2026"\r\n[GENERAL]\r\nNotes=""\r\nCGHeightSetting=0//Non-adjustable\r\nFuelSetting=70//19.8gal (40.0 laps)\r\n[SUSPENSION]\r\nRear3rdPackerSetting=10//0.394 in\r\nFrontToeOffsetSetting=0//N/A\r\nFront3rdSpringSetting=1//1000 lbf/in\r\n[CONTROLS]\r\nSteerLockSetting=3//336 (13.0) deg\r\n[FRONTLEFT]\r\nPressureSetting=0//19.7 psi\r\nCompoundSetting=0//98% Medium\r\n[FRONTRIGHT]\r\nPressureSetting=0//19.7 psi\r\nCompoundSetting=0//97% Medium\r\n[REARLEFT]\r\nPressureSetting=1//20.0 psi\r\nCompoundSetting=0//98% Medium\r\n[REARRIGHT]\r\nPressureSetting=1//20.0 psi\r\nCompoundSetting=0//98% Medium\r\n[BASIC]\r\nDownforce=0.500000\r\n`;
test('reads the game\'s own file, in metric', () => {
  const v = Object.fromEntries(readSetup(real).map((r) => [r.label, r.parts.map((p) => `${p.at} ${p.text}`.trim()).join(' | ')]));
  assert.deepEqual(v, { 'Fuel load': '75 L (40.0 laps)', 'Steering lock': '336 (13.0) deg', 'Tyre compound': 'Medium', 'Tyre pressure': 'Front 136 kPa | Rear 138 kPa', 'Third spring': '175 N/mm', 'Third packers': '10 mm' });
  assert.equal(readable('1.811 in'), '46 mm');
  assert.deepEqual(readSetup(''), []);
  assert.equal(byTab(readSetup(demoFile('d1')))[0]!.tab, 'Basics');
});
test('differences go by step, not by the units each was saved in', () => {
  const metric = real.replace('0.394 in', '10 mm').replaceAll('19.7 psi', '136 kPa');
  assert.deepEqual(diffSetups(readSetup(real), readSetup(metric)), []);
  const d = diffSetups(readSetup(real), readSetup(real.replace('FuelSetting=70//19.8gal (40.0 laps)', 'FuelSetting=20//25 L').replace(/SteerLock.*\r\n/, '')));
  assert.deepEqual(d.map((x) => [x.label, x.a?.[0]?.text, x.b?.[0]?.text ?? null]), [['Fuel load', '75 L (40.0 laps)', '25 L'], ['Steering lock', '336 (13.0) deg', null]]);
});
