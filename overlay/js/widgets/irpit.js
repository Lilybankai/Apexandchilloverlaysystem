/**
 * widgets/irpit.js — iRacing's pit menu, read back and (optionally) set.
 * -----------------------------------------------------------------------------
 * Renders `frame.player.pitService` (src/telemetry/iracing/irPit.ts) in the
 * MFD widget's look: what is booked for the next stop (fuel, four tyres with
 * their cold pressures, tear-off, fast repair) and, during a stop, the crew's
 * live progress item by item plus the stop clock.
 *
 * It also carries the LAST PIT READING of the tyres (frame.player.tyres): wear
 * and carcass temps per corner, compound and sets left. iRacing refreshes temps
 * and wear only in the pit stall, so on iRacing this block replaces the Tyre
 * Temps widget, which is LMU-only since 2026-12-01.
 *
 * ## Commands
 * The buttons post an INTENT to `/api/irpit/command` (server/irPitControl.ts),
 * which plans it against the menu as last read and sends iRacing's own pit
 * broadcast. They are live only while the "iRacing pit commands (beta)"
 * setting is on — `pitService.commandsEnabled`, stamped by the server; off,
 * the widget is a read-only mirror and says so. There is no acknowledgement
 * from iRacing: success is the value changing on the next frames, which is why
 * every value here glows on change (the MFD widget's convention).
 *
 * ## The bindable pit-menu buttons
 * The four pit-menu actions (▲ ▼ + −, electron/actions.js) walk this panel in
 * iRacing mode (server/irPitCursor.ts). The server stamps where they are aimed
 * on `pitService.bindCursor`; the row is drawn in the MFD's selected style.
 * The rows are grouped like iRacing's own pit black box: FUEL (add, add to
 * finish, fast repair), TYRES, then SERVICE (tear-off). By default the tyres
 * are two rows: TYRES (which get changed: NONE, ALL FOUR, FRONTS, REARS,
 * LEFTS, RIGHTS, or CUSTOM for any other mix) and PRESSURE (all four
 * together). With "Every tyre on its own row" (`pitService.perTyreRows`)
 * those two give way to a row per tyre plus CLEAR ALL, and a tyre row says
 * which half the ± will change — its label reads LF TYRE for the change itself
 * and LF PRESSURE for the cold pressure. The panel draws exactly the rows the
 * buttons walk. Fuel and pressures read in the sim's own unit (gallons and
 * psi when iRacing is set to English units). Nothing is drawn
 * while commands are off. `bindCursor.reveal` brings a hidden panel up for a
 * few seconds after a press; `bindCursor.rejected` means the sim's read-back
 * did not move after one.
 *
 * URL params: ?opacity=0.4 (the damage/mfd contract), ?irpit=always|pits.
 *
 * ## In the pit stall
 * While the car sits in its stall (`pitService.stall`, iRacing's
 * PlayerCarInPitStall) an IN PIT STALL block leads the panel and replaces
 * "This stop": the stop clock from stall entry, the sim's required and
 * optional repair clocks with bars that drain from the first value seen, the
 * crew's jobs ticking off as PitSvFlags clears, and the fuel in the tank with
 * what is still to go in. There is deliberately NO stop estimate: the repair
 * clocks hold while the crew works and then run slower than real time
 * (measured 2026-12-21), and the app has no fuel-fill rate, so any total
 * would be made up. A repair that was never on the clock this visit (a reset
 * to the pits mends the car outright) has no row at all.
 *
 * ## When it shows
 * Mode `pits` (the default) keeps the panel out of the way on track and brings
 * it up by itself on pit road, in the stall and through a stop; `always` keeps
 * it up. The "Show / hide iRacing Pit panel" binding flips between the two
 * (main.js WIDGET_MODES.irpit). Edit mode always shows it, so it can be placed.
 */
