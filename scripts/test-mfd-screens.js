#!/usr/bin/env node
/**
 * scripts/test-mfd-screens.js — the MFD's Screens style.
 * -----------------------------------------------------------------------------
 * The Screens style flicks one MFD panel between Relative, Pit stop, Tyres,
 * Energy & fuel and Aids (server/mfdScreens + widgets/mfd.js + mfd-screens.js).
 * Every failure here is silent in the car:
 *
 *   normalisers     a bad stored list must never leave the panel with no page,
 *                   or a home it cannot show;
 *   the page state  next/prev wrap, the return-home clock, 0 = never, and only
 *                   while a Screens-style widget is actually on screen;
 *   press routing   a pit button pressed on another page REVEALS the pit page
 *                   and changes nothing — through the bound actions
 *                   (electron/actions.js) AND the HTTP route, which must agree;
 *   the rotary      a burst of + pulses 20–40 ms apart: a spin started on
 *                   another page is ONE reveal (none of it acts), a spin with
 *                   the page up acts on every detent, + − never turn the page,
 *                   and the idle return never fires mid-adjustment;
 *   compact page    the Screens Pit stop page's pairs (2×2 corners, F/R
 *                   twins, SERVE | PIT REQUEST) and hidden do-nothing rows,
 *                   scoped so Classic is untouched; and a wheel change is not
 *                   overwritten by a frame carrying the menu from before it;
 *   the widget      Classic ↔ Screens switches live and back without a reload,
 *                   with auto-fade off in Screens;
 *   the chain       the STYLE dropdown, settings, appearance and panel wiring.
 *
 * Needs a build (dist/). Run: node scripts/test-mfd-screens.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Readable } = require('node:stream');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
  }
}

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const scr = require(path.join(root, 'dist', 'server', 'mfdScreens.js'));
const cursor = require(path.join(root, 'dist', 'server', 'pitCursor.js'));

/* --------------------------------- clock --------------------------------- */

let now = 1_000_000;
scr._setClock(() => now);
const advance = (ms) => {
  now += ms;
};
/** A Screens-style widget polling — what keeps the state machine live. */
const poll = () => scr.getMfdScreen({ viewer: true });
/** Time passing with the widget on screen, polling as it does (every ~120 ms). */
const idle = (ms) => {
  for (let left = ms; left > 0; left -= 100) {
    advance(Math.min(100, left));
    poll();
  }
};

/* ------------------------------ normalisers ------------------------------ */

console.log('\nnormalizeMfdScreens');
{
  const d = scr.normalizeMfdScreens(undefined);
  check('defaults: all five pages', d.screens.join() === 'relative,pit,tyres,energy,aids', d.screens.join());
  check('defaults: home is the Relative', d.home === 'relative');
  check('defaults: back home after 8 s', d.returnSec === 8);

  const o = scr.normalizeMfdScreens({ screens: ['tyres', 'bogus', 'pit', 'tyres', 7], home: 'pit', returnSec: 12.4 });
  check('unknown ids and duplicates dropped, order kept', o.screens.join() === 'tyres,pit', o.screens.join());
  check('home kept when listed', o.home === 'pit');
  check('return delay rounded', o.returnSec === 12);

  check('empty list falls back to every page', scr.normalizeMfdScreens({ screens: [] }).screens.length === 5);
  check(
    'a home not in the list becomes the first page',
    scr.normalizeMfdScreens({ screens: ['energy', 'pit'], home: 'relative' }).home === 'energy',
  );
  check('return delay clamped high', scr.normalizeMfdScreens({ returnSec: 999 }).returnSec === 60);
  check('return delay clamped low', scr.normalizeMfdScreens({ returnSec: -3 }).returnSec === 0);
  check('0 = never survives', scr.normalizeMfdScreens({ returnSec: 0 }).returnSec === 0);
  check('junk delay → default', scr.normalizeMfdScreens({ returnSec: 'soon' }).returnSec === 8);
  check('junk input → defaults', scr.normalizeMfdScreens('nope').screens.length === 5);
}

/* ------------------------------- page state ------------------------------ */

console.log('\npage state — next / prev / select');
{
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres'], home: 'relative', returnSec: 8 });
  let s = poll();
  check('starts on home', s.current === 'relative' && s.active === true);
  s = scr.stepMfdScreen(1);
  check('next → pit', s.current === 'pit');
  scr.stepMfdScreen(1);
  s = scr.stepMfdScreen(1);
  check('next wraps from the last page to the first', s.current === 'relative', s.current);
  s = scr.stepMfdScreen(-1);
  check('prev wraps from the first page to the last', s.current === 'tyres', s.current);
  s = scr.selectMfdScreen('pit');
  check('select a listed page', s.current === 'pit');
  s = scr.selectMfdScreen('aids');
  check('select an unlisted page is ignored', s.current === 'pit');
  const before = s.updatedAt;
  advance(50);
  s = scr.selectMfdScreen('pit');
  check('selecting the page already up does not bump updatedAt', s.updatedAt === before);

  scr.configureMfdScreens({ screens: ['tyres', 'energy'], home: 'energy' });
  s = poll();
  check('a page leaving the list sends the panel home', s.current === 'energy', s.current);
}

console.log('\npage state — return home');
{
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative', returnSec: 8 });
  poll();
  scr.selectMfdScreen('tyres');
  idle(7999);
  check('one beat early: still on the page', poll().current === 'tyres');
  idle(1);
  check('8 s idle: back home', poll().current === 'relative');

  scr.selectMfdScreen('energy');
  idle(6000);
  scr.touchMfdScreen();
  idle(6000);
  check('a touch (pointer on the panel) restarts the clock', poll().current === 'energy');
  idle(2000);
  check('…and it returns 8 s after the touch', poll().current === 'relative');

  scr.configureMfdScreens({ returnSec: 0 });
  scr.selectMfdScreen('tyres');
  idle(10 * 60 * 1000);
  check('0 = never: still on the page ten minutes later', poll().current === 'tyres');
}

console.log('\npage state — only while somebody is looking');
{
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit'], home: 'relative', returnSec: 8 });
  check('no Screens-style poll yet: inactive', scr.screensActive() === false);
  check('…and a pit press is NOT swallowed', scr.revealForPress() === false);
  poll();
  check('a Screens-style poll makes it active', scr.screensActive() === true);
  advance(scr.VIEWER_TTL_MS + 1);
  check('…and it lapses when the polls stop', scr.screensActive() === false);
  scr.getMfdScreen({ viewer: false });
  check('a Classic poll does not revive it', scr.screensActive() === false);
  scr.selectMfdScreen('pit');
  advance(30000);
  check('a viewer coming back starts on home', poll().current === 'relative');
}

