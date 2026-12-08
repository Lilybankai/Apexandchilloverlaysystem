/**
 * test-r3e-racelog.js — Review ▸ Race log for RaceRoom.
 * -----------------------------------------------------------------------------
 * RaceRoom writes a results file (JSON, despite `.txt`) for every race, and
 * publishes ranked races on game.raceroom.com. telemetry/r3e/r3eRaceLog.ts
 * joins the two (plus offline session reports and the live recorder) into the
 * iRacing-shaped race log the Review renderer draws. Checked here on
 * ANONYMISED copies of two real ranked races (scripts/fixtures/r3e-racelog:
 * drivers renamed "Driver N", user ids remapped, race hashes replaced) and the
 * file the game writes as a race STARTS (everyone on 0 laps):
 *
 *   1. The results file: parsing, the shifted lap clock (lap k ends at
 *      laps[k+2].startEtMs), invalid laps (−1) still timed, the green flag.
 *   2. Our id: from the files alone, from a session report, injected.
 *   3. Local-only build: classification (ghost dropped, AI kept), statuses
 *      (Running for cars still out when the file was written), our timeline,
 *      places counted from everyone's lap ends.
 *   4. With the web result: grid, per-lap places, DQ / Disconnected, rating
 *      and reputation before / change / after, incident points.
 *   5. Matching a file to the career page: layout + finish within 10 min.
 *   6. IO: list (cache-only, background prefetch), links + disk cache,
 *      offline backoff, load, the start-of-race file, an offline AI race with
 *      its session report, a live recording folded in, LMU's list never
 *      showing a RaceRoom recording.
 *   6b. A start-of-race file the game never rewrote (Carl's ranked Imola race,
 *      2026-12-08, fixture FxHshC): matched FORWARD to the race finishing
 *      after it (not when another of our files starts in between — a looping
 *      server's next race), a mid-race career list not counted as covering,
 *      and the whole race built from RaceRoom's result (P15 from P5).
 *   7. The wiring: main routes r3e, the renderer draws RaceRoom's cards.
 *
 * Run: npm run test:r3e-racelog   (needs `npm run build` first)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = (p) => require(path.join(__dirname, '..', 'dist', 'telemetry', p));
const R = dist('r3e/r3eRaceLog.js');
const W = dist('r3e/r3eRaceWeb.js');
const D = dist('r3e/racelogData.js');
const { listRaceLogs } = dist('raceLog.js');
const { finalLapWords } = dist('raceLogRecorder.js');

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

const FIX = path.join(__dirname, 'fixtures', 'r3e-racelog');
const manifest = JSON.parse(fs.readFileSync(path.join(FIX, 'manifest.json'), 'utf8'));
const SIL = '2026_12_02_14_11_05_Race1'; // Silverstone National, 26 cars, ranked
const MAN = '2026_11_22_21_26_28_Race1'; // Mantorp Long, 11 cars, ranked
const START = '2026_12_08_10_11_17_Race1'; // the file as written at the start
const OWN = 1000001;
const readFix = (...p) => fs.readFileSync(path.join(FIX, ...p), 'utf8');
const sil = R.parseResultsText(readFix('Results', `${SIL}.txt`));
const man = R.parseResultsText(readFix('Results', `${MAN}.txt`));
const silWritten = manifest.files[`${SIL}.txt`].mtimeMs;
const manWritten = manifest.files[`${MAN}.txt`].mtimeMs;
const tables = D.compactR3eData(JSON.parse(readFix('r3e-data.json')));
const names = D.namesFrom(tables);
const webSil = W.parseWebRace(JSON.parse(readFix('web', 'FxHshA.json')));
const webMan = W.parseWebRace(JSON.parse(readFix('web', 'FxHshB.json')));
const drv = (file, name) => file.drivers.find((d) => d.name === name);
const winner = (file) => file.drivers.find((d) => d.place === 1);

/* ---------------------------------------------------------------------- */
console.log('1. the results file');
{
  check('parses', !!sil && sil.drivers.length === 26 && sil.layoutId === 12389 && sil.trackLengthCm === 263293);
  check('garbage is null', R.parseResultsText('not json') === null && R.parseResultsText('{"x":1}') === null);
  check('a BOM is fine', !!R.parseResultsText(`\uFEFF${readFix('Results', `${MAN}.txt`)}`));
  check('the green flag is laps[1].startEtMs', R.greenEtMs(sil) === 60498, R.greenEtMs(sil));
  check('Mantorp green', R.greenEtMs(man) === 38373, R.greenEtMs(man));
  const w = winner(sil);
  const ends = R.lapEnds(w, 60498);
  check('winner: 16 lap ends', ends.length === 16 && ends.every((e) => typeof e === 'number'));
  check('winner: last lap ends at raceTimeMs', ends[15] === w.raceTimeMs);
  check('winner: lap 14 ends at laps[15].startEtMs − green', ends[13] === w.laps[15].startEtMs - 60498);
  check('winner: lap 1 = its own lap time', ends[0] === w.laps[0].lapTimeMs, `${ends[0]} vs ${w.laps[0].lapTimeMs}`);
  const me = sil.drivers.find((d) => d.userId === OWN);
  const mine = R.lapEnds(me, 60498);
  check('an invalid lap (−1) still has an end', me.laps[4].lapTimeMs === -1 && typeof mine[4] === 'number');
  check('its time is the gap between ends (1:00.660)', mine[4] - mine[3] === 60660, mine[4] - mine[3]);
  check('the file\'s local time parses', R.parseLocalTime('2026/12/02 14:16:07') === new Date(2026, 11, 2, 14, 16, 7).getTime());
  check('the name\'s stamp parses', R.stampOfName(`${SIL}`) === new Date(2026, 11, 2, 14, 11, 5).getTime());
  check('race file names', R.RACE_FILE.test(`${SIL}.txt`) && !R.RACE_FILE.test('2026_12_08_09_30_23_Qualify.txt'));
}

