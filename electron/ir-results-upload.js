/**
 * electron/ir-results-upload.js — iRacing race results, from this PC to Discord.
 * -----------------------------------------------------------------------------
 * The iRacing counterpart of results-harvest.js (LMU, via RaceOS). Until
 * 2026-12-28 nothing uploaded an iRacing race at all, so a Discord channel
 * that announced iRacing got records and personal bests but never a result.
 *
 * The source is the app's own copy of the race's classification
 * (`~/.apex-overlay/racelog/iracing/ir-<SubSessionID>-<SessionNum>.json`,
 * written by telemetry/iracing/raceResults.ts from the session-info YAML). The
 * decision of when a copy is ready and what it may say is the pure
 * telemetry/iracing/irResultsUpload.ts; this file only finds copies, keeps a
 * ledger, and calls `submit_sim_event_results` (migration 0054).
 *
 * Cost: one directory listing a minute, and a small JSON read for a copy
 * written in the last day that is not yet in the ledger. Nothing at all while
 * signed out.
 *
 * Until 0054 is applied the RPC does not exist: the copy stays pending (not
 * remembered) and is tried again on the next poll, with one log line.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const POLL_MS = 60 * 1000;
/** After launch / sign-in, wait for the session to settle before the first look. */
const FIRST_LOOK_MS = 30 * 1000;
const LEDGER_MAX = 400;

let auth = null;
let mod = null;
let dir = null;
let ledgerPath = null;
let seen = [];
let timer = null;
let firstTimer = null;
let running = false;
let warnedMissing = false;

function signedIn() {
  try {
    return !!(auth && auth.stateForUi().signedIn);
  } catch {
    return false;
  }
}

function loadLedger() {
  try {
    const raw = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    seen = Array.isArray(raw.seen) ? raw.seen.filter((k) => typeof k === 'string') : [];
  } catch {
    seen = [];
  }
}

function remember(key) {
  if (seen.includes(key)) return;
  seen.push(key);
  if (seen.length > LEDGER_MAX) seen = seen.slice(-LEDGER_MAX);
  try {
    fs.writeFileSync(ledgerPath, JSON.stringify({ seen }));
  } catch {
    // Unwritable ledger: the next launch offers the race again and the RPC
    // answers "already stored". Wasteful, never wrong.
  }
}

/** The RPC is not there yet (0054 not applied): PostgREST's "no such function". */
function isMissingFunction(res) {
  const code = res && res.body && typeof res.body === 'object' ? res.body.code : '';
  return res && (res.status === 404 || code === 'PGRST202' || /could not find the function/i.test(String(res.error || '')));
}

/**
 * One pass over the results copies. Never throws.
 * @param {{ now?: number }} [opts]
 */
async function sweep(opts = {}) {
  if (running || !signedIn() || !mod || !dir) return { ok: false, skipped: true };
  running = true;
  const now = opts.now ?? Date.now();
  let stored = 0;
  try {
    let snaps;
    try {
      snaps = mod.readSnapshots(dir);
    } catch {
      snaps = [];
    }
    for (const snap of snaps) {
      if (!(snap.subSessionId > 0)) continue; // offline: never, and not worth a ledger slot
      const key = mod.irEventKey(snap);
      if (seen.includes(key)) continue;
      const verdict = mod.irUploadOf(snap, now);
      if (!verdict.ready) {
        if (verdict.final) remember(key);
        continue;
      }
      const u = verdict.upload;
      const res = await auth.rpc('submit_sim_event_results', {
        p_sim: u.sim,
        p_event_key: u.eventKey,
        p_event_type: u.eventType,
        p_name: u.name,
        p_track: u.track,
        p_started_at: u.startedAt,
        p_classification: u.classification,
        p_me: u.me,
      });
      if (!res.ok) {
        if (isMissingFunction(res)) {
          if (!warnedMissing) console.log('[ir-results] cloud has no submit_sim_event_results yet (0054); kept for later');
          warnedMissing = true;
        } else if (!res.signedOut) {
          console.error('[ir-results] upload failed:', res.error);
        }
        break; // offline / signed out / not deployed: the next pass retries
      }
      if (res.body && res.body.ok === false) {
        // About this race's shape: a retry would get the same answer.
        console.error(`[ir-results] refused (${res.body.reason}): ${u.eventKey}`);
        remember(key);
        continue;
      }
      remember(key);
      stored++;
    }
    if (stored) console.log(`[ir-results] ${stored} race(s) uploaded`);
    return { ok: true, stored };
  } catch (err) {
    console.error('[ir-results] sweep threw:', err && err.message ? err.message : err);
    return { ok: false, error: String((err && err.message) || err) };
  } finally {
    running = false;
  }
}

/**
 * @param {object} opts
 * @param {object} opts.auth          the auth module (rpc + stateForUi)
 * @param {string} opts.userDataDir   where the ledger lives
 * @param {Function} opts.loadModule  () => { readSnapshots, irUploadOf, irEventKey, irRaceResultsDir }
 * @param {string} [opts.dir]         the results copies (default: the module's own)
 * @param {boolean} [opts.noTimers]   for the test
 */
function init(opts) {
  auth = opts.auth;
  ledgerPath = path.join(opts.userDataDir, 'ir-results-sync.json');
  loadLedger();
  warnedMissing = false;
  try {
    mod = opts.loadModule();
    dir = opts.dir || mod.irRaceResultsDir();
  } catch (err) {
    console.error('[ir-results] unavailable:', err && err.message ? err.message : err);
    mod = null;
    dir = null;
  }
  stop();
  if (opts.noTimers) return;
  timer = setInterval(() => void sweep(), POLL_MS);
  timer.unref?.();
  firstTimer = setTimeout(() => void sweep(), FIRST_LOOK_MS);
  firstTimer.unref?.();
}

function stop() {
  if (timer) clearInterval(timer);
  if (firstTimer) clearTimeout(firstTimer);
  timer = null;
  firstTimer = null;
}

/** Sign-in state moved: look soon (a race finished while signed out still goes). */
function onAuthChanged() {
  if (!mod) return;
  if (firstTimer) clearTimeout(firstTimer);
  firstTimer = setTimeout(() => void sweep(), FIRST_LOOK_MS);
  firstTimer.unref?.();
}

module.exports = { init, stop, sweep, onAuthChanged, _seen: () => seen.slice() };
