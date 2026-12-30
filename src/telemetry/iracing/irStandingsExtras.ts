/**
 * @file src/telemetry/iracing/irStandingsExtras.ts
 * @module telemetry/iracing/irStandingsExtras
 *
 * Standings-row facts the iRacing provider did not fill: the starting grid
 * slot (`StandingEntry.gridPosition`, the tower's ▲/▼ column), the fitted
 * tyre compound (`StandingEntry.tyreCompound`, the Team tab's tyre column), and
 * each car's incident points (`StandingEntry.incidents`, the tower's INC column —
 * see {@link irIncidentCount} for how little of the field iRacing publishes).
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

/**
 * Car `carIdx`'s incident points for the standings INC column, or `undefined`
 * when iRacing has not published them to us.
 *
 * ## Sources
 *   • OUR car: the live telemetry vars — `PlayerCarTeamIncidentCount` in a
 *     team race, else `PlayerCarMyIncidentCount`. They move the instant an
 *     incident is charged; the session YAML catches up only when it is next
 *     re-sent (and in practice reads -1 even for us). The YAML is the
 *     fallback when the vars are missing.
 *   • Every other car: the session YAML's `DriverInfo.Drivers[]` —
 *     `TeamIncidentCount` in a team race (the limit judges the team's total),
 *     else `CurDriverIncidentCount`.
 *
 * ## What iRacing actually publishes (read before promising more)
 * Three official-race captures (2026-11-10, scripts/fixtures/iracing-cap*):
 *   • while a session is LIVE, every car but ours reads **-1** in both keys —
 *     iRacing hides other drivers' incidents from a non-admin, and -1 is how
 *     it says so. Ours carried the real count (in practice, -1 for us too);
 *   • once a session is OFFICIAL (`ResultsOfficial: 1`), the YAML carried
 *     every driver's real count for it: cap4's first YAML, qualifying just
 *     made official, read 0/0/0/0/1/0/3/2/3/0. The next YAML, the race
 *     session, was back to -1 for everyone but us.
 * So a negative maps to `undefined` here: "not published", never a confident
 * zero. In an official race the column is our row alone until the result is
 * official. Whether a hosted / league session (or an admin) gets live counts
 * for the field is NOT captured; if it does, they pass through as the YAML
 * has them, refreshed only as often as iRacing re-sends the YAML.
 *
 * The YAML's counts belong to its `CurrentSessionNum`; while telemetry's
 * `SessionNum` says another session (the seconds after qualifying hands over
 * to the race, before the YAML is re-sent) they are the wrong session's and
 * are not used.
 */
export function irIncidentCount(
  f: IrsdkFrame,
  info: IrSessionInfo,
  driver: { curDriverIncidents?: number; teamIncidents?: number },
  carIdx: number,
  ownIdx: number,
): number | undefined {
  const ok = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const sessionNum = f.num('SessionNum');
  const yamlCurrent = !Number.isFinite(sessionNum) || sessionNum === info.currentSessionNum;
  const yaml = yamlCurrent ? (info.teamRacing ? driver.teamIncidents : driver.curDriverIncidents) : undefined;
  if (carIdx === ownIdx) {
    const live = info.teamRacing ? f.num('PlayerCarTeamIncidentCount') : f.num('PlayerCarMyIncidentCount');
    if (ok(live)) return Math.round(live);
    // A team race where neither the team var nor the YAML has the team's
    // count: our own count beats nothing.
    if (info.teamRacing && !ok(yaml)) {
      const mine = f.num('PlayerCarMyIncidentCount');
      if (ok(mine)) return Math.round(mine);
    }
  }
  return ok(yaml) ? Math.round(yaml) : undefined;
}
