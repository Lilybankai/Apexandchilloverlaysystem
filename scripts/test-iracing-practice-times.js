#!/usr/bin/env node
/**
 * iRacing standings lap times for cars that are not in the world
 * (src/telemetry/iracing/iracingProvider.ts, shownLapTimes).
 *
 * Tester report 2026-12-16, MX-5 Cup practice, 61 cars: the tower had the right
 * order but "—" for INT / LAST / BEST on every car except the driver's own, and
 * FASTEST LAP named the driver although a dozen cars were faster. Those cars
 * were in the garage between runs. iRacing writes -1 into CarIdxBestLapTime /
 * CarIdxLastLapTime for a car that is not in the world, but keeps its times in
 * the session's ResultsPositions; the provider read the live arrays only.
 *
 * Real capture (scripts/fixtures/iracing-cap1, session 0 = Practice): the same
 * shape — one or two cars in the world with a live best, everyone else
 * NotInWorld with -1 live and a FastestTime in the YAML. Every row with a
 * results time must now show it, and the field best (what the FASTEST LAP
 * banner picks: the lowest bestLapSec, overlay/js/widgets/standings.js) must be
 * the session's real fastest lap.
 * Real races (cap1, cap2-dq, cap4-race): a car in the world with a live best
 * still shows exactly that live best (no regression from the fallback).
 *
 * Run: `npm run test:iracing-practice-times` (after `npm run build`).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { IRacingProvider, shownLapTimes } = dist('iracing/iracingProvider.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { parseSessionInfo, decodeSessionInfo } = dist('iracing/sessionInfo.js');
const { UNKNOWN_VALUE } = dist('types.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};
const near = (a, b) => Math.abs(a - b) < 0.0005;

const FIX = path.join(__dirname, 'fixtures');

/* ---- unit: the merge rule -------------------------------------------------- */

console.log('\nshownLapTimes');
{
  const r = (fastestTime, lastTime) => ({ fastestTime, lastTime });
  let s = shownLapTimes(-1, -1, r(63.598, 64.2));
  check('not in world (live -1): results best + last', s.best === 63.598 && s.last === 64.2, JSON.stringify(s));
  s = shownLapTimes(64.0, 64.0, r(64.3, 64.9));
  check('live newer than the YAML (lag at the line): live wins both', s.best === 64.0 && s.last === 64.0, JSON.stringify(s));
  s = shownLapTimes(64.5, 65.1, r(64.1, 64.8));
  check('live best reset (re-entered the world): session best from results', s.best === 64.1 && s.last === 65.1, JSON.stringify(s));
  s = shownLapTimes(-1, -1, r(93.458, -1));
  check('results LastTime -1 (no last lap): last stays unknown', s.best === 93.458 && s.last === -1, JSON.stringify(s));
  s = shownLapTimes(-1, -1, undefined);
  check('no results row, no live time: both -1', s.best === -1 && s.last === -1, JSON.stringify(s));
  s = shownLapTimes(NaN, 0, r(-1, -1));
  check('NaN / 0 / -1 everywhere: both -1', s.best === -1 && s.last === -1, JSON.stringify(s));
}

/* ---- real capture replays ---------------------------------------------------- */

function replay(name) {
  const src = new CaptureSource(path.join(FIX, name));
  const p = new IRacingProvider({ verbose: false }, { source: src });
  p.start();
  const out = {
    practiceFrames: 0,
    notInWorldWithTime: 0,
    notInWorldShown: 0,
    missing: null,
    bannerFrames: 0,
    bannerWrong: null,
    gapFrames: 0,
    gapWrong: null,
    raceInWorld: 0,
    raceChanged: null,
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
    const raw = src.raw();
    const s = fr.standings;
    if (fr.session.type === 'practice') {
      const ses = info.sessions.find((x) => x.type.toLowerCase().includes('practice'));
      if (!ses || !ses.results.length) continue;
      out.practiceFrames++;
      const res = new Map(ses.results.map((r) => [r.carIdx, r]));
      for (const row of s) {
        const r = res.get(row.slotId);
        if (!r || !(r.fastestTime > 0)) continue;
        if (row.inPit) out.notInWorldWithTime++;
        if (row.bestLapSec !== UNKNOWN_VALUE && row.bestLapSec <= r.fastestTime + 0.0005) {
          if (row.inPit) out.notInWorldShown++;
        } else if (!out.missing) {
          out.missing = `car ${row.slotId}: best ${row.bestLapSec} vs results ${r.fastestTime}`;
        }
      }
      // FASTEST LAP = the lowest bestLapSec on the tower (standings.js 1199-1226).
      const shown = s.map((r) => r.bestLapSec).filter((v) => v !== UNKNOWN_VALUE && v > 0);
      const resBest = Math.min(...ses.results.filter((r) => s.some((x) => x.slotId === r.carIdx)).map((r) => (r.fastestTime > 0 ? r.fastestTime : Infinity)));
      if (shown.length && Number.isFinite(resBest)) {
        out.bannerFrames++;
        if (!(Math.min(...shown) <= resBest + 0.0005) && !out.bannerWrong) out.bannerWrong = `banner ${Math.min(...shown)} vs session ${resBest}`;
      }
      // INT/gap in practice = best − leader's best, for every timed car.
      const lead = s[0];
      if (lead.bestLapSec > 0) {
        out.gapFrames++;
        for (const row of s.slice(1)) {
          if (row.bestLapSec > 0 && !near(row.gapToLeaderSec, row.bestLapSec - lead.bestLapSec) && !out.gapWrong) {
            out.gapWrong = `car ${row.slotId}: gap ${row.gapToLeaderSec} vs ${row.bestLapSec - lead.bestLapSec}`;
          }
        }
      }
    } else if (fr.session.type === 'race' && raw) {
      for (const row of s) {
        const live = raw.CarIdxBestLapTime?.[row.slotId];
        const surf = raw.CarIdxTrackSurface?.[row.slotId];
        if (!(live > 0) || surf === -1) continue;
        out.raceInWorld++;
        if (!near(row.bestLapSec, live) && !out.raceChanged) out.raceChanged = `car ${row.slotId}: shown ${row.bestLapSec} vs live ${live}`;
      }
    }
  }
  p.stop();
  return out;
}

