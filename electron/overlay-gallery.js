/**
 * electron/overlay-gallery.js — the pictures on the Overlays tab.
 * -----------------------------------------------------------------------------
 * The Overlays tab is a gallery: one big picture per widget, over a track. The
 * owner's rule for those pictures is that they are the REAL widget, exactly as
 * it draws in game, in the style the driver has picked — no mock-ups. So both
 * halves of every picture are produced on the driver's own PC:
 *
 *   THUMBNAILS  A hidden, offscreen, transparent window loads the widget's own
 *               OBS page (overlay/widget.html?w=<id>), fed by the running
 *               telemetry server — live data, or the demo feed when no game is
 *               running — and `capturePage()` takes the widget's box once it has
 *               drawn. Cached as PNG under userData, keyed by everything that
 *               changes how that widget looks (its style, BG, text size, view
 *               settings, units, the sim, the app version), so changing a style
 *               re-shoots that one widget and nothing else.
 *
 *   BACKDROPS   Track and car pictures from the driver's own Le Mans Ultimate
 *               install (`<LMU>\Bin\UI.zip`, read by lmu-ui-art.js). Nothing is
 *               bundled with Apex. LMU's are 11520×2160 triple-screen
 *               panoramas; the centre third is cropped and scaled to 1280 wide
 *               JPEG in a second hidden window (Chromium decodes webp; nothing
 *               in main does), and cached per UI.zip build. No LMU install —
 *               an iRacing- or RaceRoom-only driver — means no backdrop, and
 *               the panel paints its own dark gradient instead.
 *
 * All the work is serialised through ONE queue, one hidden window at a time,
 * and none of it starts until the panel first opens the Overlays tab — so the
 * app's start-up pays nothing. The window is destroyed when the queue drains.
 *
 *   register(ipcMain, deps) → { settingsChanged() }
 *
 *   `gallery:state` () → { thumbs: { [id]: Thumb }, backdrops: { [id]: dataUrl }, art }
 *       What is cached now (stale thumbnails included: an old picture beats a
 *       placeholder while the new one is shot), and kicks off whatever is
 *       missing. Results arrive as pushes:
 *   push `gallery:thumb`    { id, src, empty, w, h }
 *   push `gallery:backdrop` { id, src }
 *
 *   Thumb = { src: 'data:image/png;base64,…', empty: boolean, w, h, stale }
 *     `empty` — the widget drew nothing (the MFD outside a session, a pit panel
 *     on track): the panel says "appears in a session" rather than show a
 *     blank box. `w`/`h` — the widget's size on its OBS page, in CSS px, which
 *     the detail page sizes its live preview from.
 */

'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const art = require('./lmu-ui-art');

/**
 * Each widget's picture, so the gallery has variety and a widget always sits
 * on the same one. First that this LMU build carries wins. Car shots for the
 * car-and-dash widgets, empty tracks for the rest.
 */
const BACKDROPS = {
  standings: ['track:lemanswec', 'track:spawec'],
  relative: ['track:spawec', 'track:monzawec'],
  delta: ['track:monzawec', 'track:imolawec'],
  pacedelta: ['track:portimaowec', 'track:spawec'],
  refpace: ['track:fujiwec', 'track:lemanswec'],
  weather: ['track:silverstoneelms', 'track:spawec'],
  fuel: ['car:Sebring_Caddy', 'track:sebringwec'],
  tyres: ['car:LeMans_499', 'track:lemanswec'],
  speedo: ['car:Corvette_Z06', 'track:cotawec'],
  pedals: ['car:Ferrari_296', 'track:imolawec'],
  pedalsv: ['car:McLaren_720S_LMGT3', 'track:monzawec'],
  dash: ['car:Corvette_Z06', 'track:lemanswec'],
  motion: ['car:Mustang_COTA', 'track:cotawec'],
  damage: ['car:Bahrain_911_Iron', 'track:bahrainwec'],
  radar: ['track:imolawec', 'track:spawec'],
  trackmap: ['track:paulricardelms', 'track:lemanswec'],
  limits: ['track:qatarwec', 'track:bahrainwec'],
  racecontrol: ['track:cotawec', 'track:qatarwec'],
  mfd: ['car:Alpine_A424', 'track:lemanswec'],
  irpit: ['track:sebringwec', 'track:watkinsglen'],
  r3epit: ['track:watkinsglen', 'track:sebringwec'],
  chat: ['track:bahrainwec', 'track:lemanswec'],
};
/** For a widget added after this table: one of these, picked by its id. */
const FALLBACK_BACKDROPS = ['track:lemanswec', 'track:spawec', 'track:monzawec', 'track:fujiwec', 'track:imolawec'];

