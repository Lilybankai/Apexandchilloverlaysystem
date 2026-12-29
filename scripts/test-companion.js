/**
 * scripts/test-companion.js — the PC's half of the phone companion.
 * -----------------------------------------------------------------------------
 * electron/companion-cloud.js against a fake server that keeps the contract
 * (mobile/docs/CONTRACT.md) and a fake clock: when it syncs, when it goes
 * quiet, that a command is carried out once whatever is lost on the way, and
 * that nothing a phone sends reaches the screen or the voice uncleaned. Then
 * the wiring: the engineer's mute rules, the bindable action, the panel cards.
 *
 * Run: node scripts/test-companion.js   (needs dist/ for the last sections)
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const C = require('../electron/companion-cloud');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? `   [${detail}]` : ''}`);
}

const PC = '11111111-1111-4111-8111-111111111111';
const ME = 'user-me';
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** A PC, its server and its clock. `over` replaces deps; `store` survives a restart. */
function rig(over = {}) {
  const r = {
    t: 1_000_000,
    uid: ME,
    fast: false,
    gate: 'ready',
    overlaysOn: false,
    blocked: '',
    disk: over.disk || [],
    queue: [], // what the next pc_sync hands back
    syncs: [],
    acks: [],
    installs: [],
    toggles: [],
    notices: [],
    spoken: [],
    states: [],
    syncReply: null,
    ackReply: null,
    installReply: { ok: true, inGame: true, inGameName: 'Spa race', entry: {} },
  };
  r.companion = C.createCompanion({
    auth: {
      stateForUi: () => ({ signedIn: !!r.uid, user: r.uid ? { id: r.uid } : null }),
      rpc: async (fn, args) => {
        if (fn === 'pc_sync') {
          r.syncs.push(args);
          if (r.syncReply) return r.syncReply();
          return { ok: true, body: { ok: true, commands: r.queue.splice(0) } };
        }
        r.acks.push(args);
        return r.ackReply ? r.ackReply() : { ok: true, body: { ok: true } };
      },
    },
    pcId: PC,
    store: {
      load: async () => JSON.parse(JSON.stringify(r.disk)),
      save: async (rows) => { r.disk = JSON.parse(JSON.stringify(rows)); },
    },
    collect: () => ({ appVersion: '1.0.0', sim: 'lmu', onTrack: r.fast, simRunning: true, overlaysOn: r.overlaysOn }),
    isFast: () => r.fast,
    setupGate: () => r.gate,
    installSetup: async (id) => { r.installs.push(id); return r.installReply; },
    overlays: {
      isOn: () => r.overlaysOn,
      start: async () => { r.toggles.push('start'); r.overlaysOn = true; },
      stop: async () => { r.toggles.push('stop'); r.overlaysOn = false; },
      blocked: () => r.blocked,
    },
    notify: (x) => r.notices.push(x),
    speak: (text, kind) => r.spoken.push({ text, kind }),
    onChange: (s) => r.states.push(s),
    now: () => r.t,
    ...over.deps,
  });
  /** Move the clock and let everything that follows finish. */
  r.pass = async (ms = 30_000) => {
    r.t += ms;
    void r.companion.tick();
    await settle();
    await r.companion.settled();
    await settle();
  };
  r.send = async (kind, payload, more = {}) => {
    const cmd = { id: uuid(), kind, payload, from_user: ME, from_name: 'Carl', ...more };
    r.queue.push(cmd);
    await r.pass();
    return cmd;
  };
  return r;
}

