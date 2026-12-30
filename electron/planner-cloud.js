/**
 * electron/planner-cloud.js: the stint plan's half of the cloud.
 * -----------------------------------------------------------------------------
 * The plan lives in the `planner` schema and is shared with the phone
 * (mobile/docs/PLANNER.md). Three functions are RPCs (planner_open,
 * planner_send, planner_ask_hours); the rest is ordinary reads and writes on
 * the planner tables as the signed-in driver. Row level security decides who
 * may write, not this file.
 *
 * Nobody's change is ever overwritten silently: a write names the values it was
 * based on, and one that no longer matches answers `reason: 'stale'` so the
 * panel can show what is there now.
 *
 * Every call resolves `{ ok: true, … }` or `{ ok: false, reason?, error }` with
 * words fit for the screen. Nothing here throws and nothing polls: the panel
 * asks while it is open.
 */

'use strict';

const { randomUUID } = require('node:crypto');
const { fetchWithFallback, describeFetchError } = require('./netFetch');

// auth.js owns these two but only offers RPCs, and the plan is tables.
const SUPABASE_URL = process.env.APEX_SUPABASE_URL || 'https://svtyxuhbsbbodsecbnsc.supabase.co';
const SUPABASE_KEY = process.env.APEX_SUPABASE_KEY || 'sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w';
const TIMEOUT_MS = 12000;
/** Races older than this are not listed. */
const EVENTS_BACK_MS = 60 * 24 * 60 * 60 * 1000;

const WORDS = {
  signed_out: 'Sign in to plan with your team.',
  off: 'The stint plan is not switched on yet.',
  offline: 'No connection. Check your internet and try again.',
  stale: 'Somebody changed the plan first. Have another look and try again.',
  not_manager: 'Only a team manager can change that.',
  not_member: 'You are not in that team.',
  not_found: 'That race is no longer there.',
  too_soon: 'You asked in the last 6 hours. Give them a little longer.',
  nothing_changed: 'Nothing has changed since you last sent it.',
  no_drivers: 'There is nobody to tell yet. Add drivers and give them stints first.',
};
const no = (reason, error) => ({ ok: false, reason, error: error || WORDS[reason] || 'That did not work. Try again.' });

let auth = null;
function init(opts) {
  auth = opts.auth;
}

/* ---- Talking to the server ---- */

function refusal(status, body) {
  const code = body && body.code;
  if (status === 401) return no('signed_out');
  if (code === '42501' || status === 403) return no('not_manager');
  if (code === 'PGRST106' || code === 'PGRST202' || code === 'PGRST205' || code === '42P01') return no('off');
  // Two people filled in the same stints at once.
  if (code === '23505' || code === '23503') return no('stale');
  console.warn(`[planner] refused: ${status} ${code || ''} ${(body && body.message) || ''}`);
  return no('refused');
}

