/* =========================================================================
 * peripherals-panel.js — the Peripherals tab (beta)
 * -------------------------------------------------------------------------
 * Talks to main through window.apex.peripherals (preload.js); main runs
 * electron/peripherals/service.js, which keeps the hardware and the 30 Hz
 * light loop in a worker. This page only shows status, edits the light
 * profile (saved as you go) and asks for previews on the wheel.
 * No colour literals in this file (test-panel-parity reads them as ids):
 * every colour comes from the saved profile.
 * ========================================================================= */
(function () {
  'use strict';
  const L = window.APEX_PERIPHERALS_LOGIC;
  const view = document.querySelector('[data-view="peripherals"]');
  if (!L || !view) return;
  const api = window.apex && window.apex.peripherals;
  const $ = (id) => document.getElementById(id);

  const els = {
    unavail: $('pr-unavail'), unavailText: $('pr-unavail-text'), body: $('pr-body'),
    toggle: $('pr-toggle'), chip: $('pr-chip'), line: $('pr-line'), rescan: $('pr-rescan'),
    banner: $('pr-banner'), bannerText: $('pr-banner-text'),
    saved: $('pr-saved'), reset: $('pr-reset'), leds: $('pr-leds'),
    simRpm: $('pr-sim-rpm'), simValue: $('pr-sim-value'),
    ledName: $('pr-led-name'), ledColor: $('pr-led-color'), ledAt: $('pr-led-at'), identify: $('pr-identify'),
    shiftOn: $('pr-shift-on'), shiftAt: $('pr-shift-at'), shiftOwn: $('pr-shift-own'), shiftColor: $('pr-shift-color'),
    blueOn: $('pr-blue-on'), blueColor: $('pr-blue-color'),
    yellowOn: $('pr-yellow-on'), yellowColor: $('pr-yellow-color'),
    pitOn: $('pr-pit-on'), pitStyle: $('pr-pit-style'), pitColor: $('pr-pit-color'),
    cheqOn: $('pr-cheq-on'), cheqColor: $('pr-cheq-color'),
    previews: $('pr-previews'), copy: $('pr-copy'), find: $('pr-find'),
    devList: $('pr-dev-list'), otherList: $('pr-other-list'), otherSummary: $('pr-other-summary'), other: $('pr-other'),
  };

  const note = (slug) => { try { window.APEX_FEATURE_CATALOG && window.APEX_FEATURE_CATALOG.note(slug); } catch { /* never */ } };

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
  let selected = 0;
  let unsubscribe = null;
  let saveTimer = null;
  let savedTimer = null;
  let devicesKey = '';

  // ---------------------------------------------------------------- status

  function renderStatus() {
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
    if (els.find) {
      els.find.hidden = !(state && (state.canProbe || state.probing));
      els.find.disabled = !!(state && state.probing);
      els.find.textContent = state && state.probing ? 'Looking…' : 'Find lights';
    }
    renderDevices();
  }

  function deviceRow(d) {
    const li = document.createElement('li');
    li.className = 'pr-dev';
    const name = document.createElement('span');
    name.className = 'pr-dev__name';
    name.textContent = d.name;
    const meta = document.createElement('span');
    meta.className = 'pr-dev__meta';
    meta.textContent = [d.brand, `${d.vid}:${d.pid}`, d.port].filter(Boolean).join(' · ');
    const chip = document.createElement('span');
    chip.className = 'chip pr-dev__chip';
    chip.setAttribute('data-tone', L.SUPPORT_TONE[d.support] || 'muted');
    chip.textContent = L.SUPPORT_TEXT[d.support] || d.support;
    const noteEl = document.createElement('span');
    noteEl.className = 'pr-dev__note';
    noteEl.textContent = d.note || '';
    li.append(name, chip, meta, noteEl);
    if (d.driver === 'simhub' && d.support === 'supported' && d.port) {
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'btn btn--ghost btn--sm pr-dev__forget';
      stop.textContent = 'Stop using';
      stop.title = 'Apex stops driving this board and won’t connect to it again';
      stop.addEventListener('click', () => { api.forget(d.port).then(onState, () => {}); });
      li.append(stop);
    }
    return li;
  }

  function renderDevices() {
    const devices = (state && state.devices) || [];
    const key = JSON.stringify(devices.map((d) => [d.key, d.support, d.port, d.note, d.driver]));
    if (key === devicesKey) return;
    devicesKey = key;
    const g = L.groupDevices(devices);
    if (g.known.length) els.devList.replaceChildren(...g.known.map(deviceRow));
    else {
      const li = document.createElement('li');
      li.className = 'pr-dev pr-dev--empty';
      li.textContent = 'No sim-racing hardware recognised yet.';
      els.devList.replaceChildren(li);
    }
    els.otherList.replaceChildren(...g.other.map(deviceRow));
    els.other.hidden = !g.other.length;
    els.otherSummary.textContent = `Other USB devices (${g.other.length})`;
  }

  function onState(next) {
    state = next;
    renderStatus();
  }

  // ---------------------------------------------------------------- editor

  function renderLeds() {
    if (!profile) return;
    const pct = Number(els.simRpm.value);
    els.simValue.textContent = `${pct}%`;
    const mask = L.litMask(profile.rpm.thresholds, pct);
    if (els.leds.children.length !== L.LED_COUNT) {
      const btns = [];
      for (let i = 0; i < L.LED_COUNT; i++) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pr-led';
        b.dataset.index = String(i);
        b.setAttribute('aria-label', `Light ${i + 1}`);
        b.addEventListener('click', () => { selected = i; renderEditor(); });
        btns.push(b);
      }
      els.leds.replaceChildren(...btns);
    }
    Array.from(els.leds.children).forEach((b, i) => {
      b.style.setProperty('--led', profile.rpm.colors[i]);
      b.setAttribute('data-lit', (mask >> i) & 1 ? 'true' : 'false');
      b.setAttribute('aria-pressed', i === selected ? 'true' : 'false');
      b.title = `Light ${i + 1}: on at ${profile.rpm.thresholds[i]}%`;
    });
  }

  function renderEditor() {
    if (!profile) return;
    renderLeds();
    els.ledName.textContent = `Light ${selected + 1}`;
    els.ledColor.value = profile.rpm.colors[selected];
    els.ledAt.value = String(profile.rpm.thresholds[selected]);
    els.shiftOn.checked = profile.shift.enabled;
    els.shiftAt.value = String(profile.shift.atPct);
    els.shiftOwn.checked = !profile.shift.color;
    els.shiftColor.disabled = !profile.shift.color;
    if (profile.shift.color) els.shiftColor.value = profile.shift.color;
    els.blueOn.checked = profile.blueFlag.enabled; els.blueColor.value = profile.blueFlag.color;
    els.yellowOn.checked = profile.yellowFlag.enabled; els.yellowColor.value = profile.yellowFlag.color;
    els.pitOn.checked = profile.pitLimiter.enabled; els.pitColor.value = profile.pitLimiter.color; els.pitStyle.value = profile.pitLimiter.style;
    els.cheqOn.checked = profile.chequered.enabled; els.cheqColor.value = profile.chequered.color;
  }

  function changed() {
    renderEditor();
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

  const bind = (el, ev, fn) => el.addEventListener(ev, fn);
  const num = (el, fallback) => { const v = Number(el.value); return Number.isFinite(v) ? v : fallback; };

  bind(els.simRpm, 'input', renderLeds);
  bind(els.ledColor, 'input', () => { profile.rpm.colors[selected] = els.ledColor.value; changed(); });
  bind(els.ledAt, 'change', () => { profile.rpm.thresholds[selected] = Math.max(0, Math.min(100, num(els.ledAt, profile.rpm.thresholds[selected]))); changed(); });
  bind(els.identify, 'click', () => { api.preview('identify', profile, selected); });
  bind(els.shiftOn, 'change', () => { profile.shift.enabled = els.shiftOn.checked; changed(); });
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
    api.resetProfile().then((p) => { profile = p || (defaults && JSON.parse(JSON.stringify(defaults))); renderEditor(); els.saved.textContent = 'Back to default'; });
  });
  els.previews.querySelectorAll('[data-preview]').forEach((b) => {
    bind(b, 'click', () => { api.preview(b.dataset.preview, profile); note('action:peripherals.preview'); });
  });
  bind(els.toggle, 'change', () => {
    const on = els.toggle.checked;
    api.setEnabled(on).then(onState, () => {});
    if (on) note('action:peripherals.on');
  });
  bind(els.rescan, 'click', () => { api.rescan().then(onState, () => {}); });
  bind(els.find, 'click', () => { api.probe().then(onState, () => {}); note('action:peripherals.find'); });
  bind(els.copy, 'click', () => {
    const text = L.devicesText((state && state.devices) || []);
    const done = () => { els.copy.textContent = 'Copied'; setTimeout(() => { els.copy.textContent = 'Copy list'; }, 1500); };
    try { navigator.clipboard.writeText(text).then(done, () => {}); } catch { /* no clipboard */ }
  });

  // ------------------------------------------------------------- lifecycle

  function shown() {
    if (!unsubscribe) unsubscribe = api.onState(onState);
    api.getState().then(onState, () => {});
    api.getProfile().then((r) => {
      if (!r) return;
      profile = r.profile; defaults = r.defaults;
      renderEditor();
    }, () => {});
  }
  function hidden() {
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
  }
  window.apexPeripherals = { shown, hidden };
  if (view.getAttribute('data-active') === 'true') shown();
})();
