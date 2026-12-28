-- 0054_sim_event_results.sql — iRacing race results reach Discord.
--
-- 2026-12-28. "Race results aren't coming through for iRacing." They never
-- could: the only door into event_results is submit_event_results (0027/0033),
-- and the only caller is electron/results-harvest.js, which fetches LMU's
-- official results from RaceOS. Nothing uploaded an iRacing race, and the door
-- has no sim, so the notification it emits carries none — and the fan-out
-- (0047) reads a missing sim as 'lmu'. An iRacing channel (discord_targets.sims
-- containing 'iracing', 0048) therefore received iRacing records and personal
-- bests but never a race result. Counted live before writing this: 1,096
-- session_result events, every one LMU's; 88 iRacing record/PB events.
--
-- This adds ONE new function and one column, and changes nothing that exists:
--   1. event_results.sim — which sim the classification is from (default
--      'lmu', so every existing row is labelled correctly as it stands).
--   2. submit_sim_event_results(p_sim, …) — submit_event_results' body (0033)
--      with a sim: only 'iracing' and 'r3e' (LMU keeps its own door), the event
--      key must be namespaced by the sim ('iracing:…'), and the emitted
--      session_result payload carries 'sim' so the fan-out routes it only to
--      channels that announce that sim.
--
-- A NEW function rather than a p_sim parameter on submit_event_results, for
-- the 0048 reasons: its live body cannot be read from here (pg_get_functiondef
-- refused), replacing it from the repo copy risks undoing a live change, and a
-- new signature would leave two overloads (the 0021 trap). The fan-out needs no
-- change — it already filters `coalesce(payload->>'sim','lmu') = any(t.sims)`.
--
-- Where an iRacing result comes from: the app's own copy of the session-info
-- YAML's ResultsPositions (src/telemetry/iracing/raceResults.ts), uploaded by
-- electron/ir-results-upload.js once the race is settled. Keyed
-- 'iracing:<SubSessionID>:<SessionNum>', so every member in the same split
-- uploads the same key: one row, one message, the 10-minute hold collecting
-- the other members exactly as it does for LMU. Offline (AI) races have no
-- SubSessionID and are never uploaded.
--
-- The dispatcher should name the sim in the title (supabase/functions/
-- discord-dispatch resultEmbed, same commit) — deploy it BEFORE applying this,
-- per the 0034 rule, or the first iRacing result posts as a plain "Race result".
--
-- Verify after applying:
--   select proname, proacl from pg_proc where proname = 'submit_sim_event_results';  -- authenticated + service_role only
--   select sim, count(*) from public.event_results group by sim;                     -- every existing row 'lmu'

begin;

alter table public.event_results
  add column if not exists sim text not null default 'lmu';

comment on column public.event_results.sim is
  'Which sim the classification is from: ''lmu'' (RaceOS, submit_event_results) or ''iracing'' / ''r3e'' (the app''s own session copy, submit_sim_event_results).';

create or replace function public.submit_sim_event_results(
  p_sim            text,
  p_event_key      text,
  p_event_type     text,
  p_name           text,
  p_track          text,
  p_started_at     timestamptz,
  p_classification jsonb,
  p_me             text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_sim   text := lower(btrim(coalesce(p_sim, '')));
  v_key   text := left(btrim(coalesce(p_event_key, '')), 200);
  v_rows  int;
  v_fresh boolean := false;
begin
  if v_uid is null then
    raise exception 'submit_sim_event_results: not authenticated';
  end if;
  -- LMU's results come from RaceOS through submit_event_results; this door is
  -- for the sims whose results the app reads itself.
  if v_sim not in ('iracing', 'r3e') then
    return jsonb_build_object('ok', false, 'reason', 'unknown_sim');
  end if;
  if v_key = '' then
    return jsonb_build_object('ok', false, 'reason', 'no_event_key');
  end if;
  -- Namespaced, so an iRacing key can never land on (or block) an LMU event.
  if left(v_key, length(v_sim) + 1) <> v_sim || ':' then
    return jsonb_build_object('ok', false, 'reason', 'bad_event_key');
  end if;
  if p_classification is null or jsonb_typeof(p_classification) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'no_classification');
  end if;
  if jsonb_array_length(p_classification) = 0
     or jsonb_array_length(p_classification) > 120 then
    return jsonb_build_object('ok', false, 'reason', 'implausible_field');
  end if;
  if pg_column_size(p_classification) > 65536 then
    return jsonb_build_object('ok', false, 'reason', 'too_big');
  end if;
  -- The uploader has to be IN the race (0033's rule, kept).
  if coalesce(btrim(p_me), '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'not_in_race');
  end if;
  if not exists (
    select 1 from jsonb_array_elements(p_classification) e
    where jsonb_typeof(e) = 'object'
      and lower(btrim(e ->> 'name')) = lower(btrim(p_me))
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_in_race');
  end if;
  -- Every row an object with a NUMERIC pos and a name (0033: one bad row would
  -- otherwise raise inside the fan-out and stop every community's messages).
  if exists (
    select 1
    from jsonb_array_elements(p_classification) e
    where jsonb_typeof(e) <> 'object'
       or jsonb_typeof(e -> 'pos') <> 'number'
       or coalesce(btrim(e ->> 'name'), '') = ''
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad_row');
  end if;

  insert into public.event_results (
    event_key, event_type, name, track, started_at, classification, first_seen_by, sim
  ) values (
    v_key,
    left(btrim(coalesce(p_event_type, '')), 40),
    left(btrim(coalesce(p_name, '')), 120),
    left(btrim(coalesce(p_track, '')), 120),
    p_started_at,
    p_classification,
    v_uid,
    v_sim
  )
  on conflict (event_key) do nothing;

  get diagnostics v_rows = row_count;
  v_fresh := v_rows > 0;

  insert into public.event_participants (event_key, user_id, driver_name)
  values (v_key, v_uid, left(btrim(coalesce(p_me, '')), 80))
  on conflict (event_key, user_id) do update
    set driver_name = excluded.driver_name
    where public.event_participants.driver_name = '';

  if v_fresh then
    begin
      insert into public.notification_events (
        kind, actor_id, board_key, collapse_key, hold_until, payload
      ) values (
        'session_result',
        v_uid,
        null,
        'event:' || v_key,
        now() + interval '10 minutes',
        jsonb_build_object(
          'kind',       'session_result',
          'sim',        v_sim,
          'event_key',  v_key,
          'event_type', left(btrim(coalesce(p_event_type, '')), 40),
          'name',       left(btrim(coalesce(p_name, '')), 120),
          'track',      left(btrim(coalesce(p_track, '')), 120),
          'started_at', p_started_at,
          'entries',    jsonb_array_length(p_classification),
          'podium',     (
            select coalesce(jsonb_agg(e order by (e -> 'pos')), '[]'::jsonb)
            from jsonb_array_elements(p_classification) e
            where case
                    when jsonb_typeof(e -> 'pos') = 'number'
                      then (e ->> 'pos')::numeric <= 3
                    else false
                  end
          )
        )
      );
    exception when others then
      raise warning 'submit_sim_event_results: notification not emitted (%): %',
        sqlstate, sqlerrm;
    end;
  end if;

  return jsonb_build_object('ok', true, 'stored', v_fresh, 'event_key', v_key);
end;
$$;

revoke all on function public.submit_sim_event_results(
  text, text, text, text, text, timestamptz, jsonb, text
) from public, anon;
grant execute on function public.submit_sim_event_results(
  text, text, text, text, text, timestamptz, jsonb, text
) to authenticated, service_role;

commit;
