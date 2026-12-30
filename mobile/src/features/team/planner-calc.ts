/**
 * The stint plan's arithmetic. The race projection is a port of the planner web
 * app's src/calc.ts (computeRace, availability, cover), so the phone and the web
 * app show the same times. Clash finding and fixing are the phone's own.
 * The desktop's electron/control-panel/planner-calc.js is held to the same answers by a test.
 * All times are UTC ms; `now` is passed in.
 */
export type Avail = 'Y' | 'M' | 'N';
export type TyreChange = 'none' | 'new4' | 'fronts' | 'rears' | 'left' | 'right';
export type PlanEvent = {
  id: string; team_id: string; name: string; car_number: string | null; start_at_utc: string; actual_start_at_utc: string | null;
  length_min: number; planned_stint_min: number; min_drivers_per_hour: number; max_continuous_min: number;
  strategy?: string | null; status: 'draft' | 'live' | 'finished';
  track_id?: string | null; class?: string | null; tyre_allocation?: number; tyres_left_override?: number | null;
  basis?: Basis | null; notes?: string | null; sent_at?: string | null;
};
export type Strategy = 'singles' | 'doubles' | 'triples' | 'triples_doubles_ends';
/** What the stint length was worked out from. `tank` and `perLap` share a unit: litres, or % of energy. */
export type Basis = { tank: number | null; perLap: number | null; lapSec: number | null; pitSec: number | null; tyreSec: number | null };
export type PlanDriver = { id: string; user_id: string | null; display_name: string; sort: number };
export type Availability = { event_id: string; driver_id: string; hour_index: number; value: Avail };
export type Stint = {
  id: string; event_id: string; seq: number; driver_id: string | null; planned_min: number; planned_tyre_set: number | null;
  actual_start_at: string | null; actual_end_at: string | null; laps: number | null; tyre_change: TyreChange | null;
  status: 'planned' | 'on_track' | 'done'; source?: string; extra_tyres?: number;
};
/** What the PC in the car last said: when it has to stop, and when the flag falls. */
export type LiveCar = { live_stint: string | null; live_at: string | null; box_at: string | null; flag_at: string | null; laps_left: number | null };
export type Bundle = { event: PlanEvent; drivers: PlanDriver[]; availability: Availability[]; stints: Stint[]; live?: Partial<LiveCar> | null };

export const MIN = 60_000, HOUR = 60 * MIN;
const FLAG_GRACE = MIN;
const ms = (iso: string | null | undefined) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
const bySeq = (s: Stint[]) => [...s].sort((a, b) => a.seq - b.seq);

export type PitWork = 'fuel_only' | 'fuel_tyres' | 'finish';
export type PlanRow = {
  stint: Stint; index: number; actualStart: number | null; actualEnd: number | null;
  start: number; end: number; beyondFinish: boolean; pitCall: PitWork;
};
export type Race = {
  rows: PlanRow[]; start: number; started: boolean; flagAt: number; over: boolean;
  current: number | null; next: number | null; avgStintMs: number;
  /** Set while the car itself says when it will stop. */
  live: { boxAt: number; lapsLeft: number | null } | null;
};
export const hoursOf = (e: PlanEvent) => Math.max(1, Math.ceil(e.length_min / 60));

/** What the car last said of itself counts for this long, and only for the stint it is on. */
const LIVE_FOR = 10 * MIN;
function liveOf(b: Bundle, now: number) {
  const l = b.live, at = ms(l?.live_at);
  if (!l || at === null || now - at > LIVE_FOR) return null;
  const on = b.stints.find((s) => s.status === 'on_track');
  return on && on.id === l.live_stint ? { boxAt: ms(l.box_at), flagAt: ms(l.flag_at), lapsLeft: l.laps_left ?? null } : null;
}

