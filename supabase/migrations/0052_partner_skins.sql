-- 0052_partner_skins.sql — a skin per partner code.
--
-- "One overlay, a skin per streamer. A skin is a small file of colours, font,
-- corners and a logo. Partners get their own; drivers who join with that
-- partner's code can pick it in Look. No partner-specific code to maintain."
--
-- The format is overlay/js/skin.js (versioned JSON). The app validates and
-- clamps every field before it is drawn — hex colours only, a whitelisted
-- font, a clamped radius — so this side only has to keep the stored object
-- small and the logo an image.
--
-- WHO MAY USE A SKIN (my_partner_skins below, the only read path):
--   * the PARTNER: the account linked to the code (referral_codes.owner_user_id,
--     set when the admin links a code to an email or approves an application);
--   * DRIVERS WHO JOINED WITH IT: an account whose referral_attributions row
--     names the code (written only by redeem_referral_code).
-- In both cases only while the code is ACTIVE (not turned off, not revoked):
-- ending a partnership takes the skin away with the code. Everyone else gets
-- an empty list, and the app shows no skin UI at all.
--
-- WHO MAY WRITE ONE:
--   * the PARTNER, for their own code only, from Settings ▸ Your overlay skin
--     (my_partner_skin_get / my_partner_skin_save): auth.uid() must be the
--     owner of an ACTIVE, un-revoked code. Drivers who joined with the code
--     cannot write — they only pick it in Look;
--   * admins (is_admin()), for any code, through the admin_* functions — they
--     can still override or delete a partner's skin.
-- Both write paths run the SAME checks (partner_skin_problem below). There are
-- NO table policies: RLS is on and every read and write goes through SECURITY
-- DEFINER functions, the arrangement referral_codes already uses (0023).
--
-- THE LOGO is a base64 data URL in its own column, capped at 200 000 characters
-- (~146 KB of image; the admin editor downsizes to 320x160 first, so a real
-- logo is 5–40 KB). Chosen over a Storage bucket because:
--   * the permission check is the SAME query that returns the skin — a bucket
--     would need its own storage.objects policies mirroring the owner /
--     attribution logic above, or signed URLs minted per driver;
--   * it arrives in the same round trip and is cached on disk with the skin,
--     so an offline start (OBS, the in-game layer) still has the logo;
--   * it is one more column, not a bucket to create and configure by hand.
-- The cost — a few tens of KB per skin per refresh (every 6 h) — is nothing.

