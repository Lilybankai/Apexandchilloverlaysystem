/**
 * test-text-size.js — the Text size setting past 120%.
 *
 * The slider shows a font size (9–24, 12 = standard) and stores a percentage
 * (75–200). Up to 120% only the text grows; above it appearance.js hands the
 * rest to --fs-zoom, which grows each whole widget, because the panels have
 * fixed widths and their text stops fitting (measured 2026-12-09).
 *
 * Checks:
 *   1. appearance.js splits the setting: --fs-scale caps at 1.2, --fs-zoom
 *      carries the rest, data-text-zoom and the apex:textzoom event fire only
 *      when the zoom moves, and 100% / 75% leave the zoom off.
 *   2. The panel slider is 9..24 and maps 12 ↔ 100, 24 ↔ 200, 9 ↔ 75, and the
 *      old stored percentages land on a sensible size.
 *   3. main, the server config and the server's live route all clamp 75..200.
 *   4. ingame.js draws a widget at its own scale times the zoom (not the speedo
 *      or training widgets), and single.css applies the zoom to the OBS page.
 *   5. Per-widget Text size: a widget's own size lands on its section (text
 *      half) and in ApexTextZoomFor (zoom half), the OBS mount takes its one
 *      widget's zoom, Auto (null) hands it back, and the app/server/panel carry
 *      the map end to end.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('  PASS  ' + name);
  } else {
    failed++;
    console.log('  FAIL  ' + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  }
}

/* ---------------------------- 1. appearance.js --------------------------- */

console.log('appearance.js — the text/zoom split');

function fakeEl(attrs0) {
  const attrs = Object.assign({}, attrs0);
  const props = {};
  return {
    attrs,
    props,
    style: {
      setProperty: (k, v) => { props[k] = String(v); },
      removeProperty: (k) => { delete props[k]; },
    },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    removeAttribute: (k) => { delete attrs[k]; },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
  };
}

