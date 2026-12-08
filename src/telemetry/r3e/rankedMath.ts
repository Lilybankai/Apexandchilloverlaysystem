/**
 * @file src/telemetry/r3e/rankedMath.ts
 * @module telemetry/r3e/rankedMath
 *
 * The pure half of RaceRoom ranked support (`ranked.ts` owns the network and
 * the caches): the rating and reputation projections, the corner back-solve,
 * and the parsers for every game.raceroom.com document the ranked module reads.
 * Nothing in here touches the network, the clock or the disk, and nothing in
 * here throws — every parser answers `undefined`/`[]` for a shape it does not
 * recognise, because the input is a third-party website that can change under
 * us at any time.
 *
 * ## Rating (fitted, verified against 6 real results files, 131 starters)
 * RaceRoom's ranked rating is Elo applied SEQUENTIALLY down the finishing
 * order: the winner is scored first, against everyone's pre-race rating; the
 * second against the winner's NEW rating and everyone else's old one; and so
 * on. For driver i (finish order, starters only):
 *
 *   ΔR_i = K_i · Σ_{j≠i} (S_ij − 1 / (1 + 10^((R_j − R_i)/400)))
 *
 * with R_j already updated for every j ahead of i, S = 1 / 0.5 / 0 by OVERALL
 * finishing order (ahead / tie / behind), summed (not averaged), and
 *
 *   K_i = 1.6 · (26 / N)^0.185 · (R_i < 1900 ? 2 : 1) · (races_i < 21 ? 2 : 1)
 *
 * N = number of starters. The plain (simultaneous) sum the first fit used
 * leaves ±1 errors through the midfield; the sequential form reproduces every
 * starter to within 0.25 (RMS 0.05). The grid-size factor is fitted on three
 * grid sizes (11, 16, 26 starters) — the wiki's "the bigger the grid, the
 * bigger the gains" is the Σ; the factor shrinks K a little as N grows.
 *
 * ## Reputation (exact)
 *   ΔRep = m · 0.1 · (100 − min(99, (incPts / completedLaps) / corners · 100) − repBefore)
 * m = 2 in a driver's first 21 ranked races, else 1. `corners` is a per-layout
 * constant RaceRoom does not publish: a small table ships here and the rest are
 * back-solved from real results ({@link solveCorners}).
 */

/* ------------------------------------------------------------------ */
/*  Constants                                                          */
/* ------------------------------------------------------------------ */

/** A user the rating service has never seen (first ranked race). */
export const DEFAULT_RATING = 1500;
export const DEFAULT_REPUTATION = 70;

/** Base K at a 26-car grid. */
export const ELO_BASE_K = 1.6;
/** Grid-size exponent: K ∝ (26 / N)^GRID_EXP. */
export const ELO_GRID_EXP = 0.185;
/** Below this rating K doubles. */
export const ELO_LOW_RATING = 1900;
/** A driver with fewer completed ranked races than this is "new": K and m double. */
export const NEW_DRIVER_RACES = 21;

/**
 * Corners per layout id, back-solved from real ranked results (see
 * docs/r3e-plan.md §2). `ranked.ts` adds learned layouts on top of this.
 */
export const KNOWN_CORNERS: Readonly<Record<number, number>> = Object.freeze({
  1850: 17, // Imola Grand Prix
  12389: 7, // Brands Hatch National
  12506: 12,
  6010: 12, // Mantorp Park Long
});

/** `r3e_finish_status` values that rank a car at the back (DNF, DQ). */
const FINISH_AT_BACK = new Set([2, 5]);
/** `r3e_finish_status` values that are not starters at all (DNQ, DNS). */
const NOT_STARTED = new Set([3, 4]);

/* ------------------------------------------------------------------ */
/*  Rating projection                                                  */
/* ------------------------------------------------------------------ */

export interface EloEntrant {
  userId: number;
  /** Rating before the race. */
  rating: number;
  /** Ranked races completed before this one (drives the new-driver factor). */
  races: number;
  /** 0-based finishing order; equal values are a tie (S = 0.5). */
  order: number;
}

