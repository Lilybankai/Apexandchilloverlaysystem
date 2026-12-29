/**
 * test-guest-sql.mjs — migration 0060 (guest links), run for real against an
 * in-process Postgres (PGlite). Never touches the cloud.
 *
 *   npm i @electric-sql/pglite            (in any folder outside the repo)
 *   PGLITE_PATH=<folder>/node_modules/@electric-sql/pglite node scripts/test-guest-sql.mjs
 *
 * Without PGLITE_PATH it says so and passes. What matters most here: a payload
 * stuffed with every private thing we could think of, and proof none comes out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lib = process.env.PGLITE_PATH;
if (!lib || !fs.existsSync(path.join(lib, 'dist', 'index.js'))) {
  console.log('SKIPPED test-guest-sql: set PGLITE_PATH to an installed @electric-sql/pglite to run it.');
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
// The one helper 0060 borrows, taken from the file it lives in.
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

const uid = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [CARL, MARSH, UNPAID, HALE] = [1, 2, 3, 4].map(uid);
const TEAM = '10000000-0000-4000-8000-000000000900';
for (const [id, name] of [[CARL, 'Carl'], [MARSH, 'Marsh'], [UNPAID, 'Broke'], [HALE, 'Hale']]) {
  await q('insert into auth.users values ($1)', [id]);
  await q('insert into public.public_drivers values ($1,$2)', [id, name]);
}
await q('insert into public.stub_unpaid values ($1)', [UNPAID]);
for (const u of [CARL, MARSH]) await q('insert into public.team_members values ($1,$2)', [TEAM, u]);

/** Every value that must never be seen carries this word, wherever it is put. */
const S = 'SECRET';
const secretNum = 777.777;
const tyre = { wear: 0.61, tempC: secretNum, compound: S, pressureKpa: secretNum };
const row = (slotId, classPosition, o = {}) => ({
  slotId, position: classPosition + 3, classPosition, driverName: `${S} rival ${slotId}`, carNumber: `${S}${slotId}`, carClass: 'LMGT3',
  lapsCompleted: 83, lapFraction: 0.5 - classPosition / 100, lastLapSec: 139, bestLapSec: 138, avg5Sec: 140, gapToClassLeaderSec: (classPosition - 1) * 5,
  classLapsBehindExact: 0, pitStops: 2, virtualEnergy: secretNum, tyreCompound: S, penaltyKind: S, isPlayer: false, user_id: S, email: `${S}@x`, ...o,
});
const payload = (o = {}) => ({
  v: 1, at: 1, source: S, secretTop: S, user_id: S, team_id: S, email: `${S}@example.com`, historyRevision: secretNum, history: { cars: [{ name: S }] },
  session: { type: 'race', phase: 'green', track: 'Spa-Francorchamps', trackConfig: S, timeRemainingSec: 9952.4, totalLaps: 0, lapsRemaining: -1, serverName: S, sessionId: S, secret: S, ...o.session },
  car: {
    driverName: `${S} sim name`, carNumber: '46', carClass: 'LMGT3', position: 7, classPosition: 4, speedKph: secretNum, rpm: secretNum, gear: 4,
    lap: { current: 12, last: 139.4, best: 138.6, delta: secretNum, secret: S }, lapsCompleted: 83, inPit: false, pitStops: 2, pit: { phase: S, plannedSec: secretNum },
    damage: { worst: secretNum, repairSeconds: secretNum }, tyres: { frontLeft: tyre, frontRight: tyre, rearLeft: tyre, rearRight: tyre }, hybrid: { chargeFraction: secretNum },
    setup: { name: S, changes: [{ label: S, from: S, to: S }], key: [{ label: S, value: S }], fp: S }, finished: false, team: S, ...o.car,
  },
  standings: o.standings ?? [row(5, 1), row(3, 3, { gapToClassLeaderSec: 13.6 }), row(9, 2), row(7, 4, { isPlayer: true, gapToClassLeaderSec: 17.4 }),
    row(8, 5, { retired: true }), row(2, 6, { gapToClassLeaderSec: 28.6 }), row(1, 1, { carClass: S })],
  trackMap: { key: `${S}-spa`, revision: 1, ready: true, sectors: [0.3], cars: [
    { slotId: 9, x: 10.6, z: -20.4, lapFraction: 0.48, inPit: false, isPlayer: false, driverName: S }, { slotId: 7, x: 1, z: 2, lapFraction: 0.46123456, inPit: false, isPlayer: true, name: S }, { slotId: 2, lapFraction: 0.4, inPit: true, isPlayer: false },
  ], ...o.trackMap },
  fuel: { levelLiters: secretNum, virtualEnergyPct: secretNum, pitThisLap: true }, tyrePlan: { lapsTo25: secretNum },
  weather: { trackTempC: secretNum, ambientTempC: 17.2, trackCondition: 'DRY', rainIntensity: 0, forecast: [{ label: S, rainChance: secretNum }], ...o.weather },
});
const SHAPE = { key: `${S}-spa`, revision: 1, lengthM: secretNum, name: S, points: Array.from({ length: 1164 }, (_, i) => [i, -i, secretNum]) };
const publish = (p, ageSec = 0, user = CARL) => q(
  `insert into public.driver_relay values ($1,$2,$3,$4, now() - make_interval(secs => $5)) on conflict (user_id) do update set payload=excluded.payload, published_at=excluded.published_at, map_shape=excluded.map_shape`,
  [user, p, SHAPE, { revision: 1, cars: [{ name: S }] }, ageSec]);
