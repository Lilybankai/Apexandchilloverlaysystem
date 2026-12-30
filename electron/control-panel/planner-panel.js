/**
 * planner-panel.js: Team tab, "Stint plan".
 * -----------------------------------------------------------------------------
 * Where a team builds its plan for a long race and watches it during the race.
 * mobile/docs/PLANNER.md is the design; the phone shows the same plan. The
 * arithmetic is planner-calc.js, the cloud is electron/planner-cloud.js, and
 * the crew card (create or join a team) stays team-panel.js's own.
 *
 * One page that shows what the state calls for: no team, no race yet, the
 * set-up form, hours and plan before the race, the race strip during it.
 *
 * Beta channel first: the switch at the top of the tab only appears for someone
 * following beta, and main refuses the calls otherwise. The page asks the cloud
 * for changes only while it is on screen.
 */

(function () {
  'use strict';

  const P = window.APEX_PLANNER;
  const api = window.apex && window.apex.planner;
  const $ = (id) => document.getElementById(id);
  const root = $('pln');
  const wrap = root && root.closest('.wrap');
  const tabs = $('team-view');
  if (!P || !api || !root || !tabs) return;

  const VIEW_KEY = 'apex.panel.team.view';
  const EVENT_KEY = 'apex.panel.team.race';
  /** How often other people's changes are fetched: in the race, and before it. */
  const LIVE_MS = 5000;
  const IDLE_MS = 15000;
  /** The list of races changes far less often. */
  const EVENTS_MS = 60000;
  /** Driven stints left on show above the one in the car. */
  const DONE_SHOWN = 2;

  const remembered = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
  const remember = (key, v) => { try { localStorage.setItem(key, v); } catch { /* not remembered */ } };

  const st = {
    beta: false,
    tabOpen: false,
    cloud: null,      // team-cloud's roster state
    team: null,       // { apexId, id, role } once planner_open has answered
    events: [],
    eventId: remembered(EVENT_KEY),
    b: null,          // the race on show: { event, drivers, availability, stints }
    problem: null,    // a refusal that takes the page over: { reason, error }
    stale: false,     // the last read failed, what is shown may be old
    form: null,       // the set-up form while it is open
    busy: false,
    msg: null,        // { kind, text }
    allDone: false,
    hoursOpen: null,  // null = the page decides
    link: null,       // is this PC logging the stops itself?
  };
  const planOpen = () => st.beta && remembered(VIEW_KEY) === 'plan';
  const onShow = () => st.tabOpen && planOpen();
  const manager = () => !!st.team && st.team.role === 'manager';
  const myId = () => (st.cloud && st.cloud.selfUserId) || null;

  /* ---- Words ---- */

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const icon = (name) => `<svg class="icon" aria-hidden="true"><use href="#i-${name}" /></svg>`;
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const two = (n) => String(n).padStart(2, '0');
  const clock = (t) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}`; };
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short' });
  const dayClock = (t) => `${day(t)} ${clock(t)}`;
  const date = (t) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  const dur = (min) => {
    const m = Math.round(min);
    if (m < 60) return `${m} min`;
    return m % 60 ? `${Math.floor(m / 60)} h ${two(m % 60)}` : `${m / 60} h`;
  };
  const nameOf = (id) => { const d = st.b.drivers.find((x) => x.id === id); return d ? d.display_name : 'Nobody'; };

  /** The phone's words for the same problems (plan-words.ts). */
  function clashText(c, name) {
    if (c.kind === 'nobody') return 'Nobody picked yet';
    if (c.kind === 'back_to_back') return 'Back to back stints';
    if (c.kind === 'too_long') return `Over ${dur(c.min)} without a break`;
    if (c.away.kind === 'leaves') return `${name} leaves at ${clock(c.away.at)}`;
    return c.away.at ? `${name} is away until ${clock(c.away.at)}` : `${name} is away then`;
  }
  const TYRES = [['none', 'No change'], ['new4', 'All four'], ['fronts', 'Fronts'], ['rears', 'Rears'], ['left', 'Left side'], ['right', 'Right side']];

  /* ---- Painting ---- */

  const painted = new Map();
  /** Only touch the page when the markup moved, and keep the keyboard where it was. */
  function paint(el, html) {
    if (painted.get(el) === html) return;
    const key = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    painted.set(el, html);
    el.innerHTML = html;
    el.hidden = !html;
    if (key) el.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus();
  }
  root.innerHTML = ['note', 'form', 'now', 'hours', 'plan'].map((p) => `<div id="pln-${p}" hidden></div>`).join('');
  const parts = Object.fromEntries(['note', 'form', 'now', 'hours', 'plan'].map((p) => [p, $(`pln-${p}`)]));

  const button = (act, label, { accent, k, attrs = '', name } = {}) =>
    `<button type="button" class="btn ${accent ? 'btn--accent' : 'btn--ghost'} btn--sm" data-act="${act}" data-k="${k || act}" ${st.busy ? 'disabled' : ''} ${attrs}>${name ? icon(name) : ''}${label}</button>`;
  const empty = (name, title, text, actions = '') =>
    `<section class="card pln-empty">${icon(name)}<h2 class="card__title">${title}</h2><p>${text}</p>${actions ? `<div class="pln-actions">${actions}</div>` : ''}</section>`;

  function paintHead() {
    const show = planOpen();
    tabs.hidden = !st.beta;
    wrap.toggleAttribute('data-plan', show);
    root.hidden = !show;
    for (const btn of tabs.querySelectorAll('[data-teamview]')) {
      const on = (btn.dataset.teamview === 'plan') === show;
      btn.setAttribute('data-active', String(on));
      btn.setAttribute('aria-pressed', String(on));
    }
    const e = st.b && st.b.event;
    const teams = (st.cloud && st.cloud.teams) || [];
    const teamPick = teams.length > 1
      ? `<select class="field__input" data-pick="team" data-k="team" aria-label="Team">${st.cloud.activeTeamId ? '' : '<option value="">Pick a team</option>'}${teams.map((t) => `<option value="${esc(t.id)}" ${t.id === st.cloud.activeTeamId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`
      : '';
    const racePick = st.events.length
      ? `<select class="field__input pln-race" data-pick="race" data-k="race" aria-label="Race" ${st.form ? 'disabled' : ''}>${st.events.map((x) => `<option value="${esc(x.id)}" ${e && x.id === e.id ? 'selected' : ''}>${esc(x.name)}, ${date(Date.parse(x.start_at_utc))}</option>`).join('')}</select>`
      : '';
    const tools = manager() && st.events.length && !st.form && !st.problem
      ? `${e ? button('edit', 'Race details') : ''}${button('new', 'New race')}` : '';
    paint($('pln-head'), show ? `<span class="team-hud__track">Stint plan</span>${teamPick}${racePick}${tools}` : '');
  }

  function paintNote() {
    const bits = [];
    if (st.stale && st.b) bits.push(`<p class="pln-msg" data-kind="warn">${icon('alert')}No connection. This plan may be out of date.</p>`);
    if (st.msg) bits.push(`<p class="pln-msg" data-kind="${st.msg.kind}">${esc(st.msg.text)}</p>`);
    if (st.b && st.b.event.notes && !st.form) bits.push(`<p class="pln-notes">${esc(st.b.event.notes)}</p>`);
    paint(parts.note, bits.join(''));
  }

  function render() {
    paintHead();
    if (!planOpen()) return;
    paintNote();
    const blank = (html) => { paint(parts.form, html); for (const p of ['now', 'hours', 'plan']) paint(parts[p], ''); };
    const signedIn = st.cloud && st.cloud.signedIn;
    const teams = (st.cloud && st.cloud.teams) || [];
    if (!st.cloud) return blank(empty('clock', 'Loading', 'Fetching your team.'));
    if (!signedIn) return blank(empty('users', 'Sign in first', 'The plan is shared with your team, so it needs your Apex account.'));
    if (!teams.length) return blank(empty('users', 'You need a team', 'Create one above, or join one with its code. Everybody in it sees the same plan, here and on their phone.'));
    if (!st.cloud.activeTeamId) return blank(empty('users', 'Pick a team', 'You are in more than one. Pick the one this race is for, at the top.'));
    if (st.problem) {
      const off = st.problem.reason === 'off';
      return blank(empty(off ? 'clock' : 'alert', off ? 'Not switched on yet' : 'The plan did not load',
        off ? 'The stint plan is nearly ready. It will appear here by itself, with nothing for you to install.' : esc(st.problem.error),
        off ? '' : button('retry', 'Try again', { accent: true })));
    }
    if (!st.team) return blank(empty('clock', 'Loading', 'Fetching the plan.'));
    if (st.form) return; // the form is painted when it opens, never under somebody typing
    if (!st.events.length) {
      return blank(empty('calendar', 'No race planned yet',
        manager() ? 'Set up the race and its drivers. It takes a minute, and you can change everything later.' : 'A team manager sets up the race. It appears here as soon as they have.',
        manager() ? button('new', 'Set up a race', { accent: true }) : ''));
    }
    if (!st.b) return blank(empty('clock', 'Loading', 'Fetching the plan.'));
    paint(parts.form, '');
    const race = P.computeRace(st.b, Date.now());
    const over = race.over || st.b.event.status === 'finished';
    paintNow(race, over);
    paintHours(race, over);
    paintPlan(race, over);
  }

  /* ---- The race ---- */

  function tyreCell(race) {
    const t = P.tyresOf(st.b, race);
    if (!t) return '';
    const spare = Math.floor((t.left - t.needed) / 4);
    const text = t.left < t.needed ? `Short by ${t.needed - t.left} for the plan` : spare ? `${plural(spare, 'spare set')} after the plan` : 'Exactly enough for the plan';
    return cell('Tyres left', t.left, text, t.left < t.needed ? 'bad' : spare ? '' : 'warn');
  }
  const cell = (label, value, text, tone = '') =>
    `<div class="pln-cell" ${tone ? `data-tone="${tone}"` : ''}><span class="pln-cell__k">${label}</span><b>${value}</b><span>${text}</span></div>`;

  function paintNow(race, over) {
    const { event } = st.b;
    const now = Date.now();
    if (!race.rows.length) return paint(parts.now, '');
    if (!race.started) {
      const soon = !over && (race.start - now < P.HOUR || !!st.link);
      return paint(parts.now, !soon ? '' : `<section class="card pln-now">
        <div class="pln-cells">
          ${cell(race.start > now ? 'Race starts in' : 'Start time has passed', race.start > now ? dur((race.start - now) / P.MIN) : clock(race.start), 'Start the clock when the lights go green')}
          ${cell('First in the car', esc(nameOf(race.rows[0].stint.driver_id)), 'Stint 1')}
          ${tyreCell(race)}
        </div>
        <div class="pln-now__act">${button('start', 'Start the race clock', { accent: true })}${linkLine()}</div>
      </section>`);
    }
    const stop = P.lastStop(st.b);
    const stopLine = stop ? `<div class="pln-stop">
        <span>Stint ${stop.ended.seq} ended at ${clock(Date.parse(stop.ended.actual_end_at) || now)}${stop.ended.source === 'telemetry' ? ', logged by the car' : ''}.</span>
        ${stop.next ? `<label>Tyres at that stop <select class="field__input" data-pick="stoptyres" data-k="stoptyres" ${st.busy ? 'disabled' : ''}>${stop.ended.tyre_change ? '' : '<option value="">Not logged</option>'}${TYRES.map(([v, l]) => `<option value="${v}" ${v === stop.ended.tyre_change ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
        ${button('undo', 'Undo this stop', { name: 'rotate-ccw' })}
      </div>` : '';
    if (over) {
      return paint(parts.now, `<section class="card pln-now"><div class="pln-cells">
        ${cell('Race finished', plural(st.b.stints.filter((s) => s.status === 'done').length, 'stint'), `${esc(event.name)}, ${dur(event.length_min)}`)}
      </div>${event.status === 'finished' ? stopLine : ''}</section>`);
    }
    const cur = race.rows[race.current];
    const next = race.next === null ? null : race.rows[race.next];
    const toCome = next && !next.beyondFinish;
    const late = P.lateBy(race);
    const lateTone = late >= 15 ? 'warn' : '';
    const label = !toCome ? 'End the last stint' : next.stint.driver_id === cur.stint.driver_id || !next.stint.driver_id ? 'End this stint' : `End stint, ${esc(nameOf(next.stint.driver_id))} gets in`;
    const left = race.flagAt - now;
    paint(parts.now, `<section class="card pln-now">
      <div class="pln-cells">
        ${cell('In the car', esc(nameOf(cur.stint.driver_id)), `Stint ${cur.stint.seq}, ${dur((now - cur.start) / P.MIN)} so far${race.live && race.live.lapsLeft !== null ? `, ${Math.floor(race.live.lapsLeft)} laps left in it` : ''}`, 'ok')}
        ${toCome ? cell('Next', esc(nameOf(next.stint.driver_id)), `${race.live ? 'Live estimate' : 'About'} ${clock(cur.end)}, ${next.stint.planned_tyre_set !== cur.stint.planned_tyre_set ? 'new tyres' : 'same tyres'}`) : cell('Next', 'The flag', `At ${clock(race.flagAt)}`)}
        ${cell('Against the plan', late ? `${dur(Math.abs(late))} ${late > 0 ? 'late' : 'early'}` : 'On time', race.live && !race.rows.some((r) => r.actualEnd !== null) ? 'From the car, live' : race.rows.some((r) => r.actualEnd !== null) ? `Stints average ${dur(race.avgStintMs / P.MIN)}, planned ${event.planned_stint_min}` : 'Known after the first stop', lateTone)}
        ${tyreCell(race)}
        ${cell('To the flag', dur(left / P.MIN), `Flag at ${dayClock(race.flagAt)}`)}
      </div>
      <div class="pln-now__act">${button('end', label, { accent: true })}${linkLine()}</div>
      ${stopLine}
    </section>`);
  }

  /** Is the race on this PC the one in the plan? Linked, it starts the clock, logs the stops and keeps the times live. */
  function linkLine() {
    const l = st.link;
    if (!l) return '';
    return `<label class="pln-link"><span class="switch"><input type="checkbox" data-pick="link" data-k="link" ${l.linked ? 'checked' : ''} /><span class="switch__track"><span class="switch__thumb"></span></span></span><span>${l.linked ? 'Linked to the race on this PC. Start, stops and times fill in by themselves.' : 'You are in a race on this PC. Link it to this plan'}</span></label>`;
  }

  /* ---- Hours ---- */

  const AVAIL = { Y: ['Yes', '✓'], M: ['Maybe', '?'], N: ['No', '×'] };
  function paintHours(race, over) {
    const { event, drivers, availability } = st.b;
    if (over || !drivers.length) return paint(parts.hours, '');
    const held = new Map(availability.map((a) => [`${a.driver_id} ${a.hour_index}`, a.value]));
    const filled = drivers.filter((d) => availability.some((a) => a.driver_id === d.id)).length;
    const cover = P.coverByHour(st.b);
    const gaps = filled === drivers.length ? cover.filter((c) => c.gap).length : 0;
    const open = st.hoursOpen ?? (!race.started && (filled < drivers.length || gaps > 0));
    const line = filled < drivers.length
      ? `${filled} of ${plural(drivers.length, 'driver')} ${filled === 1 ? 'has' : 'have'} said when they can drive`
      : gaps ? `${plural(gaps, 'hour')} without enough drivers` : 'Every hour is covered';
    const mine = drivers.some((d) => d.user_id && d.user_id === myId());
    const row = (d) => {
      const can = manager() || (d.user_id && d.user_id === myId());
      return `<div class="pln-hours__row" role="row"><span class="pln-hours__who" role="rowheader">${esc(d.display_name)}</span>${cover.map((c) => {
        const v = held.get(`${d.id} ${c.hour}`) || null;
        const words = `${d.display_name}, ${dayClock(c.at)}: ${v ? AVAIL[v][0] : 'not said'}`;
        return can
          ? `<button type="button" class="pln-hour" data-v="${v || ''}" data-hour="${c.hour}" data-driver="${esc(d.id)}" data-k="h ${esc(d.id)} ${c.hour}" aria-label="${esc(words)}">${v ? AVAIL[v][1] : ''}</button>`
          : `<span class="pln-hour" data-v="${v || ''}" title="${esc(words)}">${v ? AVAIL[v][1] : ''}</span>`;
      }).join('')}</div>`;
    };
    paint(parts.hours, `<section class="card pln-card">
      <header class="pln-card__head">
        <button type="button" class="pln-fold" data-act="fold" data-k="fold" aria-expanded="${open}">${icon('chevron-down')}<h2 class="card__title">Hours</h2></button>
        <span class="pln-card__line" ${gaps ? 'data-tone="warn"' : ''}>${line}</span>
        ${manager() && filled < drivers.length ? button('ask', 'Ask for hours', { name: 'bell' }) : ''}
      </header>
      ${open ? `<div class="pln-hours" style="--hours:${cover.length}" role="table" aria-label="Who can drive when">
        <div class="pln-hours__row pln-hours__row--head" role="row"><span class="pln-hours__who">${esc(date(cover[0].at))}</span>${cover.map((c) => `<span class="pln-hours__h" ${new Date(c.at).getHours() === 0 || c.hour === 0 ? 'data-day' : ''} title="${dayClock(c.at)}">${two(new Date(c.at).getHours())}</span>`).join('')}</div>
        ${drivers.map(row).join('')}
        <div class="pln-hours__row pln-hours__row--sum" role="row"><span class="pln-hours__who">Free</span>${cover.map((c) => `<span class="pln-hours__h" data-level="${filled ? c.level : ''}" title="${dayClock(c.at)}: ${c.yes} yes, ${c.maybe} maybe">${c.yes + c.maybe}</span>`).join('')}</div>
      </div>
      ${manager() || mine ? `<p class="pln-hint">Click an hour to change it: yes, maybe, no. Hold and drag to fill several.${event.min_drivers_per_hour > 1 ? ` You want ${event.min_drivers_per_hour} drivers free every hour.` : ''}</p>` : ''}` : ''}
    </section>`);
  }

  /* ---- The plan ---- */

  function sentLine() {
    const sent = Date.parse(st.b.event.sent_at || '');
    if (!sent) return 'Not sent to the team yet';
    const changed = st.b.stints.some((s) => s.status === 'planned' && Date.parse(s.updated_at) > sent);
    return changed ? `Changed since you sent it, ${dayClock(sent)}` : `Sent ${dayClock(sent)}`;
  }

  function paintPlan(race, over) {
    const { event, drivers } = st.b;
    const can = manager() && !over;
    const pre = !race.started;
    if (!drivers.length) {
      return paint(parts.plan, empty('users', 'Nobody is driving yet', can ? 'Add the drivers to the race first.' : 'A team manager adds the drivers.', can ? button('edit', 'Add drivers', { accent: true }) : ''));
    }
    if (!race.rows.length) {
      return paint(parts.plan, empty('list-ordered', 'No stints yet',
        can ? `${plural(Math.ceil(event.length_min / event.planned_stint_min), 'stint')} of ${dur(event.planned_stint_min)} cover the race. The draft shares them out fairly around everybody’s hours, and you can change any of it.` : 'A team manager makes the plan. It appears here as soon as they have.',
        can ? button('fill', 'Fill it in for me', { accent: true }) : ''));
    }
    const clashes = over ? new Map() : P.findClashes(st.b, race);
    const tyres = P.tyresOf(st.b, race);
    const shares = P.sharesOf(st.b, race);
    const gap = over ? 0 : P.uncovered(race);
    const change = P.clockChange(race.start, race.flagAt);
    const problems = clashes.size + (tyres && tyres.shortAt !== null && !over ? 1 : 0) + (gap ? 1 : 0);
    const line = over ? '' : problems ? `${plural(problems, 'thing')} to sort out` : `${plural(race.rows.filter((r) => !r.beyondFinish).length, 'stint')}, nothing to sort out`;
    const hidden = st.allDone || over ? 0 : Math.max(0, (race.current ?? 0) - DONE_SHOWN);
    const head = `<div class="pln-row pln-row--head">
        <span></span><span>Fair share<small>${dur(shares.get(drivers[0].id).fair)} each</small></span>
        ${drivers.map((d) => {
          const s = shares.get(d.id);
          const off = s.min - s.fair;
          return `<span class="pln-who" title="${esc(d.display_name)}"><b>${esc(d.display_name)}</b><small ${Math.abs(off) > event.planned_stint_min * 1.5 ? 'data-tone="warn"' : ''}>${dur(s.min)}</small></span>`;
        }).join('')}
        <span>Tyres</span><span>${race.started && !over ? 'Against the plan' : ''}</span>
      </div>`;
    const awayFor = (r, d) => {
      const v = P.awayDuring(st.b, race, d.id, r.start, r.end);
      return v ? 'N' : P.availabilityOf(st.b, d.id, P.hourAt(st.b, race, r.start));
    };
    const rowOf = (r) => {
      const s = r.stint;
      const state = r.beyondFinish ? 'after' : s.status === 'done' ? 'done' : race.started && !over && r.index === race.current ? 'now' : 'open';
      const open = P.isOpen(race, r) && !over;
      const clash = clashes.get(r.index);
      const short = open && tyres && tyres.shortAt === r.index;
      const len = Math.max(0, Math.min(r.end, race.flagAt) - r.start) / P.MIN;
      const before = race.rows[r.index - 1];
      const fresh = !before || before.stint.planned_tyre_set !== s.planned_tyre_set;
      const drift = open && race.started ? Math.round((r.start - (race.start + plannedBefore(race, r.index) * P.MIN)) / P.MIN) : 0;
      const tyreText = !before ? 'Start set' : fresh ? 'New' : 'Same';
      const note = clash ? `<span class="pln-warn">${icon('alert')}${esc(clashText(clash, nameOf(s.driver_id)))}</span>`
        : short ? `<span class="pln-warn">${icon('alert')}No tyres left for this stop</span>`
          : state === 'after' ? 'After the flag, not needed'
            : state === 'now' ? 'In the car'
              : drift ? `${drift > 0 ? '+' : '−'}${dur(Math.abs(drift))}` : '';
      return `<div class="pln-row" data-state="${state}" ${clash || short ? 'data-clash' : ''}>
        <span class="pln-row__n">${s.seq}</span>
        <span class="pln-row__at">${dayClock(r.start)}</span>
        ${drivers.map((d) => {
          const on = d.id === s.driver_id;
          const v = open ? awayFor(r, d) : null;
          const label = on ? dur(len) : v === 'N' ? 'away' : v === 'M' ? 'maybe' : '';
          const cls = `class="pln-slot" ${on ? 'data-on' : ''} data-v="${v || ''}"`;
          if (!can || !open) return `<span ${cls}>${label}</span>`;
          return `<button type="button" ${cls} data-act="driver" data-row="${r.index}" data-driver="${esc(d.id)}" data-k="d ${r.index} ${esc(d.id)}" aria-pressed="${on}"
            aria-label="Stint ${s.seq}, ${dayClock(r.start)}: ${esc(d.display_name)}${v === 'N' ? ', away' : v === 'M' ? ', maybe' : ''}">${label}</button>`;
        }).join('')}
        ${can && open && before ? `<button type="button" class="pln-tyre" data-new="${fresh}" data-act="tyre" data-row="${r.index}" data-k="t ${r.index}" aria-label="Tyres for stint ${s.seq}: ${tyreText}. Change">${tyreText}</button>` : `<span class="pln-tyre" data-new="${fresh}">${tyreText}</span>`}
        <span class="pln-row__note">${note}</span>
      </div>`;
    };
    paint(parts.plan, `<section class="card pln-card">
      <header class="pln-card__head">
        <h2 class="card__title">Plan</h2>
        <span class="pln-card__line" ${problems ? 'data-tone="warn"' : ''}>${line}</span>
        ${can ? `<span class="pln-card__line pln-sent">${sentLine()}</span>
        ${pre ? button('fill', 'Fill it in for me') : ''}
        ${clashes.size ? button('fix', 'Sort them out') : ''}
        ${button('send', 'Send plan to team', { accent: true })}` : ''}
      </header>
      ${change ? `<p class="pln-hint">The clocks go ${change.forward ? 'forward' : 'back'} to ${clock(change.at)} on ${new Date(change.at).toLocaleDateString('en-GB', { weekday: 'long' })}. These times already allow for it.</p>` : ''}
      <div class="pln-grid" style="--drivers:${drivers.length}">
        ${head}
        ${hidden ? `<button type="button" class="pln-more" data-act="alldone" data-k="alldone">Show ${plural(hidden, 'earlier stint')}</button>` : ''}
        ${race.rows.slice(hidden).map(rowOf).join('')}
      </div>
      ${gap ? `<div class="pln-gap">${icon('alert')}<span>The plan stops ${dur(gap)} before the flag.</span>${can ? button('add', 'Add a stint') : ''}</div>` : ''}
    </section>`);
  }
  const plannedBefore = (race, i) => race.rows.slice(0, i).reduce((n, r) => n + r.stint.planned_min, 0);

  /* ---- The set-up form ---- */

  const FUEL = window.APEX_FUEL_DATA;
  const STRATEGY = window.APEX_FUEL_STRATEGY;
  const COEFFS = window.APEX_STRATEGY_COEFFS;
  const LAYOUTS = FUEL ? FUEL.CIRCUITS.flatMap((c) => c.layouts.map((l) => ({ id: l.id, name: c.layouts.length > 1 ? `${c.name}, ${l.name}` : c.name }))) : [];
  const layoutByName = (name) => LAYOUTS.find((l) => l.name.toLowerCase() === name.trim().toLowerCase());
  const trackName = (key) => { const id = P.layoutOfTrack(key); return (LAYOUTS.find((l) => l.id === id) || {}).name || key || ''; };
  const BASIS = ['tank', 'perLap', 'lapSec', 'pitSec', 'tyreSec'];
  const lapText = (sec) => (sec ? `${Math.floor(sec / 60)}:${two(Math.round(sec % 60))}` : '');
  /** "3:55" or "235" into seconds. */
  const lapSec = (text) => {
    const [a, b] = String(text).trim().split(':');
    const v = b === undefined ? Number(a) : Number(a) * 60 + Number(b);
    return v > 0 ? v : null;
  };
  /** A moment as a date box wants it, in the viewer's own time. */
  const forInput = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
  function nextSaturday() {
    const d = new Date();
    d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7));
    d.setHours(15, 0, 0, 0);
    return d;
  }

  function openForm(event) {
    const team = st.cloud.teams.find((t) => t.id === st.cloud.activeTeamId);
    const members = (team && team.members) || [];
    const inRace = event ? st.b.drivers : [];
    st.form = {
      event,
      // The line-up: the team, then anybody added by name.
      people: [
        ...members.map((m) => { const d = inRace.find((x) => x.user_id === m.user_id); return { id: d && d.id, user_id: m.user_id, display_name: d ? d.display_name : m.name || 'Driver', on: event ? !!d : true }; }),
        ...inRace.filter((d) => !members.some((m) => m.user_id === d.user_id)).map((d) => ({ ...d, on: true })),
      ],
      typed: !!event, // the stint length was typed (or is already in use), so the sums leave it alone
    };
    st.msg = null;
    paintForm();
    render();
  }

  function paintForm() {
    const { event: e } = st.form;
    const basis = (e && e.basis) || {};
    const strategy = (e && e.strategy) || '';
    const f = (label, html, cls = '') => `<label class="field ${cls}"><span class="field__label">${label}</span>${html}</label>`;
    const input = (name, value, attrs = '') => `<input class="field__input" name="${name}" value="${esc(value ?? '')}" ${attrs} />`;
    const num = (name, value, attrs = '') => input(name, value, `type="number" ${attrs}`);
    const started = !!(e && e.actual_start_at_utc);
    paint(parts.form, `<form class="card pln-form" id="pln-setup" autocomplete="off" novalidate>
      <h2 class="card__title">${e ? 'Race details' : 'New race'}</h2>
      <div class="pln-form__grid">
        ${f('Track', input('track', trackName(e && e.track_id), 'list="pln-tracks" maxlength="80" placeholder="Pick or type"'), 'pln-wide')}
        <datalist id="pln-tracks">${LAYOUTS.map((l) => `<option value="${esc(l.name)}"></option>`).join('')}</datalist>
        ${f('Class', `<select class="field__input" name="class"><option value="">Other</option>${(FUEL ? FUEL.CAR_CLASSES : []).map((c) => `<option value="${c.id}" ${e && P.fuelClassOf(e.class) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`)}
        ${f('Name', input('name', e && e.name, 'maxlength="80" placeholder="Named after the track"'), 'pln-wide')}
        ${f('Start, your time', input('start', forInput(e ? Date.parse(e.start_at_utc) : nextSaturday()), `type="datetime-local" ${started ? 'disabled' : ''}`), 'pln-date')}
        ${f('Length in hours', num('hours', e ? +(e.length_min / 60).toFixed(2) : 6, 'min="0.5" max="48" step="0.5"'))}
      </div>
      <fieldset class="pln-people"><legend class="field__label">Drivers</legend><div id="pln-people"></div>
        <span class="pln-guest">${input('guest', '', 'maxlength="60" placeholder="Somebody else’s name" aria-label="Add a driver by name"')}${button('guest', 'Add')}</span>
      </fieldset>
      <div class="pln-form__grid pln-form__stint">
        ${f('Stint in minutes', num('stint', e && e.planned_stint_min, 'min="5" max="600" step="1"'))}
        <p class="pln-hint" id="pln-sum"></p>
      </div>
      <details class="pln-more-set"><summary>More</summary>
        <div class="pln-form__grid">
          ${f('Tank, litres or %', num('tank', basis.tank, 'min="1" step="any"'))}
          ${f('Used per lap', num('perLap', basis.perLap, 'min="0.1" step="any"'))}
          ${f('Lap time', input('lapSec', lapText(basis.lapSec), 'placeholder="3:55" inputmode="numeric"'))}
          ${f('Pit stop, seconds', num('pitSec', basis.pitSec, 'min="0" step="1"'))}
          ${f('Tyre change, seconds', num('tyreSec', basis.tyreSec, 'min="0" step="1"'))}
          ${f('New tyres', `<select class="field__input" name="strategy">${[['', 'Work it out'], ['singles', 'Every stint'], ['doubles', 'Every 2 stints'], ['triples', 'Every 3 stints'], ...(strategy === 'triples_doubles_ends' ? [['triples_doubles_ends', 'Every 3, ends 2']] : [])].map(([v, l]) => `<option value="${v}" ${v === strategy ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
          ${f('Tyres allowed', num('tyres', (e && e.tyre_allocation) || '', 'min="0" max="400" step="1" placeholder="No limit"'))}
          ${f('Longest in the car, hours', num('max', e ? +(e.max_continuous_min / 60).toFixed(2) : 3, 'min="0.5" max="24" step="0.25"'))}
          ${f('Drivers free every hour', num('need', e ? e.min_drivers_per_hour : 2, 'min="0" max="10" step="1"'))}
          ${f('Car number', input('car', e && e.car_number, 'maxlength="8"'))}
          ${f('Notes for the team', `<textarea class="field__input" name="notes" maxlength="1000" rows="2">${esc((e && e.notes) || '')}</textarea>`, 'pln-full')}
        </div>
      </details>
      <p class="pln-msg" data-kind="bad" id="pln-form-msg" role="alert"></p>
      <div class="pln-actions">
        <button type="submit" class="btn btn--accent btn--sm">${e ? 'Save' : 'Create the race'}</button>
        ${button('cancel', 'Cancel')}
        ${e ? `<button type="button" class="btn btn--danger btn--sm pln-delete" data-act="delete">Delete this race</button>` : ''}
      </div>
    </form>`);
    for (const p of ['now', 'hours', 'plan']) paint(parts[p], '');
    paintPeople();
    sumUp();
  }

  function paintPeople() {
    $('pln-people').innerHTML = st.form.people.map((p, i) =>
      `<button type="button" class="pln-person" data-act="person" data-i="${i}" aria-pressed="${p.on}">${p.on ? icon('check') : ''}${esc(p.display_name)}</button>`).join('');
  }

  const field = (name) => $('pln-setup').elements[name];
  const number = (name) => { const v = parseFloat(field(name).value); return Number.isFinite(v) ? v : null; };
  const basisNow = () => ({ tank: number('tank'), perLap: number('perLap'), lapSec: lapSec(field('lapSec').value), pitSec: number('pitSec'), tyreSec: number('tyreSec') });

  /** Track and class known: fill in the fuel numbers the Fuel tab has for them. */
  function guess() {
    const layout = layoutByName(field('track').value);
    const g = FUEL && STRATEGY && layout && field('class').value ? P.guessBasis(FUEL, STRATEGY, COEFFS, layout.id, field('class').value) : null;
    if (g) for (const k of BASIS) field(k).value = k === 'lapSec' ? lapText(g[k]) : g[k];
  }
  function sumUp() {
    const sum = P.stintLength(basisNow());
    if (sum && !st.form.typed) field('stint').value = sum.min;
    const min = number('stint');
    const hours = number('hours');
    $('pln-sum').textContent = [
      sum ? `${plural(sum.laps, 'lap')} on a tank plus the stop makes ${dur(sum.min)}.` : 'Pick a track and class to work this out, or type it.',
      min && hours ? `About ${plural(Math.ceil((hours * 60) / min), 'stint')}.` : '',
    ].join(' ');
    if (sum && st.form.typed && sum.min !== min) $('pln-sum').insertAdjacentHTML('beforeend', ` <button type="button" class="pln-textbtn" data-act="usesum">Use ${dur(sum.min)}</button>`);
  }

  root.addEventListener('input', (ev) => {
    if (!st.form || !ev.target.name) return;
    const { name } = ev.target;
    if (name === 'track' || name === 'class') guess();
    if (name === 'stint') st.form.typed = ev.target.value !== '';
    sumUp();
  });

  root.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (st.busy) return;
    const { event, people } = st.form;
    const fail = (text) => { $('pln-form-msg').textContent = text; };
    const start = Date.parse(field('start').value);
    const length = Math.round((number('hours') || 0) * 60);
    const stint = Math.round(number('stint') || 0);
    const typedTrack = field('track').value.trim();
    const layout = layoutByName(typedTrack);
    const drivers = people.filter((p) => p.on);
    if (!start) return fail('Set the start date and time.');
    if (length < 10 || length > 2880) return fail('The race can be up to 48 hours long.');
    if (stint < 5 || stint > 600) return fail('Give the stint a length between 5 and 600 minutes.');
    if (!drivers.length) return fail('Pick at least one driver.');
    const basis = basisNow();
    const next = {
      name: (field('name').value.trim() || `${typedTrack || 'Race'}, ${dur(length)}`).slice(0, 80),
      // Left as they were unless changed here: the phone knows a few this list does not.
      track_id: event && typedTrack === trackName(event.track_id) ? event.track_id : layout ? P.TRACK_KEYS[layout.id] : typedTrack || null,
      class: event && field('class').value === (P.fuelClassOf(event.class) || '') ? event.class : P.CLASS_KEYS[field('class').value] || null,
      car_number: field('car').value.trim() || null,
      start_at_utc: new Date(start).toISOString(),
      length_min: length,
      planned_stint_min: stint,
      tyre_allocation: Math.max(0, Math.round(number('tyres') || 0)),
      min_drivers_per_hour: Math.max(0, Math.round(number('need') ?? 2)),
      max_continuous_min: Math.max(5, Math.round((number('max') || 3) * 60)),
      strategy: field('strategy').value || null,
      basis: BASIS.some((k) => basis[k] !== null) ? basis : null,
      notes: field('notes').value.trim() || null,
    };
    fail('');
    if (!event) {
      void act(() => api.call('createEvent', st.team.id, next, drivers.map(({ user_id, display_name }) => ({ user_id, display_name }))), async (res) => {
        st.form = null;
        pickRace(res.id);
        await readEvents();
      });
      return;
    }
    const same = (k) => {
      if (k === 'start_at_utc') return Date.parse(event[k]) === start;
      if (k === 'basis') return BASIS.every((x) => ((event.basis || {})[x] ?? null) === basis[x]);
      return (event[k] ?? null) === (next[k] ?? null);
    };
    const change = Object.fromEntries(Object.entries(next).filter(([k]) => !same(k)));
    const { b } = st;
    const lineup = {
      add: drivers.filter((p) => !p.id).map(({ user_id, display_name }) => ({ user_id, display_name })),
      remove: b.drivers.filter((d) => !drivers.some((p) => p.id === d.id)).map((d) => d.id),
      sort: Math.max(0, ...b.drivers.map((d) => d.sort)),
    };
    // Before the start a new length or stint length also moves the stints.
    const resize = b.stints.length && !P.computeRace(b, Date.now()).started && (change.length_min || change.planned_stint_min);
    void act(async () => {
      const res = await api.call('updateEvent', event, change, lineup);
      if (!res.ok || !resize) return res;
      const fresh = await api.call('load', event.id);
      return fresh.ok ? writeRows(fresh.bundle, P.resizePlan(fresh.bundle)) : fresh;
    }, async () => { st.form = null; await readEvents(); });
  });

  /* ---- Doing things ---- */

  const NOT_ERRORS = ['stale', 'too_soon', 'nothing_changed', 'no_drivers'];
  /** One change at a time. The result is on screen before the buttons come back. */
  async function act(run, done, okText) {
    if (st.busy) return;
    st.busy = true;
    st.msg = null;
    render();
    let res;
    try {
      res = await run();
    } catch {
      res = { ok: false, error: 'That did not work. Try again.' };
    }
    if (res.ok && done) await done(res);
    if (res.ok) st.msg = okText ? { kind: 'ok', text: typeof okText === 'function' ? okText(res) : okText } : null;
    else if (st.form) $('pln-form-msg').textContent = res.error;
    else st.msg = { kind: NOT_ERRORS.includes(res.reason) ? 'warn' : 'bad', text: res.error };
    await readRace();
    st.busy = false;
    render();
  }
  const planCall = (...args) => () => api.call(...args);

  /** Save a whole plan: rows that lost their place are removed. */
  function writeRows(b, rows) {
    const kept = new Set(rows.map((r) => r.id));
    return api.call('savePlan', b.event.id, b.stints, rows, b.stints.filter((s) => !kept.has(s.id)).map((s) => s.id));
  }

  const actions = {
    retry: () => { st.problem = null; void openTeam(); },
    new: () => openForm(null),
    edit: () => openForm(st.b.event),
    cancel: () => { st.form = null; render(); },
    guest: () => {
      const box = field('guest');
      const name = box.value.trim();
      if (name) st.form.people.push({ user_id: null, display_name: name, on: true });
      box.value = '';
      box.focus();
      paintPeople();
    },
    person: (btn) => { const i = Number(btn.dataset.i); st.form.people[i].on = !st.form.people[i].on; paintPeople(); root.querySelector(`.pln-person[data-i="${i}"]`).focus(); },
    usesum: () => { st.form.typed = false; sumUp(); },
    delete: async () => {
      const { event } = st.form;
      if (!(await window.apexConfirm({ title: 'Delete this race?', message: `${event.name}, its hours and its plan go for the whole team.`, okLabel: 'Delete' }))) return;
      void act(planCall('deleteEvent', event.id), async () => { st.form = null; st.b = null; await readEvents(); });
    },
    fold: (btn) => { st.hoursOpen = btn.getAttribute('aria-expanded') !== 'true'; render(); },
    alldone: () => { st.allDone = true; render(); },
    ask: () => act(planCall('askHours', st.b.event.id), null, (r) => (r.told ? `Asked ${plural(r.told, 'driver')} for their hours.` : 'Everybody with a phone has already answered.')),
    send: () => act(planCall('send', st.b.event.id), null, (r) => (r.told ? `Sent. ${plural(r.told, 'driver')} told about their stints.` : 'Sent.')),
    fill: async () => {
      const { b } = st;
      if (b.stints.some((s) => s.driver_id) && !(await window.apexConfirm({ title: 'Fill the plan in again?', message: 'This replaces the drivers and tyres you have picked.', okLabel: 'Fill it in' }))) return;
      const draft = P.generateDraft(b, b.event.strategy || P.usualStrategy(b.event));
      const old = [...b.stints].sort((x, y) => x.seq - y.seq);
      void act(() => writeRows(b, draft.map((r, i) => ({ ...r, id: old[i] && old[i].id }))));
    },
    fix: () => {
      const { b } = st;
      const race = P.computeRace(b, Date.now());
      const fix = P.fixClashes(b, race);
      const rows = P.applyChanges(b, fix.changes).stints.filter((s) => fix.changes.some((c) => c.stintId === s.id));
      if (!rows.length) { st.msg = { kind: 'warn', text: 'Nobody else is free for those stints. Ask for more hours, or pick somebody yourself.' }; render(); return; }
      void act(planCall('savePlan', b.event.id, b.stints, rows), null,
        `${plural(rows.length, 'stint')} changed hands.${fix.left ? ` ${plural(fix.left, 'problem')} left that nobody is free for.` : ''}`);
    },
    add: () => {
      const { b } = st;
      const last = [...b.stints].sort((x, y) => x.seq - y.seq).at(-1);
      void act(planCall('savePlan', b.event.id, b.stints, [{ seq: last.seq + 1, driver_id: null, planned_min: b.event.planned_stint_min, planned_tyre_set: (last.planned_tyre_set || 0) + 1 }]));
    },
    driver: (btn) => {
      const { stint } = P.computeRace(st.b, Date.now()).rows[Number(btn.dataset.row)];
      if (btn.dataset.driver !== stint.driver_id) void act(planCall('setDriver', stint, btn.dataset.driver));
    },
    tyre: (btn) => {
      const { b } = st;
      void act(planCall('savePlan', b.event.id, b.stints, P.setTyres(b, Number(btn.dataset.row), btn.dataset.new !== 'true')));
    },
    start: () => act(planCall('startRace', st.b.event, P.computeRace(st.b, Date.now()).rows[0].stint)),
    end: () => {
      const race = P.computeRace(st.b, Date.now());
      const cur = race.rows[race.current];
      const next = race.next === null || race.rows[race.next].beyondFinish ? null : race.rows[race.next].stint;
      void act(planCall('endStint', st.b.event, cur.stint, next, cur.pitCall === 'fuel_tyres' ? 'new4' : 'none'));
    },
    undo: () => { const s = P.lastStop(st.b); if (s) void act(planCall('undoStop', st.b.event, s.ended, s.next)); },
  };

  const picks = {
    team: (v) => { if (v) void window.apex.teamSetActive(v); },
    race: (v) => { pickRace(v); render(); void readRace().then(render); },
    stoptyres: (v) => { const s = P.lastStop(st.b); if (s && v) void act(planCall('setStopTyres', s.ended, v)); },
    link: async (v, box) => {
      const res = await api.link(st.b.event.id, box.checked);
      st.msg = res.ok ? null : { kind: 'bad', text: res.error };
      await readLink();
      painted.delete(parts.now); // the switch moved by itself; put it where the answer says
      render();
    },
  };

  wrap.addEventListener('click', (ev) => {
    const view = ev.target.closest('[data-teamview]');
    if (view) { remember(VIEW_KEY, view.dataset.teamview); viewChanged(); return; }
    const btn = ev.target.closest('[data-act]');
    if (btn && actions[btn.dataset.act]) actions[btn.dataset.act](btn);
  });
  wrap.addEventListener('change', (ev) => {
    const pick = picks[ev.target.dataset.pick];
    if (pick) pick(ev.target.value, ev.target);
  });
  root.addEventListener('keydown', (ev) => {
    // Enter in the guest box adds the guest; it must not save the form.
    if (ev.key === 'Enter' && ev.target.name === 'guest') { ev.preventDefault(); actions.guest(); }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.dataset.hour !== undefined) { ev.preventDefault(); brush(ev.target); void saveHours(); }
  });

  /* Hours: press sets one, dragging along a row carries the same answer on. */
  let stroke = null;
  function brush(el) {
    const { hour, driver } = el.dataset;
    if (!stroke) stroke = { driver, value: P.nextAvail(el.dataset.v || null), cells: new Map() };
    if (stroke.driver !== driver || stroke.cells.has(hour)) return;
    stroke.cells.set(hour, { driver_id: driver, hour_index: Number(hour), value: stroke.value, was: el.dataset.v || null });
    el.dataset.v = stroke.value;
    el.textContent = AVAIL[stroke.value][1];
  }
  async function saveHours() {
    const s = stroke;
    stroke = null;
    if (!s) return;
    const cells = [...s.cells.values()];
    // Shown at once; the read that follows is the truth either way.
    st.b.availability = [...st.b.availability.filter((a) => !(a.driver_id === s.driver && s.cells.has(String(a.hour_index)))), ...cells];
    st.hoursOpen = true;
    await act(planCall('setHours', st.b.event.id, cells));
  }
  root.addEventListener('pointerdown', (ev) => {
    const el = ev.target.closest('button[data-hour]');
    if (el && ev.button === 0 && !st.busy) brush(el);
  });
  root.addEventListener('pointerover', (ev) => {
    const el = stroke && ev.target.closest('button[data-hour]');
    if (el) brush(el);
  });
  document.addEventListener('pointerup', () => { if (stroke) void saveHours(); });

  /* ---- Reading ---- */

  function pickRace(id) {
    if (st.b && st.b.event.id !== id) st.b = null;
    st.eventId = id;
    st.allDone = false;
    st.hoursOpen = null;
    remember(EVENT_KEY, id);
  }

  /** The race on show: the one picked, unless another is running. */
  function chooseRace() {
    const best = P.pickEvent(st.events, Date.now());
    const picked = st.events.find((e) => e.id === st.eventId);
    const id = (best && best.status === 'live' && !(picked && picked.status === 'live') ? best : picked || best || {}).id || '';
    if (id !== st.eventId) pickRace(id);
  }

  let opening = 0;
  async function openTeam() {
    const apexId = st.cloud && st.cloud.signedIn ? st.cloud.activeTeamId : null;
    if (!apexId || (st.team && st.team.apexId === apexId)) return render();
    const mine = ++opening;
    Object.assign(st, { team: null, events: [], b: null, form: null });
    render();
    const res = await api.call('open', apexId);
    if (mine !== opening) return;
    if (!res.ok) { st.problem = res; render(); return; }
    st.problem = null;
    st.team = { apexId, id: res.teamId, role: res.role };
    st.events = res.events;
    eventsAt = Date.now();
    chooseRace();
    await readRace();
    render();
  }

  let eventsAt = 0;
  async function readEvents() {
    const res = await api.call('events', st.team.id);
    if (!res.ok) return;
    eventsAt = Date.now();
    st.events = res.events;
    chooseRace();
  }

  let reading = 0;
  async function readRace() {
    const id = st.eventId;
    const mine = ++reading;
    if (!st.team || !id) { st.b = null; return; }
    const res = await api.call('load', id);
    if (mine !== reading) return; // a later read, or another race, has taken over
    if (res.ok) { st.b = res.bundle; st.stale = false; await readLink(); }
    else if (res.reason === 'not_found') { st.b = null; await readEvents(); }
    else st.stale = true;
  }

  /** The part that logs stops by itself is optional: without it there is no switch. */
  async function readLink() {
    st.link = null;
    if (!api.linkState || !st.b || st.b.event.status === 'finished') return;
    try {
      const l = await api.linkState(st.b.event.id);
      if (l && l.ok !== false && l.available !== false) st.link = l;
    } catch { /* not in this build */ }
  }

  let timer = null;
  async function tick() {
    timer = null;
    // Never repaint under a drag or a change on its way.
    if (!st.busy && !stroke && !document.hidden && st.team && !st.problem) {
      if (Date.now() - eventsAt > EVENTS_MS) await readEvents();
      if (!st.form && !st.busy && !stroke) { await readRace(); if (!stroke) render(); }
    } else if (st.problem && st.problem.reason !== 'off' && !document.hidden) {
      await openTeam();
    }
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    timer = onShow() ? setTimeout(tick, st.b && st.b.event.status === 'live' ? LIVE_MS : IDLE_MS) : null;
  }

  function viewChanged() {
    render();
    window.apexTeam.setPlan(planOpen());
    if (onShow()) void openTeam().then(schedule);
    schedule();
  }

  function setCloud(state) {
    const was = st.cloud;
    st.cloud = state;
    if (!onShow()) return;
    if (!was || was.activeTeamId !== state.activeTeamId || was.signedIn !== state.signedIn) { st.problem = null; void openTeam(); }
    else render();
  }
  window.apex.onTeamCloud(setCloud);
  window.apex.teamCloudState().then((s) => { if (!st.cloud && s) setCloud(s); }).catch(() => { /* the push brings it */ });

  const followsBeta = (u) => !!u && (u.channel === 'beta' || !!u.runningIsBeta);
  function setBeta(u) {
    if (st.beta === followsBeta(u)) return;
    st.beta = followsBeta(u);
    viewChanged();
  }
  window.apex.onUpdate(setBeta);
  window.apex.getUpdateState().then(setBeta).catch(() => { /* stays off */ });

  /** team-panel.js passes on the tab's own shown and hidden. */
  window.apexPlanner = {
    shown() { st.tabOpen = true; viewChanged(); },
    hidden() { st.tabOpen = false; schedule(); },
  };
  st.tabOpen = root.closest('.view').getAttribute('data-active') === 'true';
  viewChanged();
})();
