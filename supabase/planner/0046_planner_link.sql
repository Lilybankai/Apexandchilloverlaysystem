-- =============================================================================
-- 0046_planner_link — feed the Stint Planner from AIO telemetry, and push
-- "you're next" / "get ready" notifications to drivers' phones.
--
-- 0045 put the planner in its own `planner` schema. It is driven by hand: a
-- person presses START RACE and END STINT, and types laps, pit time, fuel and
-- tyres afterwards. AIO already knows all of that from LMU's shared memory, on
-- the PC of whoever is driving. This file gives AIO a way to say so, and gives
-- the team a reason to keep the planner open on a phone. The contract is the
-- planner repo's docs/aio-link.md; this is its "Database" and "Notifications
-- (DB side)" sections.
--
-- Pieces, in the order they happen on race day:
--
--   event_links         a planner event is linked to one AIO race session
--                       (planner_link_candidates → planner_link_event)
--   stop_events         every start / pit-in / pit-out AIO reports for OUR car,
--                       unique per (event, phase, lap) — the idempotency key
--                       that lets AIO replay a queue after a reconnect
--   planner_report_stop applies those to planner.stints exactly like the
--                       planner's own START RACE / END STINT buttons
--   rival_cars/_stops   the field: every car in our class and its stops,
--                       written by planner_report_field every ~15 s
--   push_subscriptions  Web Push endpoints, one per browser/device
--   notifications       an outbox drained by the `planner-push` edge function
--
-- ## Why RPCs in `public`
--
-- AIO's REST client (electron/auth.js) only ever reaches the `public` schema.
-- So the four calls AIO makes are `public.planner_*`, SECURITY DEFINER, and
-- every one checks planner.is_member() of the event's team and raises 42501
-- otherwise. The tables they write have no write grants at all.
--
-- ## Typed values win
--
-- Telemetry only ever fills an EMPTY field. A stint the team ended by hand
-- within 180 s of the pit entry is left alone ("already_ended"). Everything a
-- telemetry write does is plain stint data, so the planner's existing undo
-- covers it, and a drive-through (pit-in that was not a stop) reverts itself.
-- The writes only touch race-day columns (status, actual_*, laps, pit_seconds,
-- fuel_added, tyre_change, source, telemetry_ref), so the 0045 guard trigger
-- lets a plain driver's PC make them; nothing here bypasses it.
--
-- ## Notifications
--
-- After a stint goes on track, the driver of the following stint gets
-- "You're next". A pg_cron job (`planner-notify`, every minute) sends
-- "Get ready" 0–10 min before the on-track stint's estimated end. Both go into
-- planner.notifications (dedupe_key unique, so neither can double up), and an
-- insert POKES the `planner-push` edge function through pg_net. The same cron
-- job pokes again whenever unsent rows are waiting, so the poke is a courtesy
-- and the minute tick is the safety net — the 0029 pattern exactly.
--
-- The poke authenticates the same way as discord-dispatch (0032) and the
-- email-dispatch poke (0029): `Authorization: Bearer <publishable key>` for the
-- gateway, plus `x-dispatch-key: <secret>` which the function compares with
-- its own env var. Every part is optional: no pg_net, no Vault, no secret, no
-- URL, or an error — and planner.push_poke() returns false and does nothing.
--
-- ## For pushes to actually fire (deploy checklist)
--
--   1. Vault secret `planner_push_key` (random, long). Created by this file if
--      the caller prepends   set local apex.planner_push_key = '<value>';
--      otherwise create it in the dashboard (Vault) or with
--      select vault.create_secret('<value>', 'planner_push_key');
--   2. The SAME value as the edge function secret PLANNER_PUSH_KEY, plus
--      VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT.
--   3. `planner-push` deployed with JWT verification OFF (like discord-dispatch:
--      the bearer is the publishable key, not a JWT; x-dispatch-key guards it).
--   4. planner.push_settings.push_url — seeded below with the live function URL
--      (https://svtyxuhbsbbodsecbnsc.supabase.co/functions/v1/planner-push).
--      Set it to '' to stop all pokes; the cron still queues rows.
--
-- Also grants the service role usage on `planner` (it had none) so the edge
-- function can read/mark notifications and prune dead subscriptions.
--
-- Depends on 0045 (planner schema) and on pg_cron + pg_net + supabase_vault.
--
-- Re-runnable: `if not exists`, `create or replace`, `drop … if exists` before
-- every policy/trigger, guarded publication adds, cron.schedule upserts on the
-- job name, and the settings seed is `on conflict do nothing`.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

create table if not exists planner.event_links (
  event_id    uuid primary key references planner.events (id) on delete cascade,
  session_key text not null check (char_length(session_key) between 1 and 400),
  linked_by   uuid references auth.users (id) on delete set null,
  linked_at   timestamptz not null default now()
);
comment on table planner.event_links is
  'Which AIO race session (fingerprint track|sessionType|serverName|sessionStart) feeds which planner event. Written only by public.planner_link_event.';

create table if not exists planner.stop_events (
  id         bigint generated always as identity primary key,
  event_id   uuid not null references planner.events (id) on delete cascade,
  phase      text not null check (phase in ('start', 'in', 'out')),
  lap        integer not null,
  at         timestamptz not null,
  data       jsonb not null default '{}'::jsonb,
  writer     uuid,
  stint_id   uuid references planner.stints (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (event_id, phase, lap)
);
comment on table planner.stop_events is
  'Our own start / pit-in / pit-out as reported by AIO. Unique (event, phase, lap) is the idempotency key. data._prev holds what an `in` overwrote, for the drive-through revert.';

create table if not exists planner.rival_cars (
  event_id         uuid not null references planner.events (id) on delete cascade,
  car_key          text not null,
  car_number       text,
  team_name        text,
  class            text,
  driver           text,
  position         integer,
  class_position   integer,
  laps             integer,
  in_pit           boolean,
  ve               numeric,
  ve_per_lap       numeric,
  last_lap_sec     numeric,
  best_lap_sec     numeric,
  avg_lap_sec      numeric,
  stint_laps       integer,
  stint_started_at timestamptz,
  stops            integer,
  compound         text,
  is_us            boolean not null default false,
  updated_at       timestamptz not null default now(),
  primary key (event_id, car_key)
);

create table if not exists planner.rival_stops (
  event_id       uuid not null references planner.events (id) on delete cascade,
  car_key        text not null,
  stop_no        integer not null,
  lap            integer,
  in_at          timestamptz,
  out_at         timestamptz,
  lane_sec       numeric,
  stationary_sec numeric,
  ve_in          numeric,
  ve_out         numeric,
  driver_in      text,
  driver_out     text,
  compound_in    text,
  compound_out   text,
  tyres          text not null default 'unknown' check (tyres in ('yes', 'likely', 'no', 'unknown')),
  flags          text[] not null default '{}',
  updated_at     timestamptz not null default now(),
  primary key (event_id, car_key, stop_no)
);

create table if not exists planner.push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh     text not null,
  auth       text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists push_subscriptions_user_idx on planner.push_subscriptions (user_id);

create table if not exists planner.notifications (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  event_id   uuid references planner.events (id) on delete cascade,
  kind       text not null,
  title      text not null,
  body       text not null,
  url        text not null,
  dedupe_key text unique,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  attempts   integer not null default 0
);
create index if not exists notifications_pending_idx
  on planner.notifications (created_at) where sent_at is null;
create index if not exists notifications_user_idx on planner.notifications (user_id);
comment on table planner.notifications is
  'Web Push outbox. Rows are inserted only by SECURITY DEFINER code (stint trigger, planner-notify cron) and drained by the planner-push edge function.';

-- Where to poke. One row. Not secret (public URL + publishable key, the same
-- values 0032 writes into its cron job); the secret is planner_push_key in Vault.
create table if not exists planner.push_settings (
  id        boolean primary key default true check (id),
  push_url  text not null default '',
  push_auth text not null default ''
);
comment on column planner.push_settings.push_url is
  'planner-push function URL. Empty = never poke (rows still queue).';
comment on column planner.push_settings.push_auth is
  'Bearer token for the API gateway in front of planner-push: the PUBLISHABLE key, not a secret.';
insert into planner.push_settings (id, push_url, push_auth)
values (true,
        'https://svtyxuhbsbbodsecbnsc.supabase.co/functions/v1/planner-push',
        'sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Grants + RLS
--
--    0045's blanket `grant … on all tables in schema planner` only covered the
--    tables that existed then, and `planner` has no default privileges, so
--    everything here is explicit. Revoke first so a re-run converges.
-- ---------------------------------------------------------------------------

revoke all on planner.event_links, planner.stop_events, planner.rival_cars,
  planner.rival_stops, planner.push_subscriptions, planner.notifications,
  planner.push_settings
  from public, anon, authenticated;

grant select on planner.event_links, planner.stop_events, planner.rival_cars,
  planner.rival_stops, planner.notifications to authenticated;
grant select, insert, update, delete on planner.push_subscriptions to authenticated;

-- The edge function runs as service_role (bypasses RLS, still needs grants).
grant usage on schema planner to service_role;
grant select, insert, update, delete on planner.notifications, planner.push_subscriptions
  to service_role;

alter table planner.event_links        enable row level security;
alter table planner.stop_events        enable row level security;
alter table planner.rival_cars         enable row level security;
alter table planner.rival_stops        enable row level security;
alter table planner.push_subscriptions enable row level security;
alter table planner.notifications      enable row level security;
alter table planner.push_settings      enable row level security;  -- no policies: definer code only

drop policy if exists links_read on planner.event_links;
create policy links_read on planner.event_links for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));

drop policy if exists stop_events_read on planner.stop_events;
create policy stop_events_read on planner.stop_events for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));

