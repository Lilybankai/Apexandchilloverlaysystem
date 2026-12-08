/**
 * @file src/telemetry/r3e/r3eRaceLog.ts
 * @module telemetry/r3e/r3eRaceLog
 *
 * Review ▸ Race log for **RaceRoom**, in the shape the iRacing race log hands
 * the renderer (`RaceLog` with `sim: 'r3e'` and a `classification`).
 *
 * ## Sources, joined at read time
 *   1. **The game's results file** (always): `UserData\Log\Results\
 *      YYYY_MM_DD_HH_MM_SS_Race1.txt` — JSON despite the name, written at the
 *      flag for every race, offline or online. The whole field: place, laps
 *      with times (−1 = invalid), best lap, race time, ballast. No grid, no
 *      incidents, no pits.
 *   2. **RaceRoom's public result** (ranked races, when online):
 *      `r3eRaceWeb.ts`. Grid, per-lap places, everyone's rating and
 *      reputation before / change / after, incident points by type.
 *   3. **The offline session report** (`UserData\Player1\SessionReports`,
 *      offline sessions only): grid, finish status, pit stops, cuts.
 *   4. **The live recorder** (raceLogRecorder.ts, header `source: 'r3e'`):
 *      pit stops, flags, damage, penalties — what no file has. Laps, places
 *      and the finish stay the results file's; the recorder's track-limits
 *      lines are dropped (the file's invalid laps and the web's incident
 *      points are the record).
 *
 * ## The results file's lap clock (verified on two real races)
 * `laps[i].startEtMs` is the session time the PREVIOUS lap started:
 * `laps[0].startEtMs` is 0, `laps[1].startEtMs` is the green flag (the same
 * for every car), and lap k (0-based) ends at `laps[k+2].startEtMs`. The last
 * lap ends at `raceTimeMs` from the green. So every lap's end, invalid ones
 * included, is known except where two invalid laps close a DNF.
 *
 * ## Whose car
 * The file has no player flag. Our RaceRoom user id comes, in order, from an
 * injected id (the live provider knows it), an offline session report's
 * `isPlayer` row, or the id that appears in more of the results files than
 * any other. Ghosts (`userId −1`, Leaderboard Challenge) are never listed.
 *
 * ## Matching a file to its web result
 * Same layout, and the career page's `RaceFinishTime` within 10 minutes of
 * the file's mtime (the game writes it at the flag; both real races agreed
 * within the minute), nearest first; then the result must list our id. A
 * match is remembered (`racelog/r3e/links.json`) and the result cached
 * forever. Only races with another human in them are looked up.
 *
 * A file the game wrote at the START and never rewrote (nobody on a lap —
 * 2026-12-08, a ranked race whose finish came 1096 s after the file) is
 * matched FORWARD instead (`matchStartFile`: the same layout finishing within
 * 3 h after it, unless another of our results files starts in between), and
 * the race is then built from RaceRoom's result (`fileFromWeb`).
 *
 * All IO is async; nothing here blocks Electron's main process for long. The
 * list never touches the network itself: it starts a background prefetch, so
 * the next list (and the race opened) has the ranked figures.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  R3eRankedResult,
  RaceLog,
  RaceLogDetail,
  RaceLogEvent,
  RaceLogKind,
  RaceLogResultRow,
  RaceLogSummary,
} from '../raceLogTypes';
import type { LiveRace } from '../raceLogRecorder';
import { loadLiveLog } from '../raceLogRecorder';
import { provisionalLog } from '../raceLogMerge';
import { formatLapTime, racelogDir } from '../raceLog';
import { findR3eUserRoot, loadR3eNames, namesFrom, type R3eNameTables, type R3eNames } from './racelogData';
import {
  matchCareerEntry,
  matchStartFile,
  R3eRaceWeb,
  START_FILE_HORIZON_S,
  type R3eCareerEntry,
  type R3eFetchJson,
  type R3eWebDriver,
  type R3eWebRace,
} from './r3eRaceWeb';

/* -------------------------------------------------------------------------- */
/*  The results file                                                          */
/* -------------------------------------------------------------------------- */

export interface R3eResultsLap {
  number: number;
  startEtMs: number;
  /** −1: invalid (cut) or not timed. */
  lapTimeMs: number;
}

export interface R3eResultsDriver {
  name: string;
  /** 0 = AI, −1 = ghost (Leaderboard Challenge). */
  userId: number;
  carId: number;
  liveryId: number;
  teamId: number;
  penaltyKg: number;
  totalLaps: number;
  laps: R3eResultsLap[];
  bestLapTimeMs: number;
  /** From the green to the flag; −1 when it did not finish. */
  raceTimeMs: number;
  place: number;
}

export interface R3eResultsFile {
  /** Local wall clock, `2026/12/02 14:16:07`: the race session's start. */
  time: string;
  trackId: number;
  layoutId: number;
  trackLengthCm: number;
  drivers: R3eResultsDriver[];
}

/** A race results file name: `2026_12_02_14_11_05_Race1.txt`. */
export const RACE_FILE = /^\d{4}_\d{2}_\d{2}_\d{2}_\d{2}_\d{2}_Race\d*\.txt$/i;
/** A race log id: the file name without `.txt`. */
const RACE_ID = /^\d{4}_\d{2}_\d{2}_\d{2}_\d{2}_\d{2}_Race\d*$/i;
/** A live-only RaceRoom race's id: this plus the recorder's key. */
export const LIVE_PREFIX = 'r3elive:';

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The results file's JSON, checked and trimmed. Null when it is not one. */
export function parseResultsText(text: string): R3eResultsFile | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.replace(/^﻿/, '')) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.drivers)) return null;
  const header = (raw.header ?? {}) as Record<string, unknown>;
  const event = (raw.event ?? {}) as Record<string, unknown>;
  const drivers: R3eResultsDriver[] = [];
  for (const d of raw.drivers as Record<string, unknown>[]) {
    if (!d || typeof d !== 'object') continue;
    const laps = Array.isArray(d.laps)
      ? (d.laps as Record<string, unknown>[]).map((l) => ({
          number: num(l?.number),
          startEtMs: num(l?.startEtMs, -1),
          lapTimeMs: num(l?.lapTimeMs, -1),
        }))
      : [];
    drivers.push({
      name: str(d.name).trim(),
      userId: num(d.userId),
      carId: num(d.carId),
      liveryId: num(d.liveryId),
      teamId: num(d.teamId),
      penaltyKg: num(d.penaltyKg),
      totalLaps: num(d.totalLaps, laps.length),
      laps,
      bestLapTimeMs: num(d.bestLapTimeMs, -1),
      raceTimeMs: num(d.raceTimeMs, -1),
      place: num(d.place),
    });
  }
  return {
    time: str(header.time),
    trackId: num(event.trackId),
    layoutId: num(event.layoutId),
    trackLengthCm: num(event.trackLengthCm),
    drivers,
  };
}