for (const name of ['iracing-cap1', 'iracing-cap2-dq', 'iracing-cap4-race']) {
  console.log(`\n${name}`);
  const r = replay(name);

  if (name === 'iracing-cap1') {
    check('practice frames with results seen', r.practiceFrames > 0, r.practiceFrames);
    check(
      `cars in the garage with a results time (${r.notInWorldWithTime} car-frames) all show it`,
      r.notInWorldWithTime > 0 && r.notInWorldShown === r.notInWorldWithTime,
      `${r.notInWorldShown}/${r.notInWorldWithTime}`,
    );
    check('every timed car shows its session best (never "—", never slower)', r.missing === null, r.missing);
    check(`FASTEST LAP = the session's fastest lap (${r.bannerFrames} frames)`, r.bannerFrames > 0 && r.bannerWrong === null, r.bannerWrong || r.bannerFrames);
    check(`practice INT = best − leader best for every timed car (${r.gapFrames} frames)`, r.gapFrames > 0 && r.gapWrong === null, r.gapWrong || r.gapFrames);
  }
  check(`race: a car in the world shows its live best unchanged (${r.raceInWorld} car-frames)`, r.raceInWorld > 0 && r.raceChanged === null, r.raceChanged || r.raceInWorld);
}

/* ---- synthetic: the tester's frame ------------------------------------------- */
// One cap1 practice frame where only car 32 is in the world (live best 96.606)
// and the rest sit in the garage at -1 live, with the session YAML of the time.

console.log('\nsynthetic: one car on track, the field in the garage');
{
  const dir = path.join(FIX, 'iracing-cap1');
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  const line = zlib
    .gunzipSync(fs.readFileSync(path.join(dir, 'frames.ndjson.gz')))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .find((o) => o.SessionNum === 0 && !o.IsReplayPlaying && o._t >= 1794305739564);
  let file = null;
  for (const s of idx.sessions) if (s.t <= line._t) file = s.file;
  const info = parseSessionInfo(decodeSessionInfo(zlib.gunzipSync(fs.readFileSync(path.join(dir, file)))));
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
  const p = new IRacingProvider({ verbose: false }, { source: new CaptureSource(dir) });
  const fr = p.buildFrame(frameOf(line), info, line._t);
  const s = fr.standings;
  const by = new Map(s.map((r) => [r.slotId, r]));
  const ses = info.sessions.find((x) => x.num === 0);
  // Of the timed field, only car 32 is in the world; the rest are in the garage.
  const timedOnTrack = s.filter((r) => !r.inPit && ses.results.some((x) => x.carIdx === r.slotId && x.fastestTime > 0)).map((r) => r.slotId);
  check('practice, only one timed car on track (car 32)', fr.session.type === 'practice' && timedOnTrack.join() === '32', `${fr.session.type} ${timedOnTrack}`);
  const leaderRes = ses.results.find((r) => r.position === 1);
  const lead = by.get(leaderRes.carIdx);
  check(`P1 (car ${leaderRes.carIdx}, in the garage) shows best ${leaderRes.fastestTime}`, lead && near(lead.bestLapSec, leaderRes.fastestTime), lead && lead.bestLapSec);
  check(`…and last ${leaderRes.lastTime}`, lead && near(lead.lastLapSec, leaderRes.lastTime), lead && lead.lastLapSec);
  const timed = s.filter((r) => r.bestLapSec > 0).length;
  const resTimed = ses.results.filter((r) => r.fastestTime > 0 && by.has(r.carIdx)).length;
  check(`every timed car has a BEST (${timed} of ${resTimed})`, timed === resTimed, `${timed}/${resTimed}`);
  const fastest = s.reduce((a, b) => (b.bestLapSec > 0 && (!a || b.bestLapSec < a.bestLapSec) ? b : a), null);
  check(`FASTEST LAP is P1's ${leaderRes.fastestTime}, not the on-track car's`, fastest && fastest.slotId === leaderRes.carIdx, fastest && `${fastest.slotId} ${fastest.bestLapSec}`);
  const second = s[1];
  check('INT on a garage car = its best − P1 best', near(second.gapToLeaderSec, second.bestLapSec - lead.bestLapSec), `${second.gapToLeaderSec}`);
  const p6 = ses.results.find((r) => r.lastTime < 0 && r.fastestTime > 0 && by.has(r.carIdx));
  if (p6) check(`car ${p6.carIdx}: results LastTime -1 → LAST stays "—"`, by.get(p6.carIdx).lastLapSec === UNKNOWN_VALUE, by.get(p6.carIdx).lastLapSec);
  check('order still P1 first (CarIdxPosition holds for garage cars)', s[0].slotId === leaderRes.carIdx, s[0].slotId);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
