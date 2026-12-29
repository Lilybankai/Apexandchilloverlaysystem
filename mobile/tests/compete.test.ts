import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { boardsFrom, defaultBoard, gapFor, layoutBoard, type BoardRow, type MyLap } from '../src/features/compete/board.ts';
import { classesIn, classLabel, mend, shortTrack, tidyCar, venue } from '../src/features/compete/names.ts';
import { calendarNote, countdown, dailyRaces, leagueRaces, missing, raceLine, simgrid } from '../src/features/compete/races.ts';
import { canAdd, MAX_REMINDERS, plan, remindAt, type Reminder } from '../src/features/compete/remindersCore.ts';
import { bar, headToHead, myClasses, rank, type LapRow } from '../src/features/compete/rivals.ts';
import * as core from '../src/features/compete/scheduleCore.ts';

const row = (n: number, you = false): BoardRow => ({ rank: n, driver_id: `d${n}`, display_name: `D${n}`, car: '', lap_ms: 100000 + n * 100, set_at: '', is_you: you, has_trace: true, condition: 'dry', wetness: null, legacy_wet: false });
const board = (size: number, me: number) => Array.from({ length: size }, (_, i) => row(i + 1, i + 1 === me));
const show = (size: number, me: number, n: number) => layoutBoard(board(size, me), n).map((i) => (i.kind === 'row' ? i.row.rank : `+${i.hidden}`)).join(' ');

test('board gaps are from my lap: minus is quicker than me', () => {
  const b = board(5, 3);
  assert.deepEqual(b.map((r) => gapFor(r, b)), [-200, -100, 0, 100, 200]);
  const without = board(3, 0);
  assert.deepEqual(without.map((r) => gapFor(r, without)), [0, 100, 200]);
  assert.equal(gapFor(row(1), []), null);
});
test('my row is always in sight, with a neighbour either side', () => {
  assert.equal(show(4, 2, 10), '1 2 3 4');
  assert.equal(show(9, 2, 5), '1 2 3 4 5 +4');
  assert.equal(show(9, 5, 5), '1 2 3 4 5 6 +3');
  assert.equal(show(6, 5, 5), '1 2 3 4 5 6');
  assert.equal(show(9, 6, 5), '1 2 3 4 5 6 7 +2');
  assert.equal(show(30, 20, 5), '1 2 3 4 5 +13 19 20 21 +9');
  assert.equal(show(30, 30, 5), '1 2 3 4 5 +23 29 30');
  assert.equal(show(8, 0, 5), '1 2 3 4 5 +3');
});
test('opens on the board I last set a time on, else the busiest dry one', () => {
  const f = (t: string, cls: string, car: string, condition: string, laps: number) => ({ track_id: t, track_name: t, car_class: cls, car, condition, laps });
  const boards = boardsFrom([f('a', 'GT3', 'x', 'dry', 2), f('a', 'GT3', 'y', 'dry', 3), f('b', 'GT3', 'x', 'dry', 4), f('b', 'GT3', 'x', 'wet', 9)]);
  assert.equal(boards.length, 3);
  assert.equal(boards[0]!.laps, 5);
  assert.equal(defaultBoard(boards, [], 'lmu')!.trackId, 'a');
  const lap = (t: string, cond: string, at: string, sim = 'lmu'): MyLap => ({ sim, track_id: t, track_name: t, car_class: 'GT3', condition: cond, lap_ms: 1, set_at: at });
  const mine = [lap('a', 'dry', '2026-01-01'), lap('b', 'wet', '2026-02-01'), lap('a', 'dry', '2026-03-01', 'r3e')];
  assert.deepEqual([defaultBoard(boards, mine, 'lmu')!.trackId, defaultBoard(boards, mine, 'lmu')!.condition], ['b', 'wet']);
  assert.equal(defaultBoard(boards, mine, 'lmu', { trackId: 'b', cls: 'GT3', condition: 'dry' })!.condition, 'dry');
  assert.equal(defaultBoard([], mine, 'lmu'), null);
});