const team = (p, ageSec = 0) => q(`insert into public.team_relay values ($1,$2,$3, now() - make_interval(secs => $4)) on conflict (team_id, user_id) do update set payload=excluded.payload, published_at=excluded.published_at`, [TEAM, MARSH, p, ageSec]);
const follow = (t, map = null) => rpc(null, 'guest_follow', { p_token: t, p_map: map }, 'anon');
const make = (hours = null, user = CARL) => rpc(user, 'guest_link_create', { p_hours: hours });
/** The next read does the work again, as it would 1.5 s later. */
const later = () => db.exec(`update public.guest_links set read_at = read_at - interval '2 seconds'`);
const next = async (t) => { await later(); return follow(t); };
const wipe = () => db.exec('delete from public.guest_links; delete from public.driver_relay; delete from public.team_relay;');
const ENDED = { v: 1, state: 'ended' };

section('migration');
const SQL = migration('0060_guest_links.sql');
await db.exec(SQL);
await db.exec(SQL);
check('applies twice, one cron job', (await one('select count(*)::int from cron.job')) === 1);

section('access');
const fns = await q(`select p.proname::text n, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, p.proconfig::text cfg
  from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'guest_%' order by 1`);
check('anon can call the page read and nothing else', same(fns.filter((f) => f.anon).map((f) => f.n), ['guest_follow']), fns);
check('a driver can also make, list and switch off', same(fns.filter((f) => f.auth).map((f) => f.n), ['guest_follow', 'guest_link_create', 'guest_link_revoke', 'guest_links_mine']), fns);
check('every function pins search_path', fns.every((f) => /search_path=/.test(f.cfg ?? '')));
const tab = (await q(`select relrowsecurity rls, has_table_privilege('anon', oid, 'select,insert,update,delete') a, has_table_privilege('authenticated', oid, 'select,insert,update,delete') u from pg_class where relname='guest_links'`))[0];
check('the table is shut', tab.rls && !tab.a && !tab.u, tab);
check('anon cannot make a link', await refused(() => rpc(null, 'guest_link_create', {}, 'anon')));
check('anon cannot call the trimmer', await refused(() => rpc(null, 'guest_trim', { p: {} }, 'anon')));
check('making needs a user', (await rpc(null, 'guest_link_create')).reason === 'not_signed_in');
check('listing needs a user', (await rpc(null, 'guest_links_mine')).reason === 'not_signed_in');
check('switching off needs a user', (await rpc(null, 'guest_link_revoke', { p_id: TEAM })).reason === 'not_signed_in');
check('members only', (await make(null, UNPAID)).reason === 'not_entitled');

