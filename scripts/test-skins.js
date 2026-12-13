/**
 * test-skins.js — partner skins: the format, the clamping, the CSS mapping.
 *
 * Checks:
 *   1. normalizeSkin validates and clamps every field, and anything it cannot
 *      read — wrong type, a newer version, a throwing getter — is null, which
 *      is the Apex look. It never throws.
 *   2. Only safe values reach CSS: hex colours, a whitelisted font, a clamped
 *      radius, an image data URL or the app's own /skin/logo route. Injection
 *      attempts fall back rather than land in the stylesheet.
 *   3. The CSS-variable mapping: the skin re-declares every surface token the
 *      theme's per-widget-alpha mirror re-declares (theme.css [data-alpha="own"]),
 *      keeps --panel-alpha in every surface, and leaves the SEMANTIC brand tokens
 *      (--ac-cyan & co: cold tyres, virtual energy, the blue flag) alone.
 *   4. appearance.js applies a skin from the app (bridge) and from the poll: one
 *      <style id="apex-skin"> + switches on <html>; null removes both; a bad skin
 *      is Apex; ?skin=apex pins a source; skinpreview takes posted skins only
 *      from its parent frame.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const Skin = require('../overlay/js/skin.js');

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

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/* ------------------------------ 1. validation ----------------------------- */

console.log('normalizeSkin — validation and clamping');

for (const [label, v] of [
  ['null', null], ['undefined', undefined], ['a string', 'skin'], ['a number', 7],
  ['an array', [1, 2]], ['a newer version', { v: 2, colors: { accent: '#ff0000' } }],
  ['version as a string', { v: '1' }],
]) {
  check(`${label} → null (Apex)`, Skin.normalizeSkin(v) === null);
}

const hostile = {};
Object.defineProperty(hostile, 'colors', { get() { throw new Error('boom'); }, enumerable: true });
let threw = false;
let out;
try {
  out = Skin.normalizeSkin(hostile);
} catch {
  threw = true;
}
check('a throwing getter does not throw — it is Apex', !threw && out === null);

const empty = Skin.normalizeSkin({});
check('an empty object is a full skin with the Apex colours', empty && empty.colors.accent === Skin.APEX.accent && Object.keys(empty.colors).length === Skin.COLOR_KEYS.length);
check('missing version means version 1', Skin.normalizeSkin({ name: 'x' }).v === 1);

const c = Skin.normalizeSkin({
  colors: { accent: '#FFD400', text: ' #fff ', panelBg: 'red', rowBg: '#12345', textDim: 'rgb(1,2,3)', headerBg: 123 },
}).colors;
check('hex is lower-cased', c.accent === '#ffd400');
check('#rgb is expanded and trimmed', c.text === '#ffffff');
check('a colour name falls back to Apex', c.panelBg === Skin.APEX.panelBg);
check('a 5-digit hex falls back to Apex', c.rowBg === Skin.APEX.rowBg);
check('rgb() falls back to Apex (hex only)', c.textDim === Skin.APEX.textDim);
check('a number falls back to Apex', c.headerBg === Skin.APEX.headerBg);

const r = (v) => Skin.normalizeSkin({ radius: v }).radius;
check('radius below range clamps to 0', r(-5) === 0);
check('radius above range clamps to 24', r(99) === 24);
check('radius is rounded', r(7.6) === 8);
check('a numeric-string radius is read', r('12') === 12);
check('a nonsense radius is the default 16', r('abc') === 16 && r(NaN) === 16 && r(Infinity) === 16);

check('unknown font → Bahnschrift', Skin.normalizeSkin({ font: 'Comic Sans' }).font === 'bahnschrift');
check('a prototype key is not a font', Skin.normalizeSkin({ font: 'constructor' }).font === 'bahnschrift');
check('a listed font is kept', Skin.normalizeSkin({ font: 'impact' }).font === 'impact');
check('unknown header style → label', Skin.normalizeSkin({ headers: { style: 'banner' } }).headers.style === 'label');
check('unknown player row → bar', Skin.normalizeSkin({ playerRow: 'blob' }).playerRow === 'bar');
check('non-boolean flags → defaults', (() => {
  const s = Skin.normalizeSkin({ names: { italic: 'yes', upper: 1 }, headers: { italic: null, upper: 'no' } });
  return s.names.italic === false && s.names.upper === false && s.headers.italic === false && s.headers.upper === true;
})());

