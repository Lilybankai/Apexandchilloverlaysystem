'use strict';
/**
 * MOZA wheels through the base's serial port (Pit House must be closed: it
 * holds the port). Verified on an R12 + KS, 2026-12-14. A Windows serial port
 * has one owner, so while Apex holds it Pit House can't reach the base (and
 * can't change force-feedback settings): Apex steps aside whenever Pit House
 * is running (yieldTo, checked by the worker every second). Only three writes are
 * ever sent (see mozaProtocol's whitelist): telemetry mode, live colours,
 * live mask. Telemetry mode is a stored setting, so stop() puts it back.
 */
const proto = require('../mozaProtocol');

const LEDS = 10;

function createSession(io) {
  const parser = new proto.FrameParser();
  let savedMode = null;
  let pending = null;
  let lastColorsKey = '';

  function readMode(timeoutMs) {
    return new Promise((resolve) => {
      pending = resolve;
      io.write(proto.readTelemetryMode());
      setTimeout(() => { if (pending === resolve) { pending = null; resolve(null); } }, timeoutMs);
    });
  }

  return {
    async start() {
      const mode = await readMode(400);
      if (mode == null) return { ok: false, detail: 'no reply from the wheel' };
      savedMode = mode;
      lastColorsKey = '';
      if (!io.write(proto.writeTelemetryMode(1))) return { ok: false, detail: 'write failed' };
      return { ok: true, ledCount: LEDS, name: 'MOZA wheel', detail: `mode was ${mode}` };
    },
    onData(buf) {
      for (const f of parser.push(buf)) {
        if (f.log) { io.log(f.log); continue; }
        const mode = proto.parseTelemetryModeReply(f);
        if (mode != null && pending) { const r = pending; pending = null; r(mode); }
      }
    },
    frame(colors, lit) {
      const key = colors.map((c) => `${c.r},${c.g},${c.b}`).join(';');
      if (key !== lastColorsKey) {
        for (const f of proto.writeColors(colors.slice(0, LEDS))) if (!io.write(f)) return;
        lastColorsKey = key;
      }
      let mask = 0;
      for (let i = 0; i < LEDS; i++) if (lit[i]) mask |= 1 << i;
      io.write(proto.writeMask(mask));
    },
    async stop() {
      io.write(proto.writeMask(0));
      if (savedMode != null) io.write(proto.writeTelemetryMode(savedMode));
      savedMode = null;
      await io.sleep(60);
    },
  };
}

module.exports = {
  id: 'moza',
  label: 'MOZA wheel',
  serial: { baud: 115200, dtr: true, rts: true },
  // both Pit House processes share this name (launcher + bin\)
  yieldTo: { exe: ['moza pit house.exe'], detail: 'Pit House is open' },
  // Any MOZA device with a serial port: the rim answering a read proves it.
  autoConnect: (d) => d.vid === '346e' && !!d.port,
  mayProbe: () => false,
  createSession,
  LEDS,
};
