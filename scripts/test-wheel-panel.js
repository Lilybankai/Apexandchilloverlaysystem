/**
 * scripts/test-wheel-panel.js — the Wheel tab (docs/wheel-contract.md §7).
 * -----------------------------------------------------------------------------
 * Two halves:
 *
 *   1. wheel-logic.js, the pure half: the slider table against MyFFB's
 *      kSliders, value formatting and snapping, the words for every process
 *      state, LMU only (held off in iRacing), the meter, the setup checklist and the write
 *      throttle (on a fake clock).
 *   2. wheel-panel.js RENDERS. Same reason as test-engineer-panel.js: a throw
 *      part-way through a renderer blanks the tab without a sound, and no id
 *      test sees it. It runs in a vm against a small fake DOM with a fake
 *      bridge, through every state, and with no bridge at all.
 *
 * Run: npm run test:wheel-panel
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PANEL = path.join(__dirname, '..', 'electron', 'control-panel');
const L = require(path.join(PANEL, 'wheel-logic.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/* ========================================================================== */
console.log('\nThe slider table');
/* ========================================================================== */
{
  // Contract §4's keys. Every slider must be one of them.
  const KEYS = ('ffbGain dynamicDamping minimumDamper damperGain curbs road slips abs audio refTorqueNm ' +
    'smoothingMs centerBoost prediction hsDamping lowSpeedDamping parkingForce masterLimit ' +
    'useGameFfb invert vjoyPassthrough vjoyId oversteerCue understeer lockups wheelspin surfaceFx impacts ' +
    'autoStrength wobbleGuard autoUndersteer autoOversteer autoRotation baseRotation rotGT rotProto softLock ' +
    'dirSign lmuSpikeLimiter deviceGuid deviceMatch').split(' ');
  const unknown = L.SLIDERS.filter((s) => !KEYS.includes(s.key)).map((s) => s.key);
  check('every slider is a contract setting', unknown.length === 0, unknown.join(',') || L.SLIDERS.length + ' sliders');
  check('no slider twice', new Set(L.SLIDERS.map((s) => s.key)).size === L.SLIDERS.length);
  check('kSliders less the three iRacing ones: 28', L.SLIDERS.length === 28, L.SLIDERS.length);
  check('no iRacing slider (LMU only)', !['refTorqueIrNm', 'irLead', 'irDetail'].some((k) => L.slider(k)));
  check('no slider carries iRacing wording', !L.SLIDERS.some((d) => /iRacing/.test(JSON.stringify(d))));
  check('every range is sane', L.SLIDERS.every((s) => s.lo < s.hi && s.step > 0 && s.disp > 0));
  // Frozen from lmuffb/src/main.cpp kSliders — the copy must not drift.
  const want = {
    ffbGain: [0, 2, 0.01], dynamicDamping: [0, 1, 0.01], curbs: [0, 2, 0.01], audio: [0, 2, 0.01],
    refTorqueNm: [3, 60, 0.5], smoothingMs: [0, 30, 0.5],
    centerBoost: [0, 0.3, 0.01], prediction: [0, 1, 0.05], masterLimit: [0, 1, 0.01],
    baseRotation: [180, 1080, 10], rotGT: [180, 1080, 10], rotProto: [180, 1080, 10], softLock: [0, 1, 0.01],
    oversteerCue: [0, 2, 0.01], understeer: [0, 1, 0.01], impacts: [0, 2, 0.01],
    lmuSpikeLimiter: [0, 1, 0.05],
  };
  const drift = Object.entries(want).filter(([k, [lo, hi, step]]) => {
    const s = L.slider(k);
    return !s || s.lo !== lo || s.hi !== hi || s.step !== step;
  }).map(([k]) => k);
  check('ranges match kSliders', drift.length === 0, drift.join(',') || 'as frozen');
  check('Feel has the nine AC EVO sliders', L.slidersIn('feel').length === 9);
  check('Real-car feel has six', L.slidersIn('real').length === 6);
  check('rotation is the setup step, not Advanced', L.slider('baseRotation').group === 'setup');
}

/* ========================================================================== */
console.log('\nShown values');
/* ========================================================================== */
{
  check('a percent slider', L.format(L.slider('ffbGain'), 0.42) === '42%', L.format(L.slider('ffbGain'), 0.42));
  check('over 100%', L.format(L.slider('road'), 1.3) === '130%');
  check('newtons, one place', L.format(L.slider('refTorqueNm'), 40) === '40.0 Nm');
  check('milliseconds', L.format(L.slider('smoothingMs'), 2.5) === '2.5 ms');
  check('degrees', L.format(L.slider('baseRotation'), 900) === '900°');
  check('nothing to show is a dash', L.format(L.slider('ffbGain'), undefined) === '—');
  check('snaps to the step', L.snap(L.slider('ffbGain'), 0.4249) === 0.42);
  check('no float dust', L.snap(L.slider('ffbGain'), 0.07 + 0.03) === 0.1, L.snap(L.slider('ffbGain'), 0.07 + 0.03));
  check('half-newton steps', L.snap(L.slider('refTorqueNm'), 40.3) === 40.5);
  check('clamped high', L.snap(L.slider('ffbGain'), 5) === 2);
  check('clamped low', L.snap(L.slider('baseRotation'), 0) === 180);
  check('garbage reads as the bottom', L.snap(L.slider('ffbGain'), 'x') === 0);
}

