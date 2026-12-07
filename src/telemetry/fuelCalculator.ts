/**
 * @file src/telemetry/fuelCalculator.ts
 * @module telemetry/fuelCalculator
 *
 * Pure fuel-strategy math for the fuel-calculator widget. Given a stream of
 * per-frame fuel readings it tracks per-lap consumption and derives the numbers
 * a driver actually wants mid-race: average burn, laps of fuel left, laps still
 * to run, fuel needed to finish, the surplus/deficit, and when the pit window
 * opens.
 *
 * The class is deliberately free of any sim/shared-memory concerns so it is
 * deterministic and unit-testable: feed it {@link FuelUpdate}s and read back a
 * {@link FuelState}. Both the rF2 provider and (optionally) the simulator can
 * reuse it.
 */

import { UNKNOWN_VALUE, type FuelState } from './types';

/** Per-frame inputs the calculator needs to update its estimate. */
export interface FuelUpdate {
  /** Current fuel in the tank, litres. */
  currentFuelLiters: number;
  /** Tank capacity, litres (`<= 0` / unknown allowed). */
  capacityLiters: number;
  /** Player laps completed so far (monotonic; used to detect lap boundaries). */
  lapsCompleted: number;
  /**
   * Total race laps, or `0`/{@link UNKNOWN_VALUE} for a timed race (in which
   * case {@link timeRemainingSec} + {@link avgLapTimeSec} estimate the laps
   * left).
   */
  totalRaceLaps: number;
  /** Seconds left in a timed race, or {@link UNKNOWN_VALUE} if lap-based. */
  timeRemainingSec: number;
  /**
   * Reference lap time in seconds, used to convert remaining time → laps when
   * no {@link lapsToFlag} prediction is supplied.
   */
  avgLapTimeSec: number;
  /**
   * The provider's own prediction of the laps this car still has to run in a
   * TIMED race, including the one being driven — the session strip's
   * `predictLapsToFlag` figure (rolling own pace, not the best lap). When it is
   * a number `>= 0` it is used in place of `timeRemainingSec / avgLapTimeSec`,
   * so the fuel figures count the same laps the strip above them shows.
   * Ignored in a lap-limited race. Omitted / {@link UNKNOWN_VALUE} falls back to
   * the division.
   */
  lapsToFlag?: number;
  /**
   * Whether this session is one the car is required to reach the end of — i.e.
   * a race.
   *
   * Everything "to the finish" (laps still to run, fuel to finish, the margin at
   * the flag, refuel-to-finish) only means something when there IS a flag to
   * reach. A practice or qualifying session has a clock, but nobody runs it to
   * zero on one tank: projecting it says a driver sitting on a full load is
   * "−190% short", which is arithmetically true of a two-and-a-half hour stint
   * nobody is going to drive and reads as an emergency in the one colour the
   * widget reserves for real ones. `false` leaves those figures unknown and the
   * widget blanks them; the tank-side numbers — burn rate, laps of range, the
   * pit alarm — are unaffected, because those are true in any session.
   *
   * Defaults to `true` (project) when omitted, which is the historical
   * behaviour and the right answer for a caller that only ever runs races.
   */
  isRace?: boolean;
  /**
   * Whether the car is in the pit lane or its garage stall right now.
   *
   * A lap that touched the pits is not a measurement of how the car burns fuel:
   * the out-lap starts from a standstill in the box and rejoins part way round,
   * the in-lap ends with a pit-limiter crawl, and either can be a third of a
   * lap's worth of consumption away from a green one. LMU flags exactly these
   * laps in its own consumption log, and the average it shows on the dash reads
   * as if they were left out — ours was dragged around by them, which is where a
   * half-lap disagreement with the car's own display came from.
   *
   * Omitted (or {@link UNKNOWN_VALUE}-shaped) leaves every lap eligible, which
   * is the historical behaviour.
   */
  inPit?: boolean;
  /**
   * Whether the race is running under caution right now (iRacing's full-course
   * caution: the field behind the pace car). A lap any part of which was run at
   * caution pace burns a fraction of a green lap, so — exactly like a pit lap —
   * it is not a measurement of race consumption and is kept out of the average.
   * Omitted / `false` leaves every lap eligible.
   */
  caution?: boolean;
  /**
   * How far round the current lap the car is, `0..1`. Required for
   * {@link FuelState.pitThisLap} — "can I get round again" depends on how much
   * of this lap is still to pay for. {@link UNKNOWN_VALUE} (or omitted) when the
   * road position isn't known, in which case the alarm is simply not raised.
   */
  lapFraction?: number;
}

