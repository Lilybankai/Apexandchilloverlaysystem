#!/usr/bin/env node
/**
 * Records a FULL-RATE iRacing capture — every 60 Hz tick — in the format
 * `telemetry/iracing/captureSource.ts` replays (frames.ndjson.gz +
 * session-<n>.yaml.gz + index.json), for checking the coaching features
 * (lap traces, the driven line, the lap handed over at the line, the ghost) at
 * the rate the sim really publishes. The committed fixtures were sampled at
 * ~3 Hz, which proves which variables exist but nothing about timing.
 *
 *   npm run build && node scripts/capture-iracing.js <outDir> [--minutes N]
 *
 * Stop with Ctrl+C (or after --minutes, default 30). Only the variables the
 * provider reads are kept (CORE + the CarIdx arrays). The output holds the
 * session YAML as iRacing wrote it — names and customer ids included — so it
 * is NEVER to be committed: cut a fixture out of it with
 * scripts/make-iracing-fixture.js, which anonymises.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const args = process.argv.slice(2);
const outDir = args.find((a) => !a.startsWith('--'));
const mi = args.indexOf('--minutes');
const minutes = mi >= 0 ? Number(args[mi + 1]) : 30;
if (!outDir) {
  console.error('usage: node scripts/capture-iracing.js <outDir> [--minutes N]');
  process.exit(2);
}
const { LiveIrsdkSource } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'irsdk.js'));

/** What the provider and the coaching code read (make-iracing-fixture.js KEEP, minus the bookkeeping). */
const CORE = [
  'SessionNum', 'SessionUniqueID', 'SessionState', 'SessionFlags', 'SessionTime', 'SessionTimeRemain',
  'SessionLapsRemainEx', 'PlayerCarIdx', 'CamCarIdx', 'IsOnTrack', 'IsReplayPlaying', 'ReplayFrameNumEnd', 'ReplayPlaySpeed',
  'TrackTempCrew', 'TrackTemp', 'AirTemp', 'Precipitation', 'TrackWetness', 'Skies', 'RelativeHumidity', 'WindVel',
  'FuelLevel', 'OnPitRoad', 'PlayerCarInPitStall', 'PlayerTrackSurface', 'LapCompleted', 'LapDistPct', 'LapDist', 'Speed',
  'LapBestLapTime', 'LapLastLapTime', 'LapCurrentLapTime', 'LapDeltaToBestLap', 'LapDeltaToBestLap_OK',
  'LapDeltaToSessionBestLap', 'LapDeltaToSessionBestLap_OK', 'LapDeltaToOptimalLap', 'LapDeltaToOptimalLap_OK',
  'Gear', 'RPM', 'VelocityX', 'VelocityY', 'VelocityZ', 'Yaw', 'YawNorth', 'CarLeftRight',
  'Throttle', 'Brake', 'ThrottleRaw', 'BrakeRaw', 'Clutch', 'SteeringWheelAngle', 'SteeringWheelAngleMax', 'BrakeABSactive',
  'PitstopActive', 'EngineWarnings', 'PlayerCarMyIncidentCount', 'PlayerTireCompound', 'LatAccel', 'LongAccel', 'VertAccel',
  'YawRate', 'PitchRate', 'RollRate', 'Pitch', 'Roll', 'PitsOpen', 'PlayerCarTowTime',
  'dcTractionControl', 'dcABS', 'dcBrakeBias',
];
for (const c of ['LF', 'RF', 'LR', 'RR']) for (const s of ['tempCL', 'tempCM', 'tempCR', 'wearL', 'wearM', 'wearR', 'coldPressure']) CORE.push(c + s);
const CARIDX = [
  'CarIdxPosition', 'CarIdxClassPosition', 'CarIdxLapCompleted', 'CarIdxLapDistPct', 'CarIdxTrackSurface', 'CarIdxOnPitRoad',
  'CarIdxBestLapTime', 'CarIdxLastLapTime', 'CarIdxF2Time', 'CarIdxEstTime', 'CarIdxGear', 'CarIdxRPM', 'CarIdxTireCompound',
];

fs.mkdirSync(outDir, { recursive: true });
const gz = zlib.createGzip({ level: 6 });
gz.pipe(fs.createWriteStream(path.join(outDir, 'frames.ndjson.gz')));
const sessions = [];
const src = new LiveIrsdkSource();
if (!src.available) {
  console.error('shared memory is not readable on this platform');
  process.exit(1);
}

let lastTick = -1;
let lastInfo = -1;
let frames = 0;
let skipped = 0;
const started = Date.now();

function value(f, name) {
  const n = f.count(name);
  if (n === 0) return undefined;
  if (n === 1) return f.num(name);
  const a = new Array(n);
  for (let i = 0; i < n; i++) a[i] = f.num(name, i);
  return a;
}

function step() {
  if (!src.isOpen() && !src.open()) return;
  if (!src.connected()) return;
  const info = src.sessionInfoUpdate();
  if (info !== lastInfo) {
    const yaml = src.readSessionInfo();
    if (yaml) {
      lastInfo = info;
      const file = `session-${info}.yaml.gz`;
      fs.writeFileSync(path.join(outDir, file), zlib.gzipSync(Buffer.from(yaml.toString('latin1'), 'utf8')));
      sessions.push({ file, t: Date.now() });
    }
  }
  const f = src.read();
  if (!f || f.tick === lastTick) return;
  if (lastTick >= 0 && f.tick > lastTick + 1) skipped += f.tick - lastTick - 1;
  lastTick = f.tick;
  const row = { _t: Date.now(), _tick: f.tick, _status: 1 };
  for (const k of CORE) {
    const v = value(f, k);
    if (v !== undefined) row[k] = v;
  }
  for (const k of CARIDX) {
    const v = value(f, k);
    if (v !== undefined) row[k] = v;
  }
  gz.write(`${JSON.stringify(row)}\n`);
  frames++;
}

function finish() {
  clearInterval(timer);
  fs.writeFileSync(path.join(outDir, 'index.json'), JSON.stringify({ source: 'capture-iracing', frames, sessions }, null, 1));
  gz.end(() => {
    console.log(`\n${frames} frames (${skipped} ticks missed), ${sessions.length} session revisions → ${outDir}`);
    process.exit(0);
  });
}

// 4 ms: well inside a 16.7 ms tick, so none is missed on a quiet machine.
const timer = setInterval(() => {
  try {
    step();
  } catch (err) {
    console.error(err && err.message);
  }
  if (Date.now() - started > minutes * 60000) finish();
}, 4);
setInterval(() => process.stdout.write(`\r${frames} frames, ${skipped} missed, ${sessions.length} yaml   `), 2000).unref();
process.on('SIGINT', finish);
console.log(`recording iRacing at full rate to ${outDir} (Ctrl+C to stop, ${minutes} min max)`);
