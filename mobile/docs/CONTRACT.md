# Phone ↔ cloud ↔ PC contract

Everything below is NEW (migration `supabase/migrations/0055_companion.sql`). The phone and the
desktop are both built to it. Until the migration is applied the phone gets PGRST202, which
`rpc()` turns into `ApiError('not_deployed')`; screens must degrade, never crash.
All RPCs: `security definer`, pinned `search_path`, `auth.uid()` required, granted to `authenticated` only,
return `{ok:true,…}` or `{ok:false,reason}`. Tables: RLS on, no direct writes, `on delete cascade` from auth.users.

## PC presence and command pick-up (one call)
`pc_sync(p_pc_id uuid, p_state jsonb) -> {ok, commands:[Command]}` — called by the desktop.
 - every 30 s while the app is open, every 3 s while on track or a team car is live here. `p_state` ≤ 4 KB:
   `{ appVersion, channel, sim, simRunning, onTrack, sessionType, track, car, carClass, overlaysOn, closing? }`.
 - stores to `pc_presence(pc_id, user_id, state, last_seen_at)`; `closing:true` marks it offline at once.
 - returns this user's pending, unexpired commands and marks them `delivered` (a delivered command not
   acknowledged within 60 s is offered again; the desktop must be idempotent by command id).
 - two PCs on one account: commands (first offer and re-offer) go to the online PC that ranks highest, `onTrack` over `simRunning` over neither; equal rank, the first to sync.
`pc_command_ack(p_id uuid, p_status text, p_result text) -> {ok}` — `done` | `failed` | `confirmed` | `declined`. Recipient only.
`my_pcs() -> {ok, pcs:[{pc_id, state, age_sec, online}]}` — online = seen within 75 s and not closing. Newest first.

## Commands (phone → PC)
`companion_send(p_kind text, p_payload jsonb, p_to uuid default null, p_client_id uuid default null) -> {ok, id}`
 reasons: `not_teammate`, `bad_kind`, `bad_payload`, `rate_limited`, `not_entitled`.
 `p_client_id` makes a retry idempotent (unique per sender). `p_to` null = my own PC.
| kind | who may receive | payload | expires |
|---|---|---|---|
| `setup_install` | self only | `{setupId, name}` | 14 days |
| `overlays` | self only | `{on: boolean}` | 2 min |
| `pit_call` | self or teammate (public.team_members) | `{inLaps: 0..50, jobs: string[] ⊂ fuel,energy,tyres,repair,no_repair,swap, note?: ≤80}` | 10 min |
| `message` | self or teammate | `{text: ≤120}` | 5 min |
A new `pit_call` to the same driver supersedes that sender's earlier unanswered one (`superseded`).
`companion_commands(p_limit int default 30) -> {ok, commands:[{id, kind, payload, status, result, to_user, from_user, to_name, from_name, created_at, answered_at}]}` — sent by or to me, newest first.
status: pending → delivered → done | failed | confirmed | declined; or expired | superseded.
The driver confirms a `pit_call` on the PC; the sender and the driver see `confirmed` on their phones (other teammates do not see the call).
A phone user who IS the recipient may also answer with `pc_command_ack`.
A pit call never changes the pit menu: the PC shows it and speaks it. Phones cannot run anything outside this table. The button board does press pit buttons. It is a separate link with its own switch and its own list: BOARD-LINK.md.

## Alerts
`companion_prefs_get() -> {ok, prefs:{role, alerts}|null}` / `companion_prefs_set(p_role text, p_alerts jsonb) -> {ok}`
 role: `driver|engineer|quiet|custom`. alerts: object of booleans with keys
 `next_up, pit_window, fuel_off, damage_rain, result_ready, lap_beaten, new_setup, race_soon`.
 Presets (order as above): driver 1,1,0,1,1,1,1,1 · engineer 1,1,1,1,0,0,0,1 · quiet 1,0,0,0,0,0,0,1.
`companion_device_register(p_token text, p_platform text, p_app_version text) -> {ok}` (a token moves to whoever signed in last),
`companion_device_remove(p_token text) -> {ok}`.
Push `data`: `{url: '/team' | '/team/stints' | '/review?...' | '/results' | '/setups' | '/compete/schedule', kind}`.
`race_soon` is a LOCAL notification scheduled on the phone; the server never sends it. The rest are sent by the
`companion-push` edge function (cron, each minute) through Expo's push service, deduped per user and event.

## Reads that need an RPC
`my_results(p_limit int default 50) -> {ok, results:[{event_key, name, track, sim, event_type, started_at, entries, me:{pos,classPos,gridPos,carClass,car,laps,bestLapMs,status,totalMs}|null}]}`
`event_result(p_event_key text) -> {ok, result:{…same head…, classification:[…]}}` — only for an event I took part in.

## Answers from an alert (0059)
Alert key `calls`: pit calls and messages from the team, with buttons to answer.
`companion_next_answer(p_stint, 'ready'|'cannot')`, `companion_next_answers()`. A message may go `done` -> `confirmed`.

## Lock-screen race (0058, `live-push`)
`live_race_*`: one follow per phone, for my own car or a team I am a member of. Membership is checked again before every send.

## Guest links (0060, `web/src/follow.html`)
`guest_follow(p_token, p_map)` is the only function anonymous callers may use. It returns only the fields `guest_trim()` names.
Signed in: `guest_link_create(p_hours|null) -> {ok, id, token, race_only, expires_at}`, `guest_links_mine()`, `guest_link_revoke(p_id)`.
The token is shown once and kept as a hash. At most 3 alive and 20 made in 24 hours. It follows the driver who made it, never a teammate.
