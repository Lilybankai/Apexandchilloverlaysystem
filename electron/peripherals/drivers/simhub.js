'use strict';
/**
 * SimHub-compatible light bars: Arduino / ESP boards running SimHub's
 * firmware (most DIY rev bars and many commercial ones). SimHub itself must
 * be closed: it holds the port, like Pit House does for MOZA.
 *
 * The device tells us everything we need, so nobody has to tell us their
 * model: Hello proves it runs SimHub firmware, '4' says how many RGB LEDs it
 * has, 'N' gives its name.
 *
 * We only ever send Hello, the two questions above and RGB LED commands.
 * Packets go one at a time: each waits for the device's ACK, and for its
 * "done" byte (0x15) on firmware that sends one, before the next, because the
 * device has a 32-byte buffer.
 *
 * Firmware facts (ESP-SimHub src/ArqSerial.h, SHCommands.h):
 *  - packet ids run 0..127, 128, 0..; a Hello (id 255) is always accepted and
 *    restarts the count at 0
 *  - an out-of-sequence packet is ACKed but thrown away, so after giving up
 *    on a packet that was never ACKed we can't know where the count is: send
 *    a Hello and start again from 0 (2026-12-14: without this one lost packet
 *    broke the session until it reconnected)
 *  - "done" comes from SimHub's own firmware after each LED command; other
 *    firmware may never send it (2026-12-14 tester: connected, then
 *    "Problem" every few seconds). The first LED packets tell us which.
 */
const proto = require('../simhubProtocol');

const HELLO_EVERY_MS = 250;
const HELLO_FOR_MS = 3000;       // an Uno/Nano clone resets when the port opens; its bootloader takes ~1-2 s
const REPLY_MS = 400;
const LED_REPLY_MS = 200;
const RETRIES = 3;
const RESEND_SAME_MS = 2000;     // repeat an unchanged frame this often (cheap: usually one packet)
const FAIL_AFTER = 8;            // consecutive LED packets never ACKed = the device is gone
const NO_DONE_GAP_MS = 25;       // firmware without "done": breathing room after an ACK before the next packet

