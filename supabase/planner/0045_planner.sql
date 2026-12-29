-- =============================================================================
-- 0045_planner.sql — the Stint Planner schema, copied into AIO's migration
-- history so the two apps share one timeline. The SQL below is byte-for-byte
-- the planner repo's supabase/migrations/0001_planner.sql (only these header
-- comments differ). It was applied live as version `0045_planner` on
-- 2026-10-27. NOT re-runnable: plain `create table` / `create policy`.
-- =============================================================================

-- =============================================================================
-- 0001_planner.sql — Apex & Chill Stint Planner, v1
-- -----------------------------------------------------------------------------
-- Everything lives in its own `planner` schema inside the AIO Supabase project.
-- Nothing here reads, alters or references AIO's `public` tables; the only
-- shared things are Supabase's own auth.users (for user ids) and the
-- supabase_realtime publication (tables are ADDED to it, nothing removed).
--
-- APPLIED live as version `0045_planner` on 2026-10-27, with `planner` added to
-- Settings → API → Exposed schemas.
--
-- Rules (spec §Data model):
--   • members read their team's data
--   • managers write plan/setup (events, lineup, stint plan)
--   • drivers write their own availability
--   • managers + drivers log stints during an event (actual times, tyres…)
-- Team create/join/invite-code changes go through SECURITY DEFINER RPCs.
-- Derived numbers are computed client-side (src/calc.ts); no formulas here.
-- =============================================================================

create schema if not exists planner;

grant usage on schema planner to authenticated;
-- anon gets nothing: every screen needs a signed-in user.

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

create table planner.profiles (
  user_id        uuid primary key references auth.users (id) on delete cascade,
  display_name   text not null check (char_length(display_name) between 1 and 60),
  discord_handle text,
  aio_linked     boolean not null default false,  -- later: AIO link
  created_at     timestamptz not null default now()
);

create table planner.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  invite_code text not null unique,
  created_by  uuid not null references auth.users (id) on delete restrict,
  created_at  timestamptz not null default now()
);

