/**
 * Turns an AIO TelemetryFrame into the flat view the dash draws.
 * Pure: no IO, no clock. Unknown is always `null` here, never the wire's -1.
 */
const UNKNOWN = -1;

/** Levels and times: the wire's -1 (or any negative) means unknown. */
const pos = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
/** A lap time: zero is as meaningless as unknown. */
const lapTime = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
/** Signed channels: only the exact sentinel is unknown; -1.2 s is a real delta. */
const signed = (v) => (typeof v === 'number' && Number.isFinite(v) && v !== UNKNOWN ? v : null);

/** Same rule as the AIO speedos: a bad rev limit gives 0, never a red panel. */
function revFraction(rpm, maxRpm) {
  if (!(rpm > 0) || !(maxRpm > 1000)) return 0;
  return Math.min(1, rpm / maxRpm);
}

/** Delta to the session best, else to the stored all-time best. */
function deltaOf(player) {
  const pd = player.paceDeltas || {};
  const session = signed(pd.tSession);
  if (session !== null) {
    const ref = lapTime(pd.refSessionSec);
    return {
      delta: session,
      predicted: lapTime(pd.predictedLapSec) ?? (ref === null ? null : ref + session),
      ref: 'SESSION BEST',
    };
  }
  const all = signed(pd.tAllTime);
  if (all !== null) {
    const ref = lapTime(pd.refAllTimeSec);
    return { delta: all, predicted: ref === null ? null : ref + all, ref: 'ALL-TIME BEST' };
  }
  const plain = signed(player.lap && player.lap.delta);
  if (plain !== null) {
    const best = lapTime(player.lap.best);
    return { delta: plain, predicted: best === null ? null : best + plain, ref: 'BEST' };
  }
  return { delta: null, predicted: null, ref: null };
}

/** Nearest car on the road each way. Cars in the pits are not traffic. */
function neighbours(frame) {
  const rows = Array.isArray(frame.relative) ? frame.relative : [];
  let ahead = null;
  let behind = null;
  for (const r of rows) {
    if (r.isPlayer || r.inPit || !Number.isFinite(r.relativeGapSec)) continue;
    const g = r.relativeGapSec;
    if (g >= 0 && (!ahead || g < ahead.relativeGapSec)) ahead = r;
    if (g < 0 && (!behind || g > behind.relativeGapSec)) behind = r;
  }

  const cars = Array.isArray(frame.standings) ? frame.standings : [];
  const lengthM = pos(frame.session && frame.session.trackLengthM);
  const fracOf = (slot) => {
    const c = cars.find((s) => s.slotId === slot);
    return c ? pos(c.lapFraction) : null;
  };
  const me = fracOf(frame.player.slotId);

  const view = (r) => {
    if (!r) return null;
    let metres = null;
    const them = fracOf(r.slotId);
    if (lengthM && me !== null && them !== null) {
      let d = them - me;
      if (d > 0.5) d -= 1;
      if (d < -0.5) d += 1;
      // Road distance and time gap must agree on which side the car is.
      if (d === 0 || d > 0 === r.relativeGapSec >= 0) metres = Math.round(Math.abs(d) * lengthM);
    }
    return {
      sec: Math.abs(r.relativeGapSec),
      metres,
      name: r.driverName || '',
      num: r.carNumber || '',
      cls: r.carClass || '',
    };
  };
  return { ahead: view(ahead), behind: view(behind) };
}

/** LMU cars carry fuel AND virtual energy; whichever runs out first is the answer. */
function fuelOf(f) {
  if (!f) return { laps: null, by: 'FUEL', litres: null, capacity: null, perLap: null, energyPct: null, est: false, pitNow: false };
  const fuelLaps = pos(f.lapsRemaining);
  const energyLaps = pos(f.virtualEnergyLapsRemaining);
  const energyBinds = energyLaps !== null && (fuelLaps === null || energyLaps < fuelLaps);
  const cap = pos(f.capacityLiters);
  return {
    laps: energyBinds ? energyLaps : fuelLaps,
    by: energyBinds ? 'ENERGY' : 'FUEL',
    litres: pos(f.levelLiters),
    capacity: cap > 0 ? cap : null,
    perLap: pos(f.perLapAvgLiters),
    energyPct: pos(f.virtualEnergyPct),
    est: f.perLapEstimated === true,
    pitNow: f.pitThisLap === true,
  };
}

