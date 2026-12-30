/**
 * electron/main.js — Apex AIO System desktop app (main process).
 * -----------------------------------------------------------------------------
 * Wraps the existing lightweight telemetry server in a small desktop window so
 * league members don't need a terminal. The Electron main process:
 *
 *   1. Runs the compiled telemetry server (dist/server) IN-PROCESS — same code
 *      as `npm start`, just started from here with settings from the UI.
 *   2. Persists the operator's choices (port, rate, demo mode, which overlays
 *      they use) to userData/config.json so it remembers between launches.
 *   3. Opens a control-panel window (the renderer) and exposes a small, safe
 *      IPC API to it via preload.js.
 *   4. Watches its own WebSocket feed so the panel can show LIVE / DEMO / NO DATA.
 *
 * The overlays themselves are unchanged: they are still served over HTTP and
 * added to OBS as Browser Sources. This app just makes running the server and
 * copying the overlay URLs painless.
 */

'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  shell,
  clipboard,
  screen,
  globalShortcut,
  dialog,
  Notification,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const WebSocket = require('ws');
const { autoUpdater } = require('electron-updater');
const authService = require('./auth');
const billingService = require('./billing');
const startup = require('./startup');
const titleBar = require('./titleBar');
const changelog = require('./changelog');
const updateChannel = require('./updateChannel');
const updateCache = require('./updateCache');
const lapUpload = require('./lapUpload');
const trainingReference = require('./trainingReference');
const usageReporter = require('./usageReporter');
const problemReport = require('./problemReport');
const featureUsage = require('./featureUsage');
const chatLink = require('./chatLink');
const streamBot = require('./streamBot');
const simgrid = require('./simgrid');
const lmuDailies = require('./lmu-dailies');
const lmuTrackmaps = require('./lmu-trackmaps');
const racelogOutlines = require('./racelog-outlines');
const scheduleCloud = require('./schedule-cloud');
// Partner skins (overlay/js/skin.js): which ones this account may use, cached.
const partnerSkins = require('./partner-skins');
const scheduleCore = require('./control-panel/schedule-core.js');
const raceReminders = require('./race-reminders');
const { overlayGeometryFrom, centredLayoutEntry } = require('./overlay-geometry');
const stallWatch = require('./stall-watch');
// Before anything schedules a timer. The census can only name callbacks that
// were scheduled through the patched functions, so a poller started during a
// require above this line would be exactly the invisible work it exists to
// find. Nothing here starts one — they all wait for app-ready — but the
// ordering is the guarantee, so it stays at the top rather than in whenReady.
stallWatch.installCensus();
const { createLayerWatch, createLayerDiagnosis } = require('./layer-watch');
const { createEdgeBar } = require('./edge-bar');
const { createRepeatGuard, keyStateReader } = require('./hotkey-repeat');
const { createForegroundMemo } = require('./foreground');
const { createTrainingGate, sessionOfFrame, coachSessionOfFrame } = require('./trainingGate');
const { createPracticeWatch } = require('./practiceSession');
const { createTrainingLayer, layerOfSender } = require('./trainingLayer');
const { migrateTrainingSettings } = require('./trainingSettings');
const simProfiles = require('./sim-profiles');
// The headset panel. Requiring it is free — no koffi, no worker, no window —
// until the driver switches VR on (see electron/vr/index.js).
const { VrOverlay } = require('./vr');
const { normalizeVr, mergeVr, vrForSim } = require('./vr/placement');
const { watchingAnotherCar, scoresReferencePace, engineerSim } = require('./sim-gates');
// The sims list and display names, shared with the panel (window.APEX_SIMS).
const SIM_FACTS = require('./control-panel/sims.js');
// The Peripherals tab (beta): wheel RPM lights driven live by Apex, with Pit
// House closed. Hardware + the 30 Hz light loop live in a worker thread.
const peripherals = require('./peripherals/service');
// Bass shakers: a hidden synth window plays effects on the sound card the
// driver picked. Settings + window lifecycle in shakerService.js.
const shakerEngine = require('./peripherals/shakerEngine');
// Pedal haptics: the same service and synth, with the pedals' own effects.
const pedalEngine = require('./peripherals/pedalEngine');
const { createShakerService } = require('./peripherals/shakerService');
const { normalizeSettings: normalizeDash, createDashService } = require('./dash/service');
const { createHardwareDash } = require('./dash/hardwareDash');
const { createAdminStatus } = require('./adminStatus');
/**
 * Never let Windows' occlusion tracking decide the in-game layer is hidden.
 *
 * Chromium asks Windows which of its windows are covered and stops producing
 * frames for those. The in-game layer is a transparent, click-through,
 * always-on-top window spanning the whole desktop over a fullscreen game —
 * the shape that calculation is least sure about — and a layer it wrongly
 * calls covered stops painting while its socket, its page and main all stay
 * perfectly healthy: a frozen overlay with nothing anywhere to say why, until
 * the window is rebuilt. Not yet proven to be the 22 Sep freeze — it is one of
 * the three things a rebuild cures (see electron/layer-watch.js), and the only
 * one that can simply be switched off. The cost is that a window which really
 * is covered keeps compositing; nothing in this app paints when it has nothing
 * new to show. Must run before app-ready.
 */
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
const {
  DEFAULT_ENGINEER_SETTINGS,
  sanitizeEngineer,
} = require('./engineer-settings');

/* -------------------------------------------------------------------------- */
/*  Overlay catalog — every widget, each addable to OBS as its own source.    */
/* -------------------------------------------------------------------------- */

/**
 * The order here is the order shown in the control panel. `id` matches the
 * ?w=<id> value understood by overlay/widget.html and the widget's
 * data-widget attribute.
 *
 * `category` and `tagline` are the Overlays gallery's (control-panel/
 * overlay-gallery.js): the filter chip a widget sits under (race, car,
 * timing, pit or flags) and the one plain line under its picture.
 * `description` stays the longer wording for the detail page and the
 * Streamers / Training cards.
 */
const OVERLAY_CATALOG = [
  {
    id: 'standings',
    category: 'race',
    tagline: 'The whole field in order, with gaps and who is in the pits',
    label: 'Standings',
    description: 'Full field, gaps, pit status',
    // The tower fills whatever width the Browser Source is given (single.css),
    // the way the side handle sets its width in game, and every pixel past the
    // fixed numeric columns lands on the driver names. So the width here is a
    // starting point, not a limit: 560 is the in-game default (see defaultsFor
    // in overlay/js/ingame.js), which fits "#23 M.Haskins" beside the class
    // tag, brand badge and rating pair, plus the page's 12px of chrome. The
    // height clears the tower at its 700px body cap with the header and the
    // sponsor strip under it — OBS's 800 x 600 default is wide enough but cuts
    // a full field off at about the twentieth car.
    obs: {
      w: 580,
      h: 800,
      note:
        'Set this Browser Source to 580 × 800 in OBS. The tower fills the width you give it and ' +
        'the extra room goes to the driver names, so make the source wider for long names; a ' +
        "source shorter than a full field crops the bottom of the tower. OBS's own default " +
        '(800 × 600) is wide enough but not tall enough for a full grid.',
    },
  },
  {
    id: 'relative',
    category: 'race',
    tagline: 'The cars around you on track and the gap to each one',
    label: 'Relative / Timing',
    description: 'Nearest cars, live delta',
  },
  {
    id: 'delta',
    category: 'timing',
    tagline: 'Up or down on your best lap, right now',
    label: 'Delta',
    description: 'Live gap to your best lap — or, in iRacing, to the session best, your optimal or your last lap',
    // Which lap the bar measures against (2026-12-07). iRacing publishes a live
    // delta to five references (irDeltaRefs.ts); LMU only to your own best, so
    // the dropdown is iRacing's alone: `designsSims` tags the card row
    // `data-sims` and `designsLabel` names it (both generic, like `designs`).
    // In step with WIDGET_MODES.delta; the first entry is the default and is
    // what the bar always showed.
    designsLabel: 'REFERENCE',
    designsSims: ['iracing'],
    designs: [
      { id: 'best', label: 'My best lap' },
      { id: 'sessbest', label: 'Session best (anyone)' },
      { id: 'optimal', label: 'My optimal (best sectors)' },
      { id: 'sessopt', label: 'Session optimal (anyone)' },
      { id: 'last', label: 'My last lap' },
    ],
  },
  {
    id: 'pacedelta',
    category: 'timing',
    tagline: 'Where you gain and lose time against your best laps',
    label: 'Pace Delta',
    description: 'Time and speed gained or lost against your best laps',
  },
  {
    id: 'refpace',
    category: 'timing',
    tagline: 'How your lap compares with the class benchmark',
    label: 'Reference Pace',
    description: "Your lap vs the class benchmark — Alien to Offline (times by Ohne Speed)",
    // `sims` (generic, like `gated`): the sims this widget is offered for.
    // Absent = every sim. Ohne Speed's benchmarks are LMU lap times on LMU's
    // tracks and classes. See overlayOnThisChannel.
    sims: ['lmu'],
  },
  {
    id: 'weather',
    category: 'flags',
    tagline: 'Conditions now and what is on the way',
    label: 'Weather',
    description: 'Current conditions and forecast',
  },
  {
    id: 'fuel',
    category: 'pit',
    tagline: 'Fuel per lap, laps left and when to stop',
    label: 'Fuel Calculator',
    description: 'Per-lap use, laps left, pit window',
  },
  // The Fuel Planner (`fuelplan`) is deliberately not listed: it is hidden
  // from every channel. Its page (widget.html?w=fuelplan) still loads, so an
  // OBS source someone already made keeps working; nothing in the panel or the
  // in-game layer offers it. Cards can still carry a `banner: '<text>'` line
  // (generic: the card renderer draws it for any entry) to flag a rebuilt widget.
  {
    id: 'tyres',
    category: 'car',
    tagline: 'Temperature of all four tyres',
    label: 'Tyre Temps',
    description: 'Four-corner temperatures',
    // LMU only (2026-12-01, Carl). iRacing refreshes tyre temps and wear only
    // while the car sits in its pit stall, so on track this widget held one
    // frozen reading for a whole stint. That reading now lives in the iRacing
    // Pit panel's "Last pit reading" block (widgets/irpit.js), which comes up
    // by itself on pit road — exactly when the numbers are fresh. RaceRoom
    // publishes live temps every frame (docs/r3e-plan.md §1a), so it has it.
    sims: ['lmu', 'r3e'],
  },
  {
    id: 'speedo',
    category: 'car',
    tagline: 'Speed, revs and gear, drawn like a real dash',
    label: 'Speedo Cluster',
    description:
      'Speed, revs and gear, plus fuel, energy and hybrid battery — the panel lights up with the revs',
    // The Browser-Source size this widget WANTS, shown on its card.
    //
    // Generic machinery, like `banner`/`designs`: any widget can declare one
    // and the card renders it; a widget without one says nothing, because for
    // the other twenty the panel sizes itself from its own text and whatever
    // the operator drew is right.
    //
    // The cluster is the exception, and it is why this field exists. It is the
    // one widget with a STATED width — it is absolute boxes over a canvas, so
    // there is no text to measure — which comes to 914px with the page's
    // padding and the panel's border. OBS creates a Browser Source at 800x600,
    // and at 800 the cluster used to be cropped down its right-hand side: the
    // PROJECTED column and the right rev bar were simply off the source. (It
    // now scales down to fit instead — see the fitting rule in single.css —
    // but scaled down is not what anyone wants of the widget they chose for the
    // revs, so the card says what to type.)
    //
    // 950 x 560 is that 914 with a little room, and a height that clears the
    // TALLEST design rather than the default one: the LMP2 CDU is a 1200x720
    // plate, 554px high at this width, and a source cut to the Apex cluster's
    // 437 would crop it the moment the operator tried another cluster.
    obs: { w: 950, h: 560 },
    // Selectable cluster designs, drawn as a dropdown on the card. Generic
    // machinery: any widget can grow one by declaring `designs` here plus a
    // matching WIDGET_MODES entry — the card builder and the settings handler
    // never name a widget id. Ids must satisfy the server's mode-slug rule
    // (short alnum), and the FIRST entry is the default and must preserve the
    // widget's original behaviour.
    designs: [
      { id: 'apex', label: 'Apex — twin rev bars' },
      { id: 'lmp2', label: 'LMP2 — Cosworth CDU' },
      { id: 'real', label: 'Apex Real — machined cluster' },
      { id: 'classic', label: 'Classic — analogue rev counter' },
      { id: 'p911', label: 'GT3 — Porsche 911 GT3 R' },
      { id: 'aston', label: 'GT3 — Aston Martin Vantage' },
      { id: 'm4', label: 'GT3 — BMW M4' },
      { id: 'z06', label: 'GT3 — Corvette Z06' },
      { id: 'f296', label: 'GT3 — Ferrari 296' },
      { id: 'mstg', label: 'GT3 — Ford Mustang' },
      { id: 'lambo', label: 'GT3 — Lamborghini Huracan' },
      { id: 'rcf', label: 'GT3 — Lexus RC F' },
      { id: 'm720', label: 'GT3 — McLaren 720S' },
      { id: 'amg', label: 'GT3 — Mercedes-AMG' },
    ],
  },
  {
    id: 'pedals',
    category: 'car',
    tagline: 'Your throttle, brake and clutch as a live trace',
    label: 'Pedal Inputs',
    description: 'Throttle, brake and clutch trace',
  },
  // The wheel dashes as an overlay (2026-12-29): the full-screen dash's own
  // face (electron/dash/ui) in a frame, Apex or Alien GT. Offered only to
  // admins and accounts with a registered hardware dash (gated: 'dash',
  // dashOverlayAllowed). Off in game until switched on.
  {
    id: 'dash',
    category: 'car',
    tagline: 'The Apex wheel dash, on your screen',
    label: 'Dash',
    description: 'The full-screen wheel dash as an overlay: revs, gear, delta, tyres, fuel and the cars around you',
    ingameDefault: false,
    gated: 'dash',
    obs: { w: 960, h: 360 },
    designs: [
      { id: 'apex', label: 'Apex — the A rev counter' },
      { id: 'alien', label: 'Alien GT — round bladed rev counter' },
    ],
  },
  {
    id: 'pedalsv',
    category: 'car',
    tagline: 'Pedals as rising bars, plus your steering angle',
    label: 'Pedal Inputs (Vertical)',
    description: 'Pedal levels as rising bars, plus the steering angle',
    ingameDefault: false,
  },
  {
    id: 'motion',
    category: 'car',
    tagline: 'G-forces and how the car is turning and sliding',
    label: 'Motion (G / Rotation / Attitude)',
    description: 'G-forces, how the car is turning and sliding, pitch and roll',
    ingameDefault: false,
  },
  // iRacing publishes no per-component damage: there the panel carries its repair
  // flags, meatball, the last hit and the lap time lost since (irDamagePace.ts),
  // fast repairs, tow clock and the live pit service instead.
  {
    id: 'damage',
    category: 'car',
    tagline: 'What is broken and how long the fix takes',
    label: 'Damage & Repair',
    description: "What's broken and the sim's own repair time in LMU; repairs needed, the last hit, lap time lost since, fast repairs, tow and pit service in iRacing",
    // How the components are drawn (2026-12-20). 'list' is the original
    // severity bars; 'car' is a top-down car outline: LMU's aero and per-corner
    // suspension grades on the bodywork and wishbones, iRacing's repair state
    // on the whole car with an arrow where the last hard hit landed. Tyre wear
    // on the wheels in LMU and RaceRoom only: iRacing's is a pit-stall reading
    // that sat at 100% through a crash. In step with WIDGET_MODES.damage; the first
    // entry is the default. `?damage=car` pins one OBS source.
    designs: [
      { id: 'list', label: 'List — bars and lines' },
      { id: 'car', label: 'Car — top-down outline' },
    ],
  },
  {
    id: 'radar',
    category: 'race',
    tagline: 'Cars alongside you, so you know when it is clear',
    label: 'Proximity Radar',
    description: 'Spotter view — cars alongside, ahead and behind',
  },
  {
    id: 'trackmap',
    category: 'race',
    tagline: 'The circuit with every car on it',
    label: 'Track Map',
    description: 'The circuit with every car on it — learned from your first lap',
    // 'ribbon' is the original raised 2.5-D road; 'flat' is the plain top-down
    // outline with each car's class position written in its dot (2026-12-02,
    // Carl). In step with WIDGET_MODES.trackmap; the first entry is the default.
    designs: [
      { id: 'ribbon', label: '3D — raised ribbon' },
      { id: 'flat', label: '2D — outline, numbered cars' },
    ],
  },
  {
    id: 'limits',
    category: 'flags',
    tagline: 'Track-limit or incident points, and how close the penalty is',
    label: 'Track Limits',
    description: 'Track-limit points (LMU) or incident points (iRacing) this session, how close you are to the penalty, and what each one cost',
    // LMU's trace-limits feed and its penalty points; on iRacing the same panel
    // carries incident points (iracingProvider.buildIncidents, 2026-11-10).
  },
  {
    id: 'racecontrol',
    category: 'flags',
    tagline: 'Start lights, flags and pit-limiter prompts',
    label: 'Race Control',
    description: 'Start lights, green flag, yellows, blue, black and meatball flags, and the pit-limiter prompts',
  },
  // A clickable control page, not a HUD graphic: it belongs in a browser tab
  // (or an OBS source as a readout), never the locked, click-through in-game
  // layer — so it defaults out of the in-game set.
  {
    id: 'mfd',
    category: 'pit',
    tagline: 'Set up your next pit stop with a click',
    label: 'MFD Control',
    description: 'Set pit strategy from the overlay — open in a browser to click',
    ingameDefault: false,
    sims: ['lmu'],
    // Same generic machinery as the speedo's designs: the card grows a STYLE
    // dropdown from this list alone. 'stack' is the original two-sections-deep
    // column; 'row' lays the sections out side by side for a rig that has more
    // width than height to give it — a bottom edge, an ultrawide's flank.
    // 'screens' (2026-12-10) is the LMU-like MFD: one panel that flicks
    // between Relative, Pit stop, Tyres, Energy & fuel and Aids, for the
    // streamer who wants the relative AND the MFD without the screen space for
    // both. Folded into the one dropdown so the stored values stay what they
    // were: no value means stack, exactly as before.
    designsLabel: 'STYLE',
    designs: [
      { id: 'stack', label: 'Classic — vertical, sections stacked' },
      { id: 'row', label: 'Classic — horizontal, sections side by side' },
      { id: 'screens', label: 'Screens — flick between relative, pit, tyres…' },
    ],
  },
  // iRacing's pit menu, read back from PitSvFlags / PitSvFuel / PitSv*P, with
  // the stop's live progress. Its buttons send iRacing pit commands only when
  // Settings → "iRacing pit commands (beta)" is on (server/irPitControl.ts);
  // off, it is a read-only mirror. Clickable, so out of the in-game set by
  // default, like the MFD.
  {
    id: 'irpit',
    category: 'pit',
    tagline: 'Your next iRacing pit stop, and the stop as it happens',
    label: 'iRacing Pit',
    description: 'Fuel, tyres, pressures, fast repair and tear-off for the next stop, the stop as it happens, and the last pit tyre reading (iRacing)',
    ingameDefault: false,
    sims: ['iracing'],
    // When it shows (2026-11-10, Carl): by default it comes up by itself on pit
    // road and in the stall and stays out of the way on track; the "Show / hide
    // iRacing Pit panel" binding flips to 'always' and back. In step with
    // WIDGET_MODES.irpit; the first entry is the default.
    designs: [
      { id: 'pits', label: 'Pit lane only (auto)' },
      { id: 'always', label: 'Always shown' },
    ],
  },
  // RaceRoom's pit menu and pit window, read back (telemetry/r3e/r3ePit.ts).
  // Read-only — RaceRoom has no way to set the menu from outside — so unlike
  // the iRacing panel it is in the in-game set by default; it fades out on
  // track and comes up in the pit lane by itself.
  {
    id: 'r3epit',
    category: 'pit',
    tagline: 'Your next RaceRoom stop and the pit window',
    label: 'RaceRoom Pit',
    description: 'Pit window, the stop booked in the pit menu with the damage it fixes, and the stop or drive-through as it happens (RaceRoom)',
    sims: ['r3e'],
    // In step with WIDGET_MODES.r3epit; the first entry is the default.
    designs: [
      { id: 'pits', label: 'Pit lane only (auto)' },
      { id: 'always', label: 'Always shown' },
    ],
  },
  // Stream chat pulls its own feed from the /chat socket, not the telemetry
  // frame. Off in the in-game set by default — it is a deliberate add (a side
  // monitor on a triple-screen rig), not something to drop over everyone's sim.
  // `group` is generic (like `banner`/`designs`): the renderer partitions by it
  // without ever naming a widget id, and 'streaming' cards render inside the
  // Streamers tab rather than the main Overlays grid.
  {
    id: 'chat',
    category: 'race',
    tagline: 'Your Twitch and YouTube chat on screen',
    label: 'Stream Chat',
    description: 'YouTube and Twitch chat on screen — link your accounts on the Streamers tab',
    ingameDefault: false,
    group: 'streaming',
  },
];

/**
 * The training widgets, on every channel since stable 1.3.27 (beta-only from
 * 1.3.8-beta.1; Carl, 2026-12-17). Drawn by their OWN window (the training layer), never
 * the race layer above, and only while Training mode is on in a practice
 * session — see electron/trainingGate.js. Their on/off lives in
 * `trainingOverlays` and their placement in `trainingLayout`, so nothing here
 * can reach a race.
 *
 * Same entry shape as OVERLAY_CATALOG, so the Overlays card builder renders
 * them unchanged: `group: 'training'` mounts the cards in the Training tab the
 * way 'streaming' mounts chat in the Streamers tab. `ingameDefault: false`
 * means off on the training layer until the driver switches it on.
 */
// iRacing (beta only — `betaSims`, COACHING_BETA_SIMS as a literal: this
// array is built before that const exists) gets every card that reads the
// ghost's gap, inputs and corners, but not Ghost HUD — it draws the reference
// line in the world, and iRacing publishes no live position — nor Reference
// Pace, whose benchmark sheet is LMU's.
const TRAINING_CATALOG = [
  {
    id: 'ghosthud',
    label: 'Ghost HUD',
    sims: ['lmu', 'r3e'],
    group: 'training',
    description: 'A fast lap’s racing line on the road ahead, with the live delta',
    ingameDefault: false,
    obs: { w: 640, h: 307, note: 'Height follows width — the camera’s field of view fixes the two together.' },
  },
  {
    id: 'traininginputs',
    label: 'Telemetry',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'Throttle, brake, speed and the gap against the reference lap by distance — with its next braking zone coming',
    ingameDefault: false,
    obs: { w: 830, h: 418 },
  },
  {
    id: 'trainingcorner',
    label: 'Corner Analysis',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'How the corner you just left went against the reference: time, speed through it, and what to change',
    ingameDefault: false,
    obs: { w: 430, h: 352 },
  },
  {
    id: 'trainingsectors',
    label: 'Lap Strip',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'Sectors against the reference, and every corner of the lap coloured by time won or lost',
    ingameDefault: false,
    obs: { w: 800, h: 136 },
  },
  {
    id: 'trainingcoach',
    label: 'Coach',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'Your pedals, speed and gear against the reference right now, with the last few seconds of inputs',
    ingameDefault: false,
    obs: { w: 660, h: 236 },
  },
  {
    id: 'trainingbrake',
    label: 'Brake Cue',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'A red light that comes on at the reference lap’s braking point',
    ingameDefault: false,
    obs: { w: 360, h: 84 },
  },
  {
    // The live coach's card. ON by default, unlike the cards above: it shows
    // nothing until the live coach (its own switch) publishes `player.coach`
    // in a practice session, so that switch is the opt-in; this one only
    // decides whether the coach has an in-game half. It needs no reference
    // lap. Training mode only, like every card here (focusGate's mode input);
    // on its own it waits for the coach before opening the layer — see
    // `trainingWindowPlan`.
    id: 'trainingfocus',
    label: 'Focus',
    sims: ['lmu', 'r3e', 'iracing'],
    betaSims: ['iracing'],
    group: 'training',
    description: 'The live coach’s one corner to work on, what to change there, and a light as you come to it',
    ingameDefault: true,
    obs: { w: 400, h: 200 },
  },
  {
    // The race overlay's Reference Pace (overlay/js/widgets/refpace.js, which
    // registers itself under both ids), on the training layer: the race layer
    // steps aside while training is live, and pace against the class
    // benchmark is a practice question too. Same paceScore, same Ohne Speed
    // credit on the card.
    id: 'trainingrefpace',
    label: 'Reference Pace',
    sims: ['lmu'],
    group: 'training',
    description: "Your lap vs the class benchmark — Alien to Offline (times by Ohne Speed)",
    ingameDefault: false,
    obs: { w: 340, h: 190 },
  },
];
const TRAINING_IDS = TRAINING_CATALOG.map((o) => o.id);

/**
 * Every widget the app has, race layer then training layer. For questions about
 * a widget EXISTING — its OBS source, its background override, what the usage
 * counters list — rather than about which window draws it.
 */
const ALL_WIDGETS = [...OVERLAY_CATALOG, ...TRAINING_CATALOG];

/* -------------------------------------------------------------------------- */
/*  Persisted settings                                                        */
/* -------------------------------------------------------------------------- */

const MIN_PORT = 1;
const MAX_PORT = 65535;
const MIN_HZ = 1;
const MAX_HZ = 120;

/* -------------------------------------------------------------------------- */
/*  Active sim — LMU, iRacing or RaceRoom                                     */
/* -------------------------------------------------------------------------- */

/**
 * The sims the app can be set up for (control-panel/sims.js, shared with the
 * panel). The panel reads the active one from
 * `document.documentElement.dataset.sim` (set from `?sim=` before first
 * paint), and anything tagged `data-sims="lmu"` is hidden in every other sim
 * by one CSS rule in hub.css. Main reads it from here.
 */
const SIMS = SIM_FACTS.SIMS;

/**
 * Whether this install follows beta: the beta channel chosen, or a beta build
 * running (someone who installed a beta and then set the channel back to
 * stable is still on it until the stable feed catches up). The panel's
 * `followingBeta` is the same rule.
 */
function betaOnThisChannel(settings) {
  return (
    (!!settings && settings.updateChannel === 'beta') ||
    updateChannel.isPrereleaseVersion(app.getVersion())
  );
}

/**
 * The sim a settings object is set up for, 'lmu' for anything unrecognised —
 * and 'lmu' for a sim not offered on this channel (iRacing off beta, sims.js
 * BETA_SIMS). The stored `sim` is left alone, so a driver who goes back to
 * beta gets iRacing back; everything that asks which sim is running (the
 * telemetry provider, the panel's ?sim=, the boards, the engineer, the
 * in-game layer) asks here, so a stable install never runs iRacing.
 */
function simOf(settings) {
  const sim = settings && SIMS.includes(settings.sim) ? settings.sim : 'lmu';
  return SIM_FACTS.isOffered(sim, betaOnThisChannel(settings)) ? sim : 'lmu';
}

/**
 * The active sim, without touching the disk on the hot path: kept current by
 * saveSettings, and read once from config.json the first time it is asked.
 */
let activeSimCache = null;
function getActiveSim() {
  if (activeSimCache === null) activeSimCache = simOf(loadSettings());
  return activeSimCache;
}

/**
 * Whether the driver has picked a sim for THIS run of the app — on the
 * chooser, or by having ticked "Remember my choice" last time. Until then
 * the telemetry server and the LMU background services stay down: an iRacing
 * driver's PC should never be scanned for an LMU install on the way to
 * the chooser.
 */
let simChosenThisRun = false;

/** Default settings for a fresh install (all overlays enabled). */
function defaultSettings() {
  const enabledOverlays = {};
  const ingameOverlays = {};
  for (const o of OVERLAY_CATALOG) {
    enabledOverlays[o.id] = true;
    ingameOverlays[o.id] = o.ingameDefault !== false;
  }
  // Training widgets are OBS sources like any other, so they keep an OBS
  // switch; their on-screen switch is in the training map, not the race one.
  const trainingOverlays = {};
  for (const o of TRAINING_CATALOG) {
    enabledOverlays[o.id] = true;
    trainingOverlays[o.id] = o.ingameDefault !== false;
  }
  return {
    /*
     * 17080, not the 8080 this shipped with until v0.57.1.
     *
     * 8080 is the most contested alternate-HTTP port on Windows — Jenkins,
     * Tomcat, dev servers, routers, NAS boxes, printers and (the one that
     * matters here) SimHub's web server all gravitate to the 8000-9999 band.
     * Worse, Hyper-V/WSL/Docker reserve contiguous blocks of ports, and a port
     * inside one is refused with EACCES and no process to point at: a beta
     * tester on v0.57.0 could not start the app at all for exactly that reason.
     *
     * 17080 is clear of that band, clear of the things a sim racer actually
     * runs (4455 OBS WebSocket, 6463-6472 Discord, 27015+ Steam, 6397 LMU's own
     * API), and well below the Windows dynamic range (49152+) that the
     * reservations are drawn from. The trailing 80 reads as HTTP for whoever is
     * typing it into OBS.
     *
     * This is a DEFAULT, so it only applies to installs with no stored port —
     * anyone already running keeps theirs, and their OBS sources keep working.
     */
    httpPort: 17080,
    updateRateHz: 30,
    forceSimulator: false,
    provider: 'lmu', // 'lmu' | 'rf2' | 'simulator'
    /*
     * Which sim this install is set up for: 'lmu' | 'iracing' | 'r3e'. Chosen on the
     * sim chooser (control-panel/sim-select.html) that opens before the panel,
     * or from the sim chip in the panel's top strip. 'lmu' by default, so an
     * install from before iRacing support carries on exactly as it was.
     *
     * Distinct from `provider` above: that is the TRANSPORT within LMU (REST,
     * the rF2 shared memory, or the simulator); this is the game. See
     * buildServerConfig for how the two combine.
     */
    sim: 'lmu',
    // "Remember my choice" on the chooser: skip it at launch and open
    // straight into `sim`. The sim chip still switches at any time.
    simRemember: false,
    lmuApiPort: 6397,
    /*
     * The game's folder on disk, when the driver has had to point at it.
     *
     * Empty means "find it yourself", which is right for almost everyone: the
     * Steam registry keys and libraryfolders.vdf cover a normal install on any
     * drive. What they do not cover is an install Steam no longer lists — a
     * copied game folder, a second Steam that never registered, a drive that
     * was re-lettered — and the failure that causes is genuinely baffling,
     * because only the FILE half of the app breaks: telemetry, standings, the
     * delta and editing the setup in the garage all go over LMU's loopback API
     * and keep working perfectly, while installing a community setup and
     * writing the key bindings both fail with "LMU install not found".
     * See server/lmuKeybinds.lmuRootOverride().
     */
    lmuRoot: '',
    enabledOverlays,
    // In-game display: overlays rendered over the sim itself (transparent
    // click-through window) instead of / as well as OBS Browser Sources.
    ingameEnabled: false,
    // Auto show/hide: the layer appears when the driver is actually at the
    // wheel and hides on every one of the sim's own screens — ESC/monitor,
    // garage, setup — and outside a session entirely. Driven by the feed's
    // session.onTrack flag (see the status-feed watcher). With this on,
    // "Show in game" means ARMED rather than "on screen right now"; edit and
    // interact modes still force the layer visible so it can always be laid
    // out. On by default: it is what every overlay tool does, and the driver
    // who wants the layer over their menus can switch it off.
    ingameAutoHide: true,
    // The same, for OBS Browser Sources: each source fades itself out while the
    // driver is off track, on the same session.onTrack test the in-game layer
    // uses (overlay/js/client.js). OFF by default, unlike the in-game one: a
    // stream that shows the standings over the monitor screen between sessions
    // must not change behaviour under someone mid-broadcast on an update. A
    // source can pin its own with ?autohide=0 / ?autohide=1.
    obsAutoHide: false,
    // Magnetic docking: while laying out the in-game layer, a widget dragged or
    // resized near another one snaps flush against it and takes the neighbour's
    // measurement along the shared edge, so a row of panels comes out aligned
    // and equal instead of eyeballed a pixel at a time. A magnet mark shows on
    // the seam that is about to take, and holding Alt suppresses it for a drag
    // that wants to land somewhere a snap would fight.
    //
    // OFF by default, unlike most helpers here: it changes what an existing
    // drag DOES, and an operator who has already laid out a screen should not
    // find their widgets jumping on upgrade. It is opt-in until it has some
    // mileage on it.
    ingameMagneticDock: false,
    // Push the mouse to the top edge of the main screen while the overlays
    // are up and a small bar slides down with an "Edit overlays" button
    // (electron/edge-bar.js). On by default: it is the way into the layout
    // that needs neither the hotkey nor an alt-tab, and it only reacts to a
    // cursor ARRIVING at the middle of the top edge.
    ingameEdgeBar: true,
    ingameOverlays,
    // Training mode: the Race/Training switch in the top bar. Main owns it,
    // because main decides whether the training layer exists (trainingGate.js);
    // the panel's localStorage copy only paints the switch before this arrives.
    // Off by default — the training layer costs more than the race one.
    trainingMode: false,
    // The training layer's own widget switches and placement, shaped exactly
    // like ingameOverlays / ingameLayout. Kept apart from them so a race never
    // draws a training widget, whatever the switches say.
    trainingOverlays,
    trainingLayout: {},
    // The VR headset panel: on/off plus where it sits in the seated space, in
    // metres. World-locked — see electron/vr/placement.js. Off by default and
    // costs nothing until switched on. Each widget has its own switch and
    // placement (Phase 2: one panel per widget).
    vr: normalizeVr({}),
    // The Peripherals tab: on/off + the light profile. See
    // electron/peripherals/ (service.js, ledEngine.js).
    peripherals: peripherals.normalizeSettings(null),
    // The full-screen dash for a 1920x720 screen (electron/dash/): off, Apex look.
    dash: normalizeDash(null),
    // Bass shakers (Peripherals tab): off and no output until picked.
    shakers: shakerEngine.normalizeSettings(null),
    // Pedal haptics (same tab and gate): off and no output until picked.
    pedals: pedalEngine.normalizeSettings(null),
    // The voice race engineer (push-to-talk questions answered from telemetry).
    // Off until the operator downloads a voice and flips the switch — the
    // feature spawns three helper processes, so it must be a choice.
    engineerEnabled: false,
    engineerVoice: 'en_GB-alan-medium',
    // Everything else the engineer learns to do lives in this ONE nested
    // object, so a new field is one line here plus sanitizeEngineer — never
    // another entry in the three flat whitelists (the v3 plan's settings seam).
    // `readouts` is the proactive-calls dial: 'off' | 'essential' | 'standard'.
    // Essential = flags, fuel, penalties, damage; Standard adds the race-story
    // calls (fastest laps, position moves, rivals' stops, blue flags).
    // `volume` is the radio volume, 0–100 (100 = full). Applied to the audio
    // samples themselves — the player sidecar has no volume control.
    // `practicePaceReminderLaps` controls unchanged reference-pace reminders;
    // first benchmarks and faster-band moves are always called on Standard.
    // `onlyStraights` (default true) holds non-urgent calls for a straight —
    // see src/telemetry/radioGate.ts.
    engineer: { ...DEFAULT_ENGINEER_SETTINGS },
    // Saved widget placement in the in-game layer:
    // { [id]: {x, y, scale, w?, h?} } — w/h are the operator's edge-resized
    // width/height in px; absent means "the widget's own size".
    ingameLayout: {},
    // Global hotkey that toggles the in-game overlay (Show in game). An Electron
    // accelerator string; '' means unbound. Rebindable from the control panel.
    ingameToggleShortcut: 'F8',
    // Global hotkey for INTERACT mode: makes the whole in-game layer clickable +
    // focusable so its widgets (Fuel Planner, MFD, etc.) can be operated over the
    // game, then handed back to the sim. '' means unbound.
    ingameInteractShortcut: 'F7',
    // Rotating sponsor logos under the standings tower. Images are copied into
    // <userData>/sponsors/ and served by our own server at /sponsors/ — see
    // `sponsorDir` in the server config for why they live outside overlay/.
    sponsorsEnabled: false,
    sponsorIntervalSec: 12,
    // Opacity of every widget's panel background, as a percentage. 100 is the
    // original solid design (fully occludes the sim's own HUD); 0 removes the
    // background, border and header from every widget so only the live data
    // floats over the game. Applied by overlay/js/appearance.js.
    panelOpacity: 100,
    // Global multiplier on the overlay's type scale, as a percentage. Every font
    // size in theme.css is declared as calc(Npx * var(--fs-scale)), so this moves
    // the whole hierarchy together rather than any one value: the relative
    // emphasis between critical, important and context text is a design
    // decision, but how big all of it needs to be depends on the operator's
    // screen size and how far away they sit. 75–200, shown in the panel as a
    // font size (9–24, 12 = 100%). Above 120% the widgets' fixed widths stop
    // fitting their own text, so appearance.js grows the whole widget for the
    // rest (see applyScale there).
    textScale: 100,
    // Whether a critical value blooms cyan when it changes (see the crit()
    // helpers in overlay/js/client.js). On by default — it is the whole point of
    // marking a value critical — but it is a visual effect over live footage, so
    // it can be turned off for a broadcast that wants a completely static look.
    changeGlow: true,
    // Whether the MFD Control widget fades itself out after three seconds
    // without the driver touching it — a cursor move from the bound ▲ ▼ + −
    // buttons (or the mouse) brings it straight back. For the driver who wants
    // the pit menu on screen only while they are actually working it. Off by
    // default: a widget that vanishes on its own is a behaviour someone must
    // choose, not discover.
    mfdAutoFade: false,
    // The MFD's Screens style: the pages in the panel and their order, the
    // page it rests on, and how long after the last MFD input it goes back
    // there (0 = never). Used only when the MFD's Style is Screens. Normalised
    // by server/mfdScreens, which also runs the page state machine.
    mfdScreens: { screens: ['relative', 'pit', 'tyres', 'energy', 'aids'], home: 'relative', returnSec: 8 },
    // The Classic speedo's options. `centre` is what sits above the hub:
    // 'rpm' (the printed ×1000 r/min legend), 'delta' (a live delta, green
    // gaining / red losing, under the needle) or 'off'. Asked for by a
    // streamer, 2026-12-11. Used only when the speedo's Style is Classic.
    // `info` is what the rev counter's readouts show: 'laps' (laps left + tyre
    // temps) or 'pct' (% left + tyre life), flipped by the bindable
    // `dash.infoToggle` (actions.js) and kept across restarts.
    speedoClassic: { centre: 'rpm', info: 'laps' },
    // The track map's view settings. `sectors` is the sector-line ticks across
    // the road: 'off', 'practice' (every session that is not a race — the
    // default, so a race map stays clean) or 'always'. The start/finish line
    // is always drawn. Asked for by a tester, 2026-12-20.
    trackmap: { sectors: 'practice' },
    // The Delta bar's view settings. `sectors` is the purple / green / yellow
    // strip of sector colours under the bar: 'on' (the default) or 'off'.
    // Carl's list, 2026-12-28.
    delta: { sectors: 'on' },
    // iRacing pit commands (beta): lets the iRacing Pit panel and the pit
    // bindings send iRacing's own pit commands (server/irPitControl.ts). OFF by
    // default — a command sent at the wrong moment costs a real pit stop.
    iracingPitCommands: false,
    // "Every tyre on its own row" on the iRacing Pit widget: the pit-menu
    // buttons walk a change row and a pressure row per tyre plus CLEAR ALL,
    // instead of one TYRES and one PRESSURE row. Off by default (2026-12-29:
    // fifteen rows were finicky, and CLEAR ALL got hit by accident).
    iracingPitPerTyre: false,
    // Radar car-icon size, 30..150 (percent). This is the radar's ZOOM: it sets
    // the display range (100% = the classic 18 m, 50% = 36 m and therefore
    // half-size cars), because the icons are drawn at the cars' real footprint
    // and a size multiplier over that geometry would break the widget's one
    // promise — an icon's edge is the car's edge. Delivered on the appearance
    // channel like panelOpacity/textScale, so dragging it retunes live sources.
    radarIconScale: 50,
    // Short synthesised tones for the events a driver cannot see coming while
    // looking at the track: a track-limits warning, a penalty landing, the pit
    // release. On by default — the cue exists because the visual alone is
    // missed at the exact moments it matters — and silenced with one switch for
    // a broadcast whose audio is already mixed. See overlay/js/audio.js for why
    // these are synthesised rather than shipped as files.
    audioCues: true,
    // Master volume for those cues, as a percentage. 60 sits under a sim's own
    // engine and spotter audio without disappearing into it.
    audioVolume: 60,
    // Keyboard bindings, { [actionId]: accelerator } — see electron/actions.js
    // for the action vocabulary. Registered as GLOBAL hotkeys, so they also fire
    // while the sim has focus, and a Stream Deck "Hotkey" button (which just
    // injects a keystroke) binds here with no Stream-Deck-specific code.
    // The two overlay entries mirror the legacy single-purpose shortcut
    // settings below, which the hero-section chip still edits.
    actionBindings: {
      'overlay.toggle': 'F8',
      'overlay.interact': 'F7',
    },
    // Per-widget display mode, { [widgetId]: mode }. Empty means every widget
    // uses its own default, so this stays out of the way until something is
    // deliberately switched. Delivered with panelOpacity (see applyAppearance).
    widgetModes: {},
    // Per-widget background opacity, { [widgetId]: 0..100 } — an exception to
    // panelOpacity above, not a second copy of it. A widget listed here ignores
    // the global slider; one that is absent (the default, and the whole map on a
    // fresh install) follows it. This is the "everything at 50% for a clean
    // stream, except fuel" case, which cannot be a global setting because which
    // widget has to stay solid differs by driver and by session.
    widgetOpacity: {},
    // Per-widget Text size, { [widgetId]: 75..200 } — the same kind of exception
    // to textScale that widgetOpacity is to panelOpacity. Absent = follows the
    // global slider. Never set for the speedo, Ghost HUD or the training
    // widgets, which size their text to their own shell (textSizeApplies).
    widgetTextScale: {},
    /*
     * Speed readouts: 'kph' (the sim's own unit) or 'mph'.
     *
     * App-wide rather than per widget, because three widgets show speed — both
     * inputs panels and motion — and a driver reading 168 on one and 104 on the
     * other would be right to think something was broken.
     */
    speedUnit: 'kph',
    /*
     * Temperature readouts: 'c' (the sim's own unit) or 'f'.
     *
     * Same reasoning as speedUnit, and the same scope — the tyres widget, the
     * Speedo designs and the weather panel all print temperatures, and one
     * preference is the only way they can be made to agree. It changes the
     * PRINTING only: the operating-window lamp and the thermal ramp still judge
     * in Celsius against the sim's own optimum.
     */
    tempUnit: 'c',
    /*
     * How much of the field the standings tower shows.
     *
     * A whole grid is 20-30 rows, which is right for a broadcast and far too
     * much screen for someone driving. Rather than a single row cap — which in a
     * multiclass field means a GT3 driver watching a Hypercar-only tower — the
     * view is composed from two ideas that together cover what anyone actually
     * asks for:
     *
     *   top     the leaders, always shown
     *   ahead   cars in front of you
     *   behind  cars behind you
     *
     * and `scope`, which decides whether those are counted within YOUR CLASS or
     * across the whole field. So "three in front, three behind" is
     * top 0 / ahead 3 / behind 3, and "top ten of each class" is top 10 with
     * scope 'class' — the same three numbers, no modes to enumerate.
     *
     * `limit: 'all'` is the default and means the tower behaves exactly as it
     * always has. The numbers are kept while it is set, so turning the cap off
     * and on again returns to the same view rather than to a guess.
     *
     * `gap` is what the GAP column counts — 'leader' (cumulative, the broadcast
     * reading) or 'ahead' (the interval to the car in front, which is what a
     * driver is actually racing). Independent of the composition above: any
     * amount of the field can be shown either way.
     *
     * `fastest` is what the fastest-lap banner reports — 'class' (one lap per
     * class, the default) or 'overall' (one lap, the quickest in the race). Per
     * class leads because in a multiclass field the overall fastest is always
     * the top category's, so a GT3 driver reading it learns nothing about their
     * own race; a single-class field draws one line under either setting.
     *
     * `pos` is which position the panel header reports — 'overall' (your place
     * in the field, the default and what it has always shown) or 'class' (your
     * place among your own category, "GT3 10/13"). Overall stays the default
     * because a single-class field is the common case and the two readings are
     * identical there; in a multiclass race the class number is usually the one
     * being raced for, which is why it is offered at all.
     *
     * `decimals` is how precisely the GAP/INT column is read — 3 (the sim's own
     * truth, and the default), 2, or 1. A driver glancing at the column mid-corner
     * is reading whether a gap is growing or shrinking, and the third decimal
     * changes every frame whatever the car is doing: at 1 it is a number that
     * only moves when something happened. The column also gives its spare width
     * back to the driver names, which is the column with none to spare.
     *
     * `names` is how those names are written — 'full' ("Matt Haskins", the
     * default and what the tower has always drawn), 'surname' ("M.Haskins") or
     * 'forename' ("Matt.H"). Which of the two halves identifies a driver is a
     * fact about the grid, not about the software: a league that races by first
     * name wants 'forename' and a broadcast wants 'surname'. The name in full is
     * always on the row's tooltip, so nothing is lost by abbreviating.
     */
    standings: {
      limit: 'all', // 'all' | 'custom'
      scope: 'class', // 'class' | 'field'
      top: 0,
      ahead: 3,
      behind: 3,
      gap: 'leader', // 'leader' | 'ahead'
      fastest: 'class', // 'class' | 'overall'
      pos: 'overall', // 'overall' | 'class'
      decimals: 3, // 1 | 2 | 3
      names: 'full', // 'full' | 'surname' | 'forename'
      // 'on' adds a last-5-laps average column (pit laps left out) — the pace
      // each car is actually running, next to the one-off BEST. Off by
      // default: it is 70px of tower that comes straight out of the driver
      // names anywhere the panel cannot grow (the in-game layer grows it —
      // see widthBumpFor in overlay/js/ingame.js).
      avg: 'off', // 'off' | 'on'
      // 'on' badges any car with a penalty still to serve ("DT" / "SG" where
      // the sim names the kind, "PEN" where it does not). On by default: it
      // costs no column, and a car ahead that still owes a stop is race
      // information. 'off' for a plain timing tower.
      pen: 'on', // 'on' | 'off'
      // iRacing columns (2026-11-10): iRating, projected iRating change and the
      // licence chip. Only drawn when the frame carries the data, so an LMU
      // tower is unaffected whatever these say.
      ir: 'on', // 'on' | 'off'
      irdelta: 'on', // 'on' | 'off'
      lic: 'on', // 'on' | 'off'
      // iRacing nationality chip ("GBR") before the driver's name, from the
      // driver's profile flair. Off by default (owner, 2026-12): an option,
      // not a change to every tower.
      flag: 'off', // 'off' | 'on'
      // Per-element switches (2026-12, a streamer's ask: "name and VE and
      // that's about it"). Every part of a row can go, and whatever a column
      // gave up goes to the driver names — at a big text size the names are
      // what was being cropped. All on: the tower as it has always looked.
      // Named apart from `pos` and `gap` above, which already mean the header's
      // count and the gap's mode.
      place: 'on', // POS column
      gained: 'on', // ± column (places gained/lost in class)
      num: 'on', // "#7" before the name
      classdot: 'on', // class-colour square in the driver cell
      brand: 'on', // manufacturer badge
      ratings: 'on', // DR plaque + safety badge (LMU)
      gapcol: 'on', // GAP / INT column
      last: 'on', // LAST column
      best: 'on', // BEST column
      ve: 'on', // VE column (LMU)
      pit: 'on', // pit-lane flag column
      // 'on' adds a DMG column: each car's body damage as a percentage, off
      // LMU's shared-memory dent levels (telemetry/fieldDamage.ts — coarse,
      // 1/16 steps, bodywork only). LMU only; off by default.
      damage: 'off', // 'off' | 'on'
      // 'on' adds an INC column: each driver's incident points, where iRacing
      // publishes them — while an official session runs that is our own car
      // alone, the YAML hides the rest (telemetry/iracing/irStandingsExtras). iRacing
      // only; off by default.
      incidents: 'off', // 'off' | 'on'
    },
    /*
     * The relative panel's view settings: the outstanding-penalty badge (the
     * same badge and the same rules as the standings tower's `pen`), the
     * iRacing/RaceRoom rating chips, and on/off for the VE cell (LMU), the gap,
     * the pit flag and the car number. Its own object rather than keys on
     * `standings`, because the two panels are set separately on their own
     * cards (and an OBS source pins it with `?relative=pen=off,ve=off`).
     */
    relative: {
      pen: 'on', // 'on' | 'off'
      ir: 'on', // 'on' | 'off' (iRacing only, as standings.ir)
      lic: 'on', // 'on' | 'off' (iRacing only, as standings.lic)
      flag: 'off', // 'off' | 'on' (iRacing only, as standings.flag)
      ve: 'on', // 'on' | 'off' (LMU only)
      gap: 'on', // 'on' | 'off'
      pit: 'on', // 'on' | 'off'
      num: 'on', // 'on' | 'off'
      // Making room for the blue-flag banner: 'down' grows the panel downwards
      // (the original), 'up' grows it upwards (bottom edge stays put), 'row'
      // does not grow — the banner takes the place of one row.
      alert: 'down',
    },
    // Wheel/controller bindings:
    //   { [actionId]: { inc?: {device, button}, dec?: {device, button},
    //                   also?: { inc?: [{device, button}…], dec?: […] } } }
    // Each direction is a LIST of buttons — `inc`/`dec` hold the first and
    // `also` the rest (electron/wheelBindings.js) — so the same job can live on
    // two rims at once. A `delta` action can take both directions (an
    // encoder's two ways); a `pulse` action uses `inc` alone. Kept separate
    // from actionBindings because
    // a wheel button is a device+number, not an accelerator string — and unlike
    // a global hotkey it is NOT consumed, so the sim still sees it too.
    wheelBindings: {},
    /*
     * Desktop app behaviour — where the app lives when it isn't the thing being
     * looked at.
     *
     * `launchOnStartup` writes a Windows Run-key entry pointing at this exe with
     * `--hidden`, so a boot starts the app MINIMISED in the taskbar rather than
     * throwing a maximised window over whatever the person is doing. Off by
     * default: an app that installs itself into someone's boot without being
     * asked is a bad citizen.
     *
     * There is deliberately NO notification-area icon and NO minimise-to-tray.
     * Both shipped in 0.65.0 and were removed on driver feedback: minimising
     * made the window vanish into the tray overflow flyout, which reads as the
     * app having gone somewhere weird rather than as a minimised app. The
     * window now behaves like any other: minimise puts it in the taskbar,
     * close quits the whole app. Nothing is throttled while minimised (see
     * createWindow's backgroundThrottling).
     */
    launchOnStartup: false,
    // Web pit wall: publish my own car to the cloud while I drive, so the
    // Team board can be opened in a browser (aio.apexandchillracing.co.uk) on a
    // tablet or second PC signed in as this account. Same 1 Hz beat and the
    // same payload as the team relay; on by default because the page is
    // useless without it and the switch is the first thing support would ask
    // someone to check. See electron/team-cloud.js.
    webRelay: true,
    // Where the overlays' relayed tyres/damage/fuel may come from while a
    // teammate drives our car: 'auto' (whoever passes the session + driver
    // gate), 'off', or one teammate's user id (pinned — still gated on being
    // in our session). See electron/team-cloud.js resolveRelaySource and
    // src/telemetry/teammateRelay.ts. Linear THE-34.
    relaySource: 'auto',
    // The phone companion (electron/companion-cloud.js): tell the cloud this
    // PC is on and what it is doing, and pick up what the phone asks for.
    companion: true,
    // This install's id for the above, made on first use.
    companionPcId: '',
    // The phone's button board (electron/board-link.js). Off until the driver
    // turns it on: it is the one thing on a phone that can change the pit menu.
    buttonBoard: false,
    // The overlay skin: 'apex', or a partner code whose skin this account may
    // use (electron/partner-skins.js). A code that is no longer allowed is
    // simply not applied — the overlays fall back to Apex — so the choice can
    // be kept here without being re-checked on every load.
    overlaySkin: 'apex',
    // Account: the operator picked "Continue offline" on the sign-in screen, so
    // don't show it again on launch (they can still sign in from the top bar).
    offlineMode: false,
    // Last address that signed in, purely to prefill the sign-in field. Never a
    // credential — tokens live in session.json, handled by electron/auth.js.
    lastAuthEmail: '',
    // The version whose release notes this driver has actually read. Empty on a
    // fresh install, which is the difference between "new here" (say nothing)
    // and "just updated" (show what changed) — see setupChangelogIpc.
    lastSeenVersion: '',
    // Which GitHub Releases feed this install follows: 'stable' (the release
    // everyone gets) or 'beta' (prereleases too, for the people building the
    // thing). Defaults to stable, so an install that never touches this setting
    // can never be handed an untested build — see setupAutoUpdate.
    updateChannel: 'stable',
  };
}

/**
 * The modes each switchable widget cycles through, in order. The first entry is
 * the default and must preserve the widget's original behaviour, so an operator
 * who never touches this sees no change at all.
 */
const WIDGET_MODES = {
  // 'auto' keeps the existing core-temp → surface → tread fallback. 'map' is the
  // four-tyre graphic; it comes last so the three number views stay one press
  // apart from each other, as they were before it existed.
  tyres: ['auto', 'temp', 'surface', 'tread', 'map'],
  // The cluster's selectable designs. 'apex' is the house twin-rev-bar cluster;
  // 'lmp2' is the Cosworth-CDU-style LMP2 dash. Kept in step with the `designs`
  // list on the speedo catalog entry, which is what the card's dropdown renders.
  // 'real' is the machined repaint of the Apex cluster, 'classic' the analogue
  // rev counter (speedo-classic.js); the ten after those are the per-car LMGT3
  // plates (speedo-gt3.js). Order here is dropdown order.
  speedo: ['apex', 'lmp2', 'real', 'classic', 'p911', 'aston', 'm4', 'z06', 'f296', 'mstg', 'lambo', 'rcf', 'm720', 'amg'],
  // The MFD's style. 'stack' is the original column; 'row' puts the sections
  // side by side; 'screens' is the paged LMU-like MFD (server/mfdScreens). In
  // step with the mfd catalog entry's `designs` list.
  mfd: ['stack', 'row', 'screens'],
  // When the iRacing Pit panel shows: 'pits' = by itself on pit road / in the
  // stall (default), 'always' = always up. The irpit.toggle binding flips them.
  irpit: ['pits', 'always'],
  // The same two for the RaceRoom Pit panel; the r3epit.toggle binding flips them.
  r3epit: ['pits', 'always'],
  // The track map's look: 'ribbon' is the raised 2.5-D road, 'flat' the 2D
  // outline with numbered cars. In step with the trackmap catalog `designs`.
  trackmap: ['ribbon', 'flat'],
  // The Dash overlay's face, as the full-screen dash's looks. In step with the
  // dash catalog entry's `designs`.
  dash: ['apex', 'alien'],
  // The Delta bar's reference lap (iRacing only — LMU publishes no other).
  // In step with the delta catalog `designs`; 'best' is the original bar.
  delta: ['best', 'sessbest', 'optimal', 'sessopt', 'last'],
  // The Damage widget's drawing: 'list' (the bars, original) or 'car' (the
  // top-down outline). In step with the damage catalog `designs`.
  damage: ['list', 'car'],
};

/** Action ids whose binding is mirrored by a legacy single-purpose setting. */
const LEGACY_SHORTCUT_ACTIONS = {
  'overlay.toggle': 'ingameToggleShortcut',
  'overlay.interact': 'ingameInteractShortcut',
};

/** Directory holding the operator's copied-in sponsor logo images. */
function sponsorDir() {
  return path.join(app.getPath('userData'), 'sponsors');
}

/** Image extensions accepted as sponsor logos (mirrors the server's list). */
const SPONSOR_EXTS = ['.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp'];

/** Sponsor logo filenames currently installed, sorted (= their display order). */
function listSponsors() {
  try {
    return fs
      .readdirSync(sponsorDir(), { withFileTypes: true })
      .filter((e) => e.isFile() && SPONSOR_EXTS.includes(path.extname(e.name).toLowerCase()))
      .map((e) => e.name)
      .sort();
  } catch {
    return []; // no directory yet — nothing configured
  }
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

/** Clamp helper for numeric settings coming from disk or the UI. */
function clamp(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Normalize a global-shortcut accelerator from disk or the UI. Accepts any
 * string (validity is enforced at register time, wrapped in try/catch); an
 * empty string is the explicit "unbound" state. Non-strings fall back.
 */
function normalizeShortcut(value, fallback) {
  if (value === '') return '';
  if (typeof value === 'string' && value.trim()) return value.trim();
  return fallback;
}

/** Bounds for an in-game widget's edge-resized width/height, in px. */
const MIN_ITEM_PX = 56;
const MAX_ITEM_PX = 4000;

/**
 * Validate one in-game placement entry, or null if it isn't one. Shared by the
 * load and save paths so a layout can never be normalized two different ways.
 *
 * `w`/`h` are optional and only carried when genuinely present: their absence is
 * meaningful (use the widget's design width / let the content set the height),
 * so a missing value must not be written back as a 0.
 */
function normalizeLayoutEntry(l) {
  if (!l || !Number.isFinite(l.x) || !Number.isFinite(l.y)) return null;
  const entry = {
    x: Math.round(l.x),
    y: Math.round(l.y),
    scale: Number.isFinite(l.scale) ? Math.min(3, Math.max(0.4, l.scale)) : 1,
  };
  if (Number.isFinite(l.w) && l.w > 0) {
    entry.w = clamp(l.w, MIN_ITEM_PX, MAX_ITEM_PX, MIN_ITEM_PX);
  }
  if (Number.isFinite(l.h) && l.h > 0) {
    entry.h = clamp(l.h, MIN_ITEM_PX, MAX_ITEM_PX, MIN_ITEM_PX);
  }
  return entry;
}

/**
 * The Relay source setting: 'auto', 'off', or a teammate's user id (a pin).
 * Anything else reads as 'auto'. Defined here rather than borrowed from
 * team-cloud.js because loadSettings can run before that module's const is
 * initialised (a TDZ trap). team-cloud's resolveRelaySource falls a pin back
 * to 'auto' when that teammate is no longer on the active team.
 */
function normalizeRelaySource(v) {
  if (v === 'auto' || v === 'off') return v;
  if (typeof v === 'string' && /^[0-9a-fA-F-]{8,64}$/.test(v.trim())) return v.trim();
  return 'auto';
}

/** 'apex' or a partner code (A-Z0-9, 3..24); anything else is 'apex'. */
function normalizeOverlaySkin(v) {
  return typeof v === 'string' && /^[A-Z0-9]{3,24}$/.test(v) ? v : 'apex';
}

/** Load settings, merged over defaults so missing/old keys are filled in. */
function loadSettings() {
  const defaults = defaultSettings();
  let stored = {};
  try {
    stored = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {};
  } catch {
    stored = {}; // first run or unreadable — use defaults
  }
  // Ghost HUD's switch and placement move out of the race maps, once.
  stored = migrateTrainingSettings(stored, TRAINING_IDS);
  const settings = {
    httpPort: clamp(stored.httpPort, MIN_PORT, MAX_PORT, defaults.httpPort),
    updateRateHz: clamp(stored.updateRateHz, MIN_HZ, MAX_HZ, defaults.updateRateHz),
    forceSimulator:
      typeof stored.forceSimulator === 'boolean' ? stored.forceSimulator : defaults.forceSimulator,
    provider:
      stored.provider === 'lmu' || stored.provider === 'rf2' || stored.provider === 'simulator'
        ? stored.provider
        : defaults.provider,
    sim: SIMS.includes(stored.sim) ? stored.sim : defaults.sim,
    simRemember:
      typeof stored.simRemember === 'boolean' ? stored.simRemember : defaults.simRemember,
    lmuApiPort: clamp(stored.lmuApiPort, MIN_PORT, MAX_PORT, defaults.lmuApiPort),
    lmuRoot: typeof stored.lmuRoot === 'string' ? stored.lmuRoot.trim() : defaults.lmuRoot,
    ingameEnabled:
      typeof stored.ingameEnabled === 'boolean' ? stored.ingameEnabled : defaults.ingameEnabled,
    ingameAutoHide:
      typeof stored.ingameAutoHide === 'boolean' ? stored.ingameAutoHide : defaults.ingameAutoHide,
    obsAutoHide:
      typeof stored.obsAutoHide === 'boolean' ? stored.obsAutoHide : defaults.obsAutoHide,
    ingameMagneticDock:
      typeof stored.ingameMagneticDock === 'boolean'
        ? stored.ingameMagneticDock
        : defaults.ingameMagneticDock,
    ingameEdgeBar:
      typeof stored.ingameEdgeBar === 'boolean' ? stored.ingameEdgeBar : defaults.ingameEdgeBar,
    trainingMode:
      typeof stored.trainingMode === 'boolean' ? stored.trainingMode : defaults.trainingMode,
    peripherals: peripherals.normalizeSettings(stored.peripherals),
    dash: normalizeDash(stored.dash),
    shakers: shakerEngine.normalizeSettings(stored.shakers),
    pedals: pedalEngine.normalizeSettings(stored.pedals),
    engineerEnabled:
      typeof stored.engineerEnabled === 'boolean' ? stored.engineerEnabled : defaults.engineerEnabled,
    engineerVoice:
      typeof stored.engineerVoice === 'string' && stored.engineerVoice.trim()
        ? stored.engineerVoice.trim()
        : defaults.engineerVoice,
    engineer: sanitizeEngineer(stored.engineer, defaults.engineer),
    ingameToggleShortcut: normalizeShortcut(
      stored.ingameToggleShortcut,
      defaults.ingameToggleShortcut,
    ),
    ingameInteractShortcut: normalizeShortcut(
      stored.ingameInteractShortcut,
      defaults.ingameInteractShortcut,
    ),
    sponsorsEnabled:
      typeof stored.sponsorsEnabled === 'boolean'
        ? stored.sponsorsEnabled
        : defaults.sponsorsEnabled,
    sponsorIntervalSec: clamp(stored.sponsorIntervalSec, 3, 120, defaults.sponsorIntervalSec),
    panelOpacity: clamp(stored.panelOpacity, 0, 100, defaults.panelOpacity),
    textScale: clamp(stored.textScale, 75, 200, defaults.textScale),
    changeGlow:
      typeof stored.changeGlow === 'boolean' ? stored.changeGlow : defaults.changeGlow,
    iracingPitCommands: stored.iracingPitCommands === true,
    iracingPitPerTyre: stored.iracingPitPerTyre === true,
    audioCues: typeof stored.audioCues === 'boolean' ? stored.audioCues : defaults.audioCues,
    audioVolume: clamp(stored.audioVolume, 0, 100, defaults.audioVolume),
    actionBindings: normalizeBindings(stored, defaults),
    speedUnit: stored.speedUnit === 'mph' ? 'mph' : defaults.speedUnit,
    tempUnit: stored.tempUnit === 'f' ? 'f' : defaults.tempUnit,
    wheelBindings: normalizeWheelBindings(stored),
    launchOnStartup:
      typeof stored.launchOnStartup === 'boolean'
        ? stored.launchOnStartup
        : defaults.launchOnStartup,
    webRelay: typeof stored.webRelay === 'boolean' ? stored.webRelay : defaults.webRelay,
    relaySource: normalizeRelaySource(stored.relaySource),
    companion: typeof stored.companion === 'boolean' ? stored.companion : defaults.companion,
    companionPcId: isUuid(stored.companionPcId) ? stored.companionPcId : defaults.companionPcId,
    buttonBoard: stored.buttonBoard === true,
    overlaySkin: normalizeOverlaySkin(stored.overlaySkin),
    offlineMode: typeof stored.offlineMode === 'boolean' ? stored.offlineMode : defaults.offlineMode,
    lastAuthEmail:
      typeof stored.lastAuthEmail === 'string' ? stored.lastAuthEmail : defaults.lastAuthEmail,
    lastSeenVersion:
      typeof stored.lastSeenVersion === 'string'
        ? stored.lastSeenVersion
        : defaults.lastSeenVersion,
    updateChannel: updateChannel.normalizeChannel(stored.updateChannel),
    // Which team the relay publishes to / the pit wall watches (a UUID from
    // my_teams). team-cloud re-validates it against the live roster.
    teamActiveId:
      typeof stored.teamActiveId === 'string' && stored.teamActiveId
        ? stored.teamActiveId
        : null,
    // Training: which lap Ghost HUD chases, per `trackKey|CLASS`. See
    // electron/trainingReference.js.
    trainingRefs: trainingReference.normalizeTrainingRefs(stored.trainingRefs),
    // The overlay set-up of the sim the top level belongs to (sim-profiles.js).
    ...normalizeSimState(stored, defaults),
    simProfiles: stored.simProfiles,
    simProfilesActive: stored.simProfilesActive,
  };
  // Each sim keeps its own overlay set-up: swap in the active sim's, and copy
  // a config from before per-sim state to every sim (sim-profiles.js).
  return simProfiles.reconcile(settings, simOf(settings), SIMS, (raw) =>
    normalizeSimState(migrateTrainingSettings(raw, TRAINING_IDS), defaults),
  );
}

/**
 * The per-sim overlay keys (sim-profiles.js PER_SIM_KEYS), normalised from a
 * stored-shaped object: config.json's top level, or one sim's profile in it.
 */
function normalizeSimState(stored, defaults) {
  stored = stored && typeof stored === 'object' ? stored : {};
  const enabledOverlays = { ...defaults.enabledOverlays };
  const ingameOverlays = { ...defaults.ingameOverlays };
  for (const o of OVERLAY_CATALOG) {
    if (stored.enabledOverlays && typeof stored.enabledOverlays[o.id] === 'boolean') {
      enabledOverlays[o.id] = stored.enabledOverlays[o.id];
    }
    if (stored.ingameOverlays && typeof stored.ingameOverlays[o.id] === 'boolean') {
      ingameOverlays[o.id] = stored.ingameOverlays[o.id];
    }
  }
  const ingameLayout = {};
  if (stored.ingameLayout && typeof stored.ingameLayout === 'object') {
    for (const o of OVERLAY_CATALOG) {
      const entry = normalizeLayoutEntry(stored.ingameLayout[o.id]);
      if (entry) ingameLayout[o.id] = entry;
    }
  }
  const trainingOverlays = { ...defaults.trainingOverlays };
  const trainingLayout = {};
  for (const o of TRAINING_CATALOG) {
    if (stored.enabledOverlays && typeof stored.enabledOverlays[o.id] === 'boolean') {
      enabledOverlays[o.id] = stored.enabledOverlays[o.id];
    }
    if (stored.trainingOverlays && typeof stored.trainingOverlays[o.id] === 'boolean') {
      trainingOverlays[o.id] = stored.trainingOverlays[o.id];
    }
    const entry =
      stored.trainingLayout && typeof stored.trainingLayout === 'object'
        ? normalizeLayoutEntry(stored.trainingLayout[o.id])
        : null;
    if (entry) trainingLayout[o.id] = entry;
  }
  return {
    enabledOverlays,
    ingameOverlays,
    ingameLayout,
    trainingOverlays,
    trainingLayout,
    vr: normalizeVr(stored.vr),
    widgetModes: normalizeWidgetModes(stored),
    widgetOpacity: normalizeWidgetOpacity(stored),
    widgetTextScale: normalizeWidgetTextScale(stored),
    standings: normalizeStandings(stored),
    relative: normalizeRelative(stored),
    trackmap: normalizeTrackmap(stored.trackmap),
    mfdScreens: normalizeMfdScreens(stored.mfdScreens, defaults.mfdScreens),
    mfdAutoFade:
      typeof stored.mfdAutoFade === 'boolean' ? stored.mfdAutoFade : defaults.mfdAutoFade,
    speedoClassic: normalizeSpeedoClassic(stored.speedoClassic),
    radarIconScale: clamp(stored.radarIconScale, 30, 150, defaults.radarIconScale),
    delta: normalizeDeltaView(stored.delta),
  };
}

/**
 * Validate the wheel binding map; a malformed entry is dropped, not trusted.
 * Each direction holds a LIST of buttons (any one fires it) — old single-button
 * settings load as one-item lists. Shape and the reason for it: wheelBindings.js.
 */
function normalizeWheelBindings(stored) {
  const from = stored && typeof stored.wheelBindings === 'object' ? stored.wheelBindings : null;
  return require('./wheelBindings').normalizeWheelBindings(from);
}

/**
 * Validate the standings composition from disk or the UI.
 *
 * Every field falls back independently, so a config carrying only `limit` (or
 * only a changed `ahead`) is still a complete, sane object by the time anything
 * renders from it. The counts are capped at 30 — beyond a full grid the numbers
 * stop meaning anything, and an unbounded value here is a row count the overlay
 * would try to lay out.
 */
function normalizeStandings(stored) {
  const d = defaultSettings().standings;
  const from = stored && typeof stored.standings === 'object' ? stored.standings : {};
  return {
    limit: from.limit === 'custom' ? 'custom' : d.limit,
    scope: from.scope === 'field' ? 'field' : d.scope,
    top: clamp(from.top, 0, 30, d.top),
    ahead: clamp(from.ahead, 0, 30, d.ahead),
    behind: clamp(from.behind, 0, 30, d.behind),
    gap: from.gap === 'ahead' ? 'ahead' : d.gap,
    fastest: from.fastest === 'overall' ? 'overall' : d.fastest,
    pos: from.pos === 'class' ? 'class' : d.pos,
    // An allow-list rather than a clamp: 1, 2 and 3 are the whole of what the
    // column can mean, so a stored 0 or 7 is not a number to bring into range,
    // it is a value this build does not have and the default is the answer.
    decimals: from.decimals === 1 || from.decimals === 2 ? from.decimals : d.decimals,
    names: from.names === 'surname' || from.names === 'forename' ? from.names : d.names,
    avg: from.avg === 'on' ? 'on' : d.avg,
    pen: from.pen === 'off' ? 'off' : d.pen,
    ir: from.ir === 'off' ? 'off' : d.ir,
    irdelta: from.irdelta === 'off' ? 'off' : d.irdelta,
    lic: from.lic === 'off' ? 'off' : d.lic,
    flag: from.flag === 'on' ? 'on' : d.flag,
    // The per-element switches: on unless stored off, so a config from before
    // they existed is the tower it always was.
    place: from.place === 'off' ? 'off' : d.place,
    gained: from.gained === 'off' ? 'off' : d.gained,
    num: from.num === 'off' ? 'off' : d.num,
    classdot: from.classdot === 'off' ? 'off' : d.classdot,
    brand: from.brand === 'off' ? 'off' : d.brand,
    ratings: from.ratings === 'off' ? 'off' : d.ratings,
    gapcol: from.gapcol === 'off' ? 'off' : d.gapcol,
    last: from.last === 'off' ? 'off' : d.last,
    best: from.best === 'off' ? 'off' : d.best,
    ve: from.ve === 'off' ? 'off' : d.ve,
    pit: from.pit === 'off' ? 'off' : d.pit,
    // Off unless stored on, like AVG.
    damage: from.damage === 'on' ? 'on' : d.damage,
    incidents: from.incidents === 'on' ? 'on' : d.incidents,
  };
}

/** Validate the Delta bar's view settings — see `delta` in the defaults. */
function normalizeDeltaView(v) {
  return { sectors: v && typeof v === 'object' && v.sectors === 'off' ? 'off' : 'on' };
}

/** Validate the track map's view settings — see `trackmap` in the defaults. */
function normalizeTrackmap(v) {
  const s = v && typeof v === 'object' ? v.sectors : undefined;
  return { sectors: s === 'off' || s === 'always' || s === 'practice' ? s : 'practice' };
}

/** Validate the relative panel's view settings — see `relative` in the defaults. */
function normalizeRelative(stored) {
  const d = defaultSettings().relative;
  const from = stored && typeof stored.relative === 'object' && stored.relative ? stored.relative : {};
  return {
    pen: from.pen === 'off' ? 'off' : d.pen,
    ir: from.ir === 'off' ? 'off' : d.ir,
    lic: from.lic === 'off' ? 'off' : d.lic,
    flag: from.flag === 'on' ? 'on' : d.flag,
    ve: from.ve === 'off' ? 'off' : d.ve,
    gap: from.gap === 'off' ? 'off' : d.gap,
    pit: from.pit === 'off' ? 'off' : d.pit,
    num: from.num === 'off' ? 'off' : d.num,
    alert: from.alert === 'row' || from.alert === 'up' ? from.alert : d.alert,
  };
}

/**
 * The MFD Screens settings, cleaned by the same function the server's state
 * machine uses (server/mfdScreens.normalizeMfdScreens) so the two can never
 * disagree about what a valid list is. Without a build (dist/ missing) the
 * defaults stand in — the server is not there to use them either.
 */
function normalizeMfdScreens(raw, fallback) {
  try {
    return require(path.join(__dirname, '..', 'dist', 'server', 'mfdScreens.js')).normalizeMfdScreens(raw);
  } catch {
    const d = fallback || defaultSettings().mfdScreens;
    return { ...d, screens: [...d.screens] };
  }
}

/** The Classic speedo's options, with anything unrecognised back to its default. */
const SPEEDO_CLASSIC_CENTRES = ['rpm', 'delta', 'off'];
function normalizeSpeedoClassic(raw) {
  const centre = raw && SPEEDO_CLASSIC_CENTRES.includes(raw.centre) ? raw.centre : 'rpm';
  const info = raw && raw.info === 'pct' ? 'pct' : 'laps';
  return { centre, info };
}

/**
 * Keep only background overrides for widgets that still exist, clamped to the
 * slider's own range. A widget dropped from the catalog leaves its entry behind
 * in config.json; keeping it would put an id on the appearance channel that
 * nothing on the overlay side can ever match.
 */
function normalizeWidgetOpacity(stored) {
  const out = {};
  const from = stored && typeof stored.widgetOpacity === 'object' ? stored.widgetOpacity : null;
  if (!from) return out;
  for (const o of ALL_WIDGETS) {
    const v = Number(from[o.id]);
    if (Number.isFinite(v)) out[o.id] = Math.min(100, Math.max(0, Math.round(v)));
  }
  return out;
}

/**
 * Whether a widget follows the Text size setting at all. The speedo sizes its
 * readouts to its own drawn shell, and the Ghost HUD and training widgets set
 * their type in pixels — their cards get no Text control. Mirrors
 * takesTextZoom in overlay/js/ingame.js.
 */
function textSizeApplies(id) {
  return id !== 'speedo' && id !== 'ghosthud' && !isTrainingWidget(id) && !String(id).startsWith('training');
}

/** Per-widget Text size overrides, kept to widgets that exist and take it. */
function normalizeWidgetTextScale(stored) {
  const out = {};
  const from = stored && typeof stored.widgetTextScale === 'object' ? stored.widgetTextScale : null;
  if (!from) return out;
  for (const o of ALL_WIDGETS) {
    if (!textSizeApplies(o.id)) continue;
    const v = Number(from[o.id]);
    if (Number.isFinite(v)) out[o.id] = Math.min(200, Math.max(75, Math.round(v)));
  }
  return out;
}

/** Keep only widget/mode pairs we still recognise, so a stale config is inert. */
function normalizeWidgetModes(stored) {
  const out = {};
  const from = stored && typeof stored.widgetModes === 'object' ? stored.widgetModes : null;
  if (!from) return out;
  for (const [widget, mode] of Object.entries(from)) {
    const allowed = WIDGET_MODES[widget];
    if (allowed && allowed.includes(mode)) out[widget] = mode;
  }
  return out;
}

/**
 * Resolve the action→accelerator map from disk.
 *
 * Migration matters here: installs predating the bindings map have only the two
 * legacy shortcut fields, so those seed the corresponding actions rather than
 * being silently dropped — an operator who set F9 for "show in game" keeps F9.
 */
function normalizeBindings(stored, defaults) {
  const out = {};
  const from = stored && typeof stored.actionBindings === 'object' ? stored.actionBindings : null;
  if (from) {
    for (const [id, accel] of Object.entries(from)) {
      if (typeof id === 'string' && typeof accel === 'string') out[id] = accel.trim();
    }
  }
  for (const [actionId, legacyKey] of Object.entries(LEGACY_SHORTCUT_ACTIONS)) {
    if (out[actionId] === undefined) {
      const legacy = stored ? stored[legacyKey] : undefined;
      out[actionId] =
        typeof legacy === 'string' ? legacy.trim() : defaults.actionBindings[actionId];
    }
  }
  return out;
}

/** The Overlays gallery's picture service (overlay-gallery.js), once registered. */
let overlayGallery = null;

/** Persist settings to userData, tolerant of transient write failures. */
function saveSettings(settings) {
  // The top level is the active sim's overlay set-up: file it under that sim,
  // and on a sim switch bring the new sim's own up (sim-profiles.js).
  simProfiles.reconcile(settings, simOf(settings), SIMS, (raw) =>
    normalizeSimState(migrateTrainingSettings(raw, TRAINING_IDS), defaultSettings()),
  );
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('[app] failed to save settings:', err.message);
  }
  activeSimCache = simOf(settings);
  betaCache = betaOnThisChannel(settings);
  if (companion) companion.setEnabled(settings.companion);
  boardView = boardViewOf(settings);
  if (boardLink) boardLink.setEnabled(boardOn(settings));
  publishLmuRoot(settings);
  // Every path that changes an overlay's on/off state ends here, so this is
  // the one place the day's enabled set has to be restated.
  reportEnabledOverlays(settings);
  // Same for the Peripherals tab's channel gate. Fenced the same way.
  try {
    peripheralsService.sync(settings);
    for (const h of hapticServices) h.sync(settings);
  } catch {
    /* not up yet */
  }
  try {
    dashService.sync(settings);
  } catch {
    /* not up yet */
  }
  // A changed style, BG or text size re-shoots that widget's gallery picture.
  // Debounced inside, and idle until the Overlays tab has been opened.
  if (overlayGallery) overlayGallery.settingsChanged();
}

/**
 * Tell the usage counters which overlays are switched on today.
 *
 * "Switched on" is the union of the two surfaces, because they are the same
 * decision to a driver: an overlay in the OBS set OR in the in-game set is one
 * the driver wants. Counting them separately would report the in-game-only
 * majority as having nothing enabled at all.
 *
 * ORed into the day by the store, so calling this on every settings save is
 * correct rather than merely cheap — a card toggled off at 9pm still counts
 * for the evening it was used.
 */
function reportEnabledOverlays(settings) {
  try {
    const s = settings || loadSettings();
    const ids = OVERLAY_CATALOG.filter(
      (o) => s.enabledOverlays[o.id] !== false || (s.ingameEnabled && isIngame(s, o)),
    ).map((o) => o.id);
    // Training widgets by the same rule, with Training mode standing in for
    // "Show in game": it is the training layer's own on switch.
    for (const o of TRAINING_CATALOG) {
      if (s.enabledOverlays[o.id] !== false || (s.trainingMode && isTraining(s, o))) ids.push(o.id);
    }
    featureUsage.overlaysEnabled(ids);
  } catch {
    /* a counter must never be the thing that fails a settings save */
  }
}

/**
 * Pushes the hand-picked game folder into the environment, where the path
 * finder reads it.
 *
 * An environment variable, and not a settings import, because
 * `dist/server/lmuKeybinds` is loaded by three things: this app, the
 * standalone `npm start` server, and the scripts in `scripts/` — none of which
 * should have to know where Electron keeps its user data. Everything runs in
 * THIS process (the telemetry server is required in-process, not forked), and
 * the finder re-reads the variable on every call, so a folder picked in the UI
 * takes effect on the next slider or Apply without a restart.
 *
 * An empty setting DELETES the variable rather than setting it to '', so
 * "clear it and let the app find the game again" really does go back to plain
 * auto-detection.
 */
function publishLmuRoot(settings) {
  const root = settings && typeof settings.lmuRoot === 'string' ? settings.lmuRoot.trim() : '';
  if (root) process.env.APEX_LMU_ROOT = root;
  else delete process.env.APEX_LMU_ROOT;
}

/* -------------------------------------------------------------------------- */
/*  Telemetry server lifecycle (runs the compiled dist/server in-process)     */
/* -------------------------------------------------------------------------- */

let serverModule = null; // lazily required from dist
let shutdownFn = null; // resolves the running server's shutdown
// The Setups tab's History recorder (electron/setupHistory.js). Built in
// registerIpc, next to the setup controller it asks "where are we?"; module
// scope because requireServer hands it the provider's garage polls.
let setupHistory = null;
/** The phone companion's PC half (companion-cloud.js), once signed-in services start. */
let companion = null;
/** The phone's button board (board-link.js), started with it. */
let boardLink = null;
/** The settings its buttons read, kept by saveSettings: it asks once a second. */
let boardView = {};
/** The Setups tab's community download-and-install, once registerIpc has built it. */
let downloadCommunitySetup = null;
/** Following beta or not, kept by saveSettings so the companion need not read the disk. */
let betaCache = null;
let starting = false;

/** Absolute path to the overlay assets, both in dev and inside the package. */
function overlayDir() {
  return path.join(__dirname, '..', 'overlay');
}

/** Build the server's ServerConfig from persisted settings. */
function buildServerConfig(settings) {
  return {
    host: '127.0.0.1',
    httpPort: settings.httpPort,
    wsPort: settings.httpPort, // WS shares the HTTP port
    wsPath: '/ws',
    updateRateHz: settings.updateRateHz,
    overlayDir: overlayDir(), // absolute — resolve(cwd, abs) === abs
    forceSimulator: settings.forceSimulator,
    // The demo feed dresses itself as the chosen sim: iRacing mode demos the
    // iRacing overlays (iRating, licences, incidents), not LMU's (irDemo.ts);
    // RaceRoom mode demos RaceRoom's (r3eDemo.ts).
    demoSim: simOf(settings),
    // Le Mans Ultimate REST API is the default live source (robust, whole-field).
    // In iRacing and RaceRoom mode the sim decides the provider, except that a
    // stored 'simulator' (and forceSimulator, the Demo switch, above) still wins.
    provider:
      settings.provider === 'simulator'
        ? 'simulator'
        : simOf(settings) !== 'lmu'
          ? simOf(settings)
          : settings.provider === 'rf2'
            ? 'rf2'
            : 'lmu',
    lmuApiPort: Number.isFinite(settings.lmuApiPort) ? settings.lmuApiPort : 6397,
    // Empty when sponsors are off, which makes the server 404 the whole
    // /sponsors/ route rather than serving a directory nobody asked for.
    sponsorDir: settings.sponsorsEnabled ? sponsorDir() : '',
    // The Dash overlay's face (electron/dash/ui), served at /dash/.
    dashDir: path.join(__dirname, 'dash'),
    sponsorIntervalSec: settings.sponsorIntervalSec,
    // Boot values only — changes are pushed live via applyAppearance(), so the
    // sliders never restart the server.
    panelOpacity: settings.panelOpacity,
    textScale: settings.textScale,
    changeGlow: settings.changeGlow,
    radarIconScale: settings.radarIconScale,
    audioCues: settings.audioCues,
    audioVolume: settings.audioVolume,
    verbose: false,
  };
}

/**
 * Push the iRacing pit-commands switch (default OFF) into the running server.
 * Beta only, with the rest of iRacing: off the beta channel it is always off,
 * whatever is stored.
 */
function applyIracingPitCommands(settings) {
  try {
    if (serverModule && typeof serverModule.setIracingPitCommands === 'function') {
      serverModule.setIracingPitCommands(
        settings.iracingPitCommands === true && SIM_FACTS.isOffered('iracing', betaOnThisChannel(settings)),
      );
    }
  } catch {
    /* a missing switch leaves commands off, which is the safe side */
  }
  try {
    // The pit-menu buttons' row layout: one TYRES + one PRESSURE row, or
    // every tyre on its own row (server/irPitCursor.ts).
    if (serverModule && typeof serverModule.setIrPitPerTyreRows === 'function') {
      serverModule.setIrPitPerTyreRows(settings.iracingPitPerTyre === true);
    }
  } catch {
    /* the default seven rows */
  }
}

/** Require the compiled server, surfacing a clear error if it isn't built. */
function requireServer() {
  if (serverModule) return serverModule;
  const entry = path.join(__dirname, '..', 'dist', 'server', 'index.js');
  if (!fs.existsSync(entry)) {
    throw new Error(
      'Server build not found (dist/server/index.js). Run "npm run build" first.',
    );
  }
  serverModule = require(entry);
  // The live practice coach measures each lap AT THE LINE from the server's
  // own copy (trace + verdict so far), not 40 s later from the lap log.
  if (typeof serverModule.setLapCompleteListener === 'function') {
    serverModule.setLapCompleteListener((lap) => {
      try {
        liveCoach.onLapAtLine(lap);
      } catch {
        /* never the frame loop's problem */
      }
    });
  }
  // The server runs IN this process, on the thread that composites every
  // overlay, so its pollers are stall suspects like any of ours — but it also
  // runs under the bench and test harnesses where Electron does not exist, so
  // it cannot reach the watcher itself. Hand it over once, here, the one place
  // that knows both sides are present. See src/telemetry/stallMark.ts.
  try {
    require(
      path.join(__dirname, '..', 'dist', 'telemetry', 'stallMark.js'),
    ).setStallSink({ begin: stallWatch.begin, end: stallWatch.end });
  } catch {
    /* diagnostics must never be the thing that stops the server starting */
  }
  // Same inversion for the setup History: the provider already polls the
  // garage every few seconds, and that poll is what records a change made in
  // LMU's own garage screen while the Setups tab is shut. See garageTap.ts.
  try {
    require(
      path.join(__dirname, '..', 'dist', 'telemetry', 'garageTap.js'),
    ).setGarageSink((raw) => {
      if (setupHistory) setupHistory.observeGarage(raw);
    });
  } catch {
    /* an old dist/ without the tap: History still records from the editor */
  }
  return serverModule;
}

/**
 * Whether a failed bind means "this port is not available to us" rather than a
 * real fault. Two codes, two different causes, one answer — try another port:
 *
 *   EADDRINUSE — something else is listening there.
 *   EACCES     — nothing is listening, but Windows will not hand the port over.
 *                Usually Hyper-V/WSL2/Docker, which RESERVE contiguous blocks of
 *                ports (`netsh interface ipv4 show excludedportrange tcp`); a
 *                port inside one is refused with no process to point at. This is
 *                what a first beta tester hit on 8080 in v0.57.0, where it
 *                surfaced as the raw "listen EACCES: permission denied".
 */
function isPortUnavailable(err) {
  return /EADDRINUSE|EACCES/.test(String((err && (err.code || err.message)) || ''));
}

/**
 * Ports to try, in order, starting from the configured one.
 *
 * The small steps cover a single busy neighbour. The big jumps exist because a
 * Windows reservation is a BLOCK, routinely dozens or hundreds of ports wide —
 * walking +1, +2, +3 out of a blocked 8080 can land inside the same reservation
 * every time, which looks exactly like the app being broken.
 */
function portCandidates(configured) {
  const seen = new Set();
  return [configured, ...[1, 2, 3, 250, 1000].map((s) => configured + s), 18080, 28080].filter(
    (p) => p >= MIN_PORT && p <= MAX_PORT && !seen.has(p) && seen.add(p),
  );
}

/** Start (or restart) the telemetry server with the current settings. */
async function startServer() {
  if (starting) return;
  starting = true;
  try {
    await stopServer();
    const settings = loadSettings();
    const mod = requireServer();

    /*
     * A port the machine will not give us must not be the end of the app. The
     * overlays are served over loopback to OBS and to the in-game layer, so the
     * exact number matters only in that it has to be written down somewhere —
     * and refusing to start teaches a driver nothing except that it is broken.
     * So: take the first port that binds, then say plainly that it moved,
     * because their OBS browser sources point at the old one.
     */
    let config = null;
    let lastErr = null;
    for (const port of portCandidates(settings.httpPort)) {
      config = buildServerConfig({ ...settings, httpPort: port });
      try {
        shutdownFn = await mod.start(config);
        lastErr = null;
        break;
      } catch (err) {
        shutdownFn = null;
        lastErr = err;
        config = null;
        // Anything that is not a port problem is a real failure: report it as
        // itself rather than hiding it behind eight more attempts at the same.
        if (!isPortUnavailable(err)) break;
      }
    }
    if (lastErr) throw lastErr;
    // The ServerConfig carries the plain sliders in, but not the two per-widget
    // maps (modes and background overrides) — they have no config field and the
    // server boots them empty. Without this, a widget kept solid inside a faded
    // overlay silently rejoined the rest of the set every time the app started
    // or the port changed, until the operator touched a setting.
    applyAppearance(settings);
    applyIracingPitCommands(settings);
    status.running = true;
    status.port = config.httpPort;
    status.error = null;

    // Moving port is not an error — the app is running — but it is not silent
    // either: every OBS browser source the operator has already added points at
    // the old number and will show nothing until it is changed.
    if (config.httpPort !== settings.httpPort) {
      const moved = { ...settings, httpPort: config.httpPort };
      saveSettings(moved);
      pushSettings(moved);
      status.error =
        `This PC would not let the overlays use port ${settings.httpPort}, so they moved to ` +
        `${config.httpPort}. Everything works — but any OBS browser source you have already ` +
        `added still points at the old port. Copy the new links from the Overlays tab.`;
      console.warn(`[app] port ${settings.httpPort} unavailable — moved to ${config.httpPort}`);
    }

    connectStatusFeed(config.httpPort, config.wsPath);
    // The Peripherals worker reads the feed itself at full rate (main's
    // status feed parses at ~4 Hz, far too slow for shift lights).
    try {
      peripheralsService.setTelemetryPort(config.httpPort, config.wsPath);
      for (const h of hapticServices) h.setTelemetryPort(config.httpPort, config.wsPath);
      dashService.setTelemetryPort(config.httpPort, config.wsPath);
    } catch {
      /* not up yet */
    }
    syncOverlayWindow();
    void syncEngineer();
    console.log(`[app] server started on port ${config.httpPort}`);
  } catch (err) {
    status.running = false;
    status.feed = 'stopped';
    // A failure after the server came up must take the training layer down
    // with it, as stopServer does.
    syncTrainingLayerFenced();
    // Every port we tried was refused. Say which failure it was, because the two
    // have completely different fixes and the raw Node message ("listen EACCES:
    // permission denied 127.0.0.1:8080") tells a driver nothing at all.
    const port = loadSettings().httpPort;
    if (/EACCES/.test(err.message)) {
      status.error =
        `Windows is blocking port ${port} and the alternatives tried after it. This is usually ` +
        `Hyper-V, WSL or Docker reserving a block of ports. Set a different port in ` +
        `Settings → Server, or run "net stop winnat" then "net start winnat" in an admin ` +
        `Command Prompt to release the reservations.`;
    } else if (/EADDRINUSE/.test(err.message)) {
      status.error = `Port ${port} is already in use. Change the port and try again.`;
    } else {
      status.error = err.message;
    }
    console.error('[app] failed to start server:', err.message);
  } finally {
    starting = false;
    pushStatus();
  }
}

/** Stop the telemetry server if running. */
async function stopServer() {
  destroyOverlayWindow();
  // The panel's page is served by this server; it goes with it.
  vrOverlay.stop();
  disconnectStatusFeed();
  try {
    peripheralsService.setTelemetryPort(null);
    for (const h of hapticServices) h.setTelemetryPort(null);
    dashService.setTelemetryPort(null);
  } catch {
    /* not up yet */
  }
  if (shutdownFn) {
    try {
      await shutdownFn();
    } catch (err) {
      console.error('[app] error during shutdown:', err.message);
    }
    shutdownFn = null;
  }
  status.running = false;
  status.feed = 'stopped';
  // The training gate reads `running`, and nothing else would tell it: the
  // feed watchdog bails while the server is stopped. Without this a Stop left
  // the training window up over a dead feed, still asking for a ghost.
  syncTrainingLayerFenced();
  pushStatus();
}

/* -------------------------------------------------------------------------- */
/*  Live status feed — main process peeks at its own WS to report the state.  */
/* -------------------------------------------------------------------------- */

const NO_DATA_MS = 2500; // no frame within this window => "no-data"

const status = {
  running: false,
  port: null,
  feed: 'stopped', // 'stopped' | 'no-data' | 'demo' | 'live'
  demo: false,
  error: null,
};

let statusWs = null;
let lastFrameAt = 0;
/** Last time a status-feed frame was actually parsed (they are mostly dropped). */
let lastStateScanAt = 0;
let feedWatchTimer = null;

/* ---- Team tab feed (docs/TEAM-ENGINEER-PAGE.md Phase 1) -------------------
 * The status socket above already parses every frame; while the Team view is
 * open we also prune the latest one to a 1 Hz snapshot and push it. The tab
 * subscribes on entry and unsubscribes on exit, so with any other view active
 * this costs exactly nothing — the throttle gate below is the first line. */
let teamViewOpen = false;
let lastTeamPushAt = 0;
let lastFeedFrame = null; // newest parsed frame, so subscribe can answer instantly
const TEAM_PUSH_MS = 1000;
const { buildTeamSnapshot } = require('./team-snapshot');
const { TeamHistory, tyreProjection } = require('./team-history');
const teamCloud = require('./team-cloud');
const plannerCloud = require('./planner-cloud');
const plannerLink = require('./planner-link');
/** The stint plan, its reads and its automatic stops, is on the beta channel only. */
const stintPlanOn = () => updateState.channel === 'beta' || updateState.runningIsBeta;
const discordCloud = require('./discord-cloud');
const resultsHarvest = require('./results-harvest');
const irResultsUpload = require('./ir-results-upload');
const { createCompanion, fileStore: companionStore, isUuid } = require('./companion-cloud');
const { createBoardLink, phoneStore } = require('./board-link');
const boardState = require('./board-state');

/**
 * The race memory behind the Positions/lap-time charts and the tyre
 * projection. Fed at 1 Hz whether or not the Team tab is open — an engineer
 * opening the page on lap 40 wants laps 1–40 — and reset by its own session
 * keying. The 1 Hz gate lives here, not in the class, so the 30 Hz feed
 * costs one timestamp compare per frame.
 */
const teamHistory = new TeamHistory();
let lastHistoryFeedAt = 0;
/** History revision last sent to the renderer, so unchanged laps cost nothing. */
let lastSentHistoryRev = -1;

/**
 * The learned circuit shape, fetched from the server's own /trackmap.json
 * (the panel's CSP cannot fetch, so main forwards it over IPC). Downsampled:
 * a panel-sized map does not need 1500 points. Sent once per revision.
 */
let teamMapShape = null; // {key, revision, lengthM, points: [[x,z],...]}
let teamMapShapeFetching = false;
/** `key|revision` of the shape last pushed to the renderer — same composite
 *  identity as the fetch gate above, for the same restart-collision reason. */
let lastSentShapeId = '';
let feedHttpPort = 0;

function fetchTeamMapShape(revision) {
  if (teamMapShapeFetching || !feedHttpPort) return;
  teamMapShapeFetching = true;
  const http = require('http');
  const req = http.get(
    { host: '127.0.0.1', port: feedHttpPort, path: '/trackmap.json', timeout: 4000 },
    (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        teamMapShapeFetching = false;
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        teamMapShapeFetching = false;
        try {
          const map = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          const pts = Array.isArray(map.points) ? map.points : [];
          const step = Math.max(1, Math.ceil(pts.length / 400));
          teamMapShape = {
            key: map.key,
            revision: map.revision ?? revision,
            lengthM: map.lengthM,
            points: pts.filter((_, i) => i % step === 0).map((p) => [p[0], p[1]]),
          };
        } catch {
          /* half-written or empty — the next revision bump retries */
        }
      });
    },
  );
  req.on('error', () => {
    teamMapShapeFetching = false;
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
}

/**
 * Keep teamMapShape on the circuit `tm` is learning, and return it only when it
 * IS that circuit. Called by the Team tab's push AND the relay's collect: the
 * relay used to rely on the tab's push to fetch the shape, so a driver who
 * never opened their own Team tab (nearly every driver, mid-stint) relayed no
 * map at all — or the demo circuit, or last week's track (2026-10-15).
 */
function teamShapeFor(tm) {
  // Keyed on the CIRCUIT as well as the revision. The revision alone is a
  // per-provider-instance counter that restarts at 1, so across a server
  // restart — or the demo feed giving way to the live one — two different
  // circuits can wear the same number, and the Portimão race that exposed
  // this (2026-08-28) sat behind a cached shape from before the session
  // that the gate refused to replace: the pit wall never loaded its map.
  if (
    tm &&
    tm.ready &&
    (!teamMapShape || teamMapShape.key !== tm.key || teamMapShape.revision !== tm.revision)
  ) {
    fetchTeamMapShape(tm.revision);
  }
  return tm && teamMapShape && teamMapShape.key === tm.key ? teamMapShape : null;
}

/** Build the snapshot plus the heavy extras the renderer caches by revision. */
function teamSnapshotWithExtras(frame, now, everything) {
  const snap = buildTeamSnapshot(frame, now);
  if (!snap) return snap;
  teamShapeFor(frame.trackMap);
  snap.historyRevision = teamHistory.revision;
  if (everything || teamHistory.revision !== lastSentHistoryRev) {
    snap.history = teamHistory.state();
    lastSentHistoryRev = teamHistory.revision;
  }
  // Tiny (four subtractions over ≤5 laps) — computed every push so the tyre
  // plan is always current without the renderer owning any maths.
  snap.tyrePlan = tyreProjection(teamHistory.wear);
  if (teamMapShape) {
    const shapeId = `${teamMapShape.key}|${teamMapShape.revision}`;
    if (everything || shapeId !== lastSentShapeId) {
      snap.mapShape = teamMapShape;
      lastSentShapeId = shapeId;
    }
  }
  return snap;
}

/**
 * Everything the relay publisher needs, gathered from the feed state this file
 * owns. Called by team-cloud on its own 3 s beat; cheap when there is no frame.
 */
function collectForRelay() {
  if (!lastFeedFrame) return null;
  // Synchronous, on the main thread, once a second: a prime suspect whenever
  // the overlays hitch, so leave a breadcrumb the stall log can name.
  stallWatch.mark('relay:collect');
  try {
    const snapshot = buildTeamSnapshot(lastFeedFrame, Date.now());
    if (snapshot) snapshot.tyrePlan = tyreProjection(teamHistory.wear);
    return {
      frame: lastFeedFrame,
      snapshot,
      mapShape: teamShapeFor(lastFeedFrame.trackMap),
      history: teamHistory.state(),
    };
  } finally {
    stallWatch.mark('idle');
  }
}

/**
 * What this PC is doing, for the phone. Runs every 3 s on track, so it reads
 * only what is already in memory: no settings file, no snapshot build. The demo
 * feed counts as no sim running.
 */
function companionState() {
  const frame = status.running && status.feed === 'live' ? lastFeedFrame : null;
  const session = (frame && frame.session) || {};
  const rows = frame && Array.isArray(frame.standings) ? frame.standings : [];
  // Our own car where the sim says which it is; never the car being watched.
  const row = rows.find((r) => r && r.isOwn === true) ||
    (feedOnTrack ? rows.find((r) => r && r.isPlayer) : null) || {};
  return {
    appVersion: app.getVersion(),
    channel: betaCache ? 'beta' : 'stable',
    sim: getActiveSim(),
    simRunning: !!frame,
    onTrack: feedOnTrack,
    sessionType: session.type,
    track: session.track,
    car: row.vehicle || row.carName || row.manufacturer,
    carClass: row.carClass,
    overlaysOn: status.running,
  };
}

/** Start the phone companion. Its only disk work here is once per install. */
function startCompanion() {
  let settings = loadSettings();
  if (!settings.companionPcId) {
    settings = { ...settings, companionPcId: require('node:crypto').randomUUID() };
    saveSettings(settings);
  }
  betaCache = betaOnThisChannel(settings);
  companion = createCompanion({
    auth: authService,
    pcId: settings.companionPcId,
    enabled: settings.companion,
    store: companionStore(path.join(app.getPath('userData'), 'companion-commands.json')),
    collect: companionState,
    // …or a teammate is driving the car this PC is watching.
    isFast: () => feedOnTrack || teamCloud.isOverlayWanted(),
    setupGate: () => {
      // Installing writes files and may look for the game folder, on this
      // thread. That waits for the garage; the server offers it again.
      if (!simChosenThisRun || feedOnTrack) return 'later';
      return getActiveSim() === 'lmu'
        ? 'ready'
        : 'Switch Apex to Le Mans Ultimate on the PC, then send it again.';
    },
    installSetup: (id) => downloadCommunitySetup(id),
    overlays: {
      isOn: () => status.running,
      start: startServer,
      stop: stopServer,
      // The two gates the panel's Start button sits behind.
      blocked: () => {
        if (!billingService.entitledNow()) return 'Open Apex on the PC and sign in first.';
        return simChosenThisRun ? '' : 'Pick a sim in Apex on the PC first.';
      },
    },
    // Off track the layer is hidden, so the notice takes the race reminders'
    // route, which brings it up for as long as the notice lasts.
    notify: ({ text, dwellMs }) => sendIngameNotice({ kind: 'ok', text, dwellMs, race: !feedOnTrack }),
    speak: (text, kind) => {
      if (engineerService) engineerService.sayFromPitWall(text, kind);
    },
    note: (slug) => featureUsage.feature(slug),
    onChange: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('companion:state', state);
    },
  });
  companion.start();
}

/** Beta only for now, and the driver's own switch. */
const boardOn = (settings) => settings.buttonBoard === true && betaOnThisChannel(settings);

function boardViewOf(settings) {
  const modes = settings.widgetModes || {};
  return {
    enabled: settings.ingameEnabled === true,
    tyres: modes.tyres,
    irpit: modes.irpit,
    r3epit: modes.r3epit,
    dashPct: !!settings.speedoClassic && settings.speedoClassic.info === 'pct',
    background: settings.panelOpacity,
  };
}

/** What the buttons on a phone read. Once a second while one is open, from memory only. */
function boardStateNow() {
  const sim = simChosenThisRun ? getActiveSim() : null;
  const frame = status.running && status.feed === 'live' ? lastFeedFrame : null;
  let cursor = null;
  let irRow = '';
  try {
    if (sim === 'lmu') cursor = require('../dist/server/pitCursor.js').getCursor();
    if (sim === 'iracing' && frame && frame.player && frame.player.pitService) {
      const ir = require('../dist/server/irPitCursor.js');
      const at = ir.irPitCursorRow(frame.player.pitService);
      const row = ir.irPitCursorRows(frame.player.pitService).find((x) => x.id === at);
      irRow = row ? boardState.rowName(row.label) : '';
    }
  } catch {
    /* dist not built: those buttons just read nothing */
  }
  return {
    sim,
    onTrack: feedOnTrack,
    r: boardState.readings({
      frame, onTrack: feedOnTrack, sim, cursor, irRow, view: boardView,
      layer: { running: status.running, enabled: boardView.enabled, editing: ingameEditing, interacting: ingameInteractive },
    }),
    race: boardState.strip(frame, feedOnTrack),
  };
}

/** Start the phone's button board. Nothing connects until it is on and a phone is allowed. */
function startBoard() {
  const settings = loadSettings();
  boardView = boardViewOf(settings);
  boardLink = createBoardLink({
    auth: authService,
    pcId: settings.companionPcId,
    url: authService.SUPABASE_URL,
    apiKey: authService.SUPABASE_KEY,
    WebSocket: require('ws'),
    store: phoneStore(path.join(app.getPath('userData'), 'board-phones.json')),
    enabled: boardOn(settings),
    state: boardStateNow,
    refuse: (id) => {
      const action = boardState.BOARD_ACTIONS.has(id) ? getActions().get(id) : null;
      if (!action) return 'This PC does not have that button';
      if (!billingService.entitledNow()) return 'Open Apex on the PC and sign in first';
      if (!simChosenThisRun) return 'Pick a sim in Apex on the PC first';
      return actionOnThisSim(action) ? '' : 'Not for the game that is open';
    },
    run: runAction,
    say: boardState.sayWhy,
    onChange: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('board:state', boardForUi(state));
    },
  });
  void boardLink.start();
}
function boardForUi(state) {
  const s = state || (boardLink ? boardLink.stateForUi() : { enabled: false, connected: false, code: null, phones: [], full: false });
  return { ...s, offered: !!boardLink && !!betaCache };
}

/** The driver confirms or declines a pit call: the panel's buttons and the bound one. */
async function answerPitCall(id, answer) {
  if (!companion) return { ok: false, error: 'no pit call is waiting' };
  return companion.answer(id, answer);
}

/** Push a pruned snapshot of this frame to the Team tab, at most 1/s. */
function maybePushTeamSnapshot(frame) {
  const now = Date.now();
  // The race memory records regardless of the tab — that is its whole point.
  if (now - lastHistoryFeedAt >= TEAM_PUSH_MS) {
    lastHistoryFeedAt = now;
    try {
      teamHistory.update(frame);
    } catch {
      /* a malformed frame must never take the feed down */
    }
  }
  if (!teamViewOpen) return;
  if (now - lastTeamPushAt < TEAM_PUSH_MS) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  lastTeamPushAt = now;
  try {
    mainWindow.webContents.send('team:update', teamSnapshotWithExtras(frame, now, false));
  } catch {
    /* window mid-teardown — the next frame retries */
  }
}

/**
 * Whether the live feed currently says the driver is at the wheel — the input
 * to auto show/hide. `false` covers every way of not being on track: the sim's
 * menu/monitor/garage screens (session.onTrack === false), no session loaded
 * (the provider falls back to demo within ~2 s of the REST API going quiet),
 * the game not running at all, and the feed simply not flowing. Only a live
 * frame that does not say otherwise sets it true.
 */
let feedOnTrack = false;

/**
 * Whether the live feed says the sim is PLAYING A REPLAY (frame.session.replay,
 * THE-35). Kept apart from feedOnTrack on purpose: nobody is at the wheel of a
 * replay, so everything that keys on "driving" stays off — only the layer's
 * visibility reads this, and shows the overlays over the replay.
 */
let feedReplay = false;

function setFeedReplay(replay) {
  if (replay === feedReplay) return;
  feedReplay = replay;
  applyIngameVisibility();
}

/** Record a feed verdict and reflect a change on the in-game layer at once. */
function setFeedOnTrack(onTrack) {
  if (onTrack === feedOnTrack) return;
  feedOnTrack = onTrack;
  applyIngameVisibility();
  applyTrainingLayerVisibility();
  // Leaving the track is the moment a deferred "better ears" fetch may run,
  // and a lap upload held back while driving (lapUpload's `busy`).
  if (!onTrack) {
    maybeFetchBetterEars();
    lapUpload.offTrack();
  }
}

/**
 * Where the status feed should be connected, or null when it should not be.
 *
 * This is what makes the feed self-healing: the socket's own close/error
 * handlers redial while a target stands, and disconnectStatusFeed() clears the
 * target so a deliberate stop stays stopped. Without the redial, one dropped
 * socket silently ended the feed for the rest of the run — the watchdog then
 * read "no data" forever, and with auto show/hide on that HID THE IN-GAME
 * OVERLAYS mid-race until the operator pressed stop/start (the exact tester
 * report this fixes).
 */
let statusFeedTarget = null;
let statusFeedRedialTimer = null;
let statusFeedRedialDelay = 1000;
const STATUS_FEED_REDIAL_MAX_MS = 10_000;

function scheduleStatusFeedRedial() {
  if (!statusFeedTarget || statusFeedRedialTimer) return;
  statusFeedRedialTimer = setTimeout(() => {
    statusFeedRedialTimer = null;
    if (!statusFeedTarget) return;
    console.warn('[app] status feed down — redialling');
    dialStatusFeed();
  }, statusFeedRedialDelay);
  statusFeedRedialTimer.unref?.();
  statusFeedRedialDelay = Math.min(STATUS_FEED_REDIAL_MAX_MS, statusFeedRedialDelay * 2);
}

function connectStatusFeed(port, wsPath) {
  disconnectStatusFeed();
  statusFeedTarget = { port, wsPath };
  statusFeedRedialDelay = 1000;
  dialStatusFeed();
}

function dialStatusFeed() {
  if (!statusFeedTarget) return;
  const { port, wsPath } = statusFeedTarget;
  lastFrameAt = 0;
  feedHttpPort = port; // the Team map shape is fetched from this same server
  const url = `ws://127.0.0.1:${port}${wsPath}`;
  let sock;
  try {
    sock = new WebSocket(url);
  } catch {
    statusWs = null;
    scheduleStatusFeedRedial();
    return;
  }
  statusWs = sock;
  sock.on('open', () => {
    statusFeedRedialDelay = 1000; // a good connection resets the backoff
  });
  sock.on('close', () => {
    // Identity-guarded: a replaced socket's late close must not tear down (or
    // redial over) the one that replaced it.
    if (statusWs !== sock) return;
    statusWs = null;
    scheduleStatusFeedRedial();
  });
  sock.on('message', (data) => {
    if (statusWs !== sock) return; // a replaced socket's stragglers
    const now = Date.now();
    lastFrameAt = now; // liveness is the message arriving; it needs no content
    // Parse only when a consumer is actually due. Every consumer of this feed
    // is slow — the live/demo/on-track flags move perhaps twice a session and
    // the Team beat is 1 Hz — but the parse itself used to run at the full
    // broadcast rate: a ~20-50 KB JSON graph allocated 30-120×/s ON THE
    // ELECTRON MAIN THREAD, whose GC pauses are exactly the periodic hitch the
    // transparent in-game window cannot hide. ~4 Hz keeps every consumer
    // fresher than the 1 s no-data watchdog while shedding ~95% of the work.
    const teamDue =
      now - lastHistoryFeedAt >= TEAM_PUSH_MS ||
      (teamViewOpen && now - lastTeamPushAt >= TEAM_PUSH_MS);
    if (!teamDue && now - lastStateScanAt < 250) return; // dropped unparsed
    lastStateScanAt = now;
    try {
      const frame = JSON.parse(data.toString());
      // client.js treats connected === false as the demo/simulator feed.
      const demo = !!(frame && frame.connected === false);
      const feed = demo ? 'demo' : 'live';
      // At the wheel = a live frame whose session does not say onTrack:false.
      // Absent counts as true (a source without the channel must never hide
      // the layer); a demo frame counts as false (no session to draw over —
      // DELIBERATE demo mode is exempted inside ingameShouldBeVisible, not
      // here, so the flag keeps meaning one thing).
      setFeedOnTrack(!demo && !!(frame && (!frame.session || frame.session.onTrack !== false)));
      setFeedReplay(!demo && !!(frame && frame.session && frame.session.replay === true));
      // Push only on a genuine transition. Frames arrive at the broadcast rate
      // (up to 120/s) and the feed flag changes perhaps twice a session, so an
      // unconditional push here would be far worse than the 1 Hz churn this
      // replaced. The watchdog below owns the opposite transition (→ no-data).
      if (demo !== status.demo || feed !== status.feed) {
        status.demo = demo;
        status.feed = feed;
        pushStatus();
      }
      lastFeedFrame = frame;
      maybePushTeamSnapshot(frame);
      // Watching OUR car while a teammate drives it, so ask the relay for the
      // driving PC's own tyres and damage. A no-op on every frame where the
      // answer is unchanged; switching off is debounced (see below).
      teamCloud.setOverlayWanted(overlayWantedDebounced(watchingAnotherCar(frame), Date.now()));
      // Our own pit stops for the stint plan. Reads the frame only; anything it
      // has to send goes on its own beat. Fenced: never the feed's problem.
      try {
        plannerLink.noteFrame(frame);
      } catch {
        /* a malformed frame */
      }
      // Costs a boolean and a name lookup. All it does is record that the game
      // is up and being driven, so the results poll knows there is any point
      // spending a request — see electron/results-harvest.js.
      resultsHarvest.noteFrame(frame);
      // Which session this is decides whether the training layer runs. A
      // field read and a compare; it does work only when the answer changes.
      trainingGate.update({ session: sessionOfFrame(frame) }, now);
      // The Focus card's gate: the same, while the live coach publishes.
      focusGate.update({ session: coachSessionOfFrame(frame) }, now);
      // Whether a practice session just finished (the Practice Review). A
      // type compare and a lap-time compare per frame.
      practiceWatch.update(frame, now);
      // The live practice coach: a session-type compare per frame; its work
      // is per lap, on a worker. Fenced: it must never cost the feed a frame.
      try {
        liveCoach.update(frame, now);
      } catch {
        /* never the feed's problem */
      }
      // A string compare while Ghost HUD is wanted, nothing otherwise. Last,
      // and fenced, so it can never cost the consumers above their frame.
      try {
        trainingRefService().noteFrame(frame);
      } catch {
        /* the Training reference must never be the feed's problem */
      }
    } catch {
      /* ignore malformed frame */
    }
  });
  sock.on('error', () => {
    /* 'close' follows and owns the redial; the watchdog reports the gap */
  });

  // Watchdog: if frames stop arriving, reflect "no data" in the panel — and
  // put a silent-but-open socket down so the redial path can replace it. A
  // socket can stop delivering without ever closing (the server side wedged,
  // or the connection dying without a RST); terminate() forces the 'close'
  // that schedules the redial, so a blip costs seconds, not the session.
  //
  // Only pushes when something actually changed. It used to send unconditionally
  // every second, which re-rendered the whole panel once a second for the entire
  // time the app was open — pure churn, since the live/demo/no-data flag is the
  // only thing this timer can alter, and the socket's own message handler
  // already pushes when the feed state flips the other way.
  if (!feedWatchTimer) {
    feedWatchTimer = setInterval(() => {
      if (!status.running) return;
      const stale = lastFrameAt === 0 || Date.now() - lastFrameAt > NO_DATA_MS;
      if (stale) {
        setFeedOnTrack(false);
        setFeedReplay(false);
      }
      // A silent feed is no session; this beat is also what lets the training
      // gate's held answer run out between sessions.
      trainingGate.update(stale ? { session: null } : {}, Date.now());
      focusGate.update(stale ? { session: null } : {}, Date.now());
      // The same beat lets a silent feed end a practice session.
      if (stale) practiceWatch.update(null, Date.now());
      if (stale) {
        try {
          liveCoach.update(null, Date.now());
        } catch {
          /* never the watchdog's problem */
        }
      }
      if (stale && status.feed !== 'no-data') {
        status.feed = 'no-data';
        pushStatus();
      }
      if (stale && statusWs && lastFrameAt !== 0) {
        console.warn('[app] status feed silent on an open socket — recycling it');
        try {
          statusWs.terminate(); // its 'close' handler schedules the redial
        } catch {
          statusWs = null;
          scheduleStatusFeedRedial();
        }
      }
    }, 1000);
    feedWatchTimer.unref?.();
  }
}

/**
 * Is the camera on OUR car while a teammate drives it? LMU only. Keyed on the
 * provider's `teammateDriving` row flag (our entry, nobody here in it, the
 * sim saying a teammate is) — it used to be "the watched row is not isOwn",
 * which also fired for every stranger the camera landed on and for any frame
 * where LMU's player flag blinked, and kept the relay read running in sessions
 * where no teammate had our car at all (THE-34). The relayed rows themselves
 * are gated again, per frame, in telemetry/teammateRelay.ts.
 */
// watchingAnotherCar lives in sim-gates.js (LMU + iRacing, the publish end's list).

/**
 * On at once, off only after it has stayed off for OVERLAY_WANT_OFF_MS. Turning
 * the overlay read off clears the relayed block from the overlays, so one
 * frame without the flag would otherwise blank the widgets for the second it
 * takes the next read to land. Safe to delay: the server's gate refuses the
 * relay on its own the moment we are in the car or the camera leaves ours.
 */
const OVERLAY_WANT_OFF_MS = 3000;
let overlayWantOffSince = 0;
function overlayWantedDebounced(want, now) {
  if (want) {
    overlayWantOffSince = 0;
    return true;
  }
  if (!overlayWantOffSince) overlayWantOffSince = now;
  return now - overlayWantOffSince < OVERLAY_WANT_OFF_MS && teamCloud.isOverlayWanted();
}

function disconnectStatusFeed() {
  // A deliberate stop: drop the redial target first so no handler re-dials.
  statusFeedTarget = null;
  // No feed, no watched car: stop reading for the overlays and clear the server.
  teamCloud.setOverlayWanted(false);
  if (statusFeedRedialTimer) {
    clearTimeout(statusFeedRedialTimer);
    statusFeedRedialTimer = null;
  }
  setFeedOnTrack(false);
  setFeedReplay(false);
  // Blank the pit wall promptly rather than letting it age out: a stopped
  // server is "no data", not "data from 8 seconds ago".
  lastFeedFrame = null;
  // The cached circuit shape dies with the server that published it. A new
  // server counts its map revisions from 1 again, so a survivor here is a
  // cache the fetch gate can be fooled by — see teamSnapshotWithExtras.
  teamMapShape = null;
  lastSentShapeId = '';
  if (teamViewOpen && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.webContents.send('team:update', null);
    } catch {
      /* window mid-teardown */
    }
  }
  if (feedWatchTimer) {
    clearInterval(feedWatchTimer);
    feedWatchTimer = null;
  }
  if (statusWs) {
    try {
      statusWs.terminate();
    } catch {
      /* ignore */
    }
    statusWs = null;
  }
}

/** Status snapshot for the UI, including the in-game edit state. */
function statusForUi() {
  return { ...status, ingameEditing, vr: vrOverlay.status(), training: trainingStatusForUi() };
}

/** Push the current status object to the renderer (if the window is open). */
function pushStatus() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('status:update', statusForUi());
  }
}

/** Push the current settings to the renderer so its controls stay in sync. */
function pushSettings(settings) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings:changed', settings);
  }
}

/** Push the account state (signed in / who) to whichever page is loaded. */
function pushAuth() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('auth:changed', authStateForUi());
  }
  syncAccountGates();
}

/** Push the entitlement snapshot so the Settings card tracks billing changes. */
function pushBilling(snap) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('billing:changed', snap);
  }
  syncAccountGates();
}

/**
 * Sign-in or entitlement changed: the Peripherals services start or stop with
 * the gate (each re-reads `allowed`). Fenced: these pushes can run before the
 * services exist, and must never fail on them.
 */
function syncAccountGates() {
  try {
    peripheralsService.sync();
    for (const h of hapticServices) h.sync(loadSettings());
  } catch {
    /* not up yet */
  }
  try {
    dashService.sync();
  } catch {
    /* not up yet */
  }
}

/** Push the lap uploader's state so the Dashboard can show whether it is working. */
function pushLapSync(syncState) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('laps:sync', syncState);
  }
}

/**
 * Push the current wheel list so the bindings page tracks unplug/replug live.
 * Fired by the reader whenever an enumeration ends differently from the last
 * one — the same payload the 'wheel:devices' handler answers with.
 */
function pushWheelDevices() {
  if (mainWindow && !mainWindow.isDestroyed() && gamepad) {
    mainWindow.webContents.send('wheel:devices-changed', {
      available: gamepad.available,
      error: gamepad.failed,
      devices: gamepad.list(),
      problems: gamepad.problems,
    });
  }
}

/** Account state plus the remembered email the sign-in screen prefills with. */
function authStateForUi() {
  return { ...authService.stateForUi(), lastEmail: loadSettings().lastAuthEmail || '' };
}

/** Push the streaming-chat link state (which platforms are linked) to the panel. */
function pushChatState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('chatState:changed', chatLink.stateForUi());
  }
  // The bot's capabilities (may it type? as whom?) are derived from the link
  // state, so any link change recomputes the engine's working config too.
  try {
    streamBot.pushServerConfig();
  } catch {
    /* not initialised yet — its own init pushes */
  }
}

/** Push the stream-bot state (commands, timers, goals, budget) to the panel. */
function pushStreamBotState(state) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('streamBot:changed', state || streamBot.stateForUi());
  }
}

/**
 * Forward the bot's working config to the running server. Same staging story
 * as applyChatConfig: safe before the server exists.
 */
function applyBotConfig(cfg) {
  try {
    requireServer().setStreamBotConfig(cfg || {});
  } catch (err) {
    // Not built / not started yet — server start() seeds from the staged value.
  }
}

/**
 * Forward the chat sources to the running server, effective immediately. Safe
 * before the server is up (the require carries the value in at the next start,
 * via the staged pendingChatConfig in server/index.ts).
 */
function applyChatConfig(cfg) {
  try {
    requireServer().setChatConfig(cfg || {});
  } catch (err) {
    // Not built / not started yet — server start() seeds from the staged value.
  }
}

/**
 * Set "Show in game" and reflect it everywhere: persist, re-sync the overlay
 * window, and update the control panel.
 */
function setIngameEnabled(enabled) {
  const settings = loadSettings();
  const next = { ...settings, ingameEnabled: !!enabled };
  saveSettings(next);
  syncOverlayWindow();
  pushStatus();
  pushSettings(next);
}

/**
 * The in-game hotkey, which walks the three states the layer actually has:
 *
 *     Show ──▶ Off ──▶ Edit layout ──▶ Show ──▶ …
 *
 * One key instead of two, because the thing it replaces was worse: moving a
 * widget meant alt-tabbing out of the game to the control panel, clicking Edit
 * layout, tabbing back, dragging, and tabbing out again to finish. Laying out
 * an overlay is something you do *while looking at it over the game*, so the
 * way in has to be reachable from inside the game.
 *
 * The cost of folding three states into one key is that the trip back from Off
 * to Show goes through Edit layout — press it twice. That is the trade the
 * cycle makes: nothing is lost by passing through (a layout only changes if you
 * drag something), and the alternative is a second hotkey for a mode most
 * drivers touch once and then never again.
 *
 * Edit is skipped when there is no layer to edit — with the server stopped this
 * degrades to a plain on/off toggle rather than a mode with nothing in it.
 */
function cycleIngame() {
  // Edit → Show. Leave the mode; the layer stays where it is.
  if (ingameEditing) {
    setIngameEdit(false);
    return;
  }

  const settings = loadSettings();

  // Show → Off.
  if (settings.ingameEnabled) {
    setIngameEnabled(false);
    return;
  }

  // Off → Edit layout. The layer has to come back before it can be edited.
  setIngameEnabled(true);
  if (overlayWin && !overlayWin.isDestroyed()) setIngameEdit(true);
}

/** On or off, whatever it is now. Leaves edit mode either way. */
function setOverlaysShown(on) {
  if (on && !status.running) return { ok: false, error: 'The overlays are stopped on your PC' };
  if (ingameEditing) setIngameEdit(false);
  if (loadSettings().ingameEnabled !== on) setIngameEnabled(on);
  return { ok: true };
}

/**
 * The Look picker's state: whether to show it at all, the options and the one
 * in force — plus where the admin editor's live preview can load a widget from
 * (empty while the overlays are stopped).
 */
function skinsState() {
  const st = partnerSkins.picker(loadSettings().overlaySkin);
  return {
    ...st,
    previewBase: status.running ? baseUrl() : '',
    // The partner's own design (Settings ▸ Your overlay skin): { partner:false }
    // for everyone who is not one, and the panel then shows no trace of it.
    design: partnerSkins.designState(),
    drafting: partnerSkins.hasDraft(),
  };
}

/** Tell the panel the allowed skins (or the one in force) changed. */
function pushSkins() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    mainWindow.webContents.send('skins:changed', skinsState());
  } catch {
    /* teardown */
  }
}

/**
 * Applies the appearance settings — widget-background opacity, text scale and
 * the change glow — everywhere they are consumed, with no restart and no reload:
 *
 *   - the running server, which serves it at /appearance.json to OBS Browser
 *     Sources and browser tabs (they re-read it about once a second);
 *   - the in-game layer, pushed straight to the window so the operator sees the
 *     background fade as they drag the slider.
 *
 * Safe to call before the server is up (the require simply fails and the value
 * is picked up from the config at the next start).
 */
function applyAppearance(settings) {
  const payload = appearancePayload(settings || loadSettings());
  try {
    requireServer().setAppearance(payload);
  } catch (err) {
    // Not built / not started yet — buildServerConfig() carries the value in.
  }
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.webContents.send('ingame:appearance', payload);
  }
  // The training layer reads the same channel through the same bridge.
  const trainingWin = trainingLayer.window();
  if (trainingWin) trainingWin.webContents.send('ingame:appearance', payload);
}

/** What applyAppearance hands every consumer, built from settings `s`. */
function appearancePayload(s) {
  return {
    panelOpacity: s.panelOpacity,
    textScale: s.textScale,
    changeGlow: s.changeGlow,
    mfdAutoFade: !!s.mfdAutoFade,
    mfdScreens: s.mfdScreens || defaultSettings().mfdScreens,
    speedoClassic: normalizeSpeedoClassic(s.speedoClassic),
    // Deliberate demo mode is a preview with no session to key off, so it never
    // hides — the rule ingameShouldBeVisible applies to the in-game layer. The
    // FALLBACK to demo (LMU closed) is not exempt: the page sees connected:false
    // and hides, exactly as the in-game window does.
    obsAutoHide: !!s.obsAutoHide && !(s.forceSimulator || s.provider === 'simulator'),
    radarIconScale: s.radarIconScale,
    audioCues: s.audioCues,
    audioVolume: s.audioVolume,
    widgetModes: s.widgetModes || {},
    widgetOpacity: s.widgetOpacity || {},
    widgetTextScale: s.widgetTextScale || {},
    standings: s.standings || defaultSettings().standings,
    relative: s.relative || defaultSettings().relative,
    trackmap: normalizeTrackmap(s.trackmap),
    delta: normalizeDeltaView(s.delta),
    speedUnit: s.speedUnit === 'mph' ? 'mph' : 'kph',
    tempUnit: s.tempUnit === 'f' ? 'f' : 'c',
    skin: overlaySkinPayload(s),
  };
}

/**
 * The partner skin the overlays get, or null for Apex. Only a skin this account
 * is currently allowed (partner-skins.js) is ever sent; its logo goes to the
 * server's /skin/logo route and the skin carries that URL instead of the image.
 */
function overlaySkinPayload(s) {
  // effective(): a partner's draft while they design with "Show on my overlays
  // while I edit" on, else the chosen skin if still allowed, else Apex.
  const skin = partnerSkins.effective(s.overlaySkin);
  let logoUrl = '';
  try {
    logoUrl = requireServer().setSkinLogo(skin && skin.logo ? skin.logo.data : null) || '';
  } catch {
    // No server build yet — the skin still applies, without its logo, and the
    // next applyAppearance after start hands the logo over.
  }
  return partnerSkins.forOverlay(skin, logoUrl);
}

// An applyTuning() sat here, the telemetry-side counterpart to applyAppearance():
// live changes to what the SERVER computes rather than to how an overlay draws
// it. Its only setting was the track-limits threshold, and the geometric detector
// that used it has been retired in favour of the sim's own charges. Nothing on
// the telemetry side is operator-tunable now.

/* -------------------------------------------------------------------------- */
/*  Action registry — the vocabulary every input source binds to               */
/* -------------------------------------------------------------------------- */

/** Lazily built so it sees a working dist/ and the current settings. */
let actions = null;

/**
 * Persist a partial settings change and reflect it everywhere, the same way the
 * IPC handler does. Actions use this so a bound encoder turning the background
 * opacity behaves identically to dragging the slider in the panel.
 */
function applySettings(partial) {
  const current = loadSettings();
  const next = { ...current, ...partial };
  saveSettings(next);
  // Both of these ride the appearance channel, so either changing means the
  // overlays need re-telling.
  if (
    (partial.panelOpacity !== undefined && partial.panelOpacity !== current.panelOpacity) ||
    partial.widgetModes !== undefined ||
    partial.widgetOpacity !== undefined ||
    partial.widgetTextScale !== undefined ||
    partial.standings !== undefined ||
    partial.relative !== undefined ||
    partial.trackmap !== undefined ||
    partial.speedoClassic !== undefined ||
    partial.speedUnit !== undefined ||
    partial.tempUnit !== undefined
  ) {
    applyAppearance(next);
  }
  pushSettings(next);
  return next;
}

function getActions() {
  if (!actions) {
    const { createActions } = require('./actions');
    actions = createActions({
      loadSettings,
      applySettings,
      // The four pit-menu buttons follow the sim: LMU's MFD, or the iRacing
      // Pit panel (actions.js, server/irPitCursor).
      getActiveSim,
      // Counted here rather than inside engineer.js so the engineer module
      // stays a self-contained unit with no analytics dependency — and because
      // this is the one place BOTH routes in (a wheel button and the panel's
      // IPC) already meet.
      engineerAsk: () => {
        featureUsage.feature('action:engineer.ask');
        return getEngineer().ask();
      },
      engineerSpeak: (intent) => getEngineer().speakIntent(intent),
      cycleIngame,
      showOverlays: () => setOverlaysShown(true),
      hideOverlays: () => setOverlaysShown(false),
      toggleIngameInteract,
      refreshOverlays: () => refreshOverlays('a binding'),
      confirmPitCall: () => answerPitCall(null, 'confirmed'),
      toggleVrMfd: async () => {
        featureUsage.feature('action:vr.mfd');
        return vrOverlay.toggleMfd();
      },
      resetLayout: () => {
        const settings = loadSettings();
        saveSettings({ ...settings, ingameLayout: {} });
        if (overlayWin && !overlayWin.isDestroyed()) {
          overlayWin.webContents.send('ingame:layout-reset');
        }
      },
      /**
       * Force a wheel re-enumeration and answer with the product names found.
       * Deferred one macrotask on purpose: a wheel-bound press arrives from
       * inside the reader's own poll loop, and rescanning there would release
       * the very device array being iterated.
       */
      rescanWheels: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        const g = getGamepad();
        await g.rescan();
        syncGamepad();
        pushWheelDevices();
        return g.list().map((d) => d.product);
      },
      /** Advance a widget to its next display mode and push it to the overlays. */
      cycleWidgetMode: (widgetId) => {
        const modes = WIDGET_MODES[widgetId];
        if (!modes) return;
        const settings = loadSettings();
        const current = (settings.widgetModes || {})[widgetId] || modes[0];
        const next = modes[(modes.indexOf(current) + 1) % modes.length];
        applySettings({ widgetModes: { ...settings.widgetModes, [widgetId]: next } });
      },
    });
  }
  return actions;
}

/* -------------------------------------------------------------------------- */
/*  The race engineer (voice commands over the radio)                          */
/* -------------------------------------------------------------------------- */

let engineerService = null;

/** The service, created on first use — an operator who never enables it pays nothing. */
function getEngineer() {
  if (!engineerService) {
    const { EngineerService } = require('./engineer');
    // Packaged: the installer ships piper + whisper in resources/ (signed —
    // see electron-builder.js). Dev: scripts/stage-bundled.js fills
    // build/bundled with the same layout; without it the service falls back
    // to the userData downloads exactly as before.
    const bundledRoot = app.isPackaged
      ? process.resourcesPath
      : path.join(__dirname, '..', 'build', 'bundled');
    engineerService = new EngineerService({
      dir: path.join(app.getPath('userData'), 'piper'),
      whisperDir: path.join(app.getPath('userData'), 'whisper'),
      bundledDir: path.join(bundledRoot, 'piper'),
      bundledWhisperDir: path.join(bundledRoot, 'whisper'),
      // Packaged, the signed sidecar scripts live in resources/; in dev they
      // are run straight from the repo (engineer.js defaults to that).
      ...(app.isPackaged ? { sidecarsDir: path.join(process.resourcesPath, 'sidecars') } : {}),
      loadSettings,
      onStatus: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('engineer:status', payload);
        }
      },
      cloudAsk: (body) => authService.functionsInvoke('engineer', body, { timeoutMs: 8000 }),
      cloudBudget: () => authService.rpc('engineer_budget', {}),
      cloudRate: (id, rating) => authService.rpc('rate_engineer_call', { p_id: id, p_rating: rating }),
      // How each push-to-talk press ended (action:engineer.outcome.*) —
      // injected, like the press counter in getActions(), so engineer.js
      // keeps no analytics dependency of its own.
      noteUsage: (slug) => featureUsage.feature(slug),
      // Microphone events (which device, scans, failures) go to stalls.log,
      // the log "Report a problem" attaches — the 2026-10-23 "no microphone"
      // report had nothing to send, because the listener died silently.
      log: (line) => stallWatch.note(`ENGINEER ${line}`),
      // "Test mic": the live input level, straight to the panel's meter.
      onMicLevel: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('engineer:micLevel', payload);
        }
      },
    });
    // The live practice coach's state, for the driver's questions about the
    // session so far (liveCoachVoice.ts). Null whenever the coach is off.
    if (typeof engineerService.setLiveCoachSnapshot === 'function') {
      engineerService.setLiveCoachSnapshot(() => {
        try {
          return liveCoach.snapshot();
        } catch {
          return null;
        }
      });
    }
  }
  return engineerService;
}

/**
 * Bring the engineer in line with reality: running exactly when the feature is
 * on, the server is up, and the selected voice is actually on disk. Always a
 * stop-then-start so a voice or port change never needs its own code path.
 */
async function syncEngineer(settings) {
  const s = settings || loadSettings();
  const eng = getEngineer();
  const installed = eng.engineInstalled() && eng.voiceInstalled(s.engineerVoice);
  // LMU and iRacing (2026-11-10): the calls read generic frame fields, and the
  // iRacing ones (incidents, flags, cautions, lap-limited qualifying) come from
  // the provider's `iracing` block — telemetry/irEngineerCalls.ts. RaceRoom
  // since 2026-12-08: its `r3e.raceControl` block — r3eEngineerCalls.ts
  // (sim-gates.js ENGINEER_SIMS).
  const wanted = !!s.engineerEnabled && engineerSim(simOf(s)) && status.running && installed;
  if (eng.running) eng.stop();
  if (wanted) {
    try {
      await eng.start(status.port);
    } catch (err) {
      eng.lastError = err && err.message ? err.message : String(err);
    }
  } else if (!!s.engineerEnabled && !installed && eng.vanished(s.engineerVoice)) {
    // Downloaded before, gone now — almost always antivirus quarantine.
    // Silence here reads as a dead toggle in the field; say what happened.
    eng.lastError =
      'The voice files have gone missing since they were downloaded — antivirus ' +
      'software may have quarantined them. Restore them, or re-download the voice.';
  } else {
    eng.lastError = null;
  }
  maybeFetchBetterEars(s);
  eng.pushStatus();
}

/**
 * Start the background "better ears" (small.en) fetch if this machine still
 * needs it — never while the driver is on track, never for a driver who has
 * the engineer switched off (466 MB nobody would hear). Returns at once; the
 * service owns the download, the backoff and the status line.
 */
function maybeFetchBetterEars(settings) {
  const s = settings || loadSettings();
  if (!s.engineerEnabled) return;
  try {
    getEngineer().ensureBetterEars({ onTrack: feedOnTrack });
  } catch (err) {
    console.warn('[engineer] better ears check failed:', err && err.message ? err.message : err);
  }
}

/* -------------------------------------------------------------------------- */
/*  Wheel / controller input                                                   */
/* -------------------------------------------------------------------------- */

let gamepad = null;
/** Set while the bindings UI is waiting for the operator to press a button. */
let wheelCapture = null;

/**
 * The reader, created on first use. Polling is only started when something is
 * actually bound to a wheel button (or a capture is open), so an operator who
 * binds nothing pays no cost at all.
 */
function getGamepad() {
  if (!gamepad) {
    const { GamepadReader } = require('./gamepad');
    gamepad = new GamepadReader({
      verbose: false,
      onButton: (device, button, down) => onWheelButton(device, button, down),
      onDevicesChanged: () => pushWheelDevices(),
    });
  }
  return gamepad;
}

/** Start/stop polling to match whether any binding (or capture) needs it. */
function syncGamepad(settings) {
  const s = settings || loadSettings();
  // Polled only for what the operator has actually bound (or is binding). It
  // used to poll whenever the server was up, purely to watch the driver's own
  // aid buttons and keep an estimated TC/ABS value honest — the aids are read
  // live from the car now, so nobody has to watch the wheel to know where they
  // are set.
  const wanted = wheelCapture !== null || Object.keys(s.wheelBindings || {}).length > 0;
  if (!wanted && !gamepad) return; // never opened, nothing to do
  if (!wanted) {
    // Nothing bound and nothing being bound: let go of every controller, not
    // just stop polling. Apex must not hold a wheel it has no use for — a
    // driver who opened the bindings screen once kept their wheelbase
    // acquired for the rest of the session (testers losing LMU force
    // feedback with Apex open, 2026-12-22). Opened again on the next need.
    const g = gamepad;
    gamepad = null;
    g.close();
    return;
  }
  getGamepad().setActive(true);
}

/**
 * A wheel button changed. Only the press edge acts: a held button should fire
 * once, and an encoder detent arrives as a rapid down/up pair, so acting on the
 * release as well would double every step.
 */
function onWheelButton(device, button, down) {
  if (!down) return;

  if (wheelCapture) {
    const capture = wheelCapture;
    wheelCapture = null;
    // The label is carried with the binding because "hat 1 up" only makes sense
    // next to the device that reported it — the number alone reads as "btn 201".
    const { describeButton } = require('./gamepad');
    capture.resolve({ ok: true, device, button, label: describeButton(button) });
    syncGamepad();
    return;
  }

  // Any of an action's buttons fires it — a GT rim and a Formula rim can both
  // carry the Classic dash page button without rebinding on every rim swap.
  const { matchWheelPress } = require('./wheelBindings');
  for (const { actionId, dir } of matchWheelPress(loadSettings().wheelBindings, device, button)) {
    void runAction(actionId, dir === 'dec' ? -1 : 1);
  }
}

/** Whether a bindable action exists for the active sim (see `sims` in actions.js). */
function actionOnThisSim(action, sim = getActiveSim()) {
  return !action || !Array.isArray(action.sims) || action.sims.includes(sim);
}

/**
 * Run an action by id, putting the outcome where the driver can see it.
 *
 * A bound button is pressed with both hands on the wheel and no terminal in
 * sight, so a failure that only reaches console.warn reads as a dead button —
 * which is exactly how an unbound Pit Request key presented. Failures go to
 * the in-game layer as a transient notice, named after the action's label so
 * the message says what was pressed; successes stay silent unless the action
 * carried its own `notice`, because most of them (overlay toggle, a pit value
 * stepping) are their own feedback.
 */
async function runAction(id, dir) {
  // A binding kept from LMU mode does nothing in iRacing mode — quietly, not
  // as an in-game error on every press of a wheel button the driver has
  // since given another job in the other sim.
  if (!actionOnThisSim(getActions().get(id))) return { ok: false, reason: 'not-lmu' };
  const result = await getActions().run(id, dir);
  if (result && result.ok === false) {
    console.warn(`[action] ${id} failed: ${result.error}`);
    const action = getActions().get(id);
    sendIngameNotice({
      kind: 'error',
      text: `${(action && action.label) || id}: ${result.error || 'failed'}`,
    });
  } else if (result && result.notice) {
    sendIngameNotice({ kind: 'ok', text: result.notice });
  }
  return result;
}

/**
 * Wall-clock until which the layer stays up for a notice, 0 when nothing is
 * holding it. Only race reminders set it — bound-action feedback happens while
 * the driver is already on track, so the layer is up for that by definition.
 */
let ingameNoticeHoldUntil = 0;
let ingameNoticeTimer = null;

/** Push a transient notice to the in-game layer, if it is up to show one. */
function sendIngameNotice(notice) {
  if (!overlayWin || overlayWin.isDestroyed()) return;

  if (notice && notice.race) {
    /* Off track, the race-control banner has nothing to say ABOUT THIS DRIVER:
       with LMU's REST quiet in the lobby the provider falls back to the demo
       simulator, whose synthetic race keeps producing flags, a gantry and a
       green — and every one of those outranks a reminder, which is why the
       banner flashed up and vanished within the frame. So main, which is the
       only side that knows whether the feed is real, says when the reminder
       takes precedence. On track it stays last, under every flag. */
    notice = { ...notice, force: !feedOnTrack };
    // Match the banner's own dwell, plus a moment so the window does not go
    // down on the same tick the text clears.
    const dwell = Math.min(20000, Number(notice.dwellMs) || 8000) + 1500;
    ingameNoticeHoldUntil = Math.max(ingameNoticeHoldUntil, Date.now() + dwell);
    applyIngameVisibility();
    if (ingameNoticeTimer) clearTimeout(ingameNoticeTimer);
    ingameNoticeTimer = setTimeout(() => {
      ingameNoticeTimer = null;
      // Hand the decision straight back to auto-hide, whatever it now says.
      applyIngameVisibility();
    }, dwell + 100);
    if (typeof ingameNoticeTimer.unref === 'function') ingameNoticeTimer.unref();
  }

  overlayWin.webContents.send('ingame:notice', notice);
}

/**
 * (Re)register every keyboard binding as a GLOBAL hotkey, so it fires while the
 * sim has focus — and so a Stream Deck button, which merely injects a keystroke,
 * works through the same path with nothing Stream-Deck-specific in the app.
 *
 * Clears previous registrations first; an empty accelerator means unbound. Each
 * registration is wrapped so one invalid or already-taken accelerator can never
 * crash startup or block the rest.
 *
 * Note a global hotkey is CONSUMED: the key will not also reach LMU. Bindings
 * should therefore use keys the sim does not itself bind — surfaced in the UI.
 *
 * @returns {{registered: string[], failed: {action: string, accel: string, reason: string}[]}}
 */
/**
 * Bindings for actions this app has REMOVED, matched by id prefix.
 *
 * Deliberately an explicit list rather than "anything the registry doesn't
 * know". Half the registry is conditional — the pit actions only exist when
 * `dist/` loaded — so a sweep against the live registry would quietly delete a
 * driver's pit bindings on the one launch where a module failed to load. An
 * explicit list can only ever remove what it names.
 */
const REMOVED_ACTION_PREFIXES = [
  // Per-aid delta actions (`aid.tc`, `aid.abs`, …). The MFD cursor reaches
  // every aid, so these were redundant — and worse than redundant: nothing
  // stopped the same wheel button carrying both `aid.tc` and `pit.valueInc`,
  // which moved traction control every time the driver changed a pit value.
  'aid.',
];

/**
 * Drops bindings left behind by removed actions.
 *
 * A stale binding is not merely untidy. A global hotkey for a dead action still
 * **consumes the key** — it stops reaching the sim and does nothing in
 * exchange — and a stale wheel binding keeps firing a lookup on every press.
 * Neither is visible in the UI, because the row it belonged to is gone.
 */
function pruneRemovedBindings() {
  const isRemoved = (id) => REMOVED_ACTION_PREFIXES.some((p) => id.startsWith(p));
  const s = loadSettings();
  const actionBindings = {};
  const wheelBindings = {};
  const dropped = [];
  for (const [id, accel] of Object.entries(s.actionBindings || {})) {
    if (!isRemoved(id)) actionBindings[id] = accel;
    else if (accel) dropped.push(`${id} (key ${accel})`);
  }
  for (const [id, entry] of Object.entries(s.wheelBindings || {})) {
    if (!isRemoved(id)) wheelBindings[id] = entry;
    else dropped.push(`${id} (wheel)`);
  }
  const changed =
    Object.keys(actionBindings).length !== Object.keys(s.actionBindings || {}).length ||
    Object.keys(wheelBindings).length !== Object.keys(s.wheelBindings || {}).length;
  if (!changed) return;

  if (dropped.length > 0) {
    console.log(`[bindings] removed ${dropped.length} binding(s) for actions that no longer exist:`);
    for (const d of dropped) console.log(`  ${d}`);
  }
  saveSettings({ ...s, actionBindings, wheelBindings });
}

/**
 * Tells a held key's auto-repeat from a fresh press (applyBindings). The key
 * reader (koffi) is built on the first press, not at load.
 */
let keyIsDown = null;
const hotkeyRepeat = createRepeatGuard({
  isDown: (accel) => {
    if (!keyIsDown) keyIsDown = keyStateReader();
    return keyIsDown(accel);
  },
});

function applyBindings(settings) {
  globalShortcut.unregisterAll();
  hotkeyRepeat.reset();
  const s = settings || loadSettings();
  const result = { registered: [], failed: [] };
  const seen = new Map(); // accelerator -> first action that claimed it

  for (const [actionId, accel] of Object.entries(s.actionBindings || {})) {
    if (!accel) continue;
    // LMU's pit actions are not registered in another sim's mode, so their
    // keys stay free for the game. The binding itself is kept for switching back.
    if (simOf(s) !== 'lmu' && !actionOnThisSim(getActions().get(actionId), simOf(s))) continue;
    if (seen.has(accel)) {
      result.failed.push({
        action: actionId,
        accel,
        reason: `already bound to "${seen.get(accel)}"`,
      });
      continue;
    }
    // A held key auto-repeats through globalShortcut. A stepping action keeps
    // that (hold to scroll); a one-shot fires once per press — see
    // electron/hotkey-repeat.js for what the repeat did to the overlay hotkey.
    const action = getActions().get(actionId);
    const oneShot = !action || action.kind !== 'delta';
    try {
      const ok = globalShortcut.register(accel, () => {
        if (oneShot && !hotkeyRepeat.accept(accel, Date.now())) return;
        void runAction(actionId, 1);
      });
      if (ok) {
        seen.set(accel, actionId);
        result.registered.push(actionId);
      } else {
        result.failed.push({ action: actionId, accel, reason: 'in use by another app' });
      }
    } catch (err) {
      result.failed.push({ action: actionId, accel, reason: err.message });
    }
  }
  for (const f of result.failed) {
    console.warn(`[app] hotkey "${f.accel}" for ${f.action} not registered: ${f.reason}`);
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/*  Overlay URL helpers                                                        */
/* -------------------------------------------------------------------------- */

function baseUrl() {
  const port = status.port || loadSettings().httpPort;
  return `http://127.0.0.1:${port}`;
}

/**
 * Whether an overlay is in the in-game layer: an explicit saved choice wins,
 * otherwise the catalog default (all HUD widgets on; control pages like MFD off).
 * A never-before-seen id (new in an update) therefore takes the catalog default
 * rather than being force-enabled.
 */
function isIngame(settings, o) {
  // Off-channel is never in-game, whatever the stored toggle says. Folded in
  // here rather than at each call site because every id list that drives the
  // layer goes through this function, and a widget the panel will not show
  // must not keep drawing itself over the game.
  if (!overlayOnThisChannel(settings, o)) return false;
  if (o.id in settings.ingameOverlays) return settings.ingameOverlays[o.id] !== false;
  return o.ingameDefault !== false;
}

/** isIngame's counterpart for TRAINING_CATALOG and the training layer. */
function isTraining(settings, o) {
  if (!overlayOnThisChannel(settings, o)) return false;
  if (o.id in settings.trainingOverlays) return settings.trainingOverlays[o.id] !== false;
  return o.ingameDefault !== false;
}

/** Whether a widget id belongs to the training layer rather than the race one. */
function isTrainingWidget(id) {
  return TRAINING_IDS.includes(id);
}

/**
 * Whether a catalog entry is offered on the channel this install follows.
 *
 * Generic: an entry opts in with `gated: 'beta'` and nothing here names a
 * widget. Same rule as the panel's `followingBeta` — the beta channel chosen,
 * or a beta build running, because someone who
 * installed a beta and then set the channel back to stable is still on it
 * until the stable feed catches up.
 *
 * Not a security boundary, and not meant to be: beta releases are public on
 * GitHub and `docs/RELEASING.md` says so. It decides what is OFFERED.
 */
function overlayOnThisChannel(settings, o) {
  // An entry with `sims` is offered only for those sims (the LMU-only widgets
  // in iRacing mode). Folded in here because this is already the one choke
  // point for the Overlays cards, the in-game layer, the training layer and
  // the usage counters.
  if (Array.isArray(o.sims) && !o.sims.includes(simOf(settings))) return false;
  // `betaSims`: sims the entry is offered in on the beta channel only — the
  // coaching features on iRacing (COACHING_BETA_SIMS). Checked here, not left
  // to simOf, so promoting iRacing itself to stable cannot open them.
  if (Array.isArray(o.betaSims) && o.betaSims.includes(simOf(settings)) && !betaOnThisChannel(settings)) return false;
  // 'dash': admins and registered hardware-dash accounts only, any channel.
  if (o.gated === 'dash') return dashOverlayAllowed();
  if (o.gated !== 'beta') return true;
  return betaOnThisChannel(settings);
}

/**
 * Full catalog with per-overlay OBS URLs and enabled state for the UI. The
 * training widgets come last, carrying `group: 'training'`; for them `ingame`
 * is the training layer's switch.
 */
function overlaysForUi() {
  const settings = loadSettings();
  const base = baseUrl();
  return ALL_WIDGETS.filter((o) => overlayOnThisChannel(settings, o)).map((o) => ({
    ...o,
    enabled: settings.enabledOverlays[o.id] !== false,
    ingame: isTrainingWidget(o.id) ? isTraining(settings, o) : isIngame(settings, o),
    url: `${base}/widget.html?w=${o.id}`,
    // The widget's own background, and the global it would otherwise follow.
    // `undefined` opacity is the card's "Auto" state — it has no override, and
    // the global is what it needs to SHOW while that is true.
    opacity: settings.widgetOpacity[o.id],
    globalOpacity: settings.panelOpacity,
    // The widget's own Text size (75..200, undefined = following the global),
    // the global itself, and whether the card offers the control at all.
    textSize: settings.widgetTextScale[o.id],
    globalTextSize: settings.textScale,
    textSizeApplies: textSizeApplies(o.id),
    // Only the standings tower has one, and only its card draws the control.
    // Sent on every overlay so the card builder stays a plain map over the
    // catalog rather than a special case that has to know which id it is on.
    view: o.id === 'standings' ? settings.standings : undefined,
    // The relative panel's counterpart — just the penalty badge switch.
    relativeView: o.id === 'relative' ? settings.relative : undefined,
    // The MFD's Screens list/order/return delay, for its card's Screens editor.
    mfdScreens: o.id === 'mfd' ? settings.mfdScreens : undefined,
    // The Classic speedo's options, for its Centre dropdown.
    speedoClassic: o.id === 'speedo' ? settings.speedoClassic : undefined,
    // The track map's view settings, for its card's Sector lines dropdown.
    trackmapView: o.id === 'trackmap' ? normalizeTrackmap(settings.trackmap) : undefined,
    // The Delta bar's view settings, for its card's Sectors switch.
    deltaView: o.id === 'delta' ? normalizeDeltaView(settings.delta) : undefined,
    // The selected design for widgets that declare `designs` in the catalog —
    // absent from settings means the first (default) entry.
    design: o.designs ? settings.widgetModes[o.id] || o.designs[0].id : undefined,
  }));
}

/* -------------------------------------------------------------------------- */
/*  In-game overlay layer                                                      */
/* -------------------------------------------------------------------------- */
/*
 * ONE transparent, frameless, always-on-top window spanning the whole desktop
 * hosts every in-game widget (a single renderer process — far lighter than a
 * window per widget). While locked it is fully click-through
 * (setIgnoreMouseEvents) and non-focusable, so the game never loses input.
 * "Edit layout" re-enables mouse events so the operator can drag/resize
 * widgets on screen; placement is persisted to settings.ingameLayout.
 * The window is destroyed whenever it is not needed, freeing its renderer.
 *
 * Note: the game must run Borderless/Windowed (normal for sim racing) — an
 * exclusive-fullscreen game draws over every OS window, including this one.
 */

let overlayWin = null;
let ingameEditing = false;
let ingameInteractive = false;
// The top-edge "Edit overlays" bar (see syncEdgeBar). Up here with the other
// layer state because applyIngameMouse reads it. shown: the bar is down;
// hover: the pointer is over it (the page says so).
const edgeBarRules = createEdgeBar();
const edgeBar = { shown: false, hover: false, timer: null };
/** Who had the keyboard before edit/interact mode gave it to the layer. */
const layerFocus = createForegroundMemo();

/**
 * Every display's bounds in PHYSICAL screen pixels, and the primary's.
 *
 * `display.bounds` is in that display's OWN DIP, so on a desktop whose screens
 * do not share a Windows scaling percentage the rects cannot be compared with
 * each other, let alone unioned — see the pixel-space note in
 * electron/overlay-geometry.js for what that cost a tester. Physical pixels are
 * the one space every screen agrees on, so the union is taken there and mapped
 * into the window's space afterwards.
 *
 * Returns null when the conversion is not available — dipToScreenRect is
 * Windows-only — which puts this back on the raw DIP numbers it used before.
 * That is the correct fallback rather than a bug: the two spaces differ only
 * where scale factors do.
 */
function physicalDisplayBounds() {
  if (typeof screen.dipToScreenRect !== 'function') return null;
  try {
    const primary = screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds);
    if (!primary || !(primary.width > 0) || !(primary.height > 0)) return null;
    return {
      all: screen.getAllDisplays().map((d) => screen.dipToScreenRect(null, d.bounds)),
      primary,
    };
  } catch (e) {
    return null;
  }
}

/**
 * Where the in-game layer lives, and the geometry it lays widgets out against.
 * The maths — and the reasoning behind the coordinate space, which is what makes
 * this change invisible to everyone on one monitor — is in
 * electron/overlay-geometry.js, so it can be tested against monitor
 * arrangements nobody here owns.
 *
 * The mapping handed to it converts physical pixels into the OVERLAY WINDOW'S
 * pixels, which is what `setBounds` takes and what the page's CSS pixels are.
 * `screenToDipRect` is passed the window itself so it uses that window's scale
 * factor rather than the nearest display's — the two differ precisely on the
 * mixed-scaling desktops this exists for. Before the window is built there is
 * nothing to pass and the nearest display is the best guess going; the call
 * straight after construction gets it right, and that one is the one that sizes
 * the layer.
 *
 * `target` is the layer window being sized — the race layer unless told
 * otherwise. The training layer passes its own window, so its rectangle is in
 * ITS scale factor (the two can differ on a mixed-scaling desktop while one of
 * them is mid-resize).
 */
function overlayGeometry(target = overlayWin) {
  const phys = physicalDisplayBounds();
  if (!phys || typeof screen.screenToDipRect !== 'function') {
    return overlayGeometryFrom(
      screen.getAllDisplays().map((d) => d.bounds),
      screen.getPrimaryDisplay().bounds,
    );
  }
  const win = target && !target.isDestroyed() ? target : null;
  return overlayGeometryFrom(phys.all, phys.primary, (r) => screen.screenToDipRect(win, r));
}

/**
 * Force the layer onto the current desktop rectangle, and (unless it is still
 * loading) tell the page its new geometry.
 *
 * THIS IS NOT OPTIONAL POLISH — it is how the window gets its size at all.
 * BrowserWindow's constructor silently clamps the initial size to the PRIMARY
 * DISPLAY'S WORK AREA, and no combination of resizable/maximizable/
 * fullscreenable prevents it: asking for the 4480×1440 union of a two-monitor
 * desktop hands back 2560×1392. `setBounds` after construction is not clamped,
 * so the size in the constructor is only a starting guess and this is what makes
 * it true. Measured on Electron 33, 2026-08-06.
 *
 * That clamp had already cost us something nobody had connected: 1392 is the
 * work area, i.e. the screen less the 48px taskbar, so the layer has always been
 * a taskbar shorter than the screen it claimed to cover. Every bottom-anchored
 * widget default (tyres, pedals, damage) sat that much high, and the bottom
 * strip of the screen could not be used at all.
 *
 * Also called on display add/remove/metrics-changed, so plugging in the third
 * monitor or changing a resolution does not need the overlay toggled off and on
 * again. The bounds comparison matters there: `display-metrics-changed` fires
 * for things that leave the desktop rectangle alone — a work-area change when
 * the taskbar auto-hides, most obviously — and this window is drawn over a
 * running race, so it must not be touched for those.
 *
 * Loops because the answer can depend on where the window already is. The
 * bounds are in the window's own scale factor, and Windows takes that from
 * whichever monitor the window overlaps most — so on a desktop with mixed
 * scaling, growing the layer across a second screen can change the units the
 * rectangle was measured in, and the second pass is what asks again in the new
 * ones. Converges immediately on every rig whose screens share a scale factor,
 * which is all of them bar the mixed ones; the cap is there so a pathological
 * arrangement oscillates twice rather than forever.
 *
 * `win` is the layer window to size: the race layer by default, the training
 * layer when it passes its own.
 */
function applyOverlayGeometry({ notify = true, win = overlayWin } = {}) {
  if (!win || win.isDestroyed()) return;
  let geom = overlayGeometry(win);
  for (let pass = 0; pass < 3; pass++) {
    const cur = win.getBounds();
    const changed =
      cur.x !== geom.bounds.x ||
      cur.y !== geom.bounds.y ||
      cur.width !== geom.bounds.width ||
      cur.height !== geom.bounds.height;
    if (!changed) break;
    // The window is created non-resizable and non-movable so the operator can
    // never drag or stretch the layer itself. Windows enforces that against
    // setBounds too, so both are lifted for the width of the call.
    try {
      win.setResizable(true);
      win.setMovable(true);
      win.setBounds(geom.bounds);
    } finally {
      win.setResizable(false);
      win.setMovable(false);
    }
    geom = overlayGeometry(win);
  }
  if (notify) win.webContents.send('ingame:screens', geom.screens);
}

/**
 * Watch for the desktop changing shape. Debounced because these events arrive
 * in bursts — a single monitor being plugged in fires several — and each one
 * would otherwise re-bound the window the driver is looking through.
 */
let overlayGeometryTimer = null;
function watchDisplays() {
  const onChange = () => {
    if (overlayGeometryTimer) clearTimeout(overlayGeometryTimer);
    overlayGeometryTimer = setTimeout(() => {
      overlayGeometryTimer = null;
      applyOverlayGeometry();
      applyOverlayGeometry({ win: trainingLayer.window() });
    }, 400);
  };
  screen.on('display-added', onChange);
  screen.on('display-removed', onChange);
  screen.on('display-metrics-changed', onChange);
}

/* -------------------------------------------------------------------------- */
/*  VR headset panel (see electron/vr/ and docs/VR-OVERLAY-PLAN.md)            */
/* -------------------------------------------------------------------------- */

const vrOverlay = new VrOverlay({
  BrowserWindow,
  onChange: () => pushStatus(),
  log: (line) => console.log(line),
});

/**
 * The Peripherals tab: detects sim hardware and drives a MOZA wheel's RPM
 * lights live while Pit House is closed. Beta channel only (it was on
 * stable in 1.3.27 alone), behind the signed-in + entitled gate. All hardware work and the 30 Hz light loop run in
 * electron/peripherals/peripheralsWorker.js.
 */
function peripheralsOnThisChannel(settings) {
  // Beta-only again from 1.3.28 (Carl, 2026-12-18): stable had it in 1.3.27
  // alone. The beta channel, or a beta build: the same rule as Fuel.
  return overlayOnThisChannel(settings, { gated: 'beta' });
}

const peripheralsService = peripherals.createPeripheralsService({
  getSettings: () => loadSettings().peripherals,
  saveSettings: (slice) => saveSettings({ ...loadSettings(), peripherals: slice }),
  allowed: (settings) =>
    peripheralsOnThisChannel(settings || loadSettings()) &&
    authService.stateForUi().signedIn &&
    billingService.entitledNow(),
  log: (line) => console.log(line),
  onChange: (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('peripherals:state', state);
  },
});

/**
 * Bass shakers and pedal haptics (Peripherals tab, same gate as the lights).
 * Each rig's synth runs in its own hidden window that reads the telemetry WS
 * itself; it exists only while that rig is on or its page is open.
 * Destroyed with the main window.
 */
function createHapticService(rig) {
  const pedals = rig === 'pedals';
  return createShakerService({
    engine: pedals ? pedalEngine : shakerEngine,
    key: rig,
    channel: rig,
    createWindow: () => {
      const w = new BrowserWindow({
        show: false,
        skipTaskbar: true,
        focusable: false,
        width: 320,
        height: 200,
        title: pedals ? 'Apex pedal haptics' : 'Apex shakers',
        webPreferences: {
          preload: path.join(__dirname, 'shakers', 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          backgroundThrottling: false,
          autoplayPolicy: 'no-user-gesture-required',
        },
      });
      w.setMenu(null);
      w.loadFile(path.join(__dirname, 'shakers', 'shakers.html'), pedals ? { query: { rig: 'pedals' } } : undefined);
      return w;
    },
    getSettings: () => loadSettings()[rig],
    saveSettings: (slice) => saveSettings({ ...loadSettings(), [rig]: slice }),
    allowed: (settings) =>
      peripheralsOnThisChannel(settings || loadSettings()) &&
      authService.stateForUi().signedIn &&
      billingService.entitledNow(),
    log: (line) => console.log(line),
    onChange: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(`${rig}:state`, state);
    },
  });
}
const shakerService = createHapticService('shakers');
const pedalService = createHapticService('pedals');
const hapticServices = [shakerService, pedalService];

/** Whether this account registered the code from a hardware dash box. */
const hardwareDash = createHardwareDash();

/**
 * Who gets the full-screen dash (electron/dash/): anyone following beta, and on
 * any channel an account with a registered hardware dash. Signed in with
 * membership either way: the code unlocks the dash, not the app.
 */
function dashOffered(settings) {
  return betaOnThisChannel(settings) || hardwareDash.owned();
}

/** Whether the signed-in account is an admin (admin_whoami, cached). */
const adminStatus = createAdminStatus();

/**
 * Who gets the Dash OVERLAY (catalog gated: 'dash'): admins, and accounts
 * with a registered hardware dash — the codes admins issue are the way to
 * give someone access. Not the beta channel.
 */
function dashOverlayAllowed() {
  return adminStatus.isAdmin() || hardwareDash.owned();
}

/** The Dash overlay's gate moved: redraw the layer and the Overlays cards. */
function dashOverlayGateChanged() {
  try { syncOverlayWindow(); } catch { /* not up yet */ }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try { mainWindow.webContents.send('overlays:changed'); } catch { /* teardown */ }
  }
}

const dashService = createDashService({
  createWindow: ({ where, background }) => {
    const panel = where === 'panel';
    const w = new BrowserWindow({
      show: false,
      title: 'Apex dash',
      backgroundColor: background,
      ...(panel
        ? {
            width: 1920, height: 720, frame: false, thickFrame: false, roundedCorners: false,
            resizable: false, movable: false, skipTaskbar: true, enableLargerThanScreen: true,
            // Never takes focus: a stray touch on the panel must not pull the
            // driver out of the game.
            focusable: false,
          }
        : { width: 1152, height: 432, useContentSize: true, maximizable: false, fullscreenable: false }),
      webPreferences: {
        preload: path.join(__dirname, 'dash', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    w.setMenu(null);
    if (panel) w.setAlwaysOnTop(true, 'screen-saver');
    else w.setAspectRatio(1920 / 720);
    w.loadFile(path.join(__dirname, 'dash', 'ui', 'index.html'));
    return w;
  },
  createWorker: () => new (require('node:worker_threads').Worker)(path.join(__dirname, 'dash', 'worker.js')),
  getDisplays: () => screen.getAllDisplays(),
  getSettings: () => loadSettings(),
  saveSettings: (slice) => saveSettings({ ...loadSettings(), dash: slice }),
  allowed: (settings) =>
    dashOffered(settings) &&
    authService.stateForUi().signedIn &&
    billingService.entitledNow(),
  owned: () => hardwareDash.owned(),
  onChange: (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('dash:state', state);
  },
  log: (line) => console.log(line),
});

/** Start, retarget or stop the headset panel to match settings + server. */
function syncVr(settings) {
  const s = settings || loadSettings();
  vrOverlay.sync({
    // VR is on every channel since stable 1.3.20 (beta-only 1.2.0 → 1.3.19).
    enabled: status.running && s.vr.enabled,
    baseUrl: baseUrl(),
    // Only the widgets this sim offers (the catalog's `sims`): an MFD switched
    // on in LMU must not float in an iRacing headset.
    vr: vrForSim(s.vr, (id) => {
      const o = OVERLAY_CATALOG.find((c) => c.id === id);
      return !o || overlayOnThisChannel(s, o);
    }),
  });
  // Same rule as the desktop layer, including auto show/hide on the sim's
  // menus: a panel floating in the garage is as unwanted in VR as on screen.
  vrOverlay.setVisible(ingameShouldBeVisible(s));
}

/**
 * Tell the server whether anything will draw a ghost, so it chooses a ghost
 * lap — and reads the lap store to do it — only then.
 *
 * That is exactly "training is live" (trainingActive): Training mode, a
 * coaching sim, the server running and a practice session. Every training widget
 * chases the reference lap and nothing outside Training mode does, so a race
 * or Race mode costs the server nothing. It does NOT wait for the training
 * window or a widget switched on in it: a training widget added to OBS draws
 * from the same ghost under the same rule as the one on screen.
 * Called from onTrainingActiveChanged, so once per flip, never per sync.
 */
function syncGhostWanted(wanted) {
  try {
    if (serverModule && typeof serverModule.setGhostWanted === 'function') {
      serverModule.setGhostWanted(!!wanted);
    }
  } catch {
    /* never the layer's problem */
  }
  // The board-lap reference follows the same switch.
  try {
    trainingRefService().setWanted(wanted);
  } catch {
    /* never the layer's problem */
  }
}

/**
 * The Training reference — which lap Ghost HUD chases (your best, or a board
 * lap). Built on first use; see electron/trainingReference.js.
 */
let trainingRef = null;
function trainingRefService() {
  if (trainingRef) return trainingRef;
  trainingRef = trainingReference.create({
    userData: app.getPath('userData'),
    auth: authService,
    getServer: () => serverModule,
    getFrame: () => lastFeedFrame,
    loadChoices: () => loadSettings().trainingRefs,
    saveChoices: (map) => {
      const s = loadSettings();
      s.trainingRefs = map;
      saveSettings(s);
    },
    onChange: (status) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try {
        mainWindow.webContents.send('training:refChanged', status);
      } catch {
        /* window mid-teardown */
      }
    },
  });
  return trainingRef;
}

/** URL of the in-game layer page, carrying the enabled widget list. */
function ingameUrl(settings) {
  const ids = OVERLAY_CATALOG.filter((o) => isIngame(settings, o)).map((o) => o.id);
  return `${baseUrl()}/ingame.html?widgets=${ids.join(',')}`;
}

/** Creates/reloads/destroys the in-game window to match settings + status. */
function syncOverlayWindow() {
  const settings = loadSettings();
  // Everything that re-syncs the desktop layer re-syncs the headset panel.
  syncVr(settings);
  syncRaceLayerWindow(settings);
  // ...and the training layer, which keeps its own window and its own rules.
  // After the race layer and fenced, so nothing in it can keep the race
  // layer from being built, reloaded or closed.
  syncTrainingLayerFenced(settings);
}

/** The race half of syncOverlayWindow: the in-game window itself. */
function syncRaceLayerWindow(settings) {
  const wanted =
    status.running &&
    settings.ingameEnabled &&
    OVERLAY_CATALOG.some((o) => settings.ingameOverlays[o.id] !== false);

  if (!wanted) {
    // A deliberate stop: the next layer starts with a clean recovery record.
    layerWatch.forget();
    destroyOverlayWindow();
    return;
  }

  const url = ingameUrl(settings);
  if (overlayWin && !overlayWin.isDestroyed()) {
    // Catch a desktop that changed shape while the layer was hidden — the
    // watcher only fires while it is up.
    applyOverlayGeometry();
    if (overlayWin.ingameUrl !== url) {
      overlayWin.ingameUrl = url;
      void overlayWin.loadURL(url);
    }
    applyIngameVisibility(settings);
    return;
  }

  const { bounds } = overlayGeometry();
  overlayWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    // Born hidden; applyIngameVisibility below decides whether it appears.
    // With auto show/hide on and the driver in the menus, creating-then-hiding
    // would flash a frame of overlay over their screen.
    show: false,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    // Never steal focus from the game — mouse still works in edit mode.
    focusable: false,
    alwaysOnTop: true,
    title: 'Apex AIO (in-game)',
    webPreferences: {
      preload: path.join(__dirname, 'ingame-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Keep telemetry painting while the game window has focus.
      backgroundThrottling: false,
      // The audio cues (overlay/js/audio.js) are the point of this: Chromium
      // refuses to start an AudioContext without a user gesture, and this is a
      // click-through window over a game that nobody ever clicks — so without
      // this the one layer where a cue matters most would be the one layer that
      // stays silent. Nothing here plays media on its own; the only sound is a
      // cue a widget fires on an event the driver asked to be told about.
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  // The constructor's size is only a starting guess — Windows clamps it to the
  // primary display's work area no matter what is asked for. This is what
  // actually sizes the layer to the desktop; see applyOverlayGeometry. No
  // notify: the page has not loaded yet and fetches its own geometry at boot.
  applyOverlayGeometry({ notify: false });
  // 'screen-saver' level floats above borderless-fullscreen game windows.
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  applyIngameMouse(); // click-through unless edit/interact is already on
  applyIngameVisibility(settings); // shown now, or when the feed says on-track
  overlayWin.ingameUrl = url;
  // The layer is push-fed everything (it deliberately does no polling), so
  // every load — including the reloads triggered by a widget-list change — has
  // to be re-told the current state.
  //
  // Edit and interact are re-sent for the same reason, and it matters more than
  // it looks. A `send()` to a page that has not loaded yet is simply dropped, so
  // entering edit mode in the same breath as creating the window — which is what
  // the Off → Edit step of the hotkey cycle does — would flip every flag in the
  // main process and leave the layer itself with no handles on it. The same gap
  // let a widget-list change reload the page out of edit mode while the app
  // still believed it was in one.
  overlayWin.webContents.on('did-finish-load', () => {
    layerWatch.excuse(Date.now());
    applyAppearance();
    if (!overlayWin || overlayWin.isDestroyed()) return;
    // The layer is always drawn at 1:1. Chromium keeps zoom per host and
    // Electron saves it to disk, so a zoom set on any other 127.0.0.1 page
    // reaches this one. Older builds left the VR panel's 2x zoom there (see
    // the partition note in electron/vr/index.js). Resetting on every load
    // also repairs a machine that still has that zoom saved.
    overlayWin.webContents.setZoomFactor(1);
    overlayWin.webContents.send('ingame:edit', ingameEditing);
    overlayWin.webContents.send('ingame:interact', ingameInteractive);
    // A reload under a bar that was down: the page comes back without it, and
    // the hover it reported is gone with the old document.
    if (edgeBar.hover) {
      edgeBar.hover = false;
      applyIngameMouse();
    }
    sendEdgeBar();
  });
  watchLayerRenderer(overlayWin);
  layerWatch.excuse(Date.now());
  void overlayWin.loadURL(url);
  // Only the window this handler was attached to may clear the slot: a
  // recovery destroys one layer and builds the next in the same breath, and a
  // late 'closed' from the old one must not null out its replacement.
  const win = overlayWin;
  // A gap across a hidden spell is not a stall (layerDiagnosis.resume).
  overlayWin.on('show', () => {
    if (overlayWin === win) layerDiagnosis.resume();
  });
  overlayWin.on('closed', () => {
    if (overlayWin !== win && overlayWin !== null) return;
    overlayWin = null;
    ingameInteractive = false;
    if (ingameEditing) setIngameEdit(false);
    syncEdgeBar();
  });
  // The top-edge bar watches the cursor for as long as this layer lives.
  syncEdgeBar(settings);
}

/* -------------------------------------------------------------------------- */
/*  In-game layer: frozen-renderer recovery (see electron/layer-watch.js)     */
/* -------------------------------------------------------------------------- */

const layerWatch = createLayerWatch();
const layerDiagnosis = createLayerDiagnosis();
/** How often the layer's paint reports are checked. Two clock reads a tick. */
const LAYER_WATCH_TICK_MS = 2000;
let layerWatchTimer = null;

/**
 * Renderer-level failures of the layer, which until now went unanswered: a
 * crashed or killed renderer left a dead transparent window on screen until
 * Stop/Start. Each is written to stalls.log so the next log says which of
 * these, if any, was the freeze.
 */
function watchLayerRenderer(win) {
  const wc = win.webContents;
  wc.on('render-process-gone', (_evt, details) => {
    const reason = (details && details.reason) || 'unknown';
    stallWatch.note(`LAYER renderer gone reason=${reason} exit=${details && details.exitCode}`);
    if (reason === 'clean-exit' || win.isDestroyed()) return;
    layerWatch.excuse(Date.now());
    try {
      wc.reload();
    } catch {
      recreateOverlayWindow('renderer gone, reload refused');
    }
  });
  wc.on('unresponsive', () => stallWatch.note('LAYER renderer unresponsive'));
  wc.on('responsive', () => stallWatch.note('LAYER renderer responsive again'));
}

/** What Stop/Start did by hand: a new window, a new renderer, a new surface. */
function recreateOverlayWindow(why) {
  stallWatch.note(`LAYER recreated (${why})${layerProcessContext()}`);
  layerDiagnosis.reset();
  destroyOverlayWindow();
  syncOverlayWindow();
}

/**
 * The "Refresh overlays" button and its bindable action: the layer half of
 * Stop/Start, without stopping the server or the feed. Logged, because every
 * press is a freeze the automatic recovery did not catch in time — and counted,
 * because how often drivers reach for it across the fleet is the one number
 * that says whether the freeze is actually gone.
 */
function refreshOverlays(source) {
  if (!overlayWin || overlayWin.isDestroyed()) return false;
  featureUsage.feature('action:overlay.refresh');
  // A hand refresh is not a failed recovery; it must not spend the budget.
  layerWatch.forget();
  recreateOverlayWindow(`by hand, from ${source}`);
  return true;
}

/**
 * The layer renderer's and the GPU process's CPU and memory, for the LAYER
 * lines. `not drawing` with the GPU process pinned and `not drawing` with it
 * idle are different faults, and the page cannot see either. Read when a line
 * is being written, and on the watch tick so the CPU share covers ~2 s rather
 * than everything since the last line.
 */
function layerProcessContext(win = overlayWin, label = 'layer') {
  try {
    const metrics = app.getAppMetrics();
    const pid = win && !win.isDestroyed() ? win.webContents.getOSProcessId() : 0;
    const gpu = metrics.find((m) => m.type === 'GPU');
    const rend = metrics.find((m) => m.pid === pid);
    const part = (name, m) =>
      m
        ? ` ${name}=${Math.round(m.cpu.percentCPUUsage)}%/${Math.round((m.memory.workingSetSize || 0) / 1024)}MB`
        : ` ${name}=none`;
    return part('gpu', gpu) + part(label, rend);
  } catch {
    return '';
  }
}

/**
 * Once per session: which GPU and driver drew the layer, and whether Chromium
 * is compositing on it at all. Freezes that follow one driver version, or a
 * machine where GPU compositing has been blocklisted, only show up across
 * several testers' logs if every log says which one it came from.
 */
function noteGpuOnce() {
  if (noteGpuOnce.done) return;
  noteGpuOnce.done = true;
  let compositing = '?';
  try {
    compositing = app.getGPUFeatureStatus().gpu_compositing;
  } catch {
    /* reported as ? */
  }
  app
    .getGPUInfo('basic')
    .then((info) => {
      const d = (info && info.gpuDevice && info.gpuDevice.find((g) => g.active)) ||
        (info && info.gpuDevice && info.gpuDevice[0]) || {};
      const hex = (n) => (typeof n === 'number' ? `0x${n.toString(16)}` : '?');
      stallWatch.note(
        `GPU vendor=${hex(d.vendorId)} device=${hex(d.deviceId)} driver=${d.driverVersion || '?'} compositing=${compositing}`,
      );
    })
    .catch(() => stallWatch.note(`GPU info unavailable compositing=${compositing}`));
}

/** Main's own feed is flowing, so the layer has frames it ought to be drawing. */
function layerFeedLive(now) {
  return status.running && lastFrameAt !== 0 && now - lastFrameAt < NO_DATA_MS;
}

/**
 * How long after the GPU process goes before the layers are rebuilt: long
 * enough for a display-driver reset to finish (Explorer was still hung on the
 * compositor 11 s after the 2026-10-14 reset), and inside the layer watch's
 * QUIET_MS grace so it does not reload the old window first.
 */
const GPU_REBUILD_SETTLE_MS = 8000;

function startLayerWatch() {
  if (layerWatchTimer) return;
  noteGpuOnce();
  ipcMain.on('ingame:health', (evt, r) => {
    if (!overlayWin || overlayWin.isDestroyed() || evt.sender !== overlayWin.webContents) return;
    if (!r || typeof r !== 'object') return;
    const now = Date.now();
    if (r.painted > 0) layerWatch.painted(now);
    const lines = layerDiagnosis.report(now, r, {
      visible: overlayWin.isVisible(),
      feedLive: layerFeedLive(now),
    });
    if (lines.length) {
      const ctx = layerProcessContext();
      for (const line of lines) stallWatch.note(line + ctx);
    }
  });
  layerWatchTimer = setInterval(() => {
    if (!overlayWin || overlayWin.isDestroyed()) return;
    // Primes the CPU counters (see layerProcessContext); the result is unused.
    try {
      app.getAppMetrics();
    } catch {
      /* context is a nicety */
    }
    const now = Date.now();
    const verdict = layerWatch.check({
      now,
      visible: overlayWin.isVisible(),
      loading: overlayWin.webContents.isLoading(),
      feedLive: layerFeedLive(now),
    });
    if (verdict.action === 'ok') return;
    const quiet = `no paint for ${verdict.quietMs}ms with the feed live`;
    if (verdict.action === 'give-up') {
      stallWatch.note(`LAYER still frozen after repeated recoveries (${quiet}) — leaving it`);
    } else if (verdict.action === 'reload') {
      stallWatch.note(`LAYER reloaded (${quiet})${layerProcessContext()}`);
      layerDiagnosis.reset();
      overlayWin.webContents.reload();
    } else {
      recreateOverlayWindow(`${quiet}, again soon after a reload`);
    }
  }, LAYER_WATCH_TICK_MS);
  if (layerWatchTimer.unref) layerWatchTimer.unref();
}

function destroyOverlayWindow() {
  if (ingameEditing) setIngameEdit(false);
  ingameInteractive = false;
  if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy();
  overlayWin = null;
  stopEdgeBar();
}

/**
 * Auto show/hide: whether the layer should be ON SCREEN right now. Distinct
 * from `wanted` in syncOverlayWindow, which decides whether the layer should
 * EXIST — the window lives for the whole time the sim might come back (so a
 * menu visit costs a hide/show, not a renderer teardown and page reload), and
 * this decides whether it is currently drawn.
 *
 *   - Edit / interact mode always shows: both exist to be used while looking
 *     at the layer, and edit is reachable from the control panel while the
 *     driver is sitting in the menus.
 *   - Auto off = the pre-auto behaviour: visible whenever it exists.
 *   - Deliberate demo mode (forced simulator, or the simulator chosen as the
 *     provider) is a preview with no session to key off, so it always shows.
 *     The FALLBACK to demo — LMU stopped answering — keeps auto in force;
 *     that distinction is why this checks settings rather than the feed flag.
 *   - Otherwise the feed decides: live frames whose session says the driver
 *     is at the wheel (see setFeedOnTrack).
 *
 * The desktop race layer also steps aside while training is live
 * (raceLayerShouldBeVisible): one layer on screen at a time. VR has no
 * training layer, so the headset keeps this rule alone.
 */
function ingameShouldBeVisible(settings) {
  if (ingameEditing || ingameInteractive) return true;
  /* A race reminder is the one thing the layer has to show while the driver is
     NOT on track — five minutes out they are in the lobby or the garage, which
     is precisely when auto-hide has the window down. Delivering the banner to
     a hidden window was the first version of this and it reached nobody: the
     voice landed, the visual did not. So a reminder lifts auto-hide for as long
     as it is on screen, and not a second longer. */
  if (Date.now() < ingameNoticeHoldUntil) return true;
  const s = settings || loadSettings();
  if (!s.ingameAutoHide) return true;
  if (s.forceSimulator || s.provider === 'simulator') return true;
  // A replay on screen (THE-35): nobody is driving, but the overlays are
  // what the viewer is watching it with.
  return feedOnTrack || feedReplay;
}

/**
 * Whether training is live, for the race layer. Called from paths that can run
 * before the training gate below is constructed (a `const`, so touching it
 * early would throw): that early answer is "no training".
 */
function trainingLiveForRaceLayer() {
  try {
    return trainingActive();
  } catch {
    return false;
  }
}

/**
 * The desktop race layer: ingameShouldBeVisible, except that it is hidden
 * while training is live (Training mode, in a practice or test session).
 * Carl, 2026-11-03: in training the race overlays don't show, in a race the
 * training ones don't. Edit and interact mode still show it — the driver
 * asked to look at it.
 */
function raceLayerShouldBeVisible(settings) {
  if (ingameEditing || ingameInteractive) return true;
  if (trainingLiveForRaceLayer()) return false;
  return ingameShouldBeVisible(settings);
}

/** Reflect the visibility rules on the layer window (and VR), if there is one. */
function applyIngameVisibility(settings) {
  vrOverlay.setVisible(ingameShouldBeVisible(settings));
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const want = raceLayerShouldBeVisible(settings);
  if (want === overlayWin.isVisible()) return;
  // showInactive, never show: the window is non-focusable and must not take
  // input from the game even for the moment it appears.
  if (want) {
    layerWatch.excuse(Date.now());
    overlayWin.showInactive();
  } else overlayWin.hide();
}

/* -------------------------------------------------------------------------- */
/*  In-game layer: time on screen, per widget                                 */
/* -------------------------------------------------------------------------- */

/**
 * How often the in-game layer's time on screen is credited to its widgets.
 *
 * A minute, deliberately. The number this feeds is "hours on screen over the
 * last 30 days", which a second's resolution would not improve, and the tick
 * runs on the same main thread that composites every overlay frame — the one
 * place in this app where a needless timer has already cost real stalls (see
 * electron/stall-watch.js). One cheap visibility check a minute is the whole
 * cost.
 *
 * It also means the worst rounding error is 60 seconds per layer session,
 * always in the direction of under-reporting.
 */
const INGAME_USAGE_TICK_MS = 60 * 1000;

let ingameUsageTimer = null;

/**
 * Credit a minute of screen time to every widget in the in-game set, whenever
 * the layer is genuinely up.
 *
 * "Genuinely up" means the window exists AND is visible — not merely that the
 * driver armed the layer. With auto show/hide on (the default) the layer is
 * hidden on every one of the sim's own screens, and counting armed time would
 * report a widget as having been watched through an eight-hour garage session
 * it was never once drawn in.
 */
function startIngameUsageTicker() {
  if (ingameUsageTimer) return;
  ingameUsageTimer = setInterval(() => {
    creditTrainingScreenTime(INGAME_USAGE_TICK_MS / 1000);
    try {
      if (!overlayWin || overlayWin.isDestroyed() || !overlayWin.isVisible()) return;
      const settings = loadSettings();
      if (!settings.ingameEnabled) return;
      const ids = OVERLAY_CATALOG.filter((o) => isIngame(settings, o)).map((o) => o.id);
      featureUsage.overlaysOnScreen(ids, INGAME_USAGE_TICK_MS / 1000);
    } catch {
      /* a counter must never be the thing that stops the layer */
    }
  }, INGAME_USAGE_TICK_MS);
  if (ingameUsageTimer.unref) ingameUsageTimer.unref();
}

/**
 * Derives the window's mouse/focus state from the edit + interact flags. The
 * layer captures the mouse (and becomes focusable, so text fields and dropdowns
 * work) whenever either mode is active; otherwise it is fully click-through and
 * non-focusable so the game keeps all input.
 */
function applyIngameMouse() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const active = ingameEditing || ingameInteractive;
  if (active || edgeBar.hover) {
    // Over the top-edge bar the window takes the click (it lands on the bar)
    // but stays non-focusable below, so the sim keeps the keyboard and is
    // never deactivated by it.
    overlayWin.setIgnoreMouseEvents(false);
  } else if (edgeBar.shown) {
    // The bar is down: still click-through, but mouse moves are forwarded so
    // the page can tell when the pointer reaches the bar. Only while the bar
    // is shown — on Windows forwarding is a system-wide low-level mouse hook,
    // which is not something to leave running through a race.
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
  } else {
    overlayWin.setIgnoreMouseEvents(true);
  }
  try {
    overlayWin.setFocusable(active);
  } catch (e) {
    /* setFocusable unsupported here — mouse capture still works */
  }
}

/** Locks/unlocks the layer for on-screen editing and tells both windows. */
function setIngameEdit(editing) {
  const was = ingameEditing;
  ingameEditing = !!editing;
  // One layer in edit mode at a time: the two windows overlap, and handles on
  // both would leave the driver dragging whichever happened to be on top.
  if (ingameEditing && trainingLayer.editing()) setTrainingEdit(false);
  // The top-edge bar is a way IN; edit mode has its own toolbar up there.
  hideEdgeBar();
  if (overlayWin && !overlayWin.isDestroyed()) {
    // Keyboard handoff, the bargain interact mode has always taken. On the
    // way in the layer takes the focus, so the overlay hotkey that leaves
    // edit mode is pressed into OUR window rather than the sim's: whether a
    // global hotkey reaches us at all while a sim is in front is up to that
    // sim's own keyboard handling (the 2026-12 iRacing report: "the hotkey
    // doesn't take me out of edit, I have to click Done"). On the way out
    // the window that had the foreground gets it back — before this nobody
    // did, and the sim sat without a keyboard until it was clicked (see
    // electron/foreground.js).
    if (ingameEditing && !was) layerFocus.remember(overlayWin);
    else if (!ingameEditing && was && !ingameInteractive) layerFocus.restore(overlayWin);
    applyIngameMouse();
    // Editing forces the layer on screen even when auto show/hide has it
    // hidden (laying out from the sim's menus must work); leaving edit mode
    // hands the decision back.
    applyIngameVisibility();
    if (ingameEditing && !was) {
      try {
        overlayWin.focus();
      } catch {
        /* best-effort focus handoff */
      }
    }
    overlayWin.webContents.send('ingame:edit', ingameEditing);
  }
  pushStatus();
}

/**
 * Interact mode: make the whole in-game layer clickable + focusable so its
 * widgets (Fuel Planner setup, fuel-ratio buttons, MFD…) can be operated over
 * the running game, then handed back. Distinct from edit mode — no drag/resize,
 * the widgets' own controls receive the clicks (see overlay/js/ingame.js).
 */
function setIngameInteract(on) {
  const was = ingameInteractive;
  ingameInteractive = !!on;
  hideEdgeBar();
  if (overlayWin && !overlayWin.isDestroyed()) {
    // Note who had the keyboard before the layer takes it, and give it back
    // on the way out (electron/foreground.js) — blur() alone hands it to no
    // window at all on Windows.
    let handedBack = false;
    if (ingameInteractive && !was && !ingameEditing) layerFocus.remember(overlayWin);
    else if (!ingameInteractive && was && !ingameEditing) handedBack = layerFocus.restore(overlayWin);
    applyIngameMouse();
    applyIngameVisibility(); // same forcing rule as edit mode
    // Focus the layer so keyboard input (Race min, etc.) works; release on exit
    // so the sim regains input. blur() only when the hand-back above did not
    // happen: on a window that is no longer active it would push the
    // foreground on to whatever sits under the layer instead.
    try {
      if (ingameInteractive) overlayWin.focus();
      else if (!ingameEditing && !handedBack) overlayWin.blur();
    } catch (e) {
      /* best-effort focus handoff */
    }
    overlayWin.webContents.send('ingame:interact', ingameInteractive);
  }
  pushStatus();
}

/** Hotkey handler: ensure the layer exists, then flip interact mode. */
function toggleIngameInteract() {
  syncOverlayWindow();
  setIngameInteract(!ingameInteractive);
}

/* -------------------------------------------------------------------------- */
/*  In-game layer: the "Edit overlays" bar at the top edge                    */
/* -------------------------------------------------------------------------- */
/*
 * Mouse to the middle of the main screen's top edge, and a small bar slides
 * down from there with an "Edit overlays" button. The rules for when it shows
 * are in electron/edge-bar.js; this is the plumbing.
 *
 * The layer is click-through and cannot see the mouse, so main reads the
 * cursor position on a slow tick, and only while the bar could show at all:
 * the setting on, the layer up and visible, not already editing or
 * interacting. That is one GetCursorPos every EDGE_BAR_TICK_MS on the main
 * thread — chosen over the alternative, forwarding mouse moves to the page
 * all the time, because on Windows forwarding is a system-wide low-level
 * mouse hook, and a main thread that stalls (see electron/stall-watch.js)
 * would stall every mouse movement on the PC with it. Forwarding is switched
 * on only while the bar is actually down (applyIngameMouse), for the page to
 * notice the pointer arriving on it; while it is over the bar the window takes
 * the click, without ever becoming focusable, so the sim is not deactivated.
 */

/** How often the cursor is read while the bar could show. */
const EDGE_BAR_TICK_MS = 150;

/**
 * Whether the bar may show right now. The switch itself is not read here:
 * the tick only runs while it is on (syncEdgeBar), and reading settings means
 * a disk read — not something to do seven times a second on the main thread.
 */
function edgeBarAllowed() {
  return (
    !!overlayWin &&
    !overlayWin.isDestroyed() &&
    overlayWin.isVisible() &&
    !ingameEditing &&
    !ingameInteractive
  );
}

function sendEdgeBar() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const s = loadSettings();
  overlayWin.webContents.send('ingame:edgebar', {
    shown: edgeBar.shown,
    // Shown on the bar so the hotkey is learnt from it — '' when unbound.
    hotkey: (s.actionBindings && s.actionBindings['overlay.toggle']) || '',
  });
}

/** Put the bar away now (edit/interact started, layer going, setting off). */
function hideEdgeBar() {
  edgeBarRules.step({ now: Date.now(), allowed: false });
  if (!edgeBar.shown && !edgeBar.hover) return;
  edgeBar.shown = false;
  edgeBar.hover = false;
  applyIngameMouse();
  sendEdgeBar();
}

function edgeBarTick() {
  try {
    if (!overlayWin || overlayWin.isDestroyed()) {
      stopEdgeBar();
      return;
    }
    const allowed = edgeBarAllowed();
    const verdict = edgeBarRules.step({
      now: Date.now(),
      cursor: allowed ? screen.getCursorScreenPoint() : null,
      area: allowed ? screen.getPrimaryDisplay().bounds : null,
      hover: edgeBar.hover,
      allowed,
    });
    if (verdict === 'show') {
      edgeBar.shown = true;
      applyIngameMouse();
      sendEdgeBar();
    } else if (verdict === 'hide') {
      edgeBar.shown = false;
      edgeBar.hover = false;
      applyIngameMouse();
      sendEdgeBar();
    }
  } catch {
    /* a cursor read must never be the thing that stops the layer */
  }
}

function stopEdgeBar() {
  if (edgeBar.timer) clearInterval(edgeBar.timer);
  edgeBar.timer = null;
  hideEdgeBar();
}

/**
 * Run the cursor tick while the layer exists and the setting is on. Called
 * when the layer window is built and closed and when the switch moves; the
 * tick itself skips the read while the bar is not allowed (hidden layer,
 * edit or interact mode).
 */
function syncEdgeBar(settings) {
  const s = settings || loadSettings();
  const want = s.ingameEdgeBar !== false && !!overlayWin && !overlayWin.isDestroyed();
  if (!want) {
    stopEdgeBar();
    return;
  }
  if (edgeBar.timer) return;
  edgeBar.timer = setInterval(edgeBarTick, EDGE_BAR_TICK_MS);
  if (edgeBar.timer.unref) edgeBar.timer.unref();
}

/* -------------------------------------------------------------------------- */
/*  Training layer (electron/trainingGate.js + electron/trainingLayer.js)    */
/* -------------------------------------------------------------------------- */
/*
 * Training widgets get their own window, built only while Training mode is on,
 * the sim is a coaching sim, the server runs and the sim is in practice. The
 * race layer above knows nothing of it: the only shared pieces are the
 * geometry functions (passed this window) and the bridge (ingame-preload.js),
 * whose messages main routes by sender — see `layerOf` in registerIpc.
 */

/* -------------------------------------------------------------------------- */
/*  Practice Review (docs/PRACTICE-REVIEW-PLAN.md, phase 1)                   */
/* -------------------------------------------------------------------------- */
/*
 * electron/practiceSession.js decides when a practice session the driver
 * actually drove has finished. Here: snapshot the lap they were chasing while
 * they chase it, and when the session ends write the review's record, say so
 * on the in-game layer, and leave it pending for the Review tab to open the
 * next time the app is looked at. Never a window popped over the sim.
 */

/** Where each session's review record lives: `<userData>/practice-reviews/`. */
function practiceReviewsDir() {
  return path.join(app.getPath('userData'), 'practice-reviews');
}

/**
 * The file a session's record is kept in. A session id is `<ISO time>~<track
 * key>` and Windows will not take the colons, so every character outside
 * `[A-Za-z0-9._-]` becomes `_`. The id itself is inside the file as
 * `sessionKey`, so nothing has to reverse this.
 */
function practiceReviewFileOf(sessionId) {
  let key;
  try {
    // The loader's own naming, so writer and reader cannot drift apart.
    key = require(path.join(__dirname, '..', 'dist', 'telemetry', 'practiceReviewLoad.js')).sessionFileKey(sessionId);
  } catch {
    key = String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_');
  }
  return path.join(practiceReviewsDir(), key + '.json');
}

/** The lap being chased this session, as `/ghost.json` serves it, or null. */
let practiceTarget = null;
/** The review waiting to be opened: `{ sessionId, at, track, laps, bestLapSec }` or null. */
let pendingPracticeReview = null;
/** How long after an end the lap log is read: the last lap's record lands a moment after the line. */
const PRACTICE_END_SETTLE_MS = 4000;

/**
 * Snapshot the ghost the server is publishing, if it is the lap the frame says
 * is being chased. Read from the same module instance the in-process server
 * publishes through, so this is the exact body `/ghost.json` serves.
 */
function snapshotPracticeTarget(sourceLapId) {
  try {
    const ghostLap = require(path.join(__dirname, '..', 'dist', 'telemetry', 'ghostLap.js'));
    const lap = ghostLap.getPublishedGhost();
    if (!lap) return;
    const columns = ghostLap.ghostJson(lap);
    if (!columns) return;
    if (sourceLapId && columns.lapId && columns.lapId !== sourceLapId) return;
    practiceTarget = {
      kind: 'chased',
      label: String(columns.label || ''),
      lapId: String(columns.lapId || sourceLapId || ''),
      lapSec: Number(columns.lapSec) || 0,
      columns,
    };
  } catch (err) {
    console.warn('[practice] could not snapshot the chased lap:', err.message);
  }
}

function loadPendingPracticeReview() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(practiceReviewsDir(), 'pending.json'), 'utf8'));
    pendingPracticeReview = raw && typeof raw.sessionId === 'string' && raw.sessionId ? raw : null;
  } catch {
    pendingPracticeReview = null;
  }
}

/** Set or clear the pending review, on disk too (it outlives an app restart), and tell the panel. */
function setPendingPracticeReview(next) {
  pendingPracticeReview = next;
  const file = path.join(practiceReviewsDir(), 'pending.json');
  try {
    if (next) {
      fs.mkdirSync(practiceReviewsDir(), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(next), 'utf8');
    } else {
      fs.rmSync(file, { force: true });
    }
  } catch (err) {
    console.warn('[practice] could not save the pending review:', err.message);
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('review:pendingChanged', next);
  }
}

/**
 * The lap-log session a finished practice session became: same track, of a
 * practice type, overlapping the time it was watched. Newest wins.
 */
function findPracticeSessionId(ended) {
  const review = require(path.join(__dirname, '..', 'dist', 'telemetry', 'stintReview.js'));
  const from = Date.parse(ended.startedAt) - 60_000;
  const to = Date.parse(ended.endedAt) + 120_000;
  const track = String(ended.track || '').toLowerCase();
  const rows = review.listSessions(undefined, 40) || [];
  let best = null;
  for (const s of rows) {
    if (s.sessionType !== 'practice' && s.sessionType !== 'testday') continue;
    const a = Date.parse(s.startedAt);
    const b = Date.parse(s.endedAt);
    if (!(b >= from && a <= to)) continue;
    if (track && s.track && String(s.track).toLowerCase() !== track) continue;
    if (!best || Date.parse(best.endedAt) < b) best = s;
  }
  return best;
}

function finishPracticeSession(ended) {
  let summary = null;
  try {
    summary = findPracticeSessionId(ended);
  } catch (err) {
    console.warn('[practice] lap log unreadable at session end:', err.message);
  }
  // The snapshot is only this session's target if it is the lap the session
  // ended chasing. A session that never chased anything has none — it is
  // measured against its own best — whatever an earlier session left here.
  if (ended.ghostLapId && (!practiceTarget || practiceTarget.lapId !== ended.ghostLapId)) {
    snapshotPracticeTarget(ended.ghostLapId); // still published just after the session
  }
  const target =
    ended.ghostLapId && practiceTarget && practiceTarget.lapId === ended.ghostLapId ? practiceTarget : null;
  if (!summary) {
    // The lap log has not shown the session (yet). Keep the target anyway,
    // under the frame's own track and class and the time it ended: the loader
    // finds a snapshot by content when the name does not match — see
    // findSnapshot in practiceReviewLoad.ts. No notice: there is nothing to open.
    console.warn(`[practice] ${ended.laps} lap(s) at ${ended.track} ended, but no logged practice session matches`);
    if (target) {
      try {
        fs.mkdirSync(practiceReviewsDir(), { recursive: true });
        fs.writeFileSync(
          practiceReviewFileOf(`${ended.startedAt}~${ended.track}`),
          JSON.stringify({
            v: 1,
            track: ended.track,
            car: ended.car,
            carClass: ended.carClass,
            trackLengthM: Number(target.columns.trackLengthM) || 0,
            startedAt: ended.startedAt,
            endedAt: ended.endedAt,
            target,
          }),
          'utf8',
        );
      } catch (err) {
        console.warn('[practice] could not write the review record:', err.message);
      }
    }
    practiceTarget = null;
    return;
  }
  const record = {
    v: 1,
    sessionKey: summary.id,
    track: summary.track || ended.track,
    car: summary.car || ended.car,
    carClass: summary.carClass || ended.carClass,
    trackLengthM: target && target.columns ? Number(target.columns.trackLengthM) || 0 : 0,
    startedAt: summary.startedAt,
    endedAt: summary.endedAt,
    target,
  };
  try {
    fs.mkdirSync(practiceReviewsDir(), { recursive: true });
    fs.writeFileSync(practiceReviewFileOf(summary.id), JSON.stringify(record), 'utf8');
  } catch (err) {
    console.warn('[practice] could not write the review record:', err.message);
  }
  const laps = summary.laps || ended.laps;
  const bestSec = summary.bestMs ? summary.bestMs / 1000 : ended.bestLapSec;
  let best = '';
  try {
    const { formatLapTime } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'raceLog.js'));
    if (bestSec > 0) best = ` · best ${formatLapTime(bestSec)}`;
  } catch {
    /* the notice reads fine without it */
  }
  sendIngameNotice({
    kind: 'ok',
    // Through race control's banner when it is on the layer, which main holds
    // visible off track — the driver is in the menus when this fires.
    race: true,
    text: `Practice review ready — ${laps} lap${laps === 1 ? '' : 's'}${best}`,
    dwellMs: 20000,
  });
  setPendingPracticeReview({
    sessionId: summary.id,
    at: new Date().toISOString(),
    track: record.track,
    laps,
    bestLapSec: bestSec || null,
  });
  practiceTarget = null;
}

/**
 * The sims the coaching features run in — the Practice tab, the live coach,
 * the training layer and Review's Coach sub-tab. Each needs a trace on every
 * lap and a lap clock the ghost can ride: LMU (REST + shared memory),
 * RaceRoom (`$R3E` world positions, r3e/r3eLaps.ts) and iRacing, whose laps
 * carry a driven line dead-reckoned from body velocity and yaw and fitted onto
 * the learned map after the lap (iracing/irLapTrace.ts) — about five laps in
 * six; the rest are studied by distance alone. iRacing has no live world
 * position, so Ghost HUD is not offered there.
 */
const COACHING_SIMS = Object.freeze(['lmu', 'r3e', 'iracing']);

/**
 * Coaching sims on the beta channel only (Carl, 2026-12-29: iRacing coaching
 * starts on beta). overlayOnThisChannel's `betaSims`.
 */
const COACHING_BETA_SIMS = Object.freeze(['iracing']);

/**
 * Whether the Practice tab, its reviews and notices, the habits and the live
 * practice coach run. Beta-only from 1.3.8 (Carl, 2026-10-13) until stable
 * 1.3.27 (Carl, 2026-12-17): every channel now, in the coaching sims only.
 * The name is kept: coach-ipc, habits-ipc and the live coach all take it.
 */
function practiceOnThisChannel(settings) {
  // The coaching sims: the Practice tab and the live coach read the lap
  // traces and the lap at the line, which LMU and RaceRoom both give.
  return overlayOnThisChannel(settings, { sims: COACHING_SIMS, betaSims: COACHING_BETA_SIMS });
}

const practiceWatch = createPracticeWatch({
  onGhost: (g) => snapshotPracticeTarget(g.sourceLapId),
  onEnded: (ended) => {
    if (!practiceOnThisChannel(loadSettings())) return;
    const t = setTimeout(() => finishPracticeSession(ended), PRACTICE_END_SETTLE_MS);
    if (typeof t.unref === 'function') t.unref();
  },
  onLap: (lap) => liveCoach.onLap(lap),
});

/**
 * The live practice coach (electron/live-coach.js): after each practice lap,
 * one line on the radio about the corner costing the most and the in-game
 * Focus card (`player.coach`). Practice and test days only, the
 * Engineer tab's switch. Measuring runs on a worker thread.
 */
let coachIpcApi = null; // coach-ipc.js register(): { askAi }
const liveCoachMeasurer = require('./live-coach-measure').createWorkerClient({
  reviewDir: () => practiceReviewsDir(),
  log: (line) => stallWatch.note(line),
});
const liveCoach = require('./live-coach').createLiveCoach({
  loadSettings,
  betaOk: (settings) => practiceOnThisChannel(settings),
  currentSession: () => practiceWatch.current(),
  // What the Practice tab will measure against: the chased lap, when the
  // snapshot is the lap the session is chasing; else the session's own best.
  target: (lap) => (lap.ghostLapId && practiceTarget && practiceTarget.lapId === lap.ghostLapId ? practiceTarget : null),
  measure: (req) => liveCoachMeasurer.measure(req),
  // The lap at the line, when this build's server hands it over (else the lap log).
  lapAtLine: () => !!(serverModule && typeof serverModule.setLapCompleteListener === 'function'),
  verify: (req) => liveCoachMeasurer.verify(req),
  say: (text, meta) =>
    !!(engineerService && engineerService.running && typeof engineerService.sayTiered === 'function' && engineerService.sayTiered(text, meta)),
  dropHeld: (kinds) => {
    if (engineerService && typeof engineerService.dropHeld === 'function') engineerService.dropHeld(kinds);
  },
  publish: (overlay) => {
    if (serverModule && typeof serverModule.setLiveCoach === 'function') serverModule.setLiveCoach(overlay);
  },
  askAi: (req) => (coachIpcApi ? coachIpcApi.askAi(req) : Promise.resolve({ ok: false, error: 'coach not registered' })),
  log: (line) => stallWatch.note(line),
});

const trainingGate = createTrainingGate();

/**
 * The live coach's Focus card (trainingfocus) has a gate of its own, so a
 * driver in Race mode who is practising — chasing nothing — still sees the
 * corner the coach is on. Same rules as the training gate (channel, server up,
 * practice or test day, 10 s hold), with "the Focus card is switched on" for
 * the mode and "the live coach is publishing `player.coach`" folded into the
 * session (trainingGate.js `coachSessionOfFrame`). It only ever opens the
 * training layer with the Focus card alone on it; it does not make
 * trainingActive() true, so no ghost lap is chosen and no other training
 * widget draws. See trainingWindowPlan.
 */
const focusGate = createTrainingGate();

const trainingLayer = createTrainingLayer({
  BrowserWindow,
  preload: path.join(__dirname, 'ingame-preload.js'),
  applyGeometry: (opts) => applyOverlayGeometry(opts),
  // Nearest-display guess, as for the race layer: there is no window yet.
  initialBounds: () => overlayGeometry(null).bounds,
  appearance: () => appearancePayload(loadSettings()),
  feedLive: layerFeedLive,
  log: (line) => stallWatch.note(line),
  processContext: (win) => layerProcessContext(win, 'training'),
  onChange: () => pushStatus(),
});

/** Training mode: every channel since stable 1.3.27, in the coaching sims. */
function trainingOnThisChannel(settings) {
  // The coaching sims; which widgets each sim gets is TRAINING_CATALOG's `sims`.
  return overlayOnThisChannel(settings, { sims: COACHING_SIMS, betaSims: COACHING_BETA_SIMS });
}

/** Whether the training overlays are running right now. */
function trainingActive() {
  return trainingGate.state().active;
}

/**
 * Hear training switch on and off: `fn(active)` on every change, never on a
 * repeat. Returns the unsubscribe. The seam for work that should only happen
 * while training is live, so it costs nothing in a race.
 */
function onTrainingActiveChanged(fn) {
  return trainingGate.subscribe((next, prev) => {
    if (next.active !== prev.active) fn(next.active);
  });
}

// The window follows the gate; the panel's status line follows the reason too.
onTrainingActiveChanged(() => syncTrainingWindow());
// …and the race layer steps aside while training is live (and back after).
onTrainingActiveChanged(() => applyIngameVisibility());
// …and the Focus card's gate.
focusGate.subscribe((next, prev) => {
  if (next.active !== prev.active) syncTrainingWindow();
});
// The ghost lap is chosen while, and only while, training is live — window or
// no window, so a training widget in OBS has one as well.
onTrainingActiveChanged((active) => syncGhostWanted(active));
trainingGate.subscribe(() => pushStatus());

/**
 * Feed the gate the inputs that come from settings and the server, then make
 * the window match. Called from syncOverlayWindow, so everything that re-syncs
 * the race layer re-syncs this one too.
 */
function syncTrainingLayer(settings) {
  const s = settings || loadSettings();
  const was = trainingActive();
  const wasFocus = focusGate.state().active;
  trainingGate.update(
    {
      mode: !!s.trainingMode,
      beta: trainingOnThisChannel(s),
      running: !!status.running,
    },
    Date.now(),
  );
  focusGate.update(
    {
      // Training mode only (Carl, 2026-11-03): Race mode shows race overlays
      // alone. The coach still talks on the radio in Race mode.
      mode: !!s.trainingMode && trainingIds(s).includes('trainingfocus'),
      beta: trainingOnThisChannel(s),
      running: !!status.running,
    },
    Date.now(),
  );
  // A flip has already re-synced the window through the subscribers above.
  if (trainingActive() === was && focusGate.state().active === wasFocus) syncTrainingWindow(s);
}

/**
 * syncTrainingLayer for callers with work of their own to finish — the race
 * layer, the server's start and stop. A training fault is logged to
 * stalls.log and goes no further: it must never be the reason they stop.
 */
function syncTrainingLayerFenced(settings) {
  try {
    syncTrainingLayer(settings);
  } catch (err) {
    stallWatch.note(`TRAINING sync failed: ${(err && err.message) || err}`);
  }
}

/** Training widgets switched on for the training layer. */
function trainingIds(settings) {
  return TRAINING_CATALOG.filter((o) => isTraining(settings, o)).map((o) => o.id);
}

/**
 * The training page. It reads the ordinary /ws feed — a measured 30 Hz is
 * enough once the widget interpolates, and a feed of its own would be more
 * work on this thread. Should one ever be wanted, `&path=/ws/training` is the
 * whole change: overlay/js/client.js already honours `path`.
 */
function trainingUrl(ids) {
  return `${baseUrl()}/training.html?layer=training&widgets=${ids.join(',')}`;
}

/**
 * On screen right now? The race layer's auto show/hide, read the same way
 * (ingameShouldBeVisible) minus what is the race layer's own business: Show in
 * game, interact mode and race reminders — and demo mode's always-show, since
 * training never runs on demo frames (trainingGate.js). Edit mode is handled
 * inside the layer.
 */
function trainingShouldBeVisible(s) {
  if (!s.ingameAutoHide) return true;
  return feedOnTrack;
}

/**
 * Whether the training window should exist, and with which widgets.
 *
 * Training live (trainingActive) with any widget on: the window, every widget
 * switched on — as always. The one exception is the Focus card: it shows only
 * what the live coach publishes, so on its own it does not open the window
 * just because Training mode is on; it waits for the coach (focusGate), as it
 * does in Race mode. In Race mode the coach's gate opens the window with the
 * Focus card ALONE on it. Pure over the two gates and the switches.
 */
function trainingWindowPlan(s) {
  const ids = trainingIds(s);
  const focusOn = ids.includes('trainingfocus');
  if (trainingActive() && ids.some((id) => id !== 'trainingfocus')) return { wanted: true, ids };
  if (focusOn && focusGate.state().active) return { wanted: true, ids: ['trainingfocus'] };
  return { wanted: false, ids };
}

function syncTrainingWindow(settings) {
  const s = settings || loadSettings();
  const plan = trainingWindowPlan(s);
  trainingLayer.sync({
    wanted: plan.wanted,
    url: trainingUrl(plan.ids),
    visible: trainingShouldBeVisible(s),
  });
}

/** Auto show/hide moved. Free when there is no training window. */
function applyTrainingLayerVisibility() {
  if (!trainingLayer.window()) return;
  // Called from setFeedOnTrack between the race layer and the better-ears
  // fetch: a training fault must not cost either of them.
  try {
    trainingLayer.setVisible(trainingShouldBeVisible(loadSettings()));
  } catch (err) {
    stallWatch.note(`TRAINING visibility failed: ${(err && err.message) || err}`);
  }
}

/** Edit the training layout. Leaves race edit mode first — one at a time. */
function setTrainingEdit(on) {
  if (on && ingameEditing) setIngameEdit(false);
  trainingLayer.setEditing(on);
  pushStatus();
}

/** Persist the training page's placement — ingame:layoutSave's training half. */
function saveTrainingLayout(layout) {
  const settings = loadSettings();
  const merged = { ...settings.trainingLayout };
  for (const o of TRAINING_CATALOG) {
    const entry = normalizeLayoutEntry(layout[o.id]);
    if (entry) merged[o.id] = entry;
  }
  saveSettings({ ...settings, trainingLayout: merged });
  return true;
}

/** The training toolbar's Reset: this layer's placements only. */
function resetTrainingLayout() {
  const settings = loadSettings();
  saveSettings({ ...settings, trainingLayout: {} });
  const win = trainingLayer.window();
  if (win) win.webContents.send('ingame:layout-reset');
  return true;
}

/** A training card's "Reset position" — ingame:layoutCentre for this layer. */
function centreTrainingWidget(id) {
  const settings = loadSettings();
  const win = trainingLayer.window();
  const entry = normalizeLayoutEntry(
    centredLayoutEntry(overlayGeometry(win).screens, settings.trainingLayout[id]),
  );
  if (!entry) return false;
  saveSettings({ ...settings, trainingLayout: { ...settings.trainingLayout, [id]: entry } });
  if (win) win.webContents.send('ingame:layout-centre', { id, entry });
  return true;
}

/** The usage counters' minute, for the training layer (see the race ticker). */
function creditTrainingScreenTime(seconds) {
  try {
    const win = trainingLayer.window();
    if (!win || !win.isVisible()) return;
    const ids = trainingWindowPlan(loadSettings()).ids;
    if (ids.length) featureUsage.overlaysOnScreen(ids, seconds);
  } catch {
    /* a counter must never be the thing that stops the layer */
  }
}

/**
 * Is Chromium compositing in software? A transparent window the size of the
 * desktop is far dearer that way, and the training layer is a second one — so
 * the Training tab says so. Same reading noteGpuOnce logs.
 */
function gpuCompositingIsSoftware() {
  try {
    const c = String(app.getGPUFeatureStatus().gpu_compositing || '');
    return c.includes('software') || c.startsWith('disabled') || c.startsWith('unavailable');
  } catch {
    return false;
  }
}

/** The Training tab's status line, delivered with every status push. */
function trainingStatusForUi() {
  const g = trainingGate.state();
  return {
    active: g.active,
    // 'live' | 'channel' | 'race-mode' | 'stopped' | 'session' | 'no-session'
    reason: g.reason,
    sessionType: g.sessionType,
    windowOpen: !!trainingLayer.window(),
    editing: trainingLayer.editing(),
    softwareCompositing: gpuCompositingIsSoftware(),
  };
}

/* -------------------------------------------------------------------------- */
/*  Pace scoring                                                              */
/* -------------------------------------------------------------------------- */

/**
 * The sim a board or lap-list request is about, from the renderer.
 *
 * A whitelist rather than a pass-through: the league's boards exist for LMU,
 * iRacing (migration 0047) and RaceRoom (0051) only, and anything else —
 * absent, misspelt, a value from a newer renderer — is LMU, which is what every
 * call meant before iRacing support and what an installed client still sends.
 * iRacing's boards are beta only, with the rest of iRacing (sims.js
 * BETA_SIMS): off beta an 'iracing' request reads LMU's, though no stable
 * panel shows the tab that would ask.
 */
const BOARD_SIMS = ['lmu', 'iracing', 'r3e'];
function boardSim(value) {
  if (!BOARD_SIMS.includes(value)) return 'lmu';
  return SIM_FACTS.isOffered(value, betaOnThisChannel(loadSettings())) ? value : 'lmu';
}

/**
 * Score one lap against the reference table and shape it for the renderer.
 *
 * Extracted because three surfaces now score laps — the Leaderboard's own-bests
 * list, the Dashboard's week bests, and a clicked row on a league board — and
 * they must agree to the decimal. A second copy of this shaping would be a
 * second definition of what "103.2%" means, which is the kind of drift nobody
 * notices until two cards on the same screen disagree.
 *
 * `input` carries whatever layout hints the caller has. A board row has only
 * the track's name and length; a local lap also knows the sim's scene name and
 * the declared config. Fewer hints is not an error — it just makes an ambiguous
 * layout more likely, and `scoreLap` says so rather than guessing.
 */
function paceRowFor(ref, input) {
  const row = {
    track: input.track,
    carClass: input.carClass,
    car: input.car,
    lapMs: input.lapMs,
  };
  const scored = ref.scoreLap({
    track: input.track,
    trackConfig: input.trackConfig,
    simTrackName: input.simTrackName,
    trackLengthM: input.trackLengthM,
    carClass: input.carClass,
    car: input.car,
    lapMs: input.lapMs,
  });
  if (!scored.ok || !scored.score) {
    return { ...row, ok: false, reason: scored.reason, detail: scored.detail };
  }
  return {
    ...row,
    ok: true,
    percent: scored.score.percent,
    bandId: scored.score.bandId,
    bandLabel: scored.score.bandLabel,
    refMs: scored.score.refMs,
    layoutName: scored.score.layoutName,
    // The circuit as the reference table names it, which is not always what the
    // sim called it — and a layout on its own ("Grand Prix") says nothing
    // without the venue in front of it.
    circuitName: scored.score.circuitName,
    // How the layout was identified. `'only'` means the circuit has just one
    // layout in the table, which is what lets the UI drop a meaningless
    // "· Grand Prix" from a single-layout venue.
    via: scored.score.via,
    sheetClass: scored.score.sheetClass,
    assumed: scored.score.assumed,
  };
}

/**
 * A reviewed session's pace against the reference: its average clean lap, its
 * best, and each stint's average, all through {@link paceRowFor} so the Review
 * tab's 102.4% is the same 102.4% the Dashboard would print for that lap.
 *
 * The AVERAGE is the point. A best lap says what you can do once; the average
 * as a percentage of the reference says what you did all session, and the gap
 * between the two dots on the bar is consistency measured in pace rather than
 * in seconds. Stint averages show whether that held or faded.
 *
 * A wet session is not scored, for the reason `laps:pace` gives: the sheet's
 * times are dry laps, and a percentage against them in the rain is a number
 * with no meaning in a band that implies one.
 */
function sessionPaceFor(ref, session) {
  if (!session || !session.stats) return null;
  // Ohne Speed's sheet is LMU lap times: an iRacing session at a circuit whose
  // name and length match an LMU layout must not be scored against it.
  if (!scoresReferencePace(session)) return null;
  const wet = session.stints.some((st) => st.laps.some((l) => l.wet));
  if (wet) return { wet: true, average: null, best: null, stints: [] };
  const known = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const score = (lapMs) =>
    known(lapMs)
      ? paceRowFor(ref, {
          track: session.track,
          trackConfig: session.trackConfig,
          simTrackName: session.simTrackName,
          trackLengthM: session.trackLengthM,
          carClass: session.carClass,
          car: session.car,
          lapMs: Math.round(lapMs),
        })
      : null;
  return {
    wet: false,
    average: score(session.stats.averageMs),
    best: score(session.stats.bestMs),
    stints: session.stints.map((st) => score(st.stats.averageMs)),
    // The sheet's own date, so the credit line can say how current it is.
    updated: (ref.referenceCredit && ref.referenceCredit()?.updated) || null,
  };
}

/* -------------------------------------------------------------------------- */
/*  IPC — the safe API the control panel calls (see preload.js)               */
/* -------------------------------------------------------------------------- */

/**
 * Channels that only mean anything with Le Mans Ultimate: its install folder,
 * its controls file, the shared-memory plugin, the live garage, the results
 * files and replays, its daily races. In iRacing mode the panel hides every
 * control that calls them; this is the backstop, so a stray call answers
 * `{ ok:false, reason:'not-lmu' }` instead of scanning the disk for a game the
 * driver is not running.
 */
// review:racelogs / review:racelog answer in iRacing mode too, from the
// iRacing race log (telemetry/iracing/irRaceLog.ts); the car picker and the
// replay jump stay LMU's.
const LMU_ONLY_IPC =
  /^(?:lmu:|lmuBind:|plugin:|setup:|setuplib:togame$|review:racelogPick$|review:replay|schedule:dailies$)/;

/**
 * `ipcMain`, with LMU_ONLY_IPC's handlers gated on the active sim. Everything
 * else passes straight through, so registerIpc reads exactly as it did.
 */
function simGatedIpcMain() {
  const target = ipcMain;
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'handle') {
        return (channel, fn) =>
          t.handle(
            channel,
            LMU_ONLY_IPC.test(channel)
              ? (...args) =>
                  getActiveSim() === 'lmu'
                    ? fn(...args)
                    : { ok: false, reason: 'not-lmu', error: 'Le Mans Ultimate only', races: [] }
              : fn,
          );
      }
      const v = t[prop];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}

/**
 * Swap the active sim. Saves it (and "Remember my choice"), restarts the
 * telemetry server on the new sim's provider, starts or stops the LMU-only
 * background services, re-registers hotkeys (LMU's pit actions come and go),
 * and loads the panel fresh with `?sim=` so every tab boots knowing the sim.
 *
 * From the panel with the same sim (only "Remember" changed) nothing restarts.
 */
async function chooseSim(req) {
  const sim = req && SIMS.includes(req.sim) ? req.sim : null;
  if (!sim) return { ok: false, error: 'unknown sim' };
  const current = loadSettings();
  // iRacing is beta only (sims.js BETA_SIMS); the chooser and the sim menu do
  // not offer it off beta, and this refuses it if anything asks anyway.
  if (!SIM_FACTS.isOffered(sim, betaOnThisChannel(current))) {
    return { ok: false, error: `${SIM_FACTS.label(sim)} is on the beta channel only: switch Updates to Beta in Settings to use it.` };
  }
  const changed = simOf(current) !== sim;
  const next = { ...current, sim };
  if (req && typeof req.remember === 'boolean') next.simRemember = req.remember;
  saveSettings(next);
  pushSettings(next);
  const onPanel =
    !!mainWindow &&
    !mainWindow.isDestroyed() &&
    /index\.html(?:[?#].*)?$/.test(mainWindow.webContents.getURL() || '');
  const firstChoice = !simChosenThisRun;
  simChosenThisRun = true;
  if (!changed && onPanel && !firstChoice) return { ok: true, sim, reloaded: false };
  console.log(`[app] sim → ${sim}${changed ? ' (switched)' : ''}`);
  syncLmuServices();
  applyBindings(next);
  loadPage('panel');
  if (changed || !status.running) void startServer();
  return { ok: true, sim, reloaded: true };
}

function registerIpc() {
  // Shadows the module's ipcMain for every handler below — see simGatedIpcMain.
  // eslint-disable-next-line no-shadow
  const ipcMain = simGatedIpcMain();

  ipcMain.handle('app:getState', () => ({
    settings: loadSettings(),
    overlays: overlaysForUi(),
    combinedUrl: `${baseUrl()}/`,
    status: statusForUi(),
    // The running build, straight from the packaged package.json. Shown in the
    // top bar so a user reporting a bug can say which version they are on
    // without hunting through Add/Remove Programs.
    appVersion: app.getVersion(),
    sim: getActiveSim(),
  }));

  // The active sim, for the chooser (which one to preselect) and the panel's
  // sim chip. The panel itself also has it synchronously from `?sim=`.
  ipcMain.handle('sim:get', () => {
    const s = loadSettings();
    // `sims`: the ones to offer (the chooser's cards, the sim menu), without
    // iRacing off beta. `sim` is the effective one, never a sim not offered.
    return {
      sim: simOf(s),
      sims: SIM_FACTS.offeredSims(betaOnThisChannel(s)),
      remember: !!s.simRemember,
      chosen: simChosenThisRun,
    };
  });
  ipcMain.handle('sim:choose', (_evt, req) => chooseSim(req));

  ipcMain.handle('settings:update', async (_evt, partial) => {
    const current = loadSettings();
    const next = { ...current };
    if (partial && typeof partial === 'object') {
      if (partial.httpPort !== undefined) {
        next.httpPort = clamp(partial.httpPort, MIN_PORT, MAX_PORT, current.httpPort);
      }
      if (partial.updateRateHz !== undefined) {
        next.updateRateHz = clamp(partial.updateRateHz, MIN_HZ, MAX_HZ, current.updateRateHz);
      }
      if (typeof partial.forceSimulator === 'boolean') {
        next.forceSimulator = partial.forceSimulator;
      }
      if (partial.enabledOverlays && typeof partial.enabledOverlays === 'object') {
        next.enabledOverlays = { ...current.enabledOverlays, ...partial.enabledOverlays };
      }
      if (typeof partial.ingameEnabled === 'boolean') {
        next.ingameEnabled = partial.ingameEnabled;
      }
      if (typeof partial.ingameAutoHide === 'boolean') {
        next.ingameAutoHide = partial.ingameAutoHide;
      }
      if (typeof partial.obsAutoHide === 'boolean') {
        next.obsAutoHide = partial.obsAutoHide;
      }
      if (typeof partial.ingameMagneticDock === 'boolean') {
        next.ingameMagneticDock = partial.ingameMagneticDock;
      }
      if (typeof partial.ingameEdgeBar === 'boolean') {
        next.ingameEdgeBar = partial.ingameEdgeBar;
      }
      if (partial.ingameOverlays && typeof partial.ingameOverlays === 'object') {
        next.ingameOverlays = { ...current.ingameOverlays, ...partial.ingameOverlays };
      }
      if (typeof partial.trainingMode === 'boolean') {
        next.trainingMode = partial.trainingMode;
      }
      // Same shape as ingameOverlays, but only training ids, only booleans: a
      // race widget id here would be a switch nothing reads.
      if (partial.trainingOverlays && typeof partial.trainingOverlays === 'object') {
        next.trainingOverlays = { ...current.trainingOverlays };
        for (const id of TRAINING_IDS) {
          if (typeof partial.trainingOverlays[id] === 'boolean') {
            next.trainingOverlays[id] = partial.trainingOverlays[id];
          }
        }
      }
      // Merged widget by widget, field by field, so a slider can send just its
      // own number (see mergeVr).
      if (partial.vr && typeof partial.vr === 'object') {
        next.vr = mergeVr(current.vr, partial.vr);
      }
      if (typeof partial.ingameToggleShortcut === 'string') {
        next.ingameToggleShortcut = normalizeShortcut(
          partial.ingameToggleShortcut,
          current.ingameToggleShortcut,
        );
      }
      if (typeof partial.sponsorsEnabled === 'boolean') {
        next.sponsorsEnabled = partial.sponsorsEnabled;
      }
      if (partial.sponsorIntervalSec !== undefined) {
        next.sponsorIntervalSec = clamp(partial.sponsorIntervalSec, 3, 120, current.sponsorIntervalSec);
      }
      if (partial.panelOpacity !== undefined) {
        next.panelOpacity = clamp(partial.panelOpacity, 0, 100, current.panelOpacity);
      }
      // These two were missing from this handler while the control panel has
      // been sending both since they were added: the Text size slider and the
      // Change glow switch wrote to a key nothing here copied into `next`, so
      // they were saved nowhere and pushed nowhere.
      if (partial.textScale !== undefined) {
        next.textScale = clamp(partial.textScale, 75, 200, current.textScale);
      }
      if (typeof partial.changeGlow === 'boolean') {
        next.changeGlow = partial.changeGlow;
      }
      if (typeof partial.mfdAutoFade === 'boolean') {
        next.mfdAutoFade = partial.mfdAutoFade;
      }
      // Merged field by field, so the panel's list editor and its return-delay
      // dropdown can each send just their own part.
      if (partial.mfdScreens && typeof partial.mfdScreens === 'object') {
        next.mfdScreens = normalizeMfdScreens({ ...current.mfdScreens, ...partial.mfdScreens });
      }
      if (typeof partial.iracingPitCommands === 'boolean') {
        next.iracingPitCommands = partial.iracingPitCommands;
      }
      if (typeof partial.iracingPitPerTyre === 'boolean') {
        next.iracingPitPerTyre = partial.iracingPitPerTyre;
      }
      // Per-widget background overrides, merged key by key so a card can send
      // just its own widget. `null` is the documented "hand this one back to the
      // global slider" value — an override has to be removable, and a merge
      // alone could only ever add.
      if (partial.widgetOpacity && typeof partial.widgetOpacity === 'object') {
        const merged = { ...current.widgetOpacity };
        for (const [id, value] of Object.entries(partial.widgetOpacity)) {
          if (value === null || value === undefined) delete merged[id];
          else merged[id] = clamp(value, 0, 100, 100);
        }
        next.widgetOpacity = normalizeWidgetOpacity({ widgetOpacity: merged });
      }
      // Per-widget Text size, merged the same way: `null` hands the widget back
      // to the global Text size slider.
      if (partial.widgetTextScale && typeof partial.widgetTextScale === 'object') {
        const merged = { ...current.widgetTextScale };
        for (const [id, value] of Object.entries(partial.widgetTextScale)) {
          if (value === null || value === undefined) delete merged[id];
          else merged[id] = clamp(value, 75, 200, 100);
        }
        next.widgetTextScale = normalizeWidgetTextScale({ widgetTextScale: merged });
      }
      // Per-widget mode/design choices, merged key by key so a card can send
      // just its own widget. `null` removes the entry (back to the default).
      // Until this branch existed only the hotkey/wheel action path could write
      // widgetModes — a panel dropdown's update arrived here and was silently
      // dropped on the floor.
      if (partial.widgetModes && typeof partial.widgetModes === 'object') {
        const merged = { ...current.widgetModes };
        for (const [id, value] of Object.entries(partial.widgetModes)) {
          if (value === null || value === undefined) delete merged[id];
          else merged[id] = value;
        }
        next.widgetModes = normalizeWidgetModes({ widgetModes: merged });
      }
      // Standings composition, merged field by field so the panel can send one
      // number without restating the other four.
      if (partial.standings && typeof partial.standings === 'object') {
        next.standings = normalizeStandings({
          standings: { ...current.standings, ...partial.standings },
        });
      }
      if (partial.relative && typeof partial.relative === 'object') {
        next.relative = normalizeRelative({
          relative: { ...current.relative, ...partial.relative },
        });
      }
      if (partial.trackmap && typeof partial.trackmap === 'object') {
        next.trackmap = normalizeTrackmap({ ...current.trackmap, ...partial.trackmap });
      }
      if (partial.delta && typeof partial.delta === 'object') {
        next.delta = normalizeDeltaView({ ...current.delta, ...partial.delta });
      }
      if (partial.speedoClassic && typeof partial.speedoClassic === 'object') {
        next.speedoClassic = normalizeSpeedoClassic({ ...current.speedoClassic, ...partial.speedoClassic });
      }
      if (partial.speedUnit === 'kph' || partial.speedUnit === 'mph') {
        next.speedUnit = partial.speedUnit;
      }
      if (partial.tempUnit === 'c' || partial.tempUnit === 'f') {
        next.tempUnit = partial.tempUnit;
      }
      if (partial.radarIconScale !== undefined) {
        next.radarIconScale = clamp(partial.radarIconScale, 30, 150, current.radarIconScale);
      }
      if (typeof partial.launchOnStartup === 'boolean') {
        next.launchOnStartup = partial.launchOnStartup;
      }
      if (typeof partial.webRelay === 'boolean') {
        next.webRelay = partial.webRelay;
      }
      if (typeof partial.companion === 'boolean') {
        next.companion = partial.companion;
      }
      if (typeof partial.buttonBoard === 'boolean') {
        next.buttonBoard = partial.buttonBoard;
      }
      if (partial.relaySource !== undefined) {
        next.relaySource = normalizeRelaySource(partial.relaySource);
      }
      if (typeof partial.audioCues === 'boolean') {
        next.audioCues = partial.audioCues;
      }
      if (partial.audioVolume !== undefined) {
        next.audioVolume = clamp(partial.audioVolume, 0, 100, current.audioVolume);
      }
      if (typeof partial.engineerEnabled === 'boolean') {
        next.engineerEnabled = partial.engineerEnabled;
      }
      if (typeof partial.engineerVoice === 'string' && partial.engineerVoice.trim()) {
        next.engineerVoice = partial.engineerVoice.trim();
      }
      if (partial.engineer && typeof partial.engineer === 'object') {
        // Merge-then-sanitize, so a partial like { engineer: { readouts } }
        // can't wipe fields it didn't mention. No restart: the engineer reads
        // live fields from this block and applies interval changes in place.
        next.engineer = sanitizeEngineer(
          { ...current.engineer, ...partial.engineer },
          current.engineer,
        );
      }
      if (partial.actionBindings && typeof partial.actionBindings === 'object') {
        next.actionBindings = { ...current.actionBindings };
        for (const [id, accel] of Object.entries(partial.actionBindings)) {
          if (typeof id !== 'string' || typeof accel !== 'string') continue;
          next.actionBindings[id] = accel.trim();
          // Keep the legacy single-purpose settings in step so the hero-section
          // hotkey chip keeps showing the truth.
          const legacyKey = LEGACY_SHORTCUT_ACTIONS[id];
          if (legacyKey) next[legacyKey] = accel.trim();
        }
      }
    }

    // The legacy chip writes ingameToggleShortcut directly; mirror it back into
    // the bindings map, which is what actually gets registered.
    for (const [actionId, legacyKey] of Object.entries(LEGACY_SHORTCUT_ACTIONS)) {
      if (partial && typeof partial[legacyKey] === 'string') {
        next.actionBindings = { ...next.actionBindings, [actionId]: next[legacyKey] };
      }
    }
    saveSettings(next);

    // The relay source picker acts at once: Off stops the overlay read, a pin
    // re-words the status line before the next frame.
    if (next.relaySource !== current.relaySource) teamCloud.relaySourceChanged();
    if (
      next.iracingPitCommands !== current.iracingPitCommands ||
      next.iracingPitPerTyre !== current.iracingPitPerTyre
    ) {
      applyIracingPitCommands(next);
    }

    // Look-and-feel only: applied live to the server and the in-game layer, so
    // these are deliberately NOT part of the restart check below.
    if (
      next.panelOpacity !== current.panelOpacity ||
      next.textScale !== current.textScale ||
      next.changeGlow !== current.changeGlow ||
      next.mfdAutoFade !== current.mfdAutoFade ||
      JSON.stringify(next.mfdScreens) !== JSON.stringify(current.mfdScreens) ||
      next.obsAutoHide !== current.obsAutoHide ||
      next.forceSimulator !== current.forceSimulator ||
      next.provider !== current.provider ||
      next.radarIconScale !== current.radarIconScale ||
      next.audioCues !== current.audioCues ||
      next.audioVolume !== current.audioVolume ||
      JSON.stringify(next.widgetOpacity) !== JSON.stringify(current.widgetOpacity) ||
      JSON.stringify(next.widgetTextScale) !== JSON.stringify(current.widgetTextScale) ||
      JSON.stringify(next.widgetModes) !== JSON.stringify(current.widgetModes) ||
      JSON.stringify(next.standings) !== JSON.stringify(current.standings) ||
      JSON.stringify(next.relative) !== JSON.stringify(current.relative) ||
      JSON.stringify(next.speedoClassic) !== JSON.stringify(current.speedoClassic) ||
      JSON.stringify(next.trackmap) !== JSON.stringify(current.trackmap) ||
      next.speedUnit !== current.speedUnit ||
      next.tempUnit !== current.tempUnit
    ) {
      applyAppearance(next);
    }

    // Desktop behaviour: both take effect the moment the switch moves, rather
    // than at the next launch. A "launch on startup" switch that only wrote the
    // registry entry on quit would be indistinguishable from a broken one until
    // the operator rebooted.
    if (next.launchOnStartup !== current.launchOnStartup) applyLaunchOnStartup(next);

    // Magnetic docking reaches a layer that may already be open in edit mode.
    // Pushing it means the operator can flip the switch and carry on dragging;
    // without this the change would only land the next time the layer was
    // rebuilt, which reads as a dead switch.
    if (next.ingameMagneticDock !== current.ingameMagneticDock) {
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.webContents.send('ingame:dock', !!next.ingameMagneticDock);
      }
      // The training layout editor docks by the same switch.
      const trainingWin = trainingLayer.window();
      if (trainingWin) trainingWin.webContents.send('ingame:dock', !!next.ingameMagneticDock);
    }

    // The top-edge bar: start or stop watching the cursor (syncEdgeBar).
    if (next.ingameEdgeBar !== current.ingameEdgeBar) syncEdgeBar(next);

    // Re-register hotkeys whenever any binding changed. Compared as a whole map
    // rather than per-key: a rebind, a clear and a brand-new binding all need
    // the same re-registration pass.
    if (JSON.stringify(next.actionBindings) !== JSON.stringify(current.actionBindings)) {
      applyBindings(next);
    }

    // Port, rate, demo and sponsor changes require a server restart to take
    // effect — the sponsor route and interval are baked into the ServerConfig at
    // boot, so without this the /sponsors/ endpoint keeps its old behaviour.
    const needsRestart =
      status.running &&
      (next.httpPort !== current.httpPort ||
        next.updateRateHz !== current.updateRateHz ||
        next.forceSimulator !== current.forceSimulator ||
        next.sponsorsEnabled !== current.sponsorsEnabled ||
        next.sponsorIntervalSec !== current.sponsorIntervalSec);
    if (needsRestart) await startServer();
    // Reflect in-game display choices immediately (create/reload/close layer).
    syncOverlayWindow();

    // The engineer restarts on its own switches (and a server restart moved the
    // port under it, which syncEngineer also repairs).
    if (
      next.engineerEnabled !== current.engineerEnabled ||
      next.engineerVoice !== current.engineerVoice ||
      needsRestart
    ) {
      void syncEngineer(next);
    } else if (
      engineerService &&
      JSON.stringify(next.engineer) !== JSON.stringify(current.engineer)
    ) {
      // Nested controls change nothing about the voice pipeline. Apply mutable
      // trigger tuning in place so its session history survives, then refresh
      // the panel with the sanitized value.
      engineerService.applyLiveSettings();
      engineerService.pushStatus();
    }

    return {
      settings: next,
      overlays: overlaysForUi(),
      combinedUrl: `${baseUrl()}/`,
      status: statusForUi(),
    };
  });

  // --- Sponsor logos ------------------------------------------------------
  // Images are COPIED into <userData>/sponsors/ rather than referenced where the
  // user picked them: the overlay is served over HTTP, so an arbitrary path on
  // disk is not reachable, and a copy also survives the user moving or deleting
  // the original mid-season.

  ipcMain.handle('sponsors:list', () => listSponsors());

  ipcMain.handle('sponsors:add', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Add sponsor logos',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp'] }],
    });
    if (result.canceled) return listSponsors();
    try {
      fs.mkdirSync(sponsorDir(), { recursive: true });
    } catch (err) {
      console.error('[app] cannot create sponsor dir:', err.message);
      return listSponsors();
    }
    for (const src of result.filePaths) {
      // Keep the original name where possible, but never let a picked file
      // overwrite one already in place — suffix instead.
      const ext = path.extname(src);
      const stem = path.basename(src, ext);
      let name = stem + ext;
      let n = 2;
      while (fs.existsSync(path.join(sponsorDir(), name))) name = `${stem}-${n++}${ext}`;
      try {
        fs.copyFileSync(src, path.join(sponsorDir(), name));
      } catch (err) {
        console.error('[app] failed to copy sponsor logo:', err.message);
      }
    }
    return listSponsors();
  });

  ipcMain.handle('sponsors:remove', (_evt, name) => {
    // Only ever delete a plain filename inside our own directory — never a path
    // the renderer supplies verbatim.
    if (typeof name !== 'string' || name !== path.basename(name)) return listSponsors();
    try {
      fs.unlinkSync(path.join(sponsorDir(), name));
    } catch {
      /* already gone */
    }
    return listSponsors();
  });

  ipcMain.handle('server:start', async () => {
    await startServer();
    return statusForUi();
  });

  ipcMain.handle('server:stop', async () => {
    await stopServer();
    return statusForUi();
  });

  /* ---- In-game overlay layer ---- */

  /*
   * Both layer windows load the same bridge (ingame-preload.js), so the page
   * messages below can come from either. The SENDER says which — a page cannot
   * name the other layer and write into its layout. Routed explicitly, never
   * by elimination: 'race' is the race window (or the panel, for a handler
   * it calls), 'training' the live training window, and anything else — a
   * window being torn down — is ignored. See layerOfSender in trainingLayer.js.
   */
  const layerOf = (evt, { panel = false } = {}) =>
    layerOfSender(evt && evt.sender, {
      race: overlayWin && !overlayWin.isDestroyed() ? overlayWin.webContents : null,
      panel: panel && mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null,
      isTraining: (sender) => trainingLayer.owns(sender),
    });

  ipcMain.handle('ingame:editStart', () => {
    syncOverlayWindow(); // make sure the layer exists before unlocking it
    setIngameEdit(true);
    return statusForUi();
  });

  ipcMain.handle('ingame:editStop', () => {
    setIngameEdit(false);
    return statusForUi();
  });

  /** Called by the in-game page itself (Done button in the edit toolbar). */
  ipcMain.handle('ingame:editDone', (evt) => {
    const layer = layerOf(evt);
    if (layer === 'training') setTrainingEdit(false);
    else if (layer === 'race') setIngameEdit(false);
    return true;
  });

  /**
   * The top-edge bar (syncEdgeBar). The page reports the pointer arriving on
   * and leaving the bar, so the window takes the click only while it is over
   * it; and its button opens edit mode. Both from the race layer only.
   */
  ipcMain.on('ingame:edgebarHover', (evt, on) => {
    if (layerOf(evt) !== 'race') return;
    const hover = !!on && edgeBar.shown;
    if (hover === edgeBar.hover) return;
    edgeBar.hover = hover;
    applyIngameMouse();
  });
  ipcMain.handle('ingame:edgebarEdit', (evt) => {
    if (layerOf(evt) !== 'race') return false;
    featureUsage.feature('action:overlay.layout');
    setIngameEdit(true);
    return true;
  });

  /** Toggle/exit interact mode from a control-panel button or the page banner. */
  ipcMain.handle('ingame:interactToggle', () => {
    toggleIngameInteract();
    return statusForUi();
  });
  ipcMain.handle('ingame:interactStop', () => {
    setIngameInteract(false);
    return true;
  });

  ipcMain.handle('ingame:layoutGet', (evt) => {
    const layer = layerOf(evt);
    if (layer === 'training') return loadSettings().trainingLayout;
    return layer === 'race' ? loadSettings().ingameLayout : null;
  });

  // Desktop geometry for the layer: how many screens there are, where they sit
  // relative to the primary one, and how far the window's own top-left is from
  // it. Fetched once at boot; pushed again over 'ingame:screens' if the desktop
  // changes shape underneath a running layer.
  ipcMain.handle('ingame:screensGet', (evt) => {
    const layer = layerOf(evt);
    if (layer === 'training') return overlayGeometry(trainingLayer.window()).screens;
    return layer === 'race' ? overlayGeometry().screens : null;
  });

  // Whether widgets snap to each other while being laid out. Read once at boot
  // and pushed on 'ingame:dock' when the switch moves, so a layer already open
  // in edit mode picks the change up without being reopened. Deliberately NOT
  // on the appearance channel: that one is polled once a second over HTTP by
  // every OBS Browser Source, and a layout-editor preference has no business
  // being broadcast to them.
  ipcMain.handle('ingame:dockGet', () => !!loadSettings().ingameMagneticDock);

  ipcMain.handle('ingame:layoutSave', (evt, layout) => {
    if (!layout || typeof layout !== 'object') return false;
    const layer = layerOf(evt);
    if (layer === 'training') return saveTrainingLayout(layout);
    if (layer !== 'race') return false;
    const settings = loadSettings();
    const merged = { ...settings.ingameLayout };
    for (const o of OVERLAY_CATALOG) {
      const entry = normalizeLayoutEntry(layout[o.id]);
      // Replace, don't merge: the page sends whole entries, and dropping w/h is
      // how a double-clicked handle returns that dimension to automatic.
      if (entry) merged[o.id] = entry;
    }
    saveSettings({ ...settings, ingameLayout: merged });
    return true;
  });

  ipcMain.handle('ingame:refresh', () => refreshOverlays('the panel'));

  // From the Dashboard's Reset (the panel — always the race layer) or from a
  // layer's own edit toolbar, which resets only the layer it is on.
  ipcMain.handle('ingame:layoutReset', (evt) => {
    const layer = layerOf(evt, { panel: true });
    if (layer === 'training') return resetTrainingLayout();
    if (layer !== 'race') return false;
    const settings = loadSettings();
    saveSettings({ ...settings, ingameLayout: {} });
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('ingame:layout-reset');
    }
    return true;
  });

  /**
   * One widget back to the middle of the main screen — the "Reset position"
   * button on its Overlays card. For the widget that has gone missing rather
   * than the layout that has gone wrong: a monitor unplugged, a resolution or
   * Scale % changed, and it is now drawn somewhere no screen shows. Reset
   * layout fixes that too, but takes every other widget's placement with it.
   *
   * Written here FIRST, whether or not the layer is open, so the move survives
   * a restart and applies to a widget that is switched off in game — the next
   * time it is shown, it is shown in the middle. Main cannot measure the
   * widget, so this position is centred on its stored size or a guess (see
   * centredLayoutEntry); an open layer is then handed the same entry and
   * re-centres on the size it can actually see, saving through the ordinary
   * drag path.
   *
   * The entry goes to the page even for a widget that is not on it. The page
   * holds every widget's placement in memory and saves all of them on the next
   * drag, so a page left with the old off-screen entry would quietly write it
   * straight back over this one.
   */
  ipcMain.handle('ingame:layoutCentre', (_evt, id) => {
    // A training widget's card: its placement is the training layer's.
    if (isTrainingWidget(id)) return centreTrainingWidget(id);
    if (!OVERLAY_CATALOG.some((o) => o.id === id)) return false;
    const settings = loadSettings();
    const entry = normalizeLayoutEntry(
      centredLayoutEntry(overlayGeometry().screens, settings.ingameLayout[id]),
    );
    if (!entry) return false;
    saveSettings({ ...settings, ingameLayout: { ...settings.ingameLayout, [id]: entry } });
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('ingame:layout-centre', { id, entry });
    }
    return true;
  });

  /* ---- Training layer ---- */

  /** "Edit training layout" in the Training tab. */
  ipcMain.handle('training:editStart', () => {
    syncTrainingWindow(); // the window exists only while training is live
    setTrainingEdit(true);
    return statusForUi();
  });

  ipcMain.handle('training:editStop', () => {
    setTrainingEdit(false);
    return statusForUi();
  });

  // The training page's once-a-second paint report. A second listener on the
  // race layer's channel: each one keeps only its own window's reports.
  ipcMain.on('ingame:health', (evt, r) => {
    if (layerOf(evt) === 'training') trainingLayer.health(r);
  });

  /* ---- Lap database ---- */

  /**
   * The Dashboard's "Your week" card: a rolling 7-day summary of the local lap
   * files that `telemetry/lapLog` writes.
   *
   * Read on demand rather than cached, because the file grows underneath us
   * while the driver is on track and the card is meant to move when they come
   * back to it. A week of hard practice is a few hundred short lines — reading
   * it costs less than the IPC round trip that asked for it.
   *
   * The module is required lazily and defensively: the summary is a nicety, and
   * an unbuilt or broken `dist/` must degrade this card to zeroes rather than
   * take down the whole panel, which is the one screen that can start the server.
   */
  ipcMain.handle('laps:week', (_evt, sim) => {
    try {
      const lapLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'lapLog.js'));
      // The active sim's week only: LMU laps in LMU mode, iRacing's in iRacing.
      return lapLog.summarize(Date.now(), 7, undefined, SIM_FACTS.simOr(sim));
    } catch (err) {
      console.error('[app] lap summary unavailable:', err.message);
      return { days: [], laps: 0, cleanLaps: 0, distanceM: 0, drivingMs: 0, tracks: 0, bests: [] };
    }
  });

  /**
   * Pace scores for the driver's best CLEAN laps — the Dashboard's fourth stat
   * tile and the Leaderboard tab's reference card.
   *
   * Clean laps rather than the sim's session best, unlike the overlay: this
   * screen is closer to a claim about the driver than a live readout, and the
   * league's own rule is that a time with an excursion in it is not a time. The
   * two surfaces are allowed to disagree by exactly that much, and the widget's
   * own comment says the same from the other side.
   *
   * The attribution rides on the response rather than being hardcoded in the
   * renderer, so the panel physically cannot render a score without having
   * Ohne Speed's credit to hand.
   */
  ipcMain.handle('laps:pace', (_evt, sim) => {
    // Ohne Speed's sheet is LMU lap times at LMU layouts. An iRacing Monza of a
    // similar length would score against LMU's Monza and look authoritative,
    // so outside LMU there is no pace card at all rather than a wrong one.
    if (SIM_FACTS.simOr(sim) !== 'lmu') return { rows: [], best: null, credit: null, sheetUpdated: '' };
    try {
      const lapLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'lapLog.js'));
      const ref = require(path.join(__dirname, '..', 'dist', 'telemetry', 'referencePace.js'));
      // All-time bests, not this week's: a personal best does not expire on
      // Sunday the way the rolling lap count does.
      const plan = lapLog.buildUploadPlan();
      // Dry laps only. The reference times this card grades against are dry
      // laps, so a wet best would be scored — with a percentage, in a band,
      // next to the others — against a benchmark nobody set in the rain. The
      // wet bests are not lost; they are on their own boards, where the only
      // thing they are compared with is other wet laps.
      const rows = plan.bests
        .filter((best) => (best.condition || 'dry') === 'dry' && (best.sim || 'lmu') === 'lmu')
        .map((best) =>
          paceRowFor(ref, {
            track: best.trackName,
            trackConfig: best.trackConfig,
            simTrackName: best.simTrackName,
            trackLengthM: best.trackLengthM,
            carClass: best.carClass,
            car: best.car,
            lapMs: best.lapMs,
          }),
        );
      // Best first — the tile shows the single strongest result, and a driver
      // reading the list wants their high-water mark at the top.
      const scored = rows.filter((r) => r.ok).sort((a, b) => a.percent - b.percent);
      const unscored = rows.filter((r) => !r.ok);
      return {
        rows: [...scored, ...unscored],
        best: scored[0] || null,
        credit: ref.referenceCredit(),
        sheetUpdated: ref.referenceUpdated(),
      };
    } catch (err) {
      console.error('[app] pace scores unavailable:', err.message);
      return { rows: [], best: null, credit: null, sheetUpdated: '' };
    }
  });

  /**
   * Score an arbitrary set of laps — the same scoring as `laps:pace`, but for
   * laps the caller already has rather than for the driver's own bests.
   *
   * Two callers, and neither could use `laps:pace`:
   *   - the Dashboard's "best clean laps this week", which are THIS WEEK's
   *     times. `laps:pace` reads all-time bests, so scoring a week row through
   *     it would quietly show a faster lap than the one on the screen.
   *   - a row clicked on a league board, which is another driver's lap and is
   *     not in the local files at all.
   *
   * Scoring is pure and local — a table lookup and a division — so a batch of a
   * full board costs less than the round trip that asked for it. Capped anyway:
   * the renderer is trusted, but a channel that will loop over whatever array it
   * is handed is a bad shape to leave lying around.
   */
  ipcMain.handle('laps:score', (_evt, laps) => {
    if (!Array.isArray(laps) || !laps.length) return [];
    try {
      const ref = require(path.join(__dirname, '..', 'dist', 'telemetry', 'referencePace.js'));
      return laps.slice(0, 250).map((lap) =>
        // LMU laps only: the reference times are LMU's (see `laps:pace`). A lap
        // that says it came from another sim is refused, not guessed at.
        lap && lap.sim && SIM_FACTS.simOr(lap.sim) !== 'lmu'
          ? { ok: false, reason: 'other-sim', detail: 'Reference pace covers LMU laps only.' }
          : paceRowFor(ref, {
              track: String((lap && lap.track) || ''),
              trackConfig: lap && lap.trackConfig ? String(lap.trackConfig) : undefined,
              simTrackName: lap && lap.simTrackName ? String(lap.simTrackName) : undefined,
              trackLengthM: Number((lap && lap.trackLengthM) || 0),
              carClass: String((lap && lap.carClass) || ''),
              car: String((lap && lap.car) || ''),
              lapMs: Number((lap && lap.lapMs) || 0),
            }),
      );
    } catch (err) {
      // Same degradation as the pace card: an unbuilt `dist/` costs the scores,
      // not the screen. The renderer leaves those rows unscored and inert.
      console.error('[app] lap scoring unavailable:', err.message);
      return [];
    }
  });

  /* ---- Setup editor ----
   *
   * The Setups tab's whole data path: a fresh read-through of LMU's garage API
   * per call, writes validated server-side against the sim's own bounds. No
   * cache and no timer here on purpose — the renderer polls only while the tab
   * is visible, so a closed tab costs literally nothing.
   *
   * Talks to LMU directly (not through the overlay server) so setup editing
   * works with the stream server stopped. The controller is rebuilt when the
   * configured LMU port changes and kept otherwise — it is stateless, but
   * requiring dist/ on every slider tick would be silly.
   */
  let setupController = null;
  let setupControllerPort = 0;
  const getSetupController = () => {
    const settings = loadSettings();
    const port = Number.isFinite(settings.lmuApiPort) ? settings.lmuApiPort : 6397;
    if (!setupController || setupControllerPort !== port) {
      const mod = require(path.join(__dirname, '..', 'dist', 'telemetry', 'setupControl.js'));
      setupController = new mod.SetupController({ lmuApiPort: port });
      setupControllerPort = port;
    }
    return setupController;
  };

  /*
   * The History recorder. It asks the controller where we are only when a
   * garage poll shows a change (the editor's own reads carry the identity), so
   * an unchanged car costs it an in-memory compare and nothing else. History
   * must never be the thing that breaks the editor: every call into it from
   * the handlers below is fenced.
   */
  try {
    setupHistory = new (require('./setupHistory').SetupHistory)({
      dir: path.join(app.getPath('userData'), 'setup-history'),
      resolveKey: async () => {
        const ctl = getSetupController();
        const [summary, session] = await Promise.all([ctl.garageSummary(), ctl.sessionInfo()]);
        let car = summary.carModel;
        if (!car) car = (await ctl.getIdentity()).car;
        return { car, trackFolder: summary.trackFolder || '', trackName: session.trackName };
      },
    });
  } catch (err) {
    console.error('[app] setup history unavailable:', err.message);
    setupHistory = null;
  }
  const historyCall = (fn) => {
    if (!setupHistory) return undefined;
    try {
      return fn(setupHistory);
    } catch (err) {
      console.error('[app] setup history:', err.message);
      return undefined;
    }
  };

  ipcMain.handle('setup:state', async () => {
    try {
      const state = await getSetupController().getState();
      // Hand the panel the History key for this car + track, so the identity
      // rule lives in one place (setupHistory.observeState).
      const historyKey = historyCall((h) => h.observeState(state));
      if (historyKey) state.historyKey = historyKey;
      return state;
    } catch (err) {
      // An unbuilt dist/ degrades to the tab's offline card, not a dead panel.
      console.error('[app] setup state unavailable:', err.message);
      return { connected: false, car: '', carClass: '', symmetric: false, settings: [] };
    }
  });

  ipcMain.handle('setup:write', async (_evt, payload) => {
    try {
      const key = String((payload && payload.key) || '');
      const value = Number(payload && payload.value);
      if (!key || !Number.isFinite(value)) return { ok: false, error: 'needs { key, value }' };
      // Before the POST, so a garage poll landing mid-write is not "the game".
      historyCall((h) => h.expectWrites([key]));
      const res = await getSetupController().setValue(key, value);
      if (res && res.ok) {
        const s = res.setting;
        historyCall((h) =>
          h.noteWrite({
            key,
            value: s ? s.value : res.applied,
            ...(s ? { str: s.stringValue } : {}),
          }),
        );
      }
      return res;
    } catch (err) {
      console.error('[app] setup write failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('setup:writeBatch', async (_evt, payload) => {
    try {
      const writes = payload && Array.isArray(payload.writes) ? payload.writes : [];
      if (!writes.length) return { ok: false, error: 'needs { writes: [...] }' };
      // `meta` says what this Apply was, for History: { source, label }. The
      // recorder whitelists the source and trims the label itself.
      const meta = payload && payload.meta && typeof payload.meta === 'object' ? payload.meta : {};
      historyCall((h) => h.expectWrites(writes.map((w) => String((w && w.key) || ''))));
      const res = await getSetupController().setBatch(writes);
      if (res && Array.isArray(res.results)) {
        // The batch ends with a fresh read; take the sim's own value and
        // wording from it rather than our clamped prediction.
        const fresh = new Map(
          ((res.state && res.state.settings) || []).map((s) => [s.key, s]),
        );
        const applied = res.results
          .filter((r) => r && r.ok)
          .map((r) => {
            const s = fresh.get(r.key);
            return s
              ? { key: r.key, value: s.value, str: s.stringValue }
              : { key: r.key, value: r.applied };
          })
          .filter((w) => typeof w.value === 'number');
        // Awaited (it is an in-memory step) so the panel's History refresh
        // straight after Apply already shows the new version.
        if (applied.length) await historyCall((h) => h.noteBatch(meta, applied));
      }
      return res;
    } catch (err) {
      console.error('[app] setup batch failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  /* ---- Setup History ----
   *
   * Read side of electron/setupHistory.js. Restore is NOT here: the panel
   * plans it against the live car and stages it, and the driver's Apply sends
   * it through setup:writeBatch like any other staged change.
   */
  const historyKeyArg = (payload) => {
    const key = payload && typeof payload.key === 'string' ? payload.key : '';
    return key.length <= 300 ? key : '';
  };

  ipcMain.handle('setuphistory:list', async (_evt, payload) => {
    if (!setupHistory) return { ok: false, error: 'history unavailable', keys: [], entries: [] };
    try {
      return await setupHistory.list(historyKeyArg(payload));
    } catch (err) {
      console.error('[app] setup history list failed:', err.message);
      return { ok: false, error: err.message, keys: [], entries: [] };
    }
  });

  ipcMain.handle('setuphistory:entry', async (_evt, payload) => {
    if (!setupHistory) return { ok: false, error: 'history unavailable' };
    try {
      const key = historyKeyArg(payload);
      const id = payload && typeof payload.id === 'string' ? payload.id.slice(0, 64) : '';
      if (!key || !id) return { ok: false, error: 'needs { key, id }' };
      const entry = await setupHistory.entry(key, id);
      return entry ? { ok: true, entry } : { ok: false, error: 'not found' };
    } catch (err) {
      console.error('[app] setup history entry failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('setuphistory:clear', async (_evt, payload) => {
    if (!setupHistory) return { ok: false, error: 'history unavailable' };
    try {
      const key = historyKeyArg(payload);
      if (!key) return { ok: false, error: 'needs { key }' };
      return await setupHistory.clear(key);
    } catch (err) {
      console.error('[app] setup history clear failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  /**
   * The current car's 3/4 render in its own livery — a custom paint included,
   * fetched from raceos.gg — as a data URL the panel's CSP accepts (img-src
   * allows data:). Cached by the controller's key: the .VEH id for stock art,
   * the S3 URI for a custom paint (a re-upload is a new URI, so a repainted
   * livery refreshes on the next car change instead of sticking forever).
   */
  const carImageCache = new Map();
  ipcMain.handle('setup:carImage', async () => {
    try {
      const img = await getSetupController().carImage();
      if (!img) return { ok: false };
      if (!carImageCache.has(img.key)) {
        // A handful of liveries per session at most; 12 is generous.
        if (carImageCache.size >= 12) {
          carImageCache.delete(carImageCache.keys().next().value);
        }
        carImageCache.set(img.key, `data:image/webp;base64,${img.webp.toString('base64')}`);
      }
      return { ok: true, vehId: img.vehId, dataUrl: carImageCache.get(img.key) };
    } catch (err) {
      console.error('[app] car image unavailable:', err.message);
      return { ok: false };
    }
  });

  /* ---- Setup library ----
   *
   * Named, colour-tagged copies of real .svm files under the app's own
   * userData — the sim writes them (save) and reads them back (load) via its
   * REST API, the app owns the catalogue. Sharing is the raw .svm through OS
   * save/open dialogs: the artifact works for ANY LMU player, app or not.
   *
   * Every list is enriched with the driver's best lap for the entry's track
   * and class from the local lap database — that join happens here because
   * main already owns lapLog, and freezing the lap into the entry at save
   * time would show a stale best forever after.
   */
  /**
   * The path finder. Separate from the binder and the plugin installer because
   * all three ask it the same question — where is the game? — and the answer
   * has to be one answer.
   */
  const lmuPaths = () => {
    try {
      return require(path.join(__dirname, '..', 'dist', 'server', 'lmuKeybinds.js'));
    } catch {
      return null;
    }
  };

  let setupLibrary = null;
  let setupSimNamesRepaired = false;
  const getSetupLibrary = () => {
    const controller = getSetupController();
    const kb = lmuPaths();
    /*
     * The sim's own setup folder, straight from the player directory.
     *
     * This used to be derived from `findKeyboardConfig()` — `dirname` of
     * keyboard.json plus `Settings` — which quietly made installing a setup
     * depend on a CONTROLS file existing, and left the whole library inert on
     * any profile that had never bound a key. `findLmuSettingsDir()` asks the
     * question that is actually being asked.
     *
     * Not existence-checked either: LMU creates `Settings` on the first setup
     * it saves, so a fresh profile legitimately has a player folder and no
     * Settings folder, and `writeIntoSim` mkdirs the track folder anyway.
     * Requiring it to exist turned that into "LMU install not found".
     */
    const settingsDir = kb ? kb.findLmuSettingsDir() : null;
    if (
      !setupLibrary ||
      setupLibrary.__controller !== controller ||
      setupLibrary.__settingsDir !== settingsDir
    ) {
      const lib = require(path.join(__dirname, '..', 'dist', 'telemetry', 'setupLibrary.js'));
      setupLibrary = new lib.SetupLibrary(
        path.join(app.getPath('userData'), 'setups'),
        controller,
        settingsDir,
      );
      setupLibrary.__controller = controller;
      // Cached alongside the controller so a folder picked in Settings takes
      // effect on the next Get/Load, with no restart and no stale null.
      setupLibrary.__settingsDir = settingsDir;
      // Files written before 2026-12-07 kept "track — GT3 — …" em dashes in
      // their names, and LMU never listed them. Rename them once per launch,
      // in the background, off the first call's critical path.
      if (settingsDir && !setupSimNamesRepaired) {
        setupSimNamesRepaired = true;
        const lib0 = setupLibrary;
        setTimeout(() => {
          lib0
            .repairSimNames()
            .then((n) => {
              if (n) console.log(`[setups] renamed ${n} setup file(s) LMU could not list`);
            })
            .catch(() => {});
        }, 5000);
      }
    }
    return setupLibrary;
  };

  /**
   * Best clean DRY lap per (trackName, carClass) from the local lap files.
   *
   * The dry filter is not a preference, it is what keeps this answer the same
   * as it always was: since the boards split by surface (migration 0021) the
   * plan holds up to three bests per track and class, and this lookup takes the
   * first that matches. Without the filter, a setup's "verified best" could
   * quietly become a lap set in the rain — a slower time against a setup, shown
   * as evidence of what that setup does.
   */
  const bestLapFor = (bests, entry) => {
    if (!Array.isArray(bests)) return null;
    const hit = bests.find(
      (b) =>
        b &&
        (b.condition || 'dry') === 'dry' &&
        (b.trackName || '').toLowerCase() === (entry.trackName || '').toLowerCase() &&
        (b.carClass || '').toUpperCase() === (entry.carClass || '').toUpperCase(),
    );
    return hit ? { lapMs: hit.lapMs, setAt: hit.setAt } : null;
  };

  ipcMain.handle('setuplib:list', () => {
    try {
      const entries = getSetupLibrary().list();
      let bests = [];
      try {
        const lapLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'lapLog.js'));
        bests = lapLog.buildUploadPlan().bests;
      } catch {
        /* no lap database — entries simply carry no best lap */
      }
      return {
        ok: true,
        entries: entries.map((e) => ({ ...e, bestLap: bestLapFor(bests, e) })),
      };
    } catch (err) {
      console.error('[app] setup library list failed:', err.message);
      return { ok: false, error: err.message, entries: [] };
    }
  });

  ipcMain.handle('setuplib:save', async (_evt, meta) => {
    try {
      const res = await getSetupLibrary().saveCurrent(meta || {});
      if (!res.ok) console.error('[app] setup library save failed:', res.error);
      return res;
    } catch (err) {
      console.error('[app] setup library save failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  // Share half 2: put the .svm ON THE CLIPBOARD AS A FILE, so Ctrl+V drops it
  // straight into Discord or WhatsApp. Electron's clipboard API cannot write
  // the Windows CF_HDROP file format, but PowerShell's Set-Clipboard can, and
  // this is a user-initiated click on a file the app owns.
  ipcMain.handle('setuplib:clip', async (_evt, payload) => {
    try {
      const lib = getSetupLibrary();
      const entry = lib.list().find((e) => e.id === String(payload && payload.id));
      if (!entry) return { ok: false, error: 'setup not in library' };
      // Copy under the readable name — what lands in the chat says what it is.
      const stagingDir = path.join(app.getPath('userData'), 'setups', 'share');
      fs.mkdirSync(stagingDir, { recursive: true });
      const shareFile = path.join(stagingDir, `${entry.name}.svm`);
      const res = lib.exportTo(entry.id, shareFile);
      if (!res.ok) return res;
      const { execFile } = require('node:child_process');
      await new Promise((resolve, reject) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-Command', `Set-Clipboard -LiteralPath '${shareFile.replace(/'/g, "''")}'`],
          { windowsHide: true },
          (err) => (err ? reject(err) : resolve()),
        );
      });
      return { ok: true, entry };
    } catch (err) {
      console.error('[app] setup clipboard share failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('setuplib:update', (_evt, payload) => {
    try {
      return getSetupLibrary().update(String(payload && payload.id), (payload && payload.patch) || {});
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // LMU's Settings subfolders, one per track: the choices for a setup that
  // came from outside them (the publish dialog's Track picker).
  ipcMain.handle('setuplib:trackFolders', () => {
    try {
      return { ok: true, folders: getSetupLibrary().trackFolders() };
    } catch (err) {
      return { ok: false, error: err.message, folders: [] };
    }
  });

  ipcMain.handle('setuplib:delete', (_evt, payload) => {
    try {
      return getSetupLibrary().remove(String(payload && payload.id));
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Share = hand the raw .svm to the OS. The save dialog defaults to the
  // entry's readable name so what lands in a Discord DM says what it is.
  ipcMain.handle('setuplib:export', async (_evt, payload) => {
    try {
      const lib = getSetupLibrary();
      const entry = lib.list().find((e) => e.id === String(payload && payload.id));
      if (!entry) return { ok: false, error: 'setup not in library' };
      const res = await dialog.showSaveDialog({
        title: 'Share setup',
        defaultPath: `${entry.name}.svm`,
        filters: [{ name: 'LMU setup', extensions: ['svm'] }],
      });
      if (res.canceled || !res.filePath) return { ok: false, canceled: true };
      return lib.exportTo(entry.id, res.filePath);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('setuplib:import', async () => {
    try {
      const res = await dialog.showOpenDialog({
        title: 'Import setup',
        properties: ['openFile'],
        filters: [{ name: 'LMU setup', extensions: ['svm'] }],
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      return getSetupLibrary().importFrom(res.filePaths[0], {});
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * Put a saved setup into the SIM's own custom setups, for the car and track
   * it was saved on — the answer to the commonest setups complaint: a shared
   * tune used to arrive by being stamped onto the setup already on the car,
   * which looked like the app overwriting the driver's work. Now it lands in
   * the pit garage's setup list and the driver chooses it themselves.
   *
   * The prompt is deliberately doubled: a dialog in the panel (where the click
   * happened) AND a transient in-game notice (where the driver actually is, if
   * the sim is up), because the whole point is that nothing visibly changed on
   * the car and the driver needs telling where to look.
   */
  ipcMain.handle('setuplib:togame', async (_evt, payload) => {
    try {
      const res = await getSetupLibrary().installToSim(String((payload && payload.id) || ''));
      if (!res.ok) {
        console.error('[app] setup install to sim failed:', res.error);
        return res;
      }
      sendIngameNotice({
        kind: 'ok',
        text: `“${res.inGameName}” is in your custom setups — pit garage → Setups`,
        dwellMs: 9000,
      });
      return res;
    } catch (err) {
      console.error('[app] setup install to sim failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  /* ---- League leaderboard ----
   *
   * The boards themselves live in Postgres, because a leaderboard is the one
   * part of the lap database that is inherently about other people — everything
   * else in this file reads local files on purpose. Two security-definer RPCs do
   * the ranking and the join server-side (`leaderboard`, `leaderboard_filters`);
   * the rows they return were already readable under RLS, so they buy one round
   * trip instead of three, not extra access.
   */

  /** Track/class/car combinations that actually have laps on them. */
  ipcMain.handle('leaderboard:filters', async (_evt, sim) => {
    // Per sim: each sim has its own tracks rows (tracks is unique on sim+slug),
    // so the iRacing tab and the LMU tab never offer each other's circuits.
    const res = await authService.rpc('leaderboard_filters', { p_sim: boardSim(sim) });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in to see the league boards.' : res.error || 'Board unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /**
   * One board, ranked. `car` is a narrowing filter rather than a second axis:
   * boards stay keyed on (track, class, surface) the way `submit_lap` stores
   * them, so a driver's entry is their best in the class whichever car set it.
   *
   * The surface IS an axis, added 2026-09-15 (migration 0021): a wet lap is
   * slower than a dry one at the same circuit, so ranking them together does
   * not produce a longer board, it produces a dry board with the wet times
   * unreachably beneath it — and, before the split, no wet times at all,
   * because a slower lap never replaced the driver's stored best.
   */
  ipcMain.handle('leaderboard:rows', async (_evt, query) => {
    const q = query || {};
    const res = await authService.rpc('leaderboard', {
      p_sim: boardSim(q.sim),
      p_track_id: q.trackId || null,
      p_car_class: q.carClass || null,
      p_car: q.car || null,
      p_limit: 200,
      // One surface per board (migration 0021). Defaulted here rather than left
      // null: null means "every surface ranked together", which is the very
      // thing the split exists to stop — a wet lap can never beat a dry one, so
      // a mixed board is a dry board with slower times buried under it.
      p_condition: q.condition || 'dry',
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in to see the league boards.' : res.error || 'Board unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /**
   * Sector splits for one board's laps, for the Leaderboard's S1/S2/S3 columns.
   *
   * The ranking RPC carries no sectors, but `lap_traces` keeps s1_ms..s3_ms for
   * every board lap whose trace was uploaded (all three or none, enforced at
   * submit) and is readable by anyone signed in. Only the four small columns
   * are asked for — never `data`, which is tens of KB a row. The renderer pairs
   * a split with a board row only when driver AND lap time match, the same
   * test `has_trace` uses, so a split from an older, slower lap can never sit
   * beside a newer time. Traces exist for the dry board only.
   */
  ipcMain.handle('leaderboard:sectors', async (_evt, query) => {
    const q = query || {};
    const trackId = typeof q.trackId === 'string' ? q.trackId : '';
    const carClass = typeof q.carClass === 'string' ? q.carClass : '';
    if (!/^[0-9a-f-]{36}$/i.test(trackId) || !carClass) return { ok: false, rows: [] };
    const res = await authService.select(
      'lap_traces',
      [
        'select=driver_id,lap_ms,s1_ms,s2_ms,s3_ms',
        `track_id=eq.${encodeURIComponent(trackId)}`,
        `car_class=eq.${encodeURIComponent(carClass)}`,
        `sim=eq.${encodeURIComponent(boardSim(q.sim))}`,
        's1_ms=not.is.null',
        'limit=500',
      ].join('&'),
    );
    if (!res.ok) return { ok: false, rows: [] };
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /** Where the lap uploader has got to, for the Dashboard's sync line. */
  ipcMain.handle('laps:syncState', () => lapUpload.stateForUi());

  /**
   * Sync now. The background timer runs every few minutes, which is right for a
   * driver mid-stint and far too slow for one who has just finished and wants to
   * see their time on the board.
   */
  ipcMain.handle('laps:sync', () => lapUpload.sync({ reason: 'manual' }));

  /* ---- Stint review ----
   *
   * The Review tab (docs/STINT-REVIEW-PLAN.md, phase 1). Both handlers read the
   * lap files the server has been writing since August and derive everything
   * else — there is no store behind this, no schema and no network.
   *
   * Two calls rather than one, and the split matters: the list is opened every
   * time the tab is, and shipping every lap of every session through the bridge
   * to render a column of headline numbers would make arriving cost more than
   * studying does. Laps come over only when a session is actually opened.
   *
   * Lazily required and defensive for the same reason `laps:week` is: an
   * unbuilt `dist/` must cost this tab its content, not take down the window
   * that starts the server.
   */
  /*
   * The Practice Review (docs/PRACTICE-REVIEW-PLAN.md). `review:pending` says
   * whether a finished practice session is waiting to be opened (the Review
   * tab asks when it is shown, and hears `review:pendingChanged` while open);
   * `review:pendingAck` is the tab saying it has opened it. Read from disk the
   * first time, so a review left unopened survives an app restart.
   */
  let pendingPracticeLoaded = false;
  ipcMain.handle('review:pending', () => {
    // Not in a sim without the Practice tab (iRacing): nothing to open.
    if (!practiceOnThisChannel(loadSettings())) return null;
    if (!pendingPracticeLoaded) {
      pendingPracticeLoaded = true;
      if (!pendingPracticeReview) loadPendingPracticeReview();
    }
    return pendingPracticeReview;
  });

  ipcMain.handle('review:pendingAck', (_evt, sessionId) => {
    pendingPracticeLoaded = true;
    // Only the review that was opened: a newer one that arrived meanwhile stays.
    if (pendingPracticeReview && (!sessionId || pendingPracticeReview.sessionId === sessionId)) {
      setPendingPracticeReview(null);
    }
    return { ok: true };
  });

  // Fair comparison laps (coach): `practice:targets`, `review:fairChips`, and
  // the board-lap target behind `opts.targetLapId` below. See fair-ipc.js.
  const fairIpc = require('./fair-ipc').register(ipcMain, { auth: authService, userData: () => app.getPath('userData') });

  // The Overlays gallery's pictures: real captures of each widget's OBS page
  // and track backdrops read out of the driver's own LMU install. Idle until
  // the panel first opens the Overlays tab. See overlay-gallery.js.
  overlayGallery = require('./overlay-gallery').register(ipcMain, {
    BrowserWindow,
    userData: () => app.getPath('userData'),
    appVersion: () => app.getVersion(),
    baseUrl,
    serverRunning: () => !!status.running,
    overlays: overlaysForUi,
    loadSettings,
    lmuPaths: () => {
      try {
        return require(path.join(__dirname, '..', 'dist', 'server', 'lmuKeybinds.js'));
      } catch {
        return null;
      }
    },
    send: (channel, payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
    },
  });

  /**
   * One practice session's debrief: laps against the lap that was chased —
   * or, with `opts.targetLapId` (`board:<driverId>:<lapMs>`), against that
   * leaderboard lap. A board target that cannot be had (offline, signed out)
   * falls back to the usual target and says why in `targetError`.
   */
  /**
   * What a Practice `targetLapId` means for the loaders: 'sessionBest' = the
   * session's own best even when a lap was chased; a board id = that
   * leaderboard lap, fetched (fair-ipc.js). `error` when a board lap cannot
   * be had — the caller falls back to the usual target and says why.
   */
  async function practiceTargetOpts(sessionId, want) {
    if (!want) return { opts: undefined, error: null };
    if (want === 'sessionBest') return { opts: { sessionBest: true }, error: null };
    const board = await fairIpc.boardTarget(sessionId, want);
    return board && board.ok ? { opts: { target: board.target }, error: null } : { opts: undefined, error: (board && board.error) || 'unknown target' };
  }

  ipcMain.handle('review:practice', async (_evt, sessionId, opts) => {
    if (typeof sessionId !== 'string' || !sessionId) return { ok: false, review: null, error: 'no session' };
    try {
      const { loadPracticeReview } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'practiceReviewLoad.js'));
      const want = opts && typeof opts.targetLapId === 'string' ? opts.targetLapId : '';
      const t = await practiceTargetOpts(sessionId, want);
      const review = loadPracticeReview(sessionId, { reviewDir: practiceReviewsDir() }, t.opts);
      if (review && t.error) return { ok: true, review, targetError: t.error };
      return review ? { ok: true, review } : { ok: false, review: null, error: 'session not found' };
    } catch (err) {
      console.error('[app] practice review unavailable:', err.message);
      return { ok: false, review: null, error: err.message };
    }
  });

  /**
   * One practice lap studied against what its session was measured against
   * (Practice Review phase 2): the Review tab's lap comparison — delta,
   * micro-sectors, both laps' channels — plus a row per corner. The circuit
   * is not resent when the panel already holds `haveMapKey`, as `review:lap`.
   */
  ipcMain.handle('practice:lap', async (_evt, req) => {
    const sessionId = req && typeof req.sessionId === 'string' ? req.sessionId : '';
    const lapId = req && typeof req.lapId === 'string' ? req.lapId : '';
    const at = req && typeof req.at === 'string' ? req.at : '';
    if (!sessionId || !lapId) return { ok: false, result: null, error: 'no lap' };
    try {
      const { loadPracticeLap } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'practiceLap.js'));
      const haveMapKey = req && typeof req.haveMapKey === 'string' ? req.haveMapKey : '';
      // `targetLapId`: the board lap the debrief was measured against (as `review:practice`).
      const t = await practiceTargetOpts(sessionId, typeof req.targetLapId === 'string' ? req.targetLapId : '');
      const result = loadPracticeLap({ sessionId, lapId, at, haveMapKey, ...(t.opts || {}) }, { reviewDir: practiceReviewsDir() });
      if (result && t.error) return { ok: true, result, targetError: t.error };
      return result ? { ok: true, result } : { ok: false, result: null, error: 'lap not found' };
    } catch (err) {
      console.error('[app] practice lap unavailable:', err.message);
      return { ok: false, result: null, error: err.message };
    }
  });

  // "Your driving": habits across sessions at one track/class (electron/habits-ipc.js).
  require('./habits-ipc').register(ipcMain, { allowed: () => practiceOnThisChannel(loadSettings()), reviewDir: practiceReviewsDir });

  /**
   * The accuracy score across practice sessions at one track in one class,
   * oldest first (Practice Review phase 3). Ended sessions are remembered in
   * the loader, so after the first ask this costs the newest session only.
   */
  ipcMain.handle('practice:trend', (_evt, req) => {
    const trackKey = req && typeof req.trackKey === 'string' ? req.trackKey : '';
    const carClass = req && typeof req.carClass === 'string' ? req.carClass : '';
    if (!trackKey) return { ok: false, sessions: [], error: 'no track' };
    try {
      const { loadPracticeTrend } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'practiceTrend.js'));
      return { ok: true, sessions: loadPracticeTrend({ trackKey, carClass }, { reviewDir: practiceReviewsDir() }) };
    } catch (err) {
      console.error('[app] practice trend unavailable:', err.message);
      return { ok: false, sessions: [], error: err.message };
    }
  });

  // The AI driving coach: practice:coach / coachAi / coachLap, review:coach, coach:ai.
  coachIpcApi = require('./coach-ipc').register(ipcMain, { authService, reviewDir: practiceReviewsDir, targetOpts: practiceTargetOpts, userDataDir: () => app.getPath('userData'), practiceAllowed: () => practiceOnThisChannel(loadSettings()), sim: () => getActiveSim() });

  ipcMain.handle('review:sessions', (_evt, sim) => {
    try {
      const review = require(path.join(__dirname, '..', 'dist', 'telemetry', 'stintReview.js'));
      // Both out of ONE read of the log: the career totals are a fold over the
      // same records the sessions are grouped from, so asking separately would
      // read every lap file twice to answer one screen. The active sim's laps
      // only — iRacing sessions never list in LMU mode, nor the reverse.
      const { sessions, ...rest } = review.listSessionsWithCareer(undefined, undefined, SIM_FACTS.simOr(sim));
      // Each session's circuit outline, as the Race log's cards have them.
      return { ok: true, ...rest, ...racelogOutlines.decorateSessions(sessions) };
    } catch (err) {
      console.error('[app] session list unavailable:', err.message);
      return { ok: false, sessions: [], error: err.message };
    }
  });

  ipcMain.handle('review:session', (_evt, id) => {
    if (typeof id !== 'string' || !id) return { ok: false, session: null, error: 'no session' };
    try {
      const review = require(path.join(__dirname, '..', 'dist', 'telemetry', 'stintReview.js'));
      const session = review.loadSession(id);
      // Scored separately so a broken reference table costs the session its
      // pace card, never the session itself.
      let pace = null;
      try {
        const ref = require(path.join(__dirname, '..', 'dist', 'telemetry', 'referencePace.js'));
        pace = sessionPaceFor(ref, session);
      } catch (err) {
        console.error('[app] session pace unavailable:', err.message);
      }
      return { ok: true, session: session && racelogOutlines.decorateSession({ ...session, pace }) };
    } catch (err) {
      console.error('[app] session unavailable:', err.message);
      return { ok: false, session: null, error: err.message };
    }
  });

  /**
   * The race log (`docs/RACE-LOG-PLAN.md`): every race LMU wrote a results
   * file for, newest first, then one race as a timeline. Read from the game's
   * own `UserData\Log\Results`, parsed in `raceLog.ts`; the list is cached by
   * file mtime in `~/.apex-overlay/racelog/index.json`, so only new races are
   * parsed. Same lazy, never-throw shape as `review:sessions`.
   */
  /**
   * RaceRoom's race log (telemetry/r3e/r3eRaceLog.ts), loaded on first use and
   * handed the Chromium-first fetch (netFetch.js) for RaceRoom's public ranked
   * results: a driver behind a proxy reaches them like the rest of the app.
   */
  let r3eRaceLogMod = null;
  function r3eRaceLogModule() {
    if (!r3eRaceLogMod) {
      r3eRaceLogMod = require(path.join(__dirname, '..', 'dist', 'telemetry', 'r3e', 'r3eRaceLog.js'));
      const { fetchWithFallback } = require('./netFetch');
      r3eRaceLogMod.configureR3eRaceLog({
        fetchJson: async (url) => {
          const ac = new AbortController();
          const timer = setTimeout(() => ac.abort(), 10_000);
          try {
            const res = await fetchWithFallback(url, { headers: { Accept: 'application/json' }, signal: ac.signal });
            if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
            return await res.json();
          } finally {
            clearTimeout(timer);
          }
        },
      });
    }
    return r3eRaceLogMod;
  }

  ipcMain.handle('review:racelogs', async () => {
    // iRacing: its own results copies + the live recorder, local only.
    if (getActiveSim() === 'iracing') {
      try {
        const ir = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'irRaceLog.js'));
        return { ok: true, races: ir.listIrRaceLogs(), outlines: {} };
      } catch (err) {
        console.error('[app] iRacing race log list unavailable:', err.message);
        return { ok: false, races: [], error: err.message };
      }
    }
    // RaceRoom: the game's own results files + its public ranked results
    // (cached, fetched in the background) + the live recorder.
    if (getActiveSim() === 'r3e') {
      try {
        return { ok: true, races: await r3eRaceLogModule().listR3eRaceLogs(), outlines: {} };
      } catch (err) {
        console.error('[app] RaceRoom race log list unavailable:', err.message);
        return { ok: false, races: [], error: err.message };
      }
    }
    try {
      const raceLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'raceLog.js'));
      // The async form: a first listing parses every file (~120 MB on Carl's
      // PC) and must hand the main process back between files, not freeze it.
      // Each race's circuit outline rides along, drawn from the bundled
      // circuits so the cards have them with the game shut.
      return { ok: true, ...racelogOutlines.decorateList(await raceLog.listRaceLogsAsync()) };
    } catch (err) {
      console.error('[app] race log list unavailable:', err.message);
      return { ok: false, races: [], error: err.message };
    }
  });

  /**
   * The Stats tab, iRacing (telemetry/iracing/irStats.ts): iRating, SR and
   * licence per category, their trends, and every race with its iR/SR change.
   * Read from this PC's results copies + ratings log only; no Data API. Answers
   * an empty page outside iRacing mode, so a stray call scans nothing.
   */
  ipcMain.handle('review:irStats', async () => {
    if (getActiveSim() !== 'iracing') return { ok: true, stats: { v: 1, categories: [], races: [] } };
    try {
      const st = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'irStats.js'));
      return { ok: true, stats: st.loadIrStats() };
    } catch (err) {
      console.error('[app] iRacing stats unavailable:', err.message);
      return { ok: false, stats: null, error: err.message };
    }
  });

  /** One race's log: `{ ok, log }`. `log.slot` is null when our car was not found. */
  ipcMain.handle('review:racelog', async (_evt, id) => {
    if (typeof id !== 'string' || !id) return { ok: false, log: null, error: 'no race' };
    if (getActiveSim() === 'iracing') {
      try {
        const ir = require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', 'irRaceLog.js'));
        return { ok: true, log: ir.loadIrRaceLog(id) };
      } catch (err) {
        console.error('[app] iRacing race log unavailable:', err.message);
        return { ok: false, log: null, error: err.message };
      }
    }
    if (getActiveSim() === 'r3e') {
      try {
        return { ok: true, log: await r3eRaceLogModule().loadR3eRaceLog(id) };
      } catch (err) {
        console.error('[app] RaceRoom race log unavailable:', err.message);
        return { ok: false, log: null, error: err.message };
      }
    }
    try {
      const raceLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'raceLog.js'));
      // Async and sliced: the sync load held main ~92 ms on a 5 MB race.
      return { ok: true, log: racelogOutlines.decorateLog(await raceLog.loadRaceLogAsync(id)) };
    } catch (err) {
      console.error('[app] race log unavailable:', err.message);
      return { ok: false, log: null, error: err.message };
    }
  });

  /** "Which car was yours?": `{ id, slot }` remembers it, `slot: null` forgets; answers the rebuilt log. */
  ipcMain.handle('review:racelogPick', async (_evt, req) => {
    const id = req && typeof req.id === 'string' ? req.id : '';
    const slot = req && Number.isInteger(req.slot) ? req.slot : null;
    if (!id) return { ok: false, log: null, error: 'no race' };
    try {
      const raceLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'raceLog.js'));
      // Also forgets a driver name that had placed this race on the wrong car.
      if (!(await raceLog.pickSlotAsync(id, slot))) return { ok: false, log: null, error: 'not saved' };
      return { ok: true, log: racelogOutlines.decorateLog(await raceLog.loadRaceLogAsync(id)) };
    } catch (err) {
      console.error('[app] race log pick failed:', err.message);
      return { ok: false, log: null, error: err.message };
    }
  });

  /**
   * One lap in full: its driving trace and the circuit it was driven on.
   *
   * `haveMapKey` is the circuit the renderer is already holding. Clicking
   * through the laps of one session asks for the same track every time, and Le
   * Mans is two thousand points — so the map crosses the bridge once and the
   * renderer keeps it. See `lapDetail.loadLapDetail`.
   */
  ipcMain.handle('review:lap', async (_evt, req) => {
    const id = req && typeof req.id === 'string' ? req.id : '';
    const at = req && typeof req.at === 'string' ? req.at : '';
    if (!id || !at) return { ok: false, detail: null, map: null, error: 'no lap' };
    try {
      const detail = require(path.join(__dirname, '..', 'dist', 'telemetry', 'lapDetail.js'));
      const have = req && typeof req.haveMapKey === 'string' ? req.haveMapKey : '';
      // `vs` is the lap to lay underneath this one. The delta trace and the
      // micro-sector splits are computed HERE rather than in the renderer:
      // they are arithmetic over two full traces, they are the phase's whole
      // claim to correctness, and main is where a test can reach them.
      //
      // Two kinds of comparison lap. `{ id, at }` is one of the driver's own,
      // read off this machine. `{ board: { driverId, trackId, carClass } }` is
      // a lap on the league leaderboard — anyone's — whose trace is fetched
      // from the league and shaped by `lapDetail.detailFromCloudTrace`; from
      // there the two paths are the same maths (`compareWith`).
      const board = req && req.vs && req.vs.board && typeof req.vs.board === 'object'
        ? req.vs.board
        : null;
      if (!board) {
        const vs = req && req.vs && typeof req.vs.id === 'string' && typeof req.vs.at === 'string'
          ? { id: req.vs.id, at: req.vs.at }
          : null;
        return { ok: true, ...detail.loadLapCompare(id, at, vs, have) };
      }

      const alone = detail.loadLapAlone(id, at, have);
      if (!alone.detail) return { ok: true, ...alone };
      const ref = {
        p_driver_id: typeof board.driverId === 'string' ? board.driverId : '',
        p_track_id: typeof board.trackId === 'string' ? board.trackId : '',
        p_car_class: typeof board.carClass === 'string' ? board.carClass : '',
      };
      if (!ref.p_driver_id || !ref.p_track_id || !ref.p_car_class) {
        return { ok: true, ...alone, vsReason: 'no-lap' };
      }
      const res = await authService.rpc('get_lap_trace', ref);
      if (!res.ok) {
        return { ok: true, ...alone, vsReason: res.signedOut ? 'signed-out' : 'unavailable' };
      }
      const other = detail.detailFromCloudTrace(res.body, alone.detail);
      if (!other) return { ok: true, ...alone, vsReason: 'no-trace' };
      return { ok: true, ...detail.compareWith(alone, other) };
    } catch (err) {
      console.error('[app] lap detail unavailable:', err.message);
      return { ok: false, detail: null, map: null, error: err.message };
    }
  });

  /**
   * The league board a local lap belongs on — every driver's best in that
   * class at that circuit, each row saying whether its trace is there to
   * compare against. Resolved from the lap's own `trackKey` through the
   * league's alias table (read-only; an unknown circuit is an empty board, not
   * a new one), so the Review tab never has to know a board's UUID.
   *
   * The DRY board specifically, and that is not a default waiting to be made
   * configurable: this exists to fetch a lap's TRACE, and `lap_traces` has one
   * row per (driver, track, class) with no room for a surface, so the dry board
   * is the only one whose rows have traces behind them. See `traceNeedsSend`
   * in lapLog.ts for the other half of that decision.
   */
  ipcMain.handle('review:board', async (_evt, req) => {
    const trackKey = req && typeof req.trackKey === 'string' ? req.trackKey : '';
    const carClass = req && typeof req.carClass === 'string' ? req.carClass : '';
    if (!trackKey || !carClass) return { ok: false, rows: [], error: 'no lap' };
    const res = await authService.rpc('board_for_lap', {
      // The lap's own sim: its trackKey only means something in that sim's
      // alias table. A lap written before iRacing support has none — LMU.
      p_sim: boardSim(req.sim),
      p_track_key: trackKey,
      p_car_class: carClass,
      p_limit: 200,
      p_condition: 'dry',
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in to compare with the leaderboard.' : res.error || 'Board unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /**
   * Training ▸ Chase: the board for the combo being driven, which lap is
   * chosen and what the ghost is doing about it. See trainingReference.options.
   */
  ipcMain.handle('training:refOptions', async () => {
    try {
      return await trainingRefService().options();
    } catch (err) {
      return { ok: false, rows: [], error: err.message };
    }
  });

  /** Chase `{ choice: 'auto' | 'own' | { driverId, trackId } }` on the combo being driven. */
  ipcMain.handle('training:setRef', async (_evt, req) => {
    try {
      const res = trainingRefService().setChoice(req || {});
      if (!res.ok) return res;
      return await trainingRefService().options();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * The driver's own quickest studiable lap for a board row — the lap the
   * Leaderboard tab opens when a row is compared against. The board names its
   * track by UUID and the lap files by key, so the league is asked which keys
   * mean this track (an admin may have merged two) and the log is searched
   * under all of them.
   */
  ipcMain.handle('review:bestLap', async (_evt, req) => {
    const trackId = req && typeof req.trackId === 'string' ? req.trackId : '';
    const carClass = req && typeof req.carClass === 'string' ? req.carClass : '';
    if (!trackId || !carClass) return { ok: false, lap: null, error: 'no board row' };
    const sim = boardSim(req.sim);
    const res = await authService.rpc('track_keys', { p_sim: sim, p_track_id: trackId });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        lap: null,
        error: res.signedOut ? 'Sign in to compare with the leaderboard.' : res.error || 'Board unavailable.',
      };
    }
    const keys = Array.isArray(res.body) ? res.body.filter((k) => typeof k === 'string') : [];
    try {
      const review = require(path.join(__dirname, '..', 'dist', 'telemetry', 'stintReview.js'));
      // Searched in the board's sim only. The keys are already disjoint (iRacing's
      // are `ir-<TrackID>`), so this is belt and braces, not the separation.
      return { ok: true, lap: review.bestTracedLap(keys, carClass, undefined, sim) };
    } catch (err) {
      console.error('[app] best lap lookup unavailable:', err.message);
      return { ok: false, lap: null, error: err.message };
    }
  });

  /* ---- Race log: jump into the game's replay ----
   *
   * The ▶ on a race-log row. `dist/server/lmuReplay.js` loads the game's own
   * replay of that race and drops the camera on our car five seconds before
   * the event (docs/RACE-LOG-PLAN.md, phase 4). One controller for the app's
   * life, because it REMEMBERS which replay it loaded — the game cannot say —
   * and that memory is what makes a second click a seek instead of a 40 s
   * reload. Built here rather than in the overlay server because the Review
   * tab must work whether or not the server is running. Rebuilt only if the
   * LMU port setting changes.
   *
   * Status changes (loading progress, ready, the user leaving the replay) are
   * pushed as `review:replayChanged`; a load takes up to a minute, so
   * `review:replayOpen` answers as soon as the load is under way.
   */
  let replayController = null;
  let replayControllerPort = 0;
  const getReplayController = () => {
    const settings = loadSettings();
    const port = Number.isFinite(settings.lmuApiPort) ? settings.lmuApiPort : 6397;
    if (!replayController || replayControllerPort !== port) {
      if (replayController) replayController.dispose();
      const mod = require(path.join(__dirname, '..', 'dist', 'server', 'lmuReplay.js'));
      replayController = new mod.LmuReplayController({ port });
      replayControllerPort = port;
      replayController.onStatus((status) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('review:replayChanged', status);
        }
      });
    }
    return replayController;
  };

  ipcMain.handle('review:replayOpen', async (_evt, req) => {
    const raceId = req && typeof req.raceId === 'string' ? req.raceId : '';
    const slot = req ? Number(req.slot) : NaN;
    const et = req ? Number(req.et) : NaN;
    if (!raceId || !Number.isInteger(slot) || !Number.isFinite(et)) {
      return { ok: false, status: null, error: 'no incident' };
    }
    try {
      const status = await getReplayController().openAt({ raceId, slot, et, leadS: 5 });
      return { ok: true, status };
    } catch (err) {
      console.error('[app] replay open failed:', err.message);
      return { ok: false, status: null, error: err.message };
    }
  });

  ipcMain.handle('review:replayStatus', async () => {
    try {
      // A fresh look, so a replay the user has since closed reads as idle.
      return { ok: true, status: await getReplayController().refresh() };
    } catch (err) {
      return { ok: false, status: null, error: err.message };
    }
  });

  ipcMain.handle('review:replayAvailable', async (_evt, req) => {
    const raceId = req && typeof req.raceId === 'string' ? req.raceId : '';
    if (!raceId) return { ok: false, available: false, reason: 'no-results', message: 'No race.' };
    try {
      const res = await getReplayController().findReplayFor(raceId);
      return res.ok
        ? { ok: true, available: true, replayName: res.replay.replayName, sizeBytes: res.replay.sizeBytes }
        : { ok: true, available: false, reason: res.reason, message: res.message };
    } catch (err) {
      console.error('[app] replay lookup failed:', err.message);
      return { ok: false, available: false, reason: 'error', message: err.message };
    }
  });

  /* ---- Community setups ----
   *
   * The setup library's cloud half: publish a library entry (the raw .svm
   * travels whole, alongside its parsed values), browse everyone's shares,
   * download one back into BOTH the sim's own Settings tree (so it appears in
   * the game's setup screen) and the local library (so the panel can stage
   * it), and rate what you have downloaded. All five are thin wrappers over
   * security-definer RPCs — the server owns the download gate and the
   * one-rating-per-driver rule.
   *
   * "Verified" lap times are attached HERE, in main, never typed by the
   * renderer: the uploader's (and rater's) best clean lap for the setup's
   * track+class comes straight from the local lap database.
   */

  /**
   * The renderer never invents a lap time; main looks it up or sends null.
   * With a fingerprint, the lap log is asked for the best clean lap DRIVEN ON
   * that setup first (`onSetup: true` — attribution proven by the stamp each
   * v4 lap carries); the plain track+class best is the labelled fallback.
   */
  const verifiedBest = (trackName, carClass, fingerprint) => {
    try {
      const lapLog = require(path.join(__dirname, '..', 'dist', 'telemetry', 'lapLog.js'));
      if (fingerprint) {
        const on = lapLog.bestOnSetup(trackName, carClass, fingerprint);
        if (on) return { lapMs: on.lapMs, onSetup: true };
      }
      const hit = bestLapFor(lapLog.buildUploadPlan().bests, { trackName, carClass });
      return { lapMs: hit ? hit.lapMs : null, onSetup: false };
    } catch {
      return { lapMs: null, onSetup: false };
    }
  };

  const cloudFail = (res, verb) => ({
    ok: false,
    signedOut: !!res.signedOut,
    error: res.signedOut ? `Sign in to ${verb} community setups.` : res.error || 'Community unavailable.',
  });

  /** Every public setup, light rows — the renderer filters/sorts locally. */
  ipcMain.handle('setupcloud:list', async () => {
    const res = await authService.rpc('browse_setups', {});
    if (!res.ok) return { ...cloudFail(res, 'browse'), rows: [] };
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  ipcMain.handle('setupcloud:publish', async (_evt, payload) => {
    const p = payload || {};
    try {
      const lib = getSetupLibrary();
      let entry = lib.list().find((e) => e.id === String(p.id));
      if (!entry) return { ok: false, error: 'setup not in library' };
      if (!entry.trackFolder && typeof p.trackFolder === 'string' && p.trackFolder) {
        // A setup imported from outside LMU's Settings folders: the driver
        // named its track in the publish dialog. Kept on the entry, so Send
        // to game works for it too.
        const set = lib.update(entry.id, { trackFolder: p.trackFolder });
        if (!set.ok) return set;
        entry = set.entry;
      }
      if (!entry.trackFolder) {
        console.error(`[app] setup publish refused: "${entry.name}" has no track`);
        return { ok: false, error: 'Pick the track this setup is for first.', needsTrack: true };
      }
      const svmText = fs.readFileSync(
        path.join(app.getPath('userData'), 'setups', 'files', entry.fileName),
        'utf8',
      );
      const fp = require(path.join(__dirname, '..', 'dist', 'telemetry', 'setupFingerprint.js'))
        .fingerprintValues(entry.values || {});
      const best = verifiedBest(entry.trackName, entry.carClass, fp);
      const res = await authService.rpc('publish_setup', {
        p_name: String(p.name || entry.name).slice(0, 60),
        p_notes: String(p.notes ?? entry.notes ?? '').slice(0, 500),
        p_track_folder: entry.trackFolder,
        p_track_name: entry.trackName || '',
        p_car: entry.car || '',
        p_car_class: entry.carClass || '',
        p_vehicle_class: entry.vehicleClass || '',
        p_session_type: entry.sessionType || '',
        p_tags: Array.isArray(p.tags) ? p.tags.map((t) => String(t).slice(0, 24)).slice(0, 8) : [],
        p_values: entry.values || {},
        p_svm: svmText,
        p_best_lap_ms: best.lapMs,
        p_app_version: app.getVersion(),
        p_fingerprint: fp,
        p_best_lap_on_setup: best.onSetup,
      });
      if (!res.ok) return cloudFail(res, 'publish');
      const body = res.body || {};
      if (!body.ok) return { ok: false, error: `Publish refused (${body.reason || 'unknown'}).` };
      return { ok: true, id: body.id };
    } catch (err) {
      console.error('[app] setup publish failed:', err.message);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('setupcloud:unpublish', async (_evt, payload) => {
    const res = await authService.rpc('unpublish_setup', { p_id: String(payload && payload.id) });
    if (!res.ok) return cloudFail(res, 'manage');
    return { ok: !!(res.body && res.body.ok) };
  });

  /**
   * Download = three landings from one fetch: the raw .svm into the sim's own
   * Settings/<trackFolder>/ (that alone makes it loadable in-game), a copy
   * into the local library via the normal import path, and — when LMU is
   * running — a refreshsetups poke so the game's list updates without a
   * restart. The sim tree being missing degrades to library-only, reported.
   */
  ipcMain.handle('setupcloud:download', (_evt, payload) =>
    downloadCommunitySetup(String(payload && payload.id)),
  );
  // Shared with the phone's "Send to PC" (companion-cloud.js).
  downloadCommunitySetup = async (setupId) => {
    const res = await authService.rpc('download_setup', { p_id: setupId });
    if (!res.ok) return cloudFail(res, 'download');
    const body = res.body || {};
    if (!body.ok || !body.setup) return { ok: false, error: `Download refused (${body.reason || 'unknown'}).` };
    const s = body.setup;
    try {
      // One name rule for every file we put on disk: plain ASCII, because LMU
      // leaves non-ASCII .svm names out of Browse Setups (simFileBase). The
      // library and the cloud keep the real name.
      const { simFileBase } = require(path.join(__dirname, '..', 'dist', 'telemetry', 'setupLibrary.js'));
      const displayName = String(s.name || '').trim() || 'Community setup';
      const safe = simFileBase(displayName);

      // Stage the file once under its readable name, then let the normal
      // import path file it into the library with full metadata.
      const stagingDir = path.join(app.getPath('userData'), 'setups', 'share');
      fs.mkdirSync(stagingDir, { recursive: true });
      const staged = path.join(stagingDir, `${safe}.svm`);
      fs.writeFileSync(staged, s.svm);
      const imported = getSetupLibrary().importFrom(staged, {
        name: s.name,
        trackFolder: s.trackFolder,
        trackName: s.trackName,
        sessionType: s.sessionType,
      });

      // Into the sim's own tree, where the in-game setup screen looks. Same
      // writer the library's "Send to game" uses, so a download and a manual
      // install land under identical names and neither can clobber a file the
      // driver already had.
      const lib = getSetupLibrary();
      const placed = lib.writeIntoSim(s.svm, displayName, s.trackFolder || '');
      if (placed.ok) {
        await lib.pokeSim();
        sendIngameNotice({
          kind: 'ok',
          text: `“${placed.inGameName}” is in your custom setups — pit garage → Setups`,
          dwellMs: 9000,
        });
      }
      return {
        ok: true,
        inGame: placed.ok,
        inGameName: placed.inGameName || null,
        inGameError: placed.ok ? null : placed.error,
        trackFolder: s.trackFolder || '',
        trackName: s.trackName || '',
        entry: imported.ok ? imported.entry : null,
        setup: { ...s, svm: undefined },
      };
    } catch (err) {
      console.error('[app] setup download failed:', err.message);
      return { ok: false, error: err.message };
    }
  };

  ipcMain.handle('setupcloud:rate', async (_evt, payload) => {
    const p = payload || {};
    const stars = Math.max(1, Math.min(5, Math.round(Number(p.stars) || 0)));
    const best = verifiedBest(
      String(p.trackName || ''),
      String(p.carClass || ''),
      String(p.fingerprint || ''),
    );
    const res = await authService.rpc('rate_setup', {
      p_id: String(p.id),
      p_stars: stars,
      p_lap_ms: best.lapMs,
      p_lap_on_setup: best.onSetup,
    });
    if (!res.ok) return cloudFail(res, 'rate');
    const body = res.body || {};
    if (!body.ok) {
      const why =
        body.reason === 'not_downloaded'
          ? 'Download the setup before rating it.'
          : body.reason === 'own_setup'
            ? 'You cannot rate your own setup.'
            : `Rating refused (${body.reason || 'unknown'}).`;
      return { ok: false, error: why };
    }
    return { ok: true, avgStars: body.avgStars, ratingCount: body.ratingCount };
  });

  /* ---- Feedback + admin panel ----
   *
   * Thin, like the leaderboard handlers: auth.js owns the token and the call,
   * and the RPCs authorise themselves server-side (submit_feedback needs a
   * session; the admin_* functions check is_admin). Main just shapes the result
   * the way the renderer expects — `signedOut` reported as a state, never an
   * error — and clamps the inputs.
   */

  /** File one suggestion/bug from the Suggestions tab. */
  ipcMain.handle('feedback:submit', async (_evt, payload) => {
    const p = payload || {};
    const kind = ['idea', 'bug', 'other'].includes(p.kind) ? p.kind : 'idea';
    const message = typeof p.message === 'string' ? p.message.trim() : '';
    if (!message) return { ok: false, error: 'Type a message first.' };
    const res = await authService.rpc('submit_feedback', {
      p_kind: kind,
      p_message: message.slice(0, 4000),
      p_app_version: app.getVersion(),
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in to send feedback.' : res.error || 'Could not send.',
      };
    }
    return { ok: true, id: res.body };
  });

  /**
   * File a bug report (THE-32): the same feedback row as above, plus a Linear
   * issue the report-problem edge function opens with the logs attached. The
   * logs are read here — tail only, Windows user name scrubbed — and only when
   * the driver left "Attach my logs" ticked.
   *
   * A 404 means the function is not deployed yet (an app newer than the
   * cloud), so the report falls back to the plain RPC rather than being lost.
   */
  ipcMain.handle('feedback:report', async (_evt, payload) => {
    const p = payload || {};
    const message = typeof p.message === 'string' ? p.message.trim().slice(0, 4000) : '';
    if (!message) return { ok: false, error: 'Type a message first.' };
    const logs = p.attachLogs ? await problemReport.collectReportLogs(app.getPath('userData')) : [];
    const version = app.getVersion();
    const res = await authService.functionsInvoke(
      'report-problem',
      {
        message,
        appVersion: version,
        os: `${process.platform} ${os.release()}`,
        channel: updateChannel.channelForVersion(version),
        logs,
      },
      { timeoutMs: 45000 },
    );
    if (res.ok) return { ok: true, id: res.body.id, logs: res.body.logs || 0 };
    if (res.status === 404) {
      const fallback = await authService.rpc('submit_feedback', {
        p_kind: 'bug',
        p_message: message,
        p_app_version: version,
      });
      if (fallback.ok) return { ok: true, id: fallback.body, logs: 0 };
    }
    return {
      ok: false,
      signedOut: !!res.signedOut,
      error: res.signedOut ? 'Sign in to send a bug report.' : res.error || 'Could not send.',
    };
  });

  /**
   * Replies the league has written that this driver has not read yet.
   *
   * Called on panel start and again after a sign-in, which is why a signed-out
   * result is reported as an empty list rather than an error: at boot there is
   * very often no session yet, and an unread check is not something to put a
   * red message on screen about.
   */
  ipcMain.handle('feedback:unreadReplies', async () => {
    const res = await authService.rpc('feedback_unread_replies', {});
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, rows: [] };
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /** Acknowledge one reply, so it stops being offered. */
  ipcMain.handle('feedback:markReplySeen', async (_evt, payload) => {
    const id = Number((payload || {}).id);
    if (!Number.isFinite(id)) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('feedback_mark_reply_seen', { p_id: id });
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Failed.' };
    return { ok: true };
  });

  /**
   * League calendar for the Schedule tab: Thursday + Saturday championships
   * from SimGrid. The Bearer token stays in electron/simgrid.js; this handler
   * only ever returns names, times and https signup URLs.
   */
  ipcMain.handle('schedule:get', async (_evt, query) => {
    const payload = await readLeagueSchedule({ force: !!(query && query.force) });
    // A live read is also the web pit wall's copy (electron/schedule-cloud.js).
    scheduleCloud.offer('league', payload);
    return payload;
  });

  /**
   * The game's OWN calendar for the Schedule tab: the three daily tiers, the
   * solo weekly and the team specials, from RaceOS. Handled here rather than in
   * the renderer because it needs a Steam session ticket out of the running
   * game, and because the access token must never cross the preload bridge —
   * the renderer only ever sees names, tracks and UTC times.
   */
  ipcMain.handle('schedule:dailies', async (_evt, query) => {
    const payload = await readDailySchedule({ force: !!(query && query.force) });
    // Only a LIVE read is shared — schedule-core's forPublish drops a copy
    // restored from disk, so the game being shut costs the web nothing.
    scheduleCloud.offer('dailies', payload);
    return payload;
  });

  /* ---- Race reminders ----
   *
   * A bell on a start, announced at five minutes and at two. The scheduler
   * lives in electron/race-reminders.js and keeps running with the panel shut.
   */
  ipcMain.handle('reminders:list', () => raceReminders.list());
  ipcMain.handle('reminders:toggle', (_evt, entry) => raceReminders.toggle(entry || {}));
  ipcMain.handle('reminders:settings', (_evt, partial) => raceReminders.setSettings(partial || {}));

  /**
   * Whether the signed-in driver is a league admin — decides whether the panel
   * shows the Admin tab at all. A non-admin (or signed-out) driver just gets
   * `isAdmin: false`; the RPC never raises for them.
   */
  ipcMain.handle('admin:whoami', async () => {
    const res = await authService.rpc('admin_whoami', {});
    if (!res.ok) return { ok: false, isAdmin: false, signedOut: !!res.signedOut };
    return { ok: true, isAdmin: res.body === true };
  });

  /** The admin dashboard's headline numbers (usage, versions, 14-day trend). */
  ipcMain.handle('admin:overview', async () => {
    const res = await authService.rpc('admin_usage_overview', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || {} };
  });

  /**
   * Feature + overlay analytics (migration 0022): what the app is used FOR.
   *
   * `days` sizes the daily series only; the headline windows are fixed at
   * today / 7d / 30d server-side. Aggregates only, like every other admin read
   * here — there is no RPC that returns one driver's usage.
   */
  ipcMain.handle('admin:analytics', async (_evt, query) => {
    const days = Number((query || {}).days);
    const res = await authService.rpc('admin_feature_analytics', {
      p_days: Number.isFinite(days) ? Math.min(90, Math.max(7, Math.round(days))) : 30,
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || {} };
  });

  /**
   * One feature counter from the panel. Fire-and-forget (`ipcMain.on`, not
   * `handle`) because the renderer has nothing to do with the answer and a tab
   * switch must not wait on a disk write. The store clamps and validates; this
   * only has to keep an obviously malformed payload out of it.
   */
  ipcMain.on('usage:feature', (_evt, payload) => {
    try {
      const p = payload || {};
      if (typeof p.feature !== 'string' || !p.feature) return;
      featureUsage.feature(p.feature, { uses: p.uses, seconds: p.seconds });
    } catch {
      /* a counter must never be the thing that breaks a click */
    }
  });

  /**
   * The strategy corpus (migration 0015): how many pit stops and consumption
   * laps have landed from every driver, and per class/track where it is deep
   * enough to fit. Aggregates only — the RPC never returns a row.
   */
  ipcMain.handle('admin:strategyCorpus', async () => {
    const res = await authService.rpc('admin_strategy_corpus', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || {} };
  });

  /** The feedback inbox, optionally filtered by status. */
  ipcMain.handle('admin:feedback', async (_evt, query) => {
    const q = query || {};
    const status = ['new', 'planned', 'in_progress', 'done', 'declined'].includes(q.status)
      ? q.status
      : null;
    const res = await authService.rpc('admin_feedback_list', { p_status: status, p_limit: 200 });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /**
   * The driver roster — one row per account with name, email, how many times
   * the app has been opened, and when it was last open. Search and sort are
   * pushed to the server so a growing league does not turn into a growing
   * download; both are whitelisted there as well as here.
   */
  ipcMain.handle('admin:users', async (_evt, query) => {
    const q = query || {};
    const search = typeof q.search === 'string' ? q.search.trim().slice(0, 80) : '';
    const sort = ['last_seen', 'logins', 'name', 'joined', 'access'].includes(q.sort)
      ? q.sort
      : 'last_seen';
    const res = await authService.rpc('admin_users_list', {
      p_search: search || null,
      p_sort: sort,
      p_limit: 500,
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /** Triage one feedback item to a new status. */
  ipcMain.handle('admin:setFeedbackStatus', async (_evt, payload) => {
    const p = payload || {};
    const id = Number(p.id);
    const status = ['new', 'planned', 'in_progress', 'done', 'declined'].includes(p.status)
      ? p.status
      : null;
    if (!Number.isFinite(id) || !status) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_feedback_set_status', { p_id: id, p_status: status });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not update.',
      };
    }
    return { ok: true };
  });

  /**
   * Answer one feedback item, optionally moving its status in the same call.
   *
   * The reply is clamped to the same 4000 characters as the message it answers
   * — the RPC clamps too, but a renderer that has already lost the tail is a
   * clearer bug than a server that silently truncated.
   */
  ipcMain.handle('admin:replyFeedback', async (_evt, payload) => {
    const p = payload || {};
    const id = Number(p.id);
    const reply = typeof p.reply === 'string' ? p.reply.trim() : '';
    const status = ['new', 'planned', 'in_progress', 'done', 'declined'].includes(p.status)
      ? p.status
      : null;
    if (!Number.isFinite(id)) return { ok: false, error: 'bad arguments' };
    if (!reply) return { ok: false, error: 'Write a reply first.' };
    const res = await authService.rpc('admin_feedback_reply', {
      p_id: id,
      p_reply: reply.slice(0, 4000),
      p_status: status,
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not send the reply.',
      };
    }
    return { ok: true };
  });

  /** Withdraw a reply — for the one sent against the wrong item. */
  ipcMain.handle('admin:clearFeedbackReply', async (_evt, payload) => {
    const id = Number((payload || {}).id);
    if (!Number.isFinite(id)) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_feedback_clear_reply', { p_id: id });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not remove the reply.',
      };
    }
    return { ok: true };
  });

  /**
   * Accounts whose card has failed, soonest deadline first.
   *
   * Rows carry the deadline the SERVER computed, not a day count worked out
   * here — the same rule that decides entitlement, so the admin list and the
   * lock can never tell different stories.
   */
  ipcMain.handle('admin:pastDue', async () => {
    const res = await authService.rpc('admin_billing_past_due', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /**
   * Cancelled trials and subscriptions, still-cancelling first (migration
   * 0041). Whether a row was a trial or a paid subscription is decided by the
   * server from Stripe's own dates, so the Members card and the Billing churn
   * chart are reading the same facts.
   */
  ipcMain.handle('admin:cancellations', async () => {
    const res = await authService.rpc('admin_billing_cancellations', { p_limit: 200 });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
        rows: [],
      };
    }
    return { ok: true, rows: Array.isArray(res.body) ? res.body : [] };
  });

  /* ---- Admin: free access (league comps + voucher codes, v0.69.0) ---- */

  /** Codes issued + accounts currently comped, for the Free access card. */
  ipcMain.handle('admin:freeAccess', async () => {
    const res = await authService.rpc('admin_free_access_list', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || { codes: [], comps: [] } };
  });

  /** Cut N single-use league codes, all carrying the same note. */
  ipcMain.handle('admin:issueCodes', async (_evt, payload) => {
    const p = payload || {};
    const count = Math.max(1, Math.min(50, Math.round(Number(p.count) || 1)));
    const note = typeof p.note === 'string' ? p.note.trim().slice(0, 120) : '';
    const res = await authService.rpc('admin_issue_league_codes', {
      p_count: count,
      p_note: note,
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not issue codes.',
      };
    }
    return { ok: true, codes: Array.isArray(res.body) ? res.body : [] };
  });

  /* ---- Hardware dash codes (migration 0053): one per box. ---- */

  const adminDashError = (res, what) => ({
    ok: false,
    signedOut: !!res.signedOut,
    error: res.signedOut ? 'Sign in as an admin.' : res.error || what,
  });

  ipcMain.handle('admin:dashCodes', async () => {
    const res = await authService.rpc('admin_dash_codes', {});
    if (!res.ok) return adminDashError(res, 'Unavailable.');
    return { ok: true, codes: Array.isArray(res.body) ? res.body : [] };
  });

  ipcMain.handle('admin:issueDashCodes', async (_evt, payload) => {
    const p = payload || {};
    const res = await authService.rpc('admin_issue_dash_codes', {
      p_count: Math.max(1, Math.min(200, Math.round(Number(p.count) || 1))),
      p_note: typeof p.note === 'string' ? p.note.trim().slice(0, 120) : '',
    });
    if (!res.ok) return adminDashError(res, 'Could not issue codes.');
    return { ok: true, codes: Array.isArray(res.body) ? res.body : [] };
  });

  ipcMain.handle('admin:dashCodeSet', async (_evt, payload) => {
    const p = payload || {};
    if (typeof p.code !== 'string' || !['revoke', 'restore', 'release'].includes(p.action)) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_dash_code_set', { p_code: p.code, p_action: p.action });
    if (!res.ok) return adminDashError(res, 'Could not change that code.');
    const b = res.body || {};
    // The admin may have registered it themselves: see the change straight away.
    if (b.ok) void hardwareDash.refresh();
    return b.ok ? { ok: true } : { ok: false, error: b.error || 'Could not change that code.' };
  });

  /**
   * The Billing section's numbers: the free/trial/paying mix, today's run rate,
   * and twelve months of MRR and churn. One RPC because they are one picture —
   * a chart that disagrees with the tile above it is worse than no chart.
   */
  ipcMain.handle('admin:billing', async () => {
    const res = await authService.rpc('admin_billing_overview', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || null };
  });

  /**
   * Put an account on free access. The reason is whitelisted here as well as in
   * the RPC — the database coerces anything unexpected to 'league', and a
   * silently changed reason is the sort of thing nobody notices until they are
   * trying to work out why a paying customer was never charged.
   */
  ipcMain.handle('admin:grantFree', async (_evt, payload) => {
    const p = payload || {};
    const id = typeof p.userId === 'string' ? p.userId : '';
    const reason = ['league', 'beta', 'friend', 'staff'].includes(p.reason) ? p.reason : null;
    if (!id || !reason) return { ok: false, error: 'bad arguments' };
    const note = typeof p.note === 'string' ? p.note.trim().slice(0, 120) : '';
    const res = await authService.rpc('admin_grant_free_access', {
      p_user_id: id,
      p_reason: reason,
      p_note: note,
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not grant access.',
      };
    }
    return { ok: true };
  });

  /** Pull an account's free access (and burn any code it redeemed). */
  ipcMain.handle('admin:revokeFree', async (_evt, payload) => {
    const id = payload && typeof payload.userId === 'string' ? payload.userId : '';
    if (!id) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_revoke_free_access', { p_user_id: id });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Could not revoke.',
      };
    }
    return { ok: true };
  });

  /* ---- Bindable actions ---- */

  /**
   * The action catalog plus each one's current binding, for the Bindings card.
   * Built fresh per call: the driving-aid actions come from LMU's own bind file,
   * so the list changes when the driver rebinds in-game.
   */
  ipcMain.handle('actions:list', () => {
    const settings = loadSettings();
    const { wheelForUi } = require('./wheelBindings');
    const { describeButton } = require('./gamepad');
    return getActions()
      .list()
      // LMU's pit actions only in LMU mode (actions.js `sims`).
      .filter((a) => actionOnThisSim(a, simOf(settings)))
      .map((a) => ({
        ...a,
        binding: settings.actionBindings[a.id] || '',
        // { inc: [{device, button, label}…], dec: […] } or null.
        wheel: wheelForUi(settings.wheelBindings[a.id], describeButton),
      }));
  });

  // --- Race engineer -------------------------------------------------------
  ipcMain.handle('engineer:status', () => getEngineer().status());
  ipcMain.handle('engineer:download', async (_evt, voiceId) => {
    try {
      await getEngineer().download(String(voiceId));
      // A finished download may be the missing piece — bring the service up.
      await syncEngineer();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('engineer:preview', (_evt, voiceId) => getEngineer().preview(String(voiceId)));
  ipcMain.handle('engineer:test', () => getEngineer().test());
  ipcMain.handle('engineer:ask', () => {
    featureUsage.feature('action:engineer.ask');
    return getEngineer().ask();
  });
  ipcMain.handle('engineer:downloadStt', async () => {
    try {
      await getEngineer().downloadStt();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('engineer:removeVoice', (_evt, voiceId) => {
    try {
      return { ok: true, bytes: getEngineer().removeVoice(String(voiceId)) };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('engineer:removeUnusedVoices', () => {
    try {
      return { ok: true, ...getEngineer().removeUnusedVoices() };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    }
  });
  ipcMain.handle('engineer:rate', (_evt, id, rating) => getEngineer().rate(String(id), String(rating)));
  // The microphone picker. Both run a short-lived PowerShell child — device
  // enumeration never happens on this thread (a wedged USB device once held
  // main for ~10 s inside DirectInput; see gamepad.js).
  ipcMain.handle('engineer:scanMics', () => getEngineer().scanMics());
  ipcMain.handle('engineer:testMic', (_evt, id) => getEngineer().testMic(typeof id === 'string' ? id : ''));
  // A fixed page, never a renderer-supplied address: Windows' microphone
  // privacy switches, for the "Windows is blocking the microphone" line.
  ipcMain.handle('engineer:openMicPrivacy', () => {
    void shell.openExternal('ms-settings:privacy-microphone');
    return { ok: true };
  });

  /* ---- Team tab (pit-wall view) ---- */
  // Subscribe answers with the current snapshot so the tab paints on entry
  // instead of waiting out the 1 s push cadence; pushes then keep it live.
  ipcMain.handle('team:subscribe', () => {
    teamViewOpen = true;
    lastTeamPushAt = 0; // next frame pushes immediately
    // `everything` — a fresh subscriber has no cached history or map shape.
    return lastFeedFrame ? teamSnapshotWithExtras(lastFeedFrame, Date.now(), true) : null;
  });
  ipcMain.handle('team:unsubscribe', () => {
    teamViewOpen = false;
  });

  /* ---- Teams + relay (Phase 2, electron/team-cloud.js) ----
   * Thin pass-throughs: the module owns the state and pushes changes over
   * 'team:cloud' (roster/publish status) and 'team:relay' (watched car). */
  ipcMain.handle('team:cloudState', () => teamCloud.stateForUi());
  ipcMain.handle('team:refreshTeams', () => teamCloud.refreshTeams().then(() => teamCloud.stateForUi()));
  ipcMain.handle('team:create', (_evt, name) => teamCloud.createTeam(name));
  ipcMain.handle('team:join', (_evt, code) => teamCloud.joinTeam(code));
  ipcMain.handle('team:leave', (_evt, id) => teamCloud.leaveTeam(id));
  ipcMain.handle('team:delete', (_evt, id) => teamCloud.deleteTeam(id));
  ipcMain.handle('team:removeMember', (_evt, id, userId) => teamCloud.removeMember(id, userId));
  ipcMain.handle('team:rotateCode', (_evt, id) => teamCloud.rotateCode(id));
  ipcMain.handle('team:rename', (_evt, id, name) => teamCloud.renameTeam(id, name));
  ipcMain.handle('team:setActive', (_evt, id) => teamCloud.setActiveTeam(id));
  ipcMain.handle('team:watch', (_evt, on) => teamCloud.setWatching(!!on));

  /* ---- Stint plan (electron/planner-cloud.js), beta channel only ----
   * One door for its reads and writes; the module answers in words. */
  ipcMain.handle('planner:call', (_evt, name, ...args) => {
    if (!stintPlanOn() || !Object.hasOwn(plannerCloud.api, name)) {
      return { ok: false, reason: 'off', error: 'The stint plan is not switched on yet.' };
    }
    return plannerCloud.api[name](...args);
  });
  /* Whether this PC writes our stops into that race, and the switch for it. */
  ipcMain.handle('planner:link-state', (_evt, eventId) => plannerLink.linkState(eventId));
  ipcMain.handle('planner:link', (_evt, eventId, on) => plannerLink.link(eventId, on === true));

  /* Communities and their Discord channels — Settings ▸ Discord. Pushes
   * 'discord:state' whenever either list changes. The webhook URL travels one
   * way only: in on save, never back out. */
  ipcMain.handle('discord:state', () => discordCloud.stateForUi());
  ipcMain.handle('discord:refresh', () =>
    discordCloud.refresh().then(() => discordCloud.stateForUi()));
  ipcMain.handle('discord:createCommunity', (_evt, name) => discordCloud.createCommunity(name));
  ipcMain.handle('discord:joinCommunity', (_evt, code) => discordCloud.joinCommunity(code));
  ipcMain.handle('discord:leaveCommunity', (_evt, id) => discordCloud.leaveCommunity(id));
  ipcMain.handle('discord:rotateCode', (_evt, id) => discordCloud.rotateCode(id));
  ipcMain.handle('discord:removeMember', (_evt, id, userId) =>
    discordCloud.removeMember(id, userId));
  ipcMain.handle('discord:setShare', (_evt, id, share) => discordCloud.setShare(id, share));
  ipcMain.handle('discord:roster', (_evt, id) => discordCloud.roster(id));
  ipcMain.handle('discord:saveChannel', (_evt, input) => discordCloud.saveChannel(input));
  ipcMain.handle('discord:deleteChannel', (_evt, id) => discordCloud.deleteChannel(id));
  ipcMain.handle('discord:testWebhook', (_evt, url) => discordCloud.testWebhook(url));

  /** Bind (or clear, with an empty accelerator) one action. */
  ipcMain.handle('actions:bind', (_evt, actionId, accelerator) => {
    if (typeof actionId !== 'string' || typeof accelerator !== 'string') {
      return { ok: false, error: 'bad arguments' };
    }
    const current = loadSettings();
    const next = {
      ...current,
      actionBindings: { ...current.actionBindings, [actionId]: accelerator.trim() },
    };
    const legacyKey = LEGACY_SHORTCUT_ACTIONS[actionId];
    if (legacyKey) next[legacyKey] = accelerator.trim();
    saveSettings(next);
    const applied = applyBindings(next);
    pushSettings(next);
    const failure = applied.failed.find((f) => f.action === actionId);
    return { ok: !failure, error: failure ? failure.reason : undefined, settings: next };
  });

  /* ---- Phone companion (electron/companion-cloud.js) ---- */
  ipcMain.handle('companion:state', () =>
    companion ? companion.stateForUi() : { enabled: true, pitCalls: [], messages: [] },
  );
  ipcMain.handle('companion:answer', (_evt, id, answer) =>
    typeof id === 'string' ? answerPitCall(id, answer) : { ok: false, error: 'bad arguments' },
  );
  ipcMain.handle('companion:dismiss', (_evt, id) =>
    companion ? companion.dismiss(String(id)) : { ok: false },
  );

  /* ---- The phone's button board (electron/board-link.js) ---- */
  ipcMain.handle('board:state', () => boardForUi());
  ipcMain.handle('board:allow', () => (boardLink ? boardLink.allow() : { ok: false, error: 'Not ready yet. Try again.' }));
  ipcMain.handle('board:cancel', () => (boardLink ? boardLink.cancelCode() : { ok: false }));
  ipcMain.handle('board:forget', (_evt, id) => (boardLink ? boardLink.forget(String(id)) : { ok: false }));

  /** Fire an action from the UI — used by the "test" button beside each row. */
  ipcMain.handle('actions:run', async (_evt, actionId, dir) => {
    if (typeof actionId !== 'string') return { ok: false, error: 'bad action id' };
    return runAction(actionId, Number(dir) || 1);
  });

  /* ---- Wheel bindings ---- */

  /** Attached controllers plus whether the reader works on this host. */
  /**
   * LMU's own controls file. The overlay can only press what the game has bound
   * to a KEY, and most drivers have their aids on wheel buttons — so on a fresh
   * rig these controls are simply unusable until something writes the missing
   * binds. See server/lmuBinder for the key pool and why it cannot collide.
   */
  const lmuBinder = () => {
    try {
      return require(path.join(__dirname, '..', 'dist', 'server', 'lmuBinder.js'));
    } catch {
      return null;
    }
  };

  ipcMain.handle('lmu:paths', () => {
    const mod = lmuPaths();
    if (!mod) return { ok: false, error: 'path finder unavailable (build not present)' };
    try {
      return { ok: true, ...mod.describeLmuPaths() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  /**
   * "Tell it where to look" — the folder picker behind the Game folder card.
   *
   * Validated on the way in rather than trusted, because every near-miss in a
   * folder dialog is a plausible thing to pick (`UserData\player` most of all,
   * since that is the folder the setup docs name). `normalizeLmuRoot` walks
   * each of them to the install root and only refuses a folder that genuinely
   * is not the game — at which point saying so beats storing a path that will
   * fail silently later.
   */
  ipcMain.handle('lmu:pickPath', async () => {
    const mod = lmuPaths();
    if (!mod) return { ok: false, error: 'path finder unavailable (build not present)' };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Where is Le Mans Ultimate installed?',
      properties: ['openDirectory'],
      message: 'Pick the folder containing "Le Mans Ultimate.exe".',
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    return applyLmuRoot(mod, res.filePaths[0]);
  });

  /** The typed-path route, for a driver who would rather paste than browse. */
  ipcMain.handle('lmu:setPath', (_evt, folder) => {
    const mod = lmuPaths();
    if (!mod) return { ok: false, error: 'path finder unavailable (build not present)' };
    if (typeof folder !== 'string' || !folder.trim()) {
      // The explicit "go back to finding it yourself" case.
      const settings = loadSettings();
      saveSettings({ ...settings, lmuRoot: '' });
      setupLibrary = null;
      return { ok: true, cleared: true, ...mod.describeLmuPaths() };
    }
    return applyLmuRoot(mod, folder);
  });

  /** Shared tail of both routes: validate, store, republish, re-read. */
  function applyLmuRoot(mod, folder) {
    const root = mod.normalizeLmuRoot(folder);
    if (!root) {
      return {
        ok: false,
        error:
          `That folder does not look like a Le Mans Ultimate install — nothing named ` +
          `"Le Mans Ultimate.exe" and no UserData\player inside it. Pick the folder the ` +
          `game itself is in (the one Steam opens with "Browse local files").`,
      };
    }
    const settings = loadSettings();
    saveSettings({ ...settings, lmuRoot: root }); // saveSettings republishes the env var
    // The library caches its settings folder; drop it so the next Get/Load
    // builds against the folder just chosen.
    setupLibrary = null;
    return { ok: true, ...mod.describeLmuPaths() };
  }

  ipcMain.handle('lmuBind:plan', () => {
    const mod = lmuBinder();
    if (!mod) return { ok: false, error: 'binder unavailable (build not present)' };
    return { ok: true, ...mod.planLmuBindings() };
  });

  ipcMain.handle('lmuBind:apply', () => {
    const mod = lmuBinder();
    if (!mod) return { ok: false, error: 'binder unavailable (build not present)', written: [] };
    return mod.applyLmuBindings();
  });

  ipcMain.handle('lmuBind:restore', () => {
    const mod = lmuBinder();
    if (!mod) return { ok: false, error: 'binder unavailable (build not present)' };
    return mod.restoreLmuBindings();
  });

  /*
   * Shared-memory plugin health, for the panel's status card.
   *
   * This exists because the plugin can be installed perfectly and still never
   * load: it links against MSVCR120 (VC++ 2013), and on a machine without that
   * runtime LMU skips it silently — no buffers, no delta, no radar, no map,
   * and nothing anywhere saying why. Read-only; the install itself still
   * happens on server startup.
   */
  const pluginInstaller = () => {
    try {
      return require(path.join(__dirname, '..', 'dist', 'server', 'pluginInstaller.js'));
    } catch {
      return null;
    }
  };

  ipcMain.handle('plugin:status', () => {
    const mod = pluginInstaller();
    if (!mod) return { ok: false, error: 'installer unavailable (build not present)' };
    return { ok: true, ...mod.inspectSharedMemoryPlugin() };
  });

  /** Retry the install now — the "I closed the game" button. */
  ipcMain.handle('plugin:install', () => {
    const mod = pluginInstaller();
    if (!mod) return { ok: false, error: 'installer unavailable (build not present)' };
    try {
      return { ok: true, ...mod.ensureSharedMemoryPlugin() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('wheel:devices', async () => {
    const g = getGamepad();
    // A full re-enumeration, so a wheel plugged in since boot is picked up —
    // opening alone never did that, whatever the old comment here claimed.
    await g.rescan();
    g.setActive(true);
    const devices = g.list();
    syncGamepad();
    return { available: g.available, error: g.failed, devices, problems: g.problems };
  });

  /**
   * Wait for the operator to press a wheel button, for binding capture.
   * Resolves with the button, or after a timeout so a stuck capture cannot
   * leave the reader polling forever.
   */
  ipcMain.handle('wheel:capture', async () => {
    if (wheelCapture) {
      wheelCapture.resolve({ ok: false, error: 'another capture is already open' });
      wheelCapture = null;
    }
    const g = getGamepad();
    if (!g.available) return { ok: false, error: g.failed || 'controller input unavailable' };

    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (wheelCapture && wheelCapture.timer === timer) {
          wheelCapture = null;
          syncGamepad();
          resolve({ ok: false, error: 'timed out — no button pressed' });
        }
      }, 10000);
      timer.unref?.();
      wheelCapture = {
        timer,
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
      };
      syncGamepad();
    });
  });

  /**
   * Edit one direction of one action's wheel buttons. A direction holds a list
   * (wheelBindings.js), so:
   *   binding, no target  → ADD it (a second rim joins rather than replaces)
   *   binding + target    → replace that one button (click-to-rebind on a chip)
   *   null + target       → remove that one button (the chip's ×)
   *   null, no target     → clear the direction
   */
  ipcMain.handle('wheel:bind', (_evt, actionId, dir, binding, target) => {
    if (typeof actionId !== 'string' || (dir !== 'inc' && dir !== 'dec')) {
      return { ok: false, error: 'bad arguments' };
    }
    const { editWheelBinding, MAX_PER_DIR } = require('./wheelBindings');
    const current = loadSettings();
    const res = editWheelBinding(current.wheelBindings, actionId, dir, binding || null, target || null);
    if (res.full) {
      return { ok: false, error: `at most ${MAX_PER_DIR} buttons per binding` };
    }
    if (!res.changed) return { ok: true, duplicate: res.duplicate, settings: current };

    const next = { ...current, wheelBindings: res.bindings };
    saveSettings(next);
    syncGamepad(next);
    pushSettings(next);
    return { ok: true, duplicate: res.duplicate, settings: next };
  });

  /* ---- Account (see electron/auth.js) ----
   *
   * These handlers are thin: auth.js owns validation, the Supabase calls and
   * the session file. Main's only extra jobs are remembering the address for
   * the next launch and swapping the window between auth.html and index.html. */

  ipcMain.handle('auth:getState', () => authStateForUi());

  ipcMain.handle('auth:signIn', async (_evt, payload) => {
    const res = await authService.signIn(payload || {});
    if (res.ok) {
      rememberEmail(payload && payload.email);
      // Anything driven while signed out is sitting in the local files waiting
      // for exactly this moment. Not awaited — signing in must not block on it.
      void lapUpload.sync({ reason: 'sign-in' });
      teamCloud.onAuthChanged();
      discordCloud.onAuthChanged();
      irResultsUpload.onAuthChanged();
      partnerSkins.onAuthChanged();
      void hardwareDash.onAuthChanged();
      void adminStatus.onAuthChanged();
      // LMU only; when they are not running yet, choosing LMU starts them
      // with a first look of their own.
      if (lmuServicesOn) {
        resultsHarvest.onAuthChanged();
        scheduleCloud.onAuthChanged();
      }
    }
    return res;
  });

  ipcMain.handle('auth:register', async (_evt, payload) => {
    const res = await authService.register(payload || {});
    if (res.ok) rememberEmail(payload && payload.email);
    return res;
  });

  ipcMain.handle('auth:resendConfirmation', (_evt, payload) =>
    authService.resendConfirmation(payload || {}),
  );

  ipcMain.handle('auth:requestReset', (_evt, payload) =>
    authService.requestReset(payload || {}),
  );

  ipcMain.handle('auth:resetPassword', async (_evt, payload) => {
    const res = await authService.resetPassword(payload || {});
    if (res.ok) rememberEmail(res.email);
    return res;
  });

  ipcMain.handle('auth:signOut', async () => {
    const res = await authService.signOut();
    // The entitlement cache belongs to the account that just left — the next
    // sign-in may be someone else, and a comp must not carry across.
    billingService.clear();
    teamCloud.onAuthChanged();
    discordCloud.onAuthChanged();
    resultsHarvest.onAuthChanged();
    partnerSkins.onAuthChanged();
    void hardwareDash.onAuthChanged();
    void adminStatus.onAuthChanged();
    loadPage('auth');
    return res;
  });

  /**
   * GDPR right to erasure. The delete-account edge function verifies the
   * caller's own JWT, cancels/deletes the Stripe customer, and deletes the
   * auth user — every cloud row the account owns goes with it (the schema
   * cascades). This side then forgets everything local that belonged to the
   * account. The renderer asks for typed confirmation before calling this;
   * the edge function separately requires the literal confirm token so a
   * stray IPC replay cannot erase an account.
   */
  ipcMain.handle('auth:deleteAccount', async () => {
    const res = await authService.functionsInvoke(
      'delete-account',
      { confirm: 'DELETE' },
      { timeoutMs: 30000 },
    );
    if (!res.ok) {
      return {
        ok: false,
        error:
          (res.body && res.body.error) ||
          res.error ||
          'Deletion failed — check your connection and try again.',
      };
    }
    // The account no longer exists server-side; the local sign-out's revoke
    // call may 401 into the void, which is fine — what matters is that the
    // remembered session is cleared.
    try {
      await authService.signOut();
    } catch {
      /* session file cleared regardless */
    }
    billingService.clear();
    teamCloud.onAuthChanged();
    discordCloud.onAuthChanged();
    resultsHarvest.onAuthChanged();
    partnerSkins.onAuthChanged();
    void hardwareDash.onAuthChanged();
    void adminStatus.onAuthChanged();
    // The upload ledger belonged to the deleted account. A future sign-in on
    // this PC must not believe these laps were already submitted.
    try {
      fs.rmSync(path.join(app.getPath('userData'), 'lap-sync.json'), { force: true });
    } catch {
      /* nothing to forget */
    }
    loadPage('auth');
    return { ok: true };
  });

  /**
   * Signed in (or registered without confirmation) — into the app IF this
   * account may use it. The subscription gates the whole panel: a fresh
   * account gets `entitled: false` back and the auth page shows the subscribe
   * screen instead. (The RPC re-authorises server-side regardless — this gate
   * decides what is shown, the database decides what is true.)
   */
  ipcMain.handle('auth:enterApp', async () => {
    const snap = await billingService.refresh({ maxAgeMs: 5000 });
    if (snap.entitled) {
      // Through the gate — to the sim chooser first unless the driver ticked
      // "Remember my choice"; it starts the server once a sim is picked.
      if (needsSimChoice()) {
        loadPage('sim');
      } else {
        simChosenThisRun = true;
        syncLmuServices();
        loadPage('panel');
        // The server only auto-starts for entitled accounts; catch up now.
        void startServer();
      }
    }
    return { ...authStateForUi(), entitled: !!snap.entitled, billing: snap };
  });

  // 'auth:continueOffline' existed while the app was free-with-an-optional-
  // account. The subscription (v0.69.0) retired it: offline use now rides the
  // billing grace window for accounts that have already been seen entitled.

  /** Back to the account screens from the panel's "Sign in" button. */
  ipcMain.handle('auth:showAuth', () => {
    loadPage('auth');
    return authStateForUi();
  });

  /** Terms of Use / Privacy Policy — bundled documents in their own window. */
  ipcMain.handle('legal:open', (_evt, section) => {
    openLegalWindow(section);
    return { ok: true };
  });

  /* ---- Billing (see electron/billing.js) ----
   *
   * Checkout and the Customer Portal are Stripe-hosted pages opened in the
   * SYSTEM browser — the panel's CSP cannot (and should not) render a payment
   * page, and this way the card never comes anywhere near the app. The URLs
   * come from our own edge functions, so they are trusted by construction and
   * deliberately do not go through the renderer's EXTERNAL_HOSTS allowlist. */

  ipcMain.handle('billing:status', () => billingService.refresh({ maxAgeMs: 15000 }));

  ipcMain.handle('billing:checkout', async () => {
    const res = await billingService.checkoutUrl();
    if (!res.ok) return res;
    if (res.alreadySubscribed) {
      // Paid in another window/install — nothing to buy, just re-read.
      void billingService.refresh({ maxAgeMs: 0 });
      return { ok: true, alreadySubscribed: true };
    }
    void shell.openExternal(res.url);
    return { ok: true };
  });

  ipcMain.handle('billing:portal', async () => {
    const res = await billingService.portalUrl();
    if (!res.ok) return res;
    void shell.openExternal(res.url);
    return { ok: true };
  });

  ipcMain.handle('billing:redeemCode', (_evt, code) => billingService.redeemCode(code));

  /** The referral discount attached to this account, for the subscribe screen. */
  ipcMain.handle('billing:referral', () => billingService.referral());

  /**
   * The signed-in driver's OWN partner code, if they have been issued one —
   * their link and how it is doing. `{ ok:false }` for everyone else, which is
   * almost everyone: referral codes are admin-issued, so the card in Settings
   * only exists for partners.
   */
  ipcMain.handle('referral:mine', async () => {
    const res = await authService.rpc('my_referral_code', {});
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut };
    return res.body && res.body.ok ? { ...res.body } : { ok: false };
  });

  /**
   * Where this driver stands on becoming a partner (migration 0029): whether
   * they may apply, whether one is pending, and what was said if it was turned
   * down. One round trip, because the card in Settings → Account has to pick
   * between four different things to say and guessing from absences was how
   * the old card ended up invisible to the people it was for.
   *
   * `{ ok:false }` on an older backend, which the card reads as "no such
   * feature" and stays hidden — the same way it behaves signed out.
   */
  ipcMain.handle('referral:requestMine', async () => {
    const res = await authService.rpc('my_referral_request', {});
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut };
    return res.body && res.body.ok ? { ...res.body } : { ok: false };
  });

  /** Apply to become a partner: `{ displayName, wantedCode?, audience?, message? }`. */
  ipcMain.handle('referral:requestSubmit', async (_evt, payload) => {
    const p = payload || {};
    const name = typeof p.displayName === 'string' ? p.displayName.trim().slice(0, 80) : '';
    if (!name) return { ok: false, error: 'Put the name you want people to see.' };
    const res = await authService.rpc('referral_request_submit', {
      p_display_name: name,
      p_wanted_code: typeof p.wantedCode === 'string' ? p.wantedCode.trim().slice(0, 24) : '',
      p_audience: typeof p.audience === 'string' ? p.audience.trim().slice(0, 200) : '',
      p_message: typeof p.message === 'string' ? p.message.trim().slice(0, 1000) : '',
    });
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in first.' : res.error || 'Could not send that.',
      };
    }
    return res.body && res.body.ok
      ? { ok: true }
      : { ok: false, error: (res.body && res.body.error) || 'Could not send that.' };
  });

  /** The partner applications inbox: `{ ok, data: { pending, rows[] } }`. */
  ipcMain.handle('admin:referralRequests', async () => {
    const res = await authService.rpc('admin_referral_requests', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || {} };
  });

  /**
   * Approve an application: `{ id, code?, note? }`.
   *
   * The code, the account link, the decision and the email are one server-side
   * step — see admin_approve_referral_request. A refused code (taken, or it
   * clashes with a league access code) leaves the application pending and comes
   * back as an error, rather than approving someone into a code that does not
   * exist.
   */
  ipcMain.handle('admin:approveReferralRequest', async (_evt, payload) => {
    const p = payload || {};
    const id = Number(p.id);
    if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_approve_referral_request', {
      p_id: id,
      p_code: typeof p.code === 'string' ? p.code.trim().slice(0, 24) : '',
      p_note: typeof p.note === 'string' ? p.note.slice(0, 200) : '',
    });
    if (!res.ok) {
      return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not approve it.' };
    }
    return res.body && res.body.ok
      ? {
          ok: true,
          code: res.body.code,
          url: res.body.url,
          overlayUrl: res.body.overlayUrl,
          email: res.body.email || '',
        }
      : { ok: false, error: (res.body && res.body.error) || 'Could not approve it.' };
  });

  /** Decline one: `{ id, reason? }`. No email; the reason shows in their Settings. */
  ipcMain.handle('admin:declineReferralRequest', async (_evt, payload) => {
    const p = payload || {};
    const id = Number(p.id);
    if (!Number.isFinite(id) || id <= 0) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_decline_referral_request', {
      p_id: id,
      p_reason: typeof p.reason === 'string' ? p.reason.slice(0, 500) : '',
    });
    if (!res.ok) {
      return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not decline it.' };
    }
    return res.body && res.body.ok
      ? { ok: true }
      : { ok: false, error: (res.body && res.body.error) || 'Could not decline it.' };
  });

  /** The Referrals pane: every code, with clicks / signups / paying. */
  ipcMain.handle('admin:referrals', async () => {
    const res = await authService.rpc('admin_referral_list', {});
    if (!res.ok) {
      return {
        ok: false,
        signedOut: !!res.signedOut,
        error: res.signedOut ? 'Sign in as an admin.' : res.error || 'Unavailable.',
      };
    }
    return { ok: true, data: res.body || {} };
  });

  /** Mint a partner code. `{ code, ownerName?, ownerUserId?, note? }`. */
  ipcMain.handle('admin:issueReferral', async (_evt, payload) => {
    const p = payload || {};
    const code = typeof p.code === 'string' ? p.code.trim().slice(0, 24) : '';
    if (!code) return { ok: false, error: 'Type a code first.' };
    const res = await authService.rpc('admin_issue_referral_code', {
      p_code: code,
      p_owner_name: typeof p.ownerName === 'string' ? p.ownerName.slice(0, 80) : '',
      p_owner_user_id: typeof p.ownerUserId === 'string' && p.ownerUserId ? p.ownerUserId : null,
      p_note: typeof p.note === 'string' ? p.note.slice(0, 200) : '',
      p_owner_email: typeof p.ownerEmail === 'string' ? p.ownerEmail.slice(0, 120) : '',
    });
    if (!res.ok) {
      return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not issue it.' };
    }
    return res.body && res.body.ok
      ? {
          ok: true,
          code: res.body.code,
          url: res.body.url,
          overlayUrl: res.body.overlayUrl,
          linked: !!res.body.linked,
          // Set when the code was created but the email could not be linked —
          // a partial success the pane has to report rather than swallow.
          warning: res.body.warning || null,
        }
      : { ok: false, error: (res.body && res.body.error) || 'Could not issue it.' };
  });

  /**
   * Link a partner code to a driver's account, by email — or unlink it with an
   * empty email. Linking is what makes the code (and its stream overlay, and
   * its numbers) appear in that driver's own Settings → Account.
   */
  ipcMain.handle('admin:setReferralOwner', async (_evt, payload) => {
    const p = payload || {};
    const code = typeof p.code === 'string' ? p.code.trim().slice(0, 24) : '';
    if (!code) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_set_referral_owner', {
      p_code: code,
      p_email: typeof p.email === 'string' ? p.email.trim().slice(0, 120) : '',
    });
    if (!res.ok) {
      return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not change it.' };
    }
    return res.body && res.body.ok
      ? { ok: true, linked: !!res.body.linked, driver: res.body.driver || '' }
      : { ok: false, error: (res.body && res.body.error) || 'Could not change it.' };
  });

  /** Turn a partner code off (or back on). `{ code, active }`. */
  ipcMain.handle('admin:setReferralActive', async (_evt, payload) => {
    const p = payload || {};
    const code = typeof p.code === 'string' ? p.code.trim().slice(0, 24) : '';
    if (!code) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_set_referral_active', {
      p_code: code,
      p_active: !!p.active,
    });
    if (!res.ok) {
      return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not update it.' };
    }
    return res.body && res.body.ok
      ? { ok: true }
      : { ok: false, error: (res.body && res.body.error) || 'Could not update it.' };
  });

  /* ---- Partner skins (electron/partner-skins.js, migration 0052) ----
   *
   * The driver's half: which skins they may pick and which is in force. The
   * Look picker only exists when the list is non-empty, so for almost everyone
   * this is one cheap call that says "nothing to show". */

  ipcMain.handle('skins:state', () => skinsState());

  ipcMain.handle('skins:select', (_evt, id) => {
    const want = normalizeOverlaySkin(id);
    // Only a skin we were handed may be chosen; anything else is Apex.
    const next = partnerSkins.resolve(want) ? want : 'apex';
    const current = loadSettings();
    if (current.overlaySkin !== next) {
      const saved = { ...current, overlaySkin: next };
      saveSettings(saved);
      applyAppearance(saved);
    }
    return skinsState();
  });

  ipcMain.handle('skins:refresh', async () => {
    await partnerSkins.refresh();
    return skinsState();
  });

  /* The partner's half (Settings ▸ Your overlay skin). partner-skins.js refuses
   * a draft or a save from an account that is not a partner, and the cloud
   * checks ownership again on save (my_partner_skin_save). */

  // A draft on this partner's own live overlays (in game, OBS, VR), or null to
  // go back to the chosen skin.
  ipcMain.handle('skins:draft', (_evt, payload) => {
    if (!payload) {
      if (partnerSkins.clearDraft()) applyAppearance();
      return { ok: true, drafting: false };
    }
    const p = payload || {};
    const placement = typeof p.placement === 'string' ? p.placement : 'header-right';
    const logo = placement !== 'none' && typeof p.logo === 'string' && p.logo ? { placement, data: p.logo } : null;
    if (!partnerSkins.setDraft({ ...(p.skin || {}), logo })) return { ok: false, drafting: partnerSkins.hasDraft() };
    applyAppearance();
    return { ok: true, drafting: true };
  });

  // Publish, then wear it: saving selects the partner's skin for themselves.
  ipcMain.handle('skins:saveMine', async (_evt, payload) => {
    const res = await partnerSkins.saveMine(payload);
    if (!res.ok) return res;
    partnerSkins.clearDraft();
    const current = loadSettings();
    const want = partnerSkins.resolve(res.code) ? res.code : current.overlaySkin;
    const saved = { ...current, overlaySkin: want };
    if (current.overlaySkin !== want) saveSettings(saved);
    applyAppearance(saved);
    pushSkins();
    return { ok: true, state: skinsState() };
  });

  /* The admin's half: one skin per partner code. Every call is checked again
   * server-side (is_admin() inside each RPC); these handlers only shape input. */

  ipcMain.handle('admin:skinList', async () => {
    const res = await authService.rpc('admin_partner_skin_list', {});
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Unavailable.' };
    return { ok: true, codes: Array.isArray(res.body) ? res.body.filter((c) => typeof c === 'string') : [] };
  });

  ipcMain.handle('admin:skinGet', async (_evt, code) => {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{3,24}$/.test(c)) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_partner_skin_get', { p_code: c });
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Unavailable.' };
    const b = res.body || {};
    return b.ok ? { ok: true, skin: b.skin || null, logo: b.logo || null, updatedAt: b.updatedAt || '' } : { ok: false, error: b.error || 'Unavailable.' };
  });

  ipcMain.handle('admin:skinSave', async (_evt, payload) => {
    const p = payload || {};
    const c = typeof p.code === 'string' ? p.code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{3,24}$/.test(c)) return { ok: false, error: 'bad arguments' };
    // Validated with the overlays' own normaliser before it leaves: what is
    // stored is exactly what every overlay will draw.
    const Skin = require('../overlay/js/skin.js');
    const placement = (p.skin && p.skin.logo && p.skin.logo.placement) || 'header-right';
    const logo = placement !== 'none' && typeof p.logo === 'string' && p.logo ? p.logo : null;
    const skin = Skin.normalizeSkin({ ...(p.skin || {}), logo: logo ? { placement, data: logo } : null });
    if (!skin) return { ok: false, error: 'That skin could not be read.' };
    if (logo && !skin.logo) return { ok: false, error: 'The logo must be a PNG, JPEG or WebP under 150 KB.' };
    const stored = { ...skin, logo: skin.logo ? { placement: skin.logo.placement } : { placement: 'none' } };
    delete stored.id;
    const res = await authService.rpc('admin_partner_skin_save', {
      p_code: c,
      p_skin: stored,
      p_logo: skin.logo ? skin.logo.data : null,
    });
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not save it.' };
    const b = res.body || {};
    if (!b.ok) return { ok: false, error: b.error || 'Could not save it.' };
    // The admin may be a partner too — see their own edit straight away.
    void partnerSkins.refresh();
    return { ok: true };
  });

  ipcMain.handle('admin:skinDelete', async (_evt, code) => {
    const c = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{3,24}$/.test(c)) return { ok: false, error: 'bad arguments' };
    const res = await authService.rpc('admin_partner_skin_delete', { p_code: c });
    if (!res.ok) return { ok: false, signedOut: !!res.signedOut, error: res.error || 'Could not remove it.' };
    const b = res.body || {};
    if (!b.ok) return { ok: false, error: b.error || 'Could not remove it.' };
    void partnerSkins.refresh();
    return { ok: true };
  });

  /* ---- Streaming chat linking (see electron/chatLink.js) ----
   *
   * Twitch is read anonymously, so "linking" it is just remembering a channel
   * name. YouTube needs Google OAuth, which runs entirely in chatLink (main),
   * so the renderer never sees a token — only the sanitised state below. */

  ipcMain.handle('chatLink:status', () => chatLink.stateForUi());

  ipcMain.handle('chatLink:setTwitchChannel', (_evt, name) =>
    chatLink.setTwitchChannel(typeof name === 'string' ? name : ''),
  );

  ipcMain.handle('chatLink:linkYouTube', () => chatLink.linkYouTube());

  ipcMain.handle('chatLink:unlinkYouTube', () => chatLink.unlinkYouTube());

  // The bot's Twitch login (Device Code Grant — the code itself is surfaced
  // through chatState:changed while the link is pending).
  ipcMain.handle('chatLink:linkTwitch', () => chatLink.linkTwitch());

  ipcMain.handle('chatLink:unlinkTwitch', () => chatLink.unlinkTwitch());

  /* ---- Stream bot (see electron/streamBot.js) ----
   *
   * The panel edits whole sections (commands, timers, alerts, goals, settings)
   * and this side validates them; nothing here carries a credential. */

  ipcMain.handle('streamBot:get', () => streamBot.stateForUi());

  ipcMain.handle('streamBot:update', (_evt, payload) => {
    const section = payload && typeof payload.section === 'string' ? payload.section : '';
    return streamBot.update(section, payload ? payload.value : undefined);
  });

  ipcMain.handle('streamBot:setEnabled', (_evt, on) => streamBot.setEnabled(on === true));

  ipcMain.handle('streamBot:goalAdjust', (_evt, payload) =>
    streamBot.goalAdjust(
      payload && typeof payload.goalId === 'string' ? payload.goalId : '',
      payload ? Number(payload.delta) : 0,
    ),
  );

  ipcMain.handle('clipboard:write', (_evt, text) => {
    if (typeof text === 'string') clipboard.writeText(text);
    return true;
  });

  ipcMain.handle('overlay:openInBrowser', (_evt, url) => {
    if (typeof url === 'string' && (isLocalOverlayUrl(url) || isAllowedExternal(url))) {
      void shell.openExternal(url);
    }
    return true;
  });
}

/** An overlay page served by our own server — the original reason this exists. */
function isLocalOverlayUrl(url) {
  return /^https?:\/\/127\.0\.0\.1:/.test(url);
}

/**
 * The handful of outside sites the panel itself links to: the project's own
 * releases page (What's New), and the credits/attribution links. An allowlist
 * rather than "any https" because the release notes are rendered with clickable
 * links, and a renderer that can hand ANY address to the system browser is a
 * bigger surface than this app needs. HTTPS only, exact hosts only — no
 * subdomain wildcards, so `github.com.evil.tld` cannot match.
 */
const EXTERNAL_HOSTS = new Set([
  'github.com',
  'www.youtube.com',
  'youtube.com',
  'docs.google.com',
  'discord.gg',
  // Legal window — the citations the YouTube API Services terms require the
  // privacy policy and terms to carry, plus the UK regulator named in the
  // policy. See electron/control-panel/legal.html.
  'policies.google.com',
  'www.google.com',
  'myaccount.google.com',
  'security.google.com',
  'ico.org.uk',
  'www.ico.org.uk',
  // Schedule tab — championship signup / results pages on SimGrid.
  'www.thesimgrid.com',
  'thesimgrid.com',
  // VR tab — the links on the Pimax partner card (control-panel/partner-pimax.js).
  'store.pimax.com',
  'pimaxcom.myshopify.com',
]);

function isAllowedExternal(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && EXTERNAL_HOSTS.has(u.hostname);
  } catch {
    return false; // not a URL at all
  }
}

/* -------------------------------------------------------------------------- */
/*  What's new (release notes from the bundled CHANGELOG.md)                    */
/* -------------------------------------------------------------------------- */

/**
 * The release notes the panel draws. Read from the CHANGELOG.md shipped inside
 * the package (see `build.files`), so an updated app can say what changed
 * before it has spoken to the network — and can never show notes that differ
 * from the release it is actually running.
 */
function setupChangelogIpc() {
  /** Every parsed entry, newest first. Empty if the file is missing. */
  const entries = () => changelog.loadEntries(app.getAppPath());

  // The whole history, for the "release notes" view opened from the version in
  // the footer. Capped: the file goes back to 0.4.0 and nobody scrolls that
  // far, but the cap is generous enough that a driver who skipped a month
  // still sees everything they missed.
  //
  // Internal entries are left out here too (Carl, 2026-10-14): admin-only
  // notes are not for drivers to read anywhere in the app. They stay in
  // CHANGELOG.md as the record.
  ipcMain.handle('changelog:history', () => ({
    current: app.getVersion(),
    entries: entries()
      .filter((e) => !e.internal)
      .slice(0, 40),
  }));

  /**
   * What to show on launch. Three cases, and the difference matters:
   *   - no version recorded → a fresh install. Say nothing (there is no "new"
   *     for someone who has never run an older build) and remember where we
   *     came in, so the NEXT update does have something to compare against.
   *   - recorded version older than this one → just updated. Return every entry
   *     in between, so skipping two releases still shows both.
   *   - anything else (same version, or a downgrade) → nothing to say.
   */
  ipcMain.handle('changelog:pending', () => {
    const current = app.getVersion();
    const settings = loadSettings();
    const seen = settings.lastSeenVersion;

    if (!seen) {
      saveSettings({ ...settings, lastSeenVersion: current });
      return { show: false, current, from: '', entries: [] };
    }
    if (changelog.compareVersions(seen, current) >= 0) {
      return { show: false, current, from: seen, entries: [] };
    }

    // Entries marked `<!-- internal -->` are dropped here (and from the footer
    // history above): an admin-only or backend-only release is still a real
    // release with a real section in CHANGELOG.md — it just has nothing to say
    // to a driver, and a What's New popup about a tab they cannot open is a
    // notification with nothing in it for them. Its GitHub release page carries
    // a one-line placeholder instead of the notes (scripts/release-notes.js).
    //
    // Filtered AFTER entriesSince rather than inside it, so the parser stays a
    // plain reader of the file. See INTERNAL_MARK in electron/changelog.js.
    // And a release with nothing for the sim being driven (every bullet tagged
    // for another sim, see SIM_MARK in changelog.js) does not open the popup by
    // itself; it is still in the footer's history, folded.
    const missed = changelog
      .entriesSince(entries(), seen, current)
      .filter((e) => !e.internal && changelog.entryHasNewsFor(e, getActiveSim()));
    // An update whose notes we cannot read (older CHANGELOG, hand-edited file),
    // or one that was internal-only, shows nothing rather than an empty box;
    // the version is recorded anyway so it does not ask again on every launch.
    if (!missed.length) {
      saveSettings({ ...settings, lastSeenVersion: current });
      return { show: false, current, from: seen, entries: [] };
    }
    return { show: true, current, from: seen, entries: missed };
  });

  /**
   * Called when the driver closes the What's New panel — not when it opens, so
   * a crash or a force-quit mid-read means they get another chance to read it.
   */
  ipcMain.handle('changelog:markSeen', () => {
    const settings = loadSettings();
    const current = app.getVersion();
    if (settings.lastSeenVersion !== current) {
      saveSettings({ ...settings, lastSeenVersion: current });
    }
    return { current };
  });
}

/* -------------------------------------------------------------------------- */
/*  Auto-update (via electron-updater + GitHub Releases)                       */
/* -------------------------------------------------------------------------- */

/** Latest known update state, mirrored to the control panel. */
const updateState = {
  status: 'idle', // idle | checking | available | downloading | ready | none | error
  version: null,
  percent: 0,
  error: null,
  // Which feed this install is following ('stable' | 'beta'), and whether the
  // build currently RUNNING is a prerelease. The two disagree for exactly as
  // long as it takes a beta tester to switch back to stable and be moved onto
  // it, which is the moment the panel most needs to explain itself.
  channel: 'stable',
  running: null, // e.g. '0.57.0-beta.2' — filled in at setup
  runningIsBeta: false,
  // Whether the version being OFFERED is a prerelease. A stable-channel install
  // can never see one; a beta-channel install sees both, so the banner has to
  // say which it is before someone installs it mid-league-night.
  offeredIsBeta: false,
  // Release notes for the version being offered, as plain text. They come from
  // the GitHub release body (which `npm run release` fills from this same
  // CHANGELOG), so the banner can say what the update contains BEFORE it is
  // installed. Null when the feed carried none.
  notes: null,
};

/**
 * electron-updater hands release notes over as the GitHub release body, which
 * arrives as HTML (and, with `fullChangelog`, as an array of releases). It is
 * remote text, so it is flattened to plain paragraphs here and drawn with
 * textContent in the renderer — no markup from the network ever reaches the
 * panel's DOM.
 */
function plainReleaseNotes(raw) {
  const parts = Array.isArray(raw)
    ? raw.map((r) => (r && typeof r === 'object' ? r.note : r))
    : [raw];
  const text = parts
    .filter((p) => typeof p === 'string' && p.trim())
    .join('\n')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text ? text.slice(0, 8000) : null;
}

function pushUpdate() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update:state', { ...updateState });
  }
}

/**
 * Point the updater at one of the two feeds. This is the whole of the channel
 * mechanism on the app side; everything else here is about saying which one is
 * on. The rule itself lives in electron/updateChannel.js, shared with the
 * release script so the two can never drift apart.
 */
function applyUpdateChannel(channel) {
  updateState.channel = updateChannel.normalizeChannel(channel);
  if (!app.isPackaged) return;
  const flags = updateChannel.updaterFlags(updateState.channel, updateState.running);
  autoUpdater.allowPrerelease = flags.allowPrerelease;
  autoUpdater.allowDowngrade = flags.allowDowngrade;
}

/**
 * Wires electron-updater to the GitHub Releases feed and relays progress to the
 * renderer so the panel can show a "new version available" banner. We do NOT
 * auto-download — the operator clicks to update, so a stream is never disrupted.
 */
function setupAutoUpdate() {
  updateState.running = app.getVersion();
  updateState.runningIsBeta = updateChannel.isPrereleaseVersion(updateState.running);
  applyUpdateChannel(loadSettings().updateChannel);

  // The IPC surface must exist even in a dev run (the panel always calls
  // update:getState on boot); only the updater wiring needs a packaged app.
  ipcMain.handle('update:getState', () => ({ ...updateState }));

  /**
   * Switch feeds. The setting is persisted first — a driver who picks beta and
   * then quits before the check finishes is still on beta next launch — and the
   * check runs immediately, because the only reason anyone touches this control
   * is to get onto (or off) another build right now.
   */
  ipcMain.handle('update:setChannel', (_evt, channel) => {
    const next = updateChannel.normalizeChannel(channel);
    const settings = loadSettings();
    const simBefore = simOf(settings);
    if (settings.updateChannel !== next) {
      saveSettings({ ...settings, updateChannel: next });
    }
    applyUpdateChannel(next);
    // iRacing follows the channel (simOf): a driver with iRacing chosen who
    // leaves beta runs as LMU from here, and one who comes back gets iRacing
    // back. Either way the sim changed under the running server and panel, so
    // both start again on the new one, as a sim switch does. Fenced: the
    // update check below must run whatever happens here.
    try {
      const after = loadSettings();
      applyIracingPitCommands(after);
      if (simOf(after) !== simBefore && simChosenThisRun) {
        console.log(`[app] channel ${next}: sim ${simBefore} → ${simOf(after)}`);
        syncLmuServices();
        applyBindings(after);
        loadPage('panel');
        void startServer();
      }
    } catch (e) {
      console.warn('[app] channel sim switch failed:', e && e.message ? e.message : e);
    }
    // The training layer follows the channel (trainingOnThisChannel), and
    // with it the ghost-lap switch. It reads the settings back from disk,
    // where the channel was saved above. Fenced: the update check below must
    // run whatever training does.
    syncTrainingLayerFenced();
    // Whatever was found on the old feed no longer applies to this one.
    updateState.status = 'idle';
    updateState.version = null;
    updateState.notes = null;
    updateState.percent = 0;
    updateState.error = null;
    updateState.offeredIsBeta = false;
    pushUpdate();
    if (app.isPackaged) {
      autoUpdater.checkForUpdates().catch((e) => {
        updateState.status = 'error';
        updateState.error = String(e.message || e);
        pushUpdate();
      });
    }
    return { ...updateState };
  });

  if (!app.isPackaged) {
    updateState.status = 'idle';
    ipcMain.handle('update:check', () => ({ ...updateState }));
    ipcMain.handle('update:download', () => ({ ...updateState }));
    ipcMain.handle('update:install', () => {});
    return;
  }
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;

  /*
   * A log, and a 287 MB reclaim.
   *
   * The logger goes on FIRST, before any check can run, because the one line
   * worth having — "Cannot download differentially, fallback to full download"
   * — is emitted during the very first download and nowhere else. Without it
   * there is no way to tell a 10.7 MB differential update from a 287.5 MB full
   * one; both look identical from outside.
   *
   * Then the pending copy of the installer that just ran is dropped. See
   * electron/updateCache.js for why that is safe and why `installer.exe` stays.
   */
  const updaterLog = updateCache.createLogger(app);
  autoUpdater.logger = updaterLog;
  updaterLog.info(`--- ${app.getName()} ${app.getVersion()} (${updateState.channel}) ---`);
  updateCache.reclaimPending(app, updaterLog);

  autoUpdater.on('checking-for-update', () => {
    updateState.status = 'checking';
    updateState.error = null;
    pushUpdate();
  });
  autoUpdater.on('update-available', (info) => {
    updateState.status = 'available';
    updateState.version = info && info.version ? info.version : null;
    updateState.offeredIsBeta = updateChannel.isPrereleaseVersion(updateState.version);
    updateState.notes = plainReleaseNotes(info && info.releaseNotes);
    pushUpdate();
  });
  autoUpdater.on('update-not-available', () => {
    updateState.status = 'none';
    pushUpdate();
  });
  autoUpdater.on('download-progress', (p) => {
    updateState.status = 'downloading';
    updateState.percent = Math.round((p && p.percent) || 0);
    pushUpdate();
  });
  autoUpdater.on('update-downloaded', (info) => {
    updateState.status = 'ready';
    updateState.version = info && info.version ? info.version : updateState.version;
    updateState.offeredIsBeta = updateChannel.isPrereleaseVersion(updateState.version);
    updateState.notes = plainReleaseNotes(info && info.releaseNotes) || updateState.notes;
    pushUpdate();
  });
  autoUpdater.on('error', (err) => {
    updateState.status = 'error';
    updateState.error = err == null ? 'unknown error' : String(err.message || err);
    pushUpdate();
  });

  ipcMain.handle('update:check', () => {
    if (!app.isPackaged) return { ...updateState };
    autoUpdater.checkForUpdates().catch((e) => {
      updateState.status = 'error';
      updateState.error = String(e.message || e);
      pushUpdate();
    });
    return { ...updateState };
  });
  ipcMain.handle('update:download', () => {
    autoUpdater.downloadUpdate().catch((e) => {
      updateState.status = 'error';
      updateState.error = String(e.message || e);
      pushUpdate();
    });
    return { ...updateState };
  });
  ipcMain.handle('update:install', () => {
    // Quit and run the freshly-downloaded installer.
    autoUpdater.quitAndInstall();
  });

  // Check once shortly after launch (don't block startup).
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {
      /* offline / no releases yet — stay idle */
    });
  }, 3000);
}

/* -------------------------------------------------------------------------- */
/*  Window + app lifecycle                                                     */
/* -------------------------------------------------------------------------- */

let mainWindow = null;

/** Remember the address that just signed in, to prefill the field next time. */
function rememberEmail(email) {
  if (typeof email !== 'string' || !email.trim()) return;
  const settings = loadSettings();
  const next = email.trim().slice(0, 254);
  if (settings.lastAuthEmail !== next) saveSettings({ ...settings, lastAuthEmail: next });
}

/**
 * Which page the single window shows. Since the subscription (v0.69.0) the
 * panel needs BOTH a signed-in account and entitlement — here that means the
 * cached answer, because this runs before any network call: a subscriber whose
 * hotel wifi is down still gets their overlays (the grace window in
 * billing.js), while a fresh install lands on the account screens. The
 * background refresh right after startup corrects an out-of-date cache both
 * ways. The old "continue offline" free path is gone with the free app.
 */
function initialPage() {
  if (!(authService.stateForUi().signedIn && billingService.entitledNow())) return 'auth';
  return needsSimChoice() ? 'sim' : 'panel';
}

/**
 * Whether the sim chooser stands between the account gate and the panel. It
 * opens on every launch (Carl: "as you open the app, you should have a box
 * where you select either LMU or iRacing") unless "Remember my choice" was
 * ticked — and never twice in one run.
 */
function needsSimChoice() {
  return !simChosenThisRun && !loadSettings().simRemember;
}

/**
 * React to a fresh entitlement answer: an account that is no longer allowed in
 * (subscription lapsed, comp revoked, signed out remotely) is walked back to
 * the account screens — where auth.js shows the subscribe screen — and the
 * overlay server is stopped so the OBS sources gate with the app.
 */
function enforceEntitlement(snap) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (snap && snap.entitled) return;
  // The sim chooser is past the gate too, so it is walked back the same way.
  const onPanel = /(?:index|sim-select)\.html(?:[?#].*)?$/.test(
    mainWindow.webContents.getURL() || '',
  );
  if (onPanel) {
    void stopServer();
    loadPage('auth');
  }
}

/**
 * Swap the window between the account screens, the sim chooser and the
 * control panel. The panel gets the active sim as `?sim=`, which it stamps on
 * `<html data-sim>` before first paint (control-panel/sim-boot.js) — so it
 * never paints an LMU tab it is about to hide.
 */
function loadPage(page) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const dir = path.join(__dirname, 'control-panel');
  if (page === 'auth') void mainWindow.loadFile(path.join(dir, 'auth.html'));
  else if (page === 'sim') void mainWindow.loadFile(path.join(dir, 'sim-select.html'));
  else void mainWindow.loadFile(path.join(dir, 'index.html'), { query: { sim: getActiveSim() } });
}

/* -------------------------------------------------------------------------- */
/*  LMU-only background services                                              */
/* -------------------------------------------------------------------------- */

/*
 * The official-results harvest (RaceOS via the running game) and the shared
 * schedule sweep (SimGrid's LMU league + LMU's daily races + LMU track maps)
 * have nothing to do in iRacing mode. They need a live session to start, so
 * the auth restore chain marks them ready; after that they follow the sim —
 * started for LMU once a sim is chosen for this run, stopped for iRacing.
 */
let lmuServicesReady = false;
let lmuServicesOn = false;

function startLmuServices() {
  if (!lmuServicesReady || lmuServicesOn) return;
  lmuServicesOn = true;
  // Official race results. Nothing happens unless LMU is running (the
  // Steam ticket is bought from the game itself) and nothing has been
  // driven, so on a machine sitting at the desktop this costs one failed
  // loopback connection every quarter of an hour.
  resultsHarvest.init({
    auth: authService,
    userDataDir: app.getPath('userData'),
    lmuApiPort: (() => {
      const n = loadSettings().lmuApiPort;
      return Number.isFinite(n) ? n : 6397;
    })(),
    loadClient: () =>
      require(path.join(__dirname, '..', 'dist', 'telemetry', 'raceosResults.js'))
        .RaceosResultsClient,
  });
  // The Schedule tab's calendars, shared with the web pit wall. One RPC
  // every half hour asks how old the shared copies are; only a stale one
  // is re-read (the same reads the tab makes) and published.
  scheduleCloud.init({
    auth: authService,
    readers: { league: readLeagueSchedule, dailies: readDailySchedule },
  });
}

function stopLmuServices() {
  if (!lmuServicesOn) return;
  lmuServicesOn = false;
  resultsHarvest.stop();
  scheduleCloud.stop();
}

/** Start or stop the LMU-only services to match the active sim. */
function syncLmuServices() {
  if (simChosenThisRun && getActiveSim() === 'lmu') startLmuServices();
  else stopLmuServices();
}

/**
 * The Terms of Use / Privacy Policy, in their own small window. The documents
 * ship inside the app (control-panel/legal.html) so they are readable offline,
 * before signing in, and cannot disagree with the build that shows them.
 * One window, re-focused and re-anchored on repeat opens.
 */
let legalWindow = null;
function openLegalWindow(section) {
  const hash = section === 'privacy' ? 'privacy' : 'terms';
  const file = path.join(__dirname, 'control-panel', 'legal.html');
  if (legalWindow && !legalWindow.isDestroyed()) {
    void legalWindow.loadFile(file, { hash });
    legalWindow.focus();
    return;
  }
  legalWindow = new BrowserWindow({
    width: 860,
    height: 720,
    minWidth: 520,
    minHeight: 420,
    backgroundColor: '#060a12',
    title: 'Apex AIO System — Terms & Privacy',
    icon: path.join(__dirname, 'control-panel', 'assets', 'icon.png'),
    autoHideMenuBar: true,
    // The document's own header is the title bar, as in the main window —
    // see electron/titleBar.js and the header rules in legal.html.
    ...titleBar.legalWindowChrome(),
    // A static local document: no preload, no Node, fully sandboxed.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  legalWindow.removeMenu?.();
  // The policy documents cite outside pages — the YouTube Terms, Google's
  // privacy policy, the Google permissions page — and the YouTube API Services
  // terms REQUIRE those to be there and to work. `target="_blank"` lands here:
  // hand the allowed ones to the system browser and refuse the rest, so the
  // legal window itself can never navigate away from the document it exists to
  // show (there is no back button in it to return with).
  legalWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternal(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  legalWindow.webContents.on('will-navigate', (evt, url) => {
    if (url.startsWith('file:')) return;
    evt.preventDefault();
    // The contact address is a mailto: link — hand it to the mail client.
    if (url.startsWith('mailto:')) void shell.openExternal(url);
  });
  legalWindow.on('closed', () => {
    legalWindow = null;
  });
  void legalWindow.loadFile(file, { hash });
}

function createWindow() {
  const mode = startup.initialWindowMode({ argv: process.argv });

  mainWindow = new BrowserWindow({
    // The Hub shell's nav carries five tabs, the mode toggle, the feed pill, the
    // gear, the account chip and the power button on one row: at 1000px they
    // fit only by dropping the tab labels to icons (see hub.css), which is the
    // narrow-window fallback rather than the intended first run.
    //
    // These are the RESTORE-DOWN size, not the size anyone sees first: the app
    // opens maximised (below). They are what the window returns to when the
    // operator un-maximises it, so they still have to be a sensible shape.
    width: 1180,
    height: 820,
    minWidth: 760,
    minHeight: 560,
    // Maximise before the first paint, not after: showing at 1180×820 and then
    // snapping to full screen is a visible jump on every single launch.
    show: false,
    backgroundColor: '#060a12',
    title: 'Apex AIO System',
    icon: path.join(__dirname, 'control-panel', 'assets', 'icon.png'),
    // No Windows caption bar: the panel's own top strip runs to the edge and
    // is the drag area, with the real caption buttons drawn over its right
    // end in the panel's colours. Both pages this window shows (index.html
    // and auth.html) mark their drag area and keep clear of the buttons —
    // see electron/titleBar.js.
    ...titleBar.mainWindowChrome(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // The panel keeps working while it is minimised or covered. Chromium
      // throttles an unseen window's timers to once a minute, which would
      // stall the feed watcher, the lap-sync ticks and the update poll for as
      // long as the window is away — exactly the hours this app is meant to be
      // minding things. The telemetry server and the in-game layer live
      // outside this renderer and were never affected either way.
      backgroundThrottling: false,
    },
  });

  mainWindow.removeMenu?.();
  loadPage(initialPage());

  // Coming back to the window is the moment entitlement most likely changed:
  // checkout and the Customer Portal both happen in the browser, and the way
  // back into the app is alt-tabbing to it. Cheap — billing.js collapses this
  // to at most one network call per half-minute.
  mainWindow.on('focus', () => {
    if (!authService.stateForUi().signedIn) return;
    void billingService.refresh({ maxAgeMs: 30000 }).then(enforceEntitlement).catch(() => {});
  });

  // There is deliberately NO 'minimize' handler here. Minimise-to-tray shipped
  // in 0.65.0 and was removed on driver feedback: a window that vanishes into
  // the notification-area overflow reads as the app having gone somewhere
  // weird, not as a minimised app. Minimise now does what it does everywhere
  // else — the window sits in the taskbar until it is clicked.

  // A partner's skin draft belongs to the designer page that sent it: a reload
  // or a different page (sign-out → auth) puts their overlays back on the
  // chosen skin rather than leaving an unsaved look on stream.
  mainWindow.webContents.on('did-navigate', () => {
    if (partnerSkins.clearDraft()) applyAppearance();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (partnerSkins.clearDraft()) applyAppearance();
    // The in-game layer must not outlive the control panel (it would also keep
    // 'window-all-closed' from firing, leaving a ghost process).
    destroyOverlayWindow();
    // Same for the hidden haptics synth windows (seat shakers, pedals).
    for (const h of hapticServices) { try { h.close(); } catch { /* not up */ } }
    dashService.close();
  });

  if (mode === 'maximized') {
    mainWindow.maximize();
    mainWindow.show();
  } else {
    // A login-item launch: on screen only as a taskbar button, maximised when
    // the operator clicks it.
    mainWindow.maximize(); // the size it restores to when they click it
    mainWindow.minimize();
    mainWindow.show();
  }
}

/** Bring the control panel back — from a second launch, or the macOS dock. */
function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    // A deliberate open always ends on screen, whatever mode createWindow
    // picked for this launch's argv.
    if (mainWindow && !mainWindow.isVisible()) {
      mainWindow.maximize();
      mainWindow.show();
    }
    return;
  }
  // show() before restore() — harmless when the window is merely minimised,
  // and the safe order if it is ever hidden too (a hidden window restored
  // before being shown comes back as a ghost that paints nothing; reproduced
  // and measured 2026-08-10 while minimise still hid to the tray).
  mainWindow.show();
  if (mainWindow.isMinimized()) mainWindow.restore();
  // A deliberate open must also end on TOP — including over a borderless
  // fullscreen sim. focus() cannot take the foreground from another process on
  // Windows (the OS just flashes the taskbar instead), so ride above
  // everything for one beat and drop back into the normal band.
  mainWindow.setAlwaysOnTop(true);
  mainWindow.setAlwaysOnTop(false);
  mainWindow.focus();
}

/**
 * Write (or clear) the Windows Run-key entry that brings the app back after a
 * reboot. The decision about whether it is safe to write at all — and with what
 * — lives in electron/startup.js; this just performs it.
 */
function applyLaunchOnStartup(settings) {
  const item = startup.loginItemSettingsFor({
    enabled: settings.launchOnStartup,
    execPath: process.execPath,
    isPackaged: app.isPackaged,
  });
  if (!item) return; // dev run: the setting is remembered, the registry is not touched
  try {
    app.setLoginItemSettings(item);
  } catch (err) {
    console.error('[app] failed to set launch-on-startup:', err.message);
  }
}

/* Dev-only hooks (no effect unless the env vars are set):
 * APEX_USERDATA — use an alternate settings dir, keeping a dev run's config
 *                 away from the real installation's.
 * APEX_SHOT     — after startup, capture every window as PNGs into this
 *                 directory and quit (visual smoke-test of the UI). */
if (process.env.APEX_USERDATA) {
  app.setPath('userData', process.env.APEX_USERDATA);
}

async function captureWindowsAndQuit(dir) {
  const shots = [
    ['panel', mainWindow],
    ['ingame', overlayWin],
    ['training', trainingLayer.window()],
  ];
  const snap = async (name, win) => {
    if (!win || win.isDestroyed()) return;
    try {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(path.join(dir, `shot-${name}.png`), img.toPNG());
    } catch (err) {
      console.error(`[dev] capture ${name} failed:`, err.message);
    }
  };
  for (const [name, win] of shots) await snap(name, win);

  // If the window opened on the account screens, walk them: they are one page
  // with six states, and only the first would otherwise ever be captured.
  if (mainWindow && !mainWindow.isDestroyed() && /auth\.html$/.test(mainWindow.webContents.getURL())) {
    for (const screen of [
      'register',
      'subscribe',
      'reset-request',
      'reset-verify',
      'reset-done',
      'confirm',
    ]) {
      try {
        await mainWindow.webContents.executeJavaScript(
          `window.__shot ? window.__shot('${screen}') : null`,
        );
      } catch {
        /* the page exposes __shot only in dev — skip if absent */
      }
      await new Promise((r) => setTimeout(r, 250));
      await snap(`auth-${screen}`, mainWindow);
    }
  }

  // Also exercise edit mode on the in-game layer, if it is up.
  if (overlayWin && !overlayWin.isDestroyed()) {
    setIngameEdit(true);
    await new Promise((r) => setTimeout(r, 600));
    await snap('ingame-edit', overlayWin);
  }
  // And the training layer's, when training is live.
  if (trainingLayer.window()) {
    setTrainingEdit(true);
    await new Promise((r) => setTimeout(r, 600));
    await snap('training-edit', trainingLayer.window());
  }
  app.quit();
}

/*
 * One instance, always.
 *
 * A second copy would boot behind the first, fail to bind the server port, and
 * report the port as busy — while the double-click that started it looked like
 * it did nothing. The second launch hands its request to the running copy
 * instead, which is what the operator meant by clicking: show me the app.
 */
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return; // a copy is already running; this one is on its way out

  /* Windows shows a toast under an Application User Model ID, and an Electron
     app that never sets one is not reliably allowed to raise them at all — the
     notification is simply dropped, with no error anywhere. This must match
     `appId` in electron-builder.js, which is what the installed shortcut
     carries; they are the same string on purpose. */
  app.setAppUserModelId('com.apexandchill.overlaysystem');

  /* Race reminders. Main-side because the control panel is a window someone
     closes, and a reminder that dies with the panel is a reminder that fails
     exactly when it is needed. The voice channel goes through the race
     engineer, which is the only one that reaches a driver sitting in the
     game's menus with Focus Assist suppressing toasts. */
  raceReminders.init({
    storePath: path.join(app.getPath('userData'), 'race-reminders.json'),
    toast: ({ title, body }) => {
      if (!Notification.isSupported()) return;
      new Notification({ title, body, silent: false }).show();
    },
    speak: (text) => {
      try {
        getEngineer().speak(text);
      } catch (err) {
        console.error('[reminders] voice unavailable:', err.message);
      }
    },
    /* The in-game layer, through the notice channel the bound-action feedback
       already uses. Nine times in ten a driver registers for a daily and then
       drops straight into a practice server, which is exactly when the overlay
       IS up — so this is the channel that reaches them where they actually
       are. Silent otherwise: sendIngameNotice is a no-op with no layer open,
       and nothing is queued for a window that was not there. */
    overlay: (notice) => sendIngameNotice(notice),
    changed: () => {
      // The panel shows a bell per race; tell any open window the set moved.
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send('reminders:changed');
      }
    },
  });
  // Before anything can look for the game: a hand-picked folder is only known
  // to the path finder through the environment, and both the setup library and
  // the binder read it the moment the panel opens.
  publishLmuRoot(loadSettings());
  // First thing up, so it is watching before any of the suspects exist. Every
  // overlay is a renderer fed from here, so a main-thread block freezes all of
  // them at once and then lets them snap back — the "froze and then refreshed"
  // report. Without this the cause is unrecoverable after the fact.
  //
  // The context is what a stall has to be read AGAINST. Window count never
  // varied across a whole log and told us nothing; field size and session
  // phase are the two things the suspect work actually scales with, so a
  // report can say whether the freezes track a 40-car race or happen in an
  // empty practice session.
  stallWatch.start(
    app.getPath('userData'),
    () => ({
      overlays: BrowserWindow.getAllWindows().length,
      cars: lastFeedFrame?.standings?.length ?? 0,
      session: lastFeedFrame?.session?.type ?? 'none',
      phase: lastFeedFrame?.session?.phase ?? 'none',
      // Read only when a stall is being written, never on the happy path. If
      // the freezes are collections, this climbs between them and drops across
      // them, and the shape of that sawtooth says whether it is a leak or
      // simply a heap being filled and emptied at a steady rate.
      heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
    }),
    app.getVersion(),
  );
  // Before createWindow(): whether a session is remembered decides which page
  // the window opens on.
  authService.init(app.getPath('userData'));
  /*
   * The feature counters start here rather than inside the auth chain below,
   * unlike the session heartbeat beside them. init() LOADS the store, so
   * anything counted before it ran would be wiped by that load — and the panel
   * starts reporting tab arrivals the moment the window opens, which is well
   * before a remembered token has been refreshed.
   *
   * Starting early costs nothing: the first flush is five minutes away, by
   * which time the token has landed, and a flush that finds no session simply
   * leaves the day on disk for the next one.
   */
  featureUsage.init({
    userDataDir: app.getPath('userData'),
    auth: authService,
    appVersion: app.getVersion(),
  });
  // State, not an event: a driver who changes nothing all week still has a set
  // of overlays switched on, and a launch is the only moment that is certain
  // to observe it. saveSettings() restates it on every change after this.
  reportEnabledOverlays();
  // Ohne Speed's reference times: use the last fetched copy from the first
  // score, then re-check the sheet 45 s in and every 12 h. Never throws, never
  // blanks a table — see electron/referenceUpdater.js.
  try {
    require('./referenceUpdater').start({ userDataDir: app.getPath('userData') });
  } catch (err) {
    console.error('[refpace] reference auto-update not started:', err.message);
  }
  // Before createWindow() too: initialPage() reads the cached entitlement.
  billingService.init({
    userDataDir: app.getPath('userData'),
    auth: authService,
    onChange: pushBilling,
  });
  registerIpc();
  peripheralsService.registerIpc(ipcMain);
  // Holds the quit (bounded, 0.8 s) until the wheel's own light mode is back.
  peripheralsService.installQuitHooks(app);
  for (const h of hapticServices) h.registerIpc(ipcMain);
  dashService.registerIpc(ipcMain);
  ipcMain.handle('dash:redeem', async (_evt, code) => {
    const res = await hardwareDash.redeem(code);
    dashService.sync();
    return { ...res, state: dashService.status() };
  });
  // The dash screen may be plugged in, rotated or rescaled at any time; Windows
  // settles for a moment after each.
  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, () => setTimeout(() => dashService.sync(), 500));
  }
  // Needs the app ready — screen is unusable before it.
  watchDisplays();

  // Reapplying the Run-key entry on every launch is what keeps the switch
  // honest after an update or a reinstall has replaced the exe the old entry
  // pointed at.
  applyLaunchOnStartup(loadSettings());
  createWindow();

  // Turn a remembered refresh token into a live session in the background — a
  // slow or offline network must not hold up the panel or the server.
  //
  // The lap uploader is started from inside this chain rather than beside it:
  // its first run needs a live token, and firing it before the refresh has
  // landed would guarantee one wasted signed-out attempt on every launch.
  void authService
    .restore()
    .then((authState) => {
      pushAuth(authState);
      lapUpload.init({
        userDataDir: app.getPath('userData'),
        auth: authService,
        appVersion: app.getVersion(),
        onChange: pushLapSync,
        busy: () => feedOnTrack,
      });
      // Catch up on anything driven while signed out or offline.
      void lapUpload.sync({ reason: 'startup' });
      // Teams + relay: started from the same chain because its first roster
      // fetch wants a live token too. Publishing then gates itself on the
      // feed, so with no team or no car this costs a timestamp check per beat.
      teamCloud.init({
        auth: authService,
        collect: collectForRelay,
        store: {
          getActiveTeam: () => loadSettings().teamActiveId || null,
          setActiveTeam: (id) => {
            const current = loadSettings();
            saveSettings({ ...current, teamActiveId: id || null });
          },
          getWebRelay: () => loadSettings().webRelay !== false,
          getRelaySource: () => loadSettings().relaySource,
          setRelaySource: (v) => {
            const current = loadSettings();
            saveSettings({ ...current, relaySource: normalizeRelaySource(v) });
          },
        },
        // What the overlay server's relay gate decided on its latest frame,
        // for the status line beside the Relay source picker.
        getOverlayStatus: () =>
          serverModule && typeof serverModule.getTeammateRelayStatus === 'function'
            ? serverModule.getTeammateRelayStatus()
            : null,
        onTeams: (state) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            try { mainWindow.webContents.send('team:cloud', state); } catch { /* teardown */ }
          }
        },
        onRelay: (update) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            try { mainWindow.webContents.send('team:relay', update); } catch { /* teardown */ }
          }
        },
        // The watched teammate's tyres/damage/fuel for the overlays. The server
        // module outlives restarts, so this is safe whether or not it is up.
        onOverlayRelay: (relay) => {
          if (!serverModule || typeof serverModule.setTeammateRelay !== 'function') return;
          try { serverModule.setTeammateRelay(relay); } catch { /* never the feed's problem */ }
        },
      });
      plannerCloud.init({ auth: authService });
      plannerLink.init({
        auth: authService,
        userDataDir: app.getPath('userData'),
        allowed: stintPlanOn,
        // The relay's own rule for "this PC is driving our car", asked only on a pit edge.
        eligible: (frame) => teamCloud.eligibleToPublish(frame, buildTeamSnapshot(frame, Date.now())),
        log: (line) => console.warn(line),
      });
      // The phone companion: the same chain, the same reason.
      startCompanion();
      startBoard();
      // Communities + Discord channels. Same chain and the same reason: its
      // first read wants a live token. It costs two RPCs at sign-in and
      // nothing at all after that — there is no polling here, only the reads
      // the settings panel asks for.
      // Partner skins: the cached list first (an offline launch keeps its
      // look), then the cloud's answer, then a slow refresh. Any change
      // re-tells every overlay and the panel's Look picker.
      partnerSkins.init({
        auth: authService,
        userDataDir: app.getPath('userData'),
        onChange: () => {
          applyAppearance();
          pushSkins();
        },
      });
      void hardwareDash.init({
        auth: authService,
        userDataDir: app.getPath('userData'),
        onChange: () => {
          dashService.sync();
          dashOverlayGateChanged();
        },
      });
      void adminStatus.init({ auth: authService, onChange: () => dashOverlayGateChanged() });
      discordCloud.init({
        auth: authService,
        // iRacing's box only on beta (sims.js BETA_SIMS), like the sim itself.
        offeredSims: () => SIM_FACTS.offeredSims(betaOnThisChannel(loadSettings())),
        onState: (state) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            try { mainWindow.webContents.send('discord:state', state); } catch { /* teardown */ }
          }
        },
      });
      // iRacing race results to Discord (0054): the app's own copies of the
      // session-info classification, uploaded once a race is settled. Any
      // sim — a race finished in iRacing still goes after switching back to
      // LMU — and a directory listing a minute when there is nothing to send.
      irResultsUpload.init({
        auth: authService,
        userDataDir: app.getPath('userData'),
        loadModule: () => {
          const d = (p) => require(path.join(__dirname, '..', 'dist', 'telemetry', 'iracing', p));
          const up = d('irResultsUpload.js');
          return {
            readSnapshots: d('irRaceLog.js').readSnapshots,
            irRaceResultsDir: d('raceResults.js').irRaceResultsDir,
            irUploadOf: up.irUploadOf,
            irEventKey: up.irEventKey,
          };
        },
      });
      // Official race results and the shared schedule sweep — LMU only, so
      // they start here only if LMU is already the chosen sim; otherwise the
      // sim chooser starts them (see startLmuServices).
      lmuServicesReady = true;
      syncLmuServices();
      // Start the usage heartbeat from inside the same chain, for the same
      // reason: its first beat wants a live token, so firing it before the
      // refresh lands would waste one signed-out attempt every launch.
      usageReporter.init({ auth: authService, appVersion: app.getVersion() });
      // Now the session is live, ask the server whether this account may still
      // be in the app. A cache that let the panel open gets corrected here if
      // the subscription lapsed while the app was closed — and vice versa, a
      // stale "no" is upgraded so the next launch opens straight into the panel.
      void billingService
        .refresh({ maxAgeMs: 0 })
        .then(enforceEntitlement)
        .catch((err) => console.error('[billing] refresh failed:', err.message));
    })
    .catch((err) => console.error('[auth] restore failed:', err.message));

  setupChangelogIpc();
  setupAutoUpdate();
  pruneRemovedBindings();
  applyBindings(loadSettings());
  syncGamepad();
  // Starts the Peripherals worker if the account may use it.
  peripheralsService.sync();
  for (const h of hapticServices) h.sync(loadSettings());
  dashService.sync();
  // Auto-start the server so overlays are live as soon as the app opens — but
  // only for an account the cache says may use the app: the overlays are
  // served over HTTP to OBS, so an unentitled install must not get them by
  // simply never signing in. enterApp starts it for everyone else the moment
  // they are through the gate.
  //
  // Not while the sim chooser is up, either: which provider to start (and
  // whether to go looking for LMU at all) is exactly what it is asking.
  // sim:choose starts the server once a sim is picked.
  if (initialPage() === 'panel') {
    simChosenThisRun = true;
    syncLmuServices();
    await startServer();
  }

  // Streaming chat: link state persists across launches, so bring it back up now
  // and forward the operator's sources to the just-started server. The YouTube
  // token-refresh hook lets the server ask for a fresh token when its stream
  // 401s, rather than spinning on a dead credential.
  chatLink.init({
    userDataDir: app.getPath('userData'),
    onChange: pushChatState,
    applyChatConfig,
  });
  // The stream bot's desktop half: persistence + policy here, engine in the
  // server. Initialised after chatLink so its first config push already sees
  // which accounts are linked.
  streamBot.init({
    userDataDir: app.getPath('userData'),
    onChange: pushStreamBotState,
    applyBotConfig,
    getLinkState: () => chatLink.stateForUi(),
  });
  try {
    requireServer().setChatYouTubeAuthErrorHandler(() => chatLink.handleYouTubeAuthError());
    // "The chat ended" is the only event that can change which broadcast we
    // should be reading, so it is the only thing that sends us looking for a new
    // one. Before this hook, chatLink asked YouTube once a minute, all day, and
    // that idle poll alone cost ~14% of the daily quota per install.
    requireServer().setChatYouTubeChatEndedHandler(() => chatLink.handleYouTubeChatEnded());
    // Twitch's mirror of the same contract: a rejected login stops the IRC
    // client, and this hook mints a fresh token and hands it back.
    requireServer().setChatTwitchAuthErrorHandler(() => chatLink.handleTwitchAuthError());
    // The engine reports YouTube quota spend + goal movement up for persistence.
    requireServer().setStreamBotHandlers({
      onQuotaUsed: (n) => streamBot.noteQuotaUsed(n),
      onGoalChanged: (goalId, current) => streamBot.noteGoalChanged(goalId, current),
    });
    // Which overlays an OBS browser source actually fetched. The server sees
    // the request and nothing else; resolving the combined page at `/` into a
    // widget list needs this side's settings, and skipping our own in-game
    // window needs to know that it is ours.
    requireServer().setOverlayLoadHandler((load) => {
      // Ours, both of them — counted by the ticker.
      if (!load || load.page === 'ingame' || load.page === 'training') return;
      const settings = loadSettings();
      const ids =
        load.page === 'combined'
          ? OVERLAY_CATALOG.filter((o) => settings.enabledOverlays[o.id] !== false).map((o) => o.id)
          : load.widgets;
      featureUsage.overlaysLoaded(ids);
    });
  } catch (err) {
    /* server not built — the standalone path doesn't use chatLink anyway */
  }

  startIngameUsageTicker();
  startLayerWatch();
  // A GPU process restart is survivable for an ordinary window and not
  // reliably for a transparent one over a fullscreen game: it can come back
  // showing its last frame forever. Rebuild the layer rather than trust it.
  //
  // But not in the same breath. The GPU process goes when the display driver
  // resets (a Windows TDR), and the desktop compositor is still recovering
  // then: on 2026-10-14 the rebuild ran 1 s after "GPU process gone", while
  // Explorer was still hung on dwm.exe, and main sat 5.2 s inside the new
  // window's constructor. A reset also comes in pairs, so a second exit
  // restarts the wait and the layer is rebuilt once.
  let gpuRebuildTimer = null;
  app.on('child-process-gone', (_evt, details) => {
    if (!details || details.type !== 'GPU') return;
    stallWatch.note(`GPU process gone reason=${details.reason} exit=${details.exitCode}`);
    // The frozen-layer watch must not reload the old window meanwhile.
    layerWatch.excuse(Date.now());
    if (gpuRebuildTimer) clearTimeout(gpuRebuildTimer);
    gpuRebuildTimer = setTimeout(() => {
      gpuRebuildTimer = null;
      if (overlayWin && !overlayWin.isDestroyed()) recreateOverlayWindow('GPU process restarted');
      trainingLayer.recreate('GPU process restarted'); // its own window only, if there is one
    }, GPU_REBUILD_SETTLE_MS);
  });

  if (process.env.APEX_SHOT) {
    setTimeout(() => void captureWindowsAndQuit(process.env.APEX_SHOT), 3500);
  }

  app.on('activate', () => {
    // macOS dock click: the window has to end up on screen, which
    // showMainWindow guarantees whatever state it is in.
    showMainWindow();
  });
});

app.on('window-all-closed', async () => {
  // First, so the phone's "PC off" has the length of stopServer to get out.
  if (companion) companion.shutdown();
  if (boardLink) boardLink.shutdown();
  await stopServer();
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  // Flush the day's counters to disk. Not to the cloud: quit is no place for a
  // network round trip, and the next launch offers the same day again for free.
  featureUsage.shutdown();
  // …and the setup History's open quiet window (a slider moved in the last
  // ten seconds) plus anything not yet on disk.
  if (setupHistory) setupHistory.shutdown();
  // Release the DirectInput devices; leaving them acquired holds COM objects
  // alive past process teardown.
  if (gamepad) gamepad.close();
  // Leave SteamVR cleanly: a client that vanishes without VR_Shutdown leaves
  // the panel's slot held until SteamVR notices the broken pipe.
  vrOverlay.stop();
  // Kill the engineer's sidecars (Piper, player, recognizer) — they are plain
  // child processes and would outlive the app as orphans otherwise.
  if (engineerService) engineerService.stop();
});

app.on('before-quit', () => {
  if (companion) companion.shutdown(); // once only; never waited for
  if (boardLink) boardLink.shutdown();
  // Best-effort synchronous-ish cleanup; the loop is unref'd so this is quick.
  void stopServer();
});

/*
 * The Schedule tab's two reads, at module scope because two callers need them:
 * the tab's IPC handlers, and electron/schedule-cloud.js, which re-reads a
 * calendar whose shared web copy has gone stale.
 */
function readLeagueSchedule({ force = false } = {}) {
  return simgrid.getSchedule({ force: !!force });
}

async function readDailySchedule({ force = false } = {}) {
  /* Where the last good calendar is kept. Without it the schedule needed the
     game running to exist at all, and closing the app threw it away — so
     opening the panel to plan tomorrow, which is exactly when LMU is shut,
     showed an empty tab. */
  lmuDailies.init(path.join(app.getPath('userData'), 'daily-schedule.json'));
  let payload = await lmuDailies.getDailies({ force: !!force });
  if (!payload || !payload.ok || payload.cached) payload = await sharedDailySchedule(payload);
  /* Circuit outlines are drawn from the running game's own geometry and
     cached on disk, so they keep working with the game shut. Decoration: it
     can never fail the calendar, which is why it is awaited separately and
     swallows its own errors. */
  lmuTrackmaps.init(path.join(app.getPath('userData'), 'trackoutlines'));
  return lmuTrackmaps.decorate(payload);
}

/**
 * The daily calendar with LMU shut. The game's own service needs the running
 * game, and the copy this PC saved lasts a week at most — so on its own the tab
 * was empty for anyone who had not opened the game lately. The shared calendar
 * is filled every two hours by the server (supabase/functions/schedule-refresh,
 * from racecontrol.gg — no game needed) and by members' apps.
 *
 * This PC's own saved copy is offered to the same chooser as the shared RaceOS
 * copy, whichever is newer, so a calendar read here this week (with its classes
 * and circuit maps) still beats the plainer public one. Never throws: any
 * failure hands back what the game read gave.
 */
async function sharedDailySchedule(local) {
  try {
    const res = await authService.rpc('schedule_feed_read', {});
    if (!res.ok || !res.body) return local;
    const feed = { ...res.body };
    if (local && local.ok && local.cached && local.savedAt) {
      const shared = feed.dailies;
      if (!shared || Date.parse(shared.fetched_at) < Date.parse(local.savedAt)) {
        feed.dailies = { payload: local, fetched_at: local.savedAt, age_sec: 0 };
      }
    }
    const got = scheduleCore.dailiesFromFeed(feed, Date.now());
    if (!got) return local;
    return {
      ...got.payload,
      ok: true,
      cached: true,
      savedAt: got.fetchedAt,
      reason: (local && local.reason) || null,
      error: null,
    };
  } catch {
    return local;
  }
}
