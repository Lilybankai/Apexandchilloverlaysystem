#!/usr/bin/env node
'use strict';
// Peripherals service against a fake worker (no hardware): gate, device pick,
// busy port, settings, telemetry URL, preview validation, IPC, quit hold.
const assert = require('assert');
const path = require('path');
const { createPeripheralsService } = require(path.join(__dirname, '..', 'electron', 'peripherals', 'service.js'));
const FAKE = path.join(__dirname, 'fixtures', 'fake-peripherals-worker.js');
const MOZA = [{ vid: '346e', pid: '0006', name: 'MOZA R12 Base' }, { vid: '346e', pid: '0006', mi: '00', name: 'MOZA R12 Base', port: 'COM3' }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function make(opts = {}) {
  const seen = [];
  let saved = null;
  let gate = opts.allowed !== undefined ? opts.allowed : true;
  const svc = createPeripheralsService({
    getSettings: () => opts.settings || null,
    saveSettings: (s) => { saved = s; },
    allowed: () => gate,
    workerPath: FAKE,
    workerData: { devices: opts.devices || MOZA, busy: !!opts.busy },
    tap: (m) => { if (m.ev === 'seen') seen.push(m.m); },
  });
  return { svc, seen, saved: () => saved, setGate: (g) => { gate = g; } };
}

(async () => {
  let n = 0;
  { // gate closed (stable): no worker, nothing touched
    const { svc, seen, setGate } = make({ allowed: false });
    svc.sync(); await sleep(150);
    assert.strictEqual(seen.length, 0);
    assert.strictEqual(svc.status().available, false);
    setGate(true); svc.sync(); await sleep(200);
    assert.strictEqual(svc.status().connection.state, 'connected', 'opening the gate starts it');
    setGate(false); svc.sync(); await sleep(200);
    assert.strictEqual(svc.status().connection.state, 'idle', 'closing the gate stops it');
    n++;
  }
  { // picks the MOZA, sends profile first, connects COM3; telemetry URL forwarded
    const { svc, seen } = make();
    svc.setTelemetryPort(5173);
    svc.sync(); await sleep(250);
    const cmds = seen.map((m) => m.cmd);
    assert.strictEqual(cmds[0], 'profile');
    assert.ok(seen.find((m) => m.cmd === 'telemetry' && m.url === 'ws://127.0.0.1:5173/ws'));
    assert.ok(seen.find((m) => m.cmd === 'connect' && m.port === 'COM3'));
    const st = svc.status();
    assert.strictEqual(st.connection.state, 'connected');
    assert.strictEqual(st.target.name, 'MOZA R12 Base');
    assert.strictEqual(st.reason, 'rpm');
    assert.strictEqual(svc.preview('disco'), false, 'unknown preview refused');
    assert.strictEqual(svc.preview('blueFlag', { blueFlag: { color: '#00ffff' } }), true);
    await sleep(50);
    const pv = seen.find((m) => m.cmd === 'preview');
    assert.strictEqual(pv.profile.blueFlag.color, '#00ffff', 'preview profile normalised');
    svc.setTelemetryPort(null); await sleep(50);
    assert.ok(seen.find((m) => m.cmd === 'telemetry' && m.url === null));
    await svc.stop();
    assert.strictEqual(svc.status().connection.state, 'idle');
    n++;
  }
  { // busy port (Pit House open)
    const { svc } = make({ busy: true });
    svc.sync(); await sleep(250);
    assert.strictEqual(svc.status().connection.state, 'busy');
    await svc.stop(); n++;
  }
  { // nothing supported plugged in
    const { svc, seen } = make({ devices: [{ vid: '0e6a', pid: '1620', name: 'Gaming KB' }] });
    svc.sync(); await sleep(200);
    assert.strictEqual(svc.status().target, null);
    assert.ok(!seen.find((m) => m.cmd === 'connect'));
    await svc.stop(); n++;
  }
  { // switched off: sees the device, never connects; profile saved normalised
    const { svc, seen, saved } = make({ settings: { enabled: false } });
    svc.sync(); await sleep(200);
    assert.ok(svc.status().target);
    assert.ok(!seen.find((m) => m.cmd === 'connect'));
    const p = svc.saveProfile({ rpm: { colors: ['#123456'] }, blueFlag: { enabled: false } });
    assert.strictEqual(p.rpm.colors[0], '#123456');
    assert.strictEqual(saved().profile.blueFlag.enabled, false);
    assert.strictEqual(saved().enabled, false);
    svc.setEnabled(true); await sleep(150);
    assert.strictEqual(svc.status().connection.state, 'connected');
    assert.strictEqual(svc.resetProfile().rpm.colors[0], '#00ff00');
    await svc.stop(); n++;
  }
  { // IPC surface + quit hold
    const { svc } = make();
    const handlers = {};
    svc.registerIpc({ handle: (ch, fn) => { handlers[ch] = fn; } });
    assert.deepStrictEqual(Object.keys(handlers).sort(), ['peripherals:getProfile', 'peripherals:getState', 'peripherals:preview', 'peripherals:rescan', 'peripherals:resetProfile', 'peripherals:saveProfile', 'peripherals:setEnabled']);
    assert.strictEqual(handlers['peripherals:setEnabled'](null, 'yes').enabled, false, 'only literal true switches on');
    assert.strictEqual(handlers['peripherals:preview'](null, { evil: 1 }), false);
    svc.sync(); await sleep(150);
    const listeners = {};
    let quits = 0;
    const app = { on: (ev, fn) => { listeners[ev] = fn; }, quit: () => { quits++; } };
    svc.installQuitHooks(app);
    let prevented = 0;
    listeners['before-quit']({ preventDefault: () => { prevented++; } });
    listeners['before-quit']({ preventDefault: () => { prevented++; } }); // another service's quit() mid-restore
    assert.strictEqual(prevented, 2, 'quit held until the wheel is restored');
    await sleep(300);
    assert.strictEqual(quits, 1);
    let p3 = 0; listeners['before-quit']({ preventDefault: () => { p3++; } });
    assert.strictEqual(p3, 0, 'then lets the app go');
    n++;
  }
  console.log(`test-peripherals-service: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
