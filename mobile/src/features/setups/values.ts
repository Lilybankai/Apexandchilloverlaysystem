/**
 * Turns a shared setup into readable lines. The game's own setup file carries each value as
 * `Name=<step>//<what the garage shows>`; the stored numbers alone are steps, not units.
 * Names, groups and labels follow the desktop editor (svmMap.ts, setup-groups.js, setup-info.js).
 */
type Def = [key: string, label: string];
/** [tab, section, rows]. Keys are `SECTION.Name` in the file; corner values are `*.Name`. */
const LAYOUT: [string, string, Def[]][] = [
  ['Basics', 'Fuel and strategy', [['GENERAL.Fuel', 'Fuel load'], ['GENERAL.VirtualEnergy', 'Virtual energy'], ['GENERAL.FuelCapacity', 'Tank capacity'], ['GENERAL.NumPitstops', 'Planned pit stops']]],
  ['Basics', 'Driver aids', [['CONTROLS.TC', 'Traction control'], ['CONTROLS.TractionControlMap', 'TC map'], ['CONTROLS.TCSlipAngleMap', 'TC slip angle'], ['CONTROLS.TCPowerCutMap', 'TC power cut'], ['CONTROLS.ABS', 'ABS'], ['CONTROLS.AntilockBrakeSystemMap', 'ABS map']]],
  ['Basics', 'Steering', [['CONTROLS.SteerLock', 'Steering lock']]],
  ['Aero and chassis', 'Aero', [['FRONTWING.FW', 'Front aero'], ['REARWING.RW', 'Rear wing'], ['LEFTFENDER.FenderFlare', 'Fender flare (left)'], ['RIGHTFENDER.FenderFlare', 'Fender flare (right)']]],
  ['Aero and chassis', 'Weight', [['GENERAL.CGRear', 'Weight distribution'], ['GENERAL.CGRight', 'Lateral ballast'], ['GENERAL.CGHeight', 'Ballast height'], ['GENERAL.Wedge', 'Wedge']]],
  ['Aero and chassis', 'Chassis adjustments', Array.from({ length: 12 }, (_, i): Def => [`SUSPENSION.ChassisAdj${String(i).padStart(2, '0')}`, `Chassis adjustment ${i + 1}`])],
  ['Wheels and brakes', 'Tyres', [['*.Compound', 'Tyre compound'], ['*.Pressure', 'Tyre pressure'], ['*.SpringRubber', 'Starting rubber']]],
  ['Wheels and brakes', 'Alignment', [['*.Camber', 'Camber'], ['SUSPENSION.FrontToeIn', 'Front toe'], ['SUSPENSION.RearToeIn', 'Rear toe'], ['SUSPENSION.FrontToeOffset', 'Front toe offset'], ['SUSPENSION.RearToeOffset', 'Rear toe offset'], ['SUSPENSION.LeftCaster', 'Caster (left)'], ['SUSPENSION.RightCaster', 'Caster (right)']]],
  ['Wheels and brakes', 'Brakes', [['CONTROLS.BrakePressure', 'Brake pressure'], ['CONTROLS.RearBrake', 'Brake bias'], ['CONTROLS.BrakeMigration', 'Brake migration'], ['*.BrakeDisc', 'Brake disc'], ['*.BrakePad', 'Brake pad'], ['BODYAERO.BrakeDuct', 'Front brake ducts'], ['BODYAERO.BrakeDuctRear', 'Rear brake ducts'], ['CONTROLS.HandbrakePress', 'Handbrake pressure'], ['CONTROLS.HandfrontbrakePress', 'Hand front brake']]],
  ['Suspension', 'Springs', [['*.Spring', 'Spring rate'], ['*.TenderSpring', 'Tender spring'], ['*.TenderTravel', 'Tender travel']]],
  ['Suspension', 'Ride height and travel', [['*.RideHeight', 'Ride height'], ['*.Packer', 'Packers']]],
  ['Suspension', 'Anti-roll bars', [['SUSPENSION.FrontAntiSway', 'Front anti-roll bar'], ['SUSPENSION.RearAntiSway', 'Rear anti-roll bar']]],
  ['Suspension', 'Geometry', [['SUSPENSION.LeftTrackBar', 'Track bar (left)'], ['SUSPENSION.RightTrackBar', 'Track bar (right)'], ['SUSPENSION.FrontWheelTrack', 'Front track width'], ['SUSPENSION.RearWheelTrack', 'Rear track width']]],
  ['Dampers', 'Corner dampers', [['*.SlowBump', 'Slow bump'], ['*.FastBump', 'Fast bump'], ['*.SlowRebound', 'Slow rebound'], ['*.FastRebound', 'Fast rebound']]],
  ...(['Front', 'Rear'] as const).map((e): [string, string, Def[]] => ['Dampers', `Third element, ${e.toLowerCase()}`, [
    [`SUSPENSION.${e}3rdSpring`, 'Third spring'], [`SUSPENSION.${e}3rdPacker`, 'Third packers'], [`SUSPENSION.${e}3rdSlowBump`, 'Third slow bump'], [`SUSPENSION.${e}3rdFastBump`, 'Third fast bump'],
    [`SUSPENSION.${e}3rdSlowRebound`, 'Third slow rebound'], [`SUSPENSION.${e}3rdFastRebound`, 'Third fast rebound'], [`SUSPENSION.${e}3rdTenderSpring`, 'Third tender'], [`SUSPENSION.${e}3rdTenderTravel`, 'Third tender travel']]]),
  ['Powertrain', 'Engine', [['ENGINE.EngineMixture', 'Engine mixture'], ['ENGINE.RevLimit', 'Rev limiter'], ['ENGINE.EngineBoost', 'Boost'], ['ENGINE.EngineBrakingMap', 'Engine braking']]],
  ['Powertrain', 'Hybrid', [['ENGINE.ElectricMotorMap', 'Motor map'], ['ENGINE.RegenerationMap', 'Regeneration'], ['DRIVELINE.RearSplit', 'Torque split']]],
  ['Powertrain', 'Cooling', [['BODYAERO.WaterRadiator', 'Water radiator'], ['BODYAERO.OilRadiator', 'Oil radiator']]],
  ['Powertrain', 'Gearbox', [['DRIVELINE.RatioSet', 'Gear ratio set'], ['DRIVELINE.FinalDrive', 'Final drive'], ...Array.from({ length: 9 }, (_, i): Def => [`DRIVELINE.Gear${i + 1}`, `Gear ${i + 1}`])]],
  ['Powertrain', 'Differential', [['DRIVELINE.DiffPower', 'Power lock'], ['DRIVELINE.DiffCoast', 'Coast lock'], ['DRIVELINE.DiffPreload', 'Preload'], ['DRIVELINE.DiffPump', 'Pump'], ['DRIVELINE.FrontDiffPower', 'Front, power'], ['DRIVELINE.FrontDiffCoast', 'Front, coast'], ['DRIVELINE.FrontDiffPreload', 'Front, preload'], ['DRIVELINE.FrontDiffPump', 'Front, pump']]],
];
const CORNERS = [['FRONTLEFT', 'Front left'], ['FRONTRIGHT', 'Front right'], ['REARLEFT', 'Rear left'], ['REARRIGHT', 'Rear right']] as const;

