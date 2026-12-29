/* =========================================================================
 * dash-panel.js — Peripherals ▸ Wheel screens, Settings ▸ Hardware dash,
 * Admin ▸ dash codes
 * -------------------------------------------------------------------------
 * Main (electron/dash/service.js) decides who is offered the dash and pushes
 * the state; this file only shows it. The dash lives on the Wheel screens
 * page inside Peripherals (#pr-screen-page, opened from its card by
 * peripherals-panel.js), not on a tab of its own (Carl, 2026-12-29). The code
 * card is there on every channel, because it is how a hardware dash owner on
 * stable gets the page at all: an offered dash also shows the Peripherals tab
 * (control-panel.js applyPeripheralsTabVisibility reads apexDashAvailable).
 * ========================================================================= */
(function () {
  'use strict';
  const api = window.apex && window.apex.dash;
  const $ = (id) => document.getElementById(id);
  const page = $('pr-screen-page');
  if (!api || !page) return;

  const toggle = $('dsh-toggle');
  const line = $('dsh-line');
  const preview = $('dsh-preview');
  const chip = $('dsh-chip');
  const looks = Array.from(document.querySelectorAll('input[name="dsh-look"]'));
  let state = null;

  /** The Wheel screens card's and page's chip: what the dash is doing now. */
  function chipFor(s) {
    if (!s || !s.available) return { text: 'Coming', tone: 'muted', on: false };
    if (s.showing === 'panel') return { text: 'On screen', tone: 'ok', on: true };
    if (s.showing === 'preview') return { text: 'Preview', tone: 'ok', on: true };
    if (s.enabled) return { text: s.panel ? 'Starting' : 'No screen', tone: 'warn', on: false };
    return { text: s.panel ? 'Ready' : 'Off', tone: 'muted', on: false };
  }

  function lineFor(s) {
    if (s.showing === 'panel') return 'On your 1920 × 720 screen now.';
    if (s.showing === 'preview') return 'Showing in the preview window.';
    if (!s.panel) return 'No 1920 × 720 screen found. Plug it in and the dash opens on it by itself.';
    return s.enabled ? 'Starting…' : 'Your 1920 × 720 screen is ready.';
  }

  function render(s) {
    if (!s) return;
    state = s;
    window.apexDashAvailable = !!s.available;
    window.apexApplyPeripheralsTab?.();
    const c = chipFor(s);
    chip.textContent = c.text;
    chip.setAttribute('data-tone', c.tone);
    toggle.checked = s.enabled;
    line.textContent = lineFor(s);
    preview.textContent = s.preview ? 'Close the preview' : 'Preview in a window';
    for (const r of looks) r.checked = r.value === s.look;

    $('dash-code-form').hidden = s.owned;
    $('dash-code-desc').textContent = s.owned
      ? 'A hardware dash is registered to this account. Set it up in Peripherals, Wheel screens.'
      : 'Bought an Apex dash? Type the code from the card in the box to add Wheel screens to Peripherals on this account.';
    // peripherals-panel.js redraws the Wheel screens card from this.
    window.dispatchEvent(new CustomEvent('apex:dash-state'));
  }

  toggle.addEventListener('change', async () => {
    if (toggle.checked) window.APEX_FEATURE_CATALOG?.note('action:dash.on');
    render(await api.set({ enabled: toggle.checked }));
  });
  for (const r of looks) r.addEventListener('change', async () => render(await api.set({ look: r.value })));
  preview.addEventListener('click', async () => render(await api.preview(!(state && state.preview))));

  /* ---- The code from the box ---- */
  const input = $('dash-code-input');
  const button = $('dash-code-btn');
  const says = $('dash-code-status');
  async function register() {
    if (button.disabled) return;
    button.disabled = true;
    says.textContent = 'Checking…';
    try {
      const res = await api.redeem(input.value);
      says.textContent = res.ok ? '' : res.error || 'That code was not accepted.';
      if (res.ok) input.value = '';
      render(res.state);
    } catch {
      says.textContent = 'Could not check that code. Try again in a moment.';
    } finally {
      button.disabled = false;
    }
  }
  button.addEventListener('click', () => void register());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void register(); });

  /* ---- Admin: one code per box ---- */
  const admin = window.apex.admin;
  const list = $('adm-dash-list');
  const foot = $('adm-dash-foot');
  const el = (name, cls, text) => {
    const e = document.createElement(name);
    e.className = cls;
    if (text) e.textContent = text;
    return e;
  };
  function action(label, run) {
    const b = el('button', 'btn btn--ghost btn--sm', label);
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      const problem = await run();
      b.disabled = false;
      if (problem) foot.textContent = problem;
    });
    return b;
  }
  function row(c) {
    const li = el('li', 'admin-row');
    const who = el('div', 'admin-row__who');
    who.append(el('span', 'admin-row__name', c.code));
    if (c.note) who.append(el('span', 'admin-row__email', c.note));
    const used = c.redeemed_at ? `Registered: ${c.redeemed_by_name || 'Driver'}` : 'Unused';
    const change = (label, act) => action(label, async () => {
      const res = await admin.dashCodeSet({ code: c.code, action: act });
      if (!res.ok) return res.error;
      await load();
      return '';
    });
    const tools = el('span', 'admin-tools');
    tools.append(action('Copy', async () => { await window.apex.copy(c.code); }));
    // Release: sold on, or registered to the wrong account.
    if (c.redeemed_at) tools.append(change('Release', 'release'));
    tools.append(c.revoked_at ? change('Turn on', 'restore') : change('Turn off', 'revoke'));
    li.append(who, el('span', 'admin-row__last', c.revoked_at ? `Off (${used.toLowerCase()})` : used), tools);
    return li;
  }
  async function load() {
    const res = await admin.dashCodes();
    if (!res.ok) { foot.textContent = res.error; return; }
    list.replaceChildren(...res.codes.map(row));
    const used = res.codes.filter((c) => c.redeemed_at).length;
    foot.textContent = res.codes.length ? `${res.codes.length} codes, ${used} registered.` : 'No codes issued yet.';
  }
  const issue = $('adm-dash-issue');
  issue.addEventListener('click', async () => {
    issue.disabled = true;
    try {
      const res = await admin.issueDashCodes({ count: $('adm-dash-count').value, note: $('adm-dash-note').value });
      if (!res.ok || !res.codes.length) { foot.textContent = res.error || 'Could not issue codes.'; return; }
      await window.apex.copy(res.codes.join('\n'));
      await load();
      foot.textContent = res.codes.length === 1 ? 'New code copied to the clipboard.' : `${res.codes.length} new codes copied to the clipboard.`;
    } finally {
      issue.disabled = false;
    }
  });

  window.apexDash = {
    loadAdmin: () => void load().catch(() => {}),
    /** Latest state from main (null before the first). */
    state: () => state,
    /** The Wheel screens card: offered, its words and its chip. */
    card: () => ({
      available: !!(state && state.available),
      line: state && state.available ? lineFor(state) : '',
      chip: chipFor(state),
    }),
  };
  // The app can open straight on Admin, before this file has loaded.
  if (document.querySelector('.view[data-view="admin"][data-active="true"]')) window.apexDash.loadAdmin();
  api.onState(render);
  api.getState().then(render).catch(() => {});
})();
