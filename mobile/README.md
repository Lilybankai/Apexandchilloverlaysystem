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

1. Apply `0056_profiles_column_guard.sql`. It closes a hole that is there without the phone app too. (Done 2026-12-29.)
2. Apply `0055_companion.sql`. (Done 2026-12-29.)
3. Apply `0057_companion_push_key.sql`, which makes the sender's key inside the database vault. (Done 2026-12-29.)
4. Deploy `companion-push`, with JWT verification left on. (Done 2026-12-29.)
5. Apply `0058_live_race.sql`, `0059_answer_from_alert.sql` and `0060_guest_links.sql`, then deploy `companion-push` and `live-push`, both with JWT verification left on.
6. Deploy the web pages (a push to main that touches `web/`), which puts `follow.html` up. Look at the board and account pages first: that deploy had been failing since November.
7. Release the desktop build that has Phone companion.
8. `npx eas init` (sets `extra.eas.projectId`), then `npx eas credentials` for Apple and Google push, then `npx eas build`.
9. The privacy policy wording is in `electron/control-panel/legal.html`; put the web copy live with the desktop release.

## Updates over the air

Changes to screens, words and logic can reach phones without a new build. Phones look for one when the app opens and use it the next time it opens.

- Test phones (the Android link): `npx eas-cli update --channel preview --environment preview --message "what changed"`
- TestFlight and the stores: `npx eas-cli update --channel production --environment production --message "what changed"`
- Undo the last one: `npx eas-cli update:rollback`

**A new build is needed, not an update,** when a package with native code is added or updated, or `app.json`, a config plugin or `modules/` changes. Raise `version` in `app.json` in the same commit: updates only reach builds with the same version, and that is what keeps new code off an old app. To check: `npx eas-cli fingerprint:compare --build-id <the build on the phones>`.

iPhone build 3 and Android builds from before this change have no update support, so they need one last ordinary install.

`.eas/workflows/iphone-check.yml` opens the iPhone app on a virtual iPhone and keeps its log and pictures. The two commands are at the top of the file. Run it before sending a build to Apple.
