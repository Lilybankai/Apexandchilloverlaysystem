/**
 * @file src/telemetry/r3e/ranked.ts
 * @module telemetry/r3e/ranked
 *
 * RaceRoom ranked: every driver's rating + reputation, the projected rating
 * change of every human starter in a ranked race, OUR projected reputation
 * change, and — in the Leaderboard Challenge that IS ranked qualifying — the
 * live global board for the layout + class (docs/r3e-plan.md §1c, §2).
 *
 * `update()` runs on Electron's main process at the poll rate (15–60 Hz). It is
 * synchronous, allocation-light (the output is memoised and only rebuilt when
 * an input that matters changes), never throws and never awaits. Every network
 * request is started in the background through the injected `fetchJson`, and
 * its answer shows up on a later `update`:
 *
 *   ratings     `multiplayer-rating/user/<id>.json` — once per user per
 *               session, refreshed no sooner than 5 min (the service caches
 *               for 300 s anyway), ≤ 4 in flight. A 404 is a real answer: a
 *               driver with no ranked race yet (1500 / 70 / 0 races).
 *   board       `leaderboard/listing/0?…` while in the Leaderboard Challenge:
 *               the top 100 every 60 s, the 100 around the player every 60 s
 *               once found, a lazy search for the player's page at ≤ 4 pages a
 *               minute, the board total every 5 min; ≥ 15 s between any two.
 *   servers     `multiplayer-rating/servers/` ≤ once per 60 s, Leaderboard
 *               Challenge only — marks the board rows in the player's split.
 *   corners     after (and on entering) a ranked race on a layout whose corner
 *               count is unknown: the player's `career?json` → a race on that
 *               layout → `multiplayer/results/<hash>` → back-solved corners,
 *               kept in memory and, given `cornersFile`, on disk.
 *
 * No `fetchJson` (tests, demo, capture replay) = no network at all. Failures
 * back off exponentially per item, and every failure also holds ALL requests
 * briefly, so a dead network costs a handful of requests a minute, not one per
 * driver per poll. `ratings.json` (24 MB) and the `/iapi/` API are never used.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { R3eRankedInput, R3eRankedModule, R3eRankedOutput } from './contract';
import type { R3eQualiBoard } from '../types';
import {
  KNOWN_CORNERS,
  type BoardRow,
  type UserRating,
  defaultRating,
  findSplit,
  liveFinishOrder,
  parseBoardPage,
  parseBoardTotal,
  parseCareer,
  parseRaceResult,
  parseServers,
  parseUserRating,
  projectRank,
  projectRatingDeltas,
  projectReputationDelta,
  round1,
  solveCorners,
  windowRows,
} from './rankedMath';

/**
 * Injectable JSON fetcher (tests pass a fake; live uses the app's net fetch).
 * Resolve with the parsed body on 2xx. On an HTTP error, reject with an Error
 * carrying a numeric `status` (a 404 on a rating means "never raced ranked");
 * resolving `null` for a 404 is understood too.
 */
export type R3eFetchJson = (url: string) => Promise<unknown>;

export interface R3eRankedOptions {
  /** Omit to disable all network access (capture replays, demo). */
  fetchJson?: R3eFetchJson;
  /**
   * JSON file for corner counts learned from results (under the app's data
   * dir). Omitted = learned corners live in memory only.
   */
  cornersFile?: string;
  /** One-line diagnostics (optional). */
  log?: (msg: string) => void;
}

/** A board row as this module emits it: the contract row + the split flag. */
export type R3eQualiRowOut = BoardRow;

const HOST = 'https://game.raceroom.com';
const SEC = 1000;
const MIN = 60 * SEC;

const RATING_REFRESH_MS = 5 * MIN;
const RATING_MAX_INFLIGHT = 4;
const BOARD_TOP_EVERY_MS = 60 * SEC;
const BOARD_WIN_EVERY_MS = 60 * SEC;
const BOARD_TOTAL_EVERY_MS = 5 * MIN;
const BOARD_MIN_GAP_MS = 15 * SEC;
const BOARD_NOT_FOUND_RETRY_MS = 5 * MIN;
const BOARD_PAGE = 100;
const SERVERS_EVERY_MS = 60 * SEC;
const SPLIT_TTL_MS = 3 * MIN;
const CAREER_MIN_GAP_MS = 60 * SEC;
/** Retries of a corner search that found no usable race, after a race end. */
const LEARN_RETRY_MS = [45 * SEC, 2 * MIN, 5 * MIN, 10 * MIN];
const RATINGS_CACHE_MAX = 3000;

