/**
 * What the pit wall reads and how it reasons about it. Pure: no React, no network.
 * Meanings follow electron/team-snapshot.js and control-panel/team-panel.js so
 * the phone and the PC say the same thing: -1 is unknown, tyre wear is the
 * FRACTION LEFT (1 = new), damage severities are fractions, map Z is flipped.
 */
import { known } from '../../lib/format.ts';
import type { PitJob } from '../../lib/companion';

export type Tyre = {
  wear?: number; tempC?: number; innerC?: number; middleC?: number; outerC?: number; pressureKpa?: number;
  brakeTempC?: number; optimalTempC?: number; compound?: string;
};
export type Row = {
  slotId: number; position?: number; classPosition?: number; driverName?: string; carNumber?: string; carClass?: string;
  lapsCompleted?: number; lapFraction?: number; lastLapSec?: number; bestLapSec?: number; avg5Sec?: number;
  gapToClassLeaderSec?: number; gapToLeaderSec?: number; classLapsBehindExact?: number; lapsBehind?: number;
  inPit?: boolean; retired?: boolean; pitStops?: number; virtualEnergy?: number; isPlayer?: boolean; teammateDriving?: boolean;
  penalties?: number; penaltyKind?: string; tyreCompound?: string;
};
export type Fuel = {
  levelLiters?: number; capacityLiters?: number; perLapAvgLiters?: number; lapsRemaining?: number; lapsToFinish?: number;
  virtualEnergyPct?: number; virtualEnergyPerLapPct?: number; virtualEnergyLapsRemaining?: number;
  pitThisLap?: boolean; pitThisLapReason?: 'fuel' | 'energy'; fuelUseOff?: boolean;
};
export type Damage = {
  aero?: number; suspension?: number[]; worst?: number; hasDamage?: boolean; repairSeconds?: number; partsDetached?: number;
};
export type Forecast = { minutesAhead?: number; label?: string; rainChance?: number; rainIntensity?: number; trackTempC?: number; airTempC?: number; windKph?: number; sky?: string };
export type Weather = {
  trackTempC?: number; ambientTempC?: number; rainIntensity?: number; trackWetness?: number; trackCondition?: string;
  trackTrend?: string; trackSpread?: number; forecast?: Forecast[];
};
export type Setup = {
  name?: string; folder?: string; car?: string; edited?: boolean; moreChanges?: number;
  changes?: { label: string; from: string; to: string }[]; key?: { label: string; value: string }[];
};
export type MapCar = { slotId: number; x?: number; z?: number; lapFraction?: number; inPit?: boolean; isPlayer?: boolean };
export type Corner = 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight';
export type TyrePlan = { ratePerLap?: Record<string, number>; lapsTo25?: number | null; worstCorner?: string };
export type Payload = {
  source?: string;
  session?: {
    type?: string; phase?: string; track?: string; trackConfig?: string; timeRemainingSec?: number; totalLaps?: number; lapsRemaining?: number;
    currentLap?: number; numCars?: number; serverName?: string; onTrack?: boolean;
  };
  car?: {
    driverName?: string; carNumber?: string; carClass?: string; position?: number; classPosition?: number;
    lap?: { current?: number; last?: number; best?: number } | null; lapsCompleted?: number; inPit?: boolean; pitStops?: number;
    pit?: { phase?: string; working?: boolean; elapsedSec?: number } | null; damage?: Damage | null;
    tyres?: Record<Corner, Tyre | null> | null; setup?: Setup;
  };
  standings?: Row[];
  trackMap?: { key?: string; ready?: boolean; progress?: number; sectors?: number[]; cars?: MapCar[] } | null;
  fuel?: Fuel | null; weather?: Weather | null; tyrePlan?: TyrePlan | null;
};
export type Shape = { key?: string; revision?: number; lengthM?: number; points?: number[][] };
export type History = {
  revision?: number;
  cars?: { slotId: number; num?: string; cls?: string; isPlayer?: boolean; laps?: { lap: number; pos?: number | null; clsPos?: number | null; lastSec?: number | null }[] }[];
  wear?: { lap: number; fl: number; fr: number; rl: number; rr: number }[];
};
export type RelayRow = { user_id: string; name: string; age_sec: number; payload: Payload; map_shape?: Shape | null; history?: History | null };

