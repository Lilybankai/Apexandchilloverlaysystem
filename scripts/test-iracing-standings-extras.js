#!/usr/bin/env node
/**
 * iRacing standings extras (src/telemetry/iracing/irStandingsExtras.ts): the
 * grid slot behind the tower's ▲/▼ column and the tyre compound behind the
 * Team tab's tyre column.
 *
 * Real captures (scripts/fixtures/iracing-cap1, -cap2-dq, -cap4-race):
 *   • the grid appears in race sessions only and is QualifyResultsInfo's
 *     overall order, the whole field 1..N;
 *   • on the two captures that watched a standing start (cap1, cap4) every car
 *     on the grid sat in the ROW QualifyResultsInfo gives it on the last frame
 *     before the green (columns are staggered, so order within a row is free;
 *     pit-lane starters and cars not in the world are skipped);
 *   • our own row's compound comes from PlayerTireCompound ("Hard") — the
 *     captures did not record CarIdxTireCompound, so other cars stay blank.
 * Synthetic (needs a live check): CarIdxTireCompound for other cars, a gap in
 * TireIndex, the heat-race guard, a multiclass grid, a car missing from the
 * grid, the Team snapshot carrying the compound.
 *
 * Run: `npm run test:iracing-standings-extras` (after `npm run build`).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { parseSessionInfo, decodeSessionInfo } = dist('iracing/sessionInfo.js');
const { irGridSlots, irTyreCompound } = dist('iracing/irStandingsExtras.js');
const { buildTeamSnapshot } = require(path.join(__dirname, '..', 'electron', 'team-snapshot.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};

const FIX = path.join(__dirname, 'fixtures');

/* ---- real captures --------------------------------------------------------- */

function replay(name) {
  const src = new CaptureSource(path.join(FIX, name));
  const p = new IRacingProvider({ verbose: false }, { source: src });
  p.start();
  const out = {
    nonRaceGrid: 0,
    raceFrames: 0,
    raceGridFull: 0,
    gridMismatch: null,
    ownTyre: new Set(),
    otherTyre: 0,
    preGreenFrames: 0,
    preGreenBad: null,
  };
  let lastNow = 0;
  while (!src.done()) {
    const t = src.peekTime();
    const now = Number.isFinite(t) ? t : lastNow + 100;
    lastNow = now;
    let fr;
    try {
      fr = p.poll(now, 100);
    } catch {
      continue;
    }
    if (src.done()) break;
    if (!fr.connected || !fr.standings.length) continue;
    const info = p.sessionInfo.current();
    const s = fr.standings;
    if (fr.session.type !== 'race') {
      if (s.some((r) => r.gridPosition !== undefined)) out.nonRaceGrid++;
    } else {
      out.raceFrames++;
      // Before the green the order is the grid (2026-12-07 fix: a car not yet
      // in the world used to sort P1 off track progress 0).
      if (['garage', 'gridwalk', 'formation'].includes(fr.session.phase)) {
        out.preGreenFrames++;
        const slots = s.map((r) => r.gridPosition);
        const sorted = slots.every((v, i) => i === 0 || (v !== undefined && slots[i - 1] !== undefined && v > slots[i - 1]));
        if (!sorted && !out.preGreenBad) out.preGreenBad = `order by grid slot: ${slots.join(',')}`;
      }
      const q = new Map(info.qualifyResults.map((x) => [x.carIdx, x.position]));
      const slots = s.map((r) => r.gridPosition).filter((v) => v !== undefined).sort((a, b) => a - b);
      if (slots.length === s.length && slots.every((v, i) => v === i + 1)) out.raceGridFull++;
      for (const r of s) {
        if (r.gridPosition !== q.get(r.slotId) && !out.gridMismatch) {
          out.gridMismatch = `car ${r.slotId}: ${r.gridPosition} vs Q ${q.get(r.slotId)}`;
        }
      }
    }
    // Ours is DriverCarIdx — in a replay the player block follows the camera.
    const ownIdx = info.driverCarIdx;
    const own = s.find((r) => r.slotId === ownIdx);
    if (own && own.tyreCompound) out.ownTyre.add(own.tyreCompound);
    if (s.some((r) => r.slotId !== ownIdx && r.tyreCompound)) out.otherTyre++;
  }
  p.stop();
  return out;
}

