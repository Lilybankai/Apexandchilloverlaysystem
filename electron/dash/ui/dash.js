/**
 * The dash face. Three stacked canvases on a fixed 1920x720 design grid:
 *   base  painted once            backdrop, rails, labels
 *   info  painted on change only  laps, fuel, tyres, gaps, aids
 *   live  painted every frame     tach, gear, speed, shift strip, delta bar
 * A fourth on top holds the Apex opening (splash.js). Colours are in themes.js;
 * the Apex & Chill rev counter is in apex-face.js.
 * Glows are baked into sprites up front; nothing blurs per frame, so the dash
 * stays out of the way of the game's GPU time.
 */
'use strict';

const W = 1920, H = 720;
const CX = 960, CY = 366;
const TAU = Math.PI * 2;
const A0 = (140 * Math.PI) / 180;           // tach start, lower left
const SWEEP = (260 * Math.PI) / 180;        // clockwise to lower right
const BLADES = 104;
const R_IN = 238, R_OUT = 300;
const AMBER = 0.8, RED = 0.93, SHIFT = 0.985; // the AIO speedos' own bands

let theme = THEMES.alien;
const C = { ...theme }; // refilled by applyTheme, so everything can keep using C
const WIDE = 'Saira, sans-serif';
const XC = 'SairaXC, Saira, sans-serif';

const layer = (id) => document.getElementById(id).getContext('2d');
const base = layer('base'), info = layer('info'), live = layer('live');

let settings = { speedUnit: 'mph' };
let msg = { state: 'waiting' };
let lapAnchor = { sec: null, at: 0 };
let scale = 1;

/* ------------------------------- helpers ------------------------------- */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return `rgb(${p.map((v, i) => Math.round(lerp(v, q[i], t))).join()})`; };
const alpha = (hex, a) => `rgba(${rgb(hex).join()},${a})`;

function revColour(f) {
  if (f < 0.6) return C.acid;
  if (f < AMBER) return mix(C.acid, C.amber, (f - 0.6) / (AMBER - 0.6));
  if (f < RED) return mix(C.amber, C.red, (f - AMBER) / (RED - AMBER));
  return C.red;
}

function text(g, s, x, y, font, fill, align = 'left') {
  g.font = font; g.fillStyle = fill; g.textAlign = align;
  g.fillText(s, x, y);
}

/** Numbers in fixed-width cells, so a running value never jitters sideways. */
const cellCache = new Map();
function num(g, s, x, y, font, fill, align = 'left') {
  g.font = font; g.fillStyle = fill;
  let cell = cellCache.get(font);
  if (!cell) {
    cell = Math.max(...'0123456789'.split('').map((d) => g.measureText(d).width));
    cellCache.set(font, cell);
  }
  const widths = [...s].map((ch) => (/\d/.test(ch) ? cell : g.measureText(ch).width));
  const total = widths.reduce((a, b) => a + b, 0);
  let cx = align === 'right' ? x - total : align === 'center' ? x - total / 2 : x;
  g.textAlign = 'center';
  [...s].forEach((ch, i) => { g.fillText(ch, cx + widths[i] / 2, y); cx += widths[i]; });
  return total;
}

function lapText(sec, dp) {
  if (sec === null || sec === undefined) return '–:––.' + '–'.repeat(dp);
  const k = 10 ** dp;
  const t = Math.floor(sec * k + 1e-6);
  const m = Math.floor(t / (60 * k));
  const s = Math.floor(t / k) % 60;
  return `${m}:${String(s).padStart(2, '0')}.${String(t % k).padStart(dp, '0')}`;
}

function sprite(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale);
  const g = c.getContext('2d');
  g.scale(scale, scale);
  draw(g);
  return c;
}

/* --------------------------------- tach -------------------------------- */

