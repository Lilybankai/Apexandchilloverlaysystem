/**
 * dash.js — the Dash overlay: the Apex wheel dash, on screen.
 * -----------------------------------------------------------------------------
 * The full-screen dash for a 1920 × 720 rig screen (electron/dash/) drawn as an
 * overlay widget, in the in-game layer, as an OBS source or in the Overlays
 * preview. Nothing is redrawn here: the section frames the dash's own face,
 * served by the overlay server at /dash/overlay.html, which reads the same
 * telemetry WS itself (electron/dash/ui/overlay-bridge.js). This file only
 *   - builds the frame once, with the look and the speed unit in its URL,
 *   - passes later changes in: the design from the card's STYLE dropdown
 *     (ApexAppearance.onModes, modes.dash = 'apex' | 'alien'), the unit from
 *     Settings (onSpeedUnit), by postMessage,
 *   - keeps the frame at the dash's 8:3 shape inside whatever box the widget
 *     is given.
 * ?look=apex|alien pins the design for an OBS source.
 *
 * Offered to admins and registered hardware-dash accounts only (main.js
 * catalog `gated: 'dash'`).
 */
(function () {
  "use strict";

  var LOOKS = { apex: true, alien: true };
  var frame = null;
  var look = "apex";
  var unit = "mph";
  var pinned = false;

  function post() {
    if (!frame || !frame.contentWindow) return;
    try {
      frame.contentWindow.postMessage({ type: "apex-dash-settings", settings: { theme: look, speedUnit: unit } }, location.origin);
    } catch (e) { /* not loaded yet: the URL already carries both */ }
  }

  function init(root) {
    var mount = root.querySelector('[data-role="mount"]');
    if (!mount || frame) return;
    var params = new URLSearchParams(location.search);
    var pin = (params.get("look") || "").toLowerCase();
    if (LOOKS[pin]) { look = pin; pinned = true; }
    var A = window.ApexAppearance;
    if (A && A.speedUnit) unit = A.speedUnit() === "kph" ? "kph" : "mph";
    if (!pinned && A && A.mode) look = LOOKS[A.mode("dash", "apex")] ? A.mode("dash", "apex") : "apex";

    frame = document.createElement("iframe");
    frame.className = "dashw__frame";
    frame.title = "Apex dash";
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.src = "/dash/overlay.html?look=" + look + "&units=" + unit;
    frame.addEventListener("load", post);
    mount.replaceChildren(frame);

    if (A && A.onModes) {
      A.onModes(function (modes) {
        var m = modes && modes.dash;
        var next = LOOKS[m] ? m : "apex";
        if (pinned || next === look) return;
        look = next;
        post();
      });
    }
    if (A && A.onSpeedUnit) {
      A.onSpeedUnit(function (u) {
        var next = u === "kph" ? "kph" : "mph";
        if (next === unit) return;
        unit = next;
        post();
      });
    }
  }

  window.ApexOverlay.registerWidget("dash", {
    // The frame reads its own telemetry; nothing to do per frame here.
    throttleMs: 1000,
    init: init,
    update: function () {},
  });
})();