export const CORNERS: [Corner, string, string][] = [
  ['frontLeft', 'FL', 'Front left'], ['frontRight', 'FR', 'Front right'], ['rearLeft', 'RL', 'Rear left'], ['rearRight', 'RR', 'Rear right'],
];

/* ---- Which row is the car, and which circuit is it on ---- */

const STICKY_SEC = 6;
export const isDriving = (r: RelayRow | null | undefined) => known(r?.payload?.car?.tyres?.frontLeft?.wear);

/**
 * The car being driven: the freshest row with tyre data, else the freshest row.
 * Sticky, so two teammates driving at once do not flip the board every second.
 * A row the user picked by hand wins for as long as it is there.
 */
export function pickActiveSource(rows: RelayRow[], prev?: string | null, pinned?: string | null): RelayRow | null {
  if (!rows.length) return null;
  const pin = pinned ? rows.find((r) => r.user_id === pinned) : undefined;
  if (pin) return pin;
  const age = (r: RelayRow) => (typeof r.age_sec === 'number' ? r.age_sec : Infinity);
  const driving = rows.filter(isDriving);
  const held = prev ? driving.find((r) => r.user_id === prev && age(r) <= STICKY_SEC) : undefined;
  if (held) return held;
  return (driving.length ? driving : rows).reduce((a, b) => (age(b) < age(a) ? b : a));
}

export const SHAPE_ASK_MS = 15_000;
/**
 * The heavy blocks ride only when their revision moved, and the server compares
 * revisions alone. Every circuit is revision 1, so shapes are kept by circuit
 * key, and a reader missing the right one asks for all of them again.
 */
export class HeavyBlocks {
  private shapes = new Map<string, Shape>();
  private latest: Shape | null = null;
  private trackKey: string | null = null;
  private lastAsk = 0;
  history: History | null = null;

  shapeRev(now: number): number | null {
    const want = this.trackKey ? this.shapes.get(this.trackKey) : this.latest;
    if (want) return want.revision ?? null;
    if (!this.shapes.size) return null;
    if (now - this.lastAsk >= SHAPE_ASK_MS) { this.lastAsk = now; return null; }
    return [...this.shapes.values()].pop()!.revision ?? null;
  }
  historyRev(): number | null { return this.history?.revision ?? null; }

  /** Take what a read brought; returns the shape for the active row, never another track's. */
  absorb(rows: RelayRow[], active: RelayRow | null): Shape | null {
    for (const r of rows) {
      if (r.map_shape) { this.latest = r.map_shape; if (r.map_shape.key) this.shapes.set(String(r.map_shape.key), r.map_shape); }
      if (r.history) this.history = r.history;
    }
    const key = active?.payload?.trackMap?.key;
    this.trackKey = key ? String(key) : null;
    return this.trackKey ? this.shapes.get(this.trackKey) ?? null : this.latest;
  }
}

/** Wait between reads: 1 s, then 2, 4 … 30 s while they fail. */
export const readDelay = (fails: number) => (fails <= 0 ? 1000 : Math.min(30_000, 1000 * 2 ** Math.min(fails, 5)));

export type Freshness = 'live' | 'late' | 'old';
export const freshness = (ageSec: number): Freshness => (ageSec <= 5 ? 'live' : ageSec <= 12 ? 'late' : 'old');

/** Seconds left now, counted on from the last read. */
export const clockNow = (remaining: number | undefined, ageSec: number) =>
  known(remaining) && remaining >= 0 ? Math.max(0, remaining - ageSec) : null;

/* ---- Fuel and energy ---- */