function bootAppearance(opts) {
  opts = opts || {};
  const sections = opts.sections || [];
  const mount = opts.mount || null;
  const props = {};
  const attrs = {};
  const events = [];
  let push = null;
  const root = {
    style: { setProperty: (k, v) => { props[k] = v; } },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    removeAttribute: (k) => { delete attrs[k]; },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
  };
  const window = {
    location: { search: '' },
    console,
    apexIngame: { onAppearance: (cb) => { push = cb; } },
    dispatchEvent: (ev) => { events.push(ev); },
    addEventListener: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  const document = {
    documentElement: root,
    readyState: 'complete',
    querySelectorAll: (sel) => (sel === '[data-widget]' ? sections : []),
    querySelector: () => null,
    getElementById: (id) => (id === 'single-page' ? mount : null),
    addEventListener: () => {},
  };
  class CustomEvent {
    constructor(type, init) { this.type = type; this.detail = init && init.detail; }
  }
  const ctx = { window, document, CustomEvent, URLSearchParams, console, setTimeout, clearTimeout };
  window.window = window;
  vm.runInNewContext(read('overlay/js/appearance.js'), ctx, { filename: 'appearance.js' });
  return { props, attrs, events, window, push: (a) => push && push(a) };
}

const a = bootAppearance();
check('the bridge route is taken', typeof a.push === 'function');
check('zoom starts at 1', a.window.ApexTextZoom === 1);

a.push({ textScale: 110 });
check('110%: text only', a.props['--fs-scale'] === '1.1' && a.props['--fs-zoom'] === '1', JSON.stringify(a.props));
check('110%: no zoom switch, no event', !('data-text-zoom' in a.attrs) && a.events.length === 0);

a.push({ textScale: 120 });
check('120%: text at the cap, still no zoom', a.props['--fs-scale'] === '1.2' && a.props['--fs-zoom'] === '1');

a.push({ textScale: 150 });
check('150%: text capped at 1.2', a.props['--fs-scale'] === '1.2', a.props['--fs-scale']);
check('150%: zoom carries the rest (1.25)', a.props['--fs-zoom'] === '1.25', a.props['--fs-zoom']);
check('150%: switch on + global set', a.attrs['data-text-zoom'] === 'on' && a.window.ApexTextZoom === 1.25);
check('150%: one apex:textzoom event', a.events.length === 1 && a.events[0].type === 'apex:textzoom' && a.events[0].detail === 1.25);

a.push({ textScale: 150 });
check('same value again: no second event', a.events.length === 1);

a.push({ textScale: 200 });
const z200 = Number(a.props['--fs-zoom']);
check('200%: product is 2', Math.abs(1.2 * z200 - 2) < 0.002, z200);

a.push({ textScale: 500 });
check('500% clamps to 200%', a.props['--fs-zoom'] === String(z200));

a.push({ textScale: 100 });
check('back to 100%: zoom off, switch removed', a.props['--fs-zoom'] === '1' && !('data-text-zoom' in a.attrs) && a.window.ApexTextZoom === 1);
check('back to 100%: event says 1', a.events[a.events.length - 1].detail === 1);

a.push({ textScale: 75 });
check('75%: smaller text, no zoom', a.props['--fs-scale'] === '0.75' && a.props['--fs-zoom'] === '1');
a.push({ textScale: 50 });
check('50% clamps to 75%', a.props['--fs-scale'] === '0.75');

/* ------------------------------ 2. the slider ---------------------------- */

console.log('control panel — the font-size slider');

const html = read('electron/control-panel/index.html');
const slider = /<input[^>]*id="text-range"[^>]*>/.exec(html);
check('slider exists', !!slider);
check('slider is 9..24 step 1', slider && /min="9"/.test(slider[0]) && /max="24"/.test(slider[0]) && /step="1"/.test(slider[0]), slider && slider[0]);

const panel = read('electron/control-panel/control-panel.js');
function grab(name) {
  const m = new RegExp('function ' + name + '\\(([^)]*)\\) \\{([\\s\\S]*?)\\n  \\}').exec(panel);
  return m ? new Function(m[1], m[2]) : null;
}
const toPt = grab('textPtFromScale');
const toPct = grab('textScaleFromPt');
check('conversions found', !!toPt && !!toPct);
if (toPt && toPct) {
  check('12 ↔ 100', toPct(12) === 100 && toPt(100) === 12);
  check('24 ↔ 200', toPct(24) === 200 && toPt(200) === 12 * 2);
  check('9 ↔ 75', toPct(9) === 75 && toPt(75) === 9);
  check('14 stays text-only (≤120%)', toPct(14) <= 120, toPct(14));
  check('15 is the first zoomed size', toPct(15) > 120, toPct(15));
  check('old 80% shows as 10', toPt(80) === 10);
  check('old 105% shows as 13', toPt(105) === 13);
  check('old 120% shows as 14', toPt(120) === 14);
  let round = true;
  for (let pt = 9; pt <= 24; pt++) if (toPt(toPct(pt)) !== pt) round = false;
  check('every size round-trips', round);
  check('missing value falls back to 12', toPt(undefined) === 12);
}
check('render uses the conversion', /textRange\.value = textPtFromScale\(settings\.textScale\)/.test(panel));
check('commit uses the conversion', /commitTextScale\(textScaleFromPt\(/.test(panel));

/* ------------------------------- 3. clamps ------------------------------- */

console.log('clamps — 75..200 everywhere');

const main = read('electron/main.js');
check('main: stored clamp', /textScale: clamp\(stored\.textScale, 75, 200,/.test(main));
check('main: update clamp', /next\.textScale = clamp\(partial\.textScale, 75, 200,/.test(main));
check('server config clamp', /APEX_TEXT_SCALE', DEFAULT_CONFIG\.textScale\), 75, 200\)/.test(read('src/server/config.ts')));
check('server live route clamp', /Math\.min\(200, Math\.max\(75, Math\.round\(next\.textScale\)\)\)/.test(read('src/server/index.ts')));
check('no 80..120 clamp left on textScale', !/textScale[^\n]*80, 120/.test(main));

/* ------------------------- 4. who applies the zoom ----------------------- */

console.log('ingame.js + single.css — applying the zoom');

const ingame = read('overlay/js/ingame.js');
const mDrawn = /function takesTextZoom\(id\) \{([\s\S]*?)\n  \}/.exec(ingame);
check('takesTextZoom found', !!mDrawn);
if (mDrawn) {
  const takes = new Function('id', mDrawn[1]);
  check('relative takes the zoom', takes('relative') === true);
  check('standings takes the zoom', takes('standings') === true);
  check('speedo does not', takes('speedo') === false);
  check('ghosthud does not', takes('ghosthud') === false);
  check('training widgets do not', takes('trainingcoach') === false && takes('trainingrefpace') === false);
}
check('applyItem draws at drawnScale', /var drawn = drawnScale\(el, l\);\s+el\.style\.transform = drawn === 1 \? "" : "scale\(" \+ drawn \+ "\)";/.test(ingame));
check('no geometry left on raw l.scale || 1', !/var s2? = l\.scale \|\| 1;/.test(ingame));
check('corner drag takes the zoom back out', /\/ drag\.baseW \/ drag\.zoom;/.test(ingame));
check('listens for apex:textzoom', /addEventListener\("apex:textzoom"/.test(ingame));
check('zoomed widgets kept on screen, unsaved', /ensureOnScreen\(false\)/.test(ingame));

const single = read('overlay/css/single.css');
check('OBS page scales the mount', /\.single-page\[data-text-zoom\]:not\(\[data-w="speedo"\]\)[^{]*\{[^}]*transform: scale\(var\(--fs-zoom, 1\)\)/.test(single));
check('fill-the-source widgets divide the zoom out', /width: calc\(\(100vw - 12px\) \/ var\(--fs-zoom, 1\)\)/.test(single));
check('widget.html tags the mount', /mount\.setAttribute\("data-w", name\)/.test(read('overlay/widget.html')));
check('theme declares --fs-zoom', /--fs-zoom: 1;/.test(read('overlay/css/theme.css')));

/* -------------------------- 5. per-widget text size ---------------------- */

console.log('per-widget Text size');

const fuel = fakeEl({ 'data-widget': 'fuel' });
const rel = fakeEl({ 'data-widget': 'relative' });
const b = bootAppearance({ sections: [fuel, rel] });
b.push({ textScale: 100, widgetTextScale: { fuel: 200 } });
check('own size: section marked own', fuel.attrs['data-text'] === 'own');
check('own size: text half capped at 1.2 on the section', fuel.props['--fs-scale'] === '1.2', fuel.props['--fs-scale']);
check('own size: zoom half per widget', Math.abs(b.window.ApexTextZoomFor('fuel') * 1.2 - 2) < 0.002, b.window.ApexTextZoomFor('fuel'));
check('others follow the global', !('data-text' in rel.attrs) && b.window.ApexTextZoomFor('relative') === 1);
check('global zoom unchanged', b.window.ApexTextZoom === 1);
check('an event tells the layer', b.events.some((e) => e.type === 'apex:textzoom'));
const n = b.events.length;
b.push({ textScale: 100, widgetTextScale: { fuel: 200 } });
check('same map again: no new event', b.events.length === n);
b.push({ textScale: 150, widgetTextScale: { fuel: 90 } });
check('own size smaller than global: text 0.9, zoom 1', fuel.props['--fs-scale'] === '0.9' && b.window.ApexTextZoomFor('fuel') === 1);
check('global 150% still zooms the rest', b.window.ApexTextZoomFor('relative') === 1.25);
b.push({ textScale: 150, widgetTextScale: {} });
check('Auto: section handed back', !('data-text' in fuel.attrs) && !('--fs-scale' in fuel.props));
check('Auto: widget follows the global zoom', b.window.ApexTextZoomFor('fuel') === 1.25);

const mount = fakeEl({ 'data-w': 'fuel' });
const c = bootAppearance({ sections: [fuel], mount });
c.push({ textScale: 100, widgetTextScale: { fuel: 180 } });
check('OBS mount zooms its own widget', mount.attrs['data-text-zoom'] === 'on' && mount.props['--fs-zoom'] === '1.5', JSON.stringify(mount.props));
c.push({ textScale: 180, widgetTextScale: { fuel: 100 } });
check('OBS mount: own 12 beats a global 18', !('data-text-zoom' in mount.attrs) && !('--fs-zoom' in mount.props));
c.push({ textScale: 180, widgetTextScale: {} });
check('OBS mount: back on the global', mount.attrs['data-text-zoom'] === 'on' && mount.props['--fs-zoom'] === '1.5');

const theme = read('overlay/css/theme.css');
check('theme re-declares the type tokens for own text', /\[data-widget\]\[data-text="own"\] \{[^}]*--fs-body: calc\(12px \* var\(--fs-scale\)\)/.test(theme));
check('single.css zoom keyed on the mount', /\.single-page\[data-text-zoom\]:not\(\[data-w="speedo"\]\)/.test(single));
check('widget.html paints before first paint', /ApexAppearance\.paintText\(\)/.test(read('overlay/widget.html')));
check('ingame: drawnScale uses the per-widget zoom', /takesTextZoom\(id\) \? s \* zoomFor\(id\) : s/.test(ingame) && /window\.ApexTextZoomFor/.test(ingame));
check('main: stored + normalised', /widgetTextScale: normalizeWidgetTextScale\(stored\)/.test(main));
check('main: null removes the override', /partial\.widgetTextScale[\s\S]{0,400}delete merged\[id\]/.test(main));
check('main: pushed to the overlays', /widgetTextScale: s\.widgetTextScale \|\| \{\}/.test(main));
check('main: card told whether it applies', /textSizeApplies: textSizeApplies\(o\.id\)/.test(main));
const mApplies = /function textSizeApplies\(id\) \{([\s\S]*?)\n\}/.exec(main);
if (mApplies) {
  const applies = new Function('isTrainingWidget', 'return function (id) {' + mApplies[1] + '};')(() => false);
  check('no Text control on speedo / ghosthud / training', !applies('speedo') && !applies('ghosthud') && !applies('trainingcoach') && applies('fuel'));
} else check('textSizeApplies found', false);
const srv = read('src/server/index.ts');
check('server: carried + clamped 75..200', /appearance\.widgetTextScale = clean/.test(srv) && /widgetTextScale: \{ \.\.\.appearance\.widgetTextScale \}/.test(srv));
check('panel: card row commits per widget', /widgetTextScale: \{ \[id\]: v \}/.test(panel) && /textCommits\.get\(id\)\(value\)/.test(panel) && /if \(o\.textSizeApplies\) li\.appendChild\(textRow\(o\)\)/.test(panel));
check('panel: BG sync skips the text rows', /\.ovcard__bg:not\(\.ovcard__bg--text\)\[data-auto="true"\]/.test(panel));

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
