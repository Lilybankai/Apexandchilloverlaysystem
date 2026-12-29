/**
 * Makes every store picture from the real app in demo mode.
 *   node store/build.mjs            exports the web app to a temporary folder first (run from mobile/)
 *   node store/build.mjs --web=DIR  uses an export you already have
 *   --only=google|apple             half the job; --contact=FILE.png  where to put the contact sheet
 */
import { Buffer } from 'node:buffer';
import { execSync, spawn } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PICTURES, PIECES, TABLET } from './pictures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)), mobile = path.dirname(here), out = path.join(here, 'out');
const flags = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
const PORT = 8293, wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = mkdtempSync(path.join(tmpdir(), 'apexstore-'));

let web = flags.web;
if (!web) {
  web = path.join(tmp, 'web');
  console.log('Exporting the app');
  execSync(`npx expo export --platform web --output-dir "${web}"`, { cwd: mobile, stdio: ['ignore', 'ignore', 'inherit'] });
}

// The demo's driver has the owner's first name: the store shows an invented one.
const invented = (js) => js.replace(/\bCarl\b/g, 'Reed');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.png': 'image/png', '.ttf': 'font/ttf', '.ico': 'image/x-icon' };
const server = http.createServer((q, r) => {
  let f = path.join(web, decodeURIComponent(q.url.split('?')[0]));
  if (!existsSync(f) || statSync(f).isDirectory()) f = path.join(web, 'index.html');
  const type = path.extname(f);
  r.writeHead(200, { 'content-type': TYPES[type] ?? 'application/octet-stream' });
  if (type === '.js') r.end(invented(readFileSync(f, 'utf8'))); else createReadStream(f).pipe(r);
}).listen(PORT);