interface RatingEntry {
  info?: UserRating;
  fetchedAt: number;
  sessionKey: string;
  nextTryAt: number;
  failures: number;
  inflight: boolean;
}

interface BoardState {
  key: string;
  layoutId: number;
  classId: number;
  userId: number;
  top: BoardRow[];
  topAt: number;
  win: BoardRow[];
  winAt: number;
  total?: number;
  totalAt: number;
  ownRank?: number;
  /** Next `start` for the player search; 0 = not searching. */
  scanStart: number;
  notOnBoardUntil: number;
  nextAt: number;
  failures: number;
  inflight: boolean;
}

interface LearnJob {
  nextAt: number;
  attempt: number;
  tried: Set<string>;
  inflight: boolean;
}

/** HTTP status off a rejected fetch, when the fetcher put one there. */
function statusOf(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>;
    for (const k of ['status', 'statusCode']) {
      const v = o[k];
      if (typeof v === 'number') return v;
    }
    if (o['response'] && typeof o['response'] === 'object') {
      const v = (o['response'] as Record<string, unknown>)['status'];
      if (typeof v === 'number') return v;
    }
    const msg = typeof o['message'] === 'string' ? (o['message'] as string) : '';
    if (/\b404\b/.test(msg)) return 404;
  }
  return undefined;
}

function backoff(failures: number, base: number, cap: number): number {
  return Math.min(cap, base * Math.pow(2, Math.max(0, failures - 1)));
}

function emptyOutput(): R3eRankedOutput {
  return { ratings: new Map(), ratingDelta: new Map() };
}

export class R3eRanked implements R3eRankedModule {
  private readonly fetchJson?: R3eFetchJson;
  private readonly cornersFile?: string;
  private readonly log?: (msg: string) => void;

  /** Bumped by reset(): answers to requests from before it are dropped. */
  private gen = 0;
  private now = 0;

  private readonly ratings = new Map<number, RatingEntry>();
  private ratingsInflight = 0;
  /** Bumped whenever cached data the output reads changes. */
  private dataVersion = 0;

  private netHoldUntil = 0;
  private netFailStreak = 0;

  private board: BoardState | null = null;

  private servers: { split?: Set<number>; splitKey: string; at: number; nextAt: number; failures: number; inflight: boolean } = {
    splitKey: '', at: 0, nextAt: 0, failures: 0, inflight: false,
  };

  private readonly learned = new Map<number, number>();
  private readonly learnJobs = new Map<number, LearnJob>();
  private careerAt = -Infinity;
  /** Last known player id (menus publish -1). */
  private lastUserId = -1;
  /** The ranked race we are in (or were in last poll), for the race-end trigger. */
  private rankedRace: { layoutId: number; sessionKey: string } | null = null;

  private out: R3eRankedOutput = emptyOutput();
  private outSig = '';

  constructor(opts: R3eRankedOptions = {}) {
    if (typeof opts.fetchJson === 'function') this.fetchJson = opts.fetchJson;
    if (opts.cornersFile) this.cornersFile = opts.cornersFile;
    if (opts.log) this.log = opts.log;
    this.loadCorners();
  }

  /* ---------------------------------------------------------------- */
  /*  Public                                                           */
  /* ---------------------------------------------------------------- */

  update(input: R3eRankedInput): R3eRankedOutput {
    try {
      return this.step(input);
    } catch (e) {
      this.say(`update failed: ${(e as Error)?.message ?? e}`);
      return this.out;
    }
  }

  reset(): void {
    this.gen++;
    this.ratings.clear();
    this.ratingsInflight = 0;
    this.board = null;
    this.servers = { splitKey: '', at: 0, nextAt: 0, failures: 0, inflight: false };
    this.learnJobs.clear();
    this.rankedRace = null;
    this.netHoldUntil = 0;
    this.netFailStreak = 0;
    this.out = emptyOutput();
    this.outSig = '';
    this.dataVersion++;
  }

  /** Corner count for a layout: the shipped table first, then learned ones. */
  cornersFor(layoutId: number): number | undefined {
    return KNOWN_CORNERS[layoutId] ?? this.learned.get(layoutId);
  }

