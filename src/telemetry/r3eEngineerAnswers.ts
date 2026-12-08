/**
 * @file src/telemetry/r3eEngineerAnswers.ts
 * @module telemetry/r3eEngineerAnswers
 *
 * The phrase-list answers RaceRoom needs said differently. `engineerCommands`
 * asks here first on a RaceRoom frame; `null` means "answer as usual" — the
 * generic answers already work on the R3E frame for position, gaps, lap
 * times, sector splits (RaceRoom publishes every car's), fuel, live tyre
 * temperatures and wear, pressures and laps / time left.
 *
 * - **trackLimits** — RaceRoom's incident points against the server's limit,
 *   the cut warnings, and the penalties still to serve, by name.
 * - **flags** — the player's own flags (black, the black-and-white warnings,
 *   blue, a yellow ahead and how far), the sector yellows, the last lap.
 * - **damage** — RaceRoom publishes engine, gearbox, aero and suspension
 *   health separately; the LMU answer only knows aero and suspension.
 * - **fuel** — with fuel use OFF (Leaderboard Challenge) the tank never moves;
 *   said so rather than "no fuel read".
 * - **rating** — the game's own rating/reputation (ranked races) and the
 *   projected change.
 * - **tractionControl** — the aid's on/off state (RaceRoom has no TC map).
 * - Questions only LMU has data for (virtual energy, hybrid, reference pace,
 *   brake wear, brake bias, weather) — said plainly.
 */

import { UNKNOWN_VALUE } from './types';
import type { R3eRaceControl, TelemetryFrame } from './types';
import type { CommandAnswer, CommandIntent } from './engineerCommands';
import { speakableWhere } from './yellowCause';

/**
 * Intents with no RaceRoom data (keep in step with engineer-panel.js
 * R3E_HIDDEN_INTENTS). Sector splits are NOT here: RaceRoom publishes them.
 */
export const R3E_UNAVAILABLE_INTENTS: ReadonlySet<string> = new Set([
  'energy',
  'fuelRatio',
  'hybrid',
  'pace',
  'paceAlien',
  'paceCompetitive',
  'paceMidpack',
  'brakes',
  'brakeBias',
  'weather',
]);

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number): string => WORDS[n] ?? String(n);
const cap = (s: string): string => s.replace(/^./, (c) => c.toUpperCase());

/** Spoken penalty names, by kind. */
const PENALTY: Readonly<Record<string, string>> = {
  driveThrough: 'drive-through',
  stopAndGo: 'stop-and-go',
  pitStop: 'pit-stop penalty',
  timeDeduction: 'time penalty',
  slowDown: 'slow-down',
};

