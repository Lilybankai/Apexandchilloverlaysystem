/**
 * electron/board-state.js — what a phone's button board may press, and what its
 * buttons read. Pure, so scripts/test-board-link.js can check it.
 *
 * The list is the board's own (mobile/src/features/board/actions.ts) and a test
 * holds the two together: an action added to actions.js is not on a phone until
 * somebody puts it on both.
 */

'use strict';

const ENGINEER_CALLS = ['gapAhead', 'gapBehind', 'fuel', 'lapsLeft', 'tyres', 'damage', 'flags', 'position', 'lastLap', 'bestLap', 'sectors', 'trackLimits'];
const BOARD_ACTIONS = new Set([
  'pit.request', 'pit.tyreCompound', 'pit.virtualEnergy', 'pit.fuelRatio', 'pit.fuelFull', 'pit.clearService', 'pit.serveStopGo',
  'irpit.fuelToFinish', 'irpit.tyresAll', 'irpit.tyresNone', 'irpit.fuel', 'irpit.compound', 'irpit.pressure.all', 'irpit.fastRepair', 'irpit.tearoff', 'irpit.clear',
  'companion.confirmPit',
  'pit.rowUp', 'pit.rowDown', 'pit.valueDec', 'pit.valueInc', 'mfd.screenNext', 'mfd.screenPrev',
  'overlay.toggle', 'overlay.show', 'overlay.hide', 'overlay.refresh', 'widget.tyres.mode', 'dash.infoToggle', 'overlay.background', 'overlay.interact', 'overlay.resetLayout',
  'irpit.toggle', 'r3epit.toggle', 'vr.mfd',
  'engineer.ask', ...ENGINEER_CALLS.map((c) => `engineer.call.${c}`),
  'wheel.rescan',
]);

const known = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const round1 = (n) => Math.round(n * 10) / 10;
/** "VIRTUAL ENERGY:" → "Virtual energy"; "FL TIRE:" → "FL tire". */
function rowName(raw) {
  const s = String(raw || '').replace(/:\s*$/, '').trim().toLowerCase();
  return s.replace(/^(fl|fr|rl|rr|lf|rf|lr|tc|abs)\b/, (m) => m.toUpperCase()).replace(/^[a-z]/, (m) => m.toUpperCase()).slice(0, 24);
}

/**
 * @param {object} o
 * @param {object|null} o.frame   the live frame, or null (demo and stopped count as none)
 * @param {boolean} o.onTrack
 * @param {string} o.sim
 * @param {{ enabled, editing, interacting, running }} o.layer
 * @param {{ tyres, dashPct, background, irpit, r3epit }} o.view   from settings
 * @param {{ name, text }|null} o.cursor   LMU's pit cursor
 * @param {string} o.irRow                 iRacing's
 */
function readings(o) {
  const { frame, sim, layer, view } = o;
  const r = {};
  const put = (id, value, on) => {
    const x = {};
    if (value !== undefined && value !== null && value !== '') x.value = String(value).slice(0, 24);
    if (typeof on === 'boolean') x.on = on;
    if (Object.keys(x).length) r[id] = x;
  };
  const showing = layer.running && layer.enabled;
  put('overlay.toggle', layer.editing ? 'Editing' : showing ? 'Showing' : 'Hidden', showing);
  put('overlay.show', undefined, showing);
  put('overlay.hide', undefined, !showing);
  put('overlay.interact', undefined, layer.interacting === true);
  if (known(view.background)) put('overlay.background', `${Math.round(view.background)}%`);
  put('widget.tyres.mode', { auto: 'Auto', temp: 'Temperature', surface: 'Surface', tread: 'Tread', map: 'Map' }[view.tyres] || 'Auto');
  put('dash.infoToggle', view.dashPct ? '% left' : 'Laps left');
  if (sim === 'iracing') put('irpit.toggle', undefined, view.irpit === 'always');
  if (sim === 'r3e') put('r3epit.toggle', undefined, view.r3epit === 'always');
  if (!frame) return r;

  if (sim === 'lmu') {
    const pit = frame.player && frame.player.pit;
    if (pit && pit.phase) put('pit.request', pit.phase === 'request' ? 'Requested' : undefined, pit.phase === 'request');
    const mfd = frame.mfd;
    if (mfd) {
      if (mfd.tyres) put('pit.tyreCompound', mfd.tyres.currentText);
      // "58% 19 laps": the first part is the setting, the rest is LMU's own sum.
      const row = (name) => { const x = (mfd.pit || []).find((p) => p.name === name); return x && String(x.currentText || '').trim(); };
      const ve = row('VIRTUAL ENERGY:');
      if (ve) { const m = /^\d+(?:\.\d+)?\s*%/.exec(ve); put('pit.virtualEnergy', m ? m[0].replace(/\s/g, '') : ve); }
      put('pit.fuelRatio', row('FUEL RATIO:'));
      if (o.cursor && o.cursor.name) {
        for (const id of ['pit.rowUp', 'pit.rowDown']) put(id, rowName(o.cursor.name));
        for (const id of ['pit.valueInc', 'pit.valueDec']) put(id, o.cursor.text);
      }
    }
  }
  const s = sim === 'iracing' && frame.player ? frame.player.pitService : null;
  if (s) {
    const on = (id) => !!(s.items || []).find((i) => i.id === id && i.state !== 'off');
    const corners = ['lf', 'rf', 'lr', 'rr'].filter(on).length;
    put('irpit.fuel', known(s.fuelAddL) ? `${Math.round(s.fuelAddL)} L` : 'None');
    put('irpit.tyresAll', corners && corners < 4 ? `${corners} of 4` : undefined, corners === 4);
    put('irpit.tyresNone', undefined, corners === 0);
    put('irpit.fastRepair', undefined, on('fastRepair'));
    put('irpit.tearoff', undefined, on('tearoff'));
    put('irpit.compound', (s.compounds || [])[s.compoundIdx] || s.compound);
    const kpa = (s.pressuresKpa || []).filter((v) => known(v) && v > 0);
    if (kpa.length) put('irpit.pressure.all', kpa.every((v) => Math.round(v) === Math.round(kpa[0])) ? `${Math.round(kpa[0])} kPa` : 'Mixed');
    if (o.irRow) for (const id of ['pit.rowUp', 'pit.rowDown']) put(id, o.irRow);
  }
  return r;
}

