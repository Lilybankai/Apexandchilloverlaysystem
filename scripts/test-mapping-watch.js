/**
 * scripts/test-mapping-watch.js — the frozen shared-memory view detector
 * (src/telemetry/mappingWatch.ts) and its wiring into both LMU readers.
 *
 * The bug (2026-12-10): restart LMU while Apex keeps running and the readers
 * kept the previous game's view for good: speed 0, a flat rpm, no pedals.
 */
'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { FrozenMappingWatch } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'mappingWatch.js'));

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined && !ok ? `   [${detail}]` : ''}`);
}

let t = 0;
const w = new FrozenMappingWatch(3000, () => t);
check('first read never stale', w.stale(100) === false);
t = 1000;
check('a moving counter is never stale', w.stale(150) === false);
t = 3900;
check('unchanged for 2.9 s: not yet', w.stale(150) === false);
t = 4100;
check('unchanged for 3.1 s: reopen', w.stale(150) === true);
t = 4200;
check('right after a reopen: not again at once', w.stale(150) === false);
t = 6000;
check('still frozen (paused game) inside the rate limit: no', w.stale(150) === false);
t = 7300;
check('still frozen after another 3 s: reopen again', w.stale(150) === true);
t = 7400;
check('the live buffer moves: fine', w.stale(9) === false);
for (let i = 0; i < 100; i++) {
  t += 20;
  if (w.stale(10 + i)) {
    check('no reopen while the counter moves', false, `at ${t}`);
    break;
  }
}
check('100 moving reads: no reopen', true);

// Wiring: both readers consult the watch right after (re)opening the view.
for (const f of ['lmuLocalCar.ts', 'lmuScoring.ts']) {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'telemetry', f), 'utf8');
  check(`${f}: owns a FrozenMappingWatch`, /new FrozenMappingWatch\(\d+\)/.test(src));
  check(`${f}: read() reopens a frozen view`, /this\.frozen\.stale\(w\.readU32\(this\.view, 0\)\)\)\s*\{\s*this\.stop\(\);\s*this\.open\(\);/.test(src));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
