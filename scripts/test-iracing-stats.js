/**
 * test-iracing-stats.js — the Stats tab, iRacing ratings (irStats.ts + stats-panel.js).
 * -----------------------------------------------------------------------------
 * iRacing publishes our iRating / licence / SR in the session-info YAML as they
 * were when the session was joined, per category; the new values first appear
 * in the next session joined in that category. Checked here:
 *
 *   1. The YAML fields: Category, LicLevel/LicSubLevel, TrackNumTurns, SimMode,
 *      and our own driver row (the anonymised fixture's DriverUserID does not
 *      match our car's row — the car index decides in a solo event).
 *   2. The results copy carries our ratings going in, each car's iRating and
 *      class, and the projected change.
 *   3. End to end on the RECORDED race (scripts/fixtures/iracing-cap4-race):
 *      the provider writes the copy + the ratings log; a later session in the
 *      same category (the fixture's YAML with our rating moved) confirms the
 *      race's iR and SR change.
 *   4. The ratings log: once per session/value, never for a saved replay, a
 *      spectator or a teammate in our car; no folder writes nothing.
 *   5. buildIrStats: confirmed vs estimated vs unofficial, SR pending, licence
 *      promotion, categories kept apart, totals, trend de-duplication, SOF.
 *   6. The page's markup and the wiring (IPC, preload, the rail tab gated to
 *      iRacing, its view, the router, the catalog; Review left as it was).
 *
 * Run: npm run test:iracing-stats   (needs `npm run build` first)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const dist = (p) => require(path.join(__dirname, '..', 'dist', 'telemetry', p));
const { parseSessionInfo, ourDriverRow } = dist('iracing/sessionInfo.js');
const { buildRaceSnapshot } = dist('iracing/raceResults.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const st = dist('iracing/irStats.js');
const card = require(path.join(__dirname, '..', 'electron', 'control-panel', 'stats-panel.js'));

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

const FIX = path.join(__dirname, 'fixtures', 'iracing-cap4-race');
const gz = (f) => zlib.gunzipSync(fs.readFileSync(path.join(FIX, f)));
const yamlRace = gz('session-107.yaml.gz').toString('latin1');
const frames = gz('frames.ndjson.gz').toString('utf8').trim().split('\n');
const lastRow = JSON.parse(frames[frames.length - 1]);
const OWN = lastRow.PlayerCarIdx;

// ── 1. The YAML ──────────────────────────────────────────────────────────────
const info = parseSessionInfo(yamlRace);
{
  check('category read', info.category === 'SportsCar', info.category);
  check('corners per lap read', info.trackNumTurns === 12, info.trackNumTurns);
  check('sim mode read', info.simMode === 'full', info.simMode);
  const me = ourDriverRow(info);
  check('our row = the car at DriverCarIdx in a solo event', me && me.carIdx === OWN, me && me.carIdx);
  check('licence level and SR sub-level read', me && me.licLevel === 2 && me.licSubLevel === 276, me && `${me.licLevel}/${me.licSubLevel}`);
  const team = { ...info, teamRacing: true, driverUserId: 4242 };
  check('team event, teammate in our car: not us', ourDriverRow(team) === undefined);
  const teamMe = { ...team, drivers: info.drivers.map((d) => (d.carIdx === OWN ? { ...d, userId: 4242 } : d)) };
  check('team event, our user id in our car: us', ourDriverRow(teamMe) && ourDriverRow(teamMe).carIdx === OWN);
}

// ── 2. The results copy ─────────────────────────────────────────────────────
const tele = (over = {}) => ({
  sessionNum: 2, sessionTimeSec: lastRow.SessionTime, sessionState: 5, track: 'Winton', ourIncidents: 7, replay: false, ...over,
});
{
  const s = buildRaceSnapshot(info, tele({ ourIrDeltaEst: -12 }), null, lastRow._t);
  check('copy: our ratings going in', s.ours && s.ours.iRating === 518 && s.ours.licString === 'R 2.76', JSON.stringify(s.ours));
  check('copy: SR sub-level kept', s.ours.licSubLevel === 276 && s.ours.licLevel === 2);
  check('copy: projected change kept', s.ours.iRatingDeltaEst === -12);
  const next = buildRaceSnapshot(info, tele({ ourIrDeltaEst: NaN }), s, lastRow._t + 1000);
  check('copy: projection carried when a frame has none', next.ours.iRatingDeltaEst === -12);
  check('copy: category / corners carried', s.category === 'SportsCar' && s.trackNumTurns === 12);
  check('copy: each car has its iRating and class', s.cars.every((c) => c.classId === 4108) && s.cars.filter((c) => c.iRating > 0).length >= 9);
}

// ── 3. End to end on the recorded race ──────────────────────────────────────
function frameOf(o) {
  return {
    tick: o._tick,
    has: (n) => o[n] !== undefined,
    count: (n) => (Array.isArray(o[n]) ? o[n].length : o[n] === undefined ? 0 : 1),
    num: (n, i = 0) => {
      let v = o[n];
      if (Array.isArray(v)) v = v[i];
      return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN;
    },
    bool(n, i) {
      const v = this.num(n, i);
      return Number.isFinite(v) && v !== 0;
    },
  };
}

/** The same session info as a later session: a new subsession, our rating moved. */
function nextSessionYaml(ir, sub, lic) {
  let y = yamlRace.replace(/SubSessionID: 1\b/, `SubSessionID: ${sub}`);
  const at = y.indexOf(' - CarIdx: 9\n');
  const end = y.indexOf('DivisionID', at);
  const block = y
    .slice(at, end)
    .replace(/IRating: \d+/, `IRating: ${ir}`)
    .replace(/LicSubLevel: \d+/, `LicSubLevel: ${lic.sl}`)
    .replace(/LicString: .*/, `LicString: ${lic.text}`);
  return y.slice(0, at) + block + y.slice(end);
}

