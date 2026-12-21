/**
 * map-marks.js — the track map's decisions that are not drawing.
 * -----------------------------------------------------------------------------
 * Three small questions the map widget asks every frame, kept out of it so
 * they can be checked without a canvas (`scripts/test-map-marks.js`):
 *
 *   - which marker a car gets (`markerKind`),
 *   - whether the sector lines are drawn in this session (`sectorLinesShown`),
 *   - where a line across the road at a lap fraction starts and ends
 *     (`tickAt`).
 *
 * Loaded as a classic script by the overlay hosts (`window.ApexMapMarks`),
 * before `widgets/trackmap.js`, and `require`d by its test — the arrangement
 * `ghost-geom.js` uses.
 *
 * ## "Our car" is two different cars on the wire
 * `TrackMapCar.isPlayer` is the car DRIVEN on this PC. In a team event with a
 * teammate at the wheel LMU has no such car, so nothing on the map carried the
 * flag and our own entry was one class dot among thirty. The standings row for
 * our entry does say so (`StandingEntry.teammateDriving`, the provider's
 * `trackTeamStint`), and the map already joins each dot to its row — so that
 * row is what names the car here. iRacing keeps `isPlayer` on the team car
 * through a swap AND flags the row; the row wins, so both sims answer alike.
 */

(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ApexMapMarks = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /** Most sector lines drawn, and how close to the start/finish line one may sit. */
  var MAX_LINES = 12;
  var EDGE = 0.02;

  /**
   * The marker a car is drawn with.
   *
   *   "team"  — our entry with a TEAMMATE driving it: the white marker.
   *   "ego"   — the car driven on this PC (or a replay's camera car): the
   *             player's own marker, exactly as it has always been.
   *   "field" — everyone else: a class-colour dot.
   *
   * @param car  A `TrackMapCar` (`isPlayer`).
   * @param info Its standings row, when the frame has one (`teammateDriving`).
   */
  function markerKind(car, info) {
    if (info && info.teammateDriving === true) return 'team';
    if (car && car.isPlayer === true) return 'ego';
    return 'field';
  }

  /** A stored / URL value for the Sector lines setting, or the default. */
  function sectorMode(v) {
    return v === 'off' || v === 'always' || v === 'practice' ? v : 'practice';
  }

  /**
   * Whether the sector lines are drawn.
   *
   * "practice" means every session that is not a race — practice, qualifying,
   * warm-up, a test day, and a session whose type the sim has not said yet.
   * Only a race hides them: that is the session where the map is read for
   * traffic, and the one the tester asked to keep clean.
   */
  function sectorLinesShown(mode, sessionType) {
    var m = sectorMode(mode);
    if (m === 'off') return false;
    if (m === 'always') return true;
    return sessionType !== 'race';
  }

  /**
   * A list of sector-line lap fractions made safe to draw: finite, strictly
   * inside the lap, sorted, no duplicates. The start/finish line is not one.
   */
  function sectorFractions(list) {
    var out = [];
    if (!Array.isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      if (typeof v !== 'number' || !isFinite(v) || v <= EDGE || v >= 1 - EDGE) continue;
      if (out.indexOf(v) < 0) out.push(v);
    }
    out.sort(function (a, b) { return a - b; });
    return out.slice(0, MAX_LINES);
  }

  /**
   * The two ends of a line ACROSS the road at lap fraction `f`, in the path's
   * own world metres.
   *
   * `points` is the served circuit: `[x, z, y]` per point, index 0 on the
   * start/finish line, evenly spaced round the lap. The line is centred on the
   * path at `f` and runs `halfM` either way along the perpendicular to the
   * road's direction there — taken from the points either side, so a line
   * that lands on a corner lies across the road rather than along a chord of
   * it.
   *
   * Returns `null` when there is no road to cross (too few points, or a
   * stretch with no direction).
   */
  function tickAt(points, f, halfM) {
    var n = Array.isArray(points) ? points.length : 0;
    if (n < 8 || typeof f !== 'number' || !isFinite(f) || !(halfM > 0)) return null;
    var t = (((f % 1) + 1) % 1) * n;
    var i = Math.floor(t) % n;
    var k = t - Math.floor(t);
    var a = points[i], b = points[(i + 1) % n];
    var before = points[(i - 1 + n) % n], after = points[(i + 2) % n];
    // The road's direction AT the fraction: the central difference at each end
    // of the segment, blended by how far along it the line sits — so the
    // direction turns smoothly through a corner instead of stepping per point.
    var tx = (b[0] - before[0]) * (1 - k) + (after[0] - a[0]) * k;
    var tz = (b[1] - before[1]) * (1 - k) + (after[1] - a[1]) * k;
    var len = Math.sqrt(tx * tx + tz * tz);
    if (!(len > 1e-6)) return null;
    var nx = tz / len, nz = -tx / len;
    var cx = a[0] + (b[0] - a[0]) * k;
    var cz = a[1] + (b[1] - a[1]) * k;
    var cy = (a[2] || 0) + ((b[2] || 0) - (a[2] || 0)) * k;
    return {
      ax: cx + nx * halfM, az: cz + nz * halfM,
      bx: cx - nx * halfM, bz: cz - nz * halfM,
      x: cx, z: cz, y: cy,
    };
  }

  return {
    markerKind: markerKind,
    sectorMode: sectorMode,
    sectorLinesShown: sectorLinesShown,
    sectorFractions: sectorFractions,
    tickAt: tickAt,
  };
});
