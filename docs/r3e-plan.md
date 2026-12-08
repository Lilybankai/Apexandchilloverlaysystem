# RaceRoom (R3E) support — plan + verified facts

Written 2026-12-08 from a live probe (Carl driving: ranked "qualifying" at Imola GP in a
Volvo S40 Super Touring, then a ranked race). Mirrors how iRacing was added in Nov 2026
(see the `iracing` branches): one provider, `dataset.sim`, `p_sim` boards.

## 0. Conventions (every branch relies on these)

- Sim id: **`'r3e'`** everywhere (`TelemetrySource`, `config.sim`, `dataset.sim`,
  `data-sims="… r3e"`, `LapRecord.sim`, `p_sim`, Discord `sims`). Display name **RaceRoom**.
- Track keys: laps/boards `r3e-<layoutId>` (layout, NOT track id — boards are per layout);
  pace-delta ref key `refKeyOf('r3e-<layoutId>', …)`; track-map key `r3e-<layoutId>`.
- Classes: the r3e-data.json class NAME (e.g. "Super Touring"), trimmed — NOT run through
  LMU's `normalizeClass`. `normalizeClassFor('r3e', raw)` = trim (like iRacing).
- Every two-way `x === 'iracing' ? … : 'lmu'` / `!== 'iracing'` must become N-way. Treat an
  unknown/absent sim as `'lmu'` ONLY where that was the legacy meaning (old clients).
- New per-sim UI hides via `data-sims`; the CSS rule must become N-way (hub.css 115–118).
- `frame.source === 'r3e'` is what overlays branch on (like iRacing).

## 1. Data sources (all verified 2026-12-08)

### 1a. Shared memory `$R3E` (also `Local\$R3E`) — the live feed
- Header: sector3studios/r3e-api `sample-c/src/r3e.h`, **v3.6**, `#pragma pack(1)`,
  enums are int32. `r3e_shared` = 44,024 bytes; mapping region 45,056.
- `driver_data` = **328** bytes, `driver_info` = 128. Offsets computed from the header and
  checked field-by-field against live memory (scratchpad `r3e/layout.js`).
- **TRAP: `all_drivers_offset` (=2008) points at `num_cars`, NOT the array.** The array
  `all_drivers_data_1[128]` starts at **2012**. (The first capture read the count 4 bytes
  early and recorded zero drivers.)
- Version check: `version_major === 3`; refuse other majors, tolerate minors ≥ 6 by reading
  `all_drivers_offset`/`driver_data_size` from the header rather than constants.
- Out of a session (menus) **every field is −1** (`game_mode`, `num_cars`, …) → treat
  `num_cars < 0 || game_mode < 0` as "not in a session" (connected=false-ish, demo/idle).
- Physics 400 Hz (`player.game_simulation_ticks`), `game_simulation_time` = sim seconds.
- **World positions for EVERY car** (`all_drivers_data_1[i].position` x/y/z, y up) agree
  with the player's own `car_cg_location` within ~0.5 m → map and radar use real world
  positions (generic LMU-style path), unlike iRacing's dead reckoning.
- Ghost car in Leaderboard Challenge: `user_id −1`, speed 0, same name as the player.
- Sector times are **CUMULATIVE** from lap start: `sector_time_*[0]`=S1, `[1]`=S1+S2,
  `[2]`=lap. Split = differences. −1 = not reached / invalid.
- An invalid (cut) lap: `current_lap_valid` 0, `lap_valid_state` 1, `lap_time_current_self`
  −1, and on completion `lap_time_previous_self`/`sector_time_previous_self` stay −1.
  `cut_track_warnings` stayed 0 throughout (Leaderboard Challenge).
- `track_sector` cycles 1 → 2 → **0** (0 = sector 3).
- `time_delta_best_self` = −1000 when no best yet.
- `fuel_use_active` 0 in Leaderboard Challenge (fuel_left constant).
- Tyres: **live** temps (`tire_temp[4].current_temp[3]` I/C/O + optimal/cold/hot), wear
  (1.0 = new), pressure, dirt, grip, flatspot, brake temps with optimal/cold/hot. → the
  Tyre Temps widget works on R3E (unlike iRacing).
