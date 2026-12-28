/**
 * overlay-gallery.js — the Overlays tab: a gallery, and one page per widget.
 * -----------------------------------------------------------------------------
 * The tab used to be a wall of dense cards, each carrying a URL box, two
 * sliders, a dropdown and two switches — "busy, which makes it look
 * complicated", as a streamer put it. It is now two levels:
 *
 *   GALLERY  a picture of every widget, a name, one plain line and two small
 *            pills saying where it is on. Search and category chips. No
 *            settings at all. Click a picture to open the widget.
 *
 *   WIDGET   the widget LIVE and large on the left — its real OBS page in an
 *            iframe, so every change on the right shows on it as it is made —
 *            and its settings on the right: the two destinations as big
 *            switches, the OBS link, then folding sections for style, what to
 *            show, look, anything only this widget has, and its position.
 *
 * The pictures are never mock-ups. Each one is a capture of the widget's own
 * OBS page, taken by the app (electron/overlay-gallery.js) in the driver's own
 * style and settings, over a track from their own LMU install. Until a capture
 * exists the card shows a quiet placeholder, not an invented picture.
 *
 * Every control on the widget page is built by the SAME row builders the old
 * cards used (opacityRow, textRow, designRow, standingsRow, relativeRow in
 * control-panel.js), handed in through create() — so the settings they write,
 * their ids and their behaviour are unchanged. Settings that used to sit in
 * Settings ▸ Display & audio (radar car size, MFD auto-fade, iRacing pit
 * commands) and the Sponsor branding card are MOVED onto their widget's page
 * from #ov-parked in index.html and moved back when it closes, so their
 * listeners and ids stay exactly where control-panel.js put them.
 *
 * Loaded before control-panel.js, which calls
 *   window.ApexOverlayGallery.create(deps) → { render, open, close, shown, left, status }
 *
 * The Training tab is a second instance (Carl, 2026-12-28: "make sure the
 * Training tab has the same menu style as the normal overlays"): the same
 * gallery and widget page over the training widgets, with its own words
 * (`labels`), no pictures (`captures: false` — a training widget draws
 * nothing until Training mode is live in practice, so there is nothing to
 * photograph) and its own switch handlers.
 */

