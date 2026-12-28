#!/usr/bin/env node
/**
 * Wheel button bindings hold a LIST per direction (Christmas 2026 request: a GT
 * rim and a Formula rim both cycling the Classic dash page, no rebinding on a
 * rim swap).
 *
 * Pins: old single-button settings load as one-item lists; the on-disk shape an
 * OLDER build still reads (first button where it always was); add / replace /
 * remove / clear; any listed button fires the action; the Bindings row renders
 * one chip per button plus an add chip and sends the right edits; main.js and
 * the engineer PTT chip are wired to the list.
 *
 * Run: `npm run test:wheel-bindings`.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const W = require(path.join(ROOT, 'electron', 'wheelBindings.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};
const J = (v) => JSON.stringify(v);

const GT = 'Fanatec ClubSport Wheel Base V2.5';
const TOURER = 'Simucube 2 Pro';

/** normalizeWheelBindings exactly as builds up to 1.3.34-beta.1 had it. */
function oldBuildNormalize(from) {
  const out = {};
  if (!from) return out;
  for (const [actionId, entry] of Object.entries(from)) {
    if (typeof actionId !== 'string' || !entry || typeof entry !== 'object') continue;
    const clean = {};
    for (const dir of ['inc', 'dec']) {
      const b = entry[dir];
      if (b && typeof b.device === 'string' && Number.isFinite(b.button) && b.button > 0) {
        clean[dir] = { device: b.device, button: Math.round(b.button) };
      }
    }
    if (clean.inc || clean.dec) out[actionId] = clean;
  }
  return out;
}

console.log('\n1) migration: old single-button settings');
{
  const legacy = {
    'dash.page': { inc: { device: GT, button: 5, label: 'btn 5' } },
    'pit.value': { inc: { device: GT, button: 7 }, dec: { device: GT, button: 8 } },
    junk: { inc: { device: '', button: 3 } },
    bad: 'nope',
    zero: { inc: { device: GT, button: 0 } },
  };
  const n = W.normalizeWheelBindings(legacy);
  check('a legacy pulse binding loads as a one-item list', J(W.buttonsFor(n['dash.page'], 'inc')) === J([{ device: GT, button: 5 }]), J(n['dash.page']));
  check('a legacy delta binding keeps both directions', W.buttonsFor(n['pit.value'], 'inc').length === 1 && W.buttonsFor(n['pit.value'], 'dec')[0].button === 8);
  check('malformed entries are dropped, not trusted', !n.junk && !n.bad && !n.zero, Object.keys(n).join(','));
  check('a one-button binding is stored exactly as before (no `also`)', J(n['dash.page']) === J({ inc: { device: GT, button: 5 } }));
  check('normalising is idempotent', J(W.normalizeWheelBindings(n)) === J(n));
  check('null / array input gives an empty map', J(W.normalizeWheelBindings(null)) === '{}' && J(W.normalizeWheelBindings([1])) === '{}');
  const arr = W.normalizeWheelBindings({ a: { inc: [{ device: GT, button: 1 }, { device: TOURER, button: 2 }] } });
  check('a plain array per direction is read too', W.buttonsFor(arr.a, 'inc').length === 2 && arr.a.inc.device === GT && arr.a.also.inc[0].device === TOURER, J(arr.a));
}

