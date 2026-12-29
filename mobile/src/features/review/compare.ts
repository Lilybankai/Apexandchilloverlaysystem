/**
 * One lap against another: where the time went, in rows that add up to the gap.
 * The maths is the desktop's (engine/), this file only shapes it for a phone.
 * Signs: time positive = I lose; braking positive = I brake later; speed positive = I am faster.
 */
import { catalogFor, CORNER_NAMES, trackKey } from './tracks.ts';
import { catalogCorners } from './engine/cornerCatalogSnap.ts';
import type { CornerPhaseLoss } from './engine/coachContract.ts';
import { colAtD, lapTimeAt, prepareLap, type PreparedLap } from './engine/cornerPhases.ts';
import { lapLoss } from './engine/timeLoss.ts';

export type TraceData = {
  d: number[]; t: number[]; speedKph: number[]; throttle?: number[]; brake?: number[]; gear?: number[]; steer?: number[];
  latG?: number[]; x?: number[]; z?: number[]; lapSec?: number | null; sectorsMs?: number[] | null;
};
export type TraceSetup = { id: string; name: string; ownerName?: string; isPublic?: boolean };
export type Lap = {
  driverId: string; name: string; lapMs: number; car: string; setAt: string;
  sectorsMs: number[] | null; data: TraceData; setup: TraceSetup | null;
};
export type Row = {
  key: string; name: string; lossMs: number;
  /** Entry of the first corner, the slowest apex, exit of the last, and where the next corner's braking starts. */
  from: number; apexD: number; to: number; runEnd: number;
  /** The corner that decides the row (a named chicane holds several). */
  main: CornerPhaseLoss;
  corners: CornerPhaseLoss[];
};
export type Comparison = {
  me: Lap; them: Lap; lengthM: number;
  /** Official times: mine less theirs. */
  gapMs: number;
  rows: Row[];
  /** The line to the first corner. */
  leadInMs: number;
  /** The trace clocks against the timing screen; normally a few hundredths at most. */
  residualMs: number;
  sectors: { me: number; them: number; diff: number }[] | null;
  line: { x: number[]; z: number[]; d: number[] } | null;
  mine: PreparedLap; theirs: PreparedLap;
};

const positive = (a: unknown): a is number[] => Array.isArray(a) && a.length > 1 && a.every((v) => typeof v === 'number' && v > 0);

/** Metres round the lap when the track row has no length: the speed trace, added up. */
export function lengthFromTrace(t: TraceData): number {
  let m = 0;
  for (let i = 1; i < Math.min(t.t?.length ?? 0, t.speedKph?.length ?? 0); i++) m += ((t.speedKph[i]! + t.speedKph[i - 1]!) / 7.2) * Math.max(0, t.t[i]! - t.t[i - 1]!);
  return m;
}

export function compareLaps(me: Lap, them: Lap, track: { name: string; lengthM: number | null }): Comparison | null {
  const L = track.lengthM && track.lengthM > 0 ? track.lengthM : lengthFromTrace(them.data);
  const mine = prepareLap(me.data, L), theirs = prepareLap(them.data, L);
  if (!mine || !theirs || mine.n < 20 || theirs.n < 20) return null;

  const cat = catalogFor(track.name, L);
  const catalog = cat && {
    mapKey: '', trackLengthM: L, builtFrom: 0, sequences: [],
    corners: cat.map(([entryD, apexD, exitD], i) => ({ id: `C${i + 1}`, entryD, apexD, exitD, dir: null, seq: null })),
  };
  const spans = catalogCorners({ ...them.data, x: theirs.x ? them.data.x : undefined, z: theirs.z ? them.data.z : undefined }, L, catalog);
  const loss = lapLoss(
    { lapId: 'me', lapSec: me.lapMs / 1000, cols: me.data }, { lapId: 'them', lapSec: them.lapMs / 1000, cols: them.data }, spans, L,
  );

  const names = CORNER_NAMES[trackKey(track.name, L)];
  const groups: { name: string; corners: CornerPhaseLoss[] }[] = names && loss.corners.length === names.reduce((n, g) => n + g[1].length, 0)
    ? names.map(([name, ids]) => ({ name, corners: ids.map((i) => loss.corners[i - 1]!) }))
    : loss.corners.map((c, i) => ({ name: `Turn ${i + 1}`, corners: [c] }));
  const rows = groups.map(({ name, corners }): Row => {
    const sum = corners.reduce((n, c) => n + c.lossSec, 0);
    const main = corners.reduce((a, b) => (b.lossSec * Math.sign(sum || 1) > a.lossSec * Math.sign(sum || 1) ? b : a));
    return {
      key: corners[0]!.id, name, lossMs: sum * 1000, corners, main,
      from: corners[0]!.entryD, apexD: main.apexD, to: corners[corners.length - 1]!.exitD, runEnd: corners[corners.length - 1]!.runEndD,
    };
  });

  const s = positive(me.sectorsMs) && positive(them.sectorsMs) && me.sectorsMs.length === them.sectorsMs.length
    ? me.sectorsMs.map((v, i) => ({ me: v, them: them.sectorsMs![i]!, diff: v - them.sectorsMs![i]! })) : null;
  const lined = theirs.x && theirs.z ? theirs : mine.x && mine.z ? mine : null;
  return {
    me, them, lengthM: L, gapMs: me.lapMs - them.lapMs, rows, leadInMs: loss.leadInSec * 1000, residualMs: loss.residualSec * 1000,
    sectors: s, line: lined ? { x: lined.x!, z: lined.z!, d: lined.d } : null, mine, theirs,
  };
}

