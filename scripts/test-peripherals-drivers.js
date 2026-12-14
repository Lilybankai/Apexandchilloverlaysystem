#!/usr/bin/env node
'use strict';
// Device drivers against simulated hardware (no serial port): the SimHub
// protocol (checked against the example packets ESP-SimHub's PROTOCOL.md
// documents), a simulated SimHub board end to end, the MOZA driver's
// save/restore, and the engine stretching one profile to any number of lights.
const assert = require('assert');
const path = require('path');
const P = (f) => require(path.join(__dirname, '..', 'electron', 'peripherals', f));
const sh = P('simhubProtocol.js');
const simhub = P('drivers/simhub.js');
const mozaDrv = P('drivers/moza.js');
const drivers = P('drivers/index.js');
const led = P('ledEngine.js');
const { createLedLoop } = P('ledLoop.js');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const hex = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- protocol ---------------------------------------------------------------

t('simhub: packets match every complete example in PROTOCOL.md', () => {
  const V = [
    '01 01 FF 03 03 31 10 6A', '01 01 00 02 03 30 38', '01 01 01 02 03 34 83', '01 01 02 02 03 32 CD',
    '01 01 03 02 03 42 E3', '01 01 04 09 03 03 03 58 6C 69 73 74 0A 51', '01 01 05 02 03 4E 7F',
    '01 01 06 02 03 49 E4', '01 01 07 02 03 4A 0B', '01 01 08 0C 03 03 03 58 6D 63 75 74 79 70 65 0A 78',
    '01 01 09 03 03 38 0B 6C', '01 01 0A 03 03 47 20 97', '01 01 0B 0C 03 58 6B 65 65 70 61 6C 69 76 65 0A 11',
  ];
  for (const v of V) {
    const b = hex(v);
    assert.ok(sh.packet(b[2], b.subarray(4, b.length - 1)).equals(b), v);
  }
  assert.ok(sh.hello().equals(hex('0101FF030331106A')));
  assert.throws(() => sh.packet(0, new Array(33).fill(0)), /1\.\.32/);
});

t('simhub: reply parser handles split chunks, strings, events and noise', () => {
  const p = new sh.ReplyParser();
  assert.deepStrictEqual(p.push(hex('03')), []);
  assert.deepStrictEqual(p.push(hex('FF 08')), [{ type: 'ack', id: 0xff }]);
  assert.deepStrictEqual(p.push(hex('6A')), [{ type: 'byte', value: 0x6a }]);
  const r = p.push(Buffer.concat([hex('06 03'), Buffer.from('Bar'), hex('20 06 01 0A 20 09 03 02 05 01 7F 04 02 04')]));
  assert.deepStrictEqual(r, [
    { type: 'string', text: 'Bar' }, { type: 'string', text: '\n' }, { type: 'event', kind: 3 }, { type: 'nack', id: 2, reason: 4 },
  ]);
});

/** Apply '6' command payloads to an LED array the way the firmware reads them. */
function applyLedCommand(leds, data) {
  assert.strictEqual(data[0], 0x03); assert.strictEqual(data[1], 0x36);
  let i = 2;
  for (;;) {
    const mode = data[i++];
    if (mode === 0x00) break;
    if (mode === 0x02) {
      const start = data[i++], count = data[i++];
      for (let k = 0; k < count; k++) { leds[start + k] = [data[i], data[i + 1], data[i + 2]]; i += 3; }
    } else if (mode === 0x03) {
      const start = data[i++], count = data[i++];
      const c = [data[i], data[i + 1], data[i + 2]]; i += 3;
      for (let k = 0; k < count; k++) leds[start + k] = c.slice();
    } else throw new Error(`bad mode ${mode}`);
  }
  assert.strictEqual(i, data.length, 'terminator is the last byte');
}

