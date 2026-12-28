/**
 * partner-pimax.js — Pimax, our VR headset partner, in two places.
 * -----------------------------------------------------------------------------
 * Apex & Chill has an affiliate deal with Pimax for the Dream Air headset
 * (Carl, 2026-12-28). It shows up in exactly two places, and nowhere else —
 * no popups, no banners, nothing that interrupts:
 *
 *   VR tab        one slim card under the panel gallery (#vr-partner). It is
 *                 a VR headset, so that is where somebody is already thinking
 *                 about one. Logo, a line, the CHILL code with a copy button,
 *                 "Shop Dream Air", and the commission disclosure.
 *
 *   Streamers     a "Sponsors" pane (#streamers-partner): the same partner
 *                 block, then the stream graphics Pimax made for us — each
 *                 with its suggested width at 1080p, a "Copy OBS link" (the
 *                 overlay server serves overlay/partner.html?g=<id>, the PNG on
 *                 a transparent page) and one "Open folder" that copies the
 *                 PNGs somewhere OBS's Image source can point at (main.js
 *                 `partner:openGraphics` — the packaged copies sit inside
 *                 app.asar, which Explorer and OBS cannot open).
 *
 * The PNGs live in overlay/img/partners/pimax/ so the overlay server can serve
 * them and electron-builder's `overlay/**` packs them; the panel reaches the
 * same files as ../../overlay/…, which the page's `img-src 'self'` allows.
 * GRAPHICS below is the only list of them — overlay/partner.html carries its
 * own copy of the ids (it cannot load this file), and scripts/test-partner-
 * pimax.js checks the two agree and that every file is on disk.
 *
 * Links open in the system browser through `window.apex.openInBrowser`, whose
 * main-process allowlist (EXTERNAL_HOSTS in main.js) names the two Pimax
 * hosts; anything else is refused there, not here.
 *
 * Classic script (window.APEX_PIMAX) + module.exports, so the data and the
 * pure helpers can be asserted headlessly.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.APEX_PIMAX = api;
    if (root.document) {
      if (root.document.readyState === 'loading') {
        root.document.addEventListener('DOMContentLoaded', () => api.mountAll());
      } else {
        api.mountAll();
      }
    }
  }
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /** The deal. Change the code or the links here and nowhere else. */
  const PIMAX = {
    product: 'Pimax Dream Air',
    // The affiliate link for the headset itself — the QR in scan-dream-air.png
    // points here too.
    shopUrl:
      'https://store.pimax.com/products/pimax-dream-air?ref=ijktvhxq&utm_campaign=affiliate_promotions&utm_medium=affiliate&utm_source=goaffpro',
    // The whole store, same referral.
    storeUrl: 'https://pimaxcom.myshopify.com/?ref=ijktvhxq',
    code: 'CHILL',
    codeOff: '2% off',
    disclosure: 'We may earn a commission if you buy through this link.',
  };

  /** Where the files are, under the overlay root (served AND packaged). */
  const ASSET_DIR = 'img/partners/pimax/';
  const STREAM_DIR = `${ASSET_DIR}stream/`;
  /** The same folder seen from electron/control-panel/index.html. */
  const PANEL_ROOT = '../../overlay/';

  /**
   * The stream graphics, in the order Pimax numbered them (01–08; 05 came in
   * the Promo folder). `min`/`max` are Pimax's suggested widths on a 1080p
   * stream (Start-here.txt); `w`/`h` the PNG's own pixels, for the aspect.
   */
  const GRAPHICS = [
    { id: 'trackside', file: 'trackside.png', name: 'Trackside', use: 'A corner of the screen while racing', min: 310, max: 380, w: 1116, h: 396 },
    { id: 'sprint', file: 'sprint.png', name: 'Sprint', use: 'A slim strip beside the timing graphics', min: 280, max: 360, w: 1448, h: 280 },
    { id: 'christmas', file: 'christmas.png', name: 'Christmas', use: 'Holiday streams', min: 310, max: 380, w: 1068, h: 417 },
    { id: 'grid-badge', file: 'grid-badge.png', name: 'Grid badge', use: 'Beside your camera', min: 150, max: 220, w: 880, h: 896 },
    { id: 'chill-pit-bar', file: 'chill-pit-bar.png', name: 'CHILL pit bar', use: 'Shows the CHILL code — for while the code is live', min: 450, max: 560, w: 1656, h: 348 },
    { id: 'scan-dream-air', file: 'scan-dream-air.png', name: 'Scan for Dream Air', use: 'A QR code to the Dream Air page — show it in a break so viewers have time to scan', min: 250, max: 315, w: 627, h: 873 },
    { id: 'floating', file: 'floating.png', name: 'Floating', use: 'No backing plate', min: 260, max: 320, w: 1248, h: 424 },
    { id: 'apex-and-chill', file: 'apex-and-chill.png', name: 'Apex & Chill strip', use: 'The Apex & Chill Racing channel strip', min: 410, max: 510, w: 1485, h: 318 },
  ];

  const LOGO = `${PANEL_ROOT}${ASSET_DIR}logo-white.png`;

  /** The panel-relative path of a graphic, for the thumbnails. */
  function panelSrc(g) {
    return `${PANEL_ROOT}${STREAM_DIR}${g.file}`;
  }

  /**
   * The OBS Browser Source address of a graphic: our transparent wrapper page,
   * which draws the PNG to fill the source.
   * @param {number} port  the overlay server's HTTP port (settings.httpPort)
   */
  function obsUrl(port, id) {
    return `http://127.0.0.1:${Number(port) || 8082}/partner.html?g=${encodeURIComponent(id)}`;
  }

  /**
   * The Browser Source size for a graphic: Pimax's largest suggested width,
   * and the height that keeps the PNG's aspect — so the source box and the
   * picture are the same shape and nothing is letterboxed.
   */
  function obsSize(g) {
    const width = g.max;
    return { width, height: Math.round((width * g.h) / g.w) };
  }

  /** "310–380 px wide" */
  function widthLine(g) {
    return `${g.min}–${g.max} px wide at 1080p`;
  }

  /* ------------------------------------------------------------------ DOM -- */

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function icon(name) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('class', 'icon');
    const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    u.setAttribute('href', `#i-${name}`);
    s.appendChild(u);
    return s;
  }

  function button(cls, iconName, label, title) {
    const b = el('button', cls);
    b.type = 'button';
    if (iconName) b.appendChild(icon(iconName));
    b.appendChild(el('span', '', label));
    if (title) b.title = title;
    return b;
  }

  /** The bridge, or a no-op one (the harness, a test). */
  function bridge() {
    return (typeof window !== 'undefined' && window.apex) || {};
  }

  /** Copy, then say so on the button for a moment. */
  function copyWithAck(btn, text, done) {
    const span = btn.querySelector('span');
    const was = span ? span.textContent : '';
    Promise.resolve(bridge().copy ? bridge().copy(text) : navigator.clipboard?.writeText(text))
      .catch(() => {})
      .then(() => {
        btn.dataset.copied = 'true';
        if (span) span.textContent = done || 'Copied';
        setTimeout(() => {
          btn.dataset.copied = 'false';
          if (span) span.textContent = was;
        }, 1600);
      });
  }

  /**
   * The partner block: logo, line, code, shop button, disclosure.
   * @param {{ compact?: boolean, line?: string }} [opts]
   */
  function partnerBlock(opts) {
    const o = opts || {};
    const wrap = el('div', 'pmx');
    if (o.compact) wrap.dataset.compact = 'true';

    const brand = el('div', 'pmx__brand');
    const logo = el('img', 'pmx__logo');
    logo.src = LOGO;
    logo.alt = 'Pimax';
    brand.appendChild(logo);
    brand.appendChild(el('span', 'pmx__tag', 'VR partner'));
    wrap.appendChild(brand);

    const text = el('div', 'pmx__text');
    text.appendChild(el('span', 'pmx__title', PIMAX.product));
    text.appendChild(
      el('span', 'pmx__line', o.line || 'A compact, high-resolution PC VR headset — our partner for sim racing in VR.'),
    );
    wrap.appendChild(text);

    const code = el('div', 'pmx__code');
    const chip = button('pmx__chip', 'copy', PIMAX.code, `Copy the code ${PIMAX.code}`);
    chip.setAttribute('aria-label', `Copy the discount code ${PIMAX.code}`);
    chip.addEventListener('click', () => copyWithAck(chip, PIMAX.code));
    code.appendChild(chip);
    code.appendChild(el('span', 'pmx__off', `${PIMAX.codeOff} at checkout`));
    wrap.appendChild(code);

    const shop = button('btn btn--accent btn--sm pmx__shop', 'external-link', 'Shop Dream Air', 'Opens the Pimax store in your browser');
    shop.addEventListener('click', () => {
      if (bridge().openInBrowser) void bridge().openInBrowser(PIMAX.shopUrl);
    });
    wrap.appendChild(shop);

    wrap.appendChild(el('p', 'pmx__disclose', PIMAX.disclosure));
    return wrap;
  }

  /** VR tab: the card under the gallery. */
  function mountVr(host) {
    if (!host || host.dataset.mounted) return;
    host.dataset.mounted = 'true';
    host.appendChild(partnerBlock());
  }

  /** The overlay server's port, fresh, for an OBS link. */
  async function currentPort() {
    try {
      const st = bridge().getState ? await bridge().getState() : null;
      return (st && st.settings && st.settings.httpPort) || 8082;
    } catch {
      return 8082;
    }
  }

  /** Streamers ▸ Sponsors: the partner, then the graphics. */
  function mountStreamers(host) {
    if (!host || host.dataset.mounted) return;
    host.dataset.mounted = 'true';

    const card = el('section', 'card pmx-card');
    const head = el('div', 'card__head');
    head.appendChild(el('h2', 'card__title', 'Pimax'));
    head.appendChild(el('p', 'card__desc', 'Our VR headset partner. Mention the code on stream or put it in your description — viewers get 2% off.'));
    card.appendChild(head);
    card.appendChild(partnerBlock({ compact: true }));
    host.appendChild(card);

    const gcard = el('section', 'card pmx-card');
    const ghead = el('div', 'card__head pmx-ghead');
    const gtext = el('div');
    gtext.appendChild(el('h2', 'card__title', 'Stream graphics'));
    const desc = el('p', 'card__desc');
    desc.textContent =
      'Pimax Dream Air graphics on transparent backgrounds. In OBS, add one as an Image source from the folder, or copy its link into a Browser Source (the overlays need to be started). Keep them clear of your lap times, mirrors and camera.';
    gtext.appendChild(desc);
    ghead.appendChild(gtext);
    const folder = button('btn btn--ghost btn--sm', 'folder', 'Open folder', 'Saves the PNGs to a folder on this PC and opens it, ready for an OBS Image source');
    const folderNote = el('span', 'field__hint pmx-folder-note');
    folderNote.setAttribute('aria-live', 'polite');
    folder.addEventListener('click', async () => {
      const b = bridge();
      if (!b.partner || !b.partner.openGraphics) return;
      folder.disabled = true;
      try {
        const r = await b.partner.openGraphics();
        folderNote.textContent = r && r.ok ? `Saved to ${r.dir}` : `Could not open the folder${r && r.error ? `: ${r.error}` : ''}`;
      } catch (err) {
        folderNote.textContent = `Could not open the folder: ${(err && err.message) || err}`;
      } finally {
        folder.disabled = false;
      }
    });
    const gact = el('div', 'pmx-gact');
    gact.appendChild(folder);
    ghead.appendChild(gact);
    gcard.appendChild(ghead);
    gcard.appendChild(folderNote);

    const grid = el('ul', 'pmx-grid');
    for (const g of GRAPHICS) {
      const li = el('li', 'pmx-tile');
      li.dataset.id = g.id;
      const stage = el('div', 'pmx-tile__stage');
      const img = el('img', 'pmx-tile__img');
      img.src = panelSrc(g);
      img.alt = `${g.name} graphic`;
      img.decoding = 'async';
      img.loading = 'lazy';
      stage.appendChild(img);
      li.appendChild(stage);
      const body = el('div', 'pmx-tile__body');
      body.appendChild(el('span', 'pmx-tile__name', g.name));
      body.appendChild(el('span', 'pmx-tile__use', g.use));
      const size = obsSize(g);
      body.appendChild(el('span', 'pmx-tile__size', widthLine(g)));
      body.appendChild(el('span', 'pmx-tile__size', `Browser Source ${size.width} × ${size.height}`));
      const copy = button('btn btn--ghost btn--sm pmx-tile__copy', 'link', 'Copy OBS link',
        `A Browser Source address — set the source to ${size.width} × ${size.height}`);
      copy.addEventListener('click', async () => copyWithAck(copy, obsUrl(await currentPort(), g.id)));
      body.appendChild(copy);
      li.appendChild(body);
      grid.appendChild(li);
    }
    gcard.appendChild(grid);
    gcard.appendChild(
      el('p', 'pmx__disclose', `The QR code and the ${PIMAX.code} code are Apex & Chill's partner links. ${PIMAX.disclosure}`),
    );
    host.appendChild(gcard);
  }

  function mountAll() {
    if (typeof document === 'undefined') return;
    mountVr(document.getElementById('vr-partner'));
    mountStreamers(document.getElementById('streamers-partner'));
  }

  return {
    PIMAX,
    GRAPHICS,
    ASSET_DIR,
    STREAM_DIR,
    panelSrc,
    obsUrl,
    obsSize,
    widthLine,
    mountAll,
  };
});
