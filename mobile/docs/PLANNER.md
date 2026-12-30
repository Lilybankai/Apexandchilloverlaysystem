# Stint planner inside Apex (desktop + phone)

One plan, stored once (the `planner` schema, already live), opened from the desktop app and the phone. No separate website.
The web planner (`Desktop\aio-team-planner`, not a git repo, read only) is the reference for behaviour. Its `src/calc.ts` is tested against a real 24 h race.

## Keep it small: four things a team does
1. **Set up** a race: name, track, start, length, drivers, stint length. Stint length is worked out from tank, fuel per lap, lap time and pit time, and can be typed over.
2. **Hours**: each driver marks yes / maybe / no per race hour, on their phone.
3. **Plan**: who drives which stint, tyres or no tyres. "Fill it in for me" drafts it; warnings show for nobody free, too long in the car, too few tyres.
4. **Race**: who is in, who is next and when, running early or late, tyres left. Stops are recorded by the car itself.
Left out on purpose: per-driver and time-of-day lap factors, iRating averages, colours per driver, set numbers typed by hand, a separate engineer rota. Setup asks for as little as possible; everything else sits behind "More".

What the sheets taught us: in the 24 h race real stints averaged 44 min against 40 planned, so by stint 27 the timetable was over 2.5 h out, and many start and end times were never typed in. So: project from real stints, never from the plan alone, and never depend on someone typing times.

## Live from the car
Linked to a race, the plan follows the car. A race on the PC that matches the plan's track and car number links itself from 20 minutes before the start; any other timed race of 15 minutes or more can be linked by hand in the Stint plan. Then the start and stops log themselves, and once a minute the PC in the car sends when its fuel or energy runs out and when the flag falls (`planner_report_live`, 0063). Both apps and "Get ready" count from that. It holds for ten minutes and for one stint only; otherwise the average of the real stints is used.

## Data rules
- One idea of "team": the planner uses the team the driver already has in Apex (`public.teams`), never a second one to join.
- Members read; team managers write; a driver writes only their own hours. Row level security decides, not the app.
- Times are stored in UTC and shown in the viewer's own time zone, including across a clock change.
- Typed values win over automatic ones. Every automatic stop can be undone.
- New SQL only in `supabase/migrations/0061_planner_apps.sql`: additive, safe to run twice, not applied by agents.

## New functions (0061), all in `public`, signed-in only, returning `{ok:true,...}` or `{ok:false,reason}`
- `planner_open(p_team uuid) -> {ok, team_id, role}`: makes or refreshes the planner team mirrored from this Apex team, with its members and roles. `team_id` is the planner team id.
- `planner_send(p_event uuid) -> {ok, told}`: "Send plan to team". Tells each driver only about THEIR stints, only if those changed since the last send.
- `planner_ask_hours(p_event uuid) -> {ok, told}`: asks drivers who have not filled their hours in. At most once per event per 6 hours.
- Reasons: `not_member`, `not_manager`, `not_found`, `too_soon`, `nothing_changed`, `no_drivers`.
Reads and ordinary edits stay plain table reads and writes on `planner.*`, as `mobile/src/features/team/planner.ts` does today.
New nullable columns on `planner.events`: `basis jsonb` (`{tank, perLap, lapSec, pitSec, tyreSec}`), `notes text` (max 1000), `sent_at timestamptz`.

## Phone alerts
New alert key `plan` ("Stint plan"), on for driver and engineer, off for quiet. Existing `next_up` stays as it is.
| When | Who | Words |
|---|---|---|
| Plan sent, or sent again with changes | drivers whose stints changed | "Your stints: Sat 21:10, Sun 03:40" |
| Hours wanted | drivers with none filled in | "When can you drive?" |
| Race running and your start has moved 15 min or more | that driver, at most once per 30 min | "Your stint is now about 03:55" |
Editing never alerts anyone by itself. The estimate uses the average of the real stints so far, not the planned length.
