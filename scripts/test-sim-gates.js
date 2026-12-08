/**
 * scripts/test-sim-gates.js — which sim a feature may act on (electron/sim-gates.js).
 * -----------------------------------------------------------------------------
 * The rules are lists of the sims that HAVE a feature, so a third sim
 * (RaceRoom, 'r3e') starts with each one off rather than being read as LMU the
 * way the old two-way tests (`x === 'iracing' ? … : 'lmu'`) read it. Pure: no
 * Electron, no dist/. Run with `node scripts/test-sim-gates.js`.
 */
'use strict';

const sims = require('../electron/control-panel/sims.js');
const gates = require('../electron/sim-gates.js');
const { eligibleToPublish } = require('../electron/team-cloud.js');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined && !ok ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
}

// ── 1. The shared sims list ─────────────────────────────────────────────────
console.log('\nThe sims list (control-panel/sims.js)');
check('three sims, LMU first', sims.SIMS.join() === 'lmu,iracing,r3e', sims.SIMS.join());
check('the list is frozen', Object.isFrozen(sims.SIMS));
for (const s of ['lmu', 'iracing', 'r3e']) check(`${s} is a known sim`, sims.isKnownSim(s));
for (const s of ['', 'rf2', 'simulator', 'IRACING', undefined, null, 3]) {
  check(`${JSON.stringify(s)} is not a known sim`, !sims.isKnownSim(s));
}
check('simOr keeps r3e', sims.simOr('r3e') === 'r3e');
check('simOr keeps iracing', sims.simOr('iracing') === 'iracing');
check('simOr: absent is LMU', sims.simOr(undefined) === 'lmu');
check('simOr: unknown is LMU', sims.simOr('ams2') === 'lmu');
check('simOr: unknown with a fallback', sims.simOr('ams2', null) === null);
check('RaceRoom is named RaceRoom', sims.label('r3e') === 'RaceRoom');
check('RaceRoom short name', sims.shortLabel('r3e') === 'R3E');
check('LMU named in full', sims.label('lmu') === 'Le Mans Ultimate');
check('unknown named as LMU', sims.label('nope') === 'Le Mans Ultimate');
check('every sim has a label and a short name', sims.SIMS.every((s) => sims.LABEL[s] && sims.SHORT[s]));

// ── 2. Feature lists ────────────────────────────────────────────────────────
console.log('\nFeature lists');
check('relay: LMU and iRacing', gates.relaySim('lmu') && gates.relaySim('iracing'));
check('relay: never RaceRoom (no team events)', !gates.relaySim('r3e'));
check('relay: not the demo feed', !gates.relaySim('simulator'));
check('relayOffSim: RaceRoom is a known sim without the relay', gates.relayOffSim('r3e'));
check('relayOffSim: LMU / iRacing are relay sims', !gates.relayOffSim('lmu') && !gates.relayOffSim('iracing'));
check('relayOffSim: a non-sim source keeps its old behaviour', !gates.relayOffSim('simulator') && !gates.relayOffSim('rf2'));
check('engineer: LMU and iRacing', gates.engineerSim('lmu') && gates.engineerSim('iracing'));
check('engineer: RaceRoom too (since 2026-12-08)', gates.engineerSim('r3e'));
check('engineer: not an unknown sim', !gates.engineerSim('ams2'));
check('every relay sim is a known sim', gates.RELAY_SIMS.every(sims.isKnownSim));
check('every engineer sim is a known sim', gates.ENGINEER_SIMS.every(sims.isKnownSim));

// ── 3. Reference pace ───────────────────────────────────────────────────────
console.log('\nReference pace');
check('an LMU session is scored', gates.scoresReferencePace({ sim: 'lmu' }));
check('no sim (old lap log) is LMU', gates.scoresReferencePace({}));
check('an iRacing session is not', !gates.scoresReferencePace({ sim: 'iracing' }));
check('a RaceRoom session is not', !gates.scoresReferencePace({ sim: 'r3e' }));

// ── 4. The relay's two ends on a RaceRoom frame ─────────────────────────────
console.log('\nThe relay on RaceRoom');
const tyre = { wear: 0.98, tempC: 80 };
const r3eFrame = {
  connected: true,
  source: 'r3e',
  session: { onTrack: true },
  player: {},
  standings: [{ isPlayer: true, isOwn: true }],
};
const snap = { car: { tyres: { frontLeft: tyre, frontRight: tyre, rearLeft: tyre, rearRight: tyre } } };
check('a RaceRoom frame with live tyres never publishes', !eligibleToPublish(r3eFrame, snap));
check('drivingHere is false on RaceRoom (not a relay sim)', !gates.drivingHere(r3eFrame));
check('watchingAnotherCar is false on RaceRoom',
  !gates.watchingAnotherCar({ ...r3eFrame, standings: [{ isPlayer: true, isOwn: false, teammateDriving: true }] }));
// The same frame as LMU, driving here: it publishes — the gate is the sim, nothing else.
check('the same frame from LMU does publish', eligibleToPublish({ ...r3eFrame, source: 'lmu' }, snap));
// A non-sim source keeps the old behaviour (published on tyre data alone).
check('the demo feed keeps its old behaviour', eligibleToPublish({ ...r3eFrame, source: 'simulator' }, snap));

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
