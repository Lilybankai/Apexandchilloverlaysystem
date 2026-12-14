#!/usr/bin/env node
'use strict';
// Peripherals: MOZA protocol encoder/parser + LED engine. Pure, no hardware.
const assert = require('assert');
const path = require('path');
const moza = require(path.join(__dirname, '..', 'electron', 'peripherals', 'mozaProtocol.js'));
const led = require(path.join(__dirname, '..', 'electron', 'peripherals', 'ledEngine.js'));
const catalog = require(path.join(__dirname, '..', 'electron', 'peripherals', 'catalog.js'));
const { createSnapshotter } = require(path.join(__dirname, '..', 'electron', 'peripherals', 'snapshot.js'));
const { createLedLoop } = require(path.join(__dirname, '..', 'electron', 'peripherals', 'ledLoop.js'));

let n = 0;
const t = (name, fn) => { fn(); n++; };
const hex = (b) => Buffer.from(b).toString('hex').match(/../g).join(' ');

// ---- protocol: frames captured on Carl's R12 + KS, 2026-12-14 ----
t('telemetry-mode read frame', () => assert.strictEqual(hex(moza.readTelemetryMode()), '7e 03 40 17 1c 00 00 01'));
t('telemetry-mode write 1', () => assert.strictEqual(hex(moza.writeTelemetryMode(1)), '7e 03 3f 17 1c 00 01 01'));
t('mask LEDs 1-3, little-endian', () => assert.strictEqual(hex(moza.writeMask(7)), '7e 04 3f 17 1a 00 07 00 06'));
t('mask all 10', () => assert.strictEqual(hex(moza.writeMask(0x3ff)).slice(0, 23), '7e 04 3f 17 1a 00 ff 03'));
t('rpm-brightness read matches the probe', () => assert.strictEqual(hex(moza.readRpmBrightness()), '7e 04 40 17 1b 00 ff 00 00'));
t('colour frames: two x 20 bytes of [idx,R,G,B]', () => {
  const [a, b] = moza.writeColors([{ r: 255, g: 0, b: 0 }]);
  assert.strictEqual(a.length, 4 + 22 + 1);
  assert.deepStrictEqual([...a.subarray(4, 6)], [25, 0]);
  assert.deepStrictEqual([...a.subarray(6, 14)], [0, 255, 0, 0, 1, 0, 0, 0]);
  assert.strictEqual(b[6], 5);
  assert.strictEqual(b[22], 9);
});
t('only whitelisted commands encode', () => {
  assert.throws(() => moza.encode('motorStrength', 'write', [1]));
  assert.throws(() => moza.encode('sendRpmTelemetry', 'read'));
  assert.throws(() => moza.encode('rpmBrightness', 'write', [1]));
  assert.throws(() => moza.encode('sendRpmTelemetry', 'write', [1]));
});
t('parser: mode reply + firmware log + brightness reply, split across chunks', () => {
  const p = new moza.FrameParser();
  const modeReply = Buffer.from('7e03c0711c0001dc', 'hex');
  const ack = Buffer.from('7e03bf711c0001db', 'hex');
  const logText = Buffer.from('[INFO]param_manage.c:340 Table 2, Param 24 Written: 2 0.00000\n', 'latin1');
  const logBody = Buffer.concat([Buffer.from([0x7e, 1 + logText.length, 0x0e, 0x71, 0x05]), logText]);
  const logFrame = Buffer.concat([logBody, Buffer.from([moza.checksum(logBody)])]);
  assert.strictEqual(logFrame[logFrame.length - 1], 0x9b, 'checksum matches the captured log frame');
  const bright = Buffer.from('7e04c0711b00ff502a', 'hex');
  const all = Buffer.concat([Buffer.from([0x00, 0x13]), modeReply, ack, logFrame, bright]);
  const got = [...p.push(all.subarray(0, 11)), ...p.push(all.subarray(11, 40)), ...p.push(all.subarray(40))];
  assert.strictEqual(got.length, 4);
  assert.strictEqual(moza.parseTelemetryModeReply(got[0]), 1);
  assert.strictEqual(moza.parseTelemetryModeReply(got[1]), null, 'a write ack is not a read reply');
  assert.ok(got[2].log.startsWith('[INFO]param_manage.c:340'));
  assert.strictEqual(got[3].data[3], 0x50);
});
t('parser drops a corrupt frame and resyncs', () => {
  const p = new moza.FrameParser();
  const got = p.push(Buffer.from('7e03c0711c0001ff' + '7e03c0711c0002dd', 'hex'));
  assert.strictEqual(got.length, 1);
  assert.strictEqual(moza.parseTelemetryModeReply(got[0]), 2);
});

