/**
 * scripts/test-dash.js — the full-screen dash (electron/dash/): who gets it,
 * when its window exists, the code from the box, and the wiring.
 */
'use strict';
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');
const { normalizeSettings, findPanel, createDashService } = require('../electron/dash/service');
const { createHardwareDash } = require('../electron/dash/hardwareDash');
const { buildView } = require('../electron/dash/model');

const PANEL = { size: { width: 1536, height: 576 }, scaleFactor: 1.25, bounds: { x: 1, y: 2, width: 1536, height: 576 } };
const DESK = { size: { width: 2560, height: 1440 }, scaleFactor: 1, bounds: { x: 0, y: 0, width: 2560, height: 1440 } };

function rig({ displays = [DESK, PANEL], allowed = true, dash } = {}) {
  const r = { displays, allowed, windows: [], workers: [], states: [], settings: { speedUnit: 'mph', dash } };
  r.service = createDashService({
    createWindow: ({ where }) => {
      const w = new EventEmitter();
      Object.assign(w, { where, dead: false, visible: false, sent: [], isDestroyed: () => w.dead, isVisible: () => w.visible });
      w.show = w.showInactive = () => { w.visible = true; };
      w.setBounds = (b) => { w.bounds = b; };
      w.destroy = () => { w.dead = true; w.emit('closed'); };
      w.webContents = Object.assign(new EventEmitter(), { send: (...a) => w.sent.push(a) });
      r.windows.push(w);
      return w;
    },
    createWorker: () => {
      const k = Object.assign(new EventEmitter(), { got: [], dead: false, unref() {}, postMessage: (m) => k.got.push(m), terminate: async () => { k.dead = true; } });
      r.workers.push(k);
      return k;
    },
    getDisplays: () => r.displays,
    getSettings: () => r.settings,
    saveSettings: (slice) => { r.settings = { ...r.settings, dash: slice }; r.service.sync(r.settings); },
    allowed: () => r.allowed,
    owned: () => false,
    onChange: (s) => r.states.push(s),
  });
  r.live = () => r.windows.filter((w) => !w.dead);
  r.ipc = {};
  r.service.registerIpc({ handle: (name, fn) => { r.ipc[name] = (arg) => fn(null, arg); } });
  return r;
}

