/**
 * vr-gallery.js — the VR tab: a gallery of headset panels, and a page per panel.
 * -----------------------------------------------------------------------------
 * The same two levels as the Overlays tab (overlay-gallery.js), so the two read
 * as one product (Carl, 2026-12-13: "the VR overlay menu screen needs to be
 * made like the new overlay general overlay screen"):
 *
 *   GALLERY  a status strip (the VR master switch and where SteamVR is up to),
 *            then a picture of every widget that can go in the headset, with a
 *            pill saying whether it is in there and how big. Search and chips.
 *            No sliders. Click a picture to open that panel.
 *
 *   PANEL    the panel LIVE and large on the left — the headset page itself
 *            (overlay/vr.html) with only this widget on it, so it is drawn at
 *            the width and in the style the headset gets — and its settings on
 *            the right: "In the headset" as a big switch, then folding sections
 *            for size and distance, position, angle, look, anything only this
 *            panel has (the MFD's show/hide), and a reset.
 *
 * In the headset every widget is its own world-locked panel
 * (electron/vr/placement.js), so a panel here IS a widget: there is no "which
 * widgets are on this panel" to choose.
 *
 * Nothing on the panel page is built here. The sliders, the reset button, the
 * MFD's hide time and bindings are static markup in index.html under
 * #vr-parked, with their listeners in control-panel.js, and they are MOVED onto
 * the open panel's page and back again — the pattern overlay-gallery.js uses
 * for #ov-parked — so their ids, their listeners and the settings they write
 * are exactly what they were before the redesign. control-panel.js learns
 * which panel they are editing through `onOpen` (its `vrAdjustId`).
 *
 * The pictures are the Overlays gallery's own captures (the same widget in the
 * same style, from electron/overlay-gallery.js) over the same LMU backdrops;
 * this file only listens to the same pushes.
 *
 * Classic script (window.ApexVrGallery) + module.exports, so the pure helpers
 * can be asserted from scripts/test-vr.js and the renderer run in a vm.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ApexVrGallery = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /**
   * The filter chips: the two that are about the headset, then the Overlays
   * gallery's categories (`category` on each catalog entry, main.js).
   */
  const CHIPS = [
    { id: 'all', label: 'All' },
    { id: 'on', label: 'In the headset' },
    { id: 'race', label: 'Race' },
    { id: 'car', label: 'Car & dash' },
    { id: 'timing', label: 'Timing' },
    { id: 'pit', label: 'Pit & energy' },
    { id: 'flags', label: 'Flags & weather' },
  ];

  /**
   * The width each widget is drawn at on the headset page, in CSS px — the
   * rules in overlay/css/vr.css (the speedo states its own 900). Only the live
   * preview's first box before the page reports its real size.
   */
  const VR_PAGE_WIDTH = {
    speedo: 900,
    standings: 560,
    relative: 400,
    delta: 300,
    pacedelta: 340,
    refpace: 340,
    radar: 300,
    fuel: 400,
    tyres: 300,
    trackmap: 430,
    pedals: 360,
    weather: 440,
    racecontrol: 340,
    damage: 268,
    limits: 340,
    mfd: 400,
  };
  const VR_PAGE_WIDTH_DEFAULT = 400;

  /**
   * The page's opening line where the catalog's own wording is about OBS or a
   * mouse — nobody can click a panel in a headset.
   */
  const VR_DESC = {
    mfd: 'The pit menu and driving aids, brought up and driven by the pit-menu buttons on your wheel',
  };

  /** Largest the live preview is drawn, in CSS px, before it is scaled down. */
  const STAGE_MAX_H = 620;

  /**
   * Where SteamVR is up to, as a pill: a short label and a key for its colour.
   * The full sentence (which launch option, the frame rate) stays in
   * control-panel.js's renderVrStatus, beside the pill.
   * @param {boolean} enabled  the "Show in VR headset" switch
   * @param {object} status    main's status ({ running, vr: { state } })
   */
  function vrState(enabled, status) {
    const vr = (status && status.vr) || {};
    if (!enabled) return { key: 'off', label: 'VR is off' };
    if (!status || !status.running) return { key: 'stopped', label: 'Overlays stopped' };
    if (vr.state === 'connected') return { key: 'connected', label: 'In your headset' };
    if (vr.state === 'unavailable') return { key: 'unavailable', label: 'SteamVR not installed' };
    if (vr.state === 'error') return { key: 'error', label: 'SteamVR problem' };
    return { key: 'waiting', label: 'Waiting for SteamVR' };
  }

  /** Metres → whole centimetres. */
  const cm = (m) => Math.round((Number(m) || 0) * 100);

  /**
   * Where a panel sits, in words: "80 cm ahead · 32 cm below your eyes ·
   * 42 cm right". The same three numbers the sliders show, so the gallery and
   * the page can say it without a diagram.
   */
  function whereLine(w) {
    if (!w) return '';
    const parts = [`${cm(w.distance)} cm ahead`];
    const h = cm(w.height);
    parts.push(h === 0 ? 'at eye level' : `${Math.abs(h)} cm ${h < 0 ? 'below' : 'above'} your eyes`);
    const s = cm(w.side);
    parts.push(s === 0 ? 'centred' : `${Math.abs(s)} cm ${s < 0 ? 'left' : 'right'}`);
    return parts.join(' · ');
  }

  /** The card's size pill: "50 cm wide", plus the opacity when it is not full. */
  function sizeLine(w) {
    if (!w) return '';
    const op = Math.round((w.opacity ?? 1) * 100);
    return `${cm(w.width)} cm wide${op < 100 ? ` · ${op}%` : ''}`;
  }

  /**
   * The live preview: the headset page with just this widget. `fade=off` so
   * the MFD stays up (in the headset it hides when idle); `preview=1` so it is
   * not counted as an overlay in use; `audio=off` because the panel must never
   * beep; `autohide=0` so it draws on the sim's menus too.
   * @param {string} base  'http://127.0.0.1:<port>'
   */
  function previewUrl(base, id) {
    return `${base}/vr.html?widgets=${encodeURIComponent(id)}&fade=off&preview=1&autohide=0&audio=off`;
  }

  /** The overlay server's origin, from any catalog entry's OBS link. */
  function baseFrom(overlays) {
    for (const o of overlays || []) {
      const m = /^(https?:\/\/[^/]+)/.exec(String((o && o.url) || ''));
      if (m) return m[1];
    }
    return '';
  }

  /**
   * The gallery's rows: every headset widget this sim offers, in
   * placement.js's order, with its catalog entry for the words and its
   * settings for the pills. `offered(id)` is control-panel.js's vrOffered.
   */
  function panelsFor(vr, overlays, offered, labels) {
    const widgets = (vr && vr.widgets) || {};
    const byId = new Map((overlays || []).filter((o) => o && o.id).map((o) => [o.id, o]));
    const out = [];
    for (const id of Object.keys(widgets)) {
      if (typeof offered === 'function' && !offered(id)) continue;
      const o = byId.get(id) || {};
      out.push({
        id,
        label: o.label || (labels && labels[id]) || id,
        tagline: o.tagline || o.description || '',
        // The page's line: the one-line tagline first — the catalog's longer
        // description is written for OBS and the screen.
        description: VR_DESC[id] || o.tagline || o.description || '',
        category: o.category || 'race',
        w: widgets[id],
        on: !!(widgets[id] && widgets[id].on),
      });
    }
    return out;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function create(deps) {
    const {
      grid, // #vr-list
      gallery, // #vr-gallery
      detail, // #vr-detail
      parked, // #vr-parked
      search, // #vr-search
      chips, // #vr-cats
      none, // #vr-none
      stateEl, // #vr-state (the pill)
      stateLabel, // #vr-state-label
      countEl, // #vr-count
      icon, // (name) => svg markup
      labels, // VR_LABELS, the fallback names
      setOn, // async (id, on) — the widget in or out of the headset
      vrEnabled, // () => boolean — the master switch
      turnOnVr, // () => void — flips #vr-toggle
      onOpen, // (id | null) — the panel the parked controls now edit
      scrollTop, // () => void
      api, // window.apex.gallery, or undefined
    } = deps;

    let panels = [];
    let base = '';
    let filter = 'all';
    let query = '';
    let openId = null;
    let status = { running: false, feed: 'stopped' };
    let enabled = false;
    const thumbs = new Map(); // id → { src, empty, w, h }
    const backdrops = new Map(); // id → data URL | null
    const tiles = new Map();
    let page = null;
    let artAsked = false;

    /* ------------------------------ chips ------------------------------ */

    const chipEls = [];
    for (const c of CHIPS) {
      const b = el('button', 'ovg__chip', c.label);
      b.type = 'button';
      b.dataset.cat = c.id;
      b.setAttribute('aria-pressed', String(c.id === filter));
      b.addEventListener('click', () => {
        filter = c.id;
        for (const x of chipEls) x.setAttribute('aria-pressed', String(x.dataset.cat === filter));
        applyFilter();
      });
      chipEls.push(b);
      if (chips) chips.appendChild(b);
    }
    if (search) {
      search.addEventListener('input', () => {
        query = String(search.value || '').trim().toLowerCase();
        applyFilter();
      });
    }

    function matches(p) {
      if (filter === 'on' && !p.on) return false;
      if (filter !== 'all' && filter !== 'on' && p.category !== filter) return false;
      if (!query) return true;
      const hay = `${p.label} ${p.tagline} ${p.description} ${p.id}`.toLowerCase();
      return query.split(/\s+/).every((w) => hay.includes(w));
    }

    function applyFilter() {
      let shown = 0;
      for (const p of panels) {
        const t = tiles.get(p.id);
        if (!t) continue;
        const on = matches(p);
        t.li.hidden = !on;
        if (on) shown++;
      }
      if (none) {
        none.hidden = shown > 0 || !panels.length;
        none.textContent = filter === 'on' && !query
          ? 'Nothing is in the headset yet. Open a panel and switch it on.'
          : 'No panels match that. Try another word, or pick All.';
      }
    }

    /* ----------------------------- pictures ---------------------------- */

    function paintBackdrop(stage, id) {
      const src = backdrops.get(id);
      if (src) {
        stage.style.backgroundImage = `url("${src}")`;
        stage.dataset.art = 'lmu';
      } else {
        stage.style.backgroundImage = '';
        stage.dataset.art = src === null ? 'none' : 'pending';
      }
    }

    function paintShot(stage, id, shotImg, note) {
      const t = thumbs.get(id);
      if (t && t.src && !t.empty) {
        shotImg.src = t.src;
        shotImg.hidden = false;
        note.hidden = true;
        stage.dataset.state = 'ready';
      } else {
        shotImg.hidden = true;
        note.hidden = false;
        note.textContent = t && t.empty
          ? 'Shows up once you are in a session'
          : status.running ? 'Taking a picture…' : 'Press Start to see it';
        stage.dataset.state = t && t.empty ? 'empty' : 'waiting';
      }
    }

    function pills(p) {
      const wrap = el('span', 'ovtile__pills');
      const state = wrap.appendChild(el('span', 'ovpill', p.on ? 'In the headset' : 'Off'));
      state.dataset.on = String(p.on);
      if (p.on) wrap.appendChild(el('span', 'ovpill vrpill', sizeLine(p.w))).dataset.on = 'false';
      return wrap;
    }

    /* ------------------------------ gallery ---------------------------- */

    function renderGrid() {
      grid.innerHTML = '';
      tiles.clear();
      for (const p of panels) {
        const li = el('li', 'ovtile vrtile');
        li.dataset.id = p.id;
        li.dataset.on = String(p.on);
        const hit = el('button', 'ovtile__hit');
        hit.type = 'button';
        hit.setAttribute('aria-label', `${p.label}: ${p.on ? 'in the headset' : 'off'}. Open its panel settings`);
        const stage = el('span', 'ovtile__stage');
        const shot = el('img', 'ovtile__shot');
        shot.alt = '';
        shot.decoding = 'async';
        const note = el('span', 'ovtile__note');
        const glyph = el('span', 'ovtile__glyph');
        glyph.innerHTML = icon ? icon((window.APEX_WIDGET_ICONS || {})[p.id] || 'monitor') : '';
        stage.appendChild(glyph);
        stage.appendChild(shot);
        stage.appendChild(note);
        const body = el('span', 'ovtile__body');
        body.appendChild(el('span', 'ovtile__name', p.label));
        body.appendChild(el('span', 'ovtile__line', p.on ? whereLine(p.w) : p.tagline));
        body.appendChild(pills(p));
        hit.appendChild(stage);
        hit.appendChild(body);
        hit.addEventListener('click', () => open(p.id));
        li.appendChild(hit);
        grid.appendChild(li);
        paintBackdrop(stage, p.id);
        paintShot(stage, p.id, shot, note);
        tiles.set(p.id, { li, stage, shot, note });
      }
      applyFilter();
    }

    function paintStrip() {
      const st = vrState(enabled, status);
      if (stateEl) stateEl.dataset.state = st.key;
      if (stateLabel) stateLabel.textContent = st.label;
      if (countEl) {
        const n = panels.filter((p) => p.on).length;
        countEl.textContent = `${n} ${n === 1 ? 'panel' : 'panels'} in the headset`;
      }
      if (gallery) gallery.dataset.vr = st.key;
    }

    /**
     * Fresh settings from control-panel.js's renderVrSettings.
     * @param {object} vr        settings.vr (normalised)
     * @param {object[]} overlays the sim-filtered catalog (lastOverlays)
     * @param {(id: string) => boolean} offered
     */
    function render(vr, overlays, offered) {
      enabled = !!(vr && vr.enabled);
      panels = panelsFor(vr, overlays, offered, labels);
      base = baseFrom(overlays) || base;
      renderGrid();
      paintStrip();
      if (openId) {
        const p = panels.find((x) => x.id === openId);
        // A sim switch can take the open panel away; back to the gallery.
        if (!p) close();
        else if (page) updatePage(p);
      }
    }

    /* ----------------------------- panel page --------------------------- */

    function section(title, isOpen) {
      const d = el('details', 'ovd__sec');
      if (isOpen) d.open = true;
      const s = el('summary', 'ovd__sec-head');
      s.appendChild(el('span', 'ovd__sec-title', title));
      const chev = el('span', 'ovd__sec-chev');
      chev.innerHTML = icon ? icon('chevron-down') : '';
      s.appendChild(chev);
      d.appendChild(s);
      const body = el('div', 'ovd__sec-body');
      d.appendChild(body);
      return { d, body };
    }

    /**
     * The parked groups in markup order, taken once before anything has been
     * borrowed: putting them back must not reorder them, or the next page's
     * sections would come out in the order the last page returned them.
     */
    let parkedOrder = null;
    function parkedGroups() {
      if (!parkedOrder) parkedOrder = Array.from(parked.querySelectorAll('.vr-extra'));
      return parkedOrder;
    }

    function returnParked() {
      if (!page) return;
      if (page.borrowed.length) for (const n of parkedGroups()) parked.appendChild(n);
      page.borrowed = [];
    }

    function captionLine() {
      if (!status.running) return 'The overlays are stopped. Press Start at the top to see this live.';
      const feed = status.feed === 'live'
        ? 'Live, from the game.'
        : status.feed === 'demo'
          ? 'Live, with sample data.'
          : 'Waiting for the game.';
      return `${feed} Drawn as the headset draws it; its size in there is set on the right.`;
    }

    /** The page's own message: the headset page saying how big this widget is. */
    function onPreviewSize(ev) {
      const d = ev && ev.data;
      if (!d || d.type !== 'apex:vr-preview-size' || !page) return;
      if (!/^http:\/\/127\.0\.0\.1(:\d+)?$/.test(String(ev.origin || ''))) return;
      if (!page.frame || ev.source !== page.frame.contentWindow) return;
      if (d.id !== page.p.id) return;
      const w = Math.round(Number(d.w));
      const h = Math.round(Number(d.h));
      if (!(w > 0 && w < 4000 && h > 0 && h < 4000)) return;
      if (page.size && page.size[0] === w && page.size[1] === h) return;
      page.size = [w, h];
      layoutFrame();
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('message', onPreviewSize);
    }

    function buildPage(p) {
      detail.innerHTML = '';
      const borrowed = [];

      const back = el('button', 'ovd__back');
      back.type = 'button';
      back.innerHTML = icon ? icon('arrow-left') : '';
      back.appendChild(document.createTextNode('All VR panels'));
      back.addEventListener('click', () => close());

      const head = el('div', 'ovd__head');
      head.appendChild(el('h1', 'view__title ovd__title', p.label));
      const said = String(p.description || '').trim();
      head.appendChild(el('p', 'view__sub ovd__desc',
        `${said ? `${said}${/[.!?]$/.test(said) ? '' : '.'} ` : ''}Its own panel in the headset, fixed where you put it.`));

      /* -- left: the panel, live -- */
      const stage = el('div', 'ovd__stage');
      paintBackdrop(stage, p.id);
      const fit = el('div', 'ovd__fit');
      const frame = el('iframe', 'ovd__frame');
      frame.title = `${p.label} as the headset draws it, live`;
      frame.setAttribute('tabindex', '-1');
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      fit.appendChild(frame);
      const offNote = el('p', 'ovd__off', 'Press Start at the top to see it live.');
      stage.appendChild(fit);
      stage.appendChild(offNote);
      const caption = el('p', 'ovd__caption');
      const where = el('p', 'vrd__where');

      const left = el('div', 'ovd__left');
      left.appendChild(stage);
      left.appendChild(caption);
      left.appendChild(where);

      /* -- right: the settings -- */
      const side = el('div', 'ovd__side');

      const dests = el('div', 'ovd__dests');
      // In the headset: the one switch this panel has.
      const sw = el('label', 'ovd__dest');
      const swText = el('span', 'ovd__dest-text');
      swText.appendChild(el('span', 'ovd__dest-title', 'In the headset'));
      swText.appendChild(el('span', 'ovd__dest-hint', 'Its own panel, fixed in the cockpit where you put it'));
      const swWrap = el('span', 'switch');
      const input = el('input');
      input.type = 'checkbox';
      input.setAttribute('data-vr-widget', p.id);
      input.setAttribute('aria-label', `${p.label} in the VR headset`);
      const track = el('span', 'switch__track');
      track.appendChild(el('span', 'switch__thumb'));
      swWrap.appendChild(input);
      swWrap.appendChild(track);
      input.addEventListener('change', () => {
        sw.dataset.on = String(input.checked);
        void setOn(p.id, input.checked);
      });
      sw.appendChild(swText);
      sw.appendChild(swWrap);
      dests.appendChild(sw);
      // SteamVR: not a control, the state of the thing that draws the panel.
      const steam = el('div', 'ovd__dest vrd__steam');
      const steamText = el('span', 'ovd__dest-text');
      steamText.appendChild(el('span', 'ovd__dest-title', 'SteamVR'));
      const steamState = el('span', 'vrg__state');
      steamState.appendChild(el('span', 'vrg__dot'));
      const steamLabel = el('span', '');
      steamState.appendChild(steamLabel);
      steamText.appendChild(steamState);
      steam.appendChild(steamText);
      dests.appendChild(steam);
      side.appendChild(dests);

      // VR itself off: nothing on this page can show until it is on.
      const vrNote = el('div', 'ovd__ignote');
      vrNote.appendChild(el('span', '', 'VR is switched off, so no panel is drawn.'));
      const vrBtn = el('button', 'btn btn--accent btn--sm', 'Turn on Show in VR headset');
      vrBtn.type = 'button';
      vrBtn.addEventListener('click', () => turnOnVr());
      vrNote.appendChild(vrBtn);
      side.appendChild(vrNote);

      // Sections: each parked group whose data-vr-for names this panel (or
      // every panel, `*`), in markup order.
      const secs = el('div', 'ovd__secs');
      for (const n of parkedGroups()) {
        const ids = String(n.dataset.vrFor || '*').split(/\s+/);
        if (!ids.includes('*') && !ids.includes(p.id)) continue;
        const s = section(n.dataset.vrTitle || 'More', n.dataset.vrOpen === 'true');
        s.body.appendChild(n);
        borrowed.push(n);
        secs.appendChild(s.d);
      }
      side.appendChild(secs);

      const body = el('div', 'ovd__body');
      body.appendChild(left);
      body.appendChild(side);

      detail.appendChild(back);
      detail.appendChild(head);
      detail.appendChild(body);

      page = { p, stage, fit, frame, offNote, caption, where, sw, input, steam, steamState, steamLabel, vrNote, borrowed, back, src: null, size: null };
      updatePage(p);
      layoutFrame();
    }

    /** Refresh the open page in place — never rebuild it (the iframe would reload). */
    function updatePage(p) {
      if (!page) return;
      page.p = p;
      page.input.checked = p.on;
      page.sw.dataset.on = String(p.on);
      page.where.textContent = `${whereLine(p.w)} · ${sizeLine(p.w)}`;
      const st = vrState(enabled, status);
      page.steam.dataset.state = st.key;
      page.steamState.dataset.state = st.key;
      page.steamLabel.textContent = st.label;
      page.vrNote.hidden = !!(vrEnabled ? vrEnabled() : enabled);
      paintBackdrop(page.stage, p.id);
      paintStage();
    }

    function paintStage() {
      if (!page) return;
      const want = status.running && base ? previewUrl(base, page.p.id) : '';
      if (want !== page.src) {
        page.src = want;
        page.frame.src = want || 'about:blank';
      }
      page.frame.hidden = !want;
      page.offNote.hidden = !!want;
      page.caption.textContent = captionLine();
      page.stage.dataset.state = want ? 'live' : 'off';
    }

    /** Size the iframe to the widget on the headset page and scale it into the stage. */
    function layoutFrame() {
      if (!page) return;
      const id = page.p.id;
      let w;
      let h;
      if (page.size) {
        [w, h] = page.size;
      } else {
        // Before the page has said: the headset width, and the capture's shape.
        w = VR_PAGE_WIDTH[id] || VR_PAGE_WIDTH_DEFAULT;
        const t = thumbs.get(id);
        h = t && t.w && t.h ? Math.round((w * t.h) / t.w) : Math.round(w * 0.75);
      }
      // A little room under it: a widget that grows by a row must not be cut.
      h += 16;
      const box = page.stage.getBoundingClientRect();
      const availW = Math.max(120, (box.width || 640) - 48);
      const availH = Math.max(120, Math.min(STAGE_MAX_H, (box.height || 480) - 48));
      const s = Math.min(1, availW / w, availH / h);
      page.frame.style.width = `${w}px`;
      page.frame.style.height = `${h}px`;
      page.frame.style.transform = s < 1 ? `scale(${s})` : '';
      page.fit.style.width = `${Math.round(w * s)}px`;
      page.fit.style.height = `${Math.round(h * s)}px`;
    }

    let resizeObs = null;
    let stageSize = '';
    if (typeof ResizeObserver === 'function') {
      resizeObs = new ResizeObserver((entries) => {
        const r = entries[0] && entries[0].contentRect;
        const key = r ? `${Math.round(r.width)}x${Math.round(r.height)}` : '';
        if (key === stageSize) return;
        stageSize = key;
        layoutFrame();
      });
    }

    function open(id) {
      const p = panels.find((x) => x.id === id);
      if (!p) return;
      returnParked();
      openId = id;
      if (onOpen) onOpen(id);
      buildPage(p);
      gallery.hidden = true;
      detail.hidden = false;
      if (resizeObs) resizeObs.observe(page.stage);
      if (scrollTop) scrollTop();
      requestAnimationFrame(() => {
        layoutFrame();
        try {
          page && page.back.focus({ preventScroll: true });
        } catch {
          /* focus is a nicety */
        }
      });
    }

    function close() {
      const was = openId;
      returnParked();
      if (resizeObs && page) resizeObs.unobserve(page.stage);
      if (page) page.frame.src = 'about:blank';
      page = null;
      openId = null;
      if (onOpen) onOpen(null);
      detail.innerHTML = '';
      detail.hidden = true;
      gallery.hidden = false;
      if (was) {
        const t = tiles.get(was);
        const hit = t && t.li.querySelector('.ovtile__hit');
        if (hit) {
          try {
            hit.focus({ preventScroll: false });
          } catch {
            /* ditto */
          }
        }
      }
    }

    /* ----------------------- capture service feed ----------------------- */

    function takeThumb(t) {
      if (!t || !t.id) return;
      thumbs.set(t.id, { src: t.src, empty: !!t.empty, w: t.w, h: t.h });
      const tile = tiles.get(t.id);
      if (tile) paintShot(tile.stage, t.id, tile.shot, tile.note);
      if (page && page.p.id === t.id && !page.size) layoutFrame();
    }

    function takeBackdrop(b) {
      if (!b || !b.id) return;
      backdrops.set(b.id, b.src || null);
      const tile = tiles.get(b.id);
      if (tile) paintBackdrop(tile.stage, b.id);
      if (page && page.p.id === b.id) paintBackdrop(page.stage, b.id);
    }

    if (api) {
      if (typeof api.onThumb === 'function') api.onThumb(takeThumb);
      if (typeof api.onBackdrop === 'function') api.onBackdrop(takeBackdrop);
    }

    /** The VR tab came into view: back to the gallery, and fetch pictures. */
    async function shown() {
      if (openId) close();
      if (!api || typeof api.state !== 'function') return;
      try {
        const st = await api.state();
        if (st && st.thumbs) for (const id of Object.keys(st.thumbs)) takeThumb({ id, ...st.thumbs[id] });
        if (st && st.backdrops) for (const id of Object.keys(st.backdrops)) takeBackdrop({ id, src: st.backdrops[id] });
        artAsked = true;
      } catch {
        /* pictures are a nicety; the gallery works without them */
      }
    }

    /** Leaving the tab: drop the live preview, so its socket closes. */
    function left() {
      if (openId) close();
    }

    /**
     * A placement slider moved on the open page (control-panel.js's
     * commitVrField): keep the page's "where" line and the card's words in
     * step without rebuilding anything mid-drag.
     */
    function placed(id, w) {
      const p = panels.find((x) => x.id === id);
      if (!p || !w) return;
      p.w = w;
      if (page && page.p.id === id) page.where.textContent = `${whereLine(w)} · ${sizeLine(w)}`;
    }

    /** Server status from control-panel.js's renderStatus. */
    function setStatus(s) {
      const before = status.running;
      status = {
        running: !!(s && s.running),
        feed: (s && s.running && s.feed) || 'stopped',
        vr: (s && s.vr) || { state: 'off' },
      };
      if (before !== status.running) {
        for (const p of panels) {
          const t = tiles.get(p.id);
          if (t) paintShot(t.stage, p.id, t.shot, t.note);
        }
        if (status.running && artAsked && !gallery.hidden) void shown();
      }
      paintStrip();
      if (page) updatePage(page.p);
    }

    return {
      render,
      open,
      close,
      shown,
      left,
      status: setStatus,
      placed,
      openId: () => openId,
      isOpen: () => !!openId,
    };
  }

  return { create, vrState, whereLine, sizeLine, previewUrl, baseFrom, panelsFor, CHIPS, VR_PAGE_WIDTH };
});
