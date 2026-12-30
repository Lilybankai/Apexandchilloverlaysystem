-- 0064_button_board.sql: the phone's button board (mobile/docs/BOARD-LINK.md).
--
-- A press goes over a private Realtime channel, `board:<user id>:<pc id>`. These
-- two policies are who may listen and who may send: the account whose id is in
-- the name, and nobody else. Teammates and guests cannot join. Nothing is kept.
--
-- Joining is not enough to press a button: every message is signed with a key
-- made from a code the PC shows, which never comes here.
--
-- Re-runnable. There were no policies on this table before.

begin;
set local lock_timeout = '5s';

drop policy if exists "button board: own account listens" on realtime.messages;
create policy "button board: own account listens" on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and starts_with((select realtime.topic()), 'board:' || (select auth.uid())::text || ':'));

drop policy if exists "button board: own account sends" on realtime.messages;
create policy "button board: own account sends" on realtime.messages
  for insert to authenticated
  with check (extension = 'broadcast' and starts_with((select realtime.topic()), 'board:' || (select auth.uid())::text || ':'));

commit;
