/** The demo race: Spa 6 Hours, Reed in #46, P4, energy running out. Ticks on its own clock. Pure. */
import type { History, Payload, RelayRow, Row, Tyre } from './model';
import type { Bundle, Stint } from './planner-calc';
import { SPA } from './demo-track.ts';

export type Team = { id: string; name: string; invite_code: string; role: string; members: { user_id: string; name: string; role: string }[] };
export const DEMO_ME = 'demo-user';
export const DEMO_TEAMS: Team[] = [{
  id: 'demo-team', name: 'Apex Endurance', invite_code: 'APX-7KQ4MD', role: 'owner',
  members: [{ user_id: DEMO_ME, name: 'You', role: 'owner' }, { user_id: 'demo-carl', name: 'Reed', role: 'member' }, { user_id: 'demo-dev', name: 'Dev', role: 'member' }, { user_id: 'demo-ollie', name: 'Ollie', role: 'member' }],
}];

const LENGTH = 6 * 3600, LEFT = 2 * 3600 + 45 * 60 + 52, LAP = 139.4;
/** When the demo race started, so that 2:45:52 is left when the app opens. */
export const DEMO_START = Math.floor(Date.now() / 1000) * 1000 - (LENGTH - LEFT) * 1000;
const OPENED = DEMO_START + (LENGTH - LEFT) * 1000;
const STINT = 28;

const FIELD: [string, string, string, number, number][] = [
  // number, driver, class, seconds ahead of us now (+ = ahead), seconds a lap they lose to us
  ['7', 'Moreau', 'Hypercar', 912, -9], ['12', 'Tanaka', 'Hypercar', 871, -9], ['8', 'Hartley', 'Hypercar', 804, -8.6],
  ['33', 'Keller', 'LMGT3', 41.2, -0.1], ['77', 'Voss', 'LMGT3', 18.4, 0.1], ['92', 'Lindqvist', 'LMGT3', 3.8, 0.55],
  ['46', 'Reed', 'LMGT3', 0, 0], ['31', 'Okafor', 'LMGT3', -11.2, 0.05], ['59', 'Brandt', 'LMGT3', -14.9, 0.2],
  ['21', 'Rossi', 'LMGT3', -38.6, 0.3], ['95', 'Mercer', 'LMGT3', -61.3, 0.4], ['54', 'Castel', 'LMGT3', -84, 0.5],
];
const tyre = (wear: number, temp: number, brake: number, kpa: number): Tyre => ({
  wear, tempC: temp, innerC: temp + 4, middleC: temp, outerC: temp - 5, pressureKpa: kpa, brakeTempC: brake, optimalTempC: 92, compound: 'Medium',
});