// ---- LED engine ----
const P = led.normalizeProfile(null);
const snap = (o) => Object.assign({ onTrack: true, rpm: 0, maxRpm: 8000, pitLimiter: false, blueFlag: false, yellowFlag: false, finishedAt: 0 }, o);
const bits = (m) => m.toString(2).split('').filter((c) => c === '1').length;

t('defaults: 10 colours, 4 green 3 yellow 2 red 1 blue', () => {
  assert.strictEqual(P.rpm.colors.length, 10);
  assert.deepStrictEqual(led.hexToRgb(P.rpm.colors[0]), { r: 0, g: 255, b: 0 });
  assert.deepStrictEqual(led.hexToRgb(P.rpm.colors[9]), { r: 0, g: 80, b: 255 });
});
t('off track = dark', () => assert.strictEqual(led.compute(P, snap({ onTrack: false, rpm: 7900 }), 0, 0).mask, 0));
t('low rpm = dark, rising rpm fills from LED 1', () => {
  assert.strictEqual(led.compute(P, snap({ rpm: 4000 }), 0, 0).mask, 0);
  const r = led.compute(P, snap({ rpm: 8000 * 0.90 }), 0, 0);
  assert.strictEqual(r.reason, 'rpm');
  assert.strictEqual(r.mask, 0b111, '86, 87.5, 89 lit; 90.5 not');
  assert.strictEqual(bits(led.compute(P, snap({ rpm: 8000 * 0.98 }), 0, 0).mask), 10);
});
t('shift flash at 98.5 %', () => {
  const a = led.compute(P, snap({ rpm: 7950 }), 0.0, 0);
  const b = led.compute(P, snap({ rpm: 7950 }), 1 / 16 + 0.001, 0);
  assert.strictEqual(a.reason, 'shift');
  assert.notStrictEqual(a.mask, b.mask);
});
t('no maxRpm = dark, never divide by zero', () => assert.strictEqual(led.compute(P, snap({ maxRpm: 0, rpm: 5000 }), 0, 0).mask, 0));
t('priority: blue > yellow > pit limiter > rpm', () => {
  assert.strictEqual(led.compute(P, snap({ blueFlag: true, yellowFlag: true, pitLimiter: true, rpm: 7900 }), 0, 0).reason, 'blue');
  assert.strictEqual(led.compute(P, snap({ yellowFlag: true, pitLimiter: true }), 0, 0).reason, 'yellow');
  assert.strictEqual(led.compute(P, snap({ pitLimiter: true, rpm: 7900 }), 0, 0).reason, 'pitLimiter');
});
t('pit limiter chase lights 2 mirrored LEDs', () => {
  const r = led.compute(P, snap({ pitLimiter: true }), 0, 0);
  assert.strictEqual(r.mask, (1 << 0) | (1 << 9));
});
t('disabled overrides fall through to the rpm bar', () => {
  const q = led.normalizeProfile({ blueFlag: { enabled: false } });
  assert.strictEqual(led.compute(q, snap({ blueFlag: true, rpm: 7400 }), 0, 0).reason, 'rpm');
});
t('chequered shows for its seconds, then stops', () => {
  assert.strictEqual(led.compute(P, snap({ finishedAt: 1000 }), 0, 5000).reason, 'chequered');
  assert.notStrictEqual(led.compute(P, snap({ finishedAt: 1000 }), 0, 20000).reason, 'chequered');
});
t('normalize: junk is replaced, good values kept, clamped', () => {
  const q = led.normalizeProfile({ rpm: { colors: ['#FF00FF', 'red', 7], thresholds: [50, 200, -3, 'x'] }, shift: { hz: 999, color: '' }, pitLimiter: { style: 'disco' } });
  assert.strictEqual(q.rpm.colors[0], '#ff00ff');
  assert.strictEqual(q.rpm.colors[1], P.rpm.colors[1]);
  assert.deepStrictEqual(q.rpm.thresholds.slice(0, 4), [50, 100, 0, P.rpm.thresholds[3]]);
  assert.strictEqual(q.shift.hz, 15);
  assert.strictEqual(q.shift.color, '');
  assert.strictEqual(q.pitLimiter.style, 'chase');
});

