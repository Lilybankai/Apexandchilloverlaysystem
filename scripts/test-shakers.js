#!/usr/bin/env node
/**
 * Bass shakers and pedal haptics: the effect rules
 * (electron/peripherals/shakerEngine.js, pedalEngine.js) and the
 * main-process service (shakerService.js, run once per rig) with a fake
 * hidden window. No sound card, no Electron.
 */
'use strict';
const S = require('../electron/peripherals/shakerEngine');
const P = require('../electron/peripherals/pedalEngine');
const { createShakerService } = require('../electron/peripherals/shakerService');

let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass += 1; console.log(`  PASS  ${name}`); } else { fail += 1; console.log(`  FAIL  ${name}${extra ? `   [${extra}]` : ''}`); }
}

const corner = (deflectionMm = 30, gripFract = 1) => ({ deflectionMm, gripFract });
function frame(o = {}) {
  const c = o.chassis || {};
  return {
    connected: true,
    session: { onTrack: o.onTrack !== undefined ? o.onTrack : true, ...(o.replay ? { replay: true } : {}) },
    player: {
      gear: o.gear !== undefined ? o.gear : 3,
      speedKph: o.speed !== undefined ? o.speed : 150,
      rpm: o.rpm !== undefined ? o.rpm : 6000,
      maxRpm: o.maxRpm !== undefined ? o.maxRpm : 8000,
      pedals: { throttle: o.throttle || 0, brake: o.brake || 0, abs: o.abs || 0, tc: o.tc || 0 },
      pit: o.pit || { phase: 'none', limiterOn: false },
      chassis: o.noChassis ? undefined : {
        frontLeft: c.FL || corner(), frontRight: c.FR || corner(), rearLeft: c.RL || corner(), rearRight: c.RR || corner(),
      },
      motion: o.g ? { latG: o.g[0], lonG: o.g[1], vertG: o.g[2] } : { latG: 0, lonG: 0, vertG: 0 },
    },
  };
}

