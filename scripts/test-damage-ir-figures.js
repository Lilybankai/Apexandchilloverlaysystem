/**
 * scripts/test-damage-ir-figures.js
 * -----------------------------------------------------------------------------
 * "The percentages stayed 100%" (iRacing, 1.3.30-beta.1).
 *
 * The only percentages the Damage widget drew on iRacing were the four tread
 * figures on the car design, and on iRacing those are a pit-stall reading: they
 * cannot move on track. So a car flagged for a mandatory repair after a 10.8 g
 * hit sat there with four green wheels reading "TYRE 100%".
 *
 * This replays the real race that crash is in (scripts/fixtures/
 * iracing-cap4-race) through the real provider and the real widget and holds
 * the rule: on iRacing the widget shows no percentage at all, and it does show
 * what the sim said the tick it said it.
 *
 *  1. the capture itself: wear did not move through the crash (the cause)
 *  2. the widget over that race: no percentage, repair state on the hit tick
 *  3. both repair clocks, when the sim publishes them
 *  4. a hard hit iRacing has not flagged is not "clean"
 *  5. LMU and RaceRoom keep their live tread figures
 *
 * Run: `npm run build && npm run test:damage-ir-figures`.
 */
'use strict';

const path = require('path');
const { load, visible, lmuFrame, irFrame, carParts } = require('./damage-widget-harness');

const dist = (m) => require(path.join(__dirname, '..', 'dist', m));
const { CaptureSource } = dist('telemetry/iracing/captureSource.js');
const { IRacingProvider } = dist('telemetry/iracing/iracingProvider.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/**
 * Every piece of text a viewer can see on the widget, except the hover-only
 * opacity control (whose "100%" is the slider's own readout).
 */
function shownText(w) {
  const out = [];
  const walk = (n) => {
    if (n.hidden || n.style.display === 'none') return;
    if ((' ' + n.className + ' ').indexOf(' damage__opacity-anchor ') >= 0) return;
    if (!n.children.length && n.textContent) out.push(n.textContent);
    n.children.forEach(walk);
  };
  walk(w.root);
  return out;
}
const percents = (w) => shownText(w).filter((t) => /\d\s*%/.test(t));

/** The cap4 race through the provider: every connected frame, in order. */
function replayRace(each) {
  const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap4-race'));
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: null });
  p.start();
  let t = 1e12;
  while (!src.done()) {
    t += 100;
    const fr = p.poll(t, 100);
    if (fr.source === 'iracing' && fr.connected) each(fr);
  }
  p.stop && p.stop();
}

