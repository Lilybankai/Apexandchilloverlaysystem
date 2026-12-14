/* =========================================================================
 * shakers-window.js — the bass-shaker synth (hidden window)
 * -------------------------------------------------------------------------
 * Reads the app's telemetry WS itself (main never parses frames), runs
 * shakerEngine.js on every frame and plays the result as sub-bass on the
 * sound card the driver picked (AudioContext.setSinkId). Never the default
 * device: no output picked, no sound.
 *
 * Graph:  voice osc ─ am ─ level ┬─ left bus ─┐
 *                                └─ right bus ─┴─ merger ─ limiter ─ out
 * Kerbs go to their own side when the layout is 'split' (a shaker under
 * each side of the seat); everything else goes to both.
 *
 * Commands from main (shakerService.js), via preload.js:
 *   { type: 'config', settings, wsUrl, play }   play = shakers switched on
 *   { type: 'listOutputs' }
 *   { type: 'feel', id }                        try one effect now
 * Reports back:
 *   { type: 'outputs', list: [{ deviceId, label }] }
 *   { type: 'status', state: 'idle'|'playing'|'no-output'|'error', detail, output }
 *   { type: 'levels', live, why, meters }       ~10 Hz while playing
 * ========================================================================= */
(function () {
  'use strict';
  const S = window.APEX_SHAKERS;
  const host = window.apexShakerHost;
  if (!S || !host) return;

  const VOICE_GAIN = 0.6;   // continuous voices: several at once still fit under the limiter
  const EVENT_GAIN = 0.9;
  const FEEL_MS = 1200;

  let settings = S.normalizeSettings(null);
  let wsUrl = null;
  let play = false;
  let outputs = [];
  let output = null;       // { deviceId, label } in use
  let ctx = null;
  let graph = null;
  let ws = null, wsRetry = null;
  const engine = S.createEngine();
  let lastFrameAt = 0;
  let lastLevels = null;
  let firedRecently = [];
  let meterTimer = null;
  let watchdog = null;
  let feelUntil = 0, feelId = '';
  let status = { state: 'idle', detail: '' };

  const report = (msg) => { try { host.report(msg); } catch { /* host gone */ } };
  function setStatus(state, detail) {
    status = { state, detail: detail || '' };
    report({ type: 'status', state, detail: status.detail, output: output ? { label: output.label } : null });
  }

  // ---------------------------------------------------------------- outputs

  async function listOutputs() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      outputs = all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications')
        .map((d) => ({ deviceId: d.deviceId, label: d.label || 'Sound output' }));
    } catch (e) {
      outputs = [];
    }
    report({ type: 'outputs', list: outputs });
    return outputs;
  }
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => { listOutputs().then(apply); });

  // ------------------------------------------------------------------ audio

  function buildGraph() {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.002; limiter.release.value = 0.08;
    const merger = ctx.createChannelMerger(2);
    merger.connect(limiter); limiter.connect(ctx.destination);
    const L = ctx.createGain(), R = ctx.createGain();
    L.connect(merger, 0, 0); R.connect(merger, 0, 1);

    const voice = (hz, am) => {
      const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = hz || 30;
      const amp = ctx.createGain(); amp.gain.value = am ? 0.5 : 1;
      if (am) {
        const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = am;
        const depth = ctx.createGain(); depth.gain.value = 0.5;
        lfo.connect(depth); depth.connect(amp.gain); lfo.start();
      }
      const level = ctx.createGain(); level.gain.value = 0;
      osc.connect(amp); amp.connect(level); osc.start();
      return { osc, level };
    };
    const V = S.VOICES;
    const g = {
      L, R,
      engine: voice(30, 0),
      kerbL: voice(V.kerbs.hz, 0),
      kerbR: voice(V.kerbs.hz, 0),
      abs: voice(V.abs.hz, V.abs.am),
      lockup: voice(V.lockup.hz, V.lockup.am),
      spin: voice(V.spin.hz, V.spin.am),
    };
    for (const k of ['engine', 'abs', 'lockup', 'spin']) { g[k].level.connect(L); g[k].level.connect(R); }
    graph = g;
    route();
  }

  /** Kerbs: own side when split, both sides otherwise. */
  function route() {
    if (!graph) return;
    for (const k of ['kerbL', 'kerbR']) { try { graph[k].level.disconnect(); } catch { /* not connected */ } }
    if (settings.layout === 'split') { graph.kerbL.level.connect(graph.L); graph.kerbR.level.connect(graph.R); }
    else for (const k of ['kerbL', 'kerbR']) { graph[k].level.connect(graph.L); graph[k].level.connect(graph.R); }
  }

  function setLevels(m) {
    if (!graph) return;
    const t = ctx.currentTime;
    for (const k of ['engine', 'kerbL', 'kerbR', 'abs', 'lockup', 'spin']) {
      graph[k].level.gain.setTargetAtTime((m[k] || 0) * VOICE_GAIN, t, 0.02);
    }
    if (m.engineHz > 0) graph.engine.osc.frequency.setTargetAtTime(m.engineHz, t, 0.03);
  }

  function thump(id, gain) {
    if (!graph || !(gain > 0)) return;
    const v = S.VOICES[id];
    const t = ctx.currentTime;
    const osc = ctx.createOscillator(); osc.type = 'sine'; osc.frequency.value = v.hz;
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain * EVENT_GAIN, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + v.ms / 1000);
    osc.connect(env); env.connect(graph.L); env.connect(graph.R);
    osc.start(t); osc.stop(t + v.ms / 1000 + 0.03);
  }

  async function openOutput() {
    const want = S.resolveOutput(outputs, settings.deviceId, settings.deviceLabel);
    if (!want) { closeAudio(); output = null; setStatus('no-output', settings.deviceId || settings.deviceLabel ? 'The sound output you picked isn’t plugged in.' : 'Pick the sound output your shaker amp is on.'); return false; }
    if (!ctx) buildGraph();
    if (!output || output.deviceId !== want.deviceId) {
      try { await ctx.setSinkId(want.deviceId); output = want; } catch (e) {
        output = null; setStatus('error', `Couldn’t open ${want.label}.`); return false;
      }
    }
    if (ctx.state === 'suspended') { try { await ctx.resume(); } catch { /* reported by state */ } }
    return true;
  }
  function closeAudio() {
    if (ctx) { try { ctx.close(); } catch { /* already */ } }
    ctx = null; graph = null; output = null;
  }

  // -------------------------------------------------------------- telemetry

  function onFrame(frame) {
    lastFrameAt = performance.now();
    const r = engine.update(frame, lastFrameAt, { offInPits: settings.offInPits });
    lastLevels = r;
    if (Date.now() < feelUntil) return; // a Feel it is playing: leave it alone
    setLevels(S.mix(r.levels, settings));
    for (const ev of r.events) { thump(ev.id, S.eventGain(ev, settings)); firedRecently.push(ev.id); }
  }

  function dial() {
    clearTimeout(wsRetry); wsRetry = null;
    if (!play || !wsUrl || ws) return;
    let sock;
    try { sock = new WebSocket(wsUrl); } catch { wsRetry = setTimeout(dial, 3000); return; }
    ws = sock;
    sock.onmessage = (m) => {
      let f = null;
      try { f = JSON.parse(m.data); } catch { return; }
      if (f && f.player) onFrame(f);
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      onFrame(null);
      if (play) wsRetry = setTimeout(dial, 3000);
    };
  }
  function hangUp() {
    clearTimeout(wsRetry); wsRetry = null;
    if (ws) { const s = ws; ws = null; try { s.close(); } catch { /* gone */ } }
    engine.reset();
    lastLevels = null;
  }

  function startTimers() {
    if (!meterTimer) {
      meterTimer = setInterval(() => {
        const r = lastLevels;
        report({ type: 'levels', live: !!(r && r.live), why: r ? r.why : 'no telemetry', meters: S.meters(r ? S.mix(r.levels, settings) : null, firedRecently) });
        firedRecently = [];
      }, 100);
    }
    if (!watchdog) {
      watchdog = setInterval(() => {
        if (play && performance.now() - lastFrameAt > 300 && Date.now() >= feelUntil) { setLevels({}); lastLevels = engine.update(null, performance.now()); }
      }, 100);
    }
  }
  function stopTimers() {
    clearInterval(meterTimer); meterTimer = null;
    clearInterval(watchdog); watchdog = null;
  }

  // ------------------------------------------------------------------ apply

  async function apply() {
    route();
    if (!play) {
      hangUp();
      stopTimers();
      if (Date.now() >= feelUntil) closeAudio();
      setStatus('idle', '');
      return;
    }
    if (!(await openOutput())) { hangUp(); stopTimers(); return; }
    startTimers();
    dial();
    setStatus('playing', '');
  }

  async function feel(id) {
    if (!outputs.length) await listOutputs();
    if (!(await openOutput())) return;
    const e = settings.effects[id];
    if (!e) return;
    const k = (e.strength / 100) * (settings.master / 100);
    if (id === 'shift' || id === 'impact') { thump(id, k); return; }
    feelId = id;
    feelUntil = Date.now() + FEEL_MS;
    const m = {};
    if (id === 'kerbs') { m.kerbL = k; m.kerbR = k; } else if (id === 'engine') { m.engine = k; m.engineHz = 40; } else m[id] = k;
    setLevels(m);
    setTimeout(() => {
      if (feelId !== id || Date.now() < feelUntil - 5) return;
      feelUntil = 0; feelId = '';
      setLevels({});
      if (!play) closeAudio();
    }, FEEL_MS + 10);
  }

  host.onCommand((msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'config') {
      settings = S.normalizeSettings(msg.settings);
      play = msg.play === true;
      if (msg.wsUrl !== wsUrl) { hangUp(); wsUrl = msg.wsUrl || null; }
      (outputs.length ? Promise.resolve() : listOutputs()).then(apply);
    } else if (msg.type === 'listOutputs') listOutputs();
    else if (msg.type === 'feel') feel(String(msg.id || ''));
  });
  report({ type: 'ready' });
})();
