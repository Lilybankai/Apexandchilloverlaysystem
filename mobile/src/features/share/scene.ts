/**
 * A card as a flat list of shapes and words at its final pixel size. Pure. The phone draws it with
 * SVG and Text, the web's PNG with a canvas: one layout, so the two cannot drift apart.
 */
import { MARK, SWOOSH, WORD } from '../../components/logo-paths.ts';
import { colors } from '../../theme/index.ts';
import { planOf, planPath } from '../review/compare.ts';
import type { PbCard, ShareCard, WeekCard } from './cards.ts';
import { fitText, widthOf, type Face } from './fit.ts';
import { GLYPHS } from './glyphs.ts';

export type Shape = 'post' | 'story';
export const SIZE: Record<Shape, { w: number; h: number }> = { post: { w: 1080, h: 1350 }, story: { w: 1080, h: 1920 } };
export const SITE = 'aio.apexandchillracing.co.uk';

/** Stops are [offset, colour, opacity]; `at` is x1 y1 x2 y2 in the shape's own units. */
export type Gradient = { at: readonly [number, number, number, number]; stops: readonly (readonly [number, string, number])[] };
export type Paint = string | Gradient;
export type PathItem = { d: string; fill?: Paint; stroke?: Paint; width?: number; opacity?: number; dash?: readonly [number, number]; round?: boolean; evenOdd?: boolean; move?: readonly [number, number, number] };
/** `y` is the baseline. */
export type TextItem = { text: string; x: number; y: number; size: number; face: Face; color: string; align?: 'right' | 'center' };
export type Scene = { w: number; h: number; paths: PathItem[]; texts: TextItem[]; hero: { x: number; y: number; w: number; h: number } };

const M = 72, CAP = 0.7;
const BRAND = [[0, '#00C8EF', 1], [0.45, '#08B3F3', 1], [0.72, '#4975FA', 1], [1, '#8B2CF5', 1]] as const;
const ROAD = '#0f1830', EDGE = '#33456f';
const f1 = (n: number) => n.toFixed(1);

/** Words and layout from the foot up; what is left between them and the top line belongs to the big figure and the road. */
export function sceneOf(card: ShareCard, shape: Shape): Scene {
  const { w: W, h: H } = SIZE[shape], inner = W - 2 * M, story = shape === 'story';
  const paths: PathItem[] = [], texts: TextItem[] = [];
  // Instagram lays its own controls over the top and bottom of a story.
  const top = story ? 250 : M, foot = H - (story ? 270 : M);

  const date = card.date ? widthOf(card.date, 'medium', 34) + 40 : 0;
  const head = fitText(card.head, 'semi', 42, inner - date);
  head.lines.forEach((text, i) => texts.push({ text, x: M, y: top + 32 + i * head.size * 1.15, size: head.size, face: 'semi', color: card.kind === 'pb' ? colors.green : colors.text }));
  if (card.date) texts.push({ text: card.date, x: W - M, y: top + 32, size: 34, face: 'medium', color: colors.muted, align: 'right' });
  const ceiling = top + 32 + (head.lines.length - 1) * head.size * 1.15;

  texts.push({ text: SITE, x: W - M, y: foot - 14, size: 32, face: 'medium', color: colors.text2, align: 'right' });
  let y = foot - 126;
  if (card.facts.length) {
    const gap = 56, V = 66, L = 32;
    const wide = (k: number) => card.facts.reduce((n, f) => n + Math.max(widthOf(f.value, 'display', V * k), widthOf(f.label, 'medium', L * k)) + gap, -gap);
    const k = Math.min(1, inner / wide(1));
    let x = M;
    for (const f of card.facts) {
      texts.push({ text: f.value, x, y: y - 44, size: V * k, face: 'display', color: colors.text });
      texts.push({ text: f.label, x, y, size: L * k, face: 'medium', color: colors.muted });
      x += Math.max(widthOf(f.value, 'display', V * k), widthOf(f.label, 'medium', L * k)) + gap;
    }
    y -= 146;
  }
  const block = (text: string, face: Face, size: number, color: string, leading: number) => {
    const t = fitText(text, face, size, inner);
    [...t.lines].reverse().forEach((line, i) => texts.push({ text: line, x: M, y: y - i * t.size * leading, size: t.size, face, color }));
    y -= (t.lines.length - 1) * t.size * leading + t.size * CAP;
  };
  if (card.sub) { block(card.sub, 'semi', 44, colors.text2, 1.2); y -= 40; }
  block(card.title, 'display', 118, colors.text, 1);
  if (card.note) { y -= 34; block(card.note, 'semi', 44, card.kind === 'result' && (card.tier === 'win' || card.tier === 'podium') ? colors.cyan : colors.text2, 1.2); }
  y -= 44;

  // Results stand on the road; a lap or a week shares the space with its own drawing.
  const room = y - ceiling, most = card.kind === 'result' ? room - 70 : room * (card.kind === 'pb' ? 0.4 : 0.5);
  // Measured from the first figure's ink, not its box, so it stands square on the margin.
  const lead = inkLeft(card.hero[0]!), run = ([...card.hero].reduce((n, c) => n + GLYPHS[c]![0], 0) - lead) / 1000;
  const em = Math.min(inner / run, most / CAP);
  const hero = { x: M, y, w: run * em, h: em * CAP };
  if (card.kind === 'result') corner(paths, card.tier, W, ceiling, H, foot);
  else if (card.kind === 'pb' && card.line) outline(paths, card, M, ceiling + 50, inner, y - hero.h - 60 - ceiling - 50);
  else if (card.kind === 'pb') corner(paths, 'finish', W, ceiling, H, foot);
  else week(paths, texts, card, M, ceiling + 124, inner, y - hero.h - 50);

  const ink: Paint = card.kind === 'result' && card.tier === 'podium' ? { at: [0, -700, run * 1000, 0], stops: BRAND } : card.kind === 'result' && card.tier === 'dnf' ? colors.text2 : colors.text;
  // One path, so the gradient runs across the whole figure.
  let x = -lead;
  for (const c of card.hero) {
    const [adv, d] = GLYPHS[c]!, g = ink;
    paths.push({ d, fill: typeof g === 'string' ? g : { ...g, at: [g.at[0] - x, g.at[1], g.at[2] - x, g.at[3]] }, move: [hero.x + (x * em) / 1000, hero.y, em / 1000] });
    x += adv;
  }
  logo(paths, M, foot - 72, 0.26);
  return { w: W, h: H, paths: [{ d: `M0 0H${W}V${H}H0Z`, fill: colors.bg }, ...paths], texts, hero };
}

