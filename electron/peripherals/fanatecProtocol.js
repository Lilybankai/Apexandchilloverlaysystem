'use strict';
/**
 * Fanatec wheels: the facts Apex needs to light a rim's rev LEDs, as data
 * and pure encoders. No I/O here (hidPort.js writes, drivers/fanatec.js runs
 * a session), so scripts/test-peripherals-drivers.js pins every byte.
 *
 * Source of the facts: the open-source Linux driver hid-fanatecff
 * (github gotzl/hid-fanatecff, GPL-2.0, read 2026-12-14). Its code is not
 * copied: this file reimplements the documented formats.
 *
 *   USB vendor 0eb7. A rim is not its own USB device: the BASE reports which
 *   rim is on it, and the rim's LEDs are written through the base.
 *
 *   Which rim:  input report 01, 34 bytes: byte 30 = rim id (unless byte 30
 *               is ff, a CSL Elite status packet), or the 64-byte report
 *               ff 08 0a|0b ...: byte 24 = rim id. 00 / ff = no rim.
 *
 *   Three LED layouts, by rim:
 *     'rgb'     9 RGB rev LEDs (+ 6 flag LEDs Apex leaves alone):
 *               64-byte output report  ff 01 00  then 9 colours, each a
 *               big-endian 16-bit BGR565 (blue high 5 bits, green 6, red low 5)
 *     'mono'    9 one-colour rev LEDs: 7-byte command  f8 09 08 HI LO 00 00,
 *               a 9-bit mask with the FIRST (left) LED in bit 8
 *     'stripe'  one RGB stripe: the same f8 09 08 command, colour as bits:
 *               green = bit 8, red = bit 4, blue = bit 0
 *     'none'    no LEDs of its own (hubs; LEDs come from a button module)
 *
 *   The 7-byte command report is the base's command channel: the same report
 *   sets wheel range and force feedback strength. So only the f8 09 08 form
 *   is ever built here (isLedCommand() is checked before every write), and
 *   only rims in RIMS are ever driven: an unknown rim gets nothing.
 */

const VID = '0eb7';

/** Fanatec bases with a force feedback channel (the rim's lights go through these). */
const BASES = {
  '0001': 'Fanatec ClubSport Wheel Base V2',
  '0004': 'Fanatec ClubSport Wheel Base V2.5',
  '0005': 'Fanatec CSL Elite Wheel Base (PS4)',
  '0006': 'Fanatec Podium Wheel Base DD1',
  '0007': 'Fanatec Podium Wheel Base DD2',
  '0011': 'Fanatec CSR Elite / Forza Motorsport Wheel Base',
  '0020': 'Fanatec CSL DD / DD Pro / ClubSport DD Wheel Base',
  '0197': 'Fanatec Porsche 911 Turbo S / GT3 RS V2 Wheel',
  '0e03': 'Fanatec CSL Elite Wheel Base',
};
const PEDALS = {
  '183b': 'Fanatec ClubSport Pedals V3',
  '6204': 'Fanatec CSL Elite Pedals',
  '6205': 'Fanatec CSL Pedals (load cell)',
  '6206': 'Fanatec CSL Pedals LC V2',
};

/** Rim id (from the base) → name and LED layout. */
const RIMS = {
  0x01: { name: 'ClubSport Steering Wheel BMW M3 GT2', layout: 'mono' },
  0x02: { name: 'ClubSport Steering Wheel F1 IS', layout: 'mono' },
  0x03: { name: 'ClubSport Steering Wheel Porsche 918 RSR', layout: 'mono' },
  0x04: { name: 'ClubSport Universal Hub', layout: 'none' },
  0x06: { name: 'ClubSport Universal Hub for Xbox One', layout: 'none' },
  0x07: { name: 'CSL Steering Wheel P1 for Xbox One', layout: 'stripe' },
  0x08: { name: 'CSL Steering Wheel P1 V2', layout: 'stripe' },
  0x09: { name: 'CSL Elite Steering Wheel McLaren GT3', layout: 'none' },
  0x0a: { name: 'ClubSport Steering Wheel Formula V2', layout: 'rgb' },
  0x0b: { name: 'CSL Elite Steering Wheel McLaren GT3 V2', layout: 'none' },
  0x0c: { name: 'Podium Button Module Endurance', layout: 'rgb' },
  0x0d: { name: 'CSL Elite Steering Wheel WRC', layout: 'stripe' },
  0x0e: { name: 'Podium Steering Wheel Bentley GT3', layout: 'rgb' },
  0x0f: { name: 'Podium Steering Wheel BMW M4 GT3', layout: 'rgb' },
  0x10: { name: 'Podium Steering Wheel DD GT', layout: 'mono' },
  0x11: { name: 'CSL Universal Hub', layout: 'none' },
  0x12: { name: 'CSL Elite Steering Wheel WRC', layout: 'stripe' },
  0x13: { name: 'ClubSport Steering Wheel BMW V2', layout: 'mono' },
  0x14: { name: 'ClubSport Steering Wheel RS', layout: 'mono' },
  0x15: { name: 'ClubSport Universal Hub V2', layout: 'none' },
  0x16: { name: 'ClubSport Steering Wheel F1 Esports V2', layout: 'rgb' },
  0x18: { name: 'Podium Steering Wheel DD GT X', layout: 'rgb' },
};
const LED_COUNT = { rgb: 9, mono: 9, stripe: 1, none: 0 };

