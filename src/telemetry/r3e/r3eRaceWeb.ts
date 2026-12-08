/**
 * @file src/telemetry/r3e/r3eRaceWeb.ts
 * @module telemetry/r3e/r3eRaceWeb
 *
 * RaceRoom's public race results, for the race log's ranked figures. Two
 * plain JSON pages on game.raceroom.com, no login:
 *
 *   - `users/<userId>/career?json` → `context.c.raceList
 *     .GetUserMpRatingProgressResult.Entries[]`: our ranked races, each with
 *     its `RaceHash`, `RaceFinishTime` (unix s) and `TrackLayoutId`.
 *   - `multiplayer/results/<RaceHash>` → `GetMpRaceResultResult`: the whole
 *     field's rating / reputation before / change / after, incidents, laps.
 *
 * NEVER the new site's `/iapi/` API (obfuscated, rotates per build; off-limits).
 *
 * ## Manners
 * Results are immutable, so each is cached on disk forever
 * (`~/.apex-overlay/racelog/r3e/web/<hash>.json`). The career list is cached
 * for minutes. One request at a time, a second apart; after a network failure
 * nothing is asked for five minutes (offline PCs pay one timeout, not one per
 * race). Every call resolves, never rejects.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

/** One of our ranked races, from the career page. */
export interface R3eCareerEntry {
  raceHash: string;
  /** Unix seconds. */
  finishedAt: number;
  layoutId: number;
  startPosition: number;
  finishPosition: number;
  playersCount: number;
}

export interface R3eWebLap {
  time: number;
  valid: boolean;
  position: number;
  positionInClass: number;
}

export interface R3eWebDriver {
  userId: number;
  fullName: string;
  classId: number;
  className: string;
  liveryName: string;
  startPosition: number;
  finishPosition: number;
  startPositionInClass: number;
  finishPositionInClass: number;
  ratingBefore: number | null;
  ratingChange: number | null;
  ratingAfter: number | null;
  reputationBefore: number | null;
  reputationChange: number | null;
  reputationAfter: number | null;
  incidents: { type: string; count: number; points: number }[];
  starter: boolean;
  laps: R3eWebLap[];
}

/** A ranked race's result, trimmed to what the race log reads. */
export interface R3eWebRace {
  raceHash: string;
  layoutId: number;
  layoutName: string;
  trackId: number;
  drivers: R3eWebDriver[];
}

export type R3eFetchJson = (url: string) => Promise<unknown>;

const BASE = 'https://game.raceroom.com';
export const careerUrl = (userId: number): string => `${BASE}/users/${userId}/career?json`;
export const resultUrl = (hash: string): string => `${BASE}/multiplayer/results/${encodeURIComponent(hash)}`;

/* -------------------------------------------------------------------------- */
/*  Parsing (pure)                                                            */
/* -------------------------------------------------------------------------- */

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int0 = (v: unknown): number => {
  const n = num(v);
  return n === null ? 0 : Math.trunc(n);
};
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const idOf = (v: unknown): number => int0(v && typeof v === 'object' ? (v as { Id?: unknown }).Id : v);
const nameOf = (v: unknown): string => str(v && typeof v === 'object' ? (v as { Name?: unknown }).Name : '');

/** The career page's ranked races. Garbage → []. */
export function parseCareer(raw: unknown): R3eCareerEntry[] {
  try {
    const r = raw as { context?: { c?: { raceList?: { GetUserMpRatingProgressResult?: { Entries?: unknown } } } } };
    const list = r?.context?.c?.raceList?.GetUserMpRatingProgressResult?.Entries;
    if (!Array.isArray(list)) return [];
    const out: R3eCareerEntry[] = [];
    for (const e of list as Record<string, unknown>[]) {
      const raceHash = str(e?.RaceHash);
      const finishedAt = int0(e?.RaceFinishTime);
      if (!/^[\w-]{1,64}$/.test(raceHash) || !finishedAt) continue;
      out.push({
        raceHash,
        finishedAt,
        layoutId: idOf(e.TrackLayoutId),
        startPosition: int0(e.StartPosition),
        finishPosition: int0(e.FinishPosition),
        playersCount: int0(e.PlayersCount),
      });
    }
    return out;
  } catch {
    return [];
  }
}

