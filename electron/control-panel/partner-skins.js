/**
 * partner-skins.js — the Skin picker (Look) and the admin's skin editor.
 * -----------------------------------------------------------------------------
 * Two surfaces over one format (overlay/js/skin.js, loaded before this file as
 * window.ApexSkin):
 *
 *   PICKER   Settings ▸ Display ▸ Appearance, and the Look section of every
 *            widget page in Overlays. Exists ONLY when this account may use at
 *            least one partner skin (it owns an active partner code with a
 *            skin, or joined with one). Everyone else sees no skin UI at all.
 *            Apex + the allowed skins; a choice applies to every overlay at once.
 *
 *   EDITOR   Admin ▸ Referrals ▸ "Skin" on a code's row. Colours, font, corner
 *            radius, header/name styles, the player row and a logo, with a LIVE
 *            preview: the real Relative (or Standings) OBS page in an iframe,
 *            handed the skin over postMessage (appearance.js ?skinpreview=1) on
 *            every change — the same page OBS loads, so what you see is what
 *            the partner gets.
 *
 * The PARTNER's own designer (Settings ▸ Your overlay skin) is skin-designer.js.
 *
 * Exposes window.ApexPartnerSkins = { mountPicker, pickerRow, openEditor,
 * refresh, readLogo }.
 */