t('simhub: LED frames fit 32-byte packets and paint exactly what was asked', () => {
  for (const count of [1, 8, 10, 16, 24, 60, 144]) {
    const colors = [], lit = [];
    for (let i = 0; i < count; i++) { colors.push({ r: (i * 37) & 255, g: (i * 91) & 255, b: (i * 13) & 255 }); lit.push(i % 3 !== 0); }
    const cmds = sh.ledCommands(colors, lit);
    const leds = new Array(count).fill(null);
    for (const c of cmds) { assert.ok(c.length <= sh.MAX_DATA, `${count}: ${c.length} bytes`); applyLedCommand(leds, c); }
    for (let i = 0; i < count; i++) assert.deepStrictEqual(leds[i], lit[i] ? [colors[i].r, colors[i].g, colors[i].b] : [0, 0, 0], `${count}/${i}`);
  }
  // a flashing flag (one colour everywhere) is a single 9-byte command
  const flag = sh.ledCommands(new Array(16).fill({ r: 0, g: 80, b: 255 }), new Array(16).fill(true));
  assert.strictEqual(flag.length, 1);
  assert.strictEqual(flag[0].length, 9);
});

// ---- a simulated SimHub board ---------------------------------------------------

/**
 * Behaves like ESP-SimHub's documented firmware: ACKs every packet (even
 * out-of-sequence ones, which it discards), expects ids 0,1,..,127,128,0,...
 * Optional: deaf for the first `bootMs` (reset on open).
 */
function fakeBoard({ count = 16, name = 'Test bar', bootMs = 0, wrapTo128 = true } = {}) {
  const leds = new Array(count).fill(null).map(() => [0, 0, 0]);
  const born = Date.now();
  let expected = 0;
  const log = { packets: 0, dropped: 0, ledCommands: 0, maxInflight: 0 };
  let onReply = () => {};
  let rx = Buffer.alloc(0);
  const reply = (bytes) => setImmediate(() => onReply(Buffer.from(bytes)));
  return {
    leds, log,
    connect(cb) { onReply = cb; },
    write(buf) {
      if (Date.now() - born < bootMs) return true; // still in the bootloader
      rx = Buffer.concat([rx, buf]);
      while (rx.length >= 5) {
        assert.deepStrictEqual([...rx.subarray(0, 2)], [1, 1], 'header');
        const id = rx[2], len = rx[3];
        if (rx.length < 5 + len) break;
        const body = rx.subarray(2, 4 + len);
        assert.strictEqual(rx[4 + len], sh.crc8(body), 'crc');
        const data = rx.subarray(4, 4 + len);
        rx = rx.subarray(5 + len);
        log.packets++;
        reply([0x03, id]);
        if (id !== 0xff && id !== expected) { log.dropped++; continue; }
        if (id !== 0xff) expected = expected === 127 ? (wrapTo128 ? 128 : 0) : expected >= 128 ? 0 : expected + 1;
        const c = String.fromCharCode(data[1]);
        if (c === '1') reply([0x08, 0x6a]);
        else if (c === '4') reply([0x08, count]);
        else if (c === 'N') reply([0x06, name.length, ...Buffer.from(name), 0x20, 0x06, 0x01, 0x0a, 0x20]);
        else if (c === '6') { log.ledCommands++; applyLedCommand(leds, [...data]); reply([0x08, 0x15]); }
      }
      return true;
    },
  };
}

function sessionOn(board, drv = simhub) {
  let s;
  const io = { write: (b) => board.write(b), log: () => {}, sleep, now: () => Date.now() };
  s = drv.createSession(io);
  board.connect((buf) => s.onData(buf));
  return s;
}

t('simhub driver: handshake reads name and light count, even through a reset-on-open', async () => {
  const board = fakeBoard({ count: 24, name: 'DIY rev bar', bootMs: 600 });
  const s = sessionOn(board);
  const r = await s.start();
  assert.strictEqual(r.ok, true, r.detail);
  assert.strictEqual(r.ledCount, 24);
  assert.strictEqual(r.name, 'DIY rev bar');
});

t('simhub driver: a port that never answers is reported, not driven', async () => {
  const s = simhub.createSession({ write: () => true, log: () => {}, sleep, now: () => Date.now() });
  const r = await s.start();
  assert.deepStrictEqual(r, { ok: false, detail: 'not a SimHub device' });
});

