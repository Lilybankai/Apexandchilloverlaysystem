/**
 * widgets/r3epit.js — RaceRoom's pit menu and pit window, read back.
 * -----------------------------------------------------------------------------
 * Renders `frame.player.pitService` and `frame.player.pitWindow` as RaceRoom
 * publishes them (src/telemetry/r3e/r3ePit.ts) in the MFD widget's look:
 *
 *  - Pit window: open / closed / done with the lap or minute it opens and
 *    closes, the mandatory stop's tyre rule, the pit-lane limit and limiter,
 *    the minimum stop, a penalty the lane will serve, stops so far.
 *  - Pit service: what the in-car menu has ticked — penalty, driver change,
 *    fuel, front and rear tyres, body, wings, suspension — with the damage each
 *    repair line would fix beside it, and during a stop the crew's progress
 *    line by line (RaceRoom's `pit_action`).
 *  - This stop: the crew clock, a drive-through, the release.
 *
 * READ-ONLY. RaceRoom has no way to set its pit menu from outside, and it
 * publishes the menu's ticks only while the menu is up in the car, so the plan
 * shown is the last one seen there and the panel says when it has not seen one.
 * The iRacing Pit panel (irpit.js) is the same idea for iRacing; the menus are
 * too different (per-axle tyres, repair lines, no pressures, no commands) to
 * share one widget.
 *
 * URL params: ?opacity=0.4, ?r3epit=always|pits.
 *
 * ## When it shows
 * Mode `pits` (the default) keeps the panel out of the way on track and brings
 * it up by itself in the pit lane, through a stop and a drive-through; `always`
 * keeps it up. The "Show / hide RaceRoom Pit panel" binding flips between the
 * two (main.js WIDGET_MODES.r3epit). Edit mode always shows it.
 */
