/**
 * widgets/delta.js — live predictive lap-delta bar ("delta pill").
 * -----------------------------------------------------------------------------
 * Shows how far up or down the focused car is on its own fastest lap, right now,
 * as it drives — the same read as a sim's on-screen delta bar. Driven by
 * `frame.player.lap.delta` (seconds; negative = ahead/faster, positive =
 * behind/slower), which the LMU provider computes predictively from the car's
 * distance→time trace against its reference lap.
 *
 * The bar is centre-anchored: a green fill grows LEFT when ahead, a red fill
 * grows RIGHT when behind, its length proportional to |delta| up to a cap. The
 * pill in the middle shows the signed value (−0.32 / +0.10). Until a reference
 * lap exists (opening lap, or a best set before the overlay was running) it
 * reads "—" in a neutral state.
 *
 * Two things ride along with the number:
 *
 *   • **Chevrons** inside the fill, marching the way the delta is going —
 *     rightward for a gain, leftward for a loss — and marching FASTER the
 *     bigger it is. Peripheral vision reads motion long before it reads digits,
 *     which is the whole point of a bar you glance at mid-corner.
 *   • **The projected lap time** (`sessionBest + delta`), the number LMU's own
 *     dashboards show. The delta says how you are doing; this says what it adds
 *     up to, which is the one a driver chasing a target actually wants.
 *
 * ## Reference lap (iRacing, 2026-12-07)
 *
 * iRacing publishes a live delta to five references (`frame.player.lap
 * .deltaRefs`, irDeltaRefs.ts), and the card's REFERENCE dropdown (main.js
 * WIDGET_MODES.delta, `?ref=` to pin one in an OBS URL) picks which the bar
 * shows: my best (default, what it always showed), the session best by anyone,
 * my optimal, the session optimal, my last lap. While the chosen one is
 * invalid (iRacing's `_OK` false — no such lap yet, an off, a reset) the bar
 * steps down to the next reference that is valid — see CHAINS — and a small tag
 * beside PROJ always names the lap it is measuring against, amber when that is
 * a stand-in for the one picked. LMU sends no `deltaRefs`, so there the bar,
 * and the absence of any tag, are exactly as before.
 */
