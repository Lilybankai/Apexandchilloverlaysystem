/**
 * scripts/test-sim-profiles.js — each sim keeps its own overlay set-up.
 * -----------------------------------------------------------------------------
 * electron/sim-profiles.js files the top-level overlay keys under the active
 * sim and swaps another sim's copy up when the sim changes. Pinned here:
 *
 *   - migration: a config from before per-sim state gives its one set-up to
 *     EVERY sim, so nobody's layout goes missing whichever sim opens next;
 *   - isolation: a change made while in one sim never reaches another;
 *   - switching swaps the whole per-sim set (layout, switches, options) and
 *     switching back restores the first sim's exactly;
 *   - global settings (text size, units, skin...) are never swapped;
 *   - the profiles map handed in is never mutated; a swapped-in profile goes
 *     through the normaliser; junk in, no throw;
 *   - main.js normalizeSimState returns exactly PER_SIM_KEYS, so a key added
 *     to one list and not the other fails here rather than on a driver's PC.
 *
 * Run: node scripts/test-sim-profiles.js
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { PER_SIM_KEYS, reconcile } = require('../electron/sim-profiles');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}
const json = (v) => JSON.stringify(v);
const SIMS = ['lmu', 'iracing', 'r3e'];

/** A loaded config from before per-sim state: one set-up, no profiles. */
function legacy() {
  return {
    sim: 'lmu',
    textScale: 120,
    speedUnit: 'mph',
    overlaySkin: 'apex',
    ingameEnabled: true,
    enabledOverlays: { standings: true, relative: true, mfd: false },
    ingameOverlays: { standings: true, relative: false },
    ingameLayout: { standings: { x: 24, y: 24, scale: 1, w: 560 } },
    trainingOverlays: { ghosthud: true },
    trainingLayout: { ghosthud: { x: 700, y: 480, scale: 1.2 } },
    widgetModes: { speedo: 'classic' },
    widgetOpacity: { fuel: 100 },
    widgetTextScale: { standings: 130 },
    standings: { limit: 'custom', ahead: 3, behind: 3 },
    relative: { pen: 'on', ve: 'off' },
    trackmap: { sectors: 'always' },
    mfdScreens: { screens: ['pit'], home: 'pit', returnSec: 8 },
    mfdAutoFade: true,
    speedoClassic: { centre: 'delta', info: 'laps' },
    radarIconScale: 70,
    delta: { sectors: 'on' },
    vr: { enabled: true, widgets: { speedo: { on: true } } },
  };
}

/** The file round trip main does between a save and the next load. */
const disk = (s) => JSON.parse(JSON.stringify(s));

console.log('\nsim profiles: migration');
{
  const s = reconcile(legacy(), 'lmu', SIMS);
  check('every sim gets a profile', SIMS.every((sim) => s.simProfiles[sim]));
  check(
    'each profile is the old set-up',
    SIMS.every((sim) => json(s.simProfiles[sim].ingameLayout) === json(legacy().ingameLayout)),
  );
  check(
    'each profile carries every per-sim key the config had',
    SIMS.every((sim) => PER_SIM_KEYS.every((k) => k in s.simProfiles[sim])),
  );
  check('active sim recorded', s.simProfilesActive === 'lmu');
  check('top level unchanged', json(s.ingameLayout) === json(legacy().ingameLayout));
  check('global keys stay out of the profiles', !('textScale' in s.simProfiles.lmu) && !('sim' in s.simProfiles.iracing));
  check('profiles are copies, not the top-level objects', s.simProfiles.iracing.ingameLayout !== s.ingameLayout);

  // A legacy config opened straight into iRacing: still the old layout there.
  const ir = reconcile({ ...legacy(), sim: 'iracing' }, 'iracing', SIMS);
  check('first open in iRacing keeps the old layout', json(ir.ingameLayout) === json(legacy().ingameLayout));
  check('… and LMU keeps it too', json(ir.simProfiles.lmu.ingameLayout) === json(legacy().ingameLayout));
  check('… active is iRacing', ir.simProfilesActive === 'iracing');
}