for (const name of ['iracing-cap1', 'iracing-cap4-race', 'iracing-cap2-dq']) {
  console.log(`\n${name}`);
  const r = replay(name);
  check('no grid slot outside a race', r.nonRaceGrid === 0, `${r.nonRaceGrid} frames`);
  check('race frames seen', r.raceFrames > 0, r.raceFrames);
  check('every race frame: grid slots are the whole field 1..N', r.raceGridFull === r.raceFrames, `${r.raceGridFull}/${r.raceFrames}`);
  check('grid slot = QualifyResultsInfo overall position', r.gridMismatch === null, r.gridMismatch);
  if (r.preGreenFrames) check(`pre-green standings follow the grid (${r.preGreenFrames} frames)`, r.preGreenBad === null, r.preGreenBad);
  check('own row compound = "Hard" (PlayerTireCompound 0 → DriverTires[0])', r.ownTyre.size === 1 && r.ownTyre.has('Hard'), [...r.ownTyre].join());
  check('other cars blank (capture has no CarIdxTireCompound)', r.otherTyre === 0, r.otherTyre);
}

/* ---- real captures: QualifyResultsInfo IS the grid the cars sat on --------- */
// Standing starts (cap1, cap4): on the last frame before the green, every car on
// the grid (on track, not in the pit lane) sits behind every car a grid ROW ahead
// of it. Within a row the two columns are staggered, so their order is free.
for (const [name, yamlFile] of [['iracing-cap1', 'session-126.yaml.gz'], ['iracing-cap4-race', 'session-60.yaml.gz']]) {
  console.log(`\n${name}: grid vs the road at the start`);
  const dir = path.join(FIX, name);
  const info = parseSessionInfo(decodeSessionInfo(zlib.gunzipSync(fs.readFileSync(path.join(dir, yamlFile)))));
  const grid = irGridSlots(info, 2);
  const lines = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'frames.ndjson.gz'))).toString('utf8').split('\n');
  let prev = null;
  let atStart = null;
  for (const l of lines) {
    if (!l) continue;
    const o = JSON.parse(l);
    if (o.SessionNum !== 2 || o.IsReplayPlaying) continue;
    if (o.SessionState === 4 && prev && prev.SessionState < 4) {
      atStart = prev;
      break;
    }
    prev = o;
  }
  check('found the green', !!atStart);
  if (!atStart) continue;
  const onGrid = [...grid.keys()]
    .filter((i) => atStart.CarIdxTrackSurface[i] === 3 && !atStart.CarIdxOnPitRoad[i])
    .map((i) => ({ i, slot: grid.get(i), pct: atStart.CarIdxLapDistPct[i] }));
  const row = (slot) => Math.ceil(slot / 2);
  const bad = [];
  for (const a of onGrid) {
    for (const b of onGrid) {
      if (row(a.slot) < row(b.slot) && !(a.pct > b.pct)) bad.push(`car ${a.i} (grid ${a.slot}) behind car ${b.i} (grid ${b.slot})`);
    }
  }
  check(`${onGrid.length} cars on the grid, all in QualifyResultsInfo's rows`, onGrid.length >= 7 && bad.length === 0, bad.join('; ') || onGrid.length);
}

/* ---- synthetic: the helpers ------------------------------------------------ */

console.log('\nsynthetic');

const cap4Yaml = zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'iracing-cap4-race', 'session-60.yaml.gz')));
const baseInfo = () => parseSessionInfo(decodeSessionInfo(cap4Yaml));

{
  const info = baseInfo();
  check('DriverTires parsed by TireIndex', info.tires.join() === 'Hard,Wet', info.tires.join());
  const grid = irGridSlots(info, 2);
  check('race session → grid map', grid && grid.get(6) === 1 && grid.get(9) === 10, grid && [...grid].join(' '));
  check('cached per info object', irGridSlots(info, 2) === grid);
  check('qualifying session → null', irGridSlots(info, 1) === null);
  check('practice session → null', irGridSlots(info, 0) === null);
  check('unknown session → null', irGridSlots(info, 7) === null);
}
{
  // Heat → feature: the feature's grid is a heat result, not QualifyResultsInfo.
  const info = baseInfo();
  info.sessions.push({ num: 3, type: 'Race', name: 'FEATURE', laps: 10, timeSec: -1, results: [], resultsOfficial: false });
  check('first race of the event keeps its grid', irGridSlots(info, 2) !== null);
  check('a later race (feature after a heat) → null', irGridSlots(info, 3) === null);
}
{
  const info = baseInfo();
  info.qualifyResults = [];
  check('no QualifyResultsInfo → null', irGridSlots(info, 2) === null);
}
{
  // A gap in TireIndex: names land on their index, not their list order.
  const yaml = decodeSessionInfo(cap4Yaml).replace(
    /DriverTires:\n - TireIndex: 0\n   TireCompoundType: "Hard"\n - TireIndex: 1\n   TireCompoundType: "Wet"/,
    'DriverTires:\n - TireIndex: 2\n   TireCompoundType: "Wet"\n - TireIndex: 0\n   TireCompoundType: "Hard"',
  );
  const info = parseSessionInfo(yaml);
  check('TireIndex gap → ["Hard", "", "Wet"]', JSON.stringify(info.tires) === '["Hard","","Wet"]', JSON.stringify(info.tires));
}

