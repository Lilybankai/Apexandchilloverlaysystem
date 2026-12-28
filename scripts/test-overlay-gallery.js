/**
 * scripts/test-overlay-gallery.js — the Overlays gallery.
 * -----------------------------------------------------------------------------
 *   1. lmu-ui-art.js reads a zip the way UI.zip needs: the index from the end,
 *      one entry's bytes, stored and deflated, Windows separators, and the
 *      car shots looked up by prefix (their hash suffix changes every build).
 *   2. electron/overlay-gallery.js: the thumbnail key moves with a widget's
 *      look and only with its look, every widget has a backdrop, and the
 *      emptiness test reads the picture's alpha.
 *   3. The catalog: every gallery widget has a category the chips know and a
 *      one-line tagline.
 *   4. The panel half RENDERS: overlay-gallery.js run in a vm against a stub
 *      DOM, gallery then a widget page, with captures and backdrops arriving.
 *      A text test cannot see a render that throws part-way (see
 *      test-engineer-panel.js for the bug that taught that).
 *   5. The wiring around it: the CSP lets the live preview in, previews are
 *      not counted as overlay use, the moved settings are still in the page.
 *
 * Run: node scripts/test-overlay-gallery.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  if (ok) passed++;
  else failed++;
}

/* ------------------------------ a tiny zip ------------------------------- */

