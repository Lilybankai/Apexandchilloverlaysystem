-- 0051_r3e_boards.sql — RaceRoom (sim id 'r3e') gets its own leaderboards.
--
-- 2026-12-08. The same move 0047 made for iRacing: the schema already keeps
-- one tracks row per (sim, slug), every board table keys on track_id, and every
-- read RPC takes p_sim. A RaceRoom lap resolves from `r3e-<layoutId>` to its
-- own tracks row (sim = 'r3e'), so it can never land on, displace or rank
-- against an LMU or iRacing board row. No parallel tables.
--
-- What this file changes, and nothing else — each 0047/0048 sim list gains
-- 'r3e':
--   1. tracks_sim_check, track_aliases_sim_check     ('lmu', 'iracing', 'r3e')
--   2. resolve_track            unknown-sim raise    ('lmu', 'iracing', 'r3e')
--   3. submit_lap               unknown_sim refusal  ('lmu', 'iracing', 'r3e')
--                               reference pace stays LMU-only (v_sim = 'lmu')
--   4. submit_lap_trace         unknown_sim refusal  ('lmu', 'iracing', 'r3e')
--   5. submit_activity          unknown_sim refusal  ('lmu', 'iracing', 'r3e')
--   6. discord_targets_sims_check and set_discord_target_sims' allowed list
--      (a channel can opt into RaceRoom posts; every channel stays as it is —
--      the column default {lmu} is untouched, so nothing posts until an owner
--      adds RaceRoom).
--
-- Deliberately NOT changed (checked live 2026-12-08):
--   - board_row_sim_from_track(): copies tracks.sim onto the board row; it has
--     no sim list, so an r3e track's rows are filed under 'r3e' as they are.
--   - fanout_notification_events(): filters on `payload ->> 'sim' = any(t.sims)`
--     with no sim list of its own.
--   - leaderboard / leaderboard_filters / board_for_lap / track_keys /
--     get_lap_trace: take p_sim, no sim list.
--   - submit_lap_consumption / submit_pit_stop: reach resolve_track; the app
--     uploads no corpus rows for non-LMU laps.
--   - the my_discord_target_sims() reader: returns whatever sims a row has.
--
-- Signatures: every function is CREATE OR REPLACE with its LIVE signature,
-- defaults, SECURITY DEFINER and search_path. The bodies are the live ones:
-- the 0047 blocks were md5-compared with pg_get_functiondef on 2026-12-08 and
-- are byte-identical to live (resolve_track e2d6a5c3…, submit_lap 24668ef0…,
-- submit_lap_trace 454192db…, submit_activity 61e21ef2…); set_discord_target_sims
-- is the live body (same as 0048). Only the marked sim lists differ.
-- Unchanged signatures mean no PostgREST overload (the 0021 trap) and no ACL
-- reset: CREATE OR REPLACE keeps each function's existing grants. No new
-- function, so no grant is added or widened.
--
-- No row is written. Idempotent: the constraints are dropped `if exists` and
-- re-added, the functions are CREATE OR REPLACE.
--
-- Verify with scripts/check-0051.sql (read-only) before and after applying.
-- Then record it (the remote history mixes 00xx and timestamp versions; do
-- not use `db push`):
--   insert into supabase_migrations.schema_migrations (version, name)
--   values ('20261208120000', '0051_r3e_boards');

begin;

-- ------------------------------------------------------------- 1. known sims
-- NOT VALID + VALIDATE: the check is added under a light lock and the scan
-- that proves the existing rows is a separate, non-blocking step.
alter table public.tracks drop constraint if exists tracks_sim_check;
alter table public.tracks
  add constraint tracks_sim_check check (sim in ('lmu', 'iracing', 'r3e')) not valid;
alter table public.tracks validate constraint tracks_sim_check;

alter table public.track_aliases drop constraint if exists track_aliases_sim_check;
alter table public.track_aliases
  add constraint track_aliases_sim_check check (sim in ('lmu', 'iracing', 'r3e')) not valid;
alter table public.track_aliases validate constraint track_aliases_sim_check;

