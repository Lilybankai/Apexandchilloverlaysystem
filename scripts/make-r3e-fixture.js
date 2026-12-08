#!/usr/bin/env node
/**
 * Cuts short, ANONYMISED test fixtures out of a raw RaceRoom capture.
 *
 *   node scripts/make-r3e-fixture.js <cap.bin> <outDir> name:from-to[:stride] [name:from-to[:stride] …]
 *
 * `from`/`to` are record indices (inclusive start, exclusive end); `stride`
 * keeps every Nth record (default 1). Each window is written as
 * `<outDir>/r3e-<name>.bin.gz` in the capture's own record format
 * (`[u32 len][f64 wallMs][body][28-byte tail]`, see
 * src/telemetry/r3e/captureSource.ts), so `R3eCaptureSource` replays it as-is.
 *
 * ## Anonymisation — every window, every record
 * A raw capture holds real people's names and RaceRoom user ids. Before
 * anything is written:
 * - every `driver_info.name` in the driver array, and `player_name`, becomes
 *   `Driver N` — N by first appearance of the ORIGINAL name, shared across all
 *   windows of one run (the ghost carries the player's name, so it maps to the
 *   player's N);
 * - every user id (`driver_info.user_id`, `vehicle_info.user_id`,
 *   `player.user_id`) becomes `100000 + N` of the driver it belongs to; -1
 *   (ghost) and 0 (AI) are kept.
 * The script then re-reads every output record and fails if any original name
 * or id survived. NEVER commit a raw capture.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const [cap, outDir, ...specs] = process.argv.slice(2);
if (!cap || !outDir || specs.length === 0) {
  console.error('usage: node scripts/make-r3e-fixture.js <cap.bin> <outDir> name:from-to[:stride] …');
  process.exit(2);
}

// Offsets (r3e_shared v3.6; see src/telemetry/r3e/r3eLayout.ts).
const OFF = {
  playerUserId: 32, // player.user_id
  playerName: null, // filled from the layout below
  vehicleUserId: null,
  numCarsPtr: 8,
  driverSize: 12,
};
const layout = (() => {
  try {
    return require(path.join(__dirname, '..', 'dist', 'telemetry', 'r3e', 'r3eLayout.js'));
  } catch {
    console.error('build first (npm run build): dist/telemetry/r3e/r3eLayout.js is needed');
    process.exit(2);
  }
})();
OFF.playerUserId = layout.R3E['player.user_id'].o;
OFF.playerName = layout.R3E.player_name.o;
OFF.vehicleUserId = layout.R3E['vehicle_info.user_id'].o;
const NAME_LEN = 64;
const D_NAME = layout.R3E_DRIVER['driver_info.name'].o;
const D_USER = layout.R3E_DRIVER['driver_info.user_id'].o;
const TAIL = layout.R3E_TAIL_SIZE;

const data = fs.readFileSync(cap);
const recs = [];
for (let o = 0; o + 12 <= data.length; ) {
  const len = data.readUInt32LE(o);
  if (len < 16 || o + 12 + len > data.length) break;
  recs.push({ at: o, len });
  o += 12 + len;
}
console.log(`${cap}: ${recs.length} records`);

const nameMap = new Map(); // original name -> N
const userMap = new Map(); // original user id -> 100000 + N
const realNames = new Set();
const realIds = new Set();

const readName = (b, at) => {
  const s = b.subarray(at, at + NAME_LEN);
  const z = s.indexOf(0);
  return s.subarray(0, z < 0 ? s.length : z).toString('utf8');
};
const writeName = (b, at, name) => {
  b.fill(0, at, at + NAME_LEN);
  b.write(name, at, NAME_LEN - 1, 'utf8');
};
const nOf = (name) => {
  if (!nameMap.has(name)) nameMap.set(name, nameMap.size + 1);
  return nameMap.get(name);
};
const mapUser = (id, name) => {
  if (id === -1 || id === 0) return id;
  if (!userMap.has(id)) userMap.set(id, 100000 + nOf(name));
  return userMap.get(id);
};

/** Anonymise one record payload in place (a private copy). */
function anonymise(p) {
  const body = p.length - TAIL;
  const driversAt = p.readInt32LE(OFF.numCarsPtr) + 4;
  const size = p.readInt32LE(OFF.driverSize);
  const n = size > 0 && body >= driversAt ? Math.floor((body - driversAt) / size) : 0;
  const playerName = readName(p, OFF.playerName);

  if (playerName) realNames.add(playerName);
  // The player first, so the player is always Driver 1 when present from the start.
  if (playerName) nOf(playerName);
  for (let i = 0; i < n; i++) {
    const b = driversAt + i * size;
    const name = readName(p, b + D_NAME);
    const uid = p.readInt32LE(b + D_USER);
    if (name) realNames.add(name);
    if (uid > 0) realIds.add(uid);
    const anon = name ? `Driver ${nOf(name)}` : '';
    writeName(p, b + D_NAME, anon);
    p.writeInt32LE(mapUser(uid, name), b + D_USER);
  }
  if (playerName) writeName(p, OFF.playerName, `Driver ${nOf(playerName)}`);
  for (const at of [OFF.vehicleUserId, OFF.playerUserId]) {
    const uid = p.readInt32LE(at);
    if (uid > 0) realIds.add(uid);
    p.writeInt32LE(mapUser(uid, playerName), at);
  }

}