const inkLeft = (c: string) => Math.min(...[...GLYPHS[c]![1].matchAll(/(-?[\d.]+) -?[\d.]+/g)].map((m) => Number(m[1])));

function logo(out: PathItem[], x: number, y: number, k: number) {
  const box = (w: number, h: number): Gradient => ({ at: [0, 0, w, h * 0.85], stops: BRAND });
  out.push({ d: MARK, fill: box(465, 430), evenOdd: true, move: [x - 4 * k, y, k * 0.55] });
  out.push({ d: WORD, fill: '#FFFFFF', evenOdd: true, move: [x + 270 * k, y + 51 * k, k] });
  out.push({ d: SWOOSH, fill: box(860, 140), evenOdd: true, move: [x + 270 * k, y + 51 * k, k] });
}

/** One right-hander with the racing line through its apex. A win lights the road; a DNF's line stops short. */
function corner(out: PathItem[], tier: 'win' | 'podium' | 'finish' | 'dnf', W: number, y: number, H: number, foot: number) {
  const half = 120, R = 430, cx = W - 130, cy = y + 175; // centre line: along y = cy, then down x = cx
  const bend = (r: number) => `M-60 ${f1(cy + R - r)}H${f1(cx - R)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(cx - R + r)} ${f1(cy + R)}V${H + 60}`;
  const win = tier === 'win';
  const lit: Gradient = { at: [0, cy, cx, H * 0.75], stops: [[0, '#26bbf4', 0.9], [0.5, '#2f7de0', 0.95], [1, '#6a2fd6', 0.9]] };
  out.push({ d: bend(R), stroke: win ? lit : ROAD, width: half * 2 });
  for (const r of [R - half, R + half]) out.push({ d: bend(r), stroke: win ? '#bfe9ff' : EDGE, width: 4, opacity: 0.8 });
  const p = (r: number, deg: number) => { const a = (deg * Math.PI) / 180; return `${f1(cx - R + r * Math.sin(a))} ${f1(cy + R - r * Math.cos(a))}`; };
  const kerb = `M${p(R - half - 11, 18)}A${R - half - 11} ${R - half - 11} 0 0 1 ${p(R - half - 11, 72)}`;
  out.push({ d: kerb, stroke: colors.text, width: 22 }, { d: kerb, stroke: win ? '#6a2fd6' : '#1b78b8', width: 22, dash: [29, 29] });

  // Outside edge in, inside edge at the apex, outside edge out: that fixes the radius.
  const a = cy - half + 34, b = cx + half - 34, inside = R - half + 26;
  const r = (b - (cx - R + inside * Math.SQRT1_2)) / (1 - Math.SQRT1_2);
  const full = `M-60 ${f1(a)}H${f1(b - r)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(b)} ${f1(a + r)}V${H + 60}`;
  out.push({ d: full, stroke: win ? '#ffffff' : '#3a5fae', width: 5, dash: [26, 26], opacity: win ? 0.5 : 0.9 });
  const end = ((tier === 'dnf' ? 24 : 62) * Math.PI) / 180, hx = b - r + r * Math.sin(end), hy = a + r - r * Math.cos(end);
  const trail = `M-60 ${f1(a)}H${f1(b - r)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(hx)} ${f1(hy)}`;
  const fade = (c: string, k: number): Gradient => ({ at: [0, a, hx, hy], stops: [[0, c, 0], [1, c, k]] });
  const [glow, core] = win ? ['#ffffff', '#ffffff'] : tier === 'dnf' ? [colors.faint, colors.muted] : [colors.violet, colors.cyan];
  out.push({ d: trail, stroke: fade(glow, 0.22), width: 44, round: true }, { d: trail, stroke: fade(glow, 0.5), width: 22, round: true }, { d: trail, stroke: fade(core, 1), width: 10, round: true });
  // The road runs out into the dark before the words at the foot.
  out.push({ d: `M0 ${H * 0.5}H${W}V${H}H0Z`, fill: { at: [0, H * 0.5, 0, foot - 110], stops: [[0, colors.bg, 0], [1, colors.bg, 1]] } });
}

