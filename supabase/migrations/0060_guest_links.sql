-- 0060_guest_links.sql: a driver's car, live, for anybody they send a link to.
--
-- The driver makes the link on their phone. The page behind it is
-- web/src/follow.html, and the people who open it have no account. So this file
-- has the only function in the project that anon may call for live data, and it
-- is built the other way round from the rest of the relay:
--
--   Whose car     only the caller's own. guest_follow() reads driver_relay for
--                 the link's owner, and a desktop writes that row only while its
--                 owner is at the wheel. Nobody can publish a teammate.
--   What gets out guest_trim() builds a new object, field by field. Nothing is
--                 copied through, so a field added to the desktop's payload later
--                 stays private until somebody writes it down here.
--   Driver swaps  following the car through a teammate's stint would mean reading
--                 the teammate's row, and there is no record of them agreeing. The
--                 page is told "handed over" and nothing else about them.
--   The token     192 random bits, handed out once and stored as a hash. The page
--                 keeps it in the URL fragment and sends it in a request body.
--   Abuse         a wrong, expired or switched-off token costs one index probe and
--                 always gets the same answer. However many people watch a link,
--                 the relay row is read at most once every 1.5 s for it.
--
-- Needs 0017 (driver_relay) and 0055 (companion_clean). Re-runnable.
--
-- Verify after applying:
--   select proname, proacl from pg_proc where proname like 'guest_%';
--     -- anon appears on guest_follow alone
--   select public.guest_follow('nonsense');   -- {"v": 1, "state": "ended"}

begin;
set local lock_timeout = '5s';

create table if not exists public.guest_links (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  token_hash bytea not null unique,
  -- Ends with the race it was made for, not only on the clock.
  race_only  boolean not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  done_at    timestamptz,
  -- The race a race_only link belongs to, and since when the car has been in
  -- something else.
  race_track text,
  race_laps  numeric,
  moved_at   timestamptz,
  -- What the last read built, already trimmed. Served to everybody who asks in
  -- the next second and a half.
  seen       jsonb,
  seen_pub   timestamptz,
  handed     boolean not null default false,
  read_at    timestamptz,
  check (expires_at <= created_at + interval '24 hours')
) with (fillfactor = 60);
create index if not exists guest_links_user_idx on public.guest_links (user_id, created_at desc);

comment on table public.guest_links is
  'Links a driver made to show their own live car to people with no account. Holds a hash of the token, never the token. Pruned a day after they end.';

alter table public.guest_links enable row level security;
revoke all on public.guest_links from public, anon, authenticated;

/* ========================================================================== */
/*  What a guest may see (internal)                                           */
/* ========================================================================== */

