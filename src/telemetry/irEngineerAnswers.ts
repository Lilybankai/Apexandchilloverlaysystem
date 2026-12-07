/**
 * @file src/telemetry/irEngineerAnswers.ts
 * @module telemetry/irEngineerAnswers
 *
 * The phrase-list answers iRacing needs said differently. `engineerCommands`
 * asks here first on an iRacing frame; `null` means "answer as usual".
 *
 * - **trackLimits** — iRacing's Track Limits block carries INCIDENT points
 *   against the DQ limit, not LMU's stewarding points.
 * - **flags** — iRacing has full-course cautions, a white flag, per-car black
 *   and meatball flags, and a local yellow at the player's own station; it
 *   has no per-sector flags, which is all the generic answer reads.
 * - **damage** — no per-component damage is published; the meatball (and the
 *   repair warning) is what there is.
 * - **lapsLeft** in a lap-limited qualifying run — the run's laps, not a race
 *   distance counted off the leader.
 * - **pitStop** — LMU reads its stop LENGTH off the repair screen; iRacing
 *   publishes no length, but it does publish the pit menu as booked
 *   (`PitSvFlags`, `PitSvFuel`) and the repair flags, so the answer is WHAT
 *   the crew will do: tyres, fuel, tear-off, fast repair, repairs owed.
 * - **brakeBias / tractionControl** — from the read-only `driverAids` block
 *   (the car's `dc*` controls, `iracing/irDriverControls.ts`), in the LMU
 *   answer's words; a car without the control is told so, not "no MFD".
 * - Questions only LMU has data for (virtual energy, hybrid, reference pace,
 *   sector splits, brake wear) — said plainly rather than
 *   "no data", so the driver knows it is not a fault.
 */

import { UNKNOWN_VALUE } from './types';
import type { PitServiceItem, PitServiceState, RepairState, TelemetryFrame } from './types';
import type { CommandAnswer, CommandIntent } from './engineerCommands';

/** Intents with no iRacing data (keep in step with engineer-panel.js LMU_ONLY_INTENTS). */
export const LMU_ONLY_INTENTS: ReadonlySet<string> = new Set([
  'energy',
  'fuelRatio',
  'hybrid',
  'pace',
  'paceAlien',
  'paceCompetitive',
  'paceMidpack',
  'sectors',
  'mySector',
  'sectorsVs',
  'brakes',
]);

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number): string => WORDS[n] ?? String(n);

