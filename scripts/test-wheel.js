/**
 * scripts/test-wheel.js — the Wheel tab's main-process half (electron/wheel.js).
 * -----------------------------------------------------------------------------
 * MyFFB.exe drives a wheelbase, so the part of Apex that starts, feeds and
 * stops it has to be right without a wheel, vJoy or the real exe on the box.
 * Everything here runs electron/wheel.js from plain Node against a fake MyFFB
 * (scripts/fixtures/fake-myffb.js) that speaks the contract's NDJSON:
 *
 *   1. the gate: open on every channel since 1.3.27 (stable runs it too);
 *  1b. LMU only: MyFFB 1.2.0 lets go of the wheel with no LMU (calibrate still
 *      works there); an older MyFFB's forces are held off in iRacing
 *      (enforceLmuOnly);
 *   2. what the renderer may send: setting keys, value types and ranges from
 *      contract §4, and the command allow-list (no `quit`, no strays);
 *   3. hello → settings → status, set/command forwarding, the 10 Hz push cap;
 *   4. stdout framing: a line split over writes, two lines in one write, CRLF;
 *   5. crash → 2/10/30 s ladder → give up after 3 crashes in the window;
 *   6. exit 3 → already-running, never respawned; a missing exe;
 *   7. stopping: on disable, on a settings change, quit-then-kill, app quit;
 *   8. the wiring: preload's window.apex.wheel, IPC names, packaging, main.js.
 *
 * Electron is never launched (its stdout does not reach a sandboxed shell, and
 * argv/env can be stripped): `app` is a stub and `spawn` runs the fake under
 * this Node, behind an APEX_MYFFB_EXE that points at a placeholder file.
 *
 * Run: node scripts/test-wheel.js
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const cp = require('node:child_process');
const { EventEmitter } = require('node:events');

const wheel = require('../electron/wheel');

const ROOT = path.join(__dirname, '..');
const FAKE = path.join(__dirname, 'fixtures', 'fake-myffb.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred, timeoutMs = 3000, stepMs = 10) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (pred()) return true;
    await sleep(stepMs);
  }
  return !!pred();
}
async function rejects(promiseFn) {
  try {
    await promiseFn();
    return false;
  } catch {
    return true;
  }
}
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-wheel-test-'));
const USER_DATA = path.join(TMP, 'userData');
const EXE_DIR = path.join(TMP, 'exe');
fs.mkdirSync(EXE_DIR, { recursive: true });
const FAKE_EXE = path.join(EXE_DIR, 'MyFFB.exe');
fs.writeFileSync(FAKE_EXE, 'placeholder: spawn is redirected to the fake');

const BETA = '1.3.18-beta.1';
const STABLE = '1.3.18';

/**
 * A service wired to the fake. `mode` may be changed between spawns via
 * h.mode = '...'; every spawn is recorded with its exe, args and options.
 */
