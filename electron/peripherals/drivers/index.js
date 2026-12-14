'use strict';
/**
 * Device drivers for the Peripherals tab. Everything users see (light editor,
 * flags, previews) is device-agnostic; a driver only knows how to talk to one
 * family of hardware. Adding a family = adding a file here.
 *
 * A driver:
 *   id, label            'moza', 'MOZA wheel'
 *   serial               { baud, dtr, rts } used to open the port
 *   autoConnect(device)  true = safe to connect without asking (we know what it is)
 *   mayProbe(device)     true = worth a handshake when the user asks us to look
 *   createSession(io)    io = { write(buf) -> bool, log(text), sleep(ms), now() }
 *
 * A session:
 *   async start()        -> { ok: true, ledCount, name, detail } | { ok: false, detail }
 *                           must only send commands proven on the hardware
 *   onData(buf)          bytes from the device
 *   frame(colors, lit)   colors: [{r,g,b}] x ledCount, lit: [bool] x ledCount
 *   tick(nowMs)          optional, every pump (retransmits, keep-alives)
 *   async stop()         put the device back the way we found it
 */
const moza = require('./moza');
const simhub = require('./simhub');

const DRIVERS = [moza, simhub];
const byId = (id) => DRIVERS.find((d) => d.id === id) || null;

module.exports = { DRIVERS, byId };
