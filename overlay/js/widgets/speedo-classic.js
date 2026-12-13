/**
 * widgets/speedo-classic.js — the "Classic" design: an analogue rev counter.
 * -----------------------------------------------------------------------------
 * Asked for by a streamer: "a classic analogue rev counter with speed and some
 * little tyre temp readouts", square so it tucks in beside a wheel cam. Drawn
 * as a physical instrument rather than a flat icon — a satin-black bezel with a
 * lit outer rim and a shaded inner chamfer, a matt dial face that falls away
 * into the bezel's shadow, printed white DIN-style numerals, a tapered needle
 * with a counterweight tail and a domed cap, a shift lamp, a recessed LCD for
 * gear and speed, and four tyre temperatures laid out as a plan of the car.
 *
 * ## The scale follows the car
 * The dial is printed for the car in the seat: `dialScale(maxRpm)` picks the
 * top of the scale (the next round figure clear of the car's maximum), the
 * numeral step, and where the red band starts — the same `BAND_RED` fraction
 * of the car's own rev range at which the rest of the speedo family turns red.
 * A GT3 at 8000 and a Hypercar at 9500 get differently printed dials. The
 * plate is baked per scale (the kit's `bakeKey` hook), so the moving parts
 * stay the only per-frame cost. No published maximum = a plain 0–9 dial with
 * no red band and a dark shift lamp: nothing is invented.
 *
 * ## The needle is damped, not filtered
 * The feed arrives at 30–60 Hz in steps; a needle that jumped between them
 * would look digital. It eases toward the reading with a ~45 ms time constant
 * (the kit's `prep` hook, which keeps drawing on animation frames only while
 * the needle is still moving), so it sweeps like a real one without lagging
 * the engine by anything the eye can see. Without requestAnimationFrame (the
 * headless test) it snaps.
 *
 * ## Tyre colours are the Tyre temps widget's verdict
 * The four readouts are coloured by `ApexTyres.tempLamp` — the tyres widget's
 * own judgement of core temperature against the sim's published optimum — so
 * the two widgets can never disagree about a tyre. The pill is that widget's
 * lamp, the number takes its text colour. No optimum = hollow pill, plain
 * number. An iRacing pit reading (not live) prints dimmed and unjudged.
 *
 * ## Fuel and energy are two gauges either side of the hub
 * Inside the numerals, concentric with the rev scale, so they read as part of
 * the one instrument rather than stuck on it: the tank on the left (pump
 * symbol), the virtual-energy budget on the right (bolt), each an E-to-F arc
 * with a lit bar for how full it is and the laps it is good for printed
 * beside the symbol. The bar is the tank as a FRACTION — litres over the
 * car's published capacity, energy as its own percent — so it needs no unit
 * and reads the same in gallons. No capacity published = no bar, the laps
 * still print. A car with no energy budget has no right-hand gauge at all
 * (an empty one would read as "out of energy"), and the plate is baked per
 * car for that, like the scale. Under LOW_LAPS of range the gauge's bar and
 * figure turn red; a gauge whose budget runs out first is the one that turns.
 *
 * ## The centre is the driver's choice
 * Above the hub sits the printed `×1000 r/min` legend, a live DELTA, or
 * nothing — the speedo's Centre setting (appearance `speedoClassic.centre`).
 * The delta is the lap delta the Delta widget shows, as a signed number:
 * green while gaining, red while losing, drawn UNDER the needle so the needle
 * sweeps across it like a real pointer over a printed face. Asked for by a
 * streamer who cropped the Delta bar over the legend and found the needle
 * went behind it.
 *
 * ## Two readout modes, one button
 * The gauges' figures and the four tyre readouts have two meanings (appearance
 * `speedoClassic.info`): LAPS · TEMP (the default — laps of range, tyre
 * temperatures) or % · LIFE (fuel and energy as percent left, tyre life as
 * percent of tread left), so the driver can check wear without a second
 * widget. A wheel button bound to `dash.infoToggle` flips it; the choice is
 * one setting carried to every surface on the appearance channel, so the
 * in-game dash, an OBS source and the VR panel turn together. Life is
 * coloured by the Tyre temps widget's own wear buckets (`ApexTyres.wearBucket`)
 * so the two widgets agree. The gauge bars, and the red under LOW_LAPS of
 * range, mean the same in both modes. A small label under the car plan
 * names the mode — always while % · LIFE is up, briefly after switching back
 * — and brightens for a moment on every switch, while the readouts fade in.
 *
 * Built on the shared canvas kit in speedo-gt3.js. The BG slider fades the
 * bezel, face and LCD glass; the printed scale, needle and readouts stay.
 */
