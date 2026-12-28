#!/usr/bin/env node
/**
 * scripts/test-hotkey-repeat.js — the overlay hotkey, held or pressed.
 * -----------------------------------------------------------------------------
 * Electron's globalShortcut fires again for every keyboard auto-repeat (no
 * MOD_NOREPEAT), so a held key used to spin the overlay hotkey's three-state
 * cycle. electron/hotkey-repeat.js tells a repeat from a fresh press; this
 * holds it to that, and checks main uses it for one-shot actions only — a
 * stepping action (fuel ± 1 L) keeps hold-to-scroll.
 *
 * Also pins the keyboard handoff in and out of edit mode (electron/foreground.js),
 * which is what lets the same hotkey leave edit mode whichever sim is in front.
 *
 * Run: node scripts/test-hotkey-repeat.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createRepeatGuard, vkOf } = require('../electron/hotkey-repeat');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  ok    ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

console.log('\nrepeat guard');

/** A fake keyboard and clock: hold(key) / up(key), timers run on tick(ms). */
function rig() {
  let t = 0;
  const down = new Set();
  const timers = new Set();
  const g = createRepeatGuard({
    isDown: (k) => down.has(k),
    now: () => t,
    setTimer: (fn, ms) => {
      const h = { fn, ms, next: t + ms };
      timers.add(h);
      return h;
    },
    clearTimer: (h) => timers.delete(h),
  });
  return {
    g,
    timers,
    hold: (k) => down.add(k),
    up: (k) => down.delete(k),
    /** Advance the clock, running due timers. */
    tick(ms) {
      const until = t + ms;
      while (t < until) {
        t = Math.min(until, Math.min(...[...timers].map((h) => h.next), until));
        for (const h of [...timers]) if (h.next <= t) {
          h.next += h.ms;
          h.fn();
        }
        if (timers.size === 0) t = until;
      }
    },
    /** A hotkey callback now. */
    press: (k) => g.accept(k, t),
  };
}

{
  // Windows default: first repeat after ~500 ms, then every ~33 ms
  const r = rig();
  r.hold('F8');
  let accepted = r.press('F8') ? 1 : 0;
  r.tick(500);
  for (let i = 0; i < 100; i++) {
    if (r.press('F8')) accepted++;
    r.tick(33);
  }
  check('holding the key for four seconds is one press (key read)', accepted === 1, `accepted ${accepted}`);
  r.up('F8');
  r.tick(100);
  check('the release watch stops once the key is up', r.timers.size === 0);
  r.hold('F8');
  check('the next real press counts', r.press('F8'));
}
{
  // A quick deliberate double press: down, up, down again 300 ms later
  const r = rig();
  r.hold('F8');
  r.press('F8');
  r.tick(90);
  r.up('F8');
  r.tick(210);
  r.hold('F8');
  check('a deliberate second press 300 ms later counts', r.press('F8'));
}
{
  // Injected press (Stream Deck): already up by the time the callback runs
  const r = rig();
  check('an injected press counts', r.press('F8'));
  r.tick(400);
  check('and so does the next one', r.press('F8'));
  check('no release watch is left running for it', r.timers.size === 0);
}
{
  // Unreadable key: timing fallback catches the steady repeats
  const g = createRepeatGuard({ isDown: () => null });
  let accepted = g.accept('F8', 0) ? 1 : 0;
  for (let t = 500; t < 3000; t += 33) if (g.accept('F8', t)) accepted++;
  check('without a key reading, the steady repeats are still caught', accepted <= 2, `accepted ${accepted}`);
}
{
  // A key reading stuck "down" must not kill the hotkey for good
  const r = rig();
  r.hold('F8');
  r.press('F8');
  r.tick(11000);
  r.tick(300);
  check('a stuck reading gives the key back after a while', r.press('F8'));
}
{
  const g = createRepeatGuard();
  g.accept('F8', 0);
  check('keys are independent', g.accept('F7', 10));
  g.reset();
  check('reset forgets (bindings registered again)', g.accept('F8', 20));
}

console.log('\naccelerator keys');
check('F8 is VK_F8', vkOf('F8') === 0x77);
check('modifiers are ignored', vkOf('CommandOrControl+Shift+F10') === 0x79);
check('letters and numpad', vkOf('Alt+K') === 0x4b && vkOf('num5') === 0x65);
check('Plus names the key', vkOf('Ctrl+Plus') === 0xbb);
check('unknown keys are null (timing fallback)', vkOf('MediaPlayPause') === null && vkOf('') === null);

/** Walk the three-state cycle `n` times from a starting state (main.js cycleIngame). */
function cycle(state, n) {
  const next = { show: 'off', off: 'edit', edit: 'show' };
  for (let i = 0; i < n; i++) state = next[state];
  return state;
}
{
  // One physical press held ~0.6 s from Edit layout: 3 callbacks
  const r = rig();
  r.hold('F8');
  let n = r.press('F8') ? 1 : 0;
  r.tick(520);
  if (r.press('F8')) n++;
  r.tick(33);
  if (r.press('F8')) n++;
  check('before: that press landed back in Edit layout', cycle('edit', 3) === 'edit');
  check('now: one press from Edit layout always leaves it', cycle('edit', n) === 'show');
}

console.log('\nwiring');
const main = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.js'), 'utf8');
const apply = main.slice(main.indexOf('function applyBindings('), main.indexOf('function applyBindings(') + 2600);
check('applyBindings guards one-shot actions', /oneShot && !hotkeyRepeat\.accept\(accel, Date\.now\(\)\)/.test(apply));
check('stepping (delta) actions keep auto-repeat', /oneShot = !action \|\| action\.kind !== 'delta'/.test(apply));
check('the guard is reset when bindings are registered again', /hotkeyRepeat\.reset\(\)/.test(apply));
{
  const fn = main.slice(main.indexOf('function setIngameEdit('), main.indexOf('function setIngameInteract('));
  check('entering edit mode remembers who had the keyboard', /ingameEditing && !was\) layerFocus\.remember\(overlayWin\)/.test(fn));
  check('and gives the layer the focus', /ingameEditing && !was\) \{\s*try \{\s*overlayWin\.focus\(\)/.test(fn));
  check('leaving it hands the keyboard back', /layerFocus\.restore\(overlayWin\)/.test(fn));
}
{
  const fn = main.slice(main.indexOf('function setIngameInteract('), main.indexOf('function toggleIngameInteract('));
  check('interact mode hands the keyboard back too', /layerFocus\.restore\(overlayWin\)/.test(fn));
  check('and blurs only when that did not happen', /!ingameEditing && !handedBack\) overlayWin\.blur\(\)/.test(fn));
}
{
  // The hotkey's handler itself: the same in every sim.
  const actions = fs.readFileSync(path.join(__dirname, '..', 'electron', 'actions.js'), 'utf8');
  const def = actions.slice(actions.indexOf("id: 'overlay.toggle'"), actions.indexOf("id: 'overlay.toggle'") + 600);
  check('the overlay hotkey is not tied to a sim', !/sims:/.test(def));
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
