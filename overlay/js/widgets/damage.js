/**
 * widgets/damage.js — what is broken, and what the sim says it costs to fix.
 * -----------------------------------------------------------------------------
 * Renders `frame.player.damage` (see src/telemetry/damage.ts, which owns every
 * threshold — nothing here decides what counts as heavy). Answers the question
 * a driver asks mid-stint and cannot answer from the cockpit: *how hurt am I,
 * and what does pitting to fix it cost me?*
 *
 * Modes, each independently switchable from the Browser Source URL:
 *
 *   ?dmg=on|off      COMPONENTS — aero and the four suspension corners, as
 *                                 severity bars. Default ON.
 *   ?repair=on|off   REPAIR     — the sim's own repair seconds, big, plus what
 *                                 the pit menu currently has selected.
 *                                 Default ON.
 *   ?brakes=on|off   DISCS      — brake disc thickness per corner, mm.
 *                                 Default OFF: it is wear, not damage, and it
 *                                 is the only channel here that is not about
 *                                 the pit decision.
 *   ?damage=list|car DESIGN     — how COMPONENTS is drawn. `list` (default) is
 *                                 the severity bars; `car` is a top-down car
 *                                 outline (see "The car design" below). Pins
 *                                 the OBS source; without it the card's Design
 *                                 dropdown (main.js WIDGET_MODES.damage) rules.
 *
 * ## The car design
 * The same answers drawn on the car instead of in rows, for a stream where the
 * viewer should get "front-left is hurt" from a glance:
 *
 *   - LMU: the bodywork is tinted by the AERO grade and each corner's
 *     suspension arms by that corner's SUSP grade, exactly the grades the bars
 *     use (src/telemetry/damage.ts). Nothing is invented: a clean car is grey.
 *   - iRacing publishes no per-part damage, so the car is tinted by what it DOES
 *     publish — repair none / optional / mandatory — as one whole, and says so
 *     under the drawing. The last hard hit is drawn as an arrow on the side it
 *     landed (`repair.lastImpactDeg`, src/telemetry/iracing/irPit.ts): where the
 *     car was struck, measured from the accelerometer, not a claim about what
 *     broke.
 *   - LMU and RaceRoom: each wheel is coloured by remaining tread, on the
 *     tyre widget's own wear buckets, with the figure beside it.
 *   - iRacing: no tread figure and no wheel colour. iRacing refreshes wear
 *     only in the pit stall, so on track it is the last pit reading: in the
 *     recorded crash race (ir-cap4) it read 100% at every corner before,
 *     through and after a 10.8 g hit. Four "100%" beside a car flagged for a
 *     mandatory repair read as "nothing is damaged", so the corner captions go
 *     and the wheels stay grey. (The Tyres widget still shows the reading,
 *     labelled as a pit reading.)
 *
 * ## The stop itself
 * Once the car is stationary in its box, the repair figure has done its job —
 * the decision is made and the driver is sitting there watching a crew. So the
 * whole hero slot switches to a countdown from the moment work begins to the
 * moment the car is released (`frame.player.pit`, see src/telemetry/types.ts).
 *
 * It counts down the length the stop was BOOKED for and then keeps going,
 * because the booked figure is a floor and not a prediction: LMU draws up to 6 s
 * of delay when the stop happens and publishes only the cap. Past zero the
 * widget says so — the alternative, freezing on 0 and hoping, is exactly the
 * kind of confident wrong number the repair figures are careful not to be.
 *
 * ## Every number here is read, not derived
 * The headline is `pitStopLength.timeInSeconds` — the sim's OWN total stop
 * length for whatever the pit menu currently has selected. It was verified equal
 * to `FixAllDamage + TwoTireChange` to eleven decimal places on a live stop,
 * which is also what settled that the sim ADDS repair and tyre time rather than
 * overlapping them. Because the total is published, this widget does no
 * arithmetic on it at all, and the repair and tyre lines beneath are the
 * components rather than a sum being shown its working.
 *
 * The real stop runs a few seconds longer than the headline: `FixRandomDelay`
 * (up to 5 s) and `RandomTireDelay` (up to 1 s) are drawn when the stop
 * happens and are in nothing the sim publishes beforehand. A stop measured at
 * 112 s against a published 107.3 is those delays, not an error.
 *
 * ## Why severity is shown raw
 * The sim reports `0..1` per component and the bars show exactly that. Remapping
 * to a "car health" percentage would mean inventing a curve, and a driver
 * deciding whether to pit is better served by the sim's own number than by our
 * interpretation of it.
 *
 * Damage moves slowly — it changes on contact, not per frame — so this runs
 * throttled rather than at broadcast rate.
 */
