/**
 * dashboard-panel.js — the Dashboard's own pieces (design pass, direction A).
 * -----------------------------------------------------------------------------
 * The Dashboard answers three questions in order: is everything on, how am I
 * driving, what next. Most of it is still drawn by control-panel.js (the week,
 * pace rank, the on-screen switches) and onboarding.js (Get started). This file
 * adds the three things that had no home there:
 *
 *   - the Race engineer card, a proxy for the Engineer tab's kill switch
 *     (#eng-toggle). Flipping it flips that switch and dispatches its change
 *     event, so engineer-panel.js's own handler writes the setting — one
 *     source of truth, exactly as the Overlays tab's "Turn on Show in game"
 *     button flips the Dashboard's #ingame-toggle;
 *   - Recent sessions: the newest few sessions from the same lap log the
 *     Review tab lists (review:sessions), each row opening that session there;
 *   - the date line under the title, with when you were last on track.
 *
 * Everything is real data the app already has. Nothing here is invented: a
 * card with nothing to say stays hidden.
 */

(function () {
  'use strict';

  const api = window.apex;
  if (!api) return;

  const $ = (sel) => document.querySelector(sel);

  /* ---- shared bits --------------------------------------------------------- */

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  /** `83456` → `1:23.456`. */
  function fmtLap(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
    const m = Math.floor(ms / 60000);
    const s = (ms % 60000) / 1000;
    return `${m}:${s.toFixed(3).padStart(6, '0')}`;
  }

  /** The Review tab's words for a session type. */
  const SESSION_TYPES = {
    practice: 'Practice', qualifying: 'Qualifying', qualify: 'Qualifying',
    race: 'Race', warmup: 'Warm-up', test: 'Test', testday: 'Test day',
  };
  const typeName = (t) => SESSION_TYPES[String(t || '').toLowerCase()] || (t || 'Session');
  const typeKey = (t) => {
    const k = String(t || '').toLowerCase();
    if (k.startsWith('qual')) return 'qualifying';
    if (k.startsWith('race')) return 'race';
    if (k.startsWith('prac')) return 'practice';
    return 'other';
  };

  function midnight(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  /** Whole local days between `iso` and today; null for a bad stamp. */
  function daysAgo(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return Math.round((midnight(new Date()) - midnight(d)) / 86400000);
  }

  /** `Today`, `Yesterday`, or `Sun 28 Dec`. */
  function dayLabel(iso) {
    const days = daysAgo(iso);
    if (days === null) return '—';
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    const d = new Date(iso);
    const opts = { weekday: 'short', day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString(undefined, opts);
  }

  function activeSim() {
    const s = document.documentElement.getAttribute('data-sim');
    return s === 'iracing' || s === 'r3e' ? s : 'lmu';
  }

  /* ---- the date line --------------------------------------------------------- */

  let lastOnTrack = null;

  function renderSub() {
    const sub = $('#dbd-sub');
    if (!sub) return;
    const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    let tail = '';
    const days = lastOnTrack ? daysAgo(lastOnTrack) : null;
    if (days !== null) {
      tail = days <= 0
        ? ' · last on track today'
        : days === 1
          ? ' · last on track yesterday'
          : ` · last on track ${days} days ago`;
    }
    sub.textContent = today + tail;
  }

  /* ---- Race engineer card ------------------------------------------------------ */

  const engCard = $('#dbd-eng');
  const engProxy = $('#dbd-eng-toggle');
  const engHint = $('#dbd-eng-hint');
  const engToggle = $('#eng-toggle');

  /** One short line for the card; the Engineer tab has the long version. */
  function engLine(s) {
    if (s.lastError) return 'Needs a look, open Engineer';
    if (!s.engineInstalled || !s.selectedInstalled) return 'Download a voice to go live';
    if (!s.enabled) return 'Off. Nothing listens or speaks';
    if (!s.running) return 'Starting…';
    if (s.micAvailable === false) return "Live, but it can't hear you";
    if (s.radioQuiet) return 'Live, radio quiet';
    const chip = $('#eng-ptt-chip');
    const bound = chip && chip.classList.contains('eng-ptt-chip--bound');
    return bound ? `Live · push-to-talk on ${chip.textContent.trim()}` : 'Live · bind a push-to-talk button';
  }

  function renderEngineer(s) {
    if (!engCard || !engProxy || !engToggle || !s) return;
    // The Engineer tab can be hidden (a sim or build without it); so is this.
    const tab = document.querySelector('[data-tab="engineer"]');
    engCard.hidden = !!(tab && tab.hidden);
    engProxy.checked = !!s.enabled;
    engCard.dataset.on = String(!!s.enabled);
    if (engHint) engHint.textContent = engLine(s);
  }

  if (engCard && engProxy && engToggle && api.engineerStatus) {
    engProxy.addEventListener('change', () => {
      engCard.dataset.on = String(engProxy.checked);
      if (engToggle.checked === engProxy.checked) return;
      engToggle.checked = engProxy.checked;
      engToggle.dispatchEvent(new Event('change'));
    });
    if (api.onEngineerStatus) api.onEngineerStatus(renderEngineer);
    Promise.resolve(api.engineerStatus()).then(renderEngineer).catch(() => {});
  }

  /* ---- Recent sessions --------------------------------------------------------- */

  const ROWS = 5;
  /** Arriving on the Dashboard re-reads at most this often per sim. */
  const STALE_MS = 60 * 1000;
  const cache = { sim: null, at: 0, sessions: [] };
  let reading = null;

  const sessCard = $('#dbd-sessions');
  const sessList = $('#dbd-sessions-list');

  function openInReview(id) {
    if (window.apexReview && typeof window.apexReview.open === 'function') {
      void window.apexReview.open(id);
    } else {
      window.apexNav?.showView('review');
    }
  }

  function sessionRow(s) {
    const tr = el('tr');
    tr.tabIndex = 0;
    tr.title = 'Open this session in Review';

    tr.appendChild(el('td', 'dbd-tbl__dim', dayLabel(s.startedAt)));

    const where = el('td');
    where.appendChild(el('b', '', s.track || 'Unknown track'));
    const car = [s.car, s.carClass].filter(Boolean).join(' · ');
    if (car) where.appendChild(el('small', '', car));
    tr.appendChild(where);

    const kind = el('td');
    kind.appendChild(el('span', `dbd-kind dbd-kind--${typeKey(s.sessionType)}`, typeName(s.sessionType)));
    if (s.wet) kind.appendChild(el('span', 'dbd-wet', 'Wet'));
    tr.appendChild(kind);

    tr.appendChild(el('td', 'num', fmtLap(s.bestMs)));
    tr.appendChild(el('td', 'num dbd-tbl__dim', String(s.laps || 0)));

    const go = el('td', 'act');
    go.innerHTML = '<svg class="icon"><use href="#i-chevron-right" /></svg>';
    tr.appendChild(go);

    const open = () => openInReview(s.id);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    return tr;
  }

  function renderSessions(sessions) {
    lastOnTrack = sessions.length ? sessions[0].endedAt || sessions[0].startedAt : null;
    renderSub();
    if (!sessCard || !sessList) return;
    sessList.replaceChildren(...sessions.slice(0, ROWS).map(sessionRow));
    sessCard.hidden = sessions.length === 0;
  }

  async function readSessions(force) {
    const sim = activeSim();
    if (!force && cache.sim === sim && Date.now() - cache.at < STALE_MS) {
      renderSessions(cache.sessions);
      return;
    }
    if (!api.reviewSessions) return;
    if (reading) return reading;
    reading = (async () => {
      try {
        const res = await api.reviewSessions(sim);
        const list = res && Array.isArray(res.sessions) ? res.sessions : [];
        cache.sim = sim;
        cache.at = Date.now();
        cache.sessions = list.slice(0, ROWS);
      } catch {
        cache.sim = sim;
        cache.at = Date.now();
        cache.sessions = [];
      }
      // A sim switch mid-read: draw only what belongs to the sim on screen.
      if (activeSim() === cache.sim) renderSessions(cache.sessions);
    })();
    try { await reading; } finally { reading = null; }
  }

  const allBtn = $('#dbd-sessions-all');
  if (allBtn) allBtn.addEventListener('click', () => window.apexNav?.showView('review'));

  /* ---- arrival -------------------------------------------------------------------- */

  function shown() {
    renderSub();
    // The lap log is read on main; give the panel's own boot work the first go.
    const run = () => void readSessions(false);
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 1500 });
    else setTimeout(run, 200);
  }

  window.apexDashboard = { shown, refresh: () => readSessions(true) };

  // The router's first showView() runs before this file is parsed, so its
  // `?.shown()` is a no-op on a launch that opens on the Dashboard.
  const view = document.querySelector('[data-view="dashboard"]');
  if (view && view.getAttribute('data-active') === 'true') shown();
  else renderSub();
})();
