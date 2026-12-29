/**
 * partner-pimax.js — Pimax, our VR headset partner, in the VR tab.
 * -----------------------------------------------------------------------------
 * Apex & Chill partners with Pimax for the Dream Air headset (Carl,
 * 2026-12-28: they "just want a spot in the AIO for being partners"). Two
 * spots, no popups:
 *   - one slim card under the VR tab's panel gallery (#vr-partner) — it is a
 *     VR headset, so that is where somebody is already thinking about one;
 *   - a banner at the top of the Dashboard (#dash-partner), added 2026-12-29
 *     ("make the pimax stuff more visible, add a banner on the main
 *     dashboard"). Its Hide button puts it away for HIDE_DAYS, remembered in
 *     localStorage, so it is seen without nagging.
 * Both carry the CHILL code with a copy button, "Shop Dream Air", and the
 * commission disclosure.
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
  /** The headset and "Pimax DREAM AIR" lockup, from Pimax's stream pack (07 Floating). */
  const HERO = '../../overlay/img/partners/pimax/dream-air.png';
  /** How long the Dashboard banner stays away after Hide. */
  const HIDE_DAYS = 30;
  const HIDE_KEY = 'apex.partner.pimax.hiddenUntil';

  /** Is the Dashboard banner hidden right now? */
  function heroHidden(store, now) {
    try {
      const until = Number(store && store.getItem(HIDE_KEY));
      return Number.isFinite(until) && until > (now || Date.now());
    } catch {
      return false;
    }
  }
  function hideHero(store, now) {
    try { store && store.setItem(HIDE_KEY, String((now || Date.now()) + HIDE_DAYS * 86400000)); } catch { /* no storage */ }
  }
  function storage() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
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

  /** The Dashboard banner: the headset, the line, the code, Shop, Hide. */
  function heroBlock(onHide) {
    const wrap = el('section', 'pmx-hero');
    wrap.setAttribute('aria-label', 'Pimax, our VR partner');

    const art = el('img', 'pmx-hero__art');
    art.src = HERO;
    art.alt = 'Pimax Dream Air';
    wrap.appendChild(art);

    const text = el('div', 'pmx-hero__text');
    text.appendChild(el('span', 'pmx-hero__tag', 'Our VR partner'));
    text.appendChild(el('span', 'pmx-hero__title', `Race in VR with the ${PIMAX.product}`));
    text.appendChild(el('span', 'pmx-hero__line', 'A compact, high-resolution PC VR headset. Use our code for money off at checkout.'));
    wrap.appendChild(text);

    const act = el('div', 'pmx-hero__act');
    const chip = button('pmx__chip pmx-hero__chip', 'copy', PIMAX.code, `Copy the code ${PIMAX.code}`);
    chip.setAttribute('aria-label', `Copy the discount code ${PIMAX.code}`);
    chip.addEventListener('click', () => copyWithAck(chip, PIMAX.code));
    act.appendChild(chip);
    act.appendChild(el('span', 'pmx__off', `${PIMAX.codeOff} at checkout`));
    const shop = button('btn btn--accent pmx-hero__shop', 'external-link', 'Shop Dream Air', 'Opens the Pimax store in your browser');
    shop.addEventListener('click', () => {
      if (bridge().openInBrowser) void bridge().openInBrowser(PIMAX.shopUrl);
    });
    act.appendChild(shop);
    wrap.appendChild(act);

    const hide = el('button', 'pmx-hero__hide', 'Hide');
    hide.type = 'button';
    hide.title = `Hide this for ${HIDE_DAYS} days`;
    hide.addEventListener('click', () => onHide && onHide());
    wrap.appendChild(hide);

    wrap.appendChild(el('p', 'pmx-hero__disclose', PIMAX.disclosure));
    return wrap;
  }

  /** Dashboard: the banner, unless hidden in the last HIDE_DAYS. */
  function mountDashboard(host) {
    if (!host || host.dataset.mounted) return;
    host.dataset.mounted = 'true';
    const store = storage();
    if (heroHidden(store)) { host.hidden = true; return; }
    host.appendChild(heroBlock(() => {
      hideHero(store);
      host.hidden = true;
      host.replaceChildren();
    }));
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
    mountDashboard(document.getElementById('dash-partner'));
  }

  return { PIMAX, LOGO, HERO, HIDE_DAYS, HIDE_KEY, heroHidden, hideHero, mountAll };
});