/**
 * The OBS page's width for each widget, in CSS px. Most widgets size
 * themselves and only need room; the ones single.css stretches to the source
 * (standings, race control, pace delta, reference pace, track map, MFD) take
 * their in-game default width from defaultsFor() in overlay/js/ingame.js plus
 * the page's 12px of padding, so the picture is the shape it is in game.
 */
const PAGE_WIDTH = {
  standings: 572,
  racecontrol: 352,
  pacedelta: 352,
  refpace: 352,
  trackmap: 372,
  mfd: 372,
  chat: 332,
  speedo: 950,
  dash: 960,
};
const DEFAULT_PAGE_WIDTH = 640;
const PAGE_HEIGHT = 1000;

/** Longest edge of a stored thumbnail. Cards show them ~300px wide. */
const THUMB_MAX = 640;
/** A widget page is given this long to connect and draw before it is shot… */
const SETTLE_MIN_MS = 2600;
/** …and no longer than this to stop changing size. */
const SETTLE_MAX_MS = 7000;
/** How long an "appears in a session" picture stands before it is shot again. */
const EMPTY_RETRY_MS = 2 * 60 * 1000;

/** Share of pixels in a BGRA bitmap that carry real alpha (sampled). */
function inkedFraction(bgra) {
  if (!bgra || bgra.length < 4) return 0;
  const px = bgra.length >> 2;
  const step = Math.max(1, Math.floor(px / 40000));
  let seen = 0;
  let inked = 0;
  for (let i = 0; i < px; i += step) {
    seen++;
    if (bgra[i * 4 + 3] > 24) inked++;
  }
  return seen ? inked / seen : 0;
}

function backdropSpecs(id) {
  if (BACKDROPS[id]) return BACKDROPS[id];
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return [FALLBACK_BACKDROPS[h % FALLBACK_BACKDROPS.length]];
}

/**
 * Everything that changes how a widget LOOKS, hashed. A change in any of it
 * re-shoots that widget; anything else (its on/off switches, other widgets'
 * settings) leaves the picture alone.
 */