/** Default number of recent laps averaged for the burn estimate. */
const DEFAULT_SAMPLE_WINDOW = 5;

/**
 * Stand-in for the size of the whole budget when the real one isn't known —
 * litres, since that is the only unit that can arrive without a capacity (the
 * fraction and percent channels always declare theirs).
 */
const MAX_PLAUSIBLE_LAP_BURN_L = 100;

/**
 * The largest share of the **whole budget** one lap may plausibly consume.
 *
 * This is the guard that the outlier check cannot be: the outlier check needs a
 * rolling average to compare against, so the very first sample — the one that
 * defines the average every later sample is judged by — passes through it
 * untouched. A single bad first sample therefore sets the burn rate for the rest
 * of the stint, and because laps-of-range is `level / burn`, doubling the burn
 * halves the range and can raise the pit alarm on a car with twenty laps in it.
 * That is exactly the "it screamed at me with a full tank" failure.
 *
 * A quarter of the budget per lap means a full tank — or a full energy
 * allocation — lasting four laps. Nothing in this game is close: the shortest
 * real stints are a dozen laps or so, so this rejects nonsense with an enormous
 * margin over anything a car could actually do.
 */
const MAX_LAP_BURN_BUDGET_FRACTION = 0.25;

/**
 * A level change between two consecutive samples larger than this share of the
 * budget did not come from driving — nothing burns a twentieth of its tank
 * between two frames. It is the tank being **rewritten**: a new session loading
 * the setup's fuel load, the driver changing that load in the garage, a
 * fuel-ratio change re-cutting the energy allocation, or a teleport to the box.
 *
 * The lap such a jump lands in is discarded rather than measured, because the
 * difference between its start and end level is a mixture of driving and an edit
 * and there is no way to tell how much of it was which.
 *
 * Set well above any stall: at 5% of an 83 L tank, ordinary consumption would
 * have to go unsampled for minutes to be mistaken for an edit — and if it ever
 * were, the cost is one skipped sample, which errs quiet rather than wrong.
 */
const LEVEL_JUMP_BUDGET_FRACTION = 0.05;

/**
 * How close to the start/finish line the first observation must be for the lap
 * it opens to count as a whole lap. Attach the overlay half way round and the
 * "lap" that ends at the next line is only the half of it that was watched;
 * recording that as a lap's burn halves the rate and doubles the apparent range,
 * which is the same error the other way up — an alarm that stays quiet past the
 * point it was needed.
 */
const FIRST_ANCHOR_MAX_FRACTION = 0.02;

/**
 * Once a rolling average exists, reject a new per-lap sample larger than this
 * multiple of it. Real per-lap fuel use is very stable within a stint, so a
 * sample several times the running average is almost certainly a bad reading
 * that slipped the provider's frame gate on a lap boundary; recording it would
 * skew the average for a full window of laps. Bootstrapping samples (before any
 * average exists) are always accepted.
 */
const BURN_OUTLIER_FACTOR = 3;

/**
 * How much of a lap's burn a driver can realistically claw back by saving —
 * lifting and coasting, short-shifting, leaning the mix — expressed as a
 * fraction of the rolling average.
 *
 * This constant sets what the "pit this lap" alarm *means*. The alarm's whole
 * job is to say that saving has stopped being an option, so it has to model how
 * much saving was on the table. Assume too much and the alarm waits until the
 * situation is beyond hope, arriving after the pit entry it was supposed to
 * warn about. Assume too little and it cries wolf on laps a driver could
 * comfortably have nursed home.
 *
 * 10% sits at the low end of what lift-and-coast actually returns in these cars
 * (roughly 5–15%, at around a second a lap), which errs the right way: the alarm
 * fires a little sooner than strictly necessary rather than a little too late.
 * A missed pit call costs a race; an early one costs a few seconds.
 */
