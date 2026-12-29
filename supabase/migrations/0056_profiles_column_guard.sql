-- 0056_profiles_column_guard.sql — a signed-in user may change their own name, not their own rights.
--
-- public.profiles has an "update own row" and an "insert own row" policy, and
-- until now `authenticated` held INSERT and UPDATE on EVERY column. RLS limits
-- rows, not columns, so any signed-in account could set is_admin or
-- free_access_reason on itself, and is_admin() / entitlement_status() believe
-- those columns.
--
-- Column grants are the fix: a column nobody was granted cannot be written
-- through PostgREST, whatever the policy says. Admin and billing changes go
-- through SECURITY DEFINER functions and the service role, which are untouched.
--
-- Independent of 0055: apply it on its own, first.
-- Re-runnable.
--
-- Verify after applying (both must be false, then true):
--   select has_column_privilege('authenticated', 'public.profiles', 'is_admin', 'UPDATE'),
--          has_column_privilege('authenticated', 'public.profiles', 'free_access_reason', 'INSERT'),
--          has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE');

begin;
set local lock_timeout = '5s';

-- A table-level grant covers every column, so it has to go before the column
-- grants mean anything.
revoke insert, update, delete, truncate on public.profiles from public, anon, authenticated;

grant insert (id, display_name, primary_sim, marketing_opt_in) on public.profiles to authenticated;
grant update (display_name, primary_sim, marketing_opt_in)     on public.profiles to authenticated;

commit;