section('making one');
const a = await make();
check('token is 192 bits of url-safe text', /^[A-Za-z0-9_-]{32}$/.test(a.token), a);
check('this race: a day at most', a.race_only && Math.abs(Date.parse(a.expires_at) - Date.now() - 864e5) < 60_000);
check('the token is not stored', !(await one('select g::text from public.guest_links g')).includes(a.token));
check('only its hash', await one(`select token_hash = sha256(convert_to($1,'UTF8')) from public.guest_links`, [a.token]));
for (const h of [0, -1, 25, 999]) check(`${h} hours refused`, (await make(h)).reason === 'bad_hours');
check('a long expiry cannot be written', await q(`update public.guest_links set expires_at = now() + interval '3 days'`).then(() => false, () => true));
const b = await make(4);
check('tokens differ', a.token !== b.token && !b.race_only);
await make(4);
check('three alive at most', (await make()).reason === 'too_many');
check('no limit shared with others', (await make(1, HALE)).ok);
check('mine lists mine, without tokens', (await rpc(CARL, 'guest_links_mine')).links.length === 3 && !JSON.stringify(await rpc(CARL, 'guest_links_mine')).includes(a.token));
check("cannot switch off another driver's", (await rpc(HALE, 'guest_link_revoke', { p_id: b.id })).reason === 'not_found' && (await follow(b.token)).state === 'waiting');

section('nothing private comes out');
check('waiting before the car is out', same(Object.keys(await follow(a.token)).sort(), ['age', 'car', 'driver', 'map', 'state', 'until', 'v']) && (await follow(a.token)).car === null);
await publish(payload());
const live = await next(a.token);
const text = JSON.stringify(live);
check('live', live.state === 'live' && live.age < 5, live);
check('no secret anywhere in the answer', !text.includes(S) && !text.includes('777') && !/@/.test(text), text.slice(0, 900));
check('no ids', ![CARL, MARSH, TEAM, a.id].some((x) => text.includes(x)));
check('top level is exactly this', same(Object.keys(live).sort(), ['age', 'car', 'driver', 'map', 'state', 'until', 'v']), Object.keys(live));
const ALLOWED = ['ahead', 'air_c', 'behind', 'best_sec', 'cars', 'class', 'class_of', 'class_pos', 'finished', 'in_pit', 'laps', 'laps_left', 'last_sec', 'left_sec', 'map', 'number', 'pos', 'raining', 'started', 'surface', 'track', 'type'];
check('the car is exactly these fields', same(Object.keys(live.car).sort(), ALLOWED), Object.keys(live.car));
check('a dot is only where, pits and me', live.car.cars.every((c) => Object.keys(c).every((k) => ['x', 'z', 'f', 'pit', 'me'].includes(k))), live.car.cars);
check('only our dot is marked', live.car.cars.filter((c) => c.me).length === 1);
check('dots in slot order', same(live.car.cars.map((c) => c.f), [0.4, 0.4612, 0.48]), live.car.cars);
check('the driver has their Apex name, not the sim one', live.driver === 'Carl');
check('the stored copy is as clean', !(await one('select seen::text from public.guest_links where seen is not null limit 1')).includes(S));
check('map is points alone', same(Object.keys(live.map).sort(), ['pts', 'rev']) && live.map.pts.length === 600 && live.map.pts.every(Number.isInteger), live.map && Object.keys(live.map));
check('map sent once', (await rpc(null, 'guest_follow', { p_token: a.token, p_map: live.map.rev }, 'anon')).map === null);
check('answer stays small', text.length < 9000, text.length);

