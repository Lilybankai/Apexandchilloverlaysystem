/**
 * scripts/test-engineer-radio-replay.js — the iRacing radio, end to end, on
 * REAL captures (plain node, `npm run test:engineer-radio-replay` after a build).
 *
 * Carl, 2026-12-28, racing iRacing: "race engineer doesn't seem to say much".
 * scripts/replay-engineer-radio.js replays a whole capture through the app's
 * own path (provider → EngineerService.handleFrame → trigger engine → readouts
 * dial → radio gate → the one held line) with his settings, and this suite pins
 * what it found:
 *
 *  1. The session identity on iRacing is the sim's session id, not the car
 *     count: every driver joining an open practice used to read as a NEW
 *     session and wiped the engineer (iracing-cap1: 8 identities for 3
 *     sessions; Carl's Red Bull Ring practice: 11 in six minutes, and a
 *     practice PB lost to a join four seconds after the line).
 *  2. iRacing's damage news (the meatball / tow, a contact's incident points)
 *     gets LMU's crash rule: said at once while the car is crawling or parked,
 *     not held for a straight it never finds (iracing-cap4-race: the tow call
 *     waited behind a held brake at 0 km/h, the late "plus four, contact" died
 *     in the hold).
 *  3. LMU keeps its old session key (the car count) — unchanged.
 */
'use strict';

const path = require('node:path');
const { runRadioReplay } = require('./replay-engineer-radio');
const { sessionKeyOf } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'triggers.js'));

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};
const fx = (name) => path.join(__dirname, 'fixtures', name);
const said = (c) => c.fate === 'spoken' || c.fate === 'late';

/* -------------------------------------------------------------------------- */
console.log('\n1) Session identity');
{
  const ir = (numCars, sessionId) => ({
    source: 'iracing',
    session: { track: 'Red Bull Ring', type: 'practice', numCars, ...(sessionId ? { sessionId } : {}) },
  });
  check('iRacing: a driver joining is the same session', sessionKeyOf(ir(44, 'ir-7-0')) === sessionKeyOf(ir(45, 'ir-7-0')));
  check('iRacing: a new SessionNum is a new session', sessionKeyOf(ir(20, 'ir-7-0')) !== sessionKeyOf(ir(20, 'ir-7-1')));
  check('iRacing without a session id falls back to the car count', sessionKeyOf(ir(44)) !== sessionKeyOf(ir(45)));
  const lmu = (numCars) => ({ source: 'lmu', session: { track: 'Spa', type: 'race', numCars, sessionId: 'x' } });
  check('LMU keeps the car count in its key (unchanged)', sessionKeyOf(lmu(24)) !== sessionKeyOf(lmu(25)) && sessionKeyOf(lmu(24)) === 'lmu|Spa|race|24');

  const r = runRadioReplay({ dir: fx('iracing-cap1') });
  check('iracing-cap1 (practice with joins, qualifying, race): 3 session identities, not 8', r.sessionKeys.length === 3, r.sessionKeys.join(' / '));
  const start = r.calls.find((c) => c.kind === 'raceStart');
  check('…the race start still called, from the grid slot', start && said(start) && /P2/.test(start.text), start && start.text);
  const grid = r.calls.find((c) => c.kinds.includes('qualiGrid'));
  check('…and the qualifying run summary', grid && said(grid), grid && grid.text);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) iRacing damage calls get the crash rule (iracing-cap4-race, Carl\'s settings)');
{
  const r = runRadioReplay({ dir: fx('iracing-cap4-race') });
  const of = (pred) => r.calls.filter(pred);
  const tow = of((c) => c.kind === 'irRepair' && /tow/i.test(c.text));
  check('the tow call is said at once (car parked, brake held)', tow.length === 1 && tow[0].fate === 'spoken', tow.map((c) => `${c.fate} ${JSON.stringify(c.reasons)}`).join(' | '));
  const meat = of((c) => c.kind === 'irRepair' && /meatball/i.test(c.text));
  check('the meatball is said at once', meat.length === 1 && meat[0].fate === 'spoken', meat.map((c) => c.fate).join(' | '));
  const contact = of((c) => c.kind === 'irIncident' && /contact/i.test(c.text));
  check('the late "plus four, contact" is said (it used to expire in the hold)', contact.length === 1 && said(contact[0]), contact.map((c) => `${c.fate} ${JSON.stringify(c.reasons)}`).join(' | '));
  const lost = of((c) => !said(c));
  check('at most one of the race\'s calls is lost (was 2 of 16)', lost.length <= 1, lost.map((c) => `${c.t}s ${c.kind} ${c.fate}`).join(' | ') || 'none');
  check('the chequer is said with the result', of((c) => c.kind === 'checkered' && said(c) && /P9/.test(c.text)).length === 1);
  check('nothing filtered by the readouts dial on standard', of((c) => c.fate === 'filtered').length === 0);
}