/** K for one driver in a field of `n` starters. */
export function eloK(rating: number, races: number, n: number): number {
  const grid = n > 1 ? Math.pow(26 / n, ELO_GRID_EXP) : 1;
  return ELO_BASE_K * grid * (rating < ELO_LOW_RATING ? 2 : 1) * (races < NEW_DRIVER_RACES ? 2 : 1);
}

/** Elo win expectation of a rating `a` against `b`. */
function expect(a: number, b: number): number {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

/**
 * Projected rating change for every entrant, in input order. Entrants are
 * scored down the finishing order, each against the already-updated ratings of
 * the drivers ahead (see the file header). Unrounded.
 */
export function projectRatingDeltas(entrants: readonly EloEntrant[]): number[] {
  const n = entrants.length;
  const out = new Array<number>(n).fill(0);
  if (n < 2) return out;
  const idx = entrants.map((_, i) => i).sort((a, b) => entrants[a]!.order - entrants[b]!.order);
  const cur = entrants.map((e) => e.rating);
  for (const i of idx) {
    const me = entrants[i]!;
    let sum = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const other = entrants[j]!;
      const s = me.order < other.order ? 1 : me.order > other.order ? 0 : 0.5;
      sum += s - expect(cur[i]!, cur[j]!);
    }
    const d = eloK(me.rating, me.races, n) * sum;
    out[i] = d;
    cur[i] = me.rating + d;
  }
  return out;
}

/** A car in the live race, as the projection needs it. */
export interface RaceCar {
  userId: number;
  /** Overall place, 1-based. */
  place: number;
  finishStatus: number;
}

/**
 * The finishing order a live race would be scored in: non-starters (DNQ/DNS)
 * dropped, DNF/DQ moved to the back (in their own place order), everyone else
 * by place. Answers the 0-based `order` per kept car.
 */
export function liveFinishOrder(cars: readonly RaceCar[]): Array<{ car: RaceCar; order: number }> {
  const kept = cars.filter((c) => !NOT_STARTED.has(c.finishStatus));
  const sorted = kept.slice().sort((a, b) => {
    const ba = FINISH_AT_BACK.has(a.finishStatus) ? 1 : 0;
    const bb = FINISH_AT_BACK.has(b.finishStatus) ? 1 : 0;
    if (ba !== bb) return ba - bb;
    const pa = a.place > 0 ? a.place : 1e6;
    const pb = b.place > 0 ? b.place : 1e6;
    return pa - pb;
  });
  return sorted.map((car, order) => ({ car, order }));
}

/** One decimal, the way the overlay shows it (−0 folded to 0). */
export function round1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}

/* ------------------------------------------------------------------ */
/*  Reputation                                                         */
/* ------------------------------------------------------------------ */

/**
 * Projected reputation change, or `undefined` when it cannot be known
 * (corners unknown / not positive). With no completed lap, incidents take the
 * min(99) cap (the maximum loss); with no incidents the clean formula applies
 * whatever the lap count.
 */
export function projectReputationDelta(
  repBefore: number,
  races: number,
  incidentPoints: number,
  completedLaps: number,
  corners: number | undefined,
): number | undefined {
  if (!(typeof corners === 'number' && corners > 0)) return undefined;
  if (!Number.isFinite(repBefore)) return undefined;
  const inc = Number.isFinite(incidentPoints) && incidentPoints > 0 ? incidentPoints : 0;
  const m = races < NEW_DRIVER_RACES ? 2 : 1;
  let pct: number;
  if (inc === 0) pct = 0;
  else if (!(completedLaps >= 1)) pct = 99;
  else pct = Math.min(99, ((inc / completedLaps) / corners) * 100);
  return m * 0.1 * (100 - pct - repBefore);
}

/** One starter of a published result, as the corner solver needs it. */
export interface RepObservation {
  incidentPoints: number;
  /** COMPLETED laps. */
  laps: number;
  repBefore: number;
  repChange: number;
  /**
   * Left the server mid-race (a "Disconnect" incident). Such a driver gains
   * no reputation — the formula's result is clamped at 0 (two real cases,
   * +0.05 and +2.36 → 0; a negative one, −15.288, kept) — so a zero change
   * says nothing about the corner count.
   */
  disconnected?: boolean;
}