function crc32(buf) {
  let c;
  const table = [];
  for (let n = 0; n < 256; n++) {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** entries: [{ name, data: Buffer, deflate: boolean }] → a zip Buffer. */
function makeZip(entries) {
  const locals = [];
  const cens = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const body = e.deflate ? zlib.deflateRawSync(e.data) : e.data;
    const crc = crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    // A non-empty extra field in the LOCAL header only, as some writers do:
    // the reader must take the data offset from here, not the central copy.
    const extra = Buffer.from([0xfe, 0xca, 2, 0, 0, 0]);
    lh.writeUInt16LE(extra.length, 28);
    locals.push(lh, name, extra, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    cens.push(ch, name);
    offset += 30 + name.length + extra.length + body.length;
  }
  const cd = Buffer.concat(cens);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

async function testZip() {
  console.log('lmu-ui-art — reading UI.zip');
  const art = require('../electron/lmu-ui-art');
  const big = Buffer.alloc(200000);
  for (let i = 0; i < big.length; i++) big[i] = (i * 7) % 251;
  const zip = makeZip([
    { name: 'start\\images\\tracks\\backgrounds\\lemanswec.webp', data: big, deflate: true },
    { name: 'start/assets/Menu_McLaren_720S_LMGT3_2Wide-Cd6-0v8f.webp', data: Buffer.from('gt3'), deflate: false },
    { name: 'start/assets/Menu_McLaren_720S_Wide-DbI_ldJk.webp', data: Buffer.from('wide'), deflate: false },
    { name: 'start/assets/Menu_McLaren_720S_Wide-DbI_ldJk.js', data: Buffer.from('js'), deflate: false },
    { name: 'start/assets/sub/Menu_Spa_x.webp', data: Buffer.from('nested'), deflate: false },
  ]);
  const file = path.join(os.tmpdir(), `apex-gallery-test-${process.pid}.zip`);
  fs.writeFileSync(file, zip);
  try {
    const dir = await art.readCentralDirectory(file);
    check('index read: five entries', dir.entries.size === 5, dir.entries.size);
    check('Windows separators become forward slashes', dir.entries.has('start/images/tracks/backgrounds/lemanswec.webp'));
    const track = art.findArtEntry(dir.entries, 'track:lemanswec');
    check('track found by its name', track === 'start/images/tracks/backgrounds/lemanswec.webp', track);
    const out = await art.readEntry(file, dir.entries.get(track));
    check('deflated entry inflates to the original bytes', out.equals(big));
    const car = art.findArtEntry(dir.entries, 'car:McLaren_720S');
    check('car by prefix, shortest webp wins (not the .js, not a sub-folder)', car === 'start/assets/Menu_McLaren_720S_Wide-DbI_ldJk.webp', car);
    check('stored entry reads back', (await art.readEntry(file, dir.entries.get(car))).toString() === 'wide');
    check('a missing picture is null, not a throw', art.findArtEntry(dir.entries, 'track:nowhere') === null);
    check('a malformed spec is null', art.findArtEntry(dir.entries, '../../etc') === null);
    check('zip signature is size + mtime', /^\d+-\d+$/.test(art.zipSignature(dir)));
    let threw = false;
    try {
      fs.writeFileSync(file, Buffer.from('not a zip at all'));
      await art.readCentralDirectory(file);
    } catch {
      threw = true;
    }
    check('not a zip: a clean error (the gallery falls back to the gradient)', threw);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/* --------------------------- the main-side half --------------------------- */

function catalog() {
  const main = read('electron', 'main.js');
  const s = main.indexOf('const OVERLAY_CATALOG = [');
  const e = main.indexOf('\n];', s) + 3;
  return new Function(main.slice(s, e).replace('const OVERLAY_CATALOG =', 'return'))();
}

/** TRAINING_CATALOG from main.js, the same way. */
function trainingCatalog() {
  const main = read('electron', 'main.js');
  const s = main.indexOf('const TRAINING_CATALOG = [');
  const e = main.indexOf('\n];', s) + 3;
  return new Function(main.slice(s, e).replace('const TRAINING_CATALOG =', 'return'))();
}

function testMainSide() {
  console.log('\noverlay-gallery.js — keys, backdrops, emptiness');
  const g = require('../electron/overlay-gallery');
  const base = { id: 'speedo', design: 'apex', opacity: undefined, globalOpacity: 100, textSize: undefined, globalTextSize: 100 };
  const s = { sim: 'lmu', speedUnit: 'kph', tempUnit: 'c' };
  const k0 = g.thumbKey(base, s, '1.0.0');
  check('same look, same key', g.thumbKey({ ...base }, { ...s }, '1.0.0') === k0);
  check('a new style re-shoots', g.thumbKey({ ...base, design: 'lmp2' }, s, '1.0.0') !== k0);
  check('a BG change re-shoots', g.thumbKey({ ...base, opacity: 40 }, s, '1.0.0') !== k0);
  check('a text size change re-shoots', g.thumbKey({ ...base, textSize: 150 }, s, '1.0.0') !== k0);
  check('a new app version re-shoots', g.thumbKey(base, s, '1.0.1') !== k0);
  check('mph re-shoots', g.thumbKey(base, { ...s, speedUnit: 'mph' }, '1.0.0') !== k0);
  check('the on/off switches do not', g.thumbKey({ ...base, enabled: false, ingame: false }, s, '1.0.0') === k0);
  check('the radar zoom only moves the radar', g.thumbKey(base, { ...s, radarIconScale: 90 }, '1.0.0') === k0 &&
    g.thumbKey({ ...base, id: 'radar' }, { ...s, radarIconScale: 90 }, '1.0.0') !== g.thumbKey({ ...base, id: 'radar' }, s, '1.0.0'));
  check('standings column settings re-shoot', g.thumbKey({ ...base, id: 'standings', view: { avg: 'on' } }, s, '1') !==
    g.thumbKey({ ...base, id: 'standings', view: { avg: 'off' } }, s, '1'));

  const cat = catalog();
  const specOk = /^(track|car):[A-Za-z0-9_]+$/;
  const noPic = cat.filter((o) => !g.backdropSpecs(o.id).length || !g.backdropSpecs(o.id).every((x) => specOk.test(x)));
  check('every catalog widget has a backdrop', noPic.length === 0, noPic.map((o) => o.id).join(','));
  check('an unknown widget still gets one', g.backdropSpecs('brandnew').length === 1);
  check('only the main grid is a gallery', g.galleryWidgets([{ id: 'a' }, { id: 'chat', group: 'streaming' }, { id: 't', group: 'training' }]).length === 1);

  const px = (n, a) => {
    const b = Buffer.alloc(n * 4);
    for (let i = 0; i < n; i++) b[i * 4 + 3] = a(i);
    return b;
  };
  check('a transparent capture is empty', g.inkedFraction(px(10000, () => 0)) === 0);
  check('an opaque capture is not', g.inkedFraction(px(10000, () => 255)) === 1);
  check('a 1% speck reads as under the 1.5% line', g.inkedFraction(px(10000, (i) => (i % 100 === 0 ? 255 : 0))) < 0.015);
}

function testCatalog() {
  console.log('\ncatalog — categories and taglines');
  const cat = catalog().filter((o) => !o.group);
  const panel = read('electron', 'control-panel', 'overlay-gallery.js');
  const chips = [...panel.matchAll(/\{ id: '([a-z]+)', label: '[^']+' \}/g)].map((m) => m[1]);
  check('chips: all + five groups', chips.join(',') === 'all,race,car,timing,pit,flags', chips.join(','));
  const bad = cat.filter((o) => !chips.includes(o.category) || o.category === 'all');
  check('every gallery widget sits under a chip', bad.length === 0, bad.map((o) => o.id).join(','));
  const noLine = cat.filter((o) => typeof o.tagline !== 'string' || o.tagline.length < 8 || o.tagline.length > 70);
  check('every gallery widget has a one-line tagline', noLine.length === 0, noLine.map((o) => o.id).join(','));
  for (const c of chips.filter((x) => x !== 'all')) {
    check(`the ${c} chip has widgets in LMU`, cat.some((o) => o.category === c && (!o.sims || o.sims.includes('lmu'))));
  }
}

/* ------------------------------ the panel half ---------------------------- */

/** A DOM element that accepts anything; tracks children, attributes and dataset. */
function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [],
    dataset: {},
    style: {},
    attrs: {},
    hidden: false,
    listeners: {},
    className: '',
    textContent: '',
    innerHTML: '',
    parentNode: null,
    appendChild(c) {
      if (c && c.parentNode && c.parentNode !== el) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      if (c) c.parentNode = el;
      el.children.push(c);
      return c;
    },
    setAttribute(k, v) { el.attrs[k] = String(v); },
    getAttribute(k) { return el.attrs[k]; },
    addEventListener(t, fn) { (el.listeners[t] = el.listeners[t] || []).push(fn); },
    fire(t) { for (const fn of el.listeners[t] || []) fn({ target: el }); },
    getBoundingClientRect() { return { width: 640, height: 480, left: 0, top: 0 }; },
    querySelectorAll(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (cls && String(c.className).split(/\s+/).includes(cls)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    focus() {},
  };
  Object.defineProperty(el, 'innerHTML', {
    get() { return ''; },
    set(v) { if (v === '') { for (const c of el.children) c.parentNode = null; el.children = []; } },
  });
  return el;
}

async function testPanel() {
  console.log('\npanel — overlay-gallery.js renders');
  const document = {
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ text: t }),
  };
  const errors = [];
  let thumbCb = null;
  let backdropCb = null;
  const api = {
    state: async () => ({
      thumbs: { speedo: { src: 'data:image/png;base64,AA', empty: false, w: 914, h: 437 }, radar: { src: 'data:image/png;base64,AA', empty: true, w: 200, h: 280 } },
      backdrops: { speedo: 'data:image/jpeg;base64,AA', radar: null },
      art: { source: 'lmu' },
    }),
    onThumb: (fn) => { thumbCb = fn; },
    onBackdrop: (fn) => { backdropCb = fn; },
  };
  const window = { APEX_WIDGET_ICONS: {} };
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, Promise,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    ResizeObserver: function () { return { observe() {}, unobserve() {} }; },
  });
  vm.runInContext(read('electron', 'control-panel', 'overlay-gallery.js'), ctx, { filename: 'overlay-gallery.js' });
  check('exposes ApexOverlayGallery.create', typeof window.ApexOverlayGallery?.create === 'function');

  const grid = makeEl('ul');
  const gallery = makeEl('div');
  const detail = makeEl('div');
  detail.hidden = true;
  const parked = makeEl('div');
  const extra = makeEl('div');
  extra.className = 'ov-extra';
  extra.dataset.ovFor = 'radar';
  extra.dataset.ovTitle = 'Radar zoom';
  parked.appendChild(extra);
  const chips = makeEl('div');
  const search = makeEl('input');
  const none = makeEl('p');
  const calls = [];
  const row = (name) => (o) => { calls.push(`${name}:${o.id}`); return makeEl('div'); };
  const cat = catalog().filter((o) => !o.group && (!o.sims || o.sims.includes('lmu')));
  const overlays = cat.map((o) => ({ ...o, enabled: true, ingame: o.ingameDefault !== false, url: `http://127.0.0.1:17080/widget.html?w=${o.id}`,
    textSizeApplies: o.id !== 'speedo', view: o.id === 'standings' ? {} : undefined, relativeView: o.id === 'relative' ? {} : undefined,
    design: o.designs ? o.designs[0].id : undefined }));
  let gal;
  try {
    gal = window.ApexOverlayGallery.create({
      grid, gallery, detail, parked, search, chips, none,
      rows: { opacityRow: row('bg'), textRow: row('text'), designRow: row('design'), standingsRow: row('standings'), relativeRow: row('relative') },
      icon: () => '<svg></svg>',
      setObs: async () => {}, setIngame: async () => {}, copyUrl: () => {}, openInBrowser: () => {},
      resetPosition: async () => true, refresh: async () => gal.render(overlays),
      ingameOn: () => false, turnOnIngame: () => {}, scrollTop: () => {}, api,
    });
    gal.status({ running: true, feed: 'demo' });
    gal.render(overlays);
  } catch (e) {
    errors.push(e);
  }
  check('gallery renders without throwing', errors.length === 0, errors.map(String).join(' | '));
  check('one card per LMU gallery widget', grid.children.length === overlays.length, `${grid.children.length}/${overlays.length}`);
  check('six chips', chips.children.length === 6, chips.children.length);
  check('no settings rows on the gallery', calls.length === 0, calls.join(','));

  await gal.shown();
  const tile = (id) => grid.children.find((li) => li.dataset.id === id);
  const stage = (id) => tile(id).children[0].children[0];
  check('a capture shows as ready', stage('speedo').dataset.state === 'ready');
  check('a track backdrop is painted', stage('speedo').dataset.art === 'lmu' && /url\("data:image\/jpeg/.test(stage('speedo').style.backgroundImage));
  check('an empty capture says when it appears', stage('radar').dataset.state === 'empty');
  check('no LMU art: the gradient, not a broken image', stage('radar').dataset.art === 'none');
  check('no capture yet: a placeholder', stage('fuel').dataset.state === 'waiting');
  thumbCb({ id: 'fuel', src: 'data:image/png;base64,BB', empty: false, w: 412, h: 426 });
  check('a pushed capture lands on its card', stage('fuel').dataset.state === 'ready');
  backdropCb({ id: 'fuel', src: 'data:image/jpeg;base64,CC' });
  check('a pushed backdrop lands on its card', stage('fuel').dataset.art === 'lmu');

  // Filters.
  chips.children.find((c) => c.dataset.cat === 'pit').fire('click');
  const visible = () => grid.children.filter((li) => !li.hidden).map((li) => li.dataset.id);
  check('Pit & energy chip: fuel and MFD', visible().join(',') === 'fuel,mfd', visible().join(','));
  chips.children.find((c) => c.dataset.cat === 'all').fire('click');
  search.value = 'tyre';
  search.fire('input');
  check('search finds by name and line', visible().includes('tyres') && !visible().includes('standings'), visible().join(','));
  search.value = 'zzzz';
  search.fire('input');
  check('nothing matches: the empty line shows', none.hidden === false);
  search.value = '';
  search.fire('input');

  // A widget page.
  for (const [id, want] of [
    ['standings', ['bg:standings', 'text:standings', 'standings:standings']],
    ['relative', ['bg:relative', 'text:relative', 'relative:relative']],
    ['speedo', ['design:speedo', 'bg:speedo']],
    ['radar', ['bg:radar', 'text:radar']],
    ['mfd', ['design:mfd', 'bg:mfd', 'text:mfd']],
  ]) {
    calls.length = 0;
    try {
      await gal.open(id);
      await new Promise((r) => setTimeout(r, 5));
    } catch (e) {
      errors.push(e);
    }
    check(`${id} page opens without throwing`, errors.length === 0, errors.map(String).join(' | '));
    check(`${id} page: gallery hidden, page shown`, gallery.hidden === true && detail.hidden === false);
    check(`${id} page built from the same row builders`, want.every((w) => calls.includes(w)) && calls.length === want.length, calls.join(','));
    const frame = detail.querySelector('.ovd__frame');
    check(`${id} page previews the real OBS page`, !!frame && frame.src === `http://127.0.0.1:17080/widget.html?w=${id}&preview=1&autohide=0&audio=off`, frame && frame.src);
    if (id === 'radar') {
      check('radar page borrows the radar zoom', extra.parentNode !== parked);
      check('radar page: empty capture says so over the live preview', detail.querySelector('.ovd__empty').hidden === false);
    }
    if (id === 'speedo') {
      check('speedo preview is the OBS source size (designs scale to it)', frame.style.width === '950px' && frame.style.height === '560px', frame.style.width + 'x' + frame.style.height);
    }
    gal.close();
    check(`${id} page closes back to the gallery`, gallery.hidden === false && detail.hidden === true && detail.children.length === 0);
  }
  check('borrowed settings go back to #ov-parked', extra.parentNode === parked);

  gal.status({ running: false, feed: 'stopped' });
  await gal.open('relative');
  check('stopped: no live page, a note instead', detail.querySelector('.ovd__frame').src === 'about:blank' && detail.querySelector('.ovd__off').hidden === false);
  gal.status({ running: true, feed: 'live' });
  check('started again: the preview loads', /widget\.html\?w=relative/.test(detail.querySelector('.ovd__frame').src));
  gal.render(overlays.filter((o) => o.id !== 'relative'));
  check('a sim switch that removes the open widget returns to the gallery', detail.hidden === true);
  gal.left();
  check('no throws anywhere', errors.length === 0, errors.map(String).join(' | '));
}

/* ------------------------- the Training tab's gallery ----------------------- */

async function testTrainingPanel() {
  console.log('\npanel — the Training tab is the same gallery');
  const document = { createElement: (t) => makeEl(t), createTextNode: (t) => ({ text: t }) };
  const window = { APEX_WIDGET_ICONS: {} };
  const ctx = vm.createContext({
    window, document, console, setTimeout, clearTimeout, Promise,
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    ResizeObserver: function () { return { observe() {}, unobserve() {} }; },
  });
  vm.runInContext(read('electron', 'control-panel', 'overlay-gallery.js'), ctx, { filename: 'overlay-gallery.js' });
  const grid = makeEl('ul');
  const gallery = makeEl('div');
  const detail = makeEl('div');
  detail.hidden = true;
  const parked = makeEl('div');
  const extra = makeEl('div');
  extra.className = 'ov-extra';
  extra.dataset.ovFor = 'ghosthud';
  extra.dataset.ovTitle = 'How it works';
  parked.appendChild(extra);
  const calls = [];
  const set = [];
  const row = (name) => (o) => { calls.push(`${name}:${o.id}`); return makeEl('div'); };
  const items = trainingCatalog()
    .map((o) => ({ ...o, enabled: true, ingame: o.ingameDefault !== false, url: `http://127.0.0.1:17080/widget.html?w=${o.id}`, textSizeApplies: false }));
  const errors = [];
  let gal;
  try {
    gal = window.ApexOverlayGallery.create({
      grid, gallery, detail, parked, search: null, chips: null, none: null,
      rows: { opacityRow: row('bg'), textRow: row('text'), designRow: row('design'), standingsRow: row('standings'), relativeRow: row('relative') },
      icon: () => '<svg></svg>',
      captures: false,
      labels: { back: 'All training overlays', screen: 'In practice', idle: 'Draws in practice, with Training mode on',
        obsNote: 'In OBS too, this widget has data only while Training mode is live in a practice session.' },
      setObs: async (id, on) => set.push(`obs:${id}:${on}`),
      setIngame: async (id, on) => set.push(`screen:${id}:${on}`),
      copyUrl: () => {}, openInBrowser: () => {}, resetPosition: async () => true,
      refresh: async () => gal.render(items), ingameOn: () => true, turnOnIngame: () => {}, scrollTop: () => {}, api: undefined,
    });
    gal.status({ running: true, feed: 'live' });
    gal.render(items);
    await gal.shown();
  } catch (e) {
    errors.push(e);
  }
  check('training gallery renders without search, chips or pictures', errors.length === 0, errors.map(String).join(' | '));
  check('one card per training widget', items.length > 3 && grid.children.length === items.length, `${grid.children.length}/${items.length}`);
  const stage = grid.children[0].children[0].children[0];
  check('no picture to wait for: the practice line, not "Taking a picture"',
    stage.dataset.state === 'empty' && stage.children[2].textContent === 'Draws in practice, with Training mode on');
  const pillText = (li) => li.children[0].children[1].children[2].children.map((p) => p.textContent);
  const ghost = grid.children.find((li) => li.dataset.id === 'ghosthud');
  check('pills say In practice / On stream', items.find((o) => o.id === 'ghosthud').ingame
    ? pillText(ghost).includes('In practice')
    : pillText(ghost).includes('On stream'), pillText(ghost).join(','));
  try {
    await gal.open('ghosthud');
    await new Promise((r) => setTimeout(r, 5));
  } catch (e) {
    errors.push(e);
  }
  check('a training widget page opens', errors.length === 0 && gallery.hidden && !detail.hidden, errors.map(String).join(' | '));
  const back = detail.children[0];
  check('its back button names the Training gallery', back.children.some((c) => c.text === 'All training overlays'));
  check('its page uses the same Look row', calls.includes('bg:ghosthud'), calls.join(','));
  check('it says when its OBS source has data', !!detail.querySelector('.ovd__obsnote'));
  check('Ghost HUD borrows its notes from the Training tab', extra.parentNode !== parked);
  const dest = detail.querySelectorAll('.ovd__dest')[0];
  const input = dest.children[1].children[0];
  input.checked = !input.checked;
  input.fire('change');
  check('its first switch is the practice (training layer) one', set[0] === `screen:ghosthud:${input.checked}`, set.join(','));
  gal.left();
  check('leaving the tab closes the page and returns its notes', detail.hidden && extra.parentNode === parked);
  check('no throws anywhere (training)', errors.length === 0, errors.map(String).join(' | '));
}

/* --------------------------------- wiring -------------------------------- */

function testWiring() {
  console.log('\nwiring');
  const html = read('electron', 'control-panel', 'index.html');
  const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
  check('CSP lets the live preview frame in (any local port)', csp && /frame-src http:\/\/127\.0\.0\.1:\*/.test(csp[1]));
  check('gallery script loads before control-panel.js', html.indexOf('src="overlay-gallery.js"') > 0 && html.indexOf('src="overlay-gallery.js"') < html.indexOf('src="control-panel.js"'));
  const parked = html.slice(html.indexOf('id="ov-parked"'), html.indexOf('</section>', html.indexOf('id="ov-parked"')));
  for (const id of ['radar-icons-range', 'mfd-fade-toggle', 'irpit-commands-toggle', 'sponsors-toggle', 'sponsor-range', 'sponsor-list', 'sponsor-add']) {
    check(`${id} moved onto its widget's page (#ov-parked), once`, parked.includes(`id="${id}"`) && html.split(`id="${id}"`).length === 2);
  }
  const cp = read('electron', 'control-panel', 'control-panel.js');
  check('renderOverlays hands the grid to the gallery', /overlayGallery\.render\(galleryItems\)/.test(cp));
  check('Streamers keeps its cards', /streamersWidgetList\.appendChild\(buildOverlayCard\(o\)\)/.test(cp));
  check('Training is a second gallery over the training widgets', /trainingGallery = window\.ApexOverlayGallery[\s\S]{0,200}grid: trainingWidgetList/.test(cp) && /trainingGallery\.render\(trainingItems\)/.test(cp));
  check('Training gallery: its switch is the training layer\'s', /trainingGallery = [\s\S]{0,2500}updateSettings\(\{ trainingOverlays: \{ \[id\]: on \} \}\)/.test(cp));
  check('Training tab arrival / leaving reach its gallery', /target === 'training'\) void trainingGallery\.shown\(\)/.test(cp) && /trainingGallery\.left\(\)/.test(cp));
  const trView = html.slice(html.indexOf('data-view="training"'), html.indexOf('data-view="fuel"'));
  check('Training view has the gallery, page and parked mounts', ['id="tr-gallery"', 'class="ovd" id="tr-detail"', 'id="tr-parked"', 'ovg__grid" id="training-widget-list"'].every((x) => trView.includes(x)));
  check('tab arrival fetches pictures, leaving drops the preview', /target === 'overlays'\) void overlayGallery\.shown\(\)/.test(cp) && /overlayGallery\.left\(\)/.test(cp));
  check('server status reaches the gallery', /overlayGallery\.status\(status\)/.test(cp));
  const pre = read('electron', 'preload.js');
  check('preload exposes gallery.state / onThumb / onBackdrop', /'gallery:state'/.test(pre) && /'gallery:thumb'/.test(pre) && /'gallery:backdrop'/.test(pre));
  const main = read('electron', 'main.js');
  check('main registers the picture service', /require\('\.\/overlay-gallery'\)\.register\(ipcMain/.test(main));
  check('a settings save re-shoots changed widgets', /overlayGallery\.settingsChanged\(\)/.test(main));
  const srv = read('src', 'server', 'index.ts');
  check('server: ?preview=1 is not counted as overlay use', /searchParams\.get\('preview'\) === '1'\) return null/.test(srv));
  const gal = read('electron', 'overlay-gallery.js');
  check('captures tag themselves preview=1', /widget\.html\?w=\$\{encodeURIComponent\(o\.id\)\}&preview=1/.test(gal));
  check('capture window is offscreen', /offscreen: true/.test(gal));
}

(async () => {
  try {
    await testZip();
    testMainSide();
    testCatalog();
    await testPanel();
    await testTrainingPanel();
    testWiring();
  } catch (e) {
    check('no unexpected throw', false, e && e.stack);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