/* -------------------------------------------------------------------------- */
console.log('\n3) The incidents race keeps every call (iracing-cap2-dq)');
{
  const r = runRadioReplay({ dir: fx('iracing-cap2-dq') });
  check('every call raised is said', r.calls.length > 0 && r.calls.every(said), r.calls.filter((c) => !said(c)).map((c) => `${c.kind} ${c.fate}`).join(' | ') || `${r.calls.length} said`);
  const dq = r.calls.find((c) => c.kind === 'penalty');
  check('…the DQ among them', dq && said(dq) && /DQ/.test(dq.text), dq && dq.text);
}

/* -------------------------------------------------------------------------- */
console.log('\n4) An incident on the formation lap cannot cost the start call (iracing-cap1)');
{
  // Carl's Red Bull Ring race, 2026-12-28: "Plus one, off track" 3 s before the
  // green took the 15 s global gate and the start call went stale unsaid. The
  // capture is his (not a fixture), so the same moment is staged on cap1's
  // start: the same incident call, SAID 3 s before its green flag (the start
  // cue goes out a 1.5 s coalesce window after the flag; so does the incident).
  const { CaptureSource } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'captureSource.js'));
  const { IRacingProvider } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'iracingProvider.js'));
  const { EngineerTriggers } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'triggers.js'));
  const run = (injectAt) => {
    const src = new CaptureSource(fx('iracing-cap1'));
    const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
    p.start();
    const trig = new EngineerTriggers();
    const cues = [];
    let last = 0;
    let injected = false;
    while (!src.done()) {
      const t = src.peekTime();
      const now = Number.isFinite(t) ? t : last + 100;
      last = now;
      let fr;
      try {
        fr = p.poll(now, 100);
      } catch {
        continue;
      }
      if (!fr.connected) continue;
      if (injectAt !== undefined && !injected && now >= injectAt) {
        trig.offer('irIncident', now, '+1x (offTrack) — 1/17', { added: 1, points: 1, limit: 17, type: 'offTrack' });
        injected = true;
      }
      const cue = trig.update(fr, now);
      if (cue) cues.push({ now, kinds: cue.triggers.map((x) => x.kind) });
    }
    return cues;
  };
  const green = run().find((c) => c.kinds.includes('raceStart'));
  check('cap1 has its start call', !!green);
  const cues = green ? run(green.now - 6000) : [];
  const inc = cues.find((c) => c.kinds.includes('irIncident') && !c.kinds.includes('raceStart'));
  const start = cues.find((c) => c.kinds.includes('raceStart'));
  check('the staged incident is called before the green', !!inc, inc && `${Math.round((green.now - inc.now) / 100) / 10} s before`);
  check('…and the start is STILL called, inside the 15 s gate', !!start && start.now - green.now < 2000, start ? `${Math.round((start.now - inc.now) / 100) / 10} s after the incident` : 'dropped');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
