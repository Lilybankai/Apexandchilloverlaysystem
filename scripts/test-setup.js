/**
 * scripts/test-setup.js — the setup editor's headless contract.
 * -----------------------------------------------------------------------------
 * Pins the pure halves of the setup editor to a REAL car's data: the checked-in
 * fixtures under scripts/fixtures/garage-*.json are live captures of LMU's
 * `getPlayerGarageData` (made by probe-garage-keys.js --save), so every rule
 * asserted here was true of the actual sim at capture time:
 *
 *   1. projection — the maxValue-is-a-count convention, the dirty flag,
 *      gearGraph/symmetric skipping, payload-order preservation
 *   2. the write-key guard — accepts every real key, rejects the shapes a
 *      request could smuggle
 *   3. grouping — every real key has an explicit or pattern home (the
 *      catch-all renders, but a key landing there is a regression)
 *   4. macros — every match hits at least one real key (or names a key the
 *      class genuinely lacks), resolution clamps, skips locked keys, and
 *      staging back to zero clicks stages nothing
 *
 * Run: node scripts/test-setup.js   (needs a built dist/ for the projection)
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const { GARAGE_WRITE_KEY, projectSetupState } = require('../dist/telemetry/setupState.js');
const { parseSvmValues } = require('../dist/telemetry/svmMap.js');
const groups = require('../electron/control-panel/setup-groups.js');
const infoApi = require('../electron/control-panel/setup-info.js');
const macroApi = require('../electron/control-panel/setup-macros.js');

let failures = 0;
function check(name, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `   [${detail}]` : ''}`);
  if (!ok) failures += 1;
}

const fixtureDir = path.join(__dirname, 'fixtures');
const fixtures = fs
  .readdirSync(fixtureDir)
  .filter((f) => /^garage-[a-z0-9-]+\.json$/.test(f))
  // garage-summary-*.json is the Team tab's garage SUMMARY (no settings list);
  // test-setup-on-car.js reads it. It is not a getPlayerGarageData capture.
  .filter((f) => !f.startsWith('garage-summary-'))
  .map((f) => ({ name: f, data: JSON.parse(fs.readFileSync(path.join(fixtureDir, f), 'utf8')) }));

if (fixtures.length === 0) {
  console.error('No fixtures in scripts/fixtures — run probe-garage-keys.js --save <class> first.');
  process.exit(1);
}

for (const { name, data } of fixtures) {
  console.log(`\n${name}`);
  const state = projectSetupState(data, 'Test Car', 'GT3');

  /* ---- 1. projection ---------------------------------------------------- */

  const rawSettingKeys = Object.keys(data).filter(
    (k) => data[k] && typeof data[k].value === 'number' && typeof data[k].maxValue === 'number',
  );
  check(
    'every setting-shaped key projects, nothing else does',
    state.settings.length === rawSettingKeys.length,
    `${state.settings.length} of ${rawSettingKeys.length}`,
  );
  check(
    'gearGraph and symmetric are not settings',
    !state.settings.some((s) => s.key === 'gearGraph' || s.key === 'symmetric'),
  );
  check('symmetric passes through as a boolean', typeof state.symmetric === 'boolean');

  const maxOk = state.settings.every((s) => {
    const raw = data[s.key];
    return s.max === Math.max(raw.minValue ?? 0, raw.maxValue - 1);
  });
  check('max is inclusive (maxValue is an option count)', maxOk);

  const dirtyOk = state.settings.every((s) => {
    const raw = data[s.key];
    const last = typeof raw.lastSavedStringValue === 'string' ? raw.lastSavedStringValue : raw.stringValue;
    return s.dirty === (raw.stringValue !== last);
  });
  check('dirty flag mirrors stringValue vs lastSavedStringValue', dirtyOk);

  const orderOk = state.settings.every((s, i) => rawSettingKeys[i] === s.key);
  check('payload order preserved', orderOk);

  /* ---- 2. write-key guard ------------------------------------------------- */

  check(
    'guard accepts every real key',
    state.settings.every((s) => GARAGE_WRITE_KEY.test(s.key)),
  );
  const evil = [
    'VM_X; DROP',
    'WM_CAMBER-W_XX',
    'WM_CAMBER-W_FLX',
    'vm_brake_balance',
    'VM_BRAKE_BALANCE/../secret',
    'WM_PRESSURE',
    '',
  ];
  check(
    'guard rejects malformed keys',
    evil.every((k) => !GARAGE_WRITE_KEY.test(k)),
  );

  /* ---- 3. grouping ---------------------------------------------------------- */

  const homeless = state.settings
    .map((s) => ({ key: s.key, c: groups.classifyKey(s.key) }))
    .filter((x) => !x.c.explicit && !x.c.pattern)
    .map((x) => x.key);
  check('every key has an explicit or pattern home', homeless.length === 0, homeless.join(', ') || 'all placed');

  const badTabs = state.settings
    .map((s) => groups.classifyKey(s.key).tab)
    .filter((t) => !groups.TABS.includes(t));
  check('every classification lands on a real tab', badTabs.length === 0);

  /* ---- 4. macros -------------------------------------------------------------- */

  const settingsMap = new Map(
    state.settings.map((s) => [
      s.key,
      { value: s.value, min: s.min, max: s.max, isFree: s.isFree, available: s.available },
    ]),
  );
  const keys = state.settings.map((s) => s.key);

  // Every match must resolve to at least one key of THIS fixture, or be a key
  // that legitimately varies by class (hybrid/oval hardware) — a typo'd match
  // silently nudging nothing is precisely the bug this catches.
  const CLASS_VARIABLE = new Set(['VM_TORQUE_SPLIT']); // hybrid-only; in overrides
  const deadMatches = [];
  for (const macro of macroApi.MACROS) {
    for (const e of macro.effects) {
      if (macroApi.expandMatch(e.match, keys).length === 0 && !CLASS_VARIABLE.has(e.match)) {
        deadMatches.push(`${macro.id}:${e.match}`);
      }
    }
  }
  check('every macro match hits this car', deadMatches.length === 0, deadMatches.join(', ') || 'all live');

  // Full-scale resolution stays in bounds and never touches a locked key.
  let outOfBounds = 0;
  let lockedTouched = 0;
  for (const macro of macroApi.MACROS) {
    for (const clicks of [-macroApi.RANGE, macroApi.RANGE]) {
      const { changes } = macroApi.resolveMacro(macro, clicks, settingsMap, 'GT3');
      for (const ch of changes) {
        const s = settingsMap.get(ch.key);
        if (ch.to < s.min || ch.to > s.max) outOfBounds += 1;
        if (s.isFree === false || s.min >= s.max) lockedTouched += 1;
      }
    }
  }
  check('macro resolution clamps to the sim bounds', outOfBounds === 0);
  check('macro resolution skips locked and fixed keys', lockedTouched === 0);

  const zero = macroApi.MACROS.map((m) => macroApi.resolveMacro(m, 0, settingsMap, 'GT3'));
  check(
    'zero clicks stages nothing',
    zero.every((r) => r.changes.length === 0),
  );

  /* ---- 5. info coverage --------------------------------------------------------- */

  // Every ADJUSTABLE key should have authored info text — the ⓘ falls back to
  // generic words, but an adjustable control without an explanation defeats
  // the feature's purpose. Fixed rows may stay generic.
  const uncovered = [];
  for (const s of state.settings) {
    if (!s.available || s.min >= s.max) continue;
    const family = s.key.replace(/-W_(FL|FR|RL|RR)$/, '');
    if (!infoApi.infoFor(family)) uncovered.push(family);
  }
  const uniqUncovered = [...new Set(uncovered)];
  check('every adjustable key has info text', uniqUncovered.length === 0, uniqUncovered.join(', ') || 'covered');
}

