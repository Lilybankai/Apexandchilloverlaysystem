/**
 * electron/actions.js — the named-action registry.
 * -----------------------------------------------------------------------------
 * One table of things the operator can trigger, so every input source binds to
 * the same vocabulary: a keyboard key or Stream Deck button (via globalShortcut),
 * a wheel button (via the DirectInput reader), or a click on the MFD widget.
 * Nothing else in the app should know how an action is invoked, and the input
 * layers should not know what an action does.
 *
 * ## Two kinds of action
 *   - `pulse` — fires once (toggle the overlay, request a pit stop).
 *   - `delta` — takes a direction, ±1 (brake bias, TC, opacity). Encoders map
 *     onto these naturally: one detent = one call with the sign of the turn.
 *
 * ## Where the work happens
 * The telemetry server runs **in-process** in Electron main, so actions call the
 * compiled modules directly rather than looping back through HTTP. Pit strategy
 * goes over LMU's REST API (needs neither window focus nor a visible MFD);
 * driving aids go through keystroke injection, using the scancodes read out of
 * LMU's own `keyboard.json` (see server/lmuKeybinds) and guarded so a key can
 * only ever land in the sim.
 *
 * Everything degrades: if `dist/` is not built, or koffi is missing, or LMU is
 * not installed, the affected actions simply do not register and the rest work.
 */

'use strict';

const path = require('node:path');
const { ENGINEER_SIMS } = require('./sim-gates');

/** Requires a compiled module from dist/, or null when unavailable. */
function tryRequire(rel) {
  try {
    return require(path.join(__dirname, '..', 'dist', rel));
  } catch (err) {
    return null;
  }
}

/**
 * Builds the action table.
 *
 * @param {object} deps Wiring supplied by main.js. Every one is optional; an
 *   action whose dependency is missing is left out of the registry rather than
 *   registered as something that throws when triggered.
 * @param {() => object} deps.loadSettings
 * @param {(partial: object) => void} deps.applySettings  persist + push a change
 * @param {() => void} [deps.cycleIngame]
 * @param {() => object} [deps.showOverlays]  and hideOverlays: { ok, error? }
 * @param {() => void} [deps.toggleIngameInteract]
 * @param {() => boolean} [deps.refreshOverlays]
 * @param {() => void} [deps.resetLayout]
 * @param {(widgetId: string) => void} [deps.cycleWidgetMode]
 * @param {() => Promise<object>} [deps.toggleVrMfd]
 * @param {() => Promise<object>} [deps.confirmPitCall]  confirm the newest call from a phone
 * @param {() => string} [deps.getActiveSim]  'lmu' | 'iracing' | 'r3e'; absent = LMU
 * @returns {{ list: () => object[], get: (id: string) => object|undefined,
 *            run: (id: string, dir?: number) => Promise<object> }}
 */
