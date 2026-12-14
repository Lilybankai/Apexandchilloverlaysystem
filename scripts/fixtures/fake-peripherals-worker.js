'use strict';
// Stand-in for electron/peripherals/peripheralsWorker.js in tests: no hardware.
// workerData: { devices, busy, simhub: { COM7: 16 } }. Echoes what it was told
// as { ev: 'seen', m }. MOZA ports connect (or are busy); a port in `simhub`
// answers the SimHub driver with that many lights; anything else doesn't answer.
const { parentPort, workerData } = require('worker_threads');
const wd = workerData || {};
const open = new Set();
const st = (port, driver, state, extra = {}) => parentPort.postMessage({ ev: 'status', port, driver, state, detail: '', ...extra });
parentPort.on('message', (m) => {
  parentPort.postMessage({ ev: 'seen', m });
  if (m.cmd === 'scan') parentPort.postMessage({ ev: 'devices', devices: wd.devices || [] });
  else if (m.cmd === 'connect') {
    if (m.driver === 'moza') {
      if (wd.busy) st(m.port, m.driver, 'busy', { detail: 'busy' });
      else { open.add(m.port); st(m.port, m.driver, 'connected', { detail: 'mode was 1', name: 'MOZA wheel', ledCount: 10 }); parentPort.postMessage({ ev: 'reason', port: m.port, reason: 'rpm' }); }
    } else if (m.driver === 'simhub') {
      const n = (wd.simhub || {})[m.port];
      if (n) { open.add(m.port); st(m.port, m.driver, 'connected', { name: 'Test bar', ledCount: n }); }
      else setTimeout(() => st(m.port, m.driver, 'idle', { detail: 'not a SimHub device' }), 20);
    }
  } else if (m.cmd === 'disconnect') {
    const ports = m.port ? [m.port] : [...open];
    for (const p of ports) { open.delete(p); st(p, '', 'idle'); }
    if (m.exit) parentPort.postMessage({ ev: 'closed' });
  }
});
