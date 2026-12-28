#!/usr/bin/env node
/**
 * scripts/test-edge-bar.js — the "Edit overlays" bar at the top edge.
 * -----------------------------------------------------------------------------
 * Two halves. The rules for when the bar shows (electron/edge-bar.js) are pure
 * and driven here with a fake clock and cursor: the parked-mouse cases matter
 * most, because a bar that stays down because the driver parked the mouse at
 * the top of the screen would sit over the sim for a whole race.
 *
 * The other half is the wiring — default, loader, IPC whitelist, push on
 * change, preload, page, panel — read as text, the bargain
 * scripts/test-docking.js takes, because electron/main.js cannot be required.
 * A miss in any of them is a switch that moves and does nothing.
 *
 * Run: node scripts/test-edge-bar.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createEdgeBar } = require('../electron/edge-bar');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const AREA = { x: 0, y: 0, width: 1920, height: 1080 };
const MID = 960;

/** Drive a fresh bar through [cursor, extra] steps 150 ms apart; returns the verdicts. */
function run(steps, opts) {
  const bar = createEdgeBar(opts);
  let now = 1000;
  const out = [];
  for (const s of steps) {
    out.push(
      bar.step({
        now,
        cursor: s.cursor,
        area: s.area || AREA,
        hover: !!s.hover,
        allowed: s.allowed !== false,
      }),
    );
    now += s.dt || 150;
  }
  return { out, bar };
}

const away = { cursor: { x: MID, y: 600 } };
const edge = { cursor: { x: MID, y: 0 } };

console.log('\nwhen it shows');
{
  const { out, bar } = run([away, edge]);
  check('arriving at the middle of the top edge shows it', out[1] === 'show' && bar.shown());
}
{
  const { out } = run([edge, edge, edge]);
  check(
    'a cursor already parked at the edge when the layer comes up does not',
    out.every((v) => v === null),
    JSON.stringify(out),
  );
}
{
  const { out } = run([away, { cursor: { x: 40, y: 0 } }, { cursor: { x: 1880, y: 0 } }]);
  check('the corners of the top edge do not (the sims keep menus there)', out.every((v) => v === null));
}
{
  const { out } = run([away, { cursor: { x: MID, y: 30 } }]);
  check('near the top is not at the top', out[1] === null);
}
{
  const second = { x: 1920, y: 0, width: 1920, height: 1080 };
  const { out } = run([away, { cursor: { x: MID, y: 0 }, area: second }]);
  check('a cursor on another screen does not count for this one', out[1] === null);
}
{
  const { out } = run([away, { ...edge, allowed: false }]);
  check('not while it is not allowed (edit mode, layer hidden, switch off)', out[1] === null);
}

console.log('\nwhen it goes');
{
  // show, then move well away: gone after the grace period, not before
  const { out } = run([away, edge, away, away, away, away, away, away, away]);
  const hideAt = out.indexOf('hide');
  check('moving away hides it', hideAt > 2, JSON.stringify(out));
  check('but not on the very next poll (a shaky hand keeps it)', out[2] === null);
}
{
  // drifting down a little towards the button keeps it
  const steps = [away, edge];
  for (let i = 0; i < 20; i++) steps.push({ cursor: { x: MID + (i % 3), y: 20 + (i % 5) } });
  const { out } = run(steps);
  check('drifting just below the edge, still moving, keeps it', !out.slice(2).includes('hide'), JSON.stringify(out));
}
{
  // parked at the edge after showing: idle timeout puts it away
  const steps = [away, edge];
  for (let i = 0; i < 40; i++) steps.push(edge); // 6 s without moving
  const { out } = run(steps);
  check('a cursor parked at the edge puts it away after a few seconds', out.includes('hide'));
  const afterHide = out.slice(out.indexOf('hide') + 1);
  check('and does not bring it straight back while it stays parked', afterHide.every((v) => v === null));
}
{
  // hovering the bar keeps it, however long, even without moving
  const steps = [away, edge];
  for (let i = 0; i < 60; i++) steps.push({ cursor: { x: MID, y: 10 }, hover: true });
  const { out } = run(steps);
  check('hovering the bar keeps it down indefinitely', !out.slice(2).includes('hide'));
}
{
  const { out, bar } = run([away, edge, { ...edge, allowed: false }]);
  check('becoming not allowed hides it at once', out[2] === 'hide' && !bar.shown());
}
{
  // Done clicked in the toolbar up there: edit mode ends with the cursor at the top
  const { out } = run([away, edge, { ...edge, allowed: false }, edge, edge, away, edge]);
  check('after edit mode, a cursor still at the edge does not reopen it', out[3] === null && out[4] === null);
  check('leaving the edge and coming back does', out[6] === 'show', JSON.stringify(out));
}
{
  const { out } = run([away, edge, away, away, away, away, away, away, away, edge]);
  check('it can show again after it has gone', out[out.length - 1] === 'show', JSON.stringify(out));
}

