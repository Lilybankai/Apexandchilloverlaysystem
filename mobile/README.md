# Apex AIO for phones

The companion to the Windows app, for iPhone and Android. Expo SDK 58, expo-router, the same Supabase project and accounts as the desktop.

## Run it

```
cd mobile
npm install
npm run web        # in a browser; add ?demo=1 to any address for the demo
npm start          # on a phone, through a development build
```

"Look around with demo data" on the sign-in screen needs no account and sends nothing. Push alerts need a development or store
build on a real phone: they do not work in a browser, a simulator, or Expo Go on Android.

## Check it

```
npm run typecheck
npm test
npm run export:check                                     # iOS, Android and web bundles
node scripts/shot.mjs out home team review --w=320       # screenshots from a running web server on port 8099
node ../scripts/test-companion.js                        # the PC side of the link
PGLITE_PATH=<path to @electric-sql/pglite> node ../scripts/test-companion-sql.mjs   # the database side
```

Several screens shot at once share one browser, and background tabs run animations slowly. Shoot Home on its own.

## How it fits together

- `src/lib` signs in, reads (`source({ demo, live })`), and talks to the PC. `src/features/<section>` holds each section; `src/app` is only routes.
- `docs/CONTRACT.md` is the agreement between phone, database and PC.
- The PC checks in through `electron/companion-cloud.js` and answers a short list of commands: install a setup, overlays on or off,
  a pit call, a message. It is switched off in Settings, Application, Phone companion.
- Tables, functions and the alert scan: `supabase/migrations/0055_companion.sql`. Sending: `supabase/functions/companion-push`.

## Going live, in this order

1. Apply `0056_profiles_column_guard.sql`. It closes a hole that is there without the phone app too.
2. Make one long random key. Store it as the edge function secret `COMPANION_PUSH_KEY`.
3. Deploy `companion-push`, with JWT verification left on.
4. Apply `0055_companion.sql`.
5. Store the same key in the database vault as `companion_push_key`. Until then alerts wait and nothing is sent.
6. Release the desktop build that has Phone companion.
7. `npx eas init` (sets `extra.eas.projectId`), then `npx eas credentials` for Apple and Google push, then `npx eas build`.
8. Update the privacy policy: push address, PC activity, messages and pit calls, alert history, and Expo, Apple and Google as processors.

Until step 4 the app still works: PC, alerts and results say they are not switched on yet.
