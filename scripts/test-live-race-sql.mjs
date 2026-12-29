/**
 * test-live-race-sql.mjs — migration 0058 and the live-push sender, run for real
 * against an in-process Postgres (PGlite). Never touches the cloud.
 *
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-live-race-sql.mjs
 *
 * Without PGLITE_PATH it says so and passes. The tables it reads are stubbed as
 * in test-companion-sql.mjs. The phone's own card.ts is imported, so the words
 * in a push and the words the app draws are checked against each other.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) {
  console.log('SKIPPED test-live-race-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.');
  process.exit(0);
}
const load = (...p) => import(pathToFileURL(path.join(ROOT, ...p)).href);
const { PGlite } = await import(pathToFileURL(path.join(lib, 'dist', 'index.js')).href);
const { CARD_NAME, cardOf, quietCard, readPush } = await load('mobile', 'src', 'features', 'lockscreen', 'card.ts');
const { demoPayload } = await load('mobile', 'src', 'features', 'team', 'demo.ts');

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
create table cron.job (jobid bigserial, jobname text primary key, schedule text, command text);
create table cron.job_run_details (jobid bigint, start_time timestamptz);
create function cron.schedule(a text, b text, c text) returns bigint language sql as
  $$ insert into cron.job (jobname, schedule, command) values (a,b,c) on conflict (jobname) do update set schedule=b, command=c; select 1::bigint $$;
create schema net;
create table net.calls (url text, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
  returns bigint language sql as $$ insert into net.calls values (url, headers); select 1::bigint $$;
create schema vault;
create table vault.secrets (name text primary key, v text);
create view vault.decrypted_secrets as select name, v as decrypted_secret from vault.secrets;
create function vault.create_secret(a text, b text) returns void language sql as $$ insert into vault.secrets values (b, a) $$;
create table public.public_drivers (id uuid primary key, display_name text);
create table public.teams (id uuid primary key, name text);
create table public.team_members (team_id uuid not null references public.teams(id) on delete cascade, user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member', primary key (team_id, user_id));
create table public.team_relay (team_id uuid not null, user_id uuid not null, payload jsonb not null, map_shape jsonb, history jsonb,
  published_at timestamptz not null default now(), primary key (team_id, user_id));
create table public.driver_relay (user_id uuid primary key, payload jsonb not null, map_shape jsonb, history jsonb, published_at timestamptz not null default now());
create table public.notification_events (id bigserial primary key);
create table public.setups (id uuid primary key, owner_id uuid, is_public boolean);
create table public.event_results (event_key text primary key, source text, event_type text, name text, track text, started_at timestamptz, classification jsonb, created_at timestamptz, sim text);
create table public.event_participants (event_key text, user_id uuid, driver_name text, created_at timestamptz);
create table public.stub_unpaid (id uuid primary key);
create function public.entitlement_status() returns json language sql stable security definer set search_path = 'public' as
  $$ select json_build_object('entitled', auth.uid() is not null and not exists (select 1 from public.stub_unpaid where id = auth.uid())) $$;
`);
const migration = (f) => fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', f), 'utf8');
await db.exec(migration('0055_companion.sql'));
await db.exec(migration('0057_companion_push_key.sql'));

const U = Object.fromEntries(['carl', 'marsh', 'novak', 'stranger', 'unpaid'].map((n, i) => [n, `00000000-0000-4000-8000-00000000000${i + 1}`]));
const uuid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEAM = uuid(900);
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
const service = (fn, args) => rpc(null, fn, args, 'service_role');
async function refused(fn) { try { await fn(); return false; } catch (e) { return /permission denied/.test(e.message); } }
for (const [n, id] of Object.entries(U)) {
  await q('insert into auth.users values ($1)', [id]);
  await q('insert into public.public_drivers values ($1, $2)', [id, n[0].toUpperCase() + n.slice(1)]);
}
await q('insert into public.stub_unpaid values ($1)', [U.unpaid]);
await q(`insert into public.teams values ($1, 'Apex')`, [TEAM]);
for (const n of ['carl', 'marsh', 'novak', 'unpaid']) await q('insert into public.team_members (team_id, user_id) values ($1, $2)', [TEAM, U[n]]);

section('migration and access');
const SQL = migration('0058_live_race.sql');
await db.exec(SQL);
await db.exec(SQL);
check('applies twice; two cron jobs, the pass every 15 s', JSON.stringify(await q(`select jobname, schedule from cron.job where jobname like 'apex-live%' order by 1`))
  === JSON.stringify([{ jobname: 'apex-live-race', schedule: '15 seconds' }, { jobname: 'apex-live-race-prune', schedule: '25 */4 * * *' }]));