drop policy if exists rival_cars_read on planner.rival_cars;
create policy rival_cars_read on planner.rival_cars for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));

drop policy if exists rival_stops_read on planner.rival_stops;
create policy rival_stops_read on planner.rival_stops for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));

drop policy if exists push_subs_select on planner.push_subscriptions;
create policy push_subs_select on planner.push_subscriptions for select to authenticated
  using (user_id = auth.uid());
drop policy if exists push_subs_insert on planner.push_subscriptions;
create policy push_subs_insert on planner.push_subscriptions for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists push_subs_update on planner.push_subscriptions;
create policy push_subs_update on planner.push_subscriptions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists push_subs_delete on planner.push_subscriptions;
create policy push_subs_delete on planner.push_subscriptions for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists notifications_read on planner.notifications;
create policy notifications_read on planner.notifications for select to authenticated
  using (user_id = auth.uid());

-- A browser's endpoint is one device. If a different account signs in on the
-- same browser and subscribes, its upsert would hit the old owner's row, which
-- RLS hides, and fail. The new subscriber owns the endpoint now: hand it over.
create or replace function planner.push_subscription_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from planner.push_subscriptions s
   where s.endpoint = new.endpoint and s.user_id is distinct from new.user_id;
  return new;
end $$;
revoke all on function planner.push_subscription_claim() from public, anon, authenticated;

