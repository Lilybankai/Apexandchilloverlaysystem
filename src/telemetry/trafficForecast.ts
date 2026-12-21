/**
 * @file src/telemetry/trafficForecast.ts
 * @module telemetry/trafficForecast
 *
 * **The traffic forecast for the lap** — said once as the driver starts a lap
 * in a multiclass session:
 *
 * - "Two Hypercars will come through this lap."
 * - "One LMP2 will catch you late in the lap."
 * - "One Hypercar may catch you late in the lap."      (on the boundary)
 * - "Two Hypercars will come through this lap, maybe one more."
 * - "Clear lap, no faster traffic behind." / "Clear for the next three laps."
 * - mid-lap, only when the picture changed: "Update — one Hypercar will catch
 *   you before the end of the lap."
 *
 * A tester's request: "trigger at the start of the lap or mid lap, to let us
 * know how many faster cars are going to be passing us this lap, or when we
 * have clean laps of no faster car traffic."
 *
 * It is the long-range sibling of `trafficCalls.ts`. That module watches the
 * last few seconds of an approach and says where the car IS; this one looks a
 * whole lap ahead and only ever COUNTS — it never speaks a time.
 *
 * ## The projection
 * For every faster-class car on the road (not in the pits, not retired):
 *
 * 1. **How far behind**, as seconds of the player's own lap: the time the
 *    player takes from where the car is now, the long way round if need be, to
 *    where the player is — read off the player's last clean lap
 *    ({@link LapClock.behind}), so a hairpin and a straight are both worth
 *    what they really cost. Before a clean lap exists: lap fraction × lap time.
 * 2. **How fast it closes**: its lap time against the player's,
 *    `(T_me − T_car) / T_car` seconds gained per second — the lap-average
 *    rate, which is the right one over most of a lap (the corner-by-corner
 *    swings that ruin a 6-second countdown average out over 60).
 * 3. **When it arrives**: gap ÷ rate, against the time left in the lap.
 *
 * ## The margins — a wrong "clear lap" is the worst thing this can say
 * - **Counted** ("will come through"): it arrives even if it closes
 *   {@link ARRIVE_REL} slower than its pace says, plus {@link ARRIVE_ABS_SEC}.
 * - **Clear**: every faster car on the road, taken at the FASTER of its best
 *   lap and its recent average, would still need {@link CLEAR_REL} less time
 *   than projected, minus {@link CLEAR_ABS_SEC}, to arrive. And nothing is
 *   unknown: a faster-class car on track with no lap time and no class pace to
 *   borrow, or a class whose pace cannot be ranked, means no "clear" at all.
 * - **In between** ("may catch you late in the lap"): said hedged, and not
 *   counted. With a Hypercar 13% quicker than a GT3 on a 110 s lap that is a
 *   car 15–24 s behind at the line.
 * - "Clear for the next N laps" is capped at {@link MAX_CLEAR_LAPS}, and at ONE
 *   lap while any faster-class car is in the pits — it can rejoin anywhere.
 *
 * ## Which class is "faster"
 * LMU's own class order (`carClass.ts`) when both classes are on it. Otherwise
 * — iRacing's and RaceRoom's class names, a mod class — by pace: the other
 * class's best lap in the session is at least {@link CLASS_PACE_MARGIN}
 * quicker than the player's class's. No laps to compare means "unknown", which
 * is never counted and always blocks a "clear".
 *
 * ## When it speaks
 * At the start/finish line, once the trigger layer's gate is free — so in a
 * race it lands a second or two into the lap, and in practice or qualifying it
 * follows the lap-time call by ~15 s (the verdict is recomputed for what is
 * left of the lap). Never in the pits, on the pit-exit part of an out lap,
 * under yellow, in a single-class session or from the fastest class.
 * - Traffic is said every lap it applies — except when every car in it has
 *   already been named by the blue flag or the timed call, or is within
 *   {@link KNOWN_GAP_SEC} (the driver is looking at it).
 * - "Clear" is said when the state changes (the first lap of a run, the lap
 *   after traffic) and then not again until the laps it promised are up
 *   (never sooner than {@link CLEAR_REPEAT_LAPS}).
 * - Mid-lap ({@link MID_FROM_FRAC}–{@link MID_UNTIL_FRAC}) it speaks only to
 *   correct itself: a faster car now certain to arrive that the line call did
 *   not include — one out of the pits, usually.
 *
 * Pure and headless like its siblings: no audio, no I/O, no clock of its own.
 */

