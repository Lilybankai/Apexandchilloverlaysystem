# Store forms

Draft answers worked out from the code and SQL on 29 December 2026. The person who submits is responsible for them, so read them first. Paths start at the repository root. Store rules were read the same day.

## Fix before submitting

Most serious first.

| # | Problem | Rule | Where | Fix |
|---|---|---|---|---|
| 1 | The app needs a paid membership, and none can be bought in it. The locked screen says it is something "you manage in the Windows app", which Apple can read as pointing to another way to pay | Apple 3.1.1, 3.1.3(b) | `mobile/src/app/locked.tsx`, `src/app/sign-in.tsx` | Decide: offer the membership as an in-app purchase, or cut the wording to "This account has no active membership" and ask App Review first. Cutting the words lowers the risk but does not remove it, because 3.1.3(b) expects the same thing to be on sale in the app. Google allows an app that only uses a membership bought elsewhere |
| 2 | The live privacy policy does not mention the phone app, alerts, Expo, Apple or Google push | Apple 5.1.1(i), Google User Data | The new text is only in `electron/control-panel/legal.html` | Deploy the web pages |
| 3 | "Share a live link" gives an address that is a 404 | Apple 2.1(a) | `mobile/src/features/guest/logic.ts`, `web/src/follow.html` | Deploy the web pages |
| 5 | People see each other's names, team names, setup names, setup notes and messages, and nothing lets them report or block | Apple 1.2, Google User Generated Content | `src/features/setups/DetailSheet.tsx`, `src/features/team/`, `src/features/compete/` | Add "Report" on a setup and a driver, and "Block" for messages from a teammate |
| 6 | Questions the phone cannot answer itself go to outside AI companies. The question, race data and driver's first name are sent, and the app does not say so or ask | Apple 5.1.2(i) | `mobile/src/features/engineer/ask.ts`, `AskEngineer.tsx` | Before the first question, say who gets what and ask for agreement |
| 7 | AI answers cannot be flagged | Google AI-Generated Content | `AskEngineer.tsx` | Add "Report this answer" |
| 8 | The Windows side of the phone app is only in 1.3.36-beta.2 | Apple 2.1(a) | `CHANGELOG.md` | Release it as stable first, or most members get no live data |
| 9 | Without the Windows app there is little of your own to see | Apple 4.2.3(i), 4.2 | | Say in the review notes what works with the PC off: leaderboards, rivals, results, stats, review, schedule and fuel |
| 11 | The version is 0.1.0 | Apple 2.1(a) | `mobile/app.json` | Set 1.0.0 |
| 12 | No support page exists | Apple 1.5 | Website | Make one |

**Fixed on 29 December 2026:** the dead planner address (4), the two permissions the app does not need (10) and the demo driver's name (13).

**Checked and fine**

- **Account deletion is in the app** (Account, Delete account). It works for locked members too. It calls `supabase/functions/delete-account`, which removes the Stripe customer, then everything tied to the account.
- **No sign-up in the app** and no payment links. Google still wants a web address for deletion if it counts "Accounts are made in the Windows app" as sending people to sign up. Make a page for it: none exists today.
- **No other sign-in** (Google, Facebook and so on), so Apple 4.8 does not apply.
- **Alerts are optional**, asked for only from a button, and none are adverts (`src/features/alerts/push.ts`).

## What leaves the phone

No advertising, analytics or crash kit is installed (`mobile/package.json`). The app asks for no location, contacts, camera, microphone or photos.

| Data | Why | Kept | Evidence |
|---|---|---|---|
| Email, password | Sign-in | Life of the account | `src/lib/auth.tsx` |
| Name | Shown on boards and in teams | Life of the account | `src/app/account.tsx` |
| Pit calls, messages, answers | Sent to a teammate's PC | 30 days | `0055_companion.sql`, `companion_commands` |
| Questions to the engineer, with race data | Answered by AI, kept to improve it | Life of the account | `src/features/engineer/ask.ts`, `supabase/functions/engineer` |
| Setup ratings, setups sent, hours you are free | The feature itself | Setups sent: 30 days. Others: life of the account | `src/features/setups/data.ts`, `src/features/team/planner.ts` |
| Phone's alert address, app version, iPhone or Android | Alerts | Until sign-out, or 180 days unused | `companion_devices` |
| Lock screen card's address and the car it follows | Lock screen race | Within 3 days of ending | `0058_live_race.sql` |
| Live link record | Guest page | Within 2 days of ending | `0060_guest_links.sql` |

The app also reads laps, results and membership status that the PC and Stripe put there. Companies that handle data for Apex: Supabase, Expo, Apple and Google (alerts), OpenRouter and the AI companies behind it.

## Google Play

**Data safety**

- Collects data: yes. Encrypted in transit: yes, every address is https. Can ask for deletion: yes, in the app.
- Shares data: no, if you rely on the "service provider" exemption for the companies above. **Check** that OpenRouter and its AI companies act only on your instructions. If they may use the text themselves, answer yes for App activity.

