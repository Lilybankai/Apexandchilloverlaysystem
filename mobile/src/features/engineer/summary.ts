/**
 * The summary the `engineer` function answers from, built from the relay.
 * A port of src/telemetry/engineerSummary.ts: same names, units and rounding, so
 * the phone and the PC get the same answer. Pure.
 *
 * The function may only speak figures that are in here. What the relay does not
 * carry is left out, and the engineer then says it has no read. Not carried:
 * reference pace (pace*), sector splits, track limits, iRating and licence, last-lap
 * burn, and measured pit loss with the pit-exit projection.
 */
import { known } from '../../lib/format.ts';
import { clockNow, CORNERS, freshness, gapTo, meOf, rivals, type Fuel, type GapTrend, type Payload, type Row, type Tyre } from '../team/model.ts';

/** Fields electron/team-snapshot.js sends that the pit wall itself never needed to name. */
type RelayRow = Row & { avg5Laps?: number; classLapsBehind?: number };
type RelayFuel = Fuel & {
  fuelToFinishLiters?: number; refuelToFinishLiters?: number; fuelDeltaLiters?: number; virtualEnergyDeltaPct?: number;
  veCarsAheadPittingFirst?: number; veCarsAheadCompared?: number;
};
type RelayTyre = Tyre & { coreC?: number };
type Extra = { connected?: boolean; session?: { flag?: string }; car?: { hybrid?: { chargeFraction?: number } | null } };

export type Summary = Record<string, unknown> & { connected: boolean };
type Out = Record<string, unknown>;

const r1 = (n: number) => Math.round(n * 10) / 10 || 0;
const above0 = (n: number | undefined): n is number => known(n) && n > 0;
const from0 = (n: number | undefined): n is number => known(n) && n >= 0;
/** As the radio says it: the surname. */
export function radioName(r: Row): string {
  return (r.driverName ?? '').trim().split(/\s+/).pop() || (r.carNumber ? `car ${r.carNumber}` : 'the car');
}

/** Sent with a signal this old, the answer would describe a car that has moved on. */
export const canAsk = (p: Payload, ageSec: number) => freshness(ageSec) !== 'old' && (p as Extra).connected !== false && !!p.session;

export function relaySummary(p: Payload, o: { age: number; trend?: GapTrend | null }): Summary | null {
  if (!canAsk(p, o.age)) return null;
  const s = p.session!, rows = (p.standings ?? []) as RelayRow[], me = meOf(rows) as RelayRow | null;
  const flag = (p as Extra).session?.flag;
  const out: Summary = {
    track: s.track ?? '', session: s.type ?? '', phase: s.phase ?? '', ...(flag ? { flag } : {}), connected: true,
    // The prompt reads a missing `yellows` as "all green", which the relay cannot say.
    yellows: 'not known',
  };
  if (me?.carClass) out.class = me.carClass;
  if (above0(me?.position)) out.position = me!.position;
  if (above0(me?.classPosition)) out.classPosition = me!.classPosition;
  // The driver's lap. The session's own count is the overall leader's.
  if (from0(me?.lapsCompleted)) out.currentLap = me!.lapsCompleted! + 1;
  if (above0(p.fuel?.lapsToFinish)) out.lapsToFinish = r1(p.fuel!.lapsToFinish!);
  else if (above0(s.lapsRemaining)) out.lapsToFinish = r1(s.lapsRemaining);
  const left = clockNow(s.timeRemainingSec, o.age);
  if (left) out.timeRemainingMin = r1(left / 60);
  if (above0(me?.lastLapSec)) out.lastLapSec = r1(me!.lastLapSec!);
  if (above0(me?.bestLapSec)) out.bestLapSec = r1(me!.bestLapSec!);
  if (above0(me?.avg5Sec)) {
    out.myAvgLapSec = r1(me!.avg5Sec!);
    if (above0(me!.avg5Laps)) out.myAvgLaps = me!.avg5Laps;
  }
  if (from0(me?.pitStops)) out.myPitStops = me!.pitStops;
  if (me) Object.assign(out, classBlock(rows, me), neighbours(p, me, o.trend));
  if (rows.length) out.carsTotal = rows.length;
  Object.assign(out, fuelBlock(p.fuel), tyreBlock(p), damageBlock(p), weatherBlock(p));
  const charge = (p as Extra).car?.hybrid?.chargeFraction;
  if (from0(charge)) out.hybridPct = Math.round(charge * 100);
  return out;
}

/* ---- The cars either side ---- */

/** Trend words need more than this; under it the phone calls the gap steady, and so does a catch forecast. */
const CLOSING_PER_MIN = -0.15;

