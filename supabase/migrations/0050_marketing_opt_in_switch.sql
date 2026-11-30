-- 0050_marketing_opt_in_switch.sql — the Settings "Email me news" switch counts
-- as consent.
--
-- 0049 made announcements need a CHOSEN opt-in: marketing_opt_in = true on an
-- account created on or after email_settings.marketing_consent_since (when the
-- register box stopped being pre-ticked). That left every older account with
-- no way in. The app (1.3.18) adds a switch in Settings → Account that writes
-- marketing_opt_in AND marketing_opt_in_at (the moment of the choice) to the
-- account's metadata; the register screen stamps marketing_opt_in_at too.
--
-- announce_base's consent test becomes: the choice was made on or after the
-- cut-over — marketing_opt_in_at when the account has one, else (a 1.3.17
-- sign-up) its created_at. A pre-ticked `true` with no stamp still fails.
--
-- Applied by patching the LIVE function text rather than restating it, so a
-- drift since 0049 cannot be overwritten. Re-runnable: a function that already
-- reads marketing_opt_in_at is left alone; one without the 0049 line fails
-- loudly instead of silently doing nothing.

-- A text → timestamptz cast that cannot throw: the metadata is driver-written,
-- and one malformed stamp must not stop the whole lifecycle scheduler.
create or replace function public.try_timestamptz(p text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  return p::timestamptz;
exception when others then
  return null;
end;
$$;

revoke all on function public.try_timestamptz(text) from public, anon, authenticated;

do $mig$
declare
  d text := pg_get_functiondef('public.email_lifecycle_due(integer)'::regprocedure);
  n text;
begin
  if position('marketing_opt_in_at' in d) > 0 then
    raise notice '0050: email_lifecycle_due already reads marketing_opt_in_at';
    return;
  end if;
  n := replace(
    d,
    'and au.created_at >= v_cfg.marketing_consent_since',
    'and coalesce(public.try_timestamptz(au.raw_user_meta_data ->> ''marketing_opt_in_at''), au.created_at) >= v_cfg.marketing_consent_since'
  );
  if n = d then
    raise exception '0050: the 0049 announce_base consent line was not found — merge by hand';
  end if;
  execute n;
end
$mig$;
