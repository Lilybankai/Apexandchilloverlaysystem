#!/usr/bin/env node
/**
 * iRacing standings in a REPLAY follow the replayed moment (owner's report,
 * 2026-12: "in a replay the standings don't reflect what's on screen").
 *
 * Root cause: the live race order (liveOrder.ts) is stateful. Once the
 * chequered flag has fallen it holds every finisher at its FINISHING lap
 * count, for the rest of the session — and a replay of that race is the same
 * session, with the replayed SessionState reading Racing, so the live order
 * stayed on and every car that had taken the flag floated to the top of the
 * tower, above the cars that had not, whatever frame was on screen. The YAML results (the fallback for unscored cars, and the "retired"
 * flag) are likewise the live session's end state, not the replayed moment's.
 *
 * Synthetic over the real cap4 race (scripts/fixtures/iracing-cap4-race): the
 * whole race is driven through the provider to past the flag, then a mid-race
 * frame is shown again as a watched replay (IsReplayPlaying, ReplayFrameNumEnd
 * far behind live). The fixture holds no real replay review — iRacing's own
 * replay telemetry needs a live check.
 *
 * Run: `npm run test:iracing-replay-standings` (after `npm run build`).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { IRacingProvider, isWatchedReplay } = dist('iracing/iracingProvider.js');
const { CaptureSource } = dist('iracing/captureSource.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};

const DIR = path.join(__dirname, 'fixtures', 'iracing-cap4-race');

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

/* --- the detector ------------------------------------------------------------ */
{
  const at = (o) => isWatchedReplay(frameOf(o));
  check('live → not a replay', !at({ IsReplayPlaying: false, ReplayFrameNumEnd: 1 }));
  check('out-of-car live tail (1201 at speed 1) → not a replay',
    !at({ IsReplayPlaying: true, ReplayFrameNumEnd: 1201, ReplayPlaySpeed: 1 }));
  check('scrubbed far back → replay', at({ IsReplayPlaying: true, ReplayFrameNumEnd: 60000, ReplayPlaySpeed: 1 }));
  check('paused close to live → replay', at({ IsReplayPlaying: true, ReplayFrameNumEnd: 400, ReplayPlaySpeed: 0 }));
}

/* --- through the provider ---------------------------------------------------- */
const lines = zlib
  .gunzipSync(fs.readFileSync(path.join(DIR, 'frames.ndjson.gz')))
  .toString('utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

const src = new CaptureSource(DIR);
const p = new IRacingProvider({ verbose: false }, { source: src });
p.start();
let lastNow = 0;
let final = null;
let info = null;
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
  if (fr && fr.connected && fr.standings.length && fr.session.type === 'race') {
    final = fr;
    info = p.sessionInfo.current() || info;
  }
}
check('the race was driven past the chequered flag', final && final.session.phase !== 'green' && info,
  final && final.session.phase);

// The last live race frame after the flag: the finishing order.
const lastLive = [...lines].reverse().find((o) => o.SessionNum === 2 && o.SessionState >= 5 && !o.IsReplayPlaying);
let now = lastNow + 1000;
const liveAfter = p.buildFrame(frameOf(lastLive), info, (now += 100));
const finalOrder = liveAfter.standings.map((s) => s.slotId).join();

// A mid-race frame whose official order is not the finishing order.
const officialOrder = (o) =>
  o.CarIdxPosition.map((pos, idx) => ({ pos, idx }))
    .filter((x) => x.pos > 0 && info.drivers.some((d) => d.carIdx === x.idx && !d.isSpectator && !d.isPaceCar))
    .sort((a, b) => a.pos - b.pos)
    .map((x) => x.idx);
const mid = lines.find(
  (o, n) =>
    n > 600 &&
    o.SessionNum === 2 &&
    o.SessionState === 4 &&
    !o.IsReplayPlaying &&
    officialOrder(o).length === liveAfter.standings.length &&
    officialOrder(o).join() !== finalOrder,
);
check('found a mid-race frame whose order differs from the result', !!mid);

