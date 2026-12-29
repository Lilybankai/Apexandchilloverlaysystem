/**
 * settings-panel.js — the Settings tab's search box and side nav extras.
 * -----------------------------------------------------------------------------
 * control-panel.js owns every setting on the tab: their values, their saves
 * and which pane is showing (showSettingsPane). This file only adds three
 * things on top, added in the 2026-12-29 redesign:
 *
 *   1. Search. Typing in #settings-search shows every pane at once and hides
 *      the rows that don't match: a row is a `.field` or a binding-list item,
 *      inside a card (`.card`) or a folding section (`.set-block`). A card
 *      whose title matches keeps all its rows. Nothing here sets or clears a
 *      `hidden` attribute — a miss is a class — so a card another script has
 *      hidden (Updates for non-staff, the delete row while signed out) stays
 *      hidden whatever the search says.
 *   2. The Partner & referral button: shown only while one of that pane's
 *      cards is, since both are hidden for most drivers.
 *   3. The closed summary on General ▸ Advanced ("Port 17080 · 30 Hz · demo
 *      off"), read off the controls.
 */

(function () {
  'use strict';

  const view = document.querySelector('.view[data-view="settings"]');
  const input = document.getElementById('settings-search');
  if (!view || !input) return;
  const empty = document.getElementById('settings-search-empty');

  /* ---- 1. search ---------------------------------------------------------- */

  // Each pane is labelled with its nav button's name while a search shows
  // them all at once (the label is drawn by settings-panel.css).
  for (const btn of view.querySelectorAll('#settings-seg button[data-settingspane]')) {
    const pane = view.querySelector(`.settings-pane[data-settingspane="${btn.dataset.settingspane}"]`);
    if (pane) pane.dataset.title = btn.textContent.trim();
  }

  const MISS = 'set-miss';
  const text = (el) => (el ? el.textContent || '' : '').replace(/\s+/g, ' ').toLowerCase();
  const shown = (el) => el.getClientRects().length > 0;

  function clearMarks() {
    for (const el of view.querySelectorAll('.' + MISS)) el.classList.remove(MISS);
  }

  function applySearch() {
    const q = input.value.trim().toLowerCase();
    clearMarks();
    for (const d of view.querySelectorAll('details[data-search-opened]')) {
      d.open = false;
      delete d.dataset.searchOpened;
    }
    if (!q) {
      view.removeAttribute('data-searching');
      if (empty) empty.hidden = true;
      return;
    }
    view.setAttribute('data-searching', 'true');
    const words = q.split(/\s+/);
    const hit = (t) => words.every((w) => t.includes(w));
    let found = 0;
    for (const pane of view.querySelectorAll('.settings-pane[data-settingspane]')) {
      let paneHits = 0;
      for (const block of pane.querySelectorAll('.card, .set-block')) {
        const head = block.querySelector(':scope > .card__head, :scope > summary');
        const rows = Array.from(block.querySelectorAll('.field, .binding-list > li'));
        const headHit = hit(text(head));
        let rowHits = 0;
        for (const row of rows) {
          const ok = headHit || hit(text(row));
          row.classList.toggle(MISS, !ok);
          if (ok) rowHits += 1;
        }
        // A card with no rows of its own (the Discord lists) is matched on
        // everything in it.
        const ok = headHit || rowHits > 0 || (!rows.length && hit(text(block)));
        block.classList.toggle(MISS, !ok);
        // A closed section with a hit opens, and closes again with the search.
        if (ok && block.tagName === 'DETAILS' && !block.open) {
          block.open = true;
          block.dataset.searchOpened = 'true';
        }
        if (ok && shown(block)) paneHits += 1;
      }
      pane.classList.toggle(MISS, paneHits === 0);
      found += paneHits;
    }
    if (empty) empty.hidden = found > 0;
  }

  function clearSearch() {
    if (!input.value) return;
    input.value = '';
    applySearch();
  }

  input.addEventListener('input', applySearch);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') clearSearch();
  });
  // Picking a section from the nav ends the search; control-panel.js shows
  // the pane from the same click.
  const nav = document.getElementById('settings-seg');
  if (nav) {
    nav.addEventListener('click', (e) => {
      if (e.target.closest('button[data-settingspane]')) clearSearch();
    });
  }

  /* ---- 2. the Partner & referral button ------------------------------------ */

  const partnerBtn = document.getElementById('settings-partner-btn');
  const partnerCards = ['ref-card', 'ref-apply-card']
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  function syncPartner() {
    if (!partnerBtn) return;
    const any = partnerCards.some((c) => !c.hidden);
    partnerBtn.hidden = !any;
    // The pane emptied under the driver (signed out, say): back to Account.
    const pane = view.querySelector('.settings-pane[data-settingspane="partner"]');
    if (!any && pane && pane.getAttribute('data-active') === 'true') {
      window.apexNav?.showSettingsPane('account');
    }
  }

  if (partnerBtn && partnerCards.length && typeof MutationObserver === 'function') {
    const mo = new MutationObserver(syncPartner);
    for (const c of partnerCards) mo.observe(c, { attributes: true, attributeFilter: ['hidden'] });
  }
  syncPartner();

  /* ---- 3. General ▸ Advanced summary ---------------------------------------- */

  const advSum = document.getElementById('settings-adv-sum');
  const port = document.getElementById('port-input');
  const rate = document.getElementById('rate-range');
  const demo = document.getElementById('demo-toggle');

  function renderAdvSum() {
    if (!advSum) return;
    const parts = [];
    if (port && port.value) parts.push(`Port ${port.value}`);
    if (rate && rate.value) parts.push(`${rate.value} Hz`);
    if (demo) parts.push(demo.checked ? 'demo on' : 'demo off');
    advSum.textContent = parts.join(' · ');
  }

  view.addEventListener('input', renderAdvSum);
  view.addEventListener('change', renderAdvSum);
  // control-panel.js fills the fields from settings without firing events,
  // so read them again whenever the tab is opened.
  if (typeof MutationObserver === 'function') {
    new MutationObserver(renderAdvSum).observe(view, { attributes: true, attributeFilter: ['data-active'] });
  }
  renderAdvSum();
  setTimeout(renderAdvSum, 1500);
})();
