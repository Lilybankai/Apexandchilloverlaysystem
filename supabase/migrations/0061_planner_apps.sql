-- 0061_planner_apps.sql — the stint planner inside the Apex desktop and phone apps
-- (mobile/docs/PLANNER.md). Apply after the planner's own 0045_planner and
-- 0046_planner_link, and after 0055 to 0060. Additive and re-runnable.
--
--   One team      planner_open() mirrors an Apex team into the planner. For such a
--                 team planner.is_member() reads public.team_members itself, so
--                 joining, leaving and being removed count at once. Nothing is
--                 hooked onto the Apex team tables: there is no trigger that could
--                 stop somebody joining or leaving. planner.team_members is then
--                 only the list the apps show, plus who was made a manager.
--   Telling       planner_send() and planner_ask_hours(), managers only. A race
--                 running early or late tells the driver whose start has moved.
--   Alert key     'plan': on by default, off in the quiet role.
--   Estimates     the average of the real stints, once there is one.
--
-- Functions copied from 0045, 0046, 0055 and 0059 carry only the change named above
-- each one.

begin;
set local lock_timeout = '5s';

/* ========================================================================== */
/*  Tables                                                                    */
/* ========================================================================== */

-- Null for a planner team that was made in the planner itself. Those are untouched.
alter table planner.teams add column if not exists apex_team_id uuid
  unique references public.teams (id) on delete cascade;

-- `on delete restrict` meant nobody who had made a planner team could delete their
-- account. Now that opening the planner makes one, that would be most drivers.
alter table planner.teams alter column created_by drop not null;
alter table planner.teams drop constraint if exists teams_created_by_fkey;
alter table planner.teams add constraint teams_created_by_fkey
  foreign key (created_by) references auth.users (id) on delete set null;

-- A manager may rename a team and change roles. The link to the Apex team, which
-- decides who gets in, is not theirs to move.
revoke update on planner.teams, planner.team_members from authenticated;
grant update (name) on planner.teams to authenticated;
grant update (role) on planner.team_members to authenticated;

-- The clock an alert is written in. Set by the driver's own apps.
alter table planner.team_members add column if not exists tz text;

alter table planner.events
  add column if not exists basis   jsonb check (jsonb_typeof(basis) = 'object' and length(basis::text) <= 1000),
  add column if not exists notes   text  check (char_length(notes) <= 1000),
  add column if not exists sent_at timestamptz;

