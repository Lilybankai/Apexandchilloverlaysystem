/**
 * What a board button may do. Every id is an action the desktop already has (electron/actions.js);
 * tests/board.test.ts holds this list to that registry. Nothing else can be put on a button.
 */
export type Sim = 'lmu' | 'iracing' | 'r3e';
export type Group = 'Pit stop' | 'Pit menu and driving aids' | 'Overlays' | 'Radio' | 'Other';
export type Action = {
  id: string;
  /** On the button: two short lines at most. */
  label: string;
  /** In the list, when the button's own words need help. */
  about?: string;
  icon: keyof typeof ICONS;
  group: Group;
  /** A step has a minus and a plus side, so its button is always wide. */
  step?: true;
  sims?: Sim[];
  /** Costly if pressed by accident: starts as hold to press. */
  hold?: true;
  /** The PC does this with a key press, which only lands while the game is in front. */
  needsGame?: true;
};

export const ICONS = {
  garage: 'M3 21V8l9-5 9 5v13M7 21v-8h10v8',
  tyre: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  noTyre: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8',
  fuel: 'M5 21V4h9v17M3 21h13M5 11h9M14 8l4 3v7a2 2 0 0 0 3 0V9l-3-3',
  bolt: 'M13 2 5 14h6l-1 8 8-12h-6z',
  finish: 'M5 21V4M5 4h14v9H5M12 4v9M5 8.5h14',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  stop: 'M8 3h8l5 5v8l-5 5H8l-5-5V8zM8 12h8',
  up: 'M12 20V5M5 12l7-7 7 7',
  down: 'M12 4v15M5 12l7 7 7-7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM4 4l16 16',
  refresh: 'M20 11a8 8 0 0 0-14-4L3 10M3 4v6h6M4 13a8 8 0 0 0 14 4l3-3M21 20v-6h-6',
  pointer: 'M5 3l14 8-6 2-3 6z',
  layout: 'M3 4h8v7H3zM14 4h7v4h-7zM14 11h7v9h-7zM3 14h8v6H3z',
  drop: 'M12 3s7 7 7 11a7 7 0 0 1-14 0c0-4 7-11 7-11z',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zM6 11a6 6 0 0 0 12 0M12 17v4M8 21h8',
  ahead: 'M5 4h14M12 21V8M6 14l6-6 6 6',
  behind: 'M5 20h14M12 3v13M6 10l6 6 6-6',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l4 2',
  place: 'M7 4h10v5a5 5 0 0 1-10 0zM12 14v6M8 20h8M7 5H4c0 4 1 5 3 5M17 5h3c0 4-1 5-3 5',
  repair: 'M14.5 6.5 18 3a5 5 0 0 0-6.5 6.5L3 18l3 3 8.5-8.5A5 5 0 0 0 21 6l-3.5 3.5z',
  flag: 'M5 21V4M5 4h13l-3 4 3 4H5',
  gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5',
  visor: 'M3 9c5-3 13-3 18 0v6c-5 3-13 3-18 0zM15 8l-3 9',
  pages: 'M3 5h13v11H3zM8 19h13V9',
  headset: 'M3 7h18v10h-6l-3-3-3 3H3z',
  wheel: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 10h17M12 10v11',
  check: 'm5 12 5 5 9-10',
  cross: 'M5 5l14 14M19 5 5 19',
} as const;

