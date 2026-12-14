'use strict';
/**
 * Fanatec wheels: the rim's rev LEDs, written through the base over USB HID
 * (hidPort.js), from the formats in fanatecProtocol.js.
 *
 * NOT yet tried on a real Fanatec wheel (2026-12-14): built from the Linux
 * driver's documented formats. What a first test should tell us is in
 * start()'s log line (the base's HID collections) and the device's status.
 *
 * Safety: start() only READS which rim is on (an input report). frame() and
 * stop() write only the LED forms fanatecProtocol allows (isLedCommand /
 * isRevReport are checked on every write), and nothing at all to a rim Apex
 * doesn't know. stop() turns the LEDs Apex lit off; Fanatec's driver,
 * FanaLab or the game repaint them as before.
 *
 * Transport: io = { command(bytes7), rev(buf64), input(), log, sleep, now }.
 */
const F = require('../fanatecProtocol');

const RESEND_MS = 1000;  // repaint this often even if nothing changed (FanaLab or a game may paint over us)
const RIM_CHECK_MS = 3000; // a rim swapped mid-session ends it; the service reconnects for the new rim

function createSession(io) {
  let rim = null;
  let lastKey = '';
  let lastSent = 0;
  let lastRimCheck = 0;
  const session = { failed: '' };

  function readRim(tries) {
    for (let i = 0; i < tries; i++) {
      const id = F.rimFromInput(io.input());
      if (id) return id;
    }
    return null;
  }

  function write(kind, bytes) {
    const ok = kind === 'rev'
      ? F.isRevReport(bytes) && io.rev(bytes)
      : F.isLedCommand(bytes) && io.command(bytes);
    if (!ok && !session.failed) session.failed = 'the wheel stopped taking light updates';
    return ok;
  }

  function paint(colors, lit) {
    if (!rim) return;
    if (rim.layout === 'rgb') write('rev', F.revReport(colors.map((c, i) => (lit[i] ? c : null))));
    else if (rim.layout === 'mono') write('cmd', F.monoCommand(lit));
    else if (rim.layout === 'stripe') {
      // one light: the colour of the furthest lit light, or off
      let c = null;
      for (let i = lit.length - 1; i >= 0; i--) if (lit[i]) { c = colors[i]; break; }
      write('cmd', F.stripeCommand(c));
    }
  }

  return Object.assign(session, {
    async start() {
      const id = readRim(4);
      if (!id) return { ok: false, detail: 'no rim reported by the base (is a wheel on it?)' };
      const info = F.rimInfo(id);
      if (!info) return { ok: false, detail: `rim id ${id.toString(16)} isn’t one Apex knows yet` };
      if (!info.ledCount) return { ok: false, detail: `${info.name} has no rev lights of its own` };
      if (info.layout === 'rgb' ? !io.hasRev : !io.hasCommand) return { ok: false, detail: `the base offers no light channel for the ${info.name}` };
      rim = info;
      lastRimCheck = io.now();
      return { ok: true, ledCount: info.ledCount, name: `Fanatec ${info.name}`, detail: `rim ${id.toString(16)}, ${info.layout} lights` };
    },
    onData() { /* the base's reports are read on demand (input()) */ },
    frame(colors, lit) {
      const key = rim ? colors.map((c, i) => (lit[i] ? `${c.r},${c.g},${c.b}` : '-')).join(';') : '';
      const now = io.now();
      if (key === lastKey && now - lastSent < RESEND_MS) return;
      paint(colors, lit);
      lastKey = key;
      lastSent = now;
    },
    tick(now) {
      if (!rim || now - lastRimCheck < RIM_CHECK_MS) return;
      lastRimCheck = now;
      const id = readRim(1);
      if (id && id !== rim.id && !session.failed) session.failed = 'the rim was changed';
    },
    async stop() {
      if (!rim) return;
      const n = rim.ledCount;
      paint(new Array(n).fill(null), new Array(n).fill(false));
      rim = null;
      await io.sleep(30);
    },
  });
}

module.exports = {
  id: 'fanatec',
  label: 'Fanatec wheel',
  transport: 'hid',
  // A Fanatec base Apex knows: the catalogue gives it a HID:0eb7:<pid> port.
  autoConnect: (d) => d.vid === F.VID && !!F.BASES[d.pid] && /^HID:0eb7:[0-9a-f]{4}$/.test(d.port || ''),
  mayProbe: () => false,
  createSession,
};