function neighbours(p: Payload, me: RelayRow, trend?: GapTrend | null): Out {
  const { ahead, behind } = rivals(p.standings);
  const out: Out = {};
  const lap = [me.avg5Sec, me.lastLapSec, me.bestLapSec].find(above0);
  for (const [side, r] of [['ahead', ahead], ['behind', behind]] as const) {
    if (!r) continue;
    const gap = raceGap(p, r, me);
    out[side] = { name: radioName(r), ...(gap !== null ? { gapSec: r1(gap) } : {}), ...(r.carClass ? { class: r.carClass } : {}), ...pace(r) };
    // The wall measures seconds a minute, negative as the gap shrinks. The prompt wants seconds a lap, positive as it shrinks.
    const rate = gap === null || !lap ? null : trend?.rate(r.slotId) ?? null;
    if (rate === null) continue;
    const perLap = -rate * lap! / 60;
    out[`${side}TrendSecPerLap`] = r1(perLap);
    if (side === 'ahead' && rate < CLOSING_PER_MIN) out.lapsToCatchAhead = Math.max(1, Math.round(gap! / perLap));
  }
  return out;
}
/** Seconds between two cars, as the pit wall shows it; null when a lap or more apart. Outside a race, track position is no gap. */
export function raceGap(p: Payload, r: Row, me: Row): number | null {
  if (p.session?.type !== 'race') return null;
  const g = gapTo(r, me).sec;
  return g === null ? null : Math.abs(g);
}
function pace(r: RelayRow): Out {
  const out: Out = {};
  if (above0(r.lastLapSec)) out.lastLapSec = r1(r.lastLapSec);
  if (above0(r.bestLapSec)) out.bestLapSec = r1(r.bestLapSec);
  if (above0(r.avg5Sec)) { out.avgLapSec = r1(r.avg5Sec); if (above0(r.avg5Laps)) out.avgLaps = r.avg5Laps; }
  if (r.inPit && !r.retired) out.inPit = true;
  if (from0(r.pitStops)) out.pitStops = r.pitStops;
  return out;
}

/* ---- The class timing sheet ---- */

/** The PC's budget. The function refuses a summary over 8000 characters. */
const SHEET_BUDGET = 3200;

/** Seconds only on the class leader's lap; laps only from the unfloored count. */
function between(a: RelayRow, b: RelayRow): { sec?: number; laps?: number } {
  if (known(a.gapToClassLeaderSec) && known(b.gapToClassLeaderSec)) return { sec: r1(Math.abs(a.gapToClassLeaderSec - b.gapToClassLeaderSec)) };
  if (known(a.classLapsBehindExact) && known(b.classLapsBehindExact)) {
    const laps = Math.floor(Math.abs(a.classLapsBehindExact - b.classLapsBehindExact) + 1e-6);
    if (laps >= 1) return { laps };
  }
  return {};
}
function sheetRow(r: RelayRow, pos: number, prev: RelayRow | undefined, me: RelayRow): Out {
  const c: Out = { pos, name: radioName(r) };
  if (r.carNumber) c.car = String(r.carNumber);
  if (r === me) c.me = true;
  if (pos === 1) c.gap = 0;
  else if (known(r.classLapsBehind) && r.classLapsBehind >= 1) c.lapsDown = r.classLapsBehind;
  else if (known(r.gapToClassLeaderSec)) c.gap = r1(r.gapToClassLeaderSec);
  const iv = prev ? between(prev, r) : {}, mine = r === me ? {} : between(me, r);
  if (iv.sec !== undefined) c.interval = iv.sec; else if (iv.laps) c.intervalLaps = iv.laps;
  if (mine.sec !== undefined) c.toMe = mine.sec; else if (mine.laps) c.lapsToMe = mine.laps;
  if (above0(r.lastLapSec)) c.last = r1(r.lastLapSec);
  if (above0(r.bestLapSec)) c.best = r1(r.bestLapSec);
  if (above0(r.avg5Sec)) { c.avg = r1(r.avg5Sec); if (above0(r.avg5Laps)) c.avgN = r.avg5Laps; }
  if (from0(r.pitStops)) c.stops = r.pitStops;
  if (r.retired) c.out = true; else if (r.inPit) c.inPit = true;
  if (r.tyreCompound) c.tyre = r.tyreCompound;
  return c;
}
function classBlock(rows: RelayRow[], me: RelayRow): Out {
  const out: Out = {};
  const posOf = (r: RelayRow) => (me.carClass && above0(r.classPosition) ? r.classPosition : r.position);
  const cls = rows.filter((r) => (!me.carClass || r.carClass === me.carClass) && above0(posOf(r))).sort((a, b) => posOf(a)! - posOf(b)!);
  if (me.carClass) out.carsInClass = rows.filter((r) => r.carClass === me.carClass).length;
  const at = cls.indexOf(me);
  if (at < 0) return out;
  const ahead = cls.slice(0, at);
  if (ahead.length) {
    out.classAheadInPitNow = ahead.filter((r) => r.inPit).length;
    if (ahead.some((r) => from0(r.pitStops))) out.classAheadNoStopYet = ahead.filter((r) => r.pitStops === 0).length;
  }
  if (cls.length < 2) return out;

  const all = cls.map((r, i) => sheetRow(r, me.carClass && above0(r.classPosition) ? r.classPosition : i + 1, cls[i - 1], me));
  // Who is asked about most goes in first: the leader, us, the cars around us, the podium, then outwards.
  const order = [0, at, at - 1, at + 1, at - 2, at + 2, 1, 2];
  for (let d = 3; d < all.length; d++) order.push(at - d, at + d);
  const picked = new Set<number>();
  let size = 2;
  for (const i of order) {
    if (!all[i] || picked.has(i)) continue;
    const n = JSON.stringify(all[i]).length + 1;
    if (size + n > SHEET_BUDGET) continue;
    picked.add(i); size += n;
  }
  out.classStandings = all.filter((_, i) => picked.has(i));
  if (picked.size < all.length) out.classStandingsPartial = true;
  const retired = cls.filter((r) => r.retired).length;
  if (retired) out.classRetired = retired;

  const first = cls[0]!, mine = all[at]!;
  if (first !== me) {
    const { avgLapSec, avgLaps, lastLapSec, bestLapSec, pitStops, inPit } = pace(first);
    const lead: Out = {
      name: radioName(first), ...(mine.lapsDown !== undefined ? { lapsDown: mine.lapsDown } : { gapSec: mine.gap }),
      lastLapSec, bestLapSec, avgLapSec, avgLaps, pitStops, inPit,
    };
    out.classLeader = Object.fromEntries(Object.entries(lead).filter(([, v]) => v !== undefined));
  }
  return out;
}

