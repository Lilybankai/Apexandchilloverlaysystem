/**
 * stats-panel.js — the Stats tab (iRacing): iRating, safety rating and licence.
 * -----------------------------------------------------------------------------
 * Its own rail tab, iRacing mode only (data-sims="iracing"), on Carl's call
 * (2026-12-28) — it began as a card in Review. The data is `review:irStats`
 * (src/telemetry/iracing/irStats.ts): read off this PC's own session files, no
 * account, no iRacing Data API.
 *
 * The page, top to bottom: the ratings now (iRating, licence + SR, the last
 * race), the two trends, the totals, then every race with what it did.
 *
 * Honesty rules the formatting:
 *   - an iRating change is CONFIRMED only once iRacing has published the new
 *     number (the next session joined in that category); until then it is the
 *     overlay's projection, printed with a "~" and said so on hover;
 *   - an SR change is never guessed (iRacing's formula is unpublished): it is
 *     "pending" until confirmed;
 *   - an unofficial race moves nothing and says so.
 *
 * Zero cost when hidden, same contract as Review: the router calls shown() on
 * arrival (which re-reads — races land while the driver is in the sim, not
 * while they look at this window) and nothing runs otherwise.
 *
 * Exposes window.apexStats = { shown, hidden } and, for node, `html` (pure).
 */