(function () {
  "use strict";

  /**
   * Severity above which a component is damaged at all. Matches damage.ts. The
   * minor / major / critical split is NOT here: it comes graded on the frame
   * (`damage.grades`), the one scale the engineer and the race log use too.
   */
  var NOISE_FLOOR = 0.005;

  /**
   * Nominal thickness of a new disc, mm, used ONLY to scale the brake bars.
   * The sim does not publish a new-disc reference, so this is a display scale
   * and nothing more — the millimetres beside the bar are the instrument, and
   * they are printed unmodified.
   */
  var NOMINAL_DISC_MM = 40;

  /** localStorage key for the operator's chosen opacity. */
  var OPACITY_KEY = "apex-damage-opacity";
  /** Floor, so the widget can never be dragged to fully invisible by accident. */
  var MIN_OPACITY = 0.15;

  /** Corner labels, in the sim's wheel order. */
  var CORNERS = ["FL", "FR", "RL", "RR"];

  var headerMeta = null;
  /** 'list' (the bars) or 'car' (the outline). See "The car design". */
  var design = "list";
  /** True when `?damage=` pinned the design, so the card's choice is ignored. */
  var designPinned = false;
  var modesHooked = false;
  var modeDmg = true;
  var modeRepair = true;
  var modeBrakes = false;

  var elHeroNum = null;
  var elHeroTag = null;
  var elClean = null;
  var elSel = null;
  var elTyre = null;
  var elRange = null;
  var elRepair = null;
  var elRepairVal = null;
  var elTyreVal = null;
  var elTyreNote = null;
  /** The stop countdown: the block, and the pieces of it that carry numbers. */
  var elStop = null;
  var elStopNum = null;
  var elStopUnit = null;
  var elStopTag = null;
  var elStopFill = null;
  var elStopSub = null;
  /**
   * Everything the countdown replaces while the crew is working: the repair
   * estimate and its breakdown. Kept as a list so the swap is one loop and no
   * element can be left behind showing an estimate for a stop already happening.
   */
  var planningEls = [];
  var rowsDmg = []; // { fill, val } for aero + 4 corners
  var rowsBrake = [];
  var cache = {};
  /** Shared widget context, kept so the setters can reach the glow helpers. */
  var octx = null;

  function setText(el, key, text) {
    if (!el || cache[key] === text) return;
    cache[key] = text;
    el.textContent = text;
  }

  /**
   * As setText, for a value worth a bloom when it changes — used for what the
   * pit menu has selected, which only moves when the driver moves it.
   */
  function setCritText(el, key, text) {
    if (!el || cache[key] === text) return;
    cache[key] = text;
    if (octx && octx.crit) octx.crit(el, text);
    else el.textContent = text;
  }

  /**
   * Write the stop-length estimate, blooming only when the WHOLE second moves.
   *
   * The figure is shown to a tenth and the sim's own estimate drifts constantly
   * while a stop is booked in — blooming on the text meant ~20 blooms a minute,
   * a permanent strobe on the widget that reads as a fault rather than as news.
   * A whole second of pit time appearing or disappearing is the real event.
   */
  function setHeroSeconds(el, key, text, sec) {
    setText(el, key, text);
    // A dash is "no figure", not a cost: muted, not the repair figure's red.
    setAttr(el, key + "_empty", "data-empty", text === "—" ? "true" : "false");
    if (!el || !octx || !octx.critPulse) return;
    if (typeof sec !== "number" || !isFinite(sec) || sec < 0) return;
    var step = Math.round(sec);
    if (cache[key + "_step"] === step) return;
    var first = cache[key + "_step"] === undefined;
    cache[key + "_step"] = step;
    if (!first) octx.critPulse(el);
  }

  function setAttr(el, key, name, value) {
    if (!el || cache[key] === value) return;
    cache[key] = value;
    el.setAttribute(name, value);
  }

  function setWidth(el, key, pct) {
    if (!el || cache[key] === pct) return;
    cache[key] = pct;
    el.style.width = pct + "%";
  }

  /**
   * One labelled severity/measure row: LABEL [====----] VALUE.
   * Shared by the damage and brake modes — same geometry, different scale.
   */
  function makeRow(parent, label) {
    var row = document.createElement("div");
    row.className = "damage__row";

    var lab = document.createElement("span");
    lab.className = "damage__label";
    lab.textContent = label;

    var track = document.createElement("span");
    track.className = "damage__track";
    var fill = document.createElement("span");
    fill.className = "damage__fill";
    fill.setAttribute("data-state", "none");
    track.appendChild(fill);

    var val = document.createElement("span");
    val.className = "damage__val";
    val.textContent = "—";

    row.appendChild(lab);
    row.appendChild(track);
    row.appendChild(val);
    parent.appendChild(row);
    return { fill: fill, val: val };
  }

  function makeSep(parent) {
    var sep = document.createElement("div");
    sep.className = "damage__sep";
    parent.appendChild(sep);
    return sep;
  }

  /**
   * Hover-revealed opacity slider — the same contract as the motion widget's
   * (widgets/motion.js), including the pointerdown guard that stops the in-game
   * layer treating a slider drag as a widget drag.
   */
  function buildOpacityControl(root, params) {
    var applyOpacity = function (v) {
      root.style.setProperty("--damage-op", String(v));
      root.setAttribute("data-transparent", v < 1 ? "true" : "false");
    };

    var stored = null;
    try {
      var raw = localStorage.getItem(OPACITY_KEY);
      if (raw !== null && isFinite(parseFloat(raw))) stored = parseFloat(raw);
    } catch (e) {
      /* private mode — the slider still works, it just won't persist */
    }
    var fromUrl = parseFloat(params.get("opacity"));
    var initial = isFinite(fromUrl) ? fromUrl : stored !== null ? stored : 1;
    initial = Math.min(1, Math.max(MIN_OPACITY, initial));

    var bar = document.createElement("div");
    bar.className = "damage__opacity";

    var label = document.createElement("span");
    label.className = "damage__opacity-label";
    label.textContent = "OPACITY";

    var slider = document.createElement("input");
    slider.className = "damage__opacity-range";
    slider.type = "range";
    slider.min = String(Math.round(MIN_OPACITY * 100));
    slider.max = "100";
    slider.step = "1";
    slider.value = String(Math.round(initial * 100));

    var readout = document.createElement("span");
    readout.className = "damage__opacity-val";
    readout.textContent = slider.value + "%";

    slider.addEventListener("input", function () {
      var v = Math.min(1, Math.max(MIN_OPACITY, Number(slider.value) / 100));
      applyOpacity(v);
      readout.textContent = Math.round(v * 100) + "%";
      try {
        localStorage.setItem(OPACITY_KEY, String(v));
      } catch (e) {
        /* ignore */
      }
    });

    ["pointerdown", "mousedown", "touchstart"].forEach(function (evt) {
      bar.addEventListener(evt, function (e) {
        e.stopPropagation();
      });
    });

    bar.appendChild(label);
    bar.appendChild(slider);
    bar.appendChild(readout);

    // Zero-height positioning context appended after the body — see the same
    // note in widgets/motion.js for why .widget itself cannot be the anchor.
    var anchor = document.createElement("div");
    anchor.className = "damage__opacity-anchor";
    anchor.appendChild(bar);
    root.appendChild(anchor);
    applyOpacity(initial);
  }

  function init(root, ctx) {
    headerMeta = root.querySelector('[data-role="meta"]');
    var mount = root.querySelector('[data-role="mount"]');
    mount.innerHTML = "";
    rowsDmg = [];
    rowsBrake = [];
    planningEls = [];
    componentEls = [];
    car = null;
    ir = null;
    irShown = null;
    planningVisible = true;
    wasWorking = false;
    workEndedAt = 0;
    lastElapsedSec = -1;
    cache = {};

    var params = new URLSearchParams(window.location.search);
    var isOff = function (name) {
      var v = (params.get(name) || "").toLowerCase();
      return v === "off" || v === "0" || v === "false";
    };
    var isOn = function (name) {
      var v = (params.get(name) || "").toLowerCase();
      return v === "on" || v === "1" || v === "true";
    };
    // Damage and repair default ON (absent param = on); brakes default OFF and
    // must be asked for, since it is wear rather than damage.
    modeDmg = !isOff("dmg");
    modeRepair = !isOff("repair");
    modeBrakes = isOn("brakes");
    initDesign(params);

    buildOpacityControl(root, params);

    if (!modeDmg && !modeRepair && !modeBrakes) {
      mount.innerHTML =
        '<div class="placeholder">All damage modes are off ' +
        "(?dmg / ?repair / ?brakes)</div>";
      return;
    }

    var wrap = document.createElement("div");
    wrap.className = "damage__wrap";

    if (modeRepair) {
      // The headline answer, and the reason the widget exists. Two states share
      // this slot: a repair cost when damaged, a clean marker when not.
      var hero = document.createElement("div");
      hero.className = "damage__hero";

      elHeroNum = document.createElement("span");
      elHeroNum.className = "damage__hero-num is-crit";
      elHeroNum.textContent = "—";

      var unit = document.createElement("span");
      unit.className = "damage__hero-unit";
      // "s", like every other duration on the widget ("expect 19.6–20.6s").
      unit.textContent = "s";

      elHeroTag = document.createElement("span");
      elHeroTag.className = "damage__hero-tag";
      elHeroTag.textContent = "TO REPAIR";

      hero.appendChild(elHeroNum);
      hero.appendChild(unit);
      hero.appendChild(elHeroTag);
      wrap.appendChild(hero);

      // The honest range. The headline is a floor: the sim draws a random delay
      // when the stop happens and publishes only its cap, so this says how much
      // slack it has left itself rather than pretending the floor is a
      // prediction.
      elRange = document.createElement("div");
      elRange.className = "damage__range";
      elRange.hidden = true;
      wrap.appendChild(elRange);

      elClean = document.createElement("div");
      elClean.className = "damage__clean";
      elClean.hidden = true;
      var dot = document.createElement("span");
      dot.className = "damage__clean-dot";
      var txt = document.createElement("span");
      txt.className = "damage__clean-text";
      txt.textContent = "NO DAMAGE";
      elClean.appendChild(dot);
      elClean.appendChild(txt);
      wrap.appendChild(elClean);

      // Tyre time sits BESIDE the repair figure, never added to it. Whether the
      // two overlap is decided by the sim's TireTimeConcurrent flag, which has
      // not been verified against a real stop — so the widget shows both and
      // lets the driver add them rather than publishing a total that could be
      // wrong by the whole tyre time.
      elTyre = document.createElement("div");
      elTyre.className = "damage__tyre";
      elTyre.hidden = true;
      var tk = document.createElement("span");
      tk.className = "damage__tyre-key";
      tk.textContent = "TYRES";
      elTyreVal = document.createElement("span");
      elTyreVal.className = "damage__tyre-val";
      elTyreVal.textContent = "—";
      elTyreNote = document.createElement("span");
      elTyreNote.className = "damage__tyre-note";
      elTyreNote.textContent = "";
      elTyre.appendChild(tk);
      elTyre.appendChild(elTyreNote);
      elTyre.appendChild(elTyreVal);

      // Repairs line, above tyres — the two components of the total, in the
      // order the driver thinks about them.
      elRepair = document.createElement("div");
      elRepair.className = "damage__tyre";
      elRepair.hidden = true;
      var rk = document.createElement("span");
      rk.className = "damage__tyre-key";
      rk.textContent = "REPAIRS";
      elRepairVal = document.createElement("span");
      elRepairVal.className = "damage__tyre-val";
      elRepairVal.textContent = "—";
      elRepair.appendChild(rk);
      elRepair.appendChild(elRepairVal);

      wrap.appendChild(elRepair);
      wrap.appendChild(elTyre);

      // The stop itself. Same slot, same size as the repair estimate it
      // replaces — the driver's eye does not have to move when the car stops,
      // the number under it just changes meaning from "what will this cost me"
      // to "how much longer".
      elStop = document.createElement("div");
      elStop.className = "damage__stop";
      elStop.hidden = true;

      var stopHero = document.createElement("div");
      stopHero.className = "damage__hero";
      elStopNum = document.createElement("span");
      elStopNum.className = "damage__hero-num is-crit";
      elStopNum.textContent = "—";
      elStopUnit = document.createElement("span");
      elStopUnit.className = "damage__hero-unit";
      elStopUnit.textContent = "s";
      elStopTag = document.createElement("span");
      elStopTag.className = "damage__hero-tag";
      elStopTag.textContent = "TO RELEASE";
      stopHero.appendChild(elStopNum);
      stopHero.appendChild(elStopUnit);
      stopHero.appendChild(elStopTag);
      elStop.appendChild(stopHero);

      // A bar as well as the number: the number is the answer, the bar is how
      // far through the stop is, which is the thing you read without looking.
      var stopTrack = document.createElement("div");
      stopTrack.className = "damage__stop-track";
      elStopFill = document.createElement("span");
      elStopFill.className = "damage__stop-fill";
      stopTrack.appendChild(elStopFill);
      elStop.appendChild(stopTrack);

      elStopSub = document.createElement("div");
      elStopSub.className = "damage__stop-sub";
      elStopSub.textContent = "";
      elStop.appendChild(elStopSub);

      wrap.appendChild(elStop);

      // The planning half of the widget, in one list — hidden the moment the
      // car comes to rest and the countdown takes the slot over.
      planningEls = [hero, elRange, elClean, elRepair, elTyre];

      // iRacing's block (see renderIracing): built always, shown only when the
      // frame carries `player.repair` and no LMU damage block.
      buildIracing(wrap);
    }

    if (modeDmg) {
      var dmgStart = wrap.children.length;
      if (modeRepair) makeSep(wrap);
      rowsDmg.push(makeRow(wrap, "AERO"));
      for (var i = 0; i < 4; i++) {
        rowsDmg.push(makeRow(wrap, "SUSP " + CORNERS[i]));
      }
    }
    // The component bars, as elements, so iRacing (no per-component damage)
    // can hide them rather than draw five empty gauges that read as pristine.
    componentEls = modeDmg ? Array.prototype.slice.call(wrap.children, dmgStart) : [];
    // The car design is built alongside the bars and swapped in by applyLayout,
    // so the card's dropdown can change it live without a rebuild.
    if (modeDmg) buildCar(wrap);

    if (modeBrakes) {
      if (modeDmg || modeRepair) makeSep(wrap);
      var bh = document.createElement("div");
      bh.className = "damage__subhead";
      bh.textContent = "BRAKE DISCS · MM";
      wrap.appendChild(bh);
      for (var j = 0; j < 4; j++) {
        rowsBrake.push(makeRow(wrap, CORNERS[j]));
      }
    }

    if (modeRepair) {
      makeSep(wrap);
      var sel = document.createElement("div");
      sel.className = "damage__sel";
      var selK = document.createElement("span");
      selK.className = "damage__sel-key";
      selK.textContent = "PIT MENU";
      elSel = document.createElement("span");
      elSel.className = "damage__sel-val is-crit";
      elSel.textContent = "—";
      sel.appendChild(selK);
      sel.appendChild(elSel);
      wrap.appendChild(sel);
    }

    mount.appendChild(wrap);
    applyLayout();
  }

  /**
   * Bar colour: the server's grade for the component. A frame with no grades (a
   * hand-written fixture) reads damaged-or-not only, never a guessed red.
   */
  function stateFor(sev, grade) {
    if (grade === "none" || grade === "minor" || grade === "major" || grade === "critical") return grade;
    return sev > NOISE_FLOOR ? "minor" : "none";
  }

  /** Renders one damage row: colour, width and the percentage beside it. */
  function paintDamageRow(row, key, sev, grade) {
    if (!row) return;
    var state = stateFor(sev, grade);
    setAttr(row.fill, key + ".s", "data-state", state);
    // Undamaged rows keep a 2% stub so the track reads as a gauge at zero
    // rather than as an empty box that might be a rendering failure.
    setWidth(row.fill, key + ".w", state === "none" ? 2 : Math.min(100, Math.round(sev * 100)));
    setText(row.val, key + ".v", state === "none" ? "—" : (sev * 100).toFixed(1) + "%");
    setAttr(row.val, key + ".vs", "data-state", state);
  }

  /* ------------------------------ the stop --------------------------------- */

  /**
   * How long the widget keeps saying RELEASED after the crew let the car go, ms.
   *
   * The release is the moment the countdown exists to reach, and it goes past in
   * an instant — the phase flips to `exiting` and the car is gone. Holding the
   * result for a few seconds means the driver, who was watching the mirrors and
   * not the overlay, can still see what the stop actually took.
   */
  var RELEASED_HOLD_MS = 5000;

  var wasWorking = false;
  var workEndedAt = 0;
  /** Elapsed seconds at the last frame of work — what RELEASED reports. */
  var lastElapsedSec = -1;

  /**
   * Show/hide the planning half of the widget in one go.
   *
   * Only called on the transitions into and out of a stop, never every frame:
   * the rest of the time each of those elements has its own visibility rule
   * (clean vs damaged, tyres selected or not), and blanket-showing them first
   * would override those — a clean car would flash its hidden repair row back on
   * before the normal path hid it again.
   */
  var planningVisible = true;

  function showPlanning(on) {
    if (planningVisible === on) return;
    planningVisible = on;
    for (var i = 0; i < planningEls.length; i++) {
      if (planningEls[i]) planningEls[i].hidden = !on;
    }
  }

  /**
   * Move the countdown between its stages, blooming on the way in.
   *
   * The bloom fires on the STAGE, never on the seconds: the number moves once a
   * second by design, and glowing with it would be a metronome the eye cannot
   * ignore — the same reason the repair figure only blooms on a whole second of
   * pit time appearing (see setHeroSeconds). Crossing into the overrun, and the
   * release itself, are the two things worth catching from the corner of an eye.
   */
  function setStopState(state) {
    if (!elStop || cache.stopstate === state) return;
    var first = cache.stopstate === undefined;
    cache.stopstate = state;
    elStop.setAttribute("data-state", state);
    if (!first && octx && octx.critPulse && elStopNum) octx.critPulse(elStopNum);
  }

  /**
   * Renders the stop countdown when there is a stop, and says whether it has
   * taken the hero slot over.
   *
   * @param pit `frame.player.pit`, or nothing on a provider that has no pit
   *            stage. Absent is treated exactly like "not pitting".
   * @returns The header text while the countdown owns the widget, or `null` when
   *          the normal repair-estimate presentation should run.
   */
  function renderStop(pit, svc) {
    if (!elStop) return null;

    var working = !!(pit && pit.working);
    if (working && typeof pit.elapsedSec === "number" && pit.elapsedSec >= 0) {
      lastElapsedSec = pit.elapsedSec;
    }
    if (wasWorking && !working) workEndedAt = Date.now();
    wasWorking = working;

    var released = !working && !!pit && workEndedAt > 0 && Date.now() - workEndedAt < RELEASED_HOLD_MS;

    if (!working && !released) {
      elStop.hidden = true;
      showPlanning(true);
      return null;
    }
    elStop.hidden = false;
    showPlanning(false);

    if (released) {
      // The stop is over. Report what it took, not what it was booked for.
      setStopState("done");
      setText(elStopNum, "stopnum", lastElapsedSec >= 0 ? String(Math.round(lastElapsedSec)) : "—");
      setText(elStopTag, "stoptag", "RELEASED");
      setWidth(elStopFill, "stopw", 100);
      elStopFill.parentElement.hidden = false;
      setText(elStopSub, "stopsub", "stop complete");
      return "RELEASED";
    }

    var elapsed = typeof pit.elapsedSec === "number" && pit.elapsedSec >= 0 ? pit.elapsedSec : 0;
    var planned = typeof pit.plannedSec === "number" ? pit.plannedSec : -1;
    var slack = typeof pit.slackSec === "number" ? pit.slackSec : -1;

    // No booked length — the repair screen was not answering when the car
    // stopped. There is still an honest clock to show, so show that and say
    // plainly that there is nothing to count down to rather than inventing one.
    if (planned <= 0) {
      setStopState("working");
      setText(elStopNum, "stopnum", String(Math.floor(elapsed)));
      setText(elStopTag, "stoptag", "IN THE BOX");
      elStopFill.parentElement.hidden = true;
      setText(elStopSub, "stopsub", svc ? serviceLine(svc) : "no booked length published");
      return "BOX " + Math.floor(elapsed) + "s";
    }

    elStopFill.parentElement.hidden = false;
    setWidth(elStopFill, "stopw", Math.max(0, Math.min(100, Math.round((elapsed / planned) * 100))));

    var remaining = planned - elapsed;
    if (remaining > 0) {
      setStopState("working");
      // Ceil, so the last whole second reads "1" and zero arrives when the
      // booked time genuinely does.
      setText(elStopNum, "stopnum", String(Math.ceil(remaining)));
      setText(elStopTag, "stoptag", "TO RELEASE");
      setText(elStopSub, "stopsub", "of " + planned.toFixed(1) + "s booked");
      return "BOX " + Math.ceil(remaining) + "s";
    }

    // Past the booked length, which is normal and not an error: LMU draws its
    // delay when the stop happens and publishes only the cap. Name the overrun
    // and, where the sim published a cap, how much of it is left to run.
    var over = -remaining;
    setStopState("over");
    setText(elStopNum, "stopnum", "0");
    setText(elStopTag, "stoptag", "ANY MOMENT");
    setText(
      elStopSub,
      "stopsub",
      "+" + over.toFixed(1) + "s over booked" + (slack > 0 ? " · up to +" + slack.toFixed(0) + "s" : ""),
    );
    return "BOX +" + over.toFixed(1) + "s";
  }

  /** What the pit menu selection should read as, in the driver's words. */
  function selectionLabel(sel) {
    if (sel === "all") return "Repair All";
    if (sel === "body") return "Repair Body";
    if (sel === "none") return "Do Not Repair";
    return "N/A";
  }

  function update(frame, ctx) {
    octx = ctx;
    var p = frame.player;
    var d = p && p.damage;
    var irSvc = p && p.pitService;

    // iRacing: repair flags rather than per-component damage. Its own path,
    // so nothing below ever reads a zero it was not given.
    var iracing = !d && !!(p && p.repair);
    showIracing(iracing);
    if (iracing) {
      var irStop = modeRepair ? renderStop(p.pit, irSvc) : null;
      renderIracing(p.repair, irSvc, irStop);
      renderCar("iracing", null, p.repair, p.tyres, false);
      return;
    }

    // The stop is resolved BEFORE the damage block is checked, deliberately: the
    // repair screen can stop answering mid-stop, and a countdown that vanished
    // into "NO DATA" halfway through the one moment it matters would be worse
    // than not having one. Its clock and its target both come from the server
    // and need nothing from `d`.
    var stopMeta = modeRepair ? renderStop(p && p.pit) : null;

    if (!d) {
      // No repair screen: spectating, between sessions, or a provider without
      // the endpoint (rF2). Say so rather than rendering zeros, which would
      // read as a pristine car and could talk a driver out of pitting.
      setText(headerMeta, "meta", stopMeta || "WAITING FOR THE SIM");
      if (stopMeta) setAttr(headerMeta, "metastate", "data-state", "alarm");
      if (elHeroNum) setHeroSeconds(elHeroNum, "hero", "—", -1);
      if (!stopMeta) {
        if (elClean) elClean.hidden = true;
        if (elTyre) elTyre.hidden = true;
        if (elRepair) elRepair.hidden = true;
        if (elRange) elRange.hidden = true;
      }
      if (elHeroTag) setText(elHeroTag, "herotag", "TO REPAIR");
      for (var n = 0; n < rowsDmg.length; n++) {
        paintDamageRow(rowsDmg[n], "d" + n, 0);
      }
      renderCar("none", null, null, p && p.tyres, treadIsLive(frame, p && p.tyres));
      if (elSel) setText(elSel, "sel", "—");
      return;
    }

    // The headline is the sim's OWN total stop length, which already includes
    // the repair and tyre work the driver has selected — verified equal to
    // FixAllDamage + TwoTireChange to eleven decimal places. Falling back to
    // the repair figure alone keeps the widget useful on a build that stops
    // publishing the total.
    var hasStop = d.stopLengthSeconds !== -1;
    var heroSec = hasStop ? d.stopLengthSeconds : d.repairSeconds;
    var hasTime = heroSec !== -1;
    var tyreSec = d.tyreChangeSeconds;

    if (modeRepair && !stopMeta) {
      // Clean and damaged are mutually exclusive presentations of the same slot.
      // A clean car with tyres selected still has a stop worth pricing, so the
      // figure shows whenever there is any work booked in, not only on damage.
      var anyWork = d.hasDamage || d.tyreCornersSelected > 0;
      if (elClean) elClean.hidden = anyWork;
      if (elHeroNum) elHeroNum.parentElement.hidden = !anyWork;
      if (anyWork) {
        setHeroSeconds(
          elHeroNum,
          "hero",
          hasTime ? heroSec.toFixed(1) : "—",
          hasTime ? heroSec : -1,
        );
        // Name what the number actually is. "PIT STOP" when it is the sim's
        // total, "TO REPAIR" when we have fallen back to the repair figure —
        // the two mean different things and must not be labelled alike.
        setText(
          elHeroTag,
          "herotag",
          !hasTime ? "NO ESTIMATE" : hasStop ? "PIT STOP" : "TO REPAIR",
        );
      }

      // "expect 184.5-190.5s" — the published floor through to the floor plus
      // the sim's own cap on the delay it has not told us about.
      var slack = d.randomDelayMaxSeconds;
      var rangeOn = anyWork && hasTime && slack !== -1 && slack > 0;
      if (elRange) elRange.hidden = !rangeOn;
      if (rangeOn) {
        setText(
          elRange,
          "range",
          "expect " + heroSec.toFixed(1) + "–" + (heroSec + slack).toFixed(1) + "s",
        );
      }
      // The breakdown beneath: what the total is made of. Repairs first.
      var repairOn = d.hasDamage && d.repairSeconds !== -1 && hasStop;
      if (elRepair) elRepair.hidden = !repairOn;
      if (repairOn) setText(elRepairVal, "repval", d.repairSeconds.toFixed(1) + "s");

      var tyreOn = d.tyreCornersSelected > 0 && tyreSec !== -1;
      if (elTyre) elTyre.hidden = !tyreOn;
      if (tyreOn) {
        setText(elTyreVal, "tyreval", tyreSec.toFixed(1) + "s");
        setText(
          elTyreNote,
          "tyrenote",
          d.tyreCornersSelected === 4 ? "all four" : d.tyreCornersSelected + " corner" +
            (d.tyreCornersSelected === 1 ? "" : "s"),
        );
      }
    }

    // The pit-menu row keeps updating through the stop, unlike the estimate
    // above it: mid-stop it stops being a plan and becomes a description of what
    // the crew is doing, which is worth more then than it was beforehand. It is
    // also the one line that would sit there visibly stale if the countdown
    // froze it.
    if (modeRepair) {
      setCritText(elSel, "sel", selectionLabel(d.repairSelection));
      setAttr(
        elSel,
        "selstate",
        "data-state",
        d.repairSelection === "none" ? "off" : d.repairSelection === "unavailable" ? "na" : "on",
      );
    }

    if (modeDmg) {
      var g = d.grades || null;
      paintDamageRow(rowsDmg[0], "d0", d.aero, g && g.aero);
      for (var i = 0; i < 4; i++) {
        paintDamageRow(rowsDmg[i + 1], "d" + (i + 1), d.suspension[i], g && g.suspension && g.suspension[i]);
      }
      renderCar("lmu", d, null, p.tyres, treadIsLive(frame, p.tyres));
    }

    if (modeBrakes) {
      for (var b = 0; b < 4; b++) {
        var mm = d.brakeThicknessMm[b];
        var row = rowsBrake[b];
        if (!row) continue;
        if (mm === -1) {
          setAttr(row.fill, "b" + b + ".s", "data-state", "none");
          setWidth(row.fill, "b" + b + ".w", 2);
          setText(row.val, "b" + b + ".v", "—");
        } else {
          setAttr(row.fill, "b" + b + ".s", "data-state", "wear");
          setWidth(
            row.fill,
            "b" + b + ".w",
            Math.max(2, Math.min(100, Math.round((mm / NOMINAL_DISC_MM) * 100))),
          );
          setText(row.val, "b" + b + ".v", mm.toFixed(1));
        }
      }
    }

    // Header carries the answer even when the widget is trimmed to one mode, so
    // it quotes the same figure the hero does — the countdown once the car is in
    // its box, the sim's total stop where it has one, the repair time otherwise.
    if (stopMeta) {
      setText(headerMeta, "meta", stopMeta);
      setAttr(headerMeta, "metastate", "data-state", stopMeta === "RELEASED" ? "ok" : "alarm");
    } else if (!d.hasDamage && d.tyreCornersSelected <= 0) {
      setText(headerMeta, "meta", "CLEAN");
      setAttr(headerMeta, "metastate", "data-state", "ok");
    } else if (!hasTime) {
      setText(headerMeta, "meta", d.hasDamage ? "DAMAGED" : "STOP —");
      setAttr(headerMeta, "metastate", "data-state", d.hasDamage ? "alarm" : "ok");
    } else {
      setText(
        headerMeta,
        "meta",
        (hasStop ? "STOP " : "REPAIR ") + heroSec.toFixed(1) + "s",
      );
      setAttr(headerMeta, "metastate", "data-state", d.hasDamage ? "alarm" : "ok");
    }
  }

  /* ------------------------------ the car ---------------------------------- */

  var SVG_NS = "http://www.w3.org/2000/svg";

  /** The car's own coordinates: nose at the top, 100 wide, 200 long. */
  var CAR_CX = 50;
  var CAR_CY = 100;
  /**
   * The box the hit arrow's tip runs round, a little outside the bodywork, so
   * an arrow touches the car without covering it.
   */
  var HIT_RX = 40;
  var HIT_RY = 102;
  /** Arrow length beyond its tip, car units. */
  var HIT_LEN = 22;
  /** How long a hit stays drawn in alarm colour before it fades to a record, ms. */
  var HIT_FRESH_MS = 60000;

  /**
   * Generic top-down closed-cockpit outline. Not any real car: a nose, flared
   * arches front and rear, a waist and a squared tail.
   */
  var BODY_PATH =
    "M50 6 C60 6 66 10 68 18 L71 34 C78 36 82 42 82 50 L82 70 C82 76 77 80 74 82 " +
    "L74 118 C78 120 82 124 82 132 L82 170 C82 184 74 192 62 193 L38 193 " +
    "C26 192 18 184 18 170 L18 132 C18 124 22 120 26 118 L26 82 C23 80 18 76 18 70 " +
    "L18 50 C18 42 22 36 29 34 L32 18 C34 10 40 6 50 6 Z";

  /** Wheel boxes [x, y, w, h], in the sim's wheel order FL FR RL RR. */
  var WHEELS = [
    [11, 40, 11, 25],
    [78, 40, 11, 25],
    [11, 136, 11, 26],
    [78, 136, 11, 26],
  ];

  /** The tyre widget's wear buckets (widgets/tyres.js), so the two agree. */
  function wearBucket(w) {
    if (typeof w !== "number" || w < 0) return "unknown";
    if (w > 0.4) return "good";
    if (w > 0.15) return "low";
    return "crit";
  }

  var SIDES = ["front", "front-right", "right", "rear-right", "rear", "rear-left", "left", "front-left"];

  /** 313 → "front-left": the eighth of the car a hit landed on, or "". */
  function impactSide(deg) {
    if (typeof deg !== "number" || !isFinite(deg)) return "";
    var i = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
    return SIDES[i];
  }

  /**
   * Where the arrow for a hit at `deg` goes: its tip on the box round the car,
   * pointing at the centre.
   *
   * The tip is placed by a squared mapping (the diagonals land on the corners)
   * rather than by casting a ray from the centre. On a car twice as long as it
   * is wide a true ray at 45° meets the flank, not the corner, so a front-left
   * hit would be drawn beside the driver's door and contradict the
   * "front-left" written under it.
   */
  function hitGeometry(deg) {
    var a = (deg * Math.PI) / 180;
    var sx = Math.sin(a);
    var sy = Math.cos(a);
    var clamp = function (v) {
      return Math.max(-1, Math.min(1, v * Math.SQRT2));
    };
    var tipX = CAR_CX + HIT_RX * clamp(sx);
    var tipY = CAR_CY - HIT_RY * clamp(sy);
    // Outward direction (screen y grows downwards, so "up" is -y).
    var ox = sx;
    var oy = -sy;
    var tailX = tipX + ox * HIT_LEN;
    var tailY = tipY + oy * HIT_LEN;
    // Head: a triangle at the tip, 10 long, 12 wide.
    var bx = tipX + ox * 10;
    var by = tipY + oy * 10;
    var px = -oy * 6;
    var py = ox * 6;
    var head =
      tipX.toFixed(1) + "," + tipY.toFixed(1) + " " +
      (bx + px).toFixed(1) + "," + (by + py).toFixed(1) + " " +
      (bx - px).toFixed(1) + "," + (by - py).toFixed(1);
    return { x1: tailX, y1: tailY, x2: bx, y2: by, head: head };
  }

  function svgEl(name, attrs, parent) {
    var el = document.createElementNS(SVG_NS, name);
    for (var k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k)) el.setAttribute(k, String(attrs[k]));
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  /** One corner's caption: FL, its suspension line (LMU) and its tread line. */
  function makeCorner(parent, i) {
    var box = document.createElement("div");
    box.className = "damage__corner";
    box.setAttribute("data-side", i % 2 === 0 ? "left" : "right");
    var key = document.createElement("span");
    key.className = "damage__corner-key";
    key.textContent = CORNERS[i];
    var susp = document.createElement("span");
    susp.className = "damage__corner-line";
    susp.textContent = "SUSP —";
    var tyre = document.createElement("span");
    tyre.className = "damage__corner-line";
    tyre.textContent = "TYRE —";
    box.appendChild(key);
    box.appendChild(susp);
    box.appendChild(tyre);
    parent.appendChild(box);
    return { box: box, susp: susp, tyre: tyre };
  }

  function buildCar(wrap) {
    var root = document.createElement("div");
    root.className = "damage__car";
    root.hidden = true;
    if (modeRepair) makeSep(root);

    var grid = document.createElement("div");
    grid.className = "damage__car-grid";

    var corners = [];
    // Grid order: FL, car, FR on the front row; RL, RR on the rear row (the car
    // spans both rows in the middle column).
    corners[0] = makeCorner(grid, 0);

    var svg = svgEl("svg", {
      class: "damage__car-svg",
      viewBox: "-16 -26 132 252",
      "aria-hidden": "true",
    }, grid);

    corners[1] = makeCorner(grid, 1);
    corners[2] = makeCorner(grid, 2);
    corners[3] = makeCorner(grid, 3);

    var body = svgEl("g", { class: "damage__car-body", "data-state": "unknown" }, svg);
    svgEl("path", { d: BODY_PATH }, body);
    // Splitter and rear wing: part of the aero, so they share the body's tint.
    svgEl("rect", { x: 30, y: 2, width: 40, height: 4, rx: 1.5 }, body);
    svgEl("rect", { x: 16, y: 178, width: 68, height: 7, rx: 1.5 }, body);
    // The canopy is there so the nose is unmistakable, nothing more.
    svgEl("ellipse", { class: "damage__car-canopy", cx: 50, cy: 92, rx: 12, ry: 21 }, svg);

    var susp = [];
    var wheels = [];
    for (var i = 0; i < 4; i++) {
      var w = WHEELS[i];
      var left = i % 2 === 0;
      var inner = left ? w[0] + w[2] : w[0];
      var toward = left ? inner + 14 : inner - 14;
      var top = w[1] + 5;
      var bottom = w[1] + w[3] - 5;
      // Two wishbones from the wheel to the tub, coloured as one unit.
      var arms = svgEl("g", { class: "damage__car-susp", "data-state": "unknown" }, svg);
      svgEl("line", { x1: inner, y1: top, x2: toward, y2: top - 3 }, arms);
      svgEl("line", { x1: inner, y1: bottom, x2: toward, y2: bottom + 3 }, arms);
      susp.push(arms);
      wheels.push(
        svgEl("rect", {
          class: "damage__car-wheel",
          "data-wear": "unknown",
          x: w[0],
          y: w[1],
          width: w[2],
          height: w[3],
          rx: 2.5,
        }, svg),
      );
    }

    var hit = svgEl("g", { class: "damage__car-hit", "data-fresh": "false" }, svg);
    hit.style.display = "none";
    var hitLine = svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 0 }, hit);
    var hitHead = svgEl("polygon", { points: "0,0 0,0 0,0" }, hit);

    root.appendChild(grid);

    // Under the car: the aero figure on LMU, the last hit on iRacing.
    var foot = document.createElement("div");
    foot.className = "damage__tyre damage__car-foot";
    var fk = document.createElement("span");
    fk.className = "damage__tyre-key";
    fk.textContent = "AERO";
    var fn = document.createElement("span");
    fn.className = "damage__tyre-note";
    var fv = document.createElement("span");
    fv.className = "damage__tyre-val";
    fv.textContent = "—";
    foot.appendChild(fk);
    foot.appendChild(fn);
    foot.appendChild(fv);
    root.appendChild(foot);

    var note = document.createElement("div");
    note.className = "damage__car-note";
    note.hidden = true;
    root.appendChild(note);

    wrap.appendChild(root);
    car = {
      root: root,
      body: body,
      susp: susp,
      wheels: wheels,
      corners: corners,
      hit: hit,
      hitLine: hitLine,
      hitHead: hitHead,
      footKey: fk,
      footNote: fn,
      footVal: fv,
      foot: foot,
      note: note,
    };
  }

  /** Which of the two designs is on screen. Called on any change to either input. */
  function applyLayout() {
    var carOn = modeDmg && design === "car";
    for (var i = 0; i < componentEls.length; i++) componentEls[i].hidden = carOn || !!irShown;
    if (car) car.root.hidden = !carOn;
    if (ir && ir.hit && carOn) ir.hit.row.hidden = true;
  }

  function setDesign(next) {
    next = next === "car" ? "car" : "list";
    if (design === next) return;
    design = next;
    // The iRacing hit row's visibility depends on the design too; the next
    // frame re-decides it in renderIracing.
    applyLayout();
  }

  function initDesign(params) {
    var fromUrl = (params.get("damage") || "").trim().toLowerCase();
    designPinned = fromUrl === "car" || fromUrl === "list";
    design = designPinned ? fromUrl : design;
    if (!modesHooked && window.ApexAppearance && window.ApexAppearance.onModes) {
      modesHooked = true;
      window.ApexAppearance.onModes(function (modes) {
        if (designPinned) return;
        setDesign(modes && modes.damage);
      });
    }
  }

  /**
   * Whether the frame's tread figures describe the tyres as they are NOW.
   *
   * False on iRacing, which refreshes wear only in the pit stall
   * (`readingAgeSec` marks such a reading; the source check covers the frames
   * that carry tyres before any reading age exists). A figure that cannot move
   * on track has no place beside a damaged car: see "The car design".
   */
  function treadIsLive(frame, tyres) {
    if (frame && frame.source === "iracing") return false;
    return !(tyres && typeof tyres.readingAgeSec === "number");
  }

  /** "87%" for a tread fraction, "—" when the sim has none. */
  function wearText(w) {
    return typeof w === "number" && w >= 0 ? Math.round(w * 100) + "%" : "—";
  }

  /**
   * Paint the car.
   *
   * @param sim     'lmu' (per-part grades in `d`), 'iracing' (repair state in
   *                `r`) or 'none' (no damage source yet: everything grey).
   * @param tyres   `frame.player.tyres`, for the wheel colours, when present.
   * @param treadLive  False when the tread figures are a stale pit reading
   *                (iRacing): the wheels stay grey and the corner captions go.
   */
  function renderCar(sim, d, r, tyres, treadLive) {
    if (!car || car.root.hidden) return;

    // --- bodywork ---
    var bodyState = "unknown";
    if (sim === "lmu") {
      bodyState = stateFor(d.aero, d.grades && d.grades.aero);
    } else if (sim === "iracing") {
      // One tint for the whole car, because that is all iRacing says.
      bodyState = r.required === "mandatory" ? "major" : r.required === "optional" ? "minor" : "none";
    }
    setAttr(car.body, "car.body", "data-state", bodyState);

    // --- corners ---
    var keys = ["frontLeft", "frontRight", "rearLeft", "rearRight"];
    for (var i = 0; i < 4; i++) {
      var c = car.corners[i];
      var suspState = "unknown";
      if (sim === "lmu") {
        var sev = d.suspension[i];
        suspState = stateFor(sev, d.grades && d.grades.suspension && d.grades.suspension[i]);
        setText(c.susp, "car.s" + i, "SUSP " + (suspState === "none" ? "OK" : (sev * 100).toFixed(0) + "%"));
        setAttr(c.susp, "car.ss" + i, "data-state", suspState);
      }
      // iRacing has no suspension figure at all: the line goes rather than
      // reading "OK" about a part nobody measured.
      c.susp.hidden = sim !== "lmu";
      setAttr(car.susp[i], "car.a" + i, "data-state", suspState);

      // With neither a suspension figure nor a live tread figure there is
      // nothing true to write beside this corner, so the caption goes whole
      // rather than leaving a bare "FL".
      setAttr(c.box, "car.cb" + i, "data-empty", sim !== "lmu" && !treadLive ? "true" : "false");
      c.box.hidden = sim !== "lmu" && !treadLive;
      c.tyre.hidden = !treadLive;

      var t = treadLive && tyres && tyres[keys[i]];
      var w = t ? t.wear : -1;
      var bucket = wearBucket(w);
      setAttr(car.wheels[i], "car.w" + i, "data-wear", bucket);
      setText(c.tyre, "car.t" + i, "TYRE " + wearText(w));
      setAttr(c.tyre, "car.ts" + i, "data-wear", bucket);
    }

    // --- the hit ---
    var deg = sim === "iracing" && r && typeof r.lastImpactDeg === "number" ? r.lastImpactDeg : null;
    if (deg === null) {
      if (cache["car.hit"] !== "off") {
        cache["car.hit"] = "off";
        car.hit.style.display = "none";
      }
    } else {
      var key = String(deg);
      if (cache["car.hit"] !== key) {
        cache["car.hit"] = key;
        var gm = hitGeometry(deg);
        car.hitLine.setAttribute("x1", gm.x1.toFixed(1));
        car.hitLine.setAttribute("y1", gm.y1.toFixed(1));
        car.hitLine.setAttribute("x2", gm.x2.toFixed(1));
        car.hitLine.setAttribute("y2", gm.y2.toFixed(1));
        car.hitHead.setAttribute("points", gm.head);
        car.hit.style.display = "";
      }
      var fresh = (r.msSinceImpact || 0) < HIT_FRESH_MS;
      setAttr(car.hit, "car.hitf", "data-fresh", fresh ? "true" : "false");
    }

    // --- caption under the car ---
    if (sim === "lmu") {
      var aeroState = stateFor(d.aero, d.grades && d.grades.aero);
      car.foot.hidden = false;
      setText(car.footKey, "car.fk", "AERO");
      setText(car.footNote, "car.fn", "");
      setText(car.footVal, "car.fv", aeroState === "none" ? "OK" : (d.aero * 100).toFixed(1) + "%");
      setAttr(car.footVal, "car.fvs", "data-state", aeroState);
    } else if (sim === "iracing") {
      var hasHit = typeof r.lastImpactG === "number";
      car.foot.hidden = false;
      setText(car.footKey, "car.fk", "LAST HIT");
      setText(
        car.footNote,
        "car.fn",
        hasHit ? (impactSide(r.lastImpactDeg) ? impactSide(r.lastImpactDeg) + " · " : "") + agoText(r.msSinceImpact || 0) : "",
      );
      setText(car.footVal, "car.fv", hasHit ? r.lastImpactG.toFixed(1) + " g" : "none");
      setAttr(
        car.footVal,
        "car.fvs",
        "data-state",
        hasHit && (r.msSinceImpact || 0) < HIT_FRESH_MS ? "major" : "none",
      );
    } else {
      car.foot.hidden = true;
    }

    // --- what the drawing can and cannot say ---
    var noteText = "";
    if (sim === "iracing") {
      noteText = "iRacing says whether a repair is needed, not which part or how badly";
    }
    car.note.hidden = !noteText;
    setText(car.note, "car.note", noteText);
  }

  /* ------------------------------ iRacing ---------------------------------- */

  /**
   * iRacing publishes no per-component damage — only that a repair is NEEDED
   * (optional or mandatory, `EngineWarnings`), the meatball, fast repairs and
   * the tow clock (src/telemetry/iracing/irPit.ts). So on iRacing the AERO /
   * SUSP bars are hidden rather than drawn empty (an empty bar reads as a
   * pristine car), and the slot says what the sim actually said.
   */
  var componentEls = [];
  /** The car design's elements (buildCar), or null when COMPONENTS is off. */
  var car = null;
  var ir = null;
  var irShown = null;

  function irLine(parent, key) {
    var row = document.createElement("div");
    row.className = "damage__tyre";
    var k = document.createElement("span");
    k.className = "damage__tyre-key";
    k.textContent = key;
    var note = document.createElement("span");
    note.className = "damage__tyre-note";
    var val = document.createElement("span");
    val.className = "damage__tyre-val";
    val.textContent = "—";
    row.appendChild(k);
    row.appendChild(note);
    row.appendChild(val);
    parent.appendChild(row);
    return { row: row, note: note, val: val };
  }

  function buildIracing(wrap) {
    var lines = document.createElement("div");
    lines.className = "damage__ir";
    lines.hidden = true;
    ir = {
      lines: lines,
      meatball: irLine(lines, "MEATBALL"),
      req: irLine(lines, "REQUIRED REPAIR"),
      opt: irLine(lines, "OPTIONAL REPAIR"),
      fast: irLine(lines, "FAST REPAIRS"),
      hit: irLine(lines, "LAST HIT"),
      pace: irLine(lines, "PACE LOST"),
      svc: document.createElement("div"),
    };
    ir.svc.className = "damage__svc";
    lines.appendChild(ir.svc);
    wrap.appendChild(lines);
  }

  function showIracing(on) {
    if (irShown === on) return;
    irShown = on;
    if (ir) ir.lines.hidden = !on;
    applyLayout();
    if (!on && elClean) {
      // Back to LMU's meaning of the slot.
      var txt = elClean.querySelector(".damage__clean-text");
      if (txt) txt.textContent = "NO DAMAGE";
      delete cache.irclean;
      delete cache.ircleanst;
      elClean.removeAttribute("data-state");
    }
  }

  /** "LR RR to go" / "service done" — the stop's remaining work, in words. */
  function serviceLine(svc) {
    var todo = [];
    var done = 0;
    var items = (svc && svc.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].state === "requested") todo.push(items[i].id === "fastRepair" ? "FR" : items[i].label);
      else if (items[i].state === "done") done++;
    }
    if (todo.length) return todo.join(" ") + " to go";
    return done ? "service done — repairs / release" : "nothing booked";
  }

  /** Service chips: LF RF LR RR FUEL TEAR-OFF FR, each todo / done / off. */
  function paintService(svc) {
    var items = (svc && svc.items) || [];
    var sig = items
      .map(function (it) {
        return it.id + ":" + it.state;
      })
      .join("|");
    if (cache.svc === sig) return;
    cache.svc = sig;
    ir.svc.textContent = "";
    ir.svc.hidden = !items.length;
    for (var i = 0; i < items.length; i++) {
      var chip = document.createElement("span");
      chip.className = "damage__svc-chip";
      chip.setAttribute("data-state", items[i].state);
      chip.textContent = items[i].id === "fastRepair" ? "FR" : items[i].label;
      ir.svc.appendChild(chip);
    }
  }

  function agoText(ms) {
    var s = Math.round(ms / 1000);
    if (s < 60) return s + "s ago";
    return Math.round(s / 60) + " min ago";
  }

  /**
   * PACE LOST: iRacing's stand-in for a damage figure — clean laps since it
   * first asked for a repair against clean laps before (irDamagePace.ts).
   * Shown only while the car is flagged; under 0.2 s a lap is inside what fuel
   * and tyres move a lap by, so it reads "no loss" rather than a number.
   */
  var PACE_NOISE_S = 0.2;
  var PACE_HEAVY_S = 1.0;

  function paintPace(pc) {
    ir.pace.row.hidden = !pc;
    if (!pc) return;
    var val;
    var note;
    var st;
    if (pc.lostSec !== -1) {
      var laps = pc.lapsAfter + " lap" + (pc.lapsAfter === 1 ? "" : "s");
      if (pc.lostSec < PACE_NOISE_S) {
        val = "no loss";
        st = "ok";
      } else {
        val = "+" + pc.lostSec.toFixed(1) + " s/lap";
        st = pc.lostSec >= PACE_HEAVY_S ? "alarm" : "warn";
      }
      note = "~ over " + laps;
    } else if (pc.lapsBefore < 2) {
      val = "—";
      note = "no clean laps before the hit";
      st = "na";
    } else {
      val = "measuring";
      note = "next clean lap";
      st = "na";
    }
    setText(ir.pace.val, "irpace", val);
    setText(ir.pace.note, "irpacen", note);
    setAttr(ir.pace.row, "irpacest", "data-state", st);
  }

  /** One repair clock as a line: hidden when unpublished or already the hero. */
  function paintRepairClock(line, key, sec, isHero) {
    var on = typeof sec === "number" && sec > 0 && !isHero;
    line.row.hidden = !on;
    if (on) setText(line.val, key, sec.toFixed(1) + " s");
  }

  /**
   * A hard hit in the last minute that iRacing has not (yet) flagged a repair
   * for. Measured live (2026-12-21): an 8.2 g hit raised no new repair bit and
   * the meatball took 11 s after the recorded 10.8 g crash, so "no flag" just
   * after a hit is not "no damage" and the widget must not say CLEAN over it.
   */
  function freshUnflaggedHit(r) {
    return (
      r.required === "none" &&
      typeof r.lastImpactG === "number" &&
      (r.msSinceImpact || 0) < HIT_FRESH_MS
    );
  }

  function renderIracing(r, svc, stopMeta) {
    var hitOnly = freshUnflaggedHit(r);
    if (!modeRepair || !ir) {
      setText(headerMeta, "meta", hitOnly ? "HIT " + r.lastImpactG.toFixed(1) + " g" : r.required === "none" ? "NO REPAIR" : "REPAIR");
      return;
    }
    var towing = r.towSec > 0;
    var secs = towing ? r.towSec : r.required === "mandatory" ? r.repairSec : r.optionalRepairSec;
    var hasSecs = typeof secs === "number" && secs > 0;

    if (!stopMeta) {
      // The hero is a number only when the sim published one: the tow clock,
      // or repair seconds (PitRepairLeft — 0 in every captured frame so far).
      if (elHeroNum) elHeroNum.parentElement.hidden = !hasSecs;
      if (hasSecs) {
        setHeroSeconds(elHeroNum, "hero", towing ? String(Math.ceil(secs)) : secs.toFixed(1), secs);
        setText(elHeroTag, "herotag", towing ? "TOW TO PITS" : "TO REPAIR");
      }
      if (elRange) elRange.hidden = true;
      if (elRepair) elRepair.hidden = true;
      if (elTyre) elTyre.hidden = true;
      if (elClean) {
        elClean.hidden = false;
        var txt = elClean.querySelector(".damage__clean-text");
        setText(
          txt,
          "irclean",
          r.required === "mandatory"
            ? "MANDATORY REPAIR"
            : r.required === "optional"
              ? "OPTIONAL REPAIR"
              : hitOnly
                ? "HIT · NO REPAIR FLAGGED YET"
                : "NO REPAIR FLAGGED",
        );
        setAttr(elClean, "ircleanst", "data-state", hitOnly ? "optional" : r.required);
      }
    }

    // Both repair clocks (PitRepairLeft / PitOptRepairLeft) whenever the sim
    // publishes them. The hero carries one figure; a line is shown for each
    // clock the hero is not already showing, so a car with 40 s of mandatory
    // and 90 s of optional work reads both instead of only the first.
    var heroIsReq = hasSecs && !towing && r.required === "mandatory";
    var heroIsOpt = hasSecs && !towing && r.required !== "mandatory";
    paintRepairClock(ir.req, "irreq", r.repairSec, heroIsReq && !stopMeta);
    paintRepairClock(ir.opt, "iropt", r.optionalRepairSec, heroIsOpt && !stopMeta);

    ir.meatball.row.hidden = !r.meatball;
    if (r.meatball) {
      setText(ir.meatball.val, "irmb", "PIT FOR REPAIRS");
      setAttr(ir.meatball.row, "irmbst", "data-state", "alarm");
    }

    var left = r.fastRepairsUnlimited
      ? "unlimited"
      : typeof r.fastRepairsLeft === "number" && r.fastRepairsLeft >= 0
        ? r.fastRepairsLeft === 0
          ? "none left"
          : r.fastRepairsLeft + " left"
        : "—";
    setText(ir.fast.val, "irfr", left);
    setText(ir.fast.note, "irfrn", r.fastRepairQueued ? "booked" : "");

    // The car design draws the hit (arrow + caption), so the row would only
    // repeat it there.
    var hit = typeof r.lastImpactG === "number";
    ir.hit.row.hidden = !hit || (modeDmg && design === "car");
    if (hit) {
      var side = impactSide(r.lastImpactDeg);
      setText(ir.hit.val, "irhit", r.lastImpactG.toFixed(1) + " g");
      setText(
        ir.hit.note,
        "irhitn",
        (side ? side + " · " : "") +
          (typeof r.lastImpactLap === "number" && r.lastImpactLap > 0 ? "lap " + r.lastImpactLap + " · " : "") +
          agoText(r.msSinceImpact || 0),
      );
    }

    paintPace(r.pace);

    paintService(svc);

    if (elSel) {
      setCritText(elSel, "sel", r.fastRepairQueued ? "Fast repair" : "No fast repair");
      setAttr(elSel, "selstate", "data-state", r.fastRepairQueued ? "on" : r.required === "none" ? "na" : "off");
    }

    if (stopMeta) {
      setText(headerMeta, "meta", stopMeta);
      setAttr(headerMeta, "metastate", "data-state", stopMeta === "RELEASED" ? "ok" : "alarm");
    } else if (towing) {
      var m = Math.floor(r.towSec / 60);
      var s = Math.floor(r.towSec % 60);
      setText(headerMeta, "meta", "TOW " + m + ":" + (s < 10 ? "0" : "") + s);
      setAttr(headerMeta, "metastate", "data-state", "alarm");
    } else if (hitOnly) {
      setText(headerMeta, "meta", "HIT " + r.lastImpactG.toFixed(1) + " g");
      setAttr(headerMeta, "metastate", "data-state", "alarm");
    } else if (r.required === "none") {
      // The sim's word, worded as such: iRacing has not asked for a repair.
      // Not "CLEAN", which nothing in its telemetry can vouch for.
      setText(headerMeta, "meta", "NO REPAIR");
      setAttr(headerMeta, "metastate", "data-state", "ok");
    } else {
      setText(headerMeta, "meta", r.meatball ? "MEATBALL" : r.required === "mandatory" ? "REPAIR REQ" : "OPT REPAIR");
      setAttr(headerMeta, "metastate", "data-state", "alarm");
    }
  }

  window.ApexOverlay.registerWidget("damage", {
    // Damage changes on contact, not per frame. 4 Hz is far more than enough
    // and keeps the widget off the critical path at broadcast rate.
    throttleMs: 250,
    init: init,
    update: update,
  });
})();