/** A `multiplayer/results/<hash>` page, trimmed. Null when it is not one. */
export function parseWebRace(raw: unknown): R3eWebRace | null {
  try {
    const g = (raw as { GetMpRaceResultResult?: Record<string, unknown> })?.GetMpRaceResultResult;
    if (!g || typeof g !== 'object' || !Array.isArray(g.RaceResult)) return null;
    const drivers: R3eWebDriver[] = (g.RaceResult as Record<string, unknown>[]).map((d) => ({
      userId: int0(d.UserId),
      fullName: str(d.FullName),
      classId: idOf(d.CarClass),
      className: nameOf(d.CarClass),
      liveryName: nameOf(d.LiveryId),
      startPosition: int0(d.StartPosition),
      finishPosition: int0(d.FinishPosition),
      startPositionInClass: int0(d.StartPositionInClass),
      finishPositionInClass: int0(d.FinishPositionInClass),
      ratingBefore: num(d.RatingBefore),
      ratingChange: num(d.RatingChange),
      ratingAfter: num(d.RatingAfter),
      reputationBefore: num(d.ReputationBefore),
      reputationChange: num(d.ReputationChange),
      reputationAfter: num(d.ReputationAfter),
      incidents: Array.isArray(d.Incidents)
        ? (d.Incidents as Record<string, unknown>[]).map((i) => ({
            type: str(i?.Type),
            count: int0(i?.Count),
            points: int0(i?.Points),
          }))
        : [],
      starter: d.Starter !== false,
      laps: Array.isArray(d.Laps)
        ? (d.Laps as Record<string, unknown>[]).map((l) => ({
            time: int0(l?.Time),
            valid: l?.Valid === true,
            position: int0(l?.Position),
            positionInClass: int0(l?.PositionInClass),
          }))
        : [],
    }));
    return {
      raceHash: str(g.RaceHash),
      layoutId: idOf(g.TrackLayoutId),
      layoutName: nameOf(g.TrackLayoutId),
      trackId: idOf(g.TrackId),
      drivers,
    };
  } catch {
    return null;
  }
}

/** How far a career entry's finish may sit from the results file's write, s. */
export const MATCH_WINDOW_S = 600;

/**
 * The career entry that is this results file: same layout, finished within
 * {@link MATCH_WINDOW_S} of when the game wrote the file (it writes it at the
 * flag; RaceRoom stamps `RaceFinishTime` then too — 2026-12-02 and 2026-11-22
 * both within the minute). The nearest wins.
 */
export function matchCareerEntry(
  file: { layoutId: number; writtenAtS: number },
  entries: readonly R3eCareerEntry[],
): R3eCareerEntry | null {
  let best: R3eCareerEntry | null = null;
  let bestOff = Infinity;
  for (const e of entries) {
    if (e.layoutId && file.layoutId && e.layoutId !== file.layoutId) continue;
    const off = Math.abs(e.finishedAt - file.writtenAtS);
    if (off <= MATCH_WINDOW_S && off < bestOff) {
      best = e;
      bestOff = off;
    }
  }
  return best;
}

/** How long after a start-of-race file its race may finish, s (a ranked race is ~15–30 min). */
export const START_FILE_HORIZON_S = 3 * 3600;

/**
 * The career entry for a results file the game wrote as the race STARTED and
 * never rewrote (2026-12-08: a ranked Imola race, file at 10:17, RaceRoom's
 * finish at 10:34 — 1096 s, far outside {@link MATCH_WINDOW_S}). The race
 * finishes AFTER the file: the same layout, finishing in
 * [startS − 60, startS + {@link START_FILE_HORIZON_S}], nearest after wins —
 * unless another of our results files starts between the file and that
 * finish (we left and joined the next race on a looping server, whose finish
 * is then that file's, not this one's). `otherStartsS`: every results file's
 * start, unix s (this file's own may be among them; only later ones count).
 */
