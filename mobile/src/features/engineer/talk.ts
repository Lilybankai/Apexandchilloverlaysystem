/** What the phone can say itself, what it suggests asking, and how a reply reads on screen. Pure. */
import { known, lapTime } from '../../lib/format.ts';
import { clockNow, damageOf, gapTo, rainLine, rangeOf, rivals, suggestCall, type GapTrend, type Payload } from '../team/model.ts';
import { raceGap, radioName, relaySummary } from './summary.ts';

export type FailKind = 'offline' | 'slow' | 'signed_out' | 'member' | 'budget' | 'server';
export type Exchange = {
  id: number; question: string; at: number; state: 'pending' | 'answered' | 'failed';
  /** As the engineer wrote it, so a follow-up is checked against the same words. */
  answer?: string; answeredAt?: number; remaining?: number; fail?: FailKind; sentAt?: number;
};
export type Moment = { p: Payload; age: number; trend?: GapTrend | null };

export const MAX_QUESTION = 200, MAX_MESSAGE = 120;
export const FAIL_TEXT: Record<FailKind, string> = {
  offline: 'No connection. Check your signal and try again.',
  slow: 'That took too long. Try again.',
  signed_out: 'You have been signed out. Sign in again from your account.',
  member: 'Asking the engineer needs an active Apex membership.',
  budget: 'You have used all your questions for this month. You can still ask for position, gaps, fuel or energy left, last lap, damage and time left.',
  server: 'No answer from the engineer. Try again.',
};
/** Trying again cannot help until something else changes. */
export const canRetry = (f: FailKind) => f === 'offline' || f === 'slow' || f === 'server';

/** Errors from `functions.invoke`: an HTTP refusal carries the response, a lost connection carries what fetch threw. */
export function failOf(e: { name?: string; context?: { status?: number; name?: string } } | null): FailKind {
  const status = e?.context?.status;
  if (status === 401) return 'signed_out';
  if (status === 403) return 'member';
  if (status) return 'server';
  if (e?.context?.name === 'AbortError' || e?.context?.name === 'TimeoutError') return 'slow';
  return e?.name === 'FunctionsFetchError' ? 'offline' : 'server';
}

/** Follow-ups ("and on energy?") need the last exchange. The PC forgets it after 90 seconds, so the phone does too. */
export function previousOf(talk: Exchange[], now: number): { question: string; answer: string; secondsAgo: number } | undefined {
  const last = talk.findLast((x) => x.state === 'answered');
  if (!last || now - last.answeredAt! >= 90_000) return undefined;
  return { question: last.question, answer: last.answer!, secondsAgo: Math.max(0, Math.round((now - last.answeredAt!) / 1000)) };
}

/** The reply is spelt for a voice ("1 46.4", "1 oh 3.4"). Put the lap clock back for reading. */
export const readable = (answer: string) =>
  answer.replace(/(?<!\b(?:sector|car|lap number|turn|position|P) )\b(\d) (?:oh (\d\.\d)|([1-5]\d\.\d))\b/gi, (_, m, oh, s) => `${m}:${oh ? `0${oh}` : s}`);

/** Why this cannot go to the driver yet, or null. Nothing is ever cut to fit. */
export function messageProblem(text: string): string | null {
  const over = text.trim().length - MAX_MESSAGE;
  return over > 0 ? `${over} ${over === 1 ? 'letter' : 'letters'} too long. Shorten it so the driver gets all of it.` : null;
}

/* ---- Answers that need no engineer ---- */

