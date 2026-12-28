/**
 * scripts/test-engineer-personal.js — the engineer calls you by name, and on
 * iRacing tells you who the car ahead / behind is (2026-12-28).
 * -----------------------------------------------------------------------------
 *  1. The name, cleaned the same way in the app (driverAddress.ts) and in the
 *     settings file (engineer-settings.js), and the settings block round-trip.
 *  2. Where the name goes and when: only the NAMED_KINDS, never a safety call,
 *     at most one named line every few minutes (the once-a-session moments
 *     excepted), never past the line-length allowance, replies only when real.
 *  3. EngineerService: a proactive call and a phrase-list reply pick up the
 *     name; "keep quiet" and no name leave lines alone; the cloud request
 *     carries driverName + nameOk only when a name is saved.
 *  4. iRating / licence words (Piper-safe: "2.3k", "A-licence", "rookie").
 *  5. The irRival call through the real trigger engine on a scripted iRacing
 *     race (from the cap4 capture): once per car, quiet before 90 s, behind
 *     and ahead, switch off = silent, never on LMU.
 *  6. "Car ahead" / "car behind" answers and the cloud summary carry it on
 *     iRacing only.
 *
 * Plain node after `npm run build`.
 */

'use strict';

const path = require('node:path');
const os = require('node:os');