drop trigger if exists push_subscriptions_claim on planner.push_subscriptions;
create trigger push_subscriptions_claim before insert on planner.push_subscriptions
  for each row execute function planner.push_subscription_claim();

-- ---------------------------------------------------------------------------
-- 3. Realtime: link, field and stops stream to the planner's live view.
-- ---------------------------------------------------------------------------

alter table planner.event_links replica identity full;
alter table planner.rival_cars  replica identity full;
alter table planner.rival_stops replica identity full;

do $$
declare t text;
begin
  foreach t in array array['event_links', 'rival_cars', 'rival_stops'] loop
    if not exists (select 1 from pg_publication_tables
                    where pubname = 'supabase_realtime' and schemaname = 'planner' and tablename = t) then
      execute format('alter publication supabase_realtime add table planner.%I', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Linking
-- ---------------------------------------------------------------------------

-- Events the caller can link this AIO session to: their teams, not finished,
-- and now() inside [start − 3 h, start + length + 3 h] (actual start if set).
create or replace function public.planner_link_candidates(p_track_id text, p_car_number text)
returns table (event_id uuid, event_name text, team_name text, track_id text, car_number text,
               start_at_utc timestamptz, status text, linked_session text, match int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_track text := nullif(lower(trim(coalesce(p_track_id, ''))), '');
  v_car   text := nullif(ltrim(trim(coalesce(p_car_number, '')), '#'), '');
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  return query
  select e.id, e.name, t.name, e.track_id, e.car_number,
         coalesce(e.actual_start_at_utc, e.start_at_utc), e.status, l.session_key,
         ((v_track is not null and lower(trim(e.track_id)) = v_track)::int
          + (v_car is not null and ltrim(trim(e.car_number), '#') = v_car)::int)
    from planner.events e
    join planner.teams t on t.id = e.team_id
    left join planner.event_links l on l.event_id = e.id
   where planner.is_member(e.team_id)
     and e.status in ('draft', 'live')
     and now() between coalesce(e.actual_start_at_utc, e.start_at_utc) - interval '3 hours'
                   and coalesce(e.actual_start_at_utc, e.start_at_utc)
                       + make_interval(mins => e.length_min) + interval '3 hours'
   order by 9 desc, 6 asc;
end $$;

create or replace function public.planner_link_event(p_event uuid, p_session_key text)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not planner.is_member(planner.event_team(p_event)) then
    raise exception 'Not a member of this event''s team' using errcode = '42501';
  end if;
  if coalesce(trim(p_session_key), '') = '' then
    raise exception 'session key required' using errcode = '22023';
  end if;
  insert into planner.event_links (event_id, session_key, linked_by, linked_at)
  values (p_event, p_session_key, auth.uid(), now())
  on conflict (event_id) do update
     set session_key = excluded.session_key, linked_by = excluded.linked_by, linked_at = excluded.linked_at;
  update planner.profiles set aio_linked = true
   where user_id = auth.uid() and not aio_linked;
end $$;

-- For the planner web app: does this account also have an AIO profile?
create or replace function planner.aio_status()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_has boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  v_has := exists (select 1 from public.profiles p where p.id = auth.uid());
  if v_has then
    update planner.profiles set aio_linked = true where user_id = auth.uid() and not aio_linked;
  end if;
  return jsonb_build_object('has_aio_account', v_has);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Our stops: start / in / out
-- ---------------------------------------------------------------------------

-- The END STINT step, shared by `in` and by an `out` that arrives without its
-- `in`. Mirrors the planner's Live.tsx endStint(): current stint → done with
-- actual_end_at; stint seq+1 → on_track (its actual_start_at stays null, as in
-- the planner). Never finishes the event. Caller holds the event row lock.
create or replace function planner.link_apply_in(
  p_event uuid, p_at timestamptz, p_lap int, p_laps int,
  out o_status text, out o_stint uuid, out o_seq int, out o_prev jsonb)
language plpgsql volatile security definer set search_path = '' as $$
declare
  cur planner.stints;
  nxt planner.stints;
begin
  -- Ended by hand (or by an earlier report) around the same moment: done.
  select s.id, s.seq into o_stint, o_seq
    from planner.stints s
   where s.event_id = p_event and s.status = 'done'
     and s.actual_end_at between p_at - interval '180 seconds' and p_at + interval '180 seconds'
   order by abs(extract(epoch from (s.actual_end_at - p_at))), s.seq desc
   limit 1;
  if found then
    o_status := 'already_ended';
    return;
  end if;

  select * into cur from planner.stints s
   where s.event_id = p_event and s.status = 'on_track'
   order by s.seq limit 1;
  if not found then
    o_status := 'no_current_stint';
    return;
  end if;

  select * into nxt from planner.stints s
   where s.event_id = p_event and s.seq = cur.seq + 1;

  o_prev := jsonb_build_object(
    'laps', cur.laps, 'source', cur.source, 'telemetry_ref', cur.telemetry_ref,
    'next_id', nxt.id, 'next_status', nxt.status);

  update planner.stints
     set status = 'done', actual_end_at = p_at,
         laps = coalesce(laps, case when p_laps >= 0 then p_laps end),
         source = 'telemetry', telemetry_ref = 'aio:' || p_lap
   where id = cur.id;

  if nxt.id is not null and nxt.status = 'planned' then
    update planner.stints set status = 'on_track' where id = nxt.id;
  end if;

  o_status := 'ended';
  o_stint := cur.id;
  o_seq := cur.seq;
end $$;
revoke all on function planner.link_apply_in(uuid, timestamptz, int, int) from public, anon, authenticated;

-- Shared front door for the AIO calls: membership (42501) then the link check.
create or replace function planner.link_check(p_event uuid, p_session_key text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  if not planner.is_member(planner.event_team(p_event)) then
    raise exception 'Not a member of this event''s team' using errcode = '42501';
  end if;
  return exists (select 1 from planner.event_links l
                  where l.event_id = p_event and l.session_key = p_session_key);
end $$;
revoke all on function planner.link_check(uuid, text) from public, anon, authenticated;

create or replace function public.planner_report_stop(
  p_event uuid, p_session_key text, p_phase text, p_lap int, p_ago_sec numeric, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_data   jsonb := case when jsonb_typeof(p_data) = 'object' then p_data else '{}'::jsonb end;
  v_at     timestamptz := now() - make_interval(secs => greatest(0, least(300, coalesce(p_ago_sec, 0)))::double precision);
  v_id     bigint;
  v_ev     planner.events;
  v_in     record;
  v_inrow  planner.stop_events;
  v_target planner.stints;
  v_next   planner.stints;
  v_laps   int;
  v_num    numeric;
  v_fuel   numeric;
  v_tc     text;
  v_sid    uuid;
begin
  if not planner.link_check(p_event, p_session_key) then
    return jsonb_build_object('status', 'not_linked');
  end if;
  if p_phase is null or p_phase not in ('start', 'in', 'out') then
    raise exception 'phase must be start, in or out' using errcode = '22023';
  end if;
  if p_lap is null then
    raise exception 'lap required' using errcode = '22023';
  end if;

  -- One report at a time per event: `in` from the old driver's PC and `out`
  -- from the new driver's PC can arrive together.
  select * into v_ev from planner.events where id = p_event for update;

  insert into planner.stop_events (event_id, phase, lap, at, data, writer)
  values (p_event, p_phase, p_lap, v_at, v_data, auth.uid())
  on conflict (event_id, phase, lap) do nothing
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'duplicate');
  end if;

  begin
    v_laps := (v_data ->> 'laps')::int;
  exception when others then v_laps := null;
  end;

  -- start ---------------------------------------------------------------
  if p_phase = 'start' then
    if v_ev.actual_start_at_utc is not null then
      return jsonb_build_object('status', 'already_started');
    end if;
    update planner.events set actual_start_at_utc = v_at, status = 'live' where id = p_event;
    update planner.stints set status = 'on_track', actual_start_at = v_at
     where event_id = p_event and seq = 1 and status = 'planned'
     returning id into v_sid;
    update planner.stop_events set stint_id = v_sid where id = v_id;
    return jsonb_build_object('status', 'started');
  end if;

  -- in ------------------------------------------------------------------
  if p_phase = 'in' then
    select * into v_in from planner.link_apply_in(p_event, v_at, p_lap, v_laps);
    update planner.stop_events
       set stint_id = v_in.o_stint,
           data = case when v_in.o_prev is null then data else data || jsonb_build_object('_prev', v_in.o_prev) end
     where id = v_id;
    if v_in.o_status = 'ended' then
      return jsonb_build_object('status', 'ended', 'stint_seq', v_in.o_seq);
    end if;
    return jsonb_build_object('status', v_in.o_status);
  end if;

  -- out -----------------------------------------------------------------
  select * into v_inrow from planner.stop_events
   where event_id = p_event and phase = 'in' and lap = p_lap;
  if not found then
    -- The `in` never arrived (or is still queued on the other PC): apply it
    -- now, back-dated by in_ago_sec, and record it so a late `in` is a duplicate.
    begin
      v_num := (v_data ->> 'in_ago_sec')::numeric;
    exception when others then v_num := null;
    end;
    select * into v_in from planner.link_apply_in(
      p_event,
      now() - make_interval(secs => greatest(0, least(300, coalesce(v_num, 0)))::double precision),
      p_lap, v_laps);
    insert into planner.stop_events (event_id, phase, lap, at, data, writer, stint_id)
    values (p_event, 'in', p_lap,
            now() - make_interval(secs => greatest(0, least(300, coalesce(v_num, 0)))::double precision),
            jsonb_build_object('synthesized_by_out', true)
              || case when v_in.o_prev is null then '{}'::jsonb else jsonb_build_object('_prev', v_in.o_prev) end,
            auth.uid(), v_in.o_stint)
    returning * into v_inrow;
  end if;

  update planner.stop_events set stint_id = v_inrow.stint_id where id = v_id;
  if v_inrow.stint_id is null then
    return jsonb_build_object('status', 'no_stint');
  end if;
  select * into v_target from planner.stints where id = v_inrow.stint_id;
  select * into v_next from planner.stints
   where event_id = p_event and seq = v_target.seq + 1;

  -- A drive-through is a pit-lane visit, not a stint end. Undo our own `in`,
  -- but only if nobody has touched either stint since.
  if coalesce((v_data ->> 'drive_through') = 'true', false)
     and v_target.status = 'done'
     and v_target.source = 'telemetry'
     and v_target.telemetry_ref = 'aio:' || p_lap
     and v_next.id is not null and v_next.status = 'on_track' and v_next.actual_start_at is null
     and v_inrow.data ? '_prev'
  then
    update planner.stints
       set status = 'on_track', actual_end_at = null,
           laps = (v_inrow.data #>> '{_prev,laps}')::int,
           source = coalesce(v_inrow.data #>> '{_prev,source}', 'manual'),
           telemetry_ref = v_inrow.data #>> '{_prev,telemetry_ref}'
     where id = v_target.id;
    update planner.stints
       set status = coalesce(v_inrow.data #>> '{_prev,next_status}', 'planned')
     where id = v_next.id;
    return jsonb_build_object('status', 'reverted');
  end if;

  -- Fill only what nobody has typed.
  begin
    v_num := round((v_data ->> 'stationary_sec')::numeric, 1);
  exception when others then v_num := null;
  end;
  begin
    v_fuel := round((v_data ->> 'fuel_added_l')::numeric, 1);
  exception when others then v_fuel := null;
  end;
  v_tc := v_data ->> 'tyre_change';
  if v_tc is not null and v_tc not in ('none', 'new4', 'fronts', 'rears', 'left', 'right') then
    v_tc := null;
  end if;

  update planner.stints s
     set pit_seconds = coalesce(s.pit_seconds, case when v_num between 0 and 99999 then v_num end),
         fuel_added  = coalesce(s.fuel_added, case when v_fuel between 0 and 99999 then v_fuel end),
         tyre_change = coalesce(s.tyre_change, v_tc),
         laps        = coalesce(s.laps, case when v_laps >= 0 then v_laps end)
   where s.id = v_target.id;

  return jsonb_build_object('status', 'filled', 'stint_seq', v_target.seq);
end $$;

-- ---------------------------------------------------------------------------
-- 6. The field: rival cars + rival stops
-- ---------------------------------------------------------------------------

create or replace function public.planner_report_field(
  p_event uuid, p_session_key text, p_cars jsonb, p_stops jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cars  int := 0;
  v_stops int := 0;
begin
  if not planner.link_check(p_event, p_session_key) then
    return jsonb_build_object('status', 'not_linked');
  end if;

  if jsonb_typeof(p_cars) = 'array' then
    -- Latest state per car: a plain overwrite. distinct on: the same car twice
    -- in one batch would otherwise trip "cannot affect row a second time".
    insert into planner.rival_cars as c (
      event_id, car_key, car_number, team_name, class, driver, position, class_position,
      laps, in_pit, ve, ve_per_lap, last_lap_sec, best_lap_sec, avg_lap_sec, stint_laps,
      stint_started_at, stops, compound, is_us, updated_at)
    select distinct on (x.car_key)
           p_event, x.car_key, x.car_number, x.team_name, x.class, x.driver, x.position,
           x.class_position, x.laps, x.in_pit, x.ve, x.ve_per_lap, x.last_lap_sec,
           x.best_lap_sec, x.avg_lap_sec, x.stint_laps, x.stint_started_at, x.stops,
           x.compound, coalesce(x.is_us, false), now()
      from jsonb_array_elements(p_cars) with ordinality as a(j, ord)
      cross join lateral jsonb_to_record(a.j) as x(
             car_key text, car_number text, team_name text, class text, driver text,
             position int, class_position int, laps int, in_pit boolean, ve numeric,
             ve_per_lap numeric, last_lap_sec numeric, best_lap_sec numeric, avg_lap_sec numeric,
             stint_laps int, stint_started_at timestamptz, stops int, compound text,
             is_us boolean)
     where jsonb_typeof(a.j) = 'object' and coalesce(x.car_key, '') <> ''
     order by x.car_key, a.ord desc
    on conflict (event_id, car_key) do update set
      car_number = excluded.car_number, team_name = excluded.team_name, class = excluded.class,
      driver = excluded.driver, position = excluded.position, class_position = excluded.class_position,
      laps = excluded.laps, in_pit = excluded.in_pit, ve = excluded.ve, ve_per_lap = excluded.ve_per_lap,
      last_lap_sec = excluded.last_lap_sec, best_lap_sec = excluded.best_lap_sec,
      avg_lap_sec = excluded.avg_lap_sec, stint_laps = excluded.stint_laps,
      stint_started_at = excluded.stint_started_at, stops = excluded.stops,
      compound = excluded.compound, is_us = excluded.is_us, updated_at = excluded.updated_at;
    get diagnostics v_cars = row_count;
  end if;

  if jsonb_typeof(p_stops) = 'array' then
    -- A stop is reported several times as it completes; a later report that
    -- lacks a value (null) keeps the one we already have. One statement: the
    -- update and the insert see the same snapshot, so each input row lands in
    -- exactly one of them.
    with n as (
      select distinct on (x.car_key, x.stop_no)
             x.car_key, x.stop_no, x.lap, x.in_at, x.out_at, x.lane_sec, x.stationary_sec,
             x.ve_in, x.ve_out, x.driver_in, x.driver_out, x.compound_in, x.compound_out,
             case when x.tyres in ('yes', 'likely', 'no', 'unknown') then x.tyres end as tyres,
             x.flags
        from jsonb_array_elements(p_stops) with ordinality as a(j, ord)
        cross join lateral jsonb_to_record(a.j) as x(
               car_key text, stop_no int, lap int, in_at timestamptz, out_at timestamptz,
               lane_sec numeric, stationary_sec numeric, ve_in numeric, ve_out numeric,
               driver_in text, driver_out text, compound_in text, compound_out text,
               tyres text, flags text[])
       where jsonb_typeof(a.j) = 'object' and coalesce(x.car_key, '') <> '' and x.stop_no is not null
       order by x.car_key, x.stop_no, a.ord desc
    ), upd as (
      update planner.rival_stops s set
        lap = coalesce(n.lap, s.lap), in_at = coalesce(n.in_at, s.in_at),
        out_at = coalesce(n.out_at, s.out_at), lane_sec = coalesce(n.lane_sec, s.lane_sec),
        stationary_sec = coalesce(n.stationary_sec, s.stationary_sec),
        ve_in = coalesce(n.ve_in, s.ve_in), ve_out = coalesce(n.ve_out, s.ve_out),
        driver_in = coalesce(n.driver_in, s.driver_in), driver_out = coalesce(n.driver_out, s.driver_out),
        compound_in = coalesce(n.compound_in, s.compound_in),
        compound_out = coalesce(n.compound_out, s.compound_out),
        tyres = coalesce(n.tyres, s.tyres), flags = coalesce(n.flags, s.flags),
        updated_at = now()
        from n
       where s.event_id = p_event and s.car_key = n.car_key and s.stop_no = n.stop_no
      returning 1
    ), ins as (
      insert into planner.rival_stops (
        event_id, car_key, stop_no, lap, in_at, out_at, lane_sec, stationary_sec, ve_in, ve_out,
        driver_in, driver_out, compound_in, compound_out, tyres, flags, updated_at)
      select p_event, n.car_key, n.stop_no, n.lap, n.in_at, n.out_at, n.lane_sec, n.stationary_sec,
             n.ve_in, n.ve_out, n.driver_in, n.driver_out, n.compound_in, n.compound_out,
             coalesce(n.tyres, 'unknown'), coalesce(n.flags, '{}'), now()
        from n
       where not exists (select 1 from planner.rival_stops s
                          where s.event_id = p_event and s.car_key = n.car_key and s.stop_no = n.stop_no)
      on conflict (event_id, car_key, stop_no) do nothing
      returning 1
    )
    select count(*) into v_stops from n;
  end if;

  return jsonb_build_object('cars', v_cars, 'stops', v_stops);
end $$;

revoke all on function public.planner_link_candidates(text, text),
  public.planner_link_event(uuid, text),
  public.planner_report_stop(uuid, text, text, int, numeric, jsonb),
  public.planner_report_field(uuid, text, jsonb, jsonb),
  planner.aio_status()
  from public, anon;
grant execute on function public.planner_link_candidates(text, text),
  public.planner_link_event(uuid, text),
  public.planner_report_stop(uuid, text, text, int, numeric, jsonb),
  public.planner_report_field(uuid, text, jsonb, jsonb),
  planner.aio_status()
  to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Push poke (0029's email_outbox_poke, pointed at planner-push)
-- ---------------------------------------------------------------------------

do $$
declare
  v_key text := coalesce(current_setting('apex.planner_push_key', true), '');
begin
  if v_key <> '' and not exists (
    select 1 from vault.secrets where name = 'planner_push_key'
  ) then
    perform vault.create_secret(v_key, 'planner_push_key');
  end if;
end $$;

create or replace function planner.push_poke()
returns boolean language plpgsql volatile security definer set search_path = '' as $fn$
declare
  v_url  text;
  v_auth text;
  v_key  text;
begin
  select push_url, push_auth into v_url, v_auth from planner.push_settings where id;
  if coalesce(v_url, '') = '' then
    return false;
  end if;

  -- Catalogue checks rather than a bare call (see 0029).
  if not exists (
    select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'net' and p.proname = 'http_post'
  ) then
    return false;
  end if;
  if not exists (select 1 from pg_catalog.pg_namespace where nspname = 'vault') then
    return false;
  end if;

  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1'
    into v_key using 'planner_push_key';
  if coalesce(v_key, '') = '' then
    return false;
  end if;

  execute
    'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := $4)'
    using
      v_url,
      pg_catalog.jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || coalesce(v_auth, ''),
        'x-dispatch-key', v_key
      ),
      '{}'::jsonb,
      5000;

  return true;
exception when others then
  -- Deliberately swallowed. The outbox is the contract; this is only a nudge.
  return false;
end;
$fn$;
revoke all on function planner.push_poke() from public, anon, authenticated;
grant execute on function planner.push_poke() to service_role;

-- One poke per INSERT statement that actually added rows (on conflict do
-- nothing still fires statement triggers; the transition table is empty then).
create or replace function planner.notifications_poke()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from inserted) then
    perform planner.push_poke();
  end if;
  return null;
end $$;
revoke all on function planner.notifications_poke() from public, anon, authenticated;

drop trigger if exists notifications_poke on planner.notifications;
create trigger notifications_poke after insert on planner.notifications
  referencing new table as inserted
  for each statement execute function planner.notifications_poke();

-- ---------------------------------------------------------------------------
-- 8. "You're next": a stint goes on track → tell the driver of seq + 1.
--
--    Fires only on the transition into on_track (WHEN clause), inserts only
--    into notifications (no recursion into stints), and the dedupe key makes a
--    re-trigger (undo + redo, drive-through revert) a no-op. Skipped for a
--    guest driver and when the same driver simply carries on (double stint).
-- ---------------------------------------------------------------------------

create or replace function planner.queue_next_up()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_cur_user uuid;
  v_cur_name text;
  v_next_id uuid;
  v_next_driver uuid;
begin
  select s.id, s.driver_id into v_next_id, v_next_driver
    from planner.stints s where s.event_id = new.event_id and s.seq = new.seq + 1;
  if v_next_id is null or v_next_driver is null then
    return null;
  end if;
  select d.user_id into v_user from planner.event_drivers d where d.id = v_next_driver;
  select d.user_id, d.display_name into v_cur_user, v_cur_name
    from planner.event_drivers d where d.id = new.driver_id;
  if v_user is null or v_next_driver = new.driver_id or v_user = v_cur_user then
    return null;
  end if;

  insert into planner.notifications (user_id, event_id, kind, title, body, url, dedupe_key)
  values (v_user, new.event_id, 'next_up', 'You''re next',
          coalesce(v_cur_name, 'Your teammate') || ' is in the car. Your stint starts in about '
            || new.planned_min || ' min.',
          '/#/event/' || new.event_id || '/live',
          'next_up:' || new.id)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;
revoke all on function planner.queue_next_up() from public, anon, authenticated;

drop trigger if exists stints_next_up on planner.stints;
create trigger stints_next_up after update of status on planner.stints
  for each row
  when (new.status = 'on_track' and old.status is distinct from 'on_track')
  execute function planner.queue_next_up();

-- ---------------------------------------------------------------------------
-- 9. "Get ready" + fallback poke, every minute (cron job `planner-notify`).
--
--    Estimated end of the on-track stint = its actual start, else the previous
--    stint's actual end, else (stint 1) the event's actual start — plus its
--    planned_min. All timestamptz, so UTC throughout.
-- ---------------------------------------------------------------------------

create or replace function planner.notify_tick()
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  insert into planner.notifications (user_id, event_id, kind, title, body, url, dedupe_key)
  select d.user_id, e.id, 'get_ready', 'Get ready',
         'You''re in the car in about '
           || greatest(1, ceil(extract(epoch from (x.est_end - now())) / 60))::int
           || ' min (stint ' || n.seq || ').',
         '/#/event/' || e.id || '/live',
         'get_ready:' || n.id
    from planner.events e
    join planner.stints c on c.event_id = e.id and c.status = 'on_track'
    left join planner.stints p on p.event_id = e.id and p.seq = c.seq - 1
    cross join lateral (
      select coalesce(c.actual_start_at, p.actual_end_at,
                      case when c.seq = 1 then e.actual_start_at_utc end)
             + make_interval(mins => c.planned_min) as est_end) x
    join planner.stints n on n.event_id = e.id and n.seq = c.seq + 1
    join planner.event_drivers d on d.id = n.driver_id and d.user_id is not null
    left join planner.event_drivers cd on cd.id = c.driver_id
   where e.status = 'live'
     and x.est_end between now() and now() + interval '10 minutes'
     and n.driver_id is distinct from c.driver_id
     and d.user_id is distinct from cd.user_id
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count;

  -- Fallback: anything still unsent gets another poke (the insert above has
  -- already poked if it added rows).
  if v_n = 0 and exists (select 1 from planner.notifications
                          where sent_at is null and attempts < 5
                            and created_at > now() - interval '1 hour') then
    perform planner.push_poke();
  end if;

  delete from planner.notifications where created_at < now() - interval '14 days';
  return v_n;
end $$;
revoke all on function planner.notify_tick() from public, anon, authenticated;
grant execute on function planner.notify_tick() to service_role;

select cron.schedule('planner-notify', '* * * * *', $job$ select planner.notify_tick(); $job$);
