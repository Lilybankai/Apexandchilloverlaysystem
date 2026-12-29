/**
 * feature-catalog.js — every part of the app that reports whether it is used.
 * -----------------------------------------------------------------------------
 * One list, two readers:
 *
 *   * the PANEL calls `slug()` helpers as it runs, so a tab arrival or a button
 *     press lands in the local usage store (electron/featureUsage.js) under a
 *     stable name;
 *   * the ADMIN pane reads the whole list, so a feature that NOBODY has touched
 *     still gets a row — reading zero. That is the entire point of the exercise:
 *     an analytics screen built only from what arrived can never show you the
 *     thing nobody found, which is exactly the thing worth fixing.
 *
 * ## Slug shape
 * `<kind>:<name>`, lower case, stable forever.
 *
 *   tab:review               — the Review tab was opened.
 *   action:review.lap        — a lap was opened inside it.
 *
 * The prefix is what the cloud groups on (`feature like 'tab:%'`) and what the
 * admin pane splits its two tables by, so it is a contract, not decoration.
 *
 * ## Renaming
 * Don't. A slug is the join key between a build shipped today and a chart read
 * in a year; rename one and the history silently splits into two half-features
 * that both look like they are dying. Change the LABEL freely — that is only
 * ever display — and retire a slug by setting `retired: true` so the admin pane
 * can stop nagging about a zero that is expected.
 *
 * Loaded as a classic script by the panel (window.APEX_FEATURE_CATALOG) and
 * require()d by scripts/test-usage.js — keep it dependency-free and
 * side-effect-free, the same contract setup-groups.js keeps.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_FEATURE_CATALOG = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  /**
   * The panel's tabs, in rail order. `id` matches `data-tab` in index.html and
   * the argument showView() is called with — that is what makes the tab router
   * a single instrumentation point instead of thirteen.
   *
   * `gated` marks a tab that is not visible to everyone (Fuel and iRacing's
   * board are behind the beta channel, Admin behind is_admin). Their adoption is measured against
   * a different population, so the admin pane says so rather than quietly
   * reporting 4% for something 96% of drivers cannot see.
   */
  const TABS = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'engineer', label: 'Race Engineer' },
    { id: 'setups', label: 'Setups' },
    // Training and Practice: beta-gated until stable 1.3.27.
    // Peripherals: on stable in 1.3.27 only, beta-gated again from 1.3.28.
    // (The Wheel force-feedback tab was removed in 1.3.33.)
    { id: 'peripherals', label: 'Peripherals (lights, shakers, pedals, wheel screens)', gated: 'beta' },
    // The Dash tab (2026-12-27) moved into Peripherals as Wheel screens on
    // 2026-12-29 (action:peripherals.screens); its history keeps this id.
    { id: 'dash', label: 'Dash (retired: now Peripherals, Wheel screens)', retired: true },
    { id: 'fuel', label: 'Fuel & Strategy', gated: 'beta' },
    { id: 'training', label: 'Training (Ghost HUD)' },
    { id: 'team', label: 'Team' },
    { id: 'review', label: 'Review (Analyse)' },
    { id: 'practice', label: 'Practice review' },
    // iRacing's ratings history (2026-12-28): iRacing mode only, so beta only
    // like the rest of iRacing.
    { id: 'stats', label: 'Stats (iRacing)', gated: 'beta' },
    // Folded into Review on 2026-10-19: no tab to visit any more, and its
    // history stays under its own id.
    { id: 'racelog', label: 'Race log (retired)', retired: true },
    { id: 'overlays', label: 'Overlays' },
    { id: 'vr', label: 'VR headset' },
    { id: 'streamers', label: 'Streamers' },
    { id: 'leaderboard', label: 'Leaderboard' },
    // iRacing's boards: the same board, its own tab (shown in iRacing mode).
    // iRacing is beta only since stable 1.3.27, so is its board.
    { id: 'iracingboard', label: 'Leaderboard (iRacing)', gated: 'beta' },
    // RaceRoom's boards (0051): the same board, its own tab (RaceRoom mode).
    { id: 'r3eboard', label: 'Leaderboard (RaceRoom)' },
    { id: 'schedule', label: 'Schedule' },
    { id: 'suggestions', label: 'Suggestions' },
    { id: 'settings', label: 'Settings' },
    { id: 'admin', label: 'Admin', gated: 'admin' },
  ];

  /**
   * The things a driver DOES, as opposed to the tabs they visit. A tab count
   * alone flatters everything — arriving on Setups says nothing about whether
   * anyone ever published one — so each tab that has a real job carries one or
   * two actions that mean the job was actually done.
   *
   * Deliberately short. Every slug here is a line of wiring somewhere in the
   * panel that has to stay correct, and forty half-maintained counters are
   * worth less than a dozen that are trusted.
   */
  const ACTIONS = [
    // Review — "the analyze feature".
    { slug: 'action:review.session', tab: 'review', label: 'Opened a session' },
    { slug: 'action:review.lap', tab: 'review', label: 'Opened a lap' },
    { slug: 'action:review.compare', tab: 'review', label: 'Compared against another lap' },
    // The driving coach (2026-10-29): Review's Coach sub-tab and Show me.
    // Beta-gated until stable 1.3.27; every channel since.
    { slug: 'action:review.coach', tab: 'review', label: 'Read the lap coach' },
    { slug: 'action:review.showme', tab: 'review', label: 'Stepped through Show me' },

    // The Practice tab: a debrief read, and a lap studied against the target.
    { slug: 'action:practice.debrief', tab: 'practice', label: 'Opened a practice debrief' },
    { slug: 'action:practice.lap', tab: 'practice', label: 'Studied a practice lap' },

    // The race log: a tab of a race inside Review again since 2026-10-19 (its
    // own rail tab from 2026-09-30). The slugs never changed — a slug is never
    // renamed, see the top of this file — only the tab they belong to.
    { slug: 'action:review.racelog', tab: 'review', label: 'Opened a race log' },
    { slug: 'action:review.replay', tab: 'review', label: 'Jumped into a race replay' },

    // Setups.
    { slug: 'action:setup.edit', tab: 'setups', label: 'Edited a setup in the garage' },
    { slug: 'action:setup.browse', tab: 'setups', label: 'Browsed shared setups' },
    { slug: 'action:setup.download', tab: 'setups', label: 'Installed a shared setup' },
    { slug: 'action:setup.publish', tab: 'setups', label: 'Published a setup' },

    // Overlays.
    { slug: 'action:overlay.toggle', tab: 'overlays', label: 'Switched an overlay on or off' },
    { slug: 'action:overlay.copy', tab: 'overlays', label: 'Copied an OBS link' },
    { slug: 'action:overlay.ingame', tab: 'overlays', label: 'Turned the in-game layer on' },
    { slug: 'action:overlay.layout', tab: 'overlays', label: 'Laid out the in-game layer' },
    { slug: 'action:overlay.refresh', tab: 'overlays', label: 'Refreshed a frozen in-game layer' },
    { slug: 'action:overlay.vr', tab: 'vr', label: 'Turned the VR headset panel on' },
    { slug: 'action:vr.mfd', tab: 'vr', label: 'Summoned the MFD in the headset' },
    { slug: 'action:peripherals.on', tab: 'peripherals', label: 'Switched wheel lights on' },
    { slug: 'action:peripherals.edit', tab: 'peripherals', label: 'Edited the wheel light profile' },
    { slug: 'action:peripherals.preview', tab: 'peripherals', label: 'Previewed lights on the wheel' },
    { slug: 'action:peripherals.find', tab: 'peripherals', label: 'Looked for SimHub light bars' },
    { slug: 'action:peripherals.shakers', tab: 'peripherals', label: 'Opened the bass shakers page' },
    { slug: 'action:peripherals.shakers-on', tab: 'peripherals', label: 'Switched bass shakers on' },
    { slug: 'action:peripherals.feel', tab: 'peripherals', label: 'Tried a shaker or pedal effect (Feel it)' },
    { slug: 'action:peripherals.pedals', tab: 'peripherals', label: 'Opened the pedal haptics page' },
    { slug: 'action:peripherals.pedals-on', tab: 'peripherals', label: 'Switched pedal haptics on' },
    { slug: 'action:peripherals.screens', tab: 'peripherals', label: 'Opened Wheel screens (the dash page)' },
    { slug: 'action:dash.on', tab: 'peripherals', label: 'Switched the dash on' },

    // Race engineer.
    { slug: 'action:engineer.ask', tab: 'engineer', label: 'Asked the engineer a question' },
    { slug: 'action:engineer.voice', tab: 'engineer', label: 'Changed the engineer voice' },
    { slug: 'action:engineer.mic', tab: 'engineer', label: 'Picked the engineer microphone' },
    { slug: 'action:engineer.mic-test', tab: 'engineer', label: 'Tested the engineer microphone' },
    { slug: 'action:engineer.catch-pace', tab: 'engineer', label: 'Changed the catch-pace calls' },
    { slug: 'action:engineer.traffic-forecast', tab: 'engineer', label: 'Changed the traffic forecast switches' },

    // How each push-to-talk press ENDED (electron/engineer.js
    // ENGINEER_OUTCOMES — test:engineer-queue holds the two lists together).
    // Counted by main, not the panel, and diagnostic rather than adoption:
    // `outcome: true` keeps a zero here (no one hit the budget) off the admin
    // pane's "nobody performed" shortlist, where it would read as a problem.
    { slug: 'action:engineer.outcome.tier1', tab: 'engineer', outcome: true, label: 'Engineer: answered from the phrase list' },
    { slug: 'action:engineer.outcome.position', tab: 'engineer', outcome: true, label: 'Engineer: answered a position question' },
    { slug: 'action:engineer.outcome.noise', tab: 'engineer', outcome: true, label: 'Engineer: heard noise, said "Say again?"' },
    { slug: 'action:engineer.outcome.none', tab: 'engineer', outcome: true, label: 'Engineer: heard nothing, said "Say again?"' },
    { slug: 'action:engineer.outcome.cloud-ok', tab: 'engineer', outcome: true, label: 'Engineer: pit wall (AI) answered' },
    { slug: 'action:engineer.outcome.cloud-sayagain', tab: 'engineer', outcome: true, label: 'Engineer: pit wall (AI) said "Say again?"' },
    { slug: 'action:engineer.outcome.cloud-fail', tab: 'engineer', outcome: true, label: 'Engineer: pit wall (AI) failed to answer' },
    { slug: 'action:engineer.outcome.signed-out', tab: 'engineer', outcome: true, label: 'Engineer: free-form asked while signed out' },
    { slug: 'action:engineer.outcome.not-entitled', tab: 'engineer', outcome: true, label: 'Engineer: free-form refused, no subscription' },
    { slug: 'action:engineer.outcome.budget', tab: 'engineer', outcome: true, label: 'Engineer: free-form allotment used up' },
    { slug: 'action:engineer.outcome.no-telemetry', tab: 'engineer', outcome: true, label: 'Engineer: free-form asked with no telemetry' },
    { slug: 'action:engineer.outcome.not-ready', tab: 'engineer', outcome: true, label: 'Engineer: pressed while engineer/mic was down' },
    { slug: 'action:engineer.outcome.no-mic', tab: 'engineer', outcome: true, label: 'Engineer: pressed, but no microphone would open' },
    { slug: 'action:engineer.outcome.rejected', tab: 'engineer', outcome: true, label: 'Engineer: speech off the phrase list (rejected)' },
    { slug: 'action:engineer.outcome.rejected-transcribed', tab: 'engineer', outcome: true, label: 'Engineer: rejected speech rescued by whisper' },
    { slug: 'action:engineer.outcome.no-dictation', tab: 'engineer', outcome: true, label: 'Engineer: PC has no Windows dictation (per session)' },

    // Fuel & strategy.
    { slug: 'action:fuel.plan', tab: 'fuel', label: 'Built a stint plan' },

    // Team.
    { slug: 'action:team.board', tab: 'team', label: 'Rearranged the widget board' },
    { slug: 'action:team.relay', tab: 'team', label: 'Published to the web pit wall' },

    // Leaderboard.
    { slug: 'action:board.filter', tab: 'leaderboard', label: 'Filtered the board' },
    { slug: 'action:board.compare', tab: 'leaderboard', label: "Opened someone else's lap" },
    { slug: 'action:irboard.filter', tab: 'iracingboard', gated: 'beta', label: 'Filtered the iRacing board' },
    { slug: 'action:irboard.compare', tab: 'iracingboard', gated: 'beta', label: "Opened someone else's iRacing lap" },
    { slug: 'action:r3eboard.filter', tab: 'r3eboard', label: 'Filtered the RaceRoom board' },
    { slug: 'action:r3eboard.compare', tab: 'r3eboard', label: "Opened someone else's RaceRoom lap" },

    // Streamers.
    { slug: 'action:stream.bot', tab: 'streamers', label: 'Turned the chat bot on' },
    { slug: 'action:stream.link', tab: 'streamers', label: 'Linked a Twitch/YouTube account' },

    // Schedule.
    { slug: 'action:schedule.signup', tab: 'schedule', label: 'Opened a race signup' },
    { slug: 'action:schedule.dailies', tab: 'schedule', label: "Read the game's race calendar" },
    { slug: 'action:schedule.remind', tab: 'schedule', label: 'Set a race reminder' },

    // App-wide — not owned by any one tab.
    { slug: 'action:app.guide', tab: null, label: 'Opened a guide or tour' },
    { slug: 'action:app.update', tab: null, label: 'Installed an update' },
    { slug: 'action:app.feedback', tab: null, label: 'Filed a suggestion' },
    // The phone companion (companion-cloud.js). Counted by main.
    { slug: 'action:companion.pit-call', tab: null, label: 'Answered a pit call from a phone' },
    { slug: 'action:companion.command', tab: null, label: 'Installed a setup or switched overlays from a phone' },
  ];

  /** `tab:<id>` for every tab, in one place so nothing spells it by hand. */
  function tabSlug(id) {
    return `tab:${String(id || '').toLowerCase()}`;
  }

  /**
   * Display name for a slug, whether or not it is in the catalog. An unknown
   * slug — one from a newer build than the panel reading it — renders as its
   * own name rather than disappearing.
   */
  function labelFor(slug) {
    const s = String(slug || '');
    const tab = TABS.find((t) => tabSlug(t.id) === s);
    if (tab) return tab.label;
    const action = ACTIONS.find((a) => a.slug === s);
    if (action) return action.label;
    return s.replace(/^(tab|action):/, '');
  }

  /** Which tab a slug belongs to, or null for the app-wide ones. */
  function tabFor(slug) {
    const s = String(slug || '');
    const tab = TABS.find((t) => tabSlug(t.id) === s);
    if (tab) return tab.id;
    const action = ACTIONS.find((a) => a.slug === s);
    return action ? action.tab : null;
  }

  /** Every slug the app knows how to report, tabs first. */
  function allSlugs() {
    return [...TABS.map((t) => tabSlug(t.id)), ...ACTIONS.map((a) => a.slug)];
  }

  /**
   * Report one use. THE call site for every panel file — one line, no imports,
   * and it cannot throw.
   *
   *     APEX_FEATURE_CATALOG.note('action:review.lap');
   *
   * Silent when there is no bridge: this file is also loaded by the screenshot
   * harness and by node (the test), and in neither is there a main process to
   * count anything. A counter that is load-bearing is a bug, so the guard is
   * the whole implementation.
   *
   * @param {string} slug
   * @param {object} [opts] `{ uses = 1, seconds = 0 }`
   */
  function note(slug, opts) {
    try {
      const bridge = typeof window !== 'undefined' ? window.apex : null;
      if (bridge && bridge.usage && typeof bridge.usage.feature === 'function') {
        bridge.usage.feature(slug, opts);
      }
    } catch {
      /* never load-bearing */
    }
  }

  return { TABS, ACTIONS, tabSlug, labelFor, tabFor, allSlugs, note };
});
