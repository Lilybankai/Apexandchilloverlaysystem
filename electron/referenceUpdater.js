/**
 * electron/referenceUpdater.js — keep Ohne Speed's reference times current.
 * -----------------------------------------------------------------------------
 * Pace scoring grades a lap against **Ohne Speed's LMU laptimes spreadsheet**
 * (times by beAlien, Go and Hymo). Every installer ships a baked copy; that copy
 * was two months stale when Ohne re-timed the sheet for LMU v1.43, so the app
 * now fetches the sheet itself:
 *
 *   - once, {@link START_DELAY_MS} after launch (never on the launch path), then
 *     every {@link INTERVAL_MS};
 *   - parsed by the SAME module the bake uses (electron/referenceSheet.js),
 *     placed with the circuit map the shipped table carries;
 *   - accepted only if {@link validateReferenceTable} passes — every row placed,
 *     nothing the shipped table has gone missing, no time more than ±50% from
 *     the shipped one, the sheet not older than what is in use;
 *   - written atomically to `userData/reference-times.cache.json` and picked up
 *     in place by `referencePace.ts`, which uses whichever of the shipped and
 *     fetched copies carries the newer sheet date.
 *
 * On ANY failure — offline, Google down, the sheet reshaped, a track renamed —
 * it logs one line and keeps the table it had. It never empties a table, never
 * throws, and never blocks: the only work on the main thread is one parse of a
 * ~40 KB CSV twice a day.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const sheet = require('./referenceSheet');

/** Long enough that a launch is over before the network is touched. */
const START_DELAY_MS = 45_000;
/** Ohne updates on game patches, not hourly. */
const INTERVAL_MS = 12 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 20_000;
const CACHE_FILE = 'reference-times.cache.json';

function defaultRefPace() {
  return require(path.join(__dirname, '..', 'dist', 'telemetry', 'referencePace.js'));
}

/** GET the published CSV through the app's network stack (VPN/proxy-safe). */
async function defaultFetchText(url) {
  const { fetchWithFallback, describeFetchError } = require('./netFetch');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchWithFallback(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } catch (err) {
    throw new Error(err && err.name === 'AbortError' ? 'timed out' : describeFetchError(err));
  } finally {
    clearTimeout(timer);
  }
}

/** Write via a temp file + rename, so a crash mid-write cannot leave half a table. */
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* best effort */
    }
    throw err;
  }
}

/**
 * Build an updater. Everything it touches is injectable for the tests:
 *
 *   userDataDir  where the cache lives (required)
 *   refPace      the compiled referencePace module (default: dist/)
 *   fetchText    async (url) => csv text (default: netFetch, Chromium first)
 *   log          one-line logger (default: console.log)
 *   now          () => ms, stamped into the table's generatedAt
 */
function createReferenceUpdater(opts) {
  const userDataDir = opts && opts.userDataDir;
  if (!userDataDir) throw new Error('referenceUpdater needs userDataDir');
  const refPace = (opts && opts.refPace) || defaultRefPace();
  const fetchText = (opts && opts.fetchText) || defaultFetchText;
  const log = (opts && opts.log) || ((line) => console.log(line));
  const now = (opts && opts.now) || (() => Date.now());
  const cacheFile = path.join(userDataDir, CACHE_FILE);

  let inFlight = null;
  let startTimer = null;
  let intervalTimer = null;

  // Before any score is read, so a copy fetched last week is in use from the
  // first frame of this launch — not 45 s in.
  refPace.setReferenceCachePath(cacheFile);

  const keeping = () => {
    const info = refPace.referenceTableInfo();
    const date = refPace.formatSheetDate(info.sheetUpdatedAt) || info.sheetUpdated || 'none';
    const which = info.source === 'cache' ? 'fetched' : info.source === 'baked' ? 'shipped' : 'missing';
    return `keeping the ${which} table (sheet ${date})`;
  };

  /**
   * One check. Resolves `{ ok, changed, reason }` and never rejects; two calls
   * at once share the one request.
   */
  function checkNow() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const baked = refPace.readBakedReferenceTable();
        if (!baked) {
          // Without the shipped table there is no circuit map to place rows
          // with and no yardstick to validate against. Not reachable in a real
          // install; refuse rather than guess.
          log('[refpace] reference times not checked: the shipped table is missing');
          return { ok: false, changed: false, reason: 'no-baked-table' };
        }
        let csv;
        try {
          csv = await fetchText(sheet.CSV_URL);
        } catch (err) {
          log(`[refpace] reference times not updated: fetch failed (${err.message}); ${keeping()}`);
          return { ok: false, changed: false, reason: 'fetch' };
        }

        const built = sheet.buildReferenceTable(
          csv,
          { bands: baked.bands, classes: baked.classes, circuits: baked.circuits },
          { now: now(), generatedBy: 'Apex AIO System (in-app update)' },
        );
        const current = refPace.currentReferenceTable();
        const verdict = sheet.validateReferenceTable(built, { baked, current });
        if (!verdict.ok) {
          const first = verdict.problems[0];
          const more = verdict.problems.length > 1 ? ` (+${verdict.problems.length - 1} more)` : '';
          const msg = String(first.message).split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
          log(`[refpace] reference times not updated: ${first.kind}: ${msg}${more}; ${keeping()}`);
          return { ok: false, changed: false, reason: first.kind };
        }

        if (sheet.sameReferenceData(built.data, current)) {
          log(`[refpace] reference times current (sheet ${built.data.doc.sheetUpdated})`);
          return { ok: true, changed: false, reason: 'unchanged' };
        }

        writeAtomic(cacheFile, `${JSON.stringify(built.data, null, 2)}\n`);
        const info = refPace.reloadReferenceTable();
        if (info.source !== 'cache') {
          log(`[refpace] fetched sheet saved but not used; ${keeping()}`);
          return { ok: false, changed: false, reason: 'not-preferred' };
        }
        log(
          `[refpace] reference times updated to Ohne Speed's sheet of ${built.data.doc.sheetUpdated} ` +
            `(${sheet.countEntries(built.data.times)} entries)`,
        );
        return { ok: true, changed: true, reason: 'updated' };
      } catch (err) {
        log(`[refpace] reference times not updated: ${err && err.message}; ${keeping()}`);
        return { ok: false, changed: false, reason: 'error' };
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  function start({ delayMs = START_DELAY_MS, intervalMs = INTERVAL_MS } = {}) {
    stop();
    startTimer = setTimeout(() => {
      startTimer = null;
      checkNow();
      intervalTimer = setInterval(checkNow, intervalMs);
      if (intervalTimer.unref) intervalTimer.unref();
    }, delayMs);
    if (startTimer.unref) startTimer.unref();
  }

  function stop() {
    if (startTimer) clearTimeout(startTimer);
    if (intervalTimer) clearInterval(intervalTimer);
    startTimer = null;
    intervalTimer = null;
  }

  return { checkNow, start, stop, cacheFile };
}

/** The app's one updater: `start({ userDataDir })` from main at launch. */
function start(opts) {
  const updater = createReferenceUpdater(opts);
  updater.start();
  return updater;
}

module.exports = {
  createReferenceUpdater,
  start,
  writeAtomic,
  CACHE_FILE,
  START_DELAY_MS,
  INTERVAL_MS,
};