/** `2026/12/02 14:16:07` (local) → wall ms, or null. */
export function parseLocalTime(s: string): number | null {
  const m = /^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
  if (!m) return null;
  const t = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime();
  return Number.isFinite(t) ? t : null;
}

/** The file name's stamp (the EVENT's start, local) → wall ms, or null. */
export function stampOfName(name: string): number | null {
  const m = /^(\d{4})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_(\d{2})_/.exec(name);
  return m ? parseLocalTime(`${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}:${m[6]}`) : null;
}

/** The green flag's session time, ms: `laps[1].startEtMs`, the most common across the field. */
export function greenEtMs(file: R3eResultsFile): number {
  const votes = new Map<number, number>();
  for (const d of file.drivers) {
    const g = d.laps[1]?.startEtMs;
    if (typeof g === 'number' && g > 0) votes.set(g, (votes.get(g) ?? 0) + 1);
  }
  let best = 0;
  let bestN = 0;
  for (const [g, n] of votes) if (n > bestN) [best, bestN] = [g, n];
  return best;
}

/**
 * When each lap ended, ms from the green, by lap index (0-based); null where
 * the file cannot say. See the module header for the clock.
 */
export function lapEnds(d: R3eResultsDriver, greenMs: number): (number | null)[] {
  const n = d.laps.length;
  const out: (number | null)[] = new Array(n).fill(null);
  for (let k = 0; k < n; k++) {
    const next = d.laps[k + 2];
    if (next && next.startEtMs > 0 && greenMs > 0) out[k] = next.startEtMs - greenMs;
  }
  if (n && d.raceTimeMs > 0) out[n - 1] = d.raceTimeMs;
  // Fill forward with the lap's own time, then backward from a known end.
  for (let k = 0; k < n; k++) {
    if (out[k] !== null) continue;
    const prev = k === 0 ? 0 : out[k - 1];
    const t = d.laps[k]!.lapTimeMs;
    if (prev !== null && prev !== undefined && t > 0) out[k] = prev + t;
  }
  for (let k = n - 2; k >= 0; k--) {
    if (out[k] !== null) continue;
    const after = out[k + 1];
    const t = d.laps[k + 1]!.lapTimeMs;
    if (after !== null && after !== undefined && t > 0) out[k] = after - t;
  }
  return out;
}

/** Real people in the race: user ids above 0. */
const humans = (file: R3eResultsFile): number => file.drivers.filter((d) => d.userId > 0).length;

/**
 * The file the game writes as a race STARTS: the field, nobody on a lap. It
 * is rewritten at our flag — unless we never saw the flag in-game (2026-12-08:
 * a ranked race's file stayed like this, mtime 10:17, the race finishing at
 * 10:34). For a ranked race RaceRoom's published result then fills it in.
 */
export function isStartFile(file: R3eResultsFile): boolean {
  return !file.drivers.some((d) => d.laps.length > 0);
}

/**
 * A start-of-race file rebuilt from RaceRoom's published result: each web
 * driver becomes a results-file driver (names, cars and liveries from the
 * local file by user id), with RaceRoom's own per-lap times — invalid laps
 * keep their time, validity rides on the web laps — and a race time when the
 * car took the flag. Real laps, not invented ones: the web lists every lap.
 *
 * Who took the flag: every lap timed, no `Disconnect`, and not the
 * unserved-penalty-out-of-lap-order DQ (see `statusOf`). Online, a car that
 * stops is a disconnect, so a short-lapped car without one finished lapped.
 */
export function fileFromWeb(file: R3eResultsFile, web: R3eWebRace): R3eResultsFile {
  const local = new Map(file.drivers.filter((d) => d.userId > 0).map((d) => [d.userId, d]));
  const drivers: R3eResultsDriver[] = web.drivers.map((w) => {
    const d = local.get(w.userId);
    let t = 0;
    const laps: R3eResultsLap[] = w.laps.map((l, i) => {
      const ms = l.time > 0 ? l.time : -1;
      const lap = { number: i, startEtMs: -1, lapTimeMs: ms };
      if (ms > 0) t += ms;
      return lap;
    });
    const timed = laps.length > 0 && laps.every((l) => l.lapTimeMs > 0);
    const has = (type: string) => w.incidents.some((i) => i.type === type);
    const dq =
      has('NonServedPenalty') &&
      web.drivers.some((o) => o.finishPosition > 0 && o.finishPosition < w.finishPosition && o.laps.length < w.laps.length);
    const finished = w.starter && timed && !has('Disconnect') && !dq;
    const valid = w.laps.filter((l) => l.valid && l.time > 0).map((l) => l.time);
    return {
      name: d?.name || w.fullName,
      userId: w.userId,
      carId: d?.carId ?? 0,
      liveryId: d?.liveryId ?? 0,
      teamId: d?.teamId ?? 0,
      penaltyKg: d?.penaltyKg ?? 0,
      totalLaps: laps.length,
      laps,
      bestLapTimeMs: valid.length ? Math.min(...valid) : -1,
      raceTimeMs: finished ? t : -1,
      place: w.finishPosition,
    };
  });
  return { ...file, drivers };
}

/**
 * Our RaceRoom id from the results files alone: the id in more files than any
 * other (we are in all of ours), needing two files and a clear lead; else the
 * only human of a single-human file. Null when it cannot be told.
 */