const EVEN_MS = 5;
/** Biggest loss first. */
export const byLoss = (rows: Row[]) => [...rows].sort((a, b) => b.lossMs - a.lossMs);
/** The short list: the three dearest corners and your best one, padded to four either way. */
export function headline(rows: Row[], n = 4): Row[] {
  const sorted = byLoss(rows);
  const wins = sorted.filter((r) => r.lossMs <= -EVEN_MS), losses = sorted.filter((r) => r.lossMs >= EVEN_MS);
  const lost = losses.slice(0, n - Math.min(wins.length, Math.max(1, n - losses.length)));
  return byLoss([...lost, ...wins.slice(-Math.max(0, n - lost.length))].slice(0, n));
}

/** Seconds I am behind at lap fraction `d` (negative: ahead). Ends on the trace clocks' own gap. */
export const deltaAt = (c: Comparison, d: number) => lapTimeAt(c.mine, d) - lapTimeAt(c.theirs, d);

export type Channel = 'speed' | 'pedals' | 'gear' | 'delta';
export type Reading = { speed: number | null; throttle: number | null; brake: number | null; gear: number | null };
export function readAt(lap: PreparedLap, data: TraceData, d: number): Reading {
  const gear = Array.isArray(data.gear) && data.gear.length ? data.gear[nearest(data.d, d)] ?? null : null;
  return { speed: colAtD(lap, lap.v, d), throttle: colAtD(lap, lap.throttle, d), brake: colAtD(lap, lap.brake, d), gear };
}
/** Index of the sample at or before `d`. */
function nearest(ds: number[], d: number): number {
  let lo = 0, hi = ds.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ds[m]! <= d) lo = m; else hi = m - 1; }
  return lo;
}

/** What to show for a corner: a little road either side of it. */
export function windowOf(c: Comparison, row: Row | null): [number, number] {
  if (!row) return [0, 1];
  const pad = 70 / c.lengthM;
  return [Math.max(0, row.from - pad), Math.min(1, Math.max(row.to, row.apexD + pad) + pad)];
}

export type MapPiece = { kind: 'loss' | 'gain' | 'even'; from: number; to: number };
/** The lap cut into stretches where the gap grows, shrinks or holds. */
export function mapPieces(c: Comparison): MapPiece[] {
  const n = Math.min(160, Math.max(40, Math.round(c.lengthM / 40)));
  const half = Math.max(1, Math.round(60 / (c.lengthM / n)));
  const gaps = Array.from({ length: n + 1 }, (_, i) => deltaAt(c, i / n));
  const rate = Array.from({ length: n }, (_, i) => {
    const a = Math.max(0, i - half), b = Math.min(n, i + 1 + half);
    return ((gaps[b]! - gaps[a]!) / ((b - a) / n)) / c.lengthM * 1000; // ms per metre
  });
  // 0.04 ms a metre is about a hundredth over a corner; quieter than that is noise.
  const floor = Math.max(0.04, 0.07 * Math.max(...rate.map(Math.abs)));
  const out: MapPiece[] = [];
  rate.forEach((r, i) => {
    const kind = r > floor ? 'loss' : r < -floor ? 'gain' : 'even';
    const last = out[out.length - 1];
    if (last && last.kind === kind) last.to = (i + 1) / n; else out.push({ kind, from: i / n, to: (i + 1) / n });
  });
  return out;
}