const L = (driver_id: string, track_id: string, lap_ms: number, set_at = '2026-01-01'): LapRow => ({ driver_id, track_id, lap_ms, set_at });
test('rivals are placed by average gap over shared tracks, never by points', () => {
  const mine = ['a', 'b', 'c', 'd'].map((t) => L('me', t, 1000));
  const laps = [...['a', 'b', 'c'].map((t) => L('fast', t, 900)), ...['a', 'b', 'c', 'd'].map((t) => L('slow', t, 1200)), ...['a', 'b', 'c'].map((t) => L('near', t, 1010)), L('once', 'a', 500), L('else', 'zz', 1), L('me', 'a', 1000)];
  const t = rank(mine, laps, new Map([['fast', 'Fast']]), 'me');
  assert.equal(t.pos, 2);
  assert.deepEqual(t.above.map((r) => [r.name, r.avgMs]), [['Fast', 100]]);
  assert.deepEqual(t.below.map((r) => r.id), ['near', 'slow']);
  assert.deepEqual(t.all.map((r) => r.id).sort(), ['fast', 'near', 'once', 'slow']);
  assert.equal(rank(mine.slice(0, 1), laps, new Map(), 'me').min, 1);
});
test('head to head counts tracks each way, newest first', () => {
  const mine = [L('me', 'a', 1000), L('me', 'b', 1000, '2026-03-01'), L('me', 'c', 1000), L('me', 'x', 1)];
  const h = headToHead(mine, [L('r', 'a', 900), L('r', 'b', 1100), L('r', 'c', 1000, '2026-02-01'), L('q', 'x', 5)], 'r');
  assert.deepEqual([h.me, h.them], [1, 1]);
  assert.deepEqual(h.lines.map((l) => [l.trackId, l.gapMs]), [['b', -100], ['c', 0], ['a', 100]]);
  assert.deepEqual(bar(-400, 800), { width: 24, left: 26 });
  assert.deepEqual(bar(9000, 9000), { width: 48, left: 50 });
  const lap = (cls: string, t: string, condition = 'dry'): MyLap => ({ sim: 'lmu', track_id: t, track_name: t, car_class: cls, condition, lap_ms: 1, set_at: '2026-01-01' });
  assert.deepEqual(myClasses([lap('A', '1'), lap('B', '1'), lap('B', '2'), lap('A', '3', 'wet'), lap('A', '4', 'wet')]).map((c) => c.cls), ['B', 'A']);
});

test('names', () => {
  assert.equal(mend('Hockenheimring Baden-W\u00c3\u00bcrttemberg'), 'Hockenheimring Baden-Württemberg');
  assert.equal(mend('Autódromo'), 'Autódromo');
  assert.deepEqual(['6 Hours of Portimao', 'Algarve (ELMS)', 'Rolex 6 Hours Of Sao Paulo', 'Circuit de Spa-Francorchamps', '24 Heures du Mans', 'Qatar (WEC)'].map(venue), ['Portimão', 'Portimão', 'Interlagos', 'Spa', 'Le Mans', 'Lusail']);
  assert.deepEqual(['Bahrain International Circuit', 'Bahrain Outer Circuit', 'COTA National Circuit', 'Brands Hatch Circuit - Grand Prix - Grand Prix', 'Brands Hatch Circuit - Indy', 'Paul Ricard - 1A-V2'].map(shortTrack),
    ['Bahrain', 'Bahrain Outer', 'COTA National', 'Brands Hatch', 'Brands Hatch Indy', 'Paul Ricard 1A-V2']);
  assert.equal(shortTrack(null), 'Track to be confirmed');
  assert.equal(tidyCar('BMW GT3 Custom Team 2026 #397:LM'), 'BMW GT3 2026');
  assert.equal(tidyCar('Team WRT 2026 #32:LM'), 'Team WRT 2026 #32');
  assert.deepEqual([classLabel('GT3'), classLabel('GT3', 'iracing')], ['LMGT3', 'GT3']);
  assert.deepEqual(classesIn([], 'LMGTE Fixed'), ['LMGTE']);
  assert.deepEqual(classesIn(null, 'LMP2 & GT3'), ['LMP2', 'LMGT3']);
});

