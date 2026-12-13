/**
 * skin-designer.js — Settings ▸ Your overlay skin: a partner designs their own.
 * -----------------------------------------------------------------------------
 * "The user that we assign as a partner can design their own overlays with a
 * nice, easy to use user interface ... and they can see what it changes on the
 * overlays." (Carl, 2026-12-13.)
 *
 * WHO. Only a PARTNER — the account that owns an active, un-revoked partner
 * code. main.js hands the panel `design` inside the skins state
 * (electron/partner-skins.js designState, from my_partner_skin_get()); for
 * anyone else it is { partner:false } and this file draws nothing at all: the
 * card slot stays empty and the page is never built. Drivers who joined with
 * the code keep picking the skin in Look (partner-skins.js), nothing more.
 *
 * WHAT. A card in Settings ▸ Display opens a full page built like an Overlays
 * widget page (overlay-gallery.js; the same .ovd classes from hub.css): back
 * link, title + lead, a big live preview on the left, settings in accordion
 * sections on the right.
 *
 *   - Start from Apex, Bold or Clean (swatch cards), then tweak.
 *   - Colours: five friendly pickers (Accent, Background, Rows, Text, Your row);
 *     every other colour follows from them (ApexSkin.deriveColors) unless set
 *     by hand in the Advanced fold.
 *   - Text: the font as a list drawn in each font; italic / capitals for names
 *     and for titles.
 *   - Shape: corner radius, header bar or label, your row as a bar or a pill.
 *   - Logo: drag and drop or choose, where it goes, remove (downscaled exactly
 *     like the admin editor's, ApexPartnerSkins.readLogo).
 *   - Readability warnings in plain words; Undo; Reset to last saved; Publish,
 *     with a line saying who will see it.
 *
 * SEEING IT. The preview is the REAL widget page (widget.html, the page OBS
 * loads) in an iframe, handed the draft over postMessage on every change
 * (appearance.js ?skinpreview=1), over one of the gallery's track backdrops,
 * with chips to switch widget. "Show on my overlays while I edit" also puts the
 * draft on the partner's own live overlays (in game, OBS, VR) through the
 * normal appearance path (skins:draft); switching it off, leaving the page or
 * a reload of the panel goes back to the saved choice. Publishing also selects
 * the partner's skin for themselves in Look.
 *
 * LEAVING with unsaved changes asks first (window.apexConfirm — never
 * window.prompt): the back link here, and any tab change through
 * control-panel.js showView (ApexSkinDesigner.leave).
 *
 * Exposes window.ApexSkinDesigner = { open, close, isOpen, leave, status, refresh }
 * and, for scripts/test-partner-skins.js, the DOM-free helpers in `_pure`.
 */
