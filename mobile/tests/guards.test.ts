/** A page outside the sign-in guards is where the router sends a signed-out phone: it opened to a blank screen. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const app = new URL('../src/app/', import.meta.url);
const layout = readFileSync(new URL('_layout.tsx', app), 'utf8');
const blocks = [...layout.matchAll(/<Stack\.Protected ([^>]*)>([\s\S]*?)<\/Stack\.Protected>/g)];
const guarded = new Set(blocks.flatMap((b) => [...b[2]!.matchAll(/<Stack\.Screen name="([^"]+)"/g)].map((m) => m[1]!)));

test('every page is behind a sign-in guard', () => {
  const pages = readdirSync(app).filter((f) => !f.startsWith('_')).map((f) => f.replace(/\.tsx$/, ''));
  assert.ok(pages.length > 5);
  assert.deepEqual(pages.filter((p) => !guarded.has(p)), []);
});

test('every guard says where to go instead', () => {
  assert.ok(blocks.length >= 4);
  for (const b of blocks) assert.match(b[1]!, /redirectTo=\{home\}/);
});
