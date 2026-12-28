/**
 * widgets/relative.js — relative timing panel (top-right).
 * -----------------------------------------------------------------------------
 * Two parts:
 *   1. A timing strip driven by `frame.player.lap` (LAST / BEST / CURRENT / Δ).
 *   2. A relative table driven by `frame.relative` (RelativeEntry[]) — the cars
 *      physically nearest the player on track with a signed time gap.
 * Uses the same keyed-row reconciler approach as standings for cheap updates.
 *
 * ## The position column counts IN CLASS when the field is multiclass
 * The cars nearest you on track are, in an endurance field, mostly cars from
 * other categories — so an overall position in this column is the one number
 * nobody in the picture is racing for. "P31" beside a GT3 says nothing; "P4 in
 * GT3" says whether the car arriving is a podium rival or a straggler, which is
 * the whole decision the driver is making as they look. So when the field has
 * more than one class the column switches to the class figure, and in a
 * single-class field — where the two readings are identical anyway — it stays
 * overall. See {@link classMode} for why the switch is all-or-nothing.
 *
 * This is deliberately automatic rather than a setting: the class tag already
 * sits on every row naming which count the number belongs to, and a driver who
 * has to go and find a checkbox before the column means something is a driver
 * who reads the wrong number for the first stint.
 *
 * ## Penalty badges
 * A car that still owes a penalty carries the same badge the standings tower
 * draws — "DT" / "SG" where the sim names the kind, "PEN" where it does not,
 * "×N" for more than one, gone the frame it is served (`penalties` /
 * `penaltyKind`, copied server-side from the standings row; the text comes from
 * the shared runtime's `penaltyBadge`). Next to you on track it answers "is the
 * car I am fighting about to drop out to serve one?". On by default; the
 * relative card's PENALTY setting or `?relative=pen=off` turns it off.
 *
 * ## iRacing: licence and iRating
 * An iRacing row carries the driver's licence ("B 1.41", tinted by iRacing's own
 * licence colour) as a chip in the identity block — the slot LMU's DR/SR shields
 * hold — and their iRating in a small column before the gap ("1.6k", the way
 * iRacing's own relative writes it, with the full figure and any projected
 * race change on its tooltip). Both appear only when the frame carries them
 * (`license`, `iRating`), so an LMU table is exactly the table it always was.
 * `?relative=ir=off` / `lic=off` drop either for one OBS source.
 *
 * ## iRacing: nationality
 * An option, OFF by default: a small flag before the name, from the driver's
 * profile flag (`country`; artwork in overlay/img/flags/). The relative card's NATIONALITY row,
 * or `?relative=flag=on` for one OBS source.
 *
 * ## LMU: virtual energy
 * A VE cell between the name and the gap — the tower's own cell (% over a thin
 * bar, amber at 35 %, red at 15 %, "—" for a class with no budget), from the
 * same reading (`virtualEnergy`, set server-side under the standings row's
 * rule). Opens only on an LMU frame whose field carries energy at all.
 * `?relative=ve=off` or the card's VE switch drops it; `gap=off`, `pit=off`
 * and `num=off` do the same for the gap, the pit flag and the car number, and
 * the name takes whatever width they free.
 *
 * ## RaceRoom: rating and reputation
 * The same two toggles: `ir` puts the ranked rating in the IR cell ("1.5k"),
 * `lic` the reputation in the licence chip's slot (a whole number, banded
 * good / neutral / warning). The projected changes ride the tooltips.
 */
