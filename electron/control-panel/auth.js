/**
 * auth.js — renderer logic for the account screens.
 * -----------------------------------------------------------------------------
 * Pure DOM + the `window.apex.auth` bridge from preload.js. No framework and no
 * network access: every Supabase call happens in the main process, so this file
 * only routes between screens, validates enough to give instant feedback, and
 * renders whatever `{ ok, error }` comes back.
 *
 * Screens: signin · register · confirm · reset-request · reset-verify · reset-done
 */

'use strict';

const auth = window.apex && window.apex.auth;

/** Brand-panel copy, per screen — the pitch changes with the task at hand. */
const LEDE = {
  signin:
    'Sign in to manage your overlays, sync your lap database, and climb the league leaderboard.',
  register:
    'Every overlay, the lap database and the league boards — 7 days free, then £4.99/month. Racing in an Apex & Chill league? You ride free.',
  subscribe:
    'One subscription, everything: broadcast overlays, the in-game layer, setups, leaderboards and the race engineer. Cancel any time.',
  confirm:
    'One click in your inbox and your account is live — your laps then follow you to any PC you install the app on.',
  'reset-request':
    'Happens to everyone. Pop your email in and we will send a code to get you back on track.',
  'reset-verify':
    'Check your inbox (and spam) for a 6-digit code. Paste it here with your new password.',
  'reset-done':
    'Back in business. Sign in with the new password and your laps and settings pick up where they left off.',
};

const MIN_PASSWORD = 8;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* -------------------------------------------------------------------------- */
/*  Screen routing                                                            */
/* -------------------------------------------------------------------------- */

let current = 'signin';

/** The field autofocused when a screen opens, so the keyboard just works. */
const FOCUS = {
  signin: '#si-email',
  register: '#rg-name',
  'reset-request': '#rr-email',
  'reset-verify': '#rv-code',
};

function show(screen) {
  current = screen;
  for (const section of $$('.form')) {
    section.hidden = section.dataset.screen !== screen;
  }
  $('#pitch-lede').textContent = LEDE[screen] || LEDE.signin;
  clearMessage(screen);
  // Arriving at the paywall is the moment a promised discount has to be
  // visible. Fire-and-forget: the line appears a beat later if there is one,
  // and the screen is fully usable meanwhile.
  if (screen === 'subscribe') void renderReferral();

  const focus = FOCUS[screen] && $(FOCUS[screen]);
  if (focus) {
    // An empty field wins the focus; otherwise land on the first blank one so a
    // remembered email doesn't force a Tab press.
    const form = focus.closest('form');
    const blank = form ? $$('.inp', form).find((i) => !i.value) : null;
    (blank || focus).focus();
  }
}

/* -------------------------------------------------------------------------- */
/*  Messages                                                                  */
/* -------------------------------------------------------------------------- */

const MSG_ICON = { error: '#i-alert', ok: '#i-check', info: '#i-info' };

/** Render the banner for one screen. `kind` is 'error' | 'ok' | 'info'. */
function setMessage(screen, kind, text) {
  const box = $(`[data-msg="${screen}"]`);
  if (!box) return;
  box.dataset.kind = kind;
  box.innerHTML = '';

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', MSG_ICON[kind] || MSG_ICON.info);
  svg.appendChild(use);

  const span = document.createElement('span');
  span.textContent = text;

  box.append(svg, span);
  box.hidden = false;
}

function clearMessage(screen) {
  const box = $(`[data-msg="${screen}"]`);
  if (box) {
    box.hidden = true;
    box.textContent = '';
  }
  // Drop any field-level highlight from the previous attempt.
  const section = $(`.form[data-screen="${screen}"]`);
  if (section) for (const inp of $$('.inp', section)) delete inp.dataset.invalid;
}

/** Highlight the field the main process blamed, when it named one. */
function markField(screen, field) {
  if (!field) return;
  const section = $(`.form[data-screen="${screen}"]`);
  if (!section) return;
  const input = $(`.inp[name="${field}"]`, section);
  if (input) {
    input.dataset.invalid = 'true';
    input.focus();
  }
}

/* -------------------------------------------------------------------------- */
/*  Busy state                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Swap a button to a spinner while an await is in flight and lock its form, so
 * a double-press can't fire two signups. `data-label` restores the caption.
 */