export function matchStartFile(
  file: { layoutId: number; startS: number },
  entries: readonly R3eCareerEntry[],
  otherStartsS: readonly number[],
): R3eCareerEntry | null {
  let best: R3eCareerEntry | null = null;
  for (const e of entries) {
    if (e.layoutId && file.layoutId && e.layoutId !== file.layoutId) continue;
    if (e.finishedAt < file.startS - 60 || e.finishedAt > file.startS + START_FILE_HORIZON_S) continue;
    if (!best || e.finishedAt < best.finishedAt) best = e;
  }
  if (!best) return null;
  const finish = best.finishedAt;
  // A file starting strictly after ours (a minute of slack for our own
  // session's siblings) and before that finish: we were elsewhere by then.
  if (otherStartsS.some((s) => s > file.startS + 60 && s < finish)) return null;
  return best;
}

/* -------------------------------------------------------------------------- */
/*  The fetcher with its caches                                               */
/* -------------------------------------------------------------------------- */

/** The default fetcher: global fetch (Electron's Node), JSON, 10 s. */
export const defaultFetchJson: R3eFetchJson = async (url) => {
  const f = (globalThis as unknown as { fetch?: (u: string, i?: unknown) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> }).fetch;
  if (typeof f !== 'function') throw new Error('no fetch');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 10_000);
  try {
    const res = await f(url, { headers: { Accept: 'application/json' }, signal: ac.signal });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return await res.json();
  } finally {
    clearTimeout(t);
  }
};

export interface R3eRaceWebOptions {
  /** `~/.apex-overlay/racelog/r3e`. */
  dir: string;
  /** Omit for {@link defaultFetchJson}; `null` turns the network off (tests, demo). */
  fetchJson?: R3eFetchJson | null;
  now?: () => number;
  /** Gap between two requests, ms. */
  spacingMs?: number;
}

/** Career list freshness: short while a race may still be landing in it. */
const CAREER_FRESH_MS = 3 * 60_000;
const CAREER_STALE_MS = 6 * 3_600_000;
const OFFLINE_BACKOFF_MS = 5 * 60_000;

export class R3eRaceWeb {
  private readonly dir: string;
  private readonly fetchJson: R3eFetchJson | null;
  private readonly now: () => number;
  private readonly spacingMs: number;
  private queue: Promise<unknown> = Promise.resolve();
  private lastAt = 0;
  private offlineUntil = 0;
  private readonly races = new Map<string, R3eWebRace>();
  private career: { userId: number; at: number; entries: R3eCareerEntry[] } | null = null;
  private careerInFlight: Promise<R3eCareerEntry[] | null> | null = null;

  constructor(opts: R3eRaceWebOptions) {
    this.dir = opts.dir;
    this.fetchJson = opts.fetchJson === undefined ? defaultFetchJson : opts.fetchJson;
    this.now = opts.now ?? Date.now;
    this.spacingMs = opts.spacingMs ?? 1000;
  }

  get online(): boolean {
    return !!this.fetchJson && this.now() >= this.offlineUntil;
  }

