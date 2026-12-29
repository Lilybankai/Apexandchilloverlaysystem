/**
 * The stint plan's arithmetic. The race projection is a port of the planner web
 * app's src/calc.ts (computeRace, availability, cover), so the phone and the web
 * app show the same times. Clash finding and fixing are the phone's own.
 * All times are UTC ms; `now` is passed in.
 */
export type Avail = 'Y' | 'M' | 'N';
export type TyreChange = 'none' | 'new4' | 'fronts' | 'rears' | 'left' | 'right';
export type PlanEvent = {
  id: string; team_id: string; name: string; car_number: string | null; start_at_utc: string; actual_start_at_utc: string | null;
  length_min: number; planned_stint_min: number; min_drivers_per_hour: number; max_continuous_min: number;
  strategy?: string | null; status: 'draft' | 'live' | 'finished';
};
export type PlanDriver = { id: string; user_id: string | null; display_name: string; sort: number };
export type Availability = { event_id: string; driver_id: string; hour_index: number; value: Avail };
export type Stint = {
  id: string; event_id: string; seq: number; driver_id: string | null; planned_min: number; planned_tyre_set: number | null;
  actual_start_at: string | null; actual_end_at: string | null; laps: number | null; tyre_change: TyreChange | null;
  status: 'planned' | 'on_track' | 'done'; source?: string;
};
export type Bundle = { event: PlanEvent; drivers: PlanDriver[]; availability: Availability[]; stints: Stint[] };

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
};
export const hoursOf = (e: PlanEvent) => Math.max(1, Math.ceil(e.length_min / 60));

export function computeRace(b: Bundle, now: number): Race {
  const s = bySeq(b.stints);
  const stamped = ms(s[0]?.actual_start_at) ?? ms(b.event.actual_start_at_utc);
  const started = stamped !== null;
  const start = stamped ?? ms(b.event.start_at_utc) ?? 0;
  const flagAt = start + b.event.length_min * MIN;
  const aStart: (number | null)[] = s.map((x, i) => ms(x.actual_start_at) ?? (i === 0 && started ? start : null));
  const aEnd: (number | null)[] = s.map((x, i) => ms(x.actual_end_at) ?? (x.status === 'done' ? ms(s[i + 1]?.actual_start_at) : null));
  for (let i = 1; i < s.length; i++) {
    if (aStart[i] === null && aEnd[i - 1] !== null && (s[i]!.status !== 'planned' || s[i - 1]!.status === 'done')) aStart[i] = aEnd[i - 1]!;
  }
  // Projections use the real average of finished stints, the planned length until one is done.
  const lengths = s.flatMap((x, i) => (x.status === 'done' && aStart[i] != null && aEnd[i] != null && aEnd[i]! > aStart[i]! ? [aEnd[i]! - aStart[i]!] : []));
  const avgStintMs = lengths.length ? lengths.reduce((a, x) => a + x, 0) / lengths.length : b.event.planned_stint_min * MIN;
  const rows: PlanRow[] = [];
  let prev = start;
  s.forEach((stint, i) => {
    const from = aStart[i] ?? (i === 0 ? start : prev);
    let end = aEnd[i] ?? from + avgStintMs;
    // A stint that has overrun ends now at the earliest; everything after slides back.
    if (started && aEnd[i] === null && aStart[i] !== null && stint.status !== 'done') end = Math.max(end, Math.min(now, flagAt));
    prev = end;
    const after = s[i + 1];
    rows.push({
      stint, index: i, actualStart: aStart[i]!, actualEnd: aEnd[i]!, start: from, end, beyondFinish: from >= flagAt - FLAG_GRACE,
      pitCall: !after ? 'finish' : after.planned_tyre_set !== stint.planned_tyre_set ? 'fuel_tyres' : 'fuel_only',
    });
  });
  const on = s.findIndex((x) => x.status === 'on_track'), todo = s.findIndex((x) => x.status !== 'done');
  const current = on >= 0 ? on : todo >= 0 ? todo : null;
  return { rows, start, started, flagAt, over: started && now >= flagAt, current, next: current !== null && current + 1 < s.length ? current + 1 : null, avgStintMs };
}

export const availabilityOf = (b: Bundle, driver: string | null, hour: number): Avail | null =>
  b.availability.find((a) => a.driver_id === driver && a.hour_index === hour)?.value ?? null;

export type Cover = { hour: number; at: number; yes: number; maybe: number; gap: boolean };
export function coverByHour(b: Bundle): Cover[] {
  const at = ms(b.event.start_at_utc) ?? 0;
  return Array.from({ length: hoursOf(b.event) }, (_, hour) => {
    const v = b.drivers.map((d) => availabilityOf(b, d.id, hour));
    const yes = v.filter((x) => x === 'Y').length, maybe = v.filter((x) => x === 'M').length;
    return { hour, at: at + hour * HOUR, yes, maybe, gap: yes + maybe < b.event.min_drivers_per_hour };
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