(function () {
  "use strict";

  var PSI_PER_KPA = 0.1450377;
  var GAL_PER_L = 0.264172;
  /** One click of pressure: 1 psi, sent in whole kPa (the sim snaps to its own step). */
  var PRESSURE_STEP_KPA = 7;
  var CORNERS = [
    { id: "lf", label: "LF TYRE", pressure: "LF PRESSURE" },
    { id: "rf", label: "RF TYRE", pressure: "RF PRESSURE" },
    { id: "lr", label: "LR TYRE", pressure: "LR PRESSURE" },
    { id: "rr", label: "RR TYRE", pressure: "RR PRESSURE" },
  ];
  /** The panel row a cursor row lives on, where the two ids differ. */
  var CURSOR_ROW = { compound: "nextCompound" };
  /** The TYRES row's choices, in the order + steps through them (server/irPitCursor.ts TYRE_CYCLE). */
  var TYRE_CYCLE = [
    { set: "none", label: "NONE", corners: [] },
    { set: "all", label: "ALL FOUR", corners: ["lf", "rf", "lr", "rr"] },
    { set: "front", label: "FRONTS", corners: ["lf", "rf"] },
    { set: "rear", label: "REARS", corners: ["lr", "rr"] },
    { set: "left", label: "LEFTS", corners: ["lf", "lr"] },
    { set: "right", label: "RIGHTS", corners: ["rf", "rr"] },
  ];
  /** The tyre choice as last drawn: an index into TYRE_CYCLE, -1 = CUSTOM. */
  var tyreChoice = 0;
  /** The sim shows gallons (DisplayUnits): the fuel buttons step half a gallon, as the bound ones do. */
  var imperialNow = false;
  function fuelStepL() {
    return imperialNow ? 3.785411784 / 2 : 1;
  }

  /** Which TYRE_CYCLE choice the booked tyres are, or -1 for CUSTOM. */
  function tyreChoiceOf(s) {
    var on = [];
    CORNERS.forEach(function (c) {
      var it = item(s, c.id);
      if (it && it.state !== "off") on.push(c.id);
    });
    for (var i = 0; i < TYRE_CYCLE.length; i++) {
      var t = TYRE_CYCLE[i].corners;
      var same = t.length === on.length && t.every(function (c) { return on.indexOf(c) !== -1; });
      if (same) return i;
    }
    return -1;
  }

  /** The four cold pressures as last drawn, -1 where unknown. */
  var lastKpa = [-1, -1, -1, -1];
  /** The corners PRESSURE moves: the ticked tyres, or all four when none are (server/irPitCursor.ts). */
  var pressureCorners = ["lf", "rf", "lr", "rr"];
  function postPressures(delta, refs) {
    var kpaList = CORNERS.map(function (c, i) {
      return pressureCorners.indexOf(c.id) !== -1 && lastKpa[i] > 0 ? lastKpa[i] + delta : -1;
    });
    post({ kind: "pressuresSet", kpa: kpaList }, refs);
  }

  /** The set one step on from `at` (-1 = CUSTOM, between NONE and ALL FOUR); no wrap. */
  function tyreStep(at, dir) {
    var next = at < 0 ? (dir > 0 ? 1 : 0) : Math.min(TYRE_CYCLE.length - 1, Math.max(0, at + dir));
    return next === at ? null : TYRE_CYCLE[next].set;
  }

  /** The last-pit-reading rows, keyed to TyreSet's corners. */
  var READ_CORNERS = [
    { id: "lf", key: "frontLeft", label: "LF TREAD" },
    { id: "rf", key: "frontRight", label: "RF TREAD" },
    { id: "lr", key: "rearLeft", label: "LR TREAD" },
    { id: "rr", key: "rearRight", label: "RR TREAD" },
  ];

  var octx = null;
  var headerMeta = null;
  var rows = {};
  var chipsEl = null;
  var statusEl = null;
  var readingEl = null;
  var noteEl = null;
  var wrapEl = null;
  var stallRows = null;
  var stopRows = null;
  var stallChipsEl = null;
  var bars = {};
  var live = false;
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

  function post(intent, refs) {
    if (!live) return;
    if (refs && refs.value) refs.value.setAttribute("data-busy", "true");
    fetch("/api/irpit/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: intent }),
    })
      .then(function (r) {
        return r.json().catch(function () {
          return { ok: false, error: "bad reply" };
        });
      })
      .then(function (res) {
        if (refs && refs.value) refs.value.removeAttribute("data-busy");
        if (!res || res.ok === false) flashError(refs, (res && res.error) || "not sent");
      })
      .catch(function () {
        if (refs && refs.value) refs.value.removeAttribute("data-busy");
        flashError(refs, "server not answering");
      });
  }

  function flashError(refs, message) {
    if (noteEl) {
      noteEl.textContent = message;
      noteEl.setAttribute("data-error", "true");
      cache.note = null;
    }
    if (!refs || !refs.root) return;
    refs.root.setAttribute("data-error", "true");
    setTimeout(function () {
      refs.root.removeAttribute("data-error");
    }, 1600);
  }

  /** A button that never starts an in-game-layer drag (see mfd.js stepButton). */
  function button(glyph, cls, onClick) {
    var b = document.createElement("button");
    b.className = "mfd__step" + (cls ? " " + cls : "");
    b.type = "button";
    b.textContent = glyph;
    ["pointerdown", "mousedown", "touchstart"].forEach(function (evt) {
      b.addEventListener(evt, function (e) {
        e.stopPropagation();
      });
    });
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  /** LABEL … VALUE [controls]. `controls(refs)` returns the buttons. */
  function makeRow(parent, id, label, cat, controls) {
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
    var refs = { root: row, label: l, value: v, buttons: [] };
    if (controls) {
      var c = document.createElement("span");
      c.className = "mfd__ctrls";
      controls(refs).forEach(function (b) {
        c.appendChild(b);
        refs.buttons.push(b);
      });
      row.appendChild(c);
    }
    parent.appendChild(row);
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
    // So a whole group can be hidden (the stall view swaps two of them).
    r.groupEl = g;
    return r;
  }

  /** A thin bar under a row; `fill.style.width` is the reading. */
  function bar(parent, kind) {
    var b = document.createElement("div");
    b.className = "irpit__bar";
    b.setAttribute("data-kind", kind);
    var fill = document.createElement("div");
    fill.className = "irpit__bar-fill";
    b.appendChild(fill);
    parent.appendChild(b);
    return { root: b, fill: fill };
  }

  function setHidden(el, key, hide) {
    if (!el || cache[key] === hide) return;
    cache[key] = hide;
    if (hide) el.setAttribute("hidden", "");
    else el.removeAttribute("hidden");
  }

  function setBar(b, key, fraction) {
    var pct = Math.round(Math.min(1, Math.max(0, fraction)) * 1000) / 10 + "%";
    if (cache[key] === pct) return;
    cache[key] = pct;
    b.fill.style.width = pct;
  }

  /** 312.5 → "5:13": rounded up, as iRacing's own box shows it. */
  function clockText(sec) {
    var s = Math.ceil(sec);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ":" + (r < 10 ? "0" : "") + r;
  }

  /** Fuel in the driver's own unit (iRacing DisplayUnits). */
  function fuelText(litres, imperial) {
    return imperial ? (litres * GAL_PER_L).toFixed(1) + " gal" : litres.toFixed(1) + " L";
  }

  /** A per-lap burn in the sim's unit: "2.61 L" or "0.69 gal". */
  function perLapText(litres, imperial) {
    return imperial ? (litres * GAL_PER_L).toFixed(2) + " gal" : litres.toFixed(2) + " L";
  }

  function buildOpacity(root, params) {
    var v = parseFloat(params.get("opacity"));
    if (isFinite(v)) root.style.opacity = String(Math.min(1, Math.max(0.15, v)));
  }

  /* ---- when it shows ---------------------------------------------------- */
  var panelRoot = null;
  var showMode = "pits";
  var modePinned = false;
  var hiddenCache = null;

  /** On pit road, in the stall, or mid-stop: when `pits` mode brings it up. */
  function inPitLane(frame, s) {
    if (s && (s.active || s.status === "inProgress")) return true;
    var p = frame.player || {};
    if (p.pit && p.pit.phase && p.pit.phase !== "none") return true;
    var st = frame.standings || [];
    for (var i = 0; i < st.length; i++) if (st[i] && st[i].isPlayer) return !!st[i].inPit;
    return false;
  }

  function applyShown(frame, s) {
    if (!panelRoot) return;
    var editing = document.body && document.body.classList.contains("ig-editing");
    // A press of a bound pit-menu button holds the panel up for a few seconds
    // (server/irPitCursor.ts), so the driver sees the row before changing it.
    var held = !!(s && s.bindCursor && s.bindCursor.reveal);
    var hide = !editing && showMode !== "always" && !held && !inPitLane(frame, s);
    if (hiddenCache === hide) return;
    hiddenCache = hide;
    panelRoot.setAttribute("data-autohide", hide ? "true" : "false");
  }

  function init(root, ctx) {
    octx = ctx;
    panelRoot = root;
    hiddenCache = null;
    var q = new URLSearchParams(window.location.search).get("irpit");
    if (q === "always" || q === "pits") {
      showMode = q;
      modePinned = true;
    }
    if (!modePinned && window.ApexAppearance && window.ApexAppearance.onModes) {
      window.ApexAppearance.onModes(function (modes) {
        showMode = modes && modes.irpit === "always" ? "always" : "pits";
        hiddenCache = null;
      });
    }
    headerMeta = root.querySelector('[data-role="meta"]');
    var mount = root.querySelector('[data-role="mount"]');
    mount.innerHTML = "";
    rows = {};
    cache = {};
    buildOpacity(root, new URLSearchParams(window.location.search));

    wrapEl = document.createElement("div");
    wrapEl.className = "mfd__wrap irpit";

    // Leads the panel while the car is in its stall; hidden everywhere else.
    stallRows = group(wrapEl, "In pit stall");
    stallRows.groupEl.className += " irpit__stall";
    stallRows.groupEl.setAttribute("hidden", "");
    makeRow(stallRows, "stallElapsed", "ELAPSED", "service", null);
    makeRow(stallRows, "stallReq", "REQ REPAIRS", "brake", null);
    bars.req = bar(stallRows, "req");
    makeRow(stallRows, "stallOpt", "OPT REPAIRS", "other", null);
    bars.opt = bar(stallRows, "opt");
    makeRow(stallRows, "stallService", "SERVICE", "service", null);
    stallChipsEl = document.createElement("div");
    stallChipsEl.className = "damage__svc";
    stallRows.appendChild(stallChipsEl);
    makeRow(stallRows, "stallTyres", "TYRES", "tyre", null);
    makeRow(stallRows, "stallFuel", "FUEL", "fuel", null);
    bars.fuel = bar(stallRows, "fuel");

    // Grouped like iRacing's own pit black box: its Fuel page (add, auto
    // fuel, fast repair), then its Tires page.
    var svc = group(wrapEl, "Fuel");
    makeRow(svc, "fuel", "FUEL", "fuel", function (refs) {
      return [
        button("−", "", function () {
          post({ kind: "fuelDelta", litres: -fuelStepL() }, refs);
        }),
        button("+", "", function () {
          post({ kind: "fuelDelta", litres: fuelStepL() }, refs);
        }),
        button("✓", "irpit__toggle", function () {
          post({ kind: "fuelToggle" }, refs);
        }),
      ];
    });
    // Read-only: the burn the fuel numbers stand on — measured this session,
    // or before the first timed lap iRacing's own history for this car here.
    makeRow(svc, "burn", "FUEL / LAP", "fuel", null);
    // Litres to ADD (not the total to finish): the shortfall plus one lap of
    // burn in hand, capped at the tank's free space — what SET books.
    makeRow(svc, "finish", "ADD TO FINISH", "fuel", function (refs) {
      return [
        button("SET", "irpit__wide", function () {
          post({ kind: "fuelToFinish" }, refs);
        }),
      ];
    });
    makeRow(svc, "fastRepair", "FAST REPAIR", "brake", function (refs) {
      return [
        button("✓", "irpit__toggle", function () {
          post({ kind: "fastRepair" }, refs);
        }),
      ];
    });

    var tyreGroup = group(wrapEl, "Tyres");
    // Which tyres get changed, as one word; − / + step through TYRE_CYCLE.
    makeRow(tyreGroup, "tyres", "TYRES", "tyre", function (refs) {
      return [
        button("−", "", function () {
          var set = tyreStep(tyreChoice, -1);
          if (set) post({ kind: "tyres", set: set }, refs);
        }),
        button("+", "", function () {
          var set = tyreStep(tyreChoice, 1);
          if (set) post({ kind: "tyres", set: set }, refs);
        }),
      ];
    });
    // The cold pressures of the tyres TYRES has ticked (all four when none
    // are), each keeping its own split.
    makeRow(tyreGroup, "pressure", "PRESSURE", "pressure", function (refs) {
      return [
        button("−", "", function () {
          postPressures(-PRESSURE_STEP_KPA, refs);
        }),
        button("+", "", function () {
          postPressures(PRESSURE_STEP_KPA, refs);
        }),
      ];
    });
    // Every tyre on its own row: hidden until that setting asks for them.
    CORNERS.forEach(function (c) {
      makeRow(tyreGroup, c.id, c.label, "pressure", function (refs) {
        return [
          button("−", "", function () {
            post({ kind: "pressure", corner: c.id, deltaKpa: -PRESSURE_STEP_KPA }, refs);
          }),
          button("+", "", function () {
            post({ kind: "pressure", corner: c.id, deltaKpa: PRESSURE_STEP_KPA }, refs);
          }),
          button("✓", "irpit__toggle", function () {
            post({ kind: "tyre", corner: c.id }, refs);
          }),
        ];
      }).root.setAttribute("hidden", "");
    });
    // The compound for the stop, on cars that carry more than one (dry / wet).
    // Hidden until the sim publishes a choice.
    makeRow(tyreGroup, "nextCompound", "NEXT COMPOUND", "tyre", function (refs) {
      return [
        button("−", "", function () {
          post({ kind: "compound", delta: -1 }, refs);
        }),
        button("+", "", function () {
          post({ kind: "compound", delta: 1 }, refs);
        }),
      ];
    }).root.setAttribute("hidden", "");

    var other = group(wrapEl, "Service");
    makeRow(other, "tearoff", "TEAR-OFF", "other", function (refs) {
      return [
        button("✓", "irpit__toggle", function () {
          post({ kind: "tearoff" }, refs);
        }),
      ];
    });
    // Every tyre on its own row only: easy to hit by accident in the short list.
    makeRow(other, "clear", "CLEAR ALL", "service", function (refs) {
      return [
        button("CLEAR", "irpit__wide", function () {
          post({ kind: "clear" }, refs);
        }),
      ];
    }).root.setAttribute("hidden", "");

    var stop = group(wrapEl, "This stop");
    stopRows = stop;
    statusEl = document.createElement("div");
    statusEl.className = "irpit__status";
    stop.appendChild(statusEl);
    chipsEl = document.createElement("div");
    chipsEl.className = "damage__svc";
    stop.appendChild(chipsEl);

    // iRacing sends tyre temps and wear only while the car is in its stall, so
    // this block replaced the Tyre Temps widget on iRacing (2026-12-01): the
    // panel is up on pit road, which is exactly when the reading is fresh.
    var tread = group(wrapEl, "Last pit reading");
    readingEl = document.createElement("div");
    readingEl.className = "irpit__status irpit__reading";
    tread.appendChild(readingEl);
    makeRow(tread, "compound", "COMPOUND", "tyre", null);
    READ_CORNERS.forEach(function (c) {
      makeRow(tread, "read_" + c.id, c.label, "tyre", null);
    });

    noteEl = document.createElement("div");
    noteEl.className = "mfd__penalty-note irpit__note";
    wrapEl.appendChild(noteEl);

    mount.appendChild(wrapEl);
  }

  function item(s, id) {
    for (var i = 0; i < s.items.length; i++) if (s.items[i].id === id) return s.items[i];
    return null;
  }

  function kpa(v) {
    return typeof v === "number" && v > 0 ? v : -1;
  }

  function setLive(on) {
    if (cache.live === on) return;
    cache.live = on;
    live = on;
    Object.keys(rows).forEach(function (k) {
      rows[k].buttons.forEach(function (b) {
        b.disabled = !on;
      });
    });
    if (wrapEl) wrapEl.setAttribute("data-live", on ? "true" : "false");
  }

  /**
   * Draws where the bound pit-menu buttons are aimed. `cur` is
   * `pitService.bindCursor`, or null when there is none to draw (commands off,
   * not in the car).
   */
  function applyCursor(cur) {
    var id = cur && live ? String(cur.row || "") : "";
    var rejected = !!(id && cur.rejected);
    var sig = id + (rejected ? "|x" : "");
    if (cache.cursor === sig) return;
    var wasRejected = typeof cache.cursor === "string" && cache.cursor.indexOf("|x") !== -1;
    cache.cursor = sig;
    var pressure = /\.p$/.test(id);
    var base = id.replace(/\.p$/, "");
    var target = CURSOR_ROW[base] || base;
    Object.keys(rows).forEach(function (k) {
      var root = rows[k].root;
      if (k === target) root.setAttribute("data-selected", "true");
      else root.removeAttribute("data-selected");
      if (k === target && rejected) root.setAttribute("data-rejected", "true");
      else root.removeAttribute("data-rejected");
    });
    CORNERS.forEach(function (c) {
      var r = rows[c.id];
      var sel = c.id === target;
      // The label names the half of the row the ± will change.
      r.label.textContent = sel && pressure ? c.pressure : c.label;
      if (sel) r.root.setAttribute("data-part", pressure ? "pressure" : "tyre");
      else r.root.removeAttribute("data-part");
    });
    if (rejected && !wasRejected && noteEl) {
      noteEl.textContent = "iRacing did not change that: at its limit, or not available on this car or in this session.";
      noteEl.setAttribute("data-error", "true");
      cache.note = null;
    }
  }

  function finiteTemp(v) {
    // -1 is UNKNOWN_VALUE (types.ts), never a real carcass temperature.
    return typeof v === "number" && isFinite(v) && v !== -1 && v > -50 && v < 400;
  }

  /** "78 · 81 · 80°" (inner · middle · outer), or the corner average alone. */
  function tempsText(t, fmt) {
    var f =
      fmt && fmt.temp
        ? fmt.temp
        : function (c) {
            return Math.round(c) + "°";
          };
    if (finiteTemp(t.innerC) && finiteTemp(t.middleC) && finiteTemp(t.outerC)) {
      return [t.innerC, t.middleC, t.outerC]
        .map(function (c) {
          return f(c).replace("°", "");
        })
        .join(" · ") + "°";
    }
    return finiteTemp(t.tempC) ? f(t.tempC) : "—";
  }

  /**
   * The last pit-stall tyre reading: compound (and sets left, which IS live),
   * then each corner's tread left and carcass temps across the tread.
   */
  function updateReading(frame, ctx) {
    if (!readingEl) return;
    var tyres = (frame.player || {}).tyres;
    var fmt = ctx && ctx.fmt;
    var corners = READ_CORNERS.map(function (c) {
      return tyres ? tyres[c.key] : null;
    });
    var have = corners.every(function (t) {
      return t && finiteTemp(t.tempC);
    });
    var age = tyres && typeof tyres.readingAgeSec === "number" && tyres.readingAgeSec >= 0 ? tyres.readingAgeSec : null;

    var comp = (tyres && tyres.frontLeft && tyres.frontLeft.compound) || "—";
    var sets =
      tyres && typeof tyres.setsLeft === "number" && tyres.setsLeft >= 0
        ? " · " + tyres.setsLeft + (tyres.setsLeft === 1 ? " SET LEFT" : " SETS LEFT")
        : "";
    critText(rows.compound.value, "compound", (comp + sets).toUpperCase());

    READ_CORNERS.forEach(function (c, i) {
      var t = corners[i];
      var txt = "—";
      if (have) {
        var wear = typeof t.wear === "number" && t.wear >= 0 && t.wear <= 1 ? Math.round(t.wear * 100) + "%" : "—";
        txt = wear + "   " + tempsText(t, fmt);
      }
      // Written plainly, not glowed: the whole block changes at once in the
      // stall and four corners flashing together says nothing.
      setText(rows["read_" + c.id].value, "read_" + c.id, txt);
    });

    var line;
    if (!have) {
      line = "None yet. iRacing sends tyre temps and wear only while you sit in your pit stall.";
    } else if (age === null || age < 60) {
      line = "Taken in the stall just now. Temps inner · middle · outer.";
    } else {
      line = "Taken in the stall " + Math.floor(age / 60) + " min ago. Temps inner · middle · outer.";
    }
    setText(readingEl, "reading", line);
  }

  /**
   * The IN PIT STALL block. `st` is `pitService.stall`, present only while
   * the car is in its stall; absent, the block is hidden and "This stop" is
   * back.
   */
  function updateStall(frame, s) {
    var st = s && s.stall ? s.stall : null;
    setHidden(stallRows.groupEl, "stallHidden", !st);
    setHidden(stopRows.groupEl, "stopHidden", !!st);
    if (!st) return;
    setText(rows.stallElapsed.value, "stallElapsed", st.elapsedSec >= 0 ? st.elapsedSec.toFixed(1) + " s" : "—");

    // Required repairs: on the clock, finished, or never there this visit.
    var reqOn = st.repairSec > 0;
    var reqEver = st.repairTotalSec > 0;
    setHidden(rows.stallReq.root, "reqHidden", !reqEver);
    setHidden(bars.req.root, "reqBarHidden", !reqEver);
    if (reqEver) {
      setText(rows.stallReq.value, "stallReq", reqOn ? clockText(st.repairSec) : "✓ DONE");
      rows.stallReq.root.setAttribute("data-svc", reqOn ? "requested" : "done");
      setBar(bars.req, "reqBar", reqOn ? st.repairSec / st.repairTotalSec : 0);
    }
    // Optional repairs wait for the required ones.
    var optOn = st.optRepairSec > 0;
    var optEver = st.optRepairTotalSec > 0;
    setHidden(rows.stallOpt.root, "optHidden", !optEver);
    setHidden(bars.opt.root, "optBarHidden", !optEver);
    if (optEver) {
      setText(
        rows.stallOpt.value,
        "stallOpt",
        optOn ? clockText(st.optRepairSec) + (reqOn ? " · WAITING" : "") : "✓ DONE",
      );
      rows.stallOpt.root.setAttribute("data-svc", optOn ? "requested" : "done");
      rows.stallOpt.root.setAttribute("data-waiting", optOn && reqOn ? "true" : "false");
      setBar(bars.opt, "optBar", optOn ? st.optRepairSec / st.optRepairTotalSec : 0);
    }

    // The crew's jobs: each PitSvFlags bit clears as that job is done.
    var booked = 0;
    var done = 0;
    var sig = "";
    s.items.forEach(function (it) {
      if (it.state !== "off") booked++;
      if (it.state === "done") done++;
      sig += it.id + ":" + it.state + "|";
    });
    setText(
      rows.stallService.value,
      "stallService",
      booked === 0 ? "NOTHING BOOKED" : done === booked ? "✓ DONE" : done + " OF " + booked + " DONE",
    );
    rows.stallService.root.setAttribute("data-svc", booked > 0 && done === booked ? "done" : "requested");
    if (cache.stallChips !== sig) {
      cache.stallChips = sig;
      stallChipsEl.textContent = "";
      // Rebuilt, not patched: seven chips, and only when a state changes.
      s.items.forEach(function (it) {
        var chip = document.createElement("span");
        chip.className = "damage__svc-chip";
        chip.setAttribute("data-state", it.state);
        chip.textContent = it.id === "fastRepair" ? "FR" : it.label;
        stallChipsEl.appendChild(chip);
      });
    }

    // Tyres: how many are being changed, and the compound going on.
    var tyreBooked = 0;
    var tyreDone = 0;
    CORNERS.forEach(function (c) {
      var it = item(s, c.id);
      if (it && it.state !== "off") tyreBooked++;
      if (it && it.state === "done") tyreDone++;
    });
    var tyres = (frame.player || {}).tyres;
    var fitted = tyres && tyres.frontLeft && tyres.frontLeft.compound ? String(tyres.frontLeft.compound).toUpperCase() : "";
    var next = s.compound ? String(s.compound).toUpperCase() : "";
    var change = tyreBooked && fitted && next ? "  " + fitted + " » " + next : "";
    setText(
      rows.stallTyres.value,
      "stallTyres",
      tyreBooked === 0 ? "KEEP" : (tyreDone === tyreBooked ? "✓ " : tyreDone + " OF ") + tyreBooked + (tyreDone === tyreBooked ? " CHANGED" : "") + change,
    );
    rows.stallTyres.root.setAttribute("data-on", tyreBooked ? "true" : "false");

    // Fuel: what is in the tank now, and what is still booked to go in.
    var fu = frame.fuel || {};
    var fuelIt = item(s, "fuel");
    var level = typeof fu.levelLiters === "number" && fu.levelLiters >= 0 ? fu.levelLiters : -1;
    var tail =
      fuelIt && fuelIt.state === "done"
        ? " · ✓ FILLED"
        : fuelIt && fuelIt.state === "requested"
          ? s.fuelAddL > 0
            ? " · +" + fuelText(s.fuelAddL, s.imperial).replace(/ (gal|L)$/, "")
            : " · FILLING"
          : "";
    setText(rows.stallFuel.value, "stallFuel", (level >= 0 ? fuelText(level, s.imperial) : "—") + tail);
    var cap = typeof fu.capacityLiters === "number" && fu.capacityLiters > 0 ? fu.capacityLiters : -1;
    setHidden(bars.fuel.root, "fuelBarHidden", !(level >= 0 && cap > 0));
    if (level >= 0 && cap > 0) setBar(bars.fuel, "fuelBar", level / cap);
  }

  function update(frame, ctx) {
    var p = frame.player || {};
    var s = p.pitService;
    var r = p.repair;
    applyShown(frame, s);
    updateReading(frame, ctx);
    updateStall(frame, s);
    if (!s) {
      setLive(false);
      applyCursor(null);
      setText(headerMeta, "meta", "NOT IN CAR");
      setText(statusEl, "status", "Waiting for iRacing — get in the car.");
      return;
    }
    setLive(s.commandsEnabled === true);
    imperialNow = s.imperial === true;
    applyCursor(s.bindCursor || null);

    // A stop in progress shows the crew's progress (requested = still to do);
    // otherwise these rows are the booked menu.
    var inStop = s.active || s.status === "complete";
    var fuel = item(s, "fuel");
    var fuelOn = fuel && fuel.state !== "off";
    critText(
      rows.fuel.value,
      "fuel",
      s.autoFuel
        ? "AUTO"
        : fuelOn
          ? s.fuelAddL >= 0
            ? // In the unit the sim's own box shows: a driver on English
              // units reads gallons first (the buttons step half gallons
              // then), with the whole litres the command carries beside them.
              s.imperial
                ? "+" + (s.fuelAddL * GAL_PER_L).toFixed(1) + " gal · " + Math.round(s.fuelAddL) + " L"
                : "+" + Math.round(s.fuelAddL) + " L"
            : "FILL"
          : "NO FUEL",
    );
    rows.fuel.root.setAttribute("data-on", fuelOn || s.autoFuel ? "true" : "false");
    var fu = frame.fuel || {};
    critText(
      rows.burn.value,
      "burn",
      fu.perLapAvgLiters > 0
        ? perLapText(fu.perLapAvgLiters, s.imperial) + (fu.perLapEstimated ? " · HISTORY" : "")
        : fu.historyPerLapLiters > 0
          ? perLapText(fu.historyPerLapLiters, s.imperial) + " · HISTORY"
          : "—",
    );
    var need = frame.fuel && frame.fuel.addToFinishLiters;
    critText(
      rows.finish.value,
      "finish",
      typeof need === "number" && need >= 0
        ? (s.imperial ? (Math.ceil(need) * GAL_PER_L).toFixed(1) + " gal" : Math.ceil(need) + " L") + " · +1 LAP"
        : "—",
    );

    // The row layout the bound buttons walk: one TYRES + one PRESSURE row, or
    // every tyre on its own row with CLEAR ALL.
    var perTyre = s.perTyreRows === true;
    setHidden(rows.tyres.root, "hideTyres", perTyre);
    setHidden(rows.pressure.root, "hidePressure", perTyre);
    setHidden(rows.clear.root, "hideClear", !perTyre);
    CORNERS.forEach(function (c) {
      setHidden(rows[c.id].root, "hide_" + c.id, !perTyre);
    });

    var on = 0;
    var ticked = [];
    CORNERS.forEach(function (c, i) {
      var it = item(s, c.id);
      var state = it ? it.state : "off";
      if (state !== "off") on++;
      if (state === "requested" || state === "done") ticked.push(c.id);
      var pk = kpa(s.pressuresKpa && s.pressuresKpa[i]);
      lastKpa[i] = pk;
      var press = pk > 0 ? Math.round(pk) + " kPa · " + (pk * PSI_PER_KPA).toFixed(1) : "—";
      var word = state === "done" ? "✓ DONE" : state === "requested" ? (inStop ? "ON IT" : "CHANGE") : "KEEP";
      critText(rows[c.id].value, c.id, word + "  " + press);
      rows[c.id].root.setAttribute("data-on", state === "off" ? "false" : "true");
      rows[c.id].root.setAttribute("data-svc", state);
    });
    tyreChoice = tyreChoiceOf(s);
    critText(rows.tyres.value, "tyres", tyreChoice >= 0 ? TYRE_CYCLE[tyreChoice].label : "CUSTOM");
    rows.tyres.root.setAttribute("data-on", on > 0 ? "true" : "false");
    // The tyres PRESSURE will move, then their figure (one when they match,
    // else the spread) in the sim's unit: "FRONTS 21.0–22.0 psi", "ALL FOUR
    // 165 kPa"; a CUSTOM pick names its corners ("LF RR 23.9 psi").
    pressureCorners = ticked.length ? ticked : ["lf", "rf", "lr", "rr"];
    var pressures = [];
    CORNERS.forEach(function (c, i) {
      if (pressureCorners.indexOf(c.id) !== -1 && lastKpa[i] > 0) pressures.push(lastKpa[i]);
    });
    var who = !ticked.length ? "ALL FOUR" : tyreChoice >= 0 ? TYRE_CYCLE[tyreChoice].label : ticked.join(" ").toUpperCase();
    var pressText = "—";
    if (pressures.length) {
      var lo = Math.min.apply(null, pressures);
      var hi = Math.max.apply(null, pressures);
      var unit = function (v) {
        return s.imperial ? (v * PSI_PER_KPA).toFixed(1) : String(Math.round(v));
      };
      pressText = who + " " + (unit(lo) === unit(hi) ? unit(lo) : unit(lo) + "–" + unit(hi)) + (s.imperial ? " psi" : " kPa");
    }
    critText(rows.pressure.value, "pressure", pressText);
    var choice = s.compounds && typeof s.compoundIdx === "number" ? s.compounds[s.compoundIdx] : "";
    if (cache.hasChoice !== !!s.compounds) {
      cache.hasChoice = !!s.compounds;
      if (s.compounds) rows.nextCompound.root.removeAttribute("hidden");
      else rows.nextCompound.root.setAttribute("hidden", "");
    }
    critText(rows.nextCompound.value, "nextCompound", choice ? String(choice).toUpperCase() : "—");

    var to = item(s, "tearoff");
    critText(rows.tearoff.value, "tearoff", !to || to.state === "off" ? "NO" : to.state === "done" ? "✓ DONE" : "YES");
    rows.tearoff.root.setAttribute("data-on", to && to.state !== "off" ? "true" : "false");
    var fr = item(s, "fastRepair");
    var left =
      r && r.fastRepairsUnlimited
        ? " (∞)"
        : r && typeof r.fastRepairsLeft === "number" && r.fastRepairsLeft >= 0
          ? " (" + r.fastRepairsLeft + " left)"
          : "";
    // None left: iRacing ignores the request (and the bound + is refused
    // before it is sent, server/irPitCursor.ts), so the row says why.
    var noneLeft = !!(r && !r.fastRepairsUnlimited && r.fastRepairsLeft === 0) && (!fr || fr.state === "off");
    critText(
      rows.fastRepair.value,
      "fr",
      noneLeft ? "NONE LEFT" : (!fr || fr.state === "off" ? "NO" : fr.state === "done" ? "✓ DONE" : "YES") + left,
    );
    rows.fastRepair.root.setAttribute("data-on", fr && fr.state !== "off" ? "true" : "false");
    critText(rows.clear.value, "clear", "");

    /* ---- this stop ---- */
    var sig = s.items
      .map(function (it) {
        return it.id + ":" + it.state;
      })
      .join("|");
    if (cache.chips !== sig) {
      cache.chips = sig;
      chipsEl.textContent = "";
      s.items.forEach(function (it) {
        var chip = document.createElement("span");
        chip.className = "damage__svc-chip";
        chip.setAttribute("data-state", it.state);
        chip.textContent = it.id === "fastRepair" ? "FR" : it.label;
        chipsEl.appendChild(chip);
      });
    }
    var STATUS = {
      tooFarLeft: "TOO FAR LEFT",
      tooFarRight: "TOO FAR RIGHT",
      tooFarForward: "TOO FAR FORWARD",
      tooFarBack: "TOO FAR BACK",
      badAngle: "BAD ANGLE",
      cantFixThat: "CAN'T FIX THAT",
    };
    var status;
    var meta;
    if (r && r.towSec > 0) {
      status = "Towing to the pits — " + Math.ceil(r.towSec) + " s";
      meta = "TOW " + Math.ceil(r.towSec) + "s";
    } else if (STATUS[s.status]) {
      status = "Crew can't start: " + STATUS[s.status];
      meta = STATUS[s.status];
    } else if (s.active) {
      status = "Crew working — " + (s.elapsedSec >= 0 ? s.elapsedSec.toFixed(1) : "0") + " s";
      meta = "BOX " + (s.elapsedSec >= 0 ? Math.floor(s.elapsedSec) : 0) + "s";
    } else if (s.status === "complete") {
      status = "Stop complete" + (s.lastStopSec >= 0 ? " — " + s.lastStopSec.toFixed(1) + " s" : "") + ". Go!";
      meta = "RELEASED";
    } else {
      status = s.lastStopSec >= 0 ? "Last stop " + s.lastStopSec.toFixed(1) + " s" : "No stop yet this session";
      meta = s.items.some(function (it) {
        return it.state === "requested";
      })
        ? "BOOKED"
        : "NOTHING BOOKED";
    }
    // In the stall the header says so, unless there is something more urgent
    // to read there (a tow, the crew unable to start).
    if (s.stall && !(r && r.towSec > 0) && !STATUS[s.status]) meta = "IN PIT STALL";
    setText(statusEl, "status", status);
    setText(headerMeta, "meta", meta);
    wrapEl.setAttribute("data-stop", s.active ? "active" : s.status === "complete" ? "done" : "idle");

    var note = live
      ? "Commands go straight to iRacing's pit menu. Check the black box."
      : "Read-only. Settings → iRacing pit commands (beta) to set the stop from here.";
    if (cache.note !== note && noteEl.getAttribute("data-error") !== "true") {
      cache.note = note;
      noteEl.textContent = note;
    }
    if (noteEl.getAttribute("data-error") === "true" && !cache.errTimer) {
      cache.errTimer = setTimeout(function () {
        noteEl.removeAttribute("data-error");
        cache.errTimer = null;
        cache.note = null;
      }, 3000);
    }
  }

  window.ApexOverlay.registerWidget("irpit", {
    throttleMs: 150,
    init: init,
    update: update,
  });
})();
