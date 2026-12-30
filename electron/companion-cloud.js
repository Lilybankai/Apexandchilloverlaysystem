/**
 * electron/companion-cloud.js — the PC's half of the phone companion.
 * -----------------------------------------------------------------------------
 * mobile/docs/CONTRACT.md is the contract. One RPC does both jobs: `pc_sync`
 * says "this PC is on, and what it is doing" and brings back whatever the phone
 * has asked for since. Each request is answered with `pc_command_ack`.
 *
 *   setup_install  the Setups tab's own download-and-install, off track only
 *   overlays       the panel's own Start / Stop
 *   pit_call       shown and spoken; the DRIVER confirms or declines it
 *   message        shown and spoken
 *
 * Nothing here can change the car: a pit call never touches the pit menu. The
 * phone's button board can, and is a separate thing (board-link.js).
 *
 * ## Rules this file keeps
 *   • Once per id. A command is remembered on disk before it is acted on, so an
 *     answer lost on the way (the server then offers the command again) is only
 *     re-sent, never carried out twice.
 *   • It costs main nothing. A 3 s tick that is a few comparisons; the files are
 *     read and written asynchronously; state comes from what main already holds
 *     in memory. See the stall work before adding anything synchronous here.
 *   • It never throws, and it goes quiet: failures back off, and a server
 *     without the RPC (migration 0055 not applied) is asked twice an hour.
 *   • Text from a phone is somebody else's text: cleaned and capped here, and
 *     only ever put on screen with textContent.
 *
 * No Electron in here — everything is injected, so scripts/test-companion.js
 * drives the lot with a fake account and a fake clock.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const TICK_MS = 3000;
/** pc_sync cadence: idle, and while on track / watching our car. */
const IDLE_MS = 30 * 1000;
const FAST_MS = 3000;
/** A tick this close to due counts as due, or timer jitter would skip a beat. */
const SLACK_MS = 500;
const BACKOFF_MAX_MS = 5 * 60 * 1000;
/** On track the phone is waiting: never back off for as long. */
const BACKOFF_FAST_MAX_MS = 60 * 1000;
/** The server has no pc_sync yet. */
const MISSING_RETRY_MS = 30 * 60 * 1000;

/** Command ids remembered, newest kept. */
const MEMORY_MAX = 200;
/** An answer the server keeps refusing to take is dropped after this many goes. */
const ACK_TRIES = 8;
/** The contract's lifetimes, for what is still on screen here. */
const PIT_CALL_MS = 10 * 60 * 1000;
const MESSAGE_MS = 5 * 60 * 1000;
const PIT_CALLS_MAX = 4;
const MESSAGES_MAX = 3;
const COMMANDS_MAX = 20;

const NAME_MAX = 24;
const NOTE_MAX = 80;
const TEXT_MAX = 120;
const RESULT_MAX = 160;

const JOB_WORDS = {
  fuel: 'fuel',
  energy: 'energy',
  tyres: 'tyres',
  repair: 'repair',
  no_repair: 'no repair',
  swap: 'driver swap',
};

/* -------------------------------------------------------------------------- */
/*  Pure helpers (tested offline)                                             */
/* -------------------------------------------------------------------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v) {
  return typeof v === 'string' && UUID_RE.test(v);
}

/**
 * One line of plain text: control and invisible formatting characters (line
 * breaks, bidi overrides) become spaces. A line break matters twice over — the
 * voice reads one line per line of input.
 */
function cleanText(raw, max) {
  if (typeof raw !== 'string') return '';
  // Cut first: nobody gets a long regex run out of a huge string.
  const s = raw
    .slice(0, max * 8)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].slice(0, max).join('').trim();
}

/** A pit call the driver can be shown, or null for one that makes no sense. */
function cleanPitCall(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  if (!Number.isInteger(p.inLaps) || p.inLaps < 0 || p.inLaps > 50) return null;
  const asked = Array.isArray(p.jobs) ? p.jobs.slice(0, 20) : [];
  return {
    inLaps: p.inLaps,
    jobs: Object.keys(JOB_WORDS).filter((j) => asked.includes(j)),
    note: cleanText(p.note, NOTE_MAX),
  };
}

function boxWords(inLaps) {
  if (inLaps === 0) return 'Box this lap';
  return `Box in ${inLaps} lap${inLaps === 1 ? '' : 's'}`;
}

