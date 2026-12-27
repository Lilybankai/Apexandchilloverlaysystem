'use strict';
/**
 * Dash worker thread: turns the app's own telemetry into what the dash draws.
 *
 * It is one more client of the telemetry WS (~30 Hz), so main never parses
 * full frames for it. In LMU the driven car's gear, revs, speed and limiter
 * are also read straight from shared memory at ~60 Hz and laid over the top.
 * Read-only towards the sim.
 *
 * In:  { cmd: 'telemetry', url }  ws://127.0.0.1:<port>/ws, or null to drop
 *      { cmd: 'demo', on }        show the simulator's frames too (preview)
 * Out: { state: 'waiting' } | { state: 'live' | 'demo', view }
 */
const path = require('node:path');
const { parentPort } = require('node:worker_threads');
const WebSocket = require('ws');
const { buildView, overlayFast } = require('./model');

/**
 * Windows wakes timers on a 15.6 ms grid, so asking for 16 ms gives ~40 Hz.
 * Ask for less and gate on elapsed time: ~60 Hz on either timer resolution.
 */
const TIMER_MS = 5;
const MIN_TICK_MS = 13;
const FRESH_MS = 1500;
const RETRY_MS = 2000;

let url = null;
let ws = null;
let retry = null;
let demo = false;
let last = null; // { frame, at }
let view = null;
let viewFrame = null;
let reader = null;
let lastTickAt = 0;
let waitingSent = false;

function connect() {
  clearTimeout(retry);
  if (ws) {
    ws.removeAllListeners();
    ws.on('error', () => {}); // closing a socket that never opened emits one
    ws.close();
    ws = null;
  }
  last = null;
  if (!url) return;
  const s = new WebSocket(url);
  ws = s;
  s.on('message', (data) => {
    try {
      const frame = JSON.parse(data.toString());
      if (frame && frame.player && frame.session) last = { frame, at: Date.now() };
    } catch {
      /* one bad message is not worth a reconnect */
    }
  });
  s.on('error', () => {}); // 'close' always follows
  s.on('close', () => {
    if (ws === s) retry = setTimeout(connect, RETRY_MS);
  });
}

/** The driven car straight from shared memory, or null. */
function fastCar(slotId) {
  if (!reader) {
    const { LmuLocalCarReader } = require(path.join(__dirname, '..', '..', 'dist', 'telemetry', 'lmuLocalCar.js'));
    reader = new LmuLocalCarReader();
    reader.start();
  }
  return reader.read(slotId);
}

function tick() {
  const mono = performance.now();
  if (mono - lastTickAt < MIN_TICK_MS) return;
  lastTickAt = mono;
  const frame = last && Date.now() - last.at < FRESH_MS ? last.frame : null;
  if (!frame || !(frame.connected || demo)) {
    view = viewFrame = null;
    if (!waitingSent) parentPort.postMessage({ state: 'waiting' });
    waitingSent = true;
    return;
  }
  waitingSent = false;
  const fresh = frame !== viewFrame;
  if (fresh) {
    viewFrame = frame;
    view = buildView(frame);
  }
  // rpm is only known when the driven car is ours; never fast-read a rival.
  const fast = frame.connected && frame.source === 'lmu' && view.rpm !== null && !frame.session.replay;
  if (!fresh && !fast) return; // nothing new to draw
  parentPort.postMessage({
    state: frame.connected ? 'live' : 'demo',
    view: fast ? overlayFast(view, fastCar(frame.player.slotId)) : view,
  });
}

parentPort.on('message', (m) => {
  if (m.cmd === 'telemetry' && m.url !== url) {
    url = m.url;
    connect();
  } else if (m.cmd === 'demo') {
    demo = m.on === true;
  }
});
setInterval(tick, TIMER_MS);
