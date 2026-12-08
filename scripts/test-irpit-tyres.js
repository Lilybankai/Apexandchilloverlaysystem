#!/usr/bin/env node
/**
 * The iRacing tyre reading moved into the iRacing Pit panel (2026-12-01).
 *
 * iRacing refreshes tyre temps and wear only while the car sits in its pit
 * stall, so on iRacing the Tyre Temps widget held one frozen reading for a
 * whole stint. It is now LMU-only, and the iRacing Pit panel (which comes up
 * by itself on pit road) carries a "Last pit reading" block instead. Pinned:
 *
 *  1. the catalog offers Tyre Temps to LMU only, and still offers iRacing Pit
 *     to iRacing;
 *  2. the provider publishes TireSetsAvailable as tyres.setsLeft, and leaves
 *     it out for 255 (no tyre limit) and when the variable is absent;
 *  3. the irpit widget, against a DOM stub: the block's empty state, a
 *     reading with its age, the inner/middle/outer order, -1 never shown as a
 *     temperature, the temperature unit honoured, and the block still filled
 *     before the pit-service block exists.
 *
 * Run: `npm run test:irpit-tyres` (after `npm run build`).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/* -------------------------------------------------------------------------- */
console.log('\n1) the catalog: Tyre Temps is LMU-only');
{
  const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  const entry = (id) => {
    const at = main.indexOf(`id: '${id}'`);
    if (at < 0) return '';
    // The entry runs to the next top-level catalog entry.
    const next = main.indexOf('\n  {', at);
    const nextShort = main.indexOf("\n  { id: '", at);
    const ends = [next, nextShort].filter((n) => n > at);
    return main.slice(at, ends.length ? Math.min(...ends) : at + 2000);
  };
  const tyres = entry('tyres');
  check('tyres entry found', tyres.length > 0);
  // RaceRoom joined LMU here (live temps every frame, docs/r3e-plan.md §1a);
  // what matters for this file is that iRacing is NOT offered it.
  const tyreSims = /sims:\s*\[([^\]]*)\]/.exec(tyres);
  check(
    "tyres carries sims with 'lmu' and without 'iracing'",
    !!tyreSims && /'lmu'/.test(tyreSims[1]) && !/'iracing'/.test(tyreSims[1]),
    tyres.slice(0, 200),
  );
  check("irpit still carries sims: ['iracing']", /sims:\s*\[\s*'iracing'\s*\]/.test(entry('irpit')));
}

/* -------------------------------------------------------------------------- */
console.log('\n2) the provider: TireSetsAvailable → tyres.setsLeft');
{
  const dist = (m) => require(path.join(root, 'dist', m));
  const { CaptureSource } = dist('telemetry/iracing/captureSource.js');
  const { IRacingProvider } = dist('telemetry/iracing/iracingProvider.js');

  /** The committed fixture, with TireSetsAvailable patched into every row. */
  const run = (sets) => {
    const src = new CaptureSource(path.join(__dirname, 'fixtures', 'iracing-cap1'));
    const read = src.read.bind(src);
    src.read = () => {
      const f = read();
      if (!f || sets === undefined) return f;
      return new Proxy(f, {
        get(t, k) {
          if (k === 'num') return (n, i) => (n === 'TireSetsAvailable' ? sets : t.num(n, i));
          if (k === 'has') return (n) => n === 'TireSetsAvailable' || t.has(n);
          const v = t[k];
          return typeof v === 'function' ? v.bind(t) : v;
        },
      });
    };
    const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: null });
    p.start();
    const seen = new Set();
    let own = 0;
    let t = 1e12;
    let guard = 0;
    while (!src.done() && guard++ < 4000) {
      t += 100;
      const fr = p.poll(t, 100);
      if (fr.source !== 'iracing' || !fr.connected) continue;
      const me = fr.standings.find((s) => s.isPlayer);
      if (!me || !me.isOwn) continue;
      own++;
      seen.add(fr.player.tyres.setsLeft);
    }
    p.stop();
    return { own, seen: [...seen] };
  };
  const three = run(3);
  check(`own-car frames replayed (${three.own})`, three.own > 100, three.own);
  check('3 sets → setsLeft 3 on every own-car frame', three.seen.length === 1 && three.seen[0] === 3, three.seen.join(','));
  const unl = run(255);
  check('255 (no tyre limit) → setsLeft absent', unl.seen.length === 1 && unl.seen[0] === undefined, unl.seen.join(','));
  const none = run(undefined);
  check('variable absent → setsLeft absent', none.seen.length === 1 && none.seen[0] === undefined, none.seen.join(','));
  const zero = run(0);
  check('0 sets left is published as 0, not dropped', zero.seen.length === 1 && zero.seen[0] === 0, zero.seen.join(','));
}

