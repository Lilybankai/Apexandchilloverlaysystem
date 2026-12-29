/* =========================================================================
 * peripherals-panel.js — the Peripherals tab (beta)
 * -------------------------------------------------------------------------
 * Built like the Overlays and VR tabs: a GALLERY of the devices on the rig
 * (light devices Apex drives, bass shakers, pedal haptics, and wheel screens),
 * then one DEVICE PAGE per device with its lights live on the left and the
 * settings folded on the right. Shakers and pedals share one effects page
 * (#pr-fx-page), filled for whichever rig is open. Wheel screens opens the
 * dash page (#pr-screen-page), which dash-panel.js fills; until main offers
 * the dash its card stays "Coming". A hardware-dash owner who is not on beta
 * gets that page alone (screensOnly): the rest of the tab is beta-only.
 *
 * Talks to main through window.apex.peripherals (preload.js); main runs
 * electron/peripherals/service.js, which keeps the hardware and the 30 Hz
 * light loop in a worker. This page only shows status, edits the light
 * profile (saved as you go; one profile, stretched to each device's lights)
 * and asks for previews on the hardware.
 * No colour literals in this file (test-panel-parity reads them as ids):
 * every colour comes from the saved profile and its defaults.
 * ========================================================================= */
(function () {
  'use strict';
  const L = window.APEX_PERIPHERALS_LOGIC;
  const view = document.querySelector('[data-view="peripherals"]');
  if (!L || !view) return;
  const api = window.apex && window.apex.peripherals;
  const $ = (id) => document.getElementById(id);
  const icon = (name) => (typeof window.apexIcon === 'function' ? window.apexIcon(name) : '');

  const els = {
    unavail: $('pr-unavail'), unavailText: $('pr-unavail-text'), body: $('pr-body'),
    gallery: $('pr-gallery'), detail: $('pr-device-page'),
    toggle: $('pr-toggle'), chip: $('pr-chip'), line: $('pr-line'), rescan: $('pr-rescan'), find: $('pr-find'),
    banner: $('pr-banner'), bannerText: $('pr-banner-text'),
    tele: $('pr-tele'), teleText: $('pr-tele-text'), cats: $('pr-cats'), grid: $('pr-grid'),
    devSummary: $('pr-dev-summary'), copy: $('pr-copy'),
    devList: $('pr-dev-list'), otherList: $('pr-other-list'), otherSummary: $('pr-other-summary'), other: $('pr-other'),
    back: $('pr-back'), dTitle: $('pr-d-title'), dDesc: $('pr-d-desc'), dChip: $('pr-d-chip'), dLine: $('pr-d-line'),
    dBanner: $('pr-d-banner'), dBannerText: $('pr-d-banner-text'),
    saved: $('pr-saved'), reset: $('pr-reset'), leds: $('pr-leds'),
    simRpm: $('pr-sim-rpm'), simValue: $('pr-sim-value'),
    ledName: $('pr-led-name'), swatches: $('pr-swatches'), ledColor: $('pr-led-color'), ledAt: $('pr-led-at'), identify: $('pr-identify'),
    shiftOn: $('pr-shift-on'), shiftAt: $('pr-shift-at'), shiftOwn: $('pr-shift-own'), shiftColor: $('pr-shift-color'), shiftClear: $('pr-shift-clear'),
    blueOn: $('pr-blue-on'), blueColor: $('pr-blue-color'),
    yellowOn: $('pr-yellow-on'), yellowColor: $('pr-yellow-color'),
    pitOn: $('pr-pit-on'), pitStyle: $('pr-pit-style'), pitColor: $('pr-pit-color'),
    cheqOn: $('pr-cheq-on'), cheqColor: $('pr-cheq-color'),
    previews: $('pr-previews'), previewsLabel: $('pr-previews-label'),
    sumShift: $('pr-sum-shift'), sumFlags: $('pr-sum-flags'), sumPit: $('pr-sum-pit'), sumDevice: $('pr-sum-device'),
    facts: $('pr-d-facts'), dHint: $('pr-d-hint'), forget: $('pr-forget'),
    screen: $('pr-screen-page'), screenBack: $('pr-screen-back'),
  };
  // Effects page for bass shakers and pedal haptics (shakerService.js behind both).
  const fx = {
    title: $('pr-fx-title'), desc: $('pr-fx-desc'), power: $('pr-fx-power'), live: $('pr-fx-live'),
    outputLabel: $('pr-fx-output-label'), hint: $('pr-fx-hint'), layoutLabel: $('pr-fx-layout-label'),
    found: $('pr-fx-found'), foundList: $('pr-fx-found-list'),
    page: $('pr-fx-page'), back: $('pr-fx-back'), chip: $('pr-fx-chip'), banner: $('pr-fx-banner'), bannerText: $('pr-fx-banner-text'),
    on: $('pr-fx-on'), tele: $('pr-fx-tele'), teleText: $('pr-fx-tele-text'), meters: $('pr-fx-meters'), line: $('pr-fx-line'),
    output: $('pr-fx-output'), relist: $('pr-fx-relist'), layout: $('pr-fx-layout'), master: $('pr-fx-master'), masterValue: $('pr-fx-master-value'),
    pits: $('pr-fx-pits'), count: $('pr-fx-count'), saved: $('pr-fx-saved'), list: $('pr-fx-list'),
  };

  const note = (slug) => { try { window.APEX_FEATURE_CATALOG && window.APEX_FEATURE_CATALOG.note(slug); } catch { /* never */ } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  if (!api) {
    els.body.hidden = true;
    els.unavail.hidden = false;
    els.unavailText.textContent = 'Peripherals needs the desktop app.';
    window.apexPeripherals = { shown() {}, hidden() {} };
    return;
  }

  let state = null;
  let profile = null;
  let defaults = null;
  let selected = 0;          // editor light 0..9
  let openPort = '';         // device page open for this port ('' = gallery)
  let openCard = null;       // last known card for it (kept if it unplugs)
  let filter = 'all';
  let unsubscribe = null;
  let saveTimer = null;
  let savedTimer = null;
  let devicesKey = '';
  let gridKey = '';
  let screenOpen = false;    // the Wheel screens (dash) page is showing
  let screensOnly = false;   // not on beta, but a hardware dash: that page alone
  const dashCard = () => (window.apexDash && window.apexDash.card ? window.apexDash.card() : { available: false });
  // The haptic rigs. A rig whose bridge or engine is missing (an older
  // preload) gets no card.
  const rigs = {
    shakers: { api: api.shakers || null, X: window.APEX_SHAKERS || null, view: L.shakerView },
    pedals: { api: api.pedals || null, X: window.APEX_PEDALS || null, view: L.pedalView },
  };
  for (const r of Object.values(rigs)) Object.assign(r, { state: null, unsub: null, pending: {}, sendTimer: null });
  const RIG_IDS = Object.keys(rigs).filter((id) => rigs[id].api && rigs[id].X);
  let fxRig = '';        // the rig whose effects page is open ('' = none)
  let fxBuilt = '';      // the rig the page's rows were built for
  let fxSavedTimer = null;
  let fxOutputsKey = '';

  const pct = () => { const v = Number(els.simRpm && els.simRpm.value); return Number.isFinite(v) ? v : 92; };

  // ---------------------------------------------------------------- status

  function renderStatus() {
    if (screensOnly) { els.unavail.hidden = true; els.body.hidden = true; return; }
    const v = L.statusView(state);
    els.unavail.hidden = !v.unavailable;
    els.unavailText.textContent = v.unavailable;
    els.body.hidden = !!v.unavailable;
    if (v.unavailable) return;
    els.toggle.checked = !!(state && state.enabled);
    els.chip.textContent = v.chip.text;
    els.chip.setAttribute('data-tone', v.chip.tone);
    els.line.textContent = v.line;
    els.banner.hidden = !v.banner;
    els.bannerText.textContent = v.banner;
    if (els.tele) {
      els.tele.setAttribute('data-live', state && state.telemetry ? 'true' : 'false');
      els.teleText.textContent = L.telemetryText(state);
    }
    if (els.find) {
      els.find.hidden = !(state && (state.canProbe || state.probing));
      els.find.disabled = !!(state && state.probing);
      els.find.textContent = state && state.probing ? 'Looking…' : 'Find lights';
    }
    renderGrid();
    renderDevices();
    if (openPort) renderDetail();
    if (fxRig) renderFx();
  }

  // ---------------------------------------------------------------- gallery

  function renderChips() {
    if (!els.cats || els.cats.children.length) return;
    const btns = L.CATEGORIES.map((c) => {
      const b = el('button', 'ovg__chip', c.label);
      b.type = 'button';
      b.dataset.cat = c.id;
      b.setAttribute('aria-pressed', String(c.id === filter));
      b.addEventListener('click', () => {
        filter = c.id;
        for (const x of btns) x.setAttribute('aria-pressed', String(x.dataset.cat === filter));
        gridKey = '';
        renderGrid();
      });
      return b;
    });
    els.cats.replaceChildren(...btns);
  }

  /** A row of lights as the device shows them at the Try-it RPM. */
  function barPicture(card) {
    const n = card.ledCount || (card.shape === 'round' ? L.LED_COUNT : 16);
    const bar = el('span', 'prg__bar');
    bar.dataset.shape = card.shape;
    bar.dataset.many = n > 16 ? 'true' : 'false';
    if (!profile) return bar;
    const fit = L.fitBar(profile, n);
    const p = pct();
    const lights = fit.colors.map((c, i) => {
      const s = el('span', 'prg__led');
      s.style.setProperty('--led', c);
      s.setAttribute('data-lit', p >= fit.thresholds[i] ? 'true' : 'false');
      return s;
    });
    bar.append(...lights);
    return bar;
  }

  function tile({ cls, label, stage, name, line, pills, onClick }) {
    const li = el('li', 'ovtile prtile');
    const hit = el(onClick ? 'button' : 'div', `ovtile__hit ${cls || ''}`.trim());
    if (onClick) { hit.type = 'button'; hit.addEventListener('click', onClick); } else hit.setAttribute('aria-disabled', 'true');
    if (label) hit.setAttribute('aria-label', label);
    const st = el('span', 'ovtile__stage prg__stage');
    st.append(stage);
    const body = el('span', 'ovtile__body');
    body.append(el('span', 'ovtile__name', name), el('span', 'ovtile__line', line));
    const pillWrap = el('span', 'ovtile__pills');
    for (const p of pills) { const s = el('span', 'ovpill', p.text); s.dataset.on = String(!!p.on); if (p.tone) s.dataset.tone = p.tone; pillWrap.append(s); }
    body.append(pillWrap);
    hit.append(st, body);
    li.append(hit);
    return li;
  }

  function glyph(name) {
    const g = el('span', 'ovtile__glyph prg__glyph');
    g.innerHTML = icon(name);
    return g;
  }

  function renderGrid() {
    if (!els.grid) return;
    renderChips();
    const cards = L.deviceCards(state);
    const rigViews = RIG_IDS.map((id) => [id, rigs[id].view(rigs[id].state)]);
    const dash = dashCard();
    const key = JSON.stringify([filter, cards, pct(), profile && profile.rpm, !!(state && state.canProbe), rigViews.map(([id, v]) => [id, v.chip, v.line]), dash]);
    if (key === gridKey) return;
    gridKey = key;
    const items = [];
    if (filter === 'all' || filter === 'lights') {
      for (const c of cards) {
        items.push(tile({
          cls: 'prg__device',
          label: `${c.name}: ${c.chip.text}. Open its settings`,
          stage: barPicture(c),
          name: c.name,
          line: c.line,
          pills: [{ text: c.chip.text, on: c.chip.tone === 'ok', tone: c.chip.tone }],
          onClick: () => open(c.port),
        }));
      }
    }
    for (const [id, v] of rigViews) {
      const T = L.RIG_TEXT[id];
      if (filter !== 'all' && filter !== T.category) continue;
      items.push(tile({
        cls: `prg__device prg__fx prg__${id}`,
        label: `${T.name}: ${v.chip.text}. Open their settings`,
        stage: glyph(T.icon),
        name: T.name,
        line: v.line,
        pills: [{ text: v.chip.text, on: v.chip.tone === 'ok', tone: v.chip.tone }],
        onClick: () => openFx(id),
      }));
    }
    for (const s of L.COMING) {
      if (filter !== 'all' && filter !== s.category) continue;
      if (s.id === 'screens' && dash.available) {
        items.push(tile({
          cls: 'prg__device prg__screens',
          label: `${s.name}: ${dash.chip.text}. Open the dash settings`,
          stage: glyph(s.icon),
          name: s.name,
          line: L.SCREENS_LINE,
          pills: [{ text: dash.chip.text, on: dash.chip.on, tone: dash.chip.tone }],
          onClick: () => openScreens(),
        }));
        continue;
      }
      items.push(tile({ cls: 'prg__soon', stage: glyph(s.icon), name: s.name, line: s.line, pills: [{ text: 'Coming' }] }));
    }
    if (filter === 'all' || filter === 'lights') {
      const canProbe = !!(state && state.canProbe);
      items.push(tile({
        cls: 'prg__add',
        label: canProbe ? 'Add a device: look for SimHub-compatible light bars' : 'Add a device: look again',
        stage: glyph('plus'),
        name: 'Add a device',
        line: canProbe
          ? 'Close SimHub, then press here: Apex asks your boards what they are.'
          : 'Plug it in: Apex looks every few seconds. MOZA wheels need nothing.',
        pills: [],
        onClick: () => {
          if (state && state.canProbe) { api.probe().then(onState, () => {}); note('action:peripherals.find'); } else api.rescan().then(onState, () => {});
        },
      }));
    }
    els.grid.replaceChildren(...items);
  }

  // ------------------------------------------------------------ device list

  function deviceRow(d) {
    const li = el('li', 'pr-dev');
    const meta = el('span', 'pr-dev__meta', [d.brand, `${d.vid}:${d.pid}`, d.port].filter(Boolean).join(' · '));
    const chip = el('span', 'chip pr-dev__chip', L.SUPPORT_TEXT[d.support] || d.support);
    chip.setAttribute('data-tone', L.SUPPORT_TONE[d.support] || 'muted');
    li.append(el('span', 'pr-dev__name', d.name), chip, meta, el('span', 'pr-dev__note', d.note || ''));
    return li;
  }

  function renderDevices() {
    const devices = (state && state.devices) || [];
    const key = JSON.stringify(devices.map((d) => [d.key, d.support, d.port, d.note, d.driver]));
    if (key === devicesKey) return;
    devicesKey = key;
    const g = L.groupDevices(devices);
    if (g.known.length) els.devList.replaceChildren(...g.known.map(deviceRow));
    else { const li = el('li', 'pr-dev pr-dev--empty', 'No sim-racing hardware recognised yet.'); els.devList.replaceChildren(li); }
    els.otherList.replaceChildren(...g.other.map(deviceRow));
    els.other.hidden = !g.other.length;
    els.otherSummary.textContent = `Other USB devices (${g.other.length})`;
    if (els.devSummary) {
      const driven = devices.filter((d) => d.support === 'supported').length;
      els.devSummary.textContent = `Everything plugged in (${devices.length}) · ${driven} supported`;
    }
  }

  // ------------------------------------------------------------ device page

  function open(port) {
    openPort = port;
    openCard = L.deviceCards(state).find((c) => c.port === port) || null;
    els.gallery.hidden = true;
    els.detail.hidden = false;
    renderDetail();
    renderEditor();
  }
  /** The Wheel screens page: the dash, filled by dash-panel.js. */
  function openScreens() {
    if (!els.screen) return;
    openPort = '';
    if (fxRig) { const id = fxRig; fxRig = ''; rigs[id].api.page(false).then((st) => onRig(id, st), () => {}); }
    if (fx.page) fx.page.hidden = true;
    els.gallery.hidden = true;
    els.detail.hidden = true;
    els.screen.hidden = false;
    screenOpen = true;
    note('action:peripherals.screens');
  }

  /** Beta lost but a hardware dash owned: show the Wheel screens page on its own. */
  function applyMode(only) {
    const next = !!only;
    if (next === screensOnly) return;
    screensOnly = next;
    if (els.screenBack) els.screenBack.hidden = screensOnly;
    if (screensOnly) { openScreens(); renderStatus(); return; }
    close();
    renderStatus();
  }

  function close() {
    if (screensOnly) return;
    openPort = '';
    screenOpen = false;
    if (els.screen) els.screen.hidden = true;
    if (fxRig) { const id = fxRig; fxRig = ''; rigs[id].api.page(false).then((st) => onRig(id, st), () => {}); }
    if (fx.page) fx.page.hidden = true;
    els.detail.hidden = true;
    els.gallery.hidden = false;
    gridKey = '';
    renderGrid();
  }

  const deviceWord = (card) => (card && (card.driver === 'moza' || card.driver === 'fanatec') ? 'wheel' : 'light bar');

  function renderDetail() {
    if (!openPort) return;
    const card = L.deviceCards(state).find((c) => c.port === openPort) || openCard;
    if (!card) { close(); return; }
    openCard = card;
    const v = L.deviceView(state, openPort);
    els.dTitle.textContent = card.name;
    els.dDesc.textContent = card.line;
    els.dChip.textContent = v.chip.text;
    els.dChip.setAttribute('data-tone', v.chip.tone);
    els.dBanner.hidden = !v.banner;
    els.dBannerText.textContent = v.banner;
    els.previewsLabel.textContent = `Show on the ${deviceWord(card)}`;
    els.identify.textContent = `Find this light on the ${deviceWord(card)}`;
    const facts = L.deviceFacts(card, state);
    els.facts.replaceChildren(...facts.flatMap(([k, val]) => [el('dt', '', k), el('dd', '', val)]));
    els.sumDevice.textContent = [card.driver === 'fanatec' ? 'USB' : card.port, card.ledCount ? `${card.ledCount} lights` : ''].filter(Boolean).join(' · ');
    els.dHint.textContent = card.driver === 'moza'
      ? 'When Apex closes, the wheel gets its own light settings back.'
      : card.driver === 'fanatec'
        ? 'Turn off rev lights in FanaLab (and in the game) so they don’t fight Apex. When Apex closes it switches the lights off and hands them back.'
        : 'Apex found this board by asking it, and connects to it by itself from now on.';
    els.forget.hidden = card.driver !== 'simhub';
    els.dLine.textContent = v.line || 'Drag to see where each light comes on. Click a light to change it.';
    renderLeds();
  }

  // ---------------------------------------------------------------- editor

  function deviceCount() {
    const c = openCard;
    if (!c) return L.LED_COUNT;
    return c.ledCount || (c.shape === 'round' ? L.LED_COUNT : 16);
  }

  function renderLeds() {
    if (!profile) return;
    const p = pct();
    els.simValue.textContent = `${p}%`;
    const n = deviceCount();
    const fit = L.fitBar(profile, n);
    if (els.leds.children.length !== n) {
      const btns = [];
      for (let i = 0; i < n; i++) {
        const b = el('button', 'pr-led');
        b.type = 'button';
        b.dataset.index = String(i);
        b.addEventListener('click', () => { selected = L.editorIndex(i, n); renderEditor(); });
        btns.push(b);
      }
      els.leds.replaceChildren(...btns);
    }
    els.leds.setAttribute('data-shape', openCard ? openCard.shape : 'round');
    els.leds.setAttribute('data-many', n > 16 ? 'true' : 'false');
    Array.from(els.leds.children).forEach((b, i) => {
      const ed = L.editorIndex(i, n);
      b.style.setProperty('--led', fit.colors[i]);
      b.setAttribute('data-lit', p >= fit.thresholds[i] ? 'true' : 'false');
      b.setAttribute('aria-pressed', ed === selected ? 'true' : 'false');
      b.setAttribute('aria-label', `Light ${i + 1}: on at ${fit.thresholds[i]}%`);
      b.title = `Light ${i + 1}: on at ${fit.thresholds[i]}%`;
    });
  }

  /** Quick colours: the default bar's and flags' colours, no literals here. */
  function renderSwatches() {
    if (!els.swatches || !defaults) return;
    const pal = [];
    for (const c of [...defaults.rpm.colors, defaults.chequered.color]) if (!pal.includes(c)) pal.push(c);
    if (els.swatches.children.length !== pal.length) {
      els.swatches.replaceChildren(...pal.map((c, k) => {
        const b = el('button', 'pr-swatch');
        b.type = 'button';
        b.dataset.color = c;
        b.setAttribute('aria-label', `Quick colour ${k + 1}`);
        b.title = c;
        b.style.setProperty('--swatch', c);
        b.addEventListener('click', () => { profile.rpm.colors[selected] = b.dataset.color; changed(); });
        return b;
      }));
    }
    Array.from(els.swatches.children).forEach((b) => b.setAttribute('aria-pressed', profile && b.dataset.color === profile.rpm.colors[selected] ? 'true' : 'false'));
  }

  function renderEditor() {
    if (!profile) return;
    renderLeds();
    renderSwatches();
    els.ledName.textContent = `Light ${selected + 1}`;
    els.ledColor.value = profile.rpm.colors[selected];
    els.ledAt.value = String(profile.rpm.thresholds[selected]);
    els.shiftOn.checked = profile.shift.enabled;
    els.shiftAt.value = String(profile.shift.atPct);
    els.shiftOwn.checked = !profile.shift.color;
    els.shiftClear.checked = profile.shift.clearOnUpshift;
    els.shiftColor.disabled = !profile.shift.color;
    if (profile.shift.color) els.shiftColor.value = profile.shift.color;
    els.blueOn.checked = profile.blueFlag.enabled; els.blueColor.value = profile.blueFlag.color;
    els.yellowOn.checked = profile.yellowFlag.enabled; els.yellowColor.value = profile.yellowFlag.color;
    els.pitOn.checked = profile.pitLimiter.enabled; els.pitColor.value = profile.pitLimiter.color; els.pitStyle.value = profile.pitLimiter.style;
    els.cheqOn.checked = profile.chequered.enabled; els.cheqColor.value = profile.chequered.color;
    els.sumShift.textContent = profile.shift.enabled ? `at ${profile.shift.atPct}%` : 'off';
    const flags = [['blueFlag', 'blue'], ['yellowFlag', 'yellow'], ['chequered', 'chequered']].filter(([k]) => profile[k].enabled).map(([, w]) => w);
    els.sumFlags.textContent = flags.length ? flags.join(', ') : 'off';
    els.sumPit.textContent = profile.pitLimiter.enabled ? profile.pitLimiter.style : 'off';
  }

  function changed() {
    renderEditor();
    gridKey = '';
    clearTimeout(saveTimer);
    els.saved.textContent = '';
    saveTimer = setTimeout(() => {
      api.saveProfile(profile).then((p) => {
        if (p) profile = p;
        els.saved.textContent = 'Saved';
        clearTimeout(savedTimer);
        savedTimer = setTimeout(() => { els.saved.textContent = ''; }, 1500);
        note('action:peripherals.edit');
      }, () => { els.saved.textContent = 'Couldn’t save'; });
    }, 350);
  }

  function onState(next) {
    state = next;
    renderStatus();
  }

  const bind = (e, ev, fn) => { if (e) e.addEventListener(ev, fn); };
  const num = (e, fallback) => { const v = Number(e.value); return Number.isFinite(v) ? v : fallback; };

  bind(els.simRpm, 'input', () => { renderLeds(); gridKey = ''; });
  bind(els.ledColor, 'input', () => { profile.rpm.colors[selected] = els.ledColor.value; changed(); });
  bind(els.ledAt, 'change', () => { profile.rpm.thresholds[selected] = Math.max(0, Math.min(100, num(els.ledAt, profile.rpm.thresholds[selected]))); changed(); });
  bind(els.identify, 'click', () => { api.preview('identify', profile, selected); });
  bind(els.shiftOn, 'change', () => { profile.shift.enabled = els.shiftOn.checked; changed(); });
  bind(els.shiftClear, 'change', () => { profile.shift.clearOnUpshift = els.shiftClear.checked; changed(); });
  bind(els.shiftAt, 'change', () => { profile.shift.atPct = Math.max(50, Math.min(100, num(els.shiftAt, profile.shift.atPct))); changed(); });
  bind(els.shiftOwn, 'change', () => {
    profile.shift.color = els.shiftOwn.checked ? '' : (els.shiftColor.value || profile.pitLimiter.color);
    changed();
  });
  bind(els.shiftColor, 'input', () => { if (!els.shiftOwn.checked) { profile.shift.color = els.shiftColor.value; changed(); } });
  const flag = (on, color, key) => {
    bind(on, 'change', () => { profile[key].enabled = on.checked; changed(); });
    bind(color, 'input', () => { profile[key].color = color.value; changed(); });
  };
  flag(els.blueOn, els.blueColor, 'blueFlag');
  flag(els.yellowOn, els.yellowColor, 'yellowFlag');
  flag(els.pitOn, els.pitColor, 'pitLimiter');
  flag(els.cheqOn, els.cheqColor, 'chequered');
  bind(els.pitStyle, 'change', () => { profile.pitLimiter.style = els.pitStyle.value; changed(); });
  bind(els.reset, 'click', () => {
    api.resetProfile().then((p) => { profile = p || (defaults && JSON.parse(JSON.stringify(defaults))); gridKey = ''; renderEditor(); els.saved.textContent = 'Back to default'; });
  });
  els.previews.querySelectorAll('[data-preview]').forEach((b) => {
    bind(b, 'click', () => { api.preview(b.dataset.preview, profile); note('action:peripherals.preview'); });
  });
  bind(els.toggle, 'change', () => {
    const on = els.toggle.checked;
    api.setEnabled(on).then(onState, () => {});
    if (on) note('action:peripherals.on');
  });
  bind(els.screenBack, 'click', () => close());
  window.addEventListener('apex:dash-state', () => {
    // The dash was withdrawn (signed out, beta left) while its page was open.
    if (screenOpen && !screensOnly && !dashCard().available) close();
    gridKey = '';
    renderGrid();
  });
  window.addEventListener('apex:peripherals-mode', (e) => applyMode(e.detail && e.detail.screensOnly));
  bind(els.rescan, 'click', () => { api.rescan().then(onState, () => {}); });
  bind(els.find, 'click', () => { api.probe().then(onState, () => {}); note('action:peripherals.find'); });
  bind(els.back, 'click', close);
  bind(els.forget, 'click', () => {
    const port = openPort;
    api.forget(port).then((s) => { onState(s); close(); }, () => {});
  });
  bind(els.copy, 'click', () => {
    const text = L.devicesText((state && state.devices) || []);
    const done = () => { els.copy.textContent = 'Copied'; setTimeout(() => { els.copy.textContent = 'Copy list'; }, 1500); };
    try { navigator.clipboard.writeText(text).then(done, () => {}); } catch { /* no clipboard */ }
  });

  // ------------------------------------------------ shakers + pedals page

  function openFx(id) {
    const rig = rigs[id || 'shakers'];
    if (!rig || !RIG_IDS.includes(id || 'shakers') || !fx.page) return;
    const prev = fxRig;
    fxRig = id || 'shakers';
    if (prev && prev !== fxRig) rigs[prev].api.page(false).then((st) => onRig(prev, st), () => {});
    openPort = '';
    els.gallery.hidden = true;
    els.detail.hidden = true;
    fx.page.hidden = false;
    fx.page.setAttribute('data-rig', fxRig);
    rig.api.page(true).then((st) => onRig(fxRig, st), () => {});
    renderFx();
    note(`action:peripherals.${fxRig}`);
  }

  function onRig(id, next) {
    const rig = rigs[id];
    if (!next || !rig) return;
    rig.state = next;
    // a change still on its way to main wins over an older echo
    if (Object.keys(rig.pending).length) rig.state = { ...rig.state, settings: rig.X.applyPatch(rig.state.settings, rig.pending) };
    renderGrid();
    if (fxRig === id) renderFx();
  }

  function mergePatch(a, b) {
    const out = { ...a, ...b };
    if (a.effects || b.effects) {
      out.effects = { ...(a.effects || {}) };
      for (const [id, v] of Object.entries(b.effects || {})) out.effects[id] = { ...(out.effects[id] || {}), ...v };
    }
    return out;
  }

  function fxChange(patch, now) {
    const id = fxRig;
    const rig = rigs[id];
    if (!rig || !rig.state) return;
    rig.pending = mergePatch(rig.pending, patch);
    rig.state = { ...rig.state, settings: rig.X.applyPatch(rig.state.settings, patch) };
    renderFx();
    renderGrid();
    clearTimeout(rig.sendTimer);
    const send = () => {
      const p = rig.pending;
      rig.pending = {};
      rig.api.setConfig(p).then((st) => {
        onRig(id, st);
        if (fx.saved && fxRig === id) {
          fx.saved.textContent = 'Saved';
          clearTimeout(fxSavedTimer);
          fxSavedTimer = setTimeout(() => { fx.saved.textContent = ''; }, 1500);
        }
      }, () => { if (fx.saved) fx.saved.textContent = 'Couldn’t save'; });
    };
    if (now) send(); else rig.sendTimer = setTimeout(send, 200);
  }

  function renderFxOutputs(st) {
    const s = st.settings;
    const outs = st.outputs || [];
    const missing = !st.output && (s.deviceId || s.deviceLabel) ? (s.deviceLabel || 'The output you picked') : '';
    const key = JSON.stringify([fxRig, outs, missing]);
    if (key !== fxOutputsKey) {
      fxOutputsKey = key;
      const opts = [];
      const first = el('option', '', outs.length ? 'Pick a sound output…' : 'No sound outputs found');
      first.value = '';
      opts.push(first);
      if (missing) { const o = el('option', '', `${missing} (not plugged in)`); o.value = '__missing'; opts.push(o); }
      for (const o of outs) { const opt = el('option', '', o.label); opt.value = o.deviceId; opts.push(opt); }
      fx.output.replaceChildren(...opts);
    }
    fx.output.value = st.output ? st.output.deviceId : (missing ? '__missing' : '');
  }

  /** The words and layout choices that differ between the rigs. */
  function fillFxText(T) {
    const set = (node, text) => { if (node) node.textContent = text; };
    set(fx.title, T.name);
    set(fx.desc, T.desc);
    set(fx.power, T.power);
    set(fx.live, T.live);
    set(fx.outputLabel, T.output);
    set(fx.hint, T.hint);
    set(fx.layoutLabel, T.layout);
    fx.layout.replaceChildren(...T.layouts.map(([value, text]) => { const o = el('option', '', text); o.value = value; return o; }));
  }

  function buildFxRows(st) {
    if (fxBuilt === fxRig && fx.list.children.length === st.effects.length) return;
    fxBuilt = fxRig;
    fillFxText(L.RIG_TEXT[fxRig]);
    const rows = st.effects.map((e) => {
      const li = el('li', 'prfx__fx');
      li.dataset.id = e.id;
      const sw = el('label', 'switch prfx__switch');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.setAttribute('aria-label', `${e.name} on`);
      cb.addEventListener('change', () => fxChange({ effects: { [e.id]: { on: cb.checked } } }, true));
      const track = el('span', 'switch__track');
      track.append(el('span', 'switch__thumb'));
      sw.append(cb, track);
      const text = el('span', 'prfx__fx-text');
      text.append(el('span', 'prfx__fx-name', e.name), el('span', 'prfx__fx-from', `${e.from} → ${e.feel}`));
      const range = el('input', 'field__range prfx__fx-range');
      range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1';
      range.setAttribute('aria-label', `${e.name} strength`);
      const val = el('span', 'pr-sim__value prfx__fx-value', '');
      range.addEventListener('input', () => { val.textContent = `${range.value}%`; fxChange({ effects: { [e.id]: { strength: Number(range.value) } } }); });
      const btn = el('button', 'btn btn--sm prfx__feel', 'Feel it');
      btn.type = 'button';
      btn.addEventListener('click', () => { if (fxRig) rigs[fxRig].api.feel(e.id); note('action:peripherals.feel'); });
      li.append(sw, text, range, val, btn);
      return li;
    });
    fx.list.replaceChildren(...rows);
    const meters = st.effects.map((e) => {
      const row = el('div', 'prfx__meter');
      row.setAttribute('role', 'listitem');
      row.dataset.id = e.id;
      const bar = el('span', 'prfx__meter-bar');
      bar.append(el('span', 'prfx__meter-fill'));
      row.append(el('span', 'prfx__meter-name', e.name), bar);
      return row;
    });
    fx.meters.replaceChildren(...meters);
  }

  /** Pedals page only: motorised pedals seen on USB, left to their own app. */
  function renderFound() {
    if (!fx.found) return;
    const found = fxRig === 'pedals' ? L.pedalHardware((state && state.devices) || []) : [];
    fx.found.hidden = !found.length;
    if (!found.length) { fx.foundList.replaceChildren(); return; }
    fx.foundList.replaceChildren(...found.map((f) => {
      const li = el('li', 'prfx__found-item');
      li.append(el('span', 'prfx__found-name', f.name), el('span', 'prfx__found-note', f.note));
      return li;
    }));
  }

  function renderFx() {
    const rig = rigs[fxRig];
    if (!fx.page || !rig || !rig.state || !rig.state.settings) return;
    const st = rig.state;
    const s = st.settings;
    const v = rig.view(st);
    buildFxRows(st);
    fx.chip.textContent = v.chip.text;
    fx.chip.setAttribute('data-tone', v.chip.tone);
    fx.banner.hidden = !v.banner;
    fx.bannerText.textContent = v.banner;
    fx.line.textContent = v.caption;
    fx.on.checked = s.enabled;
    fx.tele.setAttribute('data-live', st.live ? 'true' : 'false');
    fx.teleText.textContent = st.live ? 'Telemetry live' : (state && state.telemetry ? 'Telemetry on' : 'No telemetry');
    renderFxOutputs(st);
    fx.layout.value = s.layout;
    if (document.activeElement !== fx.master) fx.master.value = String(s.master);
    fx.masterValue.textContent = `${s.master}%`;
    fx.pits.checked = s.offInPits;
    let on = 0;
    Array.from(fx.list.children).forEach((li) => {
      const e = s.effects[li.dataset.id];
      if (!e) return;
      if (e.on) on += 1;
      const [sw, , range, val, btn] = li.children;
      sw.children[0].checked = e.on;
      if (document.activeElement !== range) range.value = String(e.strength);
      val.textContent = `${e.strength}%`;
      li.setAttribute('data-on', e.on ? 'true' : 'false');
      btn.disabled = !st.output;
    });
    fx.count.textContent = `${on} on`;
    const m = st.meters || {};
    Array.from(fx.meters.children).forEach((row) => {
      const lvl = Math.max(0, Math.min(1, Number(m[row.dataset.id]) || 0));
      row.children[1].children[0].style.setProperty('--level', String(lvl));
      row.setAttribute('data-on', s.effects[row.dataset.id] && s.effects[row.dataset.id].on ? 'true' : 'false');
    });
    renderFound();
  }

  bind(fx.back, 'click', close);
  bind(fx.on, 'change', () => { fxChange({ enabled: fx.on.checked }, true); if (fx.on.checked && fxRig) note(`action:peripherals.${fxRig}-on`); });
  bind(fx.output, 'change', () => { if (fx.output.value !== '__missing') fxChange({ deviceId: fx.output.value }, true); });
  bind(fx.relist, 'click', () => { const id = fxRig; if (id) rigs[id].api.outputs().then((st) => onRig(id, st), () => {}); });
  bind(fx.layout, 'change', () => fxChange({ layout: fx.layout.value }, true));
  bind(fx.master, 'input', () => fxChange({ master: Number(fx.master.value) }));
  bind(fx.pits, 'change', () => fxChange({ offInPits: fx.pits.checked }, true));

  // ------------------------------------------------------------- lifecycle

  function shown() {
    if (!unsubscribe) unsubscribe = api.onState(onState);
    for (const id of RIG_IDS) {
      const rig = rigs[id];
      if (!rig.unsub) rig.unsub = rig.api.onState((st) => onRig(id, st));
      rig.api.getState().then((st) => onRig(id, st), () => {});
      if (fxRig === id) rig.api.page(true).then((st) => onRig(id, st), () => {});
    }
    api.getState().then(onState, () => {});
    api.getProfile().then((r) => {
      if (!r) return;
      profile = r.profile; defaults = r.defaults;
      gridKey = '';
      renderEditor();
      renderGrid();
    }, () => {});
  }
  function hidden() {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    for (const id of RIG_IDS) {
      const rig = rigs[id];
      if (rig.unsub) { rig.unsub(); rig.unsub = null; }
      if (fxRig === id) rig.api.page(false).then(() => {}, () => {});
    }
  }
  window.apexPeripherals = { shown, hidden, open, close, openFx };
  if (view.getAttribute('data-active') === 'true') shown();
})();
