/**
 * widgets/mfd.js — the in-game MFD (pit menu + driving aids) for the player's
 * car, readable and adjustable.
 * -----------------------------------------------------------------------------
 * Renders `frame.mfd` (see src/telemetry/types.ts MfdState): two clearly headed
 * sections, PIT STRATEGY and DRIVING AIDS, with each row colour-coded by
 * category (tyres, pressures, ducts, aero, fuel…) so related lines read as a
 * group at a glance.
 *
 * ## The selected row
 * Exactly one row is highlighted: the row the four BINDABLE controls (▲ ▼ + −,
 * bound to wheel buttons or a Stream Deck in the control panel) are aimed at.
 * The cursor lives on the server (server/pitCursor), because a wheel button and
 * a click on this widget have to move the same one — so the highlight here is a
 * view of that state, polled, not a local selection. Clicking a row's ± aims the
 * cursor at it too, which keeps "the thing I last touched" and "the thing my
 * buttons will change" the same row.
 *
 * It walks EVERY adjustable row on screen, in the order they are drawn: the
 * overlay's own race-control rows, then the sim's pit menu, then the aids. Two
 * rules keep that honest, and both exist because breaking them is what made the
 * highlight jump about and land on two rows at once:
 *
 *   - every walkable row carries the server's own `data-key` (`pit:FL TIRE:`),
 *     and the highlight matches on THAT and nothing else — no falling back to an
 *     index, which belongs to a different list than the one being searched;
 *   - the race-control rows are drawn FROM the cursor poll, in the server's
 *     order, so the on-screen order and the walked order cannot drift apart.
 *
 * The PENALTIES line is deliberately outside all of this: it is a reading, with
 * nothing to set, so it has no key and the cursor never stops on it.
 *
 * URL params:
 *   ?pit=off      hide the pit-strategy section.  Default on.
 *   ?aids=off     hide the driving-aids section.  Default on.
 *   ?opacity=0.4  panel opacity (same contract as the damage/motion widgets).
 *   ?fade=on      pin the auto-fade on (or off) instead of following Settings.
 *   ?fadems=5000  idle time before it fades, ms (the VR page sets both —
 *                 electron/vr/index.js).
 *   ?style=screens|classic  pin the style instead of following the STYLE
 *                 dropdown. The VR page is always Classic (it has its own
 *                 show/hide MFD; see ApexMfd.isVrPage).
 *
 * ## Two styles
 * Classic (the default, 'stack' / 'row' on the STYLE dropdown) is everything
 * above: race control, pit strategy and the aids, all on screen at once.
 *
 * Screens ('screens') is LMU's own MFD idea: one fixed-size panel showing ONE
 * page at a time — Relative, Pit stop, Tyres, Energy & fuel, Aids — flicked
 * by the bindable `mfd.screenNext` / `mfd.screenPrev`, or by clicking the page
 * strip. The Pit stop and Aids pages are the Classic sections themselves,
 * re-homed (same builders, same cursor, same keys); the other three pages are
 * in widgets/mfd-screens.js. Which page is up lives on the SERVER
 * (server/mfdScreens) and rides the cursor poll, so the in-game layer and every
 * OBS source show the same page. A pit button (▲ ▼ + −) pressed on another
 * page only reveals the Pit stop page — for + and −, usually a rotary, the
 * whole spin is the reveal — and + − never turn the page themselves; after
 * the Return delay with no MFD input the panel goes back to its home page.
 * All of these rules run on the server. The Pit stop page is drawn compact
 * there (pairs on one line, rows with nothing to do hidden — see
 * markPitLayout and css/mfd-screens.css) so it fits the panel unscrolled.
 *
 * Auto-fade is OFF in the Screens style whatever the setting says: the home
 * page (the Relative, by default) is the reason to have the panel up, and a
 * fade would fight the return-home clock for what "idle" means. The Classic
 * style fades exactly as before.
 */