/* ---- .svm parsing (the library's Load path) ------------------------------ */

console.log('\nsample-tune.svm — the .svm → REST-key translation');
{
  const svm = fs.readFileSync(path.join(fixtureDir, 'sample-tune.svm'), 'utf8');
  const parsed = parseSvmValues(svm);

  check('header vehicle class read', parsed.vehicleClass === 'GT3 Test_Car_LMGT3 WEC2025');
  check('symmetric read', parsed.symmetric === true);
  check(
    'every setting name in the fixture is mapped',
    parsed.unmapped.length === 0,
    parsed.unmapped.join(', ') || 'all mapped',
  );
  check(
    'every parsed key is a legal write target',
    Object.keys(parsed.values).every((k) => GARAGE_WRITE_KEY.test(k)),
  );

  // Spot-checks across every section — a mis-mapped name shows as a wrong
  // value because the fixture gives each line a distinct one.
  const expect = {
    VM_FUEL_LEVEL: 90,
    VM_REAR_WING: 4,
    VM_BRAKE_DUCTS_REAR: 4,
    VM_FRONT_ANTISWAY: 6,
    VM_REAR_3RD_TENDERSPRINGTRAVEL: 4,
    VM_BRAKE_BALANCE: 23,
    VM_ANTILOCKBRAKESYSTEMMAP: 9,
    VM_REGEN_LEVEL: 3,
    VM_GEAR_7: 9,
    VM_TORQUE_SPLIT: 1,
    VM_DIFF_PRELOAD: 87,
    VM_CHASSIS_ADJ_11: 3,
    'WM_CAMBER-W_FL': 21,
    'WM_CAMBER-W_RR': 30,
    'WM_PACKERS-W_FR': 7,
    'WM_SRUBBER-W_RL': 5,
    'WM_COMPOUND-W_RR': 4,
  };
  const wrong = Object.entries(expect).filter(([k, v]) => parsed.values[k] !== v);
  check(
    'section+name → key spot checks across all sections',
    wrong.length === 0,
    wrong.map(([k]) => k).join(', ') || `${Object.keys(expect).length} checked`,
  );
  check('the [BASIC] pseudo-sliders are not settings', !('Downforce' in parsed.values));
}