function known(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

/** iRacing's answer to `intent`, or null to fall through to the generic one. */
export function iracingAnswer(intent: CommandIntent, frame: TelemetryFrame): CommandAnswer | null {
  if (frame.source !== 'iracing') return null;
  const yes = (text: string): CommandAnswer => ({ intent, text, ok: true });
  const no = (text: string): CommandAnswer => ({ intent, text, ok: false });
  const rc = frame.iracing;

  if (LMU_ONLY_INTENTS.has(intent)) {
    return no("iRacing doesn't give us that one — it's Le Mans Ultimate only.");
  }

  switch (intent) {
    case 'trackLimits': {
      const tl = frame.player?.trackLimits;
      if (!tl || !known(tl.points)) return no('No incident data — not in the car.');
      if (tl.disqualified || rc?.disqualified) return yes(`Disqualified — ${tl.points} incidents.`);
      const parts: string[] = [];
      if (known(tl.pointsLimit) && tl.pointsLimit > 0) {
        const left = tl.pointsLimit - tl.points;
        parts.push(`Incidents — ${tl.points} of ${tl.pointsLimit}.`);
        if (left <= 4) parts.push(left <= 1 ? "One more and you're out." : `${word(left)} to the DQ.`.replace(/^./, (c) => c.toUpperCase()));
      } else {
        parts.push(tl.points === 0 ? 'No incidents.' : `${tl.points} incidents.`);
      }
      if (rc?.black) parts.push('Black flag outstanding — serve it in the pit lane.');
      return yes(parts.join(' '));
    }

    case 'flags': {
      const s = frame.session;
      if (s.phase === 'redFlag' || s.flag === 'red') return yes('Red flag — session stopped.');
      if (!rc) return s.phase === 'fullCourseYellow' ? yes("Caution — pace car's out.") : no('No flag data.');
      if (rc.disqualified) return yes("We've been disqualified.");
      const parts: string[] = [];
      if (rc.caution) {
        parts.push(rc.oneLapToGreen ? "Caution — pace car's in this lap, one to green." : "Caution — pace car's out.");
        parts.push(rc.pitsOpen ? 'Pits are open.' : 'Pits are closed.');
      }
      if (rc.black) parts.push('Black flag for us — serve it in the pit lane.');
      else if (rc.furled) parts.push('Black-and-white warning for us.');
      if (rc.meatball) parts.push('Meatball — the car needs repairs.');
      if (!rc.caution && rc.localYellow) parts.push('Yellow at our station — trouble ahead.');
      if (rc.checkered) parts.push('Chequered flag is out.');
      else if (rc.white) parts.push('White flag — last lap.');
      return yes(parts.length ? parts.join(' ') : 'All clear — green.');
    }

    case 'damage': {
      if (!rc) return no('No damage data — not in the car.');
      if (rc.meatball) return yes('Meatball flag — the car needs repairs. Box for them.');
      if (rc.towSec > 0) return yes(`We're being towed in — about ${Math.round(rc.towSec)} seconds.`);
      return yes("No repair flag — iRacing doesn't give us more detail than that.");
    }

    case 'lapsLeft': {
      if (frame.session.type !== 'qualifying' || !rc || rc.lapLimit <= 0) return null;
      const limit = rc.lapLimit;
      if (rc.sessionDone) return yes("Your run's done.");
      if (rc.outLap || !known(rc.lapsCompleted)) {
        return yes(`Out lap, then ${word(limit)} timed ${limit === 1 ? 'lap' : 'laps'}.`);
      }
      const left = limit - rc.lapsCompleted;
      if (left <= 1) return yes('This is your last timed lap.');
      return yes(`${word(left).replace(/^./, (c) => c.toUpperCase())} timed laps left, including this one.`);
    }

    case 'pitStop': {
      const line = pitStopLine(frame.player?.pitService, frame.player?.repair);
      return line ? yes(line) : no('No pit menu read — not in the car.');
    }

    // Same words as the LMU answers in engineerCommands; the rows come from
    // `driverAids`, which is only on the car driven on this PC.
    case 'brakeBias': {
      const aids = frame.driverAids;
      if (!aids) return no('No bias reading — not in the car.');
      const aid = aids.find((a) => a.key === 'BRAKE_BIAS');
      if (!aid) return no("This car doesn't give us a brake bias reading.");
      const m = /^([\d.]+):[\d.]+$/.exec(aid.text.trim());
      return yes(m ? `Brake bias ${m[1]} front.` : `Brake bias ${aid.text.trim()}.`);
    }

    case 'tractionControl': {
      const aids = frame.driverAids;
      if (!aids) return no('No aid readings — not in the car.');
      const tc = aids.find((a) => a.key === 'tc');
      const tc2 = aids.find((a) => a.key === 'tc2');
      if (!tc && !tc2) return no('No traction control on this car.');
      if (tc && tc2) return yes(`${tc.label} ${tc.text}, TC2 ${tc2.text}.`);
      const one = (tc ?? tc2)!;
      return yes(`${one.label} ${one.text}.`);
    }

    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/*  pitStop                                                                   */
/* -------------------------------------------------------------------------- */

const cap = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());

/** The tyres in `ids` as a driver says them: "four tyres", "fronts", "left front". */
function tyresPhrase(ids: ReadonlySet<PitServiceItem['id']>): string | undefined {
  const lf = ids.has('lf');
  const rf = ids.has('rf');
  const lr = ids.has('lr');
  const rr = ids.has('rr');
  const n = +lf + +rf + +lr + +rr;
  if (n === 0) return undefined;
  if (n === 4) return 'four tyres';
  if (n === 3) return 'three tyres';
  if (n === 2) {
    if (lf && rf) return 'front tyres';
    if (lr && rr) return 'rear tyres';
    if (lf && lr) return 'left-side tyres';
    if (rf && rr) return 'right-side tyres';
    return 'two tyres';
  }
  return lf ? 'left front tyre' : rf ? 'right front tyre' : lr ? 'left rear tyre' : 'right rear tyre';
}

/** "52 litres", "autofuel", or undefined when no fuel goes in. */
function fuelPhrase(ps: PitServiceState, ids: ReadonlySet<PitServiceItem['id']>): string | undefined {
  if (!ids.has('fuel')) return undefined;
  if (ps.autoFuel) return 'autofuel';
  if (known(ps.fuelAddL)) return ps.fuelAddL > 0 ? `${Math.round(ps.fuelAddL)} ${Math.round(ps.fuelAddL) === 1 ? 'litre' : 'litres'}` : undefined;
  return 'fuel';
}

/** The booked items as one list, "four tyres, 52 litres, tear-off, fast repair". */
function serviceList(ps: PitServiceState, ids: ReadonlySet<PitServiceItem['id']>, sayNone: boolean): string[] {
  const tyres = tyresPhrase(ids);
  const fuel = fuelPhrase(ps, ids);
  const out: string[] = [];
  if (tyres) out.push(tyres);
  else if (sayNone && fuel) out.push('no tyres');
  if (fuel) out.push(fuel);
  // Autofuel on with the fuel box clear (measured cap4: menu 0x6F) — the sim
  // decides at the stop, so "no fuel" would be a guess.
  else if (sayNone && tyres) out.push(ps.autoFuel ? 'autofuel on' : 'no fuel');
  if (ids.has('tearoff')) out.push('tear-off');
  if (ids.has('fastRepair')) out.push('fast repair');
  return out;
}

/** What the repair flags add to a stop answer, or ''. */
function repairNote(rep: RepairState | undefined): string {
  if (!rep || rep.required === 'none') return '';
  if (rep.required === 'optional') {
    return known(rep.optionalRepairSec)
      ? `Optional repairs available, about ${Math.round(rep.optionalRepairSec)} seconds.`
      : 'Optional repairs available.';
  }
  const secs = known(rep.repairSec) ? `, about ${Math.round(rep.repairSec)} seconds` : '';
  if (rep.fastRepairQueued) return `Mandatory repairs owed${secs} — the fast repair covers it.`;
  let fr = '';
  if (rep.fastRepairsUnlimited) fr = ' Fast repairs are unlimited — tick one.';
  else if (known(rep.fastRepairsLeft)) {
    const n = rep.fastRepairsLeft;
    fr = n === 0 ? ' No fast repairs left.' : ` ${cap(word(n))} fast ${n === 1 ? 'repair' : 'repairs'} left — tick one.`;
  }
  return `Mandatory repairs owed${secs}.${fr}`;
}

/**
 * The planned stop as iRacing's pit menu has it booked, or null without one.
 * Mid-stop it is what the crew still has to do; a stop just finished (still on
 * pit road) is its length.
 */
export function pitStopLine(ps: PitServiceState | undefined, rep: RepairState | undefined): string | null {
  if (!ps || !Array.isArray(ps.items)) return null;
  const of = (state: PitServiceItem['state']): Set<PitServiceItem['id']> =>
    new Set(ps.items.filter((i) => i.state === state).map((i) => i.id));
  const requested = of('requested');
  const repair = repairNote(rep);
  const join = (...xs: string[]): string => xs.filter(Boolean).join(' ');

  if (ps.active) {
    const at = known(ps.elapsedSec) ? ` — ${Math.round(ps.elapsedSec)} seconds in` : '';
    const left = serviceList(ps, requested, false);
    return left.length ? `Crew's working${at}. Still to do: ${left.join(', ')}.` : `Crew's working${at}. Nearly done.`;
  }
  if (of('done').size > 0) {
    return known(ps.lastStopSec) ? `Stop's done — ${Math.round(ps.lastStopSec)} seconds.` : "Stop's done.";
  }
  const list = serviceList(ps, requested, true);
  if (!list.length) {
    return join(ps.autoFuel ? 'Nothing booked — no tyres, autofuel on.' : 'Nothing booked — no fuel, no tyres.', repair);
  }
  return join(`Next stop: ${list.join(', ')}.`, repair);
}
