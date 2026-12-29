/** The rules for one press, on both ends. Pure, and what the desktop would have to keep to as well. */
export type Press = { id: string; action: string; dir: 1 | -1; at: number };
/** A press older than this when it reaches the PC is thrown away, never done late. */
export const PRESS_LIVES_MS = 1500;
/** How long the phone waits before it says it has heard nothing. */
export const ANSWER_MS = 2500;
/** A second touch this soon after the first one landed is a shaky finger, not a decision. */
export const BOUNCE_MS = 400;

export type Verdict = 'run' | 'late' | 'repeat';
/** The PC's side: `now` and `at` on one clock (the link agrees the difference when it opens). */
export function judge(p: Press, now: number, seen: Set<string>): Verdict {
  if (seen.has(p.id)) return 'repeat';
  seen.add(p.id);
  const age = now - p.at;
  return age > PRESS_LIVES_MS || age < -PRESS_LIVES_MS ? 'late' : 'run';
}

export type Mark = { phase: 'waiting' | 'done' | 'failed'; press: string; at: number; why?: string };
/** The phone's side: a one-shot button ignores touches while it waits and just after. A step takes every one. */
export const blocked = (mark: Mark | undefined, step: boolean, now: number) =>
  !step && !!mark && (mark.phase === 'waiting' || (mark.phase === 'done' && now - mark.at < BOUNCE_MS));
/** An answer only counts for the newest press of that button. */
export const settle = (mark: Mark | undefined, press: string, now: number, why?: string): Mark | undefined =>
  mark?.press === press && mark.phase === 'waiting' ? { phase: why ? 'failed' : 'done', press, at: now, why } : mark;