const n = Skin.normalizeSkin({ name: '  Yellow\n\tCrew \u0007 ' + 'x'.repeat(80) }).name;
check('name: control chars out, whitespace collapsed, capped', n.startsWith('Yellow Crew') && n.length === Skin.MAX_NAME && !/[\u0000-\u001f]/.test(n), JSON.stringify(n));
check('no name → the code, or "Partner skin"', Skin.normalizeSkin({}, { id: 'CRAIG' }).name === 'CRAIG' && Skin.normalizeSkin({}).name === 'Partner skin');
check('id must be code-shaped', Skin.normalizeSkin({ id: 'craig; drop' }).id === '' && Skin.normalizeSkin({}, { id: 'CRAIG' }).id === 'CRAIG');

/* ------------------------------ logo ------------------------------------- */

const logo = (l) => Skin.normalizeSkin({ logo: l }).logo;
check('a PNG data URL is kept', logo({ data: PNG }) && logo({ data: PNG }).data === PNG);
check('placement defaults to header-right', logo({ data: PNG }).placement === 'header-right');
check('placement "tables" kept', logo({ data: PNG, placement: 'tables' }).placement === 'tables');
check('placement "none" → no logo', logo({ data: PNG, placement: 'none' }) === null);
check('an SVG data URL is refused (script-capable)', logo({ data: 'data:image/svg+xml;base64,PHN2Zz4=' }) === null);
check('a javascript: URL is refused', logo({ data: 'javascript:alert(1)' }) === null);
check('a remote URL is refused', logo({ url: 'https://evil.example/x.png' }) === null);
check('a data URL with a quote is refused', logo({ data: 'data:image/png;base64,AAAA");}*{x:url("' }) === null);
check('an oversized logo is refused', logo({ data: 'data:image/png;base64,' + 'A'.repeat(Skin.MAX_LOGO_CHARS) }) === null);
check('our own route is accepted', logo({ url: '/skin/logo?v=abc123' }).url === '/skin/logo?v=abc123');
check('our route with junk is refused', logo({ url: '/skin/logo?v=a")' }) === null && logo({ url: '/skin/logo/../x' }) === null);

/* ------------------------------ 2. CSS safety ----------------------------- */

console.log('\nskinCss — only safe values reach the stylesheet');

check('Apex (null) is no stylesheet at all', Skin.skinCss(null) === '' && Skin.skinCss({ v: 9 }) === '');
check('Apex has no <html> switches', Object.keys(Skin.rootAttrs(null)).length === 0);