(async () => {
  console.log('\nThe loop');
  {
    const r = rig();
    await r.pass(0);
    check('first tick syncs at once, with this PC\'s id', r.syncs.length === 1 && r.syncs[0].p_pc_id === PC);
    for (let i = 0; i < 9; i++) await r.pass(3000);
    check('idle: nothing more for 27 s', r.syncs.length === 1, r.syncs.length);
    await r.pass(3000);
    check('…then again at 30 s', r.syncs.length === 2);
    r.fast = true;
    for (let i = 0; i < 5; i++) await r.pass(3000);
    check('on track: every 3 s', r.syncs.length === 7, r.syncs.length);
    for (let i = 0; i < 5; i++) await r.pass(2999);
    check('…timer jitter does not skip beats', r.syncs.length === 12, r.syncs.length);
    r.uid = null;
    await r.pass();
    check('signed out: silent', r.syncs.length === 12);
  }
  {
    const r = rig();
    r.syncReply = () => ({ ok: false, status: 0, error: 'offline' });
    for (let i = 0; i < 1200; i++) await r.pass(3000); // an hour
    check('an hour offline backs off to every 5 min', r.syncs.length >= 12 && r.syncs.length <= 17, r.syncs.length);
    r.syncReply = null;
    await r.pass(300_000);
    const at = r.syncs.length;
    await r.pass(30_000);
    check('…and recovers to 30 s', r.syncs.length === at + 1);
  }
  {
    const r = rig();
    r.fast = true;
    r.syncReply = () => ({ ok: false, status: 404, error: 'Could not find the function public.pc_sync' });
    for (let i = 0; i < 1201; i++) await r.pass(3000);
    check('no migration: asked every 30 min, even on track', r.syncs.length === 3, r.syncs.length);
    r.companion.shutdown();
    await settle();
    check('…and not at quit', r.syncs.length === 3);
  }
  {
    const r = rig();
    r.syncReply = () => { throw new Error('boom'); };
    const err = console.error;
    console.error = () => {};
    let threw = false;
    try { await r.pass(0); } catch { threw = true; }
    console.error = err;
    check('a throwing transport never escapes', !threw && r.syncs.length === 1);
  }
  {
    const r = rig();
    await r.pass(0);
    r.companion.shutdown();
    r.companion.shutdown();
    await settle();
    check('quit says closing, once', r.syncs.length === 2 && r.syncs[1].p_state.closing === true);
    await r.pass();
    check('…and the loop is over', r.syncs.length === 2);
  }
  {
    const r = rig();
    await r.send('pit_call', { inLaps: 2, jobs: [] });
    r.companion.setEnabled(false);
    await settle();
    check('switched off: says closing and clears the cards',
      r.syncs.at(-1).p_state.closing === true && r.companion.stateForUi().pitCalls.length === 0);
    const at = r.syncs.length;
    await r.pass(600_000);
    check('…then sends nothing', r.syncs.length === at);
    r.companion.setEnabled(true);
    await settle();
    check('switched on: syncs at once', r.syncs.length === at + 1);
  }
  {
    const r = rig();
    let reply;
    r.syncReply = () => new Promise((res) => { reply = res; });
    void r.companion.tick();
    await settle();
    r.uid = 'someone-else';
    void r.companion.tick();
    reply({ ok: true, body: { ok: true, commands: [{ id: uuid(), kind: 'overlays', payload: { on: true } }] } });
    await settle();
    check('an answer for the last account is dropped', r.toggles.length === 0 && r.acks.length === 0);
  }

  console.log('\nSetups');
  {
    const r = rig();
    const setupId = uuid();
    const cmd = await r.send('setup_install', { setupId, name: 'x' });
    check('installed through the injected Setups path', r.installs.join() === setupId);
    check('acked done, with the in-game name', r.acks.length === 1 && r.acks[0].p_id === cmd.id &&
      r.acks[0].p_status === 'done' && /Spa race/.test(r.acks[0].p_result), r.acks[0] && r.acks[0].p_result);
    r.queue.push(cmd);
    await r.pass();
    check('offered again: re-acked, not re-installed', r.installs.length === 1 && r.acks.length === 2 && r.acks[1].p_status === 'done');

    const again = rig({ disk: r.disk });
    again.queue.push(cmd);
    await again.pass(0);
    check('…and the same after a restart', again.installs.length === 0 && again.acks.length === 1 && again.acks[0].p_status === 'done');
  }
  {
    const r = rig();
    await r.send('setup_install', { setupId: '../../evil' });
    check('a bad id is refused without a download', r.installs.length === 0 && r.acks[0].p_status === 'failed');
    r.gate = 'Switch Apex to Le Mans Ultimate on the PC, then send it again.';
    await r.send('setup_install', { setupId: uuid() });
    check('another sim: failed with the reason', r.installs.length === 0 && r.acks[1].p_result === r.gate);
    r.gate = 'later';
    const held = await r.send('setup_install', { setupId: uuid() });
    check('on track: left with the server, unanswered', r.installs.length === 0 && r.acks.length === 2);
    r.gate = 'ready';
    r.queue.push(held);
    await r.pass();
    check('…and installed when offered again in the garage', r.installs.length === 1 && r.acks[2].p_status === 'done');
    r.installReply = { ok: true, inGame: false, inGameError: 'Apex could not find your Le Mans Ultimate folder, so it cannot…', entry: {} };
    await r.send('setup_install', { setupId: uuid() });
    check('no LMU: a short human reason', r.acks[3].p_status === 'failed' &&
      r.acks[3].p_result.startsWith('Le Mans Ultimate was not found on this PC.'), r.acks[3].p_result);
    check('the message it matches is still the library\'s', /Apex could not find your Le Mans Ultimate folder/.test(read('src/telemetry/setupLibrary.ts')));
    r.installReply = { ok: false, error: 'Download refused (not_found).' };
    await r.send('setup_install', { setupId: uuid() });
    check('a refused download is failed with its reason', r.acks[4].p_result === 'Download refused (not_found).');
  }
  {
    // Closed half way through: the disk knows the id, nothing knows the outcome.
    const id = uuid();
    const r = rig({ disk: [{ id, kind: 'setup_install', uid: ME, at: 1 }] });
    r.queue.push({ id, kind: 'setup_install', payload: { setupId: uuid() }, from_user: ME });
    await r.pass(0);
    check('cut off mid-install: failed, never run twice', r.installs.length === 0 && r.acks[0].p_status === 'failed');
  }

  console.log('\nOverlays');
  {
    const r = rig();
    await r.send('overlays', { on: true });
    check('on: started', r.toggles.join() === 'start' && r.acks[0].p_status === 'done');
    await r.send('overlays', { on: true });
    check('already on: not restarted', r.toggles.length === 1 && r.acks[1].p_status === 'done');
    r.queue.push({ id: uuid(), kind: 'overlays', payload: { on: true }, created_at: '2026-01-01T00:00:02Z' });
    r.queue.push({ id: uuid(), kind: 'overlays', payload: { on: false }, created_at: '2026-01-01T00:00:01Z' });
    await r.pass();
    check('two at once run in the order they were sent', r.toggles.join() === 'start,stop,start' && r.overlaysOn);
    await r.send('overlays', { on: 'no' });
    check('anything but a boolean is refused', r.acks.at(-1).p_status === 'failed' && r.overlaysOn);
    r.overlaysOn = false;
    r.blocked = 'Pick a sim in Apex on the PC first.';
    await r.send('overlays', { on: true });
    check('blocked: failed with the reason', r.acks.at(-1).p_result === r.blocked && !r.overlaysOn);
  }
  {
    const r = rig({ deps: { overlays: { isOn: () => false, start: async () => {}, stop: async () => {}, blocked: () => '' } } });
    await r.send('overlays', { on: true });
    check('a start that did not take is failed', r.acks[0].p_status === 'failed');
  }

  console.log('\nPit calls');
  {
    const r = rig();
    const call = { inLaps: 3, jobs: ['repair', 'tyres', 'energy'] };
    const cmd = await r.send('pit_call', call, { from_user: 'sam', from_name: 'Sam' });
    check('spoken as the contract says it', r.spoken[0].text === 'Box in 3 laps. Energy, tyres, repair.', r.spoken[0].text);
    check('on screen, with who it is from', r.notices[0].text === 'Sam: Box in 3 laps · energy, tyres, repair', r.notices[0].text);
    check('waiting on the panel, unanswered', r.companion.stateForUi().pitCalls.length === 1 && r.acks.length === 0);
    r.queue.push(cmd);
    await r.pass();
    check('offered again while waiting: not shown twice', r.notices.length === 1 && r.companion.stateForUi().pitCalls.length === 1);
    const res = await r.companion.answer(cmd.id, 'confirmed');
    check('confirmed: acked, card gone', res.ok && r.acks[0].p_status === 'confirmed' && r.companion.stateForUi().pitCalls.length === 0);
    check('a second answer finds nothing', (await r.companion.answer(cmd.id, 'declined')).ok === false && r.acks.length === 1);
    check('it touches nothing but screen, voice and the answer', r.toggles.length === 0 && r.installs.length === 0);
  }
  {
    const r = rig();
    await r.send('pit_call', { inLaps: 5, jobs: [] }, { from_user: 'sam' });
    const b = await r.send('pit_call', { inLaps: 1, jobs: ['fuel'] }, { from_user: 'sam' });
    check('a new call replaces the same sender\'s', r.companion.stateForUi().pitCalls.map((c) => c.id).join() === b.id);
    const c = await r.send('pit_call', { inLaps: 0, jobs: [] }, { from_user: 'alex' });
    check('another sender\'s stands beside it', r.companion.stateForUi().pitCalls.length === 2);
    await r.companion.answer(null, 'confirmed');
    check('the wheel button answers the newest', r.acks[0].p_id === c.id);
    await r.companion.answer(b.id, 'declined');
    check('declined is sent', r.acks[1].p_status === 'declined');
    await r.send('pit_call', { inLaps: 4, jobs: [] });
    await r.pass(601_000);
    check('ten minutes on, the card goes', r.companion.stateForUi().pitCalls.length === 0);
    r.ackReply = () => ({ ok: true, body: { ok: false, reason: 'expired' } });
    const late = await r.send('pit_call', { inLaps: 4, jobs: [] });
    check('too late is said, not hidden', (await r.companion.answer(late.id, 'confirmed')).ok === false);
  }
  {
    const r = rig();
    const cmd = await r.send('pit_call', { inLaps: 2, jobs: [] });
    r.ackReply = () => ({ ok: false, status: 0, error: 'offline' });
    const res = await r.companion.answer(cmd.id, 'confirmed');
    check('offline: accepted, marked not sent', res.ok && res.sent === false);
    r.ackReply = null;
    await r.pass();
    check('…and sent with the next sync', r.acks.length === 2 && r.acks[1].p_status === 'confirmed');
    await r.pass();
    check('…once', r.acks.length === 2);

    const p = await r.send('pit_call', { inLaps: 2, jobs: [] });
    const again = rig({ disk: r.disk });
    again.queue.push(p);
    await again.pass(0);
    check('restarted before answering: the driver is asked again', again.companion.stateForUi().pitCalls.length === 1);
  }
  for (const bad of [{}, { inLaps: 51, jobs: [] }, { inLaps: -1 }, { inLaps: 1.5 }, { inLaps: '3' }, null]) {
    const r = rig();
    await r.send('pit_call', bad);
    check(`refused: ${JSON.stringify(bad)}`, r.acks[0].p_status === 'failed' && r.notices.length === 0);
  }
  check('0 laps is this lap, 1 is singular', C.pitCallSpeech({ inLaps: 0, jobs: [], note: '' }) === 'Box this lap.' &&
    C.pitCallSpeech({ inLaps: 1, jobs: ['no_repair', 'swap'], note: 'watch the kerb' }) === 'Box in 1 lap. No repair, driver swap. watch the kerb.');
  check('unknown and repeated jobs are dropped', C.cleanPitCall({ inLaps: 1, jobs: ['fuel', 'fuel', 'rm -rf', {}] }).jobs.join() === 'fuel');

  console.log('\nMessages and untrusted text');
  {
    const r = rig();
    await r.send('message', { text: 'Rain\nin 5\u202E min\u0000utes ' + 'x'.repeat(5000) }, { from_user: 'sam', from_name: 'S\nam'.padEnd(200, 'y') });
    const shown = r.companion.stateForUi().messages[0];
    check('capped, one line, no control or bidi characters',
      [...shown.text].length <= 120 && /^Rain in 5 min utes x/.test(shown.text) && [...shown.from].length <= 24, shown.text.slice(0, 24));
    check('the voice gets one line', !/[\r\n]/.test(r.spoken[0].text));
    check('acked done', r.acks[0].p_status === 'done');
    r.companion.dismiss(shown.id);
    check('dismissed', r.companion.stateForUi().messages.length === 0);
    await r.send('message', { text: '\n\t ' });
    check('an empty one is refused', r.acks[1].p_status === 'failed' && r.notices.length === 1);
    await r.send('format_c', { x: 1 });
    check('an unknown kind is refused', r.acks[2].p_status === 'failed');
    r.queue.push(null, 7, { id: 'x' }, { kind: 'overlays' });
    await r.pass();
    check('rubbish is ignored', r.acks.length === 3);
    check('half an emoji is never left behind', C.cleanText('a😀😀', 2) === 'a😀');
  }
  {
    const r = rig();
    for (let i = 0; i < C.MEMORY_MAX + 30; i++) await r.send('message', { text: 'hi' });
    check('the memory is bounded', r.disk.length <= C.MEMORY_MAX + 1, r.disk.length);
    check('…and holds no working state', r.disk.every((e) => !('sending' in e)));
  }
  {
    const s = C.cleanState({ track: 'y'.repeat(9999), car: 5, extra: 'secret', onTrack: 1 });
    check('state: known keys only, short, well under 4 KB', !('extra' in s) && !('car' in s) && s.track.length === 80 && s.onTrack === false);
  }
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-companion-'));
    const store = C.fileStore(path.join(dir, 'deep', 'c.json'));
    check('no file yet: empty', (await store.load()).length === 0);
    await store.save([{ id: PC }]);
    check('the file round-trips', (await store.load())[0].id === PC);
    fs.writeFileSync(path.join(dir, 'deep', 'c.json'), '{oops');
    check('a corrupt file: empty', (await store.load()).length === 0);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  console.log('\nThe engineer and the button');
  {
    const { EngineerService } = require('../electron/engineer');
    const say = (over) => {
      const lines = [];
      EngineerService.prototype.sayFromPitWall.call(
        { running: true, readoutsPreset: () => 'essential', sayReadout: (t, m) => lines.push(m.kind), ...over }, 'Box in 3 laps.', 'pitCall');
      return lines.length;
    };
    check('spoken with the engineer on', say({}) === 1);
    check('silent with it off, or readouts Off', say({ running: false }) === 0 && say({ readoutsPreset: () => 'off' }) === 0);
    const gate = require('../dist/telemetry/radioGate');
    check('waits for a straight, and "keep quiet" holds it', ['pitCall', 'teamMessage'].every(
      (k) => gate.urgencyOf(k) === 'priority' && !gate.breaksQuiet(k)));

    const { createActions } = require('../electron/actions');
    let calls = 0;
    const acts = createActions({ confirmPitCall: async () => (++calls, { ok: true, line: 'Box in 3 laps' }) });
    const a = acts.list().find((x) => x.id === 'companion.confirmPit');
    const res = await acts.run('companion.confirmPit', 1);
    check('"Confirm pit call" is bindable in every sim', !!a && a.kind === 'pulse' && !a.sims);
    check('…and says the pit menu is the driver\'s', calls === 1 && /Set the pit menu yourself/.test(res.notice));
    check('nothing waiting is said', (await createActions({ confirmPitCall: async () => ({ ok: false, error: 'no pit call is waiting' }) })
      .run('companion.confirmPit', 1)).ok === false);
  }

  console.log('\nThe panel cards');
  {
    class Node {
      constructor(tag) { this.tag = tag; this.children = []; this.on = {}; this.hidden = false; this.textContent = ''; }
      append(...k) { for (const c of k) { c.parent = this; this.children.push(c); } }
      replaceChildren(...k) { this.children = []; this.append(...k); }
      remove() { this.parent.children = this.parent.children.filter((c) => c !== this); }
      addEventListener(t, fn) { this.on[t] = fn; }
      all() { return [this, ...this.children.flatMap((c) => c.all())]; }
      button(label) { return this.all().find((x) => x.tag === 'button' && x.textContent === label); }
    }
    const box = new Node('div');
    const answers = [];
    let push;
    let reply = { ok: true };
    const src = read('electron/control-panel/companion-panel.js');
    vm.runInNewContext(src, {
      document: { querySelector: (s) => (s === '#phone-calls' ? box : null), createElement: (t) => new Node(t) },
      window: { apex: { companion: {
        state: async () => ({ pitCalls: [], messages: [] }),
        answer: async (id, a) => { answers.push(`${id}:${a}`); return reply; },
        dismiss: async (id) => { answers.push(`dismiss:${id}`); },
        onState: (fn) => { push = fn; },
      } } },
    });
    await settle();
    check('nothing waiting: hidden', box.hidden === true);
    push({ pitCalls: [{ id: 'a', from: 'Sam', line: '<img src=x onerror=1>' }], messages: [{ id: 'm', from: 'Sam', text: 'hi' }] });
    check('a call and a message: shown', !box.hidden && box.children.length === 2);
    check('text stays text', box.all().some((x) => x.textContent === '<img src=x onerror=1>') && !/innerHTML\s*=/.test(src));
    box.button('Confirm').on.click();
    box.button('Confirm').on.click();
    await settle();
    check('two clicks, one answer', answers.join() === 'a:confirmed', answers.join());
    reply = { ok: false };
    box.button("Can't do it").on.click();
    await settle();
    check('too late: says so', answers[1] === 'a:declined' && box.all().some((x) => /already ended/.test(x.textContent)));
    box.button('Dismiss').on.click();
    await settle();
    check('a message is dismissed', answers[2] === 'dismiss:m');
  }

  console.log('\nThe wiring in main');
  {
    const main = read('electron/main.js');
    const fn = (name) => main.slice(main.indexOf(`function ${name}(`), main.indexOf('\n}\n', main.indexOf(`function ${name}(`)));
    check('the 3 s path reads no settings from disk', !/loadSettings|readFileSync/.test(fn('companionState')));
    check('…nor does the cadence or the install gate', !/loadSettings/.test(fn('startCompanion').split('createCompanion(')[1]));
    check('the panel and the phone share one install', main.split('downloadCommunitySetup(').length === 3 &&
      main.split("rpc('download_setup'").length === 2);
    check('installs wait while on track', /feedOnTrack\) return 'later'/.test(fn('startCompanion')));
    check('off at quit', /before-quit'[\s\S]{0,60}companion\.shutdown\(\)/.test(main));
    check('the switch defaults on', /companion: true,/.test(main) && /id="companion-toggle"/.test(read('electron/control-panel/index.html')));
    const slugs = require('../electron/control-panel/feature-catalog').allSlugs();
    check('its counters are in the catalog', ['action:companion.pit-call', 'action:companion.command'].every(
      (s) => slugs.includes(s) && read('electron/companion-cloud.js').includes(s)));
    // An allow-list, so a new top-level folder stays out of the installer.
    const files = require('../electron-builder.js').files;
    check('the phone app is not packaged into the installer', files.every((f) => f.startsWith('!') || /^(electron|dist|overlay|data)\/|^package\.json$|^CHANGELOG\.md$/.test(f)));
  }

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})();
