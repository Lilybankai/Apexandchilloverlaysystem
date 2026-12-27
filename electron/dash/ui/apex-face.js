/**
 * The Apex & Chill rev counter: the logo's own A. Revs climb the left leg, go
 * over the apex and run down the right one. Uses the helpers in dash.js.
 */
'use strict';
const ApexFace = (() => {
  const TOP = 108, RA = 74, LEAN = Math.atan(0.54), LEG_END = 540, RF = 44, FOOT = (62 * Math.PI) / 180;
  const HALF = 25; // half the ribbon's thickness

  // Centre line, sampled evenly: [x, y, outward normal x, outward normal y]
  const line = (() => {
    const nx = Math.cos(LEAN), ny = Math.sin(LEAN);
    const legX = CX - RA * nx, legY = TOP + RA - RA * ny;
    const L = (LEG_END - legY) / nx;
    const footX = legX - L * ny + RF * nx, footY = LEG_END + RF * ny; // centre of the foot's curve
    const lens = [RF * FOOT, L, RA * (Math.PI - 2 * LEAN)];
    const total = 2 * (lens[0] + lens[1]) + lens[2];
    const half = (d) => { // from the left foot up to the apex
      if (d < lens[0]) {
        const a = Math.PI + LEAN - (1 - d / lens[0]) * FOOT;
        return [footX + Math.cos(a) * RF, footY + Math.sin(a) * RF, Math.cos(a), Math.sin(a)];
      }
      if (d < lens[0] + lens[1]) {
        const k = lens[0] + lens[1] - d;
        return [legX - k * ny, legY + k * nx, -nx, -ny];
      }
      const a = Math.PI + LEAN + (d - lens[0] - lens[1]) / RA;
      return [CX + Math.cos(a) * RA, TOP + RA + Math.sin(a) * RA, Math.cos(a), Math.sin(a)];
    };
    return (f) => {
      const d = Math.min(1, Math.max(0, f)) * total;
      if (d <= total / 2) return half(d);
      const p = half(total - d);
      return [2 * CX - p[0], p[1], -p[2], p[3]];
    };
  })();

  /** Part of the ribbon between two rev fractions and two offsets from the centre line. */
  function band(f0, f1, inner, outer) {
    const p = new Path2D(), n = Math.max(2, Math.ceil((f1 - f0) * 220));
    const at = (i, o) => { const q = line(f0 + ((f1 - f0) * i) / n); return [q[0] + q[2] * o, q[1] + q[3] * o]; };
    for (let i = 0; i <= n; i++) p[i ? 'lineTo' : 'moveTo'](...at(i, outer));
    for (let i = n; i >= 0; i--) p.lineTo(...at(i, inner));
    p.closePath();
    return p;
  }

  function brand(f) {
    const i = Math.max(1, BRAND.findIndex(([s]) => f <= s));
    const [s0, a] = BRAND[i - 1], [s1, b] = BRAND[i];
    return mix(a, b, clamp((f - s0) / (s1 - s0), 0, 1));
  }

  const hexOf = (c) => (c[0] === '#' ? c : '#' + c.match(/\d+/g).map((v) => (+v).toString(16).padStart(2, '0')).join(''));

  const STEPS = 260;
  const ribbon = (g, inner, outer, colour) => {
    for (let i = 0; i < STEPS; i++) {
      g.fillStyle = colour((i + 0.5) / STEPS);
      g.fill(band(i / STEPS, Math.min(1, (i + 1.35) / STEPS), inner, outer)); // overlap hides the joins
    }
  };

  let lit, litShift, glow, glowShift, core = [];
  function bake() {
    const make = (colour) => sprite(W, H, (g) => {
      ribbon(g, -HALF, HALF, colour);
      g.fillStyle = 'rgba(255,255,255,.24)'; g.fill(band(0, 1, 6, HALF)); // light catches the outer half
      ribbon(g, HALF + 6, HALF + 9, colour);
    });
    const halo = (colour) => sprite(W, H, (g) => {
      g.filter = `blur(${20 * scale}px)`; g.globalAlpha = 0.8;
      ribbon(g, -HALF, HALF, colour);
    });
    lit = make(brand); glow = halo(brand);
    litShift = make(() => C.shift); glowShift = halo(() => C.shift);
    core = ['#0aa5e8', '#6d3df5', C.shift].map((c) => sprite(560, 480, (g) => {
      const r = g.createRadialGradient(280, 260, 20, 280, 260, 230);
      r.addColorStop(0, alpha(c, 0.4)); r.addColorStop(0.55, alpha(c, 0.12)); r.addColorStop(1, alpha(c, 0));
      g.fillStyle = r; g.fillRect(0, 0, 560, 480);
    }));
  }

  function bakeDial(maxRpm) {
    return sprite(W, H, (g) => {
      ribbon(g, -HALF, HALF, (f) => (f >= RED ? '#3a1230' : f >= AMBER ? '#21174a' : '#18233f'));
      ribbon(g, -HALF - 14.5, -HALF - 12, (f) => mix(C.bg, hexOf(brand(f)), 0.55));
      if (!maxRpm) return;
      g.textBaseline = 'middle';
      for (let k = 0; k * 1000 <= maxRpm; k++) {
        const f = (k * 1000) / maxRpm, [x, y, nx, ny] = line(f);
        g.strokeStyle = f >= RED ? C.shift : C.dim; g.lineWidth = 3;
        g.beginPath(); g.moveTo(x + nx * (HALF + 11), y + ny * (HALF + 11)); g.lineTo(x + nx * (HALF + 21), y + ny * (HALF + 21)); g.stroke();
        text(g, String(k), x + nx * (HALF + 38), y + ny * (HALF + 38), `600 25px ${WIDE}`, f >= RED ? C.shift : C.numeral, 'center');
      }
    });
  }

  function draw(g, s) {
    g.globalAlpha = 0.3 + s.shown * 0.7;
    g.drawImage(core[s.shown >= RED ? 2 : s.shown >= AMBER ? 1 : 0], CX - 280, 140, 560, 480);
    g.globalAlpha = 1;
    if (s.shown > 0.004) {
      g.save(); // the glow, up to the head
      g.clip(band(0, s.shown, -66, 95));
      g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.45 + s.shown * 0.5;
      g.drawImage(s.shifting ? glowShift : glow, 0, 0, W, H);
      g.restore();
      const part = band(0, s.shown, -HALF - 1, HALF + 10);
      if (s.flashOn) { g.fillStyle = '#ffffff'; g.fill(band(0, s.shown, -HALF, HALF)); }
      else { g.save(); g.clip(part); g.drawImage(s.shifting ? litShift : lit, 0, 0, W, H); g.restore(); }

      const streak = (from, to, power, flare, soft) => {
        const n = soft ? 26 : 14;
        for (let i = 0; i < n; i++) {
          const a = from + ((to - from) * i) / n, b = from + ((to - from) * (i + 1)) / n, k = soft ? Math.sin((Math.PI * (i + 0.5)) / n) ** 2 : ((i + 1) / n) ** 2;
          if (b <= 0 || a >= s.shown) continue;
          g.fillStyle = `rgba(255,255,255,${(power * k).toFixed(3)})`;
          g.fill(band(Math.max(0, a), Math.min(b, s.shown), -HALF - flare * k * 0.3, HALF + flare * k));
        }
      };
      // A slow current of light rolls along the lit part: the chill half of the name.
      const roll = ((s.now / 2600) % 1) * (s.shown + 0.2);
      streak(roll - 0.2, roll, 0.34, 0, true);
      streak(s.shown - 0.055, s.shown, 0.95, 22); // white-hot head
    }
    if (s.peak > s.shown + 0.012) { g.fillStyle = C.ink; g.fill(band(s.peak - 0.004, s.peak, HALF + 4, HALF + 20)); }
  }

  /** Backdrop: the panel rules bend up to follow the legs of the A. */
  function drawRails(g) {
    for (const s of [-1, 1]) {
      const X = (x) => CX + s * (x - CX); // written for the right-hand side
      const lg = g.createLinearGradient(X(1880), 0, X(1090), 0);
      lg.addColorStop(0, C.rail); lg.addColorStop(0.7, s < 0 ? '#0f7fb4' : '#6a35d8'); lg.addColorStop(1, alpha(s < 0 ? '#22d3ee' : '#ec4899', 0));
      g.strokeStyle = lg; g.lineWidth = 2;
      g.beginPath(); g.moveTo(X(1880), 330); g.lineTo(X(1304), 330);
      g.quadraticCurveTo(X(1262), 330, X(1240), 290); g.lineTo(X(1130), 86); g.stroke();
      g.beginPath(); g.moveTo(X(1880), 548); g.lineTo(X(1400), 548); g.stroke();
    }
    text(g, 'APEX & CHILL', 742, 82, `800 25px ${WIDE}`, C.ink, 'right');
    text(g, 'RACING LEAGUE', 742, 104, `600 17px ${WIDE}`, C.dim, 'right');
    Logo.lockup(g, 1160, 62, 0.175);
  }

  return { bake, bakeDial, draw, drawRails };
})();

