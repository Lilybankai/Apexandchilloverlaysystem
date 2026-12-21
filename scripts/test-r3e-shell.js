/**
 * scripts/test-r3e-shell.js — RaceRoom ('r3e') as a third sim in the app shell.
 * -----------------------------------------------------------------------------
 * The shell used to decide the sim with two-way tests that read any third sim
 * as LMU. This holds the N-way replacements to account, without Electron:
 *
 *   1. main.js's overlay catalog filter (`sims` + overlayOnThisChannel), per sim;
 *   2. buildServerConfig — RaceRoom mode runs the r3e provider and demo;
 *   3. hub.css's per-sim `[data-sims]` rule, evaluated for every sim;
 *   4. sim-boot.js stamps r3e (and still reads anything unknown as LMU);
 *   5. the chooser, the sim chip and the sim menu offer one entry per sim;
 *   6. the Engineer tab's tags match sim-gates ENGINEER_SIMS (off on r3e in v1);
 *   7. the overlay's class vocabulary for RaceRoom (client.js);
 *   8. the Wheel tab, the engineer bindings and the track-limits wording.
 *
 * main.js cannot be required outside Electron, so the pieces under test are
 * cut out of its source by bracket matching and run in a vm with stubs — the
 * code that runs is the code that ships. Run with `npm run test:r3e-shell`.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined && !ok ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
}

/**
 * The balanced bracket span starting at `open` (index of `{` or `[`), skipping
 * strings, template literals and comments. Enough JS for main.js's catalog
 * literals and small functions.
 */
function balanced(src, open) {
  const pairs = { '{': '}', '[': ']', '(': ')' };
  const stack = [];
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') { i = src.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === '}' || c === ']' || c === ')') {
      if (stack.pop() !== c) throw new Error(`unbalanced at ${i}`);
      if (!stack.length) return src.slice(open, i + 1);
    }
  }
  throw new Error('unterminated');
}

/** `function name(...) {...}` out of a source file. */
function fnSource(src, name) {
  const at = src.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`no function ${name}`);
  const body = src.indexOf('{', src.indexOf(')', at));
  return src.slice(at, body) + balanced(src, body);
}

/** `const NAME = [...]` out of a source file, as its literal text. */
function arraySource(src, name) {
  const at = src.indexOf(`const ${name} = [`);
  if (at < 0) throw new Error(`no array ${name}`);
  return balanced(src, src.indexOf('[', at));
}

const MAIN = read('electron', 'main.js');
const SIMS = require('../electron/control-panel/sims.js');
const GATES = require('../electron/sim-gates.js');

// ── 1. The overlay catalog, per sim ─────────────────────────────────────────
console.log('\nOverlay catalog per sim (main.js overlayOnThisChannel)');
const mainCtx = vm.createContext({
  SIM_FACTS: SIMS,
  SIMS: SIMS.SIMS,
  app: { getVersion: () => '9.9.9' },
  updateChannel: { isPrereleaseVersion: () => false },
  overlayDir: () => '/overlay',
  sponsorDir: () => '/sponsors',
  Number,
});
vm.runInContext(
  [
    `var OVERLAY_CATALOG = ${arraySource(MAIN, 'OVERLAY_CATALOG')};`,
    `var TRAINING_CATALOG = ${arraySource(MAIN, 'TRAINING_CATALOG')};`,
    fnSource(MAIN, 'betaOnThisChannel'),
    fnSource(MAIN, 'simOf'),
    fnSource(MAIN, 'overlayOnThisChannel'),
    fnSource(MAIN, 'buildServerConfig'),
  ].join('\n'),
  mainCtx,
  { filename: 'main.js (extract)' },
);
const offered = (sim) =>
  vm.runInContext(
    `[...OVERLAY_CATALOG, ...TRAINING_CATALOG].filter((o) => overlayOnThisChannel({ sim: ${JSON.stringify(sim)}, updateChannel: 'beta' }, o)).map((o) => o.id)`,
    mainCtx,
  );
