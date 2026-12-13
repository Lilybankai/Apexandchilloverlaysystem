/**
 * electron/partner-skins.js — which partner skins this driver may use.
 * -----------------------------------------------------------------------------
 * A partner skin is a small file of colours, font, corners and a logo (see
 * overlay/js/skin.js for the format). Who may use one is decided by the cloud,
 * not here: `my_partner_skins()` (migration 0052) returns the skins of
 *
 *   - the partner code this account OWNS (an approved, active partner), and
 *   - the partner code this account REDEEMED (a driver who joined with it),
 *
 * and nothing else. This module fetches that list after sign-in and on a slow
 * refresh, validates every skin through the same normaliser the overlays use,
 * caches the result to disk so the look survives an offline start, and answers
 * "which skin does the overlay get" — the chosen one if it is still allowed,
 * otherwise Apex. A skin that has been taken away (code turned off, the skin
 * deleted, a different account signed in) is never applied from a stale cache.
 *
 * THE PARTNER'S OWN DESIGN. An account that owns an active partner code may
 * also DESIGN that code's skin (Settings ▸ Your overlay skin). my_partner_skin_get()
 * says whether this account is a partner (null for everyone else — no designer
 * UI at all) and hands back the saved skin; my_partner_skin_save() publishes.
 * While the designer is open the partner may try a DRAFT on their own live
 * overlays: setDraft() puts it ahead of the chosen skin for this PC only, and
 * clearDraft() (switch off, leave the page, sign out) goes back to the choice.
 * A draft is never accepted from an account that is not a partner.
 *
 * The pure parts (parseRpc, resolveSkin, pickerState, cacheForUser, forOverlay,
 * parseMine, mineForUser, effectiveSkin) are exported for
 * scripts/test-partner-skins.js.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const Skin = require('../overlay/js/skin.js');

/** Re-ask the cloud this often while the app is open. Skins change rarely. */
const REFRESH_MS = 6 * 60 * 60 * 1000;
/** The disk cache, in userData. */
const CACHE_FILE = 'partner-skins.json';
/** The Apex look's id in the picker and in settings. */
const APEX_ID = 'apex';

/* -------------------------------------------------------------------------- */
/*  Pure helpers                                                              */
/* -------------------------------------------------------------------------- */

/** A partner code as the cloud stores it, or '' if it is not one. */
function codeOf(v) {
  return typeof v === 'string' && /^[A-Z0-9]{3,24}$/.test(v) ? v : '';
}

/**
 * The RPC's answer → the allowed skins, validated. Rows that fail validation
 * are dropped (never "fixed" into something the partner did not design), and a
 * code appears at most once. Accepts the array itself or `{ skins: [...] }`.
 *
 * Each row: `{ code, skin, logo, updatedAt }` — `logo` is the data URL kept in
 * its own column so it can be capped separately (see migration 0052).
 */
function parseRpc(body) {
  const rows = Array.isArray(body) ? body : body && Array.isArray(body.skins) ? body.skins : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = codeOf(row.code);
    if (!id || seen.has(id)) continue;
    const raw = row.skin && typeof row.skin === 'object' ? { ...row.skin } : null;
    if (!raw) continue;
    if (typeof row.logo === 'string' && row.logo) {
      raw.logo = { ...(raw.logo && typeof raw.logo === 'object' ? raw.logo : {}), data: row.logo };
    }
    const skin = Skin.normalizeSkin(raw, { id });
    if (!skin) continue;
    seen.add(id);
    out.push({
      id,
      name: skin.name,
      // Why this driver has it — the partner's own code, or one they redeemed.
      // Only ever used for the picker's wording.
      own: row.own === true,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
      skin,
    });
  }
  return out;
}

/**
 * The skin the overlays get: the chosen one if it is in the allowed list,
 * otherwise null (= Apex). This is the whole "may I use it" rule on the app
 * side — anything not handed to us by my_partner_skins() is not applied.
 */
