# Wheel tab — the contract between its three parts

Status: v1, 2026-12-01; **LMU only and on every channel since stable 1.3.27 (2026-12-17)**; MyFFB
1.2.0 (2026-12-17) is LMU only itself and lets go of the wheel outside LMU — see "LMU only" below.
Three parts are built in parallel against this file; change it only by agreement (edit here, and
mention the change in your report).

## LMU only (1.3.27, MyFFB 1.2.0)

Carl, 2026-12-17: iRacing is deleted from the Wheel tab and from MyFFB itself. Apex must never let
MyFFB drive force feedback in any game but LMU, and MyFFB must not stop other games' own force
feedback.

**MyFFB 1.2.0** (lmuffb branch `lmu-only`):

- Reads LMU only. The iRacing reader, its settings (`refTorqueIrNm`, `irTorqueSign`, `irLead`,
  `irDetail`), sliders and status fields are deleted. `status.game` is only `"lmu"` or `"none"`.
  An old myffb.ini with the iRacing keys still loads; the keys are ignored and left in the file.
- **Holds the wheel only while it needs it** (lmuffb `src/wheelhold.h`, `Engine::Run`). DirectInput
  lets one program at a time drive force feedback in exclusive mode, and MyFFB used to hold the
  wheel from start to quit, which silenced iRacing's (or any game's) own force feedback while Apex
  was open. Now the wheel is taken when LMU is live — LMU's process (`Le Mans Ultimate.exe`) is
  running, or, as a fallback, its telemetry changed in the last 3 s — and let go about 0.5 s after
  LMU quits: force zeroed and effects stopped first, then unacquired and released. `calibrate` and
  `testPulse` take it for the push with no game running, and let it go again straight after. While
  LMU runs, the pit-exit / focus reopen is unchanged.
- While the wheel is not held, `status.wheel` still names the chosen wheel (from the last
  enumeration, refreshed every 10 s); `wheel.held` says whether MyFFB has it right now (section 5).
- `status.connected` means LMU is live (as above), not merely that its shared memory exists: Apex
  itself keeps that mapping open after LMU quits.

**What Apex keeps** (electron/wheel.js, `enforceLmuOnly`; belt and braces, it costs nothing):

- Every spawn starts with `enable false` written to stdin before anything else.
- On every `status`, MyFFB's "FFB enabled" switch may be on only when `status.game` is `"lmu"` or
  `"none"` (and the driver has not switched it off with `enable`). Anything else (an older MyFFB
  reporting `"iracing"`, or a game a later MyFFB learns) gets `enable false`, re-sent until MyFFB's
  own `status.enabled` agrees, and the state carries `heldFor` so the tab says why; `calibrate` and
  `testPulse` are refused while held. With MyFFB 1.2.0 this never triggers.
- Apex never writes MyFFB's old iRacing keys; `set` refuses them. A profile cannot be tagged for
  iRacing; one stored with the old tag reads back untagged (loads only by hand).
- The driver never has to touch the Wheel switch for another game: MyFFB has already let go of the
  wheel, so the other game's own force feedback works with Apex open.

```
 Apex renderer (Wheel tab)  <-- window.apex.wheel (preload) -->  Apex main (electron/wheel.js)
                                                                      |  spawn, stdin/stdout NDJSON
                                                                      v
                                                          MyFFB.exe --apex  (C++, repo Lilybankai/lmuffb)
                                                                      |  DirectInput FFB + vJoy
                                                                      v
                                                                 the wheelbase
```

MyFFB already exists as a standalone Win32 app (github.com/Lilybankai/lmuffb). It reads LMU
telemetry, builds force feedback at ~1 kHz and drives the wheel while LMU runs; LMU steers with a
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
| `calibrate` | | direction calibration: a +0.12 push for 0.4 s of wall clock; exactly one `calibration` result follows, within 3 s. No game needed: MyFFB takes the wheel for it and lets go after |
| `testPulse` | | short push that should turn the wheel RIGHT (uses `dirSign`); ignored if not calibrated. Takes the wheel like `calibrate`; if it can't, a `log` warn says so |
| `forgetCar` | | clear auto-tune data for the current car |
| `record` | `seconds` | write a CSV log to `<settings-dir>\logs` |
| `listWheels` | | reply `wheels` |
| `reconnect` | | reopen vJoy, release the wheel and enumerate again (it is taken back at once if LMU runs) |
| `quit` | | zero, release, exit 0 |

Unknown types are ignored (logged to stderr). Malformed lines are ignored.

## 3. Messages: MyFFB -> Apex (stdout)

