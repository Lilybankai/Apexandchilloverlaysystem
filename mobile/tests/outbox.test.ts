import assert from 'node:assert/strict';
import test from 'node:test';
import { outbox } from '../src/features/alerts/outbox.ts';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function phone() {
  const s = { disk: null as number | null, server: 0, sends: [] as number[], fail: '' as '' | 'offline' | 'refused' };
  const open = () => outbox<number>({
    read: async () => s.disk, write: async (v) => { s.disk = v; },
    send: async (v) => { await wait(3); if (s.fail) throw new Error(s.fail); s.sends.push(v); s.server = v; },
    refused: (e) => (e as Error).message === 'refused',
  });
  return { s, open };
}
test('a choice reaches the server and leaves the phone', async () => {
  const { s, open } = phone(); const b = open();
  void b.put(1); await b.flush();
  assert.equal(s.server, 1); assert.equal(s.disk, null); assert.equal(await b.waiting(), null);
});
test('no signal keeps the choice, even across an app restart', async () => {
  const { s, open } = phone(); s.fail = 'offline'; const b = open();
  void b.put(1); await assert.rejects(b.flush()); assert.equal(await b.waiting(), 1); assert.equal(s.disk, 1);
  s.fail = ''; const again = open(); assert.equal(await again.waiting(), 1); await again.flush();
  assert.equal(s.server, 1); assert.equal(s.disk, null);
});
test('quick taps: the last one wins and nothing older lands after it', async () => {
  const { s, open } = phone(); const b = open(); const all: Promise<void>[] = [];
  for (let i = 1; i <= 6; i++) { void b.put(i); all.push(b.flush()); await wait(1); }
  await Promise.all(all); await b.flush();
  assert.equal(s.server, 6); assert.deepEqual([...s.sends].sort((x, y) => x - y), s.sends); assert.equal(s.disk, null);
});
test('a refusal is dropped and told', async () => {
  const { s, open } = phone(); s.fail = 'refused'; const b = open();
  void b.put(1); await assert.rejects(b.flush()); assert.equal(await b.waiting(), null); assert.equal(s.disk, null);
});