/* ---------------------------------------------------------------------- */
console.log('2. whose car');
{
  check('our id from the files alone', R.ownUserIdFromFiles([sil, man]) === OWN);
  check('one multi-human file cannot tell', R.ownUserIdFromFiles([sil]) === null);
  const solo = { ...man, drivers: man.drivers.map((d) => (d.userId === OWN ? d : { ...d, userId: 0 })) };
  check('a file with one human names it', R.ownUserIdFromFiles([solo]) === OWN);
}

/* ---------------------------------------------------------------------- */
console.log('3. local only (no web)');
{
  const log = R.buildR3eRaceLog({ id: SIL, file: sil, writtenAtMs: silWritten, ownUserId: OWN, names });
  check('sim r3e, matchedBy r3e', log.sim === 'r3e' && log.matchedBy === 'r3e' && !log.provisional);
  check('our slot is our user id', log.slot === OWN);
  check('track name from r3e-data', log.track === 'Silverstone Circuit - 2001 (National)', log.track);
  check('car, class, number', log.vehicle === 'Volvo S40 Super Touring' && log.carClass === 'Super Touring' && log.carNumber === '4');
  check('finished P18 of 26', log.finishPosition === 18 && log.finishStatus === 'Finished' && log.laps === 16);
  check('track length in metres', Math.abs(log.trackLength - 2632.93) < 0.01);
  check('no grid without the web', log.gridPosition === null);
  check('classification: 26 rows, sorted', log.classification.length === 26 && log.classification[0].position === 1);
  check('exactly one row is ours', log.classification.filter((r) => r.ours).length === 1);
  const lead = log.classification[0];
  check('leader: total time, no gap', lead.totalMs === winner(sil).raceTimeMs && lead.gapMs === null);
  const p2 = log.classification[1];
  check('P2 gap to the winner', p2.gapMs === 950466 - 947563, p2.gapMs);
  const lapped = log.classification.find((r) => r.position === 21);
  check('a lapped finisher: +1 lap, no gap', lapped.lapsDown === 1 && lapped.gapMs === null && lapped.status === 'Finished');
  check('no rating without the web', log.classification.every((r) => r.ratingChange === null) && !log.ranked);
  const ev = log.events;
  check('starts with the green flag, ends with the finish', ev[0].kind === 'start' && ev[ev.length - 1].kind === 'finish');
  check('16 lap lines', ev.filter((e) => e.kind === 'lap').length === 16);
  check('4 invalid laps as limits lines', ev.filter((e) => e.kind === 'limits').length === 4);
  const l5 = ev.find((e) => e.kind === 'lap' && e.lap === 5);
  check('lap 5: invalid, timed 1:00.660', l5.detail.invalid && l5.detail.lapMs === 60660 && /1:00\.660\s+invalid/.test(l5.text), l5.text);
  const l4 = ev.find((e) => e.kind === 'lap' && e.lap === 4);
  check('lap 4: a personal best', l4.detail.personalBest === true);
  check('et is the session clock (green + race time)', Math.abs(ev[ev.length - 1].et - (60.498 + 992.922)) < 0.01);
  check('raceS from the green', ev[ev.length - 1].raceS === 992.9);
  check('finish wording', /^Chequered flag\. Finished P18, 16 laps$/.test(ev[ev.length - 1].text));
  check('places counted at the line without the web', ev.some((e) => e.kind === 'position'));
  const sum = R.r3eSummaryOf(log, silWritten);
  check('summary: sim, limits, endedAt', sum.sim === 'r3e' && sum.limits === 4 && sum.endedAt === Math.round(silWritten / 1000));

  // Mantorp: the game wrote the file as WE finished; two cars were still out.
  const m = R.buildR3eRaceLog({ id: MAN, file: man, writtenAtMs: manWritten, ownUserId: OWN, names });
  const p4 = m.classification.find((r) => r.position === 4);
  const p6 = m.classification.find((r) => r.position === 6);
  check('a car ahead of a finisher without a time is Running', p4.status === 'Running' && p6.status === 'Finished', `${p4.status} ${p6.status}`);
  check('Mantorp: P2', m.finishPosition === 2 && m.carClass === 'Alpine A110 Cup');

  // A ghost (Leaderboard Challenge) is never a car; AI rows stay.
  const ghosted = { ...man, drivers: [...man.drivers, { ...drv(man, 'Driver 1'), userId: -1, place: 12 }] };
  const g = R.buildR3eRaceLog({ id: MAN, file: ghosted, writtenAtMs: manWritten, ownUserId: OWN, names });
  check('the ghost row is dropped', g.classification.length === 11);
  const ai = { ...man, drivers: man.drivers.map((d) => (d.userId === OWN ? d : { ...d, userId: 0 })) };
  const a = R.buildR3eRaceLog({ id: MAN, file: ai, writtenAtMs: manWritten, ownUserId: OWN, names });
  check('AI rows are listed and never ours', a.classification.length === 11 && a.classification.filter((r) => r.ours).length === 1);
  const none = R.buildR3eRaceLog({ id: SIL, file: sil, writtenAtMs: silWritten, ownUserId: 4242, names });
  check('not in the file: slot null, no events, still a classification', none.slot === null && none.events.length === 0 && none.classification.length === 26);
  const nameless = R.buildR3eRaceLog({ id: SIL, file: sil, writtenAtMs: silWritten, ownUserId: OWN, names: D.namesFrom(null) });
  check('no r3e-data: ids, not a crash', nameless.track === 'Layout 12389' && nameless.vehicle === '');
}