/**
 * Back-solve a layout's corner count from one race's published results. Each
 * driver with incidents and laps gives one candidate per m ∈ {1, 2}:
 *   c = (inc/laps)·100 / (100 − repBefore − repChange/(0.1·m))
 * The wrong m scatters; the right one lands on the same constant for everyone.
 * The densest cluster (≥ 3 drivers, or ≥ 2 when fewer than 4 are usable) wins;
 * its median is rounded when within 0.05 of an integer. `undefined` when the
 * race carries no consistent answer.
 */
export function solveCorners(obs: readonly RepObservation[]): number | undefined {
  const cands: Array<{ v: number; who: number }> = [];
  let usable = 0;
  obs.forEach((o, who) => {
    if (!(o.incidentPoints > 0 && o.laps > 0)) return;
    if (![o.repBefore, o.repChange].every(Number.isFinite)) return;
    if (o.disconnected && o.repChange >= 0) return;
    usable++;
    for (const m of [1, 2]) {
      const pct = 100 - o.repBefore - o.repChange / (0.1 * m);
      // At the cap (99) or at/below 0 the equation has no unique answer.
      if (!(pct > 0.2 && pct < 98.8)) continue;
      const c = ((o.incidentPoints / o.laps) * 100) / pct;
      if (c > 0.5 && c < 200) cands.push({ v: c, who });
    }
  });
  if (!cands.length) return undefined;
  const need = usable < 4 ? 2 : 3;
  let best: { members: number[]; drivers: number } | null = null;
  for (const a of cands) {
    const tol = Math.max(0.15, a.v * 0.01);
    const members: number[] = [];
    const drivers = new Set<number>();
    for (const b of cands) {
      if (Math.abs(b.v - a.v) <= tol) {
        members.push(b.v);
        drivers.add(b.who);
      }
    }
    if (!best || drivers.size > best.drivers) best = { members, drivers: drivers.size };
  }
  if (!best || best.drivers < need) return undefined;
  const sorted = best.members.slice().sort((x, y) => x - y);
  const med = sorted[Math.floor(sorted.length / 2)]!;
  const r = Math.round(med);
  return Math.abs(med - r) <= 0.05 ? r : Math.round(med * 100) / 100;
}

/* ------------------------------------------------------------------ */
/*  Parsers: ratings, servers, career, results                         */
/* ------------------------------------------------------------------ */

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export interface UserRating {
  rating: number;
  reputation: number;
  races: number;
}

/**
 * `multiplayer-rating/user/<id>.json` → rating, or `undefined` when the body is
 * not a rating record for `userId` (an error page, another user's record).
 */
export function parseUserRating(body: unknown, userId: number): UserRating | undefined {
  if (!isObj(body)) return undefined;
  const id = num(body['UserId']);
  if (id !== undefined && id !== userId) return undefined;
  const rating = num(body['Rating']);
  const reputation = num(body['Reputation']);
  if (rating === undefined || reputation === undefined) return undefined;
  const races = num(body['RacesCompleted']);
  return { rating, reputation, races: races !== undefined && races >= 0 ? races : 0 };
}

/** The rating record of a user the service has no entry for. */
export function defaultRating(): UserRating {
  return { rating: DEFAULT_RATING, reputation: DEFAULT_REPUTATION, races: 0 };
}

export interface RankedServer {
  name: string;
  layoutIds: number[];
  players: number[];
  ranked: boolean;
}

