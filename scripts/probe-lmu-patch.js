/**
 * scripts/probe-lmu-patch.js — "did the LMU update break anything we read?"
 * -----------------------------------------------------------------------------
 * Written for LMU 1.5 (2026-12-08), the first patch to move plugins out of the
 * game: `PluginsAdapter.exe` (a child of the game, fed from LMU's own `LMU_Data`
 * shared memory) now hosts `rFactor2SharedMemoryMapPlugin64.dll`. Everything
 * the overlays read from shared memory comes through that adapter now, and the
 * same patch shipped a new class (Garage 56) and two circuits. One run answers
 * every question a patch raises, in the order you can answer them:
 *
 *   MENU (game running, any screen)
 *     1. every REST endpoint the app GETs still answers, with the fields read;
 *     2. the standings fields match the pre-1.5 set (new / gone listed);
 *     3. every car class string LMU publishes, and which of them carClass.ts
 *        does not know (that is how Garage 56's real spelling is found);
 *     4. the swagger schema, saved, and diffed against a previous save.
 *   ON TRACK (in a session, car on the circuit)
 *     5. sessionInfo's course name + lap length → the lap-log / board key
 *        (what TRACK_ALIASES and reference-tracks.js `course:` need);
 *     6. shared memory through the adapter: the driven car's record found by
 *        slot id, its speed against REST's, gear/rpm/pedals alive, the
 *        scoring buffer's track name and lap distance.
 *
 * GETs only: nothing here changes a garage, a pit menu or a session.
 *
 * Usage, with LMU running:
 *   npm run build && node scripts/probe-lmu-patch.js
 *   node scripts/probe-lmu-patch.js --out <dir>          (default ./lmu-patch-check)
 *   node scripts/probe-lmu-patch.js --baseline <schema.json>   diff the swagger
 *     (default: scripts/fixtures/lmu-rest-schema-1.5.json, saved on release day)
 * Then drive a lap and run it again for the ON TRACK half. For the scoring
 * buffer's stride specifically, scripts/probe-lmu-scoring.js --stride.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const BASE = 'http://127.0.0.1:6397';
const args = process.argv.slice(2);
const argOf = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
};
const OUT = path.resolve(argOf('--out') || 'lmu-patch-check');
// Default: the schema saved on LMU 1.5's release day (184 paths).
const BASELINE = argOf('--baseline') || path.join(__dirname, 'fixtures', 'lmu-rest-schema-1.5.json');

/** Standings fields as LMU 1.4x published them (a live dump, 2026-08-06). */
const STANDINGS_PRE_15 = [
  'attackMode', 'bestLapSectorTime1', 'bestLapSectorTime2', 'bestLapTime', 'bestSectorTime1',
  'bestSectorTime2', 'carAcceleration', 'carClass', 'carId', 'carNumber', 'carPosition', 'carVelocity',
  'countLapFlag', 'currentSectorTime1', 'currentSectorTime2', 'driverName', 'drsActive', 'estimatedLapTime',
  'finishStatus', 'flag', 'focus', 'fuelFraction', 'fullTeamName', 'gamePhase', 'hasFocus', 'headlights',
  'inControl', 'inGarageStall', 'lapDistance', 'lapStartET', 'lapsBehindClassLeader', 'lapsBehindLeader',
  'lapsBehindNext', 'lapsCompleted', 'lastLapTime', 'lastSectorTime1', 'lastSectorTime2', 'pathLateral',
  'penalties', 'pitGroup', 'pitLapDistance', 'pitState', 'pitstops', 'pitting', 'player', 'position',
  'qualification', 'sector', 'serverScored', 'slotID', 'steamID', 'timeBehindClassLeader',
  'timeBehindLeader', 'timeBehindNext', 'timeIntoLap', 'trackEdge', 'underYellow', 'upgradePack',
  'veFraction', 'vehicleFilename', 'vehicleName',
];

/** sessionInfo fields the provider reads (see src/telemetry/lmuRestProvider.ts). */
const SESSION_FIELDS = [
  'trackName', 'lapDistance', 'trackTemp', 'ambientTemp', 'raining', 'maxPathWetness', 'session',
  'currentEventTime', 'endEventTime', 'maximumLaps', 'numberOfVehicles', 'gamePhase',
];

/** Every REST path the app GETs (grep of src/ + electron/, 1.3.21). */
const ENDPOINTS = [
  '/rest/watch/standings',
  '/rest/watch/sessionInfo',
  '/rest/watch/focus',
  '/rest/sessions',
  '/rest/sessions/weather',
  '/rest/sessions/GetGameState',
  '/rest/race/car',
  '/rest/race/track',
  '/rest/garage/summary',
  '/rest/garage/getPlayerGarageData',
  '/rest/garage/PitMenu/receivePitMenu',
  '/rest/garage/UIScreen/RepairAndRefuel',
  '/rest/garage/UIScreen/TireManagement',
  '/rest/multiplayer/teams',
];