/* ---- 5. the first-run walkthrough ---------------------------------------- */
/*
 * The guide opens itself exactly once per driver, which is also the only time
 * anyone will notice it is wrong. Its wiring is the parity test's job; what is
 * checked here is the content — that every step actually says something, and
 * that the seen flag is versioned, since an unversioned flag can never be used
 * to re-offer the tour when the tab grows.
 */
{
  console.log('\nSetups walkthrough');
  const guide = require('../electron/control-panel/setup-guide.js');
  const steps = guide.STEPS;

  check('there are steps at all', Array.isArray(steps) && steps.length >= 3, `${steps.length} steps`);

  const badId = steps.filter((s) => !/^[a-z][a-z0-9-]*$/.test(String(s.id || '')));
  check('every step has a slug id', badId.length === 0, badId.map((s) => s.id).join(', '));

  const ids = new Set(steps.map((s) => s.id));
  check('no two steps share an id', ids.size === steps.length);

  const thin = steps.filter(
    (s) => !s.title || !s.lead || s.lead.length < 30 || !Array.isArray(s.points) || !s.points.length,
  );
  check(
    'every step has a title, a lead and at least one point',
    thin.length === 0,
    thin.map((s) => s.id).join(', ') || `${steps.length} checked`,
  );

  const emptyPoint = steps.filter((s) => (s.points || []).some((p) => !p || p.trim().length < 20));
  check(
    'no point is a stub',
    emptyPoint.length === 0,
    emptyPoint.map((s) => s.id).join(', '),
  );

  const noIcon = steps.filter((s) => !/^[a-z][a-z0-9-]*$/.test(String(s.icon || '')));
  check('every step names a sprite icon', noIcon.length === 0, noIcon.map((s) => s.id).join(', '));

  // The last step has to say how to get back — it is the only pointer to the
  // "How it works" button anyone is ever shown.
  const last = steps[steps.length - 1];
  check(
    'the last step says how to reopen the walkthrough',
    /how it works/i.test([last.lead, ...(last.points || [])].join(' ')),
  );

  check(
    'the seen flag is versioned',
    typeof guide.GUIDE_VERSION === 'string' && guide.GUIDE_VERSION.length > 0,
    `v${guide.GUIDE_VERSION} under ${guide.SEEN_KEY}`,
  );
  check(
    'the seen key is namespaced with the tab’s other preferences',
    String(guide.SEEN_KEY).startsWith('apex.setup.'),
    guide.SEEN_KEY,
  );
}

