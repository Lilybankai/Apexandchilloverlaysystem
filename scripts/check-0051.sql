-- check-0051.sql — READ-ONLY verification for supabase/migrations/0051_r3e_boards.sql.
-- Every statement is a SELECT; safe on the read-only MCP execute_sql tool.
-- Run once BEFORE applying (save the output) and once AFTER; compare.

-- (a) The sim checks. AFTER: each lists 'lmu', 'iracing', 'r3e'.
select conrelid::regclass::text as tbl, conname, convalidated, pg_get_constraintdef(oid) as def
  from pg_constraint
 where conname in ('tracks_sim_check', 'track_aliases_sim_check', 'discord_targets_sims_check')
 order by conname;

-- (b) Each guarded function: AFTER, has_r3e = true for all five; the
--     signatures, SECURITY DEFINER, search_path and ACLs are IDENTICAL to the
--     BEFORE run (CREATE OR REPLACE keeps grants; no overload appears).
select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef, p.proconfig, p.proacl::text as acl,
       pg_get_functiondef(p.oid) like '%''iracing'', ''r3e''%' as has_r3e,
       md5(pg_get_functiondef(p.oid)) as md5
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('resolve_track', 'submit_lap', 'submit_lap_trace',
                     'submit_activity', 'set_discord_target_sims')
 order by p.proname;

-- (c) No overloads: exactly one row per name (5 rows, each n = 1).
select p.proname, count(*) as n
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('resolve_track', 'submit_lap', 'submit_lap_trace',
                     'submit_activity', 'set_discord_target_sims')
 group by p.proname order by p.proname;

-- (d) The reference pace stays LMU-only in submit_lap (true AFTER).
select pg_get_functiondef('public.submit_lap(text,text,text,integer,text,text,integer,timestamptz,jsonb,text,text)'::regprocedure)
       like '%v_cond = ''dry'' and v_sim = ''lmu''%' as pace_lmu_only;

-- (e) No function still carries a two-sim list (0 rows AFTER).
select p.proname
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.prokind = 'f'
   and (pg_get_functiondef(p.oid) like '%(''lmu'', ''iracing'')%'
     or pg_get_functiondef(p.oid) like '%[''lmu'', ''iracing'']%');

-- (f) anon still cannot write (false, false).
select has_function_privilege('anon', 'public.submit_lap(text,text,text,integer,text,text,integer,timestamptz,jsonb,text,text)', 'execute') as anon_can_submit,
       has_function_privilege('anon', 'public.set_discord_target_sims(uuid,text[])', 'execute') as anon_can_set_sims;

-- (g) No row written: counts and fingerprints IDENTICAL before and after.
select (select count(*) from public.tracks) as tracks,
       (select count(*) from public.track_aliases) as aliases,
       (select count(*) from public.driver_best_laps) as best_laps,
       (select count(*) from public.lap_traces) as traces,
       (select md5(string_agg(sims::text, ',' order by id)) from public.discord_targets) as discord_sims_md5;
select sim, count(*) from public.tracks group by sim order by sim;

-- (h) The LMU and iRacing boards read exactly as before; RaceRoom is empty
--     until the first r3e lap.
select count(*), md5(string_agg(track_id::text || car_class || car || condition || laps::text, ','
       order by track_id, car_class, car, condition))
  from public.leaderboard_filters('lmu');
select count(*) from public.leaderboard_filters('iracing');
select count(*) from public.leaderboard_filters('r3e');   -- 0 until the first RaceRoom lap

-- (i) The trigger is unchanged and still on both board tables.
select tgname, tgrelid::regclass::text from pg_trigger where tgname like '%sim_from_track' order by 1;

-- (j) Recorded (after the coordinator inserts the history row).
select version, name from supabase_migrations.schema_migrations where name like '0051%';
