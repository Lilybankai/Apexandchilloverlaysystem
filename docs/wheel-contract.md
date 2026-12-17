# Wheel tab — the contract between its three parts

Status: v1, 2026-12-01; **LMU only and on every channel since stable 1.3.27 (2026-12-17)** — see
"LMU only" below. Three parts are built in parallel against this file; change it only by agreement
(edit here, and mention the change in your report).

## LMU only (1.3.27)

Carl, 2026-12-17: the Wheel tab's iRacing support is deleted. Apex must never let MyFFB drive force
feedback in iRacing.

How MyFFB picks its game: it decides by itself, with no setting or command to restrict it. Its
telemetry thread (lmuffb `src/telemetry.cpp`, `Telemetry::Run`) checks iRacing FIRST — if iRacing's
memory map is live (`IRacingLive()`) it runs the iRacing reader — and only then LMU. `status.game`
reports the result.

What Apex enforces (electron/wheel.js, `enforceLmuOnly`, without changing MyFFB):

- Every spawn starts with `enable false` written to stdin before anything else.
- On every `status`, MyFFB's "FFB enabled" switch may be on only when `status.game` is `"lmu"` or
  `"none"` (and the driver has not switched it off with `enable`). Anything else — `"iracing"`, or
  a game a later MyFFB learns — gets `enable false`, re-sent until MyFFB's own `status.enabled`
  agrees. MyFFB's engine requires `enabled_` for `active` (and for the bump stop), and fades the
  game force out over 0.25 s, so held off means no forces.
- While held, `calibrate` and `testPulse` (both push the wheel) are refused, and the state carries
  `heldFor: "iracing"` so the tab says why.
- MyFFB keeps running (vJoy passthrough still steers), and keeps the wheel open: iRacing's own
  force feedback on that wheel needs the Wheel switch off; the tab's banner says so.
- Apex never writes MyFFB's iRacing-only keys (`refTorqueIrNm`, `irTorqueSign`, `irLead`,
  `irDetail`); `set` refuses them. A profile cannot be tagged for iRacing; one stored with the old
  tag reads back untagged (loads only by hand), and iRacing never loads a profile.

Residual window: up to one status period (100 ms) after MyFFB first reports iRacing, plus the
0.5 s fade-in, IF the driver is already on track at that instant — in practice impossible, since
iRacing's map goes live at sim launch, long before a car is on track, and a new spawn starts held.
Closing it completely needs a MyFFB change (not made; lmuffb is untouched): a `--lmu-only` flag or
`games` setting that skips `IRacingLive()` / `RunIRacing()` in `Telemetry::Run`, so MyFFB never
reads iRacing at all (and never reports `game: "iracing"`), ideally releasing the wheel while no
LMU session is open so iRacing's own force feedback can take it.

```
 Apex renderer (Wheel tab)  <-- window.apex.wheel (preload) -->  Apex main (electron/wheel.js)
                                                                      |  spawn, stdin/stdout NDJSON
                                                                      v
                                                          MyFFB.exe --apex  (C++, repo Lilybankai/lmuffb)
                                                                      |  DirectInput FFB + vJoy
                                                                      v
                                                                 the wheelbase
```

MyFFB already exists as a standalone Win32 app (github.com/Lilybankai/lmuffb). It reads LMU or
iRacing telemetry, builds force feedback at ~1 kHz and drives the wheel; LMU/iRacing steer with a
vJoy axis that MyFFB feeds from the real wheel. In Apex it runs as a child process with no window.

## 1. Process: MyFFB.exe in Apex mode

Command line: `MyFFB.exe --apex --settings-dir "<dir>"`

- `--apex`: no visible window (a hidden top-level window still exists for DirectInput), no
  message boxes, no single-instance dialog. Talks NDJSON (one JSON object per line, UTF-8) on
  **stdin** (commands) and **stdout** (events). stderr is free-form log text.