-- ------------------------------------------------------------ 2. resolve_track
-- Live body; 0051 adds 'r3e' to the known-sims raise.
CREATE OR REPLACE FUNCTION public.resolve_track(p_sim text, p_raw_key text, p_name text, p_length_m integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_track_id uuid;
  v_sim      text := lower(btrim(coalesce(p_sim, '')));
  v_key      text := lower(btrim(coalesce(p_raw_key, '')));
  v_name     text := btrim(coalesce(p_name, ''));
begin
  if v_sim = '' or v_key = '' then
    raise exception 'resolve_track: sim and track key are required';
  end if;
  -- 0047: the sims that have boards. The submit_* writers refuse anything
  -- else with `unknown_sim` before they get here; this is for every other
  -- caller (the corpus writers), and the tracks/track_aliases checks back it.
  if v_sim not in ('lmu', 'iracing', 'r3e') then
    raise exception 'resolve_track: unknown sim %', v_sim using errcode = '22023';
  end if;
  if v_name = '' then
    v_name := v_key;
  end if;

  -- Known key? Then we already know which track it means, even if an admin has
  -- since pointed it somewhere other than the track it originally created.
  select track_id into v_track_id
  from public.track_aliases
  where sim = v_sim and raw_key = v_key;

  if v_track_id is not null then
    return v_track_id;
  end if;

  -- First sighting. ON CONFLICT rather than a check-then-insert because two
  -- drivers can land on a brand-new circuit in the same second.
  insert into public.tracks (sim, slug, name, length_m)
  values (v_sim, v_key, v_name, nullif(p_length_m, 0))
  on conflict (sim, slug) do update
    set name = coalesce(nullif(excluded.name, ''), public.tracks.name)
  returning id into v_track_id;

  insert into public.track_aliases (sim, raw_key, track_id)
  values (v_sim, v_key, v_track_id)
  on conflict (sim, raw_key) do nothing;

  return v_track_id;
end;
$function$;

-- --------------------------------------------------------------- 3. submit_lap
-- Live body; 0051 adds 'r3e' to the unknown_sim refusal. The reference pace
-- branch keeps `v_sim = 'lmu'` (Ohne Speed's sheet is LMU lap times).
CREATE OR REPLACE FUNCTION public.submit_lap(p_sim text, p_track_key text, p_track_name text, p_track_length_m integer, p_car_class text, p_car text, p_lap_ms integer, p_set_at timestamp with time zone DEFAULT now(), p_conditions jsonb DEFAULT '{}'::jsonb, p_app_version text DEFAULT ''::text, p_condition text DEFAULT 'dry'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid      uuid := (select auth.uid());
  v_sim      text := lower(btrim(coalesce(p_sim, '')));
  v_class    text := upper(btrim(coalesce(p_car_class, '')));
  v_cond     text := lower(btrim(coalesce(p_condition, 'dry')));
  v_set_at   timestamptz := coalesce(p_set_at, now());
  v_track_id uuid;
  v_prev_ms  integer;
  v_rows     integer;
  v_improved boolean := false;
  v_best_ms  integer;
  v_rank     integer;
  v_lead_id     uuid;
  v_lead_ms     integer;
  v_lead_set_at timestamptz;
  v_entries     integer := 0;
  v_prev_rank   integer;
  v_kind        text;
  v_pace_in     jsonb := coalesce(p_conditions, '{}'::jsonb) -> 'pace';
  v_pace        jsonb;
  v_ref_ms      integer;
  v_pct         numeric;
begin
  if v_uid is null then
    raise exception 'submit_lap: not authenticated';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'submit_lap: no profile for this account';
  end if;

  -- 0047: only the sims that have boards. A settled refusal, not an error:
  -- the uploader caches `accepted: false` and never retries the row.
  if v_sim not in ('lmu', 'iracing', 'r3e') then
    return jsonb_build_object('accepted', false, 'reason', 'unknown_sim');
  end if;
  if v_class = '' then
    return jsonb_build_object('accepted', false, 'reason', 'unknown_class');
  end if;
  if v_cond not in ('dry', 'damp', 'wet') then
    v_cond := 'dry';
  end if;
  if p_lap_ms is null or p_lap_ms < 5000 or p_lap_ms > 3600000 then
    return jsonb_build_object('accepted', false, 'reason', 'implausible_time');
  end if;
  if v_set_at > now() + interval '1 day' or v_set_at < now() - interval '365 days' then
    return jsonb_build_object('accepted', false, 'reason', 'clock_skew');
  end if;

  v_track_id := public.resolve_track(p_sim, p_track_key, p_track_name, p_track_length_m);

  select lap_ms into v_prev_ms
  from public.driver_best_laps
  where driver_id = v_uid and track_id = v_track_id
    and car_class = v_class and condition = v_cond;

  select b.driver_id, b.lap_ms, b.set_at
    into v_lead_id, v_lead_ms, v_lead_set_at
  from public.driver_best_laps b
  where b.track_id = v_track_id and b.car_class = v_class and b.condition = v_cond
  order by b.lap_ms asc, b.set_at asc
  limit 1;

  select count(distinct b.driver_id) into v_entries
  from public.driver_best_laps b
  where b.track_id = v_track_id and b.car_class = v_class and b.condition = v_cond;

  if v_prev_ms is not null then
    select count(*) + 1 into v_prev_rank
    from public.driver_best_laps b
    where b.track_id = v_track_id and b.car_class = v_class and b.condition = v_cond
      and b.lap_ms < v_prev_ms;
  end if;

  insert into public.driver_best_laps (
    driver_id, track_id, car_class, condition, lap_ms, car, sim, set_at,
    conditions, app_version
  ) values (
    v_uid, v_track_id, v_class, v_cond, p_lap_ms, btrim(coalesce(p_car, '')),
    lower(btrim(coalesce(p_sim, ''))), v_set_at,
    coalesce(p_conditions, '{}'::jsonb) - 'pace', coalesce(p_app_version, '')
  )
  on conflict (driver_id, track_id, car_class, condition) do update
    set lap_ms      = excluded.lap_ms,
        car         = excluded.car,
        sim         = excluded.sim,
        set_at      = excluded.set_at,
        conditions  = excluded.conditions,
        app_version = excluded.app_version,
        updated_at  = now()
    where public.driver_best_laps.lap_ms > excluded.lap_ms;

  get diagnostics v_rows = row_count;
  v_improved := v_rows > 0;

  v_best_ms := least(p_lap_ms, coalesce(v_prev_ms, p_lap_ms));

  select count(*) + 1 into v_rank
  from public.driver_best_laps b
  where b.track_id = v_track_id
    and b.car_class = v_class
    and b.condition = v_cond
    and b.lap_ms < v_best_ms;

  if v_improved then
    begin
      v_kind := case
        when v_rank = 1 and (v_lead_ms is null or p_lap_ms < v_lead_ms) then
          case
            when v_lead_id is null then 'record_set'
            when v_lead_id = v_uid then 'record_extended'
            else 'record_taken'
          end
        when v_prev_ms is not null then 'personal_best'
        else null
      end;

      -- 0047: the reference pace is Ohne Speed's LMU sheet. A pace riding on
      -- another sim's lap is dropped, whatever the client sent.
      if v_kind is not null and v_cond = 'dry' and v_sim = 'lmu'
         and jsonb_typeof(v_pace_in) = 'object' then
        v_ref_ms := case when (v_pace_in ->> 'ref_ms') ~ '^[0-9]{4,7}$'
                         then (v_pace_in ->> 'ref_ms')::integer end;
        if v_ref_ms between 5000 and 3600000 then
          v_pct := round(p_lap_ms::numeric * 100 / v_ref_ms, 1);
          if v_pct between 80 and 200
             and (v_pace_in ->> 'percent') ~ '^[0-9]{2,3}(\.[0-9]+)?$'
             and abs(v_pct - (v_pace_in ->> 'percent')::numeric) <= 0.2
             and coalesce(v_pace_in ->> 'band', '') ~ '^[A-Za-z][A-Za-z -]{0,23}$' then
            v_pace := jsonb_build_object(
              'percent',  v_pct,
              'band',     v_pace_in ->> 'band',
              'ref_ms',   v_ref_ms,
              'delta_ms', p_lap_ms - v_ref_ms,
              'assumed',  coalesce(v_pace_in ->> 'assumed', '') = 'true'
            );
          end if;
        end if;
      end if;

      if v_kind is not null then
        insert into public.notification_events (
          kind, actor_id, subject_id, board_key, collapse_key, payload
        )
        select
          v_kind,
          v_uid,
          case when v_kind = 'record_taken' then v_lead_id else null end,
          v_track_id::text || '|' || v_class || '|' || v_cond,
          'board:' || v_track_id::text || ':' || v_class || ':' || v_cond || ':' || v_uid::text,
          jsonb_strip_nulls(jsonb_build_object(
            'kind',           v_kind,
            'driver',         coalesce(me.display_name, 'A driver'),
            'driver_id',      v_uid,
            'track',          t.name,
            'track_id',       v_track_id,
            'car',            btrim(coalesce(p_car, '')),
            'car_class',      v_class,
            'condition',      v_cond,
            'lap_ms',         p_lap_ms,
            'previous_ms',    case when v_kind = 'personal_best' then null else v_lead_ms end,
            'gap_ms',         case when v_kind = 'personal_best' or v_lead_ms is null
                                   then null else v_lead_ms - p_lap_ms end,
            'held_since',     case when v_kind = 'personal_best' then null else v_lead_set_at end,
            'holder',         case when v_kind = 'personal_best' then null else prev.display_name end,
            'holder_id',      case when v_kind = 'personal_best' then null else v_lead_id end,
            'own_previous_ms', v_prev_ms,
            'leader',         case when v_kind = 'personal_best' then prev.display_name end,
            'leader_ms',      case when v_kind = 'personal_best' then v_lead_ms end,
            'rank',           v_rank,
            'previous_rank',  v_prev_rank,
            'board_entries',  v_entries,
            'board_size',     v_entries + case when v_prev_ms is null then 1 else 0 end,
            'pace',           v_pace,
            'session_type',   nullif(coalesce(p_conditions, '{}'::jsonb) ->> 'sessionType', ''),
            'sim',            lower(btrim(coalesce(p_sim, ''))),
            'app_version',    coalesce(p_app_version, ''),
            'set_at',         v_set_at
          ))
        from public.profiles me
        left join public.profiles prev on prev.id = v_lead_id
        left join public.tracks t on t.id = v_track_id
        where me.id = v_uid;
      end if;
    exception when others then
      raise warning 'submit_lap: notification event not emitted (%): %',
        sqlstate, sqlerrm;
    end;
  end if;

  return jsonb_build_object(
    'accepted',    true,
    'improved',    v_improved,
    'previous_ms', v_prev_ms,
    'lap_ms',      v_best_ms,
    'rank',        v_rank,
    'track_id',    v_track_id,
    'car_class',   v_class,
    'condition',   v_cond
  );
end;
$function$;

-- --------------------------------------------------------- 4. submit_lap_trace
-- Live body; 0051 adds 'r3e' to the unknown_sim refusal.
CREATE OR REPLACE FUNCTION public.submit_lap_trace(p_sim text, p_track_key text, p_track_name text, p_track_length_m integer, p_car_class text, p_car text, p_lap_ms integer, p_set_at timestamp with time zone DEFAULT now(), p_s1_ms integer DEFAULT NULL::integer, p_s2_ms integer DEFAULT NULL::integer, p_s3_ms integer DEFAULT NULL::integer, p_data jsonb DEFAULT NULL::jsonb, p_app_version text DEFAULT ''::text, p_fingerprint text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid      uuid := (select auth.uid());
  v_sim      text := lower(btrim(coalesce(p_sim, '')));
  v_class    text := upper(btrim(coalesce(p_car_class, '')));
  v_fp       text := left(btrim(coalesce(p_fingerprint, '')), 32);
  v_track_id uuid;
  v_best_ms  integer;
  v_setup_id uuid;
  v_s1       integer := p_s1_ms;
  v_s2       integer := p_s2_ms;
  v_s3       integer := p_s3_ms;
begin
  if v_uid is null then
    raise exception 'submit_lap_trace: not authenticated';
  end if;

  -- 0047: only the sims that have boards (see submit_lap).
  if v_sim not in ('lmu', 'iracing', 'r3e') then
    return jsonb_build_object('accepted', false, 'reason', 'unknown_sim');
  end if;
  if v_class = '' then
    return jsonb_build_object('accepted', false, 'reason', 'unknown_class');
  end if;
  if p_lap_ms is null or p_lap_ms < 5000 or p_lap_ms > 3600000 then
    return jsonb_build_object('accepted', false, 'reason', 'implausible_time');
  end if;
  if p_data is null or jsonb_typeof(p_data) <> 'object' then
    return jsonb_build_object('accepted', false, 'reason', 'no_trace');
  end if;
  if pg_column_size(p_data) > 524288 then
    return jsonb_build_object('accepted', false, 'reason', 'trace_too_large');
  end if;

  if v_s1 is null or v_s2 is null or v_s3 is null
     or v_s1 <= 0 or v_s2 <= 0 or v_s3 <= 0 then
    v_s1 := null; v_s2 := null; v_s3 := null;
  end if;

  v_track_id := public.resolve_track(p_sim, p_track_key, p_track_name, p_track_length_m);

  select lap_ms into v_best_ms
  from public.driver_best_laps
  where driver_id = v_uid and track_id = v_track_id and car_class = v_class
    and condition = 'dry';

  if v_best_ms is null then
    return jsonb_build_object('accepted', false, 'reason', 'no_board_lap');
  end if;
  if v_best_ms <> p_lap_ms then
    return jsonb_build_object('accepted', false, 'reason', 'not_board_lap');
  end if;

  -- The setup this lap was driven on, if the driver has shared it.
  v_setup_id := public.match_lap_setup(v_uid, v_class, p_lap_ms, v_fp);

  insert into public.lap_traces (
    driver_id, sim, track_id, car_class, lap_ms, car, set_at,
    s1_ms, s2_ms, s3_ms, data, app_version, fingerprint, setup_id
  ) values (
    v_uid, lower(btrim(coalesce(p_sim, ''))), v_track_id, v_class, p_lap_ms,
    btrim(coalesce(p_car, '')), coalesce(p_set_at, now()),
    v_s1, v_s2, v_s3, p_data, coalesce(p_app_version, ''), v_fp, v_setup_id
  )
  on conflict (driver_id, track_id, car_class) do update
    set sim         = excluded.sim,
        lap_ms      = excluded.lap_ms,
        car         = excluded.car,
        set_at      = excluded.set_at,
        s1_ms       = excluded.s1_ms,
        s2_ms       = excluded.s2_ms,
        s3_ms       = excluded.s3_ms,
        data        = excluded.data,
        app_version = excluded.app_version,
        fingerprint = excluded.fingerprint,
        setup_id    = excluded.setup_id,
        updated_at  = now();

  return jsonb_build_object('accepted', true, 'lap_ms', p_lap_ms, 'setupId', v_setup_id);
end;
$function$;

-- ---------------------------------------------------------- 5. submit_activity
-- Live body; 0051 adds 'r3e' to the unknown_sim refusal.
CREATE OR REPLACE FUNCTION public.submit_activity(p_sim text, p_track_key text, p_track_name text, p_track_length_m integer, p_car_class text, p_day date, p_laps integer, p_clean_laps integer, p_distance_m bigint, p_driving_ms bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid       uuid := (select auth.uid());
  v_sim       text := lower(btrim(coalesce(p_sim, '')));
  v_class     text := upper(btrim(coalesce(p_car_class, '')));
  v_track_id  uuid;
  v_laps      integer := greatest(coalesce(p_laps, 0), 0);
  v_clean     integer := greatest(coalesce(p_clean_laps, 0), 0);
  v_distance  bigint  := greatest(coalesce(p_distance_m, 0), 0);
  v_driving   bigint  := greatest(coalesce(p_driving_ms, 0), 0);
  v_stored    public.driver_activity_days%rowtype;
begin
  if v_uid is null then
    raise exception 'submit_activity: not authenticated';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid) then
    raise exception 'submit_activity: no profile for this account';
  end if;
  -- 0047: only the sims that have boards (see submit_lap).
  if v_sim not in ('lmu', 'iracing', 'r3e') then
    return jsonb_build_object('accepted', false, 'reason', 'unknown_sim');
  end if;
  if p_day is null or p_day > (now() at time zone 'utc')::date + 1
     or p_day < (now() at time zone 'utc')::date - 365 then
    return jsonb_build_object('accepted', false, 'reason', 'bad_day');
  end if;

  -- Unlike a lap time, an unknown class does not make a lap uncountable — the
  -- weekly total is "what did you drive", and a mod car with no recognised class
  -- was still driven. It goes in its own bucket rather than being dropped.
  if v_class = '' then
    v_class := 'UNKNOWN';
  end if;

  -- Ceilings, not rejections. A day holds 1440 minutes, so these are far above
  -- anything real and exist only to stop a broken client writing a number that
  -- would make someone's week meaningless.
  v_laps     := least(v_laps, 5000);
  v_clean    := least(v_clean, v_laps);
  v_distance := least(v_distance, 50000000);          -- 50 000 km
  v_driving  := least(v_driving, 86400000);           -- 24 h

  v_track_id := public.resolve_track(p_sim, p_track_key, p_track_name, p_track_length_m);

  -- greatest() on every counter. The client sends its own ABSOLUTE total for
  -- this key, so a retry, a double flush, or a queue drained twice after an
  -- offline weekend all land on the same number instead of stacking.
  insert into public.driver_activity_days (
    driver_id, day, track_id, car_class, laps, clean_laps, distance_m, driving_ms
  ) values (
    v_uid, p_day, v_track_id, v_class, v_laps, v_clean, v_distance, v_driving
  )
  on conflict (driver_id, day, track_id, car_class) do update
    set laps       = greatest(public.driver_activity_days.laps,       excluded.laps),
        clean_laps = greatest(public.driver_activity_days.clean_laps, excluded.clean_laps),
        distance_m = greatest(public.driver_activity_days.distance_m, excluded.distance_m),
        driving_ms = greatest(public.driver_activity_days.driving_ms, excluded.driving_ms),
        updated_at = now()
  returning * into v_stored;

  return jsonb_build_object(
    'accepted',   true,
    'day',        v_stored.day,
    'laps',       v_stored.laps,
    'clean_laps', v_stored.clean_laps,
    'distance_m', v_stored.distance_m,
    'driving_ms', v_stored.driving_ms
  );
end;
$function$;

-- ------------------------------------------------- 6. Discord: sims per channel
-- A channel may announce RaceRoom once its owner adds it. The default stays
-- {lmu}: no existing channel changes.
alter table public.discord_targets drop constraint if exists discord_targets_sims_check;
alter table public.discord_targets
  add constraint discord_targets_sims_check
  check (cardinality(sims) >= 1 and sims <@ array['lmu', 'iracing', 'r3e']::text[]) not valid;
alter table public.discord_targets validate constraint discord_targets_sims_check;

-- Live body (= 0048); 0051 adds 'r3e' to the allowed list.
CREATE OR REPLACE FUNCTION public.set_discord_target_sims(p_id uuid, p_sims text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid  uuid := auth.uid();
  v_sims text[];
  v_id   uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select coalesce(array_agg(distinct s order by s), array[]::text[])
    into v_sims
  from unnest(coalesce(p_sims, array[]::text[])) as u(raw)
  cross join lateral (select lower(btrim(coalesce(u.raw, ''))) as s) n
  where n.s <> '';

  if cardinality(v_sims) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_sims');
  end if;
  if not (v_sims <@ array['lmu', 'iracing', 'r3e']::text[]) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_sim');
  end if;

  update public.discord_targets t
     set sims = v_sims
   where t.id = p_id
     and (
       (t.community_id is null and t.owner_id = v_uid)
       or exists (
         select 1 from public.community_members m
         where m.community_id = t.community_id and m.user_id = v_uid
           and m.role in ('owner', 'admin')
       )
     )
  returning t.id into v_id;

  if v_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_such_channel');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'sims', to_jsonb(v_sims));
end;
$function$;

commit;