const fns = await q(`select p.proname::text n, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.proconfig::text cfg
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'live_race_%'`);
check('anon can execute none of them', fns.length > 10 && fns.every((f) => !f.anon));
check('signed-in users get three', fns.filter((f) => f.auth).map((f) => f.n).sort().join() === 'live_race_refresh,live_race_start,live_race_stop', fns.filter((f) => f.auth));
check('every function pins search_path', fns.every((f) => /search_path=/.test(f.cfg ?? '')));
check('no direct access to followers', !(await one(`select has_table_privilege('authenticated', 'public.live_race_followers', 'select,insert,update,delete')`)));
check('a user cannot claim cards', await refused(() => rpc(U.carl, 'live_race_due')));

section('the card says what the app says');
const sqlCard = (p, name = 'Marsh', seen = 1_800_000_000, age = 3) => one('select public.live_race_card($1::text::jsonb, $2, $3, $4)', [JSON.stringify(p), name, seen, age]);
const canon = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))));
/** The relay stores JSON, so the app reads exactly what this gives. */
const wire = (p) => JSON.parse(JSON.stringify(p));
async function agree(name, p, seen, age) {
  const w = wire(p), app = canon(cardOf(w, 'Marsh', seen ?? 1_800_000_000, age ?? 3)), sql = canon(await sqlCard(w, 'Marsh', seen, age));
  if (app !== sql) check(`${name}: app and database agree`, false, { app, sql });
  return app === sql;
}
const base = () => wire(demoPayload(Date.now()));
const edit = (f) => { const p = base(); f(p); return p; };
const CASES = {
  demo: base(), empty: {}, 'nulls everywhere': { session: null, car: null, standings: null, fuel: null },
  'all unknown': edit((p) => { p.session.timeRemainingSec = -1; p.session.lapsRemaining = -1; p.car.classPosition = -1; p.car.position = -1; p.car.lap.last = -1; p.car.driverName = ''; p.car.carNumber = ''; for (const k in p.fuel) p.fuel[k] = -1; p.standings = []; }),
  'lap race': edit((p) => { p.session.timeRemainingSec = -1; p.session.lapsRemaining = 1; }),
  'last minute': edit((p) => { p.session.timeRemainingSec = 41.7; }), 'clock at nought': edit((p) => { p.session.timeRemainingSec = 0; }),
  'in the pits': edit((p) => { p.car.inPit = true; }), 'pit phase only': edit((p) => { p.car.pit.phase = 'entry'; }),
  flag: edit((p) => { p.session.phase = 'checkered'; }), finished: edit((p) => { p.session.phase = 'checkered'; p.car.finished = true; }),
  'practice at the flag': edit((p) => { p.session.type = 'practice'; p.session.phase = 'checkered'; p.car.finished = true; }),
  'box now': edit((p) => { p.fuel.pitThisLap = true; }), 'no fuel use': edit((p) => { p.fuel.fuelUseOff = true; p.fuel.virtualEnergyPct = -1; }),
  'fuel only': edit((p) => { delete p.fuel.virtualEnergyPct; }), 'worked out from use': edit((p) => { p.fuel.virtualEnergyLapsRemaining = -1; p.fuel.lapsRemaining = -1; }),
  'one lap': edit((p) => { p.fuel.virtualEnergyLapsRemaining = 1.02; }), 'to the flag': edit((p) => { p.fuel.lapsToFinish = 2; p.fuel.virtualEnergyLapsRemaining = 9.95; p.fuel.lapsRemaining = 11; }),
  'odd names': edit((p) => { p.car.driverName = '  Jos\u00e9\n\tVan der  Berg '; p.car.carNumber = '46 "x"y'; p.session.track = 'x'.repeat(80); p.car.carClass = 'LMP2\u0007 ELMS'; }),
  'no name': edit((p) => { p.car.driverName = '   '; }), 'teammate at the wheel': edit((p) => { p.standings.forEach((r) => { delete r.isPlayer; }); p.standings[4].teammateDriving = true; }),
  leading: edit((p) => { p.standings[3].retired = true; p.standings[4].retired = true; p.standings[5].retired = true; }), 'alone in class': edit((p) => { p.standings = [p.standings[6]]; }),
  'ties': edit((p) => { p.standings[6].gapToClassLeaderSec = 10; p.standings[5].gapToClassLeaderSec = 9.75; p.standings[7].gapToClassLeaderSec = 10.25; p.fuel.virtualEnergyLapsRemaining = 3.25; }),
  'a lap down': edit((p) => { p.standings[5].lapsCompleted += 2; }), 'lapped by the leader': edit((p) => { p.standings[6].classLapsBehindExact = 1; }),
  'no pace': edit((p) => { p.standings.forEach((r) => { r.gapToClassLeaderSec = -1; r.avg5Sec = -1; r.bestLapSec = 0; }); }), 'short lap': edit((p) => { p.car.lap.last = 48.1234; }), 'exact minute': edit((p) => { p.car.lap.last = 59.9996; }),
};
let agreed = 0;
for (const [name, p] of Object.entries(CASES)) agreed += await agree(name, p);
check(`${Object.keys(CASES).length} written cases`, agreed === Object.keys(CASES).length, agreed);
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const num = (max, dp) => (rnd() < 0.12 ? -1 : rnd() < 0.05 ? null : rnd() < 0.05 ? 0 : Number((rnd() * max).toFixed(dp ?? Math.floor(rnd() * 5))));
  const bool = (p) => (rnd() < p ? true : rnd() < 0.5 ? false : undefined);
  const N = 600;
  let ok = 0;
  for (let i = 0; i < N; i++) {
    const me = Math.floor(rnd() * 8);
    ok += await agree(`random ${i}`, {
      session: { type: rnd() < 0.7 ? 'race' : 'qualifying', phase: rnd() < 0.1 ? 'checkered' : 'green', track: 'Spa', timeRemainingSec: num(20000), lapsRemaining: num(80, 0) },
      car: { driverName: 'Ann Lee', carNumber: String(me), carClass: 'GT3', classPosition: num(9, 0), position: num(30, 0), inPit: bool(0.1), finished: bool(0.05), pit: rnd() < 0.2 ? null : { phase: 'none' }, lap: { last: num(200) } },
      fuel: { virtualEnergyPct: num(100), virtualEnergyPerLapPct: num(5), virtualEnergyLapsRemaining: num(30), levelLiters: num(100), perLapAvgLiters: num(5), lapsRemaining: num(30), lapsToFinish: num(60), pitThisLap: bool(0.1), fuelUseOff: bool(0.1) },
      standings: Array.from({ length: 8 }, (_, k) => ({ slotId: k, isPlayer: k === me || undefined, position: num(30, 0), classPosition: num(9, 0), carNumber: String(k), carClass: rnd() < 0.8 ? 'GT3' : 'LMP2', retired: bool(0.1),
        lapsCompleted: num(3, 0), lapFraction: num(1), avg5Sec: num(150), bestLapSec: num(150), gapToClassLeaderSec: num(120), classLapsBehindExact: rnd() < 0.15 ? num(3) : 0 })),
    }, 1_800_000_000 + i, Math.floor(rnd() * 46));
  }
  check(`${N} random cars`, ok === N, ok);
}
check('gone quiet reads the same', canon(await one('select public.live_race_quiet($1::text::jsonb)', [JSON.stringify(cardOf(base(), 'x', 9, 0))])) === canon(quietCard(cardOf(base(), 'x', 9, 0))));

