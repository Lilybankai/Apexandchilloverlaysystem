'use strict';
/**
 * LED engine: turns a telemetry snapshot + a light profile into what a row of
 * LEDs should show right now. Device-agnostic: a driver (Moza, later others)
 * turns the result into bytes.
 *
 * Output: { colors: [{r,g,b} x N], mask: number, reason: string }
 *   colors[i] is LED i's colour (LED 0 = first, left on a Moza KS);
 *   mask bit i = LED i lit.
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
  shift: { enabled: true, atPct: 98.5, hz: 8, color: '' }, // '' = flash the bar's own colours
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
    shift: sec('shift', (s) => ({ atPct: num(s.atPct, 50, 100, d.shift.atPct) })),
    pitLimiter: sec('pitLimiter', (s) => ({ style: ['chase', 'solid', 'flash'].includes(s.style) ? s.style : d.pitLimiter.style })),
    blueFlag: sec('blueFlag', () => ({})),
    yellowFlag: sec('yellowFlag', () => ({})),
    chequered: sec('chequered', (s) => ({ seconds: num(s.seconds, 1, 60, d.chequered.seconds) })),
  };
}

const ALL = (1 << LED_COUNT) - 1;
const solid = (hex) => new Array(LED_COUNT).fill(null).map(() => hexToRgb(hex));
const on = (hz, t) => Math.floor(t * hz * 2) % 2 === 0;

/**
 * snap: { onTrack, rpm, maxRpm, pitLimiter, blueFlag, yellowFlag, finishedAt }
 *   (finishedAt = ms timestamp when we took the chequer, or 0)
 * t: seconds (monotonic) for animations; nowMs for the chequer timer.
 */
function compute(profile, snap, t, nowMs) {
  const p = profile;
  const barColors = p.rpm.colors.map(hexToRgb);
  if (!snap || !snap.onTrack) return { colors: barColors, mask: 0, reason: 'idle' };

  if (p.chequered.enabled && snap.finishedAt && nowMs - snap.finishedAt < p.chequered.seconds * 1000) {
    // alternate halves like a chequered flag
    const phase = Math.floor(t * 4) % 2;
    let mask = 0;
    for (let i = 0; i < LED_COUNT; i++) if ((i % 2) === phase) mask |= 1 << i;
    return { colors: solid(p.chequered.color), mask, reason: 'chequered' };
  }
  if (p.blueFlag.enabled && snap.blueFlag) {
    return { colors: solid(p.blueFlag.color), mask: on(p.blueFlag.hz, t) ? ALL : 0, reason: 'blue' };
  }
  if (p.yellowFlag.enabled && snap.yellowFlag) {
    return { colors: solid(p.yellowFlag.color), mask: on(p.yellowFlag.hz, t) ? ALL : 0, reason: 'yellow' };
  }
  if (p.pitLimiter.enabled && snap.pitLimiter) {
    const colors = solid(p.pitLimiter.color);
    if (p.pitLimiter.style === 'solid') return { colors, mask: ALL, reason: 'pitLimiter' };
    if (p.pitLimiter.style === 'flash') return { colors, mask: on(2, t) ? ALL : 0, reason: 'pitLimiter' };
    // chase: two LEDs bouncing from the outside in
    const step = Math.floor(t * 10) % LED_COUNT;
    const a = step < LED_COUNT / 2 ? step : LED_COUNT - 1 - step;
    const mask = (1 << a) | (1 << (LED_COUNT - 1 - a));
    return { colors, mask, reason: 'pitLimiter' };
  }

  const maxRpm = snap.maxRpm > 0 ? snap.maxRpm : 0;
  if (!maxRpm) return { colors: barColors, mask: 0, reason: 'noMaxRpm' };
  const pct = (snap.rpm / maxRpm) * 100;

  if (p.shift.enabled && pct >= p.shift.atPct) {
    const colors = p.shift.color ? solid(p.shift.color) : barColors;
    return { colors, mask: on(p.shift.hz, t) ? ALL : 0, reason: 'shift' };
  }
  let mask = 0;
  for (let i = 0; i < LED_COUNT; i++) if (pct >= p.rpm.thresholds[i]) mask |= 1 << i;
  return { colors: barColors, mask, reason: 'rpm' };
}

module.exports = { LED_COUNT, DEFAULT_PROFILE, normalizeProfile, compute, hexToRgb };