export type Range = {
  laps: number | null; limiting: 'energy' | 'fuel' | null;
  energy: { pct: number; laps: number | null } | null;
  fuel: { frac: number | null; litres: number | null; laps: number | null } | null;
  toFlag: number | null;
  /** The tank reaches the flag without another stop. */
  makesIt: boolean;
  boxNow: boolean;
};
const pos = (n: number | null | undefined) => (known(n) && n >= 0 ? n : null);

export function rangeOf(f: Fuel | null | undefined): Range | null {
  if (!f) return null;
  const pct = pos(f.virtualEnergyPct);
  const perPct = pos(f.virtualEnergyPerLapPct);
  const energy = pct === null ? null : { pct, laps: pos(f.virtualEnergyLapsRemaining) ?? (perPct ? pct / perPct : null) };
  const litres = pos(f.levelLiters), cap = pos(f.capacityLiters), per = pos(f.perLapAvgLiters);
  const fuel = litres === null ? null : { litres, frac: cap ? litres / cap : null, laps: pos(f.lapsRemaining) ?? (per ? litres / per : null) };
  const e = energy?.laps ?? null, l = f.fuelUseOff ? null : fuel?.laps ?? null;
  const limiting = e === null && l === null ? null : e !== null && (l === null || e <= l) ? 'energy' : 'fuel';
  const laps = limiting === 'energy' ? e : l;
  const toFlag = pos(f.lapsToFinish);
  return { laps, limiting, energy, fuel, toFlag, makesIt: laps !== null && toFlag !== null && laps >= toFlag, boxNow: !!f.pitThisLap };
}

/* ---- Tyres and damage ---- */

export const wearOf = (p: Payload | null | undefined) => CORNERS.map(([k]) => pos(p?.car?.tyres?.[k]?.wear));
/** The Tyre temps widget's window: 18 °C under the optimum to 8 over. */
export function tyreWindow(t: Tyre): 'in' | 'cold' | 'hot' | null {
  if (!known(t.tempC) || !known(t.optimalTempC)) return null;
  const d = t.tempC - t.optimalTempC;
  return d < -18 ? 'cold' : d > 8 ? 'hot' : 'in';
}

const SUSP = ['Front left', 'Front right', 'Rear left', 'Rear right'];
export function damageOf(d: Damage | null | undefined): { title: string; pct: number | null; repairSec: number | null } | null {
  if (!d?.hasDamage) return null;
  let title = 'Damage', worst = pos(d.worst);
  if (known(d.aero) && Array.isArray(d.suspension)) {
    title = 'Aero damage'; worst = d.aero;
    d.suspension.forEach((v, i) => { if (known(v) && v > worst!) { worst = v; title = `${SUSP[i]} suspension damage`; } });
  }
  const sec = pos(d.repairSeconds);
  return { title, pct: worst === null ? null : Math.round(worst * 100), repairSec: sec ? Math.round(sec) : null };
}

/* ---- The box call ---- */

export const JOB_WORDS: Record<PitJob, string> = { fuel: 'fuel', energy: 'energy', tyres: 'tyres', repair: 'repair', no_repair: 'no repair', swap: 'driver swap' };
const JOB_ORDER: PitJob[] = ['energy', 'fuel', 'tyres', 'repair', 'no_repair', 'swap'];
export const sortJobs = (jobs: PitJob[]) => JOB_ORDER.filter((j) => jobs.includes(j));
export function jobsText(jobs: PitJob[]): string {
  const s = sortJobs(jobs).map((j) => (j === 'swap' && jobs.length > 3 ? 'swap' : JOB_WORDS[j])).join(', ');
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'No jobs picked';
}
export const boxText = (inLaps: number) => (inLaps <= 0 ? 'Box this lap' : `Box in ${inLaps} ${inLaps === 1 ? 'lap' : 'laps'}`);