const lmu = offered('lmu');
const ir = offered('iracing');
const r3e = offered('r3e');
check('RaceRoom offers Tyre Temps (live temps)', r3e.includes('tyres'));
check('LMU still offers Tyre Temps', lmu.includes('tyres'));
check('iRacing still does not', !ir.includes('tyres'));
for (const id of ['refpace', 'mfd', 'irpit', 'trainingrefpace']) {
  check(`RaceRoom does not offer ${id}`, !r3e.includes(id));
}
for (const id of ['standings', 'relative', 'delta', 'pacedelta', 'fuel', 'speedo', 'pedals', 'motion', 'damage', 'radar', 'trackmap', 'limits', 'racecontrol', 'weather']) {
  check(`RaceRoom offers ${id}`, r3e.includes(id));
}
check('LMU keeps the MFD and reference pace', lmu.includes('mfd') && lmu.includes('refpace'));
check('iRacing keeps its pit panel', ir.includes('irpit') && !lmu.includes('irpit') && !r3e.includes('irpit'));
check('every catalog `sims` entry names a known sim',
  vm.runInContext('[...OVERLAY_CATALOG, ...TRAINING_CATALOG]', mainCtx)
    .every((o) => !o.sims || o.sims.every(SIMS.isKnownSim)));
check('simOf keeps r3e', vm.runInContext("simOf({ sim: 'r3e' })", mainCtx) === 'r3e');
check('simOf: unknown is LMU', vm.runInContext("simOf({ sim: 'ams2' })", mainCtx) === 'lmu');
check('main reads its sims list from sims.js', /const SIMS = SIM_FACTS\.SIMS;/.test(MAIN));

// ── 2. buildServerConfig ────────────────────────────────────────────────────
console.log('\nbuildServerConfig');
const cfg = (s) => vm.runInContext(`buildServerConfig(${JSON.stringify({ httpPort: 8080, updateRateHz: 30, ...s })})`, mainCtx);
check('RaceRoom mode runs the r3e provider', cfg({ sim: 'r3e', provider: 'lmu' }).provider === 'r3e');
check('RaceRoom mode demos RaceRoom', cfg({ sim: 'r3e' }).demoSim === 'r3e');
check('RaceRoom mode ignores a stored rf2 transport', cfg({ sim: 'r3e', provider: 'rf2' }).provider === 'r3e');
check('a stored simulator still wins in RaceRoom mode', cfg({ sim: 'r3e', provider: 'simulator' }).provider === 'simulator');
check('iRacing mode unchanged on beta', cfg({ sim: 'iracing', provider: 'lmu', updateChannel: 'beta' }).provider === 'iracing' && cfg({ sim: 'iracing', updateChannel: 'beta' }).demoSim === 'iracing');
check('iRacing chosen on stable runs as LMU (iRacing is beta only)', cfg({ sim: 'iracing', provider: 'lmu' }).provider === 'lmu' && cfg({ sim: 'iracing' }).demoSim === 'lmu');
check('LMU mode unchanged (REST)', cfg({ sim: 'lmu', provider: 'lmu' }).provider === 'lmu' && cfg({ sim: 'lmu' }).demoSim === 'lmu');
check('LMU mode keeps rf2', cfg({ sim: 'lmu', provider: 'rf2' }).provider === 'rf2');
check('no sim at all is LMU', cfg({ provider: 'lmu' }).provider === 'lmu' && cfg({}).demoSim === 'lmu');

// ── 3. hub.css's per-sim rule ───────────────────────────────────────────────
console.log('\nhub.css per-sim rule');
const css = read('electron', 'control-panel', 'hub.css');
// The rule's selector list: from its first selector (outside the comment above
// it, which also says "html") to its declaration block.
const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
const ruleMatch = /((?:html[^{}]*\[data-sims\][^{}]*,\s*)*html[^{}]*\[data-sims\][^{}]*)\{\s*display:\s*none\s*!important;\s*\}/.exec(cssNoComments);
check('the rule is there', !!ruleMatch);
/**
 * Whether the rule hides an element tagged `data-sims=tags` under
 * `<html data-sim=sim>` (sim undefined = no attribute). Understands exactly the
 * selector shapes the rule is written in: `html[data-sim="x"]` and
 * `html:not([data-sim="x"])…` on the root, `[data-sims]:not([data-sims~="y"])`
 * on the element.
 */
