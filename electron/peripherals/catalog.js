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

const F = require('./fanatecProtocol');

const BRANDS = {
  '346e': { brand: 'MOZA Racing', kind: 'wheelbase' },
  '0eb7': { brand: 'Fanatec', kind: 'wheelbase' },
  '0483': { brand: 'STM32-based device (Simagic and others)', kind: 'wheelbase' }, // shared ST vendor id, also DIY boards
  '16d0': { brand: 'Simucube', kind: 'wheelbase' },
  '2433': { brand: 'Asetek SimSports', kind: 'wheelbase' }, // also Asetek PC liquid coolers: see asetek() below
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

/**
 * Asetek: one vendor id (2433) for SimSports kit AND Asetek's PC liquid
 * coolers. The sim racing ids known so far (github moonrail/asetek_wheelbase_cli
 * and the Linux hid-universal-pidff device list) are all f-series: bases f3xx,
 * wheels f2xx. So f-series = sim racing, anything else is a cooler and hidden
 * like other PC kit. Windows often names these "HID-compliant game
 * controller", so a known id gets its model name.
 */
const ASETEK_MODELS = {
  f300: { name: 'Asetek Invicta wheelbase', kind: 'wheelbase' },
  f301: { name: 'Asetek Forte wheelbase', kind: 'wheelbase' },
  f303: { name: 'Asetek La Prima wheelbase', kind: 'wheelbase' },
  f203: { name: 'Asetek La Prima steering wheel', kind: 'wheel' },
};
function asetek(d) {
  const pid = String(d.pid || '').toLowerCase();
  if (!pid.startsWith('f')) return null; // a liquid cooler, not sim kit
  const m = ASETEK_MODELS[pid];
  const kind = m ? m.kind : pid.startsWith('f3') ? 'wheelbase' : pid.startsWith('f2') ? 'wheel' : 'accessory';
  const generic = !d.name || /^(hid-compliant|usb input device|game controller)/i.test(d.name);
  const name = m && generic ? m.name : d.name || `Asetek SimSports ${kind}`;
  const what = kind === 'wheel' ? 'wheel' : kind === 'wheelbase' ? 'base' : 'device';
  return { name, kind, note: `Asetek ${what}: its lights are run by RaceHub. Apex can’t drive them yet` };
}

/**
 * Fanatec (0eb7): model names from the ids the Linux driver hid-fanatecff
 * lists. A base Apex knows gets a HID:0eb7:<pid> "port" so the service runs
 * drivers/fanatec.js on it (rev lights on the rim, through the base).
 */
function fanatec(d) {
  const generic = !d.name || /^(hid-compliant|usb input device|game controller|fanatec$)/i.test(d.name);
  if (F.BASES[d.pid]) {
    return {
      name: generic ? F.BASES[d.pid] : d.name, kind: 'wheelbase', support: 'supported', port: `HID:0eb7:${d.pid}`,
      note: 'Rev lights on the rim, live from Apex (new: tell us how it goes)',
    };
  }
  if (F.PEDALS[d.pid]) {
    return {
      name: generic ? F.PEDALS[d.pid] : d.name, kind: 'pedals', support: 'planned', port: d.port || '',
      note: d.pid === '183b' ? 'Rumble motors: not driven by Apex yet' : 'Fanatec pedals',
    };
  }
  return { name: d.name || 'Fanatec device', kind: 'accessory', support: 'planned', port: d.port || '', note: 'Fanatec device Apex can’t drive yet' };
}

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
    if (d.vid === F.VID) {
      out.push({ ...d, ...fanatec(d), brand: b.brand });
      continue;
    }
    if (d.vid === '2433') {
      const a = asetek(d);
      if (!a) continue;
      out.push({ ...d, name: a.name, brand: b.brand, kind: a.kind, support, note: a.note });
      continue;
    }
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

module.exports = { classify, BRANDS, ASETEK_MODELS };