-- What each driver was last told: when each of their turns starts, as planned and as
-- it looked at the time. Read and written only by the functions below.
create table if not exists planner.told_starts (
  event_id   uuid not null references planner.events (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  planned_at timestamptz not null,
  said_at    timestamptz not null,
  told_at    timestamptz not null default now(),
  primary key (event_id, user_id, planned_at)
);
create index if not exists told_starts_user_idx on planner.told_starts (user_id);
alter table planner.told_starts enable row level security;
revoke all on planner.told_starts from public, anon, authenticated;

/* ========================================================================== */
/*  Who is in the team                                                        */
/* ========================================================================== */

create or replace function planner.has_member(p_team uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from planner.teams t
     where t.id = p_team
       and case when t.apex_team_id is null
             then exists (select 1 from planner.team_members m where m.team_id = t.id and m.user_id = p_user)
             else exists (select 1 from public.team_members a where a.team_id = t.apex_team_id and a.user_id = p_user)
           end);
$$;

-- The Apex owner always manages. Anyone else keeps a role they were given, but not
-- through leaving and joining again.
create or replace function planner.has_manager(p_team uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from planner.teams t
      left join planner.team_members m on m.team_id = t.id and m.user_id = p_user
      left join public.team_members a on a.team_id = t.apex_team_id and a.user_id = p_user
     where t.id = p_team
       and case when t.apex_team_id is null then m.role = 'manager'
             else a.role = 'owner' or (m.role = 'manager' and m.joined_at >= a.joined_at) end);
$$;

create or replace function planner.is_member(p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select planner.has_member(p_team, auth.uid());
$$;

create or replace function planner.is_manager(p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select planner.has_manager(p_team, auth.uid());
$$;

create or replace function planner.shares_team(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from planner.team_members a
                 join planner.team_members b on a.team_id = b.team_id
                 where a.user_id = auth.uid() and b.user_id = p_user
                   and planner.has_member(a.team_id, a.user_id) and planner.has_member(b.team_id, b.user_id));
$$;

-- From 0045, plus is_member: being in the lineup is not the same as being in the team.
drop policy if exists avail_write on planner.availability;
create policy avail_write on planner.availability for all to authenticated
  using (
    planner.is_manager(planner.event_team(event_id))
    or (planner.is_member(planner.event_team(event_id))
        and exists (select 1 from planner.event_drivers d
                     where d.id = driver_id and d.event_id = availability.event_id and d.user_id = auth.uid())))
  with check (
    planner.is_manager(planner.event_team(event_id))
    or (planner.is_member(planner.event_team(event_id))
        and exists (select 1 from planner.event_drivers d
                     where d.id = driver_id and d.event_id = availability.event_id and d.user_id = auth.uid())));

-- From 0045, plus the new columns.
create or replace function planner.guard_event_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if planner.is_manager(old.team_id) then return new; end if;
  -- drivers: race-day fields only
  if (new.team_id, new.name, new.track_id, new.class, new.car_number, new.start_at_utc,
      new.length_min, new.planned_stint_min, new.tyre_allocation, new.min_drivers_per_hour,
      new.max_continuous_min, new.strategy, new.basis, new.notes, new.sent_at)
     is distinct from
     (old.team_id, old.name, old.track_id, old.class, old.car_number, old.start_at_utc,
      old.length_min, old.planned_stint_min, old.tyre_allocation, old.min_drivers_per_hour,
      old.max_continuous_min, old.strategy, old.basis, old.notes, old.sent_at) then
    raise exception 'Only a team manager can change the event setup' using errcode = '42501';
  end if;
  return new;
end $$;

-- From 0045, except that a race being deleted is let go. Its drivers go first, which
-- clears them from the stints, and refusing that would stop an Apex team or an
-- account from being deleted.
create or replace function planner.guard_stint_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_team uuid := planner.event_team(old.event_id);
begin
  new.updated_at := now();
  if v_team is null or planner.is_manager(v_team) then return new; end if;
  if (new.event_id, new.seq, new.driver_id, new.planned_min, new.planned_tyre_set)
     is distinct from
     (old.event_id, old.seq, old.driver_id, old.planned_min, old.planned_tyre_set) then
    raise exception 'Only a team manager can change the stint plan' using errcode = '42501';
  end if;
  return new;
end $$;

-- From 0045. The way into a mirrored team is the Apex team.
create or replace function planner.join_team(p_code text)
returns planner.teams language plpgsql security definer set search_path = '' as $$
declare t planner.teams;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into t from planner.teams where invite_code = upper(trim(p_code)) and apex_team_id is null;
  if not found then raise exception 'No team with that invite code' using errcode = 'P0002'; end if;
  insert into planner.team_members (team_id, user_id, role)
    values (t.id, auth.uid(), 'driver')
    on conflict (team_id, user_id) do nothing;
  return t;
end $$;

-- Make or refresh the planner side of an Apex team. `p_tz` ('Europe/London') is
-- optional: without one, alerts give their times in UTC and say so.
create or replace function public.planner_open(p_team uuid, p_tz text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_id   uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  select left(coalesce(nullif(btrim(t.name), ''), 'Team'), 60) into v_name
    from public.teams t
    join public.team_members a on a.team_id = t.id and a.user_id = v_uid
   where t.id = p_team;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_member');
  end if;

  -- Two people opening it at once must not make two teams.
  perform pg_advisory_xact_lock(hashtextextended('planner_open:' || p_team::text, 0));
  select t.id into v_id from planner.teams t where t.apex_team_id = p_team;
  if v_id is null then
    insert into planner.teams (name, invite_code, created_by, apex_team_id)
    values (v_name, planner.new_invite_code(), v_uid, p_team) returning id into v_id;
  else
    update planner.teams t set name = v_name where t.id = v_id and t.name <> v_name;
  end if;

  delete from planner.team_members m
   where m.team_id = v_id
     and not exists (select 1 from public.team_members a where a.team_id = p_team and a.user_id = m.user_id);
  insert into planner.team_members as m (team_id, user_id, role, joined_at)
  select v_id, a.user_id, case a.role when 'owner' then 'manager' else 'driver' end, a.joined_at
    from public.team_members a where a.team_id = p_team
  on conflict (team_id, user_id) do update
     set role = case when m.joined_at < excluded.joined_at then excluded.role else 'manager' end,
         joined_at = excluded.joined_at
   where m.joined_at < excluded.joined_at or (excluded.role = 'manager' and m.role <> 'manager');

  if length(p_tz) between 1 and 64 then
    begin
      perform now() at time zone p_tz;
      update planner.team_members m set tz = p_tz where m.user_id = v_uid and m.tz is distinct from p_tz;
    exception when invalid_parameter_value then null; -- not a zone we know
    end;
  end if;

  return jsonb_build_object('ok', true, 'team_id', v_id,
    'role', case when planner.has_manager(v_id, v_uid) then 'manager' else 'driver' end);
end $$;

/* ========================================================================== */
/*  When each stint starts                                                    */
/* ========================================================================== */

-- The same sums as the apps (planner-calc): planned times count planned stint
-- lengths from the planned start, estimates count the average real stint from the
-- last start we know. One difference: a stint under half the planned length (a
-- crash, a wrong tap) is left out of the average, because an alert cannot be taken
-- back. `avg_len` is null until there is a real stint.
create or replace function planner.stint_times(p_event uuid)
returns table (seq int, driver_id uuid, status text, planned_at timestamptz, est_at timestamptz,
               flag_at timestamptz, avg_len interval)
language sql stable security definer set search_path = '' as $$
  with ev as (
    select e.start_at_utc, e.actual_start_at_utc, make_interval(mins => e.planned_stint_min) as len,
           make_interval(mins => e.length_min) as race
      from planner.events e where e.id = p_event
  ), s as (
    select x.seq, x.driver_id, x.status, row_number() over w as n,
           coalesce(x.actual_start_at, case when row_number() over w = 1 then ev.actual_start_at_utc end) as own_start,
           coalesce(x.actual_end_at, case when x.status = 'done' then lead(x.actual_start_at) over w end) as ended
      from planner.stints x, ev where x.event_id = p_event
    window w as (order by x.seq)
  ), k as (
    select s.*, coalesce(s.own_start, lag(s.ended) over (order by s.n)) as began from s
  ), a as (
    select avg(k.ended - k.began) as len from k, ev
     where k.status = 'done' and k.ended - k.began >= ev.len / 2
  ), base as (
    select coalesce(max(k.n), 1) as n, coalesce(max(k.began), max(ev.start_at_utc)) as at,
           coalesce(min(k.began) filter (where k.n = 1), max(ev.start_at_utc)) as start
      from ev left join k on k.began is not null
  )
  select k.seq, k.driver_id, k.status, ev.start_at_utc + (k.n - 1) * ev.len,
         coalesce(k.began, base.at + (k.n - base.n) * coalesce(a.len, ev.len)),
         base.start + ev.race, a.len
    from k, ev, a, base order by k.seq;
$$;

-- "Sat 21:10" on this driver's own clock.
create or replace function planner.clock(p_user uuid, p_at timestamptz, p_format text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select to_char(p_at at time zone m.tz, p_format) from planner.team_members m
      where m.user_id = p_user and m.tz is not null limit 1),
    to_char(p_at at time zone 'UTC', p_format) || ' UTC');
$$;

/* ========================================================================== */
/*  Telling the team                                                          */
/* ========================================================================== */

-- Has a phone with this alert on, or the web planner's own notices.
create or replace function planner.can_reach(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from planner.push_subscriptions s where s.user_id = p_user)
      or (exists (select 1 from public.companion_devices d where d.user_id = p_user)
          and public.companion_wants(p_user, 'plan'));
$$;

create or replace function planner.tell(p_user uuid, p_event uuid, p_kind text, p_body text)
returns void language sql security definer set search_path = '' as $$
  insert into planner.notifications (user_id, event_id, kind, title, body, url)
  select p_user, e.id, p_kind, e.name, p_body, '/#/event/' || e.id from planner.events e where e.id = p_event;
$$;

-- May this caller send for this event? Locks it, so a double tap counts once.
-- Null when they may.
create or replace function planner.refuse_sender(p_event uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v_team uuid;
begin
  if auth.uid() is null then return 'not_signed_in'; end if;
  select e.team_id into v_team from planner.events e where e.id = p_event for update;
  -- The same answer whether it does not exist or is another team's.
  if v_team is null or not planner.is_member(v_team) then return 'not_found'; end if;
  if not planner.is_manager(v_team) then return 'not_manager'; end if;
  return null;
end $$;

create or replace function planner.is_over(p_event uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select e.status = 'finished'
      or now() >= coalesce(e.actual_start_at_utc, e.start_at_utc) + make_interval(mins => e.length_min)
    from planner.events e where e.id = p_event;
$$;

-- "Send plan to team". Each driver hears only about their own turns, and only when
-- the plan for them is not what they were last told. `told` counts the drivers an
-- alert can reach, not those without a phone.
create or replace function public.planner_send(p_event uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_no      text := planner.refuse_sender(p_event);
  v_team    uuid := planner.event_team(p_event);
  v_begun   timestamptz;
  v_late    interval;
  v_people  int := 0;
  v_changed int := 0;
  v_told    int := 0;
  p         record;
begin
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;
  if planner.is_over(p_event) then return jsonb_build_object('ok', false, 'reason', 'nothing_changed'); end if;

  -- Turns already begun are no longer news. A stint that has overrun pushes the rest back.
  select coalesce(max(t.planned_at) filter (where t.status <> 'planned'), '-infinity'),
         greatest(interval '0', now() - min(t.est_at) filter (where t.status = 'planned'))
    into v_begun, v_late
    from planner.stint_times(p_event) t;
  if not exists (select 1 from planner.events e where e.id = p_event and e.status = 'live') then
    v_late := interval '0';
  end if;

  for p in
    with t as (
      select x.*, d.user_id, lag(d.user_id) over (order by x.seq) as before
        from planner.stint_times(p_event) x left join planner.event_drivers d on d.id = x.driver_id
    ), turns as (
      -- Stints back to back are one turn in the car.
      select t.user_id, array_agg(t.planned_at order by t.seq) as planned, array_agg(t.est_at order by t.seq) as est,
             array_agg(t.est_at + v_late order by t.seq) filter (where t.est_at + v_late < t.flag_at) as say
        from t
       where t.status = 'planned' and t.user_id is distinct from t.before
         and t.planned_at < (select e.start_at_utc + make_interval(mins => e.length_min) from planner.events e where e.id = p_event)
       group by t.user_id
    ), old as (
      select w.user_id, array_agg(w.planned_at order by w.planned_at) as planned
        from planner.told_starts w where w.event_id = p_event and w.planned_at > v_begun group by w.user_id
    )
    select u.user_id, turns.planned, turns.est, turns.say, old.planned as before
      from (select user_id from turns union select user_id from old) u
      left join turns on turns.user_id = u.user_id
      left join old on old.user_id = u.user_id
     where u.user_id is not null and planner.has_member(v_team, u.user_id)
  loop
    v_people := v_people + 1;
    continue when p.planned is not distinct from p.before;
    v_changed := v_changed + 1;
    perform planner.tell(p.user_id, p_event, 'plan',
      case when p.say is null then 'You have no stints to drive now.'
        else 'Your stints: ' || (select string_agg(planner.clock(p.user_id, x, 'Dy HH24:MI'), ', ' order by x) from unnest(p.say[1:8]) x)
             || case when cardinality(p.say) > 8 then ' and ' || cardinality(p.say) - 8 || ' more' else '' end end);
    if planner.can_reach(p.user_id) then v_told := v_told + 1; end if;
    delete from planner.told_starts w where w.event_id = p_event and w.user_id = p.user_id;
    insert into planner.told_starts (event_id, user_id, planned_at, said_at)
    select p_event, p.user_id, x.planned, x.est from unnest(p.planned, p.est) as x(planned, est);
  end loop;

  if v_changed = 0 then
    return jsonb_build_object('ok', false, 'reason', case v_people when 0 then 'no_drivers' else 'nothing_changed' end);
  end if;
  update planner.events e set sent_at = now() where e.id = p_event;
  return jsonb_build_object('ok', true, 'told', v_told);
end $$;

-- "When can you drive?", to drivers who have not marked a single hour. Once every
-- 6 hours, counted from the last time anybody was asked.
create or replace function public.planner_ask_hours(p_event uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_no     text := planner.refuse_sender(p_event);
  v_team   uuid := planner.event_team(p_event);
  v_people int := 0;
  v_told   int := 0;
  p        record;
begin
  if v_no is not null then return jsonb_build_object('ok', false, 'reason', v_no); end if;
  if planner.is_over(p_event) then return jsonb_build_object('ok', false, 'reason', 'no_drivers'); end if;
  if exists (select 1 from planner.notifications n
              where n.event_id = p_event and n.kind = 'hours' and n.created_at > now() - interval '6 hours') then
    return jsonb_build_object('ok', false, 'reason', 'too_soon');
  end if;
  for p in
    select d.user_id, exists (select 1 from planner.availability a where a.driver_id = d.id) as filled
      from planner.event_drivers d
     where d.event_id = p_event and d.user_id is not null and planner.has_member(v_team, d.user_id)
  loop
    v_people := v_people + 1;
    continue when p.filled;
    perform planner.tell(p.user_id, p_event, 'hours', 'When can you drive?');
    if planner.can_reach(p.user_id) then v_told := v_told + 1; end if;
  end loop;
  if v_people = 0 then return jsonb_build_object('ok', false, 'reason', 'no_drivers'); end if;
  return jsonb_build_object('ok', true, 'told', v_told);
end $$;

-- The race is running early or late: tell a driver whose next turn has moved 15
-- minutes from what they were last told. Only turns they WERE told about, on the
-- same planned time, so changing the plan never rings anyone by itself. It counts
-- from recorded starts, not the clock, so a race nobody is logging stays silent.
create or replace function planner.tell_moved()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in
    select distinct on (e.id, w.user_id) e.id as event_id, w.user_id, w.said_at, t.est_at, t.planned_at, t.flag_at
      from planner.events e
      cross join lateral planner.stint_times(e.id) t
      join planner.event_drivers d on d.id = t.driver_id
      join planner.told_starts w on w.event_id = e.id and w.user_id = d.user_id and w.planned_at = t.planned_at
     where e.status = 'live' and not planner.is_over(e.id)
       and t.status = 'planned' and planner.has_member(e.team_id, w.user_id)
       and exists (select 1 from planner.stints c where c.event_id = e.id and c.status = 'on_track')
     order by e.id, w.user_id, t.planned_at
  loop
    -- Under ten minutes away, "Get ready" says it.
    continue when r.est_at < now() + interval '10 minutes' or r.est_at >= r.flag_at
               or r.est_at - r.said_at between interval '-14 minutes 59 seconds' and interval '14 minutes 59 seconds'
               or exists (select 1 from planner.told_starts w
                           where w.event_id = r.event_id and w.user_id = r.user_id
                             and w.told_at > now() - interval '30 minutes');
    perform planner.tell(r.user_id, r.event_id, 'moved',
      'Your stint is now about ' || planner.clock(r.user_id, r.est_at, 'HH24:MI'));
    update planner.told_starts w set said_at = r.est_at, told_at = now()
     where w.event_id = r.event_id and w.user_id = r.user_id and w.planned_at = r.planned_at;
  end loop;
end $$;

-- From 0046: the average stint instead of the planned one, and nobody who has left
-- the team or whose race is over.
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
  if v_next_id is null or v_next_driver is null or planner.is_over(new.event_id) then
    return null;
  end if;
  select d.user_id into v_user from planner.event_drivers d where d.id = v_next_driver;
  select d.user_id, d.display_name into v_cur_user, v_cur_name
    from planner.event_drivers d where d.id = new.driver_id;
  if v_user is null or v_next_driver = new.driver_id or v_user = v_cur_user
     or not planner.has_member(planner.event_team(new.event_id), v_user) then
    return null;
  end if;

  insert into planner.notifications (user_id, event_id, kind, title, body, url, dedupe_key)
  values (v_user, new.event_id, 'next_up', 'You''re next',
          coalesce(v_cur_name, 'Your teammate') || ' is in the car. Your stint starts in about '
            || coalesce((select round(extract(epoch from t.avg_len) / 60)::int from planner.stint_times(new.event_id) t limit 1),
                        new.planned_min) || ' min.',
          '/#/event/' || new.event_id || '/live',
          'next_up:' || new.id)
  on conflict (dedupe_key) do nothing;
  return null;
end $$;

-- From 0046, with the same changes, and the starts that have moved.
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
             + coalesce((select t.avg_len from planner.stint_times(e.id) t limit 1),
                        make_interval(mins => c.planned_min)) as est_end) x
    join planner.stints n on n.event_id = e.id and n.seq = c.seq + 1
    join planner.event_drivers d on d.id = n.driver_id and d.user_id is not null
    left join planner.event_drivers cd on cd.id = c.driver_id
   where e.status = 'live' and not planner.is_over(e.id)
     and planner.has_member(e.team_id, d.user_id)
     and x.est_end between now() and now() + interval '10 minutes'
     and n.driver_id is distinct from c.driver_id
     and d.user_id is distinct from cd.user_id
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count;

  begin perform planner.tell_moved();
  exception when others then raise warning 'planner.tell_moved (%): %', sqlstate, sqlerrm; end;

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

-- The phone names a track by its slug and the desktop by its map: the same name with
-- the length on the end, measured a few metres apart. Interlagos has '-aut' there too.
create or replace function planner.track_name(p_track text)
returns text language sql immutable set search_path = '' as $$
  select nullif(regexp_replace(lower(trim(coalesce(p_track, ''))), '(-aut)?[-_][0-9]{4,5}$', ''), '');
$$;

-- From 0046, matching tracks by that name.
create or replace function public.planner_link_candidates(p_track_id text, p_car_number text)
returns table (event_id uuid, event_name text, team_name text, track_id text, car_number text,
               start_at_utc timestamptz, status text, linked_session text, match int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_track text := planner.track_name(p_track_id);
  v_car   text := nullif(ltrim(trim(coalesce(p_car_number, '')), '#'), '');
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  return query
  select e.id, e.name, t.name, e.track_id, e.car_number,
         coalesce(e.actual_start_at_utc, e.start_at_utc), e.status, l.session_key,
         ((v_track is not null and planner.track_name(e.track_id) = v_track)::int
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

/* ========================================================================== */
/*  Phone alerts                                                              */
/* ========================================================================== */

-- From 0055. A saved row without 'plan' was saved before it existed: on, unless the
-- role is quiet.
create or replace function public.companion_wants(p_user uuid, p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select coalesce((p.alerts ->> p_kind)::boolean, case p_kind when 'plan' then p.role <> 'quiet' end)
       from public.companion_prefs p where p.user_id = p_user),
    p_kind <> 'fuel_off');
$$;

-- From 0059, plus 'plan'.
create or replace function public.companion_prefs_get()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null
    then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true, 'prefs',
      (select jsonb_build_object('role', p.role, 'alerts', jsonb_build_object('calls', true, 'plan', p.role <> 'quiet') || p.alerts)
         from public.companion_prefs p where p.user_id = auth.uid())) end;
$$;

-- From 0059, plus 'plan'.
create or replace function public.companion_prefs_set(p_role text, p_alerts jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_keys text[] := array['next_up', 'pit_window', 'fuel_off', 'damage_rain',
                         'result_ready', 'lap_beaten', 'new_setup', 'race_soon', 'calls', 'plan'];
  v_on   text[];
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_role is null or p_role not in ('driver', 'engineer', 'quiet', 'custom') then
    return jsonb_build_object('ok', false, 'reason', 'bad_role');
  end if;
  if p_alerts is null or jsonb_typeof(p_alerts) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_alerts');
  end if;
  if exists (select 1 from jsonb_each(p_alerts) e
              where e.key <> all (v_keys) or jsonb_typeof(e.value) <> 'boolean') then
    return jsonb_build_object('ok', false, 'reason', 'bad_alerts');
  end if;
  -- A key left out takes the role's own default, so a stored row is always whole.
  v_on := case p_role
    when 'engineer' then array['next_up', 'pit_window', 'fuel_off', 'damage_rain', 'race_soon']
    when 'quiet'    then array['next_up', 'race_soon']
    else array['next_up', 'pit_window', 'damage_rain', 'result_ready', 'lap_beaten', 'new_setup', 'race_soon']
  end;
  -- 'calls' is on in every role. A phone from before it existed cannot send it, and
  -- must not switch it back on for somebody who turned it off elsewhere.
  if coalesce((select (p.alerts ->> 'calls')::boolean from public.companion_prefs p
                where p.user_id = v_uid), true) then
    v_on := v_on || 'calls'::text;
  end if;
  -- 'plan' is on except in quiet. A phone that cannot send it keeps what was chosen.
  if p_role <> 'quiet' and (public.companion_wants(v_uid, 'plan')
       or (p_role <> 'custom' and exists (select 1 from public.companion_prefs p
                                           where p.user_id = v_uid and p.role = 'quiet'))) then
    v_on := v_on || 'plan'::text;
  end if;
  insert into public.companion_prefs (user_id, role, alerts)
  select v_uid, p_role, jsonb_object_agg(k, k = any (v_on)) || p_alerts from unnest(v_keys) k
  on conflict (user_id) do update
    set role = excluded.role, alerts = excluded.alerts, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- From 0055, plus the planner's three new notices under their own key.
create or replace function public.companion_scan_plan()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  n record;
begin
  if to_regclass('planner.notifications') is null then return; end if;
  for n in
    select x.id, x.user_id, x.kind, x.title, x.body, coalesce('?event=' || x.event_id, '') as race
      from planner.notifications x
     where x.kind in ('next_up', 'get_ready', 'plan', 'hours', 'moved')
       and x.created_at > now() - interval '15 minutes'
       and x.created_at >= (select c.since from public.companion_cursors c where c.name = 'plan')
  loop
    if n.kind in ('next_up', 'get_ready') then
      perform public.companion_enqueue(n.user_id, 'next_up', 'plan:' || n.id,
        'You''re in next', n.body, '/team/stints' || n.race, interval '15 minutes');
    else
      perform public.companion_enqueue(n.user_id, 'plan', 'plan:' || n.id, n.title, n.body,
        case n.kind when 'hours' then '/team/hours' else '/team/stints' end || n.race,
        case n.kind when 'moved' then interval '30 minutes' else interval '12 hours' end);
    end if;
  end loop;
end $$;

-- From 0059: a stale row in planner.team_members is not membership.
create or replace function public.companion_next_answer(p_stint uuid, p_answer text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  s      record;
  r      public.companion_next_ready%rowtype;
  m      record;
  v_n    int := 1;
  v_told boolean := false;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_answer is null or p_answer not in ('ready', 'cannot') then
    return jsonb_build_object('ok', false, 'reason', 'bad_answer');
  end if;
  if to_regclass('planner.stints') is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  -- One answer at a time per stint, so the count below is right.
  perform pg_advisory_xact_lock(hashtextextended('companion_next:' || p_stint::text, 0));

  select n.status, e.id as event_id, e.team_id, e.name as event_name, e.status as event_status,
         d.user_id, d.display_name,
         exists (select 1 from planner.stints c
                  where c.event_id = n.event_id and c.seq = n.seq - 1 and c.status = 'on_track') as is_next
    into s
    from planner.stints n
    join planner.events e on e.id = n.event_id
    join planner.team_members t on t.team_id = e.team_id and t.user_id = v_uid
    left join planner.event_drivers d on d.id = n.driver_id
   where n.id = p_stint and planner.is_member(e.team_id);
  -- The same answer whether it does not exist or is another team's.
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if s.status <> 'planned' or s.event_status <> 'live' then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  if s.user_id is distinct from v_uid or not s.is_next then
    return jsonb_build_object('ok', false, 'reason', 'not_next');
  end if;

  perform public.companion_call_over(v_uid, p_stint);
  select * into r from public.companion_next_ready x where x.stint_id = p_stint;
  if found then
    if r.user_id = v_uid and r.answer = p_answer then
      return jsonb_build_object('ok', true);
    end if;
    -- Every change rings the team. Nobody changes their mind this often.
    if r.changes >= 10 then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
    v_n := r.changes + 1;
  end if;
  insert into public.companion_next_ready as x (stint_id, event_id, user_id, answer, changes)
  values (p_stint, s.event_id, v_uid, p_answer, v_n)
  on conflict (stint_id) do update
    set user_id = excluded.user_id, answer = excluded.answer, changes = excluded.changes, answered_at = now();
  delete from public.companion_next_ready x where x.answered_at < now() - interval '30 days';

  -- The rest of the planner team, except anyone who is driving right now.
  begin
    update public.companion_push_outbox o set status = 'skipped', error = 'changed their mind'
     where o.status = 'pending' and o.event_key like 'ready:' || p_stint || ':%';
    for m in
      select t.user_id from planner.team_members t
       where t.team_id = s.team_id and t.user_id <> v_uid and planner.has_member(t.team_id, t.user_id)
         and not exists (select 1 from public.team_relay o
                          where o.user_id = t.user_id and o.published_at > now() - interval '90 seconds')
         and not exists (select 1 from public.driver_relay o
                          where o.user_id = t.user_id and o.published_at > now() - interval '90 seconds')
    loop
      v_told := public.companion_enqueue_call(m.user_id, 'ready:' || p_stint || ':' || v_n,
        public.companion_clean(s.display_name, 24)
          || case p_answer when 'ready' then ' is ready' else ' can''t make the next stint' end,
        case p_answer when 'ready' then 'Next in the car at ' || public.companion_clean(s.event_name, 60) || '.'
                      else 'Somebody else needs to get in. Check the plan.' end,
        jsonb_build_object('url', '/team/stints', 'tag', 'ready:' || p_stint),
        now() + interval '15 minutes') or v_told;
    end loop;
    if v_told then perform public.companion_push_wake(); end if;
  exception when others then raise warning 'companion_next_answer alerts (%): %', sqlstate, sqlerrm; end;
  return jsonb_build_object('ok', true);
end $$;

-- From 0059, the same.
create or replace function public.companion_next_answers()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_rows jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if to_regclass('planner.stints') is null then
    return jsonb_build_object('ok', true, 'answers', '[]'::jsonb);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'team_id', e.team_id, 'event_id', e.id, 'stint_id', n.id, 'seq', n.seq,
           'user_id', r.user_id, 'name', public.companion_clean(d.display_name, 24),
           'answer', r.answer, 'answered_at', r.answered_at) order by r.answered_at desc), '[]'::jsonb)
    into v_rows
    from planner.team_members t
    join planner.events e on e.team_id = t.team_id and e.status = 'live'
    join public.companion_next_ready r on r.event_id = e.id
    join planner.stints n on n.id = r.stint_id and n.status = 'planned'
    join planner.event_drivers d on d.id = n.driver_id and d.user_id = r.user_id
   where t.user_id = v_uid and planner.is_member(t.team_id);
  return jsonb_build_object('ok', true, 'answers', v_rows);
end $$;

/* ========================================================================== */
/*  Who may call what                                                         */
/* ========================================================================== */
-- Default privileges in `public` give new functions to anon and authenticated by name.
revoke all on function
  planner.has_member(uuid, uuid), planner.has_manager(uuid, uuid), planner.stint_times(uuid),
  planner.clock(uuid, timestamptz, text), planner.can_reach(uuid), planner.tell(uuid, uuid, text, text),
  planner.refuse_sender(uuid), planner.is_over(uuid), planner.tell_moved(), planner.track_name(text),
  public.planner_open(uuid, text), public.planner_send(uuid), public.planner_ask_hours(uuid)
from public, anon, authenticated;
grant execute on function
  public.planner_open(uuid, text), public.planner_send(uuid), public.planner_ask_hours(uuid)
to authenticated;

notify pgrst, 'reload schema';
commit;
