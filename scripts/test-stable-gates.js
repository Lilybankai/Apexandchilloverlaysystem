#!/usr/bin/env node
/**
 * test-stable-gates.js — what stable 1.3.27 opens, and what stays beta.
 * -----------------------------------------------------------------------------
 * Carl, 2026-12-17: stable now ships from the beta line. Opened to every
 * channel (sign-in / membership rules unchanged): the Wheel tab (LMU only),
 * Training mode and its widgets,
 * the Practice tab with the live practice coach, Review's lap coach + Show me,
 * and the fair-comparison chips on Review boards. Still beta: Fuel & Strategy,
 * Peripherals (on stable in 1.3.27 only; beta again from 1.3.28, Carl
 * 2026-12-18),
 * and ALL of iRacing — a stable install never offers it, and one that had it
 * chosen runs as LMU with the stored choice kept for a return to beta.
 *
 *   1. sims.js: the offered list per channel.
 *   2. main.js simOf / betaOnThisChannel / overlay + coaching gates (vm).
 *   3. main.js iRacing doors: chooseSim, sim:get, pit commands, boards,
 *      the channel switch, Discord.
 *   4. The panel: the sim menu, the chooser, Discord's boxes.
 *   5. The opened features: markup, panel gates, catalog, main gates.
 *   6. Beta unchanged.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CP = path.join(ROOT, 'electron', 'control-panel');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail !== undefined ? `   [${detail}]` : ''}`); }
}

/** A function's source, by brace matching (comments and strings skipped). */
function balanced(src, at) {
  let depth = 0;
  for (let i = at; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') if (--depth === 0) return src.slice(at, i + 1);
  }
  throw new Error('unterminated');
}
function fnSource(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`no function ${name}`);
  const body = src.indexOf('{', src.indexOf(')', at));
  return src.slice(at, body) + balanced(src, body);
}
const arraySource = (src, name) => balanced(src, src.indexOf('[', src.indexOf(`const ${name} = [`)));
/** The body of one `ipcMain.handle('<name>'` up to the next handler. */
function handler(src, name) {
  const i = src.indexOf(`ipcMain.handle('${name}'`);
  if (i < 0) return '';
  const j = src.indexOf('ipcMain.handle(', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
}

const SIMS = require('../electron/control-panel/sims.js');
const MAIN = read('electron', 'main.js');
const HTML = read('electron', 'control-panel', 'index.html');
const PANEL = read('electron', 'control-panel', 'control-panel.js');

// ── 1. sims.js ──────────────────────────────────────────────────────────────
console.log('\n1) sims.js: what each channel is offered');
check('iRacing is the one beta sim', SIMS.BETA_SIMS.join() === 'iracing');
check('stable is offered LMU and RaceRoom', SIMS.offeredSims(false).join() === 'lmu,r3e', SIMS.offeredSims(false).join());
check('beta is offered all three', SIMS.offeredSims(true).join() === 'lmu,iracing,r3e', SIMS.offeredSims(true).join());
check('isOffered: iRacing only on beta', !SIMS.isOffered('iracing', false) && SIMS.isOffered('iracing', true));
check('isOffered: RaceRoom and LMU everywhere', SIMS.isOffered('r3e', false) && SIMS.isOffered('lmu', false));
check('isOffered: unknown sims never', !SIMS.isOffered('ams2', true) && !SIMS.isOffered(undefined, true));

// ── 2. main.js gates, run ───────────────────────────────────────────────────
console.log('\n2) main.js simOf and the channel gates');
let prerelease = false;
const ctx = vm.createContext({
  SIMS: SIMS.SIMS,
  SIM_FACTS: SIMS,
  app: { getVersion: () => (prerelease ? '1.3.28-beta.1' : '1.3.27') },
  updateChannel: { isPrereleaseVersion: (v) => /-/.test(String(v)) },
  // The Dash overlay's gate (main: admin || hardware dash), flipped below.
  dashOverlayAllowed: () => dashAllowed,
});
let dashAllowed = false;
vm.runInContext(
  [
    `var OVERLAY_CATALOG = ${arraySource(MAIN, 'OVERLAY_CATALOG')};`,
    `var TRAINING_CATALOG = ${arraySource(MAIN, 'TRAINING_CATALOG')};`,
    `var COACHING_SIMS = ${balanced(MAIN, MAIN.indexOf('Object.freeze(', MAIN.indexOf('const COACHING_SIMS =')) + 'Object.freeze'.length)};`,
    `var COACHING_BETA_SIMS = ${balanced(MAIN, MAIN.indexOf('Object.freeze(', MAIN.indexOf('const COACHING_BETA_SIMS =')) + 'Object.freeze'.length)};`,
    fnSource(MAIN, 'betaOnThisChannel'),
    fnSource(MAIN, 'simOf'),
    fnSource(MAIN, 'overlayOnThisChannel'),
    fnSource(MAIN, 'practiceOnThisChannel'),
    fnSource(MAIN, 'trainingOnThisChannel'),
  ].join('\n'),
  ctx,
  { filename: 'main.js (extract)' },
);
const run = (code) => vm.runInContext(code, ctx);
const simOf = (s) => run(`simOf(${JSON.stringify(s)})`);
check('stable + iRacing chosen → runs as LMU', simOf({ sim: 'iracing', updateChannel: 'stable' }) === 'lmu');
check('stable + no channel stored + iRacing → LMU', simOf({ sim: 'iracing' }) === 'lmu');
check('stable + RaceRoom → RaceRoom', simOf({ sim: 'r3e', updateChannel: 'stable' }) === 'r3e');
check('stable + LMU → LMU', simOf({ sim: 'lmu', updateChannel: 'stable' }) === 'lmu');
check('beta + iRacing → iRacing', simOf({ sim: 'iracing', updateChannel: 'beta' }) === 'iracing');
prerelease = true;
check('a beta build running, channel set back to stable → still iRacing', simOf({ sim: 'iracing', updateChannel: 'stable' }) === 'iracing');
prerelease = false;
const ids = (list, s) => run(`${list}.filter((o) => overlayOnThisChannel(${JSON.stringify(s)}, o)).map((o) => o.id)`);
const irOnly = run("OVERLAY_CATALOG.filter((o) => Array.isArray(o.sims) && o.sims.length === 1 && o.sims[0] === 'iracing').map((o) => o.id)");
check('there are iRacing-only widgets to test with', irOnly.length > 0, irOnly.join());
const stableIr = ids('OVERLAY_CATALOG', { sim: 'iracing', updateChannel: 'stable' });
check('stable + iRacing chosen: no iRacing-only widget offered', irOnly.every((id) => !stableIr.includes(id)), stableIr.join());
const betaIr = ids('OVERLAY_CATALOG', { sim: 'iracing', updateChannel: 'beta' });
check('beta + iRacing: the iRacing widgets are offered', irOnly.every((id) => betaIr.includes(id)));
const trainingStable = ids('TRAINING_CATALOG', { sim: 'lmu', updateChannel: 'stable' });
check('stable LMU: every training widget (Training is stable since 1.3.27)', trainingStable.length === run('TRAINING_CATALOG.length'), trainingStable.join());
check('no training widget carries gated:beta', run("TRAINING_CATALOG.every((o) => o.gated !== 'beta')"));
const gate = (fn, s) => run(`${fn}(${JSON.stringify(s)})`);
for (const fn of ['practiceOnThisChannel', 'trainingOnThisChannel']) {
  check(`${fn}: stable LMU on`, gate(fn, { sim: 'lmu', updateChannel: 'stable' }) === true);
  check(`${fn}: stable RaceRoom on`, gate(fn, { sim: 'r3e', updateChannel: 'stable' }) === true);
  check(`${fn}: iRacing chosen on stable runs as LMU, so on`, gate(fn, { sim: 'iracing', updateChannel: 'stable' }) === true);
}
// iRacing coaching (claude/iracing-coaching): beta only, and gated on the
// channel itself — not just on iRacing being a beta sim — so promoting the sim
// to stable could not open it. Prove both with the sim offered everywhere.
check('practiceOnThisChannel: iRacing on beta on', gate('practiceOnThisChannel', { sim: 'iracing', updateChannel: 'beta' }) === true);
check('trainingOnThisChannel: iRacing on beta on', gate('trainingOnThisChannel', { sim: 'iracing', updateChannel: 'beta' }) === true);
{
  const irBetaTraining = ids('TRAINING_CATALOG', { sim: 'iracing', updateChannel: 'beta' });
  check('beta + iRacing: the training cards, never Ghost HUD or Reference Pace',
    irBetaTraining.join() === 'traininginputs,trainingcorner,trainingsectors,trainingcoach,trainingbrake,trainingfocus', irBetaTraining.join());
}
check('every iRacing training card is beta only (betaSims)', run("TRAINING_CATALOG.filter((o) => (o.sims || []).includes('iracing')).every((o) => Array.isArray(o.betaSims) && o.betaSims.includes('iracing'))") === true);
{
  const realOffered = SIMS.isOffered;
  ctx.SIM_FACTS = { ...SIMS, isOffered: (sim) => SIMS.SIMS.includes(sim) };
  check('iRacing offered on stable (hypothetically): simOf keeps iRacing', simOf({ sim: 'iracing', updateChannel: 'stable' }) === 'iracing');
  for (const fn of ['practiceOnThisChannel', 'trainingOnThisChannel']) {
    check(`${fn}: …and iRacing coaching stays OFF on stable`, gate(fn, { sim: 'iracing', updateChannel: 'stable' }) === false);
  }
  const irStableTraining = ids('TRAINING_CATALOG', { sim: 'iracing', updateChannel: 'stable' });
  check('…and no training widget is offered for iRacing on stable', irStableTraining.length === 0, irStableTraining.join());
  ctx.SIM_FACTS = { ...SIMS, isOffered: realOffered };
}
check('COACHING_BETA_SIMS is iRacing alone', run('COACHING_BETA_SIMS.join()') === 'iracing');
check('LMU and RaceRoom coaching: identical on stable and beta', ['practiceOnThisChannel', 'trainingOnThisChannel'].every((fn) =>
  ['lmu', 'r3e'].every((sim) => gate(fn, { sim, updateChannel: 'stable' }) === true && gate(fn, { sim, updateChannel: 'beta' }) === true)));
check('LMU and RaceRoom training widgets: identical on stable and beta', ['lmu', 'r3e'].every((sim) =>
  ids('TRAINING_CATALOG', { sim, updateChannel: 'stable' }).join() === ids('TRAINING_CATALOG', { sim, updateChannel: 'beta' }).join()));
// The Dash overlay: admins and hardware-dash accounts only, on any channel.
check("the dash widget carries gated:'dash'", run("OVERLAY_CATALOG.some((o) => o.id === 'dash' && o.gated === 'dash')"));
check('dash: not offered on beta without access', !ids('OVERLAY_CATALOG', { sim: 'lmu', updateChannel: 'beta' }).includes('dash'));
check('dash: not offered on stable without access', !ids('OVERLAY_CATALOG', { sim: 'lmu', updateChannel: 'stable' }).includes('dash'));
dashAllowed = true;
check('dash: offered on stable with access', ids('OVERLAY_CATALOG', { sim: 'lmu', updateChannel: 'stable' }).includes('dash'));
check('dash: offered on beta with access', ids('OVERLAY_CATALOG', { sim: 'iracing', updateChannel: 'beta' }).includes('dash'));
dashAllowed = false;
check('main: dashOverlayAllowed = admin || hardware dash',
  /function dashOverlayAllowed\(\) \{\s*return adminStatus\.isAdmin\(\) \|\| hardwareDash\.owned\(\);/.test(MAIN));
check('main: a gate change redraws the layer and the cards',
  /function dashOverlayGateChanged\(\) \{[\s\S]{0,120}syncOverlayWindow\(\)[\s\S]{0,200}'overlays:changed'/.test(MAIN));
check('main: hardware dash and admin changes both call it',
  /onChange: \(\) => \{\s*dashService\.sync\(\);\s*dashOverlayGateChanged\(\);/.test(MAIN) &&
  /adminStatus\.init\(\{ auth: authService, onChange: \(\) => dashOverlayGateChanged\(\) \}\)/.test(MAIN));
check('main: every sign-in / out / delete re-asks admin status',
  (MAIN.match(/void hardwareDash\.onAuthChanged\(\);\s*void adminStatus\.onAuthChanged\(\);/g) || []).length === 3);
const fuel = run("OVERLAY_CATALOG.concat(TRAINING_CATALOG).filter((o) => o.gated === 'beta').map((o) => o.id)");
console.log(`        (still gated:'beta' in main's catalogs: ${fuel.join(', ') || 'none'})`);

// ── 3. main.js iRacing doors ───────────────────────────────────────────────
console.log('\n3) main.js: every iRacing door asks the channel');
const choose = fnSource(MAIN, 'chooseSim');
check('chooseSim refuses a sim not offered on this channel', /if \(!SIM_FACTS\.isOffered\(sim, betaOnThisChannel\(current\)\)\)[\s\S]{0,40}return \{ ok: false/.test(choose));
check('…before anything is saved', choose.indexOf('isOffered') < choose.indexOf('saveSettings('));
const simGet = handler(MAIN, 'sim:get');
check('sim:get answers the effective sim and the offered list', /sim: simOf\(s\)/.test(simGet) && /sims: SIM_FACTS\.offeredSims\(betaOnThisChannel\(s\)\)/.test(simGet));
// The pit commands switch, run.
{
  const pit = vm.createContext({ SIM_FACTS: SIMS, calls: [], serverModule: null, betaOnThisChannel: (s) => s.updateChannel === 'beta' });
  vm.runInContext(`${fnSource(MAIN, 'applyIracingPitCommands')}; serverModule = { setIracingPitCommands: (on) => calls.push(on) };`, pit);
  vm.runInContext("applyIracingPitCommands({ iracingPitCommands: true, updateChannel: 'stable' }); applyIracingPitCommands({ iracingPitCommands: true, updateChannel: 'beta' }); applyIracingPitCommands({ iracingPitCommands: false, updateChannel: 'beta' });", pit);
  check('iRacing pit commands: off on stable even when stored on; on for beta', pit.calls.join() === 'false,true,false', pit.calls.join());
}
check('the server start applies the pit switch', /applyIracingPitCommands\(settings\);/.test(fnSource(MAIN, 'startServer')));
// boardSim, run.
{
  let ch = 'stable';
  const b = vm.createContext({ SIM_FACTS: SIMS, loadSettings: () => ({ updateChannel: ch }), betaOnThisChannel: (s) => s.updateChannel === 'beta' });
  const src = MAIN.match(/const BOARD_SIMS = [^\n]+\nfunction boardSim\(value\) \{[\s\S]*?\n\}/);
  vm.runInContext(`${src[0]}\nthis.boardSim = boardSim;`, b);
  const stable = [b.boardSim('iracing'), b.boardSim('r3e'), b.boardSim('lmu')].join();
  ch = 'beta';
  const beta = [b.boardSim('iracing'), b.boardSim('r3e'), b.boardSim('lmu')].join();
  check('boards: iRacing\'s read LMU\'s on stable', stable === 'lmu,r3e,lmu', stable);
  check('boards: unchanged on beta', beta === 'iracing,r3e,lmu', beta);
}
const setCh = handler(MAIN, 'update:setChannel');
check('a channel switch that changes the sim restarts the server and reloads the panel',
  /const simBefore = simOf\(settings\);/.test(setCh) &&
  /if \(simOf\(after\) !== simBefore && simChosenThisRun\)[\s\S]{0,200}syncLmuServices\(\);[\s\S]{0,80}applyBindings\(after\);[\s\S]{0,80}loadPage\('panel'\);[\s\S]{0,80}startServer\(\)/.test(setCh));
check('…and re-applies the pit commands switch', /applyIracingPitCommands\(after\)/.test(setCh));
check('…fenced, so the update check still runs', /try \{[\s\S]*?simBefore[\s\S]*?\} catch \(e\)/.test(setCh) && setCh.indexOf('catch (e)') < setCh.indexOf('checkForUpdates'));
check('the stored sim is never rewritten to LMU by the gate', !/sim: 'lmu'/.test(setCh) && !/\.sim = 'lmu'/.test(MAIN));
check('Discord is told the offered sims', /discordCloud\.init\(\{[\s\S]{0,200}offeredSims: \(\) => SIM_FACTS\.offeredSims\(betaOnThisChannel\(loadSettings\(\)\)\)/.test(MAIN));
// discord-cloud, run.
{
  const dc = require('../electron/discord-cloud.js');
  let beta = false;
  dc.init({ auth: { stateForUi: () => ({ signedIn: false }) }, onState: () => {}, offeredSims: () => SIMS.offeredSims(beta) });
  check('discord-cloud: stable offers LMU + RaceRoom boxes', dc.stateForUi().sims.join() === 'lmu,r3e', dc.stateForUi().sims.join());
  beta = true;
  check('discord-cloud: beta offers all three', dc.stateForUi().sims.join() === 'lmu,iracing,r3e');
}

// ── 4. The panel ───────────────────────────────────────────────────────────
console.log('\n4) The panel: no iRacing on stable');
check('the sim menu\'s iRacing row ships hidden', /data-sim-pick="iracing" hidden>/.test(HTML));
check('the LMU and RaceRoom rows do not', /data-sim-pick="lmu">/.test(HTML) && /data-sim-pick="r3e">/.test(HTML));
check('the menu shows only what main offers (the sim in use always stays)',
  /opt\.hidden = !s\.sims\.includes\(opt\.dataset\.simPick\) && opt\.dataset\.simPick !== SIM;/.test(PANEL));
const CHOOSER = read('electron', 'control-panel', 'sim-select.html');
const CHOOSER_JS = read('electron', 'control-panel', 'sim-select.js');
check('the chooser\'s iRacing card ships hidden', /<label class="card" data-sim="iracing" hidden>/.test(CHOOSER));
check('…and the grid starts at two columns', /class="cards"[^>]*data-count="2"/.test(CHOOSER) && /\.cards\[data-count="2"\]/.test(read('electron', 'control-panel', 'sim-select.css')));
check('the chooser shows the offered cards, disabling the rest', /function offer\(sims\)/.test(CHOOSER_JS) && /card\.hidden = !on;/.test(CHOOSER_JS) && /radio\.disabled = !on;/.test(CHOOSER_JS) && /offer\(s\.sims\);/.test(CHOOSER_JS));
check('every iRacing-only element in the panel is sim-tagged', (() => {
  // The iRacing board tab, its view, the pit commands switch: data-sims="iracing".
  return /data-tab="iracingboard" data-sims="iracing"/.test(HTML) &&
    /<label class="field field--toggle" data-sims="iracing">\s*<span class="field__label">iRacing pit commands/.test(HTML);
})());
const DPANEL = read('electron', 'control-panel', 'discord-panel.js');
check('Discord: boxes only for the offered sims', /const list = offered\(\);/.test(DPANEL) && /const boxes = list/.test(DPANEL));
check('Discord: a sim the channel already has but is not offered is kept, hidden', /data-sim="\$\{esc\(s\)\}" checked hidden/.test(DPANEL));
check('Discord: the channel summary names offered sims only', /shownSimsOf\(ch\)\.map/.test(DPANEL));

// ── 5. The opened features ──────────────────────────────────────────────────
console.log('\n5) Opened to stable');
check('Practice tab: visible in the coaching sims (iRacing is itself beta-only)', /<button class="tab" type="button" data-tab="practice" data-sims="lmu r3e iracing">/.test(HTML));
check('Race/Training switch: not hidden, Training not disabled', /<div class="seg" id="mode-seg" data-sims="lmu r3e iracing"\s*\n/.test(HTML) && /data-mode="training">/.test(HTML) && !/data-mode="training" disabled/.test(HTML));
check('footer mode text: not hidden', /foot__mode foot__hide-sm" data-sims="lmu r3e iracing">/.test(HTML));
for (const id of ['eng-live-coach-field', 'eng-live-coach-approach-field', 'eng-live-coach-corners-field']) {
  check(`${id}: not hidden`, new RegExp(`id="${id}" data-sims="lmu r3e iracing">`).test(HTML));
}
check('Training tab still waits for Training mode', /data-tab="training"[^>]*hidden/.test(HTML) && /function applyTrainingVisibility\(\) \{\s*const on = panelMode === 'training';/.test(PANEL));
check('no beta gate left on Wheel / Practice in the panel',
  !/applyWheelTabVisibility\(|applyPracticeTabVisibility\(/.test(PANEL));
check('no beta gate left on Training mode', !/followingBeta/.test(fnSource(PANEL, 'applyTrainingVisibility')) && !/followingBeta/.test(fnSource(PANEL, 'setMode')) && !/followingBeta/.test(fnSource(PANEL, 'adoptTrainingMode')));
check('Fuel keeps its beta gate', /function applyFuelTabVisibility\(\)[\s\S]{0,400}followingBeta/.test(PANEL));
const COACH = require('../electron/control-panel/review-coach.js');
check('Review lap coach: a stable driver gets it', COACH.allowed({ followingBeta: false, hasApi: true, sessionType: 'Race' }));
check('Review fair chips: no channel check', /const fair = window\.FairChips \?/.test(read('electron', 'control-panel', 'review-panel.js')));
const CAT = require('../electron/control-panel/feature-catalog.js');
const tab = (id) => CAT.TABS.find((t) => t.id === id) || {};
for (const id of ['training', 'practice']) check(`catalog: tab ${id} not gated`, !tab(id).gated);
check('catalog: Fuel still gated beta', tab('fuel').gated === 'beta');
check('catalog: iRacing\'s board gated beta, with its actions', tab('iracingboard').gated === 'beta' &&
  CAT.ACTIONS.filter((x) => x.tab === 'iracingboard').every((x) => x.gated === 'beta'));
for (const slug of ['action:review.coach', 'action:review.showme']) {
  const a = CAT.ACTIONS.find((x) => x.slug === slug) || {};
  check(`catalog: ${slug} not gated, no "(beta)"`, !a.gated && !/beta/i.test(a.label || ''));
}

// ── 5b. Peripherals: back to beta (Carl, 2026-12-18) ─────────────────────────
console.log('\n5b) Peripherals beta-only again');
check('Peripherals tab: hidden until the channel is known', /<button class="tab" type="button" data-tab="peripherals" hidden>/.test(HTML));
// From 2026-12-29 an offered full-screen dash (registered hardware dash) also
// shows it, with only the Wheel screens page (peripherals-panel.js screensOnly).
check('Peripherals tab: shown when following beta, or for an offered dash', /function applyPeripheralsTabVisibility\(\) \{[\s\S]{0,200}tab\.hidden = !\(followingBeta \|\| dash\)/.test(PANEL));
check('Peripherals tab: re-checked when the update state arrives', /applyFuelTabVisibility\(\);\s*applyPeripheralsTabVisibility\(\);/.test(PANEL));
check('Peripherals: Beta chip back', /Peripherals <span class="chip"[^>]*>Beta/.test(HTML));
check('catalog: Peripherals gated beta', tab('peripherals').gated === 'beta');
check('main: peripheralsOnThisChannel is the beta rule', /function peripheralsOnThisChannel\(settings\) \{[\s\S]{0,200}overlayOnThisChannel\(settings, \{ gated: 'beta' \}\)/.test(MAIN));
check('main: lights, shakers and pedals all check the channel, sign-in and membership',
  (MAIN.match(/allowed: \(settings\) =>\s*peripheralsOnThisChannel\(settings \|\| loadSettings\(\)\) &&\s*authService\.stateForUi\(\)\.signedIn &&\s*billingService\.entitledNow\(\)/g) || []).length === 2);
check('Peripherals unavailable text names beta', /beta channel/.test(require('../electron/control-panel/peripherals-logic.js').statusView({ available: false }).unavailable));

// ── 6. Beta unchanged ──────────────────────────────────────────────────────
console.log('\n6) Beta unchanged');
check('beta + iRacing still runs iRacing', simOf({ sim: 'iracing', updateChannel: 'beta' }) === 'iracing');
check('beta is still offered iRacing in the chooser and menu', SIMS.offeredSims(true).includes('iracing'));
check('beta: the coaching gates are on for LMU and RaceRoom', gate('practiceOnThisChannel', { sim: 'lmu', updateChannel: 'beta' }) && gate('trainingOnThisChannel', { sim: 'r3e', updateChannel: 'beta' }));
check('beta: Review coach still shown', COACH.allowed({ followingBeta: true, hasApi: true, sessionType: 'Race' }));

console.log(`\ntest-stable-gates: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