/* ----------------------------- press routing ----------------------------- */

const row = (key, section) => ({ key, name: key.split(':')[1], section, text: 'x', step: async () => ({ ok: true }) });
const ROWS = [
  row('race:SERVE:', 'race'),
  row('pit:FUEL:', 'pit'),
  row('pit:FL TIRE:', 'pit'),
  row('aid:tc', 'aid'),
  row('aid:abs', 'aid'),
];
const aimAt = (key) => cursor.selectRow({ key }, ROWS);

console.log('\nreveal / follow (server/mfdScreens)');
{
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative' });
  poll();
  aimAt('pit:FUEL:');
  check('screenForCursor: a pit row → pit', scr.screenForCursor('pit', 'pit:FUEL:') === 'pit');
  check('screenForCursor: a race row → pit', scr.screenForCursor('race', 'race:SERVE:') === 'pit');
  check('screenForCursor: an aid row → aids', scr.screenForCursor('aid', 'aid:tc') === 'aids');
  check('first press on the Relative is spent revealing', scr.revealForPress() === true);
  check('…and the pit page is up', poll().current === 'pit');
  check('second press goes through', scr.revealForPress() === false);
  aimAt('aid:tc');
  scr.followCursor();
  check('▼ into the aids turns the page to Aids', poll().current === 'aids');
  scr.selectMfdScreen('tyres');
  aimAt('aid:abs');
  check('a press on Tyres with the cursor on an aid reveals Aids', scr.revealForPress() === true && poll().current === 'aids');

  scr.configureMfdScreens({ screens: ['relative', 'pit'] });
  check('no Aids page: an aid row is drawn on Pit stop', scr.screenForCursor('aid', 'aid:tc') === 'pit');
  scr.configureMfdScreens({ screens: ['relative', 'tyres'] });
  poll();
  check('no menu page at all: presses pass straight through', scr.revealForPress() === false);
}

/* ------------------------------ the rotary ------------------------------- */

// A wheel's rotary encoder sends + (or −) as a burst of short pulses, one per
// detent, 20–40 ms apart — which is what the reveal rule used to get wrong:
// it swallowed the first pulse of a burst and let the rest through, so the
// same spin changed the value by N−1 on one page and by N on another.
console.log('\nthe rotary — a burst of + pulses (server/mfdScreens, fake clock)');
{
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative', returnSec: 8 });
  poll();
  aimAt('pit:FUEL:');
  /** One spin: `n` value pulses `gap` ms apart, polling as the widget does. Returns how many went through. */
  const spin = (n, gap) => {
    let through = 0;
    for (let i = 0; i < n; i++) {
      if (i) advance(gap);
      poll();
      if (!scr.revealForPress('value')) through++;
    }
    return through;
  };

  check('a spin started on the Relative changes nothing (8 pulses @25 ms)', spin(8, 25) === 0);
  check('…and brings the Pit stop page up', poll().current === 'pit');
  check('…the encoder still for less than the gesture window: still the same spin', (advance(scr.REVEAL_GESTURE_MS - 50), spin(3, 25)) === 0);
  advance(scr.REVEAL_GESTURE_MS + 1);
  check('the next spin, page already up: every detent goes through (8 @25 ms)', spin(8, 25) === 8);
  check('…at 40 ms spacing too (12 detents)', (advance(100), spin(12, 40)) === 12);
  check('…a slow turn (150 ms per detent) is not mistaken for a reveal', (advance(100), spin(5, 150)) === 5);
  check('…and it never turned the page', poll().current === 'pit');

  // The idle return must not fire in the middle of an adjustment: every
  // press, swallowed or not, restarts the clock.
  let left = 12000;
  let flipped = false;
  while (left > 0) {
    advance(100);
    left -= 100;
    if (poll().current !== 'pit') flipped = true;
    scr.revealForPress('value');
  }
  check('12 s of continuous adjustment with an 8 s return: never sent home', !flipped);
  idle(8000);
  check('…and home 8 s after the last detent', poll().current === 'relative');

  // A flick in the middle of a reveal gesture is honoured, and ends it.
  aimAt('pit:FUEL:');
  spin(3, 25);
  check('reveal gesture open on Pit', poll().current === 'pit');
  scr.stepMfdScreen(1);
  check('a page flick mid-gesture turns the page', poll().current === 'tyres');
  advance(25);
  check('…and the next pulse is a new reveal (back to Pit), not a pass-through', scr.revealForPress('value') === true && poll().current === 'pit');

  // ▲ ▼ are one press = one reveal: a move straight after a move reveal acts.
  advance(scr.REVEAL_GESTURE_MS + 1);
  scr.selectMfdScreen('energy');
  check('▼ on Energy reveals', scr.revealForPress('move') === true && poll().current === 'pit');
  advance(20);
  check('…and the very next ▼ walks (no gesture for moves)', scr.revealForPress('move') === false);

  // Aids page: a cursor on an aid with Pit up — the spin reveals Aids, and a
  // pulse never flips between Pit and Aids on its own.
  advance(scr.REVEAL_GESTURE_MS + 1);
  aimAt('aid:tc');
  scr.selectMfdScreen('pit');
  check('cursor on an aid, Pit up: the spin reveals Aids and acts on nothing', spin(6, 30) === 0 && poll().current === 'aids');
  advance(scr.REVEAL_GESTURE_MS + 1);
  check('…the next spin acts on every detent, page stays Aids', spin(6, 30) === 6 && poll().current === 'aids');

  // Classic (nobody polling with ?screens=1): never swallowed, never a gesture.
  advance(scr.VIEWER_TTL_MS + 1);
  let classic = 0;
  for (let i = 0; i < 6; i++) {
    advance(25);
    if (!scr.revealForPress('value')) classic++;
  }
  check('Classic style: all 6 pulses go through', classic === 6);
}

// Swap the live cursor operations for recorders, so nothing reaches LMU.
const calls = [];
const realMove = cursor.moveCursorLive;
const realStep = cursor.stepSelected;
cursor.moveCursorLive = async (d) => {
  calls.push(['move', d]);
  return { ok: true, ...cursor.getCursor() };
};
cursor.stepSelected = async (d) => {
  calls.push(['value', d]);
  return { ok: true, ...cursor.getCursor() };
};