console.log('\n2) add a second wheel');
let map;
{
  map = W.normalizeWheelBindings({ 'dash.page': { inc: { device: GT, button: 5 } } });
  const r = W.editWheelBinding(map, 'dash.page', 'inc', { device: TOURER, button: 12 }, null);
  check('binding from another device ADDS rather than replaces', r.changed && W.buttonsFor(r.bindings['dash.page'], 'inc').length === 2, J(r.bindings));
  check('the first button stays where older builds look for it', J(r.bindings['dash.page'].inc) === J({ device: GT, button: 5 }));
  check('the extra goes in `also`', J(r.bindings['dash.page'].also) === J({ inc: [{ device: TOURER, button: 12 }] }));
  check('the input map is not mutated', W.buttonsFor(map['dash.page'], 'inc').length === 1);
  const old = oldBuildNormalize(r.bindings);
  check('an OLDER build reading it keeps the first button (channel switch safe)', J(old['dash.page']) === J({ inc: { device: GT, button: 5 } }), J(old));
  const back = W.normalizeWheelBindings(JSON.parse(J(r.bindings)));
  check('it round-trips through JSON + load', J(back) === J(r.bindings));
  map = r.bindings;

  const same = W.editWheelBinding(map, 'dash.page', 'inc', { device: TOURER, button: 12 }, null);
  check('adding the same button again is a no-op, flagged duplicate', !same.changed && same.duplicate);
  const sameBtnOtherDev = W.editWheelBinding(map, 'dash.page', 'inc', { device: TOURER, button: 5 }, null);
  check('the same number on a different device is a different button', sameBtnOtherDev.changed && W.buttonsFor(sameBtnOtherDev.bindings['dash.page'], 'inc').length === 3);
  const dec = W.editWheelBinding(map, 'dash.page', 'dec', { device: TOURER, button: 13 }, null);
  check('directions are independent lists', W.buttonsFor(dec.bindings['dash.page'], 'inc').length === 2 && W.buttonsFor(dec.bindings['dash.page'], 'dec').length === 1);
  const fresh = W.editWheelBinding({}, 'new.action', 'inc', { device: GT, button: 1 }, null);
  check('first binding on an unbound action', J(fresh.bindings) === J({ 'new.action': { inc: { device: GT, button: 1 } } }));
  let full = { bindings: {} };
  for (let i = 1; i <= W.MAX_PER_DIR; i++) full = W.editWheelBinding(full.bindings, 'a', 'inc', { device: GT, button: i }, null);
  const over = W.editWheelBinding(full.bindings, 'a', 'inc', { device: GT, button: 99 }, null);
  check(`capped at ${W.MAX_PER_DIR} per direction`, over.full && !over.changed && W.buttonsFor(full.bindings.a, 'inc').length === W.MAX_PER_DIR);
}

console.log('\n3) any listed button fires the action');
{
  const hitsGt = W.matchWheelPress(map, GT, 5);
  const hitsTourer = W.matchWheelPress(map, TOURER, 12);
  check('the GT wheel button fires dash.page', J(hitsGt) === J([{ actionId: 'dash.page', dir: 'inc' }]), J(hitsGt));
  check('the tourer wheel button fires dash.page too', J(hitsTourer) === J([{ actionId: 'dash.page', dir: 'inc' }]), J(hitsTourer));
  check('an unbound button fires nothing', W.matchWheelPress(map, TOURER, 5).length === 0 && W.matchWheelPress(map, 'Other', 12).length === 0);
  const legacyHits = W.matchWheelPress({ x: { dec: { device: GT, button: 3, label: 'btn 3' } } }, GT, 3);
  check('a raw legacy entry still matches (dec)', J(legacyHits) === J([{ actionId: 'x', dir: 'dec' }]));
  check('a press when nothing is bound', W.matchWheelPress(undefined, GT, 1).length === 0);
}

