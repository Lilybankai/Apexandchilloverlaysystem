/**
 * scripts/replay-engineer-radio.js — what the race engineer would have SAID
 * over a whole recorded session, and why every other line was not said.
 * -----------------------------------------------------------------------------
 * Feeds a recording through the exact path the app runs — the sim provider →
 * EngineerService.handleFrame (the /ws handler: commands, radio gate observe,
 * trigger engine, onCue's readouts dial, sayReadout's hold, pumpHeldReadout)
 * — with the audio stubbed: a spoken line occupies the channel for as long as
 * Piper would take to say it (radioGate GATE.speechLeadSec + words /
 * GATE.wordsPerSec), then frees it like the player's PLAYED line does.
 *
 * Every call is logged with its fate:
 *   spoken      said the moment it was raised
 *   late        held, then said (waited N s)
 *   expired     held until its budget ran out — never said (the gate's reasons
 *               while it waited are tallied)
 *   displaced   held, then pushed off the one slot by a newer/higher line
 *   outranked   never held: the slot had a higher-ranked line
 *   filtered    the readouts dial (TRIGGER_TIERS) or no phrase for it
 *   quiet       "keep quiet" was on
 *   dropped     held, then let go without being said (a new session)
 *   unfinished  still held when the recording ends
 * plus what each detector OFFERED, the trigger engine's own suppression counts
 * (cooldowns, the 15 s global gate, stale drops) and the session identities.
 *
 * Caveat: captureSource recordings are ~2–3 Hz, the app's feed far faster. The
 * gate's 800 ms straight dwell needs consecutive straight frames, so a replay
 * finds FEWER clear moments than the car had — "held" reasons over-count.
 *
 * Usage (build first — `npm run build`):
 *   node scripts/replay-engineer-radio.js [captureDir]          an iRacing capture
 *                                                (captureSource format; default
 *                                                scripts/fixtures/iracing-cap4-race)
 *   node scripts/replay-engineer-radio.js --frames rec.jsonl    a recorded /ws feed (any sim)
 *   flags: --log (every call), --straights=0 (Only talk on straights off),
 *          --readouts=essential|standard, --tone=clean|savage,
 *          --rivals=0 (iRacing rival-ratings calls off), --json
 *
 * A capture whose frames.ndjson.gz is still being written (a truncated gzip)
 * is read up to where it stops, via a copy in the OS temp dir.
 *
 * Also exported as runRadioReplay() for scripts/test-engineer-radio-replay.js.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const dist = (m) => require(path.join(ROOT, 'dist', 'telemetry', m));

/** Carl's engineer settings (config.json, 2026-12-28) — the defaults here. */
const CARL = {
  readouts: 'standard',
  radioTone: 'savage',
  onlyStraights: true,
  catchPace: 'ahead',
  trafficForecast: true,
  liveCoach: true,
  volume: 55,
};

/** A capture dir whose gzip is truncated (still being written) → a readable copy. */
function readableCapture(dir) {
  const gz = path.join(dir, 'frames.ndjson.gz');
  if (!fs.existsSync(gz)) return dir;
  try {
    zlib.gunzipSync(fs.readFileSync(gz));
    return dir;
  } catch {
    /* truncated — read what is there */
  }
  const text = zlib.gunzipSync(fs.readFileSync(gz), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString('utf8');
  const lines = text.split('\n');
  lines.pop(); // the last line is cut mid-way
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-radio-replay-'));
  fs.writeFileSync(path.join(out, 'frames.ndjson'), lines.join('\n') + '\n');
  for (const f of fs.readdirSync(dir)) {
    if (f === 'frames.ndjson.gz' || f === 'frames.ndjson') continue;
    const src = path.join(dir, f);
    if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(out, f));
  }
  return out;
}

