/**
 * wheel-logic.js — the Wheel tab's pure half (docs/wheel-contract.md §4, §5, §7).
 * -----------------------------------------------------------------------------
 * Everything the Wheel tab decides that does not need a DOM: the slider table
 * (copied from MyFFB's `kSliders` in lmuffb/src/main.cpp, so the ranges here
 * and in MyFFB's own window are one list), how a stored value is shown, what
 * the status strip says for each process state (including "held off: not
 * LMU"), which setup steps are done, the output meter's geometry, and the
 * throttle that keeps a dragged slider from flooding MyFFB's stdin.
 *
 * LMU only since 1.3.27 (Carl, 2026-12-17): the iRacing sliders, the iRacing
 * greying and the iRacing texts are gone. MyFFB 1.2.0 is LMU only too, and
 * lets go of the wheel whenever LMU isn't running (status.wheel.held), so any
 * other game's own force feedback just works. Main still holds MyFFB's forces
 * off if one ever reports another game (electron/wheel.js enforceLmuOnly).
 *
 * Loaded as a classic script by the panel (window.APEX_WHEEL_LOGIC) and
 * require()d by scripts/test-wheel-panel.js — keep it dependency-free and
 * side-effect-free, the same contract feature-catalog.js keeps.
 *
 * No hex colour literals in this file or wheel-panel.js: test-panel-parity.js
 * reads any quoted hash-word as an element id.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_WHEEL_LOGIC = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /*
   * The sliders, in stored units (what `set(key, value)` sends and what
   * MyFFB's `settings` push carries). `disp` multiplies a stored value into
   * the shown one, `unit` and `dp` are the printf format MyFFB uses
   * (`%.0f%%` → unit '%', dp 0). lo/hi/step are kSliders' exactly.
   *
   * `group` is the card the slider lives on. MyFFB's iRacing-only settings
   * (refTorqueIrNm, irLead, irDetail) have no slider: the tab is LMU only.
   */
  const SLIDERS = [
    // --- Feel: AC EVO's Controls and FFB Enhancements pages ---
    { key: 'ffbGain', label: 'FFB gain', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Overall strength.' },
    { key: 'dynamicDamping', label: 'Dynamic damping', group: 'feel', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Resistance when you turn the wheel quickly, stronger at low speed. Calms the wheel when parked.' },
    { key: 'minimumDamper', label: 'Minimum damper', group: 'feel', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'A light resistance that is always there, at any speed. Adds weight and stops twitchiness.' },
    { key: 'damperGain', label: 'Damper gain', group: 'feel', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Overall strength of both damping settings above. 0% switches damping off.' },
    { key: 'curbs', label: 'Kerbs', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Rumble when your front tyres run over a kerb.' },
    { key: 'road', label: 'Road', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Bumps and ripples in the road surface. Too high and it drowns out the steering weight.' },
    { key: 'slips', label: 'Tyre slips', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'A fine vibration as the tyres start to slide.' },
    { key: 'abs', label: 'ABS', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'A pulse in the wheel while ABS is working under braking.' },
    { key: 'audio', label: 'Audio-based FFB', group: 'feel', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Engine and gear-shift buzz.' },

    // --- Real-car feel (MyFFB's own additions) ---
    { key: 'oversteerCue', label: 'Oversteer cue', group: 'real', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'The wheel pulls towards opposite lock as the rear slides.' },
    { key: 'understeer', label: 'Understeer drop-off', group: 'real', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'The wheel goes light as the fronts lose grip.' },
    { key: 'lockups', label: 'Lock-ups', group: 'real', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Judder when a tyre locks under braking.' },
    { key: 'wheelspin', label: 'Wheelspin', group: 'real', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Buzz when the rears spin up on power.' },
    { key: 'surfaceFx', label: 'Surface texture', group: 'real', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Grass, dirt and gravel rumble.' },
    { key: 'impacts', label: 'Impacts', group: 'real', lo: 0, hi: 2, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'A jolt on contact.' },

    // --- Advanced: the game bridge, stability and safety ---
    { key: 'refTorqueNm', label: 'Torque reference', group: 'adv', lo: 3, hi: 60, step: 0.5, disp: 1, unit: ' Nm', dp: 1,
      hint: 'The LMU steering torque that counts as full strength. Lower is heavier.' },
    { key: 'smoothingMs', label: 'Extra smoothing', group: 'adv', lo: 0, hi: 30, step: 0.5, disp: 1, unit: ' ms', dp: 1,
      hint: 'Add 2–5 ms if it feels grainy.' },
    { key: 'centerBoost', label: 'Centre boost', group: 'adv', lo: 0, hi: 0.3, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Fills the dead spot around centre.' },
    { key: 'prediction', label: 'Signal prediction', group: 'adv', lo: 0, hi: 1, step: 0.05, disp: 100, unit: '%', dp: 0,
      hint: 'Leave at 0 for LMU.' },
    { key: 'lmuSpikeLimiter', label: 'LMU spike limiter', group: 'adv', lo: 0, hi: 1, step: 0.05, disp: 100, unit: '%', dp: 0,
      hint: "Trims one-frame torque spikes instead of averaging two frames: about 3 ms quicker. 0% = as before." },
    { key: 'hsDamping', label: 'High-speed stability', group: 'adv', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Extra resistance at high speed, so the wheel stays steady on long straights.' },
    { key: 'lowSpeedDamping', label: 'Low-speed damping', group: 'adv', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Stops the wheel wobbling when parked.' },
    { key: 'parkingForce', label: 'Parking force', group: 'adv', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'Strength below about 20 km/h.' },
    { key: 'masterLimit', label: 'Output limit (safety)', group: 'adv', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: 'A hard cap on the force sent to your wheel.' },
    { key: 'rotGT', label: 'GT3 / GTE rotation', group: 'adv', lo: 180, hi: 1080, step: 10, disp: 1, unit: '°', dp: 0,
      hint: 'Steering lock for GT3 and GTE cars when Rotation per car class is on. The bump stop sits here.' },
    { key: 'rotProto', label: 'Hypercar / LMP rotation', group: 'adv', lo: 180, hi: 1080, step: 10, disp: 1, unit: '°', dp: 0,
      hint: 'Steering lock for Hypercars, LMP2 and LMP3 when Rotation per car class is on.' },
    { key: 'softLock', label: 'Bump stop strength', group: 'adv', lo: 0, hi: 1, step: 0.01, disp: 100, unit: '%', dp: 0,
      hint: "How hard the wheel pushes back when you reach the car's steering lock." },

    // --- Setup: kSliders' "Pit House rotation", named for any wheel ---
    { key: 'baseRotation', label: 'Wheel rotation', group: 'setup', lo: 180, hi: 1080, step: 10, disp: 1, unit: '°', dp: 0,
      hint: "Your wheelbase's rotation. Must match the max steering angle in your wheel software (Pit House for MOZA)." },
  ];

  const BY_KEY = Object.create(null);
  for (const s of SLIDERS) BY_KEY[s.key] = s;

  function slider(key) {
    return BY_KEY[key] || null;
  }

  function slidersIn(group) {
    return SLIDERS.filter((s) => s.group === group);
  }

  /** A stored value snapped to the slider's step and clamped to its range. */
  function snap(def, v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return def.lo;
    const clamped = Math.min(def.hi, Math.max(def.lo, n));
    const steps = Math.round((clamped - def.lo) / def.step);
    // Round off float dust (0.07 + 0.01 * 3 = 0.09999…) at the step's precision.
    const places = Math.max(0, (String(def.step).split('.')[1] || '').length);
    return Number((def.lo + steps * def.step).toFixed(places + 2));
  }

  /** The shown text for a stored value: `0.42` → "42%", `40` → "40.0 Nm". */
  function format(def, v) {
    const n = Number(v);
    if (!def || !Number.isFinite(n)) return '—';
    return (n * def.disp).toFixed(def.dp) + def.unit;
  }

  /* ---- LMU only ---------------------------------------------------------- */

  /** The sims the Wheel tab drives a wheel in. LMU only since 1.3.27. */
  const FFB_SIMS = ['lmu'];

  /**
   * Whether the Wheel tab can do anything in this panel's sim. Absent reads
   * as LMU (every harness and install from before other sims).
   */
  function ffbSim(panelSim) {
    return !panelSim || FFB_SIMS.includes(panelSim);
  }

  const SIM_NAME = { iracing: 'iRacing', r3e: 'RaceRoom' };

  /** The line the Wheel tab shows instead of its body in any sim but LMU. */
  function ffbUnavailableText(panelSim) {
    const name = SIM_NAME[panelSim] || 'this sim';
    return `Wheel force feedback is for Le Mans Ultimate only. ${name}'s own force feedback works as normal: ` +
      "MyFFB lets go of your wheel whenever LMU isn't running. Switch to LMU from the chip at the top to set it up.";
  }

  /**
   * Whether MyFFB reports a game Apex does not drive: main then holds its
   * forces off (wheel.js enforceLmuOnly) and says so in `heldFor`; an older
   * main without that field is read from the status itself. MyFFB 1.2.0 only
   * ever reports LMU or none, so this is the guard for an older MyFFB.
   */
  function heldOffGame(st) {
    if (st && typeof st.heldFor === 'string' && st.heldFor) return st.heldFor;
    const g = st && st.status && st.status.game;
    return typeof g === 'string' && g !== 'lmu' && g !== 'none' && g ? g : null;
  }

  /* ---- the status strip -------------------------------------------------- */

  /**
   * What the strip says for each process state (contract §6). `tone` picks the
   * chip colour; `banner` is the one line under it that tells the driver what
   * to do, null when there is nothing to do; `action` is the button the banner
   * offers ('retry' restarts MyFFB).
   */
  function statusView(st) {
    const state = (st && st.state) || 'off';
    const status = st && st.status;
    const lastError = st && st.lastError ? String(st.lastError) : '';
    const held = state === 'running' ? heldOffGame(st) : null;
    if (held) {
      const name = SIM_NAME[held] || 'Another game';
      return {
        chip: 'Held off',
        tone: 'warn',
        line: 'Forces are off: ' + name + ' is running.',
        banner: name + ' is running. Force feedback in Apex is for Le Mans Ultimate only, so MyFFB sends no forces ' +
          'and ' + name + ' keeps its own.',
        action: null,
      };
    }
    switch (state) {
      case 'running': {
        const active = !!(status && status.active);
        return {
          chip: active ? 'Forces on' : 'Running',
          tone: active ? 'ok' : 'cyan',
          line: (status && status.reason) || 'Running.',
          banner: null,
          action: null,
        };
      }
      case 'starting':
        return { chip: 'Starting', tone: 'muted', line: 'Starting MyFFB…', banner: null, action: null };
      case 'crashed':
        return {
          chip: 'Stopped',
          tone: 'bad',
          line: 'Forces are off.',
          banner: 'MyFFB crashed three times in a row, so Apex stopped it.' +
            (lastError ? ' Last error: ' + lastError + '.' : ''),
          action: 'retry',
        };
      case 'already-running':
        return {
          chip: 'Blocked',
          tone: 'warn',
          line: 'Forces are off.',
          banner: "MyFFB's own window is open. Close it, then press Try again.",
          action: 'retry',
        };
      case 'missing-exe':
        return {
          chip: 'Missing',
          tone: 'bad',
          line: 'Forces are off.',
          banner: "MyFFB isn't part of this install. Reinstall Apex, or update to the latest version.",
          action: null,
        };
      default:
        // Switched on while LMU was running: MyFFB waits for LMU to close
        // rather than take the wheel from it mid-session (electron/wheel.js).
        if (st && st.enabled && st.waitingForLmu) {
          return {
            chip: 'Waiting',
            tone: 'warn',
            line: 'Takes the wheel the next time LMU starts.',
            banner: "LMU is running and has your wheel. Apex won't take it mid-session: LMU only sets up force " +
              "feedback when it starts, and taking over now would leave LMU's own force feedback off until you " +
              'restart LMU, even if you switch this off again. Close LMU and MyFFB takes over at its next start.',
            action: 'takeover',
          };
        }
        if (st && st.lmuRestartNeeded) {
          return {
            chip: 'Off',
            tone: 'warn',
            line: 'Off. Restart LMU for its own force feedback.',
            banner: "Apex has let go of your wheel. LMU only sets up its own force feedback when it starts, so " +
              'restart LMU to get it back.',
            action: null,
          };
        }
        return { chip: 'Off', tone: 'muted', line: 'Off. Switch on to drive your wheel from Apex.', banner: null, action: null };
    }
  }

  /** The game line: "LMU · BMW M4 GT3" / "No game running" / "iRacing (not supported)". */
  function gameText(status) {
    if (!status || !status.connected || status.game === 'none' || !status.game) return 'No game running';
    if (status.game !== 'lmu') return (SIM_NAME[status.game] || status.game) + ' (not supported)';
    return status.car ? 'LMU · ' + status.car : 'LMU';
  }

  /**
   * The wheel line. `open` = the chosen wheel is there; MyFFB 1.2.0 adds `held`
   * (false while LMU isn't running: the wheel is left to other games). An
   * older MyFFB has no `held` and held the wheel whenever it was open.
   */
  function wheelText(status) {
    const w = status && status.wheel;
    if (!w) return '—';
    if (w.open) {
      const name = w.name || 'Wheel found';
      return w.held === false ? name + ' · free until LMU starts' : name;
    }
    return w.name ? w.name + ' (not open)' : 'No wheel found';
  }

  function vjoyText(status) {
    const v = status && status.vjoy;
    if (!v) return '—';
    if (!v.installed) return 'Not installed';
    return v.text || (v.open ? 'Active' : 'Installed, not open');
  }

  /**
   * The output meter: −1..1 drawn from the centre line. Returns the fill as
   * left/width percentages of the track, and whether it is at the limit.
   */
  function meter(output) {
    let v = Number(output);
    if (!Number.isFinite(v)) v = 0;
    v = Math.max(-1, Math.min(1, v));
    const half = Math.abs(v) * 50;
    return {
      left: v >= 0 ? 50 : 50 - half,
      width: half,
      value: v,
      atLimit: Math.abs(v) >= 0.98,
      text: (v >= 0 ? '+' : '−') + Math.round(Math.abs(v) * 100) + '%',
    };
  }

  /**
   * Clipping as shown. `clipPct` is read as a PERCENT (0..100), per its name.
   * Above 5 % the README says to raise the torque reference, so that is where
   * it turns amber.
   */
  function clipping(status) {
    const c = Number(status && status.clipPct);
    const pct = Number.isFinite(c) ? Math.max(0, c) : 0;
    return { text: 'Clipping ' + pct.toFixed(1) + '%', high: pct > 5 };
  }

  /**
   * The lock in the strip. MyFFB's `rotationDeg` is the lock in force NOW: with
   * "Rotation per car class" on that is the class's (GT3 400°), not the wheel
   * rotation the driver set (900°), and two testers read a bare "400°" as
   * their wheel setting. So it says which one it is.
   */
  function rotationText(status, settings) {
    const deg = Math.round(Number(status && status.rotationDeg) || 0);
    if (!deg) return '—';
    const s = settings || {};
    const base = Math.round(Number(s.baseRotation) || 0);
    const auto = s.autoRotation === true;
    if (!auto || (base && deg >= base - 1)) return 'Lock ' + deg + '° (full wheel)';
    const cls = status.connected && status.carClass ? String(status.carClass) + ', ' : '';
    return 'Car lock ' + deg + '° (' + cls + 'auto per class)';
  }

  /* ---- calibration ------------------------------------------------------- */

  /** What the driver is told for each way a calibration can end without a direction. */
  function calibrationError(code) {
    switch (code) {
      case 'wheel-didnt-move':
        return "The wheel didn't move. Is LMU or your wheel's software (Pit House, Fanatec…) holding force feedback? " +
          'Close the game and try again, hands off. Output limit must be above 0.';
      case 'no-wheel':
        return 'No wheel found. Pick your wheel first (step 1).';
      case 'wheel-busy':
        return "Another game or app is using your wheel's force feedback, so MyFFB couldn't take it. Close it and try again.";
      case 'no-reading':
        return "MyFFB couldn't read the wheel during the push: another app has it. Close LMU and try again.";
      case 'timeout':
        return 'No answer from MyFFB. Is LMU or Pit House holding force feedback? Close the game and try again.';
      case 'myffb-stopped':
        return 'MyFFB stopped during calibration. Switch force feedback on, then try again.';
      case 'not-running':
        return "MyFFB isn't running. Switch force feedback on, then try again.";
      default:
        return 'Calibration failed' + (code ? ' (' + code + ')' : '') + '. Try again.';
    }
  }

  /* ---- LMU's controller binds (read-only) -------------------------------- */

  const NOT_A_WHEELBASE = /pedal|rudder|shifter|handbrake|hand brake|button ?box|keyboard|mouse/i;
  const LOOKS_LIKE_A_WHEELBASE = /\bbase\b|\bwheel\b|\bffb\b|direct ?drive|\bdd\s?\d*\b/i;
  const norm = (s) => String(s || '').trim().toUpperCase();

  /**
   * Warnings about LMU's controller binds (`window.apex.wheel.lmuControls()`,
   * summarised from LMU's direct input.json), each `{ id, text }`:
   *
   *   steer — steering is not bound to a vJoy device (or only one side is);
   *   ffb   — LMU's own force feedback is on for a real wheelbase, which then
   *           gets forces from LMU and MyFFB at once;
   *   vjoy  — LMU remembers more than one vJoy device, so steering may sit on
   *           one that no longer exists.
   *
   * A real wheelbase is the wheel MyFFB drives, or any other force-feedback
   * device MyFFB found, matched by product guid or name; with nothing from
   * MyFFB (it is off), a name that looks like a base. Pedals and the like are
   * left out: LMU leaves Force Feedback "on" for every device, and it means
   * nothing on pedals. Advice only: Apex never edits LMU's file.
   */
  function lmuControlWarnings(ctrl, st) {
    if (!ctrl || ctrl.found !== true || !Array.isArray(ctrl.devices)) return [];
    const devices = ctrl.devices.filter((d) => d && typeof d.key === 'string');
    const byKey = new Map(devices.map((d) => [d.key, d]));
    const out = [];

    // -- steering on vJoy
    const steer = ctrl.steer || {};
    const sideDev = (k) =>
      k ? byKey.get(k) || { key: k, name: k.replace(/-[0-9A-F]{8,}$/i, ''), vjoy: /vjoy/i.test(k) } : null;
    const left = sideDev(steer.left);
    const right = sideDev(steer.right);
    const off = [left, right].find((d) => d && !d.vjoy);
    if (!left && !right) {
      out.push({ id: 'steer', text: "LMU has no steering bound. In LMU's Controls, bind Steering to the vJoy Device X axis." });
    } else if (off) {
      out.push({
        id: 'steer',
        text: 'LMU steers with ' + (off.name || 'another device') + ", not vJoy. In LMU's Controls, bind Steering again " +
          'and check it shows vJoy Device.',
      });
    } else if (!left || !right) {
      out.push({ id: 'steer', text: "Steering is only half bound in LMU. In LMU's Controls, bind Steering again on the vJoy Device X axis." });
    }

    // -- LMU's force feedback on a real wheel
    const status = st && st.status;
    const drivenName = status && status.wheel && status.wheel.open ? norm(status.wheel.name) : '';
    const list = wheelList(st);
    const ffbOn = [];
    for (const d of devices) {
      if (d.vjoy || d.ffb !== true || d.strength === 0) continue;
      const name = norm(d.name);
      const product = norm(d.product);
      const driven = !!drivenName && name === drivenName;
      const foundByMyffb = list.some((w) => (product && norm(w.product) === product) || (name && norm(w.name) === name));
      const wheelish = list.length ? foundByMyffb : LOOKS_LIKE_A_WHEELBASE.test(d.name || '');
      const real = driven || (wheelish && !NOT_A_WHEELBASE.test(d.name || ''));
      if (real && !ffbOn.includes(d.name)) ffbOn.push(d.name);
    }
    if (ffbOn.length) {
      out.push({
        id: 'ffb',
        text: "LMU's own force feedback is on for " + ffbOn.join(' and ') + '. MyFFB drives the wheel, so the two fight. ' +
          "In LMU's Controls, turn Force Feedback off for your wheel (or its strength to 0).",
      });
    }

    // -- stale vJoy entries
    const vjoys = devices.filter((d) => d.vjoy);
    if (vjoys.length > 1) {
      out.push({
        id: 'vjoy',
        text: 'LMU remembers ' + vjoys.length + ' vJoy devices, old ones from earlier vJoy setups. Steering may point at ' +
          "one that's gone: if the car doesn't steer, bind Steering again while turning your wheel.",
      });
    }
    return out;
  }

  /* ---- the setup checklist ----------------------------------------------- */

  /**
   * The five setup steps (contract §7), each `{ id, done }`. `flags` carries
   * the two the app cannot see for itself and the driver ticks off:
   * `bound` (steering bound to vJoy in the game) and `rotation` (wheel
   * rotation confirmed). Without a status (MyFFB off) the wheel and vJoy
   * cannot count as done; calibration still can, from the last settings
   * (`dirSign != 0`), and so can the driver's own ticks.
   */
  function setupSteps(st, flags) {
    const status = st && st.status;
    const settings = (st && st.settings) || {};
    const f = flags || {};
    const wheelPicked = !!(status && status.wheel && status.wheel.open) &&
      !!(settings.deviceGuid || settings.deviceMatch);
    const calibrated = status ? !!status.calibrated : Number(settings.dirSign) !== 0 && settings.dirSign != null;
    return [
      { id: 'wheel', done: wheelPicked },
      { id: 'vjoy', done: !!(status && status.vjoy && status.vjoy.installed && status.vjoy.open) },
      { id: 'bind', done: !!f.bound },
      { id: 'calibrate', done: calibrated },
      { id: 'rotation', done: !!f.rotation },
    ];
  }

  /**
   * The wheels MyFFB found. Main keeps the last `wheels` message; accept it
   * whole (`{ list: [...] }`) or already unwrapped to the array.
   */
  function wheelList(st) {
    const w = st && st.wheels;
    const list = Array.isArray(w) ? w : w && Array.isArray(w.list) ? w.list : [];
    return list.filter((x) => x && typeof x.guid === 'string' && x.guid);
  }

  /** The guid the picker shows as chosen: the setting first, then MyFFB's flag. */
  function selectedGuid(st) {
    const g = st && st.settings && st.settings.deviceGuid;
    if (g) return String(g);
    const hit = wheelList(st).find((x) => x.selected);
    return hit ? hit.guid : '';
  }

  function setupDone(steps) {
    return steps.every((s) => s.done);
  }

  /**
   * Whether the checklist is on the page. It shows until every step is done.
   * While MyFFB is not running the wheel and vJoy steps cannot be seen, so a
   * driver who once finished setup (`flags.complete`, saved the first time all
   * five were done) is not sent back through it by a stop or a crash.
   * `forced` is the "Setup steps" button.
   */
  function showChecklist(st, flags, forced) {
    if (forced) return true;
    const running = !!(st && st.state === 'running');
    if (!running && flags && flags.complete) return false;
    return !setupDone(setupSteps(st, flags));
  }

  /* ---- auto-tune --------------------------------------------------------- */

  /** What has been learned for the car in the seat, one line per tuner. */
  function autotuneRows(status) {
    const a = (status && status.autotune) || {};
    const pct = (n) => Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
    return [
      {
        key: 'autoStrength',
        text: a.refLearned
          ? 'Strength set from ' + Number(a.refNm).toFixed(1) + ' Nm (peak ' + Number(a.p98Nm).toFixed(1) + ' Nm)'
          : 'Learning, ' + pct(a.refLearnPct) + '% — keep driving above 70 km/h',
        learned: !!a.refLearned,
      },
      {
        key: 'wobbleGuard',
        text: a.wobbleEvents > 0
          ? a.wobbleEvents + ' wobble' + (a.wobbleEvents === 1 ? '' : 's') + ' caught, +' +
            Math.round((Number(a.wobbleBoost) || 0) * 100) + '% damping'
          : 'Watching — no wobble so far',
        learned: a.wobbleEvents > 0,
      },
      {
        key: 'autoUndersteer',
        text: a.usLearned
          ? 'Grip peaks at ' + Number(a.usOnsetDeg).toFixed(1) + '° front slip'
          : 'Learning — push to the limit in a few corners',
        learned: !!a.usLearned,
      },
      {
        key: 'autoOversteer',
        text: a.osLearned
          ? 'Cue starts past ' + Number(a.osDeadbandDeg).toFixed(1) + '° of rear slide'
          : 'Learning — a few seconds of steady cornering',
        learned: !!a.osLearned,
      },
    ];
  }

  /* ---- slider writes ----------------------------------------------------- */

  /**
   * A per-key throttle: the first call goes straight out, later ones within
   * `ms` are held and only the newest is sent when the window ends. `flush`
   * sends anything held at once (on `change`, when the drag ends). `now` and
   * `timers` are injectable so the test can drive the clock.
   */
  function createThrottle(send, ms, timers) {
    const t = timers || { now: () => Date.now(), set: setTimeout, clear: clearTimeout };
    const last = Object.create(null);
    const held = Object.create(null);
    const timer = Object.create(null);

    function fire(key) {
      timer[key] = null;
      if (!(key in held)) return;
      const v = held[key];
      delete held[key];
      last[key] = t.now();
      send(key, v);
    }

    return {
      push(key, value) {
        const since = t.now() - (last[key] || -Infinity);
        if (since >= ms && !timer[key]) {
          last[key] = t.now();
          send(key, value);
          return;
        }
        held[key] = value;
        if (!timer[key]) timer[key] = t.set(() => fire(key), Math.max(0, ms - since));
      },
      flush(key) {
        if (timer[key]) t.clear(timer[key]);
        timer[key] = null;
        if (key in held) fire(key);
      },
      pending(key) {
        return key in held;
      },
    };
  }

  return {
    SLIDERS,
    slider,
    slidersIn,
    snap,
    format,
    FFB_SIMS,
    ffbSim,
    ffbUnavailableText,
    heldOffGame,
    statusView,
    gameText,
    wheelText,
    vjoyText,
    meter,
    clipping,
    rotationText,
    calibrationError,
    lmuControlWarnings,
    setupSteps,
    setupDone,
    showChecklist,
    wheelList,
    selectedGuid,
    autotuneRows,
    createThrottle,
  };
});