console.log('\n4) replace / remove / clear');
{
  const rep = W.editWheelBinding(map, 'dash.page', 'inc', { device: TOURER, button: 14 }, { device: TOURER, button: 12 });
  check('replace swaps that one button in place', J(W.buttonsFor(rep.bindings['dash.page'], 'inc')) === J([{ device: GT, button: 5 }, { device: TOURER, button: 14 }]));
  const repDup = W.editWheelBinding(map, 'dash.page', 'inc', { device: GT, button: 5 }, { device: TOURER, button: 12 });
  check('rebinding a chip to a button already in the list folds them', repDup.duplicate && J(W.buttonsFor(repDup.bindings['dash.page'], 'inc')) === J([{ device: GT, button: 5 }]));
  const repSelf = W.editWheelBinding(map, 'dash.page', 'inc', { device: GT, button: 5 }, { device: GT, button: 5 });
  check('rebinding a chip to itself changes nothing', !repSelf.changed && !repSelf.duplicate);
  const rem = W.editWheelBinding(map, 'dash.page', 'inc', null, { device: GT, button: 5 });
  check('removing the first promotes the next into its place', J(rem.bindings['dash.page']) === J({ inc: { device: TOURER, button: 12 } }), J(rem.bindings));
  const remAll = W.editWheelBinding(rem.bindings, 'dash.page', 'inc', null, { device: TOURER, button: 12 });
  check('removing the last button drops the action', !('dash.page' in remAll.bindings));
  const clr = W.editWheelBinding(map, 'dash.page', 'inc', null, null);
  check('null + no target clears the direction', !('dash.page' in clr.bindings) && clr.changed);
  const remMissing = W.editWheelBinding(map, 'dash.page', 'inc', null, { device: 'nope', button: 1 });
  check('removing a button that is not there is a no-op', !remMissing.changed);
}

console.log('\n5) the renderer view');
{
  const ui = W.wheelForUi(map['dash.page'], (n) => (n > 200 ? 'hat 1 up' : `btn ${n}`));
  check('lists with labels per direction', ui && ui.inc.length === 2 && ui.inc[0].label === 'btn 5' && ui.dec.length === 0, J(ui));
  check('nothing bound → null', W.wheelForUi(undefined) === null && W.wheelForUi({}) === null);
  const { describeButton } = require(path.join(ROOT, 'electron', 'gamepad.js'));
  const hat = W.wheelForUi({ inc: { device: GT, button: 201 } }, describeButton);
  check('hat labels are derived, not stored', hat.inc[0].label === 'hat 1 up', hat.inc[0].label);
}