create table if not exists public.partner_skins (
  -- One skin per code. Cascades: deleting a code deletes its skin.
  code        text primary key references public.referral_codes(code) on delete cascade,
  skin        jsonb not null
                check (jsonb_typeof(skin) = 'object' and octet_length(skin::text) <= 8192),
  logo        text
                check (
                  logo is null
                  or (length(logo) <= 200000
                      and logo ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$')
                ),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references auth.users(id) on delete set null
);

comment on table public.partner_skins is
  'Overlay skin per partner code (format: overlay/js/skin.js). Read via my_partner_skins() by the partner and drivers attributed to the code; written by admins via admin_partner_skin_save().';

alter table public.partner_skins enable row level security;
-- No client policy: see the header.

-- ---------------------------------------------------------------------------
-- partner_skin_problem — the one set of write checks, shared by the partner's
-- and the admin's save. NULL = fine, else a sentence for the person saving.
-- The size and logo-format limits are also the table's CHECKs; they are tested
-- here first so the person gets a sentence rather than a constraint name.
-- Internal: no client may call it (it reads nothing, but there is no reason to
-- expose it).
-- ---------------------------------------------------------------------------
create or replace function public.partner_skin_problem(p_skin jsonb, p_logo text)
returns text
language plpgsql
immutable
set search_path = public
as $$
begin
  if p_skin is null or jsonb_typeof(p_skin) <> 'object' then
    return 'That skin could not be read.';
  end if;
  if octet_length(p_skin::text) > 8192 then
    return 'That skin is too large.';
  end if;
  if coalesce((p_skin ->> 'v')::text, '1') <> '1' then
    return 'Unknown skin version.';
  end if;
  if nullif(p_logo, '') is not null and (
       length(p_logo) > 200000
       or p_logo !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$'
     ) then
    return 'The logo must be a PNG, JPEG or WebP under 150 KB.';
  end if;
  return null;
end;
$$;

revoke all on function public.partner_skin_problem(jsonb, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- my_partner_skins — the skins THIS account may use. [] for almost everyone.
--
-- Rows: { code, own, skin, logo, updatedAt }. `own` is true for the partner's
-- own code (wording only — "your skin" vs "<partner>'s skin").
-- ---------------------------------------------------------------------------
create or replace function public.my_partner_skins()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_out json;
begin
  if v_uid is null then
    return '[]'::json;
  end if;
  select coalesce(json_agg(json_build_object(
           'code', s.code,
           'own', c.owner_user_id is not distinct from v_uid,
           'skin', s.skin,
           'logo', s.logo,
           'updatedAt', s.updated_at
         ) order by s.code), '[]'::json)
    into v_out
    from public.partner_skins s
    join public.referral_codes c on c.code = s.code
   where c.active
     and c.revoked_at is null
     and (
       c.owner_user_id = v_uid
       or exists (
         select 1 from public.referral_attributions a
          where a.user_id = v_uid and a.code = s.code
       )
     );
  return v_out;
end;
$$;

revoke all on function public.my_partner_skins() from public, anon;
grant execute on function public.my_partner_skins() to authenticated;

-- ---------------------------------------------------------------------------
-- admin_partner_skin_list — which codes have a skin, for the Referrals pane.
-- ---------------------------------------------------------------------------
create or replace function public.admin_partner_skin_list()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  return coalesce((select json_agg(code order by code) from public.partner_skins), '[]'::json);
end;
$$;

revoke all on function public.admin_partner_skin_list() from public, anon;
grant execute on function public.admin_partner_skin_list() to authenticated;

-- ---------------------------------------------------------------------------
-- admin_partner_skin_get — one code's skin, for the editor. skin null = none yet.
-- ---------------------------------------------------------------------------
create or replace function public.admin_partner_skin_get(p_code text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text := public.referral_normalise(p_code);
  v_row  public.partner_skins%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  if not exists (select 1 from public.referral_codes where code = v_code) then
    return json_build_object('ok', false, 'error', 'No such code.');
  end if;
  select * into v_row from public.partner_skins where code = v_code;
  if not found then
    return json_build_object('ok', true, 'code', v_code, 'skin', null, 'logo', null);
  end if;
  return json_build_object(
    'ok', true, 'code', v_code, 'skin', v_row.skin, 'logo', v_row.logo,
    'updatedAt', v_row.updated_at
  );
end;
$$;

revoke all on function public.admin_partner_skin_get(text) from public, anon;
grant execute on function public.admin_partner_skin_get(text) to authenticated;

-- ---------------------------------------------------------------------------
-- my_partner_owned_code — which of the caller's codes the designer edits.
--
-- The caller must OWN the code (referral_codes.owner_user_id = auth.uid()) and
-- it must be ACTIVE and not revoked. With p_code: that code, if it qualifies.
-- Without: the oldest qualifying code (created_at, then code), so a partner
-- who somehow owns several always lands on the same one. NULL = not a partner.
-- Internal, like partner_skin_problem: auth.uid() is read inside the SECURITY
-- DEFINER callers below.
-- ---------------------------------------------------------------------------
create or replace function public.my_partner_owned_code(p_uid uuid, p_code text)
returns text
language sql
stable
set search_path = public
as $$
  select c.code
    from public.referral_codes c
   where p_uid is not null
     and c.owner_user_id = p_uid
     and c.active
     and c.revoked_at is null
     and (p_code is null or c.code = public.referral_normalise(p_code))
   order by c.created_at, c.code
   limit 1;
$$;

revoke all on function public.my_partner_owned_code(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- my_partner_skin_get — the partner's own code and its skin, for Settings ▸
-- Your overlay skin. NULL for anyone who is not a partner (the app shows no
-- trace of the designer then).
--
-- { code, codes, skin, logo, updatedAt, drivers }:
--   codes   every active code this partner owns (the designer offers a choice
--           only when there is more than one);
--   skin    null until one is saved;
--   drivers how many accounts joined with this code — the "who will see it"
--           line. A count only, never who.
-- ---------------------------------------------------------------------------
create or replace function public.my_partner_skin_get(p_code text default null)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_code text := public.my_partner_owned_code(v_uid, nullif(p_code, ''));
  v_row  public.partner_skins%rowtype;
begin
  if v_code is null then
    return null;
  end if;
  select * into v_row from public.partner_skins where code = v_code;
  return json_build_object(
    'code', v_code,
    'codes', (select coalesce(json_agg(c.code order by c.created_at, c.code), '[]'::json)
                from public.referral_codes c
               where c.owner_user_id = v_uid and c.active and c.revoked_at is null),
    'skin', v_row.skin,
    'logo', v_row.logo,
    'updatedAt', v_row.updated_at,
    'drivers', (select count(*) from public.referral_attributions a
                 where a.code = v_code and a.user_id <> v_uid)
  );
end;
$$;

revoke all on function public.my_partner_skin_get(text) from public, anon;
grant execute on function public.my_partner_skin_get(text) to authenticated;

-- ---------------------------------------------------------------------------
-- my_partner_skin_save — the partner saves (publishes) their own code's skin.
-- Same checks as the admin save; records who saved it.
-- ---------------------------------------------------------------------------
create or replace function public.my_partner_skin_save(p_skin jsonb, p_logo text default null, p_code text default null)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_code    text := public.my_partner_owned_code(v_uid, nullif(p_code, ''));
  v_logo    text := nullif(p_logo, '');
  v_problem text;
begin
  if v_code is null then
    return json_build_object('ok', false, 'error', 'Only a partner can design a skin.');
  end if;
  v_problem := public.partner_skin_problem(p_skin, v_logo);
  if v_problem is not null then
    return json_build_object('ok', false, 'error', v_problem);
  end if;

  insert into public.partner_skins (code, skin, logo, updated_at, updated_by)
  values (v_code, p_skin, v_logo, now(), v_uid)
  on conflict (code) do update
     set skin = excluded.skin,
         logo = excluded.logo,
         updated_at = now(),
         updated_by = excluded.updated_by;

  return json_build_object('ok', true, 'code', v_code);
end;
$$;

revoke all on function public.my_partner_skin_save(jsonb, text, text) from public, anon;
grant execute on function public.my_partner_skin_save(jsonb, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- admin_partner_skin_save — create or replace any code's skin (overrides the
-- partner's own).
-- ---------------------------------------------------------------------------
create or replace function public.admin_partner_skin_save(p_code text, p_skin jsonb, p_logo text default null)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code    text := public.referral_normalise(p_code);
  v_logo    text := nullif(p_logo, '');
  v_problem text;
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  if not exists (select 1 from public.referral_codes where code = v_code) then
    return json_build_object('ok', false, 'error', 'No such code.');
  end if;
  v_problem := public.partner_skin_problem(p_skin, v_logo);
  if v_problem is not null then
    return json_build_object('ok', false, 'error', v_problem);
  end if;

  insert into public.partner_skins (code, skin, logo, updated_at, updated_by)
  values (v_code, p_skin, v_logo, now(), (select auth.uid()))
  on conflict (code) do update
     set skin = excluded.skin,
         logo = excluded.logo,
         updated_at = now(),
         updated_by = excluded.updated_by;

  return json_build_object('ok', true, 'code', v_code);
end;
$$;

revoke all on function public.admin_partner_skin_save(text, jsonb, text) from public, anon;
grant execute on function public.admin_partner_skin_save(text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- admin_partner_skin_delete — back to the Apex look for that partner.
-- ---------------------------------------------------------------------------
create or replace function public.admin_partner_skin_delete(p_code text)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code text := public.referral_normalise(p_code);
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  delete from public.partner_skins where code = v_code;
  return json_build_object('ok', true, 'code', v_code);
end;
$$;

revoke all on function public.admin_partner_skin_delete(text) from public, anon;
grant execute on function public.admin_partner_skin_delete(text) to authenticated;
