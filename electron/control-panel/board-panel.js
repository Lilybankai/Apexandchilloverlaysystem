/**
 * board-panel.js — Settings, Application, Button board: the switch, the code for a
 * new phone and the phones that are allowed. Main (electron/board-link.js) owns
 * all of it; this only draws. A phone's name comes from the phone: textContent only.
 */

(function () {
  'use strict';

  const api = window.apex && window.apex.board;
  const card = document.querySelector('#board-card');
  if (!api || !card) return;
  const toggle = card.querySelector('#board-toggle');
  const body = card.querySelector('#board-body');
  let state = null;
  let problem = '';
  let clock = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }
  function button(label, className, onClick) {
    const b = el('button', `btn btn--sm ${className}`, label);
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      const res = await onClick().catch(() => ({ ok: false, error: 'That did not work. Try again.' }));
      problem = res && res.ok === false ? res.error || '' : '';
      render(await api.state().catch(() => state));
    });
    return b;
  }

  function codeBox(code) {
    const box = el('div', 'board-code');
    box.append(el('p', 'field__hint', 'On your phone: My PC, Button board. Type this code there.'));
    const text = el('div', 'board-code__text', code.text);
    text.setAttribute('aria-label', [...code.text.replace(/-/g, '')].join(' '));
    const mins = Math.max(1, Math.ceil((code.until - Date.now()) / 60000));
    const row = el('div', 'board-row');
    row.append(el('span', 'field__hint', `Good for ${mins} ${mins === 1 ? 'minute' : 'minutes'} and one phone.`), button('Cancel', 'btn--ghost', () => api.cancel()));
    box.append(text, row);
    return box;
  }

  function render(next) {
    if (!next) return;
    state = next;
    card.hidden = !state.offered;
    toggle.checked = state.enabled;
    clearInterval(clock);
    clock = state.code ? setInterval(() => render(state.code && state.code.until > Date.now() ? state : { ...state, code: null }), 20000) : null;
    body.hidden = !state.enabled;
    if (!state.enabled) { body.replaceChildren(); return; }
    const parts = [];
    for (const p of state.phones) {
      const row = el('div', 'board-row');
      const who = el('div', 'board-phone');
      who.append(el('strong', '', p.name), el('span', 'field__hint', p.here ? 'Board is open now' : 'Allowed'));
      row.append(who, button('Remove', 'btn--ghost', () => api.forget(p.id)));
      parts.push(row);
    }
    if (state.code) parts.push(codeBox(state.code));
    else {
      if (!state.phones.length) parts.push(el('p', 'field__hint', 'No phone is allowed yet.'));
      if (!state.full) parts.push(button(state.phones.length ? 'Allow another phone' : 'Allow a phone', state.phones.length ? 'btn--ghost' : 'btn--accent', () => api.allow()));
    }
    if (problem) { const p = el('p', 'field__hint board-problem', problem); p.setAttribute('role', 'alert'); parts.push(p); }
    body.replaceChildren(...parts);
  }

  toggle.addEventListener('change', async () => {
    problem = '';
    await window.apex.updateSettings({ buttonBoard: toggle.checked });
    render(await api.state());
  });
  api.onState(render);
  api.state().then(render).catch(() => {});
})();