const plain = (q: string) => q.toLowerCase().replace(/[’`]/g, "'").replace(/[?!.,]/g, ' ').replace(/\b(what|how|where)'s\b/g, '$1 is')
  .replace(/\s+/g, ' ').trim().replace(/^(?:please|hey|ok|okay) /, '').replace(/ (?:please|right now|now|at the moment)$/, '');
const lap = (sec: number) => lapTime(Math.round(sec * 10) * 100).slice(0, -2);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

type Local = [RegExp, (m: RegExpMatchArray, o: Moment) => string | null];
/**
 * Whole questions only, one meaning each. "Where are we" (a status ask) and
 * "how long left" (of what?) go to the engineer. So does anything the car is
 * not sending: null here means ask.
 */
const LOCAL: Local[] = [
  [/^(?:(?:what|which) (?:position|place) (?:are we|am i|is the car)(?: in)?|(?:what is )?(?:our|my|the) (?:class )?position|position)$/, (_, { p }) => {
    const { me } = rivals(p.standings);
    if (!known(me?.classPosition) || me.classPosition < 1 || !me.carClass) return null;
    return `P${me.classPosition} of ${p.standings!.filter((r) => r.carClass === me.carClass).length} in class.`;
  }],
  [/^(?:(?:what is )?(?:(?:the|our|my) )?gap (?:to )?(?:the )?(?:car )?(ahead|in front|behind)(?: of us)?|how far (?:is|away is|back is) the car (ahead|in front|behind)|(?:the )?car (ahead|in front|behind))$/, (m, { p, trend }) => {
    const back = (m[1] ?? m[2] ?? m[3]) === 'behind';
    const { me, ahead, behind } = rivals(p.standings), r = back ? behind : ahead;
    if (!me || !r || p.session?.type !== 'race') return null;
    const sec = raceGap(p, r, me), laps = gapTo(r, me).laps;
    if (sec === null && laps === null) return null;
    const far = sec !== null ? `${sec.toFixed(1)} seconds` : Math.abs(laps!) < 1 ? null : `More than ${plural(Math.floor(Math.abs(laps!)), 'lap')}`;
    if (!far) return null;
    const way = sec === null ? null : trend?.trend(r.slotId);
    return `${far} ${back ? 'back' : 'up'} to ${radioName(r)}${r.carNumber ? ` in #${r.carNumber}` : ''}.${r.inPit ? ' They are in the pits.' : way === 'closing' ? ' The gap is shrinking.' : way === 'opening' ? ' The gap is growing.' : ''}`;
  }],
  [/^(?:how (?:much|many laps of) (fuel|energy)(?: is| do we have| have we got)? (?:left|remaining)|(?:laps of )?(fuel|energy) (?:left|remaining))$/, (m, { p }) => {
    const energy = (m[1] ?? m[2]) === 'energy', r = rangeOf(p.fuel);
    if (!r || p.fuel?.fuelUseOff) return null;
    const mine = energy ? r.energy : r.fuel;
    if (mine?.laps == null) return null;
    const level = energy ? `${Math.round(r.energy!.pct)}%` : `${r.fuel!.litres!.toFixed(1)} litres`;
    const other = energy ? r.fuel?.laps : r.energy?.laps;
    const first = other != null && r.limiting !== (energy ? 'energy' : 'fuel') ? ` ${energy ? 'Fuel' : 'Energy'} runs out first, in ${other.toFixed(1)}.` : '';
    return `${mine.laps.toFixed(1)} laps of ${energy ? 'energy' : 'fuel'} left, ${level}.${first}`;
  }],
  [/^(?:(?:what (?:was|is) )?(?:our|my) last lap(?: time)?|(?:what was )?(?:the )?last lap time|last lap)$/, (_, { p }) => {
    const s = rivals(p.standings).me?.lastLapSec;
    return known(s) && s > 0 ? `Last lap ${lap(s)}.` : null;
  }],
  [/^(?:(?:is there |do we have |have we got |what is the )?(?:any |the )?damage(?: (?:on|to) the car)?|how long (?:is the repair|are the repairs|will the repairs? take))$/, (_, { p }) => {
    const d = p.car?.damage;
    if (!d || (known(d.partsDetached) && d.partsDetached > 0)) return null;
    if (d.hasDamage === false && known(d.worst)) return 'No damage.';
    const x = damageOf(d);
    if (!x || x.pct === null) return null;
    return `${x.title}, ${x.pct}%. ${x.repairSec ? `${x.repairSec} seconds to repair.` : 'No repair time yet.'}`;
  }],
  [/^(?:how (?:long|much time) (?:is )?(?:left|to go|remaining) in the race|how much time (?:is |do we have )?left|(?:race )?time (?:left|remaining))$/, (_, { p, age }) => {
    const sec = clockNow(p.session?.timeRemainingSec, age);
    if (!sec) return null;
    const min = Math.floor(sec / 60), h = Math.floor(min / 60);
    return min < 1 ? 'Less than a minute left.' : `${[h ? plural(h, 'hour') : '', min % 60 ? plural(min % 60, 'minute') : ''].filter(Boolean).join(' ')} left.`;
  }],
  // The summary only says "rain later". The pit wall has the forecast itself.
  [/^(?:is (?:there )?(?:any )?rain (?:coming|on the way|expected)|is it going to rain|will it rain|when will it rain)$/, (_, { p }) => {
    const line = rainLine(p.weather);
    return line ? `${line}.` : null;
  }],
];
export function localAnswer(question: string, o: Moment): string | null {
  const q = plain(question);
  for (const [re, say] of LOCAL) {
    const m = q.match(re);
    if (m) return say(m, o);
  }
  return null;
}

/* ---- What is worth asking now ---- */

export const ASK = {
  finish: 'Can we make it to the end?', box: 'Should we box this lap?', need: 'How much fuel do we need to finish?', rain: 'Is rain on the way?',
  repair: 'How long is the repair?', catching: 'Are we catching the car ahead?', caught: 'Is the car behind catching us?',
  tyres: 'How are the tyres?', pace: 'How is our pace?', status: 'How are we doing?',
} as const;
const CLOSE_SEC = 3;

export function suggestions({ p, trend }: Moment): string[] {
  const out: string[] = [];
  const r = rangeOf(p.fuel), { me, ahead, behind } = rivals(p.standings);
  if (r && r.laps !== null && !r.makesIt && (r.boxNow || r.laps < 2)) out.push(ASK.box);
  if ((p.weather?.forecast ?? []).some((f) => known(f.rainChance) && f.rainChance >= 0.5) || (p.weather?.rainIntensity ?? 0) > 0) out.push(ASK.rain);
  const near = (x: typeof ahead) => { const g = x && me ? raceGap(p, x, me) : null; return g !== null && (g < CLOSE_SEC || trend?.trend(x!.slotId) === 'closing'); };
  if (near(behind)) out.push(ASK.caught);
  if (near(ahead)) out.push(ASK.catching);
  if (damageOf(p.car?.damage)?.repairSec) out.push(ASK.repair);
  if (r?.toFlag) out.push(ASK.finish);
  return [...out, ASK.tyres, ASK.pace, ASK.status].slice(0, 5);
}

/* ---- Demo ---- */

/** The demo has no engineer behind it: a few questions, answered from the demo car. */
export function demoAnswer(question: string, o: Moment): string {
  const s = relaySummary(o.p, o), q = plain(question);
  if (!s) return 'No telemetry.';
  const f = (k: string) => s[k] as number;
  const time = (k: string) => lap(f(k));
  if (/\btyres?\b|temp|wear/.test(q)) return `Tyres: ${s.tyres}. The worst one has ${f('tyreWorstPct')}% tread left.`;
  if (/catching us|behind/.test(q)) return trendLine(o, 'behind');
  if (/catch|ahead/.test(q)) return trendLine(o, 'ahead');
  if (/\bbox\b|\bpit\b/.test(q)) { const c = suggestCall(o.p, { repair: true, swap: false }); return c.kind === 'box' ? `I'd ${c.title.toLowerCase()}: ${f('energyLaps')} laps of energy left.` : `${c.title}. ${c.sub}.`; }
  if (/make it|finish|to the end|fuel|energy/.test(q)) return f('energyLaps') >= f('lapsToFinish') ? `Yes, ${f('energyLaps')} laps of energy for ${f('lapsToFinish')} to go.` : `Not without stopping. You have ${f('energyLaps')} laps of energy and ${f('lapsToFinish')} laps to go.`;
  if (/\bpace\b|lap times?/.test(q)) return `Last lap ${time('lastLapSec')}, averaging ${time('myAvgLapSec')}.`;
  if (/how are we doing|status|update/.test(q)) return `P${f('classPosition')} in class, ${f('lapsToFinish')} laps to go, ${f('energyLaps')} laps of energy left.`;
  return 'The demo only knows a few questions. Try one of the suggestions. In your own races you can ask anything about the car.';
}
function trendLine({ p, trend }: Moment, side: 'ahead' | 'behind'): string {
  const { me, [side]: r } = rivals(p.standings);
  const gap = me && r ? raceGap(p, r, me) : null;
  if (!r || gap === null) return `Nobody close ${side}.`;
  const t = trend?.trend(r.slotId);
  const yes = side === 'ahead' ? `Yes, you're catching ${radioName(r)}` : `Yes, ${radioName(r)} is closing`;
  const no = side === 'ahead' ? `No, ${radioName(r)} is pulling away` : `No, you're pulling away from ${radioName(r)}`;
  return `${t === 'closing' ? yes : t === 'opening' ? no : `The gap to ${radioName(r)} is steady`}, ${gap.toFixed(1)} seconds.`;
}