function hides(sim, tags) {
  const selectors = ruleMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
  return selectors.some((sel) => {
    const [rootSel, elSel] = sel.split(/\s+/);
    const is = /^html\[data-sim="(\w+)"\]$/.exec(rootSel);
    let rootOk;
    if (is) rootOk = sim === is[1];
    else {
      const nots = [...rootSel.matchAll(/:not\(\[data-sim="(\w+)"\]\)/g)].map((m) => m[1]);
      if (!/^html(?::not\(\[data-sim="\w+"\]\))+$/.test(rootSel)) throw new Error(`unknown root selector ${rootSel}`);
      rootOk = !nots.includes(sim);
    }
    const el = /^\[data-sims\]:not\(\[data-sims~="(\w+)"\]\)$/.exec(elSel);
    if (!el) throw new Error(`unknown element selector ${elSel}`);
    return rootOk && tags !== undefined && !tags.split(/\s+/).includes(el[1]);
  });
}
if (ruleMatch) {
  for (const sim of SIMS.SIMS) {
    check(`${sim}: its own tag shows`, !hides(sim, sim));
    for (const other of SIMS.SIMS.filter((s) => s !== sim)) {
      check(`${sim}: a "${other}" tag is hidden`, hides(sim, other));
    }
    check(`${sim}: untagged shows`, !hides(sim, undefined));
  }
  check('r3e: an "lmu iracing" tag is hidden', hides('r3e', 'lmu iracing'));
  check('r3e: "lmu iracing r3e" (the Engineer tab) shows', !hides('r3e', 'lmu iracing r3e'));
  check('r3e: "iracing r3e" (rating rows) shows', !hides('r3e', 'iracing r3e'));
  check('lmu: "iracing r3e" is hidden', hides('lmu', 'iracing r3e'));
  check('no data-sim reads as LMU', !hides(undefined, 'lmu') && hides(undefined, 'r3e') && hides(undefined, 'iracing'));
  check('an unknown data-sim reads as LMU', !hides('ams2', 'lmu') && hides('ams2', 'r3e'));
}

// ── 4. sim-boot.js ──────────────────────────────────────────────────────────
console.log('\nsim-boot.js');
function boot(search, withSims) {
  const html = { dataset: {} };
  const window = { location: { search } };
  if (withSims) window.APEX_SIMS = SIMS;
  const ctx = vm.createContext({ window, document: { documentElement: html }, URLSearchParams });
  vm.runInContext(read('electron', 'control-panel', 'sim-boot.js'), ctx);
  return html.dataset.sim;
}
for (const withSims of [true, false]) {
  const how = withSims ? 'with sims.js' : 'without sims.js';
  check(`?sim=r3e stamps r3e (${how})`, boot('?sim=r3e', withSims) === 'r3e');
  check(`?sim=iracing stamps iracing (${how})`, boot('?sim=iracing', withSims) === 'iracing');
  check(`no query is LMU (${how})`, boot('', withSims) === 'lmu');
  check(`an unknown sim is LMU (${how})`, boot('?sim=ams2', withSims) === 'lmu');
}
const INDEX = read('electron', 'control-panel', 'index.html');
check('index.html loads sims.js before sim-boot.js',
  INDEX.indexOf('<script src="sims.js">') > -1 && INDEX.indexOf('<script src="sims.js">') < INDEX.indexOf('<script src="sim-boot.js">'));

// ── 5. The chooser, the chip, the menu ──────────────────────────────────────
console.log('\nChooser, chip and menu');
const CHOOSER = read('electron', 'control-panel', 'sim-select.html');
for (const sim of SIMS.SIMS) {
  // iRacing's card ships hidden (beta only, shown by sim-select.js).
  check(`chooser has a ${sim} card`, new RegExp(`<label class="card" data-sim="${sim}"${sim === 'iracing' ? ' hidden' : ''}>[\\s\\S]*?value="${sim}"`).test(CHOOSER));
  check(`sim chip has a ${sim} tag`, new RegExp(`class="sim-chip__tag" data-sims="${sim}"`).test(INDEX));
  check(`sim chip names ${sim}`, INDEX.includes(`<span class="sim-chip__name" data-sims="${sim}">${SIMS.LABEL[sim]}</span>`));
  check(`sim menu offers ${sim}`, INDEX.includes(`data-sim-pick="${sim}"`));
}
check('the RaceRoom card is named RaceRoom', /data-sim="r3e"[\s\S]*?<span class="card__name">RaceRoom<\/span>/.test(CHOOSER));
const chooserJs = read('electron', 'control-panel', 'sim-select.js');
check('the chooser preselects any sim it has a card shown for', /radios\.some\(\(r\) => r\.value === s\.sim && !r\.disabled\)/.test(chooserJs));

