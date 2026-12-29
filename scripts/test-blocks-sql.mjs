/**
 * test-blocks-sql.mjs — migration 0062 (blocking), run for real against an
 * in-process Postgres (PGlite). Never touches the cloud.
 *
 *   npm i @electric-sql/pglite            (in any folder outside the repo)
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-blocks-sql.mjs
 *
 * Without PGLITE_PATH it says so and passes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) {
  console.log('SKIPPED test-blocks-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.');
  process.exit(0);
}
const { PGlite } = await import(pathToFileURL(path.join(lib, 'dist', 'index.js')).href);

let pass = 0;
let fail = 0;
function check(name, ok, got) {
  if (ok) pass++;
  else {
    fail++;
    console.log(`  FAIL ${name}${got === undefined ? '' : `\n       got ${JSON.stringify(got)}`}`);
  }
}
const section = (s) => console.log(`- ${s}`);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const migration = (f) => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8');

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
create schema auth; grant usage on schema auth to public;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(a text, b text, c text) returns bigint language sql as
  $$ insert into cron.job values (a,b,c) on conflict (jobname) do update set schedule=b, command=c; select 1::bigint $$;
create table public.public_drivers (id uuid primary key, display_name text);
create table public.team_members (team_id uuid not null, user_id uuid not null references auth.users(id) on delete cascade, primary key (team_id, user_id));
create table public.team_relay (team_id uuid not null, user_id uuid not null, payload jsonb not null, published_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.driver_relay (user_id uuid primary key references auth.users(id) on delete cascade, payload jsonb not null, map_shape jsonb, history jsonb, published_at timestamptz not null default now());
create table public.stub_unpaid (id uuid primary key);
create function public.entitlement_status() returns json language sql stable security definer set search_path = 'public' as
  $$ select json_build_object('entitled', auth.uid() is not null and not exists (select 1 from public.stub_unpaid where id = auth.uid())) $$;
`);
await db.exec(`create table public.setups (id uuid primary key, owner_id uuid, is_public boolean);`);
await db.exec(/create or replace function public\.companion_clean[\s\S]*?\$\$;/.exec(migration('0055_companion.sql'))[0]);

const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { x: undefined })[0];
async function rpc(user, fn, args = {}, role = 'authenticated') {
  const names = Object.keys(args);
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, names.map((n) => args[n]))).rows[0].r;
  });
}
async function refused(fn) {
  try { await fn(); return false; } catch (e) { return /permission denied/.test(e.message); }
}


await db.exec(`
create table public.companion_commands (id uuid primary key default gen_random_uuid(), from_user uuid, to_user uuid, client_id uuid, kind text, payload jsonb,
  status text not null default 'pending', result text, created_at timestamptz not null default now(), expires_at timestamptz not null, delivered_at timestamptz, answered_at timestamptz);
create table public.alerts_queued (id uuid);
create function public.companion_payload(a text, b jsonb, c uuid) returns jsonb language sql as $$ select b $$;
create function public.companion_call_over(a uuid, b uuid) returns void language sql as $$ select $$;
create function public.companion_call_alert(a uuid) returns void language sql as $$ insert into public.alerts_queued values (a) $$;
`);
await db.exec(migration('0062_blocks.sql'));
await db.exec(migration('0062_blocks.sql'));

const uid = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [REED, MARSH, HALE, STRANGER, NOBODY] = [1, 2, 3, 4, 9].map(uid);
const TEAM = '10000000-0000-4000-8000-000000000900', SETUP = '20000000-0000-4000-8000-000000000001', PRIVATE = '20000000-0000-4000-8000-000000000002';
for (const [id, name] of [[REED, 'Reed'], [MARSH, 'Marsh'], [HALE, 'Hale'], [STRANGER, 'Stranger']]) {
  await q('insert into auth.users values ($1)', [id]);
  await q('insert into public.public_drivers values ($1,$2)', [id, name]);
  if (id !== STRANGER) await q('insert into public.team_members values ($1,$2)', [TEAM, id]);
}
await q('insert into public.setups values ($1,$2,true),($3,$2,false)', [SETUP, STRANGER, PRIVATE]);
const send = (from, to, kind = 'message') => rpc(from, 'companion_send', { p_kind: kind, p_payload: '{"text":"hi"}', p_to: to });
const block = (who, args) => rpc(who, 'companion_block', args);
const list = (who) => rpc(who, 'companion_blocked');

section('before');
check('a teammate can write', (await send(MARSH, REED)).ok);
check('nobody blocked', same(await list(REED), { ok: true, people: [], setups: [] }) || (await list(REED)).people.length === 0);

section('blocking a teammate');
check('block', (await block(REED, { p_on: true, p_user: MARSH })).ok);
check('twice is fine', (await block(REED, { p_on: true, p_user: MARSH })).ok);
check('what was waiting is gone', (await one(`select status from public.companion_commands where from_user=$1`, [MARSH])) === 'superseded');
const alerts = await one('select count(*)::int from public.alerts_queued');
check('messages refused', (await send(MARSH, REED)).reason === 'not_taking');
check('pit calls refused', (await send(MARSH, REED, 'pit_call')).reason === 'not_taking');
check('and no alert rings', (await one('select count(*)::int from public.alerts_queued')) === alerts);
check('others still get through', (await send(HALE, REED)).ok);
check('they still get through to others', (await send(MARSH, HALE)).ok);
check('I can still write to them', (await send(REED, MARSH)).ok);
check('my own PC still listens to me', (await rpc(REED, 'companion_send', { p_kind: 'overlays', p_payload: '{"on":true}' })).ok);
check('the list names them', same((await list(REED)).people, [{ name: 'Marsh', user_id: MARSH }]) || (await list(REED)).people[0].user_id === MARSH);
check('nobody else sees it', (await list(MARSH)).people.length === 0);

section('blocking whoever shared a setup');
check('by setup', (await block(HALE, { p_on: true, p_setup: SETUP })).ok);
check('their public setups are listed to hide', same((await list(HALE)).setups, [SETUP]));
check('a private setup says nothing', (await block(REED, { p_on: true, p_setup: PRIVATE })).reason === 'not_found');

section('unblocking and refusals');
check('unblock', (await block(REED, { p_on: false, p_user: MARSH })).ok);
check('can write again', (await send(MARSH, REED)).ok);
check('not myself', (await block(REED, { p_on: true, p_user: REED })).reason === 'not_found');
check('nobody', (await block(REED, { p_on: true, p_user: NOBODY })).reason === 'not_found');
check('nothing named', (await block(REED, { p_on: true })).reason === 'not_found');
check('signed out may not call it', await refused(() => rpc(null, 'companion_blocked', {}, 'anon')));
check('nor block', await refused(() => rpc(null, 'companion_block', { p_on: true, p_user: REED }, 'anon')));
await db.exec('set role authenticated');
check('the table is closed', await refused(() => q('select * from public.companion_blocks')));
await db.exec('reset role');
await q('delete from public.setups where owner_id=$1', [STRANGER]);
await q('delete from auth.users where id=$1', [STRANGER]);
check('deleting an account clears its blocks', (await one('select count(*)::int from public.companion_blocks where blocked_id=$1', [STRANGER])) === 0);

console.log(`\ntest-blocks-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
