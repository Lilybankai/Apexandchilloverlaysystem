#!/usr/bin/env node
/**
 * Builds the iRacing COACHING fixture from a driver's own lap store: real
 * iRacing practice laps exactly as the provider wrote them (lap record + trace,
 * the dead-reckoned driven line where its fit passed), for
 * scripts/test-iracing-coach.js.
 *
 *   node scripts/make-iracing-coach-fixture.js [--laps DIR] [--traces DIR] [out.json.gz]
 *
 * Defaults: `~/.apex-overlay/laps` and `~/.apex-overlay/traces`; output
 * `scripts/fixtures/iracing-coach-laps.json.gz`.
 *
 * Two sessions are taken (see SESSIONS): a GR86 practice at the Red Bull Ring
 * (a named class) and the first laps of a BMW M2 practice at Brands Hatch Indy,
 * whose series publishes a BLANK `CarClassShortName` — the case the class
 * fallback exists for. Laps the provider wrote before the fallback keep their
 * blank class here on purpose.
 *
 * ## Anonymisation
 * A lap record and its trace name nobody: circuit, car, class, times and
 * channels. Even so, every record is rebuilt from a WHITELIST of fields (no
 * setup fingerprint, no tyre or fuel state, nothing free-form), the lap ids are
 * renumbered (`ir-coach-N`), and the script refuses to write if the output
 * contains the Windows user name, the home path, or any iRacing subsession id
 * from the local ratings log.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  if (i < 0) return def;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const HOME = path.join(os.homedir(), '.apex-overlay');
const lapDir = opt('--laps', path.join(HOME, 'laps'));
const traceDir = opt('--traces', path.join(HOME, 'traces'));
const out = args[0] || path.join(__dirname, 'fixtures', 'iracing-coach-laps.json.gz');

/** Which laps: a session is the run of practice laps on one day, track and car. */
const SESSIONS = [
  { day: '2026-12-28', track: 'Red Bull Ring - Grand Prix', car: 'Toyota GR86', max: 10 },
  { day: '2026-12-10', track: 'Brands Hatch Circuit - Indy', car: 'BMW M2 Racing (G87)', max: 6 },
];

const RECORD_FIELDS = [
  'v', 'at', 'sim', 'track', 'trackConfig', 'trackLengthM', 'trackKey', 'car', 'carClass', 'lapMs', 'distanceM',
  'sessionType', 'clean', 'dirty', 'wet', 'wetness', 'condition', 's1Ms', 's2Ms', 's3Ms', 'sectorsMs',
];
const TRACE_FILE_FIELDS = ['v', 'trackKey', 'track', 'trackLengthM', 'car', 'carClass', 'lapMs', 's1Ms', 's2Ms', 's3Ms', 'sectorsMs'];

function readLaps() {
  const rows = [];
  for (const f of fs.readdirSync(lapDir).filter((n) => /\.jsonl?$/.test(n)).sort()) {
    for (const line of fs.readFileSync(path.join(lapDir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        /* a torn line */
      }
    }
  }
  return rows;
}

function traceOf(rec) {
  const day = String(rec.at).slice(0, 10);
  for (const d of [day, ...fs.readdirSync(traceDir)]) {
    const p = path.join(traceDir, d, `${rec.id}.json`);
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return null;
}

const all = readLaps().filter((r) => r && r.sim === 'iracing');
const lapsOut = [];
let n = 0;
for (const s of SESSIONS) {
  const picked = all
    .filter((r) => String(r.at).startsWith(s.day) && r.track === s.track && r.car === s.car && (r.sessionType === 'practice' || r.sessionType === 'testday'))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let taken = 0;
  for (const r of picked) {
    if (taken >= s.max) break;
    const file = traceOf(r);
    if (!file || !file.trace) continue; // a lap with no trace (a partial) teaches the coach nothing
    const id = `ir-coach-${++n}`;
    const record = { id };
    for (const k of RECORD_FIELDS) if (r[k] !== undefined) record[k] = r[k];
    const meta = {};
    for (const k of TRACE_FILE_FIELDS) if (file[k] !== undefined) meta[k] = file[k];
    lapsOut.push({ record, file: meta, trace: file.trace });
    taken++;
  }
  if (!taken) console.warn(`no laps for ${s.track} / ${s.car} on ${s.day}`);
}

const body = {
  about:
    "iRacing practice laps as iracing/irLapTrace.ts records them (lap record + trace; driven line where its fit " +
    'passed): Red Bull Ring GP, Toyota GR86 (2026-12-28) and Brands Hatch Indy, BMW M2 with a blank class ' +
    '(2026-12-10). Anonymised: whitelisted fields, renumbered ids. Built by scripts/make-iracing-coach-fixture.js.',
  laps: lapsOut,
};
const json = JSON.stringify(body);

const secret = new Set([os.userInfo().username, os.homedir(), os.homedir().replace(/\\/g, '/')]);
try {
  for (const line of fs.readFileSync(path.join(HOME, 'iracing', 'ratings.ndjson'), 'utf8').split('\n')) {
    try {
      const row = JSON.parse(line);
      if (row && row.sub) secret.add(String(row.sub));
    } catch {
      /* skip */
    }
  }
} catch {
  /* no ratings log */
}
for (const s of secret) {
  if (s && s.length >= 4 && json.includes(s)) {
    console.error(`refusing to write: a personal string survived (${s.length} chars)`);
    process.exit(1);
  }
}
fs.writeFileSync(out, zlib.gzipSync(json, { level: 9 }));
const lined = lapsOut.filter((l) => Array.isArray(l.trace.x)).length;
console.log(`${lapsOut.length} laps (${lapsOut.filter((l) => l.record.clean).length} clean, ${lined} with a line) → ${out} (${fs.statSync(out).size} bytes)`);
