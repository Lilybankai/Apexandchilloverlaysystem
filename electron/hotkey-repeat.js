/**
 * electron/hotkey-repeat.js — a held key fires a one-shot action once.
 * -----------------------------------------------------------------------------
 * Electron's globalShortcut does not ask Windows for MOD_NOREPEAT, so a global
 * hotkey fires again for every keyboard auto-repeat while the key is held:
 * measured with a probe on Electron 33, five repeated key-downs and no key-up
 * gave five callbacks. For an action that steps something ("fuel +1 L") that
 * is the hold-to-scroll a driver expects. For a one-shot action it is a bug,
 * and on the overlay hotkey a bad one: that key walks three states (Show →
 * Off → Edit layout → Show), so a press held past the keyboard's repeat delay
 * (half a second by default) goes round more than once and lands wherever the
 * release happens to fall — two callbacks from Edit layout end in Off, three
 * end back in Edit layout, which reads as "the hotkey does nothing, I had to
 * click Done".
 *
 * globalShortcut never reports a key-up, so the guard asks the keyboard: after
 * a press it watches the key (GetAsyncKeyState, a few times a frame, only
 * until the key comes up) and every callback before the release is a repeat.
 * Timing alone cannot do it — the first repeat comes a whole repeat-delay
 * after the press, as far apart as a deliberate double press. Where the key
 * cannot be read (no koffi, a key name not in the table below, or an injected
 * press such as a Stream Deck's that is already up again by the time the
 * callback runs) it falls back to timing: callbacks closer together than
 * REPEAT_WINDOW_MS are the same press, which catches the steady repeats.
 *
 * The guard is pure with the key reader and timers injected;
 * scripts/test-hotkey-repeat.js drives it. keyStateReader() is the real one.
 */

'use strict';

/** Callbacks closer together than this are the same press, held. */
const REPEAT_WINDOW_MS = 250;
/** How often a held key is checked for its release. */
const RELEASE_POLL_MS = 30;
/** Stop waiting for a release after this — a stuck reading must not kill the key. */
const MAX_HOLD_MS = 10000;

/**
 * @param {object} [o]
 * @param {(accel: string) => boolean|null} [o.isDown]  key currently down? null = cannot tell
 * @param {() => number} [o.now]
 * @param {Function} [o.setTimer]   setInterval-alike
 * @param {Function} [o.clearTimer] clearInterval-alike
 */
function createRepeatGuard({
  windowMs = REPEAT_WINDOW_MS,
  isDown = null,
  now = Date.now,
  setTimer = setInterval,
  clearTimer = clearInterval,
} = {}) {
  const last = new Map(); // accel -> time of the last callback
  const held = new Map(); // accel -> { timer, since } while waiting for the key to come up
  const seenUp = new Set(); // accel whose release was SEEN since its last callback

  function release(key, seen) {
    const h = held.get(key);
    if (!h) return;
    clearTimer(h.timer);
    held.delete(key);
    if (seen) seenUp.add(key);
  }

  return {
    /**
     * Whether this callback for `key` is a new press (true) or an auto-repeat
     * of the one before it (false).
     */
    accept(key, at = now()) {
      const prev = last.get(key);
      last.set(key, at);
      if (held.has(key)) return false; // not released since the press we acted on
      // A release we watched happen makes this a new press however soon it
      // comes; only without one does the timing fallback decide.
      const released = seenUp.delete(key);
      if (!released && prev !== undefined && at - prev <= windowMs) return false;
      if (isDown && isDown(key) === true) {
        const since = at;
        const timer = setTimer(() => {
          if (isDown(key) !== true) release(key, true);
          else if (now() - since > MAX_HOLD_MS) release(key, false);
        }, RELEASE_POLL_MS);
        if (timer && timer.unref) timer.unref();
        held.set(key, { timer, since });
      }
      return true;
    },
    /** Forget every key — the bindings were registered again. */
    reset() {
      for (const key of [...held.keys()]) release(key, false);
      last.clear();
      seenUp.clear();
    },
  };
}

/** Electron accelerator key names → Windows virtual-key codes. */
const VK = (() => {
  const m = {
    space: 0x20, tab: 0x09, enter: 0x0d, return: 0x0d, escape: 0x1b, esc: 0x1b,
    backspace: 0x08, delete: 0x2e, insert: 0x2d, home: 0x24, end: 0x23,
    pageup: 0x21, pagedown: 0x22, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
    plus: 0xbb, '=': 0xbb, '-': 0xbd, ',': 0xbc, '.': 0xbe, '/': 0xbf, ';': 0xba,
    "'": 0xde, '[': 0xdb, ']': 0xdd, '\\': 0xdc, '`': 0xc0,
    numadd: 0x6b, numsub: 0x6d, nummult: 0x6a, numdiv: 0x6f, numdec: 0x6e,
    scrolllock: 0x91, pause: 0x13, printscreen: 0x2c,
  };
  for (let i = 1; i <= 24; i++) m[`f${i}`] = 0x6f + i;
  for (let i = 0; i <= 9; i++) {
    m[String(i)] = 0x30 + i;
    m[`num${i}`] = 0x60 + i;
  }
  for (let c = 65; c <= 90; c++) m[String.fromCharCode(c).toLowerCase()] = c;
  return m;
})();

/** The key (not the modifiers) of an accelerator, as a virtual-key code; null if unknown. */
function vkOf(accel) {
  if (typeof accel !== 'string' || !accel) return null;
  // '+' separates parts, but 'Plus' names the key; a trailing '+' would be the key itself.
  const parts = accel.split('+').filter(Boolean);
  const key = (parts[parts.length - 1] || '').toLowerCase();
  return Object.prototype.hasOwnProperty.call(VK, key) ? VK[key] : null;
}

/**
 * The real key reader: GetAsyncKeyState through koffi, as elsewhere in the
 * app. Returns null (cannot tell) off Windows, without koffi, or for a key
 * not in the table — the guard then falls back to timing.
 */
function keyStateReader() {
  let get;
  try {
    if (process.platform !== 'win32') return () => null;
    const koffi = require('koffi'); // optional dependency, as elsewhere in the app
    get = koffi.load('user32.dll').func('int16_t __stdcall GetAsyncKeyState(int vKey)');
  } catch {
    return () => null;
  }
  return (accel) => {
    const vk = vkOf(accel);
    if (vk === null) return null;
    try {
      return (get(vk) & 0x8000) !== 0;
    } catch {
      return null;
    }
  };
}

module.exports = { createRepeatGuard, keyStateReader, vkOf, REPEAT_WINDOW_MS, RELEASE_POLL_MS };