(async () => {
  console.log('\n1) settings');
  {
    const d = S.normalizeSettings(null);
    check('off and no output by default', d.enabled === false && d.deviceId === '' && d.master === 50 && d.layout === 'both' && d.offInPits === true);
    check('every effect has a default', S.IDS.every((id) => d.effects[id] && typeof d.effects[id].on === 'boolean' && d.effects[id].strength > 0));
    const bad = S.normalizeSettings({ enabled: 'yes', master: 900, layout: 'weird', deviceId: 5, effects: { shift: { strength: -4, on: 'no' }, bogus: { on: true } } });
    check('junk is clamped or dropped', bad.enabled === false && bad.master === 100 && bad.layout === 'both' && bad.deviceId === '' && bad.effects.shift.strength === 0 && bad.effects.shift.on === true && !bad.effects.bogus);
    const p = S.applyPatch(d, { effects: { abs: { on: false } }, master: 80 });
    check('a patch changes only what it names', p.effects.abs.on === false && p.effects.abs.strength === d.effects.abs.strength && p.master === 80 && p.effects.shift.on === true);
  }

  console.log('\n2) output pick');
  {
    const outs = [{ deviceId: 'default', label: 'Default - Speakers' }, { deviceId: 'a1', label: 'Speakers (USB sound card)' }, { deviceId: 'b2', label: 'Headphones' }];
    check('saved id wins', S.resolveOutput(outs, 'b2', 'whatever').deviceId === 'b2');
    check('a changed id is found again by its name', S.resolveOutput(outs, 'old-id', 'Speakers (USB sound card)').deviceId === 'a1');
    check('never the Windows default', S.resolveOutput(outs, 'default', 'Default - Speakers') === null);
    check('nothing picked, nothing played', S.resolveOutput(outs, '', '') === null);
  }

  console.log('\n3) effects from telemetry');
  {
    const e = S.createEngine();
    let r = e.update(frame({ gear: 3 }), 0);
    check('on track: live, engine hum', r.live && r.levels.engine > 0.35 && r.levels.engineHz > 22);
    r = e.update(frame({ gear: 4 }), 33);
    check('upshift: one full thump', r.events.length === 1 && r.events[0].id === 'shift' && r.events[0].amp === 1);
    r = e.update(frame({ gear: 4 }), 66);
    check('no thump while the gear stays', r.events.length === 0);
    r = e.update(frame({ gear: 3 }), 99);
    check('downshift: a softer thump', r.events[0] && r.events[0].id === 'shift' && r.events[0].amp < 1);
    r = e.update(frame({ gear: 0 }), 132);
    r = e.update(frame({ gear: 1 }), 165);
    check('neutral to first is not a shift', r.events.length === 0);
    e.reset();
    e.update(frame({ gear: 2 }), 0);
    r = e.update(frame({ gear: 3 }), 1000);
    check('two frames a second apart are not compared', r.events.length === 0);

    r = S.createEngine().update(frame({ onTrack: false }), 0);
    check('menus and garage: silent', !r.live && r.levels.engine === 0 && r.why === 'not at the wheel');
    r = S.createEngine().update(frame({ replay: true }), 0);
    check('replay: silent', !r.live && r.why === 'replay');
    r = S.createEngine().update(frame({ pit: { phase: 'stopped', limiterOn: false } }), 0);
    check('pit lane: silent by default', !r.live && r.why === 'in the pits');
    r = S.createEngine().update(frame({ pit: { phase: 'none', limiterOn: true } }), 0, { offInPits: false });
    check('pit lane: plays when asked to', r.live && r.levels.engine > 0);
    r = S.createEngine().update(null, 0);
    check('no frame: silent', !r.live && r.why === 'no telemetry');

    // kerbs: chatter on the left only; a smooth squat on both sides is not a kerb
    const k = S.createEngine();
    const L = (d) => ({ FL: corner(d), RL: corner(d) });
    k.update(frame({ chassis: L(30) }), 0);
    k.update(frame({ chassis: L(36) }), 33);
    r = k.update(frame({ chassis: L(30) }), 66);
    check('kerb chatter: buzz on the left only', r.levels.kerbL > 0.9 && r.levels.kerbR === 0, `${r.levels.kerbL} ${r.levels.kerbR}`);
    const sq = S.createEngine();
    const all = (d) => ({ FL: corner(d), FR: corner(d), RL: corner(d), RR: corner(d) });
    sq.update(frame({ chassis: all(30) }), 0);
    sq.update(frame({ chassis: all(33) }), 33);
    r = sq.update(frame({ chassis: all(36) }), 66);
    check('steady squat under braking: no kerb', r.levels.kerbL === 0 && r.levels.kerbR === 0);
    k.update(frame({ chassis: L(30) }), 99);
    r = k.update(frame({ chassis: L(30) }), 132);
    check('kerb buzz fades, not cuts', r.levels.kerbL > 0 && r.levels.kerbL < 0.9);

    r = S.createEngine().update(frame({ abs: 0.4, brake: 0.9 }), 0);
    check('ABS working: pulse', r.levels.abs > 0.5);
    r = S.createEngine().update(frame({ brake: 0.8, chassis: { FL: corner(30, 0.45) } }), 0);
    check('front sliding under braking: lock-up', r.levels.lockup > 0.8);
    r = S.createEngine().update(frame({ brake: 0, chassis: { FL: corner(30, 0.45) } }), 0);
    check('front sliding off the brakes: not a lock-up', r.levels.lockup === 0);
    r = S.createEngine().update(frame({ throttle: 0.9, speed: 60, chassis: { RR: corner(30, 0.5) } }), 0);
    check('rear sliding under power: wheelspin', r.levels.spin > 0.6);
    r = S.createEngine().update(frame({ noChassis: true, brake: 1 }), 0);
    check('no chassis block: no kerbs, lock-up or spin, engine still', r.levels.kerbL === 0 && r.levels.lockup === 0 && r.levels.spin === 0 && r.levels.engine > 0);

    const im = S.createEngine();
    im.update(frame({ g: [0.5, 0, 0] }), 0);
    r = im.update(frame({ g: [3.5, 1, 2] }), 33);
    check('G spike: an impact', r.events.some((x) => x.id === 'impact' && x.amp > 0.5));
    r = im.update(frame({ g: [0, 0, 0] }), 66);
    check('one knock per hit (250 ms gap)', !r.events.some((x) => x.id === 'impact'));
    const br = S.createEngine();
    br.update(frame({ g: [0, 0, 0] }), 0);
    r = br.update(frame({ g: [0, 0.4, 0] }), 33);
    check('hard braking onset is not an impact', !r.events.length);
  }

  console.log('\n4) mixing');
  {
    const set = S.applyPatch(null, { master: 50, effects: { engine: { strength: 40 }, abs: { on: false } } });
    const m = S.mix({ engine: 1, engineHz: 40, abs: 1, kerbL: 1, kerbR: 0 }, set);
    check('engine × strength × overall', Math.abs(m.engine - 0.2) < 1e-9 && m.engineHz === 40);
    check('an effect switched off is silent', m.abs === 0);
    check('kerbs keep their side', m.kerbL > 0 && m.kerbR === 0);
    check('events scale too', Math.abs(S.eventGain({ id: 'shift', amp: 1 }, set) - 0.35) < 1e-9);
    const meters = S.meters(m, ['shift']);
    check('meters: one per effect, shift blips', S.IDS.every((id) => typeof meters[id] === 'number') && meters.shift === 1 && meters.impact === 0);
  }

  console.log('\n5) service + hidden window');
  {
    const windows = [];
    function fakeWindow() {
      const handlers = {};
      const w = {
        sent: [], destroyed: false,
        webContents: { send: (ch, msg) => w.sent.push([ch, msg]) },
        on: (ev, fn) => { handlers[ev] = fn; },
        isDestroyed: () => w.destroyed,
        destroy: () => { w.destroyed = true; if (handlers.closed) handlers.closed(); },
      };
      windows.push(w);
      return w;
    }
    let saved = null;
    let gate = true;
    const states = [];
    const svc = createShakerService({
      createWindow: fakeWindow,
      getSettings: () => saved,
      saveSettings: (s) => { saved = s; },
      allowed: () => gate,
      onChange: (s) => states.push(s),
    });
    svc.sync({ shakers: null });
    check('off and page closed: no window', windows.length === 0);
    svc.setPage(true);
    check('page open: window opens (to list outputs)', windows.length === 1);
    const w = windows[0];
    svc.onReport({ type: 'ready' });
    const cfg = w.sent.filter(([, m]) => m.type === 'config').pop();
    check('ready: config pushed, not playing yet', cfg && cfg[1].play === false);
    check('ready: outputs asked for', w.sent.some(([, m]) => m.type === 'listOutputs'));
    svc.onReport({ type: 'outputs', list: [{ deviceId: 'a1', label: 'Speakers (USB sound card)' }, { deviceId: 'x'.repeat(500), label: 'too long' }] });
    check('outputs kept (bad ids dropped)', svc.status().outputs.length === 1);
    let st = svc.setConfig({ deviceId: 'a1' });
    check('picking an output saves its name', saved.deviceId === 'a1' && saved.deviceLabel === 'Speakers (USB sound card)' && st.output && st.output.deviceId === 'a1');
    st = svc.setConfig({ master: 70 });
    check('another change keeps the output name', saved.deviceLabel === 'Speakers (USB sound card)' && saved.master === 70);
    svc.setConfig({ enabled: true });
    const on = w.sent.filter(([, m]) => m.type === 'config').pop()[1];
    check('switched on: window told to play', on.play === true && on.settings.enabled === true);
    svc.setTelemetryPort(8787, '/ws');
    check('telemetry address passed on', w.sent.filter(([, m]) => m.type === 'config').pop()[1].wsUrl === 'ws://127.0.0.1:8787/ws');
    svc.feel('abs'); svc.feel('nope');
    check('Feel it forwarded (known effects only)', w.sent.filter(([, m]) => m.type === 'feel').map(([, m]) => m.id).join() === 'abs');
    svc.onReport({ type: 'outputs', list: [] });
    st = svc.status();
    check('output unplugged: name still saved, no output', !st.output && st.settings.deviceLabel === 'Speakers (USB sound card)');
    svc.onReport({ type: 'levels', live: true, why: '', meters: { shift: 1, engine: 7, kerbs: 'x' } });
    st = svc.status();
    check('meters clamped', st.live === true && st.meters.engine === 1 && st.meters.kerbs === 0 && st.meters.shift === 1);
    svc.setPage(false);
    check('page closed but shakers on: window stays', !w.destroyed);
    gate = false;
    svc.sync({ shakers: saved });
    check('gate shut (signed out / not beta): window closed', w.destroyed);
    check('and told to stop first', w.sent.filter(([, m]) => m.type === 'config').pop()[1].play === false);
    gate = true;
    svc.sync({ shakers: saved });
    check('gate open again: window back', windows.length === 2);
    svc.close();
    check('close() destroys it (main window closed)', windows[1].destroyed);
    check('state pushed to the panel', states.length > 0 && states[states.length - 1].effects.length === S.EFFECTS.length);
  }

  console.log('\n6) pedal haptics: settings and effects');
  {
    const d = P.normalizeSettings(null);
    check('pedals: off, no output, brake left / throttle right by default', d.enabled === false && d.deviceId === '' && d.layout === 'split' && P.LAYOUTS.join() === 'split,both');
    check('pedals: every effect belongs to a pedal and has a default', P.EFFECTS.every((e) => (e.pedal === 'brake' || e.pedal === 'throttle') && d.effects[e.id].strength > 0));
    check('pedals: junk layout falls back to split', P.normalizeSettings({ layout: 'weird' }).layout === 'split');
    check('pedals: a patch changes only what it names', P.applyPatch(d, { effects: { tc: { strength: 9 } } }).effects.tc.strength === 9 && P.applyPatch(d, { effects: { tc: { strength: 9 } } }).effects.abs.strength === d.effects.abs.strength);
    check('pedals: settings shapes stay apart', !('tc' in S.normalizeSettings(null).effects) && !('kerbs' in d.effects));
    const sp = P.routes('split'), both = P.routes('both');
    check('split: ABS and lock-up on the left (brake), the rest on the right (throttle)', sp.abs.join() === 'L' && sp.lockup.join() === 'L' && ['tc', 'spin', 'limiter', 'shift'].every((k) => sp[k].join() === 'R'));
    check('both: everything on both channels', P.IDS.every((k) => both[k].join() === 'L,R'));
    check('every continuous voice has a sound and a route', P.CONTINUOUS.every((c) => P.VOICES[c.voice] && P.VOICES[c.voice].hz > 0 && sp[c.key]));
    check('Feel it: shift is a one-off tap, the rest hold', P.feelLevels('shift', 0.5) === null && P.feelLevels('abs', 0.5).abs === 0.5);
    check('seat shakers still route kerbs by side', S.routes('split').kerbL.join() === 'L' && S.routes('split').kerbR.join() === 'R' && S.routes('both').kerbL.join() === 'L,R' && S.feelLevels('kerbs', 1).kerbR === 1);

    const e = P.createEngine();
    let r = e.update(frame({}), 0);
    check('on track, cruising: live and quiet', r.live && Object.values(r.levels).every((v) => v === 0) && r.events.length === 0);
    r = e.update(frame({ brake: 0.9, abs: 0.6, chassis: { FL: corner(30, 0.3), FR: corner(30, 0.3) } }), 33);
    check('ABS working: brake pulses, no lock-up judder on top', r.levels.abs > 0.5 && r.levels.lockup === 0);
    r = e.update(frame({ brake: 0.9, chassis: { FL: corner(30, 0.4), FR: corner(30, 0.5) } }), 66);
    check('fronts sliding with no ABS: lock-up', r.levels.lockup > 0.9 && r.levels.abs === 0);
    r = e.update(frame({ throttle: 1, tc: 0.4 }), 99);
    check('TC cutting: throttle buzz', r.levels.tc > 0.45 && r.levels.tc <= 1);
    r = e.update(frame({ throttle: 1, tc: 0.02 }), 132);
    check('a TC flicker under 5 % is ignored', r.levels.tc === 0);
    r = e.update(frame({ throttle: 1, chassis: { RL: corner(30, 0.5), RR: corner(30, 0.6) } }), 165);
    check('rears sliding under power: wheelspin', r.levels.spin > 0.6);
    r = e.update(frame({ throttle: 0.9, rpm: 7920 }), 198);
    check('at the limiter, foot down: limiter taps', r.levels.limiter === 1);
    r = e.update(frame({ throttle: 0.2, rpm: 7920 }), 231);
    check('high revs off the throttle (a downshift blip) is not the limiter', r.levels.limiter === 0);
    r = e.update(frame({ throttle: 1, rpm: 9000, maxRpm: 0 }), 264);
    check('no max RPM from the sim: no limiter', r.levels.limiter === 0);
    e.update(frame({ gear: 3 }), 297);
    r = e.update(frame({ gear: 4, g: [0, 0, 6] }), 330);
    check('upshift: one throttle tap; impacts are the seat\u2019s, not the pedals\u2019', r.events.length === 1 && r.events[0].id === 'shift');
    r = e.update(frame({ abs: 1, brake: 1, pit: { phase: 'entering', limiterOn: true } }), 363);
    check('pit lane: quiet', !r.live && r.why === 'in the pits' && r.levels.abs === 0);
    r = e.update(frame({ abs: 1, brake: 1, replay: true }), 396);
    check('replay: quiet', !r.live && r.why === 'replay');
    r = e.update(null, 429);
    check('no telemetry: quiet', !r.live && r.why === 'no telemetry');

    const set = P.applyPatch(P.normalizeSettings(null), { master: 50, effects: { abs: { strength: 80 }, tc: { on: false } } });
    const m = P.mix({ abs: 1, lockup: 0, tc: 1, spin: 0, limiter: 0 }, set);
    check('mix: strength × overall, off = silent', Math.abs(m.abs - 0.4) < 1e-9 && m.tc === 0);
    check('mix: no levels = silence', Object.values(P.mix(null, set)).every((v) => v === 0));
    check('event gain follows the shift strength', Math.abs(P.eventGain({ id: 'shift', amp: 1 }, set) - (set.effects.shift.strength / 100) * 0.5) < 1e-9);
    const mt = P.meters({ abs: 0.3, lockup: 0, tc: 0, spin: 0.2, limiter: 1 }, ['shift']);
    check('meters: one per effect, shift lights when it fired', P.IDS.every((id) => id in mt) && mt.shift === 1 && mt.limiter === 1 && mt.abs === 0.3);
  }

  console.log('\n7) pedal service (same service, own key, channels and window)');
  {
    const windows = [];
    const fakeWindow = () => {
      const w = { sent: [], destroyed: false, webContents: { send: (ch, msg) => w.sent.push([ch, msg]) }, on() {}, isDestroyed: () => w.destroyed, destroy: () => { w.destroyed = true; } };
      windows.push(w);
      return w;
    };
    let saved = null;
    const logs = [];
    const svc = createShakerService({
      engine: P, key: 'pedals', channel: 'pedals',
      createWindow: fakeWindow, getSettings: () => saved, saveSettings: (s) => { saved = s; }, log: (l) => logs.push(l),
    });
    svc.sync({ shakers: { enabled: true }, pedals: null });
    check('reads its own key (shakers on does not open the pedals window)', windows.length === 0);
    svc.sync({ pedals: { enabled: true } });
    check('pedals on: its window opens', windows.length === 1);
    const w = windows[0];
    svc.onReport({ type: 'ready' });
    svc.onReport({ type: 'outputs', list: [{ deviceId: 'p1', label: 'Pedal amp' }] });
    let st = svc.status();
    check('status names the rig and lists the pedal effects', st.rig === 'pedals' && st.effects.map((e) => e.id).join() === P.IDS.join() && st.settings.layout === 'split');
    svc.setConfig({ deviceId: 'p1', effects: { limiter: { on: false } } });
    check('saved to its own slice, label kept', saved.deviceLabel === 'Pedal amp' && saved.effects.limiter.on === false && !('kerbs' in saved.effects));
    svc.feel('tc'); svc.feel('kerbs');
    check('Feel it: pedal effects only', w.sent.filter(([, m]) => m.type === 'feel').map(([, m]) => m.id).join() === 'tc');
    svc.onReport({ type: 'levels', live: true, meters: { tc: 0.7, kerbs: 1 } });
    st = svc.status();
    check('meters are the pedal effects', st.meters.tc === 0.7 && !('kerbs' in st.meters) && 'limiter' in st.meters);
    svc.onReport({ type: 'status', state: 'playing', output: { label: 'Pedal amp' } });
    check('logs under its own tag', logs.some((l) => l.startsWith('[pedals] playing')));
    const handles = [], ons = [];
    svc.registerIpc({ handle: (ch) => handles.push(ch), on: (ch) => ons.push(ch) });
    check('IPC on pedals: channels, reports on the shared shakers:report', handles.sort().join() === 'pedals:feel,pedals:getState,pedals:outputs,pedals:page,pedals:setConfig' && ons.join() === 'shakers:report');
    check('a report from another window is not ours', svc.isOurs({}) === false && svc.isOurs(w.webContents) === true);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