console.log('\n6) the Bindings row (vm, fake DOM)');
(async () => {
  const src = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'control-panel.js'), 'utf8').replace(/\r\n/g, '\n');
  const start = src.indexOf('  function shortDevice(');
  const end = src.indexOf("  /**\n   * The VR tab's own short list");
  check('bindingRow found in control-panel.js', start > 0 && end > start);

  class El {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.attrs = {};
      this.listeners = {};
      this.className = '';
      this.textContent = '';
      this.innerHTML = '';
      this.title = '';
    }
    appendChild(c) {
      this.children.push(c);
      return c;
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    }
    removeAttribute(k) {
      delete this.attrs[k];
    }
    addEventListener(t, fn) {
      (this.listeners[t] = this.listeners[t] || []).push(fn);
    }
    async fire(t) {
      for (const fn of this.listeners[t] || []) await fn({ preventDefault() {} });
    }
    focus() {}
    all() {
      return [this, ...this.children.flatMap((c) => c.all())];
    }
    find(cls) {
      return this.all().filter((e) => (' ' + e.className + ' ').includes(' ' + cls + ' '));
    }
  }

  const calls = [];
  const toasts = [];
  let nextCapture = null;
  const ctx = {
    document: { createElement: (t) => new El(t) },
    window: {
      apex: {
        wheelBind: async (...a) => {
          calls.push(a);
          return { ok: true };
        },
        wheelCapture: async () => nextCapture,
        actionBind: async () => ({ ok: true }),
        actionRun: async () => ({ ok: true }),
      },
    },
    showToast: (t) => toasts.push(t),
    renderBindings: async () => {},
    eventToAccelerator: () => '',
    setTimeout,
  };
  vm.createContext(ctx);
  vm.runInContext(
    `let capturingBind = null;
     function stopBindCapture() {}
     async function commitBinding() {}
     ${src.slice(start, end)}
     this.bindingRow = bindingRow;`,
    ctx,
  );

  const action = {
    id: 'dash.page',
    label: 'Classic dash: next page',
    kind: 'pulse',
    binding: '',
    wheel: W.wheelForUi(map['dash.page']),
  };
  const row = ctx.bindingRow(action);
  const pills = row.find('binding-row__wheelpill');
  const add = row.find('binding-row__wheeladd');
  check('one chip per bound button', pills.length === 2, pills.length);
  check('two rims on one row: chips name the device', /btn 5 · Fanatec/.test(pills[0].children[0].textContent) && /btn 12 · Simucube/.test(pills[1].children[0].textContent), pills.map((p) => p.children[0].textContent).join(' | '));
  check('each chip has its own ×', pills.every((p) => p.find('binding-row__wheelx').length === 1));
  check('an add chip after them', add.length === 1 && /another/.test(add[0].textContent), add[0] && add[0].textContent);

  await pills[1].find('binding-row__wheelx')[0].fire('click');
  check('× removes exactly that button', J(calls.pop()) === J(['dash.page', 'inc', null, { device: TOURER, button: 12 }]));

  nextCapture = { ok: true, device: 'Logitech G Pro', button: 3, label: 'btn 3' };
  await add[0].fire('click');
  check('the add chip ADDS the next press (no target)', J(calls.pop()) === J(['dash.page', 'inc', { device: 'Logitech G Pro', button: 3 }, null]));
  check('…and says so', /^Bound to Logitech G Pro btn 3/.test(toasts.pop()));

  nextCapture = { ok: true, device: GT, button: 9, label: 'btn 9' };
  await pills[0].children[0].fire('click');
  check('clicking a chip rebinds that one (target = it)', J(calls.pop()) === J(['dash.page', 'inc', { device: GT, button: 9 }, { device: GT, button: 5 }]));

  nextCapture = { ok: false, error: 'timed out — no button pressed' };
  await add[0].fire('click');
  check('a timed-out capture binds nothing', calls.length === 0 && /timed out/.test(toasts.pop()));

  const bare = ctx.bindingRow({ id: 'x', label: 'X', kind: 'delta', binding: '', wheel: null });
  const adds = bare.find('binding-row__wheeladd');
  check('unbound delta row: two empty wheel chips, as before', adds.length === 2 && adds[0].textContent === '− wheel' && adds[1].textContent === '+ wheel', adds.map((a) => a.textContent).join(','));
  const one = ctx.bindingRow({ id: 'y', label: 'Y', kind: 'pulse', binding: '', wheel: W.wheelForUi({ inc: { device: GT, button: 2 } }) });
  check('one device on the row: chip shows the button only', one.find('binding-row__wheel')[0].textContent === 'btn 2');

  const clearBtn = row.find('hotkey__clear')[0];
  await clearBtn.fire('click');
  check('the row × clears the whole direction', J(calls.pop()) === J(['dash.page', 'inc', null]));

  console.log('\n7) wiring');
  const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  check('settings load goes through wheelBindings.normalizeWheelBindings', /require\('\.\/wheelBindings'\)\.normalizeWheelBindings\(from\)/.test(main));
  check('a press fires every matching action via matchWheelPress', /matchWheelPress\(loadSettings\(\)\.wheelBindings, device, button\)/.test(main));
  check('wheel:bind edits via editWheelBinding with a target', /editWheelBinding\(current\.wheelBindings, actionId, dir, binding \|\| null, target \|\| null\)/.test(main));
  check('actions:list sends lists to the renderer', /wheel: wheelForUi\(settings\.wheelBindings\[a\.id\], describeButton\)/.test(main));
  const preload = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
  check('preload forwards the target', /invoke\('wheel:bind', actionId, dir, binding, target \|\| null\)/.test(preload));
  const eng = fs.readFileSync(path.join(ROOT, 'electron', 'control-panel', 'engineer-panel.js'), 'utf8');
  check('engineer PTT chip reads the list', /action\.wheel\.inc\) \|\| \[\]/.test(eng) && /wheel\.map\(/.test(eng));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
