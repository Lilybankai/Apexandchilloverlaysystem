/* =========================================================================
 * shakerEngine.js — what the bass shakers should be doing, as data
 * -------------------------------------------------------------------------
 * Turns the app's telemetry frame (the same WS feed the light worker reads,
 * ~30 Hz, same shape for LMU / iRacing / RaceRoom) into effect levels:
 *
 *   continuous  engine, kerbL, kerbR, abs, lockup, spin   0..1 each
 *   events      shift, impact                             { id, amp }
 *
 * The synth (electron/shakers/shakers-window.js) turns those into sound on
 * the sound card the driver picked. Nothing here makes a sound, touches the
 * DOM or reads a clock of its own, so scripts/test-shaker-engine.js can pin
 * every rule. One file, three readers: the hidden shaker window
 * (window.APEX_SHAKERS), the main-process service (settings) and the tests.
 *
 * Where each effect comes from (all of it already on the frame):
 *   engine  player.rpm / player.maxRpm: a hum that rises with the revs
 *   shift   player.gear changing between two forward gears
 *   kerbs   player.chassis corner deflectionMm: the SECOND difference per
 *           frame (smooth load changes from braking and cornering cancel,
 *           a kerb's chatter does not), per side of the car
 *   abs     player.pedals.abs (the app's own ABS-intervention envelope)
 *   lockup  front gripFract falling while braking
 *   spin    rear gripFract falling under power
 *   impact  a G spike between two frames (lat + lon + vert)
 * Silent off track, in menus, in replays and (by default) in the pit lane.
 * ========================================================================= */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_SHAKERS = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /** What the driver sees and sets. Order = order on the page. */
  const EFFECTS = [
    { id: 'shift', name: 'Gear shift', from: 'Gear change', feel: 'one thump', strength: 70, on: true },
    { id: 'kerbs', name: 'Kerbs and rumble strips', from: 'Bumps under each side', feel: 'a buzz on that side', strength: 55, on: true },
    { id: 'engine', name: 'Engine', from: 'RPM', feel: 'a hum that rises with the revs', strength: 25, on: true },
    { id: 'abs', name: 'ABS working', from: 'ABS active', feel: 'a fast pulse', strength: 60, on: true },
    { id: 'lockup', name: 'Wheel lock-up', from: 'Front tyres sliding under braking', feel: 'a rough judder', strength: 65, on: true },
    { id: 'spin', name: 'Wheelspin', from: 'Rear tyres sliding under power', feel: 'a flutter', strength: 50, on: true },
    { id: 'impact', name: 'Impacts', from: 'Sudden G spikes', feel: 'a knock, sized to the hit', strength: 80, on: true },
  ];
  const IDS = EFFECTS.map((e) => e.id);
  const LAYOUTS = ['both', 'split'];
  const MAX_ID = 200;
  const MAX_LABEL = 120;

  const clamp01 = (v) => (v > 1 ? 1 : v > 0 ? v : 0);
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const pct = (v, d) => Math.round(Math.max(0, Math.min(100, num(v, d))));

  /**
   * Settings for one haptic rig (shakers here, pedals in pedalEngine.js),
   * always whole. Off until the driver turns them on, and no output until
   * they pick one: a 40 Hz sine at full scale through desk speakers or a
   * headset is not something to do by default.
   */
  function makeSettings(effectList, layouts, defaultLayout) {
    const ids = effectList.map((e) => e.id);
    function normalize(s) {
      const src = s && typeof s === 'object' ? s : {};
      const fx = src.effects && typeof src.effects === 'object' ? src.effects : {};
      const effects = {};
      for (const e of effectList) {
        const v = fx[e.id] && typeof fx[e.id] === 'object' ? fx[e.id] : {};
        effects[e.id] = { on: typeof v.on === 'boolean' ? v.on : e.on, strength: pct(v.strength, e.strength) };
      }
      const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
      return {
        enabled: src.enabled === true,
        deviceId: str(src.deviceId, MAX_ID),
        deviceLabel: str(src.deviceLabel, MAX_LABEL),
        master: pct(src.master, 50),
        layout: layouts.includes(src.layout) ? src.layout : defaultLayout,
        offInPits: typeof src.offInPits === 'boolean' ? src.offInPits : true,
        effects,
      };
    }
    /** Merge a partial change from the panel into whole settings. */
    function applyPatch(cur, patch) {
      const base = normalize(cur);
      if (!patch || typeof patch !== 'object') return base;
      const next = { ...base, ...patch, effects: { ...base.effects } };
      if (patch.effects && typeof patch.effects === 'object') {
        for (const id of ids) if (patch.effects[id]) next.effects[id] = { ...base.effects[id], ...patch.effects[id] };
      }
      return normalize(next);
    }
    return { normalizeSettings: normalize, applyPatch };
  }
  const { normalizeSettings, applyPatch } = makeSettings(EFFECTS, LAYOUTS, 'both');

  /**
   * Pick the output to play on from what the sound system lists now. The id
   * Chromium gives an output can change between runs (and between windows), so
   * a saved label that still matches wins over a stale id. Never falls back
   * to the default device: no pick, no sound.
   */
  function resolveOutput(outputs, deviceId, deviceLabel) {
    const list = Array.isArray(outputs) ? outputs : [];
    const usable = list.filter((o) => o && o.deviceId && o.deviceId !== 'default' && o.deviceId !== 'communications');
    if (deviceId) { const hit = usable.find((o) => o.deviceId === deviceId); if (hit) return hit; }
    if (deviceLabel) { const hit = usable.find((o) => o.label === deviceLabel); if (hit) return hit; }
    return null;
  }

  const PIT_PHASES = new Set(['entering', 'stopped', 'exiting']);
  const SILENT = Object.freeze({ engine: 0, engineHz: 0, kerbL: 0, kerbR: 0, abs: 0, lockup: 0, spin: 0 });

  // Thresholds. Kerb chatter: second difference of suspension travel per
  // frame, mm. Impact: change in total G between two frames.
  const KERB_FROM = 1.2, KERB_FULL = 5;
  const IMPACT_FROM = 1.8, IMPACT_FULL = 5, IMPACT_GAP_MS = 250;
  const GRIP_FROM = 0.8, GRIP_SPAN = 0.4;
  const STALE_MS = 150; // two frames further apart than this: don't difference them

  /**
   * One engine per output. update(frame, nowMs) → { live, why, levels, events }
   * where levels are the raw 0..1 amounts (before the driver's strengths) and
   * events fire once.
   */
  function createEngine() {
    let prev = null; // { at, gear, defl: {L:[a,b], R:[a,b]} history, g }
    let hist = { L: [], R: [] };
    let lastImpactAt = -1e9;
    let held = { kerbL: 0, kerbR: 0 };

    function reset() { prev = null; hist = { L: [], R: [] }; held = { kerbL: 0, kerbR: 0 }; }

    function update(frame, nowMs, opts) {
      const offInPits = !opts || opts.offInPits !== false;
      if (!frame || typeof frame !== 'object' || frame.connected === false || !frame.player) {
        reset();
        return { live: false, why: 'no telemetry', levels: { ...SILENT }, events: [] };
      }
      const session = frame.session || {};
      const p = frame.player;
      if (session.onTrack === false || session.replay === true) {
        reset();
        return { live: false, why: session.replay === true ? 'replay' : 'not at the wheel', levels: { ...SILENT }, events: [] };
      }
      const pit = p.pit || {};
      if (offInPits && (PIT_PHASES.has(pit.phase) || pit.limiterOn === true)) {
        reset();
        return { live: false, why: 'in the pits', levels: { ...SILENT }, events: [] };
      }

      const fresh = prev && nowMs - prev.at >= 0 && nowMs - prev.at <= STALE_MS;
      const events = [];
      const speed = num(p.speedKph, 0);
      const pedals = p.pedals || {};

      // engine
      const rpm = num(p.rpm, 0), maxRpm = num(p.maxRpm, 0);
      const frac = rpm > 0 && maxRpm > 0 ? clamp01(rpm / maxRpm) : 0;
      const engine = rpm > 0 ? 0.35 + 0.65 * frac : 0;
      const engineHz = 22 + 38 * frac;

      // shift: forward gear to forward gear
      const gear = num(p.gear, 0);
      if (fresh && prev.gear >= 1 && gear >= 1 && gear !== prev.gear) {
        events.push({ id: 'shift', amp: gear > prev.gear ? 1 : 0.8 });
      }

      // kerbs: per side, second difference of travel
      const ch = p.chassis;
      const side = (a, b) => {
        const d = [a, b].map((c) => (c && Number.isFinite(c.deflectionMm) ? c.deflectionMm : null));
        return d.every((v) => v === null) ? null : d.map((v) => (v === null ? 0 : v));
      };
      let kerbL = 0, kerbR = 0;
      if (ch && typeof ch === 'object') {
        const now = { L: side(ch.frontLeft, ch.rearLeft), R: side(ch.frontRight, ch.rearRight) };
        if (!fresh) hist = { L: [], R: [] };
        for (const k of ['L', 'R']) {
          if (!now[k]) { hist[k] = []; continue; }
          hist[k].push(now[k]);
          if (hist[k].length > 3) hist[k].shift();
        }
        const rough = (h) => {
          if (h.length < 3) return 0;
          let worst = 0;
          for (let i = 0; i < h[2].length; i++) worst = Math.max(worst, Math.abs(h[2][i] - 2 * h[1][i] + h[0][i]));
          return worst;
        };
        const lvl = (r) => clamp01((r - KERB_FROM) / (KERB_FULL - KERB_FROM));
        // fast attack, ~100 ms release so a kerb reads as one buzz, not flicker
        kerbL = held.kerbL = Math.max(lvl(rough(hist.L)), held.kerbL * 0.6);
        kerbR = held.kerbR = Math.max(lvl(rough(hist.R)), held.kerbR * 0.6);
        if (kerbL < 0.02) kerbL = held.kerbL = 0;
        if (kerbR < 0.02) kerbR = held.kerbR = 0;
      }

      // abs
      const absRaw = num(pedals.abs, 0);
      const abs = absRaw > 0.05 ? 0.5 + 0.5 * clamp01(absRaw) : 0;

      // lock-up and wheelspin from grip
      const grip = (a, b) => {
        const g = [a, b].filter((c) => c && Number.isFinite(c.gripFract)).map((c) => c.gripFract);
        return g.length ? Math.min(...g) : 1;
      };
      const slide = (g) => clamp01((GRIP_FROM - g) / GRIP_SPAN);
      const lockup = ch && num(pedals.brake, 0) > 0.15 && speed > 20 ? slide(grip(ch.frontLeft, ch.frontRight)) : 0;
      const spin = ch && num(pedals.throttle, 0) > 0.3 && speed > 8 ? slide(grip(ch.rearLeft, ch.rearRight)) : 0;

      // impacts
      const m = p.motion;
      const g = m && typeof m === 'object' ? { lat: num(m.latG, 0), lon: num(m.lonG, 0), vert: num(m.vertG, 0) } : null;
      if (fresh && g && prev.g) {
        const jerk = Math.hypot(g.lat - prev.g.lat, g.lon - prev.g.lon, g.vert - prev.g.vert);
        if (jerk >= IMPACT_FROM && nowMs - lastImpactAt >= IMPACT_GAP_MS) {
          lastImpactAt = nowMs;
          events.push({ id: 'impact', amp: 0.35 + 0.65 * clamp01((jerk - IMPACT_FROM) / (IMPACT_FULL - IMPACT_FROM)) });
        }
      }

      prev = { at: nowMs, gear, g };
      return { live: true, why: '', levels: { engine, engineHz, kerbL, kerbR, abs, lockup, spin }, events };
    }

    return { update, reset };
  }

  /**
   * Levels after the driver's settings: each effect × its strength × the
   * overall strength, 0 when it's switched off. engineHz passes through.
   */
  function mix(levels, settings) {
    const s = normalizeSettings(settings);
    const k = (id) => (s.effects[id].on ? (s.effects[id].strength / 100) * (s.master / 100) : 0);
    return {
      engine: (levels.engine || 0) * k('engine'),
      engineHz: levels.engineHz || 0,
      kerbL: (levels.kerbL || 0) * k('kerbs'),
      kerbR: (levels.kerbR || 0) * k('kerbs'),
      abs: (levels.abs || 0) * k('abs'),
      lockup: (levels.lockup || 0) * k('lockup'),
      spin: (levels.spin || 0) * k('spin'),
    };
  }
  function eventGain(ev, settings) {
    const s = normalizeSettings(settings);
    const e = s.effects[ev.id];
    return e && e.on ? clamp01(ev.amp) * (e.strength / 100) * (s.master / 100) : 0;
  }

  /** Per-effect meter values for the page, 0..1 (kerbs = the louder side). */
  function meters(levels, firedIds) {
    const l = levels || SILENT;
    const fired = new Set(firedIds || []);
    return {
      shift: fired.has('shift') ? 1 : 0,
      kerbs: Math.max(l.kerbL || 0, l.kerbR || 0),
      engine: l.engine || 0,
      abs: l.abs || 0,
      lockup: l.lockup || 0,
      spin: l.spin || 0,
      impact: fired.has('impact') ? 1 : 0,
    };
  }

  /**
   * How each effect sounds. Sub-bass sines: a shaker turns frequency into
   * feel, so these are chosen by what they feel like, not how they sound.
   *   hz      carrier      am     pulse rate (0 = steady)    ms   event length
   */
  const VOICES = {
    engine: { hz: 0, am: 0 },
    kerbs: { hz: 38, am: 0 },
    abs: { hz: 50, am: 14 },
    lockup: { hz: 28, am: 9 },
    spin: { hz: 24, am: 17 },
    shift: { hz: 40, ms: 90 },
    impact: { hz: 30, ms: 180 },
  };

  /**
   * What the synth window builds (shakers-window.js is shared with the
   * pedals): one looping voice per continuous level, and which channel each
   * level and event plays on for a layout. follow = a level key whose value
   * sets the voice's pitch.
   */
  const CONTINUOUS = [
    { key: 'engine', voice: 'engine', follow: 'engineHz' },
    { key: 'kerbL', voice: 'kerbs' },
    { key: 'kerbR', voice: 'kerbs' },
    { key: 'abs', voice: 'abs' },
    { key: 'lockup', voice: 'lockup' },
    { key: 'spin', voice: 'spin' },
  ];
  const BOTH = ['L', 'R'];
  /** Kerbs go to their own side when split (a shaker under each side of the seat). */
  function routes(layout) {
    const split = layout === 'split';
    return {
      engine: BOTH, abs: BOTH, lockup: BOTH, spin: BOTH, shift: BOTH, impact: BOTH,
      kerbL: split ? ['L'] : BOTH, kerbR: split ? ['R'] : BOTH,
    };
  }
  /** Feel it: the levels to hold for a moment, or null for a one-off event. */
  function feelLevels(id, k) {
    if (id === 'shift' || id === 'impact') return null;
    if (id === 'kerbs') return { kerbL: k, kerbR: k };
    if (id === 'engine') return { engine: k, engineHz: 40 };
    return { [id]: k };
  }
  const TEXT = { pick: 'Pick the sound output your shaker amp is on.' };

  return {
    EFFECTS, IDS, LAYOUTS, VOICES, CONTINUOUS, TEXT,
    normalizeSettings, applyPatch, makeSettings, resolveOutput, createEngine, mix, eventGain, meters, routes, feelLevels,
  };
});
