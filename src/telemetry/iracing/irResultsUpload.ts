/**
 * @file src/telemetry/iracing/irResultsUpload.ts
 * @module telemetry/iracing/irResultsUpload
 *
 * An iRacing race result, shaped for Discord — the pure half of
 * `electron/ir-results-upload.js`.
 *
 * ## Why this exists (2026-12-28)
 * "Race results aren't coming through for iRacing." The only race-result
 * upload in the product was `electron/results-harvest.js`, which asks RaceOS
 * for LMU's official results; nothing ever uploaded an iRacing race, so an
 * iRacing Discord channel got records and personal bests and never a result.
 * iRacing has no local results file and the Data API is off-limits, but the app
 * already keeps the session-info YAML's ResultsPositions on disk for the race
 * log (`raceResults.ts`). This reads that copy, once the race is settled, into
 * the exact row shape RaceOS results use (`raceosResults.ts` ResultRow), so the
 * cloud, the fan-out and the dispatcher treat both alike.
 *
 * ## When a copy is ready
 *   • Online only: a copy with no SubSessionID is an offline AI race — never sent.
 *   • The chequered flag has been shown, and our car has a classified place.
 *   • Settled: ResultsOfficial, or the copy unchanged for {@link SETTLE_MS}
 *     (the copy is rewritten only when a position, lap or status moves, so two
 *     quiet minutes means the field has finished or we have left).
 *   • Fresh: updated within {@link LOOKBACK_MS}, so the first run of a build
 *     with this in it does not announce last month's races.
 *
 * ## The key
 * `iracing:<SubSessionID>:<SessionNum>` — the same for every member in the same
 * split, so twelve uploads make one row and one message (0054 dedupes on it).
 *
 * ## What it sends
 * The ResultRow whitelist only: position, class position, grid, name, car,
 * class, laps, best lap, status. No iRating, licence, incidents or member id.
 */

import type { IrRaceSnapshot } from './raceResults';

/** A copy unchanged this long is settled, ms. */
export const SETTLE_MS = 120_000;
/** Copies last updated longer ago than this are never sent, ms. */
export const LOOKBACK_MS = 24 * 3600_000;
/** submit_sim_event_results refuses more than this many rows. */
const MAX_ROWS = 120;

/** One classification line — the same keys as raceosResults.ts ResultRow. */
export interface IrResultRow {
  pos: number;
  classPos: number | null;
  gridPos: number | null;
  name: string;
  car: string;
  carClass: string;
  laps: number | null;
  bestLapMs: number | null;
  totalMs: number | null;
  status: string;
}

/** The submit_sim_event_results arguments, before the `p_` prefixes. */
export interface IrResultUpload {
  sim: 'iracing';
  eventKey: string;
  eventType: string;
  name: string;
  track: string;
  startedAt: string;
  classification: IrResultRow[];
  /** Our row's name: the server checks the uploader is in the race. */
  me: string;
}

export type IrUploadVerdict =
  | { ready: true; upload: IrResultUpload }
  /** `final`: this copy will never be sent — remember it and stop looking. */
  | { ready: false; reason: 'offline' | 'stale' | 'not_finished' | 'no_result' | 'settling'; final: boolean };

const cut = (s: unknown, n: number): string => String(s ?? '').trim().slice(0, n);
const posOrNull = (n: number | null | undefined): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;

/** The event key for a copy. Exported for the test. */
export function irEventKey(snap: IrRaceSnapshot): string {
  return `iracing:${snap.subSessionId}:${snap.sessionNum}`;
}

/** Whether (and what) to upload for one results copy. Pure. */
export function irUploadOf(snap: IrRaceSnapshot, nowMs: number): IrUploadVerdict {
  if (!(snap.subSessionId > 0)) return { ready: false, reason: 'offline', final: true };
  const age = nowMs - snap.updatedAt;
  if (age > LOOKBACK_MS) return { ready: false, reason: 'stale', final: true };
  const settled = snap.resultsOfficial || age >= SETTLE_MS;
  // Left before the flag: our place there is not a result. Once the copy has
  // gone quiet it never will be one.
  if (!snap.checkered) return { ready: false, reason: 'not_finished', final: age >= SETTLE_MS * 30 };
  const ours = snap.cars.find((c) => c.carIdx === snap.ownCarIdx);
  if (!ours || !posOrNull(ours.position)) return { ready: false, reason: 'no_result', final: settled };
  if (!settled) return { ready: false, reason: 'settling', final: false };

  // A team event names the car by its team: the driver in it at the flag may
  // be a teammate, and the team is what the league knows it as.
  const nameOf = (c: IrRaceSnapshot['cars'][number]) =>
    cut(snap.teamRacing ? c.team || c.driver : c.driver, 80);
  const rows: IrResultRow[] = snap.cars
    .filter((c) => posOrNull(c.position) !== null && nameOf(c))
    .sort((a, b) => (a.position as number) - (b.position as number))
    .slice(0, MAX_ROWS)
    .map((c) => ({
      pos: c.position as number,
      classPos: snap.multiclass ? posOrNull(c.classPosition) : null,
      gridPos: posOrNull(c.gridPosition),
      name: nameOf(c),
      car: cut(c.car, 60),
      carClass: cut(c.carClass, 30),
      laps: Number.isFinite(c.laps) ? c.laps : null,
      bestLapMs: posOrNull(c.bestLapMs),
      totalMs: null,
      status: cut(c.status, 24),
    }));
  const me = nameOf(ours);
  if (!me || !rows.some((r) => r.name === me)) return { ready: false, reason: 'no_result', final: true };
  return {
    ready: true,
    upload: {
      sim: 'iracing',
      eventKey: irEventKey(snap),
      eventType: 'race',
      // No series name in the YAML (only SeriesID); the title falls back to the track.
      name: '',
      track: cut(snap.track, 120),
      startedAt: new Date(snap.sessionStartMs).toISOString(),
      classification: rows,
      me,
    },
  };
}
