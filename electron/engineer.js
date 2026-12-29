/**
 * electron/engineer.js — the Tier-1 race engineer, as an app service.
 * -----------------------------------------------------------------------------
 * The productized form of `scripts/spike-voice-engineer.js`: press the bound
 * wheel button, ask a question out loud, hear the answer over the radio. No AI,
 * no cloud, no per-use cost — answers come from `dist/telemetry/engineerCommands`
 * over the app's own WebSocket (a client, exactly like a widget; the 30 Hz loop
 * is untouched), and the voice is Piper through the `radio-fx` comms channel.
 *
 * ## Push-to-talk, not open mic
 * The recognizer holds the microphone **only inside the listen window**: the
 * bound button (action `engineer.ask`) sends one `LISTEN` command, the sidecar
 * runs a single `Recognize()` bounded to {@link LISTEN_WINDOW_SEC}, reports what
 * it heard, and goes back to blocking on stdin — where it captures nothing.
 * That is a privacy stance as much as a UX one: an overlay for streamers must
 * never be an always-hot microphone.
 *
 * ## Where the assets live
 * From v0.79.0 the installer BUNDLES the Piper engine, the default voice
 * (Alan) and whisper.cpp + base.en into the app's resources dir, signed at
 * build time — antivirus quarantined the runtime-downloaded unsigned engine
 * (Norton, field report 2026-08-19) and took the app down with it. The other
 * five voices (~63–121 MB each) are still downloaded on demand into
 * `<userData>/piper/`: they are pure model data, which AV heuristics leave
 * alone — the executable was the bait. Bundled always wins over a downloaded
 * copy of the same file. `VOICES` is the curated catalog; every entry was
 * verified against the HuggingFace repo on 2026-08-18.
 *
 * ## The PowerShell sidecars are plain signed .ps1 files run with -File
 * They live in `electron/sidecars/` and ship via extraResources, signed at
 * build time. They were once JS strings run through `-EncodedCommand` (scripts
 * can't run from inside the asar), but encoded PowerShell is a textbook
 * antivirus-heuristic tell, and extraResources removed the asar problem.
 *
 * Everything degrades to silence + a reported status: no engine, no voice, no
 * mic, no server — the app runs on, the Engineer tab says what is missing.
 */

'use strict';

const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const stt = require('./engineerStt');
const { normalizePracticePaceReminderLaps, LIVE_COACH_CORNERS, catchPaceSettingsOf } = require('./engineer-settings');

/** The live coach's "Corners to work on" (1–3, default 3), as sanitizeEngineer reads it. */
function liveCoachCornersOf(eng) {
  const n = Number(eng && eng.liveCoachCorners);
  return LIVE_COACH_CORNERS.includes(n) ? n : 3;
}

/* -------------------------------------------------------------------------- */
/*  The grammar — one table for recognizer, panel help, and the spike          */
/* -------------------------------------------------------------------------- */

/**
 * The one phrase table: the recognizer loads it, the panel renders it, the
 * spike imports it. `group` exists purely for the panel's reference card —
 * the recognizer reads intent + phrases and nothing else. Entries are ordered
 * group-contiguous, most-reached-for family first, because that order IS the
 * panel's layout. Phrase lists are audited against each other for shared
 * word-sequences — where two intents share a stem, one gets a different
 * phrase, not a longer one ("my pace" vs avgAhead's "pace ahead"; gridStart
 * avoids the word "position" entirely because `position` owns it).
 */
const GRAMMAR = [
  // -- Gaps & rivals ---------------------------------------------------------
  {
    intent: 'gapAhead',
    group: 'Gaps & rivals',
    // "gap to car ahead" and "whats the gap" are first-week field wordings
    // (2026-08-21 engineer_calls log) that fell through to the cloud.
    // Bare "ahead" / "in front" are the shorthand drivers actually use once
    // they trust the radio — three cloud calls on 2026-08-30 and 2026-08-31
    // ("ahead", "ahead.", "in front") that the phrase list should have taken.
    // Longest-needle-wins keeps 'car ahead', 'whos ahead' and 'gap in front'
    // with their own intents.
    phrases: ['gap ahead', 'gap in front', 'gap front', 'gap to the car ahead', 'gap to car ahead', 'whats the gap', 'ahead', 'in front'],
  },
  { intent: 'gapBehind', group: 'Gaps & rivals', phrases: ['gap behind', 'gap to the car behind', 'gap to car behind', 'behind'] },
  {
    intent: 'carAhead',
    group: 'Gaps & rivals',
    // On iRacing the answer carries their iRating and licence (irRivalBrief.ts),
    // so "irating ahead" must beat the bare 'irating' that is OUR rating.
    phrases: ["who's ahead", "who's in front", 'car ahead', 'car in front', "who am i chasing", 'irating ahead', 'licence ahead'],
  },
  {
    intent: 'carBehind',
    group: 'Gaps & rivals',
    phrases: ["who's behind", 'car behind', "who's chasing me", 'irating behind', 'licence behind'],
  },
  {
    intent: 'avgAhead',
    group: 'Gaps & rivals',
    // "last five average" and "top five average" are day-one field wordings
    // (2026-08-19 engineer_calls log) that fell through to the cloud and were
    // refused — the answer was sitting here the whole time.
    phrases: [
      'five lap average',
      'five laps average front',
      'last five average',
      'top five average',
      'five average',
      'average front',
      'pace ahead',
      'compare pace',
    ],
  },
  // 'class leader' — "who's the class leader" / "gap to the class leader"
  // never contained 'the leader'. The leader's PACE ("class leader's times")
  // is a position query (matchPositionQuery), answered before this list.
  { intent: 'leader', group: 'Gaps & rivals', phrases: ["who's leading", 'the leader', 'class leader', 'gap to the leader'] },
  // The trend pair (2026-08-23): per-lap gap history, so "am I catching him"
  // gets a rate and a when, not today's snapshot.
  {
    intent: 'catching',
    group: 'Gaps & rivals',
    phrases: ['am i catching', 'am i gaining', 'am i closing', 'closing the gap', 'gap trend'],
  },
  {
    intent: 'defending',
    group: 'Gaps & rivals',
    phrases: ['is he catching me', 'is he gaining on me', 'is he closing', 'am i holding him', 'gap behind trend'],
  },
  {
    intent: 'traffic',
    group: 'Gaps & rivals',
    phrases: ['backmarker', 'backmarkers', 'any traffic', 'traffic ahead', 'any backmarkers'],
  },
  // -- Pace & laps -------------------------------------------------------------
  { intent: 'lastLap', group: 'Pace & laps', phrases: ['last lap', 'last lap time', 'lap time'] },
  {
    intent: 'sectors',
    group: 'Pace & laps',
    // The singular forms reached the cloud on 2026-10-01 ("what's my sector
    // one?" — the list only had the plural). A NAMED sector gets the richer
    // single-split answer via matchPositionQuery's `mySector`; SAPI and the
    // fallback still land here. Bare "sector" stays out on purpose: "which
    // sector is the yellow in" is a flags question.
    phrases: [
      'sectors', 'sector times', 'sector splits', 'last sectors', 'last lap sectors',
      'sector time', 'my sector', 'sector one', 'sector two', 'sector three',
    ],
  },
  { intent: 'bestLap', group: 'Pace & laps', phrases: ['best lap', 'my best lap', 'personal best'] },
  { intent: 'fieldFastest', group: 'Pace & laps', phrases: ['fastest lap', 'quickest lap', "who's got the fastest lap"] },
  // Bare "pace" / "current pace" / "lap pace" / "how's the pace" went to the
  // cloud in the 2026-10/11 call log, which answered "No read on pace" about
  // half the time with the pace score sitting in its summary. A question about
  // ANOTHER car's pace ("pace of P5") is answered by matchPositionQuery first.
  {
    intent: 'pace',
    group: 'Pace & laps',
    phrases: [
      "how's my pace", 'my pace', 'pace check', 'what am i on for', 'pace',
      'current pace', 'lap pace', 'pace update', "how's the pace", 'how is the pace', 'how far off the pace',
    ],
  },
  {
    intent: 'predictedLap',
    group: 'Pace & laps',
    phrases: ['predicted lap', 'projected lap', 'predicted', 'projected', 'predicted time', 'projected time', 'lap prediction'],
  },
  {
    intent: 'myAverage',
    group: 'Pace & laps',
    // The driver's OWN clean average (2026-10-02 field report: "what's my
    // average" kept failing while "average of the car ahead" worked). Every
    // "my …" form here must out-length the stem it contains, or longest-
    // needle-wins hands it to someone else: 'my five lap average' beats
    // avgAhead's 'five lap average', 'my last five average' beats 'last five
    // average', 'my pace average' beats pace's 'my pace', and 'my average'
    // beats lastLap's 'lap time' in "my average lap time".
    phrases: [
      'my average',
      'my lap average',
      'my average pace',
      'my pace average',
      'my five lap average',
      'my last five average',
    ],
  },
  {
    intent: 'paceAlien',
    group: 'Pace & laps',
    phrases: [
      'alien pace',
      'alien race pace',
      'alien time',
      'what is alien pace',
      'how far off alien pace',
      'how far am i off alien pace',
    ],
  },
  {
    intent: 'paceCompetitive',
    group: 'Pace & laps',
    phrases: [
      'competitive pace',
      'competitive time',
      'what pace to be competitive',
      'what pace do i need to be competitive',
      // Bare 'pace' (the pace intent) would otherwise take these.
      'what pace do i need', 'pace do i need', 'pace i need', 'what time do i need',
      'how far off competitive pace',
      // "Target lap time" is a pace question. Without these it fell to the
      // fuel target's "whats my target" or to lastLap's "lap time".
      'target lap time',
      'my target lap time',
      'target time',
    ],
  },
  {
    intent: 'paceMidpack',
    group: 'Pace & laps',
    phrases: [
      'midpack pace',
      'mid pack pace',
      'midpack time',
      'mid pack time',
      'what is midpack pace',
      'what is mid pack pace',
    ],
  },
  { intent: 'position', group: 'Pace & laps', phrases: ['position', 'what position am i in', 'where am i'] },
  { intent: 'gridStart', group: 'Pace & laps', phrases: ['where did i start', 'places gained', 'how many places', 'where do i start', 'where will i start', 'grid position', 'grid slot'] },
  // -- Fuel & energy -----------------------------------------------------------
  {
    intent: 'fuel',
    group: 'Fuel & energy',
    // NOT "how much fuel": "how much fuel do I need to put in" is a refuel
    // question the cloud answers better (refuelToFinishL) — matching it here
    // would downgrade it to the tank read.
    phrases: ['fuel', 'fuel state', 'fuel level', 'fuel to finish', 'fuel to the finish', 'fuel to the end', 'enough fuel'],
  },
  { intent: 'energy', group: 'Fuel & energy', phrases: ['energy', 'virtual energy', "how's my energy"] },
  // Asked twice on day one (2026-08-19 log) and refused by the cloud — the
  // burn ratio is a local read now.
  { intent: 'fuelRatio', group: 'Fuel & energy', phrases: ['fuel ratio', 'fuel to energy ratio'] },
  // The saving target (src/telemetry/fuelTarget.ts). The lap count is parsed
  // off the words by askFuelTarget() BEFORE this list is consulted (see ask());
  // these phrases are for SAPI and the panel card. Each out-lengths the
  // 'fuel'/'energy' stems it contains, so longest-needle-wins keeps them here.
  {
    intent: 'fuelSave',
    group: 'Fuel & energy',
    phrases: [
      'save one lap', 'save a lap', 'save half a lap', 'save two laps',
      'save a lap of fuel', 'save one lap of fuel', 'save one lap of energy',
      'i want to save one lap of fuel',
    ],
  },
  { intent: 'fuelTarget', group: 'Fuel & energy', phrases: ['fuel target', "what's my target", 'energy target', 'saving target', 'am i on target'] },
  { intent: 'fuelTargetOff', group: 'Fuel & energy', phrases: ['cancel fuel target', 'stop saving', 'target off', 'fuel target off', 'cancel target'] },
  { intent: 'hybrid', group: 'Fuel & energy', phrases: ['battery', 'hybrid', 'state of charge'] },
  // -- Pit ---------------------------------------------------------------------
  // "What's the planned stop" / "what's booked" reached nothing in the list
  // (the iRacing pit menu answer, 2026-12): the planning wordings join it.
  {
    intent: 'pitStop',
    group: 'Pit',
    phrases: ['pit stop', 'stop time', 'how long is the stop', 'planned stop', 'stop plan', 'pit service', "what's booked"],
  },
  // "Where do I come out" — the projection off measured pit losses (pitExit.ts).
  {
    intent: 'pitExit',
    group: 'Pit',
    phrases: ['where do i come out', 'where would i come out', 'where will i come out', 'if i box now', 'if i pit now', 'pit exit'],
  },
  {
    intent: 'pitWindow',
    group: 'Pit',
    // The "…till i need to pit" family must out-length lapsLeft's "how many
    // laps" (matching is longest-needle-wins): "how many laps till I need to
    // pit" was answered by the cloud on 2026-08-19 because the only shared
    // stem here was too short to win.
    phrases: [
      'pit window',
      "when's the window",
      'when do we pit',
      'when should i pit',
      'when do i need to pit',
      'till i need to pit',
      'until i need to pit',
      'before i need to pit',
      'need to pit',
      'when to pit',
    ],
  },
  // -- The car -----------------------------------------------------------------
  {
    intent: 'tyres',
    group: 'The car',
    // "tyre temperatures" spoken in full got "Say again?" from the cloud on
    // 2026-08-20; whisper also writes the US spelling ("tire temp"), which the
    // matcher normalizes to these.
    // "tyre status" and "my tyres" are field wordings from the 2026-08-26
    // call log that fell through to the cloud.
    // Bare singular "tyre" reached the cloud on 2026-08-31: the list had the
    // plural and every compound but not the one word a driver clips it to.
    // Bare "temperature(s)" mid-stint (2026-10-09, 2026-11-21) is the tyres;
    // the weather list's 'track temperature' / 'air temperature' out-length it.
    phrases: ['tyres', 'tyre', 'how are my tyres', 'my tyres', 'tyre status', 'tyre temps', 'tyre temp', 'tyre temperature', 'tyre temperatures', 'temps', 'temperature', 'temperatures'],
  },
  // Wear RATE and laps left, not temps — a different question from 'tyres'.
  {
    intent: 'tyreLife',
    group: 'The car',
    phrases: ['tyre life', 'how long will the tyres last', 'will the tyres last', 'tyres last', 'tyre wear rate', 'how many laps in the tyres'],
  },
  { intent: 'pressures', group: 'The car', phrases: ['tyre pressures', 'pressures'] },
  { intent: 'brakes', group: 'The car', phrases: ['brakes', 'brake wear', 'how are the brakes'] },
  { intent: 'damage', group: 'The car', phrases: ['damage', 'any damage', 'damage report', 'how bad is it'] },
  { intent: 'brakeBias', group: 'The car', phrases: ['brake bias', 'bias'] },
  { intent: 'tractionControl', group: 'The car', phrases: ['traction control', 'traction'] },
  // -- Race control ------------------------------------------------------------
  {
    intent: 'lapsLeft',
    group: 'Race control',
    // The card advertises this one as "Laps / time left", and the 2026-08-20
    // report was that the natural wordings missed: matching is whole-word
    // substring (see matchGrammarText), so "how long IS left", "time left"
    // and "laps to go" all fell through to the cloud path. The list now
    // carries the timed-race wordings ("time…") as first-class phrases —
    // most LMU races are timed, so "time left" is the way the question is
    // actually asked. "how long" alone stays out: it would swallow the pit
    // stop's "how long is the stop".
    phrases: [
      'laps left',
      'laps remaining',
      'remaining laps',
      'laps to go',
      'how many laps',
      'how long left',
      'how long is left',
      'how long remaining',
      'how long to go',
      'time left',
      'time remaining',
      'time to go',
      'how much time',
      'how much longer',
      'minutes left',
    ],
  },
  // 'incident points' / 'cut warnings': RaceRoom's words (and iRacing's incidents).
  { intent: 'trackLimits', group: 'Race control', phrases: ['track limits', 'limits', 'penalty points', 'incident points', 'incidents', 'cut warnings', 'penalties'] },
  // iRacing iRating, RaceRoom ranked rating + reputation (and the projection).
  { intent: 'rating', group: 'Race control', phrases: ['my rating', 'rating', 'whats my rating', 'projected rating', 'reputation', 'irating', 'i rating'] },
  {
    intent: 'flags',
    group: 'Race control',
    // 'yellow in sector' out-lengths sectors' new 'sector two' — "is there a
    // yellow in sector two" is a flags question, not a split time.
    phrases: ['any yellows', 'yellows', 'flags', 'any flags', 'yellow flag', 'yellow flags', 'where is the yellow', "where's the yellow", 'yellow in sector'],
  },
  // -- Conditions ----------------------------------------------------------------
  {
    intent: 'weather',
    group: 'Conditions',
    // "weather update" is a field wording (2026-08-26 log) that went to the
    // cloud and got a refusal while the answer sat here.
    // 'track temps' must outrank the tyres list's bare 'temps' (longest phrase
    // wins), or "track temps" would read the tyres.
    phrases: ['weather', 'weather update', 'whats the weather', 'any rain', 'is it going to rain', 'rain coming', 'track temp', 'track temps', 'track temperature', 'air temperature'],
  },
  // -- Practice coach ----------------------------------------------------------
  // The live practice coach (2026-11-03, src/telemetry/liveCoachVoice.ts).
  // Not engineerCommands questions: ask() hands the words to
  // liveCoachVoice.answerCoachQuestion BEFORE the phrase list (its own parser
  // reads the corner number, which no phrase can carry), and COACH_INTENTS
  // tells the grammar/commands parity check they have no command answer.
  // These phrases are for SAPI's closed grammar and the panel card. "how was
  // my last lap" out-lengths lastLap's 'last lap'; with the coach not live it
  // falls back to the lastLap answer (COACH_FALLBACK). "last lap" and "lap
  // time" stay lastLap's in every session. "where am i losing time"
  // out-lengths position's 'where am i'. Corners are the Practice tab's C1..
  // ("corner seven"), never "turn seven".
  {
    intent: 'coachLap',
    group: 'Practice coach',
    phrases: ['how was that lap', 'how was my last lap', 'how did that lap go', "how's that lap"],
  },
  {
    intent: 'coachLoss',
    group: 'Practice coach',
    phrases: ['where am i losing time', "where's the time", 'where do i lose time', "what's costing me time"],
  },
  {
    intent: 'coachWorkOn',
    group: 'Practice coach',
    // v2 (2026-11-04): the work list — up to three corners, each with what to change.
    phrases: ['what should i work on', "what's the focus", 'what should i focus on', "what's my focus", 'what are my corners', 'which corners'],
  },
  { intent: 'coachCorner', group: 'Practice coach', phrases: ['what about corner seven', "how's corner seven", 'corner seven'] },
  { intent: 'coachSpread', group: 'Practice coach', phrases: ['am i consistent', 'how consistent am i', 'consistency'] },
  // v2: the run debrief on request — improved this, this and this; still to
  // work on that and that. Not live (a race, the coach off) these were never
  // phrases before: no fallback, so they go on to the cloud exactly as then.
  { intent: 'coachDebrief', group: 'Practice coach', phrases: ['how am i doing', 'debrief me', "how's my run", 'give me a debrief'] },
  // -- Radio -------------------------------------------------------------------
  // The driver's controls over the radio itself (2026-10-02, radio etiquette).
  // Not questions: ask() handles them before engineerCommands (radioControl),
  // and RADIO_CONTROL_INTENTS tells the grammar/commands parity check they
  // have no answer. Last in the table on purpose — on a length tie a question
  // phrase wins, and ask() prefers ANY question phrase in the same sentence
  // over a control ("talk to me about fuel" reads the fuel).
  //
  // "Say again" here is the DRIVER asking for a repeat. The engineer's own
  // "Say again?" (nothing heard) is never what gets repeated (NOT_REPEATABLE),
  // and a short ask sits below radioNoise's five-word echo floor, so the
  // driver's "say that again" is never mistaken for our voice coming back.
  {
    intent: 'radioQuiet',
    group: 'Radio',
    // "mute engineer" (2026-10-02 call log) missed the list, went to the
    // cloud and got "Copy that." — a promise nothing kept. 'unmute' cannot
    // trip 'mute': phrases match on whole words. No bare 'silence': whisper
    // writes "[Silence]" for an empty clip, and that would mute the radio.
    phrases: [
      'keep quiet', 'radio silence', 'quiet please', 'be quiet', 'stop talking', 'quiet', 'shut up',
      'mute', 'mute engineer', 'mute the engineer', 'mute the radio', 'no more calls',
      'stop the calls', 'enough talking', 'stop calling',
    ],
  },
  {
    intent: 'radioTalk',
    group: 'Radio',
    phrases: ['talk to me', 'radio on', 'you can talk', 'radio back on', 'unmute', 'unmute engineer', 'unmute the engineer', 'you can speak'],
  },
  { intent: 'radioRepeat', group: 'Radio', phrases: ['repeat', 'repeat that', 'say again', 'say that again', 'come again'] },
  // "Radio check" was the single most common cloud call in November: a round
  // trip to answer what the PC can answer instantly. Never the cloud.
  {
    intent: 'radioCheck',
    group: 'Radio',
    phrases: ['radio check', 'mic check', 'radio test', 'can you hear me', 'do you copy', 'are you there', 'you there', 'still there'],
  },
];

