'use strict';
/**
 * The 30 Hz light loop that runs inside the peripherals worker: latest
 * telemetry frame (or a preview) -> LED engine -> send(colors, lit, mask) when
 * it changes, plus a keep-alive. One loop per connected device (each has its own
 * LED count). Pure apart from the injected clock and sender,
 * so it is tested without hardware.
 */
const led = require('./ledEngine');
const { createSnapshotter } = require('./snapshot');

const KEEPALIVE_MS = 500;
const STALE_FRAME_MS = 2500; // no telemetry this long = dark (sim closed, server stopped)
const PREVIEWS = ['rev', 'shift', 'pitLimiter', 'blueFlag', 'yellowFlag', 'chequered', 'identify'];

function previewSnapshot(kind, t, startedAtMs) {
  const base = { onTrack: true, rpm: 0, maxRpm: 8000, pitLimiter: false, blueFlag: false, yellowFlag: false, finishedAt: 0 };
  switch (kind) {
    case 'rev': return { ...base, rpm: 8000 * (0.82 + 0.17 * Math.abs(Math.sin(t * Math.PI / 2))) };
    case 'shift': return { ...base, rpm: 7990 };
    case 'pitLimiter': return { ...base, rpm: 4000, pitLimiter: true };
    case 'blueFlag': return { ...base, rpm: 6000, blueFlag: true };
    case 'yellowFlag': return { ...base, rpm: 6000, yellowFlag: true };
    case 'chequered': return { ...base, rpm: 6000, finishedAt: startedAtMs };
    default: return base;
  }
}

function createLedLoop({ send, now = () => Date.now(), onReason = () => {}, ledCount = led.LED_COUNT, keepAliveMs = KEEPALIVE_MS }) {
  const count = Number.isInteger(ledCount) && ledCount > 0 ? Math.min(led.MAX_LEDS, ledCount) : led.LED_COUNT;
  let profile = led.normalizeProfile(null);
  const toSnapshot = createSnapshotter(now);
  let snap = null;
  let snapAt = 0;
  let preview = null;
  let last = { key: '', at: 0 };
  let reason = 'idle';
  const t0 = now();

  return {
    setProfile(p) { profile = led.normalizeProfile(p); last = { key: '', at: 0 }; },
    /** A parsed TelemetryFrame from the app's WS feed (or null when the feed drops). */
    setFrame(frame) { snap = toSnapshot(frame); snapAt = now(); },
    preview(kind, p, ledIndex) {
      if (!PREVIEWS.includes(kind)) return false;
      const at = now();
      const single = Number.isInteger(ledIndex) && ledIndex >= 0 && ledIndex < led.LED_COUNT; // editor index (10-light bar)
      preview = { kind, startedAt: at, until: at + (kind === 'identify' && single ? 1500 : 4000), profile: p ? led.normalizeProfile(p) : null, led: single ? ledIndex : null };
      last = { key: '', at: 0 };
      return true;
    },
    stopPreview() { preview = null; last = { key: '', at: 0 }; },
    /** Force the next tick to send even if nothing changed (after a reconnect). */
    resync() { last = { key: '', at: 0 }; },
    tick() {
      const at = now();
      const t = (at - t0) / 1000;
      let r;
      if (preview && at < preview.until) {
        const prof = preview.profile || profile;
        if (preview.kind === 'identify') {
          // walk the bar, or light the device light(s) nearest the editor's light
          const colors = led.fitBar(prof, count).colors.map(led.hexToRgb);
          let lit;
          if (preview.led == null) {
            const i = Math.floor((at - preview.startedAt) / 400) % count;
            lit = colors.map((_, k) => k === i);
          } else {
            const pos = count === 1 ? 0 : Math.round((preview.led * (count - 1)) / (led.LED_COUNT - 1));
            lit = colors.map((_, k) => k === pos);
          }
          let mask = 0;
          if (count <= 31) lit.forEach((v, k) => { if (v) mask |= 1 << k; });
          r = { colors, lit, mask, reason: 'preview' };
        } else {
          r = led.compute(prof, previewSnapshot(preview.kind, (at - preview.startedAt) / 1000, preview.startedAt), t, at, count);
          r.reason = 'preview';
        }
      } else {
        preview = null;
        const live = snap && at - snapAt < STALE_FRAME_MS ? snap : null;
        r = led.compute(profile, live, t, at, count);
      }
      if (r.reason !== reason) { reason = r.reason; onReason(reason); }
      const key = `${r.lit.map((v) => (v ? 1 : 0)).join('')}|${r.colors.map((c) => `${c.r},${c.g},${c.b}`).join(';')}`;
      if (key === last.key && at - last.at < keepAliveMs) return null;
      last = { key, at };
      send(r.colors, r.lit, r.mask);
      return r;
    },
    get reason() { return reason; },
    get ledCount() { return count; },
    get previewing() { return !!preview; },
  };
}

module.exports = { createLedLoop, previewSnapshot, PREVIEWS, KEEPALIVE_MS, STALE_FRAME_MS };
