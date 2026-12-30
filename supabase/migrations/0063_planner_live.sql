-- 0063_planner_live.sql: the stint plan follows the car while a race is live.
--
-- The PC driving the car says, once a minute, when it will have to stop and when
-- the flag falls. Both apps and the alerts count from that instead of from the
-- average stint. It belongs to one stint and goes stale after ten minutes, so a
-- stop, a driver swap or a PC that has gone quiet puts the average back.
--
-- Needs 0061. Additive and safe to run twice.

begin;
set local lock_timeout = '5s';

-- Members can already read this table (0046) and are told when it changes.
alter table planner.event_links
  add column if not exists live_stint uuid references planner.stints (id) on delete set null,
  add column if not exists live_at    timestamptz,
  add column if not exists box_at     timestamptz,
  add column if not exists flag_at    timestamptz,
  add column if not exists laps_left  numeric;
comment on column planner.event_links.box_at is
  'When the car in the race will have to stop, by its own fuel or energy. Written only by public.planner_report_live.';

/** From the PC in the car. Nothing is kept for a race with nobody marked as driving. */
create or replace function public.planner_report_live(
  p_event uuid, p_session_key text, p_box_in_sec numeric default null, p_flag_in_sec numeric default null, p_laps_left numeric default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_stint uuid;
begin
  if not planner.link_check(p_event, p_session_key) then
    return jsonb_build_object('status', 'not_linked');
  end if;
  select s.id into v_stint
    from planner.stints s join planner.events e on e.id = s.event_id
   where s.event_id = p_event and s.status = 'on_track' and e.status = 'live'
   order by s.seq limit 1;
  if v_stint is null then
    return jsonb_build_object('status', 'no_stint');
  end if;
  update planner.event_links
     set live_stint = v_stint, live_at = now(),
         box_at    = case when p_box_in_sec between 0 and 86400 then now() + make_interval(secs => p_box_in_sec::double precision) end,
         flag_at   = case when p_flag_in_sec between 0 and 172800 then now() + make_interval(secs => p_flag_in_sec::double precision) end,
         laps_left = case when p_laps_left between 0 and 999 then round(p_laps_left, 1) end
   where event_id = p_event;
  return jsonb_build_object('status', 'ok');
end $$;

/** What the car last said, while it still holds: for the stint it is on, in the last ten minutes. */
create or replace function planner.live_now(p_event uuid)
returns table (seq int, box_at timestamptz, flag_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.seq, l.box_at, l.flag_at
    from planner.event_links l
    join planner.stints s on s.id = l.live_stint and s.status = 'on_track'
   where l.event_id = p_event and l.live_at > now() - interval '10 minutes';
$$;

-- From 0061, plus the car's own word: the stint it is on ends when it says, and
-- until a stint is done the later ones are taken to be as long as this one.
create or replace function planner.stint_times(p_event uuid)
returns table (seq int, driver_id uuid, status text, planned_at timestamptz, est_at timestamptz,
               flag_at timestamptz, avg_len interval)
language sql stable security definer set search_path = '' as $$
  with ev as (
    select e.start_at_utc, e.actual_start_at_utc, make_interval(mins => e.planned_stint_min) as len,
           make_interval(mins => e.length_min) as race
      from planner.events e where e.id = p_event
  ), s as (
    select x.seq, x.driver_id, x.status, row_number() over w as n,
           coalesce(x.actual_start_at, case when row_number() over w = 1 then ev.actual_start_at_utc end) as own_start,
           coalesce(x.actual_end_at, case when x.status = 'done' then lead(x.actual_start_at) over w end) as ended
      from planner.stints x, ev where x.event_id = p_event
    window w as (order by x.seq)
  ), k as (
    select s.*, coalesce(s.own_start, lag(s.ended) over (order by s.n)) as began from s
  ), a as (
    select avg(k.ended - k.began) as len from k, ev
     where k.status = 'done' and k.ended - k.began >= ev.len / 2
  ), base as (
    select coalesce(max(k.n), 1) as n, coalesce(max(k.began), max(ev.start_at_utc)) as at,
           coalesce(min(k.began) filter (where k.n = 1), max(ev.start_at_utc)) as start
      from ev left join k on k.began is not null
  ), live as (
    select max(l.flag_at) as flag_at,
           max(l.box_at) filter (where k.n = base.n and l.box_at > k.began) as box_at
      from planner.live_now(p_event) l join k on k.seq = l.seq cross join base
  ), len as (
    select coalesce(a.len, case when live.box_at - base.at >= ev.len / 2 then live.box_at - base.at end, ev.len) as each
      from ev, a, base, live
  )
  select k.seq, k.driver_id, k.status, ev.start_at_utc + (k.n - 1) * ev.len,
         coalesce(k.began, case when live.box_at is not null then greatest(live.box_at, now()) + (k.n - base.n - 1) * len.each
                                else base.at + (k.n - base.n) * len.each end),
         coalesce(live.flag_at, base.start + ev.race), a.len
    from k, ev, a, base, live, len order by k.seq;
$$;

-- From 0061. "Get ready" counts from the car's own word when there is one, and
-- says nothing about a stop that would come after the flag.
create or replace function planner.notify_tick()
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  insert into planner.notifications (user_id, event_id, kind, title, body, url, dedupe_key)
  select d.user_id, e.id, 'get_ready', 'Get ready',
         'You''re in the car in about '
           || greatest(1, ceil(extract(epoch from (x.est_end - now())) / 60))::int
           || ' min (stint ' || n.seq || ').',
         '/#/event/' || e.id || '/live',
         'get_ready:' || n.id
    from planner.events e
    join planner.stints c on c.event_id = e.id and c.status = 'on_track'
    left join planner.stints p on p.event_id = e.id and p.seq = c.seq - 1
    left join lateral planner.live_now(e.id) l on l.seq = c.seq
    cross join lateral (
      select coalesce(l.box_at,
             coalesce(c.actual_start_at, p.actual_end_at,
                      case when c.seq = 1 then e.actual_start_at_utc end)
             + coalesce((select t.avg_len from planner.stint_times(e.id) t limit 1),
                        make_interval(mins => c.planned_min))) as est_end) x
    join planner.stints n on n.event_id = e.id and n.seq = c.seq + 1
    join planner.event_drivers d on d.id = n.driver_id and d.user_id is not null
    left join planner.event_drivers cd on cd.id = c.driver_id
   where e.status = 'live' and not planner.is_over(e.id)
     and planner.has_member(e.team_id, d.user_id)
     and x.est_end between now() and now() + interval '10 minutes'
     and x.est_end < coalesce(l.flag_at, 'infinity')
     and n.driver_id is distinct from c.driver_id
     and d.user_id is distinct from cd.user_id
  on conflict (dedupe_key) do nothing;
  get diagnostics v_n = row_count;

  begin perform planner.tell_moved();
  exception when others then raise warning 'planner.tell_moved (%): %', sqlstate, sqlerrm; end;

  -- Fallback: anything still unsent gets another poke (the insert above has
  -- already poked if it added rows).
  if v_n = 0 and exists (select 1 from planner.notifications
                          where sent_at is null and attempts < 5
                            and created_at > now() - interval '1 hour') then
    perform planner.push_poke();
  end if;

  delete from planner.notifications where created_at < now() - interval '14 days';
  return v_n;
end $$;

revoke all on function planner.live_now(uuid), public.planner_report_live(uuid, text, numeric, numeric, numeric)
from public, anon, authenticated;
grant execute on function public.planner_report_live(uuid, text, numeric, numeric, numeric) to authenticated;

notify pgrst, 'reload schema';
commit;
