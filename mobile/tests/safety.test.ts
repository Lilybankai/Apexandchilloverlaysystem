import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { REASONS, reportMessage, subjectLine } from '../src/features/safety/words.ts';

const read = (p: string) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('a report leads with what it is about, and names it', () => {
  const m = reportMessage({ kind: 'setup', title: 'Spa\nrace', owner: 'Reed', id: 'abc' }, 'Not a real setup', '  see notes ');
  assert.deepEqual(m.split('\n'), ['Phone app report, setup: Not a real setup', 'Setup: Spa race', 'Shared by: Reed', 'Id: abc', 'Note: see notes']);
  assert.equal(reportMessage({ kind: 'person', name: 'Reed' }, 'Rude or abusive', '').split('\n').length, 2);
});
test('the longest report fits what the server keeps', () => {
  const x = 'x'.repeat(9000);
  assert.ok(reportMessage({ kind: 'answer', question: x, answer: x }, 'Offensive', x).length < 4000);
});
test('every subject offers reasons and a line', () => {
  for (const s of [{ kind: 'person', name: 'Reed' }, { kind: 'setup', title: 'Spa', owner: 'Reed', id: '1' }, { kind: 'answer', question: 'q', answer: 'a' }] as const) {
    assert.ok(REASONS[s.kind].length >= 3); assert.ok(subjectLine(s));
  }
});
test('the AI notice names who gets the question, and is asked before the question is sent', () => {
  const s = read('features/engineer/AskEngineer.tsx');
  assert.match(s, /OpenAI/); assert.match(s, /OpenRouter/);
  assert.ok(s.indexOf('setHeld({ q, retry }); return;') < s.indexOf('void ask(key, q'));
});
test('no screen says where a membership is bought', () => {
  for (const f of ['app/locked.tsx', 'app/sign-in.tsx']) assert.doesNotMatch(read(f), /manage in|made in the Windows/);
});