/* ---------------------------------------------------------------------- */
console.log('4. with the web result (ranked)');
{
  check('web result parses', !!webSil && webSil.drivers.length === 26 && webSil.raceHash === 'FxHshA');
  const log = R.buildR3eRaceLog({ id: SIL, file: sil, writtenAtMs: silWritten, ownUserId: OWN, names, web: webSil });
  check('grid from RaceRoom: P21', log.gridPosition === 21, log.gridPosition);
  const rk = log.ranked;
  check('ranked: rating 1530.287 +9.216 → 1539.503', rk && rk.ratingBefore === 1530.287 && rk.ratingChange === 9.216 && rk.ratingAfter === 1539.503);
  check('ranked: reputation +4.447', rk && rk.reputationChange === 4.447 && rk.reputationAfter === 78.641);
  check('ranked: 4 incident points, all invalid laps', rk && rk.incidentPoints === 4 && rk.incidents.length === 1 && rk.incidents[0].type === 'InvalidLap');
  check('incidents tile data', log.incidents.points === 4 && log.incidents.fieldPublished === true);
  const start = log.events[0];
  check('green flag at the grid slot', start.detail.position === 21 && /Started P21/.test(start.text));
  const pos = log.events.filter((e) => e.kind === 'position');
  check('per-lap places from RaceRoom (P21 → P19 → P20 → P18)', pos.map((e) => e.detail.position).join(',') === '19,20,18', pos.map((e) => e.detail.position).join(','));
  check('gained 2 on lap 1', pos[0].lap === 1 && pos[0].detail.gained === 2 && /^Gained 2 places, now P19$/.test(pos[0].text));
  const rows = log.classification;
  const byPos = (p) => rows.find((r) => r.position === p);
  check('every row has its rating change', rows.every((r) => typeof r.ratingChange === 'number'));
  check('the field\'s incident points', byPos(26).incidents === 34 && byPos(1).incidents === 0);
  check('P25 / P26 (14 laps, behind a 0-lap car, unserved penalty): DQ', byPos(25).status === 'DQ' && byPos(26).status === 'DQ');
  check('P23 / P24 disconnected', byPos(23).status === 'Disconnected' && byPos(24).status === 'Disconnected');
  const m = R.buildR3eRaceLog({ id: MAN, file: man, writtenAtMs: manWritten, ownUserId: OWN, names, web: webMan });
  const p8 = m.classification.find((r) => r.position === 8);
  check('an unserved penalty in lap order is a retirement, not a DQ', p8.status === 'DNF', p8.status);
  check('Mantorp: first ranked race, rating 1500 → +30.287', m.ranked.ratingBefore === 1500 && m.ranked.ratingChange === 30.287);
  check('Mantorp: Vehicle contact counted', m.ranked.incidents.some((i) => i.type === 'Vehicle' && i.points === 4));
  const sum = R.r3eSummaryOf(log, silWritten);
  check('summary carries the swing', sum.ratingChange === 9.216 && sum.reputationChange === 4.447 && sum.incidentPoints === 4);
}