const dailies = (over: Partial<core.Dailies> = {}): core.Dailies => ({
  weekStart: '2026-12-22T11:00:00Z',
  tiers: [{ key: 'beginner', label: 'Beginner', badge: 'Bronze', next: null, upcoming: [], events: [{ title: 'LMP3 Fixed', track: '8 Hours of Bahrain', scene: 'BahrainWEC', classes: ['LMP3'], raceMin: 20, eventMin: 31.5, fixedSetup: true, map: { d: 'M0 0L1 1Z', view: 100 }, minutesUtc: [10, 700, 1430], registrationLeadMin: 30 }] }],
  series: [{ title: 'Brickyard', track: 'Indianapolis Road Course', classes: ['Hypercar'], raceMin: 480, seriesId: 's', slots: [{ id: 'a', startsAt: '2026-12-24T12:00:00Z' }, { id: 'b', startsAt: '2027-01-02T12:00:00Z' }] }],
  ...over,
});
test('daily starts roll over midnight UTC and are never in the past', () => {
  const now = Date.parse('2026-12-24T23:45:00Z');
  const starts = core.restoreDailies(dailies(), now).tiers![0]!.upcoming!.map((u) => u.startsAt);
  assert.deepEqual(starts.slice(0, 4), ['2026-12-24T23:50:00.000Z', '2026-12-25T00:10:00.000Z', '2026-12-25T11:40:00.000Z', '2026-12-25T23:50:00.000Z']);
  assert.equal(core.restoreDailies(dailies(), now).tiers![0]!.next!.registrationOpens, '2026-12-24T23:20:00.000Z');
  assert.deepEqual(core.restoreDailies(dailies(), now + 6 * 60000).tiers![0]!.next!.startsAt, '2026-12-25T00:10:00.000Z');
  assert.deepEqual(core.restoreDailies(dailies(), now).series![0]!.slots!.map((s) => s.id), ['b']);
  assert.equal(core.restoreDailies(dailies(), Date.parse('2027-02-01')).series!.length, 0);
});
test('the UTC pattern moves by an hour on the clock when British Summer Time starts', () => {
  const uk = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const p = dailies({ tiers: [{ key: 'b', label: 'B', events: [{ title: 'x', track: 'y', minutesUtc: [1200] }] }] });
  const ups = core.restoreDailies(p, Date.parse('2027-03-27T00:00:00Z')).tiers![0]!.upcoming!;
  assert.deepEqual(ups.map((u) => u.startsAt), ['2027-03-27T20:00:00.000Z', '2027-03-28T20:00:00.000Z']);
  assert.deepEqual(ups.map((u) => uk(u.startsAt)), ['20:00', '21:00']);
});
const feedOf = (now: number, app: core.Dailies | null, pub: core.Dailies | null): core.Feed => ({
  dailies: app && { payload: app, fetched_at: new Date(now - 3600000).toISOString(), age_sec: 3600 }, dailies_public: pub && { payload: pub, fetched_at: new Date(now - 60000).toISOString(), age_sec: 60 },
});
const pub: core.Dailies = { weekStart: null, tiers: [{ key: 'beginner', label: 'Beginner', events: [{ title: 'LMP3 fixed', track: 'Bahrain WEC', classes: [], minutesUtc: [60] }] }], series: [] };
test('picks between the two daily calendars', () => {
  const during = Date.parse('2026-12-24T00:00:00Z'), after = Date.parse('2026-12-29T11:00:00Z');
  assert.equal(core.dailiesFromFeed(feedOf(during, dailies(), pub), during)!.origin, 'app');
  const p = core.dailiesFromFeed(feedOf(after, dailies(), pub), after)!;
  assert.equal(p.origin, 'public');
  const ev = p.payload.tiers![0]!.events![0]!;
  assert.deepEqual([ev.track, ev.raceMin, ev.classes, !!ev.map], ['8 Hours of Bahrain', 20, ['LMP3'], true]);
  const moved: core.Dailies = { ...pub, tiers: [{ ...pub.tiers![0]!, events: [{ ...pub.tiers![0]!.events![0]!, track: 'Fuji WEC' }] }] };
  const m = core.dailiesFromFeed(feedOf(after, dailies(), moved), after)!.payload.tiers![0]!.events![0]!;
  assert.deepEqual([m.track, m.map, m.raceMin], ['Fuji WEC', undefined, 20]);
  assert.equal(core.dailiesFromFeed(feedOf(after, dailies(), null), after)!.origin, 'stale');
  assert.equal(core.dailiesFromFeed({}, after), null);
  assert.equal(core.dailiesFromFeed(null, after), null);
});
test('the port gives the same answers as the desktop file', () => {
  const desk = createRequire(import.meta.url)('../../electron/control-panel/schedule-core.js') as typeof core;
  const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
  for (const t of ['2026-12-24T23:45:00Z', '2026-12-29T11:00:00Z', '2027-03-28T00:30:00Z', '2027-01-02T12:00:00Z']) {
    const now = Date.parse(t);
    for (const f of [feedOf(now, dailies(), pub), feedOf(now, null, pub), feedOf(now, dailies({ weekStart: null }), null)]) assert.deepEqual(plain(core.dailiesFromFeed(f, now)), plain(desk.dailiesFromFeed(f, now)));
    assert.deepEqual(plain(core.leagueFromFeed(league, now)), plain(desk.leagueFromFeed(league, now)));
  }
});
const league: core.Feed = { league: { fetched_at: '', age_sec: 5, payload: { leagues: [{ id: 1, name: 'Thu', label: 'Thursday league', hint: 'LMP2 & GT3', url: 'https://www.thesimgrid.com/championships/1', races: [
  { id: 1, name: 'R1', startsAt: '2026-12-17T20:00:00Z', ended: true, status: 'done' }, { id: 2, name: 'R2', startsAt: '2026-12-24T20:00:00Z', status: 'next', track: { name: 'Imola (ELMS)' } }, { id: 3, name: 'R3', startsAt: '2026-12-31T20:00:00Z', status: 'upcoming', track: { name: 'COTA (WEC)' }, signupUrl: 'https://evil.example/' }] }] } } };
