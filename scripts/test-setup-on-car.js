/**
 * test-setup-on-car.js — "which setup is on the car?" for the Team tab.
 * -----------------------------------------------------------------------------
 * telemetry/setupOnCar.ts reads LMU's `/rest/garage/summary`; the fixture is a
 * live capture (2026-12-02, Silverstone, Porsche 911 GT3 R) trimmed to the
 * fields the reader touches. team-snapshot.js then carries the result to the
 * Team tab and the relay, bounded.
 *
 * Needs `npm run build` first (reads dist/).
 *
 * Run: npm run test:setuponcar
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { readSetupOnCar, MAX_CHANGES } = require('../dist/telemetry/setupOnCar.js');
const { buildTeamSnapshot } = require('../electron/team-snapshot.js');

let failed = 0;
let passed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; return; }
  failed++;
  console.error(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
}

const FIX = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'garage-summary-911.json'), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(FIX));
const keyOf = (su, label) => (su.key.find((k) => k.label === label) || {}).value;

// ── The live capture ──────────────────────────────────────────────────────
{
  const su = readSetupOnCar(FIX);
  check('reads the capture', !!su);
  check('name drops the track folder', su.name === 'GO V1.4.3 992GT3 LMGT3 SIL R Esport', su.name);
  check('folder kept', su.folder === 'Silverstone', su.folder);
  check('car is the model', su.car === 'Porsche 911 GT3 R LMGT3', su.car);
  check('a saved setup is not edited', su.edited === false && su.changes.length === 0);
  check('rear wing in the game\'s words', keyOf(su, 'Rear wing') === '12.3 deg', keyOf(su, 'Rear wing'));
  check('equal pairs print once', keyOf(su, 'Pressures F') === '136 kPa', keyOf(su, 'Pressures F'));
  check('compound across four corners', keyOf(su, 'Compound') === 'Medium', keyOf(su, 'Compound'));
  check('ARB', keyOf(su, 'Anti-roll bar F') === 'P6' && keyOf(su, 'Anti-roll bar R') === 'P2');
  check('ride heights', keyOf(su, 'Ride height F') === '5.0 cm' && keyOf(su, 'Ride height R') === '8.1 cm');
  check('fingerprint present', /^[0-9a-f]{16}$/.test(su.fp), su.fp);
  check('fingerprint stable', readSetupOnCar(clone()).fp === su.fp);
  check('no N/A rows', su.key.every((k) => !/N\/A/.test(k.value)));
}

// ── Edited on the car ─────────────────────────────────────────────────────
{
  const raw = clone();
  raw.unsavedChanges = true;
  const wing = raw.settingSummaries.AERODYNAMICS_REAR.VM_REAR_WING;
  wing.stringValue = '11.0 deg';
  wing.value = 5;
  raw.settingSummaries.TIRES_FRONT['WM_PRESSURE-W_FL'].stringValue = '140 kPa';
  raw.settingSummaries.TIRES_FRONT['WM_PRESSURE-W_FL'].value = 9;
  const su = readSetupOnCar(raw);
  check('edited flag', su.edited === true);
  check('two changes listed', su.changes.length === 2, JSON.stringify(su.changes));
  const w = su.changes.find((c) => c.label === 'Rear wing');
  check('change reads saved → now', w && w.from === '12.3 deg' && w.to === '11.0 deg', JSON.stringify(w));
  check('corner keys are humanised', su.changes.some((c) => c.label === 'Pressure FL'), su.changes.map((c) => c.label).join());
  check('unequal pair prints both', keyOf(su, 'Pressures F') === '140 kPa / 136 kPa', keyOf(su, 'Pressures F'));
  check('different tune, different fingerprint', su.fp !== readSetupOnCar(FIX).fp);

  // Edited without the flag (the per-setting diff alone) still counts.
  raw.unsavedChanges = false;
  check('a diff alone marks it edited', readSetupOnCar(raw).edited === true);
}

// ── Captions, caps and odd payloads ───────────────────────────────────────
{
  const raw = clone();
  raw.settingSummaries.AERODYNAMICS_FRONT.VM_OIL_RADIATOR.stringValue = 'Closed';
  const su = readSetupOnCar(raw);
  check('a caption names the change', su.changes[0] && su.changes[0].label === 'Oil radiator cover', JSON.stringify(su.changes[0]));

  const many = clone();
  let n = 0;
  for (const group of Object.values(many.settingSummaries)) {
    for (const row of Object.values(group)) {
      if (row && typeof row === 'object' && !/N\/A/.test(row.stringValue)) { row.stringValue += ' x'; n++; }
    }
  }
  const capped = readSetupOnCar(many);
  check('changes capped', capped.changes.length === MAX_CHANGES, `${capped.changes.length}`);
  check('the rest counted', capped.moreChanges === n - MAX_CHANGES, `${capped.moreChanges} vs ${n - MAX_CHANGES}`);

  const def = clone();
  def.activeSetup = '<Factory Defaults>';
  const d = readSetupOnCar(def);
  check('placeholder name loses its brackets', d.name === 'Factory Defaults' && d.folder === undefined, JSON.stringify(d.name));

  const none = clone();
  delete none.activeSetup;
  check('no name → empty, still read', readSetupOnCar(none).name === '');

  check('null → null', readSetupOnCar(null) === null);
  check('no settings → null', readSetupOnCar({ activeSetup: 'x' }) === null);
  check('empty settings → null', readSetupOnCar({ settingSummaries: {} }) === null);
  check('junk groups survive', readSetupOnCar({ settingSummaries: { A: null, B: 3 } }) === null);
}

// ── Through the Team snapshot ─────────────────────────────────────────────
{
  const frame = {
    source: 'lmu',
    connected: true,
    session: { type: 'race' },
    player: { position: 1 },
    standings: [],
  };
  check('no setup → none in the snapshot', buildTeamSnapshot(frame, 1).car.setup === undefined);

  const su = readSetupOnCar(FIX);
  const snap = buildTeamSnapshot({ ...frame, setup: su }, 1);
  check('setup rides on car', snap.car.setup && snap.car.setup.name === su.name);
  check('key values carried', snap.car.setup.key.length === su.key.length);
  check('fingerprint carried', snap.car.setup.fp === su.fp);

  const huge = { ...su, name: 'n'.repeat(500), changes: Array(50).fill({ label: 'a', from: 'b', to: 'c', junk: 1 }) };
  const bounded = buildTeamSnapshot({ ...frame, setup: huge }, 1).car.setup;
  check('name bounded', bounded.name.length === 120);
  check('changes bounded and pruned', bounded.changes.length === 12 && !('junk' in bounded.changes[0]));
  check('setup stays small', JSON.stringify(snap.car.setup).length < 2000, `${JSON.stringify(snap.car.setup).length} bytes`);
}

console.log(`\ntest-setup-on-car: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
