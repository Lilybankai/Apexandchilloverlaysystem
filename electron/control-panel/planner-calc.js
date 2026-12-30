/**
 * planner-calc.js: the stint plan's arithmetic for the Team tab.
 * -----------------------------------------------------------------------------
 * The phone and this app must show the same times, warnings and drafts, so
 * everything down to "Desktop only" is the phone's
 * mobile/src/features/team/planner-calc.ts in plain JavaScript.
 * scripts/test-planner-calc.js runs both on the same races and fails when they
 * disagree: change them together.
 *
 * All times are UTC ms; `now` is passed in. Loaded as a classic script by the
 * panel (window.APEX_PLANNER) and require()d by the test.
 */

(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.APEX_PLANNER = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const MIN = 60_000, HOUR = 60 * MIN;
  const FLAG_GRACE = MIN;
  const ms = (iso) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? t : null; };
  const bySeq = (s) => [...s].sort((a, b) => a.seq - b.seq);

  const hoursOf = (e) => Math.max(1, Math.ceil(e.length_min / 60));

  /** What the car last said of itself counts for this long, and only for the stint it is on. */
  const LIVE_FOR = 10 * MIN;
  function liveOf(b, now) {
    const l = b.live, at = ms(l?.live_at);
    if (!l || at === null || now - at > LIVE_FOR) return null;
    const on = b.stints.find((s) => s.status === 'on_track');
    return on && on.id === l.live_stint ? { boxAt: ms(l.box_at), flagAt: ms(l.flag_at), lapsLeft: l.laps_left ?? null } : null;
  }

  function computeRace(b, now) {
    const s = bySeq(b.stints);
    const stamped = ms(s[0]?.actual_start_at) ?? ms(b.event.actual_start_at_utc);
    const started = stamped !== null;
    const start = stamped ?? ms(b.event.start_at_utc) ?? 0;
    const live = liveOf(b, now), flagAt = live?.flagAt ?? start + b.event.length_min * MIN;
    const aStart = s.map((x, i) => ms(x.actual_start_at) ?? (i === 0 && started ? start : null));
    const aEnd = s.map((x, i) => ms(x.actual_end_at) ?? (x.status === 'done' ? ms(s[i + 1]?.actual_start_at) : null));
    for (let i = 1; i < s.length; i++) {
      if (aStart[i] === null && aEnd[i - 1] !== null && (s[i].status !== 'planned' || s[i - 1].status === 'done')) aStart[i] = aEnd[i - 1];
    }
    // The car's own fuel or energy says when this stint ends, once it is known.
    const on = s.findIndex((x) => x.status === 'on_track');
    const boxAt = live?.boxAt != null && aStart[on] != null && live.boxAt > aStart[on] ? live.boxAt : null;
    // Later stints use the real average of finished ones; until one is done, this one's length by the car, else the planned length.
    const lengths = s.flatMap((x, i) => (x.status === 'done' && aStart[i] != null && aEnd[i] != null && aEnd[i] > aStart[i] ? [aEnd[i] - aStart[i]] : []));
    const avgStintMs = lengths.length ? lengths.reduce((a, x) => a + x, 0) / lengths.length
      : boxAt !== null && boxAt - aStart[on] >= (b.event.planned_stint_min * MIN) / 2 ? boxAt - aStart[on] : b.event.planned_stint_min * MIN;
    const rows = [];
    let prev = start;
    s.forEach((stint, i) => {
      const from = aStart[i] ?? (i === 0 ? start : prev);
      let end = aEnd[i] ?? (i === on && boxAt !== null ? boxAt : from + avgStintMs);
      // A stint that has overrun ends now at the earliest; everything after slides back.
      if (started && aEnd[i] === null && aStart[i] !== null && stint.status !== 'done') end = Math.max(end, Math.min(now, flagAt));
      prev = end;
      const after = s[i + 1];
      rows.push({
        stint, index: i, actualStart: aStart[i], actualEnd: aEnd[i], start: from, end, beyondFinish: from >= flagAt - FLAG_GRACE,
        pitCall: !after ? 'finish' : after.planned_tyre_set !== stint.planned_tyre_set ? 'fuel_tyres' : 'fuel_only',
      });
    });
    const todo = s.findIndex((x) => x.status !== 'done');
    const current = on >= 0 ? on : todo >= 0 ? todo : null;
    return { rows, start, started, flagAt, over: started && now >= flagAt, current, next: current !== null && current + 1 < s.length ? current + 1 : null, avgStintMs, live: boxAt === null ? null : { boxAt, lapsLeft: live.lapsLeft } };
  }

  const availabilityOf = (b, driver, hour) => b.availability.find((a) => a.driver_id === driver && a.hour_index === hour)?.value ?? null;

  function coverByHour(b) {
    const at = ms(b.event.start_at_utc) ?? 0;
    return Array.from({ length: hoursOf(b.event) }, (_, hour) => {
      const v = b.drivers.map((d) => availabilityOf(b, d.id, hour));
      const yes = v.filter((x) => x === 'Y').length, maybe = v.filter((x) => x === 'M').length;
      const need = b.event.min_drivers_per_hour, gap = yes + maybe < need;
      return { hour, at: at + hour * HOUR, yes, maybe, gap, level: yes >= need ? 'ok' : gap ? 'gap' : 'thin' };
    });
  }

  /** Race hour a moment falls in, counted from the start as the web app does. */
  const hourAt = (b, race, t) => Math.min(hoursOf(b.event) - 1, Math.max(0, Math.floor((t - race.start) / HOUR + 1e-9)));

  /** A few minutes past the hour is drift in the projection, not a clash. */
  const OVERLAP_MIN = 10 * MIN;

  /** Is the driver marked "no" while this stint runs? Hours count from the start, as in the web app. */
  function awayDuring(b, race, driver, from, to) {
    if (!driver) return null;
    const end = Math.min(to, race.flagAt), n = hoursOf(b.event);
    const hour = (t) => hourAt(b, race, t);
    for (let h = hour(from); h <= hour(end - 1); h++) {
      if (availabilityOf(b, driver, h) !== 'N') continue;
      const s = Math.max(from, race.start + h * HOUR), e = Math.min(end, race.start + (h + 1) * HOUR);
      if (h !== hour(from) && e - s < OVERLAP_MIN) continue;
      if (h !== hour(from)) return { kind: 'leaves', at: race.start + h * HOUR };
      let back = h;
      while (back < n && availabilityOf(b, driver, back) === 'N') back++;
      // They went before this stint: say when they left, if they were ever there.
      let gone = h;
      while (gone > 0 && availabilityOf(b, driver, gone - 1) === 'N') gone--;
      return gone > 0 ? { kind: 'leaves', at: race.start + gone * HOUR } : { kind: 'away', at: back < n ? race.start + back * HOUR : null };
    }
    return null;
  }

  const lengthMin = (r) => (r.actualEnd !== null || r.stint.status !== 'planned' ? (r.end - r.start) / MIN : r.stint.planned_min);

  function step(prev, r, driver) {
    const min = lengthMin(r), set = r.stint.planned_tyre_set;
    return driver && prev?.driver === driver ? { driver, min: prev.min + min, set } : { driver, min, set };
  }

  function clashOf(b, race, r, driver, prev) {
    if (!driver) return { kind: 'nobody' };
    const away = awayDuring(b, race, driver, r.start, r.end);
    if (away) return { kind: 'away', away };
    const run = step(prev, r, driver);
    if (prev?.driver !== driver) return null;
    if (run.min > b.event.max_continuous_min) return { kind: 'too_long', min: b.event.max_continuous_min };
    // Staying in on the same tyres is a planned double stint. New tyres and no swap is a slip.
    if (prev.set === null || r.stint.planned_tyre_set === null || prev.set !== r.stint.planned_tyre_set) return { kind: 'back_to_back' };
    return null;
  }

  /** Stints that can still be changed. */
  const isOpen = (race, r) => r.stint.status === 'planned' && !r.beyondFinish && !race.over;

  /** Problems with the stints still to come, by row index. */
  function findClashes(b, race) {
    const out = new Map();
    let run = null;
    for (const r of race.rows) {
      const c = isOpen(race, r) ? clashOf(b, race, r, r.stint.driver_id, run) : null;
      if (c) out.set(r.index, c);
      run = step(run, r, r.stint.driver_id);
    }
    return out;
  }

  /** What would be wrong with this driver in this stint, the rest of the plan unchanged. */
  function clashIf(b, race, index, driver) {
    let run = null;
    for (const r of race.rows.slice(0, index))
      run = step(run, r, r.stint.driver_id);
    return clashOf(b, race, race.rows[index], driver, run);
  }

  /**
   * The fewest driver changes that clear the clashes. Dynamic programming over
   * (who is in the car, how long for): a clash costs far more than a change, a
   * "maybe" hour costs a little, and ties go to whoever has driven least.
   */
  function fixClashes(b, race) {
    if (!findClashes(b, race).size) return { changes: [], left: 0 };
    const driven = new Map();
    for (const r of race.rows)
      if (r.stint.status !== 'planned' && r.stint.driver_id) driven.set(r.stint.driver_id, (driven.get(r.stint.driver_id) ?? 0) + lengthMin(r));
    const most = Math.max(1, ...driven.values());
    let layer = new Map([['', { run: null, cost: 0, picks: [] }]]);
    for (const r of race.rows) {
      const next = new Map();
      const open = isOpen(race, r);
      const options = open ? b.drivers.map((d) => d.id) : [r.stint.driver_id];
      if (open && !options.length) options.push(r.stint.driver_id);
      for (const n of layer.values())
        for (const d of options) {
          let cost = n.cost;
          if (open && d) {
            const c = clashOf(b, race, r, d, n.run);
            if (c) cost += c.kind === 'back_to_back' ? 400 : 1000;
            if (d !== r.stint.driver_id) cost += 10 + (driven.get(d) ?? 0) / most;
            const v = availabilityOf(b, d, hourAt(b, race, r.start));
            cost += v === 'M' ? 4 : v === null ? 2 : 0;
          }
          const run = step(n.run, r, d), key = `${run.driver}|${Math.round(run.min)}|${run.set}`;
          const old = next.get(key);
          if (!old || cost < old.cost) next.set(key, { run, cost, picks: [...n.picks, d] });
        }
      layer = next;
    }
    const best = [...layer.values()].reduce((a, x) => (x.cost < a.cost ? x : a));
    const changes = race.rows.flatMap((r, i) => (best.picks[i] && best.picks[i] !== r.stint.driver_id ? [{ index: i, stintId: r.stint.id, from: r.stint.driver_id, to: best.picks[i] }] : []));
    const after = applyChanges(b, changes);
    return { changes, left: findClashes(after, { ...race, rows: race.rows.map((r) => ({ ...r, stint: after.stints.find((s) => s.id === r.stint.id) })) }).size };
  }

  const applyChanges = (b, changes) => ({ ...b, stints: b.stints.map((s) => { const c = changes.find((x) => x.stintId === s.id); return c ? { ...s, driver_id: c.to } : s; }) });

  /** The race that matters: running, else next to start, else the last one. */
  function pickEvent(events, now) {
    const from = (e) => ms(e.actual_start_at_utc) ?? ms(e.start_at_utc) ?? 0;
    const end = (e) => from(e) + e.length_min * MIN;
    const running = events.filter((e) => e.status === 'live' && end(e) > now - HOUR).sort((a, b) => from(b) - from(a))[0];
    if (running) return running;
    const ahead = events.filter((e) => e.status !== 'finished' && end(e) > now).sort((a, b) => from(a) - from(b))[0];
    return ahead ?? [...events].sort((a, b) => from(b) - from(a))[0] ?? null;
  }

  const nextAvail = (v) => (v === 'Y' ? 'M' : v === 'M' ? 'N' : 'Y');

  /* ---- Making a plan ---- */

  /** Full laps on a tank, and the minutes from one stop to the next including the stop. Null until the numbers are there. */
  function stintLength(b) {
    if (!b.tank || !b.perLap || !b.lapSec) return null;
    const laps = Math.floor(b.tank / b.perLap + 1e-9);
    const min = Math.round((laps * b.lapSec + (b.pitSec ?? 0) + (b.tyreSec ?? 0)) / 60);
    return laps >= 1 && min >= 5 && min <= 600 ? { laps, min } : null;
  }

  /** Stints on each set of tyres. */
  function strategyBlocks(strategy, n) {
    if (n <= 0) return [];
    if (strategy !== 'triples_doubles_ends') {
      const size = strategy === 'singles' ? 1 : strategy === 'doubles' ? 2 : 3;
      const blocks = Array.from({ length: Math.ceil(n / size) }, (_, i) => Math.min(size, n - i * size));
      // Two doubles rather than a triple and a lonely single.
      if (size === 3 && blocks.length > 1 && blocks.at(-1) === 1) blocks.splice(-2, 2, 2, 2);
      return blocks;
    }
    if (n <= 4) return n <= 2 ? [n] : [2, n - 2];
    const middle = Array(Math.floor((n - 4) / 3)).fill(3), rest = (n - 4) % 3;
    if (rest === 2) middle.push(2);
    if (rest === 1) {
      if (middle.length) middle.splice(-1, 1, 2, 2);
      else middle.push(1);
    }
    return [2, ...middle, 2];
  }

  /** The longest run on one set that one driver may do. */
  const usualStrategy = (e) => (e.planned_stint_min * 2 <= e.max_continuous_min ? 'doubles' : 'singles');

  /** A first plan, ported from the web app: one driver per set of tyres, in turn, whoever is free for those hours first and least driven next. */
  function generateDraft(b, strategy) {
    const { length_min, planned_stint_min } = b.event;
    const drivers = [...b.drivers].sort((x, y) => x.sort - y.sort), driven = new Map(), out = [];
    let pointer = 0, elapsed = 0;
    strategyBlocks(strategy, Math.max(1, Math.ceil(length_min / planned_stint_min))).forEach((size, set) => {
      const min = size * planned_stint_min, hours = new Set();
      for (let t = elapsed; t < elapsed + min; t += 15)
        hours.add(Math.min(hoursOf(b.event) - 1, Math.floor(t / 60)));
      let pick = null, best = -Infinity;
      for (let k = 0; k < drivers.length; k++) {
        const d = drivers[(pointer + k) % drivers.length];
        if (drivers.length > 1 && d.id === out.at(-1)?.driver_id) continue;
        let free = 0;
        for (const h of hours) {
          const v = availabilityOf(b, d.id, h);
          free += v === 'Y' ? 2 : v === 'M' ? 1 : v === 'N' ? -10 : 0;
        }
        const score = free * 1000 - (driven.get(d.id) ?? 0);
        if (score > best) {
          best = score;
          pick = d;
        }
      }
      if (pick) {
        pointer = (drivers.indexOf(pick) + 1) % drivers.length;
        driven.set(pick.id, (driven.get(pick.id) ?? 0) + min);
      }
      for (let k = 0; k < size; k++)
        out.push({ seq: out.length + 1, driver_id: pick?.id ?? null, planned_min: planned_stint_min, planned_tyre_set: set + 1 });
      elapsed += min;
    });
    return out;
  }

  const planOf = ({ id, seq, driver_id, planned_min, planned_tyre_set }) => ({ id, seq, driver_id, planned_min, planned_tyre_set });

  /** A race that got longer, shorter, or changed its stint length before the start: the drivers already picked stay, new stints are nobody's. */
  function resizePlan(b) {
    const s = bySeq(b.stints).map(planOf), min = b.event.planned_stint_min;
    return Array.from({ length: Math.max(1, Math.ceil(b.event.length_min / min)) }, (_, i) => (s[i]
      ? { ...s[i], seq: i + 1, planned_min: min }
      : { seq: i + 1, driver_id: null, planned_min: min, planned_tyre_set: (s.at(-1)?.planned_tyre_set ?? 0) + i - s.length + 1 }));
  }

  /** New tyres before a stint, or the ones already on. Later stints keep their own choice, so their set numbers move along. */
  function setTyres(b, index, fresh) {
    const s = bySeq(b.stints).map(planOf), was = s.map((x) => x.planned_tyre_set);
    for (let i = index; i < s.length; i++) {
      const before = s[i - 1]?.planned_tyre_set ?? (i ? 1 : 0), change = i === index ? fresh : was[i] !== was[i - 1];
      s[i].planned_tyre_set = i === 0 ? 1 : before + (change ? 1 : 0);
    }
    return s.filter((x, i) => x.planned_tyre_set !== was[i]);
  }

  /** Tyres left against the stops still planned before the flag. Null when the race has no limit. */
  function tyresOf(b, race) {
    const all = b.event.tyre_allocation ?? 0;
    if (!all) return null;
    const done = race.rows.map((r) => r.stint).filter((s) => s.status === 'done');
    const full = done.filter((s) => s.tyre_change === 'new4').length, half = done.filter((s) => s.tyre_change && s.tyre_change !== 'none' && s.tyre_change !== 'new4').length;
    const extra = race.rows.reduce((n, r) => n + (r.stint.extra_tyres ?? 0), 0);
    const left = b.event.tyres_left_override ?? all - 4 * (1 + full) - 2 * half - extra;
    const stops = race.rows.filter((r) => r.stint.status !== 'done' && !r.beyondFinish && r.pitCall === 'fuel_tyres');
    const short = stops[Math.floor(Math.max(0, left) / 4)];
    return { left, needed: 4 * stops.length, shortAt: short ? short.index + 1 : null };
  }

  /** Minutes behind the planned timetable at the last stop made, or at the next one when the car says when; negative is ahead. */
  function lateBy(race) {
    let planned = 0, late = 0;
    for (const r of race.rows) {
      planned += r.stint.planned_min;
      if (r.actualEnd !== null || (race.live && r.index === race.current)) late = Math.round((r.end - race.start) / MIN - planned);
    }
    return late;
  }

  /** Minutes of the race after the last planned stint. */
  function uncovered(race) {
    const end = race.rows.at(-1)?.end;
    return end === undefined || end >= race.flagAt - FLAG_GRACE ? 0 : Math.round((race.flagAt - end) / MIN);
  }

  /* ---- Desktop only ---- */

  /** Each driver's time in the car up to the flag, against an even split of the race. */
  function sharesOf(b, race) {
    const fair = b.drivers.length ? b.event.length_min / b.drivers.length : 0;
    return new Map(b.drivers.map((d) => {
      let min = 0;
      let done = 0;
      for (const r of race.rows) {
        if (r.stint.driver_id !== d.id) continue;
        const m = Math.max(0, Math.min(r.end, race.flagAt) - r.start) / MIN;
        min += m;
        if (r.stint.status === 'done') done += m;
      }
      return [d.id, { min, done, fair }];
    }));
  }

  /** The moment the clocks change between two times in a zone (the viewer's own by default), and which way. */
  function clockChange(from, to, timeZone) {
    const f = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
    });
    const offset = (t) => {
      const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, Number(x.value)]));
      return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(t / MIN) * MIN) / MIN;
    };
    const step = 15 * MIN; // every zone on earth changes on a quarter hour
    for (let t = Math.ceil(from / step) * step; t <= to; t += step) {
      const by = offset(t) - offset(t - step);
      if (by) return { at: t, forward: by > 0 };
    }
    return null;
  }

  /**
   * Fuel tab layout -> the track name the plan stores. The phone and the
   * automatic stops look a race up by it, so it is the lap log's name.
   */
  const TRACK_KEYS = {
    portimao_gp: 'algarve-international-circuit_4635', imola_gp: 'autodromo-enzo-e-dino-ferrari_4901',
    monza_gp: 'autodromo-nazionale-monza_5781', monza_curva_grande: 'monza-curva-grande-circuit_5745',
    interlagos_gp: 'aut-dromo-jos-carlos-pace_4273', bahrain_gp: 'bahrain-international-circuit_5387',
    bahrain_endurance: 'bahrain-endurance-circuit_6257', bahrain_outer: 'bahrain-outer-circuit_3511',
    bahrain_paddock: 'bahrain-paddock-circuit_3811', barcelona_gp: 'circuit-de-barcelona_4655',
    lemans_full: 'circuit-de-la-sarthe_13624', lemans_mulsanne: 'circuit-de-la-sarthe-mulsanne_13561',
    spa_gp: 'circuit-de-spa-francorchamps_6982', spa_endurance: 'circuit-de-spa-francorchamps-endurance_6982',
    cota_gp: 'circuit-of-the-americas_5497', cota_national: 'cota-national-circuit_3707',
    daytona_road: 'daytona-international-speedway-road-course_5734', fuji_gp: 'fuji-speedway_4536',
    fuji_classic: 'fuji-speedway-classic_4502', qatar_gp: 'lusail-international-circuit_5405',
    qatar_short: 'lusail-short-circuit_3676', paul_ricard_gp: 'paul-ricard-elms_5807',
    paul_ricard_1a: 'paul-ricard-1a_5699', paul_ricard_1av2: 'paul-ricard-1a-v2_5758',
    paul_ricard_1av2_short: 'paul-ricard-1a-v2-short_5162', paul_ricard_3a: 'paul-ricard-3a_3752',
    sebring_full: 'sebring-international-raceway_5820', sebring_school: 'sebring-school-circuit_3083',
    silverstone_gp_wec: 'silverstone-grand-prix-circuit-wec_5869',
    silverstone_international: 'silverstone-international-circuit_2962',
    silverstone_national: 'silverstone-national-circuit_2634', laguna_seca: 'weathertech-raceway-laguna-seca_3590',
    long_beach: 'grand-prix-of-long-beach_3187', road_atlanta: 'michelin-raceway-road-atlanta_4083',
    watkins_glen_gp: 'watkins-glen-international_5455', watkins_glen_short: 'watkins-glen-short_3933',
    indianapolis_rc: 'indianapolis-road-course_3905',
  };
  const CLASS_KEYS = { hypercar: 'HYPERCAR', lmp2: 'LMP2', lmp3: 'LMP3', gte: 'GTE', lmgt3: 'GT3' };
  // The length on the end is measured, so it differs by a few metres from one source to the next.
  const trackBase = (key) => key.toLowerCase().replace('-circuit-elms', '-circuit-wec').replace(/[-_]\d{4,5}$/, '');
  /** The Fuel tab's layout for a stored track, or undefined. */
  const layoutOfTrack = (key) => (key ? Object.keys(TRACK_KEYS).find((id) => trackBase(TRACK_KEYS[id]) === trackBase(key)) : undefined);
  /** The Fuel tab's class for a stored one, or undefined. */
  const fuelClassOf = (key) => (key ? Object.keys(CLASS_KEYS).find((id) => CLASS_KEYS[id] === key.replace('_ELMS', '')) : undefined);

  /**
   * A starting point for the stint length from what the Fuel tab knows about a
   * circuit and class (fuel-data.js, fuel-strategy.js, the measured pit
   * coefficients), or null where it knows nothing.
   */
  function guessBasis(data, strategy, coeffs, layoutId, classId) {
    const car = data && data.CARS[classId] && data.CARS[classId][0];
    const lapSec = car && data.getDefaultLapTime(layoutId, classId);
    if (!lapSec) return null;
    const energy = data.classUsesVirtualEnergy(classId);
    const tank = energy ? 100 : data.getDefaultTankCapacity(classId, car.id, layoutId);
    const perLap = energy
      ? data.getDefaultEnergyPerLap(classId, car.id, layoutId)
      : data.getDefaultFuelPerLap(classId, car.id, layoutId);
    const pit = strategy.pitParamsFor({ coeffs, classId, layoutId, useVirtualEnergy: energy });
    const fill = strategy.refuelSeconds(tank, pit.refuelRatePerSec, pit.refuelFixedSec);
    return { tank, perLap, lapSec: Math.round(lapSec), pitSec: Math.round(pit.pitLaneLossSec + fill), tyreSec: Math.round(pit.tyreChangeSec) };
  }

  /** The last stop logged and who got in, for as long as it can be taken back. */
  function lastStop(b) {
    const s = bySeq(b.stints);
    const i = s.findLastIndex((x) => x.status === 'done');
    if (i < 0) return null;
    if (b.event.status === 'finished') return { ended: s[i], next: null };
    return s[i + 1]?.status === 'on_track' ? { ended: s[i], next: s[i + 1] } : null;
  }

  return {
    MIN, HOUR, hoursOf, computeRace, availabilityOf, coverByHour, hourAt, awayDuring, isOpen,
    findClashes, clashIf, fixClashes, applyChanges, pickEvent, nextAvail, stintLength,
    strategyBlocks, usualStrategy, generateDraft, resizePlan, setTyres, tyresOf, lateBy,
    uncovered, sharesOf, clockChange, TRACK_KEYS, CLASS_KEYS, trackBase, layoutOfTrack,
    fuelClassOf, guessBasis, lastStop,
  };
});
