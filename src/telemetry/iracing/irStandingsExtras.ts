/**
 * @file src/telemetry/iracing/irStandingsExtras.ts
 * @module telemetry/iracing/irStandingsExtras
 *
 * Two standings-row facts the iRacing provider did not fill: the starting grid
 * slot (`StandingEntry.gridPosition`, the tower's ▲/▼ column) and the fitted
 * tyre compound (`StandingEntry.tyreCompound`, the Team tab's tyre column).
 *
 * ## The grid: `QualifyResultsInfo`, in a race, and only the event's first race
 * `CarIdxPosition` is 0 for every car until the green (all three captures), so
 * telemetry holds no grid, and the race session's own `ResultsPositions` is
 * EMPTY before the start and the running order after it. The one published
 * grid is `QualifyResultsInfo.Results[]`. What the captures show:
 *   • ir-cap1 (Lone Qualify → Race): during qualifying the block is a live,
 *     provisional order that reshuffles as times land; by the race it is the
 *     final qualifying order, non-qualifiers included at the back (they carry
 *     no `ResultsPositions` time but DO have a grid slot) — 11 of 11 cars.
 *   • ir-cap4 / ir-cap2-dq (races): the block is identical in every YAML
 *     revision of the race session and covers the whole field.
 * So: race sessions only (provisional before that), the block's overall
 * `Position` (0-based in the YAML, 1-based in {@link IrQualifyResult}). It is
 * OVERALL, like LMU's `qualification`; the Standings widget re-ranks it within
 * each class (`rankInClass`), so multiclass needs nothing extra here.
 *
 * Left undefined — unknowable rather than guessed — when:
 *   • the session is not a race, or the block is absent / empty;
 *   • a car is not in the block (joined after the grid was set);
 *   • an EARLIER session of the same event is also a race (heat / consolation
 *     → feature): that feature's grid comes from a heat's result, and no
 *     capture shows whether iRacing rewrites `QualifyResultsInfo` for it.
 *
 * ## The compound: `CarIdxTireCompound` → `DriverInfo.DriverTires[]`
 * Telemetry carries an int per car (-1 unknown); the session YAML names each
 * index (`TireIndex: 0 → "Hard"`, `1 → "Wet"` in every capture). The name is
 * passed through verbatim, exactly as the player's own tyre block already does
 * with `PlayerTireCompound` (iracingProvider `readTyres`) — no remapping to an
 * LMU vocabulary: LMU fills no standings compound at all, and the Team tab
 * prints the string as-is. The captures did not record `CarIdxTireCompound`,
 * so for OUR car the provider falls back to `PlayerTireCompound` when the var
 * is missing; other cars' compounds are covered by synthetic tests only.
 *
 * Cost: the grid map is built once per parsed session info (WeakMap on the
 * info object, which the provider replaces only when the YAML is re-parsed),
 * never from the YAML on the frame path; the compound is one var read per car.
 */
import type { IrsdkFrame } from './irsdk';
import type { IrSessionInfo } from './sessionInfo';

const gridCache = new WeakMap<IrSessionInfo, Map<number, Map<number, number>>>();

/** Whether `type` (a `SessionType` verbatim) is a race session. */
const isRaceType = (type: string): boolean => type.toLowerCase().includes('race');

/**
 * carIdx → overall grid slot (1-based) for race session `sessionNum`, or
 * `null` when the grid is not knowable (see the module note).
 */
export function irGridSlots(info: IrSessionInfo, sessionNum: number): Map<number, number> | null {
  let bySession = gridCache.get(info);
  if (!bySession) gridCache.set(info, (bySession = new Map()));
  const hit = bySession.get(sessionNum);
  if (hit) return hit.size ? hit : null;

  const out = new Map<number, number>();
  const session = info.sessions.find((s) => s.num === sessionNum);
  const earlierRace = info.sessions.some((s) => s.num < sessionNum && isRaceType(s.type));
  if (session && isRaceType(session.type) && !earlierRace) {
    for (const q of info.qualifyResults) {
      if (q.carIdx >= 0 && q.position > 0 && !out.has(q.carIdx)) out.set(q.carIdx, q.position);
    }
  }
  bySession.set(sessionNum, out);
  return out.size ? out : null;
}

/**
 * Car `carIdx`'s fitted compound name, or `undefined`. `CarIdxTireCompound`
 * first; for our own car, `PlayerTireCompound` when the sim/capture does not
 * publish the per-car array.
 */
export function irTyreCompound(
  f: IrsdkFrame,
  info: IrSessionInfo,
  carIdx: number,
  ownIdx: number,
): string | undefined {
  let n = f.num('CarIdxTireCompound', carIdx);
  if (!Number.isFinite(n) && carIdx === ownIdx && !f.has('CarIdxTireCompound')) {
    n = f.num('PlayerTireCompound');
  }
  if (!Number.isFinite(n) || n < 0) return undefined;
  return info.tires[n] || undefined;
}
