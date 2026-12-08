/**
 * wheel-panel.js — the Wheel tab (docs/wheel-contract.md §7).
 * -----------------------------------------------------------------------------
 * A thin renderer over `window.apex.wheel` (contract §6): one state object in
 * (`getState()` on arrival, `onState` pushes after that, status at up to
 * 10 Hz), and `set` / `command` / `setEnabled` out. MyFFB owns every setting;
 * this page stores nothing but two ticks the app cannot see for itself
 * (steering bound in the game, rotation confirmed), kept in localStorage.
 *
 * The decisions live in wheel-logic.js so the test can reach them; this file
 * only paints. Three rules it keeps:
 *
 *   - Zero cost when hidden. The router calls shown()/hidden(); the 10 Hz
 *     subscription exists only while the tab is open. On the launch that opens
 *     straight onto Wheel the router's first call runs before this file is
 *     parsed, so init() checks the view itself (stint-review-tab trap 1).
 *   - Never fight the hand. A slider being dragged, or written in the last
 *     moments, is not moved by a settings push; writes are throttled so a drag
 *     is a handful of `set`s, not one per pixel.
 *   - Never throw. No bridge, an old bridge, a state with half its fields
 *     missing: each one paints something sensible.
 *
 * No hex colour literals here: test-panel-parity.js reads a quoted hash-word as an id.
 */