export function computeRace(b: Bundle, now: number): Race {
  const s = bySeq(b.stints);
  const stamped = ms(s[0]?.actual_start_at) ?? ms(b.event.actual_start_at_utc);
  const started = stamped !== null;
  const start = stamped ?? ms(b.event.start_at_utc) ?? 0;
  const live = liveOf(b, now), flagAt = live?.flagAt ?? start + b.event.length_min * MIN;
  const aStart: (number | null)[] = s.map((x, i) => ms(x.actual_start_at) ?? (i === 0 && started ? start : null));
  const aEnd: (number | null)[] = s.map((x, i) => ms(x.actual_end_at) ?? (x.status === 'done' ? ms(s[i + 1]?.actual_start_at) : null));
  for (let i = 1; i < s.length; i++) {
    if (aStart[i] === null && aEnd[i - 1] !== null && (s[i]!.status !== 'planned' || s[i - 1]!.status === 'done')) aStart[i] = aEnd[i - 1]!;
  }
  // The car's own fuel or energy says when this stint ends, once it is known.
  const on = s.findIndex((x) => x.status === 'on_track'), onAt = aStart[on] ?? null;
  const boxAt = live?.boxAt != null && onAt !== null && live.boxAt > onAt ? live.boxAt : null;
  // Later stints use the real average of finished ones; until one is done, this one's length by the car, else the planned length.
  const lengths = s.flatMap((x, i) => (x.status === 'done' && aStart[i] != null && aEnd[i] != null && aEnd[i]! > aStart[i]! ? [aEnd[i]! - aStart[i]!] : []));
  const avgStintMs = lengths.length ? lengths.reduce((a, x) => a + x, 0) / lengths.length
    : boxAt !== null && boxAt - onAt! >= (b.event.planned_stint_min * MIN) / 2 ? boxAt - onAt! : b.event.planned_stint_min * MIN;
  const rows: PlanRow[] = [];
  let prev = start;
  s.forEach((stint, i) => {
    const from = aStart[i] ?? (i === 0 ? start : prev);
    let end = aEnd[i] ?? (i === on && boxAt !== null ? boxAt : from + avgStintMs);
    // A stint that has overrun ends now at the earliest; everything after slides back.
    if (started && aEnd[i] === null && aStart[i] !== null && stint.status !== 'done') end = Math.max(end, Math.min(now, flagAt));
    prev = end;
    const after = s[i + 1];
    rows.push({
      stint, index: i, actualStart: aStart[i]!, actualEnd: aEnd[i]!, start: from, end, beyondFinish: from >= flagAt - FLAG_GRACE,
      pitCall: !after ? 'finish' : after.planned_tyre_set !== stint.planned_tyre_set ? 'fuel_tyres' : 'fuel_only',
    });
  });
  const todo = s.findIndex((x) => x.status !== 'done');
  const current = on >= 0 ? on : todo >= 0 ? todo : null;
  return { rows, start, started, flagAt, over: started && now >= flagAt, current, next: current !== null && current + 1 < s.length ? current + 1 : null, avgStintMs, live: boxAt === null ? null : { boxAt, lapsLeft: live!.lapsLeft } };
}

export const availabilityOf = (b: Bundle, driver: string | null, hour: number): Avail | null =>
  b.availability.find((a) => a.driver_id === driver && a.hour_index === hour)?.value ?? null;

export type Cover = { hour: number; at: number; yes: number; maybe: number; gap: boolean; level: 'ok' | 'thin' | 'gap' };
export function coverByHour(b: Bundle): Cover[] {
  const at = ms(b.event.start_at_utc) ?? 0;
  return Array.from({ length: hoursOf(b.event) }, (_, hour) => {
    const v = b.drivers.map((d) => availabilityOf(b, d.id, hour));
    const yes = v.filter((x) => x === 'Y').length, maybe = v.filter((x) => x === 'M').length;
    const need = b.event.min_drivers_per_hour, gap = yes + maybe < need;
    return { hour, at: at + hour * HOUR, yes, maybe, gap, level: yes >= need ? 'ok' : gap ? 'gap' : 'thin' };
  });
}

/** Race hour a moment falls in, counted from the start as the web app does. */
export const hourAt = (b: Bundle, race: Race, t: number) => Math.min(hoursOf(b.event) - 1, Math.max(0, Math.floor((t - race.start) / HOUR + 1e-9)));

/** A few minutes past the hour is drift in the projection, not a clash. */
const OVERLAP_MIN = 10 * MIN;
export type Away = { kind: 'leaves' | 'away'; at: number | null };
/** Is the driver marked "no" while this stint runs? Hours count from the start, as in the web app. */
export function awayDuring(b: Bundle, race: Race, driver: string | null, from: number, to: number): Away | null {
  if (!driver) return null;
  const end = Math.min(to, race.flagAt), n = hoursOf(b.event);
  const hour = (t: number) => hourAt(b, race, t);
  for (let h = hour(from); h <= hour(end - 1); h++) {
    if (availabilityOf(b, driver, h) !== 'N') continue;
    const s = Math.max(from, race.start + h * HOUR), e = Math.min(end, race.start + (h + 1) * HOUR);
    if (h !== hour(from) && e - s < OVERLAP_MIN) continue;
    if (h !== hour(from)) return { kind: 'leaves', at: race.start + h * HOUR };
    let back = h; while (back < n && availabilityOf(b, driver, back) === 'N') back++;
    // They went before this stint: say when they left, if they were ever there.
    let gone = h; while (gone > 0 && availabilityOf(b, driver, gone - 1) === 'N') gone--;
    return gone > 0 ? { kind: 'leaves', at: race.start + gone * HOUR } : { kind: 'away', at: back < n ? race.start + back * HOUR : null };
  }
  return null;
}