export type Suggestion = { kind: 'box' | 'none' | 'unknown'; inLaps: number; jobs: PitJob[]; title: string; sub: string };
/** Tyres are due when the worst one would not last another full stint above the 25% cliff. */
export function tyresDue(p: Payload, stintLaps: number | null): boolean {
  const left = wearOf(p).filter((w): w is number => w !== null);
  if (!left.length) return false;
  const cliff = p.tyrePlan?.lapsTo25;
  if (known(cliff) && stintLaps !== null) return cliff < stintLaps;
  return Math.min(...left) <= 0.5;
}
export function suggestCall(p: Payload, o: { repair: boolean; swap: boolean }): Suggestion {
  const r = rangeOf(p.fuel);
  const jobs: PitJob[] = [r?.energy ? 'energy' : 'fuel'];
  const perLap = r?.energy ? pos(p.fuel?.virtualEnergyPerLapPct) : pos(p.fuel?.perLapAvgLiters);
  const full = perLap ? (r?.energy ? 100 : pos(p.fuel?.capacityLiters) ?? 0) / perLap : null;
  const stint = full && r?.toFlag != null && r.laps !== null ? Math.min(full, Math.max(0, r.toFlag - r.laps)) : full;
  if (tyresDue(p, stint)) jobs.push('tyres');
  if (damageOf(p.car?.damage)) jobs.push(o.repair ? 'repair' : 'no_repair');
  if (o.swap) jobs.push('swap');
  if (!r || r.laps === null) return { kind: 'unknown', inLaps: 0, jobs, title: 'No box lap yet', sub: 'Waiting for a lap or two of consumption' };
  if (r.makesIt && !r.boxNow) return { kind: 'none', inLaps: Math.max(0, Math.floor(r.laps)), jobs, title: 'No stop needed', sub: `${(r.laps - r.toFlag!).toFixed(1)} laps in hand at the flag` };
  const inLaps = r.boxNow ? 0 : Math.min(50, Math.floor(r.laps));
  return { kind: 'box', inLaps, jobs, title: boxText(inLaps), sub: jobsText(jobs) };
}

/* ---- Rivals ---- */

/** Laps done plus the part of this one: the only scale two cars compare on. */
export function progressOf(r: Row): number | null {
  const f = r.lapFraction;
  if (typeof f !== 'number' || !Number.isFinite(f) || f < 0 || f > 1) return null;
  return (known(r.lapsCompleted) ? r.lapsCompleted : 0) + f;
}
export type Gap = { sec: number | null; laps: number | null };
/** Signed gap from us to them: positive = they are ahead. */
export function gapTo(them: Row, me: Row): Gap {
  const a = progressOf(them), b = progressOf(me);
  const laps = a !== null && b !== null ? a - b : null;
  if (laps !== null && Math.abs(laps) >= 1) return { sec: null, laps };
  // Timing-line gaps are steadier than track position. A lapped car's is zeroed by LMU, so not those.
  const lead = (r: Row) => (known(r.classLapsBehindExact) && r.classLapsBehindExact >= 1 ? null
    : r.classPosition === 1 ? 0 : known(r.gapToClassLeaderSec) && r.gapToClassLeaderSec > 0 ? r.gapToClassLeaderSec : null);
  const ga = lead(them), gb = lead(me);
  if (them.carClass === me.carClass && ga !== null && gb !== null) return { sec: gb - ga, laps: null };
  if (laps === null) return { sec: null, laps: null };
  const pace = pos(them.avg5Sec) || pos(them.bestLapSec);
  return { sec: pace ? laps * pace : null, laps: pace ? null : laps };
}
export function gapText(g: Gap, signed = false): string {
  const v = g.sec ?? g.laps;
  if (v === null) return '–';
  return `${signed ? (v >= 0 ? '+' : '-') : ''}${Math.abs(v).toFixed(1)}${g.sec === null ? 'L' : ''}`;
}

export const meOf = (rows: Row[] | undefined) => rows?.find((r) => r.teammateDriving) ?? rows?.find((r) => r.isPlayer) ?? null;
const byClassPos = (a: Row, b: Row) => (pos(a.classPosition) || pos(a.position) || 999) - (pos(b.classPosition) || pos(b.position) || 999);
const byPos = (a: Row, b: Row) => (pos(a.position) || 999) - (pos(b.position) || 999);