function busy(button, on) {
  if (!button) return;
  const form = button.closest('form') || button.closest('.form');
  button.disabled = on;
  if (on) {
    button.innerHTML = '';
    const ring = document.createElement('span');
    ring.className = 'spinner';
    button.append(ring, document.createTextNode(button.dataset.label || ''));
  } else {
    button.textContent = button.dataset.label || '';
  }
  if (form) {
    for (const el of $$('.inp, .chk', form)) el.disabled = on;
  }
}

/** Wrap an async submit: clear, spin, run, un-spin — never leave it stuck. */
async function submit(screen, button, run) {
  clearMessage(screen);
  busy(button, true);
  try {
    await run();
  } catch (err) {
    // The detail is for the log, not the driver: a raw exception message on an
    // account screen reads as a crash and gives them nothing to do.
    console.error(`[auth] ${screen} failed:`, err);
    setMessage(
      screen,
      'error',
      'Something went wrong — please try again. If it keeps happening, use Report a problem.',
    );
  } finally {
    busy(button, false);
    refreshRegisterGate();
  }
}

/* -------------------------------------------------------------------------- */
/*  Password reveal                                                           */
/* -------------------------------------------------------------------------- */

for (const btn of $$('[data-reveal]')) {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.reveal);
    if (!input) return;
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    $('use', btn).setAttribute('href', showing ? '#i-eye' : '#i-eye-off');
    input.focus();
  });
}

/* -------------------------------------------------------------------------- */
/*  Plain navigation buttons                                                  */
/* -------------------------------------------------------------------------- */

/* The Terms / Privacy links inside the agree label. preventDefault matters:
 * without it the label forwards the click to the checkbox, so reading the
 * terms would silently tick "I agree" — the exact opposite of the point. */
for (const btn of $$('[data-legal]')) {
  btn.addEventListener('click', (evt) => {
    evt.preventDefault();
    window.apex.legal.open(btn.dataset.legal);
  });
}

for (const btn of $$('[data-go]')) {
  btn.addEventListener('click', () => {
    const target = btn.dataset.go;
    // Carry the email forward between the reset steps and back to sign-in, so
    // nobody retypes it three times.
    if (target === 'reset-request' && $('#si-email').value) {
      $('#rr-email').value = $('#si-email').value.trim();
    }
    if (target === 'signin' && !$('#si-email').value) {
      const carried = $('#rr-email').value || $('#rg-email').value;
      if (carried) $('#si-email').value = carried.trim();
    }
    if (target === 'reset-verify' && !$('#rv-email').value) {
      $('#rv-email').value = ($('#rr-email').value || '').trim();
    }
    show(target);
  });
}

/* -------------------------------------------------------------------------- */
/*  Sign in                                                                   */
/* -------------------------------------------------------------------------- */

$('#signin-form').addEventListener('submit', (evt) => {
  evt.preventDefault();
  const button = $('#signin-form button[type="submit"]');
  void submit('signin', button, async () => {
    const res = await auth.signIn({
      email: $('#si-email').value.trim(),
      password: $('#si-pw').value,
      remember: $('#si-remember').checked,
    });
    if (!res.ok) {
      setMessage('signin', 'error', res.error);
      markField('signin', res.field);
      return;
    }
    await enterOrSubscribe(); // panel if entitled, subscribe screen if not
  });
});

/* -------------------------------------------------------------------------- */
/*  Subscribe — the paywall between an account and the app                     */
/* -------------------------------------------------------------------------- */

const billing = window.apex && window.apex.billing;

/**
 * Route through the gate: main answers `entitled` from the server, and loads
 * the panel itself when the answer is yes. A "no" lands here, on the subscribe
 * screen, with the snapshot to phrase the button from.
 */
async function enterOrSubscribe() {
  const res = await auth.enterApp();
  if (res && res.entitled === false) {
    renderSubscribe(res.billing);
    show('subscribe');
  }
  // entitled (or an old main without the flag): main swapped the page already.
}

const PRICE_PENCE = 499;
const TRIAL_DAYS = 7;

/** The last billing snapshot and referral seen, so either can re-render the pitch. */
let subBilling = null;
let subReferral = null;

/** `499` → `£4.99`. */
function pounds(pence) {
  return `£${(pence / 100).toFixed(2)}`;
}

