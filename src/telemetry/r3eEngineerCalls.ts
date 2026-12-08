/**
 * @file src/telemetry/r3eEngineerCalls.ts
 * @module telemetry/r3eEngineerCalls
 *
 * **The engineer's RaceRoom-only calls.** RaceRoom judges a ranked driver in
 * incident points against a server limit, gives cut warnings, and hands out
 * drive-throughs, stop-and-gos and slow-downs with a published REASON — none
 * of which the generic detectors in `triggers.ts` can word. This module turns
 * the frame's {@link R3eRaceControl} block (`r3e/r3eRaceControl.ts`) into
 * candidates and offers them through the SAME gates as every other kind; it
 * is owned by `EngineerTriggers` the way `irEngineerCalls.ts` is.
 *
 * | call              | kind            | when                                                      |
 * |-------------------|-----------------|-----------------------------------------------------------|
 * | incident points   | `r3eIncident`   | the count settles after a rise: "plus four — 8 of 30"     |
 * | cut warning       | `r3eIncident`   | a +1 with a cut warning (`cut: true`), at most every 45 s  |
 * | penalty issued    | `penalty`       | a `penalties.*` slot appears — its kind and reason         |
 * | penalty served    | `penaltyServed` | the slot clears (not at the flag, not by a DQ)             |
 * | disqualified      | `penalty`       | `finish_status` 5 (`flag: 'dq'`)                           |
 * | black flag        | `penalty`       | `flags.black` (`flag: 'black'`), cleared → served          |
 * | warnings          | `penalty`       | black-and-white for blue flags / wrong way (`flag: 'furled'`) |
 * | gained under yellow | `penalty`     | `flags.yellowPositionsGained` > 0 (`flag: 'yellowGain'`)   |
 * | blue flag         | `yieldTo`       | `flags.blue` for us                                        |
 * | last lap          | `finalLap`      | `raceControl.finalLap` latches early in the lap            |
 *
 * The race start and the flag stay `triggers.ts`' generic edges (the phase
 * goes countdown → green on the same frame as lights out; `finish_status` 1
 * is the crossing); this module only lends them the grid slot and, in a ranked
 * race, the projected rating/reputation change for the flag call.
 *
 * ## Why the cut call is rate-limited
 * The 2026-12-08 ranked race had 13 cuts in 15 minutes, each +1 incident
 * point with a cut warning in the same frame. The driver sees every one on
 * screen; the radio says the first, any that crosses 70 % / 90 % of the
 * limit, and otherwise at most one every {@link CUT_CALL_GAP_MS} — each call
 * carries the running total, so nothing is lost. Points that come WITHOUT a
 * cut (+4 three seconds after the start, twice more later — contact) are
 * always called.
 */

import { UNKNOWN_VALUE, isPreGreen } from './types';
import type { R3ePenaltyKind, R3eRaceControl, TelemetryFrame } from './types';

/** How long the incident count must hold still before a rise is called, ms. */
export const R3E_INCIDENT_SETTLE_MS = 2000;

/** How long a settled rise is held for the radio before it is dropped, ms. */
export const INCIDENT_HOLD_MS = 60_000;

/** Minimum gap between two plain cut calls, ms. */
export const CUT_CALL_GAP_MS = 45_000;

/** Fractions of the incident limit at which a call carries a warning. */
export const INCIDENT_WARN_NEAR = 0.7;
export const INCIDENT_WARN_LAST = 0.9;

/** A last lap established later than this into the lap is not worth a call (the flag follows). */
export const FINAL_LAP_LATEST_FRACTION = 0.5;

/** What this module offers — the trigger layer's own kinds. */
export type R3eCallKind = 'r3eIncident' | 'penalty' | 'penaltyServed' | 'yieldTo' | 'finalLap';

/** The gates `EngineerTriggers` lends. */
export interface R3eCallHost {
  offer(kind: R3eCallKind, atMs: number, detail: string, facts: Record<string, string | number | boolean>): boolean;
  cooling(kind: R3eCallKind, atMs: number): boolean;
}

/** Spoken names for the penalty kinds (also what the mature lines interpolate). */
export const PENALTY_WORDS: Readonly<Record<R3ePenaltyKind, string>> = {
  driveThrough: 'drive-through',
  stopAndGo: 'stop-and-go',
  pitStop: 'pit-stop penalty',
  timeDeduction: 'time penalty',
  slowDown: 'slow-down',
};

/** Most serious first, for choosing which of two simultaneous penalties leads. */
const SEVERITY: readonly R3ePenaltyKind[] = ['stopAndGo', 'driveThrough', 'pitStop', 'timeDeduction', 'slowDown'];