/** The lap as it was driven. */
function outline(out: PathItem[], card: PbCard, x: number, y: number, w: number, h: number) {
  const plan = planOf(card.line!, w, h, 34, 400), d = `${planPath(plan, 0, 1)}Z`, move = [x, y, 1] as const;
  const ink: Gradient = { at: [0, h * 0.2, w, h * 0.8], stops: BRAND };
  out.push({ d, stroke: ROAD, width: 58, round: true, move }, { d, stroke: ink, width: 30, opacity: 0.25, round: true, move }, { d, stroke: ink, width: 12, round: true, move });
  // The start line, square across the road.
  const [ax, ay] = plan.at(0), [bx, by] = plan.at(0.006), n = Math.hypot(bx - ax, by - ay) || 1, sx = (-(by - ay) / n) * 30, sy = ((bx - ax) / n) * 30;
  out.push({ d: `M${f1(ax - sx)} ${f1(ay - sy)}L${f1(ax + sx)} ${f1(ay + sy)}`, stroke: '#ffffff', width: 9, move });
}

/** The week as a road: each day is a point on it, as high as the laps driven. */
function week(out: PathItem[], texts: TextItem[], card: WeekCard, x: number, y: number, w: number, bottom: number) {
  const base = bottom - 62, best = Math.max(...card.days), step = (w - 60) / 6;
  const pts = card.days.map((n, i) => [x + 30 + i * step, base - 24 - (n / best) * (base - 24 - y)] as const);
  // Flat at every point, so the road never dips under a day or climbs past it.
  const d = pts.map(([px, py], i) => (i ? `C${f1(px - step / 2)} ${f1(pts[i - 1]![1])} ${f1(px - step / 2)} ${f1(py)} ${f1(px)} ${f1(py)}` : `M${f1(px)} ${f1(py)}`)).join('');
  const ink: Gradient = { at: [x, 0, x + w, 0], stops: BRAND };
  out.push({ d: `M${f1(x + 30)} ${f1(base - 24)}H${f1(x + w - 30)}`, stroke: EDGE, width: 4, dash: [14, 14] });
  out.push({ d, stroke: ROAD, width: 58, round: true }, { d, stroke: ink, width: 30, opacity: 0.25, round: true }, { d, stroke: ink, width: 12, round: true });
  ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((text, i) => texts.push({ text, x: x + 30 + i * step, y: bottom, size: 32, face: 'medium', color: card.days[i] ? colors.text2 : colors.faint, align: 'center' }));
  pts.forEach(([px, py], i) => {
    if (!card.days[i]) return;
    const r = 15;
    out.push({ d: `M${f1(px - r)} ${f1(py)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, fill: colors.bg, stroke: '#ffffff', width: 7 });
    texts.push({ text: String(card.days[i]), x: px, y: py - 44, size: 40, face: 'display', color: colors.text, align: 'center' });
  });
}