export function timingRows(rows: Row[], full: boolean): Row[] {
  const me = meOf(rows);
  return full || !me ? [...rows].sort(byPos) : rows.filter((r) => r.carClass === me.carClass).sort(byClassPos);
}
/** The class rivals either side of us, skipping cars that are out. */
export function rivals(rows: Row[] | undefined): { me: Row | null; ahead: Row | null; behind: Row | null } {
  const me = meOf(rows);
  if (!me || !rows) return { me: null, ahead: null, behind: null };
  const list = timingRows(rows, false).filter((r) => r === me || !r.retired);
  const i = list.indexOf(me);
  return { me, ahead: list[i - 1] ?? null, behind: list[i + 1] ?? null };
}

export type Trend = 'closing' | 'opening' | 'steady';
const TREND_KEEP_MS = 90_000, TREND_MIN_MS = 20_000;
/** Remembers each rival's gap and says which way it is moving, by least squares over the last 90 s. */
export class GapTrend {
  private s = new Map<number, { t: number; gap: number }[]>();
  add(slot: number, t: number, gapSec: number | null) {
    if (gapSec === null) { this.s.delete(slot); return; }
    const g = Math.abs(gapSec), list = this.s.get(slot) ?? [];
    const last = list.at(-1);
    if (last && t <= last.t) return;
    // A stop, an off or a new session is a jump, not a trend.
    if (last && (Math.abs(g - last.gap) > 3 || t - last.t > 30_000)) list.length = 0;
    list.push({ t, gap: g });
    while (list.length && t - list[0]!.t > TREND_KEEP_MS) list.shift();
    this.s.set(slot, list);
  }
  /** Seconds per minute; negative = the gap is shrinking. Null until there is enough to judge. */
  rate(slot: number): number | null {
    const l = this.s.get(slot);
    if (!l || l.length < 5 || l.at(-1)!.t - l[0]!.t < TREND_MIN_MS) return null;
    const mt = l.reduce((a, x) => a + x.t, 0) / l.length, mg = l.reduce((a, x) => a + x.gap, 0) / l.length;
    let n = 0, d = 0;
    for (const x of l) { n += (x.t - mt) * (x.gap - mg); d += (x.t - mt) ** 2; }
    return d ? (n / d) * 60_000 : null;
  }
  trend(slot: number): Trend | null {
    const r = this.rate(slot);
    return r === null ? null : r < -0.15 ? 'closing' : r > 0.15 ? 'opening' : 'steady';
  }
}
export type Tone = 'good' | 'warn' | 'plain';
export function gapWord(side: 'ahead' | 'behind', r: Row, sec: number | null, t: Trend | null): { word: string; tone: Tone } {
  if (r.inPit) return { word: 'in the pits', tone: 'plain' };
  if (side === 'ahead') return t === 'closing' ? { word: 'closing', tone: 'good' } : t === 'opening' ? { word: 'pulling away', tone: 'warn' } : { word: t ? 'holding' : '', tone: 'plain' };
  if (t === 'closing') return { word: 'closing', tone: 'warn' };
  if (sec !== null && Math.abs(sec) >= 5) return { word: 'safe', tone: 'plain' };
  return { word: t === 'opening' ? 'dropping back' : t ? 'holding' : '', tone: 'plain' };
}

/* ---- The race so far ---- */

export type TyreRun = { from: number; to: number; laps: number; bestSec: number | null; now: boolean };
/** Our laps split where tread went UP, i.e. fresh tyres went on. */
export function tyreRuns(h: History | null, slot: number | null): TyreRun[] {
  const wear = [...(h?.wear ?? [])].sort((a, b) => a.lap - b.lap);
  if (!wear.length) return [];
  const laps = (h?.cars?.find((c) => c.slotId === slot) ?? h?.cars?.find((c) => c.isPlayer))?.laps ?? [];
  const starts = [wear[0]!.lap];
  for (let i = 1; i < wear.length; i++) {
    const a = wear[i - 1]!, b = wear[i]!;
    if ((['fl', 'fr', 'rl', 'rr'] as const).some((k) => known(a[k]) && known(b[k]) && b[k] > a[k] + 0.05)) starts.push(b.lap);
  }
  const end = Math.max(wear.at(-1)!.lap, ...laps.map((l) => l.lap));
  return starts.map((from, i) => {
    const to = i + 1 < starts.length ? starts[i + 1]! - 1 : end;
    const times = laps.filter((l) => l.lap >= from && l.lap <= to).map((l) => l.lastSec).filter((s): s is number => known(s) && s > 0);
    return { from, to, laps: to - from + 1, bestSec: times.length ? Math.min(...times) : null, now: i === starts.length - 1 };
  });
}

