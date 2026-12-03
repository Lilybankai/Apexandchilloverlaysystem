/**
 * electron/wheel-profiles.js — named force-feedback profiles, one per game.
 * -----------------------------------------------------------------------------
 * MyFFB keeps ONE set of settings (myffb.ini). A driver who tunes for iRacing
 * one night and for LMU the next overwrote the first tune with the second
 * (Carl, 2026-12-03). A profile is a named copy of the FEEL settings, tagged
 * with the game it belongs to; Apex keeps them in its own settings under
 * `wheel.profiles` and pushes one to MyFFB with ordinary `set` messages.
 *
 * Rules:
 *   - Only feel settings travel. The wheel itself (which device, vJoy id and
 *     passthrough), the calibrated direction (dirSign, invert) and the learned
 *     iRacing torque sign are this PC's hardware facts, not a tune: loading a
 *     profile must never undo a calibration.
 *   - The profile in use follows the driver's changes (wheel.js captures each
 *     `set`), so there is no Save to forget.
 *   - When a game starts, the profile tagged for it loads. If none is, the one
 *     in use is put down if it belongs to the other game, so LMU tweaks can
 *     never land in the iRacing profile again.
 *
 * Pure: no Electron, no IO. scripts/test-wheel-profiles.js drives it.
 */

'use strict';

/** Settings that are this PC's hardware, never part of a profile. */
const HARDWARE_KEYS = Object.freeze(
  new Set(['dirSign', 'invert', 'irTorqueSign', 'deviceGuid', 'deviceMatch', 'vjoyId', 'vjoyPassthrough']),
);

const GAMES = Object.freeze(['lmu', 'iracing']);
const MAX_PROFILES = 24;
const MAX_NAME = 40;

/** The keys a profile carries: every setting MyFFB has, less the hardware. */
function profileKeys(specs) {
  return Object.keys(specs).filter((k) => !HARDWARE_KEYS.has(k));
}

function cleanName(name) {
  if (typeof name !== 'string') return '';
  return name
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME);
}

function cleanGame(game) {
  return GAMES.includes(game) ? game : null;
}

/** A profile's values, every one checked by `validate` (wheel.js validateSetting). */
function cleanValues(values, specs, validate) {
  const out = {};
  if (!values || typeof values !== 'object') return out;
  for (const key of profileKeys(specs)) {
    if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
    try {
      out[key] = validate(key, values[key]);
    } catch {
      /* a bad value is dropped, not trusted */
    }
  }
  return out;
}

/**
 * The stored `wheel.profiles` block, normalised. Unknown fields go; a profile
 * without an id or name goes; duplicates by id keep the first.
 *
 *   { list: [{ id, name, game: 'lmu'|'iracing'|null, values, updatedAt }],
 *     active: id|null,            // the one in use, edits land here
 *     byGame: { lmu?: id, iracing?: id } }  // last chosen per game
 */
function normalizeProfiles(stored, specs, validate) {
  const src = stored && typeof stored === 'object' ? stored : {};
  const list = [];
  const seen = new Set();
  for (const p of Array.isArray(src.list) ? src.list : []) {
    if (!p || typeof p !== 'object') continue;
    const id = typeof p.id === 'string' && /^[a-z0-9-]{4,40}$/i.test(p.id) ? p.id : null;
    const name = cleanName(p.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    list.push({
      id,
      name,
      game: cleanGame(p.game),
      values: cleanValues(p.values, specs, validate),
      updatedAt: Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
    });
    if (list.length >= MAX_PROFILES) break;
  }
  const has = (id) => typeof id === 'string' && seen.has(id);
  const byGame = {};
  const bg = src.byGame && typeof src.byGame === 'object' ? src.byGame : {};
  for (const g of GAMES) if (has(bg[g])) byGame[g] = bg[g];
  return { list, active: has(src.active) ? src.active : null, byGame };
}

/** What a profile would hold if made from MyFFB's settings right now. */
function valuesFrom(settings, specs, validate) {
  return cleanValues(settings, specs, validate);
}

/**
 * The profile that should load when `game` starts, or null. The one last
 * chosen in that game wins while it is still tagged for it; otherwise the
 * most recently changed profile tagged for it.
 */
function profileForGame(profiles, game) {
  if (!profiles || !cleanGame(game)) return null;
  const tagged = profiles.list.filter((p) => p.game === game);
  if (!tagged.length) return null;
  const last = tagged.find((p) => p.id === profiles.byGame[game]);
  if (last) return last;
  return tagged.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

/**
 * The `set` messages that put `values` on MyFFB. When `current` is MyFFB's
 * own settings from this run, only the differences go (a re-load of the
 * profile already in use sends nothing); without it, everything goes.
 */
function setsFor(values, current) {
  const out = [];
  for (const [key, value] of Object.entries(values || {})) {
    if (current && typeof current === 'object' && sameValue(current[key], value)) continue;
    out.push({ type: 'set', key, value });
  }
  return out;
}

function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  return a === b;
}

/** A new id: time + randomness, no Electron or crypto needed. */
function newId(now = Date.now(), rand = Math.random) {
  return `p-${now.toString(36)}-${Math.floor(rand() * 0xffffff).toString(36)}`;
}

/** What the tab is shown: the list without values (they never leave main). */
function publicView(profiles, lastLoaded) {
  const p = profiles || { list: [], active: null, byGame: {} };
  return {
    list: p.list.map(({ id, name, game, updatedAt }) => ({ id, name, game, updatedAt })),
    active: p.active,
    byGame: { ...p.byGame },
    lastLoaded: lastLoaded || null,
    max: MAX_PROFILES,
  };
}

module.exports = {
  HARDWARE_KEYS,
  GAMES,
  MAX_PROFILES,
  MAX_NAME,
  profileKeys,
  cleanName,
  cleanGame,
  normalizeProfiles,
  valuesFrom,
  profileForGame,
  setsFor,
  newId,
  publicView,
};
