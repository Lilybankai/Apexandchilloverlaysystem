/**
 * scripts/test-planner-panel.js: the Stint plan page actually RENDERS.
 * -----------------------------------------------------------------------------
 * Same reason as test-engineer-panel.js: a tab blanked by a throw passes every
 * test that only reads the source. This runs the real planner-calc.js and
 * planner-panel.js in a vm against a small stand-in page and a made-up team,
 * in every state the page has, and reads what it painted.
 *
 * Run: npm run test:planner-panel
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PANEL = path.join(__dirname, '..', 'electron', 'control-panel');
const source = (file) => fs.readFileSync(path.join(PANEL, file), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HOUR = 3600e3;

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(err.stack).split('\n').slice(0, 7).join('\n        ')}`);
  }
}

/** A race with four drivers. `done` stints are behind it, 44 minutes each against 40 planned. */
function bundle(P, { done = null, stints = true, startsIn = 50 * HOUR } = {}) {
  const start = done === null ? Date.now() + startsIn : Date.now() - (done * 44 + 10) * 60e3;
  const iso = (t) => new Date(t).toISOString();
  const b = {
    event: {
      id: 'e1', team_id: 'p1', name: 'Test 12 hours', track_id: 'circuit-de-la-sarthe_13624', class: 'GT3', car_number: '46',
      start_at_utc: iso(start), actual_start_at_utc: done === null ? null : iso(start), length_min: 720, planned_stint_min: 40,
      min_drivers_per_hour: 2, max_continuous_min: 180, strategy: null, status: done === null ? 'draft' : 'live',
      tyre_allocation: 60, tyres_left_override: null, basis: null, notes: null, sent_at: null,
    },
    drivers: ['Alex Hart', 'Bea Lindqvist', 'Dario Conti', '<b>Mika</b>'].map((display_name, i) => ({ id: `d${i}`, user_id: `u${i}`, display_name, sort: i })),
    availability: [],
    stints: [],
  };
  for (const d of b.drivers) for (let h = 0; h < 12; h++) b.availability.push({ event_id: 'e1', driver_id: d.id, hour_index: h, value: 'Y' });
  if (stints) {
    b.stints = P.generateDraft(b, 'doubles').map((s, i) => ({
      ...s, id: `s${i}`, status: i < done ? 'done' : i === done ? 'on_track' : 'planned', updated_at: iso(start - HOUR), extra_tyres: 0, source: 'manual',
      actual_start_at: done !== null && i <= done ? iso(start + i * 44 * 60e3) : null, actual_end_at: i < done ? iso(start + (i + 1) * 44 * 60e3) : null, tyre_change: null, laps: null,
    }));
  }
  return b;
}

/** Load the page. `make(P)` gives the race; `answers` replaces single calls. */
async function open({ make, answers = {}, role = 'manager', beta = true, cloud = {}, view = 'plan' } = {}) {
  const els = {};
  const el = (id) => (els[id] = els[id] || {
    id, innerHTML: '', textContent: '', hidden: true, dataset: {}, elements: {}, on: {},
    addEventListener(type, fn) { (this.on[type] = this.on[type] || []).push(fn); },
    querySelector: () => null, querySelectorAll: () => [], contains: () => false,
    getAttribute: () => 'true', setAttribute() {}, toggleAttribute() {}, closest: () => el('wrap'),
  });
  const calls = [];
  const problems = [];
  let race = null;
  const planner = {
    async call(name, ...args) {
      calls.push([name, ...args]);
      if (answers[name]) return answers[name](...args);
      if (name === 'open') return { ok: true, teamId: 'p1', role, events: race ? [race.event] : [] };
      if (name === 'events') return { ok: true, events: race ? [race.event] : [] };
      if (name === 'load') return { ok: true, bundle: structuredClone(race) };
      return { ok: true };
    },
  };
  const state = { signedIn: true, selfUserId: 'u1', activeTeamId: 't1', teams: [{ id: 't1', name: 'Harbour Racing', members: [{ user_id: 'u0', name: 'Alex Hart' }] }], ...cloud };
  const window = {
    apex: { planner, onTeamCloud() {}, teamCloudState: async () => state, onUpdate() {}, getUpdateState: async () => ({ channel: beta ? 'beta' : 'latest' }) },
    apexTeam: { setPlan() {} },
  };
  const context = vm.createContext({
    window, console, Date, Intl, URL, setTimeout: () => 0, clearTimeout() {}, CSS: { escape: (s) => s },
    localStorage: { getItem: (k) => (k === 'apex.panel.team.view' ? view : ''), setItem() {} },
    document: { getElementById: el, addEventListener() {}, activeElement: null, hidden: false },
  });
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', (e) => problems.push(e));
  vm.runInContext(source('planner-calc.js'), context, { filename: 'planner-calc.js' });
  race = make ? make(window.APEX_PLANNER) : null;
  vm.runInContext(source('planner-panel.js'), context, { filename: 'planner-panel.js' });
  await wait(20);
  const html = () => ['note', 'form', 'now', 'hours', 'plan'].map((p) => el(`pln-${p}`).innerHTML).join('\n');
  /** Press a button the way the page hears it. */
  const press = async (dataset) => {
    const btn = { dataset, getAttribute: () => 'false' };
    for (const fn of els.wrap.on.click) fn({ target: { closest: (sel) => (sel === '[data-act]' ? btn : null) } });
    await wait(20);
  };
  assert.deepEqual(problems, []);
  return { el, html, press, calls, race, problems };
}
const count = (html, re) => (html.match(re) || []).length;