const MAX_SAVE_FRACTION = 0.1;

/**
 * Fuel held back beyond the arithmetic, as a fraction of one lap's burn. Covers
 * what the model does not: the lap you are on may be slower than the average,
 * the in-lap still has to reach the box, and a pump does not run a tank to
 * literally zero. 5% of a lap is a few hundred millilitres — enough to absorb
 * the noise, too little to move the call by a whole lap.
 */
const PIT_RESERVE_LAPS = 0.05;

/**
 * Stateful fuel-usage tracker. One instance per player car / session; call
 * {@link reset} when the session or car changes.
 */
export class FuelCalculator {
  private readonly window: number;
  /** Rolling per-lap consumption samples (litres). */
  private readonly burns: number[] = [];
  /** Last observed completed-lap count, to detect a new lap. */
  private lastLapsCompleted: number = UNKNOWN_VALUE;
  /** Fuel level captured at the start of the current lap. */
  private fuelAtLapStart: number = UNKNOWN_VALUE;
  /**
   * Whether the "pit this lap" call has been made and is standing.
   *
   * Latched rather than recomputed clean each frame. The call is a decision, not
   * a reading: the margin it turns on closes slowly, so around the boundary the
   * raw condition can sit on the fence and chatter — and an alarm that blinks
   * out just as the driver reaches the pit entry is worse than one that never
   * fired, because they will have started to believe it. Cleared only by fuel
   * actually going in.
   */
  private pitArmed = false;
  /**
   * Fuel level at the previous sample, so a refuel is spotted the moment the
   * level rises rather than a lap later. {@link UNKNOWN_VALUE} before the first.
   */
  private lastFuel: number = UNKNOWN_VALUE;
  /**
   * Whether the lap in progress has had its level changed by something other
   * than driving, so the difference between its start and end is not a burn.
   * Cleared at each line, since the next lap starts from a fresh anchor.
   */
  private lapDirty = false;

  /**
   * @param sampleWindow - How many recent laps to average (default 5). Smaller
   *   reacts faster to pace/tyre changes; larger is steadier.
   */
  public constructor(sampleWindow: number = DEFAULT_SAMPLE_WINDOW) {
    this.window = Math.max(1, Math.floor(sampleWindow));
  }

  /**
   * A prior per-lap burn from outside this session (iRacing's fueldata.ini
   * history for this car here), used ONLY while no lap has been measured — see
   * {@link seedPerLap}. {@link UNKNOWN_VALUE} when there is none.
   */
  private seed: number = UNKNOWN_VALUE;

  /** Clears all history. Call on session change or car swap. */
  public reset(): void {
    this.burns.length = 0;
    this.seed = UNKNOWN_VALUE;
    this.lastLapsCompleted = UNKNOWN_VALUE;
    this.fuelAtLapStart = UNKNOWN_VALUE;
    this.pitArmed = false;
    this.lastFuel = UNKNOWN_VALUE;
    this.lapDirty = false;
  }

  /**
   * Gives the calculator a prior per-lap figure (e.g. the sim's own history for
   * this car at this track), so per-lap, laps left, to-finish and the pit alarm
   * work from the first frame instead of after the first clean lap.
   *
   * The prior is a STAND-IN, not a sample: it is used only while no lap has
   * been measured, and the first clean measured lap replaces it outright rather
   * than being averaged with it — a history from another setup, another fuel
   * map or another weather must not dilute this session's own evidence for
   * five laps. While it is in use the published state carries
   * {@link FuelState.perLapEstimated} so the widgets can say so. Calling it
   * again replaces the prior; non-positive values clear it. {@link reset}
   * forgets it, so a caller that has one re-seeds every frame.
   */
  public seedPerLap(litersPerLap: number): void {
    this.seed = litersPerLap > 0 && Number.isFinite(litersPerLap) ? litersPerLap : UNKNOWN_VALUE;
  }

  /**
   * Current burn, litres/lap: the rolling average of measured laps, or the
   * {@link seedPerLap} prior before any lap has been measured, or
   * {@link UNKNOWN_VALUE}.
   */
  public get perLapAverage(): number {
    const measured = this.measuredAverage;
    return measured !== UNKNOWN_VALUE ? measured : this.seed;
  }

