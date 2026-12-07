/**
 * irDeltaRefs.ts — iRacing's own live deltas, one per reference lap.
 * -----------------------------------------------------------------------------
 * iRacing publishes five predictive deltas, each with an `_OK` validity bool and
 * a `_DD` rate of change:
 *
 *   LapDeltaToBestLap            own best lap this session
 *   LapDeltaToSessionBestLap     the fastest lap by anyone in the session
 *   LapDeltaToOptimalLap         own best sectors, combined
 *   LapDeltaToSessionOptimalLap  everyone's best sectors, combined
 *   LapDeltaToSessionLastlLap    own last lap — the SDK really spells it "Lastl"
 *
 * The Delta bar lets the driver pick which one it shows (widgets/delta.js,
 * catalog `designs` on the delta entry). This reads them through the frame's
 * ordinary accessors: an absent variable reads NaN / false there, so a build
 * that does not publish one simply reports it UNKNOWN, and an invalid one
 * (`_OK` false — no reference lap yet, off track, reset) does the same. What to
 * do instead is the widget's call, because it is the one that labels it.
 */
import type { IrsdkFrame } from './irsdk';
import { UNKNOWN_VALUE, type LapDeltaRefs } from '../types';

/** A delta only while its `_OK` flag is set and the value is a real number. */
function gated(f: IrsdkFrame, name: string): number {
  if (!f.bool(`${name}_OK`)) return UNKNOWN_VALUE;
  const v = f.num(name);
  // The bar treats exactly -1 as "unknown"; a real -1.000 is pushed a hair off.
  if (!Number.isFinite(v) || Math.abs(v) > 600) return UNKNOWN_VALUE;
  const r = Math.round(v * 1000) / 1000;
  return r === UNKNOWN_VALUE ? -1.001 : r;
}

/** The last-lap channel under the SDK's spelling, or the corrected one should a build fix it. */
function lastLap(f: IrsdkFrame): number {
  return f.has('LapDeltaToSessionLastlLap')
    ? gated(f, 'LapDeltaToSessionLastlLap')
    : gated(f, 'LapDeltaToSessionLastLap');
}

/** All five, each UNKNOWN while invalid or absent. */
export function readDeltaRefs(f: IrsdkFrame): LapDeltaRefs {
  return {
    best: gated(f, 'LapDeltaToBestLap'),
    sessionBest: gated(f, 'LapDeltaToSessionBestLap'),
    optimal: gated(f, 'LapDeltaToOptimalLap'),
    sessionOptimal: gated(f, 'LapDeltaToSessionOptimalLap'),
    last: lastLap(f),
  };
}
