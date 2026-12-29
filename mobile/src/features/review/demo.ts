/**
 * Sample laps of Imola for the demo: a GT3-like car driven round the real centreline by a small
 * physics model, then the same lap with each corner spoiled until it costs what we want.
 */
import { compareLaps, type Lap, type TraceData } from './compare.ts';
import { IMOLA_LINE } from './demo-line.ts';

export const DEMO_TRACK = { id: 'demo-imola', name: 'Autodromo Enzo e Dino Ferrari', lengthM: 4901, sim: 'lmu' };
const L = DEMO_TRACK.lengthM, N = 980, DS = L / N;

/** Smooth closed line through the sparse points, one point per sample. */
function line(): { x: number[]; z: number[] } {
  const m = IMOLA_LINE.length / 2, P = (i: number, k: number) => IMOLA_LINE[(((i % m) + m) % m) * 2 + k]!;
  const at = (s: number, k: number) => {
    const i = Math.floor(s), f = s - i, a = P(i - 1, k), b = P(i, k), c = P(i + 1, k), e = P(i + 2, k);
    return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - e + f * (3 * (b - c) + e - a)));
  };
  return { x: Array.from({ length: N + 1 }, (_, i) => at((i / N) * m, 0)), z: Array.from({ length: N + 1 }, (_, i) => at((i / N) * m, 1)) };
}

const ACC = (v: number) => Math.min(7, 330 / Math.max(v, 1)) - 0.00115 * v * v;
const BRAKE = 15;

function baseSpeed(x: number[], z: number[], grip: number): number[] {
  const W = 6, v: number[] = [];
  for (let i = 0; i <= N; i++) {
    const g = (j: number) => { const q = ((j % N) + N) % N; return [x[q]!, z[q]!] as const; };
    const [a, b, c] = [g(i - W), g(i), g(i + W)];
    let t = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    t = Math.abs(Math.atan2(Math.sin(t), Math.cos(t)));
    v.push(Math.min(77, Math.sqrt((grip * 9.81) / Math.max(1e-5, t / (W * DS)))));
  }
  for (let r = 0; r < 2; r++) {
    v[N] = Math.min(v[N]!, v[0]!);
    for (let i = N - 1; i >= 0; i--) v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! ** 2 + 2 * BRAKE * DS));
    v[0] = Math.min(v[0]!, v[N]!);
    for (let i = 1; i <= N; i++) v[i] = Math.min(v[i]!, Math.sqrt(v[i - 1]! ** 2 + 2 * Math.max(0.05, ACC(v[i - 1]!)) * DS));
  }
  // Tyres and hands are not square: round the corners off.
  return v.map((_, i) => { let n = 0, s = 0; for (let j = Math.max(0, i - 3); j <= Math.min(N, i + 3); j++) { s += v[j]!; n++; } return s / n; });
}
const lapSec = (v: number[]) => v.slice(1).reduce((t, q, i) => t + (2 * DS) / (q + v[i]!), 0);

function trace(v: number[], xz: { x: number[]; z: number[] }): TraceData {
  const t = [0];
  for (let i = 1; i <= N; i++) t.push(t[i - 1]! + (2 * DS) / (v[i]! + v[i - 1]!));
  const a = v.map((_, i) => { const p = Math.max(0, i - 1), q = Math.min(N, i + 1); return (v[q]! ** 2 - v[p]! ** 2) / (2 * (q - p) * DS); });
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    d: v.map((_, i) => i / N), t, speedKph: v.map((q) => q * 3.6), x: xz.x, z: xz.z, lapSec: t[N]!,
    throttle: a.map((q, i) => { const full = Math.max(0.4, ACC(v[i]!)); return q < -1.2 ? 0 : r3(q > full * 0.72 || v[i]! > 74 ? 1 : Math.max(0, Math.min(1, (q + 1.2) / (full + 1.2)))); }),
    brake: a.map((q) => r3(q < -2 ? Math.min(1, (-q - 1.5) / 12) : 0)),
    gear: v.map((q) => Math.max(1, Math.min(6, 1 + [19, 28, 38, 49, 61].filter((s) => q > s).length))),
  };
}
const lapOf = (o: { id: string; name: string; lapMs: number; car: string; daysAgo: number; data: TraceData; setup?: Lap['setup'] }): Lap => {
  const at = (f: number) => Math.round(o.data.t[Math.round(f * N)]! * 1000);
  const s1 = at(0.31), s2 = at(0.62) - s1;
  return { driverId: o.id, name: o.name, lapMs: o.lapMs, car: o.car, setAt: new Date(Date.now() - o.daysAgo * 864e5).toISOString(), sectorsMs: [s1, s2, o.lapMs - s1 - s2], data: o.data, setup: o.setup ?? null };
};