/**
 * GRAMMAR intents that control the radio rather than ask a question — handled
 * by EngineerService.radioControl, never by engineerCommands, never the cloud.
 */
const RADIO_CONTROL_INTENTS = new Set(['radioQuiet', 'radioTalk', 'radioRepeat', 'radioCheck']);

/**
 * GRAMMAR intents the live practice coach answers (liveCoachVoice.ts), never
 * engineerCommands. When the coach has no answer (not in a practice session
 * with the coach on), an intent listed in COACH_FALLBACK is answered as that
 * command instead ("how was my last lap" → the lap time); the rest go on to
 * the cloud exactly as an unmatched question would.
 */
const COACH_INTENTS = new Set(['coachLap', 'coachLoss', 'coachWorkOn', 'coachCorner', 'coachSpread', 'coachDebrief']);
const COACH_FALLBACK = { coachLap: 'lastLap' };

/** The engineer's two-word acknowledgements — never what "repeat that" repeats. */
const RADIO_ACKS = { radioQuiet: 'Copy, quiet.', radioTalk: 'Copy, back on.', radioCheck: 'Loud and clear.' };
const NOTHING_TO_REPEAT = 'Nothing to repeat.';
const NOT_REPEATABLE = new Set(['Say again?', NOTHING_TO_REPEAT, ...Object.values(RADIO_ACKS)]);

/**
 * The on-demand radio buttons. A wheel / Stream Deck / key press speaks the
 * answer with no microphone. Curated to the asks a driver actually reaches
 * for mid-stint (lap, sectors, gaps, fuel, points); the rest of the grammar
 * stays behind push-to-talk so the bindings page does not grow a row per phrase.
 *
 * `intent` matches engineerCommands' CommandIntent; `label` is what the
 * bindings list shows.
 */
const ENGINEER_CALLOUTS = [
  { intent: 'lastLap', label: 'Call last lap time' },
  // iRacing publishes no per-car sector splits live; LMU and RaceRoom do.
  { intent: 'sectors', label: 'Call sector times', sims: ['lmu', 'r3e'] },
  { intent: 'bestLap', label: 'Call best lap' },
  { intent: 'gapAhead', label: 'Call gap ahead' },
  { intent: 'gapBehind', label: 'Call gap behind' },
  { intent: 'carAhead', label: "Call who's ahead" },
  { intent: 'position', label: 'Call position' },
  { intent: 'lapsLeft', label: 'Call laps / time left' },
  { intent: 'fuel', label: 'Call fuel' },
  { intent: 'trackLimits', label: 'Call track-limit points' },
  { intent: 'damage', label: 'Call damage' },
  { intent: 'tyres', label: 'Call tyres' },
  { intent: 'flags', label: 'Call yellow flags' },
];

/* -------------------------------------------------------------------------- */
/*  Proactive readouts (Track B) — which preset speaks which trigger kind      */
/* -------------------------------------------------------------------------- */

/**
 * The dial. `essential` is the default and calls only rule changes and things
 * that end races; `standard` adds the race-story layer. Detection always runs
 * (it is sub-microsecond and its stats feed tuning) — the preset only decides
 * what reaches the voice. A kind missing from this table never speaks: safer
 * for any future trigger than speaking by accident.
 */
const TRIGGER_TIERS = {
  raceStart: 'essential',
  restart: 'essential',
  fullCourseYellow: 'essential',
  // Local yellows are a rule change (no passing in the zone) and a hazard the
  // driver may be arriving at — same tier as the FCY for the same reason.
  sectorYellow: 'essential',
  sectorClear: 'essential',
  redFlag: 'essential',
  finalLap: 'essential',
  checkered: 'essential',
  incident: 'essential',
  penalty: 'essential',
  // What a cut cost and how close the drive-through is — a rule, not story.
  trackLimits: 'essential',
  penaltyServed: 'essential',
  // iRacing (irEngineerCalls.ts): incident points against the DQ limit, the
  // meatball / tow, and the caution's pits and one-to-green — rules, not story.
  irIncident: 'essential',
  irRepair: 'essential',
  irCaution: 'essential',
  // RaceRoom (r3eEngineerCalls.ts): incident points against the server's
  // limit and cut warnings — rules, not story.
  r3eIncident: 'essential',
  fuelWindow: 'essential',
  fuelCritical: 'essential',
  fastestLapSelf: 'standard',
  fastestLapField: 'standard',
  positionChange: 'standard',
  rivalPitted: 'standard', // superseded by rivalStop, no longer emitted
  // A rival's stop is strategy, not safety or a rule change, so it stays out
  // of the essential tier; rivalStop.ts already keeps it to the stops that
  // move the driver's own race.
  rivalStop: 'standard',
  rivalRejoin: 'standard',
  pitWindowOpen: 'standard',
  yieldTo: 'standard',
  // Timed traffic (trafficCalls.ts). Standard, not essential, for now: the
  // faster class arriving IS a race-ending hazard, but its gates have only
  // been validated against noise replayed from a single-class recording —
  // promote trafficBehind once a live multiclass recording confirms it.
  trafficBehind: 'standard',
  trafficAhead: 'standard',
  // The lap's traffic forecast (trafficForecast.ts). Essential, because it
  // has its own switch on the Engineer tab (on by default) — a driver who
  // asked for it gets it whatever the dial says, short of Quiet.
  trafficForecast: 'essential',
  practicePace: 'standard',
  // Pace needed to catch the car ahead (catchPace.ts). Essential, like the
  // live coach and for the same reason: it has its own switch on the Engineer
  // tab, so under 'standard' a driver who left it on would hear nothing at
  // the default preset and not know why. One line a crossing at most, races
  // only; the radio gate holds it for a straight and "keep quiet" mutes it.
  catchPace: 'essential',
  // iRacing: a new class rival close by, named once with its iRating and
  // licence (irRivalBrief.ts). Essential for the same reason as catchPace —
  // it has its own switch on the Engineer tab ("Rival ratings", on by default).
  irRival: 'essential',
  // Not a trigger-layer kind: the per-lap report of a saving target the
  // driver ASKED for (fuelTarget.ts, via pumpFuelTarget). Asked-for, so it
  // speaks in every preset but Off — still through the busy/hold gate.
  fuelTargetLap: 'essential',
  // Qualifying (sessionCalls.ts): the hotlap session's whole story - your lap
  // and where it puts you, losing pole or places, whether there is time for
  // another go, and where you'll start - is the Essential call there. Sector
  // improvements are the opt-in layer. Practice PBs and deleted laps are Essential too: Carl
  // asked for practice engineering by name, and they are rare (2026-10-02).
  qualiLap: 'essential',
  qualiPole: 'essential',
  qualiBeaten: 'essential',
  qualiTimeLeft: 'essential',
  qualiGrid: 'essential',
  practiceLap: 'essential',
  sectorImproved: 'standard',
  // The live practice coach (electron/live-coach.js). Essential, so it speaks
  // in every preset but Quiet: it already has its own switch (Engineer tab,
  // "Live practice coach", beta only), it only ever runs in practice and test
  // days, and it says one line a lap at most. Under 'standard' it would be
  // silent at the default preset, so a driver who turned the coach on would
  // hear nothing and not know why. The radio gate still holds each line for
  // a straight ('normal' urgency) and "keep quiet" still silences it.
  coachFocus: 'essential',
  coachProgress: 'essential',
  coachConsistency: 'essential',
  coachSummary: 'essential',
  // Coach v2 (2026-11-04): approach cues, the lap-end line, the run debrief.
  coachApproach: 'essential',
  coachLapDebrief: 'essential',
  coachRunDebrief: 'essential',
};

/**
 * How long a readout may wait for the channel (an answer playing, the driver
 * mid-move) before it is dropped rather than spoken late — the same "expire,
 * never queue" stance as the trigger layer's own hold. The FALLBACK only: with
 * the radio gate built (dist/telemetry/radioGate.js) the budget is per urgency,
 * HOLD_BUDGET_MS there (4 s urgent, 15 s normal, 25 s priority).
 */
const READOUT_HOLD_MS = 4000;

/** Brake input above this reads as "driver is busy" — the fallback gate's rule. */
const BUSY_BRAKE = 0.6;

/* -------------------------------------------------------------------------- */
/*  Voice catalog                                                              */
/* -------------------------------------------------------------------------- */

const HF_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0';
const PIPER_ZIP =
  'https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_windows_amd64.zip';

/** en_GB-alan-medium → en/en_GB/alan/medium */
function voicePath(id) {
  const m = /^([a-z]{2,3})_([A-Z]{2})-(.+)-([a-z_]+)$/.exec(id);
  if (!m) return null;
  const [, lang, region, name, quality] = m;
  return `${lang}/${lang}_${region}/${name}/${quality}`;
}

/**
 * Curated, all single-speaker (multi-speaker models need a --speaker flag and
 * sound like a lottery without one). `sizeMb` is the real model size, read
 * from the repo's headers, so the download UI can show honest progress.
 */
const VOICES = [
  {
    id: 'en_GB-alan-medium',
    label: 'Alan',
    blurb: 'British male — calm, measured. The default engineer.',
    sizeMb: 63,
  },
  {
    id: 'en_GB-northern_english_male-medium',
    label: 'Northern English male',
    blurb: 'Gruffer, flatter delivery — an old-school pit wall.',
    sizeMb: 63,
  },
  {
    id: 'en_GB-alba-medium',
    label: 'Alba',
    blurb: 'Scottish female — bright and crisp on the radio.',
    sizeMb: 63,
  },
  {
    id: 'en_GB-jenny_dioco-medium',
    label: 'Jenny',
    blurb: 'Irish female — softer tone, very clear numbers.',
    sizeMb: 63,
  },
  {
    id: 'en_US-ryan-high',
    label: 'Ryan',
    blurb: 'American male — the highest-quality model in the list.',
    sizeMb: 121,
  },
  {
    id: 'en_US-joe-medium',
    label: 'Joe',
    blurb: 'American male — relaxed NASCAR-spotter energy.',
    sizeMb: 63,
  },
];

/** HuggingFace sample MP3 for a catalog voice — playable before downloading. */
function sampleUrl(id) {
  const p = voicePath(id);
  return p ? `${HF_BASE}/${p}/samples/speaker_0.mp3` : null;
}

/**
 * How long ensureBetterEars waits after a failed background fetch before it
 * tries again — long enough not to hammer a proxy that just said no, short
 * enough that a flaky evening still ends with the model on disk.
 */
const BETTER_EARS_RETRY_MS = 15 * 60 * 1000;

/**
 * The fetch implementations to try, in order. Inside Electron the Chromium
 * stack comes first: it goes through the system proxy and trusts the Windows
 * certificate store, and Node's fetch does neither — so a driver behind a
 * proxy, a VPN or an antivirus that intercepts TLS gets `fetch failed` from
 * undici while every browser on the machine (and this app's own renderer,
 * which plays the voice SAMPLES fine) works. Since v0.91.0 removed the bundled
 * models from the installer, that driver can no longer get a voice at all.
 * Node's fetch stays as the fallback, and is the whole list for the dev/test
 * scripts, which run outside Electron (where require('electron') resolves to
 * a path string, not the API — hence the shape check, not just a try/catch).
 */
function fetchStacks() {
  const stacks = [];
  try {
    const { net } = require('electron');
    if (net && typeof net.fetch === 'function') {
      stacks.push({ name: 'app', fetch: net.fetch.bind(net) });
    }
  } catch {
    /* plain Node — the spike/test scripts */
  }
  stacks.push({ name: 'node', fetch: globalThis.fetch });
  return stacks;
}

/**
 * undici reports every connection-level failure as a bare "fetch failed" and
 * buries the reason ("getaddrinfo ENOTFOUND huggingface.co", a certificate
 * error, a refused connection) in `err.cause` — which is exactly the part a
 * tester's screenshot needs to show. Walk the cause chain (and the first
 * branch of an AggregateError, e.g. the per-address failures of a dual-stack
 * connect) into one line.
 */
function describeFetchError(err) {
  const parts = [];
  let e = err;
  // Bounded by HOPS, not by parts collected: a cause chain that repeats its
  // message (or points at itself) must still terminate.
  for (let hops = 0; e && hops < 4; hops++) {
    const msg = e.message ? String(e.message) : String(e);
    if (!parts.includes(msg)) parts.push(msg);
    e = Array.isArray(e.errors) && e.errors.length ? e.errors[0] : e.cause;
  }
  return parts.join(' — ');
}

