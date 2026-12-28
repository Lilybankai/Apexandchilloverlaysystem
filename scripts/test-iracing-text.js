/**
 * test-iracing-text.js — iRacing names with accents, read right.
 * -----------------------------------------------------------------------------
 * 2026-12-28: Interlagos showed as "AutÃ³dromo JosÃ© Carlos Pace" and
 * Hockenheim as "Hockenheimring Baden-WÃ¼rttemberg" — in Review, the race log
 * and the iRacing leaderboard (tracks ir-212, ir-394). The session-info YAML
 * was decoded as Windows-1252 while current iRacing writes UTF-8. Checked:
 *
 *   1. decodeIrText: UTF-8 bytes as UTF-8; cp1252 bytes as cp1252; a document
 *      holding both comes out right both ways.
 *   2. The whole session-info path (decodeSessionInfo → parseSessionInfo) on
 *      the committed fixture with a UTF-8 Interlagos and an accented driver.
 *   3. repairMojibake mends stored text and leaves everything else alone.
 *   4. Stored data is mended on read: an iRacing lap (lapLog.readDay), an
 *      iRacing results copy + its live recording (irRaceLog), still paired.
 *
 * Run: npm run test:iracing-text   (needs `npm run build` first)
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const dist = (p) => require(path.join(__dirname, '..', 'dist', 'telemetry', p));
const { decodeIrText, repairMojibake } = dist('iracing/irText.js');
const { decodeSessionInfo, parseSessionInfo } = dist('iracing/sessionInfo.js');
const { readDay } = dist('lapLog.js');
const ir = dist('iracing/irRaceLog.js');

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

const INTERLAGOS = 'Autódromo José Carlos Pace';
const HOCKENHEIM = 'Hockenheimring Baden-Württemberg';
/** What the old cp1252 decode made of the UTF-8 bytes. */
const asCp1252 = (s) => new TextDecoder('windows-1252').decode(Buffer.from(s, 'utf8'));

// ── 1. The decoder ──────────────────────────────────────────────────────────
check('the old reading really was the bug', asCp1252(INTERLAGOS) === 'AutÃ³dromo JosÃ© Carlos Pace', asCp1252(INTERLAGOS));
check('UTF-8 bytes read as UTF-8', decodeIrText(Buffer.from(INTERLAGOS, 'utf8')) === INTERLAGOS);
check('4-byte UTF-8 survives', decodeIrText(Buffer.from('Team 🏁 GT', 'utf8')) === 'Team 🏁 GT');
check('cp1252 bytes still read as cp1252', decodeIrText(Buffer.from([0x4a, 0xf6, 0x72, 0x67, 0x20, 0x80])) === 'Jörg €');
check('cp1252 smart quotes', decodeIrText(Buffer.from([0x93, 0x41, 0x94])) === '\u201cA\u201d');
const mixed = Buffer.concat([
  Buffer.from(`TrackDisplayName: ${HOCKENHEIM}\nUserName: `, 'utf8'),
  Buffer.from([0x4a, 0xf6, 0x72, 0x67]), // cp1252 "Jörg"
]);
check('a document holding both reads right both ways', decodeIrText(mixed) === `TrackDisplayName: ${HOCKENHEIM}\nUserName: Jörg`, decodeIrText(mixed));
check('a truncated UTF-8 lead byte at the end is cp1252', decodeIrText(Buffer.from([0x41, 0xc3])) === 'AÃ');
check('ASCII untouched', decodeIrText(Buffer.from('plain ascii\r\n', 'latin1')) === 'plain ascii\r\n');

// ── 2. The session-info path, on the committed fixture ──────────────────────
const FIX = path.join(__dirname, 'fixtures', 'iracing-cap1');
const yaml = zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'session-145.yaml.gz'))).toString('latin1');
check('fixture has the lines this edits', /TrackDisplayName: Winton/.test(yaml) && /UserName: Driver 0\r?\n/.test(yaml));
const utf8Yaml = Buffer.from(
  yaml
    .replace(/TrackDisplayName: [^\r\n]*/, `TrackDisplayName: ${INTERLAGOS}`)
    .replace(/UserName: Driver 0(\r?\n)/, 'UserName: Zoë Müller$1'),
  'utf8',
);
const info = parseSessionInfo(decodeSessionInfo(utf8Yaml));
check('parses', !!info);
check('UTF-8 track name reads as Interlagos', info && info.trackDisplayName === INTERLAGOS, info && info.trackDisplayName);
check('accented driver name reads right', info && info.drivers.some((d) => d.userName === 'Zoë Müller'));
// The same document with the driver as cp1252 bytes (an older entry).
const latinDriver = Buffer.from(yaml.replace(/UserName: Driver 0(\r?\n)/, 'UserName: Jörg$1'), 'latin1');
const info2 = parseSessionInfo(decodeSessionInfo(latinDriver));
check('a cp1252 driver name still reads right', info2 && info2.drivers.some((d) => d.userName === 'Jörg'));