(function () {
  "use strict";

  var OPACITY_KEY = "apex-mfd-opacity";
  var MIN_OPACITY = 0.15;

  var headerMeta = null;
  var mountEl = null;
  var wrapEl = null;
  /** The shared widget context, kept so the render helpers can reach ctx.crit. */
  var octx = null;
  var showPit = true;
  var showAids = true;
  var disabled = false;

  // Per-group row registries, keyed by stable id, plus a signature of the id +
  // category list so the DOM is only rebuilt when the set of rows changes.
  var pit = { container: null, rowsEl: null, rows: {}, sig: "" };
  var aids = { container: null, rowsEl: null, rows: {}, sig: "" };

  /* -------------------------------- style --------------------------------- */

  /** The widget root, for the style/screen attributes. */
  var rootEl = null;
  /** 'classic' (stack/row) or 'screens'. */
  var style = "classic";
  /** The last frame seen, so a style or page change can draw at once. */
  var lastFrame = null;
  /** The operator's auto-fade setting, kept so leaving Screens can restore it. */
  var fadeSetting = false;
  /**
   * The Screens page state as the server last told us (server/mfdScreens).
   * The default is what a fresh server answers, so the first paint before the
   * first poll is already the right page.
   */
  var screenState = {
    screens: ["relative", "pit", "tyres", "energy", "aids"],
    home: "relative",
    current: "relative",
    returnSec: 8,
    updatedAt: 0,
  };
  /** The Screens body's parts while it is built: page strip, pages, renderers. */
  var scr = { strip: null, viewport: null, tabs: {}, pages: {}, renderers: {}, shown: null, sig: "" };
  /**
   * Bumped by every local page change (a click on the strip). A cursor poll
   * that left before the click must not put the old page back when it lands.
   */
  var screenSeq = 0;

  /* ------------------------------ auto-fade ------------------------------- */

  /** Idle time before the widget fades itself out, ms. */
  var FADE_AFTER_MS = 3000;

  /**
   * The auto-fade state machine, on its own so the timing rules are testable
   * without a DOM or a real clock (scripts/test-mfd-ui.js injects fake timers).
   * Same bargain ApexSpeedo takes: the part that has to be right about a
   * threshold is reachable headlessly.
   *
   * The rules:
   *   - enabled + idle for FADE_AFTER_MS → fade out (setFaded(true));
   *   - ANY activity — the pit-menu cursor moving (the bound ▲ ▼ + − buttons),
   *     a click on a row, the pointer arriving — shows the widget and restarts
   *     the clock;
   *   - while the pointer is OVER the widget the clock is held: fading a menu
   *     out from under a mouse that is aiming at it is a misclick factory;
   *   - switching the feature off shows the widget and stops the clock, so a
   *     faded widget can never be stranded invisible by the toggle;
   *   - toggle() is the headset's show/hide hotkey: shown → hide now, hidden →
   *     show and restart the clock. It only hides while the feature is on,
   *     because with it off nothing would ever bring the widget back.
   */
  function createFadeController(opts) {
    var setFaded = opts.setFaded;
    var setT = opts.setTimeout || window.setTimeout.bind(window);
    var clearT = opts.clearTimeout || window.clearTimeout.bind(window);
    var delay = opts.delayMs || FADE_AFTER_MS;

    var enabled = false;
    var hovered = false;
    var faded = false;
    var timer = null;

    function stop() {
      if (timer !== null) {
        clearT(timer);
        timer = null;
      }
    }

    function show() {
      if (!faded) return;
      faded = false;
      setFaded(false);
    }

    function arm() {
      stop();
      if (!enabled || hovered) return;
      timer = setT(function () {
        timer = null;
        faded = true;
        setFaded(true);
      }, delay);
    }

    return {
      /** Something happened the driver did: come back, restart the clock. */
      activity: function () {
        show();
        arm();
      },
      /** The pointer entered (true) or left (false) the widget. */
      hover: function (on) {
        hovered = !!on;
        if (hovered) {
          stop();
          show();
        } else {
          arm();
        }
      },
      /** Show if hidden, hide if shown. Answers what it is now: "shown" or "hidden". */
      toggle: function () {
        if (faded || !enabled) {
          show();
          arm();
          return "shown";
        }
        stop();
        faded = true;
        setFaded(true);
        return "hidden";
      },
      /** The operator's setting. Enabling arms the clock immediately. */
      setEnabled: function (on) {
        enabled = !!on;
        if (enabled) arm();
        else {
          stop();
          show();
        }
      },
      /** Current state, for the tests. */
      isFaded: function () {
        return faded;
      },
    };
  }

  /** The live controller, or null while the feature is off/unwired. */
  var fade = null;

  /** Route driver activity into the fade clock; safe before init. */
  function fadeActivity() {
    if (fade) fade.activity();
  }

  /* ----------------------------- categorisation --------------------------- */

  /** Category (→ colour) for a pit-menu row, from its label. Order matters:
   *  "F BRAKE DUCT" must match DUCT before BRAKE. */
  function pitCategory(name) {
    var n = String(name || "").toUpperCase();
    if (/PRESS/.test(n)) return "pressure";
    if (/DUCT/.test(n)) return "duct";
    if (/TIRE|TYRE/.test(n)) return "tyre";
    if (/WING|GRILLE|SPLITTER|RIDE|AERO/.test(n)) return "aero";
    if (/FUEL|ENERGY/.test(n)) return "fuel";
    if (/BRAKE/.test(n)) return "brake";
    if (/DAMAGE|DRIVER/.test(n)) return "service";
    return "other";
  }

  /**
   * Whether a pit row is an amount going INTO the car — fuel, or the virtual
   * energy that stands in for it on the cars that run to an energy allowance.
   *
   * Deliberately the same rule as the server's `isFuelRow` (telemetry/mfdControl),
   * including the `FUEL RATIO:` exclusion: that row reads as fuel and is a plan
   * for later stops, so a zero on it is a normal setting rather than an empty
   * tank, and flashing it red would cry wolf.
   */
  function isFuelRow(name) {
    var n = String(name || "").toUpperCase();
    if (n.indexOf("RATIO") >= 0) return false;
    return n.indexOf("VIRTUAL ENERGY") === 0 || n.indexOf("FUEL") === 0;
  }

  /** Whether a row's value reads as nothing at all — "0", "0.0", "0%". */
  function readsZero(text) {
    var m = String(text == null ? "" : text).match(/-?\d+(?:\.\d+)?/);
    return !!m && parseFloat(m[0]) === 0;
  }

  /** Category (→ colour) for a driving aid, from its VM_ key. */
  function aidCategory(key) {
    var k = String(key || "").toUpperCase();
    // ABS and the TC family are one colour block: they are the two systems that
    // intervene between the driver's foot and the car, and they sit together.
    // Order matters — BRAKE_BIAS must not be caught by the ABS test.
    if (/^BRAKE|BIAS/.test(k)) return "brake";
    if (/^TC|ANTILOCK|TRACTION|^ABS/.test(k)) return "traction";
    // The ARBs are a chassis-balance pair, not a driver aid like the rest, and
    // they landed in "other" — whose colour is a dark border grey, so the
    // selected-row tint drawn from it was invisible on a Hypercar (the only
    // class that gets these rows). They take the aero purple: the same family
    // of adjustment, and unused elsewhere in this group, which sits between
    // brake magenta above and regen green below.
    if (/ARB|ANTISWAY|ANTIROLL|ROLLBAR/.test(k)) return "arb";
    if (/REGEN|ELECTRIC|MOTOR/.test(k)) return "hybrid";
    if (/ENGINE/.test(k)) return "engine";
    return "other";
  }

  /* ------------------------------- rendering ------------------------------ */

  /* ------------------------------ control plane --------------------------- */

  /**
   * Which aids LMU has bound, keyed by the `VM_*` name the frame uses:
   * `{ canInc, canDec }`. Fetched from /api/mfd/keymap, which reads LMU's own
   * keyboard.json — so an aid the driver has not bound shows no ± at all rather
   * than offering a button that could never work.
   *
   * Re-fetched periodically because the driver can rebind mid-session (LMU
   * rewrites that file on exit), and because the game may not be running when
   * the overlay first loads.
   */
  var aidBinds = {};

  function loadAidBinds() {
    fetch("/api/mfd/keymap", { cache: "no-store" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (cfg) {
        if (!cfg || !Array.isArray(cfg.aids)) return;
        var next = {};
        cfg.aids.forEach(function (a) {
          // `id` is the aid's stable name on the server, which is what the
          // cursor keys its aid rows by — the frame may label the same aid
          // something else entirely, so carry the id on every alias.
          var entry = { canInc: !!a.canInc, canDec: !!a.canDec, id: a.id };
          // Index under every alias — the frame's key for an aid is not always
          // the VM_ one (brake bias comes through as BRAKE_BIAS).
          (a.keys || [a.vmKey]).forEach(function (k) {
            if (k) next[k] = entry;
          });
        });
        // Only rebuild rows if the offerable set actually changed.
        if (JSON.stringify(next) !== JSON.stringify(aidBinds)) {
          aidBinds = next;
          aids.sig = ""; // force reconcile to rebuild with/without steppers
        }
      })
      .catch(function () {
        /* server not up / route absent — rows stay read-only */
      });
  }

  /**
   * POSTs a command and resolves to the parsed reply. The server performs the
   * actual change — a browser can neither call LMU's API cross-origin nor send
   * it keystrokes — so the widget only ever posts an intent.
   */
  function postJson(url, body) {
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
      .then(function (r) {
        return r.json().catch(function () {
          return { ok: r.ok };
        });
      })
      .catch(function () {
        return { ok: false, error: "request failed" };
      });
  }

  /** Flash a row to show a command failed, with the reason in the title. */
  function flashError(refs, message) {
    refs.root.setAttribute("data-error", "true");
    refs.root.title = message || "";
    setTimeout(function () {
      refs.root.removeAttribute("data-error");
    }, 1600);
  }

  /**
   * A ± stepper. Clicks are stopped from propagating because the in-game layer
   * starts a widget drag on pointerdown anywhere inside a widget — without this,
   * pressing + would drag the whole MFD across the screen instead.
   */
  function stepButton(glyph, onStep) {
    var b = document.createElement("button");
    b.className = "mfd__step";
    b.type = "button";
    b.textContent = glyph;
    ["pointerdown", "mousedown", "touchstart"].forEach(function (evt) {
      b.addEventListener(evt, function (e) {
        e.stopPropagation();
      });
    });
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      onStep();
    });
    return b;
  }

  /**
   * One row: LABEL … VALUE, plus ± steppers when the row is adjustable.
   * `onStep(dir)` is supplied per row by the pit/aid renderers; a row without
   * one stays exactly as read-only as it was before.
   */
  function makeRow(onStep) {
    var row = document.createElement("div");
    row.className = "mfd__row";
    var label = document.createElement("span");
    label.className = "mfd__label";
    var value = document.createElement("span");
    // Every MFD value glows on change — including the pit rows. This is the one
    // place in the overlay where a value moving is the confirmation that a
    // command LANDED: the driver clicks +, looks away, and the bloom on the next
    // frame is how they know the sim took it. Without it, success is silent and
    // only failure has a signal (data-error), which is exactly backwards.
    value.className = "mfd__value is-crit";
    row.appendChild(label);
    row.appendChild(value);
    var refs = { root: row, label: label, value: value };
    if (onStep) {
      var ctrls = document.createElement("span");
      ctrls.className = "mfd__ctrls";
      ctrls.appendChild(
        stepButton("−", function () {
          onStep(-1, refs);
        }),
      );
      ctrls.appendChild(
        stepButton("+", function () {
          onStep(1, refs);
        }),
      );
      row.appendChild(ctrls);
      row.setAttribute("data-adjustable", "true");
      refs.ctrls = ctrls;
    }
    return refs;
  }

  /**
   * (Re)builds a group's rows when the id/category set changes; else just
   * refreshes the label/value text in place. `catOf` also drives the colour
   * (data-cat) and a small gap at each category change (group-start).
   *
   * `keyOf` gives each row the server cursor's own key. Every adjustable row
   * gets one — that key is the whole basis of the highlight, so a row built
   * without it is a row the driver can select and never see selected.
   */
  function reconcile(group, items, idOf, catOf, labelOf, textOf, stepFor, keyOf) {
    var sig = items
      .map(function (it) {
        return idOf(it) + ":" + catOf(it);
      })
      .join("|");
    if (sig !== group.sig) {
      group.sig = sig;
      group.rows = {};
      group.rowsEl.textContent = "";
      var prevCat = null;
      items.forEach(function (it) {
        var refs = makeRow(stepFor ? stepFor(it) : null);
        var cat = catOf(it);
        refs.root.setAttribute("data-cat", cat);
        if (keyOf) refs.root.setAttribute("data-key", keyOf(it));
        if (cat !== prevCat) {
          refs.root.classList.add("mfd__row--group-start");
          prevCat = cat;
        }
        group.rows[idOf(it)] = refs;
        group.rowsEl.appendChild(refs.root);
      });
      // A rebuild drops the previous DOM, and with it the selection marker.
      highlightCursor(false);
    }
    items.forEach(function (it) {
      var refs = group.rows[idOf(it)];
      if (!refs) return;
      setText(refs.label, labelOf(it));
      critText(refs.value, textOf(it));
    });
  }

  /* ------------------------- the selected pit row ------------------------- */

  /**
   * Where the bindable ▲ ▼ + − controls are pointing, mirrored from the server
   * (GET /api/mfd/cursor).
   *
   * Anchored by the server's section-scoped KEY. An index would be worse than
   * useless here: the server's index counts one list (race rows, then pit rows,
   * then aids) and this widget draws three, so an index resolved against any one
   * of them lands on an unrelated row — which is exactly how the highlight used
   * to appear on PIT REQUEST and a pit row simultaneously.
   */
  var pitCursor = { key: null, name: null, updatedAt: 0 };
  /** Whether a cursor poll has answered yet (the first one only catches up). */
  var cursorSeen = false;
  /** Poll cadence, ms. The route answers from memory, so this is nearly free. */
  var CURSOR_POLL_MS = 120;

  /**
   * Re-read the pit menu straight from the sim and render it, instead of waiting
   * for the next telemetry frame to carry the change.
   *
   * This is what makes a change feel immediate: frames are broadcast on a poll
   * cadence, so a value the driver just altered could sit stale for a beat — long
   * enough to wonder whether the command landed. `?section=pit` because the aids
   * cannot move mid-session and the payload behind them is large; asking for the
   * whole state here doubled the time to confirm a pit change.
   *
   * Coalesced: several changes in quick succession collapse into one read rather
   * than queueing a request per keypress — but never into NO read: a change
   * asked for while a read is already in flight may have landed after that
   * read was answered, so it earns exactly one more read when the first
   * returns. Dropping it (as this once did) left the last detent of a rotary
   * spin showing the value before it until the next frame happened to agree.
   */
  var refreshPending = false;
  var refreshAgain = false;

  function refreshNow() {
    if (refreshPending) {
      refreshAgain = true;
      return;
    }
    refreshPending = true;
    var done = function () {
      refreshPending = false;
      if (refreshAgain) {
        refreshAgain = false;
        refreshNow();
      }
    };
    fetch("/api/mfd/state?section=pit", { cache: "no-store" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (res) {
        if (res && res.ok !== false && Array.isArray(res.pit) && res.pit.length) {
          holdPit();
          renderPit(res.pit);
        }
        done();
      })
      .catch(done);
  }

  /**
   * How long a value we read (or were told) straight after a change outranks
   * the telemetry frame's copy of the pit menu, ms.
   *
   * The frame's pit menu is the provider's own poll of LMU, every 500 ms
   * (PIT_MENU_REFRESH_INTERVAL_MS) — so for up to half a second after a change
   * the frames still carry the menu from BEFORE it, thirty times a second.
   * Rendering them put the old value straight back over the new one: every
   * press made the number flick forward, back, and forward again, and a
   * rotary spin made it stutter. Holding the fresher read for one provider
   * poll plus its round trip lets the frames catch up before they are
   * believed again.
   */
  var PIT_HOLD_MS = 900;
  var pitHoldUntil = 0;

  function holdPit() {
    pitHoldUntil = Date.now() + PIT_HOLD_MS;
  }

  /**
   * Show a value a command has ALREADY told us, without waiting to be told again.
   *
   * The cursor endpoints return the selected row's new text, so the change can be
   * on screen in the same beat as the button press — the read-through above then
   * confirms it against the sim a moment later. Believing our own command for a
   * few hundred milliseconds is safe because a failed one reports `ok:false` and
   * never gets here.
   */
  function showRowText(key, text) {
    if (typeof text !== "string") return;
    var row = rowByKey(key);
    if (!row) return;
    holdPit();
    critText(row.querySelector(".mfd__value"), text);
  }

  function pitRowId(r) {
    return "p" + r.pmcValue + ":" + r.name;
  }

  /** The server cursor's key for a pit row — section-scoped, as the server's is. */
  function pitRowKey(r) {
    return "pit:" + r.name;
  }

  /**
   * The cursor's key for an aid row. The server names aids by their stable id
   * (`tc`); the frame labels the same aid by whatever it was read from
   * (`BRAKE_BIAS` comes out of shared memory), so the id comes from the keymap,
   * which lists every alias an aid answers to.
   */
  /** True on the panel's preview copies of this page (see loadCursor). */
  function isPreview() {
    var loc = window.location;
    return /[?&]preview=1(&|$)/.test((loc && loc.search) || "");
  }

  function aidRowKey(a) {
    var bind = aidBinds[a.key];
    return "aid:" + ((bind && bind.id) || a.key);
  }

  function loadCursor() {
    // `?screens=1` tells the server a Screens-style MFD is on screen — that is
    // what lets a pit button's first press reveal the page rather than act.
    // The control panel's own copies (the live preview on the MFD's Overlays
    // page and the hidden window that shoots the gallery picture) load with
    // `preview=1`. They draw the page but must NOT count as "on screen": the
    // driver cannot see them from the car, so letting them arm the reveal
    // would make the first pit press a dead button in game.
    var seq = screenSeq;
    var viewer = style === "screens" && !isPreview();
    fetch(viewer ? "/api/mfd/cursor?screens=1" : "/api/mfd/cursor", { cache: "no-store" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (c) {
        if (!c || c.ok === false) return;
        if (c.screen && seq === screenSeq) applyScreenState(c.screen);
        var moved = c.key !== pitCursor.key || c.updatedAt !== pitCursor.updatedAt;
        // "First" is the first ANSWER, not "a cursor that has never moved":
        // keyed on updatedAt === 0 it was both, so while nothing had moved the
        // cursor since the app started, every poll looked like the first — and
        // the first real press of the session was swallowed as catching up,
        // leaving a faded MFD faded (seen in the headset, where it is always
        // faded until summoned).
        var first = !cursorSeen;
        cursorSeen = true;
        pitCursor = { key: c.key, name: c.name, updatedAt: c.updatedAt };
        // The overlay-owned rows ride along on this poll, so both their ORDER and
        // their values come from the server rather than from a copy kept here —
        // the wheel buttons change them too, and a local copy would drift the
        // moment a driver used the buttons instead of the mouse.
        if (Array.isArray(c.race)) renderRaceRows(c.race);
        if (!moved) return;
        highlightCursor(true);
        // The cursor moving means a bound button was pressed — and a `+` or `−`
        // moves it too (it re-anchors on the row it changed), so this is also how
        // the widget learns a wheel button just altered a value. Skip the very
        // first poll: that is only us catching up with existing state.
        if (first) return;
        // A moved cursor IS driver activity — this is what brings a faded
        // widget back when a bound row-next/row-previous button is pressed.
        fadeActivity();
        showRowText(c.key, c.text);
        refreshNow();
      })
      .catch(function () {
        /* server not up / older build — the widget just shows no selection */
      });
  }

  /** Points the server's cursor at a row — used when a row's own ± is clicked. */
  function aimCursorAt(key) {
    fadeActivity();
    return postJson("/api/mfd/cursor", { key: key }).then(function (c) {
      if (c && c.ok !== false) {
        pitCursor = { key: c.key, name: c.name, updatedAt: c.updatedAt };
        highlightCursor(false);
      }
      return c;
    });
  }

  /** Every walkable row on screen, in DOM order. */
  function walkableRows() {
    return mountEl ? mountEl.querySelectorAll(".mfd__row[data-key]") : [];
  }

  function rowByKey(key) {
    if (!key) return null;
    var nodes = walkableRows();
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute("data-key") === key) return nodes[i];
    }
    return null;
  }

  /**
   * Marks the cursor's row — the one row whose key matches, across all three
   * groups, and nothing else.
   *
   * There is deliberately no fallback when the key is not on screen. The cursor
   * can legitimately sit on a row this instance is not drawing (`?aids=off`, or
   * a pit menu that has not arrived yet), and highlighting a nearby row instead
   * of none tells the driver their buttons are aimed somewhere they are not.
   *
   * `scroll` brings the selection into view, but only when something is actually
   * scrollable — scrollIntoView on a widget that fits would be free rein to move
   * the page under the driver.
   */
  function highlightCursor(scroll) {
    var nodes = walkableRows();
    var selected = null;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var want = !!pitCursor.key && el.getAttribute("data-key") === pitCursor.key;
      // Only touch the attribute when it actually changes: this runs on every
      // render as well as every cursor poll, and a needless write is a needless
      // style recalculation on a row with a glow on it.
      if (want !== (el.getAttribute("data-selected") === "true")) {
        if (want) el.setAttribute("data-selected", "true");
        else el.removeAttribute("data-selected");
      }
      if (want) selected = el;
    }
    if (scroll && selected) scrollRowIntoView(selected);
  }

  /**
   * Scroll the NEAREST scrollable ancestor — and only it — so `el` is inside
   * it. Not el.scrollIntoView: that scrolls every scroll container up the
   * tree, overflow:hidden ones included, so on the in-game layer it could
   * shift the whole widget inside its box (the Screens page strip sliding
   * out of sight) to bring one row into view.
   */
  function scrollRowIntoView(el) {
    for (var p = el.parentNode; p && p !== document.body; p = p.parentNode) {
      if (p.scrollHeight > p.clientHeight + 1) {
        var box = p.getBoundingClientRect();
        var row = el.getBoundingClientRect();
        if (row.top < box.top) p.scrollTop -= box.top - row.top;
        else if (row.bottom > box.bottom) p.scrollTop += row.bottom - box.bottom;
        return;
      }
    }
  }

  /* ------------------------ the emptied tank warning ----------------------
   * Selecting a penalty on the SERVE row strips the whole stop back to no
   * service, and that includes taking fuel — the row goes to 0 and stays there.
   * That is correct for the stop-and-go itself and lethal one lap later, because
   * an empty fuel row is silent: it looks exactly like a row nobody has set yet.
   *
   * So while a penalty is armed, a fuel row reading zero flashes. It is scoped to
   * that state on purpose — 0 fuel with no penalty armed is the ordinary resting
   * state of the menu, and a widget that flashes red at all times is a widget the
   * driver learns to ignore by the end of the first stint.
   * ------------------------------------------------------------------------ */

  /** Whether SERVE is on a penalty rather than OFF — from the cursor poll. */
  var serveArmed = false;
  /** The pit rows as last rendered, so the mark can be re-applied on its own. */
  var lastPitRows = [];

  function markZeroedFuel() {
    if (!pit.rowsEl) return;
    lastPitRows.forEach(function (r) {
      var refs = pit.rows[pitRowId(r)];
      if (!refs) return;
      var zero = serveArmed && isFuelRow(r.name) && readsZero(r.currentText);
      // Only touch the attribute when it changes — same reason as the cursor
      // highlight: this runs on every render, and a needless write is a needless
      // style recalculation on a row that is mid-animation.
      if (zero !== (refs.root.getAttribute("data-zeroed") === "true")) {
        if (zero) refs.root.setAttribute("data-zeroed", "true");
        else refs.root.removeAttribute("data-zeroed");
      }
    });
  }

  function renderPit(rows) {
    if (!pit.container) return;
    if (!rows || rows.length === 0) {
      lastPitRows = [];
      markEmpty(pit);
      return;
    }
    pit.container.removeAttribute("data-empty");
    reconcile(
      pit,
      rows,
      pitRowId,
      function (r) {
        return pitCategory(r.name);
      },
      function (r) {
        return style === "screens" ? screensPitLabel(r.name) : prettyPit(r.name);
      },
      function (r) {
        return r.currentText || "—";
      },
      // Every pit row is adjustable: the change goes over LMU's REST API, which
      // needs neither window focus nor a visible in-game MFD.
      function (r) {
        return function (dir, refs) {
          var body = { delta: dir };
          if (r.pmcValue != null) body.pmcValue = r.pmcValue;
          if (r.name) body.name = r.name;
          refs.value.setAttribute("data-busy", "true");
          // Aim the bindable controls at the row being clicked, so the buttons
          // carry on from wherever the mouse left off rather than from some
          // other row the driver can no longer remember choosing.
          aimCursorAt(pitRowKey(r));
          postJson("/api/mfd/pit", body).then(function (res) {
            refs.value.removeAttribute("data-busy");
            if (!res || res.ok === false) {
              flashError(refs, (res && res.error) || "pit change failed");
              return;
            }
            // Read the sim back at once rather than waiting for the next frame —
            // the value moving is how the driver knows the command landed.
            refreshNow();
          });
        };
      },
      pitRowKey,
    );
    lastPitRows = rows;
    markPitLayout(rows);
    markZeroedFuel();
    highlightCursor(false);
  }

  /** Set or clear an attribute, touching the DOM only when it changes. */
  function setAttr(el, name, value) {
    if (value == null) {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else if (el.getAttribute(name) !== value) {
      el.setAttribute(name, value);
    }
  }

  /** A pit row's name, upper-cased and without the sim's trailing colon. */
  function bareName(name) {
    return String(name || "").toUpperCase().replace(/:\s*$/, "").trim();
  }

  /** Same loose match as the server's isBrakeChangeRow (telemetry/mfdControl). */
  function isBrakeChangeRow(name) {
    var n = bareName(name);
    return n.indexOf("BRAKE") >= 0 && n.indexOf("DUCT") < 0;
  }

  /**
   * Layout hints for the Screens style's compact Pit stop page
   * (css/mfd-screens.css, "the Pit stop page, compact"). Only attributes —
   * nothing in the Classic stylesheet reads them, so Classic is unchanged.
   *
   *   data-half   the row shares its line with a neighbour: the four tyre
   *               corners and the four pressures (2×2, FL FR / RL RR), and an
   *               `F …` row followed by its `R …` twin (the brake ducts).
   *   data-quiet  the row has nothing to do and is not drawn there: one
   *               option only (`DAMAGE: N/A`, a single driver — the cursor
   *               skips these too, see server/pitCursor), or the brake change
   *               while it is off (never walked; ON is the state that matters).
   */
  function markPitLayout(rows) {
    var half = {};
    for (var i = 0; i < rows.length; i++) {
      var n = bareName(rows[i].name);
      if (/^(FL|FR|RL|RR)\b/.test(n)) half[pitRowId(rows[i])] = true;
      var f = n.match(/^(?:F|FRONT)\s+(.+)$/);
      var r = rows[i + 1] && bareName(rows[i + 1].name).match(/^(?:R|REAR)\s+(.+)$/);
      if (f && r && f[1] === r[1]) {
        half[pitRowId(rows[i])] = true;
        half[pitRowId(rows[i + 1])] = true;
      }
    }
    rows.forEach(function (row) {
      var refs = pit.rows[pitRowId(row)];
      if (!refs) return;
      setAttr(refs.root, "data-half", half[pitRowId(row)] ? "true" : null);
      var fixed = typeof row.settingCount === "number" && row.settingCount <= 1;
      var parked = isBrakeChangeRow(row.name) && !(row.currentSetting > 0);
      setAttr(refs.root, "data-quiet", fixed ? "fixed" : parked ? "parked" : null);
    });
  }

  function renderAids(list) {
    if (!aids.container) return;
    // Every row here is a live READING off the car — brake bias, the TC map and
    // its two sub-settings, ABS, the motor map. There is nothing to merge and
    // nothing to tag: the estimates this used to blend in existed only while
    // those values were thought to be unreadable.
    if (!list || list.length === 0) {
      markEmpty(aids);
      return;
    }
    aids.container.removeAttribute("data-empty");
    reconcile(
      aids,
      list,
      function (a) {
        return a.key;
      },
      function (a) {
        return aidCategory(a.key);
      },
      function (a) {
        return a.label;
      },
      function (a) {
        return a.text || String(a.value);
      },
      // Aids are READ from the car's telemetry record but STEPPED with a
      // keystroke — LMU exposes no write for them, and its REST aid values are
      // frozen setup numbers. ± is offered only for aids LMU actually has bound
      // (from /api/mfd/keymap), since an unbound function cannot be triggered at
      // all: TC Slip and TC Power Cut read live but have no keyboard bind, so
      // they show as readings with no controls.
      function (a) {
        var bind = aidBinds[a.key];
        if (!bind || (!bind.canInc && !bind.canDec)) return null;
        return function (dir, refs) {
          if ((dir > 0 && !bind.canInc) || (dir < 0 && !bind.canDec)) {
            flashError(refs, "that direction is not bound to a key in LMU");
            return;
          }
          refs.value.setAttribute("data-busy", "true");
          // Same contract as the pit rows: the mouse moves the cursor onto what
          // it just touched, so the bound buttons carry on from there.
          aimCursorAt(aidRowKey(a));
          postJson("/api/mfd/aidkey", { aid: a.key, dir: dir > 0 ? "inc" : "dec" }).then(
            function (res) {
              refs.value.removeAttribute("data-busy");
              // The commonest failure is the sim not being frontmost, which the
              // server reports verbatim — worth showing, not swallowing.
              if (!res || res.ok === false) flashError(refs, (res && res.error) || "key not sent");
              else refreshNow();
            },
          );
        };
      },
      aidRowKey,
    );
    highlightCursor(false);
  }

  /** Applies a full MfdState to the DOM (from a telemetry frame). */
  function renderState(state) {
    if (!mountEl) return;
    if (style === "screens") {
      // The Relative, Tyres and Energy pages do not need the pit menu, so a
      // missing MFD block empties the two pages that do instead of replacing
      // the whole panel with a placeholder.
      if (!wrapEl || mountEl.getAttribute("data-nodata") === "true") buildBody();
      if (pit.container) {
        if (!state) markEmpty(pit);
        else if (Date.now() >= pitHoldUntil || !pit.sig) renderPit(state.pit || []);
      }
      if (aids.container) {
        if (state) renderAids(state.aids || []);
        else markEmpty(aids);
      }
      if (headerMeta) headerMeta.textContent = state ? "LIVE" : "—";
      return;
    }
    if (!state) {
      showNoData();
      return;
    }
    if (!wrapEl || mountEl.getAttribute("data-nodata") === "true") buildBody();
    // See PIT_HOLD_MS: a frame from before the last change must not overwrite it.
    if (showPit && (Date.now() >= pitHoldUntil || !pit.sig)) renderPit(state.pit || []);
    if (showAids) renderAids(state.aids || []);
    if (headerMeta) headerMeta.textContent = "LIVE";
  }

  function markEmpty(group) {
    group.container.setAttribute("data-empty", "true");
    group.sig = "";
    group.rowsEl.textContent = "";
  }

  function showNoData() {
    if (headerMeta) headerMeta.textContent = "—";
    if (!mountEl || mountEl.getAttribute("data-nodata") === "true") return;
    mountEl.setAttribute("data-nodata", "true");
    mountEl.textContent = "";
    wrapEl = null;
    // The body is gone; drop the section refs with it, or the next render
    // writes into detached nodes and silently shows nothing.
    rcRows.box = null;
    rcRows.rowsEl = null;
    rcRows.sig = "";
    // Same for the pit rows the zeroed-fuel mark is applied to — they are gone,
    // and marking detached nodes is work nobody will ever see.
    lastPitRows = [];
    var ph = document.createElement("div");
    ph.className = "placeholder";
    ph.textContent = "No MFD data — join a session in LMU";
    mountEl.appendChild(ph);
  }

  /* --------------------------------- helpers ------------------------------ */

  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }

  /**
   * Write a value that should bloom when it changes. Falls back to a plain write
   * if the runtime predates the helper, so the widget can never be broken by the
   * glow being unavailable — it just stops glowing.
   */
  function critText(el, text) {
    if (octx && octx.crit) octx.crit(el, text);
    else setText(el, text);
  }

  /** Tidy the sim's raw labels a touch: drop the trailing colon. */
  function prettyPit(name) {
    return String(name || "").replace(/:\s*$/, "");
  }

  /**
   * The label on the Screens style's compact Pit stop page. A tyre corner is
   * one cell of a 2×2 directly under the all-four TIRES row, with a compound
   * for a value, so the corner alone says it ("FL  New Medium") — the full
   * "FL TIRE" truncated to "FL TI…" in a half-width cell at the larger text
   * sizes. Every other row keeps its sim label.
   */
  function screensPitLabel(name) {
    var p = prettyPit(name).trim();
    var m = /^(FL|FR|RL|RR)\s+(TIRE|TYRE)S?$/i.exec(p);
    return m ? m[1].toUpperCase() : p;
  }

  /* ------------------------------- structure ------------------------------ */

  function makeGroup(title, group, id) {
    var box = document.createElement("div");
    box.className = "mfd__group";
    // Lets the CSS size the driving aids larger than the pit list: brake bias,
    // TC, ABS and motor map are changed and read mid-corner, while the pit rows
    // are set up on a straight or in the box.
    box.setAttribute("data-group", id);

    var head = document.createElement("div");
    head.className = "mfd__group-title";
    head.textContent = title;

    var rows = document.createElement("div");
    rows.className = "mfd__rows";

    var empty = document.createElement("div");
    empty.className = "mfd__empty";
    empty.textContent = "—";

    box.appendChild(head);
    box.appendChild(rows);
    box.appendChild(empty);

    group.container = box;
    group.rowsEl = rows;
    group.rows = {};
    group.sig = "";
    return box;
  }

  /* ---------------------------- race control rows -------------------------
   * Everything here is a ROW, not a panel of its own — same LABEL … VALUE … ±
   * shape as the sim's own pit entries. That is deliberate: these sit among
   * twenty rows the driver already reads that way, and a control that looks
   * different reads as a different KIND of thing.
   *
   * There is no TIRES row here any more. The overlay used to draw a collapsed
   * all-four-corners row at the top of PIT STRATEGY, which was a duplicate of
   * the sim's own `TIRES:` entry sitting a few lines below it, and — because it
   * was the widget's invention rather than a row the server walks — it was the
   * one row ▲ ▼ could never reach. Two rows for one setting, one of them dead
   * to the buttons, is worse than not having it.
   * ------------------------------------------------------------------------ */

  /**
   * The race-control group. `rowsEl` holds the walkable rows, which are built
   * from the server's list rather than declared here — see renderRaceRows.
   */
  var rcRows = { penalty: null, note: null, box: null, rowsEl: null, sig: '' };

  /**
   * Step one of the overlay-owned rows: aim the cursor at it, then change it.
   *
   * Two calls rather than one because that is the contract every other row here
   * follows — clicking a row's ± moves the cursor onto it, so whatever the
   * driver last touched with the mouse is what their bound + and − act on next.
   */
  function stepRaceRow(key, dir) {
    aimCursorAt(key)
      .then(function () { return postJson('/api/mfd/cursor', { value: dir }); })
      .then(function (res) {
        if (res && res.ok === false) showNote(res.error || 'failed', true);
        loadCursor();
        refreshNow();
      });
  }

  /**
   * Draws the overlay's own rows from the cursor poll — their names, their
   * order and their values all come from the server.
   *
   * Nothing about them is declared in this file, and that is the point: the
   * server walks these rows in a definite order, and any order this widget
   * decided for itself could disagree with it. It did, in fact — the list read
   * PIT REQUEST above SERVE while ▼ visited them the other way round, so the
   * highlight appeared to jump upwards on a downward press.
   */
  function renderRaceRows(list) {
    if (!rcRows.rowsEl) return;
    var sig = list
      .map(function (r) {
        return r.name;
      })
      .join('|');
    if (sig !== rcRows.sig) {
      rcRows.sig = sig;
      rcRows.rowsEl.textContent = '';
      list.forEach(function (r, i) {
        var key = 'race:' + r.name;
        var refs = makeRow(function (dir) {
          stepRaceRow(key, dir);
        });
        refs.root.setAttribute('data-cat', 'service');
        refs.root.setAttribute('data-key', key);
        // SERVE | PIT REQUEST share a line on the compact Pit stop page.
        refs.root.setAttribute('data-half', 'true');
        if (i === 0) refs.root.classList.add('mfd__row--group-start');
        setText(refs.label, prettyPit(r.name));
        rcRows.rowsEl.appendChild(refs.root);
      });
      highlightCursor(false);
    }
    list.forEach(function (r) {
      var row = rowByKey('race:' + r.name);
      if (row) critText(row.querySelector('.mfd__value'), r.text || '—');
    });

    // A penalty being armed is what makes an empty fuel row worth shouting about,
    // and it is only ever known here — SERVE is an overlay-owned row that rides
    // in on this poll, not something the sim's pit menu reports.
    var serve = null;
    list.forEach(function (r) {
      if (/^SERVE/i.test(String(r.name || ''))) serve = r;
    });
    var armed = !!(serve && serve.text && serve.text !== 'OFF' && serve.text !== '—');
    if (armed !== serveArmed) {
      serveArmed = armed;
      markZeroedFuel();
    }
  }

  /** The race-control group: what the sim is doing TO you, and the replies. */
  function buildRaceControl() {
    var box = document.createElement('div');
    box.className = 'mfd__group mfd__penalty';
    box.setAttribute('data-group', 'penalty');
    box.setAttribute('data-state', 'clean');

    var head = document.createElement('div');
    head.className = 'mfd__group-title';
    head.textContent = 'RACE CONTROL';

    // Penalties outstanding — a plain row, because it is a reading like any
    // other. Its urgency is carried by the group's data-state, not by size. It
    // carries no cursor key: there is nothing to set, so ▲ ▼ walk straight past
    // it rather than stopping on a row where + and − would do nothing.
    var readings = document.createElement('div');
    readings.className = 'mfd__rows';
    rcRows.penalty = makeRow(null);
    setText(rcRows.penalty.label, 'PENALTIES');
    rcRows.penalty.root.setAttribute('data-cat', 'service');
    readings.appendChild(rcRows.penalty.root);

    // SERVE and PIT REQUEST are ordinary ± rows, driven through the SAME
    // server-side cursor as the sim's own rows. That is what makes them
    // reachable from the four bindable controls: scroll to them with ▲ ▼, change
    // them with + −, exactly like FL TIRE.
    rcRows.rowsEl = document.createElement('div');
    rcRows.rowsEl.className = 'mfd__rows';
    rcRows.sig = '';

    // The outcome line. Errors are the point of it: the likeliest failure is
    // "Pit Request" being bound to a wheel button, which the driver can only fix
    // if they are told so in those words.
    rcRows.note = document.createElement('div');
    rcRows.note.className = 'mfd__penalty-note';
    rcRows.note.hidden = true;

    box.appendChild(head);
    box.appendChild(readings);
    box.appendChild(rcRows.rowsEl);
    box.appendChild(rcRows.note);
    rcRows.box = box;
    return box;
  }

  var noteTimer = null;

  function showNote(text, isError) {
    if (!rcRows.note) return;
    rcRows.note.textContent = text;
    rcRows.note.setAttribute('data-error', String(!!isError));
    rcRows.note.hidden = false;
    if (noteTimer) clearTimeout(noteTimer);
    // Errors linger — the driver has to read and act on them. A success is a
    // confirmation and can go.
    noteTimer = setTimeout(function () { rcRows.note.hidden = true; }, isError ? 12000 : 3000);
  }

  /**
   * Render the penalty count and the consequence state. `ctx` supplies both the
   * count and the four-second announce window, so this and the Track Limits
   * widget cannot disagree about either.
   */
  function renderPenalties(frame, ctx) {
    if (!rcRows.box || !ctx || !ctx.penaltyCount) return;
    var tl = frame.player ? frame.player.trackLimits : null;
    var n = ctx.penaltyCount(tl);
    // The KIND when the sim named it, because this row sits directly above the
    // SERVE control the driver is about to set — and setting it to the wrong
    // one is how a drive-through becomes a stop in the box that serves nothing.
    // A bare count when it did not; never a guess.
    var served = ctx.servedFresh(tl);
    // A disqualification shows at any count — the sim leaves the count where it
    // was when the stewards excluded the car, and there is nothing left to serve.
    var dsq = !!(tl && tl.disqualified);
    var text = !tl
      ? '—'
      : served && n === 0 && !dsq
        ? 'SERVED'
        : n > 0 || dsq
          ? ctx.penaltyLabel(tl, n)
          : String(n);
    critText(rcRows.penalty.value, text);
    var state = !tl
      ? 'nodata'
      : served && !dsq
        ? 'served'
        : ctx.consequenceFresh(tl)
          ? 'fresh'
          : n > 0 || dsq
            ? 'standing'
            : 'clean';
    if (rcRows.box.getAttribute('data-state') !== state) {
      rcRows.box.setAttribute('data-state', state);
    }
  }

  function buildBody() {
    mountEl.removeAttribute('data-nodata');
    mountEl.textContent = '';
    // Every section is rebuilt from nothing: a section this body does not draw
    // (the Screens style without a Pit stop page, say) must not keep a ref to
    // nodes from the previous body, or renders would land in detached DOM.
    pit.container = null;
    pit.rowsEl = null;
    aids.container = null;
    aids.rowsEl = null;
    rcRows.box = null;
    rcRows.rowsEl = null;
    rcRows.sig = '';
    lastPitRows = [];
    scr = { strip: null, viewport: null, tabs: {}, pages: {}, renderers: {}, shown: null, sig: '' };
    if (style === 'screens') {
      buildScreensBody();
      return;
    }
    wrapEl = document.createElement('div');
    wrapEl.className = 'mfd__wrap';
    // Race control first: it is the only section reporting something happening
    // TO the driver rather than something they are choosing, and when it has
    // anything to say it outranks the strategy below it.
    wrapEl.appendChild(buildRaceControl());
    if (showPit) wrapEl.appendChild(makeGroup('PIT STRATEGY', pit, 'pit'));
    if (showAids) wrapEl.appendChild(makeGroup('DRIVING AIDS', aids, 'aids'));
    mountEl.appendChild(wrapEl);
    // The body is new, so nothing in it is marked yet — and the cursor may well
    // already be somewhere.
    highlightCursor(false);
  }

  /* ------------------------------ Screens style ---------------------------- */

  /** The pages this instance draws: the server's list, minus `?pit=off`/`?aids=off`. */
  function visibleScreens() {
    var known = window.ApexMfdScreens ? window.ApexMfdScreens.IDS : [];
    var ids = (screenState.screens || []).filter(function (id) {
      if (known.indexOf(id) < 0) return false;
      if (id === 'pit' && !showPit) return false;
      if (id === 'aids' && !showAids) return false;
      return true;
    });
    return ids.length ? ids : ['relative'];
  }

  /** Stop a press on the strip from starting the in-game layer's widget drag. */
  function noDrag(node) {
    ['pointerdown', 'mousedown', 'touchstart'].forEach(function (evt) {
      node.addEventListener(evt, function (e) {
        e.stopPropagation();
      });
    });
  }

  function buildScreensBody() {
    var S = window.ApexMfdScreens;
    var ids = visibleScreens();
    wrapEl = document.createElement('div');
    wrapEl.className = 'mfds';

    // The page strip: every page by name, the one up now lit. A strip rather
    // than bare dots because a viewer (a stream) has to be able to tell what
    // they are looking at, and the driver can click straight to a page.
    var strip = document.createElement('div');
    strip.className = 'mfds__strip';
    strip.setAttribute('role', 'tablist');
    var viewport = document.createElement('div');
    viewport.className = 'mfds__viewport';

    ids.forEach(function (id) {
      var tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'mfds__tab';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('data-screen', id);
      tab.textContent = S.LABELS[id] || id;
      noDrag(tab);
      tab.addEventListener('click', function (e) {
        e.stopPropagation();
        selectScreen(id);
      });
      strip.appendChild(tab);
      scr.tabs[id] = tab;

      var page = document.createElement('div');
      page.className = 'mfds__page';
      page.setAttribute('data-screen', id);
      page.setAttribute('role', 'tabpanel');
      page.hidden = true;
      if (id === 'pit') {
        page.appendChild(buildRaceControl());
        page.appendChild(makeGroup('PIT STRATEGY', pit, 'pit'));
        // No Aids page in the list: the aids ride under the strategy, so a
        // cursor walked into them is still on screen somewhere (the server's
        // screenForCursor makes the same call).
        if (showAids && ids.indexOf('aids') < 0) page.appendChild(makeGroup('DRIVING AIDS', aids, 'aids'));
      } else if (id === 'aids') {
        page.appendChild(makeGroup('DRIVING AIDS', aids, 'aids'));
      } else {
        var make = id === 'relative' ? S.createRelativePage : id === 'tyres' ? S.createTyresPage : S.createEnergyPage;
        var r = make();
        scr.renderers[id] = r;
        page.appendChild(r.el);
      }
      viewport.appendChild(page);
      scr.pages[id] = page;
    });
    if (pit.container) pit.container.querySelector('.mfd__empty').textContent = 'No pit menu — join a session in LMU';
    if (aids.container) aids.container.querySelector('.mfd__empty').textContent = 'No aids yet — join a session in LMU';

    wrapEl.appendChild(strip);
    wrapEl.appendChild(viewport);
    mountEl.appendChild(wrapEl);
    scr.strip = strip;
    scr.viewport = viewport;
    scr.sig = ids.join(',');
    showScreen(screenState.current);
    highlightCursor(false);
  }

  /** Put page `id` up (or the first page, when this instance does not draw it). */
  function showScreen(id) {
    if (!scr.viewport) return;
    var ids = visibleScreens();
    var want = ids.indexOf(id) >= 0 ? id : ids[0];
    if (scr.shown === want) return;
    scr.shown = want;
    ids.forEach(function (k) {
      var on = k === want;
      if (scr.pages[k]) scr.pages[k].hidden = !on;
      if (scr.tabs[k]) {
        if (on) scr.tabs[k].setAttribute('aria-selected', 'true');
        else scr.tabs[k].removeAttribute('aria-selected');
      }
    });
    if (rootEl) rootEl.setAttribute('data-screen', want);
    // Draw the page now rather than on the next frame, so a flick is instant.
    if (scr.renderers[want] && lastFrame) scr.renderers[want].update(lastFrame, octx);
    // A menu page brought up by a pit button: the selected row into view.
    if (want === 'pit' || want === 'aids') highlightCursor(true);
  }

  /** The server's page state, from the cursor poll or a POST reply. */
  function applyScreenState(s) {
    if (!s || !Array.isArray(s.screens)) return;
    var listChanged = s.screens.join(',') !== screenState.screens.join(',');
    screenState = {
      screens: s.screens.slice(),
      home: s.home,
      current: s.current,
      returnSec: s.returnSec,
      updatedAt: s.updatedAt,
    };
    if (style !== 'screens') return;
    if (listChanged || (scr.viewport && visibleScreens().join(',') !== scr.sig)) {
      rebuild();
      return;
    }
    showScreen(s.current);
  }

  /** A click on the page strip: up at once here, then told to the server. */
  function selectScreen(id) {
    // Polls sent before the reply may have reached the server ahead of this
    // POST, so they are ignored (screenSeq moves on again when it lands); the
    // reply itself is the server's word on the page.
    screenSeq++;
    screenState.current = id;
    showScreen(id);
    postJson('/api/mfd/screen', { select: id }).then(function (s) {
      screenSeq++;
      if (s && s.ok !== false) applyScreenState(s);
    });
  }

  /**
   * The pointer moving over a Screens panel holds its page up (the server's
   * return-home clock restarts) — throttled, because pointermove fires per pixel.
   */
  var lastTouch = 0;
  function touchScreen() {
    if (style !== 'screens') return;
    var now = Date.now();
    if (now - lastTouch < 1000) return;
    lastTouch = now;
    postJson('/api/mfd/screen', { touch: true });
  }

  /** The body for the current style, drawn again from the last frame. */
  function rebuild() {
    if (disabled || !mountEl) return;
    wrapEl = null;
    mountEl.removeAttribute('data-nodata');
    if (style !== 'screens' && !(lastFrame && lastFrame.mfd)) {
      showNoData();
    } else {
      buildBody();
    }
    if (lastFrame) update(lastFrame, octx);
  }

  /**
   * Switch style live (the STYLE dropdown → widgetModes.mfd). Classic leaves no
   * attribute behind, so it renders exactly as a build without Screens did.
   */
  function applyStyle(next) {
    var want = next === 'screens' && window.ApexMfdScreens ? 'screens' : 'classic';
    if (want === style) return;
    style = want;
    if (rootEl) {
      if (want === 'screens') rootEl.setAttribute('data-style', 'screens');
      else {
        rootEl.removeAttribute('data-style');
        rootEl.removeAttribute('data-screen');
      }
    }
    // See the header: no auto-fade in the Screens style.
    if (fade) fade.setEnabled(want === 'screens' ? false : fadeSetting);
    rebuild();
  }

  /* --- opacity control — identical contract to widgets/damage.js ----------- */
  function buildOpacityControl(root, params) {
    var apply = function (v) {
      root.style.setProperty("--mfd-op", String(v));
      root.setAttribute("data-transparent", v < 1 ? "true" : "false");
    };
    var stored = null;
    try {
      var raw = localStorage.getItem(OPACITY_KEY);
      if (raw !== null && isFinite(parseFloat(raw))) stored = parseFloat(raw);
    } catch (e) {
      /* private mode — slider still works, just won't persist */
    }
    var fromUrl = parseFloat(params.get("opacity"));
    var initial = isFinite(fromUrl) ? fromUrl : stored !== null ? stored : 1;
    initial = Math.min(1, Math.max(MIN_OPACITY, initial));

    var bar = document.createElement("div");
    bar.className = "mfd__opacity";
    var label = document.createElement("span");
    label.className = "mfd__opacity-label";
    label.textContent = "OPACITY";
    var slider = document.createElement("input");
    slider.className = "mfd__opacity-range";
    slider.type = "range";
    slider.min = String(Math.round(MIN_OPACITY * 100));
    slider.max = "100";
    slider.step = "1";
    slider.value = String(Math.round(initial * 100));
    var readout = document.createElement("span");
    readout.className = "mfd__opacity-val";
    readout.textContent = slider.value + "%";

    slider.addEventListener("input", function () {
      var v = Math.min(1, Math.max(MIN_OPACITY, Number(slider.value) / 100));
      apply(v);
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
    var anchor = document.createElement("div");
    anchor.className = "mfd__opacity-anchor";
    anchor.appendChild(bar);
    root.appendChild(anchor);
    apply(initial);
  }

  /* --------------------------------- init --------------------------------- */

  /** The layouts the widget knows, in WIDGET_MODES order; first is default. */
  var LAYOUTS = ["stack", "row"];

  /**
   * Apply a layout mode to the widget root. Only the non-default mode leaves an
   * attribute behind — the stylesheet's un-attributed rules ARE the default, so
   * 'stack' must render identically to a build that predates layouts.
   */
  function applyLayout(root, mode) {
    if (mode === "row") root.setAttribute("data-layout", "row");
    else root.removeAttribute("data-layout");
  }

  function init(root, ctx) {
    octx = ctx;
    rootEl = root;
    headerMeta = root.querySelector('[data-role="meta"]');
    mountEl = root.querySelector('[data-role="mount"]');

    var params = new URLSearchParams(window.location.search);
    var isOff = function (name) {
      var v = (params.get(name) || "").toLowerCase();
      return v === "off" || v === "0" || v === "false";
    };
    showPit = !isOff("pit");
    showAids = !isOff("aids");

    // Layout: `?layout=row` pins one source (the speedo's `?design=` idiom);
    // otherwise the control panel's DESIGN dropdown drives it live over the
    // modes channel. A typo falls back to the stacked default, never to junk.
    //
    // The style rides the same dropdown ('screens' is its third entry).
    // `?style=` pins it for one source; the VR page is always Classic, because
    // the headset has its own summon-and-hide MFD built on the Classic panel.
    var pinnedLayout = (params.get("layout") || "").toLowerCase();
    var pinnedStyle = (params.get("style") || "").toLowerCase();
    if (!pinnedStyle && isVrPage()) pinnedStyle = "classic";
    if (pinnedStyle === "screens") applyStyle("screens");
    if (pinnedLayout) {
      applyLayout(root, LAYOUTS.indexOf(pinnedLayout) > 0 ? pinnedLayout : LAYOUTS[0]);
    } else if (window.ApexAppearance && window.ApexAppearance.onModes) {
      window.ApexAppearance.onModes(function (modes) {
        var m = (modes && modes.mfd) || LAYOUTS[0];
        applyLayout(root, LAYOUTS.indexOf(m) > 0 ? m : LAYOUTS[0]);
        if (!pinnedStyle) applyStyle(m === "screens" ? "screens" : "classic");
      });
    }

    // Auto-fade: the widget dims to nothing after FADE_AFTER_MS without the
    // driver touching it, and comes back on any cursor move or the pointer
    // arriving. `?fade=on/off` pins one source; otherwise the Settings toggle
    // drives it live. The data attribute only ever means "faded right now" —
    // the stylesheet owns what that looks like, including ignoring it entirely
    // while the layer is in edit mode.
    var fadeMs = parseInt(params.get("fadems"), 10);
    fade = createFadeController({
      // Bounded, so a hand-typed URL can neither flicker it nor keep it forever.
      delayMs: isFinite(fadeMs) ? Math.min(60000, Math.max(1000, fadeMs)) : FADE_AFTER_MS,
      setFaded: function (on) {
        if (on) root.setAttribute("data-mfd-faded", "true");
        else root.removeAttribute("data-mfd-faded");
      },
    });
    var pinnedFade = (params.get("fade") || "").toLowerCase();
    if (pinnedFade) {
      fadeSetting = pinnedFade === "on" || pinnedFade === "1" || pinnedFade === "true";
      fade.setEnabled(fadeSetting && style !== "screens");
    } else if (window.ApexAppearance && window.ApexAppearance.onMfdFade) {
      window.ApexAppearance.onMfdFade(function (on) {
        fadeSetting = !!on;
        fade.setEnabled(fadeSetting && style !== "screens");
      });
    }
    // The pointer holds the widget awake: fading a menu out from under a mouse
    // that is aiming at it turns every third click into a misclick. pointermove
    // rather than only enter/leave, so a mouse RESTING on the widget when the
    // clock arms still reads as presence.
    root.addEventListener("pointerenter", function () {
      if (fade) fade.hover(true);
    });
    root.addEventListener("pointerleave", function () {
      if (fade) fade.hover(false);
    });
    root.addEventListener("pointermove", fadeActivity);
    root.addEventListener("pointermove", touchScreen);

    buildOpacityControl(root, params);

    // Which aids are bound in LMU. Polled slowly (not per frame): it changes
    // only when the driver rebinds or the game starts, and a 30 Hz check for a
    // value that moves twice a session would be pure waste.
    loadAidBinds();
    setInterval(loadAidBinds, 10000);

    // The selected row, on the other hand, moves the instant a bound button is
    // pressed — and the driver pressed it precisely because they are not looking
    // at the screen for long. Polled quickly, and answered from the server's
    // memory rather than from the sim, so this costs almost nothing.
    //
    // Unconditional, unlike the sections: this one poll carries the cursor for
    // every group AND the race-control rows themselves, so skipping it when the
    // pit section is hidden would leave SERVE and PIT REQUEST blank.
    if (!isOff("pit") || !isOff("aids")) {
      loadCursor();
      setInterval(loadCursor, CURSOR_POLL_MS);
    }

    if (!showPit && !showAids) {
      disabled = true;
      mountEl.textContent = "";
      var ph = document.createElement("div");
      ph.className = "placeholder";
      ph.textContent = "Both MFD sections are off (?pit / ?aids)";
      mountEl.appendChild(ph);
      return;
    }
    if (style === "screens") buildBody();
    else showNoData();
  }

  function update(frame, ctx) {
    if (disabled) return;
    octx = ctx;
    lastFrame = frame;
    renderState(frame && frame.mfd ? frame.mfd : null);
    // After renderState, which is what builds the body the penalty box lives in.
    // Driven off `frame.player.trackLimits`, not off the MFD block: the sim's
    // penalty count comes from the scoring buffer and exists even when the
    // garage endpoints that feed the rest of this widget do not.
    renderPenalties(frame, ctx);
    // Screens: only the page that is up is drawn — the others catch up the
    // moment they are shown (showScreen).
    if (style === "screens" && scr.shown && scr.renderers[scr.shown] && frame) {
      scr.renderers[scr.shown].update(frame, ctx);
    }
  }

  /** The VR page draws the Classic MFD whatever the dropdown says (see init). */
  function isVrPage() {
    try {
      return /(^|\/)vr\.html$/i.test(window.location.pathname || "");
    } catch (e) {
      return false;
    }
  }

  /**
   * The pure half, exposed so the fade timing and the layout rule can be
   * exercised headlessly (scripts/test-mfd-ui.js) — the ApexSpeedo bargain.
   */
  window.ApexMfd = {
    FADE_AFTER_MS: FADE_AFTER_MS,
    LAYOUTS: LAYOUTS,
    /** The STYLE dropdown's values, in order: the two Classic layouts, then Screens. */
    STYLES: ["stack", "row", "screens"],
    createFadeController: createFadeController,
    applyLayout: applyLayout,
    /**
     * Show / hide the live widget — the headset's MFD hotkey, called by the app
     * (electron/vr/index.js) on the offscreen VR page. Null before init.
     */
    toggleShown: function () {
      return fade ? fade.toggle() : null;
    },
  };

  window.ApexOverlay.registerWidget("mfd", {
    // The MFD changes on driver input rather than per frame, but when it does the
    // driver is waiting on it — so the render throttle stays well under the
    // provider's pit-menu poll instead of adding a quarter-second on top of it.
    throttleMs: 100,
    init: init,
    update: update,
  });
})();