/* ========================================================================== */
console.log('\nLMU only');
/* ========================================================================== */
{
  check('the tab drives LMU only', JSON.stringify(L.FFB_SIMS) === '["lmu"]');
  check('LMU (and no sim, every old harness) has the tab', L.ffbSim('lmu') && L.ffbSim(undefined));
  check('iRacing does not', !L.ffbSim('iracing'));
  check('RaceRoom does not', !L.ffbSim('r3e'));
  check('the iRacing line says LMU only', /Le Mans Ultimate only/.test(L.ffbUnavailableText('iracing')) && /iRacing's own/.test(L.ffbUnavailableText('iracing')));
  check('…and that MyFFB lets go of the wheel outside LMU (nothing to switch off)', /lets go of your wheel/.test(L.ffbUnavailableText('iracing')) && !/switch.*off/i.test(L.ffbUnavailableText('iracing')));
  check('the RaceRoom line too', /RaceRoom's own/.test(L.ffbUnavailableText('r3e')));
  check('the iRacing-greying helpers are gone', L.blockedOn === undefined && L.effectiveGame === undefined && L.LMU_ONLY_TUNERS === undefined);
  check('MyFFB in iRacing: held off (from main)', L.heldOffGame({ heldFor: 'iracing' }) === 'iracing');
  check('MyFFB in iRacing: held off (old main, from the status)', L.heldOffGame({ status: { game: 'iracing' } }) === 'iracing');
  check('LMU or no game: nothing held', L.heldOffGame({ status: { game: 'lmu' } }) === null && L.heldOffGame({ status: { game: 'none' } }) === null && L.heldOffGame(null) === null);
  const held = L.statusView({ state: 'running', heldFor: 'iracing', status: { game: 'iracing', active: false, reason: "'FFB enabled' is unticked" } });
  check('held off: the strip says so, not MyFFB\'s unticked line', held.chip === 'Held off' && held.tone === 'warn' && /iRacing is running/.test(held.line), JSON.stringify(held));
  check('held off: the banner says LMU only, and asks for no switch flipping (MyFFB lets go itself)', /Le Mans Ultimate only/.test(held.banner) && /keeps its own/.test(held.banner) && !/Switch Force feedback off/i.test(held.banner), held.banner);
  check('the game line in iRacing', L.gameText({ connected: true, game: 'iracing', car: 'x' }) === 'iRacing (not supported)');
}

/* ========================================================================== */
console.log('\nThe status strip, for every state');
/* ========================================================================== */
{
  const off = L.statusView({ state: 'off' });
  check('off: no banner', off.chip === 'Off' && !off.banner && !off.action);
  check('starting', L.statusView({ state: 'starting' }).chip === 'Starting');
  const waiting = L.statusView({ state: 'off', enabled: true, waitingForLmu: true });
  check('switched on with LMU running: Waiting, with Take over now',
    waiting.chip === 'Waiting' && waiting.action === 'takeover' && /next time LMU starts/.test(waiting.line), JSON.stringify(waiting));
  check('…the banner says what taking over costs', /until you restart LMU/.test(waiting.banner));
  const relaunch = L.statusView({ state: 'off', enabled: false, lmuRestartNeeded: true });
  check('switched off with LMU running: restart LMU', /Restart LMU/.test(relaunch.line) && /restart LMU/.test(relaunch.banner) && relaunch.action === null);
  check('plain off is unchanged', L.statusView({ state: 'off', enabled: false }).chip === 'Off' && !L.statusView({ state: 'off' }).banner);
  const run = L.statusView({ state: 'running', status: { active: true, reason: 'sending forces' } });
  check('running + active: MyFFB\'s own line', run.tone === 'ok' && run.line === 'sending forces');
  check('running, idle', L.statusView({ state: 'running', status: { active: false, reason: 'not on track' } }).tone === 'cyan');
  check('running with no status yet', L.statusView({ state: 'running' }).line === 'Running.');
  const crash = L.statusView({ state: 'crashed', lastError: 'exit code 5' });
  check('crashed: says so, offers a retry, names the error',
    crash.tone === 'bad' && crash.action === 'retry' && /crashed/.test(crash.banner) && /exit code 5/.test(crash.banner));
  const busy = L.statusView({ state: 'already-running' });
  check('already-running: close MyFFB\'s window', /Close it/.test(busy.banner) && busy.action === 'retry');
  const miss = L.statusView({ state: 'missing-exe' });
  check('missing-exe: no retry that cannot work', miss.action === null && /Reinstall/.test(miss.banner));
  check('missing-exe: no "latest beta" any more', !/beta/i.test(miss.banner));
  check('an unknown state reads as off', L.statusView({ state: 'sideways' }).chip === 'Off');
  check('null reads as off', L.statusView(null).chip === 'Off');

  check('game line', L.gameText({ connected: true, game: 'lmu', car: 'BMW M4 GT3' }) === 'LMU · BMW M4 GT3');
  check('no game', L.gameText({ connected: false, game: 'lmu' }) === 'No game running');
  check('vJoy missing', L.vjoyText({ vjoy: { installed: false } }) === 'Not installed');
  check('no wheel', L.wheelText({ wheel: { open: false, name: '' } }) === 'No wheel found');
  check('wheel held (LMU running)', L.wheelText({ wheel: { open: true, held: true, name: 'MOZA R9 Base' } }) === 'MOZA R9 Base');
  check('wheel released (no LMU): says it is free', L.wheelText({ wheel: { open: true, held: false, name: 'MOZA R9 Base' } }) === 'MOZA R9 Base · free until LMU starts');
  check('an older MyFFB (no held field) reads as before', L.wheelText({ wheel: { open: true, name: 'MOZA R9 Base' } }) === 'MOZA R9 Base');
}

/* ========================================================================== */
console.log('\nThe meter');
/* ========================================================================== */
{
  const r = L.meter(0.62);
  check('right of centre', r.left === 50 && r.width === 31 && r.text === '+62%', JSON.stringify(r));
  const l = L.meter(-0.18);
  check('left of centre', l.left === 41 && l.width === 9 && l.text === '−18%', JSON.stringify(l));
  check('clamped and at the limit', L.meter(1.5).width === 50 && L.meter(1.5).atLimit);
  check('nothing is centre', L.meter(undefined).width === 0 && !L.meter(undefined).atLimit);
  check('clipping read as a percent', L.clipping({ clipPct: 1.4 }).text === 'Clipping 1.4%' && !L.clipping({ clipPct: 1.4 }).high);
  check('over 5% turns amber', L.clipping({ clipPct: 6 }).high);
}

/* ========================================================================== */
console.log('\nThe setup checklist');
/* ========================================================================== */
{
  const done = (steps, id) => steps.find((s) => s.id === id).done;
  const fresh = L.setupSteps({ state: 'off' }, {});
  check('a fresh install has nothing done', fresh.every((s) => !s.done) && fresh.length === 5);
  const allSet = {
    state: 'running',
    settings: { deviceGuid: '{g}', dirSign: -1 },
    status: { calibrated: true, wheel: { open: true }, vjoy: { installed: true, open: true } },
  };
  check('all five', L.setupDone(L.setupSteps(allSet, { bound: true, rotation: true })));
  check('the two ticks are the driver\'s', !L.setupDone(L.setupSteps(allSet, { bound: true })));
  check('a wheel open but never picked is not done',
    !done(L.setupSteps({ settings: { deviceGuid: '', deviceMatch: '' }, status: { wheel: { open: true } } }, {}), 'wheel'));
  check('vJoy installed but not open is not done',
    !done(L.setupSteps({ status: { vjoy: { installed: true, open: false } } }, {}), 'vjoy'));
  check('stopped: calibration comes from the last settings',
    done(L.setupSteps({ state: 'crashed', settings: { dirSign: 1 } }, {}), 'calibrate'));
  check('dirSign 0 is not calibrated', !done(L.setupSteps({ state: 'off', settings: { dirSign: 0 } }, {}), 'calibrate'));
  check('the status beats the settings while running',
    !done(L.setupSteps({ state: 'running', settings: { dirSign: 1 }, status: { calibrated: false } }, {}), 'calibrate'));
  check('shown while not done', L.showChecklist({ state: 'running', status: {} }, {}, false));
  check('hidden once done', !L.showChecklist(allSet, { bound: true, rotation: true }, false));
  check('a stop does not bring it back once finished', !L.showChecklist({ state: 'crashed' }, { complete: true }, false));
  check('but a running MyFFB with a step undone does',
    L.showChecklist({ state: 'running', status: { calibrated: false } }, { complete: true }, false));
  check('"Setup steps" forces it', L.showChecklist(allSet, { bound: true, rotation: true }, true));

  const wheels = [{ name: 'R9', guid: '{a}', selected: false }, { name: 'CSL', guid: '{b}', selected: true }, { name: 'x' }];
  check('wheels as the message', L.wheelList({ wheels: { type: 'wheels', list: wheels } }).length === 2);
  check('wheels as the array', L.wheelList({ wheels }).length === 2);
  check('no wheels', L.wheelList({ wheels: null }).length === 0);
  check('the setting picks first', L.selectedGuid({ wheels, settings: { deviceGuid: '{a}' } }) === '{a}');
  check('then MyFFB\'s flag', L.selectedGuid({ wheels, settings: { deviceGuid: '' } }) === '{b}');
}

/* ========================================================================== */
console.log('\nAuto-tune');
/* ========================================================================== */
{
  const at = { refLearned: true, refNm: 21.6, p98Nm: 41.1, usLearned: false, osLearned: true, osDeadbandDeg: 0.3, wobbleEvents: 1, wobbleBoost: 0.1 };
  const lmu = L.autotuneRows({ autotune: at });
  check('four rows, in order', lmu.map((r) => r.key).join() === 'autoStrength,wobbleGuard,autoUndersteer,autoOversteer');
  check('strength learned', /21\.6 Nm/.test(lmu[0].text) && lmu[0].learned);
  check('one wobble, singular', /1 wobble caught/.test(lmu[1].text));
  check('understeer still learning', /Learning/.test(lmu[2].text) && !lmu[2].learned);
  check('oversteer learned', /0\.3°/.test(lmu[3].text) && lmu[3].learned);
  check('no row is ever blocked (LMU only)', lmu.every((r) => !r.blocked));
  check('no status at all does not throw', L.autotuneRows(null).length === 4);
}

/* ========================================================================== */
console.log('\nThe write throttle (fake clock)');
/* ========================================================================== */
{
  let now = 1000;
  const timers = [];
  const clock = {
    now: () => now,
    set: (fn, ms) => { const t = { fn, at: now + ms, live: true }; timers.push(t); return t; },
    clear: (t) => { if (t) t.live = false; },
  };
  const run = (to) => {
    now = to;
    for (const t of timers) if (t.live && t.at <= now) { t.live = false; t.fn(); }
  };
  const sent = [];
  const th = L.createThrottle((k, v) => sent.push(k + '=' + v), 80, clock);
  th.push('ffbGain', 0.4);
  check('the first move goes straight out', sent.join() === 'ffbGain=0.4');
  run(1020); th.push('ffbGain', 0.41);
  run(1040); th.push('ffbGain', 0.42);
  check('moves inside the window are held', sent.length === 1 && th.pending('ffbGain'));
  run(1080);
  check('only the newest goes when it ends', sent.join() === 'ffbGain=0.4,ffbGain=0.42', sent.join());
  check('nothing left held', !th.pending('ffbGain'));
  run(1090); th.push('ffbGain', 0.5);
  check('a move straight after waits its turn', sent.length === 2 && th.pending('ffbGain'));
  th.flush('ffbGain');
  check('letting go sends it at once', sent[2] === 'ffbGain=0.5' && !th.pending('ffbGain'));
  run(2000);
  check('and the cancelled timer does not send it twice', sent.length === 3, sent.join());
  th.push('road', 1.2);
  check('each key has its own window', sent[3] === 'road=1.2');
}

/* ========================================================================== */
console.log('\nThe steering lock in the strip');
/* ========================================================================== */
{
  const S = { autoRotation: true, baseRotation: 900, rotGT: 400, rotProto: 360 };
  check('auto, GT3 in LMU: says it is the car lock, per class',
    L.rotationText({ rotationDeg: 400, game: 'lmu', connected: true, carClass: 'GT3' }, S) === 'Car lock 400° (GT3, auto per class)',
    L.rotationText({ rotationDeg: 400, game: 'lmu', connected: true, carClass: 'GT3' }, S));
  check('auto, no car yet: no class named',
    L.rotationText({ rotationDeg: 360, game: 'none', connected: false, carClass: '' }, S) === 'Car lock 360° (auto per class)');
  check('auto off: the full wheel', L.rotationText({ rotationDeg: 900 }, Object.assign({}, S, { autoRotation: false })) === 'Lock 900° (full wheel)');
  check('auto on but the class lock is the whole wheel: full wheel', L.rotationText({ rotationDeg: 900, game: 'lmu' }, S) === 'Lock 900° (full wheel)');
  check('no settings yet: never a bare number', /^Lock 400°/.test(L.rotationText({ rotationDeg: 400 }, null)));
  check('nothing to show', L.rotationText({}, S) === '—' && L.rotationText(null, S) === '—');
}

/* ========================================================================== */
console.log('\nCalibration results, in words');
/* ========================================================================== */
{
  const codes = ['wheel-didnt-move', 'no-wheel', 'no-reading', 'wheel-busy', 'timeout', 'myffb-stopped', 'not-running'];
  check('every known code has its own words', codes.every((c) => !/Calibration failed/.test(L.calibrationError(c))));
  check('didn\'t move names LMU / Pit House holding force feedback', /LMU/.test(L.calibrationError('wheel-didnt-move')) && /Pit House/.test(L.calibrationError('wheel-didnt-move')));
  check('timeout says close the game', /Close the game/.test(L.calibrationError('timeout')));
  check('wheel-busy says another app has the force feedback', /another game or app/i.test(L.calibrationError('wheel-busy')));
  check('an unknown code is still shown', /Calibration failed \(weird\)/.test(L.calibrationError('weird')));
}

/* ========================================================================== */
console.log("\nLMU's controller binds: the warnings");
/* ========================================================================== */
// The tester's direct input.json (2026-12-02), as main summarises it.
const LMU_CTRL = {
  found: true,
  devices: [
    { key: 'MOZA AB9 FFB Base-8AAB7EC40F6AE86C', name: 'MOZA AB9 FFB Base', product: '{1000346E-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: false },
    { key: 'MOZA SRP2 pedals-32BA2365EE9DD997', name: 'MOZA SRP2 pedals', product: '{0003346E-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: false },
    { key: 'Pedal Haptic Feedback Module-85337D12A0101F2C', name: 'Pedal Haptic Feedback Module', product: '{002F346E-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: false },
    { key: 'R5 Base-9E385B5E855ADEF7', name: 'R5 Base', product: '{0004346E-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: false },
    { key: 'TPR T.Pendular Rudder-C4A1D8F45621ECD8', name: 'TPR T.Pendular Rudder', product: '{B68F044F-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: false },
    { key: 'vJoy Device-360FD0044CEEAFBA', name: 'vJoy Device', product: '{BEAD1234-0000-0000-0000-504944564944}', ffb: false, strength: 10000, vjoy: true },
    { key: 'vJoy Device-57C0ED29D9C892E9', name: 'vJoy Device', product: '{BEAD1234-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: true },
    { key: 'vJoy Device-5BE2795B7A90166C', name: 'vJoy Device', product: '{BEAD1234-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: true },
    { key: 'vJoy Device-C6D88E0B607C37D0', name: 'vJoy Device', product: '{BEAD1234-0000-0000-0000-504944564944}', ffb: true, strength: 10000, vjoy: true },
  ],
  steer: { left: 'vJoy Device-5BE2795B7A90166C', right: 'vJoy Device-5BE2795B7A90166C' },
};
{
  const ids = (w) => w.map((x) => x.id).join();
  const r5Driven = {
    status: { wheel: { open: true, name: 'R5 Base' } },
    wheels: { list: [{ name: 'R5 Base', guid: '{inst-r5}', product: '{0004346E-0000-0000-0000-504944564944}', selected: true }] },
  };
  const w = L.lmuControlWarnings(LMU_CTRL, r5Driven);
  check('the tester\'s file: FFB and stale vJoy, steering fine', ids(w) === 'ffb,vjoy', ids(w));
  const ffb = w.find((x) => x.id === 'ffb');
  check('FFB names the wheel MyFFB drives, and only it', /R5 Base/.test(ffb.text) && !/AB9|pedals|Rudder|Haptic/.test(ffb.text), ffb.text);
  check('…and says to turn it off in LMU', /turn Force Feedback off/.test(ffb.text));
  check('four vJoy entries counted', /remembers 4 vJoy devices/.test(w.find((x) => x.id === 'vjoy').text));
  const byProduct = L.lmuControlWarnings(LMU_CTRL, { wheels: { list: [{ name: 'Something else', guid: '{i}', product: '{0004346e-0000-0000-0000-504944564944}' }] } });
  check('matched by product guid (PID/VID) when the names differ', /R5 Base/.test((byProduct.find((x) => x.id === 'ffb') || {}).text || ''));
  const off = L.lmuControlWarnings(LMU_CTRL, null);
  const offText = (off.find((x) => x.id === 'ffb') || {}).text || '';
  check('MyFFB off: bases by name, pedals / rudder / haptics left out', /R5 Base/.test(offText) && /AB9/.test(offText) && !/pedals|Rudder|Haptic/.test(offText), offText);

  const devs = (f) => LMU_CTRL.devices.map((d) => Object.assign({}, d, f(d) || {}));
  const fixed = { found: true, devices: devs((d) => (d.vjoy ? null : { ffb: false })).filter((d) => !d.vjoy || d.key.startsWith('vJoy Device-5BE2')), steer: LMU_CTRL.steer };
  check('all put right: no warnings', L.lmuControlWarnings(fixed, r5Driven).length === 0);
  const zero = { found: true, devices: devs((d) => (d.name === 'R5 Base' ? { strength: 0 } : null)), steer: LMU_CTRL.steer };
  check('strength 0 counts as off', !L.lmuControlWarnings(zero, r5Driven).some((x) => x.id === 'ffb'));
  const onWheel = Object.assign({}, LMU_CTRL, { steer: { left: 'R5 Base-9E385B5E855ADEF7', right: 'R5 Base-9E385B5E855ADEF7' } });
  const steer = L.lmuControlWarnings(onWheel, r5Driven).find((x) => x.id === 'steer');
  check('steering on the real wheel: says so, names it', steer && /steers with R5 Base, not vJoy/.test(steer.text), steer && steer.text);
  check('steering unbound: says so', /no steering bound/.test(L.lmuControlWarnings(Object.assign({}, LMU_CTRL, { steer: { left: null, right: null } }), r5Driven)[0].text));
  check('half bound: says so', /half bound/.test(L.lmuControlWarnings(Object.assign({}, LMU_CTRL, { steer: { left: 'vJoy Device-5BE2795B7A90166C', right: null } }), r5Driven)[0].text));
  check('bound to a device LMU no longer lists: still checked by its name',
    /steers with Old Wheel/.test(L.lmuControlWarnings(Object.assign({}, LMU_CTRL, { steer: { left: 'Old Wheel-0123456789ABCDEF', right: 'Old Wheel-0123456789ABCDEF' } }), r5Driven)[0].text));
  check('no file: nothing', L.lmuControlWarnings({ found: false }, r5Driven).length === 0 && L.lmuControlWarnings(null, null).length === 0);
}

/* ========================================================================== */
console.log('\nwheel-panel.js renders (vm, fake DOM)');
/* ========================================================================== */

/** Just enough of an element for the Wheel tab. */
function fakeEl(tag, id) {
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    id: id || '',
    children: [],
    dataset: {},
    style: {},
    attrs: {},
    hidden: false,
    disabled: false,
    checked: false,
    value: '',
    textContent: '',
    className: '',
    open: false,
    append(...kids) { this.children.push(...kids); },
    replaceChildren(...kids) { this.children = kids; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    fire(type) { return Promise.all((listeners[type] || []).map((fn) => fn({ target: this, preventDefault() {} }))); },
    // Descendant lookups by class or data attribute, over built children only.
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (matches(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
  };
  return el;
}

function matches(el, sel) {
  const cls = /^\.([\w-]+)$/.exec(sel);
  if (cls) return String(el.className).split(/\s+/).includes(cls[1]);
  const data = /^\[data-([\w-]+)="([^"]*)"\]$/.exec(sel);
  if (data) return el.dataset[data[1].replace(/-(\w)/g, (_, c) => c.toUpperCase())] === data[2];
  return false;
}

function boot({ bridge, active = true, sim = 'lmu', clock }) {
  const byId = new Map();
  const view = fakeEl('section');
  view.attrs['data-active'] = active ? 'true' : 'false';
  const setup = fakeEl('section', 'wh-setup');
  // The static steps and bind lists the renderer reaches by data attribute.
  for (const step of ['wheel', 'vjoy', 'bind', 'calibrate', 'rotation']) {
    const li = fakeEl('li');
    li.dataset.step = step;
    setup.children.push(li);
  }
  for (const game of ['lmu']) {
    const ul = fakeEl('ul');
    ul.className = 'wh-bind';
    ul.dataset.game = game;
    setup.children.push(ul);
  }
  byId.set('wh-setup', setup);
  const storage = new Map();
  const timers = [];
  const document = {
    documentElement: { dataset: { sim } },
    activeElement: null,
    createElement: (tag) => fakeEl(tag),
    querySelector(sel) {
      if (sel === '[data-view="wheel"]') return view;
      const m = /^#([\w-]+)$/.exec(sel);
      if (!m) return null;
      if (!byId.has(m[1])) byId.set(m[1], fakeEl('div', m[1]));
      return byId.get(m[1]);
    },
  };
  const window = {
    apex: bridge === undefined ? undefined : { wheel: bridge, openInBrowser: () => Promise.resolve() },
    APEX_WHEEL_LOGIC: L,
    APEX_FEATURE_CATALOG: { note() {} },
  };
  const ctx = {
    window,
    document,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    setTimeout: (fn, ms) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {},
    Date: clock ? { now: () => clock.t } : Date,
    JSON,
    Math,
    Number,
    String,
    Object,
    Promise,
    console,
  };
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(PANEL, 'wheel-panel.js'), 'utf8');
  let threw = null;
  try {
    vm.runInContext(src, ctx, { filename: 'wheel-panel.js' });
  } catch (e) {
    threw = e;
  }
  return { window, $: (id) => document.querySelector('#' + id), threw, storage, view, timers };
}

const bridgeLmu = { value: { found: false } };
function fakeBridge(state) {
  const calls = [];
  const listeners = [];
  return {
    calls,
    listeners,
    push(next) { listeners.forEach((cb) => cb(next)); },
    getState: () => { calls.push(['getState']); return Promise.resolve(state); },
    setEnabled: (on) => { calls.push(['setEnabled', on]); return Promise.resolve(state); },
    set: (k, v) => { calls.push(['set', k, v]); return Promise.resolve(); },
    command: (n, a) => { calls.push(['command', n, a]); return Promise.resolve(); },
    lmuControls: () => { calls.push(['lmuControls']); return Promise.resolve(bridgeLmu.value); },
    profileSave: (spec) => { calls.push(['profileSave', spec]); return Promise.resolve(state); },
    profileUse: (id) => { calls.push(['profileUse', id]); return Promise.resolve(state); },
    profileRelease: () => { calls.push(['profileRelease']); return Promise.resolve(state); },
    profileUpdate: (id, patch) => { calls.push(['profileUpdate', id, patch]); return Promise.resolve(state); },
    profileDelete: (id) => { calls.push(['profileDelete', id]); return Promise.resolve(state); },
    onState: (cb) => { listeners.push(cb); return () => listeners.splice(listeners.indexOf(cb), 1); },
  };
}

const tick = () => new Promise((r) => setImmediate(r));

const SETTINGS = {
  ffbGain: 0.42, dynamicDamping: 0.19, minimumDamper: 0.17, damperGain: 0.03, curbs: 1, road: 1.3, slips: 1.58,
  abs: 1, audio: 0.8, refTorqueNm: 40, smoothingMs: 0, centerBoost: 0.06, prediction: 0,
  hsDamping: 0.15, lowSpeedDamping: 0.5, parkingForce: 0.5, masterLimit: 0.3, useGameFfb: false, invert: false,
  oversteerCue: 0.5, understeer: 0.5, lockups: 0.6, wheelspin: 0.4, surfaceFx: 0.6, impacts: 0.6,
  autoStrength: true, wobbleGuard: true, autoUndersteer: true, autoOversteer: true, autoRotation: true,
  baseRotation: 900, rotGT: 400, rotProto: 360, softLock: 1, dirSign: -1, deviceGuid: '{r9}', deviceMatch: '',
};
const STATUS = {
  game: 'lmu', connected: true, onTrack: true, active: true, enabled: true, reason: 'sending forces', calibrated: true,
  wheel: { open: true, name: 'MOZA R9 Base' }, vjoy: { installed: true, open: true, text: 'vJoy 1 active' },
  car: 'BMW M4 GT3', carClass: 'GT3', rotationDeg: 400, output: 0.31, clipPct: 0,
  feel: { slideDirLearned: true, slideLearnPct: 100 },
  autotune: { refLearned: true, refNm: 21.6, p98Nm: 41.1 },
  recordingLeft: 0,
};
const WHEELS = { type: 'wheels', list: [{ name: 'MOZA R9 Base', guid: '{r9}', selected: true }] };

async function main() {
  {
    const r = boot({ bridge: undefined });
    check('no bridge: no throw', !r.threw, r.threw && r.threw.message);
    check('no bridge: says so', !r.$('wh-unavail').hidden && /doesn't include/.test(r.$('wh-unavail-text').textContent));
    check('no bridge: the controls are hidden', r.$('wh-body').hidden);
    check('no bridge: the router hooks still exist', typeof r.window.apexWheel.shown === 'function');
  }

  {
    const b = fakeBridge({ available: false, enabled: false, state: 'off' });
    const r = boot({ bridge: b });
    await tick();
    check('unavailable: says so, without sending anyone to the beta channel',
      !r.$('wh-unavail').hidden && /isn't available/.test(r.$('wh-unavail-text').textContent) && !/beta/i.test(r.$('wh-unavail-text').textContent));
  }

  {
    const b = fakeBridge({ available: true, enabled: false, state: 'off', settings: null, status: null, wheels: null });
    const r = boot({ bridge: b, active: false });
    check('a hidden tab does not ask for state', !r.threw && b.calls.length === 0 && b.listeners.length === 0);
    r.window.apexWheel.shown();
    await tick();
    check('shown(): reads the state and subscribes', b.calls.some((c) => c[0] === 'getState') && b.listeners.length === 1);
    check('off: the strip says off', r.$('wh-chip').textContent === 'Off' && r.$('wh-toggle').checked === false);
    check('off: the checklist is up', !r.$('wh-setup').hidden);
    check('off: forces wait for calibration, plainly', !r.$('wh-gate').hidden);
    check('off: no settings, and a line saying why', r.$('wh-settings').hidden && !r.$('wh-offnote').hidden);
    r.window.apexWheel.hidden();
    check('hidden(): unsubscribes', b.listeners.length === 0);
  }

  {
    const st = { available: true, enabled: true, state: 'running', settings: SETTINGS, status: STATUS, wheels: WHEELS };
    const b = fakeBridge(st);
    const r = boot({ bridge: b });
    await tick();
    check('launch onto the tab: shown() runs by itself', b.calls.some((c) => c[0] === 'getState'));
    check('running LMU: MyFFB\'s line', r.$('wh-line').textContent === 'sending forces' && r.$('wh-chip').textContent === 'Forces on');
    check('running LMU: facts', r.$('wh-game').textContent === 'LMU · BMW M4 GT3' && r.$('wh-vjoy').textContent === 'vJoy 1 active');
    check('running LMU: meter', r.$('wh-meter-fill').style.width === '15.5%' && r.$('wh-meter-value').textContent === '+31%');
    check('running LMU: settings shown', !r.$('wh-settings').hidden && r.$('wh-offnote').hidden);
    check('running LMU: nothing held off', r.$('wh-chip').textContent !== 'Held off');
    const feel = r.$('wh-feel-grid').children;
    check('Feel: nine rows built', feel.length === 9);
    check('no slider is greyed or locked (LMU only)', [...feel, ...r.$('wh-real-grid').children, ...r.$('wh-adv-grid').children]
      .every((row) => row.dataset.blocked !== 'true' && !row.children[1].disabled));
    const gain = feel[0];
    const input = gain.children[1];
    check('a slider shows the stored value', input.value === '0.42' && gain.children[0].children[1].textContent === '42%');
    input.value = '0.55';
    await input.fire('input');
    check('dragging writes in stored units', b.calls.some((c) => c[0] === 'set' && c[1] === 'ffbGain' && c[2] === 0.55));
    b.push(Object.assign({}, st, { settings: Object.assign({}, SETTINGS, { ffbGain: 0.42 }) }));
    check('a push does not fight the hand', input.value === '0.55');
    // Not checked by the setup steps: the driver's two ticks.
    check('checklist up until the driver ticks bind + rotation', !r.$('wh-setup').hidden);
    await r.$('wh-bind-done').fire('click');
    await r.$('wh-rotation-done').fire('click');
    check('all five: the checklist hides itself', r.$('wh-setup').hidden && !r.$('wh-setup-open').hidden);
    check('and remembers setup was finished', /"complete":true/.test(r.storage.get('apex.wheel.setup')));
    await r.$('wh-calibrate').fire('click');
    check('Calibrate sends calibrate', b.calls.some((c) => c[0] === 'command' && c[1] === 'calibrate'));
    await r.$('wh-test-pulse').fire('click');
    check('Test pulse sends testPulse', b.calls.some((c) => c[1] === 'testPulse'));
    await r.$('wh-record').fire('click');
    check('Record sends 30 s', b.calls.some((c) => c[1] === 'record' && c[2] && c[2].seconds === 30));
    b.push(Object.assign({}, st, { status: Object.assign({}, STATUS, { recordingLeft: 12 }) }));
    check('recording: counts down', /12 s left/.test(r.$('wh-record-status').textContent) && r.$('wh-record').disabled);
    b.push(Object.assign({}, st, { status: STATUS, recorded: 'C:/Users/x/AppData/Roaming/Apex/wheel/logs/myffb-1.csv' }));
    check('recorded: names the file', /Saved: .*myffb-1\.csv/.test(r.$('wh-record-status').textContent),
      r.$('wh-record-status').textContent);
    await r.$('wh-forget').fire('click');
    check('Forget asks twice', !b.calls.some((c) => c[1] === 'forgetCar') && /again/.test(r.$('wh-forget').textContent));
    await r.$('wh-forget').fire('click');
    check('then forgets', b.calls.some((c) => c[1] === 'forgetCar'));
    r.$('wh-wheel-select').value = '{r9}';
    await r.$('wh-wheel-select').fire('change');
    check('picking a wheel sets deviceGuid', b.calls.some((c) => c[0] === 'set' && c[1] === 'deviceGuid' && c[2] === '{r9}'));
    r.$('wh-toggle').checked = false;
    await r.$('wh-toggle').fire('change');
    check('the switch calls setEnabled', b.calls.some((c) => c[0] === 'setEnabled' && c[1] === false));
  }

  {
    // LMU panel, but MyFFB has found iRacing running: main holds forces off.
    const st = {
      available: true, enabled: true, state: 'running', settings: SETTINGS, wheels: WHEELS, heldFor: 'iracing',
      status: Object.assign({}, STATUS, { game: 'iracing', active: false, enabled: false, reason: "'FFB enabled' is unticked" }),
    };
    const b = fakeBridge(st);
    const r = boot({ bridge: b });
    await tick();
    check('MyFFB in iRacing: the strip says held off', r.$('wh-chip').textContent === 'Held off' && /iRacing is running/.test(r.$('wh-line').textContent));
    check('MyFFB in iRacing: the banner says LMU only', !r.$('wh-banner').hidden && /Le Mans Ultimate only/.test(r.$('wh-banner-text').textContent));
    check('MyFFB in iRacing: Calibrate is locked, and says why', r.$('wh-calibrate').disabled && /LMU only/.test(r.$('wh-calib-result').textContent),
      r.$('wh-calib-result').textContent);
    check('MyFFB in iRacing: Test pulse is locked', r.$('wh-test-pulse').disabled && /LMU only/.test(r.$('wh-test-hint').textContent));
    check('MyFFB in iRacing: no LMU controls card', r.$('wh-lmu-check').hidden);
    check('MyFFB in iRacing: the game line', r.$('wh-game').textContent === 'iRacing (not supported)');
    b.push(Object.assign({}, st, { heldFor: null, status: STATUS }));
    check('back in LMU: released', r.$('wh-chip').textContent === 'Forces on' && !r.$('wh-test-pulse').disabled);
  }

  {
    // An iRacing panel (beta channel): the body is replaced by the LMU-only line.
    const st = { available: true, enabled: false, state: 'off', settings: SETTINGS, status: null, wheels: null };
    const b = fakeBridge(st);
    const r = boot({ bridge: b, sim: 'iracing' });
    await tick();
    check('iRacing panel: no Wheel body', r.$('wh-body').hidden && !r.$('wh-unavail').hidden);
    check('iRacing panel: says LMU only', /Le Mans Ultimate only/.test(r.$('wh-unavail-text').textContent));
  }

  {
    // MyFFB 1.2.0 with no LMU running: the wheel is found but left free for other games.
    const st = {
      available: true, enabled: true, state: 'running', settings: Object.assign({}, SETTINGS, { dirSign: 0 }), wheels: WHEELS,
      status: Object.assign({}, STATUS, {
        game: 'none', connected: false, onTrack: false, active: false, calibrated: false, car: '',
        reason: 'waiting for Le Mans Ultimate (wheel left free for other games)',
        wheel: { open: true, held: false, name: 'MOZA R9 Base' },
      }),
    };
    const r = boot({ bridge: fakeBridge(st) });
    await tick();
    check('released: not held off, no banner', r.$('wh-chip').textContent !== 'Held off' && r.$('wh-banner').hidden);
    check('released: the wheel line says it is free until LMU starts', /free until LMU starts/.test(r.$('wh-wheel').textContent), r.$('wh-wheel').textContent);
    check('released: step 1 says MyFFB leaves it free for other games', /free for other games/.test(r.$('wh-wheel-desc').textContent), r.$('wh-wheel-desc').textContent);
    check('released: Calibrate still works with no game', !r.$('wh-calibrate').disabled);
    check('released: no iRacing wording anywhere on the strip', !/iRacing/.test(r.$('wh-line').textContent + r.$('wh-wheel').textContent));
  }

  {
    // Calibration: a new driver (dirSign 0), then a failure reported by main.
    const unset = Object.assign({}, SETTINGS, { dirSign: 0 });
    const st = {
      available: true, enabled: true, state: 'running', settings: unset, wheels: WHEELS,
      status: Object.assign({}, STATUS, { calibrated: false, active: false }),
    };
    const b = fakeBridge(st);
    const r = boot({ bridge: b });
    await tick();
    check('not calibrated: the gate line is up', !r.$('wh-gate').hidden);
    check('not calibrated: Test pulse is locked', r.$('wh-test-pulse').disabled);
    await r.$('wh-calibrate').fire('click');
    check('calibrating: hands off, button busy',
      r.$('wh-calibrate').disabled && /Hands off/.test(r.$('wh-calib-result').textContent));
    b.push(Object.assign({}, st, { status: Object.assign({}, st.status) })); // a plain 10 Hz push
    check('a status push alone is not a result', r.$('wh-calibrate').disabled);
    b.push(Object.assign({}, st, {
      settings: Object.assign({}, unset, { dirSign: 1 }),
      status: Object.assign({}, st.status, { calibrated: true }),
    }));
    check('calibrated: says done', /^Done/.test(r.$('wh-calib-result').textContent) && r.$('wh-gate').hidden);
    check('calibrated: Test pulse unlocks', !r.$('wh-test-pulse').disabled);
    await r.$('wh-calibrate').fire('click');
    b.push(Object.assign({}, st, {
      settings: Object.assign({}, unset, { dirSign: 1 }),
      status: Object.assign({}, st.status, { calibrated: true }),
      calibration: { ok: false, error: 'wheel-didnt-move' },
    }));
    check("a failure from main is shown plainly", /didn't move/.test(r.$('wh-calib-result').textContent),
      r.$('wh-calib-result').textContent);
    const noWheel = Object.assign({}, st, { status: Object.assign({}, st.status, { wheel: { open: false, name: '' } }) });
    b.push(noWheel);
    check('no wheel open: Calibrate waits for one', r.$('wh-calibrate').disabled);
  }

  {
    // The strip's lock reads as the car's, not the wheel rotation.
    const st = { available: true, enabled: true, state: 'running', settings: SETTINGS, status: STATUS, wheels: WHEELS };
    const r = boot({ bridge: fakeBridge(st) });
    await tick();
    check('strip: "Car lock 400° (GT3, auto per class)"', r.$('wh-rot').textContent === 'Car lock 400° (GT3, auto per class)', r.$('wh-rot').textContent);
    check('the fact is labelled Steering lock in the page', /wh-fact__label">Steering lock</.test(fs.readFileSync(path.join(PANEL, 'index.html'), 'utf8')));
  }

  {
    // LMU's controls: read on show, warnings in LMU only, Check again re-reads.
    bridgeLmu.value = LMU_CTRL;
    const st = {
      available: true, enabled: true, state: 'running', settings: SETTINGS, wheels: { list: [{ name: 'R5 Base', guid: '{r5}', selected: true }] },
      status: Object.assign({}, STATUS, { wheel: { open: true, name: 'R5 Base' } }),
    };
    const b = fakeBridge(st);
    const r = boot({ bridge: b });
    await tick();
    await tick();
    check('shown in LMU: LMU\'s controls read once', b.calls.filter((c) => c[0] === 'lmuControls').length === 1);
    check('the check card is up with the warnings', !r.$('wh-lmu-check').hidden && r.$('wh-lmu-list').children.length === 2,
      r.$('wh-lmu-list').children.map((li) => li.dataset.warn).join());
    for (let i = 0; i < 5; i++) b.push(Object.assign({}, st));
    check('pushes never re-read the file', b.calls.filter((c) => c[0] === 'lmuControls').length === 1);
    bridgeLmu.value = { found: true, devices: [LMU_CTRL.devices[7]], steer: LMU_CTRL.steer };
    await r.$('wh-lmu-recheck').fire('click');
    await tick();
    await tick();
    check('Check again re-reads, and a clean file hides the card', b.calls.filter((c) => c[0] === 'lmuControls').length === 2 && r.$('wh-lmu-check').hidden);
    bridgeLmu.value = LMU_CTRL;
    const b2 = fakeBridge(Object.assign({}, st, { heldFor: 'iracing', status: Object.assign({}, st.status, { game: 'iracing' }) }));
    const r2 = boot({ bridge: b2 });
    await tick();
    await tick();
    check('MyFFB in iRacing: no LMU card', r2.$('wh-lmu-check').hidden);
    const b3 = fakeBridge(st);
    b3.lmuControls = () => Promise.reject(new Error('no handler'));
    const r3 = boot({ bridge: b3 });
    await tick();
    await tick();
    check('a failing read is quiet', !r3.threw && r3.$('wh-lmu-check').hidden);
    const b4 = fakeBridge(st);
    delete b4.lmuControls;
    const r4 = boot({ bridge: b4 });
    await tick();
    check('an older bridge without lmuControls: no card, no throw', !r4.threw && r4.$('wh-lmu-check').hidden);
    bridgeLmu.value = { found: false };
  }

  {
    // "Calibration goes forever": every way it can end, ends.
    const unset = Object.assign({}, SETTINGS, { dirSign: 0 });
    const base = {
      available: true, enabled: true, state: 'running', settings: unset, wheels: WHEELS,
      status: Object.assign({}, STATUS, { calibrated: false, active: false }),
    };
    const clock = { t: 1000000 };
    const b = fakeBridge(base);
    const r = boot({ bridge: b, clock });
    await tick();
    const busy = () => r.$('wh-calibrate').disabled && /Hands off/.test(r.$('wh-calib-result').textContent);

    // 1. No answer and no pushes at all: the timer alone ends it.
    await r.$('wh-calibrate').fire('click');
    check('calibrating', busy());
    clock.t += 6500;
    r.timers[r.timers.length - 1]();
    check('no answer, no pushes: the timer ends it', !busy() && /No answer from MyFFB/.test(r.$('wh-calib-result').textContent),
      r.$('wh-calib-result').textContent);
    check('…and the button is back', !r.$('wh-calibrate').disabled);

    // 2. Pushes keep coming but nothing answers: ends on a push after the timeout.
    await r.$('wh-calibrate').fire('click');
    clock.t += 3000;
    b.push(Object.assign({}, base));
    check('3 s of pushes: still waiting', busy());
    clock.t += 3500;
    b.push(Object.assign({}, base));
    check('6.5 s: ended, with advice', !busy() && /LMU or Pit House/.test(r.$('wh-calib-result').textContent));

    // 3. Main's own timeout result (seq 1).
    await r.$('wh-calibrate').fire('click');
    b.push(Object.assign({}, base, { calibration: { type: 'calibration', ok: false, error: 'timeout', seq: 1 } }));
    check('main says timeout: shown at once', !busy() && /No answer from MyFFB/.test(r.$('wh-calib-result').textContent));

    // 4. The same failure twice: seq tells them apart, no waiting for the timeout.
    await r.$('wh-calibrate').fire('click');
    b.push(Object.assign({}, base, { calibration: { type: 'calibration', ok: false, error: 'wheel-didnt-move', seq: 2 } }));
    check('didn\'t move: shown', !busy() && /didn't move/.test(r.$('wh-calib-result').textContent));
    await r.$('wh-calibrate').fire('click');
    b.push(Object.assign({}, base, { calibration: { type: 'calibration', ok: false, error: 'wheel-didnt-move', seq: 2 } }));
    check('the old result again is not an answer', busy());
    b.push(Object.assign({}, base, { calibration: { type: 'calibration', ok: false, error: 'wheel-didnt-move', seq: 3 } }));
    check('the same failure again (seq 3) is', !busy() && /didn't move/.test(r.$('wh-calib-result').textContent));

    // 5. Every MyFFB / main code is shown, the new ones included.
    let seq = 3;
    for (const [code, re] of [['no-reading', /couldn't read the wheel/], ['myffb-stopped', /stopped during calibration/], ['no-wheel', /Pick your wheel/], ['failed', /Calibration failed \(failed\)/]]) {
      await r.$('wh-calibrate').fire('click');
      b.push(Object.assign({}, base, { calibration: { type: 'calibration', ok: false, error: code, seq: ++seq } }));
      check('result ' + code + ' shown', !busy() && re.test(r.$('wh-calib-result').textContent), r.$('wh-calib-result').textContent);
    }

    // 6. The command itself refused (MyFFB gone): ends at once.
    b.command = (n) => { b.calls.push(['command', n]); return Promise.reject(new Error('wheel: MyFFB is not running')); };
    await r.$('wh-calibrate').fire('click');
    await tick();
    await tick();
    check('command refused: ends at once, says MyFFB isn\'t running', !busy() && /isn't running/.test(r.$('wh-calib-result').textContent),
      r.$('wh-calib-result').textContent);

    // 7. Success.
    b.command = (n) => { b.calls.push(['command', n]); return Promise.resolve(); };
    await r.$('wh-calibrate').fire('click');
    b.push(Object.assign({}, base, {
      settings: Object.assign({}, unset, { dirSign: -1 }),
      status: Object.assign({}, base.status, { calibrated: true }),
      calibration: { type: 'calibration', ok: true, dirSign: -1, seq: ++seq },
    }));
    check('success: done', !busy() && /^Done/.test(r.$('wh-calib-result').textContent));

    // 8. Hidden mid-calibration, shown again later: ends on the first render.
    await r.$('wh-calibrate').fire('click');
    r.window.apexWheel.hidden();
    clock.t += 7000;
    r.window.apexWheel.shown();
    await tick();
    check('tab left and come back after the timeout: not still calibrating', !busy());
  }

  for (const [state, chip, retry] of [
    ['starting', 'Starting', false],
    ['crashed', 'Stopped', true],
    ['already-running', 'Blocked', true],
    ['missing-exe', 'Missing', false],
  ]) {
    const b = fakeBridge({ available: true, enabled: true, state, settings: SETTINGS, status: null, wheels: null, lastError: 'boom' });
    const r = boot({ bridge: b });
    await tick();
    check(state + ': renders', !r.threw && r.$('wh-chip').textContent === chip, r.$('wh-chip').textContent);
    check(state + ': ' + (retry ? 'offers Try again' : 'no Try again'), r.$('wh-retry').hidden === !retry);
    check(state + ': no live facts, no settings', r.$('wh-facts').hidden && r.$('wh-settings').hidden);
    if (retry) {
      await r.$('wh-retry').fire('click');
      check(state + ': Try again starts MyFFB', b.calls.some((c) => c[0] === 'setEnabled' && c[1] === true));
    }
  }

  {
    const b = fakeBridge({ available: true, enabled: true, state: 'running' }); // nothing else at all
    const r = boot({ bridge: b });
    await tick();
    b.push({});
    b.push(null);
    check('a half-empty state does not throw', !r.threw && r.$('wh-chip').textContent === 'Off');
  }

  {
    const b = fakeBridge(null);
    b.getState = () => Promise.reject(new Error('no handler'));
    const r = boot({ bridge: b });
    await tick();
    await tick();
    check('getState rejecting paints Off, not nothing', r.$('wh-chip').textContent === 'Off');
  }

  /* ---- placement ------------------------------------------------------- */
  const html = fs.readFileSync(path.join(PANEL, 'index.html'), 'utf8');
  const panelJs = fs.readFileSync(path.join(PANEL, 'control-panel.js'), 'utf8');
  check('the tab is in the rail, not hidden (every channel since 1.3.27)', /<button class="tab" type="button" data-tab="wheel" data-sims="lmu">/.test(html));
  check('LMU only: the tab and the view are tagged data-sims="lmu"', /data-view="wheel" data-sims="lmu"/.test(html));
  check('logic loads before the panel', html.indexOf('src="wheel-logic.js"') > 0 &&
    html.indexOf('src="wheel-logic.js"') < html.indexOf('src="wheel-panel.js"'));
  check('both after control-panel.js', html.indexOf('src="control-panel.js"') < html.indexOf('src="wheel-logic.js"'));
  check('its stylesheet is linked', html.includes('href="wheel-panel.css"'));
  // Beta-gated (followingBeta) from 1.3.18-beta.4 until stable 1.3.27.
  check('no channel gate on the tab any more', !/applyWheelTabVisibility\(/.test(panelJs));
  check('the router starts and stops it', /window\.apexWheel\?\.shown\(\)/.test(panelJs) && /window\.apexWheel\?\.hidden\(\)/.test(panelJs));
  const wp = fs.readFileSync(path.join(PANEL, 'wheel-panel.js'), 'utf8') + fs.readFileSync(path.join(PANEL, 'wheel-logic.js'), 'utf8');
  check('no hex colours in the panel files (parity scanner)', !/['"]#[0-9a-fA-F]{3,8}['"]/.test(wp));

  // Profiles card (electron/wheel-profiles.js keeps them in main).
  {
    const none = { list: [], active: null, byGame: {}, lastLoaded: null, max: 24 };
    const st = { available: true, enabled: true, state: 'running', settings: SETTINGS, status: STATUS, wheels: WHEELS, profiles: none };
    const b = fakeBridge(st);
    const r = boot({ bridge: b });
    await tick();
    check('profiles: none yet, the picker is away', r.$('wh-prof-current').hidden && /tagged for LMU/.test(r.$('wh-prof-line').textContent));
    check('profiles: a new one is tagged for LMU', r.$('wh-prof-newgame').value === 'lmu');
    const opts = (id) => fs.readFileSync(path.join(PANEL, 'index.html'), 'utf8').match(new RegExp('id="' + id + '"[\\s\\S]*?</select>'))[0];
    check('profiles: no "Loads in iRacing" option anywhere', !/iracing/i.test(opts('wh-prof-game')) && !/iracing/i.test(opts('wh-prof-newgame')));
    r.$('wh-prof-name').value = '';
    await r.$('wh-prof-new').fire('submit');
    check('profiles: no name, nothing sent', !b.calls.some((c) => c[0] === 'profileSave') && /name/.test(r.$('wh-prof-msg').textContent));
    r.$('wh-prof-name').value = '  LMU GT3 ';
    await r.$('wh-prof-new').fire('submit');
    await tick();
    check('profiles: save sends name + game', b.calls.some((c) => c[0] === 'profileSave' && c[1].name === 'LMU GT3' && c[1].game === 'lmu'));

    const prof = { list: [{ id: 'p-1', name: 'LMU GT3', game: 'lmu' }, { id: 'p-2', name: 'Spare', game: null }], active: 'p-1', byGame: { lmu: 'p-1' },
      lastLoaded: { id: 'p-1', name: 'LMU GT3', game: 'lmu', auto: true, at: Date.now() }, max: 24 };
    st.profiles = prof; // what main answers from now on
    b.push(Object.assign({}, st));
    check('profiles: the one in use is picked', !r.$('wh-prof-current').hidden && r.$('wh-prof-select').value === 'p-1');
    check('profiles: list shows the LMU tag', r.$('wh-prof-select').children.map((o) => o.textContent).join('|') === 'No profile in use|LMU GT3 · LMU|Spare',
      r.$('wh-prof-select').children.map((o) => o.textContent).join('|'));
    check('profiles: the line says changes follow and when it loads', /"LMU GT3" is on the wheel/.test(r.$('wh-prof-line').textContent) && /whenever LMU starts/.test(r.$('wh-prof-line').textContent));
    r.$('wh-prof-select').value = 'p-2';
    await r.$('wh-prof-select').fire('change');
    check('profiles: picking one loads it', b.calls.some((c) => c[0] === 'profileUse' && c[1] === 'p-2'));
    await tick();
    await tick();
    r.$('wh-prof-game').value = '';
    await r.$('wh-prof-game').fire('change');
    check('profiles: re-tag', b.calls.some((c) => c[0] === 'profileUpdate' && c[1] === 'p-1' && c[2].game === null));
    await tick();
    await tick();
    await r.$('wh-prof-delete').fire('click');
    check('profiles: delete asks twice', !b.calls.some((c) => c[0] === 'profileDelete') && r.$('wh-prof-delete').textContent === 'Press again to delete');
    await r.$('wh-prof-delete').fire('click');
    check('profiles: …then deletes', b.calls.some((c) => c[0] === 'profileDelete' && c[1] === 'p-1'));
    await tick();
    await tick();

    b.push(Object.assign({}, st, { profiles: { list: prof.list, active: null, byGame: {}, lastLoaded: { id: null, game: 'lmu', auto: true, at: Date.now() }, max: 24 } }));
    check('profiles: none in use says changes are not kept', /No profile in use: changes here are not saved/.test(r.$('wh-prof-line').textContent), r.$('wh-prof-line').textContent);
    b.push(Object.assign({}, st, { profiles: { list: [{ id: 'p-9', name: 'Old iRacing', game: 'iracing' }], active: 'p-9', byGame: {}, lastLoaded: null, max: 24 } }));
    check('profiles: an old iRacing tag (older main) reads as "only when picked"', /loads only when you pick it/.test(r.$('wh-prof-line').textContent) &&
      r.$('wh-prof-select').children.map((o) => o.textContent).join('|') === 'No profile in use|Old iRacing', r.$('wh-prof-line').textContent);
  }
  {
    const old = fakeBridge({ available: true, enabled: true, state: 'running', settings: SETTINGS, status: STATUS, wheels: WHEELS });
    delete old.profileUse;
    const r = boot({ bridge: old });
    await tick();
    check('profiles: an older main hides the card', r.$('wh-prof').hidden === true && !r.threw);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