| type | fields |
|---|---|
| `hello` | `ok`, `protocol` (=1), `version` (MyFFB version string), `newUser` (bool: no myffb.ini existed), `error?` |
| `settings` | `settings` (object, every key in section 4). Sent after hello and after any change from `set`, `calibrate` or learning |
| `status` | the object in section 5, **10 times a second** |
| `wheels` | `list`: `[{ "name": "MOZA R9 Base", "guid": "{...}", "product": "{...}", "selected": true }]` (force-feedback-capable devices only). `guid` is the instance GUID; `product` the product GUID, whose first 8 hex digits are PID then VID (`{0004346E-…}` = VID 346E PID 0004), the same string LMU stores as `"product guid"` |
| `calibration` | `ok` (bool), `dirSign` (+1/-1 when ok), `error?`: "wheel-didnt-move" (moved under 150 units: held by the game's own FFB, a vendor SDK, a hand, or output limit 0), "no-wheel" (none open, or it closed during the push), "no-reading" (the wheel could not be read during the push: another app took it), "wheel-busy" (MyFFB 1.2.0: the wheel is attached but could not be taken, because another program holds its force feedback exclusively, e.g. a game running with its own FFB on it), "timeout" (the engine did not finish within 3 s, e.g. stalled in a DirectInput call; the calibration is dropped), "failed" (any other engine code) |
| `recorded` | `path` |
| `log` | `level` ("info"/"warn"/"error"), `msg` |

## 4. Settings (persisted by MyFFB in myffb.ini; Apex never stores them)

Keys are the current `Settings` struct names. Numbers are the stored values (percent sliders
0..1 or 0..2), not display values.

ffbGain, dynamicDamping, minimumDamper, damperGain, curbs, road, slips, abs, audio,
refTorqueNm, smoothingMs, centerBoost, prediction, hsDamping, lowSpeedDamping,
parkingForce, masterLimit, useGameFfb, invert, vjoyPassthrough, vjoyId, oversteerCue,
understeer, lockups, wheelspin, surfaceFx, impacts, autoStrength, wobbleGuard, autoUndersteer,
autoOversteer, autoRotation, baseRotation, rotGT, rotProto, softLock, dirSign,
lmuSpikeLimiter (LMU torque spikes: 0 = 2-frame average as before, 1 = spike limiter, 0..1),
deviceGuid (new, string: selected wheel; empty = use deviceMatch), deviceMatch (string).

Slider ranges are the ones in MyFFB's `kSliders` table (sliders.h); the tab copies them.

Removed in MyFFB 1.2.0: `refTorqueIrNm`, `irTorqueSign`, `irLead`, `irDetail` (iRacing). `set`
answers them with a `log` warn ("unknown key"); they are no longer in `settings`.

**New-user defaults** (no myffb.ini in the settings dir): as today EXCEPT
`masterLimit = 0.30`, `dirSign = 0` (not calibrated), `deviceMatch = ""`, `deviceGuid = ""`,
`invert = false`, `baseRotation = 900`. Carl's existing values stay as they are.

**Force direction (changed for v1):** forces are only sent once `dirSign != 0`.
LMU's direction now comes from `dirSign` (`total *= dirSign`); `invert`
becomes an extra flip on top, default false. A legacy ini (no `dirModel` key) is migrated on
load: `invert_new = invert_old XOR (dirSign == -1)`, then `dirModel=2` is written. (Carl's ini,
invert=1 dirSign=-1, migrates to invert=0 and must feel identical — unit test this.)

## 5. Status object (10 Hz)

```json
{
  "type": "status",
  "game": "none" | "lmu",
  "connected": true,            // LMU is live: its process runs (or its telemetry changed in the last 3 s)
  "onTrack": true,
  "active": false,              // forces are being sent right now
  "enabled": true,
  "reason": "sending forces",   // MyFFB's one-line FFB state, human readable
  "calibrated": true,           // dirSign != 0
  "wheel":  { "open": true, "held": false, "name": "MOZA R9 Base", "fxRestarts": 0 },
            // open: the chosen wheel is there to drive (attached, or held); name is its name.
            // held (MyFFB 1.2.0): MyFFB has it acquired right now, only while LMU runs or for a
            //   calibrate / test pulse; false = left free for other games. Absent = older MyFFB,
            //   which held it whenever open.
            // fxRestarts: effects restarted after the wheel was lost (diagnostic)
  "vjoy":   { "installed": true, "open": true, "text": "vJoy 1 active" },
  "car": "BMW M4 GT3 #31", "carClass": "GT3",
  "rotationDeg": 400,
  "steerDeg": 12.5,                             // + = right; only updates while the wheel is held
  "speedKmh": 144, "gear": 3, "rpm": 6000,
  "output": 0.31, "baseNorm": 0.42, "clipPct": 0.0, "damper": 0.02,
  "effects": { "road": 0.0, "curb": 0.0, "slip": 0.0, "abs": 0.0, "audio": 0.0 },
  "feel": { "surface": "asphalt", "oversteer": 0, "understeer": 0, "lock": 0, "spin": 0, "impact": 0,
            "slideDirLearned": false, "slideLearnPct": 40 },
  "autotune": { "refLearned": true, "refNm": 21.6, "p98Nm": 41.1, "refLearnPct": 100,
                "usLearned": false, "usOnsetDeg": 6.0, "osLearned": true, "osDeadbandDeg": 0.3,
                "wobbleBoost": 0.0, "wobbleEvents": 0 },
  "rates": { "telemHz": 100, "torqueHz": 100, "loopHz": 1000 },
  "recordingLeft": 0
}
```

Removed in MyFFB 1.2.0: `carLockDeg`, `gameSteerDeg` and the `iracing` block (iRacing only).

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
  sim the body is replaced by an "LMU only" line). The strip says when the wheel is released
  ("free for other games while LMU isn't running"); MyFFB 1.2.0 never needs the switch turned off for
  another game. Only if a MyFFB reports a game other than LMU does the strip read "Held off", with
  Calibrate / Test pulse locked.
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
