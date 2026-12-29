/**
 * scripts/test-referencesheet.js — keeping Ohne Speed's reference times current.
 * -----------------------------------------------------------------------------
 * Three pieces, one file:
 *
 *   1. the parser (electron/referenceSheet.js) — the ONE CSV → table code, used
 *      by the bake and by the app. Run against a captured copy of the real sheet
 *      (scripts/fixtures/ohne-sheet.csv, 2026-12-22): it must reproduce the
 *      shipped table exactly, whether it places rows with reference-tracks.js
 *      (the bake) or with the maps the shipped table carries (the app);
 *   2. the validator — the gate a fetched sheet passes before a driver's scores
 *      move: unplaced rows, missing combos, wild times, an older sheet;
 *   3. the load order in referencePace.ts and the updater around it: newest
 *      sheet wins, a failure never blanks or rolls back the table.
 *
 * Needs `npm run build` (reads dist/telemetry/referencePace.js).
 * Run: node scripts/test-referencesheet.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const sheet = require('../electron/referenceSheet');
const { createReferenceUpdater, CACHE_FILE } = require('../electron/referenceUpdater');
const tracks = require('./reference-tracks');
const refPace = require('../dist/telemetry/referencePace');

const BAKED = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'data', 'reference-times.json'), 'utf8'),
);
const CSV = fs.readFileSync(path.join(__dirname, 'fixtures', 'ohne-sheet.csv'), 'utf8');
const TRACK_TABLES = { bands: tracks.BANDS, classes: tracks.CLASSES, circuits: tracks.CIRCUITS };
const BAKED_TABLES = { bands: BAKED.bands, classes: BAKED.classes, circuits: BAKED.circuits };

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

const clone = (v) => JSON.parse(JSON.stringify(v));
const kinds = (r) => (r.problems || []).map((p) => p.kind).join(',');

/* ---- CSV editing helpers: change the fixture the way Ohne might ---------- */

function toCsv(rows) {
  return rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n');
}

/** Edit the fixture's rows: `fn(rows, cols)` mutates; returns new CSV text. */
function editCsv(fn) {
  const rows = sheet.parseCsv(CSV);
  const header = rows.findIndex((r) => r.some((c) => c.trim() === 'Track') && r.some((c) => c.trim() === '~100%'));
  const cols = {
    header,
    track: rows[header].findIndex((c) => c.trim() === 'Track'),
    race: rows[header].findIndex((c) => c.trim() === '~100%'),
  };
  fn(rows, cols);
  return toCsv(rows);
}

/** Move the banner's "Last updated" to `text`. */
function withDate(csv, text) {
  return csv.replace(/Last updated: [^,\n]*/, `Last updated: ${text}`);
}

/** The Bahrain WEC / LMGT3 row's race-pace cell set to `value`. */
function bahrainGt3Race(value) {
  return editCsv((rows, cols) => {
    const row = rows.find((r, i) => i > cols.header && r[cols.track] === 'Bahrain (wec)' && r.includes('LMGT3'));
    row[cols.race] = value;
  });
}