function known(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

export class R3eEngineerCalls {
  private primed = false;
  private prev: R3eRaceControl | null = null;
  private incPrev = -1;
  private cutPrev = -1;
  /** A rise waiting to settle: where points and cuts started, when the count last moved. */
  private incPending: { from: number; cutsFrom: number; lastAt: number; firstAt: number } | null = null;
  private lastCutCallAt = 0;
  private cutCalled = false;
  private dq = false;
  private finalLapSaid = false;
  private gridPos: number = UNKNOWN_VALUE;
  private gridClassPos: number = UNKNOWN_VALUE;
  private startPos: number = UNKNOWN_VALUE;
  private startClassPos: number = UNKNOWN_VALUE;
  private prevPhase = '';

  public reset(): void {
    this.primed = false;
    this.prev = null;
    this.incPrev = -1;
    this.cutPrev = -1;
    this.incPending = null;
    this.lastCutCallAt = 0;
    this.cutCalled = false;
    this.dq = false;
    this.finalLapSaid = false;
    this.gridPos = UNKNOWN_VALUE;
    this.gridClassPos = UNKNOWN_VALUE;
    this.startPos = UNKNOWN_VALUE;
    this.startClassPos = UNKNOWN_VALUE;
    this.prevPhase = '';
  }

  /** The grid slot (the order on the last frame before the green), for the start call. */
  public gridPosition(): { position: number; classPosition: number } {
    return known(this.startPos)
      ? { position: this.startPos, classPosition: this.startClassPos }
      : { position: this.gridPos, classPosition: this.gridClassPos };
  }

  /**
   * Facts the chequered-flag call carries on RaceRoom: where we started (a
   * start we watched), and in a ranked race the projected rating and
   * reputation change off our own standings row.
   */
  public checkeredFacts(frame: TelemetryFrame): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = { sim: 'r3e' };
    if (known(this.startPos)) {
      out.startPosition = this.startPos;
      if (known(this.startClassPos)) out.startClassPosition = this.startClassPos;
    }
    if (frame.r3e?.ranked) {
      const me = frame.standings.find((e) => e.isOwn === true) ?? frame.standings.find((e) => e.isPlayer);
      if (me && typeof me.r3eRatingDelta === 'number' && Number.isFinite(me.r3eRatingDelta)) {
        out.ratingDelta = Math.round(me.r3eRatingDelta);
      }
      if (me && typeof me.r3eReputationDelta === 'number' && Number.isFinite(me.r3eReputationDelta)) {
        out.reputationDelta = Math.round(me.r3eReputationDelta * 10) / 10;
      }
    }
    return out;
  }

  /** Seed from the priming frame: levels only. */
  public observe(frame: TelemetryFrame): void {
    if (frame.source !== 'r3e') return;
    this.record(frame);
    this.primed = !!frame.r3e?.raceControl;
  }

  /** Advance one frame. A no-op for every sim but RaceRoom. */
  public detect(frame: TelemetryFrame, now: number, host: R3eCallHost): void {
    if (frame.source !== 'r3e') return;
    this.watchStart(frame);
    const rc = frame.r3e?.raceControl;
    if (!this.primed || !rc) {
      // No block = not our car (spectating): re-prime when it returns.
      this.primed = !!rc;
      this.record(frame);
      return;
    }
    const prev = this.prev;
    const race = frame.session.type === 'race';
    const finished = rc.finishStatus === 'finished' || frame.player?.finished === true;

    if (prev) {
      // ---- disqualified -----------------------------------------------------
      if (rc.finishStatus === 'dq' && prev.finishStatus !== 'dq') {
        this.dq = true;
        this.incPending = null;
        const facts: Record<string, string | number | boolean> = { sim: 'r3e', flag: 'dq', penaltyType: 'disqualification' };
        if (rc.dqReason) facts.reason = rc.dqReason;
        if (rc.incidentPoints >= 0) facts.points = rc.incidentPoints;
        if (rc.maxIncidentPoints > 0) facts.pointsLimit = rc.maxIncidentPoints;
        host.offer('penalty', now, `disqualified${rc.dqReason ? ` (${rc.dqReason})` : ''}`, facts);
      }

      if (!this.dq) {
        this.detectPenalties(rc, prev, now, host, finished);

        // ---- the black flag and the black-and-white warnings -----------------
        if (rc.black && !prev.black) {
          host.offer('penalty', now, 'black flag', { sim: 'r3e', flag: 'black', penaltyType: 'black flag' });
        } else if (!rc.black && prev.black && !finished) {
          host.offer('penaltyServed', now, 'black flag cleared', { sim: 'r3e', flag: 'black' });
        }
        if (rc.warning !== prev.warning && (rc.warning === 'blueFlag' || rc.warning === 'blueFlagFinal' || rc.warning === 'wrongWay')) {
          host.offer('penalty', now, `black-and-white — ${rc.warning}`, { sim: 'r3e', flag: 'furled', warning: rc.warning });
        }
        if (rc.yellowPositionsGained > 0 && prev.yellowPositionsGained <= 0) {
          host.offer('penalty', now, `gained ${rc.yellowPositionsGained} under yellow`, {
            sim: 'r3e',
            flag: 'yellowGain',
            places: rc.yellowPositionsGained,
          });
        }
      }

      // ---- the blue flag: RaceRoom's own, for us --------------------------------
      if (rc.blue && !prev.blue && !finished) {
        host.offer('yieldTo', now, 'blue flag', { sim: 'r3e', blueFlag: true, ...this.carBehind(frame) });
      }

      // ---- the last lap (never flags.white: it pulses with yellows) -------------
      if (
        race &&
        rc.finalLap &&
        !prev.finalLap &&
        !this.finalLapSaid &&
        !finished &&
        (!known(rc.finalLapAtFraction) || rc.finalLapAtFraction <= FINAL_LAP_LATEST_FRACTION)
      ) {
        this.finalLapSaid = host.offer('finalLap', now, 'last lap', {
          sim: 'r3e',
          position: frame.player?.position ?? UNKNOWN_VALUE,
        });
      }
    }

    if (!this.dq) this.detectIncidents(frame, rc, now, host, race);
    this.record(frame);
  }

  /* ---- penalties ------------------------------------------------------------ */

  private detectPenalties(rc: R3eRaceControl, prev: R3eRaceControl, now: number, host: R3eCallHost, finished: boolean): void {
    const before = new Set(prev.pending.map((p) => p.kind));
    const after = new Set(rc.pending.map((p) => p.kind));
    const issued = rc.pending.filter((p) => !before.has(p.kind));
    if (issued.length) {
      issued.sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind));
      const p = issued[0]!;
      const facts: Record<string, string | number | boolean> = {
        sim: 'r3e',
        penalty: p.kind,
        penaltyType: PENALTY_WORDS[p.kind],
        outstanding: rc.pending.length,
      };
      if (p.reason) facts.reason = p.reason;
      if ((p.kind === 'slowDown' || p.kind === 'stopAndGo' || p.kind === 'timeDeduction') && p.value > 0) facts.seconds = p.value;
      host.offer('penalty', now, `penalty — ${PENALTY_WORDS[p.kind]}${p.reason ? ` (${p.reason})` : ''}`, facts);
      return;
    }
    // Served: a slot clearing mid-race. At the flag RaceRoom blanks the block
    // with every other flag; that is not a served penalty.
    if (finished) return;
    const served = prev.pending.filter((p) => !after.has(p.kind));
    if (!served.length) return;
    served.sort((a, b) => SEVERITY.indexOf(a.kind) - SEVERITY.indexOf(b.kind));
    const p = served[0]!;
    const facts: Record<string, string | number | boolean> = {
      sim: 'r3e',
      penalty: p.kind,
      penaltyType: PENALTY_WORDS[p.kind],
      outstanding: rc.pending.length,
    };
    const still = rc.pending[0];
    if (still) facts.stillToServe = still.kind;
    host.offer('penaltyServed', now, `${PENALTY_WORDS[p.kind]} served`, facts);
  }

  /* ---- incidents and cuts ----------------------------------------------------- */

  private detectIncidents(frame: TelemetryFrame, rc: R3eRaceControl, now: number, host: R3eCallHost, race: boolean): void {
    const pts = rc.incidentPoints;
    const cuts = rc.cutWarnings;
    // Sessions that do not count points (offline, practice) still count cuts.
    const usePoints = pts >= 0;
    const level = usePoints ? pts : cuts;
    if (!(level >= 0)) return;
    const prevLevel = usePoints ? this.incPrev : this.cutPrev;
    if (!(prevLevel >= 0) || level < prevLevel) {
      // First sight, or the count went DOWN (a new session the key missed).
      this.incPrev = pts;
      this.cutPrev = cuts;
      this.incPending = null;
      return;
    }
    if (level > prevLevel) {
      if (this.incPending) this.incPending.lastAt = now;
      else this.incPending = { from: usePoints ? this.incPrev : -1, cutsFrom: this.cutPrev, lastAt: now, firstAt: now };
      this.incPrev = pts;
      this.cutPrev = cuts;
    } else if (cuts > this.cutPrev) {
      this.cutPrev = cuts;
    }
    const p = this.incPending;
    if (!p || now - p.lastAt < R3E_INCIDENT_SETTLE_MS) return;
    // The last call is still cooling (or still waiting to be said): HOLD the
    // rise instead of dropping it, so it merges with whatever comes next and
    // goes out the moment the radio may speak. The 2026-12-08 race lost
    // 21 → 25 → 29 of 30 this way — the two calls that mattered most, inside
    // 8 s of a cut call — and the next thing said was the DQ.
    if (host.cooling('r3eIncident', now) && now - p.firstAt < INCIDENT_HOLD_MS) return;
    this.incPending = null;

    const cutsAdded = cuts >= 0 && p.cutsFrom >= 0 ? cuts - p.cutsFrom : 0;
    const added = usePoints ? pts - p.from : cutsAdded;
    if (added <= 0) return;
    const limit = usePoints && rc.maxIncidentPoints > 0 ? rc.maxIncidentPoints : 0;
    const from = usePoints ? p.from : 0;
    const crossed = (f: number): boolean => limit > 0 && from < Math.ceil(limit * f) && pts >= Math.ceil(limit * f);
    const warn = limit > 0 && pts >= Math.ceil(limit * INCIDENT_WARN_LAST) ? 'last' : limit > 0 && pts >= Math.ceil(limit * INCIDENT_WARN_NEAR) ? 'near' : '';
    const newWarn = crossed(INCIDENT_WARN_LAST) || crossed(INCIDENT_WARN_NEAR);
    // A rise that is all cuts: one +1 per cut, the warning count moving with it.
    const cutOnly = cutsAdded > 0 && (!usePoints || added === cutsAdded);

    if (cutOnly) {
      // Practice and qualifying delete the lap instead — the session calls say that.
      if (!race && !newWarn) return;
      const due = !this.cutCalled || now - this.lastCutCallAt >= CUT_CALL_GAP_MS;
      if (!due && !newWarn) return;
    } else if (!race && added < 4 && !newWarn) {
      return;
    }

    const facts: Record<string, string | number | boolean> = { sim: 'r3e', added };
    if (usePoints) facts.points = pts;
    if (cuts >= 0) facts.cuts = cuts;
    if (cutOnly) facts.cut = true;
    else if (cutsAdded === 0 && added === 4) facts.type = 'contact';
    if (limit > 0) {
      facts.pointsLimit = limit;
      facts.left = limit - pts;
      if (warn) facts.warn = warn;
    }
    const said = host.offer(
      'r3eIncident',
      now,
      `${cutOnly ? 'cut' : 'incident'} +${added}${usePoints ? ` — ${pts}${limit > 0 ? `/${limit}` : ''}` : ''}${cuts >= 0 ? `, ${cuts} cuts` : ''}`,
      facts,
    );
    if (said && cutOnly) {
      this.cutCalled = true;
      this.lastCutCallAt = now;
    }
    // Refused (another incident call already queued): try again next poll.
    if (!said && now - p.firstAt < INCIDENT_HOLD_MS) this.incPending = p;
    void frame;
  }

  /** The nearest car behind on the road (relative), for the blue-flag call. */
  private carBehind(frame: TelemetryFrame): Record<string, string | number | boolean> {
    const rel = frame.relative ?? [];
    let best: (typeof rel)[number] | undefined;
    for (const r of rel) {
      if (r.isPlayer || !known(r.relativeGapSec) || r.relativeGapSec >= 0 || r.inPit) continue;
      if (!best || r.relativeGapSec > best.relativeGapSec) best = r;
    }
    if (!best) return {};
    return {
      name: best.driverName,
      gapSec: Math.round(-best.relativeGapSec * 10) / 10,
      lapping: (best.lapsDifference ?? 0) > 0,
      sameClass: best.isFasterClass !== true,
    };
  }

  /* ---- the start position ------------------------------------------------------ */

  private watchStart(frame: TelemetryFrame): void {
    if (frame.session.type !== 'race') return;
    const prevPhase = this.prevPhase;
    this.prevPhase = frame.session.phase;
    if (known(this.startPos)) return;
    const me = frame.standings.find((e) => e.isOwn === true) ?? frame.standings.find((e) => e.isPlayer);
    if (isPreGreen(frame.session.phase)) {
      // The countdown order is the grid (RaceRoom publishes no cars at all in
      // the garage phase — num_cars 0 — so the last reading is from phase 4).
      if (me && known(me.position) && me.position > 0) {
        this.gridPos = me.position;
        this.gridClassPos = known(me.classPosition) ? me.classPosition! : me.position;
      }
      return;
    }
    // Only a start we watched: green arriving from the grid, not a late join.
    if (frame.session.phase === 'green' && prevPhase !== '' && prevPhase !== 'green' && known(this.gridPos)) {
      this.startPos = this.gridPos;
      this.startClassPos = this.gridClassPos;
    }
  }

  private record(frame: TelemetryFrame): void {
    const rc = frame.r3e?.raceControl;
    if (rc) {
      this.prev = { ...rc, pending: rc.pending.slice() };
      if (!(this.incPrev >= 0) && rc.incidentPoints >= 0) this.incPrev = rc.incidentPoints;
      if (!(this.cutPrev >= 0) && rc.cutWarnings >= 0) this.cutPrev = rc.cutWarnings;
      if (rc.finishStatus === 'dq') this.dq = true;
    }
  }
}
