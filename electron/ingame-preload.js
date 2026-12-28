/**
 * electron/ingame-preload.js — bridge for the in-game overlay layer window.
 * -----------------------------------------------------------------------------
 * Loaded by the transparent always-on-top window that renders widgets over the
 * sim (overlay/ingame.html, served from the local telemetry server). Exposes
 * only the layout/edit surface the page needs; everything else stays isolated.
 *
 * The training layer's window (overlay/training.html — see
 * electron/trainingLayer.js) loads this same bridge. Nothing here names a
 * layer: main answers each message for the window that SENT it, so the
 * training page reads and writes `trainingLayout` with the very calls the race
 * page uses for `ingameLayout`, and neither page can reach the other's.
 */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('apexIngame', {
  /**
   * Once a second: what the page received, painted and how long its slowest
   * work took (see overlay/js/client.js). How main notices a frozen layer and
   * says why in stalls.log — see electron/layer-watch.js.
   */
  health: (report) => ipcRenderer.send('ingame:health', report),

  /** Saved widget placement: { [id]: {x, y, scale} }. */
  getLayout: () => ipcRenderer.invoke('ingame:layoutGet'),

  /** Persist widget placement (merged per-widget in the main process). */
  saveLayout: (layout) => ipcRenderer.invoke('ingame:layoutSave', layout),

  /**
   * Desktop geometry the layout is expressed against:
   * `{ padX, padY, width, height, primary: {width, height}, rects: [...] }`.
   * The window spans every display, so on a triple-screen rig this is what
   * tells the page that there is canvas either side of the main screen —
   * and where the bezels fall, so a widget cannot be dropped into the dead
   * space a staggered arrangement leaves in the desktop rectangle.
   */
  getScreens: () => ipcRenderer.invoke('ingame:screensGet'),

  /** Desktop changed shape (monitor plugged in, resolution changed). */
  onScreens: (callback) => {
    ipcRenderer.on('ingame:screens', (_evt, screens) => callback(screens));
  },

  /**
   * Whether widgets snap to one another while being laid out (Settings →
   * Display → Magnetic window docking). A layout-editor preference, so it rides
   * this bridge rather than the appearance channel the OBS sources poll.
   */
  getDocking: () => ipcRenderer.invoke('ingame:dockGet'),

  /** The docking switch moved while this layer was open. */
  onDocking: (callback) => {
    ipcRenderer.on('ingame:dock', (_evt, on) => callback(!!on));
  },

  /** Leave edit mode (the page's "Done" button); re-locks the window. */
  editDone: () => ipcRenderer.invoke('ingame:editDone'),

  /** Reset every widget to its default position. */
  layoutReset: () => ipcRenderer.invoke('ingame:layoutReset'),

  /** Edit-mode toggled from the control panel. */
  onEdit: (callback) => {
    ipcRenderer.on('ingame:edit', (_evt, editing) => callback(!!editing));
  },

  /** Interact-mode toggled (whole layer clickable) from the hotkey/main. */
  onInteract: (callback) => {
    ipcRenderer.on('ingame:interact', (_evt, on) => callback(!!on));
  },

  /** Leave interact mode from the page banner; re-locks the window. */
  interactStop: () => ipcRenderer.invoke('ingame:interactStop'),

  /**
   * The "Edit overlays" bar at the top edge (main.js syncEdgeBar):
   * `{ shown, hotkey }` whenever main slides it down or puts it away.
   */
  onEdgeBar: (callback) => {
    ipcRenderer.on('ingame:edgebar', (_evt, state) => callback(state || {}));
  },

  /** The pointer arrived on (true) or left (false) the bar — main lets it click. */
  edgeBarHover: (on) => ipcRenderer.send('ingame:edgebarHover', !!on),

  /** The bar's "Edit overlays" button. */
  edgeBarEdit: () => ipcRenderer.invoke('ingame:edgebarEdit'),

  /** Layout was reset from the control panel. */
  onLayoutReset: (callback) => {
    ipcRenderer.on('ingame:layout-reset', () => callback());
  },

  /**
   * One widget was sent back to the middle of the main screen from its card in
   * the control panel: `{ id, entry }`, where `entry` is the placement main has
   * already saved (centred on a guessed size — main cannot measure the widget).
   */
  onLayoutCentre: (callback) => {
    ipcRenderer.on('ingame:layout-centre', (_evt, msg) => callback(msg));
  },

  /**
   * Transient feedback for a bound button: `{ kind: 'ok'|'error', text }`.
   * Pushed by main when an action fails (or confirms something invisible,
   * like a pit request), so the result lands on the layer the driver is
   * actually looking at rather than in a console nobody has open.
   *
   * Race reminders ride this too. They belong on THIS bridge rather than the
   * telemetry socket for two reasons: every message on that socket is treated
   * as a telemetry frame (latest-wins, coalesced to a rAF), so a notice sent
   * down it would be mistaken for one and dropped by the next frame; and that
   * socket also feeds the OBS browser sources, where "your race starts in 5
   * minutes" is the streamer's business and not the audience's.
   */
  onNotice: (callback) => {
    ipcRenderer.on('ingame:notice', (_evt, notice) => callback(notice));
  },

  /**
   * Widget-background opacity pushed from the control panel's slider:
   * `{ panelOpacity: 0..100 }`. Consumed by overlay/js/appearance.js, which
   * uses this instead of polling the server precisely because this layer
   * repaints over the running sim.
   */
  onAppearance: (callback) => {
    ipcRenderer.on('ingame:appearance', (_evt, appearance) => callback(appearance));
  },

  /**
   * The training window was shown or hidden (auto show/hide, edit mode).
   * Sent only to the training window (electron/trainingLayer.js); the race
   * page never hears it. Needed because with background throttling off the
   * page's own `document.hidden` stays false after `win.hide()`, and the
   * training widgets' paint loops would run on in a hidden window.
   */
  onTrainingShown: (callback) => {
    ipcRenderer.on('training:shown', (_evt, shown) => callback(!!shown));
  },
});