/** `multiplayer-rating/servers/` → server list (`[]` on anything unexpected). */
export function parseServers(body: unknown): RankedServer[] {
  const list = isObj(body) && Array.isArray(body['result']) ? (body['result'] as unknown[]) : [];
  const out: RankedServer[] = [];
  for (const item of list) {
    const srv = isObj(item) && isObj(item['Server']) ? (item['Server'] as Record<string, unknown>) : null;
    if (!srv) continue;
    const settings = isObj(srv['Settings']) ? (srv['Settings'] as Record<string, unknown>) : {};
    const layouts = Array.isArray(settings['TrackLayoutId']) ? (settings['TrackLayoutId'] as unknown[]) : [];
    const players = Array.isArray(srv['Players']) ? (srv['Players'] as unknown[]) : [];
    out.push({
      name: typeof settings['ServerName'] === 'string' ? (settings['ServerName'] as string) : '',
      layoutIds: layouts.map(num).filter((v): v is number => v !== undefined),
      players: players.map(num).filter((v): v is number => v !== undefined),
      ranked: settings['IsRanked'] === true,
    });
  }
  return out;
}

/** The ranked server on `layoutId` that lists `userId` among its players. */
export function findSplit(servers: readonly RankedServer[], layoutId: number, userId: number): RankedServer | undefined {
  return servers.find((s) => s.ranked && s.layoutIds.includes(layoutId) && s.players.includes(userId));
}

export interface CareerRace {
  hash: string;
  layoutId: number;
  finishTime: number;
}

/** `users/<id>/career?json` → the ranked races listed, newest first. */
export function parseCareer(body: unknown): CareerRace[] {
  const c = isObj(body) && isObj(body['context']) && isObj((body['context'] as Record<string, unknown>)['c'])
    ? ((body['context'] as Record<string, unknown>)['c'] as Record<string, unknown>)
    : null;
  const rl = c && isObj(c['raceList']) ? (c['raceList'] as Record<string, unknown>) : null;
  const res = rl && isObj(rl['GetUserMpRatingProgressResult']) ? (rl['GetUserMpRatingProgressResult'] as Record<string, unknown>) : null;
  const entries = res && Array.isArray(res['Entries']) ? (res['Entries'] as unknown[]) : [];
  const out: CareerRace[] = [];
  for (const e of entries) {
    if (!isObj(e) || typeof e['RaceHash'] !== 'string' || !e['RaceHash']) continue;
    const lay = isObj(e['TrackLayoutId']) ? num((e['TrackLayoutId'] as Record<string, unknown>)['Id']) : num(e['TrackLayoutId']);
    if (lay === undefined) continue;
    out.push({ hash: e['RaceHash'] as string, layoutId: lay, finishTime: num(e['RaceFinishTime']) ?? 0 });
  }
  return out.sort((a, b) => b.finishTime - a.finishTime);
}

export interface ParsedResult {
  layoutId: number;
  starters: Array<RepObservation & {
    userId: number;
    finishPosition: number;
    ratingBefore: number;
    ratingChange: number;
  }>;
}

/** `multiplayer/results/<hash>` → layout + every starter's numbers. */
export function parseRaceResult(body: unknown): ParsedResult | undefined {
  let r: unknown = body;
  if (isObj(r) && isObj(r['GetMpRaceResultResult'])) r = r['GetMpRaceResultResult'];
  if (!isObj(r)) return undefined;
  const lay = isObj(r['TrackLayoutId']) ? num((r['TrackLayoutId'] as Record<string, unknown>)['Id']) : num(r['TrackLayoutId']);
  const rows = Array.isArray(r['RaceResult']) ? (r['RaceResult'] as unknown[]) : null;
  if (lay === undefined || !rows) return undefined;
  const starters: ParsedResult['starters'] = [];
  for (const d of rows) {
    if (!isObj(d) || d['Starter'] !== true) continue;
    const incidents = Array.isArray(d['Incidents']) ? (d['Incidents'] as unknown[]) : [];
    let inc = 0;
    let disconnected = false;
    for (const i of incidents) {
      if (!isObj(i)) continue;
      inc += num(i['Points']) ?? 0;
      if (i['Type'] === 'Disconnect') disconnected = true;
    }
    // COMPLETED laps: a lap still running at a retirement is listed with
    // Time −1000 and does not count (verified: a 1-"lap" retiree took the
    // min(99) cap, i.e. zero completed laps).
    const laps = Array.isArray(d['Laps']) ? (d['Laps'] as unknown[]) : [];
    const times = laps.map((l) => (isObj(l) ? num(l['Time']) : undefined));
    const completed = times.every((t) => t !== undefined) ? times.filter((t) => (t as number) > 0).length : laps.length;
    starters.push({
      disconnected,
      userId: num(d['UserId']) ?? 0,
      finishPosition: num(d['FinishPosition']) ?? 0,
      ratingBefore: num(d['RatingBefore']) ?? NaN,
      ratingChange: num(d['RatingChange']) ?? NaN,
      repBefore: num(d['ReputationBefore']) ?? NaN,
      repChange: num(d['ReputationChange']) ?? NaN,
      incidentPoints: inc,
      laps: completed,
    });
  }
  return { layoutId: lay, starters };
}

