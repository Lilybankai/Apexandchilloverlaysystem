import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import * as K from '../src/features/board/link.ts';
import { damageWords, hear, NO_NEWS, pitWords, strip, withNews } from '../src/features/board/race.ts';

const USER = '11111111-1111-4111-8111-111111111111', PC = '22222222-2222-4222-8222-222222222222', PHONE = '33333333-3333-4333-8333-333333333333';
const CODE = 'ABCD-EFGH-JKMN', BYE = '{"t":"bye"}';
const KEY = 'fceec243c6a6bba207cd5250c02155ce35d77178aa369b0e9170700a5d6ec5fc', MAC = '0e510c562144a5f3f4d0e422a5f2d3967a561babc51c40a7c08a6c9049e7f29c';
const key = K.makeKey(USER, PC, CODE);
const says = (m: object) => K.seal(key, PHONE, 'pc', m);
const hear1 = (p: unknown) => K.fromPc(p, key, PHONE);

test('codes: typed any way, read one way', () => {
  for (const c of ['abcd-efgh-jkmn', ' ABCD EFGH JKMN ', 'ABCDEFGHJKMN', 'AbCd.EfGh/jKmN']) assert.equal(K.cleanCode(c), 'ABCDEFGHJKMN');
  assert.equal(K.cleanCode('oO0-iIlL1'), '00011111');
  assert.deepEqual(['', 'ab', 'abcd', 'abcde', 'ABCD-', 'abcdefghjkmnpq'].map(K.groupCode), ['', 'AB', 'ABCD', 'ABCD-E', 'ABCD', 'ABCD-EFGH-JKMN']);
});

test('the figures both halves must reach', () => {
  assert.equal(key, KEY);
  assert.equal(K.macOf(key, 'pc', PHONE, BYE), MAC);
  // The same sums done by Node, so a slip in our own library use cannot hide.
  assert.equal(key, createHash('sha256').update(`apex-board-v1|${USER}|${PC}|ABCDEFGHJKMN`).digest('hex'));
  assert.equal(K.macOf(key, 'pc', PHONE, 'é ✓ 🏁'), createHmac('sha256', Buffer.from(key, 'hex')).update(`1|pc|${PHONE}|é ✓ 🏁`, 'utf8').digest('hex'));
  assert.equal(K.makeKey(USER.toUpperCase(), PC.toUpperCase(), 'abcdefghjkmn'), key);
  assert.notEqual(K.makeKey(USER, PC, 'ABCD-EFGH-JKMP'), key);
});

const desk = path.join(import.meta.dirname, '..', '..', 'electron', 'board-link.js');
test('the desktop reaches them too', { skip: existsSync(desk) ? false : 'the desktop half is not here' }, () => {
  const d = createRequire(import.meta.url)(desk);
  assert.equal(d.makeKey(USER, PC, 'abcd efgh jkmn').toString('hex'), key);
  const env = K.seal(key, 'pc', PHONE, { t: 'bye' });
  assert.ok(d.readEnvelope(env) && d.macMatches(Buffer.from(key, 'hex'), env));
  assert.deepEqual(hear1(d.seal(Buffer.from(key, 'hex'), PHONE, 'pc', { t: 'here', n: 'a', now: 5 })), { t: 'here', n: 'a', now: 5 });
});

test('only signed word from this PC to this phone counts', () => {
  const good = says({ t: 'ans', id: 'a', ok: true });
  assert.deepEqual(hear1(good), { t: 'ans', id: 'a', ok: true });
  const other = '44444444-4444-4444-8444-444444444444';
  for (const [why, bad] of Object.entries({
    body: { ...good, body: good.body.replace('true', 'false') }, mac: { ...good, mac: good.mac.replace(/^./, (c) => (c === '0' ? '1' : '0')) },
    'no mac': { ...good, mac: undefined }, 'short mac': { ...good, mac: good.mac.slice(1) }, version: { ...good, v: 2 },
    'another phone': K.seal(key, other, 'pc', { t: 'gone' }), 'moved to us': { ...K.seal(key, other, 'pc', { t: 'gone' }), to: PHONE },
    'our own, sent back': K.seal(key, 'pc', PHONE, { t: 'gone' }), 'our own, turned round': { ...K.seal(key, 'pc', PHONE, { t: 'gone' }), to: PHONE, from: 'pc' },
    'another key': K.seal(K.makeKey(USER, PC, 'ZZZZ-ZZZZ-ZZZZ'), PHONE, 'pc', { t: 'gone' }), 'who, with a body': { ...good, mac: 'x', who: true },
    'too big': says({ t: 'ans', id: 'a', ok: false, why: 'x'.repeat(K.BODY_MAX) }),
  })) assert.equal(hear1(bad), null, why);
  assert.deepEqual(hear1({ v: 1, to: PHONE, from: 'pc', who: true }), { t: 'who' });
  assert.equal(hear1({ v: 1, to: other, from: 'pc', who: true }), null);
  assert.ok(K.same('abc', 'abc') && !K.same('abc', 'abd') && !K.same('abc', 'ab') && !K.same('', 'a'));
});