(function (root) {
  'use strict';

  const LIC_COLORS = { R: '#e0372f', D: '#fc8a27', C: '#f2d500', B: '#33cc33', A: '#3a7bff', P: '#bbbbbb', WC: '#bbbbbb' };
  const RECENT = 15;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const group = (n) => Math.round(n).toLocaleString('en-GB');
  const signed = (n, dp) => {
    const v = dp ? Math.abs(n).toFixed(dp) : String(Math.abs(Math.round(n)));
    return n > 0 ? `+${v}` : n < 0 ? `−${v}` : dp ? (0).toFixed(dp) : '0';
  };
  const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
  function day(ms, withYear) {
    try {
      return new Date(ms).toLocaleDateString('en-GB', withYear ? { day: 'numeric', month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  }

  /**
   * A trend chart as inline SVG: a line (with a soft area under it for the
   * iRating) over a fixed viewBox that scales uniformly, so dots stay round.
   * `pts` are `{ v, at, letter? }`. Fewer than two points: a sentence instead.
   */
  function chart(pts, opts) {
    const o = opts || {};
    const W = 640;
    const H = o.h || 150;
    const used = pts.filter((p) => typeof p.v === 'number' && isFinite(p.v));
    if (used.length < 2) return `<div class="irs-nochart">${esc(o.empty || 'The trend draws itself after your second session.')}</div>`;
    let lo = Math.min.apply(null, used.map((p) => p.v));
    let hi = Math.max.apply(null, used.map((p) => p.v));
    const span = o.minSpan || 1;
    if (hi - lo < span) {
      const mid = (hi + lo) / 2;
      lo = mid - span / 2;
      hi = mid + span / 2;
    }
    const padX = 6;
    const padY = 10;
    const x = (i) => padX + (i * (W - padX * 2)) / (used.length - 1);
    const y = (v) => padY + (1 - (v - lo) / (hi - lo)) * (H - padY * 2);
    const line = used.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const area = o.area
      ? `<polygon class="irs-chart__area" points="${x(0).toFixed(1)},${H - padY} ${line} ${x(used.length - 1).toFixed(1)},${H - padY}" />`
      : '';
    const dots = used
      .map((p, i) => {
        const last = i === used.length - 1;
        const prev = used[i - 1];
        // SR: a dot where the licence class changes (and on the latest), in the licence colour.
        if (o.letters && !last && (!prev || prev.letter === p.letter)) return '';
        if (!o.letters && !last) return '';
        const fill = o.letters ? LIC_COLORS[p.letter] || 'currentColor' : 'currentColor';
        return `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="${last ? 4 : 3}" fill="${fill}" />`;
      })
      .join('');
    const fmt = o.fmt || ((v) => String(Math.round(v)));
    return `<div class="irs-chart">
      <div class="irs-chart__axis"><span>${esc(fmt(hi))}</span><span>${esc(fmt(lo))}</span></div>
      <svg class="irs-chart__svg" viewBox="0 0 ${W} ${H}" aria-hidden="true">
        <line class="irs-chart__grid" x1="0" x2="${W}" y1="${(H / 2).toFixed(1)}" y2="${(H / 2).toFixed(1)}" />
        ${area}<polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />${dots}
      </svg>
      <div class="irs-chart__dates"><span>${esc(day(used[0].at))}</span><span>${esc(day(used[used.length - 1].at))}</span></div>
    </div>`;
  }

  function licChip(lic, letter, big) {
    const c = LIC_COLORS[letter] || 'var(--text-3)';
    return `<span class="irs-lic${big ? ' irs-lic--big' : ''}" style="--lic:${c}">${esc(lic || letter || '—')}</span>`;
  }

  function irCell(r) {
    if (!r.official) return `<span class="irs-d irs-d--flat" title="Unofficial race: iRating and SR do not change">—</span>`;
    if (r.irDelta === null || r.irDelta === undefined) return `<span class="irs-d irs-d--flat" title="No rating change recorded for this race">—</span>`;
    if (r.irConfirmed) {
      return `<span class="irs-d irs-d--${tone(r.irDelta)}" title="${esc(`${group(r.irBefore)} → ${group(r.irAfter)}, as iRacing published it`)}">${signed(r.irDelta)}</span>`;
    }
    return `<span class="irs-d irs-d--${tone(r.irDelta)} irs-d--est" title="Estimate from the finishing order. Confirmed the next time you join an iRacing session in this category.">~${signed(r.irDelta)}</span>`;
  }

  function srCell(r) {
    if (!r.official) return `<span class="irs-d irs-d--flat" title="Unofficial race: SR does not change">—</span>`;
    if (r.licMove) {
      return `<span class="irs-d irs-d--${r.licMove === 'up' ? 'up' : 'down'}" title="${esc(`${r.licBefore} → ${r.licAfter}`)}">${esc(r.licAfter || '')}</span>`;
    }
    if (r.srDelta !== null && r.srDelta !== undefined) {
      return `<span class="irs-d irs-d--${tone(r.srDelta)}" title="${esc(`${r.licBefore} → ${r.licAfter}`)}">${signed(r.srDelta, 2)}</span>`;
    }
    return `<span class="irs-d irs-d--pending" title="iRacing does not publish its SR formula, so this is not guessed. It appears the next time you join an iRacing session in this category.">pending</span>`;
  }

  function finishCell(r) {
    if (r.status && r.status !== 'Finished' && r.status !== 'Running') {
      return `<span class="irs-out" title="${esc(r.status)}">${esc(r.status === 'Disconnected' ? 'DISC' : r.status.toUpperCase().slice(0, 4))}</span>`;
    }
    if (!r.checkered && r.status === 'Running') {
      return `<span class="irs-out" title="Left before the chequered flag (or Apex was closed)">${r.finish ? `P${r.finish} ` : ''}DNF</span>`;
    }
    return r.finish ? `P${r.finish}<u>/${r.fieldSize}</u>` : '—';
  }

  function emptyHtml() {
    return `
      <div class="card irs-empty">
        <span class="irs-empty__icon"><svg class="icon"><use href="#i-chart-line" /></svg></span>
        <p class="irs-empty__title">No iRacing sessions recorded yet</p>
        <p class="irs-empty__text">Join any iRacing session with Apex running and your iRating, safety rating and licence appear here.
          Each race's iRating and SR change is confirmed the next time you join a session in the same category — until then the
          iRating change is our estimate and SR shows as pending.</p>
      </div>`;
  }

  /**
   * The page. `state` = `{ cat, all }`: the category on screen (default the
   * most recently driven) and whether every race is listed. Pure.
   */
  function html(stats, state) {
    const st = state || {};
    if (!stats || !Array.isArray(stats.categories) || stats.categories.length === 0) return emptyHtml();
    const cat = stats.categories.find((c) => c.category === st.cat) || stats.categories[0];
    const races = (stats.races || []).filter((r) => r.category === cat.category);
    const shown = st.all ? races : races.slice(0, RECENT);
    const cur = cat.current;
    const first = cat.trend[0];
    const last = races[0];
    const cats =
      stats.categories.length > 1
        ? `<div class="irs-cats" role="tablist" aria-label="Licence category">${stats.categories
            .map(
              (c) =>
                `<button type="button" class="irs-cat" role="tab" data-ircat="${esc(c.category)}" aria-selected="${c === cat}">${esc(c.label)}</button>`,
            )
            .join('')}</div>`
        : `<span class="irs-cat irs-cat--one" aria-selected="true">${esc(cat.label)}</span>`;
    const tile = (value, label, title) =>
      `<div class="irs-tile"${title ? ` title="${esc(title)}"` : ''}><span class="irs-tile__v">${value}</span><span class="irs-tile__l">${esc(label)}</span></div>`;

    const lastCard = last
      ? `<div class="card irs-hero irs-hero--last">
          <span class="irs-hero__k">Last race · ${esc(day(last.at))}</span>
          <span class="irs-hero__track" title="${esc(last.track)}">${esc(last.track)}</span>
          <span class="irs-hero__car">${esc(last.car)}</span>
          <div class="irs-hero__row">
            <span class="irs-hero__fin">${finishCell(last)}</span>
            <span class="irs-hero__pair"><u>iR</u>${irCell(last)}</span>
            <span class="irs-hero__pair"><u>SR</u>${srCell(last)}</span>
          </div>
        </div>`
      : `<div class="card irs-hero irs-hero--last"><span class="irs-hero__k">Last race</span><span class="irs-hero__car">No ${esc(cat.label)} race recorded yet.</span></div>`;

    const rows = shown
      .map(
        (r) => `
          <tr>
            <td class="irs-date">${esc(day(r.at))}</td>
            <td class="irs-track" title="${esc(r.track)}">${esc(r.track)}</td>
            <td class="irs-car" title="${esc(r.car)}">${esc(r.car)}${r.official ? '' : ' <span class="irs-tag">unofficial</span>'}</td>
            <td class="irs-num">${finishCell(r)}</td>
            <td class="irs-num" title="${r.incPerCorner !== null ? esc(`${r.incPerCorner} per corner`) : ''}">${r.incidents === null ? '—' : `${r.incidents}x`}</td>
            <td class="irs-num">${r.sof ? group(r.sof) : '—'}</td>
            <td class="irs-num">${r.irAfter !== null ? group(r.irAfter) : `<span class="irs-dim" title="Going in; the new rating is published when you next join a session">${group(r.irBefore)}</span>`}</td>
            <td class="irs-num">${irCell(r)}</td>
            <td class="irs-num">${srCell(r)}</td>
          </tr>`,
      )
      .join('');
    const more =
      races.length > RECENT
        ? `<button type="button" class="btn btn--ghost btn--sm irs-more" data-irall="${st.all ? '0' : '1'}">${
            st.all ? 'Show recent only' : `Show all ${races.length} races`
          }</button>`
        : '';

    return `
      <div class="irs">
        <div class="irs-bar">${cats}<span class="irs-bar__since">${
          first ? `Recorded since ${esc(day(first.at, true))}` : ''
        }</span></div>

        <div class="irs-heroes">
          <div class="card irs-hero">
            <span class="irs-hero__k">iRating · ${esc(cat.label)}</span>
            <span class="irs-hero__big">${group(cur.ir)}</span>
            ${
              cat.trend.length > 1
                ? `<span class="irs-hero__sub"><span class="irs-d irs-d--${tone(cat.irChange)}">${signed(cat.irChange)}</span> since ${esc(day(first.at))}</span>`
                : '<span class="irs-hero__sub">First reading</span>'
            }
          </div>
          <div class="card irs-hero">
            <span class="irs-hero__k">Licence &amp; safety rating</span>
            <span class="irs-hero__big">${licChip(cur.lic, cur.letter, true)}</span>
            ${
              cat.srChange !== null && cat.trend.length > 1
                ? `<span class="irs-hero__sub"><span class="irs-d irs-d--${tone(cat.srChange)}">${signed(cat.srChange, 2)} SR</span> since ${esc(day(first.at))}</span>`
                : '<span class="irs-hero__sub">&nbsp;</span>'
            }
          </div>
          ${lastCard}
        </div>

        <div class="irs-charts">
          <section class="card irs-chartcard irs-chartcard--ir">
            <div class="card__head"><h2 class="card__title">iRating</h2><span class="card__meta">${cat.trend.length} reading${cat.trend.length === 1 ? '' : 's'}</span></div>
            ${chart(cat.trend.map((p) => ({ v: p.ir, at: p.at })), { minSpan: 60, area: true, fmt: (v) => group(v) })}
          </section>
          <section class="card irs-chartcard irs-chartcard--sr">
            <div class="card__head"><h2 class="card__title">Safety rating</h2><span class="card__meta">dots mark a licence change</span></div>
            ${chart(cat.trend.map((p) => ({ v: p.sr, at: p.at, letter: p.letter })), { minSpan: 0.5, letters: true, fmt: (v) => v.toFixed(2) })}
          </section>
        </div>

        <section class="card irs-totals">
          ${tile(String(cat.races), cat.races === 1 ? 'race' : 'races')}
          ${tile(String(cat.wins), cat.wins === 1 ? 'win' : 'wins')}
          ${tile(String(cat.podiums), 'podiums')}
          ${tile(String(cat.top5), 'top 5s')}
          ${tile(cat.avgFinish === null ? '—' : `P${cat.avgFinish}`, 'avg finish', 'Average finishing place in class')}
          ${tile(cat.avgIncidents === null ? '—' : `${cat.avgIncidents}x`, 'avg incidents')}
          ${tile(String(cat.cleanRaces), 'clean races', 'Races finished with 0x')}
        </section>

        <section class="card irs-races">
          <div class="card__head"><h2 class="card__title">Races</h2><span class="card__meta">${races.length} recorded</span></div>
          ${
            shown.length
              ? `<table class="irs-table">
            <thead><tr><th>Date</th><th>Track</th><th>Car</th><th>Finish</th><th>Inc</th><th>SOF</th><th>iRating</th><th>iR ±</th><th>SR ±</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>${more}`
              : `<p class="irs-note">No ${esc(cat.label)} races recorded yet — the ratings above come from the sessions you joined.</p>`
          }
          <p class="irs-note">iRacing publishes a race's new iRating and SR when you next join a session in the same category, so
            the latest race shows our estimate (<i>~</i>) and SR as <i>pending</i> until then. Read off this PC's own session
            files; races driven with Apex closed are not here.</p>
        </section>
      </div>`;
  }

  /* ---------------------------------------------------------------------- */
  /*  The tab                                                               */
  /* ---------------------------------------------------------------------- */

  const state = { cat: '', all: false };
  let stats = null;
  let mount = null;
  let reading = null;

  function paint() {
    if (mount) mount.innerHTML = html(stats, state);
  }

  async function read() {
    if (reading) return reading;
    const bridge = root && root.apex;
    reading = (async () => {
      try {
        const res = bridge && bridge.reviewIrStats ? await bridge.reviewIrStats() : null;
        stats = res && res.ok ? res.stats : stats;
      } catch {
        /* keep the last good read */
      }
      paint();
    })();
    try {
      await reading;
    } finally {
      reading = null;
    }
  }

  function init() {
    mount = root.document.getElementById('irs-page');
    if (!mount) return;
    mount.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-ircat],[data-irall]') : null;
      if (!t) return;
      if (t.dataset.ircat) {
        state.cat = t.dataset.ircat;
        state.all = false;
      } else {
        state.all = t.dataset.irall === '1';
      }
      paint();
    });
    const refresh = root.document.getElementById('irs-refresh');
    if (refresh) refresh.addEventListener('click', () => void read());
  }

  const api = {
    html,
    chart,
    /** The router's arrival: re-read (races land while the driver is in the sim). */
    shown() {
      if (!mount) init();
      void read();
    },
    hidden() {
      /* nothing runs while hidden */
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) {
    root.apexStats = api;
    // control-panel.js (loaded first) restores the remembered tab before this
    // file exists, so a panel that reopens ON Stats would never hear shown():
    // catch up here, as Review does.
    const view = root.document.querySelector('.view[data-view="stats"]');
    if (view && view.getAttribute('data-active') === 'true') api.shown();
  }
})(typeof window !== 'undefined' ? window : null);