/** The car `laps` laps after the app opened (negative = before). */
export function demoPayload(now: number): Payload {
  const t = (now - OPENED) / 1000, laps = t / LAP;
  // 3.4 laps in hand, then a stop and a full stint.
  const left = laps <= 3 ? 3.4 - laps : STINT + 0.4 - ((laps - 3) % STINT);
  const stopped = laps > 3 ? 1 : 0;
  const used = laps <= 3 ? 0 : 1 - (left - 0.4) / STINT;
  const wear = (w: number, rate: number) => (stopped ? 1 - used * 0.45 : w - laps * rate);
  const progress = 83.42 + laps;
  const rows: Row[] = FIELD.map(([num, name, cls, ahead, loss], i) => {
    const gap = ahead - loss * laps;
    const paceLap = LAP + loss - (cls === 'Hypercar' ? 0 : 0);
    const p = progress + gap / LAP;
    return {
      slotId: i + 1, position: i + 1, classPosition: cls === 'Hypercar' ? i + 1 : i - 2, driverName: name, carNumber: num, carClass: cls,
      lapsCompleted: Math.floor(p), lapFraction: p - Math.floor(p), lastLapSec: Math.round((paceLap + Math.sin(i * 7 + Math.floor(p)) * 0.4) * 1000) / 1000,
      bestLapSec: cls === 'Hypercar' ? 127.3 + i * 0.2 : 138.3 + (i % 5) * 0.2, avg5Sec: paceLap,
      gapToClassLeaderSec: cls === 'Hypercar' ? 912 - gap : 41.2 + 0.1 * laps - gap, classLapsBehindExact: 0,
      inPit: num === '95' && t > 20 && t < 50, retired: num === '54', pitStops: 2, virtualEnergy: 0.4, isPlayer: num === '46', tyreCompound: 'Medium',
      ...(num === '59' ? { penalties: 1, penaltyKind: 'drive-through' } : {}),
    };
  });
  // Reed's last lap in the design.
  rows[6]!.lastLapSec = 139.4;
  return {
    source: 'lmu',
    session: { type: 'race', phase: 'green', track: 'Spa-Francorchamps', trackConfig: 'Endurance', timeRemainingSec: Math.max(0, LEFT - t), numCars: 12, currentLap: Math.floor(progress) + 1, onTrack: true },
    car: {
      driverName: 'Reed', carNumber: '46', carClass: 'LMGT3', position: 7, classPosition: 4, lapsCompleted: Math.floor(progress), inPit: false, pitStops: 2 + stopped,
      lap: { current: (progress % 1) * LAP, last: 139.4, best: 138.6 }, pit: { phase: 'none', working: false, elapsedSec: -1 },
      damage: stopped ? { aero: 0, suspension: [0, 0, 0, 0], worst: 0, hasDamage: false, repairSeconds: -1 } : { aero: 0.13, suspension: [0, 0.02, 0, 0], worst: 0.13, hasDamage: true, repairSeconds: 14 },
      tyres: { frontLeft: tyre(wear(0.61, 0.014), 94, 412, 178), frontRight: tyre(wear(0.48, 0.019), 101, 436, 181), rearLeft: tyre(wear(0.66, 0.012), 90, 318, 174), rearRight: tyre(wear(0.57, 0.015), 93, 325, 175) },
      setup: {
        name: 'Spa race v4', folder: 'Spa-Francorchamps', car: 'BMW M4 LMGT3', edited: true,
        changes: [{ label: 'Rear wing', from: 'P6', to: 'P5' }],
        key: [{ label: 'Front pressure', value: '138 kPa' }, { label: 'Rear pressure', value: '136 kPa' }, { label: 'Brake bias', value: '53.4%' }, { label: 'Traction control', value: '5' }, { label: 'ABS', value: '6' }, { label: 'Rear wing', value: 'P5' }],
      },
    },
    standings: rows,
    trackMap: { key: 'demo-spa', ready: true, progress: 1, sectors: [0.32, 0.71], cars: rows.filter((r) => !r.retired).map((r) => ({ slotId: r.slotId, lapFraction: r.lapFraction, inPit: r.inPit, isPlayer: r.isPlayer })) },
    fuel: {
      levelLiters: stopped ? 4 + left * 3.5 : 5.1 * 3.5 - laps * 3.5, capacityLiters: 100, perLapAvgLiters: 3.5, lapsRemaining: stopped ? left + 1.7 : 5.1 - laps, lapsToFinish: Math.max(0, (LEFT - t) / LAP),
      virtualEnergyPct: Math.min(100, left * 3.53), virtualEnergyPerLapPct: 3.53, virtualEnergyLapsRemaining: left,
    },
    weather: {
      trackTempC: 24.6, ambientTempC: 17.2, rainIntensity: 0, trackWetness: 0, trackCondition: 'DRY', trackTrend: 'steady',
      forecast: [
        { minutesAhead: 0, rainChance: 0.1, rainIntensity: 0, trackTempC: 24.6, sky: 'partlyCloudy' }, { minutesAhead: 15, rainChance: 0.2, rainIntensity: 0, trackTempC: 23.8, sky: 'overcast' },
        { minutesAhead: 30, rainChance: 0.35, rainIntensity: 0, trackTempC: 22.9, sky: 'overcast' }, { minutesAhead: 45, rainChance: 0.6, rainIntensity: 0.3, trackTempC: 21.4, sky: 'lightRain' }, { minutesAhead: 60, rainChance: 0.55, rainIntensity: 0.2, trackTempC: 20.8, sky: 'lightRain' },
      ],
    },
    tyrePlan: { ratePerLap: { fl: 0.014, fr: 0.019, rl: 0.012, rr: 0.015 }, lapsTo25: stopped ? 24 : 12, worstCorner: 'fr' },
  };
}

