/**
 * team-panel.js — the Team tab: a pit-wall view of the race.
 * -----------------------------------------------------------------------------
 * Phase 3 of docs/TEAM-ENGINEER-PAGE.md: ONE board, not four sub-tabs. Ten
 * widgets — Timing (the full class-grouped sheet), the track map, fuel and
 * energy, strategy to the flag, tyre plan, tyre and brake corners, car state,
 * weather, position changes and lap-time progression — all on screen at once,
 * each dragged wherever the engineer wants it. team-dashboard.js owns the
 * geometry; this file owns which widget is worth rendering and what goes in
 * it. All of it renders from main's 1 Hz snapshot (electron/team-snapshot.js)
 * plus two revision-cached extras: the race history (electron/team-history.js)
 * and the learned circuit shape.
 *
 * Phase 2 adds the crew: a card for creating/joining teams by invite code
 * (electron/team-cloud.js), and a My car / Team source toggle. In Team view
 * every renderer below consumes the RELAYED snapshot — the same payload,
 * built by a teammate's machine and read from Supabase every ~3 s — through
 * the viewSnap()/viewHistory()/viewShape() accessors, so the four screens
 * work identically for both sources.
 *
 * Zero-cost-when-hidden, enforced the same way as the Setups tab: the router
 * calls shown()/hidden(), shown() subscribes main's pusher (and the relay
 * poll, in Team view), hidden() unsubscribes both. Within the page only the
 * widgets actually ON THE BOARD render — taking a widget off is not merely a
 * display choice, it is the way an engineer buys back the cost of painting
 * it. The one steady cost while visible is a 1 s ticker for the data-age
 * pill, which must move even when frames stop (that is its job).
 *
 * The maths lives elsewhere on purpose: remaining-race fuel in team-fuel.js,
 * tyre projection in main (team-history.js), chart painting in
 * team-charts.js. This file wires and renders.
 */

