/**
 * sim-boot.js — stamp the active sim on <html> before the panel paints.
 * -----------------------------------------------------------------------------
 * main.js loads index.html with `?sim=lmu`, `?sim=iracing` or `?sim=r3e`
 * (loadPage). This runs in <head>, ahead of every stylesheet and script, so:
 *
 *   - `document.documentElement.dataset.sim` is the ONE place renderer code
 *     reads the active sim from ('lmu' | 'iracing' | 'r3e'), from its first
 *     line on;
 *   - anything tagged `data-sims="lmu"` (a space-separated list) is hidden in
 *     every other sim by a single CSS rule in hub.css — before first paint, so
 *     an iRacing or RaceRoom driver never sees an LMU tab flash up and vanish.
 *
 * The list of sims is sims.js (window.APEX_SIMS, loaded just before this).
 * Anything missing or unrecognised is LMU: that is every install from before
 * iRacing support, and every harness that loads the page without a query.
 */
(function () {
  'use strict';
  var known = (window.APEX_SIMS && window.APEX_SIMS.SIMS) || ['lmu', 'iracing', 'r3e'];
  var sim = 'lmu';
  try {
    var q = new URLSearchParams(window.location.search).get('sim');
    if (q && known.indexOf(q) !== -1) sim = q;
  } catch (e) {
    /* no URLSearchParams — LMU */
  }
  document.documentElement.dataset.sim = sim;
})();