-- A number inside a range, or null. The range matters: 1e131071 is a short thing
-- to publish and a very long one to send to everybody watching.
create or replace function public.guest_num(p jsonb, p_min numeric, p_max numeric, p_dp int default 0)
returns numeric language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p) = 'number' then
    case when (p #>> '{}')::numeric between p_min and p_max then round((p #>> '{}')::numeric, p_dp) end end;
$$;

-- Names a circuit's shape without saying anything about it.
create or replace function public.guest_map_rev(p jsonb)
returns text language sql immutable set search_path = ''
as $$
  select left(md5((p ->> 'key') || '|' || coalesce(p ->> 'revision', '')), 12)
   where coalesce(p ->> 'key', '') <> '';
$$;

-- The gap between two cars of one class: seconds, or whole laps once lapped. Same
-- rule as the pit wall's gapTo(). The sim zeroes the leader gap of a lapped car,
-- so those fall back to track position.
create or replace function public.guest_gap(p_them jsonb, p_me jsonb)
returns jsonb language plpgsql immutable set search_path = ''
as $$
declare
  v_laps numeric;
  v_a    numeric;
  v_b    numeric;
  v_pace numeric;
begin
  if p_them is null or p_me is null then return null; end if;
  v_laps := abs(
    public.guest_num(p_them -> 'lapsCompleted', 0, 9999) + public.guest_num(p_them -> 'lapFraction', 0, 1, 4)
    - public.guest_num(p_me -> 'lapsCompleted', 0, 9999) - public.guest_num(p_me -> 'lapFraction', 0, 1, 4));
  if v_laps >= 1 then return jsonb_build_object('laps', floor(v_laps)); end if;

  select max(g) filter (where n = 1), max(g) filter (where n = 2) into v_a, v_b
  from (values (1, p_them), (2, p_me)) r(n, e)
  cross join lateral (select case
    when public.guest_num(e -> 'classLapsBehindExact', 1, 9999) is not null then null
    when public.guest_num(e -> 'classPosition', 1, 1) is not null then 0
    else nullif(public.guest_num(e -> 'gapToClassLeaderSec', 0, 99999, 2), 0) end) x(g);
  if v_a is not null and v_b is not null then
    return jsonb_build_object('sec', round(abs(v_a - v_b), 1));
  end if;

  v_pace := coalesce(public.guest_num(p_them -> 'avg5Sec', 1, 3600, 2), public.guest_num(p_them -> 'bestLapSec', 1, 3600, 2));
  return case when v_laps is not null and v_pace is not null
              then jsonb_build_object('sec', round(v_laps * v_pace, 1)) end;
end $$;

-- Everything a guest is ever told about the car. If it is not named here it does
-- not leave the building.
create or replace function public.guest_trim(p jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  s        jsonb := p -> 'session';
  c        jsonb := p -> 'car';
  w        jsonb := p -> 'weather';
  v_rows   jsonb := case when jsonb_typeof(p -> 'standings') = 'array' then p -> 'standings' else '[]' end;
  v_cars   jsonb := case when jsonb_typeof(p #> '{trackMap,cars}') = 'array' then p #> '{trackMap,cars}' else '[]' end;
  v_type   text  := case when s ->> 'type' in ('testday', 'practice', 'qualifying', 'warmup', 'race')
                         then s ->> 'type' else 'unknown' end;
  v_me     jsonb;
  v_ahead  jsonb;
  v_behind jsonb;
  v_field  int;
  v_laps   numeric := public.guest_num(c -> 'lapsCompleted', 0, 9999);
begin
  select n.e, n.a, n.b, n.field into v_me, v_ahead, v_behind, v_field
  from (
    select r.e, r.mine, lag(r.e) over o a, lead(r.e) over o b, count(*) over () field
    from (
      select e, coalesce(e -> 'isPlayer' = 'true'::jsonb, false) mine,
             coalesce(public.guest_num(e -> 'classPosition', 1, 999), public.guest_num(e -> 'position', 1, 999), 1000) pos
      from jsonb_array_elements(v_rows) e
      where e ->> 'carClass' = c ->> 'carClass'
        and (e -> 'isPlayer' = 'true'::jsonb or e -> 'retired' is distinct from 'true'::jsonb)
    ) r
    window o as (order by r.pos)
  ) n
  where n.mine limit 1;

  return jsonb_build_object(
    'track',     public.companion_clean(s ->> 'track', 60),
    'type',      v_type,
    'started',   coalesce(s ->> 'phase', '') not in ('garage', 'gridwalk', 'formation', 'countdown'),
    'left_sec',  public.guest_num(s -> 'timeRemainingSec', 0, 200000),
    'laps_left', coalesce(public.guest_num(s -> 'lapsRemaining', 0, 9999),
                          public.guest_num(s -> 'totalLaps', greatest(v_laps, 1), 9999) - v_laps),
    'number',    public.companion_clean(c ->> 'carNumber', 6),
    'class',     public.companion_clean(c ->> 'carClass', 24),
    'pos',       public.guest_num(c -> 'position', 1, 999),
    'class_pos', public.guest_num(c -> 'classPosition', 1, 999),
    'class_of',  v_field,
    'laps',      v_laps,
    'last_sec',  public.guest_num(c #> '{lap,last}', 1, 3600, 3),
    'best_sec',  public.guest_num(c #> '{lap,best}', 1, 3600, 3),
    -- Out of a race the order is by lap time, and a gap on the road means nothing.
    'ahead',     case when v_type = 'race' then public.guest_gap(v_ahead, v_me) end,
    'behind',    case when v_type = 'race' then public.guest_gap(v_behind, v_me) end,
    'in_pit',    coalesce(c -> 'inPit' = 'true'::jsonb, false),
    'finished',  v_type = 'race' and coalesce(c -> 'finished' = 'true'::jsonb, false),
    'surface',   lower(public.companion_clean(w ->> 'trackCondition', 16)),
    'raining',   public.guest_num(w -> 'rainIntensity', 0.001, 100, 3) is not null,
    'air_c',     public.guest_num(w -> 'ambientTempC', -60, 70),
    'map',       public.guest_map_rev(p -> 'trackMap'),
    -- In slot order so a page can match a dot to the same dot next time, without
    -- being told whose any of them is.
    'cars', (
      select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'x',   public.guest_num(e -> 'x', -99999, 99999),
        'z',   public.guest_num(e -> 'z', -99999, 99999),
        'f',   public.guest_num(e -> 'lapFraction', 0, 1, 4),
        'pit', case when e -> 'inPit' = 'true'::jsonb then true end,
        'me',  case when e -> 'isPlayer' = 'true'::jsonb then true end
      )) order by public.guest_num(e -> 'slotId', 0, 99999), n), '[]')
      from jsonb_array_elements(v_cars) with ordinality t(e, n) where n <= 120)
  );
end $$;

-- A circuit's outline as [x, z, x, z ...]: 300 points evenly round the lap, which
-- is plenty for a picture and a fifth of the size.
create or replace function public.guest_map(p jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object('rev', public.guest_map_rev(p), 'pts', jsonb_agg(v order by k, ax))
  from (select case when jsonb_typeof(p -> 'points') = 'array' then jsonb_array_length(p -> 'points') else 0 end n) c
  cross join lateral generate_series(0, least(c.n, 300) - 1) k
  cross join lateral (select p -> 'points' -> (k * c.n / least(c.n, 300))::int pt) q
  cross join lateral (values (0, coalesce(public.guest_num(q.pt -> 0, -99999, 99999), 0)),
                             (1, coalesce(public.guest_num(q.pt -> 1, -99999, 99999), 0))) a(ax, v)
  having count(*) >= 20;
$$;

/* ========================================================================== */
/*  The page (anon)                                                           */
/* ========================================================================== */

-- state: live | waiting | handed_over | finished | ended.
-- p_map is the outline the page already holds; it is sent again only when it differs.
create or replace function public.guest_follow(p_token text, p_map text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c_ended constant jsonb := '{"v": 1, "state": "ended"}';
  l       public.guest_links%rowtype;
  v_p     jsonb;
  v_pub   timestamptz;
  v_new   jsonb;
  v_same  boolean;
  v_age   numeric;
  v_state text;
begin
  if p_token is null or octet_length(p_token) <> 32 then return c_ended; end if;
  select * into l from public.guest_links g
   where g.token_hash = sha256(convert_to(p_token, 'UTF8')) and g.revoked_at is null and g.expires_at > now();
  if not found then return c_ended; end if;

  -- One reader does the work and the rest take what it stored: skip locked, so a
  -- crowd never queues behind it.
  if l.done_at is null and (l.read_at is null or l.read_at < now() - interval '1500 milliseconds') then
    perform 1 from public.guest_links g where g.id = l.id for update skip locked;
    if found then
      -- Read again under the lock: it may have been switched off, or refreshed.
      select * into l from public.guest_links g where g.id = l.id and g.revoked_at is null;
      if not found then return c_ended; end if;

      -- Nothing from before the link existed: it was not shared.
      select r.payload, r.published_at into v_p, v_pub from public.driver_relay r
       where r.user_id = l.user_id and r.published_at > greatest(l.created_at - interval '1 minute', now() - interval '1 hour');

      -- Desktops publish only while their owner drives. If one ever slips, a
      -- teammate's stint still does not get out.
      l.handed := jsonb_path_exists(coalesce(v_p, '{}'), '$.standings[*] ? (@.teammateDriving == true)');

      if not l.handed and v_pub > coalesce(l.seen_pub, '-infinity') then
        v_new := public.guest_trim(v_p);
        if l.race_only and l.race_track is not null and v_new ->> 'type' <> 'unknown'
           and (v_new ->> 'type' <> 'race' or v_new ->> 'track' <> l.race_track
                or (v_new ->> 'laps')::numeric < l.race_laps - 1) then
          -- On to something else, which was not what they shared. Half a minute
          -- to be sure: one odd frame must not end the link.
          l.moved_at := coalesce(l.moved_at, now());
          if l.moved_at < now() - interval '30 seconds' then
            l.done_at := now();
            l.expires_at := now();
          end if;
        else
          l.moved_at := null;
          -- The first result seen stands. The sim goes on shuffling the order
          -- while the rest of the field comes home.
          v_same := coalesce(l.seen -> 'finished' = 'true'::jsonb and v_new ->> 'type' = 'race'
                    and v_new ->> 'track' = l.seen ->> 'track'
                    and (v_new ->> 'laps')::numeric >= (l.seen ->> 'laps')::numeric, false);
          if not v_same then
            l.seen := v_new;
            l.seen_pub := v_pub;
          end if;
          if v_new ->> 'type' = 'race' and l.race_only then
            l.race_track := v_new ->> 'track';
            l.race_laps := greatest(l.race_laps, (v_new ->> 'laps')::numeric);
            if v_new -> 'finished' = 'true'::jsonb then
              l.done_at := now();
              l.expires_at := least(l.expires_at, now() + interval '3 hours');
            end if;
          end if;
        end if;
      end if;

      -- Quiet, while somebody on their team is publishing the same car from the
      -- same server? They are at the wheel. That fact is all that is taken from
      -- the teammate's row.
      if not l.handed and l.seen_pub < now() - interval '10 seconds' then
        l.handed := exists (
          select 1 from public.team_members m
          join public.team_relay t on t.team_id = m.team_id and t.user_id <> m.user_id
          where m.user_id = l.user_id and t.published_at > now() - interval '20 seconds'
            and jsonb_typeof(t.payload #> '{car,tyres,frontLeft,wear}') = 'number'
            and public.companion_clean(t.payload #>> '{car,carNumber}', 6) = nullif(l.seen ->> 'number', '')
            and public.companion_clean(t.payload #>> '{car,carClass}', 24) = l.seen ->> 'class'
            and public.companion_clean(t.payload #>> '{session,track}', 60) = l.seen ->> 'track'
            and t.payload #>> '{session,type}' = l.seen ->> 'type'
            and coalesce(t.payload #>> '{session,serverName}' = v_p #>> '{session,serverName}', true));
      end if;

      update public.guest_links g set
        read_at = now(), seen = l.seen, seen_pub = l.seen_pub, handed = l.handed, done_at = l.done_at,
        expires_at = l.expires_at, race_track = l.race_track, race_laps = l.race_laps, moved_at = l.moved_at
      where g.id = l.id;
      if l.expires_at <= now() then return c_ended; end if;
    end if;
  end if;

  v_age := round(extract(epoch from now() - l.seen_pub)::numeric, 1);
  v_state := case when l.seen -> 'finished' = 'true'::jsonb then 'finished'
                  when l.handed then 'handed_over'
                  when v_age <= 900 then 'live'
                  else 'waiting' end;

  return jsonb_build_object(
    'v', 1, 'state', v_state,
    'driver', coalesce(nullif((select public.companion_clean(d.display_name, 40) from public.public_drivers d where d.id = l.user_id), ''), 'Driver'),
    'until', l.expires_at,
    'age', v_age,
    'car', case when v_state = 'finished' or v_age <= 900 then l.seen end,
    'map', case when v_state = 'live' and l.seen ->> 'map' is distinct from p_map then (
      select public.guest_map(r.map_shape) from public.driver_relay r
       where r.user_id = l.user_id and public.guest_map_rev(r.map_shape) = l.seen ->> 'map') end);
end $$;

/* ========================================================================== */
/*  The driver's phone                                                        */
/* ========================================================================== */

-- p_hours null = this race. The token is in this answer and nowhere else, ever.
create or replace function public.guest_link_create(p_hours int default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_token text;
  v_id    uuid;
  v_until timestamptz := now() + make_interval(hours => coalesce(p_hours, 24));
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_hours not between 1 and 24 then
    return jsonb_build_object('ok', false, 'reason', 'bad_hours');
  end if;
  if not coalesce((public.entitlement_status() ->> 'entitled')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'not_entitled');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('guest_link:' || v_uid::text, 0));
  if (select count(*) from public.guest_links g
       where g.user_id = v_uid and g.revoked_at is null and g.done_at is null and g.expires_at > now()) >= 3 then
    return jsonb_build_object('ok', false, 'reason', 'too_many');
  end if;
  if (select count(*) from public.guest_links g
       where g.user_id = v_uid and g.created_at > now() - interval '24 hours') >= 20 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  -- Two v4 uuids hold 244 random bits; the link carries 192 of their hash.
  v_token := translate(encode(substring(
    sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())) from 1 for 24), 'base64'), '+/', '-_');
  insert into public.guest_links (user_id, token_hash, race_only, expires_at)
  values (v_uid, sha256(convert_to(v_token, 'UTF8')), p_hours is null, v_until)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', v_token, 'race_only', p_hours is null, 'expires_at', v_until);
end $$;

create or replace function public.guest_links_mine()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  return jsonb_build_object('ok', true, 'links', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', g.id, 'race_only', g.race_only, 'created_at', g.created_at, 'expires_at', g.expires_at,
      'finished', g.done_at is not null, 'opened_at', g.read_at) order by g.created_at desc), '[]')
    from public.guest_links g
    where g.user_id = auth.uid() and g.revoked_at is null and g.expires_at > now()));
end $$;

create or replace function public.guest_link_revoke(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  update public.guest_links g set revoked_at = coalesce(g.revoked_at, now()), seen = null, seen_pub = null
   where g.id = p_id and g.user_id = auth.uid();
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- A day's grace, because the daily limit above counts these rows.
create or replace function public.guest_links_prune()
returns void language sql security definer set search_path = ''
as $$
  delete from public.guest_links g where g.expires_at < now() - interval '1 day';
$$;

/* ========================================================================== */
/*  Access                                                                    */
/* ========================================================================== */

-- By name from anon and authenticated too: the project's default privileges grant
-- execute to both on every new function.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('guest_num', 'guest_map_rev', 'guest_gap', 'guest_trim', 'guest_map', 'guest_follow',
                         'guest_link_create', 'guest_links_mine', 'guest_link_revoke', 'guest_links_prune')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

grant execute on function public.guest_link_create(int), public.guest_links_mine(), public.guest_link_revoke(uuid)
  to authenticated;
grant execute on function public.guest_follow(text, text) to anon, authenticated;

select cron.schedule('apex-guest-links-prune', '50 4 * * *', $job$ select public.guest_links_prune(); $job$);

notify pgrst, 'reload schema';
commit;