/** One request on a planner table. `query` is PostgREST's, already encoded. */
async function rest(method, table, query, body, prefer) {
  const token = await auth.accessToken();
  if (!token) return no('signed_out');
  let res;
  try {
    res = await fetchWithFallback(`${SUPABASE_URL}/rest/v1/${table}${query ? `?${query}` : ''}`, {
      method,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept-Profile': 'planner',
        'Content-Profile': 'planner',
        Prefer: prefer || 'return=representation',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.warn(`[planner] ${table} failed: ${describeFetchError(err)}`);
    return no('offline');
  }
  const text = await res.text().catch(() => '');
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : [];
  } catch {
    /* a proxy's own page */
  }
  if (!res.ok) return refusal(res.status, parsed);
  return parsed === null ? no('offline') : { ok: true, rows: parsed };
}

async function call(fn, args) {
  const res = await auth.rpc(fn, args);
  if (!res.ok) {
    if (res.signedOut) return no('signed_out');
    if (res.status === 404) return no('off');
    return res.status === 0 ? no('offline') : no('refused');
  }
  const body = res.body || {};
  return body.ok === false ? no(body.reason) : { ...body, ok: true };
}

const is = (v) => (v === null || v === undefined ? 'is.null' : `eq.${encodeURIComponent(v)}`);
const where = (cols) => Object.entries(cols).map(([k, v]) => `${k}=${is(v)}`).join('&');

/** Change one row, only if it still holds the values in `was`. A row that is hidden or has moved on is not touched. */
async function patch(table, id, was, change) {
  const res = await rest('PATCH', table, `${where({ id, ...was })}&select=id`, change);
  if (!res.ok) return res;
  return res.rows.length ? { ok: true } : no('stale');
}

/** Run steps in order and stop at the first that fails. */
async function steps(...list) {
  for (const step of list) {
    const res = await step();
    if (!res.ok) return res;
  }
  return { ok: true };
}

/* ---- Reading ---- */

/** The planner's copy of an Apex team, made or refreshed with its members, and its races. */
async function open(apexTeamId) {
  const team = await call('planner_open', {
    p_team: String(apexTeamId || ''),
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (!team.ok) return team;
  const list = await events(team.team_id);
  return list.ok ? { ok: true, teamId: team.team_id, role: team.role, events: list.events } : list;
}

async function events(teamId) {
  const since = new Date(Date.now() - EVENTS_BACK_MS).toISOString();
  const res = await rest('GET', 'events', `team_id=${is(teamId)}&start_at_utc=gte.${since}&order=start_at_utc.desc&limit=40`);
  return res.ok ? { ok: true, events: res.rows } : res;
}

/** One race with everything in it, in one read. */
async function load(eventId) {
  const res = await rest('GET', 'events',
    `id=${is(eventId)}&select=*,event_drivers(*),availability(*),stints(*),event_links(*)&event_drivers.order=sort&stints.order=seq`);
  if (!res.ok) return res;
  if (!res.rows.length) return no('not_found');
  const { event_drivers: drivers, availability, stints, event_links: link, ...event } = res.rows[0];
  return { ok: true, bundle: { event, drivers, availability, stints, live: (Array.isArray(link) ? link[0] : link) || null } };
}

/* ---- Setting a race up ---- */

const driverRows = (eventId, names, from) =>
  names.map((d, i) => ({ event_id: eventId, user_id: d.user_id || null, display_name: String(d.display_name).slice(0, 60), sort: from + i + 1 }));

async function createEvent(teamId, event, drivers) {
  const made = await rest('POST', 'events', 'select=id', { ...event, team_id: teamId });
  if (!made.ok) return made;
  const { id } = made.rows[0];
  if (drivers.length) {
    const res = await rest('POST', 'event_drivers', '', driverRows(id, drivers, 0), 'return=minimal');
    if (!res.ok) {
      await deleteEvent(id); // half a race would be there twice after another try
      return res;
    }
  }
  return { ok: true, id };
}

/** `was` holds the old value of what is being changed; `add` and `remove` are the line-up. */
async function updateEvent(event, change, { add = [], remove = [], sort = 0 } = {}) {
  const was = Object.fromEntries(Object.keys(change).filter((k) => k !== 'basis').map((k) => [k, event[k]]));
  return steps(
    () => (Object.keys(change).length ? patch('events', event.id, was, change) : { ok: true }),
    () => (remove.length ? rest('DELETE', 'event_drivers', `event_id=${is(event.id)}&id=in.(${remove.map(encodeURIComponent).join(',')})`) : { ok: true }),
    () => (add.length ? rest('POST', 'event_drivers', '', driverRows(event.id, add, sort), 'return=minimal') : { ok: true }),
  );
}

async function deleteEvent(id) {
  const res = await rest('DELETE', 'events', `id=${is(id)}&select=id`);
  if (!res.ok) return res;
  return res.rows.length ? { ok: true } : no('not_manager');
}

/* ---- The plan ---- */

const setDriver = (stint, driverId) =>
  patch('stints', stint.id, { status: 'planned', driver_id: stint.driver_id }, { driver_id: driverId });

const PLAN_COLS = ['seq', 'driver_id', 'planned_min', 'planned_tyre_set', 'status'];

/**
 * Several stints at once. `was` is every stint as the panel last saw it; if any
 * of them has moved since, nothing is written. New rows have no id. The write
 * is one statement, so a plan is never left half changed; stints no longer
 * needed go last.
 */
async function savePlan(eventId, was, rows, remove = []) {
  const now = await rest('GET', 'stints', `event_id=${is(eventId)}`);
  if (!now.ok) return now;
  const seen = new Map(was.map((s) => [s.id, s]));
  const same = now.rows.length === was.length
    && now.rows.every((s) => seen.has(s.id) && PLAN_COLS.every((c) => (s[c] ?? null) === (seen.get(s.id)[c] ?? null)));
  if (!same) return no('stale');
  return steps(
    () => (rows.length
      ? rest('POST', 'stints', '', rows.map((r) => ({
        id: r.id || randomUUID(),
        event_id: eventId,
        seq: r.seq,
        driver_id: r.driver_id,
        planned_min: r.planned_min,
        planned_tyre_set: r.planned_tyre_set,
      })), 'resolution=merge-duplicates,return=minimal')
      : { ok: true }),
    () => (remove.length ? rest('DELETE', 'stints', `event_id=${is(eventId)}&id=in.(${remove.map(encodeURIComponent).join(',')})`) : { ok: true }),
  );
}

/** `cells`: [{ driver_id, hour_index, value, was }], one driver's or several. */
async function setHours(eventId, cells) {
  const now = await rest('GET', 'availability', `event_id=${is(eventId)}`);
  if (!now.ok) return now;
  const held = new Map(now.rows.map((a) => [`${a.driver_id} ${a.hour_index}`, a.value]));
  if (cells.some((c) => (held.get(`${c.driver_id} ${c.hour_index}`) ?? null) !== (c.was ?? null))) return no('stale');
  return rest('POST', 'availability', 'on_conflict=driver_id,hour_index',
    cells.map(({ driver_id, hour_index, value }) => ({ event_id: eventId, driver_id, hour_index, value })),
    'resolution=merge-duplicates,return=minimal');
}

/* ---- The race ---- */

/** The same writes as the phone's, in the same order. */
function startRace(event, first) {
  const at = new Date().toISOString();
  return steps(
    () => patch('events', event.id, { actual_start_at_utc: null }, { actual_start_at_utc: at, status: 'live' }),
    () => patch('stints', first.id, { status: 'planned' }, { status: 'on_track', actual_start_at: at }),
  );
}

/** `tyres` is what the plan says goes on at this stop, corrected afterwards if it was something else. */
function endStint(event, current, next, tyres) {
  const at = new Date().toISOString();
  return steps(
    () => patch('stints', current.id, { status: current.status }, { status: 'done', actual_end_at: at, ...(next ? { tyre_change: tyres } : {}) }),
    () => (next
      ? patch('stints', next.id, { status: next.status }, { status: 'on_track' })
      : patch('events', event.id, { status: event.status }, { status: 'finished' })),
  );
}

/** Takes back the last stop, whoever logged it. */
function undoStop(event, ended, next) {
  return steps(
    () => (next
      ? patch('stints', next.id, { status: 'on_track' }, { status: 'planned', actual_start_at: null })
      : patch('events', event.id, { status: 'finished' }, { status: 'live' })),
    () => patch('stints', ended.id, { status: 'done', actual_end_at: ended.actual_end_at }, { status: 'on_track', actual_end_at: null, tyre_change: null, source: 'manual' }),
  );
}

const setStopTyres = (stint, change) =>
  patch('stints', stint.id, { status: 'done', tyre_change: stint.tyre_change }, { tyre_change: change });

const send = (eventId) => call('planner_send', { p_event: eventId });
const askHours = (eventId) => call('planner_ask_hours', { p_event: eventId });

module.exports = {
  init,
  /** What the panel may ask for, by name (`planner:call`). */
  api: {
    open, events, load, createEvent, updateEvent, deleteEvent, setDriver, savePlan, setHours,
    startRace, endStint, undoStop, setStopTyres, send, askHours,
  },
};