// ---- catalogue: Carl's real scan, 2026-12-14 ----
t('catalogue: MOZA with COM port supported, PC kit hidden, unknowns listed', () => {
  const scan = [
    { vid: '35d6', pid: '2510', name: 'USB2.1 Hub' },
    { vid: '346e', pid: '0006', name: 'MOZA R12 Base' },
    { vid: '346e', pid: '0006', mi: '00', name: 'MOZA R12 Base', port: 'COM3' },
    { vid: '0e6a', pid: '1620', name: 'Gaming KB' },
    { vid: '328f', pid: '00e2', name: 'EMEET SmartCam C960' },
    { vid: '0d8c', pid: '0134', name: 'TONOR TC310 USB MIC' },
    { vid: '1500', pid: '3005', name: 'HOTSPOTEKUSB HID DEMO' },
    { vid: '1a86', pid: '7523', name: 'USB-SERIAL CH340', port: 'COM7' },
  ];
  const c = catalog.classify(scan);
  assert.strictEqual(c[0].key, '346e:0006');
  assert.strictEqual(c[0].support, 'supported');
  assert.strictEqual(c[0].port, 'COM3');
  assert.ok(c.find((d) => d.key === '1a86:7523' && d.support === 'planned'));
  assert.ok(c.find((d) => d.key === '1500:3005' && d.support === 'unknown'));
  for (const k of ['35d6:2510', '0e6a:1620', '328f:00e2', '0d8c:0134']) assert.ok(!c.find((d) => d.key === k), k + ' hidden');
});

t('catalogue: Asetek SimSports named and listed, Asetek coolers hidden', () => {
  const c = catalog.classify([
    { vid: '2433', pid: 'f303', name: 'HID-compliant game controller' },
    { vid: '2433', pid: 'f203', name: '' },
    { vid: '2433', pid: 'f300', name: 'Invicta DD' },
    { vid: '2433', pid: 'f1a0', name: '' },
    { vid: '2433', pid: 'b200', name: 'Asetek 690LC' },
  ]);
  const by = (k) => c.find((d) => d.key === k);
  assert.strictEqual(by('2433:f303').name, 'Asetek La Prima wheelbase');
  assert.strictEqual(by('2433:f303').kind, 'wheelbase');
  assert.strictEqual(by('2433:f303').support, 'planned');
  assert.strictEqual(by('2433:f303').brand, 'Asetek SimSports');
  assert.ok(/RaceHub/.test(by('2433:f303').note));
  assert.strictEqual(by('2433:f203').name, 'Asetek La Prima steering wheel');
  assert.strictEqual(by('2433:f203').kind, 'wheel');
  assert.ok(/Asetek wheel:/.test(by('2433:f203').note));
  assert.strictEqual(by('2433:f300').name, 'Invicta DD', 'a real name from Windows is kept');
  assert.strictEqual(by('2433:f1a0').name, 'Asetek SimSports accessory', 'an unknown f-series id still listed');
  assert.ok(!by('2433:b200'), 'liquid cooler hidden');
});

// ---- telemetry frame -> LED snapshot ----
const frameOf = (o = {}) => ({ connected: true, session: { onTrack: true, flag: 'green', sectorFlags: ['none', 'none', 'none'], ...(o.session || {}) },
  player: { rpm: 7000, maxRpm: 8000, lap: { sector: 2 }, pit: { phase: 'none', limiterOn: false }, ...(o.player || {}) }, relative: o.relative || [] });