section('what it says');
const c = live.car;
check('place', c.pos === 7 && c.class_pos === 4 && c.class === 'LMGT3' && c.number === '46' && c.class_of === 5, c);
check('gaps, stepping over the retired car', c.ahead.sec === 3.8 && c.behind.sec === 11.2, [c.ahead, c.behind]);
check('laps and time', c.laps === 83 && c.last_sec === 139.4 && c.best_sec === 138.6 && c.left_sec === 9952 && c.laps_left === null, c);
check('conditions', c.surface === 'dry' && c.raining === false && c.air_c === 17);
const at = (o) => one('select public.guest_trim($1)', [payload(o)]);
check('unknowns are null', same(Object.values(await at({ session: { timeRemainingSec: -1 }, car: { lap: null, classPosition: -1, lapsCompleted: undefined } })).filter((v) => v === -1), []));
check('a lap race counts down', (await at({ session: { timeRemainingSec: -1, totalLaps: 100 } })).laps_left === 17);
check('no gaps outside a race', (await at({ session: { type: 'qualifying' } })).ahead === null);
check('a lap down is said in laps', same((await at({ standings: [row(1, 3, { lapsCompleted: 85 }), row(7, 4, { isPlayer: true })] })).ahead, { laps: 2 }));
check('lapped cars measured on the road', (await at({ standings: [row(1, 3, { classLapsBehindExact: 1, gapToClassLeaderSec: 0, lapFraction: 0.56 }), row(7, 4, { isPlayer: true, classLapsBehindExact: 1, gapToClassLeaderSec: 0 })] })).ahead.sec === 14);
for (const junk of [{}, [], 'x', 5, null, { session: 5, car: [], standings: {}, trackMap: { cars: 'x', key: 1 }, weather: 'wet' }, { standings: [1, null, 'x', []], trackMap: { cars: [1, null, []] } }]) {
  check(`junk does no harm: ${JSON.stringify(junk)}`, await one('select public.guest_trim($1::text::jsonb) is not null', [JSON.stringify(junk)]).then((r) => r !== undefined, (e) => { console.log(e.message); return false; }));
}
const huge = await one(`select length(public.guest_trim(jsonb_build_object('trackMap', jsonb_build_object('cars', (select jsonb_agg(jsonb_build_object('x', 1e131000::numeric, 'slotId', n)) from generate_series(1, 500) n)), 'session', jsonb_build_object('track', repeat('a', 60000), 'type', repeat('b', 9999)), 'car', jsonb_build_object('carNumber', repeat('9', 999))))::text)`);
check('a stuffed payload cannot grow the answer', huge < 9000, huge);

section('many people, one read');
await publish(payload({ car: { classPosition: 3 } }));
check('within 1.5 s everybody gets the same copy', (await follow(a.token)).car.class_pos === 4);
check('then the new one', (await next(a.token)).car.class_pos === 3);
const crowd = await Promise.all(Array.from({ length: 200 }, () => follow(a.token)));
check('200 readers all served', crowd.every((r) => r.state === 'live'));

section('wrong, expired and off look the same');
const wrong = ['', 'x', 'A'.repeat(32), 'A'.repeat(31), 'é'.repeat(16), "' or 1=1 --", 'z'.repeat(1_000_000), a.token.toLowerCase() === a.token ? 'q' : a.token.toLowerCase(), null];
for (const t of wrong) check(`refused: ${String(t).slice(0, 12)}`, same(await follow(t), ENDED));
await rpc(CARL, 'guest_link_revoke', { p_id: b.id });
check('off is off at once', same(await follow(b.token), ENDED));
check('switching off twice is fine', (await rpc(CARL, 'guest_link_revoke', { p_id: b.id })).ok);
check('switched off keeps nothing', (await one('select seen is null from public.guest_links where id=$1', [b.id])) === true);
check('and frees a place', (await make()).ok);
await q(`update public.guest_links set created_at = created_at - interval '25 hours', expires_at = expires_at - interval '25 hours' where id=$1`, [a.id]);
check('expired', same(await follow(a.token), ENDED));

section('race over');
await wipe();
let r = await make();
await publish(payload()); await follow(r.token);
await publish(payload({ car: { finished: true, classPosition: 3 } }));
let f = await next(r.token);
check('finished, with the place', f.state === 'finished' && f.car.class_pos === 3, f);
await publish(payload({ car: { finished: true, classPosition: 9 } }));
check('the first result stands', (await next(r.token)).car.class_pos === 3);
check('the link is done and says so to its owner', (await rpc(CARL, 'guest_links_mine')).links[0].finished === true);
await publish(payload({ session: { type: 'practice' }, car: { lapsCompleted: 0 } }));
check('nothing after the race is shown', (await next(r.token)).state === 'finished');
check('result stays up three hours', Math.abs(Date.parse((await follow(r.token)).until) - Date.now() - 3 * 36e5) < 60_000);
const t4 = await make(4);
await publish(payload({ car: { finished: true, classPosition: 2 } })); await follow(t4.token);
await publish(payload({ car: { finished: true, classPosition: 8 } }));
check('a timed link holds the result too', (await next(t4.token)).car.class_pos === 2);
await publish(payload({ car: { lapsCompleted: 1 } }));
check('and carries on into the next race', (await next(t4.token)).state === 'live');