console.log('\nsim profiles: isolation and switching');
{
  // LMU, after migration, saved.
  let s = disk(reconcile(legacy(), 'lmu', SIMS));
  // Drag standings and switch the MFD on — in LMU.
  s.ingameLayout = { ...s.ingameLayout, standings: { x: 400, y: 300, scale: 1 } };
  s.enabledOverlays = { ...s.enabledOverlays, mfd: true };
  s.standings = { ...s.standings, ahead: 5 };
  s = disk(reconcile(s, 'lmu', SIMS));
  check('LMU edit filed under LMU', s.simProfiles.lmu.ingameLayout.standings.x === 400);
  check('LMU edit never reaches iRacing', s.simProfiles.iracing.ingameLayout.standings.x === 24);
  check('LMU edit never reaches RaceRoom', s.simProfiles.r3e.enabledOverlays.mfd === false);

  // Switch to iRacing (the chooser: `sim` changes, then a save).
  s.sim = 'iracing';
  s = disk(reconcile(s, 'iracing', SIMS));
  check('iRacing opens with its own layout', s.ingameLayout.standings.x === 24);
  check('iRacing opens with its own switches', s.enabledOverlays.mfd === false);
  check('iRacing opens with its own widget options', s.standings.ahead === 3);
  check('active moved to iRacing', s.simProfilesActive === 'iracing');
  check('global text size not swapped', s.textScale === 120 && s.speedUnit === 'mph');
  check('LMU copy kept as it was left', s.simProfiles.lmu.ingameLayout.standings.x === 400 && s.simProfiles.lmu.standings.ahead === 5);

  // Lay iRacing out differently.
  s.ingameLayout = { standings: { x: 1200, y: 40, scale: 0.8 } };
  s.widgetModes = { speedo: 'apex', delta: 'optimal' };
  s.vr = { enabled: false, widgets: {} };
  s = disk(reconcile(s, 'iracing', SIMS));
  check('iRacing edit filed under iRacing', s.simProfiles.iracing.ingameLayout.standings.x === 1200);
  check('iRacing edit never reaches LMU', s.simProfiles.lmu.ingameLayout.standings.x === 400);

  // Back to LMU.
  s.sim = 'lmu';
  s = disk(reconcile(s, 'lmu', SIMS));
  check('back in LMU: its layout restored', s.ingameLayout.standings.x === 400);
  check('back in LMU: its switches restored', s.enabledOverlays.mfd === true);
  check('back in LMU: its widget modes restored', s.widgetModes.speedo === 'classic');
  check('back in LMU: its VR panels restored', s.vr.enabled === true);
  check('iRacing copy kept', s.simProfiles.iracing.widgetModes.delta === 'optimal');

  // RaceRoom was never visited: it still has the migrated set-up.
  s.sim = 'r3e';
  s = disk(reconcile(s, 'r3e', SIMS));
  check('RaceRoom: the migrated set-up', s.ingameLayout.standings.x === 24 && s.trackmap.sectors === 'always');
}

console.log('\nsim profiles: normaliser, purity, junk');
{
  const start = disk(reconcile(legacy(), 'lmu', SIMS));
  start.simProfiles.iracing.radarIconScale = 9999; // a bad value on disk
  const before = json(start.simProfiles);
  const profilesRef = start.simProfiles;
  const seen = [];
  const out = reconcile({ ...start, sim: 'iracing' }, 'iracing', SIMS, (raw) => {
    seen.push(raw);
    return { ...raw, radarIconScale: Math.min(150, raw.radarIconScale) };
  });
  check('swapped-in profile goes through the normaliser', seen.length === 1 && out.radarIconScale === 150);
  check('the profile is saved normalised', out.simProfiles.iracing.radarIconScale === 150);
  check('input profiles map not mutated', json(profilesRef) === before);
  check('a new profiles map is returned', out.simProfiles !== profilesRef);

  // No swap → the normaliser is not run.
  let calls = 0;
  reconcile(disk(start), 'lmu', SIMS, () => {
    calls++;
    return {};
  });
  check('no swap, no normaliser run', calls === 0);

  // A profile missing from disk (a sim added later) starts as a copy.
  const partial = disk(start);
  delete partial.simProfiles.r3e;
  const p = reconcile(partial, 'lmu', SIMS);
  check('missing profile filled from the top level', json(p.simProfiles.r3e.ingameLayout) === json(p.ingameLayout));

  // An unknown holder on disk reads as a migration, not a crash.
  const odd = reconcile({ ...legacy(), simProfilesActive: 'gt7', simProfiles: 'nope' }, 'lmu', SIMS);
  check('junk profiles / holder → migrated', odd.simProfilesActive === 'lmu' && !!odd.simProfiles.iracing);

  let threw = false;
  try {
    reconcile(null, 'lmu', SIMS);
    reconcile({}, 'lmu', SIMS);
    reconcile({ simProfiles: { lmu: null }, simProfilesActive: 'lmu' }, 'iracing', SIMS);
  } catch (e) {
    threw = e.message;
  }
  check('junk in, no throw', threw === false, threw || undefined);
}

console.log('\nsim profiles: main.js agrees on the key list');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8').replace(/\r\n/g, '\n');
  const m = src.match(/function normalizeSimState\([^)]*\) \{[\s\S]*?\n {2}return \{\n([\s\S]*?)\n {2}\};\n\}/);
  check('normalizeSimState found', !!m);
  if (m) {
    const keys = [...m[1].matchAll(/^ {4}([A-Za-z]+)[,:]/gm)].map((x) => x[1]);
    const a = [...keys].sort().join(',');
    const b = [...PER_SIM_KEYS].sort().join(',');
    check('normalizeSimState returns exactly PER_SIM_KEYS', a === b, a === b ? undefined : `${a} vs ${b}`);
  }
  check('loadSettings reconciles', /return simProfiles\.reconcile\(settings, simOf\(settings\)/.test(src));
  check('saveSettings reconciles before writing', /function saveSettings\(settings\) \{[\s\S]{0,400}simProfiles\.reconcile\(/.test(src));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
