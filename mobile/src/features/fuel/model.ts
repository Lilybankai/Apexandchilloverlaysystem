/** What the fuel screen works out around the engine: inputs, where they came from, and the plan in words. Pure. */
import { COEFFS } from './coefficients.ts';
import { buildStrategy, compareStopOptions, pitParamsFor, type Fallbacks, type PitParams, type Plan, type Provenance, type Stint, type StopOption, type StrategyInputs } from './strategy.ts';
import { TANKS, typicalFor } from './typical.ts';

export type Pick = { sim: string; slug: string | null; trackId: string | null; track: string; cls: string };
/** A number is null until the driver types their own; then it wins over everything. */
export type FuelInputs = {
  pick: Pick | null; unit: 'energy' | 'fuel';
  raceMode: 'time' | 'laps'; raceMinutes: number; raceLaps: number;
  lapMs: number | null; perLap: number | null; tank: number | null;
  safetyLaps: number; formationLap: boolean; stintMode: 'maxFirst' | 'even';
  pit: { pitLaneLossSec?: number; refuelRatePerSec?: number; tyreChangeSec?: number; tyresEveryStints?: number };
};
export const DEFAULT_INPUTS: FuelInputs = {
  pick: null, unit: 'fuel', raceMode: 'time', raceMinutes: 60, raceLaps: 30, lapMs: null, perLap: null, tank: null,
  safetyLaps: 1, formationLap: false, stintMode: 'maxFirst', pit: {},
};
export const LIMITS = {
  raceMinutes: [1, 1440], raceLaps: [1, 999], lapMs: [20_000, 1_200_000], perLap: [0.05, 99], tank: [5, 250], safetyLaps: [0, 10],
  pitLaneLossSec: [0, 180], refuelRatePerSec: [0.1, 20], tyreChangeSec: [0, 180], tyresEveryStints: [0, 10],
} as const satisfies Record<string, readonly [number, number]>;
export type Limit = keyof typeof LIMITS;
export function clampTo(key: Limit, n: number): number | null {
  if (!Number.isFinite(n)) return null;
  return Math.min(LIMITS[key][1], Math.max(LIMITS[key][0], n));
}

export const isEnergyClass = (sim: string, cls: string) => sim === 'lmu' && (cls === 'GT3' || cls === 'HYPERCAR');
const COEFF_CLASS: Record<string, string> = { GT3: 'lmgt3', HYPERCAR: 'hypercar', LMP2: 'lmp2', LMP2_ELMS: 'lmp2', LMP3: 'lmp3', GTE: 'gte' };

/** Whatever was saved, by whichever version: only values that can be planned with come back. */
export function sanitise(raw: unknown): FuelInputs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const num = (key: Limit, v: unknown) => (typeof v === 'number' ? clampTo(key, v) : null);
  const p = r.pick;
  const pit: FuelInputs['pit'] = {};
  for (const k of ['pitLaneLossSec', 'refuelRatePerSec', 'tyreChangeSec', 'tyresEveryStints'] as const) {
    const v = num(k, r.pit?.[k]);
    if (v !== null) pit[k] = v;
  }
  const s = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    pick: p && typeof p === 'object' && s(p.sim) && s(p.track) && s(p.cls) ? { sim: p.sim, slug: s(p.slug), trackId: s(p.trackId), track: p.track, cls: p.cls } : null,
    unit: r.unit === 'energy' ? 'energy' : 'fuel',
    raceMode: r.raceMode === 'laps' ? 'laps' : 'time',
    raceMinutes: Math.round(num('raceMinutes', r.raceMinutes) ?? DEFAULT_INPUTS.raceMinutes),
    raceLaps: Math.round(num('raceLaps', r.raceLaps) ?? DEFAULT_INPUTS.raceLaps),
    lapMs: num('lapMs', r.lapMs), perLap: num('perLap', r.perLap), tank: num('tank', r.tank),
    safetyLaps: Math.round(num('safetyLaps', r.safetyLaps) ?? DEFAULT_INPUTS.safetyLaps),
    formationLap: r.formationLap === true, stintMode: r.stintMode === 'even' ? 'even' : 'maxFirst', pit,
  };
}

/**
 * A lap time as people type it: 1:42.814, 1.42.814, 102.8, or just the digits
 * (142814, 1428, 142). Two digits on their own are seconds. Null when it is not a time.
 */
