/**
 * electron/edge-bar.js — when the "Edit overlays" bar at the top edge shows.
 * -----------------------------------------------------------------------------
 * Push the mouse to the top edge of the main screen while the overlays are up
 * and a small bar slides down with an "Edit overlays" button, so the layout
 * can be opened without alt-tabbing to the app or remembering the hotkey.
 *
 * The layer window is click-through, so the page cannot see the mouse. Main
 * polls the cursor position a few times a second instead (one GetCursorPos —
 * see EDGE_BAR_TICK_MS in main.js) and asks this module what to do. Pure: no
 * Electron, the clock is passed in, scripts/test-edge-bar.js drives it.
 *
 * The rules, and why each exists:
 *
 *   - Only the middle half of the main screen's top edge counts. The corners
 *     are where the sims keep their own menus and buttons, and a bar that pops
 *     up every time the driver reaches for one of those would be a nuisance.
 *   - It shows when the cursor ARRIVES at the edge, never because it is resting
 *     there. Plenty of drivers park the mouse at the top of the screen to get
 *     it out of the way: that must not keep a bar on screen for a whole race.
 *     So once it has shown (or the layer has come up with the cursor already
 *     there) the cursor has to leave the edge before it can show again.
 *   - It goes when the cursor moves away, after a short grace period so a
 *     shaky hand on the way to the button does not lose it — or when the
 *     cursor has not moved for a few seconds, the parked-mouse case again.
 *     Hovering the bar keeps it, however long the driver takes.
 *   - Anything that makes it not allowed (edit or interact mode, the layer
 *     hidden, the setting off) hides it at once and disarms it, so it does not
 *     pop straight back up under a cursor that just clicked Done up there.
 */

'use strict';

const DEFAULTS = Object.freeze({
  /** How close to the top edge counts as "at the edge", in screen px. */
  zonePx: 2,
  /** How far down the cursor may drift with the bar up before it counts as leaving. */
  nearPx: 90,
  /** The live part of the top edge, as fractions of the screen's width. */
  bandFrom: 0.25,
  bandTo: 0.75,
  /** Grace before the bar goes once the cursor has left it. */
  hideAfterMs: 700,
  /** A cursor that has not moved for this long is parked, not reaching. */
  idleHideMs: 4000,
});

/**
 * @param {Partial<typeof DEFAULTS>} [options]
 */
function createEdgeBar(options = {}) {
  const o = { ...DEFAULTS, ...options };
  let shown = false;
  // The cursor has been seen away from the edge since the bar last went (or
  // since the layer came up). Starts false: a cursor already parked at the top
  // when the overlays appear must not open the bar.
  let armed = false;
  let lastNear = 0;
  let lastMove = 0;
  let lastPos = null;

  const inBand = (c, a) => c.x >= a.x + a.width * o.bandFrom && c.x <= a.x + a.width * o.bandTo;
  const onScreen = (c, a) =>
    c.x >= a.x && c.x < a.x + a.width && c.y >= a.y && c.y < a.y + a.height;

  /**
   * One poll. Returns 'show' or 'hide' when the bar should change, else null.
   *
   * @param {object} p
   * @param {number} p.now            ms clock
   * @param {{x:number,y:number}} [p.cursor]   cursor, same space as `area`
   * @param {{x:number,y:number,width:number,height:number}} [p.area]  the main screen
   * @param {boolean} [p.hover]       the pointer is over the bar itself
   * @param {boolean} p.allowed       the bar may show at all right now
   * @returns {'show'|'hide'|null}
   */
  function step({ now, cursor, area, hover = false, allowed }) {
    if (!allowed || !cursor || !area) {
      armed = false;
      lastPos = null;
      if (!shown) return null;
      shown = false;
      return 'hide';
    }
    if (!lastPos || lastPos.x !== cursor.x || lastPos.y !== cursor.y) lastMove = now;
    lastPos = { x: cursor.x, y: cursor.y };

    const atEdge = onScreen(cursor, area) && cursor.y <= area.y + o.zonePx && inBand(cursor, area);

    if (!shown) {
      if (!atEdge) {
        armed = true;
        return null;
      }
      if (!armed) return null;
      shown = true;
      armed = false;
      lastNear = now;
      lastMove = now;
      return 'show';
    }

    if (hover) {
      lastNear = now;
      return null;
    }
    if (onScreen(cursor, area) && cursor.y <= area.y + o.nearPx && inBand(cursor, area)) {
      lastNear = now;
    }
    if (now - lastNear >= o.hideAfterMs || now - lastMove >= o.idleHideMs) {
      shown = false;
      return 'hide';
    }
    return null;
  }

  return {
    step,
    shown: () => shown,
  };
}

module.exports = { createEdgeBar, EDGE_BAR_DEFAULTS: DEFAULTS };