test('junk, signed or not, never throws and never gets through', () => {
  for (const p of [null, undefined, 7, 'x', [], {}, { v: 1, to: PHONE, from: 'pc' }, { v: 1, to: PHONE, from: 'pc', body: {}, mac: 'a'.repeat(64) }]) assert.equal(hear1(p), null);
  for (const b of ['', '{', 'null', '7', '[]', '{}', '{"t":"nope"}', '{"t":"here","n":1,"now":2}', '{"t":"here","n":"a","now":"2"}', '{"t":"ans","id":"a"}', '{"t":"state"}'])
    assert.equal(hear1({ v: 1, to: PHONE, from: 'pc', body: b, mac: K.macOf(key, PHONE, 'pc', b) }), null, b);
  assert.deepEqual(hear1(says({ t: 'state', now: 1, sim: 'doom', onTrack: 'yes', r: { 'os.shutdown': { on: true }, __proto__: { on: true }, 'pit.request': { on: 1, value: ' A\n B\u202e ' }, 'pit.fuelRatio': 9, 'overlay.show': { on: true } }, race: { lap: '4', fuelLaps: null, pit: {}, damage: { repairSec: 'x' }, flag: { kind: 'red' } } })),
    { t: 'state', now: 1, sim: null, onTrack: false, r: { 'pit.request': { value: 'A B' }, 'overlay.show': { on: true } }, race: { lap: null, fuelLaps: null, gapAhead: null, pit: { inLaps: null }, damage: { repairSec: null, words: '' }, flag: null } });
  assert.deepEqual(hear1(says({ t: 'ans', id: 'a', ok: false })), { t: 'ans', id: 'a', ok: false, why: 'That did not work' });
  assert.deepEqual(hear1(says({ t: 'gone', off: 1 })), { t: 'gone', off: false });
});

test("the PC's clock: the quickest of the last six round trips", () => {
  assert.equal(K.offsetOf([]), null);
  let c = K.tick([], 1000, 1400, 6500); // 400 there and back, lopsided
  assert.equal(K.offsetOf(c), 5300);
  c = K.tick(c, 6000, 6040, 11_260);
  assert.equal(K.offsetOf(c), 5240);
  for (let i = 0; i < 5; i++) c = K.tick(c, 11_000 + i, 11_300 + i, 16_400 + i);
  assert.equal(K.offsetOf(c), 5240, 'still within six');
  c = K.tick(c, 20_000, 20_300, 25_400);
  assert.equal(K.offsetOf(c), 5250, 'then it is let go');
  assert.equal(c.length, 6);
  assert.equal(K.tick(c, 10, 5, 0), c, 'an answer before the question is no reading');
  c = K.tick(c, 30_000, 30_060, 95_030);
  assert.deepEqual([K.offsetOf(c), c.length], [65_000, 1], 'the PC clock was set: the old readings go');
});

test('is the link up?', () => {
  const f = K.NO_FACTS(0), on = { ...f, joined: true, everJoined: true, changedAt: 1000 };
  assert.deepEqual([K.linkState(f, 10), K.linkState(f, 8000)], ['joining', 'signal']);
  assert.deepEqual([K.linkState(on, 2000), K.linkState(on, 9000)], ['joining', 'silent']);
  const up = { ...on, heardAt: 20_000 };
  assert.deepEqual([K.linkState(up, 27_999), K.linkState(up, 28_000)], ['up', 'silent']);
  assert.equal(K.linkState({ ...up, joined: false, changedAt: 21_000 }, 21_001), 'signal', 'a dropped line is down at once');
  assert.equal(K.linkState({ ...up, gone: 'off' }, 20_001), 'off');
  assert.equal(K.linkState({ ...up, gone: 'removed' }, 20_001), 'removed');
  assert.equal(K.linkState({ ...on, who: true }, 1001), 'unknown');
  assert.equal(K.linkState({ ...up, who: true }, 20_001), 'up', 'an unsigned message does not cut a working link');
});

test('news is timed on the phone, from when it first arrived', () => {
  const calm: K.LiveRace = { lap: 3, fuelLaps: null, gapAhead: null, pit: null, damage: null, flag: null };
  const pit = (inLaps: number | null) => ({ ...calm, pit: { inLaps } }), hit = (repairSec: number, words = 'Front aero') => ({ ...calm, damage: { repairSec, words } });
  let n = hear(NO_NEWS, pit(2), 1000);
  n = hear(n, pit(1), 11_000);
  assert.equal(withNews(pit(1), n, 11_000).pit!.since, 10);
  assert.equal(strip(withNews(pit(1), n, 11_000)).grown, false);
  n = hear(n, pit(0), 12_000);
  assert.equal(withNews(pit(0), n, 12_000).pit!.since, 0, 'box this lap is said again');
  n = hear(hear(n, pit(1), 13_000), pit(0), 14_000);
  assert.equal(n.pit!.from, 12_000, 'but only once');
  assert.deepEqual(hear(n, null, 15_000), NO_NEWS);
  n = hear(NO_NEWS, hit(14), 0);
  assert.equal(hear(n, hit(6), 5000).damage!.from, 0, 'being repaired');
  assert.equal(hear(n, hit(30), 5000).damage!.from, 5000, 'hit again');
  assert.equal(hear(n, hit(14, 'Rear aero'), 5000).damage!.from, 5000);
  assert.deepEqual([pitWords(null), pitWords(0), pitWords(1), damageWords(null), damageWords(13.6)], ['Box soon', 'Box this lap', 'Box in 1 lap', 'Damage', '14 s to repair']);
});
