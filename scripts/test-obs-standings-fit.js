#!/usr/bin/env node
/**
 * test-obs-standings-fit.js — the standings tower stays inside its OBS source.
 * -----------------------------------------------------------------------------
 * Carl, 2026-12-18: on an OBS Browser Source, turning Text size up cut the
 * right-hand columns off the tower and ran a full field off the bottom mid-row.
 * js/single-fit.js now draws the tower smaller when it needs more width than
 * the source has, and ends its body on a whole driver row. Checked here by
 * wiring (the layout itself was checked in Electron at 580 x 800 and 800 x 1000
 * from 100% to 200%).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let pass = 0, fail = 0;
function check(name, ok) {
  if (ok) { pass++; console.log('  PASS  ' + name); } else { fail++; console.log('  FAIL  ' + name); }
}

const HTML = read('overlay', 'widget.html');
const JS = read('overlay', 'js', 'single-fit.js');
const CSS = read('overlay', 'css', 'single.css');
const INGAME = read('overlay', 'ingame.html');

check('widget.html loads single-fit.js after standings.js',
  /widgets\/standings\.js" defer><\/script>[\s\S]{0,200}js\/single-fit\.js" defer><\/script>/.test(HTML));
check('the in-game page does not load it', !/single-fit\.js/.test(INGAME));
check('only on the standings page', /getAttribute\("data-w"\) !== "standings"\) return;/.test(JS));
check('off inside the Overlays page preview (an iframe)', /window\.parent !== window\) return;/.test(JS));
check('width: scale = min(Text size zoom, source width / tower floor)', /Math\.min\(z, W \/ minW\)/.test(JS));
check('width floor: the larger of 474 and the open columns (data-min-w)', /Math\.max\(FLOOR_W, parseFloat\(panel\.getAttribute\("data-min-w"\)\)/.test(JS));
check('height: never past the 700px body cap', /Math\.min\(BODY_CAP, H \/ s - others\)/.test(JS));
check('height: ends on a driver row, not a class heading', /querySelectorAll\("tr\.standings__row"\)/.test(JS));
check('writes only on change (no observer feedback loop)', /getPropertyValue\("--fit-scale"\) !== want/.test(JS) && !/attributeFilter: \[[^\]]*"style"/.test(JS));
check('re-fits on resize, Text size, columns and the first table',
  /addEventListener\("resize", later\)/.test(JS) && /addEventListener\("apex:textzoom", later\)/.test(JS) &&
  /attributeFilter: \["data-min-w"\]/.test(JS) && /new ResizeObserver\(later\)/.test(JS));
check('CSS: data-fit scales the mount and outranks the Text size zoom',
  /\.single-page\[data-fit\] \{\s*transform-origin: 0 0;\s*transform: scale\(var\(--fit-scale, 1\)\) !important;/.test(CSS));
check('CSS: the tower still ends at the source edge under the fit',
  /\.single-page\[data-fit\] #widget-standings \{\s*width: calc\(\(100vw - 12px\) \/ var\(--fit-scale, 1\)\);/.test(CSS));
check('CSS: the fit rule comes after the zoom width rule (wins on order)',
  CSS.indexOf('.single-page[data-fit] #widget-standings') > CSS.indexOf('.single-page[data-text-zoom] #widget-standings'));
check('standings.js still writes data-min-w for it', /rootEl\.setAttribute\("data-min-w", String\(minPx\)\)/.test(read('overlay', 'js', 'widgets', 'standings.js')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
