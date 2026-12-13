/**
 * test-partner-skins.js — who may use which partner skin, end to end.
 *
 * Checks:
 *   1. electron/partner-skins.js: the cloud's answer is validated row by row
 *      (bad rows dropped, never "fixed"), the overlay gets the chosen skin only
 *      if it is in the allowed list (else Apex), the picker is hidden unless
 *      something is allowed, and the disk cache is only ever used for the
 *      account that wrote it.
 *   2. The service: offline launch keeps the cached look, a network failure
 *      keeps it, a clear "none" from the cloud removes it, and signing out (or
 *      a different account signing in) drops it at once.
 *   3. forOverlay swaps the logo's data URL for the app's /skin/logo route.
 *   4. The server (dist, when built): setSkinLogo serves only image data URLs;
 *      setAppearance carries `skin`, refuses inline logos and oversized skins.
 *   5. Migration 0052: RLS on with no client policy, every function SECURITY
 *      DEFINER with a pinned search_path, admin writes gated on is_admin(), the
 *      read path limited to the owner + attributed drivers of an ACTIVE code,
 *      and execute revoked from anon.
 *   6. Wiring: main / preload / control panel carry the new channels.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const Skin = require('../overlay/js/skin.js');
const PS = require('../electron/partner-skins.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log('  PASS  ' + name);
  } else {
    failed++;
    console.log('  FAIL  ' + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  }
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

/* ------------------------------ 1. pure logic ----------------------------- */

console.log('Who may use which skin (app side)');

const rpc = [
  { code: 'CRAIG', own: true, skin: { ...Skin.SAMPLES.bold, name: 'Craig' }, logo: PNG, updatedAt: '2026-12-13' },
  { code: 'YCREW', skin: Skin.SAMPLES.clean, logo: null },
  { code: 'CRAIG', skin: Skin.SAMPLES.clean }, // duplicate code: first wins
  { code: 'bad code', skin: Skin.SAMPLES.bold }, // not code-shaped
  { code: 'NEWER', skin: { v: 2 } }, // newer format: dropped, not guessed
  { code: 'NOSKIN' },
  null,
  'junk',
];
const allowed = PS.parseRpc(rpc);
check('valid rows kept, bad ones dropped', allowed.map((a) => a.id).join(',') === 'CRAIG,YCREW', allowed.map((a) => a.id).join(','));
check('the logo column joins the skin', allowed[0].skin.logo && allowed[0].skin.logo.data === PNG);
check('a skin with no logo has none', allowed[1].skin.logo === null);
check('own flag carried for the picker wording', allowed[0].own === true && allowed[1].own === false);
check('the skin id is the code', allowed[0].skin.id === 'CRAIG');
check('{ skins: [...] } shape accepted too', PS.parseRpc({ skins: rpc }).length === 2);
check('garbage answer → nothing allowed', PS.parseRpc(null).length === 0 && PS.parseRpc('x').length === 0 && PS.parseRpc({}).length === 0);
check('a bad logo drops the logo, not the skin', (() => {
  const a = PS.parseRpc([{ code: 'CRAIG', skin: Skin.SAMPLES.bold, logo: 'data:image/svg+xml;base64,PHN2Zz4=' }]);
  return a.length === 1 && a[0].skin.logo === null;
})());

check('chosen + allowed → that skin', PS.resolveSkin('YCREW', allowed) === allowed[1].skin);
check('chosen but NOT allowed → Apex', PS.resolveSkin('OTHER', allowed) === null);
check('apex → Apex', PS.resolveSkin('apex', allowed) === null);
check('nothing allowed → Apex whatever is chosen', PS.resolveSkin('CRAIG', []) === null && PS.resolveSkin('CRAIG', null) === null);

const hidden = PS.pickerState('apex', []);
check('no skins → picker hidden', hidden.show === false);
const shown = PS.pickerState('YCREW', allowed);
check('skins → picker shown with Apex first', shown.show === true && shown.options[0].id === 'apex' && shown.options.length === 3);
check('selected = the one in force', shown.selected === 'YCREW');
check('a choice taken away reads as Apex', PS.pickerState('GONE', allowed).selected === 'apex');
check('options carry the accent swatch', shown.options[1].accent === '#ffd400');

const cache = { userId: 'u-1', skins: allowed.map((a) => ({ id: a.id, own: a.own, skin: a.skin })) };
check('cache for its own account', PS.cacheForUser(cache, 'u-1').length === 2);
check('cache for another account → nothing', PS.cacheForUser(cache, 'u-2').length === 0);
check('cache when signed out → nothing', PS.cacheForUser(cache, '').length === 0);
check('a tampered cache is re-validated', PS.cacheForUser({ userId: 'u-1', skins: [{ id: 'X Y', skin: {} }, { id: 'OK1', skin: { v: 3 } }] }, 'u-1').length === 0);

