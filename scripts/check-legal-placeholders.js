/**
 * scripts/check-legal-placeholders.js — release gate for the Terms & Privacy page.
 * -----------------------------------------------------------------------------
 * electron/control-panel/legal.html carries the trader details as two literal
 * tokens, {{COMPANY_NUMBER}} and {{REGISTERED_ADDRESS}}, filled in by hand
 * before a release. This fails (exit 1) while any `{{` is left in the page, so
 * a build can never ship "Company number {{COMPANY_NUMBER}}" to drivers — or to
 * the web pit wall, which copies the same file (scripts/build-web.js).
 *
 * Deliberately NOT part of `npm test`: it fails until the details are filled
 * in, which is the point. Run it before cutting a release:
 *
 *   node scripts/check-legal-placeholders.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'electron', 'control-panel', 'legal.html');
const lines = fs.readFileSync(FILE, 'utf8').split(/\r?\n/);

const left = [];
lines.forEach((line, i) => {
  if (line.includes('{{')) left.push(`  legal.html:${i + 1}: ${line.trim()}`);
});

if (left.length) {
  console.error(`FAIL  unfilled placeholders in legal.html (${left.length}):`);
  console.error(left.join('\n'));
  process.exit(1);
}
console.log('PASS  legal.html has no {{…}} placeholders left');