(function () {
  'use strict';

  const L = window.APEX_WHEEL_LOGIC;
  const view = document.querySelector('[data-view="wheel"]');
  if (!view || !L) return;

  const $ = (sel) => document.querySelector(sel);
  const api = window.apex && window.apex.wheel;

  const VJOY_URL = 'https://github.com/BrunnerInnovation/vJoy/releases';
  const FLAG_KEY = 'apex.wheel.setup';
  const THROTTLE_MS = 80;
  // A slider written this recently is the driver's, not the push's.
  const HANDS_OFF_MS = 900;
  // MyFFB pushes for 0.4 s and answers within 3 s even when its engine
  // stalls; main gives up at 4.5 s. This is the last fence, for a main or a
  // MyFFB that never answers: a calibration ALWAYS ends.
  const CALIBRATE_TIMEOUT_MS = 6000;

  const el = {
    unavail: $('#wh-unavail'),
    unavailText: $('#wh-unavail-text'),
    body: $('#wh-body'),
    toggle: $('#wh-toggle'),
    chip: $('#wh-chip'),
    line: $('#wh-line'),
    banner: $('#wh-banner'),
    bannerText: $('#wh-banner-text'),
    retry: $('#wh-retry'),
    learn: $('#wh-learn'),
    learnFill: $('#wh-learn-fill'),
    learnPct: $('#wh-learn-pct'),
    game: $('#wh-game'),
    wheel: $('#wh-wheel'),
    vjoy: $('#wh-vjoy'),
    rot: $('#wh-rot'),
    facts: $('#wh-facts'),
    meter: $('#wh-meter-row'),
    meterFill: $('#wh-meter-fill'),
    meterValue: $('#wh-meter-value'),
    clip: $('#wh-clip'),
    setup: $('#wh-setup'),
    setupOpen: $('#wh-setup-open'),
    setupHide: $('#wh-setup-hide'),
    setupCount: $('#wh-setup-count'),
    gate: $('#wh-gate'),
    wheelSelect: $('#wh-wheel-select'),
    wheelDesc: $('#wh-wheel-desc'),
    wheelsRefresh: $('#wh-wheels-refresh'),
    vjoyDesc: $('#wh-vjoy-desc'),
    vjoyGet: $('#wh-vjoy-get'),
    reconnect: $('#wh-reconnect'),
    bindTitle: $('#wh-bind-title'),
    bindRot: $('#wh-bind-rot'),
    bindDone: $('#wh-bind-done'),
    calibrate: $('#wh-calibrate'),
    calibResult: $('#wh-calib-result'),
    rotation: $('#wh-rotation'),
    rotationValue: $('#wh-rotation-value'),
    rotationDone: $('#wh-rotation-done'),
    settings: $('#wh-settings'),
    offnote: $('#wh-offnote'),
    feelGrid: $('#wh-feel-grid'),
    realGrid: $('#wh-real-grid'),
    realIr: $('#wh-real-ir'),
    autoCar: $('#wh-auto-car'),
    autoList: $('#wh-auto-list'),
    forget: $('#wh-forget'),
    advGrid: $('#wh-adv-grid'),
    advToggles: $('#wh-adv-toggles'),
    testPulse: $('#wh-test-pulse'),
    testHint: $('#wh-test-hint'),
    record: $('#wh-record'),
    recordStatus: $('#wh-record-status'),
    lmuCheck: $('#wh-lmu-check'),
    lmuList: $('#wh-lmu-list'),
    lmuRecheck: $('#wh-lmu-recheck'),
    profLine: $('#wh-prof-line'),
    profCurrent: $('#wh-prof-current'),
    profSelect: $('#wh-prof-select'),
    profGame: $('#wh-prof-game'),
    profRename: $('#wh-prof-rename'),
    profDelete: $('#wh-prof-delete'),
    profNew: $('#wh-prof-new'),
    profName: $('#wh-prof-name'),
    profNewGame: $('#wh-prof-newgame'),
    profSave: $('#wh-prof-save'),
    profCancel: $('#wh-prof-cancel'),
    profMsg: $('#wh-prof-msg'),
  };

  /* ---- small helpers ----------------------------------------------------- */

  function setText(node, text) {
    if (node && node.textContent !== text) node.textContent = text;
  }

  function panelSim() {
    const root = document.documentElement;
    const s = root && root.dataset ? root.dataset.sim : undefined;
    return s === 'iracing' || s === 'r3e' ? s : 'lmu';
  }

  function note(slug) {
    try {
      window.APEX_FEATURE_CATALOG?.note(slug);
    } catch {
      /* usage counting is never worth a throw */
    }
  }

  function call(fn) {
    try {
      const p = fn();
      if (p && typeof p.catch === 'function') p.catch(() => {});
      return p;
    } catch {
      return null;
    }
  }

  function readFlags() {
    try {
      const raw = JSON.parse(localStorage.getItem(FLAG_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  function writeFlag(name, on) {
    const f = readFlags();
    f[name] = !!on;
    try {
      localStorage.setItem(FLAG_KEY, JSON.stringify(f));
    } catch {
      /* storage disabled — the tick lasts this session */
    }
    sessionFlags[name] = !!on;
  }

  // Ticks made while storage is unavailable still count until the app closes.
  const sessionFlags = {};
  function flags() {
    return Object.assign({}, readFlags(), sessionFlags);
  }

  /* ---- no bridge at all -------------------------------------------------- */

  if (!api || typeof api.getState !== 'function') {
    el.body.hidden = true;
    el.unavail.hidden = false;
    setText(el.unavailText, "This build of Apex doesn't include wheel force feedback yet. Update to the latest beta.");
    window.apexWheel = { shown() {}, hidden() {} };
    return;
  }

  /* ---- the slider and switch rows --------------------------------------- */

  /** key -> { input, value, row } for every slider on the page. */
  const sliders = Object.create(null);
  /** key -> { input, row, sub } for every switch built from TOGGLES. */
  const toggles = Object.create(null);
  /** key -> ms of the last write from this page. */
  const touched = Object.create(null);
  let dragKey = null;

  const throttle = L.createThrottle((key, value) => {
    call(() => api.set(key, value));
  }, THROTTLE_MS);

  const IR_NOTE = "LMU only — iRacing doesn't publish tyre slide or wheel speed";

  function buildSlider(def) {
    const row = document.createElement('div');
    row.className = 'field wh-slider';
    row.dataset.key = def.key;
    const head = document.createElement('div');
    head.className = 'wh-slider__head';
    const label = document.createElement('span');
    label.className = 'field__label';
    label.textContent = def.label;
    const value = document.createElement('span');
    value.className = 'rate-value wh-slider__value';
    value.textContent = '—';
    head.append(label, value);
    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'field__range';
    input.min = String(def.lo);
    input.max = String(def.hi);
    input.step = String(def.step);
    input.setAttribute('aria-label', def.label);
    row.append(head, input);
    if (def.hint) {
      const hint = document.createElement('span');
      hint.className = 'field__hint wh-slider__hint';
      hint.textContent = def.hint;
      row.append(hint);
    }
    if (def.lmuOnly || def.irOnly) {
      const ir = document.createElement('span');
      ir.className = 'wh-slider__ir';
      ir.textContent = def.irOnly ? 'iRacing only' : def.irWhy || IR_NOTE;
      row.append(ir);
    }
    wireSlider(def, input, value);
    sliders[def.key] = { input, value, row, def };
    return row;
  }

  function wireSlider(def, input, value) {
    input.addEventListener('pointerdown', () => {
      dragKey = def.key;
    });
    const release = () => {
      if (dragKey === def.key) dragKey = null;
    };
    input.addEventListener('pointerup', release);
    input.addEventListener('pointercancel', release);
    input.addEventListener('blur', release);
    input.addEventListener('input', () => {
      const v = L.snap(def, input.value);
      touched[def.key] = Date.now();
      setText(value, L.format(def, v));
      if (def.key === 'baseRotation') afterRotationMoved(v);
      throttle.push(def.key, v);
    });
    input.addEventListener('change', () => {
      touched[def.key] = Date.now();
      throttle.flush(def.key);
      release();
    });
  }

  /*
   * The switches. `sub` is the line under the label; on the Auto-tune card it
   * is replaced live by what has been learned for this car.
   */
  const TOGGLES = [
    { key: 'autoStrength', group: 'auto', label: 'Auto strength', sub: "From each car's real steering torque." },
    { key: 'wobbleGuard', group: 'auto', label: 'Wobble guard', sub: 'Adds damping when the wheel starts to shake.' },
    { key: 'autoUndersteer', group: 'auto', label: 'Understeer point', sub: 'Where the fronts let go, per car.' },
    { key: 'autoOversteer', group: 'auto', label: 'Oversteer point', sub: 'How much rear slide is normal, per car.' },
    { key: 'autoRotation', group: 'adv', label: 'Rotation per car class', sub: 'Lock set by class: the GT3 / GTE and Hypercar / LMP values above.' },
    { key: 'useGameFfb', group: 'adv', label: "Use the game's FFB signal", sub: "Instead of the raw steering torque. Leave off unless you want the game's own mix." },
    { key: 'invert', group: 'adv', label: 'Invert force', sub: 'An extra flip on top of calibration. Only if Test pulse turns the wheel left.' },
  ];

  function buildToggle(def) {
    const row = document.createElement('label');
    row.className = 'wh-toggle';
    row.dataset.key = def.key;
    const sw = document.createElement('span');
    sw.className = 'switch';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('aria-label', def.label);
    const track = document.createElement('span');
    track.className = 'switch__track';
    const thumb = document.createElement('span');
    thumb.className = 'switch__thumb';
    track.append(thumb);
    sw.append(input, track);
    const text = document.createElement('span');
    text.className = 'wh-toggle__text';
    const label = document.createElement('span');
    label.className = 'wh-toggle__label';
    label.textContent = def.label;
    const sub = document.createElement('span');
    sub.className = 'wh-toggle__sub';
    sub.textContent = def.sub;
    text.append(label, sub);
    row.append(sw, text);
    input.addEventListener('change', () => {
      touched[def.key] = Date.now();
      call(() => api.set(def.key, input.checked));
    });
    toggles[def.key] = { input, row, sub, def };
    return row;
  }

  for (const def of L.slidersIn('feel')) el.feelGrid.append(buildSlider(def));
  for (const def of L.slidersIn('real')) el.realGrid.append(buildSlider(def));
  for (const def of L.slidersIn('adv')) el.advGrid.append(buildSlider(def));
  for (const def of TOGGLES) (def.group === 'auto' ? el.autoList : el.advToggles).append(buildToggle(def));

  // The rotation step's slider is static markup; it writes like any other.
  {
    const def = L.slider('baseRotation');
    sliders.baseRotation = { input: el.rotation, value: el.rotationValue, row: null, def };
    wireSlider(def, el.rotation, el.rotationValue);
  }

  function afterRotationMoved(v) {
    setText(el.bindRot, L.format(L.slider('baseRotation'), v));
  }

  /* ---- state ------------------------------------------------------------- */

  let st = null;
  let active = false;
  let unsubscribe = null;
  let enabling = null; // the value the switch was just moved to, until main answers
  let setupForced = false; // "Setup steps" pressed after the list hid itself
  let calib = null; // { started, dirSign, calibrated } while a calibration runs
  let calibMsg = '';
  let calibTone = '';
  let forgetArmed = 0;
  let recordedNote = false;

  function render() {
    if (!st) return;
    if (st.available === false) {
      el.body.hidden = true;
      el.unavail.hidden = false;
      setText(el.unavailText, 'Wheel force feedback is a beta feature. Choose Beta under Settings → Updates to use it.');
      return;
    }
    // A sim MyFFB has no reader for (RaceRoom): say so instead of a body
    // whose every control would talk about LMU.
    if (typeof L.ffbSim === 'function' && !L.ffbSim(panelSim())) {
      el.body.hidden = true;
      el.unavail.hidden = false;
      setText(el.unavailText, L.ffbUnavailableText(panelSim()));
      return;
    }
    el.unavail.hidden = true;
    el.body.hidden = false;

    const status = st.status || null;
    const running = st.state === 'running';
    const game = L.effectiveGame(status, panelSim());
    const sv = L.statusView(st);

    // -- the strip
    el.toggle.checked = enabling !== null ? enabling : !!st.enabled;
    el.chip.dataset.tone = sv.tone;
    setText(el.chip, sv.chip);
    setText(el.line, sv.line);
    el.banner.hidden = !sv.banner;
    if (sv.banner) setText(el.bannerText, sv.banner);
    el.retry.hidden = sv.action !== 'retry';

    const ir = status && status.iracing;
    const learning = running && status && status.game === 'iracing' && ir && !ir.torqueSignKnown;
    el.learn.hidden = !learning;
    if (learning) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(ir.signLearnPct) || 0)));
      el.learnFill.style.width = pct + '%';
      setText(el.learnPct, pct + '%');
    }

    const live = running && status;
    // Nothing to read while MyFFB is not running: the strip is the switch and
    // one line, not a row of dashes.
    el.facts.hidden = !live;
    el.meter.hidden = !live;
    setText(el.game, live ? L.gameText(status) : '—');
    setText(el.wheel, live ? L.wheelText(status) : '—');
    setText(el.vjoy, live ? L.vjoyText(status) : '—');
    setText(el.rot, live ? L.rotationText(status, st.settings) : '—');
    el.vjoy.dataset.tone = live && status.vjoy && !status.vjoy.installed ? 'bad' : '';
    el.wheel.dataset.tone = live && status.wheel && !status.wheel.open ? 'bad' : '';

    const m = L.meter(live ? status.output : 0);
    el.meterFill.style.left = m.left + '%';
    el.meterFill.style.width = m.width + '%';
    el.meterFill.dataset.limit = String(m.atLimit);
    setText(el.meterValue, m.text);
    const c = L.clipping(live ? status : null);
    setText(el.clip, c.text);
    el.clip.dataset.high = String(c.high);

    renderLmuCheck(game);
    renderSetup(status, game, running);
    renderSettings(status, game, running);
    renderProfiles(status, game);
  }

  /* ---- profiles (main keeps them: electron/wheel-profiles.js) ------------ */

  let profRenaming = null; // id being renamed in the name box, or null
  let profDeleteArmed = 0;
  let profBusy = false;
  let profNote = null; // { text, tone, at } — the last thing the driver did here
  let profListKey = '';
  let profNewGameTouched = false;

  const GAME_NAME = { lmu: 'LMU', iracing: 'iRacing' };

  /** focus / blur / select, where the element has it (never throw). */
  function poke(node, method) {
    try {
      if (node && typeof node[method] === 'function') node[method]();
    } catch {
      /* not worth a throw */
    }
  }

  function profView() {
    const pv = st && st.profiles;
    return pv && Array.isArray(pv.list) ? pv : { list: [], active: null, byGame: {}, lastLoaded: null };
  }

  function clock(at) {
    try {
      return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function renderProfiles(status, game) {
    if (!el.profSelect) return;
    const pv = profView();
    const act = pv.list.find((p) => p.id === pv.active) || null;
    const liveGame = status && (status.game === 'lmu' || status.game === 'iracing') ? status.game : null;

    // The list: rebuilt only when it changes, so an open dropdown is not reset.
    const key = JSON.stringify(pv.list.map((p) => [p.id, p.name, p.game]));
    if (key !== profListKey) {
      profListKey = key;
      el.profSelect.replaceChildren();
      const none = document.createElement('option');
      none.value = '';
      none.textContent = 'No profile in use';
      el.profSelect.append(none);
      for (const p of pv.list) {
        const o = document.createElement('option');
        o.value = p.id;
        o.textContent = p.game ? p.name + ' · ' + GAME_NAME[p.game] : p.name;
        el.profSelect.append(o);
      }
    }
    if (document.activeElement !== el.profSelect) el.profSelect.value = act ? act.id : '';
    el.profCurrent.hidden = pv.list.length === 0;
    el.profGame.disabled = !act || profBusy;
    if (act && document.activeElement !== el.profGame) el.profGame.value = act.game || '';
    el.profGame.hidden = !act;
    el.profRename.disabled = !act || profBusy;
    el.profDelete.disabled = !act || profBusy;
    if (profDeleteArmed && Date.now() - profDeleteArmed > 4000) profDeleteArmed = 0;
    setText(el.profDelete, profDeleteArmed ? 'Press again to delete' : 'Delete');
    el.profDelete.dataset.armed = String(!!profDeleteArmed);

    // The new-profile box: tagged for the game in front of the driver unless
    // they chose otherwise.
    if (!profNewGameTouched && !profRenaming) el.profNewGame.value = liveGame || game || 'lmu';
    el.profNewGame.hidden = !!profRenaming;
    el.profCancel.hidden = !profRenaming;
    setText(el.profSave, profRenaming ? 'Rename' : 'Save as new profile');
    el.profSave.disabled = profBusy || (!profRenaming && pv.list.length >= (pv.max || 24));

    // The line: what is on the wheel, and where changes go.
    const ll = pv.lastLoaded;
    let line;
    if (act) {
      line =
        '"' + act.name + '" is on the wheel. Changes you make save into it as you go. ' +
        (act.game ? 'It loads by itself whenever ' + GAME_NAME[act.game] + ' starts.' : 'It loads only when you pick it.');
    } else if (ll && !ll.id && ll.game && liveGame === ll.game) {
      line =
        'No profile is tagged for ' + GAME_NAME[ll.game] + ' yet, so the wheel kept the settings it had. ' +
        'Changes here are not saved to any profile: save them as one to keep this tune.';
    } else if (pv.list.length) {
      line = 'No profile in use: changes here are not saved to any profile.';
    } else {
      line = 'Save these settings under a name and tag them to a game: they load by themselves when that game starts.';
    }
    setText(el.profLine, line);

    let shownNote = profNote && Date.now() - profNote.at < 8000 ? profNote : null;
    if (!shownNote && act && ll && ll.id === act.id && ll.auto) {
      shownNote = { text: 'Loaded when ' + (GAME_NAME[ll.game] || 'the game') + ' started, at ' + clock(ll.at) + '.', tone: 'ok' };
    }
    setText(el.profMsg, shownNote ? shownNote.text : '');
    el.profMsg.dataset.tone = shownNote ? shownNote.tone || '' : '';
  }

  function profDo(fn, okText) {
    if (profBusy) return;
    profBusy = true;
    render();
    Promise.resolve()
      .then(fn)
      .then(
        (res) => {
          if (res && typeof res === 'object') st = res;
          profNote = okText ? { text: okText, tone: 'ok', at: Date.now() } : null;
        },
        (err) => {
          const msg = String((err && err.message) || 'That did not work.')
            .replace(/^Error invoking remote method '[^']+': /, '')
            .replace(/^(Error: )?wheel: /, '');
          profNote = { text: msg.charAt(0).toUpperCase() + msg.slice(1) + '.', tone: 'bad', at: Date.now() };
        },
      )
      .then(() => {
        profBusy = false;
        render();
        setTimeout(() => active && render(), 8100);
      });
  }

  if (el.profSelect && api && typeof api.profileUse === 'function') {
    el.profSelect.addEventListener('change', () => {
      const id = el.profSelect.value;
      const p = profView().list.find((x) => x.id === id);
      poke(el.profSelect, 'blur');
      if (!id) profDo(() => api.profileRelease(), 'No profile in use now.');
      else {
        note('action:wheel.profile.use');
        profDo(() => api.profileUse(id), p ? 'Loaded "' + p.name + '".' : 'Loaded.');
      }
    });
    el.profGame.addEventListener('change', () => {
      const pv = profView();
      if (!pv.active) return;
      const g = el.profGame.value || null;
      poke(el.profGame, 'blur');
      profDo(
        () => api.profileUpdate(pv.active, { game: g }),
        g ? 'Loads by itself whenever ' + GAME_NAME[g] + ' starts.' : 'Loads only when you pick it.',
      );
    });
    el.profNewGame.addEventListener('change', () => {
      profNewGameTouched = true;
    });
    el.profRename.addEventListener('click', () => {
      const pv = profView();
      const act = pv.list.find((p) => p.id === pv.active);
      if (!act) return;
      profRenaming = act.id;
      el.profName.value = act.name;
      render();
      poke(el.profName, 'focus');
      poke(el.profName, 'select');
    });
    el.profCancel.addEventListener('click', () => {
      profRenaming = null;
      el.profName.value = '';
      render();
    });
    el.profNew.addEventListener('submit', (evt) => {
      evt.preventDefault();
      const name = el.profName.value.trim();
      if (!name) {
        profNote = { text: 'Give the profile a name first.', tone: 'bad', at: Date.now() };
        render();
        poke(el.profName, 'focus');
        return;
      }
      if (profRenaming) {
        const id = profRenaming;
        profRenaming = null;
        el.profName.value = '';
        profDo(() => api.profileUpdate(id, { name }), 'Renamed to "' + name + '".');
        return;
      }
      const g = el.profNewGame.value || null;
      note('action:wheel.profile.save');
      el.profName.value = '';
      profNewGameTouched = false;
      profDo(
        () => api.profileSave({ name, game: g }),
        'Saved "' + name + '".' + (g ? ' It loads by itself whenever ' + GAME_NAME[g] + ' starts.' : ''),
      );
    });
    el.profDelete.addEventListener('click', () => {
      const pv = profView();
      const act = pv.list.find((p) => p.id === pv.active);
      if (!act) return;
      if (!profDeleteArmed) {
        profDeleteArmed = Date.now();
        render();
        setTimeout(() => active && render(), 4100);
        return;
      }
      profDeleteArmed = 0;
      profDo(() => api.profileDelete(act.id), 'Deleted "' + act.name + '". The wheel keeps its current settings.');
    });
  } else if (el.profNew) {
    // An older main without profiles: no card rather than dead buttons.
    const card = $('#wh-prof');
    if (card) card.hidden = true;
  }

  /* ---- LMU's controller binds (read-only) -------------------------------- */

  let lmuCtrl = null; // the last summary main read from LMU's direct input.json
  let lmuReading = false;

  /** Read LMU's binds once: on show and on "Check again", never per push. */
  function refreshLmuControls() {
    if (lmuReading || typeof api.lmuControls !== 'function') return;
    lmuReading = true;
    el.lmuRecheck.disabled = true;
    Promise.resolve()
      .then(() => api.lmuControls())
      .then(
        (res) => {
          lmuCtrl = res && typeof res === 'object' ? res : null;
        },
        () => {
          lmuCtrl = null; // fail quiet: no file, no warnings
        },
      )
      .then(() => {
        lmuReading = false;
        el.lmuRecheck.disabled = false;
        if (active) render();
      });
  }

  function renderLmuCheck(game) {
    const warnings = game === 'lmu' ? L.lmuControlWarnings(lmuCtrl, st) : [];
    el.lmuCheck.hidden = !warnings.length;
    const sig = warnings.map((w) => w.text).join('|');
    if (el.lmuList.dataset.sig === sig) return;
    el.lmuList.dataset.sig = sig;
    el.lmuList.replaceChildren(
      ...warnings.map((w) => {
        const li = document.createElement('li');
        li.dataset.warn = w.id;
        li.textContent = w.text;
        return li;
      }),
    );
  }

  function renderSetup(status, game, running) {
    const steps = L.setupSteps(st, flags());
    const doneCount = steps.filter((s) => s.done).length;
    const allDone = L.setupDone(steps);
    if (allDone && running && !flags().complete) writeFlag('complete', true);
    const show = L.showChecklist(st, flags(), setupForced);
    el.setup.hidden = !show;
    el.setupOpen.hidden = show;
    el.setupHide.hidden = !(show && setupForced);
    setText(el.setupCount, doneCount + ' of ' + steps.length + ' done');
    const calibrated = steps.find((s) => s.id === 'calibrate').done;
    el.gate.hidden = calibrated;

    for (const s of steps) {
      const li = el.setup.querySelector('[data-step="' + s.id + '"]');
      if (li) li.dataset.done = String(s.done);
    }

    // 1. wheel
    const list = L.wheelList(st);
    const chosen = L.selectedGuid(st);
    const opts = [['', list.length || !running ? 'Choose your wheel…' : 'No wheel found']].concat(
      list.map((w) => [w.guid, w.name || w.guid]),
    );
    const sig = opts.map((o) => o.join('=')).join('|');
    if (el.wheelSelect.dataset.sig !== sig) {
      el.wheelSelect.replaceChildren(
        ...opts.map(([v, t]) => {
          const o = document.createElement('option');
          o.value = v;
          o.textContent = t;
          return o;
        }),
      );
      el.wheelSelect.dataset.sig = sig;
    }
    if (document.activeElement !== el.wheelSelect) el.wheelSelect.value = list.some((w) => w.guid === chosen) ? chosen : '';
    el.wheelSelect.disabled = !running || !list.length;
    el.wheelsRefresh.disabled = !running;
    setText(
      el.wheelDesc,
      !running
        ? 'Switch force feedback on to find your wheel.'
        : list.length
          ? status && status.wheel && status.wheel.open
            ? 'Driving ' + (status.wheel.name || 'your wheel') + '.'
            : 'The wheelbase MyFFB should drive.'
          : "No force-feedback wheel found. Plug it in, start its software (Pit House, Fanatec, Simucube…), then look again.",
    );

    // 2. vJoy
    const vj = status && status.vjoy;
    setText(
      el.vjoyDesc,
      !running
        ? 'A free virtual joystick. The game steers with it, and MyFFB feeds it from your real wheel.'
        : vj && vj.installed
          ? vj.open
            ? (vj.text || 'vJoy is active') + '.'
            : (vj.text ? vj.text + '. ' : '') + "Open Configure vJoy, enable device 1 with the X axis, then reconnect."
          : 'Not installed. A free virtual joystick: the game steers with it, and MyFFB feeds it from your real wheel. Restart Apex after installing.',
    );
    el.vjoyGet.hidden = !!(vj && vj.installed);
    el.reconnect.hidden = !(running && vj && vj.installed && !vj.open);

    // 3. bind steering — the steps for the game in play
    setText(el.bindTitle, 'Bind steering to vJoy in ' + (game === 'iracing' ? 'iRacing' : 'LMU'));
    for (const ul of el.setup.querySelectorAll('.wh-bind')) ul.hidden = ul.dataset.game !== game;
    const bound = !!flags().bound;
    setText(el.bindDone, bound ? 'Done — undo' : "I've done this");

    // 4. calibrate
    paintCalibration(status, running);

    // 5. rotation
    const rot = flags().rotation;
    setText(el.rotationDone, rot ? 'Done — undo' : "That's right");
    el.rotation.disabled = !running || !st.settings;
    el.rotationDone.disabled = !st.settings && !rot;
  }

  /**
   * Whether the calibration in flight has ended, and how. Every result main
   * passes on carries a `seq` (an identical repeat is still a new result);
   * an older main without one is compared by content. After
   * CALIBRATE_TIMEOUT_MS it ends whatever else happens.
   */
  function settleCalibration(status) {
    if (!calib) return;
    const calibrated = !!(status && status.calibrated);
    const settings = (st && st.settings) || {};
    const res = st && st.calibration;
    const fresh = !!res && (res.seq != null ? res.seq !== calib.seq : JSON.stringify(res) !== calib.resultKey);
    if (fresh) {
      endCalibration(res.ok ? null : res.error || 'failed');
    } else if (calibrated && (!calib.calibrated || settings.dirSign !== calib.dirSign)) {
      endCalibration(null);
    } else if (Date.now() - calib.started > CALIBRATE_TIMEOUT_MS) {
      // A repeat that found the same direction changes nothing the state
      // carries, so "Calibrated." is the best word there is when it was
      // calibrated already; otherwise it timed out.
      if (calibrated) {
        calib = null;
        calibMsg = 'Calibrated.';
        calibTone = 'ok';
      } else endCalibration('timeout');
    }
  }

  /** `error` null = success. */
  function endCalibration(error) {
    calib = null;
    calibMsg = error ? L.calibrationError(error) : 'Done. MyFFB knows which way your wheel turns.';
    calibTone = error ? 'bad' : 'ok';
  }

  function paintCalibration(status, running) {
    const calibrated = !!(status && status.calibrated);
    settleCalibration(status);
    const busy = !!calib;
    const wheelOpen = !!(status && status.wheel && status.wheel.open);
    el.calibrate.disabled = busy || !running || !wheelOpen;
    setText(el.calibrate, busy ? 'Calibrating…' : calibrated ? 'Calibrate again' : 'Calibrate');
    let msg = calibMsg;
    let tone = calibTone;
    if (busy) {
      msg = 'Hands off — the wheel is moving.';
      tone = '';
    } else if (!msg) {
      msg = calibrated
        ? 'Calibrated.'
        : !running
          ? 'Switch force feedback on first.'
          : !wheelOpen
            ? 'Pick your wheel first (step 1).'
            : '';
      tone = calibrated ? 'ok' : '';
    }
    setText(el.calibResult, msg);
    el.calibResult.dataset.tone = tone;
  }

  function renderSettings(status, game, running) {
    const s = st.settings;
    // Locked sliders are no use to anyone: the settings show while MyFFB runs.
    el.offnote.hidden = running || st.state === 'missing-exe';
    el.settings.hidden = !s || !running;
    if (!s || !running) return;
    const now = Date.now();

    for (const key of Object.keys(sliders)) {
      const { input, value, row, def } = sliders[key];
      const blocked = L.blockedOn(game, key);
      if (row) row.dataset.blocked = String(blocked);
      input.disabled = !running || blocked;
      const mine = dragKey === key || throttle.pending(key) || now - (touched[key] || 0) < HANDS_OFF_MS;
      if (mine || !(key in s)) continue;
      const v = L.snap(def, s[key]);
      if (Number(input.value) !== v) input.value = String(v);
      setText(value, L.format(def, v));
    }
    if ('baseRotation' in s) afterRotationMoved(L.snap(L.slider('baseRotation'), s.baseRotation));

    for (const key of Object.keys(toggles)) {
      const { input, row } = toggles[key];
      const blocked = L.blockedOn(game, key);
      row.dataset.blocked = String(blocked);
      input.disabled = !running || blocked;
      if (now - (touched[key] || 0) >= HANDS_OFF_MS && key in s) input.checked = !!s[key];
    }

    el.realIr.hidden = game !== 'iracing';

    // LMU's oversteer cue waits until it has learned which way the rear slides.
    const feel = status && status.feel;
    const os = sliders.oversteerCue;
    if (os && os.row) {
      const hint = os.row.querySelector('.wh-slider__hint');
      const learningSlide = running && game === 'lmu' && status.connected && feel && feel.slideDirLearned === false;
      setText(
        hint,
        learningSlide
          ? 'Learning which way the rear slides, ' + Math.round(Number(feel.slideLearnPct) || 0) + '% — corner normally.'
          : os.def.hint,
      );
    }

    // Auto-tune: what is learned for the car in the seat.
    const car = status && status.connected && status.car;
    setText(
      el.autoCar,
      car
        ? 'In the ' + car + (status.carClass ? ' (' + status.carClass + ')' : '') + '. Learned per car and remembered.'
        : 'Learns each car as you drive and remembers it.',
    );
    const rows = L.autotuneRows(running ? status : null, game);
    for (const r of rows) {
      const t = toggles[r.key];
      if (!t) continue;
      setText(t.sub, car || r.blocked ? r.text : t.def.sub);
      t.sub.dataset.learned = String(!!(car && r.learned));
    }
    el.forget.disabled = !running || !car;
    if (forgetArmed && Date.now() - forgetArmed > 4000) forgetArmed = 0;
    setText(el.forget, forgetArmed ? 'Press again to forget' : 'Forget this car');
    el.forget.dataset.armed = String(!!forgetArmed);

    // Tests.
    const calibrated = !!(status && status.calibrated);
    el.testPulse.disabled = !running || !calibrated;
    setText(
      el.testHint,
      calibrated
        ? 'A short push that should turn the wheel right. Hold it lightly.'
        : 'Calibrate direction first (setup step 4).',
    );
    const left = Math.round(Number(status && status.recordingLeft) || 0);
    el.record.disabled = !running || left > 0;
    if (left > 0) recordedNote = true;
    setText(
      el.recordStatus,
      left > 0
        ? 'Recording, ' + left + ' s left.'
        : recordedNote
          ? typeof st.recorded === 'string' && st.recorded
            ? 'Saved: ' + st.recorded
            : 'Saved in the wheel logs folder.'
          : 'Saves a log of every signal, for when something feels wrong.',
    );
  }

  /* ---- input ------------------------------------------------------------- */

  el.toggle.addEventListener('change', async () => {
    const on = el.toggle.checked;
    enabling = on;
    if (on) note('action:wheel.on');
    try {
      const res = await api.setEnabled(on);
      if (res && typeof res === 'object') st = res;
    } catch {
      /* the next push says where it really is */
    }
    enabling = null;
    render();
  });

  el.retry.addEventListener('click', async () => {
    el.retry.disabled = true;
    try {
      const res = await api.setEnabled(true);
      if (res && typeof res === 'object') st = res;
    } catch {
      /* the next push says where it really is */
    }
    el.retry.disabled = false;
    render();
  });

  el.wheelSelect.addEventListener('change', () => {
    const guid = el.wheelSelect.value;
    if (guid) call(() => api.set('deviceGuid', guid));
  });
  el.wheelsRefresh.addEventListener('click', () => call(() => api.command('listWheels')));
  el.reconnect.addEventListener('click', () => call(() => api.command('reconnect')));
  el.vjoyGet.addEventListener('click', () => call(() => window.apex.openInBrowser(VJOY_URL)));

  el.bindDone.addEventListener('click', () => {
    writeFlag('bound', !flags().bound);
    render();
  });
  el.rotationDone.addEventListener('click', () => {
    writeFlag('rotation', !flags().rotation);
    render();
  });
  el.setupOpen.addEventListener('click', () => {
    setupForced = true;
    render();
  });
  el.setupHide.addEventListener('click', () => {
    setupForced = false;
    render();
  });

  el.calibrate.addEventListener('click', () => {
    const status = st && st.status;
    const prev = (st && st.calibration) || null;
    calibMsg = '';
    calibTone = '';
    const mine = {
      started: Date.now(),
      calibrated: !!(status && status.calibrated),
      dirSign: st && st.settings ? st.settings.dirSign : undefined,
      seq: prev && prev.seq != null ? prev.seq : null,
      resultKey: JSON.stringify(prev),
    };
    calib = mine;
    note('action:wheel.calibrate');
    // A refused command (MyFFB not running, pipe gone) ends it at once
    // instead of after the timeout.
    Promise.resolve()
      .then(() => api.command('calibrate'))
      .catch(() => {
        if (calib !== mine) return;
        endCalibration('not-running');
        if (active) render();
      });
    render();
    // Pushes arrive at 10 Hz while MyFFB runs; this is for when they do not.
    // It settles the calibration itself, so the end never waits on a render.
    setTimeout(() => {
      if (calib === mine) settleCalibration(st && st.status);
      if (active) render();
    }, CALIBRATE_TIMEOUT_MS + 200);
  });

  el.lmuRecheck.addEventListener('click', () => {
    refreshLmuControls();
  });

  el.forget.addEventListener('click', () => {
    if (!forgetArmed) {
      forgetArmed = Date.now();
      render();
      setTimeout(render, 4100);
      return;
    }
    forgetArmed = 0;
    call(() => api.command('forgetCar'));
    render();
  });

  el.testPulse.addEventListener('click', () => call(() => api.command('testPulse')));
  el.record.addEventListener('click', () => {
    recordedNote = false;
    call(() => api.command('record', { seconds: 30 }));
  });

  /* ---- lifecycle --------------------------------------------------------- */

  function onState(next) {
    if (!next || typeof next !== 'object') return;
    st = next;
    if (active) render();
  }

  function shown() {
    if (active) return;
    active = true;
    if (typeof api.onState === 'function') {
      try {
        const off = api.onState(onState);
        unsubscribe = typeof off === 'function' ? off : null;
      } catch {
        unsubscribe = null;
      }
    }
    Promise.resolve()
      .then(() => api.getState())
      .then(onState, () => {
        if (!st) {
          st = { available: true, enabled: false, state: 'off' };
          render();
        }
      });
    if (st) render();
    // LMU's binds change only in LMU's Controls screen: one read per visit.
    if (panelSim() === 'lmu' || (st && st.status && st.status.game === 'lmu')) refreshLmuControls();
  }

  function hidden() {
    if (!active) return;
    active = false;
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        /* already gone */
      }
    }
    unsubscribe = null;
    dragKey = null;
  }

  window.apexWheel = { shown, hidden };

  // The launch that opens straight onto this tab: the router already ran.
  if (view.getAttribute('data-active') === 'true') shown();
})();