const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const addr = dist('driverAddress.js');
const brief = dist('irRivalBrief.js');
const { phraseForCue, MAX_SPOKEN_WORDS, spokenWordCount } = dist('engineerPhrases.js');
const { EngineerTriggers } = dist('triggers.js');
const { EngineerCommands } = dist('engineerCommands.js');
const { engineerSummary } = dist('engineerSummary.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const settingsMod = require('../electron/engineer-settings');
const { EngineerService } = require('../electron/engineer');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/* -------------------------------------------------------------------------- */
console.log('\n1) The name, cleaned');
{
  const cases = [
    ['Carl', 'Carl'],
    ['  carl  ', 'carl'],
    ['Carl!!', 'Carl'],
    ['Carl 🏎️', 'Carl'],
    ["O'Brien", "O'Brien"],
    ['O’Brien', "O'Brien"],
    ['Jean-Éric', 'Jean-Éric'],
    ['Big Dave Smith Junior', 'Big Dave Smith'],
    ['Maximilian Alexander-Fitzgerald', 'Maximilian'],
    ['<b>Bob</b>', 'b Bob b'],
    ['1234', ''],
    ['---', ''],
    ['', ''],
    [42, ''],
    [null, ''],
    ['Mr. Smith', 'Mr. Smith'],
    ['-Carl-', 'Carl'],
    ['Zoë', 'Zoë'],
    ['Ａｌｅｘ', 'Alex'], // full-width folds under NFKC
  ];
  for (const [raw, want] of cases) {
    const ts = addr.cleanDriverName(raw);
    const js = settingsMod.cleanDriverName(raw);
    check(`${JSON.stringify(raw)} → ${JSON.stringify(want)} (app and settings agree)`, ts === want && js === want, `ts=${JSON.stringify(ts)} js=${JSON.stringify(js)}`);
  }
  check('never longer than 24 characters', addr.cleanDriverName('Abcdefghijklmnopqrstuvwxyzabc').length <= addr.NAME_MAX_CHARS);

  const D = settingsMod.DEFAULT_ENGINEER_SETTINGS;
  check('defaults: no name, rival ratings on', D.driverName === '' && D.rivalRatings === true);
  const s1 = settingsMod.sanitizeEngineer({ driverName: 'Carl!!' }, D);
  check('a saved name is cleaned', s1.driverName === 'Carl', s1.driverName);
  const s2 = settingsMod.sanitizeEngineer({ readouts: 'standard' }, s1);
  check('a partial save keeps the name', s2.driverName === 'Carl', s2.driverName);
  const s3 = settingsMod.sanitizeEngineer({ ...s1, driverName: '' }, s1);
  check("clearing it ('') sticks", s3.driverName === '', s3.driverName);
  const s4 = settingsMod.sanitizeEngineer({ rivalRatings: false }, D);
  check('rival ratings can be switched off', s4.rivalRatings === false);
  const s5 = settingsMod.sanitizeEngineer({ rivalRatings: 'yes' }, s4);
  check('…and a junk value keeps the saved one', s5.rivalRatings === false);
}

/* -------------------------------------------------------------------------- */
console.log('\n2) Where the name goes, and when');
{
  check('lead: "Carl, green green green."', addr.addressLine('Green green green.', 'Carl', 'lead') === 'Carl, green green green.');
  check('tail: the last full stop becomes ", Carl."', addr.addressLine('Up to P4. Keep it rolling.', 'Carl', 'tail') === 'Up to P4. Keep it rolling, Carl.');
  check('tail on a question goes in front', addr.addressLine('Say again?', 'Carl', 'tail') === 'Carl, say again?');
  check('lead keeps the capital on "P5"', addr.addressLine('P5 now.', 'Carl', 'lead') === 'Carl, P5 now.');
  check('mentionsName is whole-word and case-blind', addr.mentionsName('copy, carl.', 'Carl') && !addr.mentionsName('Carlton is ahead', 'Carl'));

  const MIN = addr.NAME_MIN_INTERVAL_MS;
  const a = new addr.DriverAddress();
  check('no name: lines untouched', a.cue('Up to P4. Keep it rolling.', 'positionChange', 0) === 'Up to P4. Keep it rolling.');
  a.setName('Carl');
  let t = 1_000_000;
  check('race start is named (lead)', a.cue('Green green green. P5, 24 cars.', 'raceStart', t) === 'Carl, green green green. P5, 24 cars.');
  t += 30_000;
  check('a place gained 30 s later is NOT (interval)', a.cue('Up to P4. Keep it rolling.', 'positionChange', t) === 'Up to P4. Keep it rolling.');
  t += MIN;
  check('…but after the interval it is', a.cue('Up to P4. Keep it rolling.', 'positionChange', t) === 'Up to P4. Keep it rolling, Carl.');
  t += 10_000;
  check('the chequered flag is named whatever the interval', /, Carl\.$/.test(a.cue('Chequered flag. P4. Good drive.', 'checkered', t)));
  t += MIN * 2;
  for (const kind of ['penalty', 'fullCourseYellow', 'redFlag', 'sectorYellow', 'fuelCritical', 'incident', 'yieldTo', 'trafficBehind', 'irIncident', 'irRival', 'catchPace']) {
    check(`never on ${kind}`, a.cue('Something to say.', kind, t) === 'Something to say.');
  }
  const atLimit = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen.';
  check('a line at the limit may take a one-word name (the allowance)', a.cue(atLimit, 'positionChange', t) === atLimit.replace(/\.$/, ', Carl.') && spokenWordCount(atLimit) === MAX_SPOKEN_WORDS);
  t += MIN;
  const long = `${atLimit.replace(/\.$/, '')} fifteen sixteen.`;
  check('a line past the allowance is said without the name', a.cue(long, 'positionChange', t) === long);
  check('…and that did not spend the slot', a.cue('P3 now.', 'positionChange', t) === 'P3 now, Carl.');
  t += MIN;
  check('a no-read reply is not named', a.answer('No gap data yet.', t, false) === 'No gap data yet.');
  check('a real reply is', a.answer('Fuel for 12 laps.', t, true) === 'Fuel for 12 laps, Carl.');
  t += MIN;
  check('"Say again?" is never named', a.answer('Say again?', t, true) === 'Say again?');
  check('mayUse follows the interval', a.mayUse(t) && (a.noteUsed(t), !a.mayUse(t + 1000)));
  const b = new addr.DriverAddress();
  b.setName('  ');
  check('a blank name never speaks', b.name() === '' && !b.mayUse(1e12));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) EngineerService');
{
  function rig(engineer, extra = {}) {
    let settings = { engineerEnabled: true, engineerVoice: 'en_GB-alan-medium', engineer: { readouts: 'standard', ...engineer } };
    const svc = new EngineerService({
      dir: path.join(os.tmpdir(), 'apex-personal-test'),
      loadSettings: () => settings,
      onStatus: () => {},
      ...extra,
    });
    svc.running = true;
    const spoken = [];
    svc.speak = (text) => spoken.push(text);
    svc.busyDriving = () => false;
    return { svc, spoken, set: (e) => { settings = { ...settings, engineer: { ...settings.engineer, ...e } }; } };
  }
  const cue = (kind, facts) => ({
    atMs: 0,
    kind,
    triggers: [{ kind, atMs: 0, priority: 10, detail: kind, facts: facts || {} }],
    context: { sessionType: 'race', phase: 'green', flag: 'green', track: 'T', position: 7, classPosition: 3, carClass: 'GT3', numCars: 10, currentLap: 4, lapsRemaining: 10 },
  });

  const r = rig({ driverName: 'Carl' });
  r.svc.onCue(cue('raceStart', {}), null);
  check('race start on the radio carries the name', /^Carl, /.test(r.spoken[0] || ''), r.spoken[0]);
  r.svc.onCue(cue('penalty', { penaltyType: 'drive-through' }), null);
  check('a penalty does not', r.spoken[1] && !/Carl/.test(r.spoken[1]), r.spoken[1]);
  check('status carries the name and the rival switch', r.svc.status().driverName === 'Carl' && r.svc.status().rivalRatings === true);

  const q = rig({ driverName: 'Carl' });
  q.svc.radioQuiet = true;
  q.svc.onCue(cue('checkered', { position: 4 }), null);
  check('"keep quiet": no name spent on a muted line', !q.svc.address || q.svc.address.mayUse(Date.now()));

  const n = rig({});
  n.svc.onCue(cue('raceStart', {}), null);
  check('no name saved: the line as before', n.spoken[0] && !/^,|, $/.test(n.spoken[0]) && !/Carl/.test(n.spoken[0]), n.spoken[0]);

  const said = r.svc.speakAnswer({ text: 'Fuel for 12 laps.', ok: true });
  check('a phrase-list reply right after the start is NOT named (shared interval)', said === 'Fuel for 12 laps.', said);
  r.svc.address.lastUsedAt = -Infinity;
  const said2 = r.svc.speakAnswer({ text: 'Fuel for 12 laps.', ok: true });
  check('…and is once the interval has passed', said2 === 'Fuel for 12 laps, Carl.', said2);

  // The cloud request.
  const frame = { connected: true, source: 'lmu', session: { type: 'race', phase: 'green', flag: 'green', track: 'T' }, standings: [], relative: [], player: {} };
  const sent = [];
  const c = rig({ driverName: 'Carl' }, { cloudAsk: async (body) => { sent.push(body); return { ok: true, status: 200, body: { ok: true, answer: 'Copy, Carl. Fuel is fine.', callId: 1 } }; } });
  c.svc.summaryMod = { engineerSummary: () => ({ connected: true }) };
  c.svc.lastFrame = frame;
  (async () => {
    await c.svc.askTier2('how are we looking on fuel', 100);
    check('cloud request carries driverName + nameOk', sent[0] && sent[0].driverName === 'Carl' && sent[0].nameOk === true, JSON.stringify(sent[0] && { n: sent[0].driverName, ok: sent[0].nameOk }));
    check('…a reply that used the name spends the slot', !c.svc.address.mayUse(Date.now()));
    await c.svc.askTier2('and the tyres please', 100);
    check('…so the next request says nameOk false', sent[1] && sent[1].nameOk === false);
    const none = rig({}, { cloudAsk: async (body) => { sent.push(body); return { ok: true, status: 200, body: { ok: true, answer: 'Fine.', callId: 2 } }; } });
    none.svc.summaryMod = { engineerSummary: () => ({ connected: true }) };
    none.svc.lastFrame = frame;
    await none.svc.askTier2('how are we looking on fuel', 100);
    const last = sent[sent.length - 1];
    check('no name saved: the request has no name fields', last && !('driverName' in last) && !('nameOk' in last), JSON.stringify(Object.keys(last || {})));
    rest();
  })().catch((e) => {
    check('cloud section threw', false, e && e.stack);
    rest();
  });
}

function rest() {
  /* ------------------------------------------------------------------------ */
  console.log('\n4) iRating and licence words');
  {
    const ir = brief.speakableIRating;
    check('2345 → "2.3k"', ir(2345) === '2.3k');
    check('2000 → "2k", 1960 → "2k"', ir(2000) === '2k' && ir(1960) === '2k');
    check('10480 → "10.5k"', ir(10480) === '10.5k');
    check('847 → "850"', ir(847) === '850');
    check('0 / missing → null', ir(0) === null && ir(undefined) === null);
    const lic = brief.speakableLicence;
    check('"A 3.45" → "A-licence" (hyphenated: Piper reads a bare "A" as the article)', lic('A 3.45') === 'A-licence');
    check('"R 2.10" → "rookie", "P 4.99" / "WC 4.99" → "pro licence"', lic('R 2.10') === 'rookie' && lic('P 4.99') === 'pro licence' && lic('WC 4.99') === 'pro licence');
    check('no licence → null', lic('') === null && lic(undefined) === null);
    check('brief: "2.3k, A-licence"', brief.rivalBrief({ iRating: 2345, license: { text: 'A 3.45' } }) === '2.3k, A-licence');
    check('brief under 1k names the number: "850 iRating, rookie"', brief.rivalBrief({ iRating: 847, license: { text: 'R 1.20' } }) === '850 iRating, rookie');
    check('brief with one half only', brief.rivalBrief({ iRating: 3100 }) === '3.1k' && brief.rivalBrief({ license: { text: 'B 2.0' } }) === 'B-licence');
    check('brief with neither (LMU, AI) → null', brief.rivalBrief({}) === null);
    for (const where of ['ahead', 'behind']) {
      for (let v = 0; v < 3; v++) {
        const c = { atMs: 0, kind: 'irRival', triggers: [{ kind: 'irRival', atMs: 0, priority: 24, detail: '', facts: { where, name: 'Verstappen', brief: '10.5k, pro licence' } }], context: {} };
        const t = phraseForCue(c, null, v);
        check(`irRival ${where} v${v} ≤ ${MAX_SPOKEN_WORDS} words, has the brief`, !!t && spokenWordCount(t) <= MAX_SPOKEN_WORDS && t.includes('10.5k, pro licence'), t);
      }
    }
    check('irRival with no brief says nothing', phraseForCue({ atMs: 0, kind: 'irRival', triggers: [{ kind: 'irRival', atMs: 0, priority: 24, detail: '', facts: { where: 'ahead', name: 'X' } }], context: {} }, null, 0) === null);
  }

  /* ------------------------------------------------------------------------ */
  console.log('\n5) The irRival call on a scripted iRacing race');
  let template = null;
  {
    const dir = path.join(__dirname, 'fixtures', 'iracing-cap4-race');
    const src = new CaptureSource(dir);
    const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
    p.start();
    let t0 = null;
    let lastNow = 0;
    while (!src.done() && !template) {
      const tt = src.peekTime();
      const now = Number.isFinite(tt) ? tt : lastNow + 100;
      lastNow = now;
      let fr;
      try { fr = p.poll(now, 100); } catch { continue; }
      if (t0 === null) t0 = now;
      if (fr.connected && fr.session.type === 'race' && fr.session.phase === 'green' && (now - t0) > 160_000 && fr.iracing) template = fr;
    }
  }
  check('found a green race frame to script from', !!template);
  if (template) {
    const me0 = template.standings.find((e) => e.isPlayer);
    const cls = me0.carClass;
    // Script: the player P5 in class; P4 (ahead) and P6 (behind) rated.
    const build = (o) => {
      const f = JSON.parse(JSON.stringify(template));
      f.session.phase = 'green';
      f.iracing = { ...f.iracing, caution: false };
      const me = f.standings.find((e) => e.isPlayer);
      me.inPit = false;
      me.lapsCompleted = 5;
      const others = f.standings.filter((e) => !e.isPlayer);
      f.standings.forEach((e) => { e.carClass = cls; });
      me.classPosition = 5; me.position = 5;
      others.forEach((e, i) => { e.classPosition = i < 4 ? i + 1 : i + 2; e.position = e.classPosition; e.inPit = false; });
      const ahead = others[3];
      const behind = others[4];
      ahead.driverName = 'Max Verstappen'; ahead.iRating = 10480; ahead.license = { text: 'P 4.99' };
      behind.driverName = 'Lando Norris'; behind.iRating = 2345; behind.license = { text: 'A 3.45' };
      f.relative = [
        { slotId: ahead.slotId, relativeGapSec: o.aheadGap, driverName: ahead.driverName, isPlayer: false, inPit: false },
        { slotId: behind.slotId, relativeGapSec: -o.behindGap, driverName: behind.driverName, isPlayer: false, inPit: false },
      ];
      return f;
    };
    const runRace = (opts) => {
      const trig = new EngineerTriggers();
      if (opts.off) trig.setIrRivalCalls(false);
      const said = [];
      const T0 = template.timestamp;
      for (let s = 0; s <= opts.until; s += 0.5) {
        const f = build(opts.at(s));
        if (opts.lmu) f.source = 'lmu';
        f.timestamp = T0 + s * 1000;
        const c = trig.update(f, T0 + s * 1000);
        if (c) said.push({ t: s, kinds: c.triggers.map((x) => x.kind), facts: c.triggers[0].facts, text: phraseForCue(c, null, 0) });
      }
      return said.filter((c) => c.kinds.includes('irRival'));
    };
    // Car behind arrives within 0.8 s at 30 s and stays; car ahead comes into
    // range at 150 s and stays; the behind car drops back and returns at 220 s.
    const plan = (s) => ({
      behindGap: s < 30 ? 3 : s < 200 ? 0.8 : s < 220 ? 3 : 0.6,
      aheadGap: s < 150 ? 4 : 0.9,
    });
    const said = runRace({ until: 300, at: plan });
    check('nothing in the first 90 s after the green', !said.some((c) => c.t < 90), said.map((c) => c.t).join(','));
    const b = said.find((c) => c.facts.where === 'behind');
    check('car behind named once it has settled after 90 s', b && b.t >= 90 && b.t < 100 && b.facts.name === 'Norris' && b.facts.brief === '2.3k, A-licence', b && `${b.t}s ${b.text}`);
    check('…said as "Norris is right behind — 2.3k, A-licence."', b && b.text === 'Norris is right behind — 2.3k, A-licence.', b && b.text);
    const a = said.find((c) => c.facts.where === 'ahead');
    check('car ahead named once it settles (after 150 s)', a && a.t >= 155 && a.facts.brief === '10.5k, pro licence', a && `${a.t}s ${a.text}`);
    check('each car once only — the returning car behind is not named again', said.length === 2, said.map((c) => `${c.t}s ${c.text}`).join(' | '));
    check('facts carry the raw iRating and licence class', b && b.facts.iRating === 2345 && b.facts.licence === 'A');

    const off = runRace({ until: 300, at: plan, off: true });
    check('switch off: never called', off.length === 0, off.length);
    const lmu = runRace({ until: 300, at: plan, lmu: true });
    check('never on LMU', lmu.length === 0, lmu.length);
    const far = runRace({ until: 300, at: () => ({ behindGap: 2.5, aheadGap: 2.5 }) });
    check('a car 2.5 s away is not a fight: nothing', far.length === 0, far.length);
    const flicker = runRace({ until: 300, at: (s) => ({ behindGap: Math.floor(s / 2) % 3 === 0 ? 0.8 : 2.5, aheadGap: 4 }) });
    check('a car flickering in and out of range (never 5 s settled) is not named', flicker.length === 0, flicker.map((c) => c.t).join(','));

    /* ---------------------------------------------------------------------- */
    console.log('\n6) Answers and the cloud summary');
    const f = build({ behindGap: 0.8, aheadGap: 0.9 });
    const cmd = new EngineerCommands();
    cmd.update(f);
    const ah = cmd.answer('carAhead');
    check('"car ahead" on iRacing carries the brief', /Verstappen.*10\.5k, pro licence/.test(ah.text), ah.text);
    const bh = cmd.answer('carBehind');
    check('"car behind" on iRacing carries the brief', /Norris.*2\.3k, A-licence/.test(bh.text), bh.text);
    const lf = JSON.parse(JSON.stringify(f));
    lf.source = 'lmu';
    const cmdL = new EngineerCommands();
    cmdL.update(lf);
    check('…and never on LMU', !/licence|k,/.test(cmdL.answer('carAhead').text), cmdL.answer('carAhead').text);
    const sum = engineerSummary(f);
    check('summary ahead: iRating, iRatingK, licence', sum.ahead && sum.ahead.iRating === 10480 && sum.ahead.iRatingK === 10.5 && sum.ahead.licence === 'P 4.99', JSON.stringify(sum.ahead));
    check('summary behind: iRating, iRatingK, licence', sum.behind && sum.behind.iRating === 2345 && sum.behind.iRatingK === 2.3 && sum.behind.licence === 'A 3.45', JSON.stringify(sum.behind));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
