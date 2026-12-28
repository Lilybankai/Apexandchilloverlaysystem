/**
 * test-iracing-results-upload.js — iRacing race results reach Discord.
 * -----------------------------------------------------------------------------
 * 2026-12-28: "race results aren't coming through for iRacing". Nothing ever
 * uploaded one: results-harvest.js is LMU's (RaceOS), submit_event_results has
 * no sim, and the fan-out reads a missing sim as LMU — so an iRacing channel
 * got records and PBs and never a result (live: 1,096 session_result events,
 * all LMU). Checked here, on the committed iracing-cap1 fixture:
 *
 *   1. irUploadOf: online only, after the flag, our car classified, settled
 *      (official or two quiet minutes), fresh; the RaceOS row whitelist and
 *      nothing wider; the split-wide event key; a team event named by team.
 *   2. electron/ir-results-upload.js against a fake cloud: uploads once,
 *      keeps a race pending while 0054 is missing, remembers refusals and
 *      offline / abandoned races, never sends a second time.
 *   3. Migration 0054 + the dispatcher: the new door carries the sim into the
 *      payload the 0047 fan-out filters on; the embed names iRacing.
 *   4. The wiring: main starts the uploader; the provider flushes the copy
 *      when the sim goes away; Review pairs a session with the race on its
 *      own circuit when two races tie (Carl's 2026-12-01 Limaland/Charlotte).
 *
 * Run: npm run test:iracing-results-upload   (needs `npm run build` first)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const dist = (p) => require(path.join(root, 'dist', 'telemetry', p));
const { parseSessionInfo } = dist('iracing/sessionInfo.js');
const { buildRaceSnapshot, irRaceResultsDir } = dist('iracing/raceResults.js');
const { readSnapshots } = dist('iracing/irRaceLog.js');
const up = dist('iracing/irResultsUpload.js');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    return;
  }
  failed++;
  console.error(`  FAIL ${name}${detail !== undefined ? ` — ${detail}` : ''}`);
}

const FIX = path.join(__dirname, 'fixtures', 'iracing-cap1');
const yamlLive = zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'session-145.yaml.gz'))).toString('latin1');
const frames = zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'frames.ndjson.gz'))).toString('utf8').trim().split('\n');
const raceRow = JSON.parse(frames[frames.length - 1]);
const OWN = raceRow.PlayerCarIdx;
const tele = (over = {}) => ({
  sessionNum: 2,
  sessionTimeSec: raceRow.SessionTime,
  sessionState: 4,
  track: 'Winton Motor Raceway - National',
  ourIncidents: 0,
  replay: false,
  ...over,
});

const info = parseSessionInfo(yamlLive);
const T0 = raceRow._t;
const live = buildRaceSnapshot(info, tele(), null, T0);
const flagged = buildRaceSnapshot(info, tele({ sessionState: 5 }), live, T0 + 60_000);

// ── 1. irUploadOf ────────────────────────────────────────────────────────────
{
  check('fixture: an online race (SubSessionID > 0)', live && live.subSessionId > 0, live && live.subSessionId);
  const running = up.irUploadOf(live, live.updatedAt + 10 * 60_000);
  check('before the flag: not sent', !running.ready && running.reason === 'not_finished', JSON.stringify(running));
  check('before the flag: kept pending (the race may still finish)', running.final === false);
  const soon = up.irUploadOf(flagged, flagged.updatedAt + 30_000);
  check('just after the flag: settling', !soon.ready && soon.reason === 'settling' && soon.final === false, JSON.stringify(soon));
  const v = up.irUploadOf(flagged, flagged.updatedAt + up.SETTLE_MS);
  check('two quiet minutes after the flag: ready', v.ready, JSON.stringify(v));
  const off = up.irUploadOf({ ...flagged, resultsOfficial: true }, flagged.updatedAt + 1000);
  check('official: ready at once', off.ready);
  if (v.ready) {
    const u = v.upload;
    check('sim is iracing', u.sim === 'iracing');
    check('event key = split-wide subsession + session', u.eventKey === `iracing:${flagged.subSessionId}:2`, u.eventKey);
    check('event key matches the 0054 namespace rule', u.eventKey.startsWith('iracing:'));
    check('started at = the copy\'s session start', u.startedAt === new Date(flagged.sessionStartMs).toISOString());
    check('track carried', u.track === flagged.track);
    const keys = ['pos', 'classPos', 'gridPos', 'name', 'car', 'carClass', 'laps', 'bestLapMs', 'totalMs', 'status'];
    check('rows carry exactly the RaceOS whitelist', u.classification.every((r) => Object.keys(r).sort().join() === keys.slice().sort().join()),
      Object.keys(u.classification[0] || {}).join());
    check('rows sorted by place, every pos numeric', u.classification.every((r, i, a) => typeof r.pos === 'number' && (!i || a[i - 1].pos <= r.pos)));
    check('every row named', u.classification.every((r) => r.name));
    const mine = u.classification.find((r) => r.name === u.me);
    const ours = flagged.cars.find((c) => c.carIdx === OWN);
    check('me = our car\'s driver, and our row is in it', !!mine && u.me === ours.driver);
    check('our place and best lap', mine && mine.pos === ours.position && mine.bestLapMs === ours.bestLapMs);
    check('single class: no class position', u.classification.every((r) => r.classPos === null));
    check('grid carried', mine && mine.gridPos === ours.gridPosition);
    check('after the flag our status is Finished', mine && mine.status === 'Finished');
    check('no incidents, ratings or ids ride along', !/incident|irating|userId|licen/i.test(JSON.stringify(u.classification)));
  }

  check('offline (no SubSessionID): never, and final', (() => {
    const r = up.irUploadOf({ ...flagged, subSessionId: 0, resultsOfficial: true }, flagged.updatedAt + 1000);
    return !r.ready && r.reason === 'offline' && r.final;
  })());
  check('older than a day: never, and final', (() => {
    const r = up.irUploadOf({ ...flagged, resultsOfficial: true }, flagged.updatedAt + up.LOOKBACK_MS + 1);
    return !r.ready && r.reason === 'stale' && r.final;
  })());
  const noPlace = { ...flagged, cars: flagged.cars.map((c) => (c.carIdx === OWN ? { ...c, position: null } : c)) };
  const np = up.irUploadOf(noPlace, flagged.updatedAt + up.SETTLE_MS);
  check('our car unclassified: not sent, final once settled', !np.ready && np.reason === 'no_result' && np.final);
  const left = up.irUploadOf(live, live.updatedAt + up.SETTLE_MS * 31);
  check('left before the flag an hour ago: final', !left.ready && left.reason === 'not_finished' && left.final);

  const team = { ...flagged, teamRacing: true, cars: flagged.cars.map((c) => ({ ...c, team: `Team ${c.carNumber}` })) };
  const tv = up.irUploadOf(team, flagged.updatedAt + up.SETTLE_MS);
  check('team event: rows named by team, me = our team', tv.ready && tv.upload.me === `Team ${flagged.cars.find((c) => c.carIdx === OWN).carNumber}`
    && tv.upload.classification.every((r) => /^Team /.test(r.name)));
}

// ── 2. The uploader against a fake cloud ─────────────────────────────────────
async function uploaderChecks() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-upload-'));
  try {
    const resDir = path.join(tmp, 'iracing');
    fs.mkdirSync(resDir);
    const write = (s) => fs.writeFileSync(path.join(resDir, `${s.id}.json`), JSON.stringify(s));
    write(flagged);
    write({ ...flagged, id: 'ir-local-1-2', subSessionId: 0 }); // an AI race
    const calls = [];
    let mode = 'missing';
    const auth = {
      stateForUi: () => ({ signedIn: true }),
      rpc: async (fn, body) => {
        calls.push({ fn, body });
        if (mode === 'missing') return { ok: false, status: 404, error: 'Could not find the function public.submit_sim_event_results in the schema cache' };
        if (mode === 'refuse') return { ok: true, body: { ok: false, reason: 'not_in_race' } };
        return { ok: true, body: { ok: true, stored: true, event_key: body.p_event_key } };
      },
    };
    const mod = require(path.join(root, 'electron', 'ir-results-upload.js'));
    const loadModule = () => ({ readSnapshots, irRaceResultsDir, irUploadOf: up.irUploadOf, irEventKey: up.irEventKey });
    const logs = [];
    const keepLog = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    try {
      mod.init({ auth, userDataDir: tmp, loadModule, dir: resDir, noTimers: true });
      const now = flagged.updatedAt + up.SETTLE_MS + 1000;

      await mod.sweep({ now: flagged.updatedAt + 1000 });
      check('settling: no call yet', calls.length === 0, calls.length);

      await mod.sweep({ now });
      check('0054 missing: one call, to the new door', calls.length === 1 && calls[0].fn === 'submit_sim_event_results');
      check('…kept pending, not remembered', !mod._seen().includes(up.irEventKey(flagged)));
      check('…said once in the log', logs.filter((l) => /0054/.test(l)).length === 1);
      await mod.sweep({ now });
      check('…tried again next pass, still one log line', calls.length === 2 && logs.filter((l) => /0054/.test(l)).length === 1);

      mode = 'ok';
      await mod.sweep({ now });
      const b = calls[2] && calls[2].body;
      check('uploaded with the sim and every argument', !!b && b.p_sim === 'iracing' && b.p_event_key === up.irEventKey(flagged)
        && Array.isArray(b.p_classification) && b.p_me && b.p_track && b.p_started_at, JSON.stringify(b && Object.keys(b)));
      check('the AI race was never offered', calls.every((c) => c.body.p_event_key.startsWith('iracing:') && !/:0:/.test(c.body.p_event_key)));
      check('remembered once stored', mod._seen().includes(up.irEventKey(flagged)));
      await mod.sweep({ now });
      check('never sent twice', calls.length === 3);
      const ledger = JSON.parse(fs.readFileSync(path.join(tmp, 'ir-results-sync.json'), 'utf8'));
      check('ledger on disk', Array.isArray(ledger.seen) && ledger.seen.includes(up.irEventKey(flagged)));

      // A second race the server refuses: remembered, not retried.
      write({ ...flagged, id: 'ir-2-2', subSessionId: 2 });
      mode = 'refuse';
      const errs = [];
      const keepErr = console.error;
      console.error = (...a) => errs.push(a.join(' '));
      try {
        await mod.sweep({ now });
      } finally {
        console.error = keepErr;
      }
      check('a refusal is remembered', mod._seen().includes('iracing:2:2') && errs.some((e) => /not_in_race/.test(e)));
      const n = calls.length;
      await mod.sweep({ now });
      check('…and not retried', calls.length === n);

      // Signed out: nothing at all.
      const out = { stateForUi: () => ({ signedIn: false }), rpc: async () => { throw new Error('called'); } };
      mod.init({ auth: out, userDataDir: tmp, loadModule, dir: resDir, noTimers: true });
      const r = await mod.sweep({ now });
      check('signed out: skipped', r.skipped === true);
    } finally {
      console.log = keepLog;
      mod.stop();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ── 3. The cloud half ───────────────────────────────────────────────────────
function cloudChecks() {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const sql = read('supabase', 'migrations', '0054_sim_event_results.sql');
  check('0054 defines submit_sim_event_results', /create or replace function public\.submit_sim_event_results\(\s*p_sim\s+text/.test(sql));
  check('0054 accepts only iracing / r3e', /v_sim not in \('iracing', 'r3e'\)/.test(sql));
  check('0054 requires the sim-namespaced key', /bad_event_key/.test(sql));
  check('0054 keeps 0033\'s "uploader is in the race" rule', /not_in_race/.test(sql) && /p_me/.test(sql));
  check('0054 puts the sim in the notification payload', /'sim',\s+v_sim/.test(sql));
  check('0054 labels the row', /add column if not exists sim text not null default 'lmu'/.test(sql) && /first_seen_by, sim/.test(sql));
  check('0054 grants authenticated only', /from public, anon;/.test(sql) && /to authenticated, service_role;/.test(sql));
  const fanout = read('supabase', 'migrations', '0047_iracing_boards.sql');
  check('the fan-out already routes on payload sim', /coalesce\(nullif\(v_evt\.payload ->> 'sim', ''\), 'lmu'\) = any\(t\.sims\)/.test(fanout));
  const fn = read('supabase', 'functions', 'discord-dispatch', 'index.ts');
  const body = fn.slice(fn.indexOf('function resultEmbed'), fn.indexOf('/*  Formatting'));
  check('the result embed names iRacing', /sim === 'iracing' \? 'iRacing'/.test(body) && /simName \? ' · ' \+ simName/.test(body));
}

// ── 4. The wiring ───────────────────────────────────────────────────────────
async function wiringChecks() {
  const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
  const main = read('electron', 'main.js');
  check('main requires the uploader', /require\('\.\/ir-results-upload'\)/.test(main));
  check('main starts it with the auth service', /irResultsUpload\.init\(\{\s*auth: authService/.test(main));
  check('main hands it the readers it needs', /readSnapshots: d\('irRaceLog\.js'\)\.readSnapshots/.test(main) && /irUploadOf: up\.irUploadOf/.test(main));
  check('a sign-in pokes it', /irResultsUpload\.onAuthChanged\(\)/.test(main));
  const prov = read('src', 'telemetry', 'iracing', 'iracingProvider.ts');
  check('the provider flushes the copy when the sim goes away', /if \(this\.wasConnected\) \{[\s\S]{0,400}this\.raceResults\.flush\(\)/.test(prov));

  // Review's pairing, run for real: Carl's 2026-12-01 evening, two short races.
  const src = read('electron', 'control-panel', 'review-racelog.js');
  const iso = (s) => Date.parse(s) / 1000;
  const races = [
    { id: 'ir-90519090-2', track: 'Charlotte Motor Speedway', startedAt: iso('2026-12-01T21:26:47Z'), endedAt: iso('2026-12-01T21:29:16Z'), provisional: false },
    { id: 'ir-90518976-2', track: 'Limaland Motorsports Park', startedAt: iso('2026-12-01T21:07:45Z'), endedAt: iso('2026-12-01T21:14:43Z'), provisional: false },
  ];
  const ctx = {
    console,
    window: {
      localStorage: { getItem: () => null, setItem: () => undefined },
      addEventListener: () => undefined,
      apex: { reviewRacelogs: async () => ({ ok: true, races, outlines: {} }) },
    },
    document: { addEventListener: () => undefined, querySelector: () => null, documentElement: { dataset: { sim: 'iracing' } } },
  };
  ctx.window.document = ctx.document;
  vm.createContext(ctx);
  try {
    vm.runInContext(src, ctx);
    const RL = ctx.window.APEX_REVIEW_RACELOG;
    await RL.load();
    const session = { sessionType: 'race', track: 'Limaland Motorsports Park - Clay Oval', startedAt: '2026-12-01T21:10:30.526Z', endedAt: '2026-12-01T21:12:21.324Z' };
    const got = RL.forSession(session);
    check('Review: a tie goes to the race on the session\'s own circuit', got && got.id === 'ir-90518976-2', got && got.id);
    const lone = RL.forSession({ ...session, track: 'Somewhere Else' });
    check('Review: with no circuit match the old overlap rule stands', !!lone);
  } catch (err) {
    check('review-racelog.js loads in a bare context', false, err.message);
  }
}

(async () => {
  await uploaderChecks();
  cloudChecks();
  await wiringChecks();
  console.log(`iracing results upload: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