/** One turbine blade: a quad leaning into the sweep. */
function blade(g, i, r0, r1, wide = 0.6) {
  const step = SWEEP / BLADES;
  const a = A0 + i * step, lean = 0.05 * ((r1 - r0) / (R_OUT - R_IN));
  const w = step * wide;
  g.moveTo(CX + Math.cos(a) * r0, CY + Math.sin(a) * r0);
  g.lineTo(CX + Math.cos(a + lean) * r1, CY + Math.sin(a + lean) * r1);
  g.lineTo(CX + Math.cos(a + lean + w) * r1, CY + Math.sin(a + lean + w) * r1);
  g.lineTo(CX + Math.cos(a + w) * r0, CY + Math.sin(a + w) * r0);
  g.closePath();
}

let bladeCol = [], glowNormal, glowShift, core = {}, dial = null, dialFor = null;

function bakeTach() {
  bladeCol = Array.from({ length: BLADES }, (_, i) => revColour((i + 0.5) / BLADES));
  const glow = (colourOf) => sprite(W, H, (g) => {
    g.shadowBlur = 34 * scale;
    for (let i = 0; i < BLADES; i++) {
      g.fillStyle = g.shadowColor = colourOf(i);
      g.globalAlpha = 0.5;
      g.beginPath(); blade(g, i, R_IN, R_OUT, 0.95); g.fill();
    }
  });
  glowNormal = glow((i) => bladeCol[i]);
  glowShift = glow(() => C.red);
  for (const k of ['acid', 'amber', 'red']) {
    core[k] = sprite(480, 480, (g) => {
      const r = g.createRadialGradient(240, 240, 30, 240, 240, 232);
      r.addColorStop(0, alpha(C[k], 0.34)); r.addColorStop(0.55, alpha(C[k], 0.1)); r.addColorStop(1, alpha(C[k], 0));
      g.fillStyle = r; g.fillRect(0, 0, 480, 480);
    });
  }
}

/** Unlit blades and the numerals, rebaked when the car's rev limit changes. */
function bakeDial(maxRpm) {
  dialFor = maxRpm;
  dial = sprite(W, H, (g) => {
    for (let i = 0; i < BLADES; i++) {
      const f = (i + 0.5) / BLADES;
      g.fillStyle = f >= RED ? '#3a1216' : f >= AMBER ? '#2b2112' : '#18201a';
      g.beginPath(); blade(g, i, R_IN, R_OUT); g.fill();
    }
    g.strokeStyle = C.faint; g.lineWidth = 2;
    g.beginPath(); g.arc(CX, CY, R_IN - 10, A0, A0 + SWEEP); g.stroke();
    if (!maxRpm) return;
    g.textBaseline = 'middle';
    for (let k = 0; k * 1000 <= maxRpm; k++) {
      const f = (k * 1000) / maxRpm, a = A0 + f * SWEEP;
      g.strokeStyle = f >= RED ? C.red : C.dim; g.lineWidth = 3;
      g.beginPath();
      g.moveTo(CX + Math.cos(a) * (R_IN - 10), CY + Math.sin(a) * (R_IN - 10));
      g.lineTo(CX + Math.cos(a) * (R_IN - 22), CY + Math.sin(a) * (R_IN - 22));
      g.stroke();
      text(g, String(k), CX + Math.cos(a) * (R_IN - 42), CY + Math.sin(a) * (R_IN - 42), `600 26px ${WIDE}`, f >= RED ? C.red : C.numeral, 'center');
    }
  });
}

let shown = 0;       // smoothed rev fraction
let peak = 0;        // the marker that hangs at the last high point
let sweepT = -1;     // start-up sweep clock, seconds; -1 = not running
let gearNow = null, gearAt = 0;

