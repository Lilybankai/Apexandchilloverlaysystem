#!/usr/bin/env node
'use strict';
/**
 * The Dash overlay (2026-12-29): the wheel dash's face as an overlay widget,
 * for admins and accounts with a registered hardware dash only.
 *
 *   1. The overlay server serves the face at /dash/ (ui/** and model.js) and
 *      nothing else from electron/dash — not service.js, the worker or the
 *      preload, however the path is written.
 *   2. model.js loads as a plain <script> (the overlay page) and still as
 *      CommonJS (the worker).
 *   3. adminStatus: answers per account, forgets on sign-out / switch, keeps
 *      the last answer when the cloud does not reply.
 *   4. The widget is wired into the pages, the catalogue, the modes and the
 *      in-game defaults; the bridge speaks the worker's message shapes.
 *
 * Needs `npm run build` first (dist/server). node scripts/test-dash-overlay.js
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log(`  ok    ${name}`); }
  else { failed += 1; console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
}

function get(port, p) {
  return new Promise((resolve) => {
    // Raw path: http.get would not normalise it, which is the point.
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, body, type: res.headers['content-type'] || '' }));
    });
    req.on('error', (e) => resolve({ status: 0, body: String(e) }));
    req.end();
  });
}

async function serverChecks() {
  console.log('\n1. /dash/ on the overlay server');
  let server;
  try { server = require('../dist/server/index'); } catch (e) {
    check('dist/server built (npm run build)', false, e.message);
    return;
  }
  const { loadConfig } = require('../dist/server/config');
  const port = 17900 + Math.floor(Math.random() * 80);
  const cfg = {
    ...loadConfig(),
    httpPort: port,
    wsPort: port,
    provider: 'simulator',
    overlayDir: path.join(ROOT, 'overlay'),
    sponsorDir: '',
    dashDir: path.join(ROOT, 'electron', 'dash'),
  };
  let stop;
  try { stop = await server.start(cfg); } catch (e) {
    check('server starts', false, e.message);
    return;
  }
  try {
    const page = await get(port, '/dash/overlay.html');
    check('/dash/overlay.html is served', page.status === 200 && /overlay-bridge\.js/.test(page.body), String(page.status));
    check('…as html', /text\/html/.test(page.type), page.type);
    const model = await get(port, '/dash/model.js');
    check('/dash/model.js is served', model.status === 200 && /function buildView/.test(model.body), String(model.status));
    for (const f of ['dash.js', 'themes.js', 'apex-face.js', 'overlay-bridge.js', 'logo.js', 'splash.js']) {
      const r = await get(port, `/dash/${f}`);
      check(`/dash/${f} is served`, r.status === 200, String(r.status));
    }
    for (const p of [
      '/dash/service.js', '/dash/worker.js', '/dash/preload.js', '/dash/hardwareDash.js',
      '/dash/../service.js', '/dash/%2e%2e/service.js', '/dash/..%2fservice.js',
      '/dash/ui/../service.js', '/dash/ui/../../main.js', '/dash/..\\service.js',
    ]) {
      const r = await get(port, p);
      check(`${p} is not served`, r.status !== 200 && !/createDashService|parentPort|contextBridge|createHardwareDash/.test(r.body), String(r.status));
    }
    const ov = await get(port, '/widget.html?w=dash');
    check('the OBS page loads the widget script', ov.status === 200 && /js\/widgets\/dash\.js/.test(ov.body));
  } finally {
    await stop();
  }
  // Off when the app does not set dashDir.
  const stop2 = await server.start({ ...cfg, dashDir: '' });
  try {
    const r = await get(port, '/dash/overlay.html');
    check('no dashDir → /dash/ is 404', r.status === 404, String(r.status));
  } finally {
    await stop2();
  }
}

function modelChecks() {
  console.log('\n2. model.js both ways');
  const src = read('electron', 'dash', 'model.js');
  const ctx = vm.createContext({});
  let threw = null;
  try { vm.runInContext(src, ctx); } catch (e) { threw = e; }
  check('runs as a plain script', !threw, threw && threw.message);
  check('buildView is a global there', typeof ctx.buildView === 'function');
  const cjs = require('../electron/dash/model.js');
  check('still CommonJS for the worker', typeof cjs.buildView === 'function' && typeof cjs.overlayFast === 'function');
}

async function adminChecks() {
  console.log('\n3. adminStatus');
  const { createAdminStatus } = require('../electron/adminStatus.js');
  let user = 'u1';
  let answer = { ok: true, body: true };
  let calls = 0;
  const auth = {
    stateForUi: () => (user ? { signedIn: true, user: { id: user } } : { signedIn: false }),
    rpc: async (name) => { calls += 1; return name === 'admin_whoami' ? answer : { ok: false }; },
  };
  let changes = 0;
  const a = createAdminStatus();
  await a.init({ auth, onChange: () => { changes += 1; } });
  check('an admin account is an admin', a.isAdmin() === true);
  check('…and that was a change', changes === 1);
  answer = { ok: false };
  await a.refresh();
  check('cloud down: keeps the answer', a.isAdmin() === true);
  user = 'u2';
  check('another account: not an admin before anyone asks', a.isAdmin() === false);
  answer = { ok: true, body: false };
  await a.onAuthChanged();
  check('another account, cloud says no: not an admin', a.isAdmin() === false);
  user = 'u1';
  answer = { ok: false };
  await a.onAuthChanged();
  check('back to the admin but offline: not trusted from memory', a.isAdmin() === false);
  answer = { ok: true, body: true };
  await a.refresh();
  check('…until the cloud says so', a.isAdmin() === true);
  user = '';
  await a.onAuthChanged();
  check('signed out: not an admin', a.isAdmin() === false);
  check('asked the cloud each time', calls >= 5, String(calls));
  // An answer for a previous account must not land on the next one.
  user = 'u3';
  let release;
  auth.rpc = () => new Promise((r) => { release = r; });
  const pending = a.onAuthChanged();
  user = 'u4';
  release({ ok: true, body: true });
  await pending;
  check('a late answer for the last account is dropped', a.isAdmin() === false);
}

function wiringChecks() {
  console.log('\n4. Wiring');
  const MAIN = read('electron', 'main.js');
  check('catalogue: dash entry with gated:dash and two designs',
    /id: 'dash',[\s\S]{0,400}gated: 'dash',[\s\S]{0,200}designs: \[\s*\{ id: 'apex'[\s\S]{0,80}\{ id: 'alien'/.test(MAIN));
  check("WIDGET_MODES.dash = ['apex', 'alien']", /\n  dash: \['apex', 'alien'\],/.test(MAIN));
  check('overlayOnThisChannel routes gated:dash to dashOverlayAllowed',
    /if \(o\.gated === 'dash'\) return dashOverlayAllowed\(\);/.test(MAIN));
  check('the server is told where the face lives', /dashDir: path\.join\(__dirname, 'dash'\)/.test(MAIN));
  const SHELLS = read('overlay', 'js', 'shells.js');
  check('shell: section#widget-dash with a mount', /id="widget-dash" data-widget="dash"[\s\S]{0,120}data-role="mount"/.test(SHELLS));
  for (const page of ['ingame.html', 'widget.html']) {
    check(`${page} loads widgets/dash.js`, /<script src="js\/widgets\/dash\.js" defer><\/script>/.test(read('overlay', page)));
  }
  check('in-game default placement', /\n\s+dash: \{ x: /.test(read('overlay', 'js', 'ingame.js')));
  const W = read('overlay', 'js', 'widgets', 'dash.js');
  check('widget frames /dash/overlay.html', /\/dash\/overlay\.html\?look=/.test(W));
  check('widget follows the STYLE dropdown and the speed unit', /onModes/.test(W) && /onSpeedUnit/.test(W));
  check('widget posts to its own origin only', /postMessage\([\s\S]{0,120}location\.origin\)/.test(W));
  const B = read('electron', 'dash', 'ui', 'overlay-bridge.js');
  check('bridge ignores messages from other origins', /e\.origin !== location\.origin/.test(B));
  check("bridge speaks the worker's shapes", /state: 'waiting'/.test(B) && /state: frame\.connected \? 'live' : 'demo'/.test(B));
  const HTML = read('electron', 'dash', 'ui', 'overlay.html');
  const FULL = read('electron', 'dash', 'ui', 'index.html');
  check('overlay page = the dash page + model + bridge, before the face scripts',
    /<script src="model\.js"><\/script>\s*<script src="overlay-bridge\.js"><\/script>\s*<script src="themes\.js">/.test(HTML));
  const strip = (s) => s.replace(/\r\n/g, '\n').replace(/<!--[\s\S]*?-->\n?/g, '').replace(/<script src="(model|overlay-bridge)\.js"><\/script>\n?/g, '').replace(/<title>.*<\/title>/, '').replace(/cursor: none; /, '');
  check('…and otherwise the same as the full-screen dash page', strip(HTML) === strip(FULL));
  check('panel re-reads the cards when the gate moves', /onOverlaysChanged\?\.\(/.test(read('electron', 'control-panel', 'control-panel.js')));
  check('preload bridges overlays:changed', /ipcRenderer\.on\('overlays:changed'/.test(read('electron', 'preload.js')));
}

(async () => {
  modelChecks();
  await adminChecks();
  wiringChecks();
  await serverChecks();
  console.log(`\ntest-dash-overlay: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
