/**
 * test-wheel-profiles.js — named force-feedback profiles.
 * -----------------------------------------------------------------------------
 * electron/wheel-profiles.js (pure) and the profile half of electron/wheel.js,
 * driven against an in-process fake MyFFB whose game the test switches.
 * Profiles came in 2026-12-03 for an iRacing tune and an LMU tune on one
 * wheel; since 1.3.27 the Wheel tab is LMU only (Carl, 2026-12-17), so a
 * profile is tagged for LMU or for nothing, iRacing never loads one, and
 * MyFFB's forces are held off while it reports iRacing.
 *
 * Run: npm run test:wheel-profiles
 */

'use strict';

const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const wheel = require('../electron/wheel.js');
const P = require('../electron/wheel-profiles.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(10);
  }
  return fn();
}
async function rejects(fn) {
  try {
    await fn();
    return false;
  } catch {
    return true;
  }
}

const SPECS = wheel.SETTING_SPECS;
const V = wheel.validateSetting;

/** MyFFB's settings as a fresh install has them (the shape is all that matters). */
function baseSettings() {
  const s = {};
  for (const [k, spec] of Object.entries(SPECS)) {
    if (spec.type === 'boolean') s[k] = false;
    else if (spec.type === 'string') s[k] = '';
    else s[k] = spec.min;
  }
  return { ...s, ffbGain: 1, masterLimit: 0.3, dirSign: -1, invert: false, deviceGuid: '{R12}', vjoyId: 1, baseRotation: 900 };
}

/* ========================================================================== */
console.log('\n1) the pure half');
/* ========================================================================== */
{
  const keys = P.profileKeys(SPECS);
  for (const k of ['dirSign', 'invert', 'deviceGuid', 'deviceMatch', 'vjoyId', 'vjoyPassthrough']) {
    check(`${k} is hardware, never in a profile`, !keys.includes(k));
  }
  check('feel keys are in', ['ffbGain', 'road', 'masterLimit', 'lmuSpikeLimiter', 'baseRotation'].every((k) => keys.includes(k)));
  check('no iRacing key is in a profile', !['refTorqueIrNm', 'irTorqueSign', 'irLead', 'irDetail'].some((k) => keys.includes(k)));
  check('LMU is the only game a profile can be tagged for', JSON.stringify(P.GAMES) === '["lmu"]' && P.cleanGame('iracing') === null);

  const vals = P.valuesFrom(baseSettings(), SPECS, V);
  check('valuesFrom drops the calibration', !('dirSign' in vals) && !('deviceGuid' in vals));
  check('valuesFrom keeps the feel', vals.ffbGain === 1 && vals.masterLimit === 0.3);

  const n = P.normalizeProfiles(
    {
      list: [
        { id: 'p-aaaa', name: '  iRacing\nGT3  ', game: 'iracing', values: { ffbGain: 0.8, masterLimit: 9, dirSign: 1, evil: 1, irLead: 0.4 }, updatedAt: 5 },
        { id: 'p-aaaa', name: 'dup', game: 'lmu', values: {} },
        { id: 'bad id!', name: 'x' },
        { id: 'p-bbbb', name: '', game: 'lmu' },
        { id: 'p-cccc', name: 'LMU', game: 'rf2', values: {} },
        null,
      ],
      active: 'p-gone',
      byGame: { iracing: 'p-aaaa', lmu: 'p-gone', rf2: 'p-cccc' },
      junk: true,
    },
    SPECS,
    V,
  );
  check('bad, nameless and duplicate profiles go', n.list.map((p) => p.id).join() === 'p-aaaa,p-cccc', n.list.map((p) => p.id).join());
  check('names are cleaned', n.list[0].name === 'iRacing GT3', JSON.stringify(n.list[0].name));
  check('a stored iRacing profile is kept, untagged (loads only by hand)', n.list[0].game === null);
  check('an unknown game is no game', n.list[1].game === null);
  check('out-of-range, hardware and iRacing values dropped', n.list[0].values.ffbGain === 0.8 && !('masterLimit' in n.list[0].values) && !('dirSign' in n.list[0].values) && !('evil' in n.list[0].values) && !('irLead' in n.list[0].values), JSON.stringify(n.list[0].values));
  check('a dangling active is dropped', n.active === null);
  check('byGame keeps only live ids and LMU (no iRacing pick survives)', JSON.stringify(n.byGame) === '{}', JSON.stringify(n.byGame));
  check('nothing stored → empty', JSON.stringify(P.normalizeProfiles(undefined, SPECS, V)) === '{"list":[],"active":null,"byGame":{}}');
  const many = { list: Array.from({ length: 40 }, (_, i) => ({ id: `p-${1000 + i}`, name: `n${i}` })) };
  check('capped', P.normalizeProfiles(many, SPECS, V).list.length === P.MAX_PROFILES);

  const ps = {
    list: [
      { id: 'a', name: 'old lmu', game: 'lmu', updatedAt: 1 },
      { id: 'b', name: 'new lmu', game: 'lmu', updatedAt: 9 },
      { id: 'c', name: 'ir', game: 'iracing', updatedAt: 3 },
      { id: 'd', name: 'any', game: null, updatedAt: 99 },
    ],
    byGame: {},
  };
  check('no pick yet: the newest tagged', P.profileForGame(ps, 'lmu').id === 'b');
  check('the last picked wins', P.profileForGame({ ...ps, byGame: { lmu: 'a' } }, 'lmu').id === 'a');
  check('a last pick re-tagged away is skipped', P.profileForGame({ ...ps, byGame: { lmu: 'c' } }, 'lmu').id === 'b');
  check('untagged never auto-loads', P.profileForGame({ list: [ps.list[3]], byGame: {} }, 'lmu') === null);
  check('no game, no profile', P.profileForGame(ps, 'none') === null);
  check('iRacing never gets a profile, even one tagged for it', P.profileForGame(ps, 'iracing') === null);

  check('setsFor: differences only', JSON.stringify(P.setsFor({ a: 1, b: 0.5, c: true }, { a: 1, b: 0.5000000001, c: false })) === '[{"type":"set","key":"c","value":true}]');
  check('setsFor: everything without current', P.setsFor({ a: 1, b: 2 }, null).length === 2);
  check('ids are id-shaped', /^[a-z0-9-]{4,40}$/i.test(P.newId()));
  const pub = P.publicView({ list: [{ id: 'x', name: 'n', game: 'lmu', values: { ffbGain: 1 }, updatedAt: 1 }], active: 'x', byGame: { lmu: 'x' } });
  check('the tab never sees values', !('values' in pub.list[0]) && pub.active === 'x');
  check('normalizeWheel carries profiles', Array.isArray(wheel.normalizeWheel({ enabled: true }).profiles.list));
}