const chrome = spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'profile')}`, '--hide-scrollbars', '--no-first-run', '--allow-file-access-from-files', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'pipe'] });
const devtools = await new Promise((res, rej) => {
  let s = '';
  chrome.stderr.on('data', (d) => { s += d; const m = s.match(/ws:\/\/[^:]+:(\d+)/); if (m) res(m[1]); });
  setTimeout(() => rej(new Error('Chrome did not start')), 15000).unref();
});

async function page(w, h, scale, mobileView) {
  const t = await (await fetch(`http://127.0.0.1:${devtools}/json/new?about:blank`, { method: 'PUT' })).json();
  const sock = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => { sock.onopen = r; });
  let id = 0;
  const waiting = new Map();
  sock.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id); } };
  const cmd = async (method, params = {}) => {
    const m = await new Promise((r) => { waiting.set(++id, r); sock.send(JSON.stringify({ id, method, params })); });
    if (m.error) throw new Error(`${method}: ${m.error.message}`);
    return m.result;
  };
  await cmd('Page.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: mobileView });
  return {
    cmd,
    run: async (js) => {
      const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    },
    go: async (url) => { await cmd('Page.navigate', { url }); await wait(300); },
    save: async (file, format, clip) => {
      const { data } = await cmd('Page.captureScreenshot', { format, ...(format === 'jpeg' ? { quality: 90 } : {}), ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, Buffer.from(data, 'base64'));
    },
    close: async () => { await fetch(`http://127.0.0.1:${devtools}/json/close/${t.id}`); sock.close(); },
  };
}

/** The demo runs on the clock, so the pictures are always taken on the same Sunday evening, which is where the demo's week ends. */
const CLOCK = `{const D=Date,off=new D(2026,9,18,19,41).getTime()-D.now();
  globalThis.Date=class extends D{constructor(...a){a.length?super(...a):super(D.now()+off)}static now(){return D.now()+off}}}`;
const TOOLS = `const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
  const tap=(t)=>{const e=[...document.querySelectorAll('[role],button,a')].filter(x=>(x.getAttribute('aria-label')||x.innerText||'').includes(t)).pop();if(!e)throw new Error('nothing to tap: '+t);e.click();};`;

/** One screen, saved whole or as the blocks asked for. Fails when a text it looks for has gone. */
async function shoot([route, steps = ''], size, wanted, format) {
  const p = await page(size.w, size.h, size.scale, true);
  await p.cmd('Emulation.setTimezoneOverride', { timezoneId: 'Europe/London' });
  await p.cmd('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  await p.go(`http://localhost:${PORT}/${route}?demo=1`);
  await p.run(`${TOOLS} for(let i=0;i<150&&document.body.innerText.trim().length<11;i++)await wait(100); await wait(1600); ${steps}`);
  for (const [file, piece] of wanted) await p.save(file, format, piece && await p.run(`const q=${JSON.stringify(piece)};
    const wide=(q.w??0)*Math.min(innerWidth,720);
    const box=(t)=>{
      let e=[...document.querySelectorAll('body *')].filter(x=>!x.children.length&&x.innerText?.includes(t)&&parseFloat(getComputedStyle(x).fontSize)>=(q.size??0)).pop();
      if(!e) throw new Error('No text on /${route}: '+t);
      for(;;e=e.parentElement){const r=e.getBoundingClientRect(); if(r.height>=q.h&&r.width>=wide) return {x:r.x,y:r.y,width:r.width,bottom:r.bottom-parseFloat(getComputedStyle(e).borderBottomWidth)};}
    };
    const a=box(q.text),b=q.to?box(q.to):a,y=Math.max(0,a.y);
    return {x:a.x,y,width:a.width,height:Math.min(b.bottom,innerHeight)-y};`));
  await p.close();
}
/** One at a time: tabs behind the front one run their animations slowly. Blocks of the same screen share a visit. */
async function shots(set, size, fileFor, format = 'png') {
  const visits = Map.groupBy(Object.entries(set).map(([name, spec], i) => ({ spec, wanted: [fileFor(name, i), spec[2]] })), ({ spec }) => `${spec[0]} ${spec[1]}`);
  for (const same of visits.values()) await shoot(same[0].spec, size, same.map((x) => x.wanted), format);
}

const font = (family, face) => pathToFileURL(path.join(mobile, 'node_modules/@expo-google-fonts', family, face)).href;
const FONTS = `@font-face{font-family:Display;src:url(${font('barlow-semi-condensed', '700Bold/BarlowSemiCondensed_700Bold.ttf')})}`;
const css = readFileSync(path.join(here, 'frames.css'), 'utf8');
/** As wide as the whole set, so the road and the driven line run on from each picture to the next. */
const road = (i, of) => `<svg class="road" viewBox="${i * 100} 0 100 200" preserveAspectRatio="none">
  <defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" x2="${of * 100}" y1="0" y2="0"><stop stop-color="#26bbf4"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>
  ${['tar', 'dash', 'line'].map((c) => `<path class="${c}" d="M-20 150 ${Array.from({ length: of + 1 }, (_, k) => `S${k * 100 + 15} ${k % 2 ? 175 : 25} ${k * 100 + 50} ${k % 2 ? 150 : 50}`).join(' ')}"/>`).join('')}</svg>`;

async function frame(set, i, w, h, dir, file) {
  const { layout, words, shots: names } = set[i];
  const html = path.join(tmp, `${path.basename(dir)}-${w}-${i}.html`);
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>${FONTS}${css}</style><body class="${layout} ${w / h > 0.7 ? 'ipad' : h / w > 2 ? 'long' : 'short'}">
    ${road(i, set.length)}<h1>${words}</h1>${names.map((n) => `<img class="${n}" src="${pathToFileURL(path.join(tmp, dir, `${n}.png`)).href}">`).join('')}`);
  await draw(html, w, h, file);
}
async function draw(html, w, h, file, format = 'jpeg') {
  const p = await page(w, h, 1, false);
  await p.go(pathToFileURL(html).href);
  await p.run('await document.fonts.ready;await Promise.all([...document.images].map((i)=>i.decode()));');
  await p.save(file, format);
  await p.close();
}
const frames = (set, w, h, dir, folder) => Promise.all(set.map((s, i) => frame(set, i, w, h, dir, path.join(out, folder, `${s.file}.jpg`))));

const IPAD = PICTURES.filter((p) => p.ipad !== null).map((p) => ({ ...p, ...p.ipad }));
const google = flags.only !== 'apple', apple = flags.only !== 'google';
try {
  console.log('Taking the screens');
  await shots(PIECES, { w: 412, h: 892, scale: 3 }, (n) => path.join(tmp, 'phone', `${n}.png`));
  if (apple) await shots(PIECES, { w: 820, h: 1180, scale: 2.4 }, (n) => path.join(tmp, 'ipad', `${n}.png`));
  console.log('Drawing the pictures');
  if (google) {
    await frames(PICTURES, 1080, 1920, 'phone', 'google/phone');
    const plain = (folder, size) => shots(TABLET, size, (n, i) => path.join(out, folder, `${i + 1}-${n}.jpg`), 'jpeg');
    await plain('google/tablet-7', { w: 630, h: 1120, scale: 2 });
    await plain('google/tablet-10', { w: 720, h: 1280, scale: 2 });
    const art = (name) => readFileSync(path.join(here, `${name}.html`), 'utf8').replace('/*FONTS*/', FONTS).replaceAll('SHOTS', pathToFileURL(path.join(tmp, 'phone')).href).replaceAll('ASSETS', pathToFileURL(path.join(mobile, 'assets')).href);
    for (const [name, w, h, ext] of [['feature', 1024, 500, 'jpg'], ['icon', 512, 512, 'png']]) {
      writeFileSync(path.join(tmp, `${name}.html`), art(name));
      await draw(path.join(tmp, `${name}.html`), w, h, path.join(out, 'google', name === 'icon' ? 'icon-512.png' : `${name}-1024x500.jpg`), ext === 'png' ? 'png' : 'jpeg');
    }
  }
  if (apple) {
    await frames(PICTURES, 1320, 2868, 'phone', 'apple/iphone-6.9');
    await frames(PICTURES, 1206, 2622, 'phone', 'apple/iphone-6.3');
    await frames(IPAD, 2064, 2752, 'ipad', 'apple/ipad-13');
  }
  if (flags.contact) {
    const pic = (f, h) => `<img style="height:${h}px;margin:8px" src="${pathToFileURL(path.join(out, f)).href}">`;
    const row = (t, a, h) => `<h2>${t}</h2><div>${a.map((f) => pic(f, h)).join('')}</div>`;
    const plainSet = Object.keys(TABLET).map((n, i) => `${i + 1}-${n}.jpg`);
    writeFileSync(path.join(tmp, 'contact.html'), `<!doctype html><meta charset="utf-8"><style>body{margin:16px;background:#dfe3ea;font:16px sans-serif}h2{margin:14px 8px 0}div{display:flex}</style>
      ${row('Google Play: icon and feature graphic', ['google/icon-512.png', 'google/feature-1024x500.jpg'], 300)}
      ${row('Google Play: phone', PICTURES.map((s) => `google/phone/${s.file}.jpg`), 400)}
      ${row('App Store: iPhone', PICTURES.map((s) => `apple/iphone-6.9/${s.file}.jpg`), 480)}
      ${row('App Store: iPad', IPAD.map((s) => `apple/ipad-13/${s.file}.jpg`), 400)}
      ${row('Google Play: 7 inch tablet, then 10 inch', [...plainSet.map((f) => `google/tablet-7/${f}`)], 300)}
      <div>${plainSet.map((f) => pic(`google/tablet-10/${f}`, 300)).join('')}</div>`);
    await draw(path.join(tmp, 'contact.html'), 1980, 2500, path.resolve(flags.contact), 'png');
  }
  console.log(`Done: ${out}`);
} finally {
  chrome.kill();
  server.close();
  await wait(500);
  try { rmSync(tmp, { recursive: true, force: true }); } catch { /* Chrome is still letting go of its profile */ }
}
process.exit(0);