export type Clash =
  | { kind: 'away'; away: Away } | { kind: 'too_long'; min: number } | { kind: 'back_to_back' } | { kind: 'nobody' };
type Run = { driver: string | null; min: number; set: number | null };
const lengthMin = (r: PlanRow) => (r.actualEnd !== null || r.stint.status !== 'planned' ? (r.end - r.start) / MIN : r.stint.planned_min);
function step(prev: Run | null, r: PlanRow, driver: string | null): Run {
  const min = lengthMin(r), set = r.stint.planned_tyre_set;
  return driver && prev?.driver === driver ? { driver, min: prev.min + min, set } : { driver, min, set };
}
function clashOf(b: Bundle, race: Race, r: PlanRow, driver: string | null, prev: Run | null): Clash | null {
  if (!driver) return { kind: 'nobody' };
  const away = awayDuring(b, race, driver, r.start, r.end);
  if (away) return { kind: 'away', away };
  const run = step(prev, r, driver);
  if (prev?.driver !== driver) return null;
  if (run.min > b.event.max_continuous_min) return { kind: 'too_long', min: b.event.max_continuous_min };
  // Staying in on the same tyres is a planned double stint. New tyres and no swap is a slip.
  if (prev.set === null || r.stint.planned_tyre_set === null || prev.set !== r.stint.planned_tyre_set) return { kind: 'back_to_back' };
  return null;
}
/** Stints that can still be changed. */
export const isOpen = (race: Race, r: PlanRow) => r.stint.status === 'planned' && !r.beyondFinish && !race.over;

/** Problems with the stints still to come, by row index. */
export function findClashes(b: Bundle, race: Race): Map<number, Clash> {
  const out = new Map<number, Clash>();
  let run: Run | null = null;
  for (const r of race.rows) {
    const c = isOpen(race, r) ? clashOf(b, race, r, r.stint.driver_id, run) : null;
    if (c) out.set(r.index, c);
    run = step(run, r, r.stint.driver_id);
  }
  return out;
}
/** What would be wrong with this driver in this stint, the rest of the plan unchanged. */
export function clashIf(b: Bundle, race: Race, index: number, driver: string): Clash | null {
  let run: Run | null = null;
  for (const r of race.rows.slice(0, index)) run = step(run, r, r.stint.driver_id);
  return clashOf(b, race, race.rows[index]!, driver, run);
}

export type Change = { index: number; stintId: string; from: string | null; to: string };
export type Fix = { changes: Change[]; left: number };
/**
 * The fewest driver changes that clear the clashes. Dynamic programming over
 * (who is in the car, how long for): a clash costs far more than a change, a
 * "maybe" hour costs a little, and ties go to whoever has driven least.
 */
export function fixClashes(b: Bundle, race: Race): Fix {
  if (!findClashes(b, race).size) return { changes: [], left: 0 };
  const driven = new Map<string, number>();
  for (const r of race.rows) if (r.stint.status !== 'planned' && r.stint.driver_id) driven.set(r.stint.driver_id, (driven.get(r.stint.driver_id) ?? 0) + lengthMin(r));
  const most = Math.max(1, ...driven.values());
  type Node = { run: Run | null; cost: number; picks: (string | null)[] };
  let layer = new Map<string, Node>([['', { run: null, cost: 0, picks: [] }]]);
  for (const r of race.rows) {
    const next = new Map<string, Node>();
    const open = isOpen(race, r);
    const options = open ? b.drivers.map((d) => d.id) : [r.stint.driver_id];
    if (open && !options.length) options.push(r.stint.driver_id);
    for (const n of layer.values()) for (const d of options) {
      let cost = n.cost;
      if (open && d) {
        const c = clashOf(b, race, r, d, n.run);
        if (c) cost += c.kind === 'back_to_back' ? 400 : 1000;
        if (d !== r.stint.driver_id) cost += 10 + (driven.get(d) ?? 0) / most;
        const v = availabilityOf(b, d, hourAt(b, race, r.start));
        cost += v === 'M' ? 4 : v === null ? 2 : 0;
      }
      const run = step(n.run, r, d), key = `${run.driver}|${Math.round(run.min)}|${run.set}`;
      const old = next.get(key);
      if (!old || cost < old.cost) next.set(key, { run, cost, picks: [...n.picks, d] });
    }
    layer = next;
  }
  const best = [...layer.values()].reduce((a, x) => (x.cost < a.cost ? x : a));
  const changes = race.rows.flatMap((r, i) => (best.picks[i] && best.picks[i] !== r.stint.driver_id ? [{ index: i, stintId: r.stint.id, from: r.stint.driver_id, to: best.picks[i]! }] : []));
  const after = applyChanges(b, changes);
  return { changes, left: findClashes(after, { ...race, rows: race.rows.map((r) => ({ ...r, stint: after.stints.find((s) => s.id === r.stint.id)! })) }).size };
}
export const applyChanges = (b: Bundle, changes: Change[]): Bundle =>
  ({ ...b, stints: b.stints.map((s) => { const c = changes.find((x) => x.stintId === s.id); return c ? { ...s, driver_id: c.to } : s; }) });

