'use strict';
// Stand-in for electron/peripherals/peripheralsWorker.js in tests: no hardware.
// workerData: { devices, busy }. Echoes what it was told as { ev: 'seen', m }.
const { parentPort, workerData } = require('worker_threads');
const wd = workerData || {};
parentPort.on('message', (m) => {
  parentPort.postMessage({ ev: 'seen', m });
  if (m.cmd === 'scan') parentPort.postMessage({ ev: 'devices', devices: wd.devices || [] });
  else if (m.cmd === 'connect') {
    if (wd.busy) parentPort.postMessage({ ev: 'status', state: 'busy', detail: 'busy', port: '' });
    else { parentPort.postMessage({ ev: 'status', state: 'connected', detail: 'mode was 1', port: m.port }); parentPort.postMessage({ ev: 'reason', reason: 'rpm' }); }
  } else if (m.cmd === 'disconnect') {
    parentPort.postMessage({ ev: 'status', state: 'idle', detail: '', port: '' });
    if (m.exit) parentPort.postMessage({ ev: 'closed' });
  }
});
