// billing-return — the little page Checkout and the Customer Portal land on.
// -----------------------------------------------------------------------------
// The desktop app can't be a redirect target, so both flows return here.
//
// This is PLAIN TEXT on purpose. Supabase's functions domain refuses to serve
// HTML: whatever Content-Type we set, the gateway rewrites it to `text/plain`
// and adds `X-Content-Type-Options: nosniff` + a `sandbox` CSP, so a browser
// shows the markup as source instead of rendering it. (That is an anti-phishing
// measure on *.supabase.co — it is not something we can override from here.)
//
// The rewritten header also carries NO charset, so the browser falls back to
// Windows-1252 and mangles any UTF-8. Hence: ASCII only. No em dashes, no curly
// quotes, no middot — they arrive as mojibake.
//
// If this page ever needs branding, it has to move off this domain: a Supabase
// custom domain, or a static page hosted anywhere else that we redirect to.
// Deployed with JWT verification OFF — it's opened by a browser, not the app.

// `?outcome=success&trial=1` is a first subscription (create-checkout-session
// adds `trial=1` on the same firstTime rule that grants the 7-day trial), so
// the page says the trial started and when the first charge lands instead of
// "your subscription is live" — nothing has been charged yet.

/** "7 December" for today + 7 days, UK time. ASCII only (see above). */
function trialChargeDate(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  try {
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/London' });
  } catch {
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
  }
}

function page(outcome: string, trial: boolean): string {
  switch (outcome) {
    case 'success':
      return trial
        ? [
            'APEX AIO SYSTEM',
            '',
            "You're in - your 7-day free trial has started.",
            '',
            `Nothing is charged until ${trialChargeDate()}. Head back to the Apex AIO`,
            'app; it unlocks within a few seconds.',
            '',
            'Changed your mind? Cancel before then in the app under',
            'Settings > Manage subscription and you pay nothing.',
            '',
            'You can close this tab.',
          ].join('\n')
        : [
            'APEX AIO SYSTEM',
            '',
            "You're in - your subscription is active again.",
            '',
            'Head back to the Apex AIO app; it unlocks within a few seconds.',
            '',
            'You can close this tab.',
          ].join('\n');
    case 'cancel':
      return [
        'APEX AIO SYSTEM',
        '',
        'Checkout cancelled - nothing was charged.',
        '',
        'You can start again from the Apex AIO app whenever you like.',
        '',
        'You can close this tab.',
      ].join('\n');
    default:
      return [
        'APEX AIO SYSTEM',
        '',
        'All done - any changes to your subscription are saved.',
        '',
        'Head back to the Apex AIO app; it picks them up within a few seconds.',
        '',
        'You can close this tab.',
      ].join('\n');
  }
}

Deno.serve((req) => {
  const params = new URL(req.url).searchParams;
  const outcome = params.get('outcome') ?? 'portal';
  const body = page(outcome, params.get('trial') === '1');
  return new Response(body + '\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
});
