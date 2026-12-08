/**
 * sims.js — the sims the app can be set up for, in ONE place.
 * -----------------------------------------------------------------------------
 * Every "which sim is this?" question used to be a two-way test
 * (`x === 'iracing' ? 'iracing' : 'lmu'`), which silently read any third sim
 * as LMU. The list, the display names and the "is this a sim we know?" rule
 * live here instead, and both halves of the app read them:
 *
 *   - the main process: `require('./control-panel/sims.js')` (main.js,
 *     sim-gates.js, team-cloud.js);
 *   - the panel and the chooser: a classic `<script src="sims.js">` ahead of
 *     sim-boot.js, as `window.APEX_SIMS`.
 *
 * Pure and dependency-free (the schedule-core.js pattern), so the tests can
 * require it too. Anything missing or unrecognised is LMU wherever a caller
 * asks for `simOr(x)` — that is every install and every lap from before
 * iRacing support. Capabilities (which sim gets the relay, the engineer, the
 * race log) are NOT here: they are main-process rules in sim-gates.js.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_SIMS = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /** Every sim, in chooser order. The first is the legacy default. */
  const SIMS = Object.freeze(['lmu', 'iracing', 'r3e']);

  /** Display names. */
  const LABEL = Object.freeze({ lmu: 'Le Mans Ultimate', iracing: 'iRacing', r3e: 'RaceRoom' });

  /** Short names (the sim chip's tag, a notice's "(LMU)"). */
  const SHORT = Object.freeze({ lmu: 'LMU', iracing: 'iR', r3e: 'R3E' });

  /** Whether `s` names a sim this build knows. */
  function isKnownSim(s) {
    return typeof s === 'string' && SIMS.indexOf(s) !== -1;
  }

  /** `s` when it is a known sim, else `fallback` (LMU unless told otherwise). */
  function simOr(s, fallback) {
    return isKnownSim(s) ? s : fallback === undefined ? 'lmu' : fallback;
  }

  /** The display name of a sim; unknown reads as LMU's. */
  function label(s) {
    return LABEL[simOr(s)];
  }

  /** The short name of a sim; unknown reads as LMU's. */
  function shortLabel(s) {
    return SHORT[simOr(s)];
  }

  return { SIMS, LABEL, SHORT, isKnownSim, simOr, label, shortLabel };
});