(function () {
  "use strict";

  /** Delta (s) at which the bar reaches full deflection to one side. */
  var CAP_SEC = 1.5;
  /** Chevron march period (s) at a hair off zero, and at full deflection. */
  var CHEV_SLOW_S = 1.4;
  var CHEV_FAST_S = 0.28;

  var mount, fillEl, valueEl, predEl, refEl, root;
  var chevDur = "";

  /** Tag text per reference, in the overlay's micro-caps voice. */
  var REF_TAG = {
    best: "BEST",
    sessbest: "SESS BEST",
    optimal: "OPTIMAL",
    sessopt: "SESS OPT",
    last: "LAST",
  };
  /**
   * What each choice falls back through while its own channel is invalid, most
   * faithful first. "best" is `lap.delta`, which is iRacing's own best-lap delta
   * with the app's session-best delta behind it — so it is the floor of every
   * chain. "last" first tries the app's own delta to the last lap (Pace Delta's
   * LAST column) before giving up on the last lap altogether.
   */
  var CHAINS = {
    best: ["best"],
    sessbest: ["sessbest", "best"],
    optimal: ["optimal", "best"],
    sessopt: ["sessopt", "optimal", "best"],
    last: ["last", "lastApp", "best"],
  };
  /** The picked reference: the card's choice, or `?ref=` when the URL pins one. */
  var refMode = "best";
  var refPinned = false;

  function init(rootEl) {
    root = rootEl;
    mount = rootEl.querySelector('[data-role="mount"]');
    mount.innerHTML = "";

    var wrap = document.createElement("div");
    wrap.className = "delta";

    var track = document.createElement("div");
    track.className = "delta__track";
    var fill = document.createElement("div");
    fill.className = "delta__fill";
    // The chevrons take the whole half-track on the delta's side, above the
    // fill — NOT inside it. Inside, they spend most of their life behind the
    // value: the fill grows outward from the centre, and the centre is exactly
    // where the number sits. Taking the half means the march is visible at any
    // magnitude, and it is the CSS that fades them away from the number.
    var chev = document.createElement("div");
    chev.className = "delta__chev";
    var center = document.createElement("div");
    center.className = "delta__center";
    var value = document.createElement("div");
    value.className = "delta__value";
    value.textContent = "—";

    track.appendChild(fill);
    track.appendChild(chev);
    track.appendChild(center);
    track.appendChild(value);
    wrap.appendChild(track);

    var pred = document.createElement("div");
    pred.className = "delta__pred";
    var label = document.createElement("span");
    label.className = "delta__predlabel";
    label.textContent = "PROJ";
    var predVal = document.createElement("span");
    predVal.className = "delta__predval";
    predVal.textContent = "—";
    // Which lap the delta is against — iRacing only, empty (and so hidden by
    // :empty) wherever the frame carries no `deltaRefs`.
    var ref = document.createElement("span");
    ref.className = "delta__ref";
    pred.appendChild(label);
    pred.appendChild(predVal);
    pred.appendChild(ref);
    wrap.appendChild(pred);

    mount.appendChild(wrap);

    fillEl = fill;
    valueEl = value;
    predEl = predVal;
    refEl = ref;
    setState("none");

    var pin = (new URLSearchParams(window.location.search).get("ref") || "").toLowerCase();
    if (CHAINS[pin]) {
      refMode = pin;
      refPinned = true;
    }
    if (window.ApexAppearance && window.ApexAppearance.onModes) {
      window.ApexAppearance.onModes(function (modes) {
        // An absent or unknown mode is the default, my best lap.
        var m = modes && modes.delta;
        if (!refPinned) refMode = CHAINS[m] ? m : "best";
      });
    }
  }

  var UNK = -1; // fmt.UNKNOWN, the frame's "no value" sentinel

  /** One link of a chain: the delta it names, or UNK while it has none. */
  function refValue(key, lap, refs, pace) {
    var v;
    // iRacing's own best-lap delta, then lap.delta (the same channel, or the
    // app's session-best delta while iRacing's is invalid). refs.best first
    // because lap.delta cannot carry a real −1.000: that is the UNKNOWN value.
    if (key === "best") v = refs.best !== UNK && typeof refs.best === "number" ? refs.best : lap.delta;
    else if (key === "sessbest") v = refs.sessionBest;
    else if (key === "optimal") v = refs.optimal;
    else if (key === "sessopt") v = refs.sessionOptimal;
    else if (key === "last") v = refs.last;
    else if (key === "lastApp") v = pace ? pace.tLast : UNK;
    return typeof v === "number" && isFinite(v) && v !== UNK ? v : UNK;
  }

  /**
   * The delta to show and the reference it is against. Without `deltaRefs`
   * (LMU) it is `lap.delta` and no tag — the bar as it always was.
   */
  function pickDelta(frame) {
    var lap = frame.player && frame.player.lap;
    if (!lap) return { d: UNK, tag: "", fallback: false };
    var refs = lap.deltaRefs;
    if (!refs || typeof refs !== "object") return { d: lap.delta, tag: "", fallback: false };
    var chain = CHAINS[refMode] || CHAINS.best;
    var pace = frame.player.paceDeltas;
    for (var i = 0; i < chain.length; i++) {
      var v = refValue(chain[i], lap, refs, pace);
      if (v !== UNK) {
        var key = chain[i] === "lastApp" ? "last" : chain[i];
        return { d: v, tag: REF_TAG[key], fallback: key !== refMode };
      }
    }
    // Nothing valid at all: say what was asked for, over a blank bar.
    return { d: UNK, tag: REF_TAG[refMode] || "", fallback: false };
  }

  var refTag = "";
  var refFallback = null;
  function setRef(tag, fallback) {
    if (tag !== refTag) {
      refTag = tag;
      refEl.textContent = tag;
    }
    var fb = fallback ? "1" : "0";
    if (fb !== refFallback) {
      refFallback = fb;
      refEl.setAttribute("data-fallback", fb);
      refEl.title = fallback
        ? "The reference you picked has no valid lap yet — showing the nearest one that does"
        : "The lap this delta is measured against";
    }
  }

  /**
   * `M:SS.mmm` — three decimals, the same as the speedo's PROJECTED figure and
   * every other lap time on the overlay, so the two projections never disagree
   * in how they are written.
   */
  function projTime(sec) {
    if (typeof sec !== "number" || sec <= 0) return "—";
    var m = Math.floor(sec / 60);
    var s = sec - m * 60;
    // 59.9996 must carry into the minute, not print as "1:60.000".
    if (Number(s.toFixed(3)) >= 60) { m += 1; s = 0; }
    return m + ":" + s.toFixed(3).padStart(6, "0");
  }

  function setState(state) {
    if (root.getAttribute("data-delta") !== state) root.setAttribute("data-delta", state);
  }

  /** Write the fill's left/width only when they actually changed. */
  var fillLeft = null;
  var fillWidth = null;
  function setFill(left, width) {
    if (left !== fillLeft) {
      fillLeft = left;
      fillEl.style.left = left;
    }
    if (width !== fillWidth) {
      fillWidth = width;
      fillEl.style.width = width;
    }
  }

  function update(frame, ctx) {
    var fmt = ctx.fmt;
    var pick = pickDelta(frame);
    var d = pick.d;
    setRef(pick.tag, pick.fallback);
    var pace = frame.player ? frame.player.paceDeltas : null;
    var proj = projTime(pace ? pace.predictedLapSec : -1);
    if (predEl.textContent !== proj) predEl.textContent = proj;

    // Unknown sentinel is exactly -1; guard on that (a real delta of -1.000s is
    // implausible for a lap delta, and the provider rounds, so this is safe).
    if (typeof d !== "number" || d === fmt.UNKNOWN) {
      if (valueEl.textContent !== "—") valueEl.textContent = "—";
      setFill("50%", "0%");
      setState("none");
      return;
    }

    var ahead = d < -0.005;
    var behind = d > 0.005;
    var mag = Math.min(1, Math.abs(d) / CAP_SEC);
    var half = mag * 50; // % of the half-track

    // Chevron speed tracks |delta|. Quantised to 0.1 s and written only on a
    // change: re-declaring animation-duration every frame re-bases the running
    // iteration, which shows up as the march stuttering rather than flowing.
    var dur = (CHEV_SLOW_S - (CHEV_SLOW_S - CHEV_FAST_S) * mag).toFixed(1) + "s";
    if (dur !== chevDur) {
      chevDur = dur;
      root.style.setProperty("--delta-chev-dur", dur);
    }

    // Centre-anchored fill, matching LMU's on-screen delta: when AHEAD (faster,
    // negative) the green fill grows RIGHT; when BEHIND (slower) the red fill
    // grows LEFT. Quantised to a tenth of a percent — sub-pixel at any panel
    // width — and written only on change, same argument as the chevron above:
    // an unquantised float is a fresh 17-digit string and a forced layout on
    // every update even when the bar has not visibly moved.
    var w = half.toFixed(1) + "%";
    if (ahead) setFill("50%", w);
    else if (behind) setFill((50 - half).toFixed(1) + "%", w);
    else setFill("50%", "0%");

    setState(ahead ? "ahead" : behind ? "behind" : "flat");

    // Two decimals, as every sim's delta reads: the finer digits churn even on a
    // perfectly stable delta and read as flicker rather than detail.
    var sign = d > 0 ? "+" : d < 0 ? "−" : "";
    var txt = sign + Math.abs(d).toFixed(2);
    if (valueEl.textContent !== txt) valueEl.textContent = txt;
  }

  window.ApexOverlay.registerWidget("delta", {
    throttleMs: 60, // snappy — this is a live-driving readout
    init: init,
    update: update,
  });
})();
