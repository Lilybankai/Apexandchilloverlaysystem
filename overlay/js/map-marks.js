/**
 * map-marks.js — the track map's decisions that are not drawing.
 * -----------------------------------------------------------------------------
 * The question the map widget asks of every car on every frame — which marker
 * it gets (`markerKind`) — kept out of the widget so it can be checked without
 * a canvas (`scripts/test-map-marks.js`).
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

  return {
    markerKind: markerKind,
  };
});
