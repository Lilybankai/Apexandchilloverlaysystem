#!/usr/bin/env node
/**
 * The RaceRoom shared-memory reader, run INSIDE ELECTRON's main process.
 *
 * Why this exists: the iRacing reader once shipped wrapping its mapping with
 * `koffi.view` — fine in plain Node, a FATAL napi error inside Electron's V8
 * memory cage (the app vanished the moment a driver chose iRacing). The R3E
 * reader copies the mapping out with RtlMoveMemory instead; this test proves
 * it in the real runtime. It builds a fake `$R3E` mapping under a PRIVATE name
 * (a running RaceRoom is never touched), fills it with one anonymised record of
 * the committed capture fixture, then opens it with the real `LiveR3eSource`
 * and polls the real `R3eProvider` against it — in Electron.
 *
 * Run: `npm run test:r3e-electron` (needs `npm run build` first). Windows only;
 * elsewhere it reports a skip. Invoked with plain node it re-launches itself
 * under Electron and relays the result (electron.exe is a GUI-subsystem binary
 * on Windows; its own stdout never reaches the terminal).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');

const LOG = path.join(os.tmpdir(), `apex-r3e-electron-${process.pid}.log`);

if (!process.versions.electron) {
  if (process.platform !== 'win32') {
    console.log('test-r3e-electron: skipped (Windows only)');
    process.exit(0);
  }
  const { spawnSync } = require('child_process');
  const electron = require('electron'); // path to electron.exe when required from node
  const log = path.join(os.tmpdir(), `apex-r3e-electron-run-${Date.now()}.log`);
  // ELECTRON_RUN_AS_NODE must be ABSENT, not empty: any value makes electron.exe
  // a plain node, where `require('electron')` is a path and there is no app.
  const env = { ...process.env, APEX_R3E_TEST_LOG: log };
  delete env.ELECTRON_RUN_AS_NODE;
  const r = spawnSync(electron, [__filename], { env, timeout: 60000 });
  const out = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  process.stdout.write(out || '(no output: electron did not run the test)\n');
  try {
    fs.unlinkSync(log);
  } catch {
    /* ignore */
  }
  const ok = r.status === 0 && /\b0 failed\b/.test(out);
  if (!ok && r.signal) console.log(`electron killed by ${r.signal}`);
  if (!ok && r.status !== 0) console.log(`electron exit code ${r.status} (a fatal native error exits non-zero with no log line)`);
  process.exit(ok ? 0 : 1);
}

/* ------------------------------ inside Electron ---------------------------- */
const { app } = require('electron');
const logFile = process.env.APEX_R3E_TEST_LOG || LOG;
const log = (m) => fs.appendFileSync(logFile, m + '\n');
setTimeout(() => {
  log('TIMEOUT');
  app.exit(3);
}, 45000);

const dist = (p) => require(path.join(__dirname, '..', 'dist', 'telemetry', p));
let passed = 0;
let failed = 0;
const check = (name, cond, detail) => {
  if (cond) passed++;
  else failed++;
  log(`  ${cond ? 'ok  ' : 'FAIL'}  ${name}${cond ? '' : `   [${detail}]`}`);
};