const LMU: Sim[] = ['lmu'], IR: Sim[] = ['iracing'], CURSOR: Sim[] = ['lmu', 'iracing'];
export const ACTIONS: Action[] = [
  { id: 'pit.request', label: 'Request pit', about: 'Press again to cancel', icon: 'garage', group: 'Pit stop', sims: LMU, needsGame: true },
  { id: 'pit.tyreCompound', label: 'Tyres, all four', icon: 'tyre', group: 'Pit stop', step: true, sims: LMU },
  { id: 'pit.virtualEnergy', label: 'Energy', icon: 'bolt', group: 'Pit stop', step: true, sims: LMU },
  { id: 'pit.fuelRatio', label: 'Fuel ratio', icon: 'fuel', group: 'Pit stop', step: true, sims: LMU },
  { id: 'pit.fuelFull', label: 'Fill up', about: 'Energy and fuel to full', icon: 'fuel', group: 'Pit stop', sims: LMU },
  { id: 'pit.clearService', label: 'Clear the stop', about: 'No tyres, no fuel, no repair, no driver change', icon: 'bin', group: 'Pit stop', sims: LMU, hold: true },
  { id: 'pit.serveStopGo', label: 'Serve stop/go', about: 'Clears the stop, then requests it', icon: 'stop', group: 'Pit stop', sims: LMU, hold: true, needsGame: true },
  { id: 'irpit.fuelToFinish', label: 'Fuel to finish', icon: 'finish', group: 'Pit stop', sims: IR },
  { id: 'irpit.tyresAll', label: 'Change all tyres', icon: 'tyre', group: 'Pit stop', sims: IR },
  { id: 'irpit.tyresNone', label: 'Keep tyres', icon: 'noTyre', group: 'Pit stop', sims: IR },
  { id: 'irpit.fuel', label: 'Fuel to add', icon: 'fuel', group: 'Pit stop', step: true, sims: IR },
  { id: 'irpit.compound', label: 'Tyre compound', icon: 'tyre', group: 'Pit stop', step: true, sims: IR },
  { id: 'irpit.pressure.all', label: 'Tyre pressures', icon: 'gauge', group: 'Pit stop', step: true, sims: IR },
  { id: 'irpit.fastRepair', label: 'Fast repair', icon: 'repair', group: 'Pit stop', sims: IR },
  { id: 'irpit.tearoff', label: 'Tear-off', icon: 'visor', group: 'Pit stop', sims: IR },
  { id: 'irpit.clear', label: 'Clear the stop', icon: 'bin', group: 'Pit stop', sims: IR, hold: true },
  { id: 'companion.confirmPit', label: 'Confirm pit call', about: 'Answers a call from your team', icon: 'check', group: 'Pit stop' },

  { id: 'pit.rowUp', label: 'Row up', icon: 'up', group: 'Pit menu and driving aids', sims: CURSOR },
  { id: 'pit.rowDown', label: 'Row down', icon: 'down', group: 'Pit menu and driving aids', sims: CURSOR },
  { id: 'pit.valueDec', label: 'Less', about: 'Lowers the chosen row', icon: 'minus', group: 'Pit menu and driving aids', sims: CURSOR },
  { id: 'pit.valueInc', label: 'More', about: 'Raises the chosen row', icon: 'plus', group: 'Pit menu and driving aids', sims: CURSOR },
  { id: 'mfd.screenNext', label: 'Next MFD page', icon: 'pages', group: 'Pit menu and driving aids', sims: LMU },
  { id: 'mfd.screenPrev', label: 'Last MFD page', icon: 'pages', group: 'Pit menu and driving aids', sims: LMU },

  { id: 'overlay.show', label: 'Show overlays', icon: 'eye', group: 'Overlays' },
  { id: 'overlay.hide', label: 'Hide overlays', icon: 'eyeOff', group: 'Overlays' },
  { id: 'overlay.toggle', label: 'Show, hide, edit', about: 'Each press moves on to the next of the three', icon: 'eye', group: 'Overlays' },
  { id: 'overlay.refresh', label: 'Refresh overlays', icon: 'refresh', group: 'Overlays' },
  { id: 'widget.tyres.mode', label: 'Tyre readout', icon: 'tyre', group: 'Overlays' },
  { id: 'dash.infoToggle', label: 'Dash readout', icon: 'gauge', group: 'Overlays' },
  { id: 'overlay.background', label: 'Background', icon: 'drop', group: 'Overlays', step: true },
  { id: 'overlay.interact', label: 'Use the mouse', about: 'Lets you click the overlays', icon: 'pointer', group: 'Overlays' },
  { id: 'overlay.resetLayout', label: 'Reset layout', about: 'Puts every overlay back where it started', icon: 'layout', group: 'Overlays', hold: true },
  { id: 'irpit.toggle', label: 'Pit panel', icon: 'garage', group: 'Overlays', sims: IR },
  { id: 'r3epit.toggle', label: 'Pit panel', icon: 'garage', group: 'Overlays', sims: ['r3e'] },
  { id: 'vr.mfd', label: 'MFD in headset', icon: 'headset', group: 'Overlays', sims: LMU },

  { id: 'engineer.ask', label: 'Ask the engineer', about: 'Speak into the microphone on your PC', icon: 'mic', group: 'Radio' },
  { id: 'engineer.call.gapAhead', label: 'Gap ahead', icon: 'ahead', group: 'Radio' },
  { id: 'engineer.call.gapBehind', label: 'Gap behind', icon: 'behind', group: 'Radio' },
  { id: 'engineer.call.fuel', label: 'Fuel', icon: 'fuel', group: 'Radio' },
  { id: 'engineer.call.lapsLeft', label: 'Laps left', icon: 'clock', group: 'Radio' },
  { id: 'engineer.call.tyres', label: 'Tyres', icon: 'tyre', group: 'Radio' },
  { id: 'engineer.call.damage', label: 'Damage', icon: 'repair', group: 'Radio' },
  { id: 'engineer.call.flags', label: 'Flags', icon: 'flag', group: 'Radio' },
  { id: 'engineer.call.position', label: 'Position', icon: 'place', group: 'Radio' },
  { id: 'engineer.call.lastLap', label: 'Last lap', icon: 'clock', group: 'Radio' },
  { id: 'engineer.call.bestLap', label: 'Best lap', icon: 'clock', group: 'Radio' },
  { id: 'engineer.call.sectors', label: 'Sectors', icon: 'clock', group: 'Radio', sims: ['lmu', 'r3e'] },
  { id: 'engineer.call.trackLimits', label: 'Track limits', icon: 'stop', group: 'Radio' },

  { id: 'wheel.rescan', label: 'Reconnect wheel', icon: 'wheel', group: 'Other' },
];
const byId = new Map(ACTIONS.map((a) => [a.id, a]));
export const actionFor = (id: string) => byId.get(id);
export const worksIn = (a: Action, sim: Sim) => !a.sims || a.sims.includes(sim);
