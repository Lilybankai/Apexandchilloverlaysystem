/**
 * scripts/test-planner-cloud.js: what electron/planner-cloud.js sends and says.
 * -----------------------------------------------------------------------------
 * Runs the real module against a stand-in server: that it reads and writes the
 * planner schema as the signed-in driver, never writes over a change it has not
 * seen, and has a plain answer for signed out, offline and not switched on.
 *
 * Run: npm run test:planner-cloud
 */

'use strict';

const assert = require('node:assert/strict');

const asked = [];
let server = () => ({ rows: [] });
const netFetch = require('../electron/netFetch.js');
netFetch.fetchWithFallback = async (url, opts) => {
  const u = new URL(url);
  const req = { method: opts.method, table: u.pathname.split('/').pop(), query: Object.fromEntries(u.searchParams), headers: opts.headers, body: opts.body && JSON.parse(opts.body) };
  asked.push(req);
  const res = server(req);
  if (res.drop) throw new Error('fetch failed');
  const status = res.status || 200;
  return { ok: status < 300, status, text: async () => (res.text ?? JSON.stringify(res.rows ?? res.body ?? [])) };
};
const cloud = require('../electron/planner-cloud.js');
const { api } = cloud;

let token = 'driver-token';
let rpc = () => ({ ok: true, body: { ok: true } });
cloud.init({ auth: { accessToken: async () => token, rpc: async (fn, args) => rpc(fn, args) } });

let failed = 0;
async function check(name, fn) {
  asked.length = 0;
  server = () => ({ rows: [{ id: 'x' }] });
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${String(err.message).split('\n').slice(0, 6).join('\n        ')}`);
  }
}
const stint = (seq, over = {}) => ({ id: `s${seq}`, seq, driver_id: 'd0', planned_min: 40, planned_tyre_set: seq, status: 'planned', tyre_change: null, actual_end_at: null, ...over });
const event = { id: 'e1', status: 'live', name: 'Old name', length_min: 360 };

(async () => {
  await check('every request is the driver’s own, on the planner schema', async () => {
    assert.equal((await api.setDriver(stint(3), 'd1')).ok, true);
    const [r] = asked;
    assert.equal(r.headers.Authorization, 'Bearer driver-token');
    assert.equal(r.headers['Accept-Profile'], 'planner');
    assert.equal(r.headers['Content-Profile'], 'planner');
    assert.deepEqual([r.method, r.table, r.body], ['PATCH', 'stints', { driver_id: 'd1' }]);
    assert.deepEqual(r.query, { id: 'eq.s3', status: 'eq.planned', driver_id: 'eq.d0', select: 'id' });
  });

  await check('a change somebody else beat us to is refused, not written over', async () => {
    server = () => ({ rows: [] });
    assert.equal((await api.setDriver(stint(3, { driver_id: null }), 'd1')).reason, 'stale');
    assert.equal(asked[0].query.driver_id, 'is.null');

    server = () => ({ rows: [stint(1), stint(2, { driver_id: 'd4' })] });
    asked.length = 0;
    assert.equal((await api.savePlan('e1', [stint(1), stint(2)], [stint(1, { driver_id: 'd1' })])).reason, 'stale');
    assert.deepEqual(asked.map((r) => r.method), ['GET']);

    server = () => ({ rows: [{ driver_id: 'd0', hour_index: 4, value: 'N' }] });
    asked.length = 0;
    assert.equal((await api.setHours('e1', [{ driver_id: 'd0', hour_index: 4, value: 'Y', was: null }])).reason, 'stale');
    assert.deepEqual(asked.map((r) => r.method), ['GET']);
  });

  await check('a whole plan goes in one write, and what is left over goes last', async () => {
    const was = [stint(1), stint(2), stint(3)];
    server = () => ({ rows: was });
    const res = await api.savePlan('e1', was, [stint(1, { driver_id: 'd2' }), { seq: 4, driver_id: null, planned_min: 40, planned_tyre_set: 4 }], ['s3']);
    assert.equal(res.ok, true);
    assert.deepEqual(asked.map((r) => r.method), ['GET', 'POST', 'DELETE']);
    assert.equal(asked[1].body.length, 2);
    assert.match(asked[1].body[1].id, /^[0-9a-f-]{36}$/);
    assert.ok(asked[1].body.every((r) => !('status' in r) && !('actual_start_at' in r)), 'never touches what was driven');
    assert.equal(asked[2].query.id, 'in.(s3)');
  });

  await check('ending a stint and taking it back', async () => {
    await api.endStint(event, stint(5, { status: 'on_track' }), stint(6), 'new4');
    assert.equal(asked[0].query.status, 'eq.on_track');
    assert.deepEqual([asked[0].body.status, asked[0].body.tyre_change, asked[1].body], ['done', 'new4', { status: 'on_track' }]);
    asked.length = 0;
    await api.endStint(event, stint(6, { status: 'on_track' }), null);
    assert.deepEqual([asked[1].table, asked[1].body], ['events', { status: 'finished' }]);
    asked.length = 0;
    await api.undoStop(event, stint(5, { status: 'done', actual_end_at: '2027-06-12T18:00:00+00:00' }), stint(6, { status: 'on_track' }));
    assert.deepEqual(asked.map((r) => r.body.status), ['planned', 'on_track']);
    assert.equal(asked[1].query.actual_end_at, 'eq.2027-06-12T18:00:00+00:00'); // the plus sign survives the address
  });

  await check('a race whose drivers could not be saved is not left behind', async () => {
    server = (r) => (r.table === 'event_drivers' ? { drop: true } : { rows: [{ id: 'e9' }] });
    assert.equal((await api.createEvent('t1', { name: 'New' }, [{ user_id: null, display_name: 'Alex Hart' }])).reason, 'offline');
    assert.deepEqual(asked.map((r) => `${r.method} ${r.table}`), ['POST events', 'POST event_drivers', 'DELETE events']);
  });

  await check('editing a race only names what changed', async () => {
    await api.updateEvent(event, { name: 'New name' }, { add: [{ user_id: null, display_name: 'Tom Okafor' }], sort: 4 });
    assert.deepEqual([asked[0].query.name, asked[0].body], ['eq.Old name', { name: 'New name' }]);
    assert.equal(asked[1].body[0].sort, 5);
  });

  await check('signed out, offline, refused and not switched on each say so', async () => {
    token = null;
    assert.equal((await api.load('e1')).reason, 'signed_out');
    assert.equal(asked.length, 0);
    token = 'driver-token';
    server = () => ({ drop: true });
    assert.equal((await api.load('e1')).reason, 'offline');
    server = () => ({ text: '<html>hotel wifi</html>' });
    assert.equal((await api.load('e1')).reason, 'offline');
    server = () => ({ rows: [] });
    assert.equal((await api.load('e1')).reason, 'not_found');
    server = () => ({ status: 403, body: { code: '42501' } });
    assert.equal((await api.createEvent('t1', {}, [])).reason, 'not_manager');
    rpc = () => ({ ok: false, status: 404 });
    assert.equal((await api.open('t1')).reason, 'off');
    assert.equal((await api.send('e1')).reason, 'off');
    rpc = () => ({ ok: true, body: { ok: false, reason: 'too_soon' } });
    assert.match((await api.askHours('e1')).error, /6 hours/);
  });

  console.log(failed ? `\n${failed} FAILED` : '\nAll planner cloud checks passed');
  process.exitCode = failed ? 1 : 0;
})();