export function ownUserIdFromFiles(files: readonly R3eResultsFile[]): number | null {
  const count = new Map<number, number>();
  for (const f of files) {
    for (const id of new Set(f.drivers.map((d) => d.userId).filter((u) => u > 0))) count.set(id, (count.get(id) ?? 0) + 1);
  }
  const ranked = [...count.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (top && top[1] >= 2 && (!ranked[1] || ranked[1][1] < top[1])) return top[0];
  const solo = files.find((f) => humans(f) === 1);
  return solo ? solo.drivers.find((d) => d.userId > 0)!.userId : null;
}

/* -------------------------------------------------------------------------- */
/*  The offline session report                                                */
/* -------------------------------------------------------------------------- */

export interface R3eReportDriver {
  name: string;
  userId: number;
  isPlayer: boolean;
  startPosition: number;
  finishStatus: string;
  numPitStops: number;
  numCutTrackWarnings: number;
  numPenaltyFlags: number;
  penaltyTimeMs: number;
}

export interface R3eSessionReport {
  /** Unix seconds. */
  createdAt: number;
  sessionType: string;
  layoutId: number;
  drivers: R3eReportDriver[];
}

export function parseSessionReport(raw: unknown): R3eSessionReport | null {
  const r = raw as Record<string, unknown>;
  if (!r || typeof r !== 'object' || r.schemaVersion !== 1 || !Array.isArray(r.drivers)) return null;
  const track = (r.track ?? {}) as Record<string, unknown>;
  return {
    createdAt: num(r.createdAt),
    sessionType: str(r.sessionType).toLowerCase(),
    layoutId: num(track.layoutId),
    drivers: (r.drivers as Record<string, unknown>[]).map((d) => ({
      name: str(d?.name),
      userId: num(d?.userId),
      isPlayer: d?.isPlayer === true,
      startPosition: num(d?.startPosition, -1),
      finishStatus: str(d?.finishStatus),
      numPitStops: num(d?.numPitStops),
      numCutTrackWarnings: num(d?.numCutTrackWarnings),
      numPenaltyFlags: num(d?.numPenaltyFlags),
      penaltyTimeMs: num(d?.penaltyTimeMs, -1),
    })),
  };
}

/** The race report written with this file: a race on the same layout, within 5 minutes. */
export function matchReport(
  file: { layoutId: number; writtenAtS: number },
  reports: readonly R3eSessionReport[],
): R3eSessionReport | null {
  let best: R3eSessionReport | null = null;
  let bestOff = 300;
  for (const r of reports) {
    if (!r.sessionType.startsWith('race') || r.layoutId !== file.layoutId) continue;
    const off = Math.abs(r.createdAt - file.writtenAtS);
    if (off <= bestOff) [best, bestOff] = [r, off];
  }
  return best;
}

/* -------------------------------------------------------------------------- */
/*  Building a log (pure)                                                     */
/* -------------------------------------------------------------------------- */

export interface R3eRaceInput {
  /** The file name without `.txt`. */
  id: string;
  file: R3eResultsFile;
  /** The file's mtime: the flag, near enough. */
  writtenAtMs: number;
  ownUserId: number | null;
  names: R3eNames;
  web?: R3eWebRace | null;
  report?: R3eSessionReport | null;
  live?: LiveRace | null;
}

/**
 * RaceRoom's statuses, as the renderer's `statusOf` reads them. `Running`: the
 * car had not taken the flag when the game wrote the file (it writes it when
 * WE finish, or at the start with nobody on a lap yet).
 */
type Status = 'Finished' | 'DNF' | 'DQ' | 'DNS' | 'Disconnected' | 'Running';

function reportStatus(s: string): Status | null {
  const v = s.trim().toUpperCase();
  if (v === 'FINISHED') return 'Finished';
  if (v === 'DNF') return 'DNF';
  if (v === 'DQ') return 'DQ';
  if (v === 'DNS' || v === 'DNQ') return 'DNS';
  return null;
}

/**
 * A car's status. The file says only "took the flag" (`raceTimeMs`) or not;
 * the rest is read from where RaceRoom placed it:
 *  - nobody has a lap yet: the file of a race just started → Running;
 *  - placed AHEAD of a car that took the flag: still on track when the game
 *    wrote the file (2026-11-22: P4 and P5 on 11 laps ahead of P6's finish;
 *    the file was written as we finished, 40 s before RaceRoom closed the
 *    race) → Running;
 *  - an unserved penalty and placed behind a car with FEWER laps: a DQ
 *    (2026-12-02: 14-lap cars P25/P26 behind a 0-lap P24). An unserved
 *    penalty in lap order is a retirement (2026-11-22 P8–P11);
 *  - RaceRoom's `Disconnect` incident → Disconnected; not a starter → DNS.
 * The offline session report's own status wins where there is one.
 */
function statusOf(c: { d: R3eResultsDriver; w?: R3eWebDriver | undefined; r?: R3eReportDriver | undefined }, field: readonly { d: R3eResultsDriver }[]): Status {
  const { d, w, r } = c;
  if (d.raceTimeMs > 0) return 'Finished';
  const fromReport = r ? reportStatus(r.finishStatus) : null;
  if (fromReport) return fromReport;
  if (!field.some((o) => o.d.laps.length > 0)) return 'Running';
  if (w && !w.starter) return 'DNS';
  const placedAhead = (o: { d: R3eResultsDriver }) => o.d.place > 0 && d.place > 0 && o.d.place < d.place;
  if (w && w.incidents.some((i) => i.type === 'NonServedPenalty') && field.some((o) => placedAhead(o) && o.d.laps.length < d.laps.length)) {
    return 'DQ';
  }
  if (w && w.incidents.some((i) => i.type === 'Disconnect')) return 'Disconnected';
  if (field.some((o) => o.d.raceTimeMs > 0 && d.place > 0 && o.d.place > d.place)) return 'Running';
  return 'DNF';
}

const places = (n: number) => `${n} place${n === 1 ? '' : 's'}`;

interface Car {
  d: R3eResultsDriver;
  w: R3eWebDriver | undefined;
  r: R3eReportDriver | undefined;
  classId: number;
  className: string;
  ends: (number | null)[];
  status: Status;
}

/** One RaceRoom race's log. `ownUserId` null or absent from the file → `slot: null`. */
export function buildR3eRaceLog(input: R3eRaceInput): RaceLog {
  const { names, web, report, live } = input;
  // A start-of-race file with RaceRoom's result to hand: the race is the web's.
  const file = web && isStartFile(input.file) && web.drivers.length ? fileFromWeb(input.file, web) : input.file;
  const greenMs = greenEtMs(file);
  const greenEt = greenMs / 1000;
  const webBy = new Map<number, R3eWebDriver>();
  for (const w of web?.drivers ?? []) if (w.userId > 0) webBy.set(w.userId, w);
  const reportOf = (d: R3eResultsDriver): R3eReportDriver | undefined =>
    report?.drivers.find((r) => (d.userId > 0 ? r.userId === d.userId : r.userId === 0 && r.name === d.name));

  const cars: Car[] = file.drivers
    .filter((d) => d.userId !== -1)
    .map((d) => {
      const w = d.userId > 0 ? webBy.get(d.userId) : undefined;
      const r = reportOf(d);
      const cls = names.carClass(d.carId);
      return {
        d,
        w,
        r,
        classId: cls.id || w?.classId || 0,
        className: cls.name || w?.className || '',
        ends: lapEnds(d, greenMs),
        status: 'DNF' as Status,
      };
    })
    .sort((a, b) => (a.d.place || 999) - (b.d.place || 999));
  for (const c of cars) c.status = statusOf(c, cars);
  const multiclass = new Set(cars.map((c) => c.classId).filter(Boolean)).size > 1;

  // Class places by overall place, unless RaceRoom said.
  const classPlace = new Map<Car, number>();
  const seen = new Map<number, number>();
  for (const c of cars) {
    const n = (seen.get(c.classId) ?? 0) + 1;
    seen.set(c.classId, n);
    classPlace.set(c, c.w && c.w.finishPositionInClass > 0 ? c.w.finishPositionInClass : n);
  }
  const grid = (c: Car): number | null =>
    c.w && c.w.startPosition > 0 ? c.w.startPosition : c.r && c.r.startPosition > 0 ? c.r.startPosition : null;
  const gridClass = (c: Car): number | null =>
    c.w && c.w.startPositionInClass > 0 ? c.w.startPositionInClass : !multiclass ? grid(c) : null;

  const leader = cars.find((c) => c.status === 'Finished') ?? cars[0];
  const ours = input.ownUserId !== null && input.ownUserId > 0 ? cars.find((c) => c.d.userId === input.ownUserId) : undefined;

  const classification: RaceLogResultRow[] = cars.map((c) => {
    const lapsDown = leader ? Math.max(0, leader.d.laps.length - c.d.laps.length) : 0;
    const fin = c.status === 'Finished';
    const pen: string[] = [];
    if (c.d.penaltyKg > 0) pen.push(`+${c.d.penaltyKg} kg`);
    if (c.r && c.r.penaltyTimeMs > 0) pen.push(`+${Math.round(c.r.penaltyTimeMs / 100) / 10} s`);
    return {
      position: c.d.place > 0 ? c.d.place : null,
      classPosition: classPlace.get(c) ?? null,
      carNumber: names.number(c.d.liveryId) || (c.w?.liveryName ?? '').replace(/^#\s*/, ''),
      carClass: c.className,
      car: names.car(c.d.carId),
      drivers: [c.d.name],
      team: '',
      gridPosition: grid(c),
      laps: c.d.laps.length,
      lapsLed: 0,
      bestLapMs: c.d.bestLapTimeMs > 0 ? c.d.bestLapTimeMs : null,
      incidents: c.w ? c.w.incidents.reduce((s, i) => s + i.points, 0) : null,
      status: c.status,
      ours: c === ours,
      totalMs: fin ? c.d.raceTimeMs : null,
      gapMs: fin && leader && leader !== c && lapsDown === 0 && leader.d.raceTimeMs > 0 ? c.d.raceTimeMs - leader.d.raceTimeMs : null,
      lapsDown,
      ratingChange: c.w?.ratingChange ?? null,
      ratingAfter: c.w?.ratingAfter ?? null,
      reputationChange: c.w?.reputationChange ?? null,
      reputationAfter: c.w?.reputationAfter ?? null,
      ...(pen.length ? { penalty: pen.join(', ') } : {}),
    };
  });

  const track = names.track(file.trackId, file.layoutId);
  const startedAtMs = parseLocalTime(file.time) ?? stampOfName(input.id) ?? input.writtenAtMs;
  const base: RaceLog = {
    id: input.id,
    track: /^Layout \d+$/.test(track) && web?.layoutName ? web.layoutName : track,
    startedAt: Math.round(startedAtMs / 1000),
    slot: ours ? ours.d.userId : null,
    carNumber: '',
    carClass: '',
    vehicle: '',
    drivers: [],
    greenEt,
    gridPosition: null,
    gridClassPosition: null,
    finishPosition: null,
    finishClassPosition: null,
    finishStatus: 'Unknown',
    laps: 0,
    multiclass,
    ...(file.trackLengthCm > 0 ? { trackLength: file.trackLengthCm / 100 } : {}),
    matchedBy: 'r3e',
    provisional: false,
    events: [],
    sim: 'r3e',
    classification,
    incidents: { points: null, limit: 0, fieldPublished: !!web },
    bestLapMs: null,
  };
  if (!ours) return base;

  const row = classification.find((r) => r.ours)!;
  const events = ourEvents(ours, cars, { greenEt, multiclass, grid: grid(ours), gridClass: gridClass(ours), row });
  if (live) events.push(...liveExtras(live, greenEt, startedAtMs + greenMs));
  const order = (k: RaceLogKind) => (k === 'start' ? 0 : k === 'finish' ? 2 : 1);
  events.sort((a, b) => order(a.kind) - order(b.kind) || a.et - b.et);

  const w = ours.w;
  const ranked: R3eRankedResult | undefined =
    w && web && w.ratingChange !== null && w.reputationChange !== null
      ? {
          raceHash: web.raceHash,
          ratingBefore: w.ratingBefore ?? 0,
          ratingChange: w.ratingChange,
          ratingAfter: w.ratingAfter ?? 0,
          reputationBefore: w.reputationBefore ?? 0,
          reputationChange: w.reputationChange,
          reputationAfter: w.reputationAfter ?? 0,
          incidents: w.incidents.filter((i) => i.count > 0 || i.points > 0),
          incidentPoints: w.incidents.reduce((s, i) => s + i.points, 0),
          playersCount: web.drivers.length,
        }
      : undefined;

  return {
    ...base,
    carNumber: row.carNumber,
    carClass: ours.className,
    vehicle: row.car,
    drivers: [ours.d.name],
    gridPosition: grid(ours),
    gridClassPosition: gridClass(ours),
    finishPosition: row.position,
    finishClassPosition: row.classPosition,
    finishStatus: ours.status,
    laps: ours.d.laps.length,
    events,
    incidents: { points: ranked ? ranked.incidentPoints : null, limit: 0, fieldPublished: !!web },
    bestLapMs: row.bestLapMs,
    ...(ranked ? { ranked } : {}),
  };
}

/** Our car's timeline from the file (and the web's per-lap places). */
function ourEvents(
  me: Car,
  cars: readonly Car[],
  ctx: { greenEt: number; multiclass: boolean; grid: number | null; gridClass: number | null; row: RaceLogResultRow },
): RaceLogEvent[] {
  const { greenEt, multiclass } = ctx;
  const out: RaceLogEvent[] = [];
  const push = (raceMs: number, kind: RaceLogKind, text: string, lap: number, detail?: RaceLogDetail) => {
    const raceS = Math.round(raceMs) / 1000;
    out.push({ et: Math.round((greenEt + raceS) * 1000) / 1000, raceS: Math.round(raceS * 10) / 10, lap, kind, text, source: 'xml', ...(detail ? { detail } : {}) });
  };
  const where = (pos: number, cpos: number | null) =>
    multiclass && cpos ? `P${pos} (P${cpos} in ${me.className || 'class'})` : `P${pos}`;

  push(0, 'start', ctx.grid ? `Green flag. Started ${where(ctx.grid, ctx.gridClass)}` : 'Green flag', 0,
    ctx.grid ? { position: ctx.grid, ...(ctx.gridClass ? { classPosition: ctx.gridClass } : {}) } : undefined);

  // Every valid lap anyone set, by when it was set: for "fastest so far".
  const setLaps: { end: number; ms: number; classId: number }[] = [];
  for (const c of cars) {
    c.d.laps.forEach((l, k) => {
      const end = c.ends[k];
      const wl = c.w?.laps[k];
      const valid = wl ? wl.valid && wl.time > 0 : l.lapTimeMs > 0;
      const ms = wl && wl.time > 0 ? wl.time : l.lapTimeMs;
      if (valid && ms > 0 && end !== null && end !== undefined) setLaps.push({ end, ms, classId: c.classId });
    });
  }

  let myBest = Infinity;
  let prevPos = ctx.grid;
  let prevCpos = ctx.gridClass;
  let lastEnd = 0;
  me.d.laps.forEach((l, k) => {
    const n = k + 1;
    const wl = me.w?.laps[k];
    const known = me.ends[k];
    const prevEnd = k === 0 ? 0 : me.ends[k - 1];
    const derived = known !== null && known !== undefined && prevEnd !== null && prevEnd !== undefined ? known - prevEnd : null;
    const ms = wl && wl.time > 0 ? wl.time : l.lapTimeMs > 0 ? l.lapTimeMs : derived;
    const invalid = wl ? !wl.valid : l.lapTimeMs <= 0;
    const end = known ?? (ms !== null ? lastEnd + ms : lastEnd);
    lastEnd = end;
    const detail: RaceLogDetail = {};
    const tags: string[] = [];
    if (ms !== null && ms > 0) detail.lapMs = ms;
    if (invalid) {
      detail.invalid = true;
      tags.push('invalid');
    } else if (ms !== null && ms > 0) {
      if (ms < myBest && Number.isFinite(myBest)) {
        detail.personalBest = true;
        tags.push('personal best');
      }
      let prior = myBest;
      for (const s of setLaps) if (s.end < end && (!multiclass || s.classId === me.classId)) prior = Math.min(prior, s.ms);
      if (Number.isFinite(prior) && ms < prior) {
        detail.classBest = true;
        tags.push(multiclass ? 'class best' : 'fastest lap so far');
      }
      myBest = Math.min(myBest, ms);
    }
    const time = ms !== null && ms > 0 ? formatLapTime(ms / 1000) : 'no time';
    push(end, 'lap', [`Lap ${n}`, time, tags.join(', ')].filter(Boolean).join('  '), n, detail);
    if (invalid) push(end, 'limits', `Lap ${n} invalidated: track cut`, n, { invalid: true });

    // Place at this line: RaceRoom's own when it published one, else counted.
    let pos: number | null = wl && wl.position > 0 ? wl.position : null;
    let cpos: number | null = wl && wl.positionInClass > 0 ? wl.positionInClass : null;
    if (pos === null && known !== null && known !== undefined) {
      pos = 1;
      cpos = 1;
      for (const c of cars) {
        if (c === me) continue;
        const t = c.ends[k];
        if (t !== null && t !== undefined && t < known) {
          pos++;
          if (c.classId === me.classId) cpos++;
        }
      }
    }
    if (pos !== null) {
      if (prevPos !== null && (pos !== prevPos || (multiclass && cpos !== null && prevCpos !== null && cpos !== prevCpos))) {
        const gained = prevPos - pos;
        const cg = cpos !== null && prevCpos !== null ? prevCpos - cpos : 0;
        const now = `now ${where(pos, cpos)}`;
        const text =
          gained > 0
            ? `Gained ${places(gained)}, ${now}`
            : gained < 0
              ? `Lost ${places(-gained)}, ${now}`
              : `${cg > 0 ? 'Gained' : 'Lost'} ${places(Math.abs(cg))} in class, ${now}`;
        const pd: RaceLogDetail = { position: pos, gained };
        if (cpos !== null) pd.classPosition = cpos;
        if (cpos !== null && prevCpos !== null) pd.classGained = cg;
        push(end, 'position', text, n, pd);
      }
      prevPos = pos;
      prevCpos = cpos;
    }
  });

  const r = ctx.row;
  const laps = me.d.laps.length;
  const at = me.d.raceTimeMs > 0 ? me.d.raceTimeMs : lastEnd;
  const placed = r.position ? (multiclass && r.classPosition ? where(r.position, r.classPosition) : `P${r.position}`) : '';
  let text: string;
  switch (me.status) {
    case 'Finished':
      text = `Chequered flag. Finished ${placed || 'unclassified'}, ${laps} lap${laps === 1 ? '' : 's'}`;
      break;
    case 'DQ':
      text = `Disqualified after ${laps} laps${placed ? `, classified ${placed}` : ''}`;
      break;
    case 'DNS':
      text = 'Did not start';
      break;
    case 'Disconnected':
      text = `Disconnected after ${laps} laps${placed ? `, classified ${placed}` : ''}`;
      break;
    case 'Running':
      text = laps
        ? `Last classified ${placed || '—'} after ${laps} laps (the race was still running)`
        : 'No laps in this file: the game wrote it as the race started and never updated it. For a ranked race, RaceRoom’s published result fills it in once Apex is online.';
      break;
    default:
      text = `Retired after ${laps} laps${placed ? `, classified ${placed}` : ''}`;
  }
  push(at, 'finish', text, laps, {
    ...(r.position ? { position: r.position } : {}),
    ...(r.classPosition ? { classPosition: r.classPosition } : {}),
    status: me.status,
  });
  return out;
}

/** What the live recorder adds that no file has. */
const LIVE_KINDS: ReadonlySet<RaceLogKind> = new Set(['pit', 'flag', 'damage', 'contact', 'penalty', 'driver']);

/**
 * The live recording's pits, flags, damage, contacts, penalties and swaps,
 * placed on the file's clock: by the recorder's own race seconds when it saw
 * the green, else by wall time from the file's green.
 */
export function liveExtras(live: LiveRace, greenEt: number, greenWallMs: number): RaceLogEvent[] {
  const sawGreen = live.greenEt !== null || live.greenAt !== null;
  const prov = provisionalLog(live);
  const out: RaceLogEvent[] = [];
  live.events.forEach((e, i) => {
    if (!LIVE_KINDS.has(e.kind)) return;
    const raceS = sawGreen ? prov.events[i]!.raceS : Math.round((e.at - greenWallMs) / 100) / 10;
    out.push({
      et: Math.round((greenEt + raceS) * 1000) / 1000,
      raceS,
      lap: e.lap,
      kind: e.kind,
      text: e.text,
      source: 'live',
      ...(e.detail ? { detail: e.detail } : {}),
    });
  });
  return out;
}

/** How far a live recording's start may sit from the file's race start, ms. */
export const LIVE_PAIR_MS = 10 * 60_000;

/** The RaceRoom live recording of this race: the nearest start inside the race's span. */
export function pairR3eLive(
  span: { startedAtMs: number; writtenAtMs: number },
  races: readonly LiveRace[],
): LiveRace | null {
  let best: LiveRace | null = null;
  let bestOff = Infinity;
  for (const r of races) {
    if (r.header.source !== 'r3e') continue;
    const at = r.header.firstAt;
    if (at < span.startedAtMs - LIVE_PAIR_MS || at > span.writtenAtMs + 60_000) continue;
    const off = Math.abs(r.header.sessionStartMs - span.startedAtMs);
    if (off < bestOff) [best, bestOff] = [r, off];
  }
  return best;
}

/** A race only the live recorder saw (the game crashed, or wrote no file). */
export function buildR3eLiveOnlyLog(live: LiveRace): RaceLog {
  return { ...provisionalLog(live), id: `${LIVE_PREFIX}${live.header.key}`, sim: 'r3e' };
}

/**
 * When the race was over, wall ms: the file's write, or — for a start-of-race
 * file filled in from the web — the start plus the last line's race clock, so
 * Review's overlap pairing sees the race's real span.
 */
export function endedAtMs(log: RaceLog, writtenAtMs: number): number {
  const lastEt = log.events.reduce((m, e) => Math.max(m, e.et), 0);
  return Math.max(writtenAtMs, log.startedAt * 1000 + Math.round(lastEt * 1000));
}

/** The list row for a log. */
export function r3eSummaryOf(log: RaceLog, endedAtMs: number): RaceLogSummary {
  const count = (k: RaceLogKind) => log.events.filter((e) => e.kind === k).length;
  return {
    id: log.id,
    track: log.track,
    startedAt: log.startedAt,
    carClass: log.carClass || null,
    finishPosition: log.finishPosition,
    finishClassPosition: log.finishClassPosition,
    contacts: count('contact'),
    penalties: count('penalty'),
    slot: log.slot,
    provisional: log.provisional,
    gridPosition: log.gridPosition,
    gridClassPosition: log.gridClassPosition,
    laps: log.laps,
    limits: count('limits'),
    finishStatus: log.finishStatus,
    multiclass: log.multiclass,
    trackLength: log.trackLength ?? 0,
    endedAt: Math.round(endedAtMs / 1000),
    sim: 'r3e',
    ratingChange: log.ranked ? log.ranked.ratingChange : null,
    reputationChange: log.ranked ? log.ranked.reputationChange : null,
    incidentPoints: log.ranked ? log.ranked.incidentPoints : null,
  };
}

/* -------------------------------------------------------------------------- */
/*  IO                                                                        */
/* -------------------------------------------------------------------------- */

export interface R3eRaceLogOptions {
  /** `…\RaceRoom Racing Experience` (holding `UserData`); default: found in Documents. */
  userRoot?: string | null;
  /** Apex's race log folder (live files; `r3e/` caches); default `~/.apex-overlay/racelog`. */
  stateDir?: string;
  /** Name tables; default loaded from the install's `r3e-data.json`. */
  names?: R3eNameTables | null;
  /** Our RaceRoom user id, when the caller knows it. */
  ownUserId?: number | null;
  /** The web client (tests inject one with a fake fetch). */
  web?: R3eRaceWeb;
  /** How long `load` waits for RaceRoom's site, ms. */
  webWaitMs?: number;
  now?: number;
}

const config: { fetchJson?: R3eFetchJson | null; ownUserId: number | null } = { ownUserId: null };

/**
 * Wiring from the app: the main process's fetch (netFetch's Chromium-first
 * stack), and our user id once the live provider has seen it.
 */
export function configureR3eRaceLog(c: { fetchJson?: R3eFetchJson | null; ownUserId?: number | null }): void {
  if (c.fetchJson !== undefined) {
    config.fetchJson = c.fetchJson;
    webs.clear();
  }
  if (c.ownUserId !== undefined) config.ownUserId = c.ownUserId && c.ownUserId > 0 ? c.ownUserId : null;
}

const webs = new Map<string, R3eRaceWeb>();
function webFor(opts: R3eRaceLogOptions, stateDir: string): R3eRaceWeb {
  if (opts.web) return opts.web;
  let w = webs.get(stateDir);
  if (!w) {
    w = new R3eRaceWeb({ dir: path.join(stateDir, 'r3e'), ...(config.fetchJson !== undefined ? { fetchJson: config.fetchJson } : {}) });
    webs.set(stateDir, w);
  }
  return w;
}

/** Parsed results files by path, kept while mtime and size hold. */
const fileMemo = new Map<string, { mtimeMs: number; size: number; file: R3eResultsFile | null }>();

interface FileHit {
  id: string;
  file: R3eResultsFile;
  writtenAtMs: number;
}

async function readRaceFile(dir: string, name: string): Promise<FileHit | null> {
  const p = path.join(dir, name);
  try {
    const st = await fs.promises.stat(p);
    let hit = fileMemo.get(p);
    if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
      hit = { mtimeMs: st.mtimeMs, size: st.size, file: parseResultsText(await fs.promises.readFile(p, 'utf8')) };
      fileMemo.set(p, hit);
    }
    return hit.file ? { id: name.replace(/\.txt$/i, ''), file: hit.file, writtenAtMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

async function raceFiles(userRoot: string | null): Promise<FileHit[]> {
  if (!userRoot) return [];
  const dir = path.join(userRoot, 'UserData', 'Log', 'Results');
  let names: string[];
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => RACE_FILE.test(n));
  } catch {
    return [];
  }
  const out: FileHit[] = [];
  for (const n of names) {
    const h = await readRaceFile(dir, n);
    if (h && h.file.drivers.some((d) => d.userId !== -1)) out.push(h);
  }
  return out;
}

const reportMemo = new Map<string, { mtimeMs: number; report: R3eSessionReport | null }>();

/** The offline session reports, newest first (at most `max`). */
async function sessionReports(userRoot: string | null, max = 40): Promise<R3eSessionReport[]> {
  if (!userRoot) return [];
  const dir = path.join(userRoot, 'UserData', 'Player1', 'SessionReports');
  let names: string[];
  try {
    names = (await fs.promises.readdir(dir)).filter((n) => /^[\w-]+\.json$/i.test(n));
  } catch {
    return [];
  }
  const stats: { p: string; mtimeMs: number }[] = [];
  for (const n of names) {
    const p = path.join(dir, n);
    try {
      stats.push({ p, mtimeMs: (await fs.promises.stat(p)).mtimeMs });
    } catch {
      /* raced a delete */
    }
  }
  stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const out: R3eSessionReport[] = [];
  for (const s of stats.slice(0, max)) {
    let hit = reportMemo.get(s.p);
    if (!hit || hit.mtimeMs !== s.mtimeMs) {
      let report: R3eSessionReport | null = null;
      try {
        report = parseSessionReport(JSON.parse(await fs.promises.readFile(s.p, 'utf8')));
      } catch {
        /* torn: skipped */
      }
      hit = { mtimeMs: s.mtimeMs, report };
      reportMemo.set(s.p, hit);
    }
    if (hit.report) out.push(hit.report);
  }
  return out;
}

/** Our user id: injected, a report's player row, or the results files' common id. */
export async function resolveOwnUserId(
  opts: R3eRaceLogOptions,
  files: readonly FileHit[],
  reports: readonly R3eSessionReport[],
): Promise<number | null> {
  const given = opts.ownUserId !== undefined ? opts.ownUserId : config.ownUserId;
  if (given && given > 0) return given;
  for (const r of reports) {
    const me = r.drivers.find((d) => d.isPlayer && d.userId > 0);
    if (me) return me.userId;
  }
  return ownUserIdFromFiles(files.map((f) => f.file));
}

/* --- links: results file → RaceHash ------------------------------------- */

type Links = Record<string, string>;
const linksMemo = new Map<string, Links>();

async function readLinks(stateDir: string): Promise<Links> {
  const hit = linksMemo.get(stateDir);
  if (hit) return hit;
  let links: Links = {};
  try {
    const raw = JSON.parse(await fs.promises.readFile(path.join(stateDir, 'r3e', 'links.json'), 'utf8')) as unknown;
    if (raw && typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (RACE_ID.test(k) && typeof v === 'string' && /^[\w-]{1,64}$/.test(v)) links[k] = v;
      }
    }
  } catch {
    links = {};
  }
  linksMemo.set(stateDir, links);
  return links;
}

async function saveLink(stateDir: string, id: string, hash: string): Promise<void> {
  const links = await readLinks(stateDir);
  if (links[id] === hash) return;
  links[id] = hash;
  try {
    const dir = path.join(stateDir, 'r3e');
    await fs.promises.mkdir(dir, { recursive: true });
    const f = path.join(dir, 'links.json');
    await fs.promises.writeFile(`${f}.tmp`, JSON.stringify(links));
    await fs.promises.rename(`${f}.tmp`, f);
  } catch {
    /* remembered in memory for this run */
  }
}

/**
 * Worth asking RaceRoom about: online (another human) and we are in it. A
 * start-of-race file most of all: for a ranked race it is the only way to
 * have the race at all.
 */
function wantsWeb(h: FileHit, own: number | null): boolean {
  return !!own && humans(h.file) >= 2 && h.file.drivers.some((d) => d.userId === own);
}

/** When a file's session started, unix s: its header time, else its name's stamp; never after its mtime. */
function startOfS(h: FileHit): number {
  const ms = parseLocalTime(h.file.time) ?? stampOfName(h.id) ?? h.writtenAtMs;
  return Math.round(Math.min(ms, h.writtenAtMs) / 1000);
}

/** Every results file's start (any session), unix s, from the names alone. */
async function resultStarts(userRoot: string | null): Promise<number[]> {
  if (!userRoot) return [];
  try {
    const names = await fs.promises.readdir(path.join(userRoot, 'UserData', 'Log', 'Results'));
    return names
      .map((n) => stampOfName(n))
      .filter((t): t is number => t !== null)
      .map((t) => Math.round(t / 1000));
  } catch {
    return [];
  }
}

/** The web result for a file: linked already, or matched via the career list. Network only when `fetch`. */
async function webFor1(
  h: FileHit,
  own: number,
  web: R3eRaceWeb,
  stateDir: string,
  fetch: boolean,
  starts: readonly number[] = [],
): Promise<R3eWebRace | null> {
  const links = await readLinks(stateDir);
  const ok = (r: R3eWebRace | null): r is R3eWebRace =>
    !!r && (!r.layoutId || r.layoutId === h.file.layoutId) && r.drivers.some((d) => d.userId === own);
  const linked = links[h.id];
  if (linked) {
    const r = fetch ? await web.race(linked) : await web.cachedRace(linked);
    return ok(r) ? r : null;
  }
  const writtenAtS = Math.round(h.writtenAtMs / 1000);
  let entry: R3eCareerEntry | null;
  if (isStartFile(h.file)) {
    // The race finishes AFTER this file. A career list fetched mid-race does
    // not cover it: ask for one fetched after the latest plausible finish,
    // which careerEntries refreshes at its short cadence until then.
    const startS = startOfS(h);
    const entries = fetch ? await web.careerEntries(own, startS + START_FILE_HORIZON_S) : await web.cachedCareer(own);
    entry = entries ? matchStartFile({ layoutId: h.file.layoutId, startS }, entries, starts) : null;
  } else {
    const entries = fetch ? await web.careerEntries(own, writtenAtS) : await web.cachedCareer(own);
    entry = entries ? matchCareerEntry({ layoutId: h.file.layoutId, writtenAtS }, entries) : null;
  }
  if (!entry) return null;
  const r = fetch ? await web.race(entry.raceHash) : await web.cachedRace(entry.raceHash);
  if (!ok(r)) return null;
  await saveLink(stateDir, h.id, entry.raceHash);
  return r;
}

const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  new Promise<T>((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });

let prefetching: Promise<void> | null = null;

/** Fetch the web results of the newest online races that have none yet, one by one. */
function prefetch(
  hits: readonly FileHit[],
  own: number,
  web: R3eRaceWeb,
  stateDir: string,
  starts: readonly number[],
): Promise<void> {
  if (prefetching || !web.online) return prefetching ?? Promise.resolve();
  prefetching = (async () => {
    const links = await readLinks(stateDir);
    const todo = hits
      .filter((h) => wantsWeb(h, own) && !links[h.id])
      .sort((a, b) => b.writtenAtMs - a.writtenAtMs)
      .slice(0, 5);
    for (const h of todo) {
      if (!web.online) break;
      await webFor1(h, own, web, stateDir, true, starts);
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      prefetching = null;
    });
  return prefetching;
}

async function liveR3e(stateDir: string, now: number): Promise<LiveRace[]> {
  try {
    return (await loadLiveLog({ dir: stateDir, sinceMs: now - 14 * 86_400_000 })).filter((r) => r.header.source === 'r3e');
  } catch {
    return [];
  }
}

async function namesOf(opts: R3eRaceLogOptions, userRoot: string | null): Promise<R3eNames> {
  if (opts.names !== undefined) return namesFrom(opts.names);
  return namesFrom(await loadR3eNames({ userRoot }));
}

async function userRootOf(opts: R3eRaceLogOptions): Promise<string | null> {
  return opts.userRoot !== undefined ? opts.userRoot : findR3eUserRoot();
}

/**
 * Every RaceRoom race on this PC, newest first. Never throws. Uses only what is
 * cached from RaceRoom's site and starts a background fetch of the rest
 * (`waitForPrefetch` in the tests).
 */
export async function listR3eRaceLogs(opts: R3eRaceLogOptions = {}): Promise<RaceLogSummary[]> {
  try {
    const stateDir = opts.stateDir ?? racelogDir();
    const now = opts.now ?? Date.now();
    const userRoot = await userRootOf(opts);
    const [hits, reports, live, names, starts] = await Promise.all([
      raceFiles(userRoot),
      sessionReports(userRoot),
      liveR3e(stateDir, now),
      namesOf(opts, userRoot),
      resultStarts(userRoot),
    ]);
    const own = await resolveOwnUserId(opts, hits, reports);
    const web = webFor(opts, stateDir);
    const used = new Set<LiveRace>();
    const out: RaceLogSummary[] = [];
    for (const h of hits) {
      const writtenAtS = Math.round(h.writtenAtMs / 1000);
      const online = wantsWeb(h, own);
      const w = online && own ? await webFor1(h, own, web, stateDir, false, starts) : null;
      const report = online ? null : matchReport({ layoutId: h.file.layoutId, writtenAtS }, reports);
      const startedAtMs = parseLocalTime(h.file.time) ?? h.writtenAtMs;
      const l = pairR3eLive({ startedAtMs, writtenAtMs: h.writtenAtMs }, live);
      if (l) used.add(l);
      const log = buildR3eRaceLog({ id: h.id, file: h.file, writtenAtMs: h.writtenAtMs, ownUserId: own, names, web: w, report, live: l });
      out.push(r3eSummaryOf(log, endedAtMs(log, h.writtenAtMs)));
    }
    for (const l of live) if (!used.has(l)) out.push(r3eSummaryOf(buildR3eLiveOnlyLog(l), l.lastAt));
    if (own) void prefetch(hits, own, web, stateDir, starts);
    return out.sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1));
  } catch {
    return [];
  }
}