/* ---- Fuel, tyres, damage, weather ---- */

function fuelBlock(fuel: Fuel | null | undefined): Out {
  const f = fuel as RelayFuel | null | undefined;
  if (!f) return { fuelToFlag: 'unknown' };
  const out: Out = {};
  if (known(f.veCarsAheadPittingFirst)) {
    out.carsAheadPittingFirst = f.veCarsAheadPittingFirst;
    if (known(f.veCarsAheadCompared)) out.carsAheadCompared = f.veCarsAheadCompared;
  }
  if (known(f.lapsRemaining)) out.fuelLaps = r1(f.lapsRemaining);
  if (known(f.virtualEnergyLapsRemaining)) out.energyLaps = r1(f.virtualEnergyLapsRemaining);
  if (from0(f.levelLiters)) out.fuelL = r1(f.levelLiters);
  if (above0(f.capacityLiters)) out.tankL = r1(f.capacityLiters);
  if (from0(f.fuelToFinishLiters)) {
    out.fuelToFinishL = r1(f.fuelToFinishLiters);
    // Defaults to 0 on the PC, so it only means "add nothing" beside a real projection.
    if (from0(f.refuelToFinishLiters)) out.refuelToFinishL = r1(f.refuelToFinishLiters);
  }
  if (known(f.fuelDeltaLiters)) out.fuelDeltaL = r1(f.fuelDeltaLiters);
  if (known(f.virtualEnergyPct)) out.energyPct = Math.round(f.virtualEnergyPct);
  if (known(f.virtualEnergyDeltaPct)) out.energyDeltaPct = r1(f.virtualEnergyDeltaPct);
  const perL = f.perLapAvgLiters, perPct = f.virtualEnergyPerLapPct;
  if (above0(perL)) out.fuelPerLapL = r1(perL);
  if (above0(perPct)) out.energyPerLapPct = r1(perPct);
  if (above0(perL) && above0(perPct)) out.fuelPerEnergyRatio = Math.round((perL / perPct) * 100) / 100;
  out.fuelToFlag = toFlag(f);
  if (f.pitThisLap) out.pitThisLap = true;
  return out;
}
function toFlag(f: RelayFuel): 'good' | 'short' | 'critical' | 'unknown' {
  if (!known(f.lapsRemaining)) return 'unknown';
  if (f.pitThisLap) return 'critical';
  if (!above0(f.lapsToFinish)) return 'unknown';
  const binding = Math.min(f.lapsRemaining, known(f.virtualEnergyLapsRemaining) ? f.virtualEnergyLapsRemaining : Infinity);
  return binding >= f.lapsToFinish ? 'good' : 'short';
}

