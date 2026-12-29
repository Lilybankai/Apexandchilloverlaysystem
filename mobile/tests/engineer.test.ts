import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { DEMO_START, demoPayload } from '../src/features/team/demo.ts';
import { gapTo, GapTrend, rivals, type Payload, type Row } from '../src/features/team/model.ts';
import { canAsk, relaySummary } from '../src/features/engineer/summary.ts';
import { ASK, demoAnswer, failOf, localAnswer, messageProblem, previousOf, readable, suggestions, type Exchange } from '../src/features/engineer/talk.ts';

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
// The repo root is CommonJS, so Node will not import the function's file in place. Same text, loaded as a module.
const { clockify, guardAnswer, speakable, wrongNoRead } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(read('supabase/functions/engineer/guard.ts')))}`) as
  typeof import('../../supabase/functions/engineer/guard.ts');

const OPENED = DEMO_START + (6 * 3600 - (2 * 3600 + 45 * 60 + 52)) * 1000;
const p = demoPayload(OPENED);
const trend = new GapTrend();
for (let s = 80; s >= 0; s -= 4) {
  const { me, ahead, behind } = rivals(demoPayload(OPENED - s * 1000).standings);
  for (const r of [ahead, behind]) trend.add(r!.slotId, OPENED - s * 1000, gapTo(r!, me!).sec);
}
const o = { p, age: 1, trend };
const summary = relaySummary(p, o)!;
type Block = Record<string, unknown>;
const block = (k: string, s: Block = summary) => s[k] as Block;
const guard = (question: string, answer: string, s: Block = summary) => guardAnswer({ question, answer, summary: clockify(s), previous: null }).ok;

/** A payload with one of everything the PC sends and the demo leaves out. */
function full(): Payload {
  const q = demoPayload(OPENED) as Payload & Record<string, never>;
  Object.assign(q.session!, { flag: 'green' });
  Object.assign(q.car!, { hybrid: { chargeFraction: 0.62 } });
  Object.assign(q.fuel!, { pitThisLap: true, fuelToFinishLiters: 250, refuelToFinishLiters: 232.1, fuelDeltaLiters: -232.1, virtualEnergyDeltaPct: -240, veCarsAheadPittingFirst: 1, veCarsAheadCompared: 3 });
  for (const r of q.standings!) Object.assign(r, { avg5Laps: 5 });
  q.standings![7]!.inPit = true;
  return q;
}

test('every field name is one the PC sends and the prompt explains', () => {
  const pc = read('src/telemetry/engineerSummary.ts'), prompt = read('supabase/functions/engineer/index.ts');
  const lapped = full();
  Object.assign(lapped.standings![6]!, { classLapsBehind: 2, classLapsBehindExact: 2.4, gapToClassLeaderSec: -1 });
  const names = new Set<string>();
  const walk = (v: unknown) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { names.add(k); walk(x); } };
  walk(relaySummary(full(), o)); walk(relaySummary(lapped, o));
  assert.ok(names.size > 70, `${names.size}`);
  for (const n of names) {
    assert.match(pc, new RegExp(`^  ${n}\\??:`, 'm'), `${n} is not in engineerSummary.ts`);
    assert.match(prompt, new RegExp(`\\b${n}\\b`), `${n} is not in the prompt`);
  }
});

test('the demo car comes out as the PC would send it', () => {
  const want: Block = {
    track: 'Spa-Francorchamps', session: 'race', connected: true, class: 'LMGT3', position: 7, classPosition: 4, currentLap: 84, lastLapSec: 139.4,
    carsInClass: 9, carsTotal: 12, fuelLaps: 5.1, energyLaps: 3.4, energyPct: 12, fuelPerEnergyRatio: 0.99, fuelToFlag: 'short', timeRemainingMin: 165.9,
    tyres: 'in the window', tyreOptimalC: 92, tyreWorstPct: 48, tyreWearPctPerLap: 1.9, tyreLapsLeft: 17, tyreCompound: 'Medium',
    damage: 'light', repairSec: 14, weather: 'DRY', rain: 'rain later', trackTempC: 25, airTempC: 17, classRetired: 1, classAheadInPitNow: 0,
  };
  for (const [k, v] of Object.entries(want)) assert.deepEqual(summary[k], v, k);
  assert.deepEqual(summary.tyreTreadPct, [61, 48, 66, 57], 'wear in the relay is the fraction left');
  assert.equal(block('ahead').name, 'Lindqvist'); assert.equal(block('ahead').gapSec, 3.8);
  assert.equal(block('behind').gapSec, 11.2);
  assert.equal(block('classLeader').name, 'Keller'); assert.equal(block('classLeader').gapSec, 41.2);
  const mine = (summary.classStandings as Block[]).find((r) => r.me)!;
  assert.deepEqual([mine.pos, mine.gap, mine.interval], [4, 41.2, 3.8]);
});

test('trends turn round: closing is positive, per lap', () => {
  // The demo takes 0.55 s a lap out of the car ahead and 0.05 out of the one behind.
  assert.ok(Math.abs((summary.aheadTrendSecPerLap as number) - 0.5) <= 0.1, String(summary.aheadTrendSecPerLap));
  assert.equal(summary.lapsToCatchAhead, 7);
  assert.ok(Math.abs(summary.behindTrendSecPerLap as number) <= 0.1);
  const none = relaySummary(p, { age: 1 })!;
  assert.ok(!('aheadTrendSecPerLap' in none) && !('lapsToCatchAhead' in none));
});

test('unknown stays out: no -1, no invented zero, nothing the relay lacks', () => {
  const q = demoPayload(OPENED);
  Object.assign(q.fuel!, { lapsRemaining: -1, levelLiters: -1, virtualEnergyPct: -1, virtualEnergyLapsRemaining: -1, virtualEnergyPerLapPct: -1, perLapAvgLiters: -1, lapsToFinish: -1, refuelToFinishLiters: 0, fuelToFinishLiters: -1 });
  Object.assign(q.session!, { timeRemainingSec: -1, lapsRemaining: -1 });
  Object.assign(q.car!, { damage: null }); q.car!.tyres!.rearRight = { wear: -1, tempC: -1 };
  for (const r of q.standings!) Object.assign(r, { lastLapSec: -1, pitStops: undefined, avg5Sec: undefined, bestLapSec: -1 });
  const s = relaySummary(q, { age: 1 })!, text = JSON.stringify(s);
  assert.doesNotMatch(text, /:-1\b|[[,]-1\b|null|NaN/);
  for (const k of ['fuelLaps', 'fuelL', 'energyPct', 'lapsToFinish', 'refuelToFinishL', 'timeRemainingMin', 'damage', 'repairSec', 'tyreTreadPct', 'tyreCoreC', 'lastLapSec', 'myPitStops', 'classAheadNoStopYet']) assert.ok(!(k in s), k);
  assert.equal(s.fuelToFlag, 'unknown');
  for (const k of ['pitLossSec', 'pitExitPosition', 'lastSectorsSec', 'paceBand', 'pacePercent', 'trackLimits', 'fuelLastLapL', 'energyLastLapPct']) assert.ok(!(k in summary), k);
  assert.equal(summary.yellows, 'not known', 'absent would be read as all green');
  assert.ok(relaySummary({ session: { type: 'practice' } }, { age: 1 }), 'a bare payload does not throw');
});

test('a lapped car is laps, never seconds', () => {
  const q = demoPayload(OPENED), me = q.standings![6]!, next = q.standings![7]!;
  Object.assign(me, { classLapsBehind: 1, classLapsBehindExact: 1.2, gapToClassLeaderSec: -1 });
  Object.assign(next, { classLapsBehind: 3, classLapsBehindExact: 3.4, gapToClassLeaderSec: -1, lapsCompleted: me.lapsCompleted! - 2, lapFraction: 0.1 });
  const s = relaySummary(q, o)!, row = (s.classStandings as Block[]).find((r) => r.pos === 5)!;
  assert.equal(row.lapsToMe, 2); assert.equal(row.lapsDown, 3); assert.ok(!('toMe' in row) && !('gap' in row));
  assert.ok(!('gapSec' in block('behind', s))); assert.ok(!('behindTrendSecPerLap' in s));
  assert.equal(block('classLeader', s).lapsDown, 1); assert.ok(!('gapSec' in block('classLeader', s)));
  assert.match(localAnswer('gap behind', { p: q, age: 1 })!, /^More than 2 laps back/);
});

test('a teammate at the wheel is "me", and practice has no race gap', () => {
  const q = demoPayload(OPENED);
  Object.assign(q.standings![6]!, { isPlayer: false, teammateDriving: true });
  assert.equal(relaySummary(q, o)!.classPosition, 4);
  q.session!.type = 'practice';
  assert.ok(!('gapSec' in block('ahead', relaySummary(q, o)!)));
  assert.equal(localAnswer('gap ahead', { p: q, age: 1 }), null);
});

test('an old signal is refused', () => {
  assert.ok(canAsk(p, 12)); assert.ok(!canAsk(p, 12.1));
  assert.equal(relaySummary(p, { age: 13 }), null);
  assert.ok(!canAsk({ ...p, connected: false } as Payload, 1));
});

test('a full class of long names still fits the function', () => {
  const q = full();
  q.standings = Array.from({ length: 60 }, (_, i): Row => ({ ...q.standings![6]!, slotId: i, position: i + 1, classPosition: i + 1, isPlayer: i === 40, driverName: `Someone ${'Verylongsurname'.repeat(2)}${i}`, carNumber: String(100 + i), gapToClassLeaderSec: i * 7.3 }));
  const s = relaySummary(q, o)!, rows = s.classStandings as Block[];
  assert.ok(JSON.stringify(s).length < 6000, String(JSON.stringify(s).length));
  assert.equal(s.classStandingsPartial, true);
  for (const pos of [1, 40, 41, 42]) assert.ok(rows.some((r) => r.pos === pos), `P${pos}`);
});

test("the function's own guard passes right answers and stops wrong ones", () => {
  const p2 = (clockify(summary).classStandings as Block[]).find((r) => r.pos === 2)!;
  for (const [q, a] of [
    ['Can we make it to the end?', `Not without stopping, ${summary.energyLaps} laps of energy with ${summary.lapsToFinish} to go.`],
    ['what is the gap to the leader', '41.2 seconds to Keller.'], ['pace of P2', `P2 last did a ${p2.last}.`], ['how are the tyres', 'In the window, 48% on the worst one.'],
    ['are we catching the car ahead', `Yes, ${summary.aheadTrendSecPerLap} a lap, about ${summary.lapsToCatchAhead} laps to catch him.`],
    ['how long is the repair', '14 seconds.'], ['gap between P5 and P6', '3.7 seconds.'],
  ] as const) assert.ok(guard(q, a), `${q}: ${a}`);
  for (const [q, a] of [
    ['Can we make it to the end?', 'Yes, 9.7 laps in hand.'], ['gap to P2', '3.8 seconds.'], ['what is the gap to the leader', '18.4 seconds.'], ['how much fuel do we need to finish', 'Add 63 litres.'],
  ] as const) assert.ok(!guard(q, a), `${q}: ${a}`);
  assert.ok(wrongNoRead('how are the tyres', 'No read on that.', clockify(summary)), 'a wrong no-read is caught too');
});

test('demo answers only use figures from the demo car', () => {
  for (const q of Object.values(ASK)) {
    const a = localAnswer(q, o) ?? demoAnswer(q, o);
    assert.doesNotMatch(a, /undefined|NaN|The demo only/, q);
    if (!localAnswer(q, o)) assert.ok(guard(q, a), `${q}: ${a}`);
  }
  assert.match(demoAnswer('who won in 1998', o), /only knows a few/);
});

test('plain questions are answered on the phone', () => {
  const say = (q: string) => localAnswer(q, o);
  assert.equal(say('What position are we in?'), 'P4 of 9 in class.');
  assert.equal(say('What’s the gap ahead?'), '3.8 seconds up to Lindqvist in #92. The gap is shrinking.');
  assert.equal(say('gap to the car behind'), '11.2 seconds back to Okafor in #31.');
  assert.equal(say('How much fuel do we have left?'), '5.1 laps of fuel left, 17.8 litres. Energy runs out first, in 3.4.');
  assert.equal(say('energy left'), '3.4 laps of energy left, 12%.');
  assert.equal(say('What was our last lap?'), 'Last lap 2:19.4.');
  assert.equal(say('Any damage?'), 'Aero damage, 13%. 14 seconds to repair.');
  assert.equal(say('How much time is left?'), '2 hours 45 minutes left.');
  assert.equal(say('Is it going to rain?'), '60% chance of rain in 45 min.');
});
test('anything with a second meaning goes to the engineer', () => {
  for (const q of ['Can we make it on fuel?', 'where are we', 'how long left', 'what position is he in', 'overall position', 'gap to P2', 'is this the last lap', 'how many laps left', 'how much fuel do we need', 'gap ahead of P2', "P2's last lap", 'what is the damage to our race', 'position of the car ahead']) assert.equal(localAnswer(q, o), null, q);
  assert.equal(localAnswer('damage', { p: { ...p, car: { ...p.car, damage: null } }, age: 1 }), null, 'no reading is not "no damage"');
});

test('suggestions fit the moment', () => {
  const now = suggestions(o);
  assert.ok(now.includes(ASK.rain) && now.includes(ASK.catching) && now.includes(ASK.repair) && !now.includes(ASK.box));
  const q = full(); q.weather!.forecast = [];
  assert.equal(suggestions({ p: q, age: 1 })[0], ASK.box);
  assert.ok(suggestions({ p: {}, age: 1 }).length >= 3);
});

test('the spoken lap clock reads as a time again', () => {
  for (const a of ['Last lap 1:46.4, averaging 2:03.4.', '1:22.4 against 1:22.9']) assert.equal(readable(speakable(a)), a);
  for (const a of ['Sector 1 32.4, sector 2 41.0.', 'P4, 20.9 seconds back.', 'Cores 90, 94, 88, 91.']) assert.equal(readable(a), a);
});
test('a long answer is never cut for the driver', () => {
  assert.equal(messageProblem('a'.repeat(120)), null);
  assert.match(messageProblem('a'.repeat(121))!, /^1 letter too long/);
});
test('follow-ups carry the last answer for 90 seconds, failures never', () => {
  const x = (e: Partial<Exchange>): Exchange => ({ id: 1, question: 'q', at: 0, state: 'answered', answer: 'a', answeredAt: 1000, ...e });
  assert.deepEqual(previousOf([x({}), x({ id: 2, state: 'failed' })], 31_000), { question: 'q', answer: 'a', secondsAgo: 30 });
  assert.equal(previousOf([x({})], 91_000), undefined);
  assert.equal(previousOf([], 0), undefined);
});
test('each refusal says what it is', () => {
  const http = (status: number) => failOf({ name: 'FunctionsHttpError', context: { status } });
  assert.deepEqual([401, 403, 502].map(http), ['signed_out', 'member', 'server']);
  assert.equal(failOf({ name: 'FunctionsFetchError', context: { name: 'TypeError' } }), 'offline');
  assert.equal(failOf({ name: 'FunctionsFetchError', context: { name: 'AbortError' } }), 'slow');
});