const evil = Skin.skinCss({
  name: '</style><script>alert(1)</script>',
  colors: { accent: 'red;}body{display:none}', text: '#fff;background:url(http://x)' },
  font: '"; } @import url(http://x); {',
  radius: '4px; } * { display: none',
  logo: { url: 'http://x/a.png' },
});
check('no @import', !/@import/i.test(evil));
check('no remote url()', !/url\(\s*["']?https?:/i.test(evil));
check('no closing style tag / script', !/<\/?(style|script)/i.test(evil));
check('the bad accent fell back to Apex', evil.includes(Skin.APEX.accent));
check('the name never reaches CSS', !evil.includes('alert'));

const boldCss = Skin.skinCss(Skin.SAMPLES.bold);
check('a skin is one non-empty stylesheet', boldCss.length > 500);
check('every rule is scoped to html[data-skin…]', boldCss.split('\n').every((line) => /^html\[data-skin/.test(line)), boldCss.split('\n').find((l) => !/^html\[data-skin/.test(l)));
check('braces balance', (boldCss.match(/\{/g) || []).length === (boldCss.match(/\}/g) || []).length);

/* ---------------------------- 3. the token mapping ------------------------ */

console.log('\nThe CSS-variable mapping');

const map = Skin.tokenMap(Skin.SAMPLES.bold);
check('tokenMap(null) is null', Skin.tokenMap(null) === null);
check('text tokens map', map['--text-primary'] === '#ffffff' && map['--text-secondary'] === '#c7c7c7' && /^#[0-9a-f]{6}$/.test(map['--text-muted']));
check('the font maps to display + UI faces', map['--font-display'] === Skin.FONTS.bahnschrift.stack && map['--font-ui'] === Skin.FONTS.bahnschrift.stack);
check('the numbers keep their face (--font-mono untouched)', !('--font-mono' in map));
check('radius maps to --card-radius', map['--card-radius'] === '4px');
check('--radius / --radius-sm never exceed their Apex sizes', Skin.tokenMap({ radius: 24 })['--radius'] === '10px' && Skin.tokenMap({ radius: 24 })['--radius-sm'] === '6px');

for (const t of ['--ac-cyan', '--ac-blue', '--ac-purple', '--ac-magenta']) {
  check(`semantic ${t} is NOT re-pointed (cold tyre / VE / blue flag keep their colour)`, !(t in map) && !boldCss.includes(t + ':'));
}

// Every surface token the theme's own per-widget mirror re-declares must also
// be in the skin's mirror, or a widget with its own background alpha would
// show Apex surfaces inside a skinned overlay.
const theme = read('overlay/css/theme.css');
const mirror = /\[data-widget\]\[data-alpha="own"\]\s*\{([^}]*)\}/.exec(theme);
const themeTokens = mirror ? (mirror[1].match(/--[a-z0-9-]+(?=\s*:)/g) || []) : [];
check('theme.css mirror found', themeTokens.length >= 10, themeTokens.length);
const skinMirror = /html\[data-skin\] \[data-widget\]\[data-alpha="own"\] \{([^}]*)\}/.exec(boldCss);
const skinTokens = skinMirror ? (skinMirror[1].match(/--[a-z0-9-]+(?=\s*:)/g) || []) : [];
const missing = themeTokens.filter((t) => !skinTokens.includes(t));
check('the skin mirror re-declares every theme mirror token', missing.length === 0, missing.join(', '));
for (const t of themeTokens) {
  if (t === '--control-alpha') continue;
  check(`${t} is on <html> too`, t in map);
}
const surf = ['--card-top', '--card-bot', '--card-hair', '--bg-panel', '--bg-panel-2', '--bg-panel-3', '--bg-header', '--border-soft', '--border-strong'];
check('every surface still fades with --panel-alpha', surf.every((t) => /var\(--panel-alpha\)/.test(map[t])), surf.find((t) => !/var\(--panel-alpha\)/.test(map[t])));
check('the panel colour lands in --bg-panel', map['--bg-panel'] === 'rgba(10, 10, 10, var(--panel-alpha))', map['--bg-panel']);

check('header style "bar" fills the header', boldCss.includes('html[data-skin-header="bar"] .panel__header {background: rgba(255, 212, 0,'));
check('italic + capital names in both tables', /\.relative__driver[^{]*\.standings__row \.standings__driver[^{]*\{font-style: italic; text-transform: uppercase/.test(boldCss));
check('the player row takes its own colours', boldCss.includes('.relative__row--player > td, html[data-skin] .standings__row--player > td {background: rgba(255, 212, 0,') && boldCss.includes('color: #0a0a0a;}'));
check('no names rule when neither flag is set', !Skin.skinCss(Skin.SAMPLES.clean).includes('.relative__driver,'));

const cleanCss = Skin.skinCss(Skin.SAMPLES.clean);
check('a light skin is detected', Skin.isLight(Skin.normalizeSkin(Skin.SAMPLES.clean)) && !Skin.isLight(Skin.normalizeSkin(Skin.SAMPLES.bold)));
check('a light skin keeps its own text when translucent', cleanCss.includes('html[data-skin][data-panel-bg="translucent"] .panel'));
check('a dark skin lets theme.css lift text when translucent', !boldCss.includes('html[data-skin][data-panel-bg="translucent"] .panel,'));
check('pill player row uses the separate border model', cleanCss.includes('border-collapse: separate') && cleanCss.includes('border-radius: 999px 0 0 999px'));
check('bar player row does not', !boldCss.includes('border-collapse: separate'));
check('zebra only when the stripe differs from the panel', boldCss.includes(':nth-child(even)') && !cleanCss.includes(':nth-child(even)'));
check('the zebra never paints a row that means something', /nth-child\(even\):not\(\.relative__row--player\):not\(\.relative__row--yield\):not\(\.relative__row--traffic\)/.test(boldCss));

const withLogo = Skin.skinCss({ ...Skin.SAMPLES.bold, logo: { data: PNG } });
check('a logo draws as a header pseudo-element', withLogo.includes('.panel__header::after') && withLogo.includes(PNG));
check('no logo, no pseudo-element', !boldCss.includes('::after'));
const tables = Skin.skinCss({ ...Skin.SAMPLES.bold, logo: { data: PNG, placement: 'tables' } });
check('placement "tables" is the relative + standings only', tables.includes('#widget-relative .panel__header::after') && tables.includes('#widget-standings .panel__header::after') && !/html\[data-skin-logo\] \.panel__header::after/.test(tables));
check('the route form draws too', Skin.skinCss({ ...Skin.SAMPLES.bold, logo: { url: '/skin/logo?v=1a' } }).includes('url("/skin/logo?v=1a")'));
check('rootAttrs carry the switches', (() => {
  const a = Skin.rootAttrs({ ...Skin.SAMPLES.clean, logo: { data: PNG } }, {});
  return a['data-skin'] === 'partner' && a['data-skin-header'] === 'label' && a['data-skin-player'] === 'pill' && a['data-skin-tone'] === 'light' && a['data-skin-logo'] === 'header-right';
})());

check('canvasRgb gives [r,g,b] or null', JSON.stringify(Skin.canvasRgb(Skin.SAMPLES.bold, 'accent')) === '[255,212,0]' && Skin.canvasRgb(null, 'accent') === null && Skin.canvasRgb(Skin.SAMPLES.bold, 'nope') === null);

check('contrast warnings: the samples are readable', Skin.warnings(Skin.SAMPLES.bold).length === 0 && Skin.warnings(Skin.SAMPLES.clean).length === 0, JSON.stringify([Skin.warnings(Skin.SAMPLES.bold), Skin.warnings(Skin.SAMPLES.clean)]));
check('contrast warnings: grey on grey is flagged', Skin.warnings({ colors: { text: '#777777', panelBg: '#666666' } }).length >= 1);
check('contrast warnings are plain words (no "contrast", no ratios)', Skin.warnings({ colors: { text: '#777777', panelBg: '#666666', playerRowBg: '#888888', playerRowText: '#999999' } }).every((w) => !/contrast|ratio|\d:\d/i.test(w)));

/* -- the partner designer: five friendly colours, the rest derived -- */
check('five friendly colours, all real colour keys', Skin.FRIENDLY_COLORS.length === 5 && Skin.FRIENDLY_COLORS.every((f) => Skin.COLOR_KEYS.includes(f.key) && f.label));
check('bestTextOn: dark text on yellow, white on purple', Skin.bestTextOn('#ffd400') === '#0a0a0a' && Skin.bestTextOn('#7c4dff') === '#ffffff');
check('bestTextOn: keeps the preferred colour when it reads', Skin.bestTextOn('#000000', '#ffd400') === '#ffd400');
check('mixHex: halfway between black and white', Skin.mixHex('#000000', '#ffffff', 0.5) === '#808080');
for (const k of ['bold', 'clean']) {
  const p = Skin.SAMPLES[k];
  const d = Skin.deriveColors(p.colors, p.headers.style);
  const close = Skin.COLOR_KEYS.every((c) => Skin.contrast(d[c], p.colors[c]) < 1.35);
  check(`deriveColors gives back the ${k} sample (within a shade)`, close, JSON.stringify(d));
  check(`${k}: nothing in it reads as "set by hand"`, Skin.manualColors(p.colors, p.headers.style).length === 0);
}
{
  const bar = Skin.deriveColors({ accent: '#ff2d87', panelBg: '#0a0a0a', rowBg: '#161616', text: '#ffffff', playerRowBg: '#ffd400' }, 'bar');
  check('bar header: the accent with readable text on it', bar.headerBg === '#ff2d87' && Skin.contrast(bar.headerText, bar.headerBg) >= 4.5);
  check('your row: readable text chosen for it', Skin.contrast(bar.playerRowText, bar.playerRowBg) >= 4.5);
  const lab = Skin.deriveColors({ accent: '#ff2d87', panelBg: '#ffffff', rowBg: '#f0f0f0', text: '#222222', playerRowBg: '#ff2d87' }, 'label');
  check('label header: on the background, in the quiet text colour', lab.headerBg === '#ffffff' && lab.headerText === lab.textDim);
  check('derived colours are all hex', Skin.COLOR_KEYS.every((c) => /^#[0-9a-f]{6}$/.test(bar[c]) && /^#[0-9a-f]{6}$/.test(lab[c])));
  check('garbage friendly colours fall back to Apex', Skin.deriveColors({ accent: 'red', panelBg: 5 }).accent === Skin.APEX.accent);
  const kept = Skin.rederive({ ...Skin.SAMPLES.bold.colors, text: '#00ff00', headerText: '#123456' }, 'bar', ['headerText']);
  check('rederive keeps hand-set colours, re-derives the rest', kept.headerText === '#123456' && kept.textDim !== Skin.SAMPLES.bold.colors.textDim);
  check('manualColors spots a clearly hand-set colour', Skin.manualColors({ ...Skin.SAMPLES.bold.colors, headerText: '#ff0000' }, 'bar').includes('headerText'));
}
check('presets: apex, bold and clean', ['apex', 'bold', 'clean'].every((k) => Skin.normalizeSkin(Skin.PRESETS[k])) && Skin.normalizeSkin(Skin.PRESETS.apex).colors.accent === Skin.APEX.accent);

/* ------------------------------ 4. appearance.js ------------------------- */

console.log('\nappearance.js — applying a skin');

function boot(search, opts) {
  const o = opts || {};
  const attrs = {};
  const head = { children: [], appendChild(n) { this.children.push(n); n.parentNode = this; }, removeChild(n) { this.children = this.children.filter((x) => x !== n); n.parentNode = null; } };
  const events = [];
  const listeners = {};
  let push = null;
  let interval = null;
  const root = {
    style: { setProperty() {}, removeProperty() {} },
    setAttribute: (k, v) => { attrs[k] = String(v); },
    removeAttribute: (k) => { delete attrs[k]; },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
  };
  const window = {
    location: { search: search || '' },
    console,
    dispatchEvent: (ev) => events.push(ev),
    addEventListener: (t, cb) => { (listeners[t] = listeners[t] || []).push(cb); },
    setInterval: (f) => { interval = f; return 1; },
    clearInterval() {},
  };
  window.parent = window;
  if (o.bridge) window.apexIngame = { onAppearance: (cb) => { push = cb; } };
  const document = {
    readyState: 'complete',
    documentElement: root,
    head,
    querySelectorAll: () => [],
    getElementById: (id) => head.children.find((n) => n.id === id) || null,
    createElement: () => ({ id: '', textContent: '', parentNode: null }),
    addEventListener() {},
  };
  class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
  let polled = null;
  const fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(polled) });
  const ctx = { window, document, CustomEvent, URLSearchParams, console, setTimeout, clearTimeout, fetch };
  window.window = window;
  vm.runInNewContext(read('overlay/js/skin.js'), ctx, { filename: 'skin.js' });
  vm.runInNewContext(read('overlay/js/appearance.js'), ctx, { filename: 'appearance.js' });
  return {
    attrs, head, events, window, listeners,
    push: (a) => push && push(a),
    poll: async (cfg) => { polled = cfg; interval && interval(); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => setTimeout(r, 0)); },
    style: () => head.children.find((n) => n.id === 'apex-skin') || null,
  };
}

const b = boot('', { bridge: true });
check('ApexSkin is loaded on the page', !!b.window.ApexSkin);
const seen = [];
b.window.ApexAppearance.onSkin((s) => seen.push(s));
check('onSkin is told at once (Apex = null)', seen.length === 1 && seen[0] === null);
b.push({ panelOpacity: 100 });
check('no skin key → no style element, no switches', !b.style() && !('data-skin' in b.attrs));
check('…and no apex:skin event', !b.events.some((e) => e.type === 'apex:skin'));
b.push({ skin: Skin.SAMPLES.bold });
check('a skin writes one <style id="apex-skin">', b.head.children.filter((n) => n.id === 'apex-skin').length === 1 && b.style().textContent === Skin.skinCss(Skin.SAMPLES.bold));
check('…and its switches on <html>', b.attrs['data-skin'] === 'partner' && b.attrs['data-skin-header'] === 'bar');
check('…and tells subscribers + fires apex:skin', seen.length === 2 && seen[1] && seen[1].colors.accent === '#ffd400' && b.events.some((e) => e.type === 'apex:skin'));
check('skinRgb reads the live skin', JSON.stringify(b.window.ApexAppearance.skinRgb('accent')) === '[255,212,0]');
b.push({ skin: Skin.SAMPLES.bold });
check('the same skin again does nothing', seen.length === 2);
b.push({ skin: Skin.SAMPLES.clean });
check('switching skins rewrites the one element', b.head.children.filter((n) => n.id === 'apex-skin').length === 1 && b.attrs['data-skin-tone'] === 'light' && b.attrs['data-skin-header'] === 'label');
b.push({ skin: { v: 99, colors: { accent: '#ff0000' } } });
check('a skin this build cannot read → Apex (style + switches gone)', !b.style() && !('data-skin' in b.attrs) && !('data-skin-tone' in b.attrs) && b.window.ApexAppearance.skin() === null);
b.push({ skin: Skin.SAMPLES.bold });
b.push({ skin: null });
check('null → Apex', !b.style() && !('data-skin' in b.attrs));

const p = boot('');
await_poll();
async function await_poll() {
  await p.poll({ skin: { ...Skin.SAMPLES.bold, logo: { url: '/skin/logo?v=abc' } } });
  check('the OBS poll applies a skin too', !!p.style() && p.attrs['data-skin-logo'] === 'header-right' && p.style().textContent.includes('/skin/logo?v=abc'));
  await p.poll({ panelOpacity: 50 });
  check('a poll with no skin key returns the source to Apex', !p.style());

  const pinned = boot('?skin=apex', { bridge: true });
  pinned.push({ skin: Skin.SAMPLES.bold });
  check('?skin=apex pins a source to the Apex look', !pinned.style());

  const prev = boot('?skinpreview=1', { bridge: true });
  prev.push({ skin: Skin.SAMPLES.clean });
  check('skinpreview ignores the app’s skin', !prev.style());
  const msg = prev.listeners.message && prev.listeners.message[0];
  msg && msg({ source: {}, data: { type: 'apex:skin-preview', skin: Skin.SAMPLES.bold } });
  check('…ignores a skin posted by anyone but its parent', !prev.style());
  msg && msg({ source: prev.window, data: { type: 'apex:skin-preview', skin: Skin.SAMPLES.bold } });
  check('…and shows one posted by its parent', !!prev.style() && prev.attrs['data-skin-header'] === 'bar');

  /* -------------------------- the pages load skin.js --------------------- */
  console.log('\nOverlay pages');
  for (const page of ['index', 'ingame', 'training', 'vr', 'widget']) {
    const html = read(`overlay/${page}.html`);
    const s = html.indexOf('src="js/skin.js"');
    const a = html.indexOf('src="js/appearance.js"');
    check(`${page}.html loads skin.js before appearance.js`, s > 0 && a > s);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
