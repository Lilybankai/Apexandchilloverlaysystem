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
-- WHO MAY WRITE ONE: admins only (is_admin()), through the three admin_*
-- functions. There are NO table policies: RLS is on and every read and write
-- goes through SECURITY DEFINER functions, the arrangement referral_codes
-- already uses (0023).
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
-- admin_partner_skin_save — create or replace one code's skin.
--
-- The size and logo-format limits are the table's CHECKs; they are tested here
-- first so the admin gets a sentence rather than a constraint name.
-- ---------------------------------------------------------------------------
create or replace function public.admin_partner_skin_save(p_code text, p_skin jsonb, p_logo text default null)
returns json
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_code text := public.referral_normalise(p_code);
  v_logo text := nullif(p_logo, '');
begin
  if not public.is_admin() then
    raise exception 'admin only';
  end if;
  if not exists (select 1 from public.referral_codes where code = v_code) then
    return json_build_object('ok', false, 'error', 'No such code.');
  end if;
  if p_skin is null or jsonb_typeof(p_skin) <> 'object' then
    return json_build_object('ok', false, 'error', 'That skin could not be read.');
  end if;
  if octet_length(p_skin::text) > 8192 then
    return json_build_object('ok', false, 'error', 'That skin is too large.');
  end if;
  if coalesce((p_skin ->> 'v')::text, '1') <> '1' then
    return json_build_object('ok', false, 'error', 'Unknown skin version.');
  end if;
  if v_logo is not null and (
       length(v_logo) > 200000
       or v_logo !~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$'
     ) then
    return json_build_object('ok', false, 'error', 'The logo must be a PNG, JPEG or WebP under 150 KB.');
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
