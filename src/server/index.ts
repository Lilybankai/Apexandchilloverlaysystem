/**
 * @file src/server/index.ts
 * @module server/index
 *
 * Application entrypoint. Wires together the three pieces of the lightweight
 * overlay server:
 *
 * 1. A tiny **static HTTP server** that serves the `overlay/` browser assets
 *    (added to OBS as a Browser Source). No framework — just `http` + `fs`.
 * 2. The **WebSocket broadcast server** ({@link TelemetryWsServer}), attached to
 *    the same HTTP server so everything lives on one port.
 * 3. A fixed-rate **telemetry loop** that polls the active
 *    {@link TelemetryProvider} and broadcasts each {@link TelemetryFrame}.
 *
 * The whole process is a single small Node server — the deliberate "no Electron"
 * choice that keeps the tool light on a streaming PC.
 */

import { createServer, get as httpGet, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { extname, normalize, resolve, sep } from 'node:path';
import { frameIntervalMs, loadConfig, type ServerConfig } from './config';
import { TelemetryWsServer } from './wsServer';
import { ChatHub, type ChatConfig } from './chatHub';
import { ChatWsServer } from './chatWsServer';
import { StreamBot, insertYouTubeChatMessage, type StreamBotConfig } from './streamBot';
import type { TelemetryProvider } from '../telemetry/provider';
import { SimulatorProvider } from '../telemetry/simulatorProvider';
import { RF2Provider } from '../telemetry/rf2Provider';
import { IRacingProvider, IracingDemoProvider } from '../telemetry/iracing/iracingProvider';
import { R3eProvider } from '../telemetry/r3e/r3eProvider';
import { R3eDemoProvider } from '../telemetry/r3e/r3eDemo';
import { LmuRestProvider, type LapAtLine } from '../telemetry/lmuRestProvider';
import { MfdController } from '../telemetry/mfdControl';
import { clearRejectedTrackMaps, getPublishedTrackMap } from '../telemetry/trackMap';
import { getPublishedGhost, ghostJson, type GhostLap } from '../telemetry/ghostLap';
import { makeGhostReference, type GhostReference } from '../telemetry/ghostReference';
import { httpAllowed, upgradeAllowed } from './localOnly';
import { handleMfdCommand } from './mfdRoutes';
import { configureMfdScreens, normalizeMfdScreens, type MfdScreensConfig } from './mfdScreens';
import { handleIrPitCommand, stampIrPit } from './irPitControl';
import { setIrPitPanelMode, stampIrPitCursor } from './irPitCursor';
// The iRacing pit-commands switch (default OFF), set by the desktop app.
export { setIracingPitCommands } from './irPitControl';
// The "Every tyre on its own row" switch for the pit-menu cursor (default off).
export { setIrPitPerTyreRows } from './irPitCursor';
import { handleSetupCommand } from './setupRoutes';
import { SetupController } from '../telemetry/setupControl';
import { setAidRows, setRaceControlRows } from './pitCursor';
import { buildAidRows, noteLiveAids } from './aidRows';
import { buildRaceControlRows, noteLivePitPhase } from './raceControlRows';
import { KeySender } from './keySender';
import { ensureSharedMemoryPluginOnStartup } from './pluginInstaller';
import { primeSteamRoots } from './lmuKeybinds';
import { TeammateRelayGate, type RelayStatus, type TeammateRelay } from '../telemetry/teammateRelay';
import { LiveRaceLog } from '../telemetry/raceLogRecorder';
import type { LiveCoachOverlay } from '../telemetry/liveCoachContract';
import type { TelemetryFrame } from '../telemetry/types';

/** Maps file extensions to Content-Type headers for the static server. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

/**
 * Selects the telemetry provider to run.
 *
 * `forceSimulator` (demo mode) always wins and returns the {@link SimulatorProvider}.
 * Otherwise the configured `provider` is honoured:
 * - `lmu` (default) — {@link LmuRestProvider}, reading Le Mans Ultimate's REST API
 *   and falling back to the simulator when the game/API is not up.
 * - `rf2` — {@link RF2Provider}, reading rF2/LMU shared memory (physics for the
 *   locally-driven car), also falling back to the simulator.
 * - `iracing` — {@link IRacingProvider}, reading iRacing's SDK shared memory,
 *   also falling back to the simulator.
 * - `r3e` — {@link R3eProvider}, reading RaceRoom's `$R3E` shared memory,
 *   falling back to the RaceRoom-dressed demo (r3eDemo.ts).
 * - `simulator` — always synthetic demo data.
 *
 * Every provider degrades to the simulator internally, so the server always has
 * a working source and never crashes on a missing sim.
 *
 * @param config - Runtime configuration.
 * @returns The provider the telemetry loop will poll.
 */
export function selectProvider(config: ServerConfig): TelemetryProvider {
  if (config.forceSimulator || config.provider === 'simulator') {
    if (config.demoSim === 'iracing') return new IracingDemoProvider();
    if (config.demoSim === 'r3e') return new R3eDemoProvider();
    return new SimulatorProvider();
  }
  if (config.provider === 'rf2') return new RF2Provider(config);
  if (config.provider === 'iracing') return new IRacingProvider(config);
  if (config.provider === 'r3e') return new R3eProvider(config);
  return new LmuRestProvider(config);
}

/**
 * Whether this provider runs Le Mans Ultimate (or rF2) — the only sims the
 * LMU side jobs are for: the Steam-registry/keybind priming and the
 * shared-memory plugin install. iRacing and RaceRoom publish their own shared
 * memory and have no LMU install to touch. `simulator` keeps the legacy
 * behaviour (a stored simulator provider has always meant LMU's demo).
 */
export function usesLmuSideJobs(provider: ServerConfig['provider']): boolean {
  return provider === 'lmu' || provider === 'rf2' || provider === 'simulator';
}

/* -------------------------------------------------------------------------- */
/*  Appearance — operator look-and-feel, live-tunable                         */
/* -------------------------------------------------------------------------- */

/** The overlay appearance settings served at {@link APPEARANCE_PATH}. */
export interface Appearance {
  /** Widget panel-background opacity, 0..100 (see `ServerConfig.panelOpacity`). */
  panelOpacity: number;
  /**
   * Global multiplier on the overlay's type scale, 75..200 (percent). Moves every
   * font size together so the glance hierarchy keeps its proportions while the
   * operator tunes overall legibility for their screen and seating distance.
   */
  textScale: number;
  /** Whether a critical value blooms cyan when it changes. */
  changeGlow: boolean;
  /**
   * Whether the MFD Control widget fades itself out after a few seconds of the
   * driver not touching it, coming back the moment the pit-menu cursor moves
   * (the bound ▲ ▼ + − buttons) or the pointer arrives. On this channel because
   * it is operator look-and-feel that every source showing the widget — OBS
   * tab, browser, in-game layer — must agree on, exactly like `changeGlow`.
   */
  mfdAutoFade: boolean;
  /**
   * The MFD's Screens style: which pages, in what order, which is home and how
   * long before it returns there (see server/mfdScreens). Only the SERVER needs
   * it — the page itself rides the cursor poll every surface already makes,
   * so OBS and the in-game layer cannot disagree — but it arrives on this
   * channel because that is the one the app already pushes live. Optional so an
   * older app's payload leaves it alone. Whether the Screens style is ON is
   * `widgetModes.mfd === 'screens'`, like every other widget design.
   */
  mfdScreens?: MfdScreensConfig;
  /**
   * The Classic speedo design's own options. `centre` is what sits above the
   * needle's hub: the printed `×1000 r/min` legend, a live delta (green when
   * gaining, red when losing), or nothing. `info` is what the rev counter's
   * readouts show — laps left + tyre temps, or % left + tyre life — flipped by
   * the bindable `dash.infoToggle`. Optional so an older app's payload leaves
   * it alone.
   */
  speedoClassic?: SpeedoClassicOptions;
  /**
   * Whether OBS Browser Sources hide themselves while the driver is not at the
   * wheel — the OBS side of the in-game layer's auto show/hide. Only the polled
   * route reads it (overlay/js/appearance.js): the in-game window is hidden by
   * the app itself. The app sends `false` in deliberate demo mode, which has no
   * session to key off. Optional so an older app's payload leaves it alone.
   */
  obsAutoHide?: boolean;
  /**
   * Radar car-icon size, 30..150 (percent) — really the radar's ZOOM, since the
   * icons are drawn at the cars' real footprint and 100% is the classic 18 m
   * range (50% = 36 m, so half-size cars). On this channel rather than a URL
   * param because it is exactly the kind of look-and-feel the operator tunes
   * once from the control panel and expects every live source to follow.
   */
  radarIconScale: number;
  /**
   * Whether the short synthesised audio cues sound at all (see
   * `overlay/js/audio.js`). On by default — a cue exists precisely for the
   * moments a driver's eyes are on the track and the visual is missed — but a
   * broadcast whose audio is already mixed wants one switch that silences the
   * lot.
   */
  audioCues: boolean;
  /** Master volume for those cues, 0..100 (percent). Zero is silence. */
  audioVolume: number;
  /**
   * Per-widget display mode, `{ [widgetId]: mode }` — e.g. `{ tyres: 'tread' }`
   * to show remaining tread instead of temperature.
   *
   * Rides the same channel as the opacity rather than getting one of its own:
   * both are operator look-and-feel that changes a handful of times a session,
   * and the delivery (URL override → in-game IPC push → 1 s poll for OBS) is
   * already solved. An unknown widget id or mode is simply ignored by the
   * overlay, so a stale value can never break a widget.
   */
  widgetModes: Record<string, string>;
  /**
   * Per-widget override of {@link panelOpacity}, `{ [widgetId]: 0..100 }`.
   *
   * A widget named here ignores the global background slider and uses this
   * value instead; one that is absent follows the global. The case is the whole
   * overlay faded for a clean stream with a single panel — fuel, the relative
   * table — kept solid, which is a per-widget decision because which panel that
   * is differs by driver and by session.
   *
   * Sparse on purpose: the map holds only deliberate exceptions, so the default
   * install ships `{}` and every widget keeps following one slider.
   */
  widgetOpacity: Record<string, number>;
  /**
   * Per-widget Text size, `{ widgetId: 75..200 }` — widgets that opt out of
   * `textScale`, the same sparse-exception shape as `widgetOpacity`.
   */
  widgetTextScale: Record<string, number>;
  /**
   * How much of the field the standings tower draws.
   *
   * `limit: 'all'` is the whole grid, exactly as the tower has always read.
   * `'custom'` composes the view from the leaders (`top`) plus a window around
   * the player (`ahead`/`behind`), each counted either within the player's own
   * class or across the field (`scope`). Those three numbers express both
   * "three in front, three behind" and "top ten of each class", so there is no
   * list of layout modes to invent and keep in step with a UI.
   *
   * `gap` is a separate axis: what the GAP column counts, cumulative to the
   * leader or the interval to the car in front. Any composition works with
   * either, so it is a field here rather than a mode multiplied into the rest.
   *
   * Rides the appearance channel with everything else here: it is operator
   * look-and-feel, changed a handful of times a session, and the delivery
   * (URL override -> in-game push -> 1 s poll for OBS) is already solved.
   */
  standings: StandingsView;
  /** The relative panel's view settings — see {@link RelativeView}. */
  relative: RelativeView;
  /**
   * The track map's view settings — see {@link TrackmapView}. Optional so an
   * older app's payload leaves it alone.
   */
  trackmap?: TrackmapView;
  /**
   * The Delta bar's view settings — see {@link DeltaView}. Optional so an
   * older app's payload leaves it alone.
   */
  delta?: DeltaView;
  /**
   * Unit for every speed readout: `'kph'` (the sim's own) or `'mph'`.
   *
   * App-wide rather than per widget. Three widgets show speed — both inputs
   * panels and motion — and a driver reading 168 on one and 104 on the other
   * would be right to think something was broken.
   */
  speedUnit: 'kph' | 'mph';
  /**
   * Unit for every temperature readout: `'c'` (the sim's own) or `'f'`.
   *
   * App-wide for the same reason as `speedUnit`: tyre temps appear on the tyres
   * widget, on three of the Speedo designs and on the weather panel, and a
   * driver reading 96 on one and 205 on the next would be right to think
   * something was broken.
   *
   * Printing only. The tyre widget's operating-window lamp and thermal ramp go
   * on judging in Celsius against the sim's own published optimum.
   */
  tempUnit: 'c' | 'f';
  /**
   * The partner skin in force (overlay/js/skin.js), or null for the Apex look.
   * Opaque here: the pages validate it themselves (it is the one appearance
   * value that becomes CSS) and the app validated it before sending. This side
   * only bounds its size and refuses an inline logo — the logo is served from
   * {@link SKIN_LOGO_PATH} so a 1 Hz poll does not re-send an image.
   */
  skin?: Record<string, unknown> | null;
}

/** @see Appearance.standings */
export interface StandingsView {
  limit: 'all' | 'custom';
  scope: 'class' | 'field';
  top: number;
  ahead: number;
  behind: number;
  /** What the GAP column counts: the class leader, or the car directly ahead. */
  gap: 'leader' | 'ahead';
  /**
   * What the fastest-lap banner reports: one lap per class (the default), or the
   * single fastest lap of the race. Only one car in a multiclass field can hold
   * the overall, and it is always in the quickest category.
   */
  fastest: 'class' | 'overall';
  /**
   * Which position the tower's header reports: the driver's place in the field
   * (`'overall'`, the default) or in their own class (`'class'` — "GT3 10/13").
   * In a multiclass race the overall number is the one nobody is racing for: a
   * GT3 running 35th of 38 can be leading its class, and the header saying 35
   * is the only line on the panel that disagrees with the tower under it.
   */
  pos: 'overall' | 'class';
  /**
   * How many decimal places the GAP/INT column reads: 3 (the sim's own truth,
   * and the default), 2 or 1. The column hands the width it saves back to the
   * driver names, which is the column with none to spare.
   */
  decimals: 1 | 2 | 3;
  /**
   * How the driver names are written: `'full'` ("Matt Haskins", the default),
   * `'surname'` ("M.Haskins") or `'forename'` ("Matt.H"). Which half of a name
   * identifies a driver is a fact about the grid, not about the software.
   */
  names: 'full' | 'surname' | 'forename';
  /** The optional last-5-lap AVG column: `'off'` (the default) or `'on'`. */
  avg: 'off' | 'on';
  /**
   * The outstanding-penalty badge on each row ("DT" / "SG" / "PEN"): `'on'`
   * (the default) or `'off'` for a plain timing tower.
   */
  pen: 'on' | 'off';
  /** iRacing only: the IR (iRating) column. Drawn only when rows carry `iRating`. */
  ir: 'on' | 'off';
  /** iRacing only: the IR± projected-change column (race sessions only). */
  irdelta: 'on' | 'off';
  /** iRacing only: the licence chip after the class dot. */
  lic: 'on' | 'off';
  /** iRacing only: the nationality chip ("GBR") before the name. Off by default. */
  flag: 'on' | 'off';
  /*
   * Per-element switches (2026-12): every part of a row can be turned off, so
   * an operator who only wants "name and VE" gets a tower that is exactly that
   * — and the width the columns gave up goes to the names. All on by default
   * (the tower as it always was). Distinct names from `pos` / `gap` above,
   * which already mean something else (the header's count, the gap's mode).
   */
  /** The POS column (position in class). */
  place: 'on' | 'off';
  /** The ± column (places gained / lost in class since the start). */
  gained: 'on' | 'off';
  /** The car number before the driver's name ("#7"). */
  num: 'on' | 'off';
  /** The class-colour square at the head of the driver cell. */
  classdot: 'on' | 'off';
  /** The manufacturer badge. */
  brand: 'on' | 'off';
  /** LMU only: the Driver Rating plaque and the driver's safety badge. */
  ratings: 'on' | 'off';
  /** The GAP / INT column (what it counts is {@link gap}). */
  gapcol: 'on' | 'off';
  /** The LAST lap column. */
  last: 'on' | 'off';
  /** The BEST lap column. */
  best: 'on' | 'off';
  /** LMU only: the VE (virtual energy) column. */
  ve: 'on' | 'off';
  /** The pit-lane flag column at the right edge. */
  pit: 'on' | 'off';
  /**
   * LMU only: the DMG column — each car's body damage % off the shared-memory
   * dent levels (telemetry/fieldDamage.ts). `'off'` by default, like AVG.
   */
  damage: 'off' | 'on';
  /**
   * iRacing only: the INC column — each driver's incident points, where
   * iRacing publishes them (in a live official session, our own car alone; see
   * telemetry/iracing/irStandingsExtras). `'off'` by default, like AVG.
   */
  incidents: 'off' | 'on';
}

/** @see Appearance.trackmap */
export interface TrackmapView {
  /**
   * The sector-line ticks across the road: `'off'`, `'practice'` (every
   * session that is not a race: practice, qualifying, warm-up, test day; the
   * default) or `'always'`. The start/finish line is not part of this; it is
   * always drawn.
   */
  sectors: 'off' | 'practice' | 'always';
}
const TRACKMAP_SECTORS = ['off', 'practice', 'always'] as const;

/** @see Appearance.delta */
export interface DeltaView {
  /** The purple / green / yellow sector strip under the bar; on by default. */
  sectors: 'on' | 'off';
}

/** @see Appearance.relative */
export interface RelativeView {
  /** The outstanding-penalty badge, as the tower's {@link StandingsView.pen}. */
  pen: 'on' | 'off';
  /** iRacing only: the iRating cell, as StandingsView.ir. */
  ir: 'on' | 'off';
  /** iRacing only: the licence chip, as StandingsView.lic. */
  lic: 'on' | 'off';
  /** iRacing only: the nationality chip, as StandingsView.flag. Off by default. */
  flag: 'on' | 'off';
  /** LMU only: the VE (virtual energy) cell — % and a thin bar, as the tower's. */
  ve: 'on' | 'off';
  /** The signed gap column. */
  gap: 'on' | 'off';
  /** The pit-lane flag column. */
  pit: 'on' | 'off';
  /**
   * How the panel makes room for the blue-flag banner: grow `'down'` (the
   * original), grow `'up'` (bottom edge stays put), or `'row'` — no growth,
   * the banner takes one row's place. Optional so an older app leaves it.
   */
  alert?: 'down' | 'up' | 'row';
  /** The car number before the driver's name. */
  num: 'on' | 'off';
}

/**
 * The on/off keys of each view, all of which default to `'on'` except the
 * tower's `avg`, `damage` and `incidents`, and both views' `flag`. One list, so {@link setAppearance} can carry every one of them
 * through — a key missing from its rebuild is a key every OBS source silently
 * ignores (the trap documented there, hit three times before this list).
 */
const STANDINGS_SWITCHES = [
  'avg', 'pen', 'ir', 'irdelta', 'lic', 'flag',
  'place', 'gained', 'num', 'classdot', 'brand', 'ratings',
  'gapcol', 'last', 'best', 've', 'pit', 'damage', 'incidents',
] as const;
const RELATIVE_SWITCHES = ['pen', 'ir', 'lic', 'flag', 've', 'gap', 'pit', 'num'] as const;

/**
 * The `keys` of `from` that are a legal `'on'` / `'off'`, each falling back to
 * `current`'s value — so a caller sending one switch changes that switch alone.
 */
function onOffFrom<K extends string>(
  from: Partial<Record<K, unknown>>,
  current: Record<K, 'on' | 'off'>,
  keys: readonly K[],
): Record<K, 'on' | 'off'> {
  const out = {} as Record<K, 'on' | 'off'>;
  for (const k of keys) {
    const val: unknown = from[k];
    out[k] = val === 'on' ? 'on' : val === 'off' ? 'off' : current[k];
  }
  return out;
}

/** The Classic speedo design's options — see {@link Appearance.speedoClassic}. */
export interface SpeedoClassicOptions {
  centre: 'rpm' | 'delta' | 'off';
  /** 'laps' = laps left + tyre temps (default); 'pct' = % left + tyre life. */
  info: 'laps' | 'pct';
}
const SPEEDO_CLASSIC_CENTRES = ['rpm', 'delta', 'off'] as const;
const SPEEDO_CLASSIC_INFOS = ['laps', 'pct'] as const;

/** URL the overlays read their appearance from. */
const APPEARANCE_PATH = '/appearance.json';

/**
 * Live appearance state. Deliberately module-level and mutable: the desktop app
 * runs this server **in-process**, so it can retune the look through
 * {@link setAppearance} while a session is live. Baking the value into the
 * `ServerConfig` alone would mean restarting the server — and dropping every
 * connected overlay — each time the operator nudged the slider.
 */
const appearance: Appearance = {
  panelOpacity: 100,
  textScale: 100,
  changeGlow: true,
  mfdAutoFade: false,
  mfdScreens: normalizeMfdScreens(undefined),
  speedoClassic: { centre: 'rpm', info: 'laps' },
  obsAutoHide: false,
  radarIconScale: 50,
  audioCues: true,
  audioVolume: 60,
  widgetModes: {},
  widgetOpacity: {},
  widgetTextScale: {},
  standings: {
    limit: 'all',
    scope: 'class',
    top: 0,
    ahead: 3,
    behind: 3,
    gap: 'leader',
    fastest: 'class',
    pos: 'overall',
    decimals: 3,
    names: 'full',
    avg: 'off',
    pen: 'on',
    ir: 'on',
    irdelta: 'on',
    lic: 'on',
    flag: 'off',
    place: 'on',
    gained: 'on',
    num: 'on',
    classdot: 'on',
    brand: 'on',
    ratings: 'on',
    gapcol: 'on',
    last: 'on',
    best: 'on',
    ve: 'on',
    pit: 'on',
    damage: 'off',
    incidents: 'off',
  },
  relative: { pen: 'on', ir: 'on', lic: 'on', flag: 'off', ve: 'on', gap: 'on', pit: 'on', num: 'on', alert: 'down' },
  trackmap: { sectors: 'practice' },
  delta: { sectors: 'on' },
  speedUnit: 'kph',
  tempUnit: 'c',
  skin: null,
};

/** Current appearance (a deep-enough copy — callers must not mutate the state). */
export function getAppearance(): Appearance {
  return {
    ...appearance,
    widgetModes: { ...appearance.widgetModes },
    widgetOpacity: { ...appearance.widgetOpacity },
    widgetTextScale: { ...appearance.widgetTextScale },
    standings: { ...appearance.standings },
    relative: { ...appearance.relative },
    ...(appearance.trackmap ? { trackmap: { ...appearance.trackmap } } : {}),
    ...(appearance.delta ? { delta: { ...appearance.delta } } : {}),
    ...(appearance.speedoClassic ? { speedoClassic: { ...appearance.speedoClassic } } : {}),
    ...(appearance.mfdScreens
      ? { mfdScreens: { ...appearance.mfdScreens, screens: [...appearance.mfdScreens.screens] } }
      : {}),
  };
}

/**
 * Updates the appearance served to the overlays, effective immediately (they
 * re-read it within a second, or are pushed to directly by the app). Values are
 * clamped and filtered, so a bad caller cannot put nonsense on the wire.
 */
export function setAppearance(next: Partial<Appearance>): Appearance {
  if (typeof next?.panelOpacity === 'number' && Number.isFinite(next.panelOpacity)) {
    appearance.panelOpacity = Math.min(100, Math.max(0, Math.round(next.panelOpacity)));
  }
  if (typeof next?.textScale === 'number' && Number.isFinite(next.textScale)) {
    appearance.textScale = Math.min(200, Math.max(75, Math.round(next.textScale)));
  }
  if (typeof next?.changeGlow === 'boolean') {
    appearance.changeGlow = next.changeGlow;
  }
  if (typeof next?.mfdAutoFade === 'boolean') {
    appearance.mfdAutoFade = next.mfdAutoFade;
  }
  // Named here because this function drops every key it does not name — an
  // unlisted mfdScreens would reach the in-game layer (pushed directly) and
  // never the server, whose state machine is the only reader that matters.
  if (next?.mfdScreens && typeof next.mfdScreens === 'object') {
    appearance.mfdScreens = configureMfdScreens(next.mfdScreens);
  }
  // Named for the same reason: OBS reads it only from here.
  // Each key on its own, so an older payload naming only `centre` keeps the info mode.
  if (next?.speedoClassic && typeof next.speedoClassic === 'object') {
    const { centre: c, info: i } = next.speedoClassic as { centre?: unknown; info?: unknown };
    const cur = appearance.speedoClassic ?? { centre: 'rpm', info: 'laps' };
    appearance.speedoClassic = {
      centre: (SPEEDO_CLASSIC_CENTRES as readonly unknown[]).includes(c) ? (c as SpeedoClassicOptions['centre']) : cur.centre,
      info: (SPEEDO_CLASSIC_INFOS as readonly unknown[]).includes(i) ? (i as SpeedoClassicOptions['info']) : cur.info,
    };
  }
  if (typeof next?.obsAutoHide === 'boolean') {
    appearance.obsAutoHide = next.obsAutoHide;
  }
  if (typeof next?.radarIconScale === 'number' && Number.isFinite(next.radarIconScale)) {
    appearance.radarIconScale = Math.min(150, Math.max(30, Math.round(next.radarIconScale)));
  }
  if (typeof next?.audioCues === 'boolean') {
    appearance.audioCues = next.audioCues;
  }
  if (typeof next?.audioVolume === 'number' && Number.isFinite(next.audioVolume)) {
    appearance.audioVolume = Math.min(100, Math.max(0, Math.round(next.audioVolume)));
  }
  // Replaced wholesale rather than merged, for the same reason widgetOpacity
  // below is: the app sends the COMPLETE map every time, and "back to the
  // default design" is expressed by the widget's key being ABSENT — the card's
  // dropdown sends null for the first option and main.js deletes the entry.
  // Merged key by key, a removal could never reach the wire: the speedo pinned
  // to a GT3 plate stayed pinned in /appearance.json for the rest of the
  // session, so every OBS Browser Source refused to go back to the Apex
  // cluster while the in-game layer — which is pushed the map directly and
  // never passed through here — switched back fine. Switching BETWEEN
  // alternates always worked, which is what made it look like one bad design.
  if (next?.widgetModes && typeof next.widgetModes === 'object') {
    const clean: Record<string, string> = {};
    for (const [widget, mode] of Object.entries(next.widgetModes)) {
      // Ids/modes are short slugs; anything else is a caller bug, not data.
      if (/^[a-z][a-z0-9]{0,23}$/i.test(widget) && /^[a-z][a-z0-9]{0,23}$/i.test(String(mode))) {
        clean[widget] = String(mode);
      }
    }
    appearance.widgetModes = clean;
    // The iRacing pit cursor reveals a hidden panel on the first press, so it
    // has to know whether the panel is in its "always shown" mode.
    setIrPitPanelMode(clean.irpit);
  }
  // Replaced wholesale rather than merged: this map's meaning is "the complete
  // set of widgets that opt out of the global slider", so a widget handed back
  // to the global has to be able to LEAVE it — a merge could only ever add.
  if (next?.widgetOpacity && typeof next.widgetOpacity === 'object') {
    const clean: Record<string, number> = {};
    for (const [widget, value] of Object.entries(next.widgetOpacity)) {
      if (!/^[a-z][a-z0-9]{0,23}$/i.test(widget)) continue;
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      clean[widget] = Math.min(100, Math.max(0, Math.round(n)));
    }
    appearance.widgetOpacity = clean;
  }
  // Replaced wholesale for the same reason: a widget handed back to the global
  // Text size has to be able to leave the map.
  if (next?.widgetTextScale && typeof next.widgetTextScale === 'object') {
    const clean: Record<string, number> = {};
    for (const [widget, value] of Object.entries(next.widgetTextScale)) {
      if (!/^[a-z][a-z0-9]{0,23}$/i.test(widget)) continue;
      const n = Number(value);
      if (!Number.isFinite(n)) continue;
      clean[widget] = Math.min(200, Math.max(75, Math.round(n)));
    }
    appearance.widgetTextScale = clean;
  }
  // Merged field by field, so a caller sending one number does not silently
  // reset the other four to whatever its own defaults happen to be.
  if (next?.speedUnit === 'kph' || next?.speedUnit === 'mph') {
    appearance.speedUnit = next.speedUnit;
  }
  if (next?.tempUnit === 'c' || next?.tempUnit === 'f') {
    appearance.tempUnit = next.tempUnit;
  }
  if (next?.standings && typeof next.standings === 'object') {
    const v = next.standings as Partial<StandingsView>;
    const count = (n: unknown, fallback: number): number => {
      const x = Number(n);
      return Number.isFinite(x) ? Math.min(30, Math.max(0, Math.round(x))) : fallback;
    };
    appearance.standings = {
      limit: v.limit === 'custom' || v.limit === 'all' ? v.limit : appearance.standings.limit,
      scope: v.scope === 'field' || v.scope === 'class' ? v.scope : appearance.standings.scope,
      top: count(v.top, appearance.standings.top),
      ahead: count(v.ahead, appearance.standings.ahead),
      behind: count(v.behind, appearance.standings.behind),
      gap: v.gap === 'ahead' || v.gap === 'leader' ? v.gap : appearance.standings.gap,
      fastest:
        v.fastest === 'class' || v.fastest === 'overall'
          ? v.fastest
          : appearance.standings.fastest,
      pos: v.pos === 'class' || v.pos === 'overall' ? v.pos : appearance.standings.pos,
      // These two were missing from this list while the app has been sending
      // both since they were added, and because the object is rebuilt field by
      // field rather than merged, "missing from the list" meant "deleted on the
      // way through". The in-game layer is pushed the payload directly and so
      // honoured them; every OBS Browser Source reads THIS, so a source drew
      // full names at three decimals whatever the operator picked — and the two
      // surfaces disagreeing is worse than either being wrong.
      decimals:
        v.decimals === 1 || v.decimals === 2 || v.decimals === 3
          ? v.decimals
          : appearance.standings.decimals,
      names:
        v.names === 'full' || v.names === 'surname' || v.names === 'forename'
          ? v.names
          : appearance.standings.names,
      // The same trap again, for the AVG column (sent by the app since it was
      // added, dropped here until now) and the penalty badge — and so every
      // on/off switch now goes through ONE list (STANDINGS_SWITCHES) below.
      ...onOffFrom(v, appearance.standings, STANDINGS_SWITCHES),
    };
  }
  if (next?.relative && typeof next.relative === 'object') {
    const r = next.relative as Partial<RelativeView>;
    const alert =
      r.alert === 'down' || r.alert === 'up' || r.alert === 'row' ? r.alert : appearance.relative.alert || 'down';
    appearance.relative = { ...onOffFrom(r, appearance.relative, RELATIVE_SWITCHES), alert };
  }
  // Named for the reason every key above is: OBS reads it only from here.
  if (next?.trackmap && typeof next.trackmap === 'object') {
    const s = (next.trackmap as { sectors?: unknown }).sectors;
    appearance.trackmap = {
      sectors: (TRACKMAP_SECTORS as readonly unknown[]).includes(s)
        ? (s as TrackmapView['sectors'])
        : appearance.trackmap?.sectors ?? 'practice',
    };
  }
  if (next?.delta && typeof next.delta === 'object') {
    const s = (next.delta as { sectors?: unknown }).sectors;
    appearance.delta = {
      sectors: s === 'on' || s === 'off' ? s : appearance.delta?.sectors ?? 'on',
    };
  }
  // The same trap as every key above: a key not copied here is a key every OBS
  // source ignores. Absent = unchanged; null (or anything unusable) = Apex.
  if (next && Object.prototype.hasOwnProperty.call(next, 'skin')) {
    appearance.skin = boundedSkin(next.skin);
  }
  return getAppearance();
}

/** Biggest skin (as JSON) the appearance channel will carry — colours, not images. */
const SKIN_MAX_JSON = 8192;

/** A skin small enough to poll every second, with no inline image; else null. */
function boundedSkin(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const skin = { ...(raw as Record<string, unknown>) };
  const logo = skin.logo as Record<string, unknown> | null | undefined;
  if (logo && typeof logo === 'object' && 'data' in logo) delete skin.logo;
  try {
    return JSON.stringify(skin).length <= SKIN_MAX_JSON ? skin : null;
  } catch {
    return null;
  }
}

/* ------------------------------ skin logo -------------------------------- */

/** Where the overlays fetch the partner skin's logo from. */
const SKIN_LOGO_PATH = '/skin/logo';
/** Same cap and shape as overlay/js/skin.js MAX_LOGO_CHARS / LOGO_DATA_RE. */
const SKIN_LOGO_MAX_CHARS = 200000;
const SKIN_LOGO_RE = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

let skinLogo: { type: string; bytes: Buffer } | null = null;

/**
 * Sets (or clears, with null) the partner skin's logo and returns the URL the
 * overlays should use for it — `/skin/logo?v=<hash>`, the hash so a changed
 * logo is a new URL rather than a cached old picture — or '' for none. Held in
 * memory, like the appearance itself: the app hands it over at every start.
 */
export function setSkinLogo(dataUrl: string | null): string {
  if (typeof dataUrl !== 'string' || dataUrl.length > SKIN_LOGO_MAX_CHARS) {
    skinLogo = null;
    return '';
  }
  const m = SKIN_LOGO_RE.exec(dataUrl);
  if (!m) {
    skinLogo = null;
    return '';
  }
  const bytes = Buffer.from(m[2] ?? '', 'base64');
  if (!bytes.length) {
    skinLogo = null;
    return '';
  }
  skinLogo = { type: `image/${m[1]}`, bytes };
  return `${SKIN_LOGO_PATH}?v=${createHash('sha1').update(bytes).digest('hex').slice(0, 12)}`;
}

/** Serves the skin logo, or 404 when there is none. */
function serveSkinLogo(res: ServerResponse): void {
  if (!skinLogo) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': skinLogo.type,
    'Content-Length': skinLogo.bytes.length,
    // The URL carries a content hash, so a cached copy is never a stale one.
    'Cache-Control': 'max-age=86400',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(skinLogo.bytes);
}

// There was a live TELEMETRY TUNING channel here, alongside the appearance one:
// same retune-in-process contract, but for what the server COMPUTES rather than
// how it looks. Its only setting was the track-limits threshold — the margin the
// geometric excursion detector used — and that detector has been retired in
// favour of the sim's own charges (telemetry/lmuTraceLimits.ts), so the channel
// went with it. Worth re-creating in this shape if a second such knob ever
// appears; it should not go on `Appearance`, which is served to every browser and
// would put a server-side knob on the wire that no overlay can act on.

/* -------------------------------------------------------------------------- */
/*  Live chat — YouTube + Twitch, merged and served on /chat                  */
/* -------------------------------------------------------------------------- */

/**
 * The live-chat hub, module-level for the same reason the appearance state is:
 * the desktop app runs this server in-process and links/unlinks accounts while a
 * session is live, so it must be able to retune the chat sources through
 * {@link setChatConfig} without restarting the server and dropping every overlay.
 * Null until {@link start} builds it (so the module can be imported by tests
 * that never boot the server).
 */
let chatHub: ChatHub | null = null;

/**
 * Point the chat feed at (or away from) a Twitch channel and/or a YouTube live
 * chat, effective immediately. The desktop app calls this after the operator
 * links an account or edits their channel; a standalone server seeds it once
 * from config at boot. Safe to call before {@link start} — the value is held and
 * applied when the hub is created.
 */
export function setChatConfig(next: ChatConfig): ChatConfig {
  pendingChatConfig = { ...pendingChatConfig, ...next };
  if (chatHub) chatHub.setConfig(pendingChatConfig);
  return { ...pendingChatConfig };
}

/** The chat config currently in force. */
export function getChatConfig(): ChatConfig {
  return chatHub ? chatHub.getConfig() : { ...pendingChatConfig };
}

/** Config staged before the hub exists (or the running hub's, mirrored here). */
let pendingChatConfig: ChatConfig = {};

/** Handler run when YouTube reports its token expired — set by the desktop app. */
let chatAuthErrorHandler: (() => void) | null = null;

/**
 * Register a callback for "the YouTube access token expired". The desktop app
 * uses it to mint a fresh token and hand it back via {@link setChatConfig},
 * which is the whole reason polling stops on a 401 rather than spinning on a
 * dead credential. Wired straight through to the hub when it exists.
 */
export function setChatYouTubeAuthErrorHandler(cb: (() => void) | null): void {
  chatAuthErrorHandler = cb;
  if (chatHub) chatHub.onYouTubeAuthError = () => chatAuthErrorHandler?.();
}

/** Handler run when the YouTube live chat ends — set by the desktop app. */
let chatEndedHandler: (() => void) | null = null;

/**
 * Register a callback for "the YouTube live chat has ended". The desktop app
 * uses it to go looking for the next broadcast — which is what replaced the
 * once-a-minute rediscovery poll that ran all day whether or not anything was
 * on air. Wired straight through to the hub when it exists.
 */
export function setChatYouTubeChatEndedHandler(cb: (() => void) | null): void {
  chatEndedHandler = cb;
  if (chatHub) chatHub.onYouTubeChatEnded = () => chatEndedHandler?.();
}

/** Handler run when Twitch rejects the login token — set by the desktop app. */
let chatTwitchAuthErrorHandler: (() => void) | null = null;

/**
 * Register a callback for "Twitch rejected the login token". Mirrors the
 * YouTube handler: the desktop app refreshes the token and hands a fresh one
 * back via {@link setChatConfig}, rather than the IRC client reconnecting
 * forever with a dead credential.
 */
export function setChatTwitchAuthErrorHandler(cb: (() => void) | null): void {
  chatTwitchAuthErrorHandler = cb;
  if (chatHub) chatHub.onTwitchAuthError = () => chatTwitchAuthErrorHandler?.();
}

/* -------------------------------------------------------------------------- */
/*  Overlay page loads — "is this widget actually on a stream?"                */
/* -------------------------------------------------------------------------- */

/** Which overlay page a request was for, and which widgets it carries. */
export interface OverlayLoad {
  /**
   * `combined` — the all-in-one page at `/`, which renders every ENABLED
   *              widget, so the server cannot name them: the desktop app
   *              resolves this against its own settings.
   * `widget`   — `/widget.html?w=<id>`, one widget, named in `widgets`.
   * `ingame`   — `/ingame.html?widgets=a,b,c`. This is OUR OWN window, not an
   *              OBS source, and the desktop app counts it as time on screen
   *              rather than as a browser-source load.
   * `training` — `/training.html?widgets=a,b`. The training layer: our own
   *              window too, counted the same way as `ingame`.
   */
  page: 'combined' | 'widget' | 'ingame' | 'training';
  /** Widget ids the URL names. Empty for `combined`. */
  widgets: string[];
}

/** Handler run when an overlay page is fetched — set by the desktop app. */
let overlayLoadHandler: ((load: OverlayLoad) => void) | null = null;

/**
 * Register a callback for "something loaded an overlay page".
 *
 * This is the only honest measure of whether a widget is USED rather than
 * merely switched on: a fresh install enables all twenty, and the ones that
 * matter are the ones an OBS browser source actually fetches. It lives here
 * because the HTTP server is the only thing that sees those fetches, and it
 * reports rather than counts because the server has no idea who is signed in.
 *
 * Deliberately fire-and-forget and wrapped at the call site: a counter must
 * never be able to fail a request for an overlay that is about to go live.
 */
export function setOverlayLoadHandler(cb: ((load: OverlayLoad) => void) | null): void {
  overlayLoadHandler = cb;
}

/**
 * Classify one request URL as an overlay page load, or `null` if it is an
 * asset, an API call or anything else.
 *
 * Exported for scripts/test-usage.js — the parsing is the part with the edge
 * cases (a missing query, an unknown widget name, a path with a query glued to
 * it), and it is far easier to prove against a table of URLs than through a
 * live server.
 */
export function classifyOverlayLoad(rawUrl: string): OverlayLoad | null {
  let url: URL;
  try {
    url = new URL(rawUrl || '/', 'http://localhost');
  } catch {
    return null;
  }
  // The control panel's own looks at a widget — the Overlays gallery's live
  // preview and its thumbnail captures (electron/overlay-gallery.js) — tag
  // themselves `?preview=1`. Opening the panel is not using an overlay, and
  // counting it would credit every widget the driver merely browsed past.
  if (url.searchParams.get('preview') === '1') return null;
  const p = url.pathname;
  if (p === '/' || p === '/index.html') return { page: 'combined', widgets: [] };
  if (p === '/ingame.html') {
    return { page: 'ingame', widgets: splitWidgetList(url.searchParams.get('widgets')) };
  }
  if (p === '/training.html') {
    return { page: 'training', widgets: splitWidgetList(url.searchParams.get('widgets')) };
  }
  if (p === '/widget.html') {
    const w = (url.searchParams.get('w') || '').trim().toLowerCase();
    // A `?w=` that names nothing renders the page's own "valid names" help,
    // which is not a widget being used.
    return w ? { page: 'widget', widgets: [w] } : null;
  }
  return null;
}

/** `a,b,,c` → `['a','b','c']`, lower-cased and bounded. */
function splitWidgetList(value: string | null): string[] {
  return (value || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 64);
}

/* -------------------------------------------------------------------------- */
/*  Stream bot — commands / timers / alerts / goals on the merged chat feed    */
/* -------------------------------------------------------------------------- */

/** The bot, module-level for the same retune-in-process reason as the hub. */
let streamBot: StreamBot | null = null;

/** Config staged before the bot exists (the desktop app pushes early). */
let pendingStreamBotConfig: StreamBotConfig | null = null;

/** Callbacks into the desktop app (quota ledger + goal persistence). */
let streamBotHandlers: {
  onQuotaUsed?: (messages: number) => void;
  onGoalChanged?: (goalId: string, current: number) => void;
} = {};

/**
 * Push the bot's whole working config (commands, timers, alerts, goals, budget
 * numbers). The desktop app owns persistence and recomputes this on any change;
 * safe to call before {@link start}.
 */
export function setStreamBotConfig(cfg: StreamBotConfig): void {
  pendingStreamBotConfig = cfg;
  if (streamBot) streamBot.setConfig(cfg);
}

/** Register the app-side persistence callbacks the bot reports through. */
export function setStreamBotHandlers(handlers: {
  onQuotaUsed?: (messages: number) => void;
  onGoalChanged?: (goalId: string, current: number) => void;
}): void {
  streamBotHandlers = handlers || {};
}

/**
 * The team relay's newest rows, pushed by the desktop app while this PC is
 * watching a car it is not driving. The frame loop splices the matching
 * teammate's tyres, damage and fuel into what the overlays receive — see
 * telemetry/teammateRelay.ts. `null` switches it off. Safe before {@link start}.
 */
let teammateRelay: TeammateRelay | null = null;
/** The relay gate with memory (source lock + one-frame hold) — see teammateRelay.ts. */
const teammateRelayGate = new TeammateRelayGate();
export function setTeammateRelay(next: TeammateRelay | null): void {
  teammateRelay = next && Array.isArray(next.sources) ? next : null;
  if (!teammateRelay) teammateRelayGate.reset();
}
/** What the relay gate decided on the latest frame, for the Settings status line. */
export function getTeammateRelayStatus(): RelayStatus {
  return teammateRelayGate.status();
}

/**
 * Whether anything is showing Ghost HUD, set by the desktop app. While it is
 * false the provider chooses no ghost and never reads the lap store, so a
 * driver who has never turned the widget on pays nothing for it. Kept here so
 * it survives a server restart, and handed to each provider as it starts.
 * Safe before {@link start}.
 */
let ghostWanted = false;
/**
 * A provider that runs Ghost HUD and hands each lap over at the line — the
 * coaching hooks. LMU's, RaceRoom's and iRacing's (iracing/irLapTrace.ts: a
 * trace on every lap and a lap clock; the desktop app offers iRacing's on the
 * beta channel only, and no Ghost HUD there — iRacing has no live position).
 */
interface CoachingProvider {
  setGhostWanted(on: boolean): void;
  setGhostReference(ref: GhostReference | null): void;
  setLapCompleteListener(fn: ((lap: LapAtLine) => void) | null): void;
}
let ghostProvider: CoachingProvider | null = null;
export function setGhostWanted(on: boolean): void {
  ghostWanted = on === true;
  ghostProvider?.setGhostWanted(ghostWanted);
}

/**
 * A league board lap for Ghost HUD to chase instead of the driver's own best,
 * set by the desktop app's Training reference (`electron/trainingReference.js`),
 * which fetches and caches it. `trace` is the board lap's trace columns
 * (`lap_traces.data`); `meta` says which combo it was fetched for, its unique
 * id and its label — see `GhostReferenceMeta`. `null` goes back to the own
 * best. The provider uses it only while that exact combo is being driven.
 *
 * Kept here, like {@link setGhostWanted}, so it survives a server restart and
 * reaches each provider as it starts. Safe before {@link start}. Returns
 * whether the reference was accepted (`null` always is).
 */
let ghostReference: GhostReference | null = null;
export function setGhostReference(trace: unknown, meta?: unknown): boolean {
  const next = trace ? makeGhostReference(trace, meta) : null;
  ghostReference = next;
  ghostProvider?.setGhostReference(next);
  return !trace || next !== null;
}

/**
 * The live practice coach's card, set by the desktop app (`electron/live-coach.js`)
 * whenever what it shows changes: the corner being worked on, the laps counted,
 * the last lap's delta. Every outgoing frame carries it as `player.coach`
 * while it is set, and nothing at all once it is `null` — the Focus widget
 * hides on an absent field. Small (no traces, no history), and kept here,
 * like {@link setGhostWanted}, so it survives a server restart. Safe before
 * {@link start}.
 */
let liveCoach: LiveCoachOverlay | null = null;
export function setLiveCoach(overlay: LiveCoachOverlay | null): void {
  liveCoach = overlay && typeof overlay === 'object' ? overlay : null;
}

/**
 * Hear every lap of the driven car AT THE LINE, with its trace and its
 * verdict so far (`LapAtLine`), ~40 s before the lap log has it — the live
 * practice coach measures the lap from this. Called on the frame loop, so the
 * listener must only take the object and return. Kept here, like
 * {@link setGhostWanted}, so it survives a server restart. `null` stops it.
 */
let lapCompleteListener: ((lap: LapAtLine) => void) | null = null;
export function setLapCompleteListener(fn: ((lap: LapAtLine) => void) | null): void {
  lapCompleteListener = typeof fn === 'function' ? fn : null;
  ghostProvider?.setLapCompleteListener(lapCompleteListener);
}

/** Put the coach's card on a frame, or make sure the frame has none. Exported for the tests. */
export function stampLiveCoach(frame: TelemetryFrame): void {
  const p = frame.player;
  if (!p) return;
  if (liveCoach) p.coach = liveCoach;
  else if (p.coach !== undefined) delete p.coach;
}

/** Serves the current {@link Appearance} as JSON (never cached). */
function serveAppearance(res: ServerResponse): void {
  const body = JSON.stringify(appearance);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** URL the track-map widget fetches the learned circuit shape from. */
const TRACKMAP_PATH = '/trackmap.json';

/**
 * Serves the circuit currently learned, as JSON.
 *
 * The shape rides HTTP rather than the telemetry frame for the same reason the
 * sponsor manifest does: it is ~1500 points that change when the track changes,
 * and putting it on a 30 Hz wire would repeat tens of kilobytes a second to say
 * something that is still true. The frame carries only a revision number, and the
 * widget refetches this when that moves. `204` — not `404` — before a circuit is
 * learned: there is no error here, only a lap not yet driven, and the widget
 * shows its learning read rather than a failed request.
 */
function serveTrackMap(res: ServerResponse): void {
  const map = getPublishedTrackMap();
  if (!map) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  const body = JSON.stringify(map);
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const GHOST_PATH = '/ghost.json';

/**
 * Serves the lap Ghost HUD is chasing — its driven line and the inputs along
 * it — as JSON.
 *
 * Same bargain as `/trackmap.json` above, and for the same reason: this is
 * ~800 points that change only when the SELECTED LAP changes, and putting it
 * on a 30 Hz wire would repeat tens of kilobytes a second to say something
 * still true. The frame carries `player.ghost.sourceLapId`, which moves
 * exactly when the selection does, and the widget refetches on that.
 *
 * `204` — not `404` — when there is no ghost: not an error, just none
 * selected for this combo yet. A lap with no line (recorded with shared
 * memory silent) is served without `x`/`z`: Trace and the Lap strip need only
 * its distance, time and inputs, and Ghost HUD says why there is no road.
 */
function serveGhost(res: ServerResponse): void {
  const body = ghostBody(getPublishedGhost());
  if (!body) {
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/**
 * The serialised `/ghost.json` body for a lap, made once per selected lap. The
 * body is ~40 KB and never changes while the lap is selected, so every widget
 * refetch after the first is a lookup. Weak, so a lap that is no longer
 * selected takes its body with it.
 */
const ghostBodies = new WeakMap<GhostLap, string>();
function ghostBody(lap: GhostLap | null): string | null {
  if (!lap) return null;
  const hit = ghostBodies.get(lap);
  if (hit !== undefined) return hit;
  const json = ghostJson(lap);
  const body = json ? JSON.stringify(json) : '';
  ghostBodies.set(lap, body);
  return body || null;
}

/** URL prefix the manufacturer brand badges are served under. */
const BADGE_PREFIX = '/carbadges/';
/**
 * Badge bytes by manufacturer name, `null` = "the game has no badge for this
 * name" (negative result cached so an unbadged manufacturer costs one upstream
 * request per server run, not one per row per page load).
 */
const badgeCache = new Map<string, Buffer | null>();

/** Fetches one badge SVG from the game's own web server; `null` on any miss. */
function fetchBadge(name: string, lmuApiPort: number): Promise<Buffer | null> {
  return new Promise((resolveBadge) => {
    const path = `/start/images/manufacturer/${encodeURIComponent(`Brand=${name}`)}.svg`;
    const req = httpGet({ host: '127.0.0.1', port: lmuApiPort, path, timeout: 4000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolveBadge(null);
        return;
      }
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolveBadge(Buffer.concat(chunks)));
    });
    req.on('error', () => resolveBadge(null));
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
}

/**
 * Serves `/carbadges/<manufacturer>.svg` — the brand badge the standings tower
 * puts beside each driver.
 *
 * The artwork is LMU's own: the game's web server publishes its UI's badge set
 * (`/start/images/manufacturer/Brand=<Name>.svg`, one per manufacturer,
 * matching the `manufacturer` strings its car list uses). Proxied through here
 * rather than hotlinked because the overlay is often viewed from another
 * machine (OBS on a second PC), where the game's `localhost:6397` does not
 * resolve — this server always runs beside the game. Cached in memory for the
 * life of the process, including the game's "no such badge" answer; a name the
 * game cannot draw falls back to its own `Default` badge, and only when even
 * that is unreachable (game closed before the first fetch) does the route 404 —
 * which the widget treats as "show no badge".
 */
async function serveCarBadge(
  res: ServerResponse,
  rawPath: string,
  lmuApiPort: number,
): Promise<void> {
  const name = rawPath.slice(BADGE_PREFIX.length).replace(/\.svg$/i, '').trim();
  // Manufacturer names are words ("Aston Martin", "Mercedes-AMG", "Isotta
  // Fraschini"); anything outside that shape is not a name the game knows.
  if (!name || name.length > 64 || !/^[\w .&-]+$/.test(name)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  let svg = badgeCache.get(name);
  if (svg === undefined) {
    svg = await fetchBadge(name, lmuApiPort);
    badgeCache.set(name, svg);
  }
  if (!svg) {
    let fallback = badgeCache.get('Default');
    if (fallback === undefined) {
      fallback = await fetchBadge('Default', lmuApiPort);
      // A live "no Default either" is worth caching; an unreachable game is
      // not — the fetch is retried next time so badges appear once it is up.
      if (fallback) badgeCache.set('Default', fallback);
    }
    svg = fallback ?? null;
  }
  if (!svg) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': 'image/svg+xml',
    'Content-Length': svg.length,
    // Stable per game install; let the browser keep it for the session.
    'Cache-Control': 'public, max-age=3600',
  });
  res.end(svg);
}

/** URL prefix the operator's sponsor logos are served under. */
const SPONSOR_PREFIX = '/sponsors/';
/**
 * The Dash overlay: the full-screen dash's face (electron/dash/ui) served at
 * /dash/ so the "dash" widget can frame /dash/overlay.html. A third root, set
 * by start() from config.dashDir (electron/dash); only ui/** and model.js
 * under it are served, never the dash's main-process files. Empty = 404.
 */
const DASH_PREFIX = '/dash/';
let dashRoot = '';
/**
 * Whether a file the /dash/ route resolved to may be served: model.js, or
 * anything under ui/. Judged on the RESOLVED path, so neither ../ nor a
 * Windows backslash can reach service.js, the worker or the preload.
 */
function dashServable(file: string): boolean {
  if (!dashRoot) return false;
  return file === resolve(dashRoot, 'model.js') || file.startsWith(resolve(dashRoot, 'ui') + sep);
}
/** Image extensions accepted as sponsor logos. */
const SPONSOR_EXTS = new Set(['.png', '.jpg', '.jpeg', '.svg', '.gif', '.webp']);

/**
 * Serves `/sponsors/index.json` — the list of logo filenames the overlay should
 * rotate through, plus the configured interval.
 *
 * The overlay fetches this rather than receiving it in the telemetry frame:
 * branding is operator configuration, not telemetry, and putting it on the wire
 * at 30 Hz would repeat a static payload 30 times a second for no reason.
 */
async function serveSponsorManifest(
  res: ServerResponse,
  sponsorRoot: string,
  intervalSec: number,
): Promise<void> {
  let logos: string[] = [];
  try {
    const entries = await fs.readdir(sponsorRoot, { withFileTypes: true });
    logos = entries
      .filter((e) => e.isFile() && SPONSOR_EXTS.has(extname(e.name).toLowerCase()))
      .map((e) => e.name)
      .sort();
  } catch {
    /* no sponsor directory yet — an empty list is the correct answer */
  }
  const body = JSON.stringify({ intervalSec, logos });
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
  });
  res.end(body);
}

/**
 * Resolves and serves a static file from the overlay directory, guarding
 * against path traversal outside that root.
 *
 * Requests under {@link SPONSOR_PREFIX} are served from the operator's sponsor
 * directory instead, with the same containment guard applied to that root.
 */
async function serveStatic(
  req: IncomingMessage,
  res: ServerResponse,
  overlayRoot: string,
  sponsorRoot: string,
  sponsorIntervalSec: number,
): Promise<void> {
  // Strip query string and decode; default to index.html.
  const rawPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
  const relPath = rawPath === '/' ? '/index.html' : rawPath;

  // Appearance is runtime state, not a file on disk.
  if (relPath === APPEARANCE_PATH) {
    serveAppearance(res);
    return;
  }
  // Likewise the learned circuit — it lives in the running provider.
  if (relPath === TRACKMAP_PATH) {
    serveTrackMap(res);
    return;
  }
  // Likewise the ghost's line — it lives in the running provider too.
  if (relPath === GHOST_PATH) {
    serveGhost(res);
    return;
  }
  // And the partner skin's logo, handed over by the app (setSkinLogo).
  if (relPath === SKIN_LOGO_PATH) {
    serveSkinLogo(res);
    return;
  }

  let root = overlayRoot;
  let subPath = relPath;
  if (relPath.startsWith(SPONSOR_PREFIX)) {
    if (!sponsorRoot) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    if (relPath === `${SPONSOR_PREFIX}index.json`) {
      await serveSponsorManifest(res, sponsorRoot, sponsorIntervalSec);
      return;
    }
    root = sponsorRoot;
    subPath = relPath.slice(SPONSOR_PREFIX.length - 1); // keep the leading '/'
  } else if (relPath.startsWith(DASH_PREFIX)) {
    // /dash/overlay.html → ui/overlay.html; /dash/model.js → model.js
    const sub = relPath.slice(DASH_PREFIX.length);
    const mapped = sub === 'model.js' ? '/model.js' : `/ui/${sub}`;
    if (!dashRoot || !dashServable(resolve(dashRoot, '.' + normalize(mapped)))) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    root = dashRoot;
    subPath = mapped;
  }

  // Normalize and confine to the chosen root (prevents ../ escapes).
  const candidate = resolve(root, '.' + normalize(subPath));
  if (candidate !== root && !candidate.startsWith(root + sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(candidate);
    if (stat.isDirectory()) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    const type = CONTENT_TYPES[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      // Overlay assets change during development; discourage stale caching.
      'Cache-Control': 'no-cache',
    });
    const stream = createReadStream(candidate);
    stream.on('error', () => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    stream.pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

/**
 * Boots the server: static HTTP, WebSocket broadcast, and the telemetry loop.
 * @returns A shutdown function that stops the loop and closes both servers.
 */
export async function start(config: ServerConfig = loadConfig()): Promise<() => Promise<void>> {
  const overlayRoot = resolve(process.cwd(), config.overlayDir);
  const sponsorRoot = config.sponsorDir ? resolve(config.sponsorDir) : '';
  dashRoot = config.dashDir ? resolve(config.dashDir) : '';

  // Seed the live appearance from config; the app may retune it later without a
  // restart (see setAppearance).
  setAppearance({
    panelOpacity: config.panelOpacity,
    textScale: config.textScale,
    changeGlow: config.changeGlow,
    radarIconScale: config.radarIconScale,
    audioCues: config.audioCues,
    audioVolume: config.audioVolume,
  });
  // The MFD widget's control plane. `pit`/`aid` write to LMU's REST API (works
  // even under provider `rf2` as long as the game's API is up); `aidkey` injects
  // real keystrokes for the LIVE aids LMU does not expose to REST.
  const mfdDeps = {
    controller: new MfdController({ lmuApiPort: config.lmuApiPort, verbose: config.verbose }),
    keys: new KeySender({ verbose: config.verbose }),
  };
  if (!mfdDeps.keys.available) {
    console.log('[apex-overlay] keystroke injection unavailable — live aid keys disabled.');
  }
  // The setup editor's control plane. Does work only per-request — no timer —
  // which is what keeps the Setups tab free when it is closed.
  const setupDeps = {
    controller: new SetupController({ lmuApiPort: config.lmuApiPort, verbose: config.verbose }),
  };

  // Everything the MFD can change goes into the one list the cursor walks — the
  // overlay's own rows (SERVE, PIT REQUEST) ahead of the sim's pit menu, the
  // driving aids after it — so the four bindable controls reach every adjustable
  // row and not just the pit ones. Registered here because this is the one place
  // that holds both the controller and the key sender they need.
  setRaceControlRows(() => buildRaceControlRows(mfdDeps.controller, mfdDeps.keys));
  setAidRows(() => buildAidRows(mfdDeps.keys));
  // Those rows read LMU's keyboard.json, which is found via Steam's registry
  // entry. Ask for it now, off the thread, so the first rebuild never spawns
  // reg.exe on the main thread itself — see steamRootsFromRegistry.
  // LMU-only, so not under iRacing or RaceRoom: there are no LMU keybinds to find.
  if (usesLmuSideJobs(config.provider)) void primeSteamRoots();

  const httpServer = createServer((req, res) => {
    // Before anything else: a website open in the driver's browser is not us.
    if (!httpAllowed(req, config.host)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Only Apex on this PC can use this address.');
      return;
    }
    // MFD control requests are handled first; everything else is static assets.
    if (handleMfdCommand(req, res, mfdDeps)) return;
    if (handleIrPitCommand(req, res)) return;
    if (handleSetupCommand(req, res, setupDeps)) return;
    // Brand badges are proxied from the game, not read from disk — routed here
    // because only this scope knows which port the game's API is on.
    if ((req.url ?? '').startsWith(BADGE_PREFIX)) {
      let rawPath = '';
      try {
        rawPath = decodeURIComponent((req.url ?? '').split('?')[0] ?? '');
      } catch {
        /* malformed escape — falls through to the 404 inside */
      }
      void serveCarBadge(res, rawPath, config.lmuApiPort);
      return;
    }
    // Report overlay page loads before serving, so a widget that is on a
    // stream can be told apart from one that is merely switched on. Guarded
    // and ignored on failure: this is a counter, and nothing about it may cost
    // an overlay its frame.
    if (overlayLoadHandler) {
      try {
        const load = classifyOverlayLoad(req.url ?? '/');
        if (load) overlayLoadHandler(load);
      } catch {
        /* a usage counter must never break a request */
      }
    }
    void serveStatic(req, res, overlayRoot, sponsorRoot, config.sponsorIntervalSec);
  });

  const wsServer = new TelemetryWsServer(config);

  // Live chat: the hub pulls YouTube + Twitch into one normalized feed, the
  // ChatWsServer serves it to the chat widget on /chat. Seeded from config so a
  // standalone `npm start` with APEX_TWITCH_CHANNEL set works with no desktop
  // app; the app retunes it live through setChatConfig().
  chatHub = new ChatHub({ verbose: config.verbose });
  if (chatAuthErrorHandler) chatHub.onYouTubeAuthError = () => chatAuthErrorHandler?.();
  if (chatEndedHandler) chatHub.onYouTubeChatEnded = () => chatEndedHandler?.();
  chatHub.onTwitchAuthError = () => chatTwitchAuthErrorHandler?.();
  pendingChatConfig = {
    twitchChannel: config.twitchChannel || pendingChatConfig.twitchChannel,
    twitchToken: pendingChatConfig.twitchToken,
    twitchLogin: pendingChatConfig.twitchLogin,
    youTubeLiveChatId: config.youTubeLiveChatId || pendingChatConfig.youTubeLiveChatId,
    youTubeAccessToken: config.youTubeAccessToken || pendingChatConfig.youTubeAccessToken,
  };
  chatHub.setConfig(pendingChatConfig);
  const chatWsServer = new ChatWsServer(chatHub, { verbose: config.verbose });

  // The stream bot rides the same hub: it reads the merged feed, types back
  // through the authenticated Twitch socket / the YouTube insert, and reports
  // quota spend + goal progress up to the desktop app for persistence.
  const bot = new StreamBot({
    sendTwitch: (text) => chatHub?.sendTwitch(text) ?? false,
    sendYouTube: (text) => {
      const cfg = getChatConfig();
      return insertYouTubeChatMessage({
        liveChatId: cfg.youTubeLiveChatId || '',
        accessToken: cfg.youTubeAccessToken || '',
        text,
        onAuthError: () => chatAuthErrorHandler?.(),
      });
    },
    onQuotaUsed: (n) => streamBotHandlers.onQuotaUsed?.(n),
    onGoalChanged: (id, current) => streamBotHandlers.onGoalChanged?.(id, current),
    isLive: (platform) =>
      platform === 'twitch' ? !!chatHub?.twitchConnected : !!getChatConfig().youTubeLiveChatId,
  });
  streamBot = bot;
  if (pendingStreamBotConfig) bot.setConfig(pendingStreamBotConfig);
  const unsubscribeBot = chatHub.onMessage((m) => bot.handleMessage(m));
  const botTick = setInterval(() => bot.tick(), 5000);
  botTick.unref?.();

  // One upgrade router for both WebSocket endpoints. A path-scoped ws server
  // aborts any upgrade whose path it does not own (HTTP 400), so two of them
  // auto-attached to the same HTTP server would abort each other — hence both
  // run in `noServer` mode and are dispatched by path here.
  const chatPath = '/chat';
  httpServer.on('upgrade', (req, socket, head) => {
    if (!upgradeAllowed(req, config.host)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    let pathname = '/';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      /* malformed request-target — falls through to destroy below */
    }
    if (pathname === config.wsPath) wsServer.handleUpgrade(req, socket, head);
    else if (pathname === chatPath) chatWsServer.handleUpgrade(req, socket, head);
    else socket.destroy();
  });

  // Hand back any circuit an earlier build condemned. Those builds could throw
  // a published map away mid-session and leave a note so the shipped shape was
  // never loaded again; the note outlives the rule that wrote it, so it is
  // cleared here rather than left to cost someone their map forever.
  const revived = clearRejectedTrackMaps();
  if (revived > 0) console.log(`[server] restored ${revived} track map(s) condemned by an earlier build`);

  const provider = selectProvider(config);
  await provider.start();

  // Bind the port, rejecting cleanly if it fails (e.g. the port is already in
  // use). Without an `error` handler the listen callback simply never fires and
  // the caller hangs; a desktop UI needs a real error to show the operator.
  try {
    await new Promise<void>((resolveListen, rejectListen) => {
      const onError = (err: Error): void => {
        httpServer.removeListener('listening', onListening);
        rejectListen(err);
      };
      const onListening = (): void => {
        httpServer.removeListener('error', onError);
        resolveListen();
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(config.httpPort, config.host);
    });
  } catch (err) {
    // Roll back the pieces already started so a failed bind leaks nothing.
    await provider.stop();
    await wsServer.close();
    clearInterval(botTick);
    unsubscribeBot();
    bot.stop();
    streamBot = null;
    await chatWsServer.close();
    chatHub.stop();
    chatHub = null;
    throw err;
  }

  // Ship the shared-memory plugin into LMU. Without it the game publishes no
  // telemetry at all and every overlay quietly runs on demo data — the exact
  // "no delta / no radar" tester reports. Runs after the bind so a failed port
  // never leaks the retry timer; keeps retrying while the game is up, because
  // LMU only reads its plugin list at launch and rewrites config on exit.
  // The plugin is an LMU/rF2 concern; iRacing and RaceRoom publish their own.
  const cancelPluginInstall = usesLmuSideJobs(config.provider)
    ? ensureSharedMemoryPluginOnStartup()
    : (): void => undefined;

  // The race log's live recorder (docs/RACE-LOG-PLAN.md phase 2). Here, beside
  // the provider, so a race is written down whether or not the engineer or any
  // panel is open. Races only; async appends; the incident poll only runs
  // during one. Other providers get flags alone: no team identity, no list.
  const lmu = provider instanceof LmuRestProvider ? provider : null;
  // The desktop app may have said whether Ghost HUD is showing before this
  // provider existed; hand that on, and route later changes to it. RaceRoom
  // runs the same coaching hooks (r3e/r3eLaps.ts), and so does iRacing.
  const coaching: CoachingProvider | null =
    lmu ?? (provider instanceof R3eProvider || provider instanceof IRacingProvider ? provider : null);
  ghostProvider = coaching;
  coaching?.setGhostWanted(ghostWanted);
  coaching?.setGhostReference(ghostReference);
  coaching?.setLapCompleteListener(lapCompleteListener);
  const raceLog = new LiveRaceLog(
    lmu ? { identity: () => lmu.raceIdentity(), fetchIncidents: () => lmu.fetchIncidents() } : {},
  );
  let raceLogFailed = false;

  const intervalMs = frameIntervalMs(config);
  // Windows coalesces JS timers to ~15.6 ms multiples, so a plain setInterval
  // at the target rate silently halves anything above ~32 Hz (a 17 ms request
  // fires every 31 ms → 60 Hz delivered as 32). Instead tick at a fast, fixed
  // cadence and broadcast only when a frame is due — the wake-ups between due
  // frames are single timestamp compares, so the cost is negligible and the
  // delivered rate tracks the configured one up to the host's timer floor.
  const tickMs = Math.max(1, Math.min(intervalMs, 8));
  let lastPollMs = Date.now();
  let nextDueMs = Date.now();
  // Frame-loop timing probe, on only when asked for (APEX_PERF=1): per-frame
  // poll cost via hrtime, reported as avg/max every 5 s with the frame size and
  // client count. Cheap enough to leave compiled in; free when the env is off.
  const perfOn = process.env.APEX_PERF === '1';
  let perfCount = 0;
  let perfPollSumMs = 0;
  let perfPollMaxMs = 0;
  let perfLastReport = Date.now();
  const loop = setInterval(() => {
    const now = Date.now();
    if (now < nextDueMs) return;
    // Fixed cadence; if we fall behind, resume from now rather than bursting.
    nextDueMs = Math.max(nextDueMs + intervalMs, now);
    const dt = now - lastPollMs;
    lastPollMs = now;
    const t0 = perfOn ? process.hrtime.bigint() : 0n;
    try {
      const frame = provider.poll(now, dt);
      // The PIT REQUEST row reads the sim's own request flag off the frame —
      // it is how the row stays truthful when the stop is booked through the
      // game's own wheel bind, which never passes through this app at all.
      noteLivePitPhase(frame.player.pit ? frame.player.pit.phase : null);
      stampIrPit(frame);
      // Where the bindable pit-menu buttons are aimed on the iRacing Pit panel.
      stampIrPitCursor(frame);
      // …and the cursor's aid rows come off the same frame, so it walks exactly
      // the rows the widget drew from it. Without this the two lists are built
      // from different questions — "what is bound?" against "what does this car
      // have?" — and a prototype's missing ABS becomes an invisible stop.
      noteLiveAids(frame.mfd ? frame.mfd.aids : null);
      // The live practice coach's card (setLiveCoach): this PC's own coach,
      // so it goes on before the relay gate like everything else of ours.
      stampLiveCoach(frame);
      // Last, so nothing above ever sees a teammate's data as this PC's own.
      wsServer.broadcast(teammateRelay ? teammateRelayGate.apply(frame, teammateRelay, now) : frame);
      // The race log records this PC's own frame, never the relayed one: a
      // teammate's damage or position written down as ours is a false record.
      try {
        raceLog.onFrame(frame, now);
      } catch (err) {
        // The log is a record, not the overlay: never let it take a frame down.
        if (!raceLogFailed) console.error('[racelog] recorder failed:', (err as Error).message);
        raceLogFailed = true;
      }
      if (perfOn) {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        perfCount++;
        perfPollSumMs += ms;
        if (ms > perfPollMaxMs) perfPollMaxMs = ms;
        if (now - perfLastReport >= 5000) {
          console.log(
            `[perf] frames=${perfCount} poll+broadcast avg=${(perfPollSumMs / perfCount).toFixed(2)}ms ` +
              `max=${perfPollMaxMs.toFixed(2)}ms frame=${wsServer.lastFrameBytes}B clients=${wsServer.clientCount}`,
          );
          perfCount = 0;
          perfPollSumMs = 0;
          perfPollMaxMs = 0;
          perfLastReport = now;
        }
      }
    } catch (err) {
      // A provider must never take down the loop; log and keep broadcasting.
      console.error('[loop] provider poll failed:', (err as Error).message);
    }
  }, tickMs);
  loop.unref?.();

  const url = `http://${config.host}:${config.httpPort}/`;
  console.log(`[apex-overlay] serving overlays at ${url}`);
  console.log(`[apex-overlay] websocket at ws://${config.host}:${config.httpPort}${config.wsPath}`);
  console.log(
    `[apex-overlay] provider="${provider.name}" connected=${provider.isConnected()} rate=${config.updateRateHz}Hz`,
  );

  let stopped = false;
  const shutdown = async (): Promise<void> => {
    if (stopped) return;
    stopped = true;
    clearInterval(loop);
    if (ghostProvider === coaching) ghostProvider = null;
    cancelPluginInstall();
    await raceLog.stop();
    await provider.stop();
    await wsServer.close();
    clearInterval(botTick);
    unsubscribeBot();
    bot.stop();
    streamBot = null;
    await chatWsServer.close();
    chatHub?.stop();
    chatHub = null;
    await new Promise<void>((r) => httpServer.close(() => r()));
    console.log('[apex-overlay] stopped');
  };

  return shutdown;
}

/**
 * Runs the server as a standalone process, wiring OS signals to a clean
 * shutdown. Only executes when this module is the entrypoint (not on import).
 */
if (require.main === module) {
  start()
    .then((shutdown) => {
      const onSignal = (): void => {
        void shutdown().then(() => process.exit(0));
      };
      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
    })
    .catch((err) => {
      console.error('[apex-overlay] failed to start:', err);
      process.exit(1);
    });
}