  /** One request, queued behind the last and spaced from it. Null on any failure. */
  private request(url: string): Promise<unknown | null> {
    const run = async (): Promise<unknown | null> => {
      if (!this.online || !this.fetchJson) return null;
      const wait = this.lastAt + this.spacingMs - this.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.lastAt = this.now();
      try {
        return await this.fetchJson(url);
      } catch (err) {
        // A 4xx is an answer (no such race); anything else reads as offline.
        const status = (err as { status?: number })?.status;
        if (!(typeof status === 'number' && status >= 400 && status < 500)) this.offlineUntil = this.now() + OFFLINE_BACKOFF_MS;
        return null;
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => null);
    return p;
  }

  private file(...p: string[]): string {
    return path.join(this.dir, ...p);
  }

  private async readJson(f: string): Promise<unknown | null> {
    try {
      return JSON.parse(await fs.promises.readFile(f, 'utf8'));
    } catch {
      return null;
    }
  }

  private async writeJson(f: string, v: unknown): Promise<void> {
    try {
      await fs.promises.mkdir(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(v));
      await fs.promises.rename(tmp, f);
    } catch {
      /* a cache that cannot be written is only slower next time */
    }
  }

  /** A race result from memory or disk only: no network. */
  async cachedRace(hash: string): Promise<R3eWebRace | null> {
    if (!/^[\w-]{1,64}$/.test(hash)) return null;
    const hit = this.races.get(hash);
    if (hit) return hit;
    const raw = await this.readJson(this.file('web', `${hash}.json`));
    const race = raw ? parseWebRace(raw) : null;
    if (race) this.races.set(hash, race);
    return race;
  }

  /** A race result: cached forever once fetched. */
  async race(hash: string): Promise<R3eWebRace | null> {
    const cached = await this.cachedRace(hash);
    if (cached || !/^[\w-]{1,64}$/.test(hash)) return cached;
    const raw = await this.request(resultUrl(hash));
    const race = raw ? parseWebRace(raw) : null;
    if (!race || !race.drivers.length) return null;
    this.races.set(hash, race);
    // The raw page, so a later parser can read more of it.
    await this.writeJson(this.file('web', `${hash}.json`), raw);
    return race;
  }

  /**
   * Our ranked races. `wantAfterS`: a race that finished then is expected in
   * the list, so a list fetched before it (plus a minute) is refreshed — at
   * most every {@link CAREER_FRESH_MS}. Null when unknown (offline, no id).
   */
  async careerEntries(userId: number, wantAfterS = 0): Promise<R3eCareerEntry[] | null> {
    if (!(userId > 0)) return null;
    const now = this.now();
    if (!this.career || this.career.userId !== userId) {
      const raw = (await this.readJson(this.file('career.json'))) as { userId?: number; at?: number; entries?: unknown } | null;
      if (raw && raw.userId === userId && typeof raw.at === 'number' && Array.isArray(raw.entries)) {
        this.career = { userId, at: raw.at, entries: raw.entries as R3eCareerEntry[] };
      }
    }
    const c = this.career && this.career.userId === userId ? this.career : null;
    const covers = !!c && c.at >= (wantAfterS + 60) * 1000;
    const age = c ? now - c.at : Infinity;
    if (c && (covers ? age < CAREER_STALE_MS : age < CAREER_FRESH_MS)) return c.entries;
    if (!this.online) return c ? c.entries : null;
    if (!this.careerInFlight) {
      this.careerInFlight = (async () => {
        const raw = await this.request(careerUrl(userId));
        const entries = raw ? parseCareer(raw) : null;
        if (entries) {
          // Merged with what we had: the page may list only recent races.
          const byHash = new Map<string, R3eCareerEntry>();
          for (const e of c ? c.entries : []) byHash.set(e.raceHash, e);
          for (const e of entries) byHash.set(e.raceHash, e);
          this.career = { userId, at: this.now(), entries: [...byHash.values()] };
          await this.writeJson(this.file('career.json'), this.career);
          return this.career.entries;
        }
        return c ? c.entries : null;
      })().finally(() => {
        this.careerInFlight = null;
      });
    }
    return this.careerInFlight;
  }

  /** The cached career list without asking the network. */
  async cachedCareer(userId: number): Promise<R3eCareerEntry[] | null> {
    if (this.career && this.career.userId === userId) return this.career.entries;
    const raw = (await this.readJson(this.file('career.json'))) as { userId?: number; at?: number; entries?: unknown } | null;
    if (raw && raw.userId === userId && typeof raw.at === 'number' && Array.isArray(raw.entries)) {
      this.career = { userId, at: raw.at, entries: raw.entries as R3eCareerEntry[] };
      return this.career.entries;
    }
    return null;
  }
}