app.whenReady().then(() => {
  try {
    run();
  } catch (e) {
    failed++;
    log(`  FAIL  threw: ${e && e.stack}`);
  }
  log(`${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
});

function run() {
  log(`test-r3e-electron (electron ${process.versions.electron})`);
  const koffi = require('koffi');
  const k32 = koffi.load('kernel32.dll');
  const CreateFileMappingW = k32.func(
    'void* __stdcall CreateFileMappingW(intptr_t, void*, uint32, uint32, uint32, str16)',
  );
  const MapViewOfFile = k32.func('void* __stdcall MapViewOfFile(void*, uint32, uint32, uint32, size_t)');
  const UnmapViewOfFile = k32.func('bool __stdcall UnmapViewOfFile(void*)');
  const CloseHandle = k32.func('bool __stdcall CloseHandle(void*)');
  const write = k32.func('void __stdcall RtlMoveMemory(uintptr_t dst, void *src, size_t len)');

  const L = dist('r3e/r3eLayout.js');
  const { LiveR3eSource, r3eNum, r3eHeader, r3eInSession } = dist('r3e/r3eMem.js');
  const { R3eCaptureSource } = dist('r3e/captureSource.js');
  const { R3eProvider } = dist('r3e/r3eProvider.js');
  const { R3eData, parseR3eData } = dist('r3e/r3eData.js');

  /* ---- one real (anonymised) Leaderboard Challenge record ---- */
  const cap = new R3eCaptureSource(path.join(__dirname, 'fixtures', 'r3e-quali.bin.gz'));
  const img = cap.recordAt(100);
  check('fixture record loaded', !!img && img.length === L.R3E_SHARED_SIZE, img && img.length);

  // RaceRoom's region is 45 056 bytes (the struct rounded up to pages).
  const SIZE = 45056;
  const name = `Local\\ApexR3eTest-${process.pid}`;
  const h = CreateFileMappingW(-1, null, 4 /* PAGE_READWRITE */, 0, SIZE, name);
  check('created a private test mapping', !!h, 'CreateFileMappingW failed');
  const view = MapViewOfFile(h, 0xf001f, 0, 0, SIZE);
  check('mapped it for writing', !!view, 'MapViewOfFile failed');
  const base = koffi.address(view);
  write(base, img, img.length);
  const put = (off, buf) => write(base + BigInt(off), buf, buf.length);
  const i32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v, 0);
    return b;
  };
  const f32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v, 0);
    return b;
  };

  /* ---- the real reader ---- */
  const src = new LiveR3eSource(name);
  check('LiveR3eSource.open() inside Electron', src.open() === true, 'open() returned false');
  const b = src.read();
  check('read() returned a copy of the struct', !!b && b.length >= L.R3E_SHARED_SIZE, b && b.length);
  if (b) {
    check('header v3.6 through the mapping', !!r3eHeader(b) && r3eNum(b, 'version_major') === 3 && r3eNum(b, 'version_minor') === 6);
    check('in session', r3eInSession(b) === true);
    check('f32 field matches the record (layout_length)', Math.abs(r3eNum(b, 'layout_length') - r3eNum(img, 'layout_length')) < 1e-3, r3eNum(b, 'layout_length'));
    check('i32 field matches the record (num_cars)', r3eNum(b, 'num_cars') === r3eNum(img, 'num_cars'), r3eNum(b, 'num_cars'));
  }

  // The game changes the struct: the next read must see it (a copy per read, not a stale snapshot).
  const ticks = r3eNum(img, 'player.game_simulation_ticks');
  put(L.R3E['car_speed'].o, f32(55.5));
  put(L.R3E['player.game_simulation_ticks'].o, i32(ticks + 1));
  const b2 = src.read();
  check('a new tick is read fresh', !!b2 && Math.abs(r3eNum(b2, 'car_speed') - 55.5) < 1e-4, b2 && r3eNum(b2, 'car_speed'));
  src.close();

  /* ---- the real provider, polled the way the server polls it ---- */
  const data = new R3eData();
  data.setTables(parseR3eData({ classes: { 1710: { Id: 1710, Name: 'Super Touring', PerformanceIndex: 353 } } }));
  const p = new R3eProvider({ verbose: false }, { source: new LiveR3eSource(name), data });
  p.start();
  let fr = null;
  for (let i = 0; i < 5; i++) {
    put(L.R3E['player.game_simulation_ticks'].o, i32(ticks + 2 + i));
    fr = p.poll(Date.now() + i * 33, 33);
  }
  check('provider polled inside Electron', !!fr, 'no frame');
  check('frame is RaceRoom and connected', !!fr && fr.source === 'r3e' && fr.connected === true && p.isConnected(), fr && `${fr.source}/${fr.connected}`);
  check('the LBC ghost is dropped: one standings row', !!fr && fr.standings.length === 1, fr && fr.standings.length);
  const me = fr && fr.standings.find((s) => s.isPlayer);
  check('player row with the class name', !!me && me.carClass === 'Super Touring', me && me.carClass);
  check('speed from the mapping (55.5 m/s)', !!fr && Math.abs(fr.player.speedKph - 55.5 * 3.6) < 1, fr && fr.player.speedKph);

  // Back to the menus: game_mode / num_cars -1 → the demo, not connected.
  put(L.R3E['game_mode'].o, i32(-1));
  put(L.R3E['num_cars'].o, i32(-1));
  put(L.R3E['player.game_simulation_ticks'].o, i32(ticks + 50));
  const fm = p.poll(Date.now() + 500, 33);
  check('menus → not connected', fm.connected === false && p.isConnected() === false, `${fm.connected}`);
  p.stop();

  UnmapViewOfFile(view);
  CloseHandle(h);
}