/** The window the Tyre temps widget lights green, and the worn floor the PC counts laps down to. */
const inWindow = (d: number) => d >= -18 && d <= 8;
const WORN = 0.15;
const PLAN_KEY = ['fl', 'fr', 'rl', 'rr'];

function tyreBlock(p: Payload): Out {
  const t = CORNERS.map(([k]) => p.car?.tyres?.[k] as RelayTyre | null | undefined);
  const out: Out = {};
  const each = (read: (c: RelayTyre) => number | undefined) => t.map((c) => (c ? read(c) : undefined));
  const four = (key: string, v: (number | undefined)[]) => { if (v.every((x) => x !== undefined)) out[key] = v; };
  const core = each((c) => (known(c.coreC) ? c.coreC : above0(c.tempC) ? c.tempC : undefined));
  const best = each((c) => (above0(c.optimalTempC) ? c.optimalTempC : undefined));
  const axle = (i: number) => {
    const d = [i, i + 1].filter((k) => core[k] !== undefined && best[k] !== undefined).map((k) => core[k]! - best[k]!);
    return d.length ? d.reduce((a, b) => a + b, 0) / d.length : null;
  };
  const word = (d: number) => (inWindow(d) ? 'in the window' : d > 0 ? 'over' : 'under');
  const f = axle(0), r = axle(2);
  if (core.some((c) => c !== undefined)) {
    out.tyres = f === null || r === null ? 'temps available' : inWindow(f) && inWindow(r) ? 'in the window' : `fronts ${word(f)}, rears ${word(r)}`;
  }
  four('tyreCoreC', core.map((c) => (c === undefined ? c : Math.round(c))));
  const opt = best.map((c) => (c === undefined ? c : Math.round(c)));
  four('tyreOptimalC', opt);
  if (out.tyreOptimalC && opt.every((x) => x === opt[0])) out.tyreOptimalC = opt[0];
  four('tyrePressureKpa', each((c) => (above0(c.pressureKpa) ? Math.round(c.pressureKpa) : undefined)));
  // The relay's wear is already the fraction left, as the prompt's tread is.
  const left = each((c) => (from0(c.wear) && c.wear <= 1 ? c.wear : undefined));
  four('tyreTreadPct', left.map((w) => (w === undefined ? w : Math.round(w * 100))));
  const worst = left.reduce<number>((a, w, i) => (w !== undefined && (a < 0 || w < left[a]!) ? i : a), -1);
  if (worst >= 0) {
    out.tyreWorstPct = Math.round(left[worst]! * 100);
    const rate = p.tyrePlan?.ratePerLap?.[PLAN_KEY[worst]!];
    if (known(rate) && rate > 0.001) {
      out.tyreWearPctPerLap = r1(rate * 100);
      out.tyreLapsLeft = Math.max(0, Math.floor((left[worst]! - WORN) / rate));
    }
  }
  if (t[0]?.compound && t.every((c) => c?.compound === t[0]!.compound)) out.tyreCompound = t[0].compound;
  return out;
}

/** The HUD's scale in the prompt's words. A part missing is never less than medium. */
function damageBlock(p: Payload): Out {
  const d = p.car?.damage;
  if (!d) return {};
  const worst = known(d.worst) ? d.worst : 0, off = above0(d.partsDetached);
  const damage = !off && !(d.hasDamage && worst >= 0.04) ? 'none' : worst >= 0.5 ? 'heavy' : off || worst >= 0.15 ? 'medium' : 'light';
  return { damage, ...(above0(d.repairSeconds) ? { repairSec: Math.round(d.repairSeconds) } : {}) };
}

function weatherBlock(p: Payload): Out {
  const w = p.weather;
  if (!w) return {};
  const now = known(w.rainIntensity) ? w.rainIntensity : 0;
  const later = (w.forecast ?? []).some((f) => known(f.rainIntensity) && f.rainIntensity >= 0.2);
  return {
    ...(w.trackCondition ? { weather: w.trackCondition } : {}),
    rain: now >= 0.4 ? 'raining' : now >= 0.08 ? 'spitting' : later ? 'rain later' : 'dry',
    ...(known(w.trackTempC) ? { trackTempC: Math.round(w.trackTempC) } : {}),
    ...(known(w.ambientTempC) ? { airTempC: Math.round(w.ambientTempC) } : {}),
  };
}
