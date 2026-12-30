/**
 * test-board-sql.mjs — migration 0064 (who may join a button board) in an in-process
 * Postgres. Never touches the cloud.
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-board-sql.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) { console.log('SKIPPED test-board-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.'); process.exit(0); }
const { PGlite } = await import(pathToFileURL(path.join(lib, 'dist', 'index.js')).href);
const db = new PGlite();
// As Supabase has them: Realtime sets the topic and the claims, then tries a read and a write.
await db.exec(`create role anon; create role authenticated; create schema auth; create schema realtime;
  grant usage on schema auth, realtime to public;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
  create table realtime.messages (topic text, extension text, payload jsonb); alter table realtime.messages enable row level security;
  grant select, insert on realtime.messages to anon, authenticated;`);
const sql = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'migrations', '0064_button_board.sql'), 'utf8');
await db.exec(sql); await db.exec(sql);
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
let bad = 0, n = 0;
async function may(role, uid, topic, ext = 'broadcast') {
  await db.exec(`begin; set local role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', true), set_config('realtime.topic', '${topic}', true)`);
  let write = true, read = false;
  try { await db.query('insert into realtime.messages values ($1, $2, null)', [topic, ext]); read = (await db.query('select 1 from realtime.messages')).rows.length > 0; } catch { write = false; }
  await db.exec('rollback');
  if (!write) { // reading is its own policy
    await db.exec(`begin; insert into realtime.messages values ('${topic}', '${ext}', null); set local role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ''}', true), set_config('realtime.topic', '${topic}', true)`);
    read = (await db.query('select 1 from realtime.messages')).rows.length > 0;
    await db.exec('rollback');
  }
  return `${read ? 'r' : '-'}${write ? 'w' : '-'}`;
}
const is = (name, got, want) => { n++; if (got !== want) { bad++; console.log(`FAIL ${name}: ${got}, wanted ${want}`); } };
is('own board', await may('authenticated', A, `board:${A}:pc1`), 'rw');
is("somebody else's board", await may('authenticated', B, `board:${A}:pc1`), '--');
is('not signed in', await may('anon', null, `board:${A}:pc1`), '--');
is('signed in with no id', await may('authenticated', null, `board:${A}:pc1`), '--');
is('no pc in the name', await may('authenticated', A, `board:${A}`), '--');
is('own id later in the name', await may('authenticated', A, `board:${B}:board:${A}:pc1`), '--');
is('other channels stay shut', await may('authenticated', A, `team:${A}:x`), '--');
is('presence is not opened', await may('authenticated', A, `board:${A}:pc1`, 'presence'), '--');
console.log(`test-board-sql: ${n - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
