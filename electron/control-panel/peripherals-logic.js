/* =========================================================================
 * peripherals-logic.js — pure helpers for the Peripherals tab
 * -------------------------------------------------------------------------
 * No DOM, no side effects: the status words, which lights a % lights, and
 * the device list. require()d by scripts/test-peripherals-panel.js.
 * No colour literals in this file (test-panel-parity reads them as ids).
 * ========================================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.APEX_PERIPHERALS_LOGIC = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LED_COUNT = 10;

  const REASONS = {
    idle: 'waiting for you to be on track',
    noMaxRpm: 'waiting for the car’s RPM',
    rpm: 'showing your revs',
    shift: 'shift!',
    upshift: 'changing up',
    pitLimiter: 'pit limiter on',
    blue: 'blue flag',
    yellow: 'yellow flag',
    chequered: 'chequered flag',
    preview: 'showing a preview',
  };

  /**
   * state: the service's status() (electron/peripherals/service.js).
   * Returns { unavailable, chip: {text, tone}, line, banner }.
   */
  function statusView(state) {
    const s = state || {};
    if (!s.available) {
      return {
        unavailable: 'Peripherals is a beta feature. Switch Updates to the beta channel in Settings, and sign in with an active membership, to use it.',
        chip: { text: 'Off', tone: 'muted' }, line: '', banner: '',
      };
    }
    const conn = s.connection || {};
    const target = s.target || (conn.port ? { name: conn.name || 'Your device', port: conn.port } : null);
    const driving = (Array.isArray(s.connections) ? s.connections : []).filter((c) => c.state === 'connected');
    if (!s.enabled) {
      return { unavailable: '', chip: { text: 'Off', tone: 'muted' }, line: target ? `${target.name} found. Switch on to let Apex drive its lights.` : 'Switched off.', banner: '' };
    }
    if (!target) {
      const hint = s.canProbe ? ' Got a SimHub light bar plugged in? Press Find lights below.' : '';
      return { unavailable: '', chip: { text: 'No device', tone: 'muted' }, line: `No supported device found. Plug in your wheelbase and we’ll pick it up.${hint}`, banner: '' };
    }
    switch (conn.state) {
      case 'connected': {
        const what = REASONS[s.reason] || REASONS.idle;
        const feed = s.telemetry ? '' : ' Start the overlays to feed it telemetry.';
        const who = driving.length > 1 ? driving.map((c) => c.name).join(' and ') : (conn.name || target.name);
        return { unavailable: '', chip: { text: 'Driving', tone: 'ok' }, line: `${who}: ${what}.${feed}`, banner: '' };
      }
      case 'busy': {
        const simhub = conn.driver === 'simhub';
        const fanatec = conn.driver === 'fanatec';
        if (conn.driver === 'moza' && conn.detail === 'Pit House is open') {
          // Apex stepped aside on purpose (one owner per serial port): Pit House needs the base for wheel settings
          return {
            unavailable: '',
            chip: { text: 'Pit House open', tone: 'warn' },
            line: `${conn.name || target.name}: Pit House is open, so Apex has let go of the wheel.`,
            banner: 'Pit House is open, so Apex has stepped aside and Pit House can change your wheel and force-feedback settings. Apex takes the rim lights back a few seconds after you fully quit Pit House (right-click its icon by the clock, then Exit).',
          };
        }
        return {
          unavailable: '',
          chip: { text: simhub ? 'SimHub open' : fanatec ? 'In use' : 'Pit House open', tone: 'warn' },
          line: `${conn.name || target.name} found, but another app has it.`,
          banner: simhub
            ? 'SimHub is holding the light bar. Fully quit SimHub (right-click its icon by the clock, then Exit) and Apex takes over the lights within a few seconds.'
            : fanatec
              ? 'Another app is holding the Fanatec base (FanaLab or SimHub can). Fully quit it and Apex takes over the rev lights within a few seconds.'
              : 'MOZA Pit House (or SimHub) is holding the wheel. Fully quit it (right-click its icon by the clock, then Exit) and Apex takes over the lights within a few seconds.',
        };
      }
      case 'connecting':
        return { unavailable: '', chip: { text: 'Connecting', tone: 'muted' }, line: `Connecting to ${target.name}…`, banner: '' };
      case 'error':
        return { unavailable: '', chip: { text: 'Problem', tone: 'bad' }, line: `${target.name}: ${conn.detail || 'something went wrong'}. Retrying…`, banner: '' };
      default:
        return {
          unavailable: '', chip: { text: 'Waiting', tone: 'muted' },
          line: conn.detail === 'no reply from the wheel' ? `${target.name} didn’t answer. Is a wheel fitted? Retrying…`
            : conn.driver === 'fanatec' && conn.detail ? `${target.name}: ${conn.detail}. Checking again shortly…`
              : `${target.name} found. Connecting shortly…`,
          banner: '',
        };
    }
  }

  /** Bit i set = light i is on at `pct` % of max RPM. */
  function litMask(thresholds, pct) {
    let m = 0;
    for (let i = 0; i < LED_COUNT; i++) if (pct >= Number(thresholds[i])) m |= 1 << i;
    return m;
  }

  const SUPPORT_TEXT = { supported: 'Supported', probe: 'Maybe', planned: 'Not yet', unknown: 'Unknown' };
  const SUPPORT_TONE = { supported: 'ok', probe: 'warn', planned: 'muted', unknown: 'muted' };

  function groupDevices(devices) {
    const list = Array.isArray(devices) ? devices : [];
    return {
      known: list.filter((d) => d.support === 'supported' || d.support === 'probe' || d.support === 'planned'),
      other: list.filter((d) => d.support === 'unknown'),
    };
  }

  /** Plain text for "Copy list": no serial numbers or instance paths, just names and ids. */
  function devicesText(devices) {
    const list = Array.isArray(devices) ? devices : [];
    if (!list.length) return 'No devices detected.';
    return list.map((d) => `${d.name} [${d.vid}:${d.pid}]${d.port ? ` ${d.port}` : ''} — ${SUPPORT_TEXT[d.support] || d.support}`).join('\n');
  }

  /**
   * The editor's 10-light bar stretched to a device's n lights, the same way
   * the light engine does it (electron/peripherals/ledEngine.js fitBar):
   * colours from the nearest editor light, switch-on points interpolated.
   */
  function fitBar(profile, n) {
    const src = profile && profile.rpm ? profile.rpm : { colors: [], thresholds: [] };
    const count = Number.isInteger(n) && n > 0 ? Math.min(256, n) : LED_COUNT;
    if (count === LED_COUNT) return { colors: src.colors.slice(), thresholds: src.thresholds.slice().map(Number) };
    const colors = [], thresholds = [];
    for (let i = 0; i < count; i++) {
      const pos = count === 1 ? LED_COUNT - 1 : (i * (LED_COUNT - 1)) / (count - 1);
      const lo = Math.floor(pos), hi = Math.min(LED_COUNT - 1, lo + 1), f = pos - lo;
      colors.push(src.colors[Math.round(pos)]);
      const a = Number(src.thresholds[lo]), b = Number(src.thresholds[hi]);
      thresholds.push(Math.round((a + (b - a) * f) * 10) / 10);
    }
    return { colors, thresholds };
  }

  /** Which of a device's n lights stand for editor light `sel` (0..9). */
  const editorIndex = (k, n) => (n === LED_COUNT ? k : n <= 1 ? LED_COUNT - 1 : Math.round((k * (LED_COUNT - 1)) / (n - 1)));

  // Wheel screens stays "Coming" until main offers the dash (beta, or a
  // registered hardware dash); then the card opens the dash page instead.
  const COMING = [
    { id: 'screens', category: 'screens', icon: 'monitor', name: 'Wheel screens', line: 'Dash pages on wheels with a display, from the same widgets as the overlays.' },
  ];
  const SCREENS_LINE = 'A full-screen dash for a 1920 × 720 screen on your rig.';
  const CATEGORIES = [
    { id: 'all', label: 'All' }, { id: 'lights', label: 'Lights' }, { id: 'haptics', label: 'Haptics' },
    { id: 'pedals', label: 'Pedals' }, { id: 'screens', label: 'Screens' },
  ];

  /** One card per light device: connected (or trying), or a supported device switched off. */
  function deviceCards(state) {
    const s = state || {};
    const conns = Array.isArray(s.connections) ? s.connections : [];
    const devs = Array.isArray(s.devices) ? s.devices : [];
    const out = [];
    const seen = new Set();
    const make = (c, d) => {
      const driver = (c && c.driver) || d.driver || (d.vid === '346e' ? 'moza' : d.vid === '0eb7' ? 'fanatec' : '');
      const moza = driver === 'moza';
      const fanatec = driver === 'fanatec';
      const wheel = moza || fanatec;
      const ledCount = (c && c.ledCount) || (moza ? LED_COUNT : 0);
      const name = moza ? 'MOZA wheel' : (c && c.name) || (fanatec ? 'Fanatec wheel' : d.name) || 'Light bar';
      const view = deviceView(s, c ? c.port : d.port, { c, d, name });
      const kind = wheel ? 'Rev lights' : 'SimHub-compatible light bar';
      const port = (c && c.port) || d.port;
      const onBase = moza && d.name ? `on ${d.name.replace(/^MOZA\s+/i, '')}` : fanatec && d.name ? `on ${d.name.replace(/^Fanatec\s+/i, '')}` : '';
      const where = [onBase, fanatec ? 'USB' : port].filter(Boolean).join(', ');
      return {
        port, driver, name, ledCount, shape: wheel ? 'round' : 'strip',
        state: c ? c.state : 'idle', chip: view.chip,
        line: [kind, ledCount ? `${ledCount} lights` : '', where].filter(Boolean).join(' · '),
        now: view.line,
      };
    };
    for (const c of conns) {
      if (!c || !c.port) continue;
      seen.add(c.port);
      out.push(make(c, devs.find((x) => x.port === c.port) || {}));
    }
    for (const d of devs) if (d && d.support === 'supported' && d.port && !seen.has(d.port)) out.push(make(null, d));
    return out;
  }

  /** statusView for one device, by port. */
  function deviceView(state, port, known) {
    const s = state || {};
    const conns = Array.isArray(s.connections) ? s.connections : [];
    const c = (known && known.c) || conns.find((x) => x && x.port === port) || null;
    const d = (known && known.d) || (Array.isArray(s.devices) ? s.devices : []).find((x) => x && x.port === port) || {};
    const name = (known && known.name) || (c && c.name) || d.name || 'Your device';
    return statusView({
      ...s,
      connection: c ? { ...c, name } : { state: 'idle', detail: '', port, name },
      connections: c && c.state === 'connected' ? [{ ...c, name }] : [],
      target: { name, port },
    });
  }

  /** The Device section's facts, as [label, value] pairs. */
  function deviceFacts(card, state) {
    if (!card) return [];
    const conns = Array.isArray(state && state.connections) ? state.connections : [];
    const c = conns.find((x) => x && x.port === card.port) || {};
    const fanatec = card.driver === 'fanatec';
    const facts = [['Port', fanatec ? 'USB (through the base)' : card.port || '—'], ['Lights', card.ledCount ? String(card.ledCount) : 'not known yet']];
    facts.push(['Talks through', card.driver === 'moza' ? 'the MOZA base (Pit House closed)' : card.driver === 'simhub' ? 'SimHub firmware (SimHub closed)' : fanatec ? 'the Fanatec base (new: not tried on every rim yet)' : '—']);
    if (c.detail) facts.push(['Last word', c.detail]);
    return facts;
  }

  /**
   * Bass shakers: the gallery card and the page's status, from the shaker
   * service's state (electron/peripherals/shakerService.js status()).
   *   chip  { text, tone }   card pill and page chip
   *   line  card line
   *   banner                 page banner ('' = none)
   *   caption                under the live meters
   */
  const WHY = {
    'no telemetry': 'Waiting for the game. Start the app’s feed and get in the car.',
    'not at the wheel': 'Quiet in the menus and garage. Effects play when you’re in the car.',
    replay: 'Quiet during replays.',
    'in the pits': 'Quiet in the pit lane (you can change that below).',
  };
  /**
   * The words that differ between the two haptic rigs' pages (one page in
   * index.html, #pr-fx-page, filled from here).
   */
  const RIG_TEXT = {
    shakers: {
      name: 'Bass shakers', icon: 'audio-waveform', category: 'haptics',
      desc: 'Every effect is one thing the car is doing, turned into something you feel. Pick the ones you like, set how strong, and press Feel it to try one.',
      power: 'Shakers on', live: 'Live: what the shakers are getting now',
      output: 'Sound output (your shaker amp)',
      hint: 'Pick the sound card your amplifier is plugged into, not your speakers or headset. Apex never plays shaker effects on the Windows default.',
      layout: 'Shakers',
      layouts: [['both', 'One shaker, or both play everything'], ['split', 'Left and right of the seat (kerbs on their side)']],
      blurb: 'Gear shifts, kerbs, ABS and impacts you feel through the seat.',
      pickBanner: 'Pick the sound output your shaker amplifier is plugged into.',
      off: 'Shakers are off. Feel it still plays an effect, so you can set them up first.',
    },
    pedals: {
      name: 'Pedal haptics', icon: 'move-vertical', category: 'pedals',
      desc: 'A small shaker on each pedal, driven from the car: the brake pulses when ABS works and judders when the fronts lock, the throttle buzzes when traction control cuts in. Press Feel it to try one.',
      power: 'Pedal haptics on', live: 'Live: what the pedals are getting now',
      output: 'Sound output (your pedal shakers’ amp)',
      hint: 'Pick the sound card your pedal amplifier is plugged into, not your speakers or headset. Apex never plays pedal effects on the Windows default.',
      layout: 'Pedals',
      layouts: [['split', 'Brake on the left channel, throttle on the right'], ['both', 'One shaker: everything on both channels']],
      blurb: 'ABS, lock-up, traction control and wheelspin in your feet.',
      pickBanner: 'Pick the sound output your pedal shakers’ amplifier is plugged into.',
      off: 'Pedal haptics are off. Feel it still plays an effect, so you can set them up first.',
    },
  };

  /**
   * A haptic rig's gallery card and page status, from its service's state
   * (electron/peripherals/shakerService.js status()).
   *   chip  { text, tone }   card pill and page chip
   *   line  card line
   *   banner                 page banner ('' = none)
   *   caption                under the live meters
   */
  function hapticView(sh, rig) {
    const T = RIG_TEXT[rig] || RIG_TEXT.shakers;
    const s = sh && sh.settings;
    if (!sh || !s) return { chip: { text: 'Off', tone: 'muted' }, line: T.blurb, banner: '', caption: '', on: false };
    const outputName = sh.output ? sh.output.label : '';
    const synth = sh.synth || {};
    let chip, banner = '', caption = '';
    if (!s.enabled) chip = { text: 'Off', tone: 'muted' };
    else if (!sh.output) {
      chip = { text: 'Pick an output', tone: 'warn' };
      banner = s.deviceId || s.deviceLabel
        ? `The sound output you picked${s.deviceLabel ? ` (${s.deviceLabel})` : ''} isn’t plugged in. Plug it back in, or pick another below.`
        : T.pickBanner;
    } else if (synth.state === 'error') { chip = { text: 'Can’t play', tone: 'bad' }; banner = synth.detail || 'Couldn’t open that sound output.'; }
    else if (sh.live) chip = { text: 'Playing', tone: 'ok' };
    else chip = { text: 'Ready', tone: 'ok' };
    if (s.enabled && sh.output) caption = sh.live ? `Playing on ${outputName}.` : (WHY[sh.why] || 'Waiting for the game.');
    else if (!s.enabled) caption = T.off;
    const on = Object.values(s.effects || {}).filter((e) => e && e.on).length;
    const line = s.enabled
      ? (sh.output ? `${on} effects · on ${outputName}` : 'Pick the sound output your amp is on')
      : T.blurb;
    return { chip, line, banner, caption, on: s.enabled };
  }
  const shakerView = (sh) => hapticView(sh, 'shakers');
  const pedalView = (sh) => hapticView(sh, 'pedals');

  /**
   * Motorised and haptic pedals found on USB, named on the pedals page so the
   * driver knows Apex saw them and what drives them. Apex sends them nothing:
   * each maker's own app runs their motors, and there's no confirmed set of
   * commands to send a force device. Matched by name (the makers' USB ids
   * for pedals aren't published), so a pedal can go unnamed; that's fine.
   */
  function pedalHardware(devices) {
    const out = [];
    for (const d of Array.isArray(devices) ? devices : []) {
      if (!d) continue;
      const n = d.name || '';
      let note = '';
      if (/booster/i.test(n)) note = 'MOZA mBooster: its motor effects come from Pit House. Leave them on there; Apex can’t drive it yet.';
      else if (/active ?pedal/i.test(n) || (d.vid === '16d0' && /pedal/i.test(n))) note = 'Simucube ActivePedal: effects come from Simucube Tuner. Apex will use Simucube’s API once it’s out of alpha.';
      else if (/p-?hpr|haptic/i.test(n)) {
        note = d.vid === '346e' ? 'MOZA pedal haptics (PHF): driven by Pit House. Apex can’t drive them yet.'
          : /simagic|hpr/i.test(n) ? 'Simagic haptic pedal (P-HPR): driven by SimPro Manager. Apex can’t drive it yet.'
            : 'Its own app drives it. Apex can’t drive it yet.';
      } else if (d.vid === '0eb7' && /pedals? v3/i.test(n)) note = 'Fanatec ClubSport V3: its rumble motors are driven by the Fanatec driver. Apex can’t drive them yet.';
      if (note) out.push({ name: n, note });
    }
    return out;
  }

  function telemetryText(state) {
    return state && state.telemetry ? 'Telemetry live' : 'No telemetry';
  }

  return {
    LED_COUNT, REASONS, statusView, litMask, groupDevices, devicesText, SUPPORT_TEXT, SUPPORT_TONE,
    fitBar, editorIndex, deviceCards, deviceView, deviceFacts, telemetryText, COMING, SCREENS_LINE, CATEGORIES, shakerView,
    pedalView, hapticView, RIG_TEXT, pedalHardware,
  };
});
