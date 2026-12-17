/**
 * scripts/test-r3e-boards.js — RaceRoom ('r3e') gets its own leaderboards.
 * -----------------------------------------------------------------------------
 * The iRacing boards (0047) proved the shape: one tracks row per sim, every
 * read RPC takes p_sim, the app picks the sim at each door. RaceRoom is the
 * third sim through the same doors. What can go silently wrong:
 *
 *   1. main's boardSim() still two-way — an r3e request reads LMU's boards.
 *   2. fair-ipc's board read files an r3e lap under LMU's alias table.
 *   3. the lap uploader re-files r3e laps, or grades them against Ohne Speed's
 *      LMU sheet, or ships them to the LMU-only strategy corpus.
 *   4. migration 0051 misses one of 0047/0048's sim guards, so every r3e lap
 *      is refused `unknown_sim` (and the refusal is cached for ever), or it
 *      changes a live body beyond the sim list.
 *   5. the panel's r3eboard view is not wired like iracingboard.
 *   6. Discord: the channel switch, the cloud list and the dispatcher title.
 *
 * Run: node scripts/test-r3e-boards.js   (after `npm run build`)
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
  }
}

// ── 1. main.js boardSim() ───────────────────────────────────────────────────
function boardSimChecks() {
  console.log('\nmain: boardSim() is N-way\n');
  const main = read('electron', 'main.js');
  const src = main.match(/const BOARD_SIMS = [^\n]+\nfunction boardSim\(value\) \{[\s\S]*?\n\}/);
  check('boardSim and its whitelist are found', !!src);
  if (!src) return;
  // iRacing is beta only (sims.js BETA_SIMS): boardSim reads the channel.
  let channel = 'beta';
  const ctx = {
    SIM_FACTS: require('../electron/control-panel/sims.js'),
    loadSettings: () => ({ updateChannel: channel }),
    betaOnThisChannel: (s) => s.updateChannel === 'beta',
  };
  vm.runInNewContext(`${src[0]}\nthis.boardSim = boardSim;`, ctx);
  const { boardSim } = ctx;
  check('lmu → lmu', boardSim('lmu') === 'lmu');
  check('iracing → iracing (beta)', boardSim('iracing') === 'iracing');
  channel = 'stable';
  check('iracing → lmu off beta (iRacing is beta only)', boardSim('iracing') === 'lmu');
  check('r3e → r3e on stable', boardSim('r3e') === 'r3e');
  channel = 'beta';
  check('r3e → r3e', boardSim('r3e') === 'r3e');
  check('absent → lmu (old clients)', boardSim(undefined) === 'lmu' && boardSim(null) === 'lmu' && boardSim('') === 'lmu');
  check('unknown / misspelt → lmu', boardSim('rf2') === 'lmu' && boardSim('R3E ') === 'lmu' && boardSim({}) === 'lmu');

  // Every door that decides a sim goes through boardSim.
  const handler = (name) => {
    const i = main.indexOf(`ipcMain.handle('${name}'`);
    if (i < 0) return '';
    const j = main.indexOf('ipcMain.handle(', i + 10);
    return main.slice(i, j < 0 ? undefined : j);
  };
  for (const name of [
    'laps:week', 'laps:pace', 'laps:score', 'leaderboard:filters', 'leaderboard:rows',
    'review:sessions', 'review:board', 'review:bestLap',
  ]) {
    const body = handler(name);
    check(`${name} resolves the sim N-way (boardSim or SIM_FACTS.simOr)`, /(?:boardSim|SIM_FACTS\.simOr)\(/.test(body), body ? 'found' : 'handler missing');
  }
  check('laps:pace stays LMU-only (no pace card outside LMU)',
    /if \((?:boardSim|SIM_FACTS\.simOr)\(sim\) !== 'lmu'\) return \{ rows: \[\]/.test(handler('laps:pace')));
  check('laps:score refuses a non-LMU lap', /(?:boardSim|SIM_FACTS\.simOr)\(lap\.sim\) !== 'lmu'/.test(handler('laps:score')));
  check('no two-way boardSim left in main', !/value === 'iracing' \? 'iracing' : 'lmu'/.test(main));
}

// ── 2. fair-ipc board read ──────────────────────────────────────────────────
async function fairIpcChecks() {
  console.log('\nfair-ipc: the board read carries the session\'s sim\n');
  const fi = require('../electron/fair-ipc');
  const { TraceCache, Backoff } = require('../electron/trainingRefCache');
  const calls = [];
  const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-r3eb-fair-'));
  const svc = new fi.FairService({
    rpc: async (fn, body) => {
      calls.push({ fn, body });
      return { ok: true, body: [] };
    },
    fair: () => ({}),
    load: () => ({}),
    practiceLoad: () => ({}),
    formatLapTime: (ms) => String(ms),
    cache: new TraceCache({ dir: cacheDir, now: () => 1 }),
    backoff: new Backoff(),
    lapDir: cacheDir,
    now: () => 1_000_000,
  });
  const simOf = async (sim, key) => {
    calls.length = 0;
    await svc.board(key, 'Super Touring', 'dry', sim);
    const c = calls.find((x) => x.fn === 'board_for_lap');
    return c ? c.body.p_sim : null;
  };
  check('an r3e session reads the r3e board', (await simOf('r3e', 'r3e-1850')) === 'r3e');
  check('an iRacing session still reads iRacing\'s', (await simOf('iracing', 'ir-163')) === 'iracing');
  check('an old session (no sim) reads LMU\'s', (await simOf(undefined, 'imola_4909')) === 'lmu');
  check('an unknown sim reads LMU\'s', (await simOf('rf2', 'rf2-x')) === 'lmu');
  // The cache is keyed by sim: the same key in two sims is two boards.
  calls.length = 0;
  await svc.board('same-key', 'GT3', 'dry', 'r3e');
  await svc.board('same-key', 'GT3', 'dry', 'lmu');
  check('the board cache is sim-scoped', calls.filter((c) => c.fn === 'board_for_lap').length === 2);
  fs.rmSync(cacheDir, { recursive: true, force: true });
}

// ── 3. lap upload ───────────────────────────────────────────────────────────
async function lapUploadChecks() {
  console.log('\nlap upload: r3e laps go to their own boards\n');
  const { appendLap, buildUploadPlan, bestKey } = require('../dist/telemetry/lapLog');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-r3eb-up-'));
  const laps = path.join(root, 'laps');
  const stops = path.join(root, 'stops');
  fs.mkdirSync(laps);
  fs.mkdirSync(stops);
  const at = new Date().toISOString();
  const base = {
    v: 7, at, trackLengthM: 4909, distanceM: 4909, sessionType: 'practice',
    clean: true, dirty: [], condition: 'dry', wetness: 0,
  };
  // B2's LapRecord: sim 'r3e', trackKey 'r3e-<layoutId>', the layout's display
  // name as `track` (the board's track name), class = RaceRoom's class name.
  appendLap({
    ...base, id: 'r', sim: 'r3e', trackKey: 'r3e-1850', track: 'Imola - Grand Prix',
    car: 'Volvo S40 Super Touring', carClass: 'Super Touring', lapMs: 114_282,
    fuelStartL: 60, fuelEndL: 57.5, fuelUsedL: 2.5,
  }, laps);
  appendLap({
    ...base, id: 'l', sim: 'lmu', trackKey: 'autodromo-enzo-e-dino-ferrari_4909', track: 'Imola',
    car: 'Ferrari 296 GT3', carClass: 'GT3', lapMs: 101_500,
  }, laps);

  const plan = buildUploadPlan(laps);
  const r3e = plan.bests.find((b) => b.sim === 'r3e');
  const lmu = plan.bests.find((b) => b.sim === 'lmu');
  check('two bests, one per sim — never merged', plan.bests.length === 2, plan.bests.length);
  check('the r3e best keeps sim r3e', !!r3e);
  check('…its r3e-<layoutId> key', r3e && r3e.trackKey === 'r3e-1850', r3e && r3e.trackKey);
  check('…and the layout display name the board shows', r3e && r3e.trackName === 'Imola - Grand Prix', r3e && r3e.trackName);
  check('the sync key is sim-scoped', r3e && bestKey(r3e).startsWith('r3e|'));
  check('the r3e activity row is filed under r3e', plan.activity.some((a) => a.sim === 'r3e' && a.trackKey === 'r3e-1850'));

  const lapUpload = require('../electron/lapUpload');
  check('no reference pace on an r3e lap', r3e && lapUpload.paceFor(r3e) === null);

  // End to end through sync(): what actually reaches the RPCs.
  const calls = [];
  lapUpload.init({
    userDataDir: root,
    auth: {
      getAccessToken: async () => 'token',
      rpc: async (fn, body) => {
        calls.push({ fn, body });
        return { ok: true, body: { accepted: true } };
      },
    },
    dirs: { laps, stops },
    noTimer: true,
  });
  await lapUpload.sync({ reason: 'test' });
  lapUpload.stop();
  const lapCall = calls.find((c) => c.fn === 'submit_lap' && c.body.p_track_key === 'r3e-1850');
  check('submit_lap is sent with p_sim r3e', lapCall && lapCall.body.p_sim === 'r3e', lapCall && lapCall.body.p_sim);
  check('…with the layout name as p_track_name', lapCall && lapCall.body.p_track_name === 'Imola - Grand Prix');
  check('…and no pace inside the conditions', lapCall && !(lapCall.body.p_conditions && lapCall.body.p_conditions.pace));
  const act = calls.find((c) => c.fn === 'submit_activity' && c.body.p_track_key === 'r3e-1850');
  check('submit_activity is sent with p_sim r3e', act && act.body.p_sim === 'r3e');
  check('the LMU lap still goes up as lmu',
    calls.some((c) => c.fn === 'submit_lap' && c.body.p_sim === 'lmu'));
  check('nothing r3e reaches the LMU-only strategy corpus',
    !calls.some((c) => /submit_(lap_consumption|pit_stop)/.test(c.fn) && c.body.p_sim === 'r3e'));
  fs.rmSync(root, { recursive: true, force: true });
}

// ── 4. migration 0051 ───────────────────────────────────────────────────────
function migrationChecks() {
  console.log('\nmigration 0051: every 0047/0048 sim guard lets r3e through\n');
  const m47 = read('supabase', 'migrations', '0047_iracing_boards.sql');
  const m48 = read('supabase', 'migrations', '0048_discord_target_sims.sql');
  const m51 = read('supabase', 'migrations', '0051_r3e_boards.sql');
  const code = (s) => s.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n');

  // Every two-sim list in 0047/0048's code has a three-sim twin in 0051, and
  // no two-sim list survives in 0051's code.
  const two = /\('lmu', 'iracing'\)|\['lmu', 'iracing'\]/g;
  const guards = (code(m47).match(two) || []).length + (code(m48).match(two) || []).length;
  const three = /\('lmu', 'iracing', 'r3e'\)|\['lmu', 'iracing', 'r3e'\]/g;
  const r3eGuards = (code(m51).match(three) || []).length;
  check('0047/0048 guards found', guards === 8, guards);
  check('…each with an r3e twin in 0051', r3eGuards === guards, `${r3eGuards}/${guards}`);
  check('no two-sim list left in 0051 code', !two.test(code(m51)));

  // Named guards.
  check('tracks_sim_check re-added with r3e',
    /drop constraint if exists tracks_sim_check;[\s\S]*?add constraint tracks_sim_check check \(sim in \('lmu', 'iracing', 'r3e'\)\) not valid;[\s\S]*?validate constraint tracks_sim_check;/.test(m51));
  check('track_aliases_sim_check re-added with r3e',
    /drop constraint if exists track_aliases_sim_check;[\s\S]*?add constraint track_aliases_sim_check check \(sim in \('lmu', 'iracing', 'r3e'\)\) not valid;[\s\S]*?validate constraint track_aliases_sim_check;/.test(m51));
  check('discord_targets_sims_check re-added with r3e',
    /drop constraint if exists discord_targets_sims_check;[\s\S]*?sims <@ array\['lmu', 'iracing', 'r3e'\]::text\[\]\) not valid;[\s\S]*?validate constraint discord_targets_sims_check;/.test(m51));
  check('the sims column default is untouched (still {lmu})', !/alter column sims|set default/i.test(code(m51)));

  // The functions: same signature as 0047 (live), body identical but for the
  // sim list. 0047's blocks were md5-identical to pg_get_functiondef on
  // 2026-12-08, so this is "identical to live but for r3e".
  const fnRe = /CREATE OR REPLACE FUNCTION public\.(\w+)\([\s\S]*?\$function\$;/g;
  const blocks = (s) => {
    const out = {};
    let m;
    while ((m = fnRe.exec(s))) out[m[1]] = m[0];
    return out;
  };
  const b47 = blocks(m47);
  const b51 = blocks(m51);
  for (const fn of ['resolve_track', 'submit_lap', 'submit_lap_trace', 'submit_activity']) {
    check(`${fn} replaced in 0051`, !!b51[fn]);
    if (!b51[fn]) continue;
    check(`${fn}: live signature + body, only the sim list differs`,
      b51[fn].replace(", 'iracing', 'r3e')", ", 'iracing')") === b47[fn]);
    check(`${fn}: SECURITY DEFINER, search_path ''`,
      /\n SECURITY DEFINER\n SET search_path TO ''\n/.test(b51[fn]));
  }
  check('submit_lap keeps the reference pace LMU-only',
    b51.submit_lap && /v_cond = 'dry' and v_sim = 'lmu'/.test(b51.submit_lap));
  check('fanout_notification_events not touched (no sim list of its own)', !b51.fanout_notification_events);

  // set_discord_target_sims: the live body (= 0048's) with r3e added.
  const live48 = m48.match(/as \$\$\n([\s\S]*?)\n\$\$;/);
  const sd = b51.set_discord_target_sims;
  check('set_discord_target_sims replaced in 0051', !!sd);
  if (sd && live48) {
    const body = sd.slice(sd.indexOf('AS $function$\n') + 'AS $function$\n'.length, sd.lastIndexOf('\n$function$;'));
    check('set_discord_target_sims: 0048 body, only the sim list differs',
      body.replace("'iracing', 'r3e']", "'iracing']") === live48[1]);
    check('set_discord_target_sims: (uuid, text[]), SECURITY DEFINER, search_path public',
      /public\.set_discord_target_sims\(p_id uuid, p_sims text\[\]\)\n RETURNS jsonb\n LANGUAGE plpgsql\n SECURITY DEFINER\n SET search_path TO 'public'\n/.test(sd));
  }

  // Additive and safe.
  check('one transaction', /^begin;$/m.test(m51) && /^commit;$/m.test(m51));
  check('no function dropped (no overload / ACL reset)', !/drop function/i.test(m51));
  check('no grant or revoke (nothing widened)', !/^\s*(grant|revoke)\b/im.test(code(m51)));
  check('no row written outside function bodies',
    !/^\s*(insert|update|delete)\b/im.test(code(m51).replace(/\$function\$[\s\S]*?\$function\$/g, '')));
  check('the board trigger is left alone', !/board_row_sim_from_track/.test(code(m51)));

  const chk = read('scripts', 'check-0051.sql');
  check('check-0051.sql is read-only (SELECT only)',
    !/^\s*(insert|update|delete|alter|create|drop|grant|revoke|begin|commit|truncate)\b/im.test(code(chk)));
}

// ── 5. the panel ────────────────────────────────────────────────────────────
function panelChecks() {
  console.log('\npanel: r3eboard is wired like iracingboard\n');
  const html = read('electron', 'control-panel', 'index.html');
  const js = read('electron', 'control-panel', 'control-panel.js');
  check('the rail has an r3eboard tab tagged data-sims="r3e"',
    /<button class="tab" type="button" data-tab="r3eboard" data-sims="r3e">/.test(html));
  check('the view is data-view="r3eboard" data-sims="r3e"',
    /<section class="view" data-view="r3eboard" data-sims="r3e">/.test(html));
  check('the view has no Pace column (lbmain--nopace)',
    /data-view="r3eboard"[\s\S]*?class="card lbmain lbmain--nopace"/.test(html));

  // Same ids as iRacing's instance, r3eboard- prefixed, all in the markup.
  const irIds = (js.match(/const iracingBoard = createLeaderboard\(\{[\s\S]*?\n {2}\}\);/) || [''])[0]
    .match(/'#irboard-[a-z-]+'/g) || [];
  const r3eInst = (js.match(/const r3eBoard = createLeaderboard\(\{[\s\S]*?\n {2}\}\);/) || [''])[0];
  check('createLeaderboard({ sim: \'r3e\' }) instance', /sim: 'r3e'/.test(r3eInst) && /scoring: false/.test(r3eInst));
  check('iRacing\'s instance ids found', irIds.length >= 10, irIds.length);
  for (const quoted of irIds) {
    const mine = quoted.slice(1, -1).replace('#irboard-', '#r3eboard-');
    check(`${mine} wired and in the markup`, r3eInst.includes(`'${mine}'`) && html.includes(`id="${mine.slice(1)}"`));
  }
  check('createLeaderboard accepts r3e', /const sim = cfg\.sim === 'iracing' \|\| cfg\.sim === 'r3e' \? cfg\.sim : 'lmu';/.test(js));
  check('BOARD_TAB_FOR_SIM maps r3e → r3eboard', /BOARD_TAB_FOR_SIM = \{[^}]*r3e: 'r3eboard'/.test(js));
  check('arriving on r3eboard reads its filters', /if \(target === 'r3eboard'\) r3eBoard\.refreshFilters\(\);/.test(js));
  check('a remembered board tab follows the sim', /if \(isBoardTab\(name\)\) name = BOARD_TAB_FOR_SIM\[activeSim\(\)\]/.test(js));

  // The usage catalog knows the tab and both actions (catalog-first rule).
  const catalog = require('../electron/control-panel/feature-catalog');
  check('catalog has the r3eboard tab', catalog.TABS.some((t) => t.id === 'r3eboard'));
  const notes = (r3eInst.match(/notes: \{ filter: '([^']+)', compare: '([^']+)' \}/) || []).slice(1);
  check('the instance notes two actions', notes.length === 2, notes.join(','));
  for (const slug of notes) {
    check(`catalog has ${slug} on r3eboard`, catalog.ACTIONS.some((a) => a.slug === slug && a.tab === 'r3eboard'));
  }
}

// ── 6. Discord ──────────────────────────────────────────────────────────────
function discordChecks() {
  console.log('\nDiscord: a channel can opt into RaceRoom\n');
  const dc = require('../electron/discord-cloud');
  check('the cloud list names r3e', dc.SIMS.includes('r3e') && dc.SIMS.join() === 'lmu,iracing,r3e');
  const panel = read('electron', 'control-panel', 'discord-panel.js');
  check('the panel labels it RaceRoom', /r3e: 'RaceRoom'/.test(panel));
  check('a new channel in RaceRoom mode starts on RaceRoom', /s === 'iracing' \|\| s === 'r3e' \? s : 'lmu'/.test(panel));
  const fn = read('supabase', 'functions', 'discord-dispatch', 'index.ts');
  check('the dispatcher knows a RaceRoom post', /String\(p\.sim \?\? ''\) === 'r3e'/.test(fn) && /'RaceRoom'/.test(fn));
  check('…in the title', /title: `\$\{style\.title\} — \$\{track\}\$\{simName \? ' · ' \+ simName : ''\}`/.test(fn));
  check('…and the footer', /`Apex AIO System · \$\{simName\}`/.test(fn));
}

(async () => {
  try {
    boardSimChecks();
    await fairIpcChecks();
    await lapUploadChecks();
    migrationChecks();
    panelChecks();
    discordChecks();
  } catch (err) {
    check('the suite threw', false, err && err.stack);
  }
  console.log(`\nr3e boards: ${passed} passed, ${failed} failed\n`);
  process.exit(failed === 0 ? 0 : 1);
})();