section('following');
const hex = (n) => String(n).padStart(2, '0').repeat(40);
const expo = (n) => `ExponentPushToken[${n}]`;
const start = (u, o = {}) => rpc(u, 'live_race_start', { p_platform: o.platform ?? 'ios', p_token: o.token ?? hex(1), p_team: o.team === undefined ? TEAM : o.team, p_driver: o.driver ?? null, p_sandbox: false });
const row = (id) => q('select * from public.live_race_followers where id = $1', [id]).then((r) => r[0]);
const wipe = () => db.exec('delete from public.live_race_followers; delete from public.team_relay; delete from public.driver_relay; delete from net.calls');
check('needs a user', (await start(null)).reason === 'not_signed_in');
check('needs a membership', (await start(U.unpaid)).reason === 'not_entitled');
check('needs the team', (await start(U.stranger)).reason === 'not_teammate');
check('nobody else by name', (await start(U.carl, { team: null, driver: U.marsh })).reason === 'not_teammate' && (await start(U.carl, { driver: U.stranger })).reason === 'not_teammate');
check('junk refused', (await start(U.carl, { token: 'http://x' })).reason === 'bad_token' && (await start(U.carl, { platform: 'web' })).reason === 'bad_platform');
check('an Android phone must be mine', (await start(U.carl, { platform: 'android', token: expo('marsh') })).reason === 'no_device');
await rpc(U.carl, 'companion_device_register', { p_token: expo('carl'), p_platform: 'android', p_app_version: '1' });
const droid = await start(U.carl, { platform: 'android', token: expo('carl') });
const apple = await start(U.carl);
check('8 hours on an iPhone, 12 on Android', Math.round((Date.parse(apple.expires_at) - Date.now()) / 36e5) === 8 && Math.round((Date.parse(droid.expires_at) - Date.now()) / 36e5) === 12);
const again = await start(U.carl);
check('the same card started twice is one card', (await row(apple.id)).ended_why === 'replaced' && (await row(again.id)).ended_at === null);
check('ended rows forget the phone', (await row(apple.id)).token === null);
check('a new token is taken', (await rpc(U.carl, 'live_race_refresh', { p_id: again.id, p_token: hex(2) })).ok && (await row(again.id)).token === hex(2));
check('nobody else can touch it', (await rpc(U.marsh, 'live_race_refresh', { p_id: again.id, p_token: hex(3) })).reason === 'ended' && (await rpc(U.marsh, 'live_race_stop', { p_id: again.id })).ok && (await row(again.id)).ended_at === null);
await rpc(U.carl, 'live_race_stop', { p_id: again.id });
check('stopped by its owner', (await row(again.id)).ended_why === 'stopped' && (await rpc(U.carl, 'live_race_refresh', { p_id: again.id })).reason === 'ended');
await wipe();
for (let i = 1; i <= 7; i++) await start(U.carl, { token: hex(i) });
check('five cards at most, the newest kept', (await q(`select token from public.live_race_followers where ended_at is null`)).length === 5 && (await one(`select count(*)::int from public.live_race_followers where ended_at is null and token = $1`, [hex(7)])) === 1);
await q(`insert into public.live_race_followers (user_id, platform, expires_at, ended_at) select $1, 'ios', now(), now() from generate_series(1, 25)`, [U.carl]);
check('thirty starts an hour', (await start(U.carl, { token: hex(20) })).reason === 'rate_limited');