function thumbKey(o, s, appVersion) {
  const parts = {
    v: appVersion,
    sim: s.sim || 'lmu',
    id: o.id,
    design: o.design || null,
    bg: o.opacity ?? null,
    gbg: o.globalOpacity ?? null,
    text: o.textSize ?? null,
    gtext: o.globalTextSize ?? null,
    view: o.view || null,
    rel: o.relativeView || null,
    speed: s.speedUnit || 'kph',
    temp: s.tempUnit || 'c',
    radar: o.id === 'radar' ? s.radarIconScale ?? null : null,
    sponsors: o.id === 'standings' ? !!s.sponsorsEnabled : null,
    mfdFade: o.id === 'mfd' ? !!s.mfdAutoFade : null,
  };
  return crypto.createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

/**
 * Only the main Overlays grid is photographed. Streamers keeps cards; the
 * Training tab is a gallery too but takes no pictures (captures: false in
 * control-panel.js): a training widget draws nothing outside a live practice.
 */
function galleryWidgets(overlays) {
  return (Array.isArray(overlays) ? overlays : []).filter((o) => o && o.id && !o.group);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function register(ipcMain, deps) {
  const {
    BrowserWindow,
    userData, // () => string
    appVersion, // () => string
    baseUrl, // () => 'http://127.0.0.1:<port>'
    serverRunning, // () => boolean
    overlays, // () => overlaysForUi()
    loadSettings, // () => settings
    lmuPaths, // () => dist/server/lmuKeybinds module, or null
    send, // (channel, payload) => void
  } = deps;

  const root = () => path.join(userData(), 'overlay-gallery');
  const thumbDir = () => path.join(root(), 'thumbs');
  const indexFile = () => path.join(root(), 'thumbs.json');

  /** id → { key, file, empty, w, h } — what is on disk. */
  let index = null;
  function loadIndex() {
    if (index) return index;
    try {
      index = JSON.parse(fs.readFileSync(indexFile(), 'utf8')) || {};
    } catch {
      index = {};
    }
    return index;
  }
  function saveIndex() {
    try {
      fs.mkdirSync(root(), { recursive: true });
      fs.writeFileSync(indexFile(), JSON.stringify(index, null, 1), 'utf8');
    } catch (err) {
      console.warn('[gallery] could not save the thumbnail index:', err.message);
    }
  }

  /** Whether the panel has opened the gallery this run — nothing is shot before. */
  let active = false;
  const queue = []; // widget ids, in grid order
  let working = false;
  let helper = null; // the hidden capture window
  let idleTimer = null;
  let retryTimer = null;

  /* ------------------------------ backdrops ------------------------------ */

  /** spec → data URL, once cropped and cached. */
  const backdropSrc = new Map();
  /** spec → true once tried this run and missing, so it is not tried again. */
  const backdropMissing = new Set();
  let artState = { source: 'unknown' }; // 'lmu' | 'none' | 'error'
  let zipDir = null; // { file, dir }
  let artJob = null;

  async function findUiZip() {
    const mod = lmuPaths && lmuPaths();
    if (!mod || typeof mod.candidateLmuRoots !== 'function') return null;
    // Never a cold registry read on this thread (the 2026-09-19 stall).
    if (typeof mod.primeSteamRoots === 'function') await mod.primeSteamRoots().catch(() => {});
    for (const r of mod.candidateLmuRoots()) {
      const f = path.join(r, 'Bin', 'UI.zip');
      try {
        if ((await fsp.stat(f)).isFile()) return f;
      } catch {
        /* not here */
      }
    }
    return null;
  }

  async function openZip() {
    const file = await findUiZip();
    if (!file) return null;
    if (zipDir && zipDir.file === file) {
      const st = await fsp.stat(file);
      if (st.size === zipDir.dir.size && Math.round(st.mtimeMs) === Math.round(zipDir.dir.mtimeMs)) return zipDir;
    }
    zipDir = { file, dir: await art.readCentralDirectory(file) };
    return zipDir;
  }

  function artDir(z) {
    return path.join(root(), 'art', art.zipSignature(z.dir));
  }

  const slug = (spec) => spec.replace(/[^A-Za-z0-9_]+/g, '-');

  /** Crop the panorama's centre third to a 1280-wide JPEG, in a hidden window. */
  async function cropPanorama(webpFile) {
    // A window of its own, never the widget capture window: it needs
    // webSecurity off to read a file:// picture back off its canvas, and it
    // only ever loads about:blank and files this module just wrote.
    const w = new BrowserWindow({
      show: false,
      width: 64,
      height: 64,
      webPreferences: { offscreen: true, webSecurity: false, sandbox: true, contextIsolation: true },
    });
    try {
      await w.loadURL('about:blank');
      const url = pathToFileURL(webpFile).href;
      const dataUrl = await w.webContents.executeJavaScript(`(async () => {
        const img = new Image();
        img.src = ${JSON.stringify(url)};
        await img.decode();
        const W = img.naturalWidth, H = img.naturalHeight;
        // Triple-screen panoramas are 16:3; the driver's centre screen is the
        // middle third. A single-screen picture is used whole.
        const sw = W >= H * 4 ? W / 3 : W;
        const sx = (W - sw) / 2;
        const c = document.createElement('canvas');
        c.width = 1280;
        c.height = Math.round(1280 * H / sw);
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, sx, 0, sw, H, 0, 0, c.width, c.height);
        return c.toDataURL('image/jpeg', 0.84);
      })()`);
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/jpeg')) throw new Error('crop failed');
      return dataUrl;
    } finally {
      if (!w.isDestroyed()) w.destroy();
    }
  }

  /** Every spec the current gallery wants, extracted and cropped, one at a time. */
  async function runArt() {
    const specs = new Set();
    for (const o of galleryWidgets(overlays())) for (const s of backdropSpecs(o.id)) specs.add(s);
    let z;
    try {
      z = await openZip();
    } catch (err) {
      artState = { source: 'error' };
      console.warn('[gallery] UI.zip unreadable:', err.message);
      return;
    }
    if (!z) {
      artState = { source: 'none' };
      return;
    }
    artState = { source: 'lmu' };
    const dir = artDir(z);
    await fsp.mkdir(dir, { recursive: true });
    // Earlier LMU builds' crops: superseded by this one's, so cleared.
    try {
      for (const d of await fsp.readdir(path.dirname(dir))) {
        if (d !== path.basename(dir)) await fsp.rm(path.join(path.dirname(dir), d), { recursive: true, force: true });
      }
    } catch {
      /* best effort */
    }
    for (const spec of specs) {
      if (backdropSrc.has(spec) || backdropMissing.has(spec)) continue;
      const jpg = path.join(dir, slug(spec) + '.jpg');
      try {
        const buf = await fsp.readFile(jpg);
        backdropSrc.set(spec, 'data:image/jpeg;base64,' + buf.toString('base64'));
        pushBackdrops(spec);
        continue;
      } catch {
        /* not cached yet */
      }
      const entry = art.findArtEntry(z.dir.entries, spec);
      if (!entry) {
        backdropMissing.add(spec);
        pushBackdrops(spec);
        continue;
      }
      const tmp = path.join(dir, slug(spec) + '.webp');
      try {
        await fsp.writeFile(tmp, await art.readEntry(z.file, z.dir.entries.get(entry)));
        const dataUrl = await cropPanorama(tmp);
        await fsp.writeFile(jpg, Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64'));
        backdropSrc.set(spec, dataUrl);
      } catch (err) {
        console.warn(`[gallery] backdrop ${spec}:`, err.message);
        backdropMissing.add(spec);
      } finally {
        fsp.rm(tmp, { force: true }).catch(() => {});
      }
      pushBackdrops(spec);
    }
  }

  /** The first available picture for a widget, or undefined (pending) / null (none). */
  function backdropFor(id) {
    const specs = backdropSpecs(id);
    for (const s of specs) {
      if (backdropSrc.has(s)) return backdropSrc.get(s);
      if (!backdropMissing.has(s)) return artState.source === 'none' || artState.source === 'error' ? null : undefined;
    }
    return null;
  }

  /** Tell the panel about every widget whose picture this spec settles. */
  const pushedBackdrop = new Map(); // id → src last sent
  function pushBackdrops(spec) {
    for (const o of galleryWidgets(overlays())) {
      if (!backdropSpecs(o.id).includes(spec)) continue;
      const src = backdropFor(o.id);
      if (src === undefined || pushedBackdrop.get(o.id) === src) continue;
      pushedBackdrop.set(o.id, src);
      send('gallery:backdrop', { id: o.id, src });
    }
  }

  /* ------------------------------ thumbnails ----------------------------- */

  function readThumb(id) {
    const e = loadIndex()[id];
    if (!e || !e.file) return null;
    try {
      const buf = fs.readFileSync(path.join(thumbDir(), e.file));
      return { src: 'data:image/png;base64,' + buf.toString('base64'), empty: !!e.empty, w: e.w, h: e.h };
    } catch {
      return null;
    }
  }

  /** Queue every gallery widget whose stored picture is missing or out of date. */
  function enqueueStale() {
    const s = loadSettings();
    const idx = loadIndex();
    for (const o of galleryWidgets(overlays())) {
      const key = thumbKey(o, s, appVersion());
      const e = idx[o.id];
      // An empty picture is looked at again a while later: the radar with a
      // car alongside, the MFD once a session is loaded.
      const retryEmpty = e && e.empty && !(Date.now() - (e.at || 0) < EMPTY_RETRY_MS);
      if (e && e.key === key && !retryEmpty) continue;
      if (!queue.includes(o.id)) queue.push(o.id);
    }
  }

  function kick() {
    if (working || !active) return;
    if (!queue.length && !artJob) return;
    working = true;
    void pump().finally(() => {
      working = false;
    });
  }

  async function pump() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    // Backdrops first: one pass, and the cards look finished sooner with a
    // track behind the placeholder than with a widget on a blank card.
    if (artJob) {
      const job = artJob;
      artJob = null;
      try {
        await job();
      } catch (err) {
        console.warn('[gallery] backdrops:', err.message);
      }
    }
    while (queue.length) {
      if (!serverRunning()) {
        // No server, no widget pages to shoot. Look again shortly — starting
        // the overlays from the top bar is the likely next click.
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            kick();
          }, 5000);
        }
        break;
      }
      const id = queue.shift();
      const o = galleryWidgets(overlays()).find((x) => x.id === id);
      if (!o) continue;
      try {
        await shoot(o);
      } catch (err) {
        console.warn(`[gallery] capture ${id}:`, err.message);
      }
    }
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (helper && !helper.isDestroyed()) helper.destroy();
      helper = null;
    }, 4000);
  }

  function captureWindow() {
    if (helper && !helper.isDestroyed()) return helper;
    helper = new BrowserWindow({
      show: false,
      width: DEFAULT_PAGE_WIDTH,
      height: 600,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        // Offscreen: no window on any screen, and none of the occlusion
        // throttling an unseen ordinary window gets (dev-harnesses.md (f)).
        offscreen: true,
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    helper.webContents.setFrameRate(15);
    helper.webContents.setAudioMuted(true);
    // A widget page has links (the MFD's buttons, chat links): none of them
    // may open anything from a hidden window.
    helper.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return helper;
  }

  const PROBE = `(() => {
    const m = document.getElementById('single-page');
    const sec = m && m.firstElementChild;
    if (!m || !sec) return null;
    const r = m.getBoundingClientRect();
    const sr = sec.getBoundingClientRect();
    const cs = getComputedStyle(sec);
    let op = parseFloat(cs.opacity);
    for (let el = sec.parentElement; el; el = el.parentElement) op *= parseFloat(getComputedStyle(el).opacity);
    // A widget can be present but drawing nothing of its own: every child
    // hidden or faded (the pit panels on track, the MFD's auto-fade).
    let painted = 0;
    for (const el of sec.querySelectorAll('*')) {
      const b = el.getBoundingClientRect();
      if (b.width < 2 || b.height < 2) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || parseFloat(s.opacity) < 0.05) continue;
      painted++;
      if (painted > 3) break;
    }
    return {
      x: r.left, y: r.top, w: r.width, h: r.height,
      sw: sr.width, sh: sr.height,
      op, vis: cs.visibility, disp: cs.display, painted,
      error: !!document.querySelector('.single-error'),
    };
  })()`;

  async function shoot(o) {
    const win = captureWindow();
    let width = PAGE_WIDTH[o.id] || DEFAULT_PAGE_WIDTH;
    // setContentSize, never the constructor: the constructor clamps to the
    // primary work area (browserwindow-workarea-clamp.md).
    win.setContentSize(width, PAGE_HEIGHT);
    const url = `${baseUrl()}/widget.html?w=${encodeURIComponent(o.id)}&preview=1&autohide=0&audio=off`;
    await win.loadURL(url);
    const t0 = Date.now();
    let last = null;
    let probe = null;
    await wait(SETTLE_MIN_MS);
    while (Date.now() - t0 < SETTLE_MAX_MS) {
      probe = await win.webContents.executeJavaScript(PROBE).catch(() => null);
      if (probe && last && Math.abs(probe.w - last.w) < 1 && Math.abs(probe.h - last.h) < 1) break;
      last = probe;
      await wait(400);
    }
    if (!probe || probe.error) throw new Error('widget page did not render');
    // A panel wider than the page it was given (the standings tower at a big
    // text size, with iRacing's columns open, keeps its driver names by
    // growing past the source; widgets/standings.js fitNameColumn) would be
    // shot cut off at the right edge. Widen the page to it once and measure
    // again, so the picture is the whole widget.
    if (Math.ceil(probe.x + probe.w) > width && width < 2400) {
      width = Math.min(2400, Math.ceil(probe.x + probe.w) + 6);
      win.setContentSize(width, PAGE_HEIGHT);
      await wait(800);
      probe = (await win.webContents.executeJavaScript(PROBE).catch(() => null)) || probe;
    }
    let empty =
      probe.disp === 'none' ||
      probe.vis === 'hidden' ||
      probe.op < 0.05 ||
      probe.sw < 12 ||
      probe.sh < 12 ||
      probe.painted === 0;
    const rect = {
      x: Math.max(0, Math.floor(probe.x)),
      y: Math.max(0, Math.floor(probe.y)),
      width: Math.max(1, Math.min(width, Math.ceil(probe.w))),
      height: Math.max(1, Math.min(PAGE_HEIGHT, Math.ceil(probe.h))),
    };
    let img = await win.webContents.capturePage(rect);
    const size = img.getSize();
    // The decisive emptiness test is the picture itself: a widget can be laid
    // out and still draw nothing (the radar with no car alongside is a frame
    // of fully transparent pixels). Under 1.5% of pixels with any real alpha
    // is a widget with nothing to say yet.
    const inked = inkedFraction(img.toBitmap());
    if (inked < 0.015) empty = true;
    const scale = Math.min(1, THUMB_MAX / Math.max(size.width, size.height));
    if (scale < 1) {
      img = img.resize({
        width: Math.round(size.width * scale),
        height: Math.round(size.height * scale),
        quality: 'best',
      });
    }
    const png = img.toPNG();
    if (!png || !png.length) throw new Error('empty capture');

    const s = loadSettings();
    const key = thumbKey(o, s, appVersion());
    const file = `${o.id}-${key}.png`;
    fs.mkdirSync(thumbDir(), { recursive: true });
    fs.writeFileSync(path.join(thumbDir(), file), png);
    const idx = loadIndex();
    const prev = idx[o.id];
    if (prev && prev.file && prev.file !== file) {
      fs.rm(path.join(thumbDir(), prev.file), { force: true }, () => {});
    }
    idx[o.id] = { key, file, empty, w: Math.round(probe.w), h: Math.round(probe.h), at: Date.now() };
    saveIndex();
    send('gallery:thumb', {
      id: o.id,
      src: 'data:image/png;base64,' + png.toString('base64'),
      empty,
      w: idx[o.id].w,
      h: idx[o.id].h,
    });
  }

  /* --------------------------------- IPC --------------------------------- */

  ipcMain.handle('gallery:state', () => {
    const s = loadSettings();
    const idx = loadIndex();
    const thumbs = {};
    const backdrops = {};
    for (const o of galleryWidgets(overlays())) {
      const t = readThumb(o.id);
      if (t) thumbs[o.id] = { ...t, stale: idx[o.id].key !== thumbKey(o, s, appVersion()) };
      const b = backdropFor(o.id);
      if (b !== undefined) backdrops[o.id] = b;
    }
    const firstVisit = !active;
    active = true;
    // Backdrops: once per run, plus again whenever a widget appears whose
    // picture has not been looked for (a sim switch changes the list).
    const missingArt = galleryWidgets(overlays()).some((o) => backdropFor(o.id) === undefined);
    if (missingArt && !artJob) artJob = runArt;
    enqueueStale();
    if (firstVisit) setTimeout(kick, 600);
    else kick();
    return { thumbs, backdrops, art: artState };
  });

  /**
   * Called on every settings save. Debounced: a slider drag is dozens of saves,
   * and the picture only needs taking once it stops.
   */
  let changeTimer = null;
  function settingsChanged() {
    if (!active) return;
    if (changeTimer) clearTimeout(changeTimer);
    changeTimer = setTimeout(() => {
      changeTimer = null;
      enqueueStale();
      kick();
    }, 1500);
  }

  return { settingsChanged };
}

module.exports = { register, thumbKey, inkedFraction, backdropSpecs, galleryWidgets, BACKDROPS, PAGE_WIDTH };
