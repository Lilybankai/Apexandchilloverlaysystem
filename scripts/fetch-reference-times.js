/**
 * scripts/fetch-reference-times.js — bake Ohne Speed's reference lap times into
 * a data file the app ships.
 * -----------------------------------------------------------------------------
 * Source: **Ohne Speed's LMU laptimes spreadsheet**, a community reference that
 * publishes, per track layout and per class, the pace an alien runs and the
 * 101–107% ladder underneath it. Times contributed by beAlien, Go and Hymo.
 * Everything the scoring feature does rests on their work; see CREDIT in
 * electron/referenceSheet.js, which is copied into the generated file and shown in the app.
 *
 *   Sheet:    https://docs.google.com/spreadsheets/d/e/2PACX-1vTN03UvJDm99byA6vQPZHKOCYVvfxLu1zkJAzdaKyROykzEKY2-Xl1rl1q5znZEf36m88dxMKsY2eaO/pubhtml
 *   Discord:  https://discord.com/invite/dFAqhnuSXH
 *   YouTube:  https://www.youtube.com/@ohne_speed
 *
 * ## Baked AND fetched at runtime
 * Every installer ships the table this writes, and `scripts/release.js` runs
 * this as a step before packaging so that copy is the latest sheet. Since
 * 1.3.17 the app also re-fetches the sheet itself (electron/referenceUpdater.js:
 * shortly after launch, then every 12 h), through the SAME parser
 * (electron/referenceSheet.js), and keeps a validated copy in userData. The
 * baked file is still what makes the feature work at all, because:
 *
 *   - **Offline has to work.** The lap database was built local-first precisely
 *     so a race weekend with the router down still counts; a score that vanishes
 *     when the wifi does would be the one part of that card that doesn't.
 *   - **Failure modes.** If the sheet is reshaped or unpublished, a baked file
 *     goes stale — which is visible and survivable. A live fetch alone goes
 *     blank, so the app only ever REPLACES a table, never empties one.
 *   - **The control panel cannot fetch.** Its CSP is `script-src 'self'`; the
 *     runtime fetch runs in the main process.
 *
 *   node scripts/fetch-reference-times.js               # fetch and write
 *   node scripts/fetch-reference-times.js --check       # fetch, diff, write nothing
 *   node scripts/fetch-reference-times.js --if-changed  # write only if the data moved
 *   node scripts/fetch-reference-times.js --from x.csv
 *
 * Exit codes: 0 written / no change, 1 fetch or sheet failure (or `--check`
 * found a change), 2 a track label needs a human (unplaced row, mapped layout
 * with no rows) — see "It fails loudly" below.
 *
 * ## It fails loudly on purpose
 * Every sheet row must land on a layout in `reference-tracks.js`, and every
 * layout must receive rows. A renamed track ("Fuji (chicane)" → "Fuji GP") would
 * otherwise silently drop a circuit from the feature, and nobody would notice
 * until a driver asked why Fuji never scores.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');

const { BANDS, CLASSES, CIRCUITS } = require('./reference-tracks');
// The one parser — shared with the app's auto-update (electron/referenceUpdater.js).
const { CSV_URL, buildReferenceTable } = require('../electron/referenceSheet');

const OUT = path.join(__dirname, '..', 'overlay', 'js', 'data', 'reference-times.json');

/* -------------------------------------------------------------------------- */
/*  Fetch                                                                     */
/* -------------------------------------------------------------------------- */

/** GET a URL as text, following the redirect Google's publish endpoint issues. */
function get(url, hops = 0) {
  return new Promise((resolve, reject) => {
    if (hops > 5) return reject(new Error('too many redirects'));
    https
      .get(url, { headers: { 'user-agent': 'apex-overlay-system/reference-times' } }, (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve(get(new URL(res.headers.location, url).toString(), hops + 1));
        }
        if (status !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${status} from ${url}`));
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => resolve(body));
      })
      .on('error', reject);
  });
}

/* -------------------------------------------------------------------------- */
/*  Main                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The sheet places onto layouts that need a human: a rename, a new circuit, or a
 * reference-tracks.js mistake. Its own exit code, so `scripts/release.js` can
 * say which kind of failure it is continuing past.
 */
const EXIT_NEEDS_MAPPING = 2;

async function main() {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const ifChanged = args.includes('--if-changed');
  const fromIdx = args.indexOf('--from');
  const fromFile = fromIdx >= 0 ? args[fromIdx + 1] : null;

  const csv = fromFile
    ? fs.readFileSync(fromFile, 'utf8')
    : await get(CSV_URL);

  const { data, problems } = buildReferenceTable(csv, {
    bands: BANDS,
    classes: CLASSES,
    circuits: CIRCUITS,
  });
  if (problems.length) {
    const err = new Error(problems.map((p) => p.message).join('\n'));
    if (problems.some((p) => p.kind === 'unplaced' || p.kind === 'empty' || p.kind === 'mapping')) {
      err.exitCode = EXIT_NEEDS_MAPPING;
    }
    throw err;
  }
  const json = `${JSON.stringify(data, null, 2)}\n`;

  const layouts = Object.keys(data.times).length;
  console.log(
    `Ohne Speed's sheet: ${data.stats.placed} entries over ${layouts} layouts` +
      `${data.stats.skipped ? `, ${data.stats.skipped} skipped (no baseline)` : ''}` +
      `${data.doc.sheetUpdated ? ` — sheet updated ${data.doc.sheetUpdated}` : ''}`,
  );
  for (const s of data.skipped) console.log(`  skipped: ${s}`);
  const upcoming = new Set(
    CIRCUITS.flatMap((c) => c.layouts).filter((l) => l.upcoming).map((l) => l.id),
  );
  for (const p of data.pending) {
    // An `upcoming` layout may simply not be on the sheet yet; once its label
    // turns up, it is pending like any other until the times fill in.
    const why = upcoming.has(p) ? 'shipped in the game, no sheet times yet' : 'on the sheet, no times yet';
    console.log(`  pending: ${p} (${why})`);
  }

  let before = '';
  try {
    before = fs.readFileSync(OUT, 'utf8');
  } catch {
    /* first run */
  }
  // `generatedAt` moves every run; compare everything else.
  const strip = (s) => s.replace(/"generatedAt": "[^"]*",?\n/, '');
  const same = strip(before) === strip(json);

  if (checkOnly) {
    console.log(same ? 'No change.' : 'CHANGED — re-run without --check to write.');
    process.exit(same ? 0 : 1);
  }
  if (ifChanged && same) {
    // The release step: rewriting an unchanged table would only move
    // `generatedAt` and leave the working tree dirty for nothing.
    console.log('No change — left the committed file as it is.');
    return;
  }

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, json, 'utf8');
  console.log(`Wrote ${path.relative(path.join(__dirname, '..'), OUT)}`);
}

main().catch((err) => {
  console.error(`\nfetch-reference-times failed: ${err.message}\n`);
  process.exit(err.exitCode || 1);
});
