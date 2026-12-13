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
 * The pure parts (parseRpc, resolveSkin, pickerState, cacheForUser,
 * forOverlay) are exported for scripts/test-partner-skins.js.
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

function writeCache(userId, list) {
  const p = cachePath();
  if (!p) return;
  try {
    if (!userId || !list.length) {
      fs.rmSync(p, { force: true });
      return;
    }
    const body = {
      userId,
      savedAt: new Date().toISOString(),
      skins: list.map((a) => ({ id: a.id, own: a.own, updatedAt: a.updatedAt, skin: a.skin })),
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

function setList(list, userId) {
  const before = JSON.stringify(allowedList);
  allowedList = list;
  cacheUser = userId;
  if (JSON.stringify(list) !== before) {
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
  setList(cacheForUser(readCache(), uid), uid);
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
      setList([], '');
      return { ok: true, skins: [] };
    }
    if (cacheUser && cacheUser !== uid) setList([], uid);
    const res = await auth.rpc('my_partner_skins', {});
    if (!res || !res.ok) {
      return { ok: false, error: (res && res.error) || 'Unavailable.' };
    }
    const list = parseRpc(res.body);
    setList(list, uid);
    writeCache(uid, list);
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
  if (uid !== cacheUser) setList(cacheForUser(readCache(), uid), uid);
  if (!uid) writeCache('', []);
  void refresh();
}

function allowed() {
  return allowedList;
}

module.exports = {
  APEX_ID,
  REFRESH_MS,
  init,
  refresh,
  onAuthChanged,
  allowed,
  resolve: (selectedId) => resolveSkin(selectedId, allowedList),
  picker: (selectedId) => pickerState(selectedId, allowedList),
  // pure, for tests
  parseRpc,
  resolveSkin,
  pickerState,
  cacheForUser,
  forOverlay,
};