async function actionsRouting() {
  console.log('\nbound actions (electron/actions.js)');
  const { createActions } = require(path.join(root, 'electron', 'actions.js'));
  const acts = createActions({ loadSettings: () => ({}), applySettings: () => {} });
  const ids = acts.list().map((a) => a.id);
  check('mfd.screenNext is registered', ids.includes('mfd.screenNext'));
  check('mfd.screenPrev is registered', ids.includes('mfd.screenPrev'));
  const nextAct = acts.list().find((a) => a.id === 'mfd.screenNext');
  check('…as an LMU-only pulse in Pit strategy (Settings → Controls lists it there)',
    nextAct && nextAct.kind === 'pulse' && nextAct.group === 'Pit strategy' && nextAct.sims && nextAct.sims.join() === 'lmu');
  check('they sit right after the four pit-menu buttons',
    ids.indexOf('mfd.screenNext') === ids.indexOf('pit.valueDec') + 1, ids.indexOf('mfd.screenNext'));

  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative' });
  let r = await acts.run('mfd.screenNext');
  check('screenNext with no Screens MFD on screen says why', r.ok === false && /Screens/.test(r.error || ''), r.error);

  poll();
  r = await acts.run('mfd.screenNext');
  check('screenNext → pit', r.ok && poll().current === 'pit', poll().current);
  r = await acts.run('mfd.screenPrev');
  r = await acts.run('mfd.screenPrev');
  check('screenPrev wraps to the last page', poll().current === 'aids', poll().current);

  scr.selectMfdScreen('relative');
  aimAt('pit:FL TIRE:');
  calls.length = 0;
  r = await acts.run('pit.valueInc');
  check('pit + on the Relative: revealed, not acted on', r.ok && r.revealed === true && calls.length === 0, JSON.stringify(calls));
  check('…the pit page is up', poll().current === 'pit');
  check('…and the cursor did not move', cursor.getCursor().key === 'pit:FL TIRE:');
  // A + straight after the reveal is still the same gesture (an encoder's next
  // detent) — see the rotary section. A deliberate second press comes later.
  advance(scr.REVEAL_GESTURE_MS + 1);
  r = await acts.run('pit.valueInc');
  check('the second + changes the value', calls.length === 1 && calls[0][0] === 'value' && calls[0][1] === 1, JSON.stringify(calls));

  scr.selectMfdScreen('energy');
  calls.length = 0;
  await acts.run('pit.rowDown');
  check('pit ▼ on Energy: revealed, cursor not walked', calls.length === 0 && poll().current === 'pit');
  await acts.run('pit.rowDown');
  check('the second ▼ walks', calls.length === 1 && calls[0][0] === 'move' && calls[0][1] === 1);

  // The rotary through the bound actions, the way main.js fires it: every
  // pulse its own un-awaited call.
  scr.selectMfdScreen('relative');
  aimAt('pit:FUEL:');
  calls.length = 0;
  let follows = 0;
  const realFollow = scr.followCursor;
  scr.followCursor = () => {
    follows++;
    realFollow();
  };
  const burst = async (n, gap, id) => {
    const pending = [];
    for (let i = 0; i < n; i++) {
      if (i) advance(gap);
      poll();
      pending.push(acts.run(id));
    }
    return Promise.all(pending);
  };
  let res = await burst(8, 25, 'pit.valueInc');
  check('bound +: a spin on the Relative reveals and acts on nothing', calls.length === 0 && res.every((x) => x.revealed === true), JSON.stringify(calls));
  check('…Pit stop up', poll().current === 'pit');
  advance(scr.REVEAL_GESTURE_MS + 1);
  res = await burst(8, 25, 'pit.valueInc');
  check('bound +: the next spin is exactly 8 steps of +1', calls.length === 8 && calls.every((c) => c[0] === 'value' && c[1] === 1), JSON.stringify(calls));
  calls.length = 0;
  advance(100);
  res = await burst(5, 30, 'pit.valueDec');
  check('bound −: 5 detents back = 5 steps of −1', calls.length === 5 && calls.every((c) => c[0] === 'value' && c[1] === -1), JSON.stringify(calls));
  check('+ and − never ask the page to follow the cursor', follows === 0, follows);
  // A step whose write lands after the driver flicked away must not drag the
  // page back: simulate the cursor ending up on an aid row during the write.
  cursor.stepSelected = async (d) => {
    calls.push(['value', d]);
    aimAt('aid:tc');
    return { ok: true, ...cursor.getCursor() };
  };
  scr.selectMfdScreen('pit');
  aimAt('pit:FUEL:');
  advance(scr.REVEAL_GESTURE_MS + 1);
  await acts.run('pit.valueInc');
  check('a value step leaves the page where it was', poll().current === 'pit', poll().current);
  cursor.stepSelected = async (d) => {
    calls.push(['value', d]);
    return { ok: true, ...cursor.getCursor() };
  };
  aimAt('pit:FUEL:');
  await acts.run('pit.rowDown');
  check('…while a move that goes through asks the page to follow', follows === 1, follows);
  scr.followCursor = realFollow;

  // Classic: nobody polling with ?screens=1 → every press acts.
  advance(scr.VIEWER_TTL_MS + 1);
  scr.selectMfdScreen('relative');
  calls.length = 0;
  await acts.run('pit.rowUp');
  check('Classic style (no Screens viewer): the first press acts', calls.length === 1 && calls[0][1] === -1);
}

/* --------------------------------- route --------------------------------- */

function fakeReq(method, url, body) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  req.method = method;
  req.url = url;
  return req;
}
function call(handle, method, url, body) {
  return new Promise((resolve) => {
    const res = {
      writeHead(status) {
        this.status = status;
      },
      end(payload) {
        resolve({ status: this.status, body: JSON.parse(payload) });
      },
    };
    handle(fakeReq(method, url, body), res, { controller: {}, keys: {} });
  });
}