export type Plan = { px: number[]; py: number[]; d: number[]; at: (d: number) => [number, number] };
/** The driven line laid across a box, long side horizontal, not mirrored (as the desktop's map). */
export function planOf(line: NonNullable<Comparison['line']>, w: number, h: number, pad: number, maxPts = 260): Plan {
  const step = Math.max(1, Math.floor(line.d.length / maxPts));
  const x: number[] = [], z: number[] = [], d: number[] = [];
  for (let i = 0; i < line.d.length; i += step) { x.push(line.x[i]!); z.push(line.z[i]!); d.push(line.d[i]!); }
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, mz = z.reduce((a, b) => a + b, 0) / n;
  let sxx = 0, szz = 0, sxz = 0;
  for (let i = 0; i < n; i++) { const a = x[i]! - mx, b = z[i]! - mz; sxx += a * a; szz += b * b; sxz += a * b; }
  const ang = -0.5 * Math.atan2(2 * sxz, sxx - szz), ca = Math.cos(ang), sa = Math.sin(ang);
  const u = x.map((v, i) => v * ca - z[i]! * sa), v = x.map((q, i) => -(q * sa + z[i]! * ca));
  const u0 = Math.min(...u), u1 = Math.max(...u), v0 = Math.min(...v), v1 = Math.max(...v);
  const k = Math.min((w - 2 * pad) / Math.max(1, u1 - u0), (h - 2 * pad) / Math.max(1, v1 - v0));
  const ox = (w - k * (u1 - u0)) / 2, oy = (h - k * (v1 - v0)) / 2;
  const px = u.map((a) => ox + (a - u0) * k), py = v.map((a) => oy + (a - v0) * k);
  const at = (q: number): [number, number] => {
    const i = nearest(d, q), j = Math.min(n - 1, i + 1);
    const f = d[j]! > d[i]! ? Math.max(0, Math.min(1, (q - d[i]!) / (d[j]! - d[i]!))) : 0;
    return [px[i]! + (px[j]! - px[i]!) * f, py[i]! + (py[j]! - py[i]!) * f];
  };
  return { px, py, d, at };
}
/** How tall the map wants to be at this width. */
export function planHeight(line: NonNullable<Comparison['line']>, w: number, pad: number): number {
  const p = planOf(line, w, 1e6, pad);
  return Math.round(Math.max(150, Math.min(w * 0.75, 340, Math.max(...p.py) - Math.min(...p.py) + 2 * pad)));
}
/** Where a label of this size by `at` hides the least of the road. */
export function labelSpot(p: Plan, at: [number, number], w: number, h: number, lw: number, lh: number): [number, number] {
  let best: [number, number] = [0, 0], top = -1;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * 2 * Math.PI, cx = at[0] + Math.cos(a) * (lw / 2 + 16), cy = at[1] + Math.sin(a) * (lh / 2 + 16);
    const x = Math.max(0, Math.min(w - lw, cx - lw / 2)), y = Math.max(0, Math.min(h - lh, cy - lh / 2));
    let clear = Infinity;
    for (let j = 0; j < p.px.length; j++) clear = Math.min(clear, Math.hypot(Math.max(x - p.px[j]!, 0, p.px[j]! - x - lw), Math.max(y - p.py[j]!, 0, p.py[j]! - y - lh)));
    clear = Math.min(clear, 14);
    if (clear > top + 0.5) { top = clear; best = [x, y]; }
  }
  return best;
}
export function planPath(p: Plan, from: number, to: number): string {
  const pt = ([x, y]: [number, number]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  let s = `M${pt(p.at(from))}`;
  for (let i = 0; i < p.d.length; i++) if (p.d[i]! > from && p.d[i]! < to) s += `L${p.px[i]!.toFixed(1)} ${p.py[i]!.toFixed(1)}`;
  return `${s}L${pt(p.at(to))}`;
}

/** A curve sampled once every two pixels, so 800 samples and 100 draw alike. Gaps break the line. */
export function curve(read: (d: number) => number | null, win: [number, number], w: number, y: (v: number) => number, stepped = false): string {
  const n = Math.max(2, Math.round(w / 2));
  let s = '', pen = false, lastY = 0;
  for (let i = 0; i <= n; i++) {
    const v = read(win[0] + ((win[1] - win[0]) * i) / n);
    if (v === null || !Number.isFinite(v)) { pen = false; continue; }
    const X = ((w * i) / n).toFixed(1), Y = y(v);
    if (pen && stepped && Y !== lastY) s += `L${X} ${lastY.toFixed(1)}`;
    s += `${pen ? 'L' : 'M'}${X} ${Y.toFixed(1)}`;
    pen = true; lastY = Y;
  }
  return s;
}