async function endToEnd(tmp) {
  const racesDir = path.join(tmp, 'races');
  const statsDir = path.join(tmp, 'stats');
  let yaml = yamlRace;
  let rev = 1;
  let row = lastRow;
  const source = {
    open: () => true, close() {}, isOpen: () => true, connected: () => true,
    read: () => frameOf(row), sessionInfoUpdate: () => rev,
    readSessionInfo: () => Buffer.from(yaml, 'latin1'),
  };
  const p = new IRacingProvider({ verbose: false }, { source, lapSink: null, raceResultsDir: racesDir, statsDir });
  p.start();
  p.poll(lastRow._t, 100);
  // The next session, an hour later: the race is official, our rating moved.
  yaml = nextSessionYaml(547, 2, { sl: 289, text: 'R 2.89' });
  rev = 2;
  row = { ...lastRow, SessionNum: 0, SessionState: 4 };
  p.poll(lastRow._t + 3_600_000, 100);
  await p.raceResults.flush();
  await p.ratingLog.flush();
  p.stop();
  const log = fs.readFileSync(path.join(statsDir, st.RATINGS_FILE), 'utf8').trim().split('\n');
  check('e2e: one ratings line per session joined', log.length === 2, log.length);
  const stats = st.loadIrStats({ racesDir, statsDir });
  check('e2e: one category', stats.categories.length === 1 && stats.categories[0].label === 'Sports Car');
  const r = stats.races[0];
  check('e2e: the recorded race is listed', stats.races.length === 1 && !!r);
  check('e2e: iR change confirmed by the next session', r && r.irConfirmed && r.irDelta === 29 && r.irAfter === 547, r && JSON.stringify([r.irDelta, r.irAfter]));
  check('e2e: SR change confirmed', r && r.srDelta === 0.13, r && r.srDelta);
  check('e2e: finish place and field size', r && r.finish !== null && r.fieldSize === 10, r && `${r.finish}/${r.fieldSize}`);
  check('e2e: incidents from telemetry, per corner', r && r.incidents === 7 && r.incPerCorner > 0, r && `${r.incidents} ${r.incPerCorner}`);
  check('e2e: SOF of our class', r && r.sof > 400 && r.sof < 1000, r && r.sof);
  check('e2e: current rating is the newest', stats.categories[0].current.ir === 547 && stats.categories[0].current.lic === 'R 2.89');
  check('e2e: trend has both points', stats.categories[0].trend.length === 2);
}