/* -------------------------------------------------------------------------- */
/*  Wiring                                                                    */
/* -------------------------------------------------------------------------- */

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const main = read('electron/main.js');
const preload = read('electron/ingame-preload.js');
const page = read('overlay/js/ingame.js');
const html = read('overlay/ingame.html');
const css = read('overlay/css/ingame.css');
const panelHtml = read('electron/control-panel/index.html');
const panelJs = read('electron/control-panel/control-panel.js');

console.log('\nwiring');
check('setting defaults to on', /ingameEdgeBar:\s*true/.test(main));
check(
  'loader keeps a stored boolean, else the default',
  /ingameEdgeBar:\s*\n?\s*typeof stored\.ingameEdgeBar === 'boolean'/.test(main),
);
check('updateSettings accepts it', /typeof partial\.ingameEdgeBar === 'boolean'/.test(main));
check(
  'a change starts or stops the cursor watch',
  /next\.ingameEdgeBar !== current\.ingameEdgeBar\) syncEdgeBar\(next\)/.test(main),
);
check('the watch starts with the layer window', /syncEdgeBar\(settings\);/.test(main));
check(
  'and stops when the layer goes',
  /function destroyOverlayWindow\(\)[\s\S]{0,300}stopEdgeBar\(\)/.test(main),
);
{
  const fn = main.slice(main.indexOf('function applyIngameMouse()'), main.indexOf('function setIngameEdit('));
  check('mouse moves are forwarded only while the bar is down', /edgeBar\.shown\)[\s\S]{0,400}forward:\s*true/.test(fn));
  check('the window takes clicks while the pointer is over the bar', /active \|\| edgeBar\.hover/.test(fn));
  check('the bar never makes the layer focusable', /setFocusable\(active\)/.test(fn));
}
check(
  'edit and interact mode put the bar away',
  /function setIngameEdit\([\s\S]{0,600}hideEdgeBar\(\)/.test(main) &&
    /function setIngameInteract\([\s\S]{0,300}hideEdgeBar\(\)/.test(main),
);
{
  const tick = main.slice(main.indexOf('function edgeBarTick()'), main.indexOf('function stopEdgeBar()'));
  const allowedFn = main.slice(main.indexOf('function edgeBarAllowed()'), main.indexOf('function sendEdgeBar()'));
  check(
    'the tick never reads settings (a disk read, several times a second, on main)',
    tick.length > 0 && !/loadSettings/.test(tick) && !/loadSettings/.test(allowedFn),
  );
}
check('the tick reads the cursor only when the bar may show',/cursor: allowed \? screen\.getCursorScreenPoint\(\) : null/.test(main));
check(
  'the page messages are taken from the race layer only',
  /'ingame:edgebarHover'[\s\S]{0,120}layerOf\(evt\) !== 'race'/.test(main) &&
    /'ingame:edgebarEdit'[\s\S]{0,120}layerOf\(evt\) !== 'race'/.test(main),
);
check(
  'preload exposes the three bar calls',
  /onEdgeBar:/.test(preload) && /edgeBarHover:/.test(preload) && /edgeBarEdit:/.test(preload),
);
check('page has the bar and its button', /id="ig-edgebar"/.test(html) && /id="ig-edgebar-edit"/.test(html));
check('page listens for the bar (guarded for an older preload)', /if \(bridge\.onEdgeBar\) bridge\.onEdgeBar\(setEdgeBar\)/.test(page));
check('page reports hover both ways', /mouseenter[\s\S]{0,80}edgeBarHover\(true\)/.test(page) && /mouseleave[\s\S]{0,80}edgeBarHover\(false\)/.test(page));
check('bar is placed on the primary display like the toolbar', /edgeBarEl\.style\.top = span\.padY/.test(page));
check('bar is hidden in edit mode (the toolbar is up there)', /body\.ig-editing \.ig-edgebar/.test(css));
check('panel has the switch', /id="ingame-edgebar-toggle"/.test(panelHtml));
check('panel reads it as on unless off', /ingameEdgeBarToggle\.checked = settings\.ingameEdgeBar !== false/.test(panelJs));
check('panel writes it', /updateSettings\(\{\s*ingameEdgeBar:/.test(panelJs));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