section('when a card is sent');
const relay = (u, p, ago = 1, team = TEAM) => q(`insert into public.team_relay (team_id, user_id, payload, published_at) values ($1,$2,$3::text::jsonb, now() - make_interval(secs => $4))
  on conflict (team_id, user_id) do update set payload = excluded.payload, published_at = excluded.published_at`, [team, u, JSON.stringify(p), ago]);
const scan = () => one('select public.live_race_scan()');
const due = () => service('live_race_due', { p_limit: 50 });
const sent = (results) => service('live_race_sent', { p_results: JSON.stringify(results) });
const back = (id, secs) => q('update public.live_race_followers set last_sent_at = last_sent_at - make_interval(secs => $2) where id = $1', [id, secs]);
/** One pass, delivered. Returns what went out. */
async function tick() { await scan(); const d = await due(); await sent(d.map((x) => ({ id: x.id, status: 'ok' }))); return d; }
await wipe();
let f = await start(U.carl);
check('no car yet, nothing to say', (await tick()).length === 0);
await relay(U.marsh, base());
let d = await tick();
check('the first card, quietly', d.length === 1 && d[0].high === false && d[0].end === null && d[0].card.pos === 'P4' && d[0].token === hex(1), d);
check('the same picture is not sent again', (await tick()).length === 0);
const p2 = base(); p2.standings[6].gapToClassLeaderSec += 1; p2.car.lap.last = 140.1;
await relay(U.marsh, p2);
check('a gap waits its turn', (await tick()).length === 0);
await back(f.id, 26);
d = await tick();
check('and goes at low priority', d.length === 1 && !d[0].high && d[0].card.last === '2:20.100', d);
const p3 = edit((p) => { p.car.classPosition = 3; });
await relay(U.marsh, p3);
d = await tick();
check('a place gained goes now', d.length === 1 && d[0].high && d[0].card.pos === 'P3', d);
await relay(U.marsh, edit((p) => { p.car.classPosition = 3; p.fuel.pitThisLap = true; }));
check('so does the box call', (await tick())[0]?.card.call === 'Box this lap');
await relay(U.marsh, p3, 100);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }));
d = await tick();
check('and a driver change', d[0]?.high && d[0].card.who === 'Novak in #46', d);
await scan(); await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; })); await tick();
await back(f.id, 200);
d = await tick();
check('a good card is refreshed every two minutes', d.length === 1 && !d[0].high, d);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }), 50);
d = await tick();
check('gone quiet is said once', d.length === 1 && d[0].high && d[0].card.live === false && d[0].card.pos === 'P4' && d[0].card.left === '–', d);
await back(f.id, 500);
check('and not repeated', (await tick()).length === 0);
await db.exec('delete from public.team_relay');
check('nor when the row has gone', (await tick()).length === 0);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }));
check('back on the air is news', (await tick())[0]?.card.live === true);

