import assert from 'node:assert/strict';
import { test } from 'node:test';
import { byMonth, classesIn, classification, eventTitle, filterResults, gained, gainedText, headline, outcome, summarise, typeKey, type Entry, type Me, type ResultHead } from '../src/features/results/model.ts';
import { carName, className, trackName } from '../src/features/results/names.ts';

const me = (o: Partial<Me> = {}): Me => ({ pos: 5, classPos: 2, gridPos: 9, carClass: 'GT3', car: 'BMW', laps: 20, bestLapMs: 100000, status: 'Finished Normally', totalMs: 2_000_000, ...o });
const ev = (o: Partial<ResultHead> = {}): ResultHead => ({ event_key: Math.random().toString(), name: 'X', track: 'MonzaWEC', sim: 'lmu', event_type: 'daily', started_at: '2026-12-28T20:00:00Z', entries: 20, me: me(), ...o });

test('outcomes the servers write', () => {
  assert.deepEqual(['Finished Normally', 'Finished', 'DNF', 'DQ', 'None', null, ''].map(outcome), ['finished', 'finished', 'DNF', 'DQ', 'unknown', 'unknown', 'unknown']);
});
test('a DNF has no finishing place, though the feed gives one', () => {
  assert.deepEqual(headline(me({ status: 'DNF' })), { text: 'DNF', overall: false });
  assert.equal(gained(me({ status: 'DNF' })), null);
  assert.deepEqual(headline(me({ classPos: null })), { text: '5', overall: true });
  assert.deepEqual(headline(me({ classPos: null, pos: null })), { text: '–', overall: false });
  assert.deepEqual(headline(null), { text: '–', overall: false });
});
test('places gained', () => {
  assert.equal(gained(me()), 4); assert.equal(gained(me({ gridPos: null })), null);
  assert.deepEqual([3, -2, 0, null].map(gainedText), ['up 3', 'down 2', 'held place', null]);
});
test('summary counts finishes only', () => {
  const s = summarise([ev({ me: me({ classPos: 1 }) }), ev({ me: me({ classPos: 3 }) }), ev({ me: me({ classPos: 1, status: 'DNF' }) }), ev({ me: me({ classPos: null, pos: 2 }) }), ev({ me: me({ classPos: 8, status: 'None' }) }), ev({ me: null })]);
  assert.deepEqual(s, { races: 5, wins: 1, podiums: 3, average: 2, counted: 2 });
  assert.equal(summarise([]).average, null);
});
test('filters, order and titles', () => {
  assert.deepEqual(['championship', 'daily', 'specialevent', 'race', null].map(typeKey), ['league', 'daily', 'special', 'race', 'race']);
  const rows = [ev({ event_key: 'a', started_at: '2026-01-01T00:00:00Z' }), ev({ event_key: 'b', event_type: 'championship' }), ev({ event_key: 'c', sim: 'iracing', event_type: 'race', name: '' })];
  assert.deepEqual(filterResults(rows, { type: 'all', sim: 'lmu' }).map((r) => r.event_key), ['b', 'a']);
  assert.deepEqual(filterResults(rows, { type: 'league', sim: 'all' }).map((r) => r.event_key), ['b']);
  assert.equal(eventTitle({ name: '', track: 'Red Bull Ring', sim: 'iracing' }), 'Red Bull Ring race');
});
test('months', () => {
  const now = new Date(2026, 11, 29);
  const at = (y: number, m: number, d: number, h = 12) => ev({ started_at: new Date(y, m, d, h).toISOString() });
  const g = byMonth([at(2026, 11, 1, 0), at(2026, 10, 30, 23), at(2025, 11, 31), ev({ started_at: null })], now);
  assert.deepEqual(g.map((x) => [x.title, x.rows.length]), [['December', 1], ['November', 1], ['December 2025', 1], ['No date', 1]]);
});
test('classification: gaps, class places and me', () => {
  const e = (pos: number, cls: string, classPos: number | null, o: Partial<Entry> = {}): Entry => ({ ...me({ pos, classPos, carClass: cls, gridPos: 10 - pos }), name: `D${pos}`, ...o });
  const rows = [e(3, 'GT3', 1, { laps: 18, totalMs: 2_010_000 }), e(1, 'Hyper', 1), e(2, 'Hyper', 2, { totalMs: 2_004_321 }), e(4, 'GT3', 2, { laps: 18, totalMs: 2_075_500 }), e(5, 'GT3', null, { status: 'DNF', totalMs: null, laps: 0, bestLapMs: null })];
  const all = classification(rows, null, me({ pos: 4 }));
  assert.deepEqual(all.map((r) => r.gap), ['33:20', '+4.321', '+2 laps', '+2 laps', 'DNF']);
  assert.deepEqual(all.filter((r) => r.mine).map((r) => r.name), ['D4']);
  const gt = classification(rows, 'GT3', me({ pos: 4 }));
  assert.deepEqual(gt.map((r) => [r.place, r.grid, r.gap]), [[1, 3, '33:30'], [2, 2, '+1:05.5'], [3, 1, 'DNF']]);
  assert.deepEqual(classesIn(rows), [{ cls: 'Hyper', n: 2 }, { cls: 'GT3', n: 3 }]);
  assert.deepEqual(classification([], null, null), []);
});
test('names', () => {
  const codes = { BahrainWEC: 'Bahrain', COTAWEC_NATIONAL: 'COTA National', DaytonaRC: 'Daytona', Indianapolis_RC: 'Indianapolis', LagunaSeca: 'Laguna Seca', LeMansWEC: 'Le Mans', PaulRicard1A: 'Paul Ricard 1A', PortimaoELMS: 'Portimão', RoadAtlanta: 'Road Atlanta', SilverstoneELMS: 'Silverstone ELMS', SpaELMS: 'Spa', WatkinsGlen: 'Watkins Glen',
    'Circuit de la Sarthe Mulsanne': 'Le Mans Mulsanne', 'Autódromo José Carlos Pace': 'Interlagos', 'Paul Ricard - ELMS': 'Paul Ricard', 'Paul Ricard - 1A-V2': 'Paul Ricard 1A-V2', 'Bahrain Outer Circuit': 'Bahrain Outer', 'Silverstone Grand Prix Circuit - WEC': 'Silverstone', 'Circuit de Spa-Francorchamps Endurance': 'Spa Endurance', NewTrackWEC: 'New Track' };
  for (const [k, v] of Object.entries(codes)) assert.equal(trackName(k), v, k);
  assert.equal(trackName('AutÃ³dromo JosÃ© Carlos Pace - Grand Prix', 'iracing'), 'Autódromo José Carlos Pace');
  assert.equal(trackName('Brands Hatch Circuit - Indy', 'iracing'), 'Brands Hatch Circuit - Indy');
  assert.deepEqual([className('GT3'), className('Hyper'), className('LMP2_ELMS'), className('GT3', 'iracing'), className(null)], ['LMGT3', 'Hypercar', 'LMP2 ELMS', 'GT3', 'No class']);
  assert.deepEqual(['BMW GT3 Custom Team 2026 #397', 'Oreca 07 ELMS Custom Team 2025 #397', 'TF Sport 2026 #2:LM', ''].map(carName), ['BMW GT3', 'Oreca 07', 'TF Sport', '']);
});