(function () {
  'use strict';

  /** The filter chips, in order. `category` on each catalog entry (main.js). */
  const CATEGORIES = [
    { id: 'all', label: 'All' },
    { id: 'race', label: 'Race' },
    { id: 'car', label: 'Car & dash' },
    { id: 'timing', label: 'Timing' },
    { id: 'pit', label: 'Pit & energy' },
    { id: 'flags', label: 'Flags & weather' },
  ];

  /**
   * What an empty capture means, per widget: these draw nothing until there is
   * something to draw, and "appears in a session" is more use than a blank box.
   */
  const EMPTY_HINT = {
    radar: 'Shows up when a car is alongside you',
    mfd: 'Shows up once you are in a session',
    irpit: 'Shows up in the pit lane',
    r3epit: 'Shows up in the pit lane',
    racecontrol: 'Flags and calls show up during a session',
    damage: 'Shows up once you are in a session',
    limits: 'Shows up once you are in a session',
  };
  const EMPTY_DEFAULT = 'Shows up once you are in a session';

  /** The words the Overlays tab uses; another instance (Training) overrides some. */
  const DEFAULT_LABELS = {
    back: 'All overlays',
    screen: 'On my screen',
    screenHint: 'Drawn over the game while you drive',
    stream: 'On stream',
    streamHint: 'Ready to add to OBS as a Browser Source',
    masterOff: 'Your screen overlays are switched off.',
    masterOn: 'Turn on Show in game',
    positionHint:
      'Lost it off screen after changing monitors or resolution? This brings it back to the middle of your main screen. Move it from there with your overlay hotkey (edit layout).',
    // A line under the OBS link, for widgets whose source needs saying more.
    obsNote: '',
    // With captures off: what the picture area says instead.
    idle: 'Shows up once you are in a session',
  };

  /**
   * The widget's OBS-page size before its first capture has measured it, so the
   * live preview has a sensible box straight away. Mirrors PAGE_WIDTH in
   * electron/overlay-gallery.js for the widgets that fill their source.
   */
  const FIRST_SIZE = {
    standings: [572, 760],
    racecontrol: [352, 160],
    pacedelta: [352, 220],
    refpace: [352, 220],
    trackmap: [372, 320],
    mfd: [372, 720],
    speedo: [914, 437],
  };
  const FIRST_SIZE_DEFAULT = [420, 300];
  /**
   * Widgets that scale themselves to their source rather than sizing to their
   * text: the preview gives them the OBS source size from the catalog (`obs`),
   * or a taller design (the LMP2 CDU) would be squeezed into the box the last
   * design measured.
   */
  const SCALES_TO_SOURCE = new Set(['speedo']);

  /** Largest the live preview is drawn, in CSS px, before it is scaled down. */
  const STAGE_MAX_H = 620;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function create(deps) {
    const {
      grid, // #overlay-list
      gallery, // #ov-gallery
      detail, // #ov-detail
      parked, // #ov-parked
      search, // #ov-search
      chips, // #ov-cats
      none, // #ov-none
      rows, // { opacityRow, textRow, designRow, standingsRow, relativeRow, mfdScreensRow, speedoClassicRow, trackmapRow, deltaRow }
      icon, // (name) => svg markup
      setObs, // async (id, on)
      setIngame, // async (id, on)
      copyUrl, // (url, label)
      openInBrowser, // (url)
      resetPosition, // async (o) => boolean
      refresh, // async () => fresh overlays (also re-renders)
      ingameOn, // () => boolean — the Dashboard's Show in game
      turnOnIngame, // () => void
      scrollTop, // () => void
      api, // window.apex.gallery, or undefined
    } = deps;
    /** Overrides for DEFAULT_LABELS (the Training tab's words). */
    const L = { ...DEFAULT_LABELS, ...(deps.labels || {}) };
    /** False: never wait for a picture — this gallery has none (Training). */
    const captures = deps.captures !== false;

    let list = [];
    let category = 'all';
    let query = '';
    let openId = null;
    let status = { running: false, feed: 'stopped' };
    /** id → { src, empty, w, h } from the capture service. */
    const thumbs = new Map();
    /** id → data URL | null (null: no LMU art — the gradient). */
    const backdrops = new Map();
    /** id → the grid card's parts, for in-place picture updates. */
    const tiles = new Map();
    /** The open widget page's live parts. */
    let page = null;

    /**
     * The standings tower, as the live preview, reports the OBS source width it
     * needs at the current text size and columns (widgets/standings.js
     * reportMinWidth) — wider than the catalogue's fixed figure once the text
     * is big or iRacing's IR columns are open. Grow the preview to it and put
     * it in the "Set the source to" line, so the advice matches what is drawn.
     */
    function onWidgetMinWidth(ev) {
      const d = ev && ev.data;
      if (!d || d.type !== 'apex:widget-min-width' || !page) return;
      if (!/^http:\/\/127\.0\.0\.1(:\d+)?$/.test(String(ev.origin || ''))) return;
      if (!page.frame || ev.source !== page.frame.contentWindow) return;
      if (d.id !== page.o.id) return;
      const w = Math.round(Number(d.w));
      if (!(w > 0 && w < 4000) || w === page.minW) return;
      page.minW = w;
      const o = page.o;
      if (page.sizeStrong && o.obs && o.obs.w && o.obs.h) {
        page.sizeStrong.textContent = `${Math.max(o.obs.w, w)} × ${o.obs.h}`;
      }
      layoutFrame();
    }
    if (typeof window.addEventListener === 'function') window.addEventListener('message', onWidgetMinWidth);
    let artAsked = false;

    /* ------------------------------ chips ------------------------------ */

    const chipEls = [];
    for (const c of CATEGORIES) {
      const b = el('button', 'ovg__chip', c.label);
      b.type = 'button';
      b.dataset.cat = c.id;
      b.setAttribute('aria-pressed', String(c.id === category));
      b.addEventListener('click', () => {
        category = c.id;
        for (const x of chipEls) x.setAttribute('aria-pressed', String(x.dataset.cat === category));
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

    function matches(o) {
      if (category !== 'all' && (o.category || 'race') !== category) return false;
      if (!query) return true;
      const hay = `${o.label} ${o.tagline || ''} ${o.description || ''} ${o.id}`.toLowerCase();
      return query.split(/\s+/).every((w) => hay.includes(w));
    }

    function applyFilter() {
      let shown = 0;
      for (const o of list) {
        const t = tiles.get(o.id);
        if (!t) continue;
        const on = matches(o);
        t.li.hidden = !on;
        if (on) shown++;
      }
      if (none) none.hidden = shown > 0 || !list.length;
      // A chip with nothing under it in this sim is still a valid answer
      // ("no pit widgets here"), so chips stay; the empty line says so.
    }

    /* ----------------------------- pictures ---------------------------- */

    /** The stage behind a picture: the LMU track, or the gradient. */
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

    /** One picture: the capture, the "appears in a session" line, or the wait. */
    function paintShot(stage, o, shotImg, note) {
      if (!captures) {
        shotImg.hidden = true;
        note.hidden = false;
        note.textContent = L.idle;
        stage.dataset.state = 'empty';
        return;
      }
      const t = thumbs.get(o.id);
      if (t && t.src && !t.empty) {
        shotImg.src = t.src;
        shotImg.hidden = false;
        note.hidden = true;
        stage.dataset.state = 'ready';
      } else if (t && t.empty) {
        shotImg.hidden = true;
        note.hidden = false;
        note.textContent = EMPTY_HINT[o.id] || EMPTY_DEFAULT;
        stage.dataset.state = 'empty';
      } else {
        shotImg.hidden = true;
        note.hidden = false;
        note.textContent = status.running ? 'Taking a picture…' : 'Press Start to see it';
        stage.dataset.state = 'waiting';
      }
    }

    function pills(o) {
      const wrap = el('span', 'ovtile__pills');
      if (o.ingame) wrap.appendChild(el('span', 'ovpill', L.screen)).dataset.on = 'true';
      if (o.enabled) wrap.appendChild(el('span', 'ovpill', L.stream)).dataset.on = 'true';
      if (!o.ingame && !o.enabled) wrap.appendChild(el('span', 'ovpill', 'Off')).dataset.on = 'false';
      return wrap;
    }

    /* ------------------------------ gallery ---------------------------- */

    function renderGrid() {
      grid.innerHTML = '';
      tiles.clear();
      for (const o of list) {
        const li = el('li', 'ovtile');
        li.dataset.id = o.id;
        li.dataset.cat = o.category || 'race';
        const hit = el('button', 'ovtile__hit');
        hit.type = 'button';
        hit.setAttribute('aria-label', `${o.label}: ${o.tagline || o.description || ''}. Open its settings`);
        const stage = el('span', 'ovtile__stage');
        const shot = el('img', 'ovtile__shot');
        shot.alt = '';
        shot.decoding = 'async';
        const note = el('span', 'ovtile__note');
        const glyph = el('span', 'ovtile__glyph');
        glyph.innerHTML = icon ? icon((window.APEX_WIDGET_ICONS || {})[o.id] || 'monitor') : '';
        stage.appendChild(glyph);
        stage.appendChild(shot);
        stage.appendChild(note);
        const body = el('span', 'ovtile__body');
        const name = el('span', 'ovtile__name', o.label);
        const line = el('span', 'ovtile__line', o.tagline || o.description || '');
        const pillWrap = pills(o);
        body.appendChild(name);
        body.appendChild(line);
        body.appendChild(pillWrap);
        hit.appendChild(stage);
        hit.appendChild(body);
        hit.addEventListener('click', () => void open(o.id));
        li.appendChild(hit);
        grid.appendChild(li);
        paintBackdrop(stage, o.id);
        paintShot(stage, o, shot, note);
        tiles.set(o.id, { li, stage, shot, note, pills: pillWrap, body });
      }
      applyFilter();
    }

    /** Fresh catalog from control-panel.js — every renderOverlays lands here. */
    function render(overlays) {
      list = Array.isArray(overlays) ? overlays.slice() : [];
      renderGrid();
      if (openId) {
        const o = list.find((x) => x.id === openId);
        // A sim switch can take the open widget away; back to the gallery.
        if (!o) close();
        else if (page) updatePage(o);
      }
    }

    /* ---------------------------- widget page --------------------------- */

    function bigSwitch(title, hint, on, onChange) {
      const wrap = el('label', 'ovd__dest');
      wrap.dataset.on = String(!!on);
      const text = el('span', 'ovd__dest-text');
      text.appendChild(el('span', 'ovd__dest-title', title));
      text.appendChild(el('span', 'ovd__dest-hint', hint));
      const sw = el('span', 'switch');
      const input = el('input');
      input.type = 'checkbox';
      input.checked = !!on;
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

    function section(title, open, sims) {
      const d = el('details', 'ovd__sec');
      if (open) d.open = true;
      if (sims) d.dataset.sims = sims;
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

    function sentence(s) {
      const t = String(s || '').toLowerCase();
      return t.charAt(0).toUpperCase() + t.slice(1);
    }

    /** Put every borrowed control back where control-panel.js keeps it. */
    function returnParked() {
      if (!page) return;
      for (const n of page.borrowed) parked.appendChild(n);
      page.borrowed = [];
    }

    function previewUrl(o) {
      // preview=1: not counted as an overlay in use (server classifyOverlayLoad).
      // autohide=0: always drawn, even on the sim's menus. audio=off: the panel
      // must never beep.
      return `${o.url}${o.url.includes('?') ? '&' : '?'}preview=1&autohide=0&audio=off`;
    }

    function feedLine() {
      if (!status.running) return 'The overlays are stopped. Press Start at the top to see this live.';
      if (status.feed === 'live') return 'Live, from the game.';
      if (status.feed === 'demo') return 'Live, with sample data. It shows the real thing once the game is running.';
      return 'Waiting for the game. It fills in once you are in a session.';
    }

    function buildPage(o) {
      detail.innerHTML = '';
      const borrowed = [];

      const back = el('button', 'ovd__back');
      back.type = 'button';
      back.innerHTML = icon ? icon('arrow-left') : '';
      back.appendChild(document.createTextNode(L.back));
      back.addEventListener('click', () => close());

      const head = el('div', 'ovd__head');
      const title = el('h1', 'view__title ovd__title', o.label);
      const desc = el('p', 'view__sub ovd__desc', o.description || o.tagline || '');
      head.appendChild(title);
      head.appendChild(desc);

      /* -- left: the widget, live -- */
      const stage = el('div', 'ovd__stage');
      paintBackdrop(stage, o.id);
      const fit = el('div', 'ovd__fit');
      const frame = el('iframe', 'ovd__frame');
      frame.title = `${o.label}, live`;
      frame.setAttribute('tabindex', '-1');
      frame.setAttribute('aria-hidden', 'true');
      // Scripts and its own origin (it talks to the local server over a
      // WebSocket and keeps a little in localStorage); no popups, no
      // navigating the panel, no forms.
      frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      fit.appendChild(frame);
      const emptyNote = el('p', 'ovd__empty');
      const offNote = el('p', 'ovd__off', 'Press Start at the top to see it live.');
      stage.appendChild(fit);
      stage.appendChild(emptyNote);
      stage.appendChild(offNote);
      const caption = el('p', 'ovd__caption');

      const left = el('div', 'ovd__left');
      left.appendChild(stage);
      left.appendChild(caption);

      /* -- right: the settings -- */
      const side = el('div', 'ovd__side');

      const dests = el('div', 'ovd__dests');
      const screen = bigSwitch(L.screen, L.screenHint, o.ingame, (on) => void setIngame(o.id, on));
      const stream = bigSwitch(L.stream, L.streamHint, o.enabled, (on) => void setObs(o.id, on));
      dests.appendChild(screen.wrap);
      dests.appendChild(stream.wrap);
      side.appendChild(dests);

      // Show in game is the master switch for everything "on my screen".
      const igNote = el('div', 'ovd__ignote');
      igNote.appendChild(el('span', '', L.masterOff));
      const igBtn = el('button', 'btn btn--accent btn--sm', L.masterOn);
      igBtn.type = 'button';
      igBtn.addEventListener('click', () => {
        turnOnIngame();
        igNote.hidden = true;
      });
      igNote.appendChild(igBtn);
      side.appendChild(igNote);

      const obs = el('div', 'ovd__obs');
      const copy = el('button', 'btn btn--accent ovd__copy');
      copy.type = 'button';
      copy.innerHTML = icon ? icon('copy') : '';
      copy.appendChild(document.createTextNode('Copy the OBS link'));
      copy.addEventListener('click', () => copyUrl(page ? page.o.url : o.url, o.label));
      const look = el('button', 'iconbtn sm ovd__open');
      look.type = 'button';
      look.title = 'Open it in your browser';
      look.setAttribute('aria-label', `Open ${o.label} in your browser`);
      look.innerHTML = icon ? icon('external-link') : 'Open';
      look.addEventListener('click', () => openInBrowser(page ? page.o.url : o.url));
      obs.appendChild(copy);
      obs.appendChild(look);
      side.appendChild(obs);
      const size = el('p', 'ovd__size');
      let sizeStrong = null;
      if (o.obs && o.obs.w && o.obs.h) {
        size.appendChild(document.createTextNode('Set the source to '));
        sizeStrong = el('strong', '', `${o.obs.w} × ${o.obs.h}`);
        size.appendChild(sizeStrong);
        size.appendChild(document.createTextNode(' in OBS.'));
        size.title = o.obs.note || `This widget draws at a fixed size; OBS's own 800 × 600 is not big enough for it.`;
      } else {
        size.textContent = 'In OBS: Sources, +, Browser, paste the link.';
      }
      side.appendChild(size);
      if (L.obsNote) side.appendChild(el('p', 'ovd__size ovd__obsnote', L.obsNote));

      const secs = el('div', 'ovd__secs');
      if (Array.isArray(o.designs) && o.designs.length) {
        const s = section(o.designsLabel ? sentence(o.designsLabel) : 'Style', true,
          Array.isArray(o.designsSims) && o.designsSims.length ? o.designsSims.join(' ') : '');
        s.body.appendChild(rows.designRow(o));
        // The MFD's Screens editor hides itself unless STYLE is Screens.
        if (o.mfdScreens && rows.mfdScreensRow) s.body.appendChild(rows.mfdScreensRow(o));
        // The Classic speedo's Centre choice hides itself unless STYLE is Classic.
        if (o.speedoClassic && rows.speedoClassicRow) {
          s.body.appendChild(rows.speedoClassicRow(o));
          // The readout switch has no control here — it is a wheel button. The
          // data attribute lets the Centre row's STYLE listener hide it with
          // the row whenever the style is not Classic.
          const info = el(
            'p',
            'ovd__hint',
            'Wheel button: bind “Classic dash: switch laps/temps ⇄ % left/tyre life” in Bindings ' +
              '(Widgets) to flip the rev counter between laps left + tyre temps and fuel/energy % left + tyre life.',
          );
          info.dataset.speedoCentreFor = o.id;
          info.hidden = o.design !== 'classic';
          s.body.appendChild(info);
        }
        secs.appendChild(s.d);
      }
      const mapView = !!(o.trackmapView && rows.trackmapRow);
      const deltaView = !!(o.deltaView && rows.deltaRow);
      if (o.view || o.relativeView || mapView || deltaView) {
        const s = section('What to show', true);
        if (o.view) s.body.appendChild(rows.standingsRow(o));
        if (o.relativeView) s.body.appendChild(rows.relativeRow(o));
        // The track map's Sector lines choice (Off / Practice only / Always).
        if (mapView) s.body.appendChild(rows.trackmapRow(o));
        // The Delta bar's sector colours (On / Off).
        if (deltaView) s.body.appendChild(rows.deltaRow(o));
        secs.appendChild(s.d);
      }
      {
        const s = section('Look', !(o.designs && o.designs.length) && !o.view && !o.relativeView);
        // The partner skin picker (partner-skins.js) — only when this account
        // may use one; it applies to every widget at once.
        const skinRow = window.ApexPartnerSkins && window.ApexPartnerSkins.pickerRow();
        if (skinRow) s.body.appendChild(skinRow);
        s.body.appendChild(rows.opacityRow(o));
        if (o.textSizeApplies) s.body.appendChild(rows.textRow(o));
        const hint = el('p', 'ovd__hint', 'Auto follows the Widget background and Text size in Settings.');
        s.body.appendChild(hint);
        secs.appendChild(s.d);
      }
      // This widget's own settings, borrowed from #ov-parked.
      for (const n of Array.from(parked.querySelectorAll('.ov-extra'))) {
        const ids = String(n.dataset.ovFor || '').split(/\s+/);
        if (!ids.includes(o.id)) continue;
        const s = section(n.dataset.ovTitle || 'More', false, n.dataset.sims || '');
        s.body.appendChild(n);
        borrowed.push(n);
        secs.appendChild(s.d);
      }
      {
        const s = section('Position on screen', false);
        s.body.appendChild(el('p', 'ovd__hint', L.positionHint));
        const reset = el('button', 'btn btn--ghost btn--sm ovd__reset');
        reset.type = 'button';
        reset.innerHTML = icon ? icon('rotate-ccw') : '';
        reset.appendChild(document.createTextNode('Reset position'));
        reset.setAttribute('aria-label', `Reset ${o.label} position to the centre of the main screen`);
        reset.addEventListener('click', async () => {
          reset.disabled = true;
          try {
            await resetPosition(page ? page.o : o);
          } finally {
            reset.disabled = false;
          }
        });
        s.body.appendChild(reset);
        secs.appendChild(s.d);
      }
      side.appendChild(secs);

      const body = el('div', 'ovd__body');
      body.appendChild(left);
      body.appendChild(side);

      detail.appendChild(back);
      detail.appendChild(head);
      detail.appendChild(body);

      page = { o, stage, fit, frame, emptyNote, offNote, caption, screen, stream, igNote, borrowed, back, src: null, sizeStrong, minW: 0 };
      updatePage(o);
      layoutFrame();
    }

    /** Refresh the open page in place — never rebuild it (the iframe would reload). */
    function updatePage(o) {
      if (!page) return;
      page.o = o;
      page.screen.input.checked = !!o.ingame;
      page.screen.wrap.dataset.on = String(!!o.ingame);
      page.stream.input.checked = !!o.enabled;
      page.stream.wrap.dataset.on = String(!!o.enabled);
      page.igNote.hidden = !!ingameOn() || !o.ingame;
      paintBackdrop(page.stage, o.id);
      paintStage();
    }

    function paintStage() {
      if (!page) return;
      const o = page.o;
      const want = status.running ? previewUrl(o) : '';
      if (want !== page.src) {
        page.src = want;
        // about:blank rather than removing the attribute: a stopped server
        // must drop the old page's socket, not leave it retrying.
        page.frame.src = want || 'about:blank';
      }
      page.frame.hidden = !want;
      page.offNote.hidden = !!want;
      const t = thumbs.get(o.id);
      const empty = !!(want && t && t.empty);
      page.emptyNote.hidden = !empty;
      page.emptyNote.textContent = (EMPTY_HINT[o.id] || EMPTY_DEFAULT) + '. Nothing to draw right now.';
      page.caption.textContent = feedLine();
      page.stage.dataset.state = !want ? 'off' : empty ? 'empty' : 'live';
    }

    /** Size the iframe to the widget's OBS page and scale it into the stage. */
    function layoutFrame() {
      if (!page) return;
      const o = page.o;
      const t = thumbs.get(o.id);
      const first = FIRST_SIZE[o.id] || FIRST_SIZE_DEFAULT;
      let w;
      let h;
      if (SCALES_TO_SOURCE.has(o.id) && o.obs && o.obs.w && o.obs.h) {
        w = o.obs.w;
        h = o.obs.h;
      } else {
        w = Math.max(80, Math.round((t && t.w) || first[0]));
        // A little room under it: a widget that grows by a row must not be cut.
        h = Math.max(60, Math.round((t && t.h) || first[1]) + 24);
      }
      // A widget that has said how wide its source must be (see onWidgetMinWidth).
      if (page.minW > w) w = page.minW;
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

    // Re-fit when the STAGE changes size (window resize, the layout dropping
    // to one column). Only then: the stage's height is fixed in CSS, so the
    // frame's own resize cannot feed back into this.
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

    async function open(id) {
      // Fresh values first: the rows on the page are built from the catalog
      // entry, and the last one this module saw can predate a slider drag.
      try {
        await refresh();
      } catch {
        /* the last list is still good enough to draw */
      }
      const o = list.find((x) => x.id === id);
      if (!o) return;
      returnParked();
      openId = id;
      buildPage(o);
      gallery.hidden = true;
      detail.hidden = false;
      if (resizeObs) resizeObs.observe(page.stage);
      scrollTop();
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
      detail.innerHTML = '';
      detail.hidden = true;
      gallery.hidden = false;
      // Back on the card the driver came from, for the keyboard.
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

    function takeThumb(p) {
      if (!p || !p.id) return;
      thumbs.set(p.id, { src: p.src, empty: !!p.empty, w: p.w, h: p.h });
      const t = tiles.get(p.id);
      const o = list.find((x) => x.id === p.id);
      if (t && o) paintShot(t.stage, o, t.shot, t.note);
      if (page && page.o.id === p.id) {
        paintStage();
        layoutFrame();
      }
    }

    function takeBackdrop(p) {
      if (!p || !p.id) return;
      backdrops.set(p.id, p.src || null);
      const t = tiles.get(p.id);
      if (t) paintBackdrop(t.stage, p.id);
      if (page && page.o.id === p.id) paintBackdrop(page.stage, p.id);
    }

    if (api) {
      if (typeof api.onThumb === 'function') api.onThumb(takeThumb);
      if (typeof api.onBackdrop === 'function') api.onBackdrop(takeBackdrop);
    }

    /** The Overlays tab came into view: back to the gallery, and fetch pictures. */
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

    /** Server status from control-panel.js's renderStatus. */
    function setStatus(s) {
      const before = status.running;
      status = { running: !!(s && s.running), feed: (s && s.running && s.feed) || 'stopped' };
      if (before !== status.running) {
        for (const o of list) {
          const t = tiles.get(o.id);
          if (t) paintShot(t.stage, o, t.shot, t.note);
        }
        // Started while the gallery was open: ask for the pictures again.
        if (captures && status.running && artAsked && !gallery.hidden) void shown();
      }
      if (page) paintStage();
    }

    return { render, open, close, shown, left, status: setStatus, isOpen: () => !!openId, CATEGORIES };
  }

  window.ApexOverlayGallery = { create, CATEGORIES };
})();