// ── 4. The ratings log ──────────────────────────────────────────────────────
async function logChecks() {
  const lines = [];
  const io = { mkdir: async () => undefined, appendFile: async (_f, t) => { lines.push(t); } };
  const log = new st.IrRatingLog('X:/nowhere', io);
  log.update(info, false, 1);
  log.update(info, false, 2); // same object
  log.update({ ...info }, false, 3); // a re-parse, same values
  await log.flush();
  check('log: once per session and value', lines.length === 1, lines.length);
  log.update({ ...info, subSessionId: 99 }, false, 4);
  await log.flush();
  check('log: a new session writes', lines.length === 2);
  log.update({ ...info, subSessionId: 100, simMode: 'replay' }, false, 5);
  log.update({ ...info, subSessionId: 101 }, true, 6);
  log.update({ ...info, subSessionId: 102, drivers: info.drivers.map((d) => ({ ...d, isSpectator: d.carIdx === OWN })) }, false, 7);
  log.update({ ...info, subSessionId: 103, category: undefined }, false, 8);
  await log.flush();
  check('log: replay file, replay flag, spectator, no category: nothing', lines.length === 2, lines.length);
  const o = JSON.parse(lines[0]);
  check('log: the line', o.cat === 'SportsCar' && o.ir === 518 && o.sl === 276 && o.sub === 1, lines[0]);
  const none = new st.IrRatingLog(null, io);
  none.update({ ...info, subSessionId: 7 }, false, 9);
  await none.flush();
  check('log: no folder writes nothing', lines.length === 2);
  check('parse: torn and foreign lines skipped', st.parseRatingLog(`${lines[0]}{"at":1,"cat"\nnot json\n{"x":1}\n`).length === 1);
}