/* -------------------------------------------------------------------------- */
console.log('\n3) the irpit widget against a DOM stub');
{
  function el(tag) {
    return {
      tagName: tag,
      className: '',
      textContent: '',
      innerHTML: '',
      type: '',
      disabled: false,
      children: [],
      attrs: {},
      style: {},
      appendChild(c) {
        this.children.push(c);
        return c;
      },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
      },
      removeAttribute(k) {
        delete this.attrs[k];
      },
      addEventListener() {},
      querySelector() {
        return null;
      },
    };
  }
  let def = null;
  const sandbox = {
    window: {
      location: { search: '' },
      ApexOverlay: {
        registerWidget: (name, d) => {
          def = { name, d };
        },
      },
    },
    document: { createElement: el, body: { classList: { contains: () => false } } },
    URLSearchParams,
    setTimeout: () => 0,
    clearTimeout: () => {},
    fetch: () => Promise.resolve({ json: () => ({}) }),
    Math,
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'overlay', 'js', 'widgets', 'irpit.js'), 'utf8'), sandbox);
  check('registers as "irpit"', def && def.name === 'irpit');

  const meta = el('span');
  const mount = el('div');
  const section = el('section');
  section.querySelector = (sel) => (sel.indexOf('meta') !== -1 ? meta : mount);
  def.d.init(section, {});

  /** Every element under the mount, depth first. */
  const all = (n, out = []) => {
    out.push(n);
    (n.children || []).forEach((c) => all(c, out));
    return out;
  };
  const rowValue = (label) => {
    const lab = all(mount).find((n) => n.className === 'mfd__label' && n.textContent === label);
    if (!lab) return undefined;
    const row = all(mount).find((n) => n.children && n.children.includes(lab));
    return row.children[1].textContent;
  };
  const caption = () => all(mount).find((n) => /irpit__reading/.test(n.className));

  const titles = all(mount)
    .filter((n) => n.className === 'mfd__group-title')
    .map((n) => n.textContent);
  check('a "Last pit reading" group is built', titles.includes('Last pit reading'), titles.join(' / '));
  check('its caption has its own quiet class', !!caption());

  const unknownCorner = () => ({ tempC: -1, wear: -1 });
  const corner = (i, m, o, wear, extra) => ({
    tempC: (i + m + o) / 3,
    innerC: i,
    middleC: m,
    outerC: o,
    wear,
    compound: 'Soft',
    ...extra,
  });
  const frame = (tyres, withService) => ({
    player: {
      tyres,
      ...(withService
        ? {
            pitService: {
              items: [],
              status: 'none',
              active: false,
              commandsEnabled: false,
              pressuresKpa: [],
              lastStopSec: -1,
            },
          }
        : {}),
    },
    standings: [],
  });
  const fmtC = { temp: (c) => Math.round(c) + '°' };

  // No reading yet: every corner unknown, no pit-service block (not in car).
  def.d.update(
    frame({ frontLeft: unknownCorner(), frontRight: unknownCorner(), rearLeft: unknownCorner(), rearRight: unknownCorner() }, false),
    { fmt: fmtC },
  );
  check('no reading: the caption says why', /only while you sit in your pit stall/.test(caption().textContent), caption().textContent);
  check('no reading: -1 is never shown as a temperature', rowValue('LF TREAD') === '—', rowValue('LF TREAD'));

  // A reading 5 minutes old, with 3 sets left — and still no pit-service
  // block, which must not stop the tyre block filling in.
  const tyres = {
    frontLeft: corner(78.4, 81, 80.2, 0.92),
    frontRight: corner(77, 80, 79, 0.9),
    rearLeft: corner(70, 72, 71, 0.955),
    rearRight: corner(69, 71, 73, 0.951),
    readingAgeSec: 312,
    setsLeft: 3,
  };
  def.d.update(frame(tyres, false), { fmt: fmtC });
  check('LF: tread % then inner · middle · outer', rowValue('LF TREAD') === '92%   78 · 81 · 80°', rowValue('LF TREAD'));
  check('RR: rounding of tread %', rowValue('RR TREAD') === '95%   69 · 71 · 73°', rowValue('RR TREAD'));
  check('compound + sets left', rowValue('COMPOUND') === 'SOFT · 3 SETS LEFT', rowValue('COMPOUND'));
  check('caption carries the age in minutes', /5 min ago/.test(caption().textContent), caption().textContent);

  // One set: singular.
  def.d.update(frame({ ...tyres, setsLeft: 1 }, true), { fmt: fmtC });
  check('1 set → "1 SET LEFT"', rowValue('COMPOUND') === 'SOFT · 1 SET LEFT', rowValue('COMPOUND'));

  // No limit: no set count at all.
  const noLimit = { ...tyres };
  delete noLimit.setsLeft;
  def.d.update(frame(noLimit, true), { fmt: fmtC });
  check('no tyre limit → compound alone', rowValue('COMPOUND') === 'SOFT', rowValue('COMPOUND'));

  // Fresh reading in the stall.
  def.d.update(frame({ ...tyres, readingAgeSec: 4 }, true), { fmt: fmtC });
  check('a fresh reading says "just now"', /just now/.test(caption().textContent), caption().textContent);

  // The driver's temperature unit is honoured (fmt.temp from client.js).
  const fmtF = { temp: (c) => Math.round(c * 1.8 + 32) + '°' };
  def.d.update(frame(tyres, true), { fmt: fmtF });
  check('°F: 78.4 / 81 / 80.2 °C → 173 · 178 · 176°', rowValue('LF TREAD') === '92%   173 · 178 · 176°', rowValue('LF TREAD'));

  // A corner without the across-tread split falls back to its average.
  const flat = { ...tyres, frontLeft: { tempC: 80, wear: 0.5, compound: 'Soft' } };
  def.d.update(frame(flat, true), { fmt: fmtC });
  check('no inner/middle/outer → the corner average', rowValue('LF TREAD') === '50%   80°', rowValue('LF TREAD'));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
