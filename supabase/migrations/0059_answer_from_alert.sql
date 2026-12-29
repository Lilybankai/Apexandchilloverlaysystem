-- 0059_answer_from_alert.sql — pit calls, messages and "you're in next" as
-- alerts with buttons, and somewhere to keep the answers.
--
--   Calls     companion_send() now also alerts the recipient's phones, at once
--             rather than on the next minute. The answer is pc_command_ack(), the
--             same door the PC uses, so whichever answers first wins and the other
--             is told. The sender hears once per pit call.
--   Next up   the alert carries the stint it is about. companion_next_answer()
--             takes "ready" or "cannot" from that stint's own driver while the
--             stint is still the next one, and tells the rest of the planner team.
--             companion_next_answers() is what the pit wall reads.
--   Setting   one new alert key, 'calls'. A saved row without it means on: that is
--             what companion_wants() already says of any key it cannot find.
--
-- Buttons need the phone's help: an app that can draw them says so by ending its
-- version in '+answers' when it registers. Any other phone gets a plain alert.
--
-- Functions from 0055 that change are replaced whole, copied from there with only
-- the change made: companion_enqueue, pc_command_ack, companion_send,
-- companion_prefs_get, companion_prefs_set, companion_push_due.
--
-- Works with the companion-push function from before or after it. Apply after 0055
-- and 0057. Re-runnable.

begin;
set local lock_timeout = '5s';

-- One answer per stint. The stint belongs to one event, so an answer can never
-- reach a later one. No foreign key: the planner is another product's schema.
create table if not exists public.companion_next_ready (
  stint_id    uuid primary key,
  event_id    uuid not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  answer      text not null check (answer in ('ready', 'cannot')),
  changes     int not null default 1,
  answered_at timestamptz not null default now()
);
create index if not exists companion_next_ready_event_idx on public.companion_next_ready (event_id);
create index if not exists companion_next_ready_user_idx on public.companion_next_ready (user_id);
alter table public.companion_next_ready enable row level security;
revoke all on public.companion_next_ready from public, anon, authenticated;

-- Set when an alert that was sent has been answered or replaced: the person's
-- phones are asked, silently, to take it down.
alter table public.companion_push_outbox add column if not exists clear_at timestamptz;
create index if not exists companion_push_outbox_clear_idx
  on public.companion_push_outbox (clear_at) where clear_at is not null;

/* ========================================================================== */
/*  Helpers (internal)                                                        */
/* ========================================================================== */

-- "Box in 3 laps"
create or replace function public.companion_box_words(p jsonb)
returns text language sql immutable set search_path = ''
as $$
  select case (p ->> 'inLaps')::int when 0 then 'Box this lap' when 1 then 'Box in 1 lap'
              else 'Box in ' || (p ->> 'inLaps') || ' laps' end;
$$;

-- "Fuel, tyres. Watch the kerb", in the order the PC lists them.
create or replace function public.companion_job_words(p jsonb)
returns text language sql immutable set search_path = ''
as $$
  select concat_ws('. ',
    (select upper(left(w, 1)) || substr(w, 2) from (
       select string_agg(j.word, ', ' order by j.n) as w
         from (values (1, 'fuel', 'fuel'), (2, 'energy', 'energy'), (3, 'tyres', 'tyres'),
                      (4, 'repair', 'repair'), (5, 'no_repair', 'no repair'), (6, 'swap', 'driver swap')
              ) as j(n, id, word) where p -> 'jobs' ? j.id) q),
    p ->> 'note');
$$;

create or replace function public.companion_first_name(p_user uuid, p_else text)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((select nullif(public.companion_clean(d.display_name, 24), '')
                     from public.public_drivers d where d.id = p_user), p_else);
$$;

-- This person's phones, and which of them can draw the buttons.
create or replace function public.companion_phones(p_user uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('token', d.token, 'platform', d.platform,
                                               'buttons', d.app_version like '%+answers')), '[]'::jsonb)
    from public.companion_devices d where d.user_id = p_user;
$$;