  /** Whether {@link perLapAverage} is the seeded prior rather than a measurement. */
  public get perLapIsEstimate(): boolean {
    return this.burns.length === 0 && this.seed !== UNKNOWN_VALUE;
  }

  /** Rolling average of measured laps only, or {@link UNKNOWN_VALUE}. */
  private get measuredAverage(): number {
    if (this.burns.length === 0) return UNKNOWN_VALUE;
    const sum = this.burns.reduce((a, b) => a + b, 0);
    return sum / this.burns.length;
  }

  /**
   * Feeds one frame of data and returns the current fuel strategy.
   *
   * Consumption is measured across completed laps only: when
   * {@link FuelUpdate.lapsCompleted} increments, the fuel used since the last
   * lap boundary is recorded (positive deltas only, so a refuel/pit stop does
   * not corrupt the average).
   *
   * @param u - Current frame inputs.
   * @returns A fully-populated {@link FuelState}. Unknown quantities use
   *   {@link UNKNOWN_VALUE}.
   */
  public update(u: FuelUpdate): FuelState {
    const fuel = Math.max(0, u.currentFuelLiters);
    // The whole budget: a tank of litres, a tank expressed as 1.0, or 100 points
    // of virtual energy. Every threshold below is a share of it, which is what
    // lets one set of constants serve all three unit systems.
    const budget = u.capacityLiters > 0 ? u.capacityLiters : MAX_PLAUSIBLE_LAP_BURN_L;

    // --- level changes that are not driving -------------------------------
    //
    // Measured SAMPLE TO SAMPLE, not against the level at the start of the lap.
    // Burning only ever takes the level down and only ever slowly, so anything
    // else that moves it shows up here as a step, and shows up the instant it
    // happens rather than a lap later.
    //
    // A RISE is the rig putting fuel in — the one event that answers the pit
    // call, so it is the one thing that stands it down. Comparing against the
    // lap's starting level — which is what this did first — is a whole lap stale
    // by the time a driver reaches their box: take on two laps' worth after a lap
    // that burned three and the level is still BELOW where the lap began, so the
    // alarm never stands down and follows the driver back out onto the circuit.
    //
    // A large DROP is the tank being rewritten rather than emptied — see
    // {@link LEVEL_JUMP_BUDGET_FRACTION}. Either way the lap it lands in is no
    // longer a measurement of anything.
    const eps = (u.capacityLiters > 0 ? u.capacityLiters : 1) * 0.002;
    if (this.lastFuel !== UNKNOWN_VALUE) {
      const change = fuel - this.lastFuel;
      if (change > eps) {
        this.pitArmed = false;
        this.lapDirty = true;
      } else if (-change > budget * LEVEL_JUMP_BUDGET_FRACTION) {
        this.lapDirty = true;
      }
    }
    this.lastFuel = fuel;

    // A lap that touched the pit lane is not a lap of driving — see
    // {@link FuelUpdate.inPit}. Set here rather than only at the line so it
    // catches the whole lap: entering the pits on the way in, and still being in
    // the box on the way out.
    if (u.inPit === true) this.lapDirty = true;
    // Same for a lap run (even partly) behind the pace car — see
    // {@link FuelUpdate.caution}.
    if (u.caution === true) this.lapDirty = true;

    // --- lap-boundary detection -> record per-lap burn ------------------
    let crossedLine = false;
    if (this.lastLapsCompleted === UNKNOWN_VALUE) {
      // First observation: anchor the lap-start fuel, no burn yet.
      this.lastLapsCompleted = u.lapsCompleted;
      this.fuelAtLapStart = fuel;
      this.lapDirty = this.anchoredMidLap(u);
    } else if (u.lapsCompleted < this.lastLapsCompleted) {
      // Laps went backwards (session restart / new car): re-anchor. The seeded
      // prior survives — it describes the car and track, not this run of them,
      // and a caller that changes car resets (and re-seeds) for itself.
      const seed = this.seed;
      this.reset();
      this.seed = seed;
      this.lastLapsCompleted = u.lapsCompleted;
      this.fuelAtLapStart = fuel;
      this.lastFuel = fuel;
      this.lapDirty = this.anchoredMidLap(u);
    } else if (u.lapsCompleted > this.lastLapsCompleted) {
      const burn = this.fuelAtLapStart - fuel;
      // No car in this game does four laps on a full budget, so anything above a
      // quarter of it is a level edit wearing a lap's clothing — and unlike the
      // outlier test below, this one also catches the FIRST sample, which is the
      // one that sets the average everything else is judged against.
      const maxBurn = budget * MAX_LAP_BURN_BUDGET_FRACTION;
      // Reject a spike well above the established average (a bad reading on a lap
      // boundary) so it cannot poison the rolling average; the first samples,
      // before any average exists, are always accepted to bootstrap it. Judged
      // against MEASURED laps only: a seeded prior is someone else's evidence,
      // and the first real lap must be free to disagree with it.
      const avg = this.measuredAverage;
      const isOutlier = avg > 0 && burn > avg * BURN_OUTLIER_FACTOR;
      // Only count plausible consumption: a lap whose level was rewritten part
      // way round is not a measurement, and neither are refuel/telemetry noise,
      // implausible totals, or outlier spikes.
      if (!this.lapDirty && burn > 0 && burn <= maxBurn && !isOutlier && Number.isFinite(burn)) {
        this.burns.push(burn);
        while (this.burns.length > this.window) this.burns.shift();
      }
      this.lastLapsCompleted = u.lapsCompleted;
      this.fuelAtLapStart = fuel;
      // The next lap starts from a fresh anchor, so whatever spoiled this one
      // cannot reach it.
      this.lapDirty = false;
      crossedLine = true;
    }

    // --- derive strategy -------------------------------------------------
    const perLap = this.perLapAverage;
    const capacity = u.capacityLiters > 0 ? u.capacityLiters : UNKNOWN_VALUE;

    const lapsRemaining = perLap > 0 ? fuel / perLap : UNKNOWN_VALUE;
    const lapsToFinish = this.lapsToFinish(u);
    const fuelToFinish =
      perLap > 0 && lapsToFinish !== UNKNOWN_VALUE ? lapsToFinish * perLap : UNKNOWN_VALUE;
    const fuelDelta = fuelToFinish !== UNKNOWN_VALUE ? fuel - fuelToFinish : UNKNOWN_VALUE;
    // Unknown rather than zero: "add nothing" and "there is no finish to add for"
    // are different answers, and a flat `Refuel +0.0 L` in a practice session is
    // the first one given to the second question.
    const refuel = fuelDelta !== UNKNOWN_VALUE ? Math.max(0, -fuelDelta) : UNKNOWN_VALUE;
    // What a pit menu should actually be set to: the shortfall plus one lap of
    // average burn in hand, never more than the tank has room for. See
    // {@link FuelState.addToFinishLiters}.
    let addToFinish: number = UNKNOWN_VALUE;
    if (fuelToFinish !== UNKNOWN_VALUE && perLap > 0) {
      addToFinish = Math.max(0, fuelToFinish + perLap - fuel);
      if (capacity !== UNKNOWN_VALUE) addToFinish = Math.min(addToFinish, Math.max(0, capacity - fuel));
    }

    const state: FuelState = {
      levelLiters: round1(fuel),
      capacityLiters: capacity === UNKNOWN_VALUE ? UNKNOWN_VALUE : round1(capacity),
      perLapAvgLiters: perLap > 0 ? round2(perLap) : UNKNOWN_VALUE,
      lapsRemaining: lapsRemaining !== UNKNOWN_VALUE ? round1(lapsRemaining) : UNKNOWN_VALUE,
      lapsToFinish,
      fuelToFinishLiters: fuelToFinish !== UNKNOWN_VALUE ? round1(fuelToFinish) : UNKNOWN_VALUE,
      fuelDeltaLiters: fuelDelta !== UNKNOWN_VALUE ? round1(fuelDelta) : UNKNOWN_VALUE,
      refuelToFinishLiters: refuel !== UNKNOWN_VALUE ? round1(refuel) : UNKNOWN_VALUE,
      levelLitersExact: Math.round(fuel * 1000) / 1000,
    };
    if (perLap > 0 && this.perLapIsEstimate) state.perLapEstimated = true;
    if (addToFinish !== UNKNOWN_VALUE) state.addToFinishLiters = round1(addToFinish);

    // "Pit by" lap: the last lap the tank can complete — laps done plus whole
    // laps of fuel left. (Named pitWindowOpenLap for its readers; it is the
    // latest stop, not a window opening — see FuelState.pitWindowOpenLap.)
    // Only meaningful when we know burn.
    if (lapsRemaining !== UNKNOWN_VALUE && lapsRemaining >= 0) {
      state.pitWindowOpenLap = u.lapsCompleted + Math.floor(lapsRemaining);
    }

    // The call is taken once per lap, as the line is crossed — see
    // {@link decideAtLine} for why it cannot be a running comparison.
    if (crossedLine) this.pitArmed = this.decideAtLine(lapsRemaining, lapsToFinish);
    if (this.strandedThisLap(u, lapsRemaining, lapsToFinish)) this.pitArmed = true;
    if (this.pitArmed) state.pitThisLap = true;

    return state;
  }