(function () {
  "use strict";

  /** Service rows: row id, label, colour category, the item id it reads. */
  var SERVICE = [
    { id: "penalty", label: "PENALTY", cat: "brake", item: "penalty", optional: true },
    { id: "driverChange", label: "DRIVER CHANGE", cat: "service", item: "driverChange", optional: true },
    { id: "fuel", label: "FUEL", cat: "fuel", item: "fuel" },
    { id: "front", label: "FRONT TYRES", cat: "tyre", item: "lf" },
    { id: "rear", label: "REAR TYRES", cat: "tyre", item: "lr" },
    { id: "body", label: "BODY", cat: "aero", item: "body", dmg: "aero" },
    { id: "frontWing", label: "FRONT WING", cat: "aero", item: "frontWing", dmg: "aero" },
    { id: "rearWing", label: "REAR WING", cat: "aero", item: "rearWing", dmg: "aero" },
    { id: "suspension", label: "SUSPENSION", cat: "arb", item: "suspension", dmg: "susp" },
  ];

  /** The menu cursor's line → the row it sits on. */
  var CURSOR_ROW = {
    penalty: "penalty",
    driverChange: "driverChange",
    fuel: "fuel",
    frontTyres: "front",
    rearTyres: "rear",
    body: "body",
    frontWing: "frontWing",
    rearWing: "rearWing",
    suspension: "suspension",
  };

  /** How long "served" stays on the panel after a penalty is cleared in the lane, ms. */
  var SERVED_SHOW_MS = 30000;

  var octx = null;
  var headerMeta = null;
  var rows = {};
  var chipsEl = null;
  var statusEl = null;
  var noteEl = null;
  var wrapEl = null;
  var cache = {};

  function setText(el, key, text) {
    if (!el || cache[key] === text) return;
    cache[key] = text;
    el.textContent = text;
  }

  function critText(el, key, text) {
    if (!el || cache[key] === text) return;
    var first = cache[key] === undefined;
    cache[key] = text;
    if (!first && octx && octx.crit) octx.crit(el, text);
    else el.textContent = text;
  }

  function setAttr(el, key, name, value) {
    if (!el || cache[key] === value) return;
    cache[key] = value;
    el.setAttribute(name, value);
  }

  function setHidden(refs, key, hide) {
    if (!refs || cache[key] === hide) return;
    cache[key] = hide;
    refs.root.hidden = hide;
  }

  /** LABEL … VALUE, the MFD's row. */
  function makeRow(parent, id, label, cat) {
    var row = document.createElement("div");
    row.className = "mfd__row";
    row.setAttribute("data-cat", cat);
    var l = document.createElement("span");
    l.className = "mfd__label";
    l.textContent = label;
    var v = document.createElement("span");
    v.className = "mfd__value is-crit";
    v.textContent = "—";
    row.appendChild(l);
    row.appendChild(v);
    parent.appendChild(row);
    var refs = { root: row, label: l, value: v };
    rows[id] = refs;
    return refs;
  }

  function group(parent, title) {
    var g = document.createElement("div");
    g.className = "mfd__group";
    var t = document.createElement("div");
    t.className = "mfd__group-title";
    t.textContent = title;
    var r = document.createElement("div");
    r.className = "mfd__rows";
    g.appendChild(t);
    g.appendChild(r);
    parent.appendChild(g);
    return r;
  }

  /* ---- when it shows ---------------------------------------------------- */
  var panelRoot = null;
  var showMode = "pits";
  var modePinned = false;
  var hiddenCache = null;

  /** In the pit lane, mid-stop or on a drive-through: when `pits` mode brings it up. */
  function inPitLane(frame, s) {
    if (s && (s.active || s.status === "complete" || s.visit)) return true;
    var p = frame.player || {};
    if (p.pit && p.pit.phase && p.pit.phase !== "none") return true;
    var st = frame.standings || [];
    for (var i = 0; i < st.length; i++) if (st[i] && st[i].isPlayer) return !!st[i].inPit;
    return false;
  }

  function applyShown(frame, s) {
    if (!panelRoot) return;
    var editing = document.body && document.body.classList.contains("ig-editing");
    var hide = !editing && showMode !== "always" && !inPitLane(frame, s);
    if (hiddenCache === hide) return;
    hiddenCache = hide;
    panelRoot.setAttribute("data-autohide", hide ? "true" : "false");
  }

  function init(root, ctx) {
    octx = ctx;
    panelRoot = root;
    hiddenCache = null;
    var params = new URLSearchParams(window.location.search);
    var q = params.get("r3epit");
    if (q === "always" || q === "pits") {
      showMode = q;
      modePinned = true;
    }
    if (!modePinned && window.ApexAppearance && window.ApexAppearance.onModes) {
      window.ApexAppearance.onModes(function (modes) {
        showMode = modes && modes.r3epit === "always" ? "always" : "pits";
        hiddenCache = null;
      });
    }
    var op = parseFloat(params.get("opacity"));
    if (isFinite(op)) root.style.opacity = String(Math.min(1, Math.max(0.15, op)));

    headerMeta = root.querySelector('[data-role="meta"]');
    var mount = root.querySelector('[data-role="mount"]');
    mount.innerHTML = "";
    rows = {};
    cache = {};

    wrapEl = document.createElement("div");
    wrapEl.className = "mfd__wrap r3epit";

    var win = group(wrapEl, "Pit window");
    makeRow(win, "window", "WINDOW", "service");
    makeRow(win, "mandatory", "MANDATORY", "tyre");
    makeRow(win, "lane", "PIT LANE", "other");
    makeRow(win, "minstop", "MIN STOP", "other");
    makeRow(win, "pen", "PENALTY", "brake");
    makeRow(win, "stops", "STOPS", "other");

    var svc = group(wrapEl, "Pit service");
    SERVICE.forEach(function (d) {
      makeRow(svc, d.id, d.label, d.cat);
      if (d.id === "fuel") {
        // The burn and the litres to add sit under the FUEL line: RaceRoom's
        // menu books fuel but publishes no amount, so these are the numbers
        // to set it by.
        makeRow(svc, "burn", "FUEL / LAP", "fuel");
        makeRow(svc, "finish", "ADD TO FINISH", "fuel");
      }
    });

    var stop = group(wrapEl, "This stop");
    statusEl = document.createElement("div");
    statusEl.className = "irpit__status r3epit__status";
    stop.appendChild(statusEl);
    chipsEl = document.createElement("div");
    chipsEl.className = "damage__svc";
    stop.appendChild(chipsEl);

    noteEl = document.createElement("div");
    noteEl.className = "mfd__penalty-note irpit__note";
    wrapEl.appendChild(noteEl);

    mount.appendChild(wrapEl);
  }

  function itemOf(s, id) {
    var list = (s && s.items) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function has(v) {
    return typeof v === "number" && isFinite(v) && v !== -1;
  }

  /** "L12" / "min 20", and "3 laps" / "4.5 min". */
  function at(unit, v) {
    return unit === "lap" ? "L" + Math.round(v) : "min " + Math.round(v);
  }
  function span(unit, v) {
    if (unit === "lap") return v + (v === 1 ? " lap" : " laps");
    return (v >= 10 ? Math.round(v) : v.toFixed(1)) + " min";
  }

  function windowText(w) {
    if (!w) return "—";
    if (w.status === "disabled") return "NO STOPS";
    if (w.status === "stopped") return "STOPPING";
    if (w.status === "completed") return "✓ DONE";
    if (w.status === "closed") {
      if (typeof w.opensIn === "number") return "CLOSED · OPENS IN " + span(w.unit, w.opensIn).toUpperCase();
      return "CLOSED" + (typeof w.opensAt === "number" ? " · OPENS " + at(w.unit, w.opensAt).toUpperCase() : "");
    }
    // open
    if (typeof w.closesIn === "number") return "OPEN · CLOSES IN " + span(w.unit, w.closesIn).toUpperCase();
    return "OPEN" + (typeof w.closesAt === "number" ? " · CLOSES " + at(w.unit, w.closesAt).toUpperCase() : "");
  }

  /** "YES" / "NO" / "ON IT" / "TO DO" / "✓ DONE" for one booked line. */
  function stateWord(it, inStop) {
    if (!it) return "—";
    if (it.state === "done") return "✓ DONE";
    if (it.state === "requested") return inStop ? (it.current ? "ON IT" : "TO DO") : "YES";
    return "NO";
  }

  function dmgSuffix(p, kind) {
    var d = p.damage;
    if (!d) return "";
    var sev = kind === "susp" ? d.suspension && d.suspension[0] : d.aero;
    if (!has(sev) || sev < 0.005) return "";
    return "  · " + Math.max(1, Math.round(sev * 100)) + "% DMG";
  }

  function updateWindow(frame, p, s, ctx) {
    var w = p.pitWindow;
    var pit = p.pit || {};
    critText(rows.window.value, "window", windowText(w));
    var m = w && w.mandatory;
    setHidden(rows.mandatory, "h_mand", !m);
    if (m) {
      critText(
        rows.mandatory.value,
        "mand",
        m === "served" ? "✓ SERVED" : m === "fourTyres" ? "4 TYRES OWED" : "2 TYRES OWED",
      );
      setAttr(rows.mandatory.root, "mandon", "data-on", m === "served" ? "false" : "true");
    }

    var fmt = ctx && ctx.fmt;
    var lim = has(pit.speedLimitKph)
      ? fmt && fmt.speed
        ? fmt.speed(pit.speedLimitKph)
        : Math.round(pit.speedLimitKph) + " km/h"
      : "";
    var limiter = pit.limiterOn === true ? "LIMITER ON" : pit.limiterOn === false ? "LIMITER OFF" : "";
    critText(rows.lane.value, "lane", [lim.toUpperCase(), limiter].filter(Boolean).join(" · ") || "—");
    setAttr(rows.lane.root, "limon", "data-on", pit.limiterOn === true ? "true" : "false");

    var minOn = has(pit.minStopSec) && pit.minStopSec > 0;
    setHidden(rows.minstop, "h_min", !minOn);
    if (minOn) {
      var left = has(pit.minStopLeftSec) && s && s.active ? " · " + pit.minStopLeftSec.toFixed(1) + " s LEFT" : "";
      critText(rows.minstop.value, "minstop", pit.minStopSec.toFixed(1) + " s" + left);
    }

    var served =
      s && s.penaltyServed && typeof s.msSinceServed === "number" && s.msSinceServed < SERVED_SHOW_MS
        ? "✓ " + s.penaltyServed + " SERVED"
        : "";
    critText(rows.pen.value, "pen", s && s.penalty ? s.penalty : served || "NONE");
    setAttr(rows.pen.root, "penon", "data-on", s && s.penalty ? "true" : "false");
    setAttr(rows.pen.root, "pensvc", "data-svc", served && !(s && s.penalty) ? "done" : "none");

    critText(rows.stops.value, "stops", s && typeof s.stops === "number" ? String(s.stops) : "—");
  }

  function updateService(frame, p, s) {
    var inStop = !!(s && (s.active || s.status === "complete"));
    var known = !!(s && (s.planKnown || inStop));
    var fuelOff = !!(frame.fuel && frame.fuel.fuelUseOff);
    var cursorRow = s && s.menuOpen && s.cursor ? CURSOR_ROW[s.cursor] : null;
    SERVICE.forEach(function (d) {
      var refs = rows[d.id];
      var it = itemOf(s, d.item);
      // A line the car/session does not have (the menu said N/A) is dropped
      // once the plan is known; the penalty and driver-change lines only ever
      // show when there is something on them.
      var hide = d.optional ? !it && !(d.id === "penalty" && s && s.penalty) : known && !it;
      setHidden(refs, "h_" + d.id, hide);
      if (hide) return;
      var word = known ? stateWord(it, inStop) : "—";
      if (d.id === "fuel" && fuelOff) word = "FUEL USE OFF";
      var txt = word + (d.dmg ? dmgSuffix(p, d.dmg) : "");
      critText(refs.value, d.id, txt);
      setAttr(refs.root, "on_" + d.id, "data-on", it && it.state !== "off" ? "true" : "false");
      setAttr(refs.root, "svc_" + d.id, "data-svc", it ? it.state : "off");
      setAttr(refs.root, "cur_" + d.id, "data-cursor", cursorRow === d.id ? "true" : "false");
    });

    var fu = frame.fuel || {};
    setHidden(rows.burn, "h_burn", fuelOff);
    setHidden(rows.finish, "h_finish", fuelOff);
    if (!fuelOff) {
      critText(
        rows.burn.value,
        "burn",
        fu.perLapAvgLiters > 0 ? fu.perLapAvgLiters.toFixed(2) + (fu.perLapEstimated ? " L · SIM EST" : " L") : "—",
      );
      var need = fu.addToFinishLiters;
      critText(rows.finish.value, "finish", typeof need === "number" && need >= 0 ? Math.ceil(need) + " L · +1 LAP" : "—");
    }
  }

  /** The chips: one per booked line, tyres per axle as RaceRoom books them. */
  function updateChips(s) {
    var list = [];
    var items = (s && s.items) || [];
    items.forEach(function (it) {
      if (it.id === "rf" || it.id === "rr") return;
      var label = it.id === "lf" ? "FRONTS" : it.id === "lr" ? "REARS" : it.label;
      list.push({ label: label, state: it.state, current: !!it.current });
    });
    var sig = list
      .map(function (c) {
        return c.label + ":" + c.state + (c.current ? "*" : "");
      })
      .join("|");
    if (cache.chips === sig) return;
    cache.chips = sig;
    chipsEl.textContent = "";
    list.forEach(function (c) {
      var chip = document.createElement("span");
      chip.className = "damage__svc-chip";
      chip.setAttribute("data-state", c.state);
      if (c.current) chip.setAttribute("data-current", "true");
      chip.textContent = c.label;
      chipsEl.appendChild(chip);
    });
  }

  function update(frame, ctx) {
    octx = ctx;
    var p = frame.player || {};
    var s = p.pitService;
    var pit = p.pit || {};
    applyShown(frame, s);
    updateWindow(frame, p, s, ctx);
    updateService(frame, p, s);
    updateChips(s);

    var status;
    var meta;
    if (!s) {
      status = "Waiting for RaceRoom — get in the car.";
      meta = "NOT IN CAR";
    } else if (s.active) {
      var el = s.elapsedSec >= 0 ? s.elapsedSec : 0;
      var planned = has(pit.plannedSec) && pit.plannedSec > 0 ? " of " + pit.plannedSec.toFixed(1) + " s" : "";
      status = "Crew working — " + el.toFixed(1) + " s" + planned;
      meta = "BOX " + Math.floor(el) + "s";
    } else if (s.visit === "driveThrough") {
      status = "Drive-through — RaceRoom drives the car down the lane.";
      meta = "DRIVE THROUGH";
    } else if (s.status === "complete") {
      status = "Stop complete" + (s.lastStopSec >= 0 ? " — " + s.lastStopSec.toFixed(1) + " s" : "") + ". Go!";
      meta = "RELEASED";
    } else if (s.penaltyServed && typeof s.msSinceServed === "number" && s.msSinceServed < SERVED_SHOW_MS) {
      status = s.penaltyServed.charAt(0) + s.penaltyServed.slice(1).toLowerCase() + " served.";
      meta = "SERVED";
    } else if (pit.phase === "request") {
      status = "Stop requested — box at the end of this lap.";
      meta = "BOX THIS LAP";
    } else {
      status = s.lastStopSec >= 0 ? "Last stop " + s.lastStopSec.toFixed(1) + " s" : "No stop yet this session";
      meta = !s.planKnown
        ? "PLAN NOT READ"
        : s.items.some(function (it) {
              return it.state === "requested";
            })
          ? "BOOKED"
          : "NOTHING BOOKED";
    }
    setText(statusEl, "status", status);
    setText(headerMeta, "meta", meta);
    setAttr(
      wrapEl,
      "stop",
      "data-stop",
      s && s.active ? "active" : s && (s.status === "complete" || s.visit === "driveThrough") ? "done" : "idle",
    );

    var note = !s
      ? ""
      : s.menuOpen
        ? "Pit menu open in the car — reading it."
        : s.planKnown
          ? "Read-only: the plan as last seen in the car's pit menu."
          : "Read-only. RaceRoom shares the pit plan only while its menu is open in the car.";
    setText(noteEl, "note", note);
  }

  window.ApexOverlay.registerWidget("r3epit", {
    throttleMs: 150,
    init: init,
    update: update,
  });
})();
