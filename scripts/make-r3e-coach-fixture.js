#!/usr/bin/env node
/**
 * Builds the RaceRoom COACHING fixture from a raw capture: every lap the
 * provider records (lap record + v2 trace, exactly as r3e/r3eLaps.ts writes
 * them), for scripts/test-r3e-coach.js.
 *
 *   npm run build && node scripts/make-r3e-coach-fixture.js <cap.bin> [out.json.gz]
 *
 * Default output: scripts/fixtures/r3e-coach-laps.json.gz.
 *
 * The capture is replayed through the real provider (`R3eProvider` over
 * `R3eCaptureSource`, the lap module with `persist: false` and collecting
 * sinks), so the laps are what a driver's lap log would hold.
 *
 * ## Anonymisation
 * A lap record and its trace name nobody: circuit, car model, class, times,
 * channels. Even so, every record is rebuilt from a WHITELIST of fields (no
 * setup fingerprint, nothing free-form), the lap ids are renumbered
 * (`r3e-coach-N`), and the script fails if any string in the output matches a
 * name or user id found in the capture's driver array. NEVER commit a raw capture.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [cap, outArg] = process.argv.slice(2);
if (!cap) {
  console.error('usage: node scripts/make-r3e-coach-fixture.js <cap.bin> [out.json.gz]');
  process.exit(2);
}
const out = outArg || path.join(__dirname, 'fixtures', 'r3e-coach-laps.json.gz');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { R3eCaptureSource } = dist('r3e/captureSource.js');
const { R3eData, parseR3eData } = dist('r3e/r3eData.js');
const { R3eProvider } = dist('r3e/r3eProvider.js');
const { R3eLaps } = dist('r3e/r3eLaps.js');
const { r3eDrvStr, r3eDrvNum, r3eStr } = dist('r3e/r3eMem.js');

/** The slice of r3e-data.json the Imola capture needs (as scripts/test-r3e.js). */
const data = new R3eData();
data.setTables(
  parseR3eData({
    classes: { 1710: { Id: 1710, Name: 'Super Touring', PerformanceIndex: 353 } },
    tracks: { 1849: { Id: 1849, Name: 'Imola' } },
    layouts: { 1850: { Id: 1850, Name: 'Grand Prix', Track: 1849 } },
    cars: {},
    manufacturers: {},
  }),
);

const RECORD_FIELDS = [
  'v', 'at', 'sim', 'track', 'trackConfig', 'trackLengthM', 'trackKey', 'car', 'carClass', 'lapMs', 'distanceM',
  'sessionType', 'clean', 'dirty', 'wet', 'condition', 's1Ms', 's2Ms', 's3Ms', 'sectorsMs',
  'fuelStartL', 'fuelEndL', 'fuelUsedL', 'capacityL',
];

const recs = [];
const traces = [];
const laps = new R3eLaps({ persist: false, lapSink: (r) => recs.push(r), traceSink: (t) => traces.push(t) });
const src = new R3eCaptureSource(cap);
const p = new R3eProvider({ verbose: false }, { source: src, data, laps });
const secret = new Set();
const { r3eHeader } = dist('r3e/r3eMem.js');
/** Every name and user id in a record's driver array (and the player's name), for the leak check. */
function noteSecrets(buf) {
  const pn = r3eStr(buf, 'player_name');
  if (pn) secret.add(pn);
  const h = r3eHeader(buf);
  for (let i = 0; h && i < 128; i++) {
    const b = h.driversOffset + i * h.driverSize;
    if (b + h.driverSize > buf.length) break;
    const name = r3eDrvStr(buf, b, 'driver_info.name');
    const uid = r3eDrvNum(buf, b, 'driver_info.user_id');
    if (name) secret.add(name);
    if (uid > 0) secret.add(String(uid));
  }
}
const log = console.log;
console.log = () => {};
p.start();
console.log = log;
while (!src.done()) {
  p.poll(src.wallMsAt(src.index + 1), 100);
  const buf = src.index >= 0 && src.index % 250 === 0 ? src.recordAt(src.index) : null;
  if (buf) noteSecrets(buf);
}
laps.reset();
p.stop();

const byId = new Map(traces.map((t) => [t.lapId, t]));
const lapsOut = [];
recs.forEach((r, i) => {
  const t = byId.get(r.id);
  if (!t) return; // a lap with no trace (a partial) teaches the coach nothing
  const id = `r3e-coach-${i + 1}`;
  const record = { id };
  for (const k of RECORD_FIELDS) if (r[k] !== undefined) record[k] = r[k];
  lapsOut.push({ record, trace: t.trace });
});

const body = {
  about:
    'RaceRoom laps as r3e/r3eLaps.ts records them (lap record + v2 trace), from the 2026-12-08 capture: Imola GP ' +
    '(layout 1850), Super Touring — Leaderboard Challenge (qualifying) then a ranked race. Anonymised: whitelisted ' +
    'record fields, renumbered ids. Built by scripts/make-r3e-coach-fixture.js.',
  laps: lapsOut,
};
const json = JSON.stringify(body);
for (const s of secret) {
  if (s && s.length >= 3 && json.includes(s)) {
    console.error(`refusing to write: a name or id from the capture survived (${s.length} chars)`);
    process.exit(1);
  }
}
fs.writeFileSync(out, zlib.gzipSync(json, { level: 9 }));
console.log(`${lapsOut.length} laps (${lapsOut.filter((l) => l.record.clean).length} clean) → ${out} (${fs.statSync(out).size} bytes)`);