/* ---- installing into the sim's own custom setups ---------------------------
 *
 * The path a shared setup takes now: a file dropped into
 * `Settings/<trackFolder>/`, never a write onto the car. Two things have to
 * hold or the feature is worse than what it replaced — it must not overwrite a
 * setup the driver already had under that name, and it must refuse rather than
 * guess when it does not know the track.
 */
{
  const { SetupLibrary } = require('../dist/telemetry/setupLibrary.js');
  const os = require('node:os');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-setuplib-'));
  const settingsDir = path.join(root, 'Settings');
  fs.mkdirSync(settingsDir, { recursive: true });
  const stubController = { refreshSetupFiles: async () => ({ ok: true }) };
  const lib = new SetupLibrary(path.join(root, 'lib'), stubController, settingsDir);
  const svm = ['[GENERAL]', 'VehicleClassSetting=GT3 Test_Car_LMGT3 WEC2025', ''].join(String.fromCharCode(10));

  // 2026-12-07: LMU leaves non-ASCII .svm names out of Browse Setups, so the
  // em dash of the app's default name must not reach the sim's folder.
  const first = lib.writeIntoSim(svm, 'Spa race — low drag', 'Spa');
  check('install writes into Settings/<trackFolder>', first.ok && first.inGameName === 'Spa race - low drag');
  check(
    'the .svm lands where the game looks, under a plain-ASCII name',
    fs.existsSync(path.join(settingsDir, 'Spa', 'Spa race - low drag.svm')),
  );

  // The driver's own file of the same name is the exact thing this must not eat.
  const second = lib.writeIntoSim('DIFFERENT', 'Spa race — low drag', 'Spa');
  check(
    'a name collision suffixes instead of overwriting',
    second.ok && second.inGameName === 'Spa race - low drag (2)',
  );
  check(
    'the original file survives a collision',
    fs.readFileSync(path.join(settingsDir, 'Spa', 'Spa race - low drag.svm'), 'utf8') === svm,
  );

  const { simFileBase } = require('../dist/telemetry/setupLibrary.js');
  check('accents fold to plain letters', simFileBase('Léman été') === 'Leman ete');
  check('curly quotes go straight', simFileBase('Yama’s “wet” BMW') === "Yama's wet BMW");
  check('en dash and minus sign become hyphens', simFileBase('a – b − c') === 'a - b - c');
  check('anything else non-ASCII is dropped', simFileBase('Fuji 富士 run') === 'Fuji run');
  check('a name of nothing but non-ASCII still gets a name', simFileBase('富士') === 'Apex setup');
  check('no trailing dot or space (Windows trims them)', simFileBase('Spa v2. ') === 'Spa v2');
  check('a plain name passes through untouched', simFileBase("Yama's Bmw Wet Le Sarthe Setup") === "Yama's Bmw Wet Le Sarthe Setup");

  const noFolder = lib.writeIntoSim(svm, 'Nowhere', '');
  check('install refuses without a track folder', !noFolder.ok, noFolder.error);

  const noSim = new SetupLibrary(path.join(root, 'lib2'), stubController, null);
  const missing = noSim.writeIntoSim(svm, 'Nowhere', 'Spa');
  check('install refuses with no LMU install', !missing.ok, missing.error);

  fs.rmSync(root, { recursive: true, force: true });
}