/* ---- Map ---- */

/** Fit [x, z] points into a box. Z is flipped: plotted straight, every circuit is its own mirror image. */
export function fitTrack(points: number[][], w: number, h: number, margin = 14) {
  const xs = points.map((p) => p[0]!), zs = points.map((p) => p[1]!);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const k = Math.min((w - margin * 2) / Math.max(1, x1 - x0), (h - margin * 2) / Math.max(1, z1 - z0));
  const ox = (w - (x1 - x0) * k) / 2, oy = (h - (z1 - z0) * k) / 2;
  const at = (x: number, z: number): [number, number] => [ox + (x - x0) * k, oy + (z1 - z) * k];
  const onPath = (f: number): [number, number] => {
    const t = (((f % 1) + 1) % 1) * points.length, i = Math.floor(t) % points.length, j = (i + 1) % points.length, m = t - Math.floor(t);
    return at(points[i]![0]! + (points[j]![0]! - points[i]![0]!) * m, points[i]![1]! + (points[j]![1]! - points[i]![1]!) * m);
  };
  return {
    path: points.map((p, i) => { const [x, y] = at(p[0]!, p[1]!); return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`; }).join('') + 'Z',
    onPath,
    car: (c: MapCar): [number, number] | null =>
      typeof c.x === 'number' && typeof c.z === 'number' ? at(c.x, c.z) : typeof c.lapFraction === 'number' && c.lapFraction >= 0 ? onPath(c.lapFraction) : null,
  };
}
const CLASS: [string, string][] = [['hyper', '#ff5470'], ['lmh', '#ff5470'], ['lmdh', '#ff5470'], ['lmp2', '#4d7cfe'], ['lmp3', '#a78bfa'], ['gt3', '#35d07f'], ['gte', '#ffb020']];
export const classColor = (cls: string | undefined) => {
  const k = String(cls ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return CLASS.find(([c]) => k.includes(c))?.[1] ?? '#8aa0b8';
};

const wet = (f: Forecast) => known(f.rainChance) && f.rainChance >= 0.5;
/** One line on rain, or null when the forecast says nothing useful. */
export function rainLine(w: Weather | null | undefined): string | null {
  if (!w) return null;
  const slots = (w.forecast ?? []).filter((f) => known(f.minutesAhead)).sort((a, b) => a.minutesAhead! - b.minutesAhead!);
  if (known(w.rainIntensity) && w.rainIntensity > 0) {
    const dry = slots.find((f) => f.minutesAhead! > 0 && !wet(f));
    return dry ? `Raining. Should ease in about ${dry.minutesAhead} min` : 'Raining';
  }
  const next = slots.find(wet);
  if (next) return next.minutesAhead === 0 ? `${Math.round(next.rainChance! * 100)}% chance of rain now` : `${Math.round(next.rainChance! * 100)}% chance of rain in ${next.minutesAhead} min`;
  return slots.length ? `No rain expected for ${slots.at(-1)!.minutesAhead} min` : null;
}

/** Accepts the bare six characters too. '' when it cannot be a code. */
export function teamCode(raw: string): string {
  let c = raw.trim().toUpperCase();
  if (/^[A-Z2-9]{6}$/.test(c)) c = `APX-${c}`;
  return /^APX-[A-Z2-9]{6}$/.test(c) ? c : '';
}
export const firstName = (n: string | undefined | null) => (n ?? '').trim().split(/\s+/)[0] || 'Driver';
