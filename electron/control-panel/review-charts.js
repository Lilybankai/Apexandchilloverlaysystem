/**
 * review-charts.js — the Review tab's two canvas painters.
 * -----------------------------------------------------------------------------
 * Split out of review-panel.js for the same reason team-charts.js is split out
 * of team-panel.js: this file touches no element ids, holds no state and knows
 * nothing about the page — it is handed a canvas and a session and paints.
 *
 *   drawLapChart(canvas, session, fmt) — every lap of a session in order, with
 *     the stints marked and the best-lap rule drawn across it. Returns the hit
 *     map (`[{lap, px, py}]`) the panel's tooltip and click handler use, so the
 *     geometry is stated once, by the code that laid it out.
 *   drawTrend(canvas, trend, markDay, fmt) — the 30 days behind the session.
 *   drawPositions(canvas, series) — a race's place lap by lap, for the Race
 *     log tab's header (review-racelog.js builds the series).
 *   drawRaceProgress(canvas, series) — the same, both places on one axis
 *     with the race's incidents on the line: the Race log's progression chart.
 *
 * Both are DPR-aware and re-measure their CSS box on every call. Neither
 * formats anything itself: `fmt` carries the panel's own `fmtLap` and
 * `dayLabel` in, so a lap time is printed identically here and in the sheet
 * beside it rather than by two functions that can drift apart.
 *
 * No library, as everywhere else in the panel — the CSP forbids one and two
 * line charts do not need one.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_REVIEW_CHARTS = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

  /**
   * Every sector line of a lap, as `[{d, name}]`, the start line first.
   *
   * Three sectors (`{s1, s2}`, LMU and three-split iRacing circuits) give the
   * three marks they always have. A lap cut into N != 3 sectors carries
   * `sectors.lines` — the N-1 boundaries `lapDetail.sectorMarks` placed — and
   * gets S1..SN. A line that could not be placed is `d: null` and is skipped
   * by the painters, never guessed.
   */
  function sectorMarksOf(sectors) {
    const out = [{ d: 0, name: 'S1' }];
    if (sectors && Array.isArray(sectors.lines)) {
      sectors.lines.forEach((d, i) => out.push({ d: isNum(d) ? d : null, name: `S${i + 2}` }));
      return out;
    }
    out.push({ d: sectors ? sectors.s1 : null, name: 'S2' });
    out.push({ d: sectors ? sectors.s2 : null, name: 'S3' });
    return out;
  }


  /** Prepare a canvas at device resolution; returns `{ctx, w, h}` in CSS px. */
  function surface(canvas) {
    // Guarded rather than read straight off `window`: this module is pure and
    // is require()d by its test in plain Node, where there is no window.
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const box = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(box.width));
    const h = Math.max(1, Math.round(box.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  const CSS = {
    line: '#1d2536', line2: '#2a3448', text3: '#66708a', text2: '#9aa4b8',
    cyan: '#26bbf4', best: '#b388ff', warn: '#ffb020', ok: '#35d07f',
    bad: '#ff5470',
    // The comparison lap. Violet rather than a second bright colour: it has to
    // be legible under the studied lap without ever competing with it.
    compare: '#8b7dff',
  };

  /**
   * Whether a lap's `tc` / `abs` columns can be believed. Laps recorded before
   * 1.3.4-beta.2 carry no `aids` marker, and their TC column is really gear
   * shifts and the pit limiter (see src/telemetry/aidIntervention.ts) — drawn,
   * it would tell a driver the electronics saved them at every upshift.
   */
  function aidsKnown(cols) {
    return !!cols && typeof cols.aids === 'number' && cols.aids >= 2;
  }

  /** A lap's lock-to-lock in degrees, or 0 when it never recorded one. */
  function steerRangeOf(cols) {
    const r = cols && cols.steerRangeDeg;
    return typeof r === 'number' && r > 0 ? r : 0;
  }

  /**
   * The factor one series is drawn at for one lap, or `null` to leave that
   * lap's series out. Per lap rather than per band because two laps can need
   * different ones — two cars with different steering locks put the same
   * `steer` fraction at different angles.
   */
  function seriesScale(s, cols) {
    if (s.when && !s.when(cols)) return null;
    return typeof s.scaleOf === 'function' ? s.scaleOf(cols) : (s.scale || 1);
  }

  /**
   * Whether a lap recorded its gear at all: a column the length of the lap
   * with at least one real gear in it. Every trace since capture began has
   * one, but a hand-edited file, or a build that never read the gearbox, would
   * otherwise draw as a flat line on the floor that looks like a lap in
   * neutral. Exported so the readout and the chart agree on it.
   */
  function gearKnown(cols, n) {
    const g = cols && cols.gear;
    if (!Array.isArray(g) || g.length < 2) return false;
    if (typeof n === 'number' && g.length !== n) return false;
    for (let i = 0; i < g.length; i++) if (g[i] > 0) return true;
    return false;
  }

  /**
   * The gear column as it is drawn: a shift caught mid-way held at the gear
   * it left.
   *
   * The recorder samples every ~10 m and LMU reports neutral for the instant
   * the box is between gears, so EVERY lap carries a dozen or so one-sample
   * zeros at racing speed (measured 2026-10-26 over 1 364 local laps: 17 051
   * one-sample blips, ~12.5 a lap, every lap). Stepped, each one is a spike
   * to the floor; with two laps on the band that is two dozen spikes per lap
   * and the shifts themselves are lost in them. A run of at most three
   * non-forward samples, with a forward gear either side and the car moving,
   * is a shift and is held; anything longer is real (a spin, a stall, the
   * pits) and is drawn as recorded. The readout still reads the raw sample.
   */
  const SHIFT_BLIP_MAX = 3;
  const SHIFT_BLIP_KPH = 30;
  const gearCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  function gearDrawn(cols) {
    const g = cols && cols.gear;
    if (!Array.isArray(g)) return g;
    if (gearCache && gearCache.has(cols)) {
      const hit = gearCache.get(cols);
      if (hit.src === g) return hit.out;
    }
    const v = Array.isArray(cols.speedKph) && cols.speedKph.length === g.length ? cols.speedKph : null;
    const out = g.slice();
    for (let i = 1; i < out.length; i++) {
      if (out[i] > 0 || !(out[i - 1] > 0)) continue;
      let k = i;
      while (k < out.length && !(g[k] > 0)) k++;
      const run = k - i;
      const moving = !v || v[i] > SHIFT_BLIP_KPH;
      if (k < out.length && run <= SHIFT_BLIP_MAX && moving) {
        for (let m = i; m < k; m++) out[m] = out[i - 1];
      }
      i = k - 1;
    }
    if (gearCache) gearCache.set(cols, { src: g, out });
    return out;
  }

  /** The column one series draws from one lap: its own `column` view, else the raw key. */
  function columnOf(cols, s) {
    if (!cols) return undefined;
    return typeof s.column === 'function' ? s.column(cols) : cols[s.key];
  }

  /**
   * The session's lap times, in order, with the stints marked.
   *
   * The y-scale is set by the CLEAN laps alone and everything else is clamped
   * to the edge of it. That is the whole reason this chart is readable: one
   * 3-minute out-lap on a 1:46 circuit would otherwise squash every real lap
   * into the top eighth of the box, which is exactly the shape that makes a
   * lap-time chart useless. A clamped lap is drawn hollow, at the boundary,
   * so it is visibly off the scale rather than quietly misplaced.
   */
  function drawLapChart(canvas, session, fmt) {
    const { ctx, w, h } = surface(canvas);
    const laps = [];
    for (const stint of session.stints) for (const lap of stint.laps) laps.push(lap);
    if (!laps.length) return [];

    const padL = 54;
    const padR = 10;
    const padT = 16;
    const padB = 18;
    const plotW = Math.max(1, w - padL - padR);
    const plotH = Math.max(1, h - padT - padB);

    const clean = laps.filter((l) => l.clean && l.timed).map((l) => l.lapMs);
    const pool = clean.length >= 2 ? clean : laps.filter((l) => l.timed).map((l) => l.lapMs);
    if (!pool.length) return [];
    let lo = Math.min(...pool);
    let hi = Math.max(...pool);
    // A flat session (one lap, or a metronome) still needs a box to draw in.
    if (hi - lo < 400) { lo -= 400; hi += 400; }
    const pad = (hi - lo) * 0.12;
    lo -= pad;
    hi += pad;

    const x = (i) => padL + (laps.length === 1 ? plotW / 2 : (i / (laps.length - 1)) * plotW);
    const y = (ms) => padT + (1 - (Math.min(hi, Math.max(lo, ms)) - lo) / (hi - lo)) * plotH;

    // Gridlines, labelled in lap time — the only axis anyone reads here.
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 3; i++) {
      const ms = lo + ((hi - lo) * i) / 3;
      const py = Math.round(y(ms)) + 0.5;
      ctx.strokeStyle = CSS.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(w - padR, py);
      ctx.stroke();
      ctx.fillStyle = CSS.text3;
      ctx.fillText(fmt.fmtLap(ms), padL - 8, py);
    }

    // Stint boundaries: a dashed rule and the stint's number at the top.
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    let idx = 0;
    for (const stint of session.stints) {
      if (idx > 0) {
        const px = Math.round(x(idx - 0.5)) + 0.5;
        ctx.strokeStyle = CSS.line2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(px, padT - 8);
        ctx.lineTo(px, h - padB);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = CSS.text3;
      ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
      ctx.fillText(`S${stint.no}`, x(idx) + 3, 2);
      idx += stint.laps.length;
    }

    // The best-lap rule, so every point can be read as a gap to it by eye.
    if (isNum(session.stats.bestMs)) {
      const py = Math.round(y(session.stats.bestMs)) + 0.5;
      ctx.strokeStyle = 'rgba(179, 136, 255, 0.45)';
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(w - padR, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // The line: broken at every stint boundary, because a pit stop is not a
    // lap-to-lap change and joining across it draws a slope nobody drove.
    ctx.strokeStyle = 'rgba(38, 187, 244, 0.75)';
    ctx.lineWidth = 1.5;
    let i = 0;
    for (const stint of session.stints) {
      let started = false;
      ctx.beginPath();
      for (const lap of stint.laps) {
        if (lap.timed && lap.clean) {
          const px = x(i);
          const py = y(lap.lapMs);
          if (started) ctx.lineTo(px, py);
          else { ctx.moveTo(px, py); started = true; }
        }
        i++;
      }
      if (started) ctx.stroke();
    }

    // The points, and the hit map the tooltip and the click handler use.
    const hits = [];
    laps.forEach((lap, n) => {
      const px = x(n);
      const py = y(lap.timed ? lap.lapMs : hi);
      const off = lap.timed && (lap.lapMs > hi || lap.lapMs < lo);
      const isBest = isNum(session.stats.bestMs) && lap.clean && lap.lapMs === session.stats.bestMs;
      hits.push({ lap, px, py });
      ctx.beginPath();
      ctx.arc(px, py, isBest ? 4 : 3, 0, Math.PI * 2);
      if (!lap.timed) {
        ctx.fillStyle = CSS.line2;
        ctx.fill();
      } else if (off || !lap.clean) {
        ctx.strokeStyle = lap.clean ? CSS.text3 : CSS.warn;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      } else {
        ctx.fillStyle = isBest ? CSS.best : CSS.cyan;
        ctx.fill();
      }
    });
    return hits;
  }

  /**
   * The 30 days behind this session — one point per day driven at this track in
   * this class, the day's best. Days with no lap are simply absent rather than
   * drawn as a zero, so the line reads as form rather than as attendance.
   */
  function drawTrend(canvas, trend, markDay, fmt) {
    const { ctx, w, h } = surface(canvas);
    if (!trend.length) return;
    const padL = 54;
    const padR = 10;
    const padT = 10;
    const padB = 14;
    const plotW = Math.max(1, w - padL - padR);
    const plotH = Math.max(1, h - padT - padB);

    const times = trend.map((p) => p.bestMs);
    let lo = Math.min(...times);
    let hi = Math.max(...times);
    if (hi - lo < 400) { lo -= 400; hi += 400; }
    const pad = (hi - lo) * 0.18;
    lo -= pad;
    hi += pad;

    const days = trend.map((p) => Date.parse(`${p.day}T00:00:00Z`));
    const first = days[0];
    const last = days[days.length - 1];
    const span = Math.max(1, last - first);
    const x = (ms) => padL + (trend.length === 1 ? plotW / 2 : ((ms - first) / span) * plotW);
    const y = (ms) => padT + (1 - (ms - lo) / (hi - lo)) * plotH;

    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const ms of [hi - pad, lo + pad]) {
      const py = Math.round(y(ms)) + 0.5;
      ctx.strokeStyle = CSS.line;
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(w - padR, py);
      ctx.stroke();
      ctx.fillStyle = CSS.text3;
      ctx.fillText(fmt.fmtLap(ms), padL - 8, py);
    }

    ctx.strokeStyle = 'rgba(38, 187, 244, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    trend.forEach((p, i) => {
      const px = x(days[i]);
      const py = y(p.bestMs);
      if (i) ctx.lineTo(px, py);
      else ctx.moveTo(px, py);
    });
    ctx.stroke();

    trend.forEach((p, i) => {
      const here = p.day === markDay;
      ctx.beginPath();
      ctx.arc(x(days[i]), y(p.bestMs), here ? 4 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = here ? CSS.best : CSS.cyan;
      ctx.fill();
    });

    ctx.fillStyle = CSS.text3;
    ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText(fmt.dayLabel(trend[0].day).toUpperCase(), padL, h - 2);
    ctx.textAlign = 'right';
    ctx.fillText(fmt.dayLabel(trend[trend.length - 1].day).toUpperCase(), w - padR, h - 2);
  }

  /**
   * A race's place, lap by lap — the Race log's header (review-racelog.js).
   *
   * `series` is `{ laps, rows: [{ label, pos[] }] }`, `pos[n]` the place at
   * the end of lap n and `pos[0]` the grid. One band per row, stacked:
   * overall above class in a multiclass race. Each band is scaled to its own
   * best and worst place, because P3 in a class of eight and P21 in a field
   * of forty drawn on one axis would squash the class line flat against the
   * top. P1 is up, as on every lap chart in the sport, and the axis labels
   * are the two places the band spans, so the scale is never guessed.
   *
   * Returns the bands' geometry (`[{ top, h, lo, hi }]`), for the test.
   */
  function drawPositions(canvas, series) {
    const { ctx, w, h } = surface(canvas);
    const rows = (series && Array.isArray(series.rows) ? series.rows : [])
      .filter((r) => Array.isArray(r.pos) && r.pos.some(isNum));
    const laps = series && isNum(series.laps) ? series.laps : 0;
    if (!rows.length || laps < 1) return [];

    const padL = 54;
    const padR = 10;
    const padB = 12;
    // Room between two bands, so one band's worst place and the next band's
    // best are never read as one pair of labels.
    const GAP = 12;
    const plotW = Math.max(1, w - padL - padR);
    const bandH = (h - padB - GAP * (rows.length - 1)) / rows.length;
    const x = (n) => padL + (n / laps) * plotW;
    const out = [];

    rows.forEach((row, b) => {
      const top = b * (bandH + GAP);
      // The band's name sits above its top rule, not on it.
      const inT = top + 13;
      const inH = Math.max(1, bandH - 18);
      const known = row.pos.filter(isNum);
      const lo = Math.min(...known);
      const hi = Math.max(...known);
      const span = Math.max(1, hi - lo);
      // A race run in one place is a flat line through the middle.
      const y = (p) => (hi === lo ? inT + inH / 2 : inT + ((p - lo) / span) * inH);
      out.push({ top, h: bandH, lo, hi });

      // The two places the band spans: a rule and a label each.
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const p of hi === lo ? [lo] : [lo, hi]) {
        const py = Math.round(y(p)) + 0.5;
        ctx.strokeStyle = CSS.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, py);
        ctx.lineTo(w - padR, py);
        ctx.stroke();
        ctx.fillStyle = CSS.text3;
        ctx.fillText(`P${p}`, padL - 8, py);
      }

      // Which band this is, the way the lap chart names its stints.
      ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = CSS.text3;
      ctx.fillText(String(row.label || '').toUpperCase(), padL + 3, top);

      ctx.strokeStyle = 'rgba(38, 187, 244, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let started = false;
      row.pos.forEach((p, n) => {
        if (!isNum(p)) return;
        if (started) ctx.lineTo(x(n), y(p));
        else { ctx.moveTo(x(n), y(p)); started = true; }
      });
      if (started) ctx.stroke();

      // The grid slot hollow, the finish filled: where it began and ended.
      const first = row.pos.findIndex(isNum);
      let last = row.pos.length - 1;
      while (last > 0 && !isNum(row.pos[last])) last -= 1;
      ctx.beginPath();
      ctx.arc(x(first), y(row.pos[first]), 3, 0, Math.PI * 2);
      ctx.strokeStyle = CSS.text2;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x(last), y(row.pos[last]), 3.5, 0, Math.PI * 2);
      ctx.fillStyle = CSS.cyan;
      ctx.fill();
    });

    // The lap axis, once, under the last band: grid and flag.
    ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
    ctx.fillStyle = CSS.text3;
    ctx.textBaseline = 'bottom';
    ctx.textAlign = 'left';
    ctx.fillText('GRID', padL, h);
    ctx.textAlign = 'right';
    ctx.fillText(`LAP ${laps}`, w - padR, h);
    return out;
  }

  /**
   * A race's place lap by lap, on one axis, with what happened on the way —
   * the Race log tab's progression chart (review-racelog.js builds the input).
   *
   * `series`: `{ laps, rows: [{ id, label, pos[] }], focus, marks, selected }`.
   * `pos[n]` is the place at the end of lap n, 0 the grid. Both rows share the
   * P axis, P1 at the top; the `focus` row is drawn in cyan with its end
   * labelled, the other quiet behind it. Places only change at the line, so
   * the lines are steps, not slopes. `marks` are `{ lap, tone, index }`: an
   * incident sits on the focus line at the lap it happened in, and the one
   * whose `index` is `selected` is filled and ringed.
   *
   * Returns the marks as drawn, `[{ x, y, index }]` in CSS px, for the panel to
   * hit-test a click against.
   */
  function drawRaceProgress(canvas, series) {
    const { ctx, w, h } = surface(canvas);
    const rows = (series && Array.isArray(series.rows) ? series.rows : [])
      .filter((r) => Array.isArray(r.pos) && r.pos.some(isNum));
    const laps = series && isNum(series.laps) ? series.laps : 0;
    if (!rows.length || laps < 1) return [];
    const focus = rows.find((r) => r.id === series.focus) || rows[0];

    const padL = 40;
    const padR = 46;
    const padT = 10;
    const padB = 22;
    const plotW = Math.max(1, w - padL - padR);
    const plotH = Math.max(1, h - padT - padB);

    let lo = Infinity;
    let hi = -Infinity;
    for (const r of rows) for (const p of r.pos) if (isNum(p)) { lo = Math.min(lo, p); hi = Math.max(hi, p); }
    lo = Math.max(1, lo - 1);
    hi += 1;
    const x = (n) => padL + (n / laps) * plotW;
    const y = (p) => padT + ((p - lo) / Math.max(1, hi - lo)) * plotH;

    // Places, on round numbers: P1, then every 1, 2, 5 or 10.
    const span = hi - lo;
    const step = span <= 6 ? 1 : span <= 14 ? 2 : span <= 36 ? 5 : 10;
    ctx.font = '10px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const ticks = new Set([lo]);
    for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) if (p >= lo) ticks.add(p);
    for (const p of ticks) {
      const py = Math.round(y(p)) + 0.5;
      ctx.strokeStyle = CSS.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, py);
      ctx.lineTo(padL + plotW, py);
      ctx.stroke();
      ctx.fillStyle = CSS.text3;
      ctx.fillText(`P${p}`, padL - 8, py);
    }

    // Laps along the bottom, on round numbers too.
    const lapStep = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((s) => laps / s <= 12) || 500;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let n = 0; n <= laps; n += lapStep) {
      ctx.fillText(n === 0 ? 'Grid' : String(n), x(n), padT + plotH + 7);
    }

    // The lap the selected event happened in: a quiet column behind the lines.
    const sel = (series.marks || []).find((m) => m.index === series.selected);
    if (sel && isNum(sel.lap)) {
      const a = x(Math.max(0, sel.lap - 1));
      const b = x(Math.min(laps, Math.max(1, sel.lap)));
      ctx.fillStyle = 'rgba(38, 187, 244, 0.08)';
      ctx.fillRect(a, padT, Math.max(2, b - a), plotH);
    }

    const stepLine = (pos) => {
      ctx.beginPath();
      let prev = null;
      pos.forEach((p, n) => {
        if (!isNum(p)) return;
        if (prev === null) ctx.moveTo(x(n), y(p));
        else {
          ctx.lineTo(x(n), y(prev));
          ctx.lineTo(x(n), y(p));
        }
        prev = p;
      });
      ctx.stroke();
    };
    const lastOf = (pos) => {
      let n = pos.length - 1;
      while (n > 0 && !isNum(pos[n])) n -= 1;
      return n;
    };

    for (const r of rows) {
      if (r === focus) continue;
      ctx.strokeStyle = 'rgba(154, 164, 184, 0.45)';
      ctx.lineWidth = 1.25;
      stepLine(r.pos);
      const n = lastOf(r.pos);
      ctx.fillStyle = CSS.text3;
      ctx.font = '10px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`P${r.pos[n]}`, x(n) + 8, y(r.pos[n]));
    }
    ctx.strokeStyle = CSS.cyan;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    stepLine(focus.pos);
    const end = lastOf(focus.pos);
    ctx.beginPath();
    ctx.arc(x(end), y(focus.pos[end]), 4, 0, Math.PI * 2);
    ctx.fillStyle = CSS.cyan;
    ctx.fill();
    ctx.font = '600 11px "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`P${focus.pos[end]}`, x(end) + 8, y(focus.pos[end]));

    // The incidents, on the focus line in the middle of their lap.
    const TONE = { bad: CSS.bad, warn: CSS.warn, pit: CSS.text2 };
    const out = [];
    const placeAt = (n) => {
      for (let k = Math.min(n, focus.pos.length - 1); k >= 0; k -= 1) if (isNum(focus.pos[k])) return focus.pos[k];
      return null;
    };
    for (const m of series.marks || []) {
      if (!isNum(m.lap) || m.lap < 1 || m.lap > laps) continue;
      const p = placeAt(m.lap - 1);
      if (p === null) continue;
      const px = x(m.lap - 0.5);
      const py = y(p);
      const on = m.index === series.selected;
      const col = TONE[m.tone] || CSS.text2;
      ctx.beginPath();
      ctx.arc(px, py, on ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = on ? col : '#0c111c';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.75;
      ctx.stroke();
      if (on) {
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(244, 246, 251, 0.55)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      out.push({ x: px, y: py, index: m.index });
    }
    return out;
  }

  /* ======================================================================== */
  /*  Phase 2 — one lap, and phase 3 — two                                    */
  /* ======================================================================== */

  /** The window a view is showing, defaulted and sanitised. `[from, to]`, 0..1. */
  function windowOf(o) {
    const win = o && Array.isArray(o.window) ? o.window : null;
    let a = win && isNum(win[0]) ? win[0] : 0;
    let b = win && isNum(win[1]) ? win[1] : 1;
    a = Math.min(1, Math.max(0, a));
    b = Math.min(1, Math.max(0, b));
    // A window narrower than a thousandth of a lap is a couple of samples of
    // road: past that the charts are drawing straight lines between two points
    // and the zoom has stopped adding information.
    if (b - a < 0.001) b = Math.min(1, a + 0.001);
    return [a, b];
  }

  /**
   * The lap's channels, stacked, on ONE canvas.
   *
   * One canvas rather than four, and that is the whole design: the scrub cursor
   * has to cross every band at the same distance, and four canvases means four
   * repaints, four hit tests and four chances for the bands to disagree about
   * where 62% of the lap is. Stacked here, the cursor is one line.
   *
   * `bands` says what to draw; each carries its own scale, so a percentage and
   * a speed are never plotted against the same axis. Returns the geometry the
   * panel needs to place its cursor and read a mouse position back into a lap
   * distance — stated once, by the code that laid it out.
   *
   * Three things arrive through `opts` and change what is drawn:
   *
   *   `window` — the stretch of lap on screen, `[from, to]` as fractions. Every
   *     band shares it, and an AUTO-ranged band re-measures its y axis over the
   *     window alone. That second part is what makes zooming worth doing: a
   *     40 km/h swing through one corner is a flat line on an axis scaled to a
   *     300 km/h straight, and reading a corner is the whole reason to zoom in.
   *   `vs` — a second lap's columns, drawn UNDER the first in a muted violet on
   *     any band that asked for company.
   *   `delta` — the running gap between the two, which is not a channel of
   *     either lap and so arrives as its own `{d, dt}` pair.
   */
  function drawChannels(canvas, trace, bands, opts) {
    const { ctx, w, h } = surface(canvas);
    const d = trace.d || [];
    if (d.length < 2 || !bands.length) return null;

    const o = opts || {};
    const [wFrom, wTo] = windowOf(o);
    const wSpan = wTo - wFrom;
    const padL = 46;
    const padR = 8;
    const padT = 4;
    const padB = 16;
    const gap = 8;
    const x0 = padL;
    const x1 = w - padR;
    const plotW = Math.max(1, x1 - x0);
    const drawable = bands.filter((b) => b.from !== 'delta' || (o.delta && o.delta.d.length > 1));
    if (!drawable.length) return null;
    const total = drawable.reduce((a, b) => a + (b.weight || 1), 0);
    const usable = Math.max(1, h - padT - padB - gap * (drawable.length - 1));

    const px = (dd) => x0 + ((dd - wFrom) / wSpan) * plotW;
    const inWindow = (dd) => dd >= wFrom && dd <= wTo;

    const out = { x0, x1, bands: [], window: [wFrom, wTo] };
    let y = padT;
    // Which channels each band carries, for "Show me" to find the band a mark
    // belongs on. Kept out of `out.bands`, which is the panel's to read.
    const slots = [];

    for (const band of drawable) {
      const src = band.from === 'delta' ? o.delta : trace;
      const dcol = band.from === 'delta' ? o.delta.d : d;
      const bh = (usable * (band.weight || 1)) / total;
      const y0 = y;
      const y1 = y + bh;
      const placed = { y0, y1, label: band.label };
      out.bands.push(placed);
      slots.push({ y0, y1, label: String(band.label), keys: band.series.map((s) => s.key) });

      // Each band sits on its own faint plate, so a glance separates them
      // without a border per band shouting for attention.
      ctx.fillStyle = 'rgba(255,255,255,0.014)';
      ctx.fillRect(x0, y0, plotW, bh);

      // Range: given, or measured from the columns this band draws — and when
      // it is measured, measured over the WINDOW, so a zoomed corner fills the
      // band instead of hugging one line of it.
      let lo = band.min;
      let hi = band.max;
      if (lo === undefined || hi === undefined) {
        let mn = Infinity;
        let mx = -Infinity;
        const reach = (cols, dd) => {
          for (const s of band.series) {
            const col = columnOf(cols, s);
            const scale = seriesScale(s, cols);
            if (scale === null || !Array.isArray(col) || col.length !== dd.length) continue;
            for (let i = 0; i < col.length; i++) {
              if (!inWindow(dd[i])) continue;
              const q = col[i] * scale;
              if (q < mn) mn = q;
              if (q > mx) mx = q;
            }
          }
        };
        reach(src, dcol);
        if (band.compare && o.vs) reach(o.vs, o.vs.d || []);
        if (mn === Infinity) { mn = 0; mx = 1; }
        if (mx - mn < 1e-6) { mn -= 1; mx += 1; }
        if (lo === undefined) lo = band.fromZero ? Math.min(0, mn) : mn - (mx - mn) * 0.08;
        if (hi === undefined) hi = mx + (mx - mn) * 0.08;
        // A channel that swings both ways has to keep zero in the middle, or
        // the rule drawn at zero is not the middle and every glance misreads
        // which way the wheel was turned. `floor` stops a lap round Indy
        // scaling a millimetre of steering correction up into a full lock.
        if (band.symmetric) {
          const span = Math.max(Math.abs(lo), Math.abs(hi), band.floor || 0);
          lo = -span;
          hi = span;
        }
      }
      const py = (v) => y1 - ((Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * bh;

      // A zero rule where zero means something — steering, and the delta.
      if (band.zero && lo < 0 && hi > 0) {
        const zy = Math.round(py(0)) + 0.5;
        ctx.strokeStyle = CSS.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0, zy);
        ctx.lineTo(x1, zy);
        ctx.stroke();
      }

      // Clipped to its own band, because a zoomed window puts most of the lap
      // off both ends of the plot and a stroke that overruns the axis labels
      // reads as a chart that has broken rather than one that is zoomed.
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, y0, plotW, bh);
      ctx.clip();

      // Two staircases on one band agree for most of a lap — same gear at the
      // same corner — and drawn at the same height the top one hides the
      // other entirely, which is why gear once showed one lap only. With a
      // second lap on a band that asks for it, the two are pulled `separate`
      // px apart (yours above, theirs below): a quarter of a gear at most, so
      // the axis still reads, and enough that where you agree both are seen.
      // Only when both laps really draw: one line alone stays where its axis says.
      const drawsAll = (cols, dd) => band.series.every((s) => !s.known || s.known(cols, dd.length));
      const split = band.compare && o.vs && band.separate > 0
        && drawsAll(src, dcol) && drawsAll(o.vs, o.vs.d || []) ? band.separate : 0;

      /** One series of one lap's columns, as a path. */
      const stroke = (cols, dd, s, style) => {
        const col = columnOf(cols, s);
        const scale = seriesScale(s, cols);
        if (scale === null || !Array.isArray(col) || col.length !== dd.length || !dd.length) return;
        if (s.known && !s.known(cols, dd.length)) return;
        const dy = style ? split : -split;
        const path = () => {
          let started = false;
          for (let i = 0; i < col.length; i++) {
            // One sample either side of the window, so the trace enters and
            // leaves the plot instead of starting in mid-air just inside it.
            if (!inWindow(dd[i]) && !(i > 0 && inWindow(dd[i - 1]))
              && !(i + 1 < dd.length && inWindow(dd[i + 1]))) continue;
            const cx = px(dd[i]);
            const cy = py(col[i] * scale) + dy;
            if (!started) { ctx.moveTo(cx, cy); started = true; continue; }
            if (s.step) {
              // Gear is a step, not a slope: the gearbox does not sweep between
              // third and fourth, and a ramp claims a moment that never was.
              ctx.lineTo(cx, py(col[i - 1] * scale) + dy);
            }
            ctx.lineTo(cx, cy);
          }
          return started;
        };
        if (s.fill && !style) {
          ctx.beginPath();
          if (path()) {
            const base = py(Math.max(lo, 0));
            ctx.lineTo(px(Math.min(wTo, dd[dd.length - 1])), base);
            ctx.lineTo(px(Math.max(wFrom, dd[0])), base);
            ctx.closePath();
            ctx.fillStyle = s.fill;
            ctx.fill();
          }
        }
        ctx.beginPath();
        path();
        ctx.strokeStyle = (style && style.color) || s.color;
        ctx.lineWidth = (style && style.width) || s.width || 1.4;
        ctx.setLineDash((style && style.dash) || []);
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.setLineDash([]);
      };

      // The comparison lap goes down FIRST, thin and DASHED: it is the thing
      // being measured against, not the thing being read, and a second trace
      // at equal weight turns every band into a puzzle about which line is
      // yours. Dashed is its one identifying mark; the COLOUR stays the
      // channel's own, paler. One violet for everything the other lap did
      // meant its throttle and its brake were the same line on the same band,
      // which is exactly the pair a driver compares.
      if (band.compare && o.vs) {
        for (const s of band.series) {
          stroke(o.vs, o.vs.d || [], s, { color: s.cmp || CSS.compare, width: 1.2, dash: [4, 3] });
        }
      }

      // The delta is filled to its own zero rather than stroked alone: the area
      // between the trace and zero IS the time, and a driver reads "how much"
      // off a mass far faster than off the height of a line.
      if (band.from === 'delta') {
        deltaFill(ctx, o.delta, px, py, wFrom, wTo, x0, plotW);
      }

      for (const s of band.series) stroke(src, dcol, s);

      ctx.restore();

      // A lap that never recorded this channel SAYS so, in the band, rather
      // than drawing nothing and leaving the driver to wonder whether the
      // other car spent the lap in neutral. Only for bands that name what is
      // missing (`missing`), and only against a series' own `known` test.
      if (band.missing) {
        const lacks = [];
        const absent = (cols, dd) => band.series.some((s) => s.known && !s.known(cols, dd.length));
        if (absent(src, dcol)) lacks.push('mine');
        if (band.compare && o.vs && absent(o.vs, o.vs.d || [])) lacks.push('theirs');
        if (lacks.length) {
          placed.missing = lacks;
          const whose = lacks.length === 2 ? 'either lap' : lacks[0] === 'mine' ? 'this lap' : 'the other lap';
          ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
          ctx.fillStyle = CSS.text3;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(`${band.missing} for ${whose}`, x1 - 6, y0 + 3);
        }
      }

      // Scale: the two ends of the axis, and the band's name.
      ctx.font = '9px "Cascadia Mono", Consolas, monospace';
      ctx.fillStyle = CSS.text3;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillText(band.fmt ? band.fmt(hi) : String(Math.round(hi)), x0 - 6, y0);
      ctx.textBaseline = 'bottom';
      ctx.fillText(band.fmt ? band.fmt(lo) : String(Math.round(lo)), x0 - 6, y1);
      ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = CSS.text2;
      ctx.fillText(String(band.label).toUpperCase(), x0 + 6, y0 + 3);

      y = y1 + gap;
    }

    const top = padT;
    const bottom = y - gap;
    out.top = top;
    out.bottom = bottom;

    // "Show me": the coach's marks as ticks on the channel they are about.
    // Only when asked for — without `opts.marks` not one call changes.
    if (Array.isArray(o.marks)) {
      out.marks = drawChannelMarks(ctx, o.marks, slots, px, inWindow, x0, x1);
    }

    // Sector lines, drawn across every band at once — the reason these share a
    // canvas. S1 starts at the line, so the first mark is the lap's start.
    const marks = sectorMarksOf(o.sectors);
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = CSS.line2;
    ctx.lineWidth = 1;
    for (const m of marks) {
      if (typeof m.d !== 'number' || m.d <= 0 || !inWindow(m.d)) continue;
      const mx = Math.round(px(m.d)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(mx, top);
      ctx.lineTo(mx, bottom);
      ctx.stroke();
    }

    // Micro-sector edges, faintly, so the chips under the charts and the road
    // above them are visibly the same divisions.
    if (Array.isArray(o.micro) && o.micro.length) {
      ctx.strokeStyle = 'rgba(102,112,138,0.22)';
      for (const seg of o.micro) {
        if (!inWindow(seg.from) || seg.from <= 0) continue;
        const mx = Math.round(px(seg.from)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(mx, top);
        ctx.lineTo(mx, bottom);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);

    ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
    ctx.fillStyle = CSS.text3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    for (const m of marks) {
      if (typeof m.d !== 'number' || m.d < 0 || !inWindow(m.d)) continue;
      ctx.fillText(m.name, px(m.d) + 4, h - 3);
    }

    // The x axis is lap distance, and a driver thinks in metres round a lap.
    // Zoomed in, both ends are named: "0 m … 5497 m" is a lap, "1840 m …
    // 2310 m" is the stretch of road actually on screen.
    if (o.lengthM > 0) {
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(wTo * o.lengthM)} m`, x1, h - 3);
      if (wFrom > 0) {
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.round(wFrom * o.lengthM)} m`, x0 + 22, h - 3);
      }
    }

    // The stretch being dragged out, under the cursor and over everything
    // else: it is a gesture in progress, so it has to be visible on top of the
    // traces it is being drawn across, and gone the moment the mouse comes up.
    if (Array.isArray(o.select) && o.select.length === 2) {
      const a = Math.max(wFrom, Math.min(o.select[0], o.select[1]));
      const b = Math.min(wTo, Math.max(o.select[0], o.select[1]));
      if (b > a) {
        ctx.fillStyle = 'rgba(38,187,244,0.13)';
        ctx.fillRect(px(a), top, px(b) - px(a), bottom - top);
        ctx.strokeStyle = 'rgba(38,187,244,0.55)';
        ctx.lineWidth = 1;
        for (const edge of [a, b]) {
          const ex = Math.round(px(edge)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(ex, top);
          ctx.lineTo(ex, bottom);
          ctx.stroke();
        }
      }
    }

    // The cursor, last, over everything.
    if (typeof o.cursorD === 'number' && o.cursorD >= 0 && inWindow(o.cursorD)) {
      const cx = Math.round(px(o.cursorD)) + 0.5;
      ctx.strokeStyle = 'rgba(244,246,251,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, top);
      ctx.lineTo(cx, bottom);
      ctx.stroke();
    }

    return out;
  }

  /**
   * The delta band's mass: green where the lap was up, red where it was down.
   *
   * Filled per run rather than as one path, because the sign changes several
   * times a lap and one path can only have one fill. A run ends where the trace
   * crosses zero, and the crossing point is interpolated so the two colours
   * meet exactly on the rule rather than a sample either side of it.
   */
  function deltaFill(ctx, delta, px, py, wFrom, wTo, x0, plotW) {
    const { d, dt } = delta;
    const zero = py(0);
    let i = 0;
    while (i < d.length - 1) {
      const sign = dt[i] >= 0 ? 1 : -1;
      let j = i + 1;
      while (j < d.length && (dt[j] >= 0 ? 1 : -1) === sign) j++;
      // Losing time is red and gaining is green, which is the one colour
      // convention every driver already reads without being told.
      ctx.fillStyle = sign > 0 ? 'rgba(255,84,112,0.24)' : 'rgba(53,208,127,0.24)';
      ctx.beginPath();
      ctx.moveTo(px(d[i]), zero);
      for (let k = i; k < Math.min(j + 1, d.length); k++) ctx.lineTo(px(d[k]), py(dt[k]));
      ctx.lineTo(px(d[Math.min(j, d.length - 1)]), zero);
      ctx.closePath();
      ctx.fill();
      i = j;
    }
  }

  /* ------------------------------------------------------------------------ */
  /*  The circuit, in plan                                                    */
  /* ------------------------------------------------------------------------ */

  /**
   * Straight down, and flat.
   *
   * This map used to be the in-car overlay's ribbon: rotated, tilted to 0.55,
   * lifted by its own elevation and hung on a curtain down to a ground plane.
   * That is a good map to glance at and a bad one to measure with, and this
   * screen measures. Two things broke:
   *
   *   - **A tilt is a lie about distance.** Squashing the depth axis to 55%
   *     makes a metre across the screen and a metre up it different lengths,
   *     so two lines a metre apart are drawn a metre apart where the road runs
   *     left-to-right and half that where it runs away from you. Telling those
   *     two lines apart is the entire job of this view.
   *   - **Zoomed in, the solid WAS the view.** A corner at 9x filled the box
   *     with road, and both driven lines rode along its top edge.
   *
   * So: drawn from directly above, to scale, both axes equal. The elevation
   * the lift used to carry is still on the screen — it shades the surface,
   * pale for the high ground and dark for the low, the way a relief map has
   * always said it — and it costs the lines nothing, because it is under them.
   *
   * The other half of the change is the framing. Zoom is no longer a number
   * the road is multiplied by; the window's own stretch of road is measured
   * and the box is fitted to IT. Click a hairpin and you get that hairpin,
   * filling the panel, at whatever scale that takes.
   */

  /** Air kept inside the box, in px. */
  const MAP_PAD = 14;
  /** Roughly how many segments the whole circuit is drawn with. */
  const TARGET_SEGMENTS = 320;
  /**
   * The narrowest the road is ever drawn, in px.
   *
   * Wide enough that the surface still has a shade to it either side of a
   * driven line — at whole-lap scale a real 12 m road is under a pixel, and a
   * road the same width as the line on it is not a road, it is the line.
   */
  const MIN_ROAD_PX = 10;
  /**
   * How much of the framed stretch's own size is left around it as air —
   * ZOOMED only. Whole, the circuit is its own subject and the padding round
   * the box is enough; a margin on top of that leaves a third of the panel
   * empty round a map already too small to read.
   */
  const FRAME_MARGIN = 0.14;
  const FRAME_MARGIN_WHOLE = 0.015;
  /** The road surface: low ground, high ground, and ground not worth shading. */
  const ROAD_LOW = [32, 38, 51];
  const ROAD_HIGH = [104, 118, 145];
  const ROAD_FLAT = [60, 69, 89];
  /** Its edges — the thing a driven line is actually read against. */
  const ROAD_EDGE = 'rgba(196,210,236,0.42)';
  /** Nice round distances for the scale bar. */
  const NICE_M = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /**
   * The angle that lays the circuit's longest axis across the box — the
   * principal axis of the point cloud, which is the closed-form answer to
   * "which way round wastes least of the panel".
   *
   * Taken from the WHOLE circuit even when the view is framed on one corner,
   * so zooming in never rotates the map under the reader: the shape they
   * learned at a glance is the shape they are looking closely at.
   */
  function principalAngle(points) {
    const n = points.length;
    let mx = 0;
    let mz = 0;
    for (const p of points) { mx += p[0]; mz += p[1]; }
    mx /= n;
    mz /= n;
    let sxx = 0;
    let szz = 0;
    let sxz = 0;
    for (const p of points) {
      const dx = p[0] - mx;
      const dz = p[1] - mz;
      sxx += dx * dx;
      szz += dz * dz;
      sxz += dx * dz;
    }
    return 0.5 * Math.atan2(2 * sxz, sxx - szz);
  }

  // World plan -> view space. The minus on `v` is the map's handedness: the
  // sim's Z runs one way and canvas Y runs down the screen, so feeding z
  // straight into screen Y draws every circuit as its own mirror image and
  // left-handers become right-handers.
  const viewU = (x, z, ca, sa) => x * ca - z * sa;
  const viewV = (x, z, ca, sa) => -(x * sa + z * ca);

  /**
   * Build the circuit in plan: both road edges in screen space, framed on the
   * stretch of lap the window asks for.
   *
   * Whole-lap and zoomed differ in two places and nowhere else — how much of
   * the path is kept, and which bounding box the fit is taken from. Everything
   * downstream of here is the same code looking at the same solid.
   */
  function buildPlan(map, w, h, wFrom, wTo) {
    const all = map && Array.isArray(map.points) ? map.points : [];
    if (all.length < 8) return null;
    const from01 = clamp(isNum(wFrom) ? wFrom : 0, 0, 1);
    const to01 = clamp(isNum(wTo) ? wTo : 1, 0, 1);
    const whole = to01 - from01 >= 0.999;

    // Whole, a few hundred segments is plenty and more is wasted fills.
    // Zoomed, every dropped station is a flat spot on a curve that the reader
    // is looking at from six metres away, so the path is kept entire.
    const step = whole ? Math.max(1, Math.floor(all.length / TARGET_SEGMENTS)) : 1;
    const pts = [];
    for (let i = 0; i < all.length; i += step) pts.push(all[i]);
    const n = pts.length;
    if (n < 8) return null;

    const ang = -principalAngle(all);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    let minEl = Infinity;
    let maxEl = -Infinity;
    for (const p of all) {
      const e = isNum(p[2]) ? p[2] : 0;
      if (e < minEl) minEl = e;
      if (e > maxEl) maxEl = e;
    }
    const rise = maxEl - minEl;

    // The road's two edges, `half` metres either side of the path.
    const half = Math.max(map.halfWidthM > 0 ? map.halfWidthM : 6, 4);
    const rails = new Array(n);
    let fullMinX = Infinity;
    let fullMaxX = -Infinity;
    let fullMinY = Infinity;
    let fullMaxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const a = pts[(i - 1 + n) % n];
      const b = pts[(i + 1) % n];
      const tx = b[0] - a[0];
      const tz = b[1] - a[1];
      const len = Math.hypot(tx, tz) || 1;
      const nx = (tz / len) * half;
      const nz = (-tx / len) * half;
      const r = {
        lu: viewU(p[0] + nx, p[1] + nz, ca, sa),
        lv: viewV(p[0] + nx, p[1] + nz, ca, sa),
        ru: viewU(p[0] - nx, p[1] - nz, ca, sa),
        rv: viewV(p[0] - nx, p[1] - nz, ca, sa),
        e: isNum(p[2]) ? p[2] : minEl,
      };
      rails[i] = r;
      fullMinX = Math.min(fullMinX, r.lu, r.ru);
      fullMaxX = Math.max(fullMaxX, r.lu, r.ru);
      fullMinY = Math.min(fullMinY, r.lv, r.rv);
      fullMaxY = Math.max(fullMaxY, r.lv, r.rv);
    }

    /** Fit a view-space box into the canvas, and say how many px a metre is. */
    const fit = (x0, x1, y0, y1, margin) => {
      const mx = (x1 - x0) * margin;
      const my = (y1 - y0) * margin;
      const boxW = Math.max(1, x1 - x0 + mx * 2);
      const boxH = Math.max(1, y1 - y0 + my * 2);
      return Math.min((w - MAP_PAD * 2) / boxW, (h - MAP_PAD * 2) / boxH);
    };
    const wholeScale = fit(fullMinX, fullMaxX, fullMinY, fullMaxY, FRAME_MARGIN_WHOLE);

    // Zoomed, the fit comes from the stations INSIDE the window — which is
    // what makes clicking a corner arrive at that corner, rather than at a
    // larger picture of the whole circuit with the corner somewhere in it.
    let minX = fullMinX;
    let maxX = fullMaxX;
    let minY = fullMinY;
    let maxY = fullMaxY;
    if (!whole) {
      minX = Infinity; maxX = -Infinity; minY = Infinity; maxY = -Infinity;
      const lo = Math.floor(from01 * n);
      const hi = Math.ceil(to01 * n);
      for (let i = lo; i <= hi; i++) {
        const r = rails[((i % n) + n) % n];
        minX = Math.min(minX, r.lu, r.ru);
        maxX = Math.max(maxX, r.lu, r.ru);
        minY = Math.min(minY, r.lv, r.rv);
        maxY = Math.max(maxY, r.lv, r.rv);
      }
    }
    const scale = whole ? wholeScale : fit(minX, maxX, minY, maxY, FRAME_MARGIN);
    const offX = w / 2 - ((minX + maxX) / 2) * scale;
    const offY = h / 2 - ((minY + maxY) / 2) * scale;

    const screen = new Array(n);
    for (let i = 0; i < n; i++) {
      const r = rails[i];
      screen[i] = {
        lx: r.lu * scale + offX, ly: r.lv * scale + offY,
        rx: r.ru * scale + offX, ry: r.rv * scale + offY,
        e: r.e,
        // Higher ground sorts as nearer. Looking straight down, that is simply
        // true, and it is what puts a bridge over the road it crosses.
        depth: r.e,
      };
    }

    // How wide the road actually lands. A whole circuit in a 380 px box runs
    // at a fraction of a pixel per metre, where a real 12 m road is a hairline
    // — every printed circuit map exaggerates the road for the same reason.
    // Zoomed in, where the width is being read against a driven line, the
    // scale is already large and this does nothing at all.
    let roadPx = 0;
    for (const sc of screen) roadPx += Math.hypot(sc.lx - sc.rx, sc.ly - sc.ry);
    roadPx /= n;
    const widen = roadPx < MIN_ROAD_PX ? MIN_ROAD_PX / Math.max(0.2, roadPx) : 1;
    if (widen > 1) {
      for (const sc of screen) {
        const mx = (sc.lx + sc.rx) / 2;
        const my = (sc.ly + sc.ry) / 2;
        sc.lx = mx + (sc.lx - mx) * widen;
        sc.ly = my + (sc.ly - my) * widen;
        sc.rx = mx + (sc.rx - mx) * widen;
        sc.ry = my + (sc.ry - my) * widen;
      }
      roadPx *= widen;
    }

    return {
      screen, n, scale, wholeScale, offX, offY, ca, sa,
      zoom: wholeScale > 0 ? scale / wholeScale : 1,
      minEl, maxEl, rise, points: all,
      /** Half the road, in px — how near a click has to land to count. */
      hitPx: Math.max(30, roadPx * 0.75),
      /** World position -> canvas position, through the same transform. */
      project(x, zz) {
        return {
          x: viewU(x, zz, ca, sa) * scale + offX,
          y: viewV(x, zz, ca, sa) * scale + offY,
        };
      },
    };
  }

  /** The road's colour at a station: pale for high ground, dark for low. */
  function roadShade(g, e) {
    if (!(g.rise > 0.5)) {
      return `rgb(${ROAD_FLAT[0]},${ROAD_FLAT[1]},${ROAD_FLAT[2]})`;
    }
    const k = clamp((e - g.minEl) / g.rise, 0, 1);
    const c = (i) => Math.round(ROAD_LOW[i] + (ROAD_HIGH[i] - ROAD_LOW[i]) * k);
    return `rgb(${c(0)},${c(1)},${c(2)})`;
  }

  /** One quad, filled — and stroked in its own colour to close the seam. */
  function quad(ctx, ax, ay, bx, by, cx, cy, dx, dy, style) {
    ctx.fillStyle = style;
    ctx.strokeStyle = style;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.lineTo(cx, cy);
    ctx.lineTo(dx, dy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /**
   * Paint the road: one quad per segment, shaded by the ground it runs over,
   * then both edges drawn round the outside.
   *
   * Low ground first, so where a circuit crosses itself the bridge is laid
   * over the road beneath it. The edges go on afterwards in one pass, because
   * they are what a driven line is measured against and a line broken into
   * three hundred segments reads as texture rather than as a kerb.
   */
  function paintPlan(ctx, g) {
    const s = g.screen;
    const n = g.n;
    const order = new Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    if (g.rise > 0.5) order.sort((a, b) => s[a].e - s[b].e);

    for (let k = 0; k < n; k++) {
      const i = order[k];
      const j = (i + 1) % n;
      const a = s[i];
      const b = s[j];
      quad(ctx, a.lx, a.ly, b.lx, b.ly, b.rx, b.ry, a.rx, a.ry,
        roadShade(g, (a.e + b.e) / 2));
    }

    ctx.strokeStyle = ROAD_EDGE;
    ctx.lineWidth = 1;
    for (const side of ['l', 'r']) {
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const sc = s[i % n];
        const x = side === 'l' ? sc.lx : sc.rx;
        const y = side === 'l' ? sc.ly : sc.ry;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  /**
   * The last road painted, kept as a bitmap.
   *
   * The surface is a few hundred fills and the scrub cursor repaints this
   * canvas on every mouse move. Rendering it once and blitting it after is the
   * same trick the in-car map plays for the same reason, and it is what makes
   * moving across the charts feel like moving a cursor rather than re-drawing
   * a circuit. One entry, because only one map is ever on screen.
   *
   * The key includes the window, so zooming rebuilds and scrubbing does not.
   */
  let planCache = null;

  function planFor(map, w, h, wFrom, wTo) {
    const key = `${w}x${h}|${wFrom.toFixed(4)}|${wTo.toFixed(4)}`;
    // Identity as well as the key: two circuits can agree on every field in a
    // key and still be different shapes, and the renderer holds one map object
    // for as long as it is looking at one circuit — so this is both cheaper
    // and stricter than hashing the points would be.
    if (planCache && planCache.map === map && planCache.key === key) return planCache;

    const g = buildPlan(map, w, h, wFrom, wTo);
    if (!g) return null;
    // The whole-lap fit is kept alongside the framed one: it is what the
    // locator inset is drawn from, and rebuilding it per repaint would be the
    // whole projection run twice for a thumbnail.
    const probe = g.zoom > 1.02 ? buildPlan(map, w, h, 0, 1) : g;

    let bitmap = null;
    // Guarded because this module is require()d by its test in plain Node,
    // where there is no document to make a canvas with — there it paints
    // straight onto the canvas it was handed, which is what the test watches.
    if (typeof document !== 'undefined' && document.createElement) {
      const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
      const off = document.createElement('canvas');
      off.width = Math.max(1, Math.round(w * dpr));
      off.height = Math.max(1, Math.round(h * dpr));
      const ox = off.getContext('2d');
      if (ox) {
        ox.setTransform(dpr, 0, 0, dpr, 0, 0);
        ox.lineJoin = 'round';
        ox.lineCap = 'round';
        paintPlan(ox, g);
        bitmap = off;
      }
    }
    planCache = { key, map, g, bitmap, probe, zoom: g.zoom, w, h, wide: null };
    return planCache;
  }

  /**
   * Hold the plan still while the map is being dragged.
   *
   * A pan used to move the WINDOW: every mouse move fitted a new stretch of
   * road to the canvas, which meant the whole projection twice, the road
   * re-rendered, and — worse than the cost — a picture that rescaled and
   * re-centred under the hand thirty times a second. Grabbing a map and
   * having it swim is the "clunky" Carl reported.
   *
   * So a drag holds the plan it started with and TRANSLATES it. The road
   * under the pointer stays under the pointer, because it is the same
   * projection moved by the same pixels. The window still follows along for
   * the charts; the map re-fits once, on release.
   *
   * The held plan gets its own road bitmap with a wide margin around the
   * canvas: the cached one is exactly canvas-sized, so sliding it would
   * bring blank space in at the leading edge instead of the road that is
   * really there.
   */
  const PAN_MARGIN = 0.6;
  let heldPlan = null;

  function wideRoad(plan) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const padX = Math.round(plan.w * PAN_MARGIN);
    const padY = Math.round(plan.h * PAN_MARGIN);
    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const off = document.createElement('canvas');
    const cw = plan.w + padX * 2;
    const ch = plan.h + padY * 2;
    off.width = Math.max(1, Math.round(cw * dpr));
    off.height = Math.max(1, Math.round(ch * dpr));
    const ox = off.getContext('2d');
    if (!ox) return null;
    ox.setTransform(dpr, 0, 0, dpr, 0, 0);
    ox.translate(padX, padY);
    ox.lineJoin = 'round';
    ox.lineCap = 'round';
    paintPlan(ox, plan.g);
    return { canvas: off, padX, padY, w: cw, h: ch };
  }

  function holdPlan(on) {
    if (!on || !planCache) {
      heldPlan = null;
      return false;
    }
    heldPlan = planCache;
    if (!heldPlan.wide) heldPlan.wide = wideRoad(heldPlan);
    return true;
  }

  /**
   * The lap fraction nearest a point on the plan — no hit radius, no jumping.
   *
   * {@link distanceAtPoint} answers "did they click the road", so it gives up
   * when the pointer is not on it. A pan asks a different question: whatever
   * is in the middle of the canvas now, which stretch of road is that? It
   * always has an answer, and `hint` keeps it from teleporting to the far
   * side of the circuit when a hairpin brings two straights close together.
   */
  function stationNear(geom, x, y, hint) {
    if (!geom || !geom.screen) return null;
    const n = geom.n;
    let lo = 0;
    let hi = n - 1;
    const near = isNum(hint);
    if (near) {
      const c = Math.round(hint * n);
      const r = Math.max(8, Math.round(n * 0.2));
      lo = c - r;
      hi = c + r;
    }
    let best = null;
    for (let k = lo; k <= hi; k++) {
      const i = near ? ((k % n) + n) % n : k;
      const sc = geom.screen[i];
      const mx = (sc.lx + sc.rx) / 2;
      const my = (sc.ly + sc.ry) / 2;
      const dist = Math.hypot(mx - x, my - y);
      if (!best || dist < best.dist) best = { dist, i };
    }
    return best ? best.i / n : null;
  }

  /**
   * How far is that, then.
   *
   * A plan view has a scale, so it can say so — and once it does, "the two
   * lines are a car's width apart here" stops being a guess. It is the one
   * thing the raised map could never carry, because nothing on it was to a
   * single scale.
   */
  function drawScaleBar(ctx, g, w, h) {
    const metres = (w * 0.22) / g.scale;
    let pick = null;
    for (const m of NICE_M) { if (m >= metres) { pick = m; break; } }
    if (pick === null) return;
    const px = pick * g.scale;
    if (!(px > 16) || px > w * 0.55) return;
    const x = MAP_PAD;
    const y = h - MAP_PAD;
    ctx.save();
    ctx.strokeStyle = 'rgba(154,164,184,0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x, y);
    ctx.lineTo(x + px, y);
    ctx.lineTo(x + px, y - 4);
    ctx.stroke();
    ctx.fillStyle = CSS.text3;
    ctx.font = '10px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${pick} m`, x, y - 6);
    ctx.restore();
  }

  /** The sample of a trace nearest a lap distance, or -1. */
  function sampleAtDistance(tr, dd) {
    if (!tr || !Array.isArray(tr.d) || tr.d.length < 2) return -1;
    let lo = 0;
    let hi = tr.d.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tr.d[mid] < dd) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(tr.d[lo - 1] - dd) < Math.abs(tr.d[lo] - dd)) return lo - 1;
    return lo;
  }

  /* ------------------------------------------------------------------------ */
  /*  Braking points                                                          */
  /*                                                                          */
  /*  2026-09-14, Carl: "so and so's braking five metres before me". The      */
  /*  trace has brake pressure and (v2) a position per sample, index-aligned, */
  /*  so where a driver first touched the brake for a corner is a point on    */
  /*  the road, and the gap between two drivers' points is a distance.        */
  /* ------------------------------------------------------------------------ */

  /** Brake pressure at or above this is "on"; below the other, "off". */
  const BRAKE_ON = 0.12;
  const BRAKE_OFF = 0.05;
  /**
   * How far the brake must have been off before a press counts as a NEW
   * braking zone. A stab mid-corner, a double-dab into a chicane — those are
   * the same zone, and a tick for each would litter the road.
   */
  const ZONE_GAP_M = 60;

  /**
   * Where each braking zone begins on a lap: lap distance (0..1, interpolated
   * between the two straddling samples so it is not quantised to the trace's
   * spacing), the index it happened at, and the position on the road when
   * the lap carries one. Empty for a trace without a brake channel.
   */
  function brakePoints(tr, lengthM) {
    const out = [];
    if (!tr || !Array.isArray(tr.d) || !Array.isArray(tr.brake)) return out;
    const n = Math.min(tr.d.length, tr.brake.length);
    if (n < 3) return out;
    const L = lengthM > 0 ? lengthM : 1;
    const placed = Array.isArray(tr.x) && Array.isArray(tr.z) && tr.x.length === tr.d.length;
    let offSinceD = -Infinity; // lap distance at which the brake last went off
    let on = (tr.brake[0] || 0) >= BRAKE_ON;
    if (!on) offSinceD = tr.d[0];
    for (let i = 1; i < n; i++) {
      const b = tr.brake[i] || 0;
      if (!on && b >= BRAKE_ON) {
        on = true;
        if ((tr.d[i] - offSinceD) * L >= ZONE_GAP_M) {
          // Interpolate the crossing between i-1 and i.
          const b0 = tr.brake[i - 1] || 0;
          const f = b > b0 ? Math.min(1, Math.max(0, (BRAKE_ON - b0) / (b - b0))) : 1;
          const d = tr.d[i - 1] + (tr.d[i] - tr.d[i - 1]) * f;
          const pt = { d, i, x: null, z: null };
          if (placed) {
            pt.x = tr.x[i - 1] + (tr.x[i] - tr.x[i - 1]) * f;
            pt.z = tr.z[i - 1] + (tr.z[i] - tr.z[i - 1]) * f;
          }
          out.push(pt);
        }
      } else if (on && b < BRAKE_OFF) {
        on = false;
        offSinceD = tr.d[i];
      }
    }
    return out;
  }

  /**
   * Pair the braking zones of two laps by road, and say who braked later.
   *
   * Each of the studied lap's zones is matched to the comparison lap's
   * nearest zone within a window of road; a zone with no partner (one driver
   * lifted where the other braked) is kept with `theirs` null, because "you
   * braked here and they did not" is itself worth seeing. `laterM` is
   * positive when the studied lap braked LATER — deeper into the corner —
   * which is the figure a driver wants to read, in metres.
   */
  function brakePointPairs(a, b, lengthM, windowM = 120) {
    const L = lengthM > 0 ? lengthM : 1;
    const mine = brakePoints(a, lengthM);
    const theirs = brakePoints(b, lengthM);
    const used = new Set();
    return mine.map((m) => {
      let best = null;
      let bestGap = Infinity;
      for (let k = 0; k < theirs.length; k++) {
        if (used.has(k)) continue;
        const gap = Math.abs(theirs[k].d - m.d) * L;
        if (gap < bestGap) { bestGap = gap; best = k; }
      }
      if (best !== null && bestGap <= windowM) {
        used.add(best);
        const t = theirs[best];
        return { mine: m, theirs: t, laterM: (m.d - t.d) * L };
      }
      return { mine: m, theirs: null, laterM: null };
    });
  }

  /** A car on the map: a filled disc with a ring, so it reads on any surface. */
  function marker(ctx, x, y, colour, r, ring) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, ring, 0, Math.PI * 2);
    ctx.stroke();
  }

  /**
   * The circuit, with the lap on it.
   *
   * The road is drawn in plan and to scale — see {@link buildPlan} — and the
   * two driven lines go on top of it in the colours the charts already use:
   * cyan for the lap being studied, violet for the one it is being compared
   * with. Both solid. The charts dash the reference because a dashed line
   * reads as "underneath"; on a map a dash breaks the SHAPE of a line, which
   * here is the whole information.
   *
   * A v1 trace has no line. The cursor is then placed on the CENTRELINE at the
   * right distance, which is true and useful ("this is the corner you are
   * looking at") — the same fallback the pit wall's map has always used for a
   * car it has no position for. What is never done is inventing a line from
   * the centreline and showing it as the driver's.
   *
   * `opts.window` frames: the box is fitted to the stretch of road the window
   * names, so clicking a corner takes the map to that corner.
   */
  function drawLapMap(canvas, map, trace, opts) {
    const { ctx, w, h } = surface(canvas);
    const pts = map && Array.isArray(map.points) ? map.points : [];
    if (pts.length < 8) return null;
    const o = opts || {};
    const [wFrom, wTo] = windowOf(o);

    // A drag holds the plan it started with (see {@link holdPlan}) and slides
    // it; everything below is drawn through that one translation.
    const held = heldPlan && heldPlan.map === map && heldPlan.w === w && heldPlan.h === h
      ? heldPlan
      : null;
    const cached = held || planFor(map, w, h, wFrom, wTo);
    if (!cached) return null;
    const g = cached.g;
    const panX = held && o.pan && isNum(o.pan.dx) ? o.pan.dx : 0;
    const panY = held && o.pan && isNum(o.pan.dy) ? o.pan.dy : 0;

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // With two laps on it the road is the backdrop and the lines are the
    // subject, so it steps back. On its own the road IS the picture (a lap
    // with no line has only the road to place its marker on) and stays full.
    const comparing = !!(o.vs && Array.isArray(o.vs.x) && Array.isArray(trace.x));
    ctx.save();
    if (panX || panY) ctx.translate(panX, panY);
    // The wide bitmap has the road the pan is about to reveal on it; past the
    // margin it runs out and the road is painted live for that frame, which is
    // slower and still correct.
    const wide = cached.wide;
    const inMargin = wide && Math.abs(panX) <= wide.padX && Math.abs(panY) <= wide.padY;
    ctx.globalAlpha = comparing ? 0.62 : 1;
    if (inMargin) ctx.drawImage(wide.canvas, -wide.padX, -wide.padY, wide.w, wide.h);
    else if (cached.bitmap && !panX && !panY) ctx.drawImage(cached.bitmap, 0, 0, w, h);
    else paintPlan(ctx, g);
    ctx.globalAlpha = 1;

    // Sector lines, as bars across the road at the right distance.
    for (const dd of sectorMarksOf(o.sectors).map((m) => m.d)) {
      if (typeof dd !== 'number' || dd < 0) continue;
      const i = Math.min(g.n - 1, Math.max(0, Math.round(dd * g.n)));
      const sc = g.screen[i];
      ctx.strokeStyle = dd === 0 ? '#e2e8f0' : 'rgba(226,232,240,0.5)';
      ctx.lineWidth = dd === 0 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(sc.lx, sc.ly);
      ctx.lineTo(sc.rx, sc.ry);
      ctx.stroke();
    }

    // Wider lines the closer the look. Whole, they are threads laid on a
    // circuit and the road has to stay visible under them; zoomed, they are
    // the two things on the screen and everything else is context.
    //
    // 2026-09-14: heavier, and with a dark halo under each line. Carl's read
    // of the first cockpit build was that the line was too narrow to follow —
    // and it was the ink, not the geometry: a 1.4 px thread with no outline on
    // a road shaded in mid-greys. The halo is the cartographer's fix (a road
    // on any printed map has one) and it is what lets a line read on a pale
    // stretch of road as well as a dark one. The road keeps its true width;
    // where the line sits inside it is the information.
    const lineW = clamp(1.8 + g.zoom * 0.45, 2.2, 4.6);
    const HALO = 'rgba(6, 10, 18, 0.85)';

    // Which lap was actually QUICKER decides the colours, not which one you
    // happen to be studying. Cyan against violet is two cool colours a few
    // pixels apart on a road the width of both of them, and at whole-lap scale
    // they read as one thick line — the exact failure this map was rebuilt to
    // fix, arrived at from the other direction. Green and red are the app's
    // own language for gained and lost, they are already what the delta band
    // and the micro-sector chips say, and they are two colours nobody has to
    // hold side by side to tell apart.
    //
    // With no comparison, or with two laps that set the same time, there is no
    // faster and no slower — so the studied lap keeps its cyan and says
    // nothing it cannot back up.
    const faster = o.faster === 'mine' || o.faster === 'theirs' ? o.faster : null;
    const mineStyle = faster === 'mine' ? CSS.ok : faster === 'theirs' ? CSS.bad : CSS.cyan;
    const vsStyle = faster === 'mine' ? CSS.bad : faster === 'theirs' ? CSS.ok : CSS.compare;

    // Two ways to colour a line. PACE (the default): one colour per lap, the
    // quicker green and the slower red. INPUTS: the colour follows the pedals
    // along the road — red where the brake is on, deepening with pressure,
    // green on the throttle, grey coasting — and the HALO carries whose line
    // it is, cyan under yours and violet under theirs, because red and green
    // now mean something else.
    const inputs = o.mode === 'inputs';
    const haloOf = (isMine) => (inputs ? (isMine ? CSS.cyan : CSS.compare) : HALO);

    /** The pedal colour at a sample. */
    // Solid colours, in three steps of pressure. Translucent fills washed out
    // against the pale high ground and let the identity halo take over; a
    // driver reading "where did I brake" needs the red to be red.
    const inputStyle = (tr, i) => {
      const b = Array.isArray(tr.brake) ? tr.brake[i] || 0 : 0;
      const t = Array.isArray(tr.throttle) ? tr.throttle[i] || 0 : 0;
      if (b >= BRAKE_OFF) return b >= 0.6 ? '#ff5470' : b >= 0.25 ? '#d8405c' : '#a3324a';
      if (t >= 0.1) return t >= 0.85 ? '#35d07f' : t >= 0.45 ? '#28a063' : '#1f7a4d';
      return '#6b7690';
    };

    /** Has this lap a driven line to draw at all? */
    const hasLine = (tr) =>
      !!tr && Array.isArray(tr.x) && Array.isArray(tr.z)
      && tr.x.length >= 2 && tr.x.length === tr.z.length;

    /** Projected once, and shared by all three passes over the line. */
    const screenOf = (tr) => {
      const out = new Array(tr.x.length);
      for (let i = 0; i < tr.x.length; i++) out[i] = g.project(tr.x[i], tr.z[i]);
      return out;
    };

    /**
     * Whether the two lines can be told apart by looking at them.
     *
     * Whole-lap, a metre of road is a third of a pixel: two lines a car's
     * width apart ARE the same line on the screen. Giving each of them its
     * own cyan or violet edge there painted the braid Carl photographed —
     * two outlines and two sets of pedal colours fighting inside nine pixels
     * of road, and no colour readable. So whole-lap both lines take one dark
     * casing and the pedal colours are the only thing said; the identity edge
     * arrives with the zoom, at the point where the lines are genuinely two.
     */
    // Either line can be switched off from the map's tick boxes. A hidden
    // lap keeps everything it says in the charts, the readout and the braking
    // strip — it is only taken off the picture, which is the quickest way
    // there is to read one line where two of them run together.
    const show = o.show || null;
    const showMine = !show || show.mine !== false;
    const showVs = !show || show.vs !== false;
    const twoLines = hasLine(trace) && showMine && hasLine(o.vs) && showVs;
    const identity = inputs && (!twoLines || g.zoom >= 2);

    /**
     * Three ways to weight the two lines, up as a switcher for Carl to
     * choose between on a real lap (2026-09-14). Two of the three come out
     * once he has.
     *
     *   D — both lines finer, each with a thread of its identity colour down
     *       the middle. His pick from the mockup: "the fact the lines are
     *       thinner seems to work".
     *   E — yours full width, theirs thin and drawn ON TOP of it. The only
     *       arrangement that survives two laps a half-metre apart: underneath,
     *       a wider line covers a thinner one whatever colour its middle is.
     *   F — E, with a violet hairline inside theirs as well.
     *
     * Inputs only. In pace mode the line's colour already IS the identity and
     * the draw order carries the pace, so nothing here applies.
     */
    const STYLES = {
      d: {
        over: false,
        mine: (b) => ({ w: b * 0.85, core: Math.max(0.8, b * 0.26) }),
        theirs: (b) => ({ w: b * 0.6, core: Math.max(0.7, b * 0.22) }),
      },
      e: {
        over: true,
        mine: (b) => ({ w: b * 1.05, core: 0 }),
        theirs: (b) => ({ w: b * 0.55, core: 0 }),
      },
      f: {
        over: true,
        mine: (b) => ({ w: b * 1.05, core: 0 }),
        theirs: (b) => ({ w: b * 0.62, core: Math.max(0.7, b * 0.24) }),
      },
    };
    const style = STYLES[o.lines] || STYLES.d;

    /** The whole path, as one subpath. */
    const path = (pts) => {
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    };

    /**
     * The pedal colour per sample, with the confetti taken out.
     *
     * The trace samples about every five metres, which whole-lap is a pixel
     * and a half: a pedal that flickers for three samples paints three specks
     * nobody can read, and a lap of them is the speckled rope. A run shorter
     * than MIN_RUN_PX on the screen is absorbed into the run before it, so
     * what is left is zones — braking here, back on it there. Zoomed in a run
     * is dozens of pixels long and nothing is merged at all.
     */
    const MIN_RUN_PX = 6;
    const runColours = (tr, pts) => {
      const n = pts.length;
      const cols = new Array(n);
      for (let i = 0; i < n; i++) cols[i] = inputStyle(tr, i);
      const runs = [];
      let s0 = 0;
      for (let i = 1; i <= n; i++) {
        if (i < n && cols[i] === cols[s0]) continue;
        // Measured to the START of the next run, so a run of one sample is
        // the five metres of road it covers rather than nothing at all.
        let px = 0;
        for (let k = s0 + 1; k <= i && k < n; k++) px += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y);
        runs.push({ s: s0, e: i, px, c: cols[s0] });
        s0 = i;
      }
      let cur = runs[0];
      for (let r = 1; r < runs.length; r++) {
        const run = runs[r];
        if (run.px >= MIN_RUN_PX) {
          cur = run;
          continue;
        }
        for (let k = run.s; k < run.e; k++) cols[k] = cur.c;
        cur.px += run.px;
      }
      return cols;
    };

    /**
     * Pass 1: the dark casing under every line, before any colour is laid.
     *
     * Drawn for BOTH laps first, which is the whole fix for two lines that
     * lie on top of each other: each line used to be outlined and filled in
     * turn, so the second line's outline was painted straight over the first
     * line's colours wherever they ran within a few pixels of each other —
     * which whole-lap is everywhere. An outline can only ever sit under a
     * colour now, never on one.
     */
    const casing = (L) => {
      path(L.pts);
      ctx.strokeStyle = HALO;
      ctx.lineWidth = L.w + (inputs ? (identity ? 3.2 : 1.8) : 2.4);
      ctx.stroke();
    };

    /** Pass 2: whose line it is, once the two are far enough apart to say. */
    const edge = (L) => {
      path(L.pts);
      ctx.strokeStyle = haloOf(L.isMine);
      ctx.lineWidth = L.w + 2.2;
      ctx.stroke();
    };

    /**
     * Pass 3: the colour — one per lap in pace, the pedals in inputs.
     *
     * No dashes. Both lines were dashed at one point and then dashed in their
     * own pedal colours, which was better; what beat both of them in the
     * mockup was weight — a finer line for one driver than the other, with
     * the identity carried by {@link thread} rather than by a pattern. A dash
     * always costs a line some of the colour it was drawn to show.
     */
    const fill = (L) => {
      ctx.lineWidth = L.w + (inputs ? 0.4 : 0);
      if (!inputs) {
        path(L.pts);
        ctx.strokeStyle = L.style;
        ctx.stroke();
        return;
      }
      // Runs of samples the same colour, each stroked as one path. A lap is
      // ~900 samples and a pedal changes state a few hundred times, so this
      // is a few hundred short strokes, not nine hundred.
      const cols = runColours(L.tr, L.pts);
      const pts = L.pts;
      let run = cols[0];
      ctx.strokeStyle = run;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
        if (cols[i] === run) continue;
        ctx.stroke();
        run = cols[i];
        ctx.strokeStyle = run;
        ctx.beginPath();
        ctx.moveTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
    };

    /**
     * Pass 4: the thread of identity colour down the middle of a line.
     *
     * What lets two lines that are ON each other still be two: the thin line
     * goes over the wide one and its own colour runs through the middle of
     * it, so the overlap reads as a line inside a line rather than as one
     * line that happens to be there.
     */
    const thread = (L) => {
      // Only once the lines are far enough apart to BE two lines — the same
      // gate the identity edge takes. Whole-lap a thread is a third of the
      // width of the line it runs through, so it turns the pedal colours to a
      // violet-and-cyan wash to answer a question nobody can ask at that
      // scale: at a pixel apart there are not two lines to tell apart.
      if (!L.core || !identity) return;
      path(L.pts);
      ctx.strokeStyle = L.isMine ? CSS.cyan : CSS.compare;
      ctx.lineWidth = L.core;
      ctx.stroke();
    };

    // The SLOWER lap first, so the quicker one is on top wherever they touch:
    // once the colours mean pace, the quick line is the subject and the slow
    // one is what it is being read against. With no pace to go on, the studied
    // lap goes on top and the reference is drawn a shade thinner.
    const mineW = inputs ? style.mine(lineW) : { w: lineW, core: 0 };
    const theirW = inputs ? style.theirs(lineW) : { w: faster ? lineW : lineW * 0.85, core: 0 };
    const mine = hasLine(trace) && showMine
      ? { tr: trace, pts: screenOf(trace), style: mineStyle, w: mineW.w, core: twoLines ? mineW.core : 0, isMine: true }
      : null;
    const theirs = hasLine(o.vs) && showVs
      ? { tr: o.vs, pts: screenOf(o.vs), style: vsStyle, w: theirW.w, core: twoLines ? theirW.core : 0, isMine: false }
      : null;
    // Who goes on top. In inputs that is the style's business — the thin line
    // over the wide one is the whole of E and F. In pace it is the pace: the
    // quicker lap is the subject and the slower one is what it is read
    // against, so the slower goes down first.
    const topIsTheirs = inputs ? style.over : faster === 'theirs';
    const lines = (topIsTheirs ? [mine, theirs] : [theirs, mine]).filter(Boolean);
    // Round joins, because a 4 px mitred line through a chicane grows spikes
    // at every kink in the sampled position.
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const L of lines) casing(L);
    if (identity) for (const L of lines) edge(L);
    for (const L of lines) fill(L);
    for (const L of lines) thread(L);
    // "Has a line", not "is on the map": the cursor's car still belongs at the
    // real position when the line under it is switched off.
    const placed = hasLine(trace);
    const vsPlaced = hasLine(o.vs);

    // Braking points: a bar across each line where the brake first came on
    // for a corner, in that lap's identity colour. Two bars a few metres
    // apart on the road is the whole answer to "who brakes later here". Only
    // in inputs mode — in pace mode they would be two more things in red and
    // green on a map already using both — and only for laps with a line.
    if (inputs) {
      // Zoomed in, each bar is labelled with whose it is — YOU, P3, L7 — the
      // same short name the readout and the strip use. At whole-lap the bars
      // are a few pixels apart and the words would pile up, so the outline
      // colour carries it there.
      // With "Show me" marks on the map the coach's own labels say whose
      // brake is whose, and these would sit under them in fragments.
      const labelled = g.zoom > 2.5 && !(Array.isArray(o.marks) && o.marks.length);
      const tick = (tr, colour, label) => {
        if (!Array.isArray(tr.x) || !Array.isArray(tr.z)) return;
        const half = lineW * 1.6 + 3;
        for (const bp of brakePoints(tr, o.lengthM || 0)) {
          if (bp.x === null || bp.i < 1) continue;
          const p = g.project(bp.x, bp.z);
          const q = g.project(tr.x[bp.i], tr.z[bp.i]);
          const r = g.project(tr.x[bp.i - 1], tr.z[bp.i - 1]);
          const tx = q.x - r.x;
          const ty = q.y - r.y;
          const len = Math.hypot(tx, ty) || 1;
          const nx = (-ty / len) * half;
          const ny = (tx / len) * half;
          ctx.lineCap = 'round';
          ctx.strokeStyle = HALO;
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(p.x - nx, p.y - ny);
          ctx.lineTo(p.x + nx, p.y + ny);
          ctx.stroke();
          ctx.strokeStyle = colour;
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(p.x - nx, p.y - ny);
          ctx.lineTo(p.x + nx, p.y + ny);
          ctx.stroke();
          if (labelled && label) {
            // Off the end of the bar on the outside of the road, so the two
            // labels for one corner sit on opposite sides and never overlap.
            const side = label === 'YOU' ? 1 : -1;
            const lx = p.x + nx * side * 1.45;
            const ly = p.y + ny * side * 1.45;
            ctx.font = '600 9px "Bahnschrift", "Segoe UI Semibold", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = HALO;
            ctx.lineWidth = 3;
            ctx.strokeText(label, lx, ly);
            ctx.fillStyle = colour;
            ctx.fillText(label, lx, ly);
          }
        }
      };
      if (theirs) tick(o.vs, CSS.compare, String(o.vsLabel || 'VS').toUpperCase());
      if (mine) tick(trace, CSS.cyan, 'YOU');
    }

    // "Show me": the coach's marks and arrows, over the lines and under the
    // cars. Only when asked for — without them not one call changes.
    let showme = null;
    if (Array.isArray(o.marks) || Array.isArray(o.arrows)) {
      showme = drawMapShowMe(ctx, g, pts, trace, o, {
        wFrom, wTo, lineW, halo: HALO, panX, panY, w, h,
      });
    }

    // The cars: where each lap was at this point of the road. The real
    // position when the lap was placed, otherwise the point on the centreline
    // at that distance.
    if (typeof o.cursorD === 'number' && o.cursorD >= 0) {
      if (vsPlaced) {
        const j = sampleAtDistance(o.vs, o.cursorD);
        if (j >= 0 && j < o.vs.x.length) {
          const q = g.project(o.vs.x[j], o.vs.z[j]);
          marker(ctx, q.x, q.y, inputs ? CSS.compare : vsStyle, 3.2, 6);
        }
      }
      let p;
      const i = o.cursorIndex;
      if (placed && typeof i === 'number' && i >= 0 && i < trace.x.length) {
        p = g.project(trace.x[i], trace.z[i]);
      } else {
        const k = Math.min(pts.length - 1, Math.max(0, Math.floor(o.cursorD * pts.length)));
        p = g.project(pts[k][0], pts[k][1]);
      }
      marker(ctx, p.x, p.y, inputs ? CSS.cyan : mineStyle, 4, 7.5);
    }

    // The furniture sits on the CANVAS, not on the circuit, so it comes out
    // from under the pan: a scale bar that slid away with the road would be
    // measuring a picture that is no longer there.
    ctx.restore();
    if (g.zoom > 1.05) drawLocator(ctx, cached.probe, w, h, wFrom, wTo, o.cursorD);
    drawScaleBar(ctx, g, w, h);

    const result = {
      minY: g.minEl,
      maxY: g.maxEl,
      shaded: g.rise > 0.5,
      placed,
      vsPlaced,
      zoom: g.zoom,
      metresPerPx: g.scale > 0 ? 1 / g.scale : null,
      // What each lap ended up drawn in, so the legend beside the map can be
      // the same colour without a second copy of the rule that chose it.
      colours: { mine: mineStyle, vs: vsStyle },
      geom: g,
    };
    if (showme) result.showme = showme;
    return result;
  }

  /* ------------------------------------------------------------------------ */
  /*  Show me                                                                 */
  /*                                                                          */
  /*  2026-10-29, the driving coach: "brake 12 m later" is a sentence; the    */
  /*  same thing drawn on the corner it is about is an instruction. The coach */
  /*  hands the painters `ShowMark`s (a point on the road, whose, and what    */
  /*  happened there) and `ShowArrow`s (from here to there along the studied  */
  /*  lap's own line) — see src/telemetry/coachContract.ts — and they are     */
  /*  drawn over the lap the painters already draw. Nothing below runs unless */
  /*  `opts.marks` / `opts.arrows` is given: without them the map and the     */
  /*  charts are call-for-call what they were (test:showme pins that).       */
  /* ------------------------------------------------------------------------ */

  /** What a mark is called when the coach gave it no label of its own. */
  const MARK_WORD = { brake: 'Brake', turnin: 'Turn-in', apex: 'Apex', throttle: 'Throttle', full: 'Full' };
  /** The advice colour: neither lap's identity, nor a pedal, nor pace. */
  const ADVICE = '#ffb020';
  const ADVICE_INK = '#160f02';

  const markColour = (m) => (m && m.who === 'ref' ? CSS.compare : CSS.cyan);
  const markText = (m) => String(m && m.label ? m.label : MARK_WORD[m && m.kind] || '');
  const inSpan = (dd, a, b) => isNum(dd) && dd >= a - 1e-9 && dd <= b + 1e-9;

  /** Width of a string in the current font, or a fair guess without a real canvas. */
  function textWidth(ctx, text) {
    if (typeof ctx.measureText === 'function') {
      const m = ctx.measureText(text);
      if (m && isNum(m.width)) return m.width;
    }
    return String(text).length * 5.6;
  }

  const overlap = (a, b) => {
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return ox > 0 && oy > 0 ? ox * oy : 0;
  };

  /**
   * Pick the first spot for a label that hits nothing already down, or —
   * when every spot hits something — the one that hits least. `spots` are
   * the label's CENTRES in preference order; `taken` is every box already
   * placed, and the pick is added to it. Greedy, and that is enough: a
   * Show me step draws a handful of marks on one corner, not a census.
   */
  function placeLabel(spots, bw, bh, taken, bounds) {
    let best = null;
    for (const s of spots) {
      const box = { x: s.x - bw / 2, y: s.y - bh / 2, w: bw, h: bh };
      let cost = 0;
      if (bounds) {
        // Off the canvas costs as much as sitting on another label.
        if (box.x < bounds.x0 || box.x + bw > bounds.x1 || box.y < bounds.y0 || box.y + bh > bounds.y1) cost += bw * bh;
      }
      for (const t of taken) cost += overlap(box, t);
      if (cost === 0) { best = { box, cost }; break; }
      if (!best || cost < best.cost) best = { box, cost };
    }
    if (best) taken.push(best.box);
    return best ? best.box : null;
  }

  /** A rounded pill, filled and stroked — the chips on the map and the charts. */
  function chip(ctx, box, fill, stroke) {
    const r = Math.min(4, box.h / 2);
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(box.x, box.y, box.w, box.h, r);
    else if (typeof ctx.rect === 'function') ctx.rect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  /** The lap's position at a lap distance, interpolated, or null. */
  function lineAt(tr, dd) {
    const d = tr.d;
    const n = Math.min(d.length, tr.x.length, tr.z.length);
    if (n < 2) return null;
    if (dd <= d[0]) return { x: tr.x[0], z: tr.z[0] };
    if (dd >= d[n - 1]) return { x: tr.x[n - 1], z: tr.z[n - 1] };
    let lo = 0;
    let hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (d[mid] <= dd) lo = mid;
      else hi = mid;
    }
    const f = d[hi] > d[lo] ? (dd - d[lo]) / (d[hi] - d[lo]) : 0;
    return { x: tr.x[lo] + (tr.x[hi] - tr.x[lo]) * f, z: tr.z[lo] + (tr.z[hi] - tr.z[lo]) * f };
  }

  /**
   * The marks and arrows on the map.
   *
   * A mark sits at its own `x`/`z` when the coach gave one; otherwise on the
   * line of the lap it belongs to at `d`, and failing that on the centreline
   * at `d` — the cursor's own fallback. Each kind has its own glyph, so a
   * reader can tell the brake from the apex without the words:
   *
   *   brake     a bar across the line (longer than the inputs-mode bars)
   *   turnin    a tick off one side, leaning the way the car is going
   *   apex      a dot
   *   throttle  a chevron pointing down the road; `full` a double one
   *
   * Arrows run along the STUDIED lap's own line (its x/z between `fromD` and
   * `toD`; the centreline when it has none), alongside it rather than on top
   * of it — the line under an instruction is the thing being instructed —
   * with a head at `toD` and the words in an amber chip.
   *
   * Labels avoid each other, the glyphs and the arrows: arrows' chips go down
   * first (they are the instruction), then each mark's label tries the side of
   * the line that lap's labels normally use, the other side, then ahead and
   * behind, and settles for the least crowded spot. Every mark inside the
   * window is labelled, at any zoom: a Show me step frames its corner, so the
   * "zoom > 2.5" rule the inputs-mode bars use would hide them on a small map.
   */
  function drawMapShowMe(ctx, g, pts, trace, o, env) {
    const { wFrom, wTo, lineW, halo } = env;
    const n = pts.length;
    const hasLine = (tr) => !!tr && Array.isArray(tr.x) && Array.isArray(tr.z) && Array.isArray(tr.d)
      && tr.x.length >= 2 && tr.x.length === tr.z.length;
    const centre = (dd) => {
      const k = Math.min(n - 1, Math.max(0, Math.floor(dd * n)));
      return g.project(pts[k][0], pts[k][1]);
    };
    // The direction of the road at a distance, on screen, from the centreline
    // a couple of stations either side: the same for every mark at that spot,
    // whichever lap it belongs to, so two marks on one corner agree on "across".
    const tangentAt = (dd) => {
      const k = Math.round(dd * n);
      const a = pts[((k - 2) % n + n) % n];
      const b = pts[((k + 2) % n + n) % n];
      const p = g.project(a[0], a[1]);
      const q = g.project(b[0], b[1]);
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
    };
    const placeMark = (m) => {
      if (isNum(m.x) && isNum(m.z)) return g.project(m.x, m.z);
      const tr = m.who === 'ref' ? o.vs : trace;
      if (hasLine(tr)) {
        const p = lineAt(tr, m.d);
        if (p) return g.project(p.x, p.z);
      }
      return centre(m.d);
    };

    const half = lineW * 1.6 + 3;
    const taken = [];
    const bounds = { x0: 2 - env.panX, x1: env.w - 2 - env.panX, y0: 2 - env.panY, y1: env.h - 2 - env.panY };
    const shown = { marks: [], arrows: [] };

    // Where everything goes, before anything is drawn: the glyphs and the
    // arrow shafts are obstacles for every label.
    const marks = [];
    for (const m of Array.isArray(o.marks) ? o.marks : []) {
      if (!m || !MARK_WORD[m.kind] || !inSpan(m.d, wFrom, wTo)) continue;
      const p = placeMark(m);
      if (!p || !isNum(p.x) || !isNum(p.y)) continue;
      const t = tangentAt(m.d);
      marks.push({ m, p, t, nrm: { x: -t.y, y: t.x } });
      taken.push({ x: p.x - half * 0.7, y: p.y - half * 0.7, w: half * 1.4, h: half * 1.4 });
    }

    const arrows = [];
    for (const a of Array.isArray(o.arrows) ? o.arrows : []) {
      if (!a || !isNum(a.fromD) || !isNum(a.toD)) continue;
      const lo = Math.max(wFrom, Math.min(a.fromD, a.toD));
      const hi = Math.min(wTo, Math.max(a.fromD, a.toD));
      if (hi < lo) continue;
      // The road between the two distances, in lap order; reversed after the
      // offset so "brake earlier" points back up the road.
      const world = [];
      if (hasLine(trace)) {
        const s = lineAt(trace, lo);
        if (s) world.push(s);
        for (let i = 0; i < trace.d.length; i++) {
          if (trace.d[i] > lo && trace.d[i] < hi) world.push({ x: trace.x[i], z: trace.z[i] });
        }
        const e = lineAt(trace, hi);
        if (e) world.push(e);
      } else {
        for (let k = Math.floor(lo * n); k <= Math.ceil(hi * n); k++) {
          const q = pts[Math.min(n - 1, Math.max(0, k))];
          world.push({ x: q[0], z: q[1] });
        }
      }
      const scr = world.map((q) => g.project(q.x, q.z));
      if (scr.length < 2) continue;
      // Beside the line, not on it, on the side away from YOUR labels.
      const off = -(lineW * 1.4 + 7);
      const path = scr.map((q, i) => {
        const pa = scr[Math.max(0, i - 1)];
        const pb = scr[Math.min(scr.length - 1, i + 1)];
        const len = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1;
        return { x: q.x + (-(pb.y - pa.y) / len) * off, y: q.y + ((pb.x - pa.x) / len) * off };
      });
      if (a.toD < a.fromD) path.reverse();
      arrows.push({ a, path });
      for (let i = 0; i < path.length; i += Math.max(1, Math.floor(path.length / 12))) {
        taken.push({ x: path[i].x - 3, y: path[i].y - 3, w: 6, h: 6 });
      }
    }

    // Nothing inside the window: not one call, so an empty step draws the
    // map exactly as it was.
    if (!marks.length && !arrows.length) return shown;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // The arrows: shaft, head, and the words.
    ctx.font = '600 10px "Bahnschrift", "Segoe UI Semibold", system-ui, sans-serif';
    for (const { a, path } of arrows) {
      const end = path[path.length - 1];
      let k = path.length - 2;
      while (k > 0 && Math.hypot(end.x - path[k].x, end.y - path[k].y) < 6) k--;
      const back = path[Math.max(0, k)];
      const len = Math.hypot(end.x - back.x, end.y - back.y) || 1;
      const ux = (end.x - back.x) / len;
      const uy = (end.y - back.y) / len;
      const stroked = (colour, width) => {
        ctx.strokeStyle = colour;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
        ctx.stroke();
      };
      stroked(halo, 5);
      stroked(ADVICE, 2.4);
      const hs = 7;
      ctx.beginPath();
      ctx.moveTo(end.x + ux * 2, end.y + uy * 2);
      ctx.lineTo(end.x - ux * hs - uy * hs * 0.6, end.y - uy * hs + ux * hs * 0.6);
      ctx.lineTo(end.x - ux * hs + uy * hs * 0.6, end.y - uy * hs - ux * hs * 0.6);
      ctx.closePath();
      ctx.strokeStyle = halo;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = ADVICE;
      ctx.fill();

      const text = String(a.label || '');
      let box = null;
      if (text) {
        const mid = path[Math.floor(path.length / 2)];
        const pa = path[Math.max(0, Math.floor(path.length / 2) - 1)];
        const pb = path[Math.min(path.length - 1, Math.floor(path.length / 2) + 1)];
        const l2 = Math.hypot(pb.x - pa.x, pb.y - pa.y) || 1;
        const nx = -(pb.y - pa.y) / l2;
        const ny = (pb.x - pa.x) / l2;
        const bw = textWidth(ctx, text) + 12;
        const bh = 16;
        // Far enough along the normal for the WHOLE box to clear the shaft,
        // whichever way the road runs across the screen.
        const ext = Math.abs(nx) * bw / 2 + Math.abs(ny) * bh / 2;
        const spots = [];
        for (const k2 of [1, -1, 2, -2, 3, -3]) {
          const r = Math.sign(k2) * (ext + 8 + (Math.abs(k2) - 1) * 18);
          spots.push({ x: mid.x + nx * r, y: mid.y + ny * r });
        }
        box = placeLabel(spots, bw, bh, taken, bounds);
        if (box) {
          chip(ctx, box, ADVICE, halo);
          ctx.fillStyle = ADVICE_INK;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, box.x + box.w / 2, box.y + box.h / 2 + 0.5);
        }
      }
      shown.arrows.push({ label: text, from: path[0], to: end, box });
    }

    // The glyphs.
    for (const { m, p, t, nrm } of marks) {
      const colour = markColour(m);
      const line = (x0, y0, x1, y1, width) => {
        ctx.strokeStyle = halo;
        ctx.lineWidth = width + 2.6;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.strokeStyle = colour;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      };
      if (m.kind === 'brake') {
        const L = half * 1.45;
        line(p.x - nrm.x * L, p.y - nrm.y * L, p.x + nrm.x * L, p.y + nrm.y * L, 3.2);
      } else if (m.kind === 'turnin') {
        const side = m.who === 'ref' ? -1 : 1;
        const a0 = half * 0.35;
        const a1 = half * 1.5;
        line(p.x + nrm.x * a0 * side, p.y + nrm.y * a0 * side,
          p.x + nrm.x * a1 * side + t.x * half * 0.6, p.y + nrm.y * a1 * side + t.y * half * 0.6, 2.6);
      } else if (m.kind === 'apex') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.6, 0, Math.PI * 2);
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.strokeStyle = halo;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        // throttle / full: chevrons pointing down the road.
        const s = 5;
        const heads = m.kind === 'full' ? [3, -3] : [0];
        for (const k of heads) {
          const cx = p.x + t.x * k;
          const cy = p.y + t.y * k;
          for (const [col, width] of [[halo, 4.6], [colour, 2.2]]) {
            ctx.strokeStyle = col;
            ctx.lineWidth = width;
            ctx.beginPath();
            ctx.moveTo(cx - t.x * s + nrm.x * s, cy - t.y * s + nrm.y * s);
            ctx.lineTo(cx + t.x * s * 0.4, cy + t.y * s * 0.4);
            ctx.lineTo(cx - t.x * s - nrm.x * s, cy - t.y * s - nrm.y * s);
            ctx.stroke();
          }
        }
      }
    }

    // The words, last, so no glyph is drawn over a label.
    ctx.font = '600 10px "Bahnschrift", "Segoe UI Semibold", system-ui, sans-serif';
    for (const { m, p, t, nrm } of marks) {
      const text = markText(m);
      const colour = markColour(m);
      let box = null;
      if (text) {
        const bw = textWidth(ctx, text) + 10;
        const bh = 15;
        const side = m.who === 'ref' ? -1 : 1;
        const r = half * 1.6 + 6;
        // How far from the glyph the box's CENTRE must be for its edge to
        // clear `r`, along a direction (ux, uy).
        const reach = (ux, uy) => r + Math.abs(ux) * bw / 2 + Math.abs(uy) * bh / 2;
        const across = (k) => {
          const dist = reach(nrm.x, nrm.y) + (Math.abs(k) - 1) * (bh + 4);
          return { x: p.x + nrm.x * dist * Math.sign(k), y: p.y + nrm.y * dist * Math.sign(k) };
        };
        const along = (k) => {
          const dist = reach(t.x, t.y);
          return { x: p.x + t.x * dist * k, y: p.y + t.y * dist * k };
        };
        const spots = [across(side), across(-side), along(-1), along(1),
          across(side * 2), across(-side * 2), across(side * 3), across(-side * 3)];
        box = placeLabel(spots, bw, bh, taken, bounds);
        if (box) {
          // A hairline back to the glyph when the label had to move away.
          const cx = box.x + box.w / 2;
          const cy = box.y + box.h / 2;
          const gx = Math.max(box.x - p.x, 0, p.x - (box.x + box.w));
          const gy = Math.max(box.y - p.y, 0, p.y - (box.y + box.h));
          if (Math.hypot(gx, gy) > r + 6) {
            ctx.strokeStyle = colour;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(cx, cy);
            ctx.stroke();
          }
          chip(ctx, box, 'rgba(6, 10, 18, 0.9)', colour);
          ctx.fillStyle = colour;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, cx, cy + 0.5);
        }
      }
      shown.marks.push({ kind: m.kind, who: m.who === 'ref' ? 'ref' : 'you', x: p.x, y: p.y, label: text, box });
    }
    ctx.restore();
    return shown;
  }

  /**
   * The marks on the channel charts: a tick through the band the mark is
   * about — brake on the pedal band's brake, throttle and full on its
   * throttle, the apex on speed, turn-in on steering — with a small chip of
   * words. Yours from the top of the band down, theirs from the bottom up,
   * and a chip that would land on another drops a row (three rows, then it
   * is left as a bare tick: the tick is the information, the chip the name).
   */
  function drawChannelMarks(ctx, marks, slots, px, inWindow, x0, x1) {
    const want = {
      brake: ['brake'], throttle: ['throttle'], full: ['throttle'],
      apex: ['speedKph'], turnin: ['steer', 'speedKph'],
    };
    const slotFor = (kind) => {
      for (const key of want[kind] || []) {
        const s = slots.find((b) => b.keys.includes(key));
        if (s) return s;
      }
      return null;
    };
    const drawn = [];
    const taken = new Map();
    const todo = [];
    for (const m of marks) {
      if (!m || !MARK_WORD[m.kind] || !inWindow(m.d)) continue;
      const slot = slotFor(m.kind);
      if (slot) todo.push({ m, slot });
    }
    if (!todo.length) return drawn;
    ctx.save();
    ctx.font = '600 9px "Bahnschrift", "Segoe UI Semibold", system-ui, sans-serif';
    for (const { m, slot } of todo) {
      const colour = markColour(m);
      const x = Math.round(px(m.d)) + 0.5;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.setLineDash(m.who === 'ref' ? [3, 2] : []);
      ctx.beginPath();
      ctx.moveTo(x, slot.y0);
      ctx.lineTo(x, slot.y1);
      ctx.stroke();
      ctx.setLineDash([]);

      if (!taken.has(slot)) {
        // The band's own name in its top-left corner is already there.
        taken.set(slot, [{ x: x0 + 4, y: slot.y0 + 1, w: slot.label.length * 5.4 + 6, h: 12 }]);
      }
      const list = taken.get(slot);
      const text = markText(m);
      const bw = textWidth(ctx, text) + 8;
      const bh = 12;
      const ref = m.who === 'ref';
      let box = null;
      for (let row = 0; row < 3 && !box; row++) {
        const y = ref ? slot.y1 - 2 - bh - row * (bh + 2) : slot.y0 + 2 + row * (bh + 2);
        if (y < slot.y0 || y + bh > slot.y1) break;
        const bx = Math.min(x1 - bw, Math.max(x0, x + 3));
        const cand = { x: bx, y, w: bw, h: bh };
        if (!list.some((t) => overlap(cand, t) > 0)) box = cand;
      }
      if (box) {
        list.push(box);
        chip(ctx, box, 'rgba(6, 10, 18, 0.88)', colour);
        ctx.fillStyle = colour;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, box.x + 4, box.y + bh / 2 + 0.5);
      }
      drawn.push({ kind: m.kind, who: ref ? 'ref' : 'you', x, band: slot.label, box });
    }
    ctx.restore();
    return drawn;
  }

  /**
   * The locator: the whole circuit, small, in the corner, with the stretch on
   * screen picked out on it.
   *
   * Zoomed in far enough to read a braking zone, a map has stopped being able
   * to say WHERE that braking zone is — every corner of every circuit looks
   * like some road. This is the answer every zoomable map has settled on, and
   * it costs one thin outline: the shape a driver already recognises, with
   * their own position on it.
   *
   * Drawn from the whole-lap projection rather than from the plan, so the
   * outline is the same shape as the map above it and not a second,
   * differently-rotated view of the same circuit.
   */
  function drawLocator(ctx, probe, w, h, wFrom, wTo, cursorD) {
    if (!probe || !probe.screen) return;
    const n = probe.n;
    const mid = probe.screen.map((sc) => [(sc.lx + sc.rx) / 2, (sc.ly + sc.ry) / 2]);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const m of mid) {
      minX = Math.min(minX, m[0]);
      maxX = Math.max(maxX, m[0]);
      minY = Math.min(minY, m[1]);
      maxY = Math.max(maxY, m[1]);
    }
    const boxW = Math.min(112, w * 0.32);
    const boxH = Math.min(72, h * 0.3);
    const pad = 8;
    const scale = Math.min(boxW / Math.max(1, maxX - minX), boxH / Math.max(1, maxY - minY));
    const ox = w - pad - boxW + (boxW - (maxX - minX) * scale) / 2 - minX * scale;
    const oy = h - pad - boxH + (boxH - (maxY - minY) * scale) / 2 - minY * scale;
    const px = (i) => mid[i][0] * scale + ox;
    const py = (i) => mid[i][1] * scale + oy;

    ctx.save();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(154,164,184,0.38)';
    ctx.beginPath();
    ctx.moveTo(px(0), py(0));
    for (let i = 1; i < n; i++) ctx.lineTo(px(i), py(i));
    ctx.closePath();
    ctx.stroke();

    // The stretch on screen, in the same cyan the studied lap is drawn in.
    const from = Math.max(0, Math.floor(wFrom * n));
    const to = Math.min(n - 1, Math.ceil(wTo * n));
    ctx.strokeStyle = CSS.cyan;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(px(from), py(from));
    for (let i = from + 1; i <= to; i++) ctx.lineTo(px(i), py(i));
    ctx.stroke();

    if (typeof cursorD === 'number' && cursorD >= 0) {
      const k = Math.min(n - 1, Math.max(0, Math.round(cursorD * n)));
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px(k), py(k), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * Which point of the centreline a click landed nearest, as a lap distance.
   *
   * The projection is not invertible — two points of road can share a pixel
   * where a circuit crosses itself — so this asks the honest question instead:
   * of the stations actually drawn, which one is closest to the pointer. The
   * higher of two crossing roads wins, which is the one the eye was on.
   *
   * How near counts scales with the road: zoomed into a corner, the edge of a
   * twelve-metre road can be a hundred pixels from its own centreline, and a
   * fixed threshold would ignore a click on the outside of the kerb.
   */
  function distanceAtPoint(geom, x, y) {
    if (!geom || !geom.screen) return null;
    let best = null;
    for (let i = 0; i < geom.n; i++) {
      const sc = geom.screen[i];
      const mx = (sc.lx + sc.rx) / 2;
      const my = (sc.ly + sc.ry) / 2;
      const dist = Math.hypot(mx - x, my - y);
      if (!best || dist < best.dist || (Math.abs(dist - best.dist) < 6 && sc.depth > best.depth)) {
        best = { dist, i, depth: sc.depth };
      }
    }
    if (!best || best.dist > (geom.hitPx || 42)) return null;
    return best.i / geom.n;
  }

  /* ------------------------------------------------------------------------ */
  /*  Tyre wear                                                               */
  /* ------------------------------------------------------------------------ */

  /**
   * Tyre wear, lap by lap, one line per corner.
   *
   * Wear is recorded as "life remaining", `1` = new, so it is drawn as the
   * percentage USED — which climbs, and a driver reads a climbing line as
   * something being spent. Stint boundaries are ruled in because a stop puts
   * new tyres on and the drop across that rule is the only place on the page
   * where a set change is visible.
   *
   * Laps that reported no wear are skipped rather than plotted at zero: LMU
   * publishes the block only for some cars and sessions, and a flat line along
   * the floor reads as "the tyres never wore" instead of "nothing was said".
   */
  function drawWear(canvas, session) {
    const { ctx, w, h } = surface(canvas);
    const rows = [];
    for (const stint of session.stints || []) {
      for (const lap of stint.laps || []) {
        if (Array.isArray(lap.wear) && lap.wear.length === 4) {
          rows.push({ lapNo: lap.lapNo, stintNo: stint.no, wear: lap.wear });
        }
      }
    }
    if (rows.length < 2) return null;

    const padL = 34;
    const padR = 10;
    const padT = 10;
    const padB = 18;
    const x0 = padL;
    const x1 = w - padR;
    const y0 = padT;
    const y1 = h - padB;

    let peak = 0;
    for (const r of rows) for (const v of r.wear) peak = Math.max(peak, 1 - v);
    // Always at least a tenth of the axis, so a fresh set on a short run is a
    // flat line near the floor rather than noise magnified into a mountain.
    const top = Math.max(0.1, Math.min(1, peak * 1.15));

    const px = (i) => x0 + (rows.length < 2 ? 0 : (i / (rows.length - 1)) * (x1 - x0));
    const py = (used) => y1 - (Math.min(top, Math.max(0, used)) / top) * (y1 - y0);

    ctx.strokeStyle = CSS.line;
    ctx.lineWidth = 1;
    ctx.font = '9px "Cascadia Mono", Consolas, monospace';
    ctx.fillStyle = CSS.text3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = 0; k <= 2; k++) {
      const used = (top * k) / 2;
      const gy = Math.round(py(used)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x0, gy);
      ctx.lineTo(x1, gy);
      ctx.stroke();
      ctx.fillText(`${Math.round(used * 100)}%`, x0 - 6, gy);
    }

    // Where the stint changed, which is where the tyres did.
    ctx.strokeStyle = CSS.line2;
    ctx.setLineDash([3, 3]);
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].stintNo === rows[i - 1].stintNo) continue;
      const gx = Math.round((px(i) + px(i - 1)) / 2) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, y0);
      ctx.lineTo(gx, y1);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    const CORNERS = [
      { i: 0, label: 'FL', color: CSS.cyan },
      { i: 1, label: 'FR', color: CSS.best },
      { i: 2, label: 'RL', color: CSS.ok },
      { i: 3, label: 'RR', color: CSS.warn },
    ];
    for (const corner of CORNERS) {
      ctx.strokeStyle = corner.color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (let i = 0; i < rows.length; i++) {
        const used = 1 - rows[i].wear[corner.i];
        const cx = px(i);
        const cy = py(used);
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    ctx.font = '9px Bahnschrift, "Segoe UI", sans-serif';
    ctx.fillStyle = CSS.text3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`LAP ${rows[0].lapNo}`, x0, h - 4);
    ctx.textAlign = 'right';
    ctx.fillText(`LAP ${rows[rows.length - 1].lapNo}`, x1, h - 4);

    return { laps: rows.length, peak };
  }

  /**
   * The channel bands, in the order a driver reads a lap.
   *
   * Speed first, because it is the shape of the lap and everything else
   * explains it. Throttle and brake share ONE band rather than getting one
   * each: they are the same axis, and the thing worth seeing — the gap between
   * lifting and braking, or the overlap — is only visible when they are drawn
   * together. Gear and steering follow because they qualify what the pedals
   * did.
   *
   * TC and ABS share one short band under the pedals, both laps on it, drawn
   * as strength — how much pedal the aid took away — so "they were on TC out
   * of this hairpin and you were not" is one glance. It used to be ticks along
   * the pedal band's floor, which could not be compared and drew the old
   * recorder's gear shifts as TC. The band is left out entirely when neither
   * lap's aid columns can be believed ({@link aidsKnown}).
   *
   * Steering is in DEGREES when every lap on screen recorded its lock-to-lock,
   * so two cars with different racks compare as wheel angle; otherwise as a
   * fraction of lock, which is only fair within one car.
   *
   * With a comparison lap loaded the DELTA goes on top, above speed. It is the
   * answer to the question the driver opened the comparison to ask, and the
   * three bands below it are the explanation — so it reads top to bottom as
   * "you lost 0.3 s here" then "because you were 8 km/h slower" then "because
   * you braked earlier".
   *
   * The spec lives here rather than in the panel because it is half colour: the
   * palette belongs with the painter that uses it.
   */
  function channelBands(opts) {
    const mph = opts && opts.mph;
    const degrees = !!(opts && opts.steerDeg);
    const bands = [];
    if (opts && opts.delta) {
      bands.push({
        // The band NAMES its direction. `+` for behind is the convention every
        // timing screen in the sport uses, but a driver reading a red +2.1 on
        // a lap they know was two seconds slower still has to stop and work
        // out which way round it is — and a delta trace read backwards inverts
        // every judgement made on the screen. Six words in the caption end
        // that, permanently, for everyone who ever opens this.
        label: 'Delta — slower above, faster below',
        from: 'delta',
        // The tallest of the lot after speed: it is the answer to the question
        // the comparison was opened to ask, and a tenth of a second has to be
        // a visible height rather than a wobble on a 60 px strip.
        weight: 1.2,
        zero: true,
        symmetric: true,
        // A tenth of a second of axis, minimum: without a floor, two laps that
        // matched to a hundredth would draw their own noise as a mountain range.
        floor: 0.1,
        series: [{ key: 'dt', color: CSS.text2, width: 1.2 }],
        fmt: (v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`,
      });
    }
    bands.push(
      {
        label: 'Speed',
        weight: 1.35,
        fromZero: true,
        min: 0,
        compare: true,
        series: [{
          key: 'speedKph', color: CSS.cyan, cmp: '#bfe9fb',
          scale: mph ? 0.621371 : 1, fill: 'rgba(38,187,244,0.10)',
        }],
        fmt: (v) => String(Math.round(v)),
      },
      {
        label: 'Throttle / brake',
        weight: 1.15,
        min: 0,
        max: 100,
        compare: true,
        series: [
          { key: 'throttle', color: CSS.ok, cmp: '#b6f0cf', scale: 100, fill: 'rgba(53,208,127,0.12)' },
          { key: 'brake', color: CSS.bad, cmp: '#ffbcc8', scale: 100, fill: 'rgba(255,84,112,0.12)' },
        ],
        fmt: (v) => `${Math.round(v)}%`,
      },
    );
    if (opts && opts.aids) {
      bands.push({
        // Yellow and sky blue, the colours the Inputs overlay draws them in, so
        // a driver who has watched them live reads them here without a key.
        label: 'TC / ABS intervention',
        weight: 0.6,
        min: 0,
        max: 100,
        compare: true,
        series: [
          { key: 'tc', color: '#ffd23e', cmp: '#ffe9a0', scale: 100, fill: 'rgba(255,210,62,0.16)', when: aidsKnown },
          { key: 'abs', color: '#3ec5ff', cmp: '#b3e8ff', scale: 100, fill: 'rgba(62,197,255,0.16)', when: aidsKnown },
        ],
        fmt: (v) => `${Math.round(v)}%`,
      });
    }
    bands.push(
      {
        // Both laps, like every other channel: yours solid, theirs dashed and
        // paler. It was once left single on purpose ("two staircases are
        // unreadable") and that read as the other car's gears going missing.
        // What made two unreadable was the pair below, both now handled:
        // the lines sit exactly on top of each other wherever the cars agree
        // (`separate` pulls them apart), and every lap carries a dozen
        // one-sample neutrals mid-shift that drew as spikes (`gearDrawn`).
        label: 'Gear',
        weight: 0.8,
        min: 0,
        compare: true,
        separate: 1.5,
        missing: 'no gear data',
        series: [{
          key: 'gear', color: CSS.best, cmp: '#dccbff', step: true,
          column: gearDrawn, known: gearKnown,
        }],
        fmt: (v) => String(Math.round(v)),
      },
      {
        // Scaled to the lap rather than to full lock. A GT car uses a few
        // degrees of the wheel almost everywhere, so a fixed -100..100 axis
        // draws every lap as a flat line with a wobble at the hairpin.
        label: degrees ? 'Steering, degrees' : 'Steering, % of lock',
        weight: 0.85,
        zero: true,
        symmetric: true,
        // 12% of lock is ~43° on a 719° GT3 wheel — the same floor either way.
        floor: degrees ? 40 : 12,
        compare: true,
        series: [{
          key: 'steer', color: CSS.text2, cmp: '#c9c2ff',
          ...(degrees ? { scaleOf: (cols) => steerRangeOf(cols) / 2 } : { scale: 100 }),
        }],
        fmt: (v) => `${Math.abs(Math.round(v))}${degrees ? '°' : ''}${v > 0.5 ? 'R' : v < -0.5 ? 'L' : ''}`,
      },
    );
    return bands;
  }

  /**
   * A GT steering wheel turned to `deg` (positive = right), for the readout's
   * side-by-side pair of your wheel and theirs.
   *
   * The same drawing as the Inputs overlay's wheel (overlay/js/widgets/
   * pedals.js) — a flat-topped rim, yellow centre marker, and a fixed outer
   * ring carrying an arc from 12 o'clock to the current angle — so a driver
   * who knows the overlay knows this. `who` ('mine' | 'theirs') colours the
   * arc cyan or comparison violet: it is the one thing that says whose wheel
   * this is. Copied rather than shared because the
   * overlay and the panel ship as separate pages with no common script.
   * A `deg` that is not a number draws the wheel straight and dimmed.
   */
  function drawWheel(canvas, deg, opts) {
    const { ctx: g, w, h } = surface(canvas);
    const o = opts || {};
    const S = Math.min(w, h);
    const c = S / 2;
    g.save();
    g.translate((w - S) / 2, (h - S) / 2);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    const ringR = c - 3;
    g.beginPath();
    g.arc(c, c, ringR, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(255,255,255,0.10)';
    g.lineWidth = 3;
    g.stroke();
    const known = typeof deg === 'number' && Number.isFinite(deg);
    const a = known ? deg : 0;
    const shown = Math.max(-360, Math.min(360, a));
    if (known && Math.abs(shown) >= 0.5) {
      const a0 = -Math.PI / 2;
      const a1 = a0 + (shown * Math.PI) / 180;
      g.beginPath();
      g.arc(c, c, ringR, Math.min(a0, a1), Math.max(a0, a1));
      g.strokeStyle = o.who === 'theirs' ? CSS.compare : CSS.cyan;
      g.lineWidth = 3;
      g.stroke();
    }

    const r = S * 0.36;
    const polar = (dg) => [r * Math.cos((dg * Math.PI) / 180), r * Math.sin((dg * Math.PI) / 180)];
    g.translate(c, c);
    g.rotate((a * Math.PI) / 180);
    g.globalAlpha = known ? 1 : 0.45;
    const tl = polar(-125);
    const tr = polar(-55);
    const bl = polar(125);
    g.beginPath();
    g.moveTo(tl[0], tl[1]);
    g.lineTo(tr[0], tr[1]);
    g.arc(0, 0, r, (-55 * Math.PI) / 180, (55 * Math.PI) / 180);
    g.lineTo(bl[0], bl[1]);
    g.arc(0, 0, r, (125 * Math.PI) / 180, (235 * Math.PI) / 180);
    g.closePath();
    g.strokeStyle = '#4a505b';
    g.lineWidth = S * 0.11;
    g.stroke();
    g.strokeStyle = '#2a2e35';
    g.lineWidth = S * 0.06;
    g.stroke();
    g.fillStyle = '#3a3f48';
    g.fillRect(0.55 * r, -0.1 * r, 0.42 * r, 0.2 * r);
    g.fillRect(-0.97 * r, -0.1 * r, 0.42 * r, 0.2 * r);
    const pw = 1.2 * r;
    g.beginPath();
    if (g.roundRect) g.roundRect(-pw / 2, -0.42 * r, pw, 0.95 * r, 0.18 * r);
    else g.rect(-pw / 2, -0.42 * r, pw, 0.95 * r);
    g.fillStyle = '#16181d';
    g.fill();
    g.strokeStyle = '#4a505b';
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = '#0c1f15';
    g.fillRect(-0.3 * r, -0.3 * r, 0.6 * r, 0.28 * r);
    g.strokeStyle = 'rgba(53,208,127,0.8)';
    g.strokeRect(-0.3 * r, -0.3 * r, 0.6 * r, 0.28 * r);
    const dots = [[-0.38, 0.16, '#ff5470'], [0.38, 0.16, '#3ec5ff'], [-0.14, 0.32, '#ffd23e'], [0.14, 0.32, '#35d07f']];
    for (const [dx, dy, col] of dots) {
      g.beginPath();
      g.arc(dx * r, dy * r, Math.max(1.3, 0.03 * S), 0, Math.PI * 2);
      g.fillStyle = col;
      g.fill();
    }
    g.strokeStyle = '#ffd23e';
    g.lineWidth = S * 0.11;
    g.lineCap = 'butt';
    g.beginPath();
    g.moveTo(-0.08 * r, tl[1]);
    g.lineTo(0.08 * r, tl[1]);
    g.stroke();
    g.restore();
  }

  return {
    drawLapChart, drawTrend, drawPositions, drawRaceProgress, drawChannels, drawLapMap, drawWear,
    channelBands, distanceAtPoint, stationNear, holdPlan,
    brakePoints, brakePointPairs,
    aidsKnown, steerRangeOf, drawWheel, gearKnown, gearDrawn, sectorMarksOf,
  };
});
