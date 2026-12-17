/**
 * scripts/fixtures/fake-myffb.js — a stand-in for `MyFFB.exe --apex`.
 * -----------------------------------------------------------------------------
 * Speaks the NDJSON protocol of docs/wheel-contract.md (sections 1–3) so
 * scripts/test-wheel.js can drive electron/wheel.js without a wheel, vJoy or
 * the real MyFFB. Behaviour is picked by FAKE_MYFFB_MODE:
 *
 *   normal    hello, settings, status at FAKE_STATUS_MS (default 100 ms);
 *             answers set / listWheels / calibrate / record; exits 0 on quit
 *             or stdin EOF — the contract's safety path
 *   split     as normal, but the opening lines arrive in fragments, two lines
 *             share one write, and line endings are CRLF
 *   crash     hello, then exit FAKE_EXIT_CODE (default 7)
 *   already   hello { ok:false, error:"already-running" }, exit 3
 *   stubborn  as normal, but ignores quit and stdin EOF (must be killed)
 *
 * FAKE_GAME sets the game its status reports (default "none"); `enable`
 * commands set the `enabled` its status reports, as the real one does.
 * Like MyFFB 1.2.0 its `wheel` is { open, held, name }: held only while the
 * game is LMU (the real one lets go of the wheel outside LMU so other games
 * keep their own force feedback). FAKE_GAME=iracing plays a MyFFB from before
 * 1.2.0, which could report iRacing (and held the wheel whenever open).
 *
 * Every line received, plus the argv, is appended to FAKE_MYFFB_LOG (if set)
 * as JSON, one per line, so the test can see what was forwarded.
 */

'use strict';

const fs = require('node:fs');

const mode = process.env.FAKE_MYFFB_MODE || 'normal';
const logFile = process.env.FAKE_MYFFB_LOG || '';
const statusMs = Number(process.env.FAKE_STATUS_MS) || 100;
const calibrateMode = process.env.FAKE_CALIBRATE || 'ok';
const game = process.env.FAKE_GAME || 'none';
let enabled = true; // MyFFB's "FFB enabled" starts on (contract §2)

function record(obj) {
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, `${JSON.stringify(obj)}\n`);
  } catch {
    /* the test reads what it can */
  }
}
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);

record({ type: '_argv', argv: process.argv.slice(2), pid: process.pid });

const settings = {
  ffbGain: 0.42,
  masterLimit: 0.3,
  invert: false,
  dirSign: 0,
  deviceGuid: '',
  deviceMatch: '',
  baseRotation: 900,
};

if (mode === 'already') {
  out({ type: 'hello', ok: false, error: 'already-running' });
  process.exitCode = 3;
  return;
}

if (mode === 'crash') {
  out({ type: 'hello', ok: true, protocol: 1, version: 'fake', newUser: false });
  process.stderr.write('fake MyFFB: about to fall over\n');
  setTimeout(() => process.exit(Number(process.env.FAKE_EXIT_CODE) || 7), 30);
  return;
}

const hello = { type: 'hello', ok: true, protocol: 1, version: 'fake-1.0', newUser: true };
if (mode === 'split') {
  const text = `${JSON.stringify(hello)}\r\n`;
  const cut1 = 7;
  const cut2 = Math.floor(text.length / 2);
  process.stdout.write(text.slice(0, cut1));
  setTimeout(() => process.stdout.write(text.slice(cut1, cut2)), 40);
  setTimeout(() => {
    // The rest of hello AND two whole lines in one write.
    process.stdout.write(
      text.slice(cut2) +
        `${JSON.stringify({ type: 'settings', settings })}\r\n` +
        `${JSON.stringify({ type: 'wheels', list: [{ name: 'Fake Base', guid: '{F}', selected: true }] })}\r\n` +
        'this line is not json\r\n',
    );
  }, 80);
} else {
  out(hello);
  out({ type: 'settings', settings });
}

let tick = 0;
const held = game !== 'none'; // 1.2.0: held only in LMU; an older MyFFB ('iracing') held it always
const timer = setInterval(() => {
  tick += 1;
  out({
    type: 'status',
    game,
    connected: game !== 'none',
    onTrack: false,
    active: false,
    enabled,
    reason: !enabled
      ? "'FFB enabled' is unticked"
      : game === 'none'
        ? 'waiting for Le Mans Ultimate (wheel left free for other games)'
        : 'not in a car',
    calibrated: settings.dirSign !== 0,
    wheel: { open: true, held, name: 'Fake Base', fxRestarts: 0 },
    tick,
  });
}, statusMs);

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl);
    buf = buf.slice(nl + 1);
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    record(msg);
    switch (msg.type) {
      case 'set':
        settings[msg.key] = msg.value;
        out({ type: 'settings', settings });
        break;
      case 'enable':
        if (typeof msg.on === 'boolean') enabled = msg.on;
        break;
      case 'listWheels':
        out({ type: 'wheels', list: [{ name: 'Fake Base', guid: '{F}', selected: true }] });
        break;
      case 'calibrate':
        // FAKE_CALIBRATE: ok (default) | silent (never answers) | die (exits 9) | didnt-move
        //   | busy (1.2.0: another app holds the wheel's force feedback)
        if (calibrateMode === 'silent') break;
        if (calibrateMode === 'die') {
          clearInterval(timer);
          process.exit(9);
        }
        if (calibrateMode === 'didnt-move') {
          out({ type: 'calibration', ok: false, error: 'wheel-didnt-move' });
          break;
        }
        if (calibrateMode === 'busy') {
          out({ type: 'calibration', ok: false, error: 'wheel-busy' });
          break;
        }
        settings.dirSign = 1;
        out({ type: 'calibration', ok: true, dirSign: 1 });
        out({ type: 'settings', settings });
        break;
      case 'record':
        out({ type: 'recorded', path: `C:\\fake\\logs\\rec-${msg.seconds}s.csv` });
        break;
      case 'quit':
        if (mode !== 'stubborn') {
          clearInterval(timer);
          process.exit(0);
        }
        break;
      default:
        break;
    }
  }
});
process.stdin.on('end', () => {
  record({ type: '_eof' });
  if (mode !== 'stubborn') {
    clearInterval(timer);
    process.exit(0);
  }
});