section('who is on the card');
await wipe();
f = await start(U.carl);
await relay(U.marsh, edit((p) => { p.car.tyres = null; p.car.driverName = 'Watcher'; }), 0);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }), 4);
check('the car being driven beats a fresher PC that only watches', (await tick())[0]?.card.who === 'Novak in #46');
await relay(U.marsh, edit((p) => { p.car.driverName = 'Marsh'; }), 0);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }), 4);
check('two out at once: it stays put', (await tick()).length === 0);
await wipe();
f = await start(U.carl, { driver: U.novak });
await relay(U.marsh, edit((p) => { p.car.driverName = 'Marsh'; }), 0);
await relay(U.novak, edit((p) => { p.car.driverName = 'Novak'; }), 9);
check('a driver picked by hand', (await tick())[0]?.card.who === 'Novak in #46');
await wipe();
await start(U.carl, { team: null });
await q('insert into public.driver_relay (user_id, payload) values ($1, $2::text::jsonb), ($3, $4::text::jsonb)', [U.carl, JSON.stringify(base()), U.marsh, JSON.stringify(edit((p) => { p.car.classPosition = 1; }))]);
check('my own car is mine alone', (await tick())[0]?.card.pos === 'P4');
await wipe();
await start(U.carl);
await relay(U.stranger, base(), 0);
check('a row from somebody who has left the team is not shown', (await tick()).length === 0);