(function () {
  "use strict";

  var DW = 600,
    DH = 600;
  var CX = 300,
    CY = 300;

  /* Radii, outermost first. */
  var R_OUT = 288; /* bezel outer edge (room left for the drop shadow) */
  var R_RIM = 279; /* where the lit outer roll meets the flat lip       */
  var R_LIP = 273; /* where the lip turns down into the inner chamfer   */
  var R_TRIM = 262; /* the polished trim ring round the face            */
  var R_FACE = 256; /* the dial face                                    */
  var R_TICK = 244; /* outer end of every tick                          */
  var R_NUM = 190; /* numeral centres                                   */

  /* 270° of sweep, zero at about half past seven. Angles in this file are
     measured from 12 o'clock, clockwise, in radians. */
  var START = (-135 * Math.PI) / 180;
  var SWEEP = (270 * Math.PI) / 180;

  /** Needle time constant. Under a feed frame at 30 Hz, so steps blur away. */
  var TAU_MS = 45;
  /** Shift-lamp flash half-period — the Apex cluster's own FLASH_MS. */
  var FLASH_MS = 110;

  var FD = "Bahnschrift, 'DIN Alternate', 'Segoe UI Semibold', Arial, sans-serif";

  /** Baseline of the centre delta readout, between the shift lamp and the hub. */
  var DELTA_Y = 256;

  var LCD = { x: 204, y: 346, w: 192, h: 76 };
  var LAMP = { x: CX, y: 172, r: 11 };

  /* The fuel / energy gauges: arcs on this radius, inside the numerals. */
  var R_SUB = 146;
  /** Half the sweep of each gauge, either side of 9 and 3 o'clock. */
  var SUB_HALF = (32 * Math.PI) / 180;
  /** Under this many laps of range a gauge turns red. */
  var LOW_LAPS = 2;
  /** The printed reserve band: the bottom eighth of each gauge. */
  var RESERVE = 0.125;
  /* side -1 = left of the hub, E at the bottom, F at the top; +1 mirrors it. */
  var GAUGES = [
    { k: "fuel", side: -1 },
    { k: "ve", side: 1 },
  ];

  /* The readout mode's label and its switch animation. */
  var INFO_Y = 548; /* baseline of the mode label, under the car plan */
  var SWAP_MS = 220; /* the new readouts fade in over this */
  var FLASH_HOLD_MS = 1200; /* the label stays bright this long after a switch */
  var FLASH_FADE_MS = 600; /* then settles over this */
  var INFO_LABEL = { laps: "LAPS · TEMP", pct: "% · LIFE" };

  /* ---------------------------------------------------------------------- */
  /*  Pure helpers (exported for the test)                                   */
  /* ---------------------------------------------------------------------- */

  function bands() {
    var s = window.ApexSpeedo || {};
    return {
      red: typeof s.BAND_RED === "number" ? s.BAND_RED : 0.93,
      shift: typeof s.BAND_SHIFT === "number" ? s.BAND_SHIFT : 0.985,
    };
  }

  /**
   * How the dial is printed for a car whose maximum is `maxRpm`.
   * top      the end of the scale — at least 400 rpm clear of the maximum,
   *          rounded up to the numeral step, so the needle never pins at
   *          the stop on a car that really reaches its limiter
   * major    rpm between numerals (1000, or 2000 / 5000 for screamers)
   * sub      tick subdivisions per numeral
   * redFrom  where the red band starts, or null with no maximum published
   */
  function dialScale(maxRpm) {
    var known = typeof maxRpm === "number" && isFinite(maxRpm) && maxRpm > 1000;
    if (!known) return { top: 9000, major: 1000, sub: 4, redFrom: null };
    var base = maxRpm + 400;
    var major = base <= 11000 ? 1000 : base <= 22000 ? 2000 : 5000;
    var top = Math.ceil(base / major) * major;
    var sub = major === 5000 ? 5 : top / major > 10 ? 2 : 4;
    var redFrom = Math.floor((maxRpm * bands().red) / 100) * 100;
    return { top: top, major: major, sub: sub, redFrom: redFrom };
  }

  /** Needle angle (from 12 o'clock, clockwise, radians) for an rpm. */
  function needleAngle(rpm, top) {
    var f = typeof rpm === "number" && rpm > 0 && top > 0 ? rpm / top : 0;
    if (f > 1) f = 1;
    return START + SWEEP * f;
  }

  function px(r, a) {
    return CX + r * Math.sin(a);
  }
  function py(r, a) {
    return CY - r * Math.cos(a);
  }
  /** Canvas arc() angle for a dial angle. */
  function ca(a) {
    return a - Math.PI / 2;
  }

  /** Device pixels per design unit, for the shadow APIs that ignore the CTM. */
  function devScale(g) {
    if (typeof g.getTransform !== "function") return 1;
    var m = g.getTransform();
    return m && m.a > 0 ? m.a : 1;
  }

  /**
   * Bahnschrift's semi-condensed width, where the engine can ask for it: the
   * proportions of DIN 1451 that real instrument faces are printed in. An
   * engine without `fontStretch` just draws the normal width.
   */
  function condensed(g, on) {
    if ("fontStretch" in g) g.fontStretch = on ? "semi-condensed" : "normal";
  }

  function rr(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + r, r);
    g.arcTo(x + w, y + h, x + w - r, y + h, r);
    g.arcTo(x, y + h, x, y + h - r, r);
    g.arcTo(x, y, x + r, y, r);
    g.closePath();
  }

  function disc(g, r) {
    g.beginPath();
    g.arc(CX, CY, r, 0, Math.PI * 2);
  }

  function lin(g, x0, y0, x1, y1, stops) {
    var gr = g.createLinearGradient(x0, y0, x1, y1);
    for (var i = 0; i < stops.length; i += 2) gr.addColorStop(stops[i], stops[i + 1]);
    return gr;
  }

  var noiseTile = null;
  function noise() {
    if (noiseTile) return noiseTile;
    var n = document.createElement("canvas");
    n.width = n.height = 96;
    var nx = n.getContext("2d");
    var img = nx.createImageData(96, 96);
    for (var i = 0; i < img.data.length; i += 4) {
      var v = 110 + Math.random() * 50;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    nx.putImageData(img, 0, 0);
    noiseTile = n;
    return n;
  }

  /* ---------------------------------------------------------------------- */
  /*  Colours shared with the Tyre temps widget                             */
  /* ---------------------------------------------------------------------- */

  var tokens = null;
  /** theme.css tokens, read once; the literal fallbacks are their values. */
  function tok() {
    if (tokens) return tokens;
    var want = {
      cyan: ["--ac-cyan", "#22d3ee"],
      gain: ["--pos-gain", "#35d07f"],
      warn: ["--warn", "#ffb020"],
      loss: ["--pos-loss", "#ff5470"],
    };
    var cs = null;
    try {
      if (typeof getComputedStyle === "function" && document.documentElement) {
        cs = getComputedStyle(document.documentElement);
      }
    } catch (e) {
      cs = null;
    }
    tokens = {};
    for (var k in want) {
      var v = cs ? String(cs.getPropertyValue(want[k][0]) || "").trim() : "";
      tokens[k] = /^(#|rgb|hsl)/.test(v) ? v : want[k][1];
    }
    return tokens;
  }

  /** [lamp fill or null for a hollow pill, number colour] — tyres.js / overlay.css. */
  function tyreColours(lamp) {
    var t = tok();
    switch (lamp) {
      case "freezing":
        return ["#2f6fd0", "#6ea3f0"];
      case "cold":
        return [t.cyan, t.cyan];
      case "ok":
        return [t.gain, "#f3f0e8"];
      case "hot":
        return [t.warn, t.warn];
      case "burning":
        return [t.loss, t.loss];
      default:
        return [null, "#f3f0e8"];
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  The plate                                                              */
  /* ---------------------------------------------------------------------- */

  function bakeBezel(g, s) {
    /* drop shadow onto whatever is behind the gauge */
    g.save();
    g.shadowColor = "rgba(0,0,0,.65)";
    g.shadowBlur = 14 * s;
    g.shadowOffsetY = 5 * s;
    disc(g, R_OUT - 1);
    g.fillStyle = "#0b0c0d";
    g.fill();
    g.restore();

    /* the outer roll: satin black, one narrow band of light along the top */
    disc(g, R_OUT);
    g.fillStyle = lin(g, 0, CY - R_OUT, 0, CY + R_OUT, [
      0, "#7c8087", 0.06, "#45484d", 0.2, "#202225", 0.55, "#111214", 1, "#050506",
    ]);
    g.fill();

    /* the flat lip: satin black, with a soft anisotropic sheen */
    disc(g, R_RIM);
    g.fillStyle = lin(g, 0, CY - R_RIM, 0, CY + R_RIM, [0, "#26282b", 0.5, "#151618", 1, "#0b0c0d"]);
    g.fill();
    sheen(g, R_RIM, [0.02, 0.12, 0.01, 0.02, 0.06, 0.01, 0.09, 0.02]);

    /* the inner chamfer: faces down at the top (dark), up at the bottom (lit) */
    disc(g, R_LIP);
    g.fillStyle = lin(g, 0, CY - R_LIP, 0, CY + R_LIP, [
      0, "#030304", 0.45, "#0e0f11", 0.8, "#25272b", 1, "#45484e",
    ]);
    g.fill();

    /* edges between the facets */
    g.lineWidth = 1.2;
    disc(g, R_RIM);
    g.strokeStyle = "rgba(0,0,0,.8)";
    g.stroke();
    disc(g, R_LIP);
    g.strokeStyle = lin(g, 0, CY - R_LIP, 0, CY + R_LIP, [0, "rgba(255,255,255,.2)", 0.5, "rgba(255,255,255,.04)", 1, "rgba(0,0,0,.6)"]);
    g.stroke();

    /* the specular line along the top of the roll */
    g.save();
    g.lineCap = "round";
    g.lineWidth = 1.5;
    g.strokeStyle = "rgba(255,255,255,.5)";
    g.beginPath();
    g.arc(CX, CY, R_OUT - 2.2, ca((-58 * Math.PI) / 180), ca((-20 * Math.PI) / 180));
    g.stroke();
    g.lineWidth = 1;
    g.strokeStyle = "rgba(255,255,255,.16)";
    g.beginPath();
    g.arc(CX, CY, R_OUT - 2.2, ca((-105 * Math.PI) / 180), ca((45 * Math.PI) / 180));
    g.stroke();
    g.restore();

    /* the polished trim ring around the face: bright where it faces the light
       (upper left), a second softer catch opposite, dark between */
    disc(g, R_TRIM);
    g.fillStyle = lin(g, CX - R_TRIM, CY - R_TRIM, CX + R_TRIM, CY + R_TRIM, [
      0, "#d9dce1", 0.3, "#6d7076", 0.5, "#2a2c30", 0.75, "#55585e", 1, "#a9acb2",
    ]);
    g.fill();
    sheen(g, R_TRIM, [0.1, 0.35, 0.05, 0.0, 0.18, 0.0, 0.25, 0.1]);

    /* the gap between trim and face */
    disc(g, R_FACE + 1.2);
    g.fillStyle = "#000";
    g.fill();
  }

  /**
   * A soft anisotropic sheen round a disc, as brushed or turned metal shows
   * under one light: eight alpha stops spaced round from 12 o'clock. Skipped on
   * an engine with no conic gradients (older CEF), where the linear fill under
   * it already reads as metal.
   */
  function sheen(g, r, alphas) {
    if (typeof g.createConicGradient !== "function") return;
    var cg = g.createConicGradient(-Math.PI / 2, CX, CY);
    var at = [0, 0.13, 0.27, 0.5, 0.63, 0.77, 0.88, 1];
    for (var i = 0; i < at.length; i++) cg.addColorStop(at[i], "rgba(255,255,255," + alphas[i] + ")");
    disc(g, r);
    g.fillStyle = cg;
    g.fill();
  }

  function bakeFace(g) {
    /* matt black, a touch lighter where the light falls, darker at the rim */
    disc(g, R_FACE);
    var rg = g.createRadialGradient(CX, CY - 70, 10, CX, CY, R_FACE);
    rg.addColorStop(0, "#1d1e20");
    rg.addColorStop(0.55, "#141517");
    rg.addColorStop(0.86, "#0d0e0f");
    rg.addColorStop(1, "#060607");
    g.fillStyle = rg;
    g.fill();

    g.save();
    disc(g, R_FACE);
    g.clip();
    /* paint texture: a whisper of grain so it reads matt, not glossy */
    g.globalAlpha *= 0.06;
    g.globalCompositeOperation = "overlay";
    g.fillStyle = g.createPattern(noise(), "repeat");
    g.fillRect(CX - R_FACE, CY - R_FACE, R_FACE * 2, R_FACE * 2);
    g.restore();

    /* the bezel's shadow falling onto the face, deeper at the top */
    g.save();
    disc(g, R_FACE);
    g.clip();
    var sh = g.createRadialGradient(CX, CY + 16, R_FACE - 34, CX, CY + 16, R_FACE + 14);
    sh.addColorStop(0, "rgba(0,0,0,0)");
    sh.addColorStop(1, "rgba(0,0,0,.75)");
    g.fillStyle = sh;
    g.fillRect(CX - R_FACE, CY - R_FACE, R_FACE * 2, R_FACE * 2);
    g.restore();
  }

  /** The LCD's recess: a chamfer lit from above, then dark glass. */
  function bakeLcdWell(g) {
    var b = LCD;
    rr(g, b.x - 4, b.y - 4, b.w + 8, b.h + 8, 13);
    g.fillStyle = lin(g, 0, b.y - 4, 0, b.y + b.h + 4, [0, "#000", 0.55, "#121315", 1, "#3a3d42"]);
    g.fill();
    rr(g, b.x, b.y, b.w, b.h, 9);
    g.fillStyle = lin(g, 0, b.y, 0, b.y + b.h, [0, "#050607", 1, "#0d1012"]);
    g.fill();
    g.save();
    rr(g, b.x, b.y, b.w, b.h, 9);
    g.clip();
    g.fillStyle = lin(g, 0, b.y, 0, b.y + 16, [0, "rgba(0,0,0,.7)", 1, "rgba(0,0,0,0)"]);
    g.fillRect(b.x, b.y, b.w, 16);
    /* the faint diagonal sheen of a glass window */
    g.fillStyle = lin(g, b.x, b.y, b.x + b.w * 0.6, b.y + b.h, [0, "rgba(255,255,255,.045)", 0.5, "rgba(255,255,255,.012)", 1, "rgba(255,255,255,0)"]);
    g.fillRect(b.x, b.y, b.w, b.h);
    g.restore();
    /* the divider between gear and speed, printed on the glass */
    g.strokeStyle = "rgba(255,255,255,.09)";
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(b.x + 76, b.y + 12);
    g.lineTo(b.x + 76, b.y + b.h - 12);
    g.stroke();
  }

  /** The shift lamp's housing: a small polished ring set into the face. */
  function bakeLampHousing(g) {
    g.beginPath();
    g.arc(LAMP.x, LAMP.y, LAMP.r + 4.5, 0, Math.PI * 2);
    g.fillStyle = lin(g, 0, LAMP.y - LAMP.r - 5, 0, LAMP.y + LAMP.r + 5, [0, "#8d9198", 0.5, "#35373b", 1, "#0c0c0d"]);
    g.fill();
    g.beginPath();
    g.arc(LAMP.x, LAMP.y, LAMP.r + 1.2, 0, Math.PI * 2);
    g.fillStyle = "#020202";
    g.fill();
  }

  /** The plan of the car the tyre readouts hang off. */
  function bakeCarPlan(g) {
    g.save();
    g.strokeStyle = "rgba(235,232,225,.16)";
    g.lineWidth = 1.4;
    rr(g, CX - 11, 440, 22, 92, 9);
    g.stroke();
    g.beginPath();
    g.moveTo(CX - 22, 462);
    g.lineTo(CX - 11, 462);
    g.moveTo(CX + 11, 462);
    g.lineTo(CX + 22, 462);
    g.moveTo(CX - 22, 510);
    g.lineTo(CX - 11, 510);
    g.moveTo(CX + 11, 510);
    g.lineTo(CX + 22, 510);
    g.stroke();
    g.restore();
  }

  /** What sits above the hub: 'rpm' (the legend), 'delta' or 'off'. */
  function centreChoice() {
    var A = window.ApexAppearance;
    var c = A && typeof A.speedoClassic === "function" ? (A.speedoClassic() || {}).centre : null;
    return c === "delta" || c === "off" ? c : "rpm";
  }

  /** What the readouts show: 'laps' (laps left + temps) or 'pct' (% left + tyre life). */
  function infoChoice() {
    var A = window.ApexAppearance;
    var i = A && typeof A.speedoClassic === "function" ? (A.speedoClassic() || {}).info : null;
    return i === "pct" ? "pct" : "laps";
  }

  /** A 0..1 fraction as whole percent text, "—" when there is none. */
  function pctText(frac) {
    if (typeof frac !== "number" || !isFinite(frac)) return "—";
    return Math.round(Math.max(0, Math.min(1, frac)) * 100) + "%";
  }

  /**
   * Remaining tread (the frame's `wear`, 1 fresh .. 0 gone) as whole percent,
   * or null when the sim publishes none (absent, or the -1 "unknown").
   */
  function lifePct(wear) {
    if (typeof wear !== "number" || !isFinite(wear) || wear < 0) return null;
    return Math.round(Math.min(1, wear) * 100);
  }

  /** The Tyre temps widget's wear bucket for a life percent (its thresholds as a fallback). */
  function lifeBucket(pct) {
    if (typeof pct !== "number") return "unknown";
    var T = window.ApexTyres;
    if (T && typeof T.wearBucket === "function") return T.wearBucket(pct / 100);
    return pct > 40 ? "good" : pct > 15 ? "low" : "crit";
  }

  /** [pill fill or null, number colour] for a wear bucket — plain while good, as temps are. */
  function lifeColours(bucket) {
    var t = tok();
    switch (bucket) {
      case "good":
        return [t.gain, "#f3f0e8"];
      case "low":
        return [t.warn, t.warn];
      case "crit":
        return [t.loss, t.loss];
      default:
        return [null, "#f3f0e8"];
    }
  }

  /**
   * The centre delta as printed: a true minus or a plus, two decimals under
   * ten seconds and one above, capped at 99.9. Null when there is no delta.
   */
  function deltaText(d) {
    if (typeof d !== "number" || !isFinite(d)) return null;
    var a = Math.abs(d);
    var s = a >= 99.95 ? "99.9" : a >= 9.995 ? a.toFixed(1) : a.toFixed(2);
    if (Number(s) === 0) return "0.00";
    return (d < 0 ? "−" : "+") + s;
  }

  /** Green gaining, red losing, plain at zero — the Delta widget's colours. */
  function deltaColour(d) {
    var t = tok();
    if (typeof d !== "number" || !isFinite(d) || Math.abs(d) < 0.005) return "#f4efe4";
    return d < 0 ? t.gain : t.loss;
  }

  /** The printed scale: ticks, red band, numerals, legend. Full strength. */
  function bakeScale(g, sc, centre) {
    var step = sc.major / sc.sub;
    var n = Math.round(sc.top / step);
    var ink = "#f2efe8";

    /* red band, under the ticks, from the redline to the end of the scale */
    if (sc.redFrom !== null) {
      var a0 = needleAngle(sc.redFrom, sc.top);
      var a1 = START + SWEEP;
      g.beginPath();
      g.arc(CX, CY, R_TICK, ca(a0), ca(a1));
      g.arc(CX, CY, R_TICK - 9, ca(a1), ca(a0), true);
      g.closePath();
      g.fillStyle = "#d4201a";
      g.fill();
    }

    /* the hairline the ticks stand on */
    g.beginPath();
    g.arc(CX, CY, R_TICK + 0.5, ca(START), ca(START + SWEEP));
    g.strokeStyle = "rgba(242,239,232,.45)";
    g.lineWidth = 1;
    g.stroke();

    g.lineCap = "butt";
    for (var i = 0; i <= n; i++) {
      var rpm = i * step;
      var a = needleAngle(rpm, sc.top);
      var major = i % sc.sub === 0;
      var mid = !major && sc.sub % 2 === 0 && i % (sc.sub / 2) === 0;
      var len = major ? 25 : mid ? 15 : 9;
      g.lineWidth = major ? 5 : mid ? 3 : 1.6;
      g.strokeStyle = ink;
      g.beginPath();
      g.moveTo(px(R_TICK, a), py(R_TICK, a));
      g.lineTo(px(R_TICK - len, a), py(R_TICK - len, a));
      g.stroke();
    }

    /* numerals: upright, DIN-like, red once inside the band */
    var div = sc.major >= 1000 ? 1000 : 1;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = "600 50px " + FD;
    condensed(g, true);
    for (var m = 0; m <= sc.top + 1e-6; m += sc.major) {
      var am = needleAngle(m, sc.top);
      g.fillStyle = sc.redFrom !== null && m >= sc.redFrom ? "#ff3b2e" : ink;
      g.fillText(String(Math.round(m / div)), px(R_NUM, am), py(R_NUM, am) + 2);
    }

    condensed(g, false);

    /* legend — only when the centre is not given over to the delta (or off) */
    if (centre === "rpm") {
      g.fillStyle = "rgba(242,239,232,.62)";
      g.font = "500 17px " + FD;
      g.fillText("×1000", CX, 234);
      g.font = "500 14px " + FD;
      g.fillText("r/min", CX, 254);
    }
    g.textBaseline = "alphabetic";
  }

  /* ---------------------------------------------------------------------- */
  /*  The fuel and energy gauges                                             */
  /* ---------------------------------------------------------------------- */

  /** Dial angle of a gauge's level `f` (0 = E, 1 = F). */
  function subAngle(side, f) {
    var mid = (side * Math.PI) / 2;
    return mid + side * SUB_HALF * (1 - 2 * f);
  }

  /** An arc of a gauge between two levels, on radius r. */
  function subArc(g, side, f0, f1, r) {
    var a0 = subAngle(side, f0),
      a1 = subAngle(side, f1);
    g.beginPath();
    g.arc(CX, CY, r, ca(Math.min(a0, a1)), ca(Math.max(a0, a1)));
  }

  /** Where a gauge's symbol and figure are centred. */
  function subCentre(side) {
    return { x: CX + side * 98, y: CY };
  }

  /**
   * Which gauges this car has: fuel always (a "—" is still an answer), energy
   * only on a car that publishes an energy budget.
   */
  function gaugesFor(v) {
    var hasVe = !!v && typeof v.vePct === "number";
    return GAUGES.filter(function (gd) {
      return gd.k === "fuel" || hasVe;
    });
  }

  /** ISO fuel-pump symbol, about 22 × 24, centred on (x, y). */
  function pumpPath(g, x, y) {
    g.beginPath();
    rr(g, x - 10, y - 11, 13, 22, 2);
    g.rect(x - 7.2, y - 8, 7.4, 6);
  }
  function pumpHose(g, x, y) {
    g.beginPath();
    g.moveTo(x + 3, y - 5);
    g.lineTo(x + 6.5, y - 5);
    g.lineTo(x + 8.5, y - 2);
    g.lineTo(x + 8.5, y + 6);
    g.quadraticCurveTo(x + 8.5, y + 9, x + 6, y + 9);
    g.quadraticCurveTo(x + 4, y + 9, x + 4, y + 6);
    g.lineTo(x + 4, y + 2);
    g.moveTo(x + 6.5, y - 5);
    g.lineTo(x + 6.5, y - 9);
  }
  /** A lightning bolt, about 16 × 24, centred on (x, y). */
  function boltPath(g, x, y) {
    g.beginPath();
    g.moveTo(x + 3, y - 12);
    g.lineTo(x - 7, y + 2);
    g.lineTo(x - 1, y + 2);
    g.lineTo(x - 3, y + 12);
    g.lineTo(x + 7, y - 3);
    g.lineTo(x + 1, y - 3);
    g.closePath();
  }

  /** The gauge's groove: part of the plate, so the BG slider fades it. */
  function bakeSubWell(g, side) {
    g.save();
    g.lineCap = "round";
    subArc(g, side, 0, 1, R_SUB);
    g.lineWidth = 13;
    g.strokeStyle = "#3a3d42";
    g.stroke();
    subArc(g, side, 0, 1, R_SUB - 0.8);
    g.lineWidth = 11;
    g.strokeStyle = "#020203";
    g.stroke();
    g.restore();
  }

  /**
   * The gauge's printing — ticks, reserve band, symbol. Full strength. No E
   * and F letters: at the bottom end there is no room for one clear of the
   * gear window, and the red reserve band already says which end is empty.
   */
  function bakeSubScale(g, gd) {
    var side = gd.side;
    var ink = "#f2efe8";
    g.save();
    /* ticks, outboard of the bar: empty, half and full long, quarters short;
       the reserve band's ticks printed red */
    g.lineCap = "butt";
    for (var i = 0; i <= 4; i++) {
      var a = subAngle(side, i / 4);
      var major = i % 2 === 0;
      g.lineWidth = major ? 3 : 1.6;
      g.strokeStyle = i === 0 ? "#ff3b2e" : ink;
      g.beginPath();
      g.moveTo(px(R_SUB + 9, a), py(R_SUB + 9, a));
      g.lineTo(px(R_SUB + (major ? 20 : 15), a), py(R_SUB + (major ? 20 : 15), a));
      g.stroke();
    }
    /* the reserve band, along the ticks' foot, in the rev scale's red */
    subArc(g, side, 0, RESERVE, R_SUB + 10.5);
    g.lineWidth = 3;
    g.strokeStyle = "#d4201a";
    g.stroke();
    /* the symbol */
    var c = subCentre(side);
    g.fillStyle = "rgba(242,239,232,.62)";
    g.strokeStyle = "rgba(242,239,232,.62)";
    if (gd.k === "fuel") {
      pumpPath(g, c.x, c.y - 34);
      g.fill("evenodd");
      pumpHose(g, c.x, c.y - 34);
      g.lineWidth = 2;
      g.lineJoin = "round";
      g.stroke();
    } else {
      boltPath(g, c.x, c.y - 34);
      g.fill();
    }
    g.textBaseline = "alphabetic";
    g.restore();
  }

  /**
   * What a gauge shows: its level as 0..1 (null = unknown, no bar), the laps
   * it is good for as printed, and whether it is in the red.
   */
  function gaugeReading(k, v, info) {
    var frac = null,
      laps = null,
      text = "—";
    if (k === "fuel") {
      if (typeof v.fuelL === "number" && typeof v.fuelCap === "number" && v.fuelCap > 0) frac = v.fuelL / v.fuelCap;
      laps = v.fuelOff ? null : typeof v.fuelLaps === "number" && v.fuelLaps >= 0 ? v.fuelLaps : null;
      if (v.fuelOff) text = "OFF";
      else if (laps !== null) text = (v.fuelEst ? "~" : "") + laps.toFixed(1);
    } else {
      if (typeof v.vePct === "number") frac = v.vePct / 100;
      laps = typeof v.veLaps === "number" ? v.veLaps : null;
      if (laps !== null) text = laps.toFixed(1);
    }
    if (frac !== null) frac = Math.max(0, Math.min(1, frac));
    var caption = laps === null ? "" : "laps";
    // % · LIFE: the same tank as percent left. OFF stays OFF; no capacity = "—".
    if (info === "pct" && !(k === "fuel" && v.fuelOff)) {
      text = pctText(frac);
      caption = frac === null ? "" : "left";
    }
    return { frac: frac, laps: laps, text: text, caption: caption, low: laps !== null && laps < LOW_LAPS };
  }

  function bake(g, K, v) {
    var sc = dialScale(v ? v.maxRpm : null);
    var gs = gaugesFor(v);
    var s = devScale(g);
    var i;
    if (K.pa > 0.001) {
      g.save();
      g.globalAlpha = K.pa;
      bakeBezel(g, s);
      bakeFace(g);
      bakeLcdWell(g);
      bakeLampHousing(g);
      bakeCarPlan(g);
      for (i = 0; i < gs.length; i++) bakeSubWell(g, gs[i].side);
      g.restore();
    }
    bakeScale(g, sc, centreChoice());
    for (i = 0; i < gs.length; i++) bakeSubScale(g, gs[i]);
  }

  /* ---------------------------------------------------------------------- */
  /*  The moving parts                                                       */
  /* ---------------------------------------------------------------------- */

  function drawLamp(g, v) {
    var on = v.lamp || 0;
    var x = LAMP.x,
      y = LAMP.y,
      r = LAMP.r;
    /* the lens, dark */
    var lens = g.createRadialGradient(x - 3, y - 4, 1, x, y, r);
    lens.addColorStop(0, "#5a1a10");
    lens.addColorStop(1, "#1a0503");
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = lens;
    g.fill();
    if (on > 0) {
      g.save();
      g.globalAlpha = on;
      var lit = g.createRadialGradient(x - 2, y - 3, 1, x, y, r);
      lit.addColorStop(0, "#fff2c8");
      lit.addColorStop(0.35, "#ff7a2a");
      lit.addColorStop(1, "#d8260c");
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = lit;
      g.fill();
      g.globalCompositeOperation = "lighter";
      var bloom = g.createRadialGradient(x, y, r * 0.6, x, y, r * 3.6);
      bloom.addColorStop(0, "rgba(255,90,30,.55)");
      bloom.addColorStop(1, "rgba(255,90,30,0)");
      g.fillStyle = bloom;
      g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
      g.restore();
    }
    /* the lens' own glint */
    g.beginPath();
    if (typeof g.ellipse === "function") g.ellipse(x - 3.5, y - 4.5, 3.6, 2.2, -0.6, 0, Math.PI * 2);
    else g.arc(x - 3.5, y - 4.5, 2.6, 0, Math.PI * 2);
    g.fillStyle = "rgba(255,255,255,.35)";
    g.fill();
  }

  function speedUnit(u) {
    var s = String(u || "").toLowerCase();
    return s === "mph" ? "mph" : s === "kph" ? "km/h" : s;
  }

  function drawLcd(g, v, s) {
    var b = LCD;
    g.save();
    g.fillStyle = "#f4efe4";
    g.shadowColor = "rgba(255,236,205,.35)";
    g.shadowBlur = 7 * s;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    condensed(g, true);
    g.font = "700 66px " + FD;
    g.fillText(v.gear == null ? "—" : String(v.gear), b.x + 39, b.y + b.h - 13);
    g.textAlign = "right";
    g.font = "600 44px " + FD;
    g.fillText(v.speed == null ? "—" : String(v.speed), b.x + b.w - 12, b.y + 44);
    condensed(g, false);
    g.restore();
    g.textAlign = "right";
    g.fillStyle = "#9ea3a9";
    g.font = "600 17px " + FD;
    g.fillText(speedUnit(v.unit), b.x + b.w - 12, b.y + b.h - 11);
  }

  var CORNERS = [
    { k: "fl", x: CX - 34, y: 446, side: -1 },
    { k: "fr", x: CX + 22, y: 446, side: 1 },
    { k: "rl", x: CX - 34, y: 494, side: -1 },
    { k: "rr", x: CX + 22, y: 494, side: 1 },
  ];

  function drawTyres(g, v) {
    var lamps = v.tyreLamps || {};
    var life = v.info === "pct" ? v.life || {} : null;
    g.save();
    g.globalAlpha *= swapAlpha(v);
    for (var i = 0; i < CORNERS.length; i++) {
      var c = CORNERS[i];
      var t, col, text;
      if (life) {
        t = typeof life[c.k] === "number" ? life[c.k] : null;
        col = v.tyreStale ? [null, "#8b9096"] : lifeColours(lifeBucket(t));
        text = t === null ? "—" : t + "%";
      } else {
        t = v[c.k] ? v[c.k].t : null;
        col = v.tyreStale ? [null, "#8b9096"] : tyreColours(t === null ? "unknown" : lamps[c.k]);
        text = t === null ? "—" : t + "°";
      }
      /* the tyre, seen from above */
      rr(g, c.x, c.y, 12, 32, 4);
      if (col[0]) {
        g.fillStyle = col[0];
        g.fill();
      }
      g.strokeStyle = col[0] || "rgba(235,232,225,.38)";
      g.lineWidth = 1.4;
      g.stroke();
      /* its reading (temperature, or life in % · LIFE), outboard of it */
      g.textAlign = c.side < 0 ? "right" : "left";
      g.fillStyle = col[1];
      g.font = "600 30px " + FD;
      condensed(g, true);
      g.fillText(text, c.side < 0 ? c.x - 8 : c.x + 20, c.y + 27);
      condensed(g, false);
    }
    g.restore();
  }

  /** The readouts' opacity while a mode switch fades them in (1 at rest). */
  function swapAlpha(v) {
    return typeof v.infoSwap === "number" ? 0.15 + 0.85 * v.infoSwap : 1;
  }

  /**
   * The mode label under the car plan. At rest: dim while % · LIFE is up,
   * absent for the default LAPS · TEMP (today's look). On a switch it lights
   * in the accent and settles back over FLASH_FADE_MS.
   */
  function drawInfoLabel(g, v) {
    var rest = v.info === "pct" ? 0.5 : 0;
    var flash = typeof v.infoFlash === "number" ? v.infoFlash : 0;
    var a = Math.max(rest, flash);
    if (a <= 0.001) return;
    g.save();
    g.globalAlpha *= a;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillStyle = flash > rest ? tok().cyan : "#f2efe8";
    g.font = "600 14px " + FD;
    g.fillText(INFO_LABEL[v.info === "pct" ? "pct" : "laps"], CX, INFO_Y);
    g.restore();
  }

  function drawGauges(g, v, s) {
    var t = tok();
    var gs = gaugesFor(v);
    for (var i = 0; i < gs.length; i++) {
      var gd = gs[i];
      var r = gaugeReading(gd.k, v, v.info);
      var lit = r.low ? "#ff3b2e" : gd.k === "ve" ? t.cyan : "#f4e3bd";
      if (r.frac !== null && r.frac > 0.004) {
        g.save();
        g.lineCap = "round";
        g.shadowColor = lit;
        g.shadowBlur = 8 * s;
        subArc(g, gd.side, 0, r.frac, R_SUB);
        g.lineWidth = 6;
        g.strokeStyle = lit;
        g.stroke();
        g.restore();
        /* the level's edge: a bright bar across the groove */
        var a = subAngle(gd.side, r.frac);
        g.save();
        g.lineCap = "round";
        g.lineWidth = 3;
        g.strokeStyle = "#fffaf0";
        g.beginPath();
        g.moveTo(px(R_SUB - 7, a), py(R_SUB - 7, a));
        g.lineTo(px(R_SUB + 7, a), py(R_SUB + 7, a));
        g.stroke();
        g.restore();
      }
      var c = subCentre(gd.side);
      g.save();
      g.globalAlpha *= swapAlpha(v);
      g.textAlign = "center";
      g.textBaseline = "alphabetic";
      g.fillStyle = r.low ? "#ff3b2e" : "#f4efe4";
      g.font = "600 30px " + FD;
      condensed(g, true);
      g.fillText(r.text, c.x, c.y + 10);
      condensed(g, false);
      g.fillStyle = "rgba(242,239,232,.55)";
      g.font = "500 13px " + FD;
      g.fillText(r.caption, c.x, c.y + 28);
      g.restore();
    }
  }

  /** The centre delta, under the needle. */
  function drawDelta(g, v, s) {
    var text = deltaText(v.delta);
    g.save();
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    condensed(g, true);
    g.font = "600 48px " + FD;
    if (text === null) {
      g.fillStyle = "rgba(242,239,232,.3)";
      g.fillText("—", CX, DELTA_Y);
    } else {
      var col = deltaColour(v.delta);
      g.fillStyle = col;
      g.shadowColor = col;
      g.shadowBlur = 6 * s;
      g.fillText(text, CX, DELTA_Y);
    }
    condensed(g, false);
    g.restore();
  }

  /** The needle, pointing straight up in its own frame; tip at -R. */
  function pointerPath(g) {
    g.beginPath();
    g.moveTo(-6, 4);
    g.lineTo(-1.9, -232);
    g.quadraticCurveTo(0, -238, 1.9, -232);
    g.lineTo(6, 4);
    g.closePath();
  }
  /* The counterweight: a blade widening to a rounded paddle behind the hub. */
  function tailPath(g) {
    g.beginPath();
    g.moveTo(-5, 0);
    g.lineTo(-8.5, 40);
    g.arc(0, 40, 8.5, Math.PI, 0, true);
    g.lineTo(5, 0);
    g.closePath();
  }

  function drawNeedle(g, a, s) {
    g.save();
    g.translate(CX, CY);
    g.rotate(a);
    /* shadow cast on the face — offset in screen space, so it falls the same
       way at every angle, as it would under a fixed light */
    g.save();
    g.shadowColor = "rgba(0,0,0,.6)";
    g.shadowBlur = 5 * s;
    g.shadowOffsetX = 2 * s;
    g.shadowOffsetY = 6 * s;
    tailPath(g);
    g.fillStyle = "#101011";
    g.fill();
    pointerPath(g);
    g.fillStyle = "#ff5420";
    g.fill();
    g.restore();
    /* the tail's machined edge */
    tailPath(g);
    g.strokeStyle = "rgba(255,255,255,.14)";
    g.lineWidth = 1;
    g.stroke();
    /* the pointer's ridge: two faces catching the light differently */
    g.save();
    pointerPath(g);
    g.clip();
    g.fillStyle = "rgba(255,226,190,.28)";
    g.fillRect(-7, -240, 7, 246);
    g.fillStyle = "rgba(90,10,0,.28)";
    g.fillRect(0, -240, 7, 246);
    g.restore();
    /* a faint luminous edge, as a backlit pointer has */
    g.save();
    g.globalCompositeOperation = "lighter";
    pointerPath(g);
    g.strokeStyle = "rgba(255,120,60,.35)";
    g.lineWidth = 1;
    g.stroke();
    g.restore();
    g.restore();
  }

  function drawCap(g, s) {
    g.save();
    g.shadowColor = "rgba(0,0,0,.7)";
    g.shadowBlur = 6 * s;
    g.shadowOffsetY = 3 * s;
    disc(g, 23);
    g.fillStyle = "#0b0b0c";
    g.fill();
    g.restore();
    var dome = g.createRadialGradient(CX - 7, CY - 9, 1, CX, CY, 23);
    dome.addColorStop(0, "#6f737a");
    dome.addColorStop(0.4, "#34363a");
    dome.addColorStop(0.85, "#121315");
    dome.addColorStop(1, "#070708");
    disc(g, 22);
    g.fillStyle = dome;
    g.fill();
    disc(g, 22);
    g.strokeStyle = "rgba(0,0,0,.85)";
    g.lineWidth = 1.2;
    g.stroke();
    /* the glint */
    var hi = g.createRadialGradient(CX - 7, CY - 9, 0, CX - 7, CY - 9, 8);
    hi.addColorStop(0, "rgba(255,255,255,.45)");
    hi.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = hi;
    g.fillRect(CX - 18, CY - 20, 20, 20);
  }

  /** The cover glass, over everything: one broad sheen, one edge catch. */
  function drawGlass(g, pa) {
    if (pa <= 0.001) return;
    g.save();
    disc(g, R_FACE);
    g.clip();
    g.globalAlpha = pa;
    var sheen = g.createLinearGradient(CX - 160, CY - 250, CX + 20, CY - 20);
    sheen.addColorStop(0, "rgba(255,255,255,.10)");
    sheen.addColorStop(0.55, "rgba(255,255,255,.025)");
    sheen.addColorStop(1, "rgba(255,255,255,0)");
    g.beginPath();
    g.arc(CX, CY, R_FACE, ca((-150 * Math.PI) / 180), ca((40 * Math.PI) / 180));
    g.bezierCurveTo(CX + 90, CY - 120, CX - 60, CY - 40, px(R_FACE, (-150 * Math.PI) / 180), py(R_FACE, (-150 * Math.PI) / 180));
    g.closePath();
    g.fillStyle = sheen;
    g.fill();
    g.lineCap = "round";
    g.lineWidth = 2;
    g.strokeStyle = "rgba(255,255,255,.12)";
    g.beginPath();
    g.arc(CX, CY, R_FACE - 3, ca((-75 * Math.PI) / 180), ca((-20 * Math.PI) / 180));
    g.stroke();
    g.restore();
  }

  function live(g, v, K) {
    var s = devScale(g);
    var sc = dialScale(v.maxRpm);
    var a = typeof v.needle === "number" ? START + SWEEP * v.needle : needleAngle(v.rpm, sc.top);
    drawLamp(g, v);
    drawLcd(g, v, s);
    drawTyres(g, v);
    drawGauges(g, v, s);
    drawInfoLabel(g, v);
    if (v.centre === "delta") drawDelta(g, v, s);
    drawNeedle(g, a, s);
    drawCap(g, s);
    drawGlass(g, K.pa);
  }

  /* ---------------------------------------------------------------------- */
  /*  Per-frame state: the damped needle, the lamp, the tyre verdicts        */
  /* ---------------------------------------------------------------------- */

  /**
   * The shift lamp for a rev fraction: dark, then fading in over the last 4% of
   * the range before the red band, fully lit inside it, and flashing (on for
   * FLASH_MS, off for FLASH_MS) from the shift point. `t` null = no clock, so
   * no flash phase: it holds lit. revFrac is 0 when the car publishes no
   * maximum, which keeps the lamp dark rather than guessing.
   */
  function lampLevel(f, t) {
    var b = bands();
    var ramp = 0.04;
    var level = f >= b.red ? 1 : f > b.red - ramp ? (f - (b.red - ramp)) / ramp : 0;
    var flashing = f >= b.shift && t !== null;
    if (flashing && Math.floor(t / FLASH_MS) % 2 === 1) level = 0;
    return { level: Math.round(level * 20) / 20, flashing: flashing };
  }

  var shown = null; /* the rpm the needle is drawn at */
  var lastT = null;
  var lastInfo = null; /* the readout mode last drawn */
  var infoAt = null; /* clock of the last switch, null = none to animate */

  /**
   * The switch animation at clock t: `swap` 0..1 as the new readouts fade in,
   * `flash` 1..0 as the label settles. Both at rest (1, 0) with no clock or
   * no switch. Quantised to twentieths so a settled dash stops repainting.
   */
  function infoAnim(t) {
    if (t === null || infoAt === null || t < infoAt) return { swap: 1, flash: 0 };
    var dt = t - infoAt;
    var swap = Math.min(1, dt / SWAP_MS);
    var flash = dt <= FLASH_HOLD_MS ? 1 : Math.max(0, 1 - (dt - FLASH_HOLD_MS) / FLASH_FADE_MS);
    return { swap: Math.round(swap * 20) / 20, flash: Math.round(flash * 20) / 20 };
  }

  function prep(v, t, frame, ctx) {
    var sc = dialScale(v.maxRpm);
    var target = v.rpm === null ? 0 : Math.max(0, Math.min(v.rpm, sc.top));
    var settling = false;
    // Snap with no clock, on the first frame, and after a gap long enough that
    // easing across it would be a needle catching up on old news.
    if (t === null || shown === null || lastT === null || t < lastT || t - lastT > 250) {
      shown = target;
    } else {
      shown += (target - shown) * (1 - Math.exp(-(t - lastT) / TAU_MS));
      if (Math.abs(target - shown) < sc.top / 4000) shown = target;
      else settling = true;
    }
    lastT = t;
    v.needle = Math.round((shown / sc.top) * 4000) / 4000;

    /* read here so a change of the Centre setting repaints the live layer */
    v.centre = centreChoice();

    var lamp = lampLevel(v.revFrac || 0, t);
    v.lamp = lamp.level;

    /* the readout mode; a change (not the first frame) starts the switch animation */
    var info = infoChoice();
    if (lastInfo !== null && info !== lastInfo) infoAt = t;
    lastInfo = info;
    v.info = info;
    var anim = infoAnim(t);
    v.infoSwap = anim.swap;
    v.infoFlash = anim.flash;
    var switching = anim.swap < 1 || anim.flash > 0;
    if (!switching) infoAt = null;

    /* tyre verdicts, judged in Celsius by the tyres widget's own rule */
    var T = window.ApexTyres;
    var ty = frame && frame.player ? frame.player.tyres : null;
    var has = ctx && ctx.fmt ? ctx.fmt.has : null;
    v.tyreStale = !!(T && typeof T.tyresAge === "function" && ty && T.tyresAge(frame) !== null);
    var lamps = {};
    var keys = { fl: "frontLeft", fr: "frontRight", rl: "rearLeft", rr: "rearRight" };
    for (var k in keys) {
      var c = ty ? ty[keys[k]] : null;
      lamps[k] = T && has && c ? T.tempLamp(c.tempC, c.optimalTempC, has) : "unknown";
    }
    v.tyreLamps = lamps;

    /* tyre life (percent of tread left) for % · LIFE; null where none is published */
    var life = {};
    for (var w in keys) {
      var cw = ty ? ty[keys[w]] : null;
      life[w] = cw && (!has || has(cw.wear)) ? lifePct(cw.wear) : null;
    }
    v.life = life;

    return settling || lamp.flashing || switching;
  }

  function bakeKey(v) {
    var sc = dialScale(v.maxRpm);
    return sc.top + "|" + sc.major + "|" + sc.redFrom + "|" + gaugesFor(v).length + "|" + centreChoice();
  }

  /* Pure surface for the headless test. */
  window.ApexSpeedoClassic = {
    DESIGN: { w: DW, h: DH },
    START: START,
    SWEEP: SWEEP,
    dialScale: dialScale,
    needleAngle: needleAngle,
    lampLevel: lampLevel,
    TAU_MS: TAU_MS,
    tyreColours: tyreColours,
    gaugeReading: gaugeReading,
    gaugesFor: gaugesFor,
    subAngle: subAngle,
    LOW_LAPS: LOW_LAPS,
    bakeKey: bakeKey,
    deltaText: deltaText,
    deltaColour: deltaColour,
    centreChoice: centreChoice,
    infoChoice: infoChoice,
    pctText: pctText,
    lifePct: lifePct,
    lifeBucket: lifeBucket,
    lifeColours: lifeColours,
    infoAnim: infoAnim,
    INFO_LABEL: INFO_LABEL,
    /** Forget the needle's (and the mode switch's) state (the test drives several cars in a row). */
    reset: function () {
      shown = null;
      lastT = null;
      lastInfo = null;
      infoAt = null;
    },
  };

  window.ApexSpeedoDesigns = window.ApexSpeedoDesigns || {};
  window.ApexSpeedoDesigns.classic = window.ApexDashKit.canvasDesign({
    dw: DW,
    dh: DH,
    bake: bake,
    live: live,
    prep: prep,
    bakeKey: bakeKey,
  });
})();