/* ------------------------------------------------------------------ */
/*  Leaderboard                                                        */
/* ------------------------------------------------------------------ */

/**
 * The first lap time in a board string, in ms: "1m 54.282s, +04.268s" →
 * 114282; "54.282s" → 54282; "1:54.282" → 114282. `undefined` when none.
 */
export function parseLaptimeMs(s: unknown): number | undefined {
  if (typeof s !== 'string') return undefined;
  const first = s.split(',')[0]!.trim();
  let m = /^(?:(\d+)\s*h\s*)?(?:(\d+)\s*m\s*)?(\d+(?:\.\d+)?)\s*s$/i.exec(first);
  if (m && (m[1] || m[2] || m[3])) {
    const ms = (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3])) * 1000;
    return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : undefined;
  }
  m = /^(?:(\d+):)?(\d{1,3}):(\d{2}(?:\.\d+)?)$/.exec(first);
  if (m) {
    const parts = m.slice(1).filter((x) => x !== undefined).map(Number);
    let sec = 0;
    for (const p of parts) sec = sec * 60 + p;
    return sec > 0 ? Math.round(sec * 1000) : undefined;
  }
  return undefined;
}

/** ".../user_avatar/9182804" → 9182804; -1 when not parseable. */
export function parseAvatarUserId(url: unknown): number {
  if (typeof url !== 'string') return -1;
  const m = /\/user_avatar\/(\d+)(?:[/?#]|$)/.exec(url);
  if (!m) return -1;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n > 0 ? n : -1;
}

/** One board row (the contract's R3eQualiRow plus the split flag). */
export interface BoardRow {
  rank: number;
  name: string;
  userId: number;
  lapMs: number;
  car: string;
  country?: string;
  division?: string;
  isOwn?: boolean;
  setAt?: number;
  /** In the ranked server ("split") the player has joined — see ranked.ts. */
  inSplit?: boolean;
}

/** `leaderboard/listing/0?…&json=1` → rows (`[]` on anything unexpected). */
export function parseBoardPage(body: unknown): BoardRow[] {
  const c = isObj(body) && isObj(body['context']) ? (body['context'] as Record<string, unknown>)['c'] : undefined;
  const results = isObj(c) && Array.isArray(c['results']) ? (c['results'] as unknown[]) : [];
  const out: BoardRow[] = [];
  for (const r of results) {
    if (!isObj(r)) continue;
    const rank = num(r['global_index']);
    const lapMs = parseLaptimeMs(r['laptime']);
    if (rank === undefined || rank < 1 || lapMs === undefined) continue;
    const drv = isObj(r['driver']) ? (r['driver'] as Record<string, unknown>) : {};
    const cc = isObj(r['car_class']) ? (r['car_class'] as Record<string, unknown>) : {};
    const car = isObj(cc['car']) && typeof (cc['car'] as Record<string, unknown>)['name'] === 'string'
      ? ((cc['car'] as Record<string, unknown>)['name'] as string) : '';
    const div = typeof r['rank'] === 'string' ? (r['rank'] as string) : typeof drv['rank'] === 'string' ? (drv['rank'] as string) : '';
    const country = isObj(r['country']) && typeof (r['country'] as Record<string, unknown>)['code'] === 'string'
      ? ((r['country'] as Record<string, unknown>)['code'] as string).toUpperCase() : undefined;
    const row: BoardRow = {
      rank,
      name: typeof drv['name'] === 'string' ? (drv['name'] as string).trim() : '',
      userId: parseAvatarUserId(drv['avatar']),
      lapMs,
      car,
    };
    if (country) row.country = country;
    if (/^[A-Z]$/i.test(div.trim())) row.division = div.trim().toUpperCase();
    if (typeof r['date_time'] === 'string') {
      const iso = r['date_time'] as string;
      const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + 'Z');
      if (Number.isFinite(t)) row.setAt = t;
    }
    out.push(row);
  }
  return out;
}

/** `leaderboard/?…&json=1` → `leaderboard.total`. */
export function parseBoardTotal(body: unknown): number | undefined {
  const c = isObj(body) && isObj(body['context']) ? (body['context'] as Record<string, unknown>)['c'] : undefined;
  const lb = isObj(c) && isObj(c['leaderboard']) ? (c['leaderboard'] as Record<string, unknown>) : undefined;
  const t = lb ? num(lb['total']) ?? num(lb['total_entries']) : undefined;
  return t !== undefined && t >= 0 ? t : undefined;
}

/**
 * Where a lap of `lapMs` would rank on the board: 1 + the number of OTHER
 * drivers strictly faster. `rows` must be sorted by rank and may be
 * non-contiguous (the top block and the block around the player); a lap that
 * falls in a gap between two fetched rows is placed by linear interpolation on
 * lap time between them. `ownUserId`'s old row is left out of the count — a
 * driver who beats their board time replaces it rather than pushing
 * themselves down.
 */
export function projectRank(rows: readonly BoardRow[], lapMs: number, ownUserId: number): number | undefined {
  if (!(lapMs > 0)) return undefined;
  const others = rows.filter((r) => !(ownUserId > 0 && r.userId === ownUserId));
  if (!others.length) return 1;
  const own = rows.find((r) => ownUserId > 0 && r.userId === ownUserId);
  // Binary search: first row whose lap is NOT faster than ours.
  let lo = 0;
  let hi = others.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (others[mid]!.lapMs < lapMs) lo = mid + 1;
    else hi = mid;
  }
  // Ranks on the board count our own row; take it back out above it.
  const adj = (rank: number): number => (own && own.rank < rank ? rank - 1 : rank);
  if (lo === 0) {
    const first = others[0]!;
    return first.rank <= 1 ? 1 : adj(first.rank);
  }
  const prev = others[lo - 1]!;
  if (lo === others.length) return adj(prev.rank) + 1;
  const next = others[lo]!;
  if (next.rank <= prev.rank + 1 + (own && own.rank > prev.rank && own.rank < next.rank ? 1 : 0)) {
    return adj(prev.rank) + 1;
  }
  // A gap between the fetched blocks: interpolate on lap time.
  const span = next.lapMs - prev.lapMs;
  const f = span > 0 ? (lapMs - prev.lapMs) / span : 0;
  const est = prev.rank + 1 + Math.floor(f * (next.rank - prev.rank - 1));
  return adj(Math.min(next.rank, Math.max(prev.rank + 1, est)));
}

/**
 * The rows the overlay draws: the top `top` and `around` either side of the
 * player's row (when the player is on the board). Sorted by rank, de-duplicated.
 */
export function windowRows(rows: readonly BoardRow[], ownUserId: number, top = 10, around = 5): BoardRow[] {
  const own = ownUserId > 0 ? rows.find((r) => r.userId === ownUserId) : undefined;
  const keep = rows.filter((r) => r.rank <= top || (own !== undefined && Math.abs(r.rank - own.rank) <= around));
  const seen = new Set<number>();
  const out: BoardRow[] = [];
  for (const r of keep.slice().sort((a, b) => a.rank - b.rank)) {
    if (seen.has(r.rank)) continue;
    seen.add(r.rank);
    out.push(r);
  }
  return out;
}
