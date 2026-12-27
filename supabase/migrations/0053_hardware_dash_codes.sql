-- 0053_hardware_dash_codes.sql — the code card in a hardware dash box.
--
-- The Apex dash (electron/dash) is for beta testers and for people who bought
-- a hardware dash. The box holds a single-use code; registering it ties the
-- dash to that account, on any release channel. It does NOT grant membership:
-- the app itself is still behind entitlement_status().
--
-- Its own table and RPC rather than a third branch in redeem_code(): that
-- function is the live path to free access and referral discounts, and older
-- app versions read any non-referral success from it as "league access".
--
-- RLS is on with no policies: every read and write goes through the SECURITY
-- DEFINER functions below, like league_codes and partner_skins.
-- Re-runnable.

create table if not exists public.hardware_dash_codes (
  code        text primary key,
  note        text not null default '',
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  -- Null again when that account is deleted: the dash can then be registered
  -- to its owner's next account.
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_at timestamptz,
  revoked_at  timestamptz
);

create unique index if not exists hardware_dash_codes_plain
  on public.hardware_dash_codes (upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')));
create index if not exists hardware_dash_codes_redeemed_by
  on public.hardware_dash_codes (redeemed_by);

alter table public.hardware_dash_codes enable row level security;

-- ---------------------------------------------------------------------------
-- my_hardware_dash — has THIS account registered a dash?  { owned }
-- ---------------------------------------------------------------------------
create or replace function public.my_hardware_dash()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object('owned', exists (
    select 1 from public.hardware_dash_codes c
     where c.redeemed_by = (select auth.uid()) and c.revoked_at is null
  ));
$$;

-- ---------------------------------------------------------------------------
-- redeem_dash_code — first account to register a code keeps it. Typing it
-- again on the same account is fine (a reinstall, a second PC).
-- ---------------------------------------------------------------------------
create or replace function public.redeem_dash_code(p_code text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_row  public.hardware_dash_codes%rowtype;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;
  select * into v_row
    from public.hardware_dash_codes c
   where upper(regexp_replace(c.code, '[^A-Za-z0-9]', '', 'g')) = v_code
   for update;
  if not found then
    return json_build_object('ok', false, 'error', 'That code isn’t recognised. Check the card in the box.');
  end if;
  if v_row.revoked_at is not null then
    return json_build_object('ok', false, 'error', 'That code has been turned off.');
  end if;
  if v_row.redeemed_by is not null and v_row.redeemed_by <> v_uid then
    return json_build_object('ok', false, 'error', 'That code is already registered to another account.');
  end if;
  if v_row.redeemed_by is null then
    update public.hardware_dash_codes
       set redeemed_by = v_uid, redeemed_at = now()
     where code = v_row.code;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_issue_dash_codes — cut N codes for a batch of boxes. 48 random bits.
-- ---------------------------------------------------------------------------
create or replace function public.admin_issue_dash_codes(p_count int, p_note text)
returns setof text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_hex  text;
  v_code text;
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  for i in 1..greatest(1, least(coalesce(p_count, 1), 200)) loop
    loop
      v_hex  := upper(replace(gen_random_uuid()::text, '-', ''));
      v_code := 'DASH-' || substr(v_hex, 1, 4) || '-' || substr(v_hex, 5, 4) || '-' || substr(v_hex, 9, 4);
      begin
        insert into public.hardware_dash_codes (code, note, created_by)
        values (v_code, left(btrim(coalesce(p_note, '')), 120), (select auth.uid()));
        exit;
      exception when unique_violation then
        null; -- roll again
      end;
    end loop;
    return next v_code;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_dash_codes — every code and what became of it, newest first.
-- ---------------------------------------------------------------------------
create or replace function public.admin_dash_codes()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  return (
    select coalesce(json_agg(json_build_object(
             'code', c.code,
             'note', c.note,
             'created_at', c.created_at,
             'redeemed_at', case when c.redeemed_by is not null then c.redeemed_at end,
             'redeemed_by_name', p.display_name,
             'revoked_at', c.revoked_at
           ) order by c.created_at desc, c.code), '[]'::json)
      from public.hardware_dash_codes c
      left join public.profiles p on p.id = c.redeemed_by
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_dash_code_set — 'revoke' (a refund), 'restore', or 'release' (the dash
-- was sold on or registered to the wrong account: the code can be used again).
-- ---------------------------------------------------------------------------
create or replace function public.admin_dash_code_set(p_code text, p_action text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'not_admin';
  end if;
  if p_action = 'revoke' then
    update public.hardware_dash_codes set revoked_at = coalesce(revoked_at, now()) where code = p_code;
  elsif p_action = 'restore' then
    update public.hardware_dash_codes set revoked_at = null where code = p_code;
  elsif p_action = 'release' then
    update public.hardware_dash_codes set redeemed_by = null, redeemed_at = null where code = p_code;
  else
    return json_build_object('ok', false, 'error', 'Unknown action.');
  end if;
  if not found then
    return json_build_object('ok', false, 'error', 'No such code.');
  end if;
  return json_build_object('ok', true);
end;
$$;

revoke all on function public.my_hardware_dash()                 from public, anon;
revoke all on function public.redeem_dash_code(text)             from public, anon;
revoke all on function public.admin_issue_dash_codes(int, text)  from public, anon;
revoke all on function public.admin_dash_codes()                 from public, anon;
revoke all on function public.admin_dash_code_set(text, text)    from public, anon;
grant execute on function public.my_hardware_dash()                to authenticated;
grant execute on function public.redeem_dash_code(text)            to authenticated;
grant execute on function public.admin_issue_dash_codes(int, text) to authenticated;
grant execute on function public.admin_dash_codes()                to authenticated;
grant execute on function public.admin_dash_code_set(text, text)   to authenticated;
