'use strict';
/**
 * LED engine: turns a telemetry snapshot + a light profile into what a row of
 * LEDs should show right now. Device-agnostic: a driver (Moza, later others)
 * turns the result into bytes.
 *
 * Output: { colors: [{r,g,b} x N], lit: [bool x N], mask: number, reason: string }
 *   colors[i] is LED i's colour (LED 0 = first, left on a Moza KS);
 *   lit[i] = LED i on; mask is the same as bits (only meaningful for N <= 31).
 *
 * The profile is written for a 10-light bar (what the editor shows). Devices
 * with another count get it stretched to fit (fitBar): colours by nearest
 * light, switch-on points interpolated, so one profile drives every device.
 *
 * Priority (highest first): blue flag, yellow flag, pit limiter, shift flash,
 * RPM bar. Chequered flag shows for a few seconds after we finish.
 */

const LED_COUNT = 10;

const DEFAULT_PROFILE = Object.freeze({
  version: 1,
  rpm: {
    // 4 green, 3 yellow, 2 red, 1 blue
    colors: ['#00ff00', '#00ff00', '#00ff00', '#00ff00', '#ffc800', '#ffc800', '#ffc800', '#ff0000', '#ff0000', '#0050ff'],
    // % of the car's max RPM at which each LED switches on
    thresholds: [86, 87.5, 89, 90.5, 92, 93.5, 95, 96, 97, 98],
  },
  // color '' = flash the bar's own colours; clearOnUpshift = lights off the moment the gear goes up
  shift: { enabled: true, atPct: 98.5, hz: 8, color: '', clearOnUpshift: true },
  pitLimiter: { enabled: true, color: '#ffffff', style: 'chase' },
  blueFlag: { enabled: true, color: '#0050ff', hz: 3 },
  yellowFlag: { enabled: true, color: '#ffc800', hz: 2 },
  chequered: { enabled: true, color: '#ffffff', seconds: 8 },
});

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return { r: 0, g: 0, b: 0 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

/** Fill any gaps in a saved profile from the defaults and clamp everything. */
function normalizeProfile(p) {
  const d = DEFAULT_PROFILE;
  const src = p && typeof p === 'object' ? p : {};
  const rpm = src.rpm || {};
  const colors = [], thresholds = [];
  for (let i = 0; i < LED_COUNT; i++) {
    colors.push(isHex(rpm.colors && rpm.colors[i]) ? rpm.colors[i].toLowerCase() : d.rpm.colors[i]);
    thresholds.push(num(rpm.thresholds && rpm.thresholds[i], 0, 100, d.rpm.thresholds[i]));
  }
  const sec = (k, extra) => {
    const s = src[k] || {};
    const out = { enabled: bool(s.enabled, d[k].enabled) };
    if ('color' in d[k]) out.color = s.color === '' && k === 'shift' ? '' : (isHex(s.color) ? s.color.toLowerCase() : d[k].color);
    if ('hz' in d[k]) out.hz = num(s.hz, 0.5, 15, d[k].hz);
    Object.assign(out, extra(s));
    return out;
  };
  return {
    version: 1,
    rpm: { colors, thresholds },
    shift: sec('shift', (s) => ({ atPct: num(s.atPct, 50, 100, d.shift.atPct), clearOnUpshift: bool(s.clearOnUpshift, d.shift.clearOnUpshift) })),
    pitLimiter: sec('pitLimiter', (s) => ({ style: ['chase', 'solid', 'flash'].includes(s.style) ? s.style : d.pitLimiter.style })),
    blueFlag: sec('blueFlag', () => ({})),
    yellowFlag: sec('yellowFlag', () => ({})),
    chequered: sec('chequered', (s) => ({ seconds: num(s.seconds, 1, 60, d.chequered.seconds) })),
  };
}

const MAX_LEDS = 256;
// After an upshift the sim's revs take a moment to fall, so a bar that just
// follows them fades out light by light ("a slight hang", tester 2026-12-14).
// The gear number changes first: go dark then, until the revs stop falling
// (snapshot.js ends it) or this long at most.
const UPSHIFT_DARK_MS = 500;
const on = (hz, t) => Math.floor(t * hz * 2) % 2 === 0;
const clampCount = (n) => (Number.isInteger(n) && n > 0 ? Math.min(MAX_LEDS, n) : LED_COUNT);

/** The profile's 10-light bar stretched (or squeezed) to n lights. */
function fitBar(profile, n) {
  const count = clampCount(n);
  const src = profile.rpm;
  if (count === LED_COUNT) return { colors: src.colors.slice(), thresholds: src.thresholds.slice() };
  const colors = [], thresholds = [];
  for (let i = 0; i < count; i++) {
    const pos = count === 1 ? LED_COUNT - 1 : (i * (LED_COUNT - 1)) / (count - 1);
    const lo = Math.floor(pos), hi = Math.min(LED_COUNT - 1, lo + 1), f = pos - lo;
    colors.push(src.colors[Math.round(pos)]);
    thresholds.push(Math.round((src.thresholds[lo] + (src.thresholds[hi] - src.thresholds[lo]) * f) * 10) / 10);
  }
  return { colors, thresholds };
}

function result(colors, lit, reason) {
  let mask = 0;
  if (lit.length <= 31) lit.forEach((v, i) => { if (v) mask |= 1 << i; });
  return { colors, lit, mask, reason };
}

/**
 * snap: { onTrack, rpm, maxRpm, pitLimiter, blueFlag, yellowFlag, finishedAt, upshiftAt }
 *   (finishedAt = ms timestamp when we took the chequer, or 0)
 * t: seconds (monotonic) for animations; nowMs for the chequer timer.
 */
function compute(profile, snap, t, nowMs, n = LED_COUNT) {
  const p = profile;
  const count = clampCount(n);
  const bar = fitBar(p, count);
  const barColors = bar.colors.map(hexToRgb);
  const solid = (hex) => { const c = hexToRgb(hex); return new Array(count).fill(null).map(() => ({ ...c })); };
  const all = (v) => new Array(count).fill(!!v);
  if (!snap || !snap.onTrack) return result(barColors, all(false), 'idle');

  if (p.chequered.enabled && snap.finishedAt && nowMs - snap.finishedAt < p.chequered.seconds * 1000) {
    // alternate lights like a chequered flag
    const phase = Math.floor(t * 4) % 2;
    return result(solid(p.chequered.color), all(false).map((_, i) => i % 2 === phase), 'chequered');
  }
  if (p.blueFlag.enabled && snap.blueFlag) return result(solid(p.blueFlag.color), all(on(p.blueFlag.hz, t)), 'blue');
  if (p.yellowFlag.enabled && snap.yellowFlag) return result(solid(p.yellowFlag.color), all(on(p.yellowFlag.hz, t)), 'yellow');
  if (p.pitLimiter.enabled && snap.pitLimiter) {
    const colors = solid(p.pitLimiter.color);
    if (p.pitLimiter.style === 'solid') return result(colors, all(true), 'pitLimiter');
    if (p.pitLimiter.style === 'flash') return result(colors, all(on(2, t)), 'pitLimiter');
    // chase: two lights bouncing from the outside in
    const step = Math.floor(t * 10) % count;
    const a = step < count / 2 ? step : count - 1 - step;
    return result(colors, all(false).map((_, i) => i === a || i === count - 1 - a), 'pitLimiter');
  }

  const maxRpm = snap.maxRpm > 0 ? snap.maxRpm : 0;
  if (!maxRpm) return result(barColors, all(false), 'noMaxRpm');
  const pct = (snap.rpm / maxRpm) * 100;

  if (p.shift.clearOnUpshift && snap.upshiftAt && nowMs - snap.upshiftAt < UPSHIFT_DARK_MS) {
    return result(barColors, all(false), 'upshift');
  }

  if (p.shift.enabled && pct >= p.shift.atPct) {
    return result(p.shift.color ? solid(p.shift.color) : barColors, all(on(p.shift.hz, t)), 'shift');
  }
  return result(barColors, bar.thresholds.map((th) => pct >= th), 'rpm');
}

module.exports = { LED_COUNT, MAX_LEDS, UPSHIFT_DARK_MS, DEFAULT_PROFILE, normalizeProfile, compute, fitBar, hexToRgb };
