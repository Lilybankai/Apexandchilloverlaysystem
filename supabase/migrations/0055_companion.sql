-- 0055_companion.sql — the phone companion app's half of the cloud.
--
-- The contract both sides are built to is mobile/docs/CONTRACT.md. In short:
--
--   PC presence      the desktop calls pc_sync() (30 s idle, 3 s on track). One
--                    call stores "this PC is open and doing this" and hands back
--                    whatever a phone has asked of it.
--   Commands         a phone asks for one of FOUR things: install a setup, turn
--                    the overlays on or off, make a pit call, send a message.
--                    A teammate may only do the last two. The payload is rebuilt
--                    here from known fields, so nothing a phone invents reaches a
--                    PC, whatever the phone sends.
--   Alerts           push notifications. Built here in SQL from things the cloud
--                    already knows, queued in companion_push_outbox, and sent by
--                    supabase/functions/companion-push through Expo.
--   Reads            my_results() / event_result(): event_results has no read
--                    policy, so a driver needs a door to their own races.
--
-- ── It only reads what other features own ──────────────────────────────────
-- Alerts come from notification_events, event_results, setups, team_relay and
-- planner.notifications. None of those is written to here: the Discord fan-out
-- still owns fanned_out_at and the planner's web push still owns sent_at.
--
-- ── No old news ────────────────────────────────────────────────────────────
-- companion_cursors is stamped when this file is FIRST applied and every source
-- ignores anything older. Re-applying never moves it.
--
-- ── Harmless before it is configured ───────────────────────────────────────
-- The minute cron calls companion_push_poke(), which does nothing at all until
-- the vault holds 'companion_push_key' AND somebody has registered a phone, and
-- calls the edge function only when a push is actually due.
--
-- The key: the function reads COMPANION_PUSH_KEY from its secrets, the poke
-- reads the same value from the vault. The value is NOT in this file. Either
-- prepend   set local apex.companion_push_key = '<value>';   when applying, or
-- run       select vault.create_secret('<value>', 'companion_push_key');  later.
--
-- Tables: RLS on with no policies and no grants. Every door is an RPC.
-- Re-runnable.
--
-- Verify after applying:
--   select proname, proacl from pg_proc where proname ~ '^(companion_|pc_|my_pcs|my_results|event_result$)';
--   select jobname, schedule from cron.job where jobname like 'apex-companion%';
--   select public.companion_push_poke();   -- false until configured

begin;
-- The foreign keys below take a brief lock on auth.users. Give up rather than
-- queue every sign-in behind a slow transaction.
set local lock_timeout = '5s';

/* ========================================================================== */
/*  Tables                                                                    */
/* ========================================================================== */

-- Keyed on user AND pc: the id is chosen by the client, so on its own it would
-- let one account overwrite another's row. fillfactor leaves room for the
-- every-3-seconds update to stay on its page (HOT), touching no index.
create table if not exists public.pc_presence (
  user_id      uuid not null references auth.users(id) on delete cascade,
  pc_id        uuid not null,
  state        jsonb not null default '{}'::jsonb,
  closing      boolean not null default false,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, pc_id)
) with (fillfactor = 50);

create table if not exists public.companion_commands (
  id           uuid primary key default gen_random_uuid(),
  from_user    uuid not null references auth.users(id) on delete cascade,
  to_user      uuid not null references auth.users(id) on delete cascade,
  client_id    uuid,
  kind         text not null check (kind in ('setup_install', 'overlays', 'pit_call', 'message')),
  payload      jsonb not null,
  status       text not null default 'pending'
               check (status in ('pending', 'delivered', 'done', 'failed',
                                 'confirmed', 'declined', 'superseded')),
  result       text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  delivered_at timestamptz,
  answered_at  timestamptz
);
create unique index if not exists companion_commands_client_idx
  on public.companion_commands (from_user, client_id);
create index if not exists companion_commands_from_idx
  on public.companion_commands (from_user, created_at desc);
create index if not exists companion_commands_to_idx
  on public.companion_commands (to_user, created_at desc);
-- What pc_sync probes on every call: almost always an empty range.
create index if not exists companion_commands_open_idx
  on public.companion_commands (to_user, expires_at)
  where status in ('pending', 'delivered');