function known(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

/** "A drive-through to serve." / "A slow-down — give back a second." / '' when none. */
function penaltiesLine(rc: R3eRaceControl): string {
  if (!rc.pending.length) return '';
  const parts = rc.pending.map((p) => {
    if (p.kind === 'slowDown' && p.value > 0) return `a slow-down — give back ${p.value === 1 ? 'a second' : `${p.value} seconds`}`;
    return `a ${PENALTY[p.kind] ?? 'penalty'}`;
  });
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `${cap(list)} to serve.`;
}

/** A health figure as said: "85 percent". */
const pct = (h: number): string => `${Math.round(h * 100)} percent`;

/** RaceRoom's answer to `intent`, or null to fall through to the generic one. */
export function r3eAnswer(intent: CommandIntent, frame: TelemetryFrame): CommandAnswer | null {
  if (frame.source !== 'r3e') return null;
  const yes = (text: string): CommandAnswer => ({ intent, text, ok: true });
  const no = (text: string): CommandAnswer => ({ intent, text, ok: false });
  const rc = frame.r3e?.raceControl;

  if (R3E_UNAVAILABLE_INTENTS.has(intent)) {
    if (intent === 'weather') return no("RaceRoom doesn't publish the weather.");
    if (intent === 'brakeBias') return no("RaceRoom doesn't give us a bias reading we can trust.");
    return no("RaceRoom doesn't give us that one — it's Le Mans Ultimate only.");
  }

  switch (intent) {
    case 'trackLimits': {
      if (!rc) return no('No incident data — not in the car.');
      const parts: string[] = [];
      if (rc.finishStatus === 'dq') return yes(rc.incidentPoints >= 0 ? `Disqualified — ${rc.incidentPoints} incident points.` : 'Disqualified.');
      if (rc.incidentPoints >= 0) {
        if (rc.maxIncidentPoints > 0) {
          const left = rc.maxIncidentPoints - rc.incidentPoints;
          parts.push(`Incident points — ${rc.incidentPoints} of ${rc.maxIncidentPoints}.`);
          if (left <= Math.ceil(rc.maxIncidentPoints * 0.3)) parts.push(left <= 1 ? "You're on the limit." : `${cap(word(left))} to the limit.`);
        } else {
          parts.push(rc.incidentPoints === 0 ? 'No incident points.' : `${rc.incidentPoints} incident points.`);
        }
      }
      if (rc.cutWarnings >= 0) parts.push(rc.cutWarnings === 0 ? 'No cut warnings.' : `${cap(word(rc.cutWarnings))} cut ${rc.cutWarnings === 1 ? 'warning' : 'warnings'}.`);
      if (frame.player?.trackLimits?.lapValid === false) parts.push("This lap's invalid.");
      const pens = penaltiesLine(rc);
      if (pens) parts.push(pens);
      if (!parts.length) return no('No incident data this session.');
      return yes(parts.join(' '));
    }

    case 'flags': {
      if (!rc) return null;
      const parts: string[] = [];
      if (rc.finishStatus === 'dq') return yes("We've been disqualified.");
      if (rc.black) parts.push('Black flag for us — serve it in the pit lane.');
      if (rc.warning === 'blueFlag' || rc.warning === 'blueFlagFinal') parts.push('Black-and-white for blue flags — let the faster car by.');
      else if (rc.warning === 'wrongWay') parts.push("Wrong way — turn it round when it's safe.");
      if (rc.blue) parts.push('Blue flag for us — let the car behind through.');
      if (rc.yellowPositionsGained > 0) parts.push(`Give ${rc.yellowPositionsGained === 1 ? 'the place' : `${word(rc.yellowPositionsGained)} places`} back — gained under yellow.`);
      const sectors = frame.session.sectorFlags;
      const lit = sectors ? sectors.map((f, i) => (f === 'yellow' || f === 'doubleYellow' ? i + 1 : 0)).filter((n) => n > 0) : [];
      const where = rc.closestYellowM > 0 ? speakableWhere(rc.closestYellowM, frame.session.trackLengthM) : null;
      if (rc.yellow || lit.length) {
        const zone = lit.length === 1 ? `Yellow in sector ${lit[0]}` : lit.length > 1 ? `Yellows in sectors ${lit.join(' and ')}` : 'Yellow ahead';
        parts.push(`${zone}${where ? ` — incident ${where}` : ''}.`);
      }
      if (rc.checkered) parts.push("Chequered flag's out for us.");
      else if (rc.finalLap) parts.push('This is the last lap.');
      return yes(parts.length ? parts.join(' ') : 'All clear — green.');
    }

    case 'damage': {
      if (!rc) return no('No damage data — not in the car.');
      const d = rc.damage;
      if (!d) return yes('Damage is off in this session.');
      const named: Array<[string, number]> = [
        ['engine', d.engine],
        ['gearbox', d.transmission],
        ['aero', d.aero],
        ['suspension', d.suspension],
      ];
      // Under 2 % off is noise — a clean car read 1.0 and a nudge 0.999.
      const hurt = named.filter(([, h]) => h < 0.98).sort((a, b) => a[1] - b[1]);
      if (!hurt.length) return yes("Car's clean — no damage.");
      const list = hurt.slice(0, 3).map(([n, h]) => `${n} ${pct(h)}`);
      const worst = hurt[0]![1];
      const lead = worst < 0.5 ? 'Heavy damage' : worst < 0.85 ? 'Damage' : 'Light damage';
      return yes(`${lead} — ${list.join(', ')}.`);
    }

    case 'fuel': {
      if (rc && rc.fuelUse === 0) return yes("Fuel use is off this session — the tank won't go down.");
      return null;
    }

    case 'tractionControl': {
      if (!rc) return no('No aid readings — not in the car.');
      if (rc.tc < 0) return no("This car doesn't give us a traction control reading.");
      return yes(rc.tc > 0 ? "Traction control's on." : "Traction control's off.");
    }

    case 'lapsLeft': {
      if (rc?.finalLap && frame.session.type === 'race') return yes('This is the last lap.');
      return null;
    }

    case 'rating':
      return ratingAnswer(frame, yes, no);

    default:
      return null;
  }
}

/** "What's my rating": the game's rating and reputation, and the projection in a ranked race. */
function ratingAnswer(
  frame: TelemetryFrame,
  yes: (t: string) => CommandAnswer,
  no: (t: string) => CommandAnswer,
): CommandAnswer {
  const me = frame.standings.find((e) => e.isOwn === true) ?? frame.standings.find((e) => e.isPlayer);
  const r = me?.r3eRating;
  const rep = me?.r3eReputation;
  if (!me || !known(r)) {
    return no(frame.r3e?.ranked ? 'No rating read for us yet.' : "No rating here — that's ranked races only.");
  }
  const parts = [`Rating ${Math.round(r)}${known(rep) ? `, reputation ${Math.round(rep * 10) / 10}` : ''}.`];
  const dr = me.r3eRatingDelta;
  const drep = me.r3eReputationDelta;
  const signed = (n: number, d: number): string => {
    const v = Math.round(n * d) / d;
    return v === 0 ? 'level' : v > 0 ? `plus ${v}` : `minus ${-v}`;
  };
  if (typeof dr === 'number' && Number.isFinite(dr)) {
    parts.push(
      `If it finished now, ${signed(dr, 1)}${typeof drep === 'number' && Number.isFinite(drep) ? `, reputation ${signed(drep, 10)}` : ''}.`,
    );
  }
  return yes(parts.join(' '));
}
