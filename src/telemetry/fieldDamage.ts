/**
 * @file src/telemetry/fieldDamage.ts
 * @module telemetry/fieldDamage
 *
 * Body damage for **every car in an LMU field**, for the standings tower's
 * optional DMG column.
 *
 * ## Why this is not the damage widget's source
 * Our own car's damage comes from the REST repair screen
 * ({@link module:telemetry/damage}): continuous aero and per-corner suspension
 * severities, for the local car ONLY. Nothing in REST describes another car's
 * damage (the `/rest/watch/standings` row has no damage key of any kind), and
 * the repair screen is empty with no local car.
 *
 * What LMU does publish for every car is the inherited rF2 dent block in the
 * shared-memory telemetry record: `mDentSeverity[8]` (one byte per zone around
 * the car, `0` none, `1` some, `2` more) and `mDetached` (a part other than a
 * wheel has come off). Those offsets are bracketed by verified neighbours (see
 * `scripts/probe-lmu-damage.js`), and the block was seen populated on a REMOTE
 * car in a live race (probe-lmu-spectator.js, 2026-08-15: `2,2,0,0,0,0,0,1` on
 * a car with earlier contact, held steady).
 *
 * ## What the number means, and what it does not
 * The percentage is the dent levels summed over their maximum:
 * `sum(mDentSeverity) / (8 × 2)`. So it moves in 6.25 % steps and only ever
 * describes BODYWORK. It is deliberately not dressed up as anything finer:
 *   - A local-car probe through a real impact moved one zone 0 → 1 while the
 *     repair screen reported 9.5 % aero and 19.5 % at one suspension corner. The
 *     dent block is coarse and blind to suspension.
 *   - Zone ORDER is unverified, which is why this reports a total and never a
 *     side of the car.
 *   - Whether the dents clear after a repair stop, and whether LMU 1.5's
 *     PluginsAdapter still fills the block, are unmeasured.
 * Every row, including our own, uses this one source, so the column compares
 * like with like; our car's finer REST figures stay on the Damage widget.
 *
 * ## Layout guard
 * A dent byte outside `0..2`, or a detached byte outside `0..1`, is a record
 * this module does not understand (a torn read, a shifted layout after an LMU
 * patch). That record is dropped, never clamped: a car with no reading shows a
 * dash, not a confident percentage made of garbage.
 */

import { damageGrade } from './damage';
import type { DamageGrade } from './raceLogTypes';

/** Dent zones around the car (`mDentSeverity[8]`). */
export const DENT_ZONES = 8;
/** Highest level one zone reports (`2` = "more"). */
export const DENT_MAX = 2;

/** One telemetry record's raw damage bytes, as the shared-memory reader copies them. */
export interface RawCarDents {
  /** The record's `mID`, which equals the REST `slotID`. */
  slotId: number;
  /** `mDentSeverity[0..7]`, raw bytes. */
  dents: ArrayLike<number>;
  /** `mDetached`, raw byte. */
  detached: number;
}

/** One car's body damage, as the standings row carries it. */
export interface CarBodyDamage {
  /** Dent levels summed over their maximum, `0..1`, in 1/16 steps. */
  frac: number;
  /** The same scale every other damage reading in the app is graded on. */
  grade: DamageGrade;
  /** A part (not a wheel) has come off. */
  detached: boolean;
}

/**
 * One car's body damage from its raw bytes, or `null` when the bytes are not
 * a dent block this module understands (see the layout guard above).
 */
export function bodyDamageFrom(dents: ArrayLike<number>, detached: number): CarBodyDamage | null {
  if (!dents || dents.length < DENT_ZONES) return null;
  if (detached !== 0 && detached !== 1) return null;
  let sum = 0;
  for (let i = 0; i < DENT_ZONES; i++) {
    const d = dents[i];
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > DENT_MAX) return null;
    sum += d;
  }
  const frac = sum / (DENT_ZONES * DENT_MAX);
  return { frac, grade: damageGrade(frac), detached: detached === 1 };
}

/**
 * The whole field's body damage, keyed by slot id.
 *
 * The FIRST record per slot wins. When a car leaves the session LMU moves the
 * records after it up and leaves stale copies behind, same `mID` and all; live
 * records come first (see `findDrivenCar` in lmuLocalCar.ts), so the first one
 * is the live one. A first record that fails the layout guard leaves that car
 * with no reading: any later copy is a dead one, and must not stand in.
 */
export function bodyDamageMap(records: readonly RawCarDents[]): Map<number, CarBodyDamage> {
  const out = new Map<number, CarBodyDamage>();
  const seen = new Set<number>();
  for (const r of records) {
    if (!r || !Number.isInteger(r.slotId) || r.slotId < 0) continue;
    if (seen.has(r.slotId)) continue;
    seen.add(r.slotId);
    const dmg = bodyDamageFrom(r.dents, r.detached);
    if (dmg) out.set(r.slotId, dmg);
  }
  return out;
}

/**
 * A stable fingerprint of a damage map, so a standings memo can tell "the same
 * damage as last read" from "a car just took a hit" without comparing maps.
 */
export function bodyDamageKey(map: ReadonlyMap<number, CarBodyDamage> | null): string {
  if (!map || map.size === 0) return '';
  const parts: string[] = [];
  map.forEach((d, slot) => {
    if (d.frac > 0 || d.detached) parts.push(`${slot}:${Math.round(d.frac * 16)}${d.detached ? 'x' : ''}`);
  });
  return `${map.size}|${parts.sort().join(',')}`;
}

/**
 * The standings-row fields for one car's reading: nothing at all when there is
 * none, so "no reading" can never be mistaken for a clean car.
 */
export function bodyDamageFields(d: CarBodyDamage | undefined): {
  bodyDamage?: number;
  bodyDamageGrade?: DamageGrade;
  partDetached?: boolean;
} {
  if (!d) return {};
  return {
    bodyDamage: d.frac,
    bodyDamageGrade: d.grade,
    ...(d.detached ? { partDetached: true } : {}),
  };
}