function msText(ms) {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

/* -------------------------------------------------------------------------- */
console.log('\nParser — the real sheet');
/* -------------------------------------------------------------------------- */

const real = sheet.buildReferenceTable(CSV, TRACK_TABLES);
check('the captured sheet parses with no problems', real.data && real.problems.length === 0, kinds(real));
check(
  'it reproduces the shipped table exactly (times)',
  JSON.stringify(real.data.times) === JSON.stringify(BAKED.times),
);
check(
  '...and its pending / skipped lists',
  JSON.stringify([real.data.pending, real.data.skipped]) === JSON.stringify([BAKED.pending, BAKED.skipped]),
);
check(
  'the credit rides on the payload, identical to the shipped one',
  JSON.stringify(real.data.doc.credit) === JSON.stringify(BAKED.doc.credit),
  real.data.doc.credit.author,
);
check('216 entries placed', real.data.stats.placed === 216, real.data.stats.placed);
check('the banner date is read', real.data.doc.sheetUpdated === '2026.12.22. 10:28 CET', real.data.doc.sheetUpdated);
check(
  '...and made machine-readable, keeping the sheet\'s offset',
  real.data.doc.sheetUpdatedAt === '2026-12-22T10:28:00+01:00',
  real.data.doc.sheetUpdatedAt,
);
check('the ladder keeps an open top rung (null, not Infinity)', real.data.bands[real.data.bands.length - 1].maxPercent === null);

{
  // The app places rows with the maps the shipped JSON carries (scripts/ is not
  // packaged). Same parser, same answer — or the app and the bake disagree.
  const app = sheet.buildReferenceTable(CSV, BAKED_TABLES, { generatedBy: 'test' });
  check('placing with the shipped table\'s maps gives the same table', app.problems.length === 0 &&
    JSON.stringify(app.data.times) === JSON.stringify(real.data.times) &&
    JSON.stringify(app.data.bands) === JSON.stringify(real.data.bands));
  check('generatedBy is the caller\'s', app.data.doc.generatedBy === 'test');
}

/* -------------------------------------------------------------------------- */
console.log('\nParser — pieces');
/* -------------------------------------------------------------------------- */

check('quoted fields with commas and quotes', JSON.stringify(sheet.parseCsv('a,"b,c","d""e"\r\nf')) ===
  JSON.stringify([['a', 'b,c', 'd"e'], ['f']]));
check('lap time text → ms', sheet.timeToMs('1:58.5') === 118500 && sheet.timeToMs(' 0:53.05 ') === 53050);
check('a non-time is 0', sheet.timeToMs('#DIV/0!') === 0 && sheet.timeToMs('') === 0);
check('CEST is +02:00', sheet.parseSheetDate('2026.07.01. 09:05 CEST') === '2026-07-01T09:05:00+02:00');
check('no zone = the sheet\'s own CET', sheet.parseSheetDate('2026.12.26.') === '2026-12-26T00:00:00+01:00');
check('an unreadable date is empty, never guessed', sheet.parseSheetDate('last Tuesday') === '' &&
  sheet.parseSheetDate('2026.13.40.') === '');

/* -------------------------------------------------------------------------- */
console.log('\nParser — what must fail loudly');
/* -------------------------------------------------------------------------- */

{
  const r = sheet.buildReferenceTable('<!DOCTYPE html><html>Sign in</html>', TRACK_TABLES);
  check('an HTML page (not the sheet) is a header problem, no data', r.data === null && kinds(r) === 'header');
}
{
  const csv = editCsv((rows, cols) => {
    const src = rows.find((r, i) => i > cols.header && r[cols.track] === 'Bahrain (wec)');
    const extra = [...src];
    extra[cols.track] = 'Brand New Raceway';
    rows.push(extra);
  });
  const r = sheet.buildReferenceTable(csv, TRACK_TABLES);
  check('a new circuit on the sheet is an unplaced row', kinds(r) === 'unplaced', kinds(r));
  check('...naming the label', r.problems[0].labels.includes('Brand New Raceway'));
  check('...while everything else still parses (for the CLI to print)', r.data.stats.placed === 216);
}
{
  const csv = editCsv((rows, cols) => {
    for (const r of rows) if (r[cols.track] === 'Bahrain (wec)') r[cols.track] = 'Bahrain GP';
  });
  const r = sheet.buildReferenceTable(csv, TRACK_TABLES);
  check('a renamed track is unplaced AND leaves its layout empty', kinds(r) === 'unplaced,empty', kinds(r));
}

/* -------------------------------------------------------------------------- */
console.log('\nValidator');
/* -------------------------------------------------------------------------- */

const ok = (built, ctx) => sheet.validateReferenceTable(built, ctx || { baked: BAKED, current: BAKED });

{
  const v = ok(sheet.buildReferenceTable(CSV, BAKED_TABLES));
  check('accepts the real sheet', v.ok, kinds(v));
}
{
  const csv = withDate(bahrainGt3Race(msText(BAKED.times.bahrain_gp.LMGT3.raceMs - 400)), '2026.12.26. 10:00 CET');
  const v = ok(sheet.buildReferenceTable(csv, BAKED_TABLES));
  check('accepts a newer sheet with a re-timed row', v.ok, kinds(v));
}
{
  const csv = editCsv((rows, cols) => {
    const src = rows.find((r, i) => i > cols.header && r[cols.track] === 'Bahrain (wec)');
    const extra = [...src];
    extra[cols.track] = 'Brand New Raceway';
    rows.push(extra);
  });
  const v = ok(sheet.buildReferenceTable(csv, BAKED_TABLES));
  // A new circuit on the sheet (LMU 1.5's Watkins Glen / Indianapolis) must not
  // freeze every install on old numbers until a release maps it.
  check('accepts a sheet whose only problem is a NEW circuit (rows dropped)', v.ok, kinds(v));
}
{
  const csv = editCsv((rows, cols) => {
    for (const r of rows) if (r[cols.track] === 'Bahrain (wec)') r[cols.track] = 'Bahrain GP';
  });
  const v = ok(sheet.buildReferenceTable(csv, BAKED_TABLES));
  check('still rejects a RENAMED track (unplaced + empty + missing)', !v.ok && kinds(v).includes('unplaced') &&
    kinds(v).includes('missing'), kinds(v));
}
{
  const v = ok(sheet.buildReferenceTable(bahrainGt3Race('#DIV/0!'), BAKED_TABLES));
  check('rejects a layout/class the shipped table has going missing', !v.ok && kinds(v).includes('missing'), kinds(v));
  check('...and the fall in entry count', kinds(v).includes('count'));
}
{
  const built = sheet.buildReferenceTable(CSV, BAKED_TABLES);
  built.data.times.bahrain_gp.LMGT3.raceMs *= 2;
  const v = ok(built);
  check('rejects a time 2x the shipped one (column shifted)', !v.ok && kinds(v) === 'wild-time', kinds(v));
  const built2 = sheet.buildReferenceTable(CSV, BAKED_TABLES);
  built2.data.times.bahrain_gp.LMGT3.raceMs = Math.round(built2.data.times.bahrain_gp.LMGT3.raceMs * 0.45);
  check('rejects a time under half the shipped one', !ok(built2).ok);
}
{
  const v = ok(sheet.buildReferenceTable(withDate(CSV, '2026.11.20. 09:00 CET'), BAKED_TABLES));
  check('rejects a sheet older than the shipped one', !v.ok && kinds(v) === 'older', kinds(v));
  const newer = clone(BAKED);
  newer.doc.sheetUpdatedAt = '2026-12-24T09:00:00+01:00';
  const v2 = ok(sheet.buildReferenceTable(CSV, BAKED_TABLES), { baked: BAKED, current: newer });
  check('rejects a sheet older than the FETCHED one in use (no rollback)', !v2.ok && kinds(v2) === 'older', kinds(v2));
}
{
  const v = ok(sheet.buildReferenceTable(withDate(CSV, 'soon'), BAKED_TABLES));
  check('rejects an unreadable sheet date', !v.ok && kinds(v) === 'no-date', kinds(v));
}
{
  const v = ok(sheet.buildReferenceTable('nope', BAKED_TABLES));
  check('rejects a body that is not the sheet', !v.ok && kinds(v) === 'header', kinds(v));
}

/* -------------------------------------------------------------------------- */
console.log('\nLoad order (referencePace.ts)');
/* -------------------------------------------------------------------------- */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-refsheet-'));
const cacheAt = path.join(tmp, 'cache.json');
const BAHRAIN = { track: 'Bahrain International Circuit', trackLengthM: 5412, carClass: 'GT3', car: 'Ferrari 296 GT3' };
const refMs = () => refPace.referenceFor(BAHRAIN).score.refMs;

function writeCache(mutate) {
  const t = clone(BAKED);
  mutate(t);
  fs.writeFileSync(cacheAt, JSON.stringify(t));
  refPace.setReferenceCachePath(cacheAt);
}

{
  refPace.setReferenceCachePath(null);
  check('no cache path: the shipped table', refPace.referenceTableInfo().source === 'baked');
  const credit = refPace.referenceCredit();
  const { updated, ...rest } = credit;
  check('credit is the shipped credit, field for field', JSON.stringify(rest) === JSON.stringify(BAKED.doc.credit));
  check('...plus the sheet date a driver reads', updated === '22 Dec 2026', updated);
}
{
  writeCache((t) => {
    t.doc.sheetUpdated = '2026.12.26. 10:00 CET';
    t.doc.sheetUpdatedAt = '2026-12-26T10:00:00+01:00';
    t.times.bahrain_gp.LMGT3.raceMs = 117000;
  });
  check('a newer fetched sheet wins', refPace.referenceTableInfo().source === 'cache');
  check('...and scores use its times', refMs() === 117000, refMs());
  check('...with the credit unchanged and the new date', refPace.referenceCredit().updated === '26 Dec 2026' &&
    refPace.referenceCredit().author === 'Ohne Speed');
}
{
  writeCache((t) => {
    t.doc.sheetUpdatedAt = '2026-11-01T10:00:00+01:00';
    t.times.bahrain_gp.LMGT3.raceMs = 117000;
  });
  check('an older fetched sheet loses to the shipped one', refPace.referenceTableInfo().source === 'baked' &&
    refMs() === BAKED.times.bahrain_gp.LMGT3.raceMs);
}
{
  writeCache((t) => {
    t.doc.generatedAt = '2026-11-01T00:00:00.000Z';
  });
  check('same sheet date, fetched before the bake: shipped wins', refPace.referenceTableInfo().source === 'baked');
  writeCache((t) => {
    t.doc.generatedAt = '2099-01-01T00:00:00.000Z';
    t.times.bahrain_gp.LMGT3.raceMs = 117500;
  });
  check('same sheet date, fetched after the bake: fetched wins', refPace.referenceTableInfo().source === 'cache' &&
    refMs() === 117500);
}
{
  writeCache((t) => {
    t.doc.sheetUpdatedAt = '2026-12-26T10:00:00+01:00';
    delete t.times.bahrain_gp.LMGT3;
  });
  check('a newer cache missing a shipped combo is not used', refPace.referenceTableInfo().source === 'baked');
  writeCache((t) => {
    t.doc.sheetUpdatedAt = '2026-12-26T10:00:00+01:00';
    t.circuits = t.circuits.filter((c) => c.id !== 'bahrain');
  });
  check('...nor one missing a layout the install now maps', refPace.referenceTableInfo().source === 'baked');
}
{
  fs.writeFileSync(cacheAt, '{"half a fi');
  refPace.setReferenceCachePath(cacheAt);
  check('a corrupt cache falls back to the shipped table', refPace.referenceTableInfo().source === 'baked' &&
    refPace.referenceFor(BAHRAIN).ok);
}
refPace.setReferenceCachePath(null);

/* -------------------------------------------------------------------------- */
console.log('\nUpdater');
/* -------------------------------------------------------------------------- */

async function updaterTests() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-refupd-'));
  const cacheFile = path.join(dir, CACHE_FILE);
  let body = CSV;
  let fail = null;
  let fetches = 0;
  const lines = [];
  const u = createReferenceUpdater({
    userDataDir: dir,
    refPace,
    log: (l) => lines.push(l),
    fetchText: async (url) => {
      fetches++;
      if (!url.startsWith('https://docs.google.com/')) throw new Error('wrong url');
      if (fail) throw fail;
      return body;
    },
  });
  const step = async (name, expect) => {
    const before = lines.length;
    const r = await u.checkNow();
    check(name, expect(r), `${r.reason}`);
    check('...logged exactly one line', lines.length === before + 1, lines[lines.length - 1]);
    return r;
  };

  check('the updater points referencePace at userData', refPace.referenceTableInfo().source === 'baked');

  fail = new Error('getaddrinfo ENOTFOUND docs.google.com');
  await step('offline: not updated, keeps the shipped table', (r) => !r.ok && r.reason === 'fetch' &&
    refPace.referenceTableInfo().source === 'baked' && !fs.existsSync(cacheFile));
  fail = null;

  await step('the same sheet as shipped: nothing written', (r) => r.ok && !r.changed && !fs.existsSync(cacheFile));

  const tweaked = BAKED.times.bahrain_gp.LMGT3.raceMs - 300;
  body = withDate(bahrainGt3Race(msText(tweaked)), '2026.12.26. 10:00 CET');
  await step('a newer sheet: written and used at once', (r) => r.ok && r.changed &&
    refPace.referenceTableInfo().source === 'cache' && refMs() === tweaked);
  check('the cache is whole JSON with the credit', JSON.parse(fs.readFileSync(cacheFile, 'utf8')).doc.credit.author === 'Ohne Speed');
  check('no temp file left behind', fs.readdirSync(dir).length === 1, fs.readdirSync(dir).join(','));

  await step('fetched again: unchanged, not rewritten', (r) => r.ok && !r.changed);

  body = CSV; // the 1 Dec sheet again — a stale CDN copy
  await step('an older sheet is refused; the newer table stays', (r) => !r.ok && r.reason === 'older' &&
    refMs() === tweaked);

  body = '<html>We are sorry, but you do not have access</html>';
  await step('a non-sheet body is refused; the table stays', (r) => !r.ok && r.reason === 'header' && refMs() === tweaked);

  body = withDate(bahrainGt3Race('9:59.00'), '2026.12.27. 10:00 CET');
  await step('wild times are refused; the table stays', (r) => !r.ok && r.reason === 'wild-time' && refMs() === tweaked);

  body = withDate(editCsv((rows, cols) => {
    for (const r of rows) if (r[cols.track] === 'Bahrain (wec)') r[cols.track] = 'Bahrain GP';
  }), '2026.12.27. 10:00 CET');
  await step('a renamed track is refused; the table stays', (r) => !r.ok && r.reason === 'unplaced' && refMs() === tweaked);

  {
    const before = fetches;
    const [a, b] = [u.checkNow(), u.checkNow()];
    await Promise.all([a, b]);
    check('two checks at once share one fetch', a === b && fetches === before + 1);
  }

  // A fresh launch: the cache from last time is in use before any fetch.
  refPace.setReferenceCachePath(null);
  createReferenceUpdater({ userDataDir: dir, refPace, fetchText: async () => { throw new Error('x'); }, log: () => {} });
  check('next launch uses the fetched copy from the first score', refPace.referenceTableInfo().source === 'cache' &&
    refMs() === tweaked);

  // Schedule: first check after the delay, then on the interval; stop() ends it.
  {
    let n = 0;
    const s = createReferenceUpdater({ userDataDir: dir, refPace, log: () => {}, fetchText: async () => { n++; throw new Error('x'); } });
    s.start({ delayMs: 30, intervalMs: 40 });
    check('nothing fetched at start (launch is not slowed)', n === 0);
    await new Promise((r) => setTimeout(r, 140));
    s.stop();
    const seen = n;
    check('first check after the delay, then repeats', seen >= 2, seen);
    await new Promise((r) => setTimeout(r, 90));
    check('stop() ends the schedule', n === seen, n);
  }

  refPace.setReferenceCachePath(null);
  fs.rmSync(dir, { recursive: true, force: true });
}

updaterTests()
  .catch((err) => {
    failed++;
    console.log(`  FAIL  updater threw: ${err && err.stack}`);
  })
  .finally(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
  });