section('this race only');
await wipe();
r = await make();
await publish(payload({ session: { type: 'qualifying' } }));
check('qualifying before it shows', (await follow(r.token)).car.type === 'qualifying');
await publish(payload()); await next(r.token);
await publish(payload({ session: { track: 'Monza' } }));
f = await next(r.token);
check('another race is not shown', f.car.track === 'Spa-Francorchamps', f.car.track);
await publish(payload()); await next(r.token);
check('one odd frame does not end it', (await one('select moved_at is null and done_at is null from public.guest_links')) === true);
await publish(payload({ car: { lapsCompleted: 2 } })); await next(r.token);
await db.exec(`update public.guest_links set moved_at = now() - interval '31 seconds'`);
check('the next race at the same track ends it', same(await next(r.token), ENDED));

section('going quiet');
await wipe();
await publish(payload(), 600);
r = await make();
check('nothing from before the link', (await follow(r.token)).state === 'waiting');
await publish(payload()); await next(r.token);
await db.exec(`update public.guest_links set seen_pub = now() - interval '40 seconds', created_at = created_at - interval '1 hour', expires_at = expires_at - interval '1 hour'; update public.driver_relay set published_at = now() - interval '40 seconds'`);
f = await next(r.token);
check('says how old it is', f.state === 'live' && f.age >= 40 && f.age < 45, f.age);
await db.exec(`update public.guest_links set seen_pub = now() - interval '20 minutes'; update public.driver_relay set published_at = now() - interval '20 minutes'`);
f = await next(r.token);
check('after a quarter of an hour, waiting', f.state === 'waiting' && f.car === null);

section('a teammate takes over');
await wipe();
r = await make();
await publish(payload()); await follow(r.token);
await db.exec(`update public.guest_links set seen_pub = now() - interval '15 seconds'; update public.driver_relay set published_at = now() - interval '15 seconds'`);
const mate = (o = {}) => payload({ ...o, car: { classPosition: 1, lapsCompleted: 99, ...o.car } });
await team(mate());
f = await next(r.token);
check('handed over', f.state === 'handed_over', f.state);
check("the teammate's data stays home", f.car.class_pos === 4 && f.car.laps === 83 && f.map === null && !JSON.stringify(f).includes('Marsh'), f);
for (const [why, o, age] of [['another car', { car: { carNumber: '7' } }], ['another server', { session: { serverName: 'other' } }], ['another track', { session: { track: 'Monza' } }], ['only watching', { car: { tyres: null } }], ['an old row', {}, 30]]) {
  await team(mate(o), age ?? 0);
  check(`not when ${why}`, (await next(r.token)).state === 'live');
}
await team(mate());
await publish(payload());
check('back at the wheel', (await next(r.token)).state === 'live');
await publish(payload({ standings: [row(7, 4, { isPlayer: true, teammateDriving: true })], car: { classPosition: 1 } }));
f = await next(r.token);
check('a desktop that slips shows nothing of the teammate', f.state === 'handed_over' && f.car.class_pos === 4, f);

section('limits and clean-up');
await wipe();
for (let i = 0; i < 20; i++) { const x = await make(1); await rpc(CARL, 'guest_link_revoke', { p_id: x.id }); }
check('twenty a day', (await make()).reason === 'rate_limited');
await db.exec(`update public.guest_links set created_at = created_at - interval '49 hours', expires_at = expires_at - interval '49 hours'`);
await rpc(null, 'guest_links_prune', {}, 'service_role');
check('old ones go', (await one('select count(*)::int from public.guest_links')) === 0);
await make();
await q('delete from auth.users where id=$1', [CARL]);
check('deleting the account takes them all', (await one('select count(*)::int from public.guest_links')) === 0);

console.log(`\ntest-guest-sql: ${pass} passed, ${fail} failed`);
await db.close();
process.exitCode = fail ? 1 : 0;