// ── 6. Which tabs RaceRoom gets ─────────────────────────────────────────────
console.log('\nTabs on RaceRoom');
const tagOf = (re) => {
  const m = re.exec(INDEX);
  return m ? m[1] : undefined;
};
const engTab = tagOf(/data-tab="engineer" data-sims="([^"]*)"/);
const engView = tagOf(/data-view="engineer" data-sims="([^"]*)"/);
const engSims = [...GATES.ENGINEER_SIMS].sort().join(' ');
check('Engineer tab tags = sim-gates ENGINEER_SIMS', engTab && engTab.split(' ').sort().join(' ') === engSims, engTab);
check('Engineer view tags = sim-gates ENGINEER_SIMS', engView && engView.split(' ').sort().join(' ') === engSims, engView);
// The race engineer runs on RaceRoom since 2026-12-08 (r3eEngineerCalls.ts);
// Practice and Training too (coaching, beta-gated like LMU).
check('Engineer shows on RaceRoom', !hides('r3e', engTab));
for (const tab of ['setups', 'fuel', 'schedule']) {
  check(`${tab} stays LMU-only`, tagOf(new RegExp(`data-tab="${tab}" data-sims="([^"]*)"`)) === 'lmu');
}
// Coaching (claude/r3e-coach): Practice and Training run on RaceRoom too — scripts/test-r3e-coach.js.
for (const tab of ['training', 'practice']) {
  check(`${tab} is LMU + RaceRoom`, tagOf(new RegExp(`data-tab="${tab}" data-sims="([^"]*)"`)) === 'lmu r3e');
}
check('main gates the engineer on ENGINEER_SIMS', /engineerSim\(simOf\(s\)\)/.test(MAIN));

// ── 7. The overlay's class vocabulary on RaceRoom ───────────────────────────
console.log('\nClass vocabulary (overlay/js/client.js)');
function makeElement(tag) {
  return {
    tagName: tag, dataset: {}, attrs: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c) { return c; }, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, querySelector: () => null,
  };
}
const ovCtx = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  document: {
    readyState: 'loading', documentElement: makeElement('html'), createElement: makeElement,
    querySelector: () => null, getElementById: () => null, addEventListener: () => {},
  },
  window: { addEventListener: () => {}, location: { search: '', protocol: 'http:' } },
};
ovCtx.window.document = ovCtx.document;
vm.createContext(ovCtx);
vm.runInContext(read('overlay', 'js', 'client.js'), ovCtx, { filename: 'client.js' });
const rt = ovCtx.window.ApexOverlay;
const PALETTE = ['#8b5cf6', '#22d3ee', '#ec4899', '#4f8bff', '#35d07f', '#ffb020'];
rt.setClassSource('lmu');
const lmuGt3 = rt.classColor('GT3');
rt.setClassSource('r3e');
check('"GTR 3" is GT3, in GT3\'s colour', rt.classAbbrev('GTR 3') === 'GT3' && rt.classColor('GTR 3') === lmuGt3);
check('"GTR 4" is GT4', rt.classAbbrev('GTR 4') === 'GT4');
check('"Super Touring" → ST', rt.classAbbrev('Super Touring') === 'ST', rt.classAbbrev('Super Touring'));
check('"DTM 2016" → DTM', rt.classAbbrev('DTM 2016') === 'DTM', rt.classAbbrev('DTM 2016'));
check('"WTCR 2019" → TCR', rt.classAbbrev('WTCR 2019') === 'TCR', rt.classAbbrev('WTCR 2019'));
check('"GTR 2" → GT2', rt.classAbbrev('GTR 2') === 'GT2', rt.classAbbrev('GTR 2'));
const names = ['Super Touring', 'DTM 2016', 'DTM 2013', 'GTR 2', 'Hillclimb Icons', 'Group 5', 'WTCR 2019', 'ADAC GT Masters 2018', 'Touring Classics'];
check('every RaceRoom tag is at most three characters', names.every((n) => rt.classAbbrev(n).length <= 3 && rt.classAbbrev(n).length > 0),
  names.map((n) => rt.classAbbrev(n)).join());