function drawBlades(g, shifting, flashOn) {
  const head = shown * BLADES;

  // Heat behind the gear, rising with the revs.
  const k = shown >= RED ? 'red' : shown >= AMBER ? 'amber' : 'acid';
  g.globalAlpha = 0.25 + shown * 0.75;
  g.drawImage(core[k], CX - 240, CY - 240, 480, 480);
  g.globalAlpha = 1;

  if (shown > 0.004) {
    // Baked glow, revealed up to the head of the sweep.
    g.save();
    g.beginPath(); g.moveTo(CX, CY); g.arc(CX, CY, 360, A0 - 0.12, A0 + shown * SWEEP + 0.03); g.closePath(); g.clip();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.55 + shown * 0.45;
    g.drawImage(shifting ? glowShift : glowNormal, 0, 0, W, H);
    g.restore();

    // Lit blades. The ones at the head flare outwards like a wave front.
    for (let i = 0; i < head; i++) {
      const near = Math.exp(-(((head - i) / 5.5) ** 2));
      g.fillStyle = flashOn ? '#ffffff' : shifting ? C.red : bladeCol[i];
      g.beginPath(); blade(g, i, R_IN - near * 8, R_OUT + near * 34, 0.68); g.fill();
      if (near > 0.25) {
        g.fillStyle = `rgba(255,255,255,${near * 0.85})`;
        g.beginPath(); blade(g, i, R_IN - near * 8, R_OUT + near * 34, 0.68); g.fill();
      }
    }
  }
  if (peak > shown + 0.012) {
    g.fillStyle = C.ink;
    g.beginPath(); blade(g, peak * BLADES, R_OUT + 4, R_OUT + 20, 0.8); g.fill();
  }
}

function drawTach(v, dt, now) {
  const g = live;
  let target = v && v.rpm > 0 && v.maxRpm ? clamp(v.rpm / v.maxRpm, 0, 1) : 0;
  if (sweepT >= 0) {
    sweepT += dt;
    target = Math.max(target, Math.sin(clamp(sweepT / 1.5, 0, 1) * Math.PI));
    if (sweepT > 1.5) sweepT = -1;
  }
  shown += (target - shown) * (1 - Math.exp(-dt * 38));
  peak = shown > peak ? shown : Math.max(shown, peak - dt * 0.16);

  const maxRpm = v ? v.maxRpm : null;
  if (!dial || dialFor !== maxRpm) {
    if (theme.face === 'apex') { dialFor = maxRpm; dial = ApexFace.bakeDial(maxRpm); } else bakeDial(maxRpm);
  }
  g.drawImage(dial, 0, 0, W, H);

  const shifting = shown >= SHIFT && sweepT < 0;
  const flashOn = shifting && Math.floor(now / 45) % 2 === 0;
  if (theme.face === 'apex') ApexFace.draw(g, { shown, peak, shifting, flashOn, now });
  else drawBlades(g, shifting, flashOn);

  // Gear: kicks up in size for a moment on every change.
  const gear = v ? v.gear : null;
  if (gear !== gearNow) { gearNow = gear; gearAt = now; }
  const kick = 1 + 0.12 * Math.exp(-(now - gearAt) / 70);
  const label = gear === null || gear === undefined ? '–' : gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
  g.save();
  const inA = theme.face === 'apex'; // the A narrows towards the top, so its gear sits lower
  g.translate(CX, CY - (inA ? -14 : 8)); g.scale(kick, kick);
  g.textBaseline = 'alphabetic';
  text(g, label, 0, inA ? 86 : 92, `800 ${inA ? 240 : 268}px ${WIDE}`, flashOn ? '#ffffff' : shown >= RED && sweepT < 0 ? C.shift : C.ink, 'center');
  g.restore();

  // Speed sits in the mouth of the dial.
  const mph = settings.speedUnit !== 'kph';
  const spd = v && v.kph !== null ? String(Math.round(mph ? v.kph * 0.621371 : v.kph)) : '–';
  num(g, spd, CX, 562, `700 96px ${WIDE}`, C.ink, 'center');
  text(g, mph ? 'MPH' : 'KM/H', CX, 596, `600 24px ${WIDE}`, C.dim, 'center');
}

/* ------------------------- shift strip / limiter ----------------------- */