(async () => {
  await check('hidden outside the beta channel, and asks the cloud nothing', async () => {
    const p = await open({ beta: false, make: (P) => bundle(P) });
    assert.equal(p.el('team-view').hidden, true);
    assert.equal(p.el('pln').hidden, true);
    assert.deepEqual(p.calls, []);
  });

  await check('the pit wall is what opens until the plan is picked', async () => {
    const p = await open({ view: '', make: (P) => bundle(P) });
    assert.equal(p.el('team-view').hidden, false);
    assert.equal(p.el('pln').hidden, true);
    assert.deepEqual(p.calls, []);
  });

  await check('signed out, no team, not switched on, offline and no race each say so', async () => {
    const no = (reason) => ({ answers: { open: () => ({ ok: false, reason, error: 'No connection.' }) } });
    assert.match((await open({ cloud: { signedIn: false } })).html(), /Sign in first/);
    assert.match((await open({ cloud: { teams: [], activeTeamId: null } })).html(), /You need a team/);
    assert.match((await open(no('off'))).html(), /Not switched on yet/);
    assert.match((await open(no('offline'))).html(), /No connection\.[\s\S]*Try again/);
    assert.match((await open()).html(), /Set up a race/);
    const driver = (await open({ role: 'driver' })).html();
    assert.match(driver, /A team manager sets up the race/);
    assert.doesNotMatch(driver, /Set up a race/);
  });

  await check('before the race: every stint, every driver, one click to change', async () => {
    const p = await open({ make: (P) => bundle(P) });
    const html = p.html();
    assert.equal(count(html, /class="pln-row"/g), 18);
    assert.equal(count(html, /data-act="driver"/g), 18 * 4);
    assert.match(html, /nothing to sort out/);
    assert.doesNotMatch(html, /<b>Mika<\/b>/);
    const to = p.race.stints[0].driver_id === 'd1' ? 'd2' : 'd1';
    await p.press({ act: 'driver', row: '0', driver: to });
    const [, stint, driver] = p.calls.find((c) => c[0] === 'setDriver');
    assert.deepEqual([stint.id, driver], ['s0', to]);
    await p.press({ act: 'driver', row: '0', driver: p.race.stints[0].driver_id });
    assert.equal(p.calls.filter((c) => c[0] === 'setDriver').length, 1, 'the driver already there is not a change');
  });

  await check('a warning sits beside the stint it is about', async () => {
    const p = await open({ make: (P) => { const b = bundle(P); b.stints[4].driver_id = null; return b; } });
    const row = p.html().split('class="pln-row"')[5];
    assert.match(row, /Nobody picked yet/);
    assert.match(p.html(), /1 thing to sort out/);
  });

  await check('no stints yet: the draft fills all of them', async () => {
    const p = await open({ make: (P) => bundle(P, { stints: false }) });
    assert.match(p.html(), /No stints yet/);
    await p.press({ act: 'fill' });
    const saved = p.calls.find((c) => c[0] === 'savePlan');
    assert.equal(saved[3].length, 18);
    assert.ok(saved[3].every((r) => r.driver_id));
  });

  await check('in the race: who is in, who is next, how late, and one button', async () => {
    const p = await open({ make: (P) => bundle(P, { done: 5 }) });
    const html = p.html();
    for (const words of [/In the car/, /Next/, /20 min late/, /Tyres left/, /Undo this stop/, /Stints average 44 min, planned 40/]) assert.match(html, words);
    assert.doesNotMatch(html, /Log stops from this PC/, 'hidden without that part');
    await p.press({ act: 'end' });
    const [, , cur, next] = p.calls.find((c) => c[0] === 'endStint');
    assert.deepEqual([cur.id, next.id], ['s5', 's6']);
    await p.press({ act: 'undo' });
    const undo = p.calls.find((c) => c[0] === 'undoStop');
    assert.deepEqual([undo[2].id, undo[3].id], ['s4', 's5']);
  });

  await check('a driver can read all of it and change none of it', async () => {
    const html = (await open({ role: 'driver', make: (P) => bundle(P) })).html();
    assert.equal(count(html, /class="pln-row"/g), 18);
    assert.doesNotMatch(html, /data-act="(driver|tyre|fill|send|fix)"/);
  });

  await check('a refused change says why and shows what is there now', async () => {
    const p = await open({ make: (P) => bundle(P), answers: { setDriver: () => ({ ok: false, reason: 'stale', error: 'Somebody changed the plan first.' }) } });
    const loads = () => p.calls.filter((c) => c[0] === 'load').length;
    const before = loads();
    await p.press({ act: 'driver', row: '0', driver: p.race.stints[0].driver_id === 'd1' ? 'd2' : 'd1' });
    assert.match(p.html(), /Somebody changed the plan first/);
    assert.equal(loads(), before + 1);
    assert.deepEqual(p.problems, []);
  });

  console.log(failed ? `\n${failed} FAILED` : '\nThe stint plan renders');
  process.exitCode = failed ? 1 : 0;
})();
