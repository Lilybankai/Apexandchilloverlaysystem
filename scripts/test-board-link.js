/**
 * scripts/test-board-link.js — the PC's half of the phone's button board
 * (electron/board-link.js, board-state.js), against a fake Realtime server, a
 * fake phone and a fake clock. Needs dist/ for the registry check.
 */
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const B = require('../electron/board-link');
const S = require('../electron/board-state');

const UID = '11111111-1111-4111-8111-111111111111';
const PC = '22222222-2222-4222-8222-222222222222';
const PHONE = '33333333-3333-4333-8333-333333333333';
let passed = 0;
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
async function test(name, fn) {
  try { await fn(); passed++; } catch (err) { console.error(`FAIL ${name}\n`, err); process.exitCode = 1; }
}

function world(over = {}) {
  const w = { t: 1_000_000_000, user: UID, token: 'tok-1', sockets: [], ran: [], saved: null, ui: [], refuse: '', result: { ok: true }, state: { sim: 'lmu', onTrack: true, r: {}, race: null }, join: 'ok' };
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; w.sockets.push(this); setImmediate(() => { this.readyState = 1; this.onopen && this.onopen(); }); }
    send(text) {
      const m = JSON.parse(text);
      this.sent.push(m);
      const reply = (status) => setImmediate(() => this.onmessage && this.onmessage({ data: JSON.stringify({ topic: m.topic, event: 'phx_reply', ref: m.ref, payload: { status, response: {} } }) }));
      if (m.event === 'phx_join') reply(w.join);
      if (m.event === 'heartbeat' && !w.deaf) reply('ok');
    }
    close() { this.readyState = 3; }
  }
  w.link = B.createBoardLink({
    auth: { accessToken: async () => w.token, stateForUi: () => ({ signedIn: !!w.user, user: { id: w.user } }) },
    pcId: PC, url: 'https://x.supabase.co', apiKey: 'pub', WebSocket: Socket,
    store: { load: async () => over.phones || [], save: async (p) => { w.saved = p; } },
    enabled: over.enabled !== false, now: () => w.t,
    state: () => w.state, refuse: () => w.refuse, say: S.sayWhy,
    run: async (id, dir) => { w.ran.push([id, dir]); if (w.slow) await w.slow; if (w.throws) throw new Error('x'); return w.result; },
    onChange: (s) => w.ui.push(s),
  });
  w.sock = () => w.sockets[w.sockets.length - 1];
  w.out = () => w.sock().sent.filter((m) => m.event === 'broadcast').map((m) => m.payload.payload);
  /** Messages the phone can check and read. */
  w.heard = (key, id = PHONE) => w.out().filter((e) => e.to === id && e.mac && B.macMatches(key, e)).map((e) => JSON.parse(e.body));
  w.raw = async (payload) => { w.sock().onmessage({ data: JSON.stringify({ topic: `realtime:board:${UID}:${PC}`, event: 'broadcast', payload: { type: 'broadcast', event: 'm', payload } }) }); await settle(); };
  w.say = (key, msg, id = PHONE) => w.raw(B.seal(key, 'pc', id, msg));
  w.go = async (ms) => { for (let left = ms; left > 0; left -= 1000) { w.t += Math.min(1000, left); w.link.tick(); await settle(); } };
  w.press = (key, o = {}) => { const id = crypto.randomUUID(); return w.say(key, { t: 'press', id, action: 'pit.fuelFull', dir: 1, at: w.t, ...o }).then(() => o.id || id); };
  return w;
}
async function paired(over) {
  const w = world(over);
  await w.link.start(); await settle();
  const code = w.link.allow().state.code.text;
  await settle();
  const key = B.makeKey(UID, PC, code);
  await w.say(key, { t: 'hi', n: 'a', name: 'Pixel 9' });
  return { w, key, code };
}