function drawStrip(v, now) {
  const g = live;
  if (v && v.limiter) {
    const on = Math.floor(now / 200) % 2 === 0;
    g.fillStyle = on ? C.amber : '#1c1405';
    g.fillRect(0, 0, W, 44);
    // Hazard chevrons run in from both ends.
    g.fillStyle = on ? '#1c1405' : C.amber;
    const run = (now / 14) % 44;
    for (const side of [1, -1]) {
      for (let i = -1; i < 9; i++) {
        const x = side > 0 ? i * 44 + run : W - i * 44 - run;
        g.beginPath();
        g.moveTo(x, 6); g.lineTo(x + side * 14, 6); g.lineTo(x + side * 28, 22); g.lineTo(x + side * 14, 38); g.lineTo(x, 38); g.lineTo(x + side * 14, 22);
        g.closePath(); g.fill();
      }
    }
    for (const x of [CX, 560, 1360]) text(g, 'PIT LIMITER', x, 34, `800 34px ${WIDE}`, on ? '#1c1405' : C.amber, 'center');
    return;
  }
  // Shift lights fill from the edges of your vision towards the centre.
  const n = 22, w = W / 2 / n;
  const lit = sweepT >= 0 ? shown * n : clamp((shown - 0.68) / (SHIFT - 0.68), 0, 1) * n;
  const shifting = shown >= SHIFT && sweepT < 0;
  const flash = shifting && Math.floor(now / 45) % 2 === 0;
  for (let i = 0; i < n; i++) {
    const c = C.strip[i < n * 0.5 ? 0 : i < n * 0.8 ? 1 : 2];
    g.fillStyle = i < lit ? (shifting ? (flash ? '#ffffff' : C.shift) : c) : C.stripOff;
    for (const side of [1, -1]) {
      const x = side > 0 ? i * w : W - i * w;
      g.beginPath();
      g.moveTo(x + side * 3, 6); g.lineTo(x + side * w, 6); g.lineTo(x + side * (w - 9), 26); g.lineTo(x - side * 6, 26);
      g.closePath(); g.fill();
    }
  }
}

/* ------------------------------- delta bar ------------------------------ */

const DB = { x: 480, y: 626, w: 960, h: 66, cap: 1.5 };
let deltaShown = 0;

function drawDelta(v, dt, now) {
  const g = live;
  const d = v ? v.delta : null;
  const target = d === null ? 0 : clamp(d / DB.cap, -1, 1);
  deltaShown += (target - deltaShown) * (1 - Math.exp(-dt * 12));
  const half = DB.w / 2, plate = 118;
  g.fillStyle = C.deltaBg;
  g.fillRect(DB.x, DB.y + 12, DB.w, DB.h - 24);
  g.fillStyle = C.deltaTick;
  for (const s of [-1, -0.5, 0.5, 1]) {
    const x = CX + (s / DB.cap) * (half - plate) + Math.sign(s) * plate;
    g.fillRect(x - 1, DB.y + 12, 2, DB.h - 24);
  }
  // Same direction as the AIO: left and green is faster, right and red slower.
  const len = Math.abs(deltaShown) * (half - plate);
  const side = Math.sign(deltaShown) || 1;
  const col = deltaShown < 0 ? C.gain : C.red;
  if (len > 1) {
    const x0 = CX + side * plate, x1 = x0 + side * len;
    const gr = g.createLinearGradient(x0, 0, x1, 0);
    gr.addColorStop(0, alpha(col, 0.35)); gr.addColorStop(1, col);
    g.fillStyle = gr;
    g.fillRect(Math.min(x0, x1), DB.y + 12, len, DB.h - 24);
    g.fillStyle = '#ffffff';
    g.fillRect(x1 - 2, DB.y + 6, 4, DB.h - 12);
  }
  const s = d === null ? '–.––' : (d > 0.005 ? '+' : d < -0.005 ? '−' : '') + Math.abs(d).toFixed(2);
  const ink = d === null ? C.dim : d < -0.005 ? C.gain : d > 0.005 ? C.loss : C.ink;
  num(g, s, CX, DB.y + 51, `700 50px ${WIDE}`, ink, 'center');
}