section('the end');
await wipe();
f = await start(U.carl);
await relay(U.marsh, base()); await tick();
await relay(U.marsh, edit((p) => { p.session.phase = 'checkered'; p.car.finished = true; }));
d = await tick();
check('finished: one last card', d[0]?.end === 'finished' && d[0].card.call === 'Finished' && d[0].high && (await row(f.id)).ended_why === 'finished', d);
check('then nothing', (await tick()).length === 0);
await wipe();
f = await start(U.carl);
await relay(U.marsh, edit((p) => { p.session.phase = 'checkered'; }));
check('the flag alone is not our finish', (await tick())[0]?.end === null);
await q(`update public.live_race_followers set flag_at = now() - interval '6 minutes'`);
d = await tick();
check('until it has been out five minutes', d[0]?.end === 'finished' && d[0].card.call === 'Finished', d);
await wipe();
f = await start(U.carl);
await relay(U.marsh, base()); await tick();
await q('delete from public.team_members where user_id = $1', [U.carl]);
await relay(U.marsh, edit((p) => { p.car.classPosition = 1; }));
d = await tick();
check('out of the team: ended, with nothing new on it', d[0]?.end === 'not_member' && d[0].card.pos === 'P4' && (await row(f.id)).ended_why === 'not_member', d);
await q('insert into public.team_members (team_id, user_id) values ($1, $2)', [TEAM, U.carl]);
await wipe();
f = await start(U.carl);
await q(`update public.live_race_followers set heard_at = now() - interval '16 minutes'`);
check('fifteen minutes of silence', (await tick())[0]?.end === 'no_signal');
f = await start(U.carl);
await relay(U.marsh, base());
await q(`update public.live_race_followers set expires_at = now() where id = $1`, [f.id]);
check('time is up', (await tick())[0]?.end === 'expired');
await wipe();
await relay(U.marsh, { session: { type: 'race' }, car: { lap: { last: 1e300 }, classPosition: 1e300, tyres: { frontLeft: { wear: 1 } } }, fuel: { levelLiters: 1e300, perLapAvgLiters: 1e-300, lapsRemaining: -1 } });
await start(U.carl);
await start(U.marsh, { team: null, token: hex(9) });
await q('insert into public.driver_relay (user_id, payload) values ($1, $2::text::jsonb)', [U.marsh, JSON.stringify(base())]);
check('one mad payload costs nobody else their card', (await tick()).length >= 1);

section('waking the sender');
const poke = () => one('select public.live_race_poke()');
const calls = () => one('select count(*)::int from net.calls');
await wipe();
check('nobody following: no work, no call', (await poke()) === false && (await calls()) === 0);
await start(U.carl);
check('nothing to say: no call', (await poke()) === false && (await calls()) === 0);
await relay(U.marsh, base());
check('a card to send: one call, with the key', (await poke()) === true && (await calls()) === 1 && (await one(`select headers->>'x-dispatch-key' = (select v from vault.secrets) from net.calls`)) === true && /live-push$/.test(await one('select url from net.calls')));
d = await due();
check('claimed once', d.length === 1 && (await due()).length === 0 && (await poke()) === false);
await q(`update public.live_race_followers set out_at = now() - interval '61 seconds'`);
check('a sender that died is made good', (await poke()) === true && (await due()).length === 1);