/* -------------------------------------------------------------------------- */
/*  PowerShell sidecars (plain signed .ps1 files, run with -File)              */
/* -------------------------------------------------------------------------- */

/**
 * The player and recognizer live in `electron/sidecars/*.ps1` — real files,
 * shipped via extraResources and SIGNED at build time, spawned with `-File`.
 * They used to be JS strings run through `-EncodedCommand` (because scripts
 * can't run from inside the asar), but encoded PowerShell is a textbook
 * antivirus-heuristic tell, and since v0.79.0 the app ships an extraResources
 * dir anyway — the reason for encoding is gone (v0.79.x Norton field reports).
 * The recognizer's protocol and design rationale are documented in the
 * scripts themselves.
 */
const PLAYER_SIDECAR = 'voice-player.ps1';
const RECOGNIZER_SIDECAR = 'voice-recognizer.ps1';
/**
 * What the Engineer tab says when Windows has no speech recogniser at all
 * (common on Windows in a language Microsoft's desktop speech doesn't cover,
 * such as Hungarian). Adding English's speech recognition is enough: the
 * display language and keyboard don't have to change.
 */
const NO_RECOGNISER_HELP =
  "Windows speech recognition isn't installed, so the engineer can't hear you. " +
  'In Windows Settings > Time & language > Language & region, add English (United Kingdom) ' +
  'and tick Speech recognition when it asks (keep your own display language and keyboard), ' +
  'then restart Apex.';
// The Engineer tab's device scan and mic test (one-shot, on demand). Both it
// and the recognizer dot-source mic-input.ps1, which owns the device choice.
const MICS_SIDECAR = 'voice-mics.ps1';

/**
 * The grammar, run over TEXT: when the dictation grammar out-competes the
 * closed one for an utterance like "mate what's the gap ahead right now",
 * the phrase is still in the words — and a phrase match must never reach the
 * cloud. Longest matching phrase wins (specificity: "pit window" must beat a
 * future "pit"). Whole-word sequences only, apostrophes and punctuation
 * ignored, so SAPI's "whos ahead" still hits "who's ahead".
 */
function matchGrammarText(text) {
  // Whisper writes small numbers as digits ("last 5 average") while the phrase
  // list spells them out — normalize digits to words so the two meet. Only the
  // words that appear in phrases need mapping. Whisper also prefers US
  // spellings ("tire temp", 2026-08-21 log) — fold them to the list's British.
  const DIGIT_WORDS = {
    0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four',
    5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten',
  };
  const norm = (s) =>
    ` ${String(s || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(10|\d)\b/g, (d) => DIGIT_WORDS[d] || d)
      .replace(/\btire\b/g, 'tyre')
      .replace(/\btires\b/g, 'tyres')
      .replace(/\blicense\b/g, 'licence')
      // Whisper hears "pace" as "pays" ("current pays", "alien pays" — four
      // times in the 2026-10-29 log). Nothing a driver asks is about paying.
      .replace(/\bpays\b/g, 'pace')
      .trim()} `;
  const haystack = norm(text);
  if (haystack.trim().length === 0) return null;
  let best = null;
  for (const g of GRAMMAR) {
    for (const p of g.phrases) {
      const needle = norm(p);
      if (needle.trim() && haystack.includes(needle)) {
        if (!best || needle.length > best.length) best = { intent: g.intent, length: needle.length };
      }
    }
  }
  if (best) return best.intent;
  return fuzzyGrammarMatch(haystack);
}

/**
 * A radio control only wins a sentence that asks nothing else: "talk to me
 * about fuel" is a fuel question, "say again the gap ahead" a gap question.
 * Given the phrase-list winner, returns the best QUESTION intent in the text
 * when the winner is a control and a question phrase is also present.
 */
function preferQuestion(text, intent) {
  if (!intent || !RADIO_CONTROL_INTENTS.has(intent)) return intent;
  const norm = (x) =>
    ` ${String(x || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\btires?\b/g, (w) => (w === 'tire' ? 'tyre' : 'tyres'))
      .trim()} `;
  const haystack = norm(text);
  let best = null;
  for (const g of GRAMMAR) {
    if (RADIO_CONTROL_INTENTS.has(g.intent)) continue;
    for (const p of g.phrases) {
      const needle = norm(p);
      if (needle.trim() && haystack.includes(needle) && (!best || needle.length > best.length)) {
        best = { intent: g.intent, length: needle.length };
      }
    }
  }
  return best ? best.intent : intent;
}