/* ------------------------------ 3. forOverlay ----------------------------- */

const ov = PS.forOverlay(allowed[0].skin, '/skin/logo?v=abc');
check('overlay gets the route, not the image', ov.logo && ov.logo.url === '/skin/logo?v=abc' && !('data' in ov.logo));
check('no route → no logo (never the data URL)', PS.forOverlay(allowed[0].skin, '').logo === null);
check('a foreign URL is not passed on', PS.forOverlay(allowed[0].skin, 'http://x/y.png').logo === null);
check('forOverlay(null) → null', PS.forOverlay(null, '/skin/logo') === null);
check('forOverlay does not mutate the cached skin', allowed[0].skin.logo.data === PNG);
check('the overlay copy still validates', Skin.normalizeSkin(ov) && Skin.normalizeSkin(ov).logo.url === '/skin/logo?v=abc');

/* ------------------------------ 2. the service ---------------------------- */

(async () => {
  console.log('\nThe service: cache, refresh, sign-in/out');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-skins-'));
  let user = { id: 'u-1' };
  let answer = { ok: true, body: rpc };
  let changes = 0;
  const auth = {
    stateForUi: () => ({ signedIn: !!user, user }),
    rpc: async (fn) => {
      if (fn !== 'my_partner_skins') return { ok: false };
      return answer;
    },
  };
  PS.init({ auth, userDataDir: dir, onChange: () => changes++ });
  await PS.refresh();
  check('first refresh adopts the cloud list', PS.allowed().length === 2 && changes >= 1);
  const file = path.join(dir, 'partner-skins.json');
  check('…and caches it to disk for this account', fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).userId === 'u-1');
  check('resolve uses the live list', PS.resolve('CRAIG') && PS.resolve('CRAIG').id === 'CRAIG');

  answer = { ok: false, error: 'offline' };
  await PS.refresh();
  check('a network failure keeps the list', PS.allowed().length === 2);

  // A fresh start, offline: the cache carries the look.
  PS.init({ auth, userDataDir: dir, onChange: () => {} });
  check('offline launch adopts the cache', PS.allowed().length === 2);
  await PS.refresh(); // the launch's own (failing) refresh
  check('…and keeps it when the launch refresh fails', PS.allowed().length === 2);

  answer = { ok: true, body: [] };
  await PS.refresh();
  check('a clear "none" from the cloud removes the skins', PS.allowed().length === 0);
  check('…and the cache file', !fs.existsSync(file));

  answer = { ok: true, body: rpc };
  await PS.refresh();
  user = { id: 'u-2' };
  answer = { ok: false, error: 'offline' };
  PS.onAuthChanged();
  check('another account signing in drops the old skins at once', PS.allowed().length === 0);
  await PS.refresh();
  check('…and does not get them back from the cache', PS.allowed().length === 0);

  user = { id: 'u-1' };
  answer = { ok: true, body: rpc };
  await PS.refresh();
  user = null;
  PS.onAuthChanged();
  await PS.refresh();
  check('signing out drops the skins', PS.allowed().length === 0 && PS.resolve('CRAIG') === null);
  check('…and deletes the cache', !fs.existsSync(file));
  fs.rmSync(dir, { recursive: true, force: true });

  /* ------------------------------ 4. server ------------------------------ */

  console.log('\nServer (dist)');
  const dist = path.join(ROOT, 'dist', 'server', 'index.js');
  if (!fs.existsSync(dist)) {
    console.log('  SKIP  dist/server/index.js not built (npm run build)');
  } else {
    const srv = require(dist);
    const url = srv.setSkinLogo(PNG);
    check('setSkinLogo returns a hashed route', /^\/skin\/logo\?v=[0-9a-f]{12}$/.test(url), url);
    check('the same logo, the same URL', srv.setSkinLogo(PNG) === url);
    check('an SVG is refused', srv.setSkinLogo('data:image/svg+xml;base64,PHN2Zz4=') === '');
    check('null clears it', srv.setSkinLogo(null) === '');
    check('an oversized one is refused', srv.setSkinLogo('data:image/png;base64,' + 'A'.repeat(200001)) === '');
    let a = srv.setAppearance({ skin: { ...Skin.SAMPLES.bold, logo: { url: '/skin/logo?v=1' } } });
    check('setAppearance carries the skin', a.skin && a.skin.colors.accent === '#ffd400' && a.skin.logo.url === '/skin/logo?v=1');
    a = srv.setAppearance({ panelOpacity: 80 });
    check('a call without `skin` leaves it alone', a.skin && a.skin.colors.accent === '#ffd400');
    a = srv.setAppearance({ skin: { ...Skin.SAMPLES.bold, logo: { data: PNG } } });
    check('an inline logo is stripped from the polled JSON', a.skin && !a.skin.logo);
    a = srv.setAppearance({ skin: { name: 'x'.repeat(9000) } });
    check('an oversized skin is refused (Apex)', a.skin === null);
    a = srv.setAppearance({ skin: [1, 2] });
    check('a non-object is Apex', a.skin === null);
    srv.setAppearance({ skin: null, panelOpacity: 100 });
  }

  /* ------------------------------ 5. migration --------------------------- */

  console.log('\nMigration 0052');
  const sql = read('supabase/migrations/0052_partner_skins.sql');
  check('table keyed to the partner code, cascading', /code\s+text primary key references public\.referral_codes\(code\) on delete cascade/.test(sql));
  check('RLS on', /alter table public\.partner_skins enable row level security/.test(sql));
  check('no client policy on the table', !/create policy[^;]*partner_skins/i.test(sql));
  check('logo column capped and image-only', /length\(logo\) <= 200000/.test(sql) && /data:image\/\(png\|jpeg\|webp\);base64/.test(sql));
  check('the app and the DB agree on the logo cap', Skin.MAX_LOGO_CHARS === 200000);
  const fns = [...sql.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)[\s\S]*?\$\$;/g)];
  check('five functions', fns.length === 5, fns.map((m) => m[1]).join(','));
  for (const m of fns) {
    const body = m[0];
    const name = m[1];
    check(`${name}: SECURITY DEFINER, search_path pinned`, /security definer/.test(body) && /set search_path = public/.test(body));
    const sig = m[2].replace(/\s+default[^,]*/g, '').split(',').map((s) => s.trim().split(/\s+/).pop()).filter(Boolean).join(', ');
    check(`${name}: execute revoked from anon`, new RegExp(`revoke all on function public\\.${name}\\(${sig.replace(/[()]/g, '\\$&')}\\) from public, anon`).test(sql), sig);
    check(`${name}: granted to authenticated only`, new RegExp(`grant execute on function public\\.${name}\\([^)]*\\) to authenticated;`).test(sql));
    if (name.startsWith('admin_')) check(`${name}: admin only`, /if not public\.is_admin\(\) then\s+raise exception/.test(body));
  }
  const my = (fns.find((m) => m[1] === 'my_partner_skins') || [''])[0];
  check('my_partner_skins: only an ACTIVE, un-revoked code', /c\.active\s+and c\.revoked_at is null/.test(my));
  check('my_partner_skins: the owner…', /c\.owner_user_id = v_uid/.test(my));
  check('my_partner_skins: …or a driver attributed to the code', /referral_attributions a\s+where a\.user_id = v_uid and a\.code = s\.code/.test(my));
  check('my_partner_skins: signed out → []', /if v_uid is null then\s+return '\[\]'::json/.test(my));

  /* ------------------------------ 6. wiring ------------------------------ */

  console.log('\nWiring');
  const main = read('electron/main.js');
  const preload = read('electron/preload.js');
  const panel = read('electron/control-panel/index.html');
  check('settings keep overlaySkin, normalised', /overlaySkin: normalizeOverlaySkin\(stored\.overlaySkin\)/.test(main) && /overlaySkin: 'apex'/.test(main));
  check('the appearance payload carries the skin', /skin: overlaySkinPayload\(s\)/.test(main));
  check('the payload resolves through the allowed list', /partnerSkins\.resolve\(s\.overlaySkin\)/.test(main));
  check('skins:select only accepts an allowed skin', /partnerSkins\.resolve\(want\) \? want : 'apex'/.test(main));
  for (const ch of ['skins:state', 'skins:select', 'skins:refresh', 'admin:skinList', 'admin:skinGet', 'admin:skinSave', 'admin:skinDelete']) {
    check(`main handles ${ch}`, main.includes(`ipcMain.handle('${ch}'`));
    check(`preload exposes ${ch}`, preload.includes(`'${ch}'`));
  }
  check('sign-in, sign-out and delete-account re-check the skins', (main.match(/partnerSkins\.onAuthChanged\(\)/g) || []).length === 3);
  check('the panel loads the shared skin model before the picker', panel.indexOf('../../overlay/js/skin.js') > 0 && panel.indexOf('../../overlay/js/skin.js') < panel.indexOf('<script src="partner-skins.js"'));
  check('the picker has a slot in Appearance', panel.includes('id="skin-pick-slot"'));
  check('the admin editor never uses window.prompt', !/window\.prompt|\bprompt\(/.test(read('electron/control-panel/partner-skins.js')));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
