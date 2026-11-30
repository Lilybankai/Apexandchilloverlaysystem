-- 0049_announce_marketing_consent.sql — announcements go only to people who
-- asked for them.
--
-- ## What was wrong
--
-- The register screen has a box, "Email me app updates & league news", and
-- electron/auth.js writes its answer to auth.users.raw_user_meta_data
-- ->> 'marketing_opt_in'. Nothing ever read it. The `announce` campaign (0030)
-- mails every account that existed at announce_at, and the Privacy Policy
-- says "Marketing emails are only sent if you opted in". Worse, the box was
-- PRE-TICKED until 1.3.17, and a pre-ticked box is not consent under UK GDPR /
-- PECR — so a `true` written by an older build cannot be relied on either.
--
-- ## What this changes
--
-- One CTE of email_lifecycle_due(): `announce_base` now requires
--
--   1. marketing_opt_in = true in the account's metadata, AND
--   2. the account was created on or after email_settings.marketing_consent_since,
--      the moment the unticked box shipped. An older account's `true` came from
--      the pre-ticked box and is treated as NOT opted in; an account with no
--      flag at all (created before the box existed) is not opted in either.
--
-- So nobody is silently opted in. Existing accounts get no announcements until
-- they opt in through a path that records a fresh choice (there is none in the
-- app yet — a Settings toggle that writes marketing_opt_in AND the time it was
-- chosen would be the way, and this CTE would then read that time instead of
-- the account's created_at).
--
-- ## What this does NOT change
--
-- The `trial` and `nudge` campaigns are untouched: they are the sequences an
-- account is in because of what it did (started a trial / signed up and did not
-- start one), every mail carries the one-click unsubscribe, and they keep
-- respecting `lifecycle_opt_out` as before. The transactional outbox (0029)
-- never went through this function and still reaches everyone. NOTE the trial's
-- last-day reminder (trial/day7) rides the unsubscribable `trial` campaign, so
-- someone who unsubscribed from the trial emails does not get it.
--
-- ## Applying it
--
-- Apply when the 1.3.17 build (the one with the unticked box) is released:
-- `marketing_consent_since` is set to now() by this migration if it is still
-- null, which is the cut-over. To move it, for instance to the exact release
-- time:
--
--   update public.email_settings set marketing_consent_since = '<release time>' where id = true;
--
-- Setting it back to null stops announcements reaching anybody at all.
--
-- The function body is byte-for-byte 0030's except for the announce_base CTE.
-- If the live definition has drifted since 0030, merge rather than overwrite
-- (compare with `select pg_get_functiondef('public.email_lifecycle_due(integer)'::regprocedure);`).
--
-- Re-runnable: `add column if not exists`, `where ... is null`, `create or replace`.

-- ---------------------------------------------------------------------------
-- 1. The consent cut-over
-- ---------------------------------------------------------------------------

alter table public.email_settings
  add column if not exists marketing_consent_since timestamptz;

comment on column public.email_settings.marketing_consent_since is
  'Accounts created before this moment registered with a pre-ticked marketing box, so their marketing_opt_in is not treated as consent. Null = nobody counts as opted in.';

update public.email_settings
   set marketing_consent_since = now()
 where id = true
   and marketing_consent_since is null;

-- ---------------------------------------------------------------------------
-- 2. The scheduler: announcements need consent
-- ---------------------------------------------------------------------------

create or replace function public.email_lifecycle_due(p_limit integer default 50)
returns table(user_id uuid, email text, first_name text, campaign text, step text,
              due_at timestamptz, unsubscribe_token uuid, variant text,
              opened_app boolean, trial_end timestamptz, days_left integer)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_cfg public.email_settings%rowtype;
  v_hour int;
begin
  select * into v_cfg from public.email_settings where id = true;
  if not found or not v_cfg.enabled then
    return;
  end if;

  v_hour := extract(hour from (now() at time zone 'Europe/London'))::int;

  insert into public.email_prefs (user_id)
  select p.id from public.profiles p
  where not exists (select 1 from public.email_prefs e where e.user_id = p.id)
  on conflict do nothing;

  return query
  with
  opened as (
    select a.user_id as uid from public.app_sessions a group by a.user_id
  ),
  trial_base as (
    select b.user_id                                    as uid,
           b.started_at                                 as anchor,
           'trial'::text                                as camp,
           b.trial_end                                  as t_end,
           case when b.status = 'trialing' then 'convert' else 'thanks' end as var
    from public.billing_subscriptions b
    where b.trial_end   is not null
      and b.started_at  is not null
      and b.status in ('trialing', 'active', 'past_due')
      and not b.cancel_at_period_end
  ),
  nudge_base as (
    select p.id                    as uid,
           p.created_at            as anchor,
           'nudge'::text           as camp,
           null::timestamptz       as t_end,
           'default'::text         as var
    from public.profiles p
    left join public.billing_subscriptions b on b.user_id = p.id
    where coalesce(b.status, 'none') in ('none', 'incomplete', 'incomplete_expired')
      and b.started_at is null
      and p.free_access_reason is null
  ),
  -- The broadcast. Marketing, so ONLY accounts that ticked the (unticked by
  -- default) box — and only accounts created after that box shipped, because
  -- before marketing_consent_since it came pre-ticked and its `true` is not
  -- consent. No flag, a false flag, or a null cut-over: not sent. Still
  -- anchored on the announcement itself; null announce_at yields no rows.
  announce_base as (
    select p.id                    as uid,
           v_cfg.announce_at       as anchor,
           'announce'::text        as camp,
           null::timestamptz       as t_end,
           'default'::text         as var
    from public.profiles p
    join auth.users au on au.id = p.id
    where v_cfg.announce_at is not null
      and p.created_at <= v_cfg.announce_at
      and v_cfg.marketing_consent_since is not null
      and au.created_at >= v_cfg.marketing_consent_since
      and coalesce(au.raw_user_meta_data ->> 'marketing_opt_in', '') = 'true'
  ),
  base as (
    select * from trial_base
    union all
    select * from nudge_base
    union all
    select * from announce_base
  ),
  candidate as (
    select b.uid,
           b.camp,
           s.step,
           s.position,
           b.anchor + make_interval(mins => (s.offset_hours * 60)::int) as due,
           s.respect_window,
           b.t_end,
           b.var
    from base b
    join public.email_lifecycle_steps s
      on s.campaign = b.camp and s.active
  )
  select c.uid,
         u.email::text,
         coalesce(nullif(split_part(btrim(pr.display_name), ' ', 1), ''), '')::text,
         c.camp,
         c.step,
         c.due,
         ep.unsubscribe_token,
         c.var,
         (o.uid is not null),
         c.t_end,
         case when c.t_end is null then null
              else greatest(0, ceil(extract(epoch from (c.t_end - now())) / 86400)::int)
         end
  from candidate c
  join public.profiles     pr on pr.id      = c.uid
  join auth.users          u  on u.id       = c.uid
  join public.email_prefs  ep on ep.user_id = c.uid
  left join opened         o  on o.uid      = c.uid
  where c.due <= now()
    and c.due >= greatest(v_cfg.activated_at, now() - v_cfg.stale_after)
    and (not c.respect_window
         or v_hour between v_cfg.send_window_start and v_cfg.send_window_end)
    and coalesce(u.email, '') <> ''
    and not ep.lifecycle_opt_out
    and not exists (select 1 from public.email_suppressions sup where sup.email = u.email)
    and not exists (
      select 1 from public.email_sends es
      where es.user_id = c.uid and es.campaign = c.camp and es.step = c.step
        and es.status = 'sent')
    and (select count(*) from public.email_sends es
         where es.user_id = c.uid and es.campaign = c.camp and es.step = c.step
           and es.status = 'failed') < 3
  order by c.due asc
  limit greatest(1, least(coalesce(p_limit, 50), 500));
end;
$function$;