/* ------------------------------ info panels ----------------------------- */

const LBL = `600 22px ${WIDE}`;

/** Each panel repaints only when `key` changes. */
const panels = [
  { // predicted + reference laps
    x: 30, y: 196, w: 580, h: 118,
    key: (v) => [v.predicted && v.predicted.toFixed(2), v.delta === null ? 0 : Math.sign(Math.round(v.delta * 100)), v.last, v.best, v.ref].join(),
    draw(g, v) {
      text(g, 'PREDICTED', 40, 220, LBL, C.dim);
      const ink = v.predicted === null ? C.rest : v.delta < -0.005 ? C.gain : v.delta > 0.005 ? C.loss : C.ink;
      num(g, lapText(v.predicted, 2), 38, 292, `700 72px ${WIDE}`, ink);
      text(g, 'LAST', 400, 246, LBL, C.dim);
      num(g, lapText(v.last, 3), 604, 248, `600 34px ${XC}`, v.last ? C.ink : C.rest, 'right');
      text(g, 'BEST', 400, 290, LBL, C.dim);
      num(g, lapText(v.best, 3), 604, 292, `600 34px ${XC}`, v.best ? C.acid : C.rest, 'right');
    },
  },
  { // fuel
    x: 30, y: 340, w: 580, h: 200,
    key: (v) => JSON.stringify([v.fuel.laps && v.fuel.laps.toFixed(1), v.fuel.by, v.fuel.litres && v.fuel.litres.toFixed(1), v.fuel.perLap, v.fuel.energyPct, v.fuel.est, v.fuel.pitNow]),
    draw(g, v) {
      const f = v.fuel;
      const low = f.pitNow || (f.laps !== null && f.laps < 2);
      const warn = !low && f.laps !== null && f.laps < 4;
      const ink = f.laps === null ? C.rest : low ? C.red : warn ? C.amber : C.ink;
      text(g, f.by === 'ENERGY' ? 'ENERGY LAPS LEFT' : 'FUEL LAPS LEFT', 40, 370, LBL, C.dim);
      text(g, f.laps === null ? '–.–' : (f.est ? '~' : '') + (Math.floor(f.laps * 10) / 10).toFixed(1), 36, 474, `700 116px ${WIDE}`, ink);
      const w = g.measureText(f.laps === null ? '–.–' : f.laps.toFixed(1)).width;
      if (f.pitNow) text(g, 'PIT THIS LAP', 52 + w, 474, `800 34px ${XC}`, C.red);
      const row = (label, val, y) => {
        text(g, label, 400, y, LBL, C.dim);
        num(g, val, 604, y + 2, `600 34px ${XC}`, /\d/.test(val) ? C.ink : C.rest, 'right');
      };
      if (!f.pitNow) {
        row('TANK', f.litres === null ? '–' : `${f.litres.toFixed(1)} L`, 402);
        row('PER LAP', f.perLap === null ? '–' : `${f.perLap.toFixed(2)} L`, 438);
        if (f.energyPct !== null) row('ENERGY', `${f.energyPct.toFixed(0)}%`, 474);
      }
      const frac = f.by === 'ENERGY' && f.energyPct !== null ? f.energyPct / 100 : f.litres !== null && f.capacity ? f.litres / f.capacity : 0;
      const n = 40, cw = 564 / n;
      for (let i = 0; i < n; i++) {
        g.fillStyle = i < frac * n ? ink : C.cell;
        g.beginPath();
        const x = 40 + i * cw;
        g.moveTo(x + 5, 500); g.lineTo(x + cw + 1, 500); g.lineTo(x + cw - 4, 524); g.lineTo(x, 524);
        g.fill();
      }
    },
  },
  { // tyres
    x: 1316, y: 56, w: 574, h: 262,
    key: (v) => JSON.stringify([v.tyres.map((t) => [Math.round(t.c), t.opt, Math.round(t.kpa), t.wear && t.wear.toFixed(2)]), v.compound]),
    draw(g, v) {
      v.tyres.forEach((t, i) => {
        const right = i % 2 === 1, y = i < 2 ? 66 : 196;
        const x = right ? 1636 : 1534;
        const col = tyreColour(t);
        const wear = t.wear === null ? 0 : clamp(t.wear, 0, 1);
        g.beginPath(); g.roundRect(x, y, 50, 112, 12); g.fillStyle = C.tyreBg; g.fill();
        g.save(); g.clip();
        g.fillStyle = col; g.fillRect(x, y + 112 * (1 - wear), 50, 112 * wear);
        g.fillStyle = 'rgba(5,7,6,.55)'; // tread grooves
        for (const gx of [15, 32]) g.fillRect(x + gx, y, 3, 112);
        g.restore();
        const tx = right ? 1702 : 1518, al = right ? 'left' : 'right';
        num(g, t.c === null ? '–' : `${Math.round(t.c)}°`, tx, y + 48, `700 58px ${WIDE}`, t.c === null ? C.rest : col === C.neutral ? C.ink : col, al);
        num(g, t.kpa === null ? '– kPa' : `${Math.round(t.kpa)} kPa`, tx, y + 80, `600 28px ${XC}`, t.kpa === null ? C.rest : C.ink, al);
        num(g, t.wear === null ? '–' : `${Math.round(t.wear * 100)}% tread`, tx, y + 109, `500 26px ${XC}`, t.wear === null ? C.rest : t.wear < 0.3 ? C.red : t.wear < 0.5 ? C.amber : C.dim, al);
      });
      if (v.compound) {
        g.save(); g.translate(1611, 187); g.rotate(-Math.PI / 2);
        text(g, v.compound.toUpperCase(), 0, 8, `600 20px ${WIDE}`, C.dim, 'center');
        g.restore();
      }
    },
  },
  gapPanel('ahead', 'AHEAD', 344),
  gapPanel('behind', 'BEHIND', 446),
  { // driver aids
    x: 30, y: 560, w: 440, h: 150,
    key: (v) => [v.aids.bias, JSON.stringify(v.aids.abs), v.absOn > 0.05].join(),
    draw(g, v) {
      aid(g, 40, 252, 'BRAKE BIAS', v.aids.bias, v.aids.bias ? '% FRONT' : '');
      aid(g, 304, 156, 'ABS', v.aids.abs && v.aids.abs.v, ofMax(v.aids.abs), v.absOn > 0.05 && C.absOn);
    },
  },
  {
    x: 1450, y: 560, w: 440, h: 150,
    key: (v) => [JSON.stringify([v.aids.tc, v.aids.slip, v.aids.power]), v.tcOn > 0.05].join(),
    draw(g, v) {
      const a = v.aids;
      aid(g, 1460, 132, 'TC', a.tc && a.tc.v, ofMax(a.tc), v.tcOn > 0.05 && C.tcOn);
      aid(g, 1604, 132, 'TC SLIP', a.slip && a.slip.v, ofMax(a.slip));
      aid(g, 1748, 132, 'TC POWER', a.power && a.power.v, ofMax(a.power));
    },
  },
];