create table planner.team_members (
  team_id   uuid not null references planner.teams (id) on delete cascade,
  user_id   uuid not null references auth.users (id) on delete cascade,
  role      text not null default 'driver' check (role in ('manager', 'driver')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index team_members_user_idx on planner.team_members (user_id);

create table planner.events (
  id                    uuid primary key default gen_random_uuid(),
  team_id               uuid not null references planner.teams (id) on delete cascade,
  name                  text not null check (char_length(name) between 1 and 80),
  track_id              text,                         -- AIO data/trackmaps key
  class                 text,
  car_number            text,
  start_at_utc          timestamptz not null,         -- planned green flag
  actual_start_at_utc   timestamptz,                  -- stamped by "Start race"
  length_min            integer not null check (length_min between 10 and 2880),
  planned_stint_min     integer not null check (planned_stint_min between 5 and 600),
  tyre_allocation       integer not null default 0 check (tyre_allocation >= 0),
  min_drivers_per_hour  integer not null default 2 check (min_drivers_per_hour >= 0),
  max_continuous_min    integer not null default 180 check (max_continuous_min > 0),
  strategy              text check (strategy in ('singles', 'doubles', 'triples', 'triples_doubles_ends')),
  tyres_left_override   integer check (tyres_left_override >= 0),
  status                text not null default 'draft' check (status in ('draft', 'live', 'finished')),
  created_at            timestamptz not null default now()
);
create index events_team_idx on planner.events (team_id);

create table planner.event_drivers (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references planner.events (id) on delete cascade,
  user_id      uuid references auth.users (id) on delete set null,  -- null = guest
  display_name text not null check (char_length(display_name) between 1 and 60),
  sort         integer not null default 0,
  unique (event_id, user_id)
);
create index event_drivers_event_idx on planner.event_drivers (event_id);

create table planner.availability (
  event_id   uuid not null references planner.events (id) on delete cascade,
  driver_id  uuid not null references planner.event_drivers (id) on delete cascade,
  hour_index integer not null check (hour_index >= 0 and hour_index < 48),
  value      text not null check (value in ('Y', 'M', 'N')),
  primary key (driver_id, hour_index)
);
create index availability_event_idx on planner.availability (event_id);

create table planner.stints (
  id               uuid primary key default gen_random_uuid(),
  event_id         uuid not null references planner.events (id) on delete cascade,
  seq              integer not null check (seq >= 1),
  driver_id        uuid references planner.event_drivers (id) on delete set null,
  planned_min      integer not null check (planned_min between 1 and 600),
  planned_tyre_set integer check (planned_tyre_set >= 1),
  actual_start_at  timestamptz,
  actual_end_at    timestamptz,
  laps             integer check (laps >= 0),
  pit_seconds      numeric(6,1) check (pit_seconds >= 0),
  fuel_added       numeric(6,1) check (fuel_added >= 0),
  tyre_change      text check (tyre_change in ('none', 'new4', 'fronts', 'rears', 'left', 'right')),
  extra_tyres      integer not null default 0 check (extra_tyres between 0 and 8),
  status           text not null default 'planned' check (status in ('planned', 'on_track', 'done')),
  engineer_id      uuid references planner.event_drivers (id) on delete set null,
  notes            text,
  source           text not null default 'manual' check (source in ('manual', 'telemetry')),
  telemetry_ref    text,                               -- later: AIO team_relay ref
  updated_at       timestamptz not null default now(),
  unique (event_id, seq) deferrable initially deferred
);
create index stints_event_idx on planner.stints (event_id);

-- -----------------------------------------------------------------------------
-- Membership helpers (SECURITY DEFINER so policies don't recurse through RLS)
-- -----------------------------------------------------------------------------

create or replace function planner.is_member(p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from planner.team_members m
                 where m.team_id = p_team and m.user_id = auth.uid());
$$;

create or replace function planner.is_manager(p_team uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from planner.team_members m
                 where m.team_id = p_team and m.user_id = auth.uid() and m.role = 'manager');
$$;

create or replace function planner.event_team(p_event uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select e.team_id from planner.events e where e.id = p_event;
$$;

create or replace function planner.shares_team(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from planner.team_members a
                 join planner.team_members b on a.team_id = b.team_id
                 where a.user_id = auth.uid() and b.user_id = p_user);
$$;

revoke all on function planner.is_member(uuid), planner.is_manager(uuid),
  planner.event_team(uuid), planner.shares_team(uuid) from public;
grant execute on function planner.is_member(uuid), planner.is_manager(uuid),
  planner.event_team(uuid), planner.shares_team(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Row level security
-- -----------------------------------------------------------------------------

alter table planner.profiles      enable row level security;
alter table planner.teams         enable row level security;
alter table planner.team_members  enable row level security;
alter table planner.events        enable row level security;
alter table planner.event_drivers enable row level security;
alter table planner.availability  enable row level security;
alter table planner.stints        enable row level security;

grant select, insert, update, delete on all tables in schema planner to authenticated;

-- profiles: yourself and people you share a team with
create policy profiles_read on planner.profiles for select to authenticated
  using (user_id = auth.uid() or planner.shares_team(user_id));
create policy profiles_insert on planner.profiles for insert to authenticated
  with check (user_id = auth.uid());
create policy profiles_update on planner.profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- teams: created via planner.create_team(); members read, managers rename/delete
create policy teams_read on planner.teams for select to authenticated
  using (planner.is_member(id));
create policy teams_update on planner.teams for update to authenticated
  using (planner.is_manager(id)) with check (planner.is_manager(id));
create policy teams_delete on planner.teams for delete to authenticated
  using (planner.is_manager(id));

-- team_members: joined via planner.join_team(); managers change roles and
-- remove anyone; anyone can leave (delete their own row)
create policy members_read on planner.team_members for select to authenticated
  using (planner.is_member(team_id));
create policy members_update on planner.team_members for update to authenticated
  using (planner.is_manager(team_id)) with check (planner.is_manager(team_id));
create policy members_delete on planner.team_members for delete to authenticated
  using (planner.is_manager(team_id) or user_id = auth.uid());

-- events: members read; managers create/delete; members may update (the guard
-- trigger below limits non-managers to the race-day columns)
create policy events_read on planner.events for select to authenticated
  using (planner.is_member(team_id));
create policy events_insert on planner.events for insert to authenticated
  with check (planner.is_manager(team_id));
create policy events_update on planner.events for update to authenticated
  using (planner.is_member(team_id)) with check (planner.is_member(team_id));
create policy events_delete on planner.events for delete to authenticated
  using (planner.is_manager(team_id));

-- event_drivers (lineup): members read, managers write
create policy drivers_read on planner.event_drivers for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));
create policy drivers_write on planner.event_drivers for all to authenticated
  using (planner.is_manager(planner.event_team(event_id)))
  with check (planner.is_manager(planner.event_team(event_id)));

-- availability: members read; a driver writes their own row, managers any row
create policy avail_read on planner.availability for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));
create policy avail_write on planner.availability for all to authenticated
  using (
    planner.is_manager(planner.event_team(event_id))
    or exists (select 1 from planner.event_drivers d
               where d.id = driver_id and d.event_id = availability.event_id and d.user_id = auth.uid()))
  with check (
    planner.is_manager(planner.event_team(event_id))
    or exists (select 1 from planner.event_drivers d
               where d.id = driver_id and d.event_id = availability.event_id and d.user_id = auth.uid()));

-- stints: members read; managers insert/delete (the plan); members update
-- (logging) — the guard trigger keeps drivers off the plan columns
create policy stints_read on planner.stints for select to authenticated
  using (planner.is_member(planner.event_team(event_id)));
create policy stints_insert on planner.stints for insert to authenticated
  with check (planner.is_manager(planner.event_team(event_id)));
create policy stints_update on planner.stints for update to authenticated
  using (planner.is_member(planner.event_team(event_id)))
  with check (planner.is_member(planner.event_team(event_id)));
create policy stints_delete on planner.stints for delete to authenticated
  using (planner.is_manager(planner.event_team(event_id)));

-- -----------------------------------------------------------------------------
-- Guards: what a non-manager may change on race day
-- -----------------------------------------------------------------------------

create or replace function planner.guard_event_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if planner.is_manager(old.team_id) then return new; end if;
  -- drivers: race-day fields only
  if (new.team_id, new.name, new.track_id, new.class, new.car_number, new.start_at_utc,
      new.length_min, new.planned_stint_min, new.tyre_allocation, new.min_drivers_per_hour,
      new.max_continuous_min, new.strategy)
     is distinct from
     (old.team_id, old.name, old.track_id, old.class, old.car_number, old.start_at_utc,
      old.length_min, old.planned_stint_min, old.tyre_allocation, old.min_drivers_per_hour,
      old.max_continuous_min, old.strategy) then
    raise exception 'Only a team manager can change the event setup' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger events_guard before update on planner.events
  for each row execute function planner.guard_event_update();

create or replace function planner.guard_stint_update()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if planner.is_manager(planner.event_team(old.event_id)) then return new; end if;
  if (new.event_id, new.seq, new.driver_id, new.planned_min, new.planned_tyre_set)
     is distinct from
     (old.event_id, old.seq, old.driver_id, old.planned_min, old.planned_tyre_set) then
    raise exception 'Only a team manager can change the stint plan' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger stints_guard before update on planner.stints
  for each row execute function planner.guard_stint_update();

-- -----------------------------------------------------------------------------
-- Team RPCs: create, join by invite code, new code
-- -----------------------------------------------------------------------------

create or replace function planner.new_invite_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- no 0/O/1/I
  code text;
begin
  loop
    code := '';
    for i in 1..8 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from planner.teams t where t.invite_code = code);
  end loop;
  return code;