- Damage: `car_damage.{engine,transmission,aerodynamics,suspension}` 0..1, −1 = off.
- Flags: `flags.*` (yellow / blue / black / green / checkered / white / black_and_white,
  sector_yellow[3]); −1 where the session does not use them.
- Per driver: `place`, `place_class`, `completed_laps`, `lap_distance(_fraction)`,
  `in_pitlane`, `num_pitstops`, `finish_status`, `time_delta_front/behind`,
  `sector_time_best/previous/current_self`, tyre type/subtype, `drs_state`, `ptp_state`,
  `penaltyType/Reason`, `driver_info.rating/reputation` (−1 in Leaderboard Challenge;
  ranked-race values: see §5).

#### Ranked race findings (cap1, 2026-12-08: 22-car ranked multiplayer, Imola GP, 15 min)
Measured on the live capture by the provider branch (`claude/r3e-provider`); the
committed, anonymised windows are `scripts/fixtures/r3e-*.bin.gz` (`npm run test:r3e`).
- **Session sequence.** Joining the server: `game_mode` 6, `session_type` 0 (practice,
  `session_time_remaining` 300 counting down, phase 5), `finish_status` 1 at its end, then
  phase −1. Race: `session_type` 2, phase **1 (garage)** with `session_time_remaining`
  counting a ~60 s pre-race clock and **`num_cars` 0** (no grid yet) → phase **4
  (countdown)**, `num_cars` 22, `session_time_remaining` held at **900.0** (the race
  length) → phase **5 (green)**, the clock runs from 900. No phase 2/3 seen.
  `session_length_format` 0 (time), `number_of_laps` −1.
- **Start lights.** In phase 4: `start_lights` 0 for ~6 s, then 1 → 5 one per second, all
  five held ~2.3 s, **6** at green (lights out; the provider passes `{frame, total: 5}`,
  rF2-style). `flags.green` is 1 only for ~3 s after the start (and after a yellow
  clears), 0 otherwise — read the phase, not `flags.green`.
- **Ratings ARE in shared memory.** `driver_info.rating` / `reputation` are filled for
  every driver in the ranked race (e.g. 1672.4 / 74.4) — −1 in Leaderboard Challenge, and
  −1 / −1 for one unrated driver. They hold the pre-race values all race (no live change).
  The provider uses them as authoritative (`R3eDriverView.rating/reputation`, optional);
  the web profile only fills gaps.
- **Incidents.** `max_incident_points` 30 in the ranked race; `incident_points` tracked
  for the player in the race (4 within 4 s of the start, 25 at the flag), −1 in practice.
  `cut_track_warnings` counts cuts (13 at the flag). `flags.black_and_white` = **4** for
  ~0.5 s per cut. One driver went `finish_status` **5 (DQ)** mid-race.
- **Penalties / pits.** A drive-through (`penalties.drive_through` ≥ 0, `num_penalties` 1)
  given at the start was served on lap 3: `pit_state` 2 → **4** (no 3 — no stop) and
  `control_type` **1 (AI)** for the whole pit-lane run: the game drives our car through
  the lane. `num_pitstops` counted it (1). The lap completed inside the pit lane (Imola's
  lane crosses the line).
- **Pit menu / window (B8, `r3ePit.ts`).** The menu is published ONLY while it is up:
  `pit_menu_selection` −1 and all 12 `pit_menu_state` −1 all session, except the
  drive-through's lane-entry frame (cursor 1 = PENALTY, PENALTY ticked), then cursor 12
  (= nothing selected) with every state −1 again → the booking is latched. `pit_action`
  stayed 0 and `pit_total_duration`/`pit_elapsed_time` −1 through the drive-through.
  `pit_window_status` 0 in LBC, 2 (open, start/end −1) in ranked practice + race;
  `session_pit_speed_limit` 22.2 m/s; `pit_min_duration_*` −1; garage spawn reads
  `in_pitlane` 1 + `pit_state` 4. A real stop (`pit_state` 3, action bits), the menu's
  fuel/tyre/repair ticks, window 1/3/4 and `pitstop_status` are NOT yet seen live.
  Fixture `r3e-pitlane.bin.gz` = the drive-through.
