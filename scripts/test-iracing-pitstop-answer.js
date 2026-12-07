/**
 * "What's the planned stop" on iRacing (plain node, run with
 * `npm run test:iracing-pitstop-answer` after a build).
 *
 * iRacing publishes no stop LENGTH, but it does publish the pit menu as booked
 * (`PitSvFlags`, `PitSvFuel`) and the repair flags — the answer is what the
 * crew will do. Checked on scripted pit-service blocks (full service, nothing
 * booked, fuel only, a mandatory repair, no data, mid-stop, just done), then
 * over the MEASURED cap4 crash -> tow -> 40.3 s stop timeline (menu 0x6F: four
 * tyres, tear-off, fast repair, autofuel; repair owed) run through the real
 * IrPitTracker and asked through EngineerCommands on a real cap4 race frame.
 */
const path = require('path');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { iracingAnswer, LMU_ONLY_INTENTS } = dist('irEngineerAnswers.js');
const { EngineerCommands } = dist('engineerCommands.js');
const { IrPitTracker } = dist('iracing/irPit.js');
const { UNKNOWN_VALUE } = dist('types.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

const IDS = ['lf', 'rf', 'lr', 'rr', 'fuel', 'tearoff', 'fastRepair'];
/** A pit-service block with `on` ticked (or in the given per-id states). */
function service(on, o = {}) {
  const st = typeof on === 'object' && !Array.isArray(on) ? on : Object.fromEntries(on.map((id) => [id, 'requested']));
  return {
    items: IDS.map((id) => ({ id, label: id.toUpperCase(), state: st[id] || 'off' })),
    fuelAddL: UNKNOWN_VALUE,
    autoFuel: false,
    pressuresKpa: [UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE, UNKNOWN_VALUE],
    status: 'none',
    active: false,
    elapsedSec: UNKNOWN_VALUE,
    lastStopSec: UNKNOWN_VALUE,
    ...o,
  };
}
function repair(o = {}) {
  return {
    required: 'none',
    meatball: false,
    repairSec: UNKNOWN_VALUE,
    optionalRepairSec: UNKNOWN_VALUE,
    fastRepairsLeft: UNKNOWN_VALUE,
    fastRepairsUsed: UNKNOWN_VALUE,
    fastRepairQueued: false,
    towSec: 0,
    ...o,
  };
}
const frame = (pitService, rep) => ({
  source: 'iracing',
  session: { type: 'race', phase: 'green', flag: 'none' },
  standings: [],
  player: { ...(pitService ? { pitService } : {}), ...(rep ? { repair: rep } : {}) },
});
const ask = (ps, rep) => iracingAnswer('pitStop', frame(ps, rep));

console.log('\n0) The planning wordings reach the phrase list (never the cloud)');
{
  const { matchGrammarText } = require('../electron/engineer');
  for (const q of ["what's the planned stop", 'whats booked', "what's the stop plan", 'pit service', 'pit stop']) {
    check(`"${q}" → pitStop`, matchGrammarText(q) === 'pitStop', String(matchGrammarText(q)));
  }
  check('"pit window" still the window', matchGrammarText('pit window') === 'pitWindow');
  check('"when do we pit" still the window', matchGrammarText('when do we pit') === 'pitWindow');
  check('"stop saving" still the fuel target', matchGrammarText('stop saving') === 'fuelTargetOff');
}

console.log('\n1) The pit menu as booked');
{
  check('pitStop is off the LMU-only list', !LMU_ONLY_INTENTS.has('pitStop'));
  check('…and the rest of the list is untouched', ['energy', 'brakes', 'brakeBias', 'tractionControl', 'sectors'].every((i) => LMU_ONLY_INTENTS.has(i)));

  let a = ask(service(IDS, { fuelAddL: 52.3 }));
  check('full service: "Next stop: four tyres, 52 litres, tear-off, fast repair."', a.ok && a.text === 'Next stop: four tyres, 52 litres, tear-off, fast repair.', a.text);

  a = ask(service([]));
  check('nothing booked: "Nothing booked — no fuel, no tyres."', a.ok && a.text === 'Nothing booked — no fuel, no tyres.', a.text);

  a = ask(service(['fuel'], { fuelAddL: 30 }));
  check('fuel only: litres and "no tyres"', a.ok && a.text === 'Next stop: no tyres, 30 litres.', a.text);

  a = ask(service(['lf', 'rf', 'lr', 'rr']));
  check('tyres only: "four tyres, no fuel"', a.ok && a.text === 'Next stop: four tyres, no fuel.', a.text);

  a = ask(service(['lf', 'rf', 'fuel'], { autoFuel: true }));
  check('fronts + autofuel named as such', a.ok && a.text === 'Next stop: front tyres, autofuel.', a.text);

  a = ask(service(['rf', 'rr', 'fuel'], { fuelAddL: 0 }));
  check('fuel ticked at 0 L is no fuel', a.ok && a.text === 'Next stop: right-side tyres, no fuel.', a.text);

  a = ask(service(['lf', 'rf', 'lr', 'rr'], { autoFuel: true }));
  check('fuel box clear with autofuel on is not "no fuel"', a.ok && a.text === 'Next stop: four tyres, autofuel on.', a.text);

  a = ask(service([], { autoFuel: true }));
  check('nothing booked, autofuel on', a.ok && a.text === 'Nothing booked — no tyres, autofuel on.', a.text);

  a = ask(service(['tearoff']));
  check('tear-off alone is still a booked stop', a.ok && a.text === 'Next stop: tear-off.', a.text);
}

console.log('\n2) Repairs');
{
  let a = ask(service(['fuel'], { fuelAddL: 20 }), repair({ required: 'mandatory', meatball: true, fastRepairsLeft: 1 }));
  check('mandatory repair, fast repair not ticked: owed + how many left', a.ok && a.text === 'Next stop: no tyres, 20 litres. Mandatory repairs owed. One fast repair left — tick one.', a.text);

  a = ask(service(['fastRepair']), repair({ required: 'mandatory', fastRepairQueued: true, repairSec: 95.4 }));
  check('mandatory repair with the fast repair ticked', a.ok && a.text === 'Next stop: fast repair. Mandatory repairs owed, about 95 seconds — the fast repair covers it.', a.text);

  a = ask(service([]), repair({ required: 'mandatory', fastRepairsLeft: 0 }));
  check('nothing booked but repairs owed, none fast left', a.ok && a.text === 'Nothing booked — no fuel, no tyres. Mandatory repairs owed. No fast repairs left.', a.text);

  a = ask(service([]), repair({ required: 'mandatory', fastRepairsUnlimited: true }));
  check('unlimited fast repairs', a.ok && /Fast repairs are unlimited/.test(a.text), a.text);

  a = ask(service(['lf', 'rf', 'lr', 'rr']), repair({ required: 'optional' }));
  check('optional repair mentioned, not as mandatory', a.ok && a.text === 'Next stop: four tyres, no fuel. Optional repairs available.', a.text);

  a = ask(service(['fuel'], { fuelAddL: 10 }), repair());
  check('a clean car adds nothing', a.ok && a.text === 'Next stop: no tyres, 10 litres.', a.text);
}

console.log('\n3) No data, mid-stop, just done');
{
  let a = ask(undefined, repair({ required: 'mandatory' }));
  check('no pit menu read: refused plainly, not as LMU-only', !a.ok && a.text === 'No pit menu read — not in the car.', a.text);
  check('…and never "Le Mans Ultimate only"', !/Le Mans Ultimate/.test(a.text));

  a = ask(service({ lf: 'done', rf: 'done', lr: 'requested', rr: 'requested', fuel: 'requested', tearoff: 'done' }, { active: true, elapsedSec: 12.4, fuelAddL: 40 }));
  check('mid-stop: what the crew still has to do', a.ok && a.text === "Crew's working — 12 seconds in. Still to do: rear tyres, 40 litres.", a.text);

  a = ask(service({ lf: 'done', fuel: 'done' }, { active: true, elapsedSec: 30 }));
  check('mid-stop, nothing left', a.ok && a.text === "Crew's working — 30 seconds in. Nearly done.", a.text);

  a = ask(service({ lf: 'done', rf: 'done', fuel: 'done' }, { lastStopSec: 40.3 }));
  check('stop just done: its length', a.ok && a.text === "Stop's done — 40 seconds.", a.text);

  check('an LMU frame is not answered here', iracingAnswer('pitStop', { ...frame(service(IDS)), source: 'lmu' }) === null);
}

console.log('\n4) The measured cap4 crash → stop timeline, through EngineerCommands');
{
  // The pit wall's own timeline (test-iracing-pitwall §2): menu 0x6F (four
  // tyres, tear-off, fast repair; fuel box clear, autofuel on), EngineWarnings
  // 0x180 + meatball after the crash, then the 40.3 s stop clearing items. The
  // committed capture carries no PitSvFlags, so the blocks come from the real
  // IrPitTracker on those measured values.
  const fake = (o) => ({
    tick: 0,
    has: (n) => o[n] !== undefined,
    count: (n) => (o[n] === undefined ? 0 : 1),
    num: (n) => (typeof o[n] === 'boolean' ? (o[n] ? 1 : 0) : typeof o[n] === 'number' ? o[n] : NaN),
    bool(n) {
      const v = this.num(n);
      return Number.isFinite(v) && v !== 0;
    },
  });
  const tracker = new IrPitTracker();
  let st = {
    EngineWarnings: 0, PitSvFlags: 0x6f, PitstopActive: false, PlayerCarPitSvStatus: 0, FastRepairAvailable: 1,
    FastRepairUsed: 0, PlayerFastRepairsUsed: 0, PitRepairLeft: 0, PitOptRepairLeft: 0, PlayerCarTowTime: 0,
    PitSvFuel: 0, PitSvLFP: 199.948, PitSvRFP: 199.948, PitSvLRP: 199.948, PitSvRRP: 199.948,
    dpFuelAutoFillEnabled: 1, dpFuelAutoFillActive: 1, LatAccel: 0, LongAccel: 0, VertAccel: 9.81,
  };
  const step = (sessionTime, patch, sessionFlags = 0x10040000, onPitRoad = false) => {
    st = { ...st, ...patch, SessionTime: sessionTime };
    const f = fake(st);
    const now = 1e9 + sessionTime * 1000;
    return { rep: tracker.repair(f, sessionFlags, now), ps: tracker.service(f, onPitRoad, ['Hard']) };
  };

  // A real iRacing race frame to carry the blocks, so the question goes
  // through EngineerCommands exactly as the radio asks it.
  let template = null;
  try {
    const { CaptureSource } = dist('iracing/captureSource.js');
    const { IRacingProvider } = dist('iracing/iracingProvider.js');
    const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap4-race'));
    const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
    p.start();
    let lastNow = 0;
    while (!src.done() && !template) {
      const t = src.peekTime();
      const now = Number.isFinite(t) ? t : lastNow + 100;
      lastNow = now;
      let fr;
      try {
        fr = p.poll(now, 100);
      } catch {
        continue;
      }
      if (fr && fr.connected && fr.iracing && fr.session.type === 'race' && fr.session.phase === 'green') template = fr;
    }
  } catch {
    /* reported below */
  }
  check('found a real iRacing race frame', !!template);
  const radio = (x) => {
    const fr = JSON.parse(JSON.stringify(template));
    fr.player.pitService = x.ps;
    fr.player.repair = x.rep;
    const c = new EngineerCommands();
    c.update(fr);
    return c.answer('pitStop');
  };
  if (template) {
    let a = radio(step(240, {}));
    check('clean car, menu 0x6F', a.ok && a.text === 'Next stop: four tyres, autofuel on, tear-off, fast repair.', a.text);
    step(248.8, { EngineWarnings: 0x100, LatAccel: -77.9, LongAccel: 60 });
    step(248.9, { EngineWarnings: 0x180, LatAccel: 0, LongAccel: 0 });
    a = radio(step(259.6, {}, 0x10140000));
    check('meatball: repairs owed, the booked fast repair covers it', a.ok && a.text === 'Next stop: four tyres, autofuel on, tear-off, fast repair. Mandatory repairs owed — the fast repair covers it.', a.text);
    step(270.1, { EngineWarnings: 0x18c, PlayerCarTowTime: 127.5 }, 0x10140000, true);
    step(397.7, { PlayerCarTowTime: 0.05 }, 0x10140000, true);
    step(397.8, { EngineWarnings: 0, PitstopActive: true, PitSvFlags: 0x2f, PlayerCarTowTime: 0 }, 0x10140000, true);
    step(398.7, { PitSvFlags: 0x2e, PlayerCarPitSvStatus: 1, FastRepairAvailable: 0, PlayerFastRepairsUsed: 1 }, 0x10040000, true);
    step(399.9, { PitSvFlags: 0x0e }, 0x10040000, true);
    step(400.2, { PitSvFlags: 0x0c }, 0x10040000, true);
    a = radio(step(418.5, { PitSvFlags: 0x08 }, 0x10040000, true));
    check('mid-stop: the right rear still to do', a.ok && a.text === "Crew's working — 21 seconds in. Still to do: right rear tyre.", a.text);
    a = radio(step(438.1, { PitSvFlags: 0x00, PitstopActive: false, PlayerCarPitSvStatus: 2 }, 0x10040000, true));
    check('stop done, still on pit road: its length', a.ok && a.text === "Stop's done — 40 seconds.", a.text);
    a = radio(step(445, { PitSvFlags: 0x6f, PlayerCarPitSvStatus: 0 }, 0x10040000, false));
    check('pit exit: the menu (reset by iRacing) is the plan again', a.ok && /^Next stop: four tyres/.test(a.text), a.text);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