end $$;

create or replace function planner.create_team(p_name text)
returns planner.teams language plpgsql security definer set search_path = '' as $$
declare t planner.teams;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into planner.teams (name, invite_code, created_by)
    values (trim(p_name), planner.new_invite_code(), auth.uid())
    returning * into t;
  insert into planner.team_members (team_id, user_id, role) values (t.id, auth.uid(), 'manager');
  return t;
end $$;

create or replace function planner.join_team(p_code text)
returns planner.teams language plpgsql security definer set search_path = '' as $$
declare t planner.teams;
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into t from planner.teams where invite_code = upper(trim(p_code));
  if not found then raise exception 'No team with that invite code' using errcode = 'P0002'; end if;
  insert into planner.team_members (team_id, user_id, role)
    values (t.id, auth.uid(), 'driver')
    on conflict (team_id, user_id) do nothing;
  return t;
end $$;

create or replace function planner.rotate_invite_code(p_team uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare code text;
begin
  if not planner.is_manager(p_team) then
    raise exception 'Only a team manager can change the invite code' using errcode = '42501';
  end if;
  code := planner.new_invite_code();
  update planner.teams set invite_code = code where id = p_team;
  return code;
end $$;

revoke all on function planner.new_invite_code(), planner.create_team(text),
  planner.join_team(text), planner.rotate_invite_code(uuid) from public;
grant execute on function planner.create_team(text), planner.join_team(text),
  planner.rotate_invite_code(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Realtime: the live view subscribes to these (RLS applies to what is sent)
-- -----------------------------------------------------------------------------

alter table planner.events        replica identity full;
alter table planner.event_drivers replica identity full;
alter table planner.availability  replica identity full;
alter table planner.stints        replica identity full;

alter publication supabase_realtime add table
  planner.events, planner.event_drivers, planner.availability, planner.stints;
