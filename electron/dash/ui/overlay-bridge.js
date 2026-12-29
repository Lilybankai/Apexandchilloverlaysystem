/**
 * overlay-bridge.js — window.dash for the Dash OVERLAY page (overlay.html).
 * -----------------------------------------------------------------------------
 * The full-screen dash gets window.dash from electron/dash/preload.js, fed by
 * the dash worker over IPC. As an on-screen overlay (the "dash" widget in the
 * in-game layer, OBS or the Overlays preview) the same face runs in an iframe
 * served by the overlay server at /dash/overlay.html, and this file stands in:
 *
 *   - data: one more client of the telemetry WS on the same host, each frame
 *     through buildView (model.js — the server maps /dash/model.js to
 *     electron/dash/model.js — loaded before this file), ~30 Hz. No
 *     shared-memory fast read here: that needs the main process.
 *   - settings: ?look=apex|alien and ?units=mph|kph from the URL, then
 *     postMessage({ type: 'apex-dash-settings', settings }) from the widget
 *     (overlay/js/widgets/dash.js) when the design or the speed unit changes.
 *
 * Same message shapes as the worker: { state: 'waiting' } or
 * { state: 'live' | 'demo', view }.
 */
(function () {
  'use strict';
  const FRESH_MS = 1500;
  const RETRY_MS = 2000;
  const q = new URLSearchParams(location.search);
  let settings = {
    theme: q.get('look') === 'alien' ? 'alien' : 'apex',
    speedUnit: q.get('units') === 'kph' ? 'kph' : 'mph',
  };
  const settingsCbs = [];
  const dataCbs = [];
  const send = (m) => { for (const cb of dataCbs) { try { cb(m); } catch { /* the face's problem */ } } };

  window.dash = {
    // Answered once every script has run, as the preload's IPC answer always
    // is: dash.js subscribes while it loads, before splash.js and
    // apex-face.js (which applyTheme needs) exist.
    onSettings(cb) {
      settingsCbs.push(cb);
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => cb(settings), { once: true });
      else setTimeout(() => cb(settings), 0);
    },
    onData(cb) { dataCbs.push(cb); },
  };

  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin) return;
    const m = e.data || {};
    if (m.type !== 'apex-dash-settings' || !m.settings) return;
    const s = m.settings;
    settings = {
      theme: s.theme === 'alien' ? 'alien' : s.theme === 'apex' ? 'apex' : settings.theme,
      speedUnit: s.speedUnit === 'kph' ? 'kph' : s.speedUnit === 'mph' ? 'mph' : settings.speedUnit,
    };
    for (const cb of settingsCbs) cb(settings);
  });

  let last = null; // { frame, at }
  let drawn = null;
  let waiting = false;
  function connect() {
    let ws;
    try { ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`); } catch { setTimeout(connect, RETRY_MS); return; }
    ws.onmessage = (ev) => {
      try {
        const frame = JSON.parse(ev.data);
        if (frame && frame.player && frame.session) last = { frame, at: Date.now() };
      } catch { /* one bad message */ }
    };
    ws.onclose = () => setTimeout(connect, RETRY_MS);
    ws.onerror = () => {}; // close follows
  }

  function tick() {
    const frame = last && Date.now() - last.at < FRESH_MS ? last.frame : null;
    if (!frame) {
      drawn = null;
      if (!waiting) send({ state: 'waiting' });
      waiting = true;
      return;
    }
    waiting = false;
    if (frame === drawn) return;
    drawn = frame;
    // Not connected = the app's demo frames (the Overlays preview, no sim).
    send({ state: frame.connected ? 'live' : 'demo', view: window.buildView(frame) });
  }

  connect();
  setInterval(tick, 16);
})();