  /* ---------------------------------------------------------------- */
  /*  One poll                                                          */
  /* ---------------------------------------------------------------- */

  private step(input: R3eRankedInput): R3eRankedOutput {
    const s = input.session;
    const now = Number.isFinite(input.nowMs) ? input.nowMs : this.now;
    this.now = now;
    const drivers = Array.isArray(input.drivers)
      ? input.drivers.filter((d) => !!d && typeof d === 'object' && typeof d.userId === 'number')
      : [];
    const live = !!s && !s.inMenus && !s.inReplay;
    const mode = s ? s.gameMode : 'unknown';
    const rankedRace = live && mode === 'multiplayerRanked' && s.sessionType === 'race';
    const inLc = live && mode === 'leaderboardChallenge';
    const userId = typeof input.userId === 'number' ? input.userId : -1;
    const layoutId = s && s.layoutId > 0 ? s.layoutId : 0;

    // --- background work (only ever starts requests; never waits) ---------
    if (this.fetchJson) {
      if (live) this.scheduleRatings(drivers, s.sessionKey, now);
      this.trackRankedRace(live && mode === 'multiplayerRanked', rankedRace, layoutId, s ? s.sessionKey : '', userId, now);
      // Menus publish user id -1: the corner search after a race runs there.
      if (userId > 0) this.lastUserId = userId;
      this.runLearnJobs(this.lastUserId, now);
      if (inLc && layoutId > 0 && input.classId > 0) {
        this.scheduleBoard(layoutId, input.classId, userId, now);
        if (userId > 0) this.scheduleServers(layoutId, userId, now);
      }
    }

    // --- output (memoised) -------------------------------------------------
    const own = drivers.find((d) => d.isPlayer) ?? drivers.find((d) => userId > 0 && d.userId === userId);
    let sig = `${this.dataVersion}|${mode}|${s ? s.sessionType : ''}|${layoutId}|${input.classId}|${userId}|` +
      `${input.incidentPoints}|${input.sessionBestMs ?? ''}|${own ? own.completedLaps : ''}|${live ? 1 : 0}`;
    for (const d of drivers) {
      if (d.userId > 0) sig += `;${d.userId}:${d.place}:${d.finishStatus}:${d.classId}`;
    }
    if (sig === this.outSig) return this.out;
    this.outSig = sig;
    this.out = this.buildOutput(drivers, rankedRace, inLc, layoutId, userId, input, own);
    return this.out;
  }

  private buildOutput(
    drivers: R3eRankedInput['drivers'],
    rankedRace: boolean,
    inLc: boolean,
    layoutId: number,
    userId: number,
    input: R3eRankedInput,
    own: R3eRankedInput['drivers'][number] | undefined,
  ): R3eRankedOutput {
    const out: R3eRankedOutput = { ratings: new Map(), ratingDelta: new Map() };
    // The game's own figures (driver_info.rating/reputation, filled for every
    // driver in a ranked race and constant all race — the pre-race values the
    // Elo needs) win over the web profile, which may lag a race or not have
    // loaded yet. The web still supplies RacesCompleted (the K doubling for a
    // driver's first 21 races); without it a game-rated driver counts as
    // established, the commoner case on a ranked grid.
    const known = new Map<number, { rating: number; reputation: number; races: number }>();
    for (const d of drivers) {
      if (d.userId <= 0) continue;
      const web = this.ratings.get(d.userId)?.info;
      const info =
        d.rating !== undefined && d.rating > 0 && d.reputation !== undefined && d.reputation >= 0
          ? { rating: d.rating, reputation: d.reputation, races: web ? web.races : 21 }
          : web
            ? { rating: web.rating, reputation: web.reputation, races: web.races }
            : undefined;
      if (!info) continue;
      known.set(d.userId, info);
      out.ratings.set(d.userId, info);
    }

    const corners = layoutId > 0 ? this.cornersFor(layoutId) : undefined;
    if (corners !== undefined) out.corners = corners;

    if (rankedRace) {
      const humans = drivers.filter((d) => d.userId > 0);
      const order = liveFinishOrder(humans.map((d) => ({ userId: d.userId, place: d.place, finishStatus: d.finishStatus })));
      if (order.length >= 2) {
        const classOf = new Map(humans.map((d) => [d.userId, d.classId]));
        const perClass = new Map<number, number>();
        for (const o of order) {
          const c = classOf.get(o.car.userId) ?? 0;
          perClass.set(c, (perClass.get(c) ?? 0) + 1);
        }
        const entrants = order.map((o) => {
          const info = known.get(o.car.userId);
          // Unknown yet: scored against as a 1500 newcomer, but no delta is
          // shown for it until its own rating lands.
          return { userId: o.car.userId, rating: info ? info.rating : 1500, races: info ? info.races : 0, order: o.order };
        });
        const deltas = projectRatingDeltas(entrants);
        entrants.forEach((e, i) => {
          if (!known.has(e.userId)) return;
          // RaceRoom: no rating change without another driver in your class.
          const alone = (perClass.get(classOf.get(e.userId) ?? 0) ?? 0) < 2;
          out.ratingDelta.set(e.userId, alone ? 0 : round1(deltas[i]!));
        });
      }
      const mine = userId > 0 ? known.get(userId) : undefined;
      if (mine && own && input.incidentPoints >= 0) {
        const rep = projectReputationDelta(mine.reputation, mine.races, input.incidentPoints, own.completedLaps, corners);
        if (rep !== undefined) out.reputationDelta = Math.round(rep * 100) / 100;
      }
    }

    if (inLc) {
      const qb = this.boardOutput(layoutId, input.classId, userId, input.sessionBestMs);
      if (qb) out.qualiBoard = qb;
    }
    return out;
  }