create table if not exists public.companion_devices (
  token        text primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  platform     text not null check (platform in ('ios', 'android')),
  app_version  text not null default '',
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists companion_devices_user_idx on public.companion_devices (user_id);

create table if not exists public.companion_prefs (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null check (role in ('driver', 'engineer', 'quiet', 'custom')),
  alerts     jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.companion_push_outbox (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  kind       text not null,
  event_key  text not null,
  title      text not null,
  body       text not null,
  data       jsonb not null,
  status     text not null default 'pending'
             check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts   int not null default 0,
  not_before timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz,
  sent_at    timestamptz,
  error      text,
  created_at timestamptz not null default now(),
  unique (user_id, event_key)
);
create index if not exists companion_push_outbox_open_idx
  on public.companion_push_outbox (not_before)
  where status in ('pending', 'sending');

-- Where each source starts. `since` is the no-old-news line and never moves.
create table if not exists public.companion_cursors (
  name    text primary key,
  since   timestamptz not null default now(),
  last_id bigint not null default 0
);
insert into public.companion_cursors (name, last_id)
select 'laps', coalesce((select max(e.id) from public.notification_events e), 0)
on conflict (name) do nothing;
insert into public.companion_cursors (name)
values ('plan'), ('results'), ('setups')
on conflict (name) do nothing;

-- What the alert pass remembers about a live car between minutes. A relay row
-- has no stint id, so one is minted here: a new one on a stop, a new session or
-- a gap. Alerts are keyed on it, which is what makes them once per stint.
create table if not exists public.companion_relay_watch (
  team_id    uuid not null references public.teams(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  sig        text not null,
  stint_id   uuid not null default gen_random_uuid(),
  pit_stops  numeric,
  laps       numeric,
  repair_sec numeric not null default 0,
  fuel_ticks int not null default 0,
  seen_at    timestamptz not null default now(),
  primary key (team_id, user_id)
);

alter table public.pc_presence           enable row level security;
alter table public.companion_commands    enable row level security;
alter table public.companion_devices     enable row level security;
alter table public.companion_prefs       enable row level security;
alter table public.companion_push_outbox enable row level security;
alter table public.companion_cursors     enable row level security;
alter table public.companion_relay_watch enable row level security;
revoke all on public.pc_presence, public.companion_commands, public.companion_devices,
  public.companion_prefs, public.companion_push_outbox, public.companion_cursors,
  public.companion_relay_watch from public, anon, authenticated;

/* ========================================================================== */
/*  Small helpers (internal)                                                  */
/* ========================================================================== */

-- Text from a person, on its way to a lock screen or a voice: one line, capped.
create or replace function public.companion_clean(p text, p_max int)
returns text language sql immutable set search_path = ''
as $$
  select btrim(left(btrim(regexp_replace(coalesce(p, ''), '[[:cntrl:][:space:]]+', ' ', 'g')), p_max));
$$;

-- A feed number. -1 is the feed's "unknown"; so is anything not a number.
create or replace function public.companion_num(p jsonb)
returns numeric language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(p) = 'number' and (p #>> '{}')::numeric >= 0
              then (p #>> '{}')::numeric end;
$$;

-- Percent-encode one query value: car classes hold spaces and slashes.
create or replace function public.companion_urlencode(p text)
returns text language sql immutable set search_path = ''
as $$
  select coalesce(string_agg(
    case when c ~ '^[A-Za-z0-9_.~-]$' then c
         else upper(regexp_replace(encode(convert_to(c, 'UTF8'), 'hex'), '(..)', '%\1', 'g')) end,
    '' order by n), '')
  from regexp_split_to_table(coalesce(p, ''), '') with ordinality as t(c, n);
$$;

-- "1:43.204"
create or replace function public.companion_lap(p_ms numeric)
returns text language sql immutable set search_path = ''
as $$
  select case when p_ms > 0 then
    floor(p_ms / 60000)::int || ':' || lpad(floor(mod(p_ms, 60000) / 1000)::int::text, 2, '0')
      || '.' || lpad(floor(mod(p_ms, 1000))::int::text, 3, '0') end;
$$;

-- Does this person want this alert? No saved settings means the driver preset:
-- everything except fuel_off.
create or replace function public.companion_wants(p_user uuid, p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select (p.alerts ->> p_kind)::boolean from public.companion_prefs p where p.user_id = p_user),
    p_kind <> 'fuel_off');
$$;

-- One command as both the PC and the phone read it. `expired` is worked out here
-- rather than stored, so nothing has to run for a command to stop being live.
create or replace function public.companion_command_json(c public.companion_commands)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'kind', c.kind, 'payload', c.payload,
    'status', case when c.status in ('pending', 'delivered') and c.expires_at <= now()
                   then 'expired' else c.status end,
    'result', c.result,
    'to_user', c.to_user, 'from_user', c.from_user,
    'to_name',   coalesce((select d.display_name from public.public_drivers d where d.id = c.to_user), 'Driver'),
    'from_name', coalesce((select d.display_name from public.public_drivers d where d.id = c.from_user), 'Driver'),
    'created_at', c.created_at, 'expires_at', c.expires_at, 'answered_at', c.answered_at);
$$;

/* ========================================================================== */
/*  PC side                                                                   */
/* ========================================================================== */

-- How likely this PC is to be the one its owner is sitting at.
create or replace function public.companion_pc_rank(p_state jsonb)
returns int language sql immutable set search_path = ''
as $$
  select case when p_state -> 'onTrack' = 'true'::jsonb then 2
              when p_state -> 'simRunning' = 'true'::jsonb then 1 else 0 end;
$$;

create or replace function public.pc_sync(p_pc_id uuid, p_state jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_closing boolean;
  v_new     boolean;
  v_cmds    jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_pc_id is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_pc');
  end if;
  if p_state is null or jsonb_typeof(p_state) <> 'object' or octet_length(p_state::text) > 4096 then
    return jsonb_build_object('ok', false, 'reason', 'bad_state');
  end if;
  v_closing := coalesce(p_state -> 'closing' = 'true'::jsonb, false);

  insert into public.pc_presence as p (user_id, pc_id, state, closing)
  values (v_uid, p_pc_id, p_state - 'closing', v_closing)
  on conflict (user_id, pc_id) do update
    set state = excluded.state, closing = excluded.closing, last_seen_at = now()
  returning (p.xmax = 0) into v_new;

  -- A reinstall mints a new id. Keep the ten most recent, checked only when a
  -- row is added so the hot path never pays for it.
  if v_new then
    delete from public.pc_presence p
     where p.user_id = v_uid
       and p.pc_id not in (select k.pc_id from public.pc_presence k where k.user_id = v_uid
                            order by k.last_seen_at desc, (k.pc_id = p_pc_id) desc limit 10);
  end if;

  -- A PC that is shutting down cannot act on anything: leave it for the next.
  if v_closing then
    return jsonb_build_object('ok', true, 'commands', '[]'::jsonb);
  end if;

  -- Two PCs on one account: the one being driven gets the commands, so an idle
  -- second PC cannot swallow a pit call. Equal rank, the first to sync has it. A
  -- better PC that goes quiet stops counting after 75 s, so nothing is held back
  -- for good. One primary-key probe, and most people have one PC.
  if exists (
    select 1 from public.pc_presence p
     where p.user_id = v_uid and p.pc_id <> p_pc_id
       and not p.closing and p.last_seen_at > now() - interval '75 seconds'
       and public.companion_pc_rank(p.state) > public.companion_pc_rank(p_state)
  ) then
    return jsonb_build_object('ok', true, 'commands', '[]'::jsonb);
  end if;

  with due as (
    select c.id from public.companion_commands c
     where c.to_user = v_uid
       and c.status in ('pending', 'delivered')
       and c.expires_at > now()
       and (c.status = 'pending' or c.delivered_at <= now() - interval '60 seconds')
     order by c.created_at
     limit 20
     for update skip locked
  ), taken as (
    update public.companion_commands c
       set status = 'delivered', delivered_at = now()
      from due where c.id = due.id
    returning c.*
  )
  select coalesce(jsonb_agg(public.companion_command_json(t::public.companion_commands)
                            order by t.created_at), '[]'::jsonb)
    into v_cmds from taken t;

  return jsonb_build_object('ok', true, 'commands', v_cmds);
end $$;

create or replace function public.pc_command_ack(p_id uuid, p_status text, p_result text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  c     public.companion_commands%rowtype;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_status is null or p_status not in ('done', 'failed', 'confirmed', 'declined') then
    return jsonb_build_object('ok', false, 'reason', 'bad_status');
  end if;
  select * into c from public.companion_commands x
   where x.id = p_id and x.to_user = v_uid for update;
  -- The same answer whether it does not exist or is not yours.
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if c.status = p_status then
    return jsonb_build_object('ok', true);
  end if;
  if c.status = 'superseded' then
    return jsonb_build_object('ok', false, 'reason', 'superseded');
  end if;
  -- 'done' on a pit call only says it was shown: the driver may still answer it.
  if c.status not in ('pending', 'delivered')
     and not (c.kind = 'pit_call' and c.status = 'done' and p_status in ('confirmed', 'declined')) then
    return jsonb_build_object('ok', false, 'reason', 'already_answered');
  end if;
  -- "Confirmed" ten minutes late is an answer to a different race situation. A
  -- PC reporting what it already DID is still the truth, so done/failed stand.
  if c.expires_at <= now()
     and (p_status in ('confirmed', 'declined') or c.status = 'pending') then
    return jsonb_build_object('ok', false, 'reason', 'expired');
  end if;
  update public.companion_commands x
     set status = p_status,
         result = nullif(public.companion_clean(p_result, 200), ''),
         answered_at = now()
   where x.id = c.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.my_pcs()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null
    then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true, 'pcs', coalesce((
      select jsonb_agg(jsonb_build_object(
               'pc_id', p.pc_id, 'state', p.state,
               'age_sec', greatest(0, floor(extract(epoch from now() - p.last_seen_at)))::int,
               'online', not p.closing and p.last_seen_at > now() - interval '75 seconds')
             order by p.last_seen_at desc)
        from public.pc_presence p where p.user_id = auth.uid()), '[]'::jsonb)) end;
$$;

/* ========================================================================== */
/*  Phone side: commands                                                      */
/* ========================================================================== */

-- The payload a PC will be handed, rebuilt from the fields we know, or null when
-- what the phone sent does not make sense. Unknown fields are dropped.
create or replace function public.companion_payload(p_kind text, p jsonb, p_from uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_id   uuid;
  v_jobs jsonb;
  v_text text;
begin
  if p is null or jsonb_typeof(p) <> 'object' or octet_length(p::text) > 2048 then
    return null;
  end if;

  if p_kind = 'setup_install' then
    if jsonb_typeof(p -> 'setupId') is distinct from 'string'
       or jsonb_typeof(p -> 'name') is distinct from 'string'
       or (p ->> 'setupId') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      return null;
    end if;
    v_id := (p ->> 'setupId')::uuid;
    v_text := public.companion_clean(p ->> 'name', 120);
    -- Only a setup this person could download anyway.
    if v_text = '' or not exists (
      select 1 from public.setups s where s.id = v_id and (s.is_public or s.owner_id = p_from)
    ) then
      return null;
    end if;
    return jsonb_build_object('setupId', v_id, 'name', v_text);

  elsif p_kind = 'overlays' then
    if jsonb_typeof(p -> 'on') is distinct from 'boolean' then return null; end if;
    return jsonb_build_object('on', p -> 'on');

  elsif p_kind = 'pit_call' then
    if jsonb_typeof(p -> 'inLaps') is distinct from 'number'
       or jsonb_typeof(p -> 'jobs') is distinct from 'array' then
      return null;
    end if;
    if (p ->> 'inLaps')::numeric not between 0 and 50
       or (p ->> 'inLaps')::numeric <> trunc((p ->> 'inLaps')::numeric)
       or jsonb_array_length(p -> 'jobs') > 6
       or not (p -> 'jobs' <@ '["fuel","energy","tyres","repair","no_repair","swap"]'::jsonb)
       or p -> 'jobs' @> '["repair","no_repair"]'::jsonb then
      return null;
    end if;
    select coalesce(jsonb_agg(distinct j), '[]'::jsonb) into v_jobs
      from jsonb_array_elements(p -> 'jobs') j;
    if jsonb_typeof(coalesce(p -> 'note', '""'::jsonb)) not in ('string', 'null')
       or length(p ->> 'note') > 80 then
      return null;
    end if;
    v_text := public.companion_clean(p ->> 'note', 80);
    return jsonb_build_object('inLaps', trunc((p ->> 'inLaps')::numeric)::int, 'jobs', v_jobs)
      || case when v_text = '' then '{}'::jsonb else jsonb_build_object('note', v_text) end;

  elsif p_kind = 'message' then
    if jsonb_typeof(p -> 'text') is distinct from 'string' or length(p ->> 'text') > 120 then
      return null;
    end if;
    v_text := public.companion_clean(p ->> 'text', 120);
    if v_text = '' then return null; end if;
    return jsonb_build_object('text', v_text);
  end if;
  return null;
end $$;

create or replace function public.companion_send(
  p_kind text, p_payload jsonb, p_to uuid default null, p_client_id uuid default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_to      uuid := coalesce(p_to, auth.uid());
  v_id      uuid;
  v_payload jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_kind is null or p_kind not in ('setup_install', 'overlays', 'pit_call', 'message') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;

  -- One send at a time per sender: makes the retry check, the rate limit and the
  -- supersede below true together, not just separately.
  perform pg_advisory_xact_lock(hashtextextended('companion_send:' || v_uid::text, 0));

  -- A retry gets the first answer back, before anything can refuse it.
  if p_client_id is not null then
    select c.id into v_id from public.companion_commands c
     where c.from_user = v_uid and c.client_id = p_client_id;
    if found then return jsonb_build_object('ok', true, 'id', v_id); end if;
  end if;

  -- The app's own membership rule, not a second copy of it.
  if not coalesce((public.entitlement_status() ->> 'entitled')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', 'not_entitled');
  end if;

  if v_to <> v_uid then
    -- A teammate can talk to a driver. Only the driver changes their own PC.
    if p_kind not in ('pit_call', 'message') then
      return jsonb_build_object('ok', false, 'reason', 'not_teammate');
    end if;
    if not exists (
      select 1 from public.team_members a join public.team_members b on b.team_id = a.team_id
       where a.user_id = v_uid and b.user_id = v_to
    ) then
      return jsonb_build_object('ok', false, 'reason', 'not_teammate');
    end if;
  end if;

  v_payload := public.companion_payload(p_kind, p_payload, v_uid);
  if v_payload is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_payload');
  end if;

  if (select count(*) from public.companion_commands c
       where c.from_user = v_uid and c.created_at > now() - interval '1 minute') >= 12
     or (select count(*) from public.companion_commands c
          where c.from_user = v_uid and c.created_at > now() - interval '1 day') >= 400 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;

  if p_kind = 'pit_call' then
    update public.companion_commands c
       set status = 'superseded', answered_at = now()
     where c.from_user = v_uid and c.to_user = v_to and c.kind = 'pit_call'
       and c.status in ('pending', 'delivered') and c.expires_at > now();
  end if;

  insert into public.companion_commands (from_user, to_user, client_id, kind, payload, expires_at)
  values (v_uid, v_to, p_client_id, p_kind, v_payload,
          now() + case p_kind when 'setup_install' then interval '14 days'
                              when 'overlays'      then interval '2 minutes'
                              when 'pit_call'      then interval '10 minutes'
                              else                      interval '5 minutes' end)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.companion_commands(p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_n    int  := greatest(1, least(coalesce(p_limit, 30), 100));
  v_rows jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  -- Two index walks instead of an OR; `union` drops the ones sent to myself.
  with mine as (
    (select x.id, x.created_at from public.companion_commands x
      where x.from_user = v_uid order by x.created_at desc limit v_n)
    union
    (select x.id, x.created_at from public.companion_commands x
      where x.to_user = v_uid order by x.created_at desc limit v_n)
    order by created_at desc limit v_n
  )
  select coalesce(jsonb_agg(public.companion_command_json(c) order by c.created_at desc), '[]'::jsonb)
    into v_rows
    from mine m join public.companion_commands c on c.id = m.id;
  return jsonb_build_object('ok', true, 'commands', v_rows);
end $$;

/* ========================================================================== */
/*  Phone side: alert settings and devices                                    */
/* ========================================================================== */

create or replace function public.companion_prefs_get()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null
    then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true, 'prefs',
      (select jsonb_build_object('role', p.role, 'alerts', p.alerts)
         from public.companion_prefs p where p.user_id = auth.uid())) end;
$$;

create or replace function public.companion_prefs_set(p_role text, p_alerts jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_keys text[] := array['next_up', 'pit_window', 'fuel_off', 'damage_rain',
                         'result_ready', 'lap_beaten', 'new_setup', 'race_soon'];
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
  insert into public.companion_prefs (user_id, role, alerts)
  select v_uid, p_role, jsonb_object_agg(k, k = any (v_on)) || p_alerts from unnest(v_keys) k
  on conflict (user_id) do update
    set role = excluded.role, alerts = excluded.alerts, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.companion_device_register(
  p_token text, p_platform text, p_app_version text default ''
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  if p_token is null or p_token !~ '^Expo(nent)?PushToken\[[A-Za-z0-9_:.-]{1,200}\]$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_token');
  end if;
  if p_platform is null or p_platform not in ('ios', 'android') then
    return jsonb_build_object('ok', false, 'reason', 'bad_platform');
  end if;
  -- One phone, one owner: whoever signed in last. The previous account's alerts
  -- must stop reaching a phone that is no longer theirs.
  insert into public.companion_devices (token, user_id, platform, app_version)
  values (p_token, v_uid, p_platform, public.companion_clean(p_app_version, 40))
  on conflict (token) do update
    set user_id = excluded.user_id, platform = excluded.platform,
        app_version = excluded.app_version, last_seen_at = now();
  delete from public.companion_devices d
   where d.user_id = v_uid
     and d.token not in (select k.token from public.companion_devices k where k.user_id = v_uid
                          order by k.last_seen_at desc, (k.token = p_token) desc limit 10);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.companion_device_remove(p_token text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  delete from public.companion_devices d where d.token = p_token and d.user_id = auth.uid();
  return jsonb_build_object('ok', true);
end $$;

/* ========================================================================== */
/*  Phone side: my races                                                      */
/* ========================================================================== */

-- The driver's own row, matched on the name they raced under. Names carry
-- whatever case and spacing the sim gave them on the day.
create or replace function public.companion_result_head(r public.event_results, p_name text)
returns jsonb language sql stable set search_path = ''
as $$
  select jsonb_build_object(
    'event_key', r.event_key, 'name', r.name, 'track', r.track, 'sim', r.sim,
    'event_type', r.event_type, 'started_at', r.started_at,
    'entries', case when jsonb_typeof(r.classification) = 'array'
                    then jsonb_array_length(r.classification) else 0 end,
    'me', (select jsonb_build_object(
              'pos', e -> 'pos', 'classPos', e -> 'classPos', 'gridPos', e -> 'gridPos',
              'carClass', e -> 'carClass', 'car', e -> 'car', 'laps', e -> 'laps',
              'bestLapMs', e -> 'bestLapMs', 'status', e -> 'status', 'totalMs', e -> 'totalMs')
             from jsonb_array_elements(case when jsonb_typeof(r.classification) = 'array'
                                            then r.classification else '[]'::jsonb end) e
            where btrim(coalesce(p_name, '')) <> ''
              and lower(btrim(e ->> 'name')) = lower(btrim(p_name))
            order by e -> 'pos' limit 1));
$$;

create or replace function public.my_results(p_limit int default 50)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null
    then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true, 'results', coalesce((
      select jsonb_agg(public.companion_result_head(q.r, q.driver_name)
                       order by coalesce((q.r).started_at, (q.r).created_at) desc)
        from (select r, p.driver_name
                from public.event_participants p
                join public.event_results r on r.event_key = p.event_key
               where p.user_id = auth.uid()
               order by coalesce(r.started_at, r.created_at) desc
               limit greatest(1, least(coalesce(p_limit, 50), 100))) q), '[]'::jsonb)) end;
$$;

create or replace function public.event_result(p_event_key text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_out jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'reason', 'not_signed_in');
  end if;
  select public.companion_result_head(r, p.driver_name)
         || jsonb_build_object('classification', r.classification)
    into v_out
    from public.event_participants p
    join public.event_results r on r.event_key = p.event_key
   where p.event_key = p_event_key and p.user_id = auth.uid();
  if v_out is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'result', v_out);
end $$;

/* ========================================================================== */
/*  Alerts: queueing                                                          */
/* ========================================================================== */

-- Queue one alert for one person. True when it is theirs to have (queued now or
-- on an earlier pass), false when they do not want it or have no phone.
create or replace function public.companion_enqueue(
  p_user uuid, p_kind text, p_key text, p_title text, p_body text, p_url text, p_ttl interval
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.companion_devices d where d.user_id = p_user)
     or not public.companion_wants(p_user, p_kind) then
    return false;
  end if;
  -- Relay payloads come from a teammate's PC. A broken or hostile one must not
  -- be able to buzz a phone all day. "You're in next" is not capped: the planner
  -- already limits it to once a stint, and it is the one that costs a race.
  if p_kind <> 'next_up' and (
    select count(*) from public.companion_push_outbox o
     where o.user_id = p_user and o.created_at > now() - interval '24 hours') >= 40 then
    return false;
  end if;
  insert into public.companion_push_outbox (user_id, kind, event_key, title, body, data, expires_at)
  values (p_user, p_kind, left(p_key, 300),
          public.companion_clean(p_title, 80), public.companion_clean(p_body, 180),
          jsonb_build_object('url', p_url, 'kind', p_kind), now() + p_ttl)
  on conflict (user_id, event_key) do nothing;
  return true;
end $$;

-- "Hale beat your lap". record_taken's subject_id is who LOST the record.
create or replace function public.companion_scan_laps()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_cur  public.companion_cursors%rowtype;
  v_next bigint;
  e      record;
  v_url  text;
begin
  select * into v_cur from public.companion_cursors c where c.name = 'laps';
  if not found then return; end if;

  for e in
    select n.id, n.actor_id, n.subject_id, n.payload
      from public.notification_events n
     where n.id > v_cur.last_id and n.created_at >= v_cur.since
       and n.created_at > now() - interval '6 hours'
       and n.hold_until <= now()
       and n.kind = 'record_taken'
       and n.subject_id is not null and n.actor_id is not null
       and n.subject_id <> n.actor_id
     order by n.id
  loop
    continue when jsonb_typeof(e.payload -> 'gap_ms') is distinct from 'number'
               or coalesce(e.payload ->> 'track_id', '') = '';
    v_url := '/review?track=' || public.companion_urlencode(e.payload ->> 'track_id')
          || '&cls='   || public.companion_urlencode(e.payload ->> 'car_class')
          || '&rival=' || e.actor_id;
    -- Two people trading a record all evening is one alert each half hour.
    continue when exists (
      select 1 from public.companion_push_outbox o
       where o.user_id = e.subject_id and o.kind = 'lap_beaten'
         and o.event_key <> 'lap:' || e.id
         and o.data ->> 'url' = v_url and o.created_at > now() - interval '30 minutes');
    perform public.companion_enqueue(
      e.subject_id, 'lap_beaten', 'lap:' || e.id,
      coalesce(nullif(public.companion_clean(e.payload ->> 'driver', 24), ''), 'Someone')
        || ' beat your ' || public.companion_clean(e.payload ->> 'track', 40) || ' lap',
      'They are ' || to_char((e.payload ->> 'gap_ms')::numeric / 1000, 'FM9990.000')
        || ' quicker. See where you lose it.',
      v_url, interval '12 hours');
  end loop;

  -- The cursor trails by ten minutes. Ids are handed out before a transaction
  -- commits, so the newest id seen can overtake one still on its way; anything
  -- read twice is dropped by the outbox's unique key.
  select coalesce(
    (select min(n.id) - 1 from public.notification_events n
      where n.id > v_cur.last_id and n.created_at > now() - interval '6 hours'
        and greatest(n.created_at, n.hold_until) > now() - interval '10 minutes'),
    (select max(n.id) from public.notification_events n), 0) into v_next;
  update public.companion_cursors c set last_id = v_next
   where c.name = 'laps' and c.last_id < v_next;
end $$;

-- "You're in next", from the endurance planner's own notices. Read only: its web
-- push and its sent_at carry on exactly as before.
create or replace function public.companion_scan_plan()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  n record;
begin
  if to_regclass('planner.notifications') is null then return; end if;
  for n in
    select x.id, x.user_id, x.kind, x.body
      from planner.notifications x
     where x.kind in ('next_up', 'get_ready')
       and x.created_at > now() - interval '15 minutes'
       and x.created_at >= (select c.since from public.companion_cursors c where c.name = 'plan')
  loop
    perform public.companion_enqueue(n.user_id, 'next_up', 'plan:' || n.id,
      'You''re in next', n.body, '/team/stints', interval '15 minutes');
  end loop;
end $$;

-- "Your result is in". Results can arrive days late (the app back-fills), so the
-- race itself has to be recent, not just the row.
create or replace function public.companion_scan_results()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  q      record;
  v_head jsonb;
  v_me   jsonb;
  v_what text;
begin
  for q in
    select p.user_id, p.driver_name, r,
           row_number() over (partition by p.user_id order by r.started_at desc) as n
      from (select distinct d.user_id from public.companion_devices d) d
      join public.event_participants p on p.user_id = d.user_id
      join public.event_results r on r.event_key = p.event_key
     where p.created_at > now() - interval '1 hour'
       and p.created_at >= (select c.since from public.companion_cursors c where c.name = 'results')
       and p.driver_name <> ''
       and r.started_at > now() - interval '24 hours'
  loop
    v_head := public.companion_result_head(q.r, q.driver_name);
    v_me   := v_head -> 'me';
    v_what := coalesce(nullif(public.companion_clean(v_head ->> 'name', 60), ''),
                       nullif(public.companion_clean(v_head ->> 'track', 60), ''), 'your race');
    if public.companion_enqueue(q.user_id, 'result_ready', 'result:' || (v_head ->> 'event_key'),
      'Your result is in',
      case when public.companion_num(v_me -> 'pos') > 0
            and coalesce(v_me ->> 'status', '') ~* '^(finished.*)?$'
        then 'P' || trunc(public.companion_num(v_me -> 'pos')) || ' of ' || (v_head ->> 'entries')
             || ' in ' || v_what || '.'
             || coalesce(' Best lap ' || public.companion_lap(public.companion_num(v_me -> 'bestLapMs')) || '.', '')
        else 'The result of ' || v_what || ' is ready to read.' end,
      '/results', interval '12 hours')
    and q.n > 1 then
      -- Several races landing together is one buzz, for the latest.
      update public.companion_push_outbox o set status = 'skipped', error = 'newer result'
       where o.user_id = q.user_id and o.event_key = left('result:' || (v_head ->> 'event_key'), 300)
         and o.status = 'pending' and o.attempts = 0;
    end if;
  end loop;
end $$;

-- "New GT3 setup for Imola": shared by somebody else, for a class I have driven
-- at that track in the last fortnight. A setup and the lap database spell a
-- track differently, so this matches on the exact track NAME within the sim and
-- stays silent when they disagree: a missed alert beats a wrong one.
create or replace function public.companion_scan_setups()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  s record;
begin
  for s in
    select distinct x.id, x.owner_id, x.name, x.track_name, x.track_folder, x.car_class,
           x.best_lap_ms, x.created_at, a.driver_id
      from public.setups x
      join public.tracks t on t.sim = x.sim and lower(btrim(t.name)) = lower(btrim(x.track_name))
      join public.driver_activity_days a
        on a.track_id = t.id and upper(a.car_class) = upper(x.car_class)
       and a.day >= current_date - 14 and a.laps > 0
     where x.is_public
       -- Five minutes for the owner to think better of it.
       and x.created_at between now() - interval '3 hours' and now() - interval '5 minutes'
       and x.created_at >= (select c.since from public.companion_cursors c where c.name = 'setups')
       and x.track_name <> '' and upper(x.car_class) not in ('', 'UNKNOWN')
       and a.driver_id <> x.owner_id
       and exists (select 1 from public.companion_devices d where d.user_id = a.driver_id)
     order by x.created_at
  loop
    continue when (select count(*) from public.companion_push_outbox o
                    where o.user_id = s.driver_id and o.kind = 'new_setup'
                      and o.created_at > now() - interval '24 hours') >= 3;
    perform public.companion_enqueue(s.driver_id, 'new_setup',
      -- Not the id: unpublish and share again must not ring twice.
      'setup:' || s.owner_id || ':' || md5(s.track_folder || '|' || s.name),
      'New ' || public.companion_clean(s.car_class, 20) || ' setup for '
        || public.companion_clean(s.track_name, 45),
      coalesce((select nullif(public.companion_clean(d.display_name, 24), '')
                  from public.public_drivers d where d.id = s.owner_id), 'A driver')
        || ' shared ' || public.companion_clean(s.name, 60) || '.'
        || coalesce(' Their best is ' || public.companion_lap(s.best_lap_ms) || '.', ''),
      '/setups', interval '12 hours');
  end loop;
end $$;

-- Pit window, fuel, damage and rain, from the car a teammate is driving now.
create or replace function public.companion_scan_relay()
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r          record;
  m          record;
  w          public.companion_relay_watch%rowtype;
  p          jsonb;
  v_name     text;
  v_sig      text;
  v_stint    uuid;
  v_fresh    boolean;
  v_stops    numeric;
  v_laps     numeric;
  v_left     numeric;
  v_energy   boolean;
  v_ltf      numeric;
  v_short    numeric;
  v_ticks    int;
  v_repair   numeric;
  v_told     numeric;
  v_n        int;
  v_pit      boolean;
  v_fuel     boolean;
  v_dmg      boolean;
  v_rain     numeric;
  v_chance   numeric;
  v_len      numeric;
  v_togo     numeric;
  v_when     text;
  v_next     boolean;
begin
  for r in
    select t.team_id, t.user_id, t.payload from public.team_relay t
     where t.published_at > now() - interval '90 seconds'
       and exists (select 1 from public.team_members x
                     join public.companion_devices d on d.user_id = x.user_id
                    where x.team_id = t.team_id and x.user_id <> t.user_id)
  loop
    -- One odd payload must not cost every other team its alerts.
    begin
      p := r.payload;
      -- Races only: nobody needs their phone to buzz over a practice stint.
      continue when p #>> '{session,type}' is distinct from 'race'
                 or p #>> '{session,onTrack}' is distinct from 'true'
                 or p ->> 'connected' = 'false'
                 or coalesce(p ->> 'source', '') not in ('lmu', 'iracing', 'r3e')
                 or p #>> '{car,finished}' = 'true'
                 or p #>> '{session,phase}' = 'checkered';

      v_name := coalesce((select nullif(public.companion_clean(d.display_name, 24), '')
                            from public.public_drivers d where d.id = r.user_id), 'Your teammate');
      v_stops := public.companion_num(p #> '{car,pitStops}');
      v_laps  := public.companion_num(p #> '{car,lapsCompleted}');
      v_sig   := left(concat_ws('|', p ->> 'source', p #>> '{session,sessionId}',
                                p #>> '{session,track}', p #>> '{session,trackConfig}',
                                p #>> '{car,carNumber}'), 300);

      select * into w from public.companion_relay_watch x
       where x.team_id = r.team_id and x.user_id = r.user_id;
      v_fresh := not found or w.sig <> v_sig or w.seen_at < now() - interval '15 minutes'
                 or v_laps < w.laps;
      v_stint := case when v_fresh or v_stops is distinct from w.pit_stops
                      then gen_random_uuid() else w.stint_id end;
      v_told  := case when v_fresh then 0 else w.repair_sec end;
      v_ticks := case when v_stint is distinct from w.stint_id then 0 else w.fuel_ticks end;

      /* Laps this tank or this energy still covers, whichever runs out first. */
      v_left := least(public.companion_num(p #> '{fuel,lapsRemaining}'),
                      public.companion_num(p #> '{fuel,virtualEnergyLapsRemaining}'));
      v_energy := coalesce(v_left = public.companion_num(p #> '{fuel,virtualEnergyLapsRemaining}'), false);
      if p #>> '{car,inPit}' = 'true' or coalesce(v_laps, 0) < 1
         or p #>> '{fuel,perLapEstimated}' = 'true' then
        v_left := null;
      end if;
      v_ltf := public.companion_num(p #> '{fuel,lapsToFinish}');
      /* lapsToFinish counts the lap being driven whole, so take off the part
         already done; when that is unknown assume all of it. */
      v_short := v_ltf - v_left - coalesce((
        select public.companion_num(s -> 'lapFraction')
          from jsonb_array_elements(case when jsonb_typeof(p -> 'standings') = 'array'
                                         then p -> 'standings' else '[]'::jsonb end) s
         where s -> 'isPlayer' = 'true'::jsonb limit 1), 1);

      /* A stop is close, and this fuel will not reach the flag without it. */
      v_pit := coalesce(v_left < 4 and (v_ltf is null or v_short > 0), false);
      v_n   := floor(v_left)::int;

      /* Off target: more than half a lap out, on a stint meant to reach the
         flag. A bigger shortfall is not a miss, it is a stop still to come. The
         number wobbles, so it has to hold for three passes. */
      v_ticks := case when v_short > 0.5 and v_short <= 3 then v_ticks + 1 else 0 end;
      v_fuel  := v_ticks >= 3 and v_left >= 4;

      /* New damage. Told again only when it is clearly worse. */
      v_repair := public.companion_num(p #> '{car,damage,repairSeconds}');
      v_dmg := coalesce(p #>> '{car,damage,hasDamage}' = 'true'
                        and p #>> '{car,inPit}' is distinct from 'true'
                        and v_repair >= 10 and v_repair >= v_told + 20 - case when v_told = 0 then 10 else 0 end, false);
      if v_dmg then v_told := v_repair;
      elsif v_repair < v_told then v_told := v_repair; -- mended, so a new knock counts
      end if;

      /* Rain on the way while it is dry. A slot is either minutes from now or,
         in LMU, a point in the session, which needs a clock that makes sense. */
      v_rain := null;
      if coalesce(public.companion_num(p #> '{weather,rainIntensity}'), 0) <= 0.02 then
        v_len  := public.companion_num(p #> '{session,scheduledLengthSec}');
        v_togo := public.companion_num(p #> '{session,timeRemainingSec}');
        if not coalesce(v_len > 0 and v_togo <= v_len, false) then v_len := null; end if;
        select q.mins, q.chance into v_rain, v_chance from (
          select coalesce(
                   nullif(public.companion_num(f -> 'minutesAhead'), 0),
                   (case f ->> 'label' when '25%' then 0.25 when '50%' then 0.5
                                       when '75%' then 0.75 when 'END' then 1 end
                    * v_len - (v_len - v_togo)) / 60) as mins,
                 public.companion_num(f -> 'rainChance') as chance
            from jsonb_array_elements(case when jsonb_typeof(p #> '{weather,forecast}') = 'array'
                                           then p #> '{weather,forecast}' else '[]'::jsonb end) f
        ) q where q.mins between 1 and 20 and q.chance between 0.6 and 1 order by q.mins limit 1;
      end if;

      insert into public.companion_relay_watch as x
        (team_id, user_id, sig, stint_id, pit_stops, laps, repair_sec, fuel_ticks, seen_at)
      values (r.team_id, r.user_id, v_sig, v_stint, v_stops, v_laps, coalesce(v_told, 0), v_ticks, now())
      on conflict (team_id, user_id) do update
        set sig = excluded.sig, stint_id = excluded.stint_id, pit_stops = excluded.pit_stops,
            laps = excluded.laps, repair_sec = excluded.repair_sec,
            fuel_ticks = excluded.fuel_ticks, seen_at = now();

      continue when not (v_pit or v_fuel or v_dmg or v_rain is not null);
      v_when := case when v_n = 0 then 'this lap' when v_n = 1 then 'in 1 lap'
                     else 'in ' || v_n || ' laps' end;

      -- Everyone else in the team, except anyone who is driving right now.
      for m in
        select x.user_id from public.team_members x
         where x.team_id = r.team_id and x.user_id <> r.user_id
           and exists (select 1 from public.companion_devices d where d.user_id = x.user_id)
           and not exists (select 1 from public.team_relay o
                            where o.user_id = x.user_id and o.published_at > now() - interval '90 seconds')
           and not exists (select 1 from public.driver_relay o
                            where o.user_id = x.user_id and o.published_at > now() - interval '90 seconds')
      loop
        if v_pit then
          -- The planner says who gets in next: they are told that instead.
          v_next := false;
          if to_regclass('planner.stints') is not null then
            select public.companion_enqueue(m.user_id, 'next_up', 'next_laps:' || n.id,
                     'You''re in next', v_name || ' boxes ' || v_when || '. Get in the seat.',
                     '/team/stints', interval '6 minutes')
              into v_next
              from planner.events e
              join planner.stints c on c.event_id = e.id and c.status = 'on_track'
              join planner.event_drivers cd on cd.id = c.driver_id and cd.user_id = r.user_id
              join planner.stints n on n.event_id = e.id and n.seq = c.seq + 1
              join planner.event_drivers nd on nd.id = n.driver_id and nd.user_id = m.user_id
             where e.status = 'live' limit 1;
          end if;
          if not coalesce(v_next, false) then
            perform public.companion_enqueue(m.user_id, 'pit_window', 'pit:' || v_stint,
              v_name || ' boxes ' || v_when,
              case when v_energy then 'Energy' else 'Fuel' end || ' for '
                || to_char(v_left, 'FM990.0') || ' laps left. Check the stop is ready.',
              '/team', interval '5 minutes');
          end if;
        end if;
        if v_fuel then
          perform public.companion_enqueue(m.user_id, 'fuel_off', 'fuel:' || v_stint,
            case when v_energy then 'Energy' else 'Fuel' end || ' is off target',
            v_name || ' is ' || to_char(v_short, 'FM990.0') || ' laps short of the flag.',
            '/team', interval '10 minutes');
        end if;
        if v_dmg then
          perform public.companion_enqueue(m.user_id, 'damage_rain',
            'damage:' || v_stint || ':' || round(v_repair),
            v_name || ' has damage',
            'Repairs take about ' || round(v_repair) || ' seconds.', '/team', interval '10 minutes');
        end if;
        if v_rain is not null then
          perform public.companion_enqueue(m.user_id, 'damage_rain', 'rain:' || v_stint,
            'Rain in about ' || round(v_rain) || case when round(v_rain) = 1 then ' minute' else ' minutes' end,
            'The forecast says ' || round(v_chance * 100) || '%. ' || v_name || ' is in the car.',
            '/team', interval '10 minutes');
        end if;
      end loop;
    exception when others then
      raise warning 'companion_scan_relay: team % skipped (%): %', r.team_id, sqlstate, sqlerrm;
    end;
  end loop;
end $$;

-- Every source, each on its own: one failing never silences the rest.
create or replace function public.companion_alerts_scan()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.companion_devices) then return; end if;
  -- The poke and the dispatcher both call this. One at a time is enough.
  if not pg_try_advisory_xact_lock(hashtextextended('companion_alerts_scan', 0)) then return; end if;
  begin perform public.companion_scan_plan();
  exception when others then raise warning 'companion_scan_plan (%): %', sqlstate, sqlerrm; end;
  begin perform public.companion_scan_relay();
  exception when others then raise warning 'companion_scan_relay (%): %', sqlstate, sqlerrm; end;
  begin perform public.companion_scan_laps();
  exception when others then raise warning 'companion_scan_laps (%): %', sqlstate, sqlerrm; end;
  begin perform public.companion_scan_results();
  exception when others then raise warning 'companion_scan_results (%): %', sqlstate, sqlerrm; end;
  begin perform public.companion_scan_setups();
  exception when others then raise warning 'companion_scan_setups (%): %', sqlstate, sqlerrm; end;
end $$;

/* ========================================================================== */
/*  Alerts: sending (service_role only)                                       */
/* ========================================================================== */

-- Hand the dispatcher its next batch. Claiming and marking are one statement
-- with `skip locked`, so two dispatchers cannot take the same row. A row claimed
-- by one that died is offered again after three minutes.
create or replace function public.companion_push_due(p_limit int default 100)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  -- Late is worse than never for "Carl boxes in 3 laps".
  update public.companion_push_outbox o set status = 'skipped', error = coalesce(o.error, 'expired')
   where o.status in ('pending', 'sending') and o.expires_at <= now();
  update public.companion_push_outbox o set status = 'failed', error = coalesce(o.error, 'never confirmed')
   where o.status = 'sending' and o.attempts >= 5 and o.claimed_at < now() - interval '3 minutes';
  -- Signed out of every phone, or changed their mind, since it was queued.
  update public.companion_push_outbox o set status = 'skipped', error = 'no phone or switched off'
   where o.status = 'pending'
     and (not exists (select 1 from public.companion_devices d where d.user_id = o.user_id)
          or not public.companion_wants(o.user_id, o.kind));

  perform public.companion_alerts_scan();

  with due as (
    select o.id from public.companion_push_outbox o
     where o.expires_at > now()
       and ((o.status = 'pending' and o.not_before <= now())
            or (o.status = 'sending' and o.attempts < 5
                and o.claimed_at < now() - interval '3 minutes'))
     order by o.not_before, o.id
     limit greatest(1, least(coalesce(p_limit, 100), 500))
     for update skip locked
  ), taken as (
    update public.companion_push_outbox o
       set status = 'sending', attempts = o.attempts + 1, claimed_at = now()
      from due where o.id = due.id
    returning o.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'kind', t.kind, 'title', t.title, 'body', t.body, 'data', t.data,
           'ttl_sec', greatest(1, floor(extract(epoch from t.expires_at - now())))::int,
           'tokens', (select coalesce(jsonb_agg(d.token), '[]'::jsonb)
                        from public.companion_devices d where d.user_id = t.user_id))
         order by t.id), '[]'::jsonb)
    into v_rows from taken t;
  return v_rows;
end $$;

create or replace function public.companion_push_sent(p_ids bigint[])
returns void language sql security definer set search_path = ''
as $$
  update public.companion_push_outbox o
     set status = 'sent', sent_at = now(), error = null
   where o.id = any (p_ids) and o.status = 'sending';
$$;

create or replace function public.companion_push_failed(
  p_ids bigint[], p_error text, p_permanent boolean default false, p_retry_sec int default null
)
returns void language sql security definer set search_path = ''
as $$
  update public.companion_push_outbox o
     set status = case when p_permanent or o.attempts >= 5 then 'failed' else 'pending' end,
         error = left(p_error, 300),
         not_before = now() + make_interval(secs =>
           greatest(coalesce(p_retry_sec, 0), 20 * power(2, least(o.attempts, 5))::int))
   where o.id = any (p_ids) and o.status = 'sending';
$$;

-- Expo says these phones have uninstalled the app.
create or replace function public.companion_devices_drop(p_tokens text[])
returns int language plpgsql security definer set search_path = ''
as $$
declare v_n int;
begin
  delete from public.companion_devices d where d.token = any (p_tokens);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- The minute cron. Quiet until configured, and wakes the edge function only when
-- there is something to send.
create or replace function public.companion_push_poke()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if not exists (select 1 from public.companion_devices) then return false; end if;
  if to_regclass('vault.decrypted_secrets') is null then return false; end if;
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'companion_push_key';
  if coalesce(v_key, '') = '' then return false; end if;

  perform public.companion_alerts_scan();
  if not exists (
    select 1 from public.companion_push_outbox o
     where o.expires_at > now()
       and ((o.status = 'pending' and o.not_before <= now())
            or (o.status = 'sending' and o.claimed_at < now() - interval '3 minutes'))
  ) then
    return false;
  end if;

  perform net.http_post(
    url     := 'https://svtyxuhbsbbodsecbnsc.supabase.co/functions/v1/companion-push',
    headers := jsonb_build_object(
                 'Content-Type',   'application/json',
                 'Authorization',  'Bearer sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w',
                 'x-dispatch-key', v_key),
    body    := '{}'::jsonb,
    timeout_milliseconds := 50000);
  return true;
end $$;

create or replace function public.companion_prune()
returns int language plpgsql security definer set search_path = ''
as $$
declare
  v_gone int := 0;
  v_n    int;
begin
  -- Messages between people: kept a month, no longer. Nothing can be live then
  -- (the longest a command lives is 14 days).
  delete from public.companion_commands where created_at < now() - interval '30 days';
  get diagnostics v_n = row_count; v_gone := v_gone + v_n;
  -- Longer than any window a source looks back over, so nothing can re-queue.
  delete from public.companion_push_outbox where created_at < now() - interval '14 days';
  get diagnostics v_n = row_count; v_gone := v_gone + v_n;
  delete from public.pc_presence where last_seen_at < now() - interval '60 days';
  get diagnostics v_n = row_count; v_gone := v_gone + v_n;
  delete from public.companion_devices where last_seen_at < now() - interval '180 days';
  get diagnostics v_n = row_count; v_gone := v_gone + v_n;
  delete from public.companion_relay_watch where seen_at < now() - interval '2 days';
  get diagnostics v_n = row_count; v_gone := v_gone + v_n;
  return v_gone;
end $$;

/* ========================================================================== */
/*  Who may call what                                                         */
/* ========================================================================== */
-- This project's default privileges give every new function to anon and
-- authenticated BY NAME, so revoking from public alone changes nothing.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in (
         'companion_clean', 'companion_num', 'companion_urlencode', 'companion_lap',
         'companion_wants', 'companion_pc_rank', 'companion_command_json', 'companion_payload', 'companion_result_head',
         'companion_enqueue', 'companion_scan_laps', 'companion_scan_plan', 'companion_scan_results',
         'companion_scan_setups', 'companion_scan_relay', 'companion_alerts_scan',
         'companion_push_due', 'companion_push_sent', 'companion_push_failed',
         'companion_devices_drop', 'companion_push_poke', 'companion_prune',
         'pc_sync', 'pc_command_ack', 'my_pcs', 'companion_send', 'companion_commands',
         'companion_prefs_get', 'companion_prefs_set', 'companion_device_register',
         'companion_device_remove', 'my_results', 'event_result')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

grant execute on function
  public.pc_sync(uuid, jsonb),
  public.pc_command_ack(uuid, text, text),
  public.my_pcs(),
  public.companion_send(text, jsonb, uuid, uuid),
  public.companion_commands(int),
  public.companion_prefs_get(),
  public.companion_prefs_set(text, jsonb),
  public.companion_device_register(text, text, text),
  public.companion_device_remove(text),
  public.my_results(int),
  public.event_result(text)
to authenticated;

/* ========================================================================== */
/*  Key and schedule                                                          */
/* ========================================================================== */

do $$
declare
  v_key text := coalesce(current_setting('apex.companion_push_key', true), '');
begin
  if v_key <> '' and not exists (
    select 1 from vault.secrets where name = 'companion_push_key'
  ) then
    perform vault.create_secret(v_key, 'companion_push_key');
  end if;
end $$;

select cron.schedule('apex-companion-push', '* * * * *',
  $job$ select public.companion_push_poke(); $job$);
select cron.schedule('apex-companion-prune', '40 4 * * *',
  $job$ select public.companion_prune(); $job$);

notify pgrst, 'reload schema';
commit;