/** "7 December" — the day the first charge lands if the trial starts now. */
function trialChargeDate() {
  const d = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  // Non-breaking, so "7" and "December" never land on different lines.
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }).replace(' ', ' ');
}

/**
 * Phrase the plan pitch: title, lede, button and the terms line under it.
 *
 * Trial or not follows the SERVER's rule, not a guess: create-checkout-session
 * grants the 7-day trial only when the account has never had a Stripe
 * subscription (`firstTime = !row.stripe_subscription_id`). The webhook mirrors
 * Stripe's status onto that same row whenever a subscription exists, so a
 * status of 'none' (or no row at all) is exactly "never subscribed" — the one
 * case the trial is promised in. Anything else (canceled, unpaid, incomplete…)
 * is somebody coming back, and gets no trial and no trial wording.
 *
 * The price shown is the one Stripe will charge: a live referral takes its
 * percentage off, rounded to the penny the way Stripe rounds a coupon.
 *
 * `b` undefined = re-render with the last snapshot (a referral just changed).
 */
function renderSubscribe(b) {
  if (b !== undefined) subBilling = b;
  const snap = subBilling;
  const trial = !snap || !snap.status || snap.status === 'none';

  const ref = subReferral;
  const pct = ref ? Number(ref.percentOff) || 10 : 0;
  const price = PRICE_PENCE - Math.round((PRICE_PENCE * pct) / 100);

  // Built from nodes, not innerHTML: the referral owner's name is text an
  // admin typed, and this page must never render markup from the database.
  const strong = (text) => {
    const el = document.createElement('strong');
    el.textContent = text;
    return el;
  };
  const priceNodes = [];
  if (ref) {
    const was = document.createElement('s');
    was.className = 'sub-was';
    was.textContent = pounds(PRICE_PENCE);
    const why = ref.ownerName ? `${ref.ownerName}’s ${pct}% off` : `${pct}% off with your code`;
    priceNodes.push(was, ' ', strong(`${pounds(price)} a month`), ` — ${why}`);
  } else {
    priceNodes.push(strong(`${pounds(PRICE_PENCE)} a month`));
  }

  const lede = $('#sub-lede');
  lede.textContent = '';
  if (trial) {
    lede.append(
      `${TRIAL_DAYS} days free, then `,
      ...priceNodes,
      `. Checkout asks for a card, but nothing is charged until ${trialChargeDate()}. ` +
        'Cancel before then and you pay nothing — Settings → Manage subscription, any time.',
    );
  } else {
    lede.append(
      'Welcome back — pick up where you left off for ',
      ...priceNodes,
      '. Cancel any time from Settings → Manage subscription.',
    );
  }

  $('#sub-title').textContent = trial ? 'Start your free trial' : 'Resubscribe';
  const btn = $('#sub-start-btn');
  btn.dataset.label = trial ? 'Start 7-day free trial' : `Subscribe — ${pounds(price)}/month`;
  if (!btn.querySelector('.spinner')) btn.textContent = btn.dataset.label;

  // The terms line names the action the button performs.
  const terms = $('#sub-terms');
  if (terms && terms.firstChild && terms.firstChild.nodeType === Node.TEXT_NODE) {
    terms.firstChild.textContent = trial
      ? 'By starting your trial you agree to the '
      : 'By subscribing you agree to the ';
  }
}

/** Ask the server again; walk through the moment the answer turns yes. */
async function recheckSubscription(silent) {
  const b = await billing.status();
  if (b && b.entitled) {
    await auth.enterApp();
    return;
  }
  renderSubscribe(b);
  if (!silent) {
    setMessage(
      'subscribe',
      'info',
      'No active subscription on this account yet — a payment made just now can take a few seconds to land. Try again shortly.',
    );
  }
}

$('#sub-start-btn').addEventListener('click', () => {
  const button = $('#sub-start-btn');
  void submit('subscribe', button, async () => {
    const res = await billing.checkout();
    if (!res.ok) {
      setMessage('subscribe', 'error', res.error || 'Could not start checkout.');
      return;
    }
    if (res.alreadySubscribed) {
      await recheckSubscription(true);
      return;
    }
    setMessage(
      'subscribe',
      'info',
      'Checkout is open in your browser. Finish there, then come back — this screen picks it up on its own.',
    );
  });
});

