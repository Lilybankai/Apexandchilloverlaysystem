/**
 * @file src/telemetry/iracing/irStats.ts
 * @module telemetry/iracing/irStats
 *
 * The **Stats** tab (iRacing): the driver's iRating, safety rating and licence
 * over time, and every race with what it did to them. Local only — no iRacing
 * Data API call (no new OAuth clients since 2026-03; terms ban commercial use
 * without consent). Everything comes from the session-info YAML this PC saw.
 *
 * ## What the sim tells us, and when
 * `DriverInfo.Drivers[]` carries each member's `IRating`, `LicString`,
 * `LicLevel` and `LicSubLevel` (SR ×100) **as they were when the session was
 * joined**, for the session's `WeekendInfo.Category` (iRating and licence are
 * per category: Sports Car, Formula, Oval, Dirt Road, Dirt Oval). iRacing does
 * not rewrite them when a race goes official, so the race's own YAML only ever
 * says what we went IN with. The new values first appear the next time this PC
 * joins any session (a practice is enough) in the same category.
 *
 * So two local records are joined at read time:
 *   1. The race's results copy (raceResults.ts): finish, incidents, the field,
 *      and our ratings going in (`ours`), plus the overlay's own projected
 *      iRating change at the flag (`ours.iRatingDeltaEst`).
 *   2. The ratings log here ({@link IrRatingLog}): one line per session joined
 *      (per category) whenever our published ratings are seen, in
 *      `~/.apex-overlay/iracing/ratings.ndjson`.
 * A race's change is **confirmed** = the first rating seen in a later session
 * of the same category minus the rating it started with. Until then its
 * iRating change is the projection (marked as an estimate) and its SR change is
 * unknown — iRacing's SR formula is unpublished, so it is never guessed.
 *
 * Pure apart from {@link loadIrStats} and the log's writer. Never throws.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ourDriverRow, type IrSessionInfo } from './sessionInfo';
import { irRaceResultsDir, type IrRaceCar, type IrRaceSnapshot } from './raceResults';

/* -------------------------------------------------------------------------- */
/*  The ratings log                                                           */
/* -------------------------------------------------------------------------- */

/** One sighting of our published ratings. Short keys: one line per session joined. */
export interface IrRatingObs {
  /** Wall ms. */
  at: number;
  /** `SubSessionID` (0 offline). */
  sub: number;
  /** `WeekendInfo.Category`. */
  cat: string;
  ir: number;
  lic: string;
  /** `LicLevel`, `LicSubLevel` (SR ×100); null when unpublished. */
  ll: number | null;
  sl: number | null;
}

/** `~/.apex-overlay/iracing`. */
export function irStatsDir(): string {
  return path.join(os.homedir(), '.apex-overlay', 'iracing');
}
export const RATINGS_FILE = 'ratings.ndjson';

/** The sighting this session info makes, or null. Pure; exported for the test. */
export function ratingObsOf(info: IrSessionInfo, nowMs: number): IrRatingObs | null {
  if (!info.category) return null;
  // A saved replay publishes the ratings of the day it was recorded.
  if (info.simMode && info.simMode.toLowerCase() === 'replay') return null;
  const me = ourDriverRow(info);
  if (!me || !(me.iRating > 0)) return null;
  return {
    at: nowMs,
    sub: info.subSessionId,
    cat: info.category,
    ir: me.iRating,
    lic: me.licString,
    ll: me.licLevel ?? null,
    sl: me.licSubLevel ?? null,
  };
}

/** The filesystem calls the log makes, injectable for the test. */
export interface RatingLogFs {
  mkdir(dir: string, opts: { recursive: true }): Promise<unknown>;
  appendFile(file: string, text: string): Promise<void>;
}

/**
 * Appends a line when a new session (or a new value) is seen. One per
 * provider; `dir` null records nothing (tests, capture replays). Cheap: does
 * nothing unless the parsed session info object changed.
 */
export class IrRatingLog {
  private lastInfo: IrSessionInfo | null = null;
  private lastKey = '';
  private madeDir = false;
  private chain: Promise<void> = Promise.resolve();
  private warned = false;
  /** Lines written, for the test. */
  public writes = 0;

  public constructor(
    private readonly dir: string | null,
    private readonly io: RatingLogFs = fs.promises as unknown as RatingLogFs,
  ) {}