/* ========================================================================== */
/*  An in-process MyFFB: answers set with settings, reports the game we say. */
/* ========================================================================== */

function fakeMyffb() {
  const f = { game: 'none', settings: baseSettings(), sets: [], enables: [], enabled: true, procs: 0 };
  f.spawn = () => {
    f.procs += 1;
    const proc = new EventEmitter();
    proc.pid = 1000 + f.procs;
    f.enabled = true; // MyFFB's "FFB enabled" starts on at every start
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    const say = (o) => proc.stdout.write(`${JSON.stringify(o)}\n`);
    let timer = null;
    let buf = '';
    const end = () => {
      if (timer) clearInterval(timer);
      timer = null;
      proc.stdout.end();
      proc.stderr.end();
      setImmediate(() => proc.emit('close', 0, null));
    };
    proc.stdin = new Writable({
      write(chunk, _enc, cb) {
        buf += chunk;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const msg = JSON.parse(buf.slice(0, nl));
          buf = buf.slice(nl + 1);
          if (msg.type === 'set') {
            f.sets.push(msg);
            f.settings[msg.key] = msg.value;
            say({ type: 'settings', settings: { ...f.settings } });
          } else if (msg.type === 'enable') {
            f.enables.push(msg.on);
            f.enabled = msg.on;
          } else if (msg.type === 'quit') end();
        }
        cb();
      },
      final(cb) {
        end();
        cb();
      },
    });
    proc.kill = end;
    setImmediate(() => {
      say({ type: 'hello', ok: true, protocol: 1, version: 'fake' });
      say({ type: 'settings', settings: { ...f.settings } });
      timer = setInterval(() => say({ type: 'status', game: f.game, connected: f.game !== 'none', calibrated: true, enabled: f.enabled }), 20);
    });
    return proc;
  };
  return f;
}