// ── 5. buildIrStats ─────────────────────────────────────────────────────────
function snap(id, at, over = {}, me = {}) {
  const cars = [
    { carIdx: 1, car: 'GT3', carClass: 'GT3', position: 1, classPosition: 1, laps: 20, lapsLed: 20, incidents: null, status: 'Finished', classId: 1, iRating: 2000 },
    { carIdx: 2, car: 'GT3', carClass: 'GT3', position: 2, classPosition: 2, laps: 20, lapsLed: 0, incidents: null, status: 'Finished', classId: 1, iRating: 1000 },
    { carIdx: 0, car: 'GT3', carClass: 'GT3', position: 3, classPosition: 3, laps: 20, lapsLed: 0, incidents: null, status: 'Finished', classId: 1, iRating: 1500, ...me },
  ];
  return {
    v: 1, sim: 'iracing', id, subSessionId: Number(id.split('-')[1]), sessionNum: 2, track: 'Spa', trackLengthM: 7004,
    sessionStartMs: at, updatedAt: at + 1_800_000, official: true, teamRacing: false, ownCarIdx: 0, incidentLimit: 17,
    ourIncidents: 4, resultsOfficial: true, checkered: true, multiclass: false, scheduledLaps: 0, scheduledSec: 1800,
    cars, category: 'SportsCar', trackNumTurns: 20,
    ours: { userId: 5, iRating: 1500, licString: 'D 2.36', licLevel: 7, licSubLevel: 236, iRatingDeltaEst: -8 },
    ...over,
  };
}
const H = 3_600_000;
{
  const T = Date.UTC(2026, 11, 1);
  const A = snap('ir-11-2', T);
  const obsA = { at: T + 2 * H, sub: 12, cat: 'SportsCar', ir: 1523, lic: 'D 2.50', ll: 7, sl: 250 };
  const B = snap('ir-13-2', T + 24 * H, { ours: { userId: 5, iRating: 1523, licString: 'D 2.50', licLevel: 7, licSubLevel: 250, iRatingDeltaEst: 31 } }, { position: 1, classPosition: 1 });
  const U = snap('ir-14-2', T + 30 * H, { official: false, ours: { userId: 5, iRating: 1523, licString: 'D 2.50', licLevel: 7, licSubLevel: 250, iRatingDeltaEst: null } });
  const ovalObs = { at: T + 26 * H, sub: 20, cat: 'Oval', ir: 1350, lic: 'C 3.10', ll: 11, sl: 310 };
  const s = st.buildIrStats([A, B, U], [obsA, ovalObs]);
  const ra = s.races.find((r) => r.id === 'ir-11-2');
  const rb = s.races.find((r) => r.id === 'ir-13-2');
  const ru = s.races.find((r) => r.id === 'ir-14-2');
  check('stats: newest race first', s.races[0].id === 'ir-14-2');
  check('stats: confirmed iR change', ra.irConfirmed && ra.irDelta === 23, ra.irDelta);
  check('stats: confirmed SR change', ra.srDelta === 0.14, ra.srDelta);
  check('stats: no later session yet → the projection, not confirmed', !rb.irConfirmed && rb.irDelta === 31);
  check('stats: SR pending until confirmed', rb.srDelta === null && rb.licAfter === null);
  check('stats: an Oval session never confirms a Sports Car race', rb.irAfter === null);
  check('stats: unofficial race moves nothing', ru.irDelta === null && ru.srDelta === null);
  check('stats: SOF of the class', ra.sof === st.strengthOfField([2000, 1000, 1500]));
  check('stats: SOF of equals is that rating', st.strengthOfField([1500, 1500]) === 1500);
  check('stats: incidents per corner', ra.incPerCorner === 0.01, ra.incPerCorner);
  const sc = s.categories.find((c) => c.category === 'SportsCar');
  const ov = s.categories.find((c) => c.category === 'Oval');
  check('stats: categories kept apart', sc && ov && ov.races === 0 && ov.current.ir === 1350);
  check('stats: most recently seen category first', s.categories[0].category === 'SportsCar', s.categories.map((c) => c.category).join());
  check('stats: totals', sc.races === 3 && sc.wins === 1 && sc.podiums === 3 && sc.avgFinish === 2.3, JSON.stringify([sc.races, sc.wins, sc.podiums, sc.avgFinish]));
  check('stats: avg incidents and clean races', sc.avgIncidents === 4 && sc.cleanRaces === 0);
  check('stats: trend de-duplicated', sc.trend.length === 2 && sc.trend[1].ir === 1523, JSON.stringify(sc.trend.map((p) => p.ir)));
  check('stats: change over the period', sc.irChange === 23 && sc.srChange === 0.14);
  check('stats: current licence from the newest sighting', sc.current.lic === 'D 2.50', sc.current.lic);

  const promo = st.buildIrStats([A], [{ ...obsA, lic: 'C 3.02', ll: 9, sl: 302 }]).races[0];
  check('stats: promotion is a licence move, not an SR number', promo.licMove === 'up' && promo.srDelta === null);
  const noOurs = st.buildIrStats([{ ...A, ours: undefined }], []);
  check('stats: copies from before this change are skipped', noOurs.races.length === 0);
  check('licence parse', JSON.stringify(st.licenceOf('B 3.41', null)) === '{"letter":"B","sr":3.41}');
  check('licence: sub-level wins', st.licenceOf('B 3.41', 342).sr === 3.42);
  check('empty', st.buildIrStats([], []).categories.length === 0);

  // ── 6. The page ──────────────────────────────────────────────────────────
  const html = card.html(s, {});
  check('page: current iRating, big', html.includes('<span class="irs-hero__big">1,523</span>'));
  check('page: licence chip', html.includes('irs-lic irs-lic--big') && html.includes('>D 2.50<'));
  check('page: estimate marked with ~', html.includes('~+31'));
  check('page: SR pending', html.includes('>pending<'));
  check('page: confirmed change', html.includes('>+23<') && html.includes('>+0.14<'));
  check('page: negative uses a real minus', card.html(st.buildIrStats([A], [{ ...obsA, ir: 1490 }]), {}).includes('>−10<'));
  check('page: unofficial tagged', html.includes('unofficial'));
  check('page: category switch with two categories', html.includes('data-ircat="Oval"'));
  check('page: the last race card', html.includes('Last race ·'));
  check('page: race table, every race of the category', html.includes('<table class="irs-table">') && html.includes('3 recorded'));
  check('page: two trend charts', (html.match(/<svg class="irs-chart__svg"/g) || []).length === 2);
  check('page: oval selected shows its empty note', card.html(s, { cat: 'Oval' }).includes('No Oval races recorded yet'));
  check('page: empty state explains itself', card.html({ categories: [], races: [] }).includes('confirmed the next time you join'));
  check('page: escapes', !card.html(st.buildIrStats([{ ...A, track: '<b>x</b>' }], [])).includes('<b>x</b>'));
  check('chart: one reading is a sentence, not a line', !card.chart([{ v: 1, at: 1 }]).includes('<svg'));
}

