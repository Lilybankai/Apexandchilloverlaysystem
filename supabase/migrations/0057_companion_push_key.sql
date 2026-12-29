-- 0057_companion_push_key.sql — the alert sender's key, made and kept by the database.
--
-- companion_push_poke() sends the vault's 'companion_push_key' in x-dispatch-key,
-- and the companion-push function asks companion_push_key_ok() whether it is
-- right. So the key is never typed, copied into an edge secret, or in this file.
-- To change it: select vault.update_secret(id, '<new>') ...; both ends follow.
-- Apply after 0055. Re-runnable.

begin;

create or replace function public.companion_push_key_ok(p_key text)
returns boolean language sql stable security definer set search_path = ''
as $$
  -- False, never null, when either side is missing.
  select coalesce(length(p_key) >= 32 and exists (
    select 1 from vault.decrypted_secrets s
     where s.name = 'companion_push_key' and s.decrypted_secret = p_key), false);
$$;
revoke all on function public.companion_push_key_ok(text) from public, anon, authenticated;
grant execute on function public.companion_push_key_ok(text) to service_role;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'companion_push_key') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'companion_push_key');
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
