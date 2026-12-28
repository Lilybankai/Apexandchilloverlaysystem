/**
 * electron/foreground.js — give the keyboard back to the window that had it.
 * -----------------------------------------------------------------------------
 * Edit layout and interact mode both make the overlay layer focusable, and the
 * moment the driver clicks or drags a widget the layer IS the foreground
 * window — the sim is not. Leaving the mode used to call blur() (interact) or
 * nothing at all (edit), and on Windows neither hands focus back to anyone:
 * measured with a probe on Electron 33, the foreground window afterwards was
 * no window at all. The sim then sees no keyboard until the driver clicks back
 * into it, and a key bound in the sim (or a sim that reads its keys only while
 * it is in front) appears dead.
 *
 * So: note which window had the foreground when the mode started, and when it
 * ends, if the layer still has the focus, put that window back in front.
 * SetForegroundWindow is allowed here because our own process is the
 * foreground one at that moment.
 *
 * Windows-only, through koffi like the rest of the app's Win32 calls; every
 * call degrades to a no-op when koffi or user32 is unavailable, so the worst
 * case is the old behaviour.
 */

'use strict';

let api; // undefined = not tried yet, null = unavailable

function load() {
  if (api !== undefined) return api;
  api = null;
  if (process.platform !== 'win32') return api;
  try {
    const koffi = require('koffi'); // optional dependency, as elsewhere in the app
    const user32 = koffi.load('user32.dll');
    api = {
      get: user32.func('uintptr_t __stdcall GetForegroundWindow()'),
      set: user32.func('bool __stdcall SetForegroundWindow(uintptr_t hWnd)'),
      isWindow: user32.func('bool __stdcall IsWindow(uintptr_t hWnd)'),
    };
  } catch {
    api = null;
  }
  return api;
}

/** A window handle as a plain number (koffi may hand back a BigInt). */
function toNumber(h) {
  if (typeof h === 'bigint') return Number(h);
  return typeof h === 'number' ? h : 0;
}

/** An Electron BrowserWindow's HWND as a number, 0 if it cannot be read. */
function handleOf(win) {
  try {
    const buf = win.getNativeWindowHandle();
    return buf.length >= 8 ? Number(buf.readBigUInt64LE(0)) : buf.readUInt32LE(0);
  } catch {
    return 0;
  }
}

/**
 * One remembered foreground window. `remember(win)` notes whoever is in front
 * unless it is `win` itself (re-entering a mode must not remember the layer);
 * `restore(win)` puts it back if `win` still has the focus, and forgets it.
 */
function createForegroundMemo() {
  let saved = 0;
  return {
    remember(win) {
      const u = load();
      if (!u) return;
      try {
        const fg = toNumber(u.get());
        if (fg && (!win || fg !== handleOf(win))) saved = fg;
      } catch {
        /* best effort */
      }
    },
    restore(win) {
      const target = saved;
      saved = 0;
      const u = load();
      if (!u || !target) return false;
      try {
        if (win && !win.isDestroyed() && !win.isFocused()) return false;
        if (!u.isWindow(target)) return false;
        return !!u.set(target);
      } catch {
        return false;
      }
    },
    forget() {
      saved = 0;
    },
  };
}

module.exports = { createForegroundMemo };