// ── 3. repairMojibake ───────────────────────────────────────────────────────
check('mends Interlagos', repairMojibake('AutÃ³dromo JosÃ© Carlos Pace - Grand Prix') === `${INTERLAGOS} - Grand Prix`);
check('mends Hockenheim', repairMojibake(asCp1252(HOCKENHEIM)) === HOCKENHEIM);
check('leaves a correct name alone', repairMojibake(INTERLAGOS) === INTERLAGOS);
check('leaves ASCII alone', repairMojibake('Lime Rock Park') === 'Lime Rock Park');
check('leaves a lone Ã alone', repairMojibake('Ãlvaro') === 'Ãlvaro');
check('leaves non-cp1252 text alone', repairMojibake('Ã© 東京') === 'Ã© 東京');
check('non-strings pass through', repairMojibake(undefined) === undefined);

// ── 4. Stored data mended on read ───────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ir-text-'));
try {
  const lapDir = path.join(tmp, 'laps');
  fs.mkdirSync(lapDir);
  const bad = asCp1252(`${HOCKENHEIM} - Short B`);
  const lap = (sim, track) => JSON.stringify({ v: 1, id: `x${sim}`, at: '2026-12-15T11:55:00.000Z', sim, track, trackKey: 'ir-394', lapMs: 60000, sessionType: 'race', car: 'BMW M2', carClass: 'BMW M2' });
  fs.writeFileSync(path.join(lapDir, '2026-12-15.jsonl'), `${lap('iracing', bad)}\n${lap('lmu', 'WÃ¼rzburg')}\n`);
  const laps = readDay('2026-12-15', lapDir);
  check('an iRacing lap\'s track is mended on read', laps[0] && laps[0].track === `${HOCKENHEIM} - Short B`, laps[0] && laps[0].track);
  check('an LMU lap is never touched', laps[1] && laps[1].track === 'WÃ¼rzburg');

  const resDir = path.join(tmp, 'iracing');
  const liveDir = path.join(tmp, 'racelog');
  fs.mkdirSync(resDir);
  fs.mkdirSync(liveDir);
  const start = Date.parse('2026-12-15T11:47:53.726Z');
  const badTrack = asCp1252(HOCKENHEIM);
  const snap = {
    v: 1, sim: 'iracing', id: 'ir-local-1797335274-2', subSessionId: 0, sessionNum: 2, track: badTrack,
    trackLengthM: 2600, sessionStartMs: start, updatedAt: start + 840000, official: false, teamRacing: false,
    ownCarIdx: 0, incidentLimit: 0, ourIncidents: 0, resultsOfficial: false, checkered: true, multiclass: false,
    scheduledLaps: 0, scheduledSec: 600,
    cars: [{ carIdx: 0, carNumber: '68', carClass: 'GR86', car: 'Toyota GR86', driver: asCp1252('Zoë'), drivers: [asCp1252('Zoë')], team: '',
      gridPosition: 1, gridClassPosition: 1, position: 1, classPosition: 1, laps: 9, lapsLed: 9, bestLapMs: 70000,
      incidents: null, status: 'Finished', reasonOutId: 0 }],
  };
  fs.writeFileSync(path.join(resDir, `${snap.id}.json`), JSON.stringify(snap));
  const key = `${badTrack}|race|${Math.round(start / 1000)}`;
  const header = { t: 'header', v: 1, key, track: badTrack, sessionType: 'race', source: 'iracing', sessionStartMs: start, firstAt: start + 30, firstEt: 0.03, firstPhase: 'garage', slot: 0, carNumber: '68', driver: 'Zoë', multiclass: false };
  const ev = { t: 'event', key, at: start + 200000, et: 200, lap: 1, kind: 'lap', text: 'Lap 1  1:10.000', detail: { lapMs: 70000 } };
  fs.writeFileSync(path.join(liveDir, 'live-2026-12-15.jsonl'), `${JSON.stringify(header)}\n${JSON.stringify(ev)}\n`);
  const opts = { dir: resDir, liveDir, now: start + 900000 };
  const list = ir.listIrRaceLogs(opts);
  check('the race lists once', list.length === 1, JSON.stringify(list.map((r) => r.id)));
  check('its track is mended', list[0] && list[0].track === HOCKENHEIM, list[0] && list[0].track);
  const log = ir.loadIrRaceLog(snap.id, opts);
  check('the mended copy still pairs with its live log', log && log.events.some((e) => e.kind === 'lap'));
  check('driver names in the classification are mended', log && log.classification[0].drivers[0] === 'Zoë');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`iracing text: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