function resolveSkin(selectedId, allowed) {
  if (!selectedId || selectedId === APEX_ID || !Array.isArray(allowed)) return null;
  const hit = allowed.find((a) => a && a.id === selectedId);
  return hit ? hit.skin : null;
}

/**
 * What the Look picker shows. Hidden (show:false) unless at least one partner
 * skin is allowed — everyone else sees no skin UI at all. `selected` is what is
 * actually in force, so a skin that was taken away reads as Apex.
 */
function pickerState(selectedId, allowed) {
  const list = Array.isArray(allowed) ? allowed : [];
  const inForce = resolveSkin(selectedId, list) ? selectedId : APEX_ID;
  return {
    show: list.length > 0,
    selected: inForce,
    options: [
      { id: APEX_ID, name: 'Apex', accent: Skin.APEX.accent },
      ...list.map((a) => ({ id: a.id, name: a.name, accent: a.skin.colors.accent, own: !!a.own })),
    ],
  };
}

/**
 * The cached list, but only for the account that wrote it. A different user
 * (or nobody) signed in gets nothing — a partner's skin must not survive on a
 * shared PC for the next person who signs in.
 */
function cacheForUser(cache, userId) {
  if (!cache || typeof cache !== 'object' || !userId || cache.userId !== userId) return [];
  // Re-validated on the way in: the file is on disk and anything can edit it.
  return parseRpc(
    (Array.isArray(cache.skins) ? cache.skins : []).map((s) => ({
      code: s && s.id,
      skin: s && s.skin,
      own: s && s.own,
      updatedAt: s && s.updatedAt,
    })),
  );
}

/**
 * The skin as the overlays receive it: the logo's data URL swapped for the
 * app's own `/skin/logo?v=…` route (the server holds the bytes), or dropped
 * when there is no URL for it. The appearance channel is polled once a second
 * by every OBS source; an image does not belong in it.
 */
function forOverlay(skin, logoUrl) {
  if (!skin) return null;
  const out = { ...skin, colors: { ...skin.colors }, names: { ...skin.names }, headers: { ...skin.headers } };
  if (skin.logo && logoUrl && Skin.LOGO_URL_RE.test(logoUrl)) {
    out.logo = { placement: skin.logo.placement, url: logoUrl };
  } else {
    out.logo = null;
  }
  return out;
}

/**
 * my_partner_skin_get()'s answer → this partner's design state, or null when the
 * account is not a partner (the RPC returns null) or the answer is unreadable.
 *
 * `{ code, codes, skin, logo, placement, drivers, updatedAt }` — `skin` is the
 * normalised saved skin WITHOUT its logo (null until one is saved), `logo` the
 * data URL or null, `placement` where the logo goes, `drivers` how many
 * accounts joined with the code (a count only).
 */
function parseMine(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const code = codeOf(body.code);
  if (!code) return null;
  const codes = (Array.isArray(body.codes) ? body.codes : []).map(codeOf).filter(Boolean);
  if (!codes.includes(code)) codes.unshift(code);
  let skin = null;
  let placement = 'header-right';
  if (body.skin && typeof body.skin === 'object') {
    const n = Skin.normalizeSkin({ ...body.skin, logo: null }, { id: code });
    if (n) skin = n;
    const p = body.skin.logo && body.skin.logo.placement;
    if (Skin.PLACEMENTS.includes(p)) placement = p;
  }
  const logo =
    typeof body.logo === 'string' && body.logo.length <= Skin.MAX_LOGO_CHARS && Skin.LOGO_DATA_RE.test(body.logo)
      ? body.logo
      : null;
  const drivers = Number.isFinite(Number(body.drivers)) ? Math.max(0, Math.floor(Number(body.drivers))) : 0;
  return {
    code,
    codes,
    skin,
    logo,
    placement: logo ? placement : skin ? placement : 'header-right',
    drivers,
    updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : '',
  };
}

/** The cached design state, only for the account that wrote it. */
function mineForUser(cache, userId) {
  if (!cache || typeof cache !== 'object' || !userId || cache.userId !== userId) return null;
  return parseMine(cache.mine);
}

