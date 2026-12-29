/**
 * engineer-panel.js — the Engineer tab.
 * -----------------------------------------------------------------------------
 * A thin renderer over main's engineer service: everything real (downloads,
 * the pipeline, the microphone) lives in electron/engineer.js; this file turns
 * `engineer:status` payloads into the voice picker, the push-to-talk binding
 * row and the phrase reference, and turns clicks into IPC calls.
 *
 * No polling: the initial status is fetched once, then re-renders ride the
 * pushes (which include download progress once a second while curl works).
 * The microphone list is the one thing fetched on demand: scanned on the
 * first visit to the tab and by "Scan for devices" (window.APEX_MIC holds the
 * rules and the wording, shared with main).
 * Voice SAMPLES stream from the voice library over <audio> (allowed by the
 * page's media-src); "Hear" speaks locally through the real radio channel,
 * which is the honest preview once a voice is installed.
 */

(function () {
  'use strict';

  const api = window.apex;
  if (!api || !api.engineerStatus) return;

  const $ = (sel) => document.querySelector(sel);
  const toggle = $('#eng-toggle');
  const statusEl = $('#eng-status');
  const voicesEl = $('#eng-voices');
  const reclaimEl = $('#eng-voice-reclaim');
  const reclaimText = $('#eng-voice-reclaim-text');
  const reclaimBtn = $('#eng-voice-reclaim-btn');
  const grammarEl = $('#eng-grammar');
  /** Phrase-list intents with no iRacing data (keep in step with irEngineerAnswers.ts). */
  const LMU_ONLY_INTENTS = new Set([
    'energy', 'fuelRatio', 'hybrid', 'pace', 'paceAlien', 'paceCompetitive', 'paceMidpack',
    'sectors', 'mySector', 'sectorsVs', 'brakes',
  ]);
  /**
   * Phrase-list intents with no RaceRoom data (keep in step with
   * r3eEngineerAnswers.ts R3E_UNAVAILABLE_INTENTS). RaceRoom DOES publish
   * every car's sector splits, so those stay.
   */
  const R3E_HIDDEN_INTENTS = new Set([
    'energy', 'fuelRatio', 'hybrid', 'pace', 'paceAlien', 'paceCompetitive', 'paceMidpack',
    'brakes', 'brakeBias', 'weather',
  ]);
  /** Intents hidden on LMU: it publishes no driver rating. */
  const LMU_HIDDEN_INTENTS = new Set(['rating']);
  /** The intents the grammar list leaves off for a sim. */
  function hiddenIntents(sim) {
    if (!sim || sim === 'lmu') return LMU_HIDDEN_INTENTS;
    if (sim === 'r3e') return R3E_HIDDEN_INTENTS;
    return LMU_ONLY_INTENTS;
  }
  const pttChip = $('#eng-ptt-chip');
  const pttBind = $('#eng-ptt-bind');
  const pttClear = $('#eng-ptt-clear');
  const readouts = $('#eng-readouts');
  const readoutsHint = $('#eng-readouts-hint');
  const paceReminder = $('#eng-pace-reminder');
  const straights = $('#eng-straights');
  const trafficForecast = $('#eng-traffic-forecast');
  const trafficForecastClear = $('#eng-traffic-forecast-clear');
  const liveCoachToggle = $('#eng-live-coach'); // coaching sims only (data-sims)
  const liveCoachApproach = $('#eng-live-coach-approach'); // as above
  const liveCoachCorners = $('#eng-live-coach-corners'); // as above
  const toneSelect = $('#eng-tone'); // not `tone`: render() has its own
  const toneHint = $('#eng-tone-hint');
  const driverName = $('#eng-driver-name');
  const rivalRatings = $('#eng-rival-ratings');
  // Catch-pace calls (catchPace.ts): the mode, the gap window, how often, wording.
  const catchMode = $('#eng-catch-pace');
  const catchMin = $('#eng-catch-min');
  const catchMax = $('#eng-catch-max');
  const catchEvery = $('#eng-catch-every');
  const catchStyle = $('#eng-catch-style');
  const volume = $('#eng-volume');
  const volumeEcho = $('#eng-volume-echo');
  const sttStatus = $('#eng-stt-status');
  const sttDownload = $('#eng-stt-download');
  const sttSmallWrap = $('#eng-stt-small-wrap');
  const sttSmallStatus = $('#eng-stt-small-status');
  const lastWrap = $('#eng-last-call-wrap');
  const lastQ = $('#eng-last-q');
  const lastA = $('#eng-last-a');
  const rateRow = $('#eng-rate-row');
  const rateDone = $('#eng-rate-done');
  const MIC = window.APEX_MIC || null;
  const micSelect = $('#eng-mic');
  const micScanBtn = $('#eng-mic-scan');
  const micTestBtn = $('#eng-mic-test');
  const micMeter = $('#eng-mic-meter');
  const micMeterFill = $('#eng-mic-meter-fill');
  const micStatus = $('#eng-mic-status');
  const micPrivacy = $('#eng-mic-privacy');
  const voiceNow = $('#eng-voice-now'); // the status strip's "which voice" line

  /** What each preset means, spelled out under the picker. */
  const READOUT_HINTS = {
    off: 'Nothing unprompted — the engineer only speaks when you press a button.',
    essential:
      'Calls the things that change the rules or end races: flags, fuel, ' +
      'penalties, damage, and what each track-limits cut cost you in a race. ' +
      'In qualifying: your lap and position, pole changes, ' +
      'time for another go and your grid slot; in practice, personal bests and ' +
      'deleted laps. Never reads out what your screen already shows, and ' +
      'holds a call while you are braking, cornering or side by side.',
    standard:
      'Essential plus the race story: your fastest laps, the field’s, places ' +
      'gained and lost, what a rival’s stop means for you, blue flags, timed ' +
      'traffic calls in multiclass, practice pace checks and sector improvements ' +
      'on a push lap. ' +
      'Your question always cuts in front of a call.',
  };

  function renderReadoutsHint() {
    readoutsHint.textContent = READOUT_HINTS[readouts.value] || READOUT_HINTS.essential;
  }

  /** Mature radio, spelled out — what changes and what never does. */
  const TONE_HINTS = {
    clean: 'The engineer keeps it clean.',
    banter:
      'When you make contact, cut the track, get a lap deleted, pick up a ' +
      'penalty or lose a place, the engineer swears a bit and takes the mick. The facts are always in the line, and ' +
      'flags, "box this lap" and every other call stay clean.',
    savage:
      'Strong language, no mercy: contact, track-limit cuts, deleted laps, ' +
      'penalties and lost places get a proper roasting, F-words included. The facts are always in the line, and flags, ' +
      '"box this lap" and every other call stay clean. Not for the stream if ' +
      'your viewers are young.',
  };

  function renderToneHint() {
    if (toneSelect && toneHint) toneHint.textContent = TONE_HINTS[toneSelect.value] || TONE_HINTS.clean;
  }

  /**
   * Catch-pace calls: show the saved settings, and grey the options out while
   * the call is off. A field being typed in is left alone — status pushes
   * arrive while the save is still in flight.
   */
  function renderCatchPace(s) {
    const c = s && s.catchPace;
    if (!catchMode || !c) return;
    const active = document.activeElement;
    if (catchMode.value !== c.mode) catchMode.value = c.mode;
    if (catchMin && active !== catchMin) catchMin.value = String(c.minGapSec);
    if (catchMax && active !== catchMax) catchMax.value = String(c.maxGapSec);
    if (catchEvery && catchEvery.value !== String(c.everyLaps)) catchEvery.value = String(c.everyLaps);
    if (catchStyle && catchStyle.value !== c.style) catchStyle.value = c.style;
    const off = c.mode === 'off';
    for (const el of [catchMin, catchMax, catchEvery, catchStyle]) if (el) el.disabled = off;
  }

  /** What a driver would call each intent — keys mirror engineerCommands.ts. */
  const INTENT_LABELS = {
    gapAhead: 'Gap to the car ahead',
    gapBehind: 'Gap to the car behind',
    avgAhead: 'Five-lap pace vs the car ahead',
    carAhead: "Who's ahead, and their pace",
    carBehind: "Who's behind, and their pace",
    traffic: 'Backmarkers & blue-flag traffic',
    lapsLeft: 'Laps / time left',
    fuel: 'Fuel state',
    lastLap: 'Last lap time',
    sectors: 'Last lap sector times',
    position: 'Position',
    tyres: 'Tyre temps & wear',
    pressures: 'Tyre pressures',
    damage: 'Damage report',
    brakes: 'Brake wear',
    pitStop: 'Planned pit stop',
    pitWindow: 'Pit window',
    energy: 'Virtual energy & who stops first',
    fuelRatio: 'Fuel ratio',
    fuelSave: 'Set a fuel-saving target — save half a lap, a lap, two…',
    fuelTarget: 'Your saving target, last lap vs it, saved so far',
    fuelTargetOff: 'Cancel the saving target',
    hybrid: 'Hybrid battery',
    pace: 'Pace score / predicted lap',
    predictedLap: 'Predicted time for this lap',
    myAverage: 'Your clean-lap average vs your best',
    paceAlien: 'Alien race-pace target',
    paceCompetitive: 'Competitive race-pace target',
    paceMidpack: 'Midpack race-pace target',
    catching: 'Are you catching the car ahead',
    defending: 'Is the car behind catching you',
    tyreLife: 'Tyre life — laps left in them',
    pitExit: 'Where you come out if you box now',
    bestLap: 'Your best lap',
    fieldFastest: "The field's fastest lap",
    leader: 'The leader, and your gap',
    gridStart: 'Places gained since the start',
    trackLimits: 'Track-limit points & penalties',
    flags: 'Yellow flags right now',
    weather: 'Weather & rain risk',
    brakeBias: 'Brake bias',
    tractionControl: 'Traction control setting',
    rating: 'Your rating, and the projected change',
    coachLap: 'Practice: that lap against your reference, and where it went',
    coachLoss: 'Practice: where the time goes, lap after lap',
    coachWorkOn: 'Practice: the corners to work on, and what to change in each',
    coachCorner: 'Practice: one corner — say its number (corner four …)',
    coachSpread: 'Practice: how consistent your laps are',
    coachDebrief: 'Practice: the run so far — what got better, what still to work on',
    radioQuiet: 'Radio silence — flags, penalties and box calls only',
    radioTalk: 'Radio back on',
    radioRepeat: 'Repeat the last line',
    radioCheck: 'Radio check — "loud and clear"',
  };

  let last = null; // latest status payload
  let sample = null; // the one <audio> that may be playing
  let sampleBtn = null;

  /* ---- status line ---------------------------------------------------------- */

  function statusText(s) {
    // The error outranks the download hint: when files were downloaded and
    // then vanished (antivirus quarantine), "download a voice" is a lie.
    if (s.lastError) return [s.lastError, 'warn'];
    if (!s.engineInstalled || !s.selectedInstalled) {
      return ['Download a voice to go live — one click on the right.', 'warn'];
    }
    if (!s.enabled) return ['Off. Flip the switch to put the engineer on the radio.', ''];
    if (!s.running) return ['Starting…', ''];
    // Say which mic problem, not just that there is one — the detail (and
    // the fix) sits under Microphone below.
    if (s.micAvailable === false) {
      return ["Running, but the engineer can't hear you — see Microphone.", 'warn'];
    }
    if (s.radioQuiet) {
      return ['Live, radio quiet — flags, penalties and box calls only until you say "talk to me" or the session changes.', 'live'];
    }
    return ['Live. Press the button and ask.', 'live'];
  }

  /* ---- voice list ------------------------------------------------------------ */

  function stopSample() {
    if (sample) {
      sample.pause();
      sample = null;
    }
    if (sampleBtn) {
      sampleBtn.textContent = 'Sample';
      sampleBtn = null;
    }
  }

  function voiceRow(v, s) {
    const row = document.createElement('div');
    row.className = 'eng-voice' + (v.selected ? ' eng-voice--selected' : '');

    const name = document.createElement('div');
    name.className = 'eng-voice__name';
    name.textContent = v.label;
    if (v.selected) {
      const b = document.createElement('span');
      b.className = 'eng-voice__badge eng-voice__badge--selected';
      b.textContent = 'On the radio';
      name.appendChild(b);
    } else if (v.installed) {
      const b = document.createElement('span');
      b.className = 'eng-voice__badge';
      b.textContent = 'Downloaded';
      name.appendChild(b);
    }
    row.appendChild(name);

    const actions = document.createElement('div');
    actions.className = 'eng-voice__actions';

    // Sample: stream the library's raw clip. One at a time; click again stops.
    const sampleB = document.createElement('button');
    sampleB.type = 'button';
    sampleB.className = 'btn btn--ghost btn--sm';
    sampleB.textContent = 'Sample';
    sampleB.addEventListener('click', () => {
      if (sampleBtn === sampleB) {
        stopSample();
        return;
      }
      stopSample();
      sample = new Audio(v.sampleUrl);
      sample.addEventListener('ended', stopSample);
      sample.addEventListener('error', () => {
        sampleB.textContent = 'Sample unavailable';
        sample = null;
        sampleBtn = null;
      });
      void sample.play();
      sampleBtn = sampleB;
      sampleB.textContent = 'Stop';
    });
    actions.appendChild(sampleB);

    if (!v.installed) {
      const dl = document.createElement('button');
      dl.type = 'button';
      dl.className = 'btn btn--sm';
      const busyThis = s.busy === `download:${v.id}`;
      dl.textContent = busyThis ? 'Downloading…' : `Download · ${v.sizeMb} MB`;
      dl.disabled = !!s.busy;
      dl.addEventListener('click', async () => {
        dl.disabled = true;
        dl.textContent = 'Downloading…';
        const res = await api.engineerDownload(v.id);
        if (res && res.ok === false) {
          dl.textContent = 'Retry download';
          dl.disabled = false;
        }
        // Success re-renders via the status push.
      });
      actions.appendChild(dl);
    } else {
      const hear = document.createElement('button');
      hear.type = 'button';
      hear.className = 'btn btn--ghost btn--sm';
      hear.textContent = 'Hear';
      hear.title = 'Speak the sample line locally, through the radio effect.';
      hear.addEventListener('click', () => void api.engineerPreview(v.id));
      actions.appendChild(hear);

      if (!v.selected) {
        const use = document.createElement('button');
        use.type = 'button';
        use.className = 'btn btn--sm';
        use.textContent = 'Use this voice';
        use.addEventListener('click', () => {
          window.APEX_FEATURE_CATALOG?.note('action:engineer.voice');
          void api.updateSettings({ engineerVoice: v.id });
        });
        actions.appendChild(use);
      }

      // Only ever offered for a voice the app itself downloaded and is not
      // currently speaking through — see removableVoices() in engineer.js. A
      // bundled voice is part of the install and never carries this.
      if (v.removable && api.engineerRemoveVoice) {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'btn btn--ghost btn--sm';
        rm.textContent = `Remove · ${v.sizeMb} MB`;
        rm.title = 'Delete this download. The voice stays in the list and can be downloaded again.';
        rm.addEventListener('click', async () => {
          rm.disabled = true;
          rm.textContent = 'Removing…';
          const res = await api.engineerRemoveVoice(v.id);
          if (res && res.ok === false) {
            rm.textContent = 'Could not remove';
          }
          // Success re-renders via the status push.
        });
        actions.appendChild(rm);
      }
    }
    row.appendChild(actions);

    const blurb = document.createElement('p');
    blurb.className = 'eng-voice__blurb';
    blurb.textContent = v.blurb;
    row.appendChild(blurb);

    if (s.progress && s.progress.voiceId === v.id) {
      const bar = document.createElement('div');
      bar.className = 'eng-voice__progress';
      const fill = document.createElement('span');
      const pct = Math.min(100, Math.round((s.progress.mb / s.progress.totalMb) * 100));
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
    }

    return row;
  }


  if (reclaimBtn) {
    reclaimBtn.addEventListener('click', async () => {
      reclaimBtn.disabled = true;
      reclaimBtn.textContent = 'Freeing…';
      const res = await api.engineerRemoveUnusedVoices();
      reclaimBtn.textContent = 'Free up space';
      // Success re-renders via the status push, which hides the row entirely.
      if (res && res.ok === false) reclaimBtn.disabled = false;
    });
  }

  /* ---- microphone ------------------------------------------------------------- */

  let micScan = null; // the latest scan (APEX_MIC.parseScan shape)
  let micScanned = false; // the first-visit scan has run
  let micTest = null; // the last test's verdict, until the choice changes
  let micBusy = ''; // 'scan' | 'test' while one runs

  /** The saved choice, from the status payload. */
  function savedMic(s) {
    const m = (s && s.mic) || {};
    return { id: m.savedId || '', name: m.savedName || '' };
  }

  function renderMic(s) {
    if (!micSelect || !MIC) return;
    const saved = savedMic(s);
    if (!micScan && s && s.micScan) micScan = s.micScan;
    // Rebuild only when the list changed — a status push every second
    // during a download must not close an open dropdown.
    const opts = MIC.pickerOptions(micScan, saved);
    const sig = JSON.stringify(opts);
    if (micSelect.dataset.sig !== sig) {
      micSelect.replaceChildren(
        ...opts.map((o) => {
          const el = document.createElement('option');
          el.value = o.value;
          el.textContent = o.label;
          return el;
        }),
      );
      micSelect.dataset.sig = sig;
    }
    if (document.activeElement !== micSelect && micSelect.value !== saved.id) micSelect.value = saved.id;
    micScanBtn.disabled = !!micBusy;
    micScanBtn.textContent = micBusy === 'scan' ? 'Scanning…' : 'Scan for devices';
    micTestBtn.disabled = !!micBusy;
    micTestBtn.textContent = micBusy === 'test' ? 'Listening…' : 'Test mic';
    micMeter.hidden = micBusy !== 'test';

    // One line, most urgent first: a scan that found a blocker or nothing
    // at all; then the running listener's own word on its microphone; then
    // the last test; then what the scan found.
    const summary = MIC.scanSummary(micScan, saved);
    const live = s && s.running ? MIC.micLine(s.mic) : null;
    const test = MIC.testSummary(micTest);
    let line = ['', ''];
    if (summary.tone === 'warn' && (summary.privacyHelp || !micScan.ok)) line = [summary.text, 'warn'];
    else if (micBusy === 'test') line = ['Say something — "radio check, one two"…', ''];
    else if (test.text) line = [test.text, test.tone];
    else if (live && live[1] === 'warn') line = live;
    else if (summary.tone === 'warn') line = [summary.text, 'warn'];
    else if (live) line = [`${live[0]} ${summary.text}`.trim(), live[1]];
    else if (summary.text) line = [summary.text, ''];
    micStatus.textContent = line[0];
    micStatus.className = 'eng-status' + (line[1] ? ` eng-status--${line[1]}` : '');
    micPrivacy.hidden = !(summary.privacyHelp && api.engineerOpenMicPrivacy);
  }

  async function scanMics() {
    if (!api.engineerScanMics || micBusy) return;
    micBusy = 'scan';
    micTest = null;
    renderMic(last);
    try {
      micScan = await api.engineerScanMics();
    } catch (err) {
      micScan = { ok: false, error: (err && err.message) || 'scan failed', devices: [] };
    } finally {
      micBusy = '';
      micScanned = true;
      renderMic(last);
    }
  }

  async function testMic() {
    if (!api.engineerTestMic || micBusy) return;
    window.APEX_FEATURE_CATALOG?.note('action:engineer.mic-test');
    micBusy = 'test';
    micTest = null;
    micMeterFill.style.width = '0%';
    renderMic(last);
    try {
      micTest = await api.engineerTestMic(micSelect.value);
    } catch (err) {
      micTest = { ok: false, error: (err && err.message) || 'test failed' };
    } finally {
      micBusy = '';
      micMeterFill.style.width = '0%';
      renderMic(last);
    }
  }

  if (micSelect && MIC) {
    micSelect.addEventListener('change', () => {
      const opt = micSelect.selectedOptions && micSelect.selectedOptions[0];
      // The label carries " — not connected" for a missing saved device;
      // the NAME saved is the device's own.
      const found = micScan && micScan.ok ? micScan.devices.find((d) => d.id === micSelect.value) : null;
      const name = micSelect.value ? (found ? found.name : savedMic(last).name || (opt && opt.textContent) || '') : '';
      micTest = null;
      window.APEX_FEATURE_CATALOG?.note('action:engineer.mic');
      void api.updateSettings({ engineer: { micId: micSelect.value, micName: name } });
    });
    micScanBtn.addEventListener('click', () => void scanMics());
    micTestBtn.addEventListener('click', () => void testMic());
    if (micPrivacy) micPrivacy.addEventListener('click', () => void api.engineerOpenMicPrivacy());
    if (api.onEngineerMicLevel) {
      api.onEngineerMicLevel((p) => {
        if (!p) return;
        micMeterFill.style.width = `${p.done ? 0 : MIC.meterPct(p.level)}%`;
      });
    }
  }

  // The router calls this whenever the Engineer tab opens (control-panel.js
  // showView). Scan once per launch on the first visit; Scan for devices does
  // the rest, so a driver plugging a headset in has a button, not a wait.
  window.apexEngineer = {
    shown() {
      if (!micScanned && micSelect && MIC) void scanMics();
    },
  };

  /* ---- push-to-talk binding --------------------------------------------------- */

  async function renderPtt() {
    if (!api.actionsList) return;
    const list = await api.actionsList();
    const action = list.find((a) => a.id === 'engineer.ask');
    // A list: push-to-talk can live on more than one wheel rim, and binding
    // here ADDS a button rather than replacing the one already set.
    const wheel = (action && action.wheel && action.wheel.inc) || [];
    const key = action && action.binding;
    const parts = wheel.map((b) => b.label || `button ${b.button}`);
    if (key) parts.push(key);
    pttChip.textContent = parts.length ? parts.join('  ·  ') : 'Not bound';
    pttChip.title = wheel.map((b) => `${b.device} ${b.label || `button ${b.button}`}`).join('\n');
    pttChip.classList.toggle('eng-ptt-chip--bound', parts.length > 0);
    pttClear.hidden = wheel.length === 0;
    pttBind.textContent = wheel.length ? 'Add another wheel button' : 'Bind wheel button';
  }

  pttBind.addEventListener('click', async () => {
    pttBind.disabled = true;
    pttChip.textContent = 'Press a wheel button…';
    try {
      const res = await api.wheelCapture();
      if (res && res.ok) {
        await api.wheelBind('engineer.ask', 'inc', { device: res.device, button: res.button });
      }
    } finally {
      pttBind.disabled = false;
      void renderPtt();
    }
  });

  pttClear.addEventListener('click', async () => {
    await api.wheelBind('engineer.ask', 'inc', null);
    void renderPtt();
  });

  /* ---- render ----------------------------------------------------------------- */

  function showVoicesError() {
    const p = document.createElement('p');
    p.className = 'eng-status eng-status--warn';
    p.textContent =
      "Couldn't load the voice list. Restart Apex AIO — if it keeps happening, send us a note from Suggestions.";
    voicesEl.replaceChildren(p);
  }

  function render(s) {
    if (!s) { showVoicesError(); return; }
    last = s;
    toggle.checked = !!s.enabled;
    if (s.readouts && readouts.value !== s.readouts) readouts.value = s.readouts;
    renderReadoutsHint();
    if (straights && typeof s.onlyStraights === 'boolean') straights.checked = s.onlyStraights;
    // The lap's traffic forecast; "clear laps" is greyed out while it is off.
    if (trafficForecast && typeof s.trafficForecast === 'boolean') trafficForecast.checked = s.trafficForecast;
    if (trafficForecastClear && typeof s.trafficForecastClear === 'boolean') trafficForecastClear.checked = s.trafficForecastClear;
    if (trafficForecastClear && typeof s.trafficForecast === 'boolean') trafficForecastClear.disabled = !s.trafficForecast;
    if (liveCoachToggle && typeof s.liveCoach === 'boolean') liveCoachToggle.checked = s.liveCoach;
    // Coach v2: its two settings, greyed out while the coach itself is off.
    if (liveCoachApproach && typeof s.liveCoachApproach === 'boolean') liveCoachApproach.checked = s.liveCoachApproach;
    if (liveCoachCorners && typeof s.liveCoachCorners === 'number' && liveCoachCorners.value !== String(s.liveCoachCorners)) {
      liveCoachCorners.value = String(s.liveCoachCorners);
    }
    if (typeof s.liveCoach === 'boolean') {
      if (liveCoachApproach) liveCoachApproach.disabled = !s.liveCoach;
      if (liveCoachCorners) liveCoachCorners.disabled = !s.liveCoach;
    }
    if (toneSelect && s.radioTone && toneSelect.value !== s.radioTone) toneSelect.value = s.radioTone;
    renderToneHint();
    // The saved (cleaned) name — left alone while it is being typed in.
    if (driverName && typeof s.driverName === 'string' && document.activeElement !== driverName && driverName.value !== s.driverName) {
      driverName.value = s.driverName;
    }
    if (rivalRatings && typeof s.rivalRatings === 'boolean') rivalRatings.checked = s.rivalRatings;
    renderCatchPace(s);
    if (
      typeof s.practicePaceReminderLaps === 'number' &&
      paceReminder.value !== String(s.practicePaceReminderLaps)
    ) {
      paceReminder.value = String(s.practicePaceReminderLaps);
    }
    // Don't yank the thumb out from under a drag — status pushes arrive while
    // the debounced save is still in flight.
    if (typeof s.volume === 'number' && document.activeElement !== volume) {
      volume.value = String(s.volume);
      volumeEcho.textContent = String(s.volume);
    }
    const [text, tone] = statusText(s);
    statusEl.textContent = text;
    statusEl.className = 'eng-status' + (tone ? ` eng-status--${tone}` : '');

    // An empty card reads as "no voices exist"; say it failed instead.
    const voices = Array.isArray(s.voices) ? s.voices : [];
    if (voices.length) voicesEl.replaceChildren(...voices.map((v) => voiceRow(v, s)));
    else showVoicesError();
    renderReclaim(s);
    if (voiceNow) {
      const on = voices.find((v) => v.selected);
      voiceNow.textContent = on ? `Voice: ${on.label}` : '';
    }

    renderMic(s);
    renderStt(s);
    renderSttSmall(s);
    renderLastCall(s);
    renderSummaries(s);

    if (!grammarEl.childElementCount && s.grammar) renderGrammar(s.grammar);
  }

  /**
   * "3 voices you're not using · 189 MB — Free up space".
   *
   * Six voices at 63-121 MB each are there to be auditioned, and auditioning
   * them is what the Sample and Hear buttons invite — so a curious driver ends
   * up carrying several hundred megabytes of models they will never hear again
   * and nothing ever mentions it. The row appears only when there is something
   * to reclaim, and never offers the voice on the radio.
   */
  function renderReclaim(s) {
    if (!reclaimEl) return;
    const list = Array.isArray(s.removable) ? s.removable : [];
    if (!list.length || !api.engineerRemoveUnusedVoices) {
      reclaimEl.hidden = true;
      return;
    }
    const bytes = list.reduce((sum, v) => sum + (v.bytes || 0), 0);
    const mb = Math.round(bytes / 1048576);
    reclaimText.textContent =
      `${list.length} downloaded ${list.length === 1 ? 'voice' : 'voices'} ` +
      `you're not using · ${mb} MB`;
    reclaimBtn.disabled = !!s.busy;
    reclaimEl.hidden = false;
  }

  function renderStt(s) {
    if (!sttStatus) return;
    const busy = s.busy === 'download:stt';
    if (s.progress && s.progress.voiceId === 'stt') {
      const pct = Math.min(100, Math.round((s.progress.mb / s.progress.totalMb) * 100));
      sttStatus.textContent = `Downloading… ${pct}%`;
      sttStatus.className = 'eng-status';
      sttDownload.hidden = true;
      return;
    }
    if (s.sttInstalled) {
      // The one number a driver cares about: how many advanced questions are
      // left this month. No plumbing talk.
      if (s.budget && typeof s.budget.remaining === 'number') {
        sttStatus.textContent =
          s.budget.remaining > 0
            ? `Ready — ${s.budget.remaining} advanced questions left this month.`
            : 'None left this month — back on the phrase list until it resets.';
        sttStatus.className =
          'eng-status ' + (s.budget.remaining > 0 ? 'eng-status--live' : 'eng-status--warn');
      } else {
        sttStatus.textContent = 'Ready.';
        sttStatus.className = 'eng-status eng-status--live';
      }
      sttDownload.hidden = true;
      return;
    }
    sttStatus.textContent = `Needs a one-time ${s.sttSizeMb || 148} MB download. The phrase list works without it.`;
    sttStatus.className = 'eng-status eng-status--warn';
    sttDownload.hidden = false;
    sttDownload.disabled = busy || !!s.busy;
    sttDownload.textContent = busy ? 'Downloading…' : `Download · ${s.sttSizeMb || 148} MB`;
  }

  function renderSttSmall(s) {
    if (!sttSmallWrap) return;
    // The upgrade only makes sense on top of a working base install.
    if (!s.sttInstalled) {
      sttSmallWrap.hidden = true;
      return;
    }
    sttSmallWrap.hidden = false;
    // No button any more (v0.96): the app fetches this itself the first time
    // the engineer is enabled, so this line only ever REPORTS — downloading,
    // active, waiting, or why it could not — and the standard model answers
    // in the meantime whatever the line says.
    const mb = s.sttSmallSizeMb || 466;
    if (s.progress && s.progress.voiceId === 'stt-small') {
      const pct = Math.min(100, Math.round((s.progress.mb / s.progress.totalMb) * 100));
      sttSmallStatus.textContent = `Downloading in the background… ${pct}% — the standard model answers until it lands.`;
      sttSmallStatus.className = 'eng-status';
      return;
    }
    // The speed guard (engineerStt) drops to the standard model for the rest
    // of the session when the sharper one is too slow on this PC — say so,
    // rather than claim every question is heard by a model that is resting.
    if (s.sttSmallInstalled && s.sttEars && s.sttEars.smallDemoted) {
      sttSmallStatus.textContent =
        'Installed, but resting this session — it was too slow on this PC, so the quicker standard model is answering. It is tried again next launch.';
      sttSmallStatus.className = 'eng-status eng-status--warn';
      return;
    }
    if (s.sttSmallInstalled) {
      sttSmallStatus.textContent = 'Active — every question is heard by the sharper model.';
      sttSmallStatus.className = 'eng-status eng-status--live';
      return;
    }
    const failure = s.betterEars && s.betterEars.error;
    if (failure) {
      sttSmallStatus.textContent = `${failure} — will try again later. The standard model works meanwhile.`;
      sttSmallStatus.className = 'eng-status eng-status--warn';
      return;
    }
    sttSmallStatus.textContent = s.enabled
      ? `Downloads in the background (${mb} MB) once you're off track.`
      : `Downloads in the background (${mb} MB) when the engineer is switched on.`;
    sttSmallStatus.className = 'eng-status';
  }

  function renderLastCall(s) {
    if (!lastWrap) return;
    const call = s.lastCall;
    if (!call || !call.answer) {
      lastWrap.hidden = true;
      return;
    }
    lastWrap.hidden = false;
    lastQ.textContent = 'You: ' + (call.question || '');
    lastA.textContent = 'Engineer: ' + call.answer;
    const rated = call.rating === 'useful' || call.rating === 'wrong';
    rateRow.hidden = rated;
    rateDone.hidden = !rated;
    if (rated) rateDone.textContent = call.rating === 'useful' ? 'Marked useful.' : 'Marked wrong.';
  }

  /* ---- folding sections ------------------------------------------------------ */

  /*
   * Each folding section shows one line when it is closed — "Standard ·
   * straights only · traffic on" — so a driver can read the whole setup
   * without opening anything. Read off the controls themselves, so a change
   * shows before the status push comes back; the advanced line needs the
   * status (the download and the month's allowance).
   */
  const READOUT_NAMES = { off: 'Quiet', essential: 'Essential', standard: 'Standard' };
  const TONE_NAMES = { clean: 'Clean', banter: 'Banter', savage: 'Savage' };
  const CATCH_NAMES = { ahead: 'catch-pace on', both: 'catch-pace + leader' };

  function setSum(key, text) {
    const el = document.querySelector(`[data-eng-sum="${key}"]`);
    if (el) el.textContent = text;
  }

  function renderSummaries(s) {
    const sim = (document.documentElement && document.documentElement.dataset.sim) || 'lmu';
    const on = (el) => !!(el && el.checked === true);
    const calls = [READOUT_NAMES[readouts.value] || 'Standard'];
    if (straights) calls.push(on(straights) ? 'straights only' : 'any time');
    if (trafficForecast) calls.push(on(trafficForecast) ? 'traffic on' : 'traffic off');
    if (catchMode && CATCH_NAMES[catchMode.value]) calls.push(CATCH_NAMES[catchMode.value]);
    setSum('calls', calls.join(' · '));

    const person = [TONE_NAMES[toneSelect && toneSelect.value] || 'Clean'];
    const name = driverName && typeof driverName.value === 'string' ? driverName.value.trim() : '';
    person.push(name ? `calls you "${name}"` : 'no name');
    if (sim === 'iracing' && rivalRatings) person.push(on(rivalRatings) ? 'rival ratings on' : 'rival ratings off');
    setSum('personality', person.join(' · '));

    const coach = [];
    if (liveCoachToggle) {
      if (on(liveCoachToggle)) {
        const n = liveCoachCorners ? parseInt(liveCoachCorners.value, 10) : NaN;
        coach.push('On');
        if (n > 0) coach.push(n === 1 ? '1 corner' : `${n} corners`);
        if (on(liveCoachApproach)) coach.push('cues before corners');
      } else {
        coach.push('Off');
      }
    }
    if (sim === 'lmu' && paceReminder && /^\d+$/.test(String(paceReminder.value))) {
      coach.push(`pace check every ${paceReminder.value} laps`);
    }
    setSum('coach', coach.join(' · '));

    if (volume && /^\d+$/.test(String(volume.value))) setSum('volume', `${volume.value} % of sim audio`);

    const st = s || last;
    if (st) {
      let adv = '';
      if (st.progress && st.progress.voiceId === 'stt') adv = 'Downloading…';
      else if (!st.sttInstalled) adv = `${st.sttSizeMb || 148} MB to download`;
      else if (st.budget && typeof st.budget.remaining === 'number') adv = `${st.budget.remaining} left this month`;
      else adv = 'Ready';
      setSum('advanced', adv);
    }
  }

  /*
   * The (i) beside a label opens the long explanation under its row. One
   * delegated listener for the whole tab. Most rows are <label>s, so the
   * click is cancelled: otherwise opening the text would also flip the
   * switch the label belongs to.
   */
  function toggleMore(e) {
    const btn = e.target && e.target.closest ? e.target.closest('.eng-i') : null;
    if (!btn) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    const box = btn.closest('.field, .eng-tile');
    if (!box) return;
    const open = !box.hasAttribute('data-more');
    box.toggleAttribute('data-more', open);
    btn.setAttribute('aria-expanded', String(open));
  }

  const engView = document.querySelector('[data-view="engineer"]');
  if (engView) {
    engView.addEventListener('click', toggleMore);
    engView.addEventListener('keydown', toggleMore);
    engView.addEventListener('change', () => renderSummaries(null));
    engView.addEventListener('input', () => renderSummaries(null));
  }

  /* ---- the phrase reference ------------------------------------------------- */

  const sayFilter = $('#eng-say-filter');
  const sayEmpty = $('#eng-say-empty');

  /**
   * Grouped, columnar phrasebook. Groups come off the GRAMMAR table itself
   * (single source, same order the service ships), each phrase is a chip, and
   * the first phrase is the canonical one — visually louder so a new driver
   * learns the short form first. Rendered once; the filter only toggles
   * visibility.
   */
  function renderGrammar(grammar) {
    const groups = new Map(); // name → entries, insertion-ordered like GRAMMAR
    // Outside LMU (iRacing today) the questions only LMU can answer (virtual
    // energy, hybrid, reference pace, sector splits, brake wear) are left off
    // the list — the engineer says so if asked anyway (irEngineerAnswers.ts).
    // RaceRoom hides its own short list (r3eEngineerAnswers.ts); LMU hides the
    // rating question.
    const hidden = hiddenIntents(document.documentElement.dataset.sim);
    for (const g of grammar) {
      if (hidden.has(g.intent)) continue;
      const name = g.group || 'More';
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(g);
    }

    grammarEl.replaceChildren(
      ...[...groups.entries()].map(([name, entries]) => {
        const section = document.createElement('section');
        section.className = 'eng-say__group';

        const head = document.createElement('h3');
        head.className = 'eng-say__label';
        const title = document.createElement('span');
        title.textContent = name;
        const count = document.createElement('span');
        count.className = 'eng-say__count';
        count.textContent = String(entries.length);
        head.append(title, count);
        section.appendChild(head);

        for (const g of entries) {
          const row = document.createElement('div');
          row.className = 'eng-say__row';
          row.dataset.search = (
            name + ' ' + (INTENT_LABELS[g.intent] || g.intent) + ' ' + g.phrases.join(' ')
          ).toLowerCase();

          const what = document.createElement('div');
          what.className = 'eng-say__what';
          what.textContent = INTENT_LABELS[g.intent] || g.intent;
          row.appendChild(what);

          const chips = document.createElement('div');
          chips.className = 'eng-say__chips';
          g.phrases.forEach((p, i) => {
            const chip = document.createElement('span');
            chip.className = 'eng-say__chip' + (i === 0 ? ' eng-say__chip--primary' : '');
            chip.textContent = p;
            chips.appendChild(chip);
          });
          row.appendChild(chips);
          section.appendChild(row);
        }
        return section;
      }),
    );
  }

  /** Hide rows that don't match, groups that emptied, and say so when all did. */
  function applySayFilter() {
    const q = sayFilter.value.trim().toLowerCase();
    let any = false;
    for (const group of grammarEl.querySelectorAll('.eng-say__group')) {
      let visible = 0;
      for (const row of group.querySelectorAll('.eng-say__row')) {
        const hit = !q || row.dataset.search.includes(q);
        row.hidden = !hit;
        if (hit) visible++;
      }
      group.hidden = visible === 0;
      const count = group.querySelector('.eng-say__count');
      if (count) count.textContent = String(visible);
      if (visible) any = true;
    }
    sayEmpty.hidden = any;
  }

  /* ---- wiring ------------------------------------------------------------------ */

  sayFilter.addEventListener('input', applySayFilter);

  toggle.addEventListener('change', () => {
    void api.updateSettings({ engineerEnabled: toggle.checked });
  });
  readouts.addEventListener('change', () => {
    renderReadoutsHint();
    void api.updateSettings({ engineer: { readouts: readouts.value } });
  });
  if (straights) {
    straights.addEventListener('change', () => {
      void api.updateSettings({ engineer: { onlyStraights: straights.checked } });
    });
  }
  if (trafficForecast) {
    trafficForecast.addEventListener('change', () => {
      if (trafficForecastClear) trafficForecastClear.disabled = !trafficForecast.checked;
      window.APEX_FEATURE_CATALOG?.note('action:engineer.traffic-forecast');
      void api.updateSettings({ engineer: { trafficForecast: trafficForecast.checked } });
    });
  }
  if (trafficForecastClear) {
    trafficForecastClear.addEventListener('change', () => {
      window.APEX_FEATURE_CATALOG?.note('action:engineer.traffic-forecast');
      void api.updateSettings({ engineer: { trafficForecastClear: trafficForecastClear.checked } });
    });
  }
  if (liveCoachToggle) {
    liveCoachToggle.addEventListener('change', () => {
      void api.updateSettings({ engineer: { liveCoach: liveCoachToggle.checked } });
    });
  }
  if (liveCoachApproach) {
    liveCoachApproach.addEventListener('change', () => {
      void api.updateSettings({ engineer: { liveCoachApproach: liveCoachApproach.checked } });
    });
  }
  if (liveCoachCorners) {
    liveCoachCorners.addEventListener('change', () => {
      void api.updateSettings({ engineer: { liveCoachCorners: parseInt(liveCoachCorners.value, 10) } });
    });
  }
  if (toneSelect) {
    toneSelect.addEventListener('change', () => {
      renderToneHint();
      void api.updateSettings({ engineer: { radioTone: toneSelect.value } });
    });
  }
  // Saved when the field is left (or Enter): main cleans it, and the status
  // push shows what was kept ("Carl!!" → "Carl").
  if (driverName) {
    driverName.addEventListener('change', () => {
      void api.updateSettings({ engineer: { driverName: driverName.value } });
    });
  }
  if (rivalRatings) {
    rivalRatings.addEventListener('change', () => {
      void api.updateSettings({ engineer: { rivalRatings: rivalRatings.checked } });
    });
  }
  if (catchMode) {
    catchMode.addEventListener('change', () => {
      window.APEX_FEATURE_CATALOG?.note('action:engineer.catch-pace');
      void api.updateSettings({ engineer: { catchPace: catchMode.value } });
    });
  }
  // The window saves when a field is left (or Enter): main clamps it and keeps
  // it the right way round, and the status push shows what was actually saved.
  if (catchMin) {
    catchMin.addEventListener('change', () => {
      const v = parseFloat(catchMin.value);
      if (Number.isFinite(v)) void api.updateSettings({ engineer: { catchPaceMinGap: v } });
    });
  }
  if (catchMax) {
    catchMax.addEventListener('change', () => {
      const v = parseFloat(catchMax.value);
      if (Number.isFinite(v)) void api.updateSettings({ engineer: { catchPaceMaxGap: v } });
    });
  }
  if (catchEvery) {
    catchEvery.addEventListener('change', () => {
      void api.updateSettings({ engineer: { catchPaceEveryLaps: parseInt(catchEvery.value, 10) } });
    });
  }
  if (catchStyle) {
    catchStyle.addEventListener('change', () => {
      void api.updateSettings({ engineer: { catchPaceStyle: catchStyle.value } });
    });
  }
  paceReminder.addEventListener('change', () => {
    void api.updateSettings({
      engineer: { practicePaceReminderLaps: parseInt(paceReminder.value, 10) },
    });
  });
  // Echo instantly, save debounced — a drag through forty values is one write.
  // The new level applies to the next clip spoken (no restart), so the Radio
  // check button beside the title is the natural "hear it" step.
  let volumeTimer = null;
  volume.addEventListener('input', () => {
    volumeEcho.textContent = volume.value;
    if (volumeTimer) clearTimeout(volumeTimer);
    volumeTimer = setTimeout(() => {
      volumeTimer = null;
      void api.updateSettings({ engineer: { volume: parseInt(volume.value, 10) } });
    }, 150);
  });
  $('#eng-radio-check').addEventListener('click', async () => {
    const res = await api.engineerTest();
    if (res && res.ok === false && last) {
      statusEl.textContent = res.error;
      statusEl.className = 'eng-status eng-status--warn';
    }
  });
  $('#eng-ask').addEventListener('click', async () => {
    const res = await api.engineerAsk();
    if (res && res.ok === false) {
      statusEl.textContent = res.error;
      statusEl.className = 'eng-status eng-status--warn';
    }
  });

  if (sttDownload) {
    sttDownload.addEventListener('click', async () => {
      sttDownload.disabled = true;
      sttDownload.textContent = 'Downloading…';
      const res = await api.engineerDownloadStt();
      if (res && res.ok === false) {
        sttDownload.disabled = false;
        sttDownload.textContent = 'Retry download';
        sttStatus.textContent = res.error || 'Download failed';
        sttStatus.className = 'eng-status eng-status--warn';
      }
    });
  }

  async function rate(which) {
    if (!last || !last.lastCall || !last.lastCall.id || !api.engineerRate) return;
    const res = await api.engineerRate(last.lastCall.id, which);
    if (res && res.ok === false && sttStatus) {
      sttStatus.textContent = res.error || 'Could not save rating';
      sttStatus.className = 'eng-status eng-status--warn';
    }
  }
  const usefulBtn = $('#eng-rate-useful');
  const wrongBtn = $('#eng-rate-wrong');
  if (usefulBtn) usefulBtn.addEventListener('click', () => void rate('useful'));
  if (wrongBtn) wrongBtn.addEventListener('click', () => void rate('wrong'));

  api.onEngineerStatus(render);
  void api.engineerStatus().then(render, () => {
    statusEl.textContent = "Couldn't reach the engineer. Restart Apex AIO.";
    statusEl.className = 'eng-status eng-status--warn';
    showVoicesError();
  });
  void renderPtt();
})();