section('live-push');
{
  const dir = path.join(ROOT, 'supabase', 'functions', 'live-push');
  const js = (n) => stripTypeScriptTypes(fs.readFileSync(path.join(dir, n), 'utf8'));
  const push = await import(`data:text/javascript,${encodeURIComponent(js('push.ts'))}`);
  const src = js('index.ts').replace(/^import [\s\S]*?from .*$/gm, '');
  const names = ['apnsHost', 'apnsOutcome', 'apnsRequest', 'chunk', 'expoMessage', 'expoOutcomes', 'jwtCache', 'signJwt', 'wrongService'];
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const SECRETS = { APNS_KEY_ID: 'ABC123DEFG', APNS_TEAM_ID: 'TEAM123456', APNS_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }).replace(/\n/g, '\\n') };
  const KEY = await one('select v from vault.secrets');
  let posts = [], reply;
  const client = { rpc: async (fn, args) => {
    try { return { data: await service(fn, fn === 'live_race_sent' ? { p_results: JSON.stringify(args.p_results) } : args), error: null }; } catch (error) { return { data: null, error }; }
  } };
  const boot = (env) => {
    let handler;
    new Function('Deno', 'createClient', 'fetch', 'console', ...names, src)(
      { env: { get: (k) => env[k] }, serve: (h) => { handler = h; } }, () => client,
      async (url, init) => { posts.push({ url, headers: init.headers, body: JSON.parse(init.body) }); return reply(url); }, { warn() {}, error() {} }, ...names.map((n) => push[n]));
    return async (key = KEY, method = 'POST') => {
      posts = [];
      const r = await handler(new Request('http://x/', { method, headers: { 'x-dispatch-key': key } }));
      return { status: r.status, body: await r.json() };
    };
  };
  const apns = (status, reason) => new Response(reason ? JSON.stringify({ reason }) : null, { status });
  const ready = async (o) => { await wipe(); const x = await start(U.carl, o); await relay(U.marsh, base()); await scan(); return x.id; };
  const bare = boot({}), run = boot(SECRETS);

  check('the phone and the server name the layout alike', push.CARD_NAME === CARD_NAME);
  check('wrong key and wrong method refused', (await run('nope')).status === 403 && (await run('0'.repeat(64))).status === 403 && (await run(KEY, 'GET')).status === 405);

  let id = await ready();
  let r = await bare();
  check('no Apple key: nothing sent, and it says so', r.status === 200 && posts.length === 0 && /APNS_KEY_ID/.test(r.body.ios) && (await row(id)).note === 'not_set_up', r);
  check('the app is told', (await rpc(U.carl, 'live_race_refresh', { p_id: id })).paused === true);
  await relay(U.marsh, p3);
  check('and it is not asked again for ten minutes', (await poke()) === false);
  await q(`update public.live_race_followers set hold_until = now()`);
  check('then tries again', (await poke()) === true);

  reply = () => apns(200);
  r = await run();
  const a = posts[0], aps = a.body.aps, [h, c, sig] = a.headers.authorization.replace('bearer ', '').split('.');
  check('Apple is asked properly', r.body.sent === 1 && a.url === `https://api.push.apple.com/3/device/${hex(1)}` && a.headers['apns-topic'] === 'uk.co.apexandchillracing.aio.push-type.liveactivity' && a.headers['apns-push-type'] === 'liveactivity' && a.headers['apns-priority'] === '5', a);
  check('in the shape expo-widgets decodes', aps.event === 'update' && aps['content-state'].name === 'ApexRace' && Object.keys(aps['content-state']).length === 2 && JSON.parse(aps['content-state'].props).pos === 'P3' && aps['stale-date'] - aps.timestamp === 300, aps);
  check('well inside 4 KB', JSON.stringify(a.body).length < 1500, JSON.stringify(a.body).length);
  check('signed so Apple can check it', crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')) && JSON.parse(Buffer.from(h, 'base64url')).kid === 'ABC123DEFG' && JSON.parse(Buffer.from(c, 'base64url')).iss === 'TEAM123456');
  check('working again, the app is told', (await rpc(U.carl, 'live_race_refresh', { p_id: id })).paused === false);
  const first = a.headers.authorization;
  await relay(U.marsh, edit((p) => { p.car.classPosition = 2; })); await scan(); await run();
  check('a place gained is urgent, on the same sign-in', posts[0].headers['apns-priority'] === '10' && posts[0].headers.authorization === first);

  id = await ready();
  reply = (url) => (url.includes('sandbox') ? apns(200) : apns(400, 'BadDeviceToken'));
  r = await run();
  check("a development build is found on Apple's other service, and remembered", r.body.sent === 1 && posts.length === 2 && (await row(id)).sandbox === true, r);
  id = await ready(); reply = () => apns(400, 'BadDeviceToken'); r = await run();
  check('unknown to both: forgotten', r.body.dropped === 1 && (await row(id)).ended_why === 'phone_gone');
  id = await ready(); reply = (url) => (url.includes('sandbox') ? apns(400, 'BadDeviceToken') : apns(403, 'BadEnvironmentKeyIdInToken')); await run();
  check('a key for the wrong service does not lose the phone', (await row(id)).ended_at === null && /BadEnvironment/.test((await row(id)).note));
  id = await ready(); reply = () => apns(410, 'Unregistered'); await run();
  check('swiped away: forgotten', (await row(id)).ended_why === 'phone_gone');
  for (const [name, f2] of [['busy', () => apns(429, 'TooManyRequests')], ['down', () => apns(503)], ['no network', () => { throw new Error('offline'); }], ['bad key', () => apns(403, 'InvalidProviderToken')]]) {
    id = await ready(); reply = f2; r = await run();
    const x = await row(id);
    check(`${name}: later, with a fresh card`, r.body.later === 1 && x.ended_at === null && x.last_card === null && x.out_card === null && new Date(x.hold_until) > new Date(), x);
  }
  id = await ready({ platform: 'android', token: expo('carl') });
  reply = () => new Response(JSON.stringify({ data: [{ status: 'ok' }] }));
  r = await run();
  const m = posts[0].body[0], got = readPush(JSON.stringify(m.data));
  check('Android: silent, and the phone understands it', r.body.sent === 1 && m.to === expo('carl') && !('title' in m) && !('body' in m) && !('channelId' in m) && got?.id === id && got.card.pos === 'P4' && got.end === null, m);
  id = await ready({ platform: 'android', token: expo('carl') });
  reply = () => new Response(JSON.stringify({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] })); await run();
  check('Android uninstalled: forgotten', (await row(id)).ended_why === 'phone_gone');
  id = await ready(); await q('delete from public.team_members where user_id = $1', [U.carl]); await scan(); reply = () => apns(200); await run();
  check('a card no longer allowed is taken down at once', posts[0].body.aps.event === 'end' && posts[0].body.aps['dismissal-date'] < posts[0].body.aps.timestamp, posts[0].body);
  await q('insert into public.team_members (team_id, user_id) values ($1, $2)', [TEAM, U.carl]);
}

section('clean-up');
await wipe();
await start(U.carl);
await q(`insert into public.live_race_followers (user_id, platform, expires_at, ended_at) values ($1, 'ios', now(), now() - interval '3 days')`, [U.carl]);
await q(`insert into cron.job_run_details select jobid, now() - interval '7 hours' from cron.job union all select jobid, now() from cron.job`);
const others = await one(`select count(*)::int from cron.job where jobname <> 'apex-live-race'`);
await service('live_race_prune');
check('ended rows go after two days', (await one('select count(*)::int from public.live_race_followers')) === 1);
check("only this job's old log lines go", (await one('select count(*)::int from cron.job_run_details')) === others * 2 + 1);
await q('delete from auth.users where id = $1', [U.carl]);
check('deleting the account takes it all', (await one('select count(*)::int from public.live_race_followers')) === 0);

console.log(`\ntest-live-race-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