const INPUT_REPORT_ID = 0x01;
const INPUT_REPORT_SIZE = 34;
const REV_REPORT_ID = 0xff;
const REV_REPORT_SIZE = 64;

/** The rim id an input report carries, or null (not a report that says, or no rim). */
function rimFromInput(buf) {
  if (!buf || !buf.length) return null;
  let id = null;
  if (buf[0] === INPUT_REPORT_ID && buf.length >= INPUT_REPORT_SIZE && buf[30] !== 0xff) id = buf[30];
  else if (buf[0] === REV_REPORT_ID && buf.length >= REV_REPORT_SIZE && buf[1] === 0x08 && (buf[2] === 0x0a || buf[2] === 0x0b)) id = buf[24];
  return id && id !== 0xff ? id : null;
}

/** What Apex knows about a rim id: { id, name, layout, ledCount } or null. */
function rimInfo(id) {
  const r = RIMS[id];
  return r ? { id, name: r.name, layout: r.layout, ledCount: LED_COUNT[r.layout] } : null;
}

const ch = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
/** {r,g,b} 0..255 → BGR565 as the rim wants it. */
function bgr565(c) {
  if (!c) return 0;
  return ((ch(c.b) >> 3) << 11) | ((ch(c.g) >> 2) << 5) | (ch(c.r) >> 3);
}

/** RGB rims: the 64-byte rev report. colors: 9 x {r,g,b}|null (null = off). */
function revReport(colors) {
  const buf = Buffer.alloc(REV_REPORT_SIZE);
  buf[0] = REV_REPORT_ID; buf[1] = 0x01; buf[2] = 0x00;
  for (let i = 0; i < 9; i++) {
    const v = bgr565(colors && colors[i]);
    buf[3 + 2 * i] = v >> 8;
    buf[4 + 2 * i] = v & 0xff;
  }
  return buf;
}

/** One-colour rims: the 7-byte command for which LEDs are on (lit[0] = left). */
function monoCommand(lit) {
  let mask = 0;
  for (let i = 0; i < 9; i++) if (lit && lit[i]) mask |= 1 << (8 - i);
  return Buffer.from([0xf8, 0x09, 0x08, (mask >> 8) & 0xff, mask & 0xff, 0x00, 0x00]);
}

/** Stripe rims: the 7-byte command for the stripe's colour (null = off). */
function stripeCommand(c) {
  const on = (v) => (c && ch(v) >= 128 ? 1 : 0);
  const bits = (on(c && c.g) << 8) | (on(c && c.r) << 4) | on(c && c.b);
  return Buffer.from([0xf8, 0x09, 0x08, (bits >> 8) & 0xff, bits & 0xff, 0x00, 0x00]);
}

/** The only command-channel bytes Apex may write: the LED form. */
function isLedCommand(bytes) {
  return !!bytes && bytes.length === 7 && bytes[0] === 0xf8 && bytes[1] === 0x09 && bytes[2] === 0x08
    && bytes[5] === 0 && bytes[6] === 0 && (bytes[3] & 0xfe) === 0;
}
/** The only rev-report bytes Apex may write: ff 01 00 + 9 colours, rest zero. */
function isRevReport(buf) {
  if (!buf || buf.length !== REV_REPORT_SIZE || buf[0] !== REV_REPORT_ID || buf[1] !== 0x01 || buf[2] !== 0x00) return false;
  for (let i = 21; i < REV_REPORT_SIZE; i++) if (buf[i] !== 0) return false;
  return true;
}

module.exports = {
  VID, BASES, PEDALS, RIMS, LED_COUNT,
  INPUT_REPORT_ID, INPUT_REPORT_SIZE, REV_REPORT_ID, REV_REPORT_SIZE,
  rimFromInput, rimInfo, bgr565, revReport, monoCommand, stripeCommand, isLedCommand, isRevReport,
};