const ofMax = (a) => (!a ? '' : a.linked ? 'LINKED' : a.max ? `OF ${a.max}` : '');

/** A setting. `active` is the tile's colour while the system is intervening, else false. */
function aid(g, x, w, label, value, sub, active) {
  g.beginPath();
  if (theme.face === 'apex') g.roundRect(x, 570, w, 122, 16);
  else {
    g.moveTo(x + 14, 570); g.lineTo(x + w, 570); g.lineTo(x + w, 678); g.lineTo(x + w - 14, 692); g.lineTo(x, 692); g.lineTo(x, 584);
    g.closePath();
  }
  g.fillStyle = active || C.tile; g.fill();
  const has = value !== null && value !== undefined;
  text(g, label, x + w / 2, 600, `600 22px ${XC}`, active ? C.onActive : C.dim, 'center');
  num(g, has ? value : '–', x + w / 2, 660, `700 62px ${WIDE}`, active ? C.onActive : has ? C.ink : C.rest, 'center');
  text(g, sub, x + w / 2, 682, `600 18px ${XC}`, active ? C.onActive : C.dim, 'center');
}

/** Judged only against the sim's own optimum; no optimum, no verdict. */
function tyreColour(t) {
  if (t.c === null || t.opt === null) return C.neutral;
  const d = t.c - t.opt;
  if (d < -15) return C.cold;
  if (d < -7) return '#7fd0e8';
  if (d <= 10) return C.gain;
  if (d <= 20) return C.amber;
  return C.red;
}

