'use strict';
/**
 * Wheel/controller button bindings — one action, any number of buttons.
 *
 * A driver with two rims (a GT wheel and a Formula-style one, say) wants the
 * same job on both without rebinding every time the rim changes: pressing the
 * Classic dash page button on EITHER should cycle the page. So every direction
 * of an action holds a list of {device, button} pairs and any one of them
 * fires it.
 *
 * ## On-disk shape (and why it is not a plain array)
 *
 *   { [actionId]: {
 *       inc?:  {device, button},              // the first pair
 *       dec?:  {device, button},
 *       also?: { inc?: [pair…], dec?: [pair…] } // every pair after the first
 *   } }
 *
 * The first pair of each direction stays exactly where builds before
 * multi-binding look for it. Testers move between the beta and stable channels,
 * and an older build reading `inc: [...]` would see no `device` on it and drop
 * the binding outright — moving channel would silently unbind every wheel
 * button. With this shape an older build keeps the first button of each and
 * only forgets the extras.
 *
 * Settings from before this file (a single `{device, button, label}` per
 * direction) are already in this shape with no `also`, so they load as
 * one-item lists without any migration step. A plain array per direction is
 * also accepted, so a hand-edited or future file is read rather than dropped.
 *
 * `device` is the DirectInput product name (with " #2" for a duplicate —
 * gamepad.js `_enumerate`), not an instance handle, so a rim that is unplugged
 * keeps its binding and works again the moment it comes back.
 *
 * Labels are not stored: they are derived from the button number when shown
 * (describeButton), so a hat direction always reads "hat 1 up".
 */

const DIRS = ['inc', 'dec'];

/** Buttons per direction. Two rims and a button box is three; this is plenty. */
const MAX_PER_DIR = 8;

/** A valid {device, button} pair, or null. */
function cleanPair(b) {
  if (!b || typeof b !== 'object') return null;
  if (typeof b.device !== 'string' || !b.device) return null;
  const button = Number(b.button);
  if (!Number.isFinite(button) || button <= 0) return null;
  return { device: b.device, button: Math.round(button) };
}

const samePair = (a, b) => a.device === b.device && a.button === b.button;

/** Dedupe and cap a list of raw pairs, keeping first-seen order. */
function cleanList(raw) {
  const out = [];
  for (const b of raw) {
    const p = cleanPair(b);
    if (p && !out.some((q) => samePair(p, q))) out.push(p);
    if (out.length >= MAX_PER_DIR) break;
  }
  return out;
}

/** Every pair bound to one direction of one stored entry, first pair first. */
function buttonsFor(entry, dir) {
  if (!entry || typeof entry !== 'object') return [];
  const head = entry[dir];
  const also = entry.also && typeof entry.also === 'object' ? entry.also[dir] : null;
  const raw = Array.isArray(head) ? head.slice() : head ? [head] : [];
  if (Array.isArray(also)) raw.push(...also);
  return cleanList(raw);
}

/** Build a stored entry from per-direction lists; null when nothing is bound. */
function entryFromLists(lists) {
  const entry = {};
  const also = {};
  for (const dir of DIRS) {
    const list = cleanList(lists[dir] || []);
    if (!list.length) continue;
    entry[dir] = list[0];
    if (list.length > 1) also[dir] = list.slice(1);
  }
  if (Object.keys(also).length) entry.also = also;
  return entry.inc || entry.dec ? entry : null;
}

/** Both directions of an entry as plain lists. */
function listsOf(entry) {
  return { inc: buttonsFor(entry, 'inc'), dec: buttonsFor(entry, 'dec') };
}

/**
 * Validate the whole map from disk; a malformed entry is dropped, not trusted.
 * Accepts the legacy single-pair shape, the current shape and plain arrays.
 */
function normalizeWheelBindings(from) {
  const out = {};
  if (!from || typeof from !== 'object' || Array.isArray(from)) return out;
  for (const [actionId, entry] of Object.entries(from)) {
    if (typeof actionId !== 'string' || !entry || typeof entry !== 'object') continue;
    const clean = entryFromLists(listsOf(entry));
    if (clean) out[actionId] = clean;
  }
  return out;
}

/**
 * Apply one edit to one direction of one action and return the new map
 * (the input is not mutated).
 *
 *   pair + no target   → add (a different device or button joins the list;
 *                        the same one again is a no-op)
 *   pair + target      → replace that pair in place (added if not found)
 *   null + target      → remove that pair
 *   null + no target   → clear the whole direction
 *
 * Returns { bindings, changed, duplicate, full }.
 */
function editWheelBinding(bindings, actionId, dir, pair, target) {
  const map = { ...(bindings || {}) };
  const lists = listsOf(map[actionId]);
  const list = lists[dir].slice();
  const p = cleanPair(pair);
  const t = cleanPair(target);
  let duplicate = false;
  let full = false;

  if (p && t) {
    const i = list.findIndex((q) => samePair(q, t));
    const j = list.findIndex((q) => samePair(q, p));
    if (j >= 0 && j !== i) duplicate = true; // already bound elsewhere in the list
    if (i >= 0) {
      if (duplicate) list.splice(i, 1);
      else list[i] = p;
    } else if (!duplicate) {
      if (list.length >= MAX_PER_DIR) full = true;
      else list.push(p);
    }
  } else if (p) {
    if (list.some((q) => samePair(q, p))) duplicate = true;
    else if (list.length >= MAX_PER_DIR) full = true;
    else list.push(p);
  } else if (t) {
    const i = list.findIndex((q) => samePair(q, t));
    if (i >= 0) list.splice(i, 1);
  } else {
    list.length = 0;
  }

  lists[dir] = list;
  const before = JSON.stringify(map[actionId] || null);
  const entry = entryFromLists(lists);
  if (entry) map[actionId] = entry;
  else delete map[actionId];
  return {
    bindings: map,
    changed: JSON.stringify(entry) !== before,
    duplicate,
    full,
  };
}

/** Every (actionId, dir) a press of `button` on `device` should fire. */
function matchWheelPress(bindings, device, button) {
  const hits = [];
  for (const [actionId, entry] of Object.entries(bindings || {})) {
    for (const dir of DIRS) {
      if (buttonsFor(entry, dir).some((b) => b.device === device && b.button === button)) {
        hits.push({ actionId, dir });
      }
    }
  }
  return hits;
}

/**
 * The renderer's view of one action: per-direction lists with labels, or null.
 * `describe` is gamepad.js describeButton (passed in so this file stays pure).
 */
function wheelForUi(entry, describe) {
  const lists = listsOf(entry);
  if (!lists.inc.length && !lists.dec.length) return null;
  const label = (b) => ({ ...b, label: describe ? describe(b.button) : `btn ${b.button}` });
  return { inc: lists.inc.map(label), dec: lists.dec.map(label) };
}

module.exports = {
  MAX_PER_DIR,
  buttonsFor,
  normalizeWheelBindings,
  editWheelBinding,
  matchWheelPress,
  wheelForUi,
};
