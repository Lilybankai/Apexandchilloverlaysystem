/**
 * widgets/mfd-screens.js — the pages of the MFD's **Screens** style.
 * -----------------------------------------------------------------------------
 * The Screens style is LMU's own MFD idea: one panel, several pages, flicked
 * with a button — so a streamer gets the relative AND the pit menu in the
 * screen space of one. widgets/mfd.js owns the panel (page strip, which page
 * is up, the pit and aids pages, which are its own Classic sections re-homed);
 * this file owns the three pages that are NEW: a compact Relative, the four
 * Tyres, and Energy & fuel.
 *
 * Each page is `{ el, update(frame, ctx) }`, built once and written in place —
 * a fixed set of rows rather than a list that grows and shrinks, because the
 * panel is a fixed height (pages differ in natural height, and a panel that
 * jumped every flick would read as broken).
 *
 * The pure helpers are exposed on window.ApexMfdScreens so they can be checked
 * headlessly (scripts/test-mfd-screens.js) — the ApexSpeedo bargain.
 *
 * Loaded before widgets/mfd.js; mfd.js works without it (Classic only).
 */
(function () {
  "use strict";

  /** Page ids, in the default order. Same list as server/mfdScreens. */
  var IDS = ["relative", "pit", "tyres", "energy", "aids"];

  /** What the page strip calls each page. Short: five of them share 360 px. */
  var LABELS = {
    relative: "Relative",
    pit: "Pit",
    tyres: "Tyres",
    energy: "Energy",
    aids: "Aids",
  };

  /** Cars either side of you on the Relative page. 3 + you + 3 fills the panel. */
  var REL_EACH_SIDE = 3;

  var UNKNOWN = -1;
  function has(v) {
    return typeof v === "number" && isFinite(v) && v > UNKNOWN;
  }

  /* ------------------------------ pure helpers ----------------------------- */

  /**
   * The rows the Relative page draws: `REL_EACH_SIDE` cars ahead, you, and the
   * same behind, as a FIXED-length array (nulls where there is no car) so the
   * page never changes height. `list` is frame.relative, already ordered ahead
   * (top) → behind.
   */
  function relativeWindow(list, each) {
    var n = each == null ? REL_EACH_SIDE : each;
    var out = [];
    var rows = Array.isArray(list) ? list : [];
    var p = -1;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && rows[i].isPlayer) {
        p = i;
        break;
      }
    }
    for (var k = -n; k <= n; k++) {
      var at = p < 0 ? -1 : p + k;
      out.push(at >= 0 && at < rows.length ? rows[at] : null);
    }
    return out;
  }

  /** Remaining virtual energy (0..1) by slot id, from the standings. */
  function veBySlot(standings) {
    var m = {};
    if (!Array.isArray(standings)) return m;
    for (var i = 0; i < standings.length; i++) {
      var s = standings[i];
      if (s && typeof s.virtualEnergy === "number" && s.virtualEnergy >= 0) m[s.slotId] = s.virtualEnergy;
    }
    return m;
  }

  /** Whether the field is multiclass — then the position column counts in class (as relative.js). */
  function isMulticlass(frame) {
    var seen = {};
    var n = 0;
    var src = (frame && (frame.standings && frame.standings.length ? frame.standings : frame.relative)) || [];
    for (var i = 0; i < src.length; i++) {
      var c = src[i] && src[i].carClass;
      if (c && !seen[c]) {
        seen[c] = true;
        n++;
      }
    }
    return n > 1;
  }

  /*
   * Tyre colours — the SAME thresholds as the Tyre Temps widget
   * (widgets/tyres.js WINDOW_BELOW_C / WINDOW_ABOVE_C / NEAR_BELOW_C /
   * NEAR_ABOVE_C / wearBucket), so a corner
   * reads the same colour on both. scripts/test-mfd-screens.js reads tyres.js
   * and fails if the two drift apart.
   */
  var WINDOW_BELOW_C = 18;
  var WINDOW_ABOVE_C = 8;
  var NEAR_BELOW_C = 28;
  var NEAR_ABOVE_C = 16;

  function tempLamp(tempC, optimalC) {
    if (!has(tempC) || !has(optimalC)) return "unknown";
    var d = tempC - optimalC;
    if (d >= -WINDOW_BELOW_C && d <= WINDOW_ABOVE_C) return "ok";
    if (d < 0) return d >= -NEAR_BELOW_C ? "cold" : "freezing";
    return d <= NEAR_ABOVE_C ? "hot" : "burning";
  }

  function wearBucket(w) {
    if (typeof w !== "number" || w < 0) return "unknown";
    if (w > 0.4) return "good";
    if (w > 0.15) return "low";
    return "crit";
  }

  /**
   * What the Energy page shows, from frame.fuel. Virtual energy is the budget
   * that decides an LMU stint on the cars that run one, so when it is there it
   * is the hero number and fuel sits under it; otherwise fuel is the hero.
   */
  function energyView(fuel) {
    var f = fuel || {};
    var hasVe = has(f.virtualEnergyPct);
    return {
      hasVe: hasVe,
      vePct: hasVe ? f.virtualEnergyPct : null,
      vePerLap: has(f.virtualEnergyPerLapPct) ? f.virtualEnergyPerLapPct : null,
      veLaps: has(f.virtualEnergyLapsRemaining) ? f.virtualEnergyLapsRemaining : null,
      veDelta: typeof f.virtualEnergyDeltaPct === "number" && isFinite(f.virtualEnergyDeltaPct) ? f.virtualEnergyDeltaPct : null,
      fuel: has(f.levelLiters) ? f.levelLiters : null,
      capacity: has(f.capacityLiters) && f.capacityLiters > 0 ? f.capacityLiters : null,
      fuelPerLap: has(f.perLapAvgLiters) ? f.perLapAvgLiters : null,
      fuelLaps: has(f.lapsRemaining) ? f.lapsRemaining : null,
      fuelDelta:
        typeof f.fuelDeltaLiters === "number" && f.fuelDeltaLiters !== UNKNOWN && isFinite(f.fuelDeltaLiters)
          ? f.fuelDeltaLiters
          : null,
      estimated: !!f.perLapEstimated,
      pitThisLap: f.pitThisLap ? f.pitThisLapReason || "fuel" : null,
    };
  }

  /* --------------------------------- DOM ---------------------------------- */

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function setText(e, text) {
    if (e.textContent !== text) e.textContent = text;
  }

  function setAttr(e, name, value) {
    if (value == null || value === false) {
      if (e.hasAttribute(name)) e.removeAttribute(name);
    } else if (e.getAttribute(name) !== String(value)) {
      e.setAttribute(name, String(value));
    }
  }

  /** A blooming write when the runtime has one (same contract as mfd.js critText). */
  function crit(ctx, e, text) {
    if (ctx && ctx.crit) ctx.crit(e, text);
    else setText(e, text);
  }

  function signed(n, digits) {
    if (n == null) return "—";
    var s = n > 0 ? "+" : n < 0 ? "−" : "±";
    return s + Math.abs(n).toFixed(digits);
  }

  /* ---- Relative ------------------------------------------------------------ */

  function createRelativePage() {
    var root = el("div", "mfds-rel");
    var rows = [];
    for (var i = 0; i < REL_EACH_SIDE * 2 + 1; i++) {
      var r = el("div", "mfds-rel__row");
      var pos = el("span", "mfds-rel__pos");
      // Name and PIT chip share one cell, so a car in the pits never pushes
      // the VE and gap columns out of line with the rows around it.
      var who = el("span", "mfds-rel__who");
      var name = el("span", "mfds-rel__name");
      var pit = el("span", "mfds-rel__pit", "PIT");
      who.appendChild(name);
      who.appendChild(pit);
      var ve = el("span", "mfds-rel__ve");
      var veBar = el("span", "mfds-rel__vebar");
      var veFill = el("span", "mfds-rel__vefill");
      var veNum = el("span", "mfds-rel__venum");
      veBar.appendChild(veFill);
      ve.appendChild(veBar);
      ve.appendChild(veNum);
      var gap = el("span", "mfds-rel__gap");
      r.appendChild(pos);
      r.appendChild(who);
      r.appendChild(ve);
      r.appendChild(gap);
      if (i === REL_EACH_SIDE) r.setAttribute("data-player", "true");
      root.appendChild(r);
      rows.push({ root: r, pos: pos, name: name, pit: pit, ve: ve, veFill: veFill, veNum: veNum, gap: gap, cache: {} });
    }

    function update(frame, ctx) {
      var fmt = (ctx && ctx.fmt) || null;
      var win = relativeWindow(frame && frame.relative);
      var ve = veBySlot(frame && frame.standings);
      var anyVe = false;
      for (var k in ve) {
        if (Object.prototype.hasOwnProperty.call(ve, k)) {
          anyVe = true;
          break;
        }
      }
      setAttr(root, "data-ve", anyVe ? "on" : "off");
      var inClass = isMulticlass(frame);
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        var e = win[i];
        if (!e) {
          setAttr(row.root, "data-empty", "true");
          setText(row.pos, "");
          setText(row.name, "");
          setText(row.gap, "");
          setText(row.veNum, "");
          row.veFill.style.width = "0%";
          setAttr(row.root, "data-pit", null);
          setAttr(row.root, "data-yield", null);
          continue;
        }
        setAttr(row.root, "data-empty", null);
        var p = inClass && has(e.classPosition) ? e.classPosition : e.position;
        setText(row.pos, has(p) ? String(Math.round(p)) : "—");
        var cls = e.carClass || "";
        var col = cls && ctx && ctx.classColor ? ctx.classColor(cls) : "";
        if (row.cache.col !== col) {
          row.cache.col = col;
          if (col) row.root.style.setProperty("--cls", col);
          else row.root.style.removeProperty("--cls");
        }
        var title = cls && ctx && ctx.classLabel ? ctx.classLabel(cls) : "";
        if (row.cache.title !== title) {
          row.cache.title = title;
          row.pos.title = title;
        }
        var nm = e.driverName || "—";
        if (e.carNumber) nm = "#" + e.carNumber + " " + nm;
        setText(row.name, nm);
        setAttr(row.root, "data-pit", e.inPit ? "true" : null);
        // Blue flag / traffic, as the full relative marks them.
        setAttr(row.root, "data-yield", e.yieldTo ? "true" : e.trafficAhead ? "traffic" : null);
        var v = ve[e.slotId];
        if (typeof v === "number") {
          var pct = Math.round(Math.max(0, Math.min(1, v)) * 100);
          setText(row.veNum, pct + "%");
          row.veFill.style.width = pct + "%";
          setAttr(row.ve, "data-low", pct <= 10 ? "true" : null);
        } else {
          setText(row.veNum, "—");
          row.veFill.style.width = "0%";
          setAttr(row.ve, "data-low", null);
        }
        var gapText = e.isPlayer ? "—" : fmt ? fmt.relGap(e.relativeGapSec) : String(e.relativeGapSec);
        setText(row.gap, gapText);
        setAttr(row.gap, "data-dir", e.isPlayer ? null : e.relativeGapSec > 0 ? "ahead" : "behind");
      }
    }

    return { el: root, update: update };
  }

  /* ---- Tyres --------------------------------------------------------------- */

  var CORNERS = [
    { key: "frontLeft", label: "FL" },
    { key: "frontRight", label: "FR" },
    { key: "rearLeft", label: "RL" },
    { key: "rearRight", label: "RR" },
  ];

  function createTyresPage() {
    var root = el("div", "mfds-tyres");
    var head = el("div", "mfds-tyres__head");
    var compound = el("span", "mfds-tyres__compound");
    var optimal = el("span", "mfds-tyres__opt");
    head.appendChild(compound);
    head.appendChild(optimal);
    var grid = el("div", "mfds-tyres__grid");
    var cells = {};
    CORNERS.forEach(function (c) {
      var cell = el("div", "mfds-tyre");
      cell.setAttribute("data-corner", c.key);
      var top = el("div", "mfds-tyre__top");
      var lab = el("span", "mfds-tyre__label", c.label);
      var led = el("span", "mfds-tyre__led");
      top.appendChild(lab);
      top.appendChild(led);
      var temp = el("div", "mfds-tyre__temp is-crit");
      var bands = el("div", "mfds-tyre__bands");
      var bandEls = [el("span", "mfds-tyre__band"), el("span", "mfds-tyre__band"), el("span", "mfds-tyre__band")];
      bandEls.forEach(function (b) {
        bands.appendChild(b);
      });
      var stats = el("div", "mfds-tyre__stats");
      var press = el("span", "mfds-tyre__press");
      var wear = el("span", "mfds-tyre__wear");
      stats.appendChild(press);
      stats.appendChild(wear);
      var wbar = el("div", "mfds-tyre__wbar");
      var wfill = el("span", "mfds-tyre__wfill");
      wbar.appendChild(wfill);
      cell.appendChild(top);
      cell.appendChild(temp);
      cell.appendChild(bands);
      cell.appendChild(stats);
      cell.appendChild(wbar);
      grid.appendChild(cell);
      cells[c.key] = { cell: cell, led: led, temp: temp, bands: bandEls, press: press, wear: wear, wfill: wfill };
    });
    root.appendChild(head);
    root.appendChild(grid);

    function update(frame, ctx) {
      var fmt = (ctx && ctx.fmt) || null;
      var tyres = frame && frame.player ? frame.player.tyres : null;
      var comp = "";
      var opt = null;
      CORNERS.forEach(function (c) {
        var t = tyres ? tyres[c.key] : null;
        var ref = cells[c.key];
        if (!t) {
          crit(ctx, ref.temp, "—");
          setText(ref.press, "—");
          setText(ref.wear, "—");
          ref.wfill.style.width = "0%";
          setAttr(ref.cell, "data-lamp", "unknown");
          setAttr(ref.cell, "data-wear", "unknown");
          return;
        }
        if (!comp && t.compound) comp = t.compound;
        if (opt === null && has(t.optimalTempC)) opt = t.optimalTempC;
        var core = has(t.tempC) ? t.tempC : t.surfaceTempC;
        crit(ctx, ref.temp, has(core) ? (fmt ? fmt.temp(core) : Math.round(core) + "°") : "—");
        setAttr(ref.cell, "data-lamp", tempLamp(t.tempC, t.optimalTempC));
        // Across the tread, inner → outer as the car sees it (the provider has
        // already flipped the right-hand side), so a camber or pressure problem
        // reads as one hot shoulder.
        var b = [t.surfaceInnerC, t.surfaceMiddleC, t.surfaceOuterC];
        if (!has(b[0]) || !has(b[1]) || !has(b[2])) b = [t.innerC, t.middleC, t.outerC];
        var bandsOk = has(b[0]) && has(b[1]) && has(b[2]);
        for (var i = 0; i < 3; i++) {
          var lamp = bandsOk ? tempLamp(b[i], t.optimalTempC) : "unknown";
          setAttr(ref.bands[i], "data-lamp", lamp);
          ref.bands[i].title = bandsOk ? (fmt ? fmt.temp(b[i]) : Math.round(b[i]) + "°") : "";
        }
        // Pressure in the sim's own unit (LMU's garage and MFD read kPa).
        setText(ref.press, has(t.pressureKpa) ? Math.round(t.pressureKpa) + " kPa" : "— kPa");
        var hasWear = has(t.wear);
        var wp = hasWear ? Math.round(Math.max(0, Math.min(1, t.wear)) * 100) : 0;
        setText(ref.wear, hasWear ? wp + "%" : "—");
        ref.wfill.style.width = wp + "%";
        setAttr(ref.cell, "data-wear", wearBucket(hasWear ? t.wear : -1));
      });
      setText(compound, comp ? String(comp).toUpperCase() : "TYRES");
      setText(optimal, opt !== null ? "OPT " + (fmt ? fmt.temp(opt) : Math.round(opt) + "°") : "");
    }

    return { el: root, update: update };
  }

  /* ---- Energy & fuel ------------------------------------------------------- */

  function stat(label) {
    var box = el("div", "mfds-en__stat");
    var l = el("span", "mfds-en__label", label);
    var v = el("span", "mfds-en__value is-crit");
    box.appendChild(l);
    box.appendChild(v);
    return { box: box, label: l, value: v };
  }

  function createEnergyPage() {
    var root = el("div", "mfds-en");
    var alarm = el("div", "mfds-en__alarm");
    alarm.hidden = true;
    var hero = el("div", "mfds-en__hero");
    var heroLabel = el("span", "mfds-en__label");
    var heroNum = el("span", "mfds-en__big is-crit");
    var heroBar = el("div", "mfds-en__bar");
    var heroFill = el("span", "mfds-en__fill");
    heroBar.appendChild(heroFill);
    hero.appendChild(heroLabel);
    hero.appendChild(heroNum);
    hero.appendChild(heroBar);

    var veRow = el("div", "mfds-en__row mfds-en__row--ve");
    var vePer = stat("VE / lap");
    var veLaps = stat("Laps left");
    var veEnd = stat("At finish");
    veRow.appendChild(vePer.box);
    veRow.appendChild(veLaps.box);
    veRow.appendChild(veEnd.box);

    var fuelRow = el("div", "mfds-en__row");
    var fuelNow = stat("Fuel L");
    var fuelPer = stat("L / lap");
    var fuelLaps = stat("Laps left");
    var fuelEnd = stat("At finish");
    fuelRow.appendChild(fuelNow.box);
    fuelRow.appendChild(fuelPer.box);
    fuelRow.appendChild(fuelLaps.box);
    fuelRow.appendChild(fuelEnd.box);

    root.appendChild(alarm);
    root.appendChild(hero);
    root.appendChild(veRow);
    root.appendChild(fuelRow);

    function tone(e, n) {
      setAttr(e, "data-tone", n == null ? null : n < 0 ? "loss" : "gain");
    }

    function update(frame, ctx) {
      var v = energyView(frame && frame.fuel);
      setAttr(root, "data-ve", v.hasVe ? "on" : "off");
      if (v.pitThisLap) {
        setText(alarm, v.pitThisLap === "energy" ? "PIT THIS LAP — ENERGY" : "PIT THIS LAP — FUEL");
        alarm.hidden = false;
      } else if (!alarm.hidden) {
        alarm.hidden = true;
      }
      var heroPct;
      if (v.hasVe) {
        setText(heroLabel, "Virtual energy");
        crit(ctx, heroNum, Math.round(v.vePct) + "%");
        heroPct = v.vePct;
      } else {
        setText(heroLabel, "Fuel");
        crit(ctx, heroNum, v.fuel != null ? v.fuel.toFixed(1) + " L" : "—");
        heroPct = v.fuel != null && v.capacity ? (v.fuel / v.capacity) * 100 : 0;
      }
      heroFill.style.width = Math.max(0, Math.min(100, heroPct)) + "%";
      setAttr(hero, "data-low", heroPct <= 10 ? "true" : null);

      crit(ctx, vePer.value, v.vePerLap != null ? v.vePerLap.toFixed(1) + "%" : "—");
      crit(ctx, veLaps.value, v.veLaps != null ? v.veLaps.toFixed(1) : "—");
      crit(ctx, veEnd.value, v.veDelta != null ? signed(v.veDelta, 1) + "%" : "—");
      tone(veEnd.value, v.veDelta);

      crit(ctx, fuelNow.value, v.fuel != null ? v.fuel.toFixed(1) : "—");
      crit(ctx, fuelPer.value, v.fuelPerLap != null ? (v.estimated ? "~" : "") + v.fuelPerLap.toFixed(2) : "—");
      crit(ctx, fuelLaps.value, v.fuelLaps != null ? v.fuelLaps.toFixed(1) : "—");
      crit(ctx, fuelEnd.value, v.fuelDelta != null ? signed(v.fuelDelta, 1) : "—");
      tone(fuelEnd.value, v.fuelDelta);
    }

    return { el: root, update: update };
  }

  window.ApexMfdScreens = {
    IDS: IDS,
    LABELS: LABELS,
    REL_EACH_SIDE: REL_EACH_SIDE,
    WINDOW_BELOW_C: WINDOW_BELOW_C,
    WINDOW_ABOVE_C: WINDOW_ABOVE_C,
    NEAR_BELOW_C: NEAR_BELOW_C,
    NEAR_ABOVE_C: NEAR_ABOVE_C,
    relativeWindow: relativeWindow,
    veBySlot: veBySlot,
    isMulticlass: isMulticlass,
    tempLamp: tempLamp,
    wearBucket: wearBucket,
    energyView: energyView,
    createRelativePage: createRelativePage,
    createTyresPage: createTyresPage,
    createEnergyPage: createEnergyPage,
  };
})();