/** Frames from an iRacing capture dir, on the capture's own clock. */
function* irFrames(dir) {
  const { CaptureSource } = dist('iracing/captureSource.js');
  const { IRacingProvider } = dist('iracing/iracingProvider.js');
  const readable = readableCapture(dir);
  const src = new CaptureSource(readable);
  const p = new IRacingProvider({ verbose: false }, { source: src, lapSink: () => {} });
  p.start();
  let lastNow = 0;
  try {
    while (!src.done()) {
      const t = src.peekTime();
      const now = Number.isFinite(t) ? t : lastNow + 100;
      lastNow = now;
      let fr;
      try {
        fr = p.poll(now, 100);
      } catch {
        continue;
      }
      if (!fr || !fr.connected) continue;
      // Through JSON, as the /ws feed delivers it.
      yield JSON.parse(JSON.stringify(fr));
    }
  } finally {
    src.close();
    if (readable !== dir) fs.rmSync(readable, { recursive: true, force: true });
  }
}

/** Frames from a recorded /ws feed (one JSON frame per line). */
function* jsonlFrames(file) {
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const fr = JSON.parse(line);
      if (fr && fr.connected !== false) yield fr;
    } catch {
      /* a cut line */
    }
  }
}

const words = (text) => String(text || '').split(/\s+/).filter(Boolean).length;

/**
 * Replay one recording through the engineer. Returns every call with its fate,
 * counts per kind, the trigger engine's stats and the gate's frame census.
 *
 * @param {{ dir?: string, frames?: string, settings?: object, log?: boolean }} opts
 */