/** What the engineer says: "Box in 3 laps. Energy, tyres, repair." */
function pitCallSpeech(call) {
  const jobs = call.jobs.map((j) => JOB_WORDS[j]).join(', ');
  const parts = [`${boxWords(call.inLaps)}.`];
  if (jobs) parts.push(`${jobs[0].toUpperCase()}${jobs.slice(1)}.`);
  if (call.note) parts.push(/[.!?]$/.test(call.note) ? call.note : `${call.note}.`);
  return parts.join(' ');
}

/** The same call as one line on screen, without who it is from. */
function pitCallLine(call) {
  const jobs = call.jobs.map((j) => JOB_WORDS[j]).join(', ');
  return [boxWords(call.inLaps), jobs, call.note].filter(Boolean).join(' · ');
}

/** How long to leave between the last pc_sync and the next one. */
function syncDelay({ fast, fails, missing }) {
  if (missing) return MISSING_RETRY_MS;
  const base = fast ? FAST_MS : IDLE_MS;
  if (!fails) return base;
  return Math.min(fast ? BACKOFF_FAST_MAX_MS : BACKOFF_MAX_MS, base * 2 ** Math.min(fails, 10));
}

/** Did the server say it has no such function (migration not applied)? */
function isMissingRpc(res) {
  if (!res || res.ok) return false;
  return res.status === 404 || /PGRST202|could not find the function/i.test(String(res.error || ''));
}

/** The state pc_sync stores: known keys only, every string short. */
function cleanState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {
    simRunning: s.simRunning === true,
    onTrack: s.onTrack === true,
    overlaysOn: s.overlaysOn === true,
  };
  for (const k of ['appVersion', 'channel', 'sim', 'sessionType', 'track', 'car', 'carClass']) {
    const v = cleanText(s[k], 80);
    if (v) out[k] = v;
  }
  return out;
}