/**
 * The skin the overlays get, draft included: a partner's draft (designer open,
 * "Show on my overlays while I edit" on) wins over the chosen skin; otherwise
 * the chosen skin if allowed; otherwise null (Apex). A draft only counts while
 * this account is a partner (`mine` non-null).
 */
function effectiveSkin(selectedId, allowed, draft, mine) {
  if (draft && mine) return draft;
  return resolveSkin(selectedId, allowed);
}

/* -------------------------------------------------------------------------- */
/*  Service                                                                   */
/* -------------------------------------------------------------------------- */

let auth = null;
let dir = '';
let onChange = () => {};
let allowedList = [];
let cacheUser = '';
let timer = null;
let inflight = null;
/** This account's partner design state (parseMine), or null: not a partner. */
let mineState = null;
/** The partner's unsaved draft on their own overlays, or null. */
let draftSkin = null;

function cachePath() {
  return dir ? path.join(dir, CACHE_FILE) : '';
}

function readCache() {
  const p = cachePath();
  if (!p) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(userId, list, mine) {
  const p = cachePath();
  if (!p) return;
  try {
    if (!userId || (!list.length && !mine)) {
      fs.rmSync(p, { force: true });
      return;
    }
    const body = {
      userId,
      savedAt: new Date().toISOString(),
      skins: list.map((a) => ({ id: a.id, own: a.own, updatedAt: a.updatedAt, skin: a.skin })),
      mine: mine
        ? {
            code: mine.code,
            codes: mine.codes,
            skin: mine.skin ? { ...mine.skin, logo: { placement: mine.placement } } : null,
            logo: mine.logo,
            drivers: mine.drivers,
            updatedAt: mine.updatedAt,
          }
        : null,
    };
    fs.writeFileSync(p, JSON.stringify(body), 'utf8');
  } catch (err) {
    console.error('[skins] cache write failed:', err.message);
  }
}

function currentUserId() {
  try {
    const st = auth && auth.stateForUi();
    return st && st.user && st.user.id ? st.user.id : '';
  } catch {
    return '';
  }
}

function setList(list, userId, mine) {
  const before = JSON.stringify([allowedList, mineState, !!draftSkin]);
  allowedList = list;
  cacheUser = userId;
  if (mine !== undefined) mineState = mine;
  // No longer a partner (or someone else signed in): no draft either.
  if (!mineState) draftSkin = null;
  if (JSON.stringify([list, mineState, !!draftSkin]) !== before) {
    try {
      onChange(allowedList);
    } catch {
      /* a listener must never break the service */
    }
  }
}

/**
 * Start: adopt the disk cache for the signed-in account (so the skin is there
 * on an offline launch), then ask the cloud, then keep asking every few hours.
 */
function init(opts) {
  auth = opts.auth;
  dir = opts.userDataDir || '';
  onChange = typeof opts.onChange === 'function' ? opts.onChange : () => {};
  const uid = currentUserId();
  const cache = readCache();
  draftSkin = null;
  setList(cacheForUser(cache, uid), uid, mineForUser(cache, uid));
  void refresh();
  if (timer) clearInterval(timer);
  timer = setInterval(() => void refresh(), REFRESH_MS);
  if (timer.unref) timer.unref();
}

/**
 * Ask the cloud. A network failure keeps what we have (the cache is the whole
 * point of offline use); a clear answer — including "none" — replaces it.
 */
async function refresh() {
  if (!auth) return { ok: false, error: 'not started' };
  if (inflight) return inflight;
  inflight = (async () => {
    const uid = currentUserId();
    if (!uid) {
      setList([], '', null);
      return { ok: true, skins: [] };
    }
    if (cacheUser && cacheUser !== uid) setList([], uid, null);
    const [res, mineRes] = await Promise.all([
      auth.rpc('my_partner_skins', {}),
      auth.rpc('my_partner_skin_get', {}),
    ]);
    if (!res || !res.ok) {
      return { ok: false, error: (res && res.error) || 'Unavailable.' };
    }
    const list = parseRpc(res.body);
    // The design state only changes on a clear answer; a failed call (offline,
    // or a cloud without the function yet) keeps what we had.
    const mine = mineRes && mineRes.ok ? parseMine(mineRes.body) : mineState;
    setList(list, uid, mine);
    writeCache(uid, list, mine);
    return { ok: true, skins: list };
  })();
  try {
    return await inflight;
  } finally {
    inflight = null;
  }
}

/** Sign-in / sign-out: forget the old account's skins at once, then re-ask. */
function onAuthChanged() {
  const uid = currentUserId();
  if (uid !== cacheUser) {
    draftSkin = null;
    const cache = readCache();
    setList(cacheForUser(cache, uid), uid, mineForUser(cache, uid));
  }
  if (!uid) writeCache('', [], null);
  void refresh();
}

function allowed() {
  return allowedList;
}

/** The partner's design state for the panel: { partner:false } for everyone else. */
function designState() {
  if (!mineState) return { partner: false };
  return { partner: true, ...mineState };
}

/**
 * Try a draft on this partner's own overlays. Returns false (and sets nothing)
 * when the account is not a partner or the draft cannot be read.
 */
function setDraft(raw) {
  if (!mineState) return false;
  const s = Skin.normalizeSkin(raw, { id: mineState.code });
  if (!s) return false;
  draftSkin = s;
  return true;
}

/** Back to the chosen skin. True when there was a draft to drop. */
function clearDraft() {
  const had = !!draftSkin;
  draftSkin = null;
  return had;
}

/**
 * Publish the partner's skin. `payload` = { skin, logo, placement, code? }.
 * Validated with the overlays' normaliser first; the cloud checks ownership
 * and the limits again (my_partner_skin_save).
 */
async function saveMine(payload) {
  if (!auth) return { ok: false, error: 'not started' };
  if (!mineState) return { ok: false, error: 'Only a partner can design a skin.' };
  const p = payload || {};
  const placement = Skin.PLACEMENTS.includes(p.placement) ? p.placement : 'header-right';
  const logo = placement !== 'none' && typeof p.logo === 'string' && p.logo ? p.logo : null;
  const code = codeOf(p.code) && mineState.codes.includes(p.code) ? p.code : mineState.code;
  const skin = Skin.normalizeSkin({ ...(p.skin || {}), logo: logo ? { placement, data: logo } : null }, { id: code });
  if (!skin) return { ok: false, error: 'That skin could not be read.' };
  if (logo && !skin.logo) return { ok: false, error: 'The logo must be a PNG, JPEG or WebP under 150 KB.' };
  const stored = { ...skin, logo: { placement: skin.logo ? placement : 'none' } };
  delete stored.id;
  const res = await auth.rpc('my_partner_skin_save', {
    p_skin: stored,
    p_logo: skin.logo ? skin.logo.data : null,
    p_code: code,
  });
  if (!res || !res.ok) return { ok: false, signedOut: !!(res && res.signedOut), error: (res && res.error) || 'Could not save it.' };
  const b = res.body || {};
  if (!b.ok) return { ok: false, error: b.error || 'Could not save it.' };
  await refresh();
  return { ok: true, code: codeOf(b.code) || code };
}

module.exports = {
  APEX_ID,
  REFRESH_MS,
  init,
  refresh,
  onAuthChanged,
  allowed,
  resolve: (selectedId) => resolveSkin(selectedId, allowedList),
  effective: (selectedId) => effectiveSkin(selectedId, allowedList, draftSkin, mineState),
  picker: (selectedId) => pickerState(selectedId, allowedList),
  designState,
  setDraft,
  clearDraft,
  hasDraft: () => !!draftSkin,
  saveMine,
  parseMine,
  mineForUser,
  effectiveSkin,
  // pure, for tests
  parseRpc,
  resolveSkin,
  pickerState,
  cacheForUser,
  forOverlay,
};
