/**
 * electron/wheel.js — the Wheel tab's main-process half: MyFFB as a child.
 * -----------------------------------------------------------------------------
 * MyFFB.exe (repo Lilybankai/lmuffb) builds force feedback from LMU telemetry
 * at ~1 kHz and drives the wheelbase. It is LMU ONLY (Carl, 2026-12-17):
 * MyFFB 1.2.0 reads nothing else, and holds the wheel only while LMU runs (or
 * for a calibrate / test pulse), so other games' own force feedback works
 * with Apex open. Apex still holds MyFFB's "FFB enabled" switch off unless
 * MyFFB says the game is LMU or none (enforceLmuOnly, below): belt and braces
 * against an older MyFFB that could read iRacing.
 * Apex runs it with `--apex`: no window, NDJSON commands on its stdin, NDJSON events on its stdout. The whole
 * contract is docs/wheel-contract.md; this file is section 6 of it.
 *
 * What lives here, so main.js only has to wire it in:
 *
 *   - the gate (`wheelOnThisChannel`: every channel since 1.3.27) and the one
 *     Apex setting (`wheel: { enabled }`), normalised like every other setting;
 *   - the LMU-only guard: MyFFB's forces are held off whenever it reports
 *     any game but LMU (or none), and calibrate / test pulse are refused there
 *     (never triggers with MyFFB 1.2.0, which reports only those two);
 *   - finding the exe (APEX_MYFFB_EXE, then the packaged resources, then the
 *     dev staging folder);
 *   - spawning it hidden, reading its stdout line by line (a line can arrive
 *     in pieces, and two can arrive in one chunk), keeping the last hello /
 *     settings / status / wheels for the tab;
 *   - restarting it when it crashes, with a ladder of waits, and giving up
 *     when it keeps crashing;
 *   - stopping it: `quit`, then a kill if it has not gone in 2 s — and before
 *     the app quits, because the installer cannot replace a running MyFFB.exe;
 *   - the IPC the tab talks to, with every renderer input allow-listed.
 *
 * Nothing here may block the main thread. Apex has frozen on main twice from
 * exactly this kind of work (a sync reg.exe spawn under readLmuKeybinds, and
 * DirectInput EnumDevices behind a dead USB HID). All device work is MyFFB's;
 * this side only spawns, writes lines and parses lines. The status stream is
 * 10 Hz from MyFFB and the pushes to the renderer are throttled to the same.
 *
 * Electron is optional: everything takes an injected `app`, `spawn` and
 * timing so scripts/test-wheel.js can drive it from plain Node against a fake
 * MyFFB (scripts/fixtures/fake-myffb.js).
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const profilesLib = require('./wheel-profiles');

/* -------------------------------------------------------------------------- */
/*  Gate and setting                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Whether the Wheel tab is offered. It was beta-only (1.3.18-beta.4 →
 * 1.3.27-beta.9, the panel's `followingBeta`); since stable 1.3.27 it is on
 * every channel (Carl, 2026-12-17), LMU only. The sign-in + entitlement rule
 * (`allowed`, below) still applies. Kept as a function, with the version
 * argument main passes, so a later re-gate is one line.
 */
// eslint-disable-next-line no-unused-vars
function wheelOnThisChannel(settings, runningVersion) {
  return !!settings && typeof settings === 'object';
}

/**
 * The games MyFFB may send forces in. MyFFB 1.2.0 reads LMU only and reports
 * just 'lmu' or 'none'; MyFFB before it also read iRacing (and checked it
 * first). This is Apex's side of "LMU only", kept as belt and braces: its
 * `status.game` must be one of these or the FFB switch is held off. 'none' is
 * allowed because no game means no game forces (and MyFFB has let go of the
 * wheel), and it is where a driver calibrates. Anything else — 'iracing' from
 * an older MyFFB, or a game a newer one learns — is refused.
 */
const FFB_GAMES = Object.freeze(['lmu', 'none']);

/** Whether MyFFB may have its forces on with this status. */
function ffbAllowedFor(status) {
  return !!status && typeof status === 'object' && FFB_GAMES.includes(status.game);
}

/**
 * The Apex-side wheel settings: the switch, and the named profiles (copies of
 * MyFFB's feel settings, one per game — electron/wheel-profiles.js). The live
 * settings themselves are MyFFB's, in myffb.ini.
 */
function normalizeWheel(stored) {
  const src = stored && typeof stored === 'object' ? stored : {};
  return {
    enabled: src.enabled === true,
    profiles: profilesLib.normalizeProfiles(src.profiles, SETTING_SPECS, validateSetting),
  };
}

/* -------------------------------------------------------------------------- */
/*  What the renderer may send (contract sections 2 and 4)                    */
/* -------------------------------------------------------------------------- */

/**
 * Every setting key from contract §4, with the type MyFFB stores. Float ranges
 * are MyFFB's own `kSliders` table (lmuffb src/main.cpp): a value outside them
 * is a renderer bug, and masterLimit is the output safety cap, so it is refused
 * rather than forwarded. MyFFB may clamp as well; this is the first fence.
 */
const SETTING_SPECS = Object.freeze({
  ffbGain: { type: 'number', min: 0, max: 2 },
  dynamicDamping: { type: 'number', min: 0, max: 1 },
  minimumDamper: { type: 'number', min: 0, max: 1 },
  damperGain: { type: 'number', min: 0, max: 1 },
  curbs: { type: 'number', min: 0, max: 2 },
  road: { type: 'number', min: 0, max: 2 },
  slips: { type: 'number', min: 0, max: 2 },
  abs: { type: 'number', min: 0, max: 2 },
  audio: { type: 'number', min: 0, max: 2 },
  refTorqueNm: { type: 'number', min: 3, max: 60 },
  smoothingMs: { type: 'number', min: 0, max: 30 },
  centerBoost: { type: 'number', min: 0, max: 0.3 },
  prediction: { type: 'number', min: 0, max: 1 },
  hsDamping: { type: 'number', min: 0, max: 1 },
  lowSpeedDamping: { type: 'number', min: 0, max: 1 },
  parkingForce: { type: 'number', min: 0, max: 1 },
  masterLimit: { type: 'number', min: 0, max: 1 },
  useGameFfb: { type: 'boolean' },
  invert: { type: 'boolean' },
  vjoyPassthrough: { type: 'boolean' },
  vjoyId: { type: 'int', min: 1, max: 16 },
  oversteerCue: { type: 'number', min: 0, max: 2 },
  understeer: { type: 'number', min: 0, max: 1 },
  lockups: { type: 'number', min: 0, max: 2 },
  wheelspin: { type: 'number', min: 0, max: 2 },
  surfaceFx: { type: 'number', min: 0, max: 2 },
  impacts: { type: 'number', min: 0, max: 2 },
  autoStrength: { type: 'boolean' },
  wobbleGuard: { type: 'boolean' },
  autoUndersteer: { type: 'boolean' },
  autoOversteer: { type: 'boolean' },
  autoRotation: { type: 'boolean' },
  baseRotation: { type: 'number', min: 180, max: 1080 },
  rotGT: { type: 'number', min: 180, max: 1080 },
  rotProto: { type: 'number', min: 180, max: 1080 },
  softLock: { type: 'number', min: 0, max: 1 },
  dirSign: { type: 'int', min: -1, max: 1 },
  // Added to MyFFB after the v1 contract. MyFFB's iRacing-only keys
  // (refTorqueIrNm, irTorqueSign, irLead, irDetail) are deliberately absent:
  // the Wheel tab is LMU only since 1.3.27, so Apex never writes them.
  lmuSpikeLimiter: { type: 'number', min: 0, max: 1 },
  deviceGuid: { type: 'string', maxLength: 128 },
  deviceMatch: { type: 'string', maxLength: 128 },
});

