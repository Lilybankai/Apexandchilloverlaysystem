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
 *   5. Migration 0052: RLS on with no client policy, every client function
 *      SECURITY DEFINER with a pinned search_path, admin writes gated on
 *      is_admin(), the read path limited to the owner + attributed drivers of
 *      an ACTIVE code, execute revoked from anon; the partner's own get/save
 *      only for the OWNER of an active un-revoked code, with the admin save's
 *      checks, recording who saved; the two helpers callable by no client.
 *   6. Wiring: main / preload / control panel carry the new channels.
 *   7. The partner's designer: design state, draft on own overlays (apply /
 *      revert / refused for non-partners), publish; the designer page's pure
 *      logic (friendly colours → derived, manual keeps, presets, dirty) in a
 *      vm; partner-only card, unsaved-changes guard and draft revert wiring.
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
  const INTERNAL = ['partner_skin_problem', 'my_partner_owned_code'];
  const CLIENT = ['my_partner_skins', 'my_partner_skin_get', 'my_partner_skin_save', 'admin_partner_skin_list', 'admin_partner_skin_get', 'admin_partner_skin_save', 'admin_partner_skin_delete'];
  const names = fns.map((m) => m[1]);
  check('seven client functions + two internal helpers', [...CLIENT, ...INTERNAL].every((n) => names.includes(n)) && names.length === 9, names.join(','));
  const sigOf = (m) => m[2].replace(/\s+default[^,]*/g, '').split(',').map((s) => s.trim().split(/\s+/).pop()).filter(Boolean).join(', ');
  for (const m of fns) {
    const body = m[0];
    const name = m[1];
    const sig = sigOf(m);
    const esc = sig.replace(/[()]/g, '\\$&');
    if (INTERNAL.includes(name)) {
      check(`${name}: callable by NO client (revoked from authenticated too)`, new RegExp(`revoke all on function public\\.${name}\\(${esc}\\) from public, anon, authenticated;`).test(sql), sig);
      check(`${name}: never granted`, !new RegExp(`grant execute on function public\\.${name}\\(`).test(sql));
      check(`${name}: search_path pinned`, /set search_path = public/.test(body));
      continue;
    }
    check(`${name}: SECURITY DEFINER, search_path pinned`, /security definer/.test(body) && /set search_path = public/.test(body));
    check(`${name}: execute revoked from anon`, new RegExp(`revoke all on function public\\.${name}\\(${esc}\\) from public, anon;`).test(sql), sig);
    check(`${name}: granted to authenticated only`, new RegExp(`grant execute on function public\\.${name}\\(${esc}\\) to authenticated;`).test(sql));
    if (name.startsWith('admin_')) check(`${name}: admin only`, /if not public\.is_admin\(\) then\s+raise exception/.test(body));
  }
  const fnBody = (n) => (fns.find((m) => m[1] === n) || [''])[0];
  const owned = fnBody('my_partner_owned_code');
  check('owned code: the caller must OWN it', /c\.owner_user_id = p_uid/.test(owned) && /p_uid is not null/.test(owned));
  check('owned code: only ACTIVE and un-revoked', /and c\.active\s+and c\.revoked_at is null/.test(owned));
  check('owned code: a named code must be one of theirs', /p_code is null or c\.code = public\.referral_normalise\(p_code\)/.test(owned));
  check('owned code: several codes → the oldest, deterministically', /order by c\.created_at, c\.code\s+limit 1/.test(owned));
  check('owned code: attributions are NOT ownership', !/referral_attributions/.test(owned));
  const pget = fnBody('my_partner_skin_get');
  check('partner get: uid from auth.uid(), never a parameter', /v_uid\s+uuid := \(select auth\.uid\(\)\)/.test(pget) && /my_partner_owned_code\(v_uid,/.test(pget));
  check('partner get: not a partner → NULL', /if v_code is null then\s+return null;/.test(pget));
  check('partner get: a driver COUNT, not who', /'drivers', \(select count\(\*\) from public\.referral_attributions a/.test(pget));
  const psave = fnBody('my_partner_skin_save');
  check('partner save: uid from auth.uid()', /v_uid\s+uuid := \(select auth\.uid\(\)\)/.test(psave) && /my_partner_owned_code\(v_uid,/.test(psave));
  check('partner save: refuses a non-partner', /if v_code is null then\s+return json_build_object\('ok', false, 'error', 'Only a partner can design a skin\.'\)/.test(psave));
  check('partner save: the same checks as the admin save', /partner_skin_problem\(p_skin, v_logo\)/.test(psave) && /partner_skin_problem\(p_skin, v_logo\)/.test(fnBody('admin_partner_skin_save')));
  check('partner save: writes updated_by = the caller', /values \(v_code, p_skin, v_logo, now\(\), v_uid\)/.test(psave) && /updated_by = excluded\.updated_by/.test(psave));
  check('partner save: only into THEIR code (v_code from the ownership helper)', !/p_code\s*,\s*p_skin/.test(psave) && /insert into public\.partner_skins \(code, skin, logo, updated_at, updated_by\)\s+values \(v_code/.test(psave));
  const prob = fnBody('partner_skin_problem');
  check('checks: object, size, version, logo format', /jsonb_typeof\(p_skin\) <> 'object'/.test(prob) && /octet_length\(p_skin::text\) > 8192/.test(prob) && /<> '1'/.test(prob) && /length\(p_logo\) > 200000/.test(prob) && /data:image\/\(png\|jpeg\|webp\);base64/.test(prob));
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
  check('the payload resolves through the allowed list (or a partner draft)', /partnerSkins\.effective\(s\.overlaySkin\)/.test(main));
  check('skins:select only accepts an allowed skin', /partnerSkins\.resolve\(want\) \? want : 'apex'/.test(main));
  for (const ch of ['skins:state', 'skins:select', 'skins:refresh', 'skins:draft', 'skins:saveMine', 'admin:skinList', 'admin:skinGet', 'admin:skinSave', 'admin:skinDelete']) {
    check(`main handles ${ch}`, main.includes(`ipcMain.handle('${ch}'`));
    check(`preload exposes ${ch}`, preload.includes(`'${ch}'`));
  }
  check('sign-in, sign-out and delete-account re-check the skins', (main.match(/partnerSkins\.onAuthChanged\(\)/g) || []).length === 3);
  check('the panel loads the shared skin model before the picker', panel.indexOf('../../overlay/js/skin.js') > 0 && panel.indexOf('../../overlay/js/skin.js') < panel.indexOf('<script src="partner-skins.js"'));
  check('the picker has a slot in Appearance', panel.includes('id="skin-pick-slot"'));
  check('the admin editor never uses window.prompt', !/window\.prompt|\bprompt\(/.test(read('electron/control-panel/partner-skins.js')));

  /* ------------------------- 7. the partner's designer ------------------------- */

  console.log('\nThe partner designs their own skin');

  // Pure: the design state.
  const mineBody = { code: 'CRAIG', codes: ['CRAIG', 'CRAIG2'], skin: { ...Skin.SAMPLES.bold, name: 'Craig', logo: { placement: 'tables' } }, logo: PNG, drivers: 14, updatedAt: 'x' };
  const mine = PS.parseMine(mineBody);
  check('parseMine: code, codes, drivers', mine && mine.code === 'CRAIG' && mine.codes.join() === 'CRAIG,CRAIG2' && mine.drivers === 14);
  check('parseMine: skin without its logo, logo + placement beside it', mine.skin && mine.skin.logo === null && mine.logo === PNG && mine.placement === 'tables');
  check('parseMine: not a partner (null) → null', PS.parseMine(null) === null && PS.parseMine({}) === null && PS.parseMine({ code: 'bad code' }) === null);
  check('parseMine: partner with nothing saved yet', (() => { const m = PS.parseMine({ code: 'CRAIG', skin: null, drivers: 0 }); return m && m.skin === null && m.logo === null; })());
  check('parseMine: a bad logo is dropped', PS.parseMine({ ...mineBody, logo: 'data:image/svg+xml;base64,PHN2Zz4=' }).logo === null);
  check('parseMine: a silly driver count is clamped', PS.parseMine({ ...mineBody, drivers: -3 }).drivers === 0 && PS.parseMine({ ...mineBody, drivers: 'x' }).drivers === 0);
  check('mineForUser: only for the account that cached it', PS.mineForUser({ userId: 'u-1', mine: mineBody }, 'u-1').code === 'CRAIG' && PS.mineForUser({ userId: 'u-1', mine: mineBody }, 'u-2') === null);
  const draftN = Skin.normalizeSkin(Skin.SAMPLES.clean, { id: 'CRAIG' });
  check('effective: a partner draft wins over the chosen skin', PS.effectiveSkin('YCREW', allowed, draftN, mine) === draftN);
  check('effective: no partner → the draft is ignored', PS.effectiveSkin('YCREW', allowed, draftN, null) === allowed[1].skin);
  check('effective: no draft → the chosen skin', PS.effectiveSkin('YCREW', allowed, null, mine) === allowed[1].skin);

  // The service: a partner and then a driver.
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-skins-'));
    let me = { id: 'p-1' };
    let mineAnswer = { ok: true, body: { code: 'CRAIG', codes: ['CRAIG'], skin: null, logo: null, drivers: 3 } };
    const calls = [];
    const auth2 = {
      stateForUi: () => ({ signedIn: !!me, user: me }),
      rpc: async (fn, args) => {
        calls.push([fn, args]);
        if (fn === 'my_partner_skins') return { ok: true, body: [] };
        if (fn === 'my_partner_skin_get') return mineAnswer;
        if (fn === 'my_partner_skin_save') {
          mineAnswer = { ok: true, body: { code: 'CRAIG', codes: ['CRAIG'], skin: args.p_skin, logo: args.p_logo, drivers: 3 } };
          return { ok: true, body: { ok: true, code: 'CRAIG' } };
        }
        return { ok: false };
      },
    };
    PS.init({ auth: auth2, userDataDir: dir2, onChange: () => {} });
    await PS.refresh();
    check('a partner gets a design state', PS.designState().partner === true && PS.designState().code === 'CRAIG' && PS.designState().drivers === 3);
    check('…and it is cached for an offline start', JSON.parse(fs.readFileSync(path.join(dir2, 'partner-skins.json'), 'utf8')).mine.code === 'CRAIG');
    check('draft accepted from a partner', PS.setDraft(Skin.SAMPLES.clean) === true && PS.hasDraft());
    check('…and the overlays get it (draft ahead of the choice)', PS.effective('apex') && PS.effective('apex').colors.accent === Skin.SAMPLES.clean.colors.accent);
    check('…stamped with the partner code', PS.effective('apex').id === 'CRAIG');
    check('an unreadable draft is refused', PS.setDraft({ v: 9 }) === false);
    check('revert: clearDraft goes back to the chosen skin (Apex here)', PS.clearDraft() === true && PS.effective('apex') === null && !PS.hasDraft());
    check('clearDraft with nothing to clear says so', PS.clearDraft() === false);
    const saveRes = await PS.saveMine({ skin: { ...Skin.SAMPLES.bold, name: 'Craig Racing' }, logo: PNG, placement: 'header-right', code: 'NOTMINE' });
    const saveCall = calls.find((c) => c[0] === 'my_partner_skin_save');
    check('publish goes to my_partner_skin_save', saveRes.ok && !!saveCall);
    check('…only for a code this partner owns (a foreign one → their own)', saveCall && saveCall[1].p_code === 'CRAIG');
    check('…the stored skin carries the placement, the logo goes in p_logo', saveCall && saveCall[1].p_skin.logo.placement === 'header-right' && saveCall[1].p_logo === PNG && !('id' in saveCall[1].p_skin));
    check('…and the design state is re-read after', PS.designState().skin && PS.designState().skin.name === 'Craig Racing');
    check('an SVG logo is refused before it leaves', (await PS.saveMine({ skin: Skin.SAMPLES.bold, logo: 'data:image/svg+xml;base64,PHN2Zz4=', placement: 'header-right' })).ok === false);
    PS.setDraft(Skin.SAMPLES.clean);
    me = { id: 'd-9' };
    mineAnswer = { ok: true, body: null };
    PS.onAuthChanged();
    check('another account signing in drops the draft at once', !PS.hasDraft());
    await PS.refresh();
    check('a driver (not a partner) has no design state', PS.designState().partner === false);
    check('…and a draft from them is refused', PS.setDraft(Skin.SAMPLES.bold) === false && PS.effective('apex') === null);
    check('a driver cannot publish either', (await PS.saveMine({ skin: Skin.SAMPLES.bold })).ok === false);
    me = null;
    PS.onAuthChanged();
    await PS.refresh();
    fs.rmSync(dir2, { recursive: true, force: true });
  }

  // The designer page's pure logic, in a vm (no DOM: the file exports _pure).
  {
    const vm = require('vm');
    const sandbox = { window: { ApexSkin: Skin }, module: {}, console };
    vm.createContext(sandbox);
    vm.runInContext(read('electron/control-panel/skin-designer.js'), sandbox);
    const D = sandbox.window.ApexSkinDesigner && sandbox.window.ApexSkinDesigner._pure;
    check('designer: loads without a DOM and exposes its pure logic', !!D && typeof D.setFriendly === 'function');
    check('whoSees: 0 / 1 / N drivers in plain words',
      /every driver who joins/.test(D.whoSees(0)) && D.whoSees(1) === 'You and the 1 driver who joined with your code can pick it in Look.' && D.whoSees(14).startsWith('You and the 14 drivers'));
    const w0 = D.workFrom({ code: 'CRAIG', skin: null });
    check('nothing saved → starts from Bold, named after the code', w0.preset === 'bold' && w0.skin.colors.accent === '#ffd400' && w0.skin.name === 'CRAIG');
    const wSaved = D.workFrom({ code: 'CRAIG', skin: { ...Skin.SAMPLES.clean, name: 'Mine' }, logo: PNG, placement: 'tables' });
    check('saved → its look, logo and placement', wSaved.skin.name === 'Mine' && wSaved.logo === PNG && wSaved.placement === 'tables' && wSaved.manual.length === 0);
    const w1 = D.setFriendly(w0, 'accent', '#ff2d87');
    check('friendly Accent → the header bar follows (bold = bar header)', w1.skin.colors.accent === '#ff2d87' && w1.skin.colors.headerBg === '#ff2d87');
    check('…its text flips to stay readable', Skin.contrast(w1.skin.colors.headerText, '#ff2d87') >= 4.5 || w1.skin.colors.headerText === Skin.bestTextOn('#ff2d87'));
    const w2 = D.setFriendly(w0, 'text', '#00ff00');
    check('friendly Text → quiet text derived from it', w2.skin.colors.textDim !== w0.skin.colors.textDim && w2.skin.colors.text === '#00ff00');
    const w3 = D.setManual(w0, 'headerText', '#123456');
    check('Advanced colour → set by hand and remembered', w3.skin.colors.headerText === '#123456' && w3.manual.includes('headerText'));
    const w4 = D.setFriendly(w3, 'accent', '#00aaff');
    check('…and kept when a friendly colour changes', w4.skin.colors.headerText === '#123456' && w4.skin.colors.headerBg === '#00aaff');
    const w5 = D.allAutomatic(w4);
    check('Back to automatic → follows the friendly colours again', w5.manual.length === 0 && w5.skin.colors.headerText === Skin.bestTextOn('#00aaff'));
    const w6 = D.setHeaderStyle(w0, 'label');
    check('header style label → header on the background', w6.skin.headers.style === 'label' && w6.skin.colors.headerBg === w6.skin.colors.panelBg);
    const w7 = D.applyPreset(w4, 'clean');
    check('preset → its exact look; name and logo kept; nothing "by hand"', w7.skin.colors.panelBg === '#ffffff' && w7.skin.name === w4.skin.name && w7.manual.length === 0 && w7.preset === 'clean');
    check('dirty: any change moves the fingerprint, undoing restores it', D.fingerprint(w0) !== D.fingerprint(w1) && D.fingerprint(w0) === D.fingerprint(D.workFrom({ code: 'CRAIG', skin: null })));
    check('dirty: a logo change counts', D.fingerprint(w0) !== D.fingerprint({ ...w0, logo: PNG }));
    const ds = D.draftSkin({ ...w0, logo: PNG, placement: 'header-right' });
    check('the preview / live draft carries the logo', ds && ds.logo && ds.logo.data === PNG);
    check('…and none when placement is Hidden', D.draftSkin({ ...w0, logo: PNG, placement: 'none' }).logo === null);
    check('presets: Apex, Bold and Clean all validate and read well', ['apex', 'bold', 'clean'].every((k) => Skin.normalizeSkin(Skin.PRESETS[k]) && Skin.warnings(Skin.PRESETS[k]).length === 0));
  }

  // Wiring: partner-only, guard, revert.
  {
    const des = read('electron/control-panel/skin-designer.js');
    const cp = read('electron/control-panel/control-panel.js');
    const css = read('electron/control-panel/skin-designer.css');
    check('card: no trace unless a partner (slot emptied)', /if \(!isPartner\(\)\) \{\s*\/\/ No trace[^\n]*\n\s*slot\.textContent = '';/.test(des));
    check('page: never built for a non-partner', /async function open\(\) \{\s*if \(!isPartner\(\) \|\| d\) return;/.test(des));
    check('partnership ends mid-edit → the page closes', /if \(!isPartner\(\) && d\) \{[\s\S]{0,120}close\(\);/.test(des));
    check('the card has a slot in Settings ▸ Display', /data-settingspane="display">[\s\S]{0,300}id="skin-design-slot"/.test(panel));
    check('the page lives inside the Settings view', /data-view="settings">\s*<div class="wrap">[\s\S]{0,400}id="skin-designer"/.test(panel));
    check('while designing, the rest of Settings is hidden', css.includes('.view[data-view="settings"][data-designing="true"] .wrap > :not(#skin-designer)'));
    check('scripts: skin.js → partner-skins.js → skin-designer.js', panel.indexOf('../../overlay/js/skin.js') < panel.indexOf('<script src="partner-skins.js"') && panel.indexOf('<script src="partner-skins.js"') < panel.indexOf('<script src="skin-designer.js"'));
    check('guard: a tab change asks first (showView → leave)', /window\.ApexSkinDesigner\?\.isOpen\?\.\(\)[\s\S]{0,80}if \(!window\.ApexSkinDesigner\.leave\(\(\) => showView\(name\)\)\) return;/.test(cp));
    check('guard: the back link asks first', /back\.addEventListener\('click', \(\) => void leave\(/.test(des));
    const desCode = des.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    check('guard: an in-app confirm, never window.prompt / confirm', /root\.apexConfirm/.test(desCode) && !/window\.prompt|\bprompt\(|window\.confirm/.test(desCode));
    check('guard: only when something changed', /if \(!dirty\(\)\) \{\s*close\(\);\s*return true;/.test(des));
    check('revert: leaving the page drops the draft', /if \(was\.live && api\.skins && typeof api\.skins\.draft === 'function'\) void api\.skins\.draft\(null\);/.test(des));
    check('revert: switching "Show on my overlays" off drops it', /else void api\.skins\.draft\(null\);/.test(des));
    check('revert: a panel reload / page change drops it (main)', /webContents\.on\('did-navigate', \(\) => \{\s*if \(partnerSkins\.clearDraft\(\)\) applyAppearance\(\);/.test(main));
    check('publish selects the partner\'s skin for themselves', /partnerSkins\.resolve\(res\.code\) \? res\.code : current\.overlaySkin/.test(main));
    check('the status feed reaches the designer (preview needs the server)', /window\.ApexSkinDesigner\?\.status\?\.\(status\)/.test(cp));
    check('the logo downscale is shared with the admin editor', /readLogo \}/.test(read('electron/control-panel/partner-skins.js')) && /ApexPartnerSkins\.readLogo/.test(des));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