import { UNKNOWN_VALUE } from './types';
import type { StandingEntry, TelemetryFrame } from './types';
import { classRank, CLASS_ORDER, isFasterClass, normalizeClass } from './carClass';
import { LapClock, spokenClass } from './trafficCalls';

/* -------------------------------------------------------------------------- */
/*  Tunables                                                                    */
/* -------------------------------------------------------------------------- */

/** Counted: arrives even closing this much slower than its pace says… */
export const ARRIVE_REL = 0.15;
/** …plus this many seconds. */
export const ARRIVE_ABS_SEC = 3;
/** Clear: would not arrive even closing this much faster than its best pace says… */
export const CLEAR_REL = 0.25;
/** …minus this many seconds. */
export const CLEAR_ABS_SEC = 5;
/** "Clear for the next N laps" never promises more than this. */
export const MAX_CLEAR_LAPS = 3;
/** A "clear" is not repeated sooner than this many laps (or the laps it promised). */
export const CLEAR_REPEAT_LAPS = 3;
/** A class is faster BY PACE when its best lap is this fraction quicker (unranked classes only). */
export const CLASS_PACE_MARGIN = 0.02;
/** A car this close behind is one the driver already knows about, seconds. */
export const KNOWN_GAP_SEC = 1.5;
/** The line call may be delivered until this far round the lap. */
export const DELIVER_UNTIL_FRAC = 0.45;
/** The mid-lap correction window. */
export const MID_FROM_FRAC = 0.5;
export const MID_UNTIL_FRAC = 0.75;
/** A mid-lap correction leaves cars this close to the blue flag, seconds. */
export const MID_MIN_GAP_SEC = 3;
/**
 * "Early" / "mid-lap" / "late": where round the lap the lone counted car is
 * projected to arrive. The zones leave gaps between them, so a projection
 * 15% out still lands in the part of the lap that was named; in a gap the
 * line just says "this lap".
 */
export const EARLY_UNTIL_FRAC = 0.28;
export const MID_ZONE_FRAC: readonly [number, number] = [0.4, 0.55];
export const LATE_FROM_FRAC = 0.66;

/* -------------------------------------------------------------------------- */
/*  Types                                                                       */
/* -------------------------------------------------------------------------- */

/** One faster-class car projected to reach the player. */
export interface ForecastArrival {
  slotId: number;
  /** The class as the radio says it ("Hypercar", "LMP2", "GTP"). */
  label: string;
  /** How far behind it is now, seconds of the player's lap. */
  gapSec: number;
  /** Seconds until it arrives, at its nominal pace. */
  tauSec: number;
}

/** The whole picture for what is left of the player's lap. */
export interface LapForecast {
  /**
   * - `none` — no faster class in this session (single class, or the player
   *   is in the fastest one): nothing is ever said.
   * - `unknown` — there is one, but the data cannot support a statement.
   * - `traffic` — at least one car arrives, or may.
   * - `clear` — nothing arrives, with margin.
   */
  verdict: 'none' | 'unknown' | 'traffic' | 'clear';
  /** Counted: arrives this lap with margin, nearest first. */
  definite: ForecastArrival[];
  /** On the boundary: said hedged, never counted. */
  maybe: ForecastArrival[];
  /** Laps (this one included) with no faster traffic, `1`..{@link MAX_CLEAR_LAPS}; 0 unless clear. */
  clearLaps: number;
  /** Where in the lap the lone counted car arrives, when it falls squarely in a zone. */
  when: '' | 'early' | 'mid' | 'late';
}

/** What the trigger layer lends the forecaster. */
export interface ForecastHost {
  /** Offer the call to the gates; `true` when it was taken into the buffer. */
  offer(detail: string, facts: Record<string, string | number | boolean>): boolean;
  /** Whether a call offered now would go out alone and clear the global gate. */
  canOffer(nowMs: number): boolean;
  /** Whether this car has already been named by the blue flag or the timed call. */
  claims(slotId: number): boolean;
}

