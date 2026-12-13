/**
 * skin.js — partner skins: the model, the validator and the CSS they become.
 * -----------------------------------------------------------------------------
 * "One overlay, a skin per streamer. A skin is a small file of colours, font,
 * corners and a logo." This file is that sentence. It is loaded by every
 * overlay page (before appearance.js, which applies the skin), by the control
 * panel (the Look picker and the admin skin editor) and by the main process
 * (which validates what the cloud sends before it is cached or served) — one
 * validator, so the three can never disagree about what a skin may say.
 *
 * THE FORMAT (version 1), as stored in the cloud and cached on disk:
 *
 *   {
 *     v: 1,
 *     name: "Yellow Crew",                    // shown in the Look picker
 *     colors: {
 *       accent, accentText,                   // brand colour + text drawn on it
 *       panelBg, rowBg, rowAltBg,             // card, wells/cells, zebra stripe
 *       text, textDim,                        // primary and secondary text
 *       playerRowBg, playerRowText,           // "where am I" row
 *       headerBg, headerText                  // header bar (style "bar") / title
 *     },
 *     font: "bahnschrift",                    // a key of FONTS (Windows-bundled)
 *     names:   { italic: false, upper: false },   // driver names in the tables
 *     headers: { italic: false, upper: true, style: "label" | "bar" },
 *     radius: 16,                             // card corner radius, px, 0..24
 *     playerRow: "bar" | "pill",
 *     logo: { placement: "header-right" | "tables" | "none",
 *             data: "data:image/png;base64,…" }   // ≤ MAX_LOGO_CHARS
 *   }
 *
 * EVERYTHING IS CLAMPED, NOTHING THROWS. A colour that is not a hex colour is
 * replaced by the Apex value for that slot; a font that is not on the list is
 * the Apex font; a radius out of range is clamped; an unknown enum is the
 * default. A skin that is not an object at all, or claims a version this build
 * does not know, normalises to null — and null is the Apex look. So the worst a
 * broken skin can do is look like Apex; it can never break an overlay.
 *
 * WHY HEX ONLY: every value here ends up inside a stylesheet. Hex colours, a
 * whitelisted font key, a clamped integer and a base64 data URL (or our own
 * logo route) are the only things that reach the CSS, so a skin cannot inject
 * a rule, an @import or a remote URL. The name never reaches CSS at all.
 *
 * Fonts are picked from what Windows ships, not downloaded: the overlays run in
 * OBS and in the in-game layer, often offline, and a web font that arrives late
 * is a flash of the wrong face on somebody's live stream.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.ApexSkin = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  /** The one version this build understands. */
  var VERSION = 1;

  /**
   * Biggest logo accepted, as a data-URL string. 200 000 characters is ~146 KB
   * of image; the admin editor downsizes every upload to 320×160 first, which
   * lands a typical logo at 5–40 KB, so this is a ceiling, not a target. The
   * cloud column carries the same cap (migration 0052).
   */
  var MAX_LOGO_CHARS = 200000;

  /** Longest skin name shown in the picker. */
  var MAX_NAME = 40;

  /** Card corner radius bounds (px). */
  var RADIUS_MIN = 0;
  var RADIUS_MAX = 24;

  /**
   * The Apex look, slot by slot. Used to fill any slot a skin leaves out or
   * gets wrong, and as the starting point in the admin editor. These mirror the
   * tokens in css/theme.css; Apex itself is never applied through a skin (null
   * means "leave theme.css alone"), so a drift here can only affect partner
   * skins that omitted a slot.
   */
  var APEX = {
    accent: "#22d3ee",
    accentText: "#0a0b12",
    panelBg: "#0c0e18",
    rowBg: "#151824",
    rowAltBg: "#191c28",
    text: "#f4f6fb",
    textDim: "#aeb6c8",
    playerRowBg: "#1d2a3a",
    playerRowText: "#f4f6fb",
    headerBg: "#0c0e18",
    headerText: "#8b94a9",
  };
  var COLOR_KEYS = Object.keys(APEX);

  /**
   * Fonts a skin may use: all ship with Windows 10 and 11, so OBS, the in-game
   * layer and the VR page have them with no download. Each stack ends in
   * generic fallbacks for the odd non-Windows browser source.
   */
  var FONTS = {
    bahnschrift: { label: "Bahnschrift (Apex)", stack: '"Bahnschrift", "Arial Narrow", "Segoe UI Semibold", system-ui, sans-serif' },
    segoe: { label: "Segoe UI", stack: '"Segoe UI", system-ui, sans-serif' },
    "segoe-black": { label: "Segoe UI Black", stack: '"Segoe UI Black", "Segoe UI", system-ui, sans-serif' },
    "arial-black": { label: "Arial Black", stack: '"Arial Black", "Arial", sans-serif' },
    impact: { label: "Impact", stack: '"Impact", "Arial Black", sans-serif' },
    franklin: { label: "Franklin Gothic", stack: '"Franklin Gothic Medium", "Arial Narrow", sans-serif' },
    trebuchet: { label: "Trebuchet MS", stack: '"Trebuchet MS", "Segoe UI", sans-serif' },
    verdana: { label: "Verdana", stack: '"Verdana", "Segoe UI", sans-serif' },
    corbel: { label: "Corbel", stack: '"Corbel", "Segoe UI", sans-serif' },
    georgia: { label: "Georgia", stack: '"Georgia", "Times New Roman", serif' },
    consolas: { label: "Consolas", stack: '"Consolas", ui-monospace, monospace' },
  };
  var DEFAULT_FONT = "bahnschrift";

  var HEADER_STYLES = ["label", "bar"];
  var PLAYER_ROWS = ["bar", "pill"];
  var PLACEMENTS = ["header-right", "tables", "none"];

  /** Logo data URLs we accept: raster images only, base64, nothing else. */
  var LOGO_DATA_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
  /** The app's own logo route (src/server/index.ts) — the only URL form. */
  var LOGO_URL_RE = /^\/skin\/logo(\?v=[A-Za-z0-9_-]{1,64})?$/;

  /* ------------------------------------------------------------------ */
  /*  Colour helpers                                                    */
  /* ------------------------------------------------------------------ */

  /** `#abc` / `#aabbcc` (any case, optional spaces) → `#aabbcc`, else null. */
  function hex(v) {
    if (typeof v !== "string") return null;
    var s = v.trim().toLowerCase();
    var m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
    if (!m) return null;
    var h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    return "#" + h;
  }

  /** `#aabbcc` → [r, g, b]. Input must already be normalised. */
  function rgb(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }

  /** `#aabbcc` → "r, g, b" for rgba(var) use in CSS. */
  function triplet(h) {
    return rgb(h).join(", ");
  }

  /** Mix two colours, t = 0 → a, 1 → b. Returns "r, g, b". */
  function mixTriplet(a, b, t) {
    var x = rgb(a);
    var y = rgb(b);
    var out = [];
    for (var i = 0; i < 3; i++) out.push(Math.round(x[i] + (y[i] - x[i]) * t));
    return out.join(", ");
  }

  /** Relative luminance (WCAG), 0..1. */
  function luminance(h) {
    var c = rgb(h).map(function (v) {
      var s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }

  /** WCAG contrast ratio between two hex colours, 1..21. */
  function contrast(a, b) {
    var la = luminance(a);
    var lb = luminance(b);
    var hi = Math.max(la, lb);
    var lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  /** A light card (the "clean" kind of skin) rather than a dark one. */
  function isLight(skin) {
    return !!skin && luminance(skin.colors.panelBg) > 0.4;
  }

  /* ------------------------------------------------------------------ */
  /*  Validation                                                        */
  /* ------------------------------------------------------------------ */

  function bool(v, dflt) {
    return typeof v === "boolean" ? v : dflt;
  }

  function pick(v, list, dflt) {
    return list.indexOf(v) >= 0 ? v : dflt;
  }

  function cleanName(v) {
    if (typeof v !== "string") return "";
    // Control characters out, whitespace collapsed; text only ever reaches the
    // DOM through textContent, but a name with a newline in it is still wrong.
    return v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  }

  /** A logo object, or null when there is no usable image. */
  function cleanLogo(v, opts) {
    if (!v || typeof v !== "object") return null;
    var placement = pick(v.placement, PLACEMENTS, "header-right");
    if (placement === "none") return null;
    if (typeof v.data === "string") {
      if (v.data.length > MAX_LOGO_CHARS || !LOGO_DATA_RE.test(v.data)) return null;
      return { placement: placement, data: v.data };
    }
    if (typeof v.url === "string" && LOGO_URL_RE.test(v.url)) {
      return { placement: placement, url: v.url };
    }
    return null;
  }

  /**
   * Validate and clamp a skin. Returns a fresh, fully-populated skin object or
   * null (= the Apex look). Never throws, whatever it is handed.
   *
   * `opts.id` — a stable id to stamp on it (the partner code), otherwise the
   * skin's own `id` if it is a code-shaped string.
   */
  function normalizeSkin(raw, opts) {
    try {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      // A skin from a NEWER format is not guessed at: Apex until this build
      // learns it. Missing version = the first one (hand-written skins).
      var v = raw.v === undefined ? VERSION : raw.v;
      if (v !== VERSION) return null;

      var o = opts || {};
      var idSrc = typeof o.id === "string" ? o.id : raw.id;
      var id = typeof idSrc === "string" && /^[A-Z0-9]{3,24}$/.test(idSrc) ? idSrc : "";

      var src = raw.colors && typeof raw.colors === "object" ? raw.colors : {};
      var colors = {};
      for (var i = 0; i < COLOR_KEYS.length; i++) {
        var k = COLOR_KEYS[i];
        colors[k] = hex(src[k]) || APEX[k];
      }

      var radius = typeof raw.radius === "number" ? raw.radius : parseFloat(raw.radius);
      if (!isFinite(radius)) radius = 16;
      radius = Math.round(Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, radius)));

      var names = raw.names && typeof raw.names === "object" ? raw.names : {};
      var headers = raw.headers && typeof raw.headers === "object" ? raw.headers : {};

      return {
        v: VERSION,
        id: id,
        name: cleanName(raw.name) || (id ? id : "Partner skin"),
        colors: colors,
        font: Object.prototype.hasOwnProperty.call(FONTS, raw.font) ? raw.font : DEFAULT_FONT,
        names: { italic: bool(names.italic, false), upper: bool(names.upper, false) },
        headers: {
          italic: bool(headers.italic, false),
          upper: bool(headers.upper, true),
          style: pick(headers.style, HEADER_STYLES, "label"),
        },
        radius: radius,
        playerRow: pick(raw.playerRow, PLAYER_ROWS, "bar"),
        logo: cleanLogo(raw.logo, o),
      };
    } catch (e) {
      return null;
    }
  }

  /**
   * Things worth telling the admin about a skin that is VALID but will read
   * badly — low-contrast text, mostly. Advisory only: never blocks a save.
   */
  function warnings(skin) {
    var s = normalizeSkin(skin);
    if (!s) return ["This skin cannot be read; overlays will use the Apex look."];
    var c = s.colors;
    var out = [];
    // Plain words: the partner designer shows these to streamers, not designers.
    if (contrast(c.text, c.panelBg) < 4.5) out.push("Names and times will be hard to read on this background. Try a lighter text or a darker background (or the other way round).");
    if (contrast(c.text, c.rowBg) < 4.5 && c.rowBg !== c.panelBg) out.push("Text is hard to read on the row colour.");
    if (contrast(c.playerRowText, c.playerRowBg) < 4.5) out.push("Your own row will be hard to read: its text and its colour are too alike.");
    if (s.headers.style === "bar" && contrast(c.headerText, c.headerBg) < 4.5) {
      out.push("The widget titles will be hard to read on the header bar.");
    }
    if (contrast(c.accentText, c.accent) < 3) out.push("Text drawn on your accent colour will be hard to read.");
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  The partner designer: five friendly colours, the rest derived     */
  /* ------------------------------------------------------------------ */

  /**
   * The colours a streamer is asked for. Everything else in `colors` follows
   * from these (deriveColors) unless they open Advanced and set it by hand.
   */
  var FRIENDLY_COLORS = [
    { key: "accent", label: "Accent", hint: "Your brand colour: header bar, highlights" },
    { key: "panelBg", label: "Background", hint: "The card behind every widget" },
    { key: "rowBg", label: "Rows", hint: "Table rows and tiles" },
    { key: "text", label: "Text", hint: "Names, times, numbers" },
    { key: "playerRowBg", label: "Your row", hint: "Where you are in Relative and Standings" },
  ];

  /** Mix two hex colours, t = 0 → a, 1 → b. Returns hex. */
  function mixHex(a, b, t) {
    var m = mixTriplet(a, b, t).split(", ");
    var h = "#";
    for (var i = 0; i < 3; i++) h += ("0" + parseInt(m[i], 10).toString(16)).slice(-2);
    return h;
  }

  /**
   * The text colour that reads best on `bg`: `prefer` when it is readable
   * (contrast ≥ 4.5), else near-black or white, whichever is stronger.
   */
  function bestTextOn(bg, prefer) {
    var b = hex(bg) || APEX.panelBg;
    var p = hex(prefer);
    if (p && contrast(p, b) >= 4.5) return p;
    return contrast("#0a0a0a", b) >= contrast("#ffffff", b) ? "#0a0a0a" : "#ffffff";
  }

  /**
   * Every colour of a skin from the five friendly ones (FRIENDLY_COLORS).
   * `headerStyle` decides the header: a "bar" is the accent with readable text
   * on it; a "label" sits on the background in the dim text colour. Tuned so
   * the Bold and Clean samples come back as themselves.
   */
  function deriveColors(friendly, headerStyle) {
    var f = friendly || {};
    var accent = hex(f.accent) || APEX.accent;
    var panelBg = hex(f.panelBg) || APEX.panelBg;
    var rowBg = hex(f.rowBg) || APEX.rowBg;
    var text = hex(f.text) || APEX.text;
    var playerRowBg = hex(f.playerRowBg) || APEX.playerRowBg;
    var accentText = bestTextOn(accent);
    var textDim = mixHex(text, panelBg, 0.25);
    var bar = headerStyle === "bar";
    return {
      accent: accent,
      accentText: accentText,
      panelBg: panelBg,
      rowBg: rowBg,
      rowAltBg: mixHex(rowBg, panelBg, 0.5),
      text: text,
      textDim: textDim,
      playerRowBg: playerRowBg,
      playerRowText: bestTextOn(playerRowBg, text),
      headerBg: bar ? accent : panelBg,
      headerText: bar ? accentText : textDim,
    };
  }

  /** Largest per-channel gap (0..255) between two hex colours. */
  function colorGap(a, b) {
    var x = rgb(a);
    var y = rgb(b);
    return Math.max(Math.abs(x[0] - y[0]), Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2]));
  }

  /**
   * Which colours of a SAVED skin look set by hand — clearly differ (more than
   * 24 of 255 on a channel) from what its five friendly colours would derive.
   * The designer keeps these when a friendly colour changes and re-derives the
   * rest; a near-miss (a preset's hand-tuned dim text) counts as automatic.
   */
  function manualColors(colors, headerStyle) {
    var c = colors || {};
    var d = deriveColors(c, headerStyle);
    var out = [];
    for (var i = 0; i < COLOR_KEYS.length; i++) {
      var k = COLOR_KEYS[i];
      if (colorGap(hex(c[k]) || APEX[k], d[k]) > 24) out.push(k);
    }
    return out;
  }

  /**
   * A friendly colour (or the header style) changed: re-derive every colour
   * that is not in `manual`, keep the ones that are.
   */
  function rederive(colors, headerStyle, manual) {
    var d = deriveColors(colors, headerStyle);
    var keep = manual || [];
    var out = {};
    for (var i = 0; i < COLOR_KEYS.length; i++) {
      var k = COLOR_KEYS[i];
      out[k] = keep.indexOf(k) >= 0 ? hex(colors[k]) || d[k] : d[k];
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /*  CSS                                                               */
  /* ------------------------------------------------------------------ */

  /**
   * The surface/text tokens of css/theme.css re-declared for a skin. Kept as one
   * list because it is written twice: once on <html>, and once on a widget with
   * its own background alpha (the [data-alpha="own"] mirror in theme.css — a
   * token resolves where it is DECLARED, so a widget that re-declares
   * --panel-alpha has to re-declare everything that reads it).
   */
  function surfaceTokens(s) {
    var c = s.colors;
    var light = isLight(s);
    var P = c.panelBg;
    var top = mixTriplet(P, "#ffffff", light ? 0.35 : 0.03);
    var bot = mixTriplet(P, "#000000", light ? 0.03 : 0.25);
    var T = triplet(c.text);
    return [
      "--card-top: rgba(" + top + ", calc(0.97 * var(--panel-alpha)))",
      "--card-bot: rgba(" + bot + ", calc(0.96 * var(--panel-alpha)))",
      "--card-hair: rgba(" + T + ", calc(" + (light ? 0.12 : 0.08) + " * var(--panel-alpha)))",
      "--bg-panel: rgba(" + triplet(P) + ", var(--panel-alpha))",
      "--bg-panel-2: rgba(" + triplet(c.rowBg) + ", var(--panel-alpha))",
      "--bg-panel-3: rgba(" + triplet(c.rowAltBg) + ", var(--panel-alpha))",
      "--bg-header: rgba(" + triplet(c.rowAltBg) + ", var(--panel-alpha))",
      "--control-alpha: max(var(--panel-alpha), 0.85)",
      "--bg-control: rgba(" + triplet(c.rowBg) + ", var(--control-alpha))",
      "--border-control: rgba(" + T + ", calc(0.22 * var(--control-alpha)))",
      "--border-soft: rgba(" + T + ", calc(" + (light ? 0.1 : 0.07) + " * var(--panel-alpha)))",
      "--border-strong: rgba(" + T + ", calc(" + (light ? 0.18 : 0.12) + " * var(--panel-alpha)))",
    ];
  }

  /** `--text-muted`: the dim colour pulled a fifth of the way to the panel. */
  function mutedHex(s) {
    var m = mixTriplet(s.colors.textDim, s.colors.panelBg, 0.2).split(", ");
    var h = "#";
    for (var i = 0; i < 3; i++) h += ("0" + parseInt(m[i], 10).toString(16)).slice(-2);
    return h;
  }

  /** The CSS variable names a skin sets on <html>, for the mapping test. */
  function tokenMap(skin) {
    var s = normalizeSkin(skin);
    if (!s) return null;
    var c = s.colors;
    var f = FONTS[s.font].stack;
    var r = s.radius;
    // NOT --ac-cyan / --ac-blue / --ac-purple / --ac-magenta: those carry
    // MEANING in the widgets as well as brand (cyan is a cold tyre and virtual
    // energy, blue is the blue flag, the four are the MFD's categories), and a
    // yellow skin must not turn a cold tyre yellow. The decorative uses of the
    // brand — the card's top hairline, the gradient, chips, the player rows —
    // are re-pointed one by one in skinCss instead.
    var map = {
      "--ac-gradient": "linear-gradient(90deg, " + c.accent + " 0%, " + c.accent + " 100%)",
      "--ac-gradient-vertical": "linear-gradient(180deg, " + c.accent + " 0%, " + c.accent + " 100%)",
      "--text-primary": c.text,
      "--text-secondary": c.textDim,
      "--text-muted": mutedHex(s),
      "--text-invert": c.accentText,
      "--font-display": f,
      "--font-ui": f,
      "--card-radius": r + "px",
      "--radius": Math.min(r, 10) + "px",
      "--radius-sm": Math.min(r, 6) + "px",
      "--skin-accent": c.accent,
      "--skin-accent-text": c.accentText,
      "--skin-player-bg": c.playerRowBg,
      "--skin-player-text": c.playerRowText,
      "--skin-header-bg": c.headerBg,
      "--skin-header-text": c.headerText,
    };
    var surf = surfaceTokens(s);
    for (var i = 0; i < surf.length; i++) {
      var at = surf[i].indexOf(":");
      map[surf[i].slice(0, at)] = surf[i].slice(at + 1).trim();
    }
    return map;
  }

  /**
   * Attributes appearance.js puts on <html> for a skin — the switches the rules
   * below key on. Null skin → no attributes (and no stylesheet): the Apex look
   * is theme.css untouched.
   */
  function rootAttrs(skin) {
    var s = normalizeSkin(skin);
    if (!s) return {};
    var a = {
      "data-skin": s.id || "partner",
      "data-skin-header": s.headers.style,
      "data-skin-player": s.playerRow,
      "data-skin-tone": isLight(s) ? "light" : "dark",
    };
    if (s.logo) a["data-skin-logo"] = s.logo.placement;
    return a;
  }

  /** The logo as a CSS url() value, or "" when there is none to draw. */
  function logoCss(s, opts) {
    if (!s.logo) return "";
    var o = opts || {};
    // The overlay pages get the logo from the app's own route; the preview in
    // the admin editor (and a page that was handed one) uses the data URL.
    var u = s.logo.url || (o.allowData !== false ? s.logo.data : "");
    if (!u) return "";
    if (!(LOGO_URL_RE.test(u) || LOGO_DATA_RE.test(u))) return "";
    return 'url("' + u + '")';
  }

  /**
   * The whole stylesheet for a skin, or "" for the Apex look.
   *
   * Specificity, not source order, is what makes it win: appearance.js runs in
   * <head> and the widget stylesheets may be linked before or after the
   * <style> it writes. Every selector starts html[data-skin…], one element and
   * one attribute more than the theme.css / overlay.css rule it overrides.
   */
  function skinCss(skin, opts) {
    var s = normalizeSkin(skin, opts);
    if (!s) return "";
    var c = s.colors;
    var map = tokenMap(s);
    var light = isLight(s);
    var out = [];
    var decl = [];
    for (var k in map) decl.push(k + ": " + map[k] + ";");
    out.push("html[data-skin] {" + decl.join(" ") + "}");
    // The per-widget background mirror (theme.css [data-alpha="own"]).
    out.push(
      'html[data-skin] [data-widget][data-alpha="own"] {' +
        surfaceTokens(s)
          .map(function (d) {
            return d + ";";
          })
          .join(" ") +
        "}"
    );

    // Translucent background. theme.css lifts the dim text tokens to near-white
    // because the dark panel behind them has gone — right for a dark skin. A
    // light skin's panel fades to WHITE-ish, where lifted text vanishes, so it
    // keeps its own colours and its text loses the dark halo.
    var dim = c.textDim;
    var muted = map["--text-muted"];
    if (light) {
      out.push(
        'html[data-skin][data-panel-bg="translucent"] .panel, html[data-skin] .panel[data-panel-bg="translucent"] {' +
          "--text-secondary: " + dim + "; --text-muted: " + muted + "; text-shadow: 0 0 3px rgba(255, 255, 255, 0.8);}"
      );
    }
    out.push(
      'html[data-skin][data-panel-bg="translucent"] .panel[data-panel-bg="solid"] {' +
        "--text-secondary: " + dim + "; --text-muted: " + muted + ";}"
    );

    // Headers. "label" keeps the Apex label row, in the skin's header colour;
    // "bar" fills the header strip — the bold partner look.
    var titleFx =
      "font-style: " + (s.headers.italic ? "italic" : "normal") + "; " +
      "text-transform: " + (s.headers.upper ? "uppercase" : "none") + ";";
    out.push("html[data-skin] .panel__title {color: " + c.headerText + "; " + titleFx + "}");
    if (s.headers.style === "bar") {
      var H = triplet(c.headerBg);
      out.push(
        'html[data-skin-header="bar"] .panel__header {' +
          "background: rgba(" + H + ", max(var(--panel-alpha), 0.85)); padding-top: 6px; padding-bottom: 6px; margin-bottom: 2px;}"
      );
      out.push('html[data-skin-header="bar"] .panel::before {display: none;}');
      out.push(
        'html[data-skin-header="bar"] .panel__title {' +
          "font-family: var(--font-display); font-weight: 800; font-size: calc(var(--fs-label) * 1.3); " +
          "letter-spacing: 0.05em; text-shadow: none;}"
      );
      // !important: the relative and standings metas are coloured by an #id
      // rule, and a header bar's text has to be its own colour throughout.
      out.push(
        'html[data-skin-header="bar"] .panel__header .panel__meta {color: ' + c.headerText + " !important; text-shadow: none;}"
      );
    }

    // Driver names in the timing tables.
    var nameFx = [];
    if (s.names.italic) nameFx.push("font-style: italic;");
    if (s.names.upper) nameFx.push("text-transform: uppercase; letter-spacing: 0.02em;");
    if (nameFx.length) {
      out.push(
        "html[data-skin] .relative__driver, html[data-skin] .standings__row .standings__driver, " +
          "html[data-skin] .standings__fastest-line {" + nameFx.join(" ") + "}"
      );
    }

    // The player's own row: one solid colour with its own text, in both tables.
    // The colour goes on the CELLS, not the <tr>, so the full-width bar and
    // the pill (a <tr> cannot be rounded) are one rule, and the fastest-lap
    // marker below sits on the first cell, above the fill.
    var PR = triplet(c.playerRowBg);
    out.push(
      "html[data-skin] .relative__row--player, html[data-skin] .standings__row--player {" +
        "background: transparent; box-shadow: none; text-shadow: none;}"
    );
    out.push(
      "html[data-skin] .relative__row--player > td, html[data-skin] .standings__row--player > td {" +
        "background: rgba(" + PR + ", max(var(--panel-alpha), 0.85));}"
    );
    out.push(
      "html[data-skin] .relative__row--player .relative__cell, html[data-skin] .relative__row--player .relative__pos, " +
        "html[data-skin] .standings__row--player .standings__cell, html[data-skin] .standings__row--player .standings__pos {" +
        "color: " + c.playerRowText + ";}"
    );
    out.push(
      "html[data-skin] .standings__row--player.standings__row--fastest > td:first-child {box-shadow: inset 4px 0 0 var(--purple-fastest);}"
    );
    if (s.playerRow === "pill") {
      // Rounded cells need the separate border model. Row hairlines are drawn
      // by <tr> borders, which the separate model drops — the clean look has
      // none anyway.
      out.push(
        'html[data-skin-player="pill"] .relative__table, html[data-skin-player="pill"] .standings__table {' +
          "border-collapse: separate; border-spacing: 0;}"
      );
      out.push(
        'html[data-skin-player="pill"] .relative__row--player > td:first-child, html[data-skin-player="pill"] .standings__row--player > td:first-child {' +
          "border-radius: 999px 0 0 999px;}"
      );
      out.push(
        'html[data-skin-player="pill"] .relative__row--player > td:last-child, html[data-skin-player="pill"] .standings__row--player > td:last-child {' +
          "border-radius: 0 999px 999px 0;}"
      );
    }

    // Zebra rows, when the skin gives the alternate stripe its own colour.
    // Never on the rows that carry a meaning of their own.
    if (c.rowAltBg !== c.panelBg) {
      out.push(
        "html[data-skin] .relative__row:nth-child(even):not(.relative__row--player):not(.relative__row--yield):not(.relative__row--traffic), " +
          "html[data-skin] .standings__row:nth-child(even):not(.standings__row--player):not(.standings__row--fastest):not(.standings__row--session) {" +
          "background: var(--bg-panel-3);}"
      );
    }

    // The brand's decorative uses, re-pointed at the accent: the hairline along
    // each card's top edge (theme.css .panel::before), the default chip, and
    // the session clock in the standings strip.
    out.push(
      "html[data-skin] .panel::before {background: linear-gradient(90deg, transparent, " +
        c.accent + " 18%, " + c.accent + " 82%, transparent);}"
    );
    out.push("html[data-skin] .chip:not([class*='chip--']) {background: " + c.accent + "; color: " + c.accentText + ";}");
    out.push("html[data-skin] .sessionstrip__clock {color: " + c.accent + ";}");

    // The logo, at the right of the header. Pure CSS (a pseudo-element), so no
    // widget has to know skins exist and a widget added later gets it free.
    var logo = logoCss(s, opts);
    if (logo) {
      var hdrs =
        s.logo.placement === "tables"
          ? ["html[data-skin-logo] #widget-relative .panel__header", "html[data-skin-logo] #widget-standings .panel__header"]
          : ["html[data-skin-logo] .panel__header"];
      var each = function (suffix) {
        return hdrs
          .map(function (h) {
            return h + suffix;
          })
          .join(", ");
      };
      out.push(each("") + " {justify-content: flex-start;}");
      out.push(each(" .panel__meta") + " {margin-left: auto;}");
      out.push(
        each("::after") +
          ' {content: ""; flex: none; align-self: center; width: calc(var(--fs-label) * 5.5); ' +
          "height: calc(var(--fs-label) * 1.9); margin-left: 10px; background: " + logo +
          " right center / contain no-repeat;}"
      );
    }

    return out.join("\n");
  }

  /** [r, g, b] of one colour slot, or null for the Apex look — for canvases. */
  function canvasRgb(skin, key) {
    var s = normalizeSkin(skin);
    if (!s || !Object.prototype.hasOwnProperty.call(s.colors, key)) return null;
    return rgb(s.colors[key]);
  }

  /* ------------------------------------------------------------------ */
  /*  Sample skins (the board's two partner looks), for the editor and   */
  /*  the screenshot harness.                                           */
  /* ------------------------------------------------------------------ */

  var SAMPLES = {
    bold: {
      v: 1,
      name: "Partner skin, bold",
      colors: {
        accent: "#ffd400", accentText: "#0a0a0a",
        panelBg: "#0a0a0a", rowBg: "#161616", rowAltBg: "#121212",
        text: "#ffffff", textDim: "#c7c7c7",
        playerRowBg: "#ffd400", playerRowText: "#0a0a0a",
        headerBg: "#ffd400", headerText: "#0a0a0a",
      },
      font: "bahnschrift",
      names: { italic: true, upper: true },
      headers: { italic: true, upper: true, style: "bar" },
      radius: 4,
      playerRow: "bar",
    },
    clean: {
      v: 1,
      name: "Partner skin, clean",
      colors: {
        accent: "#7c4dff", accentText: "#ffffff",
        panelBg: "#ffffff", rowBg: "#f3f4f8", rowAltBg: "#ffffff",
        text: "#2b2f3a", textDim: "#6b7180",
        playerRowBg: "#7c4dff", playerRowText: "#ffffff",
        headerBg: "#ffffff", headerText: "#6b7180",
      },
      font: "segoe",
      names: { italic: false, upper: false },
      headers: { italic: false, upper: true, style: "label" },
      radius: 18,
      playerRow: "pill",
    },
  };

  /**
   * The designer's starting points, as full skins: the Apex look itself plus
   * the two board samples.
   */
  var PRESETS = {
    apex: {
      v: 1,
      name: "Apex",
      colors: APEX,
      font: DEFAULT_FONT,
      names: { italic: false, upper: false },
      headers: { italic: false, upper: true, style: "label" },
      radius: 16,
      playerRow: "bar",
    },
    bold: SAMPLES.bold,
    clean: SAMPLES.clean,
  };

  return {
    VERSION: VERSION,
    PRESETS: PRESETS,
    FRIENDLY_COLORS: FRIENDLY_COLORS,
    mixHex: mixHex,
    bestTextOn: bestTextOn,
    deriveColors: deriveColors,
    manualColors: manualColors,
    rederive: rederive,
    MAX_LOGO_CHARS: MAX_LOGO_CHARS,
    MAX_NAME: MAX_NAME,
    RADIUS_MIN: RADIUS_MIN,
    RADIUS_MAX: RADIUS_MAX,
    APEX: APEX,
    COLOR_KEYS: COLOR_KEYS,
    FONTS: FONTS,
    HEADER_STYLES: HEADER_STYLES,
    PLAYER_ROWS: PLAYER_ROWS,
    PLACEMENTS: PLACEMENTS,
    SAMPLES: SAMPLES,
    hex: hex,
    rgb: rgb,
    contrast: contrast,
    luminance: luminance,
    isLight: isLight,
    normalizeSkin: normalizeSkin,
    warnings: warnings,
    tokenMap: tokenMap,
    rootAttrs: rootAttrs,
    skinCss: skinCss,
    canvasRgb: canvasRgb,
    LOGO_DATA_RE: LOGO_DATA_RE,
    LOGO_URL_RE: LOGO_URL_RE,
  };
});