/** The race that matters: running, else next to start, else the last one. */
export function pickEvent<E extends Pick<PlanEvent, 'start_at_utc' | 'actual_start_at_utc' | 'length_min' | 'status'>>(events: E[], now: number): E | null {
  const from = (e: E) => ms(e.actual_start_at_utc) ?? ms(e.start_at_utc) ?? 0;
  const end = (e: E) => from(e) + e.length_min * MIN;
  const running = events.filter((e) => e.status === 'live' && end(e) > now - HOUR).sort((a, b) => from(b) - from(a))[0];
  if (running) return running;
  const ahead = events.filter((e) => e.status !== 'finished' && end(e) > now).sort((a, b) => from(a) - from(b))[0];
  return ahead ?? [...events].sort((a, b) => from(b) - from(a))[0] ?? null;
}
export const nextAvail = (v: Avail | null): Avail => (v === 'Y' ? 'M' : v === 'M' ? 'N' : 'Y');

/* ---- Making a plan ---- */
/** Full laps on a tank, and the minutes from one stop to the next including the stop. Null until the numbers are there. */
export function stintLength(b: Basis): { laps: number; min: number } | null {
  if (!b.tank || !b.perLap || !b.lapSec) return null;
  const laps = Math.floor(b.tank / b.perLap + 1e-9);
  const min = Math.round((laps * b.lapSec + (b.pitSec ?? 0) + (b.tyreSec ?? 0)) / 60);
  return laps >= 1 && min >= 5 && min <= 600 ? { laps, min } : null;
}
/** Stints on each set of tyres. */
export function strategyBlocks(strategy: Strategy, n: number): number[] {
  if (n <= 0) return [];
  if (strategy !== 'triples_doubles_ends') {
    const size = strategy === 'singles' ? 1 : strategy === 'doubles' ? 2 : 3;
    const blocks = Array.from({ length: Math.ceil(n / size) }, (_, i) => Math.min(size, n - i * size));
    // Two doubles rather than a triple and a lonely single.
    if (size === 3 && blocks.length > 1 && blocks.at(-1) === 1) blocks.splice(-2, 2, 2, 2);
    return blocks;
  }
  if (n <= 4) return n <= 2 ? [n] : [2, n - 2];
  const middle: number[] = Array<number>(Math.floor((n - 4) / 3)).fill(3), rest = (n - 4) % 3;
  if (rest === 2) middle.push(2);
  if (rest === 1) { if (middle.length) middle.splice(-1, 1, 2, 2); else middle.push(1); }
  return [2, ...middle, 2];
}
/** The longest run on one set that one driver may do. */
export const usualStrategy = (e: Pick<PlanEvent, 'planned_stint_min' | 'max_continuous_min'>): Strategy =>
  (e.planned_stint_min * 2 <= e.max_continuous_min ? 'doubles' : 'singles');

export type DraftStint = Pick<Stint, 'seq' | 'driver_id' | 'planned_min' | 'planned_tyre_set'>;
/** A first plan, ported from the web app: one driver per set of tyres, in turn, whoever is free for those hours first and least driven next. */
export function generateDraft(b: Bundle, strategy: Strategy): DraftStint[] {
  const { length_min, planned_stint_min } = b.event;
  const drivers = [...b.drivers].sort((x, y) => x.sort - y.sort), driven = new Map<string, number>(), out: DraftStint[] = [];
  let pointer = 0, elapsed = 0;
  strategyBlocks(strategy, Math.max(1, Math.ceil(length_min / planned_stint_min))).forEach((size, set) => {
    const min = size * planned_stint_min, hours = new Set<number>();
    for (let t = elapsed; t < elapsed + min; t += 15) hours.add(Math.min(hoursOf(b.event) - 1, Math.floor(t / 60)));
    let pick: PlanDriver | null = null, best = -Infinity;
    for (let k = 0; k < drivers.length; k++) {
      const d = drivers[(pointer + k) % drivers.length]!;
      if (drivers.length > 1 && d.id === out.at(-1)?.driver_id) continue;
      let free = 0;
      for (const h of hours) { const v = availabilityOf(b, d.id, h); free += v === 'Y' ? 2 : v === 'M' ? 1 : v === 'N' ? -10 : 0; }
      const score = free * 1000 - (driven.get(d.id) ?? 0);
      if (score > best) { best = score; pick = d; }
    }
    if (pick) { pointer = (drivers.indexOf(pick) + 1) % drivers.length; driven.set(pick.id, (driven.get(pick.id) ?? 0) + min); }
    for (let k = 0; k < size; k++) out.push({ seq: out.length + 1, driver_id: pick?.id ?? null, planned_min: planned_stint_min, planned_tyre_set: set + 1 });
    elapsed += min;
  });
  return out;
}