/** For the tests: the background fetch `listR3eRaceLogs` started, if any. */
export function waitForPrefetch(): Promise<void> {
  return prefetching ?? Promise.resolve();
}

/** One RaceRoom race's log, or null. Waits up to `webWaitMs` (8 s) for RaceRoom's site. Never throws. */
export async function loadR3eRaceLog(id: string, opts: R3eRaceLogOptions = {}): Promise<RaceLog | null> {
  try {
    if (typeof id !== 'string' || !id) return null;
    const stateDir = opts.stateDir ?? racelogDir();
    const now = opts.now ?? Date.now();
    if (id.startsWith(LIVE_PREFIX)) {
      const key = id.slice(LIVE_PREFIX.length);
      const l = (await liveR3e(stateDir, now)).find((r) => r.header.key === key);
      return l ? buildR3eLiveOnlyLog(l) : null;
    }
    if (!RACE_ID.test(id)) return null;
    const userRoot = await userRootOf(opts);
    if (!userRoot) return null;
    const h = await readRaceFile(path.join(userRoot, 'UserData', 'Log', 'Results'), `${id}.txt`);
    if (!h) return null;
    const [reports, live, names] = await Promise.all([sessionReports(userRoot), liveR3e(stateDir, now), namesOf(opts, userRoot)]);
    const hits = opts.ownUserId || config.ownUserId || reports.some((r) => r.drivers.some((d) => d.isPlayer && d.userId > 0))
      ? [h]
      : await raceFiles(userRoot);
    const own = await resolveOwnUserId(opts, hits, reports);
    const writtenAtS = Math.round(h.writtenAtMs / 1000);
    const online = wantsWeb(h, own);
    const web = webFor(opts, stateDir);
    const starts = await resultStarts(userRoot);
    const w =
      online && own ? await withTimeout(webFor1(h, own, web, stateDir, true, starts), opts.webWaitMs ?? 8000, null) : null;
    const report = online ? null : matchReport({ layoutId: h.file.layoutId, writtenAtS }, reports);
    const startedAtMs = parseLocalTime(h.file.time) ?? h.writtenAtMs;
    const l = pairR3eLive({ startedAtMs, writtenAtMs: h.writtenAtMs }, live);
    return buildR3eRaceLog({ id: h.id, file: h.file, writtenAtMs: h.writtenAtMs, ownUserId: own, names, web: w, report, live: l });
  } catch {
    return null;
  }
}
