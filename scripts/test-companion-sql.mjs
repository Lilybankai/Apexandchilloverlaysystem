/**
 * test-companion-sql.mjs — migration 0055 and the companion-push sender, run
 * for real against an in-process Postgres (PGlite). Never touches the cloud.
 *
 *   npm i @electric-sql/pglite            (in any folder outside the repo)
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-companion-sql.mjs
 *
 * Without PGLITE_PATH it says so and passes. The tables 0055 reads are stubbed
 * with the column types of the live database (2026-12-29).
 */
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) {
  console.log('SKIPPED test-companion-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.');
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
create schema net;
create table net.calls (url text, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
  returns bigint language sql as $$ insert into net.calls values (url, headers); select 1::bigint $$;
create schema vault;
create table vault.secrets (name text primary key, v text);
create view vault.decrypted_secrets as select name, v as decrypted_secret from vault.secrets;
create function vault.create_secret(a text, b text) returns void language sql as $$ insert into vault.secrets values (b, a) $$;

create table public.public_drivers (id uuid primary key, display_name text, updated_at timestamptz);
create table public.teams (id uuid primary key default gen_random_uuid(), name text);
create table public.team_members (team_id uuid not null references public.teams(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member', joined_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.team_relay (team_id uuid not null, user_id uuid not null, payload jsonb not null, map_shape jsonb, history jsonb,
  published_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.driver_relay (user_id uuid primary key, payload jsonb not null, map_shape jsonb, history jsonb, published_at timestamptz not null default now());
create table public.notification_events (id bigserial primary key, kind text not null, actor_id uuid, subject_id uuid, board_key text, collapse_key text,
  payload jsonb not null default '{}', created_at timestamptz not null default now(), fanned_out_at timestamptz, hold_until timestamptz not null default now());
create table public.event_results (event_key text primary key, source text not null default 'raceos', event_type text not null default '', name text not null default '',
  track text not null default '', started_at timestamptz, classification jsonb not null default '[]', first_seen_by uuid, created_at timestamptz not null default now(), sim text not null default 'lmu');
create table public.event_participants (event_key text not null references public.event_results on delete cascade, user_id uuid not null,
  driver_name text not null default '', created_at timestamptz not null default now(), primary key (event_key, user_id));
create table public.setups (id uuid primary key default gen_random_uuid(), owner_id uuid not null, sim text not null default 'lmu', name text not null,
  track_folder text not null, track_name text not null default '', car_class text not null, best_lap_ms int, is_public boolean not null default true, created_at timestamptz not null default now());
create table public.tracks (id uuid primary key default gen_random_uuid(), sim text not null, slug text not null, name text not null);
create table public.driver_activity_days (driver_id uuid not null, day date not null, track_id uuid not null, car_class text not null, laps int not null default 0,
  primary key (driver_id, day, track_id, car_class));
create table public.stub_unpaid (id uuid primary key);
create function public.entitlement_status() returns json language sql stable security definer set search_path = 'public' as
  $$ select json_build_object('entitled', auth.uid() is not null and not exists (select 1 from public.stub_unpaid where id = auth.uid())) $$;

create schema planner;
create table planner.events (id uuid primary key default gen_random_uuid(), team_id uuid, name text not null, status text not null default 'draft');
create table planner.event_drivers (id uuid primary key default gen_random_uuid(), event_id uuid not null, user_id uuid, display_name text not null);
create table planner.stints (id uuid primary key default gen_random_uuid(), event_id uuid not null, seq int not null, driver_id uuid, status text not null default 'planned');
create table planner.notifications (id bigint generated always as identity primary key, user_id uuid not null, event_id uuid, kind text not null, title text not null,
  body text not null, url text not null, dedupe_key text unique, created_at timestamptz not null default now(), sent_at timestamptz, attempts int not null default 0);
`);

const U = Object.fromEntries(['carl', 'marsh', 'novak', 'hale', 'stranger', 'unpaid'].map((n, i) =>
  [n, `00000000-0000-4000-8000-00000000000${i + 1}`]));
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { x: undefined })[0];

/** Call an RPC the way PostgREST does: as a role, with a signed-in user. */
async function rpc(user, fn, args = {}, role = 'authenticated') {
  const names = Object.keys(args);
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
    await tx.exec(`set local role ${role}`);
    return (await tx.query(sql, names.map((n) => args[n]))).rows[0].r;
  });
}
const send = (u, kind, payload, to, client) =>
  rpc(u, 'companion_send', { p_kind: kind, p_payload: payload, p_to: to ?? null, p_client_id: client ?? null });
const sync = (u, pc = uuid(1), state = { sim: 'lmu' }) => rpc(u, 'pc_sync', { p_pc_id: pc, p_state: state });
const ack = (u, id, status, result = '') => rpc(u, 'pc_command_ack', { p_id: id, p_status: status, p_result: result });
const list = async (u) => (await rpc(u, 'companion_commands', { p_limit: 30 })).commands;
const wipe = () => db.exec(`delete from public.companion_commands`);
async function refused(fn) {
  try { await fn(); return false; } catch (e) { return /permission denied/.test(e.message); }
}

for (const [n, id] of Object.entries(U)) {
  await q(`insert into auth.users values ($1)`, [id]);
  await q(`insert into public.public_drivers values ($1, $2)`, [id, n[0].toUpperCase() + n.slice(1)]);
}
await q(`insert into public.stub_unpaid values ($1)`, [U.unpaid]);
const TEAM = uuid(900);
await q(`insert into public.teams values ($1, 'Apex')`, [TEAM]);
for (const n of ['carl', 'marsh', 'novak', 'unpaid']) await q(`insert into public.team_members (team_id, user_id) values ($1, $2)`, [TEAM, U[n]]);
const TRACK = uuid(800);
await q(`insert into public.tracks values ($1, 'lmu', 'imola_4901', 'Autodromo Enzo e Dino Ferrari')`, [TRACK]);

// History that exists before the migration: none of it may ever become an alert.
const lapEvent = (o = {}) => q(
  `insert into public.notification_events (kind, actor_id, subject_id, payload, created_at, hold_until) values ($1,$2,$3,$4, now(), now() + $5::interval)`,
  [o.kind ?? 'record_taken', o.actor ?? U.hale, o.subject === undefined ? U.carl : o.subject,
    { track: 'Imola', track_id: TRACK, car_class: o.cls ?? 'GT3', driver: 'Hale', gap_ms: 204 }, o.hold ?? '0']);
await lapEvent();
await q(`insert into planner.notifications (user_id, kind, title, body, url, dedupe_key) values ($1,'next_up','x','old','/','old')`, [U.carl]);
const raceRow = (pos, name, extra = {}) => ({ pos, name, classPos: pos, gridPos: 3, car: 'BMW M4', carClass: 'GT3', laps: 27, bestLapMs: 103204, status: 'Finished Normally', totalMs: 1804818, ...extra });
const race = async (key, rows, o = {}) => {
  await q(`insert into public.event_results (event_key, name, track, started_at, classification, event_type) values ($1,$2,'Imola', now() - $3::interval, $4::text::jsonb, 'daily') on conflict do nothing`,
    [key, o.name ?? 'ELMS Sprint Trophy', o.started ?? '1 hour', JSON.stringify(rows)]);
  await q(`insert into public.event_participants (event_key, user_id, driver_name) values ($1,$2,$3)`, [key, o.user ?? U.carl, o.as ?? 'Carl Jones']);
};
await race('raceos:old', [raceRow(1, 'Carl Jones')]);

section('migration');
const SQL = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '0055_companion.sql'), 'utf8');
await db.exec(SQL);
const cursors = () => q(`select name, since::text, last_id::text from public.companion_cursors order by name`).then(JSON.stringify);
const before = await cursors();
await new Promise((r) => setTimeout(r, 20));
await db.exec(SQL);
check('applies twice, cursors unmoved', before === (await cursors()));
check('two cron jobs', (await one(`select count(*)::int from cron.job where jobname like 'apex-companion%'`)) === 2);
check('no key given, no vault row', (await one(`select count(*)::int from vault.secrets`)) === 0);

section('access');
const fns = await q(`select p.oid::regprocedure::text f, p.proname::text, has_function_privilege('anon', p.oid, 'execute') anon,
  has_function_privilege('authenticated', p.oid, 'execute') auth, p.proconfig::text cfg from pg_proc p
  where p.pronamespace = 'public'::regnamespace and (p.proname ~ '^(companion_|pc_)' or p.proname in ('my_pcs','my_results','event_result'))`);
const PUBLIC = ['companion_commands', 'companion_device_register', 'companion_device_remove', 'companion_prefs_get', 'companion_prefs_set',
  'companion_send', 'event_result', 'my_pcs', 'my_results', 'pc_command_ack', 'pc_sync'];
check('anon can execute none of them', fns.every((f) => !f.anon), fns.filter((f) => f.anon));
check('signed-in users get exactly the contract', JSON.stringify(fns.filter((f) => f.auth).map((f) => f.proname).sort()) === JSON.stringify(PUBLIC), fns.filter((f) => f.auth).map((f) => f.proname));
check('every function pins search_path', fns.every((f) => /search_path=/.test(f.cfg ?? '')), fns.filter((f) => !f.cfg));
const tabs = await q(`select relname::text, relrowsecurity rls, has_table_privilege('authenticated', oid, 'select,insert,update,delete') a, has_table_privilege('anon', oid, 'select,insert,update,delete') n
  from pg_class where relnamespace='public'::regnamespace and relkind='r' and (relname like 'companion_%' or relname='pc_presence')`);
check('seven tables, RLS on, no direct access', tabs.length === 7 && tabs.every((t) => t.rls && !t.a && !t.n), tabs);
check('anon refused when it tries', await refused(() => rpc(null, 'my_pcs', {}, 'anon')));
check('a user cannot claim pushes', await refused(() => rpc(U.carl, 'companion_push_due', { p_limit: 1 })));
check('a user cannot read tokens', await refused(() => db.transaction(async (t) => { await t.exec('set local role authenticated'); await t.query('select * from public.companion_devices'); })));
for (const [fn, args] of [['pc_sync', { p_pc_id: uuid(1), p_state: {} }], ['pc_command_ack', { p_id: uuid(1), p_status: 'done', p_result: '' }], ['my_pcs', {}], ['companion_commands', {}],
  ['companion_prefs_get', {}], ['companion_prefs_set', { p_role: 'driver', p_alerts: {} }], ['my_results', {}], ['event_result', { p_event_key: 'x' }],
  ['companion_send', { p_kind: 'message', p_payload: { text: 'x' } }], ['companion_device_register', { p_token: 'x', p_platform: 'ios' }], ['companion_device_remove', { p_token: 'x' }]]) {
  check(`${fn} needs a user`, (await rpc(null, fn, args)).reason === 'not_signed_in');
}

section('PC presence');
check('first sync', JSON.stringify(await sync(U.carl, uuid(1), { appVersion: '1.3.35', onTrack: true })) === '{"ok":true,"commands":[]}');
let pcs = (await rpc(U.carl, 'my_pcs')).pcs;
check('seen online with its state', pcs.length === 1 && pcs[0].online && pcs[0].age_sec === 0 && pcs[0].state.onTrack === true, pcs);
check('nobody else sees it', (await rpc(U.marsh, 'my_pcs')).pcs.length === 0);
await sync(U.marsh, uuid(1), { appVersion: 'marsh' });
check('same pc id under another account is a separate row', (await rpc(U.carl, 'my_pcs')).pcs[0].state.appVersion === '1.3.35');
await q(`update public.pc_presence set last_seen_at = now() - interval '76 seconds' where user_id=$1`, [U.carl]);
pcs = (await rpc(U.carl, 'my_pcs')).pcs;
check('offline after 75 s', !pcs[0].online && pcs[0].age_sec >= 76, pcs);
await sync(U.carl, uuid(2), { appVersion: 'new' });
check('newest first', (await rpc(U.carl, 'my_pcs')).pcs[0].pc_id === uuid(2));
await send(U.carl, 'overlays', { on: true });
check('closing takes no commands', (await sync(U.carl, uuid(2), { closing: true })).commands.length === 0);
check('closing is offline at once', (await rpc(U.carl, 'my_pcs')).pcs[0].online === false);
check('and the command waits for the next sync', (await sync(U.carl, uuid(2))).commands.length === 1);
check('back online', (await rpc(U.carl, 'my_pcs')).pcs[0].online === true);
check('state over 4 KB refused', (await sync(U.carl, uuid(1), { a: 'x'.repeat(4100) })).reason === 'bad_state');
check('non-object state refused', (await rpc(U.carl, 'pc_sync', { p_pc_id: uuid(1), p_state: '[]' })).reason === 'bad_state');
for (let i = 20; i < 34; i++) await sync(U.novak, uuid(i));
pcs = (await rpc(U.novak, 'my_pcs')).pcs;
check('ten PCs kept, the newest among them', pcs.length === 10 && pcs.some((p) => p.pc_id === uuid(33)), pcs.length);

section('two PCs on one account');
{
  const RIG = uuid(41);
  const DESK = uuid(42);
  const track = { simRunning: true, onTrack: true };
  const menus = { simRunning: true, onTrack: false };
  const n = async (pc, state) => (await sync(U.carl, pc, state)).commands.length;
  const reset = async () => { await wipe(); await db.exec('delete from public.pc_presence'); };
  const quiet = (pc) => q(`update public.pc_presence set last_seen_at = now() - interval '76 seconds' where pc_id=$1`, [pc]);
  await q(`insert into public.setups (id, owner_id, name, track_folder, car_class) values ($1,$2,'Hale quali','Imola','GT3')`, [uuid(700), U.hale]);
  for (const [kind, payload] of [['pit_call', { inLaps: 1, jobs: [] }], ['message', { text: 'x' }], ['overlays', { on: true }], ['setup_install', { setupId: uuid(700), name: 'a' }]]) {
    await reset();
    await n(RIG, track); await n(DESK, {});
    await send(U.carl, kind, payload);
    check(`${kind}: the idle PC leaves it for the one on track`, (await n(DESK, {})) === 0 && (await n(DESK, menus)) === 0 && (await n(RIG, track)) === 1);
  }
  await reset();
  await n(RIG, menus); await n(DESK, {});
  await send(U.carl, 'message', { text: 'x' });
  check('sim running beats neither', (await n(DESK, {})) === 0 && (await n(RIG, menus)) === 1);
  await db.exec(`update public.companion_commands set delivered_at = now() - interval '61 seconds'`);
  check('offering it again follows the same rule', (await n(DESK, {})) === 0 && (await n(RIG, menus)) === 1);
  await reset();
  await n(RIG, {}); await n(DESK, {});
  await send(U.carl, 'message', { text: 'x' });
  check('equal rank: first to sync has it, once', (await n(DESK, {})) === 1 && (await n(RIG, {})) === 0);
  await reset();
  await n(RIG, track); await n(DESK, {});
  await send(U.carl, 'setup_install', { setupId: uuid(700), name: 'a' });
  await quiet(RIG);
  check('a better PC that went quiet holds nothing back', (await n(DESK, {})) === 1);
  await reset();
  await n(RIG, track); await n(DESK, {});
  await send(U.carl, 'pit_call', { inLaps: 1, jobs: [] });
  await n(RIG, { ...track, closing: true });
  check('nor one that closed', (await n(DESK, {})) === 1);
  await reset();
  await sync(U.marsh, RIG, track);
  await send(U.carl, 'message', { text: 'x' });
  check("somebody else's PC is not a rival", (await n(DESK, {})) === 1);
  await reset();
}

section('sending');
const bad = async (kind, payload) => (await send(U.carl, kind, payload)).reason;
await q(`insert into public.setups (id, owner_id, name, track_folder, car_class, is_public) values ($1,$2,'Private','Imola','GT3', false)`, [uuid(701), U.hale]);
for (const [name, kind, payload] of [
  ['text payload', 'message', '"hi"'], ['no text', 'message', {}], ['blank text', 'message', { text: ' \n ' }], ['121 characters', 'message', { text: 'x'.repeat(121) }],
  ['number text', 'message', { text: 5 }], ['on as text', 'overlays', { on: 'true' }], ['on missing', 'overlays', {}],
  ['51 laps', 'pit_call', { inLaps: 51, jobs: [] }], ['-1 laps', 'pit_call', { inLaps: -1, jobs: [] }], ['1.5 laps', 'pit_call', { inLaps: 1.5, jobs: [] }],
  ['laps as text', 'pit_call', { inLaps: '3', jobs: [] }], ['unknown job', 'pit_call', { inLaps: 1, jobs: ['format_disk'] }], ['nested job', 'pit_call', { inLaps: 1, jobs: [['fuel']] }],
  ['jobs as text', 'pit_call', { inLaps: 1, jobs: 'fuel' }], ['repair both ways', 'pit_call', { inLaps: 1, jobs: ['repair', 'no_repair'] }],
  ['81 character note', 'pit_call', { inLaps: 1, jobs: [], note: 'x'.repeat(81) }], ['object note', 'pit_call', { inLaps: 1, jobs: [], note: {} }],
  ['setup id not a uuid', 'setup_install', { setupId: '../../x', name: 'a' }], ['setup that is not there', 'setup_install', { setupId: uuid(999), name: 'a' }],
  ["somebody's private setup", 'setup_install', { setupId: uuid(701), name: 'a' }],
]) { const r = await bad(kind, payload); check(`bad payload: ${name}`, r === 'bad_payload', r); }
check('unknown kind', (await bad('shell', { text: 'x' })) === 'bad_kind');
check('unpaid account', (await send(U.unpaid, 'message', { text: 'hi' })).reason === 'not_entitled');
check('stranger refused', (await send(U.carl, 'message', { text: 'hi' }, U.stranger)).reason === 'not_teammate');
check('unknown person refused', (await send(U.carl, 'message', { text: 'hi' }, uuid(555))).reason === 'not_teammate');
check("no setups onto a teammate's PC", (await send(U.carl, 'setup_install', { setupId: uuid(700), name: 'a' }, U.marsh)).reason === 'not_teammate');
check("no overlays on a teammate's PC", (await send(U.carl, 'overlays', { on: false }, U.marsh)).reason === 'not_teammate');
check('nothing was stored by any of that', (await one(`select count(*)::int from public.companion_commands`)) === 0);

const setup = await send(U.carl, 'setup_install', { setupId: uuid(700), name: 'Hale quali', path: 'C:/evil' });
check('setup to my own PC', setup.ok, setup);
check('unknown fields never reach the PC', JSON.stringify((await sync(U.carl)).commands[0].payload) === JSON.stringify({ name: 'Hale quali', setupId: uuid(700) }));
await wipe();
const first = await send(U.carl, 'message', { text: 'Box\u0007 now\n please' }, U.marsh, uuid(5));
const again = await send(U.carl, 'message', { text: 'Box now' }, U.marsh, uuid(5));
check('a retry returns the first id and adds nothing', first.id === again.id && (await one(`select count(*)::int from public.companion_commands`)) === 1);
check('the same client id from someone else is theirs', (await send(U.marsh, 'message', { text: 'ok' }, U.carl, uuid(5))).id !== first.id);
check('control characters flattened', (await list(U.marsh)).find((c) => c.id === first.id).payload.text === 'Box now please');
await wipe();
const sends = [];
for (let i = 0; i < 13; i++) sends.push(await send(U.carl, 'message', { text: `m${i}` }, null, uuid(60 + i)));
check('twelve a minute, then refused', sends.slice(0, 12).every((s) => s.ok) && sends[12].reason === 'rate_limited', sends[12]);
check('a retry is not rate limited', (await send(U.carl, 'message', { text: 'm0' }, null, uuid(60))).id === sends[0].id);

section('delivery and answers');
await wipe();
const call1 = await send(U.marsh, 'pit_call', { inLaps: 3, jobs: ['fuel', 'tyres', 'fuel'], note: 'Box box' }, U.carl);
const other = await send(U.novak, 'pit_call', { inLaps: 2, jobs: [] }, U.carl);
const call2 = await send(U.marsh, 'pit_call', { inLaps: 1, jobs: ['swap'] }, U.carl);
let rows = await list(U.carl);
const st = (id, r = rows) => r.find((c) => c.id === id)?.status;
check("a newer call replaces that sender's, and only theirs", st(call1.id) === 'superseded' && st(call2.id) === 'pending' && st(other.id) === 'pending', rows);
check('repeated jobs collapse', JSON.stringify(rows.find((c) => c.id === call1.id).payload) === JSON.stringify({ jobs: ['fuel', 'tyres'], note: 'Box box', inLaps: 3 }), rows.find((c) => c.id === call1.id).payload);
let got = (await sync(U.carl)).commands;
check('the PC gets the live ones, oldest first, with names', got.map((c) => c.id).join() === [other.id, call2.id].join() && got[1].from_name === 'Marsh' && got[1].status === 'delivered', got);
check('not offered twice', (await sync(U.carl)).commands.length === 0);
await q(`update public.companion_commands set delivered_at = now() - interval '61 seconds' where id=$1`, [call2.id]);
got = (await sync(U.carl)).commands;
check('offered again after 60 s without an answer', got.length === 1 && got[0].id === call2.id, got);
check('sender cannot answer it', (await ack(U.marsh, call2.id, 'confirmed')).reason === 'not_found');
check('a bystander cannot answer it', (await ack(U.stranger, call2.id, 'confirmed')).reason === 'not_found');
check('made-up status refused', (await ack(U.carl, call2.id, 'delivered')).reason === 'bad_status');
check('a replaced call cannot be answered', (await ack(U.carl, call1.id, 'confirmed')).reason === 'superseded');
check('shown, then confirmed', (await ack(U.carl, call2.id, 'done')).ok && (await ack(U.carl, call2.id, 'confirmed', 'OK')).ok);
check('the same answer twice is fine', (await ack(U.carl, call2.id, 'confirmed')).ok);
check('a changed answer is not', (await ack(U.carl, call2.id, 'declined')).reason === 'already_answered');
rows = await list(U.marsh);
check('the sender sees it confirmed', st(call2.id) === 'confirmed' && rows.find((c) => c.id === call2.id).result === 'OK' && !!rows.find((c) => c.id === call2.id).answered_at);
check("others' commands are not listed", (await list(U.stranger)).length === 0 && !(await list(U.marsh)).some((c) => c.id === other.id));
await q(`update public.companion_commands set expires_at = now() - interval '1 second' where id=$1`, [other.id]);
check('expired reads as expired', st(other.id, await list(U.novak)) === 'expired');
check('too late to confirm', (await ack(U.carl, other.id, 'confirmed')).reason === 'expired');
check('expired is never offered', (await sync(U.carl)).commands.length === 0);
await wipe();
const inst = await send(U.carl, 'setup_install', { setupId: uuid(700), name: 'a' });
await sync(U.carl);
await q(`update public.companion_commands set expires_at = now() - interval '1 second'`);
check('a PC may still report what it did', (await ack(U.carl, inst.id, 'done', 'Installed')).ok);
for (const [kind, payload, secs] of [['setup_install', { setupId: uuid(700), name: 'a' }, 14 * 86400], ['overlays', { on: true }, 120], ['pit_call', { inLaps: 0, jobs: [] }, 600], ['message', { text: 'x' }, 300]]) {
  const { id } = await send(U.carl, kind, payload);
  check(`${kind} lives ${secs} s`, Number(await one(`select extract(epoch from expires_at - created_at) from public.companion_commands where id=$1`, [id])) === secs);
}
check('limit is honoured', (await rpc(U.carl, 'companion_commands', { p_limit: 2 })).commands.length === 2);

section('settings and phones');
check('nothing saved reads null', (await rpc(U.carl, 'companion_prefs_get')).prefs === null);
const prefs = (u, role, alerts) => rpc(u, 'companion_prefs_set', { p_role: role, p_alerts: alerts });
check('bad role, key, value refused', (await prefs(U.carl, 'boss', {})).reason === 'bad_role' && (await prefs(U.carl, 'custom', { x: true })).reason === 'bad_alerts' && (await prefs(U.carl, 'custom', { next_up: 1 })).reason === 'bad_alerts');
await prefs(U.carl, 'engineer', {});
const pr = (await rpc(U.carl, 'companion_prefs_get')).prefs;
check('engineer preset filled in', pr.role === 'engineer' && pr.alerts.fuel_off === true && pr.alerts.lap_beaten === false && Object.keys(pr.alerts).length === 8, pr);
await prefs(U.carl, 'custom', { lap_beaten: false });
check('own change kept', (await rpc(U.carl, 'companion_prefs_get')).prefs.alerts.lap_beaten === false && (await rpc(U.marsh, 'companion_prefs_get')).prefs === null);
await db.exec('delete from public.companion_prefs');
const tok = (n) => `ExponentPushToken[${n}]`;
const reg = (u, t, p = 'ios') => rpc(u, 'companion_device_register', { p_token: t, p_platform: p, p_app_version: '1.0.0' });
check('junk token and platform refused', (await reg(U.carl, 'http://x')).reason === 'bad_token' && (await reg(U.carl, tok('a'), 'web')).reason === 'bad_platform');
await reg(U.carl, tok('phone1'));
await reg(U.marsh, tok('phone1'), 'android');
const owner = () => one(`select user_id from public.companion_devices where token=$1`, [tok('phone1')]);
check('a phone belongs to whoever signed in last', (await owner()) === U.marsh && (await one(`select count(*)::int from public.companion_devices`)) === 1);
await rpc(U.carl, 'companion_device_remove', { p_token: tok('phone1') });
check('the old owner cannot remove it', (await owner()) === U.marsh);
await rpc(U.marsh, 'companion_device_remove', { p_token: tok('phone1') });
check('the owner can', (await owner()) === undefined);
for (let i = 0; i < 12; i++) await reg(U.stranger, tok(`s${i}`));
check('ten phones at most', (await one(`select count(*)::int from public.companion_devices where user_id=$1`, [U.stranger])) === 10);

section('results');
await race('raceos:1', [raceRow(1, 'Someone'), raceRow(4, '  CARL jones ')], { started: '2 hours' });
await race('raceos:2', [raceRow(1, 'Someone')], { started: '3 hours', user: U.marsh, as: 'Ghost' });
const res = (await rpc(U.carl, 'my_results')).results;
check('mine only, newest first', res.length === 2 && res[1].event_key === 'raceos:1' && res[0].event_key === 'raceos:old', res);
check('my row found whatever the case', res[1].me?.pos === 4 && res[1].me.bestLapMs === 103204 && res[1].entries === 2 && res[1].sim === 'lmu', res[1]);
check('not in the classification: me is null', (await rpc(U.marsh, 'my_results')).results[0].me === null);
check('full classification for a race I ran', (await rpc(U.carl, 'event_result', { p_event_key: 'raceos:1' })).result.classification.length === 2);
check("not for one I didn't", (await rpc(U.carl, 'event_result', { p_event_key: 'raceos:2' })).reason === 'not_found');

section('alerts: nothing old, nothing without a phone');
await db.exec(`delete from public.event_results where event_key <> 'raceos:old'; delete from public.companion_devices; delete from public.setups`);
const scan = () => db.exec('select public.companion_alerts_scan()');
const box = (u) => q(`select kind, event_key, title, body, data, status from public.companion_push_outbox where ($1::uuid is null or user_id=$1) order by id`, [u ?? null]);
const clear = () => db.exec('delete from public.companion_push_outbox');
await lapEvent();
await scan();
check('no phone, nothing queued', (await box()).length === 0);
for (const n of ['carl', 'marsh', 'novak', 'hale']) await reg(U[n], tok(n));
await db.exec(`delete from public.notification_events where id > 1; update public.companion_cursors set last_id = 0`);
await scan();
check('news from before the migration stays quiet', (await box()).length === 0, await box());

section('alerts: lap beaten');
await reg(U.stranger, tok('stranger'));
await lapEvent();
await lapEvent({ kind: 'personal_best', subject: null });
await lapEvent({ subject: U.hale });
await lapEvent({ subject: null });
await lapEvent({ hold: '1 hour', cls: 'HELD' });
await lapEvent({ subject: U.stranger, cls: 'LMP2/ELMS 1' });
await scan();
let b = await box(U.carl);
check("told once, in the design's words", b.length === 1 && b[0].title === 'Hale beat your Imola lap' && b[0].body === 'They are 0.204 quicker. See where you lose it.', b);
check('opens the comparison', b[0]?.data.url === `/review?track=${TRACK}&cls=GT3&rival=${U.hale}` && b[0].data.kind === 'lap_beaten', b[0]?.data);
check('class is encoded for a url', !!(await box(U.stranger))[0]?.data.url.includes('cls=LMP2%2FELMS%201&'), await box(U.stranger));
await scan();
await lapEvent();
await scan();
check('a second pass and a second swap in half an hour are quiet', (await box(U.carl)).length === 1);
check("Discord's own marker untouched", (await one(`select count(*)::int from public.notification_events where fanned_out_at is not null`)) === 0);
await db.exec(`update public.notification_events set created_at = created_at - interval '11 minutes', hold_until = hold_until - interval '11 minutes' where payload->>'car_class' <> 'HELD'`);
await scan();
check('the cursor waits behind a held event', (await one(`select last_id = (select id - 1 from public.notification_events where payload->>'car_class'='HELD') from public.companion_cursors where name='laps'`)) === true);
await db.exec(`update public.notification_events set hold_until = now() where payload->>'car_class'='HELD'`);
await scan();
check('and the held one goes out when released', (await box(U.carl)).some((x) => x.data.url.includes('cls=HELD')));
await clear();
await db.exec('delete from public.notification_events');
await prefs(U.carl, 'quiet', {});
await lapEvent();
await scan();
check('switched off means off', (await box(U.carl)).length === 0);
await db.exec('delete from public.companion_prefs; delete from public.notification_events');
await clear();

section('alerts: result, setup, planner');
await race('raceos:a', [raceRow(4, 'Carl Jones'), raceRow(1, 'X')], { started: '1 hour' });
await race('raceos:b', [raceRow(2, 'Carl Jones')], { started: '5 hours', name: 'Older' });
await race('raceos:c', [raceRow(2, 'Carl Jones')], { started: '3 days', name: 'Backfill' });
await race('raceos:d', [raceRow(9, 'Marsh', { status: 'DNF' })], { user: U.marsh, as: 'Marsh', name: '' });
await scan(); await scan();
b = await box(U.carl);
check('one buzz for the newest race, none for a back-fill', b.filter((x) => x.status === 'pending').length === 1 && b.length === 2 && b.find((x) => x.status === 'pending').body === 'P4 of 2 in ELMS Sprint Trophy. Best lap 1:43.204.' && b[0].data.url === '/results', b);
check('a DNF is not called P9', (await box(U.marsh))[0]?.body === 'The result of Imola is ready to read.', await box(U.marsh));
await clear(); await db.exec('delete from public.event_results');

const activity = (u, cls, ago) => q(`insert into public.driver_activity_days values ($1, current_date - $2::int, $3, $4, 10)`, [u, ago, TRACK, cls]);
await activity(U.carl, 'GT3', 3); await activity(U.carl, 'GT3', 4); await activity(U.marsh, 'GT3', 20); await activity(U.novak, 'LMP2', 1); await activity(U.hale, 'GT3', 1);
const share = (name, o = {}) => q(`insert into public.setups (owner_id, name, track_folder, track_name, car_class, best_lap_ms, is_public, created_at) values ($1,$2,'Imola',$3,$4,103204,$5, now() - $6::interval)`,
  [U.hale, name, o.track ?? 'autodromo enzo e dino ferrari', o.cls ?? 'GT3', o.pub ?? true, o.ago ?? '10 minutes']);
await db.exec(`update public.companion_cursors set since = now() - interval '1 hour' where name='setups'`);
await share('Race'); await share('Hidden', { pub: false }); await share('Elsewhere', { track: 'Road Atlanta' }); await share('Fresh', { ago: '1 minute' }); await share('Ancient', { ago: '2 hours' });
await scan(); await scan();
b = await box();
check('only the driver of that class and track lately, never the owner', b.length === 1 && (await box(U.carl)).length === 1, b);
check('says what and whose', b[0]?.title === 'New GT3 setup for autodromo enzo e dino ferrari' && b[0].body === 'Hale shared Race. Their best is 1:43.204.' && b[0].data.url === '/setups', b[0]);
for (let i = 0; i < 5; i++) await share(`More ${i}`);
await scan();
check('three a day at most', (await box(U.carl)).length === 3);
await clear(); await db.exec('delete from public.setups');

const plan = (kind, key) => q(`insert into planner.notifications (user_id, kind, title, body, url, dedupe_key) values ($1,$2,'t','You''re in the car in about 9 min (stint 2).','/#/x',$3)`, [U.novak, kind, key]);
await plan('get_ready', 'g1'); await plan('other', 'o1');
await scan(); await scan();
b = await box(U.novak);
check('planner notice carried across once', b.length === 1 && b[0].kind === 'next_up' && b[0].title === "You're in next" && b[0].data.url === '/team/stints', b);
check('its web push is untouched', (await one(`select count(*)::int from planner.notifications where sent_at is not null or attempts > 0`)) === 0);
await clear(); await db.exec('delete from planner.notifications');

section('alerts: the live car');
const car = (o = {}) => ({ v: 1, source: 'lmu', connected: true,
  session: { type: 'race', onTrack: true, phase: 'green', track: 'Imola', scheduledLengthSec: 21600, timeRemainingSec: 10800, ...o.session },
  car: { carNumber: '14', lapsCompleted: 20, pitStops: 1, inPit: false, finished: false, damage: { hasDamage: false, repairSeconds: -1 }, ...o.car },
  fuel: { lapsRemaining: 15, lapsToFinish: 60, virtualEnergyLapsRemaining: 14, fuelDeltaLiters: -1, ...o.fuel },
  standings: [{ isPlayer: false, lapFraction: 0.1 }, { isPlayer: true, lapFraction: 0.5 }],
  weather: { rainIntensity: 0, forecast: [], ...o.weather } });
const relay = (o, u = U.carl) => q(`insert into public.team_relay (team_id, user_id, payload) values ($1,$2,$3) on conflict (team_id, user_id) do update set payload=excluded.payload, published_at=now()`, [TEAM, u, o.raw ?? car(o)]);
const tick = async (o, u) => { await relay(o, u); await scan(); };
await prefs(U.marsh, 'engineer', {});
await tick({});
check('an ordinary lap is silent', (await box()).length === 0, await box());
check('a race with stops to come is not "off target"', (await one(`select fuel_ticks from public.companion_relay_watch`)) === 0);
await tick({ fuel: { lapsRemaining: 5, virtualEnergyLapsRemaining: 3.4 } });
b = await box(U.marsh);
check('pit window, in laps, naming what runs out', b.length === 1 && b[0].kind === 'pit_window' && b[0].title === 'Carl boxes in 3 laps' && b[0].body === 'Energy for 3.4 laps left. Check the stop is ready.' && b[0].data.url === '/team', b);
check('the driver is never told about their own car', (await box(U.carl)).length === 0);
check('nor anyone outside the team', (await box(U.hale)).length === 0 && (await box(U.stranger)).length === 0);
await tick({ fuel: { virtualEnergyLapsRemaining: 2.2 } });
check('once a stint, not each minute', (await box(U.marsh)).length === 1);
await tick({ car: { pitStops: 2, lapsCompleted: 24 } });
await tick({ car: { pitStops: 2, lapsCompleted: 36 }, fuel: { virtualEnergyLapsRemaining: 0.6 } });
b = await box(U.marsh);
check('the next stint tells again', b.length === 2 && b[1].title === 'Carl boxes this lap', b);
await clear();
await tick({ car: { pitStops: 3, lapsCompleted: 57 }, fuel: { lapsRemaining: 3, virtualEnergyLapsRemaining: 3.2, lapsToFinish: 3 } });
check('no call when it reaches the flag', (await box()).length === 0, await box());
await tick({ car: { pitStops: 4, lapsCompleted: 0 }, fuel: { lapsRemaining: 1 } });
await tick({ car: { pitStops: 4, inPit: true }, fuel: { lapsRemaining: 1 } });
await tick({ session: { type: 'practice' }, fuel: { lapsRemaining: 1 } });
await tick({ session: { onTrack: false }, fuel: { lapsRemaining: 1 } });
await tick({ car: { pitStops: 4 }, fuel: { lapsRemaining: -1, virtualEnergyLapsRemaining: -1, lapsToFinish: -1 } });
check('quiet on lap one, in the pits, in practice, off track and on -1', (await box()).length === 0, await box());
await relay({ fuel: { lapsRemaining: 1 } });
await q(`update public.team_relay set published_at = now() - interval '2 minutes'`);
await scan();
check('a relay that stopped is not the car', (await box()).length === 0);

const shortBy = { car: { pitStops: 5 }, fuel: { lapsRemaining: 10, virtualEnergyLapsRemaining: 10, lapsToFinish: 11.7 } };
await tick(shortBy); await tick(shortBy);
check('fuel must hold for three passes', (await box()).length === 0);
await tick(shortBy); await tick(shortBy);
b = await box();
check('fuel off target, to the engineer only', b.length === 1 && b[0].kind === 'fuel_off' && b[0].title === 'Energy is off target' && b[0].body === 'Carl is 1.2 laps short of the flag.' && (await box(U.marsh)).length === 1, b);
await clear();
for (let i = 0; i < 4; i++) await tick({ car: { pitStops: 6 }, fuel: { lapsRemaining: 10, virtualEnergyLapsRemaining: 10, lapsToFinish: 10.9 } });
check('0.4 of a lap is on target', (await box()).length === 0, await box());

const dmg = (s) => ({ car: { pitStops: 7, damage: { hasDamage: true, repairSeconds: s } } });
await tick(dmg(5)); await tick(dmg(-1));
check('a scratch, or an unknown repair, is not news', (await box()).length === 0);
await tick(dmg(30)); await tick(dmg(30)); await tick(dmg(38));
b = await box(U.novak);
check('damage with the repair time, once', b.length === 1 && b[0].kind === 'damage_rain' && b[0].title === 'Carl has damage' && b[0].body === 'Repairs take about 30 seconds.', b);
await tick(dmg(65));
check('clearly worse is told again', (await box(U.novak)).length === 2);
await clear();
const wet = (slots, extra = {}) => ({ car: { pitStops: 8 }, weather: { forecast: slots, ...extra.weather }, session: extra.session });
await tick(wet([{ minutesAhead: 0, rainChance: 0 }, { minutesAhead: 15, rainChance: 0.3 }, { minutesAhead: 30, rainChance: 0.9 }]));
await tick(wet([{ minutesAhead: 15, rainChance: 0.9 }], { weather: { rainIntensity: 0.4 } }));
await tick(wet([{ minutesAhead: -1, label: 'END', rainChance: 0.99 }], { session: { scheduledLengthSec: 3600, timeRemainingSec: 16476 } }));
check('quiet when unlikely, far off, already raining, or the clock is nonsense', (await box()).length === 0, await box());
await tick(wet([{ minutesAhead: -1, label: '50%', rainChance: 0.9 }, { minutesAhead: -1, label: '75%', rainChance: 0.99 }], { session: { timeRemainingSec: 6120 } }));
b = await box(U.novak);
check("LMU's session forecast becomes minutes", b.length === 1 && b[0].title === 'Rain in about 12 minutes' && b[0].body === 'The forecast says 99%. Carl is in the car.', b);
await tick(wet([{ minutesAhead: 12, rainChance: 0.8 }]));
check('rain once a stint', (await box(U.novak)).length === 1);
await clear();

const [ev, d1, d2, s1, s2] = [600, 601, 602, 603, 604].map(uuid);
await q(`insert into planner.events (id, name, status) values ($1,'24h','live')`, [ev]);
await q(`insert into planner.event_drivers (id, event_id, user_id, display_name) values ($1,$3,$4,'Carl'), ($2,$3,$5,'Novak')`, [d1, d2, ev, U.carl, U.novak]);
await q(`insert into planner.stints (id, event_id, seq, driver_id, status) values ($1,$3,1,$4,'on_track'), ($2,$3,2,$5,'planned')`, [s1, s2, ev, d1, d2]);
await tick({ car: { pitStops: 9 }, fuel: { virtualEnergyLapsRemaining: 3.4 } });
b = await box(U.novak);
check('the next driver is told to get in the seat', b.length === 1 && b[0].title === "You're in next" && b[0].body === 'Carl boxes in 3 laps. Get in the seat.' && b[0].data.url === '/team/stints', b);
check('the rest of the team get the pit window', (await box(U.marsh))[0]?.kind === 'pit_window');
await db.exec('delete from planner.stints');
await clear();
await relay({}, U.marsh);
await tick({ car: { pitStops: 10 }, fuel: { virtualEnergyLapsRemaining: 3.4 } });
check('a teammate who is driving is left alone', (await box(U.marsh)).length === 0 && (await box(U.novak)).length === 1, await box());
await clear();
await relay({ raw: { source: 'lmu', session: { type: 'race', onTrack: true }, car: { lapsCompleted: 1e200 }, fuel: { lapsRemaining: 1e60, lapsToFinish: 1e61 }, standings: 'x' } }, U.marsh);
await tick({ car: { pitStops: 11 }, fuel: { virtualEnergyLapsRemaining: 3.4 } });
check('one absurd payload does not silence another car', (await box(U.novak)).length === 1, await box());
await db.exec('delete from public.team_relay'); await clear();
for (let i = 0; i < 45; i++) await q(`select public.companion_enqueue($1,'pit_window',$2,'t','b','/team','5 minutes')`, [U.novak, `flood:${i}`]);
check('forty a day, then nothing', (await box(U.novak)).length === 40);
await q(`select public.companion_enqueue($1,'next_up','n','t','b','/team/stints','5 minutes')`, [U.novak]);
check('except "you\'re in next"', (await box(U.novak)).length === 41);
await clear();

section('the queue');
const due = (n = 100) => rpc(null, 'companion_push_due', { p_limit: n }, 'service_role');
const put = (key, u = U.novak, kind = 'pit_window') => q(`select public.companion_enqueue($1,$3,$2,'T','B','/team','5 minutes')`, [u, key, kind]);
const status = (key) => q(`select status, attempts, error from public.companion_push_outbox where event_key=$1`, [key]).then((r) => r[0]);
await reg(U.novak, tok('novak2'), 'android');
await put('a'); await put('a'); await put('b');
let d = await due(1);
check('claimed one at a time with every phone', d.length === 1 && d[0].tokens.length === 2 && d[0].ttl_sec > 200 && d[0].data.url === '/team', d);
check('the next claim takes the other', (await due()).length === 1 && (await due()).length === 0);
await rpc(null, 'companion_push_sent', { p_ids: [d[0].id] }, 'service_role');
check('sent', (await status('a')).status === 'sent');
await db.exec(`update public.companion_push_outbox set claimed_at = now() - interval '4 minutes' where event_key='b'`);
d = await due();
check('a claim nobody finished comes back', d.length === 1 && (await status('b')).attempts === 2, d);
await rpc(null, 'companion_push_failed', { p_ids: [d[0].id], p_error: 'busy', p_permanent: false, p_retry_sec: 30 }, 'service_role');
check('a retry waits its turn', (await status('b')).status === 'pending' && (await due()).length === 0);
await db.exec(`update public.companion_push_outbox set not_before = now(), attempts = 4 where event_key='b'`);
d = await due();
await rpc(null, 'companion_push_failed', { p_ids: [d[0].id], p_error: 'busy' }, 'service_role');
check('five tries, then it stops', (await status('b')).status === 'failed');
await put('late'); await db.exec(`update public.companion_push_outbox set expires_at = now() where event_key='late'`);
await put('off', U.hale);
await prefs(U.hale, 'quiet', {});
check('expired and switched-off rows are never handed out', (await due()).length === 0 && (await status('late')).status === 'skipped' && (await status('off')).status === 'skipped');

section('poke');
const poke = () => rpc(null, 'companion_push_poke', {}, 'service_role');
await put('p1');
check('does nothing without a key', (await poke()) === false && (await one('select count(*)::int from net.calls')) === 0);
const KEYSQL = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '0057_companion_push_key.sql'), 'utf8');
await db.exec(KEYSQL);
const KEY = await one(`select v from vault.secrets where name='companion_push_key'`);
await db.exec(KEYSQL);
check('0057 makes a long key, once', /^[0-9a-f]{64}$/.test(KEY) && (await one(`select v from vault.secrets where name='companion_push_key'`)) === KEY);
const keyOk = (k) => rpc(null, 'companion_push_key_ok', { p_key: k }, 'service_role');
check('only the right key is right', (await keyOk(KEY)) === true && (await keyOk('nope')) === false && (await keyOk(null)) === false && (await keyOk('0'.repeat(64))) === false);
check('people cannot ask about the key', (await one(`select has_function_privilege('authenticated','public.companion_push_key_ok(text)','execute') or has_function_privilege('anon','public.companion_push_key_ok(text)','execute')`)) === false);
check('wakes the function when something is due', (await poke()) === true && (await one(`select headers->>'x-dispatch-key' from net.calls`)) === KEY);
await due();
check('and not otherwise', (await poke()) === false && (await one('select count(*)::int from net.calls')) === 1);
await clear();

section('companion-push');
{
  // The deployed file itself, with its two imports and Deno swapped for doubles.
  const dir = path.join(ROOT, 'supabase', 'functions', 'companion-push');
  const js = (f) => stripTypeScriptTypes(fs.readFileSync(path.join(dir, f), 'utf8'));
  const src = js('index.ts').replace(/^import .*$/gm, '');
  const push = await import(`data:text/javascript,${encodeURIComponent(js('push.ts'))}`);
  let handler;
  let reply;
  let posts = [];
  const env = { EXPO_ACCESS_TOKEN: 'expo-secret' };
  const client = { rpc: async (fn, args) => {
    try { return { data: await rpc(null, fn, args, 'service_role'), error: null }; } catch (error) { return { data: null, error }; }
  } };
  const fakeFetch = async (url, init) => { posts.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return reply(JSON.parse(init.body)); };
  new Function('Deno', 'createClient', 'fetch', 'chunk', 'messagesFor', 'outcomesOf', 'settle', src)(
    { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } }, () => client, fakeFetch, push.chunk, push.messagesFor, push.outcomesOf, push.settle);
  const run = async (key = KEY, method = 'POST') => {
    posts = [];
    const r = await handler(new Request('http://x/', { method, headers: { 'x-dispatch-key': key } }));
    return { status: r.status, body: await r.json() };
  };
  const tickets = (f) => (msgs) => new Response(JSON.stringify({ data: msgs.map(f) }));

  check('wrong key and wrong method refused', (await run('nope')).status === 403 && (await run('0'.repeat(64))).status === 403 && (await run(KEY, 'GET')).status === 405);
  await put('x1'); await put('x2', U.carl, 'lap_beaten');
  reply = tickets((m) => (m.to === tok('novak2') ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: '1' }));
  let r = await run();
  check('one request, one message per phone', posts.length === 1 && posts[0].body.length === 3 && r.body.sent === 2 && r.body.dropped === 1, r);
  check('Expo is asked properly', posts[0].url === 'https://exp.host/--/api/v2/push/send' && posts[0].headers.Authorization === 'Bearer expo-secret' && posts[0].body[0].priority === 'high' && posts[0].body.at(-1).priority === 'default' && posts[0].body[0].data.kind === 'pit_window', posts[0]);
  check('told on one phone is told', (await status('x1')).status === 'sent');
  check('the dead phone is forgotten', (await one(`select count(*)::int from public.companion_devices where token=$1`, [tok('novak2')])) === 0);
  await put('x3');
  reply = () => new Response('busy', { status: 429, headers: { 'retry-after': '40' } });
  r = await run();
  const wait = Number(await one(`select extract(epoch from not_before - now()) from public.companion_push_outbox where event_key='x3'`));
  check('429 waits as long as Expo asks', r.body.failed === 1 && (await status('x3')).status === 'pending' && wait >= 38 && wait <= 41, wait);
  await put('x4'); reply = () => new Response('oops', { status: 502 });
  await run(); check('5xx retries', (await status('x4')).status === 'pending');
  await put('x5'); reply = () => { throw new Error('no network'); };
  await run(); check('no network retries', (await status('x5')).status === 'pending');
  await put('x6'); reply = () => new Response(JSON.stringify({ errors: [{ message: 'bad token' }] }), { status: 401 });
  await run(); check('401 stops and says why', (await status('x6')).status === 'failed' && (await status('x6')).error === 'Expo: bad token', await status('x6'));
  await clear();
  for (let i = 0; i < 120; i++) {
    await q(`insert into public.companion_push_outbox (user_id, kind, event_key, title, body, data, expires_at) values ($1,'pit_window',$2,'T','B','{}', now() + interval '5 minutes')`, [U.novak, `bulk:${i}`]);
  }
  await reg(U.novak, tok('novak3'));
  reply = tickets(() => ({ status: 'ok', id: '1' }));
  r = await run();
  check('never more than 100 in a request', r.body.sent === 120 && posts.every((p) => p.body.length <= 100) && posts.reduce((n, p) => n + p.body.length, 0) === 240, { r: r.body, sizes: posts.map((p) => p.body.length) });
}

section('clean-up');
await wipe();
await send(U.carl, 'message', { text: 'old' }, U.marsh); await send(U.carl, 'message', { text: 'new' }, U.marsh);
await db.exec(`update public.companion_commands set created_at = now() - interval '31 days' where payload->>'text'='old'`);
await rpc(null, 'companion_prune', {}, 'service_role');
check('messages kept a month', (await list(U.carl)).map((c) => c.payload.text).join() === 'new');
await sync(U.carl);
await q(`delete from auth.users where id = any($1)`, [[U.carl, U.novak]]);
const left = await one(`select (select count(*) from public.companion_commands where from_user=$1 or to_user=$1) + (select count(*) from public.pc_presence where user_id=$1)
  + (select count(*) from public.companion_devices where user_id=$1) + (select count(*) from public.companion_push_outbox where user_id=$1) + (select count(*) from public.companion_relay_watch where user_id=$1)`, [U.carl]);
check('deleting the account takes it all', Number(left) === 0, left);

console.log(`\ntest-companion-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