function gapPanel(side, label, y) {
  return {
    x: 1316, y: y - 6, w: 574, h: 100,
    key: (v) => { const c = v[side]; return c ? [c.sec.toFixed(1), c.metres, c.name, c.num].join() : 'none'; },
    draw(g, v) {
      const c = v[side], up = side === 'ahead';
      g.fillStyle = !c ? C.faint : c.sec < 1 ? C.amber : C.acid;
      g.beginPath();
      const ty = y + 44, d = up ? -1 : 1;
      g.moveTo(1326, ty - d * 12); g.lineTo(1348, ty + d * 12); g.lineTo(1370, ty - d * 12); g.lineTo(1370, ty - d * 26); g.lineTo(1348, ty - d * 2); g.lineTo(1326, ty - d * 26);
      g.closePath(); g.fill();
      text(g, label, 1392, y + 28, LBL, C.dim);
      if (!c) { text(g, 'CLEAR', 1392, y + 74, `600 40px ${WIDE}`, C.rest); return; }
      let who = `${c.num ? '#' + c.num + ' ' : ''}${c.name}`;
      g.font = `500 30px ${XC}`;
      while (who.length > 4 && g.measureText(who).width > 196) who = who.slice(0, -2).trimEnd() + '…';
      text(g, who, 1392, y + 72, `500 30px ${XC}`, C.ink);
      num(g, c.sec.toFixed(1) + 's', 1880, y + 50, `700 58px ${WIDE}`, c.sec < 1 ? C.amber : C.ink, 'right');
      num(g, c.metres === null ? '' : `${c.metres} m`, 1880, y + 84, `600 30px ${XC}`, C.dim, 'right');
    },
  };
}

let infoKeys = [];
function drawInfo(v) {
  panels.forEach((p, i) => {
    const key = v ? p.key(v) : '';
    if (infoKeys[i] === key) return;
    infoKeys[i] = key;
    info.clearRect(p.x, p.y, p.w, p.h);
    if (v) p.draw(info, v);
  });
}

function drawCurrentLap(v, now) {
  let sec = v.lapSec;
  // The feed is 30 Hz; run the clock forward between frames so it flows.
  if (sec !== null && v.kph > 1) sec += Math.min(0.25, (now - lapAnchor.at) / 1000);
  num(live, lapText(sec, 1), 36, 170, `700 104px ${WIDE}`, sec === null ? C.rest : C.ink);
}

/* -------------------------------- backdrop ------------------------------- */

