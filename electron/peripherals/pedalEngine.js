/* =========================================================================
 * pedalEngine.js — what the pedal haptics should be doing, as data
 * -------------------------------------------------------------------------
 * Pedal haptics: a small shaker (tactile transducer) or vibration motor on
 * the brake and throttle pedals, driven from a sound output. Same telemetry
 * frame and the same kind of rules as the seat shakers (shakerEngine.js),
 * but each effect belongs to a pedal:
 *
 *   brake     abs      player.pedals.abs (the app's ABS-intervention envelope)
 *             lockup   front gripFract falling under braking, when ABS isn't
 *                      already working (ABS is what stops a lock-up)
 *   throttle  tc       player.pedals.tc (the app's TC-intervention envelope)
 *             spin     rear gripFract falling under power
 *             limiter  revs at the limiter with the throttle down
 *             shift    a forward-to-forward gear change (one tap)
 *
 * Layout 'split' (the default): brake on the LEFT channel, throttle on the
 * RIGHT, so one stereo amp drives a shaker on each pedal. 'both': everything
 * on both channels (one shaker under the pedal plate).
 *
 * Motorised active pedals (Simucube ActivePedal, MOZA mBooster, Simagic
 * P-HPR, Fanatec ClubSport V3 rumble motors) are NOT driven from here: their
 * makers' own apps drive them, and Apex sends nothing to a force device whose
 * commands it hasn't confirmed. peripherals-logic.js pedalHardware() only
 * names them on the page.
 *
 * Same interface as shakerEngine.js, so shakerService.js and the synth window
 * run either. No sound, DOM or clock here: scripts/test-shakers.js pins it.
 * ========================================================================= */
(function (root, factory) {
  'use strict';
  const base = root && root.APEX_SHAKERS ? root.APEX_SHAKERS : (typeof require === 'function' ? require('./shakerEngine') : null);
  const api = factory(base);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_PEDALS = api;
})(typeof window !== 'undefined' ? window : null, function (S) {
  'use strict';

  /** What the driver sees and sets. Order = order on the page. */
  const EFFECTS = [
    { id: 'abs', pedal: 'brake', name: 'ABS working', from: 'ABS active', feel: 'the brake pedal pulses', strength: 60, on: true },
    { id: 'lockup', pedal: 'brake', name: 'Front lock-up', from: 'Front tyres sliding under braking', feel: 'the brake pedal judders', strength: 70, on: true },
    { id: 'tc', pedal: 'throttle', name: 'Traction control', from: 'TC cutting power', feel: 'the throttle buzzes', strength: 50, on: true },
    { id: 'spin', pedal: 'throttle', name: 'Wheelspin', from: 'Rear tyres sliding under power', feel: 'the throttle flutters', strength: 45, on: true },
    { id: 'limiter', pedal: 'throttle', name: 'Rev limiter', from: 'Engine at the limiter', feel: 'the throttle taps', strength: 35, on: true },
    { id: 'shift', pedal: 'throttle', name: 'Gear shift', from: 'Gear change', feel: 'one tap on the throttle', strength: 40, on: true },
  ];
  const IDS = EFFECTS.map((e) => e.id);
  const LAYOUTS = ['split', 'both'];
  const { normalizeSettings, applyPatch } = S.makeSettings(EFFECTS, LAYOUTS, 'split');

  const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

  const SILENT = Object.freeze({ abs: 0, lockup: 0, tc: 0, spin: 0, limiter: 0 });
  const LIMIT_FRAC = 0.985;   // rpm / maxRpm at or above this = on the limiter
  const LIMIT_THROTTLE = 0.5;
  const TC_FROM = 0.05;

  /**
   * update(frame, nowMs, { offInPits }) → { live, why, levels, events }.
   * Built on the seat engine's rules (silence, ABS, grip, shifts), plus TC
   * and the limiter; impacts are the seat's, not the pedals'.
   */
  function createEngine() {
    const seat = S.createEngine();
    function update(frame, nowMs, opts) {
      const r = seat.update(frame, nowMs, opts);
      if (!r.live) return { live: false, why: r.why, levels: { ...SILENT }, events: [] };
      const p = frame.player;
      const pedals = p.pedals || {};
      const abs = r.levels.abs;
      const tcRaw = num(pedals.tc, 0);
      const tc = tcRaw > TC_FROM ? 0.45 + 0.55 * clamp01(tcRaw) : 0;
      const rpm = num(p.rpm, 0), maxRpm = num(p.maxRpm, 0);
      const limiter = maxRpm > 0 && rpm >= maxRpm * LIMIT_FRAC && num(pedals.throttle, 0) > LIMIT_THROTTLE ? 1 : 0;
      return {
        live: true,
        why: '',
        levels: { abs, lockup: abs > 0 ? 0 : r.levels.lockup, tc, spin: r.levels.spin, limiter },
        events: r.events.filter((e) => e.id === 'shift'),
      };
    }
    return { update, reset: seat.reset };
  }

  /** Levels after the driver's settings: each × its strength × overall, 0 when off. */
  function mix(levels, settings) {
    const s = normalizeSettings(settings);
    const l = levels || SILENT;
    const out = {};
    for (const id of ['abs', 'lockup', 'tc', 'spin', 'limiter']) {
      const e = s.effects[id];
      out[id] = e.on ? (l[id] || 0) * (e.strength / 100) * (s.master / 100) : 0;
    }
    return out;
  }
  function eventGain(ev, settings) {
    const s = normalizeSettings(settings);
    const e = s.effects[ev.id];
    return e && e.on ? clamp01(ev.amp) * (e.strength / 100) * (s.master / 100) : 0;
  }

  /** Per-effect meter values for the page, 0..1. */
  function meters(levels, firedIds) {
    const l = levels || SILENT;
    const fired = new Set(firedIds || []);
    return {
      abs: l.abs || 0, lockup: l.lockup || 0, tc: l.tc || 0, spin: l.spin || 0, limiter: l.limiter || 0,
      shift: fired.has('shift') ? 1 : 0,
    };
  }

  /**
   * How each effect feels. Pedal shakers are small and stiffly mounted, so
   * these sit higher than the seat's (50–70 Hz carries through a pedal arm;
   * 25 Hz mostly shakes the rig). hz carrier, am pulse rate, ms event length.
   */
  const VOICES = {
    abs: { hz: 55, am: 12 },
    lockup: { hz: 42, am: 7 },
    tc: { hz: 65, am: 22 },
    spin: { hz: 58, am: 16 },
    limiter: { hz: 70, am: 9 },
    shift: { hz: 60, ms: 70 },
  };
  const CONTINUOUS = ['abs', 'lockup', 'tc', 'spin', 'limiter'].map((k) => ({ key: k, voice: k }));
  const PEDAL = Object.fromEntries(EFFECTS.map((e) => [e.id, e.pedal]));
  /** split: brake left, throttle right. both: everything on both channels. */
  function routes(layout) {
    const out = {};
    for (const id of IDS) out[id] = layout === 'both' ? ['L', 'R'] : PEDAL[id] === 'brake' ? ['L'] : ['R'];
    return out;
  }
  function feelLevels(id, k) {
    if (id === 'shift') return null;
    return { [id]: k };
  }
  const TEXT = { pick: 'Pick the sound output your pedal shakers are on.' };

  return {
    EFFECTS, IDS, LAYOUTS, VOICES, CONTINUOUS, TEXT,
    normalizeSettings, applyPatch, resolveOutput: S.resolveOutput, createEngine, mix, eventGain, meters, routes, feelLevels,
  };
});