(function () {
  'use strict';

  const Skin = window.ApexSkin;
  const api = window.apex || {};

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ======================================================================= */
  /*  Picker                                                                 */
  /* ======================================================================= */

  let state = { show: false, selected: 'apex', options: [], previewBase: '' };
  const pickers = new Set();

  function paintPicker(p) {
    p.wrap.hidden = !state.show;
    if (!state.show) return;
    const sel = p.select;
    sel.textContent = '';
    for (const o of state.options) {
      const opt = el('option', '', o.id === 'apex' ? 'Apex (standard)' : o.own ? `${o.name} (your skin)` : o.name);
      opt.value = o.id;
      sel.appendChild(opt);
    }
    sel.value = state.selected;
    const cur = state.options.find((o) => o.id === state.selected);
    p.swatch.style.background = cur && cur.accent ? cur.accent : '';
  }

  function paintAll() {
    for (const p of pickers) {
      if (!p.wrap.isConnected && p.transient) {
        pickers.delete(p);
        continue;
      }
      paintPicker(p);
    }
  }

  function buildPicker(transient) {
    const wrap = el('label', 'field skin-pick');
    wrap.hidden = true;
    wrap.appendChild(el('span', 'field__label', 'Skin'));
    const row = el('span', 'skin-pick__row');
    const swatch = el('span', 'skin-pick__swatch');
    swatch.setAttribute('aria-hidden', 'true');
    const select = el('select', 'field__input field__input--wide skin-pick__select');
    row.appendChild(swatch);
    row.appendChild(select);
    wrap.appendChild(row);
    wrap.appendChild(
      el('span', 'field__hint', 'Your partner’s colours, font and logo on every overlay — in game, in OBS and in VR.'),
    );
    select.addEventListener('change', async () => {
      if (!api.skins) return;
      select.disabled = true;
      try {
        const next = await api.skins.select(select.value);
        if (next) {
          state = next;
          paintAll();
        }
      } finally {
        select.disabled = false;
      }
    });
    const p = { wrap, select, swatch, transient: !!transient };
    pickers.add(p);
    paintPicker(p);
    return p;
  }

  /** Mount the picker into a container (Settings ▸ Appearance). */
  function mountPicker(container) {
    if (!container || !Skin || !api.skins) return null;
    const p = buildPicker(false);
    container.appendChild(p.wrap);
    return p.wrap;
  }

  /** A fresh picker row for a widget page's Look section; null when hidden. */
  function pickerRow() {
    if (!Skin || !api.skins || !state.show) return null;
    return buildPicker(true).wrap;
  }

  async function loadState() {
    if (!api.skins) return;
    try {
      const s = await api.skins.state();
      if (s) state = s;
    } catch {
      /* older main — no skins */
    }
    paintAll();
  }

  if (api.skins && typeof api.skins.onChange === 'function') {
    api.skins.onChange((s) => {
      if (s) state = s;
      paintAll();
    });
  }

  /* ======================================================================= */
  /*  Editor                                                                 */
  /* ======================================================================= */

  const COLOR_LABELS = {
    accent: 'Accent',
    accentText: 'Text on accent',
    panelBg: 'Panel',
    rowBg: 'Cells',
    rowAltBg: 'Alternate rows',
    text: 'Text',
    textDim: 'Dim text',
    playerRowBg: 'Your row',
    playerRowText: 'Your row text',
    headerBg: 'Header bar',
    headerText: 'Header text',
  };

  /** Longest edge a logo is stored at — it is drawn ~60×20 px on a widget. */
  const LOGO_MAX_W = 320;
  const LOGO_MAX_H = 160;

  let editor = null;

  /** Downsize an image file to fit LOGO_MAX and return a PNG/WebP data URL. */
  function readLogo(file) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No file.'));
      if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
        return reject(new Error('Pick a PNG, JPEG, WebP or SVG image.'));
      }
      if (file.size > 5 * 1024 * 1024) return reject(new Error('That image is over 5 MB.'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('That file is not an image this app can read.'));
        img.onload = () => {
          const w0 = img.naturalWidth || LOGO_MAX_W;
          const h0 = img.naturalHeight || LOGO_MAX_H;
          const s = Math.min(1, LOGO_MAX_W / w0, LOGO_MAX_H / h0);
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(w0 * s));
          c.height = Math.max(1, Math.round(h0 * s));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          // PNG keeps transparency exactly; WebP is the fallback when a photo-
          // like logo would blow the size cap as PNG.
          let url = c.toDataURL('image/png');
          if (url.length > Skin.MAX_LOGO_CHARS) url = c.toDataURL('image/webp', 0.9);
          if (url.length > Skin.MAX_LOGO_CHARS) return reject(new Error('That logo is too detailed to store; try a simpler image.'));
          resolve(url);
        };
        img.src = String(reader.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  function toggleRow(label, checked, onChange) {
    const wrap = el('label', 'skin-ed__toggle');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = !!checked;
    box.addEventListener('change', () => onChange(box.checked));
    wrap.appendChild(box);
    wrap.appendChild(el('span', '', label));
    return { wrap, box };
  }

  function selectRow(label, options, value, onChange) {
    const wrap = el('label', 'skin-ed__field');
    wrap.appendChild(el('span', 'skin-ed__label', label));
    const sel = el('select', 'field__input field__input--wide');
    for (const [v, text] of options) {
      const o = el('option', '', text);
      o.value = v;
      sel.appendChild(o);
    }
    sel.value = value;
    sel.addEventListener('change', () => onChange(sel.value));
    wrap.appendChild(sel);
    return { wrap, sel };
  }

  /**
   * Open the editor for one partner code. `onSaved` runs after a save or a
   * removal so the Referrals pane can refresh its "skin" markers.
   */
  async function openEditor(code, ownerName, onSaved) {
    if (!Skin || !api.admin || typeof api.admin.skinGet !== 'function') return;
    closeEditor();
    const res = await api.admin.skinGet(code);
    if (!res || !res.ok) {
      if (typeof window.apexConfirm === 'function') {
        void window.apexConfirm({ title: 'Skin', message: (res && res.error) || 'Could not load that skin.', okLabel: 'OK' });
      }
      return;
    }
    const s0 = await (api.skins ? api.skins.state() : Promise.resolve(state));
    const previewBase = (s0 && s0.previewBase) || '';
    const existing = res.skin ? Skin.normalizeSkin(res.skin) : null;

    // The working copy: a full, normalised skin plus the logo data URL.
    let skin = existing || Skin.normalizeSkin({ ...Skin.SAMPLES.bold, name: ownerName || code });
    let logo = typeof res.logo === 'string' ? res.logo : null;
    let placement = existing && res.skin && res.skin.logo && res.skin.logo.placement ? res.skin.logo.placement : 'header-right';
    if (Skin.PLACEMENTS.indexOf(placement) < 0) placement = 'header-right';
    let previewWidget = 'relative';

    /* ---- shell ---- */
    const sheet = el('div', 'sheet skin-ed');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    const scrim = el('div', 'sheet__scrim');
    const panel = el('section', 'sheet__panel skin-ed__panel');
    const head = el('header', 'sheet__head');
    const titles = el('span', 'sheet__titles');
    titles.appendChild(el('h2', 'sheet__title', `Skin for ${code}`));
    titles.appendChild(
      el('p', 'sheet__sub', 'The partner and every driver who joined with this code can pick it in Look. Nobody else sees it.'),
    );
    const x = el('button', 'iconbtn');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.innerHTML = '<svg class="icon"><use href="#i-x" /></svg>';
    head.appendChild(titles);
    head.appendChild(x);

    const body = el('div', 'sheet__body skin-ed__body');

    /* ---- left: live preview ---- */
    const left = el('div', 'skin-ed__left');
    const tabs = el('div', 'skin-ed__tabs');
    const stage = el('div', 'skin-ed__stage');
    const frame = el('iframe', 'skin-ed__frame');
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    frame.title = 'Live preview';
    const off = el('p', 'skin-ed__off', 'Press Start at the top of the app to see the live preview.');
    stage.appendChild(frame);
    stage.appendChild(off);
    for (const [id, label] of [['relative', 'Relative'], ['standings', 'Standings']]) {
      const b = el('button', 'btn btn--ghost btn--sm', label);
      b.type = 'button';
      b.dataset.w = id;
      b.addEventListener('click', () => {
        previewWidget = id;
        loadFrame();
      });
      tabs.appendChild(b);
    }
    const warn = el('ul', 'skin-ed__warn');
    left.appendChild(tabs);
    left.appendChild(stage);
    left.appendChild(warn);

    /* ---- right: the controls ---- */
    const right = el('div', 'skin-ed__right');
    const nameWrap = el('label', 'skin-ed__field');
    nameWrap.appendChild(el('span', 'skin-ed__label', 'Name in the picker'));
    const nameIn = el('input', 'field__input field__input--wide');
    nameIn.type = 'text';
    nameIn.maxLength = Skin.MAX_NAME;
    nameWrap.appendChild(nameIn);
    right.appendChild(nameWrap);

    const starts = el('div', 'skin-ed__starts');
    starts.appendChild(el('span', 'skin-ed__label', 'Start from'));
    for (const [id, label] of [['apex', 'Apex'], ['bold', 'Bold'], ['clean', 'Clean']]) {
      const b = el('button', 'btn btn--ghost btn--sm', label);
      b.type = 'button';
      b.addEventListener('click', () => {
        const base = id === 'apex' ? { colors: Skin.APEX, headers: { style: 'label', upper: true }, radius: 16 } : Skin.SAMPLES[id];
        skin = Skin.normalizeSkin({ ...base, name: nameIn.value || skin.name });
        paintControls();
        changed();
      });
      starts.appendChild(b);
    }
    right.appendChild(starts);

    const colors = el('div', 'skin-ed__colors');
    const colorInputs = {};
    for (const k of Skin.COLOR_KEYS) {
      const w = el('label', 'skin-ed__color');
      const inp = el('input');
      inp.type = 'color';
      inp.addEventListener('input', () => {
        skin.colors[k] = Skin.hex(inp.value) || skin.colors[k];
        changed();
      });
      w.appendChild(inp);
      w.appendChild(el('span', '', COLOR_LABELS[k] || k));
      colors.appendChild(w);
      colorInputs[k] = inp;
    }
    right.appendChild(colors);

    const font = selectRow(
      'Font',
      Object.keys(Skin.FONTS).map((k) => [k, Skin.FONTS[k].label]),
      skin.font,
      (v) => {
        skin.font = v;
        changed();
      },
    );
    right.appendChild(font.wrap);

    const radWrap = el('label', 'skin-ed__field');
    radWrap.appendChild(el('span', 'skin-ed__label', 'Corners'));
    const radRow = el('span', 'skin-ed__range');
    const rad = el('input', 'field__range');
    rad.type = 'range';
    rad.min = String(Skin.RADIUS_MIN);
    rad.max = String(Skin.RADIUS_MAX);
    rad.step = '1';
    const radEcho = el('span', 'skin-ed__echo');
    rad.addEventListener('input', () => {
      skin.radius = Number(rad.value);
      radEcho.textContent = `${rad.value} px`;
      changed();
    });
    radRow.appendChild(rad);
    radRow.appendChild(radEcho);
    radWrap.appendChild(radRow);
    right.appendChild(radWrap);

    const hdr = selectRow('Header', [['label', 'Label (Apex)'], ['bar', 'Coloured bar']], skin.headers.style, (v) => {
      skin.headers.style = v;
      changed();
    });
    right.appendChild(hdr.wrap);
    const flags = el('div', 'skin-ed__flags');
    const hItal = toggleRow('Header italic', skin.headers.italic, (v) => { skin.headers.italic = v; changed(); });
    const hUp = toggleRow('Header capitals', skin.headers.upper, (v) => { skin.headers.upper = v; changed(); });
    const nItal = toggleRow('Names italic', skin.names.italic, (v) => { skin.names.italic = v; changed(); });
    const nUp = toggleRow('Names in capitals', skin.names.upper, (v) => { skin.names.upper = v; changed(); });
    for (const t of [hItal, hUp, nItal, nUp]) flags.appendChild(t.wrap);
    right.appendChild(flags);

    const prow = selectRow('Your row', [['bar', 'Full-width bar'], ['pill', 'Rounded pill']], skin.playerRow, (v) => {
      skin.playerRow = v;
      changed();
    });
    right.appendChild(prow.wrap);

    // Logo
    const logoWrap = el('div', 'skin-ed__field skin-ed__logo');
    logoWrap.appendChild(el('span', 'skin-ed__label', 'Logo'));
    const logoRow = el('div', 'skin-ed__logorow');
    const thumb = el('img', 'skin-ed__thumb');
    thumb.alt = '';
    const file = el('input');
    file.type = 'file';
    file.accept = 'image/png,image/jpeg,image/webp,image/svg+xml';
    file.hidden = true;
    const pickBtn = el('button', 'btn btn--ghost btn--sm', 'Choose image…');
    pickBtn.type = 'button';
    pickBtn.addEventListener('click', () => file.click());
    const clearBtn = el('button', 'btn btn--ghost btn--sm', 'Remove');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => {
      logo = null;
      changed();
    });
    const logoMsg = el('span', 'skin-ed__logomsg');
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      logoMsg.textContent = '';
      try {
        logo = await readLogo(f);
        if (placement === 'none') placement = 'header-right';
        changed();
      } catch (err) {
        logoMsg.textContent = err.message;
      }
    });
    logoRow.appendChild(thumb);
    logoRow.appendChild(pickBtn);
    logoRow.appendChild(clearBtn);
    logoRow.appendChild(file);
    logoWrap.appendChild(logoRow);
    const place = selectRow(
      'Where',
      [['header-right', 'Every widget header, right'], ['tables', 'Relative and Standings only'], ['none', 'Nowhere']],
      placement,
      (v) => {
        placement = v;
        changed();
      },
    );
    logoWrap.appendChild(place.wrap);
    logoWrap.appendChild(logoMsg);
    right.appendChild(logoWrap);

    body.appendChild(left);
    body.appendChild(right);

    /* ---- footer ---- */
    const foot = el('footer', 'sheet__foot');
    const del = el('button', 'btn btn--ghost', 'Remove skin');
    del.type = 'button';
    del.hidden = !existing;
    const msg = el('span', 'skin-ed__msg');
    const btns = el('span', 'skin-ed__btns');
    const cancel = el('button', 'btn btn--ghost', 'Cancel');
    cancel.type = 'button';
    const save = el('button', 'btn btn--accent', 'Save skin');
    save.type = 'button';
    btns.appendChild(cancel);
    btns.appendChild(save);
    foot.appendChild(del);
    foot.appendChild(msg);
    foot.appendChild(btns);

    panel.appendChild(head);
    panel.appendChild(body);
    panel.appendChild(foot);
    sheet.appendChild(scrim);
    sheet.appendChild(panel);
    document.body.appendChild(sheet);

    /* ---- behaviour ---- */
    function current() {
      skin.name = nameIn.value.trim() || code;
      return Skin.normalizeSkin({
        ...skin,
        logo: logo && placement !== 'none' ? { placement, data: logo } : null,
      });
    }

    function paintControls() {
      nameIn.value = skin.name;
      for (const k of Skin.COLOR_KEYS) colorInputs[k].value = skin.colors[k];
      font.sel.value = skin.font;
      rad.value = String(skin.radius);
      radEcho.textContent = `${skin.radius} px`;
      hdr.sel.value = skin.headers.style;
      hItal.box.checked = skin.headers.italic;
      hUp.box.checked = skin.headers.upper;
      nItal.box.checked = skin.names.italic;
      nUp.box.checked = skin.names.upper;
      prow.sel.value = skin.playerRow;
    }

    function post() {
      try {
        if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'apex:skin-preview', skin: current() }, '*');
      } catch {
        /* frame not ready — its load handler posts */
      }
    }

    function changed() {
      const s = current();
      thumb.hidden = !logo;
      if (logo) thumb.src = logo;
      clearBtn.hidden = !logo;
      place.sel.value = placement;
      warn.textContent = '';
      for (const w of s ? Skin.warnings(s) : []) warn.appendChild(el('li', '', w));
      post();
    }

    function loadFrame() {
      for (const b of tabs.querySelectorAll('button')) b.dataset.on = String(b.dataset.w === previewWidget);
      if (!previewBase) {
        frame.hidden = true;
        off.hidden = false;
        return;
      }
      frame.hidden = false;
      off.hidden = true;
      const size = previewWidget === 'standings' ? [572, 520] : [420, 330];
      frame.style.width = `${size[0]}px`;
      frame.style.height = `${size[1]}px`;
      frame.src = `${previewBase}/widget.html?w=${previewWidget}&preview=1&autohide=0&audio=off&skinpreview=1`;
    }
    frame.addEventListener('load', () => {
      post();
      // The page's own scripts may still be booting; say it again shortly.
      setTimeout(post, 300);
    });

    function close() {
      closeEditor();
    }
    x.addEventListener('click', close);
    scrim.addEventListener('click', close);
    cancel.addEventListener('click', close);
    sheet.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close();
    });
    nameIn.addEventListener('input', () => changed());

    save.addEventListener('click', async () => {
      const s = current();
      if (!s) {
        msg.textContent = 'That skin could not be read.';
        return;
      }
      save.disabled = true;
      msg.textContent = 'Saving…';
      const out = await api.admin.skinSave({
        code,
        skin: { ...s, logo: { placement: logo ? placement : 'none' } },
        logo: logo && placement !== 'none' ? logo : null,
      });
      save.disabled = false;
      if (!out || !out.ok) {
        msg.textContent = (out && out.error) || 'Could not save it.';
        return;
      }
      closeEditor();
      if (typeof onSaved === 'function') onSaved('saved');
    });

    del.addEventListener('click', async () => {
      const ok =
        typeof window.apexConfirm === 'function'
          ? await window.apexConfirm({
              title: `Remove the skin for ${code}?`,
              message: 'The partner and their drivers go back to the Apex look straight away.',
              okLabel: 'Remove',
            })
          : true;
      if (!ok) return;
      const out = await api.admin.skinDelete(code);
      if (!out || !out.ok) {
        msg.textContent = (out && out.error) || 'Could not remove it.';
        return;
      }
      closeEditor();
      if (typeof onSaved === 'function') onSaved('removed');
    });

    editor = { sheet };
    paintControls();
    changed();
    loadFrame();
    nameIn.focus();
  }

  function closeEditor() {
    if (editor && editor.sheet && editor.sheet.parentNode) editor.sheet.parentNode.removeChild(editor.sheet);
    editor = null;
  }

  /* ---- boot ---- */
  function boot() {
    mountPicker(document.getElementById('skin-pick-slot'));
    void loadState();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // readLogo is shared with the partner's own designer (skin-designer.js), so a
  // logo is downscaled the same way whoever uploads it.
  window.ApexPartnerSkins = { mountPicker, pickerRow, openEditor, refresh: loadState, readLogo };
})();