/** The handled-command memory as a small JSON file, read and written off the main thread. */
function fileStore(file) {
  return {
    async load() {
      try {
        const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        return Array.isArray(raw && raw.commands) ? raw.commands : [];
      } catch {
        return []; // absent or unreadable
      }
    },
    async save(commands) {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify({ commands }), 'utf8');
      await fs.promises.rename(tmp, file);
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  The service                                                               */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} deps
 * @param {object} deps.auth        electron/auth.js (rpc, stateForUi)
 * @param {string} deps.pcId        this install's uuid
 * @param {object} deps.store       fileStore() or a stand-in: load() / save()
 * @param {boolean} [deps.enabled]  the Settings switch
 * @param {() => object} deps.collect   what the PC is doing, from memory
 * @param {() => boolean} deps.isFast   on track here, or our car is live here
 * @param {() => string} deps.setupGate 'ready' | 'later' | a reason it cannot be done
 * @param {(id: string) => Promise<object>} deps.installSetup  the Setups tab's download
 * @param {{ isOn, start, stop, blocked }} deps.overlays  the panel's Start / Stop
 * @param {(n: {text: string, dwellMs: number}) => void} deps.notify  in-game notice
 * @param {(text: string, kind: string) => void} deps.speak
 * @param {(state: object) => void} deps.onChange  for the control panel
 * @param {(slug: string) => void} [deps.note]     usage counter
 * @param {() => number} [deps.now]
 */
function createCompanion(deps) {
  const { auth, pcId, store, collect, isFast, setupGate, installSetup, overlays } = deps;
  const now = deps.now || Date.now;

  let enabled = deps.enabled !== false;
  let closed = false;
  let timer = null;

  let syncing = false;
  let lastSyncAt = -Infinity;
  let fails = 0;
  let missing = false;
  /** Bumped when what is in flight stops being wanted: off, sign-out, quit. */
  let epoch = 0;
  let userId = null;

  /** id → { id, kind, uid, at, status?, result?, acked?, tries? }, oldest first. */
  const memory = new Map();
  let memoryReady = null;
  let saving = Promise.resolve();
  /** Ids being worked on, or waiting for the driver. */
  const active = new Set();
  /** Installs and Start/Stop run one at a time, in the order they were sent. */
  let work = Promise.resolve();

  /** On the panel, newest last. */
  let pitCalls = [];
  let messages = [];

  /** A sink that fails (a window going down) must not take the rest with it. */
  function quietly(fn, ...args) {
    try {
      return fn ? fn(...args) : undefined;
    } catch (err) {
      console.error('[companion]', err && err.message);
      return undefined;
    }
  }

  function currentUser() {
    const s = quietly(() => auth.stateForUi());
    return s && s.signedIn && s.user && s.user.id ? String(s.user.id) : null;
  }

  function stateForUi() {
    return {
      enabled,
      pitCalls: pitCalls.map(({ id, from, line, at }) => ({ id, from, line, at })),
      messages: messages.map(({ id, from, text, at }) => ({ id, from, text, at })),
    };
  }

  const changed = () => quietly(deps.onChange, stateForUi());

  /* ---- memory ---- */

  function loadMemory() {
    if (!memoryReady) {
      memoryReady = Promise.resolve()
        .then(() => store.load())
        .then((rows) => {
          for (const r of Array.isArray(rows) ? rows.slice(-MEMORY_MAX) : []) {
            if (r && isUuid(r.id) && !memory.has(r.id)) memory.set(r.id, { ...r });
          }
        })
        .catch(() => {});
    }
    return memoryReady;
  }

  function saveMemory() {
    for (const id of memory.keys()) {
      if (memory.size <= MEMORY_MAX) break;
      if (!active.has(id)) memory.delete(id);
    }
    // What is written is the record, not the working state (`sending`).
    const rows = [...memory.values()].map(({ id, kind, uid, at, status, result, acked, tries }) => ({
      id, kind, uid, at, status, result, acked, tries,
    }));
    saving = saving.then(() => store.save(rows)).catch(() => {}); // a read-only profile
    return saving;
  }

  /* ---- answers ---- */

  async function sendAck(entry) {
    if (entry.sending || entry.acked || entry.uid !== currentUser()) return null;
    entry.sending = true;
    let res = null;
    try {
      res = await auth.rpc('pc_command_ack', {
        p_id: entry.id,
        p_status: entry.status,
        p_result: entry.result || '',
      });
    } catch (err) {
      res = { ok: false, error: err && err.message };
    }
    entry.sending = false;
    entry.tries = (entry.tries || 0) + 1;
    // Any answer from the function itself settles it, "too late" included.
    if ((res && res.ok) || entry.tries >= ACK_TRIES) entry.acked = true;
    void saveMemory();
    return res;
  }

  function finish(entry, status, result) {
    entry.status = status;
    entry.result = cleanText(result, RESULT_MAX);
    entry.acked = false;
    entry.tries = 0;
    active.delete(entry.id);
    return sendAck(entry);
  }

  function flushAcks() {
    let n = 0;
    for (const e of memory.values()) {
      if (e.status && !e.acked && !e.sending && e.uid === userId && n++ < 5) void sendAck(e);
    }
  }

  /* ---- commands ---- */

  function fromName(cmd) {
    if (cmd.from_user && cmd.from_user === userId) return 'Your phone';
    return cleanText(cmd.from_name, NAME_MAX) || 'Your team';
  }

  /** Run on the queue: remembered on disk first, so it can never run twice. */
  function enqueue(entry, fn) {
    work = work.then(async () => {
      await saveMemory();
      let out;
      try {
        out = await fn();
      } catch (err) {
        console.error(`[companion] ${entry.kind} failed:`, err && err.message);
        out = { status: 'failed', result: 'Something went wrong on the PC. Try again.' };
      }
      if (out.status === 'done') quietly(deps.note, 'action:companion.command');
      await finish(entry, out.status, out.result);
    });
  }

  async function runInstall(setupId) {
    const res = (await installSetup(setupId)) || {};
    if (!res.ok) return { status: 'failed', result: res.error || 'The setup could not be downloaded.' };
    if (res.inGame) return { status: 'done', result: `In your custom setups as ${res.inGameName || 'the same name'}` };
    const why = /could not find your le mans ultimate folder/i.test(res.inGameError || '')
      ? 'Le Mans Ultimate was not found on this PC.'
      : 'It could not be put into the game.';
    return { status: 'failed', result: `${why}${res.entry ? ' It is in the Apex setup library instead.' : ''}` };
  }

  async function runOverlays(on) {
    if (overlays.isOn() === on) return { status: 'done', result: on ? 'Overlays were already on' : 'Overlays were already off' };
    if (on) {
      const blocked = overlays.blocked();
      if (blocked) return { status: 'failed', result: blocked };
      await overlays.start();
    } else {
      await overlays.stop();
    }
    if (overlays.isOn() !== on) {
      return { status: 'failed', result: `The overlays did not ${on ? 'start' : 'stop'}. Check Apex on the PC.` };
    }
    return { status: 'done', result: on ? 'Overlays on' : 'Overlays off' };
  }

  function showPitCall(entry, cmd, call) {
    const sender = cmd.from_user || 'self';
    // One live call per sender, as on the server: the new one replaces the old.
    const dropped = pitCalls.filter((c) => c.sender === sender);
    pitCalls = pitCalls.filter((c) => c.sender !== sender);
    const from = fromName(cmd);
    const line = pitCallLine(call);
    pitCalls.push({ id: entry.id, sender, from, line, at: now(), entry });
    while (pitCalls.length > PIT_CALLS_MAX) dropped.push(pitCalls.shift());
    for (const c of dropped) active.delete(c.id);
    void saveMemory();
    changed();
    quietly(deps.notify, { text: `${from}: ${line}`, dwellMs: 12000 });
    quietly(deps.speak, pitCallSpeech(call), 'pitCall');
  }

  function showMessage(entry, cmd, text) {
    const from = fromName(cmd);
    messages = [...messages, { id: entry.id, from, text, at: now() }].slice(-MESSAGES_MAX);
    changed();
    quietly(deps.notify, { text: `${from}: ${text}`, dwellMs: 10000 });
    quietly(deps.speak, `${from === 'Your phone' ? 'Message' : `From ${from}`}: ${text}`, 'teamMessage');
    void finish(entry, 'done', 'Shown on the PC');
  }

  function take(cmd) {
    if (!cmd || typeof cmd !== 'object' || !isUuid(cmd.id)) return;
    const { id } = cmd;
    const kind = typeof cmd.kind === 'string' ? cmd.kind : '';
    if (active.has(id)) return; // being done, or waiting for the driver
    const payload = cmd.payload && typeof cmd.payload === 'object' ? cmd.payload : {};

    const seen = memory.get(id);
    if (seen && seen.status) {
      // Done already; our answer never landed. Send it again, nothing else.
      if (seen.acked) {
        seen.acked = false;
        seen.tries = 0;
      }
      void sendAck(seen);
      return;
    }
    if (seen && kind !== 'pit_call') {
      void finish(seen, 'failed', 'Apex closed before this finished. Send it again.');
      return;
    }

    // Not now, but later (on track, no sim picked yet): leave it with the
    // server, which offers it again within a minute.
    let gate = 'ready';
    if (kind === 'setup_install') {
      gate = setupGate();
      if (gate === 'later') return;
    }

    const entry = { id, kind: cleanText(kind, 24), uid: userId, at: now() };
    memory.set(id, entry);
    active.add(id);
    const refuse = (why) => void finish(entry, 'failed', why);

    if (kind === 'setup_install') {
      if (!isUuid(payload.setupId)) return refuse('That setup could not be read.');
      if (gate !== 'ready') return refuse(gate);
      enqueue(entry, () => runInstall(payload.setupId));
    } else if (kind === 'overlays') {
      if (typeof payload.on !== 'boolean') return refuse('That request could not be read.');
      enqueue(entry, () => runOverlays(payload.on));
    } else if (kind === 'pit_call') {
      const call = cleanPitCall(payload);
      if (!call) return refuse('That pit call could not be read.');
      showPitCall(entry, cmd, call);
    } else if (kind === 'message') {
      const text = cleanText(payload.text, TEXT_MAX);
      if (!text) return refuse('That message was empty.');
      showMessage(entry, cmd, text);
    } else {
      refuse('Update Apex on this PC to use this.');
    }
  }

  /**
   * The driver's answer, from the panel or a bound button. No id = the newest
   * call waiting.
   */
  async function answer(id, status) {
    if (status !== 'confirmed' && status !== 'declined') return { ok: false, error: 'bad answer' };
    prune();
    const call = id ? pitCalls.find((c) => c.id === id) : pitCalls[pitCalls.length - 1];
    if (!call) return { ok: false, error: 'no pit call is waiting' };
    pitCalls = pitCalls.filter((c) => c !== call);
    changed();
    quietly(deps.note, 'action:companion.pit-call');
    const res = await finish(call.entry, status, '');
    if (res && res.ok && res.body && res.body.ok === false) {
      return { ok: false, error: 'that pit call had already ended' };
    }
    return { ok: true, line: call.line, sent: !!(res && res.ok) };
  }

  function dismiss(id) {
    messages = messages.filter((m) => m.id !== id);
    changed();
    return { ok: true };
  }

  /** Take down what has outlived its contract lifetime. */
  function prune() {
    const t = now();
    const deadCalls = pitCalls.filter((c) => t - c.at >= PIT_CALL_MS);
    const liveMessages = messages.filter((m) => t - m.at < MESSAGE_MS);
    if (!deadCalls.length && liveMessages.length === messages.length) return;
    for (const c of deadCalls) active.delete(c.id);
    pitCalls = pitCalls.filter((c) => !deadCalls.includes(c));
    messages = liveMessages;
    changed();
  }

  function clearScreen() {
    if (!pitCalls.length && !messages.length) return;
    for (const c of pitCalls) active.delete(c.id);
    pitCalls = [];
    messages = [];
    changed();
  }

  /* ---- the loop ---- */

  async function sync() {
    if (syncing) return;
    syncing = true;
    lastSyncAt = now();
    const mine = epoch;
    try {
      await loadMemory();
      if (mine !== epoch) return;
      const res = await auth.rpc('pc_sync', { p_pc_id: pcId, p_state: cleanState(collect()) });
      if (mine !== epoch) return;
      if (res && res.signedOut) return; // a state, not a failure
      if (!res || !res.ok || !res.body || res.body.ok === false) {
        missing = isMissingRpc(res);
        fails++;
        return;
      }
      fails = 0;
      missing = false;
      const commands = Array.isArray(res.body.commands) ? res.body.commands.slice(0, COMMANDS_MAX) : [];
      // Oldest first, so an Off sent after an On is what sticks.
      commands.sort((a, b) => (Date.parse(a && a.created_at) || 0) - (Date.parse(b && b.created_at) || 0));
      for (const cmd of commands) quietly(take, cmd);
      flushAcks();
    } catch (err) {
      fails++;
      console.error('[companion] sync failed:', err && err.message);
    } finally {
      syncing = false;
    }
  }

  /** Every 3 s. Returns the sync it started, for the tests. */
  function tick() {
    if (closed || !enabled) return undefined;
    prune();
    const uid = currentUser();
    if (uid !== userId) {
      // Signed in, out, or as somebody else: nothing of the last account stays.
      epoch++;
      userId = uid;
      clearScreen();
      fails = 0;
      missing = false;
      lastSyncAt = -Infinity;
    }
    if (!uid || syncing) return undefined;
    const fast = !!quietly(isFast);
    if (now() - lastSyncAt < syncDelay({ fast, fails, missing }) - SLACK_MS) return undefined;
    return sync();
  }

  /** Best effort: tell the server this PC is going. Never waited for. */
  async function sayClosing() {
    if (missing || !currentUser()) return;
    try {
      await auth.rpc('pc_sync', { p_pc_id: pcId, p_state: { ...cleanState(collect()), closing: true } });
    } catch {
      /* it reads as offline in 75 s anyway */
    }
  }

  function setEnabled(on) {
    const want = on !== false;
    if (want === enabled) return;
    enabled = want;
    epoch++;
    lastSyncAt = -Infinity;
    fails = 0;
    if (!want) {
      void sayClosing();
      clearScreen();
    }
    changed();
    if (want) void tick();
  }

  function start() {
    if (timer || closed) return;
    timer = setInterval(() => void tick(), TICK_MS);
    if (timer.unref) timer.unref();
    void tick();
  }

  function shutdown() {
    if (closed) return;
    closed = true;
    epoch++;
    if (timer) clearInterval(timer);
    timer = null;
    if (enabled) void sayClosing();
  }

  return {
    start,
    shutdown,
    tick,
    setEnabled,
    answer,
    dismiss,
    stateForUi,
    /** For the tests: every queued job and disk write has finished. */
    settled: async () => {
      await work;
      await saving;
    },
  };
}

module.exports = {
  createCompanion,
  fileStore,
  // Pure, for scripts/test-companion.js.
  isUuid,
  cleanText,
  cleanPitCall,
  cleanState,
  pitCallSpeech,
  pitCallLine,
  syncDelay,
  isMissingRpc,
  IDLE_MS,
  FAST_MS,
  MISSING_RETRY_MS,
  MEMORY_MAX,
};