type Cell = { step: number; text: string };
/** A line of a value: `at` is blank when the whole car shares it. */
export type Part = { at: string; text: string };
export type Row = { key: string; tab: string; section: string; label: string; parts: Part[]; steps: number[] };

/** The file is written in the uploader's units. Metric for everyone, so two setups can be compared. */
export function readable(raw: string): string {
  const conv = (re: RegExp, k: number, unit: string, dp: number) => (s: string) => s.replace(re, (_m, n: string) => `${Number((Number(n) * k).toFixed(dp))} ${unit}`);
  return [
    conv(/(-?\d+(?:\.\d+)?) ?lbf\/in\b/g, 0.175127, 'N/mm', 0), conv(/(-?\d+(?:\.\d+)?) ?in\b/g, 25.4, 'mm', 1),
    conv(/(-?\d+(?:\.\d+)?) ?psi\b/g, 6.89476, 'kPa', 0), conv(/(-?\d+(?:\.\d+)?) ?gal\b/g, 3.78541, 'L', 0),
    (s: string) => s.replace(/^\d+% (?=[A-Za-z])/, ''),
  ].reduce((s, f) => f(s), raw.trim());
}
const FIXED = /^(n\/a|non-adjustable)$/i;

export function parseFile(svm: string): Map<string, Cell> {
  const out = new Map<string, Cell>();
  let section = '';
  for (const raw of (svm ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const sec = /^\[([A-Z0-9]+)\]$/.exec(line);
    if (sec) { section = sec[1]!; continue; }
    const kv = /^([A-Za-z0-9]+)Setting=(-?\d+)(?:\/\/(.*))?$/.exec(line);
    if (kv && section) out.set(`${section}.${kv[1]}`, { step: Number(kv[2]), text: (kv[3] ?? '').trim() });
  }
  return out;
}
const cellText = (c: Cell) => (c.text ? readable(c.text) : `Step ${c.step}`);

export function readSetup(svm: string): Row[] {
  const cells = parseFile(svm);
  const rows: Row[] = [];
  for (const [tab, section, defs] of LAYOUT) for (const [key, label] of defs) {
    if (!key.startsWith('*')) {
      const c = cells.get(key);
      if (c && !FIXED.test(c.text)) rows.push({ key, tab, section, label, parts: [{ at: '', text: cellText(c) }], steps: [c.step] });
      continue;
    }
    const four = CORNERS.map(([s, at]) => ({ at, cell: cells.get(s + key.slice(1)) }));
    if (four.some((c) => !c.cell) || four.every((c) => FIXED.test(c.cell!.text))) continue;
    const t = four.map((c) => cellText(c.cell!));
    const parts = t.every((x) => x === t[0]) ? [{ at: '', text: t[0]! }]
      : t[0] === t[1] && t[2] === t[3] ? [{ at: 'Front', text: t[0]! }, { at: 'Rear', text: t[2]! }]
      : four.map((c, i) => ({ at: c.at, text: t[i]! }));
    rows.push({ key, tab, section, label, parts, steps: four.map((c) => c.cell!.step) });
  }
  return rows;
}
export function byTab(rows: Row[]): { tab: string; sections: { section: string; rows: Row[] }[] }[] {
  const tabs: { tab: string; sections: { section: string; rows: Row[] }[] }[] = [];
  for (const r of rows) {
    let t = tabs.find((x) => x.tab === r.tab); if (!t) tabs.push((t = { tab: r.tab, sections: [] }));
    let s = t.sections.find((x) => x.section === r.section); if (!s) t.sections.push((s = { section: r.section, rows: [] }));
    s.rows.push(r);
  }
  return tabs;
}
export type Diff = { key: string; section: string; label: string; a: Part[] | null; b: Part[] | null };
/** Same car only: a step means the same thing in both files, whatever units each was saved in. */
export function diffSetups(a: Row[], b: Row[]): Diff[] {
  const bs = new Map(b.map((r) => [r.key, r]));
  const out: Diff[] = [];
  const order = new Map(LAYOUT.flatMap(([, , d]) => d).map(([k], i) => [k, i]));
  for (const r of a) {
    const o = bs.get(r.key);
    bs.delete(r.key);
    if (!o || o.steps.some((s, i) => s !== r.steps[i])) out.push({ key: r.key, section: r.section, label: r.label, a: r.parts, b: o?.parts ?? null });
  }
  for (const r of bs.values()) out.push({ key: r.key, section: r.section, label: r.label, a: null, b: r.parts });
  return out.sort((x, y) => order.get(x.key)! - order.get(y.key)!);
}