function runRadioReplay(opts) {
  const { EngineerService, TRIGGER_TIERS } = require(path.join(ROOT, 'electron', 'engineer'));
  const gateMod = dist('radioGate.js');
  const eng = Object.assign({}, CARL, opts.settings || {});
  const settings = { engineerEnabled: true, engineerVoice: 'en_GB-alan-medium', engineer: eng };
  const svc = new EngineerService({
    dir: path.join(os.tmpdir(), 'apex-radio-replay'),
    loadSettings: () => settings,
    onStatus: () => {},
  });
  svc.running = true;
  svc.pushStatus = () => {};
  let now = 0;
  svc.clock = () => now;

  const calls = [];
  let current = null; // the call being raised (onCue → sayReadout)
  const byText = new Map(); // held line object → call
  let playingUntil = 0;
  let spokeNow = null;

  svc.speak = (text) => {
    spokeNow = text;
    svc.audioInFlight++;
    playingUntil = now + (gateMod.GATE.speechLeadSec + words(text) / gateMod.GATE.wordsPerSec) * 1000;
  };

  const t0 = { v: null };
  const tSec = () => Math.round((now - t0.v) / 100) / 10;

  const origOnCue = svc.onCue.bind(svc);
  svc.onCue = (cue, frame) => {
    const call = {
      t: tSec(),
      session: frame.session && frame.session.type,
      phase: frame.session && frame.session.phase,
      kind: cue.kind,
      kinds: cue.triggers.map((x) => x.kind),
      tier: TRIGGER_TIERS[cue.kind] || null,
      urgency: gateMod.urgencyOf(cue.kind),
      fate: 'filtered',
      text: '',
      reasons: {},
    };
    calls.push(call);
    current = call;
    origOnCue(cue, frame);
    current = null;
  };

  const origSay = svc.sayReadout.bind(svc);
  svc.sayReadout = (text, meta) => {
    const call = current || {
      t: tSec(),
      session: svc.lastFrame && svc.lastFrame.session && svc.lastFrame.session.type,
      kind: (meta && meta.kind) || null,
      kinds: [(meta && meta.kind) || null],
      tier: TRIGGER_TIERS[(meta && meta.kind) || ''] || null,
      urgency: gateMod.urgencyOf(meta && meta.kind),
      fate: 'filtered',
      text: '',
      reasons: {},
    };
    if (!current) calls.push(call);
    call.text = text;
    if (svc.radioQuiet && !svc.breaksQuiet(meta && meta.kind)) {
      call.fate = 'quiet';
      return;
    }
    const before = svc.heldReadout;
    // Why the gate said no, at the moment it was raised.
    if (svc.lastFrame && svc.radioGate) {
      const v = svc.radioGate.verdict(svc.lastFrame, { onlyStraights: svc.onlyStraights(), text, kind: meta && meta.kind });
      call.firstReason = v.reason;
    }
    spokeNow = null;
    origSay(text, meta);
    if (spokeNow !== null) {
      call.fate = 'spoken';
      call.waitedSec = 0;
      return;
    }
    const after = svc.heldReadout;
    if (after && after !== before && after.text === text) {
      call.fate = 'held';
      call.reasons[svc.audioInFlight > 0 ? 'channel' : call.firstReason || 'unknown'] = 1;
      byText.set(after, call);
      if (before) {
        const prev = byText.get(before);
        if (prev && prev.fate === 'held') prev.fate = 'displaced';
        byText.delete(before);
      }
    } else {
      call.fate = 'outranked';
    }
  };

  const origPump = svc.pumpHeldReadout.bind(svc);
  svc.pumpHeldReadout = () => {
    const held = svc.heldReadout;
    if (!held) return origPump();
    const call = byText.get(held);
    // Tally why it is still waiting (before the pump decides).
    if (call) {
      let why;
      if (svc.audioInFlight > 0) why = 'channel';
      else if (svc.lastFrame && svc.radioGate) {
        why = svc.radioGate.verdict(svc.lastFrame, {
          onlyStraights: svc.onlyStraights(),
          text: held.text,
          waitedMs: now - held.heldAtMs,
          kind: held.kind,
        }).reason;
      }
      if (why) call.reasons[why] = (call.reasons[why] || 0) + 1;
    }
    spokeNow = null;
    origPump();
    if (call && svc.heldReadout !== held) {
      byText.delete(held);
      if (spokeNow !== null) {
        call.fate = 'late';
        call.waitedSec = Math.round((now - held.heldAtMs) / 100) / 10;
      } else if (now > held.expiresAt) {
        call.fate = 'expired';
      } else {
        call.fate = 'dropped';
      }
    }
  };

  // What the trigger engine's detectors OFFERED (before its cooldowns,
  // coalescing and global gate) — a kind that is never offered is a detector
  // that never saw its condition on this sim.
  const offers = {};
  if (svc.triggers && typeof svc.triggers.offer === 'function') {
    const origOffer = svc.triggers.offer.bind(svc.triggers);
    svc.triggers.offer = (kind, atMs, detail, facts) => {
      const ok = origOffer(kind, atMs, detail, facts);
      const o = (offers[kind] = offers[kind] || { accepted: 0, refused: 0 });
      ok ? o.accepted++ : o.refused++;
      return ok;
    };
  }
  // Session identities seen (each change wipes the trigger engine's memory and
  // the radio gate's held line).
  const { sessionKeyOf } = dist('triggers.js');
  const sessionKeys = [];
  let replayFrames = 0;

  // The gate's census: of the green-flag, moving race frames, how many would
  // clear a normal ten-word line, and the reasons for the rest.
  const census = { frames: 0, clear: 0, reasons: {} };
  const sample = 'one two three four five six seven eight nine ten';

  const src = opts.frames ? jsonlFrames(opts.frames) : irFrames(opts.dir);
  let frames = 0;
  for (const frame of src) {
    now = Number(frame.timestamp) || now + 100;
    if (t0.v === null) t0.v = now;
    frames++;
    if (svc.audioInFlight > 0 && now >= playingUntil) {
      svc.audioInFlight = 0; // PLAYED
      svc.pumpHeldReadout();
    }
    if (frame.session && frame.session.replay === true) replayFrames++;
    else if (frame.session) {
      const key = sessionKeyOf(frame);
      if (sessionKeys[sessionKeys.length - 1] !== key) sessionKeys.push(key);
    }
    svc.handleFrame(frame);
    // A held line the service let go of without the pump (a new session).
    for (const [line, call] of byText) {
      if (line !== svc.heldReadout) {
        byText.delete(line);
        if (call.fate === 'held') call.fate = 'dropped';
      }
    }
    const s = frame.session || {};
    const kph = frame.player && frame.player.speedKph;
    if (s.type === 'race' && s.phase === 'green' && typeof kph === 'number' && kph > 30 && svc.radioGate) {
      census.frames++;
      const v = svc.radioGate.verdict(svc.lastFrame, { onlyStraights: svc.onlyStraights(), text: sample, waitedMs: 0, kind: 'positionChange' });
      if (v.clear) census.clear++;
      else census.reasons[v.reason] = (census.reasons[v.reason] || 0) + 1;
    }
  }
  // Anything still held at the end never got said.
  for (const call of byText.values()) if (call.fate === 'held') call.fate = 'unfinished';

  const kinds = {};
  for (const c of calls) {
    const k = (kinds[c.kind] = kinds[c.kind] || { raised: 0 });
    k.raised++;
    k[c.fate] = (k[c.fate] || 0) + 1;
  }
  const fates = {};
  for (const c of calls) fates[c.fate] = (fates[c.fate] || 0) + 1;
  const durationSec = t0.v === null ? 0 : Math.round((now - t0.v) / 1000);
  return {
    frames,
    durationSec,
    calls,
    kinds,
    fates,
    census,
    offers,
    sessionKeys,
    replayFrames,
    triggerStats: svc.triggers ? svc.triggers.getStats() : null,
  };
}