function service(f, store, extra = {}) {
  const h = { store: JSON.parse(JSON.stringify(store)), saves: 0, notices: [], logs: [] };
  h.svc = wheel.createWheelService({
    app: { getPath: () => require('node:os').tmpdir(), getVersion: () => '1.3.19-beta.1', isPackaged: false },
    env: { APEX_MYFFB_EXE: process.execPath },
    exists: () => true,
    spawn: f.spawn,
    loadSettings: () => JSON.parse(JSON.stringify(h.store)),
    saveSettings: (s) => {
      h.saves += 1;
      h.store = JSON.parse(JSON.stringify(s));
      h.svc.sync(s);
    },
    onProfileLoaded: (ev) => h.notices.push(ev),
    log: (l) => h.logs.push(l),
    timing: { pushIntervalMs: 5, profileSaveMs: 40, killAfterMs: 200 },
    // Never the real tasklist: LMU running on the test box would hold MyFFB.
    isLmuRunning: async () => false,
    ...extra,
  });
  return h;
}

const stored = (h) => wheel.normalizeWheel(h.store.wheel).profiles;
const byName = (h, name) => stored(h).list.find((p) => p.name === name);

async function main() {
  /* ------------------------------------------------------------------------ */
  console.log('\n2) LMU only: an LMU tune, and iRacing never touches it');
  {
    const f = fakeMyffb();
    const h = service(f, { updateChannel: 'stable', wheel: { enabled: true } }, { app: { getPath: () => require('node:os').tmpdir(), getVersion: () => '1.3.27', isPackaged: false } });
    h.svc.arm(h.store);
    check('MyFFB up on a stable build', await waitFor(() => h.svc.getState().state === 'running' && h.svc.getState().settings));
    check('no profiles yet', h.svc.getState().profiles.list.length === 0);
    check('saving needs a name', await rejects(() => h.svc.profileSave({ name: '   ', game: 'lmu' })));

    f.game = 'lmu';
    await waitFor(() => f.enabled === true);
    await h.svc.set('ffbGain', 0.7);
    check('an iRacing-only setting is refused', await rejects(() => h.svc.set('irLead', 0.4)));
    check('…and never reaches MyFFB', !f.sets.some((m) => m.key === 'irLead'));
    await waitFor(() => f.settings.ffbGain === 0.7);
    const s1 = await h.svc.profileSave({ name: 'LMU GT3', game: 'lmu' });
    check('saved and in use', s1.profiles.active && s1.profiles.list[0].name === 'LMU GT3');
    check('written to Apex settings', byName(h, 'LMU GT3') && byName(h, 'LMU GT3').values.ffbGain === 0.7);
    check('the calibration is not in it', !('dirSign' in byName(h, 'LMU GT3').values));
    const s2 = await h.svc.profileSave({ name: 'Old habit', game: 'iracing' });
    check('an iRacing tag is not stored: the profile loads only by hand', s2.profiles.list.find((p) => p.name === 'Old habit').game === null && stored(h).byGame.iracing === undefined);
    await h.svc.profileUse(byName(h, 'LMU GT3').id);

    // A tweak while it is in use lands in it (batched).
    await h.svc.set('road', 0.9);
    await waitFor(() => byName(h, 'LMU GT3').values.road === 0.9, 1000);
    check('a change follows into the profile in use', byName(h, 'LMU GT3').values.road === 0.9);

    // iRacing starts: forces held off, nothing loads, nothing is put down.
    h.notices.length = 0;
    f.game = 'none';
    await sleep(60);
    f.game = 'iracing';
    check('iRacing: MyFFB\'s forces are switched off', await waitFor(() => f.enabled === false, 1000));
    check('iRacing: the tab is told why', h.svc.getState().heldFor === 'iracing');
    await sleep(100);
    check('iRacing: they stay off', f.enabled === false && f.enables.lastIndexOf(true) < f.enables.lastIndexOf(false));
    check('iRacing: no profile loads, none is put down', h.svc.getState().profiles.active === byName(h, 'LMU GT3').id && h.notices.length === 0);

    // Back to LMU (a fresh LMU start loads LMU's profile, with the notice).
    await h.svc.profileRelease();
    f.game = 'none';
    check('no game: forces released again', await waitFor(() => f.enabled === true, 1000));
    f.game = 'lmu';
    await waitFor(() => h.svc.getState().profiles.active === byName(h, 'LMU GT3').id, 1000);
    check('LMU starts: its profile loads', h.svc.getState().profiles.active === byName(h, 'LMU GT3').id);
    check('…and the driver is told in game', h.notices.length === 1 && h.notices[0].name === 'LMU GT3' && h.notices[0].auto === true, JSON.stringify(h.notices));
    check('…with forces on', f.enabled === true && h.svc.getState().heldFor === null);
    check('the calibration survived the load', f.settings.dirSign === -1 && f.settings.deviceGuid === '{R12}');

    // A reconnect blink ("none" then LMU again) loads nothing.
    const setsBefore = f.sets.length;
    await h.svc.profileUse(byName(h, 'Old habit').id); // picked by hand
    f.game = 'none';
    await sleep(60);
    f.game = 'lmu';
    await sleep(100);
    check('a reconnect blink keeps a hand-picked profile', h.svc.getState().profiles.active === byName(h, 'Old habit').id);
    check('…and the hand pick sent only differences', f.sets.length - setsBefore <= 3, f.sets.length - setsBefore);

    // Re-tag, rename, delete.
    const lmuId = byName(h, 'LMU GT3').id;
    await h.svc.profileUpdate(lmuId, { name: 'LMU Proto', game: null });
    check('rename + untag', byName(h, 'LMU Proto') && byName(h, 'LMU Proto').game === null && stored(h).byGame.lmu === undefined);
    await h.svc.profileUpdate(lmuId, { game: 'lmu' });
    check('re-tag makes it LMU\'s pick', stored(h).byGame.lmu === lmuId);
    await h.svc.profileUpdate(lmuId, { game: 'iracing' });
    check('re-tagging for iRacing untags it', byName(h, 'LMU Proto').game === null && stored(h).byGame.lmu === undefined && stored(h).byGame.iracing === undefined);
    await h.svc.profileUpdate(lmuId, { game: 'lmu' });
    check('a bad id is refused', await rejects(() => h.svc.profileUse('p-nope')));
    check('an empty rename is refused', await rejects(() => h.svc.profileUpdate(lmuId, { name: '' })));
    await h.svc.profileUse(lmuId);
    await h.svc.profileDelete(lmuId);
    check('deleted, and no longer in use', !byName(h, 'LMU Proto') && h.svc.getState().profiles.active === null && stored(h).byGame.lmu === undefined);
    await h.svc.profileRelease();
    check('release leaves nothing in use', h.svc.getState().profiles.active === null);

    // The IPC carries the new channels.
    const handlers = {};
    h.svc.registerIpc({ handle: (n, fn) => (handlers[n] = fn) });
    check('profile IPC registered', ['wheel:profileSave', 'wheel:profileUse', 'wheel:profileRelease', 'wheel:profileUpdate', 'wheel:profileDelete'].every((n) => typeof handlers[n] === 'function'));

    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n3) Apex restarts with LMU already running');
  {
    const f = fakeMyffb();
    f.game = 'lmu';
    f.settings.ffbGain = 0.5; // myffb.ini drifted (or the standalone app changed it)
    const store = {
      updateChannel: 'beta',
      wheel: {
        enabled: true,
        profiles: {
          list: [{ id: 'p-lmu1', name: 'LMU', game: 'lmu', values: { ffbGain: 1.2, road: 0.3 }, updatedAt: 1 }],
          active: null,
          byGame: {},
        },
      },
    };
    const h = service(f, store);
    h.svc.arm(h.store);
    await waitFor(() => f.settings.ffbGain === 1.2, 1500);
    check('the game\'s profile is put on at start', f.settings.ffbGain === 1.2 && f.settings.road === 0.3, `${f.settings.ffbGain}`);
    check('and is in use', h.svc.getState().profiles.active === 'p-lmu1');
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');

    // Picked while MyFFB is off: it goes on with the next start.
    f.settings.ffbGain = 0.1;
    f.game = 'none';
    await h.svc.profileUse('p-lmu1');
    check('picking with MyFFB off is allowed', h.svc.getState().profiles.active === 'p-lmu1');
    await h.svc.setEnabled(true);
    await waitFor(() => f.settings.ffbGain === 1.2, 1500);
    check('…and lands on the next start', f.settings.ffbGain === 1.2, f.settings.ffbGain);
    check('saving with no settings ever seen is refused, not guessed', await rejects(() => service(fakeMyffb(), { updateChannel: 'beta', wheel: { enabled: false } }).svc.profileSave({ name: 'x' })));
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }

  console.log(`\ntest-wheel-profiles: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