(async () => {
  await test('the key and the signature are what the contract says', () => {
    const key = B.makeKey(UID.toUpperCase(), PC, 'abcd-efgh jkmn');
    assert.deepEqual(key, B.makeKey(UID, PC, 'ABCDEFGHJKMN'));
    assert.deepEqual(B.makeKey(UID, PC, '0011 ABCD EFGH'), B.makeKey(UID, PC, 'oOiL-abcd-efgh'));
    const env = B.seal(key, 'pc', PHONE, { t: 'bye' });
    console.log(`  key ${key.toString('hex')}\n  mac ${env.mac}`);
    assert.equal(env.body, '{"t":"bye"}');
    assert.ok(B.macMatches(key, env));
    for (const change of [{ to: PHONE }, { from: PC }, { body: '{"t":"hi"}' }]) assert.ok(!B.macMatches(key, { ...env, ...change }));
  });

  await test('codes are 12 clear letters, and never repeat', () => {
    const many = new Set(Array.from({ length: 500 }, B.makeCode));
    assert.equal(many.size, 500);
    for (const c of many) assert.match(c, /^[0-9A-HJKMNP-TV-Z]{12}$/);
    assert.equal(B.showCode('ABCDEFGHJKMN'), 'ABCD-EFGH-JKMN');
  });

  await test('nothing connects while it is off, signed out, or has no phone and no code', async () => {
    const off = world({ enabled: false }); await off.link.start(); await off.go(5000);
    assert.equal(off.sockets.length, 0);
    assert.equal(off.link.allow().ok, false);
    const none = world(); await none.link.start(); await none.go(5000);
    assert.equal(none.sockets.length, 0);
    none.user = null;
    assert.equal(none.link.allow().ok, false);
    assert.equal(none.sockets.length, 0);
  });

  await test('joins privately as the account, and the code goes nowhere', async () => {
    const { w, code } = await paired();
    const join = w.sock().sent.find((m) => m.event === 'phx_join');
    assert.equal(join.topic, `realtime:board:${UID}:${PC}`);
    assert.equal(join.payload.config.private, true);
    assert.equal(join.payload.access_token, 'tok-1');
    const all = JSON.stringify(w.sockets.map((s) => [s.url, s.sent]));
    assert.ok(!all.includes(code) && !all.includes(code.replace(/-/g, '')));
    assert.ok(!all.includes(w.saved[0].key));
  });

  await test('the code lets one phone in, once, and it is remembered', async () => {
    const { w, key } = await paired();
    const s = w.link.stateForUi();
    assert.deepEqual([s.code, s.phones.length, s.phones[0].name, s.phones[0].here], [null, 1, 'Pixel 9', true]);
    assert.ok(!JSON.stringify(s).includes(w.saved[0].key), 'the panel never sees a key');
    assert.deepEqual(w.heard(key).find((m) => m.t === 'here'), { t: 'here', n: 'a', now: w.t });
    const other = '44444444-4444-4444-8444-444444444444';
    await w.say(key, { t: 'hi', n: 'b', name: 'Second' }, other);
    assert.equal(w.link.stateForUi().phones.length, 1);
    assert.deepEqual(w.out().at(-1), { v: 1, to: other, from: 'pc', who: true });
    const again = world({ phones: w.saved }); await again.link.start(); await settle();
    await again.say(key, { t: 'hi', n: 'c', name: 'Pixel 9' });
    assert.ok(again.heard(key).some((m) => m.n === 'c'));
  });

  await test('a code runs out, and a press cannot pair', async () => {
    const w = world(); await w.link.start();
    const key = B.makeKey(UID, PC, w.link.allow().state.code.text); await settle();
    await w.press(key);
    assert.equal(w.link.stateForUi().phones.length, 0);
    assert.equal(w.ran.length, 0);
    const before = w.sock();
    await w.go(10 * 60 * 1000 + 1000);
    assert.equal(w.link.stateForUi().code, null);
    assert.equal(before.readyState, 3, 'and with nobody to talk to it hangs up');
  });

  await test('a press runs once and is answered', async () => {
    const { w, key } = await paired();
    const id = await w.press(key, { action: 'pit.virtualEnergy', dir: -1 });
    assert.deepEqual(w.ran, [['pit.virtualEnergy', -1]]);
    assert.deepEqual(w.heard(key).filter((m) => m.t === 'ans'), [{ t: 'ans', id, ok: true }]);
    await w.press(key, { id });
    assert.equal(w.ran.length, 1, 'the same press again does nothing');
    assert.equal(w.heard(key).filter((m) => m.t === 'ans').length, 1);
  });

  await test('late, early, wrong, unsigned and altered presses do nothing', async () => {
    const { w, key } = await paired();
    await w.press(key, { at: w.t - 1501 });
    await w.press(key, { at: w.t + 1501 });
    assert.deepEqual(w.heard(key).filter((m) => m.t === 'ans').map((m) => m.why), ['Too late, not done', 'Too late, not done']);
    for (const bad of [{ dir: 2 }, { dir: '1' }, { at: null }, { at: 'now' }, { action: 5 }, { id: 'x' }]) await w.press(key, bad);
    await w.press(B.makeKey(UID, PC, 'AAAAAAAAAAAA'));
    const env = B.seal(key, 'pc', PHONE, { t: 'press', id: crypto.randomUUID(), action: 'pit.clearService', dir: 1, at: w.t });
    await w.raw({ ...env, body: env.body.replace('pit.clearService', 'overlay.refresh') });
    await w.raw({ ...env, mac: undefined });
    await w.raw({ ...env, v: 2 });
    await w.raw({ ...env, to: PHONE });
    for (const junk of [null, 5, 'x', [], { v: 1 }]) await w.raw(junk);
    w.sock().onmessage({ data: 'not json' });
    assert.equal(w.ran.length, 0);
  });

  await test('a pit press that waited too long behind another is dropped; others do not wait', async () => {
    const { w, key } = await paired();
    let free; w.slow = new Promise((r) => { free = r; });
    await w.press(key, { action: 'pit.fuelFull' });
    await w.press(key, { action: 'pit.virtualEnergy' });
    await w.press(key, { action: 'overlay.refresh' });
    assert.deepEqual(w.ran.map((r) => r[0]), ['pit.fuelFull', 'overlay.refresh']);
    w.t += 2000; w.slow = null; free(); await settle();
    assert.equal(w.ran.length, 2);
    assert.ok(w.heard(key).some((m) => m.why === 'Too late, not done'));
  });

  await test('refusals and failures come back in words', async () => {
    const { w, key } = await paired();
    const whys = () => w.heard(key).filter((m) => m.t === 'ans').map((m) => m.why);
    w.refuse = 'Not for the game that is open'; await w.press(key);
    assert.equal(w.ran.length, 0);
    w.refuse = ''; w.result = { ok: false, error: 'sim not focused (foreground: "chrome.exe") — key not sent' }; await w.press(key);
    w.result = { ok: false, reason: 'not-lmu' }; await w.press(key);
    w.throws = true; await w.press(key);
    assert.deepEqual(whys(), ['Not for the game that is open', 'Put the game in front', 'Not for this game', 'That did not work']);
  });

  await test('no more than twelve presses a second', async () => {
    const { w, key } = await paired();
    for (let i = 0; i < 15; i++) await w.press(key);
    assert.equal(w.ran.length, 12);
    assert.equal(w.heard(key).filter((m) => m.why === 'Too many presses').length, 3);
    w.t += 1001; await w.press(key);
    assert.equal(w.ran.length, 13);
  });

  await test('state goes out on change, at most once a second, and only to an open board', async () => {
    const { w, key } = await paired();
    const n = () => w.heard(key).filter((m) => m.t === 'state').length;
    const first = n();
    assert.equal(first, 1);
    await w.go(3000); assert.equal(n(), first, 'nothing changed');
    w.state = { ...w.state, r: { 'pit.request': { on: true } } };
    await w.go(1000); assert.equal(n(), first + 1);
    await w.go(5000); assert.equal(n(), first + 2, 'and a sign of life every 5 s');
    await w.go(20000);
    const quiet = n(); await w.go(20000);
    assert.equal(n(), quiet, 'a phone that went away is not sent to');
    await w.say(key, { t: 'hi', n: 'z', name: 'Pixel 9' });
    assert.equal(n(), quiet + 1, 'and is told at once when it is back');
    await w.say(key, { t: 'bye' });
    w.state = { ...w.state, onTrack: false }; await w.go(3000);
    assert.equal(n(), quiet + 1);
  });

  await test('removing a phone and switching off both end it there and then', async () => {
    const { w, key } = await paired();
    w.link.forget(PHONE); await settle();
    assert.ok(w.heard(key).some((m) => m.t === 'gone' && !m.off));
    assert.deepEqual(w.saved, []);
    const b = await paired();
    b.w.link.setEnabled(false); await settle();
    assert.ok(b.w.heard(b.key).some((m) => m.t === 'gone' && m.off === true));
    assert.equal(b.w.sock().readyState, 3);
    assert.equal(b.w.link.stateForUi().phones.length, 1, 'the phone is kept for next time');
    const c = await paired();
    c.w.link.shutdown();
    assert.ok(!c.w.heard(c.key).some((m) => m.t === 'gone'), 'closing Apex removes nobody');
  });

  await test('another account on this PC sees none of it', async () => {
    const { w } = await paired();
    w.user = '55555555-5555-4555-8555-555555555555'; await w.go(1000);
    assert.equal(w.link.stateForUi().phones.length, 0);
    assert.equal(w.sock().readyState, 3);
  });

  await test('five phones at most', async () => {
    const phones = Array.from({ length: 5 }, () => ({ id: crypto.randomUUID(), uid: UID, key: 'a'.repeat(64), name: 'P', at: 1 }));
    const w = world({ phones }); await w.link.start();
    assert.equal(w.link.allow().ok, false);
  });

  await test('a new token goes up, a dead line is noticed, and retries back off', async () => {
    const { w } = await paired();
    w.token = 'tok-2'; await w.go(26000);
    assert.ok(w.sock().sent.some((m) => m.event === 'access_token' && m.payload.access_token === 'tok-2'));
    w.deaf = true; await w.go(52000);
    assert.ok(w.sockets.length >= 2, 'a missed heartbeat reconnects');
    const r = world({ phones: [{ id: PHONE, uid: UID, key: 'a'.repeat(64), name: 'P', at: 1 }] });
    r.join = 'error'; await r.link.start(); await r.go(120000);
    assert.ok(r.sockets.length >= 4 && r.sockets.length <= 8, `refused ${r.sockets.length} times in 2 min`);
    assert.equal(r.link.stateForUi().connected, false);
  });

  await test('readings: only what the game says', () => {
    const base = { onTrack: true, view: { background: 70, tyres: 'map', dashPct: true, enabled: true }, layer: { running: true, enabled: true } };
    const none = S.readings({ ...base, sim: 'lmu', frame: null });
    assert.deepEqual(none['overlay.toggle'], { value: 'Showing', on: true });
    assert.equal(none['pit.request'], undefined);
    const frame = { player: { pit: { phase: 'request' } }, mfd: { pit: [{ name: 'VIRTUAL ENERGY:', currentText: '58% 19 laps' }, { name: 'FUEL RATIO:', currentText: '1.02' }], tyres: { currentText: 'Medium' } } };
    const r = S.readings({ ...base, sim: 'lmu', frame, cursor: { name: 'FL TIRE:', text: 'Soft' } });
    assert.deepEqual([r['pit.request'].on, r['pit.virtualEnergy'].value, r['pit.fuelRatio'].value, r['pit.tyreCompound'].value, r['pit.rowUp'].value, r['pit.valueInc'].value], [true, '58%', '1.02', 'Medium', 'FL tire', 'Soft']);
    const ir = S.readings({ ...base, sim: 'iracing', frame: { player: { pitService: { items: [{ id: 'lf', state: 'requested' }, { id: 'rf', state: 'off' }, { id: 'fastRepair', state: 'requested' }], fuelAddL: 38.2, pressuresKpa: [152, 152, 152, 152] } } }, irRow: 'Fuel' });
    assert.deepEqual([ir['irpit.fuel'].value, ir['irpit.tyresAll'], ir['irpit.fastRepair'].on, ir['irpit.pressure.all'].value, ir['pit.request']], ['38 L', { value: '1 of 4', on: false }, true, '152 kPa', undefined]);
  });

  await test('strip: the binding limit, the news, and nothing off track', () => {
    const f = { session: { type: 'race', currentLap: 12, lapsRemaining: 30, sectorFlags: ['none', 'yellow', 'none'] }, fuel: { lapsRemaining: 6.4, virtualEnergyLapsRemaining: 2.34 },
      player: { damage: { hasDamage: true, repairSeconds: 14.2, aero: 0.2, suspension: [0, 0, 0, 0] } }, standings: [{ isPlayer: true, gapToAheadSec: 3.84 }] };
    assert.deepEqual(S.strip(f, true), { lap: 12, fuelLaps: 2.3, gapAhead: 3.8, pit: { inLaps: 2 }, damage: { repairSec: 14, words: 'Bodywork' }, flag: { kind: 'yellow', words: 'Yellow flag', detail: 'Sector 2' } });
    assert.equal(S.strip(f, false), null);
    assert.equal(S.strip({ ...f, session: { ...f.session, lapsRemaining: 2 } }, true).pit, null, 'enough to finish on');
    assert.deepEqual(S.strip({}, true), { lap: null, fuelLaps: null, gapAhead: null, pit: null, damage: null, flag: null });
  });

  await test('the list is the phone\'s own, and every one of them exists here', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'src', 'features', 'board', 'actions.ts'), 'utf8');
    const phone = [...src.matchAll(/^\s*\{ id: '([^']+)'/gm)].map((m) => m[1]);
    assert.deepEqual([...S.BOARD_ACTIONS].sort(), phone.sort());
    const f = () => ({});
    const real = require('../electron/actions').createActions({ loadSettings: f, applySettings: f, cycleIngame: f, showOverlays: f, hideOverlays: f, toggleIngameInteract: f, refreshOverlays: f, resetLayout: f,
      cycleWidgetMode: f, toggleVrMfd: f, confirmPitCall: f, rescanWheels: f, engineerAsk: f, engineerSpeak: f }).list().map((a) => a.id);
    for (const id of S.BOARD_ACTIONS) assert.ok(real.includes(id), `${id} is not in the registry`);
  });

  console.log(`${passed} board-link checks passed${process.exitCode ? ', some FAILED' : ''}`);
})();