/* -------------------------------------------------------------------------- */
console.log('\n1) the cause, in the recorded race: tread does not move on track');
const race = [];
replayRace((fr) => race.push(fr));
{
  const hitAt = race.findIndex((f) => f.player.repair && f.player.repair.required !== 'none');
  check('the race has frames and a crash in it', race.length > 500 && hitAt > 0, race.length + ' / ' + hitAt);
  const wearOf = (f) => ['frontLeft', 'frontRight', 'rearLeft', 'rearRight'].map((k) => f.player.tyres[k].wear);
  const before = wearOf(race[hitAt - 1]);
  const after = wearOf(race[Math.min(race.length - 1, hitAt + 50)]);
  check('all four read 100% before the hit', before.every((x) => Math.round(x * 100) === 100), before.join(','));
  check('and the identical figures after it', before.join() === after.join(), after.join(','));
  check('a 10+ g hit was recorded on that tick', race[hitAt].player.repair.lastImpactG >= 10, race[hitAt].player.repair.lastImpactG);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the widget over that race (car design)');
{
  const w = load('?w=damage&damage=car');
  const c = carParts(w);
  let pctFrames = 0;
  let firstPct = '';
  let colouredWheels = 0;
  let flaggedShown = -1;
  let hitIdx = -1;
  let arrowAtHit = false;
  let captions = 0;
  race.forEach((fr, i) => {
    w.push(fr);
    const pc = percents(w);
    if (pc.length) {
      pctFrames++;
      if (!firstPct) firstPct = pc.join(' | ');
    }
    if (c.wheels.some((x) => x.getAttribute('data-wear') !== 'unknown')) colouredWheels++;
    if (c.corners.some((k) => visible(k))) captions++;
    const r = fr.player.repair;
    if (r && r.required !== 'none' && hitIdx < 0) {
      hitIdx = i;
      arrowAtHit = c.hit.style.display === '';
      const txt = shownText(w).join(' | ');
      if (/OPTIONAL REPAIR|MANDATORY REPAIR/.test(txt)) flaggedShown = i;
    }
  });
  check('no percentage is ever shown on iRacing', pctFrames === 0, pctFrames + ' frames, e.g. ' + firstPct);
  check('wheels are never coloured by the stale reading', colouredWheels === 0, colouredWheels);
  check('no corner captions (nothing true to write beside a corner)', captions === 0, captions);
  check('the repair state is on screen the very frame iRacing raised it', flaggedShown === hitIdx && hitIdx > 0, flaggedShown + ' vs ' + hitIdx);
  check('with the hit arrow', arrowAtHit);

  // The same race on the list design: it never had a percentage, and must not grow one.
  const l = load('?w=damage');
  let listPct = 0;
  race.forEach((fr) => {
    l.push(fr);
    if (percents(l).length) listPct++;
  });
  check('list design: no percentage either', listPct === 0, listPct);
}

/* -------------------------------------------------------------------------- */
console.log('\n3) both repair clocks');
{
  const w = load('?w=damage&damage=car');
  const line = (key) => w.qa('.damage__tyre').find((r) => r.children[0] && r.children[0].textContent === key);
  w.push(irFrame({ required: 'mandatory', repairSec: 41.5, optionalRepairSec: 92 }));
  const hero = w.q('.damage__hero-num');
  check('mandatory seconds are the headline', visible(hero) && hero.textContent === '41.5', hero.textContent);
  check('optional seconds on their own line beside it', visible(line('OPTIONAL REPAIR')) && line('OPTIONAL REPAIR').children[2].textContent === '92.0 s');
  check('the headline figure is not repeated as a line', !visible(line('REQUIRED REPAIR')));

  w.push(irFrame({ required: 'optional', repairSec: -1, optionalRepairSec: 18 }));
  check('optional only: it is the headline, no lines', hero.textContent === '18.0' && !visible(line('OPTIONAL REPAIR')) && !visible(line('REQUIRED REPAIR')));

  w.push(irFrame({ required: 'mandatory', towSec: 127.5, repairSec: 30, optionalRepairSec: 12 }));
  check('under tow the tow clock leads and both repair clocks are lines', hero.textContent === '128' && visible(line('REQUIRED REPAIR')) && visible(line('OPTIONAL REPAIR')));

  w.push(irFrame({ required: 'optional' }));
  check('unpublished clocks (0 on the wire) show no line and no "0 s"', !visible(line('OPTIONAL REPAIR')) && !visible(line('REQUIRED REPAIR')) && !visible(hero));
}

/* -------------------------------------------------------------------------- */
console.log('\n4) a hard hit iRacing has not flagged');
{
  const w = load('?w=damage');
  const meta = w.q('[data-role="meta"]');
  const state = w.q('.damage__clean-text');
  w.push(irFrame({ lastImpactG: 8.2, msSinceImpact: 4000, lastImpactDeg: 90 }));
  check('header names the hit, not CLEAN', meta.textContent === 'HIT 8.2 g' && meta.getAttribute('data-state') === 'alarm', meta.textContent);
  check('state line: hit, no repair flagged yet', state.textContent === 'HIT · NO REPAIR FLAGGED YET', state.textContent);
  w.push(irFrame({ lastImpactG: 8.2, msSinceImpact: 120000, lastImpactDeg: 90 }));
  check('a minute on with still no flag: NO REPAIR (the sim\'s word), never CLEAN', meta.textContent === 'NO REPAIR' && state.textContent === 'NO REPAIR FLAGGED', meta.textContent + ' / ' + state.textContent);
  w.push(irFrame({ required: 'optional', lastImpactG: 3.1, msSinceImpact: 1000 }));
  check('a flag outranks the hit wording', meta.textContent === 'OPT REPAIR' && state.textContent === 'OPTIONAL REPAIR', meta.textContent);
}

/* -------------------------------------------------------------------------- */
console.log('\n5) LMU and RaceRoom are unchanged');
{
  const w = load('?w=damage&damage=car');
  const c = carParts(w);
  w.push(lmuFrame({}, [0.71, 0.66, 0.38, 0.12]));
  check('LMU: live tread beside each corner', c.corners.every((k) => visible(k)) && c.corners[3].children[2].textContent === 'TYRE 12%', c.corners[3].children[2].textContent);
  check('LMU: wheels coloured', c.wheels.map((x) => x.getAttribute('data-wear')).join(',') === 'good,good,low,crit');

  // RaceRoom fills the same `damage` block (health turned into severity).
  const r3e = lmuFrame({ aero: 0.3, suspension: [0.2, 0.2, 0.2, 0.2], hasDamage: true, grades: { aero: 'major', suspension: ['major', 'major', 'major', 'major'] } }, [0.9, 0.9, 0.8, 0.8]);
  r3e.source = 'r3e';
  w.push(r3e);
  check('RaceRoom: SUSP 20% and TYRE 90% at a corner', c.corners[0].children[1].textContent === 'SUSP 20%' && c.corners[0].children[2].textContent === 'TYRE 90%', c.corners[0].children[1].textContent);
  check('RaceRoom: AERO 30.0%', c.foot.children[2].textContent === '30.0%');

  // Switching sim on one widget instance restores the captions.
  w.push(irFrame({ required: 'optional' }));
  check('to iRacing: captions go', c.corners.every((k) => !visible(k)));
  w.push(lmuFrame({}, [1, 1, 1, 1]));
  check('back to LMU: captions return', c.corners.every((k) => visible(k)) && visible(c.corners[0].children[2]));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
