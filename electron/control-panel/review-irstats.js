/**
 * review-irstats.js — Review ▸ iRacing ratings card.
 * -----------------------------------------------------------------------------
 * Painted under the "Everything you have driven" strip in iRacing mode only.
 * The data is `review:irStats` (src/telemetry/iracing/irStats.ts): iRating, SR
 * and licence per category, read off this PC's own session files — no account,
 * no iRacing Data API.
 *
 * Why here and not a new rail tab: Review is already "what you have done",
 * already sim-aware, already lists every iRacing race with its race log, and
 * already opens with a career strip. A rating history is the same question
 * ("how am I doing") one level up, and a tab with one card on it would be a
 * click charged for nothing.
 *
 * Honesty rules the formatting:
 *   - an iRating change is CONFIRMED only once iRacing has published the new
 *     number (the next session joined in that category); until then it is the
 *     overlay's projection, printed with a "~" and said so on hover;
 *   - an SR change is never guessed (iRacing's formula is unpublished): it is
 *     "pending" until confirmed;
 *   - an unofficial race moves nothing and says so.
 *
 * Exposes window.APEX_REVIEW_IRSTATS = { render(el, stats), html(stats, state) }.
 * `html` is pure (and exported for node) so the test can read the markup.
 */

(function (root) {
  'use strict';

  const LIC_COLORS = { R: '#e0372f', D: '#fc8a27', C: '#f2d500', B: '#33cc33', A: '#3a7bff', P: '#bbbbbb', WC: '#bbbbbb' };
  const RECENT = 12;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  const group = (n) => Math.round(n).toLocaleString('en-GB');
  const signed = (n, dp) => {
    const v = dp ? n.toFixed(dp) : String(Math.round(n));
    return n > 0 ? `+${v}` : n < 0 ? v.replace('-', '−') : dp ? (0).toFixed(dp) : '0';
  };
  const tone = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
  function day(ms) {
    try {
      return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  }

  /** A sparkline as inline SVG. `pts` are `{ v, letter? }`; nothing for fewer than two. */
  function sparkline(pts, opts) {
    const o = opts || {};
    const w = o.w || 220;
    const h = o.h || 46;
    const vals = pts.map((p) => p.v).filter((v) => typeof v === 'number' && isFinite(v));
    if (vals.length < 2) return `<div class="rv-ir__nospark">${esc(o.empty || 'Trend after two sessions')}</div>`;
    let lo = Math.min.apply(null, vals);
    let hi = Math.max.apply(null, vals);
    if (hi - lo < (o.minSpan || 1)) {
      const mid = (hi + lo) / 2;
      lo = mid - (o.minSpan || 1) / 2;
      hi = mid + (o.minSpan || 1) / 2;
    }
    const pad = 4;
    const used = pts.filter((p) => typeof p.v === 'number' && isFinite(p.v));
    const x = (i) => pad + (i * (w - pad * 2)) / (used.length - 1);
    const y = (v) => pad + (1 - (v - lo) / (hi - lo)) * (h - pad * 2);
    const line = used.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
    const dots = o.letters
      ? used
          .map((p, i) => {
            const prev = used[i - 1];
            if (i !== used.length - 1 && (!prev || prev.letter === p.letter)) return '';
            return `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="2.6" fill="${LIC_COLORS[p.letter] || 'currentColor'}" />`;
          })
          .join('')
      : `<circle cx="${x(used.length - 1).toFixed(1)}" cy="${y(used[used.length - 1].v).toFixed(1)}" r="2.6" fill="currentColor" />`;
    return `<svg class="rv-ir__svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />${dots}</svg>`;
  }

  function licChip(lic, letter) {
    const c = LIC_COLORS[letter] || 'var(--text-3)';
    return `<span class="rv-ir__lic" style="--lic:${c}">${esc(lic || letter || '—')}</span>`;
  }

  function irCell(r) {
    if (!r.official) return `<span class="rv-ir__d rv-ir__d--flat" title="Unofficial race: iRating and SR do not change">—</span>`;
    if (r.irDelta === null || r.irDelta === undefined) return `<span class="rv-ir__d rv-ir__d--flat" title="No rating change recorded for this race">—</span>`;
    if (r.irConfirmed) {
      return `<span class="rv-ir__d rv-ir__d--${tone(r.irDelta)}" title="${esc(`${group(r.irBefore)} → ${group(r.irAfter)}, as iRacing published it`)}">${signed(r.irDelta)}</span>`;
    }
    return `<span class="rv-ir__d rv-ir__d--${tone(r.irDelta)} rv-ir__d--est" title="Estimate from the finishing order. Confirmed the next time you join an iRacing session in this category.">~${signed(r.irDelta)}</span>`;
  }

  function srCell(r) {
    if (!r.official) return `<span class="rv-ir__d rv-ir__d--flat" title="Unofficial race: SR does not change">—</span>`;
    if (r.licMove) {
      return `<span class="rv-ir__d rv-ir__d--${r.licMove === 'up' ? 'up' : 'down'}" title="${esc(`${r.licBefore} → ${r.licAfter}`)}">${esc(r.licAfter || '')}</span>`;
    }
    if (r.srDelta !== null && r.srDelta !== undefined) {
      return `<span class="rv-ir__d rv-ir__d--${tone(r.srDelta)}" title="${esc(`${r.licBefore} → ${r.licAfter}`)}">${signed(r.srDelta, 2)}</span>`;
    }
    return `<span class="rv-ir__d rv-ir__d--pending" title="iRacing does not publish its SR formula, so this is not guessed. It appears the next time you join an iRacing session in this category.">pending</span>`;
  }

  function finishCell(r) {
    if (r.status && r.status !== 'Finished' && r.status !== 'Running') {
      return `<span class="rv-ir__out" title="${esc(r.status)}">${esc(r.status === 'Disconnected' ? 'DISC' : r.status.toUpperCase().slice(0, 4))}</span>`;
    }
    if (!r.checkered && r.status === 'Running') {
      return `<span class="rv-ir__out" title="Left before the chequered flag (or Apex was closed)">${r.finish ? `P${r.finish}` : ''} DNF</span>`;
    }
    return r.finish ? `P${r.finish}<u>/${r.fieldSize}</u>` : '—';
  }

  /** " · last race +23 iR" — the newest race's change, so a closed list still answers the question. */
  function pendingNote(races) {
    const r = races[0];
    if (!r || !r.official || r.irDelta === null || r.irDelta === undefined) return '';
    return ` · last race ${r.irConfirmed ? '' : '~'}${signed(r.irDelta)} iR`;
  }

  function emptyHtml() {
    return `
      <div class="rv-ir rv-ir--empty">
        <div class="rv-career__head"><span class="rv-career__title">iRacing ratings</span></div>
        <p class="rv-ir__note">Your iRating, safety rating and licence appear here after your first iRacing session with Apex running.
          Each race's iRating and SR change is confirmed the next time you join a session in the same category — until then the
          iRating change is our estimate and SR shows as pending.</p>
      </div>`;
  }

  /**
   * The card. `state` = `{ cat, all }`: the category on screen (default the
   * most recently driven) and whether every race is listed. Pure.
   */
  function html(stats, state) {
    const st = state || {};
    if (!stats || !Array.isArray(stats.categories) || stats.categories.length === 0) return emptyHtml();
    const cat = stats.categories.find((c) => c.category === st.cat) || stats.categories[0];
    const races = (stats.races || []).filter((r) => r.category === cat.category);
    const shown = st.all ? races : races.slice(0, RECENT);
    const chips =
      stats.categories.length > 1
        ? `<div class="rv-ir__cats" role="tablist">${stats.categories
            .map(
              (c) =>
                `<button type="button" class="rv-ir__cat" role="tab" data-ircat="${esc(c.category)}" aria-selected="${c === cat}">${esc(c.label)}</button>`,
            )
            .join('')}</div>`
        : '';
    const cur = cat.current;
    const stat = (value, label, title) =>
      `<div class="rv-ir__stat"${title ? ` title="${esc(title)}"` : ''}><span class="rv-ir__statv">${value}</span><span class="rv-ir__statl">${esc(label)}</span></div>`;
    const trendIr = cat.trend.map((p) => ({ v: p.ir }));
    const trendSr = cat.trend.map((p) => ({ v: p.sr, letter: p.letter }));
    const rows = shown
      .map(
        (r) => `
        <tr>
          <td class="rv-ir__date">${esc(day(r.at))}</td>
          <td class="rv-ir__track" title="${esc(r.track)}">${esc(r.track)}</td>
          <td class="rv-ir__car" title="${esc(r.car)}">${esc(r.car)}${r.official ? '' : ' <span class="rv-ir__tag">unofficial</span>'}</td>
          <td class="rv-ir__num">${finishCell(r)}</td>
          <td class="rv-ir__num" title="${r.incPerCorner !== null ? esc(`${r.incPerCorner} per corner`) : ''}">${r.incidents === null ? '—' : `${r.incidents}x`}</td>
          <td class="rv-ir__num">${r.sof ? group(r.sof) : '—'}</td>
          <td class="rv-ir__num">${irCell(r)}</td>
          <td class="rv-ir__num">${srCell(r)}</td>
        </tr>`,
      )
      .join('');
    const more =
      races.length > RECENT
        ? `<button type="button" class="btn btn--ghost btn--sm rv-ir__more" data-irall="${st.all ? '0' : '1'}">${
            st.all ? 'Show recent only' : `Show all ${races.length} races`
          }</button>`
        : '';
    return `
      <div class="rv-ir">
        <div class="rv-career__head rv-ir__head">
          <span class="rv-career__title">iRacing ratings</span>
          <span class="rv-career__sub">${esc(cat.label)} · from the sessions on this PC</span>
          ${chips}
        </div>
        <div class="rv-ir__top">
          <div class="rv-ir__now">
            <div class="rv-ir__big">${group(cur.ir)}<u>iR</u>${
              cat.trend.length > 1 ? `<span class="rv-ir__d rv-ir__d--${tone(cat.irChange)}" title="Since the first session recorded">${signed(cat.irChange)}</span>` : ''
            }</div>
            <div class="rv-ir__licrow">${licChip(cur.lic, cur.letter)}${
              cat.srChange !== null && cat.trend.length > 1
                ? `<span class="rv-ir__d rv-ir__d--${tone(cat.srChange)}" title="SR since the first session recorded (same licence class)">${signed(cat.srChange, 2)} SR</span>`
                : ''
            }</div>
          </div>
          <div class="rv-ir__spark rv-ir__spark--ir"><span class="rv-ir__sparkl">iRating</span>${sparkline(trendIr, { minSpan: 40 })}</div>
          <div class="rv-ir__spark rv-ir__spark--sr"><span class="rv-ir__sparkl">Safety rating</span>${sparkline(trendSr, { minSpan: 0.4, letters: true })}</div>
        </div>
        <div class="rv-ir__stats">
          ${stat(String(cat.races), cat.races === 1 ? 'race' : 'races')}
          ${stat(String(cat.wins), cat.wins === 1 ? 'win' : 'wins')}
          ${stat(String(cat.podiums), 'podiums')}
          ${stat(String(cat.top5), 'top 5s')}
          ${stat(cat.avgFinish === null ? '—' : `P${cat.avgFinish}`, 'avg finish', 'Average finishing place in class')}
          ${stat(cat.avgIncidents === null ? '—' : `${cat.avgIncidents}x`, 'avg incidents')}
          ${stat(String(cat.cleanRaces), 'clean races', 'Races finished with 0x')}
        </div>
        ${
          shown.length
            ? `<details class="rv-ir__list"${st.open ? ' open' : ''}>
          <summary>Races <span class="rv-ir__count">${races.length} recorded${pendingNote(races)}</span></summary>
          <table class="rv-ir__races">
            <thead><tr><th>Date</th><th>Track</th><th>Car</th><th>Finish</th><th>Inc</th><th>SOF</th><th>iR ±</th><th>SR ±</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>${more}
        </details>`
            : `<p class="rv-ir__note">No ${esc(cat.label)} races recorded yet — the ratings above come from the sessions you joined.</p>`
        }
      </div>`;
  }

  /** `open`: the race list is unfolded (remembered while the panel lives). */
  const state = { cat: '', all: false, open: false };
  const wired = new WeakSet();

  /** Paint into `el` and keep the chips and "show all" working. */
  function render(el, stats) {
    if (!el) return;
    el.innerHTML = html(stats, state);
    if (wired.has(el)) return;
    wired.add(el);
    // <details> toggles itself; the state follows so a re-render keeps it.
    el.addEventListener('toggle', (e) => {
      if (e.target && e.target.classList && e.target.classList.contains('rv-ir__list')) state.open = e.target.open;
    }, true);
    el.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target.closest('[data-ircat],[data-irall]') : null;
      if (!t) return;
      if (t.dataset.ircat) {
        state.cat = t.dataset.ircat;
        state.all = false;
      } else {
        state.all = t.dataset.irall === '1';
      }
      el.innerHTML = html(el.__irstats, state);
    });
  }
  function renderKeep(el, stats) {
    if (el) el.__irstats = stats;
    render(el, stats);
  }

  const api = { html, render: renderKeep, sparkline };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.APEX_REVIEW_IRSTATS = api;
})(typeof window !== 'undefined' ? window : null);