(function () {
  "use strict";

  var mount, tbody, alertEl;
  /** The section root: carries `data-ir`, which opens or collapses the IR column. */
  var rootEl = null;
  var cellLast, cellBest, cellCur, cellDelta;
  var stripCache = {};
  var alertCache = {};
  var rows = new Map();

  /**
   * The panel's view settings, every one an on/off switch that is on unless
   * told otherwise:
   *
   *   pen   the outstanding-penalty badge
   *   ir    iRacing's iRating cell (RaceRoom: ranked rating)
   *   lic   iRacing's licence chip (RaceRoom: reputation)
   *   ve    LMU's virtual energy, % with a thin bar — the tower's VE cell
   *   gap   the signed gap column
   *   pit   the pit-flag column
   *   num   "#7" before the driver's name
   *
   * …and one that is OFF unless asked for:
   *
   *   flag  iRacing's nationality flag before the name
   *
   * `?relative=pen=off,ve=off` pins them for one OBS source (and is then deaf
   * to the app, like the tower's `?standings=`); otherwise they follow the
   * relative card via the appearance channel.
   */
  var VIEW_KEYS = ["pen", "ir", "lic", "ve", "gap", "pit", "num"];
  /** The switches that are off unless the value says on. */
  var OPT_IN_KEYS = ["flag"];
  var view = allOn();
  var viewPinned = false;

  /** A view with every switch on — the panel as it has always looked. */
  function allOn() {
    var v = {};
    for (var i = 0; i < VIEW_KEYS.length; i++) v[VIEW_KEYS[i]] = "on";
    for (var j = 0; j < OPT_IN_KEYS.length; j++) v[OPT_IN_KEYS[j]] = "off";
    return v;
  }

  /** "off" unless the value says on — the opt-in switches' parse. */
  function onIfAsked(val) {
    return val === "on" || val === "1" || val === "yes" ? "on" : "off";
  }

  /** "on" unless the value says off — the parse every toggle here shares. */
  function onOff(val) {
    return val === "off" || val === "0" || val === "no" ? "off" : "on";
  }

  function initView(params) {
    var raw = (params.get("relative") || "").trim().toLowerCase();
    if (raw) {
      viewPinned = true;
      var next = allOn();
      var parts = raw.split(",");
      for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split("=");
        var key = (kv[0] || "").trim();
        var val = (kv[1] || "").trim();
        if (VIEW_KEYS.indexOf(key) >= 0) next[key] = onOff(val);
        if (OPT_IN_KEYS.indexOf(key) >= 0) next[key] = onIfAsked(val);
        if (key === "alert") alertMode = alertModeOf(val);
      }
      view = next;
      return;
    }
    if (window.ApexAppearance && window.ApexAppearance.onRelative) {
      window.ApexAppearance.onRelative(function (next) {
        if (viewPinned || !next) return;
        // Anything the app does not send stays on: an older build's card only
        // ever knew `pen`.
        var v = {};
        for (var i = 0; i < VIEW_KEYS.length; i++) {
          v[VIEW_KEYS[i]] = next[VIEW_KEYS[i]] === "off" ? "off" : "on";
        }
        for (var j = 0; j < OPT_IN_KEYS.length; j++) {
          v[OPT_IN_KEYS[j]] = next[OPT_IN_KEYS[j]] === "on" ? "on" : "off";
        }
        view = v;
        alertMode = alertModeOf(next.alert);
      });
    }
  }

  /**
   * Once the alert has fired for a car it stays up for this long even if the
   * yield condition flickers off — a car dipping in and out of the threshold
   * while it lines up a pass would otherwise strobe the banner. Cleared as soon
   * as a different car takes over the alert.
   */
  var ALERT_HOLD_MS = 2000;

  /**
   * What the panel does to make room for the blue-flag banner (the relative's
   * `alert` setting, or `alert=` in an OBS URL's ?relative=):
   *   'down' — it grows downwards (the original behaviour, the default)
   *   'up'   — it grows upwards: the bottom edge stays where it is
   *   'row'  — it does not grow: the banner takes the place of one row
   * Asked for by a streamer whose relative grew into the widget under it.
   */
  var alertMode = "down";
  function alertModeOf(v) {
    return v === "row" || v === "up" ? v : "down";
  }

  function makeTimingCell(label) {
    var cell = document.createElement("div");
    cell.className = "timing__cell";
    var l = document.createElement("div");
    l.className = "timing__label";
    l.textContent = label;
    var v = document.createElement("div");
    v.className = "timing__value";
    v.textContent = "—";
    cell.appendChild(l);
    cell.appendChild(v);
    return v;
  }

  /**
   * The backmarker ghost, as inline SVG rather than the 👻 emoji.
   *
   * Three reasons the glyph was the wrong call: it renders in whatever colour
   * Segoe UI Emoji decides (so it can't be tinted to match the row state or the
   * brand), its size and baseline vary between the OBS Browser Source and the
   * in-game layer, and the in-game layer scales widgets with a CSS transform —
   * where a bitmap-backed colour emoji goes soft but a vector stays crisp. The
   * overlay also deliberately ships no web fonts, so leaning on an emoji font
   * being present is exactly the dependency the rest of the design avoids.
   */
  function ghostSvg() {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "relative__ghost");
    svg.setAttribute("aria-hidden", "true");
    // Dome + the classic scalloped hem, then two eyes knocked out of it.
    var body = document.createElementNS("http://www.w3.org/2000/svg", "path");
    body.setAttribute(
      "d",
      "M8 1a5.5 5.5 0 0 0-5.5 5.5V14a.6.6 0 0 0 1.05.4L5 13.1l1.45 1.3a.6.6 0 0 0 .8 0L8 13.6l.75.8a.6.6 0 0 0 .8 0L11 13.1l1.45 1.3A.6.6 0 0 0 13.5 14V6.5A5.5 5.5 0 0 0 8 1z"
    );
    body.setAttribute("fill", "currentColor");
    var eyes = document.createElementNS("http://www.w3.org/2000/svg", "path");
    eyes.setAttribute(
      "d",
      "M6.1 5.6a1.15 1.35 0 1 1 0 2.7 1.15 1.35 0 0 1 0-2.7zm3.8 0a1.15 1.35 0 1 1 0 2.7 1.15 1.35 0 0 1 0-2.7z"
    );
    eyes.setAttribute("fill", "var(--bg-panel)");
    svg.appendChild(body);
    svg.appendChild(eyes);
    return svg;
  }

  function createRow() {
    var tr = document.createElement("tr");
    tr.className = "relative__row";
    var posTd = document.createElement("td");
    posTd.className = "relative__cell relative__pos";
    var driverTd = document.createElement("td");
    driverTd.className = "relative__cell relative__driver";
    // The class tag goes FIRST and never moves. This column is read DOWN — the
    // eye is matching colours, not words — so the tag has to sit at the same x
    // on every row; behind the ghost it would jump sideways the moment a car
    // became traffic, in the one element being scanned for. The ghost is a
    // transient state marker and belongs between the identity and the name.
    var classTag = document.createElement("span");
    classTag.className = "relative__class";
    classTag.hidden = true; // no class on this entry yet — see update()
    // Manufacturer badge, part of the identity block with the class tag — same
    // contract as the standings tower: hidden until a manufacturer is known,
    // re-hidden if its file fails to load.
    var badge = document.createElement("img");
    badge.className = "relative__badge";
    badge.alt = "";
    badge.hidden = true;
    badge.onerror = function () {
      badge.hidden = true;
    };
    // Driver profile badge — LMU's own safety/reputation mark, part of the
    // identity block after the car's brand: the cell reads car-then-driver and
    // this mark belongs to the driver. Same hidden-until-known contract as the
    // brand badge; the transient ghost marker stays between identity and name.
    var srBadge = document.createElement("img");
    srBadge.className = "relative__srbadge";
    srBadge.alt = "";
    srBadge.hidden = true;
    srBadge.onerror = function () {
      srBadge.hidden = true;
    };
    // DR + SR rank shields, lobby order (DR first) — see standings.js.
    var drRank = document.createElement("img");
    drRank.className = "relative__rank";
    drRank.alt = "";
    drRank.hidden = true;
    drRank.onerror = function () {
      drRank.hidden = true;
    };
    var srRank = document.createElement("img");
    srRank.className = "relative__rank";
    srRank.alt = "";
    srRank.hidden = true;
    srRank.onerror = function () {
      srRank.hidden = true;
    };
    // iRacing licence chip, right after the class tag: it stands in for the
    // rank shields (the same fact, how the sim grades this driver, for a sim
    // that has none), but sits ahead of the badge run so it cannot come between
    // the adjacent-sibling spacing rules there (.relative__rank + …), which an
    // element in the middle — even a hidden one — breaks on every LMU row.
    // Two chips side by side also read as one identity block. Hidden until known.
    var licChip = document.createElement("span");
    licChip.className = "relative__lic";
    licChip.hidden = true;
    // iRacing nationality flag, straight before the name. Off unless
    // the `flag` switch is on; hidden until the frame names a country.
    var flagChip = document.createElement("span");
    flagChip.className = "relative__flag";
    flagChip.hidden = true;
    // The ghost lives in its own span before the name, so toggling it never
    // rewrites the name text node (which the reconciler diffs).
    var ghostWrap = document.createElement("span");
    ghostWrap.className = "relative__ghost-wrap";
    ghostWrap.hidden = true;
    ghostWrap.title = "Backmarker ahead — you are catching this car";
    ghostWrap.appendChild(ghostSvg());
    var nameSpan = document.createElement("span");
    // Outstanding-penalty badge — first in the cell but floated to its right
    // edge, exactly as in the standings tower (see .standings__pen): the class
    // tag and the name keep their x, and a long name is cut short of it.
    var penChip = document.createElement("span");
    penChip.className = "relative__pen";
    penChip.hidden = true;
    driverTd.appendChild(penChip);
    driverTd.appendChild(classTag);
    driverTd.appendChild(licChip);
    driverTd.appendChild(badge);
    driverTd.appendChild(drRank);
    driverTd.appendChild(srRank);
    driverTd.appendChild(srBadge);
    driverTd.appendChild(ghostWrap);
    driverTd.appendChild(flagChip);
    driverTd.appendChild(nameSpan);
    // iRating (iRacing), between the identity and the gap. Collapsed on every
    // row while the table has no iRatings to show — see `data-ir` in update().
    var irTd = document.createElement("td");
    irTd.className = "relative__cell relative__ir";
    // Virtual energy (LMU): the tower's VE cell — a % over a thin fill bar,
    // the same thresholds and colours — between the identity and the gap. Next
    // to you on track it answers "can the car I am fighting go longer than
    // me?". Collapsed on every row while the table has none (`data-vecol`).
    var veTd = document.createElement("td");
    veTd.className = "relative__cell relative__ve";
    var veBar = document.createElement("span");
    veBar.className = "relative__ve-bar";
    var veText = document.createElement("span");
    veText.className = "relative__ve-text";
    veTd.appendChild(veBar);
    veTd.appendChild(veText);
    var deltaTd = document.createElement("td");
    deltaTd.className = "relative__cell relative__delta";
    // Pit flag, in its own column past the gap rather than a " ·PIT" on the
    // name — same reasoning as the standings tower: a state marker inside the
    // identity moves with it and reads as part of it. The column is reserved on
    // every row so the gap numbers never shift when someone pits.
    var pitTd = document.createElement("td");
    pitTd.className = "relative__cell relative__pit";
    var pitFlag = document.createElement("span");
    // `is-off`, not `hidden`: the flag keeps its box when off so the column
    // holds one width whatever the pit lane is doing. See .pit-flag.is-off.
    pitFlag.className = "pit-flag is-off";
    pitFlag.textContent = "P";
    pitFlag.title = "In the pit lane";
    pitTd.appendChild(pitFlag);
    tr.appendChild(posTd);
    tr.appendChild(driverTd);
    tr.appendChild(irTd);
    tr.appendChild(veTd);
    tr.appendChild(deltaTd);
    tr.appendChild(pitTd);
    return {
      tr: tr,
      posTd: posTd,
      driverTd: driverTd,
      classTag: classTag,
      badge: badge,
      srBadge: srBadge,
      drRank: drRank,
      srRank: srRank,
      ghostWrap: ghostWrap,
      nameSpan: nameSpan,
      licChip: licChip,
      flagChip: flagChip,
      penChip: penChip,
      irTd: irTd,
      veTd: veTd,
      veBar: veBar,
      veText: veText,
      deltaTd: deltaTd,
      pitFlag: pitFlag,
      cache: {},
    };
  }

  function set(row, key, el, prop, value) {
    if (row.cache[key] === value) return;
    row.cache[key] = value;
    el[prop] = value;
  }

  function init(root) {
    rootEl = root;
    // Collapsed until a frame carries an iRating, so an LMU table never draws it.
    rootEl.setAttribute("data-ir", "off");
    // VE likewise until a frame carries it; the gap and pit columns follow
    // their switches from the start, so an off column never flashes in.
    rootEl.setAttribute("data-vecol", "off");
    initView(new URLSearchParams(window.location.search));
    rootEl.setAttribute("data-gap", view.gap === "off" ? "off" : "on");
    rootEl.setAttribute("data-pit", view.pit === "off" ? "off" : "on");
    mount = root.querySelector('[data-role="mount"]');
    mount.innerHTML = "";

    // Timing strip.
    var strip = document.createElement("div");
    strip.className = "timing__strip";
    cellLast = makeTimingCell("Last");
    cellBest = makeTimingCell("Best");
    cellCur = makeTimingCell("Current");
    cellDelta = makeTimingCell("Delta");
    strip.appendChild(cellLast.parentNode);
    strip.appendChild(cellBest.parentNode);
    strip.appendChild(cellCur.parentNode);
    strip.appendChild(cellDelta.parentNode);
    mount.appendChild(strip);

    // Blue-flag / backmarker alert, between the timing strip and the table. It
    // takes the place of one of the table's rows while it shows (fitAlert), so
    // the panel never grows into whatever sits under it on stream.
    alertEl = document.createElement("div");
    alertEl.className = "relative__alert is-crit";
    alertEl.hidden = true;
    mount.appendChild(alertEl);

    // Relative table.
    var table = document.createElement("table");
    table.className = "relative__table";
    tbody = document.createElement("tbody");
    table.appendChild(tbody);
    mount.appendChild(table);
  }

  /**
   * Show/hide the yield banner for the nearest car we owe a move to. Picks the
   * closest such car (there can be more than one in a multiclass train) so the
   * driver is told about the one arriving first.
   */
  function updateAlert(list, fmt, now, ctx) {
    var best = null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e.yieldTo) continue;
      if (!best || Math.abs(e.relativeGapSec) < Math.abs(best.relativeGapSec)) best = e;
    }

    if (!best) {
      // Hold the last alert briefly rather than dropping it the instant the
      // condition blinks off.
      if (alertCache.slot != null && now < alertCache.until) return;
      if (!alertEl.hidden) {
        alertEl.hidden = true;
        alertCache = {};
      }
      return;
    }

    var who = best.driverName || "—";
    if (best.carNumber) who = "#" + best.carNumber + " " + who;
    var why = best.lapsDifference > 0 ? "LAPPING YOU" : (best.carClass || "FASTER CLASS");
    var txt = "⚑ BLUE · " + who + " · " + why + " · " + Math.abs(best.relativeGapSec).toFixed(1) + "s";

    if (alertCache.text !== txt) {
      alertCache.text = txt;
      alertEl.textContent = txt;
    }
    // Bloom when a NEW car takes over the alert, not on every text change — the
    // gap in the banner counts down continuously, and the banner already strobes
    // on its own. What is new here is who you owe the move to.
    if (alertCache.slot !== best.slotId && ctx && ctx.critPulse) ctx.critPulse(alertEl);
    alertCache.slot = best.slotId;
    alertCache.until = now + ALERT_HOLD_MS;
    if (alertEl.hidden) alertEl.hidden = false;
  }

  /**
   * Whether the position column should report each car's place in its own class.
   *
   * Two conditions, and the second is the fussy one:
   *
   *   - the FIELD carries more than one class. Counted over `frame.standings`,
   *     not over the relative list: a GT3 in the middle of a GT3 train is
   *     surrounded by its own class and would otherwise flip the column back to
   *     overall for the length of the train, which is exactly the moment the
   *     class number matters most.
   *   - every visible row actually has a class position. One car the provider
   *     could not place (an unrecognised mod class, a car not yet in the
   *     standings) would otherwise print its overall position in a column of
   *     class positions, with nothing to say which is which — a column that
   *     means two things at once is worse than one that means the less useful
   *     thing. So the switch is all-or-nothing, and the table falls back whole.
   *
   * Classes are counted by the RAW `carClass` string — the same key the tower
   * groups on and `positionMeta` counts — so the panels cannot disagree about
   * how many classes are out there.
   */
  function classMode(frame, list) {
    if (!list.length) return false;
    var standings = (frame && frame.standings) || [];
    var classes = new Set();
    for (var i = 0; i < standings.length; i++) {
      var c = standings[i] && standings[i].carClass;
      if (c) classes.add(c);
    }
    if (classes.size < 2) return false;
    for (var j = 0; j < list.length; j++) {
      var p = list[j].classPosition;
      if (typeof p !== "number" || p <= 0) return false;
    }
    return true;
  }

  /**
   * An iRating the way iRacing's own relative writes it: "1.6k" from 1000 up,
   * the bare figure below. The column is a glance — who is quick, who is new —
   * and the full number is on the tooltip.
   */
  function irShort(ir) {
    if (ir >= 1000) return (Math.round(ir / 100) / 10).toFixed(1) + "k";
    return String(Math.round(ir));
  }

  /** Reputation band, as the tower draws it: ≥85 good, 70–85 neutral, below 70 a warning. */
  function repBand(rep) {
    return rep >= 85 ? "good" : rep >= 70 ? "ok" : "warn";
  }

  /** "+2.3" / "−11.0" / "0.0" — a projected RaceRoom change, one decimal. */
  function signed1(d) {
    var n = Math.round(d * 10) / 10;
    return n > 0 ? "+" + n.toFixed(1) : n < 0 ? "−" + (-n).toFixed(1) : "0.0";
  }

  /**
   * RaceRoom: the rating in the IR cell (same short form), the reputation in
   * the licence chip's slot (a whole number, banded), the projections on the
   * tooltips — the relative panel is a glance, the tower carries R±.
   */
  function renderR3e(row, e, irOn, licOn) {
    if (irOn) {
      var has = typeof e.r3eRating === "number" && e.r3eRating > 0;
      set(row, "ir", row.irTd, "textContent", has ? irShort(e.r3eRating) : "");
      var d = typeof e.r3eRatingDelta === "number" && isFinite(e.r3eRatingDelta) ? e.r3eRatingDelta : null;
      set(row, "irTitle", row.irTd, "title", has
        ? "Rating " + Math.round(e.r3eRating) + (d === null ? "" : " (" + signed1(d) + " if the race finished now)")
        : "");
    }
    var hasRep = licOn && typeof e.r3eReputation === "number" && isFinite(e.r3eReputation);
    var repText = hasRep ? String(Math.round(e.r3eReputation)) : "";
    if (row.cache.lic !== "rep:" + repText) {
      row.cache.lic = "rep:" + repText;
      row.licChip.textContent = repText;
      row.licChip.hidden = !repText;
    }
    var rd = typeof e.r3eReputationDelta === "number" && isFinite(e.r3eReputationDelta) ? e.r3eReputationDelta : null;
    set(row, "licTitle", row.licChip, "title", hasRep
      ? "Reputation " + e.r3eReputation.toFixed(1) +
        (rd === null ? "" : " (" + (rd > 0 ? "+" : rd < 0 ? "−" : "") + Math.abs(rd).toFixed(2) + " if the race finished now)")
      : "");
    if (row.cache.licCls !== "") {
      row.cache.licCls = "";
      row.licChip.removeAttribute("data-lic");
    }
    var band = hasRep ? repBand(e.r3eReputation) : "";
    if (row.cache.repBand !== band) {
      row.cache.repBand = band;
      if (band) row.licChip.setAttribute("data-rep", band);
      else row.licChip.removeAttribute("data-rep");
    }
  }

  /**
   * The nationality flag: the country's flag (overlay/img/flags/, lipis/
   * flag-icons, MIT) drawn as the chip's background, the country's name on
   * the tooltip. While it is on, a row with no country keeps an invisible
   * one (`data-empty`) so its name starts at the same x as every other.
   */
  function paintFlag(row, on, e) {
    var c = e.country;
    // Only a well-formed file stem goes into the url(): "gb", "gb-eng".
    var flag = on && c && typeof c.flag === "string" && /^[a-z]{2}(-[a-z]{3})?$/.test(c.flag) ? c.flag : "";
    var state = !on ? "" : flag || "-";
    if (row.cache.flag === state) return;
    row.cache.flag = state;
    var el = row.flagChip;
    el.hidden = !on;
    if (flag) {
      el.style.setProperty("background-image", 'url("img/flags/' + flag + '.svg")');
      el.setAttribute("data-flag", flag);
      el.removeAttribute("data-empty");
      el.title = String(c.name || c.code || flag);
      el.setAttribute("aria-label", el.title);
    } else {
      el.style.removeProperty("background-image");
      el.removeAttribute("data-flag");
      if (on) el.setAttribute("data-empty", "1");
      else el.removeAttribute("data-empty");
      el.title = "";
      el.removeAttribute("aria-label");
    }
  }

  /** The IR cell and the licence chip for one row (iRacing only). */
  function renderIRacing(row, e, irOn, licOn) {
    if (row.cache.repBand) {
      // Back from a RaceRoom frame: the chip is a licence again.
      row.cache.repBand = "";
      row.licChip.removeAttribute("data-rep");
    }
    if (irOn) {
      var has = typeof e.iRating === "number" && e.iRating > 0;
      set(row, "ir", row.irTd, "textContent", has ? irShort(e.iRating) : "");
      var d = typeof e.iRatingDelta === "number" && isFinite(e.iRatingDelta)
        ? Math.round(e.iRatingDelta)
        : null;
      var title = has
        ? "iRating " + Math.round(e.iRating) +
          (d === null ? "" : " (" + (d > 0 ? "+" : d < 0 ? "\u2212" : "") + Math.abs(d) + " if the race finished now)")
        : "";
      set(row, "irTitle", row.irTd, "title", title);
    }
    var lic = licOn && e.license && e.license.text ? e.license : null;
    var licText = lic ? String(lic.text) : "";
    if (row.cache.lic !== licText) {
      row.cache.lic = licText;
      paintLicence(row.licChip, licText); // "2.42 | A", as the tower draws it
      row.licChip.hidden = !licText;
      row.licChip.title = licText ? "Licence " + licText : "";
      row.cache.licTitle = undefined;
    }
    // Only the licence CLASS letter goes to CSS (data-lic); overlay.css paints
    // the two halves in that class's colours (.standings__lic).
    var licCls = licText ? licClassOf(licText) : "";
    if (row.cache.licCls !== licCls) {
      row.cache.licCls = licCls;
      if (licCls) row.licChip.setAttribute("data-lic", licCls);
      else row.licChip.removeAttribute("data-lic");
    }
  }

  /**
   * The licence chip's two halves, the tower's exactly (standings.js
   * paintLicence): safety rating, then the class letter. Pro reads P.
   */
  function paintLicence(chip, text) {
    chip.textContent = "";
    if (!text) return;
    var m = /^\s*(PWC|[RDCBAP])\s*([0-9]+(?:\.[0-9]+)?)?/i.exec(text);
    if (!m) {
      chip.textContent = text;
      return;
    }
    var sr = document.createElement("span");
    sr.className = "lic__sr";
    sr.textContent = m[2] || "";
    var cls = document.createElement("span");
    cls.className = "lic__cls";
    cls.textContent = m[1].toUpperCase() === "PWC" ? "P" : m[1].toUpperCase();
    chip.appendChild(sr);
    chip.appendChild(cls);
  }

  /** "B 1.41" → "b"; "PWC 4.99"/"P 4.99" (Pro) → "p"; anything else → "". */
  function licClassOf(text) {
    var c = String(text).trim().charAt(0).toLowerCase();
    return "rdcbap".indexOf(c) >= 0 && c ? c : "";
  }

  /** Write an on/off attribute on the section root, only when it changed. */
  function setRootAttr(attr, on) {
    var v = on ? "on" : "off";
    if (rootEl && rootEl.getAttribute(attr) !== v) rootEl.setAttribute(attr, v);
  }

  /**
   * Whether this frame's field runs on virtual energy at all: an LMU frame
   * (never iRacing or RaceRoom — no car there has a budget) with at least one
   * standings row carrying a reading.
   */
  function veInField(frame) {
    if (!frame || frame.source === "iracing" || frame.source === "r3e") return false;
    var s = frame.standings || [];
    for (var i = 0; i < s.length; i++) {
      var v = s[i] && s[i].virtualEnergy;
      if (typeof v === "number" && v >= 0) return true;
    }
    return false;
  }

  /**
   * Virtual energy: % over a fill bar, exactly as the tower's renderVe — the
   * same thresholds (≤35 % low, ≤15 % critical) and the same "—" for a car in
   * a class with no budget, so the two panels never disagree about a car.
   */
  function renderVe(row, e, fmt) {
    var hasVe = fmt.has(e.virtualEnergy) && e.virtualEnergy >= 0;
    var vePct = hasVe ? Math.round(e.virtualEnergy * 100) : -1;
    set(row, "veText", row.veText, "textContent", hasVe ? vePct + "%" : "—");
    if (row.cache.vePct !== vePct) {
      row.cache.vePct = vePct;
      row.veBar.style.width = hasVe ? Math.max(0, Math.min(100, vePct)) + "%" : "0%";
      var veState = !hasVe ? "none" : vePct <= 15 ? "crit" : vePct <= 35 ? "low" : "ok";
      row.veTd.setAttribute("data-ve", veState);
    }
  }

  function update(frame, ctx) {
    var fmt = ctx.fmt;
    var lap = frame.player ? frame.player.lap : null;

    if (lap) {
      var last = fmt.lapTime(lap.last);
      var best = fmt.lapTime(lap.best);
      var cur = fmt.lapTime(lap.current);
      var d = fmt.delta(lap.delta);
      if (stripCache.last !== last) { stripCache.last = last; cellLast.textContent = last; }
      if (stripCache.best !== best) { stripCache.best = best; cellBest.textContent = best; }
      if (stripCache.cur !== cur) { stripCache.cur = cur; cellCur.textContent = cur; }
      if (stripCache.delta !== d) {
        stripCache.delta = d;
        cellDelta.textContent = d;
        // Colour the delta: ahead of reference (negative) is green, behind red.
        cellDelta.className =
          "timing__value" +
          (typeof lap.delta === "number" && lap.delta !== fmt.UNKNOWN
            ? lap.delta < 0
              ? " pos"
              : lap.delta > 0
                ? " neg"
                : ""
            : "");
      }
    }

    // Relative table.
    var list = frame.relative || [];
    var seen = new Set();
    updateAlert(list, fmt, Date.now(), ctx);

    // Which count the position column is reporting this frame. Decided once for
    // the whole table — see classMode.
    var inClass = classMode(frame, list);

    // The iRacing column and chip: open only when some row carries the data.
    // On RaceRoom the same toggles carry its ranked rating and reputation.
    var r3e = !!frame && frame.source === "r3e";
    var irOn = false;
    var licOn = false;
    var flagOn = false;
    for (var q = 0; q < list.length; q++) {
      if (r3e) {
        if (typeof list[q].r3eRating === "number" && list[q].r3eRating > 0) irOn = true;
        if (typeof list[q].r3eReputation === "number" && isFinite(list[q].r3eReputation)) licOn = true;
        continue;
      }
      if (typeof list[q].iRating === "number" && list[q].iRating > 0) irOn = true;
      if (list[q].license && list[q].license.text) licOn = true;
      if (list[q].country && list[q].country.code) flagOn = true;
    }
    irOn = irOn && view.ir !== "off";
    // Nationality: off unless switched on, and only on a table that has any.
    flagOn = flagOn && view.flag === "on";
    licOn = licOn && view.lic !== "off";
    var irAttr = irOn ? "on" : "off";
    if (rootEl && rootEl.getAttribute("data-ir") !== irAttr) rootEl.setAttribute("data-ir", irAttr);

    // VE, and the two switchable columns. VE opens on an LMU frame whose FIELD
    // carries energy (any standings row), not on whether the few cars near you
    // do: in a mixed LMP2 / GT3 field the column would otherwise blink in and
    // out as cars with and without a budget came past. A field with none (an
    // LMP2-only race, a replay — its feed's energy is a constant, dropped
    // server-side) draws no column of dashes.
    var veOn = view.ve !== "off" && veInField(frame);
    setRootAttr("data-vecol", veOn);
    setRootAttr("data-gap", view.gap !== "off");
    setRootAttr("data-pit", view.pit !== "off");
    var numOn = view.num !== "off";

    // The two cars either side of the player are Tier 1: they are the race you
    // are actually in. Everything further up or down the list is context, and
    // sizing all of it alike is what makes the panel something you have to read
    // rather than glance at.
    var playerIdx = -1;
    for (var pi = 0; pi < list.length; pi++) {
      if (list[pi].isPlayer) {
        playerIdx = pi;
        break;
      }
    }

    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      var isNear = playerIdx >= 0 && Math.abs(i - playerIdx) === 1;
      var row = rows.get(e.slotId);
      if (!row) {
        row = createRow();
        rows.set(e.slotId, row);
      }
      seen.add(e.slotId);

      set(row, "cls", row.tr, "className",
        "relative__row" +
          (e.isPlayer ? " relative__row--player" : "") +
          (isNear ? " relative__row--near" : "") +
          (e.yieldTo ? " relative__row--yield" : "") +
          (e.trafficAhead ? " relative__row--traffic" : ""));
      // The class figure when the field is multiclass, the overall one otherwise.
      // The tooltip is written alongside it because the digits alone cannot say
      // which of the two they are, and a driver checking a surprising number
      // deserves an answer without leaving the panel.
      set(
        row,
        "pos",
        row.posTd,
        "textContent",
        fmt.intVal(inClass ? e.classPosition : e.position),
      );
      set(
        row,
        "posTitle",
        row.posTd,
        "title",
        inClass
          ? "Position in " + ctx.classLabel(e.carClass || "") + " (P" +
            fmt.intVal(e.position) + " overall)"
          : "Race position",
      );

      // Which class this car is in, as a tag at the head of the cell. A driver
      // reading this table is deciding whether the car arriving is a rival for
      // position or a faster class coming through, and that is a different
      // decision — the gap alone cannot tell them which.
      //
      // A class is fixed for the life of a slotId, so after the first frame all
      // of this is cache hits: three comparisons per row per frame.
      var cls = e.carClass || "";
      var hasClass = !!cls;
      if (row.cache.classOn !== hasClass) {
        row.cache.classOn = hasClass;
        row.classTag.hidden = !hasClass;
      }
      if (hasClass) {
        set(row, "classText", row.classTag, "textContent", ctx.classAbbrev(cls));
        var col = ctx.classColor(cls);
        if (row.cache.classCol !== col) {
          row.cache.classCol = col;
          // ONE custom property drives both the text and the edge (see
          // .relative__class): the two are the same fact, and writing them
          // separately is how they come to disagree.
          row.classTag.style.setProperty("--cls", col);
        }
        var full = ctx.classLabel(cls);
        if (row.cache.classTitle !== full) {
          // One guard, two writes: the tooltip and the accessible name are the
          // same fact and must never be written apart.
          row.cache.classTitle = full;
          row.classTag.title = full;
          row.classTag.setAttribute("aria-label", full);
        }
      }

      // Manufacturer badge. `hidden` is cleared on every src change — a
      // previous name's load error may have hidden the element, and the error
      // handler only fires for the file it belongs to.
      var manu = e.manufacturer || "";
      if (row.cache.manu !== manu) {
        row.cache.manu = manu;
        if (manu) {
          row.badge.src = "/carbadges/" + encodeURIComponent(manu) + ".svg";
          row.badge.hidden = false;
        } else {
          row.badge.removeAttribute("src");
          row.badge.hidden = true;
        }
      }

      // DR + SR rank shields, via the shared writer (see client.js).
      ctx.applyRankBadge(row.drRank, row.cache, "drRank", "dr", e.driverRank);
      ctx.applyRankBadge(row.srRank, row.cache, "srRank", "sr", e.safetyRank);

      // Driver profile badge, same contract as the brand badge above. Static
      // artwork shipped with the overlay (overlay/driverbadges/).
      var srb = e.driverBadge || "";
      if (row.cache.srb !== srb) {
        row.cache.srb = srb;
        if (srb) {
          row.srBadge.src = "/driverbadges/" + encodeURIComponent(srb) + ".svg";
          row.srBadge.title = ctx.driverBadgeLabel(srb);
          row.srBadge.hidden = false;
        } else {
          row.srBadge.removeAttribute("src");
          row.srBadge.hidden = true;
        }
      }

      var name = e.driverName || "—";
      if (e.carNumber && numOn) name = "#" + e.carNumber + " " + name;
      set(row, "name", row.nameSpan, "textContent", name);
      // The name is cut with an ellipsis only when the row is truly out of
      // room, so the full one rides the tooltip.
      var title = e.driverName || "";
      if (title && e.carNumber) title = "#" + e.carNumber + " " + title;
      set(row, "nameTitle", row.nameSpan, "title", title);

      if (r3e) renderR3e(row, e, irOn, licOn);
      else renderIRacing(row, e, irOn, licOn);

      // Nationality (iRacing; off unless switched on).
      paintFlag(row, flagOn, e);

      if (veOn) renderVe(row, e, fmt);

      // Written only while the column shows; collapsed, its cells are
      // display:none and a write every frame would be waste.
      if (view.gap !== "off") {
        var gapText = e.isPlayer ? "—" : fmt.relGap(e.relativeGapSec);
        set(row, "delta", row.deltaTd, "textContent", gapText);
      }

      // Outstanding penalties. Cached on the badge text, so a clean field costs
      // one string compare per row and no DOM writes.
      var pen = view.pen === "off" ? "" : ctx.penaltyBadge(e);
      if (row.cache.pen !== pen) {
        row.cache.pen = pen;
        row.penChip.textContent = pen;
        row.penChip.hidden = !pen;
        row.penChip.title = pen ? ctx.penaltyBadgeTitle(e) : "";
        row.penChip.setAttribute("data-kind", pen ? e.penaltyKind || "unknown" : "");
      }

      // Pit state, flagged past the gap (see createRow).
      var inPit = !!e.inPit;
      if (row.cache.inPit !== inPit) {
        row.cache.inPit = inPit;
        row.pitFlag.classList.toggle("is-off", !inPit);
      }

      // Positional insert: touch the DOM only when the row is genuinely out of
      // place. An unconditional appendChild is a remove + insert on the live
      // table — a layout invalidation per row per update for an order that is
      // stable most of the time.
      if (tbody.childNodes[i] !== row.tr) {
        tbody.insertBefore(row.tr, tbody.childNodes[i] || null);
      }
    }

    rows.forEach(function (row, slot) {
      if (!seen.has(slot)) {
        if (row.tr.parentNode) row.tr.parentNode.removeChild(row.tr);
        rows.delete(slot);
      }
    });

    fitAlert(list, playerIdx);
    growUp();
  }

  /** The table row the banner is standing in for, or null. */
  var droppedTr = null;
  /** The upward shift applied for 'up' (px), and the page anchored for it. */
  var upShift = -1;
  var anchoredPage = null;

  /**
   * 'up': the panel keeps its BOTTOM edge where it is and grows upwards.
   *
   * On an OBS single-widget page the widget is anchored to the bottom of the
   * browser source, so it grows up into the room above it there (size the
   * source with that room). Everywhere else (the in-game layer, where a
   * widget is pinned by its top-left corner) the panel is lifted by the
   * banner's height while the banner shows, so its bottom stays put.
   */
  function growUp() {
    var page = rootEl && typeof rootEl.closest === "function" ? rootEl.closest(".single-page") : null;
    var anchor = alertMode === "up" ? page : null;
    if (anchoredPage !== anchor) {
      if (anchoredPage) {
        anchoredPage.style.position = "";
        anchoredPage.style.bottom = "";
        anchoredPage.style.left = "";
      }
      if (anchor) {
        anchor.style.position = "absolute";
        anchor.style.bottom = "0";
        anchor.style.left = "0";
      }
      anchoredPage = anchor;
    }
    var shift = 0;
    if (alertMode === "up" && !page && !alertEl.hidden) {
      var r = alertEl.getBoundingClientRect ? alertEl.getBoundingClientRect() : null;
      // the banner's own height plus its 2px gap to the table
      shift = r && r.height > 0 ? Math.round(r.height) + 2 : 0;
    }
    if (shift === upShift) return;
    upShift = shift;
    if (rootEl) rootEl.style.marginTop = shift ? -shift + "px" : "";
  }

  /**
   * While the blue-flag banner shows, it takes the place of one of the table's
   * own rows instead of adding a line, so the panel keeps its height. A
   * streamer's relative grew into the widget under it on stream every time a
   * faster car came up behind.
   *
   * The row given up is the car furthest from you — the least relevant one on
   * the panel. On a tie it is the car ahead, because the car the banner is
   * about comes from behind; and it is never that car's own row. The banner is
   * sized to exactly the height the table loses, measured only when the row
   * given up changes (a layout read on a change, not per frame).
   */
  function fitAlert(list, playerIdx) {
    var drop = null;
    if (alertMode === "row" && !alertEl.hidden && list.length >= 3) {
      var last = list.length - 1;
      var p = playerIdx >= 0 ? playerIdx : Math.floor(list.length / 2);
      var pick = last - p > p ? last : 0;
      if (list[pick].slotId === alertCache.slot) pick = pick === 0 ? last : 0;
      if (pick !== p && list[pick].slotId !== alertCache.slot) {
        var r = rows.get(list[pick].slotId);
        drop = r ? r.tr : null;
      }
    }
    if (droppedTr === drop) return;
    if (droppedTr) droppedTr.hidden = false;
    droppedTr = drop;
    if (!drop) {
      alertEl.classList.remove("is-slot");
      alertEl.style.height = "";
      return;
    }
    var table = tbody.parentNode;
    var before = table && table.getBoundingClientRect ? table.getBoundingClientRect().height : 0;
    drop.hidden = true;
    var after = table && table.getBoundingClientRect ? table.getBoundingClientRect().height : 0;
    var h = before - after;
    alertEl.classList.add("is-slot");
    alertEl.style.height = h > 0 ? h + "px" : "";
  }

  /* Pure surface for the headless test. */
  window.ApexRelative = {
    droppedRow: function () {
      return droppedTr;
    },
    alertMode: function () {
      return alertMode;
    },
  };

  window.ApexOverlay.registerWidget("relative", {
    throttleMs: 60, // snappy — gaps are dead-reckoned server-side at 30 Hz
    init: init,
    update: update,
  });
})();
