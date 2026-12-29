/**
 * Pit-stop numbers measured from the shared corpus, copied from the desktop's
 * electron/control-panel/fuel-coefficients.js (generated there). Do not edit:
 * tests/fuel.test.ts fails when the two differ.
 */
import type { Coeffs } from './strategy.ts';

export const COEFFS: Coeffs = {
 "version": 1,
 "fittedAt": "2026-10-06",
 "byClass": {
  "lmp2": {
   "refuelPerSec": 1.59,
   "unit": "l",
   "refuelFixedSec": 0,
   "from": "LMP2_ELMS",
   "stops": 11,
   "tracks": 8,
   "spread": [
    1.57,
    1.649
   ]
  },
  "lmgt3": {
   "refuelPerSec": 2.52,
   "unit": "pct",
   "refuelFixedSec": 0.9,
   "from": "GT3",
   "stops": 48,
   "tracks": 13,
   "spread": [
    2.448,
    2.481
   ],
   "tyreChangeSec": 12.1,
   "tyreStops": 19,
   "tyreSpread": [
    12,
    12.9
   ]
  }
 },
 "byLayout": {
  "portimao_gp": {
   "pitLaneLossSec": 33.9,
   "spread": [
    31.7,
    42.6
   ],
   "stops": 9,
   "drivers": 7
  },
  "monza_gp": {
   "pitLaneLossSec": 28.4,
   "spread": [
    28,
    29.3
   ],
   "stops": 17,
   "drivers": 10
  },
  "lemans_full": {
   "pitLaneLossSec": 34.9,
   "spread": [
    34.8,
    35.3
   ],
   "stops": 43,
   "drivers": 18
  },
  "cota_gp": {
   "pitLaneLossSec": 28.4,
   "spread": [
    28.2,
    28.7
   ],
   "stops": 8,
   "drivers": 6
  },
  "daytona_road": {
   "pitLaneLossSec": 49.9,
   "spread": [
    35.4,
    50.5
   ],
   "stops": 15,
   "drivers": 9
  },
  "long_beach": {
   "pitLaneLossSec": 43.5,
   "spread": [
    43.2,
    44
   ],
   "stops": 19,
   "drivers": 8
  },
  "road_atlanta": {
   "pitLaneLossSec": 34.7,
   "spread": [
    34.4,
    35.2
   ],
   "stops": 13,
   "drivers": 7
  },
  "silverstone_gp_wec": {
   "pitLaneLossSec": 23.6,
   "spread": [
    23.3,
    24.6
   ],
   "stops": 10,
   "drivers": 6
  }
 },
 "byTrackKey": {
  "algarve-international-circuit_4635": {
   "pitLaneLossSec": 33.9,
   "spread": [
    31.7,
    42.6
   ],
   "stops": 9,
   "drivers": 7
  },
  "autodromo-nazionale-monza_5781": {
   "pitLaneLossSec": 28.4,
   "spread": [
    28,
    29.3
   ],
   "stops": 17,
   "drivers": 10
  },
  "circuit-de-la-sarthe_13624": {
   "pitLaneLossSec": 34.9,
   "spread": [
    34.8,
    35.3
   ],
   "stops": 43,
   "drivers": 18
  },
  "circuit-of-the-americas_5497": {
   "pitLaneLossSec": 28.4,
   "spread": [
    28.2,
    28.7
   ],
   "stops": 8,
   "drivers": 6
  },
  "daytona-international-speedway-road-course_5734": {
   "pitLaneLossSec": 49.9,
   "spread": [
    35.4,
    50.5
   ],
   "stops": 15,
   "drivers": 9
  },
  "grand-prix-of-long-beach_3187": {
   "pitLaneLossSec": 43.5,
   "spread": [
    43.2,
    44
   ],
   "stops": 19,
   "drivers": 8
  },
  "michelin-raceway-road-atlanta_4083": {
   "pitLaneLossSec": 34.7,
   "spread": [
    34.4,
    35.2
   ],
   "stops": 13,
   "drivers": 7
  },
  "silverstone-grand-prix-circuit-elms_5869": {
   "pitLaneLossSec": 23.6,
   "spread": [
    23.3,
    24.6
   ],
   "stops": 10,
   "drivers": 6
  }
 },
 "unresolved": {
  "hypercar": {
   "field": "refuel",
   "reason": "only 2 clean fuel-only race stops recorded — the fit wants 5",
   "stops": 2
  }
 }
};