/**
 * Show the referral discount attached to this account, if any.
 *
 * Called on arriving at the subscribe screen and again after a code is applied.
 * Silent and harmless when the bridge predates referrals (an older main
 * process) or when there is nothing attached — the line simply stays hidden.
 */
async function renderReferral() {
  const el = $('#sub-ref');
  if (!el || !billing || typeof billing.referral !== 'function') return;
  let r = null;
  try {
    r = await billing.referral();
  } catch {
    r = null;
  }
  if (!r || !r.ok || !r.active) {
    el.hidden = true;
    el.textContent = '';
    if (subReferral) {
      subReferral = null;
      renderSubscribe();
    }
    return;
  }
  subReferral = r;
  renderSubscribe(); // the lede's price follows the discount
  const who = r.ownerName ? `${r.ownerName}’s code` : `Code ${r.code}`;
  const pct = Number(r.percentOff) || 10;
  // textContent, never innerHTML: ownerName is text an admin typed and this
  // page must never be able to render markup from the database.
  el.textContent = `${who} applied — ${pct}% off for as long as you subscribe.`;
  el.hidden = false;
}

$('#sub-code-form').addEventListener('submit', (evt) => {
  evt.preventDefault();
  const button = $('#sub-code-btn');
  const code = $('#sub-code-input').value.trim();
  if (!code) {
    setMessage('subscribe', 'error', 'Type your code first.');
    return;
  }
  void submit('subscribe', button, async () => {
    const res = await billing.redeemCode(code);
    if (!res.ok) {
      setMessage('subscribe', 'error', res.error || 'That code was not accepted.');
      markField('subscribe', 'code');
      return;
    }
    // A REFERRAL does not let anyone in — it makes the subscription cheaper,
    // and they still have to start it. So stay on this screen and let them
    // press the button. Only a LEAGUE code grants access, and only that one
    // continues into the app. No banner here: renderReferral() puts the
    // discount in the green line above the button and the new price in the
    // lede, and a second green box saying the same thing was only noise.
    if (res.kind === 'referral') {
      $('#sub-code-input').value = '';
      await renderReferral();
      return;
    }
    await auth.enterApp();
  });
});

$('#sub-refresh-btn').addEventListener('click', () => {
  void recheckSubscription(false);
});

$('#sub-signout-btn').addEventListener('click', async () => {
  // Main reloads this page signed-out; nothing to re-render here on success.
  await auth.signOut();
});

// Checkout ends with an alt-tab back to this window — that focus IS the
// "I've paid" signal, so ask again without making anyone find the button.
window.addEventListener('focus', () => {
  if (current === 'subscribe' && billing) void recheckSubscription(true);
});

/* -------------------------------------------------------------------------- */
/*  Register                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The terms tick used to gate the submit by greying the button out, which left
 * people pressing a dead button with no idea why. The button now stays live and
 * the submit handler says what is missing; this only takes that message down
 * once the box is ticked. (Still called after every busy() unlock — harmless.)
 */
function refreshRegisterGate() {
  const box = $('[data-msg="register"]');
  if ($('#rg-agree').checked && box && box.dataset.reason === 'terms') {
    delete box.dataset.reason;
    clearMessage('register');
  }
}

$('#rg-agree').addEventListener('change', refreshRegisterGate);

$('#register-form').addEventListener('submit', (evt) => {
  evt.preventDefault();
  const button = $('#register-form button[type="submit"]');

  if (!$('#rg-agree').checked) {
    setMessage('register', 'error', 'Tick the box to agree to the Terms of Use and Privacy Policy.');
    $('[data-msg="register"]').dataset.reason = 'terms';
    $('#rg-agree').focus();
    return;
  }

  // Local check first: a round trip to say "too short" is a waste of a second.
  if ($('#rg-pw').value.length < MIN_PASSWORD) {
    setMessage('register', 'error', `Use at least ${MIN_PASSWORD} characters for your password.`);
    markField('register', 'password');
    return;
  }

  void submit('register', button, async () => {
    const res = await auth.register({
      displayName: $('#rg-name').value.trim(),
      email: $('#rg-email').value.trim(),
      password: $('#rg-pw').value,
      marketingOptIn: $('#rg-opt').checked,
    });
    if (!res.ok) {
      setMessage('register', 'error', res.error);
      markField('register', res.field);
      return;
    }
    if (res.needsConfirmation) {
      $('[data-echo="confirm-email"]').textContent = res.email;
      show('confirm');
      return;
    }
    // Confirmation disabled on the project — straight to the gate, which for a
    // brand-new account means the subscribe screen and its trial button.
    await enterOrSubscribe();
  });
});

