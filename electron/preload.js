/**
 * electron/preload.js — safe bridge between the control panel and main process.
 * -----------------------------------------------------------------------------
 * Runs with context isolation, so the renderer (control-panel/) gets ONLY the
 * small `window.apex` API defined here — no direct Node/Electron access. Every
 * method maps to an IPC handler in main.js.
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apex', {
  /** Full initial state: settings, overlay catalog (with URLs), status. */
  getState: () => ipcRenderer.invoke('app:getState'),

  /* ---- Which sim: LMU, iRacing or RaceRoom ---- */

  /*
   * The panel also knows the sim synchronously, before first paint, from
   * `document.documentElement.dataset.sim` ('lmu' | 'iracing' | 'r3e') — read that in
   * renderer code. These are for the chooser page and the sim chip.
   */

  /** `{ sim, remember, chosen }` — the active sim and "Remember my choice". */
  getSim: () => ipcRenderer.invoke('sim:get'),
  /**
   * Pick a sim (`'lmu' | 'iracing' | 'r3e'`), optionally setting "Remember my choice".
   * Restarts the telemetry server on the new sim and reloads the panel.
   */
  chooseSim: (sim, opts) =>
    ipcRenderer.invoke('sim:choose', {
      sim,
      ...(opts && typeof opts.remember === 'boolean' ? { remember: opts.remember } : {}),
    }),

  /** Persist a partial settings change; returns the fresh state. */
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),

  /** Start the telemetry server. */
  startServer: () => ipcRenderer.invoke('server:start'),

  /** Stop the telemetry server. */
  stopServer: () => ipcRenderer.invoke('server:stop'),

  /** Copy text (an overlay URL) to the clipboard. */
  copy: (text) => ipcRenderer.invoke('clipboard:write', text),

  /** Open an overlay URL in the default browser (for previewing). */
  openInBrowser: (url) => ipcRenderer.invoke('overlay:openInBrowser', url),

  /* ---- Overlays gallery pictures (electron/overlay-gallery.js) ---- */

  gallery: {
    /**
     * `{ thumbs: { [id]: { src, empty, w, h, stale } }, backdrops: { [id]: src|null }, art }`
     * — what is cached now. Also starts shooting whatever is missing; those
     * arrive through the two listeners below.
     */
    state: () => ipcRenderer.invoke('gallery:state'),
    /** A widget's fresh capture: `{ id, src, empty, w, h }`. Returns an unsubscribe. */
    onThumb: (cb) => {
      const fn = (_e, payload) => cb(payload);
      ipcRenderer.on('gallery:thumb', fn);
      return () => ipcRenderer.removeListener('gallery:thumb', fn);
    },
    /** A widget's track backdrop: `{ id, src }` (`src` null = no LMU art). */
    onBackdrop: (cb) => {
      const fn = (_e, payload) => cb(payload);
      ipcRenderer.on('gallery:backdrop', fn);
      return () => ipcRenderer.removeListener('gallery:backdrop', fn);
    },
  },

  /* ---- Sponsor logos ---- */

  /** Filenames of the installed sponsor logos, in rotation order. */
  sponsorsList: () => ipcRenderer.invoke('sponsors:list'),
  /** Open a file picker and copy the chosen images in; returns the new list. */
  sponsorsAdd: () => ipcRenderer.invoke('sponsors:add'),
  /** Delete one logo by filename; returns the new list. */
  sponsorsRemove: (name) => ipcRenderer.invoke('sponsors:remove', name),

  /* ---- Bindable actions ---- */

  /** Every bindable action with its current keyboard binding. */
  actionsList: () => ipcRenderer.invoke('actions:list'),
  /** Bind one action to an accelerator; '' clears it. Returns {ok, error?}. */
  actionBind: (actionId, accelerator) => ipcRenderer.invoke('actions:bind', actionId, accelerator),
  /** Trigger an action now (the per-row Test button). `dir` is ±1 for deltas. */
  actionRun: (actionId, dir) => ipcRenderer.invoke('actions:run', actionId, dir),

  /* ---- Where the game is on disk ---- */

  /*
   * Everything file-backed needs this and nothing REST-backed does, which is
   * why a wrong answer here is so confusing: telemetry, standings and garage
   * edits keep working while community setups and the key bindings fail.
   */

  /** Where the game was looked for, what was found, and what is in use. */
  lmuPaths: () => ipcRenderer.invoke('lmu:paths'),
  /** Open a folder picker and store the choice. Validates before saving. */
  lmuPickPath: () => ipcRenderer.invoke('lmu:pickPath'),
  /** Store a typed folder; '' clears it and goes back to auto-detection. */
  lmuSetPath: (folder) => ipcRenderer.invoke('lmu:setPath', folder),

  /* ---- LMU's own controls file ---- */

  /** What the overlay would bind in LMU, and what is already bound. */
  lmuBindPlan: () => ipcRenderer.invoke('lmuBind:plan'),
  /** Write the missing bindings. Refuses while LMU is running. */
  lmuBindApply: () => ipcRenderer.invoke('lmuBind:apply'),
  /** Put the newest backup of LMU's controls file back. */
  lmuBindRestore: () => ipcRenderer.invoke('lmuBind:restore'),

  /* ---- Shared-memory plugin ---- */

  /** Is the plugin installed, enabled, and able to load? Writes nothing. */
  pluginStatus: () => ipcRenderer.invoke('plugin:status'),
  /** Install/enable it now — used after the game has been closed. */
  pluginInstall: () => ipcRenderer.invoke('plugin:install'),

  /* ---- Race engineer ---- */

  /** Everything the Engineer tab renders: voices, install state, running state. */
  engineerStatus: () => ipcRenderer.invoke('engineer:status'),
  /** Download the Piper engine (first time) + one voice. Resolves when done. */
  engineerDownload: (voiceId) => ipcRenderer.invoke('engineer:download', voiceId),
  /** Speak the sample line with an INSTALLED voice, through the radio channel. */
  engineerPreview: (voiceId) => ipcRenderer.invoke('engineer:preview', voiceId),
  /** "Radio check" — proves the running pipeline end to end. */
  engineerTest: () => ipcRenderer.invoke('engineer:test'),
  /** Push-to-talk from the panel (same path as the bound wheel button). */
  engineerAsk: () => ipcRenderer.invoke('engineer:ask'),
  /** One-time whisper.cpp + base.en download for free-form questions. */
  engineerDownloadStt: () => ipcRenderer.invoke('engineer:downloadStt'),
  /** Delete one downloaded voice. Never the selected one, never a bundled one. */
  engineerRemoveVoice: (voiceId) => ipcRenderer.invoke('engineer:removeVoice', voiceId),
  /** Delete every downloaded voice except the one on the radio. */
  engineerRemoveUnusedVoices: () => ipcRenderer.invoke('engineer:removeUnusedVoices'),
  /** Mark the last free-form reply useful or wrong. */
  engineerRate: (id, rating) => ipcRenderer.invoke('engineer:rate', id, rating),
  /** List the microphones the engineer can listen on, plus Windows' privacy switches. */
  engineerScanMics: () => ipcRenderer.invoke('engineer:scanMics'),
  /** Listen a few seconds on one microphone ('' = System default); levels arrive via onEngineerMicLevel. */
  engineerTestMic: (id) => ipcRenderer.invoke('engineer:testMic', id),
  /** Open Settings › Privacy & security › Microphone. */
  engineerOpenMicPrivacy: () => ipcRenderer.invoke('engineer:openMicPrivacy'),
  /** The input level during a mic test: { level } … { level: 0, done }. Returns unsubscribe. */
  onEngineerMicLevel: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('engineer:micLevel', listener);
    return () => ipcRenderer.removeListener('engineer:micLevel', listener);
  },
  /** Status pushes: download progress, running state. Returns unsubscribe. */
  onEngineerStatus: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('engineer:status', listener);
    return () => ipcRenderer.removeListener('engineer:status', listener);
  },

  /* ---- Team (pit-wall view) ---- */

  /** Start the 1 Hz snapshot pushes; resolves with the current snapshot (or null). */
  teamSubscribe: () => ipcRenderer.invoke('team:subscribe'),
  /** Stop the pushes — the tab costs nothing while another view is active. */
  teamUnsubscribe: () => ipcRenderer.invoke('team:unsubscribe'),
  /** Snapshot pushes while subscribed (null = feed stopped). Returns unsubscribe. */
  onTeamUpdate: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('team:update', listener);
    return () => ipcRenderer.removeListener('team:update', listener);
  },

  /* ---- Teams + relay (Phase 2: crew roster, invite codes, watched car) ---- */

  /** Roster/publish state right now (also pushed via onTeamCloud on change). */
  teamCloudState: () => ipcRenderer.invoke('team:cloudState'),
  /** Re-fetch my teams from the server; resolves with the fresh state. */
  teamRefresh: () => ipcRenderer.invoke('team:refreshTeams'),
  teamCreate: (name) => ipcRenderer.invoke('team:create', name),
  teamJoin: (code) => ipcRenderer.invoke('team:join', code),
  teamLeave: (id) => ipcRenderer.invoke('team:leave', id),
  teamDelete: (id) => ipcRenderer.invoke('team:delete', id),
  teamRemoveMember: (id, userId) => ipcRenderer.invoke('team:removeMember', id, userId),
  teamRotateCode: (id) => ipcRenderer.invoke('team:rotateCode', id),
  teamRename: (id, name) => ipcRenderer.invoke('team:rename', id, name),
  teamSetActive: (id) => ipcRenderer.invoke('team:setActive', id),
  /** Start/stop the 3 s relay poll (Team source on the pit wall). */
  teamWatch: (on) => ipcRenderer.invoke('team:watch', on),

  /* ---- Stint plan (Team tab, planner-panel.js) ---- */

  planner: {
    /** One read or write by name, see `api` in planner-cloud.js. */
    call: (name, ...args) => ipcRenderer.invoke('planner:call', name, ...args),
    /** Are our stops going into this race by themselves? See linkState in planner-link.js. */
    linkState: (eventId) => ipcRenderer.invoke('planner:link-state', eventId),
    link: (eventId, on) => ipcRenderer.invoke('planner:link', eventId, on),
  },

  /* ---- Communities + Discord channels (Settings ▸ Discord) ---- */

  /** Communities I am in and my own channels (also pushed via onDiscordState). */
  discordState: () => ipcRenderer.invoke('discord:state'),
  discordRefresh: () => ipcRenderer.invoke('discord:refresh'),
  discordCreateCommunity: (name) => ipcRenderer.invoke('discord:createCommunity', name),
  discordJoinCommunity: (code) => ipcRenderer.invoke('discord:joinCommunity', code),
  discordLeaveCommunity: (id) => ipcRenderer.invoke('discord:leaveCommunity', id),
  discordRotateCode: (id) => ipcRenderer.invoke('discord:rotateCode', id),
  discordRemoveMember: (id, userId) => ipcRenderer.invoke('discord:removeMember', id, userId),
  discordSetShare: (id, share) => ipcRenderer.invoke('discord:setShare', id, share),
  discordRoster: (id) => ipcRenderer.invoke('discord:roster', id),
  /** Save a channel. An empty `webhook` keeps the stored one — the renderer
   *  never holds it, because every read path returns it masked. */
  discordSaveChannel: (input) => ipcRenderer.invoke('discord:saveChannel', input),
  discordDeleteChannel: (id) => ipcRenderer.invoke('discord:deleteChannel', id),
  /** Post a "connected" message straight to a webhook, before it is saved. */
  discordTestWebhook: (url) => ipcRenderer.invoke('discord:testWebhook', url),
  /** Community/channel list pushes. Returns unsubscribe. */
  onDiscordState: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('discord:state', listener);
    return () => ipcRenderer.removeListener('discord:state', listener);
  },
  /** Roster/publish-status pushes. Returns unsubscribe. */
  onTeamCloud: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('team:cloud', listener);
    return () => ipcRenderer.removeListener('team:cloud', listener);
  },
  /** Relay pushes while watching (the teammate's car). Returns unsubscribe. */
  onTeamRelay: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('team:relay', listener);
    return () => ipcRenderer.removeListener('team:relay', listener);
  },

  /* ---- Phone companion ----
   *
   * Pit calls and messages from a phone, waiting on the panel. State is
   * `{ enabled, pitCalls: [{ id, from, line, at }], messages: [{ id, from, text, at }] }`. */
  companion: {
    state: () => ipcRenderer.invoke('companion:state'),
    /** `answer` is 'confirmed' or 'declined'. */
    answer: (id, answer) => ipcRenderer.invoke('companion:answer', id, answer),
    dismiss: (id) => ipcRenderer.invoke('companion:dismiss', id),
    /** Returns an unsubscribe. */
    onState: (fn) => {
      const listener = (_evt, payload) => fn(payload);
      ipcRenderer.on('companion:state', listener);
      return () => ipcRenderer.removeListener('companion:state', listener);
    },
  },

  /* ---- The phone's button board (electron/board-link.js) ----
   *
   * `{ offered, enabled, connected, code: { text, until } | null,
   *    phones: [{ id, name, at, here }], full }`. */
  board: {
    state: () => ipcRenderer.invoke('board:state'),
    allow: () => ipcRenderer.invoke('board:allow'),
    cancel: () => ipcRenderer.invoke('board:cancel'),
    forget: (id) => ipcRenderer.invoke('board:forget', id),
    /** Returns an unsubscribe. */
    onState: (fn) => {
      const listener = (_evt, payload) => fn(payload);
      ipcRenderer.on('board:state', listener);
      return () => ipcRenderer.removeListener('board:state', listener);
    },
  },

  /* ---- Wheel / controller bindings ---- */

  /** Attached controllers + whether background reading works on this host. */
  wheelDevices: () => ipcRenderer.invoke('wheel:devices'),
  /** Wait for the next wheel button press (for binding capture). */
  wheelCapture: () => ipcRenderer.invoke('wheel:capture'),
  /**
   * Edit one direction of an action's wheel buttons (a list — any one fires it).
   * binding alone ADDS it; binding + target replaces target; null + target
   * removes target; null alone clears the direction.
   */
  wheelBind: (actionId, dir, binding, target) =>
    ipcRenderer.invoke('wheel:bind', actionId, dir, binding, target || null),
  /**
   * Subscribe to wheel-list pushes — fired when the reader's own re-scan finds
   * a device appeared, vanished, or was recreated by its driver. Same payload
   * as wheelDevices(). Returns an unsubscribe function.
   */
  onWheelDevices: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('wheel:devices-changed', listener);
    return () => ipcRenderer.removeListener('wheel:devices-changed', listener);
  },

  /* ---- The full-screen dash (beta, or a registered hardware dash) ----
   * electron/dash/service.js. State: { available, owned, enabled, look, panel,
   * preview, showing }. */
  dash: {
    getState: () => ipcRenderer.invoke('dash:getState'),
    set: (patch) => ipcRenderer.invoke('dash:set', patch),
    preview: (on) => ipcRenderer.invoke('dash:preview', on),
    /** The code from the box → { ok, error?, state }. */
    redeem: (code) => ipcRenderer.invoke('dash:redeem', code),
    onState: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('dash:state', listener);
      return () => ipcRenderer.removeListener('dash:state', listener);
    },
  },

  /* ---- Peripherals tab: wheel RPM lights (beta) ----
   *
   * electron/peripherals/service.js; the hardware + the 30 Hz light loop run
   * in a worker. Every input is validated in main.
   */
  peripherals: {
    getState: () => ipcRenderer.invoke('peripherals:getState'),
    setEnabled: (on) => ipcRenderer.invoke('peripherals:setEnabled', on),
    rescan: () => ipcRenderer.invoke('peripherals:rescan'),
    probe: () => ipcRenderer.invoke('peripherals:probe'),
    forget: (port) => ipcRenderer.invoke('peripherals:forget', port),
    getProfile: () => ipcRenderer.invoke('peripherals:getProfile'),
    saveProfile: (profile) => ipcRenderer.invoke('peripherals:saveProfile', profile),
    resetProfile: () => ipcRenderer.invoke('peripherals:resetProfile'),
    preview: (kind, profile, led) => ipcRenderer.invoke('peripherals:preview', kind, profile, led),
    onState: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('peripherals:state', listener);
      return () => ipcRenderer.removeListener('peripherals:state', listener);
    },
    /** Bass shakers: electron/peripherals/shakerService.js. */
    shakers: {
      getState: () => ipcRenderer.invoke('shakers:getState'),
      setConfig: (patch) => ipcRenderer.invoke('shakers:setConfig', patch),
      page: (open) => ipcRenderer.invoke('shakers:page', !!open),
      outputs: () => ipcRenderer.invoke('shakers:outputs'),
      feel: (id) => ipcRenderer.invoke('shakers:feel', id),
      onState: (callback) => {
        const listener = (_evt, payload) => callback(payload);
        ipcRenderer.on('shakers:state', listener);
        return () => ipcRenderer.removeListener('shakers:state', listener);
      },
    },
    /** Pedal haptics: the same service (shakerService.js) with pedalEngine.js. */
    pedals: {
      getState: () => ipcRenderer.invoke('pedals:getState'),
      setConfig: (patch) => ipcRenderer.invoke('pedals:setConfig', patch),
      page: (open) => ipcRenderer.invoke('pedals:page', !!open),
      outputs: () => ipcRenderer.invoke('pedals:outputs'),
      feel: (id) => ipcRenderer.invoke('pedals:feel', id),
      onState: (callback) => {
        const listener = (_evt, payload) => callback(payload);
        ipcRenderer.on('pedals:state', listener);
        return () => ipcRenderer.removeListener('pedals:state', listener);
      },
    },
  },

  /* ---- In-game overlay layer ---- */

  /** Unlock the in-game layer for on-screen drag/resize editing. */
  ingameEditStart: () => ipcRenderer.invoke('ingame:editStart'),
  /** Re-lock the in-game layer (click-through again). */
  ingameEditStop: () => ipcRenderer.invoke('ingame:editStop'),
  /** Rebuild the in-game layer's window (a frozen overlay), keeping the server up. */
  ingameRefresh: () => ipcRenderer.invoke('ingame:refresh'),
  /** Reset every in-game widget to its default position. */
  ingameLayoutReset: () => ipcRenderer.invoke('ingame:layoutReset'),
  /**
   * Move ONE in-game widget to the middle of the primary display and keep it
   * there — for a widget that has ended up off every screen. Saved whether or
   * not the layer is open. Resolves true once written.
   */
  ingameLayoutCentre: (id) => ipcRenderer.invoke('ingame:layoutCentre', id),

  /* ---- Training layer (its own window — see electron/trainingLayer.js) ---- */

  /** Unlock the training layer for dragging. Leaves race edit mode first. */
  trainingEditStart: () => ipcRenderer.invoke('training:editStart'),
  /** Re-lock the training layer. */
  trainingEditStop: () => ipcRenderer.invoke('training:editStop'),

  /* ---- Lap database ---- */

  /**
   * Rolling 7-day driving summary read from the local lap files:
   * `{ laps, cleanLaps, distanceM, drivingMs, tracks, bests[], days[] }`.
   *
   * Local-only for now — no account needed and no network involved, so it works
   * offline and before the driver has ever signed in.
   *
   * `sim` (`'lmu'` | `'iracing'`, default LMU) counts that sim's laps only.
   */
  lapsWeek: (sim) => ipcRenderer.invoke('laps:week', sim),

  /**
   * Your best clean laps scored against the class reference:
   * `{ rows[], best, credit, sheetUpdated }`.
   *
   * `credit` is Ohne Speed's attribution for the reference times, and it comes
   * down with the data on purpose — the panel cannot show a score without it.
   *
   * `sim` defaults to LMU; any other sim answers with no rows, because the
   * reference times are LMU's.
   */
  lapsPace: (sim) => ipcRenderer.invoke('laps:pace', sim),

  /**
   * Score laps the renderer already holds: `[{ track, trackLengthM, carClass,
   * car, lapMs, trackConfig?, simTrackName? }]` → the same rows `lapsPace()`
   * returns, in the same order.
   *
   * For the two lists `lapsPace()` cannot answer for — the Dashboard's laps
   * from THIS WEEK (it reads all-time bests) and another driver's lap clicked
   * on a league board (not a local lap at all). A lap carrying a `sim` other
   * than LMU comes back unscored (`reason: 'other-sim'`).
   */
  lapsScore: (laps) => ipcRenderer.invoke('laps:score', laps),

  /* ---- Setup editor ----
   *
   * The Setups tab's line to the car. Each call is one fresh read or write
   * against LMU's local REST API — no cache, no timer, so the tab costs
   * nothing while closed. Goes over IPC (not fetch) because the panel's CSP
   * has no connect-src, and because setup editing must work with the overlay
   * server stopped.
   */
  setup: {
    /** The whole current setup: `{ connected, car, carClass, symmetric, settings[] }`. */
    state: () => ipcRenderer.invoke('setup:state'),
    /** Write one setting (clamped server-side): `{ ok, applied?, appliedText?, setting? }`. */
    write: (key, value) => ipcRenderer.invoke('setup:write', { key, value }),
    /** Apply a staged macro: `{ ok, results[], state }` — skips locked keys, reports each.
     *  `meta` `{ source: 'engineer'|'library'|'restore', label? }` names it in History. */
    writeBatch: (writes, meta) => ipcRenderer.invoke('setup:writeBatch', { writes, meta }),
    /** The current car's own-livery render, custom paints included: `{ ok, vehId?, dataUrl? }`. */
    carImage: () => ipcRenderer.invoke('setup:carImage'),

    /* ---- setup History (every earlier version, per car + track) ---- */
    history: {
      /** Light list for one car + track (default: the one in the garage):
       *  `{ ok, currentId, live, key, keys[], entries[] newest first, pending }`. */
      list: (key) => ipcRenderer.invoke('setuphistory:list', { key: key || '' }),
      /** One version with its full snapshot: `{ ok, entry: { values, strings, changes, … } }`. */
      entry: (key, id) => ipcRenderer.invoke('setuphistory:entry', { key, id }),
      /** Forget one car + track's history: `{ ok }`. */
      clear: (key) => ipcRenderer.invoke('setuphistory:clear', { key }),
    },

    /* ---- the setup library (save/load/share .svm files) ---- */
    /** All saved setups, each with `bestLap: {lapMs, setAt}|null` for its track+class. */
    libList: () => ipcRenderer.invoke('setuplib:list'),
    /** Archive the sim's CURRENT garage setup: `{ name, sessionType?, color? }`. */
    libSave: (meta) => ipcRenderer.invoke('setuplib:save', meta),
    /** Edit name/colour/session/notes. */
    libUpdate: (id, patch) => ipcRenderer.invoke('setuplib:update', { id, patch }),
    libDelete: (id) => ipcRenderer.invoke('setuplib:delete', { id }),
    /** LMU's Settings subfolders (one per track): `{ ok, folders: string[] }`. */
    libTrackFolders: () => ipcRenderer.invoke('setuplib:trackFolders'),
    /** Share: OS save dialog handing out the raw .svm. */
    libExport: (id) => ipcRenderer.invoke('setuplib:export', { id }),
    /** Share: the .svm onto the clipboard as a FILE — Ctrl+V into Discord/WhatsApp. */
    libClip: (id) => ipcRenderer.invoke('setuplib:clip', { id }),
    /** Import a .svm someone sent you (OS open dialog). */
    libImport: () => ipcRenderer.invoke('setuplib:import'),
    /** Install into LMU's own custom setups for its car+track, leaving the car
     *  alone: `{ ok, inGameName, trackFolder, entry, error? }`. */
    libToGame: (id) => ipcRenderer.invoke('setuplib:togame', { id }),

    /* ---- community setups (cloud) ----
     * The library's public half. All five can come back `{ ok: false,
     * signedOut: true }` — a state, not an error, same as the leaderboard. */
    /** Every published setup, light rows: `{ ok, rows[], signedOut?, error? }`. */
    cloudList: () => ipcRenderer.invoke('setupcloud:list'),
    /** Publish a library entry: `{ id, name?, notes?, tags? }` — main attaches the verified lap. */
    cloudPublish: (payload) => ipcRenderer.invoke('setupcloud:publish', payload),
    /** Take your own share down (the cloud copy only; local files stay). */
    cloudUnpublish: (id) => ipcRenderer.invoke('setupcloud:unpublish', { id }),
    /** Fetch into the sim's Settings tree AND the library:
     *  `{ ok, inGame, inGameName, inGameError, trackName, entry }`. */
    cloudDownload: (id) => ipcRenderer.invoke('setupcloud:download', { id }),
    /** Rate a downloaded setup 1–5: `{ id, stars, trackName, carClass, fingerprint }` —
     *  main attaches your verified lap, preferring one driven on that very setup. */
    cloudRate: (payload) => ipcRenderer.invoke('setupcloud:rate', payload),
  },

  /* ---- League leaderboard ----
   *
   * Unlike everything else on this bridge, these two read the league's database
   * rather than local files, so both can come back `{ ok: false, signedOut }`.
   * That is a state, not an error: laps keep recording either way.
   */

  /**
   * Track/class/car combinations that have laps: `{ ok, rows[], error? }`.
   * `sim` is `'lmu'` (the default) or `'iracing'` — each sim has its own boards.
   */
  leaderboardFilters: (sim) => ipcRenderer.invoke('leaderboard:filters', sim),

  /**
   * One ranked board: `{ trackId, carClass, car, condition, sim? }` →
   * `{ ok, rows[], error? }`. `sim` defaults to LMU.
   */
  leaderboardRows: (query) => ipcRenderer.invoke('leaderboard:rows', query),

  /**
   * Sector splits for one board: `{ trackId, carClass, sim? }` →
   * `{ ok, rows: [{ driver_id, lap_ms, s1_ms, s2_ms, s3_ms }] }`.
   */
  leaderboardSectors: (query) => ipcRenderer.invoke('leaderboard:sectors', query),

  /** Where the uploader has got to: `{ status, lastOkAt, pending, sent, error }`. */
  lapsSyncState: () => ipcRenderer.invoke('laps:syncState'),

  /** Push everything pending to the league now, rather than on the next tick. */
  lapsSync: () => ipcRenderer.invoke('laps:sync'),

  /* ---- Stint review (docs/STINT-REVIEW-PLAN.md) ----
   *
   * Local only: both read the lap files on this machine and derive the rest.
   * Nothing here signs in, so unlike the leaderboard calls above neither can
   * come back `signedOut` — a driver with no account still has their sessions.
   */

  /**
   * Every session ever driven, newest first: `{ ok, sessions[], career }`.
   *
   * Summaries only, plus the driver's whole-history totals — both out of one
   * read of the log, so the strip across the top of the tab can never disagree
   * with the list underneath it. `sim` (default LMU) lists that sim's
   * sessions only.
   */
  reviewSessions: (sim) => ipcRenderer.invoke('review:sessions', sim),

  /** One session in full — stints, laps and its trend line: `{ ok, session }`. */
  reviewSession: (id) => ipcRenderer.invoke('review:session', id),

  /** Every race LMU saved results for, newest first: `{ ok, races: RaceLogSummary[] }`. */
  reviewRacelogs: () => ipcRenderer.invoke('review:racelogs'),

  /** One race as a timeline: `{ ok, log }`; `log.slot` null means "Which car was yours?" (`log.cars`). */
  reviewRacelog: (id) => ipcRenderer.invoke('review:racelog', id),

  /** iRacing stats (the Stats tab, iRacing mode): `{ ok, stats }` — ratings per category, trends, races. Local only. */
  reviewIrStats: () => ipcRenderer.invoke('review:irStats'),

  /** Remember our car for one race, `{ id, slot }` (`slot: null` forgets): `{ ok, log }`. */
  reviewRacelogPick: (req) => ipcRenderer.invoke('review:racelogPick', req),

  /**
   * One lap's trace and circuit: `{ ok, detail, map, vs, delta, micro, reason? }`.
   *
   * `{ id, at, haveMapKey, vs }` — pass the map key already held and the
   * circuit is omitted from the answer rather than resent. `vs` is a second
   * lap to lay underneath this one — one of your own, `{ id, at }`, or a lap
   * on the league leaderboard, `{ board: { driverId, trackId, carClass } }`,
   * fetched from the league; with it come the running delta between the two
   * and the per-micro-sector splits, both computed in main from the two
   * traces together. A board lap that could not be fetched answers with
   * `vsReason` (`signed-out`, `no-trace`, `unavailable`) and no `vs`.
   */
  reviewLap: (req) => ipcRenderer.invoke('review:lap', req),

  /**
   * The league board a lap belongs on: `{ trackKey, carClass, sim? }` →
   * `{ ok, rows[], signedOut?, error? }`. Rows are the leaderboard's, plus
   * `track_id`, `has_trace` and `has_line`. Empty when the league has never
   * seen the circuit.
   */
  reviewBoard: (req) => ipcRenderer.invoke('review:board', req),

  /**
   * Your own quickest clean, traced lap for a board row: `{ trackId, carClass, sim? }`
   * → `{ ok, lap: { sessionId, id, at, lapNo, lapMs } | null }`. What the
   * Leaderboard tab opens in Review when a row is compared against.
   */
  reviewBestLap: (req) => ipcRenderer.invoke('review:bestLap', req),

  /* ---- Practice Review (docs/PRACTICE-REVIEW-PLAN.md) ---- */

  /**
   * The finished practice session waiting to be opened, or null:
   * `{ sessionId, at, track, laps, bestLapSec }`. Set when the driver leaves a
   * practice session with at least one timed lap; survives an app restart.
   */
  reviewPending: () => ipcRenderer.invoke('review:pending'),

  /** The Review tab has opened it: clears it (only if it is still `sessionId`). */
  reviewPendingAck: (sessionId) => ipcRenderer.invoke('review:pendingAck', sessionId),

  /** One practice session's debrief: `sessionId` → `{ ok, review: PracticeReview | null, error? }`. */
  reviewPractice: (sessionId, opts) => ipcRenderer.invoke('review:practice', sessionId, opts),
  // Fair comparison laps (fair-ipc.js): board laps to measure a session against, and Review's chips.
  practiceTargets: (req) => ipcRenderer.invoke('practice:targets', req),
  reviewFairChips: (req) => ipcRenderer.invoke('review:fairChips', req),

  /**
   * One practice lap against its session's target: `{ sessionId, lapId, at, haveMapKey }`
   * → `{ ok, result: PracticeLapResult | null, error? }` (docs/PRACTICE-REVIEW-PLAN.md, phase 2).
   */
  practiceLap: (args) => ipcRenderer.invoke('practice:lap', args),

  /**
   * The accuracy score across practice sessions at one track in one class:
   * `{ trackKey, carClass }` → `{ ok, sessions: { sessionId, at, laps, avgScore,
   * bestScore, bestLapSec }[], error? }`, oldest first (phase 3).
   */
  practiceTrend: (args) => ipcRenderer.invoke('practice:trend', args),

  /* ---- AI driving coach (electron/coach-ipc.js) ---- */

  /** `{ sessionId, targetLapId? }` → `{ ok, report: CoachReport | null }`: template words, fast. */
  practiceCoach: (args) => ipcRenderer.invoke('practice:coach', args),
  /** `{ sessionId, targetLapId? }` → `{ ok, report, ai, cached }`, `report.source === 'ai'`; ok:false → keep the template. */
  practiceCoachAi: (args) => ipcRenderer.invoke('practice:coachAi', args),
  /** `{ sessionId, lapId, at, targetLapId? }` → `{ ok, report, breakdown: LapLossBreakdown | null, show: ShowStep[] }`. */
  practiceCoachLap: (args) => ipcRenderer.invoke('practice:coachLap', args),
  /** The same object `reviewLap` takes → `{ ok, report, breakdown, show }`. */
  reviewCoach: (args) => ipcRenderer.invoke('review:coach', args),
  /** A CoachAiRequest (or `{ report, context }`) → `{ ok, ai: CoachAiResult | null, cached }`. */
  coachAi: (req) => ipcRenderer.invoke('coach:ai', req),
  /**
   * "Your driving" — habits across sessions at one track in one class:
   * `{ trackKey, carClass }` → `{ ok, report: HabitsReport | null, error? }`
   * (electron/habits-ipc.js, src/telemetry/drivingHabits.ts).
   */
  practiceHabits: (args) => ipcRenderer.invoke('practice:habits', args),

  /** Hear a review become pending (or be cleared) while the panel is open. Returns an unsubscribe. */
  onReviewPending: (callback) => {
    const listener = (_evt, pending) => callback(pending);
    ipcRenderer.on('review:pendingChanged', listener);
    return () => ipcRenderer.removeListener('review:pendingChanged', listener);
  },

  /* ---- Training ▸ Chase (electron/trainingReference.js) ---- */

  /**
   * Which lap Ghost HUD chases on the combo being driven:
   * `{ ok, combo: { track, trackKey, carClass, condition } | null,
   *    choice: 'auto' | 'own' | { driverId, trackId }, selected: driverId | null,
   *    rows: [{ driverId, trackId, name, lapMs, time, car, rank, hasLine, isYou }],
   *    status, signedOut?, error? }`. `status.state` is off | no-combo |
   * signed-out | not-dry | loading | board | own (with `reason`).
   */
  trainingRefOptions: () => ipcRenderer.invoke('training:refOptions'),

  /** `{ choice: 'auto' | 'own' | { driverId, trackId } }` → the same answer as above. */
  trainingSetRef: (req) => ipcRenderer.invoke('training:setRef', req),

  /** Subscribe to the chase status changing. Returns an unsubscribe function. */
  onTrainingRef: (callback) => {
    const listener = (_evt, status) => callback(status);
    ipcRenderer.on('training:refChanged', listener);
    return () => ipcRenderer.removeListener('training:refChanged', listener);
  },

  /**
   * Show a race-log event in the game's replay: `{ raceId, slot, et }` →
   * `{ ok, status }`, where `status` is a `ReplayStatus` (`phase` idle |
   * unavailable | blocked | loading | ready | error, `raceId`, `progress`
   * 0..1 while loading, `message`). Answers once a load is under way; the rest
   * arrives through `onReviewReplay`.
   */
  reviewReplayOpen: (req) => ipcRenderer.invoke('review:replayOpen', req),

  /** The replay jump's state, re-checked against the game: `{ ok, status }`. */
  reviewReplayStatus: () => ipcRenderer.invoke('review:replayStatus'),

  /**
   * Whether a race still has a replay, before any click: `{ raceId }` →
   * `{ ok, available, replayName?, sizeBytes?, reason?, message? }`, reason
   * `no-replay` (the game kept five and moved on), `no-results` or
   * `game-offline`.
   */
  reviewReplayAvailable: (req) => ipcRenderer.invoke('review:replayAvailable', req),

  /** Subscribe to replay-jump status changes. Returns an unsubscribe function. */
  onReviewReplay: (callback) => {
    const listener = (_evt, status) => callback(status);
    ipcRenderer.on('review:replayChanged', listener);
    return () => ipcRenderer.removeListener('review:replayChanged', listener);
  },

  /** Subscribe to uploader state changes. Returns an unsubscribe function. */
  onLapSync: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('laps:sync', listener);
    return () => ipcRenderer.removeListener('laps:sync', listener);
  },

  /* ---- Account (Supabase) ----
   *
   * Every call is handled in the main process (electron/auth.js). Access and
   * refresh tokens never cross this bridge — the renderer only ever receives
   * the sanitised `user` object and `{ ok, error }` results. */
  auth: {
    /** { signedIn, user, configured, primarySims, lastEmail }. */
    getState: () => ipcRenderer.invoke('auth:getState'),
    /** { email, password, remember } → { ok, error?, field?, state? }. */
    signIn: (payload) => ipcRenderer.invoke('auth:signIn', payload),
    /** { displayName, email, password, primarySim, marketingOptIn }. */
    register: (payload) => ipcRenderer.invoke('auth:register', payload),
    /** Re-send the signup confirmation email: { email }. */
    resendConfirmation: (payload) => ipcRenderer.invoke('auth:resendConfirmation', payload),
    /** Step 1 of reset — email a recovery code: { email }. */
    requestReset: (payload) => ipcRenderer.invoke('auth:requestReset', payload),
    /** Step 2 of reset — { email, token, password }. */
    resetPassword: (payload) => ipcRenderer.invoke('auth:resetPassword', payload),
    /** Sign out and return to the account screens. */
    signOut: () => ipcRenderer.invoke('auth:signOut'),
    /**
     * GDPR erasure: permanently delete the account and every cloud record it
     * owns, cancel any subscription, and sign out. → { ok, error? }. The
     * renderer collects typed confirmation BEFORE calling this — there is no
     * undo on the other side.
     */
    deleteAccount: () => ipcRenderer.invoke('auth:deleteAccount'),
    /**
     * Leave the account screens for the control panel — if the account is
     * entitled. Returns `{ ..., entitled, billing }`; when `entitled` is false
     * the caller shows the subscribe screen instead.
     */
    enterApp: () => ipcRenderer.invoke('auth:enterApp'),
    /** Go back to the account screens from the control panel. */
    showAuth: () => ipcRenderer.invoke('auth:showAuth'),
    /** Subscribe to account-state pushes. Returns an unsubscribe function. */
    onChange: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('auth:changed', listener);
      return () => ipcRenderer.removeListener('auth:changed', listener);
    },
  },

  /* ---- Terms of Use / Privacy Policy ----
   *
   * Bundled documents (control-panel/legal.html) opened in their own window —
   * readable offline and before signing in. `section` is 'terms' | 'privacy'. */
  legal: {
    open: (section) => ipcRenderer.invoke('legal:open', section),
  },

  /* ---- Billing (Stripe subscription / league free access) ----
   *
   * Handled in the main process (electron/billing.js). Checkout and the
   * Customer Portal open in the system browser; this bridge only ever carries
   * the sanitised entitlement snapshot — no card data, no Stripe ids. */
  billing: {
    /** Fresh-ish entitlement snapshot: { entitled, source, status, trialEnd, ... }. */
    status: () => ipcRenderer.invoke('billing:status'),
    /** Open Stripe Checkout in the browser: → { ok, alreadySubscribed?, error? }. */
    checkout: () => ipcRenderer.invoke('billing:checkout'),
    /** Open the Stripe Customer Portal (manage / cancel / card) in the browser. */
    portal: () => ipcRenderer.invoke('billing:portal'),
    /**
     * Redeem a code — league access OR a partner referral. One box, because a
     * driver was handed "a code" and should not have to know which kind it is.
     *
     * → `{ ok, kind: 'league' }` (free access granted) or
     *   `{ ok, kind: 'referral', code, ownerName, percentOff, alreadyApplied }`
     *   or `{ ok: false, error }`.
     */
    redeemCode: (code) => ipcRenderer.invoke('billing:redeemCode', code),
    /**
     * The referral discount already attached to this account:
     * `{ ok, code, ownerName, percentOff, active }` or `{ ok: false }`.
     * Lets the subscribe screen show the discount before the driver commits.
     */
    referral: () => ipcRenderer.invoke('billing:referral'),
    /** Subscribe to entitlement pushes. Returns an unsubscribe function. */
    onChange: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('billing:changed', listener);
      return () => ipcRenderer.removeListener('billing:changed', listener);
    },
  },

  /* ---- Feedback (Suggestions tab) ----
   *
   * Anyone signed in can file one. Like the leaderboard reads, this hits the
   * league database, so it can come back `{ ok: false, signedOut }` — a state,
   * not an error. */
  feedback: {
    /** File one suggestion/bug: `{ kind, message }` → `{ ok, id?, signedOut?, error? }`. */
    submit: (payload) => ipcRenderer.invoke('feedback:submit', payload),
    /**
     * File a bug report, optionally with the app's logs, which also opens a
     * Linear issue: `{ message, attachLogs }` → `{ ok, id?, logs?, signedOut?, error? }`.
     */
    report: (payload) => ipcRenderer.invoke('feedback:report', payload),
    /**
     * League replies this driver has not read: `{ ok, rows[], signedOut? }`.
     * Signed out comes back as an empty list, not an error — the panel asks
     * this at boot, before a session necessarily exists.
     */
    unreadReplies: () => ipcRenderer.invoke('feedback:unreadReplies'),
    /** Acknowledge one reply: `{ id }` → `{ ok, error? }`. */
    markReplySeen: (payload) => ipcRenderer.invoke('feedback:markReplySeen', payload),
  },

  /* ---- League schedule (SimGrid) ----
   *
   * Thursday and Saturday championships. Fetched in the main process so the
   * GridOS token never reaches the renderer — only names, times and https
   * signup URLs come back. `force` bypasses the five-minute cache. */
  schedule: {
    /** `{ force? }` → `{ ok, leagues[], fetchedAt, error? }`. */
    get: (query) => ipcRenderer.invoke('schedule:get', query || {}),
    /**
     * The game's own daily/weekly/special calendar, from RaceOS via the running
     * game's Steam ticket. `{ force? }` → `{ ok, reason, tiers[], series[],
     * fetchedAt, error? }`. Every time in it is a UTC ISO string — the panel
     * formats in the driver's own zone, which is what keeps it DST-proof.
     * `reason` is 'offline' | 'auth' | 'network' when `ok` is false.
     */
    dailies: (query) => ipcRenderer.invoke('schedule:dailies', query || {}),
  },

  /* ---- Race reminders ----
   *
   * A bell on a start. The scheduler is main-side so it keeps its promise with
   * the panel closed; this is only the way to add, remove and list them.
   * `onChange` fires when the set moves on its own — a reminder firing, or a
   * stale one being cleared out. */
  reminders: {
    /** `{ ok, reminders[], settings, leads[] }`. */
    list: () => ipcRenderer.invoke('reminders:list'),
    /** `{ kind, key, title, track, startsAt, registrationOpens? }` → `{ ok, on }`. */
    toggle: (entry) => ipcRenderer.invoke('reminders:toggle', entry || {}),
    /** `{ toast?, voice?, entriesOpen? }` → `{ ok, settings }`. */
    settings: (partial) => ipcRenderer.invoke('reminders:settings', partial || {}),
    /** Told when a reminder fires or expires. Returns an unsubscribe. */
    onChange: (fn) => {
      const listener = () => fn();
      ipcRenderer.on('reminders:changed', listener);
      return () => ipcRenderer.removeListener('reminders:changed', listener);
    },
  },

  /* ---- Admin panel ----
   *
   * League-staff only. Every call is authorised server-side (the RPCs check
   * is_admin), so a non-admin gets `{ ok: false }` and the renderer simply never
   * shows the tab. Handled in the main process like every other Supabase call. */
  admin: {
    /** Is the signed-in driver an admin? `{ ok, isAdmin }`. Decides the tab. */
    whoami: () => ipcRenderer.invoke('admin:whoami'),
    /** Headline usage numbers: `{ ok, data, signedOut?, error? }`. */
    overview: () => ipcRenderer.invoke('admin:overview'),
    /**
     * Partner referrals (migration 0023): `{ ok, data: { percentOff, totals,
     * rows[] } }`. One row per code with clicks / signups / paying — aggregates,
     * never the people behind them.
     */
    referrals: () => ipcRenderer.invoke('admin:referrals'),
    /**
     * Mint a partner code: `{ code, ownerName?, ownerEmail?, note? }` →
     * `{ ok, code, url, overlayUrl, linked, warning? }`.
     *
     * `warning` is a PARTIAL success: the code exists but the email did not
     * link (no such account, or that account already owns one). The pane must
     * show it — silence would read as fully done and the partner would never
     * see their own numbers.
     */
    issueReferral: (payload) => ipcRenderer.invoke('admin:issueReferral', payload),
    /**
     * Link a code to a driver's account by email, or unlink with an empty one:
     * `{ code, email }` → `{ ok, linked, driver?, error? }`. Linking is what
     * puts the code, its stream overlay and its numbers in that driver's own
     * Settings → Account.
     */
    setReferralOwner: (payload) => ipcRenderer.invoke('admin:setReferralOwner', payload),
    /** Turn one off or back on: `{ code, active }` → `{ ok, error? }`. */
    setReferralActive: (payload) => ipcRenderer.invoke('admin:setReferralActive', payload),
    /**
     * Partner applications (migration 0029): `{ ok, data: { pending, rows[] } }`.
     * Pending oldest-first, then everything decided, newest-first.
     *
     * Each row carries `emailStatus` — the state of the approval email in the
     * outbox. A partnership approved whose email never left is the one failure
     * this feature could otherwise hide, so it is on the row rather than in a log.
     */
    referralRequests: () => ipcRenderer.invoke('admin:referralRequests'),
    /**
     * Partner skins (migration 0052), one per code. `skinList` → `{ ok, codes[] }`
     * (the codes that have a skin); `skinGet(code)` → `{ ok, skin, logo }`;
     * `skinSave({ code, skin, logo })` validates with overlay/js/skin.js first;
     * `skinDelete(code)` puts that partner back on the Apex look.
     */
    skinList: () => ipcRenderer.invoke('admin:skinList'),
    skinGet: (code) => ipcRenderer.invoke('admin:skinGet', code),
    skinSave: (payload) => ipcRenderer.invoke('admin:skinSave', payload),
    skinDelete: (code) => ipcRenderer.invoke('admin:skinDelete', code),
    /**
     * Approve one: `{ id, code?, note? }` → `{ ok, code, url, overlayUrl, email }`.
     *
     * One call issues the code, links it to the applicant's account, marks the
     * application approved and queues the mail — they are one decision, and any
     * subset of them is a state somebody has to notice and fix by hand.
     *
     * `code` overrides what the applicant asked for; leave it out to take their
     * suggestion. A code that is taken, malformed or clashes with a league code
     * leaves the application PENDING and comes back as an error.
     */
    approveReferralRequest: (payload) =>
      ipcRenderer.invoke('admin:approveReferralRequest', payload),
    /**
     * Decline one: `{ id, reason? }` → `{ ok, error? }`. No email is sent — the
     * reason is shown to them in Settings instead. Starts a 30-day cooldown
     * before they can apply again.
     */
    declineReferralRequest: (payload) =>
      ipcRenderer.invoke('admin:declineReferralRequest', payload),
    /**
     * Feature + overlay analytics (migration 0022): `{ days? }` → `{ ok, data:
     * { laps, lapsDaily[], features[], featuresDaily[], overlays[],
     * overlayCounts[], cloud, activeMonth }, signedOut?, error? }`.
     *
     * Aggregates only — every row is a count of drivers or of uses, never a
     * driver.
     */
    analytics: (query) => ipcRenderer.invoke('admin:analytics', query),
    /**
     * The strategy corpus: `{ ok, data: { stops, raceStops, fuelStops, laps,
     * burnLaps, wearLaps, drivers, rows[] }, signedOut?, error? }`. Counts and
     * medians per class/track — never a driver's rows.
     */
    strategyCorpus: () => ipcRenderer.invoke('admin:strategyCorpus'),
    /** The feedback inbox: `{ status? }` → `{ ok, rows[], signedOut?, error? }`. */
    feedback: (query) => ipcRenderer.invoke('admin:feedback', query),
    /**
     * The driver roster: `{ search?, sort? }` → `{ ok, rows[], signedOut?, error? }`.
     * One row per account — name, email, app opens, last active. The only admin
     * read that is per-person rather than aggregate; see the migration's note.
     */
    users: (query) => ipcRenderer.invoke('admin:users', query),
    /** Triage one item: `{ id, status }` → `{ ok, error? }`. */
    setFeedbackStatus: (payload) => ipcRenderer.invoke('admin:setFeedbackStatus', payload),
    /**
     * Answer one item: `{ id, reply, status? }` → `{ ok, error? }`. Passing a
     * status triages and replies in one go. The driver sees the reply as an
     * alert the next time the panel opens.
     */
    replyFeedback: (payload) => ipcRenderer.invoke('admin:replyFeedback', payload),
    /** Withdraw a reply: `{ id }` → `{ ok, error? }`. */
    clearFeedbackReply: (payload) => ipcRenderer.invoke('admin:clearFeedbackReply', payload),
    /**
     * Accounts with a failed payment: `{ ok, rows[], signedOut?, error? }`.
     * Each row carries the server's lockout date and days left, so the list
     * agrees with the entitlement by construction.
     */
    pastDue: () => ipcRenderer.invoke('admin:pastDue'),
    /**
     * Cancelled trials + subscriptions: `{ ok, rows[], signedOut?, error? }`.
     * Each row is `kind` 'trial' | 'subscription' and `state` 'ended' | 'ending'.
     */
    cancellations: () => ipcRenderer.invoke('admin:cancellations'),
    /** Free access: codes issued + comped accounts → `{ ok, data, error? }`. */
    freeAccess: () => ipcRenderer.invoke('admin:freeAccess'),
    /** Cut league codes: `{ count, note }` → `{ ok, codes[], error? }`. */
    issueCodes: (payload) => ipcRenderer.invoke('admin:issueCodes', payload),
    /** Hardware dash codes: list, cut `{ count, note }`, change `{ code, action }`. */
    dashCodes: () => ipcRenderer.invoke('admin:dashCodes'),
    issueDashCodes: (payload) => ipcRenderer.invoke('admin:issueDashCodes', payload),
    dashCodeSet: (payload) => ipcRenderer.invoke('admin:dashCodeSet', payload),
    /** Revoke an account's free access: `{ userId }` → `{ ok, error? }`. */
    revokeFree: (payload) => ipcRenderer.invoke('admin:revokeFree', payload),
    /** Grant free access: `{ userId, reason, note? }` → `{ ok, error? }`. */
    grantFree: (payload) => ipcRenderer.invoke('admin:grantFree', payload),
    /**
     * Subscription mix, run rate, and twelve months of MRR + churn:
     * → `{ ok, data, error? }`. Drives the Billing section's charts.
     */
    billing: () => ipcRenderer.invoke('admin:billing'),
  },

  /* ---- Streaming chat linking (YouTube + Twitch) ----
   *
   * Twitch is read anonymously, so linking it is only a channel name. YouTube's
   * OAuth runs entirely in the main process (electron/chatLink.js) — the Google
   * token never crosses this bridge, only the sanitised link state. */
  chatLink: {
    /** { twitchChannel, twitchLinked, youTubeConfigured, youTubeLinked, youTubeAccount, youTubeLive }. */
    status: () => ipcRenderer.invoke('chatLink:status'),
    /** Remember (or clear) the Twitch channel: name → { ok, state }. */
    setTwitchChannel: (name) => ipcRenderer.invoke('chatLink:setTwitchChannel', name),
    /** Run the Google consent flow in the browser: → { ok, error?, state }. */
    linkYouTube: () => ipcRenderer.invoke('chatLink:linkYouTube'),
    /** Forget the YouTube link: → { ok, state }. */
    unlinkYouTube: () => ipcRenderer.invoke('chatLink:unlinkYouTube'),
    /**
     * Link the streamer's Twitch account for the bot (Device Code Grant). The
     * user code to type appears via onChange (`twitchLinkPending`) while this
     * promise is pending. → { ok, error?, state }.
     */
    linkTwitch: () => ipcRenderer.invoke('chatLink:linkTwitch'),
    /** Forget the Twitch login (the read channel is kept): → { ok, state }. */
    unlinkTwitch: () => ipcRenderer.invoke('chatLink:unlinkTwitch'),
    /** Subscribe to link-state pushes. Returns an unsubscribe function. */
    onChange: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('chatState:changed', listener);
      return () => ipcRenderer.removeListener('chatState:changed', listener);
    },
  },

  /* ---- Stream bot (commands, timers, alerts, goals) ----
   *
   * Config only — validation and persistence live in electron/streamBot.js,
   * the engine in the server. Nothing on this bridge carries a credential. */
  streamBot: {
    /** Full bot state for the panel (lists + budget usage). */
    get: () => ipcRenderer.invoke('streamBot:get'),
    /** Replace one section: ('commands'|'timers'|'alerts'|'goals'|'settings', value) → { ok, state }. */
    update: (section, value) => ipcRenderer.invoke('streamBot:update', { section, value }),
    /** Master switch: → { ok, state }. */
    setEnabled: (on) => ipcRenderer.invoke('streamBot:setEnabled', on),
    /** Manual ± on a goal's current value: (goalId, delta) → { ok, state }. */
    goalAdjust: (goalId, delta) => ipcRenderer.invoke('streamBot:goalAdjust', { goalId, delta }),
    /** Subscribe to bot-state pushes. Returns an unsubscribe function. */
    onChange: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('streamBot:changed', listener);
      return () => ipcRenderer.removeListener('streamBot:changed', listener);
    },
  },

  /** Subscribe to live status pushes. Returns an unsubscribe function. */
  onStatus: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('status:update', listener);
    return () => ipcRenderer.removeListener('status:update', listener);
  },

  /**
   * Subscribe to settings pushes from the main process (e.g. when the global
   * hotkey toggles "Show in game"). Returns an unsubscribe function.
   */
  onSettings: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('settings:changed', listener);
    return () => ipcRenderer.removeListener('settings:changed', listener);
  },
  /**
   * The overlay catalogue offered to this account changed without a settings
   * change (the Dash overlay's admin / hardware-dash gate): re-read getState.
   */
  onOverlaysChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('overlays:changed', listener);
    return () => ipcRenderer.removeListener('overlays:changed', listener);
  },

  /* ---- App updates (electron-updater via GitHub Releases) ---- */

  /** Current update state (idle/checking/available/downloading/ready/none/error). */
  getUpdateState: () => ipcRenderer.invoke('update:getState'),
  /** Manually check GitHub Releases for a newer version. */
  checkForUpdate: () => ipcRenderer.invoke('update:check'),
  /**
   * Follow the 'stable' or 'beta' release feed. Persisted, and re-checks
   * immediately — switching channel is only ever done to move build now.
   */
  setUpdateChannel: (channel) => ipcRenderer.invoke('update:setChannel', channel),
  /** Download the available update. */
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  /** Quit and install the downloaded update. */
  installUpdate: () => ipcRenderer.invoke('update:install'),
  /** Subscribe to update-state pushes. Returns an unsubscribe function. */
  onUpdate: (callback) => {
    const listener = (_evt, payload) => callback(payload);
    ipcRenderer.on('update:state', listener);
    return () => ipcRenderer.removeListener('update:state', listener);
  },

  /* ---- What's new (release notes from the bundled CHANGELOG.md) ---- */

  changelog: {
    /**
     * Releases this driver has not read yet, i.e. everything between the build
     * they last opened and this one: `{ show, current, from, entries }`.
     * `entries` are parsed block trees, never HTML — see electron/changelog.js.
     */
    pending: () => ipcRenderer.invoke('changelog:pending'),
    /** The full release history, for the notes opened from the footer version. */
    history: () => ipcRenderer.invoke('changelog:history'),
    /** Record that the notes for this version have been read. */
    markSeen: () => ipcRenderer.invoke('changelog:markSeen'),
  },

  /**
   * The signed-in driver's OWN partner referral code, if they have been issued
   * one: `{ ok, code, url, percentOff, clicks, signups, paying }`.
   *
   * `{ ok: false }` for everyone else, which is almost everyone — codes are
   * admin-issued, so the card in Settings → Account only exists for partners.
   */
  referralMine: () => ipcRenderer.invoke('referral:mine'),

  /**
   * Partner skins this driver may pick (electron/partner-skins.js):
   * `{ show, selected, options: [{ id, name, accent, own }], previewBase }`.
   * `show` is false for everyone without one — the picker then does not exist.
   */
  skins: {
    state: () => ipcRenderer.invoke('skins:state'),
    select: (id) => ipcRenderer.invoke('skins:select', id),
    refresh: () => ipcRenderer.invoke('skins:refresh'),
    /** Partner only: a draft on their own overlays ({ skin, logo, placement }), or null to drop it. */
    draft: (payload) => ipcRenderer.invoke('skins:draft', payload || null),
    /** Partner only: publish their skin ({ skin, logo, placement, code? }) and wear it. */
    saveMine: (payload) => ipcRenderer.invoke('skins:saveMine', payload),
    /** Pushes when the allowed list changes. Returns unsubscribe. */
    onChange: (callback) => {
      const listener = (_evt, payload) => callback(payload);
      ipcRenderer.on('skins:changed', listener);
      return () => ipcRenderer.removeListener('skins:changed', listener);
    },
  },

  /**
   * Becoming a partner (migration 0029). Codes are still admin-issued — this is
   * how someone ASKS for one, which until now had no surface in the app at all.
   *
   * `mine` → `{ ok, hasCode, canApply, status, retryAfter?, declineReason?, … }`.
   * `canApply` is the server's answer, not the card's guess: false for a
   * partner, for an application already pending, and during the cooldown after
   * a decline, each of which the card words differently.
   *
   * `submit` → `{ ok }` or `{ ok:false, error }`. Every rule is enforced in the
   * database; hiding the form is a courtesy, not a control.
   */
  referralRequestMine: () => ipcRenderer.invoke('referral:requestMine'),
  referralRequestSubmit: (payload) => ipcRenderer.invoke('referral:requestSubmit', payload),

  /* ---- Usage counters ----
   *
   * How the panel says "this part of the app was used". One-way by design:
   * `send`, not `invoke`, so a tab switch never waits on a disk write and the
   * renderer has no answer to handle. Slugs come from feature-catalog.js.
   *
   * What lands in the cloud is a DAILY COUNT per feature and nothing else —
   * no times, no order, no arguments. See electron/featureUsage.js.
   */
  usage: {
    /**
     * Count one use of a feature, and optionally the seconds it was on screen.
     *
     * @param {string} feature  a slug from APEX_FEATURE_CATALOG
     * @param {object} [opts]   `{ uses = 1, seconds = 0 }`
     */
    feature: (feature, opts) =>
      ipcRenderer.send('usage:feature', {
        feature,
        uses: opts && opts.uses != null ? opts.uses : 1,
        seconds: opts && opts.seconds != null ? opts.seconds : 0,
      }),
  },
});