/** Slider values arrive as floats from a range input; forgive rounding dust. */
const RANGE_EPSILON = 1e-6;

/**
 * The commands the tab may send, and how each one's args are checked. `quit`
 * is deliberately absent: stopping MyFFB is the enabled switch's job, and a
 * renderer-sent quit would leave the service thinking MyFFB crashed.
 * `enable` is the live "FFB on" switch (contract §2), not Apex's wheel.enabled.
 */
const COMMANDS = Object.freeze({
  calibrate: () => ({}),
  testPulse: () => ({}),
  forgetCar: () => ({}),
  listWheels: () => ({}),
  reconnect: () => ({}),
  record: (args) => {
    const seconds = args && args.seconds;
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0 || seconds > 600) {
      throw new Error('wheel: record needs { seconds } between 0 and 600');
    }
    return { seconds };
  },
  enable: (args) => {
    const on = args && args.on;
    if (typeof on !== 'boolean') throw new Error('wheel: enable needs { on: true|false }');
    return { on };
  },
});

/** A `set` from the renderer, checked against §4. Returns the clean value or throws. */
function validateSetting(key, value) {
  if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(SETTING_SPECS, key)) {
    throw new Error(`wheel: unknown setting "${String(key).slice(0, 40)}"`);
  }
  const spec = SETTING_SPECS[key];
  if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(`wheel: ${key} must be true or false`);
    return value;
  }
  if (spec.type === 'string') {
    if (typeof value !== 'string' || value.length > spec.maxLength || /[\u0000-\u001f]/.test(value)) {
      throw new Error(`wheel: ${key} must be a short string`);
    }
    return value;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`wheel: ${key} must be a number`);
  }
  if (spec.type === 'int' && !Number.isInteger(value)) {
    throw new Error(`wheel: ${key} must be a whole number`);
  }
  if (value < spec.min - RANGE_EPSILON || value > spec.max + RANGE_EPSILON) {
    throw new Error(`wheel: ${key} must be between ${spec.min} and ${spec.max}`);
  }
  return Math.min(spec.max, Math.max(spec.min, value));
}

/** A `command` from the renderer: the message to send, or throws. */
function validateCommand(name, args) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(COMMANDS, name)) {
    throw new Error(`wheel: unknown command "${String(name).slice(0, 40)}"`);
  }
  return { type: name, ...COMMANDS[name](args) };
}

/* -------------------------------------------------------------------------- */
/*  Finding MyFFB.exe                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Where MyFFB.exe may be, in order: the APEX_MYFFB_EXE override (dev, or a
 * tester pointed at a fresh build), the installer's copy in resources/wheel,
 * and in dev the folder scripts/stage-bundled.js fills.
 */
function exeCandidates({ env = process.env, isPackaged = false, resourcesPath = '', repoRoot } = {}) {
  const out = [];
  if (env && typeof env.APEX_MYFFB_EXE === 'string' && env.APEX_MYFFB_EXE.trim()) {
    out.push(env.APEX_MYFFB_EXE.trim());
  }
  if (isPackaged && resourcesPath) out.push(path.join(resourcesPath, 'wheel', 'MyFFB.exe'));
  if (!isPackaged) {
    out.push(path.join(repoRoot || path.join(__dirname, '..'), 'build', 'bundled', 'wheel', 'MyFFB.exe'));
  }
  return out;
}