/** Levenshtein distance capped at 2 — enough to test "within 1", cheaply. */
function editDistanceLe1(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  // One substitution.
  if (a.length === b.length) {
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
    return diff <= 1;
  }
  // One insertion/deletion: align the shorter into the longer.
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) {
      i++;
      j++;
    } else if (!skipped) {
      skipped = true;
      j++;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Second pass for STT near-misses: the first week's log is full of one-letter
 * mishears that fell through to the cloud and were refused ("LUST five
 * average", 2026-08-19). A multi-word phrase still matches when each word is
 * exact or — for words of 4+ letters — within one edit. Single-word phrases
 * are excluded on purpose: "full" is one edit from "fuel", and a wrong Tier-1
 * answer to a phrase we only nearly heard is the confident-wrong-answer the
 * whole engineer refuses to give. Two aligned words mishearing together is a
 * far taller order.
 */
function fuzzyGrammarMatch(haystack) {
  const words = haystack.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const wordOk = (heard, wanted) =>
    heard === wanted || (wanted.length >= 4 && heard.length >= 4 && editDistanceLe1(heard, wanted));
  let best = null;
  for (const g of GRAMMAR) {
    for (const p of g.phrases) {
      const need = p
        .toLowerCase()
        .replace(/['’]/g, '')
        .split(/\s+/)
        .filter(Boolean);
      if (need.length < 2 || need.length > words.length) continue;
      for (let at = 0; at + need.length <= words.length; at++) {
        let ok = true;
        for (let k = 0; k < need.length; k++) {
          if (!wordOk(words[at + k], need[k])) {
            ok = false;
            break;
          }
        }
        if (ok) {
          const len = need.join(' ').length;
          if (!best || len > best.length) best = { intent: g.intent, length: len };
          break;
        }
      }
    }
  }
  return best ? best.intent : null;
}

/** Spoken numbers whisper sometimes writes as words, for "p five" / "position five". */
const POSITION_NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen', 'twenty',
];
const POSITION_ORDINALS = [
  '', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth',
  'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth',
  'eighteenth', 'nineteenth', 'twentieth',
];

/**
 * Position-addressed questions, parsed off the transcript
 * -----------------------------------------------------------------------------
 * "What is the pace of P5?", "gap to P10.", "what is the gap between P5 and
 * P6?", "update me on class leaders times", "what is my time difference in
 * sector 1 and 2 to P1 in class?" — all from the engineer_calls log, all sent
 * to the cloud, and the cloud was never given those cars: it invented a pace
 * for P5 and relabelled the gap ahead as "the gap to P10". The standings carry
 * every car, so `EngineerCommands.answerPosition` answers them locally.
 *
 * Returns `{ intent, positions, sectors?, overall? }` (see PositionQuery in
 * engineerCommands.ts) or null. Positions are CLASS positions unless the
 * driver says "overall". Recognised position forms: "P5", "p 5", "p five",
 * "position 5/five", "5th", "fifth" (and "first/second/third" only where they
 * cannot be a sector, a gear or a unit — "one second" is not P2), and
 * "leader"/"class leader" for P1.
 *
 * Also answers one ask that names no position: a NAMED sector of the driver's
 * own lap ("what's my sector one?") → `mySector`, but only when the phrase
 * list itself would route the sentence to `sectors` — so "is there a yellow in
 * sector two" stays a flags question.
 *
 * A bare "leader" with a who/gap ask returns null on purpose: the grammar's
 * `leader` intent already answers "who's leading" and "gap to the leader".
 */
function matchPositionQuery(text) {
  const t = ` ${String(text || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
  if (!t.trim()) return null;
  const words = t.trim().split(' ');
  const numOf = (w) => {
    if (/^\d{1,2}$/.test(w)) return Number(w);
    const i = POSITION_NUMBER_WORDS.indexOf(w);
    return i > 0 ? i : NaN;
  };

  // -- positions, in the order spoken -----------------------------------------
  const found = []; // { n, at, leader }
  const add = (n, at, leader) => {
    if (Number.isInteger(n) && n >= 1 && n <= 60) found.push({ n, at, leader: !!leader });
  };
  const NUM = `\\d{1,2}|${POSITION_NUMBER_WORDS.slice(1).join('|')}`;
  // A trailing s is the possessive with its apostrophe stripped: "P5's pace".
  for (const m of t.matchAll(new RegExp(`\\b(?:p|position)\\s?(${NUM})s?\\b`, 'g'))) add(numOf(m[1]), m.index);
  // Ordinals. first/second/third collide with sectors, gears, laps and the unit
  // ("one second"), so they count only after a word that introduces a place
  // ("to second", "who's third", "between second and third") or before
  // "place"/"position"; the rest only need to not be a gear/lap/sector.
  const NOT_AFTER = new Set(['sector', 'sectors', 'lap', 'laps', 'stint', 'time', 'stop', 'corner', 'turn', 'gear', 'half', 'row']);
  const INTRO = new Set(['to', 'of', 'in', 'is', 'whos', 'for', 'and', 'between', 'from', 'on', 'behind', 'ahead']);
  words.forEach((w, i) => {
    let n = POSITION_ORDINALS.indexOf(w);
    if (n <= 0) {
      const m = /^(\d{1,2})(st|nd|rd|th)$/.exec(w);
      n = m ? Number(m[1]) : -1;
    }
    if (n <= 0) return;
    const next = words[i + 1] || '';
    if (NOT_AFTER.has(next)) return;
    if (n <= 3 && !/^\d/.test(w) && next !== 'place' && next !== 'position' && !INTRO.has(words[i - 1] || '')) return;
    add(n, t.indexOf(` ${w} `));
  });
  for (const m of t.matchAll(/\b(?:class |overall )?leaders?\b/g)) add(1, m.index, true);
  found.sort((a, b) => a.at - b.at);
  const positions = [];
  for (const f of found) if (!positions.includes(f.n)) positions.push(f.n);
  const leaderOnly = found.length > 0 && found.every((f) => f.leader);

  // -- sectors asked about ("sector 1 and 2", "sectors one and three") -------
  const sectors = [];
  const sIdx = words.findIndex((w) => w === 'sector' || w === 'sectors');
  if (sIdx !== -1) {
    for (let i = sIdx + 1; i < words.length; i++) {
      const w = words[i];
      if (w === 'and' || w === 'sector') continue;
      const n = numOf(w);
      if (!(n >= 1 && n <= 3)) break;
      if (!sectors.includes(n)) sectors.push(n);
    }
  }

  if (!positions.length) {
    if (sectors.length && matchGrammarText(text) === 'sectors') {
      return { intent: 'mySector', positions: [], sectors };
    }
    return null;
  }

  // -- what is being asked about that position --------------------------------
  let intent = null;
  if (sIdx !== -1) intent = 'sectorsVs';
  else if (positions.length >= 2 && /\b(between|gap|gaps|difference|interval|apart|distance)\b/.test(t)) intent = 'gapBetween';
  else if (/\b(pace|lap times?|laptimes?|lapping|average|averaging|avg|times|doing|running|best|fastest|quickest|last lap)\b/.test(t)) intent = 'paceOf';
  else if (/\b(gap|gaps|how far|distance|interval|behind|ahead|difference|delta)\b/.test(t)) intent = 'gapTo';
  else if (/\b(who|whos|name)\b/.test(t)) intent = 'whoIs';
  else if (/\btime\b/.test(t)) intent = 'paceOf';
  else if (words.length <= 4) intent = 'whoIs'; // "P5?", "what about P5"
  if (!intent) return null;
  if (leaderOnly && (intent === 'gapTo' || intent === 'whoIs')) return null;

  const q = { intent, positions };
  if (intent === 'sectorsVs' && sectors.length) q.sectors = sectors;
  if (/\boverall\b/.test(t)) q.overall = true;
  return q;
}

/**
 * Every word the phrase list knows, plus the single-word asks drivers make
 * that no phrase covers. Used only by {@link radioNoise} to tell a clipped
 * question from a transcript of nothing.
 */
const GRAMMAR_VOCAB = (() => {
  const set = new Set();
  for (const g of GRAMMAR) {
    for (const p of g.phrases) {
      for (const w of p.toLowerCase().replace(/['’]/g, '').split(/\s+/)) if (w) set.add(w);
    }
  }
  // Legitimate one-word asks the cloud answers well but no phrase contains —
  // "overall" got a correct class-position readout on 2026-08-30.
  for (const w of [
    'overall', 'standings', 'classification', 'rundown', 'situation',
    'retirements', 'retired', 'update', 'report', 'strategy', 'plan', 'advice',
  ]) set.add(w);
  return set;
})();

/**
 * One token reduced to what echo comparison should care about: numbers all
 * collapse together (we say "one", the mic returns "1.1") and a trailing
 * plural is dropped ("minutes" is "minute").
 */
function stem(w) {
  if (/^[\d.]+$/.test(w)) return '#';
  const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  if (NUM.includes(w)) return '#';
  return w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w;
}

/** Question words that make even a two-word fragment a real ask. */
const QUESTION_WORDS = new Set(['what', 'whats', 'how', 'when', 'where', 'who', 'why', 'which', 'should', 'can', 'do', 'is', 'am', 'are']);

/**
 * Is this transcript something nobody actually said to us?
 * -----------------------------------------------------------------------------
 * The 2026-09-06 review of the engineer_calls log: 30 of 104 cloud calls — 29% —
 * were not questions. Push-to-talk retains a clip whatever is on the mic, and
 * whisper always returns *something*, so three kinds of non-question were
 * reaching the cloud, burning a budget slot each and getting an answer spoken
 * over the driver:
 *
 *   loop   — whisper's repetition hallucination on silence or noise
 *            ("rear, tyre, rear, tyre, rear, tyre, box, box, box, box, ...").
 *   echo   — our own Piper voice picked up by the mic and read back. On
 *            2026-08-30 "this lap, box this lap, box this lap" was answered
 *            with "I'd box this lap." — the engineer replying to itself.
 *   noword — a single stray word carrying nothing the radio knows
 *            ("prompt,", "heads,", "switch.", "lows", "mate", "ladder").
 *
 * Returns the reason, or null when this is a real ask. Deliberately narrow:
 * `loop` and `noword` only ever replace a cloud call that answered "Say
 * again?" anyway, so the driver hears exactly what they heard before and we
 * simply stop paying for it. `echo` is the one case that must stay silent —
 * answering our own voice is the bug, and a reply would feed the loop.
 *
 * @param {string} text        the transcript
 * @param {string[]} [spoken]  lines this engineer spoke in the last ~20 s
 */
function radioNoise(text, spoken) {
  // Same US-spelling fold matchGrammarText applies, or the vocabulary check
  // below would call whisper's "tires" a word the radio has never heard.
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\btire\b/g, 'tyre')
      .replace(/\btires\b/g, 'tyres')
      .trim();
  const words = norm(text).split(/\s+/).filter(Boolean);
  if (!words.length) return 'empty';

  // Whisper loops a short token run when the audio carries no speech. A real
  // sentence of six-plus words does not spend 60% of itself repeating.
  const distinct = new Set(words);
  if (words.length >= 6 && distinct.size <= Math.ceil(words.length * 0.4)) return 'loop';

  // Our own voice, back through the mic. Needs five words AND near-total
  // containment: a driver echoing a phrase back as a genuine question
  // ("box this lap?") is short, and must survive.
  //
  // Compared on stems, because the mic never hears us cleanly: we speak "One
  // minute remaining in session" and whisper writes back "1.1 minutes
  // remaining in session." — digits for words and a stray plural.
  if (Array.isArray(spoken) && words.length >= 5) {
    const stems = (ws) => new Set(ws.map(stem));
    const mine = stems([...distinct]);
    for (const line of spoken) {
      const said = stems(norm(line).split(/\s+/).filter(Boolean));
      if (!said.size) continue;
      let hit = 0;
      for (const w of mine) if (said.has(w)) hit++;
      if (hit / mine.size >= 0.7) return 'echo';
    }
  }

  // One word, and the radio has never heard of it. Two-plus words always go
  // through: they carry enough for the model to route honestly.
  if (words.length === 1 && !GRAMMAR_VOCAB.has(words[0]) && !QUESTION_WORDS.has(words[0]) && !/^\d+$/.test(words[0])) {
    return 'noword';
  }
  return null;
}

/**
 * @param {string} scriptPath
 * @param {object} [env]
 * @param {{onStderr?: (line: string) => void}} [opts]  read stderr line by
 *        line instead of discarding it — the listener's last words are the
 *        only record of why it stopped
 */
function spawnPs(scriptPath, env, opts) {
  const onStderr = opts && opts.onStderr;
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
    stdio: ['pipe', 'pipe', onStderr ? 'pipe' : 'ignore'],
    env: { ...process.env, ...(env || {}) },
    windowsHide: true,
  });
  if (onStderr && child.stderr) {
    child.stderr.on('error', () => {});
    require('node:readline')
      .createInterface({ input: child.stderr })
      .on('line', (line) => {
        const t = line.trim();
        if (t) onStderr(t);
      });
  }
  // A sidecar that can't start (or dies mid-write) must never take the app
  // down with it — antivirus blocking is a live possibility for everything
  // this module spawns, and an unhandled 'error' event kills the main
  // process. Callers layer their own messaging on top of these.
  child.on('error', () => {});
  child.stdin.on('error', () => {});
  return child;
}

/**
 * Fold voice-mics.ps1's test-mode lines into a result. `add(line)` returns
 * the level to show for a LEVEL line, else null; `result(runError)` is the
 * verdict. Pure, so the protocol is tested without a microphone.
 */
function foldMicTest() {
  let peak = 0;
  let speech = false;
  let picked = null;
  let problem = null;
  const clamp = (v) => Math.max(0, Math.min(100, Number(v) || 0));
  return {
    add(line) {
      const [kind, a, b, c] = String(line).split('\t');
      if (kind === 'LEVEL') {
        const n = clamp(a);
        peak = Math.max(peak, n);
        return n;
      }
      if (kind === 'SPEECH') speech = true;
      else if (kind === 'MIC') picked = { source: a || 'default', name: b || '', why: c || '' };
      else if (kind === 'NOMIC' || kind === 'MICERR') problem = a || 'the microphone would not open';
      else if (kind === 'DONE') {
        peak = Math.max(peak, clamp(a));
        speech = speech || b === '1';
      }
      return null;
    },
    result(runError) {
      if (problem) return { ok: false, error: problem };
      if (!picked) return { ok: false, error: runError || 'the test did not start' };
      return { ok: true, peak, speech, ...picked };
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  The service                                                                */
/* -------------------------------------------------------------------------- */

const LISTEN_WINDOW_SEC = 6;
const MIN_CONFIDENCE = 0.82;

/** The device scan is a sub-second PowerShell; past this it is wedged. */
const MIC_SCAN_TIMEOUT_MS = 15_000;
/** How long "Test mic" listens. Long enough for "radio check, one two". */
const MIC_TEST_SECONDS = 4;
/**
 * Said over the radio when a press finds no working microphone — the driver
 * is in the car, not looking at the panel. Short, and points at the fix.
 */
const MIC_DOWN_LINE = "Can't hear you. Check the microphone on the Engineer tab.";

/**
 * How a push-to-talk press ENDED — one counter per outcome, through the app's
 * feature-usage store as `action:engineer.outcome.<kind>` (slugs registered in
 * control-panel/feature-catalog.js, so a zero still shows on the admin Usage
 * pane). Counters only, never words: the transcript stays on the PC.
 *
 * Why: of 106 presses across 13 drivers (2026-09-06 →), 22 reached the
 * engineer_calls log. The other 84 — Tier-1 answers, local "Say again?",
 * signed-out, not-entitled — were invisible.
 *
 * Exactly ONE terminal outcome per press that reached the microphone:
 *   tier1           answered from the phrase list (SAPI, or whisper → list)
 *   position        a positional Tier-1 answer (the position hook calls
 *                   noteOutcome('position') itself)
 *   noise           whisper heard a loop / echo / stray word / too-short text
 *   none            nothing usable heard → local "Say again?"
 *   cloud-ok        the pit wall answered
 *   cloud-sayagain  the pit wall answered "Say again?"
 *   cloud-fail      no answer: offline, timeout, 5xx, empty reply
 *   signed-out      Tier 2 needs an account
 *   not-entitled    Tier 2 refused: no active subscription (HTTP 403)
 *   budget          the month's free-form allotment is spent
 *   no-telemetry    no live frame to put a question against
 *   not-ready       pressed while the engineer or microphone was down
 *   no-mic          the listener was up but no microphone would open
 *                   (privacy switch, device gone, exclusive mode) — split
 *                   out of not-ready on 2026-10-23 so the field can say how
 *                   often "no microphone" is really happening
 * Markers, counted alongside a terminal outcome:
 *   rejected              SAPI rejected the utterance but kept its audio
 *   rejected-transcribed  …and whisper made words of it
 *   no-dictation          once per session: Windows dictation is missing,
 *                         so free-form questions ride on rejected audio
 */
const ENGINEER_OUTCOMES = [
  'tier1',
  'position',
  'noise',
  'none',
  'cloud-ok',
  'cloud-sayagain',
  'cloud-fail',
  'signed-out',
  'not-entitled',
  'budget',
  'no-telemetry',
  'not-ready',
  'no-mic',
  'rejected',
  'rejected-transcribed',
  'no-dictation',
];
const OUTCOME_SLUG_PREFIX = 'action:engineer.outcome.';

/**
 * How long one of our own spoken lines stays a candidate for echo detection.
 * Piper takes a couple of seconds to speak a sentence and the listen window is
 * six, so a line the mic caught can only be this recent.
 */
const ECHO_WINDOW_MS = 20_000;

/** Requires a compiled module from dist/, or null when unavailable. */
// The microphone rules the panel also runs (ids, scan parsing, wording).
const MIC = require('./control-panel/mic-picker');

function tryRequire(rel) {
  try {
    return require(path.join(__dirname, '..', 'dist', rel));
  } catch {
    return null;
  }
}

class EngineerService {
  /**
   * @param {object} opts
   * @param {string} opts.dir       download dir, e.g. <userData>/piper
   * @param {string} [opts.whisperDir]  STT download dir, e.g. <userData>/whisper
   * @param {string} [opts.bundledDir]  installer-shipped piper, e.g. <resources>/piper
   * @param {string} [opts.bundledWhisperDir]  installer-shipped whisper
   * @param {string} [opts.sidecarsDir]  the signed .ps1 sidecars — <resources>/sidecars packaged, electron/sidecars in dev
   * @param {() => object} opts.loadSettings
   * @param {(payload: object) => void} [opts.onStatus]
   * @param {(body: object) => Promise<object>} [opts.cloudAsk]
   * @param {() => Promise<object>} [opts.cloudBudget]
   * @param {(id: string, rating: string) => Promise<object>} [opts.cloudRate]
   * @param {(slug: string) => void} [opts.noteUsage]  feature-usage counter
   *        (main injects featureUsage.feature); see {@link ENGINEER_OUTCOMES}
   */
  constructor(opts) {
    this.dir = opts.dir;
    this.whisperDir = opts.whisperDir || path.join(this.dir, '..', 'whisper');
    this.bundledDir = opts.bundledDir || null;
    this.bundledWhisperDir = opts.bundledWhisperDir || null;
    this.sidecarsDir = opts.sidecarsDir || path.join(__dirname, 'sidecars');
    this.loadSettings = opts.loadSettings;
    this.onStatus = opts.onStatus || (() => {});
    this.cloudAsk = opts.cloudAsk || null;
    this.cloudBudget = opts.cloudBudget || null;
    this.cloudRate = opts.cloudRate || null;
    this.noteUsage = opts.noteUsage || null;
    // One line per microphone event into the app's diagnostics log (main
    // injects stalls.log — the log "Report a problem" attaches).
    this.log = opts.log || (() => {});
    // Live input level while "Test mic" runs: { level } … { level: 0, done }.
    this.onMicLevel = opts.onMicLevel || (() => {});
    this.radioFx = require('./radio-fx');
    this.commandsMod = tryRequire('telemetry/engineerCommands.js');
    this.triggersMod = tryRequire('telemetry/triggers.js');
    this.phrasesMod = tryRequire('telemetry/engineerPhrases.js');
    this.summaryMod = tryRequire('telemetry/engineerSummary.js');
    // The driver's name, said now and then (driverAddress.ts): the start, a
    // place, a PB, the flag, the odd reply. No name saved = the radio as before.
    this.addressMod = tryRequire('telemetry/driverAddress.js');
    this.address = this.addressMod ? new this.addressMod.DriverAddress() : null;
    // The live practice coach's questions (liveCoachVoice.ts). The snapshot
    // comes from the live-coach service via setLiveCoachSnapshot(); none →
    // the coach is not live and its questions say so.
    this.coachVoiceMod = tryRequire('telemetry/liveCoachVoice.js');
    this.liveCoachSnapshot = null;
    // The radio gate: when a proactive line may start (straights, urgency,
    // the one held line). Missing dist → the old brake/alongside rule.
    this.gateMod = tryRequire('telemetry/radioGate.js');
    this.radioGate = this.gateMod ? new this.gateMod.RadioGate() : null;
    // "Keep quiet" from the driver: non-urgent calls muted until "talk to me"
    // or the next session. Survives stop()/start() (a voice change) on purpose.
    this.radioQuiet = false;
    this.lastLine = null; // the last substantive line spoken — "repeat that"
    this.clock = () => Date.now(); // hold expiry; tests substitute it

    this.running = false;
    this.busy = null; // 'download:<id>' while a download runs
    this.lastError = null;
    // The background small.en fetch (ensureBetterEars): when it last started,
    // why it last failed, and when it may try again. Never surfaces as lastError.
    this.betterEars = { startedAt: 0, error: null, nextTryAt: 0 };
    this.piper = null;
    this.player = null;
    this.recognizer = null;
    this.recognizerReady = false;
    this.recognizerExited = false; // the listener process died under us
    // Which microphone the listener has, from its MIC / NOMIC / MICERR lines.
    // state: off (not running) | starting | ok | none (no mic would open).
    this.mic = { state: 'off', source: null, name: '', why: '', problem: null };
    this.listenerMicId = ''; // the choice the running listener was given
    this.lastScan = null; // the latest device scan (mic-picker parseScan)
    this.scanning = null; // in-flight scan promise — one at a time
    this.testing = null; // in-flight mic test promise — one at a time
    // The last question-and-answer, whichever tier answered it — sent with the
    // next Tier-2 ask (when recent) so "and on energy?" resolves as a follow-up.
    this.lastExchange = null; // { question, answer, atMs }
    this.ws = null;
    this.wsTimer = null;
    this.commands = this.commandsMod ? new this.commandsMod.EngineerCommands() : null;
    this.triggers = this.triggersMod
      ? new this.triggersMod.EngineerTriggers({
          practicePaceLapInterval: this.practicePaceReminderLaps(),
          catchPace: this.catchPaceSettings(),
        })
      : null;
    if (this.triggers?.setTrafficForecast) this.triggers.setTrafficForecast(this.trafficForecastOptions());
    if (this.triggers?.setIrRivalCalls) this.triggers.setIrRivalCalls(this.rivalRatings());
    this.asking = false;
    this.wavDir = null;
    this.grammarPath = null;
    this.chirpPath = null;
    this.pendingListen = null; // resolver for the in-flight LISTEN

    // The speech queue (seam 2 of the v3 plan). The player sidecar plays WAVs
    // synchronously, so it is already the serializer — what this state adds is
    // priority and staleness: an answer always speaks immediately, a readout
    // waits for a quiet channel and EXPIRES if it can't get one in time.
    this.audioInFlight = 0; // WAVs handed to the player, not yet PLAYED
    this.heldReadout = null; // { text, expiresAt } — at most one, newest wins
    this.lastFrame = null; // latest frame, for the busy-driver check
    this.replaying = false; // the feed is a replay (THE-35): say nothing
    this.saidBudgetLine = false; // degrade-to-Tier-1, once per session
    this.lastCall = null; // last Tier-2 reply, for the useful/wrong buttons
    this.budget = null; // { used, cap, remaining } from engineer_budget
    this.freeFormLive = false; // dictation grammar loaded in the recognizer
    this.notedNoDictation = false; // the no-dictation marker, once per session
    this.lastOutcome = null; // the last outcome counted — for tests and logs
  }

  /**
   * Count one push-to-talk outcome (see {@link ENGINEER_OUTCOMES}). Never
   * throws and never load-bearing: no injected counter (tests, dev harness)
   * just records it on the instance.
   */
  noteOutcome(kind) {
    this.lastOutcome = kind;
    try {
      if (this.noteUsage) this.noteUsage(OUTCOME_SLUG_PREFIX + kind);
    } catch {
      /* a counter must never break the radio */
    }
    return kind;
  }

  /* ---- assets ------------------------------------------------------------ */

  /**
   * Bundled first, downloads second. The installer ships the engine, the
   * default voice and whisper inside the package (signed — see
   * electron-builder.js) precisely so antivirus never watches this app pull
   * an unknown exe into AppData; the userData dir remains for the other
   * voices, which a driver still downloads in-app (pure model data — the
   * quarantine-bait was always the executable).
   */
  enginePath() {
    if (this.bundledDir) {
      const bundled = path.join(this.bundledDir, 'piper.exe');
      if (fs.existsSync(bundled)) return bundled;
    }
    return path.join(this.dir, 'piper.exe');
  }

  /**
   * Doubles as the download destination: when a voice is not bundled, the
   * path returned is where fetch() writes it. Only the bundled voice ever
   * resolves into the resources dir, and it can never be a download target
   * because voiceInstalled() is true for it.
   */
  modelPath(id) {
    if (this.bundledDir) {
      const bundled = path.join(this.bundledDir, `${id}.onnx`);
      if (fs.existsSync(bundled)) return bundled;
    }
    return path.join(this.dir, `${id}.onnx`);
  }

  /**
   * Where whisper lives, in priority order — bundled first, downloaded second.
   *
   * A LIST rather than one directory. v0.91 split the install in two — binaries
   * in the installer, `ggml-base.en.bin` downloaded into userData — and v0.93
   * put the model back in the package (the download was a hard dependency on
   * reaching HuggingFace, and a proxy/AV-MITM tester ended up with a mute
   * engineer). The list stays because installs from the 0.91.x era genuinely
   * hold the model in userData, and engineerStt.js resolving the engine and
   * the model independently across these roots makes every mix — all-bundled,
   * all-downloaded, one of each — read as the working install it is.
   */
  sttRoots() {
    return [this.bundledWhisperDir, this.whisperDir].filter(Boolean);
  }

  engineInstalled() {
    return fs.existsSync(this.enginePath());
  }

  voiceInstalled(id) {
    return fs.existsSync(this.modelPath(id)) && fs.existsSync(`${this.modelPath(id)}.json`);
  }

  /**
   * Every finished download is recorded here, so a later disappearance can be
   * told apart from "never downloaded" — antivirus quarantine removes files
   * without telling anyone, and the panel should say so rather than fall back
   * to "download a voice" as if nothing happened.
   */
  manifestPath() {
    return path.join(this.dir, 'installed.json');
  }

  readManifest() {
    try {
      return JSON.parse(fs.readFileSync(this.manifestPath(), 'utf8'));
    } catch {
      return { engine: false, voices: {} };
    }
  }

  recordInstalled(voiceId) {
    const m = this.readManifest();
    m.engine = m.engine || this.engineInstalled();
    m.voices = m.voices || {};
    if (voiceId && this.voiceInstalled(voiceId)) m.voices[voiceId] = true;
    try {
      fs.writeFileSync(this.manifestPath(), JSON.stringify(m));
    } catch {}
  }

  /* ---- reclaiming space -------------------------------------------------- */

  /**
   * The voices this app may delete: downloaded, into ITS OWN directory, and not
   * the one currently on the radio.
   *
   * Six voices are on offer at 63-121 MB each, and trying them is the whole
   * point of the Sample and Hear buttons — so a driver who auditions the list
   * ends up with 400 MB of models they will never hear again, and nothing ever
   * tells them or clears them. This is what the panel's "Free up space" offers.
   *
   * Two things are deliberately never listed. A voice that resolves into the
   * BUNDLED directory is part of the install, not our data — deleting it would
   * damage the package and it would come back on the next update anyway. And
   * the selected voice is never offered, even when another is downloading, so
   * the button can never leave the engineer mute.
   */
  removableVoices() {
    const settings = this.loadSettings();
    const selected = settings.engineerVoice;
    // No selected voice means there is no way to tell which one is in use, so
    // nothing is removable. Failing closed here costs a driver some disk;
    // failing open costs them their engineer mid-race.
    if (!selected) return [];
    const out = [];
    for (const v of VOICES) {
      if (v.id === selected || !this.voiceInstalled(v.id)) continue;
      const model = path.join(this.dir, `${v.id}.onnx`);
      // modelPath() resolves bundled-first, so compare against the writable
      // path directly: a voice that is only bundled has no file here.
      if (!fs.existsSync(model)) continue;
      let bytes = 0;
      for (const f of [model, `${model}.json`]) {
        try {
          bytes += fs.statSync(f).size;
        } catch {
          /* the .json is ~1 KB and may be absent — the model is the number */
        }
      }
      out.push({ id: v.id, label: v.label, bytes });
    }
    return out;
  }

  /**
   * Delete one downloaded voice. Returns the bytes freed.
   *
   * Refuses the selected voice and refuses anything outside `this.dir`, rather
   * than trusting the caller: this is a delete driven by an id that arrives
   * over IPC, and the two things it must never do are silence the engineer and
   * reach into the installed package.
   */
  removeVoice(id) {
    const target = this.removableVoices().find((v) => v.id === id);
    if (!target) throw new Error('that voice is not one this app can remove');
    const model = path.join(this.dir, `${id}.onnx`);
    fs.rmSync(model, { force: true });
    fs.rmSync(`${model}.json`, { force: true });
    const m = this.readManifest();
    if (m.voices) delete m.voices[id];
    try {
      fs.writeFileSync(this.manifestPath(), JSON.stringify(m));
    } catch {
      /* the manifest is a nicety; the delete already happened */
    }
    this.pushStatus();
    return target.bytes;
  }

  /** Every removable voice at once. Returns `{ removed, bytes }`. */
  removeUnusedVoices() {
    let bytes = 0;
    let removed = 0;
    for (const v of this.removableVoices()) {
      try {
        bytes += this.removeVoice(v.id);
        removed++;
      } catch {
        // One locked file must not abandon the rest — piper holds the SELECTED
        // voice open while it runs, and that one is not in this list anyway.
      }
    }
    return { removed, bytes };
  }

  /** True when something that finished downloading is no longer on disk. */
  vanished(voiceId) {
    const m = this.readManifest();
    if (m.engine && !this.engineInstalled()) return true;
    return !!(voiceId && m.voices && m.voices[voiceId] && !this.voiceInstalled(voiceId));
  }

  /** The readouts preset, safe against settings written by older versions. */
  readoutsPreset() {
    const settings = this.loadSettings();
    const preset = settings.engineer && settings.engineer.readouts;
    return preset === 'off' || preset === 'standard' ? preset : 'essential';
  }

  /** "Only talk on straights" — on unless the driver turned it off. */
  onlyStraights() {
    const settings = this.loadSettings();
    return !(settings.engineer && settings.engineer.onlyStraights === false);
  }

  /** Mature radio: 'clean' unless the driver picked Banter or Savage. */
  radioTone() {
    const settings = this.loadSettings();
    const tone = settings.engineer && settings.engineer.radioTone;
    return tone === 'banter' || tone === 'savage' ? tone : 'clean';
  }

  /** What the engineer calls the driver ('' = never) — driverAddress.ts. */
  driverName() {
    const e = this.loadSettings().engineer || {};
    return this.addressMod ? this.addressMod.cleanDriverName(e.driverName) : '';
  }

  /** iRacing's new-rival call (irRivalBrief.ts): on unless switched off. */
  rivalRatings() {
    const e = this.loadSettings().engineer || {};
    return e.rivalRatings !== false;
  }

  /**
   * The addresser with the saved name loaded — or null with no name (or no
   * dist), so every caller's "no name" path is the line unchanged.
   */
  addresser() {
    if (!this.address) return null;
    this.address.setName(this.driverName());
    return this.address.name() ? this.address : null;
  }

  /**
   * A phrase-list reply, spoken — with the driver's name on the end now and
   * then (a real answer only, rate-limited with the proactive calls).
   * Returns the line as spoken.
   */
  speakAnswer(answer) {
    const text = answer && answer.text ? String(answer.text) : '';
    if (!text) return text;
    const a = this.addresser();
    const said = a ? a.answer(text, Date.now(), answer.ok !== false) : text;
    this.speak(said);
    return said;
  }

  /**
   * The lap's traffic forecast (trafficForecast.ts): on unless switched off,
   * and "clear lap" announced unless that is switched off.
   */
  trafficForecastOptions() {
    const e = this.loadSettings().engineer || {};
    return { enabled: e.trafficForecast !== false, clearLaps: e.trafficForecastClear !== false };
  }

  /** Completed laps between unchanged practice-pace reminders. */
  practicePaceReminderLaps() {
    const settings = this.loadSettings();
    return normalizePracticePaceReminderLaps(
      settings.engineer && settings.engineer.practicePaceReminderLaps,
    );
  }

  /** The catch-pace call's settings, as the trigger layer takes them. */
  catchPaceSettings() {
    const settings = this.loadSettings();
    return catchPaceSettingsOf(settings && settings.engineer);
  }

  /**
   * Apply settings that can change without rebuilding the voice pipeline.
   * The trigger's state stays intact, so changing frequency mid-practice does
   * not manufacture a new "first benchmark" call.
   */
  applyLiveSettings() {
    if (this.triggers?.setPracticePaceLapInterval) {
      this.triggers.setPracticePaceLapInterval(this.practicePaceReminderLaps());
    }
    if (this.triggers?.setCatchPace) this.triggers.setCatchPace(this.catchPaceSettings());
    if (this.triggers?.setTrafficForecast) this.triggers.setTrafficForecast(this.trafficForecastOptions());
    if (this.triggers?.setIrRivalCalls) this.triggers.setIrRivalCalls(this.rivalRatings());
    // A new microphone needs only the listener restarted, not the voice.
    if (this.running && this.micChoice().id !== this.listenerMicId) this.restartListener();
  }

  /**
   * The saved microphone: `{ id, name }`, id '' = System default. The id is
   * re-validated here as well as in sanitizeEngineer — it ends up in SAPI.
   */
  micChoice() {
    const settings = this.loadSettings();
    const e = (settings && settings.engineer) || {};
    const id = MIC.isMicId(e.micId) ? e.micId : '';
    return { id, name: id ? MIC.cleanName(e.micName) : '' };
  }

  /** Radio volume 0–100, safe against settings written by older versions. */
  volumePct() {
    const settings = this.loadSettings();
    const v = Number(settings.engineer && settings.engineer.volume);
    return Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : 100;
  }

  /**
   * The slider position as an amplitude gain. Squared, because ears are
   * logarithmic: linear amplitude leaves the top half of a slider doing almost
   * nothing and the bottom eighth doing everything. Read per clip — a volume
   * change applies to the next line spoken, no pipeline restart.
   */
  volumeGain() {
    const v = this.volumePct() / 100;
    return v * v;
  }

  /** Everything the panel needs to render the tab, as plain data. */
  status() {
    const settings = this.loadSettings();
    const selected = settings.engineerVoice;
    const removable = this.removableVoices();
    return {
      enabled: !!settings.engineerEnabled,
      readouts: this.readoutsPreset(),
      practicePaceReminderLaps: this.practicePaceReminderLaps(),
      onlyStraights: this.onlyStraights(),
      // The lap's traffic forecast and its "clear lap" half (both default on).
      trafficForecast: this.trafficForecastOptions().enabled,
      trafficForecastClear: this.trafficForecastOptions().clearLaps,
      // The live practice coach's switch (beta; the panel hides it off beta).
      liveCoach: !(settings.engineer && settings.engineer.liveCoach === false),
      // Coach v2: approach cues on/off and how many corners (1–3), for the same panel.
      liveCoachApproach: !(settings.engineer && settings.engineer.liveCoachApproach === false),
      liveCoachCorners: liveCoachCornersOf(settings.engineer),
      radioTone: this.radioTone(),
      // What the engineer calls the driver ('' = never), and iRacing's
      // new-rival call switch.
      driverName: this.driverName(),
      rivalRatings: this.rivalRatings(),
      // Catch-pace calls: { mode, minGapSec, maxGapSec, style, everyLaps }.
      catchPace: this.catchPaceSettings(),
      radioQuiet: this.radioQuiet,
      volume: this.volumePct(),
      running: this.running,
      engineInstalled: this.engineInstalled(),
      selectedVoice: selected,
      selectedInstalled: this.voiceInstalled(selected),
      busy: this.busy,
      lastError: this.lastError,
      // true/false once the listener has said which mic it has; null while
      // it is still starting (it used to read false then, and the panel
      // said "no microphone was found" for the first second of every start).
      micAvailable: this.recognizer ? (this.mic.state === 'ok' ? true : this.mic.state === 'none' ? false : null) : null,
      mic: { ...this.mic, savedId: this.micChoice().id, savedName: this.micChoice().name },
      micScan: this.lastScan,
      micTesting: !!this.testing,
      sttInstalled: stt.installed(this.sttRoots()),
      sttSmallInstalled: stt.smallInstalled(this.sttRoots()),
      sttSmallSizeMb: stt.SMALL_MODEL_MB,
      sttEars: stt.sttState(),
      betterEars: { error: this.betterEars.error, retryAt: this.betterEars.nextTryAt || null },
      freeFormLive: this.freeFormLive,
      sttSizeMb: stt.MODEL_MB,
      lastCall: this.lastCall,
      budget: this.budget,
      // Computed once and read twice below: removableVoices() stats the disk
      // per voice, and status() is pushed on every download tick.
      removable,
      voices: VOICES.map((v) => ({
        ...v,
        sampleUrl: sampleUrl(v.id),
        installed: this.voiceInstalled(v.id),
        selected: v.id === selected,
        removable: removable.some((r) => r.id === v.id),
      })),
      grammar: GRAMMAR,
    };
  }

  pushStatus() {
    this.onStatus(this.status());
  }

  /**
   * Download the engine (if missing) and one voice, with progress from the
   * growing file against the known size — curl -sS is silent, so progress is
   * read off the filesystem once a second rather than parsed from a bar.
   */
  async download(voiceId) {
    const voice = VOICES.find((v) => v.id === voiceId);
    if (!voice) throw new Error(`unknown voice: ${voiceId}`);
    if (this.busy) throw new Error('another download is already running');
    this.busy = `download:${voiceId}`;
    this.lastError = null;
    this.pushStatus();
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (!this.engineInstalled()) {
        const zip = path.join(this.dir, 'piper.zip');
        await this.fetch(PIPER_ZIP, zip, 23, voiceId);
        // The zip contains a piper/ folder; extract to a staging dir and lift
        // the contents up so the engine lands flat in this.dir.
        const staging = path.join(this.dir, '_extract');
        fs.rmSync(staging, { recursive: true, force: true });
        await new Promise((resolve, reject) => {
          execFile(
            'powershell.exe',
            ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${staging}' -Force`],
            (err) => (err ? reject(err) : resolve()),
          );
        });
        for (const f of fs.readdirSync(path.join(staging, 'piper'))) {
          fs.renameSync(path.join(staging, 'piper', f), path.join(this.dir, f));
        }
        fs.rmSync(staging, { recursive: true, force: true });
        fs.rmSync(zip, { force: true });
      }
      if (!this.voiceInstalled(voiceId)) {
        const base = `${HF_BASE}/${voicePath(voiceId)}/${voiceId}`;
        await this.fetch(`${base}.onnx`, this.modelPath(voiceId), voice.sizeMb, voiceId);
        await this.fetch(`${base}.onnx.json`, `${this.modelPath(voiceId)}.json`, 1, voiceId);
      }
      this.recordInstalled(voiceId);
    } catch (err) {
      this.lastError = `Download failed: ${err.message}`;
      throw err;
    } finally {
      this.busy = null;
      this.pushStatus();
    }
  }

  /** One-time whisper.cpp + base.en download (~148 MB). Same progress bar as a voice. */
  async downloadStt() {
    if (this.busy) throw new Error('another download is already running');
    this.busy = 'download:stt';
    this.lastError = null;
    this.pushStatus();
    try {
      // The bundled binaries count: only what is genuinely missing is fetched.
      await stt.download(this.whisperDir, this.fetch.bind(this), 'stt', this.bundledWhisperDir);
    } catch (err) {
      this.lastError = `Download failed: ${err.message}`;
      throw err;
    } finally {
      this.busy = null;
      this.pushStatus();
    }
  }

  /**
   * The optional `small.en` accuracy upgrade (~466 MB). Once on disk it is
   * preferred automatically for every transcription — there is no toggle to
   * remember, exactly like a downloaded voice.
   *
   * `quiet` is the background path (see ensureBetterEars): a failure is kept
   * on `betterEars.error` for the status line instead of `lastError`, which
   * the panel renders as a warning banner — the driver did not ask for this
   * download, so it must never nag when it cannot happen.
   */
  async downloadSttSmall({ quiet = false } = {}) {
    if (this.busy) throw new Error('another download is already running');
    this.busy = 'download:stt-small';
    if (!quiet) this.lastError = null;
    this.betterEars.error = null;
    this.pushStatus();
    try {
      // Resumable: 466 MB over a home connection WILL be interrupted now and
      // then, and a `.part` that survived is bytes nobody should pay for twice.
      const resumable = (url, dest, mb, id) => this.fetch(url, dest, mb, id, { resume: true });
      await stt.downloadSmall(this.whisperDir, resumable, 'stt-small');
      this.betterEars.nextTryAt = 0;
    } catch (err) {
      if (quiet) {
        this.betterEars.error = `Download failed: ${err.message}`;
        this.betterEars.nextTryAt = Date.now() + BETTER_EARS_RETRY_MS;
      } else {
        this.lastError = `Download failed: ${err.message}`;
      }
      throw err;
    } finally {
      this.busy = null;
      this.pushStatus();
    }
  }

  /**
   * Fetch "better ears" (`small.en`) in the background, without being asked.
   *
   * v0.95.0 shipped it behind a Download button in the Engineer tab, and a
   * button is exactly what drivers miss — while a 466 MB file has no business
   * in the installer either (it would double every release AND the two copies
   * the updater parks per machine). So the app fetches it itself, once, the
   * first time the engineer is enabled on a machine without it, and the
   * standard model keeps answering until the sharper one lands: findModel
   * prefers `small.en` the moment the file is whole, no restart needed.
   *
   * Returns at once with the reason it did or did not start; the download
   * itself runs detached and is never awaited by a caller — startup, a
   * settings change and the on-track watcher all call this and none of them
   * may block on a network the driver might not even have. Failure is quiet
   * (status line, not a banner) and retried after a backoff, or next launch.
   *
   * `onTrack` defers it: whoever is lapping does not need 466 MB competing
   * with the sim's own traffic. The off-track transition calls again.
   */
  ensureBetterEars({ onTrack = false } = {}) {
    const rootsNow = this.sttRoots();
    if (stt.smallInstalled(rootsNow)) return 'installed';
    // Only on top of a working base install: the engine ships bundled, but a
    // 0.91.x-era machine that never fetched base.en has nothing to upgrade.
    if (!stt.installed(rootsNow)) return 'no-base';
    if (this.busy) return 'busy';
    if (onTrack) return 'on-track';
    if (Date.now() < this.betterEars.nextTryAt) return 'backoff';
    this.betterEars.startedAt = Date.now();
    // Detached on purpose — see above. downloadSttSmall records the outcome.
    this.downloadSttSmall({ quiet: true }).catch(() => {});
    return 'started';
  }

  /**
   * Stream a URL to a .part file, promoted on success; progress via file size.
   * In-process fetch (redirects followed) rather than shelling out to
   * curl.exe — an app spawning curl to pull files is another behaviour
   * antivirus heuristics score against, and this needs nothing curl has.
   * Chromium's stack first, Node's as the fallback — see fetchStacks().
   */
  async fetch(url, dest, sizeMb, voiceId, { resume = false } = {}) {
    const part = `${dest}.part`;
    // A surviving .part is only worth keeping when the caller asked to resume;
    // every other download starts clean, as it always has.
    let have = 0;
    if (resume) {
      try {
        have = fs.statSync(part).size;
      } catch {
        have = 0;
      }
    } else {
      fs.rmSync(part, { force: true });
    }
    const poll = setInterval(() => {
      try {
        const mb = fs.statSync(part).size / 1e6;
        this.onStatus({ ...this.status(), progress: { voiceId, mb: Math.round(mb), totalMb: sizeMb } });
      } catch {
        /* not created yet */
      }
    }, 1000);
    try {
      // A stack that cannot CONNECT is worth trying past (a proxy the other
      // stack knows about, a certificate store the other one trusts); an HTTP
      // status is a real answer from the real server and is final.
      let res = null;
      let connectErr = null;
      const headers = have > 0 ? { Range: `bytes=${have}-` } : {};
      for (const stack of fetchStacks()) {
        try {
          res = await stack.fetch(url, { redirect: 'follow', headers });
          break;
        } catch (err) {
          connectErr = err;
        }
      }
      if (!res) throw connectErr;
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      // 206 = the server honoured the Range and the .part is appended to. A
      // 200 to a ranged request means "here is the whole file" (a CDN that
      // ignores ranges, or a part it cannot place) and the part starts over.
      const append = have > 0 && res.status === 206;
      const { Readable } = require('node:stream');
      const { pipeline } = require('node:stream/promises');
      await pipeline(
        Readable.fromWeb(res.body),
        fs.createWriteStream(part, { flags: append ? 'a' : 'w' }),
      );
      fs.renameSync(part, dest);
    } catch (err) {
      // A resumable part is the next attempt's head start; anything else is
      // a half-file nothing will ever read.
      if (!resume) fs.rmSync(part, { force: true });
      throw new Error(`download: ${describeFetchError(err)}`);
    } finally {
      clearInterval(poll);
    }
  }

  /* ---- lifecycle ----------------------------------------------------------- */

  /**
   * Bring the whole pipeline up against the app's own server port. Idempotent;
   * a change of voice or port goes through stop() + start().
   */
  async start(port) {
    if (this.running) return;
    const settings = this.loadSettings();
    const voice = settings.engineerVoice;
    if (!this.commands) throw new Error('telemetry build missing (dist/)');
    if (!this.engineInstalled() || !this.voiceInstalled(voice)) {
      throw new Error('voice not downloaded yet');
    }
    this.lastError = null;
    this.wavDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'apex-engineer-'));
    this.grammarPath = path.join(this.wavDir, 'grammar.json');
    fs.writeFileSync(this.grammarPath, JSON.stringify(GRAMMAR));

    // Player first, then Piper feeding it through the radio channel. The
    // player's PLAYED lines are the speech queue's clock: each one frees the
    // channel, which is when a held readout gets its (only) second chance.
    this.player = spawnPs(path.join(this.sidecarsDir, PLAYER_SIDECAR));
    const player = this.player;
    player.on('error', (err) => this.player === player && this.onChildError('audio player', err));
    require('node:readline')
      .createInterface({ input: this.player.stdout })
      .on('line', (line) => {
        if (!line.includes('PLAYED')) return;
        this.audioInFlight = Math.max(0, this.audioInFlight - 1);
        this.pumpHeldReadout();
      });
    this.piper = spawn(this.enginePath(), ['-m', this.modelPath(voice), '--output_dir', this.wavDir], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const piperChild = this.piper;
    this.piper.on('error', (err) => this.piper === piperChild && this.onChildError('voice engine', err));
    this.piper.stdin.on('error', () => {});
    require('node:readline')
      .createInterface({ input: this.piper.stdout })
      .on('line', (line) => {
        const wav = line.trim();
        if (!wav) return;
        let out = wav;
        try {
          out = wav.replace(/\.wav$/i, '.radio.wav');
          this.radioFx.radioify(wav, out, this.volumeGain());
          fs.rmSync(wav, { force: true });
        } catch {
          out = wav; // dry beats silent
        }
        if (this.player && this.player.stdin.writable) {
          this.audioInFlight++;
          this.player.stdin.write(out + '\n');
        }
      });
    // Identity-guarded: a voice change is stop() + start(), and the OLD
    // engine's exit lands on the event loop only after the new one is already
    // running. Without the guard that late exit read as "the engine died" and
    // stopped the pipeline it had just been replaced by — the engineer went
    // silent on every voice change until the app was restarted (field
    // report, 2026-08-28), and push-to-talk answered "not running".
    const piper = this.piper;
    piper.on('exit', () => {
      if (this.piper !== piper) return; // an engine we already replaced
      if (this.running) {
        this.lastError = 'The voice engine stopped unexpectedly.';
        this.stop();
        this.pushStatus();
      }
    });

    // Ears: resident but deaf until a LISTEN command (push-to-talk).
    this.notedNoDictation = false;
    this.spawnListener();

    // A short "channel open" chirp for the press, generated once: two quick
    // square-ish beeps, run through the same radio channel as everything else.
    this.chirpPath = path.join(this.wavDir, 'chirp.wav');
    this.makeChirp(this.chirpPath);

    this.saidBudgetLine = false;
    this.connectWs(port);
    this.running = true;
    this.pushStatus();
    void this.refreshBudget();
    // Load the whisper model now, not on the first question (engineerStt.warm).
    stt.warm(this.sttRoots());
  }

  /**
   * Spawn the listener sidecar on the saved microphone. Dictation is
   * re-learned from THIS sidecar's DICTOK line, never carried over.
   */
  spawnListener() {
    const { id } = this.micChoice();
    this.listenerMicId = id;
    this.freeFormLive = false;
    this.recognizerReady = false;
    this.recognizerMissing = false;
    this.recognizerExited = false;
    this.mic = { state: 'starting', source: null, name: '', why: '', problem: null };
    const stderrTail = [];
    const child = spawnPs(
      path.join(this.sidecarsDir, RECOGNIZER_SIDECAR),
      {
        APEX_ENGINEER_GRAMMAR: this.grammarPath,
        APEX_ENGINEER_WAVDIR: this.wavDir,
        APEX_ENGINEER_MIC: id,
      },
      {
        onStderr: (line) => {
          stderrTail.push(line);
          if (stderrTail.length > 6) stderrTail.shift();
        },
      },
    );
    this.recognizer = child;
    child.on('error', (err) => this.recognizer === child && this.onChildError('listener', err));
    require('node:readline')
      .createInterface({ input: child.stdout })
      .on('line', (line) => this.recognizer === child && this.onRecognizerLine(line));
    // Same guard as the engine: a replaced listener's exit must not mark the
    // new listener's microphone "not ready" after its READY line landed.
    child.on('exit', (code) => {
      if (this.recognizer !== child) return;
      this.recognizerReady = false;
      this.recognizerExited = true;
      if (!this.running) return;
      // It no longer exits over a microphone, so this is news: keep its last
      // words (PowerShell's stderr) for the log, and free a waiting press.
      this.log(`listener exited code=${code}${stderrTail.length ? ` stderr: ${stderrTail.join(' / ')}` : ''}`);
      this.mic = { ...this.mic, state: 'none', problem: this.mic.problem || 'the listener stopped' };
      if (this.pendingListen) {
        const resolve = this.pendingListen;
        this.pendingListen = null;
        resolve({ kind: 'MICERR', error: this.mic.problem });
      }
      this.pushStatus();
    });
  }

  /**
   * Replace the listener — a new microphone was picked, or the old process
   * died. The voice and the player keep running; a press in flight ends now.
   */
  restartListener() {
    if (!this.running) return;
    const old = this.recognizer;
    if (this.pendingListen) {
      const resolve = this.pendingListen;
      this.pendingListen = null;
      resolve({ kind: 'NONE' });
    }
    this.spawnListener();
    try {
      if (old) old.kill();
    } catch {}
    this.pushStatus();
  }

  stop() {
    this.running = false;
    for (const p of [this.piper, this.player, this.recognizer]) {
      try {
        if (p) p.kill();
      } catch {}
    }
    this.piper = this.player = this.recognizer = null;
    this.recognizerReady = false;
    this.recognizerExited = false;
    this.mic = { state: 'off', source: null, name: '', why: '', problem: null };
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    if (this.wsTimer) clearTimeout(this.wsTimer);
    this.wsTimer = null;
    if (this.pendingListen) {
      this.pendingListen({ kind: 'NONE' });
      this.pendingListen = null;
    }
    this.asking = false;
    if (this.commands) this.commands.reset();
    if (this.triggers) this.triggers.reset();
    this.audioInFlight = 0;
    this.heldReadout = null;
    this.lastFrame = null;
    if (this.radioGate) this.radioGate.reset();
    this.saidBudgetLine = false;
    stt.release();
    if (this.wavDir) fs.rmSync(this.wavDir, { recursive: true, force: true });
    this.wavDir = null;
  }

  /**
   * A resident child that never came up (ENOENT/EACCES — the binary blocked
   * or quarantined, most likely by antivirus) emits 'error' with no 'exit' to
   * follow. Fold it into the same degrade-to-silence path as everything else:
   * stop the pipeline, tell the panel what happened, keep the app alive.
   */
  onChildError(what, err) {
    if (!this.running) return;
    const detail = err && (err.code || err.message) ? ` (${err.code || err.message})` : '';
    this.lastError =
      `The ${what} couldn't start${detail}. Antivirus software may have ` +
      'blocked or removed it — restore it from quarantine, or re-download the voice.';
    this.stop();
    this.pushStatus();
  }

  connectWs(port) {
    if (!this.running && this.ws === null && this.piper === null) return; // stopped
    const WebSocket = require('ws');
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws = ws;
    ws.on('message', (data) => {
      try {
        this.handleFrame(JSON.parse(data));
      } catch {}
    });
    ws.on('error', () => {});
    ws.on('close', () => {
      if (!this.running) return;
      this.wsTimer = setTimeout(() => this.connectWs(port), 3000);
    });
  }

  /**
   * One telemetry frame off the /ws stream (already parsed). Its own method so
   * scripts/replay-engineer-radio.js drives the exact path the app runs.
   */
  handleFrame(frame) {
    if (!frame || !frame.session) return;
    // A replay on screen (THE-35) is a past race nobody is driving: the
    // engineer neither calls it nor answers questions against it. The
    // trigger engine still sees the frame so it can drop its levels and
    // prime afresh when the live session comes back (it returns null).
    if (frame.session.replay === true) {
      if (!this.replaying && this.commands) this.commands.reset(); // no stale answers
      this.replaying = true;
      this.lastFrame = null;
      if (this.triggers) this.triggers.update(frame);
      return;
    }
    this.replaying = false;
    if (this.commands) this.commands.update(frame);
    this.observeFrame(frame);
    // Track B: the proactive readouts. `triggers.update` is the 0.24 µs
    // edge detector — it returns null on essentially every frame, so this
    // adds nothing measurable to a message handler that already parsed the
    // JSON. Everything expensive (Piper) happens only on a cue.
    if (this.triggers) {
      const cue = this.triggers.update(frame);
      if (cue) this.onCue(cue, frame);
    }
    this.pumpFuelTarget();
    this.pumpHeldReadout();
  }

  onRecognizerLine(line) {
    const [kind, a, b, c, d] = line.split('\t');
    if (kind === 'READY') {
      this.recognizerReady = true;
      this.pushStatus();
      return;
    }
    if (kind === 'DICTOK') {
      // Windows' dictation engine loaded — free-form questions can be caught
      // in the same listen as the phrase list. Absent on stripped-down
      // Windows installs; Tier 1 is unaffected either way.
      this.freeFormLive = true;
      this.pushStatus();
      return;
    }
    if (kind === 'ENGINE') {
      // ENGINE<tab>culture<tab>english|other — the sidecar now picks an
      // ENGLISH recogniser whatever Windows' display language is (Hungarian
      // field report, 2026-12). 'other' = no English one installed: every
      // question goes through whisper instead of the phrase list.
      this.recognizerCulture = a || '';
      this.recognizerEnglish = b === 'english';
      this.log(`listener language ${this.recognizerCulture}${this.recognizerEnglish ? '' : ' (no English recogniser; whisper hears everything)'}`);
      return;
    }
    if (kind === 'NOENGLISH') {
      this.recognizerMissing = true;
      return;
    }
    if (kind === 'ERROR') {
      // The grammar would not load — the one failure the listener still
      // exits on. Microphone trouble arrives as NOMIC / MICERR instead.
      this.recognizerReady = false;
      this.lastError = this.recognizerMissing
        ? NO_RECOGNISER_HELP
        : `The listener couldn't start: ${a}`;
      this.log(`listener error: ${a}`);
      this.pushStatus();
      return;
    }
    if (kind === 'MIC') {
      // MIC<tab>picked|default|fallback<tab>device name<tab>why (fallback)
      const next = { state: 'ok', source: a || 'default', name: b || '', why: c || '', problem: null };
      if (this.mic.state !== 'ok' || this.mic.source !== next.source || this.mic.name !== next.name) {
        const saved = this.micChoice();
        this.log(
          `mic ${next.source} "${next.name}"` +
            (next.source === 'fallback'
              ? ` — saved "${saved.name}" ${next.why === 'missing' ? 'not connected' : next.why}`
              : ''),
        );
      }
      this.mic = next;
      this.pushStatus();
      return;
    }
    if (kind === 'NOMIC' || kind === 'MICERR') {
      // No microphone would open. The listener stays up and tries again on
      // the next press; MICERR is also that press's answer.
      const problem = a || 'the microphone would not open';
      if (this.mic.state !== 'none' || this.mic.problem !== problem) this.log(`mic unavailable: ${problem}`);
      this.mic = { state: 'none', source: null, name: '', why: '', problem };
      this.pushStatus();
      if (kind === 'MICERR' && this.pendingListen) {
        const resolve = this.pendingListen;
        this.pendingListen = null;
        resolve({ kind: 'MICERR', error: problem });
      }
      return;
    }
    if (this.pendingListen) {
      const resolve = this.pendingListen;
      this.pendingListen = null;
      // HEARD now carries the utterance wav too (4th field), so a
      // low-confidence grammar guess can be second-guessed by whisper instead
      // of dying — see ask().
      //
      // REJECTED (2026-10-02): speech no grammar would own — on a PC without
      // Windows dictation, every free-form question. Same shape as FREE; the
      // text is SAPI's near-worthless guess, so ask() trusts only whisper.
      //
      // A grammar name ending '~w' is the wildcard-wrapped twin of a phrase:
      // the phrase was found inside a longer sentence (see the sidecar).
      if (kind === 'HEARD') {
        const wrapped = /~w$/.test(a || '');
        const intent = wrapped ? a.slice(0, -2) : a;
        resolve({ kind, intent, wrapped, confidence: Number(b), wav: c || null, text: d || '' });
      } else if (kind === 'FREE' || kind === 'REJECTED') {
        resolve({ kind, wav: a || null, confidence: Number(b), text: c || '' });
      } else resolve({ kind: 'NONE' });
    }
  }

  /* ---- speaking ------------------------------------------------------------ */

  speak(text) {
    // Remember what we said so radioNoise can recognise our own voice coming
    // back through the driver's mic. Every line the engineer utters — Tier 1,
    // Tier 2 and the proactive callouts — funnels through here, so this is the
    // one place that sees all of it.
    this.spokenLog = (this.spokenLog || []).filter((e) => Date.now() - e.atMs < ECHO_WINDOW_MS);
    this.spokenLog.push({ text: String(text || ''), atMs: Date.now() });
    if (this.spokenLog.length > 8) this.spokenLog.shift();
    // What "repeat that" repeats: the last line with content in it — never a
    // "Say again?" or a "Copy, quiet." acknowledgement.
    if (text && !NOT_REPEATABLE.has(String(text).trim())) this.lastLine = String(text);
    if (this.piper && this.piper.stdin.writable) this.piper.stdin.write(text + '\n');
  }

  /** Lines spoken inside the echo window, newest last — for {@link radioNoise}. */
  recentlySpoken() {
    return (this.spokenLog || [])
      .filter((e) => Date.now() - e.atMs < ECHO_WINDOW_MS)
      .map((e) => e.text);
  }

  /* ---- proactive readouts (Track B) ---------------------------------------- */

  /**
   * Every frame off the stream goes through here: the busy check reads the
   * latest one, and the radio gate learns from all of them (how long the car
   * has been on a straight, where the straights are). A new session lifts the
   * driver's "keep quiet" — the panel says so.
   */
  observeFrame(frame) {
    this.lastFrame = frame;
    if (!this.radioGate || !frame) return;
    const { sessionChanged } = this.radioGate.observe(frame, Date.now());
    if (sessionChanged) {
      this.heldReadout = null; // last session's news
      if (this.radioQuiet) {
        this.radioQuiet = false;
        this.pushStatus();
      }
    }
  }

  /**
   * `true` while a proactive line would land at a bad moment. With "Only talk
   * on straights" on (the default) that is anything but a straight — braking,
   * turning, cornering load, a car alongside, the first seconds after a green
   * flag, or a straight about to end (the learned map; see radioGate.ts). Off,
   * it is the old rule: deep in the brakes or side by side. No radar block is
   * no alongside evidence, and no pedal block reads as clear, as before.
   *
   * @param {string} [text]  the line about to start — sizes the runway it needs
   * @param {number} [waitedMs]  how long it has been held — a line that has
   *        waited a few seconds takes any straight, not only a long one
   * @param {string|null} [kind]  the line's kind — an urgent one needs only a
   *        calm moment (off the brake, wheel near centre), not a straight
   */
  busyDriving(text, waitedMs, kind) {
    const frame = this.lastFrame;
    if (!frame) return false;
    if (this.radioGate) {
      return !this.radioGate.verdict(frame, { onlyStraights: this.onlyStraights(), text, waitedMs, kind }).clear;
    }
    const pedals = frame.player && frame.player.pedals;
    if (pedals && typeof pedals.brake === 'number' && pedals.brake > BUSY_BRAKE) return true;
    const radar = frame.radar;
    if (Array.isArray(radar) && radar.some((b) => b && b.alongside)) return true;
    return false;
  }

  /**
   * One cue from the trigger layer → maybe one sentence on the radio. The
   * preset gate lives here (not in the detector) so detection stats keep
   * feeding tuning whatever the driver has the dial set to.
   */
  onCue(cue, frame) {
    if (!this.running || !this.phrasesMod) return;
    const preset = this.readoutsPreset();
    if (preset === 'off') return;
    const tier = TRIGGER_TIERS[cue.kind];
    if (!tier) return; // unknown kind never speaks by accident
    if (tier === 'standard' && preset !== 'standard') return;
    // A driver who asked for quiet gets the plain line on whatever still
    // breaks through it (a penalty): they asked for less radio, not more.
    const tone = this.radioQuiet ? 'clean' : this.radioTone();
    let text = this.phrasesMod.phraseForCue(cue, frame, undefined, tone);
    const lead = cue.triggers && cue.triggers[0];
    if (!text) return;
    // The driver's name on the odd line that suits it (driverAddress.ts
    // NAMED_KINDS — never a flag, a penalty or anything to act on now). The
    // radio gate decides "keep quiet" afterwards, so a muted line can cost a
    // named slot; that only makes the name rarer.
    const a = this.addresser();
    if (a && !this.radioQuiet) text = a.cue(text, cue.kind, Date.now());
    this.sayReadout(text, { kind: cue.kind, priority: lead ? lead.priority : 0 });
  }

  /** The urgency tier of a trigger kind (radioGate.urgencyOf); 'normal' without the gate. */
  urgencyOf(kind) {
    return this.gateMod ? this.gateMod.urgencyOf(kind) : 'normal';
  }

  /** Does this kind speak through "keep quiet"? (radioGate.SAFETY_KINDS); nothing without the gate. */
  breaksQuiet(kind) {
    return !!(this.gateMod && this.gateMod.breaksQuiet && this.gateMod.breaksQuiet(kind));
  }

  /**
   * Speak a readout if the channel is free and the moment is right; otherwise
   * hold it — briefly, and only one. An URGENT kind (red flag, safety car, a
   * yellow ahead, penalty, box this lap, green flag, blue flags, traffic)
   * skips the straights rule but still waits out a braking zone or an apex;
   * everything else waits for a straight. A held line expires on its
   * urgency's budget rather than speaking late, a newer line replaces it
   * unless the held one outranks it (urgent > priority > requested > normal —
   * radioGate.ts KIND_URGENCY), the driver's question always wins (ask()
   * clears the hold), and "keep quiet" drops everything but the safety calls
   * (radioGate.ts SAFETY_KINDS: red flag, yellows, penalty, box this lap).
   *
   * Every caller passes the KIND: a line without one is routine (`normal`),
   * so a driver-requested report (fuelTargetLap) must say what it is or it
   * can be pushed off the slot by a position change on the same lap edge.
   *
   * @param {string} text
   * @param {{ kind?: string, priority?: number }} [meta]  the cue's lead trigger
   */
  sayReadout(text, meta) {
    const kind = (meta && meta.kind) || null;
    const urgency = this.urgencyOf(kind);
    if (this.radioQuiet && !this.breaksQuiet(kind)) return; // the driver asked for quiet
    const channelFree = !this.asking && this.audioInFlight === 0;
    if (channelFree && !this.busyDriving(text, undefined, kind)) {
      this.speak(text);
      return;
    }
    const now = this.clock();
    // A traffic call's gap is frozen into its words when phrased, so it may
    // wait only a moment for the channel (HOLD_BUDGET_BY_KIND); every other
    // line takes its urgency's budget.
    const byKind = this.gateMod && this.gateMod.HOLD_BUDGET_BY_KIND && kind ? this.gateMod.HOLD_BUDGET_BY_KIND[kind] : undefined;
    const budget = byKind !== undefined ? byKind : this.gateMod ? this.gateMod.HOLD_BUDGET_MS[urgency] : READOUT_HOLD_MS;
    const line = {
      text,
      kind,
      urgency,
      priority: (meta && Number(meta.priority)) || 0,
      heldAtMs: now,
      expiresAt: now + budget,
    };
    this.heldReadout = this.gateMod ? this.gateMod.keepHeld(this.heldReadout, line) : line;
  }

  /**
   * A pit call or message sent from a phone (companion-cloud.js). Under the
   * same rules as every readout: silent with the engineer off, the readouts
   * dial at Quiet or "keep quiet" on, and it waits for a straight.
   *
   * @param {string} text
   * @param {'pitCall'|'teamMessage'} kind
   */
  sayFromPitWall(text, kind) {
    if (!text || !this.running || this.readoutsPreset() === 'off') return;
    this.sayReadout(text, { kind, priority: 0 });
  }

  /**
   * The fuel-saving target's per-lap line (fuelTarget.ts), if a lap just
   * completed with one live. Same preset gate as {@link onCue} under the
   * `fuelTargetLap` tier, then the same busy/hold path as every readout.
   */
  pumpFuelTarget() {
    const c = this.commands;
    const line = c && typeof c.takeFuelTargetReport === 'function' ? c.takeFuelTargetReport() : null;
    if (!line || !this.running) return;
    const preset = this.readoutsPreset();
    const tier = TRIGGER_TIERS.fuelTargetLap;
    if (preset === 'off' || !tier || (tier === 'standard' && preset !== 'standard')) return;
    // The driver asked for it: 'requested' urgency, so routine race story
    // landing on the same lap edge cannot take its held slot (radioGate.ts).
    this.sayReadout(line, { kind: 'fuelTargetLap', priority: 0 });
  }

  /**
   * A proactive line from outside the trigger layer (the live practice coach,
   * electron/live-coach.js), through the same preset gate as {@link onCue}
   * — its kind's TRIGGER_TIERS tier against the readouts dial — and then the
   * same busy/hold path as every readout. A kind missing from the table never
   * speaks. Returns whether the line was handed on (spoken or held).
   *
   * @param {string} text
   * @param {{ kind: string, priority?: number }} meta
   */
  sayTiered(text, meta) {
    if (!this.running || !text) return false;
    const kind = meta && meta.kind;
    const tier = kind ? TRIGGER_TIERS[kind] : undefined;
    const preset = this.readoutsPreset();
    if (preset === 'off' || !tier || (tier === 'standard' && preset !== 'standard')) return false;
    this.sayReadout(text, { kind, priority: (meta && Number(meta.priority)) || 0 });
    return true;
  }

  /** Forget a held line of one of these kinds (the live coach leaving practice). */
  dropHeld(kinds) {
    if (this.heldReadout && Array.isArray(kinds) && kinds.includes(this.heldReadout.kind)) this.heldReadout = null;
  }

  /**
   * "Save one lap" / "fuel target" / "stop saving" — parsed off the words
   * (the lap count is a number, not a phrase). Speaks and returns the ask()
   * result when the words were a fuel-target request, else null.
   */
  answerFuelTarget(text) {
    const c = this.commands;
    const answer = c && typeof c.askFuelTarget === 'function' ? c.askFuelTarget(text) : null;
    if (!answer) return null;
    this.speak(answer.text);
    this.lastExchange = { question: text, answer: answer.text, atMs: Date.now() };
    return { ok: true, outcome: this.noteOutcome('tier1') };
  }

  /**
   * The live practice coach's snapshot source: main.js passes
   * `() => liveCoach.snapshot()` (a LiveCoachSnapshot, or null when no
   * practice session with the coach on is running). Anything but a function
   * clears it.
   */
  setLiveCoachSnapshot(fn) {
    this.liveCoachSnapshot = typeof fn === 'function' ? fn : null;
  }

  /**
   * "How was that lap", "where am I losing time", "what about corner seven"
   * — the live coach's questions (liveCoachVoice.ts), answered before the
   * phrase list for coach-question words only. Speaks and returns the ask()
   * result, or null when the words are not a coach question or the coach
   * has no answer (then the caller goes on as before). A snapshot source that
   * throws is the coach not being live, never a dead press.
   */
  answerCoach(text) {
    const m = this.coachVoiceMod;
    if (!m || typeof m.answerCoachQuestion !== 'function') return null;
    if (typeof m.coachQuestionOf === 'function' && !m.coachQuestionOf(text)) return null;
    let snap = null;
    try {
      snap = this.liveCoachSnapshot ? this.liveCoachSnapshot() || null : null;
    } catch {
      snap = null;
    }
    let answer = null;
    try {
      answer = m.answerCoachQuestion(text, snap);
    } catch (err) {
      this.log(`[engineer] coach answer failed: ${err && err.message}`);
      answer = null;
    }
    if (!answer) return null;
    this.speak(answer);
    this.lastExchange = { question: text, answer, atMs: Date.now() };
    return { ok: true, outcome: this.noteOutcome('tier1') };
  }

  /** Re-check the one held readout — rides the frame stream and PLAYED lines. */
  pumpHeldReadout() {
    const held = this.heldReadout;
    if (!held) return;
    if (this.clock() > held.expiresAt) {
      this.heldReadout = null; // stale — dropped, never spoken late
      return;
    }
    if (this.radioQuiet && !this.breaksQuiet(held.kind)) {
      this.heldReadout = null;
      return;
    }
    if (this.asking || this.audioInFlight > 0) return;
    if (this.busyDriving(held.text, this.clock() - held.heldAtMs, held.kind)) return;
    this.heldReadout = null;
    this.speak(held.text);
  }

  /**
   * The driver's radio controls (push-to-talk, Tier 1, local): "keep quiet",
   * "talk to me", "repeat that". Each answers at once — the driver asked.
   * Returns the line spoken.
   */
  radioControl(intent) {
    if (intent === 'radioCheck') {
      this.speak(RADIO_ACKS.radioCheck);
      return RADIO_ACKS.radioCheck;
    }
    if (intent === 'radioQuiet' || intent === 'radioTalk') {
      const quiet = intent === 'radioQuiet';
      this.radioQuiet = quiet;
      if (quiet && this.heldReadout && !this.breaksQuiet(this.heldReadout.kind)) this.heldReadout = null;
      this.speak(RADIO_ACKS[intent]);
      this.pushStatus();
      return RADIO_ACKS[intent];
    }
    const line = this.lastLine || NOTHING_TO_REPEAT;
    this.speak(line);
    return line;
  }

  /** Two rising beeps through the radio band — "channel open, go ahead". */
  makeChirp(dest) {
    const rate = 22050;
    const seg = Math.round(rate * 0.055);
    const gap = Math.round(rate * 0.03);
    const samples = new Float64Array(seg + gap + seg);
    for (let i = 0; i < seg; i++) {
      const env = Math.sin((Math.PI * i) / seg);
      samples[i] = 0.4 * env * Math.sign(Math.sin((2 * Math.PI * 880 * i) / rate));
      samples[seg + gap + i] = 0.4 * env * Math.sign(Math.sin((2 * Math.PI * 1245 * i) / rate));
    }
    this.radioFx.writeWav(dest, rate, this.radioFx.processSamples(samples, rate));
  }

  playChirp() {
    if (!this.chirpPath || !this.player || !this.player.stdin.writable) return;
    // The player deletes what it plays; hand it a throwaway copy — scaled to
    // the radio volume on the way, since the master chirp is kept full-level.
    const copy = path.join(this.wavDir, `chirp-${Date.now()}.wav`);
    try {
      const gain = this.volumeGain();
      if (gain >= 1) {
        fs.copyFileSync(this.chirpPath, copy);
      } else {
        const { sampleRate, samples } = this.radioFx.readWav(this.chirpPath);
        for (let i = 0; i < samples.length; i++) samples[i] *= gain;
        this.radioFx.writeWav(copy, sampleRate, samples);
      }
    } catch {
      return;
    }
    try {
      this.player.stdin.write(copy + '\n');
      this.audioInFlight++;
    } catch {}
  }

  /* ---- microphones ---------------------------------------------------------- */

  /**
   * Run voice-mics.ps1 once and collect its stdout lines. Never rejects:
   * resolves `{ lines, error }`, killing the child at `timeoutMs`. Off the
   * main thread by construction — a slow device slows the child, not the app.
   * Split out so tests can stand in for PowerShell.
   */
  runMicsSidecar(env, timeoutMs, onLine) {
    return new Promise((resolve) => {
      const lines = [];
      let done = false;
      let timer = null;
      const finish = (error) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ lines, error: error || null });
      };
      let child;
      try {
        child = spawnPs(path.join(this.sidecarsDir, MICS_SIDECAR), env);
      } catch (err) {
        finish(err && err.message ? err.message : String(err));
        return;
      }
      timer = setTimeout(() => {
        try {
          child.kill();
        } catch {}
        finish('the device scan timed out');
      }, timeoutMs);
      child.on('error', (err) => finish(`couldn't run the device scan (${(err && (err.code || err.message)) || 'error'})`));
      require('node:readline')
        .createInterface({ input: child.stdout })
        .on('line', (line) => {
          lines.push(line);
          if (onLine) {
            try {
              onLine(line);
            } catch {}
          }
        });
      child.on('close', () => finish(null));
      try {
        child.stdin.end();
      } catch {}
    });
  }

  /**
   * "Scan for devices": every input SAPI can open, Windows' privacy
   * switches, and what "System default" is right now. One scan at a time;
   * the result is kept for status() so a re-rendered panel still has it.
   */
  scanMics() {
    if (this.scanning) return this.scanning;
    this.scanning = this.runMicsSidecar({ APEX_MIC_MODE: 'list' }, MIC_SCAN_TIMEOUT_MS)
      .then(({ lines, error }) => {
        const scan = error ? { ok: false, error, devices: [] } : MIC.parseScan(lines.join('\n'));
        scan.at = Date.now();
        this.lastScan = scan;
        const p = scan.privacy || {};
        this.log(
          scan.ok
            ? `mic scan: ${scan.devices.length} inputs, default "${scan.defaultName}", ` +
                `privacy device=${p.device} user=${p.user} desktop=${p.desktop}`
            : `mic scan failed: ${scan.error}`,
        );
        this.pushStatus();
        return scan;
      })
      .finally(() => {
        this.scanning = null;
      });
    return this.scanning;
  }

  /**
   * "Test mic": listen on `id` ('' = System default) for a few seconds the
   * way a press would, streaming the input level to onMicLevel. Resolves
   * `{ ok, peak, speech, source, name, why }` or `{ ok: false, error }`.
   */
  testMic(id) {
    if (this.testing) return this.testing;
    const micId = id === '' || MIC.isMicId(id) ? id : this.micChoice().id;
    const seen = foldMicTest();
    this.testing = this.runMicsSidecar(
      { APEX_MIC_MODE: 'test', APEX_MIC_ID: micId, APEX_MIC_SECONDS: String(MIC_TEST_SECONDS) },
      (MIC_TEST_SECONDS + 12) * 1000,
      (line) => {
        const level = seen.add(line);
        if (level !== null) this.onMicLevel({ level });
      },
    )
      .then(({ error }) => {
        this.onMicLevel({ level: 0, done: true });
        const res = seen.result(error);
        this.log(
          res.ok
            ? `mic test ${res.source} "${res.name}": peak=${res.peak} speech=${res.speech}`
            : `mic test failed: ${res.error}`,
        );
        return res;
      })
      .finally(() => {
        this.testing = null;
        this.pushStatus();
      });
    this.pushStatus();
    return this.testing;
  }

  /* ---- the button ----------------------------------------------------------- */

  /**
   * Bound callout: speak one phrase-list answer now, no microphone. This is
   * the Stream Deck / wheel-button path — driver-initiated, so it cuts in
   * front of a held readout the same way {@link ask} does. The listen window
   * is untouched: a callout never opens the mic.
   */
  speakIntent(intent) {
    if (!this.running) return { ok: false, error: 'Engineer is not running — enable it first' };
    if (!this.commands || !this.commandsMod) {
      return { ok: false, error: 'Engineer commands unavailable' };
    }
    const known = this.commandsMod.COMMAND_INTENTS;
    if (!Array.isArray(known) || !known.includes(intent)) {
      return { ok: false, error: `unknown engineer callout: ${intent}` };
    }
    this.heldReadout = null; // the driver's call always wins
    const answer = this.commands.answer(intent);
    const text = answer && answer.text;
    if (!text) return { ok: false, error: 'No answer' };
    this.speak(text);
    return { ok: true, text };
  }

  /**
   * Push-to-talk: chirp, record one bounded window, answer. Grammar still
   * wins — it returns the instant a phrase matches, exactly as it did before
   * Tier 2 existed. Free-form speech is caught by the dictation grammar in the
   * SAME listen (its retained audio goes to whisper), so there is no second
   * recorder, no fixed-length wait and no fight over the microphone. A second
   * press while listening is ignored rather than queued.
   */
  async ask() {
    if (!this.running) {
      this.noteOutcome('not-ready');
      return { ok: false, error: 'Engineer is not running' };
    }
    if (!this.recognizerReady) {
      this.noteOutcome('not-ready');
      // A listener that died is brought back here rather than left for an
      // app restart; this press is lost, the next one listens.
      if (this.recognizerExited) {
        this.restartListener();
        return { ok: false, error: 'The listener had stopped — restarted it. Press again.' };
      }
      return { ok: false, error: 'Microphone not ready' };
    }
    if (this.asking) return { ok: true };
    this.asking = true;
    this.heldReadout = null; // the driver's question always wins
    // A PC without Windows dictation can still ask free-form (the rejected
    // audio goes to whisper) — but how MANY such PCs there are is worth
    // knowing, so it is counted once per session, on the first press.
    if (!this.freeFormLive && !this.notedNoDictation) {
      this.notedNoDictation = true;
      this.noteOutcome('no-dictation');
    }
    try {
      this.playChirp();
      const heard = await new Promise((resolve) => {
        this.pendingListen = resolve;
        this.recognizer.stdin.write(`LISTEN ${LISTEN_WINDOW_SEC}\n`);
        // Belt and braces: never leave the button dead if the sidecar wedges.
        setTimeout(() => {
          if (this.pendingListen === resolve) {
            this.pendingListen = null;
            resolve({ kind: 'NONE' });
          }
        }, (LISTEN_WINDOW_SEC + 3) * 1000);
      });

      // No microphone would open for this press. Said over the radio, since
      // that is where the driver is; the panel shows the why.
      if (heard.kind === 'MICERR') {
        this.speak(MIC_DOWN_LINE);
        return {
          ok: false,
          error: `Microphone: ${MIC.plainMicError(heard.error)}`,
          outcome: this.noteOutcome('no-mic'),
        };
      }

      // Fast path: SAPI's closed grammar, CONFIDENT. Kept because it answers
      // the instant the phrase ends, and a month of field use shows its
      // failure mode is missing, not mis-matching. Everything it misses now
      // falls to whisper below instead of to "Say again?".
      //
      // Only an EXACT phrase takes it. A wildcard-wrapped hit means the phrase
      // sat inside a longer sentence, and SAPI cannot say what the rest was:
      // "what's the gap to P10" confidently matches 'whats the gap' and would
      // answer the car ahead � the very relabelling the position parser below
      // exists to stop. Those go through whisper like everything else.
      if (heard.kind === 'HEARD' && !heard.wrapped && heard.confidence >= MIN_CONFIDENCE && RADIO_CONTROL_INTENTS.has(heard.intent)) {
        this.radioControl(heard.intent);
        return { ok: true, outcome: this.noteOutcome('tier1') };
      }
      const fuelSet =
        heard.kind === 'HEARD' && !heard.wrapped && heard.confidence >= MIN_CONFIDENCE && this.answerFuelTarget(heard.text);
      if (fuelSet) return fuelSet; // "save two laps": the number rides SAPI's text
      // A coach phrase ("how was that lap"): the coach answers it, or — not
      // live — its fallback command does; with neither, whisper below has a
      // go. Never "corner N": the closed grammar holds one example number,
      // and SAPI hearing "corner eight" as a confident "corner seven" would
      // coach the wrong corner — the number is whisper's to read.
      if (
        heard.kind === 'HEARD' && !heard.wrapped && heard.confidence >= MIN_CONFIDENCE &&
        COACH_INTENTS.has(heard.intent) && heard.intent !== 'coachCorner'
      ) {
        const g = GRAMMAR.find((x) => x.intent === heard.intent);
        const said = heard.text || (g && g.phrases[0]) || '';
        const coached = this.answerCoach(said);
        if (coached) return coached;
        const fallback = COACH_FALLBACK[heard.intent];
        if (fallback && this.commands) {
          const answer = this.commands.answer(fallback);
          const spoken = this.speakAnswer(answer);
          this.lastExchange = { question: said || fallback, answer: spoken, atMs: Date.now() };
          return { ok: true, outcome: this.noteOutcome('tier1') };
        }
      }
      if (heard.kind === 'HEARD' && !heard.wrapped && heard.confidence >= MIN_CONFIDENCE && this.commands && !COACH_INTENTS.has(heard.intent)) {
        const answer = this.commands.answer(heard.intent);
        const spoken = this.speakAnswer(answer);
        const g = GRAMMAR.find((x) => x.intent === heard.intent);
        this.lastExchange = {
          question: (g && g.phrases[0]) || heard.intent,
          answer: spoken,
          atMs: Date.now(),
        };
        return { ok: true, outcome: this.noteOutcome('tier1') };
      }

      // Whisper is the real ear from here on. SAPI's job above was capture and
      // endpointing; whatever it made of the words is only a fallback. This is
      // the fix for the field report that "tyres" was never picked up while a
      // whole sentence reached the cloud and worked: a short command SAPI
      // fumbled used to die right here — a low-confidence grammar guess
      // carried no audio at all, and the phrase list was only ever matched
      // against SAPI's dictation text while whisper's better transcript went
      // straight past it to the AI (the 2026-08-26 call log shows "what are my
      // tyre temperatures?" doing exactly that).
      //
      // REJECTED rides the same road (2026-10-02 field report: "car-ahead
      // average" worked, "what's my average" was always "Say again?" and never
      // reached the cloud log). With no dictation grammar to win it, SAPI
      // rejected the sentence and the audio used to be thrown away; now it
      // arrives here for whisper like any other clip. SAPI's text for a
      // rejection is a confidence-0.01 guess ("banana" → "the leader"), so it
      // is never a fallback — and never matched against the phrase list.
      if (heard.kind === 'HEARD' || heard.kind === 'FREE' || heard.kind === 'REJECTED') {
        const rejected = heard.kind === 'REJECTED';
        if (rejected) this.noteOutcome('rejected');
        const sapiText = rejected ? '' : (heard.text || '').trim();
        const { question, sttMs } = await this.transcribeClip(heard.wav);
        if (rejected) {
          if (!question) {
            this.speak('Say again?');
            return { ok: true, outcome: this.noteOutcome('none') };
          }
          this.noteOutcome('rejected-transcribed');
        }
        const text = question || sapiText;
        // Noise is judged BEFORE the phrase list, not after. A whisper
        // repetition loop reliably contains a grammar word — the 2026-08-31
        // clip "rear, tyre, rear, tyre, ... box, box" would otherwise match
        // 'tyre' and get a confident tyre readout for audio nobody spoke.
        const noise = radioNoise(text, this.recentlySpoken());
        if (noise) {
          if (noise !== 'echo') this.speak('Say again?');
          return { ok: true, noise, outcome: this.noteOutcome('noise') };
        }
        // The live practice coach: "how was that lap", "corner seven" (a
        // number no phrase can carry). Its parser is narrow on purpose and
        // answers only its own questions; null → on as before.
        const coached = this.answerCoach(text);
        if (coached) return coached;
        // "Save one lap of fuel": a number the phrase list can't carry, and
        // its 'fuel' stem would otherwise be answered as the fuel state.
        const fuelAsk = this.answerFuelTarget(text);
        if (fuelAsk) return fuelAsk;
        // "Gap to P10", "pace of P5", "my sector one": answered off the
        // standings before the phrase list, never left to the cloud to invent.
        const pq = matchPositionQuery(text);
        if (pq && this.commands && typeof this.commands.answerPosition === 'function') {
          const answer = this.commands.answerPosition(pq);
          const spoken = this.speakAnswer(answer);
          this.lastExchange = { question: text, answer: spoken, atMs: Date.now() };
          return { ok: true, outcome: this.noteOutcome('position') };
        }
        // The phrase list wins wherever it can answer — checked against the
        // whisper transcript first, then SAPI's reading of the same audio.
        let intent = preferQuestion(question, matchGrammarText(question)) || preferQuestion(sapiText, matchGrammarText(sapiText));
        // A coach phrase the coach did not answer above: its fallback command
        // ("how was my last lap" → the lap time), else the cloud.
        if (intent && COACH_INTENTS.has(intent)) intent = COACH_FALLBACK[intent] || null;
        if (intent && RADIO_CONTROL_INTENTS.has(intent)) {
          this.radioControl(intent);
          return { ok: true, outcome: this.noteOutcome('tier1') };
        }
        if (intent && this.commands) {
          const answer = this.commands.answer(intent);
          const spoken = this.speakAnswer(answer);
          this.lastExchange = { question: text, answer: spoken, atMs: Date.now() };
          return { ok: true, outcome: this.noteOutcome('tier1') };
        }
        const outcome = await this.askTier2(text, sttMs);
        return { ok: true, outcome };
      }

      this.speak('Say again?');
      return { ok: true, outcome: this.noteOutcome('none') };
    } finally {
      this.asking = false;
    }
  }

  /**
   * Transcribe one retained push-to-talk clip with local whisper (async — the
   * beta.6 spawnSync froze the whole main process for the length of the
   * transcription). Returns `{ question: '', sttMs: null }` when whisper is
   * missing, the clip is too short, or the engine stumbles — callers fall back
   * to SAPI's own dictation text. Hoisted out of askTier2 so ask() can run the
   * PHRASE LIST against the whisper transcript before anything goes near the
   * cloud.
   */
  async transcribeClip(wav) {
    const whisperAt = this.sttRoots();
    if (!wav || !stt.installed(whisperAt)) return { question: '', sttMs: null };
    try {
      const trimmed = path.join(this.wavDir, `ask-16k-${Date.now()}.wav`);
      const clip = stt.trimForWhisper(this.radioFx, wav, trimmed);
      if (!clip) return { question: '', sttMs: null };
      const result = await stt.transcribeAsync(whisperAt, clip.path);
      return { question: (result.text || '').trim(), sttMs: result.ms };
    } catch {
      return { question: '', sttMs: null };
    }
  }

  /**
   * Tier 2: put the transcribed question + bucketed summary to the proxy. An
   * asked question that fails gets a short spoken failure — the readouts fail
   * to silence, but silence after a button press reads as a dead engineer
   * (beta.6 field report).
   *
   * Resolves to the outcome it counted (see {@link ENGINEER_OUTCOMES}), or
   * null when no cloud hook is wired.
   */
  async askTier2(question, sttMs) {
    question = String(question || '').trim();
    // Whisper renders silence and coughs as "..." or a stray syllable, and each
    // one was burning a budgeted cloud call to be told "Say again?" (2026-08-22
    // log). Fewer than four letters cannot be a question — say it locally.
    if (question.length < 3 || (question.match(/[a-z]/gi) || []).length < 4) {
      this.speak('Say again?');
      return this.noteOutcome('noise');
    }
    if (!this.cloudAsk) return null; // no cloud hook wired (dev harness) — silence
    if (!this.summaryMod || !this.lastFrame) {
      this.speak('No telemetry.');
      return this.noteOutcome('no-telemetry');
    }
    // Hand the summary Tier 1's lap-history read, so a pace question the
    // grammar missed still gets real averages instead of "no read" — and the
    // trend/pit-exit extras, so "is he catching me" asked in any wording has
    // the same per-lap history the phrase list answers from.
    const avgOf = this.commands ? (slotId) => this.commands.averageOf(slotId) : undefined;
    const extras = this.commands ? this.commands.summaryExtras() : undefined;
    const summary = this.summaryMod.engineerSummary(this.lastFrame, avgOf, extras);
    if (!summary || !summary.connected) {
      this.speak('No telemetry.');
      return this.noteOutcome('no-telemetry');
    }
    // A question hard on the heels of an answer is often a follow-up ("and on
    // energy?", "how many laps is that") — give the model the exchange it is
    // following up on. 90 s: within-a-corner-or-two recency, not the whole race.
    const prevAge = this.lastExchange ? Date.now() - this.lastExchange.atMs : Infinity;
    const previous =
      this.lastExchange && prevAge < 90_000
        ? {
            question: this.lastExchange.question,
            answer: this.lastExchange.answer,
            secondsAgo: Math.round(prevAge / 1000),
          }
        : undefined;
    let res;
    try {
      const request = previous ? { question, summary, sttMs, previous } : { question, summary, sttMs };
      // Mature radio reaches the free-form answers too (engineer function v15);
      // a clean driver's request is byte-for-byte what it was before.
      const tone = this.radioTone();
      if (tone !== 'clean') request.tone = tone;
      // The driver's name (engineer function v17): always as context, and
      // `nameOk` says whether this reply may use it — the same rate limit as
      // the phrase-list replies, so the cloud cannot turn it into a tic.
      // No name saved = the request exactly as before.
      const named = this.addresser();
      if (named) {
        request.driverName = named.name();
        request.nameOk = named.mayUse(Date.now());
      }
      res = await this.cloudAsk(request);
    } catch {
      this.speak('No answer from the pit wall.');
      return this.noteOutcome('cloud-fail');
    }
    if (!res) {
      this.speak('No answer from the pit wall.');
      return this.noteOutcome('cloud-fail');
    }
    if (res.signedOut) {
      this.speak('Sign in to ask free-form.');
      return this.noteOutcome('signed-out');
    }
    const body = res.body || {};
    // No active subscription: the engineer function answers 403 with code
    // 'entitled'. auth.api() drops the body of a non-2xx reply, so the STATUS
    // is the signal (the code is honoured too, should the body ever survive).
    // It used to fall through to "No answer from the pit wall." — which reads
    // as an outage, not as something the driver can fix.
    if (res.status === 403 || body.code === 'entitled' || res.code === 'entitled') {
      this.speak('Free-form questions need an active subscription. The phrase list still works.');
      return this.noteOutcome('not-entitled');
    }
    if (body.code === 'budget') {
      this.budget = { remaining: 0, cap: body.cap || 300, used: body.cap || 300 };
      if (!this.saidBudgetLine) {
        this.saidBudgetLine = true;
        this.speak("That's the free-form allotment for this month. Stick to the phrase list.");
      }
      this.pushStatus();
      return this.noteOutcome('budget');
    }
    if (!res.ok || body.ok === false || !body.answer) {
      this.speak('No answer from the pit wall.');
      return this.noteOutcome('cloud-fail');
    }
    this.speak(body.answer);
    // A reply that used the name spends the name's slot, like a local one.
    const named = this.addresser();
    if (named && this.addressMod.mentionsName(body.answer, named.name())) named.noteUsed(Date.now());
    this.lastExchange = { question, answer: body.answer, atMs: Date.now() };
    this.lastCall = { id: body.callId, question, answer: body.answer, rating: null };
    if (typeof body.remaining === 'number') {
      this.budget = { remaining: body.remaining, cap: body.cap || 300 };
    }
    this.pushStatus();
    // The model's own "Say again?" — it could not make a question of the
    // words. Counted apart from a real answer: a high share means whisper or
    // the noise filter is letting junk through to a budgeted call.
    return this.noteOutcome(/^\s*say again\W*$/i.test(String(body.answer)) ? 'cloud-sayagain' : 'cloud-ok');
  }

  async refreshBudget() {
    if (!this.cloudBudget) return;
    try {
      const res = await this.cloudBudget();
      const body = res && res.body;
      if (!res || !res.ok || !body || body.ok === false) return;
      this.budget = { used: body.used, cap: body.cap, remaining: body.remaining };
      if (body.lastCall) this.lastCall = body.lastCall;
      this.pushStatus();
    } catch {
      /* offline — tab still works for Tier 1 */
    }
  }

  async rate(id, rating) {
    if (!this.cloudRate) return { ok: false, error: 'Not signed in' };
    const res = await this.cloudRate(id, rating);
    if (!res || !res.ok) return { ok: false, error: (res && res.error) || 'Could not save rating' };
    const body = res.body;
    if (body && body.ok === false) return { ok: false, error: body.error || 'Could not save rating' };
    if (this.lastCall && this.lastCall.id === id) {
      this.lastCall = { ...this.lastCall, rating };
    }
    this.pushStatus();
    return { ok: true };
  }

  /** The panel's "Radio check" — proves voice + radio channel end to end. */
  async test() {
    if (!this.running) return { ok: false, error: 'Engineer is not running — enable it first' };
    this.playChirp();
    this.speak('Radio check. The engineer can hear the telemetry and the channel is live.');
    return { ok: true };
  }

  /**
   * Speak a sample line with a specific INSTALLED voice without disturbing the
   * resident one — a one-shot Piper is fine here (cold start ≈1.5 s, and this
   * is a settings-page click, not a race).
   */
  async preview(voiceId) {
    if (!this.engineInstalled() || !this.voiceInstalled(voiceId)) {
      return { ok: false, error: 'Voice not downloaded yet' };
    }
    const os = require('node:os');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-voice-preview-'));
    const wav = path.join(dir, 'preview.wav');
    await new Promise((resolve, reject) => {
      const child = spawn(this.enginePath(), ['-m', this.modelPath(voiceId), '-f', wav], {
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
      });
      child.stdin.end('Gap ahead, 2.4 seconds, to Smith. Box this lap, box box.\n');
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`piper exited ${code}`))));
      child.on('error', reject);
    });
    const out = path.join(dir, 'preview.radio.wav');
    this.radioFx.radioify(wav, out, this.volumeGain());
    // One-shot player: the resident one may not exist while the feature is off.
    const player = spawnPs(path.join(this.sidecarsDir, PLAYER_SIDECAR));
    player.stdout.on('data', (d) => {
      if (String(d).includes('PLAYED')) {
        player.stdin.end();
        setTimeout(() => fs.rmSync(dir, { recursive: true, force: true }), 1000);
      }
    });
    player.stdin.write(out + '\n');
    fs.rmSync(wav, { force: true });
    return { ok: true };
  }
}

module.exports = {
  EngineerService,
  foldMicTest,
  MIC_DOWN_LINE,
  VOICES,
  GRAMMAR,
  ENGINEER_CALLOUTS,
  ENGINEER_OUTCOMES,
  RADIO_CONTROL_INTENTS,
  COACH_INTENTS,
  COACH_FALLBACK,
  TRIGGER_TIERS,
  OUTCOME_SLUG_PREFIX,
  sampleUrl,
  matchGrammarText,
  matchPositionQuery,
  radioNoise,
  fetchStacks,
  describeFetchError,
};