/* -------------------------------------------------------------------------- */
/*  Confirmation email resend                                                 */
/* -------------------------------------------------------------------------- */

$('#resend-btn').addEventListener('click', () => {
  const button = $('#resend-btn');
  void submit('confirm', button, async () => {
    const email = $('[data-echo="confirm-email"]').textContent.trim();
    const res = await auth.resendConfirmation({ email });
    if (!res.ok) setMessage('confirm', 'error', res.error);
    else setMessage('confirm', 'ok', `Sent again to ${email}. Give it a minute to arrive.`);
  });
});

/* -------------------------------------------------------------------------- */
/*  Reset · step 1 — request a code                                           */
/* -------------------------------------------------------------------------- */

$('#reset-request-form').addEventListener('submit', (evt) => {
  evt.preventDefault();
  const button = $('#reset-request-form button[type="submit"]');
  void submit('reset-request', button, async () => {
    const email = $('#rr-email').value.trim();
    const res = await auth.requestReset({ email });
    if (!res.ok) {
      setMessage('reset-request', 'error', res.error);
      markField('reset-request', res.field);
      return;
    }
    $('#rv-email').value = email;
    show('reset-verify');
    // Supabase answers 200 whether or not the address is registered — say so
    // honestly rather than confirming an account exists.
    setMessage(
      'reset-verify',
      'info',
      `If ${email} has an account, a reset code is on its way. Check spam too.`,
    );
  });
});

/* -------------------------------------------------------------------------- */
/*  Reset · step 2 — code + new password                                      */
/* -------------------------------------------------------------------------- */

$('#reset-verify-form').addEventListener('submit', (evt) => {
  evt.preventDefault();
  const button = $('#reset-verify-form button[type="submit"]');

  const pw = $('#rv-pw').value;
  if (pw.length < MIN_PASSWORD) {
    setMessage('reset-verify', 'error', `Use at least ${MIN_PASSWORD} characters.`);
    markField('reset-verify', 'password');
    return;
  }
  if (pw !== $('#rv-pw2').value) {
    setMessage('reset-verify', 'error', 'Those two passwords don’t match.');
    markField('reset-verify', 'password2');
    return;
  }

  void submit('reset-verify', button, async () => {
    const res = await auth.resetPassword({
      email: $('#rv-email').value.trim(),
      token: $('#rv-code').value.trim(),
      password: pw,
    });
    if (!res.ok) {
      setMessage('reset-verify', 'error', res.error);
      markField('reset-verify', res.field);
      return;
    }
    $('#si-email').value = res.email || $('#rv-email').value.trim();
    $('#si-pw').value = '';
    // Don't leave the new password sitting in the DOM once it's been set.
    $('#reset-verify-form').reset();
    show('reset-done');
  });
});

/* -------------------------------------------------------------------------- */
/*  Boot                                                                      */
/* -------------------------------------------------------------------------- */

async function boot() {
  if (!auth) {
    // Only possible if the preload failed to load — say so instead of showing a
    // form whose buttons silently do nothing.
    setMessage('signin', 'error', 'Account service unavailable — restart the app.');
    return;
  }
  const state = await auth.getState();

  if (state.lastEmail) $('#si-email').value = state.lastEmail;

  refreshRegisterGate();

  // Signed in but parked on this page: the account exists, the subscription
  // doesn't (or main is still deciding). Land on subscribe, not sign-in — the
  // recheck walks them straight through if the gate opens.
  if (state.signedIn && billing) {
    show('subscribe');
    void recheckSubscription(true);
    return;
  }
  show('signin');
}

/**
 * Dev screenshot hook, driven by APEX_SHOT in electron/main.js: six of the
 * app's states live on this one page, so the capture pass needs a way to walk
 * them. All it can do is switch screens — the same thing the buttons do.
 */
window.__shot = (screen) => {
  if (screen === 'confirm' && !$('[data-echo="confirm-email"]').textContent) {
    $('[data-echo="confirm-email"]').textContent = 'you@example.com';
  }
  show(screen);
};

void boot();
