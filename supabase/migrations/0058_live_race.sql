-- 0058_live_race.sql — the race on a phone's lock screen.
--
-- A phone asks to follow one car (live_race_start). While it does, the database
-- works out what that car's lock-screen card says, and wakes the live-push edge
-- function only when somebody looking at the card would see a difference.
--
--   The card       live_race_card() turns a relay payload into finished words.
--                  mobile/src/features/lockscreen/card.ts builds the same object
--                  while the app is open; scripts/test-live-race-sql.mjs checks
--                  the two against each other.
--   Who may look   exactly who may read the relay: your own row, or a team you
--                  are in. Asked at the start AND again before every send, so
--                  leaving a team ends the card.
--   How often      position, box call, driver, going quiet: next pass, high
--                  priority. Gaps, lap times, the clock: at most every 25 s, low
--                  priority. Nothing changed: one quiet refresh every 2 minutes,
--                  so an iPhone does not call a good card out of date.
--   The end        race finished, 15 minutes of silence, out of the team, 8 hours
--                  (iPhone, Apple's own limit) or 12 (Android). Practice and
--                  qualifying roll into the next session, so they do not end it.
--
-- Uses the vault's 'companion_push_key' and companion_push_key_ok() (0055, 0057).
-- Idle, the cron job is one probe of an empty index. Re-runnable.
--
-- Verify after applying:
--   select jobname, schedule from cron.job where jobname like 'apex-live-race%';
--   select public.live_race_poke();   -- false while nobody is following

begin;
set local lock_timeout = '5s';

create table if not exists public.live_race_followers (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  -- Null: my own car. Otherwise whichever teammate is driving, or driver_id by choice.
  team_id      uuid references public.teams(id) on delete cascade,
  driver_id    uuid references auth.users(id) on delete cascade,
  platform     text not null check (platform in ('ios', 'android')),
  -- iPhone: the activity's own push token. Android: the phone's Expo token.
  token        text,
  sandbox      boolean not null default false,
  started_at   timestamptz not null default now(),
  refreshed_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  ended_at     timestamptz,
  ended_why    text,
  -- What the pass remembers.
  source_user  uuid,
  heard_at     timestamptz not null default now(),
  flag_at      timestamptz,
  -- On the phone now, waiting to go, and on its way.
  last_card    jsonb,
  last_sent_at timestamptz,
  next_card    jsonb,
  next_high    boolean not null default false,
  next_end     text,
  out_card     jsonb,
  out_end      text,
  out_at       timestamptz,
  hold_until   timestamptz,
  note         text
) with (fillfactor = 60);
create unique index if not exists live_race_followers_token_idx
  on public.live_race_followers (token) where ended_at is null;
create index if not exists live_race_followers_user_idx
  on public.live_race_followers (user_id, started_at desc);

alter table public.live_race_followers enable row level security;
revoke all on public.live_race_followers from public, anon, authenticated;

/* ========================================================================== */
/*  The card                                                                  */
/* ========================================================================== */
-- Double precision throughout, in the same order as the app's JavaScript, so a
-- figure cannot round one way on the pit wall and the other on the lock screen.

-- A known number: -1 is the feed's "unknown".
create or replace function public.live_race_num(p jsonb)
returns float8 language sql immutable set search_path = ''
as $$ select case when jsonb_typeof(p) = 'number' and (p #>> '{}')::float8 <> -1 then (p #>> '{}')::float8 end; $$;

create or replace function public.live_race_pos(p jsonb)
returns float8 language sql immutable set search_path = ''
as $$ select case when public.live_race_num(p) >= 0 then public.live_race_num(p) end; $$;

-- JavaScript's toFixed(1). C rounds an exact tie (0.25) to even, JavaScript up.
create or replace function public.live_race_fix1(v float8)
returns text language sql immutable set search_path = ''
as $$ select to_char(case when v * 4 = floor(v * 4) then v + 0.01 else v end, 'FM999999990.0'); $$;

-- model.ts gapTo() and gapText(): seconds, or laps with an L.
create or replace function public.live_race_gap(p_them jsonb, p_me jsonb)
returns text language plpgsql immutable set search_path = ''
as $$
declare
  a float8; b float8; ga float8; gb float8; v_laps float8; v_pace float8;
begin
  if p_them is null or p_me is null then return '–'; end if;
  select max(x.v) filter (where x.w = 1), max(x.v) filter (where x.w = 2),
         max(x.g) filter (where x.w = 1), max(x.g) filter (where x.w = 2)
    into a, b, ga, gb
    from (select q.w,
                 case when jsonb_typeof(q.r -> 'lapFraction') = 'number'
                       and (q.r ->> 'lapFraction')::float8 between 0 and 1
                      then coalesce(public.live_race_num(q.r -> 'lapsCompleted'), 0) + (q.r ->> 'lapFraction')::float8 end as v,
                 case when public.live_race_num(q.r -> 'classLapsBehindExact') >= 1 then null
                      when public.live_race_num(q.r -> 'classPosition') = 1 then 0
                      when public.live_race_num(q.r -> 'gapToClassLeaderSec') > 0
                      then public.live_race_num(q.r -> 'gapToClassLeaderSec') end as g
            from (values (1, p_them), (2, p_me)) q(w, r)) x;
  v_laps := a - b;
  if abs(v_laps) >= 1 then return public.live_race_fix1(abs(v_laps)) || 'L'; end if;
  if ga is not null and gb is not null then return public.live_race_fix1(abs(gb - ga)); end if;
  if v_laps is null then return '–'; end if;
  v_pace := coalesce(nullif(public.live_race_pos(p_them -> 'avg5Sec'), 0), nullif(public.live_race_pos(p_them -> 'bestLapSec'), 0));
  return case when v_pace is null then public.live_race_fix1(abs(v_laps)) || 'L'
              else public.live_race_fix1(abs(v_laps * v_pace)) end;
end $$;

-- format.ts lapTime(): "2:19.400", or a dash.
create or replace function public.live_race_lap(p_ms float8)
returns text language sql immutable set search_path = ''
as $$
  select case when p_ms > 0 then
    case when floor(p_ms + 0.5) >= 60000
      then floor(floor(p_ms + 0.5) / 60000)::bigint || ':' || to_char(mod(floor(p_ms + 0.5)::numeric, 60000) / 1000, 'FM00.000')
      else to_char(floor(p_ms + 0.5)::numeric / 1000, 'FM90.000') end
  else '–' end;
$$;

-- card.ts cardOf(). p_seen is when the reading was made, p_age how long ago.
create or replace function public.live_race_card(p jsonb, p_name text, p_seen bigint, p_age int)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  car      jsonb := p -> 'car';
  s        jsonb := p -> 'session';
  f        jsonb := p -> 'fuel';
  v_rows   jsonb := case when jsonb_typeof(p -> 'standings') = 'array' then p -> 'standings' else '[]'::jsonb end;
  v_me     jsonb; v_n bigint; v_ahead jsonb; v_behind jsonb;
  v_pos    float8;
  v_pct    float8; v_litres float8; v_energy float8; v_fuel float8; v_laps float8; v_flag float8;
  v_unit   text := ''; v_makes boolean; v_box boolean;
  v_race   boolean; v_over boolean; v_off text; v_call text; v_tone text; v_in int;
  v_num    text; v_who text;
  v_rem    float8; v_min bigint; v_left text := '–'; v_ends bigint;
begin
  /* The class rivals either side of us, skipping cars that are out. */
  select e.r, e.n into v_me, v_n from jsonb_array_elements(v_rows) with ordinality e(r, n)
   where e.r -> 'teammateDriving' = 'true'::jsonb or e.r -> 'isPlayer' = 'true'::jsonb
   order by (e.r -> 'teammateDriving' = 'true'::jsonb) is true desc, e.n limit 1;
  if v_me is not null then
    with l as (
      select e.r, e.n, row_number() over (order by
               coalesce(nullif(public.live_race_pos(e.r -> 'classPosition'), 0),
                        nullif(public.live_race_pos(e.r -> 'position'), 0), 999), e.n) as k
        from jsonb_array_elements(v_rows) with ordinality e(r, n)
       where e.r ->> 'carClass' is not distinct from v_me ->> 'carClass'
         and (e.n = v_n or e.r -> 'retired' is distinct from 'true'::jsonb))
    select (select o.r from l o where o.k = m.k - 1), (select o.r from l o where o.k = m.k + 1)
      into v_ahead, v_behind from l m where m.n = v_n;
  end if;

  /* Laps left: energy or fuel, whichever runs out first. */
  v_pct := public.live_race_pos(f -> 'virtualEnergyPct');
  if v_pct is not null then
    v_energy := coalesce(public.live_race_pos(f -> 'virtualEnergyLapsRemaining'),
                         v_pct / nullif(public.live_race_pos(f -> 'virtualEnergyPerLapPct'), 0));
  end if;
  v_litres := public.live_race_pos(f -> 'levelLiters');
  if v_litres is not null and f -> 'fuelUseOff' is distinct from 'true'::jsonb then
    v_fuel := coalesce(public.live_race_pos(f -> 'lapsRemaining'),
                       v_litres / nullif(public.live_race_pos(f -> 'perLapAvgLiters'), 0));
  end if;
  if v_energy is not null and (v_fuel is null or v_energy <= v_fuel) then v_laps := v_energy; v_unit := 'energy';
  elsif v_fuel is not null then v_laps := v_fuel; v_unit := 'fuel';
  end if;
  v_flag  := public.live_race_pos(f -> 'lapsToFinish');
  v_makes := coalesce(v_laps >= v_flag, false);
  v_box   := coalesce(f -> 'pitThisLap' = 'true'::jsonb, false);

  /* The call. */
  v_race := coalesce(s ->> 'type' = 'race', false);
  v_over := v_race and coalesce(car -> 'finished' = 'true'::jsonb, false);
  v_off := case when v_over then 'Finished'
                when v_race and s ->> 'phase' = 'checkered' then 'Chequered flag'
                when car -> 'inPit' = 'true'::jsonb or coalesce(car #>> '{pit,phase}', '') not in ('', 'none')
                then 'In the pit lane' end;
  if v_laps is null then v_call := 'No box lap yet';
  elsif v_makes and not v_box then v_call := 'No stop needed';
  else
    v_in := case when v_box then 0 else least(50, floor(v_laps))::int end;
    v_call := case when v_in = 0 then 'Box this lap' when v_in = 1 then 'Box in 1 lap' else 'Box in ' || v_in || ' laps' end;
  end if;
  v_tone := case when v_off is not null or v_laps is null then 'plain' when v_box then 'now' when v_makes then 'ok'
                 when v_laps < 1.5 then 'now' when v_laps < 6 then 'soon' else 'plain' end;

  /* The clock, or the laps. */
  if not v_over then
    v_rem := floor(public.live_race_pos(s -> 'timeRemainingSec'));
    if v_rem is not null then
      v_ends := p_seen + v_rem::bigint;
      v_min  := floor(greatest(0, v_rem - p_age) / 60)::bigint;
      v_left := case when v_min >= 60 then v_min / 60 || ' h ' || v_min % 60 || ' min'
                     when v_min > 0 then v_min || ' min' else 'Under a minute' end;
    elsif public.live_race_pos(s -> 'lapsRemaining') is not null then
      v_min  := floor(public.live_race_pos(s -> 'lapsRemaining'))::bigint;
      v_left := v_min || case when v_min = 1 then ' lap' else ' laps' end;
    end if;
  end if;

  v_pos := case when public.live_race_num(car -> 'classPosition') > 0 then public.live_race_num(car -> 'classPosition')
                when public.live_race_num(car -> 'position') > 0 then public.live_race_num(car -> 'position') end;
  v_num := public.companion_clean(car ->> 'carNumber', 6);
  v_who := coalesce(nullif(public.companion_clean(split_part(
             public.companion_clean(coalesce(nullif(car ->> 'driverName', ''), p_name), 80), ' ', 1), 16), ''), 'Driver');

  return jsonb_build_object(
    'live', true, 'over', v_over,
    'pos', coalesce('P' || v_pos, '–'), 'cls', public.companion_clean(car ->> 'carClass', 20),
    'who', v_who || case when v_num = '' then '' else ' in #' || v_num end,
    'track', public.companion_clean(s ->> 'track', 40),
    'call', coalesce(v_off, v_call), 'tone', v_tone,
    'laps', coalesce(public.live_race_fix1(v_laps), '–'), 'unit', v_unit,
    'ahead', public.live_race_gap(v_ahead, v_me),
    'aheadCar', case when coalesce(v_ahead ->> 'carNumber', '') = '' then '' else '#' || public.companion_clean(v_ahead ->> 'carNumber', 6) end,
    'behind', public.live_race_gap(v_behind, v_me),
    'behindCar', case when coalesce(v_behind ->> 'carNumber', '') = '' then '' else '#' || public.companion_clean(v_behind ->> 'carNumber', 6) end,
    'last', public.live_race_lap(public.live_race_num(car #> '{lap,last}') * 1000),
    'left', v_left, 'ends', v_ends, 'seen', p_seen);
end $$;

-- card.ts quietCard(): the last numbers stay, the clock stops being a promise.
create or replace function public.live_race_quiet(p_card jsonb)
returns jsonb language sql immutable set search_path = ''
as $$ select p_card || '{"live": false, "left": "–", "ends": null}'::jsonb; $$;

/* ========================================================================== */
/*  Phone side                                                                */
/* ========================================================================== */

create or replace function public.live_race_member(p_team uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.team_members m where m.team_id = p_team and m.user_id = p_user); $$;

create or replace function public.live_race_end(p_id uuid, p_why text)
returns void language sql security definer set search_path = ''
as $$
  -- Nothing about the car or the phone is kept once it is over.
  update public.live_race_followers f
     set ended_at = now(), ended_why = p_why, token = null, last_card = null,
         next_card = null, next_end = null, out_card = null, out_end = null, out_at = null
   where f.id = p_id and f.ended_at is null;
$$;

create or replace function public.live_race_start(
  p_platform text, p_token text, p_team uuid default null, p_driver uuid default null, p_sandbox boolean default false
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_end timestamptz;
  x     record;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'not_signed_in'); end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    return jsonb_build_object('ok', false, 'reason', 'bad_platform');
  end if;
  if p_token is null
     or (p_platform = 'ios' and p_token !~ '^([0-9a-f]{2}){16,200}$')
     or (p_platform = 'android' and p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_:.-]{1,200}\]$') then
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;
  -- An iPhone token names one activity on one phone. An Expo token names a whole
  -- phone, so it has to be a phone this account has registered.
  if p_platform = 'android' and not exists (
    select 1 from public.companion_devices d where d.token = p_token and d.user_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'no_device');
  end if;
  if not coalesce((public.entitlement_status() ->> 'entitled')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'not_entitled');
  end if;
  if (p_team is null and p_driver is not null and p_driver <> v_uid)
     or (p_team is not null and (not public.live_race_member(p_team, v_uid)
         or (p_driver is not null and not public.live_race_member(p_team, p_driver)))) then
    return jsonb_build_object('ok', false, 'reason', 'not_teammate');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('live_race:' || v_uid::text, 0));
  if (select count(*) from public.live_race_followers f
       where f.user_id = v_uid and f.started_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  -- One card per token, and five live cards per person at most.
  for x in select f.id from public.live_race_followers f where f.token = p_token and f.ended_at is null
           union
           select q.id from (select f.id from public.live_race_followers f
                              where f.user_id = v_uid and f.ended_at is null
                              order by f.started_at desc offset 4) q
  loop perform public.live_race_end(x.id, 'replaced'); end loop;

  v_end := now() + case p_platform when 'ios' then interval '8 hours' else interval '12 hours' end;
  insert into public.live_race_followers (user_id, team_id, driver_id, platform, token, sandbox, expires_at)
  values (v_uid, p_team, case when p_team is not null then p_driver end, p_platform, p_token,
          coalesce(p_sandbox, false), v_end)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'expires_at', v_end);
end $$;

-- "Still here", and an iPhone's new token when Apple changes it. `paused` means
-- the server cannot reach this kind of phone yet, so the app says so.
create or replace function public.live_race_refresh(p_id uuid, p_token text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  f     public.live_race_followers%rowtype;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'not_signed_in'); end if;
  select * into f from public.live_race_followers x where x.id = p_id and x.user_id = v_uid for update;
  if not found or f.ended_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'ended', 'why', f.ended_why);
  end if;
  if p_token is not null and p_token is distinct from f.token then
    if f.platform <> 'ios' or p_token !~ '^([0-9a-f]{2}){16,200}$'
       or exists (select 1 from public.live_race_followers x where x.token = p_token and x.ended_at is null) then
      return jsonb_build_object('ok', false, 'reason', 'bad_token');
    end if;
    if f.refreshed_at > now() - interval '2 seconds' and f.refreshed_at > f.started_at then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
    update public.live_race_followers x set token = p_token, refreshed_at = now(), hold_until = null, note = null
     where x.id = f.id;
    f.note := null;
  end if;
  return jsonb_build_object('ok', true, 'paused', coalesce(f.note = 'not_set_up', false), 'expires_at', f.expires_at);
end $$;

create or replace function public.live_race_stop(p_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return jsonb_build_object('ok', false, 'reason', 'not_signed_in'); end if;
  if exists (select 1 from public.live_race_followers f where f.id = p_id and f.user_id = auth.uid()) then
    perform public.live_race_end(p_id, 'stopped');
  end if;
  return jsonb_build_object('ok', true);
end $$;

/* ========================================================================== */
/*  The pass: whose picture changed?                                          */
/* ========================================================================== */

create or replace function public.live_race_scan()
returns int language plpgsql security definer set search_path = ''
as $$
declare
  f        public.live_race_followers%rowtype;
  r        record;
  c        jsonb;
  v_age    int;
  v_end    text;
  v_high   boolean;
  v_send   boolean;
  v_count  int := 0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('live_race_scan', 0)) then return 0; end if;
  for f in
    select * from public.live_race_followers x
     where x.ended_at is null and (x.hold_until is null or x.hold_until <= now())
       -- One on its way at a time. A sender that died is forgotten after a minute.
       and (x.out_at is null or x.out_at < now() - interval '60 seconds')
     for update skip locked
  loop
    begin -- one odd payload must not cost everybody else their card
      c := null; v_end := null;
      if f.team_id is not null and not public.live_race_member(f.team_id, f.user_id) then
        v_end := 'not_member';
      else
        if f.team_id is null then
          select d.user_id, d.payload, d.published_at into r from public.driver_relay d
           where d.user_id = f.user_id and d.published_at > now() - interval '2 minutes';
        else
          -- model.ts pickActiveSource(): the driver picked by hand, the one on
          -- show until they go quiet, whoever is driving, then the freshest.
          select t.user_id, t.payload, t.published_at into r from public.team_relay t
           cross join lateral (select public.live_race_num(t.payload #> '{car,tyres,frontLeft,wear}') is not null as driving) d
           where t.team_id = f.team_id and t.published_at > now() - interval '2 minutes'
             and public.live_race_member(f.team_id, t.user_id)
           order by coalesce(t.user_id = f.driver_id, false) desc,
                    coalesce(t.user_id = f.source_user and d.driving and t.published_at > now() - interval '6 seconds', false) desc,
                    d.driving desc, t.published_at desc
           limit 1;
        end if;
        if found then
          v_age := greatest(0, floor(extract(epoch from now() - r.published_at)))::int;
          f.heard_at := greatest(f.heard_at, r.published_at);
          if v_age <= 45 then
            f.source_user := r.user_id;
            c := public.live_race_card(r.payload,
                   coalesce((select d.display_name from public.public_drivers d where d.id = r.user_id), 'Driver'),
                   floor(extract(epoch from r.published_at))::bigint, v_age);
            -- Not every sim says when WE finished. Five minutes past the flag will do.
            f.flag_at := case when c ->> 'call' = 'Chequered flag' then coalesce(f.flag_at, now()) end;
            if f.flag_at < now() - interval '5 minutes' then
              c := c || '{"over": true, "call": "Finished", "left": "–", "ends": null}'::jsonb;
            end if;
            if c -> 'over' = 'true'::jsonb then v_end := 'finished'; end if;
          end if;
        end if;
        if c is null then
          c := public.live_race_quiet(f.last_card);
          if f.heard_at < now() - interval '15 minutes' then v_end := 'no_signal'; end if;
        end if;
        if f.expires_at <= now() then v_end := coalesce(v_end, 'expired'); end if;
      end if;

      if v_end is not null and coalesce(c, f.last_card) is null then
        -- It never had anything to show, so there is no card worth a push.
        c := jsonb_build_object('live', false, 'over', false, 'pos', '–', 'cls', '', 'who', '', 'track', '',
          'call', '', 'tone', 'plain', 'laps', '–', 'unit', '', 'ahead', '–', 'aheadCar', '', 'behind', '–', 'behindCar', '',
          'last', '–', 'left', '–', 'ends', null, 'seen', floor(extract(epoch from f.started_at))::bigint);
      end if;
      c := coalesce(c, f.last_card);

      v_high := v_end is not null or (c is not null and f.last_card is not null and exists (
        select 1 from unnest(array['pos', 'call', 'who', 'live', 'over']) k
         where c -> k is distinct from f.last_card -> k));
      v_send := v_high or (c is not null and (
        f.last_sent_at is null
        or (f.last_sent_at <= now() - interval '25 seconds'
            and (c - 'seen' - 'ends' is distinct from f.last_card - 'seen' - 'ends'
                 or abs(coalesce((c ->> 'ends')::bigint, 0) - coalesce((f.last_card ->> 'ends')::bigint, 0)) > 10))
        or (f.last_sent_at <= now() - interval '2 minutes' and c -> 'live' = 'true'::jsonb)));

      update public.live_race_followers x
         set source_user = f.source_user, heard_at = f.heard_at, flag_at = f.flag_at,
             next_card = case when v_send then c end, next_high = v_high, next_end = v_end,
             out_card = null, out_end = null, out_at = null
       where x.id = f.id;
      v_count := v_count + v_send::int;
    exception when others then
      raise warning 'live_race_scan: follower % skipped (%): %', f.id, sqlstate, sqlerrm;
    end;
  end loop;
  return v_count;
end $$;

/* ========================================================================== */
/*  Sending (service_role only)                                               */
/* ========================================================================== */

-- Hand the sender its batch. Marked and returned in one statement, so two
-- senders never take the same card.
create or replace function public.live_race_due(p_limit int default 200)
returns jsonb language sql security definer set search_path = ''
as $$
  with due as (
    select f.id from public.live_race_followers f
     where f.ended_at is null and f.next_card is not null and f.token is not null
     order by f.next_high desc, f.last_sent_at nulls first
     limit greatest(1, least(coalesce(p_limit, 200), 500))
     for update skip locked
  ), taken as (
    update public.live_race_followers f
       set out_card = f.next_card, out_end = f.next_end, out_at = now(), next_card = null, next_end = null
      from due where f.id = due.id
    returning f.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'platform', t.platform, 'token', t.token, 'sandbox', t.sandbox,
           'card', t.out_card, 'high', t.next_high, 'end', t.out_end,
           'at', floor(extract(epoch from now()))::bigint) order by t.next_high desc), '[]'::jsonb)
    from taken t;
$$;

-- What became of each. Only a card that arrived counts as shown, so a failed one
-- is simply worked out again, fresh, on a later pass.
--   ok     sent         dead   the phone is gone: forget it
--   retry  not now      off    this server has no key for that kind of phone
create or replace function public.live_race_sent(p_results jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  x record;
begin
  for x in
    select f.id, f.out_card, f.out_end, f.out_at, q.status, q.error, q.sandbox, q.retry_sec
      from jsonb_to_recordset(p_results) q(id uuid, status text, error text, sandbox boolean, retry_sec int)
      join public.live_race_followers f on f.id = q.id
     where f.ended_at is null and f.out_card is not null
     for update of f
  loop
    if x.status = 'dead' then
      perform public.live_race_end(x.id, 'phone_gone');
    elsif x.out_end is not null and x.status in ('ok', 'off') then
      perform public.live_race_end(x.id, x.out_end);
    elsif x.status = 'ok' then
      update public.live_race_followers f
         set last_card = x.out_card, last_sent_at = x.out_at, out_card = null, out_at = null,
             sandbox = coalesce(x.sandbox, f.sandbox), hold_until = null, note = null
       where f.id = x.id;
    else
      update public.live_race_followers f
         set out_card = null, out_end = null, out_at = null,
             note = case when x.status = 'off' then 'not_set_up' else left(x.error, 200) end,
             hold_until = now() + case when x.status = 'off' then interval '10 minutes'
               else make_interval(secs => greatest(10, least(coalesce(x.retry_sec, 30), 900))) end
       where f.id = x.id;
    end if;
  end loop;
end $$;

create or replace function public.live_race_poke()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if not exists (select 1 from public.live_race_followers f where f.ended_at is null) then return false; end if;
  if to_regclass('vault.decrypted_secrets') is null then return false; end if;
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'companion_push_key';
  if coalesce(v_key, '') = '' then return false; end if;
  if public.live_race_scan() = 0 then return false; end if;

  perform net.http_post(
    url     := 'https://svtyxuhbsbbodsecbnsc.supabase.co/functions/v1/live-push',
    headers := jsonb_build_object(
                 'Content-Type',   'application/json',
                 'Authorization',  'Bearer sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w',
                 'x-dispatch-key', v_key),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000);
  return true;
end $$;

create or replace function public.live_race_prune()
returns int language plpgsql security definer set search_path = ''
as $$
declare
  v_gone int;
begin
  -- Ended rows are kept two days only for the hourly limit and for asking why.
  delete from public.live_race_followers f
   where f.ended_at < now() - interval '2 days' or f.expires_at < now() - interval '2 days';
  get diagnostics v_gone = row_count;
  -- Four runs a minute is 5,760 log lines a day that nobody reads.
  if to_regclass('cron.job_run_details') is not null then
    begin
      execute $q$ delete from cron.job_run_details d using cron.job j
                   where j.jobid = d.jobid and j.jobname = 'apex-live-race' and d.start_time < now() - interval '6 hours' $q$;
    exception when others then raise warning 'live_race_prune: cron log (%): %', sqlstate, sqlerrm;
    end;
  end if;
  return v_gone;
end $$;

/* ========================================================================== */
/*  Who may call what, and when it runs                                       */
/* ========================================================================== */
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname ~ '^live_race_'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
grant execute on function
  public.live_race_start(text, text, uuid, uuid, boolean),
  public.live_race_refresh(uuid, text),
  public.live_race_stop(uuid)
to authenticated;

do $$
declare v text;
begin
  -- "15 seconds" needs pg_cron 1.5. An older one gets the minute, and slower cards.
  select e.extversion into v from pg_extension e where e.extname = 'pg_cron';
  perform cron.schedule('apex-live-race',
    case when string_to_array(coalesce(v, '1.5'), '.')::int[] >= array[1, 5] then '15 seconds' else '* * * * *' end,
    'select public.live_race_poke();');
  perform cron.schedule('apex-live-race-prune', '25 */4 * * *', 'select public.live_race_prune();');
end $$;

notify pgrst, 'reload schema';
commit;