-- Wake the sender now. companion_push_poke() without its look at every source:
-- a pit call cannot wait for the minute, and need not pay for the rest.
create or replace function public.companion_push_wake()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_key text;
begin
  if to_regclass('vault.decrypted_secrets') is null then return false; end if;
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'companion_push_key';
  if coalesce(v_key, '') = '' then return false; end if;
  perform net.http_post(
    url     := 'https://svtyxuhbsbbodsecbnsc.supabase.co/functions/v1/companion-push',
    headers := jsonb_build_object(
                 'Content-Type',   'application/json',
                 'Authorization',  'Bearer sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w',
                 'x-dispatch-key', v_key),
    body    := '{}'::jsonb,
    timeout_milliseconds := 50000);
  return true;
-- The minute cron sends it if this could not.
exception when others then
  raise warning 'companion_push_wake (%): %', sqlstate, sqlerrm;
  return false;
end $$;

-- Queue a 'calls' alert. `data` says no more than the buttons need.
create or replace function public.companion_enqueue_call(
  p_user uuid, p_key text, p_title text, p_body text, p_data jsonb, p_expires timestamptz
)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.companion_devices d where d.user_id = p_user)
     or not public.companion_wants(p_user, 'calls') then
    return false;
  end if;
  insert into public.companion_push_outbox (user_id, kind, event_key, title, body, data, expires_at)
  values (p_user, 'calls', left(p_key, 300),
          public.companion_clean(p_title, 80), public.companion_clean(p_body, 180),
          p_data || '{"kind": "calls"}'::jsonb, p_expires)
  on conflict (user_id, event_key) do nothing;
  return found;
end $$;

-- An alert about this call or stint is out of date: drop it if it has not gone,
-- ask for it back if it has.
create or replace function public.companion_call_over(p_user uuid, p_id uuid)
returns void language sql security definer set search_path = ''
as $$
  update public.companion_push_outbox o
     set clear_at = case when o.status = 'pending' then null else now() end,
         error    = case when o.status = 'pending' then 'answered' else o.error end,
         status   = case when o.status = 'pending' then 'skipped' else o.status end
   where o.user_id = p_user and o.data ->> 'id' = p_id::text
     and o.status in ('pending', 'sending', 'sent')
     and o.created_at > now() - interval '1 day';
$$;