function demoHistory(): History {
  const laps = Array.from({ length: 83 }, (_, i) => {
    const lap = i + 1, inStint = (lap - 1) % STINT;
    const stop = lap > 1 && inStint === 0;
    return { lap, pos: 7, clsPos: lap < 12 ? 6 : lap < 40 ? 5 : 4, lastSec: 138.96 + inStint * 0.045 + Math.sin(lap * 5) * 0.35 + (stop ? 58 : 0) };
  });
  return {
    revision: 83, cars: [{ slotId: 7, num: '46', cls: 'LMGT3', isPlayer: true, laps }],
    wear: laps.map(({ lap }) => { const n = (lap - 1) % STINT; return { lap, fl: 1 - n * 0.0144, fr: 1 - n * 0.0192, rl: 1 - n * 0.0126, rr: 1 - n * 0.0159 }; }),
  };
}
export function demoRows(now: number, historyRev: number | null): RelayRow[] {
  return [{
    user_id: 'demo-carl', name: 'Reed', age_sec: 1, payload: demoPayload(now - 1000),
    map_shape: { key: 'demo-spa', revision: 1, lengthM: 6980, points: SPA }, history: historyRev === 83 ? null : demoHistory(),
  }];
}

/* ---- The plan ---- */
const iso = (min: number) => new Date(DEMO_START + min * 60_000).toISOString();
const st = (seq: number, driver: string, set: number, o: Partial<Stint> = {}): Stint => ({
  id: `demo-s${seq}`, event_id: 'demo-event', seq, driver_id: driver, planned_min: 67, planned_tyre_set: set, actual_start_at: null, actual_end_at: null, laps: null, tyre_change: null, status: 'planned', ...o,
});
export function demoBundle(): Bundle {
  const avail = (driver_id: string, v: string) => [...v].map((value, hour_index) => ({ event_id: 'demo-event', driver_id, hour_index, value: value as 'Y' | 'M' | 'N' }));
  return {
    event: { id: 'demo-event', team_id: 'demo-planner', name: 'Spa 6 Hours', car_number: '46', start_at_utc: iso(0), actual_start_at_utc: iso(0), length_min: 360, planned_stint_min: 67, min_drivers_per_hour: 2, max_continuous_min: 180, strategy: 'singles', status: 'live' },
    drivers: [['d-you', DEMO_ME, 'You'], ['d-carl', 'demo-carl', 'Reed'], ['d-dev', 'demo-dev', 'Dev'], ['d-ollie', 'demo-ollie', 'Ollie']].map(([id, user_id, display_name], sort) => ({ id: id!, user_id: user_id!, display_name: display_name!, sort })),
    availability: [...avail('d-you', 'YYYYYY'), ...avail('d-carl', 'YYYYYY'), ...avail('d-dev', 'YYYYYM'), ...avail('d-ollie', 'YYYYNN')],
    stints: [
      st(1, 'd-dev', 1, { status: 'done', actual_start_at: iso(0), actual_end_at: iso(66), laps: 28, tyre_change: 'new4' }),
      st(2, 'd-ollie', 2, { status: 'done', actual_start_at: iso(66), actual_end_at: iso(134), laps: 28, tyre_change: 'new4' }),
      st(3, 'd-carl', 3, { status: 'on_track', actual_start_at: iso(134) }),
      st(4, 'd-you', 4), st(5, 'd-ollie', 5), st(6, 'd-carl', 6),
    ],
  };
}