/** A frame over a plain object, as CaptureSource's JsonFrame reads one. */
const frameOf = (o) => ({
  tick: 1,
  has: (n) => o[n] !== undefined,
  count: (n) => (o[n] === undefined ? 0 : Array.isArray(o[n]) ? o[n].length : 1),
  num: (n, i = 0) => {
    let v = o[n];
    if (Array.isArray(v)) v = v[i];
    else if (i !== 0) return NaN;
    return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN;
  },
  bool(n, i = 0) {
    const v = this.num(n, i);
    return Number.isFinite(v) && v !== 0;
  },
});

{
  const info = baseInfo();
  const per = Array(64).fill(-1);
  per[3] = 1;
  per[4] = 0;
  per[5] = 7; // an index DriverTires does not name
  const f = frameOf({ CarIdxTireCompound: per, PlayerTireCompound: 0 });
  check('CarIdxTireCompound 1 → "Wet"', irTyreCompound(f, info, 3, 9) === 'Wet');
  check('CarIdxTireCompound 0 → "Hard"', irTyreCompound(f, info, 4, 9) === 'Hard');
  check('-1 → undefined', irTyreCompound(f, info, 0, 9) === undefined);
  check('an unnamed index → undefined', irTyreCompound(f, info, 5, 9) === undefined);
  check('own car with the per-car array: the array wins (-1 → undefined)', irTyreCompound(f, info, 9, 9) === undefined);
  const g = frameOf({ PlayerTireCompound: 1 });
  check('no per-car array: own car falls back to PlayerTireCompound', irTyreCompound(g, info, 9, 9) === 'Wet');
  check('no per-car array: another car stays undefined', irTyreCompound(g, info, 3, 9) === undefined);
}

/* ---- synthetic: through the provider + the Team snapshot ------------------- */

{
  // One cap4 race frame, with a per-car compound array added and the field
  // split into two classes. The grid stays OVERALL (the tower re-ranks it in
  // class, as it does LMU's `qualification`).
  const line = zlib
    .gunzipSync(fs.readFileSync(path.join(FIX, 'iracing-cap4-race', 'frames.ndjson.gz')))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .find((o) => o.SessionNum === 2 && o.SessionState === 4 && !o.IsReplayPlaying);
  const info = baseInfo();
  info.numCarClasses = 2;
  for (const d of info.drivers) {
    if (d.carIdx % 2 === 1) {
      d.carClassShortName = 'GT4';
      d.carClassId = 999;
    }
  }
  const per = Array(64).fill(-1);
  for (let i = 0; i < 10; i++) per[i] = i % 2;
  const p = new IRacingProvider({ verbose: false }, { source: new CaptureSource(path.join(FIX, 'iracing-cap4-race')) });
  const fr = p.buildFrame(frameOf({ ...line, CarIdxTireCompound: per }), info, line._t);
  const s = fr.standings;
  const byIdx = new Map(s.map((r) => [r.slotId, r]));
  check('provider rows carry the grid (car 6 on pole, car 9 P10)', byIdx.get(6).gridPosition === 1 && byIdx.get(9).gridPosition === 10,
    `${byIdx.get(6).gridPosition}/${byIdx.get(9).gridPosition}`);
  check('multiclass: grid is overall, not per class', s.map((r) => r.gridPosition).sort((a, b) => a - b).join() === '1,2,3,4,5,6,7,8,9,10');
  check('provider rows carry the compound', byIdx.get(2).tyreCompound === 'Hard' && byIdx.get(3).tyreCompound === 'Wet',
    `${byIdx.get(2).tyreCompound}/${byIdx.get(3).tyreCompound}`);
  const snap = buildTeamSnapshot(fr, 1);
  const snapRow = snap.standings.find((r) => r.slotId === 3);
  check('Team snapshot passes the compound to the tyre column', snapRow && snapRow.tyreCompound === 'Wet', snapRow && snapRow.tyreCompound);

  // A fresh parse, as the provider gets after every YAML revision (the grid
  // map is cached per parsed info object).
  const info2 = baseInfo();
  info2.qualifyResults = info2.qualifyResults.filter((q) => q.carIdx !== 4);
  const fr2 = p.buildFrame(frameOf({ ...line, CarIdxTireCompound: per }), info2, line._t + 100);
  const r4 = fr2.standings.find((r) => r.slotId === 4);
  check('a car missing from the grid → no gridPosition (not guessed)', r4 && r4.gridPosition === undefined, r4 && r4.gridPosition);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
