/**
 * partner-pimax.js — Pimax, our VR headset partner, in the VR tab.
 * -----------------------------------------------------------------------------
 * Apex & Chill partners with Pimax for the Dream Air headset (Carl,
 * 2026-12-28: they "just want a spot in the AIO for being partners"). That
 * spot is one slim card under the VR tab's panel gallery (#vr-partner) — it is
 * a VR headset, so that is where somebody is already thinking about one. Logo,
 * a line, the CHILL code with a copy button, "Shop Dream Air", and the
 * commission disclosure. No popups, nothing anywhere else.
 *
 * The logo lives in overlay/img/partners/pimax/ (packaged by
 * electron-builder's `overlay/**`); the panel reaches it as ../../overlay/…,
 * which the page's `img-src 'self'` allows.
 *
 * The Shop link opens in the system browser through
 * `window.apex.openInBrowser`, whose main-process allowlist (EXTERNAL_HOSTS in
 * main.js) names the two Pimax hosts; anything else is refused there.
 *
 * Classic script (window.APEX_PIMAX) + module.exports, so the data can be
 * asserted headlessly (scripts/test-partner-pimax.js).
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
    // The affiliate link for the headset itself.
    shopUrl:
      'https://store.pimax.com/products/pimax-dream-air?ref=ijktvhxq&utm_campaign=affiliate_promotions&utm_medium=affiliate&utm_source=goaffpro',
    // The whole store, same referral. Not on the card today; its host is on
    // main.js's allowlist so a second button needs no main-process change.
    storeUrl: 'https://pimaxcom.myshopify.com/?ref=ijktvhxq',
    code: 'CHILL',
    codeOff: '2% off',
    disclosure: 'We may earn a commission if you buy through this link.',
  };

  /** The logo, as seen from electron/control-panel/index.html. */
  const LOGO = '../../overlay/img/partners/pimax/logo-white.png';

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
   */
  function partnerBlock() {
    const wrap = el('div', 'pmx');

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
      el('span', 'pmx__line', 'A compact, high-resolution PC VR headset — our partner for sim racing in VR.'),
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

  function mountAll() {
    if (typeof document === 'undefined') return;
    mountVr(document.getElementById('vr-partner'));
  }

  return { PIMAX, LOGO, mountAll };
});
