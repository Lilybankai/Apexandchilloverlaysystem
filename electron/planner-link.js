/**
 * electron/planner-link.js: our own pit stops, written into the stint plan.
 * -----------------------------------------------------------------------------
 * mobile/docs/PLANNER.md, "Stops are recorded by the car itself". The plan and
 * its rules live in the database (planner_link_candidates, planner_link_event,
 * planner_report_stop); this file decides when to ask and when to tell.
 *
 *   1. **Link.** In an endurance race, signed in, ask ONCE which planned races
 *      could be this one. One that matches track and car links itself. One a
 *      teammate's PC already linked to this session is adopted with ITS key,
 *      because the server compares the key word for word. Anything else waits for
 *      the driver to switch it on in the Stint plan. With no plan the answer is
 *      empty and nothing more is sent for that race.
 *   2. **Stops.** `start` at the green flag, `in` at our pit entry, `out` once the
 *      car is back on track (src/telemetry/plannerLink.ts says when). Every PC in
 *      the team follows our car; only the one driving sends, judged on the frame
 *      each edge lands on, so a driver swap has its `in` from the old driver's PC
 *      and its `out` from the new one's.
 *   3. **Live.** Once a minute the PC in the car says when it will have to stop
 *      and when the flag falls (planner_report_live), and the plan counts from that.
 *   4. **Queue.** What could not be sent waits in userData/planner-link.json and
 *      goes later, in order; the server ignores a repeat. Past MAX_REPLAY_AGE_MS
 *      it is dropped.
 *
 * noteFrame() runs on the feed: it walks the standings once and touches neither
 * disk nor network. Everything else happens on a one-second beat, awaited.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TICK_MS = 1000;
/** Look again this often after a failure, or while a plan waits to be chosen. */
const LOOKUP_RETRY_MS = 2 * 60 * 1000;
/** And no more often than this because the panel is open. */
const LOOKUP_ASKED_MS = 60 * 1000;
/** How often the car says when it will stop. */
const LIVE_MS = 60 * 1000;
/** And how long to leave a server that does not take it yet. */
const LIVE_OFF_MS = 30 * 60 * 1000;
/** A frame older than this is a game that has been closed. */
const FRAME_FRESH_MS = 10 * 1000;
const MAX_QUEUE = 200;
const MAX_REPLAY_AGE_MS = 30 * 60 * 1000;
const MAX_LINKS = 20;
const STORE_FILE = 'planner-link.json';

/** A failed rpc worth retrying: offline, server trouble, a token being renewed. */
function transientFailure(res) {
  if (!res || res.signedOut) return true;
  const s = Number(res.status) || 0;
  return s === 0 || s >= 500 || s === 401 || s === 404 || s === 408 || s === 429;
}

/** What the last report did, in words. */
function describeStop(phase, body) {
  switch (body && body.status) {
    case 'started':
      return 'Race start';
    case 'ended':
      return `Stint ${body.stint_seq} ended`;
    case 'filled':
      return 'Pit stop details';
    case 'reverted':
      return 'Drive-through, stint kept';
    default:
      return phase === 'start' ? 'Race start' : phase === 'in' ? 'Pit entry' : 'Pit stop';
  }
}

/** The saved links and queue, or a clean start on a first run or a torn file. */
function readStore(storePath) {
  const store = { links: [], off: [], queue: [] };
  if (!storePath) return store;
  try {
    const raw = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (Array.isArray(raw.links)) store.links = raw.links.filter((l) => l && l.sessionKey && l.eventId);
    if (Array.isArray(raw.off)) store.off = raw.off.filter((k) => typeof k === 'string');
    if (Array.isArray(raw.queue)) store.queue = raw.queue.filter((q) => q && q.sessionKey && q.phase);
  } catch {
    /* nothing saved yet */
  }
  return store;
}

/**
 * `eligible(frame)`: is this the PC driving our car? `allowed()`: is the stint
 * plan switched on in this build at all?
 */
