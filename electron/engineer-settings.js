/**
 * Shared validation for the nested race-engineer settings block.
 *
 * Main owns persistence, EngineerService owns live behaviour, and the panel
 * edits one field at a time. Keeping defaults and accepted values here prevents
 * those three paths from silently disagreeing after an app upgrade.
 */

'use strict';

const { isMicId, cleanName } = require('./control-panel/mic-picker');

const READOUT_PRESETS = Object.freeze(['off', 'essential', 'standard']);
const PRACTICE_PACE_REMINDER_LAPS = Object.freeze([2, 4, 6]);
// Mature radio (2026-10-08): how rude the engineer may be when you mess up.
// Mirrors engineerPhrases.ts RADIO_TONES; anything else reads as clean.
const RADIO_TONES = Object.freeze(['clean', 'banter', 'savage']);
// Live coach v2 (2026-11-04): how many corners it works on at once.
const LIVE_COACH_CORNERS = Object.freeze([1, 2, 3]);
// Catch-pace calls (src/telemetry/catchPace.ts — keep the lists and limits in
// step): at the line in a race, the pace needed to catch the car ahead in
// class ('ahead'), or that car and the class leader ('both').
const CATCH_PACE_MODES = Object.freeze(['off', 'ahead', 'both']);
const CATCH_PACE_STYLES = Object.freeze(['coach', 'info']);
const CATCH_PACE_EVERY_LAPS = Object.freeze([1, 2, 3]);
const CATCH_PACE_GAP_LIMITS = Object.freeze({ minLo: 1, minHi: 30, maxLo: 2, maxHi: 100 });
const DEFAULT_ENGINEER_SETTINGS = Object.freeze({
  readouts: 'essential',
  volume: 100,
  practicePaceReminderLaps: 4,
  // Radio etiquette: proactive calls wait for a straight (urgent ones never
  // wait). Off = the old rule, quiet only while braking hard or side by side.
  onlyStraights: true,
  // The live practice coach (2026-11-03, electron/live-coach.js): one corner
  // to work on, said on the radio after a lap and shown on the in-game Focus
  // card. Beta only, practice and test days only; on by default there.
  liveCoach: true,
  // Coach v2 (2026-11-04): a short cue on the straight before each corner
  // being worked on ("corner five, brake ten metres later"), and how many
  // corners it works on at once (1–3; 1 = the v1 one-corner coach).
  liveCoachApproach: true,
  liveCoachCorners: 3,
  radioTone: 'clean',
  // Catch-pace calls: on for the car ahead in class; only when it is between
  // 1.5 s and 30 s up the road (closer is a fight, not a chase); the
  // engineer's sentence rather than bare numbers; every second lap.
  catchPace: 'ahead',
  catchPaceMinGap: 1.5,
  catchPaceMaxGap: 30,
  catchPaceStyle: 'coach',
  catchPaceEveryLaps: 2,
  // The lap's traffic forecast (trafficForecast.ts): how many faster-class
  // cars arrive this lap, said at the start/finish line in multiclass
  // sessions; and whether a clear lap is announced too. Both on by default.
  trafficForecast: true,
  trafficForecastClear: true,
  // The microphone the engineer listens on (2026-10-23): a SAPI audio-input
  // token id, '' = System default. The name is kept beside it so a choice
  // whose headset is unplugged can still be NAMED ("HyperX isn't connected").
  micId: '',
  micName: '',
  // What the engineer calls the driver (2026-12-28, driverAddress.ts): used
  // now and then — the start, places, PBs, the flag, the odd reply. '' = never.
  driverName: '',
  // iRacing: name a new class rival close by once, with its iRating and
  // licence (irRivalBrief.ts). On by default; asked-for answers always say it.
  rivalRatings: true,
});

/** Longest saved name: characters and words (driverAddress.ts NAME_MAX_*). */
const DRIVER_NAME_MAX_CHARS = 24;
const DRIVER_NAME_MAX_WORDS = 3;

/**
 * The name as the radio may say it — the same rules as driverAddress.ts
 * cleanDriverName (keep the two in step; scripts/test-engineer-name.js checks
 * they agree): letters in any script, spaces, apostrophes, hyphens and full
 * stops; at most three words and 24 characters, cut at a word; '' otherwise.
 */
