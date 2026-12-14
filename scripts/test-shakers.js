#!/usr/bin/env node
/**
 * Bass shakers: the effect rules (electron/peripherals/shakerEngine.js) and
 * the main-process service (shakerService.js) with a fake hidden window.
 * No sound card, no Electron.
 */
'use strict';
const S = require('../electron/peripherals/shakerEngine');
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
      maxRpm: 8000,
      pedals: { throttle: o.throttle || 0, brake: o.brake || 0, abs: o.abs || 0 },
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

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
