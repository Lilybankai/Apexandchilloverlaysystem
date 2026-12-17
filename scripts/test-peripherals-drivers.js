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
const F = P('fanatecProtocol.js');
const fanatecDrv = P('drivers/fanatec.js');
const catalog = P('catalog.js');
const drivers = P('drivers/index.js');
const led = P('ledEngine.js');
const { createLedLoop } = P('ledLoop.js');

let n = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);
const hex = (s) => Buffer.from(s.replace(/\s+/g, ''), 'hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- protocol ---------------------------------------------------------------
t('moza: steps aside for Pit House (lower-case exe names, a reason the page knows)', () => {
  assert.deepStrictEqual(mozaDrv.yieldTo.exe, ['moza pit house.exe']);
  assert.strictEqual(mozaDrv.yieldTo.detail, 'Pit House is open');
  for (const d of drivers.DRIVERS) if (d.yieldTo) assert.ok(d.yieldTo.exe.every((e) => e === e.toLowerCase() && /\.exe$/.test(e)), d.id);
});

t('processes: finds a running program by exe name, any case, and nothing made up', () => {
  if (process.platform !== 'win32') return;
  const pr = P('processes.js');
  const self = require('path').basename(process.execPath).toUpperCase();
  const r = pr.running([self, 'no-such-program-apex.exe']);
  assert.ok(r.has(self.toLowerCase()), [...r].join(','));
  assert.ok(!r.has('no-such-program-apex.exe'));
  assert.strictEqual(pr.running([]).size, 0);
});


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
 * Behaves like ESP-SimHub's firmware (src/ArqSerial.h): ACKs every packet
 * (even out-of-sequence ones, which it discards), expects ids 0,1,..,127,128,0,..,
 * a Hello restarts the count. Optional: deaf for the first `bootMs` (reset on
 * open), `noDone` (firmware that never sends 0x15), `lose(n, id)` (packet n
 * never arrives), `debug` (DebugPrint text after each ACK).
 */
function fakeBoard({ count = 16, name = 'Test bar', bootMs = 0, wrapTo128 = true, noDone = false, lose = null, debug = false } = {}) {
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
        if (lose && lose(log.packets, id)) { log.lost = (log.lost || 0) + 1; continue; } // never arrived: no ACK
        reply([0x03, id]);
        if (debug) reply([0x07, 0x04, 0x6c, 0x65, 0x64, 0x0a, 0x20]); // DebugPrintLn("led"): length 4 looks like a NACK
        if (id !== 0xff && id !== expected) { log.dropped++; continue; }
        if (id !== 0xff) expected = expected === 127 ? (wrapTo128 ? 128 : 0) : expected >= 128 ? 0 : expected + 1;
        else expected = 0; // a Hello restarts the count (ArqSerial: Arq_LastValidPacket = 255)
        const c = String.fromCharCode(data[1]);
        if (c === '1') reply([0x08, 0x6a]);
        else if (c === '4') reply([0x08, count]);
        else if (c === 'N') reply([0x06, name.length, ...Buffer.from(name), 0x20, 0x06, 0x01, 0x0a, 0x20]);
        else if (c === '6') { log.ledCommands++; applyLedCommand(leds, [...data]); if (!noDone) reply([0x08, 0x15]); }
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

async function paintFrames(board, s, frames, gapMs = 0) {
  for (let k = 1; k <= frames; k++) {
    const c = { r: k, g: 0, b: 0 };
    s.frame([c, c, c, c], [true, true, true, true]);
    for (let w = 0; w < 200 && board.leds[0][0] !== k && !s.failed; w++) { await sleep(5); s.tick(Date.now()); }
    assert.strictEqual(s.failed, '', `frame ${k}: ${s.failed}`);
    assert.strictEqual(board.leds[0][0], k, `frame ${k} painted`);
    if (gapMs) await sleep(gapMs);
  }
}

t('simhub driver: firmware that never sends "done" (0x15) stays connected and painted', async () => {
  const board = fakeBoard({ count: 4, noDone: true });
  const s = sessionOn(board);
  assert.ok((await s.start()).ok);
  await paintFrames(board, s, 30);
  assert.ok(board.log.packets < 30 * 2 + 10, `no needless resends (${board.log.packets} packets for 30 frames)`);
});

t('simhub driver: a packet lost on the wire (even 3 times running) is resent, numbering recovers', async () => {
  // lose packet #6 and its two retries, then every 17th packet once
  const lost = new Set([6, 7, 8]);
  const board = fakeBoard({ count: 4, lose: (n) => lost.has(n) || n % 17 === 0 });
  const s = sessionOn(board);
  assert.ok((await s.start()).ok);
  await paintFrames(board, s, 25);
  assert.ok(board.log.lost >= 4);
  for (const noDone of [true]) {
    const lost2 = new Set([6, 7, 8]);
    const b2 = fakeBoard({ count: 4, noDone, lose: (n) => lost2.has(n) });
    const s2 = sessionOn(b2);
    assert.ok((await s2.start()).ok);
    await paintFrames(b2, s2, 15);
  }
});

t('simhub driver: debug text from the firmware is skipped, not read as ACK/NACK', async () => {
  const parser = new sh.ReplyParser();
  const got = parser.push(Buffer.from([0x07, 0x04, 0x6c, 0x65, 0x64, 0x0a, 0x20, 0x03, 0x05, 0x08, 0x15]));
  assert.deepStrictEqual(got, [{ type: 'debug', text: 'led\n' }, { type: 'ack', id: 5 }, { type: 'byte', value: 0x15 }]);
  const board = fakeBoard({ count: 4, debug: true });
  const s = sessionOn(board);
  assert.ok((await s.start()).ok);
  await paintFrames(board, s, 10);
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
  for (const d of drivers.DRIVERS) for (const k of ['id', 'label', d.transport === 'hid' ? 'transport' : 'serial', 'autoConnect', 'mayProbe', 'createSession']) assert.ok(k in d, `${d.id}.${k}`);
  const fan = { vid: '0eb7', pid: '0020', port: 'HID:0eb7:0020', support: 'supported' };
  assert.strictEqual(auto(fan), 'fanatec');
  assert.strictEqual(probe(fan), undefined, 'a Fanatec base is never probed');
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

// ---- Fanatec (formats from hid-fanatecff, not yet tried on a real wheel) ----

const input01 = (rim) => { const b = Buffer.alloc(34); b[0] = 0x01; b[30] = rim; return b; };
t('fanatec: rim id from the input report, the tuning report, and nothing else', () => {
  assert.strictEqual(F.rimFromInput(input01(0x0a)), 0x0a);
  const st = Buffer.alloc(34); st[0] = 0x01; st[30] = 0xff; st[31] = 0x04;
  assert.strictEqual(F.rimFromInput(st), null, 'CSL Elite status packet is not a rim');
  assert.strictEqual(F.rimFromInput(input01(0)), null, 'no rim');
  const tune = Buffer.alloc(64); tune[0] = 0xff; tune[1] = 0x08; tune[2] = 0x0b; tune[24] = 0x16;
  assert.strictEqual(F.rimFromInput(tune), 0x16);
  tune[2] = 0x03;
  assert.strictEqual(F.rimFromInput(tune), null, 'a tuning-menu report says nothing about the rim');
  assert.strictEqual(F.rimFromInput(Buffer.alloc(8)), null);
  assert.strictEqual(F.rimFromInput(null), null);
});

t('fanatec: rim table layouts and light counts', () => {
  assert.deepStrictEqual(F.rimInfo(0x0a), { id: 0x0a, name: 'ClubSport Steering Wheel Formula V2', layout: 'rgb', ledCount: 9 });
  assert.strictEqual(F.rimInfo(0x02).layout, 'mono');
  assert.strictEqual(F.rimInfo(0x08).ledCount, 1);
  assert.strictEqual(F.rimInfo(0x11).ledCount, 0, 'a hub has no lights of its own');
  assert.strictEqual(F.rimInfo(0x05), null, 'unknown id');
});

t('fanatec: BGR565 colours as the rims want them', () => {
  assert.strictEqual(F.bgr565({ r: 0, g: 255, b: 0 }), 0x07e0, 'green');
  assert.strictEqual(F.bgr565({ r: 255, g: 255, b: 0 }), 0x07ff, 'yellow');
  assert.strictEqual(F.bgr565({ r: 255, g: 0, b: 0 }), 0x001f, 'red');
  assert.strictEqual(F.bgr565({ r: 0, g: 0, b: 255 }), 0xf800, 'blue');
  assert.strictEqual(F.bgr565(null), 0);
});

t('fanatec: rev report = ff 01 00 + 9 big-endian colours, rest zero', () => {
  const b = F.revReport([{ r: 0, g: 255, b: 0 }, null, { r: 255, g: 0, b: 0 }]);
  assert.strictEqual(b.length, 64);
  assert.deepStrictEqual([...b.subarray(0, 9)], [0xff, 0x01, 0x00, 0x07, 0xe0, 0x00, 0x00, 0x00, 0x1f]);
  assert.ok(b.subarray(21).every((x) => x === 0));
  assert.ok(F.isRevReport(b));
  const flags = Buffer.from(b); flags[2] = 0x01;
  assert.ok(!F.isRevReport(flags), 'the flag-LED form is not something Apex sends');
  const tuning = Buffer.from(b); tuning[1] = 0x03;
  assert.ok(!F.isRevReport(tuning), 'a tuning write is refused');
});

t('fanatec: mono mask puts the left light in bit 8; stripe colour bits', () => {
  assert.deepStrictEqual([...F.monoCommand([true])], [0xf8, 0x09, 0x08, 0x01, 0x00, 0x00, 0x00]);
  assert.deepStrictEqual([...F.monoCommand([false, false, false, false, false, false, false, false, true])], [0xf8, 0x09, 0x08, 0x00, 0x01, 0x00, 0x00]);
  assert.deepStrictEqual([...F.monoCommand(new Array(9).fill(true))].slice(3, 5), [0x01, 0xff]);
  assert.deepStrictEqual([...F.stripeCommand({ r: 255, g: 255, b: 0 })].slice(3, 5), [0x01, 0x10]);
  assert.deepStrictEqual([...F.stripeCommand(null)].slice(3, 5), [0x00, 0x00]);
  assert.ok(F.isLedCommand(F.monoCommand([true])) && F.isLedCommand(F.stripeCommand({ r: 0, g: 0, b: 255 })));
  for (const bad of [[0xf8, 0x09, 0x01, 0x06, 0, 0, 0], [0xf8, 0x81, 0x84, 0x03, 0, 0, 0], [0xf5, 0, 0, 0, 0, 0, 0], [0xf8, 0x09, 0x01, 0x16, 0x05, 0, 0], [0xf8, 0x13, 0xff, 0, 0, 0, 0]]) {
    assert.ok(!F.isLedCommand(Buffer.from(bad)), `refused: ${bad.map((x) => x.toString(16)).join(' ')} (range, strength, base LEDs)`);
  }
});

function fakeFanatec(rimSeq, { hasRev = true, hasCommand = true, failWrites = false } = {}) {
  const sent = { cmd: [], rev: [] };
  let now = 0;
  let rims = [...rimSeq];
  const io = {
    command: (b) => { sent.cmd.push(Buffer.from(b)); return !failWrites; },
    rev: (b) => { sent.rev.push(Buffer.from(b)); return !failWrites; },
    input: () => { const r = rims.length > 1 ? rims.shift() : rims[0]; return r == null ? null : input01(r); },
    hasRev, hasCommand, log() {}, sleep: async () => {}, now: () => now,
  };
  return { io, sent, advance(ms) { now += ms; }, setRim(r) { rims = [r]; } };
}
const GREEN = { r: 0, g: 255, b: 0 };
const RED = { r: 255, g: 0, b: 0 };

t('fanatec session: RGB rim lit through the rev report, only when changed (plus a 1 s repaint)', async () => {
  const f = fakeFanatec([0x0a]);
  const s = fanatecDrv.createSession(f.io);
  const r = await s.start();
  assert.ok(r.ok && r.ledCount === 9 && /Formula V2/.test(r.name), JSON.stringify(r));
  assert.strictEqual(f.sent.cmd.length + f.sent.rev.length, 0, 'start only reads');
  const colors = new Array(9).fill(GREEN); colors[8] = RED;
  const lit = [true, true, true, false, false, false, false, false, false];
  s.frame(colors, lit);
  s.frame(colors, lit);
  assert.strictEqual(f.sent.rev.length, 1, 'same picture not resent');
  assert.deepStrictEqual([...f.sent.rev[0].subarray(3, 11)], [0x07, 0xe0, 0x07, 0xe0, 0x07, 0xe0, 0x00, 0x00]);
  f.advance(1100); s.frame(colors, lit);
  assert.strictEqual(f.sent.rev.length, 2, 'repainted after a second');
  await s.stop();
  assert.ok(f.sent.rev[2].subarray(3, 21).every((x) => x === 0), 'stop turns them off');
  assert.strictEqual(f.sent.cmd.length, 0, 'an RGB rim never gets the command report');
});

t('fanatec session: one-colour rim gets the mask, stripe rim gets the top lit colour', async () => {
  const f = fakeFanatec([0x02]);
  const s = fanatecDrv.createSession(f.io);
  assert.ok((await s.start()).ok);
  s.frame(new Array(9).fill(GREEN), [true, true, false, false, false, false, false, false, false]);
  assert.deepStrictEqual([...f.sent.cmd[0]], [0xf8, 0x09, 0x08, 0x01, 0x80, 0x00, 0x00]);
  const g = fakeFanatec([0x08]);
  const st = fanatecDrv.createSession(g.io);
  const r = await st.start();
  assert.strictEqual(r.ledCount, 1);
  st.frame([RED], [true]);
  assert.deepStrictEqual([...g.sent.cmd[0]].slice(3, 5), [0x00, 0x10], 'red bit');
  st.frame([RED], [false]);
  assert.deepStrictEqual([...g.sent.cmd[1]].slice(3, 5), [0x00, 0x00], 'off');
});

t('fanatec session: no rim, unknown rim, a hub, or no channel = nothing written', async () => {
  for (const [rim, opts, why] of [[null, {}, /no rim/], [0x05, {}, /isn’t one Apex knows/], [0x11, {}, /no rev lights/], [0x0a, { hasRev: false }, /no light channel/]]) {
    const f = fakeFanatec([rim], opts);
    const s = fanatecDrv.createSession(f.io);
    const r = await s.start();
    assert.ok(!r.ok && why.test(r.detail), `${rim}: ${r.detail}`);
    s.frame(new Array(9).fill(GREEN), new Array(9).fill(true));
    await s.stop();
    assert.strictEqual(f.sent.cmd.length + f.sent.rev.length, 0, `${rim}: nothing sent`);
  }
});

t('fanatec session: a swapped rim or failing writes end the session', async () => {
  const f = fakeFanatec([0x0a]);
  const s = fanatecDrv.createSession(f.io);
  await s.start();
  f.advance(3100); f.setRim(0x16); s.tick(f.io.now());
  assert.strictEqual(s.failed, 'the rim was changed');
  const g = fakeFanatec([0x02], { failWrites: true });
  const t2 = fanatecDrv.createSession(g.io);
  await t2.start();
  t2.frame(new Array(9).fill(GREEN), [true]);
  assert.ok(/stopped taking/.test(t2.failed));
});

t('fanatec: catalogue names bases and pedals, bases get a HID port the driver takes', () => {
  const c = catalog.classify([
    { vid: '0eb7', pid: '0020', name: 'HID-compliant game controller' },
    { vid: '0eb7', pid: '0020', mi: '01', name: '' },
    { vid: '0eb7', pid: '183b', name: '' },
    { vid: '0eb7', pid: '0e03', name: 'FANATEC CSL Elite Wheel Base' },
  ]);
  const by = (k) => c.find((d) => d.key === k);
  assert.strictEqual(by('0eb7:0020').name, 'Fanatec CSL DD / DD Pro / ClubSport DD Wheel Base');
  assert.strictEqual(by('0eb7:0020').port, 'HID:0eb7:0020');
  assert.strictEqual(by('0eb7:0020').support, 'supported');
  assert.ok(fanatecDrv.autoConnect(by('0eb7:0020')));
  assert.strictEqual(by('0eb7:183b').name, 'Fanatec ClubSport Pedals V3');
  assert.ok(!fanatecDrv.autoConnect(by('0eb7:183b')), 'pedals are not a light device');
  assert.strictEqual(by('0eb7:0e03').name, 'FANATEC CSL Elite Wheel Base', 'a real name is kept');
  assert.strictEqual(c.filter((d) => d.vid === '0eb7').length, 3, 'interfaces merged');
  assert.ok(drivers.byId('fanatec') === fanatecDrv);
});

(async () => {
  for (const [name, fn] of tests) {
    try { await fn(); n++; } catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; }
  }
  console.log(`test-peripherals-drivers: ${n}/${tests.length} passed`);
})();
