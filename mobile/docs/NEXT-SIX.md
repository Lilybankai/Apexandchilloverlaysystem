# The six additions: who owns what

Read `docs/CONTRACT.md` first. Style, tokens and UI parts: `src/theme`, `src/components/ui.tsx`. Demo mode
(`source({demo, live})` in `src/lib/data.ts`) must work for everything that has a screen.
"Slot" = the component the owner exports; the coordinator places it. Owners edit only their own files.

| # | Feature | Phone folder | Database | Server / web | Slot |
|---|---|---|---|---|---|
| 1 | Lock-screen race | `src/features/lockscreen/` | `0058_live_race.sql` | `supabase/functions/live-push/` | `<LockScreenButton/>`, `<LockScreenBridge/>` |
| 2 | Answer from the alert | `src/features/answers/`, and `src/features/alerts/` | `0059_answer_from_alert.sql` | `supabase/functions/companion-push/` | `<AnswersBridge/>` |
| 3 | Home-screen widget | `src/features/widget/` | none | none | `<WidgetBridge/>` |
| 4 | Share cards | `src/features/share/` | none | none | `<ShareButton card={…}/>` |
| 5 | Ask the engineer | `src/features/engineer/` | none | uses the live `engineer` function unchanged | `<AskEngineer/>` |
| 6 | Guest link | `src/features/guest/` | `0060_guest_links.sql` | `web/src/follow.html` + js + css, `scripts/build-web.js` | `<GuestLinkButton/>` |

Coordinator only: `package.json`, `app.json`, `src/app/**`, `src/features/{home,team,results,review,stats}/**`,
`src/components/**`, `src/lib/**`, `src/theme/**`, `docs/**`, migrations 0055 to 0057.

Rules for all of them
- The website and Expo Go have none of the native modules. Import native modules only from `*.native.ts(x)`
  files with a web twin, so the web bundle never loads them, and never throw where a module is missing.
- Migrations: idempotent, RLS on, no direct client access, `security definer` with a pinned `search_path`,
  `auth.uid()` checked, execute revoked from public/anon and granted by name, `on delete cascade` from auth.users,
  old rows pruned, rate limits on writes. Nobody applies one to the live project; tests run on the throwaway local database.
- The phone never changes the car or its pit menu (since then the button board can, on phones the driver allowed: BOARD-LINK.md).
