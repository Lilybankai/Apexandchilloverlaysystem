/**
 * One corner in words, from the two traces only. Nothing is said that a number does not carry:
 * the floors are the desktop coach's (coachReport.ts), so both stay quiet about the same things.
 */
import type { Row } from './compare.ts';

const LEVEL_MS = 10;
const BRAKE_M = 3, APEX_KPH = 1, PICKUP_M = 5;
export type Tip = { tip: string; detail: string };
export type Facts = { brakeM: number | null; apexKph: number | null; pickupM: number | null; exitKph: number | null; onlyIBrake: boolean; onlyTheyBrake: boolean };

const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);
export function factsOf(row: Row, lengthM: number): Facts {
  const { mine: m, ref: r } = row.main;
  const brake = diff(m.brakeOnD, r.brakeOnD), pick = diff(m.pickupD, r.pickupD);
  return {
    brakeM: brake === null ? null : Math.round(brake * lengthM),
    apexKph: m.minKph === null || r.minKph === null ? null : Math.round(m.minKph - r.minKph),
    pickupM: pick === null ? null : Math.round(pick * lengthM),
    exitKph: m.exitKph === null || r.exitKph === null ? null : Math.round(m.exitKph - r.exitKph),
    onlyIBrake: m.brakeOnD !== null && r.brakeOnD === null, onlyTheyBrake: m.brakeOnD === null && r.brakeOnD !== null,
  };
}
/** A first name or handle short enough to sit in a sentence. */
export const nameOf = (full: string) => (full.length <= 14 ? full : (full.split(/\s+/)[0] ?? full).slice(0, 14));

export function tipFor(row: Row, lengthM: number, rival: string): Tip {
  const who = nameOf(rival), f = factsOf(row, lengthM), p = row.main.phases;
  const early = f.brakeM !== null && f.brakeM <= -BRAKE_M, late = f.brakeM !== null && f.brakeM >= BRAKE_M;
  const slow = f.apexKph !== null && f.apexKph <= -APEX_KPH, fast = f.apexKph !== null && f.apexKph >= APEX_KPH;
  const lazy = f.pickupM !== null && f.pickupM >= PICKUP_M, keen = f.pickupM !== null && f.pickupM <= -PICKUP_M;
  const m = Math.abs(f.brakeM ?? 0), k = Math.abs(f.apexKph ?? 0), t = Math.abs(f.pickupM ?? 0);
  const say = {
    slow: `${k} km/h slower at the apex`, fast: `${k} km/h faster at the apex`,
    lazy: `on the throttle ${t} m later`, keen: `on the throttle ${t} m sooner`,
    early: `brake ${m} m earlier`, late: `brake ${m} m later`,
  };

  if (Math.abs(row.lossMs) < LEVEL_MS) return { tip: 'Nothing in it', detail: `You and ${who} are within a hundredth through here.` };

  if (row.lossMs < 0) {
    const why = keen ? `You are ${say.keen} than ${who}.` : fast ? `You are ${say.fast} than ${who}.` : late ? `You ${say.late} than ${who}.` : `You gain it in small steps, not in one place.`;
    return { tip: 'This one is yours', detail: why };
  }

  // Loss on the straight at full throttle in both cars is not something to coach.
  if (row.main.straightFlag && row.main.straightSec * 1000 > row.lossMs / 2) {
    return { tip: 'It goes on the straight', detail: row.main.straightFlag === 'tow'
      ? `${who} pulls away with both of you flat, then it fades: probably a tow.`
      : `${who} is quicker in a straight line with both of you flat: wing, fuel load or the car.` };
  }

  const entry = p.braking + p.turnIn, mid = p.midCorner, exit = p.exit + p.exitRun;
  const top = Math.max(entry, mid, exit);
  type Pick = 'brakes' | 'early' | 'slow' | 'lazy' | 'late';
  const order: Pick[] = top === entry ? ['brakes', 'early', 'slow', 'lazy', 'late'] : top === mid ? ['slow', 'brakes', 'late', 'lazy', 'early'] : ['lazy', 'slow', 'brakes', 'late', 'early'];
  const holds: Record<Pick, boolean> = { brakes: f.onlyIBrake, early, slow, lazy, late: late && (slow || lazy) };
  switch (order.find((o) => holds[o])) {
    case 'brakes': return { tip: `${who} does not brake here`, detail: slow ? `You do, and you are ${say.slow}.` : 'You touch the brake on the way in.' };
    case 'early': return { tip: `Brake ${m} m later`, detail: slow
      ? `You are ${say.slow}${lazy ? `, and ${say.lazy}` : ''}.` : lazy ? `You match ${who} at the apex but are ${say.lazy}.`
      : f.apexKph === null ? `You brake that much before ${who}.` : `You ${fast ? `are ${say.fast}` : `match ${who} at the apex`}, so the time goes on the way in.` };
    case 'slow': return { tip: 'Carry more speed in', detail: f.brakeM === null || early
      ? `You are ${say.slow}${lazy ? ` and ${say.lazy}` : ''}.` : late ? `You ${say.late}, but you are ${say.slow}.`
      : `Same braking point, but ${say.slow}.` };
    case 'lazy': return { tip: 'Get on the throttle sooner', detail: slow ? `You are ${say.slow} and ${say.lazy} than ${who}.` : `You are ${say.lazy} than ${who}.` };
    case 'late': return { tip: `Brake ${m} m earlier`, detail: `You ${say.late} than ${who}, then give it back: you are ${slow ? say.slow : say.lazy}.` };
    default: if (f.exitKph !== null && f.exitKph <= -2) return { tip: 'Carry more speed out', detail: `You leave the corner ${-f.exitKph} km/h slower than ${who}.` };
      return { tip: 'Small losses all the way through', detail: 'No single thing stands out in the two traces.' };
  }
}
