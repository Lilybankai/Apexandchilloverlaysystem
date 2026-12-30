/** A made-up PC for the demo: takes a press, changes its own pretend pit menu, and says what it now reads. Pure. */
import type { Sim } from './actions.ts';
import type { Reading } from './link.ts';

const LMU_ROWS = ['Traction control', 'TC slip', 'ABS', 'Brake bias', 'Motor map'];
const IR_ROWS = ['Fuel', 'Tyres', 'Tear-off', 'Fast repair'];
const COMPOUND = { lmu: ['No change', 'Medium', 'Wet'], iracing: ['Dry', 'Wet'] };
const OVERLAY = ['Showing', 'Hidden', 'Editing'];
const TYRE_READ = ['Temperature', 'Surface', 'Tread', 'Map'];
export type PcState = {
  requested: boolean; tyre: number; energy: number; ratio: number;
  fuel: number; tyres: boolean; compound: number; repair: boolean; tearoff: boolean; kpa: number;
  row: number; aids: number[]; overlay: number; mouse: boolean; tyreRead: number; percent: boolean; background: number; panel: boolean;
};
export const START: PcState = {
  requested: false, tyre: 1, energy: 62, ratio: 100, fuel: 38, tyres: false, compound: 0, repair: false, tearoff: true, kpa: 152,
  row: 0, aids: [5, 3, 4, 28, 6], overlay: 0, mouse: false, tyreRead: 0, percent: false, background: 70, panel: false,
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const turn = (v: number, n: number, d = 1) => (v + d + n) % n;

export function run(s: PcState, id: string, dir: 1 | -1, sim: Sim): { state: PcState; error?: string } {
  const to = (change: Partial<PcState>) => ({ state: { ...s, ...change } });
  const rows = sim === 'lmu' ? LMU_ROWS.length : IR_ROWS.length;
  const cleared = { tyre: 0, energy: 0 };
  switch (id) {
    case 'pit.request': return to({ requested: !s.requested });
    case 'pit.tyreCompound': return to({ tyre: clamp(s.tyre + dir, 0, COMPOUND.lmu.length - 1) });
    case 'pit.virtualEnergy': return to({ energy: clamp(s.energy + dir, 0, 100) });
    case 'pit.fuelRatio': return to({ ratio: clamp(s.ratio + dir, 50, 120) });
    case 'pit.fuelFull': return to({ energy: 100 });
    case 'pit.clearService': return to(cleared);
    case 'pit.serveStopGo': return to({ ...cleared, requested: true });
    case 'irpit.fuelToFinish': return to({ fuel: 57 });
    case 'irpit.tyresAll': return to({ tyres: true });
    case 'irpit.tyresNone': return to({ tyres: false });
    case 'irpit.fuel': return to({ fuel: clamp(s.fuel + dir, 0, 100) });
    case 'irpit.compound': return to({ compound: turn(s.compound, 2, dir) });
    case 'irpit.pressure.all': return to({ kpa: s.kpa + dir * 7, tyres: true });
    case 'irpit.fastRepair': return to({ repair: !s.repair });
    case 'irpit.tearoff': return to({ tearoff: !s.tearoff });
    case 'irpit.clear': return to({ fuel: 0, tyres: false, repair: false, tearoff: false });
    case 'companion.confirmPit': return { state: s, error: 'No pit call is waiting' };
    case 'pit.rowUp': return to({ row: turn(s.row, rows, -1) });
    case 'pit.rowDown': return to({ row: turn(s.row, rows) });
    case 'pit.valueInc': case 'pit.valueDec': {
      const d = id === 'pit.valueInc' ? 1 : -1;
      if (sim === 'lmu') return to({ aids: s.aids.map((v, i) => (i === s.row ? clamp(v + d, 0, 60) : v)) });
      return to([{ fuel: clamp(s.fuel + d, 0, 100) }, { tyres: d > 0 }, { tearoff: d > 0 }, { repair: d > 0 }][s.row]!);
    }
    case 'overlay.show': return to({ overlay: 0 });
    case 'overlay.hide': return to({ overlay: 1 });
    case 'overlay.toggle': return to({ overlay: turn(s.overlay, 3) });
    case 'overlay.interact': return to({ mouse: !s.mouse });
    case 'overlay.background': return to({ background: clamp(s.background + dir * 5, 0, 100) });
    case 'widget.tyres.mode': return to({ tyreRead: turn(s.tyreRead, 4) });
    case 'dash.infoToggle': return to({ percent: !s.percent });
    case 'irpit.toggle': case 'r3epit.toggle': return to({ panel: !s.panel });
    default: return { state: s };
  }
}

/** What a button shows between presses. Only what the PC says, never what the phone hoped. */
export function reading(s: PcState, id: string, sim: Sim): Reading {
  const irRow = [`${s.fuel} L`, s.tyres ? 'All four' : 'Keep', s.tearoff ? 'Yes' : 'No', s.repair ? 'Yes' : 'No'];
  switch (id) {
    case 'pit.request': return { on: s.requested, value: s.requested ? 'Requested' : undefined };
    case 'pit.tyreCompound': return { value: COMPOUND.lmu[s.tyre] };
    case 'pit.virtualEnergy': return { value: `${s.energy}%` };
    case 'pit.fuelRatio': return { value: (s.ratio / 100).toFixed(2) };
    case 'irpit.tyresAll': return { on: s.tyres };
    case 'irpit.tyresNone': return { on: !s.tyres };
    case 'irpit.fuel': return { value: `${s.fuel} L` };
    case 'irpit.compound': return { value: COMPOUND.iracing[s.compound] };
    case 'irpit.pressure.all': return { value: `${s.kpa} kPa` };
    case 'irpit.fastRepair': return { on: s.repair };
    case 'irpit.tearoff': return { on: s.tearoff };
    case 'pit.rowUp': case 'pit.rowDown': return { value: (sim === 'lmu' ? LMU_ROWS : IR_ROWS)[s.row] };
    case 'pit.valueInc': case 'pit.valueDec': return { value: sim === 'lmu' ? String(s.aids[s.row]) : irRow[s.row] };
    case 'overlay.show': return { on: s.overlay !== 1 };
    case 'overlay.hide': return { on: s.overlay === 1 };
    case 'overlay.toggle': return { on: s.overlay !== 1, value: OVERLAY[s.overlay] };
    case 'overlay.interact': return { on: s.mouse };
    case 'overlay.background': return { value: `${s.background}%` };
    case 'widget.tyres.mode': return { value: TYRE_READ[s.tyreRead] };
    case 'dash.infoToggle': return { value: s.percent ? '% left' : 'Laps left' };
    case 'irpit.toggle': case 'r3epit.toggle': return { on: s.panel };
    default: return {};
  }
}