/** The strip along the top of the board. Null off track: there is no race to report. */
function strip(frame, onTrack) {
  if (!frame || !onTrack) return null;
  const s = frame.session || {}, p = frame.player || {}, f = frame.fuel || {};
  const mine = (frame.standings || []).find((x) => x && x.isPlayer) || {};
  const tank = known(f.lapsRemaining) ? f.lapsRemaining : null;
  const energy = known(f.virtualEnergyLapsRemaining) ? f.virtualEnergyLapsRemaining : null;
  const laps = tank === null ? energy : energy === null ? tank : Math.min(tank, energy);
  const race = s.type === 'race';
  const enough = known(s.lapsRemaining) && laps !== null && laps >= s.lapsRemaining;
  const d = p.damage;
  const words = [];
  if (d) {
    const aero = d.aero;
    const hurt = (v) => (known(v) ? v > 0.04 : v && typeof v === 'object' && Object.values(v).some((x) => known(x) && x > 0.04));
    if (hurt(aero)) words.push('Bodywork');
    if ((d.suspension || []).some((x) => known(x) && x > 0.04)) words.push('Suspension');
    if (known(d.partsDetached) && d.partsDetached > 0) words.push('Parts missing');
  }
  const blue = (p.flags && p.flags.blue) || s.flag === 'blue' || (frame.r3e && frame.r3e.raceControl && frame.r3e.raceControl.blue);
  const sector = (s.sectorFlags || []).findIndex((x) => x === 'yellow' || x === 'doubleYellow');
  const yellow = sector >= 0 || s.flag === 'yellow' || s.flag === 'doubleYellow' || (p.flags && (p.flags.localYellow || p.flags.caution));
  return {
    lap: known(s.currentLap) ? s.currentLap : null,
    fuelLaps: laps === null ? null : round1(laps),
    gapAhead: known(mine.gapToAheadSec) && mine.gapToAheadSec > 0 ? round1(mine.gapToAheadSec) : null,
    pit: race && laps !== null && laps < 4 && !enough ? { inLaps: Math.max(0, Math.floor(laps)) } : null,
    damage: d && d.hasDamage && known(d.repairSeconds) && d.repairSeconds >= 1
      ? { repairSec: Math.round(d.repairSeconds), words: words.join(', ') || 'Damage' } : null,
    flag: yellow ? { kind: 'yellow', words: 'Yellow flag', detail: sector >= 0 ? `Sector ${sector + 1}` : 'Take care' }
      : blue ? { kind: 'blue', words: 'Blue flag', detail: 'Faster car behind' } : null,
  };
}

/** A failure in few enough words for a button. */
function sayWhy(error) {
  const e = String(error || '');
  if (/not focused/i.test(e)) return 'Put the game in front';
  if (/not bound to a/i.test(e)) return `${/service cleared/i.test(e) ? 'Stop cleared, but set' : 'Set'} a keyboard key for Pit Request in LMU`;
  if (/keyboard scheme/i.test(e)) return 'LMU has its keyboard controls off';
  if (/pit menu unavailable|not in a session/i.test(e)) return 'No pit menu yet. Get in the car';
  if (/not in an iRacing car/i.test(e)) return 'Get in the car first';
  if (/pit commands are off/i.test(e)) return 'Turn on iRacing pit commands on your PC';
  if (/too many pit commands/i.test(e)) return 'Too fast. Press again';
  if (/no pit call/i.test(e)) return 'No pit call is waiting';
  if (/not-lmu/.test(e)) return 'Not for this game';
  if (/injection unavailable|unknown key/i.test(e)) return 'Your PC could not press the key';
  if (/screens style/i.test(e)) return 'The MFD is not in its Screens style';
  const s = e.split(/ — |\. /)[0].trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

module.exports = { BOARD_ACTIONS, readings, strip, sayWhy, rowName };