function drawBase() {
  const g = base;
  g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
  const r = g.createRadialGradient(CX, CY, 120, CX, CY, 900);
  r.addColorStop(0, C.haze[0]); r.addColorStop(0.5, C.haze[1]); r.addColorStop(1, C.bg);
  g.fillStyle = r; g.fillRect(0, 0, W, H);
  text(g, 'CURRENT LAP', 40, 76, LBL, C.dim);
  if (theme.face === 'apex') { ApexFace.drawRails(g); return; }
  // Rails: each runs in from the edge and turns to follow the dial.
  g.lineWidth = 2;
  const R = 350;
  for (const s of [-1, 1]) {
    const lg = g.createLinearGradient(s < 0 ? 0 : W, 0, CX + s * R, 0);
    lg.addColorStop(0, C.rail); lg.addColorStop(1, C.railHot);
    g.strokeStyle = lg;
    const yRail = 330, a = Math.asin((yRail - CY) / R);
    const x = CX + s * Math.cos(a) * R;
    g.beginPath(); g.moveTo(s < 0 ? 40 : W - 40, yRail); g.lineTo(x, yRail);
    if (s < 0) g.arc(CX, CY, R, Math.PI - a, Math.PI - a + 0.72); else g.arc(CX, CY, R, a, a - 0.72, true);
    g.stroke();
    g.beginPath(); g.moveTo(s < 0 ? 40 : W - 40, 548); g.lineTo(CX + s * 400, 548);
    const b = Math.asin((548 - CY) / R);
    g.lineTo(CX + s * (Math.cos(b) * R + 26), 548); g.stroke();
  }
}

/* ---------------------------------- loop --------------------------------- */

let lastT = 0, hadLive = false;
function loop(now) {
  requestAnimationFrame(loop);
  if (now - lastT < 15) return; // 60 fps is plenty, whatever the panel's rate
  const dt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;
  const v = msg.state === 'waiting' ? null : msg.view;
  const moving = !!v && msg.state === 'live' && v.kph > 5;
  let revealing = false;
  if (Splash.frame(dt, now, !!v, moving, () => { revealing = true; })) { hadLive = false; return; }
  if (v && !hadLive && (revealing || !(v.kph > 5))) sweepT = 0; // ignition: needle sweep
  hadLive = !!v;

  live.clearRect(0, 0, W, H);
  document.getElementById('base').style.opacity = v ? 1 : 0.35;
  drawInfo(v);
  drawTach(v, dt, now);
  drawStrip(v, now); // after the tach: the limiter bar covers its blades
  if (v) {
    drawCurrentLap(v, now);
    if (v.onTrack) drawDelta(v, dt, now);
    else text(live, 'IN THE GARAGE', CX, 668, `600 28px ${WIDE}`, C.acid, 'center');
    const tag = theme.face === 'apex' ? 378 : 604; // the league name has the other spot
    if (msg.state === 'demo') text(live, 'DEMO', tag, 76, LBL, C.amber, 'right');
  } else {
    text(live, 'WAITING FOR THE SIM', CX, 668, `600 28px ${WIDE}`, C.dim, 'center');
  }
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  scale = (window.innerWidth * dpr) / W;
  for (const g of [base, info, live]) {
    g.canvas.width = Math.round(window.innerWidth * dpr);
    g.canvas.height = Math.round(window.innerHeight * dpr);
    g.setTransform(g.canvas.width / W, 0, 0, g.canvas.height / H, 0, 0);
  }
  dial = null; infoKeys = [];
  Splash.resize(scale);
  if (theme.face === 'apex') ApexFace.bake(); else bakeTach();
  drawBase();
}

let ready = false;
function applyTheme(name) {
  const next = THEMES[name] || THEMES.alien;
  if (next === theme) return;
  theme = next;
  Object.assign(C, theme);
  document.body.style.background = C.bg;
  if (ready) resize();
  if (theme.splash) Splash.start(); else Splash.stop();
}

window.dash.onSettings((s) => { settings = s; applyTheme(s.theme); });
window.dash.onData((m) => {
  if (m.view && m.view.lapSec !== lapAnchor.sec) lapAnchor = { sec: m.view.lapSec, at: performance.now() };
  msg = m;
});

// Wait for the page too: apex-face.js and splash.js load after this file.
const pageLoaded = new Promise((done) => window.addEventListener('load', done));
Promise.all([pageLoaded, ...['500 20px Saira', '600 20px Saira', '700 20px Saira', '800 20px Saira', '500 20px SairaXC', '600 20px SairaXC', '700 20px SairaXC'].map((f) => document.fonts.load(f))])
  .finally(() => { ready = true; resize(); window.addEventListener('resize', resize); requestAnimationFrame(loop); });
