/**
 * control-panel.js — renderer logic for the Apex Overlay System window.
 * -----------------------------------------------------------------------------
 * Talks to the main process only through the `window.apex` bridge (preload.js).
 * Responsibilities:
 *   - Load and render current settings + the overlay catalog (with OBS URLs).
 *   - Persist setting changes as the operator edits them.
 *   - Start/stop the server and reflect the live feed status pill.
 *   - Copy overlay URLs to the clipboard.
 */

'use strict';

(function () {
  const $ = (sel) => document.querySelector(sel);

  /**
   * The sim this panel is set up for, 'lmu' | 'iracing' | 'r3e' — stamped on
   * <html> from ?sim= by sim-boot.js before anything here runs. Fixed for the
   * life of the page: switching sims reloads the panel (main.js chooseSim).
   * The LMU-only markup is hidden by hub.css's `[data-sims]` rule; this is for
   * the script side — LMU probes not to fire, text that names the sim.
   */
  const SIMS_API = window.APEX_SIMS || null;
  const SIM = SIMS_API
    ? SIMS_API.simOr(document.documentElement.dataset.sim)
    : document.documentElement.dataset.sim === 'iracing' || document.documentElement.dataset.sim === 'r3e'
      ? document.documentElement.dataset.sim
      : 'lmu';
  const IS_LMU = SIM === 'lmu';
  /** The active sim's display name ('Le Mans Ultimate' / 'iRacing' / 'RaceRoom'). */
  const SIM_NAME = SIMS_API ? SIMS_API.label(SIM) : { lmu: 'Le Mans Ultimate', iracing: 'iRacing', r3e: 'RaceRoom' }[SIM];

  /**
   * The rating rows' names in this sim (the standings / relative cards). The
   * settings keys (`ir`, `irdelta`, `lic`) are iRacing's, kept so stored
   * configs and OBS `?standings=` pins carry on; RaceRoom reuses them for its
   * rating, its projected rating change and its reputation (the standings and
   * relative widgets read them the same way). Up here, not beside the card
   * builders, so no early render can meet it in its temporal dead zone.
   */
  const RANKED_ROWS =
    SIM === 'r3e'
      ? {
          ir: {
            label: 'RATING',
            standings: 'Each driver’s RaceRoom ranked rating. RaceRoom only',
            relative: 'Each nearby driver’s RaceRoom ranked rating. RaceRoom only',
          },
          irdelta: {
            label: 'R ±',
            standings:
              'What each driver would gain or lose in rating if the race finished in ' +
              'the current order (RaceRoom’s ranked formula, overall order). Races only',
          },
          lic: {
            label: 'REP',
            standings: 'Each driver’s RaceRoom reputation (0–100). RaceRoom only',
            relative: 'Each nearby driver’s RaceRoom reputation (0–100). RaceRoom only',
          },
        }
      : {
          ir: {
            label: 'IRATING',
            standings: 'Each driver’s iRating, from the session. iRacing only',
            relative: 'Each nearby driver’s iRating (1.6k style). iRacing only',
          },
          irdelta: {
            label: 'IR ±',
            standings:
              'What each driver would gain or lose in iRating if the race finished in ' +
              'the current order (community formula, per class). Races only',
          },
          lic: {
            label: 'LICENCE',
            standings: 'The licence class and safety rating chip (e.g. A 3.45), in iRacing’s colours',
            relative: 'The licence class and safety rating chip, in iRacing’s colours',
          },
        };

  // --- Elements ------------------------------------------------------------
  const feedPill = $('#feed-pill');
  const feedText = $('#feed-text');
  const powerBtn = $('#power-btn');
  const portInput = $('#port-input');
  const portEcho = $('#port-echo');
  const rateRange = $('#rate-range');
  const rateEcho = $('#rate-echo');
  const demoToggle = $('#demo-toggle');
  const bgRange = $('#bg-range');
  const bgEcho = $('#bg-echo');
  const textRange = $('#text-range');
  const textEcho = $('#text-echo');
  // The Text size slider shows a font size (9–24, 12 = standard) because that is
  // what people know from Word; the setting itself stays a percentage of the
  // overlay's 12px body text, which is what the overlays and OBS ?text= read.
  // Function declarations, not consts: settings render before this file's
  // later consts initialise. 108% etc. round to the nearest whole size.
  function textPtFromScale(pct) {
    return Math.round((Number(pct) || 100) * 12 / 100);
  }
  function textScaleFromPt(pt) {
    return Math.round((Number(pt) || 12) * 100 / 12);
  }
  const radarIconsRange = $('#radar-icons-range');
  const radarIconsEcho = $('#radar-icons-echo');
  const glowToggle = $('#glow-toggle');
  const mfdFadeToggle = $('#mfd-fade-toggle');
  const irPitToggle = $('#irpit-commands-toggle');
  const irPitPerTyreToggle = $('#irpit-pertyre-toggle');
  const startupToggle = $('#startup-toggle');
  const webRelayToggle = $('#webrelay-toggle');
  const companionToggle = $('#companion-toggle');
  const speedUnit = $('#speed-unit');
  const tempUnit = $('#temp-unit');
  const audioToggle = $('#audio-toggle');
  const audioRange = $('#audio-range');
  const audioEcho = $('#audio-echo');
  const audioTest = $('#audio-test');
  const ingameToggle = $('#ingame-toggle');
  const ovIngameOff = $('#ov-ingame-off');
  const ovIngameOn = $('#ov-ingame-on');
  const ingameAutoToggle = $('#ingame-auto-toggle');
  const obsAutoToggle = $('#obs-auto-toggle');
  const ingameDockToggle = $('#ingame-dock-toggle');
  const ingameEdgeBarToggle = $('#ingame-edgebar-toggle');
  const vrToggle = $('#vr-toggle');
  const vrStatus = $('#vr-status');
  const vrResetBtn = $('#vr-reset-btn');
  // The VR tab is a gallery of panels and a page per panel (vr-gallery.js).
  // The placement controls below are parked in #vr-parked and moved onto the
  // open panel's page; their clicks are caught on the view, wherever they sit.
  const vrView = $('[data-view="vr"]');
  const vrMfdOff = $('#vr-mfd-off');
  const vrMfdHide = $('#vr-mfd-hide');
  const vrBindingList = $('#vr-binding-list');
  // Placement controls for the open panel (`vrAdjustId`). `scale` turns the
  // setting into the slider's unit: metres → cm, 0–1 opacity → %, degrees as
  // they are. Spelled out rather than built from the key, so test:panel-parity
  // can see every id.
  const VR_SLIDERS = [
    { key: 'distance', scale: 100, range: $('#vr-distance'), echo: $('#vr-distance-echo') },
    { key: 'height', scale: 100, range: $('#vr-height'), echo: $('#vr-height-echo') },
    { key: 'side', scale: 100, range: $('#vr-side'), echo: $('#vr-side-echo') },
    { key: 'width', scale: 100, range: $('#vr-width'), echo: $('#vr-width-echo') },
    { key: 'tilt', scale: 1, range: $('#vr-tilt'), echo: $('#vr-tilt-echo') },
    { key: 'turn', scale: 1, range: $('#vr-turn'), echo: $('#vr-turn-echo') },
    { key: 'roll', scale: 1, range: $('#vr-roll'), echo: $('#vr-roll-echo') },
    { key: 'opacity', scale: 100, range: $('#vr-opacity'), echo: $('#vr-opacity-echo') },
  ];
  // Names in the headset list. The ids and their order come from settings
  // (electron/vr/placement.js is the one list); these are only the words.
  const VR_LABELS = {
    speedo: 'Speedo',
    relative: 'Relative',
    standings: 'Standings',
    delta: 'Delta',
    pacedelta: 'Pace delta',
    refpace: 'Reference pace',
    radar: 'Radar',
    fuel: 'Fuel',
    tyres: 'Tyres',
    trackmap: 'Track map',
    pedals: 'Pedals',
    weather: 'Weather',
    racecontrol: 'Race control',
    damage: 'Damage',
    limits: 'Track limits',
    mfd: 'MFD',
    irpit: 'iRacing pit',
    r3epit: 'RaceRoom pit',
  };
  const igEditBtn = $('#ig-edit-btn');
  const igResetBtn = $('#ig-reset-btn');
  const igRefreshBtn = $('#ig-refresh-btn');
  const igHotkeyBtn = $('#ig-hotkey');
  const igHotkeyClear = $('#ig-hotkey-clear');
  const sponsorsToggle = $('#sponsors-toggle');
  const sponsorRange = $('#sponsor-range');
  const sponsorEcho = $('#sponsor-echo');
  const sponsorList = $('#sponsor-list');
  const sponsorAdd = $('#sponsor-add');
  const overlayList = $('#overlay-list');
  // Widgets whose catalog entry says group:'streaming' render inside the
  // Streamers tab instead of the main grid — same cards, different mount.
  const streamersWidgetList = $('#streamers-widget-list');
  // ...and group:'training' cards inside the Training tab, the same way.
  const trainingWidgetList = $('#training-widget-list');
  const trainingEditBtn = $('#training-edit-btn');
  const trainingStatusEl = $('#training-status');
  const trainingGpuNote = $('#training-gpu-note');
  const combinedUrl = $('#combined-url');

  // The Overlays tab: a gallery of real widget pictures and a page per widget
  // (overlay-gallery.js). Its controls are this file's own row builders, so a
  // setting behaves the same wherever it is drawn.
  const overlayGallery = window.ApexOverlayGallery
    ? window.ApexOverlayGallery.create({
      grid: overlayList,
      gallery: $('#ov-gallery'),
      detail: $('#ov-detail'),
      parked: $('#ov-parked'),
      search: $('#ov-search'),
      chips: $('#ov-cats'),
      none: $('#ov-none'),
      rows: { opacityRow, textRow, designRow, standingsRow, relativeRow, mfdScreensRow, speedoClassicRow, trackmapRow, deltaRow },
      icon: (name) => (window.apexIcon ? window.apexIcon(name) : ''),
      setObs: (id, on) => toggleOverlay(id, on),
      setIngame: async (id, on) => {
        const state = await window.apex.updateSettings({ ingameOverlays: { [id]: on } });
        renderOverlays(state.overlays, state.combinedUrl);
      },
      copyUrl: (url, label) => copyUrl(url, label),
      openInBrowser: (url) => window.apex.openInBrowser(url),
      resetPosition: async (o) => {
        const done = await window.apex.ingameLayoutCentre(o.id);
        showToast(done ? `${o.label} moved to the centre of your main screen` : `Could not reset ${o.label}`);
        return done;
      },
      refresh: async () => {
        const state = await window.apex.getState();
        renderOverlays(state.overlays, state.combinedUrl);
      },
      ingameOn: () => lastIngameEnabled,
      turnOnIngame: () => {
        if (ingameToggle.checked) return;
        ingameToggle.checked = true;
        ingameToggle.dispatchEvent(new Event('change'));
      },
      scrollTop: () => {
        const content = $('#content');
        if (content) content.scrollTop = 0;
      },
      api: window.apex && window.apex.gallery,
    })
    : null;

  // The Training tab: the same gallery and widget page over the training
  // widgets (Carl, 2026-12-28: "same menu style as the normal overlays"). Its
  // on-screen switch is the training layer's (trainingOverlays), its OBS
  // source draws only while training is live, and it has no pictures to take
  // (a training widget draws nothing outside a live practice session).
  const trainingGallery = window.ApexOverlayGallery && trainingWidgetList
    ? window.ApexOverlayGallery.create({
      grid: trainingWidgetList,
      gallery: $('#tr-gallery'),
      detail: $('#tr-detail'),
      parked: $('#tr-parked'),
      search: null,
      chips: null,
      none: null,
      rows: { opacityRow, textRow, designRow, standingsRow, relativeRow, mfdScreensRow, speedoClassicRow, trackmapRow },
      icon: (name) => (window.apexIcon ? window.apexIcon(name) : ''),
      captures: false,
      labels: {
        back: 'All training overlays',
        screen: 'In practice',
        screenHint: 'On screen in practice sessions and test days while Training mode is on',
        stream: 'On stream',
        streamHint: 'Ready to add to OBS as a Browser Source',
        obsNote: 'In OBS too, this widget has data only while Training mode is live in a practice session.',
        positionHint:
          'Lost it off screen after changing monitors or resolution? This brings it back to the middle of your main screen. Move it from there with Edit training layout.',
        idle: 'Draws in practice, with Training mode on',
      },
      setObs: (id, on) => toggleOverlay(id, on),
      setIngame: async (id, on) => {
        const state = await window.apex.updateSettings({ trainingOverlays: { [id]: on } });
        renderOverlays(state.overlays, state.combinedUrl);
      },
      copyUrl: (url, label) => copyUrl(url, label),
      openInBrowser: (url) => window.apex.openInBrowser(url),
      resetPosition: async (o) => {
        const done = await window.apex.ingameLayoutCentre(o.id);
        showToast(done ? `${o.label} moved to the centre of your main screen` : `Could not reset ${o.label}`);
        return done;
      },
      refresh: async () => {
        const state = await window.apex.getState();
        renderOverlays(state.overlays, state.combinedUrl);
      },
      // The Training tab only shows with Training mode on, which is this
      // layer's master switch — there is no "turn it on" to offer here.
      ingameOn: () => true,
      turnOnIngame: () => {},
      scrollTop: () => {
        const content = $('#content');
        if (content) content.scrollTop = 0;
      },
      api: undefined,
    })
    : null;

  // The VR tab, built the same way (vr-gallery.js): a status strip and a
  // gallery of headset panels, then a page per panel. The settings it shows
  // are written by this file's own VR handlers below (vrToggle, the sliders,
  // the reset), so every one behaves exactly as it did before the redesign.
  const vrGallery = window.ApexVrGallery && typeof window.ApexVrGallery.create === 'function'
    ? window.ApexVrGallery.create({
      grid: $('#vr-list'),
      gallery: $('#vr-gallery'),
      detail: $('#vr-detail'),
      parked: $('#vr-parked'),
      search: $('#vr-search'),
      chips: $('#vr-cats'),
      none: $('#vr-none'),
      stateEl: $('#vr-state'),
      stateLabel: $('#vr-state-label'),
      countEl: $('#vr-count'),
      icon: (name) => (window.apexIcon ? window.apexIcon(name) : ''),
      labels: VR_LABELS,
      setOn: (id, on) => setVrWidgetOn(id, on),
      vrEnabled: () => !!(lastVr && lastVr.enabled),
      turnOnVr: () => {
        if (vrToggle.checked) return;
        vrToggle.checked = true;
        vrToggle.dispatchEvent(new Event('change'));
      },
      onOpen: (id) => {
        vrAdjustId = id;
        vrResetBtn.disabled = !id;
        renderVrSliders();
      },
      scrollTop: () => {
        const content = $('#content');
        if (content) content.scrollTop = 0;
      },
      api: window.apex && window.apex.gallery,
    })
    : null;
  const toast = $('#toast');
  const errorBanner = $('#error-banner');
  const errorText = $('#error-text');
  const updateBanner = $('#update-banner');
  const updateText = $('#update-text');
  const updateAction = $('#update-action');
  const updateNotes = $('#update-notes');
  const updatesCard = $('#updates-card');
  const updateChannelSel = $('#update-channel');
  const updateChannelHint = $('#update-channel-hint');
  const updateRunning = $('#update-running');
  const updateStatus = $('#update-status');
  const updateCheck = $('#update-check');

  // The Updates card is shown when EITHER is true, and the two answers arrive
  // from different places at different times (admin:whoami over the network,
  // the channel from the main process), so both are remembered rather than read
  // back off the DOM — whichever lands second must not hide what the first one
  // revealed.
  let isStaffAccount = false;
  let followingBeta = false;
  // Whether the update state has landed at all. Until it has, followingBeta is
  // only its boot-time `false`, not an answer (see adoptTrainingMode).
  let updateStateSeen = false;
  // An account an admin comped as a beta tester (Admin → free access, reason
  // 'beta'). That grant is the "this person tests betas" switch, so it must
  // reveal the channel picker too — before this it only waived billing, and a
  // comped tester on a stable build had no way onto the beta feed.
  let betaTesterAccount = false;

  /**
   * League staff and comped beta testers can switch channel; anyone already ON
   * beta can switch back.
   */
  function applyUpdatesCardVisibility() {
    if (updatesCard) updatesCard.hidden = !(isStaffAccount || betaTesterAccount || followingBeta);
  }

  // Human-readable label + dot colour per feed state.
  const FEED_LABEL = {
    live: 'LIVE',
    demo: 'DEMO DATA',
    'no-data': 'WAITING FOR GAME',
    stopped: 'STOPPED',
  };

  let toastTimer = null;
  function showToast(message) {
    toast.textContent = message;
    toast.setAttribute('data-show', 'true');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.removeAttribute('data-show'), 1400);
  }

  /**
   * Ask the operator for one line of text — the app's own `prompt()`.
   *
   * Electron does not implement window.prompt: it THROWS ("prompt() is not
   * supported"), and inside an async click handler that throw is an unhandled
   * rejection nobody sees. The Approve button on a partner application was
   * wired through it, so the click did nothing at all — no dialog, no error,
   * no request — and the only trace was a pending row that never moved.
   * window.confirm works (Chromium's own dialog); prompt alone is missing.
   *
   * Resolves to the trimmed text on OK / Enter, and to null on Cancel, Escape,
   * the close button or the scrim — the same contract as the browser's, so a
   * caller distinguishes "cancelled" (null) from "left it blank" ('').
   */
  const ask = $('#ask');
  const askInput = $('#ask-input');
  let askResolve = null;
  function askText({ title, message = '', value = '', placeholder = '', okLabel = 'OK', input = true } = {}) {
    if (!ask || !askInput) return Promise.resolve(null);
    if (askResolve) askResolve(null); // a second question replaces the first
    return new Promise((resolve) => {
      askResolve = resolve;
      $('#ask-title').textContent = title || 'Confirm';
      $('#ask-msg').textContent = message;
      $('#ask-ok').textContent = okLabel;
      askInput.value = value;
      askInput.placeholder = placeholder;
      // style, not the hidden attribute: .field__input sets its own display.
      askInput.style.display = input ? '' : 'none';
      ask.hidden = false;
      if (input) {
        askInput.focus();
        askInput.select();
      } else {
        $('#ask-ok').focus();
      }
    });
  }

  /**
   * The app's own confirm(): resolves true on OK, false on anything else.
   *
   * window.confirm "works" in Electron, but on Windows the native dialog
   * leaves the page unable to take keyboard input once it closes: inputs
   * still focus on click and show a caret, but typing does nothing until the
   * window is reloaded. Leaving a team was confirmed that way, so the
   * "Join with a code" box that appears next was dead until a refresh.
   * Anything that asks before acting goes through here instead.
   */
  async function askConfirm({ title = 'Confirm', message = '', okLabel = 'OK' } = {}) {
    if (!ask || !askInput) return window.confirm(message || title);
    return (await askText({ title, message, okLabel, input: false })) !== null;
  }
  window.apexConfirm = askConfirm;
  function askDone(answer) {
    if (!ask || ask.hidden) return;
    ask.hidden = true;
    const resolve = askResolve;
    askResolve = null;
    if (resolve) resolve(answer);
  }
  if (ask) {
    $('#ask-ok').addEventListener('click', () => askDone(askInput.value.trim()));
    for (const sel of ['#ask-cancel', '#ask-close', '#ask-scrim']) {
      $(sel).addEventListener('click', () => askDone(null));
    }
    askInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        askDone(askInput.value.trim());
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') askDone(null);
    });
  }

  // --- Rendering -----------------------------------------------------------

  // Latest known status/settings — the in-game buttons depend on both.
  let lastStatus = { running: false };
  let lastIngameEnabled = false;
  /*
   * The overlay catalog as main last handed it over: `{ id, label, group, … }`.
   * Held because the Admin pane's overlay table has to list every widget the
   * app HAS, not just the ones the usage rows mention — a widget nobody has
   * ever switched on is precisely the row worth reading, and it can only come
   * from the catalog. Empty until the first render, which is fine: the table
   * then falls back to the ids the server returned.
   */
  let lastOverlays = [];

  /*
   * The Streamers tab's live preview: the real Stream Chat OBS page in an
   * iframe, as the Overlays widget page shows any widget — only while the
   * overlays run AND the tab is on screen, so a hidden tab never holds a chat
   * socket open. preview=1 keeps it out of the "overlays in use" count,
   * autohide=0 draws it on the sim's menus too, audio=off keeps the panel quiet.
   * Read from the DOM rather than from showView's state, so calling this from
   * renderStatus at start-up cannot touch a binding declared further down.
   */
  const STREAM_PREVIEW_SIZE = [420, 560];
  function renderStreamPreview() {
    const stage = document.getElementById('stw-stage');
    const frame = document.getElementById('stw-frame');
    const fit = document.getElementById('stw-fit');
    const off = document.getElementById('stw-off');
    if (!stage || !frame || !fit || !off) return;
    const view = document.querySelector('[data-view="streamers"]');
    const onScreen = !!view && view.getAttribute('data-active') === 'true';
    const chat = lastOverlays.find((o) => o && o.group === 'streaming' && o.url);
    const want = lastStatus.running && onScreen && chat
      ? `${chat.url}${chat.url.includes('?') ? '&' : '?'}preview=1&autohide=0&audio=off`
      : '';
    if (frame.dataset.src !== want) {
      frame.dataset.src = want;
      // about:blank rather than no src: a stopped server must drop the old
      // page's socket, not leave it retrying.
      frame.src = want || 'about:blank';
    }
    frame.hidden = !want;
    off.hidden = !!want;
    off.textContent = !lastStatus.running || !chat
      ? 'Press Start at the top to see your chat live.'
      : 'Open the Streamers tab to see your chat live.';
    stage.dataset.state = want ? 'live' : 'off';
    if (want) {
      const [w, h] = STREAM_PREVIEW_SIZE;
      const box = stage.getBoundingClientRect();
      const sc = Math.min(1, Math.max(120, (box.width || 560) - 48) / w, Math.max(120, (box.height || 480) - 48) / h);
      frame.style.width = `${w}px`;
      frame.style.height = `${h}px`;
      frame.style.transform = sc < 1 ? `scale(${sc})` : '';
      fit.style.width = `${Math.round(w * sc)}px`;
      fit.style.height = `${Math.round(h * sc)}px`;
    }
  }

  function syncIngameControls() {
    // Editing needs a live in-game layer: server running + display enabled.
    const canEdit = !!lastStatus.running && lastIngameEnabled;
    const editing = !!lastStatus.ingameEditing;
    igEditBtn.disabled = !canEdit;
    igRefreshBtn.disabled = !canEdit;
    igEditBtn.textContent = editing ? 'Finish editing' : 'Edit layout';
    igEditBtn.setAttribute('data-active', String(editing));
    // Disabled buttons still show their tooltip: say what unlocks it.
    igEditBtn.title = !lastIngameEnabled
      ? 'Turn on Show in game first'
      : !lastStatus.running
        ? 'Press Start first'
        : '';
  }

  function renderStatus(status) {
    lastStatus = status;
    const feed = status.running ? status.feed || 'no-data' : 'stopped';
    feedPill.setAttribute('data-feed', feed);
    feedText.textContent = FEED_LABEL[feed] || feed.toUpperCase();
    powerBtn.textContent = status.running ? 'Stop' : 'Start';
    powerBtn.title = status.running
      ? 'Stop the overlays and the live data feed'
      : 'Start the overlays and live data';
    powerBtn.setAttribute('data-running', String(!!status.running));

    // Surface a start-up failure (e.g. busy port) as a persistent banner.
    if (status.error && !status.running) {
      errorText.textContent = status.error;
      errorBanner.hidden = false;
    } else {
      errorBanner.hidden = true;
    }
    syncIngameControls();
    renderVrStatus(status);
    renderTrainingStatus(status);
    renderShellStatus(status, feed);
    if (overlayGallery) overlayGallery.status(status);
    if (trainingGallery) trainingGallery.status(status);
    renderStreamPreview();
    if (vrGallery) vrGallery.status(status);
    // The partner's skin designer previews real widgets: it needs the server.
    window.ApexSkinDesigner?.status?.(status);
  }

  // --- VR headset panel ---------------------------------------------------

  /** One sentence on where the headset panel is up to. */
  let lastVr = null;

  function renderVrStatus(status) {
    const vr = (status && status.vr) || { state: 'off' };
    let text;
    if (!lastVr || !lastVr.enabled) {
      // The pill beside this already says off; say what switching on does.
      text = 'Switch it on and the panels go up as soon as SteamVR is running.';
    } else if (!status.running) {
      text = 'Press Start and the panel goes up as soon as SteamVR is running.';
    } else if (vr.state === 'connected') {
      text = `In your headset${vr.runtime ? ` (SteamVR ${vr.runtime})` : ''}.`;
      if (vr.fps > 0) text += ` Updating ${vr.fps} times a second, ${vr.uploadMs} ms each.`;
    } else if (vr.state === 'unavailable') {
      text = 'SteamVR is not installed on this PC — install it from Steam, it is free.';
    } else if (vr.state === 'error') {
      text = `SteamVR problem: ${vr.detail || 'unknown'}. Trying again shortly.`;
    } else {
      text = IS_LMU
        ? 'Waiting for SteamVR — start LMU with the SteamVR launch option and the panel appears.'
        : SIM === 'r3e'
          ? "Waiting for SteamVR — start RaceRoom in its SteamVR mode (Steam's VR launch option) and the panel appears."
          : 'Waiting for SteamVR — start iRacing in VR with SteamVR as the runtime (OpenVR, or OpenXR on SteamVR) and the panel appears.';
    }
    vrStatus.textContent = text;
  }

  /** The panel the placement controls are editing: the one open on the VR tab (null = none). */
  let vrAdjustId = null;

  /**
   * Whether a headset widget is offered in this sim: the Overlays list is
   * main's catalog already filtered by `sims` (overlaysForUi), so an id it
   * does not carry — the MFD, damage, reference pace in iRacing — is not
   * listed here either. Before that list has arrived nothing is filtered;
   * renderOverlays redraws this card when it lands.
   */
  function vrOffered(id) {
    if (!lastOverlays.length) return IS_LMU;
    return lastOverlays.some((o) => o && o.id === id);
  }

  let lastVrSettings = null;

  function renderVrSettings(settings) {
    lastVrSettings = settings;
    const vr = settings.vr || {};
    lastVr = vr;
    vrToggle.checked = !!vr.enabled;
    // The strip's switch lights like the Overlays page's destinations.
    const power = vrToggle.closest('.ovd__dest');
    if (power) power.dataset.on = String(!!vr.enabled);
    const widgets = vr.widgets || {};
    const ids = Object.keys(widgets).filter(vrOffered);

    // One card per widget the headset can show in this sim, each opening its
    // own page (vr-gallery.js). Rebuilt whole: every change comes back here.
    if (vrGallery) vrGallery.render(vr, lastOverlays, vrOffered);
    // The open panel can be one this sim no longer offers (vr-gallery.js
    // closes it); the sliders then edit nothing.
    if (vrAdjustId && !ids.includes(vrAdjustId)) vrAdjustId = null;
    vrResetBtn.disabled = !vrAdjustId;
    renderVrSliders();

    vrMfdOff.hidden = !!(widgets.mfd && widgets.mfd.on);
    vrMfdHide.value = String(vr.mfdHideSec || 3);
  }

  /** Fill the placement controls from the picked widget's settings. */
  function renderVrSliders() {
    const w = vrAdjustId && lastVr && lastVr.widgets ? lastVr.widgets[vrAdjustId] : null;
    if (!w) return;
    for (const { key, scale, range, echo } of VR_SLIDERS) {
      // Leave a slider alone while it is being dragged.
      if (document.activeElement === range) continue;
      const v = Math.round((w[key] ?? 0) * scale);
      range.value = String(v);
      echo.textContent = String(v);
    }
  }

  /**
   * The footer status bar. Reads the same status object the nav pill does —
   * deliberately no second source of truth, so the two can never disagree about
   * whether the feed is live.
   *
   * This used to also drive three dashboard stat tiles (feed, port, update
   * rate). The design system spends that strip on driver stats instead, and
   * those three were the same three facts this footer already carries — so the
   * tiles went and the footer stayed.
   */
  function renderShellStatus(status, feed) {
    const label = FEED_LABEL[feed] || feed.toUpperCase();
    setText('#foot-feed-text', label);
    setAttr('#foot-feed', 'data-feed', feed);

    const port = status.port || Number(portInput.value) || null;
    setText('#foot-url', port ? `127.0.0.1:${port}` : '—');

    // The provider is only meaningful while the server is up; "demo" is a feed
    // state rather than a source, so it is named as such instead of as a sim.
    setText(
      '#foot-source',
      !status.running
        ? 'press Start for live data'
        : feed === 'demo'
          ? 'sample data'
          : `${SIM_NAME} · ${rateRange.value} Hz`,
    );
  }

  /**
   * The Dashboard's destination cards, fed by settings rather than by the lap
   * database: how many overlays are ready for OBS (the On stream card), and the
   * hotkey line under On my screen.
   */
  function renderShellSettings(settings) {
    const on = Object.values(settings.enabledOverlays || {}).filter(Boolean).length;
    const total = Object.keys(settings.enabledOverlays || {}).length;
    setText('#stat-widgets', total ? `${on} of ${total}` : '—');
    const key = settings.ingameToggleShortcut;
    setText(
      '#dbd-screen-hint',
      key ? `Over the game · ${key} cycles shown, off, edit` : 'Drawn over the game while you drive',
    );
    // The cards light like the Overlays page's destinations.
    for (const input of [ingameToggle, ingameAutoToggle]) {
      const card = input && input.closest('.ovd__dest');
      if (card) card.dataset.on = String(!!input.checked);
    }
  }

  function setText(sel, text) {
    const el = $(sel);
    if (el) el.textContent = text;
  }

  function setAttr(sel, name, value) {
    const el = $(sel);
    if (el) el.setAttribute(name, value);
  }

  function renderSettings(settings) {
    portInput.value = settings.httpPort;
    portEcho.textContent = settings.httpPort;
    rateRange.value = settings.updateRateHz;
    rateEcho.textContent = settings.updateRateHz;
    demoToggle.checked = !!settings.forceSimulator;
    bgRange.value = settings.panelOpacity;
    bgEcho.textContent = settings.panelOpacity;
    textRange.value = textPtFromScale(settings.textScale);
    textEcho.textContent = textPtFromScale(settings.textScale);
    radarIconsRange.value = settings.radarIconScale;
    radarIconsEcho.textContent = settings.radarIconScale;
    glowToggle.checked = settings.changeGlow !== false;
    // Ships OFF, so plain truthiness rather than the !== false idiom.
    mfdFadeToggle.checked = !!settings.mfdAutoFade;
    if (irPitToggle) irPitToggle.checked = settings.iracingPitCommands === true;
    if (irPitPerTyreToggle) irPitPerTyreToggle.checked = settings.iracingPitPerTyre === true;
    if (startupToggle) startupToggle.checked = !!settings.launchOnStartup;
    // Ships ON, so the !== false idiom: an old config with no key means on.
    if (webRelayToggle) webRelayToggle.checked = settings.webRelay !== false;
    if (companionToggle) companionToggle.checked = settings.companion !== false; // ships ON too
    if (speedUnit) speedUnit.value = settings.speedUnit === 'mph' ? 'mph' : 'kph';
    if (tempUnit) tempUnit.value = settings.tempUnit === 'f' ? 'f' : 'c';
    // The board's conditions card quotes temperatures in the same unit.
    window.APEX_BOARD_CONDITIONS?.setTempUnit(settings.tempUnit);
    audioToggle.checked = settings.audioCues !== false;
    audioRange.value = settings.audioVolume;
    audioEcho.textContent = settings.audioVolume;
    sponsorsToggle.checked = !!settings.sponsorsEnabled;
    sponsorRange.value = settings.sponsorIntervalSec;
    sponsorEcho.textContent = settings.sponsorIntervalSec;
    ingameToggle.checked = !!settings.ingameEnabled;
    // Missing (pre-update config) reads as ON — the setting ships enabled.
    ingameAutoToggle.checked = settings.ingameAutoHide !== false;
    // Ships OFF: a stream must not start hiding its overlays on an update.
    obsAutoToggle.checked = !!settings.obsAutoHide;
    // Ships OFF, so the plain truthiness test rather than `!== false`.
    ingameDockToggle.checked = !!settings.ingameMagneticDock;
    // Ships ON, so absent reads as on.
    if (ingameEdgeBarToggle) ingameEdgeBarToggle.checked = settings.ingameEdgeBar !== false;
    lastIngameEnabled = !!settings.ingameEnabled;
    // Overlays tab: say so when In game ticks cannot show anything yet.
    if (ovIngameOff) ovIngameOff.hidden = lastIngameEnabled;
    if (!capturingHotkey) renderHotkey(settings.ingameToggleShortcut);
    syncIngameControls();
    renderVrSettings(settings);
    renderShellSettings(settings);
    adoptTrainingMode(settings);
  }

  // --- In-game toggle hotkey capture --------------------------------------

  let capturingHotkey = false;
  let lastShortcut = 'F8';

  function renderHotkey(accel) {
    lastShortcut = accel || '';
    igHotkeyBtn.textContent = accel || 'Click to set';
    igHotkeyBtn.setAttribute('data-empty', String(!accel));
  }

  // Map a keydown event to an Electron accelerator string, or null if the key
  // is only a modifier / not bindable on its own.
  function eventToAccelerator(e) {
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Super');

    let key = e.key;
    if (key === 'Control' || key === 'Alt' || key === 'Shift' || key === 'Meta') {
      return null; // a bare modifier — wait for the real key
    }
    if (key === ' ' || key === 'Spacebar') key = 'Space';
    else if (key === '+') key = 'Plus';
    else if (/^F\d{1,2}$/.test(key)) {
      /* function keys pass through as-is */
    } else if (key.length === 1) {
      key = key.toUpperCase();
    } else {
      // Named keys (ArrowUp, Escape, Tab, …) — Electron accepts most verbatim.
      key = key.charAt(0).toUpperCase() + key.slice(1);
    }
    return [...mods, key].join('+');
  }

  async function commitHotkey(accel) {
    const state = await window.apex.updateSettings({ ingameToggleShortcut: accel });
    renderHotkey(state.settings.ingameToggleShortcut);
  }

  /**
   * The card's own background slider — this widget's exception to the global
   * "Widget background" one in Appearance.
   *
   * It exists for a layout the global slider cannot express: the whole set faded
   * to 50% so the track shows through, except the one panel that has to be read
   * at a glance, which stays solid. Which panel that is differs per driver and
   * per session, so it is an edit on one card rather than a second global mode.
   *
   * Two states, and the difference matters:
   *   AUTO   no override. The slider SHOWS the global value and follows it as
   *          the operator drags the global one — it is a preview of what this
   *          widget is doing, not a stale copy.
   *   own    an override. The widget ignores the global entirely, at any value,
   *          including one that happens to equal it right now.
   *
   * Touching the slider takes the widget out of Auto; the button beside it puts
   * it back. Without that button an override could only be approximated by
   * dragging back to whatever the global happens to be, which would then stop
   * tracking the global the moment it moved.
   */
  /**
   * How much of the field the standings tower draws.
   *
   * A full grid is 20-30 rows: right for a broadcast, far too much screen for
   * someone driving. Rather than a list of layout presets, the view is composed
   * from the leaders plus a window around you, counted either inside your class
   * or across the field — so "three in front, three behind" and "top ten of
   * each class" are the same three numbers with different values, and anything
   * between them works without anyone having thought of it first.
   *
   * Only the standings card gets this (see `view` in overlaysForUi).
   */
  function standingsRow(o) {
    const wrap = document.createElement('div');
    wrap.className = 'ovcard__view';

    const v = o.view;

    // Sends one field; main merges it over the rest, so the row never has to
    // restate the whole object and two controls cannot race each other.
    const send = async (patch) => {
      await window.apex.updateSettings({ standings: patch });
    };

    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'SHOW';

    const limit = document.createElement('select');
    limit.className = 'field__input field__input--inline';
    limit.id = 'standings-limit';
    for (const [value, text] of [
      ['all', 'Whole field'],
      ['custom', 'Just these cars…'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      limit.appendChild(opt);
    }
    limit.value = v.limit;
    limit.title = 'How much of the field the standings tower draws';

    // The four numbers, hidden wholesale while the tower shows everything —
    // there is nothing to tune in that state, and four disabled spinners read
    // as a broken card rather than an inapplicable one.
    const detail = document.createElement('div');
    detail.className = 'ovcard__view-detail';

    const num = (id, key, text, hint) => {
      const field = document.createElement('label');
      field.className = 'ovcard__view-num';
      const cap = document.createElement('span');
      cap.className = 'ovcard__view-cap';
      cap.textContent = text;
      const input = document.createElement('input');
      input.className = 'field__input';
      input.id = id;
      input.type = 'number';
      input.min = '0';
      input.max = '30';
      input.step = '1';
      input.value = String(v[key]);
      input.title = hint;
      input.addEventListener('change', () => {
        let n = parseInt(input.value, 10);
        if (!Number.isFinite(n)) n = 0;
        n = Math.min(30, Math.max(0, n));
        input.value = String(n);
        void send({ [key]: n });
      });
      field.appendChild(cap);
      field.appendChild(input);
      return field;
    };

    const scope = document.createElement('select');
    // Short labels on purpose: this sits in a half-width cell on a card, and a
    // clipped option is worse than a terse one.
    scope.className = 'field__input';
    scope.id = 'standings-scope';
    for (const [value, text] of [
      ['class', 'My class'],
      ['field', 'All classes'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      scope.appendChild(opt);
    }
    scope.value = v.scope;
    scope.title =
      'Whether the counts below mean cars in your own class, or cars anywhere in the field';
    scope.addEventListener('change', () => void send({ scope: scope.value }));

    const scopeWrap = document.createElement('label');
    scopeWrap.className = 'ovcard__view-num';
    const scopeCap = document.createElement('span');
    scopeCap.className = 'ovcard__view-cap';
    scopeCap.textContent = 'Counted';
    scopeWrap.appendChild(scopeCap);
    scopeWrap.appendChild(scope);

    detail.appendChild(num('standings-top', 'top', 'Leaders', 'Cars at the front, always shown'));
    detail.appendChild(num('standings-ahead', 'ahead', 'Ahead', 'Cars in front of you'));
    detail.appendChild(num('standings-behind', 'behind', 'Behind', 'Cars behind you'));
    detail.appendChild(scopeWrap);

    const paint = () => {
      detail.hidden = limit.value !== 'custom';
    };
    limit.addEventListener('change', () => {
      paint();
      void send({ limit: limit.value });
    });
    paint();

    const head = document.createElement('div');
    head.className = 'ovcard__view-head';
    head.appendChild(label);
    head.appendChild(limit);

    // What the GAP column counts. Its own row rather than part of the detail
    // block above: this applies to every row the tower draws, so it must stay
    // reachable while the tower is showing the whole field.
    const gapLabel = document.createElement('span');
    gapLabel.className = 'ovcard__bg-label';
    gapLabel.textContent = 'GAP';

    const gap = document.createElement('select');
    gap.className = 'field__input field__input--inline';
    gap.id = 'standings-gap';
    for (const [value, text] of [
      ['leader', 'To the leader'],
      ['ahead', 'To the car ahead'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      gap.appendChild(opt);
    }
    gap.value = v.gap;
    gap.title =
      'Whether the GAP column counts the cumulative gap to the class leader, ' +
      'or the interval to the car directly in front';
    gap.addEventListener('change', () => void send({ gap: gap.value }));

    const gapHead = document.createElement('div');
    gapHead.className = 'ovcard__view-head';
    gapHead.appendChild(gapLabel);
    gapHead.appendChild(gap);

    // What the fastest-lap banner reports. Also its own row, and for the same
    // reason as GAP: it is a fact about the race rather than about the panel's
    // composition, so it has to stay reachable however much of the field is
    // showing.
    const flLabel = document.createElement('span');
    flLabel.className = 'ovcard__bg-label';
    // "FASTEST", not "FASTEST LAP": the labels in this card set the width every
    // dropdown aligns to (see .ovcard__view-head), and the longer wording buys
    // nothing next to a control that says "Fastest overall".
    flLabel.textContent = 'FASTEST';

    const fastest = document.createElement('select');
    fastest.className = 'field__input field__input--inline';
    fastest.id = 'standings-fastest';
    for (const [value, text] of [
      ['class', 'Fastest in each class'],
      ['overall', 'Fastest overall'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      fastest.appendChild(opt);
    }
    fastest.value = v.fastest;
    fastest.title =
      'Whether the banner reports one fastest lap per class, or the single ' +
      'fastest lap of the race — in a multiclass field the overall fastest ' +
      'always belongs to the quickest category';
    fastest.addEventListener('change', () => void send({ fastest: fastest.value }));

    const flHead = document.createElement('div');
    flHead.className = 'ovcard__view-head';
    flHead.appendChild(flLabel);
    flHead.appendChild(fastest);

    // Which position the panel header reports. Its own row for the same reason
    // again: it is a fact about the driver's race, not about how many rows are
    // drawn, and in a multiclass field it is the setting that decides whether
    // the biggest number on the panel is the one being raced for.
    const posLabel = document.createElement('span');
    posLabel.className = 'ovcard__bg-label';
    posLabel.textContent = 'POSITION';

    const pos = document.createElement('select');
    pos.className = 'field__input field__input--inline';
    pos.id = 'standings-pos';
    for (const [value, text] of [
      ['overall', 'In the field'],
      ['class', 'In my class'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      pos.appendChild(opt);
    }
    // Defensive default: a config written by an older build has no `pos` at all,
    // and a select handed undefined shows an empty box rather than a setting.
    pos.value = v.pos === 'class' ? 'class' : 'overall';
    pos.title =
      'Whether the number in the standings header is your place in the whole ' +
      'field or in your own class — in a multiclass race a GT3 running 35th ' +
      'of 38 can be leading its class';
    pos.addEventListener('change', () => void send({ pos: pos.value }));

    const posHead = document.createElement('div');
    posHead.className = 'ovcard__view-head';
    posHead.appendChild(posLabel);
    posHead.appendChild(pos);

    // How precisely the GAP/INT column is read. Directly under GAP, because it
    // is a fact about that same column and the two are set together.
    const dpLabel = document.createElement('span');
    dpLabel.className = 'ovcard__bg-label';
    // "DECIMALS", not "PRECISION": the label column has a 58px floor sized to
    // clear the longest of these (see .ovcard__view-head), and a ninth character
    // would push this one dropdown out of line with the other four.
    dpLabel.textContent = 'DECIMALS';

    const decimals = document.createElement('select');
    decimals.className = 'field__input field__input--inline';
    decimals.id = 'standings-decimals';
    for (const [value, text] of [
      ['3', '+1.234  (thousandths)'],
      ['2', '+1.23  (hundredths)'],
      ['1', '+1.2  (tenths)'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      decimals.appendChild(opt);
    }
    // Defensive default, same idiom as POSITION below: a config written by an
    // older build has no `decimals` at all, and a select handed undefined shows
    // an empty box rather than a setting.
    decimals.value = String(v.decimals === 1 || v.decimals === 2 ? v.decimals : 3);
    decimals.title =
      'How many decimal places the GAP column shows. The third one changes ' +
      'every frame whatever the cars are doing, so fewer places is often the ' +
      'more readable number — and the column hands the width it saves to the ' +
      'driver names';
    decimals.addEventListener('change', () =>
      void send({ decimals: parseInt(decimals.value, 10) })
    );

    const dpHead = document.createElement('div');
    dpHead.className = 'ovcard__view-head';
    dpHead.appendChild(dpLabel);
    dpHead.appendChild(decimals);

    // How the driver names are written. Its own row for the same reason as the
    // rest: it applies to every row the tower draws, however many that is.
    const nmLabel = document.createElement('span');
    nmLabel.className = 'ovcard__bg-label';
    nmLabel.textContent = 'NAMES';

    const names = document.createElement('select');
    names.className = 'field__input field__input--inline';
    names.id = 'standings-names';
    // The options are the abbreviation itself rather than a description of it —
    // "Initial and surname" is a sentence you have to decode, "M.Haskins" is the
    // thing that will be on the screen.
    for (const [value, text] of [
      ['full', 'Matt Haskins  (in full)'],
      ['surname', 'M.Haskins'],
      ['forename', 'Matt.H'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      names.appendChild(opt);
    }
    names.value = v.names === 'surname' || v.names === 'forename' ? v.names : 'full';
    names.title =
      'How driver names are written in the tower. Abbreviating also stands the ' +
      'rating marks down so the name actually gets the room — the car badge ' +
      'stays, the ratings are in the relative panel, and the name in full is ' +
      "always on the row's tooltip";
    names.addEventListener('change', () => void send({ names: names.value }));

    const nmHead = document.createElement('div');
    nmHead.className = 'ovcard__view-head';
    nmHead.appendChild(nmLabel);
    nmHead.appendChild(names);

    // The optional last-5-average column. Its own row like GAP and NAMES —
    // it applies to every row the tower draws, however many are showing.
    const avgLabel = document.createElement('span');
    avgLabel.className = 'ovcard__bg-label';
    avgLabel.textContent = 'AVG';

    const avg = document.createElement('select');
    avg.className = 'field__input field__input--inline';
    avg.id = 'standings-avg';
    for (const [value, text] of [
      ['off', 'Hidden'],
      ['on', 'Last 5 laps'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      avg.appendChild(opt);
    }
    // Defensive default, same idiom as DECIMALS: a config written by an older
    // build has no `avg` at all.
    avg.value = v.avg === 'on' ? 'on' : 'off';
    avg.title =
      'Adds an AVG column: the average of each car’s last five laps — the ' +
      'pace they are actually running, next to the one-off BEST. Laps through ' +
      'the pit lane are left out. The in-game panel grows by the column’s ' +
      'width while it is on; an OBS source may need widening';
    avg.addEventListener('change', () => void send({ avg: avg.value }));

    const avgHead = document.createElement('div');
    avgHead.className = 'ovcard__view-head';
    avgHead.appendChild(avgLabel);
    avgHead.appendChild(avg);

    // The outstanding-penalty badge. On by default; its own row like AVG.
    // "PENALTY", not "PENALTIES": the label column's 58px floor is sized for
    // eight characters (see DECIMALS above).
    const penLabel = document.createElement('span');
    penLabel.className = 'ovcard__bg-label';
    penLabel.textContent = 'PENALTY';

    const pen = document.createElement('select');
    pen.className = 'field__input field__input--inline';
    pen.id = 'standings-pen';
    for (const [value, text] of [
      ['on', 'Badge cars that owe one'],
      ['off', 'Hidden'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      pen.appendChild(opt);
    }
    // Defensive default, same idiom as AVG: an older config has no `pen`.
    pen.value = v.pen === 'off' ? 'off' : 'on';
    pen.title =
      'Marks any car with a penalty still to serve, at the end of its name: ' +
      'DT (drive-through) or SG (stop/go) where the game says which, PEN where ' +
      'it does not, and ×2 when a car owes more than one. It clears the moment ' +
      'the penalty is served';
    pen.addEventListener('change', () => void send({ pen: pen.value }));

    const penHead = document.createElement('div');
    penHead.className = 'ovcard__view-head';
    penHead.appendChild(penLabel);
    penHead.appendChild(pen);

    // What each row is made of: the columns, then the marks in the driver
    // cell. Every one on by default (the tower as it has always looked); the
    // width a column gives up goes to the driver names, which is the point —
    // at a big text size the names are what was being cut. Two chip rows
    // rather than eleven more dropdowns.
    const colsHead = viewChipsRow('COLUMNS', 'standings-col', [
      { key: 'place', text: 'POS', title: 'The position column (place in class)' },
      { key: 'gained', text: '±', title: 'Places gained or lost in class since the start' },
      { key: 'gapcol', text: 'GAP', title: 'The gap column (what it counts is the GAP setting below)' },
      { key: 'last', text: 'LAST', title: 'Each car’s last lap' },
      { key: 'best', text: 'BEST', title: 'Each car’s best lap' },
      { key: 've', text: 'VE', title: 'Virtual energy left, with a thin bar. Le Mans Ultimate only', sims: 'lmu' },
      {
        key: 'damage',
        text: 'DMG',
        title:
          'Each car’s body damage as a percentage: amber for light, red for heavy, ' +
          'and a red mark when a part has come off. Built from the game’s coarse ' +
          'dent levels, so it moves in steps of about 6% and does not count ' +
          'suspension. Off by default. Le Mans Ultimate only',
        sims: 'lmu',
        defaultOff: true,
      },
      {
        key: 'incidents',
        text: 'INC',
        title:
          'Incident points, written like 4x: amber near the incident limit, red at it. ' +
          'iRacing hides other drivers’ points while an official session is running, ' +
          'so there only your own row shows a number and the rest stay blank until ' +
          'the result is official. ' +
          'Off by default. iRacing only',
        sims: 'iracing',
        defaultOff: true,
      },
      { key: 'pit', text: 'PIT', title: 'The P flag on cars in the pit lane' },
    ], v, (key, val) => {
      if (key === 'gapcol') paintGap(val);
      void send({ [key]: val });
    });
    const marksHead = viewChipsRow('DRIVER', 'standings-mark', [
      { key: 'num', text: '#', title: 'The car number before the name' },
      { key: 'brand', text: 'BRAND', title: 'The manufacturer badge' },
      { key: 'ratings', text: 'RATINGS', title: 'The Driver Rating plaque and the safety badge. Le Mans Ultimate only', sims: 'lmu' },
    ], v, (key, val) => void send({ [key]: val }));

    // GAP and DECIMALS only mean something while there is a gap column.
    const paintGap = (val) => {
      gapHead.hidden = val === 'off';
      dpHead.hidden = val === 'off';
    };
    paintGap(v.gapcol === 'off' ? 'off' : 'on');

    wrap.appendChild(head);
    wrap.appendChild(detail);
    wrap.appendChild(colsHead);
    wrap.appendChild(marksHead);
    wrap.appendChild(gapHead);
    wrap.appendChild(dpHead);
    wrap.appendChild(nmHead);
    wrap.appendChild(avgHead);
    wrap.appendChild(penHead);
    // Rating columns, tagged so they only appear in iRacing and RaceRoom mode
    // (hub.css). The same three settings mean iRating / iR ± / licence in
    // iRacing and Rating / Rating ± / Reputation in RaceRoom (RANKED_ROWS).
    wrap.appendChild(irOnOffRow(RANKED_ROWS.ir.label, 'standings-ir', v.ir, 'Shown',
      RANKED_ROWS.ir.standings,
      (val) => void send({ ir: val })));
    wrap.appendChild(irOnOffRow(RANKED_ROWS.irdelta.label, 'standings-irdelta', v.irdelta, 'Shown in races',
      RANKED_ROWS.irdelta.standings,
      (val) => void send({ irdelta: val })));
    wrap.appendChild(irOnOffRow(RANKED_ROWS.lic.label, 'standings-lic', v.lic, 'Shown',
      RANKED_ROWS.lic.standings,
      (val) => void send({ lic: val })));
    wrap.appendChild(flagRow('standings-flag', v.flag,
      'Each driver’s nationality flag before their name, from their iRacing profile. iRacing only',
      (val) => void send({ flag: val })));
    wrap.appendChild(flHead);
    wrap.appendChild(posHead);
    return wrap;
  }

  /**
   * The relative card's view controls: which columns it draws (VE — LMU only —
   * the gap, the pit flag, the car number; chips, as on the standings card),
   * and the outstanding-penalty badge, the same switch (and the same wording)
   * as the standings card's PENALTY row, so a driver who has set one already
   * knows the other. Persisted on `settings.relative`; an OBS source pins them
   * with `?relative=pen=off,ve=off`.
   */
  function relativeRow(o) {
    const wrap = document.createElement('div');
    wrap.className = 'ovcard__view';
    const v = o.relativeView || {};

    wrap.appendChild(viewChipsRow('COLUMNS', 'relative-col', [
      { key: 've', text: 'VE', title: 'Virtual energy left for each nearby car, with a thin bar. Le Mans Ultimate only', sims: 'lmu' },
      { key: 'gap', text: 'GAP', title: 'The time gap to each car' },
      { key: 'pit', text: 'PIT', title: 'The P flag on cars in the pit lane' },
      { key: 'num', text: '#', title: 'The car number before the name' },
    ], v, (key, val) => void window.apex.updateSettings({ relative: { [key]: val } })));

    const penLabel = document.createElement('span');
    penLabel.className = 'ovcard__bg-label';
    penLabel.textContent = 'PENALTY';

    const pen = document.createElement('select');
    pen.className = 'field__input field__input--inline';
    pen.id = 'relative-pen';
    for (const [value, text] of [
      ['on', 'Badge cars that owe one'],
      ['off', 'Hidden'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      pen.appendChild(opt);
    }
    pen.value = v.pen === 'off' ? 'off' : 'on';
    pen.title =
      'Marks any car near you with a penalty still to serve, at the end of its ' +
      'name: DT (drive-through) or SG (stop/go) where the game says which, PEN ' +
      'where it does not, and ×2 when a car owes more than one. It clears the ' +
      'moment the penalty is served';
    pen.addEventListener('change', () => {
      void window.apex.updateSettings({ relative: { pen: pen.value } });
    });

    const penHead = document.createElement('div');
    penHead.className = 'ovcard__view-head';
    penHead.appendChild(penLabel);
    penHead.appendChild(pen);
    wrap.appendChild(penHead);
    // Making room for the blue-flag banner (relative.js alertMode).
    const alertSel = document.createElement('select');
    alertSel.className = 'field__input field__input--inline';
    alertSel.id = 'relative-alert';
    for (const [value, text] of [
      ['down', 'Grow downwards'],
      ['up', 'Grow upwards'],
      ['row', 'Take the place of a row'],
    ]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      alertSel.appendChild(opt);
    }
    alertSel.value = v.alert === 'row' || v.alert === 'up' ? v.alert : 'down';
    alertSel.title =
      'When a faster car arrives a blue-flag line appears above the table. Grow ' +
      'downwards or upwards to make room for it, or keep the panel the same size ' +
      'and give up the row furthest from you while it shows. Growing upwards keeps ' +
      'the bottom edge still; in OBS, leave room above the widget in the source';
    alertSel.setAttribute('aria-label', 'Relative: making room for the blue-flag line');
    alertSel.addEventListener('change', () => {
      void window.apex.updateSettings({ relative: { alert: alertSel.value } });
    });
    const alertLabel = document.createElement('span');
    alertLabel.className = 'ovcard__bg-label';
    alertLabel.textContent = 'BLUE FLAG LINE';
    const alertHead = document.createElement('div');
    alertHead.className = 'ovcard__view-head';
    alertHead.appendChild(alertLabel);
    alertHead.appendChild(alertSel);
    wrap.appendChild(alertHead);

    wrap.appendChild(irOnOffRow(RANKED_ROWS.ir.label, 'relative-ir', v.ir, 'Shown',
      RANKED_ROWS.ir.relative,
      (val) => void window.apex.updateSettings({ relative: { ir: val } })));
    wrap.appendChild(irOnOffRow(RANKED_ROWS.lic.label, 'relative-lic', v.lic, 'Shown',
      RANKED_ROWS.lic.relative,
      (val) => void window.apex.updateSettings({ relative: { lic: val } })));
    wrap.appendChild(flagRow('relative-flag', v.flag,
      'Each nearby driver’s nationality flag before their name, from their iRacing profile. iRacing only',
      (val) => void window.apex.updateSettings({ relative: { flag: val } })));
    return wrap;
  }

  /**
   * The MFD's Screens editor: which pages the Screens style flicks through, in
   * what order, which one it rests on, and how long after the last MFD input it
   * goes back there.
   *
   * Self-contained on purpose — it takes the card's `o` (it reads
   * `o.mfdScreens`, `o.design` and `o.id`) and touches nothing else, so it can be
   * dropped into any page that shows the MFD's settings. It shows only while the
   * STYLE dropdown (`#design-<id>`) is on Screens, and follows that dropdown
   * live. Every change sends the whole `mfdScreens` block; main merges and
   * normalises it (server/mfdScreens.normalizeMfdScreens), and the panel follows
   * the change at once — no restart, every surface.
   */
  function mfdScreensRow(o) {
    const PAGES = [
      ['relative', 'Relative'],
      ['pit', 'Pit stop'],
      ['tyres', 'Tyres'],
      ['energy', 'Energy & fuel'],
      ['aids', 'Aids'],
    ];
    const RETURNS = [
      [0, 'Never'],
      [5, 'After 5 s'],
      [8, 'After 8 s'],
      [10, 'After 10 s'],
      [15, 'After 15 s'],
      [20, 'After 20 s'],
      [30, 'After 30 s'],
    ];
    const nameOf = (id) => (PAGES.find((p) => p[0] === id) || [id, id])[1];
    const cfg = o.mfdScreens || {};
    // On pages first, in their order; the rest after, so they can be switched on.
    let on = Array.isArray(cfg.screens) ? cfg.screens.filter((id) => PAGES.some((p) => p[0] === id)) : [];
    if (!on.length) on = PAGES.map((p) => p[0]);
    let order = on.concat(PAGES.map((p) => p[0]).filter((id) => !on.includes(id)));
    let home = cfg.home && on.includes(cfg.home) ? cfg.home : on[0];
    let returnSec = Number.isFinite(cfg.returnSec) ? cfg.returnSec : 8;

    const wrap = document.createElement('div');
    wrap.className = 'ovcard__view mfdscr';
    wrap.dataset.sims = 'lmu';

    const send = () => {
      void window.apex.updateSettings({
        mfdScreens: { screens: order.filter((id) => on.includes(id)), home, returnSec },
      });
    };

    const headLabel = document.createElement('span');
    headLabel.className = 'ovcard__bg-label';
    headLabel.textContent = 'SCREENS';
    const headHint = document.createElement('span');
    headHint.className = 'mfdscr__hint';
    headHint.textContent = 'Tick the pages, order them with ▲ ▼. Flick with the "MFD next / previous screen" bindings or by clicking the page names.';
    const head = document.createElement('div');
    head.className = 'ovcard__view-head';
    head.appendChild(headLabel);
    head.appendChild(headHint);

    const list = document.createElement('ol');
    list.className = 'mfdscr__list';

    const homeSel = document.createElement('select');
    homeSel.className = 'field__input field__input--inline';
    homeSel.id = `mfdscr-home-${o.id}`;
    homeSel.title = 'The page the panel rests on, and goes back to after the return delay';

    const retSel = document.createElement('select');
    retSel.className = 'field__input field__input--inline';
    retSel.id = `mfdscr-return-${o.id}`;
    retSel.title =
      'How long after your last MFD button press (or the mouse leaving the panel) it goes back to the home page';
    for (const [value, text] of RETURNS) {
      const opt = document.createElement('option');
      opt.value = String(value);
      opt.textContent = text;
      retSel.appendChild(opt);
    }
    if (!RETURNS.some((r) => r[0] === returnSec)) {
      const opt = document.createElement('option');
      opt.value = String(returnSec);
      opt.textContent = `After ${returnSec} s`;
      retSel.appendChild(opt);
    }
    retSel.value = String(returnSec);
    retSel.addEventListener('change', () => {
      returnSec = parseInt(retSel.value, 10) || 0;
      send();
    });

    const paint = () => {
      list.textContent = '';
      order.forEach((id, i) => {
        const li = document.createElement('li');
        li.className = 'mfdscr__item';
        li.dataset.screen = id;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.id = `mfdscr-${o.id}-${id}`;
        box.checked = on.includes(id);
        // The last page cannot be switched off: the panel needs something to show.
        box.disabled = box.checked && on.length === 1;
        box.addEventListener('change', () => {
          on = box.checked ? order.filter((k) => k === id || on.includes(k)) : on.filter((k) => k !== id);
          if (!on.includes(home)) home = on[0];
          paint();
          send();
        });
        const lab = document.createElement('label');
        lab.htmlFor = box.id;
        lab.textContent = nameOf(id);
        const move = (dir) => {
          const j = i + dir;
          if (j < 0 || j >= order.length) return;
          const next = order.slice();
          next[i] = order[j];
          next[j] = order[i];
          order = next;
          on = order.filter((k) => on.includes(k));
          paint();
          send();
        };
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'mfdscr__move';
        up.textContent = '▲';
        up.disabled = i === 0;
        up.title = `Move ${nameOf(id)} earlier`;
        up.addEventListener('click', () => move(-1));
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'mfdscr__move';
        down.textContent = '▼';
        down.disabled = i === order.length - 1;
        down.title = `Move ${nameOf(id)} later`;
        down.addEventListener('click', () => move(1));
        li.appendChild(box);
        li.appendChild(lab);
        li.appendChild(up);
        li.appendChild(down);
        list.appendChild(li);
      });
      homeSel.textContent = '';
      for (const id of on) {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = nameOf(id);
        homeSel.appendChild(opt);
      }
      homeSel.value = home;
    };
    homeSel.addEventListener('change', () => {
      home = homeSel.value;
      send();
    });
    paint();

    const row = (labelText, control) => {
      const r = document.createElement('div');
      r.className = 'ovcard__view-head';
      const l = document.createElement('span');
      l.className = 'ovcard__bg-label';
      l.textContent = labelText;
      r.appendChild(l);
      r.appendChild(control);
      return r;
    };

    wrap.appendChild(head);
    wrap.appendChild(list);
    wrap.appendChild(row('HOME', homeSel));
    wrap.appendChild(row('RETURN', retSel));

    // Only meaningful in the Screens style: follow the STYLE dropdown live.
    // One delegated listener for the life of the page (kept on the function, so
    // the builder stays self-contained), pointed at the newest row per widget —
    // cards are re-rendered, and a listener per render would pile up.
    wrap.hidden = o.design !== 'screens';
    if (!mfdScreensRow.rows) {
      mfdScreensRow.rows = new Map();
      document.addEventListener('change', (e) => {
        const m = /^design-(.+)$/.exec((e.target && e.target.id) || '');
        const w = m && mfdScreensRow.rows.get(m[1]);
        if (w) w.hidden = e.target.value !== 'screens';
      });
    }
    mfdScreensRow.rows.set(o.id, wrap);
    return wrap;
  }

  /**
   * The Delta bar's Sectors switch: the purple / green / yellow strip of
   * sector colours under the bar, on (the default) or off. Persisted on
   * `settings.delta`; an OBS source can pin it with `?sectors=on|off`.
   */
  function deltaRow(o) {
    const CHOICES = [
      ['on', 'On'],
      ['off', 'Off'],
    ];
    const row = document.createElement('div');
    row.className = 'ovcard__bg';
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'SECTORS';
    const select = document.createElement('select');
    select.className = 'field__input field__input--inline';
    select.id = `delta-sectors-${o.id}`;
    for (const [value, text] of CHOICES) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      select.appendChild(opt);
    }
    select.value = o.deltaView && o.deltaView.sectors === 'off' ? 'off' : 'on';
    select.title =
      'A strip under the bar with a block for each sector of your lap. Purple is the ' +
      'fastest anyone in your class has done it, green is your own best, yellow is slower';
    select.setAttribute('aria-label', `${o.label} sector colours`);
    select.addEventListener('change', () => {
      void window.apex.updateSettings({ delta: { sectors: select.value } });
    });
    row.appendChild(label);
    row.appendChild(select);
    return row;
  }

  /**
   * The track map's Sector lines choice: a hairline across the road at each
   * timing-sector line — off, in every session that is not a race (the
   * default), or always. Persisted on `settings.trackmap`; an OBS source can
   * pin it with `?sectors=off|practice|always`. The start/finish line is not
   * part of it: that is always drawn.
   */
  function trackmapRow(o) {
    const CHOICES = [
      ['off', 'Off'],
      ['practice', 'Practice only'],
      ['always', 'Always'],
    ];
    const row = document.createElement('div');
    row.className = 'ovcard__bg';
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'SECTOR LINES';
    const select = document.createElement('select');
    select.className = 'field__input field__input--inline';
    select.id = `trackmap-sectors-${o.id}`;
    for (const [value, text] of CHOICES) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      select.appendChild(opt);
    }
    const cur = o.trackmapView && o.trackmapView.sectors;
    select.value = CHOICES.some((c) => c[0] === cur) ? cur : 'practice';
    select.title =
      'A thin line across the track at each sector line. Practice only shows them in ' +
      'practice, qualifying and warm-up and hides them in a race. The start/finish line ' +
      'is always shown. A line appears once a car has crossed it at a new circuit';
    select.setAttribute('aria-label', `${o.label} sector lines`);
    select.addEventListener('change', () => {
      void window.apex.updateSettings({ trackmap: { sectors: select.value } });
    });
    row.appendChild(label);
    row.appendChild(select);
    return row;
  }

  /**
   * The Classic speedo's Centre choice: what sits above the needle's hub —
   * the printed ×1000 r/min, a live delta, or nothing. Shown only while the
   * speedo's Style is Classic, following the STYLE dropdown live the way the
   * MFD's Screens editor does.
   */
  function speedoClassicRow(o) {
    const CHOICES = [
      ['rpm', '×1000 r/min'],
      ['delta', 'Delta (green gaining, red losing)'],
      ['off', 'Nothing'],
    ];
    const row = document.createElement('div');
    row.className = 'ovcard__bg';
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'CENTRE';
    const select = document.createElement('select');
    select.className = 'field__input field__input--inline';
    select.id = `speedo-centre-${o.id}`;
    for (const [value, text] of CHOICES) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      select.appendChild(opt);
    }
    const cur = o.speedoClassic && o.speedoClassic.centre;
    select.value = CHOICES.some((c) => c[0] === cur) ? cur : 'rpm';
    select.title = 'What the Classic dial shows above the needle — applies live, in OBS and in game';
    select.setAttribute('aria-label', `${o.label} centre readout`);
    select.addEventListener('change', () => {
      void window.apex.updateSettings({ speedoClassic: { centre: select.value } });
    });
    row.appendChild(label);
    row.appendChild(select);

    // Every copy of the row follows the STYLE dropdown: the page holds more
    // than one (the card list and the gallery's detail page), and tracking
    // only the newest left the detail page's copy hidden after a re-render.
    row.hidden = o.design !== 'classic';
    row.dataset.speedoCentreFor = o.id;
    if (!speedoClassicRow.listening) {
      speedoClassicRow.listening = true;
      document.addEventListener('change', (e) => {
        const m = /^design-(.+)$/.exec((e.target && e.target.id) || '');
        if (!m) return;
        for (const r of document.querySelectorAll('[data-speedo-centre-for]')) {
          if (r.dataset.speedoCentreFor === m[1]) r.hidden = e.target.value !== 'classic';
        }
      });
    }
    return row;
  }

  /**
   * One on/off view row for a rating column, in the same shape as the PENALTY
   * row. Tagged `data-sims="iracing r3e"` so LMU mode never shows it.
   */
  function irOnOffRow(labelText, id, current, onText, title, onChange) {
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = labelText;
    const sel = document.createElement('select');
    sel.className = 'field__input field__input--inline';
    sel.id = id;
    for (const [value, text] of [['on', onText], ['off', 'Hidden']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      sel.appendChild(opt);
    }
    sel.value = current === 'off' ? 'off' : 'on';
    sel.title = title;
    sel.addEventListener('change', () => onChange(sel.value));
    const head = document.createElement('div');
    head.className = 'ovcard__view-head';
    head.dataset.sims = 'iracing r3e';
    head.appendChild(label);
    head.appendChild(sel);
    return head;
  }

  /**
   * The NATIONALITY row (iRacing only, `data-sims="iracing"`): the same shape
   * as irOnOffRow's, but OFF unless the setting says on — the chip is an
   * option a driver turns on, not part of the tower by default. RaceRoom has
   * no country in its feed, so the row is not offered there.
   */
  function flagRow(id, current, title, onChange) {
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'NATIONALITY';
    const sel = document.createElement('select');
    sel.className = 'field__input field__input--inline';
    sel.id = id;
    for (const [value, text] of [['off', 'Hidden'], ['on', 'Shown']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = text;
      sel.appendChild(opt);
    }
    sel.value = current === 'on' ? 'on' : 'off';
    sel.title = title;
    sel.addEventListener('change', () => onChange(sel.value));
    const head = document.createElement('div');
    head.className = 'ovcard__view-head';
    head.dataset.sims = 'iracing';
    head.appendChild(label);
    head.appendChild(sel);
    return head;
  }

  /**
   * A labelled run of on/off chips — one per element of a widget's row — in
   * place of a full-width dropdown each. The standings tower alone has eleven
   * such switches; eleven more selects would bury the card's real settings.
   *
   * `items` is `[{ key, text, title, sims?, defaultOff? }]`: `key` is the view setting,
   * `text` the chip, `title` its tooltip, and `sims` (e.g. 'lmu') tags a chip
   * for hub.css's per-sim rule the way irOnOffRow's rows are tagged — VE and
   * the LMU rating marks never appear in iRacing or RaceRoom mode. A chip is on
   * unless its setting says 'off' (a `defaultOff` chip: off unless 'on'). Clicking one flips it there and then and
   * calls `onChange(key, 'on' | 'off')`; main merges the one field over the
   * rest, so two chips clicked in quick succession cannot undo each other.
   *
   * Each chip is a real toggle button (`aria-pressed`) with an id of
   * `<idPrefix>-<key>`, so it is reachable and testable like every other
   * control on the card.
   */
  function viewChipsRow(labelText, idPrefix, items, view, onChange) {
    const head = document.createElement('div');
    head.className = 'ovcard__view-head ovcard__view-head--chips';
    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = labelText;
    const chips = document.createElement('div');
    chips.className = 'ovcard__chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', labelText);
    const paint = (btn, on) => {
      btn.setAttribute('data-active', on ? 'true' : 'false');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    };
    for (const it of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'clschip ovcard__chip';
      btn.id = `${idPrefix}-${it.key}`;
      btn.textContent = it.text;
      btn.title = it.title;
      if (it.sims) btn.dataset.sims = it.sims;
      // Most switches are on unless stored off; a `defaultOff` one (DMG, INC) is
      // off unless stored on, so a view without the key shows it off.
      let on = it.defaultOff ? !!view && view[it.key] === 'on' : !view || view[it.key] !== 'off';
      paint(btn, on);
      btn.addEventListener('click', () => {
        on = !on;
        paint(btn, on);
        onChange(it.key, on ? 'on' : 'off');
      });
      chips.appendChild(btn);
    }
    head.appendChild(label);
    head.appendChild(chips);
    return head;
  }

  /**
   * The design dropdown, for widgets whose catalog entry declares `designs`
   * (today: the speedo cluster's Apex / LMP2 skins). Entirely data-driven — the
   * options come off the catalog entry and the choice is stored per widget id in
   * `widgetModes`, so the next widget to grow designs adds a list in main.js and
   * nothing here. Selecting the FIRST (default) entry sends `null`, which
   * removes the stored override instead of pinning the default — a config that
   * never chose anything stays silent about it.
   */
  function designRow(o) {
    const row = document.createElement('div');
    row.className = 'ovcard__bg';
    // Two optional catalog fields, generic like `designs` itself: a list that
    // is not a look (the Delta bar's reference lap) names itself, and one that
    // only means something in some sims tags the row for hub.css's `[data-sims]`
    // rule — the Delta bar's references are iRacing's alone.
    if (Array.isArray(o.designsSims) && o.designsSims.length) row.dataset.sims = o.designsSims.join(' ');

    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = o.designsLabel || 'DESIGN';

    const select = document.createElement('select');
    select.className = 'field__input field__input--inline';
    select.id = `design-${o.id}`;
    for (const d of o.designs) {
      const opt = document.createElement('option');
      opt.value = d.id;
      opt.textContent = d.label;
      select.appendChild(opt);
    }
    select.value = o.design || o.designs[0].id;
    const what = o.designsLabel ? o.designsLabel.toLowerCase() : 'design';
    select.title = `Which ${what} the ${o.label} ${o.designsLabel ? 'uses' : 'draws'} — applies live, in OBS and in game`;
    select.setAttribute('aria-label', `${o.label} ${what}`);
    select.addEventListener('change', () => {
      const value = select.value === o.designs[0].id ? null : select.value;
      void window.apex.updateSettings({ widgetModes: { [o.id]: value } });
    });

    row.appendChild(label);
    row.appendChild(select);
    return row;
  }

  function opacityRow(o) {
    const row = document.createElement('div');
    row.className = 'ovcard__bg';
    const auto = o.opacity === undefined || o.opacity === null;
    // The LIVE global, read off its own slider rather than from the state this
    // card was rendered from: the two sliders are on the same screen, and a card
    // still on Auto has to agree with the one the operator just dragged.
    const globalBg = () => {
      const v = parseInt(bgRange.value, 10);
      return Number.isFinite(v) ? v : (o.globalOpacity ?? 100);
    };

    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'BG';

    const range = document.createElement('input');
    range.className = 'field__range ovcard__bg-range';
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '5';
    range.value = String(auto ? globalBg() : o.opacity);
    range.title = `Background for ${o.label} only`;
    range.setAttribute('aria-label', `${o.label} background opacity`);

    const echo = document.createElement('span');
    echo.className = 'ovcard__bg-echo';

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'ovcard__bg-auto';
    autoBtn.textContent = 'Auto';
    autoBtn.title = 'Follow the global Widget background slider';

    /** Reflect the two states in one place, so they cannot disagree. */
    const paint = (isAuto) => {
      row.setAttribute('data-auto', String(isAuto));
      echo.textContent = `${range.value}%`;
      autoBtn.disabled = isAuto;
      // The echo says WHY the number is what it is; a bare "50%" on a card that
      // is merely following the global reads as an override that isn't there.
      echo.title = isAuto ? 'Following the global slider' : 'This widget only';
    };
    paint(auto);

    range.addEventListener('input', () => {
      paint(false);
      commitWidgetOpacity(o.id, parseInt(range.value, 10));
    });

    autoBtn.addEventListener('click', () => {
      range.value = String(globalBg());
      paint(true);
      // null, not a number: the override is REMOVED (see the settings:update
      // handler), which is what puts the widget back under the global slider.
      commitWidgetOpacity(o.id, null);
    });

    row.appendChild(label);
    row.appendChild(range);
    row.appendChild(echo);
    row.appendChild(autoBtn);
    return row;
  }

  /**
   * This widget's own Text size — the Text size slider's counterpart to the BG
   * row above, in the same font-size units (9–24, 12 = standard). Auto hands
   * the widget back to the global slider in Appearance.
   */
  function textRow(o) {
    const row = document.createElement('div');
    row.className = 'ovcard__bg ovcard__bg--text';
    const auto = o.textSize === undefined || o.textSize === null;
    // The LIVE global, read off its own slider, for the same reason as the BG row.
    const globalPt = () => {
      const v = parseInt(textRange.value, 10);
      return Number.isFinite(v) ? v : textPtFromScale(o.globalTextSize ?? 100);
    };

    const label = document.createElement('span');
    label.className = 'ovcard__bg-label';
    label.textContent = 'TEXT';

    const range = document.createElement('input');
    range.className = 'field__range ovcard__bg-range';
    range.type = 'range';
    range.min = '9';
    range.max = '24';
    range.step = '1';
    range.value = String(auto ? globalPt() : textPtFromScale(o.textSize));
    range.title = `Text size for ${o.label} only`;
    range.setAttribute('aria-label', `${o.label} text size`);

    const echo = document.createElement('span');
    echo.className = 'ovcard__bg-echo';

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'ovcard__bg-auto';
    autoBtn.textContent = 'Auto';
    autoBtn.title = 'Follow the global Text size slider';

    const paint = (isAuto) => {
      row.setAttribute('data-auto', String(isAuto));
      echo.textContent = range.value;
      autoBtn.disabled = isAuto;
      echo.title = isAuto ? 'Following the global slider' : 'This widget only';
    };
    paint(auto);

    range.addEventListener('input', () => {
      paint(false);
      commitWidgetTextScale(o.id, textScaleFromPt(parseInt(range.value, 10)));
    });

    autoBtn.addEventListener('click', () => {
      range.value = String(globalPt());
      paint(true);
      // null removes the override (see the settings:update handler).
      commitWidgetTextScale(o.id, null);
    });

    row.appendChild(label);
    row.appendChild(range);
    row.appendChild(echo);
    row.appendChild(autoBtn);
    return row;
  }

  /**
   * One card per widget, in the design system's Overlays grid (`.ovgrid` /
   * `.ovcard` from Views.jsx). The kit's card carries a single switch; ours
   * carries the two destinations the app actually has — the OBS Browser-Source
   * URL and the in-game layer — because a widget can be on in one and off in the
   * other, and collapsing them to one toggle would remove a real capability.
   *
   * Built with createElement and per-card listeners, exactly as the previous
   * row list was: the handlers are attached to the elements this function
   * creates, so restyling cannot detach them. Only class names and nesting
   * changed here — the same five controls exist per widget.
   */
  function renderOverlays(overlays, combined) {
    lastOverlays = Array.isArray(overlays) ? overlays : [];
    // The headset list follows the same catalog (vrOffered).
    if (lastVrSettings) renderVrSettings(lastVrSettings);
    if (streamersWidgetList) streamersWidgetList.innerHTML = '';
    if (trainingWidgetList) trainingWidgetList.innerHTML = '';
    // The Overlays and Training tabs are galleries (overlay-gallery.js, two
    // instances); the Streamers tab keeps the card per widget, for now.
    const galleryItems = [];
    const trainingItems = [];
    for (const o of lastOverlays) {
      if (o.group === 'streaming' && streamersWidgetList) {
        streamersWidgetList.appendChild(buildOverlayCard(o));
      } else if (o.group === 'training' && trainingWidgetList) {
        if (trainingGallery) trainingItems.push(o);
        else trainingWidgetList.appendChild(buildOverlayCard(o));
      } else if (overlayGallery) {
        galleryItems.push(o);
      } else {
        overlayList.appendChild(buildOverlayCard(o));
      }
    }
    if (overlayGallery) overlayGallery.render(galleryItems);
    renderStreamPreview();
    if (trainingGallery) trainingGallery.render(trainingItems);
    combinedUrl.value = combined;
  }

  /**
   * One widget's settings card — the Streamers tab's Chat card and the Training
   * tab's cards. (The Overlays tab draws a gallery instead, from the same row
   * builders: see overlay-gallery.js.)
   */
  function buildOverlayCard(o) {
    // A training widget's on-screen switch is the training layer's, not the
    // race layer's (TRAINING_CATALOG in main.js) — the card is otherwise
    // the same card.
    const training = o.group === 'training';
    const li = document.createElement('li');
    li.className = 'card ovcard';
    li.setAttribute('data-enabled', String(o.enabled));

    /* -- banner: a widget that has been reworked says so, across the top of
     * its own card. Driven entirely by `banner` on the catalog entry (see
     * OVERLAY_CATALOG in main.js), so this stays a plain map over the catalog
     * and no widget id is named here. */
    let bannerEl = null;
    if (o.banner) {
      bannerEl = document.createElement('div');
      bannerEl.className = 'ovcard__banner';
      bannerEl.textContent = o.banner;
    }

    /* -- header: icon, name, OBS switch -- */
    const head = document.createElement('div');
    head.className = 'ovcard__head';

    const icon = document.createElement('span');
    icon.className = 'ovIcon';
    const iconName = (window.APEX_WIDGET_ICONS || {})[o.id] || 'monitor';
    icon.innerHTML = window.apexIcon ? window.apexIcon(iconName) : '';

    const name = document.createElement('span');
    name.className = 'ovcard__name';
    name.textContent = o.label;
    name.title = o.label;

    head.appendChild(icon);
    head.appendChild(name);

    /* -- description -- */
    const desc = document.createElement('p');
    desc.className = 'ovcard__desc';
    desc.textContent = o.description;

    /* -- URL + copy + preview -- */
    const urlWrap = document.createElement('div');
    urlWrap.className = 'ovcard__url url-box';
    const urlInput = document.createElement('input');
    urlInput.className = 'url-box__input';
    urlInput.type = 'text';
    urlInput.readOnly = true;
    urlInput.value = o.url;
    // Icon buttons: at four cards across there is no room for two text
    // buttons, and copy/open are the two most universally understood glyphs.
    const copyBtn = document.createElement('button');
    copyBtn.className = 'iconbtn sm';
    copyBtn.type = 'button';
    copyBtn.title = 'Copy URL';
    copyBtn.setAttribute('aria-label', `Copy ${o.label} URL`);
    copyBtn.innerHTML = window.apexIcon ? window.apexIcon('copy') : 'Copy';
    copyBtn.addEventListener('click', () => copyUrl(o.url, o.label));
    const previewBtn = document.createElement('button');
    previewBtn.className = 'iconbtn sm';
    previewBtn.type = 'button';
    previewBtn.title = 'Preview in browser';
    previewBtn.setAttribute('aria-label', `Preview ${o.label}`);
    previewBtn.innerHTML = window.apexIcon ? window.apexIcon('external-link') : 'Preview';
    previewBtn.addEventListener('click', () => window.apex.openInBrowser(o.url));
    urlWrap.appendChild(urlInput);
    urlWrap.appendChild(copyBtn);
    urlWrap.appendChild(previewBtn);

    /* -- the size to give the Browser Source, for the widgets that need a
     * particular one (`obs` on the catalog entry — see OVERLAY_CATALOG in
     * main.js). Data-driven like the banner and the design list: a widget
     * without one renders nothing here, because for most of them the panel
     * sizes itself from its own text and any source big enough is right.
     *
     * It sits directly under the URL because that is the order OBS asks the
     * two questions in — paste the address, then type the size — and the
     * size is the half nothing else on screen could tell you. */
    let sizeEl = null;
    if (o.obs && o.obs.w && o.obs.h) {
      sizeEl = document.createElement('p');
      sizeEl.className = 'ovcard__size';
      const dims = document.createElement('strong');
      dims.textContent = `${o.obs.w} × ${o.obs.h}`;
      sizeEl.appendChild(document.createTextNode('Source size '));
      sizeEl.appendChild(dims);
      // A widget can say in its own words why the size matters (`obs.note` in
      // the catalog); the fallback describes the fixed-size case the field
      // was added for.
      sizeEl.title =
        o.obs.note ||
        `Set this Browser Source to ${o.obs.w} × ${o.obs.h} in OBS. This widget draws at a ` +
          'fixed size rather than growing to its text, so a smaller source scales it down ' +
          "— OBS's own default (800 × 600) is not big enough for it.";
    }

    /* -- a training widget's OBS source draws only what training feeds it:
     * the ghost is chosen only while Training mode is live in a practice
     * session. Said under its address, or a source added in a race looks
     * broken. */
    let obsNoteEl = null;
    if (training) {
      obsNoteEl = document.createElement('p');
      obsNoteEl.className = 'ovcard__obsnote';
      obsNoteEl.textContent =
        'In OBS too, this widget has data only while Training mode is live in a practice session.';
    }

    /* -- footer: the two destinations, each labelled --
     *
     * Both switches live here side by side rather than one in the header,
     * because "on" is ambiguous for a widget with two independent
     * destinations: a card whose only toggle sat next to its name would say
     * nothing about WHICH of OBS and the in-game layer it controlled. The app's
     * own .switch component is reused so these read as the same control as
     * "Show in game" and "Demo mode" elsewhere. */
    const foot = document.createElement('div');
    foot.className = 'ovcard__foot';

    /** One labelled destination toggle. */
    const destination = (label, on, title, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'ovcard__dest';
      wrap.setAttribute('data-on', String(!!on));
      wrap.title = title;
      const text = document.createElement('span');
      text.className = 'ovcard__dest-label';
      text.textContent = label;
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = !!on;
      const track = document.createElement('span');
      track.className = 'switch__track';
      track.innerHTML = '<span class="switch__thumb"></span>';
      const sw = document.createElement('span');
      sw.className = 'switch';
      sw.appendChild(input);
      sw.appendChild(track);
      input.addEventListener('change', () => {
        wrap.setAttribute('data-on', String(input.checked));
        onChange(input.checked);
      });
      wrap.appendChild(text);
      wrap.appendChild(sw);
      return wrap;
    };

    const obsDest = destination('OBS', o.enabled, 'Show as an OBS Browser Source', (on) =>
      toggleOverlay(o.id, on),
    );

    const igDest = training
      ? destination(
        'In practice',
        o.ingame,
        'Show on screen in practice sessions while Training mode is on',
        async (on) => {
          await window.apex.updateSettings({ trainingOverlays: { [o.id]: on } });
        },
      )
      : destination(
        'In game',
        o.ingame,
        'Show on screen in game (needs "Show in game" on the Dashboard)',
        async (on) => {
          await window.apex.updateSettings({ ingameOverlays: { [o.id]: on } });
        },
      );

    foot.appendChild(obsDest);
    foot.appendChild(igDest);

    /* -- reset position: for the widget that has gone missing rather than the
     * layout that has gone wrong. Unplug a monitor or change a resolution or
     * Windows Scale % and a widget can end up drawn where no screen shows it,
     * with no handle left to drag it back by; Reset layout on the Dashboard
     * fixes that but takes every other widget's placement with it. This moves
     * just this one to the middle of the main screen, saved as a drag would
     * be, so it can be dragged on from there. Under the switches because it
     * belongs to the in-game half of the card — OBS sources are placed in OBS,
     * not here. Works with the layer closed or the widget switched off: the
     * position is stored and used the next time it is shown. */
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ovcard__reset';
    resetBtn.title = 'Lost this widget off screen? Bring it back to the middle of your main screen';
    resetBtn.setAttribute('aria-label', `Reset ${o.label} position to the centre of the main screen`);
    resetBtn.innerHTML = window.apexIcon ? window.apexIcon('rotate-ccw') : '';
    resetBtn.appendChild(document.createTextNode('Reset position'));
    resetBtn.addEventListener('click', async () => {
      resetBtn.disabled = true;
      try {
        const done = await window.apex.ingameLayoutCentre(o.id);
        showToast(
          done
            ? `${o.label} moved to the centre of your main screen`
            : `Could not reset ${o.label}`,
        );
      } finally {
        resetBtn.disabled = false;
      }
    });

    // Before the head so it reads as a band across the top of the card; the
    // CSS pulls it out to the card's edges through the card padding.
    if (bannerEl) li.appendChild(bannerEl);
    li.appendChild(head);
    li.appendChild(desc);
    li.appendChild(urlWrap);
    if (sizeEl) li.appendChild(sizeEl);
    if (obsNoteEl) li.appendChild(obsNoteEl);
    li.appendChild(opacityRow(o));
    if (o.textSizeApplies) li.appendChild(textRow(o));
    if (Array.isArray(o.designs) && o.designs.length) li.appendChild(designRow(o));
    if (o.view) li.appendChild(standingsRow(o));
    if (o.relativeView) li.appendChild(relativeRow(o));
    if (o.mfdScreens) li.appendChild(mfdScreensRow(o));
    if (o.speedoClassic) li.appendChild(speedoClassicRow(o));
    if (o.trackmapView) li.appendChild(trackmapRow(o));
    if (o.deltaView) li.appendChild(deltaRow(o));
    li.appendChild(foot);
    li.appendChild(resetBtn);
    return li;
  }

  /**
   * The running build, in the top bar under the wordmark. Only rendered once,
   * from the initial state — the version cannot change while the app is open.
   */
  function renderVersion(version) {
    const el = $('#app-version');
    if (!el) return;
    el.textContent = version ? 'v' + version : '';
  }

  function renderAll(state) {
    renderSettings(state.settings);
    renderOverlays(state.overlays, state.combinedUrl);
    renderStatus(state.status);
    renderVersion(state.appVersion);
    // The Get started checklist starts hidden in the markup and decides for
    // itself whether to appear. Handed the settings it already needs, so a
    // fresh install's first paint is not one IPC round-trip behind. Safe from
    // here: onboarding.js is the last script on the page, and this runs from a
    // resolved promise, so it has certainly loaded.
    window.APEX_ONBOARDING?.init(state.settings);
  }

  // --- Your week -----------------------------------------------------------
  /*
   * The lap database's dashboard card. Everything it shows is read from local
   * files by the main process, so it renders with no account and no network.
   */

  /** `138123` → `"2:18.123"`. Leaderboard formatting: always m:ss.mmm. */
  function formatLapTime(ms) {
    if (!(ms > 0)) return '—';
    const total = Math.round(ms);
    const minutes = Math.floor(total / 60000);
    const seconds = Math.floor((total % 60000) / 1000);
    const millis = total % 1000;
    return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  }

  /**
   * Time on track, as a driver would say it: "3h 42m", "42m", "8m".
   * Seconds are dropped above a minute — nobody reads the seconds digit of a
   * weekly total, and it would be the only part of the card that never settles.
   */
  function formatDuration(ms) {
    const totalMin = Math.floor(ms / 60000);
    if (totalMin < 1) return ms > 0 ? '<1m' : '0m';
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return hours ? `${hours}h ${mins}m` : `${mins}m`;
  }

  /**
   * Metres → km with one decimal below 100 km, whole km above.
   *
   * Empty reads `0 km`, not `0 m`: this tile is a kilometre tile, and on first
   * run — the state every new driver sees — switching the unit just to say zero
   * makes the card look like it is reporting something it isn't.
   */
  function formatDistance(metres) {
    if (!metres) return '0 km';
    const km = metres / 1000;
    if (km < 1) return `${Math.round(metres)} m`;
    return km < 100 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
  }

  /** `"2026-07-21"` → `"21 Jul"`. Parsed as parts, not `new Date(str)`. */
  function formatDayStamp(stamp) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(stamp || ''));
    if (!m) return '';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] || ''}`.trim();
  }

  /** `"2026-07-21"` → `"Tue"`. Built from the stamp, never from a local Date. */
  function weekdayOf(stamp) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(stamp || ''));
    if (!m) return '';
    // Parsed as UTC to match how the day files are named. Using the local
    // constructor would relabel every bar for anyone west of Greenwich.
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] || '';
  }

  /**
   * The design system's WeeklyCard: one bar per day, the busiest lit with the
   * brand gradient and captioned with its lap count.
   *
   * Bars are sized as a percentage of the biggest day rather than of some fixed
   * ceiling, so the chart is about the SHAPE of your week — which days you
   * actually drove — rather than about hitting a target nobody set.
   */
  function renderWeekChart(byDay) {
    const chart = $('#week-chart');
    if (!chart) return;
    chart.textContent = '';
    const peak = byDay.reduce((max, d) => Math.max(max, d.laps || 0), 0);

    for (const entry of byDay) {
      const laps = entry.laps || 0;
      // Ties go to the later day, so "busiest" reads as the most recent peak
      // rather than an identical one from six days ago.
      const isPeak = peak > 0 && laps === peak;

      const col = document.createElement('div');
      col.className = 'weekbar';
      col.setAttribute('data-peak', String(isPeak));
      col.title = `${entry.day} — ${laps} lap${laps === 1 ? '' : 's'}`;
      // The window is rolling and ends today, so the last bar is today.
      col.setAttribute('data-today', String(entry === byDay[byDay.length - 1]));

      const track = document.createElement('div');
      track.className = 'weekbar__track';
      const fill = document.createElement('div');
      fill.className = 'weekbar__fill';
      // A floor of 4% so a zero day still draws a visible baseline — an absent
      // bar reads as missing data rather than as a day off.
      fill.style.height = peak > 0 ? `${Math.max(4, (laps / peak) * 100)}%` : '4%';
      // Every day driven carries its count (Dashboard direction A); the
      // busiest is still the one lit.
      if (laps > 0) {
        const cap = document.createElement('span');
        cap.className = 'weekbar__count';
        cap.textContent = String(laps);
        fill.append(cap);
      }
      track.append(fill);

      const label = document.createElement('span');
      label.className = 'weekbar__day';
      label.textContent = weekdayOf(entry.day);

      col.append(track, label);
      chart.append(col);
    }
  }

  function renderWeek(summary) {
    const s = summary || {};
    const byDay = Array.isArray(s.byDay) ? s.byDay : [];

    // Spell the window out. "This week" is ambiguous the moment anyone wonders
    // whether it means the last seven days or since Monday — and here it is
    // firmly the former, so the card says which seven days it is counting.
    if (byDay.length) {
      const from = formatDayStamp(byDay[0].day);
      const to = formatDayStamp(byDay[byDay.length - 1].day);
      setText('#week-sub', `Rolling 7 days · ${from} – ${to}`);
    }

    // The design system's dashboard stat tiles. The fourth is Best pace, filled
    // separately by refreshPace() — it reads all-time bests, not this window.
    setText('#stat-laps-week', String(s.laps || 0));
    setText('#stat-time-driven', formatDuration(s.drivingMs || 0));
    setText('#stat-time-sub', s.distanceM ? ` · ${formatDistance(s.distanceM)}` : '');
    // Clean laps: the share as the number, the count as its label.
    setText('#dbd-clean-pct', s.laps ? `${Math.round(((s.cleanLaps || 0) / s.laps) * 100)}%` : '—');
    setText('#week-clean', s.laps ? `clean · ${s.cleanLaps || 0} of ${s.laps}` : 'clean');

    // With no laps at all the chart is seven flat slivers, which reads as broken
    // rather than as empty. Show the explanation instead, and bring the chart
    // back the moment there is a shape to draw.
    const hasLaps = (s.laps || 0) > 0;
    renderWeekChart(byDay);
    const chart = $('#week-chart');
    if (chart) chart.hidden = !hasLaps;
    const empty = $('#week-empty');
    if (empty) empty.hidden = hasLaps;

    const bests = Array.isArray(s.bests) ? s.bests : [];
    const wrap = $('#week-bests');
    if (wrap) wrap.hidden = bests.length === 0;
    // Each entry holds the lap and, once the main process answers, its score.
    weekBests = bests.map((b) => ({ best: b, row: null }));
    renderWeekBests();
    scoreWeekBests();
  }

  /**
   * This week's best laps, with their reference scores once they arrive.
   *
   * Held in module state for the same reason `lastPaceData` is: clicking a row
   * has to repaint the list's selection, and re-reading the lap files to do that
   * would make a highlight cost a disk scan.
   */
  let weekBests = [];
  /** Guards a slow scoring reply from painting over a newer summary. */
  let weekScoreRequest = 0;

  /**
   * Score the week's laps.
   *
   * These cannot come from `lapsPace()`, which reads ALL-TIME bests: at a track
   * where you went quicker last month, that call would score a lap that is not
   * the one on this list and print the percentage next to this week's time. So
   * the rows are scored as themselves, through the same scorer.
   */
  function scoreWeekBests() {
    if (!weekBests.length) return;
    // The reference times are LMU's. Outside LMU the week's bests are listed
    // unscored — no percentage column to read as "no reference found" on every
    // row, because there is no reference to find.
    if (activeSim() !== 'lmu') return;
    const ticket = ++weekScoreRequest;
    const laps = weekBests.map(({ best: b }) => ({
      track: b.track,
      // The three layout hints the lap already carried when it was recorded.
      // Without them a multi-layout circuit cannot be resolved and the row comes
      // back unscored — which is the honest answer, not a reason to guess.
      trackConfig: b.trackConfig,
      simTrackName: b.simTrackName,
      trackLengthM: b.trackLengthM,
      carClass: b.carClass,
      car: b.car,
      lapMs: b.lapMs,
    }));
    window.apex
      .lapsScore(laps)
      .then((scored) => {
        if (ticket !== weekScoreRequest) return;
        // A short array means scoring was unavailable (an unbuilt `dist/`), and
        // the rows stay unscored and inert rather than pairing up out of step.
        if (!Array.isArray(scored) || scored.length !== weekBests.length) return;
        weekBests.forEach((entry, i) => {
          // A lap set in the rain is not scored against the reference times,
          // which are all dry laps: the percentage would come out five or ten
          // points down and read as a driver who had a bad week rather than as
          // a wet one. The row says which it was, in the place the other
          // unscorable rows already explain themselves.
          const condition = (entry.best && entry.best.condition) || 'dry';
          entry.row =
            condition === 'dry'
              ? scored[i]
              : {
                  ok: false,
                  detail: `Set on a ${condition} track — the reference times are dry laps.`,
                };
        });
        renderWeekBests();
      })
      .catch(() => {});
  }

  /**
   * The week's bests as the pace list's row shape — track, class, lap, score.
   *
   * Still no position column, and that omission is the point. A position only
   * means something within one track and one class; these rows span both, so
   * numbering them would rank a 1:31 at Fuji above a 3:27 at Le Mans and call it
   * a result. Same reasoning retires the purple "fastest" highlight here: it is
   * the kit's signal for quickest in a comparable set, and nothing on this list
   * is comparable. The percentage IS comparable across tracks, which is exactly
   * why it can be added where a position cannot. The Leaderboard tab is where
   * real positions belong.
   */
  function renderWeekBests() {
    const list = $('#week-bests-list');
    if (!list) return;
    list.textContent = '';

    // A week row is highlighted only when it was the one clicked. With nothing
    // selected the cards are describing your ALL-TIME best, which is a lap from
    // the other list — highlighting the week row that happens to share its key
    // would point at a different time from the one on the card.
    const shownKey =
      selectedPace && selectedPace.source === 'week' ? selectedPace.key : '';

    for (const { best: b, row } of weekBests) {
      const li = document.createElement('li');
      li.className = 'lbrow';
      li.setAttribute('data-band', paceBandOf(row));

      // Only a scored row is selectable, exactly as on the pace list: there is
      // nothing for the card above to show for a lap whose reference could not
      // be found, and a button that visibly does nothing is worse than a row
      // that was never a button.
      if (row && row.ok) {
        const selected = String(paceKeyOf(row) === shownKey);
        li.setAttribute('data-pick', 'true');
        li.setAttribute('data-selected', selected);
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        li.setAttribute('aria-pressed', selected);
        li.title = 'Show this lap in Pace rank';
        li.addEventListener('click', () => selectPaceRow(row, 'week'));
        // Keyboard parity: the list is a column of buttons, so it has to be
        // reachable without a mouse like every other control in the panel.
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectPaceRow(row, 'week');
          }
        });
      }

      // createElement rather than innerHTML throughout: track and car names come
      // from the sim, and the panel's CSP would not save us from a mod pack with
      // a bracket in its name mangling the row.
      const track = document.createElement('span');
      track.className = 'lbrow__name';
      // Once scored, the venue the reference table names — which is what the
      // card above will say, and two names for one circuit on one screen reads
      // as two circuits.
      track.textContent = row && row.ok ? paceWhere(row) : b.track || '—';
      track.title = track.textContent;

      const mid = document.createElement('span');
      mid.className = 'lbrow__mid';
      const cls = document.createElement('span');
      cls.className = 'chip';
      cls.textContent = (row && row.ok && row.sheetClass) || classLabel(b.carClass, activeSim()) || '—';
      mid.append(cls);
      if (row && !row.ok) {
        // The reason, where the eye already is. A driver who wonders why one row
        // has no score is asking about that row, not about the feature.
        const why = document.createElement('span');
        why.className = 'lbrow__why';
        why.textContent = row.detail || 'No reference for this combination.';
        why.title = why.textContent;
        mid.append(why);
      } else {
        const car = document.createElement('span');
        car.className = 'lbrow__car';
        car.textContent = b.car || '';
        car.title = b.car || '';
        mid.append(car);
      }

      const time = document.createElement('span');
      time.className = 'lbrow__time';
      time.textContent = formatLapTime(b.lapMs);

      const score = document.createElement('span');
      score.className = 'lbrow__score';
      if (row && row.ok) {
        score.textContent = `${row.percent.toFixed(1)}%`;
        score.title = row.assumed
          ? `${row.bandLabel} — reference row partly assumed (${row.sheetClass})`
          : `${row.bandLabel} — reference ${formatLapTime(row.refMs)}`;
        // The assumption the scorer flagged gets a visible mark rather than
        // being silently rounded away.
        if (row.assumed) score.textContent += ' ?';
      } else {
        score.textContent = row ? '—' : '';
      }

      li.append(track, mid, time, score);
      list.append(li);
    }
  }

  /** Pull a fresh summary. Cheap, and always current when the card is shown. */
  function refreshWeek() {
    window.apex.lapsWeek(activeSim()).then(renderWeek).catch(() => renderWeek(null));
  }

  // --- Pace vs reference ---------------------------------------------------
  /*
   * Your best clean laps scored against the pace an alien runs in the same class
   * at the same track — the Dashboard's fourth tile and the Leaderboard tab's
   * card. All the numbers come from Ohne Speed's spreadsheet; see the credit
   * block, which renders from the same payload as the scores so the two cannot
   * be separated.
   *
   * Two things this deliberately does NOT do:
   *   - rank the rows against each other. 101% at Spa and 103% at Fuji are
   *     comparable in a way lap times are not, so the list IS sorted best-first
   *     — but it carries no position column, because a position implies a field
   *     and there is only one driver in this data.
   *   - hide the laps it could not score. "Monza has two layouts and the sim
   *     didn't say which" is the answer to the question a driver would otherwise
   *     ask, and dropping those rows turns a known limitation into a mystery.
   */

  /** Where a percentage sits on the band ladder, for the row's tint. */
  function paceBandOf(row) {
    return row && row.ok ? row.bandId || 'none' : 'none';
  }

  /**
   * A car class as a person would write it.
   *
   * Boards are keyed on the canonical class the provider sends, and one of those
   * carries LMU's own punctuation: `LMP2_ELMS`. The key has to stay as it is —
   * it is what the lap database stores and what the reference table looks up —
   * but an underscore has no business on a filter chip. Mirrors the same map in
   * `overlay/js/client.js`; there is no import between a renderer and the overlay
   * bundle, so this is a deliberate two-line copy.
   */
  // GT3 is the canonical key (src/telemetry/carClass.ts) but the game calls the
  // class LMGT3, and so does Review — one name on every tab. LMU's names only:
  // an iRacing board's classes are iRacing's own and pass through as they are.
  const CLASS_LABELS = { LMP2_ELMS: 'LMP2 ELMS', GT3: 'LMGT3', INNOVATIVE: 'Garage 56' };
  function classLabel(cls, sim = 'lmu') {
    if (sim !== 'lmu') return cls || '';
    return CLASS_LABELS[cls] || cls || '';
  }

  /**
   * Percent-off-reference → a 0–100 position on the kit's RankBar.
   *
   * The RankBar runs OK → GOOD → 102% → ALIEN left to right, so faster is
   * further RIGHT. The overlay refpace ladder uses the same convention via an
   * inverted `ladderPos()` in refpace.js — keep the two in sync.
   *
   * 100% pins to Alien and 107% to the floor, which puts 102% at 71 — within a
   * few pixels of where the kit prints its own "102%" zone label.
   */
  const RANK_FLOOR_PCT = 107;
  const RANK_TOP_PCT = 100;
  function paceRankPct(percent) {
    const span = RANK_FLOOR_PCT - RANK_TOP_PCT;
    return Math.max(0, Math.min(100, ((RANK_FLOOR_PCT - percent) / span) * 100));
  }

  /** `+0.42` / `−1.08` / `—`. Signed with a real minus, like the overlay. */
  function formatGap(sec) {
    if (typeof sec !== 'number' || !isFinite(sec)) return '';
    return `${sec > 0 ? '+' : sec < 0 ? '−' : ''}${Math.abs(sec).toFixed(2)}s`;
  }

  /**
   * Where a scored row was set, in as few words as carry the meaning.
   *
   * A layout name alone is useless — "Grand Prix" is fourteen different
   * circuits — and the venue alone loses the distinction the whole resolver
   * exists to make. So it is the venue, plus the layout only where the circuit
   * actually has more than one worth naming.
   */
  function paceWhere(row) {
    const venue = row.circuitName || row.track || '';
    const layout = row.layoutName || '';
    if (!layout || !venue) return venue || layout || '—';
    // `via: 'only'` means the reference table holds one layout for this circuit,
    // so naming it adds nothing — "Circuit de Spa-Francorchamps · Grand Prix"
    // is just a longer way of saying Spa.
    if (row.via === 'only') return venue;
    return venue.toLowerCase().includes(layout.toLowerCase()) ? venue : `${venue} · ${layout}`;
  }

  /**
   * Fill one RankBar card — the Dashboard's and the Leaderboard's are the same
   * component with different ids, exactly as they are the same `<RankBar>` in
   * the kit. Passing the ids in rather than duplicating the function is what
   * stops the two drifting into slightly different wording.
   */
  function renderRankCard(ids, best) {
    const card = $(ids.card);
    if (card) card.hidden = !best;
    if (!best) return;

    setAttr(ids.card, 'data-band', paceBandOf(best));
    setText(ids.pct, `${best.percent.toFixed(1)}%`);
    setText(ids.band, best.bandLabel || '—');
    setText(ids.rankName, best.bandLabel || '—');
    setText(ids.lap, formatLapTime(best.lapMs));

    const gap = (best.lapMs - best.refMs) / 1000;
    setText(ids.gap, `${formatGap(gap)} to reference`);
    setAttr(ids.gap, 'data-state', gap > 0 ? 'behind' : gap < 0 ? 'ahead' : 'flat');

    const dot = $(ids.dot);
    if (dot) {
      dot.hidden = false;
      dot.style.left = `${paceRankPct(best.percent)}%`;
    }

    // The kit writes this line as "0.24s from 102% pace" — a distance to the
    // next rung rather than a restatement of the number above it, which is the
    // only part of the card that says what to do next.
    const note = $(ids.note);
    if (note) {
      note.textContent = '';
      const target = best.percent > 102 ? 102 : best.percent > 100 ? 100 : null;
      if (target === null) {
        note.append(
          document.createTextNode(
            `On the reference pace for ${best.sheetClass} at ${paceWhere(best)}.`,
          ),
        );
      } else {
        const need = (best.lapMs - best.refMs * (target / 100)) / 1000;
        note.append(document.createTextNode(`${need.toFixed(2)}s from `));
        const strong = document.createElement('strong');
        strong.textContent = `${target}%`;
        note.append(strong, document.createTextNode(` pace at ${paceWhere(best)}.`));
      }
    }
  }

  /**
   * Which scored lap of YOURS the two RankBar cards are describing.
   *
   * It used to be hardwired to your single best result, which made the card a
   * headline rather than a tool: the lap you want to look at is almost never
   * your best one, it is the one you just drove badly. So the lists are
   * selectable and this holds the choice, keyed by track+class+car rather than
   * by index — a refresh re-sorts the rows, and an index would quietly slide
   * onto a different lap underneath you.
   *
   * The SOURCE is part of the selection, not decoration. Two lists feed this and
   * they hold different laps: the Leaderboard's are all-time bests, the
   * Dashboard's are this week's. At a track where you went quicker last month
   * both lists carry a row with the same track, class and car — the same key —
   * and different times. Without the source, clicking the week's 2:20.4 would
   * find the all-time row first and the card would answer with 2:19.5: a lap you
   * did not click, three lines above a row that says otherwise.
   *
   * The row travels along so the card can always show the lap that was clicked,
   * even when a refresh no longer carries it.
   */
  let selectedPace = null;
  /** Last payload, so a selection can re-render without another IPC round trip. */
  let lastPaceData = null;

  function paceKeyOf(row) {
    return row ? `${row.track}|${row.carClass}|${row.car || ''}` : '';
  }

  /** The row the cards should show: the chosen one, or your best as the default. */
  function selectedPaceRow(data) {
    const rows = (data && data.rows) || [];
    const scored = rows.filter((r) => r.ok);
    if (selectedPace) {
      // Re-resolve within the SAME list, so a refresh updates the numbers rather
      // than freezing the click — and never crosses to the other list, where an
      // equal key means a different lap.
      const fresh =
        selectedPace.source === 'week'
          ? weekBests.map((e) => e.row).filter((r) => r && r.ok)
          : scored;
      return fresh.find((r) => paceKeyOf(r) === selectedPace.key) || selectedPace.row;
    }
    return (data && data.best) || scored[0] || null;
  }

  /**
   * Load one of your laps into the cards.
   *
   * `source` is which list it came from — `'pace'` for the Leaderboard's
   * all-time bests, `'week'` for the Dashboard's. Both lists are repainted
   * because only one of them can hold the selection at a time, and the other has
   * to let go of whatever it was showing as selected.
   */
  function selectPaceRow(row, source) {
    if (!row || !row.ok) return;
    const key = paceKeyOf(row);
    // Clicking the selected row again clears back to your best, so the default
    // view is always one click away rather than requiring a tab round trip.
    selectedPace =
      selectedPace && selectedPace.source === source && selectedPace.key === key
        ? null
        : { source, key, row };
    renderPace(lastPaceData);
    renderWeekBests();
  }

  function renderPace(data) {
    const d = data || {};
    lastPaceData = d;
    const rows = Array.isArray(d.rows) ? d.rows : [];
    // The tile always reports your best; only the detail cards follow the
    // selection. A stat tile that changed when you clicked a list further down
    // the page would stop being a stat.
    const best = d.best || null;
    const shown = selectedPaceRow(d);

    // --- Dashboard tile ---
    // The kit's Stat shows the BAND as the value ("Good"), not the number: a
    // band is actionable at a glance and a percentage has to be decoded first.
    // The number moves to the sub-line, where it qualifies rather than leads.
    setText('#stat-pace', best ? best.bandLabel : '—');
    setAttr('#stat-pace', 'data-band', paceBandOf(best));
    setText(
      '#stat-pace-sub',
      best
        ? `${best.percent.toFixed(1)}% · ${best.sheetClass} at ${paceWhere(best)}`
        : rows.length
          ? 'No lap could be matched to a reference yet.'
          : 'Drive a clean lap to get one',
    );

    // --- The two RankBar cards ---
    renderRankCard(
      {
        card: '#pace-card',
        pct: '#rank-pct',
        band: '#rank-band',
        rankName: '#rank-name',
        lap: '#rank-lap',
        gap: '#rank-gap',
        dot: '#rank-dot',
        note: '#rank-note',
      },
      shown,
    );
    renderLbRank();

    // --- Leaderboard card ---
    const list = $('#pace-list');
    const empty = $('#pace-empty');
    if (!list || !empty) return;
    list.textContent = '';
    empty.hidden = rows.length > 0;

    // Highlight this list's own selection, or — with nothing selected — the best
    // lap the cards default to. While a DASHBOARD row is selected nothing here
    // is highlighted: the cards are describing a lap from that list, and a row
    // here with the same key is a different time at the same track.
    const shownKey =
      selectedPace && selectedPace.source === 'week' ? '' : paceKeyOf(shown);
    for (const row of rows) {
      const li = document.createElement('li');
      li.className = 'lbrow';
      li.setAttribute('data-band', paceBandOf(row));

      // Only a scored row is selectable: there is nothing for the cards above to
      // show for a lap whose reference could not be found, and a button that
      // visibly does nothing is worse than a row that was never a button.
      if (row.ok) {
        li.setAttribute('data-pick', 'true');
        li.setAttribute('data-selected', String(paceKeyOf(row) === shownKey));
        li.tabIndex = 0;
        li.setAttribute('role', 'button');
        li.setAttribute(
          'aria-pressed',
          String(paceKeyOf(row) === shownKey),
        );
        li.title = 'Show this lap against its reference';
        li.addEventListener('click', () => selectPaceRow(row, 'pace'));
        // Keyboard parity: the list is a column of buttons, so it has to be
        // reachable without a mouse like every other control in the panel.
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            selectPaceRow(row, 'pace');
          }
        });
      }

      // createElement throughout — track and car names come from the sim, and
      // the panel's CSP would not save the row from a mod pack with a bracket
      // in its name. Same reasoning as the week card's bests list.
      const name = document.createElement('span');
      name.className = 'lbrow__name';
      name.textContent = row.ok ? paceWhere(row) : row.track || '—';
      name.title = name.textContent;

      // The middle column: the class, and — on a row that could not be scored —
      // the reason, spelled out where the eye already is. It was a tooltip, and
      // a tooltip on the one row a driver will actually question is the wrong
      // place for the answer.
      const mid = document.createElement('span');
      mid.className = 'lbrow__mid';
      const cls = document.createElement('span');
      cls.className = 'chip';
      cls.textContent = row.sheetClass || classLabel(row.carClass) || '—';
      mid.append(cls);
      if (!row.ok) {
        const why = document.createElement('span');
        why.className = 'lbrow__why';
        why.textContent = row.detail || 'No reference for this combination.';
        why.title = why.textContent;
        mid.append(why);
      }

      const time = document.createElement('span');
      time.className = 'lbrow__time';
      time.textContent = formatLapTime(row.lapMs);

      const score = document.createElement('span');
      score.className = 'lbrow__score';
      if (row.ok) {
        score.textContent = `${row.percent.toFixed(1)}%`;
        // The assumption the server flagged — today only the LMP2 ruleset —
        // gets a visible mark rather than being silently rounded away.
        score.title = row.assumed
          ? `${row.bandLabel} — reference row partly assumed (${row.sheetClass})`
          : `${row.bandLabel} — reference ${formatLapTime(row.refMs)}`;
        if (row.assumed) score.textContent += ' ?';
      } else {
        score.textContent = '—';
      }

      li.append(name, mid, time, score);
      list.append(li);
    }

    // --- Attribution ---
    const credit = d.credit;
    const block = $('#pace-credit');
    if (block) block.hidden = !credit;
    if (credit) {
      setText('#pace-credit-title', credit.title);
      setText(
        '#pace-credit-people',
        Array.isArray(credit.contributors) && credit.contributors.length
          ? credit.contributors.join(', ')
          : 'the community',
      );
      // `credit.updated` is the sheet's own date ("27 Nov 2026"); the raw banner
      // text is the fallback for a main process older than the field.
      const updated = credit.updated || d.sheetUpdated;
      setText('#pace-credit-updated', updated ? `Sheet updated ${updated}.` : '');
      creditLinks = {
        '#pace-credit-sheet': credit.sheetUrl,
        '#pace-credit-discord': credit.discordUrl,
        '#pace-credit-youtube': credit.youtubeUrl,
      };
    }
  }

  /**
   * The Leaderboard tab's RankBar card, which answers about ONE driver at a time.
   *
   * By default that driver is you, and the card matches the Dashboard's. Click a
   * name on a league board and it answers about them instead: the same
   * percentage, band and ladder position, computed from the same spreadsheet —
   * which is the question a board actually provokes. A board tells you someone
   * is 1.4s up the road; it does not tell you whether that is alien pace or a
   * quiet Tuesday, and the two want different things from you.
   *
   * Only this card follows a board selection. The Dashboard's Pace rank stays
   * yours whatever is clicked here — a tab about your own driving that could be
   * left showing a stranger's lap would be a trap, and you would find it days
   * later wondering when you got quick at Sebring.
   */
  function renderLbRank() {
    const focus = lmuBoard.focus() || { row: selectedPaceRow(lastPaceData), who: null };
    setText('#lb-rank-title', focus.who ? `${focus.who} vs the reference` : 'Against the reference');
    renderRankCard(
      {
        card: '#lb-rank',
        pct: '#lb-pct',
        band: '#lb-band',
        rankName: '#lb-rank-name',
        lap: '#lb-lap',
        gap: '#lb-gap',
        dot: '#lb-dot',
        note: '#lb-note',
      },
      focus.row,
    );
  }

  /**
   * The credit block's outbound URLs, filled once the payload arrives.
   *
   * Held in JS rather than written into the HTML as anchors because the panel
   * opens links through the main process (`openInBrowser`) — an <a href> inside
   * an Electron window would navigate the panel itself.
   */
  let creditLinks = {};
  for (const sel of ['#pace-credit-sheet', '#pace-credit-discord', '#pace-credit-youtube']) {
    const btn = $(sel);
    if (btn) {
      btn.addEventListener('click', () => {
        const url = creditLinks[sel];
        if (url) window.apex.openInBrowser(url);
      });
    }
  }

  function refreshPace() {
    window.apex.lapsPace(activeSim()).then(renderPace).catch(() => renderPace(null));
  }

  // --- League leaderboard --------------------------------------------------
  /*
   * The league's own boards, from the cloud — Leaderboard.jsx's sidebar and
   * table. Everything else on this page reads local files; this is the one part
   * of the lap database that is inherently about other people, so it is the one
   * part that needs an account and a connection.
   *
   * The filter list is derived from what the boards ACTUALLY hold
   * (`leaderboard_filters`), never from a hardcoded track list. Offering a
   * dropdown of 31 circuits when three have laps on them is the fastest way to
   * make a working feature look broken.
   *
   * ONE implementation, one instance per sim (2026-11-10). LMU and iRacing each
   * have their own tab and their own boards — every board key runs through a
   * `tracks` row, and `tracks` is unique on (sim, slug), so the two can never
   * share a row — but they are the same board: the same sidebar, the same
   * columns, the same Compare. `createLeaderboard` is that board, handed the
   * sim it asks the league about and the ids of the markup it paints into.
   * The only real difference is the reference pace: Ohne Speed's sheet is LMU
   * lap times at LMU layouts, so the iRacing board has no Pace column and no
   * click-to-score (`scoring: false`).
   */

  /*
   * The three surfaces, in the order they are offered — driest first, because
   * that is the board anyone opening this tab is looking for, and because the
   * order then matches the way the times themselves run.
   *
   * Dry is always offered even when it holds no laps: a circuit with only wet
   * times on it is a circuit whose dry board is genuinely empty, and an empty
   * dry board says that plainly. The other two appear only when they hold
   * something — see the note in index.html.
   */
  const BOARD_CONDITIONS = [
    { id: 'dry', label: 'Dry', hint: 'A dry circuit, start to finish.' },
    { id: 'damp', label: 'Damp', hint: 'A dry line, and standing water off it.' },
    { id: 'wet', label: 'Wet', hint: 'The dry line has gone.' },
  ];

  function conditionLabel(id) {
    const found = BOARD_CONDITIONS.find((c) => c.id === id);
    return found ? found.label : 'Dry';
  }

  function uniqueBy(rows, key) {
    const seen = new Map();
    for (const r of rows) if (!seen.has(r[key])) seen.set(r[key], r);
    return [...seen.values()];
  }

  /**
   * One league board view.
   *
   * `cfg`:
   *   - `sim`      — `'lmu'` | `'iracing'` | `'r3e'`, passed on every league read.
   *   - `ids`      — the selectors of this instance's markup. Written out as
   *                  literal `'#…'` strings at each call site, so the panel
   *                  parity test sees (and protects) every one of them.
   *   - `scoring`  — grade rows against the reference pace (LMU only).
   *   - `notes`    — the usage-catalog slugs for a filter change and a Compare.
   *   - `onFocus`  — called when the scored-row selection changes (LMU's card).
   *   - `emptyText`— the line under an empty board when the sim has no laps on
   *                  ANY board yet; `ids.welcome` is shown instead when given.
   */
  function createLeaderboard(cfg) {
    const ids = cfg.ids;
    const sim = cfg.sim === 'iracing' || cfg.sim === 'r3e' ? cfg.sim : 'lmu';
    const scoring = !!cfg.scoring;
    const notes = cfg.notes || {};

    /** Every (track, class, car, condition) combination with laps, from the RPC. */
    let filters = [];
    /** Whether `filters` came from a successful read (an empty board vs no board). */
    let filtersOk = false;
    /** The current selection. `car` empty means "All cars". */
    const pick = { trackId: '', carClass: '', car: '', condition: 'dry' };
    /** Guards against an older request overwriting a newer one. */
    let request = 0;
    /** Guards a slow sector reply from painting over a newer board. */
    let sectorRequest = 0;
    /** The "Find a driver" box: narrows the rows shown, never the ranking. */
    let findText = '';

    /**
     * The wetness marker for one board row, or null when the row needs none.
     *
     * Two different things wear the same chip, and the difference is the text:
     *
     *  - On a damp or wet board it is the MEASURED peak wetness, so two laps on
     *    the same board can be told apart — 22% and 71% are both "wet" and are
     *    not the same afternoon.
     *  - On the dry board it reads WET, and can only be a lap from before this build, which
     *    recorded that it was wet and not how wet. Those sit on the dry board
     *    because their band is unknowable (see migration 0021), and the chip is
     *    there so a time nobody can beat is at least explained rather than
     *    silently ranked as a dry lap.
     */
    function wetChip(row) {
      if (row.legacy_wet) {
        return {
          text: 'WET',
          title:
            'Set in the wet. This lap is from a build that recorded only THAT it was wet, not how wet, so it cannot be placed on the wet board and is ranked here.',
        };
      }
      if (pick.condition === 'dry') return null;
      if (typeof row.wetness !== 'number' || !Number.isFinite(row.wetness)) return null;
      return {
        text: `${Math.round(row.wetness * 100)}%`,
        title: 'The wettest point on the circuit at any time during this lap.',
      };
    }

    /** Rebuild the three controls from `filters`, preserving the selection. */
    function renderFilters() {
      const trackSel = $(ids.track);
      const clsWrap = $(ids.classes);
      const carSel = $(ids.car);
      if (!trackSel || !clsWrap || !carSel) return;

      // --- Track ---
      const tracks = uniqueBy(filters, 'track_id').sort((a, b) =>
        String(a.track_name).localeCompare(String(b.track_name)),
      );
      if (!tracks.some((t) => t.track_id === pick.trackId)) {
        pick.trackId = tracks.length ? tracks[0].track_id : '';
      }
      trackSel.textContent = '';
      for (const t of tracks) {
        const opt = document.createElement('option');
        opt.value = t.track_id;
        opt.textContent = t.track_name;
        opt.selected = t.track_id === pick.trackId;
        trackSel.append(opt);
      }
      // A disabled select with nothing in it is a blank bar. On a sim whose
      // boards are still empty it says so, in the control itself.
      if (!tracks.length && cfg.noTracksLabel) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = cfg.noTracksLabel;
        trackSel.append(opt);
      }
      trackSel.disabled = tracks.length === 0;

      // --- Class: only the classes that have laps AT the chosen track ---
      const atTrack = filters.filter((f) => f.track_id === pick.trackId);
      const classes = [...new Set(atTrack.map((f) => f.car_class))].sort();
      if (!classes.includes(pick.carClass)) pick.carClass = classes[0] || '';
      clsWrap.textContent = '';
      for (const cls of classes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'clschip';
        btn.textContent = classLabel(cls, sim);
        btn.setAttribute('data-active', String(cls === pick.carClass));
        btn.addEventListener('click', () => {
          pick.carClass = cls;
          // The car list belongs to the class, so a class change invalidates it.
          pick.car = '';
          renderFilters();
          refresh();
        });
        clsWrap.append(btn);
      }
      // The same courtesy as the track select: on a sim with no boards yet the
      // class row says so rather than leaving a heading over nothing.
      if (!classes.length && cfg.noTracksLabel) {
        const none = document.createElement('span');
        none.className = 'field__hint';
        none.textContent = 'None yet';
        clsWrap.append(none);
      }

      // --- Conditions: the surfaces this track and class hold laps on ---
      //
      // A filter row rather than a fourth column, because these are separate
      // boards and not a sort: P1 in the wet and P1 in the dry are two different
      // laps by two possibly different drivers, and a single ranked list would
      // put every wet time below every dry one and call that an order.
      const atClass = atTrack.filter((f) => f.car_class === pick.carClass);
      const held = new Set(atClass.map((f) => f.condition || 'dry'));
      const conditions = BOARD_CONDITIONS.filter((c) => c.id === 'dry' || held.has(c.id));
      if (!conditions.some((c) => c.id === pick.condition)) pick.condition = 'dry';
      const condField = $(ids.condField);
      const condWrap = $(ids.conditions);
      if (condWrap) {
        condWrap.textContent = '';
        for (const cond of conditions) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'clschip';
          btn.textContent = cond.label;
          btn.title = cond.hint;
          btn.setAttribute('data-active', String(cond.id === pick.condition));
          btn.addEventListener('click', () => {
            pick.condition = cond.id;
            renderFilters();
            refresh();
          });
          condWrap.append(btn);
        }
      }
      // One surface and no alternative is not a choice — and on most circuits,
      // most of the time, that surface is dry. Hiding the row keeps the sidebar
      // the length it has always been until the league actually races in the rain.
      if (condField) condField.hidden = conditions.length < 2;

      // --- Car: only cars that have laps in the chosen track, class AND surface ---
      const cars = [
        ...new Set(
          atClass
            .filter((f) => (f.condition || 'dry') === pick.condition)
            .map((f) => f.car),
        ),
      ]
        .filter(Boolean)
        .sort();
      if (pick.car && !cars.includes(pick.car)) pick.car = '';
      carSel.textContent = '';
      const all = document.createElement('option');
      all.value = '';
      all.textContent = 'All cars';
      all.selected = !pick.car;
      carSel.append(all);
      for (const car of cars) {
        const opt = document.createElement('option');
        opt.value = car;
        opt.textContent = car;
        opt.selected = car === pick.car;
        carSel.append(opt);
      }
      // One car and no alternative is not a choice; leave it visible but inert
      // rather than offering a filter that cannot change anything.
      carSel.disabled = cars.length < 2;
    }

    /* ---- Scoring a board ----
     *
     * A board ranks its drivers against each other. Clicking one ranks that lap
     * against the reference instead — the same spreadsheet, the same bands, the
     * same ladder the pace cards use for your own laps. That turns "P4, 1.4s off"
     * into "P4, and the whole board is inside 101%", which is a different fact
     * about the same afternoon and the one that says whether the gap is worth
     * chasing. LMU only: see the section header.
     */

    /** The board's rows, with their reference scores once those arrive. */
    let entries = [];
    /** The driver whose lap the RankBar card is showing, if not you. */
    let focus = null;
    /** Guards a slow scoring reply from painting over a newer board. */
    let scoreRequest = 0;

    /**
     * Identity of one board entry, for the selection.
     *
     * Name plus lap time rather than the rank: a refresh that adds a quicker
     * driver renumbers everyone below them, and a selection keyed on rank would
     * slide onto the next driver down without appearing to move.
     */
    function keyOf(row) {
      return row ? `${row.display_name || ''}|${row.lap_ms}` : '';
    }

    function selectRow(entry) {
      if (!entry.scored || !entry.scored.ok) return;
      const key = keyOf(entry.row);
      // Clicking the selected driver again hands the card back to you.
      focus =
        focus && focus.key === key
          ? null
          : {
              key,
              row: entry.scored,
              // Your own row hands the card back too, rather than titling it
              // "You's pace". It is still worth clicking: it is how you compare
              // one board entry against another without leaving the tab.
              who: entry.row.is_you ? null : entry.row.display_name || 'Driver',
            };
      renderList();
      if (cfg.onFocus) cfg.onFocus();
    }

    function renderBoard(result) {
      const rows = (result && result.rows) || [];
      const track = filters.find((f) => f.track_id === pick.trackId);
      // The surface is named in the title only when it is not the dry board. Dry
      // is the one everyone means by "the leaderboard", and a "· Dry" on every
      // title all season would be a word that only ever says "normal".
      const surface =
        pick.condition && pick.condition !== 'dry' ? ` · ${conditionLabel(pick.condition)}` : '';
      setText(
        ids.title,
        pick.carClass && track
          ? `${classLabel(pick.carClass, sim)} · ${track.track_name}${surface}`
          : cfg.title || 'Leaderboard',
      );
      setText(ids.count, rows.length ? `${rows.length} driver${rows.length === 1 ? '' : 's'}` : '');

      // A sim whose league has no laps on any board yet. Not an error and not a
      // board that lost its times: a first-run state, and it gets a screen that
      // says what will fill it rather than an empty table under a blank select.
      const nothingYet = !!(result && result.ok) && filtersOk && filters.length === 0;
      const welcome = ids.welcome ? $(ids.welcome) : null;
      if (welcome) welcome.hidden = !nothingYet;
      const head = ids.head ? $(ids.head) : null;
      if (head) head.hidden = nothingYet;
      // No welcome screen (LMU's board): a blank Track select and a Car class
      // label with no chips under it are filters for nothing, so the sidebar
      // goes, the list takes the full width and the line below says how a
      // board comes to exist (cfg.emptyText).
      const side = ids.side ? $(ids.side) : null;
      if (side) side.hidden = nothingYet && !welcome;

      const empty = $(ids.empty);
      if (empty) {
        if (!result || !result.ok) {
          empty.hidden = false;
          empty.textContent = (result && result.error) || 'The league boards could not be reached.';
        } else if (nothingYet && welcome) {
          empty.hidden = true;
        } else if (nothingYet && cfg.emptyText) {
          empty.hidden = false;
          empty.textContent = cfg.emptyText;
        } else if (!rows.length) {
          empty.hidden = false;
          // Which board is empty, not just that one is. On a circuit whose damp
          // chip is showing, "no laps yet" without the surface reads as the whole
          // leaderboard having lost its times.
          empty.textContent = surface
            ? `No ${conditionLabel(pick.condition).toLowerCase()} laps here yet. Drive a clean one in these conditions and it will appear.`
            : 'No laps on this board yet. Drive a clean lap here and it will appear.';
        } else {
          empty.hidden = true;
        }
      }

      entries = (result && result.ok ? rows : []).map((row) => ({ row, scored: null, sectors: null }));
      renderList();
      if (scoring) scoreRows();
      fetchSectors();
    }

    /**
     * The S1/S2/S3 columns. The ranking carries no sectors; `lap_traces` does,
     * for every board lap whose trace was uploaded, and a split is paired with
     * a row only when driver AND lap time match — the `has_trace` test — so a
     * split from an older lap can never sit beside a newer time. Traces exist
     * for the dry board only, so damp and wet boards never ask. The columns
     * appear only when at least one row on the board has splits.
     */
    function fetchSectors() {
      const ticket = ++sectorRequest;
      const main = ids.main ? $(ids.main) : null;
      if (main) main.setAttribute('data-sectors', 'false');
      if (!entries.length || pick.condition !== 'dry' || !window.apex.leaderboardSectors) return;
      if (!entries.some((e) => e.row.has_trace || e.row.is_you)) return;
      window.apex
        .leaderboardSectors({ trackId: pick.trackId, carClass: pick.carClass, sim })
        .then((res) => {
          if (ticket !== sectorRequest || !res || !res.ok || !Array.isArray(res.rows)) return;
          const byKey = new Map();
          for (const r of res.rows) {
            const s1 = Number(r.s1_ms);
            const s2 = Number(r.s2_ms);
            const s3 = Number(r.s3_ms);
            if (!(s1 > 0 && s2 > 0 && s3 > 0)) continue;
            byKey.set(`${r.driver_id}|${r.lap_ms}`, [s1, s2, s3]);
          }
          let any = false;
          for (const entry of entries) {
            entry.sectors = byKey.get(`${entry.row.driver_id}|${entry.row.lap_ms}`) || null;
            if (entry.sectors) any = true;
          }
          if (main) main.setAttribute('data-sectors', String(any));
          if (any) renderList();
        })
        .catch(() => {});
    }

    /**
     * Ask the main process to score every lap on the board.
     *
     * The whole board at once rather than on each click: scoring is a table lookup
     * and a division, so a board costs less than the round trip that fetched it,
     * and doing it up front is what lets a row know whether it is clickable BEFORE
     * anyone clicks it. A row that accepts a click and then reports there is no
     * reference for it would have wasted the only click a driver gives it.
     */
    function scoreRows() {
      if (!entries.length) return;
      const track = filters.find((f) => f.track_id === pick.trackId);
      if (!track) return;
      // The reference times are DRY laps — Ohne Speed's, set on a dry circuit
      // (see referencePace.ts). Dividing a wet lap by one of them produces a
      // number, and the number is meaningless: it grades a driver's rain pace
      // against a benchmark nobody set in the rain. A percentage that looks
      // authoritative and measures nothing is worse than no percentage, so the
      // wet boards say so instead — the same refusal the scorer already makes
      // when it cannot tell two layouts of a circuit apart.
      if (pick.condition && pick.condition !== 'dry') {
        entries.forEach((entry) => {
          entry.scored = {
            ok: false,
            detail: `they were set on a ${pick.condition} track, and every reference time is a dry lap.`,
          };
        });
        renderList();
        return;
      }
      const ticket = ++scoreRequest;
      // The sim's measured lap distance, from the filter row. It is the only thing
      // that can tell one layout of a circuit from another here — a board row
      // carries no track metadata, because `leaderboard` returns a ranking rather
      // than the laps' identity. Null on a track recorded before the length was
      // known, which the scorer reads as "no hint" and answers `ambiguous-layout`
      // for rather than guessing between layouts.
      const trackLengthM = Number(track.track_length_m) || 0;
      const laps = entries.map(({ row }) => ({
        sim,
        track: track.track_name,
        trackLengthM,
        // The board's class, not the row's: boards are keyed on (track, class) and
        // the car is metadata that travelled with the time.
        carClass: pick.carClass,
        car: row.car || '',
        lapMs: row.lap_ms,
      }));
      window.apex
        .lapsScore(laps)
        .then((scored) => {
          if (ticket !== scoreRequest) return;
          if (!Array.isArray(scored) || scored.length !== entries.length) return;
          entries.forEach((entry, i) => {
            entry.scored = scored[i];
          });
          renderList();
        })
        .catch(() => {});
    }

    /**
     * Open the Review tab with your best lap here laid over this board row's.
     *
     * Your lap is found first, before leaving this tab: a comparison needs two
     * traces, and a driver with no clean traced lap at this circuit in this
     * class has nothing to lay theirs under. That case is said here, under the
     * board, rather than on an empty Review screen the driver did not ask for.
     */
    async function compareRow(row, btn) {
      if (notes.compare) CATALOG?.note(notes.compare);
      const note = $(ids.cmpnote);
      const track = filters.find((f) => f.track_id === pick.trackId);
      const trackId = row.track_id || pick.trackId;
      const carClass = pick.carClass;
      if (!trackId || !carClass) return;
      const say = (text) => {
        if (!note) return;
        note.hidden = !text;
        note.textContent = text || '';
      };
      say('');
      if (btn) btn.disabled = true;
      let res = null;
      try {
        res = await window.apex.reviewBestLap({ trackId, carClass, sim });
      } catch {
        res = null;
      }
      if (btn) btn.disabled = false;
      if (!res || !res.ok) {
        say((res && res.error) || 'The league could not be reached.');
        return;
      }
      if (!res.lap) {
        const where = track ? `${track.track_name} in ${carClass}` : `this circuit in ${carClass}`;
        say(
          `No clean lap of yours with telemetry at ${where} yet — drive one with Apex running and it can be compared with ${row.display_name || 'this driver'}'s.`,
        );
        return;
      }
      if (!window.apexReview || typeof window.apexReview.compareWithBoard !== 'function') return;
      const opened = await window.apexReview.compareWithBoard(res.lap, {
        ...row,
        track_id: trackId,
        car_class: carClass,
      });
      if (!opened) say('That lap could not be opened in Review.');
    }

    /** "6h", "3d", "5w" — how old a board lap is, from `set_at`. */
    function ageOf(iso) {
      const at = Date.parse(iso || '');
      if (!Number.isFinite(at)) return '';
      const mins = Math.max(0, Math.floor((Date.now() - at) / 60000));
      if (mins < 60) return `${Math.max(1, mins)}m`;
      const hours = Math.floor(mins / 60);
      if (hours < 24) return `${hours}h`;
      const days = Math.floor(hours / 24);
      if (days < 14) return `${days}d`;
      if (days < 70) return `${Math.floor(days / 7)}w`;
      return `${Math.floor(days / 30)}mo`;
    }

    function cell(cls, text, title) {
      const el = document.createElement('span');
      el.className = cls;
      if (text != null) el.textContent = text;
      if (title) el.title = title;
      return el;
    }

    function renderList() {
      const list = $(ids.list);
      if (!list) return;
      list.textContent = '';
      const cmpNote = $(ids.cmpnote);
      if (cmpNote) {
        cmpNote.hidden = true;
        cmpNote.textContent = '';
      }

      // The gap bar's scale: the board's largest gap, but never more than 4% of
      // P1's lap — one lap from a driver who spun would otherwise squash every
      // other bar to a sliver. Gaps past the cap fill the bar.
      const p1 = entries.length ? entries[0].row : null;
      const maxGap = entries.reduce((m, e) => Math.max(m, Number(e.row.gap_ms) || 0), 0);
      const gapScale = p1 ? Math.max(1, Math.min(maxGap, p1.lap_ms * 0.04)) : 1;
      // The quickest split in each sector, among the rows that have splits.
      const bestSec = [0, 1, 2].map((i) =>
        entries.reduce((m, e) => (e.sectors && (m === 0 || e.sectors[i] < m) ? e.sectors[i] : m), 0),
      );

      const needle = findText.trim().toLowerCase();
      let shown = 0;
      const focusKey = focus ? focus.key : '';
      for (const entry of entries) {
        const { row, scored } = entry;
        if (needle && !(row.is_you ? 'you' : '').includes(needle)
          && !String(row.display_name || '').toLowerCase().includes(needle)) continue;
        shown += 1;
        const li = document.createElement('li');
        li.className = 'lbrow lbrow--board';
        // The kit marks your own row rather than only your position card: on a
        // board of names, finding yourself is the first thing anyone does.
        li.setAttribute('data-you', String(!!row.is_you));
        li.setAttribute('data-band', paceBandOf(scored));

        if (scored && scored.ok) {
          const selected = String(keyOf(row) === focusKey);
          li.setAttribute('data-pick', 'true');
          li.setAttribute('data-selected', selected);
          li.tabIndex = 0;
          li.setAttribute('role', 'button');
          li.setAttribute('aria-pressed', selected);
          li.title = `Score this lap against the reference — ${scored.bandLabel}, ${scored.percent.toFixed(1)}%`;
          li.addEventListener('click', () => selectRow(entry));
          li.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectRow(entry);
            }
          });
        } else if (scored) {
          li.title = scored.detail || 'This lap has no reference to score against.';
        }

        const pos = cell('lbrow__pos', String(row.rank));

        // createElement, never innerHTML: display names are user-supplied.
        const driver = cell('lbrow__driver', row.is_you ? 'You' : row.display_name || 'Driver', row.display_name || '');

        const car = cell('lbrow__car', row.car || '', row.car || '');
        // The surface marker rides in the car cell rather than in a column of its
        // own: a column that is empty on every dry board would be permanent
        // whitespace.
        const chip = wetChip(row);
        if (chip) {
          const tag = document.createElement('span');
          tag.className = 'lbrow__wet';
          tag.textContent = chip.text;
          tag.title = chip.title;
          car.append(' ', tag);
        }

        const lap = cell('lbrow__time', formatLapTime(row.lap_ms));
        // P1 gets the kit's purple: it is the quickest in a genuinely comparable
        // set, which is the one place that highlight means anything.
        if (row.rank === 1) lap.setAttribute('data-fastest', 'true');
        // The conditions it was set in (migration 0043): a session letter
        // beside the time, and the card on hover/focus. A server without 0043
        // returns none, and the time is left exactly as it was.
        window.APEX_BOARD_CONDITIONS?.decorate(lap, row, lap.textContent);

        // The gap, and a bar that makes the spread readable without doing sums.
        const gap = cell('lbrow__gap');
        const gapMs = typeof row.gap_ms === 'number' ? row.gap_ms : 0;
        gap.append(cell('lbrow__gapv', gapMs ? `+${(gapMs / 1000).toFixed(3)}` : '—'));
        const bar = cell('lbrow__gapbar');
        const fill = document.createElement('i');
        fill.style.width = `${Math.min(100, (gapMs / gapScale) * 100).toFixed(1)}%`;
        bar.append(fill);
        gap.append(bar);

        // Sectors: from the lap's uploaded trace, when there is one.
        const secs = [0, 1, 2].map((i) => {
          const v = entry.sectors ? entry.sectors[i] : 0;
          const el = cell('lbrow__sec', v ? (v / 1000).toFixed(3) : '—');
          if (v && v === bestSec[i]) el.setAttribute('data-best', 'true');
          if (!v) el.setAttribute('data-none', 'true');
          return el;
        });

        // The grade, on the row: a percentage in its own column answers the
        // question without a click, and an em dash is visibly "no score".
        // Boards without scoring keep the cell and the stylesheet hides it with
        // its heading — see `.lbmain--nopace`.
        const score = cell('lbrow__score');
        if (scored && scored.ok) {
          score.textContent = `${scored.percent.toFixed(1)}%`;
          if (scored.assumed) score.textContent += ' ?';
        } else {
          score.textContent = scored ? '—' : '';
        }

        const age = cell('lbrow__age', ageOf(row.set_at),
          row.set_at ? new Date(row.set_at).toLocaleString() : '');

        // Compare, on the rows that can be compared with. A board lap carries its
        // driving trace (has_trace) when it was set on a build that recorded one,
        // and opens in Review laid under YOUR best lap here — so it is offered on
        // everyone's row but yours (your board lap IS your best lap). A lap set
        // before the driven line was captured still compares on every channel
        // and the delta; only the map is one line, and the title says so.
        const cmp = cell('lbrow__cmp');
        if (row.has_trace && !row.is_you) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'lbrow__cmpbtn';
          btn.textContent = 'Compare';
          btn.setAttribute('data-line', String(!!row.has_line));
          btn.title = row.has_line
            ? `Lay your best lap here over ${row.display_name || 'this driver'}'s in Review`
            : sim === 'lmu'
              ? `Lay your best lap here over ${row.display_name || 'this driver'}'s in Review — set before Apex recorded the driven line, so the map shows only yours`
              : `Lay your best lap here over ${row.display_name || 'this driver'}'s in Review — the map shows only yours, because this lap carries no driven line`;
          btn.addEventListener('click', (e) => {
            // The button sits inside a row that is itself a button (the score
            // card). "Compare" must not also mean "select".
            e.stopPropagation();
            void compareRow(row, btn);
          });
          btn.addEventListener('keydown', (e) => e.stopPropagation());
          cmp.append(btn);
        } else if (!row.is_you) {
          // On a wet board there is never telemetry, and the reason is structural
          // rather than this lap's bad luck — worth saying differently, so nobody
          // waits for a Compare button that is never coming.
          cmp.title =
            pick.condition && pick.condition !== 'dry'
              ? 'Telemetry is kept for the dry board only, so these laps compare on time alone'
              : 'No telemetry on the board for this lap';
        }

        li.append(pos, driver, car, lap, gap, ...secs, score, age, cmp);
        list.append(li);
      }
      if (needle && !shown && entries.length) {
        const none = document.createElement('li');
        none.className = 'lbrow lbrow--none';
        none.textContent = `No driver called "${findText.trim()}" on this board.`;
        list.append(none);
      }

      renderYou();

      // Why a board full of times has no scores, on the one screen where the
      // question comes up. Every row fails for the same reason when it fails at
      // all — they share a track and a class — so it is said once, under the
      // board, rather than as sixteen identical tooltips.
      const scoredRows = entries.filter((e) => e.scored);
      const none = scoredRows.length > 0 && !scoredRows.some((e) => e.scored.ok);

      const note = ids.refnote ? $(ids.refnote) : null;
      if (note) {
        note.hidden = !none;
        if (none) {
          note.textContent = `These laps can't be scored against the reference: ${
            scoredRows[0].scored.detail || 'no reference covers this track and class.'
          }`;
        }
      }

      // Do not invite a click the board cannot honour. Telling someone to click a
      // lap and then doing nothing when they do is what made this read as broken
      // rather than as a limitation; the note above takes over instead.
      const hint = ids.hint ? $(ids.hint) : null;
      if (hint) hint.hidden = !scoring || none || !entries.length;
    }

    /**
     * The "your lap" panel beside the board: where your lap sits, what it is
     * short of P1 and where (per sector, when both laps carry splits), and the
     * one action worth taking — laying your lap over P1's. Built from the board
     * rows alone; nothing here is fetched separately.
     */
    function renderYou() {
      const card = ids.you ? $(ids.you) : null;
      if (!card) return;
      card.textContent = '';
      if (!entries.length) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      const mine = entries.find((e) => e.row.is_you);
      const top = entries[0];
      const eyebrow = cell('lbyou__eyebrow', mine && mine.row.car ? `Your best · ${mine.row.car}` : 'Your lap');
      card.append(eyebrow);
      if (!mine) {
        card.append(
          cell(
            'lbyou__none',
            pick.condition !== 'dry'
              ? `No ${conditionLabel(pick.condition).toLowerCase()} lap of yours on this board yet.`
              : 'No lap of yours on this board yet. Drive a clean one here and it appears on its own.',
          ),
        );
        return;
      }
      const head = cell('lbyou__head');
      head.append(cell('lbyou__time', formatLapTime(mine.row.lap_ms)));
      head.append(cell('lbyou__pos', `P${mine.row.rank} of ${entries.length}`));
      card.append(head);

      const line = cell('lbyou__gap');
      if (mine === top) {
        line.textContent = entries.length > 1 ? 'Fastest on this board.' : 'The only lap on this board so far.';
      } else {
        const g = cell('lbyou__gapv', `+${((mine.row.lap_ms - top.row.lap_ms) / 1000).toFixed(3)}`);
        line.append(g, document.createTextNode(` to P1 · ${top.row.display_name || 'Driver'}`));
      }
      card.append(line);

      // Where the time goes: your splits against P1's, when both laps have them.
      if (mine !== top && mine.sectors && top.sectors) {
        const deltas = [0, 1, 2].map((i) => mine.sectors[i] - top.sectors[i]);
        const worst = Math.max(1, ...deltas.map((d) => Math.abs(d)));
        const wrap = cell('lbyou__secs');
        deltas.forEach((d, i) => {
          const r = cell('lbyou__sec');
          r.setAttribute('data-state', d > 0 ? 'behind' : d < 0 ? 'ahead' : 'flat');
          r.append(cell('lbyou__secn', `S${i + 1}`));
          const bar = cell('lbyou__secbar');
          const fill = document.createElement('i');
          fill.style.width = `${Math.round((Math.abs(d) / worst) * 100)}%`;
          bar.append(fill);
          r.append(bar);
          r.append(cell('lbyou__secv', `${d > 0 ? '+' : d < 0 ? '−' : ''}${(Math.abs(d) / 1000).toFixed(3)}`));
          wrap.append(r);
        });
        card.append(wrap);
      }

      if (mine !== top && top.row.has_trace) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lbyou__cmp';
        btn.textContent = 'Compare with P1';
        btn.title = `Lay your best lap here over ${top.row.display_name || 'P1'}'s in Review`;
        btn.addEventListener('click', () => void compareRow(top.row, btn));
        card.append(btn);
      }
    }

    function refresh() {
      // A new board means the selected driver is no longer on screen, and a card
      // still headed with their name over a board they are not on is worse than
      // no selection at all.
      focus = null;
      if (cfg.onFocus) cfg.onFocus();
      if (!pick.trackId || !pick.carClass) {
        renderBoard({ ok: true, rows: [] });
        return;
      }
      const ticket = ++request;
      window.apex
        .leaderboardRows({ ...pick, sim })
        .then((res) => {
          // A slow request for a board you have already navigated away from must
          // not paint over the one you are looking at.
          if (ticket === request) renderBoard(res);
        })
        .catch(() => {
          if (ticket === request) renderBoard(null);
        });
    }

    function refreshFilters() {
      return window.apex
        .leaderboardFilters(sim)
        .then((res) => {
          if (!res || !res.ok) {
            filters = [];
            filtersOk = false;
            renderFilters();
            renderBoard(res);
            return;
          }
          filters = res.rows || [];
          filtersOk = true;
          renderFilters();
          refresh();
        })
        .catch(() => {
          filters = [];
          filtersOk = false;
          renderFilters();
          renderBoard(null);
        });
    }

    {
      const trackSel = $(ids.track);
      if (trackSel) {
        trackSel.addEventListener('change', () => {
          if (notes.filter) CATALOG?.note(notes.filter);
          pick.trackId = trackSel.value;
          // Class and car both belong to the track; carrying them across would
          // ask for a board that has no laps on it.
          pick.carClass = '';
          pick.car = '';
          renderFilters();
          refresh();
        });
      }
      const carSel = $(ids.car);
      if (carSel) {
        carSel.addEventListener('change', () => {
          if (notes.filter) CATALOG?.note(notes.filter);
          pick.car = carSel.value;
          refresh();
        });
      }
      const findBox = ids.find ? $(ids.find) : null;
      if (findBox) {
        findBox.addEventListener('input', () => {
          findText = findBox.value;
          renderList();
        });
      }
    }

    return {
      sim,
      refreshFilters,
      refresh,
      /** The scored row the RankBar card should describe, or null for "you". */
      focus: () => focus,
    };
  }

  /** LMU's boards: the original Leaderboard tab, with reference pace. */
  const lmuBoard = createLeaderboard({
    sim: 'lmu',
    scoring: true,
    title: 'Leaderboard',
    ids: {
      track: '#board-track',
      classes: '#board-classes',
      condField: '#board-cond-field',
      conditions: '#board-conditions',
      car: '#board-car',
      title: '#board-title',
      count: '#board-count',
      list: '#board-list',
      empty: '#board-empty',
      refnote: '#board-refnote',
      cmpnote: '#board-cmpnote',
      hint: '#board-hint',
      find: '#board-find',
      you: '#board-you',
      // Scoped: the iRacing board's markup uses the same classes. With no laps
      // on any board the toolbar goes — filters for nothing.
      side: '[data-view="leaderboard"] .lbbar',
      main: '[data-view="leaderboard"] .lbmain',
      head: '#board-head',
    },
    emptyText:
      'No laps yet. Drive a clean lap in Le Mans Ultimate with Apex AIO running and the boards appear here.',
    notes: { filter: 'action:board.filter', compare: 'action:board.compare' },
    onFocus: () => renderLbRank(),
  });

  /**
   * iRacing's boards: the same board on iRacing's own tracks rows. No
   * reference pace (Ohne Speed's sheet is LMU's), so no Pace column, no
   * click-to-score and no RankBar card — everything else is the LMU board.
   */
  const iracingBoard = createLeaderboard({
    sim: 'iracing',
    scoring: false,
    title: 'Leaderboard',
    noTracksLabel: 'No circuits yet',
    ids: {
      track: '#irboard-track',
      classes: '#irboard-classes',
      condField: '#irboard-cond-field',
      conditions: '#irboard-conditions',
      car: '#irboard-car',
      title: '#irboard-title',
      count: '#irboard-count',
      list: '#irboard-list',
      empty: '#irboard-empty',
      cmpnote: '#irboard-cmpnote',
      welcome: '#irboard-welcome',
      head: '#irboard-head',
      find: '#irboard-find',
      you: '#irboard-you',
      main: '[data-view="iracingboard"] .lbmain',
    },
    notes: { filter: 'action:irboard.filter', compare: 'action:irboard.compare' },
  });

  /**
   * RaceRoom's boards (migration 0051): the iRacing board again, on RaceRoom's
   * own tracks rows — one per layout (`r3e-<layoutId>`). No reference pace.
   */
  const r3eBoard = createLeaderboard({
    sim: 'r3e',
    scoring: false,
    title: 'Leaderboard',
    noTracksLabel: 'No circuits yet',
    ids: {
      track: '#r3eboard-track',
      classes: '#r3eboard-classes',
      condField: '#r3eboard-cond-field',
      conditions: '#r3eboard-conditions',
      car: '#r3eboard-car',
      title: '#r3eboard-title',
      count: '#r3eboard-count',
      list: '#r3eboard-list',
      empty: '#r3eboard-empty',
      cmpnote: '#r3eboard-cmpnote',
      welcome: '#r3eboard-welcome',
      head: '#r3eboard-head',
      find: '#r3eboard-find',
      you: '#r3eboard-you',
      main: '[data-view="r3eboard"] .lbmain',
    },
    notes: { filter: 'action:r3eboard.filter', compare: 'action:r3eboard.compare' },
  });

  /**
   * The sim the panel is showing — `<html data-sim>`, set by the sim switch.
   * Absent (or unknown) means LMU: every install before iRacing support, and
   * the default.
   */
  function activeSim() {
    const root = document.documentElement;
    const s = root && root.dataset ? root.dataset.sim : undefined;
    return SIMS_API ? SIMS_API.simOr(s) : s === 'iracing' || s === 'r3e' ? s : 'lmu';
  }

  /** Each sim's leaderboard tab. One is hidden at a time (`data-sims`). */
  const BOARD_TAB_FOR_SIM = { lmu: 'leaderboard', iracing: 'iracingboard', r3e: 'r3eboard' };
  /** Whether a view name is one of the per-sim Leaderboard tabs. */
  const isBoardTab = (name) => Object.values(BOARD_TAB_FOR_SIM).includes(name);

  // --- Lap sync ------------------------------------------------------------
  /*
   * Whether the local laps have reached the league. Worth a line of its own
   * because the failure it reports is invisible otherwise: laps keep recording
   * perfectly while signed out, so without this the first sign that nothing was
   * uploading would be an empty leaderboard weeks later.
   */

  /** "just now", "6 min ago", "3 h ago" — enough precision to trust it. */
  function formatAgo(ms) {
    const mins = Math.floor((Date.now() - ms) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    return hours < 24 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
  }

  function renderLapSync(sync) {
    const s = sync || {};
    const btn = $('#sync-btn');
    let text;
    switch (s.status) {
      case 'syncing':
        text = 'Uploading…';
        break;
      case 'signed-out':
        // Not an error. Laps are safe locally and go up on the next sign-in.
        text = 'Sign in to put your laps on the leaderboards.';
        break;
      case 'offline':
        text = s.pending
          ? `Offline — ${s.pending} to upload when you're back.`
          : 'Offline — will retry.';
        break;
      case 'error':
        text = s.error || 'Upload failed — will retry.';
        break;
      case 'ok':
        text = s.pending
          ? `${s.pending} still to upload.`
          : `Laps synced to the leaderboards${s.lastOkAt ? ` · ${formatAgo(s.lastOkAt)}` : ''}.`;
        break;
      default:
        text = 'Waiting to sync.';
    }
    setText('#sync-text', text);
    setAttr('#sync-dot', 'data-status', s.status || 'idle');
    if (btn) btn.disabled = s.status === 'syncing' || s.status === 'signed-out';
  }

  function refreshLapSync() {
    window.apex.lapsSyncState().then(renderLapSync).catch(() => renderLapSync(null));
  }

  window.apex.onLapSync((s) => {
    renderLapSync(s);
    // A completed upload changes nothing on the chart, but the run that follows
    // a stint usually coincides with new laps on disk — cheap to re-read.
    if (s && s.status === 'ok') {
      refreshWeek();
      refreshPace();
    }
  });

  $('#sync-btn').addEventListener('click', async () => {
    renderLapSync({ status: 'syncing' });
    renderLapSync(await window.apex.lapsSync());
  });

  // --- Actions -------------------------------------------------------------

  async function copyUrl(url, label) {
    await window.apex.copy(url);
    CATALOG?.note('action:overlay.copy');
    showToast((label ? label + ' URL' : 'URL') + ' copied');
    // The Get started checklist's "on screen" row. OBS is another program —
    // there is no way to observe a Browser Source being added, and this copy
    // is the last moment Apex is involved, so it is the honest signal to take.
    // Every copy button in the panel funnels through here.
    window.APEX_ONBOARDING?.copiedOverlayUrl();
  }

  async function toggleOverlay(id, enabled) {
    CATALOG?.note('action:overlay.toggle');
    const state = await window.apex.updateSettings({
      enabledOverlays: { [id]: enabled },
    });
    renderOverlays(state.overlays, state.combinedUrl);
  }

  // Debounce rapid edits (typing a port, dragging the rate slider) so we don't
  // restart the server on every keystroke.
  function debounce(fn, ms) {
    let t = null;
    return (...args) => {
      if (t) clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }

  const commitPort = debounce(async (value) => {
    const state = await window.apex.updateSettings({ httpPort: value });
    renderSettings(state.settings);
    renderOverlays(state.overlays, state.combinedUrl);
    renderStatus(state.status);
  }, 600);

  const commitRate = debounce(async (value) => {
    const state = await window.apex.updateSettings({ updateRateHz: value });
    renderStatus(state.status);
  }, 350);

  // --- Wiring --------------------------------------------------------------

  portInput.addEventListener('input', () => {
    portEcho.textContent = portInput.value;
    const n = parseInt(portInput.value, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 65535) commitPort(n);
  });

  rateRange.addEventListener('input', () => {
    rateEcho.textContent = rateRange.value;
    commitRate(parseInt(rateRange.value, 10));
  });

  demoToggle.addEventListener('change', async () => {
    const state = await window.apex.updateSettings({ forceSimulator: demoToggle.checked });
    renderStatus(state.status);
  });

  // Widget background opacity. Debounced only lightly: nothing restarts on this
  // change, it is pushed straight to the overlays, so the operator can watch the
  // panels fade as they drag.
  const commitPanelOpacity = debounce(async (value) => {
    await window.apex.updateSettings({ panelOpacity: value });
  }, 120);

  /**
   * Per-widget background override. Same live-push contract as the global
   * slider — nothing restarts, the value goes straight out to the overlays — so
   * the operator drags it with the widget in view. `null` clears the override
   * and hands the widget back to the global slider.
   */
  const commitWidgetOpacity = debounce(async (id, value) => {
    await window.apex.updateSettings({ widgetOpacity: { [id]: value } });
  }, 120);

  /**
   * Keep every card still on Auto showing the global value as it is dragged.
   * Those sliders are a preview of what the widget is actually doing, so one
   * left sitting at the old number would be saying something untrue.
   */
  function syncAutoOpacityRows(value) {
    document.querySelectorAll('.ovcard__bg:not(.ovcard__bg--text)[data-auto="true"]').forEach((row) => {
      const range = row.querySelector('.ovcard__bg-range');
      const echo = row.querySelector('.ovcard__bg-echo');
      if (range) range.value = String(value);
      if (echo) echo.textContent = `${value}%`;
    });
  }

  bgRange.addEventListener('input', () => {
    bgEcho.textContent = bgRange.value;
    syncAutoOpacityRows(parseInt(bgRange.value, 10));
    commitPanelOpacity(parseInt(bgRange.value, 10));
  });

  // Text size. Same contract as the background slider — pushed straight to the
  // overlays, so the operator drags it while watching the widgets resize and
  // stops where the critical values read cleanly from their seat.
  const commitTextScale = debounce(async (value) => {
    await window.apex.updateSettings({ textScale: value });
  }, 120);

  /**
   * Per-widget Text size override; `null` hands the widget back to the global.
   * One debounce PER WIDGET: a shared one would drop the first card's change
   * when a second card is touched inside the window.
   */
  const textCommits = new Map();
  function commitWidgetTextScale(id, value) {
    if (!textCommits.has(id)) {
      textCommits.set(id, debounce(async (v) => {
        await window.apex.updateSettings({ widgetTextScale: { [id]: v } });
      }, 120));
    }
    textCommits.get(id)(value);
  }

  /** Keep every card still on Auto showing the global Text size as it is dragged. */
  function syncAutoTextRows(value) {
    document.querySelectorAll('.ovcard__bg--text[data-auto="true"]').forEach((row) => {
      const range = row.querySelector('.ovcard__bg-range');
      const echo = row.querySelector('.ovcard__bg-echo');
      if (range) range.value = String(value);
      if (echo) echo.textContent = String(value);
    });
  }

  textRange.addEventListener('input', () => {
    textEcho.textContent = textRange.value;
    syncAutoTextRows(parseInt(textRange.value, 10));
    commitTextScale(textScaleFromPt(parseInt(textRange.value, 10)));
  });

  // Radar car size. Same live-push contract as the two sliders above — it is the
  // radar's zoom, so the operator drags it with the widget in view and stops
  // where the cars read at a glance without crowding each other.
  const commitRadarIcons = debounce(async (value) => {
    await window.apex.updateSettings({ radarIconScale: value });
  }, 120);

  radarIconsRange.addEventListener('input', () => {
    radarIconsEcho.textContent = radarIconsRange.value;
    commitRadarIcons(parseInt(radarIconsRange.value, 10));
  });

  glowToggle.addEventListener('change', async () => {
    await window.apex.updateSettings({ changeGlow: glowToggle.checked });
  });

  if (irPitToggle) {
    irPitToggle.addEventListener('change', async () => {
      await window.apex.updateSettings({ iracingPitCommands: irPitToggle.checked });
    });
  }
  if (irPitPerTyreToggle) {
    irPitPerTyreToggle.addEventListener('change', async () => {
      await window.apex.updateSettings({ iracingPitPerTyre: irPitPerTyreToggle.checked });
    });
  }
  mfdFadeToggle.addEventListener('change', async () => {
    await window.apex.updateSettings({ mfdAutoFade: mfdFadeToggle.checked });
  });

  // Application behaviour. Confirmed with a toast rather than left silent: the
  // switch has no visible effect at the moment it moves — it pays off at the
  // next boot — so without a word back there is nothing to tell a working
  // switch from a dead one.
  if (startupToggle) {
    startupToggle.addEventListener('change', async () => {
      await window.apex.updateSettings({ launchOnStartup: startupToggle.checked });
      showToast(
        startupToggle.checked
          ? 'Apex will start with Windows, minimised.'
          : 'Apex will no longer start with Windows.',
      );
    });
  }

  // The web pit wall relay. Confirmed with a toast for the same reason as the
  // startup switch: nothing on this screen changes when it moves.
  if (webRelayToggle) {
    webRelayToggle.addEventListener('change', async () => {
      if (webRelayToggle.checked) CATALOG?.note('action:team.relay');
      await window.apex.updateSettings({ webRelay: webRelayToggle.checked });
      showToast(
        webRelayToggle.checked
          ? 'Your car will be sent to aio.apexandchillracing.co.uk while you drive.'
          : 'Your car will no longer be sent to the web pit wall.',
      );
    });
  }

  if (companionToggle) {
    companionToggle.addEventListener('change', async () => {
      await window.apex.updateSettings({ companion: companionToggle.checked });
      showToast(
        companionToggle.checked
          ? 'The phone app can see this PC.'
          : 'The phone app can no longer see this PC.',
      );
    });
  }

  // Speed units ride the appearance channel, so every readout in every widget
  // and every OBS source retunes without a restart.
  if (speedUnit) {
    speedUnit.addEventListener('change', async () => {
      await window.apex.updateSettings({
        speedUnit: speedUnit.value === 'mph' ? 'mph' : 'kph',
      });
    });
  }

  // Temperature units ride the same channel, for the same reason.
  if (tempUnit) {
    tempUnit.addEventListener('change', async () => {
      await window.apex.updateSettings({
        tempUnit: tempUnit.value === 'f' ? 'f' : 'c',
      });
    });
  }

  // --- Audio cues ----------------------------------------------------------

  /**
   * Preview the cue at the current volume, right here in the panel.
   *
   * A volume slider you cannot hear is a slider you set by guessing, and the
   * alternative — drive a lap, run wide, listen — is not a way to tune anything.
   * So the panel plays its own tone.
   *
   * This is a deliberate, and deliberately small, echo of the `release` cue in
   * `overlay/js/audio.js`: the two live in different worlds (this page is a
   * file:// document under a strict `script-src 'self'` policy, the overlays are
   * served over HTTP) and there is no way for one to load the other's script.
   * What is duplicated is one envelope and two frequencies — kept in step by
   * hand, and worth it for a slider the operator can actually set by ear. The
   * cue vocabulary itself is NOT duplicated; audio.js remains the only place
   * that decides which event sounds like what.
   */
  let previewCtx = null;

  function previewCue() {
    const volume = Math.min(1, Math.max(0, parseInt(audioRange.value, 10) / 100));
    if (!audioToggle.checked || volume <= 0) return;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return;
    try {
      if (!previewCtx) previewCtx = new Ctor();
      if (previewCtx.state === 'suspended') void previewCtx.resume();
      // The `release` cue: two rising tones. Mirrors CUES.release in audio.js.
      const peak = 0.6 * volume;
      const step = 0.09;
      const at = previewCtx.currentTime + 0.01;
      [660, 990].forEach((freq, i) => {
        const osc = previewCtx.createOscillator();
        const gain = previewCtx.createGain();
        const t0 = at + i * step;
        const dur = step * 0.92;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0, t0);
        gain.gain.linearRampToValueAtTime(peak, t0 + 0.006);
        gain.gain.setValueAtTime(peak, t0 + Math.max(0.006, dur - 0.04));
        gain.gain.linearRampToValueAtTime(0, t0 + dur);
        osc.connect(gain);
        gain.connect(previewCtx.destination);
        osc.start(t0);
        osc.stop(t0 + dur + 0.01);
      });
    } catch {
      // No audio device / blocked context — the setting still saves and the
      // overlays still cue; only this preview is silent.
    }
  }

  audioToggle.addEventListener('change', async () => {
    await window.apex.updateSettings({ audioCues: audioToggle.checked });
    if (audioToggle.checked) previewCue();
  });

  // Same live-push contract as the visual sliders, plus a preview on release
  // rather than on every input event — dragging a slider through forty values
  // would otherwise fire forty overlapping tones.
  const commitAudioVolume = debounce(async (value) => {
    await window.apex.updateSettings({ audioVolume: value });
  }, 120);

  audioRange.addEventListener('input', () => {
    audioEcho.textContent = audioRange.value;
    commitAudioVolume(parseInt(audioRange.value, 10));
  });
  audioRange.addEventListener('change', previewCue);

  audioTest.addEventListener('click', (e) => {
    // The button sits inside the field's <label>, so a bare click would also
    // toggle/focus the control the label is for.
    e.preventDefault();
    previewCue();
  });

  // --- Sponsor logos -------------------------------------------------------

  /**
   * Render the installed logo list. Empty is the normal state for most users,
   * so it gets a plain explanatory row rather than looking like a failure.
   */
  function renderSponsors(names) {
    sponsorList.innerHTML = '';
    if (!names || names.length === 0) {
      const li = document.createElement('li');
      li.className = 'sponsor-list__empty';
      li.textContent = 'No logos added yet.';
      sponsorList.appendChild(li);
      return;
    }
    names.forEach((name) => {
      const li = document.createElement('li');
      li.className = 'sponsor-list__item';
      const label = document.createElement('span');
      label.className = 'sponsor-list__name';
      label.textContent = name;
      const remove = document.createElement('button');
      remove.className = 'btn btn--ghost btn--sm';
      remove.textContent = 'Remove';
      remove.addEventListener('click', async () => {
        remove.disabled = true;
        renderSponsors(await window.apex.sponsorsRemove(name));
      });
      li.appendChild(label);
      li.appendChild(remove);
      sponsorList.appendChild(li);
    });
  }

  sponsorsToggle.addEventListener('change', async () => {
    const state = await window.apex.updateSettings({ sponsorsEnabled: sponsorsToggle.checked });
    renderStatus(state.status);
  });

  const commitSponsorInterval = debounce(async (value) => {
    const state = await window.apex.updateSettings({ sponsorIntervalSec: value });
    renderStatus(state.status);
  }, 350);

  sponsorRange.addEventListener('input', () => {
    sponsorEcho.textContent = sponsorRange.value;
    commitSponsorInterval(parseInt(sponsorRange.value, 10));
  });

  sponsorAdd.addEventListener('click', async () => {
    sponsorAdd.disabled = true;
    try {
      renderSponsors(await window.apex.sponsorsAdd());
    } finally {
      sponsorAdd.disabled = false;
    }
  });

  ingameToggle.addEventListener('change', async () => {
    // Only switching it ON is a use. Counting the off as well would make a
    // driver who tried the layer once and rejected it look like two evenings
    // of adoption.
    if (ingameToggle.checked) CATALOG?.note('action:overlay.ingame');
    const state = await window.apex.updateSettings({ ingameEnabled: ingameToggle.checked });
    renderSettings(state.settings);
    renderStatus(state.status);
    if (ingameToggle.checked && !state.status.running) {
      showToast('Press Start to show the overlays');
    }
  });

  // The Dashboard's On stream card: there is no master OBS switch (each widget
  // goes on stream from its own page), so the card opens the gallery.
  const dbdStream = $('#dbd-stream');
  if (dbdStream) dbdStream.addEventListener('click', () => showView('overlays'));

  // The Overlays tab's "turn it on" button is the Dashboard switch, flipped:
  // the same change handler runs, so the setting has one source of truth.
  if (ovIngameOn) {
    ovIngameOn.addEventListener('click', () => {
      if (ingameToggle.checked) return;
      ingameToggle.checked = true;
      ingameToggle.dispatchEvent(new Event('change'));
    });
  }

  vrToggle.addEventListener('change', async () => {
    if (vrToggle.checked) CATALOG?.note('action:overlay.vr');
    const state = await window.apex.updateSettings({ vr: { enabled: vrToggle.checked } });
    renderSettings(state.settings);
    renderStatus(state.status);
  });

  /** A widget switched in or out of the headset, from its panel page's big switch. */
  async function setVrWidgetOn(id, on) {
    const state = await window.apex.updateSettings({ vr: { widgets: { [id]: { on: !!on } } } });
    renderSettings(state.settings);
  }

  vrMfdHide.addEventListener('change', async () => {
    const state = await window.apex.updateSettings({ vr: { mfdHideSec: parseInt(vrMfdHide.value, 10) } });
    renderSettings(state.settings);
  });

  // Placement goes live while dragging, so the driver can wear the headset and
  // walk the panel into place. Debounced: SteamVR takes a transform instantly,
  // but there is no point writing config.json sixty times a second. Patches
  // accumulate per widget between flushes, so nudging two controls inside one
  // debounce window sends both.
  let vrPatch = {};
  const flushVrPlacement = debounce(async () => {
    const patch = vrPatch;
    vrPatch = {};
    await window.apex.updateSettings({ vr: { widgets: patch } });
  }, 80);

  /** Record one control's new value for the picked widget and send it. */
  function commitVrField(slider) {
    if (!vrAdjustId) return;
    const value = parseInt(slider.range.value, 10) / slider.scale;
    slider.echo.textContent = slider.range.value;
    vrPatch[vrAdjustId] = { ...(vrPatch[vrAdjustId] || {}), [slider.key]: value };
    // Keep the local copy current, so flipping the picker away and back shows
    // the number just set rather than the one from the last full render.
    if (lastVr && lastVr.widgets && lastVr.widgets[vrAdjustId]) {
      lastVr.widgets[vrAdjustId] = { ...lastVr.widgets[vrAdjustId], [slider.key]: value };
      // And the page's "80 cm ahead · …" line, without redrawing the gallery.
      if (vrGallery) vrGallery.placed(vrAdjustId, lastVr.widgets[vrAdjustId]);
    }
    flushVrPlacement();
  }

  for (const slider of VR_SLIDERS) {
    slider.range.addEventListener('input', () => commitVrField(slider));
  }

  // −/+ beside every control: one step (1 cm, 1°, 5 %) per press, for the
  // adjustments too fine to hit by dragging — the tester's first complaint.
  vrView.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-vr-nudge]');
    if (!btn) return;
    const slider = VR_SLIDERS.find((s) => s.key === btn.getAttribute('data-vr-nudge'));
    if (!slider) return;
    const r = slider.range;
    const step = parseFloat(r.step) || 1;
    const next = parseFloat(r.value) + step * (btn.getAttribute('data-dir') === '-1' ? -1 : 1);
    r.value = String(Math.min(parseFloat(r.max), Math.max(parseFloat(r.min), next)));
    commitVrField(slider);
  });

  vrResetBtn.addEventListener('click', async () => {
    if (!vrAdjustId) return;
    const state = await window.apex.updateSettings({ vr: { widgets: { [vrAdjustId]: null } } });
    renderSettings(state.settings);
  });

  ingameAutoToggle.addEventListener('change', async () => {
    const state = await window.apex.updateSettings({ ingameAutoHide: ingameAutoToggle.checked });
    renderSettings(state.settings);
    renderStatus(state.status);
  });

  // Nothing visible happens in this window — the effect is in OBS, within a
  // second (sources poll /appearance.json) — so say so.
  obsAutoToggle.addEventListener('change', async () => {
    const state = await window.apex.updateSettings({ obsAutoHide: obsAutoToggle.checked });
    renderSettings(state.settings);
    showToast(
      obsAutoToggle.checked
        ? 'OBS overlays now hide when you are not driving'
        : 'OBS overlays stay on screen all the time',
    );
  });

  // The switch has no visible effect from this window — it changes what a drag
  // does over on the overlay layer — so say what happened, the same bargain the
  // "Launch on startup" toggle takes.
  ingameDockToggle.addEventListener('change', async () => {
    await window.apex.updateSettings({ ingameMagneticDock: ingameDockToggle.checked });
    showToast(
      ingameDockToggle.checked
        ? 'Magnetic docking on — widgets snap to each other in Edit layout (hold Alt to place freely).'
        : 'Magnetic docking off — widgets move freely again.',
    );
  });

  // Like docking, nothing changes in this window — say what the switch does.
  if (ingameEdgeBarToggle) {
    ingameEdgeBarToggle.addEventListener('change', async () => {
      await window.apex.updateSettings({ ingameEdgeBar: ingameEdgeBarToggle.checked });
      showToast(
        ingameEdgeBarToggle.checked
          ? 'Edit bar on: move the mouse to the top of your main screen, in the middle, to open Edit layout.'
          : 'Edit bar off: use the overlay hotkey or Edit layout here instead.',
      );
    });
  }

  igEditBtn.addEventListener('click', async () => {
    const editing = !!lastStatus.ingameEditing;
    if (!editing) CATALOG?.note('action:overlay.layout');
    const status = editing
      ? await window.apex.ingameEditStop()
      : await window.apex.ingameEditStart();
    renderStatus(status);
  });

  igResetBtn.addEventListener('click', async () => {
    await window.apex.ingameLayoutReset();
    showToast('In-game layout reset');
  });

  igRefreshBtn.addEventListener('click', async () => {
    const done = await window.apex.ingameRefresh();
    showToast(done ? 'In-game overlays refreshed' : 'The in-game overlay is not running');
  });

  // Click the hotkey chip, then press a combination to bind it.
  igHotkeyBtn.addEventListener('click', () => {
    capturingHotkey = true;
    igHotkeyBtn.textContent = 'Press a key…';
    igHotkeyBtn.setAttribute('data-capturing', 'true');
    igHotkeyBtn.focus();
  });

  function stopCapture() {
    capturingHotkey = false;
    igHotkeyBtn.removeAttribute('data-capturing');
  }

  igHotkeyBtn.addEventListener('keydown', (e) => {
    if (!capturingHotkey) return;
    e.preventDefault();
    if (e.key === 'Escape') {
      stopCapture();
      renderHotkey(lastShortcut);
      return;
    }
    const accel = eventToAccelerator(e);
    if (!accel) return; // still holding only modifiers
    stopCapture();
    lastShortcut = accel;
    void commitHotkey(accel);
    showToast('Hotkey set to ' + accel);
  });

  igHotkeyBtn.addEventListener('blur', () => {
    if (capturingHotkey) {
      stopCapture();
      renderHotkey(lastShortcut);
    }
  });

  igHotkeyClear.addEventListener('click', async () => {
    stopCapture();
    lastShortcut = '';
    await commitHotkey('');
    showToast('Hotkey cleared');
  });

  powerBtn.addEventListener('click', async () => {
    const running = powerBtn.getAttribute('data-running') === 'true';
    powerBtn.disabled = true;
    const status = running ? await window.apex.stopServer() : await window.apex.startServer();
    renderStatus(status);
    // Refresh overlay URLs in case the port changed while stopped.
    const state = await window.apex.getState();
    renderOverlays(state.overlays, state.combinedUrl);
    powerBtn.disabled = false;
  });

  // Copy buttons that reference a target input by id (the combined URL box).
  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.getAttribute('data-copy-target'));
      if (target) await copyUrl(target.value, 'All-in-one');
    });
  });

  // --- Bindings -------------------------------------------------------------
  // Each row captures a key the same way the in-game hotkey chip does
  // (eventToAccelerator above), so there is one capture behaviour in the app.

  const bindingList = $('#binding-list');
  /** The row currently capturing, so a second click elsewhere cancels it. */
  let capturingBind = null;

  function stopBindCapture() {
    if (!capturingBind) return;
    const { chip, previous } = capturingBind;
    chip.removeAttribute('data-capturing');
    chip.textContent = previous || 'Click to bind';
    chip.setAttribute('data-empty', String(!previous));
    capturingBind = null;
  }

  async function commitBinding(actionId, accel, chip) {
    const res = await window.apex.actionBind(actionId, accel);
    if (res && res.ok === false && res.error) {
      // The key registered nowhere — almost always another app owning it.
      chip.setAttribute('data-error', 'true');
      showToast(`Could not bind: ${res.error}`);
      setTimeout(() => chip.removeAttribute('data-error'), 1600);
    } else {
      showToast(accel ? `Bound to ${accel}` : 'Binding cleared');
    }
    await renderBindings();
  }

  /** A device name short enough to sit on a chip; the full name is in the title. */
  function shortDevice(name) {
    const s = String(name || '').trim();
    return s.length > 16 ? s.slice(0, 15) + '…' : s;
  }

  function bindingRow(action) {
    const li = document.createElement('li');
    li.className = 'binding-row';

    const info = document.createElement('div');
    info.className = 'binding-row__info';
    const label = document.createElement('div');
    label.className = 'binding-row__label';
    label.textContent = action.label;
    const meta = document.createElement('div');
    meta.className = 'binding-row__meta';
    // A delta action is one an encoder can sweep; say so, it changes how you bind it.
    meta.textContent = action.kind === 'delta' ? 'steps up / down' : 'single press';
    info.appendChild(label);
    info.appendChild(meta);

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'hotkey__key binding-row__key';
    chip.textContent = action.binding || 'Click to bind';
    chip.setAttribute('data-empty', String(!action.binding));
    chip.addEventListener('click', () => {
      stopBindCapture();
      capturingBind = { chip, actionId: action.id, previous: action.binding };
      chip.setAttribute('data-capturing', 'true');
      chip.textContent = 'Press a key…';
      chip.focus();
    });
    chip.addEventListener('keydown', (e) => {
      if (!capturingBind || capturingBind.chip !== chip) return;
      e.preventDefault();
      if (e.key === 'Escape') return stopBindCapture();
      const accel = eventToAccelerator(e);
      if (!accel) return; // modifier held on its own — keep waiting
      const id = capturingBind.actionId;
      capturingBind = null;
      chip.removeAttribute('data-capturing');
      void commitBinding(id, accel, chip);
    });
    chip.addEventListener('blur', () => {
      if (capturingBind && capturingBind.chip === chip) stopBindCapture();
    });

    // Clears EVERYTHING bound to this action — the key and both wheel
    // directions. It used to clear only the key, which is not what a row-level
    // "×" says it does: the wheel binding stayed, kept firing, and the only way
    // to remove it was a right-click on the chip that nothing advertised.
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'hotkey__clear';
    clear.title = 'Clear every binding on this action (key and wheel)';
    clear.innerHTML = '&times;';
    clear.addEventListener('click', async () => {
      await commitBinding(action.id, '', chip);
      if (action.wheel && (action.wheel.inc.length || action.wheel.dec.length)) {
        for (const dir of ['inc', 'dec']) {
          if (action.wheel[dir].length) await window.apex.wheelBind(action.id, dir, null);
        }
        showToast('Cleared key and wheel bindings');
        await renderBindings();
      }
    });

    // Wheel chips. A `delta` action gets two directions (an encoder's two
    // ways); a `pulse` action gets one. Each direction holds a LIST of buttons
    // and any one of them fires the action — the same job on a GT rim and a
    // Formula rim, without rebinding on every rim swap. One chip per bound
    // button (click to rebind that one, × to remove it), then an add chip that
    // listens for the next press and ADDS it. Unlike a global hotkey, a wheel
    // button is NOT consumed — the sim still receives it, so it can safely be
    // a button LMU also uses.
    const wheelWrap = document.createElement('div');
    wheelWrap.className = 'binding-row__wheels';
    const dirs = action.kind === 'delta' ? ['dec', 'inc'] : ['inc'];
    const wheel = action.wheel || { inc: [], dec: [] };
    // Name the device on the chip only when the row spans more than one — then
    // "btn 3" alone no longer says which rim it is on.
    const devices = new Set([...wheel.inc, ...wheel.dec].map((b) => b.device));
    const showDevice = devices.size > 1;

    /** Capture one press; null (after a toast) when nothing came. */
    async function captureWheel(el) {
      el.setAttribute('data-capturing', 'true');
      el.textContent = 'press…';
      const res = await window.apex.wheelCapture();
      el.removeAttribute('data-capturing');
      if (!res || res.ok === false) {
        showToast(res && res.error ? res.error : 'No button captured');
        await renderBindings();
        return null;
      }
      return res;
    }

    async function bindWheel(dir, res, target) {
      const out = await window.apex.wheelBind(
        action.id,
        dir,
        { device: res.device, button: res.button },
        target ? { device: target.device, button: target.button } : null,
      );
      const name = `${res.device} ${res.label || `button ${res.button}`}`;
      if (out && out.ok === false) showToast(`Could not bind: ${out.error || 'failed'}`);
      else if (out && out.duplicate) showToast(`${name} is already bound here`);
      else showToast(target ? `Rebound to ${name}` : `Bound to ${name}`);
      await renderBindings();
    }

    for (const dir of dirs) {
      const glyph = action.kind === 'delta' ? (dir === 'dec' ? '− ' : '+ ') : '';
      const group = document.createElement('div');
      group.className = 'binding-row__wheeldir';
      for (const bound of wheel[dir]) {
        // `label` names hat directions ("hat 1 up") that a bare number cannot.
        const boundLabel = bound.label || `btn ${bound.button}`;
        const pill = document.createElement('span');
        pill.className = 'binding-row__wheelpill';
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'hotkey__key binding-row__wheel';
        chip.textContent = glyph + boundLabel + (showDevice ? ` · ${shortDevice(bound.device)}` : '');
        chip.setAttribute('data-empty', 'false');
        chip.title = `${bound.device} ${boundLabel} — click to rebind this one`;
        chip.addEventListener('click', async () => {
          const res = await captureWheel(chip);
          if (res) await bindWheel(dir, res, bound);
        });
        // Right-click still removes, as it always has.
        const remove = async (e) => {
          if (e) e.preventDefault();
          await window.apex.wheelBind(action.id, dir, null, {
            device: bound.device,
            button: bound.button,
          });
          showToast(`Removed ${bound.device} ${boundLabel}`);
          await renderBindings();
        };
        chip.addEventListener('contextmenu', remove);
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'binding-row__wheelx';
        x.title = `Remove ${bound.device} ${boundLabel}`;
        x.setAttribute('aria-label', x.title);
        x.innerHTML = '&times;';
        x.addEventListener('click', () => void remove());
        pill.appendChild(chip);
        pill.appendChild(x);
        group.appendChild(pill);
      }
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'hotkey__key binding-row__wheel binding-row__wheeladd';
      const empty = wheel[dir].length === 0;
      add.textContent = empty ? glyph + 'wheel' : (glyph || '+ ') + 'another';
      add.setAttribute('data-empty', 'true');
      add.title = empty
        ? 'Click, then press a wheel button'
        : 'Add another button for this — e.g. the same one on your other wheel rim';
      add.addEventListener('click', async () => {
        const res = await captureWheel(add);
        if (res) await bindWheel(dir, res, null);
      });
      group.appendChild(add);
      wheelWrap.appendChild(group);
    }

    const test = document.createElement('button');
    test.type = 'button';
    test.className = 'btn btn--ghost btn--sm';
    test.textContent = 'Test';
    test.addEventListener('click', async () => {
      const res = await window.apex.actionRun(action.id, 1);
      // Aid actions legitimately refuse when the sim isn't focused; that is a
      // useful answer, not a failure to hide.
      showToast(res && res.ok === false ? res.error || 'Action failed' : 'Sent');
    });

    li.appendChild(info);
    li.appendChild(chip);
    li.appendChild(clear);
    li.appendChild(wheelWrap);
    li.appendChild(test);
    return li;
  }

  /**
   * The VR tab's own short list: the headset MFD's show/hide, then the four
   * pit-menu buttons that drive it. The same actions and the same bindings as
   * the full list — a row here is only another view of one there.
   */
  const VR_BINDING_IDS = ['vr.mfd', 'pit.rowUp', 'pit.rowDown', 'pit.valueInc', 'pit.valueDec'];

  function renderVrBindings(list) {
    vrBindingList.innerHTML = '';
    // The headset MFD is LMU's. In another sim the four pit-menu buttons still
    // exist (they drive the iRacing Pit panel), but not as VR MFD controls.
    if (!list.some((a) => a.id === 'vr.mfd')) return;
    for (const id of VR_BINDING_IDS) {
      const action = list.find((a) => a.id === id);
      if (action) vrBindingList.appendChild(bindingRow(action));
    }
  }

  async function renderBindings() {
    const list = await window.apex.actionsList();
    renderVrBindings(list);
    bindingList.innerHTML = '';
    let group = null;
    for (const action of list) {
      if (action.group !== group) {
        group = action.group;
        const head = document.createElement('li');
        head.className = 'binding-group';
        head.textContent = group;
        bindingList.appendChild(head);
      }
      bindingList.appendChild(bindingRow(action));
    }
    if (list.length === 0) {
      const li = document.createElement('li');
      li.className = 'sponsor-list__empty';
      li.textContent = 'No actions available.';
      bindingList.appendChild(li);
    }
  }

  /*
   * Which controllers the app can actually see, and what each one exposes.
   *
   * Worth a place in the UI because "my wheel does nothing" has two very
   * different causes that look identical from the outside: the device is not
   * being enumerated at all, or it is, but the control being pressed is not a
   * button. Showing the hat/axis counts separates those in one glance — a rim
   * whose funky switches are hats reads as such here, and a knob left in
   * Simagic's "absolute value mode" shows up in the axis count instead of the
   * button count, which is exactly why it refuses to bind.
   */
  const wheelDevicesScan = document.getElementById('wheel-devices-scan');
  const wheelDevicesOut = document.getElementById('wheel-devices-out');

  function showWheelDevices(res) {
    if (!res || res.available === false) {
      wheelDevicesOut.textContent = ` controller input unavailable: ${
        (res && res.error) || 'unknown reason'}`;
      return;
    }
    const parts = (res.devices || []).map((d) => {
      const c = d.caps;
      const spec = c ? ` (${c.buttons} buttons, ${c.povs} hats, ${c.axes} axes)` : '';
      return d.product + spec;
    });
    for (const p of res.problems || []) {
      // 'slow' names a USB device that is not answering Windows (see
      // gamepad.js) — a replug instruction, not an open failure.
      parts.push(p.kind === 'slow' ? `⚠ ${p.product} ${p.error}` : `${p.product} — could not open: ${p.error}`);
    }
    wheelDevicesOut.textContent = parts.length
      ? ` ${parts.join(' · ')}`
      : ' no controllers attached';
  }

  async function renderWheelDevices() {
    wheelDevicesOut.textContent = ' scanning…';
    showWheelDevices(await window.apex.wheelDevices());
  }

  wheelDevicesScan.addEventListener('click', () => void renderWheelDevices());
  // Scan on load, so the wheel is listed the moment the page is open rather
  // than only after the button is pressed…
  void renderWheelDevices();
  // …and track the reader's own re-scans, so a wheel whose driver dropped and
  // recreated it mid-session updates this line without anyone clicking Scan.
  window.apex.onWheelDevices((res) => showWheelDevices(res));

  // --- Shared-memory plugin health ------------------------------------------
  /*
   * The three things that must all be true before LMU publishes any telemetry,
   * shown as three rows so the broken one names itself.
   *
   * The row that earns this card is the runtime. A machine missing MSVCR120
   * (VC++ 2013) has a plugin that is present, enabled, and completely inert:
   * the game loads nothing, says nothing, and every overlay that needs shared
   * memory stays blank. Before this card the only way to find that out was to
   * hand-run a PowerShell probe against the mapping objects.
   */
  const pluginChecks = document.getElementById('plugin-checks');
  const pluginStatusEl = document.getElementById('plugin-status');
  const pluginFix = document.getElementById('plugin-fix');
  const pluginRecheck = document.getElementById('plugin-recheck');
  /** What the fix button does right now — set per render, read on click. */
  let pluginFixAction = null;

  function pluginRow(label, ok, detail) {
    const li = document.createElement('li');
    li.className = 'binding-row';
    const name = document.createElement('span');
    name.className = 'binding-row__label';
    name.textContent = label;
    const state = document.createElement('span');
    state.className = ok ? 'field__hint' : 'field__hint plugin-check--bad';
    state.textContent = `${ok ? '✓' : '✗'} ${detail}`;
    li.appendChild(name);
    li.appendChild(state);
    return li;
  }

  async function renderPluginStatus() {
    if (!pluginChecks) return;
    const s = await window.apex.pluginStatus();
    pluginChecks.innerHTML = '';
    pluginFixAction = null;
    if (!s || s.ok === false) {
      pluginStatusEl.textContent = (s && s.error) || 'Could not check the plugin.';
      pluginFix.hidden = true;
      return;
    }
    if (s.verdict === 'no-lmu') {
      pluginStatusEl.textContent =
        'Le Mans Ultimate was not found on this PC, so there is nothing to install into.';
      pluginFix.hidden = true;
      return;
    }

    pluginChecks.appendChild(
      pluginRow('Plugin file', s.dllPresent, s.dllPresent ? 'in the game folder' : 'not installed'),
    );
    pluginChecks.appendChild(
      pluginRow('Switched on in LMU', s.enabled, s.enabled ? 'enabled' : 'not enabled'),
    );
    pluginChecks.appendChild(
      pluginRow(
        'Windows runtime',
        s.runtimeOk,
        s.runtimeOk ? `${s.runtimeName} present` : `${s.runtimeName} MISSING`,
      ),
    );

    // Worst-first, and each message says what to DO, not just what is wrong.
    if (s.verdict === 'missing-runtime') {
      pluginStatusEl.textContent =
        'The plugin is installed correctly but Windows cannot load it — the ' +
        'runtime it needs is missing, so LMU publishes no telemetry at all. ' +
        'Install it, then restart the game.';
      pluginFix.hidden = false;
      pluginFix.textContent = 'Get the runtime';
      pluginFix.disabled = false;
      pluginFixAction = () => window.apex.openInBrowser(s.runtimeUrl);
      return;
    }
    if (s.verdict === 'ok') {
      pluginStatusEl.textContent = s.lmuRunning
        ? 'All good. Telemetry should be live.'
        : 'All good. Launch LMU and telemetry will be live.';
      pluginFix.hidden = true;
      return;
    }
    // not-installed / not-enabled — fixable by us, but never while LMU is up.
    if (s.lmuRunning) {
      pluginStatusEl.textContent =
        'Close Le Mans Ultimate and press this — the game overwrites its plugin ' +
        'config on exit, so a change made now would be thrown away.';
      pluginFix.hidden = false;
      pluginFix.textContent = 'Install it now';
      pluginFix.disabled = true;
      return;
    }
    pluginStatusEl.textContent =
      s.verdict === 'not-installed'
        ? 'The plugin is not in the game folder yet.'
        : 'The plugin is there but not switched on in LMU.';
    pluginFix.hidden = false;
    pluginFix.textContent = 'Install it now';
    pluginFix.disabled = false;
    pluginFixAction = async () => {
      pluginFix.disabled = true;
      pluginStatusEl.textContent = 'Installing…';
      const res = await window.apex.pluginInstall();
      if (!res || res.ok === false) {
        pluginStatusEl.textContent = (res && res.error) || 'Could not install the plugin.';
      }
      await renderPluginStatus();
    };
  }

  if (pluginFix) {
    pluginFix.addEventListener('click', () => {
      if (pluginFixAction) void pluginFixAction();
    });
  }
  if (pluginRecheck) {
    pluginRecheck.addEventListener('click', () => {
      pluginStatusEl.textContent = 'Checking…';
      void renderPluginStatus();
    });
  }

  // --- Where the game is on disk --------------------------------------------
  /*
   * The manual override for LMU's install folder, and the readout of where we
   * looked.
   *
   * This card exists because of a failure mode with no visible cause. The app
   * reaches the game two completely different ways: over its loopback REST API
   * (telemetry, standings, the delta, the live garage sliders) and through the
   * FILE SYSTEM (dropping a community setup into the sim's Settings folder,
   * writing the missing key bindings into keyboard.json, installing the
   * shared-memory plugin). The REST half needs nothing but a port and works on
   * any install anywhere. The file half needs the install's path, which is
   * inferred from Steam's registry keys and its library list — and on a rig
   * where those do not name the game, the app looks completely healthy while
   * exactly two features fail with "LMU install not found".
   *
   * So the card leads with what was FOUND, not with a button: a driver whose
   * detection is fine should be able to read one line and stop, and a driver
   * whose detection is broken should see which of the two halves is missing
   * before being asked to go hunting for a folder.
   */
  const lmuPathChecks = document.getElementById('lmu-path-checks');
  const lmuPathStatus = document.getElementById('lmu-path-status');
  const lmuPathPick = document.getElementById('lmu-path-pick');
  const lmuPathClear = document.getElementById('lmu-path-clear');
  const lmuPathRecheck = document.getElementById('lmu-path-recheck');

  /** One "what we found" row: a label, a tick or a cross, and the path. */
  function lmuPathRow(label, ok, detail) {
    const li = document.createElement('li');
    li.className = 'binding-row';
    const name = document.createElement('span');
    name.className = 'binding-row__label';
    name.textContent = label;
    const state = document.createElement('span');
    state.className = ok ? 'field__hint' : 'field__hint plugin-check--bad';
    state.textContent = `${ok ? '✓' : '✗'} ${detail}`;
    // Paths run long and a truncated one is useless for support; let it wrap
    // and keep the whole thing on hover.
    state.title = detail;
    li.appendChild(name);
    li.appendChild(state);
    return li;
  }

  function paintLmuPaths(report) {
    if (!lmuPathChecks) return;
    lmuPathChecks.innerHTML = '';
    if (!report || report.ok === false) {
      lmuPathStatus.textContent = (report && report.error) || 'Could not check the game folder.';
      return;
    }
    lmuPathChecks.appendChild(
      lmuPathRow(
        'Game folder',
        Boolean(report.root),
        report.root || 'not found on this PC',
      ),
    );
    lmuPathChecks.appendChild(
      lmuPathRow(
        'Setups + controls',
        Boolean(report.playerDir),
        report.playerDir || 'no UserData\\player folder',
      ),
    );
    if (report.chosen) {
      lmuPathChecks.appendChild(
        lmuPathRow(
          'You chose',
          report.chosenValid,
          report.chosenValid ? report.chosen : `${report.chosen} — not there any more`,
        ),
      );
    }

    lmuPathClear.hidden = !report.chosen;
    if (report.found) {
      lmuPathStatus.textContent = report.chosen
        ? 'Using the folder you chose. Community setups and key bindings can write.'
        : 'Found automatically. Nothing to do here.';
      lmuPathPick.textContent = 'Choose a different folder…';
      lmuPathPick.className = 'btn btn--ghost btn--sm';
    } else {
      lmuPathStatus.textContent =
        'Le Mans Ultimate wasn’t found. Choose the game folder to install setups and ' +
        'write key bindings — everything else works without it.';
      lmuPathPick.textContent = 'Choose the folder…';
      lmuPathPick.className = 'btn btn--accent';
    }
  }

  async function renderLmuPaths() {
    if (!lmuPathChecks) return;
    paintLmuPaths(await window.apex.lmuPaths());
  }

  if (lmuPathPick) {
    lmuPathPick.addEventListener('click', async () => {
      lmuPathPick.disabled = true;
      const res = await window.apex.lmuPickPath();
      lmuPathPick.disabled = false;
      if (res && res.canceled) return;
      if (res && res.ok === false) {
        lmuPathStatus.textContent = res.error || 'That folder could not be used.';
        return;
      }
      paintLmuPaths(res);
      // The two features this unblocks both read the path when they render, so
      // refresh them here rather than leaving stale "not found" cards behind.
      void renderLmuBindings();
      void renderPluginStatus();
    });
  }
  if (lmuPathClear) {
    lmuPathClear.addEventListener('click', async () => {
      const res = await window.apex.lmuSetPath('');
      paintLmuPaths(res);
      void renderLmuBindings();
      void renderPluginStatus();
    });
  }
  if (lmuPathRecheck) {
    lmuPathRecheck.addEventListener('click', () => {
      lmuPathStatus.textContent = 'Checking…';
      void renderLmuPaths();
    });
  }
  // LMU's install folder means nothing in iRacing mode (the card is hidden).
  if (IS_LMU) void renderLmuPaths();

  // --- LMU's own controls file ----------------------------------------------
  /*
   * Shows what the overlay would bind inside LMU and writes it on request. The
   * whole card is inert while the game is running: LMU rewrites its controls
   * file from memory when it exits, so a write made now would survive a test
   * and be gone at the next launch — the worst kind of failure, because it
   * looks like success.
   */
  const lmuBindList = document.getElementById('lmu-bind-list');
  const lmuBindApply = document.getElementById('lmu-bind-apply');
  const lmuBindRestore = document.getElementById('lmu-bind-restore');
  const lmuBindStatus = document.getElementById('lmu-bind-status');
  const lmuBindToggle = document.getElementById('lmu-bind-toggle');
  /** The row list collapses when every control is already covered — 20+ lines
   *  of "already bound in LMU" say nothing the status line doesn't. Expanded
   *  stays a user choice for the session. */
  let lmuListExpanded = false;
  let lmuRowCount = 0;

  function lmuApplyCollapse(allBound) {
    if (lmuBindList) lmuBindList.hidden = allBound && !lmuListExpanded;
    if (lmuBindToggle) {
      lmuBindToggle.hidden = !allBound;
      lmuBindToggle.textContent = lmuListExpanded
        ? 'Hide the list'
        : `Show all ${lmuRowCount} bound controls`;
    }
  }

  function lmuBindRow(row) {
    const li = document.createElement('li');
    li.className = 'binding-row';
    const name = document.createElement('span');
    name.className = 'binding-row__label';
    name.textContent = row.label;
    const state = document.createElement('span');
    state.className = 'field__hint';
    if (row.status === 'already-bound') {
      state.textContent = 'already bound in LMU';
    } else if (row.status === 'will-bind') {
      state.textContent = `will bind → ${row.proposedLabel}`;
    } else {
      state.textContent = 'no spare key left';
    }
    li.appendChild(name);
    li.appendChild(state);
    return li;
  }

  async function renderLmuBindings() {
    if (!lmuBindList) return;
    const plan = await window.apex.lmuBindPlan();
    lmuBindList.innerHTML = '';
    if (!plan || plan.ok === false || !plan.path) {
      lmuBindStatus.textContent =
        (plan && plan.error) || 'Le Mans Ultimate not found on this PC.';
      lmuBindApply.disabled = true;
      lmuBindApply.hidden = true;
      lmuBindRestore.disabled = true;
      if (lmuBindToggle) lmuBindToggle.hidden = true;
      return;
    }
    for (const row of plan.rows) lmuBindList.appendChild(lmuBindRow(row));
    lmuRowCount = plan.rows.length;
    lmuApplyCollapse(plan.toBind === 0 && !(plan.unbindable > 0));
    // Nothing to bind, nothing to press: the status line says it's all done.
    lmuBindApply.hidden = !(plan.toBind > 0);

    // Running > nothing-to-do > ready, in that order: the reason it is disabled
    // matters more to the operator than the fact that it is.
    if (plan.lmuRunning) {
      lmuBindStatus.textContent = plan.toBind > 0
        ? 'Close Le Mans Ultimate to apply.'
        : 'Every control Apex uses already has a key.';
      lmuBindApply.disabled = true;
      lmuBindRestore.disabled = true;
    } else if (plan.toBind === 0) {
      lmuBindStatus.textContent = 'Every control Apex uses already has a key.';
      lmuBindApply.disabled = true;
      lmuBindRestore.disabled = false;
    } else {
      lmuBindStatus.textContent = `${plan.toBind} control${plan.toBind === 1 ? '' : 's'} to bind.`;
      lmuBindApply.disabled = false;
      lmuBindRestore.disabled = false;
    }
    if (plan.unbindable > 0) {
      lmuBindStatus.textContent += ` ${plan.unbindable} could not be covered — bind those in LMU by hand.`;
    }
  }

  if (lmuBindToggle) {
    lmuBindToggle.addEventListener('click', () => {
      lmuListExpanded = !lmuListExpanded;
      // Only reachable while everything is bound (the button hides otherwise),
      // so collapse state is the only thing that changes here.
      lmuApplyCollapse(true);
    });
  }

  if (lmuBindApply) {
    lmuBindApply.addEventListener('click', async () => {
      lmuBindApply.disabled = true;
      lmuBindStatus.textContent = 'Writing…';
      const res = await window.apex.lmuBindApply();
      if (!res || res.ok === false) {
        lmuBindStatus.textContent = (res && res.error) || 'Could not write LMU\'s controls file.';
      } else {
        lmuBindStatus.textContent = `Bound ${res.written.length}. Launch LMU to pick them up.`;
      }
      await renderLmuBindings();
    });
  }
  if (lmuBindRestore) {
    lmuBindRestore.addEventListener('click', async () => {
      lmuBindRestore.disabled = true;
      const res = await window.apex.lmuBindRestore();
      lmuBindStatus.textContent =
        res && res.ok ? `Restored from ${res.from}.` : (res && res.error) || 'Nothing to restore.';
      await renderLmuBindings();
    });
  }

  // Live status pushes from the main process.
  window.apex.onStatus((status) => renderStatus(status));
  // The Dash overlay's gate (admin or a registered hardware dash) settles after
  // sign-in, so its card can arrive late.
  window.apex.onOverlaysChanged?.(async () => {
    try {
      const state = await window.apex.getState();
      renderOverlays(state.overlays, state.combinedUrl);
    } catch { /* the next getState catches up */ }
  });

  // Settings pushes — e.g. the global hotkey flipped "Show in game" while the
  // panel was open. Keep the toggle and controls in sync without a reload.
  window.apex.onSettings((settings) => {
    if (settings) renderSettings(settings);
    // Two of the checklist's rows are read straight off settings (Show in game,
    // the saved in-game layout), and both can be changed from outside this
    // window — the global hotkey, or a drag in edit mode. It debounces.
    if (settings) window.APEX_ONBOARDING?.onSettings(settings);
  });

  // --- Suggestions (feedback) ----------------------------------------------
  /*
   * The Suggestions tab's form. Writes one row through submit_feedback with the
   * app version attached, so the admin inbox reads it in context. Signed-in only
   * (the RPC needs a session); a signed-out driver is told to sign in rather than
   * silently dropped.
   *
   * A bug report goes through feedback.report instead (THE-32): the same row,
   * plus a Linear issue with the stall/updater logs attached if "Attach my
   * logs" is left on. That switch only shows for bug reports.
   */
  const fbKind = $('#fb-kind');
  const fbMessage = $('#fb-message');
  const fbSubmit = $('#fb-submit');
  const fbLogsRow = $('#fb-logs-row');
  const fbLogs = $('#fb-logs');

  function setFbStatus(text, state) {
    const el = $('#fb-status');
    if (!el) return;
    el.textContent = text || '';
    el.setAttribute('data-state', state || 'idle');
  }

  function syncFbLogsRow() {
    if (fbLogsRow && fbKind) fbLogsRow.hidden = fbKind.value !== 'bug';
  }
  if (fbKind) fbKind.addEventListener('change', syncFbLogsRow);
  syncFbLogsRow();

  // The kind as three chips. The hidden select stays the value the send path
  // reads; a chip sets it and fires the same change the select would.
  const fbKindSeg = $('#fb-kind-seg');
  function paintFbKindSeg() {
    if (!fbKindSeg || !fbKind) return;
    for (const b of fbKindSeg.querySelectorAll('[data-fbkind]')) {
      const on = b.getAttribute('data-fbkind') === fbKind.value;
      b.setAttribute('data-active', String(on));
      b.setAttribute('aria-pressed', String(on));
    }
  }
  if (fbKindSeg && fbKind) {
    fbKindSeg.addEventListener('click', (e) => {
      const b = e.target.closest('[data-fbkind]');
      if (!b) return;
      fbKind.value = b.getAttribute('data-fbkind');
      fbKind.dispatchEvent(new Event('change'));
      paintFbKindSeg();
    });
    paintFbKindSeg();
  }

  /*
   * "Your messages": what this PC sent, and the league's replies once they
   * arrive. Local, because the server only answers "which replies have I not
   * read" (feedback_unread_replies). A reply is merged into the row it
   * answers by feedback id; one for a message sent elsewhere gets a row of
   * its own. Built with textContent: the reply is text an admin typed.
   */
  const FB_HISTORY_KEY = 'apex.feedback.sent';
  const FB_HISTORY_MAX = 20;
  const FB_KIND_LABEL = { idea: 'Idea', bug: 'Bug', other: 'Something else' };

  function readFbHistory() {
    try {
      const v = JSON.parse(localStorage.getItem(FB_HISTORY_KEY) || '[]');
      return Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : [];
    } catch {
      return [];
    }
  }
  function writeFbHistory(list) {
    try {
      localStorage.setItem(FB_HISTORY_KEY, JSON.stringify(list.slice(0, FB_HISTORY_MAX)));
    } catch {
      /* storage full or disabled: the list is a convenience */
    }
  }

  function rememberFbSent(entry) {
    const list = readFbHistory();
    list.unshift(entry);
    writeFbHistory(list);
    renderFbHistory();
  }

  function mergeFbReplies(rows) {
    if (!Array.isArray(rows) || !rows.length) return;
    const list = readFbHistory();
    for (const r of rows) {
      if (!r || r.reply == null) continue;
      const hit = list.find((x) => x.id != null && String(x.id) === String(r.id));
      const patch = { reply: String(r.reply), repliedAt: r.replied_at || null, status: r.status || null };
      if (hit) Object.assign(hit, patch);
      else {
        list.push({
          id: r.id,
          kind: r.kind || 'other',
          message: String(r.message || '').slice(0, 280),
          at: r.created_at || r.replied_at || null,
          ...patch,
        });
      }
    }
    list.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    writeFbHistory(list);
    renderFbHistory();
  }

  function renderFbHistory() {
    const ul = $('#fb-history');
    if (!ul) return;
    const list = readFbHistory();
    ul.textContent = '';
    for (const r of list) {
      const li = document.createElement('li');
      li.className = 'sg-msg';
      const top = document.createElement('div');
      top.className = 'sg-msg__t';
      const text = document.createElement('span');
      text.className = 'sg-msg__text';
      text.textContent = r.message || '';
      const pill = document.createElement('span');
      pill.className = 'sg-pill';
      pill.setAttribute('data-on', String(Boolean(r.reply)));
      pill.textContent = r.reply ? 'Replied' : 'Sent';
      top.append(text, pill);
      const meta = document.createElement('div');
      meta.className = 'sg-msg__m';
      const when = r.at ? new Date(r.at) : null;
      meta.textContent = [
        FB_KIND_LABEL[r.kind] || 'Message',
        r.logs ? 'logs attached' : '',
        when && !Number.isNaN(when.getTime()) ? when.toLocaleDateString() : '',
      ].filter(Boolean).join(' · ');
      li.append(top, meta);
      if (r.reply) {
        const reply = document.createElement('div');
        reply.className = 'sg-msg__r';
        reply.textContent = r.reply;
        li.append(reply);
      }
      ul.append(li);
    }
    const empty = $('#fb-history-empty');
    if (empty) empty.hidden = list.length > 0;
    const count = $('#fb-history-count');
    if (count) {
      const replies = list.filter((r) => r.reply).length;
      count.hidden = replies === 0;
      count.textContent = `${replies} repl${replies === 1 ? 'y' : 'ies'}`;
    }
  }
  renderFbHistory();

  if (fbSubmit) {
    fbSubmit.addEventListener('click', async () => {
      const message = (fbMessage.value || '').trim();
      if (!message) {
        setFbStatus('Type a message first.', 'error');
        fbMessage.focus();
        return;
      }
      fbSubmit.disabled = true;
      setFbStatus('Sending…', 'idle');
      try {
        const isBug = fbKind.value === 'bug';
        const res = isBug
          ? await window.apex.feedback.report({ message, attachLogs: !!(fbLogs && fbLogs.checked) })
          : await window.apex.feedback.submit({ kind: fbKind.value, message });
        if (res && res.ok) {
          fbMessage.value = '';
          CATALOG?.note('action:app.feedback');
          rememberFbSent({
            id: res.id ?? null,
            kind: fbKind.value,
            message: message.slice(0, 280),
            at: new Date().toISOString(),
            logs: isBug && res.logs > 0,
          });
          setFbStatus(
            isBug && res.logs > 0 ? 'Thanks — sent to the league with your logs.' : 'Thanks — sent to the league.',
            'ok',
          );
        } else {
          setFbStatus((res && res.error) || 'Could not send.', 'error');
        }
      } catch {
        setFbStatus('Could not send.', 'error');
      } finally {
        fbSubmit.disabled = false;
      }
    });
  }

  // --- Feedback replies (the league answered you) ---------------------------
  /*
   * The return leg of the Suggestions tab. If the league has answered anything
   * this driver sent and they have not acknowledged it, a sheet opens by itself
   * on panel start showing their original message and the reply.
   *
   * Replies are stepped through one at a time and acknowledged individually, on
   * "Got it" rather than on open — same reasoning as What's new: a force-quit
   * part-way through should leave the rest waiting, not swallow them. Closing
   * with Escape or the scrim acknowledges nothing at all, so the whole batch
   * comes back next launch.
   *
   * The reply is text an admin typed. Everything below builds it with
   * createElement + textContent for the same reason the release notes do.
   */
  const KIND_WORD = { idea: 'idea', bug: 'bug report', other: 'message' };

  const fbSheet = $('#fbreply');
  const fbSheetBody = $('#fbreply-body');
  const fbSheetSub = $('#fbreply-sub');
  const fbSheetCount = $('#fbreply-count');
  const fbSheetDone = $('#fbreply-done');

  /** The replies still to show this session; index 0 is the one on screen. */
  let fbReplyQueue = [];

  function renderFbReply(item) {
    if (!fbSheetBody) return;
    fbSheetBody.textContent = '';

    const yoursLabel = document.createElement('p');
    yoursLabel.className = 'fbreply__label';
    yoursLabel.textContent = `Your ${KIND_WORD[item.kind] || 'message'}`;
    const yours = document.createElement('p');
    yours.className = 'fbreply__quote';
    yours.textContent = item.message || '';

    const answerLabel = document.createElement('p');
    answerLabel.className = 'fbreply__label';
    answerLabel.textContent = 'The league replied';
    const answer = document.createElement('p');
    answer.className = 'fbreply__answer';
    answer.textContent = item.reply || '';

    fbSheetBody.append(yoursLabel, yours, answerLabel, answer);

    // The status is only worth showing when it says something a reply does not.
    if (item.status && item.status !== 'new' && STATUS_LABELS[item.status]) {
      const status = document.createElement('p');
      status.className = 'fbreply__meta';
      status.textContent = `Marked "${STATUS_LABELS[item.status]}".`;
      fbSheetBody.append(status);
    }

    if (fbSheetSub) {
      const when = item.replied_at ? new Date(item.replied_at) : null;
      fbSheetSub.textContent =
        when && !Number.isNaN(when.getTime()) ? formatAgo(when.getTime()) : '';
    }
    if (fbSheetCount) {
      fbSheetCount.textContent =
        fbReplyQueue.length > 1 ? `1 of ${fbReplyQueue.length}` : '';
    }
    if (fbSheetDone) {
      fbSheetDone.textContent = fbReplyQueue.length > 1 ? 'Got it — next' : 'Got it';
    }
    fbSheetBody.scrollTop = 0;
  }

  function showNextFbReply() {
    if (!fbSheet) return;
    if (!fbReplyQueue.length) {
      fbSheet.hidden = true;
      return;
    }
    renderFbReply(fbReplyQueue[0]);
    fbSheet.hidden = false;
    if (fbSheetDone) fbSheetDone.focus();
  }

  /**
   * Acknowledge the one on screen and move on.
   *
   * The row is dropped from the queue whether or not the call succeeded: a
   * failed acknowledgement means the server still has it unread, so it comes
   * back next launch, which is the right outcome. Blocking the sheet on a
   * network error would trap the driver behind an alert they cannot dismiss.
   */
  async function ackFbReply() {
    const item = fbReplyQueue.shift();
    if (item) {
      try {
        await window.apex.feedback.markReplySeen({ id: item.id });
      } catch {
        /* still unread server-side — it will be offered again */
      }
    }
    showNextFbReply();
  }

  if (fbSheetDone) fbSheetDone.addEventListener('click', ackFbReply);
  for (const sel of ['#fbreply-close', '#fbreply-scrim']) {
    const el = $(sel);
    // Dismissing without "Got it" acknowledges nothing: the batch returns.
    if (el) el.addEventListener('click', () => { if (fbSheet) fbSheet.hidden = true; });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fbSheet && !fbSheet.hidden) fbSheet.hidden = true;
  });

  /**
   * Ask for unread replies and open the sheet if there are any.
   *
   * Called at start and again after a sign-in, because at boot there is very
   * often no session yet. Signed out comes back as an empty list, so nothing
   * here has to special-case it. Never opens over another sheet — What's new
   * after an update gets the screen first, and this waits for the next launch.
   */
  async function checkFeedbackReplies() {
    if (!fbSheet || !fbSheet.hidden) return;
    // Both sheets want the screen at boot. Wait for the release-notes decision
    // rather than racing it, then stand down if they took it.
    try {
      await whatsnewDecided;
    } catch {
      /* the changelog block swallows its own errors; this is belt and braces */
    }
    if (sheet && !sheet.hidden) return;
    try {
      const res = await window.apex.feedback.unreadReplies();
      const rows = res && res.ok && Array.isArray(res.rows) ? res.rows : [];
      mergeFbReplies(rows); // "Your messages" keeps the reply once read
      if (!rows.length) return;
      fbReplyQueue = rows;
      showNextFbReply();
    } catch {
      /* the Suggestions tab still works; nothing to say about a failed poll */
    }
  }

  // --- Admin panel ---------------------------------------------------------
  /*
   * League-staff view. The tab is revealed only when admin:whoami confirms this
   * account is an admin; every read is authorised again server-side, so the
   * hidden attribute is convenience, not the boundary. All numbers are
   * aggregates — the panel never sees another driver's raw rows.
   */
  const STATUS_LABELS = {
    new: 'New',
    planned: 'Planned',
    in_progress: 'In progress',
    done: 'Done',
    declined: 'Declined',
  };

  function setAdminMsg(text) {
    const el = $('#admin-msg');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = !text;
  }

  /*
   * Failed loads must not look like real zeros. Every admin call answers
   * `{ ok:false, error }` when it fails, and the renderers used to be handed
   * an empty list for it — so a timed-out roster read "No accounts yet." and a
   * failed billing call "Nobody has subscribed yet.". These say what actually
   * happened, in the card (or pane) it happened to, and put the normal empty
   * text back on the next good load.
   */

  /** Why one admin call failed, or null if it worked (or was never made). */
  function adminFailure(res) {
    if (!res || res.ok) return null;
    if (res.signedOut) return 'you are signed out';
    const why = String(res.error || 'the server did not answer').trim().replace(/[.\s]+$/, '');
    return why.charAt(0).toLowerCase() + why.slice(1);
  }

  function adminFailedText(reason) {
    return `Couldn't load — ${reason}. Press Refresh.`;
  }

  /**
   * Show (reason) or clear (null) a failed load in a card's empty-state line.
   * `listSel` is emptied on failure so stale rows from an earlier load are not
   * read as current.
   */
  function markAdminCard(emptySel, reason, listSel) {
    const el = $(emptySel);
    if (!el) return;
    if (el.dataset.idleText === undefined) el.dataset.idleText = el.textContent;
    if (reason) {
      const list = listSel ? $(listSel) : null;
      if (list) list.textContent = '';
      el.textContent = adminFailedText(reason);
      el.dataset.failed = 'true';
      el.hidden = false;
    } else if (el.dataset.failed) {
      el.textContent = el.dataset.idleText;
      delete el.dataset.failed;
    }
  }

  /**
   * A failure banner scoped to one Admin pane (created on first use, at the top
   * of that pane), for panes whose numbers are tiles rather than a list with an
   * empty line. Unlike #admin-msg it never sits over a pane that loaded.
   */
  function setAdminPaneMsg(pane, text) {
    const host = document.querySelector(`.admin-pane[data-adminpane="${pane}"]`);
    if (!host) return;
    let el = host.querySelector(':scope > .admin-msg[data-pane-msg]');
    if (!el) {
      if (!text) return;
      el = document.createElement('p');
      el.className = 'admin-msg';
      el.setAttribute('data-pane-msg', pane);
      host.prepend(el);
    }
    el.textContent = text || '';
    el.hidden = !text;
  }

  function numberOr(n) {
    return Number.isFinite(Number(n)) ? String(Number(n)) : '—';
  }

  /**
   * Show or hide the staff-only surfaces: the Admin tab, and the Updates card
   * that can put this install on the beta feed. Both are gated on the same
   * answer because they are the same trust boundary — a driver testing the
   * league's overlay should never be one dropdown away from a build we are
   * still breaking. Neither is a security control: the beta releases are public
   * on GitHub, and every admin READ is authorised again server-side.
   */
  async function revealAdminTab() {
    const tab = $('#admin-tab');
    let isAdmin = false;
    try {
      const res = await window.apex.admin.whoami();
      isAdmin = !!(res && res.ok && res.isAdmin);
    } catch {
      isAdmin = false; // not admin, or offline — the staff surfaces stay away
    }
    if (tab) tab.hidden = !isAdmin;
    // Someone already following beta keeps the card whatever whoami says, so a
    // dropped session can never hide the only control that gets them back onto
    // stable.
    isStaffAccount = isAdmin;
    applyUpdatesCardVisibility();
  }

  /**
   * Which of the four Admin sections is showing. Remembered like the main tab
   * is, and for the same reason: the section someone lives in says what they
   * open the tab FOR, and being dropped back on Overview every launch is a
   * small daily annoyance.
   */
  const ADMIN_PANE_KEY = 'apex.panel.adminPane';

  function showAdminPane(name) {
    const panes = Array.from(document.querySelectorAll('.admin-pane[data-adminpane]'));
    const known = panes.some((p) => p.dataset.adminpane === name);
    const target = known ? name : 'overview';
    for (const pane of panes) {
      pane.setAttribute('data-active', String(pane.dataset.adminpane === target));
    }
    for (const btn of document.querySelectorAll('#admin-seg button[data-adminpane]')) {
      btn.setAttribute('data-active', String(btn.dataset.adminpane === target));
    }
    // Each section starts from its own top, same rule the main router follows.
    const content = $('#content');
    if (content) content.scrollTop = 0;
    try {
      localStorage.setItem(ADMIN_PANE_KEY, target);
    } catch {
      /* storage disabled — the section just won't persist */
    }
  }

  /** The unread count, on the Feedback button. Hidden entirely at zero. */
  function setFeedbackBadge(n) {
    const btn = document.querySelector('#admin-seg button[data-adminpane="feedback"]');
    if (!btn) return;
    let badge = btn.querySelector('.admin-seg__badge');
    const count = Number(n) || 0;
    if (!count) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'admin-seg__badge';
      btn.append(badge);
    }
    badge.textContent = String(count);
  }

  function renderAdminOverview(data) {
    const d = data || {};
    setText('#adm-active-today', numberOr(d.activeToday));
    setText('#adm-active-week', d.activeWeek != null ? `${d.activeWeek} this week` : '');
    setText('#adm-active-month', numberOr(d.activeMonth));
    setText('#adm-sessions-week', d.sessionsWeek != null ? `${d.sessionsWeek} sessions · 7d` : '');
    setText('#adm-total-users', numberOr(d.totalUsers));
    // Setup-sharing health (migration 0010). Absent on an older backend, in
    // which case the tiles simply read "—".
    setText('#adm-setup-creators', numberOr(d.setupCreators));
    setText(
      '#adm-setup-creators-sub',
      d.publicSetups != null ? `${d.publicSetups} setup${d.publicSetups === 1 ? '' : 's'} shared` : '',
    );
    setText('#adm-setup-improved', numberOr(d.driversImprovedWithSetups));
    setText('#adm-setup-improved-sub', 'verified pace on a shared setup');
    setText('#adm-setup-downloads', numberOr(d.setupDownloads));
    setText(
      '#adm-setup-downloads-sub',
      d.setupDownloads != null
        ? `${numberOr(d.setupDownloads30d)} in 30d · ${numberOr(d.setupDownloaders)} driver${
            d.setupDownloaders === 1 ? '' : 's'
          }`
        : '',
    );
    setFeedbackBadge(d.newFeedback);
    renderAdminDaily(Array.isArray(d.daily) ? d.daily : []);
    renderAdminVersions(Array.isArray(d.versions) ? d.versions : []);
  }

  /**
   * The strategy corpus card (migration 0015). `data` is null when the backend
   * predates it or the call failed, in which case every tile reads "—" and the
   * table stays empty — the same quiet degradation as the setup tiles.
   */
  function renderAdminCorpus(data) {
    const d = data || {};
    const plural = (n, word) => `${numberOr(n)} ${word}${Number(n) === 1 ? '' : 's'}`;

    setText('#adm-corpus-stops', numberOr(d.stops));
    setText(
      '#adm-corpus-stops-sub',
      d.stops != null
        ? `${numberOr(d.raceStops)} real race stops · ${numberOr(d.fuelStops)} fuel-only · ${numberOr(d.stops7d)} in 7d`
        : '',
    );
    setText('#adm-corpus-laps', numberOr(d.burnLaps));
    setText(
      '#adm-corpus-laps-sub',
      d.laps != null
        ? `of ${plural(d.laps, 'lap')} uploaded · ${numberOr(d.wearLaps)} with tyre wear · ${numberOr(d.laps7d)} in 7d`
        : '',
    );
    setText('#adm-corpus-drivers', numberOr(d.drivers));
    setText('#adm-corpus-drivers-sub', d.drivers != null ? 'with at least one stop or lap up' : '');

    const list = $('#adm-corpus-list');
    const empty = $('#adm-corpus-empty');
    const foot = $('#adm-corpus-foot');
    if (!list) return;
    list.textContent = '';
    const rows = Array.isArray(d.rows) ? d.rows : [];
    if (!rows.length) {
      if (empty) empty.hidden = false;
      if (foot) foot.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    for (const row of rows) list.append(buildCorpusRow(row));
    if (foot) {
      // "Ready" means all four coefficients, not the two this card used to
      // score. A pair that can fit a burn and nothing else is not ready to
      // produce a coefficient row, and saying so was the old foot's mistake.
      //
      // The per-coefficient tallies matter more than the total: they say which
      // ONE thing is holding the corpus back, which is the only actionable
      // number here. Older databases (pre-0019) send no fit* flags at all, so
      // fall back to the two bars this card has always been able to compute.
      const has = rows.some((r) => r.fitBurn !== undefined);
      const score = (r) =>
        has
          ? { b: !!r.fitBurn, k: !!r.fitKFuel, t: !!r.fitTyre, r: !!r.fitRefuel }
          : { b: Number(r.burnLaps) >= 30, k: false, t: false, r: Number(r.fuelStops) >= 5 };
      const tally = { b: 0, k: 0, t: 0, r: 0, all: 0 };
      for (const row of rows) {
        const s = score(row);
        if (s.b) tally.b++;
        if (s.k) tally.k++;
        if (s.t) tally.t++;
        if (s.r) tally.r++;
        if (s.b && s.k && s.t && s.r) tally.all++;
      }
      foot.textContent = has
        ? `${plural(rows.length, 'class/track pair')} · ${tally.all} ready to fit all four`
          + ` — burn ${tally.b}, fuel load ${tally.k}, tyre ${tally.t}, refuel ${tally.r}`
        : `${plural(rows.length, 'class/track pair')} · ${tally.b} with a fittable burn,`
          + ` ${tally.r} with a fittable refuel rate (this database predates the full score)`;
      foot.hidden = false;
    }
  }

  function buildCorpusRow(row) {
    const li = document.createElement('li');
    li.className = 'admin-row';
    const fixed = (v, digits) => (Number.isFinite(Number(v)) && v !== null ? Number(v).toFixed(digits) : '—');

    const who = document.createElement('div');
    who.className = 'admin-row__who';
    const cls = document.createElement('span');
    cls.className = 'admin-row__name';
    cls.textContent = row.carClass || '?';
    const track = document.createElement('span');
    track.className = 'admin-row__email';
    track.textContent = row.track || '?';
    who.append(cls, track);

    const cell = (text, dim) => {
      const s = document.createElement('span');
      s.className = 'admin-row__num';
      s.textContent = text;
      if (dim) s.setAttribute('data-dim', 'true');
      return s;
    };
    const fuelStops = Number(row.fuelStops) || 0;
    const burnLaps = Number(row.burnLaps) || 0;

    // The refuel rate a fit would actually take here. When this pair has fewer
    // than five stops of its own the class median stands in — litres per second
    // is the car's fuel rig and LMU does not vary it by circuit — and the cell
    // is marked so the borrowed number is never mistaken for a measured one.
    const pooled = row.refuelSource === 'class';
    const shownRate = row.refuelUsedLPerSec != null ? row.refuelUsedLPerSec : row.refuelLPerSec;
    const rate = cell(fixed(shownRate, 2), shownRate == null);
    if (pooled) {
      rate.setAttribute('data-pooled', 'true');
      rate.title =
        `Class median for ${row.carClass || 'this class'} — ${numberOr(row.refuelClassStops)} stops`
        + ` across ${numberOr(row.refuelClassTracks)} circuits`
        + (row.refuelClassP25 != null && row.refuelClassP75 != null
            ? ` (p25 ${fixed(row.refuelClassP25, 2)} – p75 ${fixed(row.refuelClassP75, 2)})`
            : '')
        + `. This pair has ${fuelStops} of its own.`;
    }

    li.append(
      who,
      cell(`${fuelStops} / ${numberOr(row.raceStops)}`, fuelStops === 0),
      rate,
      cell(String(burnLaps), burnLaps === 0),
      cell(fixed(row.burnLPerLap, 2), row.burnLPerLap == null),
      cell(numberOr(row.drivers)),
      buildCorpusFits(row),
    );
    li.title = `${numberOr(row.stops)} stops and ${numberOr(row.laps)} laps uploaded in total for this pair`;
    return li;
  }

  /*
   * The four readiness chips, in a fixed order so a column can be read down.
   *
   * Each chip carries the bar it is judged against AND the pair's current
   * figures, because "why is K grey when there are 200 laps here?" is the
   * question this card exists to answer — and the answer is usually the second
   * half of the bar, not the first. kFuel needs the fuel load to have MOVED
   * across the stint (a regression with a flat x-axis fits nothing), tyre deg
   * needs a stint that ran past the cliff. Counts alone never showed either.
   *
   * A database older than 0019 sends no fit* flags; the chips then read from
   * the two bars this card has always been able to compute and the other two
   * stay grey rather than claiming a verdict nobody measured.
   */
  function buildCorpusFits(row) {
    const wrap = document.createElement('span');
    wrap.className = 'corpus-fits';
    const known = row.fitBurn !== undefined;

    const spread = Number(row.loadSpreadL);
    const capacity = Number(row.capacityL);
    const needSpread = Number.isFinite(capacity) && capacity > 0 ? Math.round(0.4 * capacity) : null;

    const chips = [
      {
        letter: 'B',
        ready: known ? !!row.fitBurn : Number(row.burnLaps) >= 30,
        what: 'Burn — litres per lap',
        why: `${numberOr(row.burnLaps)} clean laps with a measured burn, needs 30`,
      },
      {
        letter: 'K',
        ready: known ? !!row.fitKFuel : false,
        what: 'Fuel load — seconds per litre carried',
        why: known
          ? `${numberOr(row.kFuelLaps)} timed clean laps (needs 30) across a ${
              Number.isFinite(spread) ? spread : '—'
            } L load spread (needs ${needSpread != null ? needSpread : '—'} L, 40% of the tank)`
          : 'not scored by this database',
      },
      {
        letter: 'T',
        ready: known ? !!row.fitTyre : false,
        what: 'Tyre degradation — linear term and cliff',
        why: known
          ? `${numberOr(row.wearLaps)} laps with wear and a stint position (needs 30), longest stint ${
              numberOr(row.stintMax)
            } laps (needs 15 to see a cliff)`
          : 'not scored by this database',
      },
      {
        letter: 'R',
        ready: known ? !!row.fitRefuel : Number(row.fuelStops) >= 5,
        what: 'Refuel rate — litres per second',
        why: known && row.refuelSource === 'class'
          ? `from the ${row.carClass || 'class'} pool: ${numberOr(row.refuelClassStops)} stops across ${
              numberOr(row.refuelClassTracks)
            } circuits (needs 5)`
          : `${numberOr(row.fuelStops)} fuel-only race stops here, needs 5`,
      },
    ];

    for (const c of chips) {
      const el = document.createElement('span');
      el.className = 'corpus-fit';
      el.textContent = c.letter;
      el.setAttribute('data-ready', c.ready ? 'true' : 'false');
      el.title = `${c.what} — ${c.ready ? 'ready' : 'not yet'}\n${c.why}`;
      wrap.append(el);
    }
    return wrap;
  }

  /** The 14-day active-users chart — the week card's bars, keyed on users. */
  function renderAdminDaily(days) {
    const chart = $('#adm-daily-chart');
    const empty = $('#adm-daily-empty');
    if (!chart) return;
    chart.textContent = '';
    if (!days.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    const peak = days.reduce((m, d) => Math.max(m, d.users || 0), 0);
    for (const entry of days) {
      const users = entry.users || 0;
      const isPeak = peak > 0 && users === peak;
      const col = document.createElement('div');
      col.className = 'weekbar';
      col.setAttribute('data-peak', String(isPeak));
      col.title = `${entry.day} — ${users} user${users === 1 ? '' : 's'}, ${entry.sessions || 0} session${
        entry.sessions === 1 ? '' : 's'
      }`;
      const track = document.createElement('div');
      track.className = 'weekbar__track';
      const fill = document.createElement('div');
      fill.className = 'weekbar__fill';
      fill.style.height = peak > 0 ? `${Math.max(4, (users / peak) * 100)}%` : '4%';
      if (isPeak) {
        const cap = document.createElement('span');
        cap.className = 'weekbar__count';
        cap.textContent = String(users);
        fill.append(cap);
      }
      track.append(fill);
      const label = document.createElement('span');
      label.className = 'weekbar__day';
      label.textContent = weekdayOf(entry.day);
      col.append(track, label);
      chart.append(col);
    }
  }

  /*
   * Version adoption as proportional bars, widest = most users.
   *
   * Sixty-odd builds have shipped, and every beta among them earns its own row,
   * so the honest full list is several screens of one-user tails that bury the
   * only thing anyone reads this card for: are people on the current build? So
   * it shows the top few and folds the rest away — with a foot note that says
   * how many are folded and how many drivers are in them, because a chart that
   * quietly drops most of its data is worse than a long one.
   */
  const VERSION_ROWS = 6;
  let versionsExpanded = false;
  let versionsCache = [];

  function renderAdminVersions(versions) {
    versionsCache = Array.isArray(versions) ? versions : [];
    paintVersions();
  }

  function paintVersions() {
    const list = $('#adm-versions');
    const empty = $('#adm-versions-empty');
    const more = $('#adm-versions-more');
    const foot = $('#adm-versions-foot');
    if (!list) return;
    list.textContent = '';
    const all = versionsCache;
    if (!all.length) {
      if (empty) empty.hidden = false;
      if (more) more.hidden = true;
      if (foot) foot.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;

    const shown = versionsExpanded ? all : all.slice(0, VERSION_ROWS);
    const hidden = all.length - shown.length;
    // Scale against the widest bar ON SCREEN, not the widest overall, so the
    // collapsed view still uses its full width instead of squashing everything
    // against a leader that has been folded away.
    const peak = shown.reduce((m, v) => Math.max(m, v.users || 0), 0) || 1;
    for (const v of shown) {
      const li = document.createElement('li');
      li.className = 'admin-bars__row';
      const label = document.createElement('span');
      label.className = 'admin-bars__label';
      label.textContent = v.app_version || '—';
      const track = document.createElement('span');
      track.className = 'admin-bars__track';
      const fill = document.createElement('span');
      fill.className = 'admin-bars__fill';
      fill.style.width = `${Math.max(3, ((v.users || 0) / peak) * 100)}%`;
      track.append(fill);
      const count = document.createElement('span');
      count.className = 'admin-bars__count';
      count.textContent = String(v.users || 0);
      li.append(label, track, count);
      list.append(li);
    }

    if (more) {
      more.hidden = all.length <= VERSION_ROWS;
      more.textContent = versionsExpanded ? 'Show fewer' : `Show all ${all.length}`;
    }
    if (foot) {
      if (hidden > 0) {
        const tail = all.slice(shown.length).reduce((n, v) => n + (v.users || 0), 0);
        foot.textContent = `${hidden} older build${hidden === 1 ? '' : 's'} hidden · ${tail} driver${
          tail === 1 ? '' : 's'
        }`;
        foot.hidden = false;
      } else {
        foot.hidden = true;
      }
    }
  }

  /*
   * The driver roster. Unlike everything above it this is per-person — name,
   * email, app opens, last active — which is the point: "how many" was already
   * answered by the tiles, and "who" was not. Nothing about how anyone drives
   * appears here, and the server checks is_admin on every call regardless of
   * which tab the panel happens to be showing.
   */
  function renderAdminUsers(rows) {
    const list = $('#adm-users-list');
    const empty = $('#adm-users-empty');
    const note = $('#adm-users-note');
    if (!list) return;
    list.textContent = '';
    if (!rows.length) {
      if (empty) empty.hidden = false;
      if (note) note.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    for (const row of rows) list.append(buildUserRow(row));
    if (note) {
      // The caveat matters: a 0 here means "no launch recorded since sessions
      // started being kept", not "has never used the app". Saying so in the UI
      // is cheaper than answering it every time someone reads the column.
      const never = rows.filter((r) => !r.last_seen_at).length;
      note.textContent =
        `${rows.length} account${rows.length === 1 ? '' : 's'} · logins count app opens recorded since v0.49.0` +
        (never ? ` · ${never} with none yet` : '');
      note.hidden = false;
    }
  }

  function buildUserRow(row) {
    const li = document.createElement('li');
    li.className = 'admin-row';

    const who = document.createElement('div');
    who.className = 'admin-row__who';
    const name = document.createElement('span');
    name.className = 'admin-row__name';
    name.textContent = row.name || 'Driver';
    who.append(name);
    if (row.is_admin) {
      const tag = document.createElement('span');
      tag.className = 'admin-row__tag';
      tag.textContent = 'admin';
      who.append(tag);
    }
    const email = document.createElement('span');
    email.className = 'admin-row__email';
    email.textContent = row.email || '—';
    who.append(email);

    const logins = document.createElement('span');
    logins.className = 'admin-row__logins';
    logins.textContent = numberOr(row.logins);

    const last = document.createElement('span');
    last.className = 'admin-row__last';
    const seen = row.last_seen_at ? new Date(row.last_seen_at) : null;
    if (seen && !Number.isNaN(seen.getTime())) {
      last.textContent = formatAgo(seen.getTime());
    } else {
      last.textContent = 'Never';
      last.setAttribute('data-never', 'true');
    }

    // The rest — version and join date — is hover detail rather than another
    // two columns: useful when chasing one driver, noise on every row.
    const joined = row.joined_at ? new Date(row.joined_at) : null;
    li.title = [
      row.email || '',
      row.app_version ? `last on v${row.app_version}` : 'no version recorded',
      joined && !Number.isNaN(joined.getTime()) ? `joined ${joined.toLocaleDateString()}` : '',
    ]
      .filter(Boolean)
      .join(' · ');

    li.append(who, logins, last, buildAccessControl(row));
    return li;
  }

  /**
   * How free access reads in the roster, and what each grant is FOR. Kept to
   * two short words because these are <option> labels in a narrow column, and a
   * browser select truncates rather than wraps — "Free · beta test" helps
   * nobody.
   */
  const FREE_REASONS = {
    league: 'Free · league',
    beta: 'Free · beta',
    friend: 'Free · guest',
    staff: 'Free · team',
  };

  /** Live Stripe states, which the panel reports but must not try to change. */
  const PAID_STATES = {
    trialing: 'On trial',
    active: 'Paying',
    past_due: 'Payment failed',
  };

  /**
   * The access cell. Two shapes, deliberately:
   *
   *   - No live subscription → a <select> that grants or revokes free access.
   *     This is the control the league actually needs: someone joins, they ride
   *     free; someone leaves, you set them to Paying and the next launch asks
   *     them for £4.99.
   *   - A live Stripe subscription → static text. Comping a paying customer
   *     would leave them being charged AND free, and cancelling their card is
   *     Stripe's job; neither belongs behind a dropdown in a roster.
   */
  function buildAccessControl(row) {
    const reason = row.free_access_reason || null;
    const paid = PAID_STATES[row.billing_status];

    if (!reason && paid) {
      const span = document.createElement('span');
      span.className = 'admin-row__paid';
      span.setAttribute('data-state', row.billing_status);
      span.textContent = paid;
      span.title = 'Managed by Stripe — cancel or refund from the Stripe dashboard.';
      return span;
    }

    const select = document.createElement('select');
    select.className = 'field__input admin-row__access';
    select.setAttribute('data-free', String(!!reason));
    select.title = reason
      ? row.free_access_note || 'On free access'
      : 'Not on free access — this account pays like anyone else.';

    const none = document.createElement('option');
    none.value = '';
    none.textContent = paid ? `Paying (${paid.toLowerCase()})` : 'Paying';
    select.append(none);
    for (const [value, label] of Object.entries(FREE_REASONS)) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.append(opt);
    }
    select.value = reason && FREE_REASONS[reason] ? reason : '';

    select.addEventListener('change', async () => {
      const next = select.value;
      const previous = reason || '';
      // Ask before anything that changes whether they PAY — one stray scroll
      // over this select used to move a driver on or off the paywall with no
      // question. Swapping one free reason for another is bookkeeping, and
      // goes straight through.
      if (!next !== !previous) {
        const who = row.name || 'this driver';
        const ok = await window.apexConfirm(
          next
            ? {
                title: 'Grant free access',
                message: `Give ${who} free access (${FREE_REASONS[next] || next})? The app stops asking them to pay until you move them back to paying.`,
                okLabel: 'Grant free access',
              }
            : {
                title: 'Move to paying',
                message: `Move ${who} to paying? Their free access ends and the app will ask them for £4.99 at next launch.`,
                okLabel: 'Move to paying',
              },
        );
        if (!ok) {
          select.value = previous; // nothing happened; the control says so
          return;
        }
      }
      select.disabled = true;
      try {
        const res = next
          ? await window.apex.admin.grantFree({
              userId: row.user_id,
              reason: next,
              // Who did this and when, so a year from now the Free access list
              // is not a set of names with no explanation attached.
              note: `set from the admin roster ${new Date().toLocaleDateString()}`,
            })
          : await window.apex.admin.revokeFree({ userId: row.user_id });
        if (!res || !res.ok) {
          showToast((res && res.error) || 'Could not change access.');
          select.value = previous; // put the control back where the server is
          return;
        }
        showToast(
          next
            ? `${row.name || 'Driver'} is on free access.`
            : `${row.name || 'Driver'} now pays like anyone else.`,
        );
        // Both lists move: the roster row and the codes card (revoking burns
        // any code that account redeemed).
        await Promise.all([refreshAdminUsers(), refreshFreeAccess(), refreshAdminBilling()]);
      } finally {
        select.disabled = false;
      }
    });
    return select;
  }

  function renderAdminFeedback(rows) {
    const list = $('#adm-feedback-list');
    const empty = $('#adm-feedback-empty');
    if (!list) return;
    list.textContent = '';
    if (!rows.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    for (const row of rows) list.append(buildFeedbackItem(row));
  }

  function buildFeedbackItem(row) {
    const li = document.createElement('li');
    li.className = 'admin-item';

    const badge = document.createElement('span');
    badge.className = 'admin-item__badge';
    badge.setAttribute('data-kind', row.kind || 'other');
    badge.textContent = row.kind || 'other';

    const mid = document.createElement('div');
    mid.className = 'admin-item__msg';
    const text = document.createElement('p');
    text.className = 'admin-item__text';
    text.textContent = row.message || '';
    const meta = document.createElement('p');
    meta.className = 'admin-item__meta';
    const when = row.created_at ? new Date(row.created_at) : null;
    const whenTxt = when && !Number.isNaN(when.getTime()) ? formatAgo(when.getTime()) : '';
    meta.textContent = [row.driver || 'Driver', row.app_version ? `v${row.app_version}` : '', whenTxt]
      .filter(Boolean)
      .join(' · ');
    mid.append(text, meta);

    const select = document.createElement('select');
    select.className = 'field__input admin-item__status';
    for (const [value, label] of Object.entries(STATUS_LABELS)) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      if (value === row.status) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', async () => {
      select.disabled = true;
      try {
        const res = await window.apex.admin.setFeedbackStatus({ id: row.id, status: select.value });
        if (!res || !res.ok) showToast((res && res.error) || 'Could not update.');
        else row.status = select.value;
      } finally {
        select.disabled = false;
      }
    });

    li.append(badge, mid, select, buildFeedbackReply(row, select));
    return li;
  }

  /**
   * The reply row under one inbox item: what was already said, and the box to
   * say it.
   *
   * Sending a reply also carries whatever the status dropdown is currently
   * showing, so answering "yes, this is planned" is one action instead of two.
   * It re-renders in place rather than reloading the whole tab: a reload would
   * throw away every other half-typed reply on screen.
   */
  function buildFeedbackReply(row, statusSelect) {
    const wrap = document.createElement('div');
    wrap.className = 'admin-item__reply';

    const existing = document.createElement('p');
    existing.className = 'admin-item__replied';
    const meta = document.createElement('p');
    meta.className = 'admin-item__replymeta';

    const box = document.createElement('textarea');
    box.className = 'field__input admin-item__replybox';
    box.rows = 2;

    const send = document.createElement('button');
    send.className = 'btn btn--accent';
    send.type = 'button';

    const remove = document.createElement('button');
    remove.className = 'btn btn--ghost';
    remove.type = 'button';
    remove.textContent = 'Remove reply';

    const row2 = document.createElement('div');
    row2.className = 'admin-item__replyrow';
    row2.append(send, remove);

    /** Paint everything that depends on whether a reply exists yet. */
    function paint() {
      const has = !!row.reply;
      existing.hidden = !has;
      meta.hidden = !has;
      remove.hidden = !has;
      existing.textContent = row.reply || '';
      box.placeholder = has ? 'Edit the reply…' : 'Reply to this driver…';
      // Editing starts from what was sent, not from an empty box — retyping a
      // reply to fix one word is how replies lose their other sentences.
      if (has && !box.value) box.value = row.reply;
      send.textContent = has ? 'Update reply' : 'Send reply';
      if (has) {
        const when = row.replied_at ? new Date(row.replied_at) : null;
        const whenTxt = when && !Number.isNaN(when.getTime()) ? formatAgo(when.getTime()) : '';
        const seen = !!row.reply_seen_at;
        meta.setAttribute('data-seen', seen ? 'yes' : 'no');
        meta.textContent = [
          row.replied_by ? `Replied by ${row.replied_by}` : 'Replied',
          whenTxt,
          seen ? 'read by the driver' : 'not read yet',
        ]
          .filter(Boolean)
          .join(' · ');
      }
    }
    paint();

    send.addEventListener('click', async () => {
      const text = box.value.trim();
      if (!text) {
        showToast('Write a reply first.');
        box.focus();
        return;
      }
      send.disabled = true;
      remove.disabled = true;
      try {
        const res = await window.apex.admin.replyFeedback({
          id: row.id,
          reply: text,
          status: statusSelect ? statusSelect.value : undefined,
        });
        if (!res || !res.ok) {
          showToast((res && res.error) || 'Could not send the reply.');
          return;
        }
        // Mirror what the server just did, so the item reads correctly without
        // a refetch. `replied_by` is left alone: the list join fills it in on
        // the next load, and guessing the admin's own display name here is how
        // the panel starts disagreeing with the database.
        row.reply = text;
        row.replied_at = new Date().toISOString();
        row.reply_seen_at = null;
        if (statusSelect) row.status = statusSelect.value;
        box.value = '';
        paint();
        showToast('Reply sent — the driver sees it next time they open the app.');
      } finally {
        send.disabled = false;
        remove.disabled = false;
      }
    });

    remove.addEventListener('click', async () => {
      const ok = await window.apexConfirm({
        title: 'Remove reply',
        message: `Remove your reply to ${row.driver || 'this driver'}? They will no longer see it in the app.`,
        okLabel: 'Remove reply',
      });
      if (!ok) return;
      send.disabled = true;
      remove.disabled = true;
      try {
        const res = await window.apex.admin.clearFeedbackReply({ id: row.id });
        if (!res || !res.ok) {
          showToast((res && res.error) || 'Could not remove the reply.');
          return;
        }
        row.reply = null;
        row.replied_at = null;
        row.replied_by = null;
        row.reply_seen_at = null;
        box.value = '';
        paint();
        showToast('Reply removed.');
      } finally {
        send.disabled = false;
        remove.disabled = false;
      }
    });

    wrap.append(existing, meta, box, row2);
    return wrap;
  }

  /**
   * Accounts whose card has failed, soonest deadline first.
   *
   * A to-do list rather than a statistic, so the card hides itself entirely
   * when it is empty instead of sitting there saying zero. `days_left` and
   * `lockout_at` both come from the server — the same expression that decides
   * entitlement — so this list cannot drift from who is actually locked out.
   */
  function renderAdminPastDue(rows) {
    const card = $('#adm-pastdue-card');
    const list = $('#adm-pastdue-list');
    const count = $('#adm-pastdue-count');
    const foot = $('#adm-pastdue-foot');
    if (!card || !list) return;

    card.hidden = !rows.length;
    list.textContent = '';
    if (!rows.length) return;

    const lost = rows.filter((r) => r.locked_out).length;
    if (count) {
      count.textContent = lost
        ? `${rows.length} overdue · ${lost} locked out`
        : `${rows.length} overdue`;
    }

    let owed = 0;
    for (const row of rows) {
      if (typeof row.amount_due_pence === 'number') owed += row.amount_due_pence;
      list.append(buildPastDueItem(row));
    }
    if (foot) {
      foot.textContent = owed
        ? `${money(owed)} outstanding. We don't chase automatically — the app locks access by itself when the grace period ends.`
        : 'The app locks these accounts out on its own once the window closes.';
    }
  }

  function buildPastDueItem(row) {
    const li = document.createElement('li');
    li.className = 'pastdue-item';

    const left = document.createElement('div');
    const who = document.createElement('p');
    who.className = 'pastdue-item__who';
    const amount = money(row.amount_due_pence);
    who.textContent = amount ? `${row.driver || 'Driver'} — ${amount}` : row.driver || 'Driver';

    const meta = document.createElement('p');
    meta.className = 'pastdue-item__meta';
    const since = row.past_due_since ? new Date(row.past_due_since) : null;
    const sinceTxt = since && !Number.isNaN(since.getTime()) ? formatAgo(since.getTime()) : '';
    meta.textContent = [
      sinceTxt ? `Failed ${sinceTxt}` : '',
      row.lockout_at ? `access ${row.locked_out ? 'ended' : 'ends'} ${longDate(row.lockout_at)}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    left.append(who, meta);

    const days = document.createElement('span');
    days.className = 'pastdue-item__left';
    const d = typeof row.days_left === 'number' ? row.days_left : null;
    if (row.locked_out) {
      days.setAttribute('data-state', 'gone');
      days.textContent = 'LOCKED OUT';
    } else if (d === null) {
      days.setAttribute('data-state', 'soon');
      days.textContent = '—';
    } else {
      days.setAttribute('data-state', d <= 2 ? 'urgent' : d <= 7 ? 'soon' : 'ok');
      days.textContent = d <= 1 ? '1 day left' : `${d} days left`;
    }

    li.append(left, days);
    return li;
  }

  /**
   * Cancelled trials and subscriptions (migration 0041), still-cancelling
   * first. The server decides trial-vs-subscription from Stripe's dates; the
   * filter here is purely a view over the rows already loaded, so switching it
   * costs no round trip.
   */
  let adminCancellations = [];

  function renderAdminCancellations(rows) {
    adminCancellations = Array.isArray(rows) ? rows : [];
    const card = $('#adm-cancel-card');
    const list = $('#adm-cancel-list');
    const count = $('#adm-cancel-count');
    const empty = $('#adm-cancel-empty');
    const foot = $('#adm-cancel-foot');
    const filter = $('#adm-cancel-filter');
    if (!card || !list) return;

    card.hidden = !adminCancellations.length;
    list.textContent = '';
    if (!adminCancellations.length) return;

    const trials = adminCancellations.filter((r) => r.kind === 'trial').length;
    const subs = adminCancellations.length - trials;
    const ending = adminCancellations.filter((r) => r.state === 'ending').length;
    if (count) {
      count.textContent = [
        `${trials} trial${trials === 1 ? '' : 's'}`,
        `${subs} subscription${subs === 1 ? '' : 's'}`,
        ending ? `${ending} still cancelling` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    }

    const want = filter ? filter.value : '';
    const shown = adminCancellations.filter((r) =>
      !want ? true : want === 'ending' ? r.state === 'ending' : r.kind === want,
    );
    for (const row of shown) list.append(buildCancellationItem(row));
    if (empty) empty.hidden = shown.length > 0;
    if (foot) {
      foot.textContent =
        'A trial counts as cancelled when it stopped before the first payment. Someone who cancelled and later resubscribed drops off this list. Refunds and win-backs are done in Stripe.';
    }
  }

  function buildCancellationItem(row) {
    const li = document.createElement('li');
    li.className = 'pastdue-item';

    const left = document.createElement('div');
    const who = document.createElement('p');
    who.className = 'pastdue-item__who';
    who.textContent = row.email ? `${row.driver || 'Driver'} — ${row.email}` : row.driver || 'Driver';

    const ending = row.state === 'ending';
    const trial = row.kind === 'trial';
    const meta = document.createElement('p');
    meta.className = 'pastdue-item__meta';
    const ends = longDate(row.ends_at);
    // How long they actually paid for: from the end of the trial (or the
    // start, for a subscription that never had one) to the day it stopped.
    // Not for a still-cancelling row: "access ends" already says it, and a
    // tenure counted to a future date would read as money already taken.
    let paid = '';
    if (!trial && !ending) {
      const from = Date.parse(row.trial_end || row.started_at || '');
      const to = Date.parse(row.ends_at || '');
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
        const days = Math.round((to - from) / 86400000);
        paid =
          days < 14
            ? `paid ${Math.max(1, days)} day${days === 1 ? '' : 's'}`
            : days < 60
              ? `paid ${Math.round(days / 7)} weeks`
              : `paid ${Math.round(days / 30)} months`;
      }
    }
    const seen = Date.parse(row.last_seen_at || '');
    meta.textContent = [
      row.started_at ? `Started ${longDate(row.started_at)}` : '',
      ends ? (ending ? `access ends ${ends}` : `ended ${ends}`) : '',
      paid,
      Number.isFinite(seen) ? `last in the app ${formatAgo(seen)}` : 'never opened the app',
      row.free_access_reason ? `now on free access (${row.free_access_reason})` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    left.append(who, meta);

    const tag = document.createElement('span');
    tag.className = 'pastdue-item__left';
    tag.setAttribute('data-state', ending ? 'soon' : 'ok');
    tag.textContent = `${trial ? 'TRIAL' : 'SUBSCRIPTION'} · ${ending ? 'CANCELLING' : 'CANCELLED'}`;

    li.append(left, tag);
    return li;
  }

  /** The roster's current query, read straight off its two controls. */
  function adminUsersQuery() {
    const search = $('#adm-users-search');
    const sort = $('#adm-users-sort');
    return {
      search: search ? search.value.trim() : '',
      sort: sort ? sort.value : 'last_seen',
    };
  }

  /** Load (or reload) everything on the Admin view. */
  async function loadAdmin() {
    setAdminMsg('');
    window.apexDash?.loadAdmin(); // Hardware dash codes (dash-panel.js)
    const filter = $('#adm-fb-filter');
    try {
      const [
        overview,
        feedback,
        users,
        free,
        billing,
        pastDue,
        cancellations,
        corpus,
        analytics,
        referrals,
        referralRequests,
      ] = await Promise.all([
          window.apex.admin.overview(),
          window.apex.admin.feedback({ status: filter ? filter.value : '' }),
          window.apex.admin.users(adminUsersQuery()),
          window.apex.admin.freeAccess(),
          window.apex.admin.billing(),
          window.apex.admin.pastDue(),
          // Absent on an older preload; the card then stays hidden.
          typeof window.apex.admin.cancellations === 'function'
            ? window.apex.admin.cancellations()
            : Promise.resolve(null),
          // Absent on an older preload; the card then simply reads "—".
          typeof window.apex.admin.strategyCorpus === 'function'
            ? window.apex.admin.strategyCorpus()
            : Promise.resolve(null),
          typeof window.apex.admin.analytics === 'function'
            ? window.apex.admin.analytics({ days: 30 })
            : Promise.resolve(null),
          typeof window.apex.admin.referrals === 'function'
            ? loadAdminSkinCodes().then(() => window.apex.admin.referrals())
            : Promise.resolve(null),
          // Migration 0029. Absent on an older preload OR an older database,
          // and the Applications card hides itself in either case.
          typeof window.apex.admin.referralRequests === 'function'
            ? window.apex.admin.referralRequests()
            : Promise.resolve(null),
        ]);
      // A failed call is said where it failed — in its own card, or at the top
      // of its own pane — and its renderer is NOT handed an empty list, which
      // is what made a failure read as "No accounts yet." Signed out is the
      // one failure that is about the whole tab, so it keeps the tab banner.
      if (overview && overview.ok) {
        renderAdminOverview(overview.data);
        setAdminPaneMsg('overview', '');
      } else if (overview && overview.signedOut) {
        setAdminMsg('Sign in as an admin to see usage.');
      } else if (overview) {
        setAdminPaneMsg(
          'overview',
          `Usage numbers are unavailable right now — ${adminFailure(overview)}. Press Refresh.`,
        );
      }

      const fbFail = adminFailure(feedback);
      if (!fbFail) renderAdminFeedback(feedback && feedback.ok ? feedback.rows : []);
      markAdminCard('#adm-feedback-empty', fbFail, '#adm-feedback-list');

      const usersFail = adminFailure(users);
      if (!usersFail) renderAdminUsers(users && users.ok ? users.rows : []);
      else if ($('#adm-users-note')) $('#adm-users-note').hidden = true;
      markAdminCard('#adm-users-empty', usersFail, '#adm-users-list');

      const freeFail = adminFailure(free);
      if (!freeFail) renderFreeAccess(free && free.ok ? free.data : null);
      markAdminCard('#adm-codes-empty', freeFail, '#adm-codes-list');

      const billFail = adminFailure(billing);
      if (!billFail) renderAdminBilling(billing && billing.ok ? billing.data : null);
      markAdminCard('#adm-bill-mix-empty', billFail, '#adm-bill-mix');
      markAdminCard('#adm-mrr-empty', billFail, '#adm-mrr-chart');
      markAdminCard('#adm-churn-empty', billFail, '#adm-churn-chart');
      if (billFail) {
        for (const sel of ['#adm-mrr-foot', '#adm-churn-foot']) if ($(sel)) $(sel).hidden = true;
      }

      renderAdminPastDue(pastDue && pastDue.ok ? pastDue.rows : []);
      renderAdminCancellations(cancellations && cancellations.ok ? cancellations.rows : []);

      const corpusFail = adminFailure(corpus);
      if (!corpusFail) renderAdminCorpus(corpus && corpus.ok ? corpus.data : null);
      markAdminCard('#adm-corpus-empty', corpusFail, '#adm-corpus-list');

      // Usage is catalog-first: handed nothing, it draws every row at zero —
      // the exact lie this avoids. A failure keeps whatever was last loaded
      // (or the blank first state) under a banner in the Usage pane only.
      const usageFail = adminFailure(analytics);
      if (!usageFail) renderAdminUsage(analytics && analytics.ok ? analytics.data : null);
      setAdminPaneMsg('usage', usageFail ? adminFailedText(usageFail) : '');

      const refFail = adminFailure(referrals);
      if (!refFail) renderAdminReferrals(referrals && referrals.ok ? referrals.data : null);
      markAdminCard('#adm-ref-empty', refFail, '#adm-ref-list');
      renderReferralRequests(
        referralRequests && referralRequests.ok ? referralRequests.data : null,
      );
    } catch {
      setAdminMsg('Could not reach the league.');
    }
  }

  /* ---- Usage pane (migration 0022) ---------------------------------------
   *
   * The rule every table below follows: START FROM THE CATALOG, then fill in
   * what arrived. A pane assembled the other way round — one row per slug the
   * server returned — is structurally incapable of showing the feature nobody
   * found, which is the only kind of row worth acting on.
   *
   * So a section with no rows in the database is still a row here, reading
   * zero and dimmed. Slugs the catalog does not know (a newer build's) are
   * appended after, so a fleet ahead of this panel is visible rather than
   * silently dropped.
   */

  /** `1234567` → `1,234,567`. Long-form counts only; tiles are read, not parsed. */
  function groupedNumber(n) {
    const v = Number(n);
    if (!Number.isFinite(v)) return '—';
    return Math.round(v).toLocaleString();
  }

  /** A right-aligned figure cell; zero is dimmed rather than blanked. */
  function usageNum(value, dimAtZero = true) {
    const span = document.createElement('span');
    span.className = 'admin-row__num';
    const v = Number(value) || 0;
    span.textContent = v ? v.toLocaleString() : '0';
    if (dimAtZero && !v) span.setAttribute('data-dim', 'true');
    return span;
  }

  /**
   * The share cell: a bar plus its percentage, measured against the drivers who
   * opened the app at all in the window.
   *
   * `active` of zero means the denominator is unknown, not that the share is
   * zero — a brand-new database, or a backend that predates the RPC. The cell
   * then says so with a dash instead of drawing a confident 0%.
   */
  function usageShare(users, active) {
    const cell = document.createElement('span');
    cell.className = 'usage-share';
    const track = document.createElement('span');
    track.className = 'usage-share__track';
    const fill = document.createElement('span');
    fill.className = 'usage-share__fill';
    const pct = document.createElement('span');
    pct.className = 'usage-share__pct';

    const total = Number(active) || 0;
    const n = Number(users) || 0;
    if (!total) {
      pct.textContent = '—';
      pct.setAttribute('data-cold', 'true');
      fill.style.width = '0%';
    } else {
      const share = Math.max(0, Math.min(1, n / total));
      fill.style.width = `${(share * 100).toFixed(1)}%`;
      pct.textContent = `${Math.round(share * 100)}%`;
      if (!n) pct.setAttribute('data-cold', 'true');
    }
    track.append(fill);
    cell.append(track, pct);
    return cell;
  }

  /**
   * The name cell: a title, and a muted second line for the rows that have
   * something to say there (which tab an action belongs to, or why a row is
   * expected to read zero).
   *
   * `reserveLine` keeps the second line's space even when it is empty, and it
   * matters more than it looks: without it a table where only two rows carry a
   * subtitle comes out with two rows 16px taller than the rest, which reads as
   * a rendering fault rather than as extra information. A table either reserves
   * the line for every row or for none.
   */
  function usageName(title, where, reserveLine) {
    const cell = document.createElement('span');
    const name = document.createElement('span');
    name.className = 'usage-row__name';
    name.textContent = title;
    cell.append(name);
    if (where || reserveLine) {
      const sub = document.createElement('span');
      sub.className = 'usage-row__where';
      // A non-breaking space, not an empty string: an empty span collapses to
      // no height and takes the alignment with it.
      sub.textContent = where || ' ';
      cell.append(sub);
      cell.style.display = 'grid';
    }
    return cell;
  }

  /**
   * Merge the catalog with what the server sent.
   *
   * @param known   catalog entries `{ slug, title, where }`, in display order
   * @param rows    server rows carrying `feature`
   * @returns       one entry per catalog slug (row possibly null), then any
   *                unknown slugs the server returned
   */
  function mergeUsage(known, rows) {
    const byslug = new Map();
    for (const r of rows) if (r && r.feature) byslug.set(String(r.feature), r);
    const out = known.map((k) => ({ ...k, row: byslug.get(k.slug) || null }));
    const seen = new Set(known.map((k) => k.slug));
    for (const [slug, row] of byslug) {
      if (seen.has(slug)) continue;
      out.push({ slug, title: slug.replace(/^(tab|action):/, ''), where: 'not in this build', row });
    }
    return out;
  }

  /** One row of the Sections or Actions table. */
  function buildUsageRow(entry, active) {
    const li = document.createElement('li');
    li.className = 'admin-row';
    const r = entry.row;
    const users30 = r ? Number(r.users30d) || 0 : 0;
    if (!users30) li.setAttribute('data-cold', 'true');
    li.append(
      usageName(entry.title, entry.where, true),
      usageNum(r ? r.usersToday : 0),
      usageNum(r ? r.users7d : 0),
      usageNum(users30),
      usageNum(entry.metric === 'uses' ? (r ? r.uses30d : 0) : r ? r.minutes30d : 0),
      usageShare(users30, active),
    );
    return li;
  }

  /** One row of the overlay table. */
  function buildOverlayUsageRow(entry, active) {
    const li = document.createElement('li');
    li.className = 'admin-row';
    const r = entry.row;
    const users30 = r ? Number(r.users30d) || 0 : 0;
    if (!users30) li.setAttribute('data-cold', 'true');
    // Single-line rows, unlike Sections and Actions: an overlay's label says
    // everything there is to say about it, and reserving a second line on all
    // twenty to carry nothing would be 300px of empty table.
    li.append(
      usageName(entry.title, ''),
      usageNum(r ? r.usersToday : 0),
      usageNum(r ? r.users7d : 0),
      usageNum(users30),
      usageNum(r ? r.obsUsers30d : 0),
      usageNum(r ? r.ingameHours30d : 0),
      usageShare(users30, active),
    );
    return li;
  }

  /**
   * Pad a sparse daily series out to every day in the window.
   *
   * The RPC groups by day, so a day with no driving has no row at all. Drawing
   * that series as-is closes the gap up and quietly redraws a quiet week as a
   * busy one — the chart would show thirty bars whatever happened. A zero has
   * to be drawn as a zero.
   */
  function fillDailyGaps(rows, windowDays) {
    const byDay = new Map();
    for (const r of rows) if (r && r.day) byDay.set(String(r.day), r);
    const out = [];
    const cursor = new Date();
    cursor.setHours(12, 0, 0, 0); // midday, so a DST shift cannot skip a date
    cursor.setDate(cursor.getDate() - (windowDays - 1));
    for (let i = 0; i < windowDays; i += 1) {
      const pad = (n) => String(n).padStart(2, '0');
      const key = `${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-${pad(cursor.getDate())}`;
      out.push(byDay.get(key) || { day: key, laps: 0, drivers: 0 });
      cursor.setDate(cursor.getDate() + 1);
    }
    return out;
  }

  /** The laps-per-day chart. Same bars as the 14-day active-users chart. */
  function renderAdminLapsChart(days) {
    const chart = $('#adm-laps-chart');
    const empty = $('#adm-laps-empty');
    if (!chart) return;
    chart.textContent = '';
    if (!days.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    const peak = days.reduce((m, d) => Math.max(m, d.laps || 0), 0);
    days.forEach((entry, i) => {
      const laps = entry.laps || 0;
      const isPeak = peak > 0 && laps === peak;
      const col = document.createElement('div');
      col.className = 'weekbar';
      col.setAttribute('data-peak', String(isPeak));
      col.title = `${entry.day} — ${laps} lap${laps === 1 ? '' : 's'} from ${
        entry.drivers || 0
      } driver${entry.drivers === 1 ? '' : 's'}`;
      const track = document.createElement('div');
      track.className = 'weekbar__track';
      const fill = document.createElement('div');
      fill.className = 'weekbar__fill';
      fill.style.height = peak > 0 ? `${Math.max(4, (laps / peak) * 100)}%` : '4%';
      if (isPeak) {
        const cap = document.createElement('span');
        cap.className = 'weekbar__count';
        cap.textContent = String(laps);
        fill.append(cap);
      }
      track.append(fill);
      const label = document.createElement('span');
      label.className = 'weekbar__day';
      // One label every five days, and the day of the MONTH rather than the
      // weekday: thirty bars means four repeats of MON..SUN, which reads as
      // decoration instead of as an axis. Every bar still names its own date
      // in the tooltip.
      label.textContent = i % 5 === 0 ? String(entry.day || '').slice(-2) : '';
      col.append(track, label);
      chart.append(col);
    });
  }

  /**
   * The whole Usage pane. `data` is null when the backend predates migration
   * 0022 or the call failed, in which case every figure reads "—" and the
   * tables stay empty — the same quiet degradation the corpus card takes.
   */
  function renderAdminUsage(data) {
    const d = data || {};
    const active = Number(d.activeMonth) || 0;
    const laps = d.laps || {};
    const catalog = window.APEX_FEATURE_CATALOG;

    // ---- Laps ----
    setText('#adm-laps-total', laps.total != null ? groupedNumber(laps.total) : '—');
    setText(
      '#adm-laps-total-sub',
      laps.total != null
        ? `${groupedNumber(laps.clean)} clean · ${groupedNumber(laps.drivers)} drivers all time`
        : '',
    );
    setText('#adm-laps-km', laps.km != null ? `${groupedNumber(laps.km)} km` : '—');
    setText(
      '#adm-laps-km-sub',
      laps.hours != null ? `${groupedNumber(laps.hours)} hours at the wheel` : '',
    );
    setText('#adm-laps-week', laps.week != null ? groupedNumber(laps.week) : '—');
    setText(
      '#adm-laps-week-sub',
      laps.week != null
        ? `${groupedNumber(laps.today)} today · ${groupedNumber(laps.driversWeek)} driver${
            Number(laps.driversWeek) === 1 ? '' : 's'
          } this week`
        : '',
    );
    setText('#adm-usage-active', active ? groupedNumber(active) : '—');
    const lapsDaily = Array.isArray(d.lapsDaily) ? d.lapsDaily : [];
    renderAdminLapsChart(
      lapsDaily.length ? fillDailyGaps(lapsDaily, Number(d.windowDays) || 30) : [],
    );

    const features = Array.isArray(d.features) ? d.features : [];
    const overlays = Array.isArray(d.overlays) ? d.overlays : [];

    // ---- Sections ----
    const sectionsList = $('#adm-sections-list');
    const sectionsEmpty = $('#adm-sections-empty');
    if (sectionsList) {
      sectionsList.textContent = '';
      const tabs = catalog
        ? catalog.TABS.map((t) => ({
            slug: catalog.tabSlug(t.id),
            title: t.label,
            // A gated tab reads a low share for a reason that has nothing to do
            // with the tab, so it says so rather than being quietly compared
            // against a population that cannot see it.
            where:
              t.gated === 'beta'
                ? 'beta channel only'
                : t.gated === 'admin'
                  ? 'league staff only'
                  : '',
            metric: 'minutes',
          }))
        : [];
      const merged = mergeUsage(
        tabs,
        features.filter((f) => String(f.feature || '').startsWith('tab:')),
      );
      // Busiest first — but only among the ones with any use. The untouched
      // sections keep their catalog order at the bottom, which reads as a list
      // of candidates rather than an arbitrary shuffle of zeroes.
      merged.sort((a, b) => (b.row ? b.row.users30d : -1) - (a.row ? a.row.users30d : -1));
      for (const entry of merged) sectionsList.append(buildUsageRow(entry, active));
      if (sectionsEmpty) sectionsEmpty.hidden = merged.some((m) => m.row);
    }
    setText(
      '#adm-usage-note',
      active ? `out of ${groupedNumber(active)} active drivers` : '',
    );
    const coldTabs = catalog
      ? catalog.TABS.filter(
          (t) => !features.some((f) => f.feature === catalog.tabSlug(t.id) && f.users30d > 0),
        ).length
      : 0;
    const sectionsFoot = $('#adm-sections-foot');
    if (sectionsFoot) {
      sectionsFoot.hidden = !features.length;
      sectionsFoot.textContent = coldTabs
        ? `${coldTabs} section${coldTabs === 1 ? '' : 's'} nobody opened in 30 days.`
        : 'Every section was opened by somebody in the last 30 days.';
    }

    // ---- Actions ----
    const actionsList = $('#adm-actions-list');
    if (actionsList) {
      actionsList.textContent = '';
      const acts = catalog
        ? catalog.ACTIONS.map((a) => ({
            slug: a.slug,
            title: a.label,
            where: a.tab ? catalog.labelFor(catalog.tabSlug(a.tab)) : 'Anywhere',
            metric: 'uses',
          }))
        : [];
      const merged = mergeUsage(
        acts,
        features.filter((f) => String(f.feature || '').startsWith('action:')),
      );
      merged.sort((a, b) => (b.row ? b.row.users30d : -1) - (a.row ? a.row.users30d : -1));
      for (const entry of merged) actionsList.append(buildUsageRow(entry, active));
    }
    const coldActions = catalog
      ? catalog.ACTIONS.filter(
          // Engineer outcome counters are diagnostics: a zero "budget" is good
          // news, not a feature nobody found.
          (a) => !a.outcome && !features.some((f) => f.feature === a.slug && f.users30d > 0),
        ).length
      : 0;
    const actionsFoot = $('#adm-actions-foot');
    if (actionsFoot) {
      actionsFoot.hidden = !features.length;
      actionsFoot.textContent = coldActions
        ? `${coldActions} action${coldActions === 1 ? '' : 's'} nobody performed in 30 days — the shortlist worth asking about.`
        : 'Every action was performed by somebody in the last 30 days.';
    }

    // ---- Overlays ----
    const loads = overlays.reduce((n, o) => n + (Number(o.loads30d) || 0), 0);
    const obsUsers = overlays.reduce((n, o) => Math.max(n, Number(o.obsUsers30d) || 0), 0);
    const ingameHours = overlays.reduce((n, o) => n + (Number(o.ingameHours30d) || 0), 0);
    const ingameUsers = overlays.reduce((n, o) => Math.max(n, Number(o.ingameUsers30d) || 0), 0);

    const hist = Array.isArray(d.overlayCounts) ? d.overlayCounts : [];
    const histDrivers = hist.reduce((n, h) => n + (Number(h.drivers) || 0), 0);
    const histTotal = hist.reduce((n, h) => n + (Number(h.n) || 0) * (Number(h.drivers) || 0), 0);
    setText('#adm-ov-avg', histDrivers ? (histTotal / histDrivers).toFixed(1) : '—');
    setText(
      '#adm-ov-avg-sub',
      histDrivers
        ? `on average, across ${groupedNumber(histDrivers)} driver${histDrivers === 1 ? '' : 's'} · 7d`
        : '',
    );
    setText('#adm-ov-loads', overlays.length ? groupedNumber(loads) : '—');
    setText(
      '#adm-ov-loads-sub',
      overlays.length
        ? `${groupedNumber(obsUsers)} driver${obsUsers === 1 ? '' : 's'} running OBS sources`
        : '',
    );
    setText('#adm-ov-ingame', overlays.length ? groupedNumber(ingameHours) : '—');
    setText(
      '#adm-ov-ingame-sub',
      overlays.length
        ? `${groupedNumber(ingameUsers)} driver${ingameUsers === 1 ? '' : 's'} on the in-game layer`
        : '',
    );

    const ovList = $('#adm-overlays-list');
    const ovEmpty = $('#adm-overlays-empty');
    if (ovList) {
      ovList.textContent = '';
      // The overlay catalog is main's, not this file's: the labels, and the
      // fact that a widget EXISTS at all, live with OVERLAY_CATALOG. Falling
      // back to the ids keeps the table honest if the state has not arrived.
      const known = (lastOverlays || []).map((o) => ({ slug: o.id, title: o.label || o.id }));
      const byId = new Map();
      for (const r of overlays) if (r && r.overlay) byId.set(String(r.overlay), r);
      const merged = known.map((k) => ({ ...k, row: byId.get(k.slug) || null }));
      // An id this build has no widget for — a fleet running something newer.
      // It shows under its raw id, which is its own explanation.
      for (const [id, row] of byId) {
        if (known.some((k) => k.slug === id)) continue;
        merged.push({ slug: id, title: id, row });
      }
      merged.sort((a, b) => (b.row ? b.row.users30d : -1) - (a.row ? a.row.users30d : -1));
      for (const entry of merged) ovList.append(buildOverlayUsageRow(entry, active));
      if (ovEmpty) ovEmpty.hidden = merged.some((m) => m.row);
      const cold = merged.filter((m) => !m.row || !m.row.users30d).length;
      const foot = $('#adm-overlays-foot');
      if (foot) {
        foot.hidden = !overlays.length;
        foot.textContent = cold
          ? `${cold} overlay${cold === 1 ? '' : 's'} nobody had switched on in 30 days.`
          : 'Every overlay was switched on by somebody in the last 30 days.';
      }
    }

    // ---- Overlays-per-driver histogram ----
    const histList = $('#adm-ov-hist');
    const histEmpty = $('#adm-ov-hist-empty');
    if (histList) {
      histList.textContent = '';
      const peak = hist.reduce((m, h) => Math.max(m, Number(h.drivers) || 0), 0);
      for (const h of hist) {
        const li = document.createElement('li');
        li.className = 'admin-bars__row';
        const label = document.createElement('span');
        label.className = 'admin-bars__label';
        const n = Number(h.n) || 0;
        label.textContent = `${n} overlay${n === 1 ? '' : 's'}`;
        const track = document.createElement('span');
        track.className = 'admin-bars__track';
        const fill = document.createElement('span');
        fill.className = 'admin-bars__fill';
        const drivers = Number(h.drivers) || 0;
        fill.style.width = peak ? `${Math.max(2, (drivers / peak) * 100)}%` : '0%';
        track.append(fill);
        const count = document.createElement('span');
        count.className = 'admin-bars__count';
        count.textContent = `${drivers} driver${drivers === 1 ? '' : 's'}`;
        li.append(label, track, count);
        histList.append(li);
      }
      if (histEmpty) histEmpty.hidden = hist.length > 0;
    }

    // ---- Straight from the database ----
    const cloud = d.cloud || {};
    const cloudList = $('#adm-cloud-list');
    if (cloudList) {
      cloudList.textContent = '';
      // [label, today, 7d, drivers30d, allTime] — a null cell renders as "—",
      // which is the honest answer for "all time" on a table that only keeps
      // recent rows.
      const rows = [
        ['Race engineer questions', cloud.engineerToday, cloud.engineer7d, cloud.engineerDrivers30d, null],
        ['Shared setups downloaded', null, cloud.setupDownloads7d, cloud.setupDrivers30d, null],
        ['Setups on the board', null, null, null, cloud.setupsLive],
        ['Leaderboard laps', null, null, cloud.boardDrivers30d, cloud.boardLaps],
        ['Lap traces (Review)', null, null, cloud.traceDrivers30d, cloud.traces],
        ['Web pit wall publishers', null, cloud.relayDrivers7d, null, null],
      ];
      for (const [label, today, week, drivers, all] of rows) {
        const li = document.createElement('li');
        li.className = 'admin-row';
        const dash = (v) => {
          if (v == null) {
            const s = document.createElement('span');
            s.className = 'admin-row__num';
            s.setAttribute('data-dim', 'true');
            s.textContent = '—';
            return s;
          }
          return usageNum(v);
        };
        li.append(usageName(label, ''), dash(today), dash(week), dash(drivers), dash(all));
        cloudList.append(li);
      }
    }
  }

  /* ---- Referrals (migration 0023) ----------------------------------------
   *
   * Partner codes. Someone with an audience is issued a code, promotes
   * `apexandchillracing.co.uk/r/THEIRCODE`, and anyone who redeems it gets 10%
   * off for as long as they subscribe. The partner is paid nothing today; the
   * attribution is recorded anyway, because a payout decided in six months
   * cannot be backdated onto data nobody kept.
   *
   * Two surfaces, both here: the league's Referrals pane, and the partner's own
   * link in Settings → Account.
   */

  /** The Admin Referrals pane. `data` null when the backend predates 0023. */
  function renderAdminReferrals(data) {
    const d = data || {};
    const totals = d.totals || {};
    const rows = Array.isArray(d.rows) ? d.rows : [];
    const pct = Number(d.percentOff) || 10;

    setText('#adm-ref-codes', totals.codes != null ? groupedNumber(totals.codes) : '—');
    setText(
      '#adm-ref-codes-sub',
      totals.codes != null ? `${pct}% off for whoever uses them` : '',
    );
    setText('#adm-ref-clicks', totals.clicks != null ? groupedNumber(totals.clicks) : '—');
    setText('#adm-ref-signups', totals.signups != null ? groupedNumber(totals.signups) : '—');
    setText(
      '#adm-ref-signups-sub',
      totals.clicks
        ? `${Math.round(((Number(totals.signups) || 0) / Number(totals.clicks)) * 100)}% of link opens`
        : '',
    );
    setText('#adm-ref-paying', totals.paying != null ? groupedNumber(totals.paying) : '—');
    setText(
      '#adm-ref-paying-sub',
      totals.signups
        ? `${Math.round(((Number(totals.paying) || 0) / Number(totals.signups)) * 100)}% of those who redeemed`
        : '',
    );

    const list = $('#adm-ref-list');
    const empty = $('#adm-ref-empty');
    if (!list) return;
    list.textContent = '';
    for (const row of rows) list.append(buildReferralRow(row));
    if (empty) empty.hidden = rows.length > 0;
  }

  /** One partner row: who they are, their funnel, and the two controls. */
  function buildReferralRow(row) {
    const li = document.createElement('li');
    li.className = 'admin-row';
    li.setAttribute('data-off', String(!row.active));

    const who = document.createElement('span');
    who.className = 'admin-row__who';
    const name = document.createElement('span');
    name.className = 'admin-row__name';
    // textContent throughout: the code and the owner name are text an admin
    // typed and must never reach the DOM as markup.
    name.textContent = row.code || '';
    who.append(name);
    if (!row.active) {
      const off = document.createElement('span');
      off.className = 'ref-off';
      off.textContent = 'off';
      who.append(off);
    }
    const sub = document.createElement('span');
    sub.className = 'admin-row__email';
    // Whether the code is LINKED is the thing an admin is checking for here:
    // an unlinked code works perfectly for the person using it and is invisible
    // to the partner, who cannot see their own numbers or get their overlay.
    // So it is said on the row rather than left to be discovered.
    const bits = [];
    if (row.ownerName) bits.push(row.ownerName);
    if (row.ownerEmail) bits.push(row.ownerEmail);
    else bits.push('not linked to an account');
    if (row.note) bits.push(row.note);
    sub.textContent = bits.join(' · ');
    who.append(sub);

    const actions = document.createElement('span');
    actions.className = 'ref-actions';

    const copy = document.createElement('button');
    copy.className = 'btn btn--ghost btn--sm';
    copy.type = 'button';
    copy.textContent = 'Copy link';
    copy.addEventListener('click', async () => {
      await window.apex.copy(row.url || '');
      showToast('Referral link copied');
    });

    /*
     * Link the code to an account, by email.
     *
     * A prompt rather than an inline field: this is done once per partner, at
     * the moment they sign up, and a permanent input on every row would be
     * clutter the other 99% of the time. The email is what an admin has in
     * front of them — the uuid never is.
     */
    const link = document.createElement('button');
    link.className = 'btn btn--ghost btn--sm';
    link.type = 'button';
    link.textContent = row.ownerEmail ? 'Unlink' : 'Link';
    link.title = row.ownerEmail
      ? `Linked to ${row.ownerEmail} — they see this code in their own Settings`
      : 'Link this code to a driver’s account so they can see it in Settings';
    link.addEventListener('click', async () => {
      let email = '';
      if (!row.ownerEmail) {
        email = (
          (await askText({
            title: `Link ${row.code}`,
            message: 'Which account email? They will see this code, its link and its numbers in their own Settings.',
            placeholder: 'driver@example.com',
            okLabel: 'Link',
          })) || ''
        ).trim();
        if (!email) return;
      } else if (
        !(await askConfirm({
          title: `Unlink ${row.code}?`,
          message:
            `Unlink ${row.code} from ${row.ownerEmail}?\n\n` +
            'The code keeps working and keeps its numbers — they just stop ' +
            'seeing it in their own Settings.',
          okLabel: 'Unlink',
        }))
      ) {
        return;
      }
      link.disabled = true;
      const res = await window.apex.admin.setReferralOwner({ code: row.code, email });
      link.disabled = false;
      if (!res || !res.ok) {
        setAdminMsg((res && res.error) || 'Could not change that.');
        return;
      }
      showToast(email ? `${row.code} linked to ${email}` : `${row.code} unlinked`);
      await refreshReferrals();
    });

    const toggle = document.createElement('button');
    toggle.className = 'btn btn--ghost btn--sm';
    toggle.type = 'button';
    toggle.textContent = row.active ? 'Turn off' : 'Turn on';
    toggle.addEventListener('click', async () => {
      toggle.disabled = true;
      const res = await window.apex.admin.setReferralActive({
        code: row.code,
        active: !row.active,
      });
      toggle.disabled = false;
      if (!res || !res.ok) {
        setAdminMsg((res && res.error) || 'Could not update that code.');
        return;
      }
      // Turning a code off stops NEW redemptions and deliberately leaves
      // everyone already on it discounted — ending a partnership is not a
      // reason to put someone's bill up. Say so, once, where it is decided.
      showToast(
        row.active
          ? 'Code off — nobody new can use it. Existing subscribers keep their discount.'
          : 'Code back on.',
      );
      await refreshReferrals();
    });

    /*
     * The partner's overlay skin (partner-skins.js). Highlighted when this code
     * already has one, so the pane says at a glance who is branded.
     */
    const skinBtn = document.createElement('button');
    skinBtn.className = 'btn btn--ghost btn--sm ref-skin';
    skinBtn.type = 'button';
    skinBtn.textContent = 'Skin';
    skinBtn.dataset.has = String(adminSkinCodes.has(row.code));
    skinBtn.title = adminSkinCodes.has(row.code)
      ? 'Edit this partner’s overlay skin'
      : 'Give this partner an overlay skin of their own';
    skinBtn.hidden = !window.ApexPartnerSkins;
    skinBtn.addEventListener('click', () => {
      window.ApexPartnerSkins.openEditor(row.code, row.ownerName || '', (what) => {
        showToast(what === 'removed' ? `${row.code} is back on the Apex look` : `Skin saved for ${row.code}`);
        void refreshReferrals();
      });
    });

    actions.append(copy, link, skinBtn, toggle);
    li.append(
      who,
      usageNum(row.clicks),
      usageNum(row.signups),
      usageNum(row.paying),
      actions,
    );
    return li;
  }

  /** Codes that have a partner skin (migration 0052) — empty on an older backend. */
  let adminSkinCodes = new Set();
  async function loadAdminSkinCodes() {
    if (typeof window.apex.admin.skinList !== 'function') return;
    try {
      const res = await window.apex.admin.skinList();
      adminSkinCodes = new Set(res && res.ok && Array.isArray(res.codes) ? res.codes : []);
    } catch {
      adminSkinCodes = new Set();
    }
  }

  /** Re-read just the Referrals pane, after issuing or toggling. */
  async function refreshReferrals() {
    if (typeof window.apex.admin.referrals !== 'function') return;
    await loadAdminSkinCodes();
    const res = await window.apex.admin.referrals();
    renderAdminReferrals(res && res.ok ? res.data : null);
  }

  /* ---- Partner applications (migration 0029) -----------------------------
   *
   * The queue in front of the codes. Someone applies from Settings → Account,
   * this is where it lands, and Approve does the whole job in one call:
   * issues the code, links it to their account, closes the application and
   * queues the email.
   */

  /** The Applications card. `data` null on a backend without 0029. */
  function renderReferralRequests(data) {
    const card = $('#adm-ref-req-card');
    const list = $('#adm-ref-req-list');
    const empty = $('#adm-ref-req-empty');
    const count = $('#adm-ref-req-count');
    if (!card || !list) return;

    // No 0029 means the RPC does not exist — hide the whole card rather than
    // leave an empty one that can never fill.
    if (!data) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const rows = Array.isArray(data.rows) ? data.rows : [];
    const pending = Number(data.pending) || 0;
    if (count) {
      count.hidden = pending === 0;
      count.textContent = `${pending} waiting`;
    }

    list.textContent = '';
    for (const row of rows) list.append(buildReferralRequest(row));
    if (empty) empty.hidden = rows.length > 0;
  }

  /**
   * "15 Sep 2026" — one date style across the Referrals pane. The server
   * sends both ISO timestamps and bare "2026-09-10" days; a bare day is read
   * as that calendar day rather than as UTC midnight shifted by the timezone.
   * Month names are spelled out here because en-GB's short September is
   * "Sept" in current Chromium.
   */
  const ADMIN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function adminDay(value) {
    if (!value) return '';
    const bare = /^(d{4})-(d{2})-(d{2})$/.exec(String(value));
    const d = bare ? new Date(+bare[1], +bare[2] - 1, +bare[3]) : new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return `${d.getDate()} ${ADMIN_MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  /** One application: who, what they said, and the decision. */
  function buildReferralRequest(row) {
    const li = document.createElement('li');
    li.className = 'admin-item';
    const decided = row.status !== 'pending';
    li.setAttribute('data-decided', String(decided));

    const badge = document.createElement('span');
    badge.className = 'admin-item__badge';
    badge.textContent = row.status || 'pending';
    // Someone who pays for the app themselves is a different proposition from
    // someone who never started a trial, and it is the first thing you want to
    // know. It rides on the badge because that is where the eye lands first.
    if (row.isSubscriber) {
      badge.setAttribute('data-kind', 'idea');
      badge.title = 'Subscribed — they pay for the app themselves';
    }

    const msg = document.createElement('span');
    msg.className = 'admin-item__msg';

    const who = document.createElement('p');
    who.className = 'admin-item__text';
    // textContent everywhere: every field here was typed by the applicant.
    who.textContent = row.displayName || row.driver || '(no name given)';
    msg.append(who);

    if (row.audience) {
      const aud = document.createElement('p');
      aud.className = 'admin-item__text';
      aud.textContent = row.audience;
      msg.append(aud);
    }
    if (row.message) {
      const note = document.createElement('p');
      note.className = 'admin-item__meta';
      note.textContent = row.message;
      msg.append(note);
    }

    const meta = document.createElement('p');
    meta.className = 'admin-item__meta';
    const bits = [];
    if (row.email) bits.push(row.email);
    else bits.push('no email address');
    if (row.wantedCode) bits.push(`wants ${row.wantedCode}`);
    if (row.createdAt) bits.push(adminDay(row.createdAt));
    meta.textContent = bits.join(' · ');
    msg.append(meta);

    if (decided) {
      const out = document.createElement('p');
      out.className = 'admin-item__meta';
      if (row.status === 'approved') {
        out.append(document.createTextNode(`Approved ${adminDay(row.decidedAt)} · ${row.code || ''} · `));
        /*
         * The state of the approval email, on the row.
         *
         * This is the part that can fail an hour after the click — the
         * dispatcher not deployed, a Resend key missing, a hard bounce — and
         * an approved partner who was never told is the failure this whole
         * feature would otherwise hide. So it is shown where the decision is,
         * not left in a log nobody greps. See migration 0029's header.
         */
        const mail = document.createElement('span');
        mail.className = 'ref-req__mail';
        const st = row.emailStatus || '';
        mail.setAttribute('data-mail', st || 'none');
        mail.textContent =
          st === 'sent'
            ? 'emailed'
            : st === 'queued'
              ? 'email queued'
              : st === 'failed'
                ? 'EMAIL FAILED'
                : 'no email sent';
        if (row.emailError) mail.title = row.emailError;
        out.append(mail);
      } else {
        out.textContent = `Declined ${adminDay(row.decidedAt)}${
          row.declineReason ? ` — ${row.declineReason}` : ''
        }`;
      }
      msg.append(out);
    }

    const actions = document.createElement('span');
    actions.className = 'ref-req__actions';

    if (!decided) {
      const approve = document.createElement('button');
      approve.className = 'btn btn--accent btn--sm';
      approve.type = 'button';
      approve.textContent = 'Approve';
      approve.addEventListener('click', async () => {
        /*
         * The code is confirmed, not assumed. The applicant's suggestion is
         * prefilled because it is usually right and usually their name, but it
         * is also the one field an admin has a reason to overrule — a clash, a
         * rude word, a code nobody could say out loud — and finding that out
         * after the email has gone is too late.
         */
        const code = (
          (await askText({
            title: `Approve ${row.displayName || row.email}?`,
            message: 'This issues the code, links it to their account and emails them.',
            value: row.wantedCode || '',
            placeholder: 'THEIRCODE',
            okLabel: 'Approve',
          })) || ''
        ).trim();
        if (!code) return;
        approve.disabled = true;
        const res = await window.apex.admin.approveReferralRequest({ id: row.id, code });
        approve.disabled = false;
        if (!res || !res.ok) {
          setAdminMsg((res && res.error) || 'Could not approve that.');
          return;
        }
        await window.apex.copy(res.url || '');
        showToast(`${res.code} issued and emailed to ${res.email || 'them'} — link copied`);
        await refreshReferralRequests();
        // The code now exists, so the Partners table below is stale too.
        await refreshReferrals();
      });

      const decline = document.createElement('button');
      decline.className = 'btn btn--ghost btn--sm';
      decline.type = 'button';
      decline.textContent = 'Decline';
      decline.addEventListener('click', async () => {
        const reason = await askText({
          title: `Decline ${row.displayName || row.email}?`,
          message:
            'No email is sent. Whatever you write here is shown to them in the ' +
            'app, word for word, so write it to be read.',
          placeholder: 'Why (optional)',
          okLabel: 'Decline',
        });
        // Cancel, not an empty reason: null is "I changed my mind", '' is "no
        // reason given", and only the first should abandon the decision.
        if (reason === null) return;
        decline.disabled = true;
        const res = await window.apex.admin.declineReferralRequest({ id: row.id, reason });
        decline.disabled = false;
        if (!res || !res.ok) {
          setAdminMsg((res && res.error) || 'Could not decline that.');
          return;
        }
        showToast('Declined. They can apply again in 30 days.');
        await refreshReferralRequests();
      });

      actions.append(approve, decline);
    }

    li.append(badge, msg, actions);
    return li;
  }

  /** Re-read just the Applications card. */
  async function refreshReferralRequests() {
    if (typeof window.apex.admin.referralRequests !== 'function') return;
    const res = await window.apex.admin.referralRequests();
    renderReferralRequests(res && res.ok ? res.data : null);
  }

  {
    const issue = $('#adm-ref-issue');
    if (issue) {
      issue.addEventListener('click', async () => {
        const out = $('#adm-ref-issue-out');
        const say = (text) => {
          if (!out) return;
          out.textContent = text || '';
          out.hidden = !text;
        };
        const code = ($('#adm-ref-code').value || '').trim();
        if (!code) {
          say('Type a code first.');
          return;
        }
        issue.disabled = true;
        const res = await window.apex.admin.issueReferral({
          code,
          ownerName: ($('#adm-ref-owner').value || '').trim(),
          ownerEmail: ($('#adm-ref-email').value || '').trim(),
          note: ($('#adm-ref-note').value || '').trim(),
        });
        issue.disabled = false;
        if (!res || !res.ok) {
          say((res && res.error) || 'Could not issue that code.');
          return;
        }
        // The link is the thing the admin actually needs next — it has to be
        // sent to the partner — so it goes straight to the clipboard rather
        // than making them find and click Copy on the row that just appeared.
        await window.apex.copy(res.url || '');
        // A warning means the code WAS created but the email did not link, and
        // that has to be said: silence would look like it worked, and the
        // partner would never see their own numbers.
        say(
          res.warning
            ? `${res.code} issued — link copied. ${res.warning}`
            : `${res.code} issued — link copied: ${res.url}`,
        );
        $('#adm-ref-code').value = '';
        $('#adm-ref-owner').value = '';
        $('#adm-ref-email').value = '';
        $('#adm-ref-note').value = '';
        await refreshReferrals();
      });
    }
  }

  /**
   * The partner's own link, in Settings → Account.
   *
   * Hidden entirely unless this driver owns a code. Re-read whenever Settings
   * comes into view, so a code issued while the app was open turns up without
   * a restart.
   */
  async function refreshMyReferral() {
    const card = $('#ref-card');
    if (!card || typeof window.apex.referralMine !== 'function') return;
    let r = null;
    try {
      r = await window.apex.referralMine();
    } catch {
      r = null;
    }
    if (!r || !r.ok) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    const url = $('#ref-url');
    if (url) url.value = r.url || '';
    setText('#ref-pct', `${Number(r.percentOff) || 10}%`);
    setText('#ref-code-note', r.code ? `They can also just type ${r.code} in the app.` : '');
    setText('#ref-clicks', groupedNumber(r.clicks));
    setText('#ref-signups', groupedNumber(r.signups));
    setText('#ref-paying', groupedNumber(r.paying));

    // The overlay URL arrives from the server (migration 0024) rather than
    // being assembled here, so the address can change without an app release.
    // An older backend returns nothing for it, in which case the whole card
    // simply has no stream section rather than an empty box.
    myOverlayUrl = typeof r.overlayUrl === 'string' ? r.overlayUrl : '';
    const overlaySection = $('.ref-overlay');
    if (overlaySection) overlaySection.hidden = !myOverlayUrl;
    renderOverlayUrl();
  }

  /**
   * "Become a partner" — the way in (migration 0029).
   *
   * Four states out of one RPC, because they are four answers to the same
   * question and the card has to pick between them without guessing:
   *
   *   hasCode          nothing here at all — the card above is theirs
   *   canApply         the form
   *   status pending   "it is with us", and what they sent
   *   status declined  what was said, and when they can try again
   *
   * `canApply` is the server's answer. Hiding the form is a courtesy to the
   * driver; referral_request_submit is what actually decides.
   */
  async function refreshMyReferralRequest() {
    const card = $('#ref-apply-card');
    if (!card || typeof window.apex.referralRequestMine !== 'function') return;
    let r = null;
    try {
      r = await window.apex.referralRequestMine();
    } catch {
      r = null;
    }

    // Signed out, or a backend without 0029. Either way there is nothing to
    // offer, and an empty card would be worse than no card.
    if (!r || !r.ok || r.hasCode) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    const form = $('#ref-apply-form');
    const state = $('#ref-apply-state');
    if (r.canApply) {
      if (form) form.hidden = false;
      if (state) state.hidden = true;
      return;
    }

    if (form) form.hidden = true;
    if (!state) return;
    state.hidden = false;

    if (r.status === 'pending') {
      state.setAttribute('data-state', 'pending');
      state.textContent =
        `Your application is with us${
          r.wantedCode ? ` — you asked for ${r.wantedCode}` : ''
        }. We will email you the moment it is approved, and your link will appear on this page.`;
      return;
    }

    // Declined. The reason is shown verbatim, because it was written to be
    // read by them, and the cooldown is stated as a date rather than left as a
    // button that silently refuses.
    state.setAttribute('data-state', 'declined');
    const when = r.retryAfter ? new Date(r.retryAfter) : null;
    const again =
      when && !Number.isNaN(when.getTime())
        ? ` You can apply again from ${when.toLocaleDateString()}.`
        : '';
    state.textContent = r.declineReason
      ? `Not this time — ${r.declineReason}${again}`
      : `We did not take this one up.${again}`;
  }

  {
    const send = $('#ref-apply-send');
    if (send) {
      send.addEventListener('click', async () => {
        const status = $('#ref-apply-status');
        const say = (text, stateName) => {
          if (!status) return;
          status.textContent = text || '';
          status.setAttribute('data-state', stateName || 'idle');
        };
        const name = ($('#ref-apply-name').value || '').trim();
        if (!name) {
          say('Put the name you want people to see.', 'error');
          return;
        }
        send.disabled = true;
        say('Sending…', 'busy');
        const res = await window.apex.referralRequestSubmit({
          displayName: name,
          wantedCode: ($('#ref-apply-code').value || '').trim(),
          audience: ($('#ref-apply-audience').value || '').trim(),
          message: ($('#ref-apply-message').value || '').trim(),
        });
        send.disabled = false;
        if (!res || !res.ok) {
          say((res && res.error) || 'Could not send that.', 'error');
          return;
        }
        say('', 'idle');
        showToast('Application sent — we will email you');
        // Re-read rather than assuming: the card now has to show the pending
        // state, and the server is the thing that knows it is pending.
        await refreshMyReferralRequest();
      });
    }
  }

  /** The partner's stream-overlay URL, before any style options are added. */
  let myOverlayUrl = '';

  /**
   * Rebuild the overlay URL from the chosen style.
   *
   * The style is a raw query string from the dropdown's values, appended
   * whole. Keeping the option strings as the actual query means the list can
   * grow without this function learning anything about what the options mean.
   */
  function renderOverlayUrl() {
    const field = $('#ref-overlay-url');
    if (!field) return;
    const style = $('#ref-overlay-style');
    const q = (style && style.value) || '';
    field.value = myOverlayUrl ? (q ? `${myOverlayUrl}?${q}` : myOverlayUrl) : '';
  }

  {
    const copy = $('#ref-copy');
    if (copy) {
      copy.addEventListener('click', async () => {
        const url = $('#ref-url');
        await window.apex.copy((url && url.value) || '');
        showToast('Your referral link is copied');
      });
    }
    const style = $('#ref-overlay-style');
    if (style) style.addEventListener('change', renderOverlayUrl);

    const overlayCopy = $('#ref-overlay-copy');
    if (overlayCopy) {
      overlayCopy.addEventListener('click', async () => {
        const field = $('#ref-overlay-url');
        await window.apex.copy((field && field.value) || '');
        showToast('Overlay link copied — add it in OBS as a Browser Source');
      });
    }

    // Opens in the real browser, not a panel window: the point is to see it
    // rendered the way OBS will, and OBS is a browser.
    const preview = $('#ref-overlay-preview');
    if (preview) {
      preview.addEventListener('click', () => {
        const field = $('#ref-overlay-url');
        const value = (field && field.value) || '';
        if (value) window.apex.openInBrowser(value);
      });
    }
  }

  /** Reload just the Free access card, after issuing or revoking. */
  async function refreshFreeAccess() {
    const res = await window.apex.admin.freeAccess();
    const fail = adminFailure(res);
    if (!fail) renderFreeAccess(res && res.ok ? res.data : null);
    markAdminCard('#adm-codes-empty', fail, '#adm-codes-list');
  }

  /*
   * The League codes card: every code and what became of it.
   *
   * This used to also list the comped accounts. It no longer does — that list
   * said less than the roster does (no email, no last-active) and disagreed
   * with it the moment either changed. Access is set on the driver's own row;
   * this card is only about codes, which exist for people who have no account
   * to find in the roster yet.
   */
  function renderFreeAccess(data) {
    const codes = Array.isArray(data && data.codes) ? data.codes : [];
    const codeList = $('#adm-codes-list');
    const codeEmpty = $('#adm-codes-empty');
    if (codeList) {
      codeList.textContent = '';
      for (const c of codes) codeList.append(buildCodeRow(c));
    }
    if (codeEmpty) codeEmpty.hidden = codes.length > 0;
  }

  /** One issued code: the code, who it was cut for, and what became of it. */
  function buildCodeRow(row) {
    const li = document.createElement('li');
    li.className = 'admin-row';

    const who = document.createElement('div');
    who.className = 'admin-row__who';
    const code = document.createElement('span');
    code.className = 'admin-row__name';
    code.textContent = row.code || '—';
    who.append(code);
    if (row.note) {
      const note = document.createElement('span');
      note.className = 'admin-row__email';
      note.textContent = row.note;
      who.append(note);
    }

    const state = document.createElement('span');
    state.className = 'admin-row__last';
    if (row.revoked_at) {
      state.textContent = 'Revoked';
      state.setAttribute('data-never', 'true');
    } else if (row.redeemed_at) {
      state.textContent = `Used — ${row.redeemed_by_name || 'Driver'}`;
    } else {
      state.textContent = 'Unused';
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn btn--ghost btn--sm';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      await window.apex.copy(row.code || '');
      showToast('Code copied.');
    });

    li.append(who, state, copyBtn);
    return li;
  }

  /* ------------------------------ Billing -------------------------------- *
   *
   * Five questions, one RPC: how many ride free, how many are trying it, how
   * many pay, what that is worth a month, and how many leave. Everything is
   * computed server-side from each subscription's LIFETIME (see migration
   * 0008), so the charts can look backwards without the app having kept a
   * single snapshot.
   */

  /** Pence → "£4.99". Whole amounts lose the ".00" — £5 reads faster than £5.00. */
  function money(pence, currency) {
    const n = Number(pence) || 0;
    const code = (currency || 'gbp').toUpperCase();
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: code,
        minimumFractionDigits: n % 100 === 0 ? 0 : 2,
      }).format(n / 100);
    } catch {
      return `${(n / 100).toFixed(2)}`;
    }
  }

  /** How each bucket of the mix is labelled, in the order it is drawn. */
  const MIX_ROWS = [
    ['free', 'Free access'],
    ['trial', 'On trial'],
    ['paying', 'Paying'],
    ['past_due', 'Payment failed'],
    ['lapsed', 'Lapsed'],
    ['none', 'Never subscribed'],
  ];

  // Named for the section, not for "billing": renderBilling already belongs to
  // the Settings subscription card further down this file, and two function
  // declarations with one name in one scope do not collide loudly — the later
  // one simply wins and the earlier caller quietly gets the wrong renderer.
  function renderAdminBilling(data) {
    const d = data || {};
    const mix = d.mix || {};
    const cur = d.currency || 'gbp';
    const series = Array.isArray(d.series) ? d.series : [];

    const free = Number(mix.free) || 0;
    const trial = Number(mix.trial) || 0;
    const paying = Number(mix.paying) || 0;
    const total = Number(d.totalAccounts) || 0;

    setText('#adm-bill-free', numberOr(free));
    setText('#adm-bill-trial', numberOr(trial));
    setText('#adm-bill-paying', numberOr(paying));
    setText('#adm-bill-mrr', money(d.mrrPence, cur));
    setText('#adm-mrr-tile', money(d.mrrPence, cur));

    // The breakdown of WHY people are free is the number that decides whether
    // the comp list has quietly become the business model.
    const byReason = Array.isArray(d.freeByReason) ? d.freeByReason : [];
    setText(
      '#adm-bill-free-sub',
      byReason.map((r) => `${r.users} ${r.reason}`).join(' · '),
    );
    setText(
      '#adm-bill-paying-sub',
      total ? `${Math.round((paying / total) * 100)}% of ${total} accounts` : '',
    );
    const perHead = paying > 0 ? money(Math.round((Number(d.mrrPence) || 0) / paying), cur) : '';
    setText('#adm-bill-mrr-sub', perHead ? `${perHead} per paying driver` : 'No paying drivers yet');
    setText('#adm-mrr-tile-sub', paying ? `${paying} paying` : 'Nobody paying yet');

    renderMix(mix, total);
    renderMrrChart(series, cur);
    renderChurnChart(series);
  }

  /** The mix as proportional bars — the same idiom as version adoption. */
  function renderMix(mix, total) {
    const list = $('#adm-bill-mix');
    const empty = $('#adm-bill-mix-empty');
    if (!list) return;
    list.textContent = '';
    const rows = MIX_ROWS.map(([key, label]) => [label, Number(mix[key]) || 0]).filter(
      ([, n]) => n > 0,
    );
    if (!rows.length) {
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    // Scaled against the roster, not against the biggest bucket: these are
    // parts of a whole, and a "Paying: 2" bar running the full width of the
    // card would read as success rather than as two people.
    const peak = Math.max(total || 0, ...rows.map(([, n]) => n)) || 1;
    for (const [label, n] of rows) {
      const li = document.createElement('li');
      li.className = 'admin-bars__row';
      const name = document.createElement('span');
      name.className = 'admin-bars__label';
      name.textContent = label;
      const track = document.createElement('span');
      track.className = 'admin-bars__track';
      const fill = document.createElement('span');
      fill.className = 'admin-bars__fill';
      fill.style.width = `${Math.max(3, (n / peak) * 100)}%`;
      track.append(fill);
      const count = document.createElement('span');
      count.className = 'admin-bars__count';
      count.textContent = String(n);
      li.append(name, track, count);
      li.title = total ? `${label}: ${n} of ${total} accounts` : `${label}: ${n}`;
      list.append(li);
    }
  }

  /** "2026-08" → "Aug". Falls back to the raw key if it is ever malformed. */
  function monthLabel(key) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
    if (!m) return String(key || '');
    const date = new Date(Number(m[1]), Number(m[2]) - 1, 1);
    return date.toLocaleDateString(undefined, { month: 'short' });
  }

  /**
   * One month-series bar chart. Shared by revenue and churn because they are
   * the same shape: twelve columns, the tallest labelled, every one carrying
   * its own tooltip. `points` is [{ label, value, empty, title, display }].
   */
  function renderMonthChart(chartSel, emptySel, points) {
    const chart = $(chartSel);
    const empty = $(emptySel);
    if (!chart) return;
    chart.textContent = '';
    const real = points.filter((p) => !p.empty);
    if (!real.length) {
      chart.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    chart.hidden = false;
    if (empty) empty.hidden = true;
    const peak = real.reduce((m, p) => Math.max(m, p.value), 0);
    for (const p of points) {
      const isPeak = peak > 0 && !p.empty && p.value === peak;
      const col = document.createElement('div');
      col.className = 'weekbar';
      col.setAttribute('data-peak', String(isPeak));
      if (p.empty) col.setAttribute('data-empty', 'true');
      col.title = p.title;
      const track = document.createElement('div');
      track.className = 'weekbar__track';
      const fill = document.createElement('div');
      fill.className = 'weekbar__fill';
      fill.style.height = p.empty || peak <= 0 ? '4%' : `${Math.max(4, (p.value / peak) * 100)}%`;
      if (isPeak) {
        const cap = document.createElement('span');
        cap.className = 'weekbar__count';
        cap.textContent = p.display;
        fill.append(cap);
      }
      track.append(fill);
      const label = document.createElement('span');
      label.className = 'weekbar__day';
      label.textContent = p.label;
      col.append(track, label);
      chart.append(col);
    }
  }

  function renderMrrChart(series, cur) {
    renderMonthChart(
      '#adm-mrr-chart',
      '#adm-mrr-empty',
      series.map((s) => {
        const pence = Number(s.mrrPence) || 0;
        return {
          label: monthLabel(s.month),
          value: pence,
          // A month before anyone subscribed is not £0 of revenue, it is no
          // data — drawn flat and grey so the chart does not imply a business
          // that was earning nothing rather than one that did not exist.
          empty: pence === 0 && !Number(s.active),
          display: money(pence, cur),
          title: `${s.month} — ${money(pence, cur)} from ${s.active} subscriber${
            Number(s.active) === 1 ? '' : 's'
          }`,
        };
      }),
    );
    const foot = $('#adm-mrr-foot');
    if (foot) {
      // The one caveat worth printing: history starts when the paywall did.
      foot.textContent =
        'Live subscriptions only — trials count as £0 until they convert. History begins when billing went live.';
      foot.hidden = false;
    }
  }

  function renderChurnChart(series) {
    renderMonthChart(
      '#adm-churn-chart',
      '#adm-churn-empty',
      series.map((s) => {
        const rate = s.churnRate == null ? null : Number(s.churnRate);
        return {
          label: monthLabel(s.month),
          value: rate == null ? 0 : rate,
          empty: rate == null,
          display: `${rate == null ? '—' : rate}%`,
          title:
            rate == null
              ? `${s.month} — no subscribers to lose`
              : `${s.month} — ${s.churned} of ${s.activeStart} left (${rate}%)`,
        };
      }),
    );
    const foot = $('#adm-churn-foot');
    if (foot) {
      const lost = series.reduce((n, s) => n + (Number(s.churned) || 0), 0);
      const gained = series.reduce((n, s) => n + (Number(s.started) || 0), 0);
      foot.textContent = `${gained} started · ${lost} cancelled over 12 months. A month with no subscribers is left blank rather than shown as 0%.`;
      foot.hidden = false;
    }
  }

  /** Reload just the Billing section. */
  async function refreshAdminBilling() {
    const res = await window.apex.admin.billing();
    if (res && res.ok) renderAdminBilling(res.data);
  }

  async function refreshAdminFeedback() {
    const filter = $('#adm-fb-filter');
    const res = await window.apex.admin.feedback({ status: filter ? filter.value : '' });
    const fail = adminFailure(res);
    if (!fail) renderAdminFeedback(res && res.ok ? res.rows : []);
    markAdminCard('#adm-feedback-empty', fail, '#adm-feedback-list');
  }

  async function refreshAdminUsers() {
    const res = await window.apex.admin.users(adminUsersQuery());
    const fail = adminFailure(res);
    if (!fail) renderAdminUsers(res && res.ok ? res.rows : []);
    markAdminCard('#adm-users-empty', fail, '#adm-users-list');
  }

  {
    // Section nav. Everything is already loaded by loadAdmin(), so switching is
    // a pure show/hide — no spinner, no second round trip.
    for (const btn of document.querySelectorAll('#admin-seg button[data-adminpane]')) {
      btn.addEventListener('click', () => showAdminPane(btn.dataset.adminpane));
    }
    let startPane = 'overview';
    try {
      startPane = localStorage.getItem(ADMIN_PANE_KEY) || 'overview';
    } catch {
      /* storage disabled — start on Overview */
    }
    showAdminPane(startPane);

    const versionsMore = $('#adm-versions-more');
    if (versionsMore) {
      versionsMore.addEventListener('click', () => {
        versionsExpanded = !versionsExpanded;
        paintVersions();
      });
    }

    const refreshBtn = $('#admin-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => void loadAdmin());
    const filter = $('#adm-fb-filter');
    if (filter) filter.addEventListener('change', () => void refreshAdminFeedback());

    // Free access: cut N codes with one shared note. The fresh codes go
    // straight onto the clipboard AND into the card — a code that has to be
    // retyped out of a screenshot is a code with a typo in it.
    const issueBtn = $('#adm-code-issue');
    if (issueBtn) {
      issueBtn.addEventListener('click', async () => {
        const countInput = $('#adm-code-count');
        const noteInput = $('#adm-code-note');
        const count = Math.max(1, Math.min(50, Math.round(Number(countInput?.value) || 1)));
        const note = noteInput ? noteInput.value.trim() : '';
        issueBtn.disabled = true;
        try {
          const res = await window.apex.admin.issueCodes({ count, note });
          if (!res || !res.ok || !Array.isArray(res.codes) || !res.codes.length) {
            showToast((res && res.error) || 'Could not issue codes.');
            return;
          }
          const out = $('#adm-code-out');
          if (out) {
            out.textContent = `New code${res.codes.length === 1 ? '' : 's'}: ${res.codes.join('   ')}`;
            out.hidden = false;
          }
          await window.apex.copy(res.codes.join('\n'));
          showToast(
            res.codes.length === 1 ? 'Code copied to clipboard.' : `${res.codes.length} codes copied.`,
          );
          if (noteInput) noteInput.value = '';
          await refreshFreeAccess();
        } finally {
          issueBtn.disabled = false;
        }
      });
    }

    const sort = $('#adm-users-sort');
    if (sort) sort.addEventListener('change', () => void refreshAdminUsers());

    // A view over the rows already loaded — no round trip.
    const cancelFilter = $('#adm-cancel-filter');
    if (cancelFilter) {
      cancelFilter.addEventListener('change', () => renderAdminCancellations(adminCancellations));
    }

    // Typing a search hits the league, so wait for the typist to stop first —
    // an eight-letter name should be one query, not eight.
    const search = $('#adm-users-search');
    if (search) {
      let debounce = null;
      search.addEventListener('input', () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void refreshAdminUsers(), 250);
      });
    }
  }

  // The admin flag can change with the account, so re-check on sign-in/out too.
  void revealAdminTab();
  window.apex.auth.onChange(() => void revealAdminTab());

  // --- Tab router ----------------------------------------------------------
  /*
   * The shell's sections over one document: each view is a [data-view] section
   * and only the active one is displayed. No routing library and no page loads
   * — a reload would drop the WebSocket status feed and make the panel flash
   * black between tabs.
   *
   * The chosen tab is remembered, because the tab someone lives in says what
   * they use the app for: a streamer setting up sits in Overlays, and being
   * dropped back on Dashboard every launch would be a small daily annoyance.
   *
   * The nav moved from a top bar to a side rail in v0.91, and this router did
   * not change: it finds its buttons with `.tab[data-tab]`, and the rail items
   * kept both. The one thing that DID change is Settings. In the top bar it had
   * no room for a tab of its own and made do with a gear that toggled back to
   * whichever tab you came from; the rail has the room, so Settings is now an
   * ordinary destination and that toggle is gone.
   */

  // Per sim: an iRacing driver who lives in Overlays and an LMU one who lives
  // in Setups are often the same person. LMU keeps the original key.
  const TAB_STORAGE_KEY = IS_LMU ? 'apex.panel.tab' : `apex.panel.tab.${SIM}`;
  const views = Array.from(document.querySelectorAll('[data-view]'));
  const tabButtons = Array.from(document.querySelectorAll('.tab[data-tab]'));

  /** Whether an element is tagged for other sims only (`data-sims`, hub.css). */
  function simHides(el) {
    const tagged = el && el.closest('[data-sims]');
    return !!tagged && !tagged.dataset.sims.split(/\s+/).includes(SIM);
  }

  /** A view this sim does not have — its tab or the view itself is sim-tagged. */
  function viewHiddenForSim(name) {
    const tab = tabButtons.find((t) => t.dataset.tab === name);
    const view = views.find((v) => v.dataset.view === name);
    return simHides(tab) || simHides(view);
  }

  /**
   * The Fuel tab is a beta-channel feature for now — it reached stable ahead
   * of schedule in v0.77.0 and was pulled back in v0.77.1. Visible to anyone
   * following beta (channel set to beta, or running a beta build), exactly the
   * `followingBeta` signal the Updates card uses. If it disappears from under
   * someone mid-visit, they land on Dashboard rather than a blank view.
   */
  /**
   * The Peripherals tab is beta-only again from 1.3.28 (Carl, 2026-12-18).
   * Main's services refuse off beta too (peripheralsOnThisChannel), so
   * hiding the tab is not the only guard.
   */
  // Beta-only, except that an offered full-screen dash (dash-panel.js sets
  // apexDashAvailable: a registered hardware dash counts on any channel) also
  // shows it, with only the Wheel screens page (peripherals-panel.js screensOnly).
  function applyPeripheralsTabVisibility() {
    const dash = !!window.apexDashAvailable;
    const tab = tabButtons.find((t) => t.dataset.tab === 'peripherals');
    if (tab) tab.hidden = !(followingBeta || dash);
    window.dispatchEvent(new CustomEvent('apex:peripherals-mode', { detail: { screensOnly: !followingBeta && dash } }));
    if (!followingBeta && !dash) {
      const v = views.find((x) => x.dataset.view === 'peripherals');
      if (v && v.getAttribute('data-active') === 'true') showView('dashboard');
    }
  }
  window.apexApplyPeripheralsTab = applyPeripheralsTabVisibility;

  function applyFuelTabVisibility() {
    const tab = tabButtons.find((t) => t.dataset.tab === 'fuel');
    if (tab) tab.hidden = !followingBeta;
    if (!followingBeta) {
      const fuelView = views.find((v) => v.dataset.view === 'fuel');
      if (fuelView && fuelView.getAttribute('data-active') === 'true') showView('dashboard');
    }
  }

  /*
   * The Practice tab (with the Engineer tab's live practice coach switches)
   * sat behind this same `followingBeta` gate until stable 1.3.27 (Carl,
   * 2026-12-17). It is simply visible now — its markup no longer carries
   * `hidden`, and its sims are its `data-sims` (LMU and RaceRoom) — so there
   * is no applyPracticeTabVisibility any more. Fuel deliberately stays gated.
   * (The Wheel force-feedback tab was removed outright in 1.3.33.)
   */

  /* ---- Race / Training mode ---------------------------------------------
   *
   * The segmented control in the top bar shipped DISABLED and `data-mode` was
   * read by nothing: it was a placeholder for a training module that did not
   * exist. Ghost HUD is the first thing to land in it, so the toggle is now
   * real.
   *
   * On every channel since stable 1.3.27 (beta-only from 1.3.8-beta.1). The
   * Training tab shows while Training mode is selected; the switch itself and
   * the tab are tagged `data-sims="lmu r3e"`, so a sim without training
   * (iRacing) never shows either.
   *
   * Deliberately NOT built here: the lap database and audio markers the
   * original markup comment promised. Those are the rest of Phase 5 of
   * docs/STINT-REVIEW-PLAN.md and should not ride along with a first beta of
   * one HUD.
   *
   * The mode is MAIN's (settings.trainingMode): main decides whether the
   * training layer's window exists, so it has to know. localStorage only
   * paints the switch before the settings arrive; adoptTrainingMode then
   * takes main's answer.
   */
  const MODE_STORAGE_KEY = 'apex.panel.mode';
  /** Set once the localStorage mode has been handed to main (adoptTrainingMode). */
  const MODE_HANDOFF_KEY = 'apex.panel.mode.main';
  let panelMode = 'race';
  /** settings.trainingMode as main last said it; null until it has. */
  let mainTrainingMode = null;

  /** Paint the segmented control. Separated so the gate can reset the mode
   *  without calling setMode and recursing back into itself. */
  function paintMode() {
    for (const b of document.querySelectorAll('#mode-seg button[data-mode]')) {
      b.setAttribute('data-active', String(b.dataset.mode === panelMode));
    }
    // The status bar names the mode too; its Race text is the markup's own.
    const foot = document.querySelector('.foot__mode');
    if (foot) {
      foot.textContent = panelMode === 'training' ? 'TRAINING MODE · practice only' : 'RACE MODE · lightweight';
    }
  }

  function applyTrainingVisibility() {
    const on = panelMode === 'training';
    const tab = tabButtons.find((t) => t.dataset.tab === 'training');
    if (tab) tab.hidden = !on;
    if (!on) {
      const view = views.find((v) => v.dataset.view === 'training');
      if (view && view.getAttribute('data-active') === 'true') showView('dashboard');
    }
  }

  function setMode(next) {
    const target = next === 'training' ? 'training' : 'race';
    const changed = target !== panelMode;
    panelMode = target;
    paintMode();
    try { localStorage.setItem(MODE_STORAGE_KEY, target); } catch { }
    applyTrainingVisibility();
    // Main owns the mode: it builds or drops the training layer on this.
    // Only on a change — pressing the lit button again just re-opens the tab.
    if (changed) {
      mainTrainingMode = target === 'training';
      void window.apex.updateSettings({ trainingMode: mainTrainingMode });
    }
    // Choosing the mode is the whole gesture — land on the tab it opens
    // rather than making the driver find it.
    if (target === 'training') showView('training');
  }

  /**
   * Take main's mode. Called with every settings render, so a change made
   * elsewhere — or simply main's answer arriving after the localStorage paint —
   * lands on the switch.
   */
  function adoptTrainingMode(settings) {
    if (settings && typeof settings.trainingMode === 'boolean') {
      mainTrainingMode = settings.trainingMode;
      // Once: before main owned the mode it lived only in localStorage, and a
      // driver who left the panel in Training should still be in it after the
      // update. Hand that choice to main instead of taking main's default.
      let handedOff = true;
      try {
        handedOff = localStorage.getItem(MODE_HANDOFF_KEY) === '1';
        if (!handedOff) localStorage.setItem(MODE_HANDOFF_KEY, '1');
      } catch { }
      if (!handedOff && panelMode === 'training' && !mainTrainingMode) {
        mainTrainingMode = true;
        void window.apex.updateSettings({ trainingMode: true });
      }
    }
    if (mainTrainingMode === null) return;
    const target = mainTrainingMode ? 'training' : 'race';
    if (target === panelMode) return;
    panelMode = target;
    paintMode();
    try { localStorage.setItem(MODE_STORAGE_KEY, target); } catch { }
    applyTrainingVisibility();
  }

  /** Training-layer copy for the status line, by the gate's reason. */
  const TRAINING_SESSION_NAMES = { qualifying: 'qualifying', race: 'a race', warmup: 'warm-up' };

  /**
   * The Training tab's status line and its Edit button, from main's status
   * push (`status.training` — trainingStatusForUi in main.js).
   */
  function renderTrainingStatus(status) {
    const t = status && status.training;
    if (!t || !trainingStatusEl) return;
    let text;
    switch (t.reason) {
      case 'live':
        text = t.windowOpen
          ? `Live — on screen in this ${t.sessionType === 'testday' ? 'test day' : 'practice session'}.`
          : 'Live in this session, but no training overlay is switched on. Turn one on below.';
        break;
      case 'race-mode':
        text = 'Off — Race mode is selected.';
        break;
      case 'stopped':
        text = 'Off — the overlays are stopped. Press Start on the Dashboard.';
        break;
      case 'session':
        text = `Off in ${TRAINING_SESSION_NAMES[t.sessionType] || 'this session'}. Training overlays run in practice and test days only.`;
        break;
      case 'no-session':
        text = 'Waiting for the sim. Training overlays come up when you join a practice session or a test day.';
        break;
      default:
        // 'channel' (trainingGate's historic 'beta' reason): since 1.3.27 that
        // means a sim without training, not the update channel.
        text = 'Training is not available in this sim.';
    }
    trainingStatusEl.textContent = text;
    trainingStatusEl.setAttribute('data-live', String(!!t.windowOpen));
    if (trainingGpuNote) trainingGpuNote.hidden = !t.softwareCompositing;
    if (trainingEditBtn) {
      trainingEditBtn.disabled = !t.windowOpen;
      trainingEditBtn.textContent = t.editing ? 'Finish editing' : 'Edit training layout';
      trainingEditBtn.setAttribute('data-active', String(!!t.editing));
    }
  }

  if (trainingEditBtn) {
    trainingEditBtn.addEventListener('click', async () => {
      const editing = !!(lastStatus.training && lastStatus.training.editing);
      const status = editing
        ? await window.apex.trainingEditStop()
        : await window.apex.trainingEditStart();
      renderStatus(status);
    });
  }

  /** Training ▸ Chase (training-reference.js): mount once, refresh after. */
  let trainingChaseMounted = false;
  function showTrainingChase() {
    const api = window.apexTrainingRef;
    const el = document.querySelector('[data-training-chase]');
    if (!api || !el) return;
    if (trainingChaseMounted) {
      api.refresh();
      return;
    }
    trainingChaseMounted = true;
    api.mount(el);
  }

  for (const b of document.querySelectorAll('#mode-seg button[data-mode]')) {
    b.addEventListener('click', () => setMode(b.dataset.mode));
  }
  // Restore the stored mode now and paint it; main's answer (adoptTrainingMode)
  // overrides it when the settings arrive.
  try {
    const saved = localStorage.getItem(MODE_STORAGE_KEY);
    if (saved === 'training') panelMode = 'training';
  } catch { }
  paintMode();
  applyTrainingVisibility();

  /*
   * The Team tab used to sit behind the same `followingBeta` gate as Fuel
   * above, because its endgame is multi-machine and none of those failure
   * modes reproduce solo. It came off that gate in v0.96.0 after the beta
   * channel had run it through real endurance races, so there is no
   * applyTeamTabVisibility() any more — the tab is simply visible, and its
   * markup no longer carries `hidden`. Fuel deliberately stays gated.
   */

  /* ---- Usage counters ----------------------------------------------------
   *
   * The panel's half of the analytics in migration 0022. Two rules:
   *
   *   1. it is one line at the call site, because instrumentation that takes
   *      more than that stops being added;
   *   2. it can never throw. `window.apex.usage` is absent in the screenshot
   *      harness (__shot-stub.js) and in any browser the panel is opened in
   *      for design work, and a missing counter must not take the tab router
   *      down with it.
   *
   * Slugs come from feature-catalog.js — see the note there about never
   * renaming one.
   */
  const CATALOG = window.APEX_FEATURE_CATALOG || null;

  function noteUsage(slug, opts) {
    try {
      window.apex?.usage?.feature(slug, opts);
    } catch {
      /* counters are never load-bearing */
    }
  }

  /** The tab currently on screen, and when it arrived, for the dwell count. */
  let usageTab = null;
  let usageTabAt = 0;
  /** The last tab showView() settled on — re-armed when the window comes back. */
  let lastShownView = null;

  /** Start the clock on a tab, counting the arrival. */
  function startUsageTab(name) {
    usageTab = name;
    usageTabAt = Date.now();
  }

  /**
   * Credit the tab being left with the seconds it was on screen.
   *
   * Dwell is what separates a tab someone LIVES in from one they land on by
   * accident, and arrivals alone cannot tell those apart — Dashboard wins on
   * arrivals simply by being where the app opens.
   *
   * Anything over an hour is dropped rather than clamped: a panel left open
   * overnight is not an hour of use, and one such row would dominate the
   * average for every honest one.
   */
  function closeUsageTab() {
    if (!usageTab || !usageTabAt) return;
    const seconds = Math.round((Date.now() - usageTabAt) / 1000);
    if (seconds > 0 && seconds <= 3600) {
      noteUsage(CATALOG ? CATALOG.tabSlug(usageTab) : `tab:${usageTab}`, {
        uses: 0,
        seconds,
      });
    }
    usageTab = null;
    usageTabAt = 0;
  }

  // A panel that is closed, minimised or simply left is the same thing to the
  // dwell count: stop the clock. Without this, quitting on the Review tab
  // credits it with every second until the process dies.
  window.addEventListener('pagehide', closeUsageTab);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') closeUsageTab();
    else if (usageTab === null && lastShownView) startUsageTab(lastShownView);
  });

  function showView(name) {
    // Each sim has its own Leaderboard tab and only one is on the rail at a
    // time. A remembered tab, a tour link or a checklist row that names the
    // other sim's board lands on this sim's instead of on a hidden view.
    if (isBoardTab(name)) name = BOARD_TAB_FOR_SIM[activeSim()] || 'leaderboard';
    // A tab this sim does not have is as good as unknown: a remembered or
    // tour-driven visit to Setups in iRacing mode lands on Dashboard.
    const known = views.some((v) => v.dataset.view === name) && !viewHiddenForSim(name);
    const target = known ? name : 'dashboard';
    // Leaving Settings while the partner's skin designer has unsaved changes:
    // ask first (skin-designer.js leave), and finish this tab change only if
    // they agree to drop them.
    if (target !== 'settings' && window.ApexSkinDesigner?.isOpen?.()) {
      if (!window.ApexSkinDesigner.leave(() => showView(name))) return;
    }
    // Before anything moves: the tab being left is owed its seconds.
    closeUsageTab();
    noteUsage(CATALOG ? CATALOG.tabSlug(target) : `tab:${target}`);
    startUsageTab(target);
    lastShownView = target;
    for (const view of views) {
      view.setAttribute('data-active', String(view.dataset.view === target));
    }
    for (const tab of tabButtons) {
      tab.setAttribute('data-active', String(tab.dataset.tab === target));
    }
    // Each view scrolls from its own top; carrying the previous view's scroll
    // position over lands you halfway down an unrelated page.
    const content = $('#content');
    if (content) content.scrollTop = 0;
    // Laps land while the driver is in the sim, not while they are looking at
    // this window, so the cards are refreshed on arrival rather than on a timer.
    if (target === 'dashboard') {
      refreshWeek();
      refreshPace();
      // Recent sessions and the date line (dashboard-panel.js).
      window.apexDashboard?.shown();
      // The checklist ticks itself off live app state, and most of what it
      // reads changes on OTHER tabs — a binding captured in Settings, a voice
      // downloaded on Engineer. Re-reading on arrival is what keeps a row from
      // still nagging about something the driver just finished.
      window.APEX_ONBOARDING?.shown();
    }
    if (target === 'leaderboard') {
      refreshPace();
      lmuBoard.refreshFilters();
    }
    // Overlays opens on its gallery and fetches the widget pictures; leaving it
    // closes any widget page, so its live preview stops talking to the server.
    if (overlayGallery) {
      if (target === 'overlays') void overlayGallery.shown();
      else overlayGallery.left();
    }
    // The Training tab the same way: back on its gallery, preview dropped on leaving.
    if (trainingGallery) {
      if (target === 'training') void trainingGallery.shown();
      else trainingGallery.left();
    }
    // Streamers: the chat preview connects only while the tab is on screen.
    renderStreamPreview();
    if (target === 'iracingboard') iracingBoard.refreshFilters();
    if (target === 'r3eboard') r3eBoard.refreshFilters();
    if (target === 'admin') {
      void loadAdmin();
    }
    if (target === 'schedule') window.apexSchedule?.shown();
    // The microphone list is scanned on the first visit (a PowerShell child,
    // so never at launch for drivers who never open the tab).
    if (target === 'engineer') window.apexEngineer?.shown();
    // Training ▸ Chase: mounted on first visit, re-read on each one after — the
    // board moves while the driver is in the sim, not while they are here.
    if (target === 'training') showTrainingChase();
    // The daily countdown ticks once a second, so it starts when the tab opens
    // and stops the moment it does not — in both directions, which is why this
    // is not inside the branch above.
    window.apexSchedule?.sync();
    // The bot's lists live in main; re-ask on entry so another window's edits
    // (or a fresh install's defaults) are never stale here. First visit also
    // offers the walkthrough (same manners as the Setups guide).
    if (target === 'streamers') {
      void refreshStreamBot();
      window.APEX_STREAMER_GUIDE?.maybeAutoOpen();
    } else {
      window.APEX_STREAMER_GUIDE?.cancelAutoOpen();
    }
    // Plan state changes out-of-app (in the browser, on Stripe's pages), so
    // the card re-asks whenever Settings comes back into view. The partner
    // referral card rides along for the same reason: a code issued while the
    // app was open should turn up without a restart.
    if (target === 'settings') {
      void refreshBilling();
      void refreshMyReferral();
      // And the application card beside it, for the same reason in reverse: an
      // approval decided while the app was open should replace the form with
      // the link without a restart.
      void refreshMyReferralRequest();
    }
    // The setup editor is the one tab with a poll loop (and an animation
    // frame), and this is where its zero-cost-when-hidden rule is enforced:
    // shown() starts everything, hidden() stops everything, and the router is
    // the single owner of which view is active. Optional-chained because the
    // editor lives in setup-editor.js, loaded after this file.
    if (target === 'setups') window.apexSetup?.shown();
    else window.apexSetup?.hidden();
    // Same zero-cost-when-hidden contract for the Team tab: shown() subscribes
    // main's 1 Hz snapshot pusher, hidden() stops it. Optional-chained because
    // team-panel.js loads after this file.
    if (target === 'team') {
      window.apexTeam?.shown();
      // First visit gets the page's own walkthrough — same manners as the
      // Setups and Streamers guides. It matters more here than on either:
      // anyone who did the first-run tour before the board existed will never
      // be offered the Team tour again, so this is their one introduction.
      window.APEX_TEAM_GUIDE?.maybeAutoOpen();
    } else {
      window.apexTeam?.hidden();
      window.APEX_TEAM_GUIDE?.cancelAutoOpen();
    }
    // The Review tab, same contract again: the reviewer loads the lap files on
    // arrival and does nothing at all while it is hidden. It is the one tab
    // whose content can change without the app doing anything — a session
    // driven since the last visit is simply on disk — so shown() is where the
    // list is re-read, not a timer.
    if (target === 'review') {
      window.apexReview?.shown();
      // And its own first-visit walkthrough, same manners as the Setups,
      // Streamers and Team guides. It matters here for the same reason it
      // does on Team: anyone who walked the first-run tour before this tab
      // existed will never be offered the Review tour again.
      window.APEX_REVIEW_GUIDE?.maybeAutoOpen();
    } else {
      window.apexReview?.hidden();
      window.APEX_REVIEW_GUIDE?.cancelAutoOpen();
    }
    // The Practice tab (docs/PRACTICE-REVIEW-PLAN.md), same contract: arriving
    // re-reads the practice sessions and opens a review that is waiting;
    // leaving drops the lap view's listeners.
    if (target === 'practice') window.apexPractice?.shown();
    else window.apexPractice?.hidden();
    // The Stats tab (iRacing ratings, stats-panel.js), same contract: arriving
    // re-reads the race copies and the ratings log; nothing runs while hidden.
    if (target === 'stats') window.apexStats?.shown();
    else window.apexStats?.hidden();
    // The VR tab's walkthrough. Most of what makes VR "not work" happens in
    // Steam and the headset, where nothing on the page can point, so the
    // first visit gets the preconditions before anything else.
    if (target === 'vr') {
      window.APEX_VR_GUIDE?.maybeAutoOpen();
    } else {
      window.APEX_VR_GUIDE?.cancelAutoOpen();
    }
    // The VR gallery, like the Overlays one: arriving goes back to the
    // gallery and fetches the pictures; leaving drops the live preview.
    if (vrGallery) {
      if (target === 'vr') void vrGallery.shown();
      else vrGallery.left();
    }
    // Same for the Peripherals tab (peripherals-panel.js loads after this file).
    if (target === 'peripherals') window.apexPeripherals?.shown();
    else window.apexPeripherals?.hidden();
    try {
      localStorage.setItem(TAB_STORAGE_KEY, target);
    } catch {
      /* storage disabled — the tab just won't persist */
    }
  }

  for (const tab of tabButtons) {
    tab.addEventListener('click', () => showView(tab.dataset.tab));
  }

  /* ---- the sim chip: switch between LMU, RaceRoom and (beta) iRacing ----
   *
   * The chip names the active sim (its labels are markup, shown by the
   * per-sim CSS rule); this only drives its menu. Picking the other sim hands
   * over to main, which saves it, restarts the telemetry server on that sim's
   * provider and reloads this page with the new ?sim= — so nothing here has to
   * un-paint one sim's panel into the other's.
   */
  const simChip = $('#sim-chip');
  const simMenu = $('#sim-menu');
  const simRemember = $('#sim-remember');
  const simNote = $('#sim-menu-note');

  function placeSimMenu() {
    if (!simChip || !simMenu) return;
    const r = simChip.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - simMenu.offsetWidth - 8));
    simMenu.style.left = `${left}px`;
    simMenu.style.top = `${r.bottom + 6}px`;
  }

  function closeSimMenu() {
    if (!simMenu || simMenu.hidden) return;
    simMenu.hidden = true;
    simChip?.setAttribute('aria-expanded', 'false');
  }

  async function openSimMenu() {
    if (!simMenu || !simChip) return;
    for (const opt of simMenu.querySelectorAll('[data-sim-pick]')) {
      opt.setAttribute('aria-checked', String(opt.dataset.simPick === SIM));
      opt.disabled = false;
    }
    if (simNote) simNote.hidden = true;
    simMenu.hidden = false;
    simChip.setAttribute('aria-expanded', 'true');
    placeSimMenu();
    try {
      const s = await window.apex.getSim();
      if (simRemember && s) simRemember.checked = !!s.remember;
      // Only the sims main offers (iRacing on the beta channel only; its row
      // ships hidden). The one in use always stays.
      if (s && Array.isArray(s.sims)) {
        for (const opt of simMenu.querySelectorAll('[data-sim-pick]')) {
          opt.hidden = !s.sims.includes(opt.dataset.simPick) && opt.dataset.simPick !== SIM;
        }
        placeSimMenu();
      }
    } catch {
      /* the box keeps its last state */
    }
  }

  if (simChip && simMenu) {
    simChip.addEventListener('click', (evt) => {
      evt.stopPropagation();
      if (simMenu.hidden) void openSimMenu();
      else closeSimMenu();
    });
    simMenu.addEventListener('click', (evt) => evt.stopPropagation());
    document.addEventListener('click', closeSimMenu);
    document.addEventListener('keydown', (evt) => {
      if (evt.key === 'Escape') closeSimMenu();
    });
    window.addEventListener('resize', closeSimMenu);

    for (const opt of simMenu.querySelectorAll('[data-sim-pick]')) {
      opt.addEventListener('click', async () => {
        const pick = opt.dataset.simPick;
        if (pick === SIM) {
          closeSimMenu();
          return;
        }
        for (const o of simMenu.querySelectorAll('[data-sim-pick]')) o.disabled = true;
        if (simNote) {
          simNote.textContent = `Switching to ${SIMS_API ? SIMS_API.label(pick) : pick === 'iracing' ? 'iRacing' : 'Le Mans Ultimate'}…`;
          simNote.hidden = false;
        }
        // On success main reloads this page; anything else is said here.
        const res = await window.apex.chooseSim(pick).catch(() => null);
        if (!res || res.ok === false) {
          for (const o of simMenu.querySelectorAll('[data-sim-pick]')) o.disabled = false;
          if (simNote) simNote.textContent = (res && res.error) || 'Could not switch sims.';
        }
      });
    }

    if (simRemember) {
      simRemember.addEventListener('change', () => {
        // Same sim, so main saves the box and reloads nothing.
        void window.apex.chooseSim(SIM, { remember: simRemember.checked });
      });
    }
  }

  /* ---- the rail: tooltips, then collapse ---------------------------------
   *
   * A collapsed rail is icons only, and an icon you cannot identify is exactly
   * the bug the old top bar shipped: at its narrowest it became nine unnamed
   * glyphs with no way to find out what they were. So every rail item carries
   * its own name, and the name is COPIED from the label rather than written
   * twice in the markup — duplicated strings drift, and a tooltip that
   * disagrees with the menu is worse than no tooltip.
   *
   * `data-tip` draws the hover chip (CSS, hover-only, nothing on the hot path)
   * and `aria-label` is what a screen reader reads once the label is display:
   * none. Both are set here, from one source, for both states.
   */
  const rail = $('#rail');
  const railToggle = $('#rail-toggle');

  for (const el of document.querySelectorAll('.rail .tab, .rail__collapse')) {
    const label = el.querySelector('.tab__label');
    const text = label && label.textContent ? label.textContent.trim() : '';
    if (!text) continue;
    el.setAttribute('data-tip', text);
    el.setAttribute('aria-label', text);
  }

  /*
   * Collapse is remembered per install: someone who puts the rail away wants it
   * away tomorrow too. Below 1100px the CSS shuts the rail regardless of this
   * value and hides the toggle — the preference is kept, not overwritten, so
   * widening the window restores whatever the driver actually chose.
   */
  const RAIL_STORAGE_KEY = 'apex.panel.railCollapsed';

  function applyRail(collapsed) {
    if (!rail) return;
    rail.setAttribute('data-collapsed', String(!!collapsed));
    if (railToggle) railToggle.setAttribute('aria-expanded', String(!collapsed));
  }

  let railCollapsed = false;
  try {
    railCollapsed = localStorage.getItem(RAIL_STORAGE_KEY) === 'true';
  } catch {
    /* storage disabled — the rail just opens expanded every launch */
  }
  applyRail(railCollapsed);

  if (railToggle) {
    railToggle.addEventListener('click', () => {
      railCollapsed = !railCollapsed;
      applyRail(railCollapsed);
      try {
        localStorage.setItem(RAIL_STORAGE_KEY, String(railCollapsed));
      } catch {
        /* storage disabled — it just won't persist */
      }
    });
  }

  let restored = 'dashboard';
  try {
    restored = localStorage.getItem(TAB_STORAGE_KEY) || 'dashboard';
    // The Race log tab folded into Review on 2026-10-19.
    if (restored === 'racelog') restored = 'review';
  } catch {
    /* storage disabled */
  }
  showView(restored);

  // When the sim changes, the lap views follow it: the Dashboard's week and
  // pace are re-read for the new sim, and a Leaderboard tab that is open moves
  // to the new sim's board rather than staying on one the rail just hid.
  if (typeof MutationObserver === 'function' && document.documentElement) {
    let shownSim = activeSim();
    new MutationObserver(() => {
      const sim = activeSim();
      if (sim === shownSim) return;
      shownSim = sim;
      if (lastShownView === 'dashboard') {
        refreshWeek();
        refreshPace();
        window.apexDashboard?.shown();
      } else if (isBoardTab(lastShownView)) {
        showView(BOARD_TAB_FOR_SIM[sim] || 'leaderboard');
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-sim'] });
  }

  // --- Subscription (the Settings card) ------------------------------------
  /*
   * Read-only standing plus one button: everything that actually changes the
   * subscription (cancel, card, invoices) is Stripe's Customer Portal in the
   * system browser. The card hides while signed out — there is no plan to show.
   */

  const subCard = $('#sub-card');
  const subPlanStatus = $('#sub-plan-status');
  const subHint = $('#sub-hint');
  const subDesc = $('#sub-desc');
  const subManageBtn = $('#sub-manage-btn');

  /** Whether anyone is signed in, per the last auth push — decides the card. */
  let authSignedIn = false;
  /** The signed-in email, for the delete-account sheet's subtitle. */
  let lastUserEmail = '';

  function shortDate(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime())
      ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
      : '';
  }

  function renderBilling(b) {
    // Before any early return: the banner lives outside the card, and a driver
    // signing out must not leave a stale "pay by the 4th" bar on screen.
    renderOverdueBanner(b);
    // Also before any early return: signing out (b = null) must take the beta
    // tester's channel picker away with the rest of the account.
    betaTesterAccount = !!(authSignedIn && b && b.source === 'free' && b.freeReason === 'beta');
    applyUpdatesCardVisibility();
    if (!subCard) return;
    subCard.hidden = !authSignedIn || !b;
    if (subCard.hidden) return;
    // The price and the trial mean nothing to an account that never pays.
    if (subDesc) subDesc.hidden = b.source === 'free';
    let status = 'Not subscribed';
    let hint = 'Subscribe from the account screen to use the app.';
    if (b.source === 'free') {
      status = 'Free access';
      hint =
        {
          beta: 'Beta tester — thank you for driving the rough builds.',
          staff: 'Team account — free access, no billing.',
          friend: 'Guest of the team — free access, no billing.',
        }[b.freeReason] ||
        'League member — free while you race with Apex & Chill.';
    } else if (b.status === 'trialing') {
      status = `Free trial — ends ${shortDate(b.trialEnd) || 'soon'}`;
      hint = 'Then £4.99/month. Cancel any time under Manage subscription.';
    } else if (b.status === 'active') {
      status = b.cancelAtPeriodEnd
        ? `Active — ends ${shortDate(b.currentPeriodEnd) || 'at period end'}`
        : `Active — renews ${shortDate(b.currentPeriodEnd) || 'monthly'}`;
      hint = b.cancelAtPeriodEnd
        ? 'Cancellation booked; access runs to the end of the paid period.'
        : '£4.99/month. Manage the card, see invoices or cancel any time.';
    } else if (b.status === 'past_due') {
      const owed = money(b.amountDuePence);
      status = owed ? `Payment overdue — ${owed}` : 'Payment overdue';
      hint = b.lockoutAt
        ? `The charge failed. Pay by ${longDate(b.lockoutAt)} to keep access.`
        : 'The last charge failed — update your card under Manage subscription to keep access.';
    }
    if (subPlanStatus) subPlanStatus.textContent = status;
    if (subHint) subHint.textContent = hint;
    // No Stripe customer means nothing for the portal to show (league comps
    // that never started a trial) — the button would only 404 at them.
    if (subManageBtn) subManageBtn.hidden = !b.hasCustomer;
  }

  /* ---- Overdue payment banner ----
   *
   * Shown on every tab, not just Settings → Account, and not dismissable. The
   * failure this exists for is a driver who never noticed the charge bounced
   * and discovered it when the app stopped opening — so it has to be somewhere
   * they cannot help but see, and it has to name the date.
   *
   * The deadline is the SERVER's `lockoutAt`. Nothing here recomputes it from
   * a grace-period constant: the banner and the lock must never disagree.
   */
  const overdueBanner = $('#overdue-banner');
  const overdueHead = $('#overdue-head');
  const overdueSub = $('#overdue-sub');
  const overduePay = $('#overdue-pay');
  const overdueManage = $('#overdue-manage');

  /** Pence → "£4.99". Null when there is no figure to quote. */
  function money(pence) {
    if (typeof pence !== 'number' || !Number.isFinite(pence)) return '';
    return `£${(pence / 100).toFixed(2)}`;
  }

  /** "4 September" — a date you can act on, not a bare "in 12 days". */
  function longDate(iso) {
    const d = iso ? new Date(iso) : null;
    return d && !Number.isNaN(d.getTime())
      ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })
      : '';
  }

  /** Whole days from now until `iso`, rounded up. Negative once it has passed. */
  function daysUntil(iso) {
    const d = iso ? new Date(iso) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    return Math.ceil((d.getTime() - Date.now()) / 86400000);
  }

  function renderOverdueBanner(b) {
    if (!overdueBanner) return;
    // A comp outranks a broken card: a league member on free access has no
    // Stripe charge to fix, so nagging them about one would be nonsense.
    const show = !!(b && authSignedIn && b.status === 'past_due' && b.source !== 'free');
    overdueBanner.hidden = !show;
    if (!show) return;

    const owed = money(b.amountDuePence);
    const left = daysUntil(b.lockoutAt);
    const when = longDate(b.lockoutAt);

    if (left !== null && left <= 0) {
      // Past the deadline. The server has already stopped entitling this
      // account, so the banner stops warning and starts explaining.
      overdueBanner.setAttribute('data-urgent', 'true');
      overdueHead.textContent = owed
        ? `Your subscription has lapsed — ${owed} outstanding`
        : 'Your subscription has lapsed';
      overdueSub.textContent = 'Pay the outstanding invoice to get straight back in.';
    } else {
      overdueBanner.setAttribute('data-urgent', left !== null && left <= 2 ? 'true' : 'false');
      overdueHead.textContent = owed
        ? `Payment failed — ${owed} outstanding`
        : 'Your last payment failed';
      const deadline = when
        ? left === null
          ? `Access ends ${when}.`
          : left <= 1
            ? `Access ends tomorrow (${when}).`
            : `Access ends in ${left} days, on ${when}.`
        : 'Access will end shortly.';
      overdueSub.textContent = `${deadline} Update your card to keep racing.`;
    }

    // "Pay now" goes straight to the hosted invoice — one page, one card, done.
    // Without one the portal is the only route, so the button would dead-end.
    if (overduePay) overduePay.hidden = !b.invoiceUrl;
    if (overdueManage) overdueManage.hidden = !b.hasCustomer;
  }

  if (overduePay) {
    overduePay.addEventListener('click', async () => {
      const b = await window.apex.billing.status();
      if (b && b.invoiceUrl) window.apex.openInBrowser(b.invoiceUrl);
      else showToast('No invoice to open — use Manage subscription instead.');
    });
  }
  if (overdueManage) {
    overdueManage.addEventListener('click', async () => {
      overdueManage.disabled = true;
      try {
        const res = await window.apex.billing.portal();
        if (!res || !res.ok) showToast((res && res.error) || 'Could not open the billing page.');
        else showToast('Billing opened in your browser.');
      } finally {
        overdueManage.disabled = false;
      }
    });
  }

  async function refreshBilling() {
    if (!window.apex.billing) return;
    try {
      renderBilling(await window.apex.billing.status());
    } catch {
      /* offline — the card keeps its last words */
    }
  }

  if (subManageBtn) {
    subManageBtn.addEventListener('click', async () => {
      subManageBtn.disabled = true;
      try {
        const res = await window.apex.billing.portal();
        if (!res || !res.ok) showToast((res && res.error) || 'Could not open the billing page.');
        else showToast('Billing opened in your browser.');
      } finally {
        subManageBtn.disabled = false;
      }
    });
  }

  if (window.apex.billing) window.apex.billing.onChange(renderBilling);

  // --- Account -------------------------------------------------------------
  /*
   * The account screens live on their own page (auth.html); the panel only shows
   * who is signed in and offers the way in/out. Main swaps the page.
   */

  const account = $('#account');
  const accountInitials = $('#account-initials');
  const accountName = $('#account-name');
  const accountEmail = $('#account-email');
  const signOutBtn = $('#signout-btn');
  const signInBtn = $('#signin-btn');

  function renderAuth(state) {
    const user = state && state.user;
    const signedIn = !!(state && state.signedIn && user);
    authSignedIn = signedIn;
    lastUserEmail = signedIn ? user.email : '';
    account.hidden = !signedIn;
    signInBtn.hidden = signedIn;
    // The delete-account row follows the account — you can only delete an
    // account you are signed into. The legal links above it always show.
    const deleteField = $('#delete-account-field');
    if (deleteField) deleteField.hidden = !signedIn;
    // The Subscription card follows the account: appears on sign-in, goes with
    // it on sign-out, and re-reads the plan when the account changes.
    void refreshBilling();
    if (!signedIn) return;
    accountInitials.textContent = user.initials;
    accountName.textContent = user.displayName;
    accountEmail.textContent = user.email;
    // A driver who signs in after the panel is already open has not been asked
    // for unread replies yet — the boot check ran with no session.
    void checkFeedbackReplies();
  }

  signOutBtn.addEventListener('click', async () => {
    signOutBtn.disabled = true;
    // Main sends us back to the account screens, so there's nothing to re-render
    // on success; only a failure leaves us here with a live button.
    try {
      await window.apex.auth.signOut();
    } finally {
      signOutBtn.disabled = false;
    }
  });

  signInBtn.addEventListener('click', () => window.apex.auth.showAuth());

  window.apex.auth.onChange(renderAuth);

  // --- Account & privacy (legal documents + GDPR deletion) -----------------
  /*
   * The Terms/Privacy buttons open the bundled documents in their own window
   * (main.js `legal:open`). Deletion is a two-step: the settings button opens
   * the #delacct sheet, and only typing DELETE arms the confirm button — the
   * server side is irreversible, so the friction is the feature.
   */

  const legalTermsBtn = $('#legal-terms-btn');
  const legalPrivacyBtn = $('#legal-privacy-btn');
  if (legalTermsBtn) legalTermsBtn.addEventListener('click', () => window.apex.legal.open('terms'));
  if (legalPrivacyBtn)
    legalPrivacyBtn.addEventListener('click', () => window.apex.legal.open('privacy'));

  const delSheet = $('#delacct');
  const delSub = $('#delacct-sub');
  const delInput = $('#delacct-input');
  const delConfirmBtn = $('#delacct-confirm');
  const delMsg = $('#delacct-msg');
  const deleteBtn = $('#delete-account-btn');
  /** Once the request is in flight there is no backing out of the sheet. */
  let deleting = false;

  function openDeleteSheet() {
    if (!delSheet) return;
    delInput.value = '';
    delConfirmBtn.disabled = true;
    delMsg.textContent = '';
    delSub.textContent = lastUserEmail ? `Signed in as ${lastUserEmail}` : '';
    delSheet.hidden = false;
    delInput.focus();
  }

  function closeDeleteSheet() {
    if (deleting || !delSheet) return;
    delSheet.hidden = true;
  }

  if (deleteBtn) deleteBtn.addEventListener('click', openDeleteSheet);
  for (const sel of ['#delacct-close', '#delacct-cancel', '#delacct-scrim']) {
    const el = $(sel);
    if (el) el.addEventListener('click', closeDeleteSheet);
  }
  if (delInput) {
    delInput.addEventListener('input', () => {
      delConfirmBtn.disabled = delInput.value.trim() !== 'DELETE';
    });
  }
  // --- Settings sections ---------------------------------------------------
  /*
   * One pane at a time — General / Display & audio / Controls / Account —
   * mirroring the Streamers tab's .seg pattern. The old layout was all eight
   * cards in one two-column scroll, and it read as a wall.
   */
  const SETTINGS_PANE_KEY = 'apex.panel.settingsPane';

  function showSettingsPane(name) {
    const panes = Array.from(document.querySelectorAll('.settings-pane[data-settingspane]'));
    const known = panes.some((p) => p.dataset.settingspane === name);
    const target = known ? name : 'general';
    for (const pane of panes) {
      pane.setAttribute('data-active', String(pane.dataset.settingspane === target));
    }
    for (const btn of document.querySelectorAll('#settings-seg button[data-settingspane]')) {
      btn.setAttribute('data-active', String(btn.dataset.settingspane === target));
    }
    try {
      localStorage.setItem(SETTINGS_PANE_KEY, target);
    } catch {
      /* storage disabled — the pane just won't persist */
    }
    // The Discord pane is the one section backed by the cloud rather than by
    // local settings, so opening it is the moment to make sure the lists are
    // not stale — a community joined on another PC, or a channel an admin
    // paused, would otherwise sit wrong until the next sign-in.
    if (target === 'discord') window.apexDiscord?.shown();
  }

  for (const btn of document.querySelectorAll('#settings-seg button[data-settingspane]')) {
    btn.addEventListener('click', () => showSettingsPane(btn.dataset.settingspane));
  }
  try {
    showSettingsPane(localStorage.getItem(SETTINGS_PANE_KEY) || 'general');
  } catch {
    /* defaults to general */
  }

  /*
   * The panel's navigation, for the scripts that load after this one.
   *
   * Both routers are closures inside this IIFE, which is right — one owner of
   * "which view is active" is the reason showView() can hang the per-tab work
   * (apexSetup.shown(), the refreshes, the remembered tab) off itself. But the
   * Get started checklist has to be able to send someone to a specific card on
   * a specific settings pane, and the alternative — synthesising a click on the
   * tab button — would route around exactly the bookkeeping showView() exists
   * to do. So the two routers, and only the two routers, are published.
   *
   * Declared here rather than beside showView because this is the first point
   * at which BOTH exist.
   */
  window.apexNav = { showView, showSettingsPane };

  if (delConfirmBtn) {
    delConfirmBtn.addEventListener('click', async () => {
      if (delConfirmBtn.disabled || deleting) return;
      deleting = true;
      delConfirmBtn.disabled = true;
      delConfirmBtn.textContent = 'Deleting…';
      delMsg.textContent = '';
      try {
        const res = await window.apex.auth.deleteAccount();
        if (res && res.ok) {
          // Main swaps this window to the account screens; nothing to render.
          return;
        }
        delMsg.textContent = (res && res.error) || 'Deletion failed — try again shortly.';
      } catch {
        delMsg.textContent = 'Deletion failed — check your connection and try again.';
      } finally {
        deleting = false;
        delConfirmBtn.textContent = 'Delete everything';
        delConfirmBtn.disabled = delInput.value.trim() !== 'DELETE';
      }
    });
  }

  // --- Streaming chat linking ---------------------------------------------

  const chatTwitchInput = $('#chat-twitch-input');
  const chatTwitchStatus = $('#chat-twitch-status');
  const chatYtLink = $('#chat-yt-link');
  const chatYtUnlink = $('#chat-yt-unlink');
  const chatYtStatus = $('#chat-yt-status');
  const chatYtRelink = $('#chat-yt-relink');
  const chatTwLink = $('#chat-tw-link');
  const chatTwUnlink = $('#chat-tw-unlink');
  const chatTwStatus = $('#chat-tw-status');
  const chatTwCode = $('#chat-tw-code');

  /** Whether the operator is mid-edit, so a push doesn't clobber their typing. */
  let chatTwitchEditing = false;

  /**
   * The platform cards' header line — linked or not, in words — and the cyan
   * "linked" state on the card itself. The bot speaks through the LINKED
   * account, so that is what the card reports; reading Twitch chat needs only
   * the channel name, and says so when that is all there is.
   */
  function renderAccountCards(state) {
    const tw = $('#stw-twitch');
    const twState = $('#stw-twitch-state');
    if (tw && twState) {
      const linked = !!(state.twitchConfigured && state.twitchAuthed);
      tw.setAttribute('data-linked', String(linked));
      twState.textContent = !state.twitchConfigured
        ? 'Sign-in unavailable · chat is still read'
        : linked
          ? `Linked · ${state.twitchAccount || 'your account'}`
          : state.twitchChannel
            ? `Not linked · reading ${state.twitchChannel}`
            : 'Not linked';
    }
    const yt = $('#stw-youtube');
    const ytState = $('#stw-youtube-state');
    if (yt && ytState) {
      const linked = !!(state.youTubeConfigured && state.youTubeLinked);
      yt.setAttribute('data-linked', String(linked));
      const who = state.youTubeAccount ? ` · ${state.youTubeAccount}` : '';
      ytState.textContent = !state.youTubeConfigured
        ? 'Sign-in unavailable'
        : linked
          ? `Linked${who}${state.youTubeNeedsRelink ? ' · read-only' : ''}`
          : 'Not linked';
    }
  }

  function renderChatState(state) {
    if (!state) return;
    renderAccountCards(state);
    if (chatTwitchInput && !chatTwitchEditing) {
      chatTwitchInput.value = state.twitchChannel || '';
    }
    if (chatTwitchStatus) {
      chatTwitchStatus.textContent = state.twitchLinked ? '· connected' : '';
    }
    // YouTube: three states — not available on this build, not linked, linked.
    if (chatYtLink && chatYtUnlink && chatYtStatus) {
      if (!state.youTubeConfigured) {
        chatYtLink.hidden = true;
        chatYtUnlink.hidden = true;
        // YouTube chat is read through that sign-in, so unlike Twitch there
        // is no anonymous fallback to promise here.
        chatYtStatus.textContent = "YouTube sign-in isn't available right now, so YouTube chat can't be shown.";
      } else if (state.youTubeLinked) {
        chatYtLink.hidden = true;
        chatYtUnlink.hidden = false;
        // Who is linked is on the card's header line; this says what it found.
        chatYtStatus.textContent = state.youTubeLive ? 'Live chat found' : 'Waiting for a live stream';
      } else {
        chatYtLink.hidden = false;
        chatYtUnlink.hidden = true;
        chatYtStatus.textContent = '';
      }
    }
    // Old (read-only) YouTube grants keep the widget alive but gate the bot —
    // the banner is the one place that explains why it isn't typing.
    if (chatYtRelink) chatYtRelink.hidden = !state.youTubeNeedsRelink;
    // Twitch account (the bot's login) — mirrors the YouTube three-state row,
    // plus the device code while a link is pending.
    if (chatTwLink && chatTwUnlink && chatTwStatus) {
      if (!state.twitchConfigured) {
        chatTwLink.hidden = true;
        chatTwUnlink.hidden = true;
        // The card's header line says it ("Sign-in unavailable · chat is still read").
        chatTwStatus.textContent = '';
      } else if (state.twitchAuthed) {
        chatTwLink.hidden = true;
        chatTwUnlink.hidden = false;
        // Who is linked is on the card's header line.
        chatTwStatus.textContent = '';
      } else {
        chatTwLink.hidden = false;
        chatTwUnlink.hidden = true;
        chatTwStatus.textContent = '';
      }
    }
    if (chatTwCode) {
      const pending = state.twitchLinkPending;
      chatTwCode.hidden = !pending;
      chatTwCode.textContent = pending
        ? `Enter code ${pending.userCode} at ${pending.verificationUri.replace(/^https?:\/\//, '')}`
        : '';
    }
  }

  if (chatTwitchInput) {
    const commitTwitch = debounce(async (value) => {
      await window.apex.chatLink.setTwitchChannel(value);
    }, 400);
    chatTwitchInput.addEventListener('focus', () => {
      chatTwitchEditing = true;
    });
    chatTwitchInput.addEventListener('input', () => commitTwitch(chatTwitchInput.value));
    chatTwitchInput.addEventListener('blur', () => {
      chatTwitchEditing = false;
      void window.apex.chatLink.setTwitchChannel(chatTwitchInput.value);
    });
  }

  if (chatYtLink) {
    chatYtLink.addEventListener('click', async () => {
      chatYtLink.disabled = true;
      chatYtStatus.textContent = 'Opening browser… complete sign-in there.';
      try {
        const res = await window.apex.chatLink.linkYouTube();
        if (res && res.ok) {
          CATALOG?.note('action:stream.link');
          renderChatState(res.state);
        }
        else chatYtStatus.textContent = (res && res.error) || 'Linking failed.';
      } finally {
        chatYtLink.disabled = false;
      }
    });
  }

  if (chatYtUnlink) {
    chatYtUnlink.addEventListener('click', async () => {
      chatYtUnlink.disabled = true;
      try {
        const res = await window.apex.chatLink.unlinkYouTube();
        if (res && res.state) renderChatState(res.state);
      } finally {
        chatYtUnlink.disabled = false;
      }
    });
  }

  if (chatTwLink) {
    chatTwLink.addEventListener('click', async () => {
      chatTwLink.disabled = true;
      chatTwStatus.textContent = 'Opening browser… enter the code shown below.';
      try {
        const res = await window.apex.chatLink.linkTwitch();
        if (res && res.ok) {
          CATALOG?.note('action:stream.link');
          renderChatState(res.state);
        } else chatTwStatus.textContent = (res && res.error) || 'Linking failed.';
      } finally {
        chatTwLink.disabled = false;
      }
    });
  }

  if (chatTwUnlink) {
    chatTwUnlink.addEventListener('click', async () => {
      chatTwUnlink.disabled = true;
      try {
        const res = await window.apex.chatLink.unlinkTwitch();
        if (res && res.state) renderChatState(res.state);
      } finally {
        chatTwUnlink.disabled = false;
      }
    });
  }

  window.apex.chatLink.onChange(renderChatState);

  // --- Streamers: sections + the StreamBot editor ---------------------------
  /*
   * Each feature is a collapsible section (the Overlays widget page's shape),
   * and which ones are open is remembered. The bot editor edits plain local
   * arrays and commits WHOLE sections over IPC (streamBot:update validates and
   * echoes back) — no per-row patch grammar, and the echo is skipped while the
   * operator is typing so a push can't clobber a half-written command.
   */

  const STREAMERS_PANE_KEY = 'apex.panel.streamersPane';
  const streamerSections = Array.from(document.querySelectorAll('#streamers-sections .stw-sec[data-streamerspane]'));
  {
    let open = ['commands'];
    try {
      const saved = localStorage.getItem(STREAMERS_PANE_KEY);
      // Older builds stored ONE pane name ('accounts', 'commands', …); a list
      // is comma-separated. Either way, unknown names are simply ignored.
      const names = saved === null ? [] : saved.split(',').filter(Boolean);
      if (names.some((n) => streamerSections.some((d) => d.dataset.streamerspane === n))) open = names;
      // A saved list with every section closed is a choice too.
      else if (saved === '') open = [];
    } catch {
      /* storage disabled — Commands opens, nothing persists */
    }
    for (const sec of streamerSections) {
      sec.open = open.includes(sec.dataset.streamerspane);
      sec.addEventListener('toggle', () => {
        const names = streamerSections.filter((d) => d.open).map((d) => d.dataset.streamerspane);
        try {
          localStorage.setItem(STREAMERS_PANE_KEY, names.join(','));
        } catch {
          /* the sections just won't persist */
        }
      });
    }
  }

  /** "None yet", "4 · 3 on" — the count in a section's header. */
  function setStreamMeta(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function renderStreamMetas() {
    if (!bot) return;
    const cmds = bot.commands || [];
    const cmdOn = cmds.filter((c) => c.enabled).length;
    setStreamMeta('#stw-meta-commands', cmds.length ? `${cmds.length} · ${cmdOn} on` : 'None yet');

    const timers = bot.timers || [];
    const live = timers.filter((t) => t.enabled && t.text);
    const mins = live.map((t) => Number(t.intervalMin) || 0).filter((m) => m > 0);
    const lo = mins.length ? Math.min(...mins) : 0;
    const hi = mins.length ? Math.max(...mins) : 0;
    setStreamMeta(
      '#stw-meta-timers',
      !timers.length
        ? 'None yet'
        : !live.length
          ? `${timers.length} · all off`
          : `${live.length} · every ${lo === hi ? lo : `${lo}–${hi}`} min`,
    );

    const alerts = Object.keys(SB_ALERT_LABELS).filter((k) => bot.alerts && bot.alerts[k]);
    const alertsOn = alerts.filter((k) => bot.alerts[k].enabled).length;
    setStreamMeta('#stw-meta-alerts', alerts.length ? `${alertsOn} of ${alerts.length} on` : '');

    const goals = bot.goals || [];
    const goal = goals.find((g) => g.enabled && g.label) || null;
    setStreamMeta(
      '#stw-meta-goals',
      goal ? `${goal.label} ${goal.current || 0} / ${goal.target || 0}` : goals.length ? `${goals.length} · all off` : 'None yet',
    );
    const goalBar = $('#stw-goal-bar');
    if (goalBar) {
      goalBar.hidden = !goal || !(goal.target > 0);
      const fill = goalBar.firstElementChild;
      if (fill && goal && goal.target > 0) {
        fill.style.width = `${Math.min(100, Math.round(((goal.current || 0) / goal.target) * 100))}%`;
      }
    }
  }

  const sbEnabled = $('#sb-enabled');
  const sbPlatformTwitch = $('#sb-platform-twitch');
  const sbPlatformYoutube = $('#sb-platform-youtube');
  const sbStatus = $('#sb-status');
  const sbBudgetBar = $('#sb-budget-bar');
  const sbBudgetText = $('#sb-budget-text');
  const sbBudgetSession = $('#sb-budget-session');
  const sbBudgetDaily = $('#sb-budget-daily');
  const sbBudgetMin = $('#sb-budget-mininterval');
  const sbCmdList = $('#sb-cmd-list');
  const sbCmdAdd = $('#sb-cmd-add');
  const sbTimerList = $('#sb-timer-list');
  const sbTimerAdd = $('#sb-timer-add');
  const sbAlertList = $('#sb-alert-list');
  const sbGoalList = $('#sb-goal-list');
  const sbGoalAdd = $('#sb-goal-add');

  /** The panel's working copy — mutated by inputs, committed per section. */
  let bot = null;
  /** The last link state, for the bot's status line only. */
  let botLinks = null;

  /**
   * One debounce timer PER section, plus an in-flight flag. A shared timer
   * (the plain debounce() above) silently cancels a pending commands commit
   * when a settings commit follows inside the window — which is "my command
   * never saved" from the operator's chair.
   */
  const botCommitTimers = new Map();
  const botCommitPending = new Set();

  function commitBotSection(section) {
    renderStreamMetas();
    if (botCommitTimers.has(section)) clearTimeout(botCommitTimers.get(section));
    botCommitPending.add(section);
    botCommitTimers.set(
      section,
      setTimeout(async () => {
        botCommitTimers.delete(section);
        if (!bot || !window.apex.streamBot) {
          botCommitPending.delete(section);
          return;
        }
        try {
          await window.apex.streamBot.update(section, section === 'settings'
            ? { enabled: bot.enabled, platforms: bot.platforms, youtubeBudget: bot.youtubeBudget }
            : bot[section]);
        } finally {
          // Only mark clean if no NEW edit re-armed the timer while in flight.
          if (!botCommitTimers.has(section)) botCommitPending.delete(section);
        }
      }, 500),
    );
  }

  /** Whether the operator is typing somewhere a re-render would destroy. */
  function botEditing() {
    const active = document.activeElement;
    if (!active) return false;
    return [sbCmdList, sbTimerList, sbAlertList, sbGoalList].some((el) => el && el.contains(active));
  }

  /** A fresh row id, minted client-side so it stays stable across saves. */
  function sbNewId() {
    return `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  }

  /**
   * Whether a section's local rows would survive the main process's validator
   * unchanged. A half-typed row (no name yet, no response yet) is dropped by
   * the validator, so while one exists the echoed state is MISSING it — a
   * "clean save" echo and a "your row was thrown away" echo look identical,
   * and only this predicate tells them apart.
   */
  function botSectionComplete(section) {
    if (!bot) return true;
    if (section === 'commands') return bot.commands.every((c) => c.name && c.response);
    if (section === 'timers') return bot.timers.every((t) => t.text);
    if (section === 'goals') return bot.goals.every((g) => g.label);
    return true;
  }

  /* ---- tiny DOM builders (textContent-safe, no markup from data) ---------- */

  function sbInput(value, placeholder, onInput, type) {
    const input = document.createElement('input');
    input.className = 'field__input';
    input.type = type || 'text';
    if (type === 'number') input.min = '0';
    input.value = value == null ? '' : String(value);
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener('input', () => onInput(input));
    return input;
  }

  function sbCheck(label, checked, onChange, title) {
    const wrap = document.createElement('label');
    wrap.className = 'sb-check';
    if (title) wrap.title = title;
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!checked;
    input.addEventListener('change', () => onChange(input.checked));
    wrap.appendChild(input);
    wrap.appendChild(document.createTextNode(label));
    return wrap;
  }

  function sbDelete(onClick, what) {
    const btn = document.createElement('button');
    btn.className = 'iconbtn sm sb-row__del';
    btn.type = 'button';
    btn.title = `Delete ${what}`;
    btn.setAttribute('aria-label', `Delete ${what}`);
    btn.innerHTML = window.apexIcon ? window.apexIcon('trash-2') : '✕';
    btn.addEventListener('click', onClick);
    return btn;
  }

  function sbEmpty(list, text) {
    const li = document.createElement('li');
    li.className = 'sb-empty';
    li.textContent = text;
    list.appendChild(li);
  }

  /**
   * A header row naming each column — above all, which UNIT a number is in
   * ("every … minutes", "cooldown seconds"); a bare number box invites typing
   * 30 seconds into a minutes field. Same grid template as the data rows so
   * the labels sit exactly over their columns.
   */
  function sbHead(list, rowClass, labels) {
    const li = document.createElement('li');
    li.className = `sb-row ${rowClass} sb-head`;
    for (const label of labels) {
      const span = document.createElement('span');
      span.textContent = label;
      li.appendChild(span);
    }
    list.appendChild(li);
  }

  /* ---- the four editors --------------------------------------------------- */

  function renderCommands() {
    if (!sbCmdList || !bot) return;
    sbCmdList.innerHTML = '';
    if (!bot.commands.length) sbEmpty(sbCmdList, 'No commands yet — add !discord, !socials, !specs…');
    else sbHead(sbCmdList, 'sb-row--cmd', ['Command', 'Reply', 'Cooldown (sec)', '', '']);
    bot.commands.forEach((c, i) => {
      const li = document.createElement('li');
      li.className = 'sb-row sb-row--cmd';
      li.appendChild(sbInput(c.name ? `!${c.name}` : '', '!discord', (el) => {
        c.name = el.value.replace(/^!+/, '').toLowerCase().replace(/[^a-z0-9_]/g, '');
        commitBotSection('commands');
      }));
      li.appendChild(sbInput(c.response, 'The reply the bot posts', (el) => {
        c.response = el.value;
        commitBotSection('commands');
      }));
      const cooldown = sbInput(c.cooldownSec, 'sec', (el) => {
        c.cooldownSec = Math.max(0, Math.floor(Number(el.value) || 0));
        commitBotSection('commands');
      }, 'number');
      cooldown.title = 'Cooldown (seconds)';
      li.appendChild(cooldown);
      li.appendChild(sbCheck('On', c.enabled, (on) => {
        c.enabled = on;
        commitBotSection('commands');
      }));
      li.appendChild(sbDelete(() => {
        bot.commands.splice(i, 1);
        renderCommands();
        commitBotSection('commands');
      }, `!${c.name || 'command'}`));
      sbCmdList.appendChild(li);
    });
  }

  function renderTimers() {
    if (!sbTimerList || !bot) return;
    sbTimerList.innerHTML = '';
    if (!bot.timers.length) sbEmpty(sbTimerList, 'No timed messages yet.');
    else sbHead(sbTimerList, 'sb-row--timer', ['Message', 'Every (min)', '', '', '', '']);
    bot.timers.forEach((t, i) => {
      const li = document.createElement('li');
      li.className = 'sb-row sb-row--timer';
      li.appendChild(sbInput(t.text, 'Follow us at …', (el) => {
        t.text = el.value;
        commitBotSection('timers');
      }));
      const interval = sbInput(t.intervalMin, 'min', (el) => {
        t.intervalMin = Math.max(1, Math.floor(Number(el.value) || 1));
        commitBotSection('timers');
      }, 'number');
      interval.title = 'Interval (minutes) — YouTube enforces its own minimum';
      li.appendChild(interval);
      li.appendChild(sbCheck('Twitch', t.platforms.twitch, (on) => {
        t.platforms.twitch = on;
        commitBotSection('timers');
      }));
      li.appendChild(sbCheck('YouTube', t.platforms.youtube, (on) => {
        t.platforms.youtube = on;
        commitBotSection('timers');
      }, 'Spends the YouTube budget'));
      li.appendChild(sbCheck('On', t.enabled, (on) => {
        t.enabled = on;
        commitBotSection('timers');
      }));
      li.appendChild(sbDelete(() => {
        bot.timers.splice(i, 1);
        renderTimers();
        commitBotSection('timers');
      }, 'timed message'));
      sbTimerList.appendChild(li);
    });
  }

  const SB_ALERT_LABELS = {
    sub: 'New sub',
    resub: 'Resub',
    gift: 'Gifted subs',
    membership: 'New member',
    superchat: 'Super Chat',
  };

  function renderAlerts() {
    if (!sbAlertList || !bot) return;
    sbAlertList.innerHTML = '';
    for (const key of Object.keys(SB_ALERT_LABELS)) {
      const alert = bot.alerts[key];
      if (!alert) continue;
      const li = document.createElement('li');
      li.className = 'sb-row sb-row--alert';
      const label = document.createElement('span');
      label.className = 'sb-row__label';
      label.textContent = SB_ALERT_LABELS[key];
      li.appendChild(label);
      li.appendChild(sbInput(alert.template, 'Thanks {user}!', (el) => {
        alert.template = el.value;
        commitBotSection('alerts');
      }));
      li.appendChild(sbCheck('On', alert.enabled, (on) => {
        alert.enabled = on;
        commitBotSection('alerts');
      }));
      sbAlertList.appendChild(li);
    }
  }

  function renderGoals() {
    if (!sbGoalList || !bot) return;
    sbGoalList.innerHTML = '';
    if (!bot.goals.length) sbEmpty(sbGoalList, 'No goals yet — try a sub goal for the next stream.');
    else sbHead(sbGoalList, 'sb-row--goal', ['Goal', 'Counts', 'Now', 'Target', 'Every Nth', '', '']);
    bot.goals.forEach((g, i) => {
      const li = document.createElement('li');
      li.className = 'sb-row sb-row--goal';
      li.appendChild(sbInput(g.label, 'Sub goal', (el) => {
        g.label = el.value;
        commitBotSection('goals');
      }));
      const type = document.createElement('select');
      type.className = 'field__input';
      type.title = 'What the goal counts';
      for (const [value, text] of [['twitch_subs', 'Twitch subs'], ['yt_members', 'YT members']]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = text;
        type.appendChild(opt);
      }
      type.value = g.type;
      type.addEventListener('change', () => {
        g.type = type.value;
        commitBotSection('goals');
      });
      li.appendChild(type);
      const current = sbInput(g.current, 'now', (el) => {
        g.current = Math.max(0, Math.floor(Number(el.value) || 0));
        commitBotSection('goals');
      }, 'number');
      current.title = 'Current count (auto-counts new events; correct it here)';
      li.appendChild(current);
      const target = sbInput(g.target, 'target', (el) => {
        g.target = Math.max(1, Math.floor(Number(el.value) || 1));
        commitBotSection('goals');
      }, 'number');
      target.title = 'Target';
      li.appendChild(target);
      const every = sbInput(g.announceEveryN, 'every', (el) => {
        g.announceEveryN = Math.max(1, Math.floor(Number(el.value) || 1));
        commitBotSection('goals');
      }, 'number');
      every.title = 'Announce progress every N';
      li.appendChild(every);
      li.appendChild(sbCheck('On', g.enabled, (on) => {
        g.enabled = on;
        commitBotSection('goals');
      }));
      li.appendChild(sbDelete(() => {
        bot.goals.splice(i, 1);
        renderGoals();
        commitBotSection('goals');
      }, g.label || 'goal'));
      sbGoalList.appendChild(li);
    });
  }

  /* ---- status + budget ----------------------------------------------------- */

  function renderBotStatus() {
    if (!sbStatus || !bot) return;
    if (!bot.enabled) {
      sbStatus.textContent = 'Off';
      return;
    }
    const parts = [];
    if (bot.platforms.twitch) {
      parts.push(botLinks && botLinks.twitchAuthed
        ? `Twitch as ${botLinks.twitchAccount || 'you'}`
        : 'Twitch (link your account to speak)');
    }
    if (bot.platforms.youtube) {
      if (!botLinks || !botLinks.youTubeLinked) parts.push('YouTube (link your account)');
      else if (botLinks.youTubeNeedsRelink) parts.push('YouTube (relink to speak)');
      else parts.push(botLinks.youTubeLive ? 'YouTube live' : 'YouTube (waiting for a live stream)');
    }
    sbStatus.textContent = parts.length ? `On — ${parts.join(' · ')}` : 'On — no platforms selected';
  }

  function renderBotBudget() {
    if (!bot || !bot.usage) return;
    const u = bot.usage;
    const capped = u.sessionCap > 0 || u.dailyCap > 0;
    // The meter only means something against a cap the streamer set. Uncapped,
    // the bar hides and the text is a plain tally — service-level numbers are
    // an internal concern and never belong on a user's screen.
    const spentFraction = capped
      ? Math.max(
          u.sessionCap > 0 ? u.usedSession / u.sessionCap : 0,
          u.dailyCap > 0 ? u.usedToday / u.dailyCap : 0,
        )
      : 0;
    if (sbBudgetBar) {
      if (sbBudgetBar.parentElement) sbBudgetBar.parentElement.hidden = !capped;
      sbBudgetBar.style.width = `${Math.min(100, Math.round(spentFraction * 100))}%`;
      sbBudgetBar.setAttribute('data-warn', String(capped && spentFraction >= 0.75));
    }
    if (sbBudgetText) {
      if (capped) {
        const cap = (used, max) => (max > 0 ? `${used}/${max}` : `${used}`);
        sbBudgetText.textContent =
          `${cap(u.usedSession, u.sessionCap)} this stream · ${cap(u.usedToday, u.dailyCap)} today` +
          (spentFraction >= 1 ? ' — YouTube sending paused until the cap resets' : '');
      } else {
        sbBudgetText.textContent = `${u.usedSession} sent this stream · ${u.usedToday} today`;
      }
    }
  }

  /** The list sections and their renderers, for the per-section merge below. */
  const BOT_SECTIONS = [
    ['commands', renderCommands],
    ['timers', renderTimers],
    ['alerts', renderAlerts],
    ['goals', renderGoals],
  ];

  function renderBotState(state) {
    if (!state) return;
    if (!bot) {
      // First load: nothing local to protect.
      bot = state;
      for (const [, render] of BOT_SECTIONS) render();
    } else {
      // MERGE, never replace: the row objects on screen are closed over by
      // their inputs, so swapping the model out from under them detaches every
      // keystroke that follows (and a half-typed row, which the validator
      // rightly drops from the echo, would silently vanish). A section only
      // adopts the pushed copy when the local one has nothing unsaved: no
      // pending commit, no incomplete row, and the cursor not inside it.
      bot.usage = state.usage;
      bot.enabled = state.enabled;
      bot.platforms = state.platforms;
      bot.youtubeBudget = state.youtubeBudget;
      const editing = botEditing();
      for (const [section, render] of BOT_SECTIONS) {
        if (botCommitPending.has(section) || !botSectionComplete(section) || editing) continue;
        bot[section] = state[section];
        render();
      }
    }
    if (sbEnabled) sbEnabled.checked = !!bot.enabled;
    if (sbPlatformTwitch) sbPlatformTwitch.checked = !!bot.platforms.twitch;
    if (sbPlatformYoutube) sbPlatformYoutube.checked = !!bot.platforms.youtube;
    if (sbBudgetSession && document.activeElement !== sbBudgetSession) sbBudgetSession.value = bot.youtubeBudget.sessionCap;
    if (sbBudgetDaily && document.activeElement !== sbBudgetDaily) sbBudgetDaily.value = bot.youtubeBudget.dailyCap;
    if (sbBudgetMin && document.activeElement !== sbBudgetMin) sbBudgetMin.value = bot.youtubeBudget.minTimerIntervalMin;
    renderBotStatus();
    renderBotBudget();
    renderStreamMetas();
  }

  async function refreshStreamBot() {
    if (!window.apex.streamBot) return;
    try {
      renderBotState(await window.apex.streamBot.get());
    } catch {
      /* main not ready — the push channel will catch us up */
    }
  }

  /* ---- wiring -------------------------------------------------------------- */

  if (sbEnabled) {
    sbEnabled.addEventListener('change', () => {
      if (!bot) return;
      // On only, same reasoning as the in-game layer's toggle.
      if (sbEnabled.checked) CATALOG?.note('action:stream.bot');
      bot.enabled = sbEnabled.checked;
      renderBotStatus();
      void window.apex.streamBot.setEnabled(sbEnabled.checked);
    });
  }
  for (const [el, key] of [[sbPlatformTwitch, 'twitch'], [sbPlatformYoutube, 'youtube']]) {
    if (!el) continue;
    el.addEventListener('change', () => {
      if (!bot) return;
      bot.platforms[key] = el.checked;
      renderBotStatus();
      commitBotSection('settings');
    });
  }
  for (const [el, key] of [
    [sbBudgetSession, 'sessionCap'],
    [sbBudgetDaily, 'dailyCap'],
    [sbBudgetMin, 'minTimerIntervalMin'],
  ]) {
    if (!el) continue;
    el.addEventListener('input', () => {
      if (!bot) return;
      bot.youtubeBudget[key] = Math.max(0, Math.floor(Number(el.value) || 0));
      commitBotSection('settings');
    });
  }

  if (sbCmdAdd) {
    sbCmdAdd.addEventListener('click', () => {
      if (!bot) return;
      bot.commands.push({ id: sbNewId(), name: '', response: '', cooldownSec: 10, enabled: true });
      renderCommands();
      renderStreamMetas();
      const first = sbCmdList && sbCmdList.querySelector('li:last-child input');
      if (first) first.focus();
    });
  }
  if (sbTimerAdd) {
    sbTimerAdd.addEventListener('click', () => {
      if (!bot) return;
      bot.timers.push({
        id: sbNewId(),
        text: '',
        intervalMin: 15,
        onlyWhileLive: true,
        platforms: { twitch: true, youtube: false },
        enabled: true,
      });
      renderTimers();
      renderStreamMetas();
      const first = sbTimerList && sbTimerList.querySelector('li:last-child input');
      if (first) first.focus();
    });
  }
  if (sbGoalAdd) {
    sbGoalAdd.addEventListener('click', () => {
      if (!bot) return;
      bot.goals.push({
        id: sbNewId(),
        type: 'twitch_subs',
        label: '',
        target: 10,
        current: 0,
        announceEveryN: 5,
        enabled: true,
        templates: { progress: '{label}: {current}/{target}!', complete: 'GOAL COMPLETE — {label} hit {target}! 🏁' },
      });
      renderGoals();
      renderStreamMetas();
      const first = sbGoalList && sbGoalList.querySelector('li:last-child input');
      if (first) first.focus();
    });
  }

  if (window.apex.streamBot) {
    window.apex.streamBot.onChange(renderBotState);
    void refreshStreamBot();
  }
  window.apex.chatLink.onChange((state) => {
    botLinks = state;
    renderBotStatus();
  });
  window.apex.chatLink.status().then((state) => {
    botLinks = state;
    renderBotStatus();
  });

  // --- What's new ----------------------------------------------------------
  /*
   * The release notes, drawn from the CHANGELOG.md packaged with the app. Opens
   * by itself once after an update — listing every release between the build
   * that was last opened and this one — and on demand from the version in the
   * footer.
   *
   * The main process sends parsed BLOCKS, never HTML (see electron/changelog.js),
   * and everything below is built with createElement + textContent. That is the
   * point: release notes are the one screen whose content comes from a file that
   * travels with the release, and later from a GitHub release body, so nothing
   * here may be able to inject markup into the panel.
   */

  const RELEASES_URL = 'https://github.com/Lilybankai/apex-aio-releases/releases';

  const sheet = $('#whatsnew');
  const sheetBody = $('#whatsnew-body');
  const sheetSub = $('#whatsnew-sub');
  const sheetTitle = $('#whatsnew-title');

  /** Inline spans → text nodes and the three elements the changelog uses. */
  function appendSpans(parent, spans) {
    for (const span of spans || []) {
      if (span.t === 'b') {
        const b = document.createElement('b');
        b.textContent = span.s;
        parent.appendChild(b);
      } else if (span.t === 'i') {
        const i = document.createElement('i');
        i.textContent = span.s;
        parent.appendChild(i);
      } else if (span.t === 'code') {
        const c = document.createElement('code');
        c.textContent = span.s;
        parent.appendChild(c);
      } else if (span.t === 'link') {
        // A real <a href> would navigate the panel window itself, so links go
        // out through the main process like every other outbound URL here.
        const a = document.createElement('a');
        a.href = '#';
        a.textContent = span.s;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          window.apex.openInBrowser(span.href);
        });
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(span.s));
      }
    }
  }

  /** Blocks → DOM, recursing into nested bullets. */
  function appendBlocks(parent, blocks) {
    for (const block of blocks || []) {
      if (block.type === 'heading') {
        const h = document.createElement('p');
        h.className = 'release__section';
        h.textContent = block.text;
        // Added / Fixed / Changed / Removed get their colour from the data
        // attribute; anything else (the occasional prose heading in the file)
        // is left neutral rather than mis-coloured.
        const kind = String(block.text).trim().toLowerCase();
        if (['added', 'fixed', 'changed', 'removed'].includes(kind)) h.dataset.kind = kind;
        parent.appendChild(h);
      } else if (block.type === 'item') {
        const item = document.createElement('div');
        item.className = 'release__item';
        appendBlocks(item, block.body);
        parent.appendChild(item);
      } else if (block.type === 'para') {
        const p = document.createElement('p');
        p.className = 'release__para';
        appendSpans(p, block.spans);
        parent.appendChild(p);
      }
    }
  }

  /** One release: its version, date, and body. */
  function appendRelease(parent, entry, currentVersion) {
    const wrap = document.createElement('article');
    wrap.className = 'release';

    const head = document.createElement('header');
    head.className = 'release__head';
    const version = document.createElement('span');
    version.className = 'release__version';
    version.textContent = `v${entry.version}`;
    head.appendChild(version);
    if (entry.version === currentVersion) {
      const badge = document.createElement('span');
      badge.className = 'release__badge';
      badge.textContent = 'Installed';
      head.appendChild(badge);
    }
    if (entry.date) {
      const date = document.createElement('span');
      date.className = 'release__date';
      date.textContent = entry.date;
      head.appendChild(date);
    }
    wrap.appendChild(head);

    appendBlocks(wrap, entry.blocks);
    foldOtherSims(wrap, entry.blocks);
    parent.appendChild(wrap);
  }

  /**
   * Bullets for another sim, folded behind one "Show" line per release. The
   * parser tags them (`sims` on a top-level bullet, electron/changelog.js
   * SIM_MARK); untagged bullets are everyone's and always shown. A section
   * heading left with nothing visible under it folds with them, so an LMU
   * driver does not meet a bare "Fixed" over three hidden iRacing fixes.
   */
  function foldOtherSims(wrap, blocks) {
    const sim = document.documentElement.dataset.sim || 'lmu';
    const els = Array.from(wrap.children).filter((el) => el.tagName !== 'HEADER');
    const folded = [];
    const others = new Set();
    let heading = null;
    let headingShown = false;
    const closeHeading = () => {
      if (heading && !headingShown) folded.push(heading);
    };
    (blocks || []).forEach((block, i) => {
      const el = els[i];
      if (!el) return;
      if (block.type === 'heading') {
        closeHeading();
        heading = el;
        headingShown = false;
        return;
      }
      const forOther =
        block.type === 'item' && Array.isArray(block.sims) && block.sims.length && !block.sims.includes(sim);
      if (forOther) {
        el.dataset.sims = block.sims.join(' ');
        folded.push(el);
        for (const s of block.sims) others.add(s);
      } else {
        headingShown = true;
      }
    });
    closeHeading();
    const count = folded.filter((el) => el.classList.contains('release__item')).length;
    if (!count) return;
    for (const el of folded) el.hidden = true;
    const label = (s) => (window.APEX_SIMS ? window.APEX_SIMS.label(s) : s);
    const names = Array.from(others).map(label).join(' and ');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'release__fold';
    const showText = `Show ${count} ${count === 1 ? 'change' : 'changes'} for ${names}`;
    btn.textContent = showText;
    btn.setAttribute('aria-expanded', 'false');
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      for (const el of folded) el.hidden = !open;
      btn.textContent = open ? `Hide the changes for ${names}` : showText;
    });
    wrap.appendChild(btn);
  }

  /**
   * Open the sheet. `mode` decides the framing, not the content:
   *   'updated' — after an update, "here is what you missed"
   *   'history' — opened deliberately from the footer
   *   'pending' — notes for an update that is offered but not yet installed
   */
  function openSheet({ mode, current, from, entries, rawNotes, version }) {
    sheetBody.textContent = '';

    if (mode === 'pending') {
      sheetTitle.textContent = `What's new in ${version || 'the update'}`;
      sheetSub.textContent = 'From the release — this update is not installed yet.';
      const pre = document.createElement('p');
      pre.className = 'release__raw';
      pre.textContent = rawNotes;
      sheetBody.appendChild(pre);
    } else {
      const count = (entries || []).length;
      if (mode === 'updated') {
        sheetTitle.textContent = `Updated to v${current}`;
        sheetSub.textContent =
          count > 1
            ? `${count} releases since v${from} — everything you missed.`
            : `What changed since v${from}.`;
      } else {
        sheetTitle.textContent = 'Release notes';
        sheetSub.textContent = `You are running v${current}.`;
      }
      if (!count) {
        const empty = document.createElement('p');
        empty.className = 'release__empty';
        empty.textContent = 'No release notes were packaged with this build.';
        sheetBody.appendChild(empty);
      } else {
        for (const entry of entries) appendRelease(sheetBody, entry, current);
      }
    }

    // Unhide first: scrollTop does not take on a display:none element, and the
    // sheet would open where the last read left off.
    sheet.hidden = false;
    sheetBody.scrollTop = 0;
    const done = $('#whatsnew-done');
    if (done) done.focus();
  }

  /**
   * Close, and record this version as read — on close rather than on open, so
   * a crash or a force-quit part-way through means the notes are offered again.
   */
  function closeSheet() {
    if (sheet.hidden) return;
    sheet.hidden = true;
    void window.apex.changelog.markSeen();
    // Anything the league replied to was held back while these were open.
    void checkFeedbackReplies();
  }

  for (const sel of ['#whatsnew-close', '#whatsnew-done', '#whatsnew-scrim']) {
    const el = $(sel);
    if (el) el.addEventListener('click', closeSheet);
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeSheet();
  });
  const sheetAll = $('#whatsnew-all');
  if (sheetAll) {
    sheetAll.addEventListener('click', (e) => {
      e.preventDefault();
      window.apex.openInBrowser(RELEASES_URL);
    });
  }

  const whatsnewOpen = $('#whatsnew-open');
  if (whatsnewOpen) {
    whatsnewOpen.addEventListener('click', async () => {
      const h = await window.apex.changelog.history();
      openSheet({ mode: 'history', current: h.current, entries: h.entries });
    });
  }

  // The one automatic appearance: first launch on a new version.
  //
  // Held as a promise because the feedback-reply sheet has to wait on it: both
  // want the screen at boot, and whichever resolved first would otherwise open
  // over the other. Release notes win, and the reply sheet follows once they
  // are closed (see closeSheet).
  const whatsnewDecided = window.apex.changelog
    .pending()
    .then((p) => {
      if (p && p.show) openSheet({ mode: 'updated', ...p });
    })
    .catch(() => {
      /* no notes packaged — the footer link still works */
    });

  // --- App updates ---------------------------------------------------------

  /**
   * The Updates card in Settings (league staff only — see revealAdminTab).
   *
   * It answers three questions in the order they get asked: which feed am I on,
   * what am I actually running, and did the last check find anything. The last
   * one matters most right after a switch: picking "beta" when no beta has been
   * published yet is indistinguishable from a broken toggle unless the card
   * says "no beta build yet — you're on the newest there is".
   */
  function renderUpdatesCard(u) {
    if (!updateChannelSel || !u) return;
    const beta = u.channel === 'beta';
    updateChannelSel.value = beta ? 'beta' : 'stable';
    // Running a beta build counts as being on it, even if the setting has since
    // been put back to stable and the stable feed has not caught up yet.
    followingBeta = beta || !!u.runningIsBeta;
    updateStateSeen = true;
    applyUpdatesCardVisibility();
    applyFuelTabVisibility();
    applyPeripheralsTabVisibility();
    // Review is told too; nothing there is beta-only since 1.3.27.
    window.apexFollowingBeta = followingBeta;
    window.apexReview?.setBeta?.(followingBeta);
    updateChannelHint.textContent = beta
      ? 'Prereleases included. These are ours to test — expect them to be rough.'
      : 'Only full releases. This is what the league is running.';

    if (updateRunning) {
      updateRunning.textContent = u.running ? `v${u.running}` : '—';
      updateRunning.setAttribute('data-beta', u.runningIsBeta ? 'true' : 'false');
    }
    if (!updateStatus) return;
    switch (u.status) {
      case 'checking':
        updateStatus.textContent = 'Checking…';
        break;
      case 'available':
      case 'downloading':
      case 'ready':
        updateStatus.textContent = `v${u.version}${u.offeredIsBeta ? ' (beta)' : ''} — see the banner at the top.`;
        break;
      case 'none':
        // On stable while running a beta, "up to date" would be a lie: it means
        // the stable feed has not caught up with the build in front of you yet.
        updateStatus.textContent =
          !beta && u.runningIsBeta
            ? 'No stable release has passed this build yet — you stay on it until one does.'
            : `Up to date on the ${beta ? 'beta' : 'stable'} channel.`;
        break;
      case 'error':
        updateStatus.textContent = `Could not check: ${u.error || 'unknown error'}`;
        break;
      default:
        updateStatus.textContent = '—';
    }
  }

  function renderUpdate(u) {
    if (!u) return;
    renderUpdatesCard(u);
    // "What's new" rides alongside the action for as long as an update is
    // pending: the notes come off the release feed, so they exist before the
    // download does and stay useful right up to the restart.
    if (updateNotes) {
      const pending = u.status === 'available' || u.status === 'downloading' || u.status === 'ready';
      updateNotes.hidden = !(pending && u.notes);
      updateNotes.onclick = () =>
        openSheet({ mode: 'pending', version: u.version ? `v${u.version}` : '', rawNotes: u.notes });
    }
    // A beta is named as one everywhere it is offered. The banner is the last
    // thing seen before installing, so it is the last chance to say so.
    const label = u.offeredIsBeta ? `Beta ${u.version}` : `Version ${u.version}`;
    // Show the banner only when there's something actionable to report.
    switch (u.status) {
      case 'available':
        updateBanner.hidden = false;
        updateText.textContent = `${label} is available.`;
        updateAction.hidden = false;
        updateAction.disabled = false;
        updateAction.textContent = 'Download & install';
        updateAction.onclick = () => window.apex.downloadUpdate();
        break;
      case 'downloading':
        updateBanner.hidden = false;
        updateText.textContent = `Downloading update… ${u.percent}%`;
        updateAction.disabled = true;
        updateAction.textContent = 'Downloading…';
        break;
      case 'ready':
        updateBanner.hidden = false;
        updateText.textContent = `${label} is ready to install.`;
        updateAction.hidden = false;
        updateAction.disabled = false;
        updateAction.textContent = 'Restart & update';
        updateAction.onclick = () => {
          // Counted before the quit, obviously — and it lands on disk with the
          // rest of the day either way, because will-quit flushes the store.
          CATALOG?.note('action:app.update');
          window.apex.installUpdate();
        };
        break;
      case 'error':
        // Stay quiet on background errors (offline, no releases yet).
        updateBanner.hidden = true;
        break;
      default:
        // idle / checking / none → keep the banner hidden.
        updateBanner.hidden = true;
    }
  }

  if (updateChannelSel) {
    updateChannelSel.addEventListener('change', async () => {
      const channel = updateChannelSel.value === 'beta' ? 'beta' : 'stable';
      updateChannelSel.disabled = true;
      try {
        renderUpdate(await window.apex.setUpdateChannel(channel));
        showToast(channel === 'beta' ? 'Following beta builds.' : 'Following stable releases.');
      } finally {
        updateChannelSel.disabled = false;
      }
    });
  }
  if (updateCheck) {
    updateCheck.addEventListener('click', async () => {
      updateCheck.disabled = true;
      try {
        renderUpdate(await window.apex.checkForUpdate());
      } finally {
        updateCheck.disabled = false;
      }
    });
  }

  window.apex.onUpdate(renderUpdate);
  window.apex.getUpdateState().then(renderUpdate);

  // --- Boot ----------------------------------------------------------------
  window.apex.getState().then(renderAll);
  window.apex.auth.getState().then(renderAuth);
  window.apex.chatLink.status().then(renderChatState);
  void renderBindings();
  // Both read LMU's files (its controls file, its Plugins folder) and their
  // cards are hidden in iRacing mode — so no disk probe for a game not in use.
  if (IS_LMU) {
    void renderLmuBindings();
    void renderPluginStatus();
  }
  // The logo list lives on disk, not in settings, so it is fetched separately.
  window.apex.sponsorsList().then(renderSponsors);
  // Same for the lap history — files on disk, not part of app state.
  refreshWeek();
  refreshLapSync();
  // Anything the league has answered since this driver last looked. Waits on
  // the release-notes decision internally, so the two never open together.
  void checkFeedbackReplies();
})();
