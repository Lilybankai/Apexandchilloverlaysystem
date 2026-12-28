/**
 * scripts/test-partner-pimax.js — the Pimax partner card and stream graphics.
 * -----------------------------------------------------------------------------
 * The things that fail silently if they drift:
 *   - a graphic listed in partner-pimax.js with no PNG on disk (a blank tile),
 *   - overlay/partner.html not knowing an id the panel hands out (a blank OBS
 *     source), or knowing one the panel does not,
 *   - the Shop button's host missing from main.js's EXTERNAL_HOSTS (the click
 *     does nothing — main refuses it without a word),
 *   - the code, the disclosure, or the OBS size maths.
 *
 *   node scripts/test-partner-pimax.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const pmx = require('../electron/control-panel/partner-pimax.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

console.log('\nthe deal');
check('code is CHILL', pmx.PIMAX.code === 'CHILL');
check('2% off', pmx.PIMAX.codeOff === '2% off');
check('disclosure says commission', /commission/i.test(pmx.PIMAX.disclosure));
for (const key of ['shopUrl', 'storeUrl']) {
  const u = new URL(pmx.PIMAX[key]);
  check(`${key} is https with the referral`, u.protocol === 'https:' && u.searchParams.get('ref') === 'ijktvhxq', u.href);
}

console.log('\nmain.js allows the links');
{
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  const m = /const EXTERNAL_HOSTS = new Set\(\[([\s\S]*?)\]\);/.exec(main);
  const hosts = m ? Array.from(m[1].matchAll(/'([^']+)'/g), (x) => x[1]) : [];
  for (const key of ['shopUrl', 'storeUrl']) {
    const host = new URL(pmx.PIMAX[key]).hostname;
    check(`EXTERNAL_HOSTS has ${host}`, hosts.includes(host));
  }
  check('partner:openGraphics handled in main', main.includes("ipcMain.handle('partner:openGraphics'"));
  const preload = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
  check('preload exposes partner.openGraphics', preload.includes("ipcRenderer.invoke('partner:openGraphics')"));
}

console.log('\nthe files');
{
  const overlay = path.join(ROOT, 'overlay');
  check('logo on disk', fs.existsSync(path.join(overlay, pmx.ASSET_DIR, 'logo-white.png')));
  const ids = new Set();
  for (const g of pmx.GRAPHICS) {
    const file = path.join(overlay, pmx.STREAM_DIR, g.file);
    const ok = fs.existsSync(file);
    check(`${g.id}: ${g.file} on disk`, ok);
    if (ok) {
      // The PNG's own size, from its IHDR — the aspect the OBS size uses.
      const b = fs.readFileSync(file);
      const w = b.readUInt32BE(16);
      const h = b.readUInt32BE(20);
      check(`${g.id}: listed size matches the PNG`, w === g.w && h === g.h, `${w}x${h}`);
    }
    check(`${g.id}: id is url-safe`, /^[a-z0-9-]+$/.test(g.id));
    check(`${g.id}: widths make sense`, g.min > 0 && g.max >= g.min);
    ids.add(g.id);
  }
  check('ids unique', ids.size === pmx.GRAPHICS.length);
  check('eight graphics', pmx.GRAPHICS.length === 8);

  // Every file in the folder is listed (nothing shipped that no tile shows).
  const onDisk = fs.readdirSync(path.join(overlay, pmx.STREAM_DIR)).filter((f) => f.endsWith('.png'));
  check('no unlisted PNGs in the folder', onDisk.every((f) => pmx.GRAPHICS.some((g) => g.file === f)), onDisk.join(','));

  // overlay/partner.html's own id → file map agrees with the panel's.
  const page = fs.readFileSync(path.join(overlay, 'partner.html'), 'utf8');
  const fm = /var FILES = \{([\s\S]*?)\};/.exec(page);
  const map = {};
  if (fm) for (const x of fm[1].matchAll(/'([^']+)':\s*'([^']+)'/g)) map[x[1]] = x[2];
  check('partner.html knows every graphic', pmx.GRAPHICS.every((g) => map[g.id] === g.file));
  check('partner.html knows nothing else', Object.keys(map).length === pmx.GRAPHICS.length, Object.keys(map).length);
  check('partner.html loads from the same folder', page.includes(`'${pmx.STREAM_DIR}'`));
}

console.log('\nhelpers');
{
  const g = pmx.GRAPHICS.find((x) => x.id === 'trackside');
  check('obsUrl', pmx.obsUrl(8082, 'trackside') === 'http://127.0.0.1:8082/partner.html?g=trackside');
  check('obsUrl falls back to 8082', pmx.obsUrl(undefined, 'sprint').startsWith('http://127.0.0.1:8082/'));
  const s = pmx.obsSize(g);
  check('obsSize keeps the aspect at the max width', s.width === 380 && s.height === Math.round((380 * 396) / 1116), `${s.width}x${s.height}`);
  check('widthLine', pmx.widthLine(g) === '310–380 px wide at 1080p');
  check('panelSrc reaches overlay/', pmx.panelSrc(g) === '../../overlay/img/partners/pimax/stream/trackside.png');
}

console.log('\nthe panel slots');
{
  const html = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'index.html'), 'utf8');
  check('VR tab slot', html.includes('id="vr-partner"'));
  check('Streamers ▸ Sponsors pane', html.includes('data-streamerspane="sponsors" id="streamers-partner"'));
  check('Sponsors seg button', /<button type="button" data-streamerspane="sponsors">/.test(html));
  check('script included', html.includes('<script src="partner-pimax.js"></script>'));
  check('stylesheet included', html.includes('href="partner-pimax.css"'));
  const icons = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'icons.js'), 'utf8');
  check('image icon exists', /\n\s+image:\r?\n/.test(icons));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