async function routeRouting() {
  console.log('\nHTTP route (server/mfdRoutes)');
  const { handleMfdCommand } = require(path.join(root, 'dist', 'server', 'mfdRoutes.js'));
  now += 60000;
  scr._reset();
  scr.configureMfdScreens({ screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative' });

  let r = await call(handleMfdCommand, 'GET', '/api/mfd/cursor');
  check('the cursor poll carries the page', r.body.screen && r.body.screen.current === 'relative');
  check('a Classic poll leaves it inactive', r.body.screen.active === false);
  r = await call(handleMfdCommand, 'GET', '/api/mfd/cursor?screens=1');
  check('a ?screens=1 poll makes it active', r.body.screen.active === true);

  aimAt('pit:FUEL:');
  calls.length = 0;
  r = await call(handleMfdCommand, 'POST', '/api/mfd/cursor', { value: 1 });
  check('POST value on the Relative: revealed, not acted on', r.body.revealed === true && calls.length === 0);
  check('…and the reply says the pit page is up', r.body.screen && r.body.screen.current === 'pit');
  advance(scr.REVEAL_GESTURE_MS + 1);
  await call(handleMfdCommand, 'GET', '/api/mfd/cursor?screens=1');
  r = await call(handleMfdCommand, 'POST', '/api/mfd/cursor', { value: -1 });
  check('the second POST acts', calls.length === 1 && calls[0][0] === 'value' && calls[0][1] === -1);

  r = await call(handleMfdCommand, 'POST', '/api/mfd/screen', { step: 1 });
  check('POST screen step', r.body.ok && r.body.current === 'tyres', r.body.current);
  r = await call(handleMfdCommand, 'POST', '/api/mfd/screen', { select: 'energy' });
  check('POST screen select', r.body.current === 'energy');
  r = await call(handleMfdCommand, 'POST', '/api/mfd/screen', { touch: true });
  check('POST screen touch keeps the page', r.body.current === 'energy');
  r = await call(handleMfdCommand, 'POST', '/api/mfd/screen', {});
  check('POST screen with nothing to do is a 400', r.status === 400);
  r = await call(handleMfdCommand, 'GET', '/api/mfd/screen');
  check('GET screen answers the state', r.body.ok && r.body.current === 'energy');
}

/* -------------------------------- the widget ------------------------------ */

let writes = 0;
function makeElement(tag) {
  let text = '';
  const el = {
    tagName: String(tag).toUpperCase(),
    className: '',
    hidden: false,
    title: '',
    type: '',
    dataset: {},
    children: [],
    attrs: {},
    listeners: {},
    parentNode: null,
    scrollHeight: 0,
    clientHeight: 0,
    style: { props: {}, setProperty(k, v) { this.props[k] = v; }, removeProperty(k) { delete this.props[k]; } },
    get textContent() {
      return text || this.children.map((c) => c.textContent).join('');
    },
    set textContent(v) {
      writes++;
      text = String(v);
      for (const c of this.children) c.parentNode = null;
      this.children = [];
    },
    appendChild(c) {
      if (c.parentNode) c.parentNode.children.splice(c.parentNode.children.indexOf(c), 1);
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k);
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    addEventListener(t, fn) {
      (this.listeners[t] = this.listeners[t] || []).push(fn);
    },
    scrollIntoView() {},
    classList: {
      add(c) {
        const s = new Set(el.className.split(/\s+/).filter(Boolean));
        s.add(c);
        el.className = [...s].join(' ');
      },
      remove(c) {
        el.className = el.className.split(/\s+/).filter((x) => x && x !== c).join(' ');
      },
      contains(c) {
        return el.className.split(/\s+/).includes(c);
      },
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const out = [];
      const m = matcher(sel);
      const walk = (e) => {
        for (const c of e.children) {
          if (m(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  return el;
}
/** A selector of the shapes the widget uses: `.a.b[x="y"][z]`, `[data-role="mount"]`. */
function matcher(sel) {
  const tag = (/^[a-z]+/i.exec(sel) || [])[0];
  const classes = (sel.match(/\.[\w-]+/g) || []).map((c) => c.slice(1));
  const attrs = [...sel.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map((m) => [m[1], m[2]]);
  return (e) =>
    (!tag || e.tagName === tag.toUpperCase()) &&
    classes.every((c) => e.className.split(/\s+/).includes(c)) &&
    attrs.every(([k, v]) => (v === undefined ? e.hasAttribute(k) : e.getAttribute(k) === v));
}

function widgetHarness(search, opts = {}) {
  let widget = null;
  let onModes = null;
  let onFade = null;
  const intervals = [];
  const fetches = [];
  let cursorReply = { ok: true, key: null, name: null, updatedAt: 0, race: [] };
  const harnessOpts = opts;
  const respond = (body) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  const body = makeElement('body');
  // `opts.now` drives the widget's Date.now (the stale-frame hold).
  const FakeDate = class extends Date {};
  FakeDate.now = () => (opts.now ? opts.now() : Date.now());
  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    JSON,
    isFinite,
    parseFloat,
    parseInt,
    Object,
    Array,
    String,
    URLSearchParams,
    Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: (fn) => {
      intervals.push(fn);
      return intervals.length;
    },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: (url, opts) => {
      fetches.push([url, opts && opts.body ? JSON.parse(opts.body) : null]);
      if (String(url).indexOf('/api/mfd/cursor') === 0 && !(opts && opts.method === 'POST')) return respond(cursorReply);
      if (String(url) === '/api/mfd/screen') return respond({ ok: true, ...cursorReply.screen, current: JSON.parse(opts.body).select || cursorReply.screen.current });
      if (harnessOpts.state && String(url).indexOf('/api/mfd/state') === 0) return harnessOpts.state(url);
      return respond({ ok: true, aids: [] });
    },
    document: { createElement: makeElement, body },
  };
  sandbox.window = {
    location: { search: search || '', pathname: '/ingame.html' },
    ApexOverlay: { registerWidget: (_id, w) => (widget = w) },
    ApexAppearance: {
      onModes: (cb) => {
        onModes = cb;
        cb({});
      },
      onMfdFade: (cb) => {
        onFade = cb;
        cb(false);
      },
    },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  // Screens pages first, as the pages load them.
  vm.runInContext(read('overlay', 'js', 'widgets', 'mfd-screens.js'), sandbox, { filename: 'mfd-screens.js' });
  vm.runInContext(read('overlay', 'js', 'widgets', 'mfd.js'), sandbox, { filename: 'mfd.js' });
  const rootEl = makeElement('section');
  body.appendChild(rootEl);
  const header = makeElement('span');
  header.setAttribute('data-role', 'meta');
  const mount = makeElement('div');
  mount.setAttribute('data-role', 'mount');
  rootEl.appendChild(header);
  rootEl.appendChild(mount);
  const ctx = {
    fmt: { UNKNOWN: -1, has: (v) => typeof v === 'number' && v > -1, relGap: (v) => (v > 0 ? '+' : '−') + Math.abs(v).toFixed(1), temp: (c) => Math.round(c) + '°' },
    crit: (e, t) => {
      if (e.textContent !== t) e.textContent = t;
    },
    classColor: () => '#22d3ee',
    classLabel: (c) => c,
    penaltyCount: () => 0,
    servedFresh: () => false,
    consequenceFresh: () => false,
    penaltyLabel: () => '',
  };
  widget.init(rootEl, ctx);
  return {
    rootEl,
    mount,
    ctx,
    api: sandbox.window.ApexMfd,
    setModes: (m) => onModes(m),
    setFade: (on) => onFade(on),
    update: (frame) => widget.update(frame, ctx),
    setCursorReply: (r) => {
      cursorReply = r;
    },
    pollCursor: async () => {
      intervals.forEach((fn) => fn());
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    },
    fetches,
    find: (sel) => rootEl.querySelectorAll(sel),
  };
}

const FRAME = {
  player: {
    trackLimits: null,
    tyres: {
      frontLeft: { tempC: 85, optimalTempC: 85, wear: 0.9, pressureKpa: 172, compound: 'Medium' },
      frontRight: { tempC: 102, optimalTempC: 85, wear: 0.3, pressureKpa: 173 },
      rearLeft: { tempC: 55, optimalTempC: 85, wear: 0.1, pressureKpa: 170 },
      rearRight: { tempC: 90, optimalTempC: 85, wear: 0.5, pressureKpa: 171 },
    },
  },
  standings: [
    { slotId: 1, virtualEnergy: 0.62, carClass: 'GT3' },
    { slotId: 2, virtualEnergy: 0.08, carClass: 'HYPERCAR' },
  ],
  relative: [
    { slotId: 2, position: 3, driverName: 'Ahead', relativeGapSec: 1.4, carClass: 'HYPERCAR', classPosition: 3 },
    { slotId: 1, position: 9, driverName: 'Me', relativeGapSec: 0, isPlayer: true, carClass: 'GT3', classPosition: 2 },
  ],
  fuel: { levelLiters: 40, capacityLiters: 100, perLapAvgLiters: 2.5, lapsRemaining: 16, fuelDeltaLiters: -3, virtualEnergyPct: 55, virtualEnergyPerLapPct: 4.2, virtualEnergyLapsRemaining: 13.1, virtualEnergyDeltaPct: 2 },
  mfd: {
    pit: [
      { pmcValue: 1, name: 'FUEL:', currentText: '40 L' },
      { pmcValue: 2, name: 'FL TIRE:', currentText: 'Medium' },
    ],
    aids: [{ key: 'VM_TRACTION_CONTROL', label: 'TC', value: 3, text: '3' }],
  },
};

async function widgetRoundTrip() {
  console.log('\nthe widget — Classic ↔ Screens, live');
  const S = require('node:vm'); // eslint quiet
  void S;
  const h = widgetHarness('');
  h.update(FRAME);
  check('Classic by default: the Classic body', h.find('.mfd__wrap').length === 1 && h.find('.mfds').length === 0);
  check('…with no style attribute left behind', h.rootEl.getAttribute('data-style') === null);
  check('…and its pit rows drawn', h.find('.mfd__row[data-key="pit:FUEL:"]').length === 1);

  h.setFade(true);
  h.setModes({ mfd: 'screens' });
  check('STYLE → Screens: swaps body without a reload', h.find('.mfds').length === 1 && h.find('.mfd__wrap').length === 0);
  check('…marked data-style="screens"', h.rootEl.getAttribute('data-style') === 'screens');
  const tabs = h.find('.mfds__tab');
  check('five tabs in the default order', tabs.map((t) => t.getAttribute('data-screen')).join() === 'relative,pit,tyres,energy,aids', tabs.map((t) => t.getAttribute('data-screen')).join());
  check('home page (Relative) is up', h.rootEl.getAttribute('data-screen') === 'relative');
  const shown = h.find('.mfds__page').filter((p) => !p.hidden).map((p) => p.getAttribute('data-screen'));
  check('exactly one page shown', shown.length === 1 && shown[0] === 'relative', shown.join());
  check('the pit rows are still built (the cursor can find them)', h.find('.mfd__row[data-key="pit:FL TIRE:"]').length === 1);
  check('auto-fade is off in Screens even with the setting on', !h.rootEl.hasAttribute('data-mfd-faded'));

  h.update(FRAME);
  const relRows = h.find('.mfds-rel__row');
  check('Relative: a fixed 7 rows', relRows.length === 7, relRows.length);
  const player = h.find('.mfds-rel__row[data-player="true"]')[0];
  check('Relative: you in the middle row', player && /Me/.test(player.textContent), player && player.textContent);
  const aheadRow = relRows[2];
  check('Relative: class position in a multiclass field', aheadRow.children[0].textContent === '3', aheadRow.children[0].textContent);
  check('Relative: VE % from the standings', /8%/.test(aheadRow.textContent), aheadRow.textContent);
  check('Relative: low VE flagged', h.find('.mfds-rel__ve[data-low="true"]').length === 1);

  h.setCursorReply({ ok: true, key: 'pit:FUEL:', name: 'FUEL:', updatedAt: 0, race: [], screen: { screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative', current: 'tyres', returnSec: 8, updatedAt: 5, active: true } });
  await h.pollCursor();
  check('the cursor poll asks with ?screens=1', h.fetches.some(([u]) => u === '/api/mfd/cursor?screens=1'));
  check('the server page is shown (Tyres)', h.rootEl.getAttribute('data-screen') === 'tyres');
  const lamps = h.find('.mfds-tyre').map((c) => c.getAttribute('data-lamp')).join();
  check('Tyres: the Tyre Temps lamp states', lamps === 'ok,burning,freezing,ok', lamps);
  const wear = h.find('.mfds-tyre').map((c) => c.getAttribute('data-wear')).join();
  check('Tyres: the Tyre Temps wear buckets', wear === 'good,low,crit,good', wear);
  check('Tyres: compound in the head', /MEDIUM/.test(h.find('.mfds-tyres__compound')[0].textContent));
  check('Tyres: pressures in kPa', /172 kPa/.test(h.find('.mfds-tyre')[0].textContent));

  const tyreTab = h.find('.mfds__tab[data-screen="energy"]')[0];
  tyreTab.listeners.click[0]({ stopPropagation() {} });
  await new Promise((r) => setImmediate(r));
  check('clicking a tab shows it at once', h.rootEl.getAttribute('data-screen') === 'energy');
  check('…and tells the server', h.fetches.some(([u, b]) => u === '/api/mfd/screen' && b && b.select === 'energy'));
  check('Energy: VE is the hero number', /55%/.test(h.find('.mfds-en__big')[0].textContent));

  h.setCursorReply({ ok: true, key: 'pit:FUEL:', name: 'FUEL:', updatedAt: 0, race: [], screen: { screens: ['tyres', 'pit'], home: 'tyres', current: 'pit', returnSec: 8, updatedAt: 9, active: true } });
  await h.pollCursor();
  const tabs2 = h.find('.mfds__tab').map((t) => t.getAttribute('data-screen')).join();
  check('a new list from the server rebuilds the strip in its order', tabs2 === 'tyres,pit', tabs2);
  const pitPage = h.find('.mfds__page[data-screen="pit"]')[0];
  check('no Aids page: the aids ride on the Pit stop page', !!pitPage && pitPage.querySelectorAll('.mfd__group[data-group="aids"]').length === 1);

  h.setModes({ mfd: 'row' });
  check('STYLE → Classic (row): back without a reload', h.find('.mfd__wrap').length === 1 && h.find('.mfds').length === 0);
  check('…row layout applied', h.rootEl.getAttribute('data-layout') === 'row');
  check('…Screens attributes gone', h.rootEl.getAttribute('data-style') === null && h.rootEl.getAttribute('data-screen') === null);
  await h.pollCursor();
  check('a Classic poll does not say ?screens=1', h.fetches[h.fetches.length - 1][0] === '/api/mfd/cursor', h.fetches[h.fetches.length - 1][0]);

  // The control panel's preview copies (live preview, gallery capture) load
  // with preview=1. They must draw Screens but never arm the first-press
  // reveal — the driver can't see them from the car.
  const prev = widgetHarness('?preview=1&autohide=0');
  prev.setModes({ mfd: 'screens' });
  await prev.pollCursor();
  check('preview=1 draws the Screens style', prev.find('.mfds').length === 1);
  check('preview=1 never polls with ?screens=1', prev.fetches.length > 0 && prev.fetches.every(([u]) => u !== '/api/mfd/cursor?screens=1'), prev.fetches.map(([u]) => u).join());

  const pinned = widgetHarness('?style=classic');
  pinned.setModes({ mfd: 'screens' });
  check('?style=classic pins Classic against the dropdown', pinned.find('.mfds').length === 0);
}

/* --------------------------- the compact Pit page -------------------------- */

const PIT = [
  { pmcValue: 1, name: 'DAMAGE:', currentText: 'N/A', settingCount: 1, currentSetting: 0 },
  { pmcValue: 2, name: 'VIRTUAL ENERGY:', currentText: '78%', settingCount: 101, currentSetting: 78 },
  { pmcValue: 3, name: 'TIRES:', currentText: 'New Medium', settingCount: 4, currentSetting: 1 },
  { pmcValue: 4, name: 'FL TIRE:', currentText: 'New Medium', settingCount: 4, currentSetting: 1 },
  { pmcValue: 5, name: 'FR TIRE:', currentText: 'New Medium', settingCount: 4, currentSetting: 1 },
  { pmcValue: 6, name: 'RL TIRE:', currentText: 'New Medium', settingCount: 4, currentSetting: 1 },
  { pmcValue: 7, name: 'RR TIRE:', currentText: 'New Medium', settingCount: 4, currentSetting: 1 },
  { pmcValue: 8, name: 'FL PRESS:', currentText: '138 kPa', settingCount: 30, currentSetting: 8 },
  { pmcValue: 9, name: 'FR PRESS:', currentText: '138 kPa', settingCount: 30, currentSetting: 8 },
  { pmcValue: 10, name: 'REPLACE BRAKES:', currentText: 'No', settingCount: 2, currentSetting: 0 },
  { pmcValue: 11, name: 'F BRAKE DUCT:', currentText: '2', settingCount: 5, currentSetting: 2 },
  { pmcValue: 12, name: 'R BRAKE DUCT:', currentText: '2', settingCount: 5, currentSetting: 2 },
  { pmcValue: 13, name: 'R WING:', currentText: 'P4', settingCount: 9, currentSetting: 4 },
];
const withPit = (pit) => ({ ...FRAME, mfd: { pit, aids: [] } });
const SCREENS_PIT = { screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative', current: 'pit', returnSec: 8, updatedAt: 1, active: true };

async function compactPitPage() {
  console.log('\nthe compact Pit stop page (Screens)');
  let t = 1e12;
  const h = widgetHarness('?style=screens', { now: () => t });
  h.update(withPit(PIT));
  h.setCursorReply({ ok: true, key: 'pit:FL PRESS:', name: 'FL PRESS:', updatedAt: 1, text: '138 kPa',
    race: [{ name: 'SERVE:', text: 'OFF' }, { name: 'PIT REQUEST:', text: 'NO' }], screen: SCREENS_PIT });
  await h.pollCursor();
  const rowOf = (key) => h.find(`.mfd__row[data-key="${key}"]`)[0];
  const attr = (key, a) => rowOf(key) && rowOf(key).getAttribute(a);
  check('the Pit stop page is up', h.rootEl.getAttribute('data-screen') === 'pit');
  check('a single-option row (DAMAGE: N/A) is marked quiet (not drawn)', attr('pit:DAMAGE:', 'data-quiet') === 'fixed');
  check('the brake change, off, is marked quiet', attr('pit:REPLACE BRAKES:', 'data-quiet') === 'parked');
  check('an adjustable row is drawn', attr('pit:VIRTUAL ENERGY:', 'data-quiet') === null && attr('pit:VIRTUAL ENERGY:', 'data-half') === null);
  check('the all-four TIRES row is a full line', attr('pit:TIRES:', 'data-half') === null);
  check('the four tyre corners are a 2×2',
    ['FL', 'FR', 'RL', 'RR'].every((c) => attr(`pit:${c} TIRE:`, 'data-half') === 'true'));
  check('…in the sim\'s FL FR RL RR order (the grid reads like the car)',
    h.find('.mfd__row[data-half="true"]').map((r) => r.getAttribute('data-key')).filter((k) => /TIRE/.test(k)).join() ===
      'pit:FL TIRE:,pit:FR TIRE:,pit:RL TIRE:,pit:RR TIRE:');
  check('pressures pair up too', attr('pit:FL PRESS:', 'data-half') === 'true' && attr('pit:FR PRESS:', 'data-half') === 'true');
  check('an F/R twin pairs (brake ducts)', attr('pit:F BRAKE DUCT:', 'data-half') === 'true' && attr('pit:R BRAKE DUCT:', 'data-half') === 'true');
  check('a lone R row does not', attr('pit:R WING:', 'data-half') === null);
  check('SERVE | PIT REQUEST share a line', attr('race:SERVE:', 'data-half') === 'true' && attr('race:PIT REQUEST:', 'data-half') === 'true');
  const label = (key) => rowOf(key).querySelector('.mfd__label').textContent;
  check('a tyre corner is labelled by its corner alone', label('pit:FL TIRE:') === 'FL', label('pit:FL TIRE:'));
  check('…other rows keep the sim label', label('pit:FL PRESS:') === 'FL PRESS' && label('pit:TIRES:') === 'TIRES');
  check('the cursor row is highlighted', attr('pit:FL PRESS:', 'data-selected') === 'true');

  const on = PIT.map((r) => (r.name === 'REPLACE BRAKES:' ? { ...r, currentSetting: 1, currentText: 'Yes' } : r));
  t += 5000;
  h.update(withPit(on));
  check('the brake change switched ON is drawn (the state worth a line)', attr('pit:REPLACE BRAKES:', 'data-quiet') === null);

  const classic = widgetHarness('?style=classic');
  classic.update(withPit(PIT));
  const cRow = classic.find('.mfd__row[data-key="pit:FL TIRE:"]')[0];
  check('Classic keeps the full label', cRow.querySelector('.mfd__label').textContent === 'FL TIRE');

  const css = read('overlay', 'css', 'mfd-screens.css');
  const overlayCss = read('overlay', 'css', 'overlay.css');
  const hintRules = css.split('}').filter((r) => /data-half|data-quiet/.test(r));
  check('every compact-page rule is scoped to the Screens Pit page',
    hintRules.length >= 3 && hintRules.every((r) => /\.mfds__page\[data-screen="pit"\]/.test(r)), hintRules.length);
  check('the Classic stylesheet never reads the hints', !/data-half|data-quiet/.test(overlayCss));
  check('the pit page still scrolls as a fallback (a long menu)', /\.mfds__page\[data-screen="pit"\],\s*\.mfds__page\[data-screen="aids"\]\s*\{\s*overflow-y: auto/.test(css));

  // A value changed from the wheel must not be overwritten by a telemetry
  // frame carrying the menu from before the change (the provider polls LMU
  // every 500 ms): the number used to flick forward, back, forward.
  t += 5000;
  h.setCursorReply({ ok: true, key: 'pit:VIRTUAL ENERGY:', name: 'VIRTUAL ENERGY:', updatedAt: 2, text: '79%', race: [], screen: SCREENS_PIT });
  await h.pollCursor();
  const ve = () => rowOf('pit:VIRTUAL ENERGY:').querySelector('.mfd__value').textContent;
  check('a + from the wheel shows at once (from the cursor poll)', ve() === '79%', ve());
  t += 100;
  h.update(withPit(PIT));
  check('…and a stale frame does not put the old value back', ve() === '79%', ve());
  t += 1000;
  h.update(withPit(PIT));
  check('…the frame is believed again once the hold has passed', ve() === '78%', ve());

  // Coalesced refreshes never drop the last one.
  let pending = [];
  const r2 = widgetHarness('?style=screens', {
    now: () => t,
    state: () => new Promise((resolve) => pending.push(resolve)),
  });
  r2.update(withPit(PIT));
  r2.setCursorReply({ ok: true, key: 'pit:VIRTUAL ENERGY:', name: 'VIRTUAL ENERGY:', updatedAt: 1, race: [], screen: SCREENS_PIT });
  await r2.pollCursor();
  r2.setCursorReply({ ok: true, key: 'pit:VIRTUAL ENERGY:', name: 'VIRTUAL ENERGY:', updatedAt: 2, text: '79%', race: [], screen: SCREENS_PIT });
  await r2.pollCursor();
  r2.setCursorReply({ ok: true, key: 'pit:VIRTUAL ENERGY:', name: 'VIRTUAL ENERGY:', updatedAt: 3, text: '80%', race: [], screen: SCREENS_PIT });
  await r2.pollCursor();
  const reads = () => r2.fetches.filter(([u]) => String(u).indexOf('/api/mfd/state') === 0).length;
  check('two changes during one read: one read in flight', reads() === 1, reads());
  const fresh = PIT.map((r) => (r.name === 'VIRTUAL ENERGY:' ? { ...r, currentText: '80%' } : r));
  pending.shift()({ ok: true, json: () => Promise.resolve({ ok: true, pit: fresh }) });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  check('…and exactly one more when it returns (the last change is read back)', reads() === 2, reads());
}

/* ------------------------------ pure helpers ----------------------------- */

function pureHelpers() {
  console.log('\nmfd-screens.js helpers');
  const sb = { window: {}, document: {} };
  vm.createContext(sb);
  vm.runInContext(read('overlay', 'js', 'widgets', 'mfd-screens.js'), sb);
  const P = sb.window.ApexMfdScreens;
  const list = [{ slotId: 1 }, { slotId: 2 }, { slotId: 3, isPlayer: true }, { slotId: 4 }];
  const w = P.relativeWindow(list).map((e) => (e ? e.slotId : '-')).join();
  check('relativeWindow: fixed length, you centred, blanks where no car', w === '-,1,2,3,4,-,-', w);
  check('relativeWindow: no player → all blank', P.relativeWindow([{ slotId: 1 }]).every((e) => e === null));
  check('IDS match the server', P.IDS.join() === scr.MFD_SCREEN_IDS.join());

  const tyres = read('overlay', 'js', 'widgets', 'tyres.js');
  const num = (re) => Number((tyres.match(re) || [])[1]);
  check('tyre window matches the Tyre Temps widget (under / over)',
    num(/var WINDOW_BELOW_C = (\d+)/) === P.WINDOW_BELOW_C && num(/var WINDOW_ABOVE_C = (\d+)/) === P.WINDOW_ABOVE_C,
    P.WINDOW_BELOW_C + '/' + P.WINDOW_ABOVE_C);
  check('tyre near-window matches too',
    num(/var NEAR_BELOW_C = (\d+)/) === P.NEAR_BELOW_C && num(/var NEAR_ABOVE_C = (\d+)/) === P.NEAR_ABOVE_C,
    P.NEAR_BELOW_C + '/' + P.NEAR_ABOVE_C);
  check('wear buckets match (> 0.4 good, > 0.15 low)', /w > 0\.4\) return "good"/.test(tyres) && /w > 0\.15\) return "low"/.test(tyres) &&
    P.wearBucket(0.41) === 'good' && P.wearBucket(0.4) === 'low' && P.wearBucket(0.15) === 'crit');
  const e = P.energyView({ levelLiters: -1, virtualEnergyPct: 40, pitThisLap: true, pitThisLapReason: 'energy' });
  check('energyView: VE hero, unknown fuel is null, alarm names energy', e.hasVe && e.fuel === null && e.pitThisLap === 'energy');
}

/* -------------------------------- the chain ------------------------------- */

function settingsChain() {
  console.log('\nthe settings chain');
  const main = read('electron', 'main.js');
  const serverTs = read('src', 'server', 'index.ts');
  const panelJs = read('electron', 'control-panel', 'control-panel.js');
  const ingame = read('overlay', 'ingame.html');
  const widget = read('overlay', 'widget.html');
  const vr = read('overlay', 'vr.html');

  check("main: WIDGET_MODES.mfd gains 'screens' after the Classic two", /mfd: \['stack', 'row', 'screens'\]/.test(main));
  check('main: the catalog STYLE dropdown lists Screens', /id: 'screens', label: 'Screens/.test(main) && /designsLabel: 'STYLE'/.test(main));
  check('main: mfdScreens default', /mfdScreens: \{ screens: \['relative', 'pit', 'tyres', 'energy', 'aids'\], home: 'relative', returnSec: 8 \}/.test(main));
  check('main: the loader normalises it', /mfdScreens: normalizeMfdScreens\(stored\.mfdScreens/.test(main));
  check('main: settings:update merges it', /partial\.mfdScreens && typeof partial\.mfdScreens === 'object'/.test(main));
  check('main: a change re-pushes appearance', /JSON\.stringify\(next\.mfdScreens\) !== JSON\.stringify\(current\.mfdScreens\)/.test(main));
  check('main: it rides the appearance payload', /mfdScreens: s\.mfdScreens \|\|/.test(main));
  check('main: the MFD card gets it', /mfdScreens: o\.id === 'mfd' \? settings\.mfdScreens : undefined/.test(main));
  check('server: setAppearance names mfdScreens (it drops unknown keys)', /next\?\.mfdScreens && typeof next\.mfdScreens === 'object'/.test(serverTs));
  check('panel: a self-contained mfdScreensRow builder', /function mfdScreensRow\(o\)/.test(panelJs));
  check('panel: the MFD card calls it', /if \(o\.mfdScreens\) li\.appendChild\(mfdScreensRow\(o\)\)/.test(panelJs));
  check('pages: ingame + widget load mfd-screens.js before mfd.js',
    [ingame, widget].every((p) => p.indexOf('widgets/mfd-screens.js') > 0 && p.indexOf('widgets/mfd-screens.js') < p.indexOf('widgets/mfd.js')));
  check('pages: ingame + widget link mfd-screens.css', [ingame, widget].every((p) => /css\/mfd-screens\.css/.test(p)));
  check('VR page untouched: no Screens script', !/mfd-screens/.test(vr));
}

/* ------------------------- the panel's Screens editor ---------------------- */

/** Run the real mfdScreensRow out of control-panel.js against the stub DOM. */
function panelEditor() {
  console.log('\nthe panel builder (control-panel.js mfdScreensRow)');
  const src = read('electron', 'control-panel', 'control-panel.js');
  const at = src.indexOf('  function mfdScreensRow(o) {');
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf('{', at); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) {
      end = i + 1;
      break;
    }
  }
  check('the builder is found', at > 0 && end > at);
  const sent = [];
  const docListeners = [];
  const sandbox = {
    console,
    Map,
    Number,
    String,
    parseInt,
    document: {
      createElement: makeElement,
      addEventListener: (t, fn) => docListeners.push([t, fn]),
    },
    window: { apex: { updateSettings: (p) => sent.push(JSON.parse(JSON.stringify(p))) } },
  };
  vm.createContext(sandbox);
  const build = vm.runInContext(`${src.slice(at, end)}\nmfdScreensRow;`, sandbox);
  const o = { id: 'mfd', design: 'stack', mfdScreens: { screens: ['pit', 'relative'], home: 'relative', returnSec: 8 } };
  const w = build(o);
  check('hidden while the style is Classic', w.hidden === true);
  const items = w.querySelectorAll('.mfdscr__item');
  check('lists every page, the chosen ones first in their order', items.map((i) => i.dataset.screen).join() === 'pit,relative,tyres,energy,aids', items.map((i) => i.dataset.screen).join());
  const box = (id) => w.querySelectorAll('.mfdscr__item').find((i) => i.dataset.screen === id).children[0];
  check('chosen pages ticked, the rest not', box('pit').checked && box('relative').checked && !box('tyres').checked);
  box('tyres').checked = true;
  box('tyres').listeners.change[0]();
  check('ticking a page sends the list', sent.length === 1 && sent[0].mfdScreens.screens.join() === 'pit,relative,tyres', JSON.stringify(sent[0]));
  const relItem = w.querySelectorAll('.mfdscr__item').find((i) => i.dataset.screen === 'relative');
  relItem.children[2].listeners.click[0]();
  check('▲ moves a page earlier', sent[1].mfdScreens.screens.join() === 'relative,pit,tyres', sent[1].mfdScreens.screens.join());
  const ret = w.querySelectorAll('select').find((s) => s.id === 'mfdscr-return-mfd');
  ret.value = '0';
  ret.listeners.change[0]();
  check('RETURN → Never sends 0', sent[2].mfdScreens.returnSec === 0);
  check('home rides along', sent[2].mfdScreens.home === 'relative');
  check('one delegated listener follows the STYLE dropdown', docListeners.length === 1);
  docListeners[0][1]({ target: { id: 'design-mfd', value: 'screens' } });
  check('…and shows the editor when STYLE → Screens', w.hidden === false);
  build(o);
  check('re-rendering the card adds no second listener', docListeners.length === 1);
}

(async () => {
  pureHelpers();
  panelEditor();
  await actionsRouting();
  await routeRouting();
  await widgetRoundTrip();
  await compactPitPage();
  settingsChain();
  cursor.moveCursorLive = realMove;
  cursor.stepSelected = realStep;
  scr._setClock(null);
  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