/** Shape of a mistake: metres braked early, km/h lost at the apex, and how far out the loss drags on. */
type Fault = { row: number; ms: number; early: number; apex: number; drag: number; reach: number };
function spoil(base: number[], xz: { x: number[]; z: number[] }, ref: Lap, faults: Fault[]): TraceData {
  const rows = compareLaps(ref, ref, DEMO_TRACK)!.rows;
  const aim = faults.map((f) => f.ms);
  let v = base;
  // A corner spoiled early leaks a little into the straight before it: measure, correct, repeat.
  for (let pass = 0; pass < 6; pass++) {
    const lost = base.map(() => 0);
    faults.forEach((f, n) => {
      const r = rows[f.row]!, a = Math.round(r.main.apexD * N), s0 = Math.round(r.from * N) - 12, e = Math.min(N, Math.round(r.runEnd * N) - 14);
      const drop = (k: number, i: number) => {
        const shift = i < a ? (k * f.early) / DS * Math.min(1, (i - s0) / 6) * ((a - i) / (a - s0)) ** 2 : 0;
        const j = Math.min(N - 1, Math.max(0, i + shift)), q = Math.floor(j);
        const near = i < a ? Math.exp(-((((i - a) * DS) / f.reach) ** 2)) : Math.exp(-((((i - a) * DS) / f.drag) ** 2)) * Math.min(1, (e - i) / 10);
        return Math.max(0, base[i]! - (base[q]! + (base[q + 1]! - base[q]!) * (j - q))) + (k * f.apex / 3.6) * near;
      };
      const cost = (k: number) => { let t = 0; for (let i = s0; i <= e; i++) t += DS / (base[i]! - drop(k, i)) - DS / base[i]!; return t * 1000; };
      let lo = 0, hi = 25;
      for (let i = 0; i < 40; i++) { const k = (lo + hi) / 2; if (Math.sign(f.ms) * (cost(k) - aim[n]!) < 0) lo = k; else hi = k; }
      for (let i = s0; i <= e; i++) lost[i] = lost[i]! + drop(lo, i);
    });
    v = base.map((q, i) => q - lost[i]!);
    const got = compareLaps({ ...ref, data: trace(v, xz) }, ref, DEMO_TRACK)!;
    // The run to the first corner costs a hair too; Variante Alta pays it back so the lap time is right.
    faults.forEach((f, n) => { aim[n] = aim[n]! + f.ms - got.rows[f.row]!.lossMs - (f.row === 5 ? got.leadInMs : 0); });
  }
  return trace(v, xz);
}

let cache: Lap[] | null = null;
/** You, and the drivers on the sample board who shared a lap trace. */
export function demoLaps(): Lap[] {
  if (cache) return cache;
  const xz = line();
  let lo = 0.8, hi = 4;
  for (let i = 0; i < 40; i++) { const g = (lo + hi) / 2; if (lapSec(baseSpeed(xz.x, xz.z, g)) > 102.61) lo = g; else hi = g; }
  const v = baseSpeed(xz.x, xz.z, hi);
  const hale = lapOf({ id: 'demo-hale', name: 'Hale', lapMs: 102610, car: 'Porsche 992', daysAgo: 1, data: trace(v, xz), setup: { id: 'demo-setup-hale', name: 'Imola race, stable rear', ownerName: 'Hale', isPublic: true } });
  // Rows: Tamburello, Villeneuve, Tosa, Piratella, Acque Minerali, Variante Alta, Rivazza.
  const drive = (ms: number[]) => spoil(v, xz, hale, ms.map((m, row) => ({
    row, ms: m, early: m > 0 ? [5, 1, 16, 2, 0, 3, 0][row]! : 0, apex: m > 0 ? [0.2, 1, 5.5, 1, 5, 1, 1][row]! : -1.5, drag: m > 0 ? [30, 45, 14, 45, 45, 45, 45][row]! : 70, reach: m > 0 ? [30, 38, 14, 38, 38, 38, 38][row]! : 38,
  })).filter((f) => f.ms !== 0));
  cache = [
    lapOf({ id: 'demo-varga', name: 'Varga', lapMs: 101902, car: 'Ferrari 296', daysAgo: 12, data: drive([-90, -61, -170, -82, -140, -65, -100]) }),
    lapOf({ id: 'demo-lindqvist', name: 'Lindqvist', lapMs: 102377, car: 'BMW M4', daysAgo: 20, data: drive([-40, 12, -95, -30, -20, -70, 10]) }),
    hale,
    lapOf({ id: 'demo-user', name: 'You', lapMs: 102814, car: 'BMW M4', daysAgo: 2, data: drive([20, 4, 110, -7, 90, 3, -16]) }),
    lapOf({ id: 'demo-marsh', name: 'Marsh', lapMs: 102875, car: 'McLaren 720S', daysAgo: 9, data: drive([60, 30, 75, 40, 20, 50, -10]) }),
    lapOf({ id: 'demo-novak', name: 'Novak', lapMs: 102936, car: 'Ferrari 296', daysAgo: 6, data: drive([70, 45, 80, 45, 40, 50, -4]) }),
  ];
  return cache;
}