const lines = [];
const say = (s = '') => {
  lines.push(s);
  console.log(s);
};
const ok = (good, text) => say(`  ${good ? 'OK  ' : 'WARN'}  ${text}`);

async function get(p) {
  try {
    const res = await fetch(BASE + p, { signal: AbortSignal.timeout(8000) });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, json, bytes: text.length };
  } catch (err) {
    return { status: 0, error: String(err && err.message ? err.message : err) };
  }
}

function shape(v) {
  if (Array.isArray(v)) return `array[${v.length}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).slice(0, 12).join(',')}${Object.keys(v).length > 12 ? ',…' : ''}}`;
  return typeof v;
}

function loadDist(mod) {
  try {
    return require(path.join(__dirname, '..', 'dist', 'telemetry', mod));
  } catch {
    return null;
  }
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const dump = {};

  say('MENU CHECKS');
  say('1) REST endpoints');
  const first = await get('/rest/watch/sessionInfo');
  if (first.status === 0) {
    say(`  LMU's REST API is not answering on ${BASE} (${first.error}). Start the game and re-run.`);
    process.exit(1);
  }
  for (const p of ENDPOINTS) {
    const r = p === '/rest/watch/sessionInfo' ? first : await get(p);
    dump[p] = r.json;
    ok(r.status === 200, `${p} → ${r.status}${r.json !== null ? ` ${shape(r.json)}` : r.status ? ` (${r.bytes} bytes, not JSON)` : ` ${r.error}`}`);
  }

  say('\n2) Standings fields vs LMU 1.4x');
  const standings = Array.isArray(dump['/rest/watch/standings']) ? dump['/rest/watch/standings'] : [];
  if (!standings.length) {
    say('  (no cars in the standings — load a session for this check)');
  } else {
    const now = new Set();
    for (const c of standings) for (const k of Object.keys(c)) now.add(k);
    const gone = STANDINGS_PRE_15.filter((k) => !now.has(k));
    const added = [...now].filter((k) => !STANDINGS_PRE_15.includes(k));
    ok(!gone.length, gone.length ? `fields GONE: ${gone.join(', ')}` : 'no field removed');
    say(`  ....  new fields: ${added.length ? added.join(', ') : 'none'}`);
    const classes = [...new Set(standings.map((c) => c.carClass))];
    say(`  ....  classes in this session: ${classes.join(', ')}`);
  }
  const info = dump['/rest/watch/sessionInfo'];
  if (info && typeof info === 'object') {
    const missing = SESSION_FIELDS.filter((k) => !(k in info));
    ok(!missing.length, missing.length ? `sessionInfo fields GONE: ${missing.join(', ')}` : 'sessionInfo has every field the provider reads');
  }

  say('\n3) Car classes LMU publishes (/rest/race/car fullPathTree)');
  const carClass = loadDist('carClass.js');
  const cars = Array.isArray(dump['/rest/race/car']) ? dump['/rest/race/car'] : [];
  const byClass = new Map();
  for (const car of cars) {
    const tree = String(car.fullPathTree || (car.displayProperties && car.displayProperties.fullTreePath) || '');
    const cls = tree.split(',').map((s) => s.trim())[1] || '(none)';
    const folder = /Vehicles\\([^\\]+)\\/.exec(String(car.vehFile || ''));
    const set = byClass.get(cls) || new Set();
    set.add(folder ? folder[1] : car.name);
    byClass.set(cls, set);
  }
  for (const [cls, folders] of [...byClass].sort()) {
    const canon = carClass ? carClass.normalizeClass(cls) : '?';
    const known = carClass ? carClass.CLASS_ORDER.includes(canon) : true;
    ok(known, `"${cls}" → ${canon}${known ? '' : '  (NOT a known class: add an alias in carClass.ts + overlay/js/client.js)'}  · ${[...folders].slice(0, 4).join(', ')}${folders.size > 4 ? ', …' : ''}`);
  }
  if (!carClass) say('  (build first — dist/telemetry/carClass.js missing, so classes were not checked)');

  const tracks = dump['/rest/race/track'];
  const trackList = Array.isArray(tracks) ? tracks : tracks && typeof tracks === 'object' ? Object.values(tracks) : [];
  const fresh = trackList.filter((t) => /watkins|glen|indianap/i.test(JSON.stringify(t)));
  say(`\n  new circuits in /rest/race/track: ${fresh.length}`);
  for (const t of fresh) say(`    ${JSON.stringify(t).slice(0, 300)}`);

  say('\n4) REST schema');
  const schema = await get('/swagger-schema.json');
  if (schema.status === 200 && schema.json) {
    const file = path.join(OUT, 'lmu-rest-schema.json');
    fs.writeFileSync(file, JSON.stringify(schema.json, null, 1));
    const paths = Object.keys(schema.json.paths || {});
    say(`  saved ${paths.length} paths → ${file}`);
    if (BASELINE && fs.existsSync(BASELINE)) {
      const old = Object.keys(JSON.parse(fs.readFileSync(BASELINE, 'utf8')).paths || {});
      const gone = old.filter((p) => !paths.includes(p));
      const added = paths.filter((p) => !old.includes(p));
      ok(!gone.length, `paths gone: ${gone.length ? gone.join(', ') : 'none'}`);
      say(`  ....  paths added: ${added.length ? added.join(', ') : 'none'}`);
    } else {
      say('  (no --baseline given: keep this file and pass it next patch)');
    }
  } else {
    ok(false, `/swagger-schema.json → ${schema.status}`);
  }

  say('\nON-TRACK CHECKS');
  const player = standings.find((c) => c.player) || standings.find((c) => c.hasFocus);
  if (!info || !player) {
    say('  (not in a session with a driven car — drive out and run again)');
  } else {
    const paceDelta = loadDist('paceDelta.js');
    const key = paceDelta ? paceDelta.trackKeyOf(info.trackName, info.lapDistance) : '(build first)';
    say('5) Track identity');
    say(`  course name "${info.trackName}", lap ${Number(info.lapDistance).toFixed(1)} m → key ${key}`);
    say(`  driven car slot ${player.slotID}, class "${player.carClass}", "${player.vehicleName}"`);

    say('\n6) Shared memory (through PluginsAdapter.exe)');
    const local = loadDist('lmuLocalCar.js');
    const scoring = loadDist('lmuScoring.js');
    if (!local || !scoring) {
      say('  (build first — dist readers missing)');
    } else {
      const car = new local.LmuLocalCarReader();
      const sc = new scoring.LmuScoringReader();
      car.start();
      sc.start();
      const samples = [];
      for (let i = 0; i < 10; i++) {
        const st = await get('/rest/watch/standings');
        const me = Array.isArray(st.json) ? st.json.find((c) => c.slotID === player.slotID) : null;
        const phys = car.read(player.slotID);
        const v = me && me.carVelocity ? me.carVelocity.velocity : NaN;
        samples.push({ phys, restKph: v * 3.6 });
        await new Promise((r) => setTimeout(r, 200));
      }
      const got = samples.filter((s) => s.phys);
      ok(got.length > 0, `telemetry record for slot ${player.slotID}: ${got.length}/10 reads`);
      if (got.length) {
        const last = got[got.length - 1].phys;
        const diffs = got.filter((s) => Number.isFinite(s.restKph)).map((s) => Math.abs(s.phys.speedKph - s.restKph));
        const worst = diffs.length ? Math.max(...diffs) : NaN;
        ok(worst < 15, `speed vs REST: worst gap ${worst.toFixed(1)} km/h over ${diffs.length} samples (REST lags ~150 ms)`);
        ok(last.maxRpm > 1000 && last.rpm >= 0, `gear ${last.gear}, rpm ${Math.round(last.rpm)}/${Math.round(last.maxRpm)}`);
        say(`  ....  pedals thr ${last.throttle.toFixed(2)} brk ${last.brake.toFixed(2)} clu ${last.clutch.toFixed(2)} steer ${last.steer.toFixed(2)}`);
      } else {
        say('  No record: plugin not loaded by the adapter, the mapping is missing, or the record');
        say('  moved. Run scripts/diagnose-shared-memory.ps1 and scripts/probe-lmu-scoring.js --stride.');
      }
      const tn = sc.readTrackName();
      ok(!!tn, `scoring buffer track name "${tn}"${tn && tn !== info.trackName ? ` (REST says "${info.trackName}")` : ''}`);
      const row = sc.read(player.slotID);
      ok(!!row, row ? `scoring record: "${row.vehicleName}", in pit ${row.inPit}, penalties ${row.penalties}` : 'no scoring record for the driven car');
      say(`  ....  in realtime: ${car.inRealtime()}  sector flags: ${JSON.stringify(car.sectorFlagBytes())}`);
      car.stop();
      sc.stop();
    }
  }

  fs.writeFileSync(path.join(OUT, 'rest-dump.json'), JSON.stringify(dump, null, 1));
  fs.writeFileSync(path.join(OUT, 'report.txt'), lines.join('\n') + '\n');
  say(`\nReport + raw dump written to ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
