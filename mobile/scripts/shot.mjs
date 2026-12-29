/**
 * Screenshot the app at phone size, in demo mode, from a running web dev server.
 *   node scripts/shot.mjs <outDir> <route[@js-to-run]> [more routes…] [--w=390 --h=844 --base=http://localhost:8099 --signed-out]
 * Routes: home, team, team/stints, alerts … (no leading slash).
 * In the js: tap('label'), await wait(ms). All routes run side by side.
 * Prints console errors and any text that leaves the phone. Exits 1 on a page error.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const flags = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const [out, ...routes] = argv.filter((a) => !a.startsWith('--'));
const W = Number(flags.w ?? 390), H = Number(flags.h ?? 844), base = flags.base ?? 'http://localhost:8099';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync(out, { recursive: true });
setTimeout(() => { console.error('gave up after 60 s'); chrome.kill(); process.exit(2); }, 60000).unref();

const profile = mkdtempSync(path.join(tmpdir(), 'apexshot-'));
const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((res, rej) => {
  let s = '';
  chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/[^:]+:(\d+)/); if (m) res(m[1]); });
  setTimeout(() => rej(new Error('Chrome did not start')), 15000).unref();
});

let bad = 0;
async function shoot(spec, n) {
  const at = spec.indexOf('@');
  // Routes are written without the leading slash: Git Bash rewrites /team into a Windows path.
  const name = at < 0 ? spec : spec.slice(0, at);
  const route = name === 'home' ? '/' : `/${name}`;
  const js = at < 0 ? '' : spec.slice(at + 1);
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const sock = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { sock.onopen = r; });
  let id = 0;
  const pend = new Map(), errs = [];
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { pend.get(m.id)?.(m.result ?? m.error); pend.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errs.push((m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 600));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errs.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600));
  };
  const cmd = (method, params = {}) => new Promise((r) => { pend.set(++id, r); sock.send(JSON.stringify({ id, method, params })); });
  const ev = async (expression) => (await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;
  await cmd('Runtime.enable');
  await cmd('Page.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  const q = flags['signed-out'] ? '' : `${route.includes('?') ? '&' : '?'}demo=1`;
  await cmd('Page.navigate', { url: base + route + q });
  for (let i = 0; i < 300 && !(await ev('(document.body?.innerText||"").trim().length>10')); i++) await wait(100);
  await wait(1200);
  // A build error leaves a white page with nothing in the console: never report that as a good shot.
  const text = await ev('(document.body?.innerText||"").trim()');
  if (!text) errs.push('BLANK PAGE: the bundle probably failed to build (see the dev server)');
  else if (/^(Unable to resolve|Server Error|Metro error|SyntaxError)/i.test(text)) errs.push(`BUILD ERROR: ${text.slice(0, 300)}`);
  if (js) {
    const r = await ev(`(async()=>{const tap=(t)=>{const e=[...document.querySelectorAll('[role],button,a')].filter(x=>(x.getAttribute('aria-label')||x.innerText||'').includes(t)).pop();if(!e)throw new Error('no '+t);e.click();};const wait=(ms)=>new Promise(r=>setTimeout(r,ms));${js}})().then(()=>'ok',e=>'JS FAILED: '+e.message)`);
    if (r !== 'ok') errs.push(String(r));
    await wait(700);
  }
  const wide = await ev(`JSON.stringify([...document.querySelectorAll('div')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&e.innerText&&!e.children.length&&(r.right>${W}+1||r.left<-1)}).slice(0,6).map(e=>e.innerText.slice(0,40)))`);
  const png = await cmd('Page.captureScreenshot', { format: 'png' });
  const file = path.join(out, `${String(n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`);
  writeFileSync(file, Buffer.from(png.data, 'base64'));
  if (errs.length) bad = 1;
  console.log([file, wide && wide !== '[]' ? `  WIDE ${wide}` : '', ...[...new Set(errs)].map((e) => `  ERR ${e}`)].filter(Boolean).join('\n'));
  sock.close();
}

try { await Promise.all(routes.map(shoot)); } finally {
  chrome.kill();
  await wait(400);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome is still letting go of its profile */ }
}
process.exit(bad);