create or replace function public.companion_call_alert(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  c      public.companion_commands%rowtype;
  v_from text;
  v_data jsonb;
begin
  select * into c from public.companion_commands x where x.id = p_id;
  v_from := public.companion_first_name(c.from_user, 'Your team');
  v_data := jsonb_build_object('url', '/team', 'act', c.kind, 'id', c.id, 'to', c.to_user, 'until', c.expires_at);
  if c.kind = 'pit_call' then
    v_data := v_data || jsonb_build_object('tag', 'call:' || c.from_user);
    if public.companion_enqueue_call(c.to_user, 'call:' || c.id,
         v_from || ': ' || lower(left(public.companion_box_words(c.payload), 1)) || substr(public.companion_box_words(c.payload), 2),
         coalesce(nullif(public.companion_job_words(c.payload), ''), 'Can you make it?'),
         v_data, c.expires_at)
    then perform public.companion_push_wake(); end if;
  else
    -- `from` is who a reply goes to.
    v_data := v_data || jsonb_build_object('tag', 'msg:' || c.id, 'from', c.from_user);
    if public.companion_enqueue_call(c.to_user, 'call:' || c.id, v_from, c.payload ->> 'text', v_data, c.expires_at)
    then perform public.companion_push_wake(); end if;
  end if;
end $$;

-- Answered on a PC or a phone: take the alert off the others, and tell whoever
-- made a pit call. "Got it" on a message shows in the app and rings nobody.
create or replace function public.companion_call_answered(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  c      public.companion_commands%rowtype;
  v_name text;
begin
  select * into c from public.companion_commands x where x.id = p_id;
  perform public.companion_call_over(c.to_user, c.id);
  if c.kind = 'pit_call' and c.from_user <> c.to_user and c.status in ('confirmed', 'declined') then
    v_name := public.companion_first_name(c.to_user, 'Your driver');
    perform public.companion_enqueue_call(c.from_user, 'call_answer:' || c.id,
      case c.status when 'confirmed' then v_name || ' confirmed your pit call'
                    else v_name || ' can''t make that pit call' end,
      concat_ws(': ', public.companion_box_words(c.payload), nullif(lower(public.companion_job_words(c.payload - 'note')), '')) || '.',
      jsonb_build_object('url', '/team', 'tag', 'answer:' || c.id), now() + interval '10 minutes');
  end if;
  perform public.companion_push_wake()
    where exists (select 1 from public.companion_devices d where d.user_id in (c.from_user, c.to_user));
end $$;

/* ========================================================================== */
/*  Changed from 0055                                                         */
/* ========================================================================== */

-- Calls have their own limits and must not use up the day's forty.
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
     where o.user_id = p_user and o.kind <> 'calls'
       and o.created_at > now() - interval '24 hours') >= 40 then
    return false;
  end if;
  insert into public.companion_push_outbox (user_id, kind, event_key, title, body, data, expires_at)
  values (p_user, p_kind, left(p_key, 300),
          public.companion_clean(p_title, 80), public.companion_clean(p_body, 180),
          jsonb_build_object('url', p_url, 'kind', p_kind), now() + p_ttl)
  on conflict (user_id, event_key) do nothing;
  return true;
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
  -- 'done' on a pit call or a message only says the PC showed it: the driver may
  -- still answer it.
  if c.status not in ('pending', 'delivered')
     and not (c.kind in ('pit_call', 'message') and c.status = 'done' and p_status in ('confirmed', 'declined')) then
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
  if c.kind in ('pit_call', 'message') and p_status <> 'done' then
    begin
      perform public.companion_call_answered(c.id);
    exception when others then raise warning 'companion_call_answered (%): %', sqlstate, sqlerrm; end;
  end if;
  return jsonb_build_object('ok', true);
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
    -- now() is this transaction's, so these are exactly the ones just replaced.
    perform public.companion_call_over(c.to_user, c.id) from public.companion_commands c
     where c.from_user = v_uid and c.to_user = v_to and c.kind = 'pit_call'
       and c.status = 'superseded' and c.answered_at = now();
  end if;

  insert into public.companion_commands (from_user, to_user, client_id, kind, payload, expires_at)
  values (v_uid, v_to, p_client_id, p_kind, v_payload,
          now() + case p_kind when 'setup_install' then interval '14 days'
                              when 'overlays'      then interval '2 minutes'
                              when 'pit_call'      then interval '10 minutes'
                              else                      interval '5 minutes' end)
  returning id into v_id;
  -- To my own PC from my own phone: nobody else to tell. An alert that cannot be
  -- queued must never cost the call itself.
  if v_to <> v_uid and p_kind in ('pit_call', 'message') then
    begin
      perform public.companion_call_alert(v_id);
    exception when others then raise warning 'companion_call_alert (%): %', sqlstate, sqlerrm; end;
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.companion_prefs_get()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is null
    then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true, 'prefs',
      (select jsonb_build_object('role', p.role, 'alerts', '{"calls": true}'::jsonb || p.alerts)
         from public.companion_prefs p where p.user_id = auth.uid())) end;
$$;