t('snapshot: live LMU-style frame', () => {
  const s = createSnapshotter(() => 1)(frameOf());
  assert.deepStrictEqual(s, { onTrack: true, rpm: 7000, maxRpm: 8000, pitLimiter: false, blueFlag: false, yellowFlag: false, finishedAt: 0, upshiftAt: 0 });
});
t('snapshot: demo, replay, menus, unknown rpm are all dark', () => {
  const snap = createSnapshotter();
  assert.strictEqual(snap({ ...frameOf(), connected: false }).onTrack, false);
  assert.strictEqual(snap(frameOf({ session: { replay: true } })).onTrack, false);
  assert.strictEqual(snap(frameOf({ session: { onTrack: false } })).onTrack, false);
  assert.strictEqual(snap(null).onTrack, false);
  const u = snap(frameOf({ player: { rpm: -1, maxRpm: -1 } }));
  assert.strictEqual(u.rpm, 0); assert.strictEqual(u.maxRpm, 0);
});
t('snapshot: limiter, blue (sim flag or yieldTo), yellow in OUR sector only', () => {
  const snap = createSnapshotter();
  assert.strictEqual(snap(frameOf({ player: { pit: { limiterOn: true } } })).pitLimiter, true);
  assert.strictEqual(snap(frameOf({ player: { flags: { blue: true } } })).blueFlag, true);
  assert.strictEqual(snap(frameOf({ relative: [{ yieldTo: false }, { yieldTo: true }] })).blueFlag, true);
  assert.strictEqual(snap(frameOf({ session: { sectorFlags: ['none', 'yellow', 'none'] } })).yellowFlag, true);
  assert.strictEqual(snap(frameOf({ session: { sectorFlags: ['yellow', 'none', 'none'] } })).yellowFlag, false, 'yellow elsewhere on track');
  assert.strictEqual(snap(frameOf({ player: { flags: { localYellow: true } } })).yellowFlag, true);
});
t('snapshot: chequered timestamp set once when we finish, cleared after', () => {
  let now = 5000;
  const snap = createSnapshotter(() => now);
  assert.strictEqual(snap(frameOf({ player: { finished: true } })).finishedAt, 5000);
  now = 6000;
  assert.strictEqual(snap(frameOf({ player: { finished: true } })).finishedAt, 5000);
  assert.strictEqual(snap(frameOf({ player: { finished: false } })).finishedAt, 0);
});

