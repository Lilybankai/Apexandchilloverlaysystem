/**
 * review-panel.js — the Review tab: every session you have driven.
 * -----------------------------------------------------------------------------
 * Phase 1 of docs/STINT-REVIEW-PLAN.md. A list of sessions on the left, and on
 * the right the one you picked: its report, its lap-time chart, and a
 * collapsible card per stint holding the lap sheet and the tyres it ended on.
 *
 * All of it is LOCAL. The lap files have been accumulating since August and
 * nothing here has to be uploaded, signed into or fetched — which is why this
 * phase is worth shipping before the cloud half exists. A driver who has never
 * made an account still opens this tab and finds their season in it.
 *
 * ## What is ours rather than the reference screens'
 * The recon in the plan is Coach Dave Delta. Three things are deliberately not
 * copied:
 *
 *   - **The session report is not a modal.** It is the top of the page. It is
 *     the thing the tab is for; putting it behind a button is a click charged
 *     for nothing.
 *   - **Consistency leads with seconds.** `±0.31 s` is the headline and the
 *     percentage only fills a bar behind it. A percentage with no unit is a
 *     score; a spread in seconds is a thing a driver can go and fix.
 *   - **A dirty lap says WHY.** The log records the reason — limits, pit,
 *     penalty — so the sheet prints it instead of quietly discounting the lap.
 *
 * ## Zero cost when hidden
 * Same contract as Setups and Team, enforced by the router in control-panel.js:
 * `shown()` re-reads the lap files and `hidden()` drops the chart's listeners.
 * There is no poll and there is no subscription — sessions land while the
 * driver is in the sim, not while they are looking at this window, so arriving
 * on the tab IS the refresh event.
 *
 * The two canvas painters live in review-charts.js, split off the same way
 * team-charts.js is split off team-panel.js — and NOT folded into
 * team-charts.js, which is copied verbatim into the web build where nothing
 * calls them yet.
 */