function tyre(t) {
  const c = signed(t && t.tempC);
  return {
    c,
    opt: signed(t && t.optimalTempC),
    kpa: pos(t && t.pressureKpa) || null, // 0 is what the garage publishes for "none"
    wear: pos(t && t.wear),
  };
}

function aidsOf(frame) {
  const rows = (frame.mfd && frame.mfd.aids) || frame.driverAids || [];
  const get = (key) => rows.find((a) => a.key === key) || null;
  const step = (key) => {
    const a = get(key);
    if (!a) return null;
    return { v: String(a.value), max: a.maxValue > a.minValue ? a.maxValue : null, linked: /linked/i.test(a.text || '') };
  };
  const bias = get('BRAKE_BIAS');
  const front = bias && /^(\d+(?:\.\d+)?)/.exec(bias.text || '');
  return {
    bias: front ? Number(front[1]).toFixed(1) : null,
    abs: step('abs'),
    tc: step('tc'),
    slip: step('tcSlip'),
    power: step('tcCut'),
  };
}

function buildView(frame) {
  const p = frame.player;
  const s = frame.session || {};
  const pd = p.paceDeltas || {};
  const lap = p.lap || {};
  const T = p.tyres || {};
  // The garage sends rpm -1 and gear -1 together: unknown, not reverse.
  const rpm = pos(p.rpm);
  const view = {
    gear: rpm === null ? null : p.gear,
    rpm,
    maxRpm: p.maxRpm > 1000 ? p.maxRpm : null,
    kph: pos(p.speedKph),
    tcOn: (p.pedals && p.pedals.tc) || 0,
    absOn: (p.pedals && p.pedals.abs) || 0,
    limiter: !!(p.pit && p.pit.limiterOn === true),
    onTrack: s.onTrack !== false,
    // In the garage the feed holds a stale second or so; that is not a lap.
    lapSec: s.onTrack === false ? null : pos(pd.lapTimeSec) ?? pos(lap.current),
    last: lapTime(lap.last) ?? lapTime(pd.lastLapSec),
    best: lapTime(lap.best),
    ...deltaOf(p),
    ...neighbours(frame),
    fuel: fuelOf(frame.fuel),
    tyres: [T.frontLeft, T.frontRight, T.rearLeft, T.rearRight].map(tyre),
    compound: (T.frontLeft && T.frontLeft.compound) || '',
    aids: aidsOf(frame),
  };
  return view.onTrack ? view : parked(view);
}

/**
 * Back in the garage the feed keeps repeating the car's last reading from the
 * track (4th gear, 198 km/h). Blank what only means something while driving;
 * fuel, tyre wear and the car's settings still hold.
 */
function parked(view) {
  return {
    ...view,
    gear: null, rpm: null, kph: null, tcOn: 0, absOn: 0, limiter: false,
    delta: null, predicted: null, ahead: null, behind: null,
    tyres: view.tyres.map((t) => ({ ...t, c: null, kpa: null })),
  };
}

/** Lays a fresh 60 Hz shared-memory read of the driven car over the 30 Hz view. */
function overlayFast(view, car) {
  if (!car) return view;
  return {
    ...view,
    gear: car.gear,
    rpm: car.rpm,
    maxRpm: car.maxRpm > 1000 ? car.maxRpm : view.maxRpm,
    kph: car.speedKph,
    tcOn: car.tc || 0,
    absOn: car.abs || 0,
    limiter: car.limiterOn === null ? view.limiter : car.limiterOn,
  };
}

// CommonJS for the worker; a plain <script> for the Dash overlay page
// (ui/overlay.html, served by the overlay server at /dash/model.js), where
// buildView is a global.
if (typeof module === 'object' && module.exports) module.exports = { buildView, overlayFast, revFraction };