export function parseLapTime(text: string): number | null {
  const t = text.trim().replace(/,/g, '.').replace(/\s+/g, ':');
  let min = 0, sec: number;
  const parts = /^(\d{1,2})[:.](\d{1,2})[:.](\d{1,3})$/.exec(t) ?? /^(\d{1,2}):(\d{1,2})$/.exec(t);
  if (parts) { min = Number(parts[1]); sec = Number(`${parts[2]}.${parts[3] ?? '0'}`); if (sec >= 60) return null; }
  else if (/^\d{2,3}\.\d{1,3}$/.test(t) || /^\d{2}$/.test(t)) sec = Number(t);
  else if (/^\d{3,7}$/.test(t)) {
    const m = t.length === 7 ? 2 : 1;
    min = Number(t.slice(0, m)); sec = Number(`${t.slice(m, m + 2)}.${t.slice(m + 2) || '0'}`);
    if (sec >= 60) return null;
  } else return null;
  const ms = Math.round((min * 60 + sec) * 1000);
  return ms >= LIMITS.lapMs[0] && ms <= LIMITS.lapMs[1] ? ms : null;
}
/** "3,25" and "3.25" are both a number; anything else is null. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** Print without float noise: 3.4000000000000004 -> 3.4 */
export const tidy = (n: number, dp = 2) => String(Number(n.toFixed(dp)));

