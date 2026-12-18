/* =========================================================================
 * single-fit.js — keep the standings tower inside its OBS Browser Source
 * -------------------------------------------------------------------------
 * Loaded only by widget.html. An OBS Browser Source has a fixed size the page
 * cannot change, and the standings tower would rather be cut off than squeeze
 * its driver names (fitNameColumn in widgets/standings.js sets a min-width
 * from the open columns at the current Text size). So turning Text size up on
 * a source that was sized for 100% cut the right-hand columns off the stream,
 * and a full field ran off the bottom mid-row (Carl, 2026-12-18).
 *
 * Here the source is the limit, on both axes:
 *
 *  - WIDTH: if the tower needs more width than the source has, the whole
 *    tower is drawn smaller (a transform on the mount, like the Text size
 *    zoom in single.css) until every column fits. The text is then as big as
 *    the source allows; a wider source gives the full Text size back.
 *
 *  - HEIGHT: the tower's body stops on a whole row at the bottom of the
 *    source (the same clip the 700px body cap already makes), so the panel
 *    keeps its bottom edge instead of being sliced through a row.
 *
 * Off inside an iframe: the Overlays page's live preview already grows its
 * frame to the width the tower reports, and must keep measuring the tower at
 * its real size (reportMinWidth in widgets/standings.js).
 * ========================================================================= */
(function () {
  "use strict";

  var mount = document.getElementById("single-page");
  if (!mount || mount.getAttribute("data-w") !== "standings") return;
  if (window.parent !== window) return;
  if (typeof window.ResizeObserver !== "function") return;

  /** `.single-page`'s 6px padding on each side. */
  var CHROME = 12;
  /** The tower's floor on a source (single.css), and its body cap (overlay.css). */
  var FLOOR_W = 474;
  var BODY_CAP = 700;

  var applied = 1; // the transform currently on the mount, zoom × fit
  var scheduled = false;

  function zoomNow() {
    var z = typeof window.ApexTextZoomFor === "function" ? window.ApexTextZoomFor("standings") : window.ApexTextZoom;
    return typeof z === "number" && z > 0 ? z : 1;
  }

  function fit() {
    scheduled = false;
    var panel = document.getElementById("widget-standings");
    if (!panel) return;
    var body = panel.querySelector(".standings");
    var W = window.innerWidth - CHROME;
    var H = window.innerHeight - CHROME;
    if (!(W > 0 && H > 0)) return;

    // ── Width: the scale every column fits at ──
    var z = zoomNow();
    var minW = Math.max(FLOOR_W, parseFloat(panel.getAttribute("data-min-w")) || 0);
    var s = Math.min(z, W / minW);
    s = Math.round(s * 1000) / 1000;
    // Written only when it changes: the observers below would otherwise wake
    // this up again on its own write.
    var want = s < z ? String(s) : "";
    if (mount.style.getPropertyValue("--fit-scale") !== want) {
      if (want) mount.style.setProperty("--fit-scale", want);
      else mount.style.removeProperty("--fit-scale");
    }
    if (want && !mount.hasAttribute("data-fit")) mount.setAttribute("data-fit", "");
    if (!want && mount.hasAttribute("data-fit")) mount.removeAttribute("data-fit");
    applied = s;

    // ── Height: end the body on a whole row inside the source ──
    if (!body) return;
    // Everything on the page but the body, at layout size (untransformed).
    var others = mount.offsetHeight - CHROME - body.offsetHeight;
    var room = Math.min(BODY_CAP, H / s - others);
    var natural = body.scrollHeight;
    var cap = "";
    if (natural > room) {
      var top = body.getBoundingClientRect().top;
      // Driver rows only, so the tower never ends on a class heading with
      // no cars under it.
      var rows = body.querySelectorAll("tr.standings__row");
      var best = 0;
      for (var i = 0; i < rows.length; i++) {
        if (rows[i].offsetParent === null) continue; // hidden
        var bottom = (rows[i].getBoundingClientRect().bottom - top) / s;
        if (bottom <= room + 0.5 && bottom > best) best = bottom;
      }
      cap = Math.max(0, Math.floor(best)) + "px";
    }
    if (body.style.maxHeight !== cap) body.style.maxHeight = cap;
  }

  function later() {
    if (scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || setTimeout)(fit);
  }

  function watch() {
    var panel = document.getElementById("widget-standings");
    if (!panel) return;
    var ro = new ResizeObserver(later);
    ro.observe(panel);
    var table = panel.querySelector("table");
    if (table) ro.observe(table);
    // The table is built on the first frame: watch it once it exists.
    if (!table && typeof MutationObserver === "function") {
      var mo = new MutationObserver(function () {
        var t = panel.querySelector("table");
        if (!t) return;
        ro.observe(t);
        mo.disconnect();
        later();
      });
      mo.observe(panel, { childList: true, subtree: true });
    }
    // fitNameColumn writes data-min-w when the open columns change.
    if (typeof MutationObserver === "function") {
      new MutationObserver(later).observe(panel, { attributes: true, attributeFilter: ["data-min-w"] });
      // A Text size change also fires apex:textzoom (appearance.js).
      new MutationObserver(later).observe(mount, { attributes: true, attributeFilter: ["data-text-zoom"] });
    }
    window.addEventListener("resize", later);
    window.addEventListener("apex:textzoom", later);
    later();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch);
  else watch();

  // For tests and the dev harness.
  window.ApexSingleFit = { fit: fit, scale: function () { return applied; } };
})();