function createPlannerLink({
  auth, eligible, storePath = null, now = Date.now, allowed = () => true, log = () => {},
  lib = require('../dist/telemetry/plannerLink.js'),
}) {
  const store = readStore(storePath);
  let cur = null;
  let lastSent = null; // { text, at }
  let busy = false;
  let failStreak = 0;
  let nextFlushAt = 0;
  let nextLiveAt = 0;
  let saving = Promise.resolve();

  /** One write at a time, off the main thread, whole or not at all. */
  function save() {
    if (!storePath) return;
    const text = JSON.stringify(store);
    saving = saving
      .then(() => fs.promises.writeFile(`${storePath}.tmp`, text))
      .then(() => fs.promises.rename(`${storePath}.tmp`, storePath))
      .catch((err) => log(`[planner] could not save ${STORE_FILE}: ${err && err.message}`));
  }

  function signedIn() {
    try {
      return !!auth.stateForUi().signedIn;
    } catch {
      return false;
    }
  }

  const same = (a, b) => lib.sameSession(a, b);
  const isOff = (key) => store.off.some((k) => same(k, key));
  const linkFor = (key) => store.links.findLast((l) => same(l.sessionKey, key) || same(l.ourKey, key)) || null;

  function dropLink(key) {
    store.links = store.links.filter((l) => !(same(l.sessionKey, key) || same(l.ourKey, key)));
    save();
  }

  /* ---- Linking ---- */

  async function linkEvent(session, candidate, auto) {
    const theirs = candidate.linked_session;
    const key = theirs && same(theirs, session.key) ? theirs : session.key;
    if (key !== theirs) {
      const res = await auth.rpc('planner_link_event', { p_event: candidate.event_id, p_session_key: key });
      if (!res || !res.ok) {
        session.lookup = 'error';
        return false;
      }
    }
    dropLink(session.key);
    store.links = [...store.links, {
      sessionKey: key, ourKey: session.key, eventId: candidate.event_id, eventName: candidate.event_name || '', auto,
    }].slice(-MAX_LINKS);
    save();
    return true;
  }

  /** Ask which planned races this could be, and link when there is no doubt. */
  async function lookup() {
    const session = cur;
    const trackId = lib.trackIdOf(session.frame);
    const row = lib.ourRow(session.frame);
    // Not known yet in the first frames of a session: ask on a later beat.
    if (!trackId && !(row && row.carNumber)) return;
    session.lookupAt = now();
    const res = await auth.rpc('planner_link_candidates', {
      p_track_id: trackId || null, p_car_number: (row && row.carNumber) || null,
    });
    if (!res || !res.ok) {
      session.lookup = 'error';
      return;
    }
    session.candidates = Array.isArray(res.body) ? res.body : [];
    const decision = lib.decideLink(session.candidates, session.key, now());
    session.lookup = decision.kind === 'none' ? 'none' : 'choose';
    // A short race is somebody trying the plan out, or a sprint: only the driver can say which.
    if (((decision.kind === 'auto' && !session.short) || decision.kind === 'adopt') && !isOff(session.key)) {
      if (await linkEvent(session, decision.candidate, true)) session.lookup = 'linked';
    }
  }

  /** `idle` has never asked. `none` never asks again by itself: there is no plan. */
  function lookupDue() {
    if (!cur || !cur.isRace || !cur.frame || linkFor(cur.key)) return false;
    if (cur.short && cur.lookup === 'idle' && !cur.asked) return false;
    if (cur.lookup === 'idle' || cur.lookup === 'linked') return true;
    const since = now() - cur.lookupAt;
    if (cur.asked && since >= LOOKUP_ASKED_MS) return true;
    return cur.lookup !== 'none' && !isOff(cur.key) && since >= LOOKUP_RETRY_MS;
  }

  /* ---- Frames ---- */

  /** One parsed frame, about four a second. */
  function noteFrame(frame) {
    if (!allowed() || !frame || frame.connected === false || !frame.session || frame.session.replay === true) return;
    const at = Number(frame.timestamp) > 0 ? Number(frame.timestamp) : now();
    const key = lib.sessionKeyOf(frame.session, at);
    if (!key) return;
    if (!cur || !same(cur.key, key)) {
      cur = {
        key, isRace: false, short: false, frameAt: 0, tracker: new lib.OwnStopTracker(), frame: null,
        candidates: [], lookup: 'idle', lookupAt: 0, asked: false,
      };
    }
    // Once is enough: the length can drop out for a frame, and that frame may be a pit entry.
    if (!cur.isRace || cur.short) {
      const long = lib.isEnduranceRace(frame);
      cur.short = !long && (cur.short || lib.isShortRace(frame));
      cur.isRace = long || cur.short;
    }
    if (!cur.isRace) return;
    cur.frame = frame;
    cur.frameAt = now();
    for (const ev of cur.tracker.update(frame, at)) {
      if (cur.lookup === 'none' || isOff(cur.key) || !signedIn() || !eligible(frame)) continue;
      store.queue = [...store.queue, { sessionKey: cur.key, ...ev }].slice(-MAX_QUEUE);
      nextFlushAt = 0;
      save();
    }
  }

  /* ---- Sending ---- */

  async function flushQueue() {
    if (!store.queue.length || now() < nextFlushAt) return;
    const was = store.queue;
    store.queue = store.queue.filter((q) => now() - q.atMs <= MAX_REPLAY_AGE_MS && !isOff(q.sessionKey));
    if (store.queue.length !== was.length) save();
    for (const entry of store.queue) {
      const link = linkFor(entry.sessionKey);
      if (!link) continue; // nobody has chosen the race yet
      const sentAt = now();
      const res = await auth.rpc('planner_report_stop', {
        p_event: link.eventId,
        p_session_key: link.sessionKey,
        p_phase: entry.phase,
        p_lap: entry.lap,
        p_ago_sec: lib.agoSec(entry.atMs, sentAt),
        p_data: { ...entry.data, ...(entry.inAtMs ? { in_ago_sec: lib.agoSec(entry.inAtMs, sentAt) } : {}) },
      });
      if (!(res && res.ok) && transientFailure(res)) {
        // Keep the order: nothing after this one goes first.
        failStreak++;
        nextFlushAt = now() + Math.min(60_000, 1000 * 2 ** Math.min(failStreak, 6));
        return;
      }
      failStreak = 0;
      if (res.ok && res.body && res.body.status === 'not_linked') {
        // Linked again from another PC, under another key. Look once more, keep the stop.
        dropLink(entry.sessionKey);
        return;
      }
      if (res.ok) lastSent = { text: describeStop(entry.phase, res.body), at: now() };
      // Refused outright (no longer in the team, say): it would be refused again.
      else log(`[planner] ${entry.phase} refused: ${res.error}`);
      store.queue = store.queue.filter((q) => q !== entry);
      save();
    }
  }

  /** When the car will stop, from the PC driving it. A miss is not kept: the next one replaces it. */
  async function sayLive() {
    if (!cur || !cur.frame || now() < nextLiveAt || now() - cur.frameAt > FRAME_FRESH_MS) return;
    const link = linkFor(cur.key);
    // Stops first: this would be filed under the stint before.
    if (!link || isOff(cur.key) || store.queue.some((q) => same(q.sessionKey, cur.key)) || !eligible(cur.frame)) return;
    const car = lib.liveCarOf(cur.frame);
    if (!car) return;
    nextLiveAt = now() + LIVE_MS;
    const session = cur;
    const res = await auth.rpc('planner_report_live', {
      p_event: link.eventId, p_session_key: link.sessionKey,
      p_box_in_sec: car.boxInSec ?? null, p_flag_in_sec: car.flagInSec ?? null, p_laps_left: car.lapsLeft ?? null,
    });
    if (res && res.status === 404) nextLiveAt = now() + LIVE_OFF_MS;
    else if (res && res.ok && res.body && res.body.status === 'not_linked') dropLink(session.key);
  }

  async function tick() {
    if (busy || !allowed() || (!cur && !store.queue.length) || !signedIn()) return;
    busy = true;
    try {
      if (lookupDue()) {
        cur.asked = false;
        await lookup();
      }
      await flushQueue();
      await sayLive();
    } catch (err) {
      log(`[planner] ${err && err.message}`);
    } finally {
      busy = false;
    }
  }

  /* ---- The Stint plan's switch ---- */

  /**
   * For one planned race: `available` when this PC is in a race that could be it,
   * `linked` when our stops go there. `queued` counts stops still to be sent.
   */
  function linkState(eventId) {
    const link = cur && cur.isRace ? linkFor(cur.key) : null;
    const linked = !!link && link.eventId === eventId;
    // The plan is on screen, so it exists: worth another look.
    if (cur && !link) cur.asked = true;
    const offered = !!cur && cur.isRace && cur.candidates.some((c) => c.event_id === eventId);
    return {
      ok: true,
      available: allowed() && signedIn() && (linked || offered),
      linked,
      auto: linked && link.auto,
      queued: linked ? store.queue.length : 0,
      lastSent: linked ? lastSent : null,
    };
  }

  /** Switch it on or off for this race. Off lasts until it is switched on again. */
  async function link(eventId, on) {
    if (!cur || !cur.isRace) return { ok: false, error: 'Join the race on this PC first.' };
    const session = cur;
    if (!on) {
      dropLink(session.key);
      store.off = [...store.off, session.key].slice(-MAX_LINKS);
      store.queue = store.queue.filter((q) => !same(q.sessionKey, session.key));
      session.lookup = 'choose';
      session.lookupAt = now();
      save();
      return linkState(eventId);
    }
    const candidate = session.candidates.find((c) => c.event_id === eventId);
    if (!candidate) return { ok: false, error: 'This does not look like the race you are in.' };
    if (!(await linkEvent(session, candidate, false))) return { ok: false, error: 'No connection. Try again.' };
    store.off = store.off.filter((k) => !same(k, session.key));
    session.lookup = 'linked';
    save();
    return linkState(eventId);
  }

  return { noteFrame, tick, link, linkState, settled: () => saving };
}

/* ---- The app's one instance ---- */

let instance = null;

function init({ userDataDir, ...opts }) {
  instance = createPlannerLink({ ...opts, storePath: path.join(userDataDir, STORE_FILE) });
  setInterval(() => void instance.tick(), TICK_MS).unref?.();
}

module.exports = {
  init,
  noteFrame: (frame) => instance && instance.noteFrame(frame),
  linkState: (eventId) => (instance ? instance.linkState(eventId) : { ok: true, available: false, linked: false }),
  link: (eventId, on) => (instance ? instance.link(eventId, on) : { ok: false, error: 'Not ready yet. Try again.' }),
  createPlannerLink,
  transientFailure,
  describeStop,
  MAX_REPLAY_AGE_MS,
};