function createSession(io) {
  const parser = new proto.ReplyParser();
  let nextId = 0;
  let waiter = null;             // handshake: (reply) => bool (true = consumed)
  let inflight = null;           // { id, data, sentAt, tries, acked, ackedAt, done }
  let sendsDone = null;          // does this firmware send "done" after an LED command? null = not known yet
  let queue = [];
  let lastKey = '', lastSentAt = 0;
  let misses = 0;
  let name = '';
  let ledCount = 0;

  const takeId = () => {
    const id = nextId;
    nextId = nextId === 127 ? 128 : nextId >= 128 ? 0 : nextId + 1;
    return id;
  };

  /** Put the device's packet count back to the start (Hello, id 255, is always accepted). */
  function resync() {
    io.write(proto.hello());
    nextId = 0;
  }

  function expect(match, timeoutMs) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (waiter === w) { waiter = null; resolve(null); } }, timeoutMs);
      const w = (r) => { const v = match(r); if (v === undefined) return false; clearTimeout(timer); waiter = null; resolve(v); return true; };
      waiter = w;
    });
  }

  /** Send one handshake command and collect its reply. */
  async function ask(data, collect, timeoutMs = REPLY_MS) {
    const id = takeId();
    let acked = false;
    const got = expect((r) => {
      if (r.type === 'ack' && r.id === id) { acked = true; return undefined; }
      return acked ? collect(r) : undefined;
    }, timeoutMs);
    io.write(proto.packet(id, data));
    return got;
  }

  function sendInflight(now) {
    inflight.sentAt = now;
    inflight.tries += 1;
    inflight.acked = false;
    inflight.done = false;
    if (!io.write(proto.packet(inflight.id, inflight.data))) misses += 1; // a slow write is not the end; FAIL_AFTER of them is
  }

  function delivered() {
    inflight = null;
    misses = 0;
  }

  /** Give up on this send; try the packet again later unless a newer frame has replaced it. */
  function giveUp() {
    misses += 1;
    if (!queue.length) queue.push(inflight.data);
    inflight = null;
  }

  function pumpQueue(now) {
    if (inflight) {
      const late = now - inflight.sentAt > LED_REPLY_MS;
      if (inflight.acked && inflight.done) { if (sendsDone !== true) sendsDone = true; delivered(); }
      else if (inflight.acked && sendsDone === false && now - inflight.ackedAt >= NO_DONE_GAP_MS) delivered();
      else if (late && inflight.acked) {
        if (sendsDone === null) { sendsDone = false; delivered(); } // ACKed and run, but this firmware says nothing more
        else {
          // ACKed but never run: thrown away as out of sequence. Restart the count and resend it.
          resync();
          if (inflight.tries >= RETRIES) giveUp();
          else { inflight.id = takeId(); sendInflight(now); }
        }
      } else if (late) {
        // never ACKed: lost on the way (or the device is gone)
        if (inflight.tries >= RETRIES) { giveUp(); resync(); }
        else sendInflight(now);
      }
    }
    if (!inflight && queue.length) {
      inflight = { id: takeId(), data: queue.shift(), tries: 0, acked: false, ackedAt: 0, done: false };
      sendInflight(now);
    }
  }

  return {
    get failed() { return misses >= FAIL_AFTER ? 'the light bar stopped answering' : ''; },
    get sendsDone() { return sendsDone; },
    async start() {
      // Hello until it answers (covers the reset-on-open of Arduino clones)
      let version = null;
      const until = io.now() + HELLO_FOR_MS;
      while (version == null && io.now() < until) {
        let acked = false;
        const got = expect((r) => {
          if (r.type === 'ack' && r.id === proto.BROADCAST) { acked = true; return undefined; }
          if (acked && r.type === 'byte') return r.value;
          return undefined;
        }, HELLO_EVERY_MS);
        io.write(proto.hello());
        version = await got;
      }
      if (version == null) return { ok: false, detail: 'not a SimHub device' };

      const count = await ask(proto.COMMANDS.rgbLedCount(), (r) => (r.type === 'byte' ? r.value : undefined));
      if (count == null) return { ok: false, detail: 'no reply to the light count' };
      if (count === 0) return { ok: false, detail: 'SimHub device with no RGB lights' };

      let text = '';
      await ask(proto.COMMANDS.deviceName(), (r) => {
        if (r.type !== 'string') return undefined;
        if (r.text === '\n') return true;
        text += r.text;
        return undefined;
      });
      name = text.trim().slice(0, 60) || 'SimHub light bar';
      ledCount = count;
      return { ok: true, ledCount: count, name, detail: `SimHub firmware v${String.fromCharCode(version)}, ${count} lights` };
    },
    onData(buf) {
      for (const r of parser.push(buf)) {
        if (waiter && waiter(r)) continue;
        if (!inflight) continue;
        if (r.type === 'ack' && r.id === inflight.id) { if (!inflight.acked) inflight.ackedAt = io.now(); inflight.acked = true; }
        else if (r.type === 'byte' && r.value === 0x15) { if (inflight.acked) inflight.done = true; }
        else if (r.type === 'nack' && !inflight.acked) inflight.sentAt = 0; // garbled on the way: resend on the next tick
      }
      if (inflight && inflight.acked && (inflight.done || sendsDone === false)) pumpQueue(io.now());
    },
    frame(colors, lit) {
      const key = colors.map((c, i) => (lit[i] ? `${c.r},${c.g},${c.b}` : '0')).join(';');
      const now = io.now();
      if (key === lastKey && now - lastSentAt < RESEND_SAME_MS) return;
      lastKey = key; lastSentAt = now;
      queue = proto.ledCommands(colors, lit); // newer frame replaces anything not yet sent
      pumpQueue(now);
    },
    tick(now) { pumpQueue(now); },
    async stop() {
      const n = Math.max(1, ledCount);
      const black = new Array(n).fill(null).map(() => ({ r: 0, g: 0, b: 0 }));
      queue = proto.ledCommands(black, new Array(n).fill(false));
      const until = io.now() + 400;
      while ((queue.length || inflight) && io.now() < until) { pumpQueue(io.now()); await io.sleep(20); }
    },
    get name() { return name; },
  };
}

// USB chips and boards SimHub firmware runs on. A device named "SHd,..." was
// built with SimHub's firmware builder and is safe to connect to directly.
const BOARD_VIDS = new Set(['2341', '2a03', '1a86', '10c4', '0403', '239a', '2e8a', '303a', '1b4f', '16c0']);

module.exports = {
  id: 'simhub',
  label: 'SimHub-compatible light bar',
  serial: { baud: 19200, dtr: true, rts: true },
  autoConnect: (d) => !!d.port && /^SHd,/i.test(d.name || ''),
  mayProbe: (d) => !!d.port && BOARD_VIDS.has(d.vid),
  createSession,
  BOARD_VIDS,
};