/* ---- imported setups know their track ---------------------------------------
 *
 * 2026-12-03: publishing a setup imported from LMU's own Settings/<track>/
 * failed with "no track attached" — the import never took the folder, so 28 of
 * one driver's 49 setups (every GO Setups file) could not be published or sent
 * to the game. Imports now take the folder they sit in; old imports are found
 * again by name + bytes; anything else gets a track picked by hand.
 */
{
  const { SetupLibrary } = require('../dist/telemetry/setupLibrary.js');
  const os = require('node:os');
  const NL = String.fromCharCode(10);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-setuptrack-'));
  const settingsDir = path.join(root, 'Settings');
  for (const t of ['Silverstone', 'Spa', 'Lemans']) fs.mkdirSync(path.join(settingsDir, t), { recursive: true });
  const stub = { refreshSetupFiles: async () => ({ ok: true }) };
  const svm = (tag) => ['[GENERAL]', 'VehicleClassSetting=GT3 Lexus_RCF_LMGT3 WEC2025', `Notes=${tag}`, ''].join(NL);

  // A garage-saved entry already knows Silverstone's session name.
  const libDir = path.join(root, 'lib');
  fs.mkdirSync(path.join(libDir, 'files'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'files', 'aaaaaaaaaaaa.svm'), svm('garage'));
  // An old import, from before this fix: no track, its file still in LMU.
  const goName = 'GO V1.4.3 RCF LMGT3 LMGT3 SIL Endu Esport';
  fs.writeFileSync(path.join(settingsDir, 'Silverstone', `${goName}.svm`), svm('go'));
  fs.writeFileSync(path.join(libDir, 'files', 'bbbbbbbbbbbb.svm'), svm('go'));
  // An old import whose file is nowhere in LMU.
  fs.writeFileSync(path.join(libDir, 'files', 'cccccccccccc.svm'), svm('lost'));
  const base = { car: '', carClass: 'GT3', vehicleClass: '', sessionType: '', color: '', notes: '', values: {} };
  fs.writeFileSync(path.join(libDir, 'library.json'), JSON.stringify([
    { ...base, id: 'aaaaaaaaaaaa', name: 'My Silverstone', trackFolder: 'Silverstone', trackName: 'Silverstone Grand Prix Circuit - ELMS', savedAt: '2026-11-01T00:00:00Z', fileName: 'aaaaaaaaaaaa.svm' },
    { ...base, id: 'bbbbbbbbbbbb', name: goName, trackFolder: '', trackName: '', savedAt: '2026-12-03T11:48:00Z', fileName: 'bbbbbbbbbbbb.svm' },
    { ...base, id: 'cccccccccccc', name: 'Sent on Discord', trackFolder: '', trackName: '', savedAt: '2026-12-01T00:00:00Z', fileName: 'cccccccccccc.svm' },
  ]));

  const lib = new SetupLibrary(libDir, stub, settingsDir);
  const list = lib.list();
  const go = list.find((e) => e.id === 'bbbbbbbbbbbb');
  check('an old import is found in LMU and gets its track', go.trackFolder === 'Silverstone', go.trackFolder);
  check('…with the session name a garage save recorded', go.trackName === 'Silverstone Grand Prix Circuit - ELMS', go.trackName);
  const lost = list.find((e) => e.id === 'cccccccccccc');
  check('a file not in LMU stays trackless', lost.trackFolder === '' && lost.trackSearched === true);
  const persisted = JSON.parse(fs.readFileSync(path.join(libDir, 'library.json'), 'utf8'));
  check('the backfill is saved', persisted.find((e) => e.id === 'bbbbbbbbbbbb').trackFolder === 'Silverstone');

  // Same name, different bytes: not the same setup (and searched once only).
  fs.writeFileSync(path.join(settingsDir, 'Spa', 'Sent on Discord.svm'), svm('someone else'));
  const again = new SetupLibrary(libDir, stub, settingsDir).list().find((e) => e.id === 'cccccccccccc');
  check('searched once only; a same-name different file is not taken', again.trackFolder === '');

  // New imports: from LMU's folder, and from elsewhere.
  fs.writeFileSync(path.join(settingsDir, 'Lemans', 'Le Mans quali.svm'), svm('lm'));
  const imp = lib.importFrom(path.join(settingsDir, 'Lemans', 'Le Mans quali.svm'), {});
  check('an import from Settings/<track>/ takes the track', imp.ok && imp.entry.trackFolder === 'Lemans', imp.entry && imp.entry.trackFolder);
  check('…and the folder name when no garage save names it', imp.entry.trackName === 'Lemans', imp.entry.trackName);
  const dl = path.join(root, 'Downloads');
  fs.mkdirSync(dl);
  fs.writeFileSync(path.join(dl, 'from a mate.svm'), svm('dl'));
  const out = lib.importFrom(path.join(dl, 'from a mate.svm'), {});
  check('an import from anywhere else has no track', out.ok && out.entry.trackFolder === '');
  const deep = path.join(settingsDir, 'Spa', 'old');
  fs.mkdirSync(deep);
  fs.writeFileSync(path.join(deep, 'x.svm'), svm('deep'));
  check('a subfolder of a track folder is not a track', lib.importFrom(path.join(deep, 'x.svm'), {}).entry.trackFolder === '');

  // Picked by hand (the publish dialog).
  const bad = lib.update(out.entry.id, { trackFolder: 'Narnia' });
  check('a track that is not an LMU folder is refused', !bad.ok, bad.error);
  const good = lib.update(out.entry.id, { trackFolder: 'silverstone' });
  check(
    'a picked track is stored as LMU spells it, with its name',
    good.ok && good.entry.trackFolder === 'Silverstone' && good.entry.trackName === 'Silverstone Grand Prix Circuit - ELMS',
    JSON.stringify(good.entry && [good.entry.trackFolder, good.entry.trackName]),
  );
  check('track folders listed', JSON.stringify(lib.trackFolders()) === '["Lemans","Silverstone","Spa"]', JSON.stringify(lib.trackFolders()));
  check('no install: no folders', new SetupLibrary(path.join(root, 'lib3'), stub, null).trackFolders().length === 0);

  // LMU rewrites a setup it loads (livery path, laps-of-fuel labels): still
  // the same setup. A different wing is not. (The real RCF Silverstone case.)
  {
    const lmuSvm = (veh, wing, laps) =>
      ['[GENERAL]', 'VehicleClassSetting=GT3 Lexus_RCF_LMGT3 WEC2025', `//VEH=${veh}`,
        `FuelCapacitySetting=0//97.0L (${laps} laps)`, '[REARWING]', `RWSetting=${wing}//12.3 deg`, ''].join(NL);
    const dir2 = path.join(root, 'lib4');
    fs.mkdirSync(path.join(dir2, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir2, 'files', 'dddddddddddd.svm'), lmuSvm('397_26_LEXUS.VEH', 5, '26.3'));
    fs.writeFileSync(path.join(dir2, 'files', 'eeeeeeeeeeee.svm'), lmuSvm('397_26_LEXUS.VEH', 7, '26.3'));
    fs.writeFileSync(path.join(settingsDir, 'Silverstone', 'RCF SIL Endu.svm'), lmuSvm('78_26_AKKO.VEH', 5, '26.4'));
    fs.writeFileSync(path.join(settingsDir, 'Spa', 'RCF other.svm'), lmuSvm('78_26_AKKO.VEH', 5, '26.4'));
    fs.writeFileSync(path.join(dir2, 'library.json'), JSON.stringify([
      { ...base, id: 'dddddddddddd', name: 'RCF SIL Endu', trackFolder: '', trackName: '', savedAt: '2026-12-03T11:48:00Z', fileName: 'dddddddddddd.svm' },
      { ...base, id: 'eeeeeeeeeeee', name: 'RCF other', trackFolder: '', trackName: '', savedAt: '2026-12-03T11:48:00Z', fileName: 'eeeeeeeeeeee.svm' },
    ]));
    const l4 = new SetupLibrary(dir2, stub, settingsDir).list();
    check('re-saved by LMU (livery, lap labels): still found', l4.find((e) => e.id === 'dddddddddddd').trackFolder === 'Silverstone');
    check('same name, different wing: not taken', l4.find((e) => e.id === 'eeeeeeeeeeee').trackFolder === '');
  }

  fs.rmSync(root, { recursive: true, force: true });
}