/* ---------------------------------------------------------------------- */
console.log('5. matching a file to its web result');
{
  const career = W.parseCareer(JSON.parse(readFix('web', 'career.json')));
  check('career parses', career.length === 2 && career.every((e) => /^FxHsh[AB]$/.test(e.raceHash)));
  const silS = Math.round(silWritten / 1000);
  const manS = Math.round(manWritten / 1000);
  check('Silverstone → FxHshA', W.matchCareerEntry({ layoutId: 12389, writtenAtS: silS }, career)?.raceHash === 'FxHshA');
  check('Mantorp (file 40 s before RaceRoom closed it) → FxHshB', W.matchCareerEntry({ layoutId: 6010, writtenAtS: manS }, career)?.raceHash === 'FxHshB');
  check('wrong layout: none', W.matchCareerEntry({ layoutId: 1850, writtenAtS: silS }, career) === null);
  check('11 minutes off: none', W.matchCareerEntry({ layoutId: 12389, writtenAtS: silS + 660 }, career) === null);
  check('9 minutes off: still it', W.matchCareerEntry({ layoutId: 12389, writtenAtS: silS - 540 }, career)?.raceHash === 'FxHshA');
  check('garbage career: []', W.parseCareer({}).length === 0 && W.parseCareer(null).length === 0);
  check('garbage result: null', W.parseWebRace({}) === null);
}