t('snapshot: upshift marked on the gear change, until the revs stop falling', () => {
  let now = 1000;
  const snap = createSnapshotter(() => now);
  const f = (gear, rpm) => frameOf({ player: { gear, rpm } });
  assert.strictEqual(snap(f(3, 7900)).upshiftAt, 0);
  now += 33; assert.strictEqual(snap(f(4, 7900)).upshiftAt, 1033, 'gear went up: revs not down yet');
  now += 33; assert.strictEqual(snap(f(4, 7000)).upshiftAt, 1033, 'still falling');
  now += 33; assert.strictEqual(snap(f(4, 6100)).upshiftAt, 1033);
  now += 33; assert.strictEqual(snap(f(4, 6100)).upshiftAt, 1033, 'flat is not climbing');
  now += 33; assert.strictEqual(snap(f(4, 6300)).upshiftAt, 0, 'climbing in the new gear: back to the revs');
  now += 33; assert.strictEqual(snap(f(3, 7600)).upshiftAt, 0, 'a downshift never darkens');
  now += 33; snap(f(4, 7600));
  now += 33; assert.strictEqual(snap(f(0, 7000)).upshiftAt, 0, 'neutral ends it');
  now += 33; assert.strictEqual(snap(f(1, 3000)).upshiftAt, 0, 'neutral to first is not an upshift');
  now += 33; snap(f(2, 7000));
  now += 600; assert.strictEqual(snap(f(2, 5000)).upshiftAt, 0, 'ends after 500 ms even if the revs never rise');
  now += 33; snap(f(3, 7000));
  assert.strictEqual(snap(frameOf({ session: { replay: true }, player: { gear: 4, rpm: 7000 } })).upshiftAt, 0, 'off track ends it');
  assert.strictEqual(snap(f(5, 7000)).upshiftAt, 0, 'first frame back on track has nothing to compare');
});
t('engine: dark during an upshift unless switched off; flags still win', () => {
  const p = led.normalizeProfile(null);
  assert.strictEqual(p.shift.clearOnUpshift, true, 'on by default');
  assert.strictEqual(led.normalizeProfile({ shift: { clearOnUpshift: false } }).shift.clearOnUpshift, false);
  const snapAt = (o) => ({ onTrack: true, rpm: 7900, maxRpm: 8000, pitLimiter: false, blueFlag: false, yellowFlag: false, finishedAt: 0, upshiftAt: 1000, ...o });
  const r = led.compute(p, snapAt(), 0, 1100);
  assert.strictEqual(r.reason, 'upshift'); assert.ok(r.lit.every((v) => !v));
  assert.strictEqual(led.compute(p, snapAt(), 0, 1000 + led.UPSHIFT_DARK_MS).reason, 'shift', 'a stale mark is ignored');
  assert.strictEqual(led.compute(led.normalizeProfile({ shift: { clearOnUpshift: false } }), snapAt(), 0, 1100).reason, 'shift');
  assert.strictEqual(led.compute(p, snapAt({ blueFlag: true }), 0, 1100).reason, 'blue');
  assert.strictEqual(led.compute(p, snapAt({ pitLimiter: true }), 0, 1100).reason, 'pitLimiter');
});
t('loop: the bar goes dark on the frame the gear goes up', () => {
  let now = 1000;
  const sent = [];
  const loop = createLedLoop({ send: (c, l, m) => sent.push(m), now: () => now });
  loop.setFrame(frameOf({ player: { gear: 3, rpm: 7700 } })); loop.tick();
  assert.ok(sent[0] > 0, 'lit at high revs');
  now += 33; loop.setFrame(frameOf({ player: { gear: 4, rpm: 7700 } })); loop.tick();
  assert.strictEqual(sent[1], 0, 'dark although the revs are still high');
});

// ---- the 30 Hz loop ----
t('loop: sends on change, keep-alive only every 500 ms, dark when the feed goes stale', () => {
  let now = 1000;
  const sent = [];
  const loop = createLedLoop({ send: (c, l, m) => sent.push(m), now: () => now });
  loop.setFrame(frameOf({ player: { rpm: 7400 } }));
  loop.tick(); assert.deepStrictEqual(sent, [0b11111]);
  now += 33; loop.tick(); assert.strictEqual(sent.length, 1, 'unchanged frame not resent');
  now += 500; loop.tick(); assert.strictEqual(sent.length, 2, 'keep-alive');
  now += 3000; loop.tick(); assert.strictEqual(sent[sent.length - 1], 0, 'stale telemetry = dark');
});
t('loop: preview overrides live, identify lights one LED, then live resumes', () => {
  let now = 0;
  const sent = [];
  const reasons = [];
  const loop = createLedLoop({ send: (c, l, m) => sent.push({ c, m }), now: () => now, onReason: (r) => reasons.push(r) });
  loop.setFrame(frameOf({ player: { rpm: 7400 } }));
  assert.strictEqual(loop.preview('nope'), false);
  loop.preview('identify', null, 3);
  loop.tick(); assert.strictEqual(sent[0].m, 1 << 3);
  now += 1600; loop.setFrame(frameOf({ player: { rpm: 7400 } }));
  loop.tick(); assert.strictEqual(sent[sent.length - 1].m, 0b11111, 'back to live');
  loop.preview('blueFlag', { blueFlag: { color: '#00ffff' } });
  now += 10; loop.tick();
  assert.deepStrictEqual(sent[sent.length - 1].c[0], { r: 0, g: 255, b: 255 }, 'preview uses unsaved edits');
  assert.deepStrictEqual(reasons, ['preview', 'rpm', 'preview']);
});

console.log(`test-peripherals: ${n} passed`);