- **`time_delta_front` / `_behind`** = seconds to the car directly ahead / behind **in
  place order** (not on the road); leader's front −1, last car's behind −1. Chaining the
  front deltas down the order gives the gap to the leader — monotone on every race frame.
  Plain time gaps (not capped at a lap; nobody was lapped in this race, so a lapped car's
  value is unverified). **Retired cars** (`finish_status` 2 DNF, 5 DQ) stay in the array,
  parked in the pit lane with a frozen `lap_distance_fraction`, placed last, and their
  deltas are garbage (195 → 463 s growing, −2.68 s) → the chain stops at them. After the
  flag, FINISHED cars' deltas are garbage too (−3.5 s, 143.5 s) as they park.
- **Lap count lags the fraction.** `lap_distance_fraction` wraps to 0 a tick or more
  BEFORE `completed_laps` increments — for that frame every car crossing the line looks a
  lap down. The provider credits the wrap until the count catches up.
- **Lap times.** `lap_time_previous_self` is published on completion of EVERY race lap,
  invalid ones included (the player's cut laps: 129.5, 117.6, 131.7 s), unlike LBC;
  `lap_time_best_self` / `sector_time_best_self` only move on a VALID lap (−1 for most of
  the race for the player and several others).
- **`flags.white` is NOT "last lap".** It flickered to 1 for 1–2 s at a time mid-race
  (9 and 5 min to go), each time together with `flags.yellow` 1 — a slow car/incident
  ahead. The provider takes the final lap from the clock (time format: the lap the leader
  is on when `session_time_remaining` reaches 0; it sat at exactly 0.00).
- **The finish.** Clock 0.00 at 10:32:32 → leader crossed 8 s later: phase **6**,
  `session_time_remaining` jumps **0 → 359.9** (a post-race timer — not a restart; the
  provider keeps the session and reports 0). Each car's `finish_status` goes 0 → **1** as
  it crosses. The player's `flags.checkered` was **1 from ~16 s after the leader finished
  until the player crossed** (= "the flag is out for you"); on crossing, `finish_status` 1,
  every `flags.*` → −1 and `control_type` → **1** (the game drives the in-lap).
- `car_damage.*` read 1.0 on a clean car and 0.999 after contact → **health** (1 =
  intact), as assumed; severity = 1 − value.
- Player identity: `vehicle_info.slot_id` / `user_id` follow the FOCUSED car (spectating
  switches them, `control_type` 2) → the provider pins "our car" by the user id learned
  while `control_type` is 0/1; `control_type` 1 (pit lane, after the flag) is still us.

### 1b. Local files
- User data `Documents\My Games\SimBin\RaceRoom Racing Experience\` (MyDocuments).
  - `UserData\Log\Results\YYYY_MM_DD_HH_MM_SS_{Practice|Qualify|Race1}.txt` — JSON, every
    session incl. online: drivers, userId, carId, liveryId, laps[{lapTimeMs (−1 invalid)}],
    bestLapTimeMs, place. → race log.
  - `UserData\Player1\SessionReports\*.json` — offline only, richer (sectors, cuts, pits).
  - `UserData\ControlSet\*.rcs` — keybinds (INI-ish; active set unknown).
  - Setups are **server-side/encrypted** → no Setups tab for R3E.
- Install: Steam app **211500**, `HKLM\…\Uninstall\Steam App 211500\InstallLocation`, or
  `GameInstallDir.ini` in the user-data folder. Process `RRRE64.exe`.
- `Game\GameData\General\r3e-data.json` (2.3 MB): cars / liveries / tracks / layouts /
  classes (with PerformanceIndex) / manufacturers / teams → names for every id. Same file
  as `sector3studios/r3e-spectator-overlay` on GitHub. No track lengths, no class colours.
- No local HTTP/WS API.

### 1c. Web (public, no auth, CORS *)
- Rating: `https://game.raceroom.com/multiplayer-rating/user/<userId>.json` →
  `{UserId, Username, Fullname, Rating, Reputation, RacesCompleted, ActivityPoints, Position?}`
  (max-age 300). Unknown → defaults 1500 / 70. (`ratings.json` for everyone is 24 MB — do
  NOT parse it on the main process; per-user fetches for ≤ ~30 drivers instead.)
- Ranked servers: `https://game.raceroom.com/multiplayer-rating/servers/` (trailing slash,
  max-age 60): `Settings{TrackLayoutId[], IsRanked, QualifyDuration 0, Race1Duration…}`,
  `Players[userIds]`. Our split = server on our layout whose Players contains our id.
- Leaderboard: `https://game.raceroom.com/leaderboard/listing/0?track=<layoutId>&car_class=class-<classId>&start=N&count=100&json=1`
  (`json=1` avoids a 308). Rows: `global_index` rank, `driver{name, avatar …/<userId>}`,
  `laptime` STRING "1m 54.282s, +04.268s", `rank` A–D, `date_time`. count ≤ 100. Total from
  `…/leaderboard/?track=…&car_class=…&json=1` → `leaderboard.total`. A new lap appeared
  ~15 min after it was set.
- After a race: `https://game.raceroom.com/users/<id>/career?json` → RaceHash;
  `https://game.raceroom.com/multiplayer/results/<RaceHash>` → full field rating/rep
  before/change/after, incidents, laps.
- Track outline SVG: `https://game.raceroomracing.com/cdn/apex-production/TrackLayout:<layoutId>:map.svg`
  (1024² viewBox, one path) — world mapping unverified; NOT needed (we have world XYZ).
- **Off-limits:** the new site's `/iapi/<hash>` API (obfuscated, rotates per build, signup
  lists/seed positions live there). Do not call it.