/** The driver's two switches. */
export interface ForecastOptions {
  /** The forecast as a whole. */
  enabled: boolean;
  /** Whether "clear lap" is announced too. */
  clearLaps: boolean;
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function known(n: number | undefined | null): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

function lapTime(n: number | undefined | null): number | undefined {
  return known(n) && n > 20 && n < 900 ? n : undefined;
}

/** The pace a car is running: the recent average when believable, else its best (as trafficCalls). */
function nominalPace(row: StandingEntry): number | undefined {
  const best = lapTime(row.bestLapSec);
  const avg = lapTime(row.avg5Sec);
  if (avg !== undefined && (best === undefined || avg <= best * 1.1)) return avg;
  return best;
}

/** The quickest this car has shown it can go — what a "clear" must survive. */
function fastPace(row: StandingEntry): number | undefined {
  const best = lapTime(row.bestLapSec);
  const avg = lapTime(row.avg5Sec);
  if (best !== undefined && avg !== undefined) return Math.min(best, avg);
  return best ?? avg;
}

/** Sims whose class names are their own and must not go through LMU's aliases. */
function ownClassNames(source: string | undefined): boolean {
  return source === 'iracing' || source === 'r3e';
}

/** The key two cars share when they are in the same class, or undefined. */
function classKey(raw: string | undefined, source: string | undefined): string | undefined {
  if (ownClassNames(source)) {
    const t = (raw ?? '').trim();
    return t || undefined;
  }
  return normalizeClass(raw);
}

/** A class as the radio says it. */
function classLabel(key: string, source: string | undefined): string {
  if (ownClassNames(source)) return key.replace(/\s+class$/i, '');
  return spokenClass(key);
}

function ranked(key: string): boolean {
  return classRank(key) < CLASS_ORDER.length;
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const countWord = (n: number): string => COUNT_WORDS[n] ?? String(n);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/* -------------------------------------------------------------------------- */
/*  The projection                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Forecast what is left of the player's lap from one frame. Pure: the same
 * frame and lap clock always give the same answer.
 */
export function forecastLap(frame: TelemetryFrame, clock: LapClock | null): LapForecast {
  const out: LapForecast = { verdict: 'none', definite: [], maybe: [], clearLaps: 0, when: '' };
  const standings = frame.standings ?? [];
  const me = standings.find((e) => e.isPlayer);
  const src = frame.source;
  const myKey = classKey(me?.carClass, src);
  if (!me || !myKey) return out;

  // Each class's quickest lap in the session: ranks unranked classes, and
  // stands in for a car that has not set a time of its own.
  const classBest = new Map<string, number>();
  for (const e of standings) {
    if (e.retired === true) continue;
    const key = classKey(e.carClass, src);
    const p = fastPace(e);
    if (!key || p === undefined) continue;
    const cur = classBest.get(key);
    if (cur === undefined || p < cur) classBest.set(key, p);
  }
  const relation = (key: string): 'faster' | 'not' | 'unknown' => {
    if (ranked(key) && ranked(myKey)) return isFasterClass(key, myKey) ? 'faster' : 'not';
    const theirs = classBest.get(key);
    const mine = classBest.get(myKey);
    if (theirs === undefined || mine === undefined) return 'unknown';
    return theirs <= mine * (1 - CLASS_PACE_MARGIN) ? 'faster' : 'not';
  };

  const fMe = me.lapFraction;
  const tMe = nominalPace(me) ?? classBest.get(myKey);
  let anyFaster = false;
  let unknown = !known(fMe) || fMe < 0 || fMe > 1 || tMe === undefined;
  let pitFaster = 0;
  let minClear = Infinity;
  const horizon = tMe !== undefined && known(fMe) ? tMe * (1 - fMe) : 0;
  const useClock = clock !== null && clock.ready();
  let lone: ForecastArrival | null = null;

  for (const e of standings) {
    if (e.isPlayer || e.retired === true) continue;
    const key = classKey(e.carClass, src);
    if (!key || key === myKey) continue;
    const rel = relation(key);
    if (rel === 'unknown') {
      // A class we cannot rank, out on the road: no "clear" while it is there.
      if (!e.inPit) unknown = true;
      continue;
    }
    if (rel !== 'faster') continue;
    anyFaster = true;
    if (e.inPit) {
      pitFaster++;
      continue;
    }
    if (unknown && (tMe === undefined || !known(fMe))) continue;
    const fCar = e.lapFraction;
    const tNom = nominalPace(e) ?? classBest.get(key);
    const tFast = fastPace(e) ?? classBest.get(key);
    if (!known(fCar) || fCar < 0 || fCar > 1 || tNom === undefined || tFast === undefined) {
      unknown = true;
      continue;
    }
    const me0 = fMe as number;
    const t0 = tMe as number;
    let gap = useClock ? (clock as LapClock).behind(fCar, me0) : null;
    if (gap === null) gap = ((((me0 - fCar) % 1) + 1) % 1) * t0;
    const rNom = (t0 - tNom) / tNom;
    const rFast = (t0 - Math.min(tFast, tNom)) / Math.min(tFast, tNom);
    const tauNom = rNom > 0 ? gap / rNom : Infinity;
    const tauFast = rFast > 0 ? gap / rFast : Infinity;
    const clearAt = tauFast * (1 - CLEAR_REL) - CLEAR_ABS_SEC;
    if (clearAt < minClear) minClear = clearAt;
    const arrival: ForecastArrival = { slotId: e.slotId, label: classLabel(key, src), gapSec: gap, tauSec: tauNom };
    if (tauNom * (1 + ARRIVE_REL) + ARRIVE_ABS_SEC <= horizon) out.definite.push(arrival);
    else if (clearAt <= horizon) out.maybe.push({ ...arrival, tauSec: Math.min(tauNom, tauFast) });
  }

  if (!anyFaster) return out; // verdict 'none'
  out.definite.sort((a, b) => a.tauSec - b.tauSec);
  out.maybe.sort((a, b) => a.tauSec - b.tauSec);
  if (out.definite.length > 0 || out.maybe.length > 0) {
    out.verdict = 'traffic';
    if (out.definite.length === 1 && out.maybe.length === 0) lone = out.definite[0]!;
    if (lone && tMe !== undefined && known(fMe)) {
      const at = fMe + lone.tauSec / tMe;
      if (at <= EARLY_UNTIL_FRAC) out.when = 'early';
      else if (at >= LATE_FROM_FRAC) out.when = 'late';
      else if (at >= MID_ZONE_FRAC[0] && at <= MID_ZONE_FRAC[1]) out.when = 'mid';
    }
    return out;
  }
  if (unknown || tMe === undefined) {
    out.verdict = 'unknown';
    return out;
  }
  out.verdict = 'clear';
  const laps = minClear === Infinity ? MAX_CLEAR_LAPS : Math.floor((minClear - horizon) / tMe) + 1;
  out.clearLaps = Math.max(1, Math.min(pitFaster > 0 ? 1 : MAX_CLEAR_LAPS, laps));
  return out;
}

/* -------------------------------------------------------------------------- */
/*  The forecaster                                                              */
/* -------------------------------------------------------------------------- */

type Belief =
  | { kind: 'clear'; repeatAtLap: number }
  | { kind: 'traffic'; lap: number; slots: Set<number> };

/**
 * Feed it every frame; it offers at most one line a lap (plus the rare
 * mid-lap correction) through the host. Stateful; {@link reset} on a session
 * change. A line counts as said only once the host reports it
 * {@link delivered} — an offer that lost the coalesce or the gate is retried
 * while the lap is still young.
 */
export class TrafficForecaster {
  private readonly clock = new LapClock();
  private opts: ForecastOptions = { enabled: true, clearLaps: true };
  private prevFrac: number | undefined;
  private lapIdx = 0;
  /** The line call for this lap is still owed. */
  private due = false;
  /** The mid-lap check for this lap is finished. */
  private midDone = true;
  /** What the driver currently understands, from what was last said. */
  private belief: Belief | null = null;
  /** What becomes the belief once the pending offer is delivered. */
  private offered: { belief: Belief; mid: boolean } | null = null;

  public setOptions(opts: Partial<ForecastOptions>): void {
    this.opts = {
      enabled: typeof opts.enabled === 'boolean' ? opts.enabled : this.opts.enabled,
      clearLaps: typeof opts.clearLaps === 'boolean' ? opts.clearLaps : this.opts.clearLaps,
    };
  }

  public reset(): void {
    this.clock.reset();
    this.prevFrac = undefined;
    this.lapIdx = 0;
    this.due = false;
    this.midDone = true;
    this.belief = null;
    this.offered = null;
  }

  /** The host emitted our offer as a cue's lead: the driver has been told. */
  public delivered(): void {
    if (!this.offered) return;
    this.belief = this.offered.belief;
    if (this.offered.mid) this.midDone = true;
    else this.due = false;
    this.offered = null;
  }

  /** Advance one frame. */
  public update(frame: TelemetryFrame, nowMs: number, host: ForecastHost): void {
    const s = frame.session;
    const standings = frame.standings ?? [];
    const me = standings.find((e) => e.isPlayer);
    const pitPhase = frame.player?.pit?.phase ?? 'none';
    const inPit = me?.inPit === true || pitPhase !== 'none' || frame.relative?.find((r) => r.isPlayer)?.inPit === true;
    const green = s.phase === 'green' && s.notStarted !== true;
    this.clock.observe(me?.lapFraction, frame.player?.lap?.current, inPit || !green);

    const frac = me?.lapFraction;
    // A frame with no position for the player (LMU drops it for a moment at
    // the line) is skipped, not treated as news: the last known one stands.
    if (me && !known(frac) && !inPit && green) return;
    const crossed = known(frac) && known(this.prevFrac) && this.prevFrac - frac > 0.5;
    this.prevFrac = known(frac) ? frac : undefined;

    if (!me || inPit || !green || !known(frac)) {
      // In the pits or under a flag nothing said before still stands.
      this.due = false;
      this.midDone = true;
      this.offered = null;
      this.belief = null;
      return;
    }
    if (crossed) {
      this.lapIdx++;
      this.due = true;
      this.midDone = false;
      this.offered = null;
    }
    if (!this.opts.enabled) {
      this.due = false;
      this.midDone = true;
      return;
    }

    if (this.due) {
      if (frac > DELIVER_UNTIL_FRAC) {
        this.due = false; // the gate never opened: too late to call it the lap's forecast
        return;
      }
      if (!host.canOffer(nowMs)) return;
      this.lineCall(frame, host);
      return;
    }
    if (!this.midDone) {
      if (frac > MID_UNTIL_FRAC) {
        this.midDone = true;
        return;
      }
      if (frac < MID_FROM_FRAC || !host.canOffer(nowMs)) return;
      this.midCall(frame, host);
    }
  }

  /** The start-of-lap verdict: decide what (if anything) to say, and offer it. */
  private lineCall(frame: TelemetryFrame, host: ForecastHost): void {
    const f = forecastLap(frame, this.clock);
    if (f.verdict === 'none') {
      this.due = false;
      this.midDone = true; // nothing faster exists: nothing to correct either
      return;
    }
    if (f.verdict === 'unknown') {
      this.belief = null; // keep trying while the lap is young — data settles
      return;
    }
    if (f.verdict === 'traffic') {
      const all = [...f.definite, ...f.maybe];
      const belief: Belief = { kind: 'traffic', lap: this.lapIdx, slots: new Set(all.map((a) => a.slotId)) };
      // Every car already named on the radio, or in the mirrors: nothing new.
      if (all.every((a) => a.gapSec < KNOWN_GAP_SEC || host.claims(a.slotId))) {
        this.belief = belief;
        this.due = false;
        return;
      }
      const facts = arrivalFacts('traffic', f.definite, f.maybe, f.when);
      if (host.offer(`traffic forecast — ${f.definite.length} this lap, ${f.maybe.length} maybe`, facts)) {
        this.offered = { belief, mid: false };
      }
      return;
    }
    // Clear.
    const stillBelieved = this.belief?.kind === 'clear' && this.lapIdx < this.belief.repeatAtLap;
    if (!this.opts.clearLaps || stillBelieved) {
      if (!stillBelieved) this.belief = { kind: 'clear', repeatAtLap: Infinity };
      this.due = false;
      return;
    }
    const belief: Belief = { kind: 'clear', repeatAtLap: this.lapIdx + Math.max(f.clearLaps, CLEAR_REPEAT_LAPS) };
    if (host.offer(`traffic forecast — clear for ${f.clearLaps} lap(s)`, { verdict: 'clear', clearLaps: f.clearLaps })) {
      this.offered = { belief, mid: false };
    }
  }

  /** Mid-lap: speak only if a car now certain to arrive was not in the line call. */
  private midCall(frame: TelemetryFrame, host: ForecastHost): void {
    const b = this.belief;
    // Only a belief about THIS lap can be corrected.
    if (!b || (b.kind === 'traffic' && b.lap !== this.lapIdx)) {
      this.midDone = true;
      return;
    }
    const f = forecastLap(frame, this.clock);
    const told = b.kind === 'traffic' ? b.slots : null;
    const fresh = f.definite.filter(
      (a) => !(told && told.has(a.slotId)) && a.gapSec >= MID_MIN_GAP_SEC && !host.claims(a.slotId),
    );
    if (fresh.length === 0) return; // keep looking until the window closes
    const slots = new Set<number>(told ?? []);
    for (const a of fresh) slots.add(a.slotId);
    const facts = arrivalFacts('update', fresh, [], '');
    if (host.offer(`traffic forecast update — ${fresh.length} more this lap`, facts)) {
      this.offered = { belief: { kind: 'traffic', lap: this.lapIdx, slots }, mid: true };
    }
  }
}

/** The cue facts for a traffic line. */
function arrivalFacts(
  verdict: 'traffic' | 'update',
  definite: ForecastArrival[],
  maybe: ForecastArrival[],
  when: LapForecast['when'],
): Record<string, string | number | boolean> {
  const group = definite.length > 0 ? definite : maybe;
  const labels = new Set(group.map((a) => a.label));
  return {
    verdict,
    count: definite.length,
    maybe: maybe.length,
    carClass: labels.size === 1 ? group[0]!.label : 'mixed',
    when,
    slots: [...definite, ...maybe].map((a) => a.slotId).join(','),
  };
}

/* -------------------------------------------------------------------------- */
/*  Words                                                                       */
/* -------------------------------------------------------------------------- */

/** Pick from a bank; index 0 is canonical. */
function pick(variant: number, bank: readonly string[]): string {
  return bank[Math.abs(variant) % bank.length]!;
}

/**
 * The spoken line for a forecast cue, or null when the facts do not make one.
 * A count and a hedge — never a time. Every line is ≤ 12 words.
 */
export function forecastSentence(
  facts: Readonly<Record<string, string | number | boolean>>,
  variant: number,
): string | null {
  const verdict = facts.verdict;
  if (verdict === 'clear') {
    const laps = typeof facts.clearLaps === 'number' ? Math.floor(facts.clearLaps) : 1;
    if (laps >= 2) {
      const n = countWord(Math.min(laps, MAX_CLEAR_LAPS));
      return pick(variant, [`Clear for the next ${n} laps.`, `No faster traffic for the next ${n} laps.`]);
    }
    return pick(variant, ['Clear lap, no faster traffic behind.', 'No faster traffic behind — clear lap.']);
  }
  if (verdict !== 'traffic' && verdict !== 'update') return null;
  const count = typeof facts.count === 'number' ? facts.count : 0;
  const maybe = typeof facts.maybe === 'number' ? facts.maybe : 0;
  const cls = typeof facts.carClass === 'string' && facts.carClass && facts.carClass !== 'mixed' ? facts.carClass : '';
  const noun = (n: number): string => (cls ? (n === 1 ? cls : `${cls}s`) : n === 1 ? 'faster car' : 'faster cars');
  const who = (n: number): string => `${cap(countWord(n))} ${noun(n)}`;

  if (verdict === 'update') {
    if (count < 1) return null;
    return count === 1
      ? pick(variant, [`Update — one ${noun(1)} will catch you before the end of the lap.`])
      : pick(variant, [`Update — ${countWord(count)} ${noun(count)} will catch you this lap.`]);
  }
  if (count < 1) {
    if (maybe < 1) return null;
    return pick(variant, [
      `${who(maybe)} may catch you late in the lap.`,
      `${who(maybe)} might get to you late this lap.`,
    ]);
  }
  const more = maybe > 0 ? `, maybe ${countWord(maybe)} more.` : '.';
  if (count === 1) {
    const when = facts.when;
    if (maybe === 0 && when === 'early') {
      return pick(variant, [`${who(1)} will catch you early in the lap.`, `${who(1)} coming through early this lap.`]);
    }
    if (maybe === 0 && when === 'mid') {
      return pick(variant, [`${who(1)} will catch you mid-lap.`, `${who(1)} coming through around mid-lap.`]);
    }
    if (maybe === 0 && when === 'late') {
      return pick(variant, [`${who(1)} will catch you late in the lap.`, `${who(1)} catches you late this lap.`]);
    }
    return pick(variant, [`${who(1)} will come through this lap${more}`, `${who(1)} will catch you this lap${more}`]);
  }
  return pick(variant, [`${who(count)} will come through this lap${more}`, `${who(count)} to come through this lap${more}`]);
}