(function () {
  'use strict';

  const PLANNER = window.APEX_TEAM_FUEL;
  const CHARTS = window.APEX_TEAM_CHARTS;
  // Borrowed from the Fuel tab: the same resolver, so the two tabs can never
  // disagree about what a stop costs. Both are optional — the Team tab predates
  // them and must keep working without either.
  const ENGINE = window.APEX_FUEL_STRATEGY || null;
  const COEFFS = window.APEX_STRATEGY_COEFFS || null;
  if (!PLANNER || !CHARTS) return;

  const $ = (sel) => document.querySelector(sel);

  // ── State ────────────────────────────────────────────────────────────────
  const STORAGE_KEY = 'apex.panel.team';

  let prefs = {
    safetyLaps: 1, posMode: 'overall',
    hiddenPos: [], laptimeSel: [], source: 'my',
    // The board. `layout` is the driver's own arrangement (null until they
    // move something); `preset` names the stock layout it started from, so
    // the menu can show which one is still in force.
    layout: null, preset: 'engineer', crewOpen: false,
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    if (Number.isFinite(saved.safetyLaps)) prefs.safetyLaps = saved.safetyLaps;
    if (saved.posMode === 'class') prefs.posMode = 'class';
    if (Array.isArray(saved.hiddenPos)) prefs.hiddenPos = saved.hiddenPos;
    if (Array.isArray(saved.laptimeSel)) prefs.laptimeSel = saved.laptimeSel;
    if (saved.source === 'team') prefs.source = 'team';
    if (Array.isArray(saved.layout)) prefs.layout = saved.layout;
    if (typeof saved.preset === 'string') prefs.preset = saved.preset;
    // null = the driver arranged their own board. Saved that way, but read back
    // as the 'engineer' default until 1.3.18 — which hid the difference from
    // adopt(), the one place it matters (a new widget joins presets only).
    else if (saved.preset === null && Array.isArray(saved.layout)) prefs.preset = null;
    prefs.crewOpen = saved.crewOpen === true;
  } catch { /* corrupted save — defaults */ }

  const savePrefs = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { }
  };

  let snap = null;          // latest LOCAL snapshot from main (null = nothing yet)
  let history = null;       // local race history, cached across pushes by revision
  let mapShape = null;      // local learned circuit shape, cached by revision
  let cloud = null;         // teams/roster/publish state from team-cloud
  let relay = null;         // latest relay update (Team view's data source)
  let visible = false;
  let planOpen = false;     // the Stint plan view covers the board (planner-panel.js)
  let ageTimer = null;
  // Per-card render memo: innerHTML is only assigned when the markup actually
  // changed, so a 6-hour stint does not thrash layout once a second for cards
  // whose numbers are static.
  const lastHtml = new Map();

  // Lap-time selection is stored by driver NAME (slot ids are per-session);
  // resolved to slotIds against the current history on each render.
  const hiddenPos = new Set(prefs.hiddenPos);

  // ── Source accessors — every renderer reads through these ───────────────
  const teamView = () => prefs.source === 'team';
  const viewSnap = () => (teamView() ? (relay && relay.active ? relay.active.snapshot : null) : snap);
  const viewHistory = () => (teamView() ? (relay ? relay.history : null) : history);
  // Team view: the relayed shape, but only for the circuit the driven car is
  // on — a shape from another track (or the demo circuit) draws a map that is
  // simply wrong. With none relayed yet, this PC's own shape stands in when it
  // is the same circuit (a teammate spectating the race has one).
  const viewShape = () => {
    if (!teamView()) return mapShape;
    const shape = relay ? relay.mapShape : null;
    const snapTm = relay && relay.active && relay.active.snapshot && relay.active.snapshot.trackMap;
    const key = snapTm && snapTm.key;
    if (!key) return shape;
    if (shape && shape.key === key) return shape;
    return mapShape && mapShape.key === key ? mapShape : null;
  };

  // ── Element refs (ids contracted in scripts/test-panel-parity.js) ───────
  const els = {
    age: $('#team-age'),
    source: $('#team-source'),
    crew: $('#team-crew'),
    empty: $('#team-empty'),
    live: $('#team-live'),
    session: $('#team-session'),
    dash: $('#team-dash'),
    crewToggle: $('#team-crew-toggle'),
    boardToggle: $('#team-board-toggle'),
    boardMenu: $('#team-board-menu'),
    boardReset: $('#team-board-reset'),
    presets: $('#team-presets'),
    widgetList: $('#team-widget-list'),
    timing: $('#team-timing-body'),
    posMode: $('#team-pos-mode'),
    posCanvas: $('#team-positions-canvas'),
    posLegend: $('#team-positions-legend'),
    fuel: $('#team-fuel-body'),
    tyreplan: $('#team-tyreplan-body'),
    strategy: $('#team-strategy-body'),
    safety: $('#team-safety'),
    mapCanvas: $('#team-map-canvas'),
    tyres: $('#team-tyres-body'),
    weather: $('#team-weather-body'),
    telemetry: $('#team-telemetry-body'),
    setup: $('#team-setup-body'),
    laptimeCanvas: $('#team-laptime-canvas'),
    laptimeLegend: $('#team-laptime-legend'),
  };

  const icon = (name) => (window.apexIcon ? window.apexIcon(name) : '');
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  // ── Formatting ───────────────────────────────────────────────────────────
  const known = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  const dash = '—';

  /**
   * The driver's temperature unit, from Settings ▸ Appearance.
   *
   * The pit wall reads the same tyres the overlay does, so it has to print them
   * in the same unit — a teammate's front-left at 205 on the visor and 96 on
   * this page is the disagreement the app-wide setting exists to prevent. Only
   * the printing converts: `inWindow` below still judges in Celsius against the
   * sim's own optimum, as the tyre widget does.
   */
  let tempUnit = 'c';
  const degrees = (c) => (known(c) ? `${Math.round(tempUnit === 'f' ? c * 1.8 + 32 : c)}°` : dash);
  /** The same with the unit letter on it — for a figure that stands alone. */
  const degreesU = (c) => (known(c) ? `${degrees(c)}${tempUnit === 'f' ? 'F' : 'C'}` : dash);

  function fmtLap(sec) {
    if (!known(sec) || sec <= 0) return dash;
    const m = Math.floor(sec / 60);
    const s = (sec - m * 60).toFixed(3).padStart(6, '0');
    return `${m}:${s}`;
  }

  function fmtClock(sec) {
    if (!known(sec)) return dash;
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
    return `${m}:${String(ss).padStart(2, '0')}`;
  }

  const fmt1 = (v) => (known(v) ? v.toFixed(1) : dash);
  const fmt2 = (v) => (known(v) ? v.toFixed(2) : dash);
  const fmt0 = (v) => (known(v) ? String(Math.round(v)) : dash);
  const fmtGap = (v) => (known(v) ? `+${v.toFixed(1)}` : dash);

  function setCard(el, html) {
    if (!el) return;
    if (lastHtml.get(el) === html) return;
    lastHtml.set(el, html);
    el.innerHTML = html;
  }

  const tile = (label, value, opts = {}) => `
    <div class="fuel-tile${opts.accent ? ' fuel-tile--accent' : ''}${opts.band ? ` team-band--${opts.band}` : ''}">
      <div class="fuel-tile__label">${label}</div>
      <div class="fuel-tile__value">${value}</div>
    </div>`;

  // ── The live fuel inputs ─────────────────────────────────────────────────
  function liveFuelInputs(fuel) {
    if (!fuel) return null;
    const ve = fuel.virtualEnergyPct != null && fuel.virtualEnergyPct >= 0;
    const level = ve ? fuel.virtualEnergyPct : fuel.levelLiters;
    const tank = ve ? 100 : fuel.capacityLiters;
    const perLap = ve ? fuel.virtualEnergyPerLapPct : fuel.perLapAvgLiters;
    const lapsToGo = fuel.lapsToFinish;
    if (![level, tank, perLap, lapsToGo].every(known) || perLap <= 0 || lapsToGo <= 0) {
      return { ve, unit: ve ? '%' : 'L', ready: false };
    }
    return { ve, unit: ve ? '%' : 'L', ready: true, level, tank, perLap, lapsToGo };
  }

  // ── Session strip ────────────────────────────────────────────────────────
  /**
   * The session phase as a flag colour. LMU spells the phase in words and the
   * words vary by session type, so this matches loosely and falls through to
   * an unlit chip rather than guessing green — a pit wall that shows green
   * under a safety car is worse than one that shows nothing.
   */
  function flagOf(phase) {
    const p = String(phase || '').toLowerCase();
    if (/chequer|checker|finish/.test(p)) return 'chequered';
    if (/yellow|caution|safety|fcy|full course|red/.test(p)) return 'yellow';
    if (/green|racing|session/.test(p)) return 'green';
    return '';
  }

  /**
   * The header strip: circuit, flag, race clock, laps, field size, server.
   * Everything the old page spent a title, a subtitle and a session bar on,
   * in one 50px line — the rest of the screen belongs to the board.
   */
  function renderSession(s) {
    const cfg = s.trackConfig ? `<span class="team-hud__cfg"> · ${esc(s.trackConfig)}</span>` : '';
    const phase = [s.type, s.phase].filter(Boolean).join(' · ');
    const driver = teamView() && relay && relay.active
      ? `<span class="team-hud__driver">${esc(relay.active.name || 'teammate')}</span>`
      : null;
    const bits = [
      `<span class="team-hud__track">${esc(s.track || 'Unknown circuit')}${cfg}</span>`,
      driver,
      phase ? `<span class="team-hud__phase" data-flag="${flagOf(s.phase)}">${esc(phase)}</span>` : null,
      known(s.timeRemainingSec) && s.timeRemainingSec > 0
        ? `<span class="team-hud__clock" data-low="${s.timeRemainingSec < 300}">
             <b>${fmtClock(s.timeRemainingSec)}</b><i>to go</i></span>` : null,
      known(s.currentLap)
        ? `<span class="team-hud__meta">${icon('list-ordered')}Lap&nbsp;<b>${s.currentLap}${
            known(s.totalLaps) && s.totalLaps > 0 ? `/${s.totalLaps}` : ''}</b></span>` : null,
      known(s.numCars) ? `<span class="team-hud__meta"><b>${s.numCars}</b>&nbsp;cars</span>` : null,
      s.serverName ? `<span class="team-hud__meta team-hud__meta--dim">${esc(s.serverName)}</span>` : null,
    ].filter(Boolean);
    setCard(els.session, bits.join(''));
  }

  /**
   * The Pit column. A retired car keeps every one of the sim's pit flags raised
   * for the rest of the race, so it must be tested first or a car that stopped
   * on lap 16 still reads "PIT" at the flag.
   */
  const pitCell = (r) => {
    if (r.retired) return '<span class="team-t__out">OUT</span>';
    return r.inPit ? '<span class="team-t__pit">PIT</span>' : '';
  };

  /**
   * A car's outstanding-penalty badge, for the DRIVER cell — the same text and
   * rules as the overlay's standings tower and relative panel (overlay/js/
   * client.js `penaltyBadge`): "DT" / "SG" where the sim names the kind, "PEN"
   * where it does not, "×N" for more than one, nothing for a clear or retired
   * car. In the driver cell rather than the Pit column because Pit is one of
   * the columns a phone folds away (team-panel.css), and the driver cell never
   * is. Floated right so the name keeps its start and ellipsises short of it.
   */
  const penaltyBadge = (r) => {
    const n = typeof r.penalties === 'number' && Number.isFinite(r.penalties) ? Math.floor(r.penalties) : 0;
    if (n <= 0 || r.retired) return '';
    const kind = r.penaltyKind === 'drive-through' ? 'DT' : r.penaltyKind === 'stop-go' ? 'SG' : 'PEN';
    const title = r.penaltyKind === 'drive-through'
      ? (n > 1 ? `${n} drive-throughs to serve` : 'Drive-through to serve')
      : r.penaltyKind === 'stop-go'
        ? (n > 1 ? `${n} stop/go penalties to serve` : 'Stop/go penalty to serve')
        : `${n > 1 ? `${n} penalties` : 'A penalty'} to serve — the sim does not say which kind`;
    return `<span class="team-t__pen" title="${title}">${kind}${n > 1 ? `×${n}` : ''}</span>`;
  };

  /**
   * A car's progress as one continuous number of laps, or `null` when the sim
   * placed no car on the track. The only scale on which two cars can honestly
   * be compared — see `classLapsBehindExact` on the server.
   */
  function progressOf(r) {
    const f = r && r.lapFraction;
    if (typeof f !== 'number' || !Number.isFinite(f) || f < 0 || f > 1) return null;
    return (known(r.lapsCompleted) ? r.lapsCompleted : 0) + f;
  }

  /**
   * A lap deficit, printed so it can be read ALONGSIDE the row above it.
   *
   * One decimal, not a whole number. `classLapsBehind` is floored per row, and
   * two floors do not subtract: at Daytona an LMP2 3.57 laps down printed +3L
   * and one 5.04 down printed +5L, so the sheet said two laps between cars that
   * were 1.47 apart — which is the whole reason this function exists. Falls
   * back to the floored count (with no decimal, so it is visibly the coarser
   * reading) when the sim published no track position to count from.
   */
  function fmtLapGap(exact, whole) {
    if (known(exact)) return `+${exact.toFixed(1)}L`;
    return known(whole) ? `+${whole}L` : dash;
  }

  /**
   * The signed gap from our own car to `r`, as the driver would say it: a car
   * in front is a negative number, one behind a positive one. Laps once the
   * pair is more than one apart, seconds below that.
   *
   * This is the column the sheet was missing. Every other gap on it is measured
   * to a leader or to the car ahead, so the one question a pit wall actually
   * asks — "how far away is HE" — could only be answered by subtracting two
   * numbers that do not subtract.
   */
  function fmtVsMe(r, me) {
    if (!me || !r || r.slotId === me.slotId) return dash;
    const a = progressOf(r);
    const b = progressOf(me);
    if (a === null || b === null) return dash;
    const laps = a - b;
    if (Math.abs(laps) >= 1) return `${laps > 0 ? '−' : '+'}${Math.abs(laps).toFixed(1)}L`;
    // Inside a lap, seconds are the readable unit — priced at the pace the car
    // in question is actually running, since a lap of track is worth different
    // amounts of time to a Hypercar and a GT3.
    const pace = known(r.avg5Sec) && r.avg5Sec > 0
      ? r.avg5Sec
      : known(r.bestLapSec) && r.bestLapSec > 0
        ? r.bestLapSec
        : 0;
    if (!pace) return dash;
    const sec = Math.abs(laps) * pace;
    return `${laps > 0 ? '−' : '+'}${sec.toFixed(1)}`;
  }

  // ── Timing sheet ─────────────────────────────────────────────────────────
  function renderTiming(standings) {
    if (!standings || !standings.length) {
      setCard(els.timing, `<p class="team-note">The timing sheet fills as the field appears.</p>`);
      return;
    }
    const anyVe = standings.some((r) => known(r.virtualEnergy));
    // Classes in the order their best-placed car runs overall.
    const byClass = new Map();
    for (const r of standings) {
      const cls = r.carClass || 'Unknown';
      if (!byClass.has(cls)) byClass.set(cls, []);
      byClass.get(cls).push(r);
    }
    const classes = Array.from(byClass.entries()).sort((a, b) => {
      const best = (rows) => Math.min(...rows.map((r) => (known(r.position) ? r.position : 999)));
      return best(a[1]) - best(b[1]);
    });

    // Our own car, the reference for the "vs Me" column. `isPlayer` follows the
    // broadcast focus, so in a team race it is our car whenever the camera has
    // not been panned away from it.
    const me = standings.find((r) => r.isPlayer) || null;

    // Every cell carries the name of its column. Fourteen columns is a
    // pit-wall monitor's sheet; on a phone it is 767px of table in a 340px
    // widget, and the half a driver actually reads — position, gap, last lap —
    // is the half that ends up off the screen. The names are the hook the
    // container queries in team-panel.css fold by, so the sheet SHEDS columns
    // as its box narrows instead of being cropped by one.
    const head = `
      <tr>
        <th data-col="p">P</th><th data-col="ovr">Ovr</th><th data-col="num">#</th>
        <th class="team-t__driver" data-col="driver">Driver</th>
        <th data-col="pit">Pit</th><th data-col="stops">Stops</th>
        <th data-col="last">Last</th><th data-col="best">Best</th><th data-col="avg">Avg 5</th>
        <th data-col="gap">Gap</th><th data-col="int">Int</th>${me ? '<th data-col="vsme">vs Me</th>' : ''}
        ${anyVe ? '<th data-col="ve">VE</th>' : ''}<th data-col="tyre">Tyre</th>
      </tr>`;
    const cols = (anyVe ? 13 : 12) + (me ? 1 : 0);

    const groups = classes.map(([cls, rows]) => {
      rows.sort((a, b) => {
        const ap = known(a.classPosition) ? a.classPosition : (known(a.position) ? a.position : 999);
        const bp = known(b.classPosition) ? b.classPosition : (known(b.position) ? b.position : 999);
        return ap - bp;
      });
      const color = CHARTS.classColor(cls);
      // The interval to the car ahead IN CLASS, which is the block this row is
      // being read inside. `gapToAheadSec` is the sim's gap to the next car
      // OVERALL — under a class subheader that is an interval to whichever
      // Hypercar happens to be sitting between two GT3s, which is not the
      // number the row appears to be claiming. Counted off track position for
      // the same reason the Gap column is.
      const intervals = rows.map((r, i) => {
        const prev = rows[i - 1];
        if (!prev) return dash;
        const a = progressOf(prev);
        const b = progressOf(r);
        if (a !== null && b !== null && a - b >= 1) return `+${(a - b).toFixed(1)}L`;
        return fmtGap(r.gapToAheadSec);
      });
      const body = rows.map((r, i) => {
        // A class leader has nobody to be behind; "+0.0" read as a real gap.
        const gap = r.classPosition === 1
          ? dash
          : known(r.classLapsBehindExact) && r.classLapsBehindExact >= 1
            ? fmtLapGap(r.classLapsBehindExact, r.classLapsBehind)
            : known(r.gapToClassLeaderSec)
              ? fmtGap(r.gapToClassLeaderSec)
              : fmtLapGap(r.classLapsBehindExact, r.classLapsBehind);
        // "Avg 5" over fewer than five laps is the heading overstating what it
        // knows — true for the first minutes of a session, after every stop and
        // after every driver swap. Mark it rather than hide it.
        const partial = known(r.avg5Sec) && known(r.avg5Laps) && r.avg5Laps < 5;
        const avg = partial
          ? `<span class="team-t__partial" title="mean of ${r.avg5Laps} lap${r.avg5Laps === 1 ? '' : 's'}, not 5">${fmtLap(r.avg5Sec)}<sup>${r.avg5Laps}</sup></span>`
          : fmtLap(r.avg5Sec);
        return `
        <tr class="${r.isPlayer ? 'team-t__me' : ''}">
          <td data-col="p">${fmt0(r.classPosition)}</td>
          <td class="team-t__dim" data-col="ovr">${fmt0(r.position)}</td>
          <td class="team-t__num" data-col="num">${r.carNumber != null ? esc(String(r.carNumber)) : ''}</td>
          <td class="team-t__driver" data-col="driver">${penaltyBadge(r)}${esc(r.driverName || '')}</td>
          <td data-col="pit">${pitCell(r)}</td>
          <td data-col="stops">${fmt0(r.pitStops)}</td>
          <td data-col="last">${fmtLap(r.lastLapSec)}</td>
          <td data-col="best">${fmtLap(r.bestLapSec)}</td>
          <td data-col="avg">${avg}</td>
          <td data-col="gap">${gap}</td>
          <td class="team-t__dim" data-col="int">${intervals[i]}</td>
          ${me ? `<td class="team-t__vsme" data-col="vsme">${fmtVsMe(r, me)}</td>` : ''}
          ${anyVe ? `<td data-col="ve">${known(r.virtualEnergy) ? `${Math.round(r.virtualEnergy * 100)}%` : dash}</td>` : ''}
          <td data-col="tyre">${r.tyreCompound ? esc(String(r.tyreCompound)).slice(0, 6) : dash}</td>
        </tr>`;
      }).join('');
      return `
        <tr class="team-t__class"><td colspan="${cols}">
          <span class="team-t__dot" style="background:${color}"></span>${esc(cls)} · ${rows.length}
        </td></tr>${body}`;
    }).join('');

    setCard(els.timing, `
      <div class="team-t__wrap"><table class="team-t">
        <thead>${head}</thead><tbody>${groups}</tbody>
      </table></div>
      <p class="team-note">Gap is to the class leader, Int to the car ahead in class,
      vs&nbsp;Me to your own car (− ahead of you, + behind). Lap gaps carry a decimal
      so they can be compared row to row — a whole-lap figure is floored per row and
      two of them cannot be subtracted. <span data-note="avg">A superscript on
      Avg&nbsp;5 means it is the mean of fewer than five laps.</span></p>`);
  }

  // ── Positions chart ──────────────────────────────────────────────────────
  function renderPositions() {
    if (!els.posCanvas) return;
    const h = viewHistory();
    const cars = h && h.cars ? h.cars : [];
    CHARTS.drawPositions(els.posCanvas, h, {
      mode: prefs.posMode,
      hidden: hiddenPos,
      colorOf: (c, i) => CHARTS.driverColor(i),
    });
    const legend = cars.map((c, i) => `
      <button type="button" class="team-chip" data-slot="${c.slotId}"
              data-off="${hiddenPos.has(c.slotId)}"
              style="--chip:${CHARTS.driverColor(i)}">${esc(shortName(c))}</button>`).join('');
    setCard(els.posLegend, legend || '');
    for (const btn of els.posMode.querySelectorAll('[data-posmode]')) {
      btn.setAttribute('data-active', String(btn.dataset.posmode === prefs.posMode));
    }
  }

  function shortName(car) {
    const n = String(car.name || '').trim();
    const last = n.split(/\s+/).pop() || n;
    return (last.length > 3 ? last.slice(0, 3) : last).toUpperCase() || `#${car.num || car.slotId}`;
  }

  // ── Strategy: fuel card ──────────────────────────────────────────────────
  function renderFuel(fuel) {
    if (!fuel) {
      setCard(els.fuel, `<p class="team-note">No fuel data in this session.</p>`);
      return;
    }
    const li = liveFuelInputs(fuel);
    const ve = li && li.ve;
    const u = ve ? '%' : 'L';

    const level = ve ? fuel.virtualEnergyPct : fuel.levelLiters;
    const lapsLeft = ve ? fuel.virtualEnergyLapsRemaining : fuel.lapsRemaining;
    const perLap = ve ? fuel.virtualEnergyPerLapPct : fuel.perLapAvgLiters;
    const delta = ve ? fuel.virtualEnergyDeltaPct : fuel.fuelDeltaLiters;
    const deltaKnown = known(perLap) && typeof delta === 'number' && Number.isFinite(delta);

    const warn = fuel.pitThisLap
      ? `<div class="fuel-warn">${icon('alert')}<span><b>PIT THIS LAP</b> — not enough ${fuel.pitThisLapReason === 'energy' ? 'virtual energy' : 'fuel'} to come around again.</span></div>`
      : '';

    setCard(els.fuel, `
      ${warn}
      <div class="fuel-hero">
        <div class="fuel-hero__label">${ve ? 'Virtual Energy' : 'Fuel on board'}</div>
        <div class="fuel-hero__value">${known(level) ? fmt1(level) : dash}<small>${u}</small></div>
        <div class="fuel-hero__sub">${known(lapsLeft) ? `≈ ${fmt1(lapsLeft)} laps in the tank` : 'consumption still learning'}</div>
      </div>
      <div class="fuel-tiles team-tiles--3">
        ${tile(`Per lap`, `${fmt2(perLap)}${known(perLap) ? u : ''}`)}
        ${tile('Laps to flag', fmt1(fuel.lapsToFinish))}
        ${tile('At the flag', deltaKnown ? `${delta >= 0 ? '+' : ''}${delta.toFixed(1)}${u}` : dash,
          deltaKnown ? { band: delta >= 0 ? 'ok' : 'bad', accent: true } : {})}
      </div>`);
  }

  /**
   * The pit parameters for OUR car, resolved the same way the Fuel tab does.
   *
   * The only identity needed is the car class, because a refuelling rate (and
   * its fixed per-stop part) and the tyre change time are properties of the
   * car and are fitted per class, never per track. A Virtual Energy class's
   * entry is already in percent per second measured from energy added. Live
   * telemetry speaks the corpus's own canonical class names (carClass.ts), so
   * `byCorpusClass` is the right door.
   *
   * The pit LANE is the circuit's. The session's `track` and `trackLengthM`
   * are the very two values every corpus stop was keyed on, so `liveTrackKey`
   * rebuilds that key and `byTrackKey` answers for any circuit with enough
   * race stops; anywhere else the lane stays the estimate.
   *
   * Everything is optional. No coefficients, no standings or a class nobody has
   * measured leaves the plan exactly as it was before: correct on fuel, and
   * simply unpriced.
   */
  function pitParamsForCar(standings, isVE, session) {
    if (!ENGINE) return null;
    const me = Array.isArray(standings) ? standings.find((r) => r.isPlayer) : null;
    const entry = me && me.carClass && COEFFS && COEFFS.byCorpusClass
      ? COEFFS.byCorpusClass[me.carClass]
      : null;
    const unitMatches = entry && entry.unit === (isVE ? 'pct' : 'l');
    const trackKey = session && session.track && session.trackLengthM > 1
      ? ENGINE.liveTrackKey(session.track, session.trackLengthM)
      : '';
    return ENGINE.pitParamsFor({
      // Hand the resolver only what it can honour: a class whose measured rate
      // is in the wrong unit must fall through to the estimate, not be reshaped.
      coeffs: COEFFS
        ? { byClass: unitMatches ? { live: entry } : {}, byTrackKey: COEFFS.byTrackKey, unresolved: {} }
        : null,
      classId: 'live',
      trackKey,
      useVirtualEnergy: !!isVE,
    });
  }

  // ── Strategy: remaining-race plan ────────────────────────────────────────
  function renderStrategy(fuel, standings, session) {
    const li = liveFuelInputs(fuel);
    if (!li) {
      setCard(els.strategy, `<p class="team-note">No fuel data in this session.</p>`);
      return;
    }
    if (!li.ready) {
      setCard(els.strategy, `<p class="team-note">Learning the car — the plan appears once a lap of consumption and the race remaining are known.</p>`);
      return;
    }
    const plan = PLANNER.planRemaining({
      level: li.level, tank: li.tank, perLap: li.perLap,
      lapsToGo: li.lapsToGo, safetyLaps: prefs.safetyLaps,
      pit: pitParamsForCar(standings, li.ve, session),
    });
    if (!plan) {
      setCard(els.strategy, `<p class="team-note">Waiting for a usable consumption figure.</p>`);
      return;
    }
    const u = li.unit;

    const headline = plan.stops === 0
      ? `<div class="team-headline team-band--ok">${icon('check')}No more stops — ${plan.marginNoStop >= 0 ? '+' : ''}${plan.marginNoStop}${u} at the flag</div>`
      : `<div class="team-headline">${icon('timer')}${plan.stops} stop${plan.stops === 1 ? '' : 's'} to the flag</div>`;

    const window_ = plan.stops > 0
      ? `<p class="team-note">Pit window: ${plan.windowEarliest > 0 ? `in ${plan.windowEarliest}–${plan.windowLatest} laps` : `within ${plan.windowLatest} lap${plan.windowLatest === 1 ? '' : 's'}`} · dry in ${plan.lapsInTank}.</p>`
      : '';

    const fillText = (fill) => (fill == null ? '' : (li.ve ? `to ${fill}${u}` : `+${fill}${u}`));
    const stints = plan.stints.map((st) => `
      <div class="fuel-stint">
        <span class="fuel-stint__badge">${st.index}</span>
        <span class="fuel-stint__name">${st.current ? 'This stint' : `Stint ${st.index}`}</span>
        ${st.short ? '<span class="fuel-stint__tag">Tank-limited</span>' : ''}
        <span class="fuel-stint__spacer"></span>
        <span class="fuel-stint__fill">${fillText(st.fill)}</span>
        <span class="fuel-stint__laps">${st.laps} laps</span>
        ${st.stop ? `<span class="fuel-stint__cost" title="Lane ${st.stop.laneSec}s + fuel ${st.stop.refuelSec}s${st.stop.tyreSec ? ` + tyres ${st.stop.tyreSec}s` : ''}">+${st.stop.totalSec}s</span>` : ''}
      </div>`).join('');

    // The time still to be spent in the pits. Worth its own line: it is the part
    // of the race nobody is driving. Say which parts of it are measured and
    // which are still the estimate.
    const measuredParts = [];
    const prov = plan.pitProvenance || {};
    if (prov.refuelRatePerSec && prov.refuelRatePerSec.source === 'measured') measuredParts.push('refuelling');
    if (prov.tyreChangeSec && prov.tyreChangeSec.source === 'measured') measuredParts.push('tyre time');
    if (prov.pitLaneLossSec && prov.pitLaneLossSec.source === 'measured') measuredParts.push('pit lane');
    const pitTime = plan.totalStopSec
      ? `<p class="team-note">Still to spend in the pits: ${fmtClock(plan.totalStopSec)}${
        measuredParts.length
          ? ` · ${measuredParts.join(', ')} measured from the shared corpus`
          : ' · refuelling rate is an estimate'}${
        prov.pitLaneLossSec && prov.pitLaneLossSec.source !== 'measured' ? ', pit lane estimated' : ''}.</p>`
      : '';

    const save = plan.saveTarget
      ? `<div class="fuel-alt fuel-alt--save" data-feasible="${plan.saveTarget.feasible}">
          ${icon('trending-up')}
          <div>
            <div class="fuel-alt__title">Save target <span class="fuel-alt__target">${plan.saveTarget.perLap}${u}/lap</span></div>
            <div class="fuel-alt__sub">Hit it and it's ${plan.saveTarget.stops === 0 ? 'no more stops' : `${plan.saveTarget.stops} stop${plan.saveTarget.stops === 1 ? '' : 's'}`} — a ${plan.saveTarget.savingPct}% save vs the current ${plan.perLap}${u}/lap${plan.saveTarget.savesSec ? `, worth ${plan.saveTarget.savesSec}s` : ''}${plan.saveTarget.feasible ? '' : ' · unrealistic by lift-and-coast alone'}.</div>
          </div>
        </div>`
      : '';

    const push = known(plan.pushCeiling) && plan.pushCeiling > plan.perLap
      ? `<p class="team-note">Room to push: up to ${plan.pushCeiling}${u}/lap costs one extra stop${plan.pushCostSec ? ` — about ${plan.pushCostSec}s` : ''}.</p>`
      : '';

    setCard(els.strategy, `${headline}${window_}<div class="fuel-stints">${stints}</div>${pitTime}${save}${push}`);
  }

  // ── Strategy: tyre plan ──────────────────────────────────────────────────
  const CORNER_LABELS = { fl: 'front-left', fr: 'front-right', rl: 'rear-left', rr: 'rear-right' };

  function renderTyrePlan(tyrePlan, fuel) {
    if (!tyrePlan) {
      setCard(els.tyreplan, `<p class="team-note">Wear rate appears after a couple of completed laps.</p>`);
      return;
    }
    const worst = tyrePlan.worstCorner;
    const rate = tyrePlan.ratePerLap[worst];
    const cliff = tyrePlan.lapsTo25;
    const li = liveFuelInputs(fuel);
    // The call an engineer actually wants: do the tyres outlast the fuel stint?
    let verdict = '';
    if (cliff != null && li && li.ready) {
      const fuelStint = Math.floor(li.level / li.perLap);
      verdict = cliff >= fuelStint
        ? `<div class="team-headline team-band--ok">${icon('check')}Tyres outlast the fuel stint (${cliff} vs ${fuelStint} laps)</div>`
        : `<div class="team-headline team-band--warn">${icon('alert')}${CORNER_LABELS[worst]} hits the cliff ~${cliff} laps in — before the fuel stop (~${fuelStint})</div>`;
    }
    const perCorner = ['fl', 'fr', 'rl', 'rr'].map((c) =>
      `${c.toUpperCase()} ${(tyrePlan.ratePerLap[c] * 100).toFixed(2)}%/lap`).join(' · ');
    setCard(els.tyreplan, `
      ${verdict}
      <div class="fuel-tiles team-tiles--3">
        ${tile('Worst corner', worst.toUpperCase(), { band: cliff != null && cliff < 10 ? 'warn' : 'ok' })}
        ${tile('Wear rate', `${(rate * 100).toFixed(2)}%/lap`)}
        ${tile('Laps to cliff', cliff != null ? String(cliff) : dash, cliff != null && cliff < 5 ? { band: 'bad' } : {})}
      </div>
      <p class="team-note">${perCorner}</p>
      <p class="team-note">Measured over the last laps (as of lap ${tyrePlan.asOfLap}); the cliff is 25% tread remaining.</p>`);
  }

  // ── Telemetry: tyres, car, weather, map, lap times ───────────────────────
  const CORNERS = [
    ['frontLeft', 'FL'], ['frontRight', 'FR'],
    ['rearLeft', 'RL'], ['rearRight', 'RR'],
  ];

  function wearBand(wear) {
    if (!known(wear)) return null;
    if (wear > 0.5) return 'ok';
    if (wear > 0.25) return 'warn';
    return 'bad';
  }

  /**
   * A tread temperature's colour on the same blue→red thermal ramp the
   * overlay's tyre widget uses (overlay/js/widgets/tyres.js rampColor) —
   * anchored on the sim's optimum so green lands on the window, falling back
   * to a fixed 35–105 °C sweep when no optimum is published. Continuous on
   * purpose: the first cut bucketed the stripes into three states around
   * optimal±12, and a GT3's liner spends whole stints inside one bucket, so
   * the stripes sat solid blue looking dead while the car's own tread map
   * visibly moved. '' when the temperature itself is unknown.
   */
  function rampColor(c, optimalC) {
    if (!known(c)) return '';
    const lo = known(optimalC) ? optimalC - 45 : 35;
    const hi = known(optimalC) ? optimalC + 25 : 105;
    let t = (c - lo) / (hi - lo);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return `hsl(${Math.round(210 * (1 - t))}, 85%, 52%)`;
  }

  /** Brake-disc heat. A working GT disc lives ~150–750 °C; below that it is
   *  cold carbon that won't bite, above it is cooking. */
  function brakeHeat(c) {
    if (!known(c)) return 'flat';
    if (c < 150) return 'cold';
    if (c > 750) return 'hot';
    return 'ok';
  }

  /**
   * One corner drawn as the wheel itself, concentric from the outside in:
   * a thin tread-remaining arc, the tyre (three tread stripes, oriented so the
   * inner shoulder faces the car's centreline), the brake disc coloured by its
   * temperature, and the pressure in the hub — the number the pit wall was
   * missing. `key` keeps the SVG mask id unique per corner.
   */
  function wheelSvg(t, key, rightSide) {
    const bands = [t.innerC, t.middleC, t.outerC];
    // Left-to-right stripes as drawn: the inner shoulder sits toward the car's
    // centreline, so left-side wheels read outer→inner and right-side wheels
    // inner→outer. No usable bands → paint the whole tread off the corner's
    // one temperature; no temperature at all → the CSS fallback grey.
    const stripes = bands.every(known)
      ? (rightSide ? bands : [...bands].reverse()).map((c) => rampColor(c, t.optimalTempC))
      : Array(3).fill(rampColor(t.tempC, t.optimalTempC));
    const C = 2 * Math.PI * 50;
    const wearKnown = known(t.wear);
    const wearLen = wearKnown ? Math.max(0.02, Math.min(1, t.wear)) * C : 0;
    const kpa = known(t.pressureKpa) ? String(Math.round(t.pressureKpa)) : dash;
    return `
      <svg class="team-wheel" viewBox="0 0 104 104" role="img"
           aria-label="tyre: ${kpa} kPa, ${degrees(t.tempC)}, brake ${degrees(t.brakeTempC)}">
        <defs>
          <mask id="team-tyremask-${key}">
            <circle cx="52" cy="52" r="45" fill="white"/>
            <circle cx="52" cy="52" r="28" fill="black"/>
          </mask>
        </defs>
        <g class="team-wheel__tread" mask="url(#team-tyremask-${key})">
          <rect x="4" y="4" width="30.6" height="96"${stripes[0] ? ` style="fill:${stripes[0]}"` : ''}/>
          <rect x="36.7" y="4" width="30.6" height="96"${stripes[1] ? ` style="fill:${stripes[1]}"` : ''}/>
          <rect x="69.4" y="4" width="30.6" height="96"${stripes[2] ? ` style="fill:${stripes[2]}"` : ''}/>
        </g>
        <circle class="team-wheel__rim" cx="52" cy="52" r="45"/>
        <circle class="team-wheel__rim" cx="52" cy="52" r="28"/>
        <circle class="team-wheel__weartrack" cx="52" cy="52" r="50"/>
        ${wearKnown ? `<circle class="team-wheel__weararc" data-band="${wearBand(t.wear)}" cx="52" cy="52" r="50"
          stroke-dasharray="${wearLen.toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 52 52)"/>` : ''}
        <circle class="team-wheel__disc" data-heat="${brakeHeat(t.brakeTempC)}" cx="52" cy="52" r="24"/>
        <circle class="team-wheel__hub" cx="52" cy="52" r="17"/>
        <text class="team-wheel__kpa" x="52" y="${known(t.pressureKpa) ? 55 : 57}" text-anchor="middle">${kpa}</text>
        ${known(t.pressureKpa) ? `<text class="team-wheel__unit" x="52" y="64" text-anchor="middle">kPa</text>` : ''}
      </svg>`;
  }

  function renderTyres(tyres) {
    if (!tyres) {
      setCard(els.tyres, `<p class="team-note">No tyre data — the shared-memory plugin publishes this only while the car is on track.</p>`);
      return;
    }
    const compounds = new Set(CORNERS.map(([k]) => tyres[k] && tyres[k].compound).filter(Boolean));
    const corners = CORNERS.map(([key, label]) => {
      const t = tyres[key];
      const right = key.endsWith('Right');
      if (!t) return `<div class="team-tyre"><div class="team-tyre__corner">${label}</div><div class="team-tyre__wear">${dash}</div></div>`;
      const band = wearBand(t.wear);
      // The Tyre temps widget's window: 18 °C under the optimum to 8 over.
      const inWindow = known(t.tempC) && known(t.optimalTempC)
        ? t.tempC - t.optimalTempC >= -18 && t.tempC - t.optimalTempC <= 8 : null;
      return `
        <div class="team-tyre${band ? ` team-band--${band}` : ''}${right ? ' team-tyre--right' : ''}">
          ${wheelSvg(t, key, right)}
          <div class="team-tyre__info">
            <div class="team-tyre__head">
              <span class="team-tyre__corner">${label}</span>
              ${inWindow != null ? `<span class="team-tyre__win" data-in="${inWindow}">${inWindow ? 'in window' : 'out of window'}</span>` : ''}
            </div>
            <span class="team-tyre__wear">${known(t.wear) ? `${(t.wear * 100).toFixed(1)}%` : dash}</span>
            <span class="team-tyre__cap">tyre left</span>
            <span class="team-tyre__temps">
              <b>${degrees(t.tempC)}</b>
              <i>${known(t.brakeTempC) ? `brake ${degreesU(t.brakeTempC)}` : ''}</i>
            </span>
          </div>
        </div>`;
    }).join('');
    setCard(els.tyres, `
      ${compounds.size ? `<p class="team-note">${esc(Array.from(compounds).join(' / '))} fitted · tread stripes face the car (inner shoulder inboard) · disc shows brake temp · hub is pressure</p>` : ''}
      <div class="team-tyres">${corners}</div>`);
  }

  /**
   * The Damage tile's text, matching the overlay damage widget's language:
   * the worst COMPONENT named with its severity — "FL susp 12%", "aero 13%" —
   * plus the sim's fix-all time. `worst` itself is a bare 0..1 fraction
   * (max across aero + the four suspension corners) and printing it raw is
   * exactly the "0.128665…" bug this replaces. Older relay rows may predate
   * the snapshot carrying `suspension`; without it the damage stays nameless.
   */
  const DMG_CORNERS = ['FL', 'FR', 'RL', 'RR'];
  function damageText(dmg) {
    if (!dmg) return dash;
    if (!dmg.hasDamage) return 'clean';
    const pct = (v) => `${Math.round(v * 100)}%`;
    let where = null;
    if (Array.isArray(dmg.suspension) && known(dmg.aero)) {
      let idx = -1;
      let max = dmg.aero;
      dmg.suspension.forEach((v, i) => {
        if (known(v) && v > max) { max = v; idx = i; }
      });
      where = idx < 0 ? `aero ${pct(dmg.aero)}` : `${DMG_CORNERS[idx]} susp ${pct(max)}`;
    } else if (known(dmg.worst)) {
      where = `worst ${pct(dmg.worst)}`;
    } else {
      where = 'damage';
    }
    const secs = known(dmg.repairSeconds) && dmg.repairSeconds > 0
      ? ` · ${fmt0(dmg.repairSeconds)}s` : '';
    return `${esc(where)}${secs}`;
  }

  function renderTelemetry(car) {
    if (!car) { setCard(els.telemetry, ''); return; }
    const gearText = !known(car.gear) && car.gear !== 0 && car.gear !== -1 ? dash
      : car.gear === 0 ? 'N' : car.gear === -1 ? 'R' : String(car.gear);
    const tyres = car.tyres;
    const worstWear = tyres
      ? Math.min(...CORNERS.map(([k]) => (tyres[k] && known(tyres[k].wear) ? tyres[k].wear : Infinity)))
      : Infinity;
    const pitPhase = car.pit && car.pit.phase && car.pit.phase !== 'none' ? car.pit.phase : null;
    const pitText = pitPhase
      ? (car.pit.working ? `stopped ${fmt0(car.pit.elapsedSec)}s` : pitPhase)
      : (car.inPit ? 'in pit lane' : 'on track');
    const dmg = car.damage;
    const dmgText = damageText(dmg);
    setCard(els.telemetry, `
      <div class="fuel-tiles team-tiles--4">
        ${tile('Speed', known(car.speedKph) ? `${car.speedKph} km/h` : dash)}
        ${tile('RPM', known(car.rpm) ? `${car.rpm}` : dash)}
        ${tile('Gear', gearText)}
        ${tile('Tyre life', Number.isFinite(worstWear) ? `${Math.round(worstWear * 100)}%` : dash,
          Number.isFinite(worstWear) ? { band: wearBand(worstWear) } : {})}
        ${tile('Pit status', esc(pitText), pitPhase || car.inPit ? { band: 'warn' } : { band: 'ok' })}
        ${tile('Pit limiter', car.pit && car.pit.limiterOn != null ? (car.pit.limiterOn ? 'ON' : 'OFF') : dash,
          car.pit && car.pit.limiterOn ? { band: 'warn' } : {})}
        ${tile('Damage', dmgText, dmg && dmg.hasDamage ? { band: 'bad' } : { band: 'ok' })}
        ${car.hybrid && known(car.hybrid.chargeFraction)
          ? tile('Hybrid', `${Math.round(car.hybrid.chargeFraction * 100)}%`)
          : tile('Position', `${known(car.classPosition) ? `P${car.classPosition}` : dash} <small>in class</small>`)}
      </div>
      <div class="fuel-tiles team-tiles--3">
        ${tile('Last lap', fmtLap(car.lap && car.lap.last))}
        ${tile('Best lap', fmtLap(car.lap && car.lap.best))}
        ${tile('Pit stops', fmt0(car.pitStops))}
      </div>`);
  }

  /**
   * Setup on the car: the file the driver loaded, whether it has been edited
   * since it was saved, and the headline values (telemetry/setupOnCar.ts via
   * the relay). In team view it is also checked against the setup loaded on
   * THIS PC — the next driver's "have I got the right one?" before a swap.
   */
  function renderSetup(s) {
    const su = s && s.car && s.car.setup;
    if (!su) {
      const why = s && s.source && s.source !== 'lmu'
        ? 'Le Mans Ultimate only for now.'
        : teamView()
          ? 'Nothing reported yet. It shows once the driver is in LMU on the latest Apex.'
          : "Nothing read yet. It shows a few seconds after LMU's garage answers.";
      setCard(els.setup, `<p class="team-note">${why}</p>`);
      return;
    }
    // Team view only: compare with the setup loaded on this PC, when it is the
    // same car. The fingerprint decides "same"; the headline rows say where.
    const mineSu = teamView() && snap && snap.car ? snap.car.setup : null;
    const comparable = !!(mineSu && mineSu.fp && su.fp && (!mineSu.car || !su.car || mineSu.car === su.car));
    const mineBy = new Map(comparable ? (mineSu.key || []).map((k) => [k.label, k.value]) : []);
    const differs = (k) => mineBy.has(k.label) && mineBy.get(k.label) !== k.value;

    let verdict = '';
    if (comparable && mineSu.fp === su.fp) {
      const alias = mineSu.name && mineSu.name !== su.name ? ` (yours is called ${esc(mineSu.name)})` : '';
      verdict = `<div class="team-headline team-band--ok">${icon('check')}Same setup as the one loaded on your PC${alias}</div>`;
    } else if (comparable) {
      const n = (su.key || []).filter(differs).length;
      verdict = `<div class="team-headline team-band--warn">${icon('alert')}Not the setup loaded on your PC${n ? ` · ${n} value${n === 1 ? '' : 's'} below differ` : ''}</div>`;
    }

    const name = su.name ? esc(su.name) : 'Unnamed setup';
    const where = [su.folder, su.car].filter(Boolean).map(esc).join(' · ');
    let edited = '';
    if (su.edited) {
      const rows = (su.changes || []).map((c) =>
        `<li><span>${esc(c.label)}</span><span>${esc(c.from)} → <b>${esc(c.to)}</b></span></li>`).join('');
      const more = su.moreChanges ? `<li><span>+ ${fmt0(su.moreChanges)} more</span><span></span></li>` : '';
      edited = `
        <div class="team-headline team-band--warn">${icon('alert')}Edited since it was saved</div>
        <p class="team-note">Loading ${name} will not give you this car${rows ? ':' : '.'}</p>
        ${rows ? `<ul class="team-setup__changes">${rows}${more}</ul>` : ''}`;
    }
    const keys = (su.key || []).map((k) => {
      const d = differs(k);
      return `<div class="team-setup__row${d ? ' team-band--warn' : ''}"><dt>${esc(k.label)}</dt><dd>${esc(k.value)}${d ? ` <small>yours ${esc(mineBy.get(k.label))}</small>` : ''}</dd></div>`;
    }).join('');
    setCard(els.setup, `
      ${verdict}
      <div class="team-setup__name">${name}</div>
      ${where ? `<p class="team-note">${where}</p>` : ''}
      ${edited}
      ${keys ? `<dl class="team-setup__grid">${keys}</dl>` : ''}`);
  }

  /** LMU's coarse sky states, in pit-wall words. */
  const SKY_WORDS = {
    clear: 'Clear',
    partlyCloudy: 'Part cloudy',
    overcast: 'Overcast',
    lightRain: 'Light rain',
    rain: 'Rain',
    storm: 'Storm',
  };

  function renderWeather(w) {
    if (!w) { setCard(els.weather, `<p class="team-note">No weather data.</p>`); return; }

    const rainNow = known(w.rainIntensity) && w.rainIntensity > 0;
    const wetPct = known(w.trackWetness) && w.trackWetness > 0.005
      ? Math.round(w.trackWetness * 100)
      : null;
    const surface = w.trackCondition
      ? `${esc(w.trackCondition)}${wetPct != null ? ` <small>${wetPct}%</small>` : ''}`
      : dash;
    const surfaceBand = !w.trackCondition
      ? {}
      : w.trackCondition === 'DRY' ? { band: 'ok' } : { band: 'warn' };

    const notes = [];
    if (w.trackTrend === 'drying') notes.push('track is drying');
    else if (w.trackTrend === 'wetting') notes.push('track is getting wetter');
    if (known(w.trackSpread) && w.trackSpread > 0.15) notes.push('uneven surface — wet and dry patches');

    const slots = (w.forecast || []).map((f) => {
      const when = f.label || (f.minutesAhead === 0 ? 'NOW'
        : known(f.minutesAhead) ? `+${f.minutesAhead}m` : dash);
      const chance = known(f.rainChance) ? Math.round(f.rainChance * 100) : null;
      const meta = [
        known(f.windKph) && f.windKph > 0 ? `wind ${Math.round(f.windKph)} kph` : null,
        known(f.humidityPct) && f.humidityPct > 0 ? `hum ${Math.round(f.humidityPct)}%` : null,
      ].filter(Boolean).join('<br>');
      return `
        <div class="team-wx" data-rain="${chance != null && chance >= 50}">
          <div class="team-wx__when">${esc(when)}</div>
          <div class="team-wx__sky">${SKY_WORDS[f.sky] ? esc(SKY_WORDS[f.sky]) : dash}</div>
          <div class="team-wx__temp">${degrees(known(f.trackTempC) ? f.trackTempC : f.airTempC)}</div>
          <div class="team-wx__chance">${chance != null ? `${chance}%` : dash}</div>
          <div class="team-wx__bar"><span style="width:${known(f.rainIntensity) ? Math.round(f.rainIntensity * 100) : 0}%"></span></div>
          ${meta ? `<div class="team-wx__meta">${meta}</div>` : ''}
        </div>`;
    }).join('');

    setCard(els.weather, `
      <div class="fuel-tiles team-tiles--4">
        ${tile('Air', degreesU(w.ambientTempC))}
        ${tile('Track', degreesU(w.trackTempC))}
        ${tile('Rain', rainNow ? `${Math.round(w.rainIntensity * 100)}%` : 'Dry', rainNow ? { band: 'warn' } : {})}
        ${tile('Surface', surface, surfaceBand)}
      </div>
      ${notes.length ? `<p class="team-note">${notes.map(esc).join(' · ')}</p>` : ''}
      ${slots ? `<div class="team-wxrow">${slots}</div>` : ''}`);
  }

  function renderMap() {
    if (!els.mapCanvas) return;
    const s = viewSnap();
    const tm = s && s.trackMap;
    const rows = s && s.standings ? s.standings : [];
    const classBySlot = new Map(rows.map((r) => [r.slotId, r.carClass]));
    // Our entry while a teammate drives it: no map car is the player then, so
    // the row is what says which dot is ours (see CHARTS.ourMapCar).
    const teamRow = rows.find((r) => r.teammateDriving === true);
    const progressText = tm && !tm.ready && known(tm.progress) && tm.progress > 0
      ? `Learning the track — ${Math.round(tm.progress * 100)}%`
      : undefined;
    CHARTS.drawTrackMap(
      els.mapCanvas,
      viewShape(),
      tm ? tm.cars : [],
      (slotId) => classBySlot.get(slotId) || '',
      { progressText, teamSlotId: teamRow ? teamRow.slotId : null, sectors: tm ? tm.sectors : null },
    );
  }

  function laptimeSelection(cars) {
    const byName = new Set(prefs.laptimeSel);
    let sel = new Set(cars.filter((c) => byName.has(c.name)).map((c) => c.slotId));
    if (!sel.size) {
      // Default: our car and its class rivals, capped to keep the chart legible.
      const me = cars.find((c) => c.isPlayer);
      const cls = me ? me.cls : '';
      for (const c of cars) {
        if (sel.size >= 6) break;
        if (c.isPlayer || (cls && c.cls === cls)) sel.add(c.slotId);
      }
    }
    return sel;
  }

  function renderLaptimes() {
    if (!els.laptimeCanvas) return;
    const h = viewHistory();
    const cars = h && h.cars ? h.cars : [];
    const sel = laptimeSelection(cars);
    CHARTS.drawLapTimes(els.laptimeCanvas, h, {
      selected: sel,
      colorOf: (c, i) => CHARTS.driverColor(i),
    });
    const legend = cars.map((c, i) => `
      <button type="button" class="team-chip" data-ltslot="${c.slotId}" data-ltname="${esc(c.name)}"
              data-off="${!sel.has(c.slotId)}"
              style="--chip:${CHARTS.driverColor(i)}">${esc(shortName(c))}</button>`).join('');
    setCard(els.laptimeLegend, legend || '');
  }

  // ── Age pill — the page must wear its data age visibly ──────────────────
  // Seconds roll up into minutes, hours and days: a relay left over from last
  // week read "STALE 9795436s", which looked broken rather than old.
  function fmtAge(sec) {
    const s = Math.max(0, Math.round(sec));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    if (s < 86400) return `${Math.floor(s / 3600)} h`;
    return `${Math.floor(s / 86400)} d`;
  }

  function renderAge() {
    if (!els.age) return;
    els.age.hidden = false;
    if (teamView()) {
      const a = relay && relay.active;
      if (!a || !relay.at) {
        els.age.dataset.state = 'none';
        els.age.textContent = relay && relay.error ? 'RELAY ERROR' : 'NO TEAM DATA';
        // The reason, not just the fact — "signed out" and "nobody driving"
        // look the same on the pill and want completely different actions.
        els.age.title = relay && relay.error ? String(relay.error) : '';
        return;
      }
      // Age of the data itself: server-reported age at read time, plus the
      // time since that read landed here.
      const ageSec = Math.max(0, (Date.now() - relay.at) / 1000 + (a.ageSec || 0));
      if (ageSec > 12) {
        els.age.dataset.state = 'stale';
        els.age.textContent = `STALE ${fmtAge(ageSec)}`;
      } else {
        els.age.dataset.state = 'live';
        els.age.textContent = `RELAY · ${(a.name || 'TEAM').toUpperCase()}`;
      }
      return;
    }
    if (!snap) {
      els.age.dataset.state = 'none';
      els.age.textContent = 'NO DATA';
      // The empty state below already says there is nothing yet; a NO DATA
      // pill beside the title only repeats it.
      els.age.hidden = true;
      return;
    }
    const ageSec = Math.max(0, (Date.now() - snap.at) / 1000);
    if (ageSec > 5) {
      els.age.dataset.state = 'stale';
      els.age.textContent = `STALE ${fmtAge(ageSec)}`;
    } else if (!snap.connected) {
      els.age.dataset.state = 'demo';
      els.age.textContent = 'DEMO FEED';
    } else {
      els.age.dataset.state = 'live';
      els.age.textContent = 'LIVE';
    }
  }

  // ── Crew card (Phase 2) ──────────────────────────────────────────────────
  const DOWNLOAD_URL = 'https://github.com/Lilybankai/apex-aio-releases/releases/latest';
  let crewMsg = null; // {kind: 'ok'|'err', text} — one-shot feedback line
  let crewBusy = false;
  let showJoinForm = false; // "Join another" toggles the code form back in

  function activeTeam() {
    if (!cloud || !Array.isArray(cloud.teams)) return null;
    return cloud.teams.find((t) => t.id === cloud.activeTeamId) || null;
  }

  function publishStatusText() {
    if (!cloud) return null;
    switch (cloud.publishStatus) {
      case 'publishing':
        // Same relay, two audiences: a team we are in, or only the browser
        // pit wall at aio.apexandchillracing.co.uk (no team selected).
        return cloud.publishTarget === 'web'
          ? { state: 'publishing', text: 'relaying your car to the web pit wall' }
          : { state: 'publishing', text: 'relaying your car to the team' };
      case 'waiting': return { state: 'waiting', text: 'relay armed — publishes while you drive' };
      case 'error': return { state: 'error', text: `relay: ${cloud.publishError || 'error'}` };
      default: return null;
    }
  }

  function renderCrew() {
    if (!els.crew) return;
    if (!cloud) { setCard(els.crew, ''); els.crew.hidden = true; return; }
    // Folded away by default — the crew is set up once a season and the board
    // is needed all race. The exception is a driver with no team yet: hiding
    // the only join/create form behind a button would hide the feature.
    const mustShow = !cloud.signedIn || !(cloud.teams || []).length;
    els.crew.hidden = !(prefs.crewOpen || mustShow);

    if (!cloud.signedIn) {
      setCard(els.crew, `<p class="team-note">Sign in to create or join a team — the pit wall can then follow whoever is in the car.</p>`);
      return;
    }

    const teams = cloud.teams || [];
    const msg = crewMsg
      ? `<div class="team-crew__msg" data-kind="${crewMsg.kind}">${esc(crewMsg.text)}</div>` : '';

    if (!teams.length) {
      setCard(els.crew, `
        <p class="team-note">A team shares one pit wall: whoever is in the car, everyone else sees their timing, fuel and tyres live.</p>
        <div class="team-crew__forms">
          <div class="team-crew__form field">
            <div>
              <span class="field__label">Create a team</span>
              <input class="field__input" data-crewfield="name" maxlength="40" placeholder="Team name" aria-label="Team name" />
            </div>
            <button type="button" class="btn btn--accent btn--sm" data-crew="create">Create</button>
          </div>
          <div class="team-crew__form field">
            <div>
              <span class="field__label">Join with a code</span>
              <input class="field__input" data-crewfield="code" maxlength="10" placeholder="APX-XXXXXX" spellcheck="false" aria-label="Invite code" />
            </div>
            <button type="button" class="btn btn--ghost btn--sm" data-crew="join">Join</button>
          </div>
        </div>
        ${msg}`);
      return;
    }

    const team = activeTeam() || teams[0];
    const isOwner = team.role === 'owner';
    const drivingId = teamView() && relay && relay.active ? relay.active.userId : null;
    const onlineIds = new Set(
      (relay && relay.sources ? relay.sources : [])
        .filter((s) => (s.ageSec || 0) < 30).map((s) => s.userId),
    );

    const picker = teams.length > 1
      ? `<select class="field__input team-crew__select" data-crew="pick" aria-label="Active team">
          ${teams.map((t) => `<option value="${t.id}" ${t.id === team.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select>`
      : `<span class="team-crew__name">${esc(team.name)}</span>`;

    const members = (team.members || []).map((m) => `
      <span class="team-member" data-driving="${m.user_id === drivingId}" data-online="${onlineIds.has(m.user_id)}">
        <span class="team-member__dot"></span>${esc(m.name)}
        ${m.role === 'owner' ? '<span class="team-member__role">OWNER</span>' : ''}
        ${isOwner && m.role !== 'owner'
          ? `<button type="button" class="team-member__kick" data-crew="kick" data-user="${m.user_id}" data-name="${esc(m.name)}" title="Remove from team">✕</button>`
          : ''}
      </span>`).join('');

    const status = publishStatusText();

    setCard(els.crew, `
      <div class="team-crew__row">
        ${picker}
        <span class="team-crew__code">
          <span class="team-crew__codeval">${esc(team.invite_code || '')}</span>
          <button type="button" class="btn btn--ghost btn--sm" data-crew="copy">Copy code</button>
          <button type="button" class="btn btn--ghost btn--sm" data-crew="share">Share invite</button>
          ${isOwner ? '<button type="button" class="btn btn--ghost btn--sm" data-crew="rotate" title="Invalidate the old code and issue a new one">New code</button>' : ''}
        </span>
        <span class="team-crew__spacer"></span>
        ${status ? `<span class="team-crew__status" data-state="${status.state}">${esc(status.text)}</span>` : ''}
        <button type="button" class="btn btn--ghost btn--sm" data-crew="joinmore" title="Join another team with a code">Join another</button>
        <button type="button" class="btn btn--ghost btn--sm btn--danger" data-crew="leave">Leave</button>
      </div>
      <div class="team-crew__members">${members}</div>
      ${showJoinForm ? `
        <div class="team-crew__forms" style="margin-top:10px">
          <div class="team-crew__form field">
            <input class="field__input" data-crewfield="code" maxlength="10" placeholder="APX-XXXXXX" spellcheck="false" aria-label="Invite code" />
            <button type="button" class="btn btn--ghost btn--sm" data-crew="join">Join</button>
          </div>
        </div>` : ''}
      ${msg}`);
  }

  function setCrewMsg(kind, text) {
    crewMsg = text ? { kind, text } : null;
    lastHtml.delete(els.crew);
    renderCrew();
  }

  async function crewOp(run, okText) {
    if (crewBusy) return;
    crewBusy = true;
    try {
      const res = await run();
      if (res && res.ok === false) setCrewMsg('err', res.error || 'That did not work.');
      else setCrewMsg('ok', okText || '');
    } catch (err) {
      setCrewMsg('err', err.message);
    } finally {
      crewBusy = false;
    }
  }

  function shareMessage(team) {
    return [
      `Join "${team.name}" on Apex AIO System 🏁`,
      `1. Install the app: ${DOWNLOAD_URL}`,
      `2. Create your account in the app (each seat needs its own subscription)`,
      `3. Team tab → Join with a code → ${team.invite_code}`,
    ].join('\n');
  }

  /*
   * Ask before a crew change with the app's own dialog (window.apexConfirm,
   * control-panel.js). window.confirm's native box leaves Electron's page
   * deaf to the keyboard on Windows once it closes, so after "Leave" the
   * "Join with a code" box took clicks but no typing until a refresh. The web
   * pit wall has no apexConfirm and keeps the browser's confirm, which is fine
   * there.
   */
  function confirmCrew(message, okLabel) {
    if (typeof window.apexConfirm === 'function') {
      return window.apexConfirm({ title: 'Team', message, okLabel });
    }
    return Promise.resolve(window.confirm(message));
  }

  async function onCrewClick(e) {
    const btn = e.target.closest('[data-crew]');
    if (!btn) return;
    const team = activeTeam() || (cloud && cloud.teams && cloud.teams[0]) || null;
    switch (btn.dataset.crew) {
      case 'create': {
        const input = els.crew.querySelector('[data-crewfield="name"]');
        void crewOp(() => window.apex.teamCreate(input ? input.value : ''), 'Team created — share the code with your crew.');
        break;
      }
      case 'join': {
        const input = els.crew.querySelector('[data-crewfield="code"]');
        showJoinForm = false;
        void crewOp(() => window.apex.teamJoin(input ? input.value : ''), 'Joined!');
        break;
      }
      case 'joinmore':
        showJoinForm = !showJoinForm;
        lastHtml.delete(els.crew);
        renderCrew();
        break;
      case 'copy':
        if (team) {
          navigator.clipboard.writeText(team.invite_code || '').then(
            () => setCrewMsg('ok', 'Code copied.'),
            () => setCrewMsg('err', 'Could not copy — select the code and copy it manually.'),
          );
        }
        break;
      case 'share':
        if (team) {
          navigator.clipboard.writeText(shareMessage(team)).then(
            () => setCrewMsg('ok', 'Invite message copied — paste it in your team Discord.'),
            () => setCrewMsg('err', 'Could not copy — select the code and copy it manually.'),
          );
        }
        break;
      case 'rotate':
        if (team && await confirmCrew('Issue a new invite code? The old one stops working.', 'New code')) {
          void crewOp(() => window.apex.teamRotateCode(team.id), 'New code issued.');
        }
        break;
      case 'leave':
        if (team && await confirmCrew(`Leave "${team.name}"?${team.role === 'owner' ? ' Ownership passes to the longest-serving member (or the team is deleted if you are the last one).' : ''}`, 'Leave')) {
          void crewOp(() => window.apex.teamLeave(team.id), 'Left the team.');
        }
        break;
      case 'kick':
        if (team && await confirmCrew(`Remove ${btn.dataset.name || 'this member'} from the team?`, 'Remove')) {
          void crewOp(() => window.apex.teamRemoveMember(team.id, btn.dataset.user), 'Removed.');
        }
        break;
    }
  }

  function onCrewChange(e) {
    const sel = e.target.closest('[data-crew="pick"]');
    if (!sel) return;
    void window.apex.teamSetActive(sel.value);
  }

  // ── Source toggle ────────────────────────────────────────────────────────
  function updateSourceSeg() {
    if (!els.source) return;
    const inTeam = !!(cloud && cloud.signedIn && cloud.teams && cloud.teams.length);
    els.source.hidden = !inTeam;
    if (!inTeam && prefs.source === 'team') setSource('my');
    for (const btn of els.source.querySelectorAll('[data-teamsource]')) {
      btn.setAttribute('data-active', String(btn.dataset.teamsource === prefs.source));
    }
  }

  function setSource(source) {
    const next = source === 'team' ? 'team' : 'my';
    if (prefs.source === next) return;
    prefs.source = next;
    savePrefs();
    // The relay poll runs only while the pit wall is actually watching it.
    if (visible && !planOpen) void window.apex.teamWatch(next === 'team');
    // Chart canvases keyed to the other source's data must repaint.
    lastHtml.clear();
    updateSourceSeg();
    renderAll();
    renderCrew();
  }

  // ── The board ───────────────────────────────────────────────────────────
  /**
   * The widget catalogue. `id` matches the `data-widget` on the shell in
   * index.html and the key in every preset below; `min` is the smallest box
   * the content stays honest in (a timing sheet three columns wide is not a
   * timing sheet). Order here is the order of the Board menu, and the reading
   * order a narrow panel falls back to.
   */
  const WIDGETS = [
    { id: 'timing', title: 'Timing', icon: 'list-ordered', min: { w: 4, h: 6 },
      render: (s) => renderTiming(s.standings) },
    { id: 'map', title: 'Track map', icon: 'circuit', min: { w: 3, h: 6 },
      render: () => renderMap() },
    { id: 'fuel', title: 'Fuel & energy', icon: 'fuel', min: { w: 3, h: 6 },
      render: (s) => renderFuel(s.fuel) },
    { id: 'strategy', title: 'Strategy to the flag', icon: 'target', min: { w: 3, h: 5 },
      render: (s) => renderStrategy(s.fuel, s && s.standings, s && s.session) },
    { id: 'tyreplan', title: 'Tyre plan', icon: 'timer', min: { w: 3, h: 5 },
      render: (s) => renderTyrePlan(s.tyrePlan, s.fuel) },
    { id: 'tyres', title: 'Tyres & brakes', icon: 'tyre', min: { w: 3, h: 7 },
      render: (s) => renderTyres(s.car && s.car.tyres) },
    { id: 'telemetry', title: 'Car', icon: 'gauge', min: { w: 2, h: 4 },
      render: (s) => renderTelemetry(s.car) },
    { id: 'setup', title: 'Setup on the car', icon: 'sliders-horizontal', min: { w: 3, h: 5 },
      render: (s) => renderSetup(s) },
    { id: 'weather', title: 'Weather', icon: 'cloud-rain', min: { w: 4, h: 7 },
      render: (s) => renderWeather(s.weather) },
    { id: 'positions', title: 'Position changes', icon: 'trending-up', min: { w: 3, h: 6 },
      render: () => renderPositions() },
    { id: 'laptimes', title: 'Lap times', icon: 'clock', min: { w: 3, h: 5 },
      render: () => renderLaptimes() },
  ];
  const WIDGET = new Map(WIDGETS.map((w) => [w.id, w]));

  /**
   * The stock boards, on the engine's 12 columns. These are what the four
   * sub-tabs became: a driver who lived in the old Strategy tab picks
   * "Strategist" and has the same three cards at the top of the screen — with
   * the rest of the race still visible underneath instead of one click away.
   */
  const PRESETS = {
    engineer: {
      timing: { x: 0, y: 0, w: 7, h: 17 },
      map: { x: 7, y: 0, w: 5, h: 10 },
      fuel: { x: 7, y: 10, w: 5, h: 7 },
      tyres: { x: 0, y: 17, w: 4, h: 9 },
      telemetry: { x: 4, y: 17, w: 3, h: 9 },
      strategy: { x: 7, y: 17, w: 5, h: 9 },
      positions: { x: 0, y: 26, w: 7, h: 10 },
      laptimes: { x: 7, y: 26, w: 5, h: 10 },
      weather: { x: 0, y: 36, w: 7, h: 8 },
      tyreplan: { x: 7, y: 36, w: 5, h: 8 },
      setup: { x: 0, y: 44, w: 5, h: 10 },
    },
    strategy: {
      fuel: { x: 0, y: 0, w: 4, h: 9 },
      strategy: { x: 4, y: 0, w: 4, h: 9 },
      tyreplan: { x: 8, y: 0, w: 4, h: 9 },
      timing: { x: 0, y: 9, w: 7, h: 17 },
      tyres: { x: 7, y: 9, w: 5, h: 9 },
      weather: { x: 7, y: 18, w: 5, h: 8 },
      map: { x: 0, y: 26, w: 6, h: 10 },
      laptimes: { x: 6, y: 26, w: 6, h: 10 },
      telemetry: { x: 0, y: 36, w: 4, h: 9 },
      positions: { x: 4, y: 36, w: 8, h: 9 },
      setup: { x: 0, y: 45, w: 5, h: 10 },
    },
    telemetry: {
      map: { x: 0, y: 0, w: 6, h: 14 },
      tyres: { x: 6, y: 0, w: 4, h: 10 },
      telemetry: { x: 10, y: 0, w: 2, h: 10 },
      weather: { x: 6, y: 10, w: 6, h: 8 },
      timing: { x: 0, y: 14, w: 6, h: 11 },
      fuel: { x: 6, y: 18, w: 3, h: 7 },
      strategy: { x: 9, y: 18, w: 3, h: 7 },
      tyreplan: { x: 0, y: 25, w: 4, h: 10 },
      laptimes: { x: 4, y: 25, w: 8, h: 10 },
      positions: { x: 0, y: 35, w: 12, h: 9 },
      setup: { x: 0, y: 44, w: 5, h: 10 },
    },
  };

  let board = null;
  let boardRender = 0;

  /** Paint the widgets that are actually on the board, and only those. */
  function renderBoard(s) {
    const ids = board ? board.visible() : WIDGETS.map((w) => w.id);
    for (const id of ids) {
      const w = WIDGET.get(id);
      if (w) w.render(s);
    }
  }

  /**
   * A move or a resize changes a canvas's box, and the painters size
   * themselves from that box — so the charts have to be repainted after the
   * board settles. Trailing-edge only, and longer than the 160 ms card
   * transition, so a drag across the screen costs one repaint at the end
   * rather than one per frame.
   */
  function boardSettled() {
    clearTimeout(boardRender);
    boardRender = setTimeout(() => {
      const s = viewSnap();
      if (visible && s) renderBoard(s);
    }, 200);
  }

  /** The Board menu: which preset is in force, and which widgets are on. */
  function renderBoardMenu() {
    // Toggling a widget changes the menu's height, which can push it off the
    // bottom of a phone; re-place it whenever its contents change.
    if (els.boardMenu && !els.boardMenu.hidden) requestAnimationFrame(placeBoardMenu);
    if (!els.widgetList || !board) return;
    const name = board.presetName();
    for (const btn of els.presets.querySelectorAll('[data-preset]')) {
      btn.setAttribute('data-active', String(btn.dataset.preset === name));
    }
    setCard(els.widgetList, WIDGETS.map((w) => `
      <button type="button" class="team-menu__item" data-widget-toggle="${w.id}"
              data-on="${board.isOn(w.id)}" aria-pressed="${board.isOn(w.id)}">
        ${icon(w.icon)}<span>${esc(w.title)}</span><span class="team-menu__sw"></span>
      </button>`).join(''));
  }

  /**
   * Keep the open Board menu inside the window.
   *
   * The menu hangs off the RIGHT edge of its button, which is right while the
   * button is where it was designed to be — the right end of the header strip.
   * On a phone the strip wraps and the button lands near the LEFT edge, and a
   * 330px panel hung off it then sits 170px off the side of the screen: the
   * whole menu, invisible, with no scrollbar to reach it. Nothing about that
   * depends on a width a media query could name — a long circuit name wraps
   * the strip on a tablet too — so the menu is measured after it is shown and
   * pushed back inside by however much it missed by.
   */
  function placeBoardMenu() {
    const m = els.boardMenu;
    if (!m || m.hidden) return;
    m.style.right = '';
    m.style.maxHeight = '';
    const pad = 10;
    const doc = document.documentElement;
    const vw = doc.clientWidth;
    const box = m.getBoundingClientRect();
    // `right: 0` is relative to the button, so a negative right shifts the
    // menu towards the right of the screen and a positive one towards the left.
    if (box.left < pad) m.style.right = `${Math.round(box.left - pad)}px`;
    else if (box.right > vw - pad) m.style.right = `${Math.round(box.right - vw + pad)}px`;
    // And it may only be as tall as the room under the button it opened from:
    // a phone held sideways has 390px of screen and the widget list is longer
    // than that, so the list scrolls inside the menu rather than the last few
    // widgets falling off the bottom of the world.
    const room = doc.clientHeight - box.top - pad;
    if (room > 160 && box.height > room) m.style.maxHeight = `${Math.round(room)}px`;
  }

  function setBoardMenu(open) {
    if (!els.boardMenu) return;
    els.boardMenu.hidden = !open;
    els.boardToggle.setAttribute('aria-expanded', String(!!open));
    if (open) {
      renderBoardMenu();
      placeBoardMenu();
    }
  }

  function setCrewOpen(open) {
    prefs.crewOpen = !!open;
    savePrefs();
    if (els.crewToggle) els.crewToggle.setAttribute('aria-expanded', String(prefs.crewOpen));
    renderCrew();
  }

  function renderAll() {
    if (planOpen) return;
    renderAge();
    const s = viewSnap();
    const has = !!s;
    if (els.empty) els.empty.hidden = has;
    if (els.live) els.live.hidden = !has;
    if (!has) {
      // A titled strip rather than an empty bar: the session fills it later.
      setCard(els.session, '<span class="team-hud__track">Team pit wall</span>');
      return;
    }
    renderSession(s.session);
    renderBoard(s);
  }

  // ── Wiring ──────────────────────────────────────────────────────────────
  // Temperature unit. The memo below caches markup, so a unit change has to
  // clear it or the cards would keep whichever unit they were last built with
  // until a number underneath them happened to move.
  const applyTempUnit = (settings) => {
    const next = settings && settings.tempUnit === 'f' ? 'f' : 'c';
    if (next === tempUnit) return;
    tempUnit = next;
    lastHtml.clear();
    if (visible) renderAll();
  };
  window.apex
    .getState()
    .then((state) => applyTempUnit(state && state.settings))
    .catch(() => { /* defaults stand */ });
  window.apex.onSettings(applyTempUnit);

  if (els.safety) {
    els.safety.value = prefs.safetyLaps;
    els.safety.addEventListener('change', () => {
      const v = parseFloat(els.safety.value);
      prefs.safetyLaps = Number.isFinite(v) ? Math.min(10, Math.max(0, Math.round(v))) : 1;
      els.safety.value = prefs.safetyLaps;
      savePrefs();
      const s = viewSnap();
      if (s) { renderStrategy(s.fuel, s.standings, s.session); renderTyrePlan(s.tyrePlan, s.fuel); }
    });
  }

  // ── The board ───────────────────────────────────────────────────────────
  if (els.dash && window.APEX_TEAM_DASH) {
    board = window.APEX_TEAM_DASH.create({
      grid: els.dash,
      catalog: WIDGETS.map((w) => ({
        id: w.id, min: w.min, el: els.dash.querySelector(`[data-widget="${w.id}"]`),
      })).filter((c) => c.el),
      presets: PRESETS,
      onLayout: boardSettled,
      onSave: (layout, preset) => {
        prefs.layout = layout;
        prefs.preset = preset;
        savePrefs();
        renderBoardMenu();
      },
    });
    // Third argument: the saved board is still a stock preset, so a widget added
    // since (Setup on the car) appears on it instead of waiting to be found.
    board.adopt(prefs.layout, prefs.preset || 'engineer', !!prefs.preset);

    // Taking a widget off from its own title bar — the fastest way to clear
    // the screen mid-race without opening a menu.
    els.dash.addEventListener('click', (e) => {
      const off = e.target.closest('[data-twoff]');
      if (off) board.setOn(off.dataset.twoff, false);
    });
  }

  if (els.boardToggle) {
    els.boardToggle.addEventListener('click', () => setBoardMenu(els.boardMenu.hidden));
  }
  if (els.boardMenu) {
    els.boardMenu.addEventListener('click', (e) => {
      const preset = e.target.closest('[data-preset]');
      if (preset && board) {
        board.usePreset(preset.dataset.preset);
        renderBoardMenu();
        return;
      }
      const toggle = e.target.closest('[data-widget-toggle]');
      if (toggle && board) {
        const id = toggle.dataset.widgetToggle;
        board.setOn(id, !board.isOn(id));
        renderBoardMenu();
        const s = viewSnap();
        if (s) renderBoard(s);
      }
    });
  }
  if (els.boardReset && board) {
    els.boardReset.addEventListener('click', () => {
      board.usePreset('engineer');
      renderBoardMenu();
    });
  }
  // A menu that only closes on its own button is a menu in the way.
  document.addEventListener('pointerdown', (e) => {
    if (!els.boardMenu || els.boardMenu.hidden) return;
    if (!e.target.closest('.team-pop')) setBoardMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && els.boardMenu && !els.boardMenu.hidden) setBoardMenu(false);
  });
  // Rotating a phone re-wraps the strip under an open menu.
  window.addEventListener('resize', placeBoardMenu);

  if (els.crewToggle) {
    els.crewToggle.addEventListener('click', () => setCrewOpen(!prefs.crewOpen));
  }
  if (els.source) {
    els.source.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-teamsource]');
      if (btn) setSource(btn.dataset.teamsource);
    });
  }
  if (els.crew) {
    els.crew.addEventListener('click', onCrewClick);
    els.crew.addEventListener('change', onCrewChange);
  }
  if (els.posMode) {
    els.posMode.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-posmode]');
      if (!btn) return;
      prefs.posMode = btn.dataset.posmode === 'class' ? 'class' : 'overall';
      savePrefs();
      renderPositions();
    });
  }
  if (els.posLegend) {
    els.posLegend.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-slot]');
      if (!btn) return;
      const slot = Number(btn.dataset.slot);
      if (hiddenPos.has(slot)) hiddenPos.delete(slot);
      else hiddenPos.add(slot);
      prefs.hiddenPos = Array.from(hiddenPos);
      savePrefs();
      lastHtml.delete(els.posLegend); // the chip states changed
      renderPositions();
    });
  }
  if (els.laptimeLegend) {
    els.laptimeLegend.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ltslot]');
      const h = viewHistory();
      if (!btn || !h) return;
      const cars = h.cars || [];
      const sel = laptimeSelection(cars);
      const slot = Number(btn.dataset.ltslot);
      if (sel.has(slot)) sel.delete(slot);
      else sel.add(slot);
      // Persist by name so the pick survives a session's slot reshuffle.
      prefs.laptimeSel = cars.filter((c) => sel.has(c.slotId)).map((c) => c.name);
      savePrefs();
      lastHtml.delete(els.laptimeLegend);
      renderLaptimes();
    });
  }

  // The push listeners live for the app's lifetime; main only sends the
  // snapshot/relay streams while subscribed, so there is nothing to unhook on
  // hidden(). Roster pushes ('team:cloud') arrive whenever membership or
  // publish status changes — cheap and worth reflecting even in background.
  window.apex.onTeamUpdate((snapshot) => {
    if (snapshot) {
      // History and the map shape ride only when their revision moved (or on
      // subscribe); keep the last known copy across the pushes in between.
      if (snapshot.history) history = snapshot.history;
      if (snapshot.mapShape) mapShape = snapshot.mapShape;
      snap = snapshot;
    } else {
      snap = null;
    }
    if (visible && !teamView()) renderAll();
    else if (visible) renderAge();
  });

  window.apex.onTeamCloud((state) => {
    cloud = state;
    updateSourceSeg();
    if (visible) { lastHtml.delete(els.crew); renderCrew(); }
  });

  window.apex.onTeamRelay((update) => {
    relay = update || null;
    if (!visible) return;
    if (teamView()) {
      renderAll();
      renderCrew(); // driving/online dots ride the relay
    }
  });

  /** The board's own feeds: main's 1 Hz snapshot, and the relay in Team view. */
  function startBoard() {
    window.apex.teamSubscribe().then((snapshot) => {
      if (snapshot) {
        if (snapshot.history) history = snapshot.history;
        if (snapshot.mapShape) mapShape = snapshot.mapShape;
        snap = snapshot;
      }
      if (visible) renderAll();
    });
    if (teamView()) void window.apex.teamWatch(true);
    if (board) board.apply();
    renderAll();
    if (!ageTimer) ageTimer = setInterval(renderAge, 1000);
  }
  function stopBoard() {
    window.apex.teamUnsubscribe();
    void window.apex.teamWatch(false);
    if (ageTimer) { clearInterval(ageTimer); ageTimer = null; }
    clearTimeout(boardRender);
    setBoardMenu(false);
  }

  window.apexTeam = {
    /** The Stint plan view is up: the board behind it costs nothing. The crew card stays. */
    setPlan(on) {
      if (planOpen === on) return;
      planOpen = on;
      if (!visible) return;
      if (on) stopBoard();
      else startBoard();
    },
    shown() {
      if (visible) return;
      visible = true;
      window.apex.teamCloudState().then((state) => {
        cloud = state;
        updateSourceSeg();
        if (visible) renderCrew();
        // Entering the tab is a natural moment for a roster refresh — an
        // invite accepted elsewhere shows up without a restart.
        return window.apex.teamRefresh();
      }).then((state) => {
        if (state) { cloud = state; updateSourceSeg(); if (visible) { lastHtml.delete(els.crew); renderCrew(); } }
      }).catch(() => { /* offline — the cached state stands */ });
      if (!planOpen) startBoard();
      renderCrew();
      window.apexPlanner?.shown();
    },
    hidden() {
      if (!visible) return;
      visible = false;
      stopBoard();
      window.apexPlanner?.hidden();
    },
  };

  // Boot order: control-panel.js restores the last tab BEFORE this file loads,
  // so an app that reopens straight onto Team had its shown() call land on
  // nothing, and the crew card (create / join with a code) stayed empty until
  // the driver clicked away and back. Same self-start as setup-editor.js.
  const teamViewEl = document.querySelector('.view[data-view="team"]');
  if (teamViewEl && teamViewEl.getAttribute('data-active') === 'true') window.apexTeam.shown();
})();