/* ---------------------------------------------------------------------- */
async function io() {
  console.log('6. IO');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-r3e-racelog-'));
  const userRoot = path.join(tmp, 'RaceRoom Racing Experience');
  const results = path.join(userRoot, 'UserData', 'Log', 'Results');
  const reportsDir = path.join(userRoot, 'UserData', 'Player1', 'SessionReports');
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(results, { recursive: true });
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  for (const [n, m] of Object.entries(manifest.files)) {
    fs.copyFileSync(path.join(FIX, 'Results', n), path.join(results, n));
    fs.utimesSync(path.join(results, n), m.mtimeMs / 1000, m.mtimeMs / 1000);
  }
  // A ranked "qualifying" report (Leaderboard Challenge): it names the player.
  fs.writeFileSync(
    path.join(reportsDir, 'aaaa000000000001.json'),
    JSON.stringify({ schemaVersion: 1, createdAt: 1796219000, sessionType: 'qualify', track: { layoutId: 12389 }, drivers: [{ name: 'D. 1', userId: OWN, isPlayer: true }] }),
  );

  const calls = [];
  const serve = async (url) => {
    calls.push(url);
    if (/\/users\/1000001\/career\?json$/.test(url)) return JSON.parse(readFix('web', 'career.json'));
    const m = /\/multiplayer\/results\/(\w+)$/.exec(url);
    if (m && fs.existsSync(path.join(FIX, 'web', `${m[1]}.json`))) return JSON.parse(readFix('web', `${m[1]}.json`));
    throw Object.assign(new Error('HTTP 404'), { status: 404 });
  };
  const web = new W.R3eRaceWeb({ dir: path.join(stateDir, 'r3e'), fetchJson: serve, spacingMs: 0 });
  const now = Date.parse('2026-12-03T12:00:00Z');
  const opts = { userRoot, stateDir, names: tables, web, now };

  const own = await R.resolveOwnUserId({ ownUserId: null }, [], [R.parseSessionReport(JSON.parse(fs.readFileSync(path.join(reportsDir, 'aaaa000000000001.json'), 'utf8')))]);
  check('our id from the session report', own === OWN);
  check('an injected id wins', (await R.resolveOwnUserId({ ownUserId: 77 }, [], [])) === 77);

  const first = await R.listR3eRaceLogs(opts);
  check('list: both races, newest first', first.length === 2 && first[0].id === SIL && first[1].id === MAN, first.map((r) => r.id).join());
  check('list: no network on the list itself', first.every((r) => r.ratingChange === null));
  await R.waitForPrefetch();
  check('prefetch: career once, each result once', calls.length === 3 && calls.filter((u) => /career/.test(u)).length === 1, calls.join(' '));
  check('results cached on disk', fs.existsSync(path.join(stateDir, 'r3e', 'web', 'FxHshA.json')) && fs.existsSync(path.join(stateDir, 'r3e', 'web', 'FxHshB.json')));
  const links = JSON.parse(fs.readFileSync(path.join(stateDir, 'r3e', 'links.json'), 'utf8'));
  check('links remembered', links[SIL] === 'FxHshA' && links[MAN] === 'FxHshB');
  const second = await R.listR3eRaceLogs(opts);
  check('list again: the swing is there', second[0].ratingChange === 9.216 && second[1].ratingChange === 30.287);
  check('list again: no new requests', calls.length === 3);

  // A fresh app run, network off: the disk cache is enough.
  const offlineWeb = new W.R3eRaceWeb({ dir: path.join(stateDir, 'r3e'), fetchJson: null });
  const cached = await R.loadR3eRaceLog(SIL, { ...opts, web: offlineWeb });
  check('load from the disk cache with no network', cached && cached.ranked && cached.ranked.ratingChange === 9.216 && cached.gridPosition === 21);
  check('load: bad ids are null', (await R.loadR3eRaceLog('../../x', opts)) === null && (await R.loadR3eRaceLog('', opts)) === null);

  // Offline: one failure, then a backoff (not a timeout per race).
  const state2 = path.join(tmp, 'state2');
  let tries = 0;
  const down = new W.R3eRaceWeb({ dir: path.join(state2, 'r3e'), fetchJson: async () => { tries++; throw new Error('fetch failed'); }, spacingMs: 0 });
  const o1 = await R.loadR3eRaceLog(SIL, { ...opts, stateDir: state2, web: down });
  const o2 = await R.loadR3eRaceLog(MAN, { ...opts, stateDir: state2, web: down });
  check('offline: still a log, without the ranked block', o1 && !o1.ranked && o1.finishPosition === 18 && o2 && !o2.ranked);
  check('offline: one attempt, then backoff', tries === 1 && down.online === false, tries);
  // A slow site: load gives up waiting and answers locally.
  const slow = new W.R3eRaceWeb({ dir: path.join(tmp, 'state3', 'r3e'), fetchJson: () => new Promise(() => {}), spacingMs: 0 });
  const t0 = Date.now();
  const s = await R.loadR3eRaceLog(SIL, { ...opts, stateDir: path.join(tmp, 'state3'), web: slow, webWaitMs: 150 });
  check('a hung site: load answers after webWaitMs', s && !s.ranked && Date.now() - t0 < 2000);

  // The file as written at the start, and a career list with nothing on its
  // layout (the list from before that race): Running, 0 laps, said honestly.
  const startRoot = path.join(tmp, 'start');
  const startRes = path.join(startRoot, 'UserData', 'Log', 'Results');
  fs.mkdirSync(startRes, { recursive: true });
  fs.copyFileSync(path.join(FIX, 'inprogress', 'Results', `${START}.txt`), path.join(startRes, `${START}.txt`));
  const startWritten = manifest.inprogress[`${START}.txt`].mtimeMs;
  fs.utimesSync(path.join(startRes, `${START}.txt`), startWritten / 1000, startWritten / 1000);
  const before = calls.length;
  const st = await R.loadR3eRaceLog(START, { ...opts, userRoot: startRoot, ownUserId: OWN });
  check('start file, no result: Running, 0 laps', st && st.finishStatus === 'Running' && st.laps === 0 && !st.ranked, st && st.finishStatus);
  check('start file, no result: says so', st && /never updated it/.test(st.events[st.events.length - 1].text));
  check('start file, no result: no race fetched', !calls.slice(before).some((u) => /multiplayer\/results/.test(u)));

  await startFileFromWeb(tmp, startWritten);

  // An offline AI race with its session report.
  const aiRoot = path.join(tmp, 'ai');
  const aiRes = path.join(aiRoot, 'UserData', 'Log', 'Results');
  const aiRep = path.join(aiRoot, 'UserData', 'Player1', 'SessionReports');
  fs.mkdirSync(aiRes, { recursive: true });
  fs.mkdirSync(aiRep, { recursive: true });
  const aiFile = JSON.parse(readFix('Results', `${MAN}.txt`));
  for (const d of aiFile.drivers) if (d.userId !== OWN) d.userId = 0;
  const me = aiFile.drivers.find((d) => d.userId === OWN);
  me.raceTimeMs = -1; // we retired
  fs.writeFileSync(path.join(aiRes, `${MAN}.txt`), JSON.stringify(aiFile));
  fs.utimesSync(path.join(aiRes, `${MAN}.txt`), manWritten / 1000, manWritten / 1000);
  fs.writeFileSync(
    path.join(aiRep, 'bbbb000000000002.json'),
    JSON.stringify({
      schemaVersion: 1,
      createdAt: Math.round(manWritten / 1000) + 20,
      sessionType: 'race',
      track: { layoutId: 6010 },
      drivers: [
        { name: 'C. One', userId: OWN, isPlayer: true, startPosition: 5, finishStatus: 'DNF', numPitStops: 1, penaltyTimeMs: 5000 },
        { name: aiFile.drivers.find((d) => d.place === 1).name, userId: 0, isPlayer: false, startPosition: 2, finishStatus: 'FINISHED' },
      ],
    }),
  );
  const before2 = calls.length;
  const ai = await R.loadR3eRaceLog(MAN, { ...opts, userRoot: aiRoot });
  check('AI race: our id from its report', ai && ai.slot === OWN);
  check('AI race: grid and status from the report', ai && ai.gridPosition === 5 && ai.finishStatus === 'DNF', ai && `${ai.gridPosition} ${ai.finishStatus}`);
  check('AI race: an AI row\'s grid by name', ai && ai.classification[0].gridPosition === 2);
  check('AI race: a time penalty in words', ai && ai.classification.find((r) => r.ours).penalty === '+5 s');
  check('AI race: nobody asked RaceRoom', calls.length === before2);

  // A live recording of the Silverstone race: its pit stop and flag join the log.
  const silStart = R.parseLocalTime(sil.time);
  const key = `Silverstone|race|${Math.round(silStart / 1000)}`;
  const at = (et) => silStart + et * 1000;
  const lines = [
    { t: 'header', v: 1, key, track: 'Silverstone', sessionType: 'race', source: 'r3e', sessionStartMs: silStart, firstAt: at(20), firstEt: 20, firstPhase: 'formation', slot: 7, multiclass: false },
    { t: 'event', key, at: at(60.5), et: 60.5, lap: 0, kind: 'start', text: 'Green flag' },
    { t: 'event', key, at: at(360.5), et: 360.5, lap: 5, kind: 'flag', text: 'Yellow flag in S2' },
    { t: 'event', key, at: at(620.5), et: 620.5, lap: 9, kind: 'pit', text: 'Pit stop' },
    { t: 'event', key, at: at(330), et: 330, lap: 5, kind: 'limits', text: 'Track limits: 1 of 0 points', detail: { warningPoints: 1 } },
    { t: 'event', key, at: at(400), et: 400, lap: 6, kind: 'lap', text: 'Lap 6  1:04.609' },
  ];
  fs.writeFileSync(path.join(stateDir, 'live-2026-12-02.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const withLive = await R.loadR3eRaceLog(SIL, opts);
  const pit = withLive && withLive.events.find((e) => e.kind === 'pit');
  check('live: the pit stop joins, on the race clock', pit && pit.source === 'live' && pit.raceS === 560 && pit.lap === 9, pit && pit.raceS);
  check('live: the flag joins', withLive && withLive.events.some((e) => e.kind === 'flag' && e.source === 'live'));
  check('live: its laps and limits do not (the file\'s stand)', withLive && !withLive.events.some((e) => e.source === 'live' && (e.kind === 'lap' || e.kind === 'limits')));
  check('live: events in race order', withLive && withLive.events.every((e, i, a) => i === 0 || e.kind === 'finish' || a[i - 1].kind === 'start' || a[i - 1].et <= e.et));
  const list3 = await R.listR3eRaceLogs(opts);
  check('live: paired, not listed twice', list3.length === 2);
  // A recording with no file (the game crashed): listed provisional, loadable.
  const key2 = `Brands|race|${Math.round(silStart / 1000) + 7200}`;
  fs.appendFileSync(
    path.join(stateDir, 'live-2026-12-02.jsonl'),
    [
      { t: 'header', v: 1, key: key2, track: 'Brands', sessionType: 'race', source: 'r3e', sessionStartMs: silStart + 7.2e6, firstAt: silStart + 7.2e6, firstEt: 0, firstPhase: 'green', slot: 3, multiclass: false },
      { t: 'event', key: key2, at: silStart + 7.2e6 + 5000, et: 5, lap: 0, kind: 'start', text: 'Green flag' },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n',
  );
  const list4 = await R.listR3eRaceLogs(opts);
  const prov = list4.find((r) => r.provisional);
  check('live-only race: listed provisional', list4.length === 3 && prov && prov.id === `${R.LIVE_PREFIX}${key2}` && prov.sim === 'r3e');
  const pl = await R.loadR3eRaceLog(prov.id, opts);
  check('live-only race: loads', pl && pl.provisional && pl.sim === 'r3e');
  // LMU's own list never shows a RaceRoom recording.
  const lmu = listRaceLogs(null, { stateDir, now, laps: [] });
  check('LMU\'s race list ignores RaceRoom recordings', lmu.every((r) => !r.provisional || !/Silverstone|Brands/.test(r.track)), lmu.map((r) => r.track).join());

  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ---------------------------------------------------------------------- */
/**
 * 2026-12-08, Carl's ranked Imola race: the game wrote the file at the start
 * (10:17) and never rewrote it; RaceRoom closed the race at 10:34 (1096 s
 * later, far outside the ±600 s finish match). Finished P15 from P5.
 */
async function startFileFromWeb(tmp, startWritten) {
  console.log('6b. a start-of-race file filled in from RaceRoom\'s result');
  const file = R.parseResultsText(readFix('inprogress', 'Results', `${START}.txt`));
  const careerNow = W.parseCareer(JSON.parse(readFix('web', 'career-now.json')));
  const webC = W.parseWebRace(JSON.parse(readFix('web', 'FxHshC.json')));
  const startS = Math.round(R.parseLocalTime(file.time) / 1000);
  const C = careerNow.find((e) => e.raceHash === 'FxHshC');
  check('fixture: a start file (nobody on a lap)', R.isStartFile(file) && !R.isStartFile(sil));
  check('the finish is far outside the ±600 s match', C && C.finishedAt - Math.round(startWritten / 1000) > 600 &&
    W.matchCareerEntry({ layoutId: 1850, writtenAtS: Math.round(startWritten / 1000) }, careerNow) === null);
  check('start match: the race finishing after the file → FxHshC',
    W.matchStartFile({ layoutId: 1850, startS }, careerNow, [startS - 300])?.raceHash === 'FxHshC');
  // A later race on the same looping server, and a file of ours in between.
  const D = { raceHash: 'FxHshD', finishedAt: C.finishedAt + 1500, layoutId: 1850, startPosition: 3, finishPosition: 4, playersCount: 20 };
  const onlyD = [...careerNow.filter((e) => e !== C), D];
  const between = C.finishedAt + 300; // we joined the next race after leaving this one
  check('the next race on the server is NOT this file\'s when another file starts in between',
    W.matchStartFile({ layoutId: 1850, startS }, onlyD, [startS, between]) === null);
  check('…and without a file in between it would be (the rule is what rejects it)',
    W.matchStartFile({ layoutId: 1850, startS }, onlyD, [startS])?.raceHash === 'FxHshD');
  check('nearest finish after the file wins', W.matchStartFile({ layoutId: 1850, startS }, [D, C], [startS, between])?.raceHash === 'FxHshC');
  check('a finish before the file: no', W.matchStartFile({ layoutId: 1850, startS: C.finishedAt + 120 }, [C], []) === null);
  check('past the 3 h horizon: no', W.matchStartFile({ layoutId: 1850, startS: C.finishedAt - W.START_FILE_HORIZON_S - 10 }, [C], []) === null);
  check('another layout: no', W.matchStartFile({ layoutId: 12389, startS }, [C], []) === null);

  // The build: the race is the web's.
  const log = R.buildR3eRaceLog({ id: START, file, writtenAtMs: startWritten, ownUserId: OWN, names, web: webC });
  check('finished P15 from P5', log.finishPosition === 15 && log.gridPosition === 5 && log.finishStatus === 'Finished', `${log.finishPosition} ${log.gridPosition} ${log.finishStatus}`);
  check('8 laps, best lap from the valid ones', log.laps === 8 && log.bestLapMs > 100000);
  check('car and class from the local file', log.vehicle === 'Volvo S40 Super Touring' && log.carClass === 'Super Touring');
  check('ranked: rating −36.785, rep +0.595, 25 points', log.ranked && log.ranked.ratingChange === -36.785 &&
    log.ranked.reputationChange === 0.595 && log.ranked.incidentPoints === 25);
  const rows = log.classification;
  const byPos = (p) => rows.find((r) => r.position === p);
  check('22 rows, ours P15', rows.length === 22 && byPos(15).ours);
  check('winner: total time; ours: a gap', byPos(1).totalMs > 900000 && byPos(1).gapMs === null && byPos(15).gapMs > 0);
  check('our total = the sum of our published laps', byPos(15).totalMs === webC.drivers.find((d) => d.userId === OWN).laps.reduce((s, l) => s + l.time, 0));
  check('P18–P21 disconnected, P22 (unserved penalty, behind 1-lap cars) DQ',
    [18, 19, 20, 21].every((p) => byPos(p).status === 'Disconnected') && byPos(22).status === 'DQ');
  check('the field\'s rating changes', rows.every((r) => typeof r.ratingChange === 'number'));
  const ev = log.events;
  check('a lap line per published lap', ev.filter((e) => e.kind === 'lap').length === 8);
  check('places lap by lap from RaceRoom (the chart has real data)', ev.filter((e) => e.kind === 'position').length >= 1 && ev[0].detail.position === 5);
  check('finish line, not "no laps"', /^Chequered flag\. Finished P15, 8 laps$/.test(ev[ev.length - 1].text) && !ev.some((e) => /never updated/.test(e.text)));
  check('endedAt runs to the race\'s end, not the file\'s write', R.endedAtMs(log, startWritten) > startWritten + 10 * 60_000);

  // IO, against a fake site that serves the career as it was mid-race, then after.
  const root = path.join(tmp, 'start2');
  const res = path.join(root, 'UserData', 'Log', 'Results');
  fs.mkdirSync(res, { recursive: true });
  fs.copyFileSync(path.join(FIX, 'inprogress', 'Results', `${START}.txt`), path.join(res, `${START}.txt`));
  fs.utimesSync(path.join(res, `${START}.txt`), startWritten / 1000, startWritten / 1000);
  let clock = startWritten + 5 * 60_000; // mid-race, whenever the test runs
  let career = 'career.json'; // mid-race: the race is not listed yet
  const calls = [];
  const serve = async (url) => {
    calls.push(url);
    if (/career\?json$/.test(url)) return JSON.parse(readFix('web', career));
    const m = /\/multiplayer\/results\/(\w+)$/.exec(url);
    if (m && fs.existsSync(path.join(FIX, 'web', `${m[1]}.json`))) return JSON.parse(readFix('web', `${m[1]}.json`));
    throw Object.assign(new Error('HTTP 404'), { status: 404 });
  };
  const stateDir = path.join(tmp, 'state-start');
  const web = new W.R3eRaceWeb({ dir: path.join(stateDir, 'r3e'), fetchJson: serve, spacingMs: 0, now: () => clock });
  const o = { userRoot: root, stateDir, names: tables, web, ownUserId: OWN };
  const mid = await R.loadR3eRaceLog(START, o);
  check('mid-race career: not matched yet', mid && !mid.ranked && mid.finishStatus === 'Running');
  career = 'career-now.json';
  clock += 60_000;
  await R.loadR3eRaceLog(START, o);
  check('a minute later: the list is not re-asked', calls.filter((u) => /career/.test(u)).length === 1);
  clock += 3 * 60_000;
  const after = await R.loadR3eRaceLog(START, o);
  check('a mid-race list does not count as covering: re-asked, matched', after && after.ranked && after.ranked.raceHash === 'FxHshC' &&
    calls.filter((u) => /career/.test(u)).length === 2, calls.join(' '));
  const links = JSON.parse(fs.readFileSync(path.join(stateDir, 'r3e', 'links.json'), 'utf8'));
  check('the link is remembered', links[START] === 'FxHshC');
  const listed = await R.listR3eRaceLogs(o);
  check('the list shows it finished P15 with its swing', listed[0].id === START && listed[0].finishPosition === 15 && listed[0].ratingChange === -36.785);

  // Looping server: we left at the start and joined the next race, whose file
  // starts before the next race's finish. Its finish is not this file's.
  const root2 = path.join(tmp, 'start3');
  const res2 = path.join(root2, 'UserData', 'Log', 'Results');
  fs.mkdirSync(res2, { recursive: true });
  fs.copyFileSync(path.join(FIX, 'inprogress', 'Results', `${START}.txt`), path.join(res2, `${START}.txt`));
  fs.utimesSync(path.join(res2, `${START}.txt`), startWritten / 1000, startWritten / 1000);
  const next = new Date((C.finishedAt + 300) * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const nextName = `${next.getFullYear()}_${pad(next.getMonth() + 1)}_${pad(next.getDate())}_${pad(next.getHours())}_${pad(next.getMinutes())}_${pad(next.getSeconds())}_Practice.txt`;
  fs.writeFileSync(path.join(res2, nextName), JSON.stringify({ header: { time: '' }, event: { layoutId: 1850 }, drivers: [] }));
  const loopCareer = { context: { c: { raceList: { GetUserMpRatingProgressResult: { Entries: [
    { RaceHash: 'FxHshD', RaceFinishTime: D.finishedAt, TrackLayoutId: { Id: 1850 }, StartPosition: 3, FinishPosition: 4, PlayersCount: 20 },
  ] } } } } };
  const web2 = new W.R3eRaceWeb({
    dir: path.join(tmp, 'state-loop', 'r3e'),
    spacingMs: 0,
    fetchJson: async (url) => {
      if (/career/.test(url)) return loopCareer;
      throw Object.assign(new Error('HTTP 404'), { status: 404 });
    },
  });
  const loop = await R.loadR3eRaceLog(START, { userRoot: root2, stateDir: path.join(tmp, 'state-loop'), names: tables, web: web2, ownUserId: OWN });
  check('looping server: the next race is not claimed', loop && !loop.ranked && loop.finishStatus === 'Running');
}

/* ---------------------------------------------------------------------- */
function wiring() {
  console.log('7. wiring');
  check('final-lap words per sim', finalLapWords('r3e') === 'Final lap' && finalLapWords('iracing') === 'White flag: final lap' && /^Chequered/.test(finalLapWords('lmu')));
  check('reg output parses', D.parseRegInstallLocation('    InstallLocation    REG_SZ    C:\\Games\\RaceRoom\r\n') === 'C:\\Games\\RaceRoom');
  check('GameInstallDir.ini parses', D.parseGameInstallDir('GameInstallDir=c:\\steam\\raceroom racing experience\\game') === 'c:\\steam\\raceroom racing experience\\game');
  check('names: the livery number without #', names.number(12923) === '4');
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
  const main = read('electron', 'main.js');
  check('main routes the RaceRoom list', /getActiveSim\(\) === 'r3e'[\s\S]{0,300}listR3eRaceLogs\(\)/.test(main));
  check('main routes the RaceRoom log', /getActiveSim\(\) === 'r3e'[\s\S]{0,300}loadR3eRaceLog\(id\)/.test(main));
  check('main hands it the Chromium-first fetch', /configureR3eRaceLog\(\{[\s\S]{0,200}fetchWithFallback/.test(main));
  const rl = read('electron', 'control-panel', 'review-racelog.js');
  check('renderer: a RaceRoom log is a non-LMU log (no replay, no picker)', /const isIr = \(l\) => !!l && \(l\.sim === 'iracing' \|\| l\.sim === 'r3e'\)/.test(rl));
  check('renderer: RaceRoom\'s results table', /if \(isR3e\(l\)\) return r3eResultsHtml\(l\);/.test(rl) && /Rating ±/.test(rl));
  check('renderer: rating tile', /rk \? r3eRankTile\(rk\)/.test(rl));
  const rlog = read('src', 'telemetry', 'raceLog.ts');
  check('LMU list filters RaceRoom recordings out', /filter\(isLmuLive\)/.test(rlog) && /s !== 'iracing' && s !== 'r3e'/.test(rlog));

  // The fixtures stay anonymous.
  const all = [sil, man, R.parseResultsText(readFix('inprogress', 'Results', `${START}.txt`))];
  check('fixture names are anonymised', all.every((f) => f.drivers.every((d) => d.userId === 0 || /^Driver \d+$/.test(d.name))));
  const webC = W.parseWebRace(JSON.parse(readFix('web', 'FxHshC.json')));
  check('web fixture names are anonymised', [webSil, webMan, webC].every((w) => w.drivers.every((d) => /^Driver \d+$/.test(d.fullName))));
}

(async () => {
  try {
    await io();
    wiring();
  } catch (err) {
    failed++;
    console.error('  FAIL threw:', err && err.stack ? err.stack : err);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