- `--settings-dir`: where `myffb.ini`, `autotune.ini` and `logs/` live. Apex passes
  `<userData>\wheel`. Without the flag (standalone) MyFFB uses `%APPDATA%\MyFFB`, copying an
  existing `myffb.ini`/`autotune.ini` from next to the exe on first run (Carl's current files).
- **stdin EOF or a broken stdout pipe = Apex is gone: zero the force, release the wheel, exit.**
  This is the main safety guarantee; nothing may block it.
- Single instance: if another MyFFB already holds the mutex, emit
  `{"type":"hello","ok":false,"error":"already-running"}` and exit with code 3.
- Exit codes: 0 normal (after `quit` or EOF), 3 already running, anything else = crash.

## 2. Messages: Apex -> MyFFB (stdin)

| type | fields | effect |
|---|---|---|
| `set` | `key`, `value` | change one setting (keys in section 4); applied live, saved after 1 s of no changes |
| `enable` | `on` (bool) | the "FFB enabled" switch (not persisted; starts true) |
| `calibrate` | | direction calibration: a +0.12 push for 0.4 s of wall clock; exactly one `calibration` result follows, within 3 s |
| `testPulse` | | short push that should turn the wheel RIGHT (uses `dirSign`); ignored if not calibrated |
| `forgetCar` | | clear auto-tune data for the current car |
| `record` | `seconds` | write a CSV log to `<settings-dir>\logs` |
| `listWheels` | | reply `wheels` |
| `reconnect` | | reopen wheel and vJoy |
| `quit` | | zero, release, exit 0 |

Unknown types are ignored (logged to stderr). Malformed lines are ignored.

## 3. Messages: MyFFB -> Apex (stdout)

| type | fields |
|---|---|
| `hello` | `ok`, `protocol` (=1), `version` (MyFFB version string), `newUser` (bool: no myffb.ini existed), `error?` |
| `settings` | `settings` (object, every key in section 4). Sent after hello and after any change from `set`, `calibrate` or learning |
| `status` | the object in section 5, **10 times a second** |
| `wheels` | `list`: `[{ "name": "MOZA R9 Base", "guid": "{...}", "product": "{...}", "selected": true }]` (force-feedback-capable devices only). `guid` is the instance GUID; `product` the product GUID, whose first 8 hex digits are PID then VID (`{0004346E-…}` = VID 346E PID 0004), the same string LMU stores as `"product guid"` |
| `calibration` | `ok` (bool), `dirSign` (+1/-1 when ok), `error?`: "wheel-didnt-move" (moved under 150 units: held by the game's own FFB, a vendor SDK, a hand, or output limit 0), "no-wheel" (none open, or it closed during the push), "no-reading" (the wheel could not be read during the push: another app took it), "timeout" (the engine did not finish within 3 s, e.g. stalled in a DirectInput call; the calibration is dropped), "failed" (any other engine code) |
| `recorded` | `path` |
| `log` | `level` ("info"/"warn"/"error"), `msg` |

## 4. Settings (persisted by MyFFB in myffb.ini; Apex never stores them)

Keys are the current `Settings` struct names. Numbers are the stored values (percent sliders
0..1 or 0..2), not display values.

ffbGain, dynamicDamping, minimumDamper, damperGain, curbs, road, slips, abs, audio,
refTorqueNm, refTorqueIrNm, smoothingMs, centerBoost, prediction, hsDamping, lowSpeedDamping,
parkingForce, masterLimit, useGameFfb, invert, vjoyPassthrough, vjoyId, oversteerCue,
understeer, lockups, wheelspin, surfaceFx, impacts, autoStrength, wobbleGuard, autoUndersteer,
autoOversteer, autoRotation, baseRotation, rotGT, rotProto, softLock, dirSign, irTorqueSign,
irLead (iRacing latency compensation, 0..1), irDetail (iRacing road & tyre detail, 0..2),
lmuSpikeLimiter (LMU torque spikes: 0 = 2-frame average as before, 1 = spike limiter, 0..1),
deviceGuid (new, string: selected wheel; empty = use deviceMatch), deviceMatch (string).

Slider ranges are the ones in MyFFB's `kSliders` table (main.cpp); the tab copies them.

**New-user defaults** (no myffb.ini in the settings dir): as today EXCEPT
`masterLimit = 0.30`, `dirSign = 0` (not calibrated), `deviceMatch = ""`, `deviceGuid = ""`,
`invert = false`, `baseRotation = 900`. Carl's existing values stay as they are.

**Force direction (changed for v1):** forces in BOTH games are only sent once `dirSign != 0`.
LMU's direction now comes from `dirSign` exactly like iRacing's (`total *= dirSign`); `invert`
becomes an extra flip on top, default false. A legacy ini (no `dirModel` key) is migrated on
load: `invert_new = invert_old XOR (dirSign == -1)`, then `dirModel=2` is written. (Carl's ini,
invert=1 dirSign=-1, migrates to invert=0 and must feel identical — unit test this.)

## 5. Status object (10 Hz)

```json
{
  "type": "status",
  "game": "none" | "lmu" | "iracing",
  "connected": true,            // game's shared memory is open
  "onTrack": true,
  "active": false,              // forces are being sent right now
  "enabled": true,
  "reason": "sending forces",   // MyFFB's one-line FFB state, human readable
  "calibrated": true,           // dirSign != 0
  "wheel":  { "open": true, "name": "MOZA R9 Base", "fxRestarts": 0 },   // fxRestarts: effects restarted after the wheel was lost (diagnostic)
  "vjoy":   { "installed": true, "open": true, "text": "vJoy 1 active" },
  "car": "iRacing BMW M4 GT3", "carClass": "GT3",
  "rotationDeg": 400, "carLockDeg": 540,        // carLockDeg 0 = unknown / LMU
  "steerDeg": 12.5, "gameSteerDeg": 12.1,       // + = right; gameSteerDeg iRacing only
  "speedKmh": 144, "gear": 3, "rpm": 6000,
  "output": 0.31, "baseNorm": 0.42, "clipPct": 0.0, "damper": 0.02,
  "effects": { "road": 0.0, "curb": 0.0, "slip": 0.0, "abs": 0.0, "audio": 0.0 },
  "feel": { "surface": "asphalt", "oversteer": 0, "understeer": 0, "lock": 0, "spin": 0, "impact": 0,
            "slideDirLearned": false, "slideLearnPct": 40 },
  "iracing": { "torqueSignKnown": true, "signLearnPct": 100, "torque360": true, "shocks": true, "surface": true },
  "autotune": { "refLearned": true, "refNm": 21.6, "p98Nm": 41.1, "refLearnPct": 100,
                "usLearned": false, "usOnsetDeg": 6.0, "osLearned": true, "osDeadbandDeg": 0.3,
                "wobbleBoost": 0.0, "wobbleEvents": 0 },
  "rates": { "telemHz": 100, "torqueHz": 100, "loopHz": 1000 },
  "recordingLeft": 0
}
```

## 6. Apex main process (electron/wheel.js)

- Offered on every channel since 1.3.27 (`wheelOnThisChannel` is true for any settings; it was the
  beta rule from 1.3.18-beta.4). Still behind the account rule (signed in + entitled).
- Apex config gains `wheel: { enabled: false }` only. When enabled AND on channel: spawn MyFFB;
  otherwise make sure it is stopped (send `quit`, then kill after 2 s).
- Exe location: packaged `process.resourcesPath\wheel\MyFFB.exe`; dev/override env
  `APEX_MYFFB_EXE`. Packaging: `build/bundled/wheel/MyFFB.exe` -> extraResources `wheel`,
  signed in afterPack like piper/whisper, and added to the afterPack probes.
- Crash (exit not 0 and not requested): restart after 2 s, 10 s, 30 s; after 3 crashes in
  10 min stay stopped and report `state: "crashed"`. Exit 3 -> `state: "already-running"`.
- Keeps the last `hello`, `settings`, `status`, `wheels` and pushes them to the renderer, plus
  (additive) `calibration` and `recorded`.
- Calibration always ends: every `calibration` main keeps gets a `seq` (+1 each, so two identical
  results in a row are two results). If MyFFB has not answered a `calibrate` within 4.5 s main
  stores `{ ok: false, error: "timeout" }`; if MyFFB exits while one is pending,
  `{ ok: false, error: "myffb-stopped" }`. The tab also gives up on its own after 6 s.
- LMU's controller binds: `lmuControls()` reads `<LMU>\UserData\player\direct input.json`
  (folder from the shared LMU finder, so the Game folder override applies), **read-only, never
  written**, async, `{ found: false }` on anything missing or unparseable. It returns a summary,
  not the file: `{ found, path, devices: [{ key, name, product, type, ffb, strength, vjoy }],
  steer: { left, right } }` (`steer.*` = the `Devices` key "Steer Left"/"Steer Right" are bound
  to; `ffb` = `"Force Feedback".Enabled`; `strength` = "Steering effects strength"; `vjoy` by
  product guid `{BEAD1234-…}` or name).
- Never run DirectInput or anything blocking on Apex's main thread (see the gamepad
  EnumDevices stall). All device work is MyFFB's.

### Preload: `window.apex.wheel`

```
getState()                 -> Promise<{ available, enabled, state, hello, settings, status, wheels, lastError, calibration, recorded }>
setEnabled(on)             -> Promise<state>      // persists wheel.enabled, starts/stops MyFFB
set(key, value)            -> Promise<void>       // forwards `set`
command(name, args?)       -> Promise<void>       // calibrate | testPulse | forgetCar | record | listWheels | reconnect | enable
lmuControls()              -> Promise<summary>    // LMU's direct input.json, read-only (above)
profileSave({name, game})  -> Promise<state>      // new profile from MyFFB's current feel settings
profileUse(id)             -> Promise<state>      // put it on the wheel (now, or at MyFFB's next start)
profileRelease()           -> Promise<state>      // no profile in use
profileUpdate(id, {name?, game?}) -> Promise<state>
profileDelete(id)          -> Promise<state>
onState(cb)                -> unsubscribe fn      // full state object above, on every change (status: max 10 Hz)
```

`available` = on this channel. `state` = "off" | "starting" | "running" | "crashed" |
"already-running" | "missing-exe". IPC channel names: `wheel:getState`, `wheel:setEnabled`,
`wheel:set`, `wheel:command`, `wheel:lmuControls`, `wheel:profileSave`, `wheel:profileUse`,
`wheel:profileRelease`, `wheel:profileUpdate`, `wheel:profileDelete`, event `wheel:state`.

### Profiles (added 2026-12-03; all Apex-side, MyFFB unchanged)

Named copies of the feel settings, kept by Apex in `settings.wheel.profiles`
(`electron/wheel-profiles.js`), pushed to MyFFB as ordinary `set`s. Hardware never travels:
dirSign, invert, deviceGuid, deviceMatch, vjoyId, vjoyPassthrough. Each profile is tagged `lmu`
or none (the `iracing` tag was removed in 1.3.27). When `status.game` changes to LMU (not on a
"none" blink back to the same game), LMU's profile loads: the one last picked for it, else the
newest tagged for it; main shows an in-game notice. iRacing loads nothing. Every renderer `set` of a feel key is copied into the profile in
use (saved 0.8 s after the last). `state.profiles` = `{ list: [{id,name,game,updatedAt}], active,
byGame, lastLoaded, max }` (values never leave main).

## 7. Renderer: the Wheel tab

- Tab `data-tab="wheel"`, label **Wheel**, on every channel since 1.3.27, LMU only (in any other
  sim the body is replaced by an "LMU only" line). While MyFFB reports iRacing the strip reads
  "Held off" with a banner, and Calibrate / Test pulse are locked.
- Sections: status strip (on/off switch, game, wheel, vJoy, FFB state line, live output meter
  with clipping); setup checklist until done (pick wheel, vJoy installed, bind steering to
  vJoy in LMU, calibrate direction, set rotation); Feel (AC EVO sliders); Real-car feel;
  Auto-tune (learned values for this car, Forget this car); Advanced (collapsed: torque refs,
  smoothing, center boost, prediction, stability, parking force, output limit, rotation
  per class, bump stop, record 30 s).
- Forces can't start until calibrated: the checklist says so plainly.
- The strip's lock is labelled as what it is: `rotationDeg` is the lock in force now, so with
  autoRotation on it reads "Car lock 400° (GT3, auto per class)", and otherwise "Lock 900° (full wheel)". Never a bare number: testers read it as their
  wheel rotation.
- LMU mode: a "Check LMU's controls" card, read on each visit and on Check again, never per push.
  Warns (advice only, no fixing) when steering is not bound to vJoy, when LMU's own force
  feedback is on for a real wheelbase (the one MyFFB drives or any FFB device MyFFB lists, by
  product guid or name; pedals and the like left out), and when LMU remembers more than one vJoy
  device. The LMU bind step tells drivers to switch LMU's force feedback off for the real wheel.
