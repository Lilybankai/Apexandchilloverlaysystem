import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanCode, emailProblem, membershipText, passwordProblem } from '../src/features/account/rules.ts';
import { alertPath } from '../src/features/alerts/links.ts';
import { LATER, normalise, withLater } from '../src/features/alerts/prefs-core.ts';
import { pcLine } from '../src/features/home/pc-line.ts';
import { barHeight, buildWeek, weekKeys } from '../src/features/home/week.ts';

const row = (day: string, clean: number, ms = 60000) => ({ day, laps: clean + 1, clean_laps: clean, driving_ms: ms, distance_m: 1 });

test('week runs Monday to Sunday, across a year end', () => {
  assert.deepEqual(weekKeys(new Date('2026-12-29T10:00:00Z')).filter((_, i) => i === 0 || i === 6), ['2026-12-28', '2027-01-03']);
  assert.equal(weekKeys(new Date('2027-01-03T23:59:00Z'))[0], '2026-12-28');
  assert.equal(weekKeys(new Date('2027-01-04T00:01:00Z'))[0], '2027-01-04');
});
test('several rows on a day add up; other weeks are left out', () => {
  const w = buildWeek([row('2026-12-28', 4), row('2026-12-28', 2), row('2026-12-29', 3), row('2026-12-27', 50)], new Date('2026-12-29T10:00:00Z'));
  assert.deepEqual(w.days.map((d) => d.clean), [6, 3, 0, 0, 0, 0, 0]);
  assert.equal(w.clean, 9);
  assert.equal(w.drivingMs, 180000);
  assert.deepEqual(w.days.filter((d) => d.today).map((d) => d.label), ['Tue']);
});
test('bars: empty day flat, one lap still visible', () => {
  assert.equal(barHeight(0, 10), 0);
  assert.equal(barHeight(0, 0), 0);
  assert.equal(barHeight(1, 100), 0.08);
  assert.equal(barHeight(10, 10), 1);
});
test('PC line', () => {
  const ago = (s: number) => `${s}s ago`;
  assert.deepEqual(pcLine([{ online: true, age_sec: 3, state: { simRunning: true, track: 'Bahrain', sessionType: 'Practice' } }], ago), { online: true, title: 'Apex is open on your PC', sub: 'Bahrain, practice' });
  assert.equal(pcLine([{ online: true, age_sec: 3, state: null }], ago).sub, 'No sim running');
  assert.equal(pcLine([{ online: false, age_sec: 900, state: {} }, { online: false, age_sec: 60, state: {} }], ago).sub, 'Last seen 60s ago');
  assert.equal(pcLine([], ago).title, 'Link your PC');
});
test('only our own screens open from an alert', () => {
  for (const ok of ['/team', '/team/stints', '/team/stints?event=ab-12', '/team/hours', '/review?lap=12&rival=a-b', '/compete/schedule']) assert.equal(alertPath(ok), ok);
  for (const bad of ['https://evil.example', '//evil.example', '/account', '/team/../account', 'apexaio://team', '/review?x=https://a/b', '/review#x', null, 4]) assert.equal(alertPath(bad), null);
});
test('codes and passwords follow the desktop rules', () => {
  assert.equal(cleanCode(' 123 456 '), '123456');
  assert.equal(cleanCode('12345'), null);
  assert.equal(cleanCode('https://x/?code=1'), null);
  assert.equal(passwordProblem('1234567') === null, false);
  assert.equal(passwordProblem('12345678'), null);
  assert.equal(emailProblem(' a@b.co '), null);
  assert.notEqual(emailProblem('a@b'), null);
});
test('membership in plain words, never a price', () => {
  const e = { entitled: true, source: 'stripe', status: 'active', trialEnd: null, currentPeriodEnd: '2027-01-12T12:00:00Z' };
  assert.equal(membershipText(e).sub, 'Renews on 12 January 2027.');
  assert.equal(membershipText({ ...e, cancelAtPeriodEnd: true }).sub, 'Yours until 12 January 2027.');
  assert.equal(membershipText({ ...e, entitled: false, status: 'canceled' }).title, 'Ended');
  assert.equal(membershipText({ ...e, entitled: false, status: 'none' }).title, 'Not active');
  assert.equal(membershipText(null).title, 'Not checked');
});
test('saved alerts are made safe', () => {
  assert.equal(normalise(null), null);
  assert.equal(normalise({ role: 'driver' }), null);
  const p = normalise({ role: 'boss', alerts: { next_up: true, race_soon: 'yes', other: true } })!;
  assert.equal(p.role, 'custom');
  assert.deepEqual([p.alerts.next_up, p.alerts.race_soon, Object.keys(p.alerts).length], [true, false, 8]);
});
test('settings saved before a key existed', () => {
  const read = (raw: unknown) => { const a = withLater(raw, normalise(raw))!.alerts; return [a.calls, a.plan]; };
  assert.deepEqual(read({ role: 'driver', alerts: { next_up: true } }), [true, true]);
  assert.deepEqual(read({ role: 'quiet', alerts: { next_up: true } }), [true, false]);
  assert.deepEqual(read({ role: 'custom', alerts: { calls: false, plan: false } }), [false, false]);
  assert.equal(withLater(null, normalise(null)), null); assert.equal(LATER[0], 'plan');
});

test('the alert switches are read in one place, so no screen can show an old copy', () => {
  const src = new URL('../src/', import.meta.url);
  const readers = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8').includes("'companion_prefs_get'"));
  assert.deepEqual(readers.map((f) => f.replaceAll('\\', '/')), ['features/alerts/prefs.ts']);
});
