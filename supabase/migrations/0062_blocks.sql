-- 0062_blocks.sql — blocking somebody in the phone app. Apply after 0059.
-- Additive and re-runnable. A person you block cannot send you pit calls or messages,
-- and their shared setups are left out of your list. They are not told: a message
-- they try to send says only that you are not taking messages from them.
begin;
set local lock_timeout = '5s';

create table if not exists public.companion_blocks (
  user_id    uuid not null references auth.users (id) on delete cascade,
  blocked_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id),
  check (user_id <> blocked_id)
);
create index if not exists companion_blocks_blocked_idx on public.companion_blocks (blocked_id);
alter table public.companion_blocks enable row level security;
revoke all on public.companion_blocks from public, anon, authenticated;

-- Everybody I have blocked, and the setups of theirs to leave out.
create or replace function public.companion_blocked()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when auth.uid() is null then jsonb_build_object('ok', false, 'reason', 'not_signed_in')
    else jsonb_build_object('ok', true,
      'people', (select coalesce(jsonb_agg(jsonb_build_object('user_id', b.blocked_id,
                          'name', coalesce(nullif(public.companion_clean(d.display_name, 40), ''), 'Driver')) order by b.created_at desc), '[]'::jsonb)
                   from public.companion_blocks b left join public.public_drivers d on d.id = b.blocked_id
                  where b.user_id = auth.uid()),
      'setups', (select coalesce(jsonb_agg(s.id), '[]'::jsonb)
                   from public.companion_blocks b join public.setups s on s.owner_id = b.blocked_id and s.is_public
                  where b.user_id = auth.uid())) end;
$$;

-- By person, or by one of their shared setups: the setup list does not say whose id it is.
create or replace function public.companion_block(p_on boolean, p_user uuid default null, p_setup uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_who uuid := p_user;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'reason', 'not_signed_in'); end if;
  if v_who is null then
    select s.owner_id into v_who from public.setups s where s.id = p_setup and s.is_public;
  end if;
  if v_who is null or v_who = v_uid then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if p_on is not true then
    delete from public.companion_blocks b where b.user_id = v_uid and b.blocked_id = v_who;
    return jsonb_build_object('ok', true);
  end if;
  -- The same answer for an id nobody has.
  if not exists (select 1 from auth.users u where u.id = v_who) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if (select count(*) from public.companion_blocks b where b.user_id = v_uid) >= 200 then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited');
  end if;
  insert into public.companion_blocks (user_id, blocked_id) values (v_uid, v_who) on conflict do nothing;
  -- Whatever of theirs is still waiting for me goes too.
  update public.companion_commands c set status = 'superseded', answered_at = now()
   where c.from_user = v_who and c.to_user = v_uid and c.status in ('pending', 'delivered') and c.expires_at > now();
  return jsonb_build_object('ok', true);
end $$;

-- From 0059, plus the block.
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
    if exists (select 1 from public.companion_blocks b where b.user_id = v_to and b.blocked_id = v_uid) then
      return jsonb_build_object('ok', false, 'reason', 'not_taking');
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

revoke all on function public.companion_blocked(), public.companion_block(boolean, uuid, uuid),
  public.companion_send(text, jsonb, uuid, uuid) from public, anon, authenticated;
grant execute on function public.companion_blocked(), public.companion_block(boolean, uuid, uuid),
  public.companion_send(text, jsonb, uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
