# Button board: is it worth it?

> Built since this was written. How it works now: BOARD-LINK.md. This note is why.

**Yes, as a beta, starting with Le Mans Ultimate (LMU).** The PC already has one list of named actions, shared by keyboard, wheel and Stream Deck keys. Missing: a fast, private way for a press to reach it, and a few one-touch pit actions. Prototype: `/board`, demo mode only (`apexaio://board`, or `/board?demo=1` on the web). It sends nothing.

## What the PC can do today
Read from `electron/actions.js` and the files behind it. Not tried in the sims for this note.

| Button wanted | Action that exists | Sims | Missing |
|---|---|---|---|
| Change all tyres | `pit.tyreCompound` steps all four; `irpit.tyresAll` | LMU; iRacing | LMU: "fit mediums" in one touch |
| Fill fuel or energy | `pit.virtualEnergy`, `pit.fuelRatio`, a step a press; `irpit.fuelToFinish`, `irpit.fuel` | LMU; iRacing | LMU: "full" (`restorePitFuel()` exists, no action), "to the finish" |
| Request pit | `pit.request`. **A second press cancels** | LMU | Needs a keyboard key set in LMU and the game in front |
| Clear the stop, stop/go | `pit.clearService`, `pit.serveStopGo`; `irpit.clear` | LMU; iRacing clear only | Stop/go: same key and focus limits |
| Repair, tear-off, pressures | `irpit.fastRepair`, `irpit.tearoff`, `irpit.pressure.*` | iRacing | LMU: only by walking the pit menu |
| TC, ABS, brake bias | Four buttons walk the rows (`pit.rowUp`…). One action per aid was removed on purpose: a doubled binding moved TC unseen | LMU | Game in front |
| Overlays | Show/hide/edit on one key, refresh, readouts, background, reset | All | Plain "on" and "off" |
| Radio | Ask the engineer, 13 spoken call-outs | All (sectors not iRacing) | "Keep quiet" is voice only |
| Limiter, lights, OBS, mute | None | None | See safety rule 6 |

RaceRoom has no way to set its pit menu. iRacing pit commands are behind a beta setting, off by default, and are never confirmed: "done" must be read back. If the MFD's pit page or the iRacing pit panel is hidden, the first press may only show it, and the phone must say so.

## How a press should travel
Today the PC asks the cloud every 3 s on track, 30 s otherwise.

| | Home Wi-Fi, direct | Instant cloud channel (Supabase Realtime, private) |
|---|---|---|
| Delay to the PC | 5 to 30 ms, with spikes (estimated) | 40 to 120 ms (estimated). Measured: 20 web round trips from this PC to our Supabase, 22 ms median, 44 ms worst |
| Pairing | Find the PC, then a code | Same account, then "Allow this phone?" on the PC |
| Windows | Firewall question likely | None: the PC calls out |
| iPhone / Android | Local network question; plain http needs an app setting on both | None |
| Fails when | Guest Wi-Fi, phone on 4G, PC address changes | Internet drops (so has an online race) |
| Security | A new open door on the PC | Encrypted; the database decides who joins |

**Use the cloud channel, with no fallback.** Wi-Fi may save a tenth of a second a pit menu does not need, and costs the prompts and most of the support. The 3 s pick-up must never be a fallback: it would act late. If the link drops, presses fail at once with "No link to your PC"; wheel and keyboard still work.

The PC's own server listens on `127.0.0.1:17080` only, with no password, and accepts pit and setup changes. **Never open it to the network.** It also shows no check on who is asking, so a web page open on the PC might be able to use it. Test and close that now, whatever happens here.

## Safety rules
1. **Own phone, own PC.** The channel belongs to one account; teammates and guest links cannot join. The PC allows each phone once and can forget it. Presses are signed with a secret from that pairing, so a stolen password is not enough.
2. **Never late.** A press older than 1.5 s, by the PC's clock, is thrown away: "Too late, not done". Nothing is queued.
3. **Never twice.** Each press is numbered and run once. One-shot buttons ignore touches until answered; plus and minus count each one. Where there is an on and an off, send the one wanted.
4. **Honest states.** Sending, then Done or the reason. Buttons light only from what the game reads back. Silence for 2.5 s says "No answer, check the game".
5. **Hold to press** for clear the stop, stop/go and reset layout; any other one-shot button can be switched to it.
6. **No free typing, no programs.** That would turn one stolen account into a stolen PC. Instead the driver picks from the game's own keys *on the PC* (say, Headlights); the phone sees only the name, and it works only with the game in front.

## We have promised the opposite
New wording, in the same release: **"The phone changes your pit menu only if you turn on the button board on this PC, and only from a phone you allowed. Teammates never can."**

- `CHANGELOG.md`, `build/release-notes.md` and the published 1.3.36-beta.2 notes ("never touches the car or its pit menu"): true of that version. Leave, and say what changed in the new notes.
- `src/features/pc/PcScreen.tsx` ("cannot drive the pit menu, change your car…"): "It cannot open files or start programs. It presses pit and overlay buttons only if you allow this phone on your PC."
- `src/features/team/BoxCall.tsx`, `companion-panel.js`, `actions.js` ("Set the pit menu yourself"): still true of pit calls. Keep.
- `control-panel/index.html`, Phone companion hint: add "The button board is a separate switch, off until you turn it on."
- `control-panel/legal.html`: no such promise, but add "button presses, passed on and not kept, and the phones you allowed".
- Developer notes: `docs/CONTRACT.md`, `docs/NEXT-SIX.md`, `README.md`, top of `electron/companion-cloud.js`.

## What others do
[Stream Deck Mobile](https://help.elgato.com/hc/en-us/articles/19662381509261-Stream-Deck-Mobile-Pro) gives 6 keys free, 64 when paid; [iRaceDeck](https://marketplace.elgato.com/product/iracedeck-042a0efb-58aa-428c-b1de-8b6169edd21d) adds iRacing pit controls with live data. [DashPanel](https://apps.apple.com/app/id1441894380) sells a phone button box, and SimHub has [touch pit dashboards for iRacing](https://www.simhubdash.com/community-2/dashboard-templates/iracing-pit-stop-tactics-da). A short search found no pit plugin naming LMU. **That is our opening:** LMU's real pit menu read back, the engineer's voice, and buttons that say why they failed. In iRacing we would be catching up.

## First version, and who builds what
**LMU beta, three pages: Pit stop, Overlays, Radio**, with the strip and editing as in the prototype. Then iRacing, then keys chosen on the PC.

- **Phone:** link, pairing, real figures in the strip, "No answer", a way in from the PC screen. `app.json` is locked upright: allow turning, and hold every other screen upright.
- **Desktop:** Realtime client (`ws` is there already), the switch and phone list, the rules above, one-touch LMU actions. Presses go through `runAction`, which keeps the sim checks.
- **Cloud:** who may join. Check that a public join to the same name hears nothing. A strip sent once a second is about 7,000 messages in 2 hours ([Pro includes 5 million a month](https://supabase.com/docs/guides/realtime/pricing)).

**Test for real:** press to pit-menu change, timed, on Wi-Fi and 4G; tyres and energy in an LMU race; request pit with the game in front, behind and in VR; a Wi-Fi drop mid-press; a tablet beside a wheel for an hour, in gloves (heat, battery, eyes off the road).