  /**
   * Whether an anchor taken right now is being taken part way round a lap, so
   * the "lap" it opens is only the piece of it this calculator will have
   * watched. Unknown road position answers *no*: without it there is nothing to
   * go on, and refusing to measure at all would cost a car whose position the
   * feed cannot supply its burn rate entirely.
   */
  private anchoredMidLap(u: FuelUpdate): boolean {
    const frac = u.lapFraction;
    return typeof frac === 'number' && frac > FIRST_ANCHOR_MAX_FRACTION && frac <= 1;
  }

  /**
   * Taken as the car crosses the line: **from here, can it get round twice?**
   * If not, it has to come in at the end of the lap it is just starting.
   *
   * Worked in **laps of fuel** rather than litres, so the same arithmetic serves
   * the litre tank, the 0..1 fuel fraction of a spectated car, and the virtual
   * energy budget in percent — the units cancel and only the ratios matter. Not
   * pitting costs this lap plus a whole further one, each at
   * `1 − MAX_SAVE_FRACTION` of an average lap if driven as economically as
   * anyone realistically can, plus {@link PIT_RESERVE_LAPS}.
   *
   * ## Why this is a per-lap decision and not a running comparison
   * The obvious implementation re-asks the question every frame, against the
   * fuel left and the road still to cover. It is wrong in the one case that
   * matters. Both sides of that comparison fall as the lap runs — the tank
   * drains at the real burn rate, the requirement shrinks at the *saving* rate —
   * so the margin between them erodes by only the difference, a tenth of a lap's
   * fuel over a whole lap. A car that begins the lap a hair inside the limit
   * therefore trips it a hair before the line: the alarm arrives at the pit
   * entry it was meant to warn about, which is the one outcome that makes it
   * useless.
   *
   * Deciding at the line instead gives an answer that is stable for the whole
   * lap and arrives with a whole lap in hand — which is the point. The driver
   * learns on the pit straight that this is the lap, not at the last corner.
   */
  private decideAtLine(lapsRemaining: number, lapsToFinish: number): boolean {
    // No burn history yet — nothing to project with, so make no claim.
    if (lapsRemaining === UNKNOWN_VALUE || lapsRemaining < 0) return false;
    // The last lap of the race: there is no further lap to carry fuel for, and
    // sending someone down the pit lane on it would cost them the finish the
    // alarm exists to protect. An unknown race length (practice, or a timed
    // session we can't read) is NOT treated as the last lap — running dry there
    // still ruins the run.
    if (lapsToFinish !== UNKNOWN_VALUE && lapsToFinish <= 1) return false;
    return lapsRemaining < 2 * (1 - MAX_SAVE_FRACTION) + PIT_RESERVE_LAPS;
  }

