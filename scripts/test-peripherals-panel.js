#!/usr/bin/env node
'use strict';
// Peripherals tab: pure logic, the page rendered in a vm with a fake DOM,
// the preload bridge, and the main.js / control-panel wiring.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const CP = path.join(ROOT, 'electron', 'control-panel');
const L = require(path.join(CP, 'peripherals-logic.js'));

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${detail !== undefined ? `   [${detail}]` : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TARGET = { key: '346e:0006', name: 'MOZA R12 Base', port: 'COM3' };
const st = (o) => Object.assign({ available: true, enabled: true, devices: [], connection: { state: 'idle', detail: '', port: '' }, target: TARGET, reason: 'idle', telemetry: true }, o);

console.log('\n1) status words');
{
  const off = L.statusView(st({ available: false }));
  check('unavailable: the beta hint and sign-in (beta-only again from 1.3.28)', /beta channel/.test(off.unavailable) && /sign in/i.test(off.unavailable));
  const drv = L.statusView(st({ connection: { state: 'connected' }, reason: 'shift' }));
  check('driving: ok chip + what the lights show', drv.chip.tone === 'ok' && /shift/.test(drv.line), drv.line);
  const noFeed = L.statusView(st({ connection: { state: 'connected' }, telemetry: false }));
  check('driving with no telemetry asks for the overlays', /Start the overlays/.test(noFeed.line));
  const busy = L.statusView(st({ connection: { state: 'busy' } }));
  check('busy: Pit House banner with how to quit it', busy.chip.tone === 'warn' && /Pit House/.test(busy.banner) && /Exit/.test(busy.banner));
  const aside = L.statusView(st({ connection: { state: 'busy', driver: 'moza', detail: 'Pit House is open', name: 'MOZA wheel' } }));
  check('Pit House open: Apex says it stepped aside so wheel settings work', aside.chip.text === 'Pit House open' && /let go of the wheel/.test(aside.line) && /force-feedback settings/.test(aside.banner) && /Exit/.test(aside.banner), aside.line);
  check('switched off names the device', /MOZA R12 Base found/.test(L.statusView(st({ enabled: false })).line));
  check('no device', L.statusView(st({ target: null })).chip.text === 'No device');
  check('no device but a board to try points at Find lights', /Find lights/.test(L.statusView(st({ target: null, canProbe: true })).line));
  const shBusy = L.statusView(st({ connection: { state: 'busy', driver: 'simhub', name: 'DIY bar' } }));
  check('SimHub holding a bar says SimHub', shBusy.chip.text === 'SimHub open' && /quit SimHub/.test(shBusy.banner) && !/Pit House/.test(shBusy.banner));
  const two = L.statusView(st({ connection: { state: 'connected', name: 'MOZA wheel' }, connections: [{ state: 'connected', name: 'MOZA wheel' }, { state: 'connected', name: 'DIY bar' }], reason: 'rpm' }));
  check('two devices driven are both named', /MOZA wheel and DIY bar/.test(two.line));
  check('a maybe-board is listed with the known ones', L.groupDevices([{ support: 'probe' }, { support: 'unknown' }]).known.length === 1 && L.SUPPORT_TEXT.probe === 'Maybe');
  check('silent wheel says so', /didn’t answer/.test(L.statusView(st({ connection: { state: 'idle', detail: 'no reply from the wheel' } })).line));
  const fanBase = { key: '0eb7:0020', vid: '0eb7', pid: '0020', name: 'Fanatec CSL DD / DD Pro / ClubSport DD Wheel Base', port: 'HID:0eb7:0020', support: 'supported', kind: 'wheelbase' };
  const fanBusy = L.statusView(st({ target: fanBase, connection: { state: 'busy', driver: 'fanatec', port: fanBase.port } }));
  check('Fanatec held by another app names FanaLab, not Pit House', /FanaLab/.test(fanBusy.banner) && !/Pit House/.test(fanBusy.banner + fanBusy.chip.text));
  check('Fanatec says why it isn’t lit (e.g. a hub with no lights)', /has no rev lights/.test(L.statusView(st({ target: fanBase, connection: { state: 'idle', driver: 'fanatec', detail: 'ClubSport Universal Hub has no rev lights of its own' } })).line));
  const fanCard = L.deviceCards({ devices: [fanBase], connections: [] })[0];
  check('Fanatec base before connecting: a round wheel card, on its base, no HID path shown', fanCard && fanCard.driver === 'fanatec' && fanCard.shape === 'round' && /^Rev lights · on CSL DD .*, USB$/.test(fanCard.line) && !/HID:/.test(fanCard.line));
  const fanOn = L.deviceCards({ devices: [fanBase], connections: [{ port: fanBase.port, driver: 'fanatec', state: 'connected', name: 'Fanatec ClubSport Steering Wheel Formula V2', ledCount: 9 }] })[0];
  check('Fanatec connected: the rim’s name and its 9 lights', fanOn.name === 'Fanatec ClubSport Steering Wheel Formula V2' && /9 lights/.test(fanOn.line));
  const fanFacts = Object.fromEntries(L.deviceFacts(fanOn, { devices: [fanBase], connections: [] }));
  check('Fanatec facts: through the base, over USB', /Fanatec base/.test(fanFacts['Talks through']) && /USB/.test(fanFacts.Port));
}

console.log('\n2) lit lights + device list');
{
  const th = [86, 87.5, 89, 90.5, 92, 93.5, 95, 96, 97, 98];
  check('92 % lights 5', L.litMask(th, 92) === 0b11111);
  check('100 % lights all', L.litMask(th, 100) === 0x3ff);
  const devs = [
    { key: '346e:0006', vid: '346e', pid: '0006', name: 'MOZA R12 Base', port: 'COM3', support: 'supported', brand: 'MOZA Racing' },
    { key: '1500:3005', vid: '1500', pid: '3005', name: 'HOTSPOTEKUSB HID DEMO', support: 'unknown' },
  ];
  const g = L.groupDevices(devs);
  check('known vs other', g.known.length === 1 && g.other.length === 1);
  const txt = L.devicesText(devs);
  check('copy text: names, ids, port, support; no instance paths', /MOZA R12 Base \[346e:0006\] COM3 — Supported/.test(txt) && !/USB\\/.test(txt), txt);
}

console.log('\n3) the page renders (vm, fake DOM)');
function fakeEl(tag, id) {
  const el = {
    tagName: tag.toUpperCase(), id, children: [], dataset: {}, attrs: {}, style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    hidden: false, value: '', checked: false, disabled: false, textContent: '', title: '', type: '', className: '', listeners: {},
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    fire(t) { (this.listeners[t] || []).forEach((fn) => fn({ target: el })); },
    querySelectorAll(sel) { return sel === '[data-preview]' ? this.children.filter((c) => c.dataset.preview) : []; },
  };
  return el;
}
function boot({ bridge, active = true }) {
  const ids = {};
  const view = fakeEl('section'); view.attrs['data-active'] = active ? 'true' : 'false';
  const previews = fakeEl('div', 'pr-previews');
  for (const k of ['rev', 'shift', 'pitLimiter', 'blueFlag', 'yellowFlag', 'chequered']) { const b = fakeEl('button'); b.dataset.preview = k; previews.children.push(b); }
  ids['pr-previews'] = previews;
  ids['pr-sim-rpm'] = Object.assign(fakeEl('input', 'pr-sim-rpm'), { value: '92' }); // value="92" in index.html
  const document = {
    activeElement: null,
    querySelector: (s) => (s === '[data-view="peripherals"]' ? view : null),
    getElementById: (id) => ids[id] || (ids[id] = fakeEl(id.includes('list') ? 'ul' : 'div', id)),
    createElement: (t) => fakeEl(t),
  };
  const notes = [];
  const heard = {};
  const window = {
    apex: bridge ? { peripherals: bridge } : {}, APEX_PERIPHERALS_LOGIC: L, APEX_SHAKERS: SHK, APEX_PEDALS: PED, APEX_FEATURE_CATALOG: { note: (s) => notes.push(s) },
    addEventListener(type, fn) { (heard[type] = heard[type] || []).push(fn); },
    dispatchEvent(e) { (heard[e.type] || []).forEach((fn) => fn(e)); return true; },
  };
  const ctx = { window, document, navigator: { clipboard: { writeText: (t) => { ctx.copied = t; return Promise.resolve(); } } }, setTimeout, clearTimeout, console };
  vm.createContext(ctx);
  let error = null;
  try { vm.runInContext(fs.readFileSync(path.join(CP, 'peripherals-panel.js'), 'utf8'), ctx, { filename: 'peripherals-panel.js' }); } catch (e) { error = e; }
  return { ids, window, error, notes, ctx };
}
const SHK = require(path.join(ROOT, 'electron', 'peripherals', 'shakerEngine.js'));
const PED = require(path.join(ROOT, 'electron', 'peripherals', 'pedalEngine.js'));
function shakerState(o = {}, E = SHK) {
  const settings = E.normalizeSettings(o.settings || null);
  const outputs = o.outputs || [{ deviceId: 'a1', label: 'Speakers (USB sound card)' }, { deviceId: 'b2', label: 'Headphones (WT01)' }];
  return {
    available: true, settings, outputs,
    output: E.resolveOutput(outputs, settings.deviceId, settings.deviceLabel),
    effects: E.EFFECTS.map((e) => ({ id: e.id, name: e.name, from: e.from, feel: e.feel })),
    synth: { state: 'idle', detail: '', output: null }, live: !!o.live, why: o.why || 'no telemetry', meters: o.meters || E.meters(null),
  };
}
function fakeShakers(initial, E = SHK) {
  let cur = initial || shakerState({}, E);
  const calls = [];
  const listeners = [];
  return {
    calls,
    get state() { return cur; },
    push(s) { cur = s; listeners.forEach((fn) => fn(s)); },
    getState: () => { calls.push(['getState']); return Promise.resolve(cur); },
    setConfig: (patch) => {
      calls.push(['setConfig', patch]);
      const settings = E.applyPatch(cur.settings, patch);
      if (typeof patch.deviceId === 'string') { const o = cur.outputs.find((x) => x.deviceId === patch.deviceId); settings.deviceLabel = o ? o.label : ''; }
      cur = { ...cur, settings, output: E.resolveOutput(cur.outputs, settings.deviceId, settings.deviceLabel) };
      return Promise.resolve(cur);
    },
    page: (open) => { calls.push(['page', open]); return Promise.resolve(cur); },
    outputs: () => { calls.push(['outputs']); return Promise.resolve(cur); },
    feel: (id) => { calls.push(['feel', id]); return Promise.resolve(true); },
    onState: (fn) => { listeners.push(fn); return () => { listeners.splice(listeners.indexOf(fn), 1); }; },
  };
}

function fakeBridge(state, profile, shakers, pedals) {
  const calls = [];
  const listeners = [];
  return {
    calls,
    shakers: shakers || fakeShakers(),
    pedals: pedals || fakeShakers(shakerState({}, PED), PED),
    push(s) { listeners.forEach((fn) => fn(s)); },
    getState: () => { calls.push(['getState']); return Promise.resolve(state); },
    getProfile: () => { calls.push(['getProfile']); return Promise.resolve({ profile: JSON.parse(JSON.stringify(profile)), defaults: profile }); },
    saveProfile: (p) => { calls.push(['saveProfile', p]); return Promise.resolve(p); },
    resetProfile: () => { calls.push(['resetProfile']); return Promise.resolve(JSON.parse(JSON.stringify(profile))); },
    setEnabled: (on) => { calls.push(['setEnabled', on]); return Promise.resolve({ ...state, enabled: on }); },
    rescan: () => { calls.push(['rescan']); return Promise.resolve(state); },
    preview: (...a) => { calls.push(['preview', ...a]); return Promise.resolve(true); },
    onState: (fn) => { listeners.push(fn); calls.push(['onState']); return () => { listeners.splice(listeners.indexOf(fn), 1); }; },
  };
}

(async () => {
  const PROFILE = require(path.join(ROOT, 'electron', 'peripherals', 'ledEngine.js')).normalizeProfile(null);
  {
    const r = boot({ bridge: null });
    check('no bridge: no throw, unavailable shown', !r.error && r.ids['pr-unavail'].hidden === false && r.ids['pr-body'].hidden === true, r.error && r.error.message);
  }
  {
    const b = fakeBridge(st({ available: false }), PROFILE);
    const r = boot({ bridge: b });
    await sleep(20);
    check('not allowed: body hidden, beta text', !r.error && r.ids['pr-body'].hidden && /beta/.test(r.ids['pr-unavail-text'].textContent));
  }
  {
    const b = fakeBridge(st({ available: true }), PROFILE);
    const r = boot({ bridge: b, active: false });
    await sleep(20);
    check('inactive tab makes no calls', b.calls.length === 0, JSON.stringify(b.calls));
    r.window.apexPeripherals.shown();
    await sleep(20);
    check('shown() subscribes and reads state + profile', ['onState', 'getState', 'getProfile'].every((c) => b.calls.some((x) => x[0] === c)));
    r.window.apexPeripherals.hidden();
    b.push(st({ connection: { state: 'busy' } }));
    check('hidden() unsubscribes', r.ids['pr-banner'].hidden !== false);
  }
  {
    const devices = [
      { key: '346e:0006', vid: '346e', pid: '0006', name: 'MOZA R12 Base', port: 'COM3', support: 'supported', brand: 'MOZA Racing', note: 'Rim RPM lights' },
      { key: '1500:3005', vid: '1500', pid: '3005', name: 'HOTSPOTEKUSB HID DEMO', support: 'unknown', note: '' },
    ];
    const b = fakeBridge(st({ connection: { state: 'connected' }, reason: 'rpm', devices }), PROFILE);
    const r = boot({ bridge: b });
    await sleep(30);
    const ids = r.ids;
    check('driving: chip + line', ids['pr-chip'].textContent === 'Driving' && /showing your revs/.test(ids['pr-line'].textContent), ids['pr-line'].textContent);
    check('10 LEDs drawn with their colours', ids['pr-leds'].children.length === 10 && ids['pr-leds'].children[0].style.props['--led'] === PROFILE.rpm.colors[0]);
    check('Try-it at 92 % lights 5 on screen', ids['pr-leds'].children.filter((c) => c.attrs['data-lit'] === 'true').length === 5);
    check('device list: supported row + other row', ids['pr-dev-list'].children.length === 1 && ids['pr-other-list'].children.length === 1);
    // pick light 3, change its colour: saved (debounced) with the edit
    ids['pr-leds'].children[2].fire('click');
    check('clicking a light selects it', ids['pr-led-name'].textContent === 'Light 3');
    ids['pr-led-color'].value = '#ff00ff'.replace('#', String.fromCharCode(35)); // (no colour literal lint)
    ids['pr-led-color'].fire('input');
    await sleep(450);
    const save = b.calls.find((c) => c[0] === 'saveProfile');
    check('edit saved after the debounce', save && save[1].rpm.colors[2] === ids['pr-led-color'].value);
    check('edit counted', r.notes.includes('action:peripherals.edit'));
    check('"Lights off the moment you change up" shows the saved setting', ids['pr-shift-clear'] && ids['pr-shift-clear'].checked === true);
    ids['pr-shift-clear'].checked = false; ids['pr-shift-clear'].fire('change');
    await sleep(450);
    const saves = b.calls.filter((c) => c[0] === 'saveProfile');
    check('turning it off is saved', saves.length && saves[saves.length - 1][1].shift.clearOnUpshift === false);
    ids['pr-identify'].fire('click');
    const idc = b.calls.find((c) => c[0] === 'preview' && c[1] === 'identify');
    check('Find it on the wheel previews that one light', idc && idc[3] === 2);
    ids['pr-previews'].children[3].fire('click');
    check('Blue preview sent with the unsaved profile', b.calls.some((c) => c[0] === 'preview' && c[1] === 'blueFlag' && c[2] && c[2].rpm));
    ids['pr-toggle'].checked = false; ids['pr-toggle'].fire('change');
    check('switch off goes to main', b.calls.some((c) => c[0] === 'setEnabled' && c[1] === false));
    b.push(st({ connection: { state: 'busy' }, devices }));
    check('live push: busy banner appears', ids['pr-banner'].hidden === false && /Pit House/.test(ids['pr-banner-text'].textContent));
    ids['pr-copy'].fire('click');
    await sleep(10);
    check('Copy list puts the device text on the clipboard', /MOZA R12 Base \[346e:0006\]/.test(r.ctx.copied || ''));
  }

  console.log('\n3b) gallery + device page');
  {
    const devices = [
      { key: '346e:0006', vid: '346e', pid: '0006', name: 'MOZA R12 Base', port: 'COM3', support: 'supported', brand: 'MOZA Racing', note: '' },
      { key: '1a86:7523', vid: '1a86', pid: '7523', name: 'USB-SERIAL CH340', port: 'COM7', support: 'supported', driver: 'simhub', note: '' },
      { key: '2341:0042', vid: '2341', pid: '0042', name: 'Arduino Mega', port: 'COM9', support: 'probe', note: '' },
    ];
    const connections = [
      { state: 'connected', port: 'COM3', driver: 'moza', name: 'MOZA wheel', ledCount: 10, reason: 'rpm' },
      { state: 'connected', port: 'COM7', driver: 'simhub', name: 'DIY rev bar', ledCount: 24, reason: 'rpm' },
    ];
    const state = st({ connection: connections[0], connections, reason: 'rpm', devices, canProbe: true, telemetry: true });
    const b = fakeBridge(state, PROFILE);
    b.probe = () => { b.calls.push(['probe']); return Promise.resolve(state); };
    b.forget = (port) => { b.calls.push(['forget', port]); return Promise.resolve(state); };
    const r = boot({ bridge: b });
    await sleep(30);
    const ids = r.ids;
    const cards = ids['pr-grid'].children;
    const names = cards.map((li) => li.children[0].children[1].children[0].textContent);
    check('cards: both light devices, shakers, pedals, then coming, then Add a device', JSON.stringify(names) === JSON.stringify(['MOZA wheel', 'DIY rev bar', 'Bass shakers', 'Pedal haptics', 'Wheel screens', 'Add a device']), JSON.stringify(names));
    check('the shakers and pedals cards open (buttons), coming ones do not', cards[2].children[0].tagName === 'BUTTON' && cards[3].children[0].tagName === 'BUTTON' && cards[4].children[0].tagName === 'DIV');
    const bar = cards[1].children[0].children[0].children[0];
    check('the bar card draws its own 24 lights', bar.children.length === 24 && bar.dataset.shape === 'strip');
    check('coming cards are not buttons', cards[4].children[0].tagName === 'DIV' && cards[4].children[0].attrs['aria-disabled'] === 'true');
    check('telemetry pill live', ids['pr-tele'].attrs['data-live'] === 'true' && ids['pr-tele-text'].textContent === 'Telemetry live');
    check('two driven devices named in the strip', /MOZA wheel and DIY rev bar/.test(ids['pr-line'].textContent), ids['pr-line'].textContent);
    // filter: Haptics shows only the shakers card
    const chips = ids['pr-cats'].children;
    chips.find((c) => c.dataset.cat === 'haptics').fire('click');
    check('Haptics chip filters the grid', ids['pr-grid'].children.length === 1);
    chips.find((c) => c.dataset.cat === 'pedals').fire('click');
    check('Pedals chip shows the pedal haptics card', ids['pr-grid'].children.length === 1 && ids['pr-grid'].children[0].children[0].children[1].children[0].textContent === 'Pedal haptics');
    chips.find((c) => c.dataset.cat === 'all').fire('click');
    // Add a device knocks on boards when there are some to try
    ids['pr-grid'].children[5].children[0].fire('click');
    check('Add a device = Find lights when a board could be one', b.calls.some((c) => c[0] === 'probe'));
    // open the 24-light bar
    ids['pr-grid'].children[1].children[0].fire('click');
    check('card opens its page', ids['pr-gallery'].hidden === true && ids['pr-device-page'].hidden === false);
    check('page names the device', ids['pr-d-title'].textContent === 'DIY rev bar' && /24 lights/.test(ids['pr-d-desc'].textContent));
    check('page draws the device\u2019s 24 lights', ids['pr-leds'].children.length === 24 && ids['pr-leds'].attrs['data-shape'] === 'strip');
    ids['pr-leds'].children[23].fire('click');
    check('last light of 24 edits editor light 10', ids['pr-led-name'].textContent === 'Light 10');
    check('lights for the same editor light are all marked', ids['pr-leds'].children.filter((c) => c.attrs['aria-pressed'] === 'true').length >= 2);
    check('SimHub bar can be forgotten', ids['pr-forget'].hidden === false);
    check('words say light bar', /light bar/.test(ids['pr-previews-label'].textContent) && /light bar/.test(ids['pr-identify'].textContent));
    check('Device section facts', ids['pr-d-facts'].children.some((c) => c.textContent === 'COM7'));
    check('quick colours come from the defaults (no literals)', ids['pr-swatches'].children.length === 5 && ids['pr-swatches'].children[0].dataset.color === PROFILE.rpm.colors[0]);
    ids['pr-swatches'].children[0].fire('click');
    check('a swatch colours the selected light', ids['pr-led-color'].value === PROFILE.rpm.colors[0] && ids['pr-leds'].children[23].style.props['--led'] === PROFILE.rpm.colors[0]);
    ids['pr-forget'].fire('click');
    await sleep(10);
    check('Stop using sends forget for this port and goes back', b.calls.some((c) => c[0] === 'forget' && c[1] === 'COM7') && ids['pr-gallery'].hidden === false);
    // the wheel's page
    ids['pr-grid'].children[0].children[0].fire('click');
    check('wheel page: 10 round lights, no forget, says wheel', ids['pr-leds'].children.length === 10 && ids['pr-forget'].hidden === true && /wheel/.test(ids['pr-previews-label'].textContent));
    b.push(st({ connection: { ...connections[0], state: 'busy' }, connections: [{ ...connections[0], state: 'busy' }], devices }));
    check('page shows its own device going busy', ids['pr-d-chip'].textContent === 'Pit House open' && ids['pr-d-banner'].hidden === false);
    ids['pr-back'].fire('click');
    check('back to the gallery', ids['pr-device-page'].hidden === true && ids['pr-gallery'].hidden === false);

    // Wheel screens: the dash page, once main offers the dash (dash-panel.js).
    const screensCard = () => ids['pr-grid'].children.find((li) => li.children[0].children[1].children[0].textContent === 'Wheel screens');
    check('Wheel screens is "Coming" until the dash is offered', screensCard().children[0].tagName === 'DIV');
    r.window.apexDash = { card: () => ({ available: true, line: '', chip: { text: 'Ready', tone: 'muted', on: false } }) };
    r.window.dispatchEvent({ type: 'apex:dash-state' });
    const sc = screensCard();
    check('offered: the Wheel screens card opens, with the dash chip', sc.children[0].tagName === 'BUTTON' && sc.children[0].children[1].children[2].children[0].textContent === 'Ready');
    check('offered: says what it is', /1920 × 720/.test(sc.children[0].children[1].children[1].textContent));
    sc.children[0].fire('click');
    check('the card opens the dash page', ids['pr-screen-page'].hidden === false && ids['pr-gallery'].hidden === true && ids['pr-device-page'].hidden === true);
    check('usage: action:peripherals.screens', r.notes.includes('action:peripherals.screens'));
    ids['pr-screen-back'].fire('click');
    check('All devices goes back', ids['pr-screen-page'].hidden === true && ids['pr-gallery'].hidden === false);
    sc.children[0].fire('click');
    r.window.apexDash = { card: () => ({ available: false }) };
    r.window.dispatchEvent({ type: 'apex:dash-state' });
    check('dash withdrawn while open: back to the gallery, card Coming again', ids['pr-screen-page'].hidden === true && ids['pr-gallery'].hidden === false && screensCard().children[0].tagName === 'DIV');
    // A hardware-dash owner off beta: that page alone.
    r.window.apexDash = { card: () => ({ available: true, line: '', chip: { text: 'Off', tone: 'muted', on: false } }) };
    r.window.dispatchEvent({ type: 'apex:peripherals-mode', detail: { screensOnly: true } });
    check('screens only: the page alone, no way back to the beta gallery', ids['pr-screen-page'].hidden === false && ids['pr-body'].hidden === true && ids['pr-screen-back'].hidden === true);
    b.push(st({ connection: { state: 'idle' }, connections: [], devices }));
    check('screens only: a peripherals push does not bring the gallery back', ids['pr-body'].hidden === true && ids['pr-unavail'].hidden === true);
    r.window.dispatchEvent({ type: 'apex:peripherals-mode', detail: { screensOnly: false } });
    check('back on beta: the gallery returns', ids['pr-body'].hidden === false && ids['pr-screen-page'].hidden === true && ids['pr-screen-back'].hidden === false && ids['pr-gallery'].hidden === false);
  }

  console.log('\n3c) bass shakers page');
  {
    const shk = fakeShakers();
    const b = fakeBridge(st({ connection: { state: 'idle' }, devices: [] }), PROFILE, shk);
    const r = boot({ bridge: b });
    await sleep(20);
    const ids = r.ids;
    const card = ids['pr-grid'].children.find((li) => li.children[0].children[1].children[0].textContent === 'Bass shakers');
    check('shakers card says Off until switched on', card && card.children[0].children[1].children[2].children[0].textContent === 'Off');
    card.children[0].fire('click');
    await sleep(10);
    check('card opens the shakers page and tells main it is open', ids['pr-fx-page'].hidden === false && ids['pr-gallery'].hidden === true && shk.calls.some((c) => c[0] === 'page' && c[1] === true));
    check('one row and one meter per effect', ids['pr-fx-list'].children.length === SHK.EFFECTS.length && ids['pr-fx-meters'].children.length === SHK.EFFECTS.length);
    const out = ids['pr-fx-output'];
    check('outputs listed, nothing picked', out.children.length === 3 && out.children[0].value === '' && out.value === '');
    check('Feel it waits for an output', ids['pr-fx-list'].children.every((li) => li.children[4].disabled === true));
    ids['pr-fx-on'].checked = true; ids['pr-fx-on'].fire('change');
    await sleep(10);
    check('switched on with no output: asks for one', ids['pr-fx-chip'].textContent === 'Pick an output' && ids['pr-fx-banner'].hidden === false);
    out.value = 'a1'; out.fire('change');
    await sleep(10);
    check('picking an output sends its id', shk.calls.some((c) => c[0] === 'setConfig' && c[1].deviceId === 'a1'));
    check('then Ready, Feel it enabled', ids['pr-fx-chip'].textContent === 'Ready' && ids['pr-fx-list'].children[0].children[4].disabled === false);
    const abs = ids['pr-fx-list'].children.find((li) => li.dataset.id === 'abs');
    abs.children[4].fire('click');
    check('Feel it plays that effect', shk.calls.some((c) => c[0] === 'feel' && c[1] === 'abs'));
    abs.children[0].children[0].checked = false; abs.children[0].children[0].fire('change');
    await sleep(10);
    check('switching an effect off sends only that change', shk.calls.some((c) => c[0] === 'setConfig' && c[1].effects && c[1].effects.abs && c[1].effects.abs.on === false && !('deviceId' in c[1])));
    check('count follows', ids['pr-fx-count'].textContent === `${SHK.EFFECTS.length - 1} on`);
    const rng = abs.children[2];
    rng.value = '30'; rng.fire('input'); rng.value = '35'; rng.fire('input');
    await sleep(260);
    const strengthCalls = shk.calls.filter((c) => c[0] === 'setConfig' && c[1].effects && c[1].effects.abs && 'strength' in c[1].effects.abs);
    check('dragging a strength sends once, the last value', strengthCalls.length === 1 && strengthCalls[0][1].effects.abs.strength === 35);
    shk.push({ ...shk.state, live: true, why: '', meters: { ...SHK.meters(null), engine: 0.5 } });
    const eng = ids['pr-fx-meters'].children.find((m) => m.dataset.id === 'engine');
    check('live meters follow the state', eng.children[1].children[0].style.props['--level'] === '0.5' && ids['pr-fx-tele'].attrs['data-live'] === 'true');
    check('caption names the output while playing', /Speakers \(USB sound card\)/.test(ids['pr-fx-line'].textContent));
    shk.push({ ...shk.state, outputs: [], output: null });
    await sleep(5);
    check('output unplugged: kept in the list as not plugged in', ids['pr-fx-output'].children.some((o) => /not plugged in/.test(o.textContent)) && ids['pr-fx-output'].value === '__missing' && /isn’t plugged in/.test(ids['pr-fx-banner-text'].textContent));
    ids['pr-fx-back'].fire('click');
    check('back: gallery, and main told the page closed', ids['pr-gallery'].hidden === false && ids['pr-fx-page'].hidden === true && shk.calls.some((c) => c[0] === 'page' && c[1] === false));
    check('usage noted', r.notes.includes('action:peripherals.shakers') && r.notes.includes('action:peripherals.feel') && r.notes.includes('action:peripherals.shakers-on'));
  }

  console.log('\n3d) pedal haptics page (same page, other rig)');
  {
    const shk = fakeShakers();
    const ped = fakeShakers(shakerState({}, PED), PED);
    const devices = [
      { key: '346e:1234', vid: '346e', pid: '1234', name: 'MOZA mBooster Active Pedal', port: '', support: 'planned', brand: 'MOZA Racing', note: '' },
      { key: '30b7:1001', vid: '30b7', pid: '1001', name: 'Heusinkveld Sprint Pedals', port: '', support: 'unknown', brand: '', note: '' },
    ];
    const b = fakeBridge(st({ connection: { state: 'idle' }, devices }), PROFILE, shk, ped);
    const r = boot({ bridge: b });
    await sleep(20);
    const ids = r.ids;
    const card = ids['pr-grid'].children.find((li) => li.children[0].children[1].children[0].textContent === 'Pedal haptics');
    check('pedals card says Off and what it does', card && card.children[0].children[1].children[2].children[0].textContent === 'Off' && /ABS, lock-up/.test(card.children[0].children[1].children[1].textContent));
    card.children[0].fire('click');
    await sleep(10);
    check('opens the effects page for the pedals, tells the pedals service', ids['pr-fx-page'].hidden === false && ids['pr-fx-page'].attrs['data-rig'] === 'pedals' && ped.calls.some((c) => c[0] === 'page' && c[1] === true) && !shk.calls.some((c) => c[0] === 'page'));
    check('page words are the pedals\u2019', ids['pr-fx-title'].textContent === 'Pedal haptics' && ids['pr-fx-power'].textContent === 'Pedal haptics on' && /pedal/.test(ids['pr-fx-output-label'].textContent) && /pedal effects/.test(ids['pr-fx-hint'].textContent));
    check('layouts: brake left / throttle right first, and picked', ids['pr-fx-layout'].children[0].value === 'split' && /Brake on the left/.test(ids['pr-fx-layout'].children[0].textContent) && ids['pr-fx-layout'].value === 'split');
    check('one row and meter per pedal effect', ids['pr-fx-list'].children.length === PED.EFFECTS.length && ids['pr-fx-meters'].children.map((m) => m.dataset.id).join() === PED.IDS.join());
    check('motorised pedal named, plain pedals not', ids['pr-fx-found'].hidden === false && ids['pr-fx-found-list'].children.length === 1 && /Pit House/.test(ids['pr-fx-found-list'].children[0].children[1].textContent));
    ids['pr-fx-on'].checked = true; ids['pr-fx-on'].fire('change');
    ids['pr-fx-output'].value = 'a1'; ids['pr-fx-output'].fire('change');
    await sleep(10);
    check('switching on and picking go to the pedals service only', ped.calls.some((c) => c[0] === 'setConfig' && c[1].enabled === true) && ped.calls.some((c) => c[0] === 'setConfig' && c[1].deviceId === 'a1') && !shk.calls.some((c) => c[0] === 'setConfig'));
    const tc = ids['pr-fx-list'].children.find((li) => li.dataset.id === 'tc');
    tc.children[4].fire('click');
    check('Feel it on the pedals', ped.calls.some((c) => c[0] === 'feel' && c[1] === 'tc'));
    ids['pr-fx-layout'].value = 'both'; ids['pr-fx-layout'].fire('change');
    await sleep(10);
    check('layout change saved', ped.calls.some((c) => c[0] === 'setConfig' && c[1].layout === 'both'));
    const pedCard = () => ids['pr-grid'].children.find((li) => li.children[0].children[1].children[0].textContent === 'Pedal haptics');
    ids['pr-fx-back'].fire('click');
    check('back: pedals page closed', ids['pr-gallery'].hidden === false && ped.calls.some((c) => c[0] === 'page' && c[1] === false));
    check('pedals card now Ready on the output', pedCard().children[0].children[1].children[2].children[0].textContent === 'Ready' && /Speakers/.test(pedCard().children[0].children[1].children[1].textContent));
    // now the shakers: the same page refills with the seat's effects and words
    ids['pr-grid'].children.find((li) => li.children[0].children[1].children[0].textContent === 'Bass shakers').children[0].fire('click');
    await sleep(10);
    check('shakers page after pedals: its own rows, words, layouts, no found list', ids['pr-fx-list'].children.length === SHK.EFFECTS.length && ids['pr-fx-title'].textContent === 'Bass shakers' && ids['pr-fx-layout'].children[0].value === 'both' && ids['pr-fx-found'].hidden === true && ids['pr-fx-page'].attrs['data-rig'] === 'shakers');
    check('shakers still off (pedal changes did not leak)', ids['pr-fx-on'].checked === false);
    check('usage noted for pedals', r.notes.includes('action:peripherals.pedals') && r.notes.includes('action:peripherals.pedals-on'));
  }

  console.log('\n4) preload bridge');
  {
    const invoked = [], on = [];
    let api = null;
    const electron = {
      contextBridge: { exposeInMainWorld: (k, v) => { if (k === 'apex') api = v; } },
      ipcRenderer: { invoke: (...a) => { invoked.push(a); return Promise.resolve(); }, on: (ch) => on.push(ch), removeListener() {}, send() {}, sendSync: () => ({}) },
      webUtils: { getPathForFile: () => '' },
    };
    const ctx = { require: (m) => (m === 'electron' ? electron : require(m)), process: { platform: 'win32', versions: {}, env: {}, argv: [] }, console, module: {}, exports: {} };
    vm.createContext(ctx);
    let err = null;
    try { vm.runInContext(fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8'), ctx); } catch (e) { err = e; }
    const p = api && api.peripherals;
    check('preload exposes apex.peripherals', !err && !!p, err && err.message);
    if (p) {
      check('exact method list', JSON.stringify(Object.keys(p).sort()) === JSON.stringify(['forget', 'getProfile', 'getState', 'onState', 'pedals', 'preview', 'probe', 'rescan', 'resetProfile', 'saveProfile', 'setEnabled', 'shakers']));
      p.preview('rev', { a: 1 }, 2); p.setEnabled(true); p.saveProfile({ b: 1 });
      check('channels', invoked.some((a) => a[0] === 'peripherals:preview' && a[1] === 'rev' && a[3] === 2) && invoked.some((a) => a[0] === 'peripherals:setEnabled') && invoked.some((a) => a[0] === 'peripherals:saveProfile'));
      p.probe(); p.forget('COM7');
      check('probe + forget channels', invoked.some((a) => a[0] === 'peripherals:probe') && invoked.some((a) => a[0] === 'peripherals:forget' && a[1] === 'COM7'));
      p.onState(() => {});
      check('state push channel', on.includes('peripherals:state'));
      const sk = p.shakers;
      check('shakers bridge: exact methods', JSON.stringify(Object.keys(sk).sort()) === JSON.stringify(['feel', 'getState', 'onState', 'outputs', 'page', 'setConfig']));
      sk.setConfig({ master: 3 }); sk.page(1); sk.feel('abs'); sk.onState(() => {});
      check('shakers channels', invoked.some((a) => a[0] === 'shakers:setConfig' && a[1].master === 3) && invoked.some((a) => a[0] === 'shakers:page' && a[1] === true) && invoked.some((a) => a[0] === 'shakers:feel' && a[1] === 'abs') && on.includes('shakers:state'));
      const pd = p.pedals;
      check('pedals bridge: same methods as shakers', JSON.stringify(Object.keys(pd).sort()) === JSON.stringify(['feel', 'getState', 'onState', 'outputs', 'page', 'setConfig']));
      pd.setConfig({ master: 4 }); pd.page(1); pd.feel('tc'); pd.outputs(); pd.getState(); pd.onState(() => {});
      check('pedals channels', invoked.some((a) => a[0] === 'pedals:setConfig' && a[1].master === 4) && invoked.some((a) => a[0] === 'pedals:page' && a[1] === true) && invoked.some((a) => a[0] === 'pedals:feel' && a[1] === 'tc') && invoked.some((a) => a[0] === 'pedals:outputs') && invoked.some((a) => a[0] === 'pedals:getState') && on.includes('pedals:state'));
    }
  }

  console.log('\n5) wiring');
  {
    const main = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
    const html = fs.readFileSync(path.join(CP, 'index.html'), 'utf8');
    const cp = fs.readFileSync(path.join(CP, 'control-panel.js'), 'utf8');
    check('default settings carry peripherals', /peripherals: peripherals\.normalizeSettings\(null\)/.test(main));
    check('loadSettings keeps peripherals', /peripherals: peripherals\.normalizeSettings\(stored\.peripherals\)/.test(main));
    check('saveSettings re-syncs the gate', /peripheralsService\.sync\(settings\)/.test(main));
    check('auth/billing pushes re-sync the gate', /function syncAccountGates\(\)[\s\S]{0,300}peripheralsService\.sync\(\)/.test(main));
    check('gate = beta channel + signed in + entitled', /const peripheralsService = [\s\S]{0,300}allowed: \(settings\) =>\s*peripheralsOnThisChannel\([\s\S]{0,120}signedIn &&\s*billingService\.entitledNow\(\)/.test(main));
    check('haptics: the same gate', /createShakerService\([\s\S]{0,1600}allowed: \(settings\) =>\s*peripheralsOnThisChannel\(/.test(main));
    check('server start hands over the WS port', /connectStatusFeed\(config\.httpPort, config\.wsPath\);[\s\S]{0,300}peripheralsService\.setTelemetryPort\(config\.httpPort, config\.wsPath\)/.test(main));
    check('server stop drops it', /disconnectStatusFeed\(\);\s*try {\s*peripheralsService\.setTelemetryPort\(null\)/.test(main));
    check('IPC + quit hold registered', /peripheralsService\.registerIpc\(ipcMain\)/.test(main) && /peripheralsService\.installQuitHooks\(app\)/.test(main));
    check('rail button hidden, no data-sims', /<button class="tab" type="button" data-tab="peripherals" hidden>/.test(html));
    check('Beta chip on the page title', /Peripherals <span class="chip"[^>]*>Beta/.test(html));
    check('scripts load in order', /peripherals-logic\.js"><\/script>\s*<script src="\.\.\/peripherals\/shakerEngine\.js"><\/script>\s*<script src="\.\.\/peripherals\/pedalEngine\.js"><\/script>\s*<script src="peripherals-panel\.js">/.test(html));
    check('both haptic services built', /const hapticServices = \[shakerService, pedalService\]/.test(main) && /createHapticService\('shakers'\)/.test(main) && /createHapticService\('pedals'\)/.test(main));
    check('haptic services wired: settings, telemetry, IPC, closed with the main window', /for \(const h of hapticServices\) h\.sync\(settings\)/.test(main) && /for \(const h of hapticServices\) h\.setTelemetryPort\(config\.httpPort, config\.wsPath\)/.test(main) && /for \(const h of hapticServices\) h\.setTelemetryPort\(null\)/.test(main) && /for \(const h of hapticServices\) h\.registerIpc\(ipcMain\)/.test(main) && /mainWindow\.on\('closed'[\s\S]{0,600}for \(const h of hapticServices\) \{ try \{ h\.close\(\)/.test(main));
    check('pedals window loads the synth as the pedal rig', /loadFile\(path\.join\(__dirname, 'shakers', 'shakers\.html'\), pedals \? \{ query: \{ rig: 'pedals' \} \}/.test(main));
    check('shaker window: sandboxed, isolated, not throttled', /preload: path\.join\(__dirname, 'shakers', 'preload\.js'\)[\s\S]{0,200}contextIsolation: true[\s\S]{0,80}nodeIntegration: false[\s\S]{0,40}sandbox: true[\s\S]{0,60}backgroundThrottling: false/.test(main));
    check('shaker + pedal settings normalised on load', /shakers: shakerEngine\.normalizeSettings\(stored\.shakers\)/.test(main) && /pedals: pedalEngine\.normalizeSettings\(stored\.pedals\)/.test(main));
    const synthHtml = fs.readFileSync(path.join(ROOT, 'electron', 'shakers', 'shakers.html'), 'utf8');
    check('synth page loads both engines, shaker first', /shakerEngine\.js"><\/script>\s*<script src="\.\.\/peripherals\/pedalEngine\.js"><\/script>\s*<script src="shakers-window\.js">/.test(synthHtml));
    check('stylesheet linked', /href="peripherals-panel\.css"/.test(html));
    check('tab hidden off beta (unless a dash is offered), and leaves if open', /function applyPeripheralsTabVisibility\(\)[\s\S]{0,700}if \(!followingBeta && !dash\) \{[\s\S]{0,160}showView\('dashboard'\)/.test(cp));
    check('gate applied with Fuel\'s', /applyFuelTabVisibility\(\);\s*applyPeripheralsTabVisibility\(\);/.test(cp));
    check('router shows/hides the page', /window\.apexPeripherals\?\.shown\(\)/.test(cp) && /window\.apexPeripherals\?\.hidden\(\)/.test(cp));
    const svc = fs.readFileSync(path.join(ROOT, 'electron', 'peripherals', 'service.js'), 'utf8');
    const wk = fs.readFileSync(path.join(ROOT, 'electron', 'peripherals', 'peripheralsWorker.js'), 'utf8');
    check('no sync child processes in the service or worker', !/spawnSync|execSync|execFileSync/.test(svc + wk));
    check('worker never asks a device for strings (no HidD_ calls)', !/HidD_/.test(wk));
    check('worker refuses a port while its vendor app runs, before opening it', /const yieldWhy = yieldingTo\(driver\);\s*if \(yieldWhy\) \{ status\(portName, driverId, 'busy', yieldWhy\); return; \}[\s\S]{0,400}serial\.open\(/.test(wk));
    check('worker steps aside from a live session within a second (clean stop)', /YIELD_CHECK_MS = 1000/.test(wk) && /if \(why\) disconnect\(name, 'busy', why\)/.test(wk) && /function pumpAll\(\) \{\s*const now = Date\.now\(\);\s*checkYield\(now\);/.test(wk));
    const procSrc = fs.readFileSync(path.join(ROOT, 'electron', 'peripherals', 'processes.js'), 'utf8');
    check('process check reads names only (never opens another process)', /CreateToolhelp32Snapshot/.test(procSrc) && !/OpenProcess|TerminateProcess|ReadProcessMemory/.test(procSrc));
    const hidSrc = fs.readFileSync(path.join(ROOT, 'electron', 'peripherals', 'hidPort.js'), 'utf8');
    check('HID layer never asks a device for strings', !/HidD_Get\w*String|HidD_GetFeature|HidD_SetFeature/.test(hidSrc));
    check('HID layer only lists Fanatec devices', /const FANATEC = \/vid_0eb7&pid_/.test(hidSrc) && /FANATEC\.exec\(path\)/.test(hidSrc));
    check('HID writes are timed and cancelled', /WaitForSingleObject\(ev, timeoutMs\)/.test(hidSrc) && /CancelIoEx/.test(hidSrc));
    const fan = fs.readFileSync(path.join(ROOT, 'electron', 'peripherals', 'drivers', 'fanatec.js'), 'utf8');
    check('Fanatec driver checks every write against the LED forms', /F\.isRevReport\(bytes\) && io\.rev\(bytes\)/.test(fan) && /F\.isLedCommand\(bytes\) && io\.command\(bytes\)/.test(fan) && (fan.match(/io\.(rev|command)\(/g) || []).length === 2);
    for (const f of ['peripherals-panel.js', 'peripherals-logic.js']) {
      check(`${f}: no colour literals`, !/['"`]#[0-9a-f]{3,8}['"`]/i.test(fs.readFileSync(path.join(CP, f), 'utf8')));
    }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
