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
        unavailable: 'Peripherals is a beta feature. Switch Updates to the beta channel in Settings to try it.',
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
        return {
          unavailable: '',
          chip: { text: simhub ? 'SimHub open' : 'Pit House open', tone: 'warn' },
          line: `${conn.name || target.name} found, but another app has it.`,
          banner: simhub
            ? 'SimHub is holding the light bar. Fully quit SimHub (right-click its icon by the clock, then Exit) and Apex takes over the lights within a few seconds.'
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
          line: conn.detail === 'no reply from the wheel' ? `${target.name} didn’t answer. Is a wheel fitted? Retrying…` : `${target.name} found. Connecting shortly…`,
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

  return { LED_COUNT, REASONS, statusView, litMask, groupDevices, devicesText, SUPPORT_TEXT, SUPPORT_TONE };
});
