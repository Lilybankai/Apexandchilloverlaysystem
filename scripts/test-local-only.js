'use strict';
/**
 * A website open in the driver's browser must not be able to use the local server,
 * and everything of ours must still work. Runs the real server on a spare port.
 *   node scripts/test-local-only.js   (needs `npm run build` first)
 */
const http = require('node:http');
const net = require('node:net');
const { WebSocket } = require('ws');
const { loadConfig } = require('../dist/server/config');
const { start } = require('../dist/server/index');
const { httpAllowed } = require('../dist/server/localOnly');

let failed = 0;
const check = (name, got, want) => {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `: got ${got}, wanted ${want}`}`);
};
const freePort = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

(async () => {
  const port = await freePort();
  const stop = await start({ ...loadConfig(), provider: 'simulator', forceSimulator: true, host: '127.0.0.1', httpPort: port, wsPort: port });
  const ask = (method, path, headers = {}, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
  const ws = (path, opts = {}) => new Promise((resolve) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}${path}`, opts);
    s.on('open', () => { s.terminate(); resolve('open'); });
    s.on('unexpected-response', (_q, res) => { res.resume(); s.terminate(); resolve(res.statusCode); });
    s.on('error', () => resolve('error'));
  });
  const us = `127.0.0.1:${port}`;
  // An unknown action: it gets as far as the route and does nothing to a running sim.
  const post = (headers) => ask('POST', '/api/mfd/nothing-here', { 'Content-Type': 'text/plain', ...headers }, '{}');
  try {
    const plain = await post();
    check('a program with no Origin reaches the route', plain !== 403, true);
    check('our own page reaches the route', await post({ Origin: `http://${us}` }), plain);
    check('our page opened as localhost', await post({ Host: `localhost:${port}`, Origin: `http://localhost:${port}` }), plain);
    check('a website is refused', await post({ Origin: 'https://evil.example' }), 403);
    check('a sandboxed frame is refused', await post({ Origin: 'null' }), 403);
    check('another local port cannot press buttons', await post({ Origin: 'http://127.0.0.1:1' }), 403);
    check('https on the same name is not us', await post({ Origin: `https://${us}` }), 403);
    for (const p of ['/api/irpit/command', '/api/setup/nothing-here']) check(`${p} is guarded too`, await ask('POST', p, { Origin: 'https://evil.example' }, '{}'), 403);
    check('a name pointed at this PC is refused', await ask('GET', '/api/mfd/state', { Host: `evil.example:${port}` }), 403);
    check('overlay page loads', await ask('GET', '/ingame.html'), 200);
    check('overlay page loads as localhost', await ask('GET', '/widget.html?w=relative', { Host: `localhost:${port}` }), 200);
    check('an address on the network is not a name', httpAllowed({ method: 'GET', headers: { host: '192.168.1.20:17080' } }, '127.0.0.1'), true);
    check('a chosen bind name works', httpAllowed({ method: 'GET', headers: { host: 'rig:17080' } }, 'rig'), true);

    for (const path of ['/ws', '/chat']) {
      check(`${path}: the app`, await ws(path), 'open');
      check(`${path}: our page`, await ws(path, { origin: `http://${us}` }), 'open');
      check(`${path}: a scene saved as a file`, await ws(path, { origin: 'file://' }), 'open');
      check(`${path}: somebody's overlay on this PC`, await ws(path, { origin: 'http://localhost:3000' }), 'open');
      check(`${path}: a website`, await ws(path, { origin: 'https://evil.example' }), 403);
      check(`${path}: a website named like us`, await ws(path, { origin: 'http://127.0.0.1.evil.example' }), 403);
      check(`${path}: a sandboxed frame`, await ws(path, { origin: 'null' }), 403);
      check(`${path}: a name pointed at this PC`, await ws(path, { origin: 'http://evil.example', headers: { Host: `evil.example:${port}` } }), 403);
    }
    const native = await new Promise((r) => { const s = new globalThis.WebSocket(`ws://127.0.0.1:${port}/ws`); s.onopen = () => { s.close(); r('open'); }; s.onerror = () => r('error'); });
    check("/ws: Node's own WebSocket", native, 'open');
  } finally {
    await stop();
  }
  console.log(failed ? `${failed} failed` : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