## 2. Ranked: how it works (verified against 6 real results files)
- Ranked "qualifying" = the offline **Leaderboard Challenge** (`game_mode 1`, player +
  ghost). The race grid = signed-up drivers ordered by their **global** board time for the
  layout + class (no time → back). Times can improve until you join the server.
- Race: `game_mode 6` (MULTIPLAYERRANKED), practice 5 min, quali 0, race 15 min (Imola ST).
- **Reputation (exact):** `Δrep = m·0.1·(100 − min(99, (incPts/completedLaps)/corners·100) − repBefore)`,
  m = 2 in the first 21 ranked races else 1. Corners per layout back-solve to a constant
  (Imola GP 1850 = 17, Brands National 12389 = 7, layout 12506 = 12, Mantorp Long 6010 = 12).
  Only race-session incidents; only completed laps count.
- **Rating (fitted Elo — CORRECTED 2026-12-08 by B4, re-verified by the coordinator):**
  drivers are processed in FINISHING ORDER; each driver's sum uses the ALREADY-UPDATED
  ratings of the drivers ahead and the before-ratings of those behind:
  `ΔR_i = K_i · Σ_{j≠i, starters} (S_ij − 1/(1+10^((R_j−R_i)/400)))`, S by OVERALL order, not averaged,
  `K = 1.6 · (26/N)^0.185 × (R_i < 1900 ? 2 : 1) × (racesCompleted < 21 ? 2 : 1)`, N = starters.
  The first "simultaneous" version in this doc was WRONG (75/104 within ±0.6, max err 5.4).
  Sequential: all 131 starters of six races within 0.213 (RMS 0.051) — independently
  re-implemented. **Out-of-sample** (Carl's race ZWPe7X, N=22, 2026-12-08): residuals are a
  systematic ~2.3 % of the change (K measured 1.689 vs model 1.650) — the grid-size factor is
  the weak part (effective K by N: 26→1.600 ×4 races, 22→1.689, 16→1.753, 11→1.870, not a
  clean function of N or of finishers). Treat R± as ±3 % of the real change.
  **Reputation (exact, out-of-sample too):** all 22 drivers of ZWPe7X within 0.0005, with two
  rules B4 found: a lap still running at retirement is not "completed", and a driver with a
  `Disconnect` incident gains nothing (losses stand).
- **Shared memory carries ratings in ranked races:** `driver_info.rating/reputation` are filled
  for every driver in game_mode 6 (pre-race values, constant all race); −1 in Leaderboard
  Challenge. They are authoritative; the web supplies RacesCompleted and fills gaps.

## 3. Scope

### v1 — built now (this branch set)
Sim chooser + chip, provider + reader, all overlays that have data (standings, relative,
delta, pace delta, fuel, speedo, pedals, motion, tyres, damage, radar, track map, track
limits → cut warnings/incident points, race control/flags, weather minimal), demo mode,
lap log + traces + Review/compare, **separate R3E leaderboards** (cloud `p_sim='r3e'`),
**rating / reputation columns + projected rating Δ (all) and reputation Δ (ours)** in
standings/relative, **live quali board** in Leaderboard Challenge, VR (catalog-gated, free).

### Later phases (not now)
Race engineer on R3E (needs `frame.r3e` calls + phrases), race log from Results JSON +
`multiplayer/results`, pit menu widget (`pit_menu_state`), team relay, Discord opt-in,
wheel (MyFFB R3E reader), keybind import from `.rcs`.
Out: Setups (server-side), Reference pace (LMU sheet), Fuel tab (LMU strategy).

### Coaching (claude/r3e-coach, 2026-12-08) — beta-gated, as on LMU
Practice tab + review, AI coach (sim-aware prompt), live practice coach, Ghost HUD + the
training widgets (not Reference Pace), Review's Coach sub-tab. `r3eLaps.ts` owns the
ghost (GhostSelector over the combo `r3e|r3e-<layout>|class|dry`), the lap at the line and
the trace's latG/lonG/tc/abs/steer range; heading is Ghost HUD's convention
(`r3eHeadingDeg`). Practice + live coach only in RaceRoom Practice / Track Test (Leaderboard
Challenge reads as qualifying: Review's Coach covers it). No shipped RaceRoom corner
catalogue yet: corners are cut from the reference lap until one is built
(`build-corner-catalog.js` works on R3E traces). Tests: `npm run test:r3e-coach`.

## 4. Builders (worktrees off `claude/r3e-integ`, contract commit = this doc + types)

Seams: `src/telemetry/r3e/contract.ts`. Stubs exist for `r3eMapRadar.ts`, `r3eLaps.ts`,
`ranked.ts` so the provider compiles before they land; each builder replaces ONLY its stub.

- **B1 `claude/r3e-provider`** — `src/telemetry/r3e/{r3eLayout.ts, r3eMem.ts, captureSource.ts,
  r3eData.ts, r3eProvider.ts, r3eDemo.ts}`; server wiring (`config.ts`, `index.ts`
  selectProvider + the two `!== 'iracing'` LMU gates at ~1089/~1233); fixture maker +
  `test:r3e`, `test:r3e-electron` (reader inside Electron main — koffi rule).
- **B2 `claude/r3e-maplaps`** — `r3eMapRadar.ts` (TrackMapBuilder + generic `radar.ts` with
  world positions), `r3eLaps.ts` (LapRecord `sim:'r3e'`, traces, pace deltas, cumulative→split
  sectors, invalid laps); `carClass.ts` + `lapDetail.ts` r3e branches; `test:r3e-maplaps`.
- **B3 `claude/r3e-shell`** — every two-way sim check in electron/ + control-panel/ +
  overlay (except standings.js/relative.js), chooser card, chip, sim menu, hub.css N-way,
  catalog `sims` (tyres → `['lmu','r3e']`), actions, onboarding, tour, vr-guide, wheel
  (MyFFB off for r3e), engineer gate (off for r3e in v1), Discord panel text.
- **B4 `claude/r3e-ranked`** — `ranked.ts` (ratings cache, Elo + rep projection, servers/
  split match, quali board fetch+parse), standings.js + relative.js rendering (Rating /
  Rep / R± / Rep± columns, VE column off, quali-board mode in Leaderboard Challenge),
  `test:r3e-ranked` (fixtures from saved results JSON).
- **B5 `claude/r3e-boards`** — migration `0051_r3e_boards.sql` (sim checks + guards;
  CREATE OR REPLACE with LIVE signatures), `boardSim()` + `fair-ipc.js` N-way, `r3eboard`
  view + `createLeaderboard({sim:'r3e'})`, `lapUpload.js`, discord-cloud sims;
  `test:r3e-boards`. **Do not apply the migration** — the coordinator applies after review.

Merge order: B1 → B2 → B4 → B3 → B5, tests between. Then packaged-app CDP smoke test.
