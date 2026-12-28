/**
 * electron/sim-profiles.js — each sim keeps its own overlay set-up.
 * -----------------------------------------------------------------------------
 * The overlays used to be one set-up for the whole app: lay the widgets out
 * for LMU, switch to iRacing, and the iRacing layer opened with LMU's layout,
 * LMU's switches and LMU's widget options. Carl, 2026-12-28: "make sure
 * overlay state is saved for each sim independently so they all have their
 * own state".
 *
 * ## How it is stored
 *
 * config.json keeps the overlay keys at the TOP LEVEL, exactly where they have
 * always been — every reader in main.js (the in-game layer, OBS, VR, the
 * gallery, the appearance channel) goes on reading `settings.ingameLayout` and
 * friends, and only ever sees the active sim's. Beside them:
 *
 *   simProfiles        { lmu: {...}, iracing: {...}, r3e: {...} } — every
 *                      sim's copy of the PER_SIM_KEYS below
 *   simProfilesActive  which sim the top-level keys currently belong to
 *
 * reconcile() keeps the two in step, and runs at the end of loadSettings and
 * at the start of saveSettings:
 *
 *   1. the top level is the truth for `simProfilesActive`, so it is copied
 *      into that sim's profile (an edit made through any save path lands in
 *      the right sim);
 *   2. if the active sim is now a different one (the sim chip, the chooser, or
 *      iRacing dropping off a stable install), that sim's profile is copied up
 *      to the top level and `simProfilesActive` moves with it.
 *
 * A sim switch restarts the server, which rebuilds the in-game layer, the
 * training layer and VR from the swapped-in keys — nothing live has to be told.
 *
 * ## Migration
 *
 * A config from before this has no `simProfilesActive`. Its one set-up is
 * copied to EVERY sim, so nobody's layout goes missing whichever sim they
 * open next; from then on each sim's copy drifts on its own.
 *
 * ## What stays global
 *
 * Anything about the driver, their screen or their stream rather than a
 * widget: the in-game layer's own switches (Show in game, auto-hide, magnetic
 * docking), the Race/Training switch, overall background opacity and text
 * size, the change glow, units, the skin, sponsors, audio cues, bindings.
 * Per-widget OVERRIDES of opacity and text size are per sim, with the widget.
 *
 * Pure (no Electron), and never mutates the profiles map it is handed —
 * loadSettings results are shallow-copied around main.js, and two copies must
 * not share one profiles object that one of them then rewrites.
 * scripts/test-sim-profiles.js pins it.
 */

'use strict';

/**
 * The settings keys that belong to one sim. Everything here is a widget's:
 * which are on (OBS, in game, training), where they sit, and their options.
 */
const PER_SIM_KEYS = Object.freeze([
  // On/off: OBS sources, the in-game race layer, the training layer.
  'enabledOverlays',
  'ingameOverlays',
  'trainingOverlays',
  // Placement on screen.
  'ingameLayout',
  'trainingLayout',
  // The headset panels: on/off and placement per widget.
  'vr',
  // Per-widget options and overrides.
  'widgetModes',
  'widgetOpacity',
  'widgetTextScale',
  'standings',
  'relative',
  'trackmap',
  'mfdScreens',
  'mfdAutoFade',
  'speedoClassic',
  'radarIconScale',
  'delta',
]);

/** A plain key/value object — not null, not an array. */
function isMap(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** A deep copy of plain JSON data (the overlay state is nothing else). */
function clone(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

/** The per-sim keys of a settings object, copied. */
function snapshot(settings) {
  const out = {};
  for (const k of PER_SIM_KEYS) {
    if (settings[k] !== undefined) out[k] = clone(settings[k]);
  }
  return out;
}

/**
 * Bring a settings object's top-level overlay keys and its per-sim profiles
 * into step, for `activeSim`. Mutates and returns `settings` (main pushes the
 * same object it saved, so the swap has to be visible on it).
 *
 * @param {object} settings      a loaded (normalised) settings object
 * @param {string} activeSim     the sim the app is running as now (simOf)
 * @param {string[]} sims        every sim this build knows
 * @param {function} [normalize] (rawProfile) => normalised per-sim keys; run on
 *                               a profile read from disk as it is swapped in.
 *                               Without it the profile is taken as stored.
 */
function reconcile(settings, activeSim, sims, normalize) {
  if (!isMap(settings)) return settings;
  const stored = isMap(settings.simProfiles) ? settings.simProfiles : {};
  const holder = sims.includes(settings.simProfilesActive) ? settings.simProfilesActive : null;
  const profiles = {};
  for (const sim of sims) {
    if (isMap(stored[sim])) profiles[sim] = stored[sim];
  }
  const current = snapshot(settings);
  if (holder) {
    // 1. The top level is that sim's truth.
    profiles[holder] = current;
  } else {
    // Migration: the one set-up from before per-sim state goes to every sim
    // that has none of its own.
    for (const sim of sims) {
      if (!profiles[sim]) profiles[sim] = clone(current);
    }
  }
  // A sim added to the app later starts as a copy of whatever is showing.
  for (const sim of sims) {
    if (!profiles[sim]) profiles[sim] = clone(current);
  }
  // 2. A different sim is active: its own copy comes up to the top level.
  if (sims.includes(activeSim) && holder && activeSim !== holder) {
    const raw = clone(profiles[activeSim]);
    const next = typeof normalize === 'function' ? normalize(raw) : raw;
    for (const k of PER_SIM_KEYS) {
      if (next && next[k] !== undefined) settings[k] = next[k];
    }
    profiles[activeSim] = snapshot(settings);
  }
  settings.simProfiles = profiles;
  settings.simProfilesActive = sims.includes(activeSim) ? activeSim : holder || sims[0];
  return settings;
}

module.exports = { PER_SIM_KEYS, reconcile, snapshot };