  /**
   * The continuous safety net: not enough left to reach the line at all, so the
   * car is going to stop on track during this lap.
   *
   * This one has to be live rather than per-lap, because it catches what the
   * line decision cannot see — attaching mid-lap, a reading that was wrong when
   * the call was taken, or fuel disappearing faster than any lap average
   * predicted. Being past the pit entry when it fires is not a flaw here: at
   * this point the choice is between coasting to the pit lane and stopping on
   * the circuit, and the driver deserves to know which one they are doing.
   */
  private strandedThisLap(u: FuelUpdate, lapsRemaining: number, lapsToFinish: number): boolean {
    const frac = u.lapFraction;
    if (typeof frac !== 'number' || frac < 0 || frac > 1) return false;
    if (lapsRemaining === UNKNOWN_VALUE || lapsRemaining < 0) return false;
    if (lapsToFinish !== UNKNOWN_VALUE && lapsToFinish <= 1) return false;
    return lapsRemaining < (1 - frac) * (1 - MAX_SAVE_FRACTION) + PIT_RESERVE_LAPS;
  }

  /**
   * Laps still required to reach the finish. Uses the lap count directly for a
   * lap race, or estimates from remaining time and lap pace for a timed race.
   *
   * Answers "unknown" outside a race: practice and qualifying have a clock, but
   * it is not a distance anyone is required to cover on one tank, so projecting
   * it invents a target — see {@link FuelUpdate.isRace}.
   */
  private lapsToFinish(u: FuelUpdate): number {
    if (u.isRace === false) return UNKNOWN_VALUE;
    if (u.totalRaceLaps > 0) {
      return Math.max(0, u.totalRaceLaps - u.lapsCompleted);
    }
    // A timed race: the provider's prediction, when it made one — see
    // {@link FuelUpdate.lapsToFlag}. A best lap divided into the clock counts
    // laps nobody will drive (race pace is slower), and erring long under-fuels.
    if (typeof u.lapsToFlag === 'number' && Number.isFinite(u.lapsToFlag) && u.lapsToFlag >= 0) {
      return Math.round(u.lapsToFlag);
    }
    if (u.timeRemainingSec > 0 && u.avgLapTimeSec > 0) {
      // Round up: you must complete the lap you are on when time expires.
      return Math.max(0, Math.ceil(u.timeRemainingSec / u.avgLapTimeSec));
    }
    return UNKNOWN_VALUE;
  }
}