/** The first candidate that exists, or null. One stat per candidate; no scan. */
function resolveExe(opts, exists = fs.existsSync) {
  for (const p of exeCandidates(opts)) {
    try {
      if (exists(p)) return p;
    } catch {
      /* unreadable path: try the next */
    }
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*  LMU's controller binds (read-only)                                        */
/* -------------------------------------------------------------------------- */

/**
 * LMU keeps its controller binds in `<LMU>\UserData\player\direct input.json`:
 * `Devices` keyed "<product name>-<hash>", each with `"Force Feedback":
 * { "Enabled", "Steering effects strength", … }`, `"product guid"` and
 * `"product name"`; and `Input` mapping LMU's function names to
 * `{ device: "<key>", id }`. Steering is two functions, "Steer Left" and
 * "Steer Right".
 *
 * The Wheel tab reads it to warn about the three setups a tester hit:
 * steering not on vJoy, LMU's own force feedback still on for the real wheel
 * (LMU and MyFFB then fight over it), and stale vJoy entries left from
 * reconfiguring vJoy. Apex NEVER writes this file: LMU owns it, and rewrites
 * it whenever its Controls screen is saved.
 */
const LMU_CONTROLS_FILE = 'direct input.json';
const LMU_CONTROLS_MAX_BYTES = 4 * 1024 * 1024;
/** vJoy's product guid: VID 1234, PID BEAD. */
const VJOY_PRODUCT_PREFIX = '{BEAD1234-';

function lmuDeviceIsVjoy(key, d) {
  const product = typeof d['product guid'] === 'string' ? d['product guid'].toUpperCase() : '';
  if (product.startsWith(VJOY_PRODUCT_PREFIX)) return true;
  return /vjoy/i.test([key, d['product name'], d['instance name']].filter((s) => typeof s === 'string').join(' '));
}

/**
 * The parts of LMU's controller file the checks need, and nothing else (the
 * renderer gets this, not the file). Tolerates any field missing.
 */
function summariseLmuControls(json) {
  const devicesIn = json && typeof json === 'object' && json.Devices && typeof json.Devices === 'object' ? json.Devices : {};
  const devices = [];
  for (const [key, d] of Object.entries(devicesIn)) {
    if (!d || typeof d !== 'object') continue;
    const fb = d['Force Feedback'] && typeof d['Force Feedback'] === 'object' ? d['Force Feedback'] : null;
    const strength = fb && typeof fb['Steering effects strength'] === 'number' ? fb['Steering effects strength'] : null;
    devices.push({
      key: String(key).slice(0, 200),
      name: String(d['product name'] || d['instance name'] || String(key).replace(/-[0-9A-F]{8,}$/i, '')).slice(0, 120),
      product: typeof d['product guid'] === 'string' ? d['product guid'].toUpperCase().slice(0, 40) : '',
      type: typeof d.Type === 'string' ? d.Type.slice(0, 40) : '',
      ffb: fb && typeof fb.Enabled === 'boolean' ? fb.Enabled : null,
      strength,
      vjoy: lmuDeviceIsVjoy(key, d),
    });
  }
  const input = json && typeof json === 'object' && json.Input && typeof json.Input === 'object' ? json.Input : {};
  const bound = (fn) => {
    const b = input[fn];
    return b && typeof b === 'object' && typeof b.device === 'string' && b.device ? b.device.slice(0, 200) : null;
  };
  return { devices, steer: { left: bound('Steer Left'), right: bound('Steer Right') } };
}

/**
 * Read and summarise `<playerDir>\direct input.json`. Async and read-only;
 * `{ found: false }` for a missing, oversized or unparseable file (LMU may be
 * mid-write), never a throw.
 */
async function readLmuControls(playerDir, readFile) {
  const file = path.join(playerDir, LMU_CONTROLS_FILE);
  const read = typeof readFile === 'function' ? readFile : (p) => fs.promises.readFile(p, 'utf8');
  let text;
  try {
    text = await read(file);
  } catch {
    return { found: false, reason: 'no-file', path: file };
  }
  if (typeof text !== 'string' || text.length > LMU_CONTROLS_MAX_BYTES) return { found: false, reason: 'unreadable', path: file };
  let json;
  try {
    json = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    return { found: false, reason: 'unreadable', path: file };
  }
  return { found: true, path: file, ...summariseLmuControls(json) };
}

/* -------------------------------------------------------------------------- */
/*  The service                                                               */
/* -------------------------------------------------------------------------- */

const DEFAULTS = Object.freeze({
  /** Waits before restart 1, 2, 3, … (the last repeats). Contract §6. */
  backoffMs: [2000, 10000, 30000],
  /** This many crashes inside crashWindowMs and MyFFB stays stopped. */
  maxCrashes: 3,
  crashWindowMs: 10 * 60 * 1000,
  /** After `quit`, how long MyFFB gets before it is killed. */
  killAfterMs: 2000,
  /** While waiting on LMU to close (see lmuWatch), how often to look. */
  lmuWatchMs: 3000,
  /** Renderer pushes: at most one per this many ms (10 Hz). */
  pushIntervalMs: 100,
  /** A stdout line longer than this is junk; drop it rather than grow forever. */
  maxLineBytes: 1 << 20,
  /** Slider edits captured into the profile in use are written this long after the last one. */
  profileSaveMs: 800,
  /**
   * A `calibrate` with no `calibration` back by then ends as error "timeout".
   * MyFFB pushes for 0.4 s and gives up itself after 3 s; this is the
   * backstop for a MyFFB that never answers at all.
   */
  calibrateTimeoutMs: 4500,
});

/**
 * Whether "Le Mans Ultimate.exe" is running. Async, hidden, never on the main
 * thread's clock: tasklist in a child (lmuBinder's isLmuRunning blocks —
 * not allowed here, see "Nothing here may block the main thread"). Null when
 * it cannot tell; callers treat that as "not running" (the old behaviour).
 */
function lmuRunningDefault() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    try {
      childProcess.execFile(
        'tasklist',
        ['/FI', 'IMAGENAME eq Le Mans Ultimate.exe', '/NH', '/FO', 'CSV'],
        { windowsHide: true, timeout: 5000 },
        (err, stdout) => resolve(err ? null : /"Le Mans Ultimate\.exe"/i.test(String(stdout || ''))),
      );
    } catch {
      resolve(null);
    }
  });
}

/** Exit code MyFFB uses when another copy holds its mutex (contract §1). */
const EXIT_ALREADY_RUNNING = 3;

/**
 * @param {object} opts
 * @param {object} [opts.app]            Electron's app (getPath, getVersion, isPackaged); lazily required
 * @param {Function} [opts.spawn]        child_process.spawn stand-in (tests)
 * @param {() => object} opts.loadSettings
 * @param {(s: object) => void} opts.saveSettings
 * @param {(state: object) => void} [opts.onState]   push to the renderer (already throttled)
 * @param {(line: string) => void} [opts.log]
 * @param {string} [opts.resourcesPath]  process.resourcesPath when packaged
 * @param {object} [opts.env]            environment for exe lookup + the child
 * @param {Function} [opts.exists]       fs.existsSync stand-in
 * @param {object} [opts.timing]         overrides for DEFAULTS (tests use short waits)
 * @param {() => Promise<string|null>} [opts.lmuPlayerDir]  `<LMU>\UserData\player`, for lmuControls()
 * @param {Function} [opts.readFile]     async (path) => text stand-in (tests)
 * @param {(ev: {name: string, game: string|null, auto: boolean}) => void} [opts.onProfileLoaded]
 *        a profile was put on the wheel (main shows it in game)
 * @param {() => Promise<boolean|null>} [opts.isLmuRunning]  stand-in for tests
 */