// ── Wiring ──────────────────────────────────────────────────────────────────
{
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const main = read('electron/main.js');
  const pre = read('electron/preload.js');
  const html = read('electron/control-panel/index.html');
  const rp = read('electron/control-panel/review-panel.js');
  check('wiring: main answers review:irStats', /ipcMain\.handle\('review:irStats'/.test(main));
  check('wiring: preload bridges it', /reviewIrStats: \(\) => ipcRenderer\.invoke\('review:irStats'\)/.test(pre));
  const cp = read('electron/control-panel/control-panel.js');
  const cat = require('../electron/control-panel/feature-catalog.js');
  check('wiring: a Stats tab on the rail, iRacing only', /<button class="tab" type="button" data-tab="stats" data-sims="iracing">/.test(html));
  check('wiring: its view, iRacing only, with the page mount', /<section class="view" data-view="stats" data-sims="iracing">[\s\S]{0,1200}id="irs-page"/.test(html));
  check('wiring: its icon exists', /'chart-line':/.test(read('electron/control-panel/icons.js')) && html.includes('#i-chart-line'));
  check('wiring: stylesheet + script loaded', html.includes('href="stats-panel.css"') && html.includes('<script src="stats-panel.js"></script>'));
  check('wiring: the router shows/hides it', /if \(target === 'stats'\) window\.apexStats\?\.shown\(\);\s*else window\.apexStats\?\.hidden\(\);/.test(cp));
  check('wiring: catalog knows the tab, beta-gated like iRacing', (cat.TABS.find((t) => t.id === 'stats') || {}).gated === 'beta');
  check('wiring: a panel reopened on Stats still reads (load-time catch-up)', /querySelector\('\.view\[data-view="stats"\]'\)[\s\S]{0,120}api\.shown\(\)/.test(read('electron/control-panel/stats-panel.js')));
  check('wiring: Review is left as it was (no ratings card)', !/irstats|IRSTATS|irStats/.test(rp) && !html.includes('rv-irstats'));
  check('wiring: provider keeps the ratings log', /this\.ratingLog\.update\(/.test(read('src/telemetry/iracing/iracingProvider.ts')));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-irstats-'));
  try {
    await endToEnd(tmp);
    await logChecks();
  } finally {
    if (!process.env.KEEP) fs.rmSync(tmp, { recursive: true, force: true }); else console.log(tmp);
  }
  console.log(`iracing-stats: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
