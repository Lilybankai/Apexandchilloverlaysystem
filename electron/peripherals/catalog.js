'use strict';
/**
 * Known sim-racing hardware by USB vendor id, and how Apex can drive it today.
 * Turns the raw USB scan into the Peripherals tab's device list.
 *
 * support:
 *   'supported'  Apex drives its lights now
 *   'planned'    a sim-racing device we recognise but can't drive yet
 *   'unknown'    something with a vendor-defined channel we don't recognise
 * Plain PC kit (hubs, keyboards, mice, webcams, audio, storage, Bluetooth)
 * is hidden.
 */

const BRANDS = {
  '346e': { brand: 'MOZA Racing', kind: 'wheelbase' },
  '0eb7': { brand: 'Fanatec', kind: 'wheelbase' },
  '0483': { brand: 'STM32-based device (Simagic and others)', kind: 'wheelbase' }, // shared ST vendor id, also DIY boards
  '16d0': { brand: 'Simucube', kind: 'wheelbase' },
  '046d': { brand: 'Logitech', kind: 'wheel' }, // also mice/keyboards; filtered by name below
  '044f': { brand: 'Thrustmaster', kind: 'wheel' },
  '1dd2': { brand: 'Leo Bodnar', kind: 'button box' },
  '04d8': { brand: 'Microchip-based device', kind: 'accessory' }, // Cube Controls, many DIY
  '2341': { brand: 'Arduino', kind: 'diy' },
  '2a03': { brand: 'Arduino', kind: 'diy' },
  '1a86': { brand: 'USB-serial board (CH340)', kind: 'diy' }, // cheap Arduino clones, many shift lights
  '10c4': { brand: 'USB-serial board (CP210x)', kind: 'diy' },
  '0403': { brand: 'USB-serial board (FTDI)', kind: 'diy' },
  '239a': { brand: 'Adafruit', kind: 'diy' },
  '2e8a': { brand: 'Raspberry Pi Pico', kind: 'diy' },
  '303a': { brand: 'ESP32', kind: 'diy' },
};

// Any MOZA device with a serial port is treated as a base: the rim answering
// a read is what proves we can drive it (see peripheralsWorker connect()).
const NOISE = /\b(hub|keyboard|kb\b|mouse|\w*cam\b|camera|mic\b|microphone|audio|headset|speaker|disk|storage|card reader|bluetooth|bt_|wireless|receiver|ethernet|lan\b|wi-?fi|led controller|aura|rgb fusion|mystic light|polychrome)/i;

/**
 * devices: rows from the worker's scanUsb() (one per USB device or interface).
 * Returns one entry per physical device: { key, vid, pid, name, brand, kind, support, port, note }
 */
function classify(devices) {
  const byKey = new Map();
  for (const d of devices || []) {
    const key = `${d.vid}:${d.pid}`;
    const cur = byKey.get(key) || { key, vid: d.vid, pid: d.pid, name: '', port: '' };
    if (!cur.name && d.name) cur.name = d.name;
    if (d.port && !cur.port) cur.port = d.port;
    byKey.set(key, cur);
  }
  const out = [];
  for (const d of byKey.values()) {
    const b = BRANDS[d.vid];
    const name = d.name || 'USB device';
    if (!b && NOISE.test(name)) continue;
    if (b && d.vid === '046d' && NOISE.test(name)) continue;
    if (!b) {
      // shown under "Other USB devices" so a driver can ask us to support it
      out.push({ ...d, name, brand: '', kind: 'other', support: 'unknown', note: 'Not a device Apex recognises' });
      continue;
    }
    let support = 'planned', note = '';
    if (d.vid === '346e') {
      if (d.port) { support = 'supported'; note = 'Rim RPM lights, live from Apex while Pit House is closed'; }
      else { note = 'MOZA accessory (wheel lights go through the base)'; }
    } else if (b.kind === 'diy') {
      note = d.port ? 'Arduino-style board' : 'Arduino-style board with no serial port (a button box or controller)';
    } else {
      note = `${b.brand} lights are not supported yet`;
    }
    out.push({ ...d, name, brand: b.brand, kind: b.kind, support, note });
  }
  const rank = { supported: 0, planned: 1, unknown: 2 };
  return out.sort((a, b) => rank[a.support] - rank[b.support] || a.name.localeCompare(b.name));
}

module.exports = { classify, BRANDS };
