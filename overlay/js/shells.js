/**
 * shells.js — per-widget panel shell markup, shared by widget.html (single
 * OBS Browser Source page) and ingame.html (on-screen overlay layer).
 * -----------------------------------------------------------------------------
 * Each shell mirrors the corresponding section in index.html. The widget JS
 * modules build their own body content into [data-role="mount"]; client.js
 * binds a widget only when its [data-widget] section exists on the page.
 *
 * Loaded as a plain synchronous script (NOT deferred) so the markup is
 * available to inline injection scripts that run during parsing.
 */
(function () {
  "use strict";

  window.ApexShells = {
    standings:
      '<section class="widget panel" id="widget-standings" data-widget="standings" aria-label="Race standings">' +
      '<header class="panel__header"><span class="panel__title">Standings</span>' +
      '<span class="panel__meta" data-role="session">— / —</span></header>' +
      '<div class="panel__body panel__body--flush standings" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    delta:
      '<section class="widget panel" id="widget-delta" data-widget="delta" aria-label="Live lap delta">' +
      '<header class="panel__header"><span class="panel__title">Delta</span>' +
      '<span class="panel__meta" data-role="ref">vs BEST</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    pacedelta:
      '<section class="widget panel" id="widget-pacedelta" data-widget="pacedelta" aria-label="Pace delta (Delta T and Delta V)">' +
      '<header class="panel__header"><span class="panel__title">Pace Delta</span>' +
      '<span class="panel__meta" data-role="ref">vs BEST</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    racecontrol:
      '<section class="widget panel" id="widget-racecontrol" data-widget="racecontrol" aria-label="Race control — start sequence, flags and limiter prompts">' +
      '<header class="panel__header"><span class="panel__title">Race Control</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    refpace:
      '<section class="widget panel" id="widget-refpace" data-widget="refpace" aria-label="Reference pace — your lap against the class benchmark">' +
      '<header class="panel__header"><span class="panel__title">Reference Pace</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    weather:
      '<section class="widget panel" id="widget-weather" data-widget="weather" aria-label="Weather forecast">' +
      '<header class="panel__header"><span class="panel__title">Weather</span>' +
      '<span class="panel__meta" data-role="track-state">TRACK —</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    relative:
      '<section class="widget panel" id="widget-relative" data-widget="relative" aria-label="Relative timing">' +
      '<header class="panel__header"><span class="panel__title">Relative</span>' +
      '<span class="panel__meta" data-role="laps">LAP —/—</span></header>' +
      '<div class="panel__body panel__body--flush" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    radar:
      '<section class="widget panel" id="widget-radar" data-widget="radar" aria-label="Proximity radar">' +
      '<header class="panel__header"><span class="panel__title">Radar</span>' +
      '<span class="panel__meta" data-role="meta">— m</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    trackmap:
      '<section class="widget panel" id="widget-trackmap" data-widget="trackmap" aria-label="Track map — the circuit and where every car is on it">' +
      '<header class="panel__header"><span class="panel__title">Track Map</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    limits:
      '<section class="widget panel" id="widget-limits" data-widget="limits" aria-label="Track limits — points left and penalties">' +
      '<header class="panel__header"><span class="panel__title">Track Limits</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    fuel:
      '<section class="widget panel" id="widget-fuel" data-widget="fuel" aria-label="Fuel calculator">' +
      '<header class="panel__header"><span class="panel__title">Fuel</span>' +
      '<span class="panel__meta" data-role="tank">— L</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    fuelplan:
      '<section class="widget panel" id="widget-fuelplan" data-widget="fuelplan" aria-label="Fuel planner and virtual-energy stint timer">' +
      '<header class="panel__header"><span class="panel__title">Fuel Planner</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    tyres:
      '<section class="widget panel" id="widget-tyres" data-widget="tyres" aria-label="Tyre temperatures">' +
      '<header class="panel__header"><span class="panel__title">Tyre Temps</span>' +
      '<span class="panel__meta" data-role="compound">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    /*
     * The cluster. Unlike every other shell this one has NO panel header: it
     * draws its own bezel, and a "Speedo" caption floating above a silhouette
     * that already looks like an instrument reads as a mistake. Nothing needs
     * it — the in-game editor drags from anywhere on a widget, not from the
     * header, and the drawn shell is what makes the cluster findable there.
     *
     * The stage's two children are ordered back to front: the canvas (bezel,
     * illumination, rev bars, wells) and then the readout layer the widget
     * builds into. Both are declared here rather than created in speedo.js
     * init(), so the stacking order is fixed by the markup instead of by the
     * order things happen to be appended.
     */
    speedo:
      '<section class="widget panel widget--speedo" id="widget-speedo" data-widget="speedo" aria-label="Speedo cluster — speed, revs, gear, fuel, energy and battery">' +
      '<div class="panel__body panel__body--flush">' +
      '<div class="speedo" data-role="stage">' +
      '<canvas class="speedo__bg"></canvas>' +
      '<div class="speedo__layer" data-role="cluster"></div>' +
      "</div></div></section>",

    pedals:
      '<section class="widget panel" id="widget-pedals" data-widget="pedals" aria-label="Pedal inputs">' +
      '<header class="panel__header"><span class="panel__title">Inputs</span>' +
      '<span class="panel__meta" data-role="gear">N · —</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    // The Apex wheel dash (widgets/dash.js frames /dash/overlay.html). No
    // header: the dash face is the whole widget, kept at its 8:3 shape.
    dash:
      '<section class="widget panel dashw" id="widget-dash" data-widget="dash" aria-label="Apex dash">' +
      '<div class="dashw__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    pedalsv:
      '<section class="widget panel" id="widget-pedalsv" data-widget="pedalsv" aria-label="Pedal inputs, vertical">' +
      '<header class="panel__header"><span class="panel__title">Inputs (Vertical)</span>' +
      '<span class="panel__meta" data-role="gear">N · —</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    motion:
      '<section class="widget panel" id="widget-motion" data-widget="motion" aria-label="G-force, rotation and attitude">' +
      '<header class="panel__header"><span class="panel__title">Motion</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    damage:
      '<section class="widget panel" id="widget-damage" data-widget="damage" aria-label="Chassis damage and repair cost">' +
      '<header class="panel__header"><span class="panel__title">Damage</span>' +
      '<span class="panel__meta" data-role="meta">— s</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    irpit:
      '<section class="widget panel" id="widget-irpit" data-widget="irpit" aria-label="iRacing pit menu and stop progress">' +
      '<header class="panel__header"><span class="panel__title">iRacing Pit</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">Awaiting telemetry…</div></div></section>',

    r3epit:
      '<section class="widget panel" id="widget-r3epit" data-widget="r3epit" aria-label="RaceRoom pit menu, pit window and stop progress">' +
      '<header class="panel__header"><span class="panel__title">RaceRoom Pit</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">Awaiting telemetry…</div></div></section>',

    mfd:
      '<section class="widget panel" id="widget-mfd" data-widget="mfd" aria-label="MFD control — pit menu and driving aids">' +
      '<header class="panel__header"><span class="panel__title">MFD</span>' +
      '<span class="panel__meta" data-role="meta">—</span></header>' +
      '<div class="panel__body" data-role="mount">' +
      '<div class="placeholder">WAITING FOR THE SIM</div></div></section>',

    chat:
      '<section class="widget panel widget--chat" id="widget-chat" data-widget="chat" aria-label="Live stream chat">' +
      '<header class="panel__header"><span class="panel__title">Chat</span>' +
      '<span class="panel__meta" data-role="meta">YT · TW</span></header>' +
      '<div class="panel__body panel__body--flush" data-role="mount">' +
      '<div class="placeholder">Connecting…</div></div></section>',
  };
})();
