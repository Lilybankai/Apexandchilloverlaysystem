'use strict';
/**
 * MOZA serial protocol: just the pieces the Peripherals tab needs to drive a
 * wheel's RPM LEDs live while Pit House is not running.
 *
 * Frame: 0x7E, len, group, device, ...id, ...payload, checksum
 *   len      = id bytes + payload bytes
 *   checksum = (13 + sum of every previous byte, start byte included) % 256
 * Replies: group | 0x80, device nibbles swapped (0x17 -> 0x71).
 *
 * Verified on an R12 + KS on 2026-12-14 (reads, telemetry-mode, live colours,
 * live mask). Written from the observed byte layout; the command numbers were
 * first published by the community project boxflat. No code is copied from it.
 *
 * SAFETY: only the commands listed in COMMANDS can be encoded. Nothing here
 * touches motor, force feedback, calibration or firmware/EEPROM settings.
 */

const START = 0x7e;
const MAGIC = 13;
const WHEEL = 0x17;
const GROUP_READ = 0x40;
const GROUP_WRITE = 0x3f;

const COMMANDS = Object.freeze({
  // read + write: 0 off, 1 telemetry (live), 2 static. Stored in the wheel, so always restore.
  telemetryMode: { id: [28, 0], bytes: 1, read: true, write: true },
  // live palette: [index, R, G, B] x5 per frame, two frames for 10 LEDs
  telemetryRpmColors: { id: [25, 0], bytes: 20, read: false, write: true },
  // live lit-mask, 10 bits, LED 1 = bit 0, little-endian
  sendRpmTelemetry: { id: [26, 0], bytes: 2, read: false, write: true },
  // read-only health check (reply proves a new-style wheel is present)
  rpmBrightness: { id: [27, 0, 255], bytes: 1, read: true, write: false },
});

function checksum(bytes) {
  let s = MAGIC;
  for (const b of bytes) s += b;
  return s % 256;
}

function frame(group, device, id, payload) {
  const body = [START, id.length + payload.length, group, device, ...id, ...payload];
  for (const b of body) if (!Number.isInteger(b) || b < 0 || b > 255) throw new Error('byte out of range');
  body.push(checksum(body));
  return Buffer.from(body);
}

function encode(name, kind, payload) {
  const c = COMMANDS[name];
  if (!c) throw new Error(`unknown command ${name}`);
  if (kind === 'read') {
    if (!c.read) throw new Error(`${name} is not readable`);
    return frame(GROUP_READ, WHEEL, c.id, new Array(c.bytes).fill(0));
  }
  if (kind === 'write') {
    if (!c.write) throw new Error(`${name} is not writable`);
    if (!Array.isArray(payload) || payload.length !== c.bytes) throw new Error(`${name} needs ${c.bytes} bytes`);
    return frame(GROUP_WRITE, WHEEL, c.id, payload);
  }
  throw new Error('kind must be read or write');
}

const readTelemetryMode = () => encode('telemetryMode', 'read');
const writeTelemetryMode = (mode) => encode('telemetryMode', 'write', [mode & 0xff]);
const readRpmBrightness = () => encode('rpmBrightness', 'read');

/** colours: array of up to 10 {r,g,b} (missing = black). Returns two frames. */
function writeColors(colors) {
  const flat = [];
  for (let i = 0; i < 10; i++) {
    const c = colors[i] || { r: 0, g: 0, b: 0 };
    flat.push(i, c.r & 0xff, c.g & 0xff, c.b & 0xff);
  }
  return [encode('telemetryRpmColors', 'write', flat.slice(0, 20)), encode('telemetryRpmColors', 'write', flat.slice(20))];
}

/** mask: 10-bit number, bit 0 = LED 1 */
function writeMask(mask) {
  const m = mask & 0x3ff;
  return encode('sendRpmTelemetry', 'write', [m & 0xff, m >> 8]);
}

/**
 * Incremental reply parser. Feed raw serial bytes; get back whole frames.
 * Firmware also sends log frames (group 0x0E) with ASCII text, e.g.
 * "[INFO]param_manage.c:340 Table 2, Param 24 Written: 2 ..."; those come
 * back with .log set.
 */
class FrameParser {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out = [];
    for (;;) {
      const s = this.buf.indexOf(START);
      if (s < 0) { this.buf = Buffer.alloc(0); break; }
      if (s > 0) this.buf = this.buf.subarray(s);
      if (this.buf.length < 2) break;
      const len = this.buf[1];
      const total = 4 + len + 1;
      if (this.buf.length < total) break;
      const f = this.buf.subarray(0, total);
      const ok = checksum(f.subarray(0, total - 1)) === f[total - 1];
      if (!ok) { this.buf = this.buf.subarray(1); continue; }
      const group = f[2], device = f[3], data = f.subarray(4, 4 + len);
      const entry = { group, device, data: Buffer.from(data) };
      if (group === 0x0e) {
        // log frames carry a small header byte before the text
        entry.log = data.toString('latin1').replace(/^[^\x20-\x7e]+/, '').trim();
      }
      out.push(entry);
      this.buf = this.buf.subarray(total);
    }
    return out;
  }
}

/** Reply to a telemetryMode read: group 0xC0, device 0x71, data = [28, 0, mode]. */
function parseTelemetryModeReply(f) {
  if (f.group !== (GROUP_READ | 0x80) || f.device !== 0x71) return null;
  if (f.data.length !== 3 || f.data[0] !== 28 || f.data[1] !== 0) return null;
  return f.data[2];
}

module.exports = {
  COMMANDS, WHEEL, GROUP_READ, GROUP_WRITE,
  checksum, frame, encode,
  readTelemetryMode, writeTelemetryMode, readRpmBrightness, writeColors, writeMask,
  FrameParser, parseTelemetryModeReply,
};
