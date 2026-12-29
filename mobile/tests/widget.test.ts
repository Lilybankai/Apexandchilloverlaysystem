import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertPath } from '../src/features/alerts/links.ts';
import { buildTimeline, buildWidget, clip, keep, type NextRace, type WidgetData } from '../src/features/widget/widget.ts';

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m).getTime(); // local, as the phone shows it
const HOUR = 3600000;
const race = (ms: number, title = 'GT3 Sprint', belled = false): NextRace => ({ title, track: 'Monza', startsAt: new Date(ms).toISOString(), belled });
const now = at(29, 14, 20); // a Tuesday
const data = (over: Partial<WidgetData> = {}): WidgetData => ({
  at: now, calendar: true, races: [race(at(29, 20))],
  week: { monday: '2026-12-28', clean: 41, laps: 49, drivingMs: 2 * HOUR + 600000, at: now }, pc: { on: true, at: now }, ...over,
});

test('a race today: its time, a countdown, and the right page', () => {
  const w = buildWidget(data(), now);
  assert.equal(w.name, 'GT3 Sprint');
  assert.equal(w.track, 'Monza');
  assert.equal(w.when, 'Today 20:00');
  assert.equal(w.date, 'Tue 29 Dec 20:00');
  assert.equal(w.startsAt, at(29, 20));
  assert.equal(w.soon, true);
  assert.equal(w.note, '');
  assert.equal(w.url, 'apexaio://compete/schedule');
});
test('tomorrow and later in the week; under a day away counts by the second', () => {
  const near = buildWidget(data({ races: [race(at(30, 9, 5))] }), now);
  assert.deepEqual([near.when, near.soon], ['Tomorrow 09:05', true]);
  const far = buildWidget(data({ races: [race(at(30, 20))] }), now);
  assert.deepEqual([far.when, far.soon], ['Tomorrow 20:00', false]);
  assert.equal(buildWidget(data({ races: [race(at(31, 20))] }), now).when, 'Thu 20:00');
  assert.equal(buildWidget(data({ races: [race(at(29, 20) + 14 * 24 * HOUR)] }), now).when, 'Tue 12 Jan 20:00');
});
test('at midnight "Tomorrow" turns into "Today" by itself', () => {
  const t = buildTimeline(data({ races: [race(at(30, 0, 30))], pc: null }), at(29, 23, 50));
  assert.equal(t[0]!.props.when, 'Tomorrow 00:30');
  const midnight = t.find((e) => e.at === at(30, 0))!;
  assert.equal(midnight.props.when, 'Today 00:30');
  assert.equal(midnight.props.date, t[0]!.props.date);
});
test('a race that has started makes way for the next, to the second', () => {
  const t = buildTimeline(data({ races: [race(at(29, 20), 'First'), race(at(29, 22), 'Second')] }), now);
  const shown = (ms: number) => t.filter((e) => e.at <= ms).at(-1)!.props;
  assert.equal(shown(at(29, 20) - 1).name, 'First');
  assert.equal(shown(at(29, 20)).name, 'Second');
  assert.equal(shown(at(29, 22)).name, '');
  assert.deepEqual([shown(at(29, 22)).when, shown(at(29, 22)).note], ['Next race', 'Open Apex to update']);
});
test('a race I set a reminder for comes first, as on Home', () => {
  const races = [race(at(29, 18), 'League'), race(at(29, 21), 'Mine', true)];
  assert.equal(buildWidget(data({ races }), now).name, 'Mine');
  assert.equal(buildWidget(data({ races }), at(29, 21)).note, 'Open Apex to update');
});
test('the races kept: none that have started, reminders never crowded out', () => {
  const many = Array.from({ length: 20 }, (_, i) => race(now + (i + 1) * HOUR, `L${i}`));
  const kept = keep([race(now - 1), ...many, race(now + 50 * HOUR, 'Mine', true)], now);
  assert.equal(kept.length, 8);
  assert.equal(kept[0]!.title, 'Mine');
  assert.equal(kept[1]!.title, 'L0');
  assert.deepEqual(keep([{ ...race(now), startsAt: 'soon' }], now), []);
});
test('no race: said only while the calendar is known to be empty', () => {
  assert.equal(buildWidget(data({ races: [] }), now).note, 'Nothing coming up');
  assert.equal(buildWidget(data({ races: [] }), now + 24 * HOUR).note, 'Open Apex to update');
  assert.equal(buildWidget(data({ races: [], calendar: false }), now).note, 'Open Apex to update');
});
test('the PC is dated, and dropped once it is old', () => {
  assert.deepEqual([buildWidget(data(), now).pc, buildWidget(data(), now).pcOn], ['PC on at 14:20', true]);
  assert.equal(buildWidget(data({ pc: { on: false, at: now } }), now).pc, 'PC off at 14:20');
  assert.equal(buildWidget(data(), now).pcDate, 'PC on at 14:20, 29 Dec');
  assert.equal(buildWidget(data({ pc: null }), now).pc, '');
  const t = buildTimeline(data(), now);
  assert.equal(t.filter((e) => e.at < now + 2 * HOUR).at(-1)!.props.pc, 'PC on at 14:20');
  assert.equal(t.filter((e) => e.at <= now + 2 * HOUR).at(-1)!.props.pc, '');
});
test('the week says how far it goes, and is gone when a new one starts', () => {
  const w = buildWidget(data(), now);
  assert.deepEqual([w.week, w.weekUnit, w.weekTime, w.weekLabel, w.weekDate], ['41', 'clean laps', '2 h 10 min', 'Your week', 'week of 28 Dec']);
  assert.equal(buildWidget(data(), at(30, 9)).weekLabel, 'Your week to Tue');
  const over = Date.UTC(2027, 0, 4);
  assert.equal(buildWidget(data(), over - 1).week, '41');
  assert.equal(buildWidget(data(), over).week, '');
  assert.ok(buildTimeline(data(), now).some((e) => e.at === over));
});
test('unknown is never a figure; a real nought is', () => {
  const week = data().week!;
  assert.equal(buildWidget(data({ week: null }), now).week, '');
  for (const clean of [NaN, -1, Infinity]) assert.equal(buildWidget(data({ week: { ...week, clean } }), now).week, '');
  const none = buildWidget(data({ week: { ...week, clean: 0, laps: 0, drivingMs: 0 } }), now);
  assert.deepEqual([none.week, none.weekTime], ['0', '']);
  assert.equal(buildWidget(data({ week: { ...week, clean: 1 } }), now).weekUnit, 'clean lap');
});
test('long names are cut between words, odd ones tidied', () => {
  const long = clip('Apex and Chill Racing GT3 Sprint Championship Season Four Round Eleven Decider');
  assert.ok(long.length <= 60 && long.endsWith('…') && !long.includes(' …'));
  assert.equal(clip('x'.repeat(90)).length, 60);
  assert.equal(clip('  GT3 \n Sprint '), 'GT3 Sprint');
  assert.equal(buildWidget(data({ races: [race(at(29, 20), ' ')] }), now).name, 'Your next race');
});
test('signed out or locked: nothing of the account is left', () => {
  for (const s of ['signed_out', 'locked'] as const) {
    const t = buildTimeline(s, now);
    assert.equal(t.length, 1);
    const { note, noteSub, when, date, url, weekUrl, pcUrl, ...rest } = t[0]!.props;
    assert.ok(note.startsWith('Open Apex') && url && when === 'Apex AIO' && date === when);
    assert.ok(Object.values(rest).every((v) => v === '' || v === 0 || v === false));
  }
  assert.equal(buildWidget('signed_out', now).note, 'Open Apex to sign in');
});
test('every entry is in order, safe for iOS to store, and opens a page an alert may open', () => {
  const states = [data(), data({ races: [], week: null, pc: null }), data({ races: Array.from({ length: 8 }, (_, i) => race(now + (i + 1) * 30 * HOUR)) }), 'signed_out', 'locked'] as const;
  for (const s of states) {
    const t = buildTimeline(s, now);
    assert.equal(t[0]!.at, now);
    assert.ok(t.length <= 40);
    t.forEach((e, i) => {
      assert.ok(Number.isFinite(e.at) && (!i || e.at > t[i - 1]!.at));
      for (const v of Object.values(e.props)) assert.ok(['string', 'number', 'boolean'].includes(typeof v) && !Number.isNaN(v));
      assert.ok(!/—|NaN|undefined|null/.test(JSON.stringify(e.props)));
      for (const u of [e.props.url, e.props.weekUrl, e.props.pcUrl]) assert.ok(u.startsWith('apexaio://') && alertPath(u.slice('apexaio:/'.length)));
    });
  }
});
