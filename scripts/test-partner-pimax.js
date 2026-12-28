/**
 * scripts/test-partner-pimax.js — the Pimax partner card in the VR tab.
 * -----------------------------------------------------------------------------
 * The things that fail silently if they drift:
 *   - the Shop button's host missing from main.js's EXTERNAL_HOSTS (the click
 *     does nothing — main refuses it without a word),
 *   - the logo missing from disk (an empty brand column),
 *   - the card's slot, script or stylesheet dropping out of index.html,
 *   - the code or the disclosure changing by accident.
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
  // Comments stripped first: an apostrophe in one would pair with a quote.
  const body = m ? m[1].replace(/\/\/.*$/gm, '') : '';
  const hosts = m ? Array.from(body.matchAll(/'([^']+)'/g), (x) => x[1]) : [];
  for (const key of ['shopUrl', 'storeUrl']) {
    const host = new URL(pmx.PIMAX[key]).hostname;
    check(`EXTERNAL_HOSTS has ${host}`, hosts.includes(host));
  }
}

console.log('\nthe logo');
{
  const rel = pmx.LOGO.replace(/^\.\.\/\.\.\//, '');
  check('LOGO points into overlay/', rel.startsWith('overlay/'), pmx.LOGO);
  const file = path.join(ROOT, rel);
  check('logo on disk', fs.existsSync(file), rel);
  // Only the logo ships — Carl's referral stream graphics stay off other
  // drivers' machines (Carl, 2026-12-28).
  const dir = path.dirname(file);
  const extra = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f !== path.basename(file)) : [];
  check('nothing else in the partner folder', extra.length === 0, extra.join(','));
}

console.log('\nthe panel slot');
{
  const html = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'index.html'), 'utf8');
  check('VR tab slot', html.includes('id="vr-partner"'));
  check('script included', html.includes('<script src="partner-pimax.js"></script>'));
  check('stylesheet included', html.includes('href="partner-pimax.css"'));
  check('no Sponsors pane', !html.includes('data-streamerspane="sponsors"'));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