  /* ---------------------------------------------------------------- */
  /*  Network plumbing                                                  */
  /* ---------------------------------------------------------------- */

  private canRequest(now: number): boolean {
    return !!this.fetchJson && now >= this.netHoldUntil;
  }

  /**
   * Start one request. Both callbacks run inside a guard: a throw in a handler
   * is logged, never an unhandled rejection. `onFail` gets the HTTP status
   * when the fetcher reported one.
   */
  private request(url: string, onOk: (body: unknown) => void, onFail: (status: number | undefined) => void): void {
    const f = this.fetchJson;
    if (!f) return;
    const gen = this.gen;
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(f(url));
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (body) => {
        if (gen !== this.gen) return;
        this.netFailStreak = 0;
        try {
          onOk(body);
        } catch (e) {
          this.say(`handler failed for ${url}: ${(e as Error)?.message ?? e}`);
        }
        this.dataVersion++;
      },
      (err) => {
        if (gen !== this.gen) return;
        const status = statusOf(err);
        if (status !== 404) {
          this.netFailStreak++;
          this.netHoldUntil = this.now + backoff(this.netFailStreak, 2 * SEC, MIN);
        }
        try {
          onFail(status);
        } catch (e) {
          this.say(`fail handler failed for ${url}: ${(e as Error)?.message ?? e}`);
        }
        this.dataVersion++;
      },
    );
  }

  private say(msg: string): void {
    if (!this.log) return;
    try {
      this.log(`[r3e-ranked] ${msg}`);
    } catch {
      /* a logger must never break the poll */
    }
  }

  /* ---------------------------------------------------------------- */
  /*  Ratings                                                           */
  /* ---------------------------------------------------------------- */

  private scheduleRatings(drivers: R3eRankedInput['drivers'], sessionKey: string, now: number): void {
    for (const d of drivers) {
      if (this.ratingsInflight >= RATING_MAX_INFLIGHT || !this.canRequest(now)) return;
      const id = d.userId;
      if (!(id > 0)) continue;
      let e = this.ratings.get(id);
      if (!e) {
        e = { fetchedAt: 0, sessionKey: '', nextTryAt: 0, failures: 0, inflight: false };
        this.ratings.set(id, e);
        if (this.ratings.size > RATINGS_CACHE_MAX) this.pruneRatings(drivers);
      }
      if (e.inflight || now < e.nextTryAt) continue;
      const stale = !!e.info && e.sessionKey !== sessionKey && now - e.fetchedAt >= RATING_REFRESH_MS;
      if (e.info && !stale) continue;
      this.fetchRating(id, e, sessionKey);
    }
  }

  private fetchRating(id: number, e: RatingEntry, sessionKey: string): void {
    e.inflight = true;
    this.ratingsInflight++;
    const done = (): void => {
      e.inflight = false;
      this.ratingsInflight = Math.max(0, this.ratingsInflight - 1);
    };
    const notFound = (): void => {
      e.info = defaultRating();
      e.fetchedAt = this.now;
      e.sessionKey = sessionKey;
      e.failures = 0;
      e.nextTryAt = this.now + RATING_REFRESH_MS;
    };
    const failed = (): void => {
      e.failures++;
      e.nextTryAt = this.now + backoff(e.failures, 30 * SEC, 10 * MIN);
    };
    this.request(
      `${HOST}/multiplayer-rating/user/${id}.json`,
      (body) => {
        done();
        if (body === null || body === undefined || body === '') return notFound();
        const info = parseUserRating(body, id);
        if (!info) {
          this.say(`unrecognised rating record for ${id}`);
          return failed();
        }
        e.info = info;
        e.fetchedAt = this.now;
        e.sessionKey = sessionKey;
        e.failures = 0;
        e.nextTryAt = 0;
      },
      (status) => {
        done();
        if (status === 404) notFound();
        else failed();
      },
    );
  }

  private pruneRatings(drivers: R3eRankedInput['drivers']): void {
    const keep = new Set(drivers.map((d) => d.userId));
    const old = [...this.ratings.entries()]
      .filter(([id, e]) => !keep.has(id) && !e.inflight)
      .sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
    for (let i = 0; i < old.length && this.ratings.size > RATINGS_CACHE_MAX * 0.8; i++) this.ratings.delete(old[i]![0]);
  }

  /* ---------------------------------------------------------------- */
  /*  Leaderboard Challenge board                                       */
  /* ---------------------------------------------------------------- */

  private scheduleBoard(layoutId: number, classId: number, userId: number, now: number): void {
    const key = `${layoutId}:${classId}`;
    if (!this.board || this.board.key !== key || this.board.userId !== userId) {
      this.board = {
        key, layoutId, classId, userId,
        top: [], topAt: 0, win: [], winAt: 0, totalAt: -Infinity,
        scanStart: 0, notOnBoardUntil: 0, nextAt: 0, failures: 0, inflight: false,
      };
      this.dataVersion++;
    }
    const b = this.board;
    if (b.inflight || now < b.nextAt || !this.canRequest(now)) return;

    const ownInTop = userId > 0 && b.top.some((r) => r.userId === userId);
    if (!b.topAt || now - b.topAt >= BOARD_TOP_EVERY_MS) return this.fetchBoardRows(b, 0, 'top', now);
    if (now - b.totalAt >= (b.total === undefined ? BOARD_TOP_EVERY_MS : BOARD_TOTAL_EVERY_MS)) return this.fetchBoardTotal(b, now);
    if (!(userId > 0) || ownInTop) return;
    if (b.ownRank !== undefined) {
      if (now - b.winAt >= BOARD_WIN_EVERY_MS) {
        return this.fetchBoardRows(b, Math.max(0, b.ownRank - 1 - BOARD_PAGE / 2), 'window', now);
      }
      return;
    }
    if (now < b.notOnBoardUntil) return;
    const start = b.scanStart || BOARD_PAGE;
    if (b.total !== undefined && start >= b.total) {
      b.notOnBoardUntil = now + BOARD_NOT_FOUND_RETRY_MS;
      b.scanStart = 0;
      return;
    }
    this.fetchBoardRows(b, start, 'scan', now);
  }

  private boardUrl(b: BoardState, start: number): string {
    return `${HOST}/leaderboard/listing/0?track=${b.layoutId}&car_class=class-${b.classId}` +
      `&start=${start}&count=${BOARD_PAGE}&json=1`;
  }

  private fetchBoardRows(b: BoardState, start: number, kind: 'top' | 'window' | 'scan', now: number): void {
    b.inflight = true;
    b.nextAt = now + BOARD_MIN_GAP_MS;
    this.request(
      this.boardUrl(b, start),
      (body) => {
        b.inflight = false;
        const rows = parseBoardPage(body).sort((x, y) => x.rank - y.rank);
        b.failures = 0;
        const at = this.now;
        const ownIdx = b.userId > 0 ? rows.findIndex((r) => r.userId === b.userId) : -1;
        if (kind === 'top') {
          b.top = rows;
          b.topAt = at;
          if (ownIdx >= 0) {
            b.ownRank = rows[ownIdx]!.rank;
            b.win = [];
            b.scanStart = 0;
          } else if (b.ownRank !== undefined && b.ownRank <= BOARD_PAGE) {
            // We were in the top 100 and are not any more: look again.
            b.ownRank = undefined;
          }
          return;
        }
        if (ownIdx >= 0) {
          b.ownRank = rows[ownIdx]!.rank;
          b.win = rows;
          // Found near a page edge: centre the window on the next turn.
          b.winAt = ownIdx < 6 || ownIdx > rows.length - 7 ? 0 : at;
          b.scanStart = 0;
          return;
        }
        if (kind === 'window') {
          // Moved more than half a page (or off the board): search again.
          b.ownRank = undefined;
          b.win = [];
          b.scanStart = BOARD_PAGE;
          return;
        }
        // Search page without us.
        if (rows.length < BOARD_PAGE) {
          b.notOnBoardUntil = at + BOARD_NOT_FOUND_RETRY_MS;
          b.scanStart = 0;
        } else {
          b.scanStart = start + BOARD_PAGE;
        }
      },
      () => {
        b.inflight = false;
        b.failures++;
        b.nextAt = this.now + backoff(b.failures, 30 * SEC, 5 * MIN);
      },
    );
  }

  private fetchBoardTotal(b: BoardState, now: number): void {
    b.inflight = true;
    b.nextAt = now + BOARD_MIN_GAP_MS;
    b.totalAt = now;
    this.request(
      `${HOST}/leaderboard/?track=${b.layoutId}&car_class=class-${b.classId}&json=1`,
      (body) => {
        b.inflight = false;
        const t = parseBoardTotal(body);
        if (t !== undefined) b.total = t;
        b.failures = 0;
      },
      () => {
        b.inflight = false;
        b.failures++;
        b.nextAt = this.now + backoff(b.failures, 30 * SEC, 5 * MIN);
      },
    );
  }

  private boardOutput(layoutId: number, classId: number, userId: number, sessionBestMs: number | undefined): R3eQualiBoard | undefined {
    const b = this.board;
    if (!b || b.key !== `${layoutId}:${classId}` || !b.topAt) return undefined;
    const byRank = new Map<number, BoardRow>();
    for (const r of b.top) byRank.set(r.rank, r);
    for (const r of b.win) if (!byRank.has(r.rank)) byRank.set(r.rank, r);
    const split = this.servers.splitKey === `${layoutId}:${userId}` && this.now - this.servers.at < SPLIT_TTL_MS
      ? this.servers.split : undefined;
    const all = [...byRank.values()].sort((x, y) => x.rank - y.rank).map((r) => {
      const row: BoardRow = { ...r };
      if (userId > 0 && r.userId === userId) row.isOwn = true;
      if (split && r.userId > 0 && split.has(r.userId)) row.inSplit = true;
      return row;
    });
    const maxRank = all.length ? all[all.length - 1]!.rank : 0;
    const qb: R3eQualiBoard = {
      fetchedAt: Math.max(b.topAt, b.winAt),
      total: Math.max(b.total ?? 0, maxRank),
      rows: windowRows(all, userId),
    };
    if (typeof sessionBestMs === 'number' && sessionBestMs > 0) {
      qb.sessionBestMs = sessionBestMs;
      const pr = projectRank(all, sessionBestMs, userId);
      if (pr !== undefined) qb.projectedRank = pr;
    }
    return qb;
  }

  /* ---------------------------------------------------------------- */
  /*  Servers (our split)                                               */
  /* ---------------------------------------------------------------- */

  private scheduleServers(layoutId: number, userId: number, now: number): void {
    const sv = this.servers;
    if (sv.inflight || now < sv.nextAt || !this.canRequest(now)) return;
    sv.inflight = true;
    sv.nextAt = now + SERVERS_EVERY_MS;
    const key = `${layoutId}:${userId}`;
    this.request(
      `${HOST}/multiplayer-rating/servers/`,
      (body) => {
        sv.inflight = false;
        sv.failures = 0;
        const split = findSplit(parseServers(body), layoutId, userId);
        sv.splitKey = key;
        sv.at = this.now;
        if (split) sv.split = new Set(split.players);
        else delete sv.split;
      },
      () => {
        sv.inflight = false;
        sv.failures++;
        sv.nextAt = this.now + Math.max(SERVERS_EVERY_MS, backoff(sv.failures, 30 * SEC, 10 * MIN));
      },
    );
  }

  /* ---------------------------------------------------------------- */
  /*  Corners: learn from published results                           */
  /* ---------------------------------------------------------------- */

  /**
   * Arms a corner search when a ranked session starts on a layout with no
   * known corner count (a past race there may already answer it), and re-arms
   * it with retries when a ranked race ends (that race's result will).
   */
  private trackRankedRace(inRanked: boolean, inRankedRace: boolean, layoutId: number, sessionKey: string, userId: number, now: number): void {
    if (inRanked && layoutId > 0 && userId > 0 && this.cornersFor(layoutId) === undefined && !this.learnJobs.has(layoutId)) {
      this.learnJobs.set(layoutId, { nextAt: now, attempt: LEARN_RETRY_MS.length, tried: new Set(), inflight: false });
    }
    const prev = this.rankedRace;
    if (inRankedRace) {
      this.rankedRace = { layoutId, sessionKey };
      if (prev && prev.sessionKey === sessionKey) return;
    } else {
      this.rankedRace = null;
    }
    if (prev && (!inRankedRace || prev.sessionKey !== sessionKey) && this.cornersFor(prev.layoutId) === undefined) {
      const job = this.learnJobs.get(prev.layoutId) ?? { nextAt: 0, attempt: 0, tried: new Set<string>(), inflight: false };
      job.attempt = 0;
      job.nextAt = now + LEARN_RETRY_MS[0]!;
      this.learnJobs.set(prev.layoutId, job);
    }
  }

  private runLearnJobs(userId: number, now: number): void {
    if (!(userId > 0) || !this.learnJobs.size) return;
    for (const [layoutId, job] of this.learnJobs) {
      if (this.cornersFor(layoutId) !== undefined) {
        this.learnJobs.delete(layoutId);
        continue;
      }
      if (job.inflight || now < job.nextAt || !this.canRequest(now)) continue;
      if (now - this.careerAt < CAREER_MIN_GAP_MS) continue;
      this.careerAt = now;
      job.inflight = true;
      this.request(
        `${HOST}/users/${userId}/career?json`,
        (body) => {
          const race = parseCareer(body).find((r) => r.layoutId === layoutId && !job.tried.has(r.hash));
          if (!race) {
            job.inflight = false;
            this.retryLearn(job);
            return;
          }
          job.tried.add(race.hash);
          this.request(
            `${HOST}/multiplayer/results/${encodeURIComponent(race.hash)}`,
            (rb) => {
              job.inflight = false;
              const res = parseRaceResult(rb);
              const c = res && res.layoutId === layoutId ? solveCorners(res.starters) : undefined;
              if (c !== undefined) this.learnCorners(layoutId, c, race.hash);
              else job.nextAt = this.now + CAREER_MIN_GAP_MS; // try the next race on this layout
            },
            () => {
              job.inflight = false;
              job.tried.delete(race.hash);
              this.retryLearn(job);
            },
          );
        },
        () => {
          job.inflight = false;
          this.retryLearn(job);
        },
      );
      return; // one job per poll
    }
  }

  private retryLearn(job: LearnJob): void {
    job.attempt++;
    const wait = LEARN_RETRY_MS[job.attempt];
    job.nextAt = wait === undefined ? Infinity : this.now + wait;
  }

  private learnCorners(layoutId: number, corners: number, hash: string): void {
    if (KNOWN_CORNERS[layoutId] !== undefined) return;
    this.learned.set(layoutId, corners);
    this.learnJobs.delete(layoutId);
    this.say(`layout ${layoutId}: ${corners} corners (from race ${hash})`);
    this.saveCorners();
  }

  private loadCorners(): void {
    if (!this.cornersFile) return;
    try {
      const j = JSON.parse(fs.readFileSync(this.cornersFile, 'utf8')) as unknown;
      const map = j && typeof j === 'object' ? (j as Record<string, unknown>)['corners'] : undefined;
      if (!map || typeof map !== 'object') return;
      for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
        const id = Number(k);
        if (Number.isSafeInteger(id) && id > 0 && typeof v === 'number' && v > 0 && v < 200) this.learned.set(id, v);
      }
    } catch {
      /* no file yet, or unreadable: start from the shipped table */
    }
  }

  private saveCorners(): void {
    const file = this.cornersFile;
    if (!file) return;
    const body = JSON.stringify({ version: 1, corners: Object.fromEntries(this.learned) }, null, 2);
    fs.promises
      .mkdir(path.dirname(file), { recursive: true })
      .then(() => fs.promises.writeFile(file, body, 'utf8'))
      .catch((e: unknown) => this.say(`could not save corners: ${(e as Error)?.message ?? e}`));
  }
}