function createWheelService(opts) {
  const o = opts || {};
  const timing = { ...DEFAULTS, ...(o.timing || {}) };
  const spawnFn = o.spawn || childProcess.spawn;
  const log = typeof o.log === 'function' ? o.log : (line) => console.log(line);
  const env = o.env || process.env;
  const exists = o.exists || fs.existsSync;
  const isLmuRunning = typeof o.isLmuRunning === 'function' ? o.isLmuRunning : lmuRunningDefault;
  // Whether this account may use the app at all (signed in + entitled). MyFFB
  // must gate with the app like the overlay server does, or an unentitled
  // install would keep force feedback by simply never signing in.
  const allowedFn = typeof o.allowed === 'function' ? o.allowed : () => true;
  const allowed = () => {
    try {
      return allowedFn() === true;
    } catch {
      return false;
    }
  };
  let appRef = o.app || null;
  const app = () => {
    if (!appRef) appRef = require('electron').app;
    return appRef;
  };
  const version = () => {
    try {
      return app().getVersion();
    } catch {
      return '';
    }
  };

  /* ---- what the tab sees ---- */
  const last = {
    hello: null,
    settings: null,
    status: null,
    wheels: null,
    calibration: null,
    recorded: null,
  };
  let state = 'off';
  let lastError = null;
  let available = false;
  let enabled = false;
  // Every calibration result the tab sees carries a `seq`, so two identical
  // results in a row (a second "didn't move") are still two results.
  let calibSeq = 0;
  let calibTimer = null; // set while a `calibrate` waits for its answer

  /* ---- profiles (electron/wheel-profiles.js) ---- */
  // The working copy of settings.wheel.profiles. Loaded on first use, written
  // back through saveSettings; slider captures are batched (profileSaveMs).
  let profiles = null;
  let profileSaveTimer = null;
  let lastLoaded = null; // { id, name, game, auto, at } — the tab's "loaded …" line
  let lastRealGame = null; // the last game MyFFB saw (not "none"), this run

  /* ---- the LMU-only guard ---- */
  // The driver's own "FFB enabled" (contract §2 `enable`, never persisted by
  // MyFFB, true at every start). What MyFFB is told is this AND the game
  // being LMU or none: see enforceLmuOnly.
  let ffbWanted = true;
  // The game MyFFB is in that Apex refuses to drive ('iracing'), or null.
  let refusedGame = null;
  let settingsFresh = false; // last.settings came from the MyFFB running now

  /* ---- never change hands mid-session (testers, 2026-12-22) ---- */
  // LMU sets up force feedback on the wheel once, when it starts. Taking the
  // wheel from it mid-session cut LMU's own force feedback, and switching
  // MyFFB off again did not bring it back: only an LMU restart did. So:
  //   - switching ON while LMU runs waits for LMU to close (waitLmu), unless
  //     the driver presses "Take over now" knowing the cost;
  //   - switching OFF while LMU runs stops MyFFB at once (the driver's call),
  //     and the tab says LMU needs a restart for its own force feedback
  //     (lmuRestartNeeded) until LMU has closed.
  let waitLmu = false;
  let lmuRestartNeeded = false;
  let lmuWatchTimer = null;
  let lmuChecking = false; // the off -> on LMU check is in flight
  let switchGen = 0; // bumps on every setEnabled, so a stale LMU check is dropped

  /** End the calibration in flight with this result (MyFFB's, or ours). */
  function settleCalibration(msg) {
    if (calibTimer) {
      clearTimeout(calibTimer);
      calibTimer = null;
    }
    calibSeq += 1;
    last.calibration = { ...msg, type: 'calibration', seq: calibSeq };
    changed();
  }
  function calibrationFailed(error) {
    log(`[wheel] calibration ended without a result from MyFFB: ${error}`);
    settleCalibration({ ok: false, error });
  }

  /* ---- process bookkeeping ---- */
  let armed = false; // main has finished booting; before this, sync only records
  let child = null; // the live ChildProcess, if any
  let run = null; // per-spawn record: { child, requested, startedAt, killTimer, stopWaiters }
  let restartTimer = null;
  let respawnAfterStop = false; // switched back on while a stop was in flight
  let crashes = []; // timestamps of crashes inside the window
  let ladder = 0; // consecutive crashes, for the backoff wait
  let stderrTail = [];

  /* ---- throttled push ---- */
  let lastPushAt = 0;
  let pushTimer = null;
  function snapshot() {
    return {
      available,
      enabled,
      state,
      hello: last.hello,
      settings: last.settings,
      status: last.status,
      wheels: last.wheels,
      lastError,
      // Additive to contract §6: results the tab has to show and that are not
      // otherwise in the stream (a failed calibration, a finished recording).
      calibration: last.calibration,
      recorded: last.recorded,
      // Additive: the named profiles, without their values.
      profiles: profilesLib.publicView(getProfiles(), lastLoaded),
      // Additive (1.3.27): the game MyFFB is in that Apex holds its forces
      // off for ('iracing'), or null. The tab says so.
      heldFor: refusedGame,
      // Additive (1.3.31): switched on while LMU ran, so MyFFB waits for LMU
      // to close before it takes the wheel; and switched off while LMU ran,
      // so LMU needs a restart for its own force feedback.
      waitingForLmu: waitLmu && !lmuChecking,
      lmuRestartNeeded,
    };
  }
  function pushNow() {
    pushTimer = null;
    lastPushAt = Date.now();
    if (typeof o.onState !== 'function') return;
    try {
      o.onState(snapshot());
    } catch {
      /* a closed window is not the service's problem */
    }
  }
  /** Coalesce: the newest state always goes out, never more than 10 Hz. */
  function changed() {
    if (pushTimer) return;
    const wait = lastPushAt + timing.pushIntervalMs - Date.now();
    if (wait <= 0) pushNow();
    else pushTimer = setTimeout(pushNow, wait);
  }

  function setState(next, error) {
    if (error !== undefined) lastError = error;
    if (state === next && error === undefined) return;
    state = next;
    changed();
  }

  /* ---- writing to MyFFB ---- */
  function send(msg) {
    if (!child || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return false;
    try {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  /* ---- profiles ---- */
  function getProfiles() {
    if (!profiles) {
      try {
        profiles = normalizeWheel((o.loadSettings && o.loadSettings() || {}).wheel).profiles;
      } catch {
        profiles = profilesLib.normalizeProfiles(null, SETTING_SPECS, validateSetting);
      }
    }
    return profiles;
  }

  /** Write the working copy into Apex's settings now. */
  function persistProfiles() {
    if (profileSaveTimer) {
      clearTimeout(profileSaveTimer);
      profileSaveTimer = null;
    }
    if (!profiles || typeof o.loadSettings !== 'function' || typeof o.saveSettings !== 'function') return;
    try {
      const current = o.loadSettings();
      o.saveSettings({ ...current, wheel: { ...normalizeWheel(current.wheel), profiles } });
    } catch (err) {
      log(`[wheel] could not save wheel profiles: ${err.message}`);
    }
  }
  function persistSoon() {
    if (profileSaveTimer) return;
    profileSaveTimer = setTimeout(persistProfiles, timing.profileSaveMs);
    if (typeof profileSaveTimer.unref === 'function') profileSaveTimer.unref();
  }

  /** Push a profile's values to MyFFB: only the differences when we know its settings. */
  function applyValues(values) {
    if (!child) return 0;
    const msgs = profilesLib.setsFor(values, settingsFresh ? last.settings : null);
    for (const m of msgs) send(m);
    return msgs.length;
  }

  function useProfile(p, auto) {
    const ps = getProfiles();
    ps.active = p.id;
    if (p.game) ps.byGame[p.game] = p.id;
    applyValues(p.values);
    lastLoaded = { id: p.id, name: p.name, game: p.game, auto, at: Date.now() };
    persistProfiles();
    changed();
    if (typeof o.onProfileLoaded === 'function') {
      try {
        o.onProfileLoaded({ name: p.name, game: p.game, auto });
      } catch {
        /* a notice is never worth a throw */
      }
    }
  }

  /**
   * LMU has started (or MyFFB came up with it running): load the profile
   * tagged for LMU, if there is one. LMU is the only game a profile can be
   * tagged for since 1.3.27, so there is no other game's tune to put down.
   */
  function onGameArrived(game) {
    if (game !== 'lmu') return;
    const p = profilesLib.profileForGame(getProfiles(), game);
    if (!p) return;
    log(`[wheel] ${game} started: loading profile "${p.name}"`);
    useProfile(p, true);
  }

  /**
   * Apex's half of "the Wheel tab is LMU only" (MyFFB 1.2.0 is LMU only
   * itself; this guards against an older one that read iRacing). On every
   * status: forces may be on only when MyFFB says LMU (or no game) AND the
   * driver wants them; anything else gets `enable false`, re-sent until
   * MyFFB's own status agrees. A spawn starts held off (spawnNow), so a first
   * frame from another game never has forces.
   */
  function enforceLmuOnly(status) {
    const ok = ffbAllowedFor(status);
    const game = status && typeof status.game === 'string' ? status.game : null;
    const nextRefused = ok ? null : game || 'unknown';
    if (nextRefused !== refusedGame) {
      if (nextRefused) log(`[wheel] MyFFB reports game "${nextRefused}": force feedback held off (the Wheel tab is LMU only)`);
      else if (refusedGame) log('[wheel] back to LMU / no game: force feedback released');
      refusedGame = nextRefused;
      changed();
    }
    const on = ok && ffbWanted;
    if (!status || status.enabled !== on) send({ type: 'enable', on });
  }

  /** A `set` the driver made: the profile in use follows it. */
  function captureSet(key, value) {
    const ps = getProfiles();
    if (!ps.active || profilesLib.HARDWARE_KEYS.has(key)) return;
    const p = ps.list.find((x) => x.id === ps.active);
    if (!p) return;
    p.values[key] = value;
    p.updatedAt = Date.now();
    persistSoon();
  }

  /* ---- reading from MyFFB ---- */
  function onMessage(msg) {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;
    switch (msg.type) {
      case 'hello':
        last.hello = msg;
        if (msg.ok === true) {
          if (msg.protocol !== 1) log(`[wheel] MyFFB speaks protocol ${msg.protocol}, Apex expects 1`);
          if (state === 'starting') setState('running', null);
        } else {
          // already-running is confirmed by exit code 3; record the reason now.
          lastError = typeof msg.error === 'string' ? msg.error : 'MyFFB refused to start';
        }
        changed();
        break;
      case 'settings':
        if (msg.settings && typeof msg.settings === 'object') {
          last.settings = msg.settings;
          if (!settingsFresh) {
            settingsFresh = true;
            // MyFFB's first settings this run: put the profile in use back on
            // it (it was chosen while MyFFB was off, or myffb.ini was edited
            // elsewhere). Only differences are sent.
            const ps = getProfiles();
            const p = ps.list.find((x) => x.id === ps.active);
            if (p) applyValues(p.values);
          }
          changed();
        }
        break;
      case 'status':
        last.status = msg;
        enforceLmuOnly(msg);
        if (typeof msg.game === 'string' && msg.game && msg.game !== 'none' && msg.game !== lastRealGame) {
          // Only a change of game counts: the "none" blink of a reconnect, or
          // a pit exit, must not undo a profile picked by hand. Any game is
          // remembered (so LMU after an iRacing session loads LMU's profile
          // again), but only LMU loads one (onGameArrived).
          lastRealGame = msg.game;
          onGameArrived(msg.game);
        }
        changed();
        break;
      case 'wheels':
        last.wheels = Array.isArray(msg.list) ? msg.list : [];
        changed();
        break;
      case 'calibration':
        settleCalibration(msg);
        break;
      case 'recorded':
        last.recorded = typeof msg.path === 'string' ? msg.path : null;
        changed();
        break;
      case 'log':
        log(`[wheel] MyFFB ${msg.level || 'info'}: ${String(msg.msg || '').slice(0, 500)}`);
        break;
      default:
        break;
    }
  }

  /**
   * Line framing for a pipe. A chunk can end mid-line (the rest comes in the
   * next chunk) or carry several lines; only complete lines are parsed. A line
   * that never ends is dropped once it passes maxLineBytes.
   */
  function lineReader(onLine) {
    let buf = '';
    return {
      push(chunk) {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, '');
          buf = buf.slice(nl + 1);
          if (line.trim()) onLine(line);
        }
        if (buf.length > timing.maxLineBytes) buf = '';
      },
    };
  }

  /* ---- lifecycle ---- */
  function clearRestart() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function settingsDir() {
    return path.join(app().getPath('userData'), 'wheel');
  }

  function spawnNow() {
    clearRestart();
    if (child) return;
    let isPackaged = false;
    try {
      isPackaged = !!app().isPackaged;
    } catch {
      /* no Electron (tests) */
    }
    const exe = resolveExe(
      { env, isPackaged, resourcesPath: o.resourcesPath || process.resourcesPath || '', repoRoot: o.repoRoot },
      exists,
    );
    if (!exe) {
      setState('missing-exe', 'MyFFB.exe was not found');
      return;
    }
    let dir;
    try {
      dir = settingsDir();
      fs.mkdirSync(dir, { recursive: true });
    } catch (err) {
      setState('crashed', `cannot prepare the wheel settings folder: ${err.message}`);
      return;
    }

    let proc;
    try {
      proc = spawnFn(exe, ['--apex', '--settings-dir', dir], {
        cwd: path.dirname(exe),
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      onCrash(`could not start MyFFB: ${err.message}`);
      return;
    }
    child = proc;
    const me = { child: proc, requested: false, startedAt: Date.now(), killTimer: null, stopWaiters: [], done: false };
    run = me;
    stderrTail = [];
    last.hello = null;
    last.status = null;
    settingsFresh = false;
    lastRealGame = null;
    ffbWanted = true; // MyFFB's own switch starts on (contract §2)
    refusedGame = null;
    setState('starting', null);

    // A pipe error (EPIPE on a dying child) must never become an uncaught
    // exception in main.
    if (proc.stdin) proc.stdin.on('error', () => {});
    // Held off until MyFFB's first status names LMU (or no game): its own
    // switch starts on, and an older MyFFB could report iRacing (enforceLmuOnly).
    send({ type: 'enable', on: false });
    if (proc.stdout) {
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('error', () => {});
      const reader = lineReader((line) => {
        if (run !== me) return; // a late line from a child already replaced
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return; // not ours to understand; MyFFB's logging goes to stderr
        }
        onMessage(msg);
      });
      proc.stdout.on('data', (chunk) => reader.push(chunk));
    }
    if (proc.stderr) {
      proc.stderr.setEncoding('utf8');
      proc.stderr.on('error', () => {});
      const reader = lineReader((line) => {
        stderrTail.push(line.slice(0, 300));
        if (stderrTail.length > 5) stderrTail.shift();
        log(`[wheel] ${line.slice(0, 500)}`);
      });
      proc.stderr.on('data', (chunk) => reader.push(chunk));
    }

    // 'close' is the normal end (stdio drained, so a last hello is parsed
    // before the exit code is acted on). 'exit' arms a fallback in case a
    // grandchild keeps the pipes open; 'error' covers a spawn that failed.
    let exitFallback = null;
    const finish = (code, signal, spawnError) => {
      if (me.done) return;
      me.done = true;
      if (exitFallback) clearTimeout(exitFallback);
      onExit(me, code, signal, spawnError);
    };
    proc.on('close', (code, signal) => finish(code, signal));
    proc.on('exit', (code, signal) => {
      if (!me.done) exitFallback = setTimeout(() => finish(code, signal), 1000);
    });
    proc.on('error', (err) => {
      // After a successful spawn this is a kill/write failure: 'close' follows.
      if (proc.pid === undefined) finish(null, null, err);
    });
  }

  function onExit(me, code, signal, spawnError) {
    if (me.killTimer) clearTimeout(me.killTimer);
    if (run === me) {
      run = null;
      child = null;
    }
    const waiters = me.stopWaiters.splice(0);
    for (const w of waiters) w();
    // A calibration in flight has no MyFFB left to answer it.
    if (calibTimer) calibrationFailed('myffb-stopped');
    // Status is live data: a stale "sending forces" must not outlive the
    // process. hello / settings / wheels stay for the tab to show.
    if (last.status) {
      last.status = null;
      changed();
    }

    const ranMs = Date.now() - me.startedAt;
    if (me.requested) {
      log(`[wheel] MyFFB stopped (code ${code}${signal ? `, ${signal}` : ''})`);
      if (respawnAfterStop && wanted()) {
        respawnAfterStop = false;
        spawnNow(); // switched back on while it was stopping
      } else {
        respawnAfterStop = false;
        setState('off', null);
      }
      return;
    }
    if (code === EXIT_ALREADY_RUNNING) {
      log('[wheel] another MyFFB is already running; not starting ours');
      setState('already-running', 'MyFFB is already running (close the other copy, then switch Wheel on again)');
      return;
    }
    if (code === 0) {
      // Not a crash by the contract (exit 0 is MyFFB's normal end), but we did
      // not ask for it: say so and stay down rather than respawn in a loop.
      log('[wheel] MyFFB exited by itself (code 0)');
      setState('off', 'MyFFB stopped by itself');
      return;
    }
    if (ranMs >= timing.crashWindowMs) ladder = 0; // a long healthy run resets the ladder
    const tail = stderrTail.length ? ` — ${stderrTail[stderrTail.length - 1]}` : '';
    const why = spawnError
      ? `could not start MyFFB: ${spawnError.message}`
      : `MyFFB crashed (exit ${code === null ? signal || 'unknown' : code})${tail}`;
    onCrash(why);
  }

  /**
   * A crash: wait and restart, climbing the 2 s / 10 s / 30 s ladder — unless
   * this makes maxCrashes inside the window, in which case stay stopped and
   * say "crashed" until the driver switches Wheel on again.
   */
  function onCrash(why) {
    const now = Date.now();
    crashes = crashes.filter((t) => now - t < timing.crashWindowMs);
    crashes.push(now);
    log(`[wheel] ${why}`);
    if (crashes.length >= timing.maxCrashes) {
      log(`[wheel] ${crashes.length} crashes in ${Math.round(timing.crashWindowMs / 60000)} min; leaving MyFFB stopped`);
      setState('crashed', why);
      return;
    }
    const waitMs = timing.backoffMs[Math.min(ladder, timing.backoffMs.length - 1)];
    ladder += 1;
    setState('starting', `${why}; restarting in ${Math.round(waitMs / 100) / 10} s`);
    clearRestart();
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (wanted() && !child) spawnNow();
      else if (!wanted()) setState('off', null);
    }, waitMs);
  }

  /** Whether MyFFB should be running, by the last settings seen. */
  function wanted() {
    return armed && available && enabled && allowed() && !waitLmu;
  }

  /** Look for LMU every lmuWatchMs while something waits on it closing. */
  function lmuWatch() {
    if (lmuWatchTimer || (!waitLmu && !lmuRestartNeeded)) return;
    lmuWatchTimer = setTimeout(async () => {
      let up = null;
      try {
        up = await isLmuRunning();
      } catch {
        up = null;
      }
      lmuWatchTimer = null;
      if (up !== true) {
        if (waitLmu) log('[wheel] LMU has closed: MyFFB starts, and takes the wheel when LMU next starts');
        waitLmu = false;
        lmuRestartNeeded = false;
        changed();
        sync(o.loadSettings());
        return;
      }
      lmuWatch();
    }, timing.lmuWatchMs);
    lmuWatchTimer.unref?.();
  }
  function stopLmuWatch() {
    if (lmuWatchTimer) clearTimeout(lmuWatchTimer);
    lmuWatchTimer = null;
  }

  /**
   * Ask MyFFB to stop: `quit`, end of stdin (its own "Apex is gone" path),
   * then a kill if it is still there after killAfterMs. Resolves on exit.
   */
  function stopChild() {
    clearRestart();
    const me = run;
    if (!me || me.done) return Promise.resolve();
    return new Promise((resolve) => {
      me.stopWaiters.push(resolve);
      if (me.requested) return; // already stopping; just wait with the others
      me.requested = true;
      respawnAfterStop = false;
      send({ type: 'quit' });
      try {
        me.child.stdin.end();
      } catch {
        /* already closed */
      }
      me.killTimer = setTimeout(() => {
        if (me.done) return;
        log(`[wheel] MyFFB did not quit within ${timing.killAfterMs} ms; killing it`);
        try {
          me.child.kill();
        } catch {
          /* gone already */
        }
      }, timing.killAfterMs);
    });
  }

  /**
   * Bring the process in line with settings. Called on every settings save, so
   * it must be cheap and idempotent. `retry` (the driver switching Wheel on)
   * is the only thing that leaves crashed / already-running / missing-exe.
   */
  function sync(settings, { retry = false } = {}) {
    if (settings && typeof settings === 'object') {
      const nextAvailable = wheelOnThisChannel(settings, version());
      const nextEnabled = normalizeWheel(settings.wheel).enabled;
      if (nextAvailable !== available || nextEnabled !== enabled) {
        available = nextAvailable;
        enabled = nextEnabled;
        changed();
      }
    }
    if (!armed) return;
    if (waitLmu && !enabled) {
      waitLmu = false; // switched off again while waiting
      changed();
    }
    if (!wanted()) {
      clearRestart();
      crashes = [];
      ladder = 0;
      if (run) void stopChild();
      else if (state !== 'off') setState('off', null);
      return;
    }
    if (run && run.requested) {
      respawnAfterStop = true; // on again before the old one has gone
      return;
    }
    if (retry && ['crashed', 'already-running', 'missing-exe', 'off'].includes(state) && !run) {
      crashes = [];
      ladder = 0;
      spawnNow();
      return;
    }
    if (state === 'off' && !run && !restartTimer) spawnNow();
  }

  /* ---- public API ---- */
  const service = {
    /** Main finished booting: start honouring settings. */
    arm(settings) {
      armed = true;
      sync(settings || o.loadSettings());
    },
    sync: (settings) => sync(settings),
    getState: () => snapshot(),

    /** Persist wheel.enabled and start or stop MyFFB. Resolves to the state. */
    async setEnabled(on) {
      if (typeof on !== 'boolean') throw new Error('wheel: setEnabled needs true or false');
      const current = o.loadSettings();
      if (on && !wheelOnThisChannel(current, version())) {
        sync(current);
        return snapshot();
      }
      const wasOn = normalizeWheel(current.wheel).enabled;
      const hadMyffb = !!run;
      const gen = ++switchGen;
      // Off -> on: never take the wheel from a running LMU (see waitLmu). Held
      // while we look, so nothing spawns before the answer. "Try again" after
      // a crash (already on) is not this: that wheel was MyFFB's already.
      const checkOn = on && !wasOn && !hadMyffb;
      if (checkOn) {
        waitLmu = true;
        lmuChecking = true;
      }
      if (!on) waitLmu = false;
      const next = { ...current, wheel: { ...normalizeWheel(current.wheel), enabled: on } };
      // main's saveSettings calls sync too; the retry below is what lets a
      // driver recover from crashed / already-running by flipping the switch.
      o.saveSettings(next);
      sync(next, { retry: on });
      if (checkOn || (!on && wasOn && hadMyffb)) {
        let up = null;
        try {
          up = await isLmuRunning();
        } catch {
          up = null;
        }
        if (gen !== switchGen) return snapshot(); // flipped again meanwhile
        lmuChecking = false;
        if (checkOn) {
          if (up === true) {
            log('[wheel] switched on while LMU is running: MyFFB waits for LMU to close before it takes the wheel');
            changed();
            lmuWatch();
          } else {
            waitLmu = false;
            sync(o.loadSettings(), { retry: true });
          }
        } else if (up === true) {
          log('[wheel] switched off while LMU is running: LMU needs a restart for its own force feedback');
          lmuRestartNeeded = true;
          changed();
          lmuWatch();
        }
      }
      return snapshot();
    },

    /**
     * "Take over now": the driver accepts that LMU's own force feedback stays
     * off until LMU restarts, and wants MyFFB on the wheel this session.
     */
    async takeOverNow() {
      if (!waitLmu) return snapshot();
      switchGen += 1; // a check still in flight must not hold it again
      lmuChecking = false;
      log('[wheel] take over now: MyFFB takes the wheel from the running LMU');
      waitLmu = false;
      changed();
      sync(o.loadSettings(), { retry: true });
      return snapshot();
    },

    /** Forward one setting change. Throws on a bad key/value or no MyFFB. */
    async set(key, value) {
      const clean = validateSetting(key, value);
      if (!child) throw new Error('wheel: MyFFB is not running');
      if (!send({ type: 'set', key, value: clean })) throw new Error('wheel: MyFFB is not accepting input');
      captureSet(key, clean);
    },

    /**
     * Save MyFFB's current feel settings as a new profile, tagged for `game`
     * ('lmu' | null = loads only by hand). It becomes the one in
     * use, so later changes keep landing in it.
     */
    async profileSave(spec) {
      const name = profilesLib.cleanName(spec && spec.name);
      if (!name) throw new Error('wheel: a profile needs a name');
      if (!last.settings) throw new Error('wheel: switch force feedback on first, so there are settings to save');
      const ps = getProfiles();
      if (ps.list.length >= profilesLib.MAX_PROFILES) {
        throw new Error(`wheel: ${profilesLib.MAX_PROFILES} profiles is the most; delete one first`);
      }
      const p = {
        id: profilesLib.newId(),
        name,
        game: profilesLib.cleanGame(spec && spec.game),
        values: profilesLib.valuesFrom(last.settings, SETTING_SPECS, validateSetting),
        updatedAt: Date.now(),
      };
      ps.list.push(p);
      ps.active = p.id;
      if (p.game) ps.byGame[p.game] = p.id;
      lastLoaded = { id: p.id, name: p.name, game: p.game, auto: false, at: Date.now(), saved: true };
      persistProfiles();
      changed();
      return snapshot();
    },

    /** Load a profile onto the wheel (now, or as soon as MyFFB runs). */
    async profileUse(id) {
      const p = getProfiles().list.find((x) => x.id === id);
      if (!p) throw new Error('wheel: no such profile');
      useProfile(p, false);
      return snapshot();
    },

    /** Put the profile in use down: changes stop being saved into it. */
    async profileRelease() {
      const ps = getProfiles();
      ps.active = null;
      lastLoaded = null;
      persistProfiles();
      changed();
      return snapshot();
    },

    /** Rename or re-tag a profile. */
    async profileUpdate(id, patch) {
      const ps = getProfiles();
      const p = ps.list.find((x) => x.id === id);
      if (!p) throw new Error('wheel: no such profile');
      const q = patch && typeof patch === 'object' ? patch : {};
      if (q.name !== undefined) {
        const name = profilesLib.cleanName(q.name);
        if (!name) throw new Error('wheel: a profile needs a name');
        p.name = name;
      }
      if (q.game !== undefined) {
        const game = profilesLib.cleanGame(q.game);
        for (const g of profilesLib.GAMES) if (ps.byGame[g] === id && g !== game) delete ps.byGame[g];
        p.game = game;
        if (game) ps.byGame[game] = id;
      }
      if (lastLoaded && lastLoaded.id === id) lastLoaded = { ...lastLoaded, name: p.name, game: p.game };
      persistProfiles();
      changed();
      return snapshot();
    },

    /** Delete a profile. MyFFB keeps the settings it has; nothing is undone. */
    async profileDelete(id) {
      const ps = getProfiles();
      const i = ps.list.findIndex((x) => x.id === id);
      if (i < 0) throw new Error('wheel: no such profile');
      ps.list.splice(i, 1);
      if (ps.active === id) ps.active = null;
      for (const g of profilesLib.GAMES) if (ps.byGame[g] === id) delete ps.byGame[g];
      if (lastLoaded && lastLoaded.id === id) lastLoaded = null;
      persistProfiles();
      changed();
      return snapshot();
    },

    /** Forward one allow-listed command. Throws on a bad name/args or no MyFFB. */
    async command(name, args) {
      let msg = validateCommand(name, args);
      if (!child) throw new Error('wheel: MyFFB is not running');
      if (name === 'enable') {
        // The driver's switch; the LMU-only guard still has the last word.
        ffbWanted = msg.on;
        msg = { type: 'enable', on: msg.on && ffbAllowedFor(last.status) };
      } else if ((name === 'calibrate' || name === 'testPulse') && refusedGame) {
        // Both push the wheel. Not with another game holding it.
        throw new Error('wheel: force feedback is for LMU only; close the other game first');
      }
      if (!send(msg)) throw new Error('wheel: MyFFB is not accepting input');
      if (name === 'calibrate') {
        // Every calibrate ends in exactly one result the tab can see: MyFFB's,
        // or "timeout" / "myffb-stopped" from here.
        if (calibTimer) clearTimeout(calibTimer);
        calibTimer = setTimeout(() => {
          calibTimer = null;
          calibrationFailed('timeout');
        }, timing.calibrateTimeoutMs);
      }
    },

    /**
     * LMU's controller binds, read-only, for the Wheel tab's checks. Never
     * writes the file. `{ found: false }` whenever anything is missing.
     */
    async lmuControls() {
      let dir = null;
      try {
        dir = typeof o.lmuPlayerDir === 'function' ? await o.lmuPlayerDir() : null;
      } catch {
        dir = null;
      }
      if (!dir || typeof dir !== 'string') return { found: false, reason: 'no-lmu' };
      return readLmuControls(dir, o.readFile);
    },

    /**
     * Stop MyFFB now (quit, kill after the timeout); resolves once it has
     * exited. State goes to "off" — the next sync starts it again if the
     * settings still want it.
     */
    stop: () => stopChild(),
    isRunning: () => !!run && !run.done,

    /** The handlers from contract §6. */
    registerIpc(ipcMain) {
      ipcMain.handle('wheel:getState', () => snapshot());
      ipcMain.handle('wheel:setEnabled', (_evt, on) => service.setEnabled(on));
      ipcMain.handle('wheel:takeOverNow', () => service.takeOverNow());
      ipcMain.handle('wheel:set', (_evt, key, value) => service.set(key, value));
      ipcMain.handle('wheel:command', (_evt, name, args) => service.command(name, args));
      ipcMain.handle('wheel:lmuControls', () => service.lmuControls());
      ipcMain.handle('wheel:profileSave', (_evt, spec) => service.profileSave(spec));
      ipcMain.handle('wheel:profileUse', (_evt, id) => service.profileUse(id));
      ipcMain.handle('wheel:profileRelease', () => service.profileRelease());
      ipcMain.handle('wheel:profileUpdate', (_evt, id, patch) => service.profileUpdate(id, patch));
      ipcMain.handle('wheel:profileDelete', (_evt, id) => service.profileDelete(id));
    },

    /**
     * Stop MyFFB before the app goes. The quit is held (once) until MyFFB has
     * exited: on stdin EOF it zeroes the force itself, and the NSIS installer
     * of an update cannot replace resources\wheel\MyFFB.exe while it runs. The
     * hold is bounded by killAfterMs. will-quit is the backstop for a path
     * that skipped before-quit: it can only send quit and close stdin.
     */
    installQuitHooks(electronApp) {
      let released = false;
      electronApp.on('before-quit', (evt) => {
        armed = false;
        clearRestart();
        stopLmuWatch();
        if (profileSaveTimer) persistProfiles(); // a slider moved in the last moment
        if (released || !service.isRunning()) return;
        evt.preventDefault();
        released = true;
        void stopChild().then(() => electronApp.quit());
      });
      electronApp.on('will-quit', () => {
        armed = false;
        clearRestart();
        if (run && !run.done && !run.requested) {
          run.requested = true;
          send({ type: 'quit' });
          try {
            run.child.stdin.end();
          } catch {
            /* closed */
          }
        }
      });
    },
  };
  return service;
}

module.exports = {
  createWheelService,
  wheelOnThisChannel,
  ffbAllowedFor,
  lmuRunningDefault,
  FFB_GAMES,
  normalizeWheel,
  validateSetting,
  validateCommand,
  exeCandidates,
  resolveExe,
  summariseLmuControls,
  readLmuControls,
  SETTING_SPECS,
  COMMAND_NAMES: Object.keys(COMMANDS),
  EXIT_ALREADY_RUNNING,
};