/**
 * Resolve the "pit this lap" alarm across the two budgets — the ONLY place
 * {@link FuelState.pitThisLap} may be set on an outgoing frame.
 *
 * Either the tank or the energy allowance can be the one that runs out first,
 * and the alarm has to name which: a fuel call and an energy call send the
 * driver to different rows of the pit menu, and a driver told to pit for fuel
 * who then refuels and finds the alarm still up has been told the wrong thing.
 * Energy wins a tie because in these cars it is nearly always the tighter of the
 * two, so when both trip it is the one that actually decides the stop.
 *
 * Cleared outright while the car is in the pit lane: the alarm exists to get the
 * driver to come in, and once they have, it is only noise sitting over the
 * numbers they now need to read.
 *
 * ## Why the flag is deleted before the decision is applied
 * Both budgets run their own {@link FuelCalculator}, and each publishes its own
 * `pitThisLap` inside the block it returns. A plain
 * `{...fuel, ...energy, ...decision}` therefore cannot switch the alarm OFF: a
 * decision of "no alarm" is an *absent* key, and an absent key does not
 * overwrite a present one. The in-pit suppression silently did nothing, and an
 * energy-driven alarm reached the widgets with no reason attached — so it
 * rendered with the default wording and told a driver who was low on virtual
 * energy to pit for fuel, over and over, right through the stop that fixed
 * neither.
 *
 * @param base       - The merged fuel + energy block, before the decision.
 * @param fuelArmed  - The litre budget's own call.
 * @param energyArmed- The virtual-energy budget's own call.
 * @param inPit      - Whether the car is in the pit lane or its garage stall.
 */
export function resolvePitCall(
  base: FuelState,
  fuelArmed: boolean,
  energyArmed: boolean,
  inPit: boolean,
): FuelState {
  const out: FuelState = { ...base };
  delete out.pitThisLap;
  delete out.pitThisLapReason;
  if (inPit) return out;
  if (energyArmed) return { ...out, pitThisLap: true, pitThisLapReason: 'energy' };
  if (fuelArmed) return { ...out, pitThisLap: true, pitThisLapReason: 'fuel' };
  return out;
}

/** Rounds to one decimal place. */
function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

/** Rounds to two decimal places. */
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
