/** Web: draw the card on a canvas and hand it to the browser's share sheet, or save it where there is none. */
import type { ComponentRef, RefObject } from 'react';
import type { View } from 'react-native';
import { FAMILY } from './fit';
import type { Paint, Scene } from './scene';

export type Sent = 'shared' | 'saved' | 'cancelled';
/** The view the phone captures; the web has no need of it. */
export type Shot = ComponentRef<typeof View>;

export async function pngOf(scene: Scene): Promise<Blob> {
  await Promise.all([...new Set(scene.texts.map((t) => t.face))].map((f) => document.fonts.load(`40px ${FAMILY[f]}`)));
  const canvas = document.createElement('canvas');
  canvas.width = scene.w;
  canvas.height = scene.h;
  const c = canvas.getContext('2d')!;
  const paint = (p: Paint) => {
    if (typeof p === 'string') return p;
    const g = c.createLinearGradient(...p.at);
    for (const [o, hex, a] of p.stops) g.addColorStop(o, `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`);
    return g;
  };
  for (const p of scene.paths) {
    c.save();
    if (p.move) { c.translate(p.move[0], p.move[1]); c.scale(p.move[2], p.move[2]); }
    c.globalAlpha = p.opacity ?? 1;
    const path = new Path2D(p.d);
    if (p.fill) { c.fillStyle = paint(p.fill); c.fill(path, p.evenOdd ? 'evenodd' : 'nonzero'); }
    if (p.stroke) {
      c.strokeStyle = paint(p.stroke);
      c.lineWidth = p.width ?? 1;
      c.setLineDash(p.dash ? [...p.dash] : []);
      if (p.round) { c.lineCap = 'round'; c.lineJoin = 'round'; }
      c.stroke(path);
    }
    c.restore();
  }
  for (const t of scene.texts) {
    c.font = `${t.size}px ${FAMILY[t.face]}`;
    c.fillStyle = t.color;
    c.textAlign = t.align ?? 'left';
    c.fillText(t.text, t.x, t.y);
  }
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The browser could not make the picture.'))), 'image/png'));
}

export async function send(scene: Scene, name: string, _card: RefObject<Shot | null>): Promise<Sent> {
  const file = new File([await pngOf(scene)], `${name}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return 'shared'; } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
      // Refused, not cancelled: some browsers say they can share and then do not. Saving still works.
    }
  }
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'saved';
}