const tests = {
  'settings: off and Apex unless told otherwise'() {
    assert.deepEqual(normalizeSettings(null), { enabled: false, look: 'apex' });
    assert.deepEqual(normalizeSettings({ enabled: 'yes', look: 'x' }), { enabled: false, look: 'apex' });
    assert.deepEqual(normalizeSettings({ enabled: true, look: 'alien' }), { enabled: true, look: 'alien' });
  },
  'the screen is found scaled and on its side'() {
    assert.equal(findPanel([DESK, PANEL]), PANEL);
    const side = { size: { width: 720, height: 1920 }, scaleFactor: 1 };
    assert.equal(findPanel([side]), side);
    assert.equal(findPanel([DESK]), null);
  },
  'not offered: no window, no worker, and it cannot be switched on'() {
    const r = rig({ allowed: false, dash: { enabled: true } });
    r.service.sync();
    assert.equal(r.ipc['dash:set']({ look: 'alien' }).available, false);
    assert.equal(r.ipc['dash:preview'](true).preview, false);
    assert.equal(r.windows.length + r.workers.length, 0);
    assert.equal(normalizeSettings(r.settings.dash).look, 'apex');
  },
  'on: one window filling the screen; off: window and worker both gone'() {
    const r = rig();
    r.service.setTelemetryPort(17080, '/ws');
    assert.equal(r.ipc['dash:set']({ enabled: true }).showing, 'panel');
    r.service.sync();
    assert.equal(r.windows.length, 1);
    assert.deepEqual(r.windows[0].bounds, PANEL.bounds);
    assert.deepEqual(r.workers[0].got[0], { cmd: 'telemetry', url: 'ws://127.0.0.1:17080/ws' });
    assert.deepEqual(r.workers[0].got.at(-1), { cmd: 'demo', on: false });
    r.ipc['dash:set']({ enabled: false });
    assert.equal(r.live().length, 0);
    assert.equal(r.workers[0].dead, true);
  },
  'losing access or the screen closes it; the screen coming back reopens it'() {
    const r = rig({ dash: { enabled: true } });
    r.service.sync();
    r.displays = [DESK];
    r.service.sync();
    assert.equal(r.live().length, 0);
    assert.equal(r.service.status().panel, false);
    r.displays = [DESK, PANEL];
    r.service.sync();
    assert.equal(r.live().length, 1);
    r.allowed = false;
    r.service.sync();
    assert.equal(r.live().length, 0);
    assert.equal(r.states.at(-1).available, false);
  },
  'preview: works with no screen, shows demo data, and closing it ends it'() {
    const r = rig({ displays: [DESK] });
    assert.equal(r.ipc['dash:preview'](true).showing, 'preview');
    assert.deepEqual(r.workers[0].got.at(-1), { cmd: 'demo', on: true });
    r.live()[0].destroy();
    assert.equal(r.service.status().preview, false);
    assert.equal(r.workers[0].dead, true);
  },
  'data and look reach the window'() {
    const r = rig({ dash: { enabled: true, look: 'alien' } });
    r.service.sync();
    r.workers[0].emit('message', { state: 'waiting' });
    assert.deepEqual(r.windows[0].sent.at(-1), ['dash:data', { state: 'waiting' }]);
    assert.ok(r.windows[0].sent.some(([c, s]) => c === 'dash:settings' && s.theme === 'alien' && s.speedUnit === 'mph'));
  },
  'model: garage gear -1 with rpm -1 is unknown, not reverse'() {
    const f = (o) => buildView({ session: {}, player: { gear: -1, rpm: -1, ...o } });
    assert.equal(f().gear, null);
    assert.equal(f({ rpm: 2000 }).gear, -1);
  },
  'model: in the garage the last reading from the track is not shown'() {
    const f = (onTrack) => buildView({ session: { onTrack }, player: { gear: 4, rpm: 6612, speedKph: 198 }, fuel: { levelLiters: 85 } });
    assert.deepEqual([f(true).gear, f(true).kph], [4, 198]);
    assert.deepEqual([f(false).gear, f(false).rpm, f(false).kph], [null, null, null]);
    assert.equal(f(false).fuel.litres, 85);
  },
  async 'the box code: registers, survives offline, never crosses accounts'() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-dash-'));
    try {
      let user = 'u1';
      let online = true;
      const codes = { 'DASH-1': null };
      const auth = {
        stateForUi: () => ({ signedIn: !!user, user: user ? { id: user } : null }),
        rpc: async (fn, a) => {
          if (!online) return { ok: false, error: 'offline' };
          if (fn === 'my_hardware_dash') return { ok: true, body: { owned: Object.values(codes).includes(user) } };
          if (!(a.p_code in codes)) return { ok: true, body: { ok: false, error: 'nope' } };
          codes[a.p_code] = user;
          return { ok: true, body: { ok: true } };
        },
      };
      let changes = 0;
      const h = createHardwareDash();
      await h.init({ auth, userDataDir: dir, onChange: () => { changes += 1; } });
      assert.equal(h.owned(), false);
      assert.deepEqual(await h.redeem('  '), { ok: false, error: 'Type the code first.' });
      assert.equal((await h.redeem('DASH-2')).error, 'nope');
      assert.equal(h.owned(), false);
      assert.deepEqual(await h.redeem(' DASH-1 '), { ok: true });
      assert.equal(h.owned(), true);
      assert.equal(changes, 1);

      online = false;
      const again = createHardwareDash();
      await again.init({ auth, userDataDir: dir });
      assert.equal(again.owned(), true, 'offline start keeps it');
      user = 'u2';
      assert.equal(again.owned(), false, 'gone the moment someone else is signed in');
      await again.onAuthChanged();
      assert.equal(again.owned(), false);

      user = 'u1';
      online = true;
      codes['DASH-1'] = null; // turned off or released
      await again.onAuthChanged();
      assert.equal(again.owned(), false, 'a clear no replaces the cache');
      user = '';
      assert.equal((await again.redeem('DASH-1')).signedOut, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
  'main: beta or a registered dash, signed in, with membership'() {
    const main = read('electron', 'main.js');
    assert.match(main, /function dashOffered\(settings\) \{\s*return betaOnThisChannel\(settings\) \|\| hardwareDash\.owned\(\);/);
    assert.match(main, /dashOffered\(settings\) &&\s*authService\.stateForUi\(\)\.signedIn &&\s*billingService\.entitledNow\(\)/);
    assert.equal((main.match(/hardwareDash\.onAuthChanged\(\)/g) || []).length, 3, 'sign in, sign out, delete account');
    assert.match(main, /dashService\.close\(\);\n {2}\}\);/, 'goes with the main window');
  },
  'panel: Peripherals ▸ Wheel screens, offered by main; the code card is on every channel'() {
    const html = read('electron', 'control-panel', 'index.html');
    // No tab of its own since 2026-12-29: the dash is a page inside Peripherals.
    assert.ok(!/data-tab="dash"/.test(html), 'no Dash tab');
    assert.ok(!/data-view="dash"/.test(html), 'no Dash view');
    const periph = html.slice(html.indexOf('<section class="view" data-view="peripherals">'));
    const page = periph.slice(periph.indexOf('id="pr-screen-page"'), periph.indexOf('</section>\n', periph.indexOf('id="dsh-looks"')) + 1);
    assert.ok(periph.indexOf('id="pr-screen-page" hidden') > 0, 'the page sits in Peripherals, hidden until opened');
    for (const id of ['pr-screen-back', 'dsh-chip', 'dsh-preview', 'dsh-toggle', 'dsh-line', 'dsh-looks']) assert.ok(page.includes(`id="${id}"`), id);
    // Outside pr-body, so a hardware-dash owner off beta can see it alone.
    const body = periph.slice(periph.indexOf('id="pr-body"'), periph.indexOf('id="pr-screen-page"'));
    const opens = (body.match(/<div\b/g) || []).length, closes = (body.match(/<\/div>/g) || []).length;
    assert.ok(closes >= opens, 'pr-body is closed before the Wheel screens page');
    const cp = read('electron', 'control-panel', 'control-panel.js');
    assert.match(cp, /tab\.hidden = !\(followingBeta \|\| dash\);/, 'an offered dash shows Peripherals');
    assert.match(cp, /screensOnly: !followingBeta && dash/);
    const pp = read('electron', 'control-panel', 'peripherals-panel.js');
    assert.match(pp, /s\.id === 'screens' && dash\.available/, 'the Wheel screens card opens the dash once offered');
    assert.match(read('electron', 'control-panel', 'dash-panel.js'), /window\.apexApplyPeripheralsTab\?\.\(\)/);
    assert.match(html, /<section class="card" id="dash-code-card">/);
    for (const look of ['apex', 'alien']) assert.ok(fs.existsSync(path.join(ROOT, 'electron', 'control-panel', 'assets', `dash-${look}.jpg`)));
  },
  'migration 0053: locked table, no anonymous access, admin checks'() {
    const sql = read('supabase', 'migrations', '0053_hardware_dash_codes.sql');
    assert.match(sql, /alter table public\.hardware_dash_codes enable row level security;/);
    assert.ok(!/create policy/i.test(sql));
    const fns = [...sql.matchAll(/create or replace function public\.(\w+)\([\s\S]*?\$\$;/g)];
    assert.equal(fns.length, 5);
    for (const [body, name] of fns) {
      assert.match(sql, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\)\\s+from public, anon;`));
      if (name.startsWith('admin_')) assert.match(body, /if not public\.is_admin\(\) then\s+raise exception/);
    }
  },
};

(async () => {
  let failed = 0;
  for (const [name, run] of Object.entries(tests)) {
    try { await run(); console.log(`  PASS  ${name}`); } catch (err) { failed += 1; console.log(`  FAIL  ${name}\n${err.stack}`); }
  }
  console.log(`\ntest-dash: ${Object.keys(tests).length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