function harness({ version = BETA, settings = {}, timing = {}, mode = 'normal', statusMs = 100, env, allowed, calibrate = 'ok', lmuPlayerDir, readFile, game = 'none', lmuUp = false } = {}) {
  const logFile = path.join(TMP, `log-${Date.now()}-${Math.random().toString(36).slice(2)}.ndjson`);
  const h = {
    mode,
    lmuUp, // what the service's "is LMU running?" answers
    spawns: [],
    pushes: [],
    logs: [],
    saved: [],
    store: { updateChannel: 'stable', wheel: { enabled: false }, ...settings },
    received() {
      try {
        return fs
          .readFileSync(logFile, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
  };
  h.svc = wheel.createWheelService({
    app: { getPath: () => USER_DATA, getVersion: () => version, isPackaged: false },
    env: env || { ...process.env, APEX_MYFFB_EXE: FAKE_EXE },
    loadSettings: () => JSON.parse(JSON.stringify(h.store)),
    saveSettings: (s) => {
      h.saved.push(s);
      h.store = JSON.parse(JSON.stringify(s));
      h.svc.sync(s); // what main's saveSettings does
    },
    onState: (s) => h.pushes.push({ at: Date.now(), state: s.state, status: s.status, s }),
    log: (line) => h.logs.push(line),
    timing: { backoffMs: [100, 200, 300], killAfterMs: 400, ...timing },
    allowed,
    lmuPlayerDir,
    readFile,
    isLmuRunning: async () => h.lmuUp,
    spawn: (exe, args, opts) => {
      h.spawns.push({ exe, args, opts, at: Date.now() });
      return cp.spawn(process.execPath, [FAKE, ...args], {
        ...opts,
        env: { ...opts.env, FAKE_MYFFB_MODE: h.mode, FAKE_MYFFB_LOG: logFile, FAKE_STATUS_MS: String(statusMs), FAKE_CALIBRATE: calibrate, FAKE_GAME: game },
      });
    },
  });
  return h;
}

async function main() {
  /* ------------------------------------------------------------------------ */
  console.log('\n1) the channel gate: open on every channel since 1.3.27');
  check('stable build, stable channel: on', wheel.wheelOnThisChannel({ updateChannel: 'stable' }, STABLE));
  check('stable build, beta channel: on', wheel.wheelOnThisChannel({ updateChannel: 'beta' }, STABLE));
  check('beta build, stable channel: on', wheel.wheelOnThisChannel({ updateChannel: 'stable' }, BETA));
  check('no settings: off', !wheel.wheelOnThisChannel(null, BETA));
  check('normalizeWheel: default off', wheel.normalizeWheel(undefined).enabled === false);
  check('normalizeWheel: only literal true is on', wheel.normalizeWheel({ enabled: 'yes' }).enabled === false);
  check('normalizeWheel: true stays true', wheel.normalizeWheel({ enabled: true }).enabled === true);

  {
    const h = harness({ version: STABLE, settings: { updateChannel: 'stable', wheel: { enabled: true } } });
    h.svc.arm(h.store);
    check('stable+stable with wheel.enabled: runs MyFFB', await waitFor(() => h.svc.getState().state === 'running'), h.svc.getState().state);
    check('…reports available:true', h.svc.getState().available === true);
    await h.svc.setEnabled(false);
    check('…and the switch still stops it', await waitFor(() => h.svc.getState().state === 'off'));
  }
  {
    // Still behind the account rule: not signed in / not entitled = no MyFFB.
    const h = harness({ version: STABLE, settings: { updateChannel: 'stable', wheel: { enabled: true } }, allowed: () => false });
    h.svc.arm(h.store);
    await sleep(150);
    check('stable, not entitled: never spawns', h.spawns.length === 0, h.spawns.length);
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n1b) LMU only: MyFFB is never let drive iRacing');
  {
    // MyFFB 1.2.0 with no game running: it has let go of the wheel by itself.
    const h = harness({ settings: { wheel: { enabled: true } }, game: 'none', statusMs: 20, calibrate: 'busy' });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    await waitFor(() => h.svc.getState().status && h.svc.getState().status.enabled === true);
    const st = h.svc.getState();
    check('no game: the wheel is named but not held (left free for other games)',
      st.status.wheel && st.status.wheel.open === true && st.status.wheel.held === false && st.status.wheel.name === 'Fake Base', JSON.stringify(st.status.wheel));
    check('no game: nothing held off, no switch to touch', st.heldFor === null && st.status.enabled === true);
    await h.svc.command('calibrate');
    check('no game: calibrate goes to MyFFB (it takes the wheel for the push)', await waitFor(() => h.received().some((m) => m.type === 'calibrate')));
    check('a busy wheel comes back as wheel-busy', await waitFor(() => h.svc.getState().calibration && h.svc.getState().calibration.error === 'wheel-busy'),
      JSON.stringify(h.svc.getState().calibration));
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }
  check('FFB games are LMU and none only', JSON.stringify(wheel.FFB_GAMES) === '["lmu","none"]');
  check('iRacing status: refused', !wheel.ffbAllowedFor({ game: 'iracing' }));
  check('an unknown game: refused', !wheel.ffbAllowedFor({ game: 'ac' }));
  check('no status at all: refused', !wheel.ffbAllowedFor(null));
  check('LMU and none: allowed', wheel.ffbAllowedFor({ game: 'lmu' }) && wheel.ffbAllowedFor({ game: 'none' }));
  {
    const h = harness({ settings: { wheel: { enabled: true } }, game: 'iracing', statusMs: 20 });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    // The fake says hello before it reads stdin: wait for it to log a line.
    await waitFor(() => h.received().some((m) => m.type !== '_argv'));
    const first = h.received().find((m) => m.type !== '_argv');
    check('the very first command a spawn gets is enable:false', first && first.type === 'enable' && first.on === false, JSON.stringify(first));
    check('iRacing: MyFFB reports its FFB switch off', await waitFor(() => h.svc.getState().status && h.svc.getState().status.enabled === false));
    check('iRacing: never an enable:true sent', !h.received().some((m) => m.type === 'enable' && m.on === true));
    check('iRacing: the tab is told why (heldFor)', h.svc.getState().heldFor === 'iracing', h.svc.getState().heldFor);
    check('iRacing: the driver turning FFB on is still held off', await (async () => {
      await h.svc.command('enable', { on: true });
      await sleep(80);
      return !h.received().some((m) => m.type === 'enable' && m.on === true) && h.svc.getState().status.enabled === false;
    })());
    check('iRacing: calibrate refused (it pushes the wheel)', await rejects(() => h.svc.command('calibrate')));
    check('…with words that need no game name', await h.svc.command('calibrate').then(() => false, (e) => /LMU only/.test(e.message) && !/iRacing/.test(e.message)));
    check('iRacing: test pulse refused', await rejects(() => h.svc.command('testPulse')));
    check('iRacing: nothing pushing the wheel reached MyFFB', !h.received().some((m) => m.type === 'calibrate' || m.type === 'testPulse'));
    check('the guard is logged', h.logs.some((l) => /held off/.test(l)));
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }
  {
    const h = harness({ settings: { wheel: { enabled: true } }, game: 'lmu', statusMs: 20 });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    check('LMU: forces released once MyFFB says LMU', await waitFor(() => h.received().some((m) => m.type === 'enable' && m.on === true)));
    check('LMU: MyFFB reports its switch on', await waitFor(() => h.svc.getState().status && h.svc.getState().status.enabled === true));
    check('LMU: nothing held', h.svc.getState().heldFor === null);
    await h.svc.command('enable', { on: false });
    check('LMU: the driver can still switch forces off', await waitFor(() => h.svc.getState().status.enabled === false));
    await sleep(100);
    check('…and it stays off (the guard does not re-enable it)', h.svc.getState().status.enabled === false);
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n2) the renderer input allow-list');
  const bad = (fn) => {
    try {
      fn();
      return false;
    } catch {
      return true;
    }
  };
  check('unknown key refused', bad(() => wheel.validateSetting('evilKey', 1)));
  check('prototype key refused', bad(() => wheel.validateSetting('__proto__', 1)));
  check('toString refused', bad(() => wheel.validateSetting('toString', 1)));
  check('non-string key refused', bad(() => wheel.validateSetting(42, 1)));
  check('number key: string value refused', bad(() => wheel.validateSetting('ffbGain', '0.5')));
  check('number key: NaN refused', bad(() => wheel.validateSetting('ffbGain', NaN)));
  check('number key: Infinity refused', bad(() => wheel.validateSetting('ffbGain', Infinity)));
  check('masterLimit above 100% refused', bad(() => wheel.validateSetting('masterLimit', 1.5)));
  check('ffbGain below 0 refused', bad(() => wheel.validateSetting('ffbGain', -0.1)));
  check('ffbGain 2.0 allowed (0..2 slider)', wheel.validateSetting('ffbGain', 2) === 2);
  check('slider rounding dust allowed and clamped', wheel.validateSetting('masterLimit', 1.0000000001) === 1);
  check('bool key: 1 refused', bad(() => wheel.validateSetting('invert', 1)));
  check('bool key: false allowed', wheel.validateSetting('invert', false) === false);
  check('int key: 0.5 refused', bad(() => wheel.validateSetting('dirSign', 0.5)));
  check('dirSign 2 refused', bad(() => wheel.validateSetting('dirSign', 2)));
  check('dirSign -1 allowed', wheel.validateSetting('dirSign', -1) === -1);
  check('string key: number refused', bad(() => wheel.validateSetting('deviceGuid', 5)));
  check('string key: control chars refused', bad(() => wheel.validateSetting('deviceMatch', 'MOZA\n{"type":"quit"}')));
  check('string key: long string refused', bad(() => wheel.validateSetting('deviceGuid', 'x'.repeat(500))));
  check('string key: a GUID allowed', wheel.validateSetting('deviceGuid', '{ABC-123}') === '{ABC-123}');
  const contractKeys = (
    'ffbGain dynamicDamping minimumDamper damperGain curbs road slips abs audio refTorqueNm ' +
    'smoothingMs centerBoost prediction hsDamping lowSpeedDamping parkingForce masterLimit useGameFfb invert ' +
    'vjoyPassthrough vjoyId oversteerCue understeer lockups wheelspin surfaceFx impacts autoStrength wobbleGuard ' +
    'autoUndersteer autoOversteer autoRotation baseRotation rotGT rotProto softLock dirSign lmuSpikeLimiter deviceGuid deviceMatch'
  ).split(' ');
  const specKeys = Object.keys(wheel.SETTING_SPECS);
  for (const k of ['refTorqueIrNm', 'irTorqueSign', 'irLead', 'irDetail']) {
    check(`iRacing-only key ${k} is refused`, bad(() => wheel.validateSetting(k, 0)));
  }
  check(
    'setting keys are exactly contract §4, less the iRacing ones',
    contractKeys.length === specKeys.length && contractKeys.every((k) => specKeys.includes(k)),
    `${specKeys.length} vs ${contractKeys.length}`,
  );
  check(
    'commands are exactly the preload list',
    JSON.stringify([...wheel.COMMAND_NAMES].sort()) ===
      JSON.stringify(['calibrate', 'enable', 'forgetCar', 'listWheels', 'reconnect', 'record', 'testPulse']),
    wheel.COMMAND_NAMES.join(','),
  );
  check('quit is not a renderer command', bad(() => wheel.validateCommand('quit')));
  check('set is not a renderer command', bad(() => wheel.validateCommand('set', { key: 'x' })));
  check('constructor is not a command', bad(() => wheel.validateCommand('constructor')));
  check('record without seconds refused', bad(() => wheel.validateCommand('record', {})));
  check('record -1 s refused', bad(() => wheel.validateCommand('record', { seconds: -1 })));
  check('record 30 s allowed', wheel.validateCommand('record', { seconds: 30 }).seconds === 30);
  check('enable needs a boolean', bad(() => wheel.validateCommand('enable', { on: 'true' })));
  check(
    'extra args are dropped, not forwarded',
    JSON.stringify(wheel.validateCommand('calibrate', { type: 'quit', x: 1 })) === '{"type":"calibrate"}',
  );

  /* ------------------------------------------------------------------------ */
  console.log('\n3) hello → settings → status, forwarding, the 10 Hz cap');
  {
    const h = harness({ settings: { wheel: { enabled: true } }, statusMs: 20 });
    h.svc.arm(h.store);
    check('spawned once on arm', h.spawns.length === 1, h.spawns.length);
    const sp = h.spawns[0];
    check('runs the APEX_MYFFB_EXE override', sp && sp.exe === FAKE_EXE, sp && sp.exe);
    check(
      'args: --apex --settings-dir <userData>\\wheel',
      sp && JSON.stringify(sp.args) === JSON.stringify(['--apex', '--settings-dir', path.join(USER_DATA, 'wheel')]),
      sp && JSON.stringify(sp.args),
    );
    check('windowsHide is set', sp && sp.opts.windowsHide === true);
    check('all three stdio are pipes', sp && JSON.stringify(sp.opts.stdio) === '["pipe","pipe","pipe"]');
    check('the settings dir exists before MyFFB starts', fs.existsSync(path.join(USER_DATA, 'wheel')));
    check('state is starting before hello', h.svc.getState().state === 'starting');
    check('running after hello', await waitFor(() => h.svc.getState().state === 'running'));
    check('settings kept', await waitFor(() => (h.svc.getState().settings || {}).masterLimit === 0.3));
    const st = h.svc.getState();
    check('hello kept', st.hello && st.hello.version === 'fake-1.0' && st.hello.newUser === true);
    check('status kept', await waitFor(() => !!h.svc.getState().status));
    check(
      'state has every contract field',
      ['available', 'enabled', 'state', 'hello', 'settings', 'status', 'wheels', 'lastError'].every((k) => k in st),
    );
    check('available + enabled', st.available === true && st.enabled === true);

    // 10 Hz cap: the fake sends status at 50 Hz.
    const from = h.pushes.length;
    const t0 = Date.now();
    await sleep(1000);
    const n = h.pushes.length - from;
    const secs = (Date.now() - t0) / 1000;
    check('status at 50 Hz is pushed at no more than 10 Hz', n <= Math.ceil(secs * 10) + 1, `${n} pushes in ${secs.toFixed(2)} s`);
    check('…but it is pushed (≥ 7 in a second)', n >= 7, n);
    let minGap = Infinity;
    for (let i = from + 1; i < h.pushes.length; i++) minGap = Math.min(minGap, h.pushes[i].at - h.pushes[i - 1].at);
    check('no two pushes closer than ~100 ms', minGap >= 95, `${minGap} ms`);
    const lastTick = h.svc.getState().status.tick;
    check('the newest status is what goes out', h.pushes[h.pushes.length - 1].status.tick >= lastTick - 6, `${h.pushes[h.pushes.length - 1].status.tick} vs ${lastTick}`);

    await h.svc.set('ffbGain', 0.55);
    await h.svc.command('listWheels');
    await h.svc.command('record', { seconds: 30 });
    await h.svc.command('enable', { on: false });
    await h.svc.command('calibrate');
    await h.svc.command('testPulse');
    await h.svc.command('forgetCar');
    await h.svc.command('reconnect');
    check('settings echo after set', await waitFor(() => (h.svc.getState().settings || {}).ffbGain === 0.55));
    check('wheels list kept', await waitFor(() => Array.isArray(h.svc.getState().wheels) && h.svc.getState().wheels[0].name === 'Fake Base'));
    check('recording path kept', await waitFor(() => /rec-30s/.test(h.svc.getState().recorded || '')));
    check('calibration result kept', await waitFor(() => (h.svc.getState().calibration || {}).dirSign === 1));
    check('…with a seq, so a repeat is a new result', h.svc.getState().calibration.seq === 1);
    // `enable` also comes from the LMU-only guard (held off at spawn, released
    // on the first status, re-sent while MyFFB disagrees), so the renderer's
    // commands are checked with the enables set aside.
    const all = h.received().filter((m) => !String(m.type).startsWith('_'));
    const got = all.filter((m) => m.type !== 'enable');
    const types = got.map((m) => m.type);
    check(
      'MyFFB received exactly what was sent, in order',
      JSON.stringify(types) === JSON.stringify(['set', 'listWheels', 'record', 'calibrate', 'testPulse', 'forgetCar', 'reconnect']),
      types.join(','),
    );
    check('set carried key + value', got[0] && got[0].key === 'ffbGain' && got[0].value === 0.55);
    const enables = all.filter((m) => m.type === 'enable');
    check('the guard held it off at spawn, then released it (no game)', enables[0] && enables[0].on === false && enables[1] && enables[1].on === true, JSON.stringify(enables));
    check('enable carried on:false, and is the last word', enables.length >= 3 && enables[enables.length - 1].on === false);

    check('bad key rejected by set()', await rejects(() => h.svc.set('evil', 1)));
    check('bad value rejected by set()', await rejects(() => h.svc.set('masterLimit', 9)));
    check('quit rejected by command()', await rejects(() => h.svc.command('quit')));
    check('unknown command rejected', await rejects(() => h.svc.command('format-c')));
    await sleep(100);
    check('nothing rejected reached MyFFB', h.received().filter((m) => !String(m.type).startsWith('_') && m.type !== 'enable').length === 7);

    // IPC: the four handlers, by name.
    const handlers = {};
    h.svc.registerIpc({ handle: (name, fn) => (handlers[name] = fn) });
    check(
      'IPC channels are the contract names',
      JSON.stringify(Object.keys(handlers).sort()) ===
        JSON.stringify([
          'wheel:command', 'wheel:getState', 'wheel:lmuControls', 'wheel:profileDelete', 'wheel:profileRelease',
          'wheel:profileSave', 'wheel:profileUpdate', 'wheel:profileUse', 'wheel:set', 'wheel:setEnabled',
          'wheel:takeOverNow',
        ]),
    );
    check('wheel:getState answers', handlers['wheel:getState']({}).state === 'running');
    check('wheel:set via IPC rejects a bad key', await rejects(() => handlers['wheel:set']({}, 'nope', 1)));
    check('wheel:setEnabled rejects a non-boolean', await rejects(() => handlers['wheel:setEnabled']({}, 'on')));
    await handlers['wheel:set']({}, 'road', 1.1);
    check('wheel:set via IPC forwards', await waitFor(() => h.received().some((m) => m.type === 'set' && m.key === 'road')));

    // 7a) stop on disable.
    const pid = h.received().find((m) => m.type === '_argv').pid;
    const t1 = Date.now();
    const off = await h.svc.setEnabled(false);
    check('setEnabled(false) persisted wheel.enabled:false', h.store.wheel.enabled === false && off.enabled === false);
    check('off after disable', await waitFor(() => h.svc.getState().state === 'off'));
    check('MyFFB was sent quit', h.received().some((m) => m.type === 'quit'));
    check('…and exited by itself, well before the kill', Date.now() - t1 < 400 && (await waitFor(() => !alive(pid), 1000)), `${Date.now() - t1} ms`);
    check('not respawned', (await sleep(250), h.spawns.length === 1));
    check('set() after stop rejects', await rejects(() => h.svc.set('ffbGain', 0.5)));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n4) stdout framing: split lines, joined lines, CRLF, junk');
  {
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'split' });
    h.svc.arm(h.store);
    check('hello split over three writes is parsed', await waitFor(() => h.svc.getState().state === 'running'));
    check('two lines in one write: settings', await waitFor(() => !!h.svc.getState().settings));
    check('…and wheels', await waitFor(() => Array.isArray(h.svc.getState().wheels)));
    check('the hello parsed whole (CRLF stripped)', h.svc.getState().hello.version === 'fake-1.0');
    check('a non-JSON line is ignored, nothing breaks', await waitFor(() => !!h.svc.getState().status));
    await h.svc.stop();
    h.svc.sync({ ...h.store, wheel: { enabled: false } });
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n5) crash → backoff → give up after 3 in the window');
  {
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'crash', timing: { maxCrashes: 3, crashWindowMs: 60000 } });
    h.svc.arm(h.store);
    check('gives up: state crashed', await waitFor(() => h.svc.getState().state === 'crashed', 5000));
    check('spawned 3 times (start + 2 restarts)', h.spawns.length === 3, h.spawns.length);
    const gaps = h.spawns.slice(1).map((s, i) => s.at - h.spawns[i].at);
    check('first restart waited the first step (≥ 100 ms)', gaps[0] >= 100, `${gaps[0]} ms`);
    check('second restart waited the second step (≥ 200 ms)', gaps[1] >= 200, `${gaps[1]} ms`);
    check('lastError names the crash', /crashed \(exit 7\)/.test(h.svc.getState().lastError || ''), h.svc.getState().lastError);
    check('lastError carries MyFFB\'s last stderr line', /about to fall over/.test(h.svc.getState().lastError || ''));
    check('a restart said it was restarting', h.pushes.some((p) => /restarting in/.test(p.s.lastError || '')));
    await sleep(500);
    check('stays stopped', h.spawns.length === 3, h.spawns.length);
    h.svc.sync(h.store);
    await sleep(150);
    check('a plain settings sync does not revive it', h.spawns.length === 3);
    h.mode = 'normal';
    await h.svc.setEnabled(true);
    check('switching Wheel on again retries', await waitFor(() => h.svc.getState().state === 'running'), h.svc.getState().state);
    check('…and clears lastError', h.svc.getState().lastError === null);
    await h.svc.setEnabled(false);
  }
  {
    // The ladder: 2 s, 10 s, 30 s, then 30 s again (scaled to 100/200/300 ms).
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'crash', timing: { maxCrashes: 99, crashWindowMs: 60000 } });
    h.svc.arm(h.store);
    await waitFor(() => h.spawns.length >= 5, 5000);
    await h.svc.setEnabled(false);
    const gaps = h.spawns.slice(1, 5).map((s, i) => s.at - h.spawns[i].at);
    check(
      'restart waits climb the ladder and hold at the top',
      gaps[0] >= 100 && gaps[0] < 200 && gaps[1] >= 200 && gaps[1] < 300 && gaps[2] >= 300 && gaps[3] >= 300 && gaps[3] < 450,
      gaps.join(' / '),
    );
    const n = h.spawns.length;
    await sleep(450);
    check('disabling cancels a pending restart', h.spawns.length === n && h.svc.getState().state === 'off');
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n6) exit 3 and a missing exe');
  {
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'already' });
    h.svc.arm(h.store);
    check('exit 3 → already-running', await waitFor(() => h.svc.getState().state === 'already-running'));
    await sleep(400);
    check('never respawned', h.spawns.length === 1, h.spawns.length);
    check('lastError says so', /already running/i.test(h.svc.getState().lastError || ''));
    check('hello ok:false kept for the tab', h.svc.getState().hello && h.svc.getState().hello.ok === false);
    h.svc.sync(h.store);
    await sleep(100);
    check('settings sync leaves it alone', h.spawns.length === 1);
    await h.svc.setEnabled(false);
    check('disable → off', h.svc.getState().state === 'off');
  }
  {
    const env = { ...process.env, APEX_MYFFB_EXE: path.join(TMP, 'nope', 'MyFFB.exe') };
    const cands = wheel.exeCandidates({ env, isPackaged: false, repoRoot: TMP });
    check(
      'lookup order: env, then dev build/bundled/wheel',
      cands[0] === env.APEX_MYFFB_EXE && cands[1] === path.join(TMP, 'build', 'bundled', 'wheel', 'MyFFB.exe'),
      cands.join(' | '),
    );
    const packaged = wheel.exeCandidates({ env: {}, isPackaged: true, resourcesPath: 'R:\\res' });
    check('packaged: resources\\wheel\\MyFFB.exe only', packaged.length === 1 && packaged[0] === path.join('R:\\res', 'wheel', 'MyFFB.exe'));
    check('resolveExe: none exist → null', wheel.resolveExe({ env, repoRoot: TMP }) === null);
    // The service with no exe anywhere: `exists` says no to every candidate.
    const h2 = wheel.createWheelService({
      app: { getPath: () => USER_DATA, getVersion: () => BETA, isPackaged: false },
      env,
      exists: () => false,
      loadSettings: () => ({ updateChannel: 'stable', wheel: { enabled: true } }),
      saveSettings: () => {},
      spawn: () => {
        throw new Error('must not spawn');
      },
      log: () => {},
    });
    h2.arm();
    check('no exe → state missing-exe, no spawn', h2.getState().state === 'missing-exe', h2.getState().state);
    check('…with a lastError', /not found/.test(h2.getState().lastError || ''));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n7) stopping: quit-then-kill, a settings change, app quit');
  {
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'stubborn', timing: { killAfterMs: 400 } });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    const pid = h.received().find((m) => m.type === '_argv').pid;
    const t0 = Date.now();
    await h.svc.stop();
    const took = Date.now() - t0;
    check('a MyFFB that ignores quit is killed after the timeout', took >= 400 && took < 1500, `${took} ms`);
    check('…it was sent quit and stdin EOF first', h.received().some((m) => m.type === 'quit') && h.received().some((m) => m.type === '_eof'));
    check('…and the process is gone', await waitFor(() => !alive(pid), 1000));
    check('…the log says it was killed', h.logs.some((l) => /killing it/.test(l)));
    check('a requested stop is not a crash', h.svc.getState().state !== 'crashed' && h.spawns.length === 1);
    h.svc.sync({ ...h.store, wheel: { enabled: false } });
  }
  {
    // Off and straight back on, before the old MyFFB has gone: one restart,
    // never two copies (the second would only hit the mutex and exit 3).
    const h = harness({ settings: { wheel: { enabled: true } }, mode: 'stubborn', timing: { killAfterMs: 300 } });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    void h.svc.setEnabled(false);
    await h.svc.setEnabled(true);
    check('no second copy while the first is stopping', h.spawns.length === 1, h.spawns.length);
    check('restarted once the first has exited', await waitFor(() => h.spawns.length === 2 && h.svc.getState().state === 'running', 2000), `${h.spawns.length} ${h.svc.getState().state}`);
    h.mode = 'normal';
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off', 2000);
  }
  {
    // Channel switch while running: since 1.3.27 the channel no longer
    // decides, so leaving beta must NOT pull force feedback mid-session.
    const h = harness({ version: STABLE, settings: { updateChannel: 'beta', wheel: { enabled: true } } });
    h.svc.arm(h.store);
    check('beta channel on a stable build runs it', await waitFor(() => h.svc.getState().state === 'running'));
    h.svc.sync({ ...h.store, updateChannel: 'stable' });
    await sleep(200);
    check('switching to stable keeps it running', h.svc.getState().state === 'running' && h.svc.getState().available === true);
    check('…no quit sent', !h.received().some((m) => m.type === 'quit'));
    await h.svc.setEnabled(false);
    await waitFor(() => h.svc.getState().state === 'off');
  }
  {
    // App quit: before-quit is held until MyFFB has gone, then quit re-issued.
    const h = harness({ settings: { wheel: { enabled: true } } });
    const fakeApp = new EventEmitter();
    let quitCalls = 0;
    let prevented = 0;
    fakeApp.quit = () => {
      quitCalls++;
      let held = false;
      fakeApp.emit('before-quit', {
        preventDefault: () => {
          held = true;
          prevented++;
        },
      });
      if (!held) fakeApp.emit('will-quit', {});
    };
    h.svc.installQuitHooks(fakeApp);
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    const pid = h.received().find((m) => m.type === '_argv').pid;
    fakeApp.quit();
    check('the first quit is held', prevented === 1);
    check('MyFFB exits and the quit is re-issued', await waitFor(() => quitCalls === 2, 3000), quitCalls);
    check('…the second quit goes through', prevented === 1);
    check('…MyFFB got quit and is gone', h.received().some((m) => m.type === 'quit') && (await waitFor(() => !alive(pid), 1000)));
    h.svc.sync(h.store);
    await sleep(150);
    check('nothing respawns once the app is quitting', h.spawns.length === 1, h.spawns.length);
  }
  {
    // will-quit backstop with nothing having stopped it: quit + EOF, no kill.
    const h = harness({ settings: { wheel: { enabled: true } } });
    const fakeApp = new EventEmitter();
    h.svc.installQuitHooks(fakeApp);
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    const pid = h.received().find((m) => m.type === '_argv').pid;
    fakeApp.emit('will-quit', {});
    check('will-quit alone still ends MyFFB (quit + stdin EOF)', await waitFor(() => !alive(pid), 2000));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n8) wiring: preload, packaging, main.js');
  {
    // Run preload.js with a stub electron and read what it exposes.
    const invoked = [];
    const listeners = new Map();
    let exposed = null;
    const stubElectron = {
      contextBridge: { exposeInMainWorld: (name, api) => (exposed = { name, api }) },
      ipcRenderer: {
        invoke: (...args) => {
          invoked.push(args);
          return Promise.resolve();
        },
        on: (ch, fn) => listeners.set(ch, fn),
        removeListener: (ch) => listeners.delete(ch),
        send: () => {},
        sendSync: () => null,
      },
      webFrame: { setZoomFactor: () => {}, getZoomFactor: () => 1 },
    };
    const src = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
    const sandbox = {
      require: (m) => (m === 'electron' ? stubElectron : require(m)),
      module: {},
      exports: {},
      process: { platform: 'win32', argv: [], env: {}, versions: process.versions },
      console,
      window: {},
    };
    try {
      vm.runInNewContext(src, sandbox, { filename: 'preload.js' });
    } catch (err) {
      console.log(`    (preload ran with an error: ${err.message})`);
    }
    const w = exposed && exposed.api && exposed.api.wheel;
    check('window.apex.wheel exists', !!w && exposed.name === 'apex');
    if (w) {
      check('it has exactly the contract methods', JSON.stringify(Object.keys(w).sort()) === JSON.stringify(['command', 'getState', 'lmuControls', 'onState', 'profileDelete', 'profileRelease', 'profileSave', 'profileUpdate', 'profileUse', 'set', 'setEnabled', 'takeOverNow']));
      w.getState();
      w.setEnabled(true);
      w.set('ffbGain', 0.4);
      w.command('record', { seconds: 30 });
      w.lmuControls();
      check(
        'each invokes the contract channel with its args',
        JSON.stringify(invoked) ===
          JSON.stringify([['wheel:getState'], ['wheel:setEnabled', true], ['wheel:set', 'ffbGain', 0.4], ['wheel:command', 'record', { seconds: 30 }], ['wheel:lmuControls']]),
        JSON.stringify(invoked),
      );
      let got = null;
      const off = w.onState((s) => (got = s));
      check('onState listens on wheel:state', listeners.has('wheel:state'));
      listeners.get('wheel:state')({}, { state: 'running' });
      check('…and hands the payload over', got && got.state === 'running');
      off();
      check('…and unsubscribes', !listeners.has('wheel:state'));
    }
  }
  {
    const builder = fs.readFileSync(path.join(ROOT, 'electron-builder.js'), 'utf8');
    const cfg = require('../electron-builder');
    check(
      'electron-builder maps build/bundled/wheel → resources/wheel',
      (cfg.extraResources || []).some((e) => e && e.from === 'build/bundled/wheel' && e.to === 'wheel'),
    );
    check('afterPack probes wheel/MyFFB.exe', /'wheel\/MyFFB\.exe'/.test(builder));
    check('afterPack signs the wheel folder', /signFolderWithTrustedSigning\(path\.join\(resources, 'wheel'\)/.test(builder));
    const stage = fs.readFileSync(path.join(ROOT, 'scripts', 'stage-bundled.js'), 'utf8');
    check('stage-bundled verifies wheel/MyFFB.exe', /'wheel', 'MyFFB\.exe'/.test(stage));
    check('stage-bundled honours MYFFB_EXE', /process\.env\.MYFFB_EXE/.test(stage));
    check('stage-bundled names no user folder', !/Users[\\/]+carl/i.test(stage));
    const rel = fs.readFileSync(path.join(ROOT, 'docs', 'RELEASING.md'), 'utf8');
    check('RELEASING.md says to rebuild MyFFB from Lilybankai/lmuffb', /Lilybankai\/lmuffb/.test(rel) && /MyFFB/.test(rel));
  }
  console.log('\n13) the account gate: signed in + entitled, like the overlay server');
  {
    let ok = false;
    const h = harness({ settings: { wheel: { enabled: true } }, allowed: () => ok });
    h.svc.arm(h.store);
    await new Promise((r) => setTimeout(r, 150));
    check('not entitled: never spawns', h.spawns.length === 0, h.spawns.length);
    ok = true;
    h.svc.sync(h.store);
    check('entitled (pushAuth/pushBilling sync): spawns', h.spawns.length === 1, h.spawns.length);
    check('…and runs', await waitFor(() => h.svc.getState().state === 'running'));
    ok = false;
    h.svc.sync(h.store);
    check('entitlement lost: stops', await waitFor(() => h.svc.getState().state === 'off'));
    const h2 = harness({ settings: { wheel: { enabled: true } }, allowed: () => { throw new Error('auth not up'); } });
    h2.svc.arm(h2.store);
    await new Promise((r) => setTimeout(r, 100));
    check('a throwing gate counts as not allowed', h2.spawns.length === 0);
    await h.svc.stop();
  }
  {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
    check('main passes the account gate', /allowed: \(\) => authService\.stateForUi\(\)\.signedIn && billingService\.entitledNow\(\)/.test(mainSrc));
    check('auth + billing pushes re-sync the wheel', /function pushAuth\(\)[\s\S]{0,200}syncWheelGate\(\)/.test(mainSrc) && /function pushBilling\(snap\)[\s\S]{0,200}syncWheelGate\(\)/.test(mainSrc));
    check('defaultSettings has wheel: { enabled: false }', /wheel: \{ enabled: false \}/.test(mainSrc));
    check('loadSettings normalises wheel', /wheel: wheelFfb\.normalizeWheel\(stored\.wheel\)/.test(mainSrc));
    check('saveSettings keeps MyFFB in step', /wheelService\.sync\(settings\)/.test(mainSrc));
    check('IPC + quit hooks + arm are wired', /wheelService\.registerIpc\(ipcMain\)/.test(mainSrc) && /wheelService\.installQuitHooks\(app\)/.test(mainSrc) && /wheelService\.arm\(/.test(mainSrc));
    check('pushes go out on wheel:state', /'wheel:state'/.test(mainSrc));
    const wheelSrc = fs.readFileSync(path.join(ROOT, 'electron', 'wheel.js'), 'utf8');
    check('wheel.js never spawns synchronously', !/spawnSync|execSync|execFileSync/.test(wheelSrc));
    check('wheel.js holds MyFFB off outside LMU on every status', /case 'status':[\s\S]{0,120}enforceLmuOnly\(msg\)/.test(wheelSrc));
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n13b) never take the wheel from a running LMU (testers, 2026-12-22)');
  {
    // Switched on while LMU runs: no MyFFB until LMU closes.
    const h = harness({ lmuUp: true, timing: { lmuWatchMs: 60 } });
    h.svc.arm(h.store);
    const st = await h.svc.setEnabled(true);
    check('switched on with LMU running: MyFFB not started', h.spawns.length === 0 && st.waitingForLmu === true, JSON.stringify({ n: h.spawns.length, w: st.waitingForLmu }));
    check('…the switch itself stays on (saved)', h.store.wheel.enabled === true && st.enabled === true);
    await sleep(250);
    check('…and still not started while LMU keeps running', h.spawns.length === 0);
    check('…the log says why', h.logs.some((l) => /waits for LMU to close/.test(l)));
    h.lmuUp = false;
    check('LMU closes: MyFFB starts (to take the wheel at LMU\'s next start)',
      await waitFor(() => h.spawns.length === 1 && h.svc.getState().state === 'running', 2000), h.svc.getState().state);
    check('…and the wait is over', h.svc.getState().waitingForLmu === false);
    await h.svc.setEnabled(false);
    await sleep(100);
  }
  {
    // "Take over now": the driver's explicit choice.
    const h = harness({ lmuUp: true, timing: { lmuWatchMs: 60 } });
    h.svc.arm(h.store);
    await h.svc.setEnabled(true);
    check('take over now: not before it is pressed', h.spawns.length === 0);
    await h.svc.takeOverNow();
    check('take over now: MyFFB starts with LMU still running', await waitFor(() => h.spawns.length === 1 && h.svc.getState().state === 'running', 2000));
    check('…no longer waiting', h.svc.getState().waitingForLmu === false);
    // Switched off with LMU running: stopped, and LMU needs a restart.
    const off = await h.svc.setEnabled(false);
    check('switched off with LMU running: LMU restart flagged', off.lmuRestartNeeded === true);
    check('…MyFFB stopped all the same', await waitFor(() => h.svc.getState().state === 'off', 2000));
    h.lmuUp = false;
    check('…the flag clears once LMU has closed', await waitFor(() => h.svc.getState().lmuRestartNeeded === false, 1000));
    check('…and nothing restarted MyFFB', h.spawns.length === 1);
  }
  {
    // Switched on and straight off while waiting: never starts.
    const h = harness({ lmuUp: true, timing: { lmuWatchMs: 60 } });
    h.svc.arm(h.store);
    await h.svc.setEnabled(true);
    const st = await h.svc.setEnabled(false);
    check('on then off while waiting: no wait, no restart flag', st.waitingForLmu === false && st.lmuRestartNeeded === false);
    h.lmuUp = false;
    await sleep(250);
    check('…and LMU closing starts nothing', h.spawns.length === 0);
  }
  {
    // LMU not running: switching on starts MyFFB as before.
    const h = harness({ lmuUp: false });
    h.svc.arm(h.store);
    const st = await h.svc.setEnabled(true);
    check('switched on with LMU closed: MyFFB starts', st.waitingForLmu === false &&
      await waitFor(() => h.spawns.length === 1 && h.svc.getState().state === 'running', 2000));
    // Off with LMU closed: no restart note.
    const off = await h.svc.setEnabled(false);
    check('switched off with LMU closed: no restart note', off.lmuRestartNeeded === false);
    await sleep(100);
  }
  {
    // Apex starting with the switch already on (the driver's standing choice)
    // is unchanged: MyFFB starts even with LMU up (it may be mid-race recovery).
    const h = harness({ lmuUp: true, settings: { wheel: { enabled: true } } });
    h.svc.arm(h.store);
    check('boot with the switch on: MyFFB starts as before', await waitFor(() => h.spawns.length === 1, 2000));
    await h.svc.setEnabled(false);
    await sleep(100);
  }

  console.log('\n14) calibration always ends (the "calibration goes forever" report)');
  {
    // MyFFB that never answers: main ends it as "timeout".
    const h = harness({ settings: { wheel: { enabled: true } }, calibrate: 'silent', timing: { calibrateTimeoutMs: 300 } });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    await h.svc.command('calibrate');
    check('silent MyFFB: nothing yet', !h.svc.getState().calibration);
    check('silent MyFFB: ends as timeout', await waitFor(() => (h.svc.getState().calibration || {}).error === 'timeout', 2000),
      JSON.stringify(h.svc.getState().calibration));
    const c = h.svc.getState().calibration;
    check('…ok:false, typed, with a seq', c.ok === false && c.type === 'calibration' && c.seq === 1);
    check('…and the tab was told', await waitFor(() => h.pushes.some((p) => p.s.calibration && p.s.calibration.error === 'timeout')));
    await h.svc.command('calibrate');
    check('a second timeout is a new result (seq 2)', await waitFor(() => (h.svc.getState().calibration || {}).seq === 2, 2000));
    await h.svc.stop();
  }
  {
    // MyFFB dies mid-calibration: ends as myffb-stopped, not by waiting.
    const h = harness({ settings: { wheel: { enabled: true } }, calibrate: 'die', timing: { calibrateTimeoutMs: 60000 } });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    await h.svc.command('calibrate');
    check('MyFFB exits mid-calibration: ends as myffb-stopped',
      await waitFor(() => (h.svc.getState().calibration || {}).error === 'myffb-stopped', 3000), JSON.stringify(h.svc.getState().calibration));
    await h.svc.setEnabled(false);
  }
  {
    // Two identical failures in a row are two results; MyFFB's answer cancels the timeout.
    const h = harness({ settings: { wheel: { enabled: true } }, calibrate: 'didnt-move', timing: { calibrateTimeoutMs: 250 } });
    h.svc.arm(h.store);
    await waitFor(() => h.svc.getState().state === 'running');
    await h.svc.command('calibrate');
    check('didn\'t move: passed on', await waitFor(() => (h.svc.getState().calibration || {}).error === 'wheel-didnt-move'));
    await h.svc.command('calibrate');
    check('the same failure again: seq moves on', await waitFor(() => (h.svc.getState().calibration || {}).seq === 2));
    await sleep(400);
    check('an answered calibration never also times out', h.svc.getState().calibration.error === 'wheel-didnt-move' && h.svc.getState().calibration.seq === 2);
    await h.svc.stop();
  }
  {
    const h = harness({ settings: { wheel: { enabled: false } } });
    check('calibrate with MyFFB off rejects (the tab ends it at once)', await rejects(() => h.svc.command('calibrate')));
  }

  /* ------------------------------------------------------------------------ */
  console.log("\n15) LMU's controller binds: read-only summary of direct input.json");
  {
    const sample = {
      Devices: {
        'R5 Base-9E385B5E855ADEF7': {
          'Force Feedback': { Enabled: true, 'Steering effects strength': 10000.0 },
          Type: 'Wheel', 'instance name': 'R5 Base', 'product guid': '{0004346E-0000-0000-0000-504944564944}', 'product name': 'R5 Base',
        },
        'MOZA SRP2 pedals-32BA2365EE9DD997': {
          'Force Feedback': { Enabled: true }, Type: 'Wheel', 'product guid': '{0003346E-0000-0000-0000-504944564944}', 'product name': 'MOZA SRP2 pedals',
        },
        'vJoy Device-360FD0044CEEAFBA': { 'Force Feedback': { Enabled: false }, 'product guid': '{BEAD1234-0000-0000-0000-504944564944}', 'product name': 'vJoy Device' },
        'vJoy Device-5BE2795B7A90166C': { 'Force Feedback': { Enabled: true }, 'product guid': '{bead1234-0000-0000-0000-504944564944}', 'product name': 'vJoy Device' },
        junk: 7,
      },
      Input: {
        'Steer Left': { device: 'vJoy Device-5BE2795B7A90166C', id: 1 },
        'Steer Right': { device: 'vJoy Device-5BE2795B7A90166C', id: 0 },
        'Alternate Esc': { device: 'R5 Base-9E385B5E855ADEF7', id: 67 },
      },
      Type: 'Direct Input',
    };
    const sum = wheel.summariseLmuControls(sample);
    check('devices summarised, junk skipped', sum.devices.length === 4, sum.devices.length);
    const r5 = sum.devices.find((d) => d.key.startsWith('R5'));
    check('a wheel: name, product guid, FFB on, strength', r5.name === 'R5 Base' && r5.product === '{0004346E-0000-0000-0000-504944564944}' &&
      r5.ffb === true && r5.strength === 10000 && !r5.vjoy);
    check('vJoy by product guid, any case', sum.devices.filter((d) => d.vjoy).length === 2);
    check('missing strength is null, not 0', sum.devices.find((d) => /pedals/.test(d.key)).strength === null);
    check('steering binds', sum.steer.left === 'vJoy Device-5BE2795B7A90166C' && sum.steer.right === 'vJoy Device-5BE2795B7A90166C');
    check('nothing at all does not throw', wheel.summariseLmuControls(null).devices.length === 0 && wheel.summariseLmuControls({}).steer.left === null);

    const reads = [];
    const files = { 'C:\\LMU\\UserData\\player\\direct input.json': '\uFEFF' + JSON.stringify(sample) };
    const readFile = async (p) => {
      reads.push(p);
      if (!(p in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return files[p];
    };
    const got = await wheel.readLmuControls('C:\\LMU\\UserData\\player', readFile);
    check('reads <player>\\direct input.json (BOM ok)', got.found === true && got.devices.length === 4 && /direct input\.json$/.test(reads[0]));
    check('a missing file is quiet', (await wheel.readLmuControls('C:\\Nope', readFile)).found === false);
    files['C:\\Half\\direct input.json'] = '{"Devices": {';
    check('a half-written file is quiet', (await wheel.readLmuControls('C:\\Half', readFile)).found === false);

    const h = harness({ lmuPlayerDir: async () => 'C:\\LMU\\UserData\\player', readFile });
    check('service: lmuControls() reads through the finder', (await h.svc.lmuControls()).found === true);
    const h2 = harness({ lmuPlayerDir: async () => null, readFile });
    check('service: no LMU found is quiet', (await h2.svc.lmuControls()).found === false);
    const h3 = harness({ lmuPlayerDir: async () => { throw new Error('dist missing'); }, readFile });
    check('service: a throwing finder is quiet', (await h3.svc.lmuControls()).found === false);
    check('service: no finder at all is quiet', (await harness().svc.lmuControls()).found === false);

    const wheelSrc = fs.readFileSync(path.join(ROOT, 'electron', 'wheel.js'), 'utf8');
    check('wheel.js never writes LMU\'s file', !/writeFile|appendFile|createWriteStream|copyFile|rename\(/.test(wheelSrc));
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
    check('main finds the player dir with the shared finder, Steam roots primed first',
      /lmuPlayerDir: async \(\) => \{[\s\S]{0,400}primeSteamRoots\(\)[\s\S]{0,200}findLmuPlayerDir\(\)/.test(mainSrc));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
}

main()
  .catch((err) => {
    failed++;
    console.error('  FAIL  threw:', err && err.stack ? err.stack : err);
  })
  .finally(() => {
    try {
      fs.rmSync(TMP, { recursive: true, force: true });
    } catch {
      /* a straggling child may still hold a file; the OS temp cleaner will get it */
    }
    process.exit(failed ? 1 : 0);
  });