const asReplay = { ...mid, IsReplayPlaying: true, ReplayFrameNumEnd: 90000, ReplayPlaySpeed: 1 };
let rep;
for (let k = 0; k < 5; k++) rep = p.buildFrame(frameOf(asReplay), info, (now += 100));
const repOrder = rep.standings.map((s) => s.slotId).join();
check('replay: the tower is the replayed moment’s order (CarIdxPosition)', repOrder === officialOrder(mid).join(),
  `${repOrder} vs official ${officialOrder(mid).join()} (final ${finalOrder})`);
check('replay: …not the finishing order', repOrder !== finalOrder, repOrder);
check('replay: positions are 1..N in that order', rep.standings.every((s, n) => s.position === n + 1));
check('replay: the frame says replay', rep.replay === true || rep.session.replay === true || JSON.stringify(rep).includes('"replay":true'));

// Without the replay flag the same mid-race frame is read live, i.e. with the
// finishers held at their final laps — the bug's own output, kept here so the
// test shows what it guards against.
const asLive = p.buildFrame(frameOf(mid), info, (now += 100));
const asLiveOrder = asLive.standings.map((s) => s.slotId).join();
check('(the same frame read as LIVE keeps the finishers latched — what replays used to show)',
  asLiveOrder !== officialOrder(mid).join(), asLiveOrder);

// Scrub: two different replayed moments in a row each show their own order.
const mid2 = lines.find(
  (o, n) =>
    n > lines.indexOf(mid) + 200 &&
    o.SessionNum === 2 &&
    o.SessionState === 4 &&
    !o.IsReplayPlaying &&
    officialOrder(o).length === liveAfter.standings.length &&
    officialOrder(o).join() !== officialOrder(mid).join(),
);
if (mid2) {
  p.buildFrame(frameOf(asReplay), info, (now += 100));
  const r2 = p.buildFrame(frameOf({ ...mid2, IsReplayPlaying: true, ReplayFrameNumEnd: 80000, ReplayPlaySpeed: 1 }), info, (now += 100));
  check('replay scrub: the next moment shows its own order at once',
    r2.standings.map((s) => s.slotId).join() === officialOrder(mid2).join(),
    `${r2.standings.map((s) => s.slotId).join()} vs ${officialOrder(mid2).join()}`);
} else {
  check('found a second mid-race frame to scrub to', false);
}

// Back to live after the flag: the finishing order again (the flag's lap
// counts are live state and survived the replay).
const back = p.buildFrame(frameOf(lastLive), info, (now += 100));
check('back to live: the finishing order again', back.standings.map((s) => s.slotId).join() === finalOrder,
  `${back.standings.map((s) => s.slotId).join()} vs ${finalOrder}`);

// The YAML's end-of-session results are not the replayed moment's.
{
  const info2 = JSON.parse(JSON.stringify(info));
  const race = info2.sessions.find((s) => s.num === 2);
  const someone = officialOrder(mid)[2];
  let r = race.results.find((x) => x.carIdx === someone);
  if (!r) race.results.push((r = { carIdx: someone, position: 3, classPosition: 3, lapsComplete: 0, fastestTime: -1, lastTime: -1, reasonOutId: 0, reasonOutStr: '', lapsLed: 0, fastestLap: -1, incidents: 0 }));
  r.reasonOutId = 1;
  r.reasonOutStr = 'Disconnected';
  const lv = p.buildFrame(frameOf(lastLive), info2, (now += 100));
  check('live: a car the results mark out is retired', lv.standings.find((s) => s.slotId === someone).retired === true);
  const rp = p.buildFrame(frameOf(asReplay), info2, (now += 100));
  check('replay: the live result’s retirement is not painted on the replayed moment',
    rp.standings.find((s) => s.slotId === someone).retired !== true);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