  public update(info: IrSessionInfo, replay: boolean, nowMs: number): void {
    if (!this.dir || replay || info === this.lastInfo) return;
    this.lastInfo = info;
    const obs = ratingObsOf(info, nowMs);
    if (!obs) return;
    const key = `${obs.sub}|${obs.cat}|${obs.ir}|${obs.lic}|${obs.sl}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    const dir = this.dir;
    this.chain = this.chain.then(async () => {
      try {
        if (!this.madeDir) {
          await this.io.mkdir(dir, { recursive: true });
          this.madeDir = true;
        }
        await this.io.appendFile(path.join(dir, RATINGS_FILE), `${JSON.stringify(obs)}\n`);
        this.writes++;
      } catch (err) {
        if (!this.warned) console.error('[irstats] ratings log write failed:', (err as Error).message);
        this.warned = true;
        this.lastKey = ''; // try again on the next session info
      }
    });
  }

  /** Resolves when every queued line is on disk (or failed). */
  public flush(): Promise<void> {
    return this.chain;
  }
}

/** Parse the log's text. Torn or foreign lines are skipped. Pure. */
export function parseRatingLog(text: string): IrRatingObs[] {
  const out: IrRatingObs[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line) as IrRatingObs;
      if (o && typeof o.at === 'number' && typeof o.cat === 'string' && typeof o.ir === 'number' && o.ir > 0) out.push(o);
    } catch {
      /* skipped */
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Pure helpers                                                              */
/* -------------------------------------------------------------------------- */

const BR1 = 1600 / Math.LN2;

/** iRacing's strength of field for a set of iRatings (rated drivers only), or null. */
export function strengthOfField(irs: readonly number[]): number | null {
  const rated = irs.filter((v) => v > 0);
  if (rated.length === 0) return null;
  const sum = rated.reduce((s, v) => s + Math.exp(-v / BR1), 0);
  return Math.round(BR1 * Math.log(rated.length / sum));
}

/** `"D 2.36"` → `{ letter: 'D', sr: 2.36 }`; the sub-level wins when published. */
export function licenceOf(lic: string, subLevel: number | null | undefined): { letter: string; sr: number | null } {
  const m = /^\s*([A-Za-z]+)\s*([\d.]+)?/.exec(lic || '');
  const letter = m ? (m[1] as string).toUpperCase() : '';
  const fromText = m && m[2] ? parseFloat(m[2]) : NaN;
  const sr =
    typeof subLevel === 'number' && Number.isFinite(subLevel) && subLevel >= 0
      ? Math.round(subLevel) / 100
      : Number.isFinite(fromText)
        ? fromText
        : null;
  return { letter, sr };
}

/** Licence letters, low to high, for promotion/demotion. */
const LETTERS = ['R', 'D', 'C', 'B', 'A', 'P', 'WC'];
const letterRank = (l: string) => {
  const i = LETTERS.indexOf(l);
  return i < 0 ? -1 : i;
};

const CATEGORY_LABELS: Record<string, string> = {
  SportsCar: 'Sports Car',
  FormulaCar: 'Formula',
  Road: 'Road',
  Oval: 'Oval',
  DirtRoad: 'Dirt Road',
  DirtOval: 'Dirt Oval',
};
export const categoryLabel = (c: string): string => CATEGORY_LABELS[c] ?? (c || 'Unknown');

/* -------------------------------------------------------------------------- */
/*  The stats                                                                 */
/* -------------------------------------------------------------------------- */

export interface IrStatsRace {
  id: string;
  /** Wall ms the race session started. */
  at: number;
  category: string;
  track: string;
  car: string;
  carClass: string;
  official: boolean;
  subSessionId: number;
  seriesId: number | null;
  /** Place in our class (overall in a single-class race); null when unclassified. */
  finish: number | null;
  /** Cars in our class. */
  fieldSize: number;
  multiclass: boolean;
  /** `Finished`, `Running` (left before the flag / app closed), or iRacing's word (`DQ`, `Disconnected`…). */
  status: string;
  checkered: boolean;
  laps: number;
  lapsLed: number;
  /** Ours: telemetry count, or the official classification's. */
  incidents: number | null;
  /** Incidents per corner driven (what iRacing's SR is built on); null when unknown. */
  incPerCorner: number | null;
  sof: number | null;
  irBefore: number;
  irAfter: number | null;
  /** Confirmed when `irAfter` is known; else the projection (`irConfirmed` false); null when neither. */
  irDelta: number | null;
  irConfirmed: boolean;
  licBefore: string;
  licAfter: string | null;
  srBefore: number | null;
  srAfter: number | null;
  /** Same licence class only; null when unknown or the class changed. */
  srDelta: number | null;
  /** `up` promoted, `down` demoted, null same/unknown. */
  licMove: 'up' | 'down' | null;
}

export interface IrTrendPoint {
  at: number;
  ir: number;
  sr: number | null;
  letter: string;
}

export interface IrStatsCategory {
  category: string;
  label: string;
  current: { ir: number; lic: string; letter: string; sr: number | null; at: number };
  races: number;
  wins: number;
  podiums: number;
  top5: number;
  avgFinish: number | null;
  avgIncidents: number | null;
  cleanRaces: number;
  /** Change across the recorded period: current iRating minus the first one recorded. */
  irChange: number;
  srChange: number | null;
  trend: IrTrendPoint[];
}

export interface IrStats {
  v: 1;
  /** Most recently driven first. */
  categories: IrStatsCategory[];
  /** Newest first. */
  races: IrStatsRace[];
}

/** A sighting's time window: anything this close after a race's last copy is still that race. */
const AFTER_GRACE_MS = 0;
/** Trend points kept per category. */
export const TREND_MAX = 80;

function ourCar(s: IrRaceSnapshot): IrRaceCar | undefined {
  return s.cars.find((c) => c.carIdx === s.ownCarIdx);
}

/** One race's row, given the sightings of its category (sorted by time). Pure. */
export function raceRowOf(s: IrRaceSnapshot, obs: readonly IrRatingObs[]): IrStatsRace | null {
  const ours = s.ours;
  const me = ourCar(s);
  if (!ours || !me) return null;
  const cat = s.category ?? '';
  // Only an official race moves iRating or SR: a hosted or unofficial one's
  // "after" would be some other race's change.
  const after = s.official
    ? obs.find(
        (o) => o.cat === cat && o.at > s.updatedAt + AFTER_GRACE_MS && !(s.subSessionId > 0 && o.sub === s.subSessionId),
      )
    : undefined;
  const classmates = s.cars.filter((c) =>
    me.classId !== undefined ? c.classId === me.classId : c.carClass === me.carClass,
  );
  const finish = s.multiclass ? me.classPosition : me.position;
  const incidents = me.incidents ?? s.ourIncidents;
  const corners = s.trackNumTurns && me.laps > 0 ? s.trackNumTurns * me.laps : 0;
  const lb = licenceOf(ours.licString, ours.licSubLevel);
  const la = after ? licenceOf(after.lic, after.sl) : null;
  const rated = s.official && !/^R/.test(lb.letter);
  let irDelta: number | null = null;
  let irConfirmed = false;
  if (after) {
    irDelta = after.ir - ours.iRating;
    irConfirmed = true;
  } else if (rated && typeof ours.iRatingDeltaEst === 'number') {
    irDelta = ours.iRatingDeltaEst;
  }
  const sameClass = la && la.letter === lb.letter;
  const moveRank = la ? letterRank(la.letter) - letterRank(lb.letter) : 0;
  return {
    id: s.id,
    at: s.sessionStartMs,
    category: cat,
    track: s.track,
    car: me.car,
    carClass: me.carClass,
    official: s.official,
    subSessionId: s.subSessionId,
    seriesId: s.seriesId ?? null,
    finish: finish !== null && finish > 0 ? finish : null,
    fieldSize: classmates.length,
    multiclass: s.multiclass,
    status: me.status || (s.checkered ? 'Finished' : 'Running'),
    checkered: s.checkered,
    laps: me.laps,
    lapsLed: me.lapsLed,
    incidents,
    incPerCorner: incidents !== null && corners > 0 ? Math.round((incidents / corners) * 1000) / 1000 : null,
    sof: strengthOfField(classmates.map((c) => c.iRating ?? 0)),
    irBefore: ours.iRating,
    irAfter: after ? after.ir : null,
    irDelta,
    irConfirmed,
    licBefore: ours.licString,
    licAfter: after ? after.lic : null,
    srBefore: lb.sr,
    srAfter: la ? la.sr : null,
    srDelta:
      sameClass && la && la.sr !== null && lb.sr !== null ? Math.round((la.sr - lb.sr) * 100) / 100 : null,
    licMove: !la || moveRank === 0 || letterRank(la.letter) < 0 || letterRank(lb.letter) < 0 ? null : moveRank > 0 ? 'up' : 'down',
  };
}

/** The whole page from the two records. Pure; exported for the test. */
export function buildIrStats(snaps: readonly IrRaceSnapshot[], obsIn: readonly IrRatingObs[]): IrStats {
  const obs = obsIn.slice().sort((a, b) => a.at - b.at);
  const races = snaps
    .map((s) => raceRowOf(s, obs))
    .filter((r): r is IrStatsRace => r !== null)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));

  // Every rating we know of, per category: the sightings plus each race's
  // ratings going in (copies from before the log existed still count).
  const timeline = new Map<string, IrTrendPoint[]>();
  const push = (cat: string, p: IrTrendPoint) => {
    if (!cat) return;
    const list = timeline.get(cat) ?? [];
    list.push(p);
    timeline.set(cat, list);
  };
  for (const o of obs) {
    const l = licenceOf(o.lic, o.sl);
    push(o.cat, { at: o.at, ir: o.ir, sr: l.sr, letter: l.letter });
  }
  for (const s of snaps) {
    if (!s.ours || !s.category) continue;
    const l = licenceOf(s.ours.licString, s.ours.licSubLevel);
    push(s.category, { at: s.sessionStartMs, ir: s.ours.iRating, sr: l.sr, letter: l.letter });
  }

  const categories: IrStatsCategory[] = [];
  for (const [cat, raw] of timeline) {
    raw.sort((a, b) => a.at - b.at);
    // Consecutive sightings of the same values are one point.
    const pts: IrTrendPoint[] = [];
    for (const p of raw) {
      const last = pts[pts.length - 1];
      if (last && last.ir === p.ir && last.sr === p.sr && last.letter === p.letter) continue;
      pts.push(p);
    }
    const trend = pts.slice(-TREND_MAX);
    const cur = pts[pts.length - 1] as IrTrendPoint;
    const first = pts[0] as IrTrendPoint;
    const mine = races.filter((r) => r.category === cat);
    const placed = mine.filter((r) => r.finish !== null);
    const withInc = mine.filter((r) => r.incidents !== null);
    const lastRaw = raw[raw.length - 1] as IrTrendPoint;
    const curLic = obs.filter((o) => o.cat === cat).pop();
    categories.push({
      category: cat,
      label: categoryLabel(cat),
      current: {
        ir: cur.ir,
        lic: curLic && curLic.at >= lastRaw.at ? curLic.lic : `${cur.letter} ${cur.sr !== null ? cur.sr.toFixed(2) : ''}`.trim(),
        letter: cur.letter,
        sr: cur.sr,
        at: lastRaw.at,
      },
      races: mine.length,
      wins: placed.filter((r) => r.finish === 1).length,
      podiums: placed.filter((r) => (r.finish as number) <= 3).length,
      top5: placed.filter((r) => (r.finish as number) <= 5).length,
      avgFinish: placed.length ? Math.round((placed.reduce((s, r) => s + (r.finish as number), 0) / placed.length) * 10) / 10 : null,
      avgIncidents: withInc.length
        ? Math.round((withInc.reduce((s, r) => s + (r.incidents as number), 0) / withInc.length) * 10) / 10
        : null,
      cleanRaces: withInc.filter((r) => r.incidents === 0 && r.checkered).length,
      irChange: cur.ir - first.ir,
      srChange:
        cur.sr !== null && first.sr !== null && cur.letter === first.letter ? Math.round((cur.sr - first.sr) * 100) / 100 : null,
      trend,
    });
  }
  categories.sort((a, b) => b.current.at - a.current.at);
  return { v: 1, categories, races };
}

export interface IrStatsOptions {
  /** Results copies (default `~/.apex-overlay/racelog/iracing`). */
  racesDir?: string;
  /** The ratings log's folder (default `~/.apex-overlay/iracing`). */
  statsDir?: string;
}

/** Read both records and build the page. Never throws. */
export function loadIrStats(opts: IrStatsOptions = {}): IrStats {
  try {
    const racesDir = opts.racesDir ?? irRaceResultsDir();
    let snaps: IrRaceSnapshot[] = [];
    try {
      snaps = fs
        .readdirSync(racesDir)
        .filter((n) => /^ir-[\w-]+\.json$/.test(n))
        .map((n) => {
          try {
            const v = JSON.parse(fs.readFileSync(path.join(racesDir, n), 'utf8')) as IrRaceSnapshot;
            return v && v.sim === 'iracing' && Array.isArray(v.cars) ? v : null;
          } catch {
            return null;
          }
        })
        .filter((v): v is IrRaceSnapshot => v !== null);
    } catch {
      /* no races yet */
    }
    let obs: IrRatingObs[] = [];
    try {
      obs = parseRatingLog(fs.readFileSync(path.join(opts.statsDir ?? irStatsDir(), RATINGS_FILE), 'utf8'));
    } catch {
      /* no log yet */
    }
    return buildIrStats(snaps, obs);
  } catch {
    return { v: 1, categories: [], races: [] };
  }
}