type StintPlan = DraftStint & { id: string };
const planOf = ({ id, seq, driver_id, planned_min, planned_tyre_set }: Stint): StintPlan => ({ id, seq, driver_id, planned_min, planned_tyre_set });
/** A race that got longer, shorter, or changed its stint length before the start: the drivers already picked stay, new stints are nobody's. */
export function resizePlan(b: Bundle): DraftStint[] {
  const s = bySeq(b.stints).map(planOf), min = b.event.planned_stint_min;
  return Array.from({ length: Math.max(1, Math.ceil(b.event.length_min / min)) }, (_, i) => (s[i]
    ? { ...s[i], seq: i + 1, planned_min: min }
    : { seq: i + 1, driver_id: null, planned_min: min, planned_tyre_set: (s.at(-1)?.planned_tyre_set ?? 0) + i - s.length + 1 }));
}
/** New tyres before a stint, or the ones already on. Later stints keep their own choice, so their set numbers move along. */
export function setTyres(b: Bundle, index: number, fresh: boolean): StintPlan[] {
  const s = bySeq(b.stints).map(planOf), was = s.map((x) => x.planned_tyre_set);
  for (let i = index; i < s.length; i++) {
    const before = s[i - 1]?.planned_tyre_set ?? (i ? 1 : 0), change = i === index ? fresh : was[i] !== was[i - 1];
    s[i]!.planned_tyre_set = i === 0 ? 1 : before + (change ? 1 : 0);
  }
  return s.filter((x, i) => x.planned_tyre_set !== was[i]);
}

/* ---- During the race ---- */
export type Tyres = { left: number; needed: number; /** Row of the first planned stop there are no tyres for. */ shortAt: number | null };
/** Tyres left against the stops still planned before the flag. Null when the race has no limit. */
export function tyresOf(b: Bundle, race: Race): Tyres | null {
  const all = b.event.tyre_allocation ?? 0;
  if (!all) return null;
  const done = race.rows.map((r) => r.stint).filter((s) => s.status === 'done');
  const full = done.filter((s) => s.tyre_change === 'new4').length, half = done.filter((s) => s.tyre_change && s.tyre_change !== 'none' && s.tyre_change !== 'new4').length;
  const extra = race.rows.reduce((n, r) => n + (r.stint.extra_tyres ?? 0), 0);
  const left = b.event.tyres_left_override ?? all - 4 * (1 + full) - 2 * half - extra;
  const stops = race.rows.filter((r) => r.stint.status !== 'done' && !r.beyondFinish && r.pitCall === 'fuel_tyres');
  const short = stops[Math.floor(Math.max(0, left) / 4)];
  return { left, needed: 4 * stops.length, shortAt: short ? short.index + 1 : null };
}
/** Minutes behind the planned timetable at the last stop made, or at the next one when the car says when; negative is ahead. */
export function lateBy(race: Race): number {
  let planned = 0, late = 0;
  for (const r of race.rows) { planned += r.stint.planned_min; if (r.actualEnd !== null || (race.live && r.index === race.current)) late = Math.round((r.end - race.start) / MIN - planned); }
  return late;
}
/** Minutes of the race after the last planned stint. */
export function uncovered(race: Race): number {
  const end = race.rows.at(-1)?.end;
  return end === undefined || end >= race.flagAt - FLAG_GRACE ? 0 : Math.round((race.flagAt - end) / MIN);
}
/** Each time a driver gets in from now on. Back to back stints are one run. */
export function runsOf(race: Race, driver: string): PlanRow[] {
  return race.rows.filter((r) => r.stint.driver_id === driver && r.stint.status === 'planned' && !r.beyondFinish && race.rows[r.index - 1]?.stint.driver_id !== driver);
}