(function () {
  'use strict';

  const root = typeof window !== 'undefined' ? window : {};
  const Skin = root.ApexSkin;

  /* ======================================================================= */
  /*  DOM-free helpers (tested in a vm)                                      */
  /* ======================================================================= */

  /** The "who will see it" line under Publish. */
  function whoSees(drivers) {
    const n = Number.isFinite(Number(drivers)) ? Math.max(0, Math.floor(Number(drivers))) : 0;
    if (n === 0) return 'You, and every driver who joins with your code, can pick it in Look.';
    if (n === 1) return 'You and the 1 driver who joined with your code can pick it in Look.';
    return `You and the ${n} drivers who joined with your code can pick it in Look.`;
  }

  /**
   * The designer's working copy from what the cloud saved (or a preset when
   * nothing is saved yet). `manual` = colours that look set by hand, which a
   * friendly-colour change keeps.
   */
  function workFrom(design) {
    const d = design || {};
    const saved = d.skin ? Skin.normalizeSkin({ ...d.skin, logo: null }, { id: d.code }) : null;
    const skin = saved || Skin.normalizeSkin({ ...Skin.PRESETS.bold, name: d.code || 'My skin', logo: null });
    const logo = typeof d.logo === 'string' && Skin.LOGO_DATA_RE.test(d.logo) ? d.logo : null;
    const placement = Skin.PLACEMENTS.indexOf(d.placement) >= 0 ? d.placement : 'header-right';
    return {
      skin,
      logo,
      placement: logo ? placement : placement === 'none' ? 'none' : 'header-right',
      manual: saved ? Skin.manualColors(saved.colors, saved.headers.style) : [],
      preset: saved ? '' : 'bold',
    };
  }

  /** A stable fingerprint of a working copy: "dirty" is fingerprint ≠ saved. */
  function fingerprint(w) {
    const s = w.skin;
    return JSON.stringify([
      s.name, s.colors, s.font, s.names, s.headers, s.radius, s.playerRow,
      w.logo || '', w.logo ? w.placement : 'none',
    ]);
  }

  /** The skin the preview and the live draft draw: the logo folded in. */
  function draftSkin(w) {
    return Skin.normalizeSkin({
      ...w.skin,
      logo: w.logo && w.placement !== 'none' ? { placement: w.placement, data: w.logo } : null,
    });
  }

  /** A friendly colour changed: set it, re-derive what was not set by hand. */
  function setFriendly(w, key, value) {
    const v = Skin.hex(value);
    if (!v) return w;
    const colors = { ...w.skin.colors, [key]: v };
    const manual = w.manual.filter((k) => k !== key);
    return { ...w, preset: '', manual, skin: { ...w.skin, colors: Skin.rederive(colors, w.skin.headers.style, manual) } };
  }

  /** An Advanced colour changed: set it and remember it was set by hand. */
  function setManual(w, key, value) {
    const v = Skin.hex(value);
    if (!v || Skin.COLOR_KEYS.indexOf(key) < 0) return w;
    const manual = w.manual.indexOf(key) >= 0 ? w.manual : w.manual.concat(key);
    return { ...w, preset: '', manual, skin: { ...w.skin, colors: { ...w.skin.colors, [key]: v } } };
  }

  /** "Back to automatic": every colour follows the five friendly ones again. */
  function allAutomatic(w) {
    return { ...w, manual: [], skin: { ...w.skin, colors: Skin.deriveColors(w.skin.colors, w.skin.headers.style) } };
  }

  /** The header style changed: the header colours follow it unless set by hand. */
  function setHeaderStyle(w, style) {
    const headers = { ...w.skin.headers, style: Skin.HEADER_STYLES.indexOf(style) >= 0 ? style : 'label' };
    return { ...w, preset: '', skin: { ...w.skin, headers, colors: Skin.rederive(w.skin.colors, headers.style, w.manual) } };
  }

  /** Start from a preset: its exact look, the name and the logo kept. */
  function applyPreset(w, id) {
    const p = Skin.PRESETS[id];
    if (!p) return w;
    const skin = Skin.normalizeSkin({ ...p, name: w.skin.name, logo: null });
    return { ...w, preset: id, manual: [], skin };
  }

  const pure = { whoSees, workFrom, fingerprint, draftSkin, setFriendly, setManual, allAutomatic, setHeaderStyle, applyPreset };

  if (typeof document === 'undefined' || !Skin) {
    root.ApexSkinDesigner = { _pure: pure };
    if (typeof module === 'object' && module.exports) module.exports = pure;
    return;
  }

  /* ======================================================================= */
  /*  Panel                                                                  */
  /* ======================================================================= */

  const api = root.apex || {};
  const icon = (name) => (root.apexIcon ? root.apexIcon(name) : '');

  /** The widgets the preview can show, with their OBS page size. */
  const WIDGETS = [
    { id: 'relative', label: 'Relative', size: [420, 330] },
    { id: 'standings', label: 'Standings', size: [572, 640] },
    { id: 'speedo', label: 'Speedo', size: [914, 437] },
    { id: 'fuel', label: 'Fuel', size: [420, 300] },
    { id: 'delta', label: 'Delta', size: [420, 200] },
    { id: 'tyres', label: 'Tyres', size: [420, 300] },
    { id: 'mfd', label: 'MFD', size: [372, 720] },
  ];

  const PRESET_CARDS = [
    { id: 'apex', label: 'Apex', hint: 'The standard look' },
    { id: 'bold', label: 'Bold', hint: 'Bright bar, black rows' },
    { id: 'clean', label: 'Clean', hint: 'White card, soft pill' },
  ];

  const COLOR_NAMES = {
    accent: 'Accent',
    accentText: 'Text on the accent',
    panelBg: 'Background',
    rowBg: 'Rows',
    rowAltBg: 'Every other row',
    text: 'Text',
    textDim: 'Quiet text (labels)',
    playerRowBg: 'Your row',
    playerRowText: 'Text on your row',
    headerBg: 'Header bar',
    headerText: 'Header text',
  };

  let state = null; // the skins state from main
  let running = null; // last known "overlays running"
  let d = null; // the open page

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function isPartner() {
    return !!(state && state.design && state.design.partner);
  }

  /* ----------------------------- the card ----------------------------- */

  let card = null;

  function miniMock(skin, cls) {
    // A tiny drawing of a Relative: header, three rows, your row in the middle.
    const s = Skin.normalizeSkin(skin) || Skin.normalizeSkin(Skin.PRESETS.apex);
    const c = s.colors;
    const m = el('span', cls || 'skd-mock');
    m.setAttribute('aria-hidden', 'true');
    m.style.background = c.panelBg;
    m.style.borderRadius = `${Math.min(10, Math.round(s.radius / 2))}px`;
    const head = el('span', 'skd-mock__head');
    head.style.background = s.headers.style === 'bar' ? c.headerBg : 'transparent';
    const t = el('span', 'skd-mock__title');
    t.style.background = s.headers.style === 'bar' ? c.headerText : c.textDim;
    head.appendChild(t);
    m.appendChild(head);
    for (let i = 0; i < 4; i++) {
      const me = i === 2;
      const r = el('span', 'skd-mock__row');
      r.style.background = me ? c.playerRowBg : i % 2 ? c.rowAltBg : c.rowBg;
      if (me && s.playerRow === 'pill') r.style.borderRadius = '99px';
      const bar = el('span', 'skd-mock__text');
      bar.style.background = me ? c.playerRowText : c.text;
      r.appendChild(bar);
      m.appendChild(r);
    }
    return m;
  }

  function paintCard() {
    const slot = document.getElementById('skin-design-slot');
    if (!slot) return;
    if (!isPartner()) {
      // No trace for anyone who is not a partner.
      slot.textContent = '';
      card = null;
      return;
    }
    const des = state.design;
    if (!card) {
      card = {};
      const sec = el('section', 'card skd-card');
      sec.id = 'skin-design-card';
      const head = el('div', 'card__head');
      const h = el('h2', 'card__title');
      h.innerHTML = icon('palette');
      h.appendChild(document.createTextNode('Your overlay skin'));
      head.appendChild(h);
      card.desc = el('p', 'card__desc');
      head.appendChild(card.desc);
      sec.appendChild(head);
      const row = el('div', 'skd-card__row');
      card.mock = el('span', 'skd-card__mockslot');
      row.appendChild(card.mock);
      const txt = el('div', 'skd-card__text');
      card.line = el('p', 'skd-card__line');
      card.who = el('p', 'skd-card__who');
      txt.appendChild(card.line);
      txt.appendChild(card.who);
      row.appendChild(txt);
      card.btn = el('button', 'btn btn--accent skd-card__btn');
      card.btn.type = 'button';
      card.btn.id = 'skin-design-open';
      card.btn.addEventListener('click', () => open());
      row.appendChild(card.btn);
      sec.appendChild(row);
      slot.textContent = '';
      slot.appendChild(sec);
      card.sec = sec;
    }
    card.desc.textContent = `Your colours, font and logo on every overlay: in game, in OBS and in VR. You are the partner for code ${des.code}.`;
    card.mock.textContent = '';
    card.mock.appendChild(miniMock(des.skin || Skin.PRESETS.apex));
    card.line.textContent = des.skin
      ? `“${des.skin.name}” is published.`
      : 'Not designed yet. Everyone sees the Apex look until you publish one.';
    card.who.textContent = whoSees(des.drivers);
    card.btn.textContent = des.skin ? 'Edit your skin' : 'Design your skin';
  }

  /* ----------------------------- the page ----------------------------- */

  function section(title, open) {
    const det = el('details', 'ovd__sec');
    if (open) det.open = true;
    const s = el('summary', 'ovd__sec-head');
    s.appendChild(el('span', 'ovd__sec-title', title));
    const chev = el('span', 'ovd__sec-chev');
    chev.innerHTML = icon('chevron-down');
    s.appendChild(chev);
    det.appendChild(s);
    const body = el('div', 'ovd__sec-body');
    det.appendChild(body);
    return { d: det, body };
  }

  function bigSwitch(title, hint, onChange) {
    const wrap = el('label', 'ovd__dest skd__live');
    wrap.dataset.on = 'false';
    const text = el('span', 'ovd__dest-text');
    text.appendChild(el('span', 'ovd__dest-title', title));
    text.appendChild(el('span', 'ovd__dest-hint', hint));
    const sw = el('span', 'switch');
    const input = el('input');
    input.type = 'checkbox';
    const track = el('span', 'switch__track');
    track.appendChild(el('span', 'switch__thumb'));
    sw.appendChild(input);
    sw.appendChild(track);
    input.addEventListener('change', () => {
      wrap.dataset.on = String(input.checked);
      onChange(input.checked);
    });
    wrap.appendChild(text);
    wrap.appendChild(sw);
    return { wrap, input };
  }

  /** A row of mutually exclusive buttons (bar / label, bar / pill …). */
  function choice(label, options, onPick) {
    const wrap = el('div', 'skd__field');
    wrap.appendChild(el('span', 'skd__label', label));
    const row = el('div', 'skd__choice');
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-label', label);
    const buttons = {};
    for (const [v, text] of options) {
      const b = el('button', 'skd__opt', text);
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => onPick(v));
      row.appendChild(b);
      buttons[v] = b;
    }
    wrap.appendChild(row);
    return {
      wrap,
      set(v) {
        for (const k of Object.keys(buttons)) buttons[k].setAttribute('aria-checked', String(k === v));
      },
    };
  }

  function switchRow(label, onChange) {
    const wrap = el('label', 'skd__switch');
    wrap.appendChild(el('span', '', label));
    const sw = el('span', 'switch');
    const input = el('input');
    input.type = 'checkbox';
    const track = el('span', 'switch__track');
    track.appendChild(el('span', 'switch__thumb'));
    sw.appendChild(input);
    sw.appendChild(track);
    input.addEventListener('change', () => onChange(input.checked));
    wrap.appendChild(sw);
    return { wrap, input };
  }

  function colorRow(key, label, hint, onInput) {
    const wrap = el('label', 'skd__color');
    const input = el('input');
    input.type = 'color';
    input.addEventListener('input', () => onInput(input.value, false));
    input.addEventListener('change', () => onInput(input.value, true));
    const text = el('span', 'skd__color-text');
    text.appendChild(el('span', 'skd__color-name', label));
    if (hint) text.appendChild(el('span', 'skd__color-hint', hint));
    const code = el('span', 'skd__color-hex');
    const tag = el('span', 'skd__color-tag', 'set by hand');
    tag.hidden = true;
    wrap.appendChild(input);
    wrap.appendChild(text);
    wrap.appendChild(tag);
    wrap.appendChild(code);
    wrap.dataset.key = key;
    return { wrap, input, code, tag };
  }

  async function open() {
    if (!isPartner() || d) return;
    const pageEl = document.getElementById('skin-designer');
    const view = document.querySelector('.view[data-view="settings"]');
    if (!pageEl || !view) return;
    // Fresh state first: the saved skin may have changed on another PC.
    try {
      const s = await api.skins.refresh();
      if (s) state = s;
    } catch {
      /* the last state is good enough to start from */
    }
    if (!isPartner()) {
      paintCard();
      return;
    }
    build(pageEl, view);
  }

  function build(pageEl, view) {
    const des = state.design;
    const work0 = workFrom(des);
    d = {
      pageEl,
      view,
      work: work0,
      // "Unsaved" is measured from what the page opened with: a partner who has
      // never published can still publish the starting look, but leaving
      // without touching anything is not "losing changes".
      savedPrint: fingerprint(work0),
      history: [],
      lastKey: '',
      lastAt: 0,
      widget: 'relative',
      live: false,
      liveTimer: 0,
      backdrops: {},
      code: des.code,
      ctl: {},
      resize: null,
      src: '',
    };
    const ctl = d.ctl;
    pageEl.textContent = '';

    const back = el('button', 'ovd__back');
    back.type = 'button';
    back.innerHTML = icon('arrow-left');
    back.appendChild(document.createTextNode('Settings'));
    back.addEventListener('click', () => void leave(() => {}));
    ctl.back = back;

    const head = el('div', 'ovd__head');
    head.appendChild(el('h1', 'view__title ovd__title', 'Your overlay skin'));
    head.appendChild(
      el(
        'p',
        'view__sub ovd__desc',
        'Pick a starting look, then make it yours. The preview changes as you go; nobody else sees it until you publish.',
      ),
    );

    /* -- left: the real widget, live -- */
    const left = el('div', 'ovd__left skd__left');
    const chips = el('div', 'ovg__chips skd__chips');
    chips.setAttribute('aria-label', 'Preview widget');
    for (const w of WIDGETS) {
      const b = el('button', 'ovg__chip', w.label);
      b.type = 'button';
      b.dataset.w = w.id;
      b.addEventListener('click', () => {
        d.widget = w.id;
        paintStage(true);
      });
      chips.appendChild(b);
    }
    ctl.chips = chips;
    const stage = el('div', 'ovd__stage skd__stage');
    const fit = el('div', 'ovd__fit');
    const frame = el('iframe', 'ovd__frame');
    frame.title = 'Live preview of your skin';
    frame.setAttribute('tabindex', '-1');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.addEventListener('load', () => {
      post();
      setTimeout(post, 300);
      setTimeout(post, 1200);
    });
    fit.appendChild(frame);
    const off = el('p', 'ovd__off', 'Press Start at the top to see your skin on the real widgets.');
    stage.appendChild(fit);
    stage.appendChild(off);
    const caption = el('p', 'ovd__caption', 'The real widget, drawn with your draft.');
    const live = bigSwitch(
      'Show on my overlays while I edit',
      'Your in-game overlays and OBS sources wear the draft, so you can check it on stream. Switch off or leave this page to go back.',
      (on) => {
        d.live = on;
        if (on) sendDraft(true);
        else void api.skins.draft(null);
      },
    );
    left.appendChild(chips);
    left.appendChild(stage);
    left.appendChild(caption);
    left.appendChild(live.wrap);
    Object.assign(ctl, { stage, fit, frame, off, caption, live });

    /* -- right: the settings -- */
    const side = el('div', 'ovd__side skd__side');

    // Codes: only when this partner somehow owns more than one.
    if (Array.isArray(des.codes) && des.codes.length > 1) {
      const f = el('div', 'skd__field');
      f.appendChild(el('span', 'skd__label', 'Partner code'));
      f.appendChild(el('p', 'ovd__hint', `You own ${des.codes.length} codes; this designs the skin for ${des.code}.`));
      side.appendChild(f);
    }

    const presets = el('div', 'skd__presets');
    presets.appendChild(el('span', 'skd__label', 'Start from'));
    const pgrid = el('div', 'skd__pgrid');
    ctl.presets = {};
    for (const p of PRESET_CARDS) {
      const b = el('button', 'skd__preset');
      b.type = 'button';
      b.appendChild(miniMock(Skin.PRESETS[p.id], 'skd-mock skd-mock--big'));
      const t = el('span', 'skd__preset-text');
      t.appendChild(el('span', 'skd__preset-name', p.label));
      t.appendChild(el('span', 'skd__preset-hint', p.hint));
      b.appendChild(t);
      b.addEventListener('click', () => edit((w) => applyPreset(w, p.id), 'preset'));
      pgrid.appendChild(b);
      ctl.presets[p.id] = b;
    }
    presets.appendChild(pgrid);
    side.appendChild(presets);

    const nameF = el('label', 'skd__field');
    nameF.appendChild(el('span', 'skd__label', 'Name drivers see in Look'));
    const nameIn = el('input', 'field__input field__input--wide');
    nameIn.type = 'text';
    nameIn.maxLength = Skin.MAX_NAME;
    nameIn.addEventListener('input', () =>
      edit((w) => ({ ...w, skin: { ...w.skin, name: nameIn.value } }), 'name'),
    );
    nameF.appendChild(nameIn);
    side.appendChild(nameF);
    ctl.nameIn = nameIn;

    const secs = el('div', 'ovd__secs');

    // Colours
    {
      const s = section('Colours', true);
      ctl.friendly = {};
      for (const f of Skin.FRIENDLY_COLORS) {
        const r = colorRow(f.key, f.label, f.hint, (v, done) =>
          edit((w) => setFriendly(w, f.key, v), `friendly:${f.key}`, done),
        );
        s.body.appendChild(r.wrap);
        ctl.friendly[f.key] = r;
      }
      const adv = el('details', 'skd__adv');
      adv.id = 'skin-design-advanced';
      const sum = el('summary', 'skd__adv-head', 'Advanced: every colour');
      adv.appendChild(sum);
      const advBody = el('div', 'skd__adv-body');
      advBody.appendChild(
        el('p', 'ovd__hint', 'These follow your five colours above until you change one here. A colour you set here stays put.'),
      );
      ctl.advanced = {};
      for (const k of Skin.COLOR_KEYS) {
        const r = colorRow(k, COLOR_NAMES[k] || k, '', (v, done) => edit((w) => setManual(w, k, v), `manual:${k}`, done));
        advBody.appendChild(r.wrap);
        ctl.advanced[k] = r;
      }
      const auto = el('button', 'btn btn--ghost btn--sm skd__auto');
      auto.type = 'button';
      auto.innerHTML = icon('rotate-ccw');
      auto.appendChild(document.createTextNode('Back to automatic'));
      auto.addEventListener('click', () => edit(allAutomatic, 'auto'));
      advBody.appendChild(auto);
      ctl.auto = auto;
      adv.appendChild(advBody);
      s.body.appendChild(adv);
      secs.appendChild(s.d);
    }

    // Text
    {
      const s = section('Text', false);
      s.body.appendChild(el('span', 'skd__label', 'Font'));
      const list = el('div', 'skd__fonts');
      list.setAttribute('role', 'radiogroup');
      list.setAttribute('aria-label', 'Font');
      ctl.fonts = {};
      for (const k of Object.keys(Skin.FONTS)) {
        const b = el('button', 'skd__font');
        b.type = 'button';
        b.setAttribute('role', 'radio');
        b.style.fontFamily = Skin.FONTS[k].stack;
        b.appendChild(el('span', 'skd__font-name', Skin.FONTS[k].label.replace(' (Apex)', '')));
        b.appendChild(el('span', 'skd__font-sample', '#51 DAN VEGA  2:06.98'));
        b.addEventListener('click', () => edit((w) => ({ ...w, skin: { ...w.skin, font: k } }), 'font'));
        list.appendChild(b);
        ctl.fonts[k] = b;
      }
      s.body.appendChild(list);
      const flags = el('div', 'skd__flags');
      ctl.nItal = switchRow('Driver names in italics', (v) =>
        edit((w) => ({ ...w, skin: { ...w.skin, names: { ...w.skin.names, italic: v } } }), 'nItal'),
      );
      ctl.nUp = switchRow('Driver names in capitals', (v) =>
        edit((w) => ({ ...w, skin: { ...w.skin, names: { ...w.skin.names, upper: v } } }), 'nUp'),
      );
      ctl.hItal = switchRow('Widget titles in italics', (v) =>
        edit((w) => ({ ...w, skin: { ...w.skin, headers: { ...w.skin.headers, italic: v } } }), 'hItal'),
      );
      ctl.hUp = switchRow('Widget titles in capitals', (v) =>
        edit((w) => ({ ...w, skin: { ...w.skin, headers: { ...w.skin.headers, upper: v } } }), 'hUp'),
      );
      for (const t of [ctl.nItal, ctl.nUp, ctl.hItal, ctl.hUp]) flags.appendChild(t.wrap);
      s.body.appendChild(flags);
      secs.appendChild(s.d);
    }

    // Shape
    {
      const s = section('Shape', false);
      const f = el('label', 'skd__field');
      const lab = el('span', 'skd__label skd__label--row');
      lab.appendChild(document.createTextNode('Corners'));
      const echo = el('span', 'skd__echo');
      lab.appendChild(echo);
      f.appendChild(lab);
      const rad = el('input', 'field__range');
      rad.type = 'range';
      rad.min = String(Skin.RADIUS_MIN);
      rad.max = String(Skin.RADIUS_MAX);
      rad.step = '1';
      rad.addEventListener('input', () =>
        edit((w) => ({ ...w, skin: { ...w.skin, radius: Number(rad.value) } }), 'radius'),
      );
      f.appendChild(rad);
      s.body.appendChild(f);
      ctl.rad = rad;
      ctl.radEcho = echo;
      ctl.header = choice('Widget title', [['bar', 'Coloured bar'], ['label', 'Simple label']], (v) =>
        edit((w) => setHeaderStyle(w, v), 'header'),
      );
      s.body.appendChild(ctl.header.wrap);
      ctl.prow = choice('Your row', [['bar', 'Full-width bar'], ['pill', 'Rounded pill']], (v) =>
        edit((w) => ({ ...w, skin: { ...w.skin, playerRow: v } }), 'prow'),
      );
      s.body.appendChild(ctl.prow.wrap);
      secs.appendChild(s.d);
    }

    // Logo
    {
      const s = section('Logo', false);
      s.d.id = 'skin-design-logo';
      const drop = el('div', 'skd__drop');
      drop.tabIndex = 0;
      drop.setAttribute('role', 'button');
      drop.setAttribute('aria-label', 'Choose a logo image, or drop one here');
      const thumb = el('img', 'skd__thumb');
      thumb.alt = 'Your logo';
      const dropText = el('span', 'skd__drop-text');
      const file = el('input');
      file.type = 'file';
      file.accept = 'image/png,image/jpeg,image/webp,image/svg+xml';
      file.hidden = true;
      drop.appendChild(thumb);
      drop.appendChild(dropText);
      drop.appendChild(file);
      const msg = el('p', 'skd__logomsg');
      msg.setAttribute('role', 'status');
      async function take(f) {
        msg.textContent = '';
        if (!f) return;
        const read = root.ApexPartnerSkins && root.ApexPartnerSkins.readLogo;
        if (!read) return;
        try {
          const url = await read(f);
          edit((w) => ({ ...w, logo: url, placement: w.placement === 'none' ? 'header-right' : w.placement }), 'logo');
        } catch (err) {
          msg.textContent = err.message;
        }
      }
      drop.addEventListener('click', () => file.click());
      drop.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          file.click();
        }
      });
      file.addEventListener('change', () => {
        const f = file.files && file.files[0];
        file.value = '';
        void take(f);
      });
      drop.addEventListener('dragover', (e) => {
        e.preventDefault();
        drop.dataset.over = 'true';
      });
      drop.addEventListener('dragleave', () => {
        drop.dataset.over = 'false';
      });
      drop.addEventListener('drop', (e) => {
        e.preventDefault();
        drop.dataset.over = 'false';
        const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        void take(f);
      });
      s.body.appendChild(drop);
      s.body.appendChild(msg);
      ctl.place = choice(
        'Where it goes',
        [['header-right', 'Every widget title'], ['tables', 'Relative and Standings'], ['none', 'Hidden']],
        (v) => edit((w) => ({ ...w, placement: v }), 'place'),
      );
      s.body.appendChild(ctl.place.wrap);
      const rm = el('button', 'btn btn--ghost btn--sm skd__rmlogo');
      rm.type = 'button';
      rm.innerHTML = icon('trash-2');
      rm.appendChild(document.createTextNode('Remove logo'));
      rm.addEventListener('click', () => edit((w) => ({ ...w, logo: null }), 'logo'));
      s.body.appendChild(rm);
      s.body.appendChild(el('p', 'ovd__hint', 'PNG, JPEG, WebP or SVG. It is shrunk to fit; a transparent background looks best.'));
      Object.assign(ctl, { drop, thumb, dropText, logoMsg: msg, rmLogo: rm });
      secs.appendChild(s.d);
    }
    side.appendChild(secs);

    const warn = el('div', 'skd__warn');
    warn.setAttribute('role', 'status');
    warn.appendChild(el('span', 'skd__warn-title', 'Worth a look'));
    const warnList = el('ul', 'skd__warn-list');
    warn.appendChild(warnList);
    side.appendChild(warn);
    ctl.warn = warn;
    ctl.warnList = warnList;

    // The publish bar.
    const bar = el('div', 'skd__bar');
    const who = el('p', 'skd__who', whoSees(des.drivers));
    const btns = el('div', 'skd__btns');
    const undo = el('button', 'btn btn--ghost btn--sm', 'Undo');
    undo.type = 'button';
    undo.id = 'skin-design-undo';
    undo.addEventListener('click', () => undoOne());
    const reset = el('button', 'btn btn--ghost btn--sm', 'Reset to saved');
    reset.type = 'button';
    reset.id = 'skin-design-reset';
    reset.addEventListener('click', () => resetToSaved());
    const save = el('button', 'btn btn--accent skd__publish', 'Publish');
    save.type = 'button';
    save.id = 'skin-design-publish';
    save.addEventListener('click', () => void publish());
    btns.appendChild(undo);
    btns.appendChild(reset);
    btns.appendChild(save);
    const msg = el('p', 'skd__msg');
    msg.setAttribute('role', 'status');
    bar.appendChild(who);
    bar.appendChild(btns);
    bar.appendChild(msg);
    side.appendChild(bar);
    Object.assign(ctl, { who, undo, reset, save, msg });

    const body = el('div', 'ovd__body');
    body.appendChild(left);
    body.appendChild(side);
    pageEl.appendChild(back);
    pageEl.appendChild(head);
    pageEl.appendChild(body);

    view.dataset.designing = 'true';
    pageEl.hidden = false;
    const content = document.getElementById('content');
    if (content) content.scrollTop = 0;

    if (typeof ResizeObserver === 'function') {
      d.resize = new ResizeObserver(() => layoutFrame());
      d.resize.observe(stage);
    }
    void loadBackdrops();
    paint();
    paintStage(true);
    try {
      back.focus({ preventScroll: true });
    } catch {
      /* focus is a nicety */
    }
  }

  /* ---------------------------- behaviour ----------------------------- */

  /**
   * Apply one change. Undo steps coalesce: a colour drag or a run of typing is
   * one step (same key within a second), a separate click is another.
   */
  function edit(fn, key, done) {
    if (!d) return;
    const now = Date.now();
    if (key !== d.lastKey || now - d.lastAt > 1000) {
      d.history.push(d.work);
      if (d.history.length > 100) d.history.shift();
    }
    d.lastKey = done ? '' : key;
    d.lastAt = now;
    d.work = fn(d.work);
    d.ctl.msg.textContent = '';
    paint(key === 'name');
  }

  function undoOne() {
    if (!d || !d.history.length) return;
    d.work = d.history.pop();
    d.lastKey = '';
    paint();
  }

  function resetToSaved() {
    if (!d) return;
    const w = workFrom(state.design);
    if (fingerprint(w) === fingerprint(d.work)) return;
    d.history.push(d.work);
    d.work = w;
    d.lastKey = '';
    paint();
  }

  function dirty() {
    return !!d && fingerprint(d.work) !== d.savedPrint;
  }

  /** Paint every control from the working copy (`typing`: leave the name box alone). */
  function paint(typing) {
    if (!d) return;
    const w = d.work;
    const s = w.skin;
    const ctl = d.ctl;
    if (!typing) ctl.nameIn.value = s.name;
    for (const p of PRESET_CARDS) ctl.presets[p.id].setAttribute('aria-pressed', String(w.preset === p.id));
    for (const f of Skin.FRIENDLY_COLORS) {
      const r = ctl.friendly[f.key];
      r.input.value = s.colors[f.key];
      r.code.textContent = s.colors[f.key].toUpperCase();
    }
    for (const k of Skin.COLOR_KEYS) {
      const r = ctl.advanced[k];
      r.input.value = s.colors[k];
      r.code.textContent = s.colors[k].toUpperCase();
      r.tag.hidden = w.manual.indexOf(k) < 0;
    }
    ctl.auto.disabled = !w.manual.length;
    for (const k of Object.keys(ctl.fonts)) ctl.fonts[k].setAttribute('aria-checked', String(k === s.font));
    ctl.nItal.input.checked = s.names.italic;
    ctl.nUp.input.checked = s.names.upper;
    ctl.hItal.input.checked = s.headers.italic;
    ctl.hUp.input.checked = s.headers.upper;
    ctl.rad.value = String(s.radius);
    ctl.radEcho.textContent = `${s.radius} px`;
    ctl.header.set(s.headers.style);
    ctl.prow.set(s.playerRow);
    // Logo
    ctl.thumb.hidden = !w.logo;
    if (w.logo) ctl.thumb.src = w.logo;
    ctl.dropText.textContent = w.logo ? 'Drop a new image here, or click to choose' : 'Drop your logo here, or click to choose';
    ctl.drop.dataset.has = String(!!w.logo);
    ctl.rmLogo.hidden = !w.logo;
    ctl.place.set(w.logo ? w.placement : 'none');
    // Warnings
    const ds = draftSkin(w);
    const warns = ds ? Skin.warnings(ds) : [];
    ctl.warnList.textContent = '';
    for (const t of warns) ctl.warnList.appendChild(el('li', '', t));
    ctl.warn.hidden = !warns.length;
    // Bar
    const isDirty = dirty();
    ctl.undo.disabled = !d.history.length;
    ctl.reset.disabled = !isDirty || !state.design.skin;
    ctl.save.disabled = !!state.design.skin && !isDirty;
    ctl.save.textContent = state.design.skin ? 'Publish changes' : 'Publish';
    d.pageEl.dataset.dirty = String(isDirty);
    post();
    sendDraft(false);
  }

  function post() {
    if (!d) return;
    const f = d.ctl.frame;
    try {
      if (f.contentWindow && d.src) f.contentWindow.postMessage({ type: 'apex:skin-preview', skin: draftSkin(d.work) }, '*');
    } catch {
      /* not ready — the load handler posts */
    }
  }

  /** The draft on the partner's own overlays, a little behind the drag. */
  function sendDraft(now) {
    if (!d || !d.live || !api.skins || typeof api.skins.draft !== 'function') return;
    clearTimeout(d.liveTimer);
    const go = () => {
      if (!d || !d.live) return;
      const w = d.work;
      void api.skins.draft({ skin: w.skin, logo: w.logo, placement: w.logo ? w.placement : 'none' });
    };
    if (now) go();
    else d.liveTimer = setTimeout(go, 150);
  }

  function widgetDef() {
    return WIDGETS.find((w) => w.id === d.widget) || WIDGETS[0];
  }

  function paintStage(reload) {
    if (!d) return;
    const ctl = d.ctl;
    for (const b of ctl.chips.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.w === d.widget));
    const base = state && state.previewBase;
    const want = base
      ? `${base}/widget.html?w=${d.widget}&preview=1&autohide=0&audio=off&skinpreview=1`
      : '';
    if (reload || want !== d.src) {
      d.src = want;
      ctl.frame.src = want || 'about:blank';
    }
    ctl.frame.hidden = !want;
    ctl.off.hidden = !!want;
    ctl.stage.dataset.state = want ? 'live' : 'off';
    paintBackdrop();
    layoutFrame();
  }

  function paintBackdrop() {
    if (!d) return;
    const b = d.backdrops;
    const src = b[d.widget] || Object.keys(b).map((k) => b[k]).find(Boolean) || '';
    d.ctl.stage.style.backgroundImage = src ? `url("${src}")` : '';
    d.ctl.stage.dataset.art = src ? 'lmu' : 'none';
  }

  async function loadBackdrops() {
    const g = api.gallery;
    if (!g || typeof g.state !== 'function') return;
    try {
      const st = await g.state();
      if (d && st && st.backdrops) {
        d.backdrops = st.backdrops;
        paintBackdrop();
      }
    } catch {
      /* the gradient is fine */
    }
  }

  function layoutFrame() {
    if (!d) return;
    const [w, h] = widgetDef().size;
    const box = d.ctl.stage.getBoundingClientRect();
    const availW = Math.max(120, (box.width || 640) - 48);
    const availH = Math.max(120, (box.height || 480) - 48);
    const s = Math.min(1, availW / w, availH / h);
    const f = d.ctl.frame;
    f.style.width = `${w}px`;
    f.style.height = `${h}px`;
    f.style.transform = s < 1 ? `scale(${s})` : '';
    d.ctl.fit.style.width = `${Math.round(w * s)}px`;
    d.ctl.fit.style.height = `${Math.round(h * s)}px`;
  }

  async function publish() {
    if (!d || !api.skins || typeof api.skins.saveMine !== 'function') return;
    const ctl = d.ctl;
    const w = d.work;
    if (!draftSkin(w)) {
      ctl.msg.textContent = 'That skin could not be read.';
      return;
    }
    ctl.save.disabled = true;
    ctl.msg.textContent = 'Publishing…';
    let res;
    try {
      res = await api.skins.saveMine({ skin: w.skin, logo: w.logo, placement: w.logo ? w.placement : 'none', code: d.code });
    } catch {
      res = null;
    }
    if (!d) return;
    if (!res || !res.ok) {
      ctl.msg.textContent = (res && res.error) || 'Could not publish it. Check you are online and try again.';
      ctl.save.disabled = false;
      return;
    }
    if (res.state) state = res.state;
    d.savedPrint = fingerprint(d.work);
    d.history = [];
    ctl.msg.textContent =
      'Published, and you are wearing it now. Drivers who picked it get the new look the next time their app checks in (within a few hours, or when they restart it).';
    paint();
    paintCard();
    if (root.ApexPartnerSkins && typeof root.ApexPartnerSkins.refresh === 'function') void root.ApexPartnerSkins.refresh();
  }

  function close() {
    if (!d) return;
    const was = d;
    d = null;
    clearTimeout(was.liveTimer);
    // The draft never outlives the page.
    if (was.live && api.skins && typeof api.skins.draft === 'function') void api.skins.draft(null);
    if (was.resize) was.resize.disconnect();
    was.ctl.frame.src = 'about:blank';
    was.pageEl.textContent = '';
    was.pageEl.hidden = true;
    delete was.view.dataset.designing;
    paintCard();
    const btn = document.getElementById('skin-design-open');
    if (btn) {
      try {
        btn.focus({ preventScroll: false });
      } catch {
        /* ditto */
      }
    }
  }

  /**
   * Leave the page, asking first when there are unsaved changes. Returns true
   * when it closed straight away; otherwise false, and `then` runs after the
   * partner agrees to throw the changes away (control-panel.js showView passes
   * the tab change it held back).
   */
  function leave(then) {
    if (!d) return true;
    if (!dirty()) {
      close();
      return true;
    }
    const ask = root.apexConfirm;
    const p = typeof ask === 'function'
      ? ask({
          title: 'Leave without publishing?',
          message: 'Your changes to the skin are not published yet. If you leave now they are lost.',
          okLabel: 'Leave',
        })
      : Promise.resolve(false);
    void p.then((ok) => {
      if (!ok) return;
      close();
      if (typeof then === 'function') then();
    });
    return false;
  }

  /** Server status from control-panel.js renderStatus: the preview needs it running. */
  function status(s) {
    const now = !!(s && s.running);
    if (now === running) return;
    running = now;
    void refresh();
  }

  async function refresh() {
    if (!api.skins || typeof api.skins.state !== 'function') return;
    try {
      const s = await api.skins.state();
      if (s) take(s);
    } catch {
      /* older main */
    }
  }

  function take(s) {
    state = s;
    if (!isPartner() && d) {
      // Partnership ended (or signed out) while designing: nothing to design.
      close();
    }
    paintCard();
    if (d) {
      d.ctl.who.textContent = whoSees(state.design.drivers);
      paintStage(false);
    }
  }

  if (api.skins && typeof api.skins.onChange === 'function') api.skins.onChange((s) => s && take(s));

  function boot() {
    void refresh();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  root.ApexSkinDesigner = { open, close, leave, status, refresh, isOpen: () => !!d, isDirty: dirty, _pure: pure };
})();