/** Logo drawing shared by the dash and the splash. */
const Logo = (() => {
  const icon = new Path2D(LOGO.ICON), letters = LOGO.LETTERS.map((d) => new Path2D(d)), accent = new Path2D(LOGO.X_ACCENT);
  function fillOf(g, x0, y0, x1, y1) {
    const l = g.createLinearGradient(x0, y0, x1, y0 + (y1 - y0) * 0.85);
    for (const [s, c] of [[0, '#00c8ef'], [0.45, '#08b3f3'], [0.72, '#4975fa'], [1, '#8b2cf5']]) l.addColorStop(s, c);
    return l;
  }
  const iconFill = (g) => fillOf(g, 6, 6, 460, 426);
  const accentFill = (g) => fillOf(g, 366, 11, 454, 73);
  /** Horizontal lockup; k = 1 is the logo at its drawn size. Proportions as in the pack. */
  const PLACE = { icon: 0.6, word: [302, 58] };
  function lockup(g, x, y, k) {
    g.save(); g.translate(x, y); g.scale(k, k);
    g.save(); g.scale(PLACE.icon, PLACE.icon); g.fillStyle = iconFill(g); g.fill(icon, 'evenodd'); g.restore();
    g.translate(...PLACE.word); g.fillStyle = '#ffffff';
    for (const p of letters) g.fill(p, 'evenodd');
    g.fillStyle = accentFill(g); g.fill(accent, 'evenodd');
    g.restore();
  }
  return { icon, letters, accent, iconFill, accentFill, lockup, PLACE };
})();