/* ---- files already written under names LMU cannot list -----------------------
 *
 * Before simFileBase, downloads landed as "track — GT3 — …" and never showed
 * in game. repairSimNames renames them once; it must leave plain names (the
 * driver's own) alone and never overwrite.
 */
(async () => {
  const { SetupLibrary } = require('../dist/telemetry/setupLibrary.js');
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-setupfix-'));
  const settingsDir = path.join(root, 'Settings');
  const lemans = path.join(settingsDir, 'Lemans');
  fs.mkdirSync(lemans, { recursive: true });
  let pokes = 0;
  const stub = { refreshSetupFiles: async () => (pokes++, { ok: true }) };
  fs.writeFileSync(path.join(lemans, 'Circuit de la Sarthe — GT3 — BMW setup for saturday.svm'), 'A');
  fs.writeFileSync(path.join(lemans, 'Yama’s wet.svm'), 'B');
  fs.writeFileSync(path.join(lemans, "Yama's wet.svm"), 'MINE');
  fs.writeFileSync(path.join(lemans, 'Plain one.svm'), 'C');
  fs.writeFileSync(path.join(lemans, 'AutoSave.rrbin'), 'R');

  const n = await new SetupLibrary(path.join(root, 'lib'), stub, settingsDir).repairSimNames();
  const after = fs.readdirSync(lemans).sort();
  check('repair renames the two non-ASCII setups', n === 2, String(n));
  check(
    'the em-dash download is now plain',
    fs.readFileSync(path.join(lemans, 'Circuit de la Sarthe - GT3 - BMW setup for saturday.svm'), 'utf8') === 'A',
  );
  check('a clash is suffixed, never overwritten', fs.readFileSync(path.join(lemans, "Yama's wet (2).svm"), 'utf8') === 'B');
  check("the driver's own plain file is untouched", fs.readFileSync(path.join(lemans, "Yama's wet.svm"), 'utf8') === 'MINE');
  check('nothing non-ASCII is left', after.every((f) => /^[\x20-\x7E]*$/.test(f)), after.join(' | '));
  check('the sim is told to rescan', pokes === 1, String(pokes));
  check('a second run finds nothing', (await new SetupLibrary(path.join(root, 'lib'), stub, settingsDir).repairSimNames()) === 0);
  check('no install: repair is a no-op', (await new SetupLibrary(path.join(root, 'lib3'), stub, null).repairSimNames()) === 0);
  fs.rmSync(root, { recursive: true, force: true });

  console.log(failures === 0 ? '\nAll setup checks passed.' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
})();
