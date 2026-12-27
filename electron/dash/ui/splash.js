/**
 * The Apex AIO opening. Light traces the A, it ignites in a flash, the name
 * runs in, then the A grows into the rev counter. With no sim running it rests
 * on the logo. It never delays the dash if the car is already moving.
 */
'use strict';
const Splash = (() => {
  const el = document.getElementById('splash'), g = el.getContext('2d');
  const FLASH = 1.75, INTRO = 4.3, REVEAL = 1.05;
  const K = 0.98, HOME = { x: 960 - (302 + 854) * K / 2, y: 188 }; // the resting lockup
  const START = { x: 960 - 234 * 0.98, y: 118, k: 0.98 };         // the A while it is being drawn
  const TACH = { x: 960 - 234 * 1.24, y: 108 - 31 * 1.24, k: 1.24 }; // where the rev counter sits
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('d', LOGO.ICON);
  const LEN = svg.getTotalLength();
  const seeded = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
  const streaks = Array.from({ length: 70 }, () => ({ x: seeded(), y: seeded(), v: 0.35 + seeded(), len: 60 + seeded() * 320, c: BRAND[Math.floor(seeded() * 5)][1] }));

  let phase = 'off', t = 0, drift = 0, quiet = 0, fade = 1, saved = 0;
  const ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const out = (x) => 1 - (1 - clamp(x, 0, 1)) ** 3;
  const span = (a, b) => clamp((t - a) / (b - a), 0, 1);

  const start = () => { phase = 'intro'; t = 0; fade = 1; };
  const stop = () => { phase = 'off'; el.style.display = 'none'; };

  function place(p) { g.translate(p.x, p.y); g.scale(p.k, p.k); }
  const between = (a, b, k) => ({ x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), k: lerp(a.k, b.k, k) });

  function backdrop(speed, bright) {
    g.fillStyle = '#070d16'; g.fillRect(0, 0, W, H);
    const r = g.createRadialGradient(CX, 330, 40, CX, 330, 950);
    r.addColorStop(0, `rgba(40,70,190,${0.32 * bright})`); r.addColorStop(0.5, `rgba(60,24,120,${0.16 * bright})`); r.addColorStop(1, 'rgba(7,13,22,0)');
    g.fillStyle = r; g.fillRect(0, 0, W, H);
    // Flat out at first, then it eases right off.
    for (const s of streaks) {
      const len = s.len * (0.25 + speed * 1.6), y = s.y * H;
      const x = W + len - ((s.x * (W + 2 * len) + drift * s.v * 2600) % (W + 2 * len));
      const away = 0.25 + 0.75 * Math.min(1, Math.abs(y - 330) / 230); // calmer behind the logo
      const l = g.createLinearGradient(x, 0, x + len, 0);
      l.addColorStop(0, alpha(s.c, (0.12 + 0.6 * speed) * away * bright)); l.addColorStop(1, alpha(s.c, 0));
      g.fillStyle = l; g.fillRect(x, y, len, 1.5 + s.v * 1.5);
    }
  }

  function trace(p) { // two points of light run round the outline
    const seg = (LEN / 2) * ease(p);
    g.lineCap = 'round';
    for (const [w, a] of [[16, 0.1], [8, 0.22], [3, 1]]) {
      g.strokeStyle = Logo.iconFill(g); g.globalAlpha = a; g.lineWidth = w;
      g.setLineDash([seg, LEN / 2 - seg + 0.01]); g.stroke(Logo.icon);
    }
    g.setLineDash([]);
    if (p < 1) for (const o of [0, LEN / 2]) {
      const q = svg.getPointAtLength((o + seg) % LEN);
      const r = g.createRadialGradient(q.x, q.y, 0, q.x, q.y, 46);
      r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(150,235,255,.75)'); r.addColorStop(1, 'rgba(60,140,255,0)');
      g.globalAlpha = 1; g.fillStyle = r; g.fillRect(q.x - 46, q.y - 46, 92, 92);
    }
    g.globalAlpha = 1;
  }

  /** The word, letter by letter; `clock` in seconds, `a` overall opacity. */
  function word(clock, a) {
    g.save();
    g.translate(HOME.x + Logo.PLACE.word[0] * K, HOME.y + Logo.PLACE.word[1] * K); g.scale(K, K);
    Logo.letters.forEach((p, i) => {
      const k = out((clock - 2.2 - i * 0.07) / 0.5);
      if (!k) return;
      g.save(); g.globalAlpha = a * k; g.translate((1 - k) * 130, 0);
      g.fillStyle = '#ffffff'; g.fill(p, 'evenodd'); g.restore();
    });
    const x = out((clock - 2.85) / 0.35); // the X's coloured stroke lands last
    if (x) { g.save(); g.globalAlpha = a * x; g.translate(-(1 - x) * 70, -(1 - x) * 90); g.fillStyle = Logo.accentFill(g); g.fill(Logo.accent, 'evenodd'); g.restore(); }
    g.restore();
  }

  function gleam(p, home) { // a band of light across the finished logo
    if (p <= 0 || p >= 1) return;
    const all = new Path2D(), m = (x, y, k) => new DOMMatrix([k, 0, 0, k, x, y]);
    all.addPath(Logo.icon, m(home.x, home.y, home.k));
    for (const l of [...Logo.letters, Logo.accent]) all.addPath(l, m(HOME.x + Logo.PLACE.word[0] * K, HOME.y + Logo.PLACE.word[1] * K, K));
    g.save(); g.clip(all, 'evenodd');
    const x = lerp(HOME.x - 260, HOME.x + 1160 * K + 260, p), l = g.createLinearGradient(x - 130, 0, x + 130, 60);
    l.addColorStop(0, 'rgba(120,225,255,0)'); l.addColorStop(0.5, 'rgba(120,225,255,.85)'); l.addColorStop(1, 'rgba(120,225,255,0)');
    g.fillStyle = l; g.fillRect(x - 200, 100, 400, 460); g.restore();
  }

  function tagline(k, a) {
    if (k <= 0) return;
    g.save(); g.globalAlpha = a * k; g.letterSpacing = `${lerp(34, 13, out(k))}px`;
    text(g, 'APEX & CHILL RACING LEAGUE', CX + 6, 520, `600 27px ${WIDE}`, '#c9d3ea', 'center');
    g.restore();
    const w = 560 * out(k), l = g.createLinearGradient(CX - w, 0, CX + w, 0);
    l.addColorStop(0, 'rgba(0,200,239,0)'); l.addColorStop(0.3, '#00c8ef'); l.addColorStop(0.7, '#8b2cf5'); l.addColorStop(1, 'rgba(236,72,153,0)');
    g.globalAlpha = a; g.fillStyle = l; g.fillRect(CX - w, 468, 2 * w, 2); g.globalAlpha = 1;
  }

  /**
   * Runs one frame. Returns true while it fully covers the dash.
   * `moving` drops it at once: a restart mid-race must show the dash immediately.
   */
  function frame(dt, now, hasView, moving, onReveal) {
    if (!theme.splash) { if (phase !== 'off') stop(); return false; }
    if (hasView && moving && phase !== 'off') { stop(); return false; }
    quiet = hasView ? 0 : quiet + dt;
    if (phase === 'off') {
      if (quiet < 3) return false; // ride out a short gap in the data
      phase = 'rest'; t = INTRO; fade = 0;
    }
    el.style.display = 'block';
    // Resting on the logo: 15 frames a second is plenty for a slow drift.
    if (phase === 'rest' && !hasView && fade >= 1) {
      saved += dt;
      if (saved < 0.065) return true;
      dt = saved;
    }
    saved = 0;
    t += dt;
    if (phase === 'intro' && t >= INTRO) phase = 'rest';
    if (phase === 'rest' && hasView) { phase = 'reveal'; t = 0; }
    fade = Math.min(1, fade + dt / 0.6);

    g.clearRect(0, 0, W, H);
    if (phase === 'reveal') {
      const r = t / REVEAL;
      if (r >= 1) { stop(); return false; }
      if (onReveal && r > 0.5) onReveal();
      drift += dt * 0.5;
      g.save(); g.globalAlpha = 1; backdrop(0.35 * (1 - r), 1); g.restore();
      word(99, 1 - clamp(r / 0.28, 0, 1)); tagline(1, 1 - clamp(r / 0.28, 0, 1));
      g.save(); place(between({ x: HOME.x, y: HOME.y, k: Logo.PLACE.icon * K }, TACH, ease(r / 0.62)));
      g.fillStyle = Logo.iconFill(g); g.fill(Logo.icon, 'evenodd'); g.restore();
      el.style.opacity = 1 - ease((r - 0.55) / 0.45);
      return r < 0.5;
    }
    el.style.opacity = fade;

    const intro = phase === 'intro', clock = intro ? t : 99;
    const speed = intro ? Math.min(ease(t / 0.35), 1 - 0.95 * ease((t - FLASH) / 1.3)) : 0.05;
    drift += dt * speed;
    backdrop(speed, intro ? ease(t / 0.4) : 1);

    const home = { x: HOME.x, y: HOME.y, k: Logo.PLACE.icon * K };
    const at = intro ? between(START, home, ease(span(2.0, 2.6))) : home;
    g.save(); place(at);
    if (intro && t < FLASH + 0.25) trace(span(0.2, FLASH - 0.15));
    const fill = intro ? ease(span(FLASH - 0.2, FLASH + 0.05)) : 1;
    if (fill) { g.globalAlpha = fill; g.fillStyle = Logo.iconFill(g); g.fill(Logo.icon, 'evenodd'); g.globalAlpha = 1; }
    g.restore();

    if (intro && t > FLASH) {
      const s = t - FLASH;
      for (const lag of [0, 0.12]) { // shock waves in the shape of the A
        const k = clamp((s - lag) / 0.8, 0, 1);
        if (k <= 0 || k >= 1) continue;
        const big = START.k * (1 + 2.4 * out(k));
        g.save(); g.translate(CX - 234 * big, 330 - 216 * big); g.scale(big, big);
        g.globalAlpha = (1 - k) ** 2 * 0.8; g.strokeStyle = Logo.iconFill(g); g.lineWidth = 5; g.stroke(Logo.icon); g.restore();
      }
    }
    word(clock, 1); tagline(intro ? span(2.9, 3.6) : 1, 1);
    gleam(intro ? span(3.3, 4.1) : ((now / 1000) % 5) / 1.1, home);
    if (intro && t > FLASH - 0.03) { g.fillStyle = `rgba(235,248,255,${0.9 * Math.exp(-Math.max(0, t - FLASH) / 0.13)})`; g.fillRect(0, 0, W, H); }
    if (!intro) text(g, 'WAITING FOR THE SIM', CX, 640, `600 24px ${WIDE}`, alpha('#8b94a9', 0.6 + 0.4 * Math.sin(now / 700)), 'center');
    return fade >= 1;
  }

  function resize(s) { el.width = Math.round(W * s); el.height = Math.round(H * s); g.setTransform(s, 0, 0, s, 0, 0); }
  return { start, stop, frame, resize };
})();