t('simhub driver: frames reach the board one packet at a time; newest frame wins', async () => {
  const board = fakeBoard({ count: 40 });
  const s = sessionOn(board);
  assert.ok((await s.start()).ok);
  const green = { r: 0, g: 255, b: 0 }, red = { r: 255, g: 0, b: 0 };
  // a rainbow-ish bar needs several packets; send three frames back to back
  const many = new Array(40).fill(null).map((_, i) => ({ r: i * 6, g: 255 - i * 6, b: i }));
  s.frame(many, new Array(40).fill(true));
  s.frame(new Array(40).fill(green), new Array(40).fill(true));
  s.frame(new Array(40).fill(red), new Array(40).fill(false).map((_, i) => i < 10));
  for (let i = 0; i < 40 && board.log.ledCommands < 3; i++) { await sleep(10); s.tick(Date.now()); }
  await sleep(100); s.tick(Date.now());
  assert.deepStrictEqual(board.leds[0], [255, 0, 0]);
  assert.deepStrictEqual(board.leds[9], [255, 0, 0]);
  assert.deepStrictEqual(board.leds[10], [0, 0, 0], 'unlit = black');
  assert.strictEqual(board.log.dropped, 0);
  await s.stop();
  assert.ok(board.leds.every((c) => c.join() === '0,0,0'), 'stop() blanks the bar');
});

t('simhub driver: survives the packet-id wrap whichever way the firmware counts', async () => {
  for (const wrapTo128 of [true, false]) {
    const board = fakeBoard({ count: 4, wrapTo128 });
    const s = sessionOn(board);
    assert.ok((await s.start()).ok);
    for (let k = 0; k < 140; k++) {
      const c = { r: k, g: 0, b: 0 };
      s.frame([c, c, c, c], [true, true, true, true]);
      for (let w = 0; w < 50 && board.leds[0][0] !== k; w++) { await sleep(2); s.tick(Date.now()); }
      if (board.leds[0][0] !== k) {
        // dropped as out of sequence: the driver must notice and recover
        for (let w = 0; w < 100 && board.leds[0][0] !== k; w++) { await sleep(5); s.tick(Date.now()); }
      }
      assert.strictEqual(board.leds[0][0], k, `wrapTo128=${wrapTo128}, frame ${k}`);
    }
    assert.strictEqual(s.failed, '');
  }
});

t('simhub driver: a board that stops answering is reported as failed', async () => {
  const board = fakeBoard({ count: 4 });
  const s = sessionOn(board);
  assert.ok((await s.start()).ok);
  board.write = () => true; // unplugged-ish: nothing comes back
  for (let k = 0; k < 12; k++) {
    s.frame([{ r: k + 1, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }, { r: 0, g: 0, b: 0 }], [true, false, false, false]);
    for (let w = 0; w < 4; w++) { await sleep(220); s.tick(Date.now()); }
    if (s.failed) break;
  }
  assert.ok(s.failed);
});

// ---- MOZA driver -------------------------------------------------------------

t('moza driver: start saves the telemetry mode, frames write colours once, stop restores it', async () => {
  const proto = P('mozaProtocol.js');
  const writes = [];
  let s;
  const io = {
    write: (b) => {
      writes.push(Buffer.from(b));
      if (b.equals(proto.readTelemetryMode())) setImmediate(() => s.onData(hex('7e03c0711c0002dd'))); // mode 2, as the wheel answers
      return true;
    },
    log: () => {}, sleep, now: () => Date.now(),
  };
  s = mozaDrv.createSession(io);
  const r = await s.start();
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.ledCount, 10);
  assert.ok(writes.some((w) => w.equals(proto.writeTelemetryMode(1))));
  const c = new Array(10).fill({ r: 0, g: 255, b: 0 });
  const before = writes.length;
  s.frame(c, [true, true, false, false, false, false, false, false, false, false]);
  s.frame(c, [true, true, true, false, false, false, false, false, false, false]);
  const sent = writes.slice(before);
  assert.strictEqual(sent.length, 2 + 2, 'colours once (two frames), then one mask per frame');
  assert.ok(sent[3].equals(proto.writeMask(0b111)));
  await s.stop();
  assert.ok(writes[writes.length - 1].equals(proto.writeTelemetryMode(2)), 'saved mode put back');
  assert.ok(writes[writes.length - 2].equals(proto.writeMask(0)));
});

