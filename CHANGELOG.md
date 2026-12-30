# Changelog

<!-- Unreleased — move under the next version heading when it is cut. The
     parser only reads "## x.y.z" headings, so nothing below is shown in the
     app until it is renamed.
-->

## 1.3.38-beta.4 — 2026-12-30

Your phone can now be a button box for your PC.

### Added

- **Phone button box (beta).** Pit stop, overlay, radio and driving aid buttons
  in the Apex phone app, with the game's own readings on them. Turn it on
  under Settings, Application, Button board, press "Allow a phone", then type
  the code it shows on your phone. It is off until you do, and only phones you
  allow can press anything. Try it in practice before you race with it. It
  needs the newest test version of the phone app.

## 1.3.38-beta.3 — 2026-12-30

The stint plan now follows the car while the race is on.

### Added

- **Live times in the stint plan.** Once the plan is linked to the race, the PC
  of whoever is driving works out when the car has to stop, from the fuel or
  energy left and the pace, and says so about once a minute. The current stint,
  every later one and the "Get ready" alert move with it, on the desktop and on
  the phone. The plan also shows how many laps are left in the stint.
- **Link shorter races to a plan.** A race of 15 minutes or more can be linked
  by hand under Team, Stint plan, so you can try it without a full endurance
  race. Each driver opens the Stint plan once on their own PC first. Longer
  races that match the plan's track and car number still link by themselves.

## 1.3.38-beta.2 — 2026-12-30

Practice and Training come to iRacing, and the iRacing pit buttons are simpler: seven rows in the order of iRacing's own pit box.

### Changed

- **Fewer rows on the iRacing pit buttons.** Seven rows instead of fifteen,
  in the same order as iRacing's own pit box: fuel, add to finish, fast
  repair, then tyres, pressure and compound, then tear-off. Tyres are one row
  now: + and − step through none, all four, fronts, rears, lefts and rights.
  Pressure is one row that moves the tyres you picked to change, or all four
  if you picked none. **Clear all** is
  gone from the list, because it was too easy to hit by accident. To get a
  row for each tyre and Clear all back, turn on **Every tyre on its own row**
  on the iRacing Pit card.
  <!-- sims: iracing -->
- **The iRacing pit buttons count every press.** Pressing + or − at a steady
  pace no longer loses a step while iRacing catches up, and + then − in quick
  succession on fast repair or tear-off ends on the last press. If iRacing is
  set to show gallons, fuel moves half a gallon at a time and the panel shows
  gallons and psi. With no fast repairs left, the row says **None left**
  instead of sending a request iRacing would ignore.

### Added

- **Practice on iRacing (beta).** The **Practice** tab now works on iRacing:
  practice sessions and test drives get a Practice review, a coach report on
  the corners costing you most, a lap-by-lap breakdown against your best and
  **Your driving** habits. Review's **Coach** works on iRacing laps too.
  iRacing has no traction-control reading, so TC shows as not recorded, and
  ABS time is approximate because iRacing only says whether ABS is working.
  In series that leave the class blank, laps are filed under the car's name.
  <!-- sims: iracing -->
- **Live practice coach on iRacing (beta).** Turn on **Live practice coach**
  on the Engineer tab and, in iRacing practice and test drives, the engineer
  works on your costliest corners lap after lap, with cues before them if you
  want those. The in-game **Focus** card shows the same corners: switch to
  **Training** mode to see it.
  <!-- sims: iracing -->
- **Training overlays on iRacing (beta).** **Training** mode now works in
  iRacing, with **Telemetry**, **Corner Analysis**, **Lap Strip**, **Coach**
  and **Brake Cue** racing your fastest clean lap, or a leaderboard lap you
  pick under **Chase**. Ghost HUD is not available on iRacing, because iRacing
  does not share where your car is on track while you drive.
  <!-- sims: iracing -->

### Fixed

- **Long names on the Controls page fit again.** In Settings, Controls, an
  action like "Ask the race engineer (push-to-talk)" was squeezed to one word
  per line beside its buttons. The cards now use the full width, and the
  buttons drop under the name when there is no room.
- **The iRacing pit message names the right place.** Pressing a pit button
  with iRacing pit commands off now says to turn them on in **Overlays**,
  **iRacing Pit**, **Pit commands**, where the switch is.
  <!-- sims: iracing -->

## 1.3.38-beta.1 — 2026-12-29

Everything in 1.3.37-beta.1, plus a calmer, tidier look across the app, no class squares in the standings, and incident points in the iRacing standings.

### Added

- **Incident points in the standings (iRacing).** A new **INC** column, off
  by default, shows each driver's incident points written like **4x**, amber
  near the incident limit and red at it. iRacing hides other drivers' points
  while an official race is running, so there only your own row has a number
  until the result is official. Turn it on with **INC** on the Standings card.
  <!-- sims: iracing -->

### Changed

- **A tidier Dashboard.** Get started is one line naming your next step (All
  steps opens the list), your screen, stream, engineer and auto-hide switches
  sit in a row of cards, and your recent sessions are listed under the week.
  The Pimax partner line moved to the foot of the page.
- **Cleaner Setups, Fuel, Suggestions and Practice screens.** Setups puts your
  library and the community's setups in a tabbed rail beside the editor, with
  Apply in a bar under the rows. Fuel fits the race on one screen and draws
  the stint plan as a timeline. Suggestions keeps a list of what you sent and
  the replies. Practice's headline numbers sit in one plain strip.
- **Leaderboard and Streamers, redesigned.** The Leaderboard (LMU, iRacing and
  RaceRoom) puts its filters in a bar above a denser board with sector times,
  gap bars and how old each lap is, plus one panel about your lap: your gap to
  P1 sector by sector, the reference grade and your bests. Streamers shows
  your chat overlay live, a card per platform that says whether it is linked,
  and each bot feature as a section you can open.
- **Cleaner Engineer and Settings screens.** Engineer puts the switch,
  push-to-talk and microphone in a strip at the top, folds the rest into
  sections that show a summary when closed, and keeps the voices and what you
  can ask beside them. Settings gets a search box, a side menu, a Partner &
  referral section of its own, and Delete account at the bottom of Account.
- **No class squares in the standings.** The small class-colour square before
  each driver's name is gone in every sim. The class heading above each group
  already names and colours the class, and the names get the room.
- **A calmer look across the app.** Card titles, labels and buttons are now in
  ordinary sentence case, like the Overlays page, with the bright gradient kept
  for the one main button on a page. Every tab lines up at the same width.
  **Schedule** has fewer badges, and its reminder options sit behind one
  **Reminders** button. On **Team**, an old relay now says how old in minutes,
  hours or days instead of a long count of seconds.
## 1.3.37-beta.1 — 2026-12-29

A stint planner for endurance races, and a security fix.

### Added

- **Stint plan in the Team tab.** Set up an endurance race, see when everybody
  can drive, and let Apex share the stints out fairly. During the race it shows
  who is in, who is next and how late you are running, and any stop can be
  undone. In Le Mans Ultimate, Apex can record the stops for you. The same plan
  is on its way to the phone app, with alerts.

### Fixed

- **Websites can no longer reach Apex on your PC.** A web page open in your
  browser could send commands to the overlay server, such as a change to your
  pit menu, or read your live telemetry. Only Apex and programs on your own PC
  can now. Your overlays and OBS sources work as before.

## 1.3.36 — 2026-12-29

A security fix for everyone.

### Fixed

- **Websites can no longer reach Apex on your PC.** A web page open in your
  browser could send commands to the overlay server, such as a change to your
  pit menu, or read your live telemetry. Only Apex and programs on your own PC
  can now. Your overlays and OBS sources work as before.

## 1.3.36-beta.2 — 2026-12-29

Gets your PC ready for the Apex phone app, which is on its way.

### Added

- **Phone companion.** Once the phone app is out, it will show when Apex is
  open on this PC and what you are driving. From the phone you will be able to
  install a shared setup here, turn the overlays on or off, and send a pit call
  or a message that is shown and spoken in the car. Teammates can send you pit
  calls and messages too, but cannot change anything on your PC. The phone
  never touches the car or its pit menu. Turn it off in **Settings**,
  **Application**, **Phone companion**.

### Changed

- **Privacy policy.** It now covers the phone companion: what your PC shares,
  who sees messages and pit calls, how long each is kept, and
  what a lock-screen race or a guest link you make on the phone shows.

## 1.3.36-beta.1 — 2026-12-29

Everything in 1.3.35, plus the dash moving into Peripherals and, for
registered hardware dashes, the same dash as an on-screen overlay.

### Added

- **Pimax on the Dashboard.** A banner for our VR partner's Dream Air headset
  now sits at the top of the Dashboard, with the code **CHILL** for 2% off and
  a shop link. **Hide** puts it away for 30 days.
- **The wheel dash as an on-screen overlay.** If you registered a hardware
  dash, **Overlays** now has a **Dash** card: the same dash, in game or as an
  OBS source, in the Apex or Alien GT look. It sits above the delta bar until
  you move it, and follows your speed unit.

### Changed

- **The dash is now in Peripherals.** The full-screen dash for a 1920 × 720
  screen has moved off its own tab: open **Peripherals** and pick **Wheel
  screens**. Everything on it works as before. If you registered a hardware
  dash and aren't on the beta channel, Peripherals opens straight on it.
- **Privacy policy.** It now says that the name you ask the race engineer to
  call you is sent with each question and is not stored with it, and that in
  iRacing the engineer is told the iRating and licence of the cars either side
  of you, which iRacing already shows to everyone in the session.

## 1.3.35-beta.1 — 2026-12-28

Everything in 1.3.34, plus the iRacing side of this round: real flags and a
Stats tab, iRacing race results in Discord, an engineer who tells you the
iRating of the cars around you, and a full-screen dash for a second screen.

### Added

- **Sector colours on the Delta bar.** A thin strip under the bar lights up
  each sector as you finish it: purple for the fastest in your class this
  session, green for your own best, yellow for slower. The sector you are in
  is outlined. Turn it off with **Sectors** on the Delta card.
- **Each sim keeps its own overlays.** Le Mans Ultimate, iRacing and RaceRoom
  now each remember which widgets are on, where they sit and how they are set
  up, in game, in OBS, in training and in VR. Your current layout is copied to
  every sim the first time you open this version, so nothing is lost.
- **One action, buttons on more than one wheel.** Each binding in Settings,
  Controls can now hold several buttons: click **+ another** and press a
  button on your other rim. Any of them does the job, so a GT wheel and a
  formula wheel can both change the Classic dash page without rebinding.
- **An edit bar at the top of the screen.** Push the mouse to the top edge of
  your main screen and a small **Edit overlays** bar slides down. It hides
  again by itself and never takes focus from the game. Turn it off with
  **Edit bar at top of screen** in the in-game overlay settings.
- **Your engineer can call you by name.** Type it in **What should your
  engineer call you?** on the Engineer tab. He uses it now and then on the big
  moments (the start, the flag, a place won or lost, a personal best), never
  on warnings.
- **Damage for every car in the standings (Le Mans Ultimate).** A new **DMG**
  column, off by default, shows each car's bodywork damage as a percentage,
  amber then red, with a red square when a part has come off.
- **Pimax, our VR partner.** The VR tab now has a Pimax Dream Air card with a
  shop link and the code **CHILL** for 2% off.
- **Release notes for your sim first.** Notes about another sim are folded
  away behind a **Show** line, and the update popup stays shut when an update
  has nothing for the sim you drive.
- **A Stats tab for iRacing.** Your iRating and safety rating over time,
  wins, podiums, average finish and incidents, and every race with what it
  did to your iRating and SR. It starts from this version.
  <!-- sims: iracing -->
- **Nationality flags in the iRacing standings and relative.** Switch on
  **Nationality** on either card to show each driver's flag before their
  name, from the flag they chose in iRacing.
  <!-- sims: iracing -->
- **iRacing race results in Discord.** A finished online iRacing race now
  posts to any Discord channel that announces iRacing, once the result has
  settled, just like Le Mans Ultimate results.
  <!-- sims: iracing -->
- **The engineer knows the cars around you in iRacing.** The first time a car
  settles close ahead or behind, he tells you their iRating and licence
  ("right behind, 2.3k, A-licence"). Asking for the car ahead or behind
  includes it too. Turn it off with **Rival ratings** on the Engineer tab.
  <!-- sims: iracing -->

- **A full-screen dash for a 1920 × 720 screen on your rig (beta).** The new
  **Dash** tab puts revs, gear, speed, delta, predicted lap, tyres, fuel laps,
  brake bias, TC and ABS, and the gaps ahead and behind on a second screen, in
  two looks: Apex and Alien GT. Plug the screen in, switch on **Show the dash**
  and it opens on the right screen by itself. No screen yet? **Preview in a
  window** shows it with demo data.
- **Register a hardware dash.** If you bought an Apex dash, type the code from
  the card in the box in Settings, Account, **Hardware dash**, and the Dash tab
  is added to your account on any release channel.

### Changed

- **The Training tab looks like the Overlays tab.** The same picture gallery,
  and a page per widget with it live beside its settings.
- **iRating colours follow iRacing's own scale.** Fifteen colours, each
  covering 200, from orange for a new driver through blue and violet to red at
  the top.
  <!-- sims: iracing -->

### Fixed

- **Speed, revs, tyres and fuel no longer freeze when someone leaves the
  session (Le Mans Ultimate).** When a car left, Apex could keep reading an old
  copy of yours that the game leaves behind, so everything about your own car
  stopped while the gaps carried on. It now always follows the live car.
- **The edit hotkey toggles every time.** Holding the key a fraction too long
  made it go round more than once and land back in edit mode, so you had to
  click Done. Now one press is one step, and the game gets the keyboard back
  as soon as you leave edit mode.
- **The race engineer talks more in iRacing.** He skipped the start call and
  the black-and-white flag when they came just after an incident, started
  over every time someone joined a practice, and held tow and meatball calls
  while you were stopped.
  <!-- sims: iracing -->
- **Track and driver names with accents in iRacing.** Interlagos (Autódromo
  José Carlos Pace), Hockenheim and drivers like Hrabkovský were shown with
  garbled letters. Names already saved wrong are mended too.
  <!-- sims: iracing -->
- **iRacing standings in a replay.** The tower now follows what is on screen,
  instead of keeping the cars that had finished at the top.
  <!-- sims: iracing -->
- **iRacing results keep coming in after you leave the car.** The rest of the
  field's finishes and the official result were lost once you climbed out.
  Review also no longer pairs a race with the wrong track's result.
  <!-- sims: iracing -->

## 1.3.34 — 2026-12-28

Sector colours on the Delta bar, each sim keeping its own overlay layout, one
action on buttons from several wheels, an edit bar at the top of the screen,
and a race engineer who knows your name.

### Added

- **Sector colours on the Delta bar.** A thin strip under the bar lights up
  each sector as you finish it: purple for the fastest in your class this
  session, green for your own best, yellow for slower. The sector you are in
  is outlined. Turn it off with **Sectors** on the Delta card.
- **Each sim keeps its own overlays.** Le Mans Ultimate and RaceRoom now each
  remember which widgets are on, where they sit and how they are set
  up, in game, in OBS, in training and in VR. Your current layout is copied to
  every sim the first time you open this version, so nothing is lost.
- **One action, buttons on more than one wheel.** Each binding in Settings,
  Controls can now hold several buttons: click **+ another** and press a
  button on your other rim. Any of them does the job, so a GT wheel and a
  formula wheel can both change the Classic dash page without rebinding.
- **An edit bar at the top of the screen.** Push the mouse to the top edge of
  your main screen and a small **Edit overlays** bar slides down. It hides
  again by itself and never takes focus from the game. Turn it off with
  **Edit bar at top of screen** in the in-game overlay settings.
- **Your engineer can call you by name.** Type it in **What should your
  engineer call you?** on the Engineer tab. He uses it now and then on the big
  moments (the start, the flag, a place won or lost, a personal best), never
  on warnings.
- **Damage for every car in the standings (Le Mans Ultimate).** A new **DMG**
  column, off by default, shows each car's bodywork damage as a percentage,
  amber then red, with a red square when a part has come off.
- **Pimax, our VR partner.** The VR tab now has a Pimax Dream Air card with a
  shop link and the code **CHILL** for 2% off.
- **Release notes for your sim first.** Notes about another sim are folded
  away behind a **Show** line, and the update popup stays shut when an update
  has nothing for the sim you drive.

### Changed

- **The Training tab looks like the Overlays tab.** The same picture gallery,
  and a page per widget with it live beside its settings.

### Fixed

- **Speed, revs, tyres and fuel no longer freeze when someone leaves the
  session (Le Mans Ultimate).** When a car left, Apex could keep reading an old
  copy of yours that the game leaves behind, so everything about your own car
  stopped while the gaps carried on. It now always follows the live car.
- **The engineer's start call.** An incident call just before the green no
  longer stops him calling the start.
- **The edit hotkey toggles every time.** Holding the key a fraction too long
  made it go round more than once and land back in edit mode, so you had to
  click Done. Now one press is one step, and the game gets the keyboard back
  as soon as you leave edit mode.

## 1.3.34-beta.1 — 2026-12-23

Everything in 1.3.33 (the Wheel tab and force feedback removed), plus clearer
iRatings in the iRacing standings and the iRacing pit work from
1.3.31-beta.1: buttons for the pit menu, a view of the stop while you are in
the stall, and a Damage widget that only shows what iRacing really reports.

### Removed

- **The Wheel tab is gone.** Apex no longer runs MyFFB and never touches your
  wheel's force feedback, so force feedback comes only from the game (set it
  in LMU's own Controls screen) or your wheelbase's own software. If you used
  the Wheel tab, set your wheel up in LMU again: point steering back at your
  real wheel rather than vJoy, and turn LMU's force feedback back on.
  Binding wheel buttons to Apex actions (push-to-talk, MFD pages, the pit
  menu) is unchanged.

### Added

- **iRatings in the iRacing standings, easier to read.** Each driver's
  iRating is a badge the same size as the safety-rating part of the licence
  badge beside their name, with the same space around the number, so the
  two read as a pair. Its colour shows the rating, in steps of 100 to match
  the number: soft grey for a new driver, through blue, to violet at the top
  of the field. The change it would make if the race finished now sits
  beside it in green or red, on the standings' own background, and shows
  "–" when there is no change (practice, qualifying), so every row has the
  same layout.
- **Buttons for the iRacing pit menu.** The four pit menu buttons you bind
  for Le Mans Ultimate (**Pit menu ▲ / ▼ / + / −** in Settings, Controls,
  Your buttons) now work the iRacing Pit panel too. Up and down move a
  highlighted row; plus and minus change it: fuel a litre at a time, each
  tyre's change and pressure, the next compound, the tear-off, the fast
  repair, and clear all. Turn on **iRacing pit commands** on the iRacing
  Pit widget's page first. If the panel is hidden, the first press only
  brings it up. A value that iRacing refuses is marked in red.
- **The stop, while you are in the pit stall.** The iRacing Pit panel shows
  how long you have been stopped, the required and optional repair time
  left, each service job ticked off as the crew finishes it, the tyres
  changed, and the fuel in the tank with what is still to go in.

### Fixed

- **The Damage widget in iRacing no longer sits at 100%.** The car design
  showed tyre tread percentages that iRacing only updates in the pit stall,
  so they stayed at 100% whatever happened to the car. They are gone in
  iRacing (Le Mans Ultimate and RaceRoom keep them). A heavy hit now shows
  on the widget straight away even when iRacing has not asked for a repair,
  and the required and optional repair times each get their own line.

## 1.3.33 — 2026-12-23

Apex no longer does force feedback.

### Removed

- **The Wheel tab is gone.** Apex no longer runs MyFFB and never touches your
  wheel's force feedback, so force feedback comes only from the game (set it
  in LMU's own Controls screen) or your wheelbase's own software. If you used
  the Wheel tab, set your wheel up in LMU again: point steering back at your
  real wheel rather than vJoy, and turn LMU's force feedback back on.
  Binding wheel buttons to Apex actions (push-to-talk, MFD pages, the pit
  menu) is unchanged.

## 1.3.32 — 2026-12-22

The in-game standings fit inside their box again.

### Fixed

- **The in-game standings are no longer cut off on the right.** The
  standings never squeeze the driver names, so with lots of columns open or
  a big text size the tower needs more width than the box you set. The tower
  then ran past its box, cutting off the right-hand side: the position at
  the top, the car count and the pit column. The box now grows to fit every
  column, so its frame and resize handles always match what you see. A box
  you have made wider stays as wide as you set it.

## 1.3.31 — 2026-12-22

Apex leaves LMU's own force feedback alone unless you switch the Wheel tab
on, and never takes the wheel from LMU in the middle of a session.

### Fixed

- **No more lost force feedback in LMU with Apex open.** LMU only sets up
  force feedback when it starts, and doesn't get it back once another app
  has taken the wheel. Switching force feedback on in the Wheel tab while
  LMU was running could leave you with none at all, even after switching
  it off again, until you restarted everything. Now:
  - Switching it on while LMU is running doesn't touch the wheel. The Wheel
    tab shows **Waiting**, and Apex takes over the next time LMU starts.
    **Take over now** is there if you want it straight away, and says what
    it costs: LMU's own force feedback stays off until you restart LMU.
  - Switching it off while LMU is running lets go of the wheel at once, and
    the tab tells you to restart LMU to get its own force feedback back.
- **Apex lets go of your wheel when it doesn't need it.** Apex reads wheel
  buttons for the controls you bind in Apex. It used to keep your wheel open
  for the rest of the session after you'd looked at the bindings, even with
  nothing bound, and didn't always release it properly when it stopped. Now
  it holds no controller at all unless a wheel button is actually bound.

## 1.3.30 — 2026-12-21

The engineer tells you the pace you need to catch the car ahead and what
traffic is coming this lap, and the track map shows your teammate and the
sector lines.

### Added

- **Pace to catch the car ahead.** In a race, as you cross the line, the
  engineer tells you the gap to the next car in your class and the lap time
  you need to catch it before the flag: "P4, 8.2 ahead. You need 1:42.3,
  three tenths a lap quicker." If you are already quicker, it tells you how
  many laps until you are with them. On the Engineer tab, **Catch-pace
  calls** chooses the car ahead, the car ahead and the class leader, or off.
  You can also set the gap it speaks for (1.5 to 30 seconds to start with),
  how often (every lap, or every second or third), and plain numbers
  instead of the engineer's wording.
- **Traffic forecast for the lap.** In a multiclass session the engineer
  tells you at the line how many faster cars will reach you this lap ("Two
  Hypercars will come through this lap"), or that you have a clear lap, or
  the next two or three. Useful for finding a clean lap in practice and
  qualifying as well as in the race. **Traffic forecast** and **Announce
  clear laps** on the Engineer tab switch it off.
- **Your teammate on the track map.** In a team race, while a teammate is
  driving, your car is the white marker on the track map, on the Team tab
  and on the web pit wall, so you can find it at a glance.
- **Sector lines on the track map.** Thin lines mark where each sector
  starts. **Sector lines** on the Track Map's page sets them to Practice
  only (every session that is not a race), Always, or Off. In Le Mans
  Ultimate the lines appear once cars have crossed them, usually within the
  first lap, and are remembered for that track.

### Fixed

- **"With you in about 6 seconds" was wrong.** When a faster car was
  closing, the engineer counted down to it, and the car was usually only a
  second or two behind when you heard it. The engineer now says how far
  back the car is when you hear the call ("Hypercar behind, about a second
  and a half back, closing"). The same goes for slower cars you are
  catching.
- **Gaps to lapped and lapping cars read true.** Le Mans Ultimate stops
  timing a car once it is a lap down, and the app then worked the gap out
  from distance at your average speed. That read too short on a straight
  and too long in a slow corner, by up to half. The gap is now the time you
  take to drive that stretch of road, from your own last clean lap, so the
  Relative widget and the engineer's answers about the car behind or ahead
  match what you see. It starts once you have done one clean lap.

## 1.3.30-beta.1 — 2026-12-20

The beta moves above stable 1.3.29. The Damage widget gets a car view, and
iRacing's standings get clearer licences, iRatings and the lobby's strength
of field.

### Changed

- **Beta reopened above stable 1.3.29.** Everything in 1.3.29 is in this
  beta too, including the engineer hearing you on Windows in any language.

### Added

- **A car view for the Damage widget.** The Damage card on the Overlays tab
  has a new **Design** setting: the usual list, or a top-down car. In Le Mans
  Ultimate the bodywork shows aero damage and each corner shows its
  suspension damage, in the same colours as the bars. Each wheel is coloured
  by how much tread is left, on both sims. Add `&damage=car` to a Browser
  Source URL to keep that one source on the car view.
- **Where you were hit, on iRacing.** iRacing doesn't say which part of the
  car is damaged, so the car view is coloured by whether a repair is needed,
  and an arrow marks the side the last hard hit came from, worked out from
  how the car was thrown. The list view's LAST HIT line now names the side
  too, for example "front-left · 8s ago".
- **iRacing: clearer licences and iRatings in the standings.** Each licence
  badge is in its licence colour (A blue, B green, C yellow, D orange,
  Rookie red, Pro black), with the safety rating first and the letter
  after, for example "2.42 A". The iRating and how much it would change if
  the race finished now share one white pill, "3.4k ▲26", green for a gain
  and red for a loss. The relative's licence badges match.
- **iRacing: strength of field in the standings header.** The bar at the
  top of the standings shows the lobby's SOF, worked out the way iRacing
  does it.

## 1.3.29 — 2026-12-20

The race engineer now hears you on Windows set to any language.

### Fixed

- **The engineer hears you on Windows in any language.** On a PC set to a
  language other than English (Hungarian, for example), the engineer could
  not hear you unless you switched all of Windows to English and restarted.
  It now always listens in English, whatever language Windows is in, so
  your display language and keyboard can stay as they are. If Windows has
  no speech recognition installed at all, the Engineer tab says how to add
  it.

## 1.3.28 — 2026-12-18

The standings fit their OBS source at any text size, and the Peripherals tab
goes back to the beta for now.

### Changed

- **Peripherals is a beta feature again.** The Peripherals tab (rev lights,
  SimHub bars, bass shakers and pedal haptics) is back on the beta channel
  while it gets more testing on real hardware. To keep using it, switch
  Updates to the beta channel in Settings. Your Peripherals settings are
  kept.

### Fixed

- **The standings fit their OBS source when you raise the text size.** A
  larger text size made the standings wider than the Browser Source, so OBS
  cut off the right-hand columns, and a full field was cut through the
  middle of a row at the bottom. The standings now shrink just enough to
  keep every column in the source, and the list ends on a whole driver row.
  For bigger text on stream, make the source wider in OBS: the standings'
  page in the Overlays tab shows the width it needs.
- **Licence badges line up.** The grade sits in the middle of the badge at
  every text size, and every badge is the same width so the names start in
  a straight line.

## 1.3.27 — 2026-12-17

RaceRoom joins Le Mans Ultimate. Training mode, the Practice tab, the lap
coach, the Wheel tab and the new Peripherals tab are now open to everyone.

### Added

- **RaceRoom support.** Choose **RaceRoom** on the sim chooser (or from the
  sim chip at the top of the app). No plugin or setup is needed: the app
  reads RaceRoom directly while it runs.
  - **The overlays in RaceRoom:** standings, relative, delta, track map,
    radar, tyres (with live temperatures), fuel, damage, inputs, speedo and
    the rest, in the same Apex style. The track map and radar show every
    car's real position.
  - **Your ranked rating and reputation, live.** In ranked races the
    standings and relative show every driver's rating and reputation, and
    how yours will change if the race finished now.
  - **A live leaderboard in ranked qualifying.** In the Leaderboard
    Challenge the standings become the global leaderboard for the track and
    class: where your best lap ranks, and where you'd rank if you beat it.
  - **RaceRoom leaderboards** on their own tab, one board per layout and
    class. Records and personal bests can post to your league's Discord.
  - **RaceRoom races in Review**, with the classification, your laps,
    positions and incidents. A ranked race is completed from RaceRoom's
    published result, including your rating and reputation change.
  - **A RaceRoom Pit panel:** the pit window, what the pit menu will do at
    your stop, and the stop's progress.
  - **The race engineer in RaceRoom:** incident points ("plus four, contact
    — 8 of 30"), cut warnings as you near the limit, the time to give back
    after a cut, penalties with their reason, flags, the start, the last lap
    and your projected rating. Ask it about incidents, penalties, damage,
    fuel or your rating.
- **Training mode for everyone.** The Race / Training switch at the top
  opens the Training tab: Ghost HUD (a racing line on the road from a lap
  you have already set), Reference Pace, the Chase card, and the training
  widgets (Coach, inputs, corners, sectors, brake points, focus). In Le Mans
  Ultimate and RaceRoom.
- **The Practice tab for everyone.** A review of every practice and test day
  run, your habits corner by corner, a lap-by-lap study of any lap, and the
  live practice coach (switch it on in the Engineer tab) that works on up to
  three things with you while you drive.
- **The lap coach in Review.** Compare a race or qualifying lap with a
  reference and the Coach tab says where the time went: up to three
  takeaways and the corners worth working on, split into braking, turn-in,
  mid-corner and exit. **Show me** steps the map and charts through the
  worst corners.
- **Is that lap fair to chase?** Laps on the Review boards carry small
  chips saying when a quicker lap was set on less fuel, on a cooler track or
  in another car, so you know which ones are worth chasing.
- **Wheel tab: force feedback for Le Mans Ultimate (ALPHA).** Apex builds
  the force feedback itself from LMU telemetry, with profiles, auto-tuning
  and a hint on every slider. It is still an early alpha, so be careful:
  switch it on with the car stationary and your hands off the wheel, turn
  your base's maximum strength down in its own software for your first
  runs, and keep the Output limit low (it starts at 30%). Switching it off,
  or closing Apex, drops the force to zero straight away. It is for Le Mans
  Ultimate only, and it only holds your wheel while LMU is running: start
  another game (or your wheel's own software) and it has the wheel to
  itself, with no switch to flip. So far tried on a MOZA R9.
- **The Peripherals tab: your rig as a gallery**, with a card for each
  device and a page per device. It lists the sim hardware plugged into your
  PC by name (MOZA, Fanatec, Asetek SimSports, Simucube and others) and
  says what Apex can do with it. Apex only reads device names for this list
  and never talks to a device it doesn't support.
  - **Rev lights on your MOZA wheel, run by Apex:** a rev bar that fits
    every car, a shift flash, a pattern on the pit limiter, and the whole
    bar flashing for a blue flag, a yellow in your sector or the chequered
    flag. The lights go dark the moment you change up (switch this off in
    the Shift flash section if you prefer them to follow the revs down).
    Click a light to change its colour and the point it comes on. Tested on
    a MOZA R12 with a KS wheel. **Pit House:** Apex steps aside whenever
    Pit House is open, so Pit House can always change your wheel and force
    feedback settings; Apex takes the lights back a few seconds after you
    quit it.
  - **Fanatec rev lights (new).** Apex works out which rim is on your
    Fanatec base and drives its lights: full-colour (Formula V2, F1 Esports
    V2, Podium GT3 and similar), one-colour (BMW, RS, F1 IS) and the colour
    stripe (CSL P1, WRC). Turn rev lights off in FanaLab and in the game so
    they don't fight Apex. Not yet tried on every rim, so tell us how it
    goes.
  - **SimHub-compatible light bars.** Bars and strips running SimHub's
    Arduino firmware work with Apex, with SimHub closed. Boards named for
    SimHub connect by themselves; for others, close SimHub and press
    **Find lights**. One light design fits any number of lights.
  - **Bass shakers.** Gear-change thumps, kerbs (left and right if you have
    a shaker each side), an engine hum, ABS, lock-ups, wheelspin and
    impacts, each with its own switch, strength and **Feel it** button.
  - **Pedal haptics.** Shakers on your brake and throttle: ABS pulses and
    lock-up judder on the brake; traction control, wheelspin, the rev
    limiter and gear changes on the throttle. One stereo amp can drive both.
  - Shakers and pedal haptics never play on your Windows default output, so
    nothing comes out of your speakers by mistake, and they go quiet in
    menus, replays and (unless you change it) the pit lane. Motorised pedals
    (MOZA mBooster, Simucube ActivePedal, Simagic, Fanatec ClubSport V3) are
    named but left to their own apps.

### Fixed

- **ABS no longer jumps from 0 to 100 on the inputs widgets in RaceRoom.**
  The ABS line now follows your brake pedal while ABS is working, so the
  trace shows where it was active in each braking zone. Traction control
  works the same way on the throttle.

## 1.3.26 — 2026-12-14

A new VR tab, partner skins for streamers, a second readout on the Classic
dash, and a steadier, shorter MFD Screens pit page.

### Added

- **The VR tab works like the Overlays tab.** Each headset panel is a
  picture card. Click one to open its page, where the panel runs live beside
  its settings (size and distance, position, angle, look). A strip at the
  top shows the VR switch, what SteamVR is doing and how many panels are in
  the headset. Every setting from the old tab is still there.
- **Partner skins.** Streamers in the partner programme can have their own
  skin: their colours, font, corners and logo on the overlays. Partners
  design it themselves under Settings → Display & audio → Your overlay
  skin: start from a preset, pick a few colours, a font and a logo, and
  watch the real widgets change as you go. A switch puts the draft on your
  own overlays (in game and in OBS) while you edit. Publish it and you, and
  drivers who joined with your code, can pick it under Look. Everyone else
  keeps the Apex look and sees nothing new.
- **Switch the Classic dash's readouts from your wheel.** Bind "Classic
  dash: switch laps/temps ⇄ % left/tyre life" under Bindings → Widgets. One
  press swaps laps left and tyre temperatures for fuel and energy % left
  and tyre life %, so you can check your tyres without another widget.
  Press again to switch back. Every Classic dash switches together: in
  game, in OBS and in VR.

### Changed

- **The MFD Screens pit page is shorter.** The four tyres and the four
  pressures sit in 2×2 grids, Serve and Pit request share a line, and rows
  you cannot change (one option only, or a penalties row with no penalty)
  are hidden. The page now fits the panel without scrolling.

### Fixed

- **Turning a rotary on the MFD changes the value one step per click.**
  Fast turns used to lose steps or jump the value back and forth, and could
  turn the page. Now every click counts, + and − never turn the page, and
  the panel does not go back to its home page while you are still turning.
  If the Pit stop page is not showing, the first turn only brings it up, so
  you see the row before it changes.
- **+ and − do nothing until a row is chosen.** Right after the app starts,
  the first + used to land on Serve and could remove the whole pit stop.
  Pick a row with ▲ ▼ (or click it) first.

## 1.3.26-beta.1 — 2026-12-11

The beta moves above stable 1.3.25, which brings the Classic dash's centre
delta and the relative's blue flag line setting to everyone. Nothing changes
for beta testers: RaceRoom, the iRacing work and everything else in the beta
stay here.

### Changed

- **Beta reopened above stable 1.3.25.** Everything in 1.3.25 is in this
  beta too.

## 1.3.25 — 2026-12-11

Two layout choices for streamers: what sits in the middle of the Classic
dash, and how the relative makes room for a blue flag.

### Added

- **A delta on the Classic dash.** The speedo cluster's Style section has a
  new Centre setting when Classic is picked. Keep the ×1000 r/min label,
  show your lap delta there instead (green and minus when you are gaining,
  red and plus when you are losing, with the needle sweeping over it), or
  show nothing.
- **Choose how the relative makes room for a blue flag.** The relative's
  settings have a new Blue flag line setting. Grow downwards (as before),
  grow upwards so the bottom edge stays put, or take the place of a row so
  the panel never changes size: the car furthest from you is covered until
  the warning clears.

## 1.3.25-beta.1 — 2026-12-11

The beta moves above stable 1.3.24, which brings the Classic dash's fuel and
energy gauges, the new tyre colours and the Watkins Glen map to everyone.
Nothing changes for beta testers: RaceRoom, the iRacing work and everything
from 1.3.24-beta.2 are still here.

### Changed

- **Built on stable 1.3.24**, so the beta stays ahead of it. Everything new
  in 1.3.24 is listed under 1.3.24 below.

## 1.3.24 — 2026-12-11

Fuel and energy on the Classic dash, tyre colours that go green when the
tyres are working, and Watkins Glen's map in Review.

### Added

- **Fuel and energy on the Classic dash.** Two small gauges sit either side
  of the needle: fuel on the left, virtual energy on the right. Each shows
  how full it is and how many laps it is good for, and turns red under two
  laps. Cars with no virtual energy show the fuel gauge only.

### Changed

- **Tyre colours go green sooner.** A tyre now counts as in its window from
  18 °C under the game's optimal temperature (74 °C on medium tyres), up to
  8 °C over it. Before, green started 8 °C under, so tyres at normal racing
  temperature showed as cold for whole stints. The Tyre temps widget, the
  Classic dash, MFD Screens, the Team tab and the race engineer all use the
  new window.

### Fixed

- **Watkins Glen has its map in Review, the lap compare and the race log.**
  Laps at some circuits showed no map because the lap and the saved map
  rounded the track length differently. That is fixed for every circuit.
  Watkins Glen's map now also comes with the app.

## 1.3.24-beta.2 — 2026-12-11

Fuel and energy on the Classic dash, tyre colours that go green when the
tyres are working, and Watkins Glen's map in Review.

### Added

- **Fuel and energy on the Classic dash.** Two small gauges sit either side
  of the needle: fuel on the left, virtual energy on the right. Each shows
  how full it is and how many laps it is good for, and turns red under two
  laps. Cars with no virtual energy show the fuel gauge only.

### Changed

- **Tyre colours go green sooner.** A tyre now counts as in its window from
  18 °C under the game's optimal temperature (74 °C on medium tyres), up to
  8 °C over it. Before, green started 8 °C under, so tyres at normal racing
  temperature showed as cold for whole stints. The Tyre temps widget, the
  Classic dash, MFD Screens, the Team tab and the race engineer all use the
  new window.

### Fixed

- **Watkins Glen has its map in Review, the lap compare and the race log.**
  Laps at some circuits showed no map because the lap and the saved map
  rounded the track length differently. That is fixed for every circuit.
  Watkins Glen's map now also comes with the app.

## 1.3.24-beta.1 — 2026-12-10

The beta moves above stable 1.3.23, which brings today's new Overlays tab,
the Classic dash, MFD Screens and the column switches to everyone. Nothing
changes for beta testers: RaceRoom, the iRacing work and everything from
1.3.23-beta.4 are still here.

### Changed

- **Built on stable 1.3.23**, so the beta stays ahead of it. Everything new
  in 1.3.23 is listed under 1.3.23 below.

## 1.3.23 — 2026-12-10

A new look for the Overlays tab and the widgets, two new styles (a classic
analogue dash and an MFD that flicks between screens), and every standings
column can be switched on or off.

### Added

- **Overlays is a gallery.** Every widget is shown as a picture of how it
  really looks, over a backdrop from your own Le Mans Ultimate install.
  Click one to open its page: a live preview on the left, its settings on
  the right.
- **Classic dash.** A new Speedo Cluster style with an analogue rev counter,
  speed, gear and the temperature of all four tyres. Choose **Classic —
  analogue rev counter** under the widget's Style.
- **MFD Screens.** A new MFD Control style that shows one page at a time:
  Relative, Pit stop, Tyres, Energy & fuel and Aids. Flick between them with
  **MFD next screen** and **MFD previous screen** in Bindings, or click the
  tabs. Pressing a pit-menu button brings up the Pit stop page first, so you
  see what you are about to change. The panel goes back to its home page
  after a few seconds. Pick the pages, their order, the home page and the
  delay on the MFD's page. The usual MFD is still there as **Classic**.
- **Choose every standings column.** Position, places gained, car number,
  class colour, manufacturer, ratings, gap, last lap, best lap, VE and pit
  can each be switched on or off.
- **VE on the relative**, plus switches for the gap, pit and car number
  columns.

### Changed

- **The race widgets now match the training widgets:** rounded cards, a
  thin coloured line along the top, and the same numbers and labels.
- **Longer names fit** in the standings and the relative before they are
  cut short.
- **Radar zoom, MFD auto-fade and the sponsor strip** moved from Settings to
  their widget's page in Overlays. The TEXT slider for each widget is there
  too.

### Fixed

- **Driver names in the standings** no longer shrink to "…" at a big text
  size. The panel now gets wider to keep room for the names, and the
  standings page in **Overlays** tells you how wide to make the OBS source.
- **Rev lights, speedo and pedal inputs froze after restarting Le Mans
  Ultimate** while Apex stayed open: speed 0, the revs stuck and no inputs,
  until you pressed Stop and Start. Apex now notices and reconnects to the
  game by itself within a few seconds.

## 1.3.23-beta.4 — 2026-12-10

### Fixed

- **Rev lights, speedo and pedal inputs froze after restarting Le Mans
  Ultimate** while Apex stayed open: speed 0, the revs stuck and no inputs,
  until you pressed Stop and Start. Apex now notices and reconnects to the
  game by itself within a few seconds.

## 1.3.23-beta.3 — 2026-12-10

### Fixed

- **Driver names in the standings** no longer shrink to "…" at a big text
  size with iRacing's AVG, IR and IR± columns on. The panel now gets wider
  to keep room for the names, and the standings page in **Overlays** tells
  you how wide to make the OBS source.

## 1.3.23-beta.2 — 2026-12-10

A new look for the Overlays tab and the widgets, plus two new styles: a
classic analogue dash and an MFD that flicks between screens.

### Added

- **Overlays is a gallery.** Every widget is shown as a picture of how it
  really looks, over a backdrop from your own Le Mans Ultimate install.
  Click one to open its page: a live preview on the left, its settings on
  the right.
- **Classic dash.** A new Speedo Cluster style with an analogue rev counter,
  speed, gear and the temperature of all four tyres. Choose **Classic —
  analogue rev counter** under the widget's Style.
- **MFD Screens.** A new MFD Control style that shows one page at a time:
  Relative, Pit stop, Tyres, Energy & fuel and Aids. Flick between them with
  **MFD next screen** and **MFD previous screen** in Bindings, or click the
  tabs. Pressing a pit-menu button brings up the Pit stop page first, so you
  see what you are about to change. The panel goes back to its home page
  after a few seconds. Pick the pages, their order, the home page and the
  delay on the MFD's page. The usual MFD is still there as **Classic**.
- **Choose every standings column.** Position, places gained, car number,
  class colour, manufacturer, ratings, gap, last lap, best lap, VE and pit
  can each be switched on or off.
- **VE on the relative**, plus switches for the gap, pit and car number
  columns.

### Changed

- **The race widgets now match the training widgets:** rounded cards, a
  thin coloured line along the top, and the same numbers and labels.
- **Longer names fit** in the standings and the relative before they are
  cut short.
- **Radar zoom, MFD auto-fade, iRacing pit commands and the sponsor strip**
  moved from Settings to their widget's page in Overlays. The TEXT slider
  for each widget is there too.

## 1.3.23-beta.1 — 2026-12-10

The beta catches up with stable 1.3.22: Text size is now a font size that
goes up to 24, and each widget can have its own size. Everything from
1.3.22-beta.1 (RaceRoom, the iRacing work and Le Mans Ultimate 1.5) is
still here.

### Added

- **Text size per widget**, from the TEXT slider on each widget's card in
  **Overlays**.

### Changed

- **Text size is a font size**, 9 to 24 with 12 as standard, and widgets
  grow with their text from 15 up. Details under 1.3.22 below.

## 1.3.22 — 2026-12-10

Text size now works like a font size, goes much bigger, and can be set for
each widget on its own.

### Added

- **Text size per widget.** Each widget's card in **Overlays** has a **TEXT**
  slider next to **BG**, so one widget can be bigger or smaller than the rest:
  say Fuel at 18 while everything else stays at 12. A card follows the main
  Text size until you move its slider, and **Auto** puts it back. Works in
  game and in OBS.

### Changed

- **Text size is a font size now, and goes much bigger.** The slider in
  **Settings → Appearance** shows a size like Word does, from 9 to 24, with 12
  as the standard size, instead of a percentage that stopped at 120%. Up to
  14 it works as before. From 15 up, each widget grows along with its text so
  nothing gets cut off, so you may need to spread them out in **Edit layout**
  or make your OBS sources bigger. Widgets near the right or bottom edge of
  the screen are kept on screen as they grow. The speedo is unchanged, because
  its text already scales with the widget.

## 1.3.22-beta.1 — 2026-12-08

The beta catches up with stable 1.3.21, ready for Le Mans Ultimate 1.5. It has
everything below plus the RaceRoom and iRacing work from the 1.3.21 betas.

### Added

- **The Fuel tab knows Watkins Glen and Indianapolis.** Watkins Glen
  International, Watkins Glen Short and the Indianapolis Road Course are in
  the track list with their real lengths, with starting lap times for each
  class until your own laps replace them.

## 1.3.21 — 2026-12-08

Ready for Le Mans Ultimate 1.5: the Garage 56 Camaro gets a class of its own,
and the new US tracks are ready for reference pace.

### Added

- **Garage 56 is its own class.** The NASCAR Camaro shows as **Garage 56**,
  with a **G56** tag and a colour of its own in the standings, relative, radar
  and track map. It is ranked between LMP2 and LMP3, so in the Hypercar +
  Garage 56 races the faster-car warnings and the radio know who is quicker,
  and the radio calls it "Garage 56". Garage 56 races are marked in the
  Schedule tab.

### Fixed

- **Reference pace for Watkins Glen and Indianapolis.** When Ohne Speed adds
  Watkins Glen International, Watkins Glen Short and the Indianapolis Road
  Course to their lap-time sheet, the app takes the new sheet straight away.
  Before this update it would have refused the whole sheet, every track
  included, until the next app update.

## 1.3.21-beta.4 — 2026-12-08

Two RaceRoom fixes from today's ranked race.

### Fixed

- **RaceRoom: the time to give back is shown.** A slow-down for cutting now
  reads **GIVE BACK 0.6s** on the Track Limits widget and counts down as you
  lift, so you know when it is done. With a drive-through owed as well it
  reads **GIVE BACK 0.6s + DT** — before, it said "2× DRIVE THROUGH", as if
  you owed two drive-throughs.
- **RaceRoom: the engineer no longer goes quiet near the incident limit.**
  Incident points that came within a few seconds of the last call were
  dropped, so the radio could go from "21 of 30" straight to the
  disqualification. Now they wait for the radio and are said together:
  "Plus eight on the incidents — 29 of 30 points. You're right on the limit."

## 1.3.21-beta.3 — 2026-12-08

RaceRoom Racing Experience joins Le Mans Ultimate and iRacing. Pick it on
the sim chooser and the overlays, leaderboards, race log, pit wall, race
engineer and coaching all work in RaceRoom, with the same look.

### Added

- **RaceRoom support.** Choose **RaceRoom** on the sim chooser (or from the
  sim chip at the top of the app). No plugin or setup is needed: the app
  reads RaceRoom directly while it runs.
- **The overlays in RaceRoom.** Standings, relative, delta, track map,
  radar, tyres (with live temperatures), fuel, damage, inputs, speedo and
  the rest, in the same Apex style. The track map and radar are real in
  RaceRoom: every car's position is shown, not estimated.
- **Your ranked rating and reputation, live.** In ranked races the standings
  and relative show every driver's rating and reputation, and a projection of
  how your rating and reputation will change if the race finished now. The
  rating projection is usually within a few per cent of RaceRoom's own
  figure; the reputation projection is exact.
- **A live leaderboard in ranked qualifying.** In the Leaderboard Challenge
  the standings become the global leaderboard for the track and class: where
  your best lap ranks right now, and where you would rank if you beat it.
- **RaceRoom leaderboards** on their own tab, one board per track layout and
  class. Records and personal bests can post to your league's Discord.
- **RaceRoom races in Review.** Each race shows the classification, your
  laps, positions and incidents. A ranked race is completed from RaceRoom's
  published result, including your rating and reputation change.
- **A RaceRoom Pit panel.** It shows the pit window, what the pit menu will
  do at your stop, and the stop's progress. The Fuel widget says when fuel
  use is switched off for the session.
- **The race engineer in RaceRoom.** Calls for incident points ("plus four,
  contact — 8 of 30"), cut warnings as you near the limit, penalties with
  their reason, flags, the start and the last lap, and your projected rating
  at the flag. Ask it about incidents, penalties, damage, fuel or your
  rating.
- **Coaching in RaceRoom** (beta). The Practice tab, live practice coach,
  AI coach, Ghost HUD and training overlays all work in RaceRoom practice,
  test days and the Leaderboard Challenge.

## 1.3.21-beta.2 — 2026-12-07

iRacing catches up with Le Mans Ultimate in a few places — every sector in
Review, places gained in standings, a choice of what the Delta bar measures
against, brake bias and traction control on the speedo — and the fuel numbers
are fixed on both sims.

### Added

- **Every sector in Review on iRacing.** iRacing tracks with more or fewer
  than three sectors (Winton has ten) used to show dashes for S1–S3. Review
  now shows all of them: in the lap table, on the lap card, with the best of
  each in purple, and as lines on the Compare charts.
- **Choose what the Delta bar measures against on iRacing.** The Delta card
  on the Overlays tab has a new **Reference** setting: your best lap, the
  session's best lap by anyone, your optimal lap (your best sectors put
  together), the session's optimal, or your last lap. The bar's header says
  which one it is using, and turns amber if your pick has no lap yet and it
  is showing the next best one instead.
- **Places gained and lost in iRacing races.** The standings +/− column now
  works on iRacing, counted from the grid. Tyre compound shows on the Team tab.
- **Brake bias, traction control and ABS on the iRacing speedo**, for cars
  that have them. Ask the engineer "what's my brake bias" or "what's my TC"
  and you get an answer instead of "Le Mans Ultimate only".
- **"What's the planned stop?" on iRacing.** The engineer reads the pit menu
  back to you: tyres, litres, tear-off, fast repair, and any repairs you owe.

### Fixed

- **Fuel numbers from the first lap on iRacing.** The Fuel widget used to
  show dashes until you had done a clean lap. It now starts from iRacing's
  own fuel history for the car and track (marked "est") and switches to your
  real figure after one clean lap.
- **Fuel to finish in timed races** worked out the laps left from your best
  lap, which counts too many laps. It now uses your average pace.
- **Caution laps on iRacing no longer pull the fuel average down**, which
  under-fuelled you after a restart.
- **"Set fuel to finish" in the iRacing Pit panel** booked exactly what you
  were short by. It now adds one lap spare and never more than the tank
  holds, and the row says **ADD TO FINISH · +1 LAP**.
- **The Fuel widget says "Pit by L35"** instead of "Pit window: L35" — it
  was always the last lap you can reach, not when the window opens. In races
  it also shows how much fuel to add to finish.
- **The engineer calls the pit window two laps earlier.** "Pit window's
  open" used to come with about a lap of fuel left and said "box when you're
  ready". It now comes two laps before your last lap of fuel and tells you
  the lap to box by. It stays quiet when you have the fuel to finish.
- **iRacing standings before the green** were in the wrong order, and a car
  that hadn't joined the track yet could show as P1. They now follow the
  grid, so the engineer's "you start P…" call is right too.
- **The virtual energy row no longer disappears at exactly 0%** in Le Mans
  Ultimate.

## 1.3.21-beta.1 — 2026-12-07

The beta picks up everything in 1.3.20: VR for everyone, your own car easier
to spot on the track map, and downloaded setups that always show up in the
game.

### Fixed

- **Everything from 1.3.20.** See 1.3.20 below.

## 1.3.20 — 2026-12-07

VR is out of beta and available to everyone. Your own car is easier to spot
on the track map, and setups you download now always show up in the game.

### Added

- **VR headset support, for everyone.** The **VR** tab, under Overlays in the
  left-hand menu, puts your widgets on panels inside the headset: the speedo,
  relative, standings, delta, radar, fuel, tyres, track map, pedals, weather
  and more. Each panel stays fixed in the cockpit where you put it, rather
  than following your head. It needs SteamVR: start Le Mans Ultimate with the
  **SteamVR** launch option. The panels are drawn by SteamVR from outside the
  game, the same way fpsVR draws its panels, so nothing touches LMU and
  anti-cheat has nothing to see. With VR switched off, none of it runs.
  - **Every widget is its own panel.** Switch widgets on and off from the list
    in the VR tab, then pick one under **Adjust** to move it closer, higher or
    to one side, make it bigger, and tilt, turn or roll it. Every control
    moves one centimetre or one degree at a time, live, so you can set it up
    with the headset on.
  - **Opacity per panel.** SteamVR always draws panels in front of the game,
    your hands on the wheel included, so a panel that sits over the wheel can
    be faded until your hands show through.
  - **The MFD in the headset.** Switch on the **MFD** panel and the pit menu
    buttons on your wheel work in the headset exactly as they do on screen.
    It appears when you press one and hides itself again after 3, 5, 10 or 20
    seconds. **Show / hide the MFD in the VR headset** can be bound to a wheel
    button or key to bring it up just to read it.
  - **A how-to guide.** The first time you open the VR tab, a short
    walkthrough covers what you need, how to switch it on and how to place
    each panel. **How it works** at the top of the tab opens it again.

### Changed

- **Track map: your own car stands out.** On the 2D track map your car is now
  a white marker, bigger than the others and pointing the way you are
  driving, with a slow pulse around it, and the rest of the field is dimmed
  slightly. It no longer gets lost in a field of cars all in the same class
  colour.

### Fixed

- **Downloaded setups missing from the game.** A setup whose name contained a
  long dash (—), which most community setups have, was saved into LMU's setup
  folder but never appeared in the game's setup list. Setups are now saved
  under a plain name the game can read, and setups already in your folders
  with that problem are renamed automatically, so they appear the next time
  you open the list. Names inside Apex don't change.
- **In-game overlays the wrong size after using VR.** Turning on VR could
  leave the on-screen overlays drawn twice as big, with the edit bar squashed
  against the right-hand edge of the screen, even after VR was switched off.
  The overlays now always draw at their normal size, and updating fixes a PC
  already affected.

## 1.3.20-beta.1 — 2026-12-03

The beta picks up 1.3.19, which brings setup History back and lets imported
setups be published, for everyone.

### Added

- **Wheel: profiles.** Save your force feedback settings as a named profile
  and tag it to a game. When that game starts, its profile goes on the wheel
  by itself, and a notice in game tells you which one. The profile in use
  keeps every change you make as you make it, so there is nothing to save.
  If a game starts with no profile tagged for it, the other game's profile
  is put down, so tuning for LMU can no longer overwrite your iRacing
  settings. Your calibrated direction and wheel choice are never part of a
  profile. Find it on the Profiles card at the top of the Wheel tab's
  settings.

### Fixed

- **Three Wheel sliders that sprang back.** iRacing's Latency compensation
  and Road & tyre detail, and LMU's spike limiter, could be moved but never
  changed anything. They work now.
- **Everything from 1.3.19.** See 1.3.19 below.


## 1.3.19 — 2026-12-03

### Added

- **Setups: History is back.** The History page, after the six garage pages,
  keeps every version of a car's setup at each track, so you can go back to
  how it was before you started changing things. A version is saved when
  you Apply, when your slider edits settle, and when something changes in
  the game's own garage screen, even with the Setups tab closed. Each
  version shows what moved, in the game's own wording. Compare with now
  shows what going back would change, and "Restore this version" stages it:
  nothing reaches the car until you press Apply. Fuel, virtual energy and
  pit-stop plans are never part of a version. History can be read with the
  game closed too.

### Fixed

- **Publishing an imported setup.** Setups you imported from LMU's own setup
  folders (GO Setups files, for example) were missing their track, so
  publishing one failed with "no track attached". They now take their track
  from the folder they came from, and your existing imports find theirs
  again. A setup imported from anywhere else gets a Track choice in the
  publish dialog, which also lets you send it to the game afterwards.

## 1.3.19-beta.1 — 2026-12-02

The beta picks up 1.3.18, which takes the setup on the car in the Team tab
and the 2D track map to everyone. Beta testers had both in 1.3.18-beta.7;
the Wheel tab, iRacing and the other beta features carry on as before.

### Changed

- **Everything from 1.3.18.** See 1.3.18 below.

## 1.3.18 — 2026-12-02

### Added

- **Team tab: the setup on the car.** A new "Setup on the car" widget shows
  which setup the driver in the seat has loaded in Le Mans Ultimate, so the
  whole crew can see it during an endurance race: the setup's name, the main
  values (wings, anti-roll bars, ride heights, springs, camber, toe,
  pressures, compound), and a warning if it has been changed in the garage
  since it was saved, with what changed. In the Team view it also tells you
  whether the setup on the car matches the one loaded on your own PC, and
  which values differ — worth a look before a driver swap. Boards still on a
  stock layout get it automatically; on your own layout, add it from Board.
  Everyone in the team needs this version for their setup to show.
- **Track map: a 2D design.** A plain top-down outline of the circuit, with
  every car shown as a circle in its class colour and its class position
  written inside. Your own car is a size bigger with a glow. Pick it from the
  Design dropdown on the Track Map card; the raised 3D map stays the default.

## 1.3.18-beta.7 — 2026-12-02

### Added

- **Team tab: the setup on the car.** A new "Setup on the car" widget shows
  which setup the driver in the seat has loaded in Le Mans Ultimate, so the
  whole crew can see it during an endurance race: the setup's name, the main
  values (wings, anti-roll bars, ride heights, springs, camber, toe,
  pressures, compound), and a warning if it has been changed in the garage
  since it was saved, with what changed. In the Team view it also tells you
  whether the setup on the car matches the one loaded on your own PC, and
  which values differ — worth a look before a driver swap. Boards still on a
  stock layout get it automatically; on your own layout, add it from Board.
  Everyone in the team needs this beta for their setup to show.
- **Track map: a 2D design.** A plain top-down outline of the circuit, with
  every car shown as a circle in its class colour and its class position
  written inside. Your own car is a size bigger with a glow. Pick it from the
  Design dropdown on the Track Map card; the raised 3D map stays the default.

## 1.3.18-beta.6 — 2026-12-02

More work on force feedback in the Wheel tab, for both Le Mans Ultimate and
iRacing. **The Wheel tab is still an early alpha and will have issues**: the
tab now says so at the top, and the warning in 1.3.18-beta.4 still applies.

### Added

- **Early-alpha notice on the Wheel tab.** A short list of how to use it
  safely while it's this early: switch on with the car stationary and your
  hands off the wheel, keep the Output limit low until you trust it, and
  switch it off and on again if the forces stop.
- **Every slider explains itself.** Each slider on the Wheel tab now has a
  one-line description of what it does.
- **Check LMU's controls.** In Le Mans Ultimate mode, the Wheel tab reads
  LMU's controller settings (it never changes them) and warns you if steering
  isn't on vJoy, if LMU's own force feedback is still on for your wheelbase,
  or if LMU remembers several vJoy devices from earlier vJoy setups.
- **iRacing: less delay, more weight.** iRacing sends its steering force a
  frame late; Apex now takes most of that delay out, so the weight arrives
  with the car instead of after it. Two new sliders: **Latency compensation**
  and **Road & tyre detail**. Auto strength in iRacing now puts each car's
  peak force just under your Output limit, so the weight keeps building
  through a corner instead of going flat.
- **LMU spike limiter** (Advanced). Trims one-frame spikes in LMU's steering
  force instead of averaging two frames, so the force arrives about 3 ms
  sooner. 0% keeps the old behaviour.

### Changed

- **Road, Audio-based FFB, Extra smoothing and Centre boost are Le Mans
  Ultimate only.** iRacing's own force already carries the road, and these
  only blurred or delayed it there.
- **Understeer drop-off now works in Le Mans Ultimate.** LMU doesn't publish
  tyre load, so the wheel never learned where the front tyres let go. It now
  learns it from the suspension forces, so the wheel goes lighter as the
  fronts start to slide.
- **The steering lock is labelled clearly.** The top of the Wheel tab now
  says "Car lock 400° (GT3, auto per class)" instead of a bare number that
  looked like your wheel rotation.
- **LMU set-up steps** now tell you to switch LMU's own force feedback off
  for your real wheel, so the two don't fight over it.

### Fixed

- **No force feedback after a pit visit in Le Mans Ultimate.** LMU mutes and
  restarts force feedback on the wheel when you leave or rejoin the car, or
  click back into the game, and the forces could stay off until you switched
  them off and on. Apex now picks them up again on its own.
- **Calibration that never finished.** Calibrating the direction now always
  ends with a result, and if the wheel didn't move it tells you why (usually
  LMU or your wheel software holding the force feedback).

## 1.3.18-beta.5 — 2026-12-01

Force feedback in iRacing now uses much more of the car's live telemetry,
and the Force feedback switch no longer needs flicking off and on. The
Wheel tab is still an alpha: the warning in 1.3.18-beta.4 still applies.

### Added

- **Wheel tab in iRacing: oversteer cue, understeer and wheelspin.** iRacing
  doesn't publish tyre slip, so these were switched off there. Apex now works
  them out from the car's own movement. The oversteer cue pulls the wheel
  towards opposite lock as the rear slides, the wheel goes lighter as the
  fronts run wide, and the rears buzz when they spin up on power. The cue and
  the understeer feel switch on after about a minute of gentle cornering,
  once Apex has learned the car's steering. Lock-ups and tyre slips stay
  Le Mans Ultimate only.

### Fixed

- **Force feedback stopping until you flicked the switch.** If another program
  took hold of the wheel for a moment, the force feedback could stop and stay
  off until you switched it off and on again. It now picks up again on its
  own.
- **Kerbs in iRacing.** Most kerbs gave no kerb feel at all, because the
  track marks many of them as plain tarmac. Apex now uses iRacing's own
  rumble-strip signal for each tyre, so far more kerbs come through.
- **Bump stop in iRacing.** The wheel's end stop was set at twice the car's
  real steering lock, so you never reached it. It now sits at the car's lock.
- **Steering input in iRacing.** The steering on the inputs overlay and in
  Review only reached half way at full lock. It now reaches full scale.

## 1.3.18-beta.4 — 2026-12-01

A first look at force feedback in Apex: the new Wheel tab. **It is an alpha,
in the very early stages. Please read the warning below before you switch it
on.**

### Added

- **Wheel tab: force feedback (ALPHA, very early stages).** This is an alpha
  release of brand-new force feedback that drives your wheelbase directly.
  You need to be very cautious with it to prevent any sporadic wheel
  movements:
  - Switch it on with the car stationary and your hands off the wheel.
  - Turn your wheelbase's maximum strength down in its own software (Pit
    House, Fanatec, Simucube…) for your first runs.
  - Leave the Output limit low (it starts at 30%) and only raise it a little
    at a time.
  - Keep the Force feedback switch within reach. Switching it off, or
    closing Apex, drops the force to zero straight away.
  - If the wheel ever moves on its own, switch it off and send us a Report a
    problem.

  So far it has only been tried on a MOZA R9, and expect things to change
  from beta to beta. What it does: Apex builds the force feedback itself from
  Le Mans Ultimate or iRacing telemetry, with the same sliders as Assetto
  Corsa EVO's force feedback pages, plus real-car effects and auto-tuning
  that learns each car. A setup checklist walks you through it. You pick your
  wheel, install vJoy (a free virtual joystick the game steers with), bind
  steering to vJoy in the game and calibrate the force direction. No force is
  sent until you have calibrated. In iRacing, the steering force also stays
  off for your first few corners while it learns which way iRacing's torque
  pushes, and the effects that need tyre slip data are Le Mans Ultimate only.

## 1.3.18-beta.3 — 2026-12-01

In iRacing, the tyre reading moves into the iRacing Pit panel.

### Changed

- **iRacing: tyre wear and temperatures moved to the iRacing Pit panel.**
  iRacing only sends tyre temperatures and wear while you sit in your pit
  stall, so on track the Tyre Temps overlay showed the same numbers for a
  whole stint. In iRacing that overlay is gone. The iRacing Pit panel, which
  comes up by itself on pit road, now has a Last pit reading section: tread
  left and inner, middle and outer temperatures for each tyre, how long ago
  the reading was taken, the compound, and how many tyre sets you have left.
  Le Mans Ultimate keeps the Tyre Temps overlay as it was.

## 1.3.18-beta.2 — 2026-11-30

A fix for the on-screen overlays after using VR.

### Fixed

- **In-game overlays the wrong size after using VR.** Turning on the VR
  panel could leave the on-screen overlays drawn twice as big, with the
  edit bar squashed against the right-hand edge of the screen. This stayed
  after VR was switched off, even across a restart. The overlays now always
  draw at their normal size, and updating fixes a PC already affected.

## 1.3.18-beta.1 — 2026-11-30

The beta picks up everything in 1.3.17: the launch polish across every page
and overlay, and Ohne Speed's up-to-date reference pace, which now updates
itself. iRacing and the other beta features carry on as before.

### Changed

- **Everything from 1.3.17.** Clearer wording and tidier layouts on every
  page, easier-to-read in-game overlays, a sharper race engineer, and
  reference pace from Ohne Speed's latest sheet, which Apex now keeps
  current by itself. See 1.3.17 below for the full list.

## 1.3.17 — 2026-11-30

Quality of life improvements, ready for launch.

### Changed

- **Up-to-date reference pace, and it stays that way.** Pace scores now use
  Ohne Speed's latest LMU laptimes sheet (updated 27 November for LMU
  v1.43). From now on Apex checks the sheet by itself and picks up new
  times without an app update. The Leaderboard and Review show the date of
  the sheet in use.
- **A tidier, easier app.** Every page has had a polish: clearer wording
  throughout, buttons and cards that line up, and pages that fit properly
  on smaller and laptop screens. The Overlays page no longer cuts off
  widgets at the right-hand edge.
- **Clearer in-game overlays.** Easier-to-read labels and numbers, tyre
  temperatures coloured by temperature, one lap count across Relative and
  Standings, and a tidier default layout on a fresh install where no
  widgets sit on top of each other.
- **A sharper race engineer.** Asking for your pace, tyre temperatures, a
  radio check or your predicted lap is now answered instantly on your PC,
  every time, instead of sometimes coming back with "no read". It also
  understands "pays" when the radio hears "pace".
- **Simpler sign-up.** The sign-up and subscribe screens say exactly what
  happens: 7 days free, the date your first payment is taken, and how to
  cancel. Product news emails are now opt-in.
- **Updated Terms and Privacy.** Our company details, a contact address
  (apexandchillracing@outlook.com) and the services we use are all listed.

### Fixed

- **Track Limits shows its count in OBS.** It was hidden behind a red box
  in browser sources.
- **The Team tab works when Apex opens on it.** Before, the create and join
  boxes stayed empty until you switched tabs.
- **Schedule countdowns read as countdowns,** and the calendar starts at
  this week.

### Removed

- **The Fuel Planner widget**, which had been switched off while it was
  rebuilt.

## 1.3.17-beta.1 — 2026-11-26

The beta picks up the 1.3.16 team-code fix. Everything else on beta,
iRacing included, carries on unchanged.

### Fixed

- **You can type a team code after leaving a team.** After you left a team,
  the "Join with a code" box ignored your typing until you refreshed the
  app. It now works straight away, and so does joining another Discord
  community after leaving one.

## 1.3.16 — 2026-11-26

Joining a new team works straight after leaving one.

### Fixed

- **You can type a team code after leaving a team.** After you left a team,
  the "Join with a code" box ignored your typing until you refreshed the
  app. It now works straight away. The same fix covers leaving a Discord
  community and then joining another one.

## 1.3.16-beta.8 — 2026-11-10

Live standings in iRacing races.

### Changed

- **iRacing standings now update the moment a car is passed.** iRacing only
  re-scores positions and gaps as each car crosses the start/finish line, so
  a pass mid-lap used to sit unshown until the line. In races the order and
  gaps now come from where every car is on track, 15 times a second, and the
  gaps tick live too — class gaps included in multi-class races. The
  projected iRating change follows the live position. Before the green, under
  a full-course caution and for cars that have taken the chequered flag,
  iRacing's official order still applies. Practice and qualifying are
  unchanged.

## 1.3.16-beta.7 — 2026-11-10

An iRacing demo, and the iRacing Pit panel when you need it.

### Added

- **The demo looks like iRacing in iRacing mode.** Demo mode (and iRacing
  mode while iRacing isn't running) now shows the iRacing overlays: GTP,
  LMP2, LMP3 and GT3 classes, iRatings, licences and the projected iRating
  change, incidents on the Incidents panel, and iRacing's damage and pit
  panels. The LMU demo is unchanged.

- **The iRacing Pit panel comes up by itself in the pits.** By default it
  stays out of the way on track and appears on pit road, in your pit box and
  through the stop. Choose **Always shown** on its card in **Overlays** to
  keep it up.

- **New iRacing pit bindings** in **Settings → Controls**: **Show / hide
  iRacing Pit panel** (brings it up anywhere, press again to go back to
  automatic), each tyre on or off, and tyre pressures up or down by 1 psi,
  all four or one at a time. The pit command bindings need **iRacing pit
  commands (beta)** switched on in Settings; the show / hide binding does not.

### Fixed

- **The Track Limits / Incidents panel in OBS** no longer has a red block
  stuck over it. The in-game overlay was not affected.

## 1.3.16-beta.6 — 2026-11-10

The race engineer, lap telemetry, the pit wall and the race log come to
iRacing.

### Added

- **The race engineer on iRacing.** The Engineer tab now works in iRacing
  mode: gaps, fuel, positions, blue flags, traffic and rival stops, plus
  iRacing's own calls:
  - **Qualifying:** "Out lap, then two timed laps", "Last lap of
    qualifying, make it count", "That's your run, provisionally P2".
  - **Race:** green flag, white flag and last lap, the chequered flag with
    your result.
  - **Incidents:** "Plus four, contact, 12 of 17", a warning when you are
    one away from the limit, and the DQ.
  - **Flags:** meatball (box this lap), black flag (serve your penalty) and
    when it clears, local yellows, tows.
  - **Cautions:** pace car out, pits open or closed, one to green, the
    restart, and no position calls while it is out.
  - Race reminders speak in iRacing mode too.

- **Lap telemetry on iRacing.** Every lap is recorded, so the Pace Delta
  overlay, the predicted lap and the speedo's projected lap now work, and
  Review shows lap detail and Compare for iRacing laps, with your driven
  line on the map. iRacing leaderboard laps upload with their telemetry, so
  Compare works on the iRacing boards.

- **Damage on iRacing.** The Damage overlay shows when iRacing says you
  need a repair (optional or mandatory), the meatball flag, fast repairs
  left, the tow countdown and your last hit. During a stop it shows the
  stop clock and which service items are still to do.

- **Race Control on iRacing.** Start lights, green, local yellows,
  cautions, white, chequered, blue, black, meatball and DQ banners, and the
  pit limiter.

- **iRacing pit menu (beta, off by default).** A new iRacing Pit overlay
  in the same style as the LMU pit menu: fuel, fuel to finish, all or no
  tyres, each tyre and its pressure, tear-off, fast repair and clear, plus
  the live stop. Turn on **iRacing pit commands (beta)** in Settings to let
  it change iRacing's pit menu; with it off the panel only shows.

- **Fuel per lap before your first lap.** iRacing's own fuel history for
  the car and track gives a figure straight away.

- **Race log for iRacing.** Review → Race log shows your iRacing races:
  grid, finish, laps, best lap, the results table and your incidents.

### Fixed

- **The VR tab in iRacing mode** lists only the widgets iRacing has, and
  its instructions describe iRacing.
- **LMU reference pace** no longer scores iRacing sessions in Review.

### Good to know

- **Team relay for iRacing team races** is in but not yet tested on a real
  team race.
- **The engineer's caution calls** are built from iRacing's documentation
  and have not met a real caution yet.

## 1.3.16-beta.5 — 2026-11-10

iRacing: incident points, auto show/hide, and the standings in Apex colours.

### Added

- **Incidents on iRacing.** The Track Limits overlay now works on iRacing
  as an incident counter: your incidents against the session's limit (for
  example 12x / 17x), your recent incidents, and what each was for when it
  lands (+1x off track, +2x loss of control, +4x contact). A lap with an
  incident is marked NOT CLEAN. iRacing only publishes your own count, not
  other drivers'.

### Fixed

- **Auto show/hide works on iRacing.** The overlays now hide when you are
  out of the car (garage screen, spectating) and come back when you drive.
  Before, they stayed up whenever you were out of the car.

- **iRacing tyre temperatures are labelled as pit readings.** iRacing only
  updates tyre temperatures and wear while you are in your pit stall, so the
  tyres overlay now says "PIT READING" and how long ago, instead of looking
  frozen.

### Changed

- **iRating and licences in Apex colours.** Licence badges are now dark
  chips with the licence letter in Apex blue to purple, instead of iRacing's
  red, orange, yellow, green and blue. The projected iRating change is plain
  green or red text, like the position change column.

## 1.3.16-beta.4 — 2026-11-10

Fixes iRacing mode in 1.3.16-beta.3.

### Fixed

- **Apex no longer closes when you choose iRacing.** In 1.3.16-beta.3 the
  app shut down as soon as iRacing was picked on the sim chooser. iRacing
  mode now opens as it should.

- **No iRating ± for Rookie-licence drivers.** iRacing does not change a
  Rookie's iRating, so the standings no longer show them a projected gain
  or loss. They still count towards everyone else's numbers, which matched
  iRacing's real results within a few points in the first race we checked.

## 1.3.16-beta.3 — 2026-11-10

iRacing support. Pick your sim when Apex opens, and iRacing gets the same
overlays as LMU, with iRating in the standings and its own leaderboards.

### Added

- **Choose your sim.** When Apex opens it asks which sim you are driving:
  Le Mans Ultimate or iRacing. Tick **Remember my choice** to skip the
  question next time. Switch at any time from the sim chip beside the logo
  at the top of the app.

- **iRacing overlays.** Standings, relative, track map, radar, fuel, delta,
  pedals, speedo, tyres and weather all run on iRacing and look exactly as
  they do in LMU.

- **iRating in the standings.** Every driver's iRating and licence, and in
  races what each driver would gain or lose if the race finished in the
  current order, worked out per class the way iRacing does it. The
  relative shows iRating and licence too. Each can be switched off on the
  standings and relative cards in **Overlays**.

- **iRacing leaderboards.** A Leaderboard tab of its own for iRacing: the
  league's best clean iRacing laps per track, class and conditions, kept
  completely apart from the LMU boards.

### Good to know

- **The iRacing track map draws after your first clean lap.** iRacing does
  not publish where cars are on the circuit, so Apex learns the shape from
  your own lap and remembers it for next time.

- **The iRacing radar** shows cars alongside from iRacing's own spotter, so
  it is less detailed than LMU's.

- **iRacing tyre temperatures and wear** only update when you are in the
  pits, because that is when iRacing publishes them.

- **LMU-only features are hidden in iRacing mode** for now: the engineer,
  setups, fuel planner, training, practice, schedule and the LMU-only
  overlays. The Team pit wall does not carry iRacing cars yet.

## 1.3.16-beta.2 — 2026-11-04

The live coach works on several corners at once, tells you about each one
as you drive up to it, and debriefs you properly when you come in.

### Changed

- **Up to three corners at a time.** The live coach now keeps a list of
  the corners costing you most and works on them together. When one is
  sorted, the next joins the list.

- **A cue before each corner.** On the straight before each corner on the
  list, the engineer gives one short cue, such as "Corner five, brake ten
  metres later." The cue is timed to finish before the braking point, and
  is skipped rather than said late. A corner you got right last lap gets
  a rest.

- **After each lap, what changed.** "Better through seven, three tenths
  back. Three still: carry ten kph more mid-corner."

- **A debrief when you come in.** On your in-lap the engineer sums up the
  run: what you improved and by how much, and what is still to work on,
  with what to change in each. Ask "how am I doing?" or "debrief me" at
  any time to hear it. Ask "what should I work on?" for the whole list.

- **More detail.** Lines now carry the numbers (metres, kph, tenths), the
  part of the corner, and a second change when your laps agree on one.

- **The Focus card** shows the next corner on the list that you are
  heading for, the others as small chips, and a row of the corners you
  have already improved. It is also a little more compact.

- **New settings** under **Engineer → Live practice coach**: corner cues
  on or off, and how many corners to work on (1 to 3).

## 1.3.16-beta.1 — 2026-11-03

One set of overlays at a time, and Reference Pace on the training layer.

### Changed

- **Training and race overlays no longer mix.** While Training mode is
  running in a practice session or test day, the race overlays step aside
  and only the training ones show. In Race mode only the race overlays
  show: the Focus card now needs Training mode too (the coach still talks
  on the radio in Race mode).

- **The Ghost HUD credit line is gone** from the Training tab.

### Added

- **Reference Pace for training.** Switch it on in the Training tab to see
  your best lap against the class benchmark, Alien to Offline, on the
  training layer. Times by Ohne Speed.

## 1.3.15 — 2026-11-03

Beta testers can find the beta channel again.

### Fixed

- **Beta testers can switch to the beta channel.** If the team gave your
  account free access as a beta tester, Settings → Updates now shows the
  release channel picker, so you can follow the beta builds. Before, it
  only appeared once you were already running a beta.

## 1.3.14 — 2026-10-26

An app that looks like one from edge to edge, both cars' gears when you
compare laps, and a Team relay that lasts a 24-hour race.

### Changed

- **The app has its own title bar.** The Windows grey caption bar is gone:
  the dark top strip with the logo and Start button now runs to the top of
  the window, and the minimise, maximise and close buttons sit in it in the
  app's colours. Drag the strip to move the window, double-click it to
  maximise. Snap Layouts still appear when you hover over maximise. The
  Terms & Privacy window gets the same look.

- **Review: both cars' gears when comparing.** Comparing a lap against
  another (yours or a leaderboard lap) now draws both drivers' gear changes,
  yours solid and theirs dashed, like speed, pedals and steering, and the
  readout shows both gears at the cursor. Gear shifts no longer draw as
  spikes down to neutral.

### Fixed

- **The Team relay no longer stops in a long race.** Deep into a 24-hour
  race the relay could stop with "history_too_large", and your teammates
  lost your car, tyres and timing along with the race charts. The server
  side was fixed during the race; the app now also makes sure a race
  history the server turns down can never hold up the live data.

## 1.3.13 — 2026-10-23

See the conditions behind every leaderboard time, spot the cars that still
owe a penalty, and pick the microphone your engineer listens to.

### Added

- **Leaderboard: see the conditions behind a time.** Hover any board time
  with a letter beside it (P, Q or R) to see the session it was set in,
  track and air temperature, and the fuel in the car as the lap began.
  Qualifying laps are marked in amber, so a low-fuel quali time is easy to
  tell from a race-fuel one. Fuel shows on laps set from this version on.

- **Penalty badges.** Any car with a penalty still to serve now carries a
  red badge in the Standings tower, the Relative panel and the Team tab's
  timing sheet (desktop and web pit wall), so you can see when the car
  ahead still owes a stop. It reads DT (drive-through) or SG (stop/go) where
  the game says which, PEN where it doesn't, and ×2 for more than one, and
  clears the moment it's served. On by default; turn it off with the new
  PENALTY option on the Standings and Relative cards.

- **Race engineer: choose your microphone.** The Engineer tab has a
  Microphone picker. Choose your headset or leave it on System default,
  scan again after plugging something in, and use Test mic to check the
  engineer can hear you. If your chosen headset is unplugged, the engineer
  uses the system default and tells you. If Windows is blocking desktop
  apps from the microphone, the tab says which switch is off and opens the
  setting for you.

### Fixed

- The engineer could say no microphone was found with a headset plugged
  in, and stay that way until the app restarted. It now tries the
  microphone again on every press.

- OBS Browser Sources now honour the Standings AVG column setting.

- OBS Browser Sources no longer draw empty white boxes beside driver names
  in the Standings and Relative panels when a car has no brand or rating
  badge.

## 1.3.12 — 2026-10-19

A new Review: your sessions and your races in one list, each with its own
tabs, and a race log that shows how the race unfolded.

### Changed

- **Review and the Race log are one place now.** The Race log tab is gone
  from the menu: every session and every race is in Review's list. Pick one,
  then choose what to look at with the tabs across the top — Overview, Laps &
  stints, Tyres & fuel, Compare and, for a race, Race log. A race you drove
  with Apex closed (or before you installed it) is still in the list, with
  its race log.

- **A new session page.** A session opens on Overview: your best lap
  against your own record here, your average, consistency, clean laps and
  the time left on the table, then your lap pace, your reference pace, your
  progress at the circuit over the last month and where you stand on the
  leaderboard. For a race, the result comes first: where you started and
  finished, overall and in class, and your contacts, track limits and
  penalties. Laps & stints lists a stint's laps with their sectors, fuel and
  energy; click one and the panel beside it shows that lap in full,
  including each tyre's temperature and wear, with a lap-by-lap strip
  underneath to jump around the stint. Tyres & fuel has the wear chart and
  each stint's tyres, and Compare has the full leaderboard and your laps
  with telemetry, ready to compare against.

- **A new race log.** Your place lap by lap from the grid to the flag, with
  every incident and pit stop marked on the line. The timeline opens on Key
  moments rather than every lap, and you can search it. Pick any line, or any
  marker on the chart, and the panel beside it shows the details: who you
  touched, the points charged, and the lap before and after so you can see
  what it cost, with the game replay one click away.

- **A race found from your own laps, even when you took over mid-race.** A
  stint you drove in a team race now opens that race's log, not just a race
  you started.

- **Circuit outlines** on every session and race in the list.

- **Older races wait behind a button.** Races the game saved with Apex
  closed that are more than a month old are tucked behind "Show older
  races" at the bottom of the list, so the list leads with what you drove
  recently. Searching still finds every race.

## 1.3.11 — 2026-10-19

Smoother racing and recovery, an honest stall log, and a Team page that
shows the right track and real VE figures.

### Fixed

- **A small hitch every five minutes while racing.** The app sends your laps
  to the leaderboards every five minutes, and reading your lap files to do it
  could hold the app up for up to half a second, so the overlays skipped a
  beat each time, mid-race included. Uploads now wait while you're on track
  and go as soon as you're back in the garage or the menus.

- **The overlays come back more smoothly after a graphics driver crash.**
  When Windows resets the graphics driver, the app rebuilds its overlay
  window. It did that while the screen was still recovering, which froze the
  app for about five seconds more. It now waits a few seconds for the driver
  to settle and rebuilds the overlays once, even when Windows resets the
  driver twice.

- **The stall log no longer reports fake freezes.** When the overlays had
  been hidden — between sessions, say — the first check after they came back
  logged the whole hidden time as a freeze, one of them 1.7 hours long. Only
  time the overlays are actually on screen is measured now, so a bug report's
  attached log shows only real stalls.

- **The Team page had no track map while a teammate was driving.** The
  driver's app only loaded the circuit for the team relay while its own Team
  page was open, and drivers rarely have it open mid-stint. So the pit wall
  got no map at all, or the map from the demo or the last track that driver
  had the page open on. The driver's app now always sends the map of the
  circuit it is on, and sends it again every few minutes in case it was lost.
  The Team page never draws a map from another track, and if the driver's
  map hasn't arrived yet it uses your own, when you're in the same session.
  Both you and the driver need this version for the fix.

- **VE showed 0% for every car on the Team page timing sheet.** LMU gives
  each car's virtual energy as a fraction, and the timing sheet printed it as
  if it were already a percentage, so a car on 53% showed as 1% and most cars
  showed 0%. It now shows the same numbers as the standings overlay.

## 1.3.10 — 2026-10-14
<!-- internal -->

### Added

- **Admin: a Cancelled list in Members.** Everyone who cancelled a trial or a
  subscription, by name and email, with when they started, when it ended, how
  long they paid for, and when they last opened the app. People who have
  pressed cancel but still have access come first, marked in amber with the
  date it runs out, since they are the only ones a message could still change.
  Filter to trials, subscriptions, or those still cancelling. A trial counts
  as cancelled when it stopped before the first payment was taken. Needs
  migration 0041 (`admin_billing_cancellations`), which is applied.

## 1.3.8 — 2026-10-13

Overlays that work in replays, a team relay that only shows the right driver,
a race clock that survives a rejoin, and bug reports that bring their own logs.

### Added

- **The overlays work in replays.** Open a replay — from the race log's Replay
  button or LMU's own menu — and the overlays come up over it, following
  whichever car the replay camera is on, and show the race as it happens:
  - **Standings** with the recording's drivers in their real order, laps down,
    class positions and the PIT flag, with intervals and last laps filling in
    as cars are seen crossing each part of the track;
  - **Relative** with real road gaps around the car the camera is on;
  - **Track map** with every car where it is in the replay;
  - **Speedo and pedals** for the camera car — speed, gear, revs, throttle,
    brake, clutch and steering.

  Cut the camera to another car and everything follows it. Delta needs one
  full lap of that car watched first. Tyres, damage, fuel, the MFD and the
  other widgets that only exist for the car in your own garage hide during a
  replay, because LMU doesn't send them for a recording. Nothing you watch
  counts as driving: no laps are logged or uploaded and the engineer stays
  quiet.

- **Choose whose telemetry the team relay shows.** The Team tab's header, next
  to My car / Team, has a **Relay source** choice: Auto (the teammate driving
  your car), one teammate by name, or Off. It shows only when you're in a
  team. A teammate you pick still has to be in your session; if they are not,
  it says so ("Scott isn't in your session") instead of showing their numbers.
  The relay tag on the overlays names whose data it is.

- **Bug reports can bring your logs with them.** Pick "Bug report" on the
  Suggestions tab and an "Attach my logs" switch appears, on by default. It
  sends the end of the app's stall and updater logs along with your message,
  so you no longer have to dig them out of your AppData folder and post them
  in Discord. Your Windows user name is taken out of the logs before they
  leave your PC, and replies still pop up in the app as before.

### Fixed

- **The race clock reset to the full race after rejoining.** Leave a race and
  come back, or join after a driver swap, and the time and laps remaining
  started again from the whole race length while everything else was right.
  LMU starts that clock on each PC when it sees the green flag, and a PC that
  rejoins sees a new one. The clock now comes from the session's real end
  time, so it carries on where the race actually is.

- **A teammate's practice laps leaked into the race relay.** With the relay
  on, a teammate lapping a practice server at the same track could put their
  tyres, fuel and damage on your race overlays in place of the driver in your
  car. The relay now only takes telemetry from the teammate LMU says is
  driving your car, in your session, and never your own; and a PC only
  relays the car it is actually driving.

## 1.3.7 — 2026-10-08

### Changed

- **Savage radio is properly savage now.** Harder swearing on every mistake,
  and it now covers blue flags too: when a faster car is behind or lapping
  you, Savage tells you exactly where to go, and who it is and how far back
  are still in the line. Banter gets a gentler version of the blue-flag calls.
  Questions you ask on the radio get the same treatment.

### Fixed

- **Crashes get called.** Drivers said they could crash and hear nothing.
  Three reasons, all fixed:
  - A second hit on a different corner of the car was missed when the first
    hit had done more damage.
  - The damage call was dropped if another call (a yellow flag, a lost
    place, a penalty) had gone out in the last 15 seconds — which is exactly
    what an accident causes.
  - After a crash the call waited for a straight. A car that was stopped,
    crawling out of the gravel or limping with other cars around it could
    run out the clock before it got one. Below 60 km/h a damage call now
    goes out straight away, unless you're hard on the brakes.

## 1.3.6 — 2026-10-08

### Fixed

- **The Engineer tab shows your voices again.** In 1.3.5 the tab stopped
  drawing partway down, so the voice list, the radio settings and everything
  below them were missing. The engineer itself kept working the whole time;
  only the tab was broken. Your chosen voice and settings were never lost.

## 1.3.6-beta.2 — 2026-10-08

### Added

- **Practice Review: a debrief every time you leave practice.** Leave a
  practice or test-day session with a timed lap and "Practice review ready"
  comes up on screen. The new **Practice** tab then opens on it. Every lap is
  measured against the lap you were chasing in Training, or your own best if
  you weren't chasing one. You get:
  - your best lap, your theoretical best (your best corners added up) and how
    consistent you were;
  - **Where the time went**: the three corners that cost you most, what you
    did there ("braking 22 m early", "9 km/h down at the apex") and what to try;
  - a table of every lap against the target, and a corner-by-lap grid that
    shows where each lap lost and gained.

  The Practice tab lists every practice session, not just the latest, so you
  can go back to any of them.

- **Study any lap, corner by corner.** Click a lap in the Practice tab for its
  full telemetry against the target: the map, speed, throttle and brake, gear,
  steering and the time gap. Underneath is a table of every corner with the
  time it cost, your braking point, your apex and exit speed, and how far you
  were off the target's line. Click a corner and the map and every chart zoom
  to it.

- **An accuracy score for every lap.** 0–100 per corner and per lap, from four
  things compared with the lap you chased: your braking, your throttle, your
  line and your speed through the corner. It was tuned on real laps so that a
  higher score means a faster lap, not just a tidier one. The Practice tab
  shows the score for each lap, the corners where you have the most points to
  find, and how your score has moved session by session at that track.

- **Two new training widgets.** **Coach** shows your pedals, speed, gear and
  steering against the reference right now, with the last few seconds of
  inputs. **Brake Cue** is a red BRAKE light that comes on as you reach the
  reference's braking point, with the metres left. Switch them on in the
  Training tab.

### Changed

- **The training overlays have a new look.** No more title bars on every
  widget: each one is a clean dark card with one big number, red for time lost
  and green for time gained, and the lap you're chasing drawn as a dotted line
  against your solid one.
  - **Trace is now Telemetry**: throttle, brake, speed and the gap by distance,
    with the reference carrying on past your car so you see the next braking
    zone coming.
  - **Corner Card is now Corner Analysis**: the corner and its time big, your
    speed through it against the reference, and a tip.
  - **Lap Strip** shows your sector times as well as the gaps.
  - **Ghost HUD** loses its box: the racing line glows, braking points and
    apexes are marked on the road, and the ghost and you are arrows.

  Telemetry and Corner Analysis are bigger than before, so if you set your own
  layout you may want to move them (Edit training layout, or Reset).

### Fixed

- **The training overlays flickered constantly in LMU.** About one frame in
  four arrived without the ghost, and every training widget blanked and
  redrew for it. LMU often sends the same moment twice; those repeats now keep
  the ghost.

## 1.3.6-beta.1 — 2026-10-08

Everything from the 1.3.5 betas (Ghost HUD and Training) is still here. If your
app moved you onto the 1.3.5 stable release for a few minutes today, this build
puts them back.

### Added

- **Mature radio: the engineer can swear at you now.** A new setting on the
  Engineer tab, off by default. **Banter** gives you a bit of mild swearing and
  takes the mick when you make contact, cut the track, get a lap deleted, pick
  up a penalty or lose a place. **Savage** is strong language with no mercy,
  F-words included.

  The roast always comes with the facts. You still hear how bad the damage is,
  how long a repair takes, what a cut cost, which penalty you got and what
  position you are now in. Flags, yellows, "box this lap", blue flags and every
  other call stay exactly as they were, and if you have said "keep quiet" the
  engineer goes back to clean language for anything that still gets through.
  Questions you ask on the radio get the same attitude when the setting is on.

- **The engineer tells you what a track-limits cut cost.** In a race, when the
  stewards charge you for a cut, the engineer says how much it was and where
  your total stands against the session's allowance: "Track limits — a quarter
  point. That's 2.25 of 5." Within a point of the drive-through it warns you
  that one more is a penalty. It's on the Essential radio setting, and it waits
  for a straight like other calls. Practice and qualifying are unchanged:
  there a cut deletes the lap, and the engineer already says so.

## 1.3.5 — 2026-10-08

### Added

- **Mature radio: the engineer can swear at you now.** A new setting on the
  Engineer tab, off by default. **Banter** gives you a bit of mild swearing and
  takes the mick when you make contact, cut the track, get a lap deleted, pick
  up a penalty or lose a place. **Savage** is strong language with no mercy,
  F-words included.

  The roast always comes with the facts. You still hear how bad the damage is,
  how long a repair takes, what a cut cost, which penalty you got and what
  position you are now in. Flags, yellows, "box this lap", blue flags and every
  other call stay exactly as they were, and if you have said "keep quiet" the
  engineer goes back to clean language for anything that still gets through.
  Questions you ask on the radio get the same attitude when the setting is on.

- **The engineer tells you what a track-limits cut cost.** In a race, when the
  stewards charge you for a cut, the engineer says how much it was and where
  your total stands against the session's allowance: "Track limits — a quarter
  point. That's 2.25 of 5." Within a point of the drive-through it warns you
  that one more is a penalty. It's on the Essential radio setting, and it waits
  for a straight like other calls. Practice and qualifying are unchanged:
  there a cut deletes the lap, and the engineer already says so.

## 1.3.5-beta.4 — 2026-10-07

### Added

- **Training overlays have a home of their own.** Switch the Training tab to
  Training mode and its overlays live there: their own list of widgets, their
  own layout (Edit training layout), and a line that says whether they are
  running right now. They only come up in practice and test days, in a window
  of their own, so a race never loads a line of them — and because practice is
  where they live, they are allowed to work harder than the race overlays do.

- **Three new training widgets**, all comparing you with the lap you are
  chasing:
  - **Trace** — your throttle, brake and steering drawn over the reference
    lap's, by distance, with its next braking zone coming up on the right.
  - **Corner Card** — a verdict as you leave each corner: the time it cost or
    gained, how much earlier or later you braked than the reference, and your
    minimum speed against its.
  - **Lap Strip** — your sectors against the reference, and every corner of the
    lap coloured by where you won or lost time.

- **Chase someone off the leaderboard.** The Training tab's Chase card picks
  the lap the ghost runs: **Auto** (the quickest board lap in your class that
  has a driven line), **Your best**, or any driver on the board you tap. When
  it can't — signed out, a damp or wet track, a lap that is no longer on the
  board — it says why and chases your own best instead.

### Changed

- **Ghost HUD is smooth.** The stop-start, flickery look wasn't the overlay
  being held back. It was placing itself from a number LMU only updates about
  seven times a second, so the view lurched forward each time it arrived. It
  now works out where you are on the road every frame and moves between
  updates, so it glides. The road is drawn properly over crests and dips,
  and the reference lap's braking points are painted on the road with a
  countdown — "BRAKE 63 m" — as you approach them.

### Fixed

- **Hypercar found no ghost lap.** The class name didn't match the one saved
  with your laps, so Ghost HUD said there was nothing to chase.
- **One failed lookup stopped the ghost for the session.** It retries now, and
  a new personal best becomes the ghost as soon as you set it.

Beta channel only. Ghost HUD has moved from the race overlays to the Training
tab — turn on Training mode to find it.

## 1.3.5-beta.3 — 2026-10-07
<!-- internal -->

### Fixed

- **The same build as 1.3.5-beta.2, signed.** beta.2 was built on a machine
  without the code-signing certificate and went out unsigned, so installs
  refused it as an update. Nothing in the app has changed; this is the Ghost
  HUD racing-line build again, signed and timestamped.

## 1.3.5-beta.2 — 2026-10-06

### Changed

- **Ghost HUD is a racing line on the road now, not a bar.** The first cut
  drew a fixed corridor with a marker that slid up and down it, and the
  verdict after driving it was fair: a delta bar stood on its end. One thing
  moved, in one direction, and a hairpin looked the same as a straight.

  It draws the road itself now, taken from the circuit the app has already
  learned, so it bends where the track bends. Your chosen lap’s line is
  painted along it the way a driving-aid line is in any racing game: green
  where that lap was on the power, amber where it was coasting, red where it
  was braking. A gate marks where the lap is on the clock right now, and the
  line you have just driven trails behind you.

  That makes the thing you actually want to know visible rather than
  calculable: where the quick lap got on the throttle before you did, which
  side of the road it took, and how much earlier it turned in. The braking
  point shows up as the line going red some way up the road, so you see it
  coming instead of being told about it afterwards.

  Nothing new is recorded for any of this — it is all in laps already on
  your disk. It needs a lap with a driven line, which every lap since the
  line shipped has, and it waits for the circuit to be learned before it can
  draw anything. Where it cannot, it says so instead of drawing half a road.

Beta channel only, as before.

## 1.3.5-beta.1 — 2026-10-06

### Added

- **Ghost HUD — chase a lap you have already set.** A corridor on screen with
  a line across the middle for your own car, and a gate that rises above it
  when the ghost is up the road and drops below it when the ghost is behind.
  You read the gap as a picture rather than a number, so where the ghost got
  more drive out of a corner shows up as the gate pulling away while you are
  still straightening the car. Signed seconds sit underneath.

  It records nothing. Every lap you have driven since August already has a
  trace saved beside it and none of them are ever deleted, so "chase my
  fastest" is a search through what is already there — it works on laps you
  drove weeks ago. It picks your fastest clean lap for the car class, circuit
  and surface you are on, and it keeps laps driven on different setups apart,
  so a reference set on another setup is never quietly offered against this
  one.

  Nothing shows until you cross the start/finish line: before that the lap
  clock has no honest zero and the gate would sit metres from the truth.

- **A Training mode that does something.** The Race / Training switch in the
  top bar has been there, greyed out, since it was drawn. It now opens a
  Training tab, and Ghost HUD is the first thing in it.

Both are **beta channel only**.

## 1.3.4 — 2026-10-06

### Added

- **Steering wheel on the Inputs overlay.** The white steering line has gone
  from the pedal trace. In its place there's a small GT wheel next to the
  pedal bars that turns with yours, using your car's real steering lock. The
  red ring shows how much lock you've got on, and the angle is written
  underneath. The overlay is a bit wider by default to make room. If you
  preferred the old line, add `?steer=trace` to the end of the Browser
  Source URL.
- **Compare TC, ABS and steering in Review.** When you compare two laps
  there's a new TC/ABS chart under throttle and brake, so you can see where
  each of you had the aids working and how much. The steering chart now
  shows the other lap as well, in degrees. As you move along the lap, the
  readout shows both drivers' TC, ABS and steering, with two small steering
  wheels showing how much lock each of you had at that point. This only works
  for laps driven on this version or newer. Older laps show "not recorded"
  for TC and ABS.
- **Reset position button for every overlay.** Each overlay on the Overlays
  screen now has a Reset position button. If one has ended up off screen
  after you unplugged a monitor or changed your resolution or display
  scaling, click it and that overlay moves to the middle of your main screen.
  Nothing else in your layout moves, and it works with the overlay switched
  off too.

### Fixed

- **TC and ABS on the Inputs overlay.** The yellow TC marks were actually
  your gear shifts (and the pit limiter), and ABS never showed up at all.
  Both now read the right data from the game. They show as lines rising from
  the bottom of the trace, yellow for TC and blue for ABS, and the higher the
  line, the harder the aid is working. The TC and ABS lights on the speedo
  use the same fix.
- **GT3 pit stops were coming out about twice as long as they should.** The
  strategy on the Team tab timed GT3 refuels as if the whole 120 L tank was
  being filled. A full Virtual Energy tank is only about 82 L, so a 70% fill
  showed about 55 s when it really takes about 28 s. Refuel times now come
  from real stops our drivers have made.
- **"Pit window open" when you've been lapped.** In multiclass races the
  engineer worked out your fuel window from the overall leader's laps. If the
  Hypercars had lapped you, it could tell you the window was open far too
  early. It now uses your own laps.

### Changed

- **Real pit lane times.** The Team tab strategy now uses each track's actual
  pit lane time where we have enough race stops recorded, instead of a flat
  25 s. So far that's Silverstone (24 s), COTA and Monza (28 s), Algarve
  (34 s), Road Atlanta and Le Mans (35 s), Long Beach (44 s) and Daytona
  (50 s). Other tracks stay at 25 s for now.
- **GT3 tyre changes take about 12 s, not 30 s.** That's measured from real
  stops and used in the Team tab strategy. Other classes stay at 30 s until
  we have enough data.
- **Updated strategy data.** The numbers now come from 13,199 laps and 3,629
  stops. The Team tab also tells you which parts of the pit time are
  measured and which are still estimates.

## 1.3.3 — 2026-10-03

<!-- internal -->

### Changed

- **Thursday league Season 2.** The Schedule tab now shows the new Thursday
  championship on SimGrid, so its races and sign-up link are for Season 2
  instead of the finished Season 1.

### Fixed

- **General stability and reliability fixes.**

## 1.3.2 — 2026-10-02

### Fixed

- **"Keep quiet" now means quiet.** Telling the engineer to keep quiet
  stopped the routine calls, but traffic warnings, blue flags and the green
  flag kept coming. Now only flags, penalties and "box this lap" get
  through until you say "talk to me". "Mute", "mute engineer", "shut up"
  and "stop the calls" work too. Before, some of these went to the
  free-form engineer, who said "copy" and then carried on talking.
- **No more talking through corners.** With "Only talk on straights" on,
  traffic warnings and blue flags still played mid-corner. They now wait
  until you're off the brakes with the wheel straight, and are dropped if
  that moment doesn't come in time. Flags and "box this lap" wait at most
  a second and a half, so you never miss them.

## 1.3.1 — 2026-10-02

### Fixed

- **Signing in on a VPN or proxy.** If your connection goes through a VPN or
  a proxy set up in Windows, or your antivirus checks secure connections,
  Apex could tell you that you were offline and refuse to sign you in, even
  though your browser worked fine. It now connects the same way your browser
  does, so signing in and the online features that use your account work on
  those connections too. If it still can't get through, the message now says
  why.

## 1.3.0 — 2026-10-02

A big update for the race engineer. It now talks you through qualifying and
practice, helps you save fuel, warns you about traffic and about rivals'
pit stops, and holds its messages while you're braking or cornering. It also
hears you faster and gets more of your questions right.

### Added

- **Qualifying calls.** After each flying lap the engineer gives you your
  time and where it puts you in class, and tells you when it's a personal
  best or provisional pole. It lets you know when someone takes pole or goes
  quicker than you, whether there's time for another lap as the clock runs
  down, and where you'll start when the session ends. Deleted laps are called
  too. Out laps, in laps and cool-down laps stay quiet.
- **Practice calls.** Personal bests and deleted laps.
- **Sector improvements.** On a push lap in qualifying or practice, the
  engineer can tell you when you've found time in a sector, or set the
  quickest sector in your class. Turn it on by setting **Radio calls** to
  Standard in the Engineer tab.
- **Fuel and energy saving.** Say "save one lap" (or two laps, or half a
  lap) and the engineer gives you a target per lap that makes your stint last
  that much longer. It works on whichever runs out first, fuel or virtual
  energy. After every lap it tells you what you used and how far off the
  target you were, and lets you know once the lap is saved. Ask "what's my
  target" to hear it again, or say "cancel target" to stop.
- **What a rival's pit stop means for you.** When the car directly ahead or
  behind you in class pits, the engineer tells you roughly where they'll come
  out compared to you, using the pit stop times it has seen in that race. If
  they come out somewhere unexpected, you'll hear that too. This replaces the
  old "car ahead has pitted" call and is part of the Standard setting.
- **Traffic calls in multiclass races.** A heads-up when a faster class is
  about to catch you, or when you're about to come up on slower cars, with
  roughly how many seconds away they are. It only calls a car when the gap is
  closing steadily, and never one that's already alongside you. Part of the
  Standard setting.
- **Radio commands.** Say "keep quiet" and the engineer only speaks up for
  urgent things like flags, penalties and when to box, until you say "talk to
  me" or the session changes. Say "repeat that" to hear the last message
  again.
- **More questions you can ask.** "What's my average", "gap to P10", "pace of
  P5", "gap between P5 and P6", "who's P3", "class leader's times", "what's
  my sector one", and "where do I start" during qualifying. These come
  straight from the timing, so the answer is instant and doesn't use one of
  your advanced questions.

### Changed

- **The engineer waits for a straight.** Routine messages now hold until
  you're on a straight instead of talking over a braking zone or a corner.
  Flags, penalties, blue flags and box calls still come through straight
  away. You can turn this off with **Only talk on straights** in the Engineer
  tab.
- **It hears you quicker.** Questions are now understood in about a second
  or less on most PCs, down from two or three. Speech recognition also runs
  at a lower priority, so it never takes processing power away from the
  game. If the sharper Better ears model is too slow on your PC, the engineer
  uses the standard one for that session and the Engineer tab tells you.
- **Cleaner averages.** Lap averages for you and your rivals now leave out
  pit laps, the opening lap and laps under caution, so a pit stop no longer
  makes everyone look slow.
- **Better answers to advanced questions.** The engineer now has the whole
  class timing sheet, the class leader, sector times and tyre temperatures
  for each corner to work from. It won't quote one car's numbers for another,
  reads lap times as minutes and seconds, and tells you when it doesn't know
  rather than guessing.

### Fixed

- **Questions could get "Say again?" every time** on PCs without Windows
  speech dictation. Anything that wasn't on the phrase list was thrown away
  before it could be heard properly. Those questions now get through.
- **"My average lap time" read out your last lap,** and "my five lap
  average" gave you the car ahead's. Both now give your own average.
- **"Gap ahead" could add a lap** for a car that was less than a lap in
  front.
- **Asking an advanced question without a subscription** now tells you so,
  instead of "No answer from the pit wall".
- **The first MFD button press after starting Apex didn't bring a faded MFD
  back.** It now comes back on the first press.

## 1.2.0 — 2026-09-30

A race log for every race you have driven, with a button that takes the
game's replay straight to each incident. Your teammate's tyres, damage and
fuel on your overlays while they drive. And the engineer now tells you who
brought out a yellow.

### Added

- **Race log.** A new **Race log** tab in the left-hand menu, under Review,
  lists every race Le Mans Ultimate has saved results for on this PC,
  including races from before you installed Apex. Open one to read it as a
  timeline, one line per event:
  - the start, and every lap with its time (personal and class bests
    marked, invalid laps greyed);
  - places gained and lost, in class and overall in a multiclass race, plus
    a small chart of your position lap by lap;
  - every contact and who it was with, called **light** or **heavy**;
  - damage, track-limits warnings, penalties, pit stops, driver swaps and
    the finish.

  Filter it to incidents only, or use **Copy as text** to paste it into
  Discord or a protest. Apex finds your car from your own lap times, so it
  follows the car through a team race's driver swaps. If it can't tell, it
  asks which car was yours once and remembers.
- **Replay any incident.** **Replay** on a contact opens the game's own
  replay of that race with the camera on your car, five seconds before it
  happened. Once a replay is open, **Previous** and **Next** step through the
  race's incidents one by one, and the keyboard works too: ↑ ↓ to move, Enter
  to replay, [ and ] for previous and next. Leave your session first; Apex
  never pulls you out of one. A long race's replay can take up to a minute to
  load, and every jump after that is instant. The game only keeps five
  replays per circuit, so older races tell you when theirs has gone.
- **A record even if the game crashes.** Apex also writes the race down
  while you drive, so the log has the flags (yellows, full course yellow,
  red) and your damage, and a race still has a log when the game crashes
  before saving its results.
- **Your teammate's tyres, damage and fuel.** While a teammate drives your
  car and you watch it, the Tyre Temps, Damage and Fuel widgets show their
  live numbers instead of dashes: temperatures, wear, pressures, damage, the
  booked pit stop and fuel. It comes from their app through the team relay,
  so you both need to be signed in, with the app running and the same team
  selected. A **RELAY · NAME** tag shows while the numbers are theirs. They
  run about a second behind, and if the relay goes quiet for more than a few
  seconds the widgets go back to dashes rather than show old numbers.
- **The engineer names the car behind a yellow.** "Yellow in sector two,
  Smith is stopped, about 400 metres up the road." It only names a car while
  the race is running under green, so a car sitting on the grid is never
  blamed. If no stopped car can be found in that sector, you get the sector
  on its own.
- **Standings: your average, coloured by its trend.** The last-5 average
  turns green when it came down (or held) on the lap just finished, and red
  when it went up. After a driver swap it starts again uncoloured.
- **The schedule on the web pit wall, and daily races without the game.**
  aio.apexandchillracing.co.uk now has the **Schedule** screen too: the
  league rounds and Le Mans Ultimate's daily races, with countdowns and the
  calendar view, in your own time zone. The daily races also no longer need
  the game running: the calendar refreshes itself every two hours, so the
  app and the website always have today's races. With the game open you
  still get the full detail (classes, race length, setup and tyre rules,
  circuit maps, and the weekly and special events). Reminder bells stay in
  the app.

### Changed

- **Damage is graded minor, major or critical,** the same scale as the
  in-car HUD, and the damage widget, the engineer and the race log all use
  it. The engineer now says "minor", "major" or "critical damage" instead of
  "light", "moderate" or "heavy", and calls a hit major from 15% rather than
  20%, which is where the widget already turned red.
- **Blue flags: a car lapping you is called that,** not "faster class
  behind". A faster class that is also a lap up still gets the faster-class
  call.
- **Laps you watch in a replay are no longer saved as laps you drove,** so
  they stay out of your lap history and uploads.

## 1.1.2 — 2026-09-28

Your league's Discord now hears about every personal best, with the reference
pace beside it; OBS overlays can hide themselves when you are not driving; and
the speedo follows the car you are watching from the garage.

### Added

- **Discord: every personal best, not just the records.** When a member of
  your community improves their time, the channel now says where it puts them
  on the leaderboard ("climbs from P7 to P4 of 12"), how much they found, and
  how far off the record they are. Five improvements in one session edit one
  message rather than posting five. Turn it on per channel with **Personal
  bests** in Settings ▸ Discord; members set to "Records only" are left out.
- **Discord: reference pace on every lap message.** Records and personal bests
  now show the same band and percentage as the Reference Pace widget, e.g.
  "Good · 101.3% of reference (+1.810s)", credited to Ohne Speed's LMU
  laptimes sheet. Dry laps at rated tracks only, as in the widget.
- **Auto hide for OBS overlays.** A new **Auto hide in OBS too** switch, next
  to "Auto show & hide" on the Dashboard, makes your OBS Browser Sources fade
  out on the sim's menus, garage and setup screens and between sessions, and
  fade back in when you're driving — the same rule the in-game overlays
  follow. It works without "Show in game", and sources already in OBS pick it
  up within a second. Off by default. To keep one source always visible
  (a standings board on a "starting soon" scene, say), add `?autohide=0` to
  its URL; `?autohide=1` hides that one source even with the switch off.

### Fixed

- **Speedo and pedal traces followed your parked car instead of the one on
  screen.** Watching a teammate's stint from the garage, with a car of your
  own sitting in the stall, the overlays read that parked car: a speedo at
  zero and flat traces under a car plainly lapping. They now follow the
  camera car whenever your own is in the garage stall. The moment you roll
  out, the camera is on you and nothing changes on the driving side.

## 1.1.1 — 2026-09-23

Pace scoring at Long Beach and Road Atlanta, your session average against the
reference, and overlays that recover from a freeze on their own.

### Fixed

- **Long Beach and Road Atlanta now get a pace score.** 1.1.0 shipped both
  circuits before Ohne Speed's sheet had times for them, so pace scoring
  said so and stayed blank. The sheet has now been updated (2026-09-22) with
  every class at both tracks, and this release carries those times. Laps you
  have already driven there are scored too.

- **Frozen overlays now bring themselves back — no more Stop/Start.** A
  tester's overlays froze in a race on 1.1.0, some for good until Stop/Start
  was pressed. The stall log they sent says the app itself was fine, so
  the freeze was in the in-game overlay window's own drawing, which nothing was
  watching. The overlay window now checks in once a second to say it is still
  drawing. If it goes quiet for ten seconds while the game is sending data, the
  app reloads it, and if that does not hold it rebuilds the window, which is
  exactly what Stop/Start was doing. The same happens straight away if the
  overlay's renderer crashes or the graphics process restarts. Windows can also
  no longer decide the overlay is hidden behind the game and stop it drawing.
  Every one of these is written to `stalls.log`, so the next log says which
  one it was.

### Added

- **Your session average against the reference pace.** A driver asked for
  this. Review now shows, under a session's report, your average clean lap as
  a percentage of Ohne Speed's reference, with its band. It sits on the same
  OK → Alien bar the Dashboard's Pace rank card uses, with your best lap on
  the bar as a ringed dot. The gap between the two dots is how consistent your
  pace was over the session. Each stint also shows its own average against the
  reference (*vs ref*), so you can see whether the pace held or faded. Wet
  sessions are not scored, because the reference times are dry laps.

- **A Refresh overlays button — and a binding for it.** Overlays → In-game has
  a *Refresh overlays* button that rebuilds the in-game overlay without
  stopping the server, so your feed, layout and everything else stay as they
  were. It is also in the bindings list as *Refresh overlays*, for a key, a
  Stream Deck or a button box. No key is set by default, so it can't clash
  with one of the game's.

- **The freeze log now covers the overlay window too.** Until now `stalls.log`
  could only see the app itself, which is why a driver whose overlays froze
  could send a clean log. It now also records, from the overlay window: when
  one widget took too long and which one it was; when data kept arriving but
  nothing was being drawn; and when data stopped arriving. It also writes down
  which graphics card and driver the overlay ran on, and what the graphics
  process was doing when anything went wrong.

## 1.1.0 — 2026-09-22

Two new circuits: Long Beach and Road Atlanta (US Track Pass 2, 2026-09-22).

### Added

- **Long Beach and Road Atlanta are in the app.** Both ship with a bundled
  track map (learned from real laps on patch day) so the map, radar lines and
  the Review plan draw from your first session. Both circuits are in
  the Fuel tab and the fuel planner widget with estimated lap times until the
  first measured stints land, and both are wired to Ohne Speed's reference
  sheet — which lists them but has no times yet, so pace scoring says so
  rather than guessing. The leaderboard, setups and Discord records need no
  wiring: they key off the track the game reports, and Long Beach already
  resolved itself on the first upload.

## 1.0.3 — 2026-09-19

The league's Discord called strangers "your driver". Not any more.

### Fixed

- **Race results named the wrong driver as yours.** The app took the car the
  camera was on as the one you were driving — fine on track, wrong the moment
  you finished and sat watching someone else. Four of today's uploads named the
  driver a member happened to be spectating, and the channel announced George
  Barr and William Andre as ours. The results upload now reads the car you are
  actually in, and if you are only watching it names nobody.

- **"Finished Normally" is gone from the result card.** That is the service's
  wording for an ordinary finish. A retirement or a disqualification still
  says so.

## 1.0.2 — 2026-09-19

The freeze is gone. It had been in every stall log for a month, and it was us,
not the game. Also the partner Approve button, which did nothing at all.

### Fixed

- **The stall, found and fixed.** The freeze that has been in every stall log
  since the start of the month — overlays, the pit wall feed and the app's own
  buttons all stopping for anything from a quarter of a second to two seconds
  at a time, in every race — was the app asking Windows where Steam is
  installed. It did that by running the `reg` command, and it ran it every time
  the MFD rebuilt its rows, waiting for the answer on the thread that draws
  everything. Where Steam lives does not change while you are racing, so the
  answer is now read once, in the background, and remembered. Thirteen stall
  profiles from one race today all ended in the same place; none should now.

- **Approving a partner application did nothing.** Admin → Referrals →
  Approve (and Decline, and Link on a code) asked for the code through the
  browser's own `prompt()` box, which Electron does not have: the click threw
  under the surface, no dialog opened, nothing was sent, and the application
  just sat there pending. All three now ask through the app's own dialog, with
  the applicant's suggested code prefilled, and Enter or Escape do what you
  would expect. The first real application had to be approved by hand because
  of this.

## 1.0.1 — 2026-09-18

The first day of 1.0 with a league on it. The Discord side had been built but
never switched on, and the race results it would have posted were not yours.
Both fixed. And the partner application form, which was cut as a beta ten
minutes before 1.0 and so never reached anybody, is in this one.

### Added

- **Ask to become a partner, from inside the app.** Anyone without a partner
  code now has a **Become a partner** card in Settings → Account: stream, run a
  league or have an audience anywhere, and you can put your hand up for a code
  of your own. Until now the only way to get one was to know to ask — the card
  that shows a partner their link is hidden for everybody else, so the whole
  thing was invisible to exactly the people it is for.

  The form says up front what this is: the 10% goes to *your* audience, and
  there is no commission or payout to you. It is something worth having to put
  on a stream, not an earner. Better said before you apply than discovered a
  month after you have promoted it.

  You can have one application open at a time, and if we turn one down you will
  see why, in our own words, and when you can try again.

- **Approving one is a single click, and it emails them.** League staff get an
  **Applications** queue at the top of Admin → Referrals — who applied, where
  they would use it, whether they subscribe themselves, and what they asked for.
  Approve issues the code, links it to their account so their link and their
  numbers appear in their own Settings, closes the application and emails them
  their code and their stream overlay. Declining emails nobody; the reason you
  type is shown to them in the app instead.

  The state of that email sits on the row — *emailed*, *email queued* or
  *EMAIL FAILED* — because an approved partner who was never told is the one
  failure this could otherwise hide.

### Fixed

- **Your league's Discord channel now receives messages.** The part of the
  system that posts them was never switched on for 1.0 — every record and race
  result was recorded, and nothing went out. It runs every minute now. What to
  expect: a lap posts only when it beats the board's leader **and** the board
  already has three other drivers on it (a record on an empty board is not
  news; the number is yours to change on the channel), and a race result
  arrives about ten minutes after the first of your drivers' apps sees it, with
  your drivers' positions listed.

- **Race results are yours, not the platform's.** The app was uploading
  whatever had finished last on the game's servers, whether you had been in it
  or not — the first message in a league's channel would have been a podium of
  strangers. A race is now recorded only when you are found in its
  classification, and you are found even when the results service shows your
  name with a `#1234` tag on the end. The app also used to go looking for
  results a minute after launch, before it knew your name; it waits now.

- **The pictures in our emails.** Every email sent since the sequences were
  switched on had a broken logo. The file was never published to the site;
  it is now.

## 1.0.0 — 2026-09-17

Apex AIO System 1.0. The app has a new name, and three things it could not do
before: it knows when you are racing, it can tell your league when you take a
record, and it can hand someone a discount on your behalf.

Everything below has been running on the beta channel this week. If you have
been testing, you have seen most of it — this is the same software, with a
version number that means we are happy for everybody to have it.

### Added

- **Schedule — what Le Mans Ultimate is running, and when.**

  Open the **Schedule** tab and it now has two calendars behind one switch.
  *Daily races* is the game's own: the three tiers, the solo weekly and the team
  specials. *Apex & Chill* is the league's Thursday and Saturday championships,
  which you still sign up for on SimGrid.

  On **Next up** you get a card per tier — Beginner, Intermediate, Advanced —
  counting down to the next race in each, with the circuit drawn beside it, the
  classes running, the race length, tyre sets and whether the setup is fixed.
  Underneath is the rest of the rotation, because the three events in a tier
  take turns. Entries open thirty minutes before a start and the card turns
  green and says so; you cannot join before that.

  On **Calendar** you get a month. Each square shows the weekly and special
  events on that day and how many races run; click one and its timetable opens
  underneath, every event listed once with its start times beneath it. It fills
  in the week the game has published — further ahead the times would be right
  and the circuits would be guesswork, so those days are left empty and the tab
  says why.

  Every time is in **your** time zone, named at the top so you can be sure of
  it, with a switch to UTC for when you are comparing against something posted
  in Discord.

  It reads the game's own service, so there is nothing to keep up to date each
  week. Le Mans Ultimate has to have been running at least once; after that the
  calendar is saved and is there with the game shut, marked as a saved copy.

- **A bell on the race you actually want.**

  Every race on that tab has a bell. Turn one on and you are told **five
  minutes** before the start, then **two**, then **one** — and the last one is
  the one that gets you out of the menus.

  Three switches at the top of the tab decide how it reaches you, and they are
  worth setting deliberately:

  *On the overlay* puts it on the race control widget, beside the flags. This is
  the one that matters, because it works when you are already in the sim. It
  never covers a flag, a limiter warning or the start lights — it waits until
  the banner has nothing of its own to say.

  *Announce out loud* has the race engineer say it. With Le Mans Ultimate in
  the foreground, Windows holds its own notifications back, so this is the only
  channel that reliably gets through.

  *Entries opening* adds a fourth reminder half an hour out, when the lobby
  actually opens.

  The reminder lives in the app rather than in the window, so you can close the
  control panel and it still keeps its promise. The app itself does need to be
  running.

- **Records and race results, posted into Discord.**

  **Settings → Discord.** Two ways in, and most people only need the second.

  Join your league's community with the code they share, and your records go to
  their channel. Or paste a Discord webhook of your own and post to your own
  server, with no community and no roster anywhere.

  What a community is allowed to say about you is **your** choice and not the
  admin's — records only, everything, or nothing. Joining a channel puts your
  name in somebody else's Discord, so that decision stays with you.

  It is deliberately quiet. Only a lap that actually takes a board record is
  ever posted — a personal best that beats nobody is not news. A lap that earns
  two records is one message, not two, and improving your own record again in
  the same session edits the message already there rather than posting another.
  A league channel can also hear about records set by drivers outside it on the
  boards that league races, which is how you find out someone has taken one of
  yours.

  Race results go the same way: finish an official daily, weekly or special
  event and the classification appears in the channel — the podium, how many
  were classified, and your own people picked out of it, including drivers who
  have never used this app. One message per race, however many of you were in
  it, held for ten minutes so everybody's app has had a chance to report the
  same race.

- **Someone's code takes 10% off, for as long as you subscribe.**

  If a streamer or a league admin sent you here, they were given a code. Type it
  on the subscribe screen and every month costs 10% less for as long as you keep
  the subscription. It goes in the same box that has always taken league access
  codes — you were handed "a code" and should not have to know which kind it is.
  The screen tells you whose code it was and what it saved you before you commit
  to anything.

  If you were issued a code of your own, your link and how it is doing are in
  **Settings → Account**: how many people opened it, how many used it, how many
  subscribed. Never who they were. There is a stream overlay there too — a
  Browser Source you can add to OBS showing your code on a transparent
  background, in four styles, with a Preview button that opens exactly what OBS
  will draw. It is served from the website, so it keeps working on a day you are
  streaming something else with Apex closed.

- **The Get started list covers the new tabs.** The checklist on the Dashboard
  has a row each for the Schedule tab and for Discord, and a guided walkthrough
  behind both. They walk the real page with it live underneath, and tick once
  you have been round them.

### Changed

- **The app is called Apex AIO System.** The Apex & Chill mark is gone from the
  product — sign-in, dashboard, the web pit wall, the corner mark on the
  broadcast overlay, the in-game edit toolbar, the Windows icons and the
  installer all carry the new lockup.

  The **Apex & Chill Racing League keeps its own identity**: its website, and
  every mention of the league inside the app, are untouched. The league did not
  rename; the product did. Overlay colours are unchanged, so nothing a widget
  draws has shifted.

- **The Schedule tab uses the whole window**, instead of a reading-width column
  with a third of a wide monitor empty either side.

- **Scrollbars match the rest of the app** wherever the panel scrolls, rather
  than the bright grey Windows default sitting on a near-black page.

- **The subscribe screen's code box** now says "Referral or league code". It
  takes both and works out which you typed.

## 0.99.12-beta.14 — 2026-09-17

### Added

- **Ask to become a partner, from inside the app.** Anyone without a partner
  code now has a **Become a partner** card in Settings → Account: stream, run a
  league or have an audience anywhere, and you can put your hand up for a code
  of your own. Until now the only way to get one was to know to ask — the card
  that shows a partner their link is hidden for everybody else, so the whole
  thing was invisible to exactly the people it is for.

  The form says up front what this is: the 10% goes to *your* audience, and
  there is no commission or payout to you. It is something worth having to put
  on a stream, not an earner. Better said before you apply than discovered a
  month after you have promoted it.

  You can have one application open at a time, and if we turn one down you will
  see why, in our own words, and when you can try again.

- **Approving one is a single click, and it emails them.** League staff get an
  **Applications** queue at the top of Admin → Referrals — who applied, where
  they would use it, whether they subscribe themselves, and what they asked for.
  Approve issues the code, links it to their account so their link and their
  numbers appear in their own Settings, closes the application and emails them
  their code and their stream overlay. Declining emails nobody; the reason you
  type is shown to them in the app instead.

  The state of that email sits on the row — *emailed*, *email queued* or
  *EMAIL FAILED* — because an approved partner who was never told is the one
  failure this could otherwise hide.

## 0.99.11 — 2026-09-16
<!-- internal -->

### Added

- **Admin: a Usage pane that says what the app is actually used for.** The
  panel could already show that someone opened the app and that they drove, and
  nothing at all in between — "is anyone using the Review tab?" and "which
  overlays are worth the maintenance?" had no answer, so every roadmap decision
  was a guess. Admin → **Usage** answers them: laps driven all-time, this week
  and per day; every section with distinct drivers today / 7d / 30d, minutes on
  screen and a share of the active fleet; every action a driver can take; and
  every overlay measured three ways — switched on, loaded by an OBS browser
  source, and hours carried by the in-game layer.

  Each table starts from what the app **can** do and then fills in what arrived,
  so a section nobody opened, an action nobody performed and an overlay nobody
  switched on all get a row reading zero, and each footer names how many there
  are. A pane assembled the other way round can only ever show you the features
  people found.

  What the app sends is a **daily count per feature** and nothing else — no
  times, no order, no arguments. Counters are monotonic and the whole day is
  re-offered each heartbeat, so a dropped upload, a crash or a second PC can
  never double-count and can never go backwards. No report shows one driver's
  activity; there is no RPC that could. Both new tables cascade from the account,
  so erasure is unchanged. Needs `supabase/migrations/0022_feature_analytics.sql`
  applied.

- **The changelog can mark a release internal.** An `<!-- internal -->` line
  under a version heading keeps the entry in the repo and on the GitHub release
  page — where the record belongs — while suppressing the What's New panel for
  it. A release with nothing in it for drivers should not interrupt them, and
  this release is the first one. (This entry is marked, which is why you are
  reading it here and not in the app.)

## 0.99.10 — 2026-09-15

### Added

- **The leaderboards know the difference between a dry lap and a wet one.**
  Every board is now three: **Dry**, **Damp** and **Wet**, and a lap is filed by
  how wet the circuit actually was when it was driven — the wettest point on it,
  at any moment during the lap, so a shower that arrives at half distance counts
  even if the track has dried by the line. The Damp board is the one in the
  middle on purpose: a dry racing line with standing water either side of it is
  neither of the other two, and the times prove it.

  Before this, a wet lap never reached the board at all. Your entry only moved
  when a lap **beat** it, and a wet lap is slower, so a soaked afternoon left
  nothing behind however well you drove it. Now it has its own board, its own
  P1, and its own gaps. The chips appear on a track only once there are laps on
  those surfaces, so a circuit nobody has driven in the rain looks exactly as it
  did.

  Two things the wet boards deliberately do not do. They are not scored against
  the reference times, because those are all dry laps and the percentage would
  be measuring the weather rather than the driver. And **Compare** stays on the
  dry board, because the app keeps one driving trace per driver per circuit —
  the wet rows show times and gaps, not telemetry.

- **The Fuel tab plans on measured pit stops.** The refuelling rate it used was
  an estimate — and it was about 60% too fast. Every clean fuel-only race stop
  the league has driven has now been measured: 1.54 L/s for LMGT3 across six
  circuits, 1.59 L/s for LMP2 across four. A full energy fill takes 77 seconds,
  not the 49 the old figure claimed, and over a four-hour race that is a lap.
  Every number in the pit box now says where it came from — measured from the
  shared data, typed in by you, or still an estimate and why.

- **The pit wall says what a stop costs, not just that you need one.** The Team
  tab's plan to the flag prices every stop still to come — the lane, the fuel
  going in, the tyres if they are due — shows the time you have left to spend
  standing still, and puts a number of seconds on what dropping a stop would be
  worth. The fuel plan itself is untouched by any of it.

- **The race planner behind both.** How many stops, on which laps, and what each
  one costs, including the part most people miss: a full tank is slower than an
  empty one, so an extra stop sometimes pays for itself. Where the data cannot
  support a judgement it says so rather than guessing.

### Changed

- Laps set in the rain no longer drag your pace percentages down. The Pace card
  and "your week" both grade laps against reference times that are dry, so a wet
  lap now says which surface it was set on instead of being marked against a
  benchmark nobody set in those conditions.

- Board laps from before this release stay on the dry board and are marked
  **WET?** where they were set in the wet. Those laps recorded only *that* the
  circuit was wet, never how wet, so there is no honest way to say which of the
  three boards they belong on — the mark says as much rather than guessing.

- Fuel-save and push targets are not offered. They depend on how much lap time a
  deliberate lift costs, and nobody in the shared data lifts on purpose, so there
  is nothing to measure it against. The app says that instead of inventing it.

## 0.99.9 — 2026-09-14

### Changed

- **The two lines on the map are weighted, not patterned.** Yours is the wider
  of the two and the other driver's is finer, and once you are zoomed into a
  corner each carries a thread of its own colour — cyan, violet — down the
  middle, so two laps driven half a metre apart still read as two lines rather
  than as one. The dashes are gone: a dash always costs a line some of the
  pedal colour it is drawn to show, and weight does the same job for nothing.
  **D | E | F** beside the tick boxes tries three ways of splitting the two
  weights; say which reads best on a real lap and the other two come out.

## 0.99.8 — 2026-09-14

### Added

- **Tick boxes for whose line is on the map.** Beside *Pace | Inputs*, a box
  each for your line and theirs, in their own colours: take either off when
  the two run together and you want to read one of them. Nothing is unloaded
  — the charts, the delta, the readout and the braking strip still have both
  laps — and the last box on stays on.

### Changed

- **The two lines on the Review map read as two lines.** The comparison lap
  was drawn dashed to tell it from yours — but the dashes were a dark stroke
  laid *over* the pedal colours, and each line's outline was painted over the
  other line's colours wherever they ran together, which whole-lap is
  everywhere. Now the dashes carry the pedal colours themselves, every
  outline goes down before any colour does, and whole-lap — where two lines a
  car's width apart are the same line on the screen — they share one dark
  casing instead of fighting each other with a cyan and a violet one. A pedal
  that flickers for a few metres is no longer painted as specks the width of
  the road, so what you see at a glance is zones: braking here, back on it
  there.

- **The map is dragged, not re-framed.** Grabbing the road used to re-fit the
  view to a new stretch of it on every mouse move: the picture rescaled and
  re-centred continuously, only movement along the road's direction did
  anything, and each frame re-projected the whole circuit. Now the plan is
  held still and the picture slides — the piece of road under the pointer
  stays under the pointer, in both directions, at one frame per screen
  refresh — and the map re-frames once, when you let go. The wheel zooms
  about the road under the pointer too, by as much as the notch you turned,
  instead of always about the middle of the window.


## 0.99.7 — 2026-09-14

### Added

- **Compare your lap with anyone on the leaderboard.** The Review tab could
  lay one of your own laps under another and show where the time went. Now
  the lap underneath can be anyone's on the league board. The leaderboard for
  the session's circuit and class sits on the session screen under the
  report — every driver's best, with a *vs* button on each row that has
  telemetry. Press it and that driver is **pinned to the circuit**: every
  session and every lap you open at that track is laid over theirs, across
  sessions and across restarts, until you unpin them or pin someone else. A
  strip at the top of the session says who you are comparing against from
  wherever you are on the sheet. Open a lap and their speed, throttle and
  brake run dashed under yours, with the running delta between the two, the
  micro-sectors saying which stretch of road cost you, and both driven lines
  on the map. The car they set it in is named beside the time, because
  between two drivers that matters in a way it never did between two of your
  own laps.

  The Leaderboard tab gets there from the other side: a **Compare** button on
  every row that has telemetry opens Review with your best clean lap at that
  circuit laid over theirs, and pins them. If you have no clean traced lap
  there yet, it says so under the board instead of opening an empty page.

  Board laps set before Apex recorded the driven line are still offered — the
  charts, delta and micro-sectors are all real — but marked *no line*, and the
  map shows only the line it has. Nothing new is collected: every board lap's
  trace has been uploaded since August, and anyone signed in could already
  read them.

- **Where each of you braked, on the map.** The map's line is coloured by the
  pedals along the road — red where the brake is on, deepening with pressure,
  green on the throttle, grey coasting — for both laps. Yours is solid with a
  cyan edge; theirs is dashed with a violet edge, the way the charts already
  draw the comparison lap. A bar across each line marks where that lap first
  touched the brake for a corner, and zoomed in each bar says whose it is —
  so two bars a few metres apart on the road is the answer to "who brakes
  later here". The readout puts a number on it when you are in a braking zone
  (*you 6 m later*), and a strip under the map lists every braking zone on the
  lap with the same figure; click one and the charts and map go there. *Pace*
  colouring — one colour per lap, the quicker green — is a switch beside the
  zoom. Both need a lap with the driven line, which is anything driven on
  0.99.2 or later; the legend under the map says plainly when only one line is
  there.

### Changed

- **The lap view is a cockpit.** Open a lap and it takes the whole window and
  nothing in it scrolls: the channels stacked tall on the left, the circuit
  large on the right with the cursor readout under it — the delta leading, in
  figures you can read from the chair — and one command row across the top
  with the lap, its sectors, who it is against and the zoom. The
  micro-sectors are a ribbon fused to the charts' distance axis, one block
  per stretch of road all the way round, tinted by where the time went;
  zoomed in, the ribbon is the minimap. *Change* slides the leaderboard in
  over the map and the charts stay exactly where they are. The map is always
  large now, so the Big map switch is gone. The tab uses the width it is given
  instead of stopping at 1520 px, and on a wide screen the session page puts
  the leaderboard beside the lap-time charts rather than above them.

- **The driven line is drawn to be followed.** On the map the line you drove
  — and the one you are comparing against — is heavier, with a dark outline
  under it, so it reads on a pale stretch of road as well as a dark one and at
  every zoom. With two laps on the map the road itself steps back a little;
  the lines are what you are there to see. The road is still drawn at its real
  width, so where the line sits inside it — on the kerb, in the middle, a
  car's width off the apex — still means what it says.

## 0.99.6 — 2026-09-12

### Fixed

- **The standings tower fits its OBS source.** Added to OBS as its own Browser
  Source, the tower ignored the size you gave the source and drew 474 pixels
  wide no matter what — the same width it has on the all-in-one page, where it
  is one column of a fixed 1920×1080 layout. A 900-wide source just showed
  empty space beside it. And 474 was never enough for the row it draws: the
  class tag, brand badge and rating pair take about 82 of those pixels before
  the name starts, so with a full set of columns the driver names were the
  thing that got cut down to "…".

  The tower now fills whatever width the Browser Source is set to, exactly as
  dragging its side edge does in game: the numeric columns keep their widths
  and every extra pixel goes to the driver names. A source narrower than the
  old fixed width looks the same as before, so nothing already on a stream
  changes except to gain room. The Standings card in the control panel now
  shows a recommended source size (580 × 800) next to its URL, as the Speedo
  Cluster's already did.

## 0.99.5 — 2026-09-10

### Fixed

- **The pit wall fits a phone.** Crew watching the board on
  aio.apexandchillracing.co.uk were losing the right-hand half of it, and the
  Board button opened a menu that landed off the side of the screen entirely.
  Three things were wrong and all three are fixed.

  The timing sheet is fourteen columns and needs about 770 pixels. In a phone's
  340 it was simply cropped — and what fell off the right was Gap, Int and
  vs Me, the three columns the sheet exists to show. It now *sheds* columns as
  its box narrows, least-read first: the overall position goes before the
  reference lap times, and those go before the pit detail; class position, car
  number, driver, last lap and the gap to the class leader never go. Every
  window from a 320px phone to a 4K monitor now shows a sheet that fits, and a
  full-width sheet on a desktop keeps all fourteen — it tightens the columns
  before it drops any.

  The Board menu is measured when it opens and pushed back inside the window,
  so it no longer matters where the header strip has wrapped its button to, and
  it can never be taller than the room under it.

  And the page scrolls the way a web page should. The desktop panel locks
  itself to the window and scrolls one panel inside it, which in a browser
  parks the bottom of the board underneath the phone's own toolbar with no way
  to reach it. Below tablet width the web build scrolls the document instead,
  so the URL bar collapses out of the way and the last widget is reachable.

  Smaller things in the same sweep: the circuit name and race state keep a
  readable width instead of being squeezed to nothing by the buttons beside
  them, the forecast wraps onto a second line rather than hiding half of itself
  behind a sideways scroll, lap times stay inside their tiles in a narrow
  widget, the invite code wraps instead of running off the edge, and the
  walkthrough's text now visibly continues under its footer instead of looking
  like it stops mid-sentence.

## 0.99.4 — 2026-09-08

### Changed

- **Apex now updates itself from its own downloads page.** Installers have moved
  to a repository of their own —
  [apex-aio-releases](https://github.com/Lilybankai/apex-aio-releases) — and
  this build is the one that knows to look there. The Releases link in What's
  new and the download link you send team-mates both point at it now.

  Nothing to do, and nothing changes about how updates arrive: the app still
  checks on its own, still tells you when there is something new, and still
  installs it when you say so. Updates will keep being published to the old
  address as well for a while, so a copy that has not been opened in a month
  still finds its way across.

## 0.99.3 — 2026-09-08

### Changed

- **The two racing lines are green and red now, and green is the quicker one.**
  Cyan against violet was two cool colours a few pixels apart on a road about
  as wide as both of them, and at whole-lap scale they read as a single thick
  line. Which rather defeated the point of drawing them in plan in the first
  place.

  So the colours mean **pace** instead of identity: the quicker of the two laps
  is green and the slower is red, whichever of them is yours. Both cars on the
  map carry the same colour as their line, the pill at the top naming the other
  lap wears its colour too, and the sentence under the map spells out which one
  is yours. With nothing to compare against there is no faster lap to name, so
  a single lap stays cyan and the map claims nothing.

  It is also the colour language the rest of the screen already speaks: the
  delta band and the micro-sector chips have always been green for gained and
  red for lost.

- **Drag the map to move along the lap.** Once you are zoomed into a corner,
  grab the road and pull — the map slides up or down the circuit and the charts
  come with you, so you can walk a whole sequence of corners without going back
  out to the whole lap and picking the next one. The pointer turns into a hand
  when there is somewhere to drag to.

  It slides along the lap rather than freely in two directions, and that is
  deliberate: everything on this screen is framed on one stretch of road, and a
  map that could be dragged off sideways would be showing you a corner the
  charts beside it were not.

### Fixed

- **The comparison pill was blaming the wrong lap.** With lap 7 at 1:59.737
  loaded under a 2:01.778, the pill read "Lap 7 · 1:59.737 · 2.041 s slower" —
  about the lap that was two seconds *faster*. The gap has always belonged to
  the lap you are studying; it just never said whose it was. It now reads "you
  were 2.041 s slower".

## 0.99.2 — 2026-09-08

### Added

- **Review — a new tab, and every session you have ever driven is already in
  it.** Apex has been writing a file for every lap since the day you installed
  it. Until now nothing read them back. This tab does, and it needs no account,
  uploads nothing and throws nothing away: sessions down the left, and on the
  right the one you picked.

  The report is the top of the page rather than a dialog you have to go and
  open. Your best lap and the three best sectors that make up your optimal lap;
  the time left on the table between them; your average; how consistent you
  were; how much of it was clean and *what* the rest was lost to — "2 laps lost
  to track limits", not just a percentage. Consistency leads with the real
  number, **±0.31 s**, the spread of your clean laps, with the percentage only
  filling the bar behind it: a spread in seconds is something you can go and
  fix, a score is something you can only feel.

  Underneath: every lap of the session as a chart with the stints marked and
  your best ruled across it, your best at this circuit over the last 30 days,
  and tyre wear lap by lap — one line per corner, with the set changes marked,
  so a set going off is a shape rather than a number you had to remember from
  four laps ago. Then a card per stint holding the full sheet — sectors, lap,
  gap to your best, fuel, energy, tyre temperatures and wear — beside the four
  corners as the stint left them.

- **Open a lap and study it.** Any lap with telemetry behind it opens into its
  own view: speed, throttle and brake together, gear and steering, all drawn
  against **distance** round the circuit rather than against time — which is
  what makes two laps line up at the same corner instead of drifting apart.
  Move the mouse across and one cursor crosses every chart at once, reading out
  distance, time, speed, both pedals, gear, steering and G at that exact point,
  while the car moves round the circuit beside them. Amber and violet ticks
  under the pedals show where traction control and ABS stepped in. V-max is
  there too, which nothing in Apex could tell you before.

- **Put one lap on top of another.** Pick any other lap of the session and it
  is laid underneath yours, dashed, in each channel's own colour. A delta band
  runs across the top — captioned *slower above, faster below*, so there is
  nothing to work out — filled green where you were up and red where you were
  down. Under the charts, one chip per stretch of road of about 500 m carries
  what that stretch cost or gained. That is the difference between "I was seven
  tenths slower" and "I was 0.18 s slower into turn 3", and it is what the tab
  is for. The **vs** button on any row of the lap sheet makes that lap the
  reference for the whole session.

- **The circuit, seen from directly above.** The map is drawn in plan and to
  scale, both axes the same, so a metre is a metre whichever way the road is
  pointing — which is what lets you lay two racing lines beside each other and
  believe the gap between them. Cyan is the line you drove and violet the lap
  you are comparing with, each carrying its own car at the point of road you
  are reading. The road is shaded by its elevation, pale for the high ground,
  so Spa's climb and COTA's turn 1 are on the screen without anything being
  tilted at you. A scale bar in the corner says how far apart those two lines
  actually were.

  Click any part of the road and the map frames that corner — the box is fitted
  to the stretch you asked for, so a hairpin fills the panel — and the charts
  follow you there. So does clicking a chip, scrolling on either of them, or
  the + and − buttons; dragging the charts sideways pans. Zoomed in, the speed
  and steering axes rescale to the stretch in front of you, and a small outline
  of the whole circuit appears on the map with your position on it, so a corner
  filling the screen is still a corner you can place. **Big map** draws it full
  width under the charts, which is the view to lean into.

  Laps you drove before 7 September show the car on the centreline: Apex only
  started recording the line you actually took then, and a lap that was never
  placed on the circuit cannot be placed afterwards. Everything driven since
  draws the real line.

- **Everything you have ever driven**, across the top of the tab: laps,
  distance, hours at the wheel, circuits, cars, sessions, and the circuit and
  car you have done the most laps in. Counted from your own lap files, so it
  was already true before this update shipped.

- **The tab shows you round itself.** The first time you open Review you get a
  short walkthrough — the report, and what optimal and untapped actually mean;
  the lap sheet's colours; comparing two laps; and the map. **How it works**
  beside Refresh brings it back any time. There is a Review section in the full
  guided tour as well, and a row on the Get started checklist, so it is not a
  tab you have to discover by clicking it.

### Changed

- **The weather panel says what it is showing you.** The block at the top of
  the weather widget names its three readings instead of running them together:
  **air temp**, **condition** and **precipitation**, each on its own line with
  its value beside it. Condition still leads — it is the one that changes what
  tyres you are on — and still carries the arrow telling you whether the track
  is drying or getting wetter. Precipitation is new as a reading of its own,
  and answers a different question from the other two: condition is how wet the
  track already *is*, precipitation is what is falling on it *now*. An overcast
  sky that is not raining now says so. The track temperature keeps the large
  number and gains its own caption underneath.

- **The forecast shows you the sky, not just a number.** Each step of the
  forecast strip — START, 25%, halfway and so on — carries the sky it is
  forecasting: sun, sun behind cloud, cloud, light rain, rain, or a storm, in
  colour. The sun is yellow, rain is blue, a storm keeps its amber bolt, and
  cloud comes in two weights so a fair-weather cloud is lighter than one with
  rain in it. A glance across the strip separates the dry part of the session
  from the wet part before you have resolved a single shape.

  This is information the app was already being told and was not showing you.
  Le Mans Ultimate sends a sky with every step of its forecast; until now the
  strip only had room for a temperature and a rain percentage, so the one line
  that said what the weather was actually *doing* described this minute only.

### Fixed

- **The freeze hunt, with an instrument that can finally see.** The overlays
  have been hitching for a fortnight and every log came back saying the same
  thing: nothing ran. That was the log's fault, not the freeze's. The watcher
  could only see work started by a timer, and almost nothing in this app is
  still on a timer by the time it does the work — so a block that held the
  thread for two seconds left no trace at all.

  This build profiles the main process continuously — one sample every
  millisecond — and when a freeze happens it writes down the code that was
  actually running, however that code got there. Each stall line now also says
  whether the app was *busy* or simply *stopped*: two opposite explanations
  that until now produced an identical line. A long freeze leaves a profile
  file beside the log that opens in a browser's developer tools and can be read
  frame by frame.

  It has already moved the answer on: read back against the moment each freeze
  *began* rather than the moment it ended, every one of them lands on an exact
  ten-second beat. The 130 seconds we had been chasing is only how often one
  grows long enough to cross the threshold and be written down. Much smaller
  haystack. Nothing about driving changes — but if you are one of the drivers
  seeing the hitches, next time send the whole app folder rather than
  stalls.log on its own.

- **The Review tab's scrollbars** are the panel's own, instead of the grey
  Windows default sitting next to a column of lap times.

## 0.99.1 — 2026-09-07

### Added

- **The pit wall in a browser.** The Team tab — both of its screens, My car
  and Team — now lives at aio.apexandchillracing.co.uk as well as in the app. Sign
  in there with the same account, on a PC or a tablet, and the board is the
  one you know: the same widgets, the same layouts, dragged and resized the
  same way, saved per device. Nothing runs on the tablet: the app on your
  racing PC sends your car to the cloud once a second while you drive (the
  same relay a team already uses), and the page reads it back. A new switch,
  Settings ▸ Application ▸ **Web pit wall**, turns that sending off; it ships
  on. The Crew card says where your car is going — to the team, or to the web
  pit wall when you are not in one.

### Fixed

- **Tell Apex where the game is.** If Le Mans Ultimate is installed somewhere
  Steam does not list — another drive, a copied install, a second Steam — the
  app could not find it on disk, and the result was baffling: live telemetry,
  the standings, the delta and moving a slider in the garage all worked
  perfectly, while installing a community setup and writing the key bindings
  both failed with "LMU install not found". Those are the only things that
  touch a file; everything else talks to the game over its own connection and
  never needed a path. **Settings ▸ General ▸ Game folder** now shows where
  the game was found and lets you point at it yourself when it was not. Pick
  the folder the game is in — or its UserData folder, or the folder above it;
  each lands in the right place — and community setups, the key bindings and
  the telemetry plugin all start working. "Find it automatically" puts it back.
  The two error messages now say this instead of just "not found".

- **A setup slider that would not send now says so.** Dragging a slider in the
  Setups tab writes straight to the car. If one of those writes failed the row
  simply sprang back to its old value with no explanation, and after three
  failures the tab stopped sending altogether — for the rest of the session,
  with no way back short of leaving the garage. The macros kept working the
  whole time, because Apply takes a different route, so it read as "the main
  sliders are broken". A failed write now tells you what the sim said, and the
  pause lifts by itself as soon as the sim answers again.

- **Setups work on a profile that has never bound a key.** The setup library
  looked for the game through its *controls* file, so a fresh profile with no
  keyboard bindings reported no install and could not save or load anything.

- **Widgets no longer get chopped off in a small window.** Shrink the app and
  the tyre corners, the fuel tiles and the header strip used to be clipped at
  their right edge — the board gave a widget a narrow box and its contents
  kept the width they had at full size. Each widget now folds by the width of
  its OWN box: the four tyre corners stack in one column, tiles go two-up, the
  header's controls wrap onto a second line, and anything that still cannot
  fit scrolls sideways inside the widget instead of being cut. Close and
  resize handles also show on touch screens, where there is no hover to
  reveal them.

### Changed

- **Demo mode now drives like a race.** Every overlay runs on the demo feed
  when the sim is not running, and it used to be sine waves and timers: inputs
  that fluttered, a speed that jumped with the pedals, a track-limits charge
  every thirty-five seconds, damage that came and went on a clock, a pit stop
  every hundred seconds with the car still moving, positions that flipped back
  and forth. The demo car is now driven round its circuit: it brakes for each
  corner as late as the brakes allow and accelerates out as hard as the engine
  does, so the throttle, brake and steering traces are the shape a lap has, the
  speed and revs follow from that, and the gearbox shifts when the revs say so —
  up at the shift light, down through the box under braking. The whole field
  drives the same corners, so cars bunch and spread the way a real train does,
  and a faster car closing on a slower one is held behind it until it earns the
  pass; positions change the way a timing screen's do. Fuel calls the one pit
  stop — the widget says PIT THIS LAP, the car brakes for the entry, sits on
  the limiter, stands still in the box for the crew's booked time, and rejoins
  with a full tank and fresh tyres. Track limits, contact, sector yellows and
  a shower are now things that happen now and then, at the places they would,
  rather than on a cycle. The race is thirty laps and, being seeded, is the
  same race every time you start it.

## 0.99.0 — 2026-09-06

### Changed

- **The race engineer stops answering its own voice.** Push-to-talk keeps
  whatever the microphone heard, and the transcriber always returns *something*
  — so a hot mic that caught nothing at all still produced a "question", and
  the engineer answered it out loud. Reading a fortnight of calls back, nearly
  a third were never questions: silence transcribed as a stray word, the same
  two words repeated a dozen times, and — the one that gives it away — the
  engineer's own callout picked up by the mic and read back to it. One driver
  was told "I'd box this lap" in reply to the engineer having just said "box
  this lap". All three are now recognised and dropped before they go anywhere.
  A clip that carried nothing gets the same "Say again?" it always did; the
  engineer's own voice coming back gets silence, because replying to it is what
  started the loop. Your questions are untouched — the filter needs five words
  and near-total overlap before it will call something an echo, so repeating a
  call back as a genuine question still reaches the engineer.
- **"Tyre", "ahead" and "behind" are answered instantly.** The phrase list knew
  "tyres" and every compound but not the singular a driver actually clips it
  to, and it knew "gap ahead" but not the bare "ahead" and "behind" you fall
  into once you trust the radio. Those four went out to the cloud and came back
  a second and a half later. They are now answered on your own machine, free
  and immediately, like the rest of the list.
- **The engineer no longer makes up rules.** Asked to "box to retire the car",
  it replied that the car could not be retired yet because the damage meant a
  pit stop was needed first — a regulation it invented whole. It has never been
  allowed to invent a lap time or a fuel figure; it is now equally barred from
  inventing procedure, requirements or what you are permitted to do. It will
  also stop answering "session update" with "Copy that.", stop saying "Say
  again?" to short but perfectly clear questions like "retired a car", and stop
  repeating the same brush-off twice in a row.
- **The terms and privacy policy now say what YouTube does on your PC, and the
  links in them work.** Linking a YouTube account has always been a plain
  exchange — the app reads your live chat, and posts to it only if you switch
  the bot on — but the documents never spelled it out, and Google requires that
  they do before an app is allowed to keep using YouTube at scale. So they now
  do, in full: the four things the link is used for, the list of things it never
  touches (your videos, subscribers, analytics, watch history), where any of it
  goes, and how long it is kept. The answer to the last two is the one worth
  reading — none of it reaches our servers, your tokens sit on your machine, and
  viewer messages are held only long enough to draw them on screen and are never
  written to disk. There are two ways to end it, both listed: Unlink in
  Settings, or revoke the app at Google directly.
- **Links inside the terms window open in your browser.** They used to open in
  the terms window itself, which has no back button — one click and the document
  you were reading was gone until you closed the window and reopened it. They
  now go to your browser and leave the document where it was.
- **The terms print properly.** Sending them to a printer or saving them as a
  PDF produced a nearly blank page, because the document is pale text on black.
  A printed copy is now black on white, with the full web address written out
  after each link.
- **The freeze log now names what froze the overlays.** The stall log has been
  catching the hitch you see on screen for a fortnight, and every entry said the
  same unhelpful thing: the app was idle, and the pollers it knows how to name
  had only just started when the loop came back — the block was over before any
  of them ran. The freezes arrive every 130 seconds almost to the tenth, in
  practice and in a 44-car race alike, and nothing on the thread would own up to
  it, because the log could only name work somebody had thought to label.
  So it now labels all of it. Every scheduled job in the app is timed, and
  anything that holds the main thread past 50 ms is written onto the freeze
  report by the file and line it was scheduled at — `ran=main.js:1329/812ms`
  instead of a period and a shrug. Only work that genuinely blocks is counted:
  waiting on the game or the network is not a freeze and never appears.
- **And it watches the memory collector, which is the remaining suspect.**
  Asked the above, the log answered `ran=none` on all fifteen freezes of a
  42-car race — not one scheduled job in the app was holding the thread, and the
  pollers were cleared alongside them. That rules out the app's own code and
  leaves something that is not code at all. Top of that list is garbage
  collection: it stops everything, it recurs on a period set by how fast memory
  fills, its pause grows with how much is being held, and it is invisible to
  anything watching the app's own work. Freezes now carry `gc=major/1912ms` when
  a collection lands inside one, and every report carries the heap size, so the
  climb between freezes and the drop across them can be read straight off.
- **Each session in the freeze log says which build wrote it.** A log spans
  weeks and several updates, and until now there was no way to tell a session on
  the current build from one three releases back — which makes "did that fix
  help" unanswerable from the only evidence there is. The header line now
  carries the version.

## 0.98.0 — 2026-09-04

### Added

- **Your pit stops and fuel readings now feed the pit-stop predictor.** Since
  0.96.0 the app has written down every pit visit (lane time, time stationary,
  fuel added, tyres changed) and, on every lap, the fuel level in and out and
  the tyre wear at the line. Those files never left your PC — which meant the
  fuel and pit-stop predictor was waiting on data that one machine can only
  produce a few real race stops of a week. They now upload alongside your lap
  times, on the same five-minute sync, so every driver's stops and laps land
  in one place and the refuel-rate, fuel-burn and tyre-wear models can be
  fitted per class and track from all of it.
  Each stop and lap is sent once and remembered by its own id, so a crash
  mid-upload or a re-install never double-counts; a backlog from before this
  release drains at forty rows a run. Nothing new is recorded — this is the
  data the app already kept, and it only exists when shared memory is live
  (spectating produces none). Only you can see your own rows; admins see
  totals and medians, never another driver's laps. The Privacy Policy names
  the new data under "Fuel & pit stops".
- **Admin: a Strategy corpus card on the overview.** How many stops and laps
  have landed, how many are usable (real race stops, fuel-only stops a refuel
  rate can be read from, clean laps with a measured burn), how many drivers
  are contributing, and a per class/track table with the current median
  litres-per-second and litres-per-lap — plus a count of pairs that have
  reached the bar for a fit.

## 0.97.1 — 2026-09-03

### Fixed

- **The speedo cluster would not go back to the Apex twin rev bars in OBS.**
  Picking any of the other clusters worked, and picking a different one after
  that worked too — it was only the way back to the default that did nothing, and
  only in OBS: in game it switched back fine, which is what made it look like one
  broken design rather than one broken direction. "Back to the default" is said
  by *removing* the choice rather than by storing it, and the step that hands
  your settings to the overlay pages could add and change entries but never drop
  one — so the cluster you had tried stayed pinned in every Browser Source for
  the rest of the session. Both directions now reach the sources, and switching
  away from a cluster also puts it down properly instead of leaving it redrawing
  itself off screen for the rest of the stream.
- **The speedo cluster was cropped in OBS.** It is the one widget that draws at
  a fixed size rather than growing to fit its text, and it needs 914 pixels of
  width — but OBS creates a Browser Source at 800 × 600, so the PROJECTED column
  and the right-hand rev bar were simply off the edge of the source, with nothing
  on screen to say why. A source that is too small now scales the cluster down to
  fit instead of cutting it off, and its card in **Overlays** prints the size to
  give it: **950 × 560**, which is room for the widest design and the tallest one
  (the LMP2 dash is taller than the Apex cluster, so a source cut to the Apex
  cluster's height cropped the moment you tried another). A source that was
  already big enough is unchanged.

## 0.97.0 — 2026-09-02

### Changed

- **A setup you download no longer lands on top of the one you are driving.**
  Getting a community setup used to end with its numbers stamped onto the car in
  the garage, which read as the app throwing away the setup you had just been
  working on. It now goes where a setup belongs: LMU's own custom setups for that
  car and track. A message names the file and tells you where it is — pit garage
  → Setups — both in the app and, if the game is already running, on the overlay
  in front of you. What is on your car is left alone.
  The same is true of anything in your library: **Send to game** hands it to LMU
  (it works with the game closed too — it is simply there next time you start),
  and it will never overwrite a setup you already had saved under that name; a
  clash is filed as "(2)" instead. The old behaviour is still one click away
  under **Stage in editor**, for when you actually do want to preview a tune
  against the car row by row and Apply it.
- **The app can now name what froze it.** For the drivers who see the overlays
  lock up for a second and then catch back up: nothing on screen is different,
  but the stall log the app keeps (`stalls.log`, in its data folder) is worth
  reading now. It could only remember one job at a time, so when several were
  running at once — which is always — a quick one finishing would erase the name
  of the slow one still going, and the freeze got recorded as "nothing in
  particular". It now tracks every job that is open, reports how long each has
  been running, and names the slowest one to finish during the freeze itself.
  All eight of the checks the app makes against Le Mans Ultimate leave their
  name in that log, as does the moment each of their replies is unpacked — the
  part that costs real time in a full field, and the part with no name until
  now. Each freeze is also stamped with the size of the field and the session
  you were in, so a report can say whether these track a 40-car race or happen
  just as often in an empty practice session.

### Fixed

- The first freeze recorded in each session used to print a nonsensical age
  alongside it (a number in the trillions). It now prints the real one.

## 0.96.0 — 2026-08-31

### Added

- **The pit wall.** A new Team tab, and the largest thing in this release: one
  board that shows everything the car is doing at once — the full
  class-grouped timing sheet, the track map with every car on it, fuel and
  virtual energy, a strategy that replans to the flag from what the car is
  actually using, tyre wear and brake temperatures corner by corner, weather
  with the rest of the forecast, position changes and lap-time progression.
  The timing sheet answers the question a pit wall actually asks, which no
  sheet in this app could before: its **vs Me** column is the gap from each car
  to *yours* — minus for ahead, plus for behind, in seconds when they are
  close and in laps when they are not.
  It is useful on your own, and it is built for a team endurance race: with
  team-mates in a crew it follows whoever is currently in the car, so whoever
  is on the wall sees the driver's own telemetry — tyres, fuel and damage
  included, none of which the sim publishes to anybody but the driver. It has
  been in beta since v0.91.0 and has now run enough real races to come out.
- **Arrange the board the way the race wants it.** Drag a widget by its title
  bar to move it, or by its bottom-right corner to resize it; everything else
  slides out of the way and closes the gap behind it, so the board never ends
  up with a hole in the middle of the screen. Three layouts to start from —
  Engineer, Strategist and Car — plus a switch for every widget, so anything
  you do not want this race comes off the board entirely, and off the app's
  workload with it. Your arrangement is remembered between sessions and
  between races.
- **A walkthrough that explains it.** The first-run guide has a Team section
  and the get-started checklist a "Set up your pit wall" row, and the tab runs
  a short introduction of its own the first time you open it — with "How it
  works" beside the header to bring it back. Between them they cover
  rearranging the board and, more importantly, the three things that decide
  whether a crew works at all and that nothing on screen can tell you: how
  team-mates are added (one person creates the team, Apex issues a single
  invite code, everyone else joins with it), that **every team-mate needs
  their own active subscription** — there is no watcher seat — and that
  **whoever is driving has to be running Apex with their overlays** during the
  race, because tyres, fuel, energy and damage exist only on the driving PC
  and it is their own app that relays them to the wall. A crew with any of
  that wrong gets a page that stays empty and says nothing, which looks
  exactly like a session that has not started.
- **The groundwork for race strategy.** Two new records go into the local
  database, and nothing on screen changes yet: every lap now stores what it
  burned — fuel in and out, virtual energy, tyre wear at the line, compound,
  and which lap of the stint it was — and every pit visit is written down with
  how long the car stood still, how long it was in the lane, and what the sim
  had predicted the stop would take. These are the measurements a refuel rate,
  a tyre-degradation curve and a stop-cost model have to be fitted from; until
  now none of them was recorded, so every one of those numbers would have had
  to be invented. Laps driven before this build cannot contribute — the figures
  were never written down — so the useful data starts accumulating now.
- **A stall log.** When the main process blocks, every overlay freezes together
  and then snaps back, which is what gets reported as "it froze for a second
  and then refreshed" — and the cause was impossible to find afterwards,
  because the app recovers on its own and left no trace. It now measures its
  own responsiveness continuously and writes anything past a quarter of a
  second to a small rotating log, along with what it was doing at the time.
  Costs nothing when nothing is wrong.

### Fixed

- **You are no longer signed out in the middle of a race.** The sign-in token
  is renewed automatically as it expires, and several parts of the app work on
  their own timers — so when the token came due, several of them tried to
  renew it at the same instant. Only one such attempt can win; the losers were
  told their token was invalid, the app took that at face value, and it signed
  you out mid-race with no explanation. A restart brought it back. Renewals
  are now shared, so there is nothing to lose.
- **Laps left no longer counts your race off the class leader's pace.** In a
  timed race the clock is the same for everyone, so the only question is how
  many laps *your* car fits into it — but the figure was being divided by the
  pace of whoever leads your class, who is by definition the quickest car in
  it. In an eight-hour race at Daytona that read 88 laps to go where the car
  had 85, and the fuel plan sitting under it carried three laps of fuel for
  nothing. It now uses your own measured pace, and falls back to the class
  leader's only until you have turned a lap.
- **Gaps survive a long race, and the leaders get their seconds back.** Two
  faults that showed up together over eight hours. The race leader's gap to
  themselves is zero, which was being read as "no reading available" — and
  because every other car's gap is worked out by subtracting the leader's, the
  whole lead lap fell back to a dash, with P2 sitting 3.9 s behind showing
  nothing at all. Separately, Le Mans Ultimate stops publishing a car's gap to
  the leader once that car is lapped, which late in a long race is nearly the
  whole field; where that happens the app now reads the game's own class gap
  instead of giving up. Gaps measured in laps also carry a decimal now, so two
  of them can be compared against each other — rounded down on every row, a
  car 3.6 laps back and one 5.0 back implied two laps between cars that were
  1.5 apart.
- **"Avg 5" no longer blends two drivers.** A team car keeps its place in the
  field across a driver change, so the rolling five-lap average was still
  reporting the pace of whoever had just got out for ten minutes after the
  swap. The window now restarts with the new driver. An average built on
  fewer than five laps — after a swap, a stop, or a late join — is marked
  with the number of laps it actually used instead of passing as a full one.
- **The pit wall keeps up over a long race.** The relay that carries a
  driver's telemetry to their team sends a trimmed race history at most once a
  minute, and finds a size that fits by rebuilding it a few times. Once a race
  grew long enough that the history would not fit even at its coarsest, the
  attempt produced nothing — and because nothing was sent, the once-a-minute
  gate never closed, so it rebuilt it again every second for the rest of the
  race. Worst exactly when the race was longest. It also now says why the wall
  has gone quiet, instead of looking identical to a team with nobody driving.

## 0.95.2 — 2026-08-28

### Fixed

- **Overlays no longer freeze in step with a USB device that has stopped
  answering.** The wheel reader asks Windows for the list of controllers
  every few seconds, and Windows answers that by asking *every* USB device
  on the machine to identify itself — so one wedged device (a microphone,
  on the rig this was caught on) made each scan take ten seconds, on the
  same thread that draws the overlays. Ten seconds frozen, ten seconds
  fine, repeat. The reader now runs on its own thread, so a slow device
  costs the overlays nothing; and when a scan *is* slow, the Bindings page
  names the device and says to replug it, instead of leaving you to guess.
- **Changing the engineer's voice no longer silences the engineer.** A voice
  change restarts the voice engine, and the outgoing engine's exit was being
  read as the new one crashing — the engineer stopped, push-to-talk answered
  "not running", and only an app restart brought it back. Fixed.

## 0.95.1 — 2026-08-28

### Changed

- **"Better ears" now installs itself.** The sharper listening model that
  0.95.0 offered behind a Download button was too easy to walk past, so the
  button is gone: the first time the engineer is switched on, the app fetches
  the model quietly in the background — never while you're on track, and
  picking up where it left off if the connection drops — and the standard
  model keeps answering until it lands. The Engineer tab shows what it's
  doing; nothing to press. If the download can't happen (a proxy, a firewall)
  the engineer simply carries on with the standard model and tries again
  later, without nagging.

## 0.95.0 — 2026-08-28

The voice release: the engineer's ears rebuilt around the recogniser that
was already doing the hard half of the job.

### Fixed

- **The engineer hears short radio calls.** "Tyres", "temps", "fuel" — the
  one-word calls a driver actually makes — used to live or die in Windows'
  own 2006-era speech recognizer, and mostly died; a full sentence survived
  only because it fell through to the better recognizer on its way to the
  AI. The pipeline is now the other way up: Windows only captures the audio,
  and the same recogniser that handles advanced questions hears everything —
  with short clips padded the way it needs, and the phrase list checked
  against its transcript BEFORE anything is sent to the AI. Field wordings
  from the last week's calls ("weather update", "tyre status") joined the
  phrase list while we were in there. A confident instant match still
  answers instantly, so nothing got slower — the misses just stopped being
  dead ends.

### Added

- **"Better ears" — an optional sharper listening model.** One 466 MB
  download in the Engineer tab; from then on every question is heard by the
  larger model, which mishears far less over engine noise ("tyre temps" was
  reaching the AI as "tie attempts"). Optional because the standard model
  now handles the phrase list well — this is for the last few percent, and
  everything still stays on your PC.

## 0.94.0 — 2026-08-28

The reliability release: every way an overlay could quietly stop mid-race
now heals itself in seconds, and a full performance pass has the whole
pipeline back to fighting weight — plus two fixes straight from the first
night's racing on it. If you ever raised the update-rate slider chasing a
freeze, put it back to 30 Hz: the freezes were never a rate problem, and
60 Hz only costs.

### Fixed

- **"CHEQUERED FLAG" no longer follows you from qualifying into the race.**
  The sim carries each car's finished-in-qualifying verdict across the
  session change and only resets it around the race start. The Race Control
  banner latched that stale verdict under the race's own name during the
  grid phases — and when the sim's reset came, the "ride out one dropped
  frame" hold kept the latch alive, so the banner said CHEQUERED FLAG for
  the entire race. A finish reported before a session has gone green is now
  ignored (a car cannot finish a session it has not started), and the
  dropped-frame hold lasts seconds rather than forever, so a session restart
  can never resurrect an old result either.
- **The Team pit wall's track map loads reliably (seen missing at Portimão).**
  If the Team tab was opened while the app was still showing demo data —
  start the app, peek at the pit wall, then launch into the session, the
  normal race-night order — the page cached the demo circuit's shape, and
  the check for "has the circuit changed?" compared a counter that both the
  demo shape and the first real circuit of the run share. The real map was
  never fetched, locally or on the cloud relay. The check now compares the
  circuit itself as well as the counter, and a stopped server takes its
  cached shape with it, so the map can no longer be blocked by a stale one.

- **Overlays no longer stop mid-race and stay stopped.** Two testers' reports
  came down to the same missing reflex: a data connection that died *quietly*
  was never noticed, so the overlays sat frozen (or hidden, on the in-game
  layer) until Stop/Start was pressed in the dashboard. Three layers now heal
  themselves: every overlay page watches for frames going quiet on a
  connection that still claims to be open and force-reconnects within
  seconds; the app's own feed — the one that decides when the in-game layer
  is shown — redials automatically instead of giving up after one dropped
  socket; and the telemetry poller can no longer wedge behind a request that
  never comes back. A frozen fuel panel that "fixed itself after a while" was
  the same fault on a patient clock — it heals in seconds now too.

### Changed

- **A full performance pass over the frame pipeline, end to end.** The audit
  found the overlays doing yesterday's work at today's field sizes, and the
  hot paths have been retuned:
  - The stewards' trace log is now read a few times a second instead of at
    the frame rate — it was synchronous disk I/O inside the frame loop, and
    the one place a slow disk or an antivirus scan could stall every overlay
    at once. The most likely cause of the mid-race hitches.
  - The desktop app no longer parses every telemetry frame at the broadcast
    rate for status flags that change twice a session — the constant
    allocation churn caused periodic pauses on the very thread that
    composites the in-game overlay window.
  - Overlay pages now paint on the display's clock rather than the socket's:
    frames that arrive faster than the screen can show them are dropped
    unpainted, an OBS source in a hidden scene costs almost nothing, and a
    renderer hitch no longer drains its backlog as one visible lurch.
  - The standings, relative and fastest-lap tables stop re-inserting rows
    that have not moved (hundreds of layout-invalidating table mutations a
    second, gone); eleven of the twelve Speedo designs stop forcing a style
    recalculation and a full canvas repaint every frame for a parked car; the
    motion widget gained the same repaint guard; the radar stops rewriting
    its opacity forever; several unguarded per-frame DOM writes got guards.
  - Server-side, the standings block is rebuilt only when the game publishes
    new data instead of at the frame rate, the pit-menu projection is cached
    on its payload, class-name normalisation is memoised, the broadcast
    encodes each frame to bytes once instead of once per connected overlay,
    and the wetness-trend history stopped shifting a ten-thousand-entry
    array every frame.
- **The server can report its own frame timing.** Started with `APEX_PERF=1`,
  it logs poll + broadcast cost, frame size and client count every five
  seconds — so a stutter on a long race can be told apart from a GPU hitch
  with numbers rather than guesses.

## 0.93.0 — 2026-08-27

The Team pit wall — which gains a full weather station this release — and
the Fuel tab stay in beta a little longer while we test them across
machines.

### Fixed

- **The coloured line running down the stream, past the overlays.** Each
  widget's 3px brand accent bar was escaping its panel on the OBS Browser
  Source pages and stretching over the FULL height of the source — a
  cyan-to-magenta line running the whole screen, top to bottom, out of a
  panel only a few dozen pixels tall. With several widgets added as their
  own sources there was one line per source. The panel had stopped being
  the bar's containing block, so it re-parented to the page itself, and the
  panel's own clipping could not catch it. Nothing about the widgets moved;
  the bar is simply back inside its panel, where it now also follows the
  panel's rounded corner in the in-game layer instead of squaring it off.
- **The engineer's voice and speech models ship in the installer again.**
  0.91.0 moved them to a one-time download, which left anyone who couldn't
  reach the download server with a mute engineer ("Download failed: fetch
  failed"). The default voice and the speech-recognition model are back in
  the (signed) package, so a fresh install talks out of the box; the five
  optional voices remain in-app downloads. Voices already downloaded are
  found and used where they are.
- **The optional voice downloads work behind proxies and TLS-scanning
  antivirus.** They previously went through networking that ignores the
  system proxy and the Windows certificate store — the cause of the bare
  "fetch failed" above. Downloads now use the same network stack as the
  browser, and when one still fails, the status line names the actual
  reason.

## 0.92.0 — 2026-08-26

The Team pit wall and the Fuel tab stay in beta a little longer while we
test them across machines.

### Added

- **The engineer calls local yellows — and names the sector.** A yellow
  appearing in a sector gets a radio call ("Yellow flag, sector two — watch
  for a slow car through there"), and the withdrawal gets the all-clear.
  Asking "any yellows" / "yellow flag" now answers with the real sector too.
  The sector comes straight from the sim's shared memory, decoded live in a
  22-car session — the web feed alone publishes sector 1's flag copied into
  all three slots and misses sector 2/3 yellows entirely, so on a rig
  without shared memory the engineer says "yellows out" rather than
  inventing a location.

## 0.91.0 — 2026-08-26

Everything below has been through the beta channel over the last few days.
The Team pit wall stays in beta a little longer while we test it across
machines.

### Added

- **Ten LMGT3 dashboards, plus the Apex Real cluster.** A speedo design for
  every car in the class — Porsche, Aston, BMW, Corvette, Ferrari, Mustang,
  Huracán, Lexus, McLaren and AMG — each drawn from the real car's display,
  and a machined-instrument take on the house cluster. Pick one from the
  Design dropdown, or pin it per OBS source with `?design=`.
- **Magnetic docking.** Off by default, under Overlays. While editing the
  layout, a widget dragged near another snaps flush and matches its size
  along the shared edge. Hold Alt to place freely.
- **The MFD can lie down.** A horizontal layout for the MFD Control widget
  (`?layout=row` in OBS), and an optional auto-fade that tucks it away a few
  seconds after you stop using the pit menu.
- **Fahrenheit.** A temperature-units setting under Display & audio that
  applies everywhere, live. `?temp=f` pins a single OBS source, same idea as
  `?units=mph`.
- **The engineer coaches your practice pace.** He reads your best lap against
  the reference bands and tells you what the next band costs — ask him for
  "target pace" any time. How often he brings it up is in his settings.

### Changed

- **The menu is a side rail now.** Grouped sections instead of eleven tabs
  across the top, collapsible to icons (it remembers), and Settings is a
  normal item at the bottom rather than a gear that bounced you around.
- **The delta widget docks into the speedo.** Its bottom edge is cut to the
  cluster's notch so the two read as one instrument, and the fit is measured
  from the cluster itself so it holds at any size or scale.
- **Updates are a lot smaller.** The engineer's voice and speech models now
  download once and survive every update instead of shipping inside each
  installer — the download drops by roughly 78% — and the app stops leaving
  old installers behind. The Engineer tab can also clear voices you don't
  use.

### Fixed

- The new dashboards had wiring faults — some two dozen readouts showing a
  dash, the wrong channel or the wrong label. Everything reads what it names
  now, and scaling a cluster up no longer blows the artwork out of its frame.
- In a multiclass race the lap counter was the overall leader's — always a
  Hypercar's — not yours, and laps-left was the leader's number too. Both now
  follow your car and your class, with a `~` when the number is genuinely an
  estimate.
- The engineer's damage report counted parts the car never had, and quoted
  the repair time as if it were the whole stop. He now says what actually
  came off, and gives the booked stop time alongside the repairs.
- The MFD offered controls your class doesn't have — anti-roll bars on a GT3,
  TC Slip on an LMP2 — showed linked TC sub-maps as if they moved on their
  own, printed the motor map as a bare number instead of the car's own words,
  and blanked regen the moment you touched it. All put right.
- Narrow windows behave: header controls stay on screen, section pills
  scroll instead of clipping, and the MFD's ARB rows highlight properly when
  selected.

## 0.90.3 — 2026-08-25

### Fixed

- **Hiding the Get started checklist is no longer permanent.** *Hide this* put
  the card away for good — and that card is the only way into the five guided
  tours, so anyone who tidied it off their Dashboard on the first day lost the
  walkthrough with no way anywhere in the app to ask for it back. A **Get
  started** button now sits at the top of the Dashboard whenever the card is
  hidden, and puts it back. Nothing has to be done twice: every row still reads
  the real state of your setup, so the ticks return exactly as you left them.

## 0.90.2 — 2026-08-25

### Added

- **The Get started checklist now walks you through it.** Clicking a row no
  longer just drops you on the right card: it starts a guided tour of that
  section and steps through its controls one at a time, ringing each one and
  explaining it beside itself. Twenty-five steps across five tours — Settings
  (the plugin, giving the sim's own MFD and pit controls a key, binding your
  own), Overlays (the two destinations per widget, the Copy button and what
  OBS does with it, the all-in-one page), the on-screen layer (Show in game,
  the hotkey that cycles into edit mode), the race engineer (voice,
  push-to-talk, how much it volunteers) and the setup screen. **Take the full
  tour** on the card runs the lot end to end.
- **The page stays live throughout.** The dim is drawn around the highlighted
  control rather than over the page, so you can press the button a step is
  describing while the step is on screen, and the checklist re-ticks itself
  when the tour closes.
- **A seventh checklist row: the setup screen.** It was missing entirely, and
  it is the tab with the one behaviour that surprises everybody — nothing you
  change reaches the car until you press Apply.

### Fixed

- **Two walkthroughs could open on top of each other.** A tour arriving at the
  Setups or Streamers tab tripped that tab's own first-visit modal, because a
  tour navigates exactly the way a person does. The modals now treat an open
  tour as a busy screen, and a tour closes any that is already up.

## 0.90.1 — 2026-08-25

### Added

- **A Get started checklist on the Dashboard.** Six things to do once, at the
  top of the first screen a new install shows — the telemetry plugin, giving
  the sim's own controls a key, binding your own buttons, getting an overlay
  on screen, laying the widgets out, and setting up the race engineer. Each
  row **ticks itself** when the thing is genuinely done, so it tells you what
  is left rather than asking whether you did it, and clicking a row takes you
  straight to the card that does it — the right tab, the right settings pane,
  the card scrolled to and lit up. Rows that cannot be finished yet say why
  ("close Le Mans Ultimate first", "no voice downloaded yet") instead of just
  sitting there unticked. **Hide this** puts it away for good, and it says so
  when all six are done.

## 0.90.0 — 2026-08-23

### Added

- **"Am I catching him?" now has a real answer.** The engineer keeps a per-lap
  history of the gap to the cars either side, so instead of today's number you
  get the story: "You're taking 0.6 a lap out of Smith — with him in about 6
  laps", or the honest bad news that he's pulling away. "Is he catching me?"
  works the same for the car behind. Trends only speak once there are a couple
  of laps against the same car — an undercut that swaps your rival never gets
  to reuse the old numbers.
- **"How long will the tyres last?"** Wear is now tracked lap over lap: worst
  corner, rate per lap, and roughly how many laps remain before that tyre is
  done. Until a rate exists you get the tread figure and "give me another lap",
  not a guess.
- **"If I box now, where do I come out?"** The engineer times real pit stops
  as they happen in your class — lane plus stationary, measured off the field,
  because the sim publishes no pit-lane delta anywhere — and projects your
  exit: position, who you'd come out behind, by how much, and how many of
  those cars still owe a stop. Until someone has actually pitted it says so
  rather than inventing a number.
- **Follow-up questions work.** Ask "how much fuel to the end?" then "and how
  many laps is that?" — the advanced engineer now remembers the previous
  exchange for a minute and a half, so the second question doesn't land on a
  blank slate. Every figure still comes from live telemetry, never from the
  earlier answer.
- The advanced engineer's telemetry summary now carries all of the above —
  gap trends, tyre life, last-lap fuel and energy burn (so "is the saving
  working?" compares your last lap against your average), and the measured
  pit-loss projection — so free-form wordings of these questions get the same
  numbers the phrase list speaks.

## 0.89.0 — 2026-08-23

### Added

- **Ask the engineer for your fuel ratio.** "Fuel ratio" was asked twice in the
  first week and refused — it's now a phrase-list question answered on the spot:
  the sim's own MFD value when the car exposes one, otherwise your observed burn
  — litres per percentage point of virtual energy.
- **The free-form engineer knows your fuel numbers now.** Litres on board, tank
  size, litres to the flag, litres to add at the stop, the margin either side,
  virtual-energy percent and margin, track and air temperature, and field size
  all ride along with a question — so "how much fuel do I need to put in to get
  to the end" is answered with the shortfall, not what happens to be in the
  tank. (The old answer read the remaining laps back to you — the one number
  the question wasn't about.)

### Changed

- **More ways of asking land on the instant answers.** "Gap to car ahead",
  "what's the gap", "tyre temperatures" (and the American "tire temp" the
  transcriber likes to write), "when should I pit", "how many laps till I need
  to pit", "track temperature", "fuel to finish" — all were falling through to
  the paid free-form path for answers the phrase list already had. A one-letter
  mishear of a multi-word phrase ("lust five average") now routes home too;
  single words are never guess-matched, because a near-miss deserves "say
  again", not a confident wrong answer.
- **The engineer hears racing words better.** The transcriber is now primed
  with the pit-wall vocabulary drivers actually use, so "gap in front" stops
  arriving as "strap-in-front" and "fuel" as a surname.
- **A clear question is never answered with "Say again?".** That reply is
  reserved for genuinely unintelligible audio; a real question the pit wall has
  no data for gets "I don't have that read", and an off-topic one gets a
  good-natured deflection instead of a broken-radio impression. Silence and
  coughs no longer spend a free-form call from your monthly allotment to find
  out they weren't questions.

## 0.88.0 — 2026-08-23

### Added

- **The league can answer your suggestions, and you get told.** Feedback used to
  be a drop box: you sent an idea, it got a status, and you never heard anything
  back. Staff can now write a reply against any item in the Admin tab's Feedback
  inbox — sending it also sets the status, so "yes, this is planned" is one
  action — and the next time that driver opens the app a card shows them their
  original message and the answer. Several replies are stepped through one at a
  time. A reply is only marked read when the driver presses **Got it**, so
  closing the app half way through leaves the rest waiting.
- The inbox shows what was already said against each item, who said it, and
  whether the driver has read it yet — so an unanswered-looking item is not
  answered twice, and silence after a reply reads as "not opened the app since"
  rather than "ignored me".

- **A failed payment now has a visible deadline instead of a silent one.** If a
  charge bounces, a banner sits across the top of every tab — what is owed, the
  exact date access ends, and a **Pay now** button that opens the outstanding
  invoice. It cannot be dismissed, because the whole failure it exists for is a
  driver who never noticed the charge failed and found out when the app stopped
  letting them in. The last two days turn it red.
- **Overdue subscriptions now lapse after 14 days.** `past_due` used to keep
  full access indefinitely — the grace window had a start but no end, so a card
  that died in January still worked in June. It is now 14 days from the first
  failed payment, counted by us rather than inherited from whatever Stripe's
  retry settings happen to be. Paying at any point during the window clears it
  completely, and a later failure starts a fresh 14 days rather than picking up
  where the old one left off.
- **A Failed payments card in the Admin tab's Billing section**, soonest
  deadline first: who owes what, how long they have left, and who has already
  lapsed. It hides itself when nobody owes anything, and the days-left figure
  comes from the same expression that decides entitlement, so the list can
  never disagree with who is actually locked out.
- **The Billing numbers count lapsed accounts as lapsed.** An overdue account
  past its deadline used to still read as a live subscription on the mix chart
  and sort among the paying members on the roster, because only the entitlement
  had been taught about the deadline. There is now one function that decides
  what a live subscription is, and the entitlement, the mix and the roster all
  ask it. Revenue is unchanged — it only ever counted accounts that had actually
  paid.

### Fixed

- **The app's icon vanished from the Start menu and desktop shortcuts.** The
  rename to Apex AIO System pushed the description NSIS writes into the shortcut
  past its 259-character limit. The truncated string desynced every length-
  prefixed field after it — including the icon path — so Windows fell back to
  the blank-document icon. The shortcut still launched, which is what made it so
  quiet. The description is short again and the build now refuses to run if it
  ever grows back past the limit.

## 0.87.0 — 2026-08-22

### Added

- **The end of the race, on the Race Control panel and on the radio.** A
  **FINAL LAP** banner the moment the chequered flag comes out, and
  **CHEQUERED FLAG — FINISHED P28 (GT3 P12)** when your own car crosses the line
  for the last time. The engineer calls both: "last lap, P4 — bring it home",
  then your result once you are actually done.
- **The sector rail shows red and chequered flags**, not only yellows.

### Fixed

- **Cars showed "1 lap down" when they were fifteen seconds apart.** In a
  multiclass race the tower would put a phantom lap between two cars in the same
  class whenever the overall leader was on the road between them — which is most
  of a stint, since that leader is forever working through the slower classes.
  The seconds gap disappeared at the same time, so the column stopped answering
  the question it exists for. Laps down are now counted from where the cars
  actually are on track rather than from each car's own count of laps down to the
  race leader, which the game steps car by car as the leader goes past. Both
  readings of the column are fixed — the gap to the class leader and the interval
  to the car in front — and a car that really is a lap down still says so.
- **The standings tower lost its BEST column.** Every car's best lap quietly
  disappeared from the tower, the virtual-energy figure slid over into its
  place, and the pit flag drifted off the right-hand edge — a whole column of
  the table shifted one across. Introduced with the optional AVG column in
  0.82.0 and present in every release since, whenever AVG was left off (the
  default). BEST is back where it belongs, and the columns line up again with
  AVG on or off.
- **Track Limits went blank during a teammate's stint, then restarted from a
  clean sheet.** In a driver-swap event Le Mans Ultimate flags no car as yours
  while somebody else is driving it, so the whole panel dropped out — and when
  you swapped back in it came back showing zero penalties on a car that was
  carrying them. Apex now identifies your car by your team's race number rather
  than by who is holding the wheel, so the penalty count is the **car's**: it
  keeps running through your teammate's stint and survives every handover.
  Nothing changes while you are the one driving.
- **A penalty your teammate picked up was thrown away as a rival's.** The
  stewards name a penalty after whoever was in the seat, and Apex only ever
  recognised the current driver — so a drive-through earned during someone
  else's stint never showed on the panel, and never cleared the track-limit
  points it had just paid off. Penalties are now matched against your whole
  crew.

### Changed

- **The relative panel counts in class in a multiclass race.** The cars nearest
  you on track are mostly from other categories, so an overall position there
  was the one number nobody in the picture is racing for. Each row now shows
  that car's place in **its own** class, next to the class tag that names it.
  A single-class field is unchanged — the two readings are identical there.
- **Track Limits says when its points only cover your own stints.** Once a car
  has been shared, the countdown is replaced by the points you have been
  charged, headed `MY STINT`. LMU only writes track-limit rulings to your PC
  while you are in the car, so a teammate's cuts cannot be seen from here — and
  counting down an allowance using half the charges against it promises room
  that may not be there.

## 0.86.0 — 2026-08-21

### Fixed

- **No telemetry, even though the plugin installed fine.** On some PCs Le Mans
  Ultimate published nothing at all — no delta, no radar, no track map, no tyre
  temperatures — while everything looked correctly installed. The cause: the
  shared-memory plugin needs the **Visual C++ 2013 Redistributable (x64)**, and
  on a machine without it Windows cannot load the plugin, so LMU silently skips
  it and starts up as if nothing happened. Nothing anywhere said so, and
  reinstalling the app or restarting the game could never fix it. Apex now
  detects the missing runtime and tells you, with a button to go and get it.

### Added

- **A Telemetry plugin card** at the top of Settings → General. It shows the
  three things that must be true before LMU publishes anything — the plugin
  file is in the game folder, it is switched on in LMU, and Windows can load it
  — and marks the one that is wrong in red. If the plugin just needs
  installing, there is a button for that too (close the game first: LMU
  overwrites its plugin config on exit).

### Changed

- The shared-memory diagnostic script now checks for the runtime as well, and
  no longer mistakes a Realtek Bluetooth service for Le Mans Ultimate and tells
  you your game is running as administrator when it is not.


## 0.85.0 — 2026-08-21

### Added

- **A Schedule tab for the league calendar.** Thursday and Saturday Apex & Chill championships, pulled live from SimGrid: the next race, remaining rounds, grid spots, and a **Sign up on SimGrid** button that opens the championship page in your browser so you can enter from the app.
- **Engineer callouts on a button.** Last lap, sector times, best lap, gaps,
  who's ahead, position, laps left, fuel, track-limit points, damage, tyres
  and yellow flags can each be bound to a wheel button, a key or a Stream
  Deck — press it and the engineer speaks the number, no microphone. Same
  bindings list as everything else (Settings → Controls). Push-to-talk is
  still there for the rest of the phrase list, and you can still ask
  "sectors" or "track limits" out loud.
- **A Stream Deck & other devices walkthrough on the Bindings card.** Next
  to Scan for wheels: how to bind a Stream Deck, button box or macro pad
  (they just type a key — no plugin, no detector), which keys to pick
  (F13–F24), and why a wheel is a different path.

## 0.84.0 — 2026-08-21

### Changed

- **Settings is no longer one long scroll.** It now opens as four short
  sections — **General** (how the app runs), **Display & audio**,
  **Controls** (your keys, wheel and LMU's own bindings) and **Account**
  (subscription, legal, deletion) — with a section bar up top, and it
  remembers where you left off. And when every LMU control already has a
  key, the 22-row "already bound" list folds away behind a single line —
  it only unfolds itself when there is actually something to set up.

## 0.83.0 — 2026-08-21

### Changed

- **The app is now called Apex AIO System.** Same app, clearer name — it
  stopped being "just overlays" a long time ago. The installer, the window,
  the desktop shortcut and the Start-menu entry all carry the new name. The
  update arrives like any other: your settings, laps, account and sign-in all
  carry straight over, and the old "Apex Overlay System" install is replaced
  in place, not left behind.

### Added

- **Delete your account — properly.** Settings → Account & privacy →
  **Delete account & data** permanently erases everything your account owns
  on our servers: profile, leaderboard laps and traces, published setups and
  ratings, engineer questions, usage history, feedback and billing record,
  and cancels any live subscription. Type DELETE to confirm; there is no
  undo. Your local lap history and settings stay on your PC — they are yours.
- **Terms of Use and a Privacy Policy, in the app.** Both documents ship
  inside the app — no internet needed — and are one click away from the
  Settings → Account & privacy card and from the account screens, where
  creating an account now links to the exact documents you are agreeing to.
  The privacy policy says plainly what is collected, what never leaves your
  PC (your voice, your streaming logins, your full lap history), who can see
  what, and how to be forgotten.

## 0.82.0 — 2026-08-20

### Fixed

- **The penalty readout now tells you WHICH penalty you have.** A penalty used
  to show as just "1 PENALTY" on the Track Limits widget and the MFD, leaving
  you to guess between a drive-through and a stop-and-go — and serving the
  wrong one costs you a lap. The game names the penalty in its own log the
  moment it issues one, and the overlay now reads it from there: the chip and
  the MFD say **DRIVE THROUGH** or **STOP/GO 10S**, the banner adds what it
  was for ("DRIVE THROUGH — TRACK LIMITS"), and when the pit menu carries a
  serve deadline it reads as "SERVE IN 3 LAPS" instead of the game's cryptic
  "Yes(3Laps)". If the stewards disqualify you, the widget says
  **DISQUALIFIED** rather than leaving a stale penalty count on screen.
- **The track-limits points no longer reset mid-race in online sessions.** In
  a multiplayer race, another driver being given a track-limits penalty could
  wipe YOUR accumulated points back to zero — the game writes everyone's
  penalties into the same log, and the overlay assumed every line was yours.
  Penalties are now matched to your car before they touch your total.
- **The engineer now understands the natural ways of asking how long is
  left.** "Time left", "time remaining", "how much time", "laps to go" and
  "how long is left" all fell through to the slow path or got refused — only
  the exact wordings "laps left" and "how long left" were recognised. The
  whole family now gets the instant answer, which in a timed race is the
  clock plus the estimated laps.

### Added

- **An average-pace column for the standings tower.** Overlays → Standings →
  AVG adds a column showing each driver's average over their last five laps —
  the pace they are actually running, next to the one-off BEST. Laps through
  the pit lane don't count against anyone's average. The in-game panel grows
  by exactly the column's width while it's on and gives it back when it's
  off; for an OBS source, add `avg=on` to the `?standings=` address (and
  widen the source to match).

### Added

- **A volume slider for the race engineer.** On the Engineer tab, under Radio
  calls — turn her up over loud sim audio or down under your spotter, 0 to
  100%. It applies from the next line she speaks (the chirp and voice
  previews follow it too), so hit Radio check to hear the new level.

## 0.80.0 — 2026-08-20

### Changed

- **Friendlier to antivirus software.** The race engineer's helpers now run
  as ordinary signed script files instead of command-line tricks that some
  antivirus products mistake for something dodgy, and voice downloads happen
  inside the app itself rather than through system tools. Nothing about how
  the engineer works or how much of your PC it uses has changed — it just
  looks as harmless to your antivirus as it actually is. Every part of the
  app is signed by The Lilybank Agency Ltd.

### Added

- **A repair tool for broken installs.** If an antivirus quarantine or a
  half-finished uninstall ever leaves your PC refusing to install the app,
  download **Apex-Repair-Tool.exe** from the release page and double-click
  it. It closes stuck copies of the app, clears the leftovers that block the
  installer, and tells you what it did. Your settings and lap history aren't
  touched.

## 0.79.0 — 2026-08-20

### Changed

- **The race engineer now comes built in — nothing to download.** The voice
  engine, the default engineer voice (Alan) and everything advanced questions
  need are installed with the app, ready the moment you flip the switch. No
  more in-app downloads for the basics, and no more antivirus software
  grabbing the files mid-download — everything the engineer runs is now
  signed by us and ships inside the installer, which is what antivirus
  expects trustworthy software to look like. The other five voices are still
  a one-click download on the Engineer tab if you fancy a change from Alan.
  The installer is bigger (about 330 MB, roughly one onboard lap of video) —
  that's where the built-in engineer lives. Nothing about the app while
  you're driving has changed: same CPU use, same footprint, and updates stay
  small because unchanged parts aren't re-downloaded.

## 0.78.0 — 2026-08-19

### Improved

- **The engineer now answers the questions drivers actually asked on day
  one.** From the first day's radio logs: "last 5 average", "top 5 average
  lap" and the like now reach the built-in five-lap pace comparison instead
  of being refused (said digits included — "5" and "five" both work), and
  free-form questions get real data on rival pace, who's pitted and who
  hasn't, cars ahead that must stop before you, and fuel and energy burn per
  lap — so "how many cars are pitting before me" gets an answer now.

- **The engineer asks you to repeat instead of guessing.** When the radio
  mishears you into gibberish, it now comes back with "Say again?" rather
  than confidently reading out something you didn't ask for.

## 0.77.2 — 2026-08-19

### Fixed

- **Antivirus software can no longer crash the app.** If your antivirus
  blocks or quarantines the engineer's voice files (Norton is known to), the
  app used to go down with them. Now the engineer switches itself off
  cleanly, the rest of the app carries on, and the Engineer tab tells you
  what happened.

- **The Engineer tab now says when your voice files have been removed.**
  Previously, if the files disappeared after downloading — an antivirus
  quarantine, usually — the voice toggle simply did nothing. The tab now
  spots it and tells you to restore the files or re-download the voice. If
  this happens to you, add your antivirus's exclusion for the app's data
  folder before re-downloading.

## 0.77.1 — 2026-08-19

### Changed

- **The Fuel tab returns to the beta channel.** It went out in 0.77.0 ahead
  of schedule; it is back to beta-only while we finish it. If you are on the
  beta channel (or running a beta build) nothing changes — the tab stays
  exactly where it was. Everything else in 0.77.0, the race engineer
  included, is unaffected.

## 0.77.0 — 2026-08-19

### Added

- **A race engineer on the radio.** Bind a wheel button, press it, wait for
  the chirp, and ask. Twenty-eight questions are answered instantly from your
  live telemetry, on your PC, free and offline — gaps, who's ahead and their
  pace, backmarkers, fuel and energy to the flag, tyres, damage and repair
  time, brake bias, track-limit points, yellows, the weather and more. The
  full phrase list lives on the new Engineer tab, grouped and searchable, and
  phrases work inside a sentence — "mate, what's the gap ahead right now"
  lands the same as "gap ahead". The answer comes back through a proper comms
  channel — band-limited, squelch, hiss under the voice — in one of six
  neural voices you pick on the tab (each is a one-time download and works
  offline after that). The engineer only answers what the telemetry can
  prove, and says "no data" instead of guessing. The microphone is only live
  for the few seconds after you press the button — never in the background.

- **The engineer calls the race, quietly.** A Radio calls dial on the
  Engineer tab, shipping on Essential: green flag, chequered, final lap,
  safety car, red flag, penalties given and served, damage, and the fuel
  window — the calls that change the rules or end races. Turn it to Standard
  for the race story on top: your fastest laps, the field's, places gained
  and lost, the rivals' pit stops, blue flags. Or Quiet to keep it
  answer-only. It never reads out what's already on your screen, stays
  silent while you're side by side or deep in the brakes, drops a call
  rather than delivering it late, and your question always cuts in front.
  It also varies how it says things, so the tenth fastest lap doesn't sound
  like the first.

- **Advanced questions.** Ask anything the phrase list can't answer —
  "should I pit under this safety car?" — and the engineer works it out from
  your live race. Your voice is understood on your own PC (a one-time
  download on the Engineer tab) and never leaves the machine; only the
  written question and a small race snapshot are sent to fetch the one-line
  answer. You get 300 advanced questions a month; the phrase list is always
  unlimited. **Early days:** not every question will get a good answer yet.
  To improve the engineer, advanced questions and their replies are saved to
  our database while we train it — and once we're happy with it, all of that
  saved engineer data will be deleted in its entirety.

- **A Fuel tab, next to Setups.** The fuel & strategy calculator is now
  built into the panel. Pick a circuit, class and car and it plans the whole
  race: total fuel or Virtual Energy, how many stops, every stint's fill and
  lap count, and what each stop costs with LMU's sequential
  refuel-then-tyres rule. Hypercar and LMGT3 plan in Virtual Energy, the
  other classes in litres — including LMP2's 75-litre cap at Le Mans. Timed
  races account for time lost in the pits, and an Alternative Strategies
  list shows what consumption would save a stop — and tells you when that
  target is a fantasy.

### Changed

- **The installer is signed.** Windows no longer shows the "Windows
  protected your PC" screen, and the publisher reads as The Lilybank Agency
  Ltd instead of "Unknown publisher".

## 0.76.4 — 2026-08-19

### Fixed

- **In-game overlays now cover the whole of every screen, whatever each one is
  scaled to.** If your monitors are set to different scaling percentages in
  Windows — a 4K screen at 150% next to a 1080p one at 100%, say — the overlay
  layer only reached part of the way across the scaled screen, and widgets
  refused to be dragged into the rest of it. Most obvious on stacked setups,
  where one driver could not move anything down to the bottom of his lower
  screen. Rigs whose monitors all share a scaling percentage were never
  affected and are untouched by this, and nobody’s saved layout moves.

- **The editing toolbar now appears on your main screen.** It was centred on the
  whole desktop, which put it on the wrong monitor for anyone with a screen
  stacked above their main one — the “Editing overlays” bar and its Done button
  sat a screen away from the widgets being moved. The interact banner and the
  button-feedback messages move with it. Unchanged on single and triple-screen
  rigs.

## 0.76.3 — 2026-08-18

### Added

- **The telemetry plugin installs itself.** The app now ships the rF2 Shared
  Memory Map Plugin (the same one CrewChief bundles) and puts it into Le Mans
  Ultimate for you: on startup it finds your install — any Steam library, any
  drive — copies the plugin in if it's missing and switches it on in the
  game's config. No more downloading a DLL from a forum post, no more hidden
  "why is my delta/radar/map frozen on demo data" first-run failure. If LMU is
  open the app simply waits and installs the moment you close the game (the
  sim only loads plugins at launch, so restart LMU after the first install).
  A plugin you already have is left exactly as it is, whatever the version.

## 0.76.2 — 2026-08-18

### Changed

- **The reference pace bar now reads like the app’s RankBar.** The ladder runs
  slow on the left to Alien on the right — the same direction as the rank bar
  in the Apex app — and the discrete segment colours are replaced with the
  app’s blue→green→orange→purple gradient, so your marker means the same
  thing in both places. Segment widths are drawn correctly for the new
  slow-to-fast ordering.

## 0.76.1 — 2026-08-17

### Changed

- **The YouTube usage card is a plain tally now.** It simply counts what the
  bot has posted — this stream and today — and the meter bar only appears when
  you have set a cap for it to measure against.

## 0.76.0 — 2026-08-17

### Added

- **The Streamers tab explains itself.** A six-step walkthrough — the same kind
  the Setups tab has — opens the first time you visit, and "How it works"
  beside the title brings it back any time. It covers what actually needs
  knowing: linking Twitch by short code and YouTube by Google sign-in (and why
  a relink prompt can appear), the three bot switches and when the bot can
  speak at all, putting the chat overlay in OBS or in the sim, and what every
  field on Commands, Timers, Alerts and Goals does — cooldowns are seconds,
  timer intervals are minutes, and `{user}`-style placeholders are listed where
  you use them.

## 0.75.3 — 2026-08-17

### Fixed

- **You can trigger your own bot commands now.** The bot ignored every message
  from the linked account to stop its replies re-triggering commands forever —
  but since the bot speaks AS you, that also swallowed you typing `!discord`
  to your own chat, which is the most normal thing a streamer does. It now
  ignores only the exact lines it just sent (a fifteen-second echo window);
  everything you actually type works, from either side of the keyboard.

### Changed

- **The bot editors say their units.** Column headers over Commands, Timers
  and Goals — most importantly "Every (min)" and "Cooldown (sec)", so nobody
  types thirty seconds into a minutes box.

## 0.75.2 — 2026-08-17

### Fixed

- **StreamBot rows no longer vanish while you edit them.** Adding a command and
  clicking Add again could eat the first one, deleting a row could clear the
  whole list, and edits made moments after a save could silently not stick —
  across Commands, Timers, Alerts and Goals alike. The cause was the panel
  swapping its working copy for the app's saved echo mid-edit: half-typed rows
  (which the validator rightly holds back until complete) disappeared with the
  swap, and the inputs on screen kept writing into the discarded copy. The
  panel now merges instead of swapping — a section only adopts the saved state
  once it has nothing unsaved — each section saves on its own timer (a settings
  change no longer cancels a pending command save), and rows keep a stable
  identity from the moment they are created.

## 0.75.1 — 2026-08-17

### Changed

- **The StreamBot no longer caps YouTube messages by default.** 0.75.0 shipped
  with per-stream and per-day send caps switched on; they are now opt-in (0 =
  no cap, and 0 is the default), and the 10-minute floor between YouTube timed
  messages is gone — timers run at whatever interval you set, on both
  platforms. The Accounts pane keeps the usage meter purely as information. If
  you do set a cap, the rationing behaviour is unchanged — timers pause first,
  then command replies, and alerts always get the last word.

## 0.75.0 — 2026-08-17

### Added

- **A Streamers tab, and a StreamBot that types in your chat.** The new tab
  gathers everything broadcast-facing in one place, split into panes: Accounts,
  the Chat overlay, and the bot's Commands, Timers, Alerts and Goals. The bot
  speaks as **your own account** on Twitch and YouTube — no third-party bot to
  invite, no cloud relay; your logins stay on this PC.
  - **!commands** — a viewer types `!discord`, the bot answers with your link.
    Case-insensitive, with a per-command cooldown so a busy chat can't turn one
    command into spam.
  - **Timed messages** — recurring lines (socials, the Discord invite, a sponsor
    shout) posted only while you are live, per platform.
  - **Chat alerts** — thank-you lines for new subs, resubs, gifted subs, new
    YouTube members and Super Chats, with `{user}`/`{tier}`/`{count}`-style
    templates. A 20-sub gift bomb is one alert and counts as twenty, not twenty
    alerts.
  - **Goals** — set a sub or member goal and the bot counts events as they
    happen, announcing progress every N and on completion. Progress survives a
    restart, and you can correct the count by hand.
- **Twitch sign-in for the bot.** Linking is a short code at twitch.tv/activate
  — no password typed into the app. Reading chat is unchanged (still anonymous,
  still just a channel name); the sign-in is only what lets the bot type, and
  the app keeps the login alive with Twitch's required hourly checks.
- **A YouTube message budget.** Every YouTube bot message spends API quota that
  all installs share, so the bot rations itself: per-stream and per-day caps
  (defaults 60 and 150), a 10-minute floor between YouTube timed messages, and
  priority shedding — timers pause first, then command replies, and alerts run
  to the last message. The Accounts pane shows a meter of what today has spent;
  Twitch has no such cost and keeps running when YouTube pauses.

### Changed

- **The Stream Chat widget card and account linking moved to the Streamers
  tab.** The Overlays grid is for on-track widgets again; the chat card renders
  in Streamers → Chat overlay (same URLs, same OBS/In-game switches, nothing to
  reconfigure) and the Twitch/YouTube linking card sits beside the bot settings
  in Streamers → Accounts. The chat card also finally has its own icon instead
  of the generic monitor.
- **New YouTube links ask for send permission.** The Google sign-in now requests
  the scope that lets the bot post to your live chat. An existing link keeps
  reading chat exactly as before, and the Accounts pane shows a relink prompt if
  the bot should speak on YouTube.
- **Sub, membership and Super Chat events now reach the chat overlay.** They
  were parsed and dropped; they now render as lines (Twitch's own wording, or
  the Super Chat's comment with its amount) as well as feeding the bot.

## 0.74.0 — 2026-08-17

### Changed

- **The community setups list now says which setup is worth taking.** It listed
  what had been shared and left the judgement entirely to you. Three things
  changed that. Every verified lap carries its gap to the quickest verified
  setup on the board for the same car class and track, so a time reads as
  `FASTEST` or `+1.458` rather than as a number with nothing to measure it
  against — and only laps proven on the setup itself take part on either side,
  so a gap is never invented out of a time that was merely driven at the same
  circuit. Ratings show as five stars with the average and the count instead of
  a grey "unrated", and downloads move up beside the uploader's name. The list
  opens on a new **Recommended** order: a lap driven on the setup counts for
  most, then ratings — discounted while only one or two drivers have scored it —
  then how many drivers have taken it. Newest first, best rated, most downloaded
  and fastest verified lap are all still in the sort menu.
- **Setup names are no longer sliced off mid-word.** In the Setups rail the name
  had one line and no ellipsis, so "Circuit de Spa-Francorchamps — LMP2_ELMS —
  …" simply stopped, hiding the part that told two setups apart. Names wrap to
  two lines now, and the track is dropped from the headline — saved tunes are
  auto-named after their track, and the chip below the name (or the filter above
  the list) already says which circuit it is.
- **The row reads in the order a driver decides in.** The handling tags — the
  only thing on a row that answers "will this suit the way I drive" — get their
  own line, the track, car and class recede to a filing label, and the
  uploader's own notes step up from a dim italic footnote to readable text. A
  track or car you have already picked stops repeating itself on every row.
  "Get again" is now a quiet button: the accent is kept for setups you have not
  tried.

## 0.73.0 — 2026-08-17

### Added

- **A "Public" button on every saved setup.** Publishing a tune to the community
  board was reachable only by opening Share and picking the right option out of
  several — the menu is there to send a file to a teammate, and publishing was
  hiding inside it. Each saved setup now carries its own Public button that goes
  straight to the publish dialog. Share keeps everything it had, and its
  description now says what it actually offers.
- **The Setups screen asks for your feedback.** A dedicated dialog on the
  community list, for an idea or a problem with setups specifically. It goes to
  the same inbox as the Suggestions tab, tagged so it can be read in context
  rather than guessed at.
- **A nudge to share what you have.** If you have saved tunes, the Setups screen
  now says so and explains what publishing one does — your name on the community
  board, ratings and downloads, and a quicker field. It is a prompt, not a
  nag: it does not claim your setups are unshared, because proving that would
  take a per-setup cloud check the screen does not do.

### Changed

- **The admin overview reports on the setup library.** Three tiles: how many
  drivers have created setups (and how many are shared right now), how many
  drivers have verified pace on a shared setup, and how often setups are
  downloaded — all-time, the last 30 days, and by how many distinct drivers.
  Until now the Admin tab could say how many people were using the app but
  nothing about whether the setup library was doing its job.

## 0.72.1 — 2026-08-17

### Fixed

- **Driver names that arrive already shortened are no longer shortened twice.**
  LMU writes its AI roster as "D. Fisher", and plenty of league entry lists do
  the same. Setting the standings names to the "Matt.H" style then cut the
  surname off a first name that was already an initial, leaving "D..F" — two
  dots and two letters, naming nobody, on every AI car in the field. There was
  no width that could fix it: the name had been thrown away before the column
  was drawn. A name like that now falls back to the "M.Haskins" style, which is
  the most it can carry, and real first names are untouched — "Matt Haskins" is
  still "Matt.H".

### Changed

- **The standings tower starts wider.** The driver cell carries the class tag,
  the manufacturer badge and the DR/SR rating pair as well as the name, and
  those hold about 82px whatever the name is. At the old default width that
  left barely enough for "#23 " and six letters, so the tower clipped the
  column it exists to show — most visibly since the rating marks started riding
  the abbreviated name styles in 0.72.0. It now opens at 560px instead of
  474px, and all 86px of that goes to the name: full names like "Sebastien
  Loeb-Martin" and "Jan Van der Merwe" fit without cutting. If you prefer the
  narrower tower, drag its side edge in — a width you have set is remembered
  and is not overridden by this, so a tower you have already sized stays
  exactly where you put it.

## 0.72.0 — 2026-08-17

### Changed

- **Your car on the track map now wears the Apex colours.** It used to be a
  white dot with a thin cyan ring, which is easy enough to find on an empty lap
  and genuinely hard in a train of same-class cars — white is just another
  colour once there are twelve dots on a circuit. Your marker is now painted in
  the cyan-purple-magenta brand gradient, sits a touch larger than the field,
  and carries a white edge with a brighter cyan halo outside it. It is the only
  multi-coloured dot on the map, so "which one is me" is answered the moment
  your eye lands on it, whatever class you are in.
- **The driver and safety rating badges stay on when names are abbreviated.**
  Setting the standings tower to surnames or forenames used to strip the DR
  plaque and the safety badge off every row, on the reasoning that the marks
  were stealing width the shortened names needed. In practice they bought the
  names almost nothing — rows still ran out of room at the same place — while
  the ratings, which are half of what identifies a driver, disappeared for
  anyone not using full names. Both marks now ride every name style, and the
  cell clips whatever will not fit rather than trading one for the other. Full
  names draw exactly the row they always did.

### Added

- **A shared setup is now linked to the lap it was driven on.** When you upload
  a board lap, the trace carries the fingerprint of the setup you drove it with,
  and the server ties it to your own published setup if you have shared that
  tune. Nothing changes on screen yet — this is the groundwork for the Training
  section, where studying someone's fastest lap will also let you take the car
  that set it, not just watch the inputs. Only your own setups are ever linked,
  and laps recorded before setup stamping simply never link.

## 0.71.1 — 2026-08-16

### Fixed

- **The drawn widgets are now sharp on big screens and 4K streams.** The track
  map, radar, pedal traces, motion box and speedo cluster are drawn rather than
  laid out in text, and they were being drawn at one size and then magnified to
  another — so on a 4K TV, or a stream watched back on one, they looked soft and
  slightly pixelated while the text beside them stayed crisp. It never showed up
  on the PC the overlay was set up on, because at normal size there is nothing
  to magnify. They are now drawn at the size they are actually displayed at,
  wherever that is: scaled up in game, on a high-DPI screen, or in a 4K OBS
  source. Nothing to turn on, and no change to how anything is laid out.
- **Scaling a widget in game re-sharpens it straight away.** Dragging a corner
  to make a widget bigger left the drawn ones on their old, now-magnified
  artwork — about half a second behind for most, and permanently for the track
  map. They now re-cut their artwork as soon as the handle is released.

### Changed

- **The OBS guide now sets the Browser Source to your output resolution.** It
  had always said 1920×1080, which on a 4K stream hands OBS a 1080p image to
  stretch to 2160p — detail no bitrate can put back. The guide now gives the
  size to use for 1080p, 1440p and 4K, and explains why it is the setting that
  decides whether the overlay is sharp on a big screen.

## 0.71.0 — 2026-08-15

### Added

- **Spectators now get the focused car's cockpit telemetry.** Watching a race —
  a team event, a mate's stint, directing a broadcast — the speedo cluster and
  the input traces used to sit empty, because gear, revs and pedals only came
  from the car driven on this PC. LMU actually publishes that telemetry for
  every car in the field, so when nobody is driving here the overlays now
  follow whichever car has the broadcast focus: gear, revs, the rev limit and
  speed on the cluster, and live throttle, brake and steering — including
  TC/ABS intervention — on the traces. Switch the camera to another car and
  the overlays switch with it. Proven live mid-race on a spectated LMP2 before
  it shipped.
- **Only what is real is shown while spectating.** The sim does not publish
  tyres, fuel level, temperatures or damage for a car you are not driving, so
  those widgets show "—" rather than a number nobody measured. Driving is
  untouched: your own car's telemetry path is exactly what it was.

## 0.70.1 — 2026-08-14

### Fixed

- **The game no longer freezes for a moment every minute.** On some PCs the
  sim takes just over a second and a half to hand over its installed-car list
  — the payload the standings widget reads once to put a manufacturer badge on
  each row. The overlay's patience ran out at exactly a second and a half, so
  on those machines the answer never arrived, and the overlay asked again
  every 60 seconds — and every time it asked, the sim visibly hung while it
  built the reply. The overlay now waits as long as that one request needs,
  keeps the answer, and never asks twice. Cars the sim's own list cannot name
  (some custom liveries) are remembered as unknowable instead of being asked
  about again.
- **A stutter in the sim can no longer snowball.** When the game briefly stops
  answering (loading into a session does this for a few seconds), the overlay
  used to keep sending its regular requests anyway, piling dozens of them onto
  the game right when it was busiest and stretching the stall out. Each poll
  now waits for its previous request to come back before sending the next, so
  a busy moment in the sim stays exactly as long as the sim needed.

## 0.70.0 — 2026-08-14

### Changed

- **The Apex Overlay System is now a subscription — £4.99 a month, with the
  first 7 days free.** Building this has become a real piece of work and
  keeping it running costs real money, so from this release a new account
  starts a free trial, and the app asks for a card up front so nothing breaks
  on day 8. Cancel any time before then and you pay nothing. Everything is
  handled by Stripe on Stripe's own pages — the app never sees your card.
- **If you are already using the app, nothing changes for you.** Every account
  that existed before this release has been given free access permanently.
  You will not be asked for a card, you will not be charged, and no overlay
  you use today stops working. If you are in a league with us, that is what
  free access is for.
- **Settings now has a Subscription card.** It shows how your account is
  covered — free access, trial, or paying — and takes you to Stripe's billing
  page to change a card, see invoices, or cancel. It only appears once you are
  signed in.
- **The app needs to be signed in to run.** The subscription is what unlocks
  it, and the app cannot tell whether you are entitled without knowing who you
  are. If your internet drops, a confirmed subscription keeps working offline
  for three days, so a race weekend away from home is not a problem.

### Added

- **League codes.** If you race with Apex & Chill, we can hand you a code that
  turns free access on for your account. Redeem it on the subscribe screen —
  there is a box for it under the payment button.

### Fixed

- **The app could close itself when it shut a chat connection down.** If a
  Twitch chat socket was still connecting at the moment the app tried to close
  it, the error had nowhere to go and took the whole app with it. It has
  probably always been able to happen; it started happening often enough to
  notice now that losing access stops the server. Both halves are fixed: the
  error is caught, and a half-open connection is cut rather than asked
  politely.

### For league staff

- **The Admin tab is now four sections instead of one very long page.**
  Overview, Members, Billing and Feedback, behind the same segmented control
  the Setups page uses, and it remembers where you were. The tab was answering
  four unrelated questions stacked on top of each other; now each has a home.
- **A Billing section, with the numbers that decide whether any of this
  works.** How many people ride free, how many are on trial, how many pay,
  what that is worth a month, and twelve months of revenue and churn.
  Revenue counts live subscriptions only — a trial is worth nothing until it
  converts, and a failed payment is money that has not arrived — because a
  flattering number is a useless one. A month with no subscribers to lose is
  left blank on the churn chart rather than drawn as 0%.
- **Free access is now managed from the driver's own row.** Every account in
  the Drivers list carries a control showing how it is covered, and setting
  someone back to Paying is how you end free access when they leave the
  community. Accounts with a live Stripe subscription show their status as
  text instead — comping someone who is already paying would leave them
  charged and free, and cancelling a card is Stripe's job, not this panel's.
  The separate list of comped accounts has gone: it said less than the roster
  does and disagreed with it the moment either changed.
- **The version list no longer runs off the bottom of the card.** Sixty-odd
  builds have shipped and every beta earned a row. It now shows the top six
  with a "Show all" toggle, and says how many builds and drivers are folded
  away rather than quietly dropping them.
- **An admin can no longer lock themselves out of the Admin tab.** The tab is
  where free access is granted, and it sat behind the subscription gate — so
  an admin whose own access lapsed could not reach the one tool that would
  restore it. Being an admin is now enough on its own.
- Ships as `supabase/migrations/0007_billing.sql` and
  `0008_billing_admin.sql`, plus four Supabase edge functions. The revenue and
  churn charts are computed from each subscription's lifetime rather than from
  a nightly snapshot, so there is no job to keep running and no history to
  lose.

## 0.69.1 — 2026-08-14

### Fixed

- **Positions gained now mean positions in your class.** The ± column on the
  standings tower counted every car you got past, whatever it was — so a GT3
  driver working through a Hypercar, or a Hypercar lapping through GT3
  traffic, showed places gained in a race they weren't in. It now scores you
  against your own class only: where you started among your classmates
  against where you are among them now. In a single-class race nothing
  changes.

## 0.69.0 — 2026-08-14

### Fixed

- **Your wheel can no longer quietly disappear mid-race.** Some wheels'
  software rebuilds the controller it shows to Windows after a USB power
  blip, and the app was left listening to the old one — which kept
  pretending everything was fine while reporting nothing. No error, no
  sign, just MFD buttons that stopped doing anything until you found the
  Scan button. The app now checks every few seconds that the wheels it is
  listening to are still the wheels that exist, and reconnects by itself
  the moment they differ. You should never need the Scan button mid-race
  again.
- **A button held down while the wheel reconnects no longer fires by
  itself.** Reconnecting used to treat anything already pressed as a
  brand-new press.

### Added

- **The bindings page finds your wheel on its own.** It scans the moment
  the page opens instead of waiting for you to press "Scan for wheels",
  and the readout updates by itself when a wheel appears, vanishes, or
  comes back.
- **"Reconnect wheel" is now a bindable action.** Put it on a keyboard
  key, a Stream Deck button, or a button on a second device (a button
  box), and it does exactly what the Scan button does — with the result
  shown as an in-game notice. One honest caveat: a button on the wheel
  that lost its connection cannot deliver the press, so bind it somewhere
  that stays alive; the automatic reconnect above is the real safety net.

## 0.68.2 — 2026-08-14

### Fixed

- **YouTube chat no longer runs out three hours into a stream.** The app was
  asking YouTube for new chat messages every five seconds, and a long stream
  could exhaust what YouTube allows an app in a day — after which chat simply
  stopped arriving until the following day. It now holds one connection open
  and YouTube pushes messages down it as they are posted, which is what Google
  recommends for exactly this. Messages also show up faster than a
  five-second poll could ever manage. If the connection drops it picks up
  where it left off rather than replaying what you have already seen.
- **The app stopped quietly asking YouTube what you were streaming, all day.**
  Once a minute, whether or not you were live and whether or not chat was even
  on screen, it checked for an active broadcast — a steady, pointless drain
  from an app sitting idle in the background. It now looks
  every five minutes while you are off air, not at all while a chat is already
  running, and immediately when a chat ends and there might be a new one to
  find.

## 0.68.1 — 2026-08-12

### Fixed

- **Setup saves work when Steam lives on another drive.** The app finds your
  LMU install by asking Steam itself (the registry) where it is, instead of
  only looking under `C:\Program Files`. A Steam installed on D:\ (or anywhere
  else) meant every "Save current setup" failed with a red FAILED button while
  the rest of the app worked fine — applying setups, telemetry, overlays all
  use the sim's own connection and never noticed. Found by a beta tester at
  Barcelona, first save he ever tried.
- **When a setup save does fail, the dialog now says why.** The reason used to
  hide in a tooltip on the FAILED button for 2.5 seconds; now it appears in the
  dialog and stays put, and the app logs it too.

## 0.68.0 — 2026-08-12

### Changed

- **The league's setups sit beside the race engineer now, not under
  everything.** Maximise the panel and the Setups tab uses the whole window:
  the car's settings on the left, the engineer in the middle, and Community
  setups as a column of its own on the right — visible the moment you open the
  tab instead of two screens down past your own library. Narrow the window and
  it folds sensibly: the community list moves under the settings, then to a
  single column, and it stays above your library at every size. In a column
  each shared setup reads as three lines — who made it and their pace, what
  it's for, then Get and Rate — and the list scrolls inside its own card so the
  page never runs away from you. With the sim closed, the community list takes
  the space the engineer would have used rather than leaving a hole.
- **Community setups follow the exact car you are in, not just its class.**
  With the sim running, the Community list now shows only what was published
  for your car at your track — a class-mate's tune does not load onto a
  different car, so a GT3 list full of other manufacturers was noise. It also
  keeps up: swap cars in the garage, or move to another track, and the list
  re-filters itself instead of staying pinned to wherever you were when the
  panel first saw the sim. Tracks are matched on the sim's own setup folder,
  so two layouts of one circuit no longer bleed into each other. With follow
  turned off there is now a **Car** filter beside Track and Class, and every
  row carries the car it was made for.

### Fixed

- **The relative panel and the standings agree about the car behind you.**
  The relative was estimating that gap — road distance divided by your lap
  average — which is wrong by however much the stretch between you differs
  from an average lap: measured against a captured field, anywhere from 30%
  short for a car in a slow corner to 50% long for one on a straight. It now
  reads the sim's own timing, the same number the standings tower uses, so
  the two can no longer contradict each other. The same fix applies to
  rFactor 2.

## 0.67.1 — 2026-08-12

### Added

- **The Setups tab explains itself now.** Open it for the first time and a
  short walkthrough introduces the tab in six steps: that the car on screen is
  the one the sim is holding rather than a file, what the padlocks and amber
  dots are telling you, how the race engineer stages changes instead of
  applying them, what the library files away for you, and how a community
  setup’s stars and verified pace are earned. It appears once, on the Setups
  tab only — never on the way to your overlays — and closing it any way you
  like counts as read. It also waits its turn behind the release notes after
  an update rather than landing on top of them, and it reads perfectly well
  with the sim closed. **How it works**, beside the Setups title, brings it
  back any time.

## 0.67.0 — 2026-08-12

The setup release. The Setups tab stops being a placeholder and becomes the
whole car: a live editor for every setting the garage has, a race engineer who
speaks in intent rather than clicks, a library of your own tunes filed by track
and car — and, new in this release, the league's setups shared between all of
you, with the pace beside them read from real laps instead of typed in.

### Added

- **The Setups tab is real: a live editor for the whole car.** Every setting
  the garage has — 170 of them on a GT3, from tyre pressures and camber per
  corner to third springs, diff ramps and gear stacks — laid out across the
  same six pages the game uses (Basic, Powertrain, Wheels & Brakes, Suspension,
  Dampers, Chassis & Aero). It is the same car the sim is holding: drag a
  slider here and the garage screen moves before you look up; change something
  in the game and the panel shows it within a second. Values the ruleset fixes
  show a padlock, values your car simply doesn't have don't appear at all —
  an LMP2 never sees an ABS row — and an amber dot marks anything that differs
  from your saved setup file, exactly like the game's own asterisk.
- **Every control explains itself.** The ⓘ next to each setting says what the
  part physically does and which way to turn it for which handling change —
  camber's tread-temperature window, why rear toe-in calms the car, what a
  third spring is actually for. Written once, true for any car.
- **A race engineer's panel.** Ten intent sliders — front turn-in, rear
  traction, top speed, softer over kerbs, braking stability and friends — each
  moving a weighted set of real settings at once. Nothing touches the car
  while you drag: affected rows preview old → new, the count says what's
  staged, and one Apply sends the lot (Revert forgets it). Settings the
  ruleset locks are skipped and say so. On a Hypercar the same sliders know
  about torque split; on a GT3 they simply don't reach for it. Apply and Revert
  sit visible from the start — disabled until there is something to send — and
  when changes land on pages you are not looking at, those tab buttons glow
  amber until you apply or revert, so a staged edit can never hide behind the
  tab you happen to have open.
- **A setup library.** Below the editor: save the car exactly as the garage
  holds it, name it, tag it Race or Quali, give it a colour, and it files
  itself under the track and car it came from. Filter by any of those; sort by
  newest, name — or by **your best clean lap** on that track in that class,
  pulled live from your lap database so the number never goes stale. The sim
  itself writes every file (it alone knows a setup file's full truth), and the
  app keeps its own copies where the game can never rename or prune them.
- **Load a tune, and see it before it lands.** Pick a saved setup and hit Load
  and it stages in the editor rather than silently changing the car: every row
  previews its old → new value, and Apply sends the changes setting-by-setting
  down the one path the game's own setup screen provably repaints for. Nothing
  touches the car until you press Apply, so loading is free to inspect and back
  out of — with a warning first when the tune was saved for a different car or
  circuit.
- **Share a tune — as a file, or straight into a chat.** Share hands you the
  raw .svm to send to a teammate: "Save as file…" for everything else, and
  "Copy file — paste into Discord / WhatsApp" to put the .svm on your clipboard
  so Ctrl+V drops it into any chat that takes attachments. It works in any LMU
  install, whether they run this app or not, and Import files a received .svm
  straight into your library.
- **Community setups — share your tunes, and grab everyone else's.** A new
  card on the Setups tab lists every setup the league has published, and with
  the sim running it automatically follows the car and track you're in (a
  "Follow my car & track" toggle brings back manual filters). Share any
  library entry with the new "Publish to the community…" option: write a note
  ("my race setup for Spa — give it a try"), and the app suggests character
  chips read from the setup's own numbers — Sharp turn-in, Stable & safe,
  Low drag, High downforce and friends — which you can adjust before it goes
  up. Unpublish any time; your local files are never touched.
- **Downloads land where you actually need them.** Get a setup and the .svm
  is written straight into LMU's own setup folder for that track — it appears
  in the game's setup screen, no restart — and filed into your library so you
  can stage and Apply it from the panel like any of your own.
- **Ratings you can trust: stars, gated on proof.** Only drivers who have
  downloaded a setup can rate it (1–5 stars), never its author, and every
  pace shown next to an opinion is read from the lap database, never typed.
  Better still, every lap you record from this build on quietly remembers
  which setup it was driven on — so when your best clean lap was set on the
  very setup you're rating (or publishing), the card marks it with a ✓ as
  driven on that exact setup. Laps from before this build can't prove what
  the car was running, so they show as your plain track best, dimmed and
  labelled — shown, but not sworn to.
- **The Setups tab shows YOUR car — in your livery.** The car card pulls the
  game's own 3/4 studio render of the exact car sitting in the garage, liveried
  as it really is, and swaps it the moment you change cars. It is the same
  artwork LMU's livery selector uses, served by the game itself, so every car
  and every skin is covered without shipping a single image. A neon cutaway
  render stands in whenever the sim is closed.
- **Custom skins show their real paint, too.\*** If the car in the garage is
  wearing one of your own liveries, the card shows the same studio render the
  game's event and livery screens show — your actual paint, not the bare
  carbon template. The render comes from LMU's online service using the sim's
  own sign-in, so it needs the game running and logged in; stock liveries keep
  coming from the game's local artwork exactly as before, and if the service is
  out of reach the card quietly falls back to that stock art. If more than one
  of your teams has a paint for the same car, the newest upload is shown.

  \* **Experimental.** First release of the online-livery path — if the card
  ever shows the wrong paint (or none) for a custom skin, that's a bug worth
  reporting.
- **It costs nothing until you open it.** The tab polls the sim only while it
  is on screen and stops the moment you switch away or minimise — no timers,
  no frames, no requests from a closed tab.

### Fixed

- **Setups save into the right track folder.** The sim will happily write a
  setup into any folder it is told, including the wrong track's — where the
  game's setup screen for your actual circuit would never show it. The app now
  asks the sim itself which folder the current track saves under, the same
  answer the game's own save dialog uses.
- **Per-widget mode changes from the control panel now actually save.** The
  settings handler silently dropped them — only a bound hotkey could ever
  switch a widget's mode.


## 0.66.3 — 2026-08-11

### Added

- **The speedo cluster comes in designs — first up, a real LMP2 dash.** A new
  Design dropdown on the Speedo Cluster card picks the cluster's whole look:
  the familiar twin-rev-bar cluster stays the default, and "LMP2 — Cosworth
  CDU" redraws it as the boxy, mono-spaced display an actual LMP2 runs. Big
  gear glyph, running lap time that holds your finished lap (gold on a
  personal best), signed live delta, fuel and energy row, TC / brake bias /
  TC cut boxes that flash green the moment you step a setting, tyre pressures
  and temps in the centre grid, brake and throttle strips along the floor —
  and the full-width shouts: PIT SPEED LIMITER (going red the moment you're
  over the limit) and ENGINE STALL with your clutch beside it. The choice
  applies live in OBS and in game, no reload; `?design=lmp2` pins it on a
  single Browser Source. More GT3 and prototype designs to come.

### Fixed

- **Abbreviated driver names now actually fit — the rating marks stand aside
  for them.** Picking "M.Haskins" or "Matt.H" barely changed what you could
  read: the DRIVER column is 138px of content and the marks in it — class dot,
  car badge, DR plaque, driver badge — hold 82px of that, so shortening a name
  moved the ellipsis by about two characters and every row still read
  "#7 K.Ko…". Abbreviating is you saying the NAME is what identifies this grid,
  so it now costs the two rating marks and keeps the car badge: 48px back, and
  the names read in full. Nothing changes for anyone on the default "in full"
  setting, and the ratings are still drawn in the relative panel, which is the
  panel that answers who the car beside you is.
- **The NAMES and DECIMALS settings reach OBS Browser Sources.** Both were
  dropped in transit: the appearance the server hands to browser sources is
  rebuilt field by field, and these two were never added to that list, so a
  source drew full names at three decimals whatever the panel said. The in-game
  layer is pushed the settings directly and honoured them all along — which is
  why the tower could show one thing in game and another in OBS at the same
  time.
- **Switching the speedo back to the Apex design works without a restart.**
  Picking the default design (or any widget's default mode) removed the stored
  choice, but the overlays only ever heard about modes that were SET — a
  removed one was never delivered, so the cluster stayed on the LMP2 dash until
  the app was relaunched. The overlays now treat a vanished entry as "back to
  the default" and rebuild on the spot, live in OBS and in game.
- **The pit limiter no longer sticks on the cluster after you leave the car.**
  The ESC and garage screens freeze the sim's telemetry block at its last
  values, so a limiter that was on when you stepped out kept reading as on —
  the cluster sat glowing purple with the LIMITER chip lit until you drove
  again. The limiter reading is now dropped while the sim says you're in its
  menus (the same signal the LMP2 dash's banners and the race-control callouts
  already respect), so the cluster returns to a live state the moment the data
  stops being live.
- **A telemetry frame without a player block can no longer freeze the Apex
  cluster mid-paint.** The LMP2 design already guarded against it; the Apex
  design now skips such a frame cleanly instead of stopping at whatever it last
  drew.
## 0.66.2 — 2026-08-11

### Added

- **Choose how precise the standings GAP column is.** Settings → Overlays →
  Standings now has a DECIMALS control: thousandths (`+1.234`, what the tower
  has always shown and still the default), hundredths (`+1.23`) or tenths
  (`+1.2`). The third decimal changes every single frame whatever the cars are
  actually doing, so at a glance mid-corner it is movement that means nothing —
  at one place the number only moves when something has happened. The column
  also gives back the width it no longer needs, and that width goes straight to
  the driver names, which is the one column in the tower with none to spare.

- **Choose how driver names are written.** A NAMES control in the same card,
  with the three forms spelled out as they will appear: `Matt Haskins` in full
  (the default, unchanged), `M.Haskins`, or `Matt.H`. Which half of a name
  identifies a driver is a fact about the grid, not something the app can
  guess — a league that races by first name wants one, a broadcast wants the
  other — so it is now yours to set instead of ours to assume. A name with no
  space in it is left alone, a two-part surname keeps both parts
  (`J.Van der Merwe`), and the name in full is always on the row's tooltip, so
  abbreviating hides nothing. The fastest-lap banner follows the same setting,
  so a driver is never named two ways on one panel.

  Both controls also ride the `?standings=` parameter for OBS sources —
  `?standings=all,decimals=1,names=surname`.

### Changed

- **The "YOU" tag is gone from your standings row.** Your row is already
  unmistakable — the cyan position number, the bold name, the full-strength
  text and the accent down the edge — and the tag was the one thing in the
  DRIVER column that pushed a row's contents sideways out of line with every
  row above and below it. A tower is read by running your eye straight down it,
  and a single row that steps out of the column costs more than the word was
  buying.

## 0.66.1 — 2026-08-10

### Changed

- **Minimising is just minimising now.** The notification-area icon is gone
  entirely. Since 0.65.0 the minimise button made the panel vanish into the
  tray overflow flyout — the little hidden-icons panel by the clock — which
  read as the app disappearing somewhere weird rather than as a minimised app.
  The window now behaves like every other app on the machine: minimise puts a
  button in the taskbar, clicking it brings the panel back, closing the window
  shuts the whole app down. Everything still runs while it is minimised — the
  server, the in-game overlays and lap uploads never lived in that window.
  "Launch on startup" now starts the app minimised to the taskbar.

## 0.66.0 — 2026-08-10

### Added

- **Every driver's rating badges, live in the panels.** The Bronze→Platinum
  rank plaques from the game's lobby — Driver Rating and Safety Rating, tier
  and all — now appear beside the names of every connected driver in an online
  session. The relative panel carries the full pair (DR then SR, the lobby's
  order), because "who is this car alongside me and how do they drive" is
  exactly what that panel is for. The standings tower carries the DR plaque
  alone: the pair measurably cost every row half its driver name, and the
  tower is the performance ladder, so the performance rating is the one that
  earns the space. Hover either plaque for the full reading.

  How it works, plainly: the ranks live behind the game's own online service,
  not in anything it publishes on your PC — so the overlay signs in exactly the
  way the game's lobby does, using the same Steam ticket your running game
  already hands out, and asks for the drivers in your session by name. Only
  ranks come back (the service keeps everyone's actual rating numbers private
  to their owner, which is why the panels show shields and not numbers — there
  are no numbers to show). Nothing is stored, nothing extra is sent, and if
  the service is unreachable — or a driver has no racecontrol account — those
  badges simply don't appear and the rows render exactly as they did before.
  AI drivers never get a badge: ranks are only looked up for the humans the
  server lists as connected, so a roster name can never wear a real person's
  shield.

## 0.65.2 — 2026-08-10

### Changed

- **Minimising always goes to the notification area again.** The "Minimise to
  tray" switch introduced in 0.65.0 is gone: its off position bought nothing
  but a taskbar button for a window whose whole job carries on while nobody is
  looking at it, and any install where it ended up off read as the app having
  stopped living in the tray. The tray icon is now always there, minimise
  always sends the panel to it, and nothing slows down while it is away — the
  server, the in-game overlays and lap uploads run outside the panel window.
  "Launch on startup" is unchanged, and still brings the app back straight to
  the tray after a boot.

## 0.65.1 — 2026-08-10

### Fixed

- **Reopening from the tray no longer brings back a dead panel.** Opening the
  app again after minimising it could bring up a window that painted but
  ignored every click — it looked frozen, and only quitting from the tray and
  relaunching recovered it. Windows had been asked to restore the window in an
  order it can't honour (un-minimise while still hidden), which left the window
  believing it was on screen while the OS had never actually put it back. It is
  now shown first and restored second, which Windows honours every time.

- **Reopening while the sim is running now puts the panel in front of it.**
  Opening the app from its icon mid-session used to leave the panel behind the
  game where it appeared to have not opened at all — Windows refuses to hand
  focus across processes, and asking politely just flashes the taskbar. The
  panel now lifts itself above everything for the moment it opens, so "open
  the app" means the app is what you're looking at.

## 0.65.0 — 2026-08-10

The release the app stops being a window you have to manage.

### Added

- **Driver badges in the standings and relative panels.** The safety badge LMU
  shows beside names in an online session — Rookie, Good Driver, Trusted Racer,
  the contact Warning, plus the special grants like the Studio 397 mark — now
  sits between the car's brand and the driver's name in both tables, using the
  game's own artwork. It is the same fact the game shows in its own entry list,
  read from the game on the same PC (`/rest/multiplayer/teams`), so the panels
  and the sim can never disagree about who wears what. Hover a badge for what it
  means.

  That badge is deliberately the whole feature. The Driver Rating and Safety
  Rating **numbers** live behind the game's authenticated online service — the
  game itself only shows them on its lobby and profile screens, never in-session
  beside a name — so the overlay shows exactly what the game publishes locally
  and invents nothing. Most drivers carry no badge at all, and their rows render
  exactly as before; offline and AI sessions show none, because the game grants
  none there.

- **It opens full screen.** The panel now maximises on launch instead of opening
  at a fixed 1180×820 in the middle of the screen. The Hub's nav — five tabs, the
  mode toggle, the feed pill, the account chip — was always laid out for room it
  wasn't being given, and the leaderboard and lap tables have wanted the width
  since they arrived. Un-maximise and it still restores to the old size, so the
  small window is a choice rather than the starting point.

- **Launch on startup** (Settings → Application). Apex starts with Windows and
  goes straight to the notification area — the server is up, the in-game layer is
  armed and your laps are logging before you've opened the sim, with no window
  thrown over whatever you were doing at boot. Off by default; nothing installs
  itself into your startup without being asked.

- **Minimise to tray** (Settings → Application, on by default). The minimise
  button sends the panel to the notification area instead of the taskbar.
  Double-click the icon to bring it back, or use **Quit** there to close
  everything down.

  **Nothing slows down while it is away.** The telemetry server, the in-game
  overlays and the lap uploader all live outside the panel window and never saw
  it in the first place; the panel's own renderer is explicitly exempted from
  Chromium's hidden-window timer throttling, so the feed watcher and lap sync keep
  their normal tick rather than dropping to once a minute. Turning the setting off
  while the window is already hidden brings it straight back, and the first
  minimise says where the window went so it can't be mistaken for the app quitting.

### Changed

- **The pit flag stands off the edge of the standings tower.** The `P` on a car
  in the pit lane sat 3px from the panel border while the class subheader's car
  count and the fastest-lap banner directly above it stood 8px clear — against
  footage that read as the flag having fallen off the edge rather than as a tight
  column. It now uses the same 8px inset, and the column was widened to match so
  the gutter came out of the panel rather than out of the chip. The driver-name
  column gives up 5px for it.

- **The Fuel Planner card says it has been rebuilt.** A banner across the top of
  its card on the Overlays screen. A reworked widget is invisible to everyone who
  already made their mind up about the old one — a driver who switched the planner
  off a season ago never opens its card again — and the card is where the decision
  to use a widget actually gets made.

### Fixed

- **A second launch opens the app you already have running.** Double-clicking the
  desktop shortcut while Apex sat in the tray used to start a whole second copy,
  which then failed to bind the server port and reported it as busy — from the
  outside, clicking the icon appeared to do nothing except break the running app.
  The second launch now hands its request to the first one and brings the window
  forward.

## 0.64.0 — 2026-08-10

The release the Speedo becomes an instrument cluster, the Hypercar's own
controls arrive on the MFD, and a pit request finally works whichever button
you press it with.

### Added

- **The Speedo is now a full instrument cluster, and it lights up with the
  revs.** One widget carrying everything you read on a straight: speed and gear
  big in the middle, the four budgets in a pod either side — fuel and virtual
  energy on the left, projected lap and the hybrid battery on the right, each
  with its "≈ n laps" line — and a chip strip along the chin for the pit
  limiter, TC (with its power-cut and slip sub-settings), ABS and regen.

  The headline is the **illumination**. Two rev bars start at the bottom outer
  corners, climb the outer edges and meet head-on just above the speed, and the
  panel itself fills from the floor upward as the revs rise — green, through
  gold, into red, with both bars flashing white together at the moment to pull
  the next gear. A rev counter you have to focus on is useless at 300 km/h; the
  shift point has to be readable with your eyes still on the braking zone, and a
  panel that turns red underneath you is. Two things arriving at one point catch
  the eye in a way a bar filling up never did.

  The bands are fractions of your **own** car's rev limit, which is what lets one
  widget serve the whole field: a Hypercar at 9000 and a GT3 at 7200 go amber,
  red and shift at the same point in their own range.

  The battery is the Hypercar's ERS charge — the one that empties down a straight
  and comes back under braking — drawn as a proper battery glyph that **goes
  green and blooms whenever charge is flowing back in**. It is deliberately kept
  apart from virtual energy, which is the stint allowance that only ever goes
  down; showing one where the other was meant would have a driver lifting to save
  something that recharges itself. An arrow says which way it is flowing:
  ▲ DEPLOY or ▼ REGEN.

  Readouts your car or the feed does not have are hidden rather than shown empty
  — the battery on anything without a hybrid, virtual energy on a class with no
  energy budget, the TC chips outside LMU. An empty gauge is a claim; no gauge is
  not. Speed follows the app's kph/mph setting like every other panel, so the
  cluster and the pedal traces can never disagree.

- **Aid changes pop under the gear.** Step traction control, brake bias, TC slip,
  TC power cut or ABS — in the MFD or on a wheel button — and the new setting
  appears under the gear glyph for a few seconds ("TC 9/11", "BIAS 56.5:43.5").
  The press gets its acknowledgement in the middle of the cluster, without the
  MFD widget on screen and without moving your eyes off the road. Latest change
  wins: work a control through three steps and the pop shows where you landed,
  not the journey.

- **The pit limiter turns the whole cluster purple.** The limiter is the most
  expensive thing to forget on a car, and it had one small cyan chip to its name.
  With the limiter on, the cluster's illumination now holds full-height Apex
  purple — a colour the rev range can never produce — so the state is unmissable
  in peripheral vision, exactly where a driver leaving the pit lane is not
  looking. The rev bars keep showing the revs; the chip still lights.

- **The prototype driving aids arrive on the MFD, as controls.** Regen, front
  anti-roll bar, rear anti-roll bar and brake migration — the rows only a
  Hypercar, LMP2 or LMP3 has, which is why a GT3 never shows them. All four read
  live and all four step from the widget, from a wheel button, or from the MFD
  cursor's ▲ ▼ + −, exactly like traction control and ABS already did. Brake
  migration reads as the percentage the in-car MFD shows, not a raw step index,
  and its `+` raises the number you are looking at.

  **This needs the keys writing once.** Open the LMU bindings section of the
  control panel with **Le Mans Ultimate closed** and press Apply — eight new rows
  are waiting there — then start the game so it picks them up. The game rewrites
  its own key config when it exits, so a write made while it is running would be
  thrown away; the app refuses to write in that state rather than let you think
  it worked.

  One row behaves differently and it is worth knowing why. **Regen is the only
  control the game publishes no live value for anywhere.** Its number comes from
  the garage, which is right until you change it and then stale — so the row shows
  a dash once anything has moved it, rather than a figure it cannot stand behind,
  and gets a real number back next time you visit the garage. The + and − work
  normally; it is the reading that is unreliable, not the control.

- **Settings are shown in the sim's own words** where it has one — `200kW`, `P6`,
  `1.5% F` — rather than a step index. The index is still the fallback when the
  two sources disagree about which step they are describing, because a confident
  label on the wrong setting is worse than a number.

### Changed

- **The PIT REQUEST row reads the sim, not its own memory.** LMU publishes the
  pit request on its standings feed, and the MFD row now shows that reading
  directly: book a stop with the game's **own** wheel bind, with Apex's bound
  button, or from the row itself, and it flips to **YES** either way — and flips
  back when the game cancels it, since LMU treats the request as a toggle.
  Previously the row only knew about presses made through Apex, which is why a
  button bound inside LMU never moved it.

  One reminder falls out of this: keep the request on **one** binding — either
  LMU's own controller bind *or* Apex's — because the same physical button bound
  in both places will now toggle the request twice per press.

- **Pit-request confirmations live in the Race Control bar.** Instead of a
  floating pop-up, Race Control shows a steady green **PIT REQUESTED** while the
  sim says a stop is booked — whoever booked it — and flashes an amber **PIT
  REQUEST CANCELLED** for four seconds when it is toggled off out on track.
  Driving into the lane consumes the request quietly, with the existing PIT ENTRY
  countdown taking over inside 900 m, and the cancelled flash never sits over a
  limiter warning. The red failure notice still appears when a press achieved
  nothing.

- **The Fuel Planner is offline while it is rebuilt.** The widget shows a
  REBUILDING banner instead of its numbers. It stays in saved layouts — it says
  why it is empty and will come back in place when the rebuild ships.

### Fixed

- **Wheel buttons no longer go dead until you press "Scan".** If Apex started
  before your wheel was ready — a boot-with-Windows rig, or a base switched on
  after the app — it never looked for the wheel again, so every wheel binding
  silently did nothing. The MFD controls were the obvious casualty: ▲ ▼ + − on
  the wheel did nothing at all, and the only cure was the **Scan** button buried
  in Settings → Bindings. Apex now looks again by itself, both when it finds no
  wheel at startup and when a wheel disappears mid-session — a base power-cycled
  between sessions used to kill the bindings for the rest of the night. Plug a
  wheel in while Apex is running and it is usable within a couple of seconds. The
  **Scan** button still does the same thing on demand.

- **A bound button that can't do its job now says so, on screen.** Press your
  pit-request button, nothing happens, and the button reads as dead. It wasn't:
  the action was failing quietly and the reason only went to a log nobody has
  open while driving. Any bound button whose action fails now puts the reason
  over the sim in a small notice — for a pit request that is almost always
  *"Pit Request" is not bound to a KEY in LMU*, which the **LMU controls** card in
  Settings fixes in one click with the game closed. And when your button is bound
  in *both* places, Apex checks the sim's own request flag before crying wolf, so
  a press the game handled gets a quiet confirmation rather than a red error.

- **The track map no longer goes blank for good when you change its style.**
  Switching between the classic and brand looks could stop the map dead for the
  rest of the session, needing a restart to bring it back. A second, rarer version
  of the same fault — triggered by resizing the widget — is fixed too.

- **The MFD cursor no longer stops on a row that isn't there.** Scrolling the rows
  could land on an invisible entry where + and − did nothing. It was ABS: a
  Hypercar, LMP2 and LMP3 don't have it, so the widget correctly stopped drawing
  the row — but the cursor was working from the keys you have bound rather than
  from what the car in front of you actually offers, and you have ABS bound
  because you also race a GT3. The cursor now walks exactly the rows on screen, in
  the order they are on screen. Nothing changes for a car that does have ABS.

- **Demo mode drives like a car again.** The demo revs ignored the gear, so they
  sat pinned near the limiter and never sawtoothed — leaving the Speedo's shift
  band unreachable without a sim running — and demo published no driving-aid
  settings at all, so the MFD's aid section and the TC chips could only ever be
  seen empty. Both fixed. The pit menu stays empty on purpose: it is a read/write
  mirror of a real menu, and fabricating rows would give the MFD buttons that
  write to a sim that is not there.

- **What's New could open empty after an update.** Version numbers were compared
  with their prerelease tag treated as one lump of text, which holds up only
  while a beta series stays in single digits — "beta.10" counts as *older* than
  "beta.9" that way. This release is the first with a double-digit beta behind
  it, and anyone stepping over that boundary would have opened the app to a
  panel with nothing in it. Numbers are now compared as numbers, in the same one
  place the app's "have they seen this yet?" check reads.

### Worth knowing before you update

- **The cluster is wider than the old Speedo panel and keeps a fixed shape**, so
  it will need dragging back into place once in the in-game editor. Drag a corner
  to size it — the whole thing scales together, text included, so there is only
  one dimension to get right.
- The radar and the track map are **still separate widgets**, placed and switched
  on independently, exactly as they were in 0.63.1.

## 0.63.1 — 2026-08-07

### Fixed

- **The overlays now hide on the pit menu and car setup pages too.** 0.63.0's
  auto show/hide caught the ESC menu but left the overlays sitting over the
  garage pages — pit strategy, car setup — because the sim reports those
  screens differently. The overlays now read the sim's own "driver is in the
  car" flag as well, so every one of its screens hides them and getting back
  in the car brings them straight back. On a PC where that flag isn't
  readable, behaviour simply stays as it was in 0.63.0 — the overlays are
  never wrongly hidden.

## 0.63.0 — 2026-08-07

### Added

- **The overlays now appear and disappear by themselves.** Get in the car and
  they're on screen; press ESC, sit in the garage, or leave the session and
  they're gone — back the moment you drive again. No more toggling the
  overlay hotkey every session. Nothing to set up: leave **Show in game** on
  and it just works. If you preferred the overlays staying up everywhere,
  turn off **Auto show & hide** next to "Show in game". Edit layout always
  brings the overlays up so you can arrange them from any screen, and OBS
  Browser Sources are not affected.

- **A fastest lap for every class, not just the fastest car on track.** In a
  multiclass race the fastest-lap banner was always a Hypercar's lap — nothing
  to do with your race if you're in a GT3. The banner now shows one fastest
  lap per class, each in its class colour with the driver who holds it, and
  the purple BEST times in the tower mark each class's benchmark too. Want
  the old single-lap banner? Overlays tab → Standings card → **Fastest** →
  *Fastest overall* (OBS: `?standings=fastest=overall`).

- **The standings header can count your position in class.** A GT3 running
  35th overall can be leading its class — but 35 was the big number on the
  panel. Set **Position** → *In my class* (Overlays tab, Standings card) and
  the header reads `GT3 10 / 13` instead. The default is unchanged, and if
  the sim can't say what class you're in you get the overall figure as
  before (OBS: `?standings=pos=class`).

- **Every lap you drive now records how it was driven.** Throttle, brake,
  steering, gear, speed and G-forces are kept alongside the lap time, sampled
  every few metres, with sector splits for valid laps. Traces stay on your own
  machine (60 days), and only your best clean lap per track and class goes up
  to the league board with its time. Nothing changes on screen yet — this is
  the groundwork for the training feature, where you'll click a leaderboard
  time and see exactly where that driver brakes and gets back on the power.
  Laps driven from today onwards are the ones you'll be able to study.

### Changed

- **Your own row in the standings is now impossible to miss.** It carries a
  **YOU** tag, sits on a cyan tint bracketed down both edges, and keeps its
  numbers at full brightness while the rest of the field dims to context. The
  tag matters because colour alone can't do the job — the tint fades out as
  you wind the Widget background slider down, but the word stays. Hold the
  fastest lap too and the purple sits inside the cyan, so you keep both.

## 0.62.0 — 2026-08-06

### Added

- **Manufacturer badges in the standings and relative panels.** Every car's row
  now carries its maker's badge — the Ferrari shield, the Porsche crest, the
  BMW roundel — sitting between the class marker and the driver's name, the way
  a broadcast timing tower reads. The artwork is Le Mans Ultimate's own badge
  set, matched through the sim's car list, so every entry down to a custom team
  resolves to the right brand with nothing to set up; a car the sim can't name
  gets its neutral badge instead. The badges scale with the Text size slider,
  and OBS on a second PC gets them too — the overlay serves them itself rather
  than pointing at the game. Other sims and demo mode draw exactly the rows
  they always did.

- **Practice and qualifying now count your laps.** A race has always shown
  `LAP 1/16` at the top of the standings tower, but a practice session had no
  lap total to count towards, so that spot only carried the session name and the
  clock. It now counts the laps *you* have completed — `LAP 1` once the first
  one is in the books, `LAP 10` at ten — in exactly the place the race counter
  sits, with the session's name moved alongside it. It is your own tally, read
  off your row rather than the leader's, so a busy practice session with cars on
  every different schedule still tells you how much running **you** have done.
  The fuel panel's strip counts the same way.

## 0.61.0 — 2026-08-06

### Added

- **The standings GAP column can show the gap to the car in front.** It has
  always counted the gap to the leader of your class, which is the right number
  for a broadcast and the wrong one when you're racing the car you can see. On
  the Overlays tab, the Standings card now has a **Gap** setting: *To the
  leader* (unchanged, still the default) or *To the car ahead*, which shows the
  interval to the car directly in front of you in your class. Everything else
  about the column is the same — a class leader shows a dash, a lap down shows
  +1L — and hovering a gap tells you the other number. It works with any tower
  size, including one trimmed to a few cars: the interval is always to the car
  you're really chasing, not to whichever row happens to be above yours. OBS
  sources can pin it per source with `?standings=gap=ahead`.

### Fixed

- **Triple screens: you can put widgets on your side monitors.** If you run
  three screens *without* NVIDIA Surround, Windows treats them as three separate
  displays — and the in-game layer was only ever your middle one, so there was
  simply nowhere to drag a widget to. Nothing you could change in the sim or in
  the app would have helped; borderless windowed was never the problem. The
  layer now covers all three. Hit **edit layout** and drag anything where you
  want it: delta on the right screen, standings in the middle, tyres on the
  left. Edit mode outlines each monitor so you can see where one ends and the
  next begins, and a widget dropped in a gap between two mismatched screens is
  pulled back onto the nearest one instead of disappearing. **Your current
  layout doesn't move** — everything stays exactly where you put it, and if
  you're on one monitor or on Surround, nothing about this changes for you.

- **The overlay reached to the bottom of your screen.** It was actually stopping
  short by the height of your taskbar — about 48 pixels on a normal setup — so
  the widgets that sit along the bottom (tyres, pedals, damage) were riding
  that bit high, and the strip underneath them couldn't be used at all. The
  layer now covers the whole screen. Bottom-anchored widgets you've placed
  yourself stay put; if you've never moved them, they'll settle a little lower,
  where they were meant to be.

- **Plugging in a monitor mid-session no longer needs the overlay switched off
  and on.** Adding, removing or changing the resolution of a screen now resizes
  the layer straight away.

## 0.60.0 — 2026-08-05

Four things drivers told us about this week, all fixed.

### Fixed

- **Your track map no longer vanishes mid-session.** If the app decided the
  shipped circuit didn't match where your car actually was, it threw the map
  away and started learning again from scratch — usually somewhere in the
  middle of a stint, at a track that had been drawing perfectly fine, and it
  wouldn't come back the next time you loaded either. That check is gone for
  good. Once a circuit is on screen it stays on screen. **If you already lost a
  map this way, you get it back the first time you open this version** — nothing
  to delete, nothing to reinstall.

- **A cut on the last corner no longer voids your *next* lap.** The sim tells
  us about a track-limits cut up to 25 seconds after you take it, which is
  often most of the way round the following lap — so the lap that ran wide was
  going on the board clean, and the good lap after it was being thrown out for
  a mistake it didn't make. Every lap is now judged on its own cuts, using the
  sim's own record of which lap it charged. Nothing else about the rule has
  changed: a cut LMU charges you points for still voids the lap, and one it
  waves through still doesn't.

- **No delta, no track map and a blank car name on some PCs.** The app reads
  two separate data feeds from the sim, and one of them gave up permanently the
  first time Windows answered a routine question about it oddly — no error,
  nothing in the app to say so. Everything else kept working, which is exactly
  why it was hard to spot. If your pedals showed but your delta never armed and
  your map never drew, this was why.

### Changed

- **Widgets can be resized from the top and left as well.** Every widget now
  has handles on all four sides and both corners, so one that's ended up with
  its bottom edge below the screen can still be made smaller — previously the
  only handles were on the bottom and right, and if those were off-screen your
  only way out was resetting the whole layout. Anything already hanging off the
  screen is pulled back into view when you enter edit mode. Double-click any
  handle to reset that dimension, same as before.

## 0.59.0 — 2026-08-05

### Added

- **Every circuit now draws on your first lap — the track maps ship with the
  app.** The map has always been learned from your own car, because nothing in
  LMU will tell us the shape of the road, and that meant a lap of `LEARNING THE
  CIRCUIT — 62%` the first time you visited anywhere. But the positions the map
  is built from are the *sim's* coordinates, not your PC's, so a circuit learned
  on one machine is exactly right on every other one — the lap only ever had to
  be driven once, by anybody. So we drove them, and **32 circuits and layouts
  now ship inside the installer**: both Sarthe configurations, five Paul Ricard
  layouts, four Bahrains, three Silverstones, Spa and Spa Endurance, Monza and
  Curva Grande, COTA and COTA National, Fuji and Fuji Classic, Sebring and the
  School circuit, Lusail long and short, plus Daytona, Imola, Interlagos,
  Barcelona, Algarve and Laguna Seca. Fresh install, first session, no laps:
  the circuit is there.

  Nothing about learning has gone away — it is what covers a track that isn't in
  the box, and it always will be: a new season's circuit, a layout nobody has
  driven yet, a mod, rF2. Your own maps still win over the shipped ones, so a
  circuit you have already learned is still drawn from your lap. And a shipped
  map is not privileged: if your car disagrees with it for 200 m of road it is
  thrown out and relearned from you, exactly as a bad cached map always was, and
  it will not come back on the next launch.

## 0.58.0 — 2026-08-05

Everything below shipped to the beta channel as 0.58.0-beta.1 and beta.2 and
was proven in a live session before coming to stable.

### Added

- **Race Control widget — the calls the stock HUD makes, without the stock
  HUD.** Turn LMU's own overlays off and you also lose the moments race control
  talks to you: nobody says engage your limiter before the start, nobody counts
  the lights down, nobody tells you it's green, or yellow, or that the pit
  entry is coming up. The game publishes every one of those — we went and found
  where, in an instrumented race with deliberate rule-breaking — and the new
  widget gives them back: **ENGAGE PIT LIMITER** on the formation lap while
  yours is off, the start gantry lamp by lamp, a four-second **GREEN FLAG**
  (replaced by **LIMITER STILL ON** if that's the truer news), **FULL COURSE
  YELLOW**, a live **PIT ENTRY** countdown in metres once you've requested a
  stop — with a limiter alarm inside the last 150 m — and an S1/S2/S3 rail lit
  from the sim's own per-sector flags. Every prompt is the sim's own state, and
  the limiter prompts say nothing at all when the limiter can't be read
  (spectating, plain rF2) rather than guess at a race start. Find it in the
  overlay list as **Race Control** — it's on by default in the in-game layer.

- **Track Limits now warns you *during* the lap — while a lift can still save
  it.** The sim decides live whether the lap you're on still counts: it voids
  the time the moment you leave the road at a policed corner, holds a few
  seconds' grace to give the time back, and quietly restores the lap if you
  do — exactly what its own HUD shows as the yellow "calculating" that turns
  green. That verdict now reaches the Track Limits widget as it happens. The
  instant the time is void the panel lights up — an amber **EVALUATING** chip
  with the whole box glowing and breathing, built to catch the corner of your
  eye at racing speed — and if you lift in time it simply goes quiet, lap
  saved. Only when the sim stops being willing to forgive does it harden into
  a steady red **LAP INVALID**, which stands until you start a lap that
  counts. Loud while there's something to do, calm once there isn't. No more
  finding out at the line.

## 0.57.7 — 2026-08-04

### Fixed

- **Le Mans laps score now.** It was the last circuit that always came back
  "these laps can't be scored against the reference", on the pace widget and on
  the league board alike, and the reason was a missing fact rather than a bug:
  Circuit de la Sarthe has two layouts, both 13,626 m on paper, and the overlay
  had never been told what the second one calls itself. Every other way of
  telling them apart had already failed — identical length, no layout published
  over the timing feed — so it refused rather than guess, which was right. The
  two are **15 seconds a lap apart in GT3**: a guess would not have been a
  slightly-worse number, it would have been a confidently wrong one, and always
  in the same direction.

  A session was finally run on the other layout and settled it. The full circuit
  reports itself as **"Circuit de la Sarthe"**; the one without the Mulsanne
  chicanes reports **"Circuit de la Sarthe Mulsanne"**. Both are now recognised,
  so a Le Mans lap scores against the layout it was actually set on. A lap of
  4:11.469 that showed nothing before now reads 106.7% — and 114.1% is what it
  would have read had the wrong layout been assumed.

- **Two sources that disagree about the layout no longer pick a winner.** Le
  Mans publishes the venue and the full circuit's course name as the *same*
  string, so a lap arriving with the venue where a course name was expected is
  indistinguishable from one genuinely on the full circuit. Where something else
  on the same lap says otherwise, that is a disagreement rather than an answer,
  and it now scores nothing instead of believing whichever was checked first.
  Same habit as everywhere else here: say what the sim published, and say
  nothing where it did not.

## 0.57.6 — 2026-08-04

### Fixed

- **Wheel button mapping now works on every wheel, not just MOZA.** Reported by a
  tester on a Simagic Alpha base with a GT Neo rim, who could not bind anything
  at all. The cause was not Simagic-specific in the end, and it was worse than it
  looked: the overlay asked DirectInput for a fixed block of **128 buttons**, and
  `SetDataFormat` rejects the *entire* format with `E_INVALIDARG` the moment it
  describes even one more control than the device actually has. Measured on a
  MOZA R5 here: 128 buttons is accepted, 129 is refused.

  A MOZA R5 reports exactly 128 buttons. That is the only reason it ever worked
  — the request happened to fit it precisely. Any wheel reporting fewer failed
  this call, and the failure was discarded without a word, so the device simply
  never appeared and there was nothing to bind to and nothing to explain it.
  Every control on the format is now marked optional, so the request is a
  superset that fits any wheel instead of a shape only one wheel happens to be.

- **A rim's 7-way "funky" switches can be bound.** The overlay described buttons
  only, and a POV hat is not a button — MOZA reports its directional switch as
  four ordinary buttons, Simagic reports the GT Neo's two funky switches as
  hats, so those presses were not being missed so much as never delivered. Hats
  are now read and offered as eight directions each, shown as "hat 1 up" rather
  than a raw number, and existing bindings are untouched.

  One Simagic setting still matters: a knob switched to **absolute value mode**
  becomes an axis rather than a button, and an axis cannot be bound here — the
  steering and pedals live in that same list and would seize every capture.
  Leave the knob in incremental mode, which is its default, and it binds.

- **A wheel plugged in after the app started is now found.** Enumeration only
  ever ran once, on first use, so the bindings page kept answering with whatever
  was attached at boot however many times it was reopened — despite a comment in
  the code claiming otherwise. It now re-scans on request.

### Added

- **"Scan for wheels" on the Bindings page**, listing each controller with what
  it really exposes — buttons, hats and axes — plus any device that could not be
  opened and why. "My wheel does nothing" has two causes that look identical
  from outside: the device is not being seen at all, or it is, but the control
  being pressed is not a button. This tells the two apart at a glance.

## 0.57.5 — 2026-08-04

### Fixed

- **The track map no longer gets stuck learning the circuit forever at fast
  tracks.** Found live at Daytona, where the map never appeared: the learning
  read climbed to 99%, reset to nothing, and started again — every lap, with no
  way out of it. Fast, banked circuits were the worst affected, and a map that
  never publishes is also a map that never gets saved, so every session at that
  track started from zero.

  The circuit is learned by pairing where the car IS with how far round the lap
  it is, and LMU publishes those two things at very different rates: positions
  come from shared memory every frame, lap distance arrives over the timing feed
  about every 150 ms — twelve position updates per distance update, measured on
  track. Every one of those frames was being filed, so a stretch of road ended
  up recorded as a position from the start of one distance update sitting right
  next to a position from the end of another. On Daytona's banking that put two
  points 24 metres apart in the world where the road between them is 6 metres.

  The overlay has a check that asks whether a learned shape is a continuous
  circuit at all, so that a half-learned map with a line ruled across it is never
  drawn or saved. That check is what kept firing — correctly, on evidence that
  had been distorted before it got there. The faster the circuit, the worse the
  distortion, so the tracks that failed were the quick ones, which is precisely
  backwards for a check meant to catch something broken.

  Frames that only repeat a lap distance already recorded are now skipped rather
  than filed against a car that has since moved on. The same Daytona lap that
  used to be rejected now completes and is saved, and the check that was firing
  is left exactly as strict as it was.

  That check is also now asked of the finished, smoothed shape — the one that
  actually gets saved and drawn — rather than of the rough one behind it. It had
  been reading the rough version while the overlay's *other* copy of the same
  check, the one that vets a map loaded back from disk, read the finished one, so
  the two could disagree about the same circuit. They now agree, and measuring
  the finished shape takes the last of the sampling scatter out of the reading
  rather than out of the map: the Daytona lap clears the bound by 58% instead of
  by 4%, so the quick circuits have real room rather than scraping past. A map
  with a section missing is still refused — that shape measures eleven times over
  the line, and there is a test holding it there.

## 0.57.4 — 2026-08-04

### Fixed

- **The lap delta no longer measures you against a lap that cut the track.**
  Reported by a beta tester, who proved it by blazing through the first corners
  at Monza: that lap came back as the fastest of the session, the delta took it
  as the one to beat, and every clean lap afterwards read seconds down against a
  time that had not been driven round the circuit.

  The delta timed each lap itself, checked it was a plausible whole lap, and
  adopted the fastest one — with no notion of whether the stewards had charged
  it. The same lap is also saved as your all-time best and preferred over
  anything learned later, so one cut lap could sit there setting an impossible
  target at that track for good.

  It now asks the question the rest of the overlay already asks. Your weekly
  clean-lap count and the league board both refuse a lap the stewards charged,
  and the delta was the last place taking the stopwatch at its word: a lap with a
  cut, a penalty or a pit stop in it can no longer become your session best or
  your all-time best.

  **Last lap is deliberately unchanged.** It still shows the lap you just drove,
  cut or not — when you have run wide, what it cost you is exactly the thing
  worth knowing.

  Two things to expect the first time you run this. All-time bests saved before
  today cannot say whether they were clean, so they are set aside and your first
  clean flying lap in each car writes a new one — if a delta reads as unknown for
  a lap, that is why. And the sim reports a cut up to twenty-five seconds after
  you take it, so a cut in the final corner can be charged to the lap that
  follows it; that lap is passed over as a reference and the next clean one takes
  its place.

## 0.57.3 — 2026-08-04

### Fixed

- **The track map no longer draws half a circuit with a line ruled across it.**
  Reported by King. XILE GT, from Daytona: the final sector missing, a chord
  closing the gap, and the field driving off the bottom-right of the panel
  through the part that was never learned.

  A lap distance that ticks backwards — a spin, a car rolling back out of the
  gravel, a scoring read arriving out of order — was counted forward round the
  lap instead, so a car that had moved a metre appeared to have covered nearly a
  whole circuit. Every stretch of road not yet learned was filled in with the one
  spot the car was standing on, the map declared itself complete, and it was both
  drawn and saved that way.

  Three checks now stand between that and your screen. A shape is refused if
  neighbouring points are further apart than the road could be — complete is not
  the same as continuous. Saved maps are asked the same question when they are
  read, so a bad one already on disk is dropped rather than drawn. And the map is
  checked against the car every frame: two hundred metres of road disagreeing
  about where you are and it is thrown away and relearned, with the panel reading
  **Rebuilding the circuit** so it is visibly a repair rather than a fault.

  That last threshold is a length of road, not a number of frames, so a car sat
  in the barriers or in its garage cannot cost you a good map however long it
  stays there.

- **ELMS LMP2 laps can be scored again.** Reported from the Daytona board, where
  a lap in the ELMS Oreca came back "No reference times for LMP2_ELMS" even
  though the reference sheet has had those times all along.

  LMU races the two LMP2 rulesets as separate categories and says so — its entry
  lists carry `LMP2` and `LMP2_ELMS`, and the ELMS car is a different power level,
  around three and a half seconds a lap at Bahrain. Only the first of those two
  names was recognised, so the second was treated as a category nobody had ever
  heard of: no reference, no colour of its own in the standings tower, and a
  two-letter tag derived from the spelling.

  It is now a class in its own right. It reads the sheet's ELMS row outright —
  with nothing assumed, because the sim already said which ruleset it was — and
  it reads as **LMP2 ELMS** wherever a class is named, in its own shade of the
  LMP2 blue.

  The two boards stay separate, which is the point: they are different cars, and
  a single LMP2 board would rank them against each other.

- **Monza, Fuji and Paul Ricard laps now score, on your board and everyone
  else's.** These used to answer "…has 2 layouts with reference times and the sim
  did not say which one this is", which turned out not to be true.

  LMU's track name is the **course** name, not the venue name — the same string
  it writes into its own result files — and the course *is* the layout. The venue
  is a separate field that never reaches us. "Autodromo Nazionale Monza" is the
  Grand Prix layout; the other one arrives as "Monza Curva Grande Circuit", and
  the two are around ten seconds a lap apart. The names were being read as though
  they said nothing.

  They are matched whole rather than by fragment, which matters more than it
  sounds: "Fuji Speedway" is the start of "Fuji Speedway Classic", and those two
  are 3.8% apart. A layout is listed only where a real session on it has been
  played and its name read off LMU's output, so a name we have not seen still
  scores nothing rather than something wrong.

  This is also what makes **other people's** laps scoreable at those circuits. A
  league board row carries a track name and a lap time and nothing else, so no
  amount of extra detail recorded alongside your own laps could ever have reached
  it.

  Le Mans is deliberately still unscored. Only the full circuit has been
  observed, and the Mulsanne without its chicanes is sixteen seconds a lap
  quicker — a wrong number there would look exactly as authoritative as a right
  one.

- Reference times re-baked from Ohne Speed's sheet as updated 4 August.

## 0.57.2 — 2026-08-04

### Added

- **Speed in mph, if that is how you read it.** Suggested by a beta tester.
  **Settings → Appearance → Speed units** switches every speed the overlays show
  between km/h and mph, live, with no restart.

  It is one setting rather than one per widget on purpose. Three widgets show
  speed — both **Inputs** panels and **Motion** — and the failure worth
  preventing is not the wrong unit, it is two panels disagreeing: 168 on one and
  104 on the next, which reads as a broken overlay rather than a preference. The
  conversion now happens in one place for all three.

  An OBS source can pin its own with `?units=mph`, so a source built for one
  audience does not change because the driver prefers the other on their own
  screen.

## 0.57.1 — 2026-08-04

### Added

- **Choose how much of the field the standings tower shows.** Suggested by a
  beta tester. A full grid is 20–30 rows — right for a broadcast, most of your
  screen while driving.

  On the **Overlays** tab the Standings card now has a **Show** setting. Leave it
  on *Whole field* and nothing changes. Switch it to *Just these cars…* and you
  get three numbers: how many **leaders** to keep, how many cars **ahead** of
  you, and how many **behind** — counted either within your own class or across
  the whole field.

  Those three cover the things people actually ask for, including the two that
  prompted it: "three in front and three behind" is 0 leaders with a 3/3 window,
  and "top ten of each class" is 10 leaders counted per class. Anything between
  them works too, without it having to be a preset someone thought of first.

  Two rules the tower keeps whatever you set it to. **You are never filtered out
  of your own standings** — if the numbers would drop you, your row stays
  anyway. And **the numbers on screen still describe the race, not the panel**:
  the purple fastest lap, each class's benchmark and the car counts on the class
  headers are all read from the full field, so a trimmed tower says "3 OF 9
  CARS" rather than pretending GT3 has three cars in it.

  An OBS source can pin its own view with `?standings=all` or
  `?standings=top=10,scope=class`, so a source set up to show the front of the
  race does not change because a driver adjusted theirs.

### Changed

- **The overlay hotkey now cycles: shown → off → edit layout → shown.** Suggested
  by a beta tester. Moving a widget used to mean alt-tabbing out of the game to
  the control panel, clicking Edit layout, tabbing back to drag it, and tabbing
  out again to finish — for a thing you can only judge by looking at it over the
  running game. Edit layout is now on the same key as showing the overlay, so
  laying it out never means leaving the sim.

  The trade is that coming back from off to shown passes through edit layout —
  press it twice. Nothing is lost on the way through: a layout only changes if
  you drag something, and edit mode is obvious when you are in it.

  Interact mode (F7 by default) is unchanged and still has its own key.

- **New installs use port 17080 instead of 8080.** 8080 is the most contested
  alternate-HTTP port on Windows — dev servers, routers, NAS boxes, printers and
  SimHub's own web server all reach for that band — and it is one of the ports
  most likely to sit inside one of those Windows reservations. 17080 is clear of
  all of it, clear of the things a sim racer actually runs (OBS's WebSocket,
  Discord, Steam, LMU's own API), and below the range Windows draws its
  reservations from.

  **Nothing changes for anyone already running.** This is only the starting
  point for a fresh install; your port is saved, so your OBS sources keep
  working exactly as they are.

### Fixed

- **"listen EACCES: permission denied 127.0.0.1:8080" — the app could refuse to
  start at all.** Reported by the first beta tester, within a day of the first
  five going out.

  That message means something different from the one it looks like. It is not
  "port 8080 is busy" — that would say `EADDRINUSE`. It means *nothing* is
  listening there and Windows still will not hand the port over, which is what
  happens when Hyper-V, WSL or Docker has reserved a block of ports covering it.
  There is no process to find and close, so the only advice the app was offering
  was a Node error string.

  The app now moves itself. If the port it is told to use is refused, it tries
  the next few, then jumps well clear — a Windows reservation is a *block*,
  routinely hundreds of ports wide, so nudging up by one can land inside the
  same reservation every time. It starts on the first port that works, remembers
  it, and says plainly that it moved and that any OBS browser source you already
  added is pointing at the old number.

  If every port it tries is refused, it now names the actual cause and what to
  do about it, instead of repeating the error verbatim.

## 0.57.0 — 2026-08-04

### Added

- **Two release channels, so the app can be worked on and driven at the same
  time.** Until now there was one kind of release and everyone got it the moment
  it was published. That is the right answer for a finished thing and the wrong
  one for a platform being tested by the community while it is still being
  built: any change had to be either safe enough for everybody or held back
  entirely.

  There are now two feeds from the same place. **Stable** is what every driver
  gets and what the league runs. **Beta** is the same installer published as a
  prerelease, for the people building it — those builds arrive first, and they
  break first. A stable install cannot be handed a beta by accident: it asks
  GitHub for the latest release, and a prerelease is not one, whatever its
  version number says.

  Beta builds are not a separate branch of the app. A beta tester still receives
  stable releases as they come, so a beta being promoted is a non-event for the
  people who were testing it — they move onto the release like everyone else.

- **A release channel picker in Settings.** League staff only, behind the same
  check as the Admin tab. It is not a lock — the beta releases are public — but
  a driver testing the overlay should not be one dropdown away from a build we
  are midway through breaking.

  Switching back to stable while running a beta does the thing you would expect
  and the app previously could not: it moves you *back*. A beta is numerically
  newer than every stable release, so without this the app would report "up to
  date" and quietly leave you on it. This is the only case where the app will
  ever install a version lower than the one it is running.

  Anything offered from the beta feed is named as a beta everywhere it appears,
  including the banner you press to install it.

### Changed

- **`npm run release` now decides the channel from the version number.** A
  version of `0.57.1-beta.1` publishes to beta; a plain `0.57.1` publishes to
  everyone. There is no flag to remember, because the failure that matters here
  is handing a half-finished build to the people testing the platform, and a
  flag you can forget is exactly how that happens. The published release is read
  back afterwards and its channel repaired if it landed on the wrong one.

  Promoting a beta means folding its notes into one section for the release: the
  changelog gate refuses to publish `0.57.1` while `0.57.1-beta.*` sections are
  still listed separately, since drivers on stable never ran those builds and
  need the release rather than a diary of how it got there. The whole process is
  written down in `docs/RELEASING.md`.

## 0.56.1 — 2026-08-04

### Fixed

- **Clicking another driver's lap on a league board did nothing.** The feature
  shipped yesterday scores a board lap against the reference times, and to do
  that it has to know which LAYOUT of a circuit the lap was set on. It tried to
  read the track's length out of the board's track id, on the assumption that
  the id was the lap log's own `slug_metres` key. It is not — it is a database
  UUID — so the length was never found and every board was scored with no layout
  hint at all.

  Circuits with a single layout were unaffected, which is why this got out: those
  boards scored fine. Every multi-layout circuit came back "ambiguous layout",
  and an unscorable row is deliberately not a button — so the whole thing
  presented as a click that did nothing. Bahrain, Circuit of the Americas,
  Lusail, Sebring and Silverstone are all scored on their boards again. The
  length now comes from the leaderboard itself, which is the same measurement
  the app already uses to score your own laps at the same place.

  Four circuits still cannot be placed from a board row, and that is a limit of
  the data rather than of this fix: Monza and Le Mans hold two layouts of
  identical recorded length, Fuji's two are 37 m apart, and Paul Ricard's Grand
  Prix shares its length with the 1A-V2. Nothing in a board row can separate
  those, so they say so instead of guessing. Your own laps at the same circuits
  are usually still scored, because a lap you drove also carries the sim's scene
  name and its declared configuration — a board row carries neither.

- **A board that genuinely cannot be scored now says so before you click.**
  Some circuits cannot be resolved at all — Monza's two layouts are ten seconds
  apart in pace and identical in recorded length, so nothing in a board row can
  separate them, and refusing to score is the correct answer. It was also an
  invisible one: the invitation to click a lap stayed on screen and the
  explanation was a grey line under the board. That invitation is now hidden
  when nothing on the board can be scored, so it never promises a click it
  cannot honour.

### Changed

- **Boards carry a Pace column.** The grade used to be behind a click, which
  made a lap with no score indistinguishable from a broken button. Every row now
  shows its percentage where you can read the whole field at once, in the band's
  colour, with an em dash where the reference cannot place the lap. Clicking a
  row still opens the full breakdown beside the board.

## 0.56.0 — 2026-08-04

### Added

- **Every lap time on a league board is now clickable, and tells you where that
  lap sits against the reference.** A board answers one question — who is
  quickest — and then leaves the more useful one hanging: is the driver 1.4s up
  the road running alien pace, or is the whole board having a quiet Tuesday?
  Those two situations look identical in a gap column and mean opposite things
  about whether the time is worth chasing. Click any row and the card beside the
  board takes that driver's name and fills with their percentage, band, gap to
  the reference and position on the ladder — the same spreadsheet, the same
  bands, the same arithmetic used on your own laps. Click the row again to hand
  the card back to yourself.

  The whole board is scored when it loads rather than on each click, so a row
  knows whether it can be scored before you click it, and one that cannot stays
  inert instead of accepting a click and then admitting there was no answer.
  Board rows carry no track metadata — the league returns a ranking, not the
  laps' identity — so the layout is resolved from the length stored inside the
  board's own track id. Where that cannot separate two layouts of one circuit
  (Monza's are the same length to the metre) the rows go unscored and a line
  under the board says why, because a percentage against the wrong Monza is
  worse than no percentage: it looks like an answer.

  Only that card follows the board. The Dashboard's Pace rank stays yours
  whatever you click here — a tab about your own driving that could be left
  showing a stranger's lap is a trap you would find days later, wondering when
  you got quick at Sebring.

- **The Dashboard's best laps this week are clickable too.** They now carry the
  same Track / Class / Best lap / Pace columns as the Leaderboard's list, with
  the band colour on each row, and clicking one loads that lap into Pace rank
  above. Laps the reference cannot place are shown with the reason on the row
  rather than dropped, so a known limitation stays a known limitation instead of
  becoming a mystery.

  The lap you are shown is the lap you clicked. This list holds *this week's*
  bests and the Leaderboard's holds *all-time* bests, so at a track where you
  went quicker last month both carry a row for the same track, class and car
  with different times on them. The selection remembers which list it came from
  for exactly that reason — otherwise clicking this week's 2:20.4 would answer
  with the all-time 2:19.5, three lines above a row that says otherwise.

  The stat tile still always reports your best. A tile that changed when you
  clicked a list further down the page would stop being a stat.

- **The app tells you what changed when it updates.** Until now an update was
  silent: the banner said a new version was available, you clicked, the app
  restarted, and whatever had been built for you was left to be discovered by
  accident. The first launch on a new build now opens **What's new** — every
  release between the build you last opened and this one, in full. Skip two
  releases and you get both, newest first, rather than only the one you landed
  on.

  The notes are this file. `CHANGELOG.md` ships inside the package, so the panel
  reads its own copy: it works with no network, it appears the instant the
  window opens rather than after a round-trip, and it cannot disagree with the
  version actually running. It is parsed in the main process into a block tree —
  headings, bullets, paragraphs, bold, italic, code, links — and drawn with
  `createElement` and `textContent`, so no markup from a file (or later, from a
  GitHub release body) can reach the panel's DOM.

  The version in the footer is now a button: the place you look to check which
  build you are on is the same place you ask what was in it, and it opens the
  same sheet with the last forty releases. Closing is what records the notes as
  read, not opening — quit part-way through and they are offered again.

- **The update banner can say what an update contains before you install it.**
  Deciding whether to restart mid-session meant guessing. When the release feed
  carries notes, the banner gains a **What's new** button next to the action, and
  it stays available from "available" through to "ready to install". Those notes
  come from the network, so they are flattened to plain text before they are
  shown — never rendered as markup.

### Changed

- **A release cannot be published without notes any more.** `npm run release`
  now runs `scripts/check-changelog.js` first (npm's `prerelease` hook), which
  refuses to build unless this file has a dated, non-stub section for the version
  in `package.json`. That gate exists because the app now *shows* the entry to
  every driver: a missing one is no longer just undocumented, it is an update
  that announces itself and then has nothing to say.

- **The GitHub release body writes itself.** `scripts/release-notes.js` slices
  this file's section for the version being built into `build/release-notes.md`,
  which `build.releaseInfo.releaseNotesFile` hands to electron-builder. Every
  release so far needed a follow-up `gh release edit --notes-file` by hand, and
  a release page was blank whenever that was forgotten. One source of truth now:
  the same text lands in the repo, on the release page, and in the app.

## 0.55.0 — 2026-08-03

### Added

- **The track map's elevation is now a solid.** The circuit stands on a ground
  plane, and the road is extruded straight down to meet it all the way round, so
  the depth of that mass at any point is the height of the track there. Before,
  the only way to read a hill was the gap between the road and its own cast
  shadow — a cue you had to already know to look for, and one that disappeared
  entirely on a browser without canvas filters. Now a climb reads as the road
  pulling away from its own base, and the two ends of a straight visibly sit at
  different heights.

  The plane is a soft pool of light rather than a plate with an edge. This
  projection has no perspective, so any rectangle laid on the ground arrives
  screen-aligned and reads as a card behind the map instead of a surface under
  it — and the widget background is something an operator can turn off entirely,
  which a plate would quietly put back. Something that fades out has no edge to
  give itself away.

  The curtain is lit by the wall above it and keeps falling, darkest at the
  foot, so the solid stays one material under one light rather than a ribbon
  with a skirt attached. The cast shadow keeps its place but changes job: it is
  the contact shadow at the foot now, which is what stops the whole thing
  floating on its own plane — and it goes back to carrying the elevation alone
  on a flat circuit, where there is no curtain to draw.

  Flat circuits pay nothing for any of this and are drawn exactly as before.
  `?ground=0` returns the previous look.

### Fixed

- **A circuit crossing itself could sort the wrong way round.** Where a track
  passes over itself the two roads share a footprint, so the depth sort saw them
  as equally distant and picked between them arbitrarily — it could land either
  way from one rebuild to the next. The sort now accounts for height, which is
  what the view already implies: the higher road is the nearer one. Invisible
  before, when the only thing at stake was six pixels of wall; not invisible
  with a hill hanging underneath.

## 0.54.1 — 2026-08-03

### Fixed

- **The track map was drawn as a mirror image of the circuit.** Every left-hander
  came out a right-hander: at COTA the Turn 1 hairpin climbed *up* the panel and
  the esses ran the wrong way down it. The projection fed the sim's depth axis
  straight into screen Y, and screen Y grows downward — so the plan was flipped
  before it was ever tilted. The sign is corrected at the one place the road, its
  shadow, the lighting normals and the car dots are all built from, so the shape
  now matches the map on the wall and a car turning left is drawn turning left.

## 0.54.0 — 2026-08-03

### Added

- **A 2.5-D track map.** The whole circuit as a road raised off the plane and
  viewed at an angle — corners read as corners, and the elevation of the place is
  drawn rather than implied — with a dot for every car in the session: yours in
  white with a ring round it, everyone else in their class colour, anyone in the
  pit lane faded. It answers the question neither the radar nor the relative panel
  can: not "who is beside me" or "how far back in seconds", but *where is
  everybody*.

  **The circuit is learned from your own first lap.** There was no shape to ship:
  LMU packs each track into an encrypted archive, and no endpoint publishes the
  road as geometry — only a lap *length*. What both sims do publish is where the
  car is, thirty times a second, with a lap distance beside it, and one lap of
  that IS the circuit. So a new track shows `LEARNING THE CIRCUIT — 62%` while you
  drive it, then caches the shape in `~/.apex-overlay/tracks/` and draws instantly
  in every session after. It works at all 17 LMU circuits, at rF2's, and at ones
  that do not exist yet, with no per-track setup — and because the shape is
  measured in the sim's own world coordinates, the car dots are the same numbers
  as the road and need no fitting to land on it. A car running wide is drawn
  running wide.

  Elevation is exaggerated to a fixed share of the map's own size: ±30 m across a
  1.5 km footprint is under 2% of the width and would be invisible at true scale.
  So is the road's width, for the same reason and to the same end — every printed
  circuit map does both. Neither ever moves the centre line, so where a car is
  drawn is unaffected.

  The ribbon is one material lit by one light, not a light road with a coloured
  wall glued to it — which is the difference between a solid object and a paper
  cutout. Each segment's surface and sides are shaded from the direction the road
  is actually going, the two edges are chamfered so they catch the light, and the
  whole thing is drawn over its own blurred silhouette projected onto the ground
  plane. That last part is why the elevation reads: the shadow stays flat while
  the road climbs away from it, so the gap between them *is* the hill.

  Two palettes: `?style=classic` (the infographic red of a printed circuit map —
  the default) and `?style=brand`, which runs the overlay's cyan→magenta round the
  lap so the colour under your dot also says where in the lap you are. Both are
  lit by the same model; only the base hue differs.

  The shape is served over HTTP (`/trackmap.json`) rather than in the telemetry
  frame — 40 KB that changes a handful of times a session has no business being
  sent thirty times a second — and the ribbon is rendered once to an offscreen
  canvas, so each frame is a blit plus the dots.

## 0.53.0 — 2026-08-03

### Added

- **Every car in the Relative panel now says which class it is in.** A small square
  at the head of each row carries the class — `HY`, `P2`, `P3`, `GT3`, `GTE`, `GT4` —
  in that class's colour, the same colour the standings tower and the radar already
  use. The gap alone never said whether the car closing on you is a rival for
  position or a faster class coming through, and those are different decisions taken
  at different moments. The letters take the class colour on a dark square rather
  than the reverse: seven of these stack in one panel, and seven blocks of saturated
  colour would out-shout the gap column, which is the thing actually being raced. A
  class the palette has never seen still gets a tag derived from its name (`TCR Cup`
  → `TCR`, `Porsche Carrera Cup` → `PCC`) rather than an unexplained colour.

  The class palette, the abbreviations and the full names now live once in the shared
  runtime. The colour table had been copy-pasted between the standings tower and the
  radar, one edit away from the two disagreeing about which green is GT3.

### Changed

- **Three lap readouts got bigger.** The `N LAPS LEFT` line beside the session
  counter (on Standings and Fuel) goes from 12px context text to Tier 1 — "8/16" has
  to be subtracted before it means anything, and the number a driver fuels and paces
  against is the one already subtracted. The Relative panel's own `LAP 8/16` goes
  from 15px to 20px: it is the only statement of how much race is left on the panel
  read most often. And in the Fuel widget the two **Laps Left** tiles are promoted
  above their neighbours — laps are the unit a stint is planned in, and the figures
  either side of them are the arithmetic that produced them.

- The Fuel panel moved down the combined 1920×1080 stage to make room for the taller
  Relative table. Measured at both ends of the text-size slider, not guessed.

### Fixed

- **The backmarker ghost was showing on every row of the Relative table**, including
  the player's own, which made the one row it was supposed to mark mean nothing. The
  widget hides it correctly; an author `display` rule silently outranks the browser's
  own `[hidden]` rule, and this one had no counterpart. It only ever went wrong on
  the OBS and browser pages — the in-game layer carries a catch-all that masked it.

- **The two rows either side of you were never actually promoted.** Their gaps are
  the ones being defended or attacked right now and are meant to be the only Tier 1
  numbers in the table; a comment that closed one paragraph early left the rule that
  did it as stray tokens for the CSS parser to swallow, along with the rule itself.
  The panel had been sizing every row alike ever since.

## 0.52.0 — 2026-08-03

### Added

- **A background slider on every widget card — fade the set, keep one solid.** The
  **Widget background** slider in Appearance is all-or-nothing: it moves every panel
  together, so an operator who wants the overlay at 50% over the track has no way to keep
  the one panel they actually read at speed legible. Each card in **Overlays** now carries
  its own `BG` slider, which is that widget's exception to the global one. A card on
  **Auto** (the default, dimmed to say so) has no override and previews the global value
  as you drag it; touching its slider creates the override, and the **Auto** button hands
  the widget back. Overrides ride the same live channel as the global — in game and in
  OBS sources already running, no reload — and `?bg=` on a URL still pins a source's
  whole background, per-widget exceptions included.

### Changed

- **The fuel cubes moved to the top of the widget, beside the bars.** They were at the
  foot, below all the working, which is the wrong way round for the four figures the panel
  exists to produce. Each budget now reads as one row — its bar, then how much is in it,
  then how far that goes — fuel above energy. The bar is the only part that flexes: narrow
  the widget and the bars give up their width while the cubes stay exactly the size they
  were, because a Tier 1 number that shrinks with the panel is no longer Tier 1. Each bar
  also takes its own budget's colour (green for fuel, cyan for energy) to match the stripe
  on the cube beside it — the fuel bar's brand gradient read as a third colour with no
  meaning once the two sat together. A car with no virtual energy loses that whole row.

- **The change glow is amber now, red when the news is bad — and much brighter.** Cyan
  lost two fights at once: it is low contrast against sky and pale tarmac, and several
  widgets already use the brand cyan as their own resting accent, so a cyan bloom landed
  on things that were permanently cyan anyway. Amber appears nowhere in the resting
  palette, so anything wearing it just changed. The bloom itself is four stacked stops
  instead of two, and is held at full strength twice as long (240 ms) — it has to be
  catchable by an eye that is on the track and only sweeps the overlay between corners.
  A change landing on a value that is **already** bad news — fuel short at the flag, a
  tyre past its wear limit, a repair over the budget — burns red instead, so the bloom
  says how bad as well as that it moved.

### Fixed

- **Text size and Change glow did nothing.** The control panel had been sending both
  since they were added, and the settings handler in the desktop app never copied either
  one out of the message — so dragging the text slider or flipping the glow switch saved
  nothing, pushed nothing, and reverted the moment the panel re-read its state.

- **Per-widget settings were forgotten every time the app started.** Widget display modes
  (and now background overrides) are carried on the appearance channel, which the server
  boots empty because neither map has a config field. Nothing re-sent them after a
  start or a port change, so a tyre widget left on `tread` — or a panel kept solid inside
  a faded overlay — quietly rejoined the defaults until the operator touched a setting.

## 0.51.0 — 2026-08-02

### Changed

- **The fuel widget no longer rotates — everything is on screen at once.** It used to
  cycle the FUEL and VIRTUAL ENERGY blocks every 20 seconds, which meant half the time
  the figure you looked down for was the one not showing. A fuel call is made in the two
  seconds before the pit entry, not whenever the rotation next comes round. Both blocks
  are now permanent and headed, so which four figures are litres and which are percent is
  never in question. Cars with no energy budget have no energy block at all rather than an
  empty one.

- **Four cubes at the foot of the fuel widget.** Below a rule, past all the working: fuel
  litres and laps of fuel across the top, energy percent and laps of energy across the
  bottom. How much is in it, and how far that goes, per budget — the answer the rest of
  the panel is arriving at, sized to be read without looking, and found by position
  rather than by reading a label. The laps cubes bloom when a whole lap of range goes;
  the quantities do not, because a glow on every tick of a decimal strobes all race.

### Fixed

- **Serving a penalty no longer leaves you with an empty tank and no way to know.**
  Arming `DRIVE-THRU` or `STOP/GO` on the MFD's SERVE row strips the next stop back to no
  service, which is what makes a stop-and-go a stop-and-go — and it takes the fuel with
  it. A fuel row sitting at 0 is silent: it looks exactly like a row nobody has set yet.
  While a penalty is armed, `FUEL` and `VIRTUAL ENERGY` at zero now flash red and take
  the red for their stripe and tint too, so the row reads as *wrong* rather than as the
  ordinary green fuel line with a small number. Only while armed — 0 fuel with nothing to
  serve is the menu's resting state, and a widget that flashes all race is one you stop
  seeing. `FUEL RATIO` is left out of it, being a plan for later stops rather than an
  amount going in now.

- **Changing your mind about serving one now refills the car.** Scrolling SERVE back to
  `OFF` puts fuel and virtual energy back to a full load. The rest of the cleared stop
  stays cleared — the tyres, the damage choice and the driver change are gone and were
  never copied anywhere, so restoring them would be inventing a pit stop rather than
  returning the driver's. The **driver change in particular is left exactly where the
  clear put it**: re-booking a swap nobody asked for costs a great deal more than a wrong
  fuel load. Fuel is the one part with an unambiguous safe answer, and it is the part
  that would otherwise end the race a lap after the change of mind.

  The Control Panel's bindable **Serve stop/go** button (and `POST /api/mfd/servestopgo`)
  now arm the SERVE row too. They strip the service exactly as the row does while knowing
  nothing about it, which left the row reading `OFF` about a stop that had just been
  emptied — no flash, and nothing to scroll back from. Arming it with the button and
  cancelling it on the row now works. If the pit request itself fails to send, the row
  lands on `DRIVE-THRU` rather than claiming a stop was booked.

## 0.50.0 — 2026-08-01

### Added

- **A driver list in the Admin tab — who, not just how many.** 0.49.0 answered how
  many people use the overlay system and how often; it could not name one of them. The
  Admin tab now carries a **Drivers** card listing every account with its name and email,
  **how many times that driver has opened the app**, and **when they were last active** —
  sorted by last active, most logins, name, or newest account, with a search that matches
  either name or email. An account that has never launched the app reads `0` and *Never*
  rather than being left out, because "signed up and never came back" is the row a league
  most needs to see. Hovering a row gives the version they last ran and the day they joined.

  This deliberately moves a boundary 0.49.0 drew. That release said an admin sees
  aggregates only, never another driver's raw rows; this is the considered exception,
  and it is scoped to identity and presence — a name, an email, a count, a timestamp.
  Nothing about how anyone *drives* is exposed: no laps, no telemetry, no session detail.
  The gate is unchanged and is still the server's: `admin_users_list` is SECURITY DEFINER
  and re-checks `is_admin`, so a non-admin calling it directly gets an exception rather
  than a roster.

  Two details worth knowing when reading the numbers. **Logins count app opens**, not
  Supabase sign-ins — one per run of the app, from the same `app_sessions` heartbeat the
  usage tiles already use. And that heartbeat only started recording in 0.49.0, so an
  account older than it shows `0` until its next launch; the card says so under the list
  rather than letting the column be misread. Search and sort both run **server-side**, so
  a league that grows does not turn into a larger download every time the tab is opened.

  Ships as `supabase/migrations/0002_admin_users.sql` — one new function, no schema
  changes, re-runnable like 0001.

## 0.49.0 — 2026-08-01

### Added

- **An admin panel, for the league rather than the driver.** A new **Admin** tab in the
  control panel answers the three questions the overlay system could not before: how many
  people use it, how often, and what they are asking for. It is hidden for everyone but
  league staff — the tab only appears once `admin_whoami` confirms the account, and every
  number behind it is fetched through a security-definer RPC that checks `is_admin` again,
  so the hidden attribute is convenience and the server is the boundary. What it shows are
  **aggregates only** — active-today / this-week / this-month, sessions, a 14-day
  active-users chart, version adoption, and a feedback inbox — never another driver's raw
  rows.

- **A usage heartbeat — the one new signal.** Everything the league could previously see
  about usage arrived only when someone *completed laps* (`submit_activity`), which misses
  a streamer who ran overlays and never touched the lap counter. `electron/usageReporter.js`
  lands one `app_sessions` row the moment the app opens and refreshes it every five minutes,
  carrying only the app version and a coarse OS label — no telemetry, nothing about what was
  on screen. The write is idempotent on a per-run session id (the server keeps the later
  `last_seen`), exactly like the lap uploader, so a dropped or repeated beat costs nothing.
  Signed-in only, by design: it rides the same `auth.rpc` path and simply waits, quietly,
  until the driver signs in.

- **The Suggestions tab does something now.** It was a "coming soon" placeholder; it is now
  a working feedback form (idea / bug / other) that files one row through `submit_feedback`
  with the app version attached, so the admin inbox reads it in context. Admins triage each
  item's status (new → planned → in progress → done / declined) straight from the inbox.

- **The Supabase side ships as a migration.** `supabase/migrations/0001_admin_panel.sql`
  adds the `app_sessions` and `feedback` tables, an `is_admin` flag on `profiles`, and the
  six RPCs the app calls. It is re-runnable, and the schema lives in the repo even though
  the project it applies to does not — the app only ever calls these functions, the same way
  it calls the leaderboard's. Apply it, set `is_admin = true` on your own profile, and the
  tab appears.

## 0.48.1 — 2026-08-01

### Fixed

- **The published 0.48.0 installer could not link YouTube.** The source was never at
  fault and no work was lost — the binary was simply built on a machine without the
  Google OAuth credentials in its environment, so `scripts/write-oauth-client.js` baked an
  empty client, warned, and let the build continue. Every install updating to 0.48.0 saw
  *"YouTube linking isn't available on this build"*. This release is the same code rebuilt
  with the client present; the shipped package was checked rather than assumed, by reading
  the baked client back out of `app.asar`.

## 0.48.0 — 2026-08-01

### Changed

- **The track-limits widget now shows only the stewards' own numbers.** The headline is
  how much of the points allowance is **left**, counting down — "1.75" answers the
  question a driver actually has, where "3.25 spent" needs arithmetic first. Under it, a
  bar draining as the allowance goes — amber under half of it, red under a fifth — and a
  **CUTS** strip listing what each of the last five cuts was charged: `0.25 · 0.5 · 1.0`.
  That strip is the part that changes behaviour — three 0.25s in a row is one kerb being
  clipped every lap and fixable by moving your line a foot; a single 1.00 is one mistake
  already made, and the running total alone cannot tell those apart.

  The widget now flashes for exactly one thing: the moment the total goes up, in yellow,
  carrying the amount (`+0.25`, `+1`) for two seconds, with the audio cue. That is the
  only event on it a driver has not already seen for themselves — you know you ran wide;
  what you do not know is what it was charged. The flash is a pill in the corner rather
  than the full-panel banner a penalty gets: the question a charge raises is "so where
  does that leave me", and covering the answer to ask it would be perverse.

  In practice and qualifying, where LMU invalidates the lap instead of spending the
  allowance, the headline shows points spent and the bar is hidden — there is no
  drive-through to count down to. On plain rF2, which writes no trace log, the widget
  shows the penalty count and says it cannot see a total rather than inventing one.

### Removed

- **The geometric excursion detector, and everything built on it.** The overlay used to
  reconstruct track-limit points from the car's lateral position against the track edge,
  because nothing published LMU's real ones. Something does now — the trace reader added
  in 0.44 was validated against a session-end results file, reproducing all thirteen of
  that race's charges in order and to the exact 5.00 that earned the drive-through — and
  an estimate sitting beside the stewards' own figure, disagreeing with it, is worse than
  no estimate. It could never have been right in principle either: it scored on how far
  off the road the car got, and the sim charges on time gained.

  Gone with it: the **Track limits threshold** slider in the Control Panel's Server card
  and the `APEX_LIMITS_MARGIN` environment variable (there is no threshold left to tune);
  the at-risk **LIFT** / **SAVED** prompts; the "+1 POINT" callout; the metres-of-road-left
  bar; and the `+?` pending marker. The lap log's clean/dirty flag now keys off the sim's
  own charge count rather than our excursion count.

  The one cost, stated plainly: the sim flushes its log a block at a time, so a charge can
  reach the overlay anywhere from a tenth of a second to ~25 s after the cut. The total is
  right; sometimes it is right late. Full workings in `docs/TRACK-LIMITS-POINTS.md`.

## 0.47.2 — 2026-08-01

### Fixed

- **YouTube chat never appeared, whatever was on air.** Broadcast discovery asked the API
  for `mine=true` and `broadcastStatus=active` together. Those are alternative filters
  rather than a filter and a qualifier, so every call — for every user, since the widget
  shipped — came back `400 incompatibleParameters` and no live chat was ever found. The
  request now sends `broadcastStatus` alone, which already scopes the list to the
  authorized channel. Confirmed against a running stream: the corrected query returns the
  broadcast and its `liveChatId`.

- **The failure was invisible, which is why it took a live stream to find.** Discovery
  acted only on a successful response and discarded everything else, so a malformed
  request, an expired token and a genuinely offline channel were indistinguishable — all
  three showed *"awaiting live stream"*. A non-OK response is now logged with its status
  and reason, and the chat id is cleared rather than left stale.

- **The control panel showed a blank name for a healthy YouTube link.** The channel title
  was read from the broadcast snippet, which does not carry one, so it was always
  `undefined`. It is now fetched from the channel itself, once per link.

## 0.47.1 — 2026-08-01

### Fixed

- **YouTube linking is now available in a distributed build, not just on the machine
  that built it.** The Google OAuth desktop client is baked into the source instead of
  being read only from the builder's environment. Every installed copy but the build
  machine's was showing *"YouTube linking isn't available on this build"*, because the
  client id and secret were supplied by env vars that exist on one PC. Neither value is
  confidential for an installed app — the flow is PKCE on a loopback redirect, so
  possession of them cannot yield anyone's token — which is what makes shipping them the
  correct fix rather than a shortcut. Env still takes precedence, so a fork can point at
  its own Cloud project without editing source. Twitch was never affected.

## 0.47.0 — 2026-08-01

### Added

- **Stream chat overlay — YouTube + Twitch, in one column.** A new **Chat** widget
  shows your live chat over the game, the widget triple-screen streamers can park on
  a side monitor's dead space. It is deliberately not driven by the telemetry frame:
  chat is bursty and ordered where telemetry is a latest-wins firehose, so it rides
  its own lightweight `/chat` WebSocket, and the server does every platform-specific
  thing (Twitch IRC tag parsing, emote ranges, YouTube polling) so the widget stays a
  thin renderer. Untrusted chat text is written with `textContent` and emotes load
  only from an allowlisted CDN, so a chat line can never become markup or an arbitrary
  request; the column is a fixed-size ring buffer, so a multi-hour stream can't leak
  memory.

  The two platforms are asymmetric on purpose. **Twitch** is read anonymously over
  IRC — just a channel name, no login. **YouTube** needs Google OAuth, handled
  entirely in the desktop app's main process (Overlays → *Streaming chat* → *Link
  YouTube*): the token never touches the browser, the active broadcast's live chat is
  found automatically, and the token is refreshed for the length of the stream. A
  standalone server can run the Twitch half from one env var, or supply a YouTube
  live-chat id and token directly.

## 0.46.0 — 2026-08-01

### Added

- **A lamp beside each tyre saying whether it is in its operating window.** Green in the
  window, cyan or amber on the way in or out, blue or red well outside. The window is not
  a number the overlay picked: LMU publishes its own optimal temperature per compound and
  per event, and that is what each corner is judged against — 92 °C for the GT3 medium
  this was built on, 50 °C for the wet, and whatever the next car says for the next car.
  The lamp is dark whenever the sim publishes no optimum, which is what happens when
  spectating or on rF2. That case is the point of the design rather than an oversight: a
  lamp lit green against an invented window would be confidently wrong for every compound
  whose real window sits somewhere else. Temperatures still show; only the verdict
  withholds. The lamp reads the core temperature — the number the in-game HUD shows — and
  shows in every view, because whether the tyre is working is not a function of which
  number you happen to have on screen.

- **A tyre map: the four tyres drawn as tread strips, blue through red.** A fifth entry in
  the tyre widget's cycle, after tread. Each tyre shows its temperature across the tread —
  inner shoulder, centre, outer shoulder — as a colour and a number, with the core
  temperature on the big line and the surface mean beside it. The ramp runs round the hue
  circle from blue to red rather than straight between them, so it passes through cyan,
  green and yellow instead of through purple, where two very different temperatures look
  alike. It is anchored on the sim's optimum where there is one, so the green middle of
  the scale lands on the temperature that actually is optimal for the compound fitted.

  The data was there all along. The shared-memory reader has been reading twelve
  temperature bands per car — three across the tread, for both the surface and the inner
  liner — and averaging each triplet into a single number before anything downstream could
  see it. The bands, the carcass core temperature, and the compound name are now carried
  through to the widget. The compound name is a small side effect worth noting: the tyre
  widget's header showed `—` on LMU until now, because nothing on that path had ever
  supplied one.

### Fixed

- **Tyre shoulder temperatures were mirrored on one side of the car.** The sim publishes
  three temperatures per wheel in a fixed direction across the car — its own tyre screen
  names them left, centre and right — so the first of the three is the *outer* shoulder on
  the left of the car and the *inner* shoulder on the right. They were being read as
  inner-to-outer on all four corners, which mirrored both tyres on one side: every number
  real, every one attributed to the wrong shoulder on half the car. A camber or pressure
  call read off them would have been backwards on two corners. The providers now flip the
  order per side, so `inner` always means the shoulder toward the car's centreline.
  Confirmed on track: all four corners now show the inner shoulder running hottest, which
  is what negative camber does, and the two sides agree instead of appearing to behave
  like different cars.

## 0.45.0 — 2026-07-31

### Added

- **The league leaderboard is live.** Every member's best clean lap, ranked, on the
  Leaderboard tab — filterable by **track**, **car class** and **car**, with your own row
  marked. This is the board the tab has been promising since v0.23.0; the laps have been
  uploading since v0.25.0, so there is already history on it.

  The filters are built from what the boards *actually hold*, not from a hardcoded track
  list: pick a track and you are offered only the classes with laps there, then only the
  cars driven in that class. Offering a dropdown of 31 circuits when three have times on
  them is the quickest way to make a working feature look broken.

  The **car** filter narrows a board; it does not split one. Boards stay keyed on
  (track, class), so your entry is your best in that class whichever car set it — splitting
  per car in a league this size would put one name on every board. Leaving it on *All cars*
  is the real board, and the sidebar says so.

- **Click any lap in Pace vs reference to load it.** The pace cards used to be pinned to
  your single best result, which made them a headline rather than a tool — the lap you want
  to examine is rarely your best one, it's the one that went wrong. Now the list is
  selectable and both cards follow it: the percentage, the band, the gap and the "0.83s
  from 102% pace" line all switch to the lap you picked. Click it again to go back to your
  best. The Dashboard stat tile deliberately does not follow — a stat that moved when you
  clicked a list further down the page would stop being a stat.

### Changed

- The Leaderboard's roadmap list lost **Best-lap database** and **League boards**. Both are
  built; the card above them is them. A roadmap that still promises what is already on the
  screen teaches people to stop reading it.

### Notes

- Two new read functions in Postgres, `leaderboard` and `leaderboard_filters`. They are
  `SECURITY INVOKER` — the rows were already readable under RLS (`driver_best_laps`,
  `public_drivers` and `tracks` each carry a select policy for signed-in users), so the
  functions buy one round trip instead of three and a client-side join, not extra access.
  Running them as `DEFINER` would have granted a privilege the work doesn't use, and would
  have kept returning rows if a policy were ever tightened.

- The board needs an account and a connection — it is the one part of the lap database that
  is inherently about other people. Signed out, it says so; laps keep recording either way.

## 0.44.1 — 2026-07-31

### Fixed

- **The margin at the flag is no longer computed in sessions that have no flag.** In
  practice the widget read `MARGIN −199.9 %` in the colour it reserves for a real
  emergency, on a car with a dozen good laps in the tank. It was doing the arithmetic
  honestly: two and three quarter hours of practice at ninety seconds a lap is 109 laps,
  109 laps is 240 L, and the tank had 26. But nobody drives a practice session to zero on
  one tank, so the finish it was measuring against did not exist. Practice, qualifying,
  warmup and test day now leave laps-to-the-flag, fuel-to-finish, the margin and
  refuel-to-finish blank; a race projects them exactly as before. What is actually in the
  car — burn rate, laps of range, both gauges and the pit alarm — is unchanged, because
  those are true in any session.

- **Laps in and out of the pits no longer count towards the burn rate.** An out-lap starts
  from a standstill in the box and rejoins part way round; an in-lap ends at the limiter.
  Either can be half a green lap's consumption, and both were being averaged in, which is
  where a half-lap disagreement with the car's own NRG readout came from — measured live
  against LMU's dash on the same frame, and against the sim's own per-lap consumption log,
  which flags exactly these laps. The rolling average now skips them, on both budgets and
  on both providers. A *requested* stop is deliberately not counted: a driver asks for the
  box laps before they take it, and those are green laps — the last ones before the stop,
  which are the ones the average most needs.

## 0.44.0 — 2026-07-31

### Added

- **Reference pace — how quick you actually are, without needing anyone else on track.**
  Your best lap is compared to the pace an alien runs in the *same class* at the *same
  track layout*, and the percentage lands on a named band: Alien (≤100%), Competitive
  (101%), Good (≤103%), Midpack (≤105%), Tail-ender (≤106%), Offline beyond. 100% is alien
  *race* pace, not a qualifying lap, and 107% is the traditional cutoff.

  A percentage means something a lap time cannot: 101% at Spa and 101% at Fuji are the same
  achievement, while 2:21 and 1:30 are not comparable at all. It is the first number in the
  app that answers "am I quick?" rather than "was that lap better than my last one".

  Three surfaces, one calculation (`src/telemetry/referencePace.ts`):

  - a **Reference Pace** overlay widget — the percentage, the band, a ladder with your
    marker on it, and your lap beside the reference lap;
  - the Dashboard's fourth stat tile, now **Pace rank**, showing the band;
  - the **Leaderboard** tab, which scores your best clean lap at every track and class you
    have driven, with the design system's RankBar above it.

- **The reference times are [Ohne Speed](https://www.youtube.com/@ohne_speed)'s**, from the
  LMU laptimes spreadsheet, with lap times contributed by **beAlien**, **Go** and **Hymo**.
  The Alien → Offline band names are theirs too. The app only reads their work, and credits
  it wherever a score is shown — the attribution travels on the same payload as the numbers,
  so no screen can render a score without it. `npm run reference-times` refreshes the table
  after an LMU patch; it is baked at build time rather than fetched, so scores survive a
  race weekend with no connection.

### Changed

- **The Leaderboard tab has lost its padlock.** It has real content now. The league's own
  boards are still to come and the page says so, but a lock on a tab that scores every lap
  you have driven was advertising the wrong thing.

- Demo mode runs Silverstone pace at Silverstone. `BASE_LAP_SEC` was a round 118 while the
  demo claimed to be at a circuit whose Hypercar reference is 1:42.9 — 15% out, invisible
  until something started comparing the two and put the entire synthetic field in the
  Offline band. The class offsets are now the real class-to-class gaps there as well, which
  widens the Hypercar→GT3 spread from a hand-picked 11 s to the true 15.6 s.

### Notes

- **Some laps deliberately come back unscored, and the app says why.** LMU's feed names the
  venue and never the layout — and Monza's two layouts are ~10 s apart in GT3, Le Mans's
  ~16 s. Where the layout cannot be established from the sim's own scene name, a published
  config or the lap length, no score is shown and the reason is: *"Circuit de la Sarthe has
  2 layouts with reference times and the sim did not say which one this is."* A wrong score
  in a fixed direction is worse than no score, because a driver told they are 9% off when
  they are on the pace stops reading the number.

  GT4 is unrated — the reference data does not cover it. LMP2 is split into ELMS and WEC
  regulations (3.6 s apart at Bahrain); the car model picks the right one, and where it
  cannot, the fallback is marked with a `?` rather than passed off as certain.

- New: `LmuScoringReader.readTrackName()` reads `rF2ScoringInfo.mTrackName`, the only
  channel in the whole feed that names the loaded *layout*. Lap records gained
  `trackConfig` and `simTrackName` (schema v2, both optional) so a lap can still be scored
  months after the session that set it.

- New test: `npm run test:refpace` (58 assertions), weighted towards the ways a lap gets
  attached to the wrong reference rather than towards the arithmetic.

## 0.43.0 — 2026-07-31

### Added

- **How much of the session is left now sits across the top of the fuel widget as well as
  the standings tower**, and says both halves of it: `LAP 12/40 · 29 LAPS LEFT`. The
  counter is where the race is; the laps left are what has to be fuelled and tyred for,
  and asking a driver to subtract those mid-corner is asking for the wrong answer.

  It matters most on the fuel panel, which had no session context at all. Every figure on
  it is measured against the race length — laps left in the tank only means something
  beside laps left in the race, and "−13.4 L margin" is a margin *to the finish* — so the
  panel was answering a question it never stated. It states it now, directly above the two
  gauges: 29 laps of race, 23.9 laps of fuel, 17.5 of energy.

  Laps left includes the lap being run (lap 12 of 40 leaves 29, not 28). That is the same
  count the fuel calculator finishes the race on, so the strip and the litres under it are
  answers to the same question rather than two that differ by a lap.

- **Practice and qualifying are named instead of counted.** They have a clock but no lap
  total, so `LAP 5` there was a personal tally shown where a position in the session
  belongs — five of nothing. Both panels now read `PRACTICE · 28:14`, the session and what
  is left of it, which is the thing being decided in a session with no finish to reach.
  A lap-limited qualifying session — unusual, entirely legal — still counts laps: the lap
  limit decides this, not the session's name.

### Changed

- The session strip is now one shared component rather than one panel's private markup, so
  the tower and the fuel panel cannot state a different number of laps to go. They are read
  as a pair and the whole strategy call is the subtraction between them; two hand-rolled
  copies that could drift by one lap would make that subtraction worthless. New in
  `scripts/test-session-headline.js` (`npm run test:session-headline`), which pins the
  practice/qualifying rule and the off-by-one, both of which are easy to undo by accident.

## 0.42.0 — 2026-07-30

### Added

- **Each of the fuel and energy bars now says how many laps it is worth.** `62.0 L · 23.9 laps`
  and `83.9 % · 17.5 laps`, on the bar itself, in both widgets. Litres and percent are not
  what anyone plans a race in — laps are — and neither figure converts to laps without
  the burn rate that was sitting two lines further down.

  The figure is per budget rather than shared, because the two do not run out on the
  same lap: the pair above is a car with six more laps of fuel than energy in it, which
  is the entire strategy call, and a single laps-left cell underneath could only ever
  have been right about one of them. It is the same pairing the car's own dash makes
  (`83.0L (37.6 laps)`), kept for each resource separately.

  Blank rather than a dash while the burn rate is still unknown — for the first lap or
  two of a stint there genuinely is no answer. The whole-lap bloom moved here from the
  quantity beside it: losing a whole lap of range is the event worth looking up for,
  and a bloom on every whole litre fired twice as often to say half as much.

### Fixed

- **The pit alarm could fire on lap one of a race with twenty laps of fuel in the car.**
  Not the alarm's arithmetic — the burn rate underneath it. Laps-of-range is level
  divided by burn, so an overstated burn understates the range in exact proportion, and
  the calculator was accepting level changes that were never driven at all.

  Three ways in, all landing on the **first** sample of a stint — the one that defines
  the average every later sample is judged against, and so the one the existing outlier
  test could not help with:

  - A **new session reloads every car's tank from its setup.** Sit out a practice on a
    full tank and start the race on the planner's 50.9 L and no lap ever runs backwards
    to announce the change, so the first race lap was "measured" as 83 L minus 48.7 L —
    a 34 L lap, fifteen times the real one. Measured against a real run: 12.9 L/lap
    recorded where the car burned 2.2, and the alarm arriving on lap one.
  - **Fuel edited in the garage**, or an energy allocation re-cut by a fuel-ratio
    change, is a level rewritten part way through a lap.
  - **Attaching part way round a lap** made the piece that was watched count as a whole
    one — the same error inverted, and the more dangerous of the two, since an alarm
    that reads three laps of fuel as nine simply never fires.

  Level changes consumption cannot explain are now spotted sample to sample, and the lap
  they land in is discarded rather than measured; no sample may exceed a quarter of the
  whole budget (nothing in this game does four laps on a tank); and the fuel and energy
  histories are dropped outright when the session changes, or when the broadcast focus
  moves to a different car — a burn rate carried from one car to another is a
  laps-remaining figure invented out of two.

## 0.41.0 — 2026-07-30

### Added

- **Fuel and virtual energy are now both on screen at all times, in litres and percent.**
  Neither widget previously showed how much fuel was actually in the car alongside the
  energy budget. They are two separate resources: they drain at different rates over a
  stint, run dry on different laps, and are topped up from different rows of the pit
  menu, so neither figure can be worked out from the other — which is exactly the
  calculation a driver was being left to do.

  The **fuel widget** gains a pair of permanent gauges above everything else — `FUEL`
  in litres with the tank fraction as its bar, `ENERGY` in percent with its own. They
  are written every frame and take no part in the 20-second FUEL/ENERGY rotation
  below them, so "how much is in the car" no longer disappears for twenty seconds at
  a time. The panel header carries both at once (`59.5 L · 82%`) instead of swapping
  with the view.

  The **fuel planner**'s live section becomes two permanent rows rather than one that
  switched between them. The budget that will actually end the stint keeps the Tier 1
  size and the other steps down a tier — still readable, since it is still a resource
  being managed, just not the one being driven to.

  On a car with no energy budget the energy bar is hidden rather than drawn empty: an
  empty bar reads as "energy exhausted", not "this car has none". The two bars are
  coloured apart — fuel keeps the house gradient, energy is flat cyan — so a glance
  cannot mistake them for one quantity split in half.

### Fixed

- **A tank that had not been read yet could render as `-1.0 L`.** The new gauges screen
  the fuel level through the provider's `UNKNOWN_VALUE` sentinel rather than a plain
  finite-number check, which would have shown the sentinel itself. A genuinely dry tank
  is still a real reading and still shows `0.0 L`.

## 0.40.3 — 2026-07-30

### Added

- **`+?` — a cut the stewards have not ruled on yet.** The header reads `4.75+? / 5`
  when an excursion has happened that the sim has not yet reported: at least 4.75,
  with more to come. A bare `4.75` would quietly claim the stewards had finished.

  This exists because the delay is now understood and cannot be fixed from outside the
  game. **LMU flushes its log one 4 KB block at a time** — measured, every append
  landing on the boundary (`+4141`, `+4134`, `+4128`, `+8264` for two at once) with
  gaps from 0.1 s to 26 s. So a charge arrives whenever unrelated log output happens to
  complete the block, which is why a lap crossing appeared to "trigger" the update one
  evening and a second cut did it the next. Nothing external can force it: 175 REST
  calls to the game wrote zero bytes, and polling faster cannot help because the bytes
  are still inside the game's process.

  The marker is **positive evidence only**. Our own geometry applies a margin and the
  sim charges on time gained, so a shallow cut that still scores can pass us by:
  present means "more is coming", absent does not promise the total is final.

### Fixed

- **Practice and qualifying no longer count down to a penalty that cannot come.**
  `/rest/sessions` reports `cuts_allowed` for every session type, but only a race
  spends it on a drive-through — practice invalidates the lap and lets the total run
  past the allowance. Observed live at 9.5 against an allowance of 5, with the game's
  own HUD showing the limit as infinity, and corroborated by the 727
  `Invalid Lap Cut Track` rulings in one evening's results files. Outside a race the
  pip row is hidden and the header reads `9.5 PTS` rather than `9.5 / 5`. An explicit
  `?limits=` override still wins.

- **The reader could latch onto a copy of a finished session.** The game keeps a plain
  `trace.txt` beside the dated logs: an exit-time copy of the session that just ended,
  byte-identical and carrying the same mtime — so the tie could win a
  newest-by-mtime comparison and leave the reader tailing a static file. Only
  `trace_<launch>.txt` is considered now.

## 0.40.2 — 2026-07-30

### Fixed

- **The points total read zero for the first ~2.7 hours of every session.** The game
  right-aligns the timestamp into a fixed-width column, so the same line arrives
  padded or not depending only on how long the game has been running:

  ```
  " 114.51s score.cpp   626: Track Limits: WarnPts: 0.25 …"   <- fresh launch, PADDED
  "16313.48s score.cpp   626: Track Limits: WarnPts: 0.50 …"  <- five hours in
  ```

  The parser anchored the timestamp at the start of the line, so it matched only once
  the seconds field grew to five digits — about 2.7 hours of uptime. Reported from a
  freshly launched race where nothing was recorded at all.

  Every fixture in the test suite had been copied from a five-hour-old session, which
  is exactly why 59 assertions passed over a reader that did not work in a new
  session. The suite now carries the padded forms of the same lines.

- **Restarting the *game* mid-stint lost the total the same way a restarting overlay
  used to.** A new trace file was picked up correctly, but the reader seeked to its end
  and started from zero — so any cuts taken before the rescan noticed the new file were
  silently forgiven. Rotation now recovers the session's total exactly as startup does,
  and clears the previous game's figures before it reads, so nothing can leak across
  either.

## 0.40.1 — 2026-07-30

### Fixed

- **Restarting the overlay mid-session reset the points total to zero.** The trace
  reader starts at the *end* of the log so that an old session's cuts are never
  credited to the current one — right for old sessions, wrong for the one in
  progress. Restart four cuts into a race and the driver was shown `0` while the
  stewards had them on 4.75, which is the one direction this number must never be
  wrong in: flattering the driver is what sends them back out to collect a penalty
  they did not know they were one cut away from.

  It now replays from the sim's own `SessionName` marker, and only from the **last**
  one in the file — anything earlier belongs to practice, or to a race that has since
  been restarted. With no marker in the window nothing is replayed and the total
  starts at zero, because lines that cannot be attributed to this session are worse
  than no lines at all. Verified against a live race: recovered 4.75 points from 9
  cuts, matching what the widget had been showing before the restart.

### Known limitation

- **A charge can take up to ~25 seconds to appear.** Measured, not estimated: LMU does
  not flush its trace per line, it writes in bursts, and one burst was observed
  carrying 27 seconds of game time in a single write —

  ```
  12:00:26   Off Track WP: 450     lag  1.2s
  ---        26 seconds of nothing
  12:00:52   626: WarnPts 0.00     lag 24.5s   <- held in the buffer this long
  12:00:52   No Track Cut          lag -2.1s   <- caught up
  ```

  So the driver's next off-track appears to "trigger" the previous charge, when what
  it actually does is generate the log volume that flushes the buffer holding it. The
  figures are correct when they land; nothing outside the game can force the flush,
  and polling faster does not help because the bytes are not on disk yet.

## 0.40.0 — 2026-07-29

### Added

- **The points total is now the sim's, not ours.** The Track Limits widget counted
  excursions from geometry and compared them against a hard-coded limit of 10. LMU's
  real allowance is a per-session setting, and its charges are nothing like an
  excursion count — so the number a driver was watching was wrong twice over. Both
  halves are now read from the sim, and the widget marks which is which: a leading
  `~` in the header means the figure is our estimate, and its absence means it is the
  stewards'.

  **The threshold comes from `/rest/sessions`**, which publishes the session's own
  setup:

  ```
  SESSSET_cuts_allowed = { currentValue: 5,  numStepsTotal: 63 }
  SESSSET_cut_rules    = { currentValue: 1,  stringValue: "Default" }
  ```

  `cuts_allowed` is **points, not cuts** — confirmed by driving it: one deep cut
  charged 1.00 and left four to go. `cut_rules` is deliberately not acted on. It has
  three states and only `"Default"` has been observed, so whether either of the others
  is a show-but-never-penalise mode is unknown, and promising immunity that is not
  there is worse than saying nothing.

  **The charges come from the trace log**, which is the only live source for them
  anywhere. Everything else was ruled out first, live, in a race session: `Extended`,
  `PitInfo` and `Rules` are all mapped and contain **zero printable strings**, so LMU
  never writes rF2's message fields at all; every REST message, incident and
  race-control endpoint 404s; and the standings row's 46 fields carry the penalty
  *count* and nothing else. The results XML holds exactly the right data and is written
  in a single burst when the session **ends**, which is too late to drive by.

  `score.cpp` writes a verdict line and a scoring breakdown for every excursion:

  ```
  4822: Track Limits: Back On Track; Lap: 1 LapDist: 3029.19
   626: Track Limits: WarnPts: 1.00 Pts: 0.84 TimeSkipped: 0.33 … MaxOffTrack: 12.91
  4083: Track Limits: Warning; Lap: 1 LapDist: 3183.09
  ```

  Three things about that took establishing, and each was a bug first. **The charge is
  driven by time gained, not by how far off the road the car went** — `Pts` goes
  negative when the driver *lost* time, which is charged as zero, so a 0.93 m excursion
  at 183 kph cost nothing while a 9.92 m cut that gained 0.33 s cost 1.00. **Every
  excursion is evaluated twice and only the second counts**: a provisional figure the
  instant the car rejoins, then the settled `Warning` or `No Track Cut` — the
  provisional ones read 3.75 where the settled verdict charged 0.25, and counting them
  put one session at 22 points against an allowance of 5. **The discharge is named
  `"Track Limits"`**, not "Drive Through", so the obvious pattern never fires; pit-lane
  speeding must not discharge it either, so the match is on wording rather than on a
  penalty appearing. Totals are per session and reset on `steward.cpp SessionName`,
  which covers a race restart.

  Validated against the sim's own arithmetic rather than by inspection. Replaying one
  race's trace reproduces its thirteen charges, in order, summing to exactly the
  **5.00** that earned the drive-through — the same sequence as that session's XML
  `WarningPoints`, whose `CurrentPoints` climbs to 4.75 and resets at 5.00, with the
  two events aligning in time (XML `et=382.4` ↔ trace `16313.45s`).

  Not included: **lap invalidation**. The XML reports it and the trace has no
  equivalent line, so nothing claims it live. `scripts/probe-lmu-penalty.js` now logs
  `countLapFlag`, the likeliest candidate, so a single cut will settle it.

- **`scripts/test-tracelimits.js`** — 54 assertions on lines copied verbatim out of a
  live trace, now part of `npm run test`. Two are regressions for bugs the real file
  found and hand-written fixtures never would have: JavaScript's `.` does not match
  `\r`, so the CRLF log defeated the `$` anchor and *every* genuine line parsed as
  `null`; and searching for `Pts` matches inside `WarnPts`, silently returning the
  charge where the raw score was asked for.

- **`scripts/probe-lmu-penalty.js` keeps what it finds.** It printed to a terminal that
  gets closed, scrolled past, or killed with the sim — taking the one event it was left
  running for hours to catch with it. Changes now append to
  `~/.apex-overlay/penalty-probe.jsonl` as raw records, and it samples the lateral
  geometry at 4 Hz (an excursion is over in a second; at 1 Hz a fast one is a single
  reading or none), excludes the pit lane, and records the minimum speed through each
  excursion so a spin or a crawl back onto the road is separable from a cut taken at
  racing speed.

## 0.39.0 — 2026-07-29

### Added

- **The tyre grid names the reading it is showing.** It cycles between core
  temperature, surface temperature and remaining tread, and all three are
  two-or-three-digit numbers — so with the view bound to a wheel button, where
  you cannot see what you pressed, there was no way to tell which one was on
  screen. A label now sits above the grid: `CORE TEMP`, `SURFACE TEMP`,
  `TREAD LEFT`. Tread gets the accent colour, being the odd one out among the
  temperatures and the fastest way to see the cycle has wrapped.

  The label names what actually reached the big line, not what was asked for:
  `auto` resolves to one of the three, and an explicit pick falls back when its
  channel is missing, so naming the request would sometimes name something that
  is not on screen. `auto` says so as well, so a deliberate pick is
  distinguishable from the default.

- **Track condition in the weather widget.** The surface in words — `DRY`,
  `DAMP`, `WET`, `VERY WET`, `SATURATED` — with a `▲`/`▼` for whether it is
  getting wetter or drying. A percentage answers "how wet" and not "what does
  that mean for me": the tyre call changes at DAMP→WET, not at 41%. The
  percentage stays alongside it, and the change glow now fires on crossing a
  band rather than on the number, which had been creeping all lap.

  The trend is measured over three minutes rather than between polls. Wetness
  moves slowly and the feed jitters, so differencing consecutive samples reports
  a track flickering between drying and wetting all session.

  **The grip/rubbering-in level is not included, because it is not published.**
  No REST endpoint carries it and the shared-memory buffers that might
  (`Extended`, `PitInfo`) read empty. `scripts/probe-lmu-penalty.js` watches both
  and will show it the moment it appears; until then this readout covers the
  wetness half of what the in-game MFD shows and claims nothing about the rest.

### Fixed

- **The relative strip's CURRENT lap time ran seconds short.** It was REST
  `timeIntoLap`, which is the *position-derived estimate* already known to be
  useless for the delta: it reports the same value at a given distance whatever
  the lap is actually taking, so any lap slower than the pace it assumes reads
  short — by exactly the amount you were losing.

  It now uses the delta engine's own clock, a real elapsed time measured from
  the interpolated start/finish crossing, so the current lap and the delta beside
  it can never disagree. `timeIntoLap` remains the fallback until the engine has
  seen a crossing, because before that an estimate beats nothing.

- **The pit alarm stayed up after the stop that answered it.** Two separate
  faults, and between them they kept it on through the refuel, out of the pit
  lane and round the next lap.

  **The alarm could not be switched off.** Fuel and virtual energy each run their
  own calculator and each publishes its own `pitThisLap` inside the block it
  returns. Those two blocks were merged and a decision spread over the top —
  which cannot clear anything, because "no alarm" is an *absent* key and an
  absent key does not overwrite a present one. So the in-pit suppression that was
  supposed to silence it in the lane silently did nothing, and an energy-driven
  alarm reached the widgets with **no reason attached** — rendering with the
  default wording and telling a driver who was low on virtual energy to pit for
  *fuel*, over and over, right through the stop that fixed neither. The decision
  is now a single pure function that is the only thing allowed to set the flag,
  and it clears the field before applying its answer.

  **Fuel going in was measured against the wrong moment.** The stand-down
  compared the level against where the *lap* started, which is up to a full lap
  stale by the time a driver reaches their box: take on two laps' worth after a
  lap that burned three and the level is still below where the lap began, so the
  alarm never stood down. It now watches for the level *rising* between
  consecutive samples — burning fuel only ever takes it down, so any rise is the
  rig putting some in, and that is true the instant the hose goes on.

  Found from live telemetry mid-stop: `veFraction 0.09` with `fuelFraction 0` and
  `pitting: true` — the tank was fine, the energy was not, and the alarm was
  saying "FOR FUEL". Seven new checks in `npm run test:fuel` (25 there now)
  cover both: a partial splash smaller than the lap's burn still clears it,
  ordinary consumption never does, and an energy-only call names ENERGY.

## 0.38.0 — 2026-07-29

### Added

- **The penalty now says which penalty it is.** With the in-game HUD off, a
  penalty was a bare "1 PENALTY" — the count, never the kind — and a
  drive-through and a stop/go are not served the same way. The Track Limits chip
  and the MFD's RACE CONTROL row now read **STOP/GO** (or `2× STOP/GO`) when the
  sim has named one.

  Where the kind actually lives took finding. LMU publishes the *count* in three
  places and the *kind* in none of them; what it does do is **insert a row into
  the pit menu for the penalty it wants served, named after it**. Confirmed live,
  in both directions, which is what makes it trustworthy rather than a
  coincidence:

  ```
  penalties = 1  →  menu carries  PMC 1  "STOP/GO:" = "Yes(0Laps)"
  penalties = 0  →  that row is absent from the menu entirely
  ```

  The menu is already on the wire every 500 ms for the MFD widget, so this costs
  a lookup and nothing else. The row's *presence* is the signal — its value is a
  choice about this stop, not a statement that the penalty has gone.

  **An unrecognised row produces no claim at all.** Only the stop/go wording has
  been observed; a drive-through has not, so the match list carries the plausible
  spellings and anything outside them falls back to the bare count. Told
  "STOP/GO" a driver stops in their box, and doing that to discharge a
  drive-through does not serve it — it turns twenty seconds into a lap. Being
  unhelpful is recoverable; being confidently wrong here is not.

- **"PENALTY SERVED" — confirmation that it counted.** Green and steady on the
  Track Limits banner for eight seconds, and on the MFD row, when the sim's
  outstanding count *decreases*.

  That decrease is the only confirmation anywhere in the feed: nothing says "that
  drive-through counted". Without it a driver leaves the pit lane not knowing
  whether it took, which is exactly when they go round again to be safe and pay
  for the penalty twice. It outranks a freshly-issued penalty on the banner —
  if both fired, the discharge is the newer event and the one being asked about
  — and it is deliberately *not* red or pulsing: the driver is rejoining
  traffic, and this only has to answer "did that count?".

- **`scripts/probe-lmu-penalty.js`** — watches the penalty count, the pit menu,
  and the `Extended` / `PitInfo` shared-memory buffers, printing a line whenever
  anything penalty-shaped changes. Run it and drive; the next penalty of either
  kind is captured exactly as the sim words it, so the drive-through row can be
  pinned the same way the stop/go was rather than guessed at.

## 0.37.0 — 2026-07-29

### Added

- **The pit call now makes a sound.** A short beep, played as a **triplet**, on
  the same trigger as the flashing bar. The supplied clip is 130 ms on its own,
  which is under the length at which a sound registers as a deliberate signal
  rather than as something that might have been the car; three in quick
  succession is unmistakably a pattern, and the pattern is what makes it
  identifiable as *this* alarm and not the track-limits blip.

  It repeats roughly four or five times over the lap it is up for. Often enough
  that it cannot be missed while the driver is busy, rarely enough that it stays
  an alarm instead of becoming background noise to be tuned out. The widgets
  simply ask for the cue on every frame the alarm holds; the audio layer's
  per-cue rate limit owns how often that is actually heard.

  The cue fires from the shared alarm bar rather than from the widgets, for the
  same reason the bar itself is shared: an alarm the driver can hear but not see
  — or see but not hear — is one they have to stop and reconcile.

### Changed

- **`audio.js` can play samples, not only synthesised tones.** This is the first
  cue with a file behind it, and it is meant to stay close to the last: the
  module's rationale for synthesising everything (no decode, no buffer, no file
  to 404, no network) still holds for routine cues, and is now written down as
  such rather than as an absolute. The fuel call earns the exception because it
  is the only alarm that demands the driver change their race within the lap,
  and it has to be identifiable as itself in the half second before they think
  about it — more than a sine tone can carry. It costs 4 KB, fetched and decoded
  once per source.

  Every sampled cue carries a synthesised `fallback`, played if the file 404s or
  the host refuses to decode it. An alarm that is silent because an asset did not
  load would be the worst possible bug in that file.

- Static server now serves `.mp3`, `.ogg` and `.wav`.

## 0.36.0 — 2026-07-29

### Added

- **"PIT THIS LAP FOR FUEL" — a flashing alarm on both fuel widgets.** Solid
  red, full width, pinned above everything else in the fuel calculator *and* the
  fuel planner. It is deliberately outside the overlay's glance hierarchy: every
  other readout competes for attention politely, in a tier that says how much it
  is worth, and this one is not competing.

  What it means is narrow on purpose. Not "you are getting low" — that is what
  the margin and laps-left are for. It fires when, from where the car is on the
  road right now, there is not enough left to finish this lap and complete
  another one **even driving the rest of it as economically as anyone
  realistically can**. It is the point where saving has stopped being an option
  and the only remaining choice is which lap you come in on.

  Fuel and virtual energy are both checked, and the alarm names which one ran
  out — "FOR FUEL" and "FOR ENERGY" send the driver to different rows of the pit
  menu. Energy wins a tie, being nearly always the tighter of the two in these
  cars. It never fires on the final lap of a race, where pitting would throw
  away the finish the alarm exists to protect, and it stands down the moment
  fuel actually goes in.

  **The timing is the hard part, and the obvious implementation gets it wrong.**
  Re-asking the question every frame — fuel left against road still to cover —
  fails in exactly the case that matters. Both sides of that comparison fall as
  the lap runs: the tank drains at the real burn rate, the requirement shrinks at
  the *saving* rate, so the margin between them erodes by only the difference, a
  tenth of a lap's fuel over a whole lap. A car that begins the lap a hair inside
  the limit therefore trips it a hair before the line — the alarm arrives at the
  pit entry it was meant to warn about. So the call is taken **once, as the line
  is crossed**, which makes it stable for the whole lap and delivers it with a
  whole lap in hand. A continuous net still runs underneath for the case the line
  decision cannot see: not enough left to reach the line at all.

  Covered by `npm run test:fuel` (15 checks), including the regression guard for
  the timing — on the boundary lap the alarm must stay clear on the lap the car
  can still make, and appear within the first tenth of the next one.

- **Demo mode can show it.** The simulator raises the same call as its tank runs
  down. It is the loudest thing the overlay ever does and nobody should first
  meet it in a race.

## 0.35.0 — 2026-07-29

### Added

- **The delta bar now shows the lap it is projecting.** `PROJ` under the bar is
  `sessionBest + delta` — the same projected-lap number LMU's own dashboards
  carry. The delta says how the lap is going; this says what it adds up to,
  which is the one you want when you are chasing a target time. It is Tier 2,
  well under the delta itself, and takes the delta's colour so a glance says
  better-or-worse without reading the digits. Two decimals, not the standings'
  three: it is recomputed every frame off a live delta, so the thousandths never
  sit still and showing them makes a steady projection look like it is churning.

  The engine already computed this — it just had nowhere to go while
  spectating. The REST delta engine now returns its whole pace block rather than
  a bare number, so the projected lap (and the pace widget's session and last
  columns) work for the focused car whoever is driving it. The all-time column
  stays empty for a spectated car by design: a rival's cross-session PB is not
  ours to keep.

- **Chevrons in the delta bar, marching the way the lap is going** — rightward
  as you gain, leftward as you lose, and faster the bigger the delta. Peripheral
  vision reads motion long before it reads digits, which is the point of a bar
  you glance at mid-corner rather than study.

  They take the half-track on the delta's side and sit *above* the fill, not
  inside it: inside, they spend most of their life behind the value, because the
  fill grows outward from the same centre the number occupies. A mask fades them
  out towards the middle so nothing crowds the number, and one `scaleX(-1)` for
  the losing state points them the other way, reverses their travel and mirrors
  the fade in a single property. Drawn as a tiled background rather than DOM
  nodes, so it is one compositor-level animation with no per-frame layout, and
  it costs the same at any bar width. Honours `prefers-reduced-motion`.

- **Demo mode has a pace block.** The simulator emits `paceDeltas` derived from
  its own wandering delta. Demo mode is how the overlay is set up, and how it
  looks whenever LMU is unreachable, so a permanently blank projected lap there
  would read as broken rather than as waiting.

## 0.34.0 — 2026-07-29

### Fixed

- **The delta bar now holds still.** It swayed and twitched instead of settling,
  which made it useless for the one thing it exists for — telling you whether
  the corner you just took was worth anything. The delta is `t − t_ref(d)`, so
  an error of a few metres in *where the car is* lands on screen as tenths of a
  second, and the position axis was carrying three separate errors of exactly
  that size:

  - REST snapshots are published on the game's own clock and arrive over HTTP,
    so each one is already 5–85 ms old when it lands, by an amount that varies
    packet to packet. Extrapolating by the snapshot's measured age (arrival →
    now) cannot recover the part that elapsed before arrival.
  - Because that leftover staleness scales with speed, it was not a constant
    offset cancelling between the live lap and the reference lap. It was a bias
    that changed shape around the lap — measured at −0.07 s mean, drifting
    through the corners, on a lap driven identically to its own reference.
  - Every REST arrival landed as a step, so the readout twitched at the poll
    rate. On top of that, a torn shared-memory read froze the delta's *time*
    axis for a frame while the position axis kept moving, dropping the readout
    at a full second per second until the clock caught up: ±0.09 s of jump on
    its own.

  The position axis is now a complementary filter. Fast motion is integrated
  from the car's own speed — shared memory, same buffer and same instant as the
  delta clock, no network in between — and the REST position is used only to
  correct slow drift, pulled in over a second, which low-passes its noise away.
  Because the prediction uses live speed there is no lag to pay for that long
  time constant, and what lag remains is identical on the live lap and the
  reference lap, so it cancels in the subtraction instead of showing as sway.
  The engine also holds its last answer when the sim clock does not advance.

  Under a rig that models the real feed (braking zones, jittering snapshot
  latency, 5 % torn reads) driving a lap identical to its own reference, where
  the correct readout is a flat 0.00: error spread **0.150 s → 0.045 s**, bias
  **−0.069 s → −0.003 s**, worst frame-to-frame jump **0.084 s → 0.002 s**.
  Committed as regression checks in `npm run test:delta`.

- **Spectated cars now have a delta at all.** Chasing the sway into the
  spectated path turned up something worse than sway: that bar was reading
  `timeIntoLap − refTimeAt(d)`, and REST **`timeIntoLap` is derived from
  position** — at a given distance it returns the same value on a fast lap and a
  slow one. The subtraction cancelled by construction, so the readout sat at
  0.00 whatever the car did. Perfectly steady, and saying nothing. (This was
  written down as a known dead end when the driven car's delta was rebuilt in
  0.6.5, and has been the spectated behaviour ever since.)

  Spectated cars now run the same engine as the driven car, per car: a real
  clock — the sim's `mElapsedTime` when this PC has a car in the session, wall
  time on a spectator or broadcast box — with lap boundaries from the distance
  fraction wrapping past the line, and the same road-position observer on the
  distance axis. On the rig above, a spectated car driving a lap identical to
  its own reference holds to a **0.035 s** spread, and a lap 0.32 s slower now
  reads **+0.34** where it used to read 0.00.

  Two knock-on changes. **Every car in the feed is tracked on every frame**, not
  just whichever one has the camera — a director cuts constantly, and a car
  whose laps were only recorded while it was on screen has nothing to compare
  against the moment it cuts back. Only the focused car's deltas are computed,
  so this costs a lap-boundary check per car, not six interpolations. And a car
  that vanishes for a while (garage, feed dropout) now **re-anchors** rather
  than carrying a lap start from ten minutes ago that would put every delta past
  the sanity limit until it next crossed the line.

  One deliberate loss: the old tracker would arm off a **partial** trace, giving
  a delta over whatever slice of the track it had seen. Times measured against a
  start line the car was never observed crossing can't be trusted now that we
  measure the lap ourselves, so a full lap from the line is required. In
  practice availability improves, because cars are no longer only recorded while
  on camera.

## 0.33.0 — 2026-07-28

### Changed

- **The binder can now cover a bare rig completely — 15 proven keys against 13
  functions.** It shipped with six, three of them assumed rather than tested,
  which meant a driver with nothing bound got Pit Request and five aids and a
  list of "no spare key left" for the rest. Every key in the pool has now been
  bound to a real LMU function, pressed into the running game with `SendInput`,
  and watched moving the car's own value in shared memory. Nothing in it is
  inferred.

- **F16–F24 are excluded, despite working perfectly.** They were the obvious
  candidates — DirectInput's names stop at F15, so `0x67`–`0x6F` look like
  unclaimed space, and all ten drove the game on the first try. Then Windows was
  asked what they actually are: `MapVirtualKey` maps them straight onto the F16+
  virtual keys. F13–F24 is precisely what a **Stream Deck** emits for "a key no
  game uses", so binding them would have put the overlay on a collision course
  with the one peripheral most of this audience owns. They worked *because* they
  are ordinary function keys, which is exactly the disqualification.

  The pool is instead built from scancodes Windows maps to **no virtual key at
  all**, or to unassigned OEM slots — 21 of them exist, 15 are now proven, and
  the remaining six are noted in the source for when they are needed. A test
  asserts the pool can never drift back into the F-key range.

## 0.32.0 — 2026-07-28

### Fixed

- **Traction control moving on its own when a pit value changed.** Not a
  misreading — two actions on one button. The bindings panel offered a delta
  action per driving aid (`aid.tc`, `aid.abs`, …) alongside the four MFD cursor
  controls, and nothing stopped one wheel button carrying both. On the rig this
  was found on, button 46 was `pit.rowUp` **and** `aid.tc` inc, button 48 was
  `pit.valueInc` **and** `aid.tc` dec. A wheel button is not consumed, so both
  fired every time: scrolling the cursor up raised TC, raising a pit value
  lowered it.

  The per-aid actions are removed. They were redundant as well as harmful — the
  MFD cursor walks the aid rows along with everything else, so ▲ ▼ + − reach
  every aid without a binding of their own, which is the entire point of having
  four buttons instead of twenty.

- **Bindings left behind by removed actions are cleaned up on launch.** A stale
  binding is not just untidy: a global hotkey for an action that no longer
  exists still **consumes the key**, so it stops reaching the sim and does
  nothing in exchange, and neither it nor a stale wheel binding is visible in
  the UI, because the row it belonged to is gone. Only ids this app has actually
  removed are dropped — an explicit list, never a sweep against the live
  registry, because half of it is conditional and a bad load would otherwise eat
  a driver's pit bindings.

- **The "×" on a binding row now clears the wheel binding too.** It only ever
  cleared the *key*, which is not what a row-level clear says it does: the wheel
  binding stayed and kept firing, and the only way to remove it was a
  right-click on a chip that advertised nothing. That right-click still works
  and now says so in its tooltip.

## 0.31.0 — 2026-07-28

### Added

- **One-click LMU control binding, on keys nobody can be using.** The overlay
  can only press what LMU has bound to a *key*, and most drivers have their aids
  on wheel buttons and nothing else — so on a fresh rig half these controls
  cannot be driven at all until somebody hand-binds a dozen functions in the
  game's menus. Settings now has an **LMU controls** card: it shows what is
  already bound, what it would bind, and writes the missing ones.

  The keys it claims are Japanese and Brazilian keys — `CONVERT`, `NOCONVERT`,
  `YEN`, `KANA`, `ABNT_C1`, `ABNT_C2`. The point is that they exist in
  DirectInput and on no keyboard the driver owns, so **nobody can already have
  bound them** in LMU, and no OBS or Discord global hotkey can be listening for
  them either. Every code is below `0x80` deliberately: the other exotic codes
  resolve to `E0`-prefixed scancodes — the media keys — so binding one would
  mute the driver's music every time the overlay changed a brake bias.

  Verified against the running game rather than assumed: `CONVERT`, `NOCONVERT`
  and `YEN` were each bound to a real LMU function and pressed with `SendInput`,
  and the car's own aid values moved in shared memory. The other three are the
  same class of key and are only used after those three.

  Two safety rules, both tested: a function the driver has already bound is
  never touched, so re-running is a complete no-op (an earlier binder walked a
  binding down the keyboard on every run and quietly took over Quick Chat #9);
  and a key already present anywhere in the file is never handed out, because
  "nobody can press a Japanese key" is a good reason to expect it to be free and
  not a guarantee. A timestamped backup is taken before any write, and **Undo**
  restores it.

  It refuses while LMU is running, and says why. That is not caution: LMU
  rewrites its controls file from memory when it exits, so a write made with the
  game up survives a test and is gone at the next launch — the worst kind of
  failure, because it looks like success.

- **TC Slip and TC Power Cut are adjustable, not just readable.** Their LMU
  function names are in no config file on disk — the game only writes a function
  into `keyboard.json` once it is bound — so they were found by binding
  candidates and seeing which moved the car: `Traction Control Slip Angle Up`
  drives the slip byte, and `Traction Control 2` turns out to be the **power
  cut**, not a second TC map. Both now carry `±` and the cursor walks them.

## 0.30.0 — 2026-07-28

### Changed

- **The driving aids are read from the car now, not counted.** TC, ABS and the
  motor map were *estimates*: seeded from the setup value, stepped by every press
  the overlay made and every press on the wheel buttons LMU had them bound to,
  and tagged `est` because they could drift from the game with no way for the
  driver to tell. They are real readings, live off the telemetry record, and the
  tag is gone.

  The finding they were built on — "no live value anywhere, verified twice" —
  was wrong, and in two ways that are worth writing down because both are easy
  to repeat. The values are single **bytes** in what stock rF2 leaves as
  reserved expansion space, so a scan looking for doubles or ints steps straight
  over them. And every car except the driver's own publishes **zeros** there, so
  a probe on the wrong record shows an empty block, which looks exactly like
  "the sim does not expose this".

  Sampled live against the game to confirm: TC 7/11, ABS 9/9, motor map 1/1 —
  matching both LMU's own MFD and the numbers the overlay had been counting.
  Cross-checked against SimHub's LMU struct, which declares `mRearBrakeBias` at
  the same offset this project had already verified on track.

- **Two aids that were never shown at all: TC Slip and TC Power Cut.** LMU
  carries the traction-control slip angle and power cut as separate settings
  from the TC map, and both are readable. They have no keyboard function in LMU,
  so they read live but carry no `±` and the cursor walks past them — the same
  rule every other unbindable control follows.

- **Aids show their headroom.** A row reads `7/11` rather than `7`, so the step
  and what the car allows are one glance rather than two. A control this car
  does not have (a GT3 with no motor map) is omitted rather than shown as a
  permanent `0`, which reads as "turned off" — a different and more alarming
  thing to tell a driver.

### Removed

- **`server/aidShadow` and everything that fed it.** The estimate tracker, the
  `/api/mfd/aidresync` escape hatch it needed, and the wheel-button polling in
  the desktop app that ran whenever the server was up purely to watch the
  driver's own aid presses. None of it has a job once the values can be read.

- **Reading LMU's controller binds (`direct input.json`).** That file was parsed
  on every bind read so the estimate tracker could watch the buttons the driver
  actually uses. Nothing needs to know what the wheel is bound to now, so the
  parse, the `WheelBind` type and the `incWheel`/`decWheel` fields are gone —
  one fewer file read on a path that runs on every aid press.

## 0.29.0 — 2026-07-28

### Fixed

- **The TIRES row cycles compounds, and nothing else.** `±` on it now goes
  `No Change → New Medium → New Wet`, all four corners together — plus
  `New Soft` / `New Hard` when the car and the event have them, since the list
  comes from the sim and nothing here knows what a compound is.

  Two of the slots LMU publishes on a tyre row are not compounds, and both were
  reachable: `INVALID`, which is a compound this car does not run at this event,
  and `Mixed Tyres`, which is a *state* — what the row reports when the corners
  disagree — rather than something to select. Pressing `+` twice past `New Wet`
  used to book `INVALID`, which is not a tyre. Both are now skipped everywhere,
  including on the per-corner rows.

  The row also clamps at both ends rather than wrapping. That is the rule the
  sim's own rows follow, and here it matters in its own right: wrapping from the
  last compound round to `No Change` would cancel the tyres the driver had just
  booked, on a control they are pressing without looking.

- **The TIRES row shows what the crew will actually fit.** LMU leaves its own
  `TIRES:` row on `Mixed Tyres` even when all four corners agree — set the
  corners individually, or through this overlay, and the row claims a mixed set
  that does not exist. It is now projected from the corners, and reads `Mixed`
  only when they genuinely differ.

- **A tyre change is verified against the sim before it is reported.** LMU does
  not always take a tyre write: observed live in one session, asking for
  `No Change` from `New Medium` left the corners on `New Wet`. Reporting the
  request as though it had landed made a held `−` oscillate between two
  compounds, because the next press computed from the sim's real state while the
  display showed ours. Tyre writes now read back what the game kept.

- **A press can no longer act on a row the driver did not aim at.** When the
  anchored row disappears — the menu changes shape, or the sim leaves its
  session and takes the whole pit list with it — the cursor fell back to an
  index into a list that had just lost twenty rows. That pointed at SERVE, whose
  action strips the entire pit stop. It now re-anchors and refuses the press,
  saying which row it landed on; the next press acts on that row.

## 0.28.0 — 2026-07-28

### Fixed

- **The MFD highlight can no longer land on two rows at once, or appear to jump
  backwards.** The widget fell back to the cursor's INDEX whenever it could not
  find the cursor's row by name in the pit list — and that index counts a
  different list. The server walks `[SERVE, PIT REQUEST, …the sim's rows]`; the
  widget searched the sim's rows alone, so a cursor sitting on `PIT REQUEST`
  (index 1) lit `PIT REQUEST` *and* the second pit row, and `SERVE` (index 0) lit
  `SERVE` and `DAMAGE`. Wrapping off the end of the list into those rows is what
  read as "▼ jumped back up to DAMAGE".

  Every walkable row now carries the server's own section-scoped key
  (`pit:FL TIRE:`), and the highlight matches on that and nothing else. When the
  cursor is on a row this instance is not drawing, nothing is marked — pointing
  at a nearby row is worse than pointing at none, because it tells the driver
  their buttons are aimed somewhere they are not.

- **The race-control rows are drawn in the order the cursor walks them.** The
  list read PIT REQUEST above SERVE while ▼ visited them the other way round, so
  one downward press moved the highlight upward. Both the order and the values
  now come from the cursor poll, so the drawn list and the walked list cannot
  disagree again.

- **The duplicate TIRES row is gone.** The widget drew its own collapsed
  all-four-corners row at the top of PIT STRATEGY, a few lines above the sim's
  own `TIRES:` entry, which does the same job. Being the widget's invention
  rather than a row the server walks, it was also the one row ▲ ▼ could never
  reach. Setting all four corners in one press remains as the bindable
  `pit.tyreCompound` action.

### Changed

- **▲ ▼ + − now reach every adjustable row on the widget, driving aids
  included.** Brake bias, TC, ABS and the motor map were mouse-only; a control
  that can only be clicked is a control a driver cannot use, which is the whole
  reason the cursor exists. The cursor walks ONE list — race control, then the
  sim's pit menu, then the aids, in the order they are drawn — and the only line
  it skips is the PENALTIES readout, which has nothing to set.

  Aids are stepped by pressing LMU's own bound key, so unlike the pit rows they
  need the sim frontmost; the row reports that in those words when it is not.
  Only aids LMU actually has bound are walked, since an unbound function cannot
  be triggered at all. The key press and the shadow-value bookkeeping behind it
  are now one implementation (`src/server/aidRows.ts`) shared by the widget's ±
  and the bindable controls, rather than a copy each.

## 0.27.0 — 2026-07-27

### Changed

- **SERVE and PIT REQUEST are reachable from the four bindable controls.** They
  were rendered as rows but were not IN the list the pit cursor walks, so ▲ ▼
  scrolled straight past them and only a mouse could touch them. That is the
  wrong way round: the single moment a driver most needs to serve a penalty is
  the moment they least want to be finding a mouse.

  The cursor now walks a combined list — the overlay's own rows first, then the
  sim's — so scroll-scroll-plus reaches them exactly as it reaches FL TIRE. They
  behave like every other row: ± changes the value, clicking a row's ± aims the
  cursor at it, and a wheel button and a click stay in agreement because both go
  through the one server-side cursor.

  SERVE cycles `OFF → DRIVE-THRU → STOP/GO`, and the distinction is not
  cosmetic: both strip the stop back to no service, but a stop/go means stopping
  in your box so the pit stop IS requested, while a drive-through means driving
  the lane without stopping so it deliberately is not.

  These rows **clamp** rather than wrap at their ends, unlike the sim's. Wrapping
  is right for a value; it is wrong for a row whose last option strips a pit
  stop, because one extra press on a control the driver is not looking at would
  roll round and do something they were not reaching for.

### Fixed

- **`scripts/bind-lmu-key.js` no longer walks a binding down the keyboard on
  re-runs.** It counted the target function's OWN key as occupied, so the
  auto-picker skipped it and handed out the next one down: run it twice and
  `Pit Request` moved F10 → F11, three times and it was on F9, quietly taking
  over Quick Chat #9. It now ignores the function's own binding, and an
  already-bound function is left alone entirely unless `--key` asks for a
  specific one — so re-running is a proven no-op, which matters for a tool people
  run again when they are unsure it worked.

## 0.26.0 — 2026-07-27

### Changed

- **Track limits are counted in POINTS now, because that is what LMU judges them
  in.** The sim does not run a strike count: every infringement scores, weighed by
  how far off you went, whether you were on the throttle and whether you were at
  the speed expected there, and a drive-through follows once the running total
  passes a threshold the *session* configures. A single infringement worth 3
  points is an instant drive-through on its own.

  So the headline is points against a limit (configurable — leagues publish
  theirs on the event page), a deeper cut scores more than a wheel over the line,
  and the widget stops pretending three strikes is the rule anywhere.

- **The audio cue fires while the point can still be avoided, not after it
  lands.** This is the change that makes the cue worth having. LMU raises a Race
  Control notice the moment you are **at risk** and gives you a brief window to
  slow down while the violation is calculated — lift inside it and the
  infringement costs nothing.

  The widget now shows **LIFT** and sounds the tone at the *start* of that window.
  Lift and it flips to a green **SAVED** and goes quiet; a prompt that keeps
  sounding after you have complied is how people learn to ignore prompts. A
  `negated` count tracks how many you have given back, which is the only
  encouraging number on the widget and the one that proves the lift is working.

  The cue is edge-triggered rather than left to the audio module's rate limit:
  that limit is one second and the window is 1.2, so the old code sounded the tone
  **twice** per excursion — measured. Two beeps for one instruction reads as an
  alarm rather than a prompt, and lengthening the rate limit would have swallowed
  the second of two genuinely separate excursions.

  With no throttle channel (spectating) every excursion scores, rather than
  quietly forgiving ones that did cost the driver points in the sim.

- **Tyres are one MFD row, not a panel of buttons.** The compound choice moved
  onto a **TIRES** row at the top of PIT STRATEGY — where the sim's own all-four
  entry would be, beside the per-corner rows it drives — cycling the compounds the
  car actually has in the sim's own words (`New Medium`, `Used Medium`, `New
  Wet`…). A control that looks different from its neighbours reads as a different
  kind of thing, and this is not a different kind of thing.

- **Pit request and serving a penalty are MFD rows too**, under **RACE CONTROL**,
  alongside the outstanding penalty count.

  `SERVE` now distinguishes **DRIVE-THRU** from **STOP/GO**, which is not
  cosmetic: both strip the stop back to no service, but a stop/go means stopping
  in your box so the pit stop *is* requested, while a drive-through means driving
  the lane without stopping so it deliberately is **not**. Requesting a stop for a
  drive-through is how drivers turn a drive-through into a drive-through plus a
  pit stop.

### Added

- **`scripts/bind-lmu-key.js`** — writes the missing `Pit Request` keyboard
  binding into LMU's own config, so the overlay has something to press. LMU
  exposes no pit-request route in its API and a wheel-button binding cannot be
  synthesised, which is why REQUEST PIT could not work for most drivers.

  It **refuses to run while LMU is open**, and that guard is the reason this is a
  script rather than a file edit: the game rewrites `keyboard.json` from memory
  when it exits, so an edit made with it running appears to work, survives a test,
  and is gone the next time you launch. A timestamped backup is written before any
  change and `--restore` puts it back.

## 0.25.0 — 2026-07-27 "Postbox"

Laps now reach the league. v0.24 recorded them; this connects that record to the
Apex & Chill database so a leaderboard has something to rank.

### Added

- **The lap uploader.** Your best clean lap per track and class, and your daily
  lap counts, are sent up in the background — on launch, when you sign in, every
  few minutes while the app is open, and on demand from the Dashboard.

  What goes up is **two aggregates, not laps**. Four hundred practice laps become
  one row saying "400" and one saying "your best was a 2:18.080". The full lap
  history stays on your machine.

- **A sync line on the "This week" card**, with a *Sync now* button. It reports a
  state rather than a failure, because none of these are errors: signed out means
  your laps are safe on disk and will go up when you sign in; offline means the
  same and it will retry.

- **The database behind it** (Supabase): a track dictionary with an alias table,
  a best-lap row per driver/track/class, and per-day activity counters. Clients
  have **no write access to any of it** — two `security definer` functions are
  the only way in, so every rule about what may reach a board lives in one place.

### Notes

- **There is no upload queue, on purpose.** The obvious design — a queue of laps
  and a cursor — has a failure mode this one cannot have: a cursor that desyncs
  from the data, which either double-counts or silently drops laps with no way to
  tell which. Instead both server functions are idempotent (the day counter keeps
  the *greater* value; a best lap only ever replaces a *slower* one), so the app
  recomputes what the database should say and sends that. Sending it twice is a
  no-op by construction.

  The consequence worth knowing: `lap-sync.json` next to your settings is a
  cache, not a ledger. Deleting it causes one burst of redundant requests and
  changes nothing else. Verified against the live project — re-sending a full
  day's rows after wiping the cache left the totals identical.

- **A row the server refuses for good is never retried.** An impossible time or a
  day outside the accepted range is remembered as refused; without that, one
  malformed lap becomes a request every five minutes for the life of the install.

## 0.24.0 — 2026-07-27 "Logbook"

The lap database. Every lap you drive is now recorded locally, and the Dashboard
carries a rolling 7-day summary of it. This is the foundation the league
leaderboard is built on — the boards themselves come next, once these numbers
have been proven against real driving.

### Added

- **The Dashboard's stat tiles are now about your driving**, as the design
  system's Hub specifies: laps this week, time driven, overlays active, clean
  laps. They replace the feed state, the port and the update rate — all three of
  which the footer status bar already carries, which is presumably why the
  design spends the strip on the driver instead.

- **"This week", on the Dashboard.** The design system's weekly chart: one bar
  per day over a rolling seven, the busiest lit with the brand gradient and
  captioned with its lap count. A chart rather than a total because the question
  a driver asks of their week is *when did I drive* — one number cannot tell
  four solid days from one enormous one. Days with nothing on them still get a
  bar; the gap is the point.

  The window is *rolling* rather than Monday-to-Sunday: it needs no timezone
  policy to mean something, and the card spells out which seven days it is
  counting so "this week" is never ambiguous.

- **Best clean laps this week** — your quickest clean lap at each track in each
  class, in the design system's leaderboard row. Deliberately **unranked**: a
  position only means something within one track and one class, and these rows
  span both, so numbering them would put a 1:31 at Fuji above a 3:27 at Le Mans
  and call it a result. The Leaderboard tab is where real positions belong.

  Everything on it is read from local files, so it works offline and before you
  have signed in. Nothing is uploaded anywhere yet.

- **A local lap log.** Each completed lap is appended to
  `~/.apex-overlay/laps/<date>.jsonl` — track, car, class, the sim's own lap
  time, the conditions, and whether it was clean. Written by the server, so laps
  are recorded whether you run the desktop app or `npm start`.

  The recorded time is the **sim's own** `lastLapTime`, not one reconstructed
  from our sampling. The delta engine builds its own lap clock because it needs a
  distance→time trace; a leaderboard entry is a claim about what the sim said, so
  it uses what the sim said.

  Laps are only recorded from a real sim. Demo mode drives the overlays, not your
  history.

- **A clean-lap rule, and it is ours.** LMU publishes no per-lap validity —
  it judges track limits internally and exposes only `mNumPenalties`, once a
  penalty has landed. So a lap is clean here when it had no pit or garage visit,
  no track-limit excursion by our own geometry, no new penalty from the sim, and
  a plausible time. It is deliberately stricter than the sim, and it is labelled
  as the league's rule rather than the stewards'.

  Laps that fail still count as laps — the weekly total is what you drove, and
  `clean laps` is the subset that could go on a board.

- **The car model is now read from shared memory** (`mVehicleName`). LMU's REST
  standings publish the class, the number and the team but never which car it
  is, so a lap database had nowhere else to look for it.

### Fixed

- **The all-time-best delta was keyed by track alone**, so a lap in one car
  became the reference for a stint in another at the same circuit. In a
  multiclass field that was permanently, uselessly wrong: come back to Spa in a
  GT3 after a Hypercar run and the all-time delta sat ~10 s in the red against a
  trace with completely different braking points. The reference is now keyed by
  track *and* car.

  Traces saved under the old track-only names are orphaned by this, which is
  intended — they hold whichever car happened to set the time. The first flying
  lap in each car writes a correct one.

## 0.23.0 — 2026-07-27 "Paddock"

The control panel is now built to the design system. The account screens in
v0.21.0 were the first thing drawn to the Apex & Chill Hub kit, so the app opened
on a designed screen and then dropped into an undesigned one. That gap is closed.

### Changed

- **The panel has tabs.** A Hub-style top nav — Dashboard, Overlays, Leaderboard,
  Setups, Suggestions — with the Race/Training toggle, feed pill, gear and account
  chip on the right, and a status bar along the bottom carrying the feed state,
  the source, the port and the running version. Switching tabs is a class change,
  not a page load: a reload would drop the status WebSocket and flash the window
  black. The chosen tab is remembered between launches, because the tab someone
  lives in says what they use the app for.

- **Overlays is now a card per widget, with both destinations labelled.** Each card
  carries the widget's icon, what it does, its Browser-Source URL with copy and
  preview, and two switches: **OBS** and **In game**. The first pass had a single
  unlabelled switch beside the widget name, which said nothing about *which*
  destination it controlled — a widget can be on in one and off in the other, and
  collapsing that to one toggle would have removed a real capability.

- **Settings became its own view**, behind the gear, in four cards: Server (port,
  update rate, demo mode, track-limits threshold), Appearance (widget background,
  text size, radar car size), Audio & feedback (cues, volume, change glow) and
  Bindings. The kit has only a gear icon, and ten controls plus two binding tables
  do not belong in a popover.

- **Update and error banners moved above the tabs.** A failed server start has to
  be visible from whichever tab you are on, not only the one that raised it.

- **The window opens at 1180×820** (was 1000×800). Five tabs plus the mode toggle,
  pill, gear, account chip and power button only fit 1000px by dropping the tab
  labels to icons, which is the narrow-window fallback rather than the intended
  first run. Below ~1080px they still do exactly that.

### Added

- **Coming-soon screens for Leaderboard, Setups and Suggestions**, using the kit's
  own pattern from `Setups.jsx` rather than a new one, each listing what is
  actually planned. **Training** mode appears in the toggle but ships disabled with
  the kit's purple chip: it gates a lap database and audio markers that do not
  exist yet, and hiding it would misrepresent where the app is going. No password
  box — in an unpacked-asar Electron app that is decoration, and when there is
  something real behind a tab the gate becomes a server-side account flag.

- **`npm run test:panel-parity`** — a guard on the panel's wiring. The panel is
  plain HTML wired up by id, which is invisible to both a typecheck and a
  screenshot: rename or retype one element and the control silently stops doing
  anything while the panel still looks perfect. It asserts every id the renderer
  looks up exists, that none is declared twice, that no wired control changed
  element type, and that every icon reference resolves. It went in *before* any
  markup moved, and was deliberately broken three ways to prove it bites.

- **`icons.js`** — one inlined SVG sprite (43 symbols, all used), shared with the
  account screens, which drop their own copy. Injected as the first thing in
  `<body>`: a `<use>` whose target does not exist at parse time renders nothing,
  with no error and no warning.

### Notes

- **Nothing was lost and nothing was rewired.** All 47 controls keep their id and
  element type; `control-panel.js`'s logic, its `window.apex.*` calls and every IPC
  handler are untouched. `renderOverlays` — the only markup the renderer builds —
  was restyled by changing class names and nesting, with each listener still
  attached to the element that function creates. Verified by clicking the real
  controls against a logging stub: the OBS and in-game switches, copy, preview, the
  appearance sliders and v0.22.0's track-limits threshold all emit the same calls
  with the same payloads as before.
- The design kit itself is untouched and unused at runtime. `ui_kits/hub/*.jsx` is
  React plus in-browser Babel plus Lucide from a CDN; none of it can load under the
  panel's CSP, so its structure and CSS are ported into the vanilla renderer and
  the JSX stays the reference for what things should look like.
- The old `.overlay-row` CSS is deleted rather than overridden — its
  `align-items:center` centred every child of the new flex-column card.
- The nav's bell and info buttons from the kit are deliberately absent: there are
  no notifications and no about screen, and two dead buttons are worse than a
  plainer nav.

## 0.22.0 — 2026-07-27

### Changed

- **Track limits are far less trigger-happy.** The threshold moved from 1.0 m
  past the sim's track edge to **2.4 m**, and is now a slider in the control
  panel (0.5–5.0 m, live, no restart).

  The original 1 m was half a car's width, on the reasoning that a centre one
  half-width past the edge puts all four wheels past it. The arithmetic was
  right; it was the wrong edge. `mTrackEdge` marks the AIW's *drivable surface*,
  which on most circuits runs at or inside the white line — so the kerb is
  already past it, and riding a kerb the way every driver rides a kerb counted as
  running wide. 2.4 m is a car's half-width plus a kerb, so all four wheels are
  clear of the kerb before anything counts. Turn it down toward 1.0 for the
  strict all-four-wheels-past-the-line reading; up for circuits with unusually
  wide kerbs.

  The demo's synthetic excursion now derives its distance from the tracker's own
  default instead of hard-coding 2.2 m — it silently stopped counting the moment
  the default moved, which took the widget's whole warning path out of reach in
  demo mode without anything appearing to be wrong.

- **The consequence indicator holds for 4 seconds**, down from 6, and is now a
  banner across the Track Limits widget rather than a colour change. It covers
  the readouts on purpose: for those four seconds there is nothing on that widget
  more important than a penalty having just landed. The window is defined once in
  the runtime, because the MFD announces the same event and the two disagreeing
  about how long "just now" lasts would look broken at exactly the moment the
  driver is paying most attention.

- **Lap and time no longer read "LAP —" before the session starts.** Both the
  standings strip and the relative header now show a **pre-session** header while
  in the garage, on the grid or on a formation lap: the session you are about to
  run and how long it is booked for — `RACE · 16 LAPS`, `PRACTICE · 30 MIN` —
  plus `ON THE GRID` / `FORMATION LAP` where that applies.

  This needed two new facts on the frame rather than a widget guess. `notStarted`
  is its own field because "no laps yet" and "this session has no lap count" look
  identical on the wire and mean opposite things; `scheduledLengthSec` is the
  session's *full booked* length, because the remaining clock before the flag
  drops is the countdown to the start, and showing "5 MIN" for a thirty-minute
  practice is worse than showing nothing.

### Added

- **One tyre control in the MFD, named the way the sim names compounds** — `NO
  CHANGE · MEDIUM · WET`, and hards/softs wherever the class runs them, straight
  from the sim's own option list.

  LMU carries the tyre decision as four independent per-corner rows that each
  cycle the same list. Nobody changes one corner, so expressing "put the wets on"
  meant four rows of scrolling, and the section read as a list of indices rather
  than a choice between compounds. This collapses the four into one control and
  writes all four together in a single read-modify-write — not just fewer
  requests, but the only way to avoid a held button interleaving four sequential
  writes into a genuinely mixed set. The per-corner rows are untouched below for
  anyone who does want one corner, and a mixed set is reported as `MIXED` rather
  than resolved to one corner's answer.

- **Penalties and the two things you can do about them, on the MFD.** The
  outstanding count, with the same four-second consequence highlight, plus:

  - **SERVE STOP/GO** — strips the next stop back to no service *and* requests
    it. The clearing is the part that matters: a stop-go taken with a normal
    strategy still loaded gets a full service, which does not discharge the
    penalty and loses the stop as well. Tyres, damage, fuel, virtual energy and
    driver change are cleared; wing, ducts, pressures and **fuel ratio** are
    deliberately not — none of them adds time on its own, and wiping the driver's
    setup as a side effect of serving a penalty would be worse than the penalty.
  - **REQUEST PIT** — a normal stop.

  Both are also bindable actions (`pit.serveStopGo`, `pit.request`,
  `pit.clearService`, `pit.tyreCompound`) so they work from a wheel button or a
  Stream Deck. The request half is a keystroke rather than a REST call because
  LMU exposes no pit-request route — the whole 176-endpoint surface was checked,
  and the nearest thing tells the *AI* driving your car to pit, which would be
  wrong to quietly substitute. When "Pit Request" is bound only to a wheel button
  (where most drivers have it) the failure says exactly that and, after a
  stop-go, confirms the menu was still cleared.

- `scripts/test-mfd.js` — 26 assertions over the two pit-menu decisions that are
  pure judgement rather than plumbing: collapsing the per-corner tyre rows, and
  which rows a stop-and-go may strip. `FUEL RATIO:` is the trap in the second
  one — it reads as fuel and is a strategy setting for later stops.

## 0.21.0 — 2026-07-26 "Paddock Pass"

The first slice of the cloud phase: the app now has **accounts**. Nothing about
the overlays changes if you don't want one — this is the door, not a toll gate.

### Added

- **Sign in, create account and reset password screens**, built to the Apex &
  Chill design system (Hub kit): the split layout with the gradient-lit brand
  panel on the left and a single 380px form column on the right. The window opens
  on them and swaps to the control panel once you're in.

  **Continue offline** is a first-class button, not fine print. Every overlay,
  the in-game layer and the server work exactly as before without an account, and
  the choice is remembered so the screen doesn't ask twice. The top bar keeps a
  **Sign in** button for whenever it becomes worth it, and shows who's signed in
  with a **Sign out** next to it.

  The hero title scales with the window rather than sitting at the design's 44px:
  the panel opens at 1000px wide, where 44px wrapped "BROADCAST-GRADE" and lost
  the intended two-line break.

- **Password reset as a code, not a link.** A recovery link needs a web page to
  land on and this is a desktop app, so the reset flow is three steps in the
  window: request a code, paste it with the new password, done. It accepts the
  whole reset link pasted in too, and pulls the token out — the default Supabase
  template mails a link whose `token=` param is the *hashed* token, which goes to
  a different GoTrue field than a plain one-time code, and getting that wrong
  fails every reset while the code in the email is perfectly good. It tries the
  shape it inferred, then the other one; a rejected verify consumes nothing.

  For a plain code to arrive, the recovery email template needs `{{ .Token }}`
  (Supabase dashboard → *Authentication → Emails → Reset password*).

- **`public.profiles`** — one row per driver (display name, primary sim, email
  opt-in), created by an `on_auth_user_created` trigger from the metadata the
  register screen collects, so no second write can be lost between signup and
  first launch. RLS lets a driver read and write only their own row; the trigger
  function's `EXECUTE` is revoked from `anon` and `authenticated` so it can't be
  called as an RPC.

- `npm run test:auth` — 28 offline checks over the two bits of this that are easy
  to get quietly wrong and impossible to see on a screenshot: which GoTrue field
  a pasted token belongs in, and the shape of the user object handed to the
  renderer (asserted to carry no token fields at all).

- The `APEX_SHOT` capture pass now walks all six states of the account page, not
  just the one it opens on.

### Notes

- **Supabase calls all happen in the main process** (`electron/auth.js`). The
  panel's CSP is `default-src 'none'`, so the renderer couldn't load supabase-js
  or reach supabase.co even if we wanted it to — and this way access and refresh
  tokens never cross the preload bridge. The session file
  (`%APPDATA%/apex-overlay-system/session.json`) is written only when **Remember
  me** is ticked, and mode 0600 where the OS honours it.
- A network failure while restoring a remembered session does **not** sign you
  out; only a 4xx (a genuinely revoked token) clears it. Losing your login
  because the wifi dropped mid-race-weekend is not an acceptable failure.
- No new dependency: GoTrue is plain REST over Node's built-in `fetch`.

## 0.20.0 — 2026-07-26

### Added

- **A Track Limits widget.** How many times you have run wide this session, how
  many penalties the sim has actually issued for it, and — the part that is
  useful *before* the mistake — a bar showing how much road you have left right
  now. The overlay had nothing at all on limits, which is the one mistake in
  endurance racing that compounds silently: you know you ran wide, you do not
  know whether that was the first or the third.

  The two counts are **kept apart on purpose**. The headline (amber, under
  "LIMITS") is ours; the red "PEN" chip is the sim's own `mNumPenalties`. They
  can disagree, because LMU judges limits internally against the white line and
  publishes no warning tally anywhere — not over REST, not in shared memory. An
  earlier build had a fresh penalty take over the headline number for a few
  seconds and it read as a lie: a red "5" under the word LIMITS is five
  penalties to anyone glancing at it, when it was five warnings and one penalty.
  Two differently-sourced numbers get two places.

  The warning count is derived from the two channels that *do* exist —
  `mPathLateral` against `mTrackEdge` — plus half a car's width, since those
  measure the car's centre and the rule everyone races to is all four wheels
  beyond the line. Counting is one excursion per mistake however long it lasts,
  with hysteresis so a car balanced on the limit does not tick over and over, a
  100 ms minimum so a kerb strike is not a run-off, and nothing counted in the
  pit lane or below racing speed. All of that lives in
  `src/telemetry/trackLimits.ts` behind 28 headless assertions
  (`npm run test:tracklimits`) — none of those failure modes is visible on a
  screenshot of a clean lap.

- **A pit-release light on the radar.** A red ring around your own car while the
  crew is on it; a green ring sweeping outward the instant they let you go.

  It is on the radar rather than beside the Damage widget's stop countdown
  because the countdown answers *how much longer*, and by the time the answer is
  "now" nobody is watching it. The radar is the widget still worth looking at
  for the two seconds after a release — and the only one that answers the
  question the release immediately creates: is anything coming down the lane. It
  wakes itself for both states, since an empty pit box has nobody inside the
  reveal perimeter. The release is detected as the moment the stop *ends*, not
  as the arrival of the "exiting" stage, so a feed that drops a phase still
  tells you.

- **Three audio cues** — a blip on a limits warning, a falling two-tone on a
  penalty, a rising two-tone on the pit release — because all three land at
  moments when the driver's eyes are, correctly, somewhere else.

  They are **synthesised**, not sound files: an oscillator and a gain envelope,
  two nodes built and thrown away per cue. Nothing is downloaded, decoded,
  buffered or held resident — which is the whole brief, and matters most in the
  in-game layer that stays resident for a stint. On by default, with **Audio
  cues** and **Cue volume** (plus a Test button) in the control panel, and
  `?audio=off` to silence one Browser Source when several share an OBS scene.
  The in-game window now runs with Chromium's gesture requirement relaxed, or
  the one layer where a cue matters most would be the one layer that stayed
  silent.

### Fixed

- **The one signed field on the frame no longer uses the `-1` sentinel.**
  `TrackLimitsState.beyondEdgeM` is metres-past-the-edge, so it is legitimately
  negative — a car with exactly one metre of road left would have reported the
  sentinel and been read as "no data". It is omitted when unknown instead, which
  has no such ambiguity. Same treatment on the way in, for the raw lateral
  channels. (The two pre-existing instances of this trap, `LapTiming.delta` and
  `FuelState.fuelDeltaLiters`, are unchanged and still noted as future work —
  this simply avoids adding a third.)

## 0.19.0 — 2026-07-26

### Changed

- **The radar shows a car coming, not a car arriving.** The fade perimeter grew
  from 3.5 car lengths to **6** (≈29 m for a GT3) fore and aft, and from 3.5 car
  widths to **4.5** (≈9 m) to each side — six lengths is about two seconds of
  run-up at a modest closing speed, where 3.5 put a car on top of you before it
  had finished appearing. Sideways grew far less on purpose: past about four car
  widths you are looking at the far side of the track, not at anyone who can hit
  you.

- **The whole-HUD reveal is now tied to that perimeter** instead of having a
  radius of its own. Two independent thresholds was the actual bug behind "it only
  shows at the last moment": the reveal gate was 12 m while the fade reached
  17 m, so a car's icon appeared already half solid with no run-up at all. Now the
  HUD wakes at the same instant the icon starts fading up from nothing — measured,
  a car closing from behind now appears at ~29 m and reaches full strength as it
  arrives. `?reveal=<m>` still pins a plain distance gate for a source that wants
  one.

- **Radar car size moved to the control panel**, next to Widget background and
  Text size (30–150%, default 50%). It belongs with the other look-and-feel knobs:
  it rides the same appearance channel, so one drag retunes every live source in
  game and in OBS instead of being set per browser source. The hover slider on the
  widget is gone; `?icons=` still pins one source, and `?range=` still wins over
  both.

- **The MFD keeps up.** The pit menu now has its own **500 ms** poll rather than
  sharing the 3 s garage timer — it is pit strategy, not slow-moving wear data,
  and the widget is a control surface for it. On top of that, a change made
  through the widget or a bound button is read back at once instead of waiting for
  the next frame, and the cursor endpoints carry the row's new value so it appears
  in the same beat as the press. Worst-case confirmation went from ~3 s to ~150 ms.
  The heavy `getPlayerGarageData` read stays on the slow timer, where it belongs:
  those values cannot move mid-session.

- **The selected pit row is far brighter** — a near-solid fill in the row's own
  category colour, a full-strength ring, an outward glow and white text. The first
  pass read as "slightly different" rather than "this one", which is useless at a
  glance mid-corner.

## 0.18.0 — 2026-07-26

### Added

- **The pit menu, from four bindable buttons.** `Pit menu ▲`, `▼`, `+` and `−`
  join the action registry, so a wheel button, a Stream Deck key or a global
  hotkey can drive the whole menu the way the in-game MFD does: scroll down to
  `FL TIRE`, press `+`, get a new medium. It goes over LMU's REST API, so the
  in-game MFD never has to be on screen and the sim does not even have to be the
  focused window.

  The named per-row actions that came before (fuel ratio, virtual energy) do not
  scale — the menu runs to eighteen rows and nobody is binding eighteen pairs of
  buttons. These four cover all of it with one piece of shared state: the
  selected row, which now lives in `src/server/pitCursor.ts` and is highlighted
  on the MFD widget, so a button press and a click on the widget move the same
  cursor. Deliberately four *pulse* actions rather than two `delta` ones — a
  delta action takes both directions from a wheel encoder but only one global
  hotkey, and these have to be bindable from a keyboard too.

  The cursor is anchored by row **name**, not index: LMU's menu changes shape
  with the car, the session and the damage state, and an index alone silently
  slides onto a different row — the driver aims at the left-front tyre and the
  next `+` lands on a brake duct. Covered headless in
  `scripts/test-pitcursor.js`, and verified live against LMU v1.3000.

- **A radar `ICONS` slider (30–150%, default 50%)**, alongside the opacity one.
  The cars were reading larger than they needed to at a glance.

  It sets the display *range* rather than multiplying the artwork — 100% is the
  classic 18 m, 50% is 36 m and therefore half-size cars. A size multiplier laid
  over the geometry would be the fixed-pixel icon 0.17.0 removed, and would break
  the property that makes the widget worth having: an icon's edge is the car's
  edge. Zooming shrinks the cars and the metres they stand on together, so
  contact still reads true at every setting. `?icons=` sets it too; `?range=`
  still wins.

### Changed

- **Radar: opponents fade with distance instead of being clipped by the canvas.**
  The fade starts at the player icon's own centre line and reaches nothing on a
  rounded perimeter 3.5 car widths to each side and 3.5 car lengths fore and aft
  (≈7 m and ≈17 m for a GT3) — an ellipse in metres, so a car coming diagonally
  fades on the same curve as one coming up the inside and no corner of the strip
  lets a blip survive longer than it should. Distance now reads as weight:
  whatever is closest is the most solid thing on screen.

- **Radar: the alongside warning bloom now begins exactly on the player's centre
  line** (reach 0.4 → 0.5 of the strip's width) and brightens outward to the side
  the car is on. Half the width is the most it can reach and still say *which*
  side: the two blooms meet on the centre line at zero, so a car either side
  lights both flanks and leaves the middle clear. A car past the fade perimeter
  no longer lights a bloom at all — it was a warning pointing at nothing.

## 0.17.0 — 2026-07-26

### Added

- **A live stop countdown on the damage widget**, from the moment work begins on
  the car to the moment it is released. Once the car is at rest in its box the
  repair estimate has done its job — the decision is made — so the same slot
  switches to counting the stop down, with a bar for how far through it is.

  It counts down the length the stop was **booked** for, snapshotted the instant
  work starts and then held: the pit menu keeps changing as the crew works
  through it, and re-reading it would move the target mid-countdown. Past zero it
  keeps going and says so (`ANY MOMENT`, `+3.2s over booked · up to +6s`), which
  is the honest reading — LMU draws `FixRandomDelay` (≤5 s) and `RandomTireDelay`
  (≤1 s) when the stop happens and publishes only the caps, so freezing on `0`
  would be the one confidently-wrong number this widget is otherwise careful
  never to show. On release it holds the **actual** stop length for five seconds.

- **`PitState` in the telemetry contract** (`src/telemetry/types.ts`), with
  ISI's own `mPitState` stages normalized across providers and the crew's clock
  attached. Decoded from LMU's `pitState` string, cross-checked against the car's
  speed so the clock starts when the car is genuinely stationary rather than when
  the sim first mentions the box. The clock runs on the server, so a browser
  source reloading mid-stop rejoins the same countdown instead of restarting it.
  The simulator provider runs a full stop on a loop — approach, work, overrun,
  release — so the countdown is reachable without a race running.

### Fixed

- **Radar: the icons are drawn at the cars' real size, on one shared scale.**
  Sprites touching now means cars touching, on both axes and at any angle.

  The two axes previously ran at different metres per pixel (±12 m lateral
  against ±70 m longitudinal, so ~5.9 px/m sideways against ~1.6 px/m fore-aft)
  and the icons were a fixed 36 px regardless of either. A 36 px icon is 20 m of
  car at the longitudinal scale, so blips merged a full car length before the
  cars did; the same icon is ~3.3 m wide at the lateral scale on a narrow strip
  and under 2 m on a wide one, so side-by-side contact showed as an overlap or a
  gap depending only on how large the widget had been dragged. Both symptoms were
  reported from a live session.

  One metres-per-pixel now drives both axes, and each icon is its car's published
  footprint (5.10 × 2.00 m Hypercar, 4.76 × 2.05 m GT3), so the class sizing is
  right for free rather than by hand-tuned multiplier. Holding the lateral
  half-width at about a track width fixes the scale at ~6 px/m, which is what
  moves the default `?range=` from 70 m to **18 m** — a spotter's range, and
  still more than the 12 m radius the HUD reveals at.

- **Radar: the edge warning no longer ends on a hard line.** The bloom is
  anchored on the canvas edge, which is where it is at its brightest — so the
  canvas rect cut it at full strength and put a vertical bar down the side of the
  widget, which is exactly what replacing the old solid bar with a soft glow was
  meant to get rid of. All four edges are now feathered after the blooms are
  drawn, so the alpha rises from nothing at the boundary to the bloom's peak a
  few pixels in. Measured across the strip: 1/255 at the edge against a peak of
  23/255 inboard, on both sides.

## 0.14.0 — 2026-07-25

Turns the MFD widget from a readout into a controller, adds a binding layer so
any input source can drive any action, and gives TC / ABS / motor map a value
the driver can actually see. A single-instance lock is still outstanding.

### Added

- **`src/server/aidShadow.ts` — tracked values for the aids LMU will not report.**
  Traction control, ABS and the motor map have **no live source anywhere** —
  verified with a noise-filtered scan of the whole telemetry record and the
  Extended block while each control was worked; REST's `VM_*` numbers are the
  frozen *setup* values and never move in-race. So the overlay counts instead of
  mirroring, seeded from the garage setup value and clamped to LMU's own
  min/max.

  Counting is only trustworthy because **both** routes are watched: the
  overlay's own `/api/mfd/aidkey` presses, and the driver's wheel presses — read
  from the very buttons LMU is bound to in `direct input.json`. A tracker that
  saw only its own writes would drift the instant the wheel was used, and these
  aids *are* bound to the wheel, because that is how people drive. Only presses
  actually **sent** are counted; one refused because the sim was not focused
  changed nothing in game.

  The values are labelled **`est`** in the widget rather than passed off as
  readings, and `POST /api/mfd` `{action:"aidresync"}` re-seeds from the setup
  value for the cases an estimate cannot cover (a change made by hand on the
  keyboard, or an aid moved before the overlay was running).
- **`src/server/lmuKeybinds.ts` — read LMU's OWN key bindings** instead of
  guessing them. `<LMU>/UserData/player/keyboard.json` stores `{function: DIK}`,
  where the integers are DirectInput scancodes — exactly what `SendInput` sends.
  Auto-locates the install via Steam's `libraryfolders.vdf`, decodes
  `DIK >= 0x80` → extended key (verified: `Pit Menu Up` 200 → `0x48`+ext), and
  re-reads on demand so a rebind in game is followed with no config change.
- **`electron/actions.js` — a named-action registry.** One vocabulary that
  keyboard, Stream Deck and wheel bindings all target: overlay toggle/interact/
  layout/background, tyre readout, four driving aids, and pit fuel-ratio /
  virtual-energy. `delta` actions take ±1 so an encoder detent maps to one step.
  Aid actions are built from LMU's bind file, so unbound functions never appear.
- **Keyboard + Stream Deck bindings**, with a Bindings card in the control panel.
  Registered as global hotkeys so they fire while the sim has focus; a Stream
  Deck "Hotkey" button therefore works with no Stream-Deck-specific code.
  Duplicate accelerators are rejected rather than silently last-wins, and a key
  another app owns reports why instead of looking bound.
- **`electron/gamepad.js` — wheel/controller input via DirectInput 8**, reached
  through the `koffi` already shipped (COM vtable dispatch; no native module, no
  new dependency). `BACKGROUND | NONEXCLUSIVE` reads while the game is frontmost
  without disturbing its own use of the device. **winmm was rejected on
  measurement**: it caps at 32 buttons and a MOZA R9 reports 128, with real LMU
  binds at ids 36–104. Polls only while something is bound.
- **MFD widget is now interactive** — ± on all 18 pit rows (LMU REST, needs
  neither focus nor a visible in-game MFD) and on brake bias (keystroke). ±
  appears only where LMU actually has a binding.
- **Switchable tyre readout** (`auto` / `temp` / `surface` / `tread`), delivered
  on the existing appearance channel and bindable to any input. `?tyres=` pins an
  OBS source. `auto` is the default and is byte-identical to previous behaviour.

### Changed

- `keySender` gains a scancode path with **extended-key support** (the old
  virtual-key route could not send the arrow-bound pit-menu keys), a **70 ms
  default hold** because a zero-length press can fall between a game's input
  polls, and a foreground re-check **before every press in a repeat** — a
  sequence validated only once put five keystrokes into an unrelated window.
- `GET /api/mfd/keymap` now reports LMU's real binds and whether its keyboard
  scheme is even enabled.

### Removed

- **`src/server/aidKeymap.ts` and `APEX_AID_KEYMAP`.** It defaulted to F13–F24,
  half of which can never work: DirectInput's keyboard map stops at **F15**, so
  `DIK_F16`..`DIK_F24` do not exist. Superseded by reading LMU's own binds.

### Fixed

- `?bg=` returned early and would have blocked widget-mode delivery entirely.
  Pinning opacity is not a request to freeze the readout; they are independent.
- The MFD aid lookup missed brake bias because the telemetry frame labels it
  `BRAKE_BIAS` while the bind is keyed `VM_BRAKE_BALANCE` — aids now carry
  aliases and match whichever name a row happens to hold.

## 0.13.0 — 2026-07-25

### Added

- **A "Widget background" slider in the control panel, fading every widget's
  panel at once.** One knob (Settings → Widget background) drives the background,
  header strip, row shading, borders, brand accent bar and drop shadow of every
  widget: at **0%** all of it is gone and only the live data floats over the
  game; at 100% — the default — the overlay is byte-for-byte the solid design it
  has always been. Implemented as a single `--panel-alpha` token behind the
  surface colours in `theme.css`, so it reaches every widget at once, including
  any added later, without each one opting in.

  It applies **live**: the in-game layer is pushed the value over IPC, and OBS
  Browser Sources already added to a scene pick it up from the new
  `/appearance.json` route within a second — no restart, reload or re-copied URL,
  and no interruption to a running broadcast. Per source, `?bg=0..100` on the URL
  pins a page and overrides the app.

  Three details that make it usable rather than just transparent: below 100% the
  panel text gains a shadow and the two dimmest text tokens are lifted, so
  readings survive pale tarmac; the Fuel Planner's steppers and setup fields keep
  a faint background of their own so they can still be clicked in interact mode
  (F7); and the in-game **layout editor** forces panels back to solid while it is
  open, because a widget faded to nothing can be dragged but not found.

- **In-game widgets can now be resized horizontally and vertically, not only
  scaled from the corner.** Each widget in the layout editor gains two edge
  handles beside the existing corner one:
  - the **right edge** sets its **width**, and the widget *reflows* into it — a
    wider standings tower spends the extra room on driver names instead of
    magnifying the whole thing, which is all the corner handle could ever do;
  - the **bottom edge** sets its **height**, boxing the body and clipping what
    does not fit — the way a 20-car field gets cropped to the top few rows;
  - the **corner** keeps its original uniform `transform: scale` behaviour.

  Double-click a handle to return that dimension to automatic. Width/height are
  persisted per widget in `ingameLayout` alongside `x`/`y`/`scale`; absent means
  "the widget's own size", so existing saved layouts are unaffected.

### Changed

- `ServerConfig` gains `panelOpacity` (env `APEX_PANEL_OPACITY`, 0–100) as the
  boot value for the above, plus `setAppearance()` / `getAppearance()` on the
  server module so the desktop app can retune it in-process at runtime.

## 0.12.8 — 2026-07-24

### Changed

- **Radar proximity-reveal radius widened from 6 m to 12 m** — icons now fade in
  a little earlier as a car approaches. Still overridable with `?reveal=<metres>`.

## 0.12.7 — 2026-07-24

### Changed

- **The radar is now a proximity alert.** Every icon — the car blips *and* the
  player's own arrow — is invisible by default and **fades in only when a car
  comes within 6 m**, then fades back out as the nearest car leaves that radius.
  The fade is applied to the whole canvas so each icon keeps its own styling.
  Override the trigger distance with `?reveal=<metres>`.
- **Removed the brand gradient bar** on the left edge of the radar, so it is a
  completely bare HUD — nothing but the icons over the game feed.

## 0.12.6 — 2026-07-24

### Fixed

- **The MFD driving-aids readout now shows LIVE brake bias.** It used to read the
  aids from LMU's REST garage data, which only reports the frozen **setup** value
  — so brake bias, TC/ABS maps and the rest never moved when you adjusted them
  in-race and looked broken. Verified with two live tests that LMU exposes **no**
  live value for the TC/ABS/engine maps anywhere, so those rows are removed.
  Brake bias — the one aid with a live value — is now read from **shared memory**
  (`mRearBrakeBias`, offset 664, verified live on the player's own record) and
  updates in real time as you shift the balance, in the sim's own `front:rear`
  format. Added `scripts/probe-lmu-brakebias.js` for re-verifying the offset if
  an LMU update moves it.

## 0.12.5 — 2026-07-24

### Changed

- **The radar is now a pure HUD — totally transparent apart from the icons.** The
  scope backdrop, distance gridlines, axes and the panel box/header are all gone,
  so only the car blips and your own arrow composite over the game feed. In the
  in-game **layout editor** the panel border and header return (plus the usual
  dashed item outline) so the widget can still be found and positioned.
- **Car icons are larger** (18 px half-length) so the per-class silhouettes and
  ghosts read at a glance, and the player's own marker is a bigger, outlined
  arrow that stays visible over any part of the track.

## 0.12.4 — 2026-07-24

### Changed

- **The radar now also ghosts same-class cars a lap down.** A car you've put a
  lap on is lappable traffic whatever its class, so it draws as a Pac-Man ghost
  too — not just genuinely slower classes. A faster-class car is never ghosted
  (its ring still warns you) even if it's temporarily a lap behind. Adds a
  `lapsDown` signal (player laps − car laps) through `RadarBlip` and both
  providers.

## 0.12.3 — 2026-07-24

### Changed

- **Radar blips are now per-class car icons, ~3× larger.** Instead of one small
  coloured dot for every car, each blip is a top-down silhouette drawn to its
  class: a boxy GT car (GT3/GTE/GT4) with a cabin, and distinct Le Mans
  prototype shapes for Hypercar (sharp nose + shark fin), LMP2 and LMP3 (smaller).
  Class colour is unchanged.
- **Backmarkers show as a Pac-Man-style ghost.** A car in a genuinely slower
  class than you — traffic you're catching to lap — is drawn as a ghost (dome,
  wavy skirt, eyes) in its class colour, so lappable traffic reads at a glance
  and is instantly distinct from a same/faster-class car.
- The faster-class marker is now a coloured **ring** around the car rather than a
  filled disc, so the silhouette stays visible. Car numbers moved just below the
  icon (outlined) to keep the shape clean.
- Demo mode gained an **LMP3** class (now Hypercar / LMP2 / LMP3 / GT3) so all
  four icons and the ghost marker are visible without a live session.

## 0.12.2 — 2026-07-24

### Changed

- **The MFD widget is now a clean read-only display.** Removed the interactive
  ◀ ▶ / − + buttons — the MFD mirrors what you've set in-game rather than trying
  to change it. The two sections (**PIT STRATEGY**, **DRIVING AIDS**) now have
  prominent gradient-underlined headers, and every row is **colour-coded by
  category** — tyres, pressures, ducts, aero, fuel, brakes, traction, engine,
  hybrid — with a little air between colour blocks so related lines read as a
  group. Same-category rows share a coloured left stripe and a faint tint.

  The `?readonly` param is gone (the widget is always read-only now); `?pit`,
  `?aids` and `?opacity` are unchanged. The server-side control endpoints remain
  but are no longer used by the widget.

## 0.12.1 — 2026-07-24

### Fixed

- **The MFD widget was missing from the desktop app's overlay list.** It shipped
  in the overlay pages (and worked at `widget.html?w=mfd`), but wasn't added to
  the control panel's `OVERLAY_CATALOG`, so the app neither listed it nor gave it
  a Copy/Preview URL. Added to the catalog. It defaults **out** of the transparent
  in-game layer — it's a clickable control page, not a HUD graphic — and
  `ingame.html` now loads its script so it still renders if enabled there. New
  catalog entries added in a future update now take their catalog default rather
  than being force-enabled in the in-game layer.

## 0.12.0 — 2026-07-24

### Added

- **MFD control widget** (`?w=mfd`) — a new overlay that reads *and writes* the
  in-game Multi-Function Display for the player's car.

  **Pit strategy** is fully live: fuel ratio, virtual energy, tyres and the four
  corners, wing, grille, pressures, brake ducts and repairs, each a ◀ ▶ that
  cycles the row through LMU's own REST garage API
  (`POST /rest/garage/PitMenu/loadPitMenu`). Every change is read back so the
  widget shows the sim's own value rather than a guess, and is clamped to the
  sim's declared option list so it can never post an out-of-range setting.

  **Driving aids** (brake bias, ABS/TC map, engine mixture, regen) are shown and
  settable at the **setup** level (`POST /rest/garage/<VM_KEY>`) — a starting
  value LMU applies on track, not a live in-race adjustment.

  Opacity slider and `?pit` / `?aids` / `?readonly` / `?opacity` params like the
  other widgets. The MFD block is overlaid onto the frame even before a session's
  timing feed is live, so it works at the garage/setup screen. See
  `src/telemetry/mfdControl.ts`, `src/server/mfdRoutes.ts` and the REST map probe
  `scripts/probe-lmu-mfd.js`.

### Notes

- **Live in-race aid control cannot be driven from the overlay.** LMU ignores
  software-injected keystrokes — it reads controls via DirectInput, which filters
  non-hardware input (verified with a standard key fired at confirmed sim focus:
  LMU never captured it). So no keystroke tool — this one, AutoHotkey, or a Stream
  Deck hotkey — can move an aid mid-race. The keystroke scaffolding
  (`src/server/keySender.ts`, `scripts/send-key.js`, `POST /api/mfd/aidkey`,
  default F13–F24 map) is retained for a future **virtual HID controller** (vJoy)
  approach — the only route LMU trusts as real hardware — but is **not wired to
  the widget**.

## 0.11.0 — 2026-07-23

### Added

- **Spatial proximity radar widget** (`?w=radar`) — a car-relative, spotter's-eye
  radar of nearby cars, driven from the driven car's shared-memory world position.

## 0.10.5 — 2026-07-22

### Fixed

- **The traction circle rendered as an ellipse, and the steering arc as a
  flattened dome, on any widget that had been resized.** Both are drawn with
  `arc()` and were always true circles in the bitmap — the distortion was the
  bitmap being scaled to a differently-shaped element on its way to the screen.

  The canvas bitmap was sized from the element but refreshed only on **window**
  resize. Dragging a widget's corner handle in the in-game editor changes the
  element without the window changing at all, so the bitmap stayed at its old
  size and the browser squashed it to fit. Measured on a widget dragged from
  209px to 125px wide: `xScale 0.598` against `yScale 1.000` — a circle 40%
  narrower than it is tall, which is exactly what it looked like.

  Fixed in `motion`, `pedals` and `pedalsv` with a `ResizeObserver` on the
  canvas, plus a periodic re-check in the draw loop. The re-check is not
  belt-and-braces: **ResizeObserver does not deliver while a page is not
  producing frames**, which was verified here — an observer attached to a
  canvas in a hidden page never fired once. An OBS source that is not currently
  rendering, or a resize made while the overlay is in the background, would hit
  exactly that. `sizeCanvas()` is idempotent, so the check costs a few property
  reads when nothing has changed.

- **A second, smaller squash in `motion`**: `theme.css` sets
  `box-sizing: border-box` globally, so the canvas's 1px border came out of the
  height the widget assigned, leaving the content box 2px shorter than the
  bitmap — a 0.8% vertical compression at every size. Content scale is now
  exactly 1.0000 on both axes at every width.

## 0.10.4 — 2026-07-22

### Added

- **An expected-range line under the headline** — `expect 184.5–190.5s`. The
  published total is a **floor, not a prediction**: LMU draws a random delay when
  the stop actually happens (`FixRandomDelay` ≤5 s, `RandomTireDelay` ≤1 s) and
  publishes only the caps. The range counts only the work actually booked, so
  declining repairs or skipping tyres narrows it rather than quoting a blanket
  6 s.

  This is what was behind every "the widget is ~2 s out" report. Three stops,
  published repair figure against the number the game quoted in the cockpit:

  ```
   93.7 -> 95    (+1.3)
  102.75 -> 107  (+4.25)
  180.0 -> 182   (+2.0)
  ```

  Every residual inside `FixRandomDelay: 5`. The third was then timed to
  completion — published total 184.5 s, car released at 187.7 s, a 3.2 s
  residual against a 6 s cap. The widget cannot match the game's quoted number
  because that number contains a draw published nowhere; it can only be honest
  about how much slack the sim has left itself.

  A test asserts the real 187.7 s stop falls inside the range the widget would
  have quoted for it.

### Notes

- This also corrects 0.10.3's claim that `pitStopLength` is "the figure the game
  quotes in the cockpit". It is not — the game's figure includes the random draw.
  `pitStopLength` is the deterministic work time, which is the right thing to
  show, but the two are different quantities and the earlier note conflated them.

## 0.10.3 — 2026-07-22

### Changed

- **The headline is now the sim's own total stop length**, with repairs and
  tyres broken out beneath it — `pitStopLength.timeInSeconds`, read rather than
  derived. It tracks whatever the driver has selected in the pit menu and is the
  figure the game quotes in the cockpit.

- **Repairs and tyres add — confirmed, not assumed.** From a live stop:

  ```
  FixAllDamage                 102.75341796875
  TwoTireChange                  4.5
  sum                          107.25341796875
  pitStopLength.timeInSeconds  107.25341796875
  ```

  Identical to eleven decimal places. That is the concurrency question which
  kept a total off this widget for three releases, answered by the sim's own
  arithmetic rather than by our reading of `TireTimeConcurrent`.

### Fixed

- **Removed the 0.10.2 rounding rule, which was wrong.** `ceil(x / 5) * 5` was
  fitted to two samples and a third refuted it: the game quoted `107`, which is
  not a multiple of 5. The published figure was 102.75 and the game's 107 was
  `pitStopLength` all along — the widget had been reading the wrong field, not
  rounding the right one badly. `?exact=on` goes with it; there is no longer an
  approximate figure to switch away from.

- A stale `repairSec` reference threw a `ReferenceError` on every frame after
  the body had rendered, which left the header stuck on its placeholder `— s`.

### Notes

- The real stop still runs a few seconds beyond the published total —
  `FixRandomDelay` (≤5 s) and `RandomTireDelay` (≤1 s) are drawn when the stop
  happens and appear in nothing published beforehand. A stop measured at 112 s
  against a published 107.3 is those, not an error.

## 0.10.2 — 2026-07-22

### Changed

- **Both times now match the game's own pit message.** LMU rounds its quote
  **up to the nearest 5 s**, and the widget now does the same, so the overlay
  and the cockpit never disagree in front of the driver.

  The rule is `ceil(x / 5) * 5`, derived from one screenshot with the widget and
  the game's message in frame together: a published `93.7` was quoted as
  `Damage 95 sec`, and a published `4.5` as `Tyres: 5 sec`. Both satisfy it.
  That is two data points rather than a proof — so the **precise values are
  kept** on `DamageState` alongside the rounded pair, and `?exact=on` displays
  them. If a third sample contradicts the rule, only `gameRounded()` changes.

  Rounding **up** is deliberate: the game is being pessimistic about the stop,
  and a driver deciding whether to pit should never be handed a cheerier
  estimate than the one the game will quote them.

- New `?exact=on` mode on the Damage widget, for the precise published seconds.

## 0.10.1 — 2026-07-22

### Added

- **A separate tyre line on the Damage widget** — `TYRES · 2 corners · 4.5s`,
  under the repair figure and above the component bars. Priced from the sim's
  own `TwoTireChange` / `FourTireChange` against the corners actually selected
  in the pit menu, and shown even on an undamaged car, where a tyre stop still
  has a length worth knowing.

  It is reported **beside** the repair figure and **never summed with it**. The
  sim's `TireTimeConcurrent` flag decides whether the two overlap and that flag
  is still unverified against a real stop, so two honest figures the driver can
  add up beat one total that could be wrong by the whole tyre time.

  One selected corner is priced as `TwoTireChange`, because that is what the sim
  publishes — there is no one-tyre figure. Confirmed against the game's own pit
  message, which read `Tyres: 5 sec` for a single corner against a published
  `TwoTireChange` of `4.5`. The `TIRES:` all-four shortcut is explicitly not
  counted as a fifth corner, which would push a two-tyre stop into the four-tyre
  price.

### Notes from testing in-game

- **`FixAllDamage` scales properly with severity.** At 9.5% aero / 19.5% FR it
  read 35.1 s; at 35.7% aero / 52.1% FR it read 93.7 s. The one open question
  from 0.10.0 is closed — the widget reads the figure rather than modelling it,
  and the figure moves.
- **The game rounds its own display up to the nearest 5 s.** Its pit message
  read `Damage 95 sec` against a published `93.7`, and `Tyres: 5 sec` against a
  published `4.5`. The widget shows the precise published value rather than the
  rounded one, so a small disagreement with the in-game message is expected and
  is the game being pessimistic, not the widget being wrong.

## 0.10.0 — 2026-07-22 "Contact"

A new widget that answers the question a driver actually asks after contact —
*how hurt am I, and what does fixing it cost?* — and a probe that found where
the answer lives.

### Added

- **Damage & Repair**, a new widget: aero and per-corner suspension severity as
  bars, the sim's own repair time as the headline figure, and what the pit menu
  currently has selected. Three modes (`?dmg` / `?repair` / `?brakes`), the last
  defaulting off since disc thickness is wear rather than damage. The same hover
  opacity control the Motion widget established.

  The repair figure is **LMU's own live estimate**, read straight through. There
  is deliberately **no "total stop time"**: folding tyre and fuel time in would
  mean trusting `FixTimeConcurrent` / `TireTimeConcurrent` / `FuelTimeConcurrent`
  to mean what they appear to, and a wrong reading there produces a confident
  total twenty seconds out. Same restraint as 0.8.0's refusal to fabricate an
  understeer number and 0.9.0's refusal to fabricate a calibrated corner load.

- **Damage telemetry over REST**, via `telemetry/damage.ts`. `PlayerState` gains
  an optional `damage` block — **absent, not zeroed**, when the endpoint is
  stale, when spectating, or on rF2. A zeroed block renders identically to a
  pristine car, and a driver would drive past the pits on it.

- **`scripts/probe-lmu-damage.js`** — a read-only probe that watches both
  candidate damage sources at once, and `npm run test:damage` (47 cases, most of
  them about malformed payloads rather than arithmetic).

### Where damage actually comes from, and where it does not

The inherited rF2 damage block is present in the struct at offsets pinned
exactly by the verified anchors either side of it — and **LMU does not populate
it**. Through a real impact in a live session: `mLastImpactET` never fired,
`mEngineWaterTemp` and `mEngineOilTemp` read 0 °C on a running engine,
`mScheduledStops` read 255. Only `mDentSeverity[0]` moved, to a coarse `1`, then
froze.

`/rest/garage/UIScreen/RepairAndRefuel` reported the same impact as continuous
per-component severities — `wearables.body.aero` `0 → 0.0950`,
`wearables.suspension[1]` `0 → 0.1950` — with
`pitStopTimes.times.FixAllDamage` moving `30 → 35.098` and the `DAMAGE:` pit
menu transforming from a lone `"N/A"` into
`["Do Not Repair", "Repair Body", "Repair All"]`.

That endpoint was **already being polled every cycle** by `lmuRestProvider`,
which read one field out of it (`wearables.tires`). The widget costs no
additional request.

### Fixed

- Demo mode's damage cycle ran on a 15-minute period, not the ~80 s its comment
  claimed — `weatherPhase` advances at 0.02/s, which the multiplier had not been
  set against. Severity was also rounded with `round2`, quantising a `0..1`
  fraction to 1% steps so the measured 9.5% rendered as 10.0%.
- `.damage__clean` / `.damage__hero` now hide under `[hidden]`. A class selector
  that sets `display` outspecifies the UA's `[hidden]` rule, so both states
  rendered at once — "NO DAMAGE" directly beneath "+32.7 SEC".

### Removed

- **The Chassis widget.** It rendered, but a wireframe car with load columns
  turned out not to earn its screen space next to the data a driver actually
  acts on. Removed from the catalog, both overlay pages, the shell registry,
  the in-game defaults and the stylesheet — `overlay/js/widgets/chassis.js` is
  deleted with them.

  **The telemetry it fed is kept**: `src/telemetry/chassis.ts`, the load and
  suspension channels on both providers, the `chassis` block on `PlayerState`
  and all 29 tests. Those are provider-level, verified, and the natural input
  to a damage or suspension readout later. Restoring the widget itself is
  `git checkout v0.9.1 -- overlay/js/widgets/chassis.js` plus the six
  registration points listed in the 0.9.1 notes.

## 0.9.1 — 2026-07-22

Fixes 0.9.0, in which the Chassis widget shipped complete and could not be
seen. The widget itself was fine; it was never registered in the three places
that decide where a widget goes and whether it is offered at all.

### Fixed

- **Chassis is now in the control panel's overlay catalog.** `OVERLAY_CATALOG`
  in `electron/main.js` is the list the panel renders, the source of the
  per-widget OBS URL, and what `defaultSettings()` walks to enable a widget on
  a fresh install. Chassis was absent from it, so the installed app offered no
  way to switch it on and no URL to add to OBS. Existing installs pick it up
  enabled, because `loadSettings()` starts from the defaults and only overrides
  keys the stored file actually contains.
- **Chassis now has a position on the combined overlay page.** Every `.widget`
  is `position: absolute`, and a widget with no rule in the layout block does
  not fall back to a sensible corner — it lands at its static position, behind
  whatever is already drawn there. It now mirrors Motion on the left edge.
- **Chassis now has an in-game default position.** Without an entry in
  `defaultsFor()` it fell through to the `{24, 24}` fallback and spawned on top
  of standings — the same failure Pace Delta hit in 0.6.6. It opens bottom-left,
  right of the vertical inputs readout, which clears its ~400px height.

### Added

- **The running version in the control panel's top bar**, under the wordmark,
  from `app.getVersion()` so it is the packaged build's own number and cannot
  drift from it. A bug report can now say which version it came from.

## 0.9.0 — 2026-07-22 "Corners"

One new overlay, and the second batch of **telemetry channels** recovered from a
struct we were already reading: the per-wheel load and suspension block was
sitting in every wheel record, being skipped past to get to the tyre temps.

### Added

- **Chassis**, a new widget: a wireframe GT3 drawn from the mid-point between
  directly behind and directly above, pivoting about a point inside the body at
  mid-wheelbase, with per-corner load columns, overload and wheel-lift flags,
  and a four-corner suspension readout. Three independently switchable modes
  (`?car` / `?susp` / `?dist`), as the Motion widget established.

  The **body rotates and the wheels do not**. They stay on the road and move
  only by their own suspension travel, so the gap between body and wheel is the
  compression. Rotating the wheels with the body would have made the car a rigid
  model being waggled, and the suspension invisible — which is most of what the
  widget exists to show.

  Body rotation is **exaggerated** (`?gain`, default ×7) because a GT3 rolls
  about 1.5° and pitches under 2°, and at true scale the car looks welded solid.
  The header always carries the **true** degrees, and says `×7`, so the picture
  is an amplifier and the numbers stay the instrument. `?gain=1` for the honest
  angle.

- **Four-corner load and suspension channels** — `mTireLoad`,
  `mSuspensionDeflection`, `mRideHeight`, `mSuspForce` and `mGripFract`, for
  both the LMU and rF2 providers. No offset probing was needed: the four
  already-verified offsets in the same wheel record (brake temp +24, pressure
  +120, temperature +128, wear +152) pin the standard ISI `TelemWheelV01` field
  order, and the load/suspension group falls out of it. LMU's shorter 260-byte
  record shares rF2's 848-byte wheel base, which the existing surface-temp and
  brake-disc offsets independently confirm.

### The calibration problem, and what was not done

A corner load of 3200 N means nothing without the car's mass, weight
distribution and aero — none of which LMU or rF2 publish. Hard-coding a GT3 mass
and a 45/55 split would have produced a number that looks calibrated and is
wrong in every car that is not the one it was tuned against.

So the widget reports load two ways, both honest: **share of total**, which is
instantaneous, exact and needs no calibration at all; and a **ratio** against a
slow average of each corner's *own* load, which self-calibrates live and so
reads the same in a GT3, a Hypercar or an LMP2. The header shows `CAL…` while
that reference converges, and the flags stay off until it has. Same principle as
0.8.0's refusal to fabricate an understeer/oversteer number.

`expectedLeftShare()` cross-checks the load channel against the independent
lateral-G channel — the chassis equivalent of `motionConsistency()`. It is used
by the tests to catch an inverted or mis-offset load block, never to produce a
displayed number.

### Changed

- `PlayerState` gains an optional `chassis` block. **Absent, not zeroed**, when
  spectating or when the wheel block fails its guards, so the widget can tell
  "no data" from "a car sitting perfectly flat" — the same contract `motion`
  uses.
- Demo mode synthesises a plausible load block and runs it through the **real**
  decoder, so the thresholds, warm-up gate and reference average are exercised
  without a sim running. Only the raw numbers are invented.

### Notes

- `?yaw` defaults to `0` — exactly on the car's centreline, as specified. The
  cost is geometric and unavoidable: on-axis, a wheel's circle is edge-on to the
  view and projects to a bar rather than a disc. `?yaw=15` trades a little
  attitude purity for wheels that read as round.
- `scripts/test-chassis.js` (29 cases) joins the suite.

## 0.8.0 — 2026-07-20 "Attitude"

Two new overlays, and the first new **telemetry channels** since the tyre temps:
the vehicle motion block — G-force, rotation rate and orientation — was sitting
in the shared-memory record all along, being read past every frame.

### Added

- **Inputs V**, an alternate pedal-inputs widget. The original is untouched and
  neither replaces the other. Where that one scrolls throttle and brake along a
  time axis, this is the same widget a quarter-turn round: the pedals become
  full-width levels rising from the bottom of the readout, and steering stops
  being a line on a time axis and becomes what it physically is — an angle. The
  needle is pinned at the centre-bottom and only its tip moves, sweeping a ±70°
  arc, so the wheel is read the way you read the wheel itself.

  Losing the time axis costs the trail-braking overlap history, so both levels
  are drawn translucent in one box: where they overlap you are on both pedals,
  which is the reading the scrolling trace existed to give. A fan of ten fading
  ghosts trails the needle, because a bare needle shows where the wheel *is* and
  nothing about how it got there — the exact failing that retired the original
  steering dot in 0.7.0.

- **Motion**, a new widget with three independently switchable modes: a
  **G-meter** (traction circle, fading trail, decaying peak ring), **rotation**
  (yaw rate against slip angle, with an understeer/oversteer chip) and
  **attitude** (pitch and roll as a horizon under a fixed car reference). Each
  is toggled from the Browser Source URL and a disabled mode costs no height —
  the canvas is sized from whichever modes are enabled, and turning all three
  off says so rather than rendering an empty panel.

  Deliberately **not** a calibrated understeer/oversteer number: that needs
  wheelbase and steering ratio per car, which LMU does not publish. Two honest
  channels beat one fabricated one, so it shows yaw rate and slip angle and only
  calls a verdict past 4° of slip. Slip angle comes from the velocity vector
  alone, so it needs no per-car calibration and reads the same in any car.

- **A hover opacity slider on the Motion widget**, so it can sit over the track
  as a see-through HUD while learning a circuit. Below 100% the panel background
  and border are dropped entirely rather than faded — a translucent dark
  rectangle over a track still reads as a rectangle. The value persists per
  browser, and `?opacity=` sets it from the URL, which is the only route that
  works in OBS and in the locked in-game layer where hover can never fire.

- **Vehicle motion telemetry** — `mLocalAccel`, `mOri[3]` and `mLocalRot`, all
  decoded through one new module (`telemetry/motion.ts`) that owns every sign
  decision, since both providers read the same struct and a flipped sign
  produces a readout that looks plausible and is backwards.

  These offsets were not scanned for. `mLocalVel.z = 200` and `mGear = 352` were
  already verified live, and the three vectors plus the 3×24-byte orientation
  matrix fill 184→352 exactly — the block is bracketed on both sides by
  known-good offsets, which is stronger evidence than a scan could give.

- `npm run test:motion` — 30 checks over the axis convention, each asserting a
  situation with only one correct answer (braking, a right-hander, a nose-up
  car), plus the `latAccel = speed × yawRate` identity that makes an inverted
  lateral detectable rather than merely suspected.

- `scripts/probe-lmu-motion.js`, a read-only live probe for re-verifying the
  motion offsets if a future build shifts the layout.

### Notes on the axis convention

Two decisions here are counter-intuitive on purpose and are the kind of thing a
later tidy-up would quietly undo, so both are pinned by tests:

- **Braking is POSITIVE longitudinal.** A textbook g-g diagram would put it
  below the origin, which is what was built first and what read backwards on
  track. The dot now moves forward under brakes, the way the driver is thrown,
  while lateral still follows the direction the acceleration points so the dot
  sits on the side of the corner being turned into. The pairing is mixed by
  intent.
- **Vertical G is zero-centred, not 1 g.** LMU cancels gravity against the
  normal force, so flat ground reads ~0.00 at any speed (measured: ±0.06 at
  200 kph). It is a deviation channel — positive over a compression, negative
  over a crest. The first implementation assumed an accelerometer convention and
  the demo provider synthesised ~1 g to match; the first live probe disproved
  both, and demo mode was corrected so it cannot disagree with the sim.

## 0.7.1 — 2026-07-20

### Added
- **Backmarker ghost in the relative widget** — the mirror of 0.7.0's blue flag.
  A 👻 marks a slower car **ahead of you on the road** that you are arriving on:
  either a lap down, or in a slower class, and being caught. Where the blue flag
  says *let this car past*, the ghost says *you have to get past this one*, so
  the two are deliberately different colours — blue for yield, amber for traffic.
  They are also provably mutually exclusive: no car can ever show both.

  Unlike the blue flag, the ghost requires that you are **actually closing**,
  even on a car a lap down. One holding station ahead of you is not a problem you
  are about to have, and without that test the icon would sit lit for most of a
  stint on anything you never reach.

  Drawn as inline SVG rather than the emoji glyph: an emoji renders in whatever
  colour the system emoji font decides (so it can't be tinted to the row state),
  its size and baseline drift between the OBS Browser Source and the in-game
  layer, and the in-game layer scales widgets with a CSS transform — where a
  bitmap-backed emoji goes soft but a vector stays crisp. The overlay also ships
  no web fonts by design, so depending on an emoji font being installed is
  exactly the dependency the rest of the theme avoids.

## 0.7.0 — 2026-07-20 "On track"

First slice of the Carl + Scot roadmap: the items that are visible on stream and
need no new infrastructure.

### Added
- **Position in class, and the gap to your class leader.** The standings tower
  already grouped cars by category, but every number in the row was still an
  *overall* number — a GT3 leading its class read "P7, +2 laps", which is a
  contradiction under a GT3 header. The position column now counts within the
  class and the gap column measures to that class's leader; the overall figures
  move to the cell tooltips rather than being dropped.
- **A BEST lap column**, with the fastest lap of the race in purple and each
  class's fastest in green. In a multiclass field only one car can hold the
  purple, so without the per-class colour the LMP2 and GT3 benchmarks were
  invisible.
- **A fastest-lap-of-the-race banner** under the lap counter, naming the holder
  and the time. It persists once set — a fastest lap is a race fact, so it stays
  up after the holder pits or retires, which is when a viewer most wants it.
- **Blue-flag / backmarker alert in the relative widget.** A pulsing banner and a
  highlighted row when a car that is *behind you on the road but ahead of you in
  the race* is inside three seconds: either a lap up (an unambiguous blue flag,
  alerted regardless of closing rate) or in a faster class **and actually
  closing**. That last test is what stops the banner latching on to a Hypercar
  that is merely circulating at your pace and never arrives.
- **Virtual-energy overlap readout** — "⚡ 2 of 5 ahead pit first · +1.9 laps in
  hand" in the fuel widget. Each of those cars is a position that comes back on
  strategy alone. It sits *outside* the widget's 20-second FUEL/ENERGY rotation,
  because a strategy call you can only see for half the time is not much use.
  The comparison is restricted to cars in your own class and reports how many it
  drew from: LMU publishes every car's remaining energy but not its burn rate, so
  a car's remaining *laps* has to be estimated from someone else's burn, and that
  only holds within a class. Cross-class cars are excluded rather than guessed at.
- **The steering trace is now a trace.** Steering was a dot on a strip — it told
  you where the wheel was *right now* and nothing about how it got there. It is
  now a centre-anchored line drawn through the pedal trace on the same time axis,
  so turn-in rate, corrections and how much lock is still wound on when the
  throttle comes back are all one glance. `?steer=dot` restores the old readout,
  `?steer=off` removes it.
- **Rotating sponsor logos** under the standings tower, the way a broadcast
  timing graphic carries its partners. Add images in the control panel (they are
  copied into the app's data folder, so moving or deleting the originals later
  can't break a race) and set the seconds per logo. Two stacked images cross-fade
  on a CSS opacity transition, so the strip costs nothing per telemetry frame.
- `npm run test:multiclass` — 30 checks over the class normalisation, the
  position-in-class/class-gap derivation and the blue-flag rule. All are pure
  functions, so they run without the sim.

### Changed
- **Car classes are normalised before anything sees them.** LMU spells the same
  category several ways depending on the entry list (`Hypercar`, `HYPER`, `LMH`,
  `LMDh`, `GTP`; `LMGT3` vs `GT3`), which split one category into several groups
  in the tower. They now collapse onto a canonical set with a known speed order —
  which is also what lets the relative widget reason about "a faster car is
  coming" without hardcoding class names. An unrecognised class is passed through
  rather than discarded, and is never ranked as faster or slower than a known one,
  so a mod entry can't fire a false blue flag.
- **Demo mode is now a realistic multiclass field.** The simulator's three
  classes were cosmetic labels over a field that was covered by four seconds, so
  no faster car ever actually caught a slower one and nothing keyed on real
  multiclass behaviour — the blue flag, the energy overlap, lapping — could be
  seen without the game running. The classes now run WEC-shaped pace (~11 s from
  Hypercar to GT3), start interleaved on track rather than sorted by class, and
  the player is no longer the fastest car in its own class by construction.
- The LAST column no longer paints purple. The purple marks the fastest lap of
  the race, which is a *best* lap and now has its own column; painting LAST purple
  as well claimed the holder's most recent lap was the fastest one, which it
  usually isn't. The green flash for a freshly-set personal best is unchanged.

### Fixed
- **Pace Delta spawned on top of Standings** in the in-game layer. It had no
  entry in the default-position table, so it fell through to the same corner as
  the tower and looked like the overlay had failed to load.
- **The standings table clipped the tenths off its lap times.** Adding a column
  pushed the fixed widths past the panel; the time columns are now sized for a
  full `1:58.492` at the size the CSS actually gives them.
- **The control panel re-rendered once a second, forever.** The feed watchdog
  pushed its status unconditionally on a 1 Hz timer instead of only when the
  live/demo/no-data state changed. The push now happens on the transition, from
  both directions.
- **The simulator reset every car's pace on every completed lap**, re-deriving it
  from the slot id and throwing away the car's class offset — so a GT3's lap time
  snapped to Hypercar pace the moment it crossed the line and the tower disagreed
  with its own gaps.
- Environment-supplied ports (`APEX_HTTP_PORT`, `APEX_WS_PORT`, `APEX_LMU_PORT`)
  are clamped to 1..65535 on the `npm start` path, matching what the desktop app
  already did. `APEX_PROVIDER` and `APEX_LMU_PORT` were also missing from the
  documented list despite being implemented.
- Removed `LocalLapDeltaTracker`, superseded by the pace-delta engine and unused
  since; its stale offline test went with it (`npm run test:delta` covers the
  live engine).

## 0.6.7 — 2026-07-20

### Fixed
- **A part-lap could be adopted as your best lap, and overwrite your PB.** This
  was the real cause of the delta reading nonsense or "—" for a whole lap. When
  the overlay attached part-way round a lap — starting it mid-session, leaving
  the pits, a track reset — the tracker timed from wherever the car happened to
  be, and the moment you crossed the line it recorded that **fragment as a
  completed lap**. A half lap timed 48 s, which then beat a genuine 94 s best on
  a plain `lapSec <` comparison and was adopted as session best, as all-time
  best, and **persisted over the real PB** in `~/.apex-overlay/pb`. Every delta
  afterwards read unknown: a fragment's trace only covers part of the lap, and
  its times are measured from a start line it never crossed. Nothing could ever
  displace it either, because no real lap can beat an impossible time. Now:
  - only a lap that **began at an observed start/finish crossing** can become a
    reference — the first part-lap after attaching is used for display and then
    discarded;
  - laps that are implausibly **fast** are rejected as well as implausibly slow
    (previously only the slow side was checked, which is exactly how a 48 s
    half-lap got through);
  - a trace with a hole in it (car recovered to the track, or a feed dropout) is
    rejected rather than interpolated across;
  - a **persisted PB is re-validated on load**, so an already-corrupted file
    written by an earlier build is ignored instead of poisoning the session.

  If a bad PB was already saved for a track, delete that track's file in
  `~/.apex-overlay/pb` — it re-records on your next clean lap.
- Added `npm run test:delta` — regression checks for the above, plus delta
  stability, runnable without a test framework.
- **Lap delta no longer jumps around.** The delta was sawtoothing by up to
  **±0.15 s** several times a second — it would read a genuine three tenths, then
  snap to zero and climb again. Cause: the delta's two inputs tick at very
  different rates. The time axis (`mElapsedTime`, shared memory) is fresh every
  frame at ~30-60 Hz, but the position axis (REST `lapDistance`) only refreshes
  every 150 ms. With the position frozen between REST packets, `t − t_ref(d)`
  climbed at a full second per second and snapped back the instant a new packet
  landed. The sawtooth amplitude was exactly the poll interval. Three changes:
  - **The position is now dead-reckoned forward** by the snapshot's age × the
    car's own velocity (the same extrapolation the relative widget already used),
    so both axes advance together. Measured on a simulated 100 s lap at 60 fps
    against a 150 ms feed, this alone cuts the worst frame-to-frame movement from
    **0.1496 s to 0.0002 s**.
  - **Lap boundaries are interpolated to the sub-poll moment of the line
    crossing** instead of being stamped at whichever frame first noticed the wrap.
    That frame is up to one poll late, at random, which shifted each lap's whole
    time axis by a different 0-150 ms — a constant per-lap offset that made the
    delta read a tenth or two wrong from the moment a lap started.
  - **The readout is slew-limited and low-pass filtered** (max 1.5 s of delta per
    second of driving, 0.25 s time constant) to absorb what's left — REST
    distance quantisation, poll jitter, packet latency. The filter resets at each
    lap boundary, so the legitimate snap back to ~0 on a new lap is instant.

  Only genuine REST samples are stored as reference-lap points now; extrapolated
  positions are used for display but never baked into the lap you compare against.

### Changed
- **Delta and Pace Delta now read to 2 decimals** (`+0.30`) instead of 4
  (`+0.3021`) — what every sim's delta shows. The third and fourth digits churn
  constantly even on a perfectly stable delta, which reads as flicker rather than
  detail. The wire value keeps its 4-decimal precision, since the smoothing
  filters integrate across frames and would step if fed display-rounded input.

## 0.6.6 — 2026-07-19

### Added
- **New "Pace Delta" widget — Pacelogic-style Δt + Δv.** Replicates the two
  delta readouts of SimHub's "Pacelogic Intro Dash" for the car you're driving,
  shown as a compact 2×3 grid so every value is visible at once:
  - **Δt (Delta T)** — time delta at the same **track position** (`t_now −
    t_ref(d)`); the classic predictive delta bar. Matches SimHub
    `…LiveDeltaSeconds`.
  - **Δv (Delta V)** — progress delta at the same **elapsed time**: how far
    ahead/behind in track progress right now, converted to seconds via the
    reference pace. Matches SimHub `…LiveDeltaProgressSeconds`.

  Each is shown against three references — **SESSION** best, **ALL-TIME** best
  (persisted per track under `~/.apex-overlay/pb` so it survives restarts), and
  **LAST** lap. Signed **4-decimal** readout (`0.0000`, matching LMU); green when
  ahead, red when behind; each cell reads "—" until its reference lap exists. Add
  it as its own `?w=pacedelta` OBS Browser Source or via the in-game layer;
  `?rows=t|v|both` narrows it to a single flavour.

### Fixed
- **Lap delta now works for the driven car.** The delta engine's **time axis is
  the sim's real-time clock `mElapsedTime`** (shared memory), with lap distance
  from the REST feed and lap boundaries detected by the distance fraction
  wrapping past the line. Two dead ends were ruled out along the way:
  - the shared-memory **`mLapStartET`** reports wrong, irregular lap durations on
    current LMU builds (176 s / 252 s for real ~109 s laps), so lap timing can't
    be derived from it;
  - REST **`timeIntoLap`** is a *position-derived estimate* — identical at a
    given distance on every lap — so comparing laps against it always yields ~0
    (the delta looked "stuck at 0.00"). LMU exposes no live delta-to-best of its
    own in the REST API, so the delta has to be built from the real clock.

  `mElapsedTime` genuinely differs between fast and slow laps, so the delta now
  tracks pace correctly. The "current lap time" readout uses REST `timeIntoLap`.
- **Delta bar direction matches LMU.** The single Delta widget's fill now grows
  **right when ahead** (green) and **left when behind** (red), the reverse of
  before, to match the on-screen LMU delta.

## 0.6.5 — 2026-07-16

### Changed
- **Delta rebuilt on the real lap clock.** For the car you're driving, the delta
  now runs off the sim's shared-memory lap clock (`mElapsedTime − mLapStartET`):
  exact, physics-rate, and immune to the REST `timeIntoLap` quirk where the
  clock pauses while the car is stationary (proven to lag real lap time by tens
  of seconds). It does exactly the intuitive thing — record your fastest lap's
  trace, compare the current lap against it live, adopt a new trace when you go
  quicker — arming on your first flying lap. Spectated cars keep the REST-based
  tracker. The "Current" lap time in the Relative strip uses the exact clock too.
- **Relative widget latency cut.** Every car's road position is now
  dead-reckoned forward by its own velocity between REST snapshots (which are up
  to 150 ms stale), so gaps move smoothly at the full frame rate instead of
  stepping ~7×/second; the widget also redraws every 60 ms (was 120 ms).

### Fixed
- **Update-rate slider now works above 30 Hz.** Windows coalesces JS timers to
  ~15.6 ms multiples, so the broadcast loop silently capped at ~32 fps no matter
  how high the slider was set (60 Hz delivered 32). The loop now ticks on a fast
  cadence and broadcasts when a frame is due — measured 59 fps at the 60 Hz
  setting (was 32), 10 fps at 10 Hz. Below ~30 Hz behaviour is unchanged.

## 0.6.4 — 2026-07-16

### Fixed
- **Relative widget now shows the right cars, in the right order.** Three bugs
  compounded (verified against a live multiclass session):
  - gaps were scaled by LMU's *session-wide* pace estimate (the fastest class's
    lap time) instead of **your car's own** lap time, reading ~20% short for
    slower classes;
  - the display order was inverted — the nearest car ahead was printed at the
    *top* of the ahead group and the farthest shown car behind sat right under
    your row (it now reads furthest-ahead → nearest-ahead → YOU → nearest-behind
    → furthest-behind, like the in-game display);
  - cars parked in their garage stalls appeared as phantom entries near the pit
    straight (now excluded).
- **Lap delta now arms after your first flying lap.** Previously it silently
  needed two full laps (one thrown away, one to build the reference) before
  showing anything. A partial first lap is now used as a valid reference for the
  part of the track it covered — the delta appears as soon as it can be honest,
  shows "—" elsewhere, and upgrades to full-lap coverage at the next line
  crossing. Out-laps/crawls are rejected as references (must be within ~40% of
  the car's best), and this feeds both the Delta pill and the Relative widget's
  Δ cell.

### Added
- **Virtual energy in the fuel widget.** When the car runs an LMU virtual-energy
  budget, the widget rotates every **20 s** between the FUEL view and a new
  **VIRTUAL ENERGY** view — remaining %, average % per lap, laps left on energy,
  and the margin at the flag (colour-coded like fuel) — with a small header chip
  naming the active view. Cars without VE keep the plain fuel view.

## 0.6.3 — 2026-07-16

### Added
- **Estimated laps-to-go in the standings.** Timed races (LMU only publishes a
  countdown clock) now also show an estimated **"~N laps left"** in the session
  strip, derived from the time remaining and the leader's lap pace — so the tower
  reads both the clock *and* how many laps that works out to.
- **Real weather forecast.** The weather widget now reads LMU's actual per-session
  forecast (`START → 25% → 50% → 75% → FINISH`) instead of projecting the current
  conditions forward. Each slot shows its **temperature** and rain chance (plus
  humidity/wind under the hood), so the strip is a genuine look-ahead rather than
  a flat repeat of "now".

### Fixed
- **Virtual energy no longer shows a false red "0%".** Cars/classes that don't run
  a virtual-energy budget (e.g. LMP2) report a flat `0` all race; that now reads
  as **"—"** (not applicable) instead of a critical-red `0%` that looked like a
  car out of energy. Classes that do use VE (Hypercar, GT3) are unaffected.
- **Live lap delta now works.** The predictive delta bar was adopting a *partial*
  lap as its reference whenever the overlay started (or focus switched to a car)
  mid-lap, which produced wild bogus values (e.g. −78 s) for the rest of each lap.
  The reference is now only trusted when a lap was captured flag-to-flag, is kept
  **per car** so it survives broadcast camera cuts, and is sanity-clamped.

## 0.6.2 — 2026-07-16

### Added
- **Global hotkey for "Show in game".** Toggle the in-game overlay without
  alt-tabbing out of the sim. Defaults to **F8** and is rebindable from the
  control panel — click the **Toggle hotkey** chip and press any combination
  (e.g. `Ctrl+Alt+O`), or clear it with the `×` to unbind. The key works while
  the sim has focus; flipping it updates the control-panel switch live.

  (A middle-mouse double-click trigger is planned as a follow-up — it needs a
  low-level Windows mouse hook, so it ships separately once verified in-game.)

## 0.6.1 — 2026-07-16

### Fixed
- **Delta widget is now in the control panel.** The new Delta overlay was missing
  from the app's widget catalog, so it couldn't be switched on/off, wasn't added
  to the in-game layer, and didn't appear in the app's widget list. It's now a
  first-class overlay alongside the others (enabled by default, and its own
  `?w=delta` OBS Browser Source), so it shows with live **and** demo data.

## 0.6.0 — 2026-07-16

### Added
- **Standings grouped by class.** The tower now splits the field into class
  groups (Hypercar, LMP2, LMP3, GT3, GT4, …) under a bold subheader showing the
  class name, a class colour dot and the car count, so it's instantly clear which
  category each block of cars belongs to. Classes are ordered by their leader's
  position; colours are stable per class.
- **Positions gained / lost column.** A new `±` column shows each car's movement
  vs. the grid — green ▲ for places gained, red ▼ for places lost — computed from
  LMU's `qualification` (grid) field.
- **Virtual energy column.** Every car shows its remaining **virtual energy** as
  a percentage over a colour-coded fill bar (healthy → low → critical), from
  LMU's real per-car `veFraction` — the same figure LMU's native overlay shows
  for the cars ahead. The leader running low on energy now reads at a glance.
- **Fastest-lap highlighting.** The holder of the race's fastest lap is shown in
  **purple** (with a purple row accent); any car that sets a new personal-best
  lap **flashes green** for a few seconds, then fades.
- **Bigger lap counter + countdown clock.** A prominent session strip tops the
  standings: an enlarged `LAP x/y` counter, plus a live ⏱ countdown clock for
  timed sessions (from LMU's `timeRemainingInGamePhase`) that flashes red inside
  the final minute.
- **New Delta widget — live predictive lap delta.** A centre-anchored delta bar
  (green/left when up on your best lap, red/right when down) with a signed value
  pill, mirroring a sim's on-screen delta. The provider builds it predictively
  from the focused car's distance→time trace against its own reference lap.

### Fixed
- **Relative widget now shows Current lap time and Delta.** Both were hard-wired
  to the unknown sentinel on the LMU path, so the CURRENT and Δ cells always read
  "—". The provider now feeds the live current-lap time (from `timeIntoLap`) and
  the predictive delta. (Δ populates once a clean reference lap has been driven
  while the overlay is running — a predictive delta needs a captured lap; REST
  exposes no trace of a lap set before the overlay started.)

### Changed
- Standings driver names use the broadcast-style `T. Pereira` format and the
  panel is slightly wider so names don't truncate against the new columns.
## 0.5.5 — 2026-07-14

### Added
- **Live tyre temperatures are here.** The long-standing "LMU publishes no tyre
  temps" conclusion was wrong on two counts: the per-car record stride was
  mis-set (the same 2880-vs-1888 bug behind the pedal saga), and any check made
  in the garage reads absolute zero because LMU reports **0 K for a car not
  running on track**. With the correct stride, the whole rF2 wheel struct lines
  up (the brake-disc temp at wheel-start +24 pins it), exposing the channels the
  reader now surfaces for your own driven car:
  - **Inner-liner temp** — the mean of the `mTireInnerLayerTemperature[3]` bands
    at record offset `976 + wheel*260 + 84`. This is the number LMU's **in-game
    HUD** shows — verified against the game's own tyre MFD, matching within a few
    tenths of a degree across all four corners.
  - **Surface (contact-patch) temp** — the mean of the `mTemperature[3]`
    inner/centre/outer bands at `976 + wheel*260`.

  Surface offsets were pinned live against a SimHub reference (matched to
  0.01 °C) and the HUD channel against the game's own MFD; SimHub was only a
  calibration oracle — nothing at runtime depends on it.
- **Tyre widget shows both temps.** Each corner leads with the **inner-liner**
  temp (matches the game HUD) and shows the **surface** temp on the sub-line as
  `surf NN°`, to one decimal. It falls back to tread-% when no temperature is
  available (spectating, or the car in the garage).

### Fixed
- **No brake-disc contamination.** Each tyre band is clamped to a plausible tyre
  range (−20…200 °C), so a torn/misaligned read that slid onto a brake-disc
  channel (hundreds of °C, packed 104 bytes before each tyre block) or a 0 K
  garage value can never leak into a corner's number.
- **No tread-depth flicker.** A single missed shared-memory poll no longer blanks
  the pedals/temps to "unknown" for one frame (which read as flashing); the last
  good local-car physics is held for 0.5 s to bridge the gap.
- `scripts/scan-lmu-wheels.js` used the old 2880 stride (so it could never find
  the temps it was built to find); corrected to 1888 and given a known-offset
  confirmation line.

## 0.5.4 — 2026-07-14

### Fixed
- **The pedal trace is finally, correctly YOURS.** Root cause of the entire
  "shows another car's inputs" saga was a single wrong constant: the
  shared-memory per-car record stride was **2880 bytes; it's actually 1888**. At
  the wrong stride only the very first record ever aligned, so every other car
  (including yours whenever you weren't in slot 0) decoded as garbage — which
  masqueraded as "LMU only publishes one car", "mID is a foreign namespace", and
  "the record rotates through pit cars". None of that was real. With the correct
  stride, LMU publishes the **whole field** (all ~30 cars, live physics), and
  the player's record is matched by exact `mID === REST slotID`. Verified live:
  shared-memory speed matches the REST speed to the km/h, so it is provably your
  car — real throttle/brake/TC/ABS/gear/rpm and litre fuel.
- Player is now identified by **id, not car number** — racing numbers repeat
  across classes (a field can contain two #21s), ids don't.

### Notes
- Tyre **temperatures** remain unavailable: re-checked on the correct car at the
  correct stride while driving — LMU simply doesn't publish per-wheel temps to
  shared memory. The tyre widget stays on remaining-tread **wear** (from REST).

## 0.5.3 — 2026-07-14

### Fixed
- **Pedal trace and fuel are back.** v0.5.2's "strict slot match" assumed LMU's
  telemetry `mID` shares the REST `slotID` namespace. Live debugging at
  Interlagos proved it does not — the driven car reads `mID=4` while its REST
  slot id is `54`, so the strict match could never succeed and always returned
  *nothing*: no throttle/brake trace, no litre-based fuel (only the REST speed
  survived, which is why the speedo still matched). The reader again falls back
  to the first live-looking record (the one car LMU actually publishes), so your
  inputs, TC/ABS and fuel litres come through while driving.
- **Still yours, not the spectated car's.** The anti-"P1's inputs" guard now
  lives where it belongs: the provider only reads local physics when the REST
  feed says *you* currently have camera focus (driving in-car). Spectate another
  car and the trace/fuel go blank rather than showing their data.

### Changed
- **Tyre widget leads with wear.** Since LMU publishes no tyre temperatures,
  each corner now shows remaining tread % as the primary readout, colour-coded
  green → amber → red as it wears, instead of a large blank "—" over a tiny wear
  line. Temperature reappears as a sub-line automatically if a future build
  exposes it.

## 0.5.2 — 2026-07-13

### Fixed
- **Inputs really are yours now.** Live debugging against a running online
  session showed LMU publishes physics for exactly ONE car — whichever car
  the game camera is watching — so v0.5.1's fallback could still pick up the
  spectated car (P1). The reader now only accepts the record whose ID matches
  *your* player slot: your inputs, fuel, TC and ABS when you're driving;
  blank (never someone else's) when you're spectating.

### Added
- **Tyre wear** per corner in the Tyre Temps widget (remaining tread %),
  fed live from the game for your own car. Verified against a live session.
- Tyre **temperatures** are confirmed unavailable from LMU on current builds
  (published neither in shared memory nor the REST API) — the widget shows
  wear now and will pick up temps if a future LMU build exposes them.

## 0.5.1 — 2026-07-13

### Fixed
- **Inputs/fuel showed another car's data** — the shared-memory reader could
  pick P1's record instead of yours (every locally-simulated car has one).
  It now matches the record against your player slot from the game's own
  standings feed, so pedal inputs and fuel litres are always your car's.

### Added
- **Live TC / ABS indicators** in the Inputs widget: the throttle bar turns
  yellow while traction control cuts power and the brake bar turns orange
  while ABS releases pressure; TC/ABS chips glow with intervention strength;
  and the trace draws the post-aid line so you can read modulation depth.
- `scripts/scan-lmu-wheels.js` — diagnostic to locate LMU's tyre-temperature
  memory offsets (groundwork for live tyre temps).

## 0.5.0 — 2026-07-13

### Added
- **In-game overlays** — show overlays on screen in the game itself, in OBS, or
  both. New "Show in game" switch plus a per-widget "In game" toggle in the
  control panel. A single transparent, click-through, always-on-top window
  hosts every enabled widget (one renderer process — minimal resource cost),
  and is fully closed whenever it's not in use.
- **Edit layout** — unlock the in-game layer to drag widgets around the screen
  and resize them with the corner handle. Placement is saved per widget;
  "Reset layout" restores the defaults.
  Note: the sim must run in **Borderless / Windowed** mode (exclusive
  fullscreen draws over every overlay app).
- **Apex & Chill branding** — the league logo is now the installer, app and
  window icon, and the control panel has a full redesign in the logo palette.

### Fixed
- **Pedal input lag (~0.5–1 s)** — the shared-memory reader was copying the
  whole ~368 KB telemetry buffer up to 8× per poll at 30 Hz, stalling the
  server loop. It now reads only the driven car's record (a few KB at most),
  so pedal inputs reach the overlay at full rate with no backlog.
- Empty banner strips no longer appear at the top of the control panel.

## 0.4.0

- In-app auto-update via GitHub Releases.
- Live LMU telemetry: REST API (whole field) + shared memory (local car
  inputs & fuel in litres).
- Desktop app, installer, OBS overlay fixes.