function cleanDriverName(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFKC').replace(/[’‘`´]/g, "'");
  s = s.replace(/[^\p{L}\p{M}' .-]+/gu, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[' .-]+|[' -]+$/g, '').trim();
  if (!/\p{L}/u.test(s)) return '';
  const words = s.split(' ').filter((w) => /\p{L}/u.test(w)).slice(0, DRIVER_NAME_MAX_WORDS);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > DRIVER_NAME_MAX_CHARS) break;
    out = next;
  }
  if (!out) out = words[0].slice(0, DRIVER_NAME_MAX_CHARS);
  return out.replace(/[' -]+$/g, '');
}

function normalizePracticePaceReminderLaps(value, fallback = 4) {
  const laps = Number(value);
  if (PRACTICE_PACE_REMINDER_LAPS.includes(laps)) return laps;
  const safeFallback = Number(fallback);
  return PRACTICE_PACE_REMINDER_LAPS.includes(safeFallback) ? safeFallback : 4;
}

/**
 * The saved microphone: a valid token id or '' (System default), and its
 * name. '' is a real choice, not a missing value — picking System default
 * must win over an older saved device. Anything else keeps what was there.
 */
function sanitizeMic(s, base) {
  let micId;
  if (s.micId === '' || isMicId(s.micId)) micId = s.micId;
  else micId = isMicId(base.micId) ? base.micId : '';
  if (!micId) return { micId: '', micName: '' };
  const named = typeof s.micName === 'string' ? cleanName(s.micName) : '';
  const kept = micId === base.micId && typeof base.micName === 'string' ? cleanName(base.micName) : '';
  return { micId, micName: named || kept };
}

/** A gap-window bound: the stored number clamped to its limits, to 0.1 s. */
function gapBound(value, fallback, dflt, lo, hi) {
  for (const v of [value, fallback, dflt]) {
    if (v === null || v === '' || typeof v === 'boolean') continue;
    const n = Number(v);
    if (Number.isFinite(n)) return Math.round(Math.max(lo, Math.min(hi, n)) * 10) / 10;
  }
  return dflt;
}

/**
 * The five catch-pace fields. The window is kept the right way round: a
 * maximum at or under the minimum is moved a second above it.
 */
function sanitizeCatchPace(s, base) {
  const D = DEFAULT_ENGINEER_SETTINGS;
  const L = CATCH_PACE_GAP_LIMITS;
  const oneOf = (list, v, b, d) => (list.includes(v) ? v : list.includes(b) ? b : d);
  const catchPaceMinGap = gapBound(s.catchPaceMinGap, base.catchPaceMinGap, D.catchPaceMinGap, L.minLo, L.minHi);
  let catchPaceMaxGap = gapBound(s.catchPaceMaxGap, base.catchPaceMaxGap, D.catchPaceMaxGap, L.maxLo, L.maxHi);
  if (catchPaceMaxGap <= catchPaceMinGap) catchPaceMaxGap = Math.min(L.maxHi, catchPaceMinGap + 1);
  return {
    catchPace: oneOf(CATCH_PACE_MODES, s.catchPace, base.catchPace, D.catchPace),
    catchPaceMinGap,
    catchPaceMaxGap,
    catchPaceStyle: oneOf(CATCH_PACE_STYLES, s.catchPaceStyle, base.catchPaceStyle, D.catchPaceStyle),
    catchPaceEveryLaps: oneOf(
      CATCH_PACE_EVERY_LAPS,
      Number(s.catchPaceEveryLaps),
      Number(base.catchPaceEveryLaps),
      D.catchPaceEveryLaps,
    ),
  };
}

/** The saved block as the trigger layer's CatchPaceSettings (catchPace.ts). */
function catchPaceSettingsOf(engineer) {
  const c = sanitizeCatchPace(engineer && typeof engineer === 'object' ? engineer : {}, DEFAULT_ENGINEER_SETTINGS);
  return {
    mode: c.catchPace,
    minGapSec: c.catchPaceMinGap,
    maxGapSec: c.catchPaceMaxGap,
    style: c.catchPaceStyle,
    everyLaps: c.catchPaceEveryLaps,
  };
}

function sanitizeEngineer(stored, defaults = DEFAULT_ENGINEER_SETTINGS) {
  const s = stored && typeof stored === 'object' ? stored : {};
  const base = defaults && typeof defaults === 'object'
    ? defaults
    : DEFAULT_ENGINEER_SETTINGS;
  const vol = Number(s.volume);
  return {
    readouts: READOUT_PRESETS.includes(s.readouts)
      ? s.readouts
      : READOUT_PRESETS.includes(base.readouts)
        ? base.readouts
        : DEFAULT_ENGINEER_SETTINGS.readouts,
    volume: Number.isFinite(vol)
      ? Math.max(0, Math.min(100, Math.round(vol)))
      : typeof base.volume === 'number'
        ? base.volume
        : DEFAULT_ENGINEER_SETTINGS.volume,
    practicePaceReminderLaps: normalizePracticePaceReminderLaps(
      s.practicePaceReminderLaps,
      base.practicePaceReminderLaps,
    ),
    onlyStraights: typeof s.onlyStraights === 'boolean'
      ? s.onlyStraights
      : typeof base.onlyStraights === 'boolean'
        ? base.onlyStraights
        : DEFAULT_ENGINEER_SETTINGS.onlyStraights,
    liveCoach: typeof s.liveCoach === 'boolean'
      ? s.liveCoach
      : typeof base.liveCoach === 'boolean'
        ? base.liveCoach
        : DEFAULT_ENGINEER_SETTINGS.liveCoach,
    liveCoachApproach: typeof s.liveCoachApproach === 'boolean'
      ? s.liveCoachApproach
      : typeof base.liveCoachApproach === 'boolean'
        ? base.liveCoachApproach
        : DEFAULT_ENGINEER_SETTINGS.liveCoachApproach,
    liveCoachCorners: LIVE_COACH_CORNERS.includes(Number(s.liveCoachCorners))
      ? Number(s.liveCoachCorners)
      : LIVE_COACH_CORNERS.includes(Number(base.liveCoachCorners))
        ? Number(base.liveCoachCorners)
        : DEFAULT_ENGINEER_SETTINGS.liveCoachCorners,
    trafficForecast: typeof s.trafficForecast === 'boolean'
      ? s.trafficForecast
      : typeof base.trafficForecast === 'boolean'
        ? base.trafficForecast
        : DEFAULT_ENGINEER_SETTINGS.trafficForecast,
    trafficForecastClear: typeof s.trafficForecastClear === 'boolean'
      ? s.trafficForecastClear
      : typeof base.trafficForecastClear === 'boolean'
        ? base.trafficForecastClear
        : DEFAULT_ENGINEER_SETTINGS.trafficForecastClear,
    radioTone: RADIO_TONES.includes(s.radioTone)
      ? s.radioTone
      : RADIO_TONES.includes(base.radioTone)
        ? base.radioTone
        : DEFAULT_ENGINEER_SETTINGS.radioTone,
    ...sanitizeCatchPace(s, base),
    ...sanitizeMic(s, base),
    // '' is a real choice (clear the name): only a non-string keeps the old one.
    driverName: typeof s.driverName === 'string'
      ? cleanDriverName(s.driverName)
      : typeof base.driverName === 'string'
        ? cleanDriverName(base.driverName)
        : DEFAULT_ENGINEER_SETTINGS.driverName,
    rivalRatings: typeof s.rivalRatings === 'boolean'
      ? s.rivalRatings
      : typeof base.rivalRatings === 'boolean'
        ? base.rivalRatings
        : DEFAULT_ENGINEER_SETTINGS.rivalRatings,
  };
}

module.exports = {
  CATCH_PACE_EVERY_LAPS,
  CATCH_PACE_GAP_LIMITS,
  CATCH_PACE_MODES,
  CATCH_PACE_STYLES,
  DEFAULT_ENGINEER_SETTINGS,
  LIVE_COACH_CORNERS,
  PRACTICE_PACE_REMINDER_LAPS,
  RADIO_TONES,
  READOUT_PRESETS,
  catchPaceSettingsOf,
  cleanDriverName,
  normalizePracticePaceReminderLaps,
  sanitizeEngineer,
};