fs.mkdirSync(outDir, { recursive: true });
const written = [];
for (const spec of specs) {
  const m = /^([\w-]+):(\d+)-(\d+)(?::(\d+))?$/.exec(spec);
  if (!m) {
    console.error(`bad window "${spec}" (want name:from-to[:stride])`);
    process.exit(2);
  }
  const [, name, fromS, toS, strideS] = m;
  const from = Number(fromS);
  const to = Math.min(Number(toS), recs.length);
  const stride = Math.max(1, Number(strideS || 1));
  const parts = [];
  for (let i = from; i < to; i += stride) {
    const r = recs[i];
    const hdr = Buffer.from(data.subarray(r.at, r.at + 12));
    const payload = Buffer.from(data.subarray(r.at + 12, r.at + 12 + r.len));
    anonymise(payload);
    parts.push(hdr, payload);
  }
  const raw = Buffer.concat(parts);
  const file = path.join(outDir, `r3e-${name}.bin.gz`);
  fs.writeFileSync(file, zlib.gzipSync(raw, { level: 9 }));
  written.push({ file, raw });
  console.log(`  ${file}: records ${from}..${to} /${stride} → ${parts.length / 2} records, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}

// Verify: no original name or id survives anywhere in the output.
let leaks = 0;
for (const { file, raw } of written) {
  for (const nm of realNames) {
    if (nm.length >= 3 && !/^Driver \d+$/.test(nm) && raw.includes(Buffer.from(nm, 'utf8'))) {
      console.error(`LEAK: a real name survived in ${file}`);
      leaks++;
    }
  }
  for (let o = 0; o + 12 <= raw.length; ) {
    const len = raw.readUInt32LE(o);
    const p = raw.subarray(o + 12, o + 12 + len);
    const driversAt = p.readInt32LE(OFF.numCarsPtr) + 4;
    const size = p.readInt32LE(OFF.driverSize);
    const slots = [OFF.playerUserId, OFF.vehicleUserId];
    for (let b = driversAt; size > 0 && b + size <= p.length - TAIL; b += size) slots.push(b + D_USER);
    for (const k of slots) {
      const id = p.readInt32LE(k);
      if (realIds.has(id) && !(id > 100000 && id <= 100000 + nameMap.size)) {
        console.error(`LEAK: a real user id survived in ${file} at ${k}`);
        leaks++;
      }
    }
    o += 12 + len;
  }
}
console.log(`${nameMap.size} drivers anonymised; ${leaks ? `${leaks} LEAKS` : 'no leaks'}`);
process.exit(leaks ? 1 : 0);