t('moza driver: no reply = not driven', async () => {
  const s = mozaDrv.createSession({ write: () => true, log: () => {}, sleep, now: () => Date.now() });
  assert.deepStrictEqual(await s.start(), { ok: false, detail: 'no reply from the wheel' });
});

// ---- registry + engine -----------------------------------------------------------

t('drivers: who connects on their own, who waits for Find lights', () => {
  const moza = { vid: '346e', pid: '0006', name: 'MOZA R12 Base', port: 'COM3' };
  const ch340 = { vid: '1a86', pid: '7523', name: 'USB-SERIAL CH340', port: 'COM7' };
  const shd = { vid: '2341', pid: '8036', name: 'SHd,Rev bar', port: 'COM5' };
  const kb = { vid: '046d', pid: 'c33f', name: 'Keyboard', port: '' };
  const auto = (d) => (drivers.DRIVERS.find((x) => x.autoConnect(d)) || {}).id;
  const probe = (d) => (drivers.DRIVERS.find((x) => x.mayProbe(d)) || {}).id;
  assert.strictEqual(auto(moza), 'moza');
  assert.strictEqual(auto(ch340), undefined);
  assert.strictEqual(probe(ch340), 'simhub');
  assert.strictEqual(auto(shd), 'simhub');
  assert.strictEqual(auto(kb), undefined);
  assert.strictEqual(probe(kb), undefined);
  assert.strictEqual(probe({ ...ch340, port: '' }), undefined, 'no serial port, nothing to probe');
  for (const d of drivers.DRIVERS) for (const k of ['id', 'label', 'serial', 'autoConnect', 'mayProbe', 'createSession']) assert.ok(k in d, `${d.id}.${k}`);
});

t('engine: one profile stretched to any bar keeps its shape', () => {
  const p = led.normalizeProfile(null);
  const same = led.fitBar(p, 10);
  assert.deepStrictEqual(same.colors, p.rpm.colors);
  for (const count of [1, 5, 16, 24]) {
    const b = led.fitBar(p, count);
    assert.strictEqual(b.colors.length, count);
    assert.strictEqual(b.thresholds[count - 1], p.rpm.thresholds[9], 'last light keeps the top switch point');
    for (let i = 1; i < count; i++) assert.ok(b.thresholds[i] >= b.thresholds[i - 1], 'switch points still rise');
    assert.strictEqual(b.colors[count - 1], p.rpm.colors[9]);
  }
  assert.strictEqual(led.fitBar(p, 16).colors[0], p.rpm.colors[0]);
  const snap = { onTrack: true, rpm: 7400, maxRpm: 8000 };
  const r16 = led.compute(p, snap, 0, 0, 16);
  assert.strictEqual(r16.lit.length, 16);
  const frac10 = led.compute(p, snap, 0, 0, 10).lit.filter(Boolean).length / 10;
  const frac16 = r16.lit.filter(Boolean).length / 16;
  assert.ok(Math.abs(frac10 - frac16) < 0.15, `same share of the bar lit (${frac10} vs ${frac16})`);
  const big = led.compute(p, { ...snap, blueFlag: true }, 0, 0, 60);
  assert.strictEqual(big.lit.length, 60);
  assert.strictEqual(big.mask, 0, 'no bitmask past 31 lights');
});

t('loop: a 16-light device gets 16-light frames, identify maps to the nearest light', () => {
  let now = 1000;
  const sent = [];
  const loop = createLedLoop({ ledCount: 16, send: (c, lit) => sent.push(lit), now: () => now });
  loop.preview('identify', null, 9);
  loop.tick();
  assert.strictEqual(sent[0].length, 16);
  assert.strictEqual(sent[0].indexOf(true), 15);
  loop.preview('identify', null, 0);
  now += 10; loop.tick();
  assert.strictEqual(sent[1].indexOf(true), 0);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); n++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; }
  }
  console.log(`test-peripherals-drivers: ${n}/${tests.length} passed`);
})();