check('unpinned RaceRoom classes take a palette colour', names.every((n) => PALETTE.includes(rt.classColor(n))));
const first = rt.classColor('Super Touring');
rt.setClassSource('lmu');
rt.setClassSource('r3e');
check('the colour is stable by name (same after a cache drop)', rt.classColor('Super Touring') === first);
check('a header keeps RaceRoom\'s own name', rt.classLabel('GTR 3') === 'GTR 3' && rt.classLabel('Super Touring') === 'SUPER TOURING');
check('LMU words do not apply on RaceRoom ("P1" is not Hypercar)', rt.classLabel('P1') === 'P1' && rt.classAbbrev('P1') !== 'HY');
rt.setClassSource('lmu');
check('back on LMU, P1 is Hypercar again', rt.classAbbrev('P1') === 'HY');

// ── 8. Wheel, engineer bindings, track-limits wording ───────────────────────
console.log('\nWheel tab, engineer bindings, track limits');
const W = require('../electron/control-panel/wheel-logic.js');
check('MyFFB: LMU only (iRacing removed in 1.3.27)', W.ffbSim('lmu') && !W.ffbSim('iracing'));
check('MyFFB: not RaceRoom', !W.ffbSim('r3e'));
check('MyFFB: absent sim is LMU', W.ffbSim(undefined));
check('the Wheel tab names RaceRoom when it is not available', /RaceRoom's own force feedback/.test(W.ffbUnavailableText('r3e')));
const wheelPanel = read('electron', 'control-panel', 'wheel-panel.js');
check('the Wheel tab shows the notice instead of its body', /!L\.ffbSim\(panelSim\(\)\)/.test(wheelPanel));

const { createActions } = require('../electron/actions.js');
const acts = createActions({ engineerAsk: async () => ({}), engineerSpeak: async () => ({}) }).list();
const eng = acts.filter((a) => a.group === 'Engineer');
check('engineer actions exist', eng.length > 0);
check('every engineer binding is offered on RaceRoom', eng.every((a) => Array.isArray(a.sims) && a.sims.includes('r3e')));
check('the sector-times call: LMU and RaceRoom, not iRacing', (() => {
  const a = eng.find((x) => x.id === 'engineer.call.sectors');
  return !!a && a.sims.includes('lmu') && a.sims.includes('r3e') && !a.sims.includes('iracing');
})());
check('engineer bindings still on LMU', eng.every((a) => a.sims.includes('lmu')));
// The four pit-menu buttons (▲ ▼ + −) follow the sim: LMU's MFD or the iRacing
// Pit panel (server/irPitCursor). Everything else in the group is LMU's alone,
// and none of it is offered on RaceRoom.
const SHARED_CURSOR = ['pit.rowUp', 'pit.rowDown', 'pit.valueInc', 'pit.valueDec'];
check('Pit strategy stays LMU-only, bar the four pit-menu buttons (LMU + iRacing)', acts.filter((a) => a.group === 'Pit strategy').every((a) => a.sims.join() === (SHARED_CURSOR.includes(a.id) ? 'lmu,iracing' : 'lmu')));
check('no Pit strategy action is offered on RaceRoom', acts.filter((a) => a.group === 'Pit strategy').every((a) => !a.sims.includes('r3e')));

const limits = read('overlay', 'js', 'widgets', 'limits.js');
check('track limits: RaceRoom reads frame.r3e for its counts', /frame\.source === "r3e" && frame\.r3e/.test(limits));
check('track limits: RaceRoom panel titled Incidents or Cuts', /"Incidents" : isR3e \? "Cuts"/.test(limits));
const rc = read('overlay', 'js', 'widgets', 'racecontrol.js');
check('race control: the white flag on RaceRoom only when published', /frame\.source === "r3e" && s\.flag === "white"/.test(rc));

const panel = read('electron', 'control-panel', 'control-panel.js');
check('panel: rating rows tagged for iRacing and RaceRoom', /head\.dataset\.sims = 'iracing r3e'/.test(panel));
check('panel: RaceRoom labels Rating / R ± / Rep', /label: 'RATING'/.test(panel) && /label: 'R ±'/.test(panel) && /label: 'REP'/.test(panel));
check('panel: RANKED_ROWS defined before any card builder (no TDZ)', panel.indexOf('const RANKED_ROWS') < panel.indexOf('function irOnOffRow'));

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
