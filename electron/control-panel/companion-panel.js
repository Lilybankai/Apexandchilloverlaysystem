/**
 * companion-panel.js — pit calls and messages from a phone, on the control panel.
 * -----------------------------------------------------------------------------
 * A small stack of cards over whichever tab is open. A pit call has Confirm and
 * Can't do it; a message has Dismiss. Main (electron/companion-cloud.js) owns
 * the list and decides when a card goes; this only draws it.
 *
 * The words come from somebody else's phone: textContent only, never innerHTML.
 * Run in a stub DOM by scripts/test-companion.js.
 */

(function () {
  'use strict';

  const api = window.apex && window.apex.companion;
  const box = document.querySelector('#phone-calls');
  if (!api || !box) return;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(label, className, onClick) {
    const b = el('button', `btn btn--sm ${className}`, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  function card(from, text, buttons, hint) {
    const node = el('div', 'phone-call');
    const row = el('div', 'phone-call__buttons');
    row.append(...buttons);
    node.append(el('div', 'phone-call__from', from), el('p', 'phone-call__text', text), row);
    if (hint) node.append(el('p', 'phone-call__hint', hint));
    return node;
  }

  /** Two clicks on one card must not send two answers. */
  function once(run) {
    let used = false;
    return () => {
      if (used) return;
      used = true;
      run().catch(() => {});
    };
  }

  function pitCard(call) {
    const answer = (status) => once(async () => {
      const res = await api.answer(call.id, status);
      if (!res || res.ok) return;
      // Answered on their phone, replaced or timed out while the card was up.
      const late = card(call.from, 'That pit call had already ended.', [
        button('Dismiss', 'btn--ghost', () => {
          late.remove();
          box.hidden = !box.children.length;
        }),
      ]);
      box.append(late);
      box.hidden = false;
    });
    return card(
      call.from,
      call.line,
      [button('Confirm', 'btn--accent', answer('confirmed')), button("Can't do it", 'btn--ghost', answer('declined'))],
      'Your answer goes back to them. Set the pit menu yourself.',
    );
  }

  function messageCard(m) {
    return card(m.from, m.text, [button('Dismiss', 'btn--ghost', once(() => api.dismiss(m.id)))]);
  }

  function render(state) {
    const calls = (state && state.pitCalls) || [];
    const messages = (state && state.messages) || [];
    box.replaceChildren(...messages.map(messageCard), ...calls.map(pitCard));
    box.hidden = !calls.length && !messages.length;
  }

  api.onState(render);
  api.state().then(render).catch(() => {});
})();
