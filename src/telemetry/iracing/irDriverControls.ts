/**
 * @file src/telemetry/iracing/irDriverControls.ts
 * @module telemetry/iracing/irDriverControls
 *
 * The in-car driver controls iRacing publishes as `dc*` telemetry variables —
 * brake bias, traction control and ABS — shaped as {@link MfdAid} rows for the
 * frame's read-only {@link TelemetryFrame.driverAids} block (the speedo aids and
 * the race engineer's bias / TC answers). Kept out of `iracingProvider.ts` so
 * the provider only has to call it.
 *
 * ## Why not `frame.mfd`
 * `mfd` is LMU's controllable MFD: the MFD widget renders it, the fuel planner
 * reads its pit rows, and the server hands its aid keys to the MFD cursor
 * (`aidRows.noteLiveAids`), whose ± POSTs to LMU's garage. None of that exists
 * on iRacing, so these rows travel in their own block and nothing that WRITES
 * to a sim ever sees them.
 *
 * ## What is (and is not) known about the variables
 * None of the committed captures (ir-cap1/2/4, all BMW M2 G87) kept a `dc*`
 * variable — the fixture cutter drops everything the provider did not read —
 * so the meanings below are iRacing's SDK documentation, not a measurement:
 * - **Presence is per car.** A car without the control does not publish the
 *   variable, and that reads `NaN` here ({@link IrsdkFrame.num}) — never 0. The
 *   row is then omitted, so the widget hides the box rather than printing a
 *   setting the car does not have.
 * - **`dcBrakeBias`** is the front share in percent on most cars, but some cars
 *   publish an OFFSET around a baseline (small numbers, possibly negative). Only
 *   a value that can be a front share (30–80 %) is published as bias; anything
 *   else is omitted rather than shown as a nonsense ratio.
 * - **`dcTractionControl` / `dcTractionControl2` / `dcABS`** are setting
 *   indices. Whether they are 0- or 1-based, which end is "off", and what the
 *   second TC dial controls all vary by car — so the number is shown exactly as
 *   the sim gives it, with no "off" or range invented. `minValue`/`maxValue`
 *   are therefore the value itself: iRacing publishes no range.
 * - Engine / throttle / fuel maps (`dcFuelMixture`, `dcThrottleShape`…) are
 *   deliberately NOT read: their names and meanings differ too much between
 *   cars to label a box "MAP" truthfully without a capture to check against.
 */

import type { MfdAid } from '../types';
import type { IrsdkFrame } from './irsdk';

/** The range a `dcBrakeBias` reading must fall in to be a front share, %. */
const BIAS_MIN = 30;
const BIAS_MAX = 80;

/** "52.5", "52.25", "52.0" — one decimal, two only when the sim has them. */
function pctText(v: number): string {
  const two = Math.round(v * 100) / 100;
  return Math.abs(two * 10 - Math.round(two * 10)) < 1e-6 ? two.toFixed(1) : two.toFixed(2);
}

/** A setting index as the driver would read it: "3", or "3.5" for a half step. */
function stepText(v: number): string {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** One setting-index row, or null when the car does not publish it. */
function step(f: IrsdkFrame, name: string, key: string, label: string): MfdAid | null {
  const v = f.num(name);
  if (!Number.isFinite(v) || v < 0) return null;
  const value = Math.round(v * 10) / 10;
  return { key, label, value, minValue: value, maxValue: value, text: stepText(v) };
}

/**
 * The driver controls this car publishes, in the order the speedos' LMU rows
 * use (bias, then TC, then ABS). Empty when the car publishes none.
 *
 * Keys match the LMU curated keys the widgets look up (`BRAKE_BIAS`, `tc`,
 * `abs`); the second TC dial is `tc2`, which no speedo box reads — its meaning
 * varies by car, and the LMU boxes it could fill (SLIP, PWR) would mislabel it.
 */
export function readIrDriverAids(f: IrsdkFrame): MfdAid[] {
  const out: MfdAid[] = [];
  const bias = f.num('dcBrakeBias');
  if (Number.isFinite(bias) && bias >= BIAS_MIN && bias <= BIAS_MAX) {
    out.push({
      key: 'BRAKE_BIAS',
      label: 'Brake Bias',
      // The LMU row's convention: the integer rear share.
      value: Math.round(100 - bias),
      minValue: 0,
      maxValue: 100,
      text: `${pctText(bias)}:${pctText(100 - bias)}`,
    });
  }
  for (const r of [
    step(f, 'dcTractionControl', 'tc', 'Traction Control'),
    step(f, 'dcTractionControl2', 'tc2', 'Traction Control 2'),
    step(f, 'dcABS', 'abs', 'ABS'),
  ]) {
    if (r) out.push(r);
  }
  return out;
}
