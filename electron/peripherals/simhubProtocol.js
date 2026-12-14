'use strict';
/**
 * The serial protocol SimHub speaks to Arduino/ESP light bars and button
 * boxes running its firmware ("SimHub-compatible" devices). Written from the
 * message format documented by the community project ESP-SimHub (PROTOCOL.md,
 * which records SimHub's own traffic); no code copied.
 *
 * Host -> device packet:  01 01 <id> <len 1..32> <data...> <crc8>
 *   id counts 0, 1, 2 ... (0xFF = broadcast, used for Hello); crc8 covers
 *   id, len and data (polynomial 0xD5, init 0, no reflection).
 *   data holds commands: 03 <command char> <args...>
 * Device -> host:
 *   03 <id>               ACK for packet <id> (sent even when the device
 *                         discards it for being out of sequence)
 *   04 <id> <reason>      NACK
 *   08 <byte>             one-byte reply (version, LED count, 0x15 = done)
 *   06 <len> <bytes> 20   string reply
 *   09 <type> <len> ...   device events (buttons, encoders): ignored here
 *
 * RGB LEDs, command '6': 03 36 then blocks, each starting with a mode byte,
 * ended by a 00 byte:
 *   02 <start> <count> (<r> <g> <b>) x count    set a range
 *   03 <start> <count> <r> <g> <b>              set a range to one colour
 * (mode 01 = every LED, but needs the device's exact count; not used.)
 */

const POLY = 0xd5;
const TABLE = (() => {
  const t = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ POLY) & 0xff : (c << 1) & 0xff;
    t[i] = c;
  }
  return t;
})();

function crc8(bytes) {
  let c = 0;
  for (const b of bytes) c = TABLE[c ^ b];
  return c;
}

const MAX_DATA = 32;
const BROADCAST = 0xff;

function packet(id, data) {
  const d = Array.from(data);
  if (!d.length || d.length > MAX_DATA) throw new Error(`packet data must be 1..${MAX_DATA} bytes`);
  const body = [id & 0xff, d.length, ...d];
  return Buffer.from([0x01, 0x01, ...body, crc8(body)]);
}

const ch = (c) => c.charCodeAt(0);
const cmd = (c, ...args) => [0x03, ch(c), ...args];

/** Hello is broadcast and retransmitted until the device answers. */
const hello = () => packet(BROADCAST, cmd('1', 0x10));
const COMMANDS = {
  rgbLedCount: () => cmd('4'),
  deviceName: () => cmd('N'),
};

/**
 * Light frame -> list of '6' command payloads, each small enough for one
 * packet. Unlit LEDs are sent black. Runs of one colour use the one-colour
 * block, so a flashing bar is a 9-byte command.
 */
function ledCommands(colors, lit) {
  const n = Math.min(colors.length, 256);
  const px = [];
  for (let i = 0; i < n; i++) {
    const c = lit[i] ? colors[i] : { r: 0, g: 0, b: 0 };
    px.push([c.r & 255, c.g & 255, c.b & 255]);
  }
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  // blocks: { bytes }
  const blocks = [];
  let singles = []; // pending [index, rgb] for a range block
  const flushSingles = () => {
    while (singles.length) {
      const chunk = singles.splice(0, 8); // 3 + 3*8 = 27 bytes fits a packet
      blocks.push([0x02, chunk[0][0], chunk.length, ...chunk.flatMap(([, rgb]) => rgb)]);
    }
  };
  for (let i = 0; i < n;) {
    let j = i + 1;
    while (j < n && same(px[j], px[i]) && j - i < 255) j++;
    if (j - i >= 2) {
      flushSingles();
      blocks.push([0x03, i, j - i, ...px[i]]);
    } else {
      if (singles.length && singles[singles.length - 1][0] !== i - 1) flushSingles();
      singles.push([i, px[i]]);
    }
    i = j;
  }
  flushSingles();
  // pack blocks into commands: 03 36 <blocks> 00, at most 32 bytes
  const out = [];
  let curr = [];
  for (const b of blocks) {
    if (2 + curr.length + b.length + 1 > MAX_DATA) { out.push([0x03, ch('6'), ...curr, 0x00]); curr = []; }
    curr.push(...b);
  }
  if (curr.length || !out.length) out.push([0x03, ch('6'), ...curr, 0x00]);
  return out;
}

/** Incremental parser for device -> host bytes. */
class ReplyParser {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    let i = 0;
    const b = this.buf;
    while (i < b.length) {
      const t = b[i];
      if (t === 0x03 || t === 0x08) {
        if (i + 2 > b.length) break;
        out.push(t === 0x03 ? { type: 'ack', id: b[i + 1] } : { type: 'byte', value: b[i + 1] });
        i += 2;
      } else if (t === 0x04) {
        if (i + 3 > b.length) break;
        out.push({ type: 'nack', id: b[i + 1], reason: b[i + 2] });
        i += 3;
      } else if (t === 0x06) {
        if (i + 2 > b.length) break;
        const len = b[i + 1];
        if (i + 2 + len + 1 > b.length) break;
        if (b[i + 2 + len] !== 0x20) { i += 1; continue; } // not a string frame: resync
        out.push({ type: 'string', text: b.subarray(i + 2, i + 2 + len).toString('latin1') });
        i += 3 + len;
      } else if (t === 0x07) {
        // DebugPrint: 07 len text 20. Its length byte can look like an ACK/NACK, so skip it whole.
        if (i + 2 > b.length) break;
        const len = b[i + 1];
        if (i + 2 + len + 1 > b.length) break;
        if (b[i + 2 + len] !== 0x20) { i += 1; continue; }
        out.push({ type: 'debug', text: b.subarray(i + 2, i + 2 + len).toString('latin1') });
        i += 3 + len;
      } else if (t === 0x09) {
        if (i + 3 > b.length) break;
        const len = b[i + 2];
        if (i + 3 + len > b.length) break;
        out.push({ type: 'event', kind: b[i + 1] });
        i += 3 + len;
      } else {
        i += 1; // debug output or noise
      }
    }
    this.buf = Buffer.from(b.subarray(i));
    if (this.buf.length > 4096) this.buf = Buffer.alloc(0);
    return out;
  }
}

module.exports = { crc8, packet, hello, COMMANDS, ledCommands, ReplyParser, MAX_DATA, BROADCAST };
