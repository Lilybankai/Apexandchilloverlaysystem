/**
 * test-answers-sql.mjs — migration 0059 on top of 0055 and 0057, and the
 * companion-push sender with it, run for real in an in-process Postgres (PGlite).
 * Never touches the cloud. Run it like test-companion-sql.mjs:
 *
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-answers-sql.mjs
 *
 * The planner tables carry the columns and keys of planner migrations 0045/0046.
 */
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) {
  console.log('SKIPPED test-answers-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.');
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
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ select 1::bigint $$;
create schema net;
create table net.calls (url text, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
  returns bigint language sql as $$ insert into net.calls values (url, headers); select 1::bigint $$;
create schema vault;
create table vault.secrets (name text primary key, v text);
create view vault.decrypted_secrets as select name, v as decrypted_secret from vault.secrets;
create function vault.create_secret(a text, b text) returns void language sql as $$ insert into vault.secrets values (b, a) $$;

create table public.public_drivers (id uuid primary key, display_name text);
create table public.teams (id uuid primary key);
create table public.team_members (team_id uuid not null references public.teams(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade, primary key (team_id, user_id));
create table public.team_relay (team_id uuid not null, user_id uuid not null, payload jsonb not null, published_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.driver_relay (user_id uuid primary key, payload jsonb not null, published_at timestamptz not null default now());
create table public.notification_events (id bigserial primary key, kind text, actor_id uuid, subject_id uuid, payload jsonb, created_at timestamptz default now(), hold_until timestamptz default now());
create table public.event_results (event_key text primary key, event_type text, name text, track text, started_at timestamptz, classification jsonb, sim text, created_at timestamptz default now());
create table public.event_participants (event_key text, user_id uuid, driver_name text, created_at timestamptz default now());
create table public.setups (id uuid primary key, owner_id uuid, sim text, name text, track_folder text, track_name text, car_class text, best_lap_ms int, is_public boolean, created_at timestamptz);
create table public.tracks (id uuid primary key, sim text, name text);
create table public.driver_activity_days (driver_id uuid, day date, track_id uuid, car_class text, laps int);
create function public.entitlement_status() returns json language sql stable as $$ select json_build_object('entitled', auth.uid() is not null) $$;

create schema planner;
create table planner.teams (id uuid primary key default gen_random_uuid());
create table planner.team_members (team_id uuid not null, user_id uuid not null references auth.users(id) on delete cascade, primary key (team_id, user_id));
create table planner.events (id uuid primary key default gen_random_uuid(), team_id uuid not null, name text not null, status text not null default 'live');
create table planner.event_drivers (id uuid primary key default gen_random_uuid(), event_id uuid not null, user_id uuid references auth.users(id) on delete set null, display_name text not null);
create table planner.stints (id uuid primary key default gen_random_uuid(), event_id uuid not null, seq int not null, driver_id uuid, planned_min int not null default 60, actual_start_at timestamptz, status text not null default 'planned');
create table planner.notifications (id bigint generated always as identity primary key, user_id uuid not null, event_id uuid, kind text not null, title text not null,
  body text not null, url text not null, dedupe_key text unique, created_at timestamptz not null default now());
`);

const U = Object.fromEntries(['carl', 'marsh', 'sam', 'hale', 'stranger'].map((n, i) => [n, `00000000-0000-4000-8000-00000000000${i + 1}`]));
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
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
const send = (u, kind, payload, to, client) => rpc(u, 'companion_send', { p_kind: kind, p_payload: payload, p_to: to ?? null, p_client_id: client ?? null });
const sync = (u) => rpc(u, 'pc_sync', { p_pc_id: uuid(1), p_state: { onTrack: true } });
const ack = (u, id, status) => rpc(u, 'pc_command_ack', { p_id: id, p_status: status, p_result: '' });
const next = (u, stint, answer) => rpc(u, 'companion_next_answer', { p_stint: stint, p_answer: answer });
const answers = async (u) => (await rpc(u, 'companion_next_answers')).answers;
const service = (fn, args = {}) => rpc(null, fn, args, 'service_role');
const due = () => service('companion_push_due', { p_limit: 100 });
const sent = (rows) => service('companion_push_sent', { p_ids: rows.map((r) => r.id) });
const box = (u) => q(`select id, kind, event_key, title, body, data, status, error, clear_at from public.companion_push_outbox where ($1::uuid is null or user_id=$1) order by id`, [u ?? null]);
const reset = () => db.exec('delete from public.companion_push_outbox; delete from public.companion_commands; delete from net.calls');
const wakes = () => one('select count(*)::int from net.calls');
async function refused(fn) { try { await fn(); return false; } catch (e) { return /permission denied/.test(e.message); } }

for (const [n, id] of Object.entries(U)) {
  await q(`insert into auth.users values ($1)`, [id]);
  await q(`insert into public.public_drivers values ($1, $2)`, [id, n[0].toUpperCase() + n.slice(1)]);
}
const TEAM = uuid(900);
await q(`insert into public.teams values ($1)`, [TEAM]);
for (const n of ['carl', 'marsh', 'sam']) await q(`insert into public.team_members values ($1, $2)`, [TEAM, U[n]]);

const file = (f) => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8');
await db.exec(file('0055_companion.sql'));
await db.exec(file('0057_companion_push_key.sql'));
const reg = (u, t, p, v) => rpc(u, 'companion_device_register', { p_token: `ExponentPushToken[${t}]`, p_platform: p, p_app_version: v ?? '1.0.0+answers' });
await reg(U.carl, 'carl', 'ios'); await reg(U.carl, 'carl2', 'android'); await reg(U.marsh, 'marsh', 'android'); await reg(U.sam, 'sam', 'ios', '1.0.0');
// Settings from before 'calls' existed.
await rpc(U.marsh, 'companion_prefs_set', { p_role: 'quiet', p_alerts: {} });
const acl = () => q(`select p.oid::regprocedure::text f, p.proacl::text a from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '^(companion_|pc_)' order by 1`);
const before = await acl();

section('migration');
await db.exec(file('0059_answer_from_alert.sql'));
await db.exec(file('0059_answer_from_alert.sql'));
const after = await acl();
check('applies twice; what 0055 granted is unchanged', before.every((b) => after.find((a) => a.f === b.f)?.a === b.a));
const fns = await q(`select p.proname::text n, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.proconfig::text cfg
  from pg_proc p where p.pronamespace='public'::regnamespace and p.proname ~ '^companion_'`);
const added = after.filter((a) => !before.some((b) => b.f === a.f)).map((a) => a.f.replace(/\(.*/, ''));
check('nothing for anon, two new doors for members', fns.every((f) => !f.anon) && fns.filter((f) => f.auth && added.includes(f.n)).map((f) => f.n).sort().join() === 'companion_next_answer,companion_next_answers', fns.filter((f) => f.auth));
check('every function pins search_path', fns.every((f) => /search_path=/.test(f.cfg ?? '')));
check('answers are not readable directly', await refused(() => db.transaction(async (t) => { await t.exec('set local role authenticated'); await t.query('select * from public.companion_next_ready'); })));
check('a member cannot queue or claim', (await refused(() => rpc(U.carl, 'companion_push_clears'))) && (await refused(() => rpc(U.carl, 'companion_push_wake'))));
check('both need a user', (await next(null, uuid(1), 'ready')).reason === 'not_signed_in' && (await rpc(null, 'companion_next_answers')).reason === 'not_signed_in');

section('settings');
const get = async (u) => (await rpc(u, 'companion_prefs_get')).prefs;
const set = (u, role, alerts) => rpc(u, 'companion_prefs_set', { p_role: role, p_alerts: alerts });
const wants = (u) => service('companion_wants', { p_user: u, p_kind: 'calls' });
check('a row saved without it means on', (await get(U.marsh)).alerts.calls === true && (await wants(U.marsh)) === true);
check('and other missing keys keep their meaning', (await get(U.marsh)).alerts.lap_beaten === false);
check('nothing saved means on', (await get(U.carl)) === null && (await wants(U.carl)) === true);
for (const role of ['driver', 'engineer', 'quiet', 'custom']) { await set(U.hale, role, {}); check(`on in ${role}`, (await get(U.hale)).alerts.calls === true && Object.keys((await get(U.hale)).alerts).length === 9); }
const eight = Object.fromEntries(['next_up', 'pit_window', 'fuel_off', 'damage_rain', 'result_ready', 'lap_beaten', 'new_setup', 'race_soon'].map((k) => [k, false]));
check('off is kept', (await set(U.hale, 'custom', { ...eight, calls: false })).ok && (await wants(U.hale)) === false);
check('an old phone saving its eight does not switch it back on', (await set(U.hale, 'driver', { ...eight, next_up: true })).ok && (await wants(U.hale)) === false && (await get(U.hale)).alerts.next_up === true);
check('a new phone can', (await set(U.hale, 'driver', { calls: true })).ok && (await wants(U.hale)) === true);
check('still strict', (await set(U.hale, 'custom', { calls: 1 })).reason === 'bad_alerts' && (await set(U.hale, 'custom', { x: true })).reason === 'bad_alerts');

section('a pit call reaches the phone');
let call = await send(U.marsh, 'pit_call', { inLaps: 3, jobs: ['swap', 'fuel', 'tyres'], note: 'Watch lap 9' }, U.carl, uuid(5));
let [b] = await box(U.carl);
check('in words', b?.title === 'Marsh: box in 3 laps' && b.body === 'Fuel, tyres, driver swap. Watch lap 9' && b.kind === 'calls', b);
check('carrying only what the buttons need', JSON.stringify(Object.keys(b.data).sort()) === '["act","id","kind","tag","to","until","url"]' && b.data.id === call.id && b.data.to === U.carl && b.data.act === 'pit_call', b.data);
check('at once, not on the next minute', (await wakes()) === 1 && (await one(`select headers->>'x-dispatch-key' = (select v from vault.secrets) from net.calls`)) === true);
await send(U.marsh, 'pit_call', { inLaps: 3, jobs: [] }, U.carl, uuid(5));
check('a retry rings once', (await box(U.carl)).length === 1);
let d = await due();
check('handed out with its phones', d.length === 1 && d[0].phones.length === 2 && d[0].phones.every((p) => p.buttons) && d[0].tokens.length === 2 && d[0].ttl_sec > 590, d);
await sent(d);
check('a stranger cannot answer, nor can the sender', (await ack(U.stranger, call.id, 'confirmed')).reason === 'not_found' && (await ack(U.marsh, call.id, 'confirmed')).reason === 'not_found');

section('the phone first, then the PC');
await sync(U.carl);
check('the phone confirms', (await ack(U.carl, call.id, 'confirmed')).ok);
check('the PC confirming too is fine, declining is told no', (await ack(U.carl, call.id, 'confirmed')).ok && (await ack(U.carl, call.id, 'declined')).reason === 'already_answered');
check('the PC is not offered it again', (await sync(U.carl)).commands.length === 0);
b = await box(U.marsh);
check('the sender hears once', b.length === 1 && b[0].title === 'Carl confirmed your pit call' && b[0].body === 'Box in 3 laps: fuel, tyres, driver swap.' && !b[0].data.act && !b[0].data.id, b);
let clears = await service('companion_push_clears');
check('the other phone is asked to drop it, once', clears.length === 1 && clears[0].id === call.id && clears[0].phones.length === 2 && (await service('companion_push_clears')).length === 0, clears);

section('the PC first, then the phone');
await reset();
call = await send(U.marsh, 'pit_call', { inLaps: 0, jobs: [] }, U.carl);
check('nothing to list still reads well', (await box(U.carl))[0].title === 'Marsh: box this lap' && (await box(U.carl))[0].body === 'Can you make it?');
await sync(U.carl);
check('shown on the PC leaves the alert alone', (await ack(U.carl, call.id, 'done')).ok && (await box(U.carl))[0].status === 'pending');
await ack(U.carl, call.id, 'declined');
check('answered before the alert left: it never goes', (await box(U.carl))[0].status === 'skipped' && (await due()).every((r) => r.title === "Carl can't make that pit call"));
check('and the phone is told', (await ack(U.carl, call.id, 'confirmed')).reason === 'already_answered');
await reset();
call = await send(U.marsh, 'pit_call', { inLaps: 0, jobs: [] }, U.carl);
d = await due();
await ack(U.carl, call.id, 'confirmed');
await service('companion_push_failed', { p_ids: d.map((r) => r.id), p_error: 'busy', p_permanent: false });
await db.exec(`update public.companion_push_outbox set not_before = now()`);
check('answered while the sender was struggling: not sent again', !(await due()).some((r) => r.data.id === call.id) && (await box(U.carl))[0].status === 'skipped', await box(U.carl));

section('too late');
await reset();
call = await send(U.marsh, 'pit_call', { inLaps: 5, jobs: [] }, U.carl);
await sent(await due());
const newer = await send(U.marsh, 'pit_call', { inLaps: 1, jobs: [] }, U.carl);
check('a replaced call says so', (await ack(U.carl, call.id, 'confirmed')).reason === 'superseded');
check('its alert is taken back, the new one takes its place', (await service('companion_push_clears')).map((c) => c.id).join() === call.id && new Set((await box(U.carl)).map((x) => x.data.tag)).size === 1);
await q(`update public.companion_commands set expires_at = now() - interval '1 second' where id=$1`, [newer.id]);
check('an expired call says so', (await ack(U.carl, newer.id, 'declined')).reason === 'expired');
check('nobody is told about either', (await box(U.marsh)).length === 0);

section('messages');
await reset();
let msg = await send(U.marsh, 'message', { text: 'Rain in ten' }, U.carl);
b = (await box(U.carl))[0];
check('who and what, with somebody to reply to', b.title === 'Marsh' && b.body === 'Rain in ten' && b.data.from === U.marsh && b.data.act === 'message', b);
await sync(U.carl); await ack(U.carl, msg.id, 'done');
check('got it, after the PC showed it', (await ack(U.carl, msg.id, 'confirmed')).ok && (await box(U.marsh)).length === 0);
const reply = await send(U.carl, 'message', { text: 'Thanks' }, U.marsh, uuid(6));
check('a reply is a message like any other', reply.ok && (await box(U.marsh))[0].title === 'Carl' && (await send(U.carl, 'message', { text: 'Thanks' }, U.marsh, uuid(6))).id === reply.id && (await box(U.marsh)).length === 1);
await reset();
await send(U.carl, 'message', { text: 'x' }); await send(U.carl, 'pit_call', { inLaps: 1, jobs: [] });
check('no alert for a call to myself', (await box()).length === 0 && (await wakes()) === 0);
call = await send(U.marsh, 'pit_call', { inLaps: 1, jobs: [] }, U.carl);
await q(`delete from public.team_members where user_id=$1`, [U.carl]);
check('after leaving the team: may answer what was asked, not write back', (await ack(U.carl, call.id, 'declined')).ok && (await send(U.carl, 'message', { text: 'hi' }, U.marsh)).reason === 'not_teammate' && (await send(U.marsh, 'message', { text: 'hi' }, U.carl)).reason === 'not_teammate');
await q(`insert into public.team_members values ($1, $2)`, [TEAM, U.carl]);
await reset();
await set(U.carl, 'custom', { calls: false });
call = await send(U.marsh, 'pit_call', { inLaps: 1, jobs: [] }, U.carl);
check('switched off: no alert, the call still goes', call.ok && (await box(U.carl)).length === 0 && (await sync(U.carl)).commands.length === 1);
await db.exec('delete from public.companion_prefs');
for (let i = 0; i < 45; i++) await q(`insert into public.companion_push_outbox (user_id, kind, event_key, title, body, data, expires_at) values ($1,'calls',$2,'t','b','{}', now() + interval '1 minute')`, [U.carl, `c${i}`]);
check("calls do not use up the day's other alerts", (await one(`select public.companion_enqueue($1,'pit_window','p','t','b','/team','5 minutes')`, [U.carl])) === true);
await reset();
await db.exec('alter table net.calls rename to gone');
check('a broken wake never costs the call', (await send(U.marsh, 'message', { text: 'x' }, U.carl)).ok && (await box(U.carl)).length === 1);
await db.exec('alter table net.gone rename to calls');

section('you are in next');
await reset();
const PT = uuid(700), EV = uuid(701), OTHER = uuid(702);
await q(`insert into planner.teams values ($1), ($2)`, [PT, OTHER]);
for (const n of ['carl', 'marsh', 'sam']) await q(`insert into planner.team_members values ($1,$2)`, [PT, U[n]]);
await q(`insert into planner.team_members values ($1,$2)`, [OTHER, U.stranger]);
await q(`insert into planner.events (id, team_id, name) values ($1,$2,'Spa 6 Hours')`, [EV, PT]);
const D = { marsh: uuid(711), sam: uuid(712), carl: uuid(713) };
for (const [n, id] of Object.entries(D)) await q(`insert into planner.event_drivers values ($1,$2,$3,$4)`, [id, EV, U[n], n[0].toUpperCase() + n.slice(1)]);
const S = [0, uuid(721), uuid(722), uuid(723), uuid(724)];
const plan = [null, ['marsh', 'on_track'], ['sam', 'planned'], ['carl', 'planned'], ['sam', 'planned']];
for (let i = 1; i <= 4; i++) await q(`insert into planner.stints (id, event_id, seq, driver_id, status, actual_start_at) values ($1,$2,$3,$4,$5, case when $5='on_track' then now() end)`, [S[i], EV, i, D[plan[i][0]], plan[i][1]]);
const notice = (user, kind, key) => q(`insert into planner.notifications (user_id, event_id, kind, title, body, url, dedupe_key) values ($1,$2,$3,'t','Marsh is in the car.','/',$4)`, [user, EV, kind, key]);
await notice(U.sam, 'next_up', `next_up:${S[1]}`); // names the stint before
d = await due();
check('the planner alert finds its stint', d.length === 1 && d[0].data.act === 'next' && d[0].data.id === S[2] && d[0].data.to === U.sam && d[0].data.url.split('?')[0] === '/team/stints', d);
check('it can be answered for the length of the stint before', Date.parse(d[0].data.until) - Date.now() > 58 * 60e3);
await sent(d);
await notice(U.sam, 'get_ready', `get_ready:${S[2]}`);
await q(`select public.companion_enqueue($1,'next_up',$2,'You''re in next','Marsh boxes in 2 laps.','/team/stints','6 minutes')`, [U.sam, `next_laps:${S[2]}`]);
await q(`select public.companion_enqueue($1,'next_up','next_laps:gone','t','b','/team/stints','6 minutes')`, [U.sam]);
await service('companion_alerts_scan'); // the cron's half
d = await due();
check('so do the other two, and one without a stint stays plain', d.length === 3 && d.filter((r) => r.data.id === S[2]).length === 2 && d.filter((r) => !r.data.act).length === 1, d.map((r) => r.data));
await sent(d);

check('strangers, teammates and later drivers are refused', (await next(U.stranger, S[2], 'ready')).reason === 'not_found' && (await next(U.marsh, S[2], 'ready')).reason === 'not_next' && (await next(U.carl, S[3], 'ready')).reason === 'not_next');
check('so is a made-up answer or stint', (await next(U.sam, S[2], 'maybe')).reason === 'bad_answer' && (await next(U.sam, uuid(1), 'ready')).reason === 'not_found');
check('and my own stint further down', (await next(U.sam, S[4], 'ready')).reason === 'not_next');
await q(`insert into public.driver_relay values ($1, '{}')`, [U.marsh]);
await db.exec('delete from net.calls');
check('the next driver is ready', (await next(U.sam, S[2], 'ready')).ok);
b = (await box()).filter((x) => x.event_key.startsWith('ready:'));
check('the team is told, but not Sam and not whoever is driving', b.length === 1 && b[0].title === 'Sam is ready' && b[0].body === 'Next in the car at Spa 6 Hours.' && (await box(U.carl)).length === 1 && (await wakes()) === 1, b);
let a = await answers(U.marsh);
check('the pit wall can show it', a.length === 1 && a[0].name === 'Sam' && a[0].answer === 'ready' && a[0].stint_id === S[2] && a[0].seq === 2, a);
check('strangers cannot', (await answers(U.stranger)).length === 0);
await next(U.sam, S[2], 'ready');
check('the same again is quiet', (await box(U.carl)).length === 1);
await next(U.sam, S[2], 'cannot');
b = await box(U.carl);
a = await answers(U.carl);
check('a second answer replaces the first', a.length === 1 && a[0].answer === 'cannot' && b.length === 2 && b[0].status === 'skipped' && b[1].title === "Sam can't make the next stint" && b[0].data.tag === b[1].data.tag, { a, b });
await next(U.sam, S[2], 'ready');
check('and a third is heard too', (await box(U.carl)).length === 3);
check("Sam's own alerts are taken down", (await service('companion_push_clears')).every((c) => c.id === S[2]));
for (let i = 0; i < 12; i++) await next(U.sam, S[2], i % 2 ? 'ready' : 'cannot');
check('ten changes at most', (await box(U.carl)).length === 10 && (await next(U.sam, S[2], (await answers(U.carl))[0].answer === 'ready' ? 'cannot' : 'ready')).reason === 'rate_limited');
await q(`update planner.stints set driver_id=$2 where id=$1`, [S[2], D.carl]);
check('given to somebody else: the old answer is gone and Sam cannot answer', (await answers(U.marsh)).length === 0 && (await next(U.sam, S[2], 'ready')).reason === 'not_next');
await q(`update public.companion_next_ready set changes = 1`);
check('the new driver answers for themselves', (await next(U.carl, S[2], 'ready')).ok && (await answers(U.marsh))[0].name === 'Carl');
await q(`update planner.stints set driver_id=$2 where id=$1`, [S[2], D.sam]);
await q(`delete from planner.team_members where user_id=$1`, [U.sam]);
check('somebody who left the team cannot answer or look', (await next(U.sam, S[2], 'ready')).reason === 'not_found' && (await answers(U.sam)).length === 0);
await q(`insert into planner.team_members values ($1,$2)`, [PT, U.sam]);
await next(U.sam, S[2], 'ready');
await q(`update planner.stints set status = case id when $1 then 'done' else 'on_track' end where id in ($1,$2)`, [S[1], S[2]]);
check('once the stint starts it is too late, and nothing is shown', (await next(U.sam, S[2], 'cannot')).reason === 'expired' && (await answers(U.marsh)).length === 0);
await q(`update planner.stints set status = case id when $1 then 'done' when $2 then 'on_track' else status end where event_id=$3`, [S[2], S[3], EV]);
check("Sam's next stint starts with no answer", (await answers(U.marsh)).length === 0 && (await next(U.sam, S[4], 'ready')).ok && (await answers(U.marsh))[0].seq === 4);
await q(`update planner.events set status='finished' where id=$1`, [EV]);
check('nor after the race', (await next(U.sam, S[4], 'cannot')).reason === 'expired' && (await answers(U.marsh)).length === 0);

section('companion-push');
{
  const dir = path.join(ROOT, 'supabase', 'functions', 'companion-push');
  const js = (f) => stripTypeScriptTypes(fs.readFileSync(path.join(dir, f), 'utf8'));
  const push = await import(`data:text/javascript,${encodeURIComponent(js('push.ts'))}`);
  const core = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(fs.readFileSync(path.join(ROOT, 'mobile/src/features/answers/core.ts'), 'utf8')))}`);
  let handler, posts = [];
  const client = { rpc: async (fn, args) => { try { return { data: await service(fn, args), error: null }; } catch (error) { return { data: null, error }; } } };
  const fakeFetch = async (url, init) => { const m = JSON.parse(init.body); posts.push(...m); return new Response(JSON.stringify({ data: m.map(() => ({ status: 'ok' })) })); };
  const names = ['chunk', 'clearsFor', 'messagesFor', 'outcomesOf', 'settle'];
  new Function('Deno', 'createClient', 'fetch', ...names, js('index.ts').replace(/^import .*$/gm, ''))(
    { env: { get: () => '' }, serve: (h) => { handler = h; } }, () => client, fakeFetch, ...names.map((n) => push[n]));
  const key = await one('select v from vault.secrets');
  const run = async () => { posts = []; return (await handler(new Request('http://x/', { method: 'POST', headers: { 'x-dispatch-key': key } }))).json(); };
  await reset(); await db.exec('delete from public.driver_relay; delete from planner.notifications');
  call = await send(U.marsh, 'pit_call', { inLaps: 2, jobs: ['fuel'] }, U.carl);
  msg = await send(U.marsh, 'message', { text: 'hi' }, U.sam);
  let r = await run();
  const to = (t, list = posts) => list.find((m) => m.to === `ExponentPushToken[${t}]`);
  check('three phones, two people', r.sent === 2 && posts.length === 3, { r, posts });
  check('iPhone: an ordinary push with its buttons', to('carl').title === 'Marsh: box in 2 laps' && to('carl').categoryId === core.CATEGORIES.pit_call.id && to('carl').priority === 'high' && to('carl').channelId === 'race', to('carl'));
  check('Android: nothing the system would draw itself', ['title', 'body', 'channelId', 'sound', 'tag', 'categoryId'].every((k) => !(k in to('carl2'))) && to('carl2').data.title === 'Marsh: box in 2 laps' && core.readAlert(to('carl2').data)?.id === call.id && to('carl2').priority === 'high', to('carl2'));
  check('the app reads what the database wrote', core.readAlert(to('carl').data)?.until > Date.now() && core.readAlert(to('sam').data)?.from === U.marsh);
  check('and the three categories agree', ['pit_call', 'message', 'next'].every((act) => push.messagesFor([{ id: 1, kind: 'calls', title: 't', body: 'b', ttl_sec: 1, data: { act }, tokens: ['x'], phones: [{ token: 'x', platform: 'ios', buttons: true }] }])[0].message.categoryId === core.CATEGORIES[act].id));
  await ack(U.carl, call.id, 'confirmed'); await ack(U.sam, msg.id, 'confirmed');
  r = await run();
  const silent = posts.filter((m) => m.data.kind === 'calls_clear');
  check('answered: a silent push to the phones that understand it', r.sent === 1 && silent.length === 2 && silent.every((m) => m.contentAvailable && !m.title && m.priority === 'normal' && m.data.id === call.id), posts);
  await run();
  check('and then nothing', posts.length === 0, posts);
}

section('clean-up');
await q(`delete from auth.users where id=$1`, [U.sam]);
check('deleting the account takes the answers too', (await one(`select count(*)::int from public.companion_next_ready where user_id=$1`, [U.sam])) === 0);

console.log(`\ntest-answers-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