(function () {
  'use strict';

  const CHARTS = window.APEX_REVIEW_CHARTS;
  if (!CHARTS) return;
  /**
   * The race logs (review-racelog.js), painted into this tab since
   * 2026-10-19: a race session the game saved results for has a Race log
   * tab, and a race the game saved with Apex not running is listed on its
   * own. This file owns the list and the header; the log paints itself.
   */
  const RL = window.APEX_REVIEW_RACELOG || null;
  /** The iRacing ratings card (review-irstats.js); painted in iRacing mode only. */
  const IRS = window.APEX_REVIEW_IRSTATS || null;

  const $ = (sel) => document.querySelector(sel);
  const dash = '—';
  /** The sim the panel is in (`<html data-sim>`); absent or unknown means LMU. */
  const activeSim = () => {
    const root = document.documentElement;
    const s = root && root.dataset ? root.dataset.sim : undefined;
    return s === 'iracing' || s === 'r3e' ? s : 'lmu';
  };

  /** What the painters print with, so the chart and the sheet cannot disagree. */
  const FMT = { fmtLap: null, dayLabel: null };

  const els = {
    career: null, irstats: null,
    view: null, search: null, filter: null, list: null, detail: null,
  };

  /** Session summaries, newest first, as `review:sessions` returned them. */
  let summaries = [];
  /** Circuit outlines by bundled key, `{ d, view }`: what `summaries[].mapKey` names. */
  let outlines = {};
  /**
   * The race logs, laid against the sessions: `raceOf` is session id → the
   * race summary it was (see RL.forSession), `raceOnly` the races no session
   * matched — driven with Apex shut, or before it was installed.
   */
  const raceOf = new Map();
  let raceOnly = [];
  /** A race-only entry on screen: its race id. Exclusive with `currentId`. */
  let currentRace = null;
  /** The session currently open, in full. */
  let current = null;
  let currentId = null;
  let loading = false;
  let loadedOnce = false;
  let visible = false;
  let tempUnit = 'c';
  /** Teardown for the lap chart's listeners, so a re-render never stacks them. */
  let chartOff = null;
  /** The same, for the lap-detail view's scrub. */
  let lapOff = null;
  /** The lap being studied, or null when the session is on screen. */
  let lapView = null;
  /** The circuit last shipped over the bridge, kept so clicking through the
   *  laps of one session does not re-send two thousand points every time. */
  let heldMap = null;
  let heldMapKey = '';
  let speedUnit = 'kph';
  /** The page has been found and wired. See init() for why this is checked. */
  let ready = false;
  /** The driver's whole history, from the same read as the sessions list. */
  let career = null;
  /** iRacing stats (`review:irStats`), or null outside iRacing mode. */
  let irStats = null;
  /**
   * The lap every other lap in this session is measured against.
   *
   * Chosen on the SESSION screen, from the sheet, because that is where a
   * driver is looking when they decide two laps are worth comparing — they
   * have just read the column of times. Picking it inside the lap view meant
   * opening a lap before you could say what to compare it with, which is the
   * wrong way round.
   *
   * Either one of the session's own laps (a ReviewLap from the sheet) or,
   * since 2026-09-12, a lap on the league leaderboard — a `boardRef`, see
   * `isBoardRef()`. Everything that prints the reference asks which.
   */
  let refLap = null;
  /**
   * The league board for the open session's circuit and class, fetched once
   * per session and kept: `{ key, state, rows, error }`. `state` is `idle`,
   * `loading`, `ok`, `signed-out` or `error`. Rows carry `track_id`,
   * `has_trace` and `has_line`, which is what decides whether a row can be
   * offered as a comparison at all.
   */
  let board = { key: '', state: 'idle', rows: [], error: '' };
  /**
   * The session page's tab — overview | laps | tyres | compare — remembered
   * per viewer: a driver who always reads the lap sheet lands on it.
   */
  const TAB_KEY = 'apex.review.tab';
  let subTab = 'overview';
  try {
    const saved = window.localStorage.getItem(TAB_KEY);
    if (saved === 'overview' || saved === 'laps' || saved === 'tyres' || saved === 'compare' || saved === 'coach') subTab = saved;
  } catch {
    /* storage off: Overview */
  }
  /** Laps & stints: the stint on screen, the lap picked in it, and the chips' filter. */
  let selStint = null;
  let selLapNo = null;
  let lapFilter = 'all';
  /**
   * The Coach tab and the lap view's "Show me" (2026-10-29; beta-only until
   * stable 1.3.27, on every channel since) — the markup is review-coach.js,
   * the step-through show-me.js. `followingBeta` is still pushed by
   * control-panel.js (`apexReview.setBeta`, or `window.apexFollowingBeta` for
   * a push that lands before this file has run) but no longer gates anything
   * here. The coach's answer for a lap pair is kept, so the tab and the lap
   * view share one `reviewCoach` call.
   */
  const COACH = window.APEX_REVIEW_COACH || null;
  let followingBeta = !!window.apexFollowingBeta;
  /** `lap|ref` → `{ state, res, error, lapState, lap, map, showIdx }`. */
  const coachCache = new Map();
  /** The lap the Coach tab reads, by id; null = the session's quickest. */
  let coachLapId = null;
  /** The lap view's "Show me" segment is on. */
  let showmeOn = false;
  /** The step-through mounted in the lap view, torn down on every repaint of it. */
  let lapShowMe = null;
  // The rail used to switch between Sessions and Races and remembered which.
  // Races are their own tab since 2026-09-30, so the remembered choice means
  // nothing; drop it rather than leave it lying in every profile.
  try { window.localStorage.removeItem('apex.review.rail'); } catch { /* storage off */ }

  /* ---------------------------------------------------------------------- */
  /*  Formatting                                                            */
  /* ---------------------------------------------------------------------- */

  const known = (v) => typeof v === 'number' && Number.isFinite(v);

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * A class as the game names it. Laps carry LMU's `LMGT3`, but a race read
   * from the results file (and the boards) say `GT3` — one name on screen.
   */
  function clsName(c) {
    const t = String(c || '').replace(/_/g, ' ').trim();
    return /^GT3$/i.test(t) ? 'LMGT3' : t;
  }

  /** `1:46.695`. The one format every timing screen in the sport agrees on. */
  function fmtLap(ms) {
    if (!known(ms) || ms <= 0) return dash;
    const m = Math.floor(ms / 60000);
    const s = (ms - m * 60000) / 1000;
    return `${m}:${s.toFixed(3).padStart(6, '0')}`;
  }

  /**
   * A LEADERBOARD row's time, already escaped: marked with the session it was
   * set in and carrying the conditions card on hover (board-conditions.js,
   * migration 0043). Plain when the row has none, or the module is absent.
   */
  function boardTime(row) {
    const text = fmtLap(row && row.lap_ms);
    const bc = window.APEX_BOARD_CONDITIONS;
    return bc ? bc.timeHtml(row, text) : esc(text);
  }

  /** A sector: seconds unless it is genuinely over a minute (Le Mans S1 is). */
  function fmtSector(ms) {
    if (!known(ms) || ms <= 0) return dash;
    if (ms < 60000) return (ms / 1000).toFixed(3);
    return fmtLap(ms);
  }

  /**
   * How many sectors a session's laps are cut into: three, or the N an iRacing
   * circuit publishes (Winton four, some circuits ten) — `stats.bestSectorsN`
   * exists only for the latter, and its length is the count (stintReview.ts).
   */
  function sectorCountOf(stats) {
    return stats && Array.isArray(stats.bestSectorsN) && stats.bestSectorsN.length ? stats.bestSectorsN.length : 3;
  }

  /**
   * One lap's sector times, `n` of them. Three read the named fields, exactly
   * as they always have; any other count reads `sectorsMs`, and a lap without
   * a list of that length (the start lap, a lap the sim never split) shows `n`
   * dashes rather than someone else's sectors.
   */
  function sectorsOf(lap, n) {
    if (n === 3) return [lap.s1Ms, lap.s2Ms, lap.s3Ms];
    const own = lap && Array.isArray(lap.sectorsMs) && lap.sectorsMs.length === n ? lap.sectorsMs : null;
    return Array.from({ length: n }, (_, i) => (own ? own[i] : undefined));
  }

  /** The best of each of `n` sectors over a set of laps — what `rank` compares against. */
  function bestSectorsOf(stats, n) {
    if (n === 3) return stats.bestSectors;
    return Array.isArray(stats.bestSectorsN) && stats.bestSectorsN.length === n ? stats.bestSectorsN : [];
  }

  /** A signed gap in seconds, always with its sign — `+0.712`, `-0.104`. */
  function fmtDelta(ms) {
    if (!known(ms)) return dash;
    const s = ms / 1000;
    return `${s >= 0 ? '+' : '-'}${Math.abs(s).toFixed(3)}`;
  }

  /** A duration a human reads as elapsed time: `1h 16m`, `23:32`, `48s`. */
  function fmtSpan(ms) {
    if (!known(ms) || ms <= 0) return dash;
    const total = Math.round(ms / 1000);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
    if (m > 0) return `${m}:${String(s).padStart(2, '0')}`;
    return `${s}s`;
  }

  const degrees = (c) =>
    known(c) ? `${Math.round(tempUnit === 'f' ? c * 1.8 + 32 : c)}°` : dash;

  const pct = (frac, dp = 0) => (known(frac) ? `${(frac * 100).toFixed(dp)}%` : dash);
  const fix = (v, dp) => (known(v) ? v.toFixed(dp) : dash);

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

  const DAY_FMT = { weekday: 'short', day: 'numeric', month: 'short' };
  const TIME_FMT = { hour: '2-digit', minute: '2-digit' };

  /** `Today`, `Yesterday`, or `Sat 6 Sep` — a list is scanned, not read. */
  function dayLabel(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return 'Unknown date';
    const midnight = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const days = Math.round((midnight(new Date()) - midnight(d)) / 86400000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    const opts = d.getFullYear() === new Date().getFullYear()
      ? DAY_FMT
      : { ...DAY_FMT, year: 'numeric' };
    return d.toLocaleDateString(undefined, opts);
  }

  const clockLabel = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, TIME_FMT);
  };

  /* ---------------------------------------------------------------------- */
  /*  The session list                                                      */
  /* ---------------------------------------------------------------------- */

  /* ---------------------------------------------------------------------- */
  /*  Everything, ever                                                      */
  /* ---------------------------------------------------------------------- */

  /**
   * The driver's own totals, across the top of the page.
   *
   * It sits above the session list rather than inside a session because it is
   * the one thing here that is not about a session: it is the answer to "how
   * much have I actually done", which is the question a driver asks first and
   * which no single card below can answer. Derived from the same read of the
   * lap log the list comes from, so it cannot drift out of step with what is
   * underneath it.
   */
  function careerHtml() {
    if (!career || !career.laps) return '';
    const miles = speedUnit === 'mph';
    const distance = career.distanceM / (miles ? 1609.344 : 1000);
    const hours = career.driveMs / 3_600_000;

    const stat = (icon, value, unit, label) => `
      <div class="rv-stat">
        <svg class="icon"><use href="#i-${icon}" /></svg>
        <span class="rv-stat__value">${value}<u>${esc(unit)}</u></span>
        <span class="rv-stat__label">${esc(label)}</span>
      </div>`;

    // Thousands of laps and tens of thousands of kilometres are the normal
    // case after a season, so the big numbers are grouped rather than left as
    // an unreadable run of digits.
    const group = (n) => Math.round(n).toLocaleString();
    const top = [
      career.topTracks[0] ? `${career.topTracks[0].name} (${career.topTracks[0].laps} laps)` : '',
      career.topCars[0] ? `${career.topCars[0].name} (${career.topCars[0].laps} laps)` : '',
    ].filter(Boolean).join(' · ');

    return `
      <div class="rv-career">
        <div class="rv-career__head">
          <span class="rv-career__title">Everything you have driven</span>
          <span class="rv-career__sub">${
            career.firstAt ? `since ${esc(dayLabel(career.firstAt))}` : ''
          }${career.days ? ` · ${career.days} day${career.days === 1 ? '' : 's'} with laps` : ''}</span>
        </div>
        <div class="rv-career__stats">
          ${stat('flag', group(career.laps), '', `laps${
            career.cleanLaps ? `, ${group(career.cleanLaps)} clean` : ''
          }`)}
          ${stat('orbit', group(distance), miles ? 'mi' : 'km', 'distance')}
          ${stat('clock', hours >= 10 ? group(hours) : hours.toFixed(1), 'h', 'at the wheel')}
          ${stat('circuit', String(career.tracks), '', `circuit${career.tracks === 1 ? '' : 's'}`)}
          ${stat('gauge', String(career.cars), '', `car${career.cars === 1 ? '' : 's'}`)}
          ${stat('list-ordered', group(career.sessions), '', 'sessions')}
        </div>
        ${top ? `<div class="rv-career__top">Most laps: ${esc(top)}</div>` : ''}
      </div>`;
  }

  function renderCareer() {
    if (els.career) els.career.innerHTML = careerHtml();
    if (els.irstats) {
      if (IRS && activeSim() === 'iracing' && irStats) IRS.render(els.irstats, irStats);
      else els.irstats.innerHTML = '';
    }
  }

  function matchesFilter(row) {
    const type = els.filter ? els.filter.value : 'all';
    if (type !== 'all' && typeKey(row.sessionType) !== type) return false;
    const q = (els.search ? els.search.value : '').trim().toLowerCase();
    if (!q) return true;
    return `${row.track} ${row.car} ${row.carClass}`.toLowerCase().includes(q);
  }

  /** A race-only entry against the search and the type filter: it is a race. */
  function raceMatchesFilter(r) {
    const type = els.filter ? els.filter.value : 'all';
    if (type !== 'all' && type !== 'race') return false;
    const q = (els.search ? els.search.value : '').trim().toLowerCase();
    if (!q) return true;
    return `${r.track} ${r.carClass || ''}`.toLowerCase().includes(q);
  }

  /** Lay the race logs against the sessions. Cheap: a few hundred of each. */
  function mergeRaces() {
    raceOf.clear();
    raceOnly = [];
    if (!RL) return;
    const used = new Set();
    for (const s of summaries) {
      const r = RL.forSession(s);
      if (r && !used.has(r.id)) {
        raceOf.set(s.id, r);
        used.add(r.id);
      }
    }
    raceOnly = RL.races().filter((r) => !used.has(r.id));
  }

  /**
   * Races the game saved with Apex shut go back years on some PCs, and on
   * Carl's outnumbered the sessions 210 to 147. Past a month they wait behind
   * "Show older races" (Carl, 2026-10-19). Sessions are never hidden — they
   * are what the tab is for — and a search reaches everything.
   */
  const OLDER_DAYS = 30;
  const OLDER_KEY = 'apex.review.olderRaces';
  let showOlder = false;
  try { showOlder = window.localStorage.getItem(OLDER_KEY) === '1'; } catch { /* storage off: hidden */ }

  const isOlderRace = (r) => r.startedAt < Date.now() / 1000 - OLDER_DAYS * 86400;

  /** Every entry for the rail, newest first: `{ at, session }` or `{ at, race }`. */
  function entries() {
    const out = [];
    for (const s of summaries) out.push({ at: Date.parse(s.startedAt) / 1000, session: s });
    for (const r of raceOnly) out.push({ at: r.startedAt, race: r });
    return out.sort((a, b) => b.at - a.at);
  }

  function renderList() {
    if (!els.list) return;
    const matching = entries().filter((e) => (e.session ? matchesFilter(e.session) : raceMatchesFilter(e.race)));
    // The open race stays listed even when it is an older one.
    const searching = !!(els.search && els.search.value.trim());
    const older = matching.filter((e) => e.race && isOlderRace(e.race) && e.race.id !== currentRace);
    const rows = showOlder || searching ? matching : matching.filter((e) => !older.includes(e));
    const olderBtn = older.length && !searching
      ? `<button type="button" class="rvx-older" data-older>${showOlder
        ? 'Hide older races'
        : `Show ${older.length} older race${older.length === 1 ? '' : 's'}`}</button>`
      : '';

    if (!rows.length) {
      els.list.innerHTML = `<p class="rv-empty" style="padding:20px 14px">${
        summaries.length || raceOnly.length ? 'Nothing matches that.' : 'No sessions yet.'
      }</p>${olderBtn}`;
      return;
    }

    let html = '';
    let day = '';
    for (const entry of rows) {
      const d = dayLabel(new Date(entry.at * 1000).toISOString());
      if (d !== day) {
        day = d;
        html += `<div class="rv__day">${esc(d)}</div>`;
      }
      if (entry.race) {
        html += RL.cardHtml(entry.race, entry.race.id === currentRace);
        continue;
      }
      const row = entry.session;
      const laps = `${row.laps} lap${row.laps === 1 ? '' : 's'}`;
      const stints = row.stints > 1 ? ` · ${row.stints} stints` : '';
      html += `
        <button class="rv__card rvx-scard" type="button" data-session="${esc(row.id)}"
                data-type="${typeKey(row.sessionType)}"
                data-active="${String(row.id === currentId)}">
          <span class="rl-rcard__top">
            ${mapSvg(outlines[row.mapKey], 'rl-map--card')}
            <span class="rl-rcard__name">
              <b>${esc(row.track || 'Unknown circuit')}</b>
              <i>${esc([row.car, clsName(row.carClass)].filter(Boolean).join(' · ') || typeName(row.sessionType))}</i>
            </span>
            <span class="rvx-type" data-type="${typeKey(row.sessionType)}">${esc(typeName(row.sessionType))}</span>
          </span>
          <span class="rv__cardfoot">
            <span class="rv__cardtime" data-none="${String(!known(row.bestMs))}">${
              known(row.bestMs) ? fmtLap(row.bestMs) : 'no clean lap'
            }</span>
            <span class="rv__cardmeta">${esc(laps + stints)}</span>
          </span>
        </button>`;
    }
    els.list.innerHTML = html + olderBtn;
  }

  /* ---------------------------------------------------------------------- */
  /*  The session report                                                    */
  /* ---------------------------------------------------------------------- */

  /** The consistency bar's band. Below 40 is a stint that got away from you. */
  const consistencyBand = (v) => (v >= 70 ? 'high' : v >= 40 ? 'mid' : 'low');

  /** "3 laps lost to track limits" — the plan's more-specific-than-Delta note. */
  const DIRTY_WORDS = {
    limits: 'to track limits',
    penalty: 'to penalties',
    pit: 'to the pit lane',
    partial: 'joined part-way',
    implausible: 'to a broken time',
  };

  function cleanNote(stats) {
    const reasons = Object.entries(stats.dirtyBy)
      .filter(([why]) => why !== 'pit' && why !== 'implausible')
      .sort((a, b) => b[1] - a[1]);
    if (!reasons.length) return '';
    const [why, n] = reasons[0];
    return esc(`${n} lap${n === 1 ? '' : 's'} lost ${DIRTY_WORDS[why] || `to ${why}`}`);
  }

  /**
   * Percent-off-reference → a 0–100 position on the RankBar, faster to the
   * right. A copy of `paceRankPct()` in control-panel.js (there is no import
   * between the two files) — keep the pair in sync, or the same lap sits in two
   * different places on two tabs.
   */
  function rankPos(percent) {
    return Math.max(0, Math.min(100, ((107 - percent) / 7) * 100));
  }

  /**
   * The session's average clean lap against Ohne Speed's reference, on the same
   * OK → Alien bar the Dashboard's Pace rank card uses — with the best lap on
   * it too, because the distance between the two dots is the question a
   * driver asked for: not "how fast can I go" but "how fast did I go, all
   * session". `s.pace` is scored in the main process; see `sessionPaceFor`.
   */
  function paceHtml(s) {
    const p = s.pace;
    if (!p) return '';
    const head = `<div class="rv-pace__label">Reference pace · session average</div>`;
    if (p.wet) {
      return `<div class="rv-pace" data-band="none">${head}
        <p class="rv-pace__why">Not scored: the reference times are dry laps, and this session was wet.</p>
      </div>`;
    }
    const avg = p.average;
    if (!avg) return '';
    if (!avg.ok) {
      return `<div class="rv-pace" data-band="none">${head}
        <p class="rv-pace__why">${esc(avg.detail || 'No reference time for this track and class.')}</p>
      </div>`;
    }
    const best = p.best && p.best.ok ? p.best : null;
    const gap = (avg.lapMs - avg.refMs) / 1000;
    // Same wording as the Dashboard card: the distance to the next rung, which
    // is the one part of the card that says what to do next.
    const target = avg.percent > 102 ? 102 : avg.percent > 100 ? 100 : null;
    const toTarget = target === null
      ? 'On the reference pace, on average.'
      : `${fix((avg.lapMs - avg.refMs * (target / 100)) / 1000, 2)}s a lap from <strong>${target}%</strong> on average.`;
    const spread = best ? avg.percent - best.percent : null;
    return `
      <div class="rv-pace" data-band="${esc(avg.bandId || 'none')}">
        ${head}
        <div class="rv-pace__row">
          <div class="rv-pace__hero">
            <span class="rv-pace__pct">${fix(avg.percent, 1)}%</span>
            <span class="chip">${esc(avg.bandLabel || dash)}</span>
          </div>
          <div class="rv-pace__times">
            <span>Average ${fmtLap(avg.lapMs)}</span>
            <span data-state="${gap > 0 ? 'behind' : gap < 0 ? 'ahead' : 'flat'}">${
              `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${fix(Math.abs(gap), 2)}s`
            } to ${fmtLap(avg.refMs)}${avg.assumed ? '*' : ''}</span>
          </div>
        </div>
        <div class="rankbar">
          <div class="rankbar__track">
            ${best ? `<span class="rankbar__dot rv-pace__best" style="left:${rankPos(best.percent)}%"
                 title="Best lap ${fix(best.percent, 1)}%"></span>` : ''}
            <span class="rankbar__dot" style="left:${rankPos(avg.percent)}%"
                  title="Average ${fix(avg.percent, 1)}%"></span>
          </div>
          <div class="rankbar__zones">
            <span data-zone="ok">OK</span>
            <span data-zone="good">GOOD</span>
            <span data-zone="mid">102%</span>
            <span data-zone="alien">ALIEN</span>
          </div>
        </div>
        <p class="rv-pace__note">
          ${toTarget}
          ${best ? ` Best lap ${fix(best.percent, 1)}% (ringed): ${fix(spread, 1)} points between your best and your average.` : ''}
        </p>
        <p class="rv-pace__credit">${esc(avg.sheetClass)} race pace from Ohne Speed's LMU laptimes sheet${
          p.updated ? ` (updated ${esc(p.updated)})` : ''}${
          avg.assumed ? ' · *LMP2 ruleset assumed' : ''}.</p>
      </div>`;
  }

  /**
   * Rank a figure against the session's and the stint's best. Purple for the
   * session, green for the stint, nothing otherwise — the convention every
   * timing screen in the sport already uses, so it needs no legend.
   */
  function rank(value, stintBest, sessionBest) {
    if (!known(value) || value <= 0) return '';
    if (known(sessionBest) && value === sessionBest) return ' data-rank="session"';
    if (known(stintBest) && value === stintBest) return ' data-rank="stint"';
    return '';
  }

  /* ---------------------------------------------------------------------- */
  /*  A stint's own rail                                                    */
  /* ---------------------------------------------------------------------- */

  const CORNERS = ['FL', 'FR', 'RL', 'RR'];

  /**
   * Heat is read against the CAR's own mean, not an absolute window.
   *
   * The right operating range depends on compound, class and weather, and none
   * of those are ours to assume — quoting a GT3 slick's window at an LMP2 on a
   * wet track would be worse than saying nothing. What IS true in every one of
   * those cases is that an axle running hot relative to the other one is an
   * imbalance the driver can do something about, so that is what the colour
   * says. The number itself is always the real temperature.
   */
  function heatOf(temp, mean) {
    if (!known(temp) || !known(mean)) return '';
    const d = temp - mean;
    if (d >= 8) return ' data-heat="hot"';
    if (d >= 4) return ' data-heat="warm"';
    if (d <= -6) return ' data-heat="cool"';
    return '';
  }

  const wearBand = (w) => (w >= 0.6 ? 'high' : w >= 0.35 ? 'mid' : 'low');

  function sideHtml(stint) {
    const st = stint.stats;
    const temps = st.tempAvg;
    const mean = temps ? (temps[0] + temps[1] + temps[2] + temps[3]) / 4 : null;
    const corners = CORNERS.map((name, i) => {
      const t = temps ? temps[i] : null;
      const w = st.wearEnd ? st.wearEnd[i] : null;
      return `
        <div class="rv-corner">
          <div class="rv-corner__label">${name}</div>
          <div class="rv-corner__temp" data-none="${String(!known(t))}"${heatOf(t, mean)}>${
            known(t) ? degrees(t) : dash
          }</div>
          ${known(w)
            ? `<div class="rv-corner__wear" data-band="${wearBand(w)}">
                 <span style="width:${Math.max(2, Math.min(100, w * 100))}%"></span>
               </div>
               <div class="rv-corner__pct">${pct(w)} left</div>`
            : ''}
        </div>`;
    }).join('');

    const row = (label, value) => `
      <div class="rv-row"><b>${esc(label)}</b>
        <span data-none="${String(value === dash)}">${value}</span></div>`;

    // Air and track temperature as the RANGE the stint ran through, rather
    // than as a column repeating the same two numbers down forty rows. The
    // movement is the information: a track that gained four degrees is why the
    // last laps were slower.
    const span = (pick) => {
      const vals = stint.laps.map(pick).filter(known);
      if (!vals.length) return dash;
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      return Math.round(lo) === Math.round(hi) ? degrees(lo) : `${degrees(lo)} → ${degrees(hi)}`;
    };

    return `
      <div class="rv-stint__side">
        <div>
          <div class="rv-side__title">Tyres, averaged over the stint</div>
          <div class="rv-corners" style="margin-top:7px">${corners}</div>
        </div>
        <div class="rv-rows">
          ${row('Optimal', known(st.optimalMs) ? fmtLap(st.optimalMs) : dash)}
          ${row('Untapped', known(st.untappedMs) ? fmtDelta(st.untappedMs) : dash)}
          ${row('Clean', known(st.cleanPct) ? `${pct(st.cleanPct)} of ${st.timedLaps}` : dash)}
          ${row('Fuel used', known(st.fuelUsedL) ? `${fix(st.fuelUsedL, 1)} L` : dash)}
          ${known(st.veUsedPct) ? row('Energy used', `${fix(st.veUsedPct, 1)}%`) : ''}
          ${row('Duration', fmtSpan(st.elapsedMs))}
          ${row('Track', span((l) => l.trackTempC))}
          ${row('Air', span((l) => l.ambientTempC))}
          ${st.compounds.length ? row('Compound', esc(st.compounds.join(', '))) : ''}
        </div>
      </div>`;
  }

  /* ---------------------------------------------------------------------- */
  /*  The session page (redesigned 2026-10-19)                              */
  /* ---------------------------------------------------------------------- */
  /*
   * Carl's two concepts: a header that says which session this is, then four
   * tabs rather than one long scroll — Overview (the numbers, the pace, where
   * you stand), Laps & stints (one stint's laps, one lap picked and read in a
   * panel beside them), Tyres & fuel, and Compare (the board, and what every
   * lap you open is laid over). The lap view is unchanged: Study this lap
   * still opens it.
   */

  /**
   * Whether the active sim (sim-boot.js; absent = LMU) gets the Coach sub-tab:
   * LMU and RaceRoom, whose laps carry a driven line — not iRacing.
   */
  const COACH_SIM = activeSim() === 'lmu' || activeSim() === 'r3e';

  const TABS = [
    { id: 'overview', label: 'Overview' },
    { id: 'laps', label: 'Laps &amp; stints' },
    { id: 'tyres', label: 'Tyres &amp; fuel' },
    { id: 'compare', label: 'Compare' },
    // See review-coach.js for who gets it (race and qualifying sessions).
    { id: 'coach', label: 'Coach', coach: true },
    { id: 'racelog', label: 'Race log', race: true },
  ];

  /** Who the Coach tab is for, as review-coach.js `allowed` reads it. */
  const coachCtx = (s) => ({
    followingBeta,
    hasApi: !!window.apex && typeof window.apex.reviewCoach === 'function',
    sessionType: s ? s.sessionType : '',
  });
  const coachAllowed = (s) => !!COACH && COACH.allowed(coachCtx(s));

  /**
   * The tabs this session has: Race log only when the game saved the race,
   * Coach only for a race or qualifying (review-coach.js `filterTabs`).
   */
  const tabsFor = (s) => {
    // Coach is for the coaching sims — Le Mans Ultimate and RaceRoom, whose
    // laps carry a driven line (main.js COACHING_SIMS); the panel reloads on a
    // sim switch, so reading `<html data-sim>` here is enough.
    // Race log is on every sim: iRacing's comes from its own results copy
    // (telemetry/iracing/irRaceLog.ts), shown only when a race paired.
    if (!COACH_SIM) return TABS.filter((t) => !t.coach && (!t.race || (s && raceOf.has(s.id))));
    const list = TABS.filter((t) => !t.race || (s && raceOf.has(s.id)));
    return COACH ? COACH.filterTabs(list, coachCtx(s)) : list.filter((t) => !t.coach);
  };

  /** The tab to draw: the one remembered, unless this session lacks it. */
  function tabFor(s) {
    return tabsFor(s).some((t) => t.id === subTab) ? subTab : 'overview';
  }

  function tabsHtml(list, on) {
    return `
        <nav class="rvx-tabs" aria-label="Which part of the session">
          ${list.map((t) => `<button type="button" data-rvtab="${t.id}" data-active="${String(t.id === on)}"
            ${t.id === on ? 'aria-current="page"' : ''}>${t.label}</button>`).join('')}
        </nav>`;
  }

  /** A circuit's outline as inline SVG, or '' — the Race log's drawing. */
  function mapSvg(outline, cls) {
    if (!outline || typeof outline.d !== 'string' || !outline.d) return '';
    const view = Number(outline.view) || 100;
    return `<svg class="rl-map ${cls || ''}" viewBox="-4 -4 ${view + 8} ${view + 8}" aria-hidden="true"><path d="${esc(outline.d)}"/></svg>`;
  }

  function headerHtml(s) {
    const wet = s.stints.some((st) => st.laps.some((l) => l.wet));
    const bits = [s.car, clsName(s.carClass), typeName(s.sessionType),
      `${s.stints.length} stint${s.stints.length === 1 ? '' : 's'}`].filter(Boolean);
    return `
      <section class="rv-card rvx-head">
        <div class="rvx-head__row">
          ${mapSvg(s.outline, 'rl-map--head')}
          <div class="rvx-head__title">
            <h2>${esc(s.track || 'Unknown circuit')}</h2>
            <div class="rvx-head__sub">
              ${bits.map((b) => `<span>${esc(b)}</span>`).join('')}
              ${wet ? '<span class="rv-pill rv-pill--wet">Wet</span>' : ''}
            </div>
          </div>
          <div class="rvx-head__end">
            <span class="rv-head__when">${esc(dayLabel(s.startedAt))} · ${esc(clockLabel(s.startedAt))}</span>
          </div>
        </div>
        ${tabsHtml(tabsFor(s), tabFor(s))}
      </section>`;
  }

  /**
   * A race the game saved with Apex not running: no laps of ours to review,
   * so the race log is its one tab, and the header says why.
   */
  function raceHeaderHtml(r) {
    const at = new Date(r.startedAt * 1000).toISOString();
    const cls = clsName(r.carClass);
    return `
      <section class="rv-card rvx-head">
        <div class="rvx-head__row">
          ${mapSvg(RL.outlines()[r.mapKey], 'rl-map--head')}
          <div class="rvx-head__title">
            <h2>${esc(r.track || 'Unknown circuit')}</h2>
            <div class="rvx-head__sub">
              ${[cls, 'Race'].filter(Boolean).map((b) => `<span>${esc(b)}</span>`).join('')}
              ${r.provisional ? '<span class="rv-pill">Provisional</span>' : ''}
            </div>
          </div>
          <div class="rvx-head__end">
            <span class="rv-head__when">${esc(dayLabel(at))} · ${esc(clockLabel(at))}</span>
          </div>
        </div>
        ${tabsHtml(TABS.filter((t) => t.race), 'racelog')}
        <p class="rvx-head__note">Apex was not running for this race, so there are no laps of yours to review —
          only the game’s own record of it.</p>
      </section>`;
  }

  /**
   * The race's result on its session's Overview: where it started and
   * finished, and what it cost. The counts open the Race log on them.
   */
  function raceResultHtml(r) {
    if (!r || r.slot === null || r.slot === undefined) return '';
    const cls = clsName(r.carClass);
    const place = (label, grid, fin) => {
      const moved = known(grid) && known(fin) ? grid - fin : null;
      return `
        <div class="rvx-place">
          <span>${esc(label)}</span>
          <b>${known(grid) ? `P${grid} <i>→</i> ` : ''}<em>${known(fin) ? `P${fin}` : dash}</em>${moved
            ? ` <small data-dir="${moved > 0 ? 'gain' : 'loss'}">${moved > 0 ? '+' : '−'}${Math.abs(moved)}</small>` : ''}</b>
        </div>`;
    };
    const count = (n, word, tone, f) => `
        <button type="button" class="rvx-count" data-rvrace="${f}"${n ? ` data-tone="${tone}"` : ''}
                title="Show these in the race log"><b>${n}</b><span>${esc(word)}</span></button>`;
    const finished = /^finished/i.test(String(r.finishStatus || ''));
    return `
      <section class="rv-card rvx-race">
        ${place(r.multiclass ? 'Overall' : 'Position', r.gridPosition, r.finishPosition)}
        ${r.multiclass && cls ? place(`Class (${cls})`, r.gridClassPosition, r.finishClassPosition) : ''}
        <div class="rvx-place"><span>Result</span><b class="rvx-place__status" data-tone="${finished ? 'ok' : 'bad'}">${
          esc(finished ? 'Finished' : (r.finishStatus || dash))}</b></div>
        ${r.sim === 'r3e' && known(r.ratingChange) ? `
        <div class="rvx-place"><span>Rating</span><b><small data-dir="${r.ratingChange >= 0 ? 'gain' : 'loss'}">${
          r.ratingChange >= 0 ? '+' : '−'}${Math.abs(r.ratingChange).toFixed(1)}</small></b></div>` : ''}
        <div class="rvx-race__counts">
          ${count(r.contacts || 0, r.contacts === 1 ? 'contact' : 'contacts', 'bad', 'contacts')}
          ${count(r.limits || 0, r.sim === 'r3e' ? (r.limits === 1 ? 'invalid lap' : 'invalid laps') : 'track limits', 'warn', 'penalties')}
          ${count(r.penalties || 0, r.penalties === 1 ? 'penalty' : 'penalties', 'text', 'penalties')}
        </div>
        <button type="button" class="btn btn--ghost btn--sm" data-rvtab="racelog">
          <svg class="icon"><use href="#i-scroll-text" /></svg><span>Race log</span>
        </button>
      </section>`;
  }

  /* ---- Overview ---- */

  function kpi(icon, label, value, note, opts = {}) {
    return `
      <div class="rvx-kpi${opts.tone ? ` rvx-kpi--${opts.tone}` : ''}">
        <span class="rvx-kpi__icon"><svg class="icon"><use href="#i-${icon}" /></svg></span>
        <div class="rvx-kpi__body">
          <span class="rvx-kpi__label">${esc(label)}</span>
          <span class="rvx-kpi__value" data-none="${String(value === dash)}">${value}</span>
          ${note ? `<span class="rvx-kpi__note">${note}</span>` : ''}
          ${opts.bar !== undefined && known(opts.bar)
            ? `<div class="rv-bar" data-band="${consistencyBand(opts.bar)}"><span style="width:${Math.max(2, Math.min(100, opts.bar))}%"></span></div>`
            : ''}
        </div>
      </div>`;
  }

  /** "Own record +1.250s", or that this was it. */
  function recordNote(s) {
    if (!known(s.stats.bestMs)) return 'No clean lap in this session';
    if (s.pbHere || !known(s.pbMs)) return `<span class="rvx-good">Your best here${s.carClass ? ` in ${esc(clsName(s.carClass))}` : ''}</span>`;
    return `Own record <b class="rvx-loss">${fmtDelta(s.stats.bestMs - s.pbMs)}</b>`;
  }

  function cleanLapsNote(st) {
    const partial = st.dirtyBy && st.dirtyBy.partial ? st.dirtyBy.partial : 0;
    const why = cleanNote(st);
    if (why) return why;
    if (partial) return esc(`${partial} partial lap${partial === 1 ? '' : 's'}`);
    return esc(`${st.cleanLaps} of ${st.timedLaps || st.laps}`);
  }

  function kpisHtml(s) {
    const st = s.stats;
    return `
      <div class="rvx-kpis">
        ${kpi('timer', 'Best lap', known(st.bestMs) ? fmtLap(st.bestMs) : dash, recordNote(s), { tone: 'best' })}
        ${kpi('clock', 'Average lap', known(st.averageMs) ? fmtLap(st.averageMs) : dash,
          esc(`${st.cleanLaps} clean lap${st.cleanLaps === 1 ? '' : 's'}`))}
        ${kpi('activity', 'Consistency', known(st.spreadMs) ? `±${fix(st.spreadMs / 1000, 2)}s` : dash,
          'Lap-time spread', { bar: st.consistency })}
        ${kpi('check', 'Clean laps', known(st.cleanPct) ? pct(st.cleanPct) : dash, cleanLapsNote(st),
          { tone: known(st.cleanPct) && st.cleanPct >= 0.85 ? 'good' : '' })}
        <div class="rvx-quad">
          <div><span>Optimal</span><b>${known(st.optimalMs) ? fmtLap(st.optimalMs) : dash}</b></div>
          <div><span>Potential gain</span><b>${known(st.untappedMs) ? `${fix(st.untappedMs / 1000, 3)}s` : dash}</b></div>
          <div><span>Laps</span><b>${st.laps} laps</b></div>
          <div><span>On track</span><b>${fmtSpan(st.driveMs)}</b></div>
        </div>
      </div>`;
  }

  /**
   * The board for this circuit and class, cut to the top five and your own
   * row: where you stand, at a glance. The whole board, with its vs buttons,
   * is on Compare.
   */
  function boardPeekHtml() {
    const s = current;
    const note = boardNote();
    let body = '';
    if (note) {
      body = `<p class="rv-board__note">${esc(note)}</p>`;
    } else {
      const top = board.rows.slice(0, 5);
      const you = board.rows.find((r) => r.is_you);
      if (you && !top.includes(you)) top.push(you);
      body = `
        <table class="rv-sheet rvx-peek">
          <thead><tr><th>Pos</th><th>Driver</th><th>Car</th><th>Best lap</th></tr></thead>
          <tbody>${top.map((row) => `
            <tr data-you="${String(!!row.is_you)}">
              <td class="num">P${row.rank}</td>
              <td class="who">${esc(row.is_you ? 'You' : row.display_name || 'Driver')}</td>
              <td class="car">${esc(row.car || '')}</td>
              <td class="lap">${boardTime(row)}</td>
            </tr>`).join('')}</tbody>
        </table>`;
    }
    return `
      <section class="rv-card rvx-card" data-boardcard="peek">
        <div class="rvx-card__head">
          <h3>${esc(s && s.carClass ? `${clsName(s.carClass)} leaderboard` : 'Leaderboard')}</h3>
          <button type="button" class="rv-refbtn" data-rvtab="compare">Compare</button>
        </div>
        ${body}
      </section>`;
  }

  function overviewHtml(s) {
    return `
      ${raceResultHtml(raceOf.get(s.id))}
      ${kpisHtml(s)}
      <div class="rvx-grid">
        <section class="rv-card rvx-card">
          <div class="rvx-card__head">
            <h3>Lap pace</h3>
            <span class="rv-legend">
              <span style="color:var(--cyan)"><i></i>Clean lap</span>
              <span style="color:var(--warn)"><i></i>Not clean</span>
              <span style="color:var(--rv-session-best)"><i></i>Session best</span>
            </span>
          </div>
          <div class="rv-chart rv-chart--laps"><canvas></canvas></div>
        </section>
        <section class="rv-card rvx-card rvx-pacecard">
          <div class="rvx-card__head"><h3>Reference pace</h3></div>
          ${paceHtml(s) || '<p class="rv-card__note">No reference time for this circuit and class.</p>'}
        </section>
        <section class="rv-card rvx-card">
          <div class="rvx-card__head">
            <h3>Your progress at ${esc(s.track || 'this circuit')}</h3>
            <span class="rv-legend"><span>Last 30 days · ${esc(clsName(s.carClass) || 'this class')}</span></span>
          </div>
          ${s.trend.length > 1
            ? '<div class="rv-chart rv-chart--trend"><canvas></canvas></div>'
            : '<p class="rv-card__note">Your best lap here, day by day, shows once you have driven this circuit on two different days in the last month.</p>'}
        </section>
        ${boardPeekHtml()}
      </div>`;
  }

  /* ---- Laps & stints ---- */

  const stintOf = (s) => s.stints.find((st) => st.no === selStint) || s.stints[s.stints.length - 1];

  /** A lap's state, as a pill: Clean, Partial, the reason it was flagged, or No time. */
  function statusOf(lap) {
    if (!lap.timed) return { word: 'No time', tone: 'none' };
    if (lap.clean) return { word: 'Clean', tone: 'ok' };
    if (lap.dirty.length === 1 && lap.dirty[0] === 'partial') return { word: 'Partial', tone: 'none' };
    const why = lap.dirty.filter((w) => w !== 'partial');
    const word = why.map((w) => ({ limits: 'Limits', pit: 'Pit', penalty: 'Penalty', implausible: 'Bad time' }[w] || w)).join(' · ');
    return { word: word || 'Flagged', tone: 'warn' };
  }

  const statusPill = (lap) => {
    const st = statusOf(lap);
    return `<span class="rvx-status" data-tone="${st.tone}">${esc(st.word)}</span>`;
  };

  const LAP_FILTERS = [
    { id: 'all', label: 'All laps', test: () => true },
    { id: 'clean', label: 'Clean', test: (l) => l.clean, dot: 'ok' },
    { id: 'flagged', label: 'Flagged', test: (l) => !l.clean && l.timed, dot: 'warn' },
  ];

  /** The lap picked in this stint, or its best, or its first. */
  function selectedLap(stint) {
    const hit = stint.laps.find((l) => l.lapNo === selLapNo);
    if (hit) return hit;
    return stint.laps.find((l) => l.clean && l.lapMs === stint.stats.bestMs) || stint.laps[0] || null;
  }

  function stintBarHtml(s, stint) {
    const st = stint.stats;
    const sp = s.pace && s.pace.stints && s.pace.stints[stint.no - 1];
    const fact = (label, value, cls = '') => `
      <div class="rvx-fact${cls}"><span>${esc(label)}</span><b data-none="${String(value === dash)}">${value}</b></div>`;
    const picker = s.stints.length > 1
      ? `<label class="rvx-stintpick">
          <select data-rvstint aria-label="Which stint">${s.stints.map((x) => `<option value="${x.no}"${x.no === stint.no ? ' selected' : ''}>Stint ${x.no} · ${x.stats.laps} laps</option>`).join('')}</select>
        </label>`
      : '<span class="rvx-stintpick rvx-stintpick--one">Stint 1</span>';
    return `
      <section class="rv-card rvx-stintbar">
        ${picker}
        ${fact('Laps', String(st.laps))}
        ${fact('Best', known(st.bestMs) ? fmtLap(st.bestMs) : dash, ' rvx-fact--best')}
        ${fact('Average', known(st.averageMs) ? fmtLap(st.averageMs) : dash)}
        ${sp && sp.ok ? fact('vs ref', `${fix(sp.percent, 1)}%`) : ''}
        ${fact('Spread', known(st.spreadMs) ? `±${fix(st.spreadMs / 1000, 2)}s` : dash)}
        ${fact('Fuel', known(st.fuelPerLapL) ? `${fix(st.fuelPerLapL, 2)} L/lap` : dash)}
        ${fact('Time', fmtSpan(st.elapsedMs))}
      </section>`;
  }

  function lapTableHtml(s, stint, lap) {
    const sBest = s.stats.bestMs;
    const nSec = sectorCountOf(s.stats);
    const sSec = bestSectorsOf(s.stats, nSec);
    const tBest = stint.stats.bestMs;
    const tSec = bestSectorsOf(stint.stats, nSec);
    const f = LAP_FILTERS.find((x) => x.id === lapFilter) || LAP_FILTERS[0];
    const rows = stint.laps.filter(f.test).map((l) => {
      const comparable = l.timed && !l.isOutLap && !l.isInLap;
      const delta = known(sBest) && comparable && l.lapMs !== sBest ? l.lapMs - sBest : null;
      const mark = l.hasTrace
        ? '<span class="rv-trace" title="Telemetry captured for this lap"><svg class="icon"><use href="#i-activity" /></svg></span>'
        : '';
      return `
        <tr data-sellap="${l.lapNo}" data-selected="${String(!!lap && l.lapNo === lap.lapNo)}" tabindex="0">
          <td class="num">${l.lapNo}${mark}</td>
          <td class="lap"${l.clean ? rank(l.lapMs, tBest, sBest) : ''}>${l.timed ? fmtLap(l.lapMs) : dash}</td>
          <td class="${delta === null ? 'dim' : delta < 0 ? 'gain' : 'loss'}">${delta === null ? dash : fmtDelta(delta)}</td>
          ${sectorsOf(l, nSec).map((ms, k) => `<td class="sec"${rank(ms, tSec[k], sSec[k])}>${fmtSector(ms)}</td>`).join('')}
          <td>${known(l.fuelUsedL) ? fix(l.fuelUsedL, 2) : `<span class="dim">${dash}</span>`}</td>
          <td>${known(l.veUsedPct) ? fix(l.veUsedPct, 2) : `<span class="dim">${dash}</span>`}</td>
          <td class="st">${statusPill(l)}</td>
          <td class="ref">${l.hasTrace ? `
            <button type="button" class="rv-refbtn" data-ref="${esc(l.id || '')}"
                    data-on="${String(!!refLap && refLap.id === l.id)}"
                    title="${refLap && refLap.id === l.id ? 'Stop comparing against this lap' : 'Compare every other lap against this one'}">vs</button>` : ''}</td>
        </tr>`;
    }).join('');
    const chips = LAP_FILTERS.map((x) => {
      const n = stint.laps.filter(x.test).length;
      return `<button type="button" data-lapfilter="${x.id}" data-active="${String(x.id === f.id)}">${
        x.dot ? `<i data-dot="${x.dot}"></i>` : ''}${x.label}<span>${n}</span></button>`;
    }).join('');
    return `
      <section class="rv-card rvx-card rvx-laps">
        <div class="rvx-card__head">
          <h3>Lap breakdown</h3>
          <nav class="rvx-chips" aria-label="Which laps">${chips}</nav>
        </div>
        ${rows ? `
        <div class="rv-sheet__scroll rvx-laps__scroll">
          <table class="rv-sheet rvx-laptable"${nSec > 4 ? ' data-many="true"' : ''}>
            <thead><tr><th>Lap</th><th>Lap time</th><th>Δ best</th>${Array.from({ length: nSec }, (_, k) => `<th class="sec">S${k + 1}</th>`).join('')}<th>Fuel L</th><th title="Virtual energy used">VE %</th><th>Status</th><th title="Compare against this lap">vs</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>` : '<p class="rv-card__note">No laps of that kind in this stint.</p>'}
        ${lapStripHtml(s, stint, lap)}
      </section>`;
  }

  /** Every lap of the stint as a block: the shape of it at a glance, and a way to pick one. */
  function lapStripHtml(s, stint, lap) {
    if (stint.laps.length < 2) return '';
    const every = stint.laps.length > 40 ? 10 : 5;
    return `
      <div class="rvx-strip">
        <span class="rvx-strip__title">Lap timeline</span>
        <div class="rvx-strip__laps">
          ${stint.laps.map((l) => {
            const kind = !l.timed ? 'none' : l.clean ? (l.lapMs === s.stats.bestMs ? 'best' : 'clean') : 'flagged';
            return `<button type="button" data-sellap="${l.lapNo}" data-kind="${kind}"
              data-selected="${String(!!lap && l.lapNo === lap.lapNo)}"
              title="Lap ${l.lapNo} · ${l.timed ? fmtLap(l.lapMs) : 'no time'}"><i></i>${
              l.lapNo === 1 || l.lapNo % every === 0 || l === stint.laps[stint.laps.length - 1] ? `<span>${l.lapNo}</span>` : ''}</button>`;
          }).join('')}
        </div>
      </div>`;
  }

  /** The lap picked, read in full. */
  function lapPanelHtml(s, stint, lap) {
    if (!lap) return '';
    const sBest = s.stats.bestMs;
    const nSec = sectorCountOf(s.stats);
    const tSec = bestSectorsOf(stint.stats, nSec);
    const sSec = bestSectorsOf(s.stats, nSec);
    const i = stint.laps.indexOf(lap);
    const prev = stint.laps[i - 1] || null;
    const next = stint.laps[i + 1] || null;
    const best = lap.clean && lap.lapMs === sBest;
    const gap = known(sBest) && lap.timed && !best ? lap.lapMs - sBest : null;
    const temps = Array.isArray(lap.temp) ? lap.temp : null;
    const wear = Array.isArray(lap.wear) ? lap.wear : null;
    const mean = temps ? temps.reduce((a, b) => a + b, 0) / temps.length : null;
    const tyres = temps || wear ? `
        <div class="rvx-lap__sub">Tyres at this lap</div>
        <div class="rvx-tyres">
          ${CORNERS.map((name, k) => {
            const t = temps ? temps[k] : null;
            const w = wear ? wear[k] : null;
            return `
            <div class="rvx-tyre">
              <span class="rvx-tyre__name">${name}</span>
              <b${heatOf(t, mean)}>${known(t) ? degrees(t) : dash}</b>
              ${known(w) ? `<span class="rvx-tyre__left">${pct(w)} left</span>
                <div class="rv-corner__wear" data-band="${wearBand(w)}"><span style="width:${Math.max(2, Math.min(100, w * 100))}%"></span></div>` : ''}
            </div>`;
          }).join('')}
        </div>` : '';
    const nav = (l, dir) => l ? `
        <button type="button" class="rvx-lapnav" data-sellap="${l.lapNo}">
          ${dir < 0 ? '<svg class="icon"><use href="#i-chevron-left" /></svg>' : ''}
          <span><b>${dir < 0 ? 'Previous lap' : 'Next lap'}</b><i>Lap ${l.lapNo} · ${l.timed ? fmtLap(l.lapMs) : 'no time'}</i></span>
          ${dir > 0 ? '<svg class="icon"><use href="#i-chevron-right" /></svg>' : ''}
        </button>` : '<span></span>';
    return `
      <aside class="rv-card rvx-lap">
        <div class="rvx-lap__top">
          <h3>Lap ${lap.lapNo}</h3>
          ${statusPill(lap)}
        </div>
        <div class="rvx-lap__time"${best ? ' data-rank="session"' : ''}>${lap.timed ? fmtLap(lap.lapMs) : dash}</div>
        <div class="rvx-lap__gap">${best ? '<span class="rvx-best">Session best</span>'
          : gap !== null ? `<b class="${gap > 0 ? 'rvx-loss' : 'rvx-good'}">${fmtDelta(gap)}s</b> to session best` : '&nbsp;'}</div>
        <div class="rvx-lap__sectors"${nSec !== 3 ? ' data-many="true"' : ''}>
          ${sectorsOf(lap, nSec).map((ms, n) => `
            <div><span>Sector ${n + 1}</span><b class="sec"${rank(ms, tSec[n], sSec[n])}>${fmtSector(ms)}</b></div>`).join('')}
        </div>
        ${known(lap.fuelUsedL) || known(lap.veUsedPct) ? `
        <div class="rvx-lap__sub">Fuel &amp; energy</div>
        <div class="rvx-lap__pair">
          <div><span>Fuel used</span><b>${known(lap.fuelUsedL) ? `${fix(lap.fuelUsedL, 2)} L` : dash}</b></div>
          <div><span>Virtual energy</span><b>${known(lap.veUsedPct) ? `${fix(lap.veUsedPct, 2)}%` : dash}</b></div>
        </div>` : ''}
        ${tyres}
        <div class="rvx-lap__acts">
          ${lap.hasTrace ? `
          <button type="button" class="btn btn--sm rvx-lap__study" data-open="${esc(lap.id || '')}">
            <svg class="icon"><use href="#i-activity" /></svg><span>Study this lap</span>
          </button>
          <button type="button" class="btn btn--ghost btn--sm" data-ref="${esc(lap.id || '')}">
            <span>${refLap && refLap.id === lap.id ? 'Stop comparing' : 'Compare against it'}</span>
          </button>` : '<p class="rv-card__note">No telemetry was recorded for this lap, so it cannot be studied corner by corner.</p>'}
        </div>
        <div class="rvx-lap__nav">${nav(prev, -1)}${nav(next, 1)}</div>
      </aside>`;
  }

  function lapsTabHtml(s) {
    const stint = stintOf(s);
    if (!stint) return '';
    const lap = selectedLap(stint);
    return `
      ${stintBarHtml(s, stint)}
      <div class="rvx-split">
        ${lapTableHtml(s, stint, lap)}
        ${lapPanelHtml(s, stint, lap)}
      </div>`;
  }

  /* ---- Tyres & fuel ---- */

  function tyresTabHtml(s) {
    const cards = s.stints.map((stint) => `
      <section class="rv-card rvx-card rvx-stintcard">
        <div class="rvx-card__head">
          <h3>Stint ${stint.no}</h3>
          <span class="rv-legend"><span>${stint.stats.laps} laps · ${fmtSpan(stint.stats.elapsedMs)}${
            known(stint.stats.fuelPerLapL) ? ` · ${fix(stint.stats.fuelPerLapL, 2)} L/lap` : ''}</span></span>
        </div>
        ${sideHtml(stint)}
      </section>`).join('');
    return `
      ${wearLaps(s) > 1 ? `
      <section class="rv-card rvx-card">
        <div class="rvx-card__head">
          <h3>Tyre wear, lap by lap</h3>
          <span class="rv-legend">
            <span style="color:var(--cyan)"><i></i>FL</span>
            <span style="color:var(--rv-session-best)"><i></i>FR</span>
            <span style="color:var(--ok)"><i></i>RL</span>
            <span style="color:var(--warn)"><i></i>RR</span>
          </span>
        </div>
        <div class="rv-chart rv-chart--wear"><canvas></canvas></div>
        <p class="rv-card__note">Percentage of the tyre used, so it climbs as the stint
          goes on. The dashed rules are stint changes — the drop across one is a new set.</p>
      </section>` : ''}
      <div class="rvx-stintcards">${cards}</div>`;
  }

  /* ---- Compare ---- */

  function compareTabHtml(s) {
    const traced = [];
    for (const stint of s.stints) for (const l of stint.laps) if (l.hasTrace && l.timed) traced.push(l);
    traced.sort((a, b) => a.lapMs - b.lapMs);
    const mine = traced.slice(0, 12).map((l) => `
      <div class="rvx-mylap">
        <span class="rvx-mylap__no">L${l.lapNo}</span>
        <b${l.clean && l.lapMs === s.stats.bestMs ? ' data-rank="session"' : ''}>${fmtLap(l.lapMs)}</b>
        ${statusPill(l)}
        <button type="button" class="rv-refbtn" data-ref="${esc(l.id || '')}" data-on="${String(!!refLap && refLap.id === l.id)}"
                title="Compare every other lap against this one">vs</button>
        <button type="button" class="rv-refbtn" data-open="${esc(l.id || '')}" title="Study this lap">Open</button>
      </div>`).join('');
    return `
      <div class="rvx-compare">
        <div class="rvx-compare__main">${boardCardHtml(false)}</div>
        <section class="rv-card rvx-card rvx-compare__mine">
          <div class="rvx-card__head"><h3>Your laps with telemetry</h3></div>
          <p class="rv-card__note">Pick a lap or a board driver to compare with, then open one of your laps.</p>
          ${mine || '<p class="rv-card__note">No lap in this session recorded telemetry.</p>'}
        </section>
      </div>`;
  }

  /* ---------------------------------------------------------------------- */
  /*  One lap (phase 2)                                                     */
  /* ---------------------------------------------------------------------- */

  const speedOf = (kph) =>
    known(kph) ? `${Math.round(speedUnit === 'mph' ? kph * 0.621371 : kph)}` : dash;
  const speedUnitLabel = () => (speedUnit === 'mph' ? 'mph' : 'km/h');

  /** A signed number of seconds, as a driver reads a delta: `+0.18`, `-1.04`. */
  function fmtSec(sec, dp = 2) {
    if (!known(sec)) return dash;
    // Anything inside half of the last digit shown is printed as zero rather
    // than as a signed nothing: "-0.00" reads as a loss and is not one.
    if (Math.abs(sec) < 0.5 / 10 ** dp) return (0).toFixed(dp);
    const s = sec.toFixed(dp);
    return sec > 0 ? `+${s}` : s;
  }

  /**
   * A gap in milliseconds, in words: `2.123 s slower`.
   *
   * The sign alone is not enough on a screen someone meets once. `+` for
   * behind is the sport's own convention and it stays — but on the one figure
   * that says which of these two laps was the quicker, the word is spelled
   * out, because reading it backwards inverts everything else on the page.
   */
  function gapWords(ms) {
    if (!known(ms) || Math.abs(ms) < 5) return 'the same time';
    return `${fix(Math.abs(ms) / 1000, 3)} s ${ms > 0 ? 'slower' : 'faster'}`;
  }

  /**
   * Which of the two laps was actually quicker — `mine`, `theirs`, or null.
   *
   * The map colours by this rather than by which lap you happen to be
   * studying. Null covers both "there is no comparison" and "they set the same
   * time": in neither case is there a faster lap, and a green line that only
   * means "this one is yours" would be the map saying something it cannot back
   * up. Five milliseconds is the same threshold {@link gapWords} calls a draw.
   */
  function fasterOf(view) {
    const mine = view.lap && view.lap.lapMs > 0 ? view.lap.lapMs : null;
    const theirs = view.vs && view.vs.lapMs > 0 ? view.vs.lapMs : null;
    if (mine === null || theirs === null) return null;
    if (Math.abs(mine - theirs) < 5) return null;
    return mine < theirs ? 'mine' : 'theirs';
  }

  /**
   * The gap, said from the side of the person reading it.
   *
   * `gapWords` alone was being printed straight after the OTHER lap's number
   * and time, so the pill read "Lap 7 · 1:59.737 · 2.041 s slower" about a lap
   * that was two seconds FASTER. The gap has always belonged to the lap being
   * studied; it just never said whose it was.
   */
  function yourGapWords(ms) {
    if (!known(ms)) return '';
    if (Math.abs(ms) < 5) return 'the same time';
    return `you were ${gapWords(ms)}`;
  }

  /** Which way a delta went, for colour. A hundredth is inside the noise. */
  const deltaBand = (sec) => {
    if (!known(sec)) return 'none';
    if (sec < -0.01) return 'gain';
    if (sec > 0.01) return 'loss';
    return 'level';
  };

  /* ---------------------------------------------------------------------- */
  /*  The window                                                            */
  /*                                                                        */
  /*  One window, shared by the charts and the map. Zoom is not a property  */
  /*  of a chart here — it is a property of the STRETCH OF ROAD being       */
  /*  studied, and the whole point of the lap view is that everything on it */
  /*  is talking about the same piece of track at the same moment.          */
  /* ---------------------------------------------------------------------- */

  /** The tightest window allowed, as a lap fraction — about 20 m at Spa. */
  const MIN_SPAN = 0.004;
  /**
   * What a click on the map opens up to, when nothing was zoomed yet — in
   * METRES, not in lap fractions.
   *
   * A corner is a corner whatever circuit it is on. A tenth of the lap is
   * 550 m at COTA and 1 360 m at Le Mans, and at either of those the two
   * driven lines are still a couple of pixels apart, which is the state the
   * map was rebuilt to get out of. 260 m is a braking zone, a turn-in and the
   * exit of it, at Brands Hatch and at the Mulsanne alike.
   */
  const CLICK_METRES = 260;

  /** That, as a fraction of THIS lap — bounded, for circuits at both extremes. */
  function clickSpan() {
    const m = lapView && lapView.lengthM > 0 ? lapView.lengthM : 5000;
    return Math.max(0.012, Math.min(0.12, CLICK_METRES / m));
  }

  function setWindow(from, to) {
    if (!lapView) return;
    let a = Math.max(0, Math.min(1, from));
    let b = Math.max(0, Math.min(1, to));
    if (b - a < MIN_SPAN) {
      const mid = (a + b) / 2;
      a = Math.max(0, mid - MIN_SPAN / 2);
      b = Math.min(1, a + MIN_SPAN);
      a = Math.max(0, b - MIN_SPAN);
    }
    lapView.window = [a, b];
    if (lapView.repaint) lapView.repaint();
  }

  /** Zoom about a point of the lap, keeping that point where it is on screen. */
  function zoomAbout(factor, anchorD) {
    if (!lapView) return;
    const [a, b] = lapView.window;
    const span = b - a;
    const next = Math.max(MIN_SPAN, Math.min(1, span * factor));
    if (Math.abs(next - span) < 1e-6) return;
    const anchor = known(anchorD) ? Math.min(b, Math.max(a, anchorD)) : (a + b) / 2;
    // The fraction of the plot the anchor sits at is preserved, which is what
    // makes a wheel zoom land where the pointer is rather than in the middle.
    const f = span > 0 ? (anchor - a) / span : 0.5;
    let from = anchor - f * next;
    if (from < 0) from = 0;
    if (from + next > 1) from = 1 - next;
    setWindow(from, from + next);
  }

  /** Centre the window on a point of the lap, opening it up if it was whole. */
  function focusOn(dd, span) {
    if (!lapView || !known(dd)) return;
    const [a, b] = lapView.window;
    const width = span || (b - a >= 0.999 ? clickSpan() : b - a);
    setWindow(dd - width / 2, dd + width / 2);
  }

  /* ---------------------------------------------------------------------- */
  /*  One lap                                                               */
  /* ---------------------------------------------------------------------- */

  /** Lock-to-lock assumed for drawing a wheel whose lap never recorded one. */
  const WHEEL_FALLBACK_RANGE = 540;

  /**
   * The comparison lap's sample at the same point of the ROAD as the cursor.
   * The two laps are sampled on their own grids, so index `i` of one is not
   * index `i` of the other; distance is the one axis they share.
   */
  function vsIndexAt(view, dd) {
    const vd = view.vs && view.vs.channels && view.vs.channels.d;
    if (!Array.isArray(vd) || !vd.length || !known(dd)) return null;
    let lo = 0;
    let hi = vd.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (vd[mid] < dd) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0 && Math.abs(vd[lo - 1] - dd) < Math.abs(vd[lo] - dd)) lo--;
    return lo;
  }

  /** Whether either lap on screen carries aid columns worth reading. */
  function aidsShown(view) {
    return CHARTS.aidsKnown(view.detail.channels) || !!(view.vs && CHARTS.aidsKnown(view.vs.channels));
  }

  /** Whether the steering can be read as degrees for every lap on screen. */
  function steerInDegrees(view) {
    return CHARTS.steerRangeOf(view.detail.channels) > 0
      && (!view.vs || CHARTS.steerRangeOf(view.vs.channels) > 0);
  }

  /** Steering at one sample: degrees when the lap knows its lock, else % of lock. */
  function steerText(cols, i, degrees) {
    const v = cols && Array.isArray(cols.steer) ? cols.steer[i] : null;
    if (!known(v)) return dash;
    const side = v > 0.005 ? 'R' : v < -0.005 ? 'L' : '';
    const range = CHARTS.steerRangeOf(cols);
    return degrees && range > 0
      ? `${Math.abs(Math.round((v * range) / 2))}°<u>${side}</u>`
      : `${Math.abs(Math.round(v * 100))}<u>%${side ? ` ${side}` : ''}</u>`;
  }

  /**
   * The gear at one sample: R and N spelled as a dash reads them, and a lap
   * that never recorded its gearbox says so rather than reading "0".
   */
  function gearText(cols, i) {
    if (!CHARTS.gearKnown(cols)) return '<u>not recorded</u>';
    const v = i === null || i === undefined ? null : cols.gear[i];
    if (!known(v)) return dash;
    return v < 0 ? 'R' : v === 0 ? 'N' : String(v);
  }

  /**
   * One aid's strength at one sample. A lap recorded before the aid columns
   * could be believed says so, rather than showing its gear shifts as TC.
   */
  function aidText(cols, i, key) {
    if (!CHARTS.aidsKnown(cols)) return '<u>not recorded</u>';
    const v = Array.isArray(cols[key]) ? cols[key][i] : null;
    return known(v) ? `${Math.round(v * 100)}<u>%</u>` : dash;
  }

  /**
   * The wheel angle a lap's sample is drawn at, or null when there is none.
   * A lap that never recorded its lock borrows `fallback` — the other lap's,
   * when that one has it, since a comparison is almost always the same class.
   */
  function wheelDegAt(cols, i, fallback) {
    const v = cols && Array.isArray(cols.steer) && i !== null && i !== undefined ? cols.steer[i] : null;
    if (!known(v)) return null;
    return (v * (CHARTS.steerRangeOf(cols) || fallback || WHEEL_FALLBACK_RANGE)) / 2;
  }

  /** The short name the comparison lap goes by on the map and in the strip. */
  function vsShortName(view) {
    if (!view.vsLap) return 'Them';
    return isBoardRef(view.vsLap) ? `P${view.vsLap.rank}` : `L${view.vsLap.lapNo}`;
  }

  /**
   * Your wheel and theirs, side by side, at the cursor. Canvases in the
   * readout's markup; {@link paintWheels} draws them once it is in the page.
   */
  function wheelsHtml(view) {
    const one = (who, name) => `
      <span class="rv-wheel" data-who="${who}">
        <canvas data-wheel="${who}"></canvas>
        <em>${esc(name)}</em>
      </span>`;
    return `
      <span class="rv-read__cell rv-read__wheels" data-key="wheels"
            title="The wheel at this point of the lap${view.vs ? ' — yours, and theirs at the same point of the road' : ''}">
        <b>Wheel</b>
        <span class="rv-wheels">${one('mine', 'You')}${view.vs ? one('theirs', vsShortName(view)) : ''}</span>
      </span>`;
  }

  /** Draw the readout's wheels at the cursor (straight and dimmed without one). */
  function paintWheels(root, view) {
    if (!root) return;
    const i = view.cursor;
    const ch = view.detail.channels;
    const at = i === null || i === undefined ? null : ch.d[i];
    const vsCols = view.vs ? view.vs.channels : null;
    const mineCanvas = root.querySelector('canvas[data-wheel="mine"]');
    if (mineCanvas) CHARTS.drawWheel(mineCanvas, wheelDegAt(ch, i, CHARTS.steerRangeOf(vsCols)), { who: 'mine' });
    const theirsCanvas = root.querySelector('canvas[data-wheel="theirs"]');
    if (theirsCanvas && vsCols) {
      const j = at === null ? null : vsIndexAt(view, at);
      CHARTS.drawWheel(theirsCanvas, j === null ? null : wheelDegAt(vsCols, j, CHARTS.steerRangeOf(ch)), { who: 'theirs' });
    }
  }

  /** The values at the cursor, or the lap's own headline when there is none. */
  function readoutHtml(view) {
    const d = view.detail;
    const ch = d.channels;
    const i = view.cursor;
    const cell = (key, label, value, band) =>
      `<span class="rv-read__cell" data-key="${key}"${band ? ` data-band="${band}"` : ''}><b>${esc(label)}</b><i>${value}</i></span>`;

    // Nothing under the pointer: the cells stand empty rather than vanishing,
    // so the panel does not change shape every time the mouse leaves the
    // charts. The delta slot says where the time went over the WHOLE lap.
    if (i === null || i === undefined || !ch.d || i >= ch.d.length) {
      const total = view.delta && view.delta.dt.length ? view.delta.dt[view.delta.dt.length - 1] : null;
      return `
        <div class="rv-read" data-idle="true">
          ${view.vs ? cell('delta', 'Delta, whole lap', total === null ? dash : `${fmtSec(total)}<u>s</u>`, deltaBand(total))
            : cell('delta', 'Delta', '<u>no comparison</u>')}
          ${cell('speed', 'Speed', dash)}
          ${cell('gear', 'Gear', dash)}
          ${cell('throttle', 'Throttle', dash)}
          ${cell('brake', 'Brake', dash)}
          ${cell('steer', 'Steering', dash)}
          ${aidsShown(view) ? `${cell('tc', 'TC', dash)}${cell('abs', 'ABS', dash)}` : ''}
          ${cell('where', 'Distance', dash)}
          ${cell('time', 'Time', dash)}
          ${cell('g', 'G lat / lon', dash)}
          ${wheelsHtml(view)}
        </div>`;
    }

    const at = (key, dp) => (Array.isArray(ch[key]) && known(ch[key][i]) ? fix(ch[key][i], dp) : dash);
    // The other lap at the same point of the road, for the cells that show
    // both drivers: yours first, theirs after it in the comparison colour.
    const j = view.vs ? vsIndexAt(view, ch.d[i]) : null;
    const vsCols = view.vs ? view.vs.channels : null;
    const both = (mine, theirs) => (j === null ? mine : `${mine}<small class="rv-read__vs">${theirs}</small>`);
    const degrees = steerInDegrees(view);
    const metres = d.channels.d[i] * (view.lengthM || 0);
    // The gap at the cursor comes off the delta trace by index, because the
    // delta was built on this lap's own grid — see lapDetail.deltaTrace.
    const gapSec = view.delta && known(view.delta.dt[i]) ? view.delta.dt[i] : null;
    const held = view.pin !== null && view.pin !== undefined;
    return `
      <div class="rv-read"${held ? ' data-pinned="true"' : ''}>
        ${cell('delta', held ? 'Delta · held' : 'Delta', gapSec === null ? '<u>no comparison</u>' : `${fmtSec(gapSec)}<u>s</u>`, deltaBand(gapSec))}
        ${cell('speed', 'Speed', `${speedOf(ch.speedKph[i])}<u>${speedUnitLabel()}</u>`)}
        ${cell('gear', 'Gear', both(gearText(ch, i), gearText(vsCols, j)))}
        ${cell('throttle', 'Throttle', `${Math.round(ch.throttle[i] * 100)}<u>%</u>`)}
        ${cell('brake', 'Brake', `${Math.round(ch.brake[i] * 100)}<u>%</u>`)}
        ${cell('steer', 'Steering', both(steerText(ch, i, degrees), steerText(vsCols, j, degrees)))}
        ${aidsShown(view) ? `
        ${cell('tc', 'TC', both(aidText(ch, i, 'tc'), aidText(vsCols, j, 'tc')))}
        ${cell('abs', 'ABS', both(aidText(ch, i, 'abs'), aidText(vsCols, j, 'abs')))}` : ''}
        ${cell('where', 'Distance', `${Math.round(metres)}<u>m</u>`)}
        ${cell('time', 'Time', `${fix(ch.t[i] - ch.t[0], 2)}<u>s</u>`)}
        ${cell('g', 'G lat / lon', `${at('latG', 2)} / ${at('lonG', 2)}`)}
        ${wheelsHtml(view)}
        ${(() => {
          // In a braking zone with a lap to compare against: who braked later.
          const pair = view.vs ? brakePairAt(view, ch.d[i]) : null;
          // Uncoloured on purpose: later is not better. Braking later and
          // running wide is the commonest way to lose a corner, and the delta
          // cell above already says which of you was quicker through it.
          return pair ? cell('brake-point', 'Brake point', esc(laterWords(pair))) : '';
        })()}
        ${held ? `
        <button type="button" class="rv-read__pin" data-unpin
                title="Stop holding this point">release</button>` : ''}
      </div>`;
  }

  /** Which sector the cursor is in, for the header pill. */
  function sectorAt(dd, sectors) {
    if (!sectors) return '';
    if (Array.isArray(sectors.lines)) {
      // N sectors: the first placed line past the cursor names it. A line
      // that could not be placed leaves the answer unknown rather than wrong.
      for (let i = 0; i < sectors.lines.length; i++) {
        const at = sectors.lines[i];
        if (!known(at)) return '';
        if (dd < at) return `S${i + 1}`;
      }
      return `S${sectors.lines.length + 1}`;
    }
    if (known(sectors.s1) && dd < sectors.s1) return 'S1';
    if (known(sectors.s2) && dd < sectors.s2) return 'S2';
    return known(sectors.s1) ? 'S3' : '';
  }

  /**
   * Every other lap of the session that could be laid under this one.
   *
   * Only laps with telemetry, and only from the same session — which is the
   * plan's "your own laps" comparison (decision 2) at its narrowest and
   * fairest: same car, same circuit, same afternoon, same tyres give or take a
   * stint. The session's best is offered first because it is the comparison a
   * driver reaches for nine times out of ten.
   */
  function compareOptions(view) {
    const s = view.session;
    if (!s) return [];
    const laps = [];
    for (const stint of s.stints) {
      for (const lap of stint.laps) {
        if (!lap.hasTrace || lap.id === view.lap.id) continue;
        laps.push(lap);
      }
    }
    const best = known(s.stats.bestMs)
      ? laps.find((l) => l.timed && l.clean && l.lapMs === s.stats.bestMs)
      : null;
    return laps
      .slice()
      .sort((a, b) => {
        if (best && a.id === best.id) return -1;
        if (best && b.id === best.id) return 1;
        return a.lapNo - b.lapNo;
      })
      .map((lap) => ({
        lap,
        label: `Lap ${lap.lapNo}${best && lap.id === best.id ? ' · session best' : ''} · ${
          lap.timed ? fmtLap(lap.lapMs) : 'no time'
        }`,
      }));
  }

  /* ---- The leaderboard as a comparison ---------------------------------- */
  /*
   * Reworked 2026-09-12 after Carl tried the first cut. A rival off the
   * league board belongs to the CIRCUIT, not to a session: pin Mark at Monza
   * and every session and every lap you open at Monza is laid over his, until
   * you unpin him or pin someone else. The first cut held the rival in the
   * same slot as a session lap (cleared on every session change) and offered
   * the board as a dropdown — so the pin was lost by clicking the session
   * list, and finding a driver meant scrolling a <select>. Both gone.
   *
   * Two kinds of reference now, resolved by `activeRef()`:
   *   - `refLap`   one of THIS session's laps, chosen on the sheet. Lasts the
   *                session; going to another session drops it (it belongs to
   *                this one). While set, it shadows the pin.
   *   - `pins`     one board lap per circuit+class, kept per machine. Chosen
   *                from the leaderboard card, which sits on the session screen
   *                where the times are, and folds out under the lap view's bar.
   */

  /** A reference that is a lap on the league board rather than one of ours. */
  const isBoardRef = (ref) => !!ref && ref.board === true;

  /** `trackKey|CLASS` — what a pin is filed under. */
  const circuitKey = (s) => (s && s.trackKey && s.carClass
    ? `${s.trackKey}|${String(s.carClass).toUpperCase()}` : '');

  /** Board pins by circuit, restored on init. */
  let pins = {};
  /** Whether the lap view's fold-out board is open. Lasts the lap. */
  let lapBoardOpen = false;
  /**
   * How the map colours the driven line: `pace` (one colour per lap, the
   * quicker green) or `inputs` (the pedals along the road, with braking
   * points marked). Per machine.
   */
  let mapMode = 'inputs';

  /**
   * Which lines are on the map.
   *
   * Two laps through the same corner are two lines a metre apart, and the
   * fastest way to read one of them is to take the other off — Carl asked for
   * the tick boxes the moment he saw them overlap. The lap is not unloaded:
   * the charts, the delta, the readout and the braking strip are all
   * untouched, because they lay the two laps side by side rather than on top
   * of each other. Per machine, like the colouring.
   */
  let mapLines = { mine: true, vs: true };

  /**
   * How the two lines are weighted against each other — D, E or F.
   *
   * A switcher on purpose and for a while only: the three came out of a
   * mockup Carl picked D from, and two of them come out again once he has
   * chosen on a real lap. Per machine, like the colouring.
   *
   *   D  both finer, each threaded with its own colour
   *   E  yours full width, theirs thin and drawn on top of it
   *   F  E, and theirs threaded too
   */
  let lineStyle = 'd';

  function loadPrefs() {
    try {
      const raw = window.localStorage.getItem('apex.review.pins');
      const parsed = raw ? JSON.parse(raw) : null;
      pins = parsed && typeof parsed === 'object' ? parsed : {};
      // Inputs is the default (Carl, 2026-09-14): the map is there to show
      // where the time went, and the pedals are where it goes.
      mapMode = window.localStorage.getItem('apex.review.mapMode') === 'pace' ? 'pace' : 'inputs';
      const st = window.localStorage.getItem('apex.review.lineStyle');
      lineStyle = st === 'e' || st === 'f' ? st : 'd';
      const lines = window.localStorage.getItem('apex.review.mapLines');
      mapLines = {
        mine: lines !== 'vs',
        vs: lines !== 'mine',
      };
    } catch {
      pins = {};
    }
  }

  function savePins() {
    try { window.localStorage.setItem('apex.review.pins', JSON.stringify(pins)); } catch {
      /* storage off: the pin lasts the run */
    }
  }

  /** The pinned rival for a session's circuit, or null. */
  const pinFor = (s) => pins[circuitKey(s)] || null;

  /**
   * What a lap opened now is laid over: the sheet's own-lap choice if there
   * is one, else the circuit's pin. `lap` is the lap about to be opened, so a
   * reference that IS that lap yields nothing rather than a lap over itself.
   */
  function activeRef(lap) {
    if (refLap && !(lap && refLap.id === lap.id)) return refLap;
    return pinFor(current);
  }

  /** Pin (or, if already pinned, unpin) a board row for the open circuit. */
  function togglePin(ref) {
    const key = circuitKey(current);
    if (!key || !ref) return null;
    const had = pins[key];
    if (had && had.driverId === ref.driverId) delete pins[key];
    else pins[key] = ref;
    savePins();
    // A pin is the circuit's reference; choosing one is choosing to compare
    // against it, so a session lap chosen earlier stops shadowing it.
    refLap = null;
    return pins[key] || null;
  }

  /**
   * A leaderboard row as a reference the rest of this file can hold: what
   * `review:lap` needs to fetch it, and what the captions need to name it.
   * `track_id` comes from the board lookup, which is what makes the row
   * addressable at all — the lap files know the circuit by key.
   */
  function boardRefOf(row) {
    return {
      board: true,
      driverId: row.driver_id,
      trackId: row.track_id,
      carClass: row.car_class || (current ? current.carClass : ''),
      rank: row.rank,
      name: row.is_you ? 'You' : row.display_name || 'Driver',
      isYou: !!row.is_you,
      car: row.car || '',
      lapMs: row.lap_ms,
      hasLine: !!row.has_line,
    };
  }

  /** `P3 Name` — how a board reference is named everywhere it is printed. */
  function refName(ref) {
    if (!ref) return '';
    if (isBoardRef(ref)) return `P${ref.rank} ${ref.name}`;
    return `Lap ${ref.lapNo}`;
  }

  /** Where a reference came from, for the strip. */
  function refWhere(ref) {
    if (!ref) return '';
    if (isBoardRef(ref)) return `leaderboard${ref.car ? ` · ${ref.car}` : ''}`;
    return `this session · stint ${ref.stintNo}`;
  }

  /** One line for the board card when it has no rows to show, or null. */
  function boardNote() {
    switch (board.state) {
      case 'idle':
      case 'loading': return 'Reading the leaderboard…';
      case 'signed-out': return 'Sign in to see the leaderboard and compare against it.';
      case 'error': return 'The leaderboard could not be reached.';
      case 'ok': return board.rows.length ? null : 'Nobody on the dry leaderboard here yet — yours could be the first.';
      default: return null;
    }
  }

  /**
   * Fetch the board for the open session's circuit and class, once. The card
   * is re-rendered in place when it lands rather than through renderDetail():
   * a driver may already be scrubbing a lap, and repainting the whole view to
   * fill a table would drop their cursor.
   */
  async function ensureBoard(session) {
    if (!session || !session.trackKey || !session.carClass) return;
    const sim = session.sim === 'iracing' || session.sim === 'r3e' ? session.sim : 'lmu';
    const key = `${sim}|${session.trackKey}|${session.carClass}`;
    if (board.key === key && board.state !== 'idle' && board.state !== 'error') return;
    board = { key, state: 'loading', rows: [], error: '' };
    let res = null;
    try {
      // The session's own sim's board: each sim has its own (migration 0047).
      res = await window.apex.reviewBoard({ trackKey: session.trackKey, carClass: session.carClass, sim });
    } catch {
      res = null;
    }
    if (board.key !== key) return;
    if (res && res.ok) {
      board = { key, state: 'ok', rows: Array.isArray(res.rows) ? res.rows : [], error: '' };
    } else if (res && res.signedOut) {
      board = { key, state: 'signed-out', rows: [], error: res.error || '' };
    } else {
      board = { key, state: 'error', rows: [], error: (res && res.error) || '' };
    }
    refreshBoardCards();
  }

  /** Swap every board card on screen for the current one, touching nothing else. */
  function refreshBoardCards() {
    if (!els.detail) return;
    for (const host of els.detail.querySelectorAll('[data-boardcard]')) {
      const kind = host.getAttribute('data-boardcard');
      host.outerHTML = kind === 'peek' ? boardPeekHtml() : boardCardHtml(kind === 'lap');
    }
  }

  /**
   * The strip that says what every lap opens against. On the session screen
   * it is sticky, so it is readable however far down the sheet you are; on
   * the lap view it is the bar's first item. Its Clear button clears whichever
   * reference is active — a session lap, or the circuit's pin.
   */
  function refBarHtml() {
    const ref = activeRef(null);
    if (!ref) return '';
    const pinned = isBoardRef(ref);
    return `
      <div class="rv-refbar" data-kind="${pinned ? 'board' : 'own'}">
        <span class="rv-refbar__tag">Comparing against</span>
        <b>${esc(refName(ref))}</b>
        <span class="rv-refbar__where">${esc(refWhere(ref))}</span>
        <span class="rv-refbar__time">${pinned
          ? fmtLap(ref.lapMs)
          : (ref.timed ? fmtLap(ref.lapMs) : dash)}</span>
        <span class="rv-refbar__note">${pinned
          ? 'Pinned to this circuit — every lap you open here is laid over it.'
          : 'Open any lap and it opens against this one.'}</span>
        <button type="button" class="btn btn--ghost btn--sm" data-refclear>
          <svg class="icon"><use href="#i-x" /></svg><span>${pinned ? 'Unpin' : 'Clear'}</span>
        </button>
      </div>`;
  }

  /**
   * The leaderboard for this circuit and class, as a card: every driver's
   * best, with a vs button on each row whose trace is there to compare with.
   * The same button the sheet puts on your own laps, doing the same thing.
   *
   * The DRY board specifically. The boards split by track surface in 0021, and
   * this card exists to be compared against — which needs a trace, and the app
   * keeps one trace per driver per circuit and class, behind the dry board's
   * lap. The wet boards are on the Leaderboard tab, where a time is enough.
   *
   * `inLap` renders the fold-out under the lap view's bar, which also carries
   * this session's other laps as chips — the sheet is not on screen there,
   * and switching to one of your own laps should not cost a trip back to it.
   */
  function boardCardHtml(inLap) {
    const s = current;
    const pin = pinFor(s);
    const note = boardNote();
    const title = `Leaderboard · ${esc([s && clsName(s.carClass), s && s.track].filter(Boolean).join(' at '))}`;

    let body = '';
    if (note) {
      body = `<p class="rv-board__note">${esc(note)}</p>`;
    } else {
      // Fairness pills (fair-chips.js): asked once per board, repainted when they land.
      // On every channel since stable 1.3.27 (beta-only from 1.3.15).
      const fair = window.FairChips ? window.FairChips.sync(s && s.id, board.rows, refreshBoardCards) : null;
      const rows = board.rows.map((row) => {
        const ref = boardRefOf(row);
        const on = !!pin && pin.driverId === row.driver_id;
        const gap = typeof row.gap_ms === 'number' ? `+${(row.gap_ms / 1000).toFixed(3)}` : dash;
        let action = '';
        if (row.is_you) {
          action = '<span class="rv-board__you">you</span>';
        } else if (row.has_trace) {
          action = `<button type="button" class="rv-refbtn" data-pin="${esc(row.driver_id)}"
              data-on="${String(on)}" data-line="${String(!!row.has_line)}"
              title="${on
                ? 'Unpin — stop comparing against this lap'
                : (row.has_line
                  ? 'Compare every lap you open here against this one'
                  : 'Compare against this lap — set before Apex recorded the driven line, so the map shows only yours')}">${
                on ? 'pinned' : 'vs'}</button>`;
        } else {
          action = '<span class="rv-board__none" title="No telemetry on the board for this lap">—</span>';
        }
        return `
          <tr data-you="${String(!!row.is_you)}" data-on="${String(on)}">
            <td class="num">P${row.rank}</td>
            <td class="who">${esc(row.is_you ? 'You' : row.display_name || 'Driver')}</td>
            <td class="car">${esc(row.car || '')}</td>
            <td class="lap">${boardTime(row)}</td>
            <td class="gapc">${gap}</td>
            <td class="ref">${action}</td>
          </tr>${fair ? fair.rowHtml(row, 6) : ''}`;
      }).join('');
      body = `
        <div class="rv-sheet__scroll rv-board__scroll">
          <table class="rv-sheet rv-board__table">
            <thead><tr><th>Pos</th><th>Driver</th><th>Car</th><th>Lap</th><th>Gap</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    // The lap view's fold-out also carries this session's laps, as chips.
    let own = '';
    if (inLap && lapView && lapView.lap) {
      const opts = compareOptions(lapView);
      own = `
        <div class="rv-board__own">
          <span class="rv-board__owntag">This session</span>
          ${opts.length ? opts.map((o) => `<button type="button" class="rv-refbtn rv-refbtn--chip"
              data-ref="${esc(o.lap.id || '')}" data-on="${String(!!refLap && refLap.id === o.lap.id)}"
              title="${esc(o.label)}">L${o.lap.lapNo} <i>${o.lap.timed ? fmtLap(o.lap.lapMs) : dash}</i></button>`).join('')
            : '<span class="rv-board__note">No other lap in this session has telemetry.</span>'}
        </div>`;
    }

    return `
      <div class="rv-card rv-board" data-boardcard="${inLap ? 'lap' : 'session'}">
        <div class="rv-card__head">
          <span class="rv-card__title">${title}</span>
          ${inLap
            ? `<button type="button" class="btn btn--ghost btn--sm" data-lapboard title="Close">
                <svg class="icon"><use href="#i-x" /></svg><span>Close</span>
              </button>`
            : ''}
        </div>
        ${own + body}
      </div>`;
  }

  /**
   * The tick boxes: whose line is on the map.
   *
   * Only with a comparison loaded — with one lap there is nothing to take off
   * — and each box is the colour of the line it switches, so the control says
   * which line is which as well as whether it is there. The last box on
   * cannot be switched off: an empty map answers nothing.
   */
  function linesToggleHtml(view) {
    if (!view.vs || !view.vsLap) return '';
    const theirs = isBoardRef(view.vsLap) ? `P${view.vsLap.rank}` : `L${view.vsLap.lapNo}`;
    const box = (key, label, on, full) => {
      const only = on && !(key === 'mine' ? mapLines.vs : mapLines.mine);
      return `<button type="button" data-mapline="${key}" data-on="${String(on)}"
        aria-pressed="${String(on)}"${only ? ' data-only="true"' : ''}
        title="${esc(only ? `${full} is the only line on the map` : `${on ? 'Take' : 'Put'} ${full} ${on ? 'off' : 'on'} the map`)}"><span>${esc(label)}</span></button>`;
    };
    return `<span class="rv-mapshow" role="group" aria-label="Which lines are on the map">
      ${box('mine', 'You', mapLines.mine, 'your line')}
      ${box('vs', theirs, mapLines.vs, refName(view.vsLap))}
    </span>`;
  }

  /**
   * D | E | F — the line-weight switcher.
   *
   * Temporary, and only where it means anything: inputs mode, with two lines
   * actually on the map. When one of the three wins, this goes and so do the
   * other two.
   */
  function lineStyleHtml(view) {
    if (mapMode !== 'inputs' || !view.vs || !view.vsLap) return '';
    if (!mapLines.mine || !mapLines.vs) return '';
    const opt = (key, label, title) =>
      `<button type="button" data-linestyle="${key}" data-on="${String(lineStyle === key)}"
        title="${esc(title)}">${label}</button>`;
    return `<span class="rv-linestyle" role="group" aria-label="How the two lines are weighted">
      ${opt('d', 'D', 'Both lines finer, each with a thread of its own colour down the middle')}
      ${opt('e', 'E', 'Yours full width, theirs thin and drawn on top of it')}
      ${opt('f', 'F', 'Theirs thin and on top, with a violet thread through it')}
    </span>`;
  }

  /** The zoom controls, and the stretch of road they have arrived at. */
  function zoomHtml(view) {
    // A third segment, Show me, once the coach has steps for this pair (beta).
    const steps = lapCoachSteps(view);
    const showing = !!steps && showmeOn;
    const [a, b] = view.window;
    const whole = b - a >= 0.999;
    const m = view.lengthM || 0;
    const label = whole
      ? 'Whole lap'
      : `${Math.round(a * m)}–${Math.round(b * m)} m`;
    return `
      <div class="rv-zoom">
        <span class="rv-mapmode" role="group" aria-label="How the map colours the line">
          <button type="button" data-mapmode="pace" data-on="${String(!showing && mapMode !== 'inputs')}"
                  title="One colour per lap — the quicker lap green, the slower red">Pace</button>
          <button type="button" data-mapmode="inputs" data-on="${String(!showing && mapMode === 'inputs')}"
                  title="The pedals along the road — red braking, green on the throttle — with a bar where each lap's braking begins">Inputs</button>
          ${steps ? `<button type="button" data-mapmode="showme" data-on="${String(showing)}"
                  title="The coach's worst corners, one at a time, drawn on the map and the charts">Show me</button>` : ''}
        </span>
        ${linesToggleHtml(view)}
        ${lineStyleHtml(view)}
        <span class="rv-zoom__label" data-zoomlabel>${esc(label)}</span>
        <button type="button" class="btn btn--ghost btn--sm rv-zoom__step" data-zoom="out"
                title="Zoom out" aria-label="Zoom out"><span>&minus;</span></button>
        <button type="button" class="btn btn--ghost btn--sm rv-zoom__step" data-zoom="in"
                title="Zoom in" aria-label="Zoom in"><span>+</span></button>
        <button type="button" class="btn btn--ghost btn--sm" data-zoom="reset"
                title="Back to the whole lap"${whole ? ' disabled' : ''}>
          <span>Reset zoom</span>
        </button>
      </div>`;
  }

  /**
   * The micro-sector chips.
   *
   * The load-bearing idea of the whole comparison: they are how a driver gets
   * from "I was 0.7 s slower" to "I was 0.18 s slower in SQ3", and they are the
   * click target that focuses the charts and the map on one piece of road.
   * Without a comparison lap they still divide the lap up and still zoom, they
   * just have no number on them yet.
   */
  /**
   * How much of a micro-sector the window is showing: all of it, some of it,
   * or none. The ribbon always spans the WHOLE lap — it is the lap's own axis
   * — so when the charts are zoomed the ribbon says which piece of the lap
   * they are looking at, the way a minimap does.
   */
  function microState(seg, window) {
    const [a, b] = window;
    if (b - a >= 0.999) return 'false';
    if (seg.from >= a - 1e-6 && seg.to <= b + 1e-6) return 'true';
    if (seg.to > a + 1e-6 && seg.from < b - 1e-6) return 'part';
    return 'false';
  }

  function microHtml(view) {
    if (!view.micro || !view.micro.length) return '';
    return `
      <div class="rv-micro" role="group" aria-label="Micro-sectors, the whole lap"
           title="One block per ~500 m of road, all the way round. What each stretch cost or gained against the other lap; click one and the charts and the map go there.">
        ${view.micro.map((seg) => `
          <button type="button" class="rv-micro__chip" data-micro="${seg.no}"
                  data-band="${deltaBand(seg.deltaSec)}" data-on="${microState(seg, view.window)}"
                  title="${esc(`SQ${seg.no} · ${Math.round(seg.from * (view.lengthM || 0))}–${
                    Math.round(seg.to * (view.lengthM || 0))
                  } m${seg.deltaSec === null ? '' : ` · ${gapWords(seg.deltaSec * 1000)}`}`)}">
            <b>${seg.no}</b>
            <i>${seg.deltaSec === null ? (known(seg.aSec) ? `${seg.aSec.toFixed(1)}s` : dash)
              : fmtSec(seg.deltaSec)}</i>
          </button>`).join('')}
      </div>`;
  }

  /**
   * What the map is showing, in a sentence — including which line is whose.
   *
   * Once the colours mean PACE rather than identity, "which one is mine" stops
   * being answerable from the picture alone, so it is answered here instead.
   * It is one line of prose against a legend nobody reads, and it is only ever
   * one of three cases.
   */
  /**
   * The braking zones of the studied lap paired with the comparison lap's,
   * memoised on the view — they are a fold over two traces and every repaint
   * and readout would otherwise redo it.
   */
  function brakePairsOf(view) {
    if (!view.brakes) {
      view.brakes = view.detail && view.vs
        ? CHARTS.brakePointPairs(view.detail.channels, view.vs.channels, view.lengthM || 0)
        : [];
    }
    return view.brakes;
  }

  /** `you 6 m later` / `you 4 m earlier` / `you braked, they did not`. */
  function laterWords(pair) {
    if (!pair) return '';
    if (pair.laterM === null) return 'you braked here; they did not';
    const m = Math.round(Math.abs(pair.laterM));
    if (m === 0) return 'same point';
    return `you ${m} m ${pair.laterM > 0 ? 'later' : 'earlier'}`;
  }

  /**
   * The braking zone the cursor is in, if any: from a little before the
   * earlier of the two braking points to well past the later one.
   */
  function brakePairAt(view, dd) {
    if (!(view.lengthM > 0)) return null;
    for (const pair of brakePairsOf(view)) {
      const from = pair.theirs ? Math.min(pair.mine.d, pair.theirs.d) : pair.mine.d;
      const to = pair.theirs ? Math.max(pair.mine.d, pair.theirs.d) : pair.mine.d;
      if (dd >= from - 15 / view.lengthM && dd <= to + 90 / view.lengthM) return pair;
    }
    return null;
  }

  /**
   * Every braking zone on the lap, as a strip under the map in inputs mode:
   * where on the road, and who braked later by how much. Clicking a row
   * takes the charts and the map there.
   */
  function brakeTableHtml(view) {
    if (!view.vs || !view.detail.hasLine || !view.vs.hasLine) return '';
    const pairs = brakePairsOf(view);
    if (!pairs.length) return '';
    const L = view.lengthM || 0;
    return `
      <div class="rv-brakes" title="Where each lap first touched the brake for a corner, and who did it later. Click a row to go there.">
        <span class="rv-brakes__tag">Braking points</span>
        ${pairs.map((pair, k) => {
          const band = pair.laterM === null ? 'none' : pair.laterM > 1 ? 'later' : pair.laterM < -1 ? 'earlier' : 'same';
          return `<button type="button" class="rv-brakes__row" data-brake="${k}" data-band="${band}">
            <b>${Math.round(pair.mine.d * L)} m</b>
            <i>${esc(laterWords(pair))}</i>
          </button>`;
        }).join('')}
      </div>`;
  }

  /**
   * Which lines are actually on the map. A lap recorded before the driven
   * line was captured draws nothing — and when that lap is YOURS, the one
   * line on the map is the other driver's, which has to be said in so many
   * words: Carl read a lone rival's line as two lines he could not tell apart.
   */
  function linesOn(view) {
    // What is actually ON THE MAP: a lap with no driven line draws none, and
    // so does one whose tick box is off.
    const both = !!(view.vs && view.vsLap);
    return {
      mine: !!view.detail.hasLine && (!both || mapLines.mine),
      theirs: !!(view.vs && view.vs.hasLine) && (!both || mapLines.vs),
    };
  }

  function inputsLegendHtml(view) {
    const how = 'The line is coloured by the pedals at that point of the road; the bar across a line is where that lap first braked for the corner. The outline says whose line it is, and zoomed in the bars are labelled.';
    const on = linesOn(view);
    const theirs = view.vsLap ? refName(view.vsLap) : '';
    let who = '';
    if (on.mine && on.theirs) {
      who = `<i class="rv-swatch" data-halo="you"></i><span>You — the wider line</span>
        <i class="rv-swatch" data-halo="vs"></i><span>${esc(theirs)} — the finer one</span>
        <em>both carry the pedal colours; the bar across a line is where that lap first braked, and zoomed in each bar says whose it is</em>`;
    } else if (on.theirs) {
      who = `<i class="rv-swatch" data-halo="vs"></i><span>${esc(theirs)} — the only line here</span>
        <em>your lap was recorded before Apex captured the driven line, so your marker follows the centreline and your braking shows only in the readout</em>`;
    } else if (on.mine) {
      who = `<i class="rv-swatch" data-halo="you"></i><span>You</span>
        <em>${view.vs ? `${esc(theirs)}'s lap was recorded before the driven line was captured, so their braking shows only in the readout` : 'Bars mark where you first brake for each corner'}</em>`;
    } else {
      who = '<em>recorded before Apex captured the driven line — the marker follows the centreline and the pedals show on the charts</em>';
    }
    return `<p class="rv-map__legend" title="${esc(how)}">
      <i class="rv-swatch" data-line="brake"></i><span>Braking</span>
      <i class="rv-swatch" data-line="throttle"></i><span>Throttle</span>
      <i class="rv-swatch" data-line="coast"></i><span>Coasting</span>
      ${who}
    </p>`;
  }

  function mapLegendHtml(view) {
    if (mapMode === 'inputs') return inputsLegendHtml(view);
    const how = 'Seen from directly above, to scale; the road is shaded by its elevation, pale for the high ground. Click a corner to frame it, drag the road to move along the lap, scroll to zoom.';
    if (!view.detail.hasLine) {
      const on = linesOn(view);
      return `<p class="rv-map__legend" title="${esc(how)}">
        ${on.theirs
          ? `<i class="rv-swatch" data-line="vs"></i><span>${esc(refName(view.vsLap))} — the only line here</span>
             <em>your lap was recorded before Apex captured the driven line, so your marker follows the centreline</em>`
          : `<i class="rv-swatch" data-line="you"></i>
             <span>Recorded before Apex captured the driven line — the marker follows the centreline.</span>`}
      </p>`;
    }
    if (!view.vs) {
      return `<p class="rv-map__legend" title="${esc(how)}">
        <i class="rv-swatch" data-line="you"></i><span>Your line</span>
      </p>`;
    }
    const theirs = refName(view.vsLap);
    const faster = fasterOf(view);
    if (!faster) {
      return `<p class="rv-map__legend" title="${esc(how)}">
        <i class="rv-swatch" data-line="you"></i><span>You</span>
        <i class="rv-swatch" data-line="vs"></i><span>${esc(theirs)}</span>
        <em>same time — neither is the quicker</em>
      </p>`;
    }
    const mine = faster === 'mine';
    return `<p class="rv-map__legend" title="${esc(how)}">
      <i class="rv-swatch" data-line="quicker"></i><span>${mine ? 'You' : esc(theirs)}</span>
      <i class="rv-swatch" data-line="slower"></i><span>${mine ? esc(theirs) : 'You'}</span>
      <em>green is the quicker lap; each line carries its own car at the point you are reading</em>
    </p>`;
  }

  function lapViewHtml(view) {
    const d = view.detail;
    const lap = view.lap;
    const s = view.session;
    const best = s && known(s.stats.bestMs) ? s.stats.bestMs : null;
    const gap = best !== null && lap.timed && lap.lapMs !== best ? lap.lapMs - best : null;
    const vsGap = view.vs && view.vs.lapMs > 0 && lap.lapMs > 0 ? lap.lapMs - view.vs.lapMs : null;

    const sectorChip = (n, ms) => `
      <span class="rv-chip"><b>S${n}</b>${known(ms) ? fmtSector(ms) : dash}</span>`;
    // Three sectors, or the N an iRacing circuit is cut into — the lap's own
    // list first, the trace file's (lapDetail) when the record predates it.
    const nSec = s ? sectorCountOf(s.stats) : 3;
    const lapSecs = nSec === 3 && !(d && Array.isArray(d.sectorsMs))
      ? sectorsOf(lap, 3)
      : Array.isArray(lap.sectorsMs) ? lap.sectorsMs
        : d && Array.isArray(d.sectorsMs) ? d.sectorsMs : sectorsOf(lap, nSec);

    // The cockpit (2026-09-13). One command row, then two columns that fill
    // the window: the channels on the left with the micro-sector ribbon fused
    // to their distance axis, the circuit on the right with the cursor readout
    // under it. Nothing on this screen scrolls; a driver studying a braking
    // zone should not be scrolling to find the map that shows it. The
    // leaderboard slides in over the map when asked for — the charts never
    // move for it.
    const where = [d.track, d.car].filter(Boolean).join(' · ');
    return `
      <div class="rv-lap">
        <div class="rv-lap__bar">
          <button type="button" class="btn btn--ghost btn--sm" data-lapback title="Back to the session">
            <svg class="icon"><use href="#i-arrow-left" /></svg><span>Session</span>
          </button>
          <span class="rv-lap__name" title="${esc(where)}">Lap ${lap.lapNo}<i> · stint ${lap.stintNo}</i></span>
          <span class="rv-lap__time"${lap.clean && best !== null && lap.lapMs === best ? ' data-best="true"' : ''}>${
            lap.timed ? fmtLap(lap.lapMs) : dash
          }</span>
          ${gap === null ? '' : `<span class="rv-lap__gap" title="Against the session best">${fmtDelta(gap)}</span>`}
          ${lap.clean ? '' : lap.dirty.map((why) =>
            `<span class="rv-flag" data-why="${esc(why)}">${esc(why)}</span>`).join('')}
          <span class="rv-lap__chips"${lapSecs.length !== 3 ? ' data-many="true"' : ''}>
            ${lapSecs.map((ms, k) => sectorChip(k + 1, ms)).join('')}
          </span>

          <span class="rv-lap__vs">
            ${view.vs ? `<span class="rv-cmp__read" data-band="${deltaBand(vsGap === null ? null : vsGap / 1000)}"
                  title="Dashed on the charts, in each channel's own colour. On the map the quicker of the two laps is green and the slower red.">
              <i class="rv-cmp__swatch" aria-hidden="true"></i>
              <span class="rv-cmp__tag">vs</span>
              <b>${esc(refName(view.vsLap))}</b>
              ${isBoardRef(view.vsLap) && view.vs.car ? `<em>${esc(view.vs.car)}</em>` : ''}
              <span>${view.vs.lapMs > 0 ? fmtLap(view.vs.lapMs) : dash}</span>
              ${vsGap === null ? '' : `<i>${esc(yourGapWords(vsGap))}</i>`}
            </span>` : `<span class="rv-cmp rv-cmp--none">${view.vsLap && !view.vsError ? 'Reading the other lap…' : 'Nothing to compare against'}</span>`}
            ${view.vsError ? `<span class="rv-cmp--none">${esc(view.vsError)}</span>` : ''}
            <button type="button" class="btn btn--ghost btn--sm" data-lapboard aria-expanded="${String(lapBoardOpen)}"
                    title="Choose who to compare against — the leaderboard for this circuit, or another lap of this session">
              <svg class="icon"><use href="#i-list-ordered" /></svg><span>${view.vs ? 'Change' : 'Compare with'}</span>
            </button>
          </span>

          ${zoomHtml(view)}
        </div>

        <div class="rv-lap__body">
          <div class="rv-lap__charts">
            <div class="rv-chan" title="Move to read · click to hold a point on the map · drag across a stretch to zoom it · scroll to zoom · shift-drag to pan"><canvas></canvas></div>
            ${microHtml(view)}
          </div>
          <aside class="rv-lap__side">
            ${showmeOn && lapCoachSteps(view) ? '<div class="rv-showme"></div>' : ''}
            <div class="rv-map">${view.map ? '<canvas></canvas>' : `
              <div class="rv-map__none">
                <svg class="icon"><use href="#i-circuit" /></svg>
                <span>No circuit shape for ${esc(d.track || 'this track')} yet.</span>
              </div>`}</div>
            ${mapLegendHtml(view)}
            <div class="rv-readwrap">${readoutHtml(view)}</div>
            <div class="rv-vitals">
              <span title="Highest speed anywhere on the lap"><b>V-max</b> ${speedOf(d.vMaxKph)} ${speedUnitLabel()}</span>
              ${view.elevation ? `<span><b>Elevation</b> ${Math.round(view.elevation)} m rise</span>` : ''}
            </div>
            ${mapMode === 'inputs' ? brakeTableHtml(view) : ''}
            ${lapBoardOpen ? `<div class="rv-drawer">${boardCardHtml(true)}</div>` : ''}
          </aside>
        </div>
      </div>`;
  }

  /**
   * Paint the lap view and wire the scrub, the zoom and the map.
   *
   * The cursor is an INDEX into the columns, not a pixel and not a distance:
   * every readout, the map marker and the vertical rule all have to name the
   * same sample, and carrying anything else means three places rounding a
   * distance back to an index and disagreeing about it.
   *
   * The window, by contrast, IS a pair of distances — it has to be, because the
   * map and the charts index their samples differently and the one thing they
   * agree on is where they are on the road.
   */
  function paintLapView() {
    const view = lapView;
    if (!view || !view.detail || !els.detail) return;
    const chanWrap = els.detail.querySelector('.rv-chan');
    const mapWrap = els.detail.querySelector('.rv-map');
    const readout = els.detail.querySelector('.rv-readwrap');
    if (!chanWrap) return;
    const canvas = chanWrap.querySelector('canvas');
    const mapCanvas = mapWrap ? mapWrap.querySelector('canvas') : null;
    const ch = view.detail.channels;
    let geom = null;

    const repaint = () => {
      const cursorD = view.cursor === null ? -1 : ch.d[view.cursor];
      const showme = showmeOn && view.showStep ? view.showStep : null;
      geom = CHARTS.drawChannels(
        canvas, ch,
        CHARTS.channelBands({
          mph: speedUnit === 'mph',
          delta: !!view.delta,
          aids: aidsShown(view),
          steerDeg: steerInDegrees(view),
        }),
        {
          sectors: view.detail.sectors,
          lengthM: view.lengthM,
          cursorD,
          window: view.window,
          select: view.select,
          vs: view.vs ? view.vs.channels : null,
          delta: view.delta,
          micro: view.micro,
          marks: showme ? showme.marks : undefined,
        },
      );
      if (mapCanvas && view.map) {
        const out = CHARTS.drawLapMap(mapCanvas, view.map, ch, {
          sectors: view.detail.sectors,
          cursorD,
          cursorIndex: view.cursor === null ? -1 : view.cursor,
          window: view.window,
          pan: view.mapPan || null,
          show: mapLines,
          lines: lineStyle,
          vs: view.vs ? view.vs.channels : null,
          faster: fasterOf(view),
          // Show me draws on the pedal colours: a braking mark means most
          // where the road under it says where the brake was.
          mode: showme ? 'inputs' : mapMode,
          marks: showme ? showme.marks : undefined,
          arrows: showme ? showme.arrows : undefined,
          lengthM: view.lengthM,
          // What to write on the other lap's braking bars when zoomed: the
          // same short name the readout and the strip use for it.
          vsLabel: view.vsLap ? (isBoardRef(view.vsLap) ? `P${view.vsLap.rank}` : `L${view.vsLap.lapNo}`) : '',
        });
        view.mapGeom = out ? out.geom : null;
        // The cursor is the only thing that says a zoomed map can be dragged,
        // so it is set from the same fact the drag handler gates on.
        mapCanvas.dataset.pan = String(!!(out && out.zoom > 1.05));
      }
      if (readout) {
        readout.innerHTML = readoutHtml(view);
        paintWheels(readout, view);
      }

      // The window moved, so the two things that describe it have to move with
      // it. Rewritten in place rather than by re-rendering the card: a zoom
      // must not cost the canvases their event listeners.
      const label = els.detail.querySelector('[data-zoomlabel]');
      const [a, b] = view.window;
      const whole = b - a >= 0.999;
      if (label) {
        label.textContent = whole
          ? 'Whole lap'
          : `${Math.round(a * view.lengthM)}–${Math.round(b * view.lengthM)} m`;
      }
      const reset = els.detail.querySelector('[data-zoom="reset"]');
      if (reset) reset.disabled = whole;
      for (const chip of els.detail.querySelectorAll('.rv-micro__chip')) {
        const seg = view.micro[Number(chip.dataset.micro) - 1];
        if (!seg) continue;
        chip.setAttribute('data-on', microState(seg, view.window));
      }
    };
    view.repaint = repaint;
    repaint();
    mountLapShowMe(view);

    // Distance -> index by binary search: `d` is sorted and a lap is a couple
    // of thousand points, but this runs on every mouse move.
    const indexAt = (dd) => {
      let lo = 0;
      let hi = ch.d.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (ch.d[mid] < dd) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && Math.abs(ch.d[lo - 1] - dd) < Math.abs(ch.d[lo] - dd)) return lo - 1;
      return lo;
    };

    /** Where on the LAP a pixel across the charts is, honouring the window. */
    const distanceAtX = (clientX) => {
      const box = canvas.getBoundingClientRect();
      const x = clientX - box.left;
      const f = (x - geom.x0) / Math.max(1, geom.x1 - geom.x0);
      const [a, b] = view.window;
      return Math.min(b, Math.max(a, a + Math.min(1, Math.max(0, f)) * (b - a)));
    };

    /** Far enough from where the button went down to be a drag, not a click. */
    const DRAG_PX = 4;

    const onMove = (evt) => {
      if (!geom) return;
      if (drag) {
        const moved = Math.abs(evt.clientX - drag.x) > DRAG_PX;
        if (moved) drag.moved = true;
        if (drag.pan) {
          // Panning: the road under the pointer stays under the pointer.
          const span = drag.to - drag.from;
          const per = span / Math.max(1, geom.x1 - geom.x0);
          const from = Math.max(0, Math.min(1 - span, drag.from + (drag.x - evt.clientX) * per));
          setWindow(from, from + span);
          return;
        }
        if (drag.moved) {
          // Dragging out a stretch of road to zoom to. Shown as it is drawn,
          // because a selection you cannot see until you let go is a guess.
          view.select = [drag.d, distanceAtX(evt.clientX)];
          view.cursor = indexAt(view.select[1]);
          repaint();
          return;
        }
      }
      const next = indexAt(distanceAtX(evt.clientX));
      if (next === view.cursor) return;
      view.cursor = next;
      repaint();
    };
    const onLeave = () => {
      // Back to the held point, not to nothing: that is what holding one is
      // for — the map keeps showing the corner while you read the sheet.
      if (view.cursor === view.pin) return;
      view.cursor = view.pin;
      repaint();
    };

    // The wheel zooms about the pointer. `passive: false` because the whole
    // point is to stop the panel scrolling underneath the gesture.
    const onWheel = (evt) => {
      if (!geom) return;
      evt.preventDefault();
      zoomAbout(evt.deltaY > 0 ? 1.25 : 0.8, distanceAtX(evt.clientX));
    };

    let drag = null;
    const onDown = (evt) => {
      if (!geom) return;
      const zoomed = view.window[1] - view.window[0] < 0.999;
      drag = {
        x: evt.clientX,
        d: distanceAtX(evt.clientX),
        from: view.window[0],
        to: view.window[1],
        moved: false,
        // Shift pans, and only once there is somewhere to pan to. Plain drag
        // is the one a driver reaches for first, so it gets the gesture that
        // does the useful thing: pick out a corner and fill the charts with it.
        pan: evt.shiftKey && zoomed,
      };
      canvas.setAttribute('data-drag', drag.pan ? 'pan' : 'select');
      evt.preventDefault();
    };

    const onUp = (evt) => {
      if (!drag) return;
      const was = drag;
      drag = null;
      canvas.removeAttribute('data-drag');
      view.select = null;
      if (was.pan) { repaint(); return; }

      if (!was.moved) {
        // A click holds this point: the map marker stays on it after the
        // pointer has gone, which is what makes it possible to look at the
        // corner rather than at the chart.
        view.pin = indexAt(was.d);
        view.cursor = view.pin;
        // From the whole lap it also takes the map TO that corner, which is
        // the useful thing to do with a click on 5 km of road. Already zoomed,
        // it holds and nothing moves — recentring under every click would make
        // the view feel like it was being dragged out from under the pointer.
        if (was.to - was.from >= 0.999) focusOn(was.d);
        else repaint();
        return;
      }

      const to = distanceAtX(evt && evt.clientX !== undefined ? evt.clientX : was.x);
      setWindow(Math.min(was.d, to), Math.max(was.d, to));
    };

    const onResize = () => repaint();

    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('resize', onResize);

    // The map is the other half of the same control: click a corner and every
    // chart beside it follows you there.
    let mapDrag = null;
    let mapDragged = false;

    const onMapClick = (evt) => {
      // A drag that ended on this canvas still fires a click. Swallow it once:
      // letting go after moving the map half a lap must not also re-pin the
      // cursor wherever the pointer happened to stop.
      if (mapDragged) { mapDragged = false; return; }
      if (!view.mapGeom) return;
      const box = mapCanvas.getBoundingClientRect();
      const dd = CHARTS.distanceAtPoint(
        view.mapGeom, evt.clientX - box.left, evt.clientY - box.top,
      );
      if (dd === null) return;
      view.pin = indexAt(dd);
      view.cursor = view.pin;
      focusOn(dd);
    };
    const onMapWheel = (evt) => {
      evt.preventDefault();
      const [a, b] = view.window;
      // Zoom about the piece of road under the pointer, the way the charts
      // already do about the pixel under it — put the pointer on the hairpin,
      // scroll, and arrive at the hairpin rather than at the middle of
      // whatever was framed. Off the road entirely, the middle is honest.
      const box = mapCanvas.getBoundingClientRect();
      const at = view.mapGeom
        ? CHARTS.stationNear(view.mapGeom, evt.clientX - box.left, evt.clientY - box.top, null)
        : null;
      // Stepped with the size of the notch, so a trackpad glides where a
      // fixed 1.25 per event lurched.
      const k = Math.min(1.5, Math.max(0.67, Math.exp(evt.deltaY * 0.0016)));
      zoomAbout(k, at === null ? (a + b) / 2 : at);
    };

    /**
     * Drag the map.
     *
     * The road follows the hand: the point of track under the pointer when
     * the button went down stays under it, in both axes, for as long as the
     * drag lasts. That is only possible because the plan is HELD — see
     * `holdPlan` in review-charts — and the picture translated. The first cut
     * re-framed the window on every mouse move, which re-fitted the camera to
     * a new stretch of road thirty times a second: the map rescaled and
     * re-centred continuously, only motion along the frozen tangent did
     * anything at all, and each frame cost the whole projection twice over.
     * Carl: "very clunky".
     *
     * The window still follows, so the charts walk along the lap with the
     * map; it is the map's FRAMING that is left alone until the button comes
     * up, and the one re-fit happens there.
     */

    /** How far the camera may wander before the circuit would leave the box. */
    const centreBounds = (g, w, h) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < g.n; i++) {
        const sc = g.screen[i];
        const mx = (sc.lx + sc.rx) / 2;
        const my = (sc.ly + sc.ry) / 2;
        if (mx < x0) x0 = mx;
        if (mx > x1) x1 = mx;
        if (my < y0) y0 = my;
        if (my > y1) y1 = my;
      }
      const m = Math.min(w, h) * 0.3;
      return [x0 - m, x1 + m, y0 - m, y1 + m];
    };

    const onMapDown = (evt) => {
      const g = view.mapGeom;
      if (!g || !(g.zoom > 1.05)) return;
      if (!CHARTS.holdPlan(true)) return;
      const box = mapCanvas.getBoundingClientRect();
      const [a, b] = view.window;
      mapDrag = {
        x: evt.clientX,
        y: evt.clientY,
        dx: 0,
        dy: 0,
        w: box.width,
        h: box.height,
        span: b - a,
        at: (a + b) / 2,
        geom: g,
        bounds: centreBounds(g, box.width, box.height),
        moved: false,
        raf: 0,
      };
      mapCanvas.setAttribute('data-drag', 'pan');
      evt.preventDefault();
    };

    const onMapMove = (evt) => {
      const d = mapDrag;
      if (!d) return;
      const rawX = evt.clientX - d.x;
      const rawY = evt.clientY - d.y;
      if (!d.moved && Math.hypot(rawX, rawY) <= DRAG_PX) return;
      d.moved = true;
      // Where the middle of the canvas now falls on the held plan, clamped so
      // the circuit can never be flung off the edge and lost.
      const [bx0, bx1, by0, by1] = d.bounds;
      const cx = Math.min(bx1, Math.max(bx0, d.w / 2 - rawX));
      const cy = Math.min(by1, Math.max(by0, d.h / 2 - rawY));
      d.dx = d.w / 2 - cx;
      d.dy = d.h / 2 - cy;
      // One repaint per frame. A mouse reports faster than the screen draws,
      // and a map that tried to keep up with the mouse was drawing frames
      // nobody would ever see.
      if (d.raf) return;
      d.raf = window.requestAnimationFrame(() => {
        if (mapDrag !== d) return;
        d.raf = 0;
        view.mapPan = { dx: d.dx, dy: d.dy };
        // Which stretch of road is in the middle of the canvas now — that is
        // the window the charts should be showing. The hint keeps it from
        // jumping to the other side of a hairpin.
        const at = CHARTS.stationNear(d.geom, d.w / 2 - d.dx, d.h / 2 - d.dy, d.at);
        if (at === null) {
          if (view.repaint) view.repaint();
          return;
        }
        d.at = Math.min(1 - d.span / 2, Math.max(d.span / 2, at));
        setWindow(d.at - d.span / 2, d.at + d.span / 2);
      });
    };

    const onMapUp = () => {
      const d = mapDrag;
      if (!d) return;
      mapDrag = null;
      if (d.raf) window.cancelAnimationFrame(d.raf);
      mapDragged = d.moved;
      view.mapPan = null;
      CHARTS.holdPlan(false);
      mapCanvas.removeAttribute('data-drag');
      // The one re-fit: the stretch the pan arrived at, framed the way every
      // other way of getting there frames it.
      if (d.moved) setWindow(d.at - d.span / 2, d.at + d.span / 2);
      else if (view.repaint) view.repaint();
    };

    if (mapCanvas) {
      mapCanvas.addEventListener('click', onMapClick);
      mapCanvas.addEventListener('wheel', onMapWheel, { passive: false });
      mapCanvas.addEventListener('mousedown', onMapDown);
      // On the window, not the canvas: a pan that stops the moment the pointer
      // leaves a 390px box is a pan you have to keep rescuing.
      window.addEventListener('mousemove', onMapMove);
      window.addEventListener('mouseup', onMapUp);
    }

    lapOff = () => {
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('mousemove', onMapMove);
      window.removeEventListener('mouseup', onMapUp);
      window.removeEventListener('resize', onResize);
      if (mapCanvas) {
        mapCanvas.removeEventListener('click', onMapClick);
        mapCanvas.removeEventListener('wheel', onMapWheel);
        mapCanvas.removeEventListener('mousedown', onMapDown);
      }
      if (lapView) lapView.repaint = null;
    };
  }

  /**
   * What `review:lap` is asked for one lap and its comparison — and, the same
   * object, what `review:coach` is asked (the coach reads the same pair).
   */
  function lapCompareArgs(lap, vsLap) {
    return {
      id: lap.id,
      at: lap.at,
      haveMapKey: heldMapKey,
      // One of ours by id, or a board lap by the league's own key for it.
      vs: !vsLap ? null
        : isBoardRef(vsLap)
          ? { board: { driverId: vsLap.driverId, trackId: vsLap.trackId, carClass: vsLap.carClass } }
          : { id: vsLap.id, at: vsLap.at },
    };
  }

  /**
   * Open one lap for study, optionally with another laid under it.
   *
   * `lap` is the ReviewLap from the sheet; `vsLap` is the one to compare
   * against, and passing it re-reads BOTH traces rather than patching the
   * comparison onto what is already on screen — the delta and the micro-sector
   * splits are computed in main from the two traces together, and half of that
   * answer computed here would be a second implementation to keep in step.
   */
  async function openLap(lap, vsLap) {
    if (!lap || !lap.id) return;
    // The analytics slug for "someone actually analysed a lap", as opposed to
    // arriving on the tab. Counted here rather than at the click sites because
    // every route in — the sheet, a board comparison, the map — ends up here.
    window.APEX_FEATURE_CATALOG?.note('action:review.lap');
    // The reference chosen on the sheet follows you into every lap you open,
    // which is the whole point of choosing it there.
    if (vsLap === undefined) vsLap = activeRef(lap);
    if (chartOff) { chartOff(); chartOff = null; }
    if (lapOff) { lapOff(); lapOff = null; }
    // A window survives a change of comparison lap: the driver is still looking
    // at the same corner, and having it jump back to the whole lap every time
    // they pick a reference makes the picker feel like it lost their place.
    const held = lapView && lapView.lap === lap ? lapView.window : [0, 1];
    lapView = {
      lap,
      vsLap: vsLap || null,
      session: current,
      detail: null,
      vs: null,
      delta: null,
      micro: [],
      map: null,
      mapGeom: null,
      cursor: null,
      // The sample the map is held on. The scrub cursor follows the pointer and
      // is gone the moment it leaves the charts, which is right for reading a
      // lap and useless for studying one point of it — so a click PINS a
      // sample, and leaving the charts falls back to that rather than to
      // nothing.
      pin: null,
      select: null,
      lengthM: 0,
      window: held,
      elevation: 0,
      repaint: null,
    };
    const mine = lapView;
    renderDetail();
    // The league board for this circuit, so the picker can offer it. Fetched
    // beside the lap rather than before it: the lap is on disk and the board
    // is a round trip, and nobody should wait for a dropdown to read a lap.
    void ensureBoard(current);
    let res = null;
    try {
      res = await window.apex.reviewLap(lapCompareArgs(lap, vsLap));
    } catch {
      res = null;
    }
    // A click that lands after the driver has already gone back, or moved on to
    // another lap, must not paint over what they are looking at now.
    if (lapView !== mine) return;
    if (!res || !res.detail) {
      lapView.error = (res && res.reason === 'no-trace')
        ? 'No telemetry was recorded for this lap.'
        : 'That lap could not be found on disk.';
      renderDetail();
      return;
    }
    lapView.detail = res.detail;
    lapView.vs = res.vs || null;
    lapView.delta = res.delta || null;
    lapView.micro = Array.isArray(res.micro) ? res.micro : [];
    if (vsLap && !res.vs) {
      lapView.vsLap = null;
      const who = refName(vsLap);
      if (isBoardRef(vsLap)) {
        // A board lap can fail in ways one of ours cannot: it lives in the
        // league, and the league needs an account and a connection.
        lapView.vsError = res.vsReason === 'signed-out'
          ? 'Sign in to compare with the leaderboard.'
          : res.vsReason === 'no-trace'
            ? `${who}'s lap has no telemetry to compare against.`
            : `${who}'s lap could not be fetched from the league.`;
      } else {
        lapView.vsError = res.vsReason === 'no-trace'
          ? `${who} has no telemetry to compare against.`
          : `${who} could not be read.`;
      }
    }
    if (res.map) {
      heldMap = res.map;
      heldMapKey = res.detail.mapKey;
    }
    lapView.map = res.detail.mapKey === heldMapKey ? heldMap : null;
    lapView.lengthM = (lapView.map && lapView.map.lengthM)
      || (current && current.trackLengthM) || 0;
    lapView.elevation = elevationRise(lapView.map);
    renderDetail();
    // BETA: the coach's read of this pair, for the "Show me" segment. Asked
    // after the lap is on screen — nobody waits for the coach to read a lap.
    if (lapView.vsLap && coachAllowed(current)) {
      const entry = coachEntry(lap, lapView.vsLap);
      if (entry.state !== 'ok') {
        void fetchCoach(entry, lap, lapView.vsLap).then(() => {
          if (lapView === mine && entry.state === 'ok' && entry.res.show.length) renderDetail();
        });
      }
    }
  }

  /** Where the cursor is on the lap, for a zoom that has no pointer of its own. */
  function cursorDistance() {
    if (!lapView || !lapView.detail || lapView.cursor === null) return null;
    return lapView.detail.channels.d[lapView.cursor];
  }

  /** How much the circuit climbs, end to end — the one number the map cannot say. */
  function elevationRise(map) {
    if (!map || !Array.isArray(map.points) || !map.points.length) return 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of map.points) {
      const e = p[2];
      if (!known(e)) continue;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
    }
    return hi > lo ? hi - lo : 0;
  }

  /** The one control both half-states of the lap view need. */
  function backBar(lap) {
    return `
      <div class="rv-card rv-lap__bar">
        <button type="button" class="btn btn--ghost btn--sm" data-lapback>
          <svg class="icon"><use href="#i-arrow-left" /></svg><span>Session</span>
        </button>
        <span class="rv-lap__name">Lap ${lap ? lap.lapNo : ''}</span>
      </div>`;
  }

  function closeLap() {
    if (lapOff) { lapOff(); lapOff = null; }
    lapView = null;
    renderDetail();
  }

  /* ---------------------------------------------------------------------- */
  /*  Coach (BETA, 2026-10-29)                                              */
  /*                                                                        */
  /*  One lap against the reference picked on Compare, read by the coach:  */
  /*  `apex.reviewCoach(args)` with the very args the lap view sends        */
  /*  `review:lap` ({@link lapCompareArgs}), answering `{ ok, report,       */
  /*  breakdown, show }`. The markup is review-coach.js; this is the        */
  /*  loading, the two canvases and "Show me" driving them.                 */
  /* ---------------------------------------------------------------------- */

  const refKeyOf = (ref) => (!ref ? '' : isBoardRef(ref) ? `board:${ref.driverId}:${ref.trackId}:${ref.carClass}` : `lap:${ref.id}`);

  /** The cache entry for one lap pair, made on first ask. */
  function coachEntry(lap, ref) {
    const key = `${lap.id}|${refKeyOf(ref)}`;
    let entry = coachCache.get(key);
    if (!entry) {
      entry = { key, state: 'idle', res: null, error: '', lapState: 'idle', lap: null, map: null, showIdx: 0, noted: false };
      coachCache.set(key, entry);
    }
    return entry;
  }

  /** Ask the coach, once per pair (again only after an error and a retry). */
  async function fetchCoach(entry, lap, ref) {
    if (entry.state !== 'idle') return entry;
    if (!window.apex || typeof window.apex.reviewCoach !== 'function') {
      entry.state = 'error';
      entry.error = 'This build has no coach.';
      return entry;
    }
    entry.state = 'loading';
    let res = null;
    try {
      res = await window.apex.reviewCoach(lapCompareArgs(lap, ref));
    } catch (err) {
      res = { ok: false, error: err && err.message };
    }
    if (!res || !res.ok) {
      entry.state = 'error';
      entry.error = (res && res.error) || 'The coach could not read this pair of laps.';
      return entry;
    }
    entry.res = {
      report: res.report || null,
      breakdown: res.breakdown || null,
      show: Array.isArray(res.show) ? res.show.filter((st) => st && Array.isArray(st.window)) : [],
    };
    entry.state = 'ok';
    return entry;
  }

  /** The two traces for the Coach tab's own map and charts — `review:lap`, as the lap view reads them. */
  async function fetchCoachLap(entry, lap, ref) {
    if (entry.lapState !== 'idle') return entry;
    entry.lapState = 'loading';
    let res = null;
    try {
      res = await window.apex.reviewLap(lapCompareArgs(lap, ref));
    } catch {
      res = null;
    }
    if (!res || !res.detail) {
      entry.lapState = 'error';
      return entry;
    }
    if (res.map) {
      heldMap = res.map;
      heldMapKey = res.detail.mapKey;
    }
    entry.lap = res;
    entry.map = res.detail.mapKey === heldMapKey ? heldMap : null;
    entry.lapState = 'ok';
    return entry;
  }

  /** The steps "Show me" has for the lap view's pair, or null. Beta-gated. */
  function lapCoachSteps(view) {
    if (!view || !view.lap || !view.vsLap || !coachAllowed(view.session)) return null;
    const entry = coachCache.get(`${view.lap.id}|${refKeyOf(view.vsLap)}`);
    return entry && entry.state === 'ok' && entry.res.show.length ? entry.res.show : null;
  }

  /**
   * A step's window, sanitised, with a little road either side — a mark on
   * the very edge of the frame sits under the map's locator and the charts'
   * axis — and never tighter than the lap view allows.
   */
  function stepWindow(step) {
    const w = step && Array.isArray(step.window) ? step.window : [0, 1];
    let a = known(w[0]) ? Math.max(0, Math.min(1, w[0])) : 0;
    let b = known(w[1]) ? Math.max(0, Math.min(1, w[1])) : 1;
    if (b < a) [a, b] = [b, a];
    const pad = (b - a) * 0.1;
    a = Math.max(0, a - pad);
    b = Math.min(1, b + pad);
    if (b - a < MIN_SPAN) {
      const mid = (a + b) / 2;
      a = Math.max(0, mid - MIN_SPAN / 2);
      b = Math.min(1, a + MIN_SPAN);
    }
    return [a, b];
  }

  /**
   * The lap view's step-through, in the side column above the map. Each step
   * frames its corner (the shared window, so the charts follow) and the
   * repaint draws its marks. A re-render keeps the step it was on and does
   * not re-frame it, so switching a line off does not throw the zoom away.
   */
  function mountLapShowMe(view) {
    if (lapShowMe) { lapShowMe.destroy(); lapShowMe = null; }
    const el = els.detail && els.detail.querySelector('.rv-showme');
    const steps = lapCoachSteps(view);
    if (!el || !steps || !window.ShowMe) return;
    const entry = coachCache.get(`${view.lap.id}|${refKeyOf(view.vsLap)}`);
    lapShowMe = window.ShowMe.mount(el, {
      steps,
      start: entry ? entry.showIdx : 0,
      onStep: (step, i) => {
        const fresh = view.showStep !== step;
        view.showStep = step;
        if (entry) entry.showIdx = i;
        if (fresh) {
          window.APEX_FEATURE_CATALOG?.note('action:review.showme');
          const [a, b] = stepWindow(step);
          setWindow(a, b);
        } else if (view.repaint) view.repaint();
      },
    });
  }

  /**
   * The lap the Coach tab reads: the one picked in its own menu, else the
   * session's quickest lap with telemetry that is not itself the reference.
   */
  function coachLaps(s) {
    const out = [];
    for (const stint of s.stints) for (const l of stint.laps) if (l.hasTrace && l.timed && l.id) out.push(l);
    return out.sort((a, b) => a.lapMs - b.lapMs);
  }
  function coachLapOf(s) {
    const laps = coachLaps(s);
    const picked = coachLapId ? laps.find((l) => l.id === coachLapId) : null;
    if (picked) return picked;
    return laps.find((l) => !(refLap && refLap.id === l.id)) || null;
  }

  function coachPickerHtml(s, lap, ref) {
    const laps = coachLaps(s).slice(0, 15);
    if (!laps.some((l) => l.id === lap.id)) laps.unshift(lap);
    return `
      <div class="rvc-pick">
        <label class="rvc-pick__lap">
          <span>Coach</span>
          <select data-coachlap aria-label="Which lap the coach reads">
            ${laps.map((l) => `<option value="${esc(l.id)}"${l.id === lap.id ? ' selected' : ''}>Lap ${l.lapNo} · ${fmtLap(l.lapMs)}${l.clean ? '' : ' (not clean)'}</option>`).join('')}
          </select>
        </label>
        ${ref ? `<span class="rvc-pick__vs">against <b>${esc(refName(ref))}</b>
          <span>${known(ref.lapMs) ? fmtLap(ref.lapMs) : ''}</span>
          ${known(ref.lapMs) && known(lap.lapMs) ? `<i>${esc(yourGapWords(lap.lapMs - ref.lapMs))}</i>` : ''}</span>
          <button type="button" class="rv-refbtn" data-rvtab="compare" title="Choose what the coach measures against">Change</button>` : ''}
      </div>`;
  }

  function coachTabHtml(s) {
    const lap = coachLapOf(s);
    if (!lap) {
      return emptyState('activity', 'No lap to coach', 'No lap in this session recorded telemetry, so there is nothing for the coach to read.');
    }
    const ref = activeRef(lap);
    if (!ref) {
      return `
        <section class="rv-card rvx-card rvc-top">${coachPickerHtml(s, lap, null)}
          <p class="rv-card__note">The coach reads one lap against another. Press <b>vs</b> on one of your laps, or pin a
            driver from the leaderboard, on <button type="button" class="rv-refbtn" data-rvtab="compare">Compare</button> — then come back here.</p>
        </section>`;
    }
    const entry = coachEntry(lap, ref);
    const top = `<section class="rv-card rvx-card rvc-top">${coachPickerHtml(s, lap, ref)}</section>`;
    if (entry.state === 'error') {
      return `${top}${emptyState('activity', 'The coach could not read this lap', `${esc(entry.error)} <button type="button" class="rv-refbtn" data-coachretry>Try again</button>`)}`;
    }
    if (entry.state !== 'ok') return `${top}${emptyState('clock', 'The coach is reading the lap…', 'One moment.')}`;
    const res = entry.res;
    const steps = new Set(res.show.map((st) => st.cornerId));
    return `
      ${top}
      <div class="rvc-grid">
        <div class="rvc-col">${res.report ? COACH.reportHtml(res.report, {}) : ''}</div>
        <section class="rv-card rvx-card rvc-show">
          <div class="rvx-card__head">
            <h3>Show me</h3>
            <button type="button" class="rv-refbtn" data-coachopen title="Open this lap, with Show me on, in the full lap view">Open in the lap view</button>
          </div>
          <div class="rvc-showme"></div>
          <div class="rvc-map">${entry.lapState === 'ok' && !entry.map ? '<p class="rv-card__note">No circuit shape for this track yet.</p>' : '<canvas></canvas>'}</div>
          <div class="rvc-chan"><canvas></canvas></div>
        </section>
      </div>
      ${COACH.breakdownHtml(res.breakdown, steps)}`;
  }

  /** A load landed: redraw the tab if the driver is still looking at that pair. */
  function coachLanded(entry) {
    if (lapView || !current || tabFor(current) !== 'coach') return;
    const lap = coachLapOf(current);
    const ref = lap ? activeRef(lap) : null;
    if (lap && ref && coachEntry(lap, ref) === entry) renderDetail();
  }

  /** The step-through on the Coach tab, so a corner click can move it. */
  let coachShowMe = null;

  /**
   * Paint the Coach tab: start what still has to load, then mount "Show me"
   * over the tab's own map and charts — the painters the lap view uses, with
   * the step's window and marks, and nothing to scrub.
   */
  function paintCoach(s) {
    const lap = coachLapOf(s);
    const ref = lap ? activeRef(lap) : null;
    if (!lap || !ref || !els.detail) return;
    const entry = coachEntry(lap, ref);
    // Both at once: the traces are on disk and ready long before the coach.
    if (entry.state === 'idle') void fetchCoach(entry, lap, ref).then(() => coachLanded(entry));
    if (entry.lapState === 'idle') void fetchCoachLap(entry, lap, ref).then(() => coachLanded(entry));
    if (entry.state !== 'ok') return;
    if (!entry.noted) {
      entry.noted = true;
      window.APEX_FEATURE_CATALOG?.note('action:review.coach');
    }

    const mapCanvas = els.detail.querySelector('.rvc-map canvas');
    const chanCanvas = els.detail.querySelector('.rvc-chan canvas');
    const holder = els.detail.querySelector('.rvc-showme');
    let step = null;
    const repaint = () => {
      const res = entry.lap;
      if (!res || !res.detail) return;
      const ch = res.detail.channels;
      const pseudo = { lap, detail: res.detail, vs: res.vs || null };
      const win = step ? stepWindow(step) : [0, 1];
      const lengthM = (entry.map && entry.map.lengthM) || s.trackLengthM || 0;
      if (chanCanvas) {
        CHARTS.drawChannels(chanCanvas, ch, CHARTS.channelBands({
          mph: speedUnit === 'mph', delta: !!res.delta, aids: false, steerDeg: steerInDegrees(pseudo),
        }), {
          sectors: res.detail.sectors, lengthM, window: win,
          vs: res.vs ? res.vs.channels : null, delta: res.delta || null,
          marks: step ? step.marks || [] : [],
        });
      }
      if (mapCanvas && entry.map) {
        CHARTS.drawLapMap(mapCanvas, entry.map, ch, {
          sectors: res.detail.sectors, window: win, lengthM,
          vs: res.vs ? res.vs.channels : null, faster: fasterOf(pseudo),
          mode: 'inputs', lines: lineStyle, show: { mine: true, vs: true },
          vsLabel: isBoardRef(ref) ? `P${ref.rank}` : `L${ref.lapNo}`,
          marks: step ? step.marks || [] : [], arrows: step ? step.arrows || [] : [],
        });
      }
    };
    if (window.ShowMe && holder) {
      coachShowMe = window.ShowMe.mount(holder, {
        steps: entry.res.show,
        start: entry.showIdx,
        empty: 'The coach found no corner worth showing on this lap.',
        onStep: (st, i) => {
          if (step && step !== st) window.APEX_FEATURE_CATALOG?.note('action:review.showme');
          step = st;
          entry.showIdx = i;
          repaint();
        },
      });
    }
    repaint();
    const onResize = () => repaint();
    window.addEventListener('resize', onResize);
    const mine = coachShowMe;
    chartOff = () => {
      window.removeEventListener('resize', onResize);
      if (mine) mine.destroy();
      if (coachShowMe === mine) coachShowMe = null;
    };
  }

  /** The Coach tab's own controls. True when the click was one of them. */
  function coachClick(evt) {
    const t = evt.target;
    if (!current || lapView || !t || !t.closest) return false;
    const lap = coachLapOf(current);
    const ref = lap ? activeRef(lap) : null;
    if (t.closest('[data-coachretry]')) {
      if (lap && ref) {
        const entry = coachEntry(lap, ref);
        if (entry.state === 'error') { entry.state = 'idle'; entry.error = ''; }
        if (entry.lapState === 'error') entry.lapState = 'idle';
      }
      renderDetail();
      return true;
    }
    if (t.closest('[data-coachopen]')) {
      if (lap) {
        showmeOn = true;
        void openLap(lap, ref);
      }
      return true;
    }
    const corner = t.closest('[data-coachcorner]');
    if (corner && lap && ref) {
      const entry = coachEntry(lap, ref);
      const k = entry.state === 'ok' ? entry.res.show.findIndex((st) => st.cornerId === corner.dataset.coachcorner) : -1;
      if (k >= 0 && coachShowMe) {
        coachShowMe.go(k);
        const card = els.detail.querySelector('.rvc-show');
        if (card && card.scrollIntoView) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------------- */
  /*  Detail                                                                */
  /* ---------------------------------------------------------------------- */

  /** How many laps of a session reported tyre wear. Fewer than two is no chart. */
  function wearLaps(session) {
    let n = 0;
    for (const stint of session.stints) {
      for (const lap of stint.laps) if (Array.isArray(lap.wear) && lap.wear.length === 4) n += 1;
    }
    return n;
  }

  function emptyState(icon, title, body) {
    return `
      <div class="rv-empty">
        <svg class="icon"><use href="#i-${icon}" /></svg>
        <b>${esc(title)}</b>
        <p>${body}</p>
      </div>`;
  }

  function renderDetail() {
    if (!els.detail) return;
    if (chartOff) { chartOff(); chartOff = null; }
    // The race log listens to the game only while its tab is drawn.
    const raceDrawn = !lapView && !!RL
      && (!!currentRace || (!!current && tabFor(current) === 'racelog'));
    if (RL && !raceDrawn) RL.hidden();
    // The lap view is a cockpit that fills the window; the session view is a
    // page that scrolls. The CSS keys off this, hiding the tab's heading and
    // the career strip while a lap is open so the charts get the height.
    if (els.view) els.view.setAttribute('data-mode', lapView ? 'lap' : 'session');

    // Only when there is nothing already on screen: re-reading the list on
    // every visit must not blank a session the driver is still looking at.
    if (loading && !current && !currentRace) {
      els.detail.innerHTML = emptyState('clock', 'Reading your laps…', 'One moment.');
      return;
    }
    // A race-only entry: the race log is all there is.
    if (currentRace && RL) {
      const race = raceOnly.find((r) => r.id === currentRace) || RL.races().find((r) => r.id === currentRace);
      if (race) {
        if (els.view) els.view.setAttribute('data-mode', 'session');
        els.detail.innerHTML = `
          ${raceHeaderHtml(race)}
          <div class="rvx-body" data-tab="racelog"><div class="rvx-racelog"></div></div>`;
        showRaceLog(race.id, true);
        return;
      }
    }
    if (!summaries.length && !raceOnly.length) {
      els.detail.innerHTML = emptyState(
        'flag',
        'No sessions yet',
        'Drive a lap with Apex running and it lands here — every session, every stint, kept for good. '
        + 'Nothing needs an account: this reads the lap files on this machine.',
      );
      return;
    }
    if (!current) {
      els.detail.innerHTML = emptyState(
        'list-ordered',
        'Pick a session',
        'Choose one on the left to see its report, its lap times, every stint you drove and, for a race, its race log.',
      );
      return;
    }

    // One lap, studied. It replaces the session rather than sitting under it:
    // the charts want the width, and a driver looking at a braking zone is not
    // also reading a forty-row sheet.
    if (lapView) {
      if (lapView.error) {
        els.detail.innerHTML = `
          ${backBar(lapView.lap)}
          ${emptyState('activity', 'Nothing to show for this lap', esc(lapView.error))}`;
      } else if (!lapView.detail) {
        els.detail.innerHTML = `
          ${backBar(lapView.lap)}
          ${emptyState('clock', 'Reading the lap\u2026', 'One moment.')}`;
      } else {
        els.detail.innerHTML = lapViewHtml(lapView);
        paintLapView();
      }
      return;
    }

    const s = current;
    const tab = tabFor(s);
    let body = '';
    if (tab === 'laps') body = lapsTabHtml(s);
    else if (tab === 'tyres') body = tyresTabHtml(s);
    else if (tab === 'compare') body = compareTabHtml(s);
    else if (tab === 'coach') body = coachTabHtml(s);
    else if (tab === 'racelog') body = '<div class="rvx-racelog"></div>';
    else body = overviewHtml(s);

    els.detail.innerHTML = `
      ${headerHtml(s)}
      ${tab === 'racelog' ? '' : refBarHtml()}
      <div class="rvx-body" data-tab="${tab}">${body}</div>
    `;

    if (tab === 'racelog') showRaceLog(raceOf.get(s.id).id, false);
    else if (tab === 'coach') paintCoach(s);
    else paintCharts();
  }

  /** Hand the race log its element, and the race to paint into it. */
  function showRaceLog(id, hero) {
    const el = els.detail && els.detail.querySelector('.rvx-racelog');
    if (!el || !RL) return;
    // A car picked in the log changes what its card says: merge again.
    RL.mount({ detail: el, hero, rerenderList: () => { mergeRaces(); renderList(); } });
    if (visible) RL.show(id);
  }

  /**
   * Paint both canvases and wire the lap chart's hover.
   *
   * Repainting on resize rather than on a timer: nothing on this page changes
   * while it is open — the session is over — so the only reason a chart ever
   * needs redrawing is that its box changed size.
   */
  function paintCharts() {
    if (!current || !els.detail) return;
    const lapWrap = els.detail.querySelector('.rv-chart--laps');
    const trendWrap = els.detail.querySelector('.rv-chart--trend');
    const wearWrap = els.detail.querySelector('.rv-chart--wear');
    let hits = [];

    const repaint = () => {
      if (lapWrap) {
        hits = CHARTS.drawLapChart(lapWrap.querySelector('canvas'), current, FMT) || [];
      }
      if (trendWrap) {
        CHARTS.drawTrend(trendWrap.querySelector('canvas'), current.trend,
          String(current.endedAt).slice(0, 10), FMT);
      }
      if (wearWrap) CHARTS.drawWear(wearWrap.querySelector('canvas'), current);
    };
    repaint();

    if (!lapWrap) return;
    const canvas = lapWrap.querySelector('canvas');
    let tip = null;

    const onMove = (evt) => {
      const box = canvas.getBoundingClientRect();
      const mx = evt.clientX - box.left;
      const my = evt.clientY - box.top;
      let best = null;
      for (const hit of hits) {
        const d = Math.hypot(hit.px - mx, hit.py - my);
        if (d < 14 && (!best || d < best.d)) best = { ...hit, d };
      }
      if (!best) { hideTip(); return; }
      if (!tip) {
        tip = document.createElement('div');
        tip.className = 'rv-tip';
        lapWrap.appendChild(tip);
      }
      const lap = best.lap;
      const gap = known(current.stats.bestMs) && lap.timed && lap.lapMs !== current.stats.bestMs
        ? ` <span style="color:var(--text-3)">${fmtDelta(lap.lapMs - current.stats.bestMs)}</span>`
        : '';
      tip.innerHTML = `Lap ${lap.lapNo} · stint ${lap.stintNo}<br><b>${
        lap.timed ? fmtLap(lap.lapMs) : 'no time'
      }</b>${gap}${lap.clean ? '' : `<br><span style="color:var(--warn)">${esc(lap.dirty.join(', '))}</span>`}`;
      tip.style.left = `${best.px}px`;
      tip.style.top = `${best.py}px`;
    };

    const hideTip = () => { if (tip) { tip.remove(); tip = null; } };

    // Clicking a point opens the stint it belongs to and walks you to the row.
    const onClick = (evt) => {
      const box = canvas.getBoundingClientRect();
      const mx = evt.clientX - box.left;
      const my = evt.clientY - box.top;
      let best = null;
      for (const hit of hits) {
        const d = Math.hypot(hit.px - mx, hit.py - my);
        if (d < 14 && (!best || d < best.d)) best = { ...hit, d };
      }
      if (!best) return;
      revealLap(best.lap);
    };

    const onResize = () => { repaint(); hideTip(); };

    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', hideTip);
    canvas.addEventListener('click', onClick);
    window.addEventListener('resize', onResize);
    chartOff = () => {
      canvas.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('mouseleave', hideTip);
      canvas.removeEventListener('click', onClick);
      window.removeEventListener('resize', onResize);
      hideTip();
    };
  }

  /** A point on the lap chart: that lap, picked, on Laps & stints. */
  function revealLap(lap) {
    selStint = lap.stintNo;
    selLapNo = lap.lapNo;
    lapFilter = 'all';
    setTab('laps');
    const row = els.detail && els.detail.querySelector(`.rvx-laptable tr[data-sellap="${lap.lapNo}"]`);
    if (row) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  /** Switch the session page's tab, and remember it. */
  function setTab(id) {
    subTab = id;
    try { window.localStorage.setItem(TAB_KEY, id); } catch { /* the choice lasts the run */ }
    renderDetail();
  }

  /** Pick a lap on Laps & stints, keeping the keyboard where it was. */
  function pickLap(no, focus) {
    selLapNo = no;
    renderDetail();
    if (focus && els.detail) {
      const row = els.detail.querySelector(`.rvx-laptable tr[data-sellap="${no}"]`);
      if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' }); }
    }
  }

  /* ---------------------------------------------------------------------- */
  /*  Loading                                                               */
  /* ---------------------------------------------------------------------- */

  /** The read in flight, so an arrival from another tab can wait for it. */
  let listRead = null;

  async function loadList(force) {
    // Already reading. Two arrivals can overlap — the router's shown() and
    // init()'s own catch-up on a panel that reopened on this tab — and the
    // second must join the first rather than start a second read.
    if (loading) return listRead;
    if (loadedOnce && !force) return;
    listRead = readList();
    try { await listRead; } finally { listRead = null; }
  }

  async function readList() {
    loading = true;
    renderDetail();
    const keep = currentId;
    // The races alongside, from main's cache of the results files (after the
    // first visit, a directory listing). No game call rides on it.
    // Main answers with the active sim's races: LMU's results files, or
    // iRacing's own results copies. The sessions are the active sim's only.
    const sim = activeSim();
    const racesRead = RL ? RL.load().catch(() => []) : Promise.resolve([]);
    // iRacing's ratings card: a read of the same results copies plus the
    // small ratings log, alongside the list.
    const statsRead =
      sim === 'iracing' && IRS && window.apex.reviewIrStats
        ? window.apex.reviewIrStats().then((r) => (r && r.ok ? r.stats : null)).catch(() => null)
        : Promise.resolve(null);
    try {
      const res = await window.apex.reviewSessions(sim);
      summaries = (res && Array.isArray(res.sessions)) ? res.sessions : [];
      outlines = res && res.outlines && typeof res.outlines === 'object' ? res.outlines : {};
      career = (res && res.career) || null;
    } catch {
      summaries = [];
      career = null;
    }
    await racesRead;
    irStats = await statsRead;
    mergeRaces();
    renderCareer();
    loadedOnce = true;
    loading = false;
    // A session that has gone (the file was deleted, or a lap landed that
    // merged it into another) must not leave the page pointing at nothing.
    if (keep && !summaries.some((row) => row.id === keep)) {
      currentId = null;
      current = null;
    }
    if (currentRace && !raceOnly.some((r) => r.id === currentRace)) currentRace = null;
    renderList();
    // Land on the most recent entry: it is what the driver just finished and
    // came here to look at. Anything else makes them click before they can read.
    if (!currentId && !currentRace) {
      const first = entries()[0];
      if (first && first.session) await openSession(first.session.id);
      else if (first && first.race) openRace(first.race.id);
      else renderDetail();
    } else {
      renderDetail();
    }
  }

  /** A race-only entry: its header and its race log. */
  function openRace(id) {
    if (!id) return;
    if (lapOff) { lapOff(); lapOff = null; }
    lapView = null;
    currentId = null;
    current = null;
    currentRace = id;
    renderList();
    renderDetail();
  }

  async function openSession(id) {
    if (!id) return;
    window.APEX_FEATURE_CATALOG?.note('action:review.session');
    if (lapOff) { lapOff(); lapOff = null; }
    lapView = null;
    currentId = id;
    currentRace = null;
    current = null;
    // The session's own reference goes with the session; the circuit's pin
    // does not — that is the whole point of pinning.
    refLap = null;
    lapBoardOpen = false;
    loading = true;
    renderList();
    renderDetail();
    try {
      const res = await window.apex.reviewSession(id);
      current = (res && res.session) || null;
    } catch {
      current = null;
    }
    loading = false;
    // Laps & stints opens on the newest stint — the one a driver came to read
    // — with its best lap picked.
    selStint = current && current.stints.length ? current.stints[current.stints.length - 1].no : null;
    selLapNo = null;
    lapFilter = 'all';
    renderDetail();
    // The leaderboard card fills in when the board arrives; it is a round
    // trip and the session is on disk, so the session is never made to wait.
    void ensureBoard(current);
  }

  /* ---------------------------------------------------------------------- */
  /*  Wiring                                                                */
  /* ---------------------------------------------------------------------- */

  /**
   * Find the page and wire it. Idempotent, and called from two places.
   *
   * The router in control-panel.js runs before this file's own
   * DOMContentLoaded handler, so a panel that REOPENS on the Review tab — the
   * common case, since the last tab is remembered — has already had `shown()`
   * called against an unwired page. That used to leave the tab blank on every
   * launch but the first. `shown()` therefore initialises on demand, and this
   * guard is what stops the later DOMContentLoaded doing it all again.
   */
  function init() {
    if (ready) return;
    els.view = $('[data-view="review"]');
    if (!els.view) return;
    FMT.fmtLap = fmtLap;
    FMT.dayLabel = dayLabel;
    els.search = $('#rv-search');
    els.filter = $('#rv-type');
    els.list = $('#rv-sessions');
    els.detail = $('#rv-detail');
    els.career = $('#rv-career');
    els.irstats = $('#rv-irstats');
    loadPrefs();

    if (els.search) els.search.addEventListener('input', renderList);
    if (els.filter) els.filter.addEventListener('change', renderList);

    if (els.list) {
      els.list.addEventListener('click', (evt) => {
        const card = evt.target.closest('[data-session]');
        if (card) { void openSession(card.dataset.session); return; }
        const race = evt.target.closest('[data-race]');
        if (race) { openRace(race.dataset.race); return; }
        if (evt.target.closest('[data-older]')) {
          showOlder = !showOlder;
          try { window.localStorage.setItem(OLDER_KEY, showOlder ? '1' : '0'); } catch { /* lasts the run */ }
          renderList();
        }
      });
    }

    if (els.detail) {
      els.detail.addEventListener('click', (evt) => {
        // Inside the race log, its own handler (review-racelog.js) has it.
        if (evt.target.closest('.rvx-racelog')) return;
        if (coachClick(evt)) return;
        // A count on the race result: the race log, on those.
        const raceCount = evt.target.closest('[data-rvrace]');
        if (raceCount && current && RL) {
          RL.setFilter(raceCount.dataset.rvrace);
          setTab('racelog');
          return;
        }
        if (evt.target.closest('[data-lapback]')) {
          closeLap();
          return;
        }
        const tabBtn = evt.target.closest('[data-rvtab]');
        if (tabBtn && (current || currentRace) && !lapView) {
          setTab(tabBtn.dataset.rvtab);
          return;
        }
        const chipBtn = evt.target.closest('[data-lapfilter]');
        if (chipBtn && current) {
          lapFilter = chipBtn.dataset.lapfilter;
          renderDetail();
          return;
        }
        if (evt.target.closest('[data-unpin]') && lapView) {
          lapView.pin = null;
          lapView.cursor = null;
          if (lapView.repaint) lapView.repaint();
          return;
        }

        // Choosing what to measure against, from the sheet. Checked before
        // the row itself, because the button sits inside a clickable row and
        // "compare against this" must not also mean "open this".
        const ref = evt.target.closest('[data-ref]');
        if (ref && current) {
          const id = ref.dataset.ref;
          if (refLap && refLap.id === id) refLap = null;
          else {
            for (const stint of current.stints) {
              const found = stint.laps.find((l) => l.id === id);
              if (found) { refLap = found; break; }
            }
          }
          // From the lap view's fold-out the comparison has to be re-read,
          // not just re-labelled: the delta is computed in main from both
          // traces together (see openLap).
          if (lapView && lapView.lap) void openLap(lapView.lap, activeRef(lapView.lap));
          else renderDetail();
          return;
        }
        if (evt.target.closest('[data-refclear]')) {
          // Whichever reference is active: the session lap, or failing that
          // the circuit's pin.
          if (refLap) refLap = null;
          else {
            delete pins[circuitKey(current)];
            savePins();
          }
          if (lapView && lapView.lap) void openLap(lapView.lap, null);
          else renderDetail();
          return;
        }

        // Pin a leaderboard row to this circuit (or unpin it), from either
        // board card. Checked before the fold-out toggle so the click inside
        // the card is not also read as closing it.
        const pinBtn = evt.target.closest('[data-pin]');
        if (pinBtn && current && board.state === 'ok') {
          const row = board.rows.find((r) => r.driver_id === pinBtn.dataset.pin);
          if (!row) return;
          const now = togglePin(boardRefOf(row));
          if (lapView && lapView.lap) void openLap(lapView.lap, now);
          else renderDetail();
          return;
        }
        if (evt.target.closest('[data-lapboard]') && lapView) {
          lapBoardOpen = !lapBoardOpen;
          renderDetail();
          return;
        }
        // Pace or inputs on the map. Re-rendered rather than repainted: the
        // legend and the braking strip under the map change with it.
        const modeBtn = evt.target.closest('[data-mapmode]');
        if (modeBtn && lapView && modeBtn.dataset.mapmode === 'showme') {
          // Show me (beta): not a colouring of its own, so not remembered.
          if (!showmeOn) {
            showmeOn = true;
            lapView.showStep = null;
            renderDetail();
          }
          return;
        }
        if (modeBtn && lapView) {
          const next = modeBtn.dataset.mapmode === 'inputs' ? 'inputs' : 'pace';
          if (next !== mapMode || showmeOn) {
            showmeOn = false;
            mapMode = next;
            try { window.localStorage.setItem('apex.review.mapMode', mapMode); } catch {
              /* storage off: the choice lasts the run */
            }
            renderDetail();
          }
          return;
        }
        // D | E | F. A repaint is enough — the legend says the same thing
        // whichever weighting is on.
        const styleBtn = evt.target.closest('[data-linestyle]');
        if (styleBtn && lapView) {
          const next = styleBtn.dataset.linestyle;
          if (next !== lineStyle && (next === 'd' || next === 'e' || next === 'f')) {
            lineStyle = next;
            try { window.localStorage.setItem('apex.review.lineStyle', lineStyle); } catch {
              /* storage off: the choice lasts the run */
            }
            for (const b of els.detail.querySelectorAll('[data-linestyle]')) {
              b.setAttribute('data-on', String(b.dataset.linestyle === lineStyle));
            }
            if (lapView.repaint) lapView.repaint();
          }
          return;
        }
        // A line's tick box. Re-rendered, not repainted: the legend under the
        // map names the lines that are on it.
        const lineBtn = evt.target.closest('[data-mapline]');
        if (lineBtn && lapView) {
          const key = lineBtn.dataset.mapline === 'vs' ? 'vs' : 'mine';
          const other = key === 'mine' ? 'vs' : 'mine';
          // Never both off. The last one lit simply stays lit.
          if (mapLines[key] && !mapLines[other]) return;
          mapLines[key] = !mapLines[key];
          try {
            window.localStorage.setItem(
              'apex.review.mapLines',
              mapLines.mine && mapLines.vs ? 'both' : (mapLines.mine ? 'mine' : 'vs'),
            );
          } catch {
            /* storage off: the choice lasts the run */
          }
          renderDetail();
          return;
        }
        // A braking zone in the strip: frame it, with a little road either
        // side of both braking points so the bars sit inside the box.
        const brakeRow = evt.target.closest('[data-brake]');
        if (brakeRow && lapView && lapView.detail) {
          const pair = brakePairsOf(lapView)[Number(brakeRow.dataset.brake)];
          if (pair && lapView.lengthM > 0) {
            const from = pair.theirs ? Math.min(pair.mine.d, pair.theirs.d) : pair.mine.d;
            const to = pair.theirs ? Math.max(pair.mine.d, pair.theirs.d) : pair.mine.d;
            const pad = CLICK_METRES / 2 / lapView.lengthM;
            setWindow(from - pad, to + pad);
          }
          return;
        }

        // The zoom controls and the micro-sector chips, both of which move
        // the shared window rather than re-rendering anything.
        const zoomBtn = evt.target.closest('[data-zoom]');
        if (zoomBtn && lapView && lapView.detail) {
          const kind = zoomBtn.dataset.zoom;
          if (kind === 'reset') setWindow(0, 1);
          else zoomAbout(kind === 'in' ? 0.6 : 1.7, cursorDistance());
          return;
        }
        const chip = evt.target.closest('[data-micro]');
        if (chip && lapView && lapView.detail) {
          const seg = lapView.micro[Number(chip.dataset.micro) - 1];
          if (seg) {
            const [a, b] = lapView.window;
            const on = b - a < 0.999 && seg.from >= a - 1e-6 && seg.to <= b + 1e-6;
            // Clicking the chip you are already on steps back out, so the same
            // control both focuses and releases and there is no dead click.
            if (on) setWindow(0, 1);
            else {
              const pad = (seg.to - seg.from) * 0.15;
              setWindow(seg.from - pad, seg.to + pad);
            }
          }
          return;
        }

        // A lap in the breakdown, the timeline strip or the panel's Previous /
        // Next: picked, not opened. Study this lap opens it.
        const pick = evt.target.closest('[data-sellap]');
        if (pick && current && !lapView) {
          pickLap(Number(pick.dataset.sellap), pick.tagName === 'TR');
          return;
        }
        const row = evt.target.closest('[data-open]');
        if (row && current) {
          const id = row.dataset.open;
          for (const stint of current.stints) {
            const lap = stint.laps.find((l) => l.id === id);
            if (lap) { void openLap(lap); return; }
          }
          return;
        }
      });
      // The stint picker on Laps & stints.
      els.detail.addEventListener('change', (evt) => {
        const coachSel = evt.target.closest && evt.target.closest('[data-coachlap]');
        if (coachSel && current && !lapView) {
          coachLapId = coachSel.value || null;
          renderDetail();
          return;
        }
        const sel = evt.target.closest && evt.target.closest('[data-rvstint]');
        if (!sel || !current) return;
        selStint = Number(sel.value);
        selLapNo = null;
        renderDetail();
      });
    }

    // A sheet row is a button, so it answers to Enter and Space like one.
    if (els.detail) {
      els.detail.addEventListener('keydown', (evt) => {
        const lapRow = evt.target.closest && evt.target.closest('.rvx-laptable tr[data-sellap]');
        if (lapRow && current) {
          const rows = [...lapRow.parentElement.children];
          const k = rows.indexOf(lapRow);
          const to = evt.key === 'ArrowDown' ? rows[k + 1] : evt.key === 'ArrowUp' ? rows[k - 1] : null;
          if (to) { evt.preventDefault(); pickLap(Number(to.dataset.sellap), true); return; }
          if (evt.key === 'Enter' || evt.key === ' ') { evt.preventDefault(); pickLap(Number(lapRow.dataset.sellap), true); }
          return;
        }
        if (evt.key !== 'Enter' && evt.key !== ' ') return;
        // A corner row on the Coach tab: Show me, on that corner.
        if (evt.target.closest && evt.target.closest('tr[data-coachcorner]') && coachClick(evt)) {
          evt.preventDefault();
          return;
        }
        const row = evt.target.closest && evt.target.closest('tr[data-open]');
        if (!row || !current) return;
        evt.preventDefault();
        for (const stint of current.stints) {
          const lap = stint.laps.find((l) => l.id === row.dataset.open);
          if (lap) { void openLap(lap); return; }
        }
      });
    }

    const refresh = $('#rv-refresh');
    if (refresh) {
      refresh.addEventListener('click', () => {
        currentId = null;
        void loadList(true);
      });
    }

    // Temperature unit, from Settings ▸ Appearance — the same setting the
    // overlay and the pit wall print tyres in. A driver reading 88 on the visor
    // and 190 here would rightly assume one of them is broken.
    const applyTempUnit = (settings) => {
      const nextTemp = settings && settings.tempUnit === 'f' ? 'f' : 'c';
      const nextSpeed = settings && settings.speedUnit === 'mph' ? 'mph' : 'kph';
      if (nextTemp === tempUnit && nextSpeed === speedUnit) return;
      tempUnit = nextTemp;
      speedUnit = nextSpeed;
      if (visible) { renderCareer(); renderDetail(); }
    };
    window.apex.getState().then((state) => applyTempUnit(state && state.settings))
      .catch(() => { /* Celsius stands */ });
    window.apex.onSettings(applyTempUnit);
    ready = true;

    // The other half of the ordering problem in this function's note: the
    // router may have called shown() before this file was parsed at all, in
    // which case nothing has asked for the page yet. If the tab is the one on
    // screen, ask now.
    if (els.view.getAttribute('data-active') === 'true') window.apexReview.shown();
  }

  window.apexReview = {
    /** The router calls this on arrival. First visit loads; later ones repaint. */
    shown() {
      init();
      if (!ready) return;
      visible = true;
      // Always re-read. Sessions land while the driver is in the sim, not while
      // they are looking at this window, so arriving IS the refresh event — and
      // the whole lap log is a few hundred kilobytes, read in one pass.
      // The races come with it (see readList).
      void loadList(true);
    },
    /**
     * Open one of the driver's laps against a leaderboard row — the
     * Leaderboard tab's "Compare" button lands here. `lap` is what
     * `reviewBestLap` answered (`sessionId`, `id`, `at`); `row` is the board
     * row with its `track_id`. Switches to this tab through the router so the
     * usual arrival work happens, waits for the list that arrival starts,
     * then opens the session and the lap in it.
     */
    async compareWithBoard(lap, row) {
      if (!lap || !lap.sessionId || !lap.id || !row) return false;
      window.APEX_FEATURE_CATALOG?.note('action:review.compare');
      window.apexNav?.showView('review');
      init();
      if (!ready) return false;
      // Arrival started a read; join it rather than race it.
      await (loadList(true) || Promise.resolve());
      if (currentId !== lap.sessionId || !current) await openSession(lap.sessionId);
      if (!current) return false;
      let found = null;
      for (const stint of current.stints) {
        found = stint.laps.find((l) => l.id === lap.id) || null;
        if (found) break;
      }
      if (!found) return false;
      // Pin them to this circuit — the same thing the card's vs button does —
      // so the comparison outlives this lap, this session and this run.
      const ref = boardRefOf({ ...row, car_class: row.car_class || current.carClass });
      pins[circuitKey(current)] = ref;
      savePins();
      refLap = null;
      await openLap(found, ref);
      return true;
    },
    /**
     * Whether this driver follows the beta channel — control-panel.js, from
     * the update state. Kept for the coach context; nothing in Review is
     * beta-only since 1.3.27, so it changes nothing on screen.
     */
    setBeta(on) {
      followingBeta = !!on;
    },
    /** …and this on the way out. Nothing here runs while the tab is hidden. */
    hidden() {
      visible = false;
      if (RL) RL.hidden();
      if (chartOff) { chartOff(); chartOff = null; }
      if (lapOff) { lapOff(); lapOff = null; }
    },
  };

  // Last, so init()'s catch-up above has window.apexReview to call. The router
  // in control-panel.js runs its first showView() before this file is parsed,
  // so `?.shown()` there is a no-op on the launch that opens ON this tab —
  // which is why init() has to do it instead.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