test('league rounds roll forward and become rows', () => {
  const at = (t: string) => leagueRaces(core.leagueFromFeed(league, Date.parse(t))!.payload);
  assert.deepEqual(at('2026-12-24T19:59:00Z').map((r) => r.title), ['R2', 'R3']);
  const [r3, ...rest] = at('2026-12-24T20:01:00Z');
  assert.equal(rest.length, 0);
  assert.equal(raceLine(r3!), 'LMP2 and LMGT3 at COTA, Thursday league');
  assert.equal(r3!.url, 'https://www.thesimgrid.com/championships/1');
  assert.equal(simgrid('https://www.thesimgrid.com.evil.example/x'), null);
  assert.equal(core.leagueFromFeed(league, Date.parse('2026-12-24T20:01:00Z'))!.payload.leagues![0]!.next!.id, 3);
});
test('daily rows, what I run, and doubt about old calendars', () => {
  const list = dailyRaces(core.restoreDailies(dailies(), Date.parse('2026-12-24T23:45:00Z')));
  assert.equal(new Set(list.map((r) => r.id)).size, list.length);
  assert.equal(raceLine(list[0]!), 'Bahrain, 20 min, Bronze');
  const brick = list.find((r) => r.kind === 'series')!;
  assert.equal(raceLine(brick), 'Hypercar at Indianapolis, 8 hours');
  assert.equal(missing(brick, { classes: null, tracks: null }), null);
  assert.equal(missing(brick, { classes: ['LMGT3'], tracks: null }), 'Hypercar');
  assert.equal(missing(brick, { classes: null, tracks: ['Spa'] }), 'Indianapolis');
  assert.equal(missing({ ...brick, classes: [] }, { classes: ['LMGT3'], tracks: null }), null);
  assert.equal(calendarNote('app', 9e9), null);
  assert.match(calendarNote('public', 22 * 86400)!, /22 days/);
  assert.equal(calendarNote('public', 3600), null);
  assert.deepEqual([countdown(754000), countdown(3 * 3600000 + 300000), countdown(2 * 86400000 + 3600000), countdown(-1)], ['12:34', '3 h 05 min', '2 d 1 h', 'Now']);
});

test('reminders: 15 minutes before, later when that has gone, and a limit', () => {
  const now = Date.parse('2026-12-24T20:00:00Z'), inMin = (m: number) => new Date(now + m * 60000).toISOString();
  assert.deepEqual([60, 10, 3, 0.5, -5].map((m) => remindAt(inMin(m), now)?.lead), [15, 5, 1, undefined, undefined]);
  const r = (i: number, m: number, notifId: string | null = 'n'): Reminder => ({ id: `${i}`, title: '', track: '', startsAt: inMin(m), notifId });
  const full = Array.from({ length: MAX_REMINDERS }, (_, i) => r(i, 60 + i));
  assert.ok(MAX_REMINDERS < 64);
  assert.equal(canAdd(full, inMin(30), now), 'full');
  assert.equal(canAdd([...full.slice(1), r(99, -1)], inMin(30), now), 'ok');
  assert.equal(canAdd([], inMin(0.5), now), 'too_late');
  const list = [r(1, 90), r(2, -1), r(3, 60, null), r(4, 0.5, null)];
  assert.deepEqual(plan(list, true, now).live.map((x) => x.id), ['4', '3', '1']);
  assert.deepEqual(plan(list, true, now).schedule.map((x) => x.id), ['3']);
  assert.deepEqual(plan(list, false, now).cancel.map((x) => x.id), ['1']);
  assert.deepEqual(plan(list, false, now).schedule, []);
});