| Type | Required? | Purpose |
|---|---|---|
| Name, email address, user IDs | Required | App functionality, account management |
| Purchase history (membership status) | Required | App functionality. The phone only reads it, so this is the cautious answer |
| Other in-app messages | Optional | App functionality |
| Other user-generated content (questions, ratings, setup choices, hours) | Optional | App functionality, analytics (questions are kept to improve the engineer) |
| Device or other IDs (alert address) | Optional | App functionality |

Everything else: not collected.

**Account deletion web address:** needed, not made yet. See above.

**Content rating:** category "Utility, Productivity, Communication or Other". Violence, sex, drugs, gambling, bad language: no. Users can interact: yes. Shares users' location: no (the track map is a car in a game). Digital purchases: no.
The AI has a swearing mode, but the phone never asks for it (`tone` is not sent in `ask.ts`).

**Target audience:** 13 and over, as in the terms. If you tick 13 to 15 or 16 to 17, expect extra rules. Ticking only 18 and over is simpler, but then change the terms or be ready to explain the difference. Not made for children. **Ads:** no. **News, health, financial, government:** no.

**App access:** restricted. Give these instructions:

> On the sign-in screen, tap "Look around with demo data". No account is needed. It shows the app with made-up data and sends nothing. Two things are not in it: a live link for guests, and real alerts.

Add a real member account too, as Google may want to see the live app. Create one for review only and enter it in the console, never in this repository.

**Testing:** a personal developer account made after 13 November 2023 needs 12 testers for 14 days in a row first. The page does not mention organisation accounts, so check yours.

## App Store

**Privacy labels**

Used to track you: **no**. Everything below is linked to the user.

| Apple's type | What | Purpose |
|---|---|---|
| Name, Email Address | Account | App Functionality |
| User ID | Account | App Functionality |
| Device ID | Alert address | App Functionality |
| Emails or Text Messages | Pit calls and messages | App Functionality |
| Other User Content | Questions, ratings, hours free | App Functionality, Analytics |
| Purchases | Membership status, read only | App Functionality |

**Age rating:** answer "none" to all violence, sex, drugs, gambling and language questions. User-generated content: yes. Messaging and chat: yes. Social media: no. Unrestricted web access: no, links open in the browser. Advertising: no. Parental controls and age checks: no. Apple works out the rating. Set it to 13+ by hand if it comes out lower, to match the terms.

**Export compliance:** uses only standard encryption (https and the phone's own key store). `ITSAppUsesNonExemptEncryption` is already `false` in `mobile/app.json`, so Apple should not ask.

**Content rights:** the app shows sim, track and car names as text. It holds no logos of theirs.

**Sign-in needed:** yes. Apple accepts a demo mode instead of an account only if it agrees first, so give a review account as well.

**Notes for the reviewer**

> Apex AIO is the companion to our Windows app for sim racers. The Windows app reads data from a racing game on the driver's PC. This app shows it on a phone and sends pit calls and car setups back.
>
> To look round without a PC or an account: open the app and tap "Look around with demo data" at the bottom of the sign-in screen. All names and results in it are made up, and nothing is sent. To leave, tap the person icon on Home, then "Leave the demo".
>
> Try: Team shows the live race. "Call it" sends a pit call. "Ask the engineer" answers questions about the race. "Show on lock screen" shows a preview of the card in the demo. Review compares two laps. Setups, "Send to PC" sends a car setup.
>
> "Share a live link" is not in the demo. It is on the Team screen of a driver's own live race.
>
> With the review account, leaderboards, rivals, results, lap review, stats, the fuel calculator and the schedule work with no PC switched on. The live race needs a PC that is racing, so the demo is the best way to see it.
>
> The app sells nothing. Accounts are made in the Windows app. An account can be deleted in the app: Account, Delete account.
>
> Alerts and the lock screen card are optional. They only appear after the user turns them on.

Before sending these notes, check the review account has laps and results in it.

## Differences between the pictures and a real phone

- **The lock screen card is the app's own preview.** iPhone draws it with the phone's own typeface. On Android it is a notification in the phone's colours, laid out a little differently. Replace picture 3 with real ones when you can, starting with Google.
- Pictures leave out the phone's status bar. On a real phone the app starts below it.
- The engineer's answers come from the demo. In real use some are worded by AI and will differ.
- Pictures use one invented driver name, "Reed", and a fixed date and time.
- Setup, rival and engineer pictures show parts of a screen, enlarged. The parts themselves are not changed.

## Picture rules used

- Google, answer/9866151: icon 512 x 512 PNG up to 1 MB. Feature graphic 1024 x 500, no transparency. Phone 2 to 8 pictures, 9:16, each side 320 to 3840, at least four at 1080 or more to be recommended. Tablets at least 4, 9:16, sides 1080 to 7680, with no added words, which is why ours are plain screens. No store badges, prices, rankings or pictures of devices.
- Apple, "Screenshot specifications": one set for the medium iPhone (1206 x 2622) and one for the 13 inch iPad (2064 x 2752) are required. The large iPhone (1320 x 2868) is included too. Up to 10 each, no transparency. From April 2027 apps built with the iOS 27.1 kit also need iPhone Duo pictures.