function report(r, label) {
  const said = (r.fates.spoken || 0) + (r.fates.late || 0);
  console.log(`\n== ${label}: ${r.frames} frames, ${Math.round(r.durationSec / 60)} min`);
  console.log(`   ${r.calls.length} calls raised, ${said} said (${r.fates.spoken || 0} at once, ${r.fates.late || 0} after a wait)`);
  console.log('   fates: ' + JSON.stringify(r.fates));
  console.log('   per kind:');
  for (const [k, v] of Object.entries(r.kinds).sort((a, b) => b[1].raised - a[1].raised)) {
    const rest = Object.entries(v)
      .filter(([f]) => f !== 'raised')
      .map(([f, n]) => `${f} ${n}`)
      .join(', ');
    console.log(`     ${k.padEnd(18)} ${String(v.raised).padStart(3)}  (${rest})`);
  }
  const lost = r.calls.filter((c) => c.fate === 'expired' || c.fate === 'displaced');
  if (lost.length) {
    const why = {};
    for (const c of lost) for (const [k, n] of Object.entries(c.reasons)) why[k] = (why[k] || 0) + n;
    console.log('   held-and-lost, gate reasons while waiting (frames): ' + JSON.stringify(why));
  }
  if (r.census.frames) {
    const pct = Math.round((100 * r.census.clear) / r.census.frames);
    console.log(`   gate census (green race frames > 30 km/h): ${pct}% clear for a 10-word normal line; ` + JSON.stringify(r.census.reasons));
  }
  console.log('   detectors offered: ' + JSON.stringify(r.offers));
  console.log(`   session identities: ${r.sessionKeys.length} (each change wipes the trigger engine and the held line)` + (r.replayFrames ? `; ${r.replayFrames} replay frames (silent)` : ''));
  if (r.triggerStats) {
    console.log('   trigger engine fired: ' + JSON.stringify(r.triggerStats.fired));
    console.log('   trigger engine suppressed: ' + JSON.stringify(r.triggerStats.suppressed));
  }
}

module.exports = { runRadioReplay, readableCapture, CARL };

if (require.main === module) {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const a = args.find((x) => x.startsWith(`--${name}=`));
    return a ? a.slice(name.length + 3) : undefined;
  };
  const settings = {};
  if (flag('straights') !== undefined) settings.onlyStraights = flag('straights') !== '0';
  if (flag('readouts')) settings.readouts = flag('readouts');
  if (flag('tone')) settings.radioTone = flag('tone');
  if (flag('rivals') !== undefined) settings.rivalRatings = flag('rivals') !== '0';
  const fi = args.indexOf('--frames');
  const frames = fi >= 0 ? args[fi + 1] : undefined;
  const dir = frames ? undefined : args.find((x) => !x.startsWith('--')) || path.join(__dirname, 'fixtures', 'iracing-cap4-race');
  const r = runRadioReplay({ dir, frames, settings });
  if (args.includes('--json')) {
    console.log(JSON.stringify(r, null, 2));
  } else {
    if (args.includes('--log')) {
      for (const c of r.calls) {
        const wait = c.fate === 'late' ? ` +${c.waitedSec}s` : '';
        const why = Object.keys(c.reasons).length ? ' ' + JSON.stringify(c.reasons) : '';
        console.log(`  ${String(c.t).padStart(7)} [${c.session}/${c.phase || ''}] ${c.kinds.join('+')} → ${c.fate}${wait}${why}: ${c.text}`);
      }
    }
    report(r, frames || dir);
  }
}
