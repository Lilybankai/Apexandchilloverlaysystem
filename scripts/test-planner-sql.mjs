/**
 * test-planner-sql.mjs — migration 0061 (the stint planner inside the apps) on top of
 * the planner's own schema and the companion's, run for real in an in-process
 * Postgres (PGlite). Never touches the cloud. Run it like test-companion-sql.mjs:
 *
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-planner-sql.mjs
 *
 * The planner's base schema is in supabase/planner; PLANNER_MIGRATIONS points elsewhere.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
const PLANNER = process.env.PLANNER_MIGRATIONS || path.join(ROOT, 'supabase', 'planner');
const skip = !lib || !fs.existsSync(path.join(lib, 'dist', 'index.js')) ? 'set PGLITE_PATH to an installed @electric-sql/pglite'
  : !fs.existsSync(path.join(PLANNER, '0046_planner_link.sql')) ? 'set PLANNER_MIGRATIONS to the folder with 0045_planner.sql and 0046_planner_link.sql' : null;
if (skip) {
  console.log(`SKIPPED test-planner-sql: ${skip} to run it.`);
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
const file = (f) => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8');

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
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$;
create schema net;
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
  returns bigint language sql as $$ select 1::bigint $$;
create schema vault;
create table vault.secrets (name text primary key, v text);
create view vault.decrypted_secrets as select name, v as decrypted_secret from vault.secrets;
create function vault.create_secret(a text, b text) returns void language sql as $$ insert into vault.secrets values (b, a) $$;
create publication supabase_realtime;

create table public.profiles (id uuid primary key);
create table public.public_drivers (id uuid primary key, display_name text);
-- As they are live.
create table public.teams (id uuid primary key default gen_random_uuid(), name text not null, owner_id uuid not null references auth.users(id) on delete cascade,
  invite_code text not null unique, created_at timestamptz not null default now());
create table public.team_members (team_id uuid not null references public.teams(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')), joined_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.team_relay (team_id uuid not null, user_id uuid not null, payload jsonb not null, published_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.driver_relay (user_id uuid primary key, payload jsonb not null, published_at timestamptz not null default now());
create table public.notification_events (id bigserial primary key, kind text, actor_id uuid, subject_id uuid, payload jsonb, created_at timestamptz default now(), hold_until timestamptz default now());
create table public.event_results (event_key text primary key, event_type text, name text, track text, started_at timestamptz, classification jsonb, sim text, created_at timestamptz default now());
create table public.event_participants (event_key text, user_id uuid, driver_name text, created_at timestamptz default now());
create table public.setups (id uuid primary key, owner_id uuid, sim text, name text, track_folder text, track_name text, car_class text, best_lap_ms int, is_public boolean, created_at timestamptz);
create table public.tracks (id uuid primary key, sim text, name text);
create table public.driver_activity_days (driver_id uuid, day date, track_id uuid, car_class text, laps int);
create function public.entitlement_status() returns json language sql stable as $$ select json_build_object('entitled', auth.uid() is not null) $$;
`);
const planner = (f) => fs.readFileSync(path.join(PLANNER, f), 'utf8');
await db.exec(planner('0045_planner.sql'));
await db.exec(planner('0046_planner_link.sql'));
for (const f of ['0055_companion.sql', '0057_companion_push_key.sql', '0059_answer_from_alert.sql']) await db.exec(file(f));

const U = Object.fromEntries(['owner', 'lena', 'tom', 'mia', 'outsider', 'old', 'oldmate'].map((n, i) => [n, `00000000-0000-4000-8000-00000000000${i + 1}`]));
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => Object.values((await q(sql, args))[0] ?? { x: undefined })[0];
/** Run as the signed-in user, the way PostgREST does. */
const as = (user, fn, role = 'authenticated') => db.transaction(async (tx) => {
  await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [user ?? '']);
  await tx.exec(`set local role ${role}`);
  return fn(tx);
});
const rpc = (user, fn, args = {}, role) => as(user, async (tx) => {
  const names = Object.keys(args);
  return (await tx.query(`select ${fn.includes('.') ? fn : `public.${fn}`}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, names.map((n) => args[n]))).rows[0].r;
}, role);
const see = (user, sql, args = []) => as(user, async (tx) => (await tx.query(sql, args)).rows);
/** Rows a write touched, or the Postgres error code. */
const write = (user, sql, args = []) => as(user, async (tx) => (await tx.query(sql, args)).affectedRows).catch((e) => e.code);
const refused = async (user, sql, args) => ['42501', 0].includes(await write(user, sql, args));

for (const [n, id] of Object.entries(U)) {
  await q(`insert into auth.users values ($1)`, [id]);
  await q(`insert into public.public_drivers values ($1,$2)`, [id, n]);
}
// A planner team from before any of this.
const OLD = (await rpc(U.old, 'planner.create_team', { p_name: 'Old Guard' })).split(',')[0].slice(1);
const oldCode = await one(`select invite_code from planner.teams where id=$1`, [OLD]);
await rpc(U.oldmate, 'planner.join_team', { p_code: oldCode });
const before = await q(`select t.*, m.* from planner.teams t join planner.team_members m on m.team_id=t.id order by m.user_id`);
// Settings from before the new key.
const setPrefs = (u, role, alerts = {}) => rpc(u, 'companion_prefs_set', { p_role: role, p_alerts: alerts });
await setPrefs(U.lena, 'driver', { lap_beaten: false }); await setPrefs(U.mia, 'quiet');

section('migration');
const acl = () => q(`select p.oid::regprocedure::text f, p.proacl::text a from pg_proc p where p.pronamespace in ('public'::regnamespace, 'planner'::regnamespace) order by 1`);
const acl0 = await acl();
const cols = () => q(`select (select count(*) from pg_constraint)::int c, (select count(*) from pg_policy)::int p, (select count(*) from pg_index)::int i, (select count(*) from pg_attribute)::int a`);
await db.exec(file('0061_planner_apps.sql'));
const once = [await cols(), await acl()];
await db.exec(file('0061_planner_apps.sql'));
check('running it twice changes nothing', JSON.stringify(once) === JSON.stringify([await cols(), await acl()]));
const acl1 = await acl();
check('who may call the old functions is unchanged', acl0.every((b) => acl1.find((a) => a.f === b.f)?.a === b.a));
const fns = await q(`select p.pronamespace::regnamespace || '.' || p.proname n, p.prosecdef d, p.proconfig::text cfg, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth
  from pg_proc p where p.oid::regprocedure::text = any($1)`, [acl1.map((a) => a.f).filter((f) => !acl0.some((b) => b.f === f))]);
check('three new doors, for members only', fns.filter((f) => f.auth).map((f) => f.n).sort().join() === 'public.planner_ask_hours,public.planner_open,public.planner_send' && fns.every((f) => !f.anon), fns);
check('every new function pins its search_path', fns.length === 13 && fns.every((f) => /search_path=/.test(f.cfg ?? '')), fns.length);
check('what was said to whom is private', await one(`select relrowsecurity from pg_class where oid='planner.told_starts'::regclass`) && (await write(U.old, 'select * from planner.told_starts')) === '42501');
check('teams made in the planner are as they were', JSON.stringify((await q(`select t.*, m.* from planner.teams t join planner.team_members m on m.team_id=t.id order by m.user_id`)).map(({ apex_team_id, tz, ...r }) => r)) === JSON.stringify(before));
check('and still work', (await see(U.oldmate, `select * from planner.teams`)).length === 1 && (await see(U.outsider, `select * from planner.teams`)).length === 0
  && (await write(U.old, `insert into planner.events (team_id, name, start_at_utc, length_min, planned_stint_min) values ($1,'Old race',now(),60,30)`, [OLD])) === 1
  && await refused(U.oldmate, `insert into planner.events (team_id, name, start_at_utc, length_min, planned_stint_min) values ($1,'x',now(),60,30)`, [OLD]));

section('opening the planner');
const APEX = uuid(1);
await q(`insert into public.teams (id, name, owner_id, invite_code) values ($1, 'Night Shift', $2, 'APX-AAAAAA')`, [APEX, U.owner]);
await q(`insert into public.team_members values ($1,$2,'owner', now() - interval '9 days'), ($1,$3,'member', now() - interval '8 days'), ($1,$4,'member', now() - interval '8 days')`, [APEX, U.owner, U.lena, U.tom]);
const open = (u, tz) => rpc(u, 'planner_open', { p_team: APEX, ...(tz ? { p_tz: tz } : {}) });
check('strangers, nobody and nothing', (await open(U.outsider)).reason === 'not_member' && (await open(null)).reason === 'not_signed_in' && (await rpc(U.owner, 'planner_open', { p_team: uuid(99) })).reason === 'not_member' && (await rpc(U.owner, 'planner_open', { p_team: null })).reason === 'not_member');
let r = await open(U.lena, 'Europe/Berlin');
const T = r.team_id;
check('any member can open it, as a driver', r.ok && r.role === 'driver' && !!T, r);
r = await open(U.owner, 'Europe/London');
check('the owner is the manager, of the same team', r.ok && r.role === 'manager' && r.team_id === T, r);
// The set-up below changes plans as the owner: the guards let nobody else.
await q(`select set_config('request.jwt.claim.sub', $1, false)`, [U.owner]);
const roster = async () => (await q(`select user_id, role from planner.team_members where team_id=$1 order by user_id`, [T])).map((m) => `${Object.keys(U).find((k) => U[k] === m.user_id)}:${m.role}`).join();
check('everybody is in it', (await roster()) === 'owner:manager,lena:driver,tom:driver', await roster());
await q(`update public.teams set name='Late Shift' where id=$1`, [APEX]);
await open(U.tom, 'Not/AZone'); await open(U.tom, 'x'.repeat(80));
check('a new name is followed, a made-up time zone is not', (await one(`select name from planner.teams where id=$1`, [T])) === 'Late Shift' && (await one(`select tz from planner.team_members where user_id=$1`, [U.tom])) === null);
check('its planner invite code lets nobody in', (await rpc(U.outsider, 'planner.join_team', { p_code: await one(`select invite_code from planner.teams where id=$1`, [T]) }).catch((e) => e.code)) === 'P0002');
check('a manager may not re-point a team at another', (await write(U.owner, `update planner.teams set apex_team_id=null where id=$1`, [T])) === '42501' && (await write(U.old, `update planner.teams set apex_team_id=$2 where id=$1`, [OLD, APEX])) === '42501'
  && (await write(U.old, `update planner.teams set name='Old Guard 2' where id=$1`, [OLD])) === 1);
await q(`insert into public.team_members values ($1,$2,'member')`, [APEX, U.mia]);
check('a new member sees it at once', (await see(U.mia, `select * from planner.teams`)).length === 1);
await write(U.owner, `update planner.team_members set role='manager' where team_id=$1 and user_id=$2`, [T, U.tom]);
await open(U.mia);
check('a role given in the planner is kept', (await open(U.tom)).role === 'manager' && (await roster()) === 'owner:manager,lena:driver,tom:manager,mia:driver', await roster());

section('who may do what');
const EV = uuid(10);
const HOUR = 3600e3;
const addEvent = `insert into planner.events (id, team_id, name, start_at_utc, length_min, planned_stint_min, basis, notes) values ($1,$2,'Spa 6 Hours','2030-06-15 12:00Z',360,60,'{"tank":100}','Bring snacks')`;
check('a driver cannot make a race, a manager can', await refused(U.lena, addEvent, [EV, T]) && (await write(U.owner, addEvent, [EV, T])) === 1);
const D = {};
for (const [i, n] of ['owner', 'lena', 'tom', 'mia'].entries()) await q(`insert into planner.event_drivers (id, event_id, user_id, display_name, sort) values ($1,$2,$3,$4,$5)`, [D[n] = uuid(20 + i), EV, U[n], n, i]);
await q(`insert into planner.event_drivers (id, event_id, display_name) values ($1,$2,'Guest')`, [D.guest = uuid(29), EV]);
const plan = async (names, ev = EV) => {
  await q(`delete from planner.stints where event_id=$1`, [ev]);
  for (const [i, n] of names.entries()) await q(`insert into planner.stints (event_id, seq, driver_id, planned_min) values ($1,$2,$3,60)`, [ev, i + 1, D[n]]);
};
await plan(['lena', 'tom', 'guest', 'lena', 'lena', 'mia']);
check('members read, outsiders do not', (await see(U.lena, `select * from planner.stints`)).length === 6 && (await see(U.outsider, `select * from planner.stints`)).length === 0);
check('a driver cannot change the plan, the notes or the sums', await refused(U.lena, `update planner.stints set driver_id=null`) && await refused(U.lena, `update planner.events set notes='x' where id=$1`, [EV]) && await refused(U.lena, `update planner.events set basis=null where id=$1`, [EV]) && await refused(U.lena, `update planner.events set sent_at=now() where id=$1`, [EV]));
check('too much of either is refused', (await write(U.owner, `update planner.events set notes=repeat('x',1001) where id=$1`, [EV])) === '23514' && (await write(U.owner, `update planner.events set basis='[]' where id=$1`, [EV])) === '23514');
const hour = `insert into planner.availability values ($1,$2,0,'Y')`;
check('a driver marks their own hours only', (await write(U.lena, hour, [EV, D.lena])) === 1 && await refused(U.lena, hour, [EV, D.tom]));

section('sending');
const send = (u, ev = EV) => rpc(u, 'planner_send', { p_event: ev });
const ask = (u, ev = EV) => rpc(u, 'planner_ask_hours', { p_event: ev });
const notes = (kind) => q(`select user_id, title, body from planner.notifications where kind=$1 order by id`, [kind]);
const clear = () => db.exec(`delete from planner.notifications; delete from public.companion_push_outbox`);
for (const f of [send, ask]) check(`${f === send ? 'send' : 'ask'}: managers only`, (await f(U.lena)).reason === 'not_manager' && (await f(U.outsider)).reason === 'not_found' && (await f(null)).reason === 'not_signed_in' && (await f(U.owner, uuid(98))).reason === 'not_found');
check('nobody was told by that', (await one(`select count(*)::int from planner.notifications`)) === 0);
for (const n of ['lena', 'mia']) await rpc(U[n], 'companion_device_register', { p_token: `ExponentPushToken[${n}]`, p_platform: 'ios', p_app_version: '1' });
r = await send(U.owner);
let n = await notes('plan');
const body = (u) => n.filter((x) => x.user_id === U[u]).map((x) => x.body).join('|');
check('each driver hears their own turns, a double as one', n.length === 3 && n.every((x) => x.title === 'Spa 6 Hours') && body('lena') === 'Your stints: Sat 14:00, Sat 17:00', n);
check('with no known zone the times say UTC', body('tom') === 'Your stints: Sat 13:00 UTC', body('tom'));
check('told counts who can be reached: Lena, not Tom (no phone) or Mia (quiet)', r.ok && r.told === 1, r);
check('the race says when it was sent', (await one(`select sent_at is not null from planner.events where id=$1`, [EV])) === true);
check('sending twice tells nobody twice', (await send(U.owner)).reason === 'nothing_changed' && (await notes('plan')).length === 3);
await clear();
await q(`update planner.stints set planned_tyre_set=2, notes='x' where event_id=$1`, [EV]);
check('nor does a change that moves nobody', (await send(U.tom)).reason === 'nothing_changed');
await plan(['lena', 'tom', 'guest', 'lena', 'lena', 'mia']);
check('nor the same plan drawn up again', (await send(U.tom)).reason === 'nothing_changed');
await plan(['lena', 'mia', 'guest', 'lena', 'lena', 'mia']);
r = await send(U.tom); n = await notes('plan');
check('only the two whose stints changed', r.ok && n.length === 2 && body('tom') === 'You have no stints to drive now.' && body('mia') === 'Your stints: Sat 13:00 UTC, Sat 17:00 UTC', n);
await clear();
await q(`update planner.events set start_at_utc='2030-10-27 00:00Z', length_min=600 where id=$1`, [EV]);
await send(U.owner); n = await notes('plan');
check('a new start changes everybody, across the clock change', body('lena') === 'Your stints: Sun 02:00, Sun 04:00' && n.length === 2, n);
await clear();
await plan(['guest', 'guest']); await q(`delete from planner.told_starts`);
check('guests alone: nobody to tell', (await send(U.owner)).reason === 'no_drivers' && (await notes('plan')).length === 0);
await plan(Array.from({ length: 30 }, (_, i) => (i % 2 ? 'lena' : 'guest')));
await q(`update planner.events set length_min=1800 where id=$1`, [EV]);
await send(U.owner); n = await notes('plan');
check('a long list is cut short', n[0].body.endsWith(' and 7 more') && n[0].body.length < 180, n);

section('asking for hours');
await clear();
r = await ask(U.owner); n = await notes('hours');
check('everyone but Lena, who has filled hers in, and the guest', r.ok && n.length === 3 && !n.some((x) => x.user_id === U.lena) && n[0].body === 'When can you drive?', { r, n });
check('not again for 6 hours', (await ask(U.tom)).reason === 'too_soon' && (await notes('hours')).length === 3);
await q(`update planner.notifications set created_at = now() - interval '361 minutes'`);
for (const d of ['owner', 'tom']) await write(U.owner, hour, [EV, D[d]]);
r = await ask(U.owner);
check('then only those still missing', r.ok && (await notes('hours')).length === 4, r);
await clear(); await write(U.mia, hour, [EV, D.mia]);
r = await ask(U.owner);
check('everybody done: ok, told 0, and it does not use up the 6 hours', r.ok && r.told === 0 && (await ask(U.owner)).ok);

section('to the phone');
await clear();
const outbox = (u) => q(`select kind, title, body, data->>'url' url from public.companion_push_outbox where user_id=$1 order by id`, [U[u]]);
const scan = () => rpc(null, 'companion_alerts_scan', {}, 'service_role');
await db.exec(`delete from planner.availability; delete from planner.told_starts`);
await send(U.owner); await ask(U.owner); await scan(); await scan();
let o = await outbox('lena');
check('both arrive once, under the plan key, each on its own page', o.length === 2 && o.every((x) => x.kind === 'plan' && x.title === 'Spa 6 Hours') && /^\/team\/stints\?event=[0-9a-f-]{36}$/.test(o[0].url) && /^\/team\/hours\?event=[0-9a-f-]{36}$/.test(o[1].url), o);
check('quiet stays quiet', (await outbox('mia')).length === 0);
const prefs = async (u) => (await rpc(U[u], 'companion_prefs_get')).prefs;
const wants = (u) => rpc(null, 'companion_wants', { p_user: U[u], p_kind: 'plan' }, 'service_role');
check('settings saved before the key: driver on, quiet off, the rest kept', (await prefs('lena')).alerts.plan === true && (await prefs('lena')).alerts.lap_beaten === false && (await prefs('mia')).alerts.plan === false && await wants('lena') && await wants('tom') && !(await wants('mia')));
for (const [role, on] of [['driver', true], ['engineer', true], ['custom', true], ['quiet', false]]) { await q(`delete from public.companion_prefs where user_id=$1`, [U.tom]); await setPrefs(U.tom, role); check(`${role}: ${on ? 'on' : 'off'}`, (await wants('tom')) === on && Object.keys((await prefs('tom')).alerts).length === 10); }
await setPrefs(U.tom, 'custom', { next_up: true });
check('an older phone does not switch it on for somebody quiet', !(await wants('tom')));
await setPrefs(U.tom, 'driver'); await setPrefs(U.tom, 'custom', { plan: false }); await setPrefs(U.tom, 'custom', { next_up: false });
check('nor back on for somebody who turned it off', !(await wants('tom')));
await setPrefs(U.tom, 'custom', { plan: true });
check('a new phone can', await wants('tom') && (await setPrefs(U.tom, 'custom', { plan: 1 })).reason === 'bad_alerts' && (await setPrefs(U.tom, 'custom', { nope: true })).reason === 'bad_alerts');

section('race running late');
const RACE = uuid(11);
await q(`insert into planner.events (id, team_id, name, start_at_utc, length_min, planned_stint_min) values ($1,$2,'Night race', now() + interval '10 minutes', 600, 40)`, [RACE, T]);
for (const [i, d] of ['owner', 'lena', 'tom', 'mia'].entries()) await q(`insert into planner.event_drivers (id, event_id, user_id, display_name) values ($1,$2,$3,$4)`, [D[d] = uuid(30 + i), RACE, U[d], d]);
await plan(['owner', 'tom', 'owner', 'tom', 'owner', 'tom', 'lena', 'mia', 'lena'], RACE);
await clear(); await send(U.owner, RACE); await clear();
const tick = () => rpc(null, 'planner.notify_tick', {}, 'service_role');
/** Move the whole world `min` minutes into the past. */
const later = (min) => db.exec(`set session_replication_role = replica;
  update planner.events set start_at_utc=start_at_utc-interval '${min} minutes', actual_start_at_utc=actual_start_at_utc-interval '${min} minutes' where id='${RACE}';
  update planner.stints set actual_start_at=actual_start_at-interval '${min} minutes', actual_end_at=actual_end_at-interval '${min} minutes' where event_id='${RACE}';
  update planner.told_starts set planned_at=planned_at-interval '${min} minutes', said_at=said_at-interval '${min} minutes', told_at=told_at-interval '${min} minutes' where event_id='${RACE}';
  update planner.notifications set created_at=created_at-interval '${min} minutes'; set session_replication_role = default;`);
const link = await see(U.owner, `select * from public.planner_link_candidates('x', null)`);
check('the desktop is offered it', link.some((l) => l.event_id === RACE));
await rpc(U.owner, 'planner_link_event', { p_event: RACE, p_session_key: 'k' });
const stop = (phase, lap, data = {}) => rpc(U.owner, 'planner_report_stop', { p_event: RACE, p_session_key: 'k', p_phase: phase, p_lap: lap, p_ago_sec: 0, p_data: data });
await later(10);
await stop('start', 0); await tick();
check('on time: nobody hears', (await notes('moved')).length === 0);
await later(39);
await stop('in', 20); await tick();
check('a minute early: nobody hears', (await notes('moved')).length === 0);
await later(31);
await q(`update planner.stints set actual_end_at = actual_end_at + interval '3 minutes' where event_id=$1 and seq=1`, [RACE]);
await clear(); await tick();
check('get ready waits for the real average, not the planned 40', (await notes('get_ready')).length === 0, await notes('get_ready'));
await later(5); await tick();
n = await notes('get_ready');
check('and then comes, once', n.length === 1 && n[0].user_id === U.owner && /in about [5-9] min/.test(n[0].body), n);
await tick(); check('once', (await notes('get_ready')).length === 1);
await clear();
await later(15);
await stop('in', 41); await tick();
n = await notes('moved');
const est = await one(`select est_at from planner.stint_times($1) where seq=7`, [RACE]);
const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' }).format(new Date(est));
check('late: Lena hears the new time on her clock', n.filter((x) => x.user_id === U.lena).map((x) => x.body).join() === `Your stint is now about ${berlin}`, { n, berlin });
check("you are next says the average too", /in about 4[5-9] min|in about 5\d min/.test((await notes('next_up'))[0]?.body), await notes('next_up'));
const heard = n.length;
await tick(); await tick();
check('and once', (await notes('moved')).length === heard);
await later(10); await q(`update planner.stints set actual_end_at = actual_end_at + interval '9 minutes' where event_id=$1 and seq=2`, [RACE]); await tick();
check('moved again within 30 minutes: silent', (await notes('moved')).length === heard);
await later(21); await tick();
check('after 30 minutes: told again', (await notes('moved')).length > heard, await notes('moved'));
await scan();
check('it reaches the phone', (await outbox('lena')).some((x) => x.kind === 'plan' && x.body.startsWith('Your stint is now about')));
await clear(); await db.exec(`update planner.told_starts set told_at = told_at - interval '1 hour'`);
await q(`update planner.stints s set driver_id = case seq when 7 then $2::uuid when 8 then $3::uuid else driver_id end where event_id=$1`, [RACE, D.mia, D.lena]);
await q(`update planner.events set planned_stint_min=70 where id=$1`, [RACE]);
await tick();
check('editing the plan alone rings nobody', (await notes('moved')).length === 0, await notes('moved'));
await q(`update planner.events set planned_stint_min=40 where id=$1`, [RACE]);
await q(`delete from public.team_members where user_id=$1`, [U.owner]);
await q(`update planner.told_starts set said_at = said_at + interval '3 hours'`);
await tick();
check('somebody who has left hears nothing', !(await notes('moved')).some((x) => x.user_id === U.owner));
await q(`insert into public.team_members values ($1,$2,'owner')`, [APEX, U.owner]);
await clear(); await db.exec(`update planner.told_starts set told_at = told_at - interval '1 hour', said_at = said_at + interval '5 hours'`);
await q(`update planner.events set status='finished' where id=$1`, [RACE]); await tick();
check('nor anybody after the flag', (await notes('moved')).length === 0 && (await send(U.owner, RACE)).reason === 'nothing_changed' && (await ask(U.owner, RACE)).reason === 'no_drivers');
await q(`update planner.events set status='live', actual_start_at_utc = now() - interval '11 hours' where id=$1`, [RACE]); await tick();
check('nor in a race left running', (await notes('moved')).length === 0 && (await notes('get_ready')).length === 0 && (await ask(U.owner, RACE)).reason === 'no_drivers', await q(`select kind, body from planner.notifications`));

section('a short first stint');
await q(`delete from planner.stints where event_id=$1`, [RACE]);
await plan(['owner', 'tom', 'lena'], RACE);
await q(`update planner.events set actual_start_at_utc = now() - interval '6 minutes' where id=$1`, [RACE]);
await q(`update planner.stints set status='done', actual_start_at = now() - interval '6 minutes', actual_end_at = now() where event_id=$1 and seq=1`, [RACE]);
await q(`update planner.stints set status='on_track' where event_id=$1 and seq=2`, [RACE]);
await tick();
check('six minutes is not taken for the length of a stint', (await notes('get_ready')).length === 0 && (await one(`select avg_len from planner.stint_times($1) limit 1`, [RACE])) === null);

section('the plan follows the car');
await db.exec(file('0063_planner_live.sql')); await db.exec(file('0063_planner_live.sql'));
check('one new door, for members', !(await one(`select has_function_privilege('anon', 'public.planner_report_live(uuid,text,numeric,numeric,numeric)', 'execute') or has_function_privilege('authenticated', 'planner.live_now(uuid)', 'execute') or has_function_privilege('authenticated', 'planner.stint_times(uuid)', 'execute')`))
  && await one(`select has_function_privilege('authenticated', 'public.planner_report_live(uuid,text,numeric,numeric,numeric)', 'execute')`));
const say = (u, box, flag = null, key = 'k', laps = 9.44) => rpc(u, 'planner_report_live', { p_event: RACE, p_session_key: key, p_box_in_sec: box, p_flag_in_sec: flag, p_laps_left: laps });
const inMin = async (seq) => Math.round(await one(`select extract(epoch from est_at - now())/60 from planner.stint_times($1) where seq=$2`, [RACE, seq]));
await q(`update planner.stints set status='planned', actual_start_at=null, actual_end_at=null where event_id=$1`, [RACE]);
await q(`update planner.events set status='live', actual_start_at_utc = now() - interval '10 minutes' where id=$1`, [RACE]);
await q(`update planner.stints set status='on_track', actual_start_at = now() - interval '10 minutes' where event_id=$1 and seq=1`, [RACE]);
await clear(); await tick();
check('without it: the planned 40', (await inMin(2)) === 30 && (await inMin(3)) === 70 && (await notes('get_ready')).length === 0, [await inMin(2), await inMin(3)]);
check('a stranger is refused, another race is told so', (await write(U.outsider, `select public.planner_report_live($1,'k',60)`, [RACE])) === '42501' && (await say(U.owner, 60, null, 'other')).status === 'not_linked');
check('taken', (await say(U.owner, 36 * 60)).status === 'ok' && (await one(`select laps_left from planner.event_links where event_id=$1`, [RACE])) === '9.4');
check('every stint to come moves with it', (await inMin(2)) === 36 && (await inMin(3)) === 82, [await inMin(2), await inMin(3)]);
await say(U.owner, 7 * 60); await tick();
n = await notes('get_ready');
check('get ready comes when the car is nearly out, not at 40 minutes', n.length === 1 && /in about 7 min/.test(n[0].body), n);
check('a teammate reads it, a stranger does not', (await see(U.tom, `select box_at from planner.event_links where event_id='${RACE}'`)).length === 1 && (await see(U.outsider, `select box_at from planner.event_links`)).length === 0 && await refused(U.owner, `update planner.event_links set box_at = now()`));
await clear(); await q(`delete from planner.notifications`);
await say(U.owner, 8 * 60, 6 * 60); await tick();
check('nobody is called for a stop after the flag', (await notes('get_ready')).length === 0 && Math.round(await one(`select extract(epoch from flag_at - now())/60 from planner.stint_times($1) limit 1`, [RACE])) === 6);
await q(`update planner.event_links set live_at = now() - interval '11 minutes' where event_id=$1`, [RACE]);
check('gone quiet: the plan again', (await inMin(2)) === 30);
await say(U.owner, 36 * 60);
await q(`update planner.stints set status='done', actual_end_at=now() where event_id=$1 and seq=1`, [RACE]);
await q(`update planner.stints set status='on_track' where event_id=$1 and seq=2`, [RACE]);
check('the next driver does not inherit it', (await inMin(3)) === 40, await inMin(3));
check('nonsense is not stored', (await say(U.owner, -5, 1e9)).status === 'ok' && (await one(`select num_nonnulls(box_at, flag_at) from planner.event_links where event_id=$1`, [RACE])) === 0);

section('tracks by either name');
const match = async (id) => (await see(U.owner, `select match from public.planner_link_candidates($1, '#12') where event_id='${RACE}'`, [id]))[0]?.match;
await q(`update planner.events set track_id='circuit-de-la-sarthe_13624', car_number='12' where id=$1`, [RACE]);
check("the phone's slug and the desktop's map are one track, another layout is not", (await match('circuit-de-la-sarthe-13620')) === 2 && (await match('circuit-de-la-sarthe-mulsanne-13560')) === 1 && (await match('')) === 1);

section('leaving');
await q(`delete from public.team_members where user_id in ($1,$2)`, [U.lena, U.tom]);
check('removed: nothing left to read, though the old row is still there', (await roster()).includes('lena') && (await see(U.lena, `select id from planner.events union all select id from planner.stints union all select id from planner.teams union all select user_id from planner.team_members`)).length === 0);
check('nor to write, their own hours included', await refused(U.lena, `insert into planner.availability values ($1,$2,5,'Y')`, [EV, uuid(21)]) && (await see(U.lena, `select * from planner.availability`)).length === 0
  && await refused(U.tom, `update planner.events set name='x'`) && (await send(U.tom, RACE)).reason === 'not_found' && (await open(U.tom)).reason === 'not_member');
check('nor by any other door', (await see(U.lena, `select * from public.planner_link_candidates('x', null)`)).length === 0 && (await rpc(U.lena, 'planner_link_event', { p_event: RACE, p_session_key: 'z' }).catch((e) => e.code)) === '42501' && (await rpc(U.lena, 'planner.shares_team', { p_user: U.owner })) === false
  && (await rpc(U.lena, 'companion_next_answer', { p_stint: await one(`select id from planner.stints where event_id=$1 and seq=3`, [RACE]), p_answer: 'ready' })).reason === 'not_found');
await q(`insert into public.team_members values ($1,$2,'member')`, [APEX, U.tom]);
check('back again, but not still a manager', (await see(U.tom, `select * from planner.teams`)).length === 1 && await refused(U.tom, `delete from planner.events`) && (await open(U.tom)).role === 'driver' && (await roster()) === 'owner:manager,tom:driver,mia:driver', await roster());
await q(`update public.team_members set role='owner' where user_id=$1`, [U.mia]); await q(`update public.teams set owner_id=$1 where id=$2`, [U.mia, APEX]); await q(`delete from public.team_members where user_id=$1`, [U.owner]);
check('the team passes to somebody else: they manage it at once', !(await refused(U.mia, `update planner.events set notes='mine' where id=$1`, [RACE])));
check('deleting an account that made a planner team works', (await write(null, 'select 1')) !== undefined && await q(`delete from auth.users where id in ($1,$2)`, [U.owner, U.old]).then(() => true, (e) => e.message));
check('and leaves both teams', (await one(`select count(*)::int from planner.teams where created_by is null`)) >= 1 && (await see(U.oldmate, `select * from planner.teams`)).length === 1);
await plan(['mia', 'tom'], RACE);
check('deleting the Apex team takes its plans, and only its', await as(U.mia, (tx) => tx.query(`select 1`)).then(() => q(`delete from public.teams where id=$1`, [APEX])).then(() => true, (e) => e.message)
  && (await one(`select count(*)::int from planner.events where team_id=$1`, [T])) === 0 && (await one(`select count(*)::int from planner.events`)) === 1);

/* The older suites, with 0061 on top. They stand up a cut-down planner, so the
   columns and functions 0061 builds on are added first. */
section('the companion and answers suites with 0061 applied');
const fill = `
alter table public.team_members add column if not exists role text not null default 'member', add column if not exists joined_at timestamptz not null default now();
alter table public.teams add column if not exists name text, add column if not exists owner_id uuid;
create table if not exists planner.teams (id uuid primary key default gen_random_uuid());
create table if not exists planner.team_members (team_id uuid not null, user_id uuid not null, primary key (team_id, user_id));
alter table planner.teams add column name text not null default 'T', add column invite_code text not null default gen_random_uuid()::text, add column created_by uuid, add constraint teams_created_by_fkey foreign key (created_by) references auth.users(id);
alter table planner.team_members add column role text not null default 'driver', add column joined_at timestamptz not null default now();
alter table planner.events add column start_at_utc timestamptz not null default now(), add column actual_start_at_utc timestamptz, add column length_min int not null default 360, add column planned_stint_min int not null default 60;
alter table planner.stints add column if not exists planned_min int not null default 60, add column if not exists actual_start_at timestamptz, add column if not exists actual_end_at timestamptz;
create table planner.availability (event_id uuid, driver_id uuid, hour_index int, value text);
create table planner.push_subscriptions (user_id uuid);
create function planner.event_team(p_event uuid) returns uuid language sql stable as $$ select team_id from planner.events where id = p_event $$;
create function planner.push_poke() returns boolean language sql as $$ select false $$;`;
const suite = (name, tag, edit) => new Promise((done) => {
  // Beside the original: it finds the repo from where it stands.
  const tmp = path.join(ROOT, 'scripts', `.0061-${tag}.mjs`);
  fs.writeFileSync(tmp, edit(fs.readFileSync(path.join(ROOT, 'scripts', name), 'utf8')));
  let out = '';
  const child = spawn(process.execPath, ['--no-warnings', tmp], { env: process.env });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  child.on('close', (code) => { fs.rmSync(tmp, { force: true }); done({ code, out }); });
});
const on = (src, after, extra) => { if (!src.includes(after)) throw new Error(`cannot find: ${after}`); return src.replace(after, () => `${after}\n${extra}`); };
const companion = (extra) => (s) => s.replace("section('PC presence');", () => `${extra}\nsection('PC presence');`);
const load = (f) => `await db.exec(fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '${f}'), 'utf8'));`;
const [answers, was, now] = await Promise.all([
  suite('test-answers-sql.mjs', 'answers', (s) => on(s, `await db.exec(file('0059_answer_from_alert.sql'));\nawait db.exec(file('0059_answer_from_alert.sql'));`, `await db.exec(${JSON.stringify(fill)});\n${load('0061_planner_apps.sql')}`)
    .replace('.length === 9)', '.length === 10)')),
  // Written for 0055 alone, so what 0059 changed on purpose is the yardstick.
  suite('test-companion-sql.mjs', 'before', companion(load('0059_answer_from_alert.sql'))),
  suite('test-companion-sql.mjs', 'after', companion(`${load('0059_answer_from_alert.sql')}\nawait db.exec(${JSON.stringify(fill)});\n${load('0061_planner_apps.sql')}`)),
]);
const track = (t) => one(`select planner.track_name($1)`, [t]);
check('the game and the map list name Interlagos differently', (await track('carlos-pace-aut-4270')) === (await track('carlos-pace_4273')) && (await track('carlos-pace_4273')) === 'carlos-pace', await track('carlos-pace-aut-4270'));
check('answers', answers.code === 0 && /[1-9]\d* passed, 0 failed/.test(answers.out), answers.out.slice(-1500));
const failures = (x) => x.out.split('\n').filter((l) => /FAIL|passed,/.test(l)).join('\n');
check('companion: the same as with 0059 alone', /[1-9]\d* passed/.test(now.out) && failures(now) === failures(was), [failures(was), failures(now), now.out.slice(-800)]);

console.log(`\ntest-planner-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
