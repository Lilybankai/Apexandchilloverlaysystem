import { memo, useId } from 'react';
import { Text, View } from 'react-native';
import Svg, { Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { FAMILY } from './fit';
import type { Gradient, Paint, Scene } from './scene';

/** A scene drawn `width` wide. Shapes are one SVG; words are Text on top, placed by baseline. */
export const CardView = memo(function CardView({ scene, width }: { scene: Scene; width: number }) {
  const id = useId().replace(/[^a-z0-9]/gi, ''), k = width / scene.w, height = scene.h * k;
  const grads: Gradient[] = [];
  const paint = (p: Paint | undefined) => (typeof p === 'object' ? `url(#${id}g${grads.push(p) - 1})` : p ?? 'none');
  const shapes = scene.paths.map((p, i) => {
    const path = <Path key={i} d={p.d} fill={paint(p.fill)} fillRule={p.evenOdd ? 'evenodd' : 'nonzero'} stroke={paint(p.stroke)} strokeWidth={p.width ?? 0} opacity={p.opacity ?? 1}
      strokeDasharray={p.dash ? [...p.dash] : undefined} strokeLinecap={p.round ? 'round' : 'butt'} strokeLinejoin={p.round ? 'round' : 'miter'} />;
    return p.move ? <G key={i} transform={`translate(${p.move[0]} ${p.move[1]}) scale(${p.move[2]})`}>{path}</G> : path;
  });
  return (
    <View style={{ width, height, overflow: 'hidden' }}>
      <Svg width={width} height={height} viewBox={`0 0 ${scene.w} ${scene.h}`}>
        <Defs>
          {grads.map((g, i) => (
            <LinearGradient key={i} id={`${id}g${i}`} gradientUnits="userSpaceOnUse" x1={g.at[0]} y1={g.at[1]} x2={g.at[2]} y2={g.at[3]}>
              {g.stops.map(([o, c, a], n) => <Stop key={n} offset={o} stopColor={c} stopOpacity={a} />)}
            </LinearGradient>
          ))}
        </Defs>
        {shapes}
      </Svg>
      {scene.texts.map((t, i) => {
        const size = t.size * k;
        // Barlow's line box runs from 1 em above the baseline to 0.2 below, with no line height set.
        const at = t.align === 'right' ? { right: (scene.w - t.x) * k } : t.align === 'center' ? { left: (t.x - 200) * k, width: 400 * k, textAlign: 'center' as const } : { left: t.x * k };
        return <Text key={i} allowFontScaling={false} numberOfLines={1} style={[{ position: 'absolute', top: t.y * k - size, fontFamily: FAMILY[t.face], fontSize: size, color: t.color, includeFontPadding: false }, at]}>{t.text}</Text>;
      })}
    </View>
  );
});