export type LapRow = { lap_ms: number | null; fuel_used_l: number | null; ve_start_pct: number | null; ve_end_pct: number | null; capacity_l: number | null; session_type: string | null; car: string | null };
/** Medians of my own recent laps. Any of them may be missing. */
export type Own = { laps: number; race: boolean; car: string; lapMs: number | null; litres: number | null; energy: number | null; tank: number | null };
export function median(ns: number[]): number | null {
  const s = ns.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
/**
 * `rows` are clean, dry, flying laps, newest first. Cars in a class burn
 * differently, so only the newest lap's car counts; and with ten race laps to
 * go on, practice and qualifying are left out.
 */
export function ownNumbers(rows: LapRow[]): Own | null {
  const car = rows[0]?.car ?? '';
  let mine = rows.filter((r) => (r.car ?? '') === car);
  const race = mine.filter((r) => r.session_type === 'race');
  const useRace = race.length >= 10;
  if (useRace) mine = race;
  if (mine.length < 3) return null;
  const pos = (f: (r: LapRow) => number | null) => median(mine.map(f).filter((n): n is number => n !== null && n > 0));
  const round = (n: number | null, dp: number) => (n === null ? null : Number(n.toFixed(dp)));
  return {
    laps: mine.length, race: useRace, car,
    lapMs: round(pos((r) => r.lap_ms), 0), litres: round(pos((r) => r.fuel_used_l), 2),
    energy: round(pos((r) => (r.ve_start_pct === null || r.ve_end_pct === null ? null : r.ve_start_pct - r.ve_end_pct)), 2),
    tank: round(pos((r) => r.capacity_l), 1),
  };
}

/**
 * Where no stop has been measured, the desktop falls back on constants nobody
 * measured (25 s lane, 30 s tyres, 2 %/s, 2.5 L/s). The phone borrows the nearest
 * measurement instead: the middle circuit's lane, LMGT3's tyres and energy rate,
 * LMP2's fuel rate. It is labelled as assumed either way.
 */
export const FALLBACKS: Fallbacks = {
  pitLaneLossSec: Math.round(median(Object.values(COEFFS.byLayout).map((l) => l.pitLaneLossSec))!),
  tyreChangeSec: Math.round(COEFFS.byClass.lmgt3!.tyreChangeSec!),
  energyRefuelRate: COEFFS.byClass.lmgt3!.refuelPerSec, fuelRefuelRate: COEFFS.byClass.lmp2!.refuelPerSec,
};
/** WEC and ELMS Silverstone are the same pit lane; the measurement is filed under one of them. */
const LANE_ALIAS: Record<string, string> = { 'silverstone-grand-prix-circuit-wec_5869': 'silverstone-grand-prix-circuit-elms_5869' };

export type From = 'you' | 'own' | 'typical' | 'none';
export type Field = { value: number | null; from: From };
export type Derived = {
  energy: boolean; lapMs: Field; perLap: Field; tank: Field; typicalLaps: number;
  /** Litres a lap alongside an energy plan, when known. */
  litresPerLap: number | null; litreTank: number | null;
  pit: PitParams & { provenance: Provenance }; inputs: StrategyInputs | null;
};
export function derive(s: FuelInputs, own: Own | null): Derived {
  const { pick } = s;
  const canEnergy = !pick || isEnergyClass(pick.sim, pick.cls);
  const energy = canEnergy && s.unit === 'energy';
  const lmu = pick?.sim === 'lmu';
  const typ = lmu ? typicalFor(pick.slug, pick.cls) : null;
  const field = (you: number | null, mine: number | null | undefined, usual: number | null | undefined): Field =>
    you !== null ? { value: you, from: 'you' } : mine ? { value: mine, from: 'own' } : usual ? { value: usual, from: 'typical' } : { value: null, from: 'none' };
  const lapMs = field(s.lapMs, own?.lapMs, typ?.lapMs);
  const perLap = field(s.perLap, energy ? own?.energy : own?.litres, energy ? typ?.energy : typ?.litres);
  const usualTank = lmu ? TANKS[pick.cls] : undefined;
  const tank: Field = energy ? { value: 100, from: 'typical' } : field(s.tank, own?.tank, usualTank);
  const pit = pitParamsFor({
    coeffs: lmu ? COEFFS : null, classId: pick ? COEFF_CLASS[pick.cls] ?? '' : '', trackKey: (pick?.slug && (LANE_ALIAS[pick.slug] ?? pick.slug)) || '',
    useVirtualEnergy: energy, overrides: s.pit, fallbacks: FALLBACKS,
  });
  const ready = lapMs.value && perLap.value && tank.value;
  return {
    energy, lapMs, perLap, tank, typicalLaps: typ?.laps ?? 0, pit,
    litresPerLap: energy ? own?.litres ?? typ?.litres ?? null : null, litreTank: energy ? own?.tank ?? usualTank ?? null : null,
    inputs: ready ? {
      raceMode: s.raceMode, raceMinutes: s.raceMinutes, raceLaps: s.raceLaps, lapTimeSec: lapMs.value! / 1000, consumptionPerLap: perLap.value!, tankCapacity: tank.value!,
      useVirtualEnergy: energy, formationLap: s.formationLap, safetyLaps: s.safetyLaps, stintMode: s.stintMode, pit,
    } : null,
  };
}

/** An extra stop is only worth showing when the burn it allows is one a car could reach. */
const MAX_PUSH = 1.25;

export type Result =
  | { kind: 'need'; missing: string[] }
  | { kind: 'impossible' }
  | { kind: 'plan'; plan: Plan; unit: '%' | 'L'; options: StopOption[]; /** Units of margin the last stint has no room for. */ marginShort: number; litres: { total: number; start: number; overTank: boolean } | null };
export function solve(d: Derived): Result {
  if (!d.inputs) return { kind: 'need', missing: [!d.lapMs.value && 'a lap time', !d.perLap.value && (d.energy ? 'energy per lap' : 'fuel per lap'), !d.tank.value && 'the tank size'].filter((x): x is string => !!x) };
  const plan = buildStrategy(d.inputs);
  const c = d.inputs.consumptionPerLap, cap = d.inputs.tankCapacity;
  const need = (st: Stint) => st.laps * c + (st.index === 1 && d.inputs!.formationLap ? c : 0);
  // The engine always answers; a stint that cannot be driven on one tank is not an answer.
  if (!plan || plan.stints.some((st) => need(st) > cap + 1e-6)) return { kind: 'impossible' };
  const last = plan.stints[plan.stints.length - 1]!;
  const first = plan.stints[0]!;
  const short = need(last) + (d.inputs.safetyLaps ?? 0) * c - cap;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const l = d.litresPerLap;
  const startL = l ? (first.laps + (plan.formationLap ? 1 : 0) + (plan.stops === 0 ? plan.safetyLaps : 0)) * l : 0;
  return {
    kind: 'plan', plan, unit: d.energy ? '%' : 'L', options: compareStopOptions(d.inputs).filter((o) => !o.current && (o.savingPct != null || o.perLapTarget <= c * MAX_PUSH)), marginShort: short > 0.05 ? r1(short) : 0,
    litres: l ? { total: r1((plan.raceLaps + (plan.formationLap ? 1 : 0) + plan.safetyLaps) * l), start: r1(startL), overTank: d.litreTank !== null && startL > d.litreTank + 0.05 } : null,
  };
}

/** Runs of the same stint are one line: a 24-hour plan is 25 stints and three kinds. */
export type StintGroup = { from: number; to: number; laps: number; fill: number; splash: boolean; stop: Stint['stopAfter'] };
export function groupStints(stints: Stint[]): StintGroup[] {
  const out: StintGroup[] = [];
  for (const s of stints) {
    const g = out[out.length - 1];
    if (g && g.laps === s.laps && g.fill === s.fill && g.stop && s.stopAfter && g.stop.totalSec === s.stopAfter.totalSec) g.to = s.index;
    else out.push({ from: s.index, to: s.index, laps: s.laps, fill: s.fill, splash: s.splash, stop: s.stopAfter });
  }
  return out;
}

export function raceLength(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** The relay's fuel block, in the calculator's terms. -1 is the feed's "unknown". */
export type Live = { sim: string; track: string; cls: string; perLap: number | null; tank: number | null; minutes: number | null };
export function fromRelay(payload: any): Live | null {
  const ok = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null);
  const track = payload?.session?.track, cls = payload?.car?.carClass;
  if (typeof track !== 'string' || !track || typeof cls !== 'string' || !cls) return null;
  const len = ok(payload.session.scheduledLengthSec);
  return {
    sim: typeof payload.source === 'string' && payload.source !== '' ? payload.source : 'lmu', track, cls: cls.toUpperCase(),
    perLap: ok(payload.fuel?.perLapAvgLiters), tank: ok(payload.fuel?.capacityLiters),
    minutes: payload.session.type === 'race' && len ? Math.max(1, Math.min(1440, Math.round(len / 60))) : null,
  };
}