create or replace function public.companion_prefs_set(p_role text, p_alerts jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_keys text[] := array['next_up', 'pit_window', 'fuel_off', 'damage_rain',
                         'result_ready', 'lap_beaten', 'new_setup', 'race_soon', 'calls'];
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
  insert into public.companion_prefs (user_id, role, alerts)
  select v_uid, p_role, jsonb_object_agg(k, k = any (v_on)) || p_alerts from unnest(v_keys) k
  on conflict (user_id) do update
    set role = excluded.role, alerts = excluded.alerts, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ========================================================================== */
/*  "You're in next"                                                          */
/* ========================================================================== */

-- Give a queued "you're in next" its stint, and so its buttons. Both sources
-- already say which stint in the key they are queued under: the relay's by id, the
-- planner's through its own notice ('next_up:' names the stint before it).
create or replace function public.companion_next_buttons()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if to_regclass('planner.stints') is null or to_regclass('planner.notifications') is null then return; end if;
  update public.companion_push_outbox o
     set data = o.data || jsonb_build_object('act', 'next', 'id', q.stint_id, 'to', o.user_id,
                                             'until', q.until, 'tag', 'next:' || q.stint_id)
    from (
      select x.id, n.id as stint_id,
             greatest(coalesce(c.actual_start_at, now()) + make_interval(mins => c.planned_min),
                      now() + interval '15 minutes') as until
        from public.companion_push_outbox x
        left join planner.notifications p on x.event_key = 'plan:' || p.id
        left join planner.stints was on p.dedupe_key = 'next_up:' || was.id
        join planner.stints n
          on x.event_key = 'next_laps:' || n.id
          or p.dedupe_key = 'get_ready:' || n.id
          or (n.event_id = was.event_id and n.seq = was.seq + 1)
        join planner.stints c on c.event_id = n.event_id and c.seq = n.seq - 1 and c.status = 'on_track'
        join planner.event_drivers d on d.id = n.driver_id and d.user_id = x.user_id
       where x.kind = 'next_up' and x.status = 'pending' and not x.data ? 'act' and n.status = 'planned'
    ) q
   where o.id = q.id;
end $$;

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
   where n.id = p_stint;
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
       where t.team_id = s.team_id and t.user_id <> v_uid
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

-- What the next drivers of my planner teams have said. Only answers that still
-- stand: the race is on, the stint has not started, and it is still theirs.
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
   where t.user_id = v_uid;
  return jsonb_build_object('ok', true, 'answers', v_rows);
end $$;

/* ========================================================================== */
/*  Sending (service_role only)                                               */
/* ========================================================================== */

-- Changed from 0055: buttons on "you're in next", which phones can draw them, and
-- no second scan when there is already something to send.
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

  -- Answered while Expo was refusing it: do not send it now.
  update public.companion_push_outbox o set status = 'skipped', error = 'answered', clear_at = null
   where o.status = 'pending' and o.clear_at is not null;

  -- The cron has just scanned when it wakes the sender with something due, and a
  -- call must not count as an extra pass over the relay (fuel_off counts passes).
  if not exists (select 1 from public.companion_push_outbox o
                  where o.status = 'pending' and o.not_before <= now()) then
    perform public.companion_alerts_scan();
  end if;
  begin perform public.companion_next_buttons();
  exception when others then raise warning 'companion_next_buttons (%): %', sqlstate, sqlerrm; end;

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
                        from public.companion_devices d where d.user_id = t.user_id),
           'phones', public.companion_phones(t.user_id))
         order by t.id), '[]'::jsonb)
    into v_rows from taken t;
  return v_rows;
end $$;

-- Alerts to take down, each handed out once. Best effort: a phone that misses it
-- tidies up when the app is next opened.
create or replace function public.companion_push_clears()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  with done as (
    update public.companion_push_outbox o set clear_at = null
     where o.clear_at is not null and o.status = 'sent'
    returning o.user_id, o.data ->> 'id' as id, o.sent_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'phones', public.companion_phones(d.user_id))), '[]'::jsonb)
    into v_rows from done d where d.sent_at > now() - interval '1 hour';
  return v_rows;
end $$;

/* ========================================================================== */
/*  Who may call what                                                         */
/* ========================================================================== */
-- Default privileges here give new functions to anon and authenticated by name.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in (
         'companion_box_words', 'companion_job_words', 'companion_first_name', 'companion_phones',
         'companion_push_wake', 'companion_enqueue_call', 'companion_call_over', 'companion_call_alert',
         'companion_call_answered', 'companion_next_buttons', 'companion_push_clears',
         'companion_next_answer', 'companion_next_answers')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

grant execute on function
  public.companion_next_answer(uuid, text),
  public.companion_next_answers()
to authenticated;

notify pgrst, 'reload schema';
commit;