function createActions(deps = {}) {
  const keySenderMod = tryRequire('server/keySender.js');
  const keybindsMod = tryRequire('server/lmuKeybinds.js');
  const mfdMod = tryRequire('telemetry/mfdControl.js');
  const cursorMod = tryRequire('server/pitCursor.js');
  // The overlay-owned SERVE/PIT REQUEST rows. Required so the stop-and-go button
  // below can tell the SERVE row what it just did — the server runs in-process
  // here, so this is the same module state the MFD widget polls.
  const raceRowsMod = tryRequire('server/raceControlRows.js');
  // The Screens-style MFD's page (server/mfdScreens). Same module instance the
  // widgets poll, so a press here flicks every surface at once.
  const screensMod = tryRequire('server/mfdScreens.js');
  // iRacing's side of the four pit-menu buttons: which row of the iRacing Pit
  // panel the ± is aimed at (server/irPitCursor). Same module instance the
  // server stamps frames from.
  const irCursorMod = tryRequire('server/irPitCursor.js');

  /** The sim the app is in right now. Anything but a plain string means LMU. */
  const activeSim = () => {
    const s = deps.getActiveSim ? deps.getActiveSim() : 'lmu';
    return typeof s === 'string' ? s : 'lmu';
  };

  /** One KeySender for the process; it holds no per-press state. */
  const keys = keySenderMod ? new keySenderMod.KeySender({ verbose: false }) : null;

  /**
   * LMU's binds, re-read on demand rather than cached: LMU rewrites
   * keyboard.json when it exits, so a cached map goes stale the moment the
   * driver rebinds anything.
   */
  const readBinds = () => (keybindsMod ? keybindsMod.readLmuKeybinds() : null);

  let mfdController = null;
  function controller() {
    if (!mfdMod) return null;
    if (!mfdController) {
      const settings = deps.loadSettings ? deps.loadSettings() : {};
      mfdController = new mfdMod.MfdController({
        lmuApiPort: settings.lmuApiPort || 6397,
        verbose: false,
      });
    }
    return mfdController;
  }

  /** @type {Map<string, object>} */
  const registry = new Map();

  /**
   * `sims` (optional) names the sims an action exists for; absent = every sim.
   * Everything in 'Pit strategy' drives LMU's own pit menu over its REST API
   * or presses LMU's keys, so that group is LMU-only without each entry
   * having to say so. The race engineer runs in LMU and iRacing mode
   * (2026-11-10); a callout with no iRacing answer says so itself (`sims`).
   * main.js filters the Bindings list and the registered hotkeys on it.
   * The 'Engineer' group defaults to the sims the engineer runs on
   * (sim-gates.js ENGINEER_SIMS — RaceRoom too since 2026-12-08), so no engineer button
   * is offered where the engineer can never answer it.
   */
  const LMU_GROUPS = ['Pit strategy'];
  const ENGINEER_GROUPS = ['Engineer'];
  function define(action) {
    const sims =
      action.sims ||
      (LMU_GROUPS.includes(action.group)
        ? ['lmu']
        : ENGINEER_GROUPS.includes(action.group)
          ? [...ENGINEER_SIMS]
          : undefined);
    registry.set(action.id, sims ? { ...action, sims } : action);
  }

  /* ---------------------------------------------------------------- */
  /*  Race engineer                                                     */
  /* ---------------------------------------------------------------- */

  if (deps.engineerAsk) {
    define({
      id: 'engineer.ask',
      // "push-to-talk" in the label because that is what the driver is looking
      // for in the bindings list — the action name alone reads as a chat thing.
      label: 'Ask the race engineer (push-to-talk)',
      group: 'Engineer',
      kind: 'pulse',
      run: async () => deps.engineerAsk(),
    });
  }

  // On-demand callouts: one press, one line, no microphone. The catalog lives
  // next to the phrase list in engineer.js so a new bindable intent cannot
  // drift from the recognizer. A missing speak hook leaves the rows out
  // rather than registering buttons that throw.
  if (deps.engineerSpeak) {
    let callouts = [];
    try {
      callouts = require('./engineer').ENGINEER_CALLOUTS || [];
    } catch {
      callouts = [];
    }
    for (const c of callouts) {
      if (!c || !c.intent || !c.label) continue;
      define({
        id: `engineer.call.${c.intent}`,
        label: c.label,
        group: 'Engineer',
        kind: 'pulse',
        ...(Array.isArray(c.sims) ? { sims: c.sims } : {}),
        run: async () => deps.engineerSpeak(c.intent),
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Overlay actions — no game involvement, always available          */
  /* ---------------------------------------------------------------- */

  if (deps.cycleIngame) {
    define({
      id: 'overlay.toggle',
      // One key, three states: Show → Off → Edit layout → Show. Named for what
      // it does rather than left as "Show / hide" — someone rebinding this needs
      // to know edit mode is on the same key before they land in it mid-session.
      label: 'Show / hide / edit overlay',
      group: 'Overlay',
      kind: 'pulse',
      run: async () => {
        deps.cycleIngame();
        return { ok: true };
      },
    });
  }

  // One way each, for a button that must do what it says whatever the layer is
  // doing now: the phone's button board, or a Stream Deck with a key for each.
  if (deps.showOverlays && deps.hideOverlays) {
    for (const [id, label, run] of [
      ['overlay.show', 'Show overlay', deps.showOverlays],
      ['overlay.hide', 'Hide overlay', deps.hideOverlays],
    ]) {
      define({ id, label, group: 'Overlay', kind: 'pulse', run: async () => run() });
    }
  }

  if (deps.toggleIngameInteract) {
    define({
      id: 'overlay.interact',
      label: 'Toggle interact mode',
      group: 'Overlay',
      kind: 'pulse',
      run: async () => {
        deps.toggleIngameInteract();
        return { ok: true };
      },
    });
  }

  if (deps.refreshOverlays) {
    define({
      id: 'overlay.refresh',
      // Stop/Start for the in-game layer alone: a new window and renderer, the
      // server and feed untouched, layout and edit state kept. Most useful on a
      // Stream Deck or a button box — it is the "kick it" for a frozen layer
      // that the automatic recovery (electron/layer-watch.js) has not caught.
      label: 'Refresh overlays',
      group: 'Overlay',
      kind: 'pulse',
      run: async () => {
        if (!deps.refreshOverlays()) return { ok: false, error: 'the in-game overlay is not running' };
        return { ok: true };
      },
    });
  }

  if (deps.resetLayout) {
    define({
      id: 'overlay.resetLayout',
      label: 'Reset widget layout',
      group: 'Overlay',
      kind: 'pulse',
      run: async () => {
        deps.resetLayout();
        return { ok: true };
      },
    });
  }

  if (deps.loadSettings && deps.applySettings) {
    define({
      id: 'overlay.background',
      label: 'Widget background opacity',
      group: 'Overlay',
      kind: 'delta',
      /** One detent = 5%, so a full encoder sweep covers the range sensibly. */
      run: async (dir) => {
        const current = deps.loadSettings().panelOpacity;
        const next = Math.max(0, Math.min(100, current + (dir < 0 ? -5 : 5)));
        if (next !== current) deps.applySettings({ panelOpacity: next });
        return { ok: true, value: next };
      },
    });
  }

  if (deps.toggleVrMfd) {
    define({
      id: 'vr.mfd',
      // Bound from the VR tab as well as the Bindings list. Only the summon
      // needs a binding: once it is up, the MFD's own ▲ ▼ + − buttons drive
      // it in the headset exactly as they do on screen.
      label: 'Show / hide the MFD in the VR headset',
      group: 'VR',
      // The MFD is LMU's pit menu.
      sims: ['lmu'],
      kind: 'pulse',
      run: async () => deps.toggleVrMfd(),
    });
  }

  if (deps.confirmPitCall) {
    define({
      id: 'companion.confirmPit',
      label: 'Confirm pit call (from a phone)',
      group: 'Pit wall',
      kind: 'pulse',
      // Answers the person who asked, and nothing else: no key is pressed and
      // the pit menu is not touched. The notice says so.
      run: async () => {
        const res = await deps.confirmPitCall();
        if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'failed' };
        return { ok: true, notice: `Confirmed: ${res.line}. Set the pit menu yourself.` };
      },
    });
  }

  if (deps.rescanWheels) {
    define({
      id: 'wheel.rescan',
      // What the Scan button on the bindings page does, bindable. On the wheel
      // that actually lost its connection this can never fire — its presses no
      // longer arrive — so it earns its keep on a keyboard key, a Stream Deck,
      // or a second device (button box), and as an instant "kick it" that beats
      // waiting out the automatic watchdog.
      label: 'Reconnect wheel (rescan devices)',
      group: 'Wheel',
      kind: 'pulse',
      run: async () => {
        const names = await deps.rescanWheels();
        if (!names.length) {
          return { ok: false, error: 'no controllers found — check USB and base power' };
        }
        return { ok: true, notice: `Wheel reconnected — ${names.join(', ')}` };
      },
    });
  }

  if (deps.cycleWidgetMode) {
    // Bring the iRacing Pit panel up anywhere, or put it back to showing only
    // on pit road. Not a pit command: it needs no setting and sends nothing.
    define({
      id: 'irpit.toggle',
      label: 'Show / hide iRacing Pit panel',
      group: 'iRacing pit',
      kind: 'pulse',
      sims: ['iracing'],
      run: async () => {
        deps.cycleWidgetMode('irpit');
        return { ok: true };
      },
    });
    // The same for RaceRoom's read-only pit panel.
    define({
      id: 'r3epit.toggle',
      label: 'Show / hide RaceRoom Pit panel',
      group: 'RaceRoom pit',
      kind: 'pulse',
      sims: ['r3e'],
      run: async () => {
        deps.cycleWidgetMode('r3epit');
        return { ok: true };
      },
    });
    define({
      id: 'widget.tyres.mode',
      label: 'Tyre readout (temp / surface / tread / map)',
      group: 'Widgets',
      kind: 'pulse',
      run: async () => {
        deps.cycleWidgetMode('tyres');
        return { ok: true };
      },
    });
  }

  // The Classic dash's rev counter readouts: laps left + tyre temps, or % left
  // (fuel, and energy on a car that has it) + tyre life. One setting, held in
  // settings.speedoClassic.info and carried to every surface on the appearance
  // channel (in-game layer, OBS, VR), so one wheel press flips every Classic
  // dash at once and the choice survives a restart. Defined straight after
  // the tyre readout so the two share the 'Widgets' heading in Bindings.
  if (deps.loadSettings && deps.applySettings) {
    define({
      id: 'dash.infoToggle',
      label: 'Classic dash: switch laps/temps ⇄ % left/tyre life',
      group: 'Widgets',
      kind: 'pulse',
      run: async () => {
        const s = deps.loadSettings() || {};
        const cur = s.speedoClassic && typeof s.speedoClassic === 'object' ? s.speedoClassic : {};
        const info = cur.info === 'pct' ? 'laps' : 'pct';
        deps.applySettings({ speedoClassic: { ...cur, info } });
        // The dash is its own feedback. Only say something when the app's
        // speedo is not on the Classic style (an OBS source can still pin
        // ?design=classic, so this switches anyway rather than refusing).
        const classic = (s.widgetModes || {}).speedo === 'classic';
        return classic
          ? { ok: true, info }
          : { ok: true, info, notice: `Classic dash: ${info === 'pct' ? '% left · tyre life' : 'laps left · tyre temps'}` };
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Driving aids — deliberately NOT bindable actions                 */
  /* ---------------------------------------------------------------- */

  /*
   * There used to be one delta action per aid (`aid.tc`, `aid.abs`, …), each
   * pressing LMU's own key. They are gone, and their absence is the fix for a
   * real bug rather than a tidy-up.
   *
   * Two bindings on one button. A driver binds a wheel encoder to `pit.valueInc`
   * — the ± of the four MFD controls — and, at some earlier point, the same
   * button to `aid.tc`. Nothing stops that: the two live in different groups and
   * a wheel button is not consumed, so both fire on every press. The result is
   * traction control creeping up and down whenever a pit value is changed, from
   * a control the driver has long since stopped thinking about. It looked for
   * all the world like the overlay misreading TC.
   *
   * They are also redundant now. The MFD cursor walks the aid rows along with
   * everything else (see server/pitCursor), so ▲ ▼ + − reach every aid without
   * a binding of their own — which is the whole point of having four buttons
   * instead of twenty.
   */

  /* ---------------------------------------------------------------- */
  /*  Pit strategy — REST, independent of focus and of the MFD page    */
  /* ---------------------------------------------------------------- */

  if (mfdMod) {
    define({
      id: 'pit.fuelRatio',
      label: 'Fuel ratio',
      group: 'Pit strategy',
      kind: 'delta',
      run: async (dir) => {
        const c = controller();
        if (!c) return { ok: false, error: 'pit control unavailable' };
        return c.setPitRow({ name: 'FUEL RATIO:' }, { delta: dir < 0 ? -1 : 1 });
      },
    });

    define({
      id: 'pit.virtualEnergy',
      label: 'Virtual energy',
      group: 'Pit strategy',
      kind: 'delta',
      run: async (dir) => {
        const c = controller();
        if (!c) return { ok: false, error: 'pit control unavailable' };
        return c.setPitRow({ name: 'VIRTUAL ENERGY:' }, { delta: dir < 0 ? -1 : 1 });
      },
    });

    // Both rows to full in one press: the answer that always gets the car to the
    // end of the stint. See MfdController.restorePitFuel.
    define({
      id: 'pit.fuelFull',
      label: 'Fill up (energy and fuel to full)',
      group: 'Pit strategy',
      kind: 'pulse',
      run: async () => {
        const c = controller();
        if (!c) return { ok: false, error: 'pit control unavailable' };
        return c.restorePitFuel();
      },
    });

    // The whole tyre decision on one control: a step here moves all four
    // corners together, so "put the wets on" is one button rather than four
    // rows of scrolling. See MfdController.setTyreCompound.
    define({
      id: 'pit.tyreCompound',
      label: 'Tyre compound (all four)',
      group: 'Pit strategy',
      kind: 'delta',
      run: async (dir) => {
        const c = controller();
        if (!c) return { ok: false, error: 'pit control unavailable' };
        return c.setTyreCompound({ delta: dir < 0 ? -1 : 1 });
      },
    });

    // Serving a stop-and-go, in the only two steps that can be automated:
    // strip the stop back to no service, then ask for the stop.
    define({
      id: 'pit.clearService',
      label: 'Clear pit service (stop/go)',
      group: 'Pit strategy',
      kind: 'pulse',
      run: async () => {
        const c = controller();
        if (!c) return { ok: false, error: 'pit control unavailable' };
        return c.clearPitService();
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /*  Pit request — a keystroke, because LMU exposes no REST route     */
  /* ---------------------------------------------------------------- */

  if (keys && keys.available) {
    define({
      id: 'pit.request',
      label: 'Request pit stop',
      group: 'Pit strategy',
      kind: 'pulse',
      /**
       * Re-reads the binds each press, like the aid actions: LMU rewrites
       * keyboard.json on exit, so a cached key goes stale after a rebind. Fails
       * with the fix rather than a shrug when "Pit Request" is only on a wheel
       * button, which is where most drivers have it.
       */
      run: async () => {
        const fresh = readBinds();
        const key = fresh && fresh.pit && fresh.pit.pitRequest;
        const canPress = !!key && fresh.keyboardSchemeActive;

        if (canPress) {
          const pressed = await keys.pressScan(key);
          if (pressed.ok && raceRowsMod && raceRowsMod.notePitRequestPressed) {
            // Flip the PIT REQUEST row's intent so the MFD widget shows the
            // press. No notice: the racecontrol widget shows PIT REQUESTED /
            // CANCELLED from the sim's own flag, which is the confirmation —
            // a pop-up on top of it would say everything twice.
            raceRowsMod.notePitRequestPressed();
          }
          return pressed;
        }

        // No key to press — but that is not yet a failure. The same physical
        // button is very often ALSO bound inside LMU, in which case the game
        // just booked the stop itself and this action merely rode along. The
        // PIT REQUEST row reads the sim now, so wait a beat and look: if the
        // sim's flag moved, the driver got exactly what they pressed for, and
        // a red error over a working button is a false alarm that teaches
        // them to ignore real ones.
        if (
          raceRowsMod &&
          raceRowsMod.isPitRequestLive &&
          raceRowsMod.isPitRequestLive() &&
          raceRowsMod.getPitRequestState
        ) {
          const before = raceRowsMod.getPitRequestState();
          await new Promise((r) => setTimeout(r, 900));
          const after = raceRowsMod.getPitRequestState();
          // Confirmed by the sim — and the racecontrol widget is already
          // showing PIT REQUESTED / CANCELLED from the same flag, so there is
          // nothing left for a pop-up to add.
          if (after !== before) return { ok: true };
        }

        return {
          ok: false,
          error: key
            ? 'LMU has its keyboard scheme disabled'
            : '"Pit Request" is not bound to a KEY in LMU — bind it under ' +
              'Controls → Keyboard (a wheel button cannot be pressed from here).',
        };
      },
    });

    // The two halves as one button, in the order they have to happen: clearing
    // the menu AFTER requesting would leave a stop already booked with service
    // on it, which is the exact mistake this exists to prevent.
    if (mfdMod) {
      define({
        id: 'pit.serveStopGo',
        label: 'Serve stop/go (clear service + request pit)',
        group: 'Pit strategy',
        kind: 'pulse',
        run: async () => {
          const c = controller();
          if (!c) return { ok: false, error: 'pit control unavailable' };
          const cleared = await c.clearPitService();
          if (!cleared.ok) return cleared;
          // The service is stripped from here on, whatever the key does next, so
          // the SERVE row has to know: it is what flashes an emptied fuel row on
          // the MFD widget, and what refills it if the driver changes their mind
          // and scrolls that row back to OFF.
          const armed = (requested) => {
            if (raceRowsMod && raceRowsMod.noteServeArmed) raceRowsMod.noteServeArmed(requested);
          };
          const fresh = readBinds();
          const key = fresh && fresh.pit && fresh.pit.pitRequest;
          if (!key) {
            // The menu IS clear, which is most of the value — say so rather
            // than reporting a flat failure the driver would act on twice.
            armed(false);
            return {
              ok: false,
              error:
                'Service cleared, but "Pit Request" is not bound to a key in LMU — ' +
                'request the stop yourself.',
              cleared: cleared.cleared,
            };
          }
          const pressed = await keys.pressScan(key);
          armed(pressed.ok === true);
          return pressed.ok
            ? {
                ...pressed,
                cleared: cleared.cleared,
                notice: 'Stop/go armed — service cleared, stop requested',
              }
            : pressed;
        },
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Pit menu cursor — the whole menu from four buttons               */
  /* ---------------------------------------------------------------- */

  // The named pit actions above each own one row, which does not scale: the menu
  // runs to ~20 rows and nobody is binding twenty pairs of buttons. These four
  // are the in-game MFD's own idiom instead — scroll to FL TIRE, press +, get a
  // new medium — except that they go over REST, so the sim's MFD never has to be
  // on screen and the sim does not even have to be the focused window.
  //
  // Four PULSE actions rather than two `delta` ones on purpose: a delta action
  // gets both directions from a wheel encoder but only ONE global hotkey (see
  // applyBindings in main.js), and these must be bindable from a keyboard or a
  // Stream Deck too — which is most of the point of having them.
  //
  // ONE set for both sims (2026-12-21): in iRacing mode the same four walk the
  // iRacing Pit panel instead (server/irPitCursor), so a driver binds ▲ ▼ + −
  // once and they follow the sim. They carry `sims` for both; everything else
  // in 'Pit strategy' stays LMU-only.
  const lmuCursor = !!(mfdMod && cursorMod);
  if (lmuCursor || irCursorMod) {
    const cursorSims = [...(lmuCursor ? ['lmu'] : []), ...(irCursorMod ? ['iracing'] : [])];
    const cursorAction = (id, label, irKind, irDir, run) =>
      define({
        id,
        label,
        group: 'Pit strategy',
        kind: 'pulse',
        sims: cursorSims,
        run: async () => {
          if (irCursorMod && activeSim() === 'iracing') return irCursorMod.irPitCursorPress(irKind, irDir);
          if (!lmuCursor) return { ok: false, error: 'pit control unavailable' };
          return run();
        },
      });

    // In the Screens style, a press while another page is up only brings the
    // pit page forward (LMU's own MFD does the same): the driver sees the row
    // before the next press changes it — and for + and −, usually a rotary
    // encoder, the whole spin is the reveal, not just its first pulse. After a
    // MOVE that went through, the page follows the cursor (▼ off the last pit
    // row turns to the aids); + and − never turn the page. All of it is a
    // no-op in the Classic style (server/mfdScreens).
    //
    // The presses are not awaited by the caller (main.js fires each wheel
    // edge on its own), so a fast spin arrives as overlapping calls;
    // server/pitCursor queues them in order and merges a burst into one write.
    const withController = (kind, fn) => async () => {
      const c = controller();
      if (!c) return { ok: false, error: 'pit control unavailable' };
      if (screensMod && screensMod.revealForPress(kind)) return { ok: true, revealed: true };
      const result = await fn(c);
      if (screensMod && kind === 'move') screensMod.followCursor();
      return result;
    };

    cursorAction(
      'pit.rowUp',
      'Pit menu ▲ (previous row)',
      'move',
      -1,
      withController('move', (c) => cursorMod.moveCursorLive(-1, c)),
    );
    cursorAction(
      'pit.rowDown',
      'Pit menu ▼ (next row)',
      'move',
      1,
      withController('move', (c) => cursorMod.moveCursorLive(1, c)),
    );
    cursorAction(
      'pit.valueInc',
      'Pit menu + (raise selected value)',
      'value',
      1,
      withController('value', (c) => cursorMod.stepSelected(1, c)),
    );
    cursorAction(
      'pit.valueDec',
      'Pit menu − (lower selected value)',
      'value',
      -1,
      withController('value', (c) => cursorMod.stepSelected(-1, c)),
    );
  }

  /* ---------------------------------------------------------------- */
  /*  MFD screens — flick the Screens-style MFD between its pages      */
  /* ---------------------------------------------------------------- */

  // Pulse, not delta, for the reason the four cursor actions above are: they
  // must be bindable to a keyboard key and a Stream Deck button, and a delta
  // action only gets one global hotkey. In 'Pit strategy' so they sit beside
  // the buttons they work with in the Bindings list and are LMU-only with them.
  if (screensMod) {
    const screenAction = (id, label, dir) =>
      define({
        id,
        label,
        group: 'Pit strategy',
        kind: 'pulse',
        run: async () => {
          // With no Screens-style MFD on any surface there is no page to turn;
          // say so, rather than turning an invisible one and leaving the
          // driver wondering why the button does nothing.
          if (!screensMod.screensActive()) {
            return {
              ok: false,
              error: 'The MFD is not showing in the Screens style — choose it under the MFD Control widget\'s Style',
            };
          }
          const s = screensMod.stepMfdScreen(dir);
          return { ok: true, screen: s.current };
        },
      });
    screenAction('mfd.screenNext', 'MFD next screen', 1);
    screenAction('mfd.screenPrev', 'MFD previous screen', -1);
  }

  /* ---------------------------------------------------------------- */
  /*  iRacing pit — irsdk broadcast pit commands (beta, default OFF)  */
  /* ---------------------------------------------------------------- */

  // Same module instance the server uses (it runs in-process), so these go
  // through the one gate: nothing is sent unless Settings → "iRacing pit
  // commands (beta)" is on and the driver is in an iRacing car. A press with
  // the setting off answers with the reason rather than doing nothing.
  const irPitMod = tryRequire('server/irPitControl.js');
  if (irPitMod) {
    const irPit = (id, label, kind, intentFor) =>
      define({
        id,
        label,
        group: 'iRacing pit',
        kind,
        sims: ['iracing'],
        run: async (dir) => irPitMod.runPitIntent(intentFor(dir)),
      });
    irPit('irpit.fuel', 'Fuel to add (± 1 L)', 'delta', (dir) => ({ kind: 'fuelDelta', litres: dir < 0 ? -1 : 1 }));
    irPit('irpit.fuelToFinish', 'Fuel to finish', 'pulse', () => ({ kind: 'fuelToFinish' }));
    irPit('irpit.tyresAll', 'Change all four tyres', 'pulse', () => ({ kind: 'tyres', set: 'all' }));
    irPit('irpit.tyresNone', 'No tyre change', 'pulse', () => ({ kind: 'tyres', set: 'none' }));
    irPit('irpit.fastRepair', 'Fast repair on / off', 'pulse', () => ({ kind: 'fastRepair' }));
    irPit('irpit.tearoff', 'Tear-off on / off', 'pulse', () => ({ kind: 'tearoff' }));
    irPit('irpit.clear', 'Clear all pit service', 'pulse', () => ({ kind: 'clear' }));
    // Dry ⇄ wet (or whatever the car carries). Answers "this car has one tyre
    // compound" where there is nothing to choose.
    irPit('irpit.compound', 'Tyre compound for the stop (next / previous)', 'delta', (dir) => ({
      kind: 'compound',
      delta: dir < 0 ? -1 : 1,
    }));
    // Each tyre on its own, and the cold pressures — one press = one step
    // (about 1 psi), the same step as the panel's ± buttons.
    for (const [corner, name] of [['lf', 'left front'], ['rf', 'right front'], ['lr', 'left rear'], ['rr', 'right rear']]) {
      irPit(`irpit.tyre.${corner}`, `Change ${name} tyre on / off`, 'pulse', () => ({ kind: 'tyre', corner }));
    }
    irPit('irpit.pressure.all', 'Tyre pressures, all four (± 1 psi)', 'delta', (dir) => ({
      kind: 'pressure',
      corner: 'all',
      deltaKpa: dir < 0 ? -7 : 7,
    }));
    for (const [corner, name] of [['lf', 'Left front'], ['rf', 'Right front'], ['lr', 'Left rear'], ['rr', 'Right rear']]) {
      irPit(`irpit.pressure.${corner}`, `${name} pressure (± 1 psi)`, 'delta', (dir) => ({
        kind: 'pressure',
        corner,
        deltaKpa: dir < 0 ? -7 : 7,
      }));
    }
  }

  return {
    /** Every registered action, as plain data for the bindings UI. */
    list: () =>
      [...registry.values()].map((a) => ({
        id: a.id,
        label: a.label,
        group: a.group,
        kind: a.kind,
        ...(a.sims ? { sims: a.sims } : {}),
      })),

    get: (id) => registry.get(id),

    /**
     * Runs an action by id. `dir` is the ±1 for `delta` actions and ignored by
     * `pulse` ones. Never throws — a failing action returns `{ok:false,error}`
     * so a bad binding cannot take down the input loop.
     */
    run: async (id, dir = 1) => {
      const action = registry.get(id);
      if (!action) return { ok: false, error: `unknown action: ${id}` };
      try {
        return (await action.run(dir)) || { ok: true };
      } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
      }
    },
  };
}

module.exports = { createActions };
