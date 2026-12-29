/** Text sizes worked out from the font's own widths, so a long name shrinks or wraps the same on every phone. Pure. */
import { fonts } from '../../theme/index.ts';
import { WIDTHS } from './glyphs.ts';

export type Face = keyof typeof WIDTHS;
export const FAMILY: Record<Face, string> = { display: fonts.display, semi: fonts.semi, medium: fonts.medium };

/** Width in ems. A character the font lacks comes from the phone's own font: allow it a full em. */
export function ems(text: string, face: Face): number {
  let w = 0;
  for (const c of text) {
    const i = (c.codePointAt(0)! - 32) * 2;
    w += (i >= 0 && parseInt(WIDTHS[face].slice(i, i + 2) || '0', 36) / 1000) || 1;
  }
  return w;
}
export const widthOf = (text: string, face: Face, size: number) => ems(text, face) * size;

/** One line as large as fits. Under 70% of the size asked for, two lines, if those can be larger; a dash at the break goes. */
export function fitText(text: string, face: Face, size: number, width: number): { lines: string[]; size: number } {
  const at = (lines: string[]) => Math.min(size, Math.floor(width / Math.max(...lines.map((l) => ems(l, face)))));
  const one = { lines: [text], size: at([text]) };
  if (one.size >= size * 0.7) return one;
  const w = text.split(/\s+/);
  const two = w.slice(1).map((_, i) => [w.slice(0, i + 1).join(' ').replace(/ -$/, ''), w.slice(i + 1).join(' ').replace(/^- /, '')]).map((lines) => ({ lines, size: at(lines) }));
  return two.reduce((a, b) => (b.size > a.size ? b : a), one);
}
