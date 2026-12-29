import { memo, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';
import { Muted, Strong, tap } from '@/components/ui';
import { colors } from '@/theme';
import { labelSpot, mapPieces, planHeight, planOf, planPath, type Comparison, type Row } from './compare.ts';
import type { Cursor } from './cursor';

const PAD = 24, HUE = { loss: colors.red, gain: colors.green, even: colors.faint } as const;

/** The lap from above, coloured by where the gap grows and shrinks. Tap a corner to open it. */
export const TrackMap = memo(function TrackMap({ c, row, onPick, cursor, win }: { c: Comparison; row: Row | null; onPick: (r: Row) => void; cursor: Cursor; win: [number, number] }) {
  const [w, setW] = useState(0);
  const H = useMemo(() => (c.line && w ? planHeight(c.line, w, PAD) : 200), [c, w]);
  const plan = useMemo(() => (c.line && w ? planOf(c.line, w, H, PAD) : null), [c, w, H]);
  const pieces = useMemo(() => (plan ? mapPieces(c).map((p) => ({ kind: p.kind, d: planPath(plan, p.from, p.to) })) : []), [c, plan]);
  const marks = useMemo(() => (plan ? c.rows.map((r) => ({ r, at: plan.at(r.apexD) })) : []), [c, plan]);
  const spots = useMemo(() => (plan ? Array.from({ length: 241 }, (_, i) => plan.at(i / 240)) : []), [plan]);
  const dot = useAnimatedStyle(() => {
    if (!spots.length) return { opacity: 0 };
    const f = Math.max(0, Math.min(239.999, cursor.sv.value * 240)), i = Math.floor(f), p = spots[i]!, q = spots[i + 1]!;
    return { opacity: 1, transform: [{ translateX: p[0] + (q[0] - p[0]) * (f - i) - 7 }, { translateY: p[1] + (q[1] - p[1]) * (f - i) - 7 }] };
  }, [spots]);
  const wide = row ? row.name.length * 7.2 + 14 : 0;
  const sel = useMemo(() => (row && plan ? labelSpot(plan, plan.at(row.apexD), w, H, wide, 20) : null), [row, plan, w, H, wide]);

  return (
    <View>
      <Pressable accessibilityRole="image" accessibilityLabel="Track map, coloured by where you gain and lose. Pick corners from the list above."
        onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))} style={{ height: H }}
        onPress={(e) => {
          // The web build's click carries offsetX, a phone's touch locationX.
          const n = e.nativeEvent as typeof e.nativeEvent & { offsetX?: number; offsetY?: number };
          const x = n.locationX ?? n.offsetX ?? 0, y = n.locationY ?? n.offsetY ?? 0;
          const near = marks.map((m) => ({ r: m.r, q: Math.hypot(m.at[0] - x, m.at[1] - y) })).sort((a, b) => a.q - b.q)[0];
          if (near && near.q < 44) { tap(); onPick(near.r); }
        }}>
        {plan ? (
          <Svg width={w} height={H} pointerEvents="none" fill="none">
            <Path d={planPath(plan, 0, 1)} stroke={colors.raised} strokeWidth={13} strokeLinejoin="round" strokeLinecap="round" />
            {row ? <Path d={planPath(plan, win[0], win[1])} stroke={colors.cyan} strokeOpacity={0.35} strokeWidth={17} strokeLinejoin="round" strokeLinecap="round" /> : null}
            {pieces.map((p, i) => <Path key={i} d={p.d} stroke={HUE[p.kind]} strokeWidth={p.kind === 'loss' ? 6 : p.kind === 'gain' ? 4.5 : 3} strokeLinejoin="round" />)}
            {marks.map((m) => <Circle key={m.r.key} cx={m.at[0]} cy={m.at[1]} r={3.5} fill={colors.bg} stroke={m.r === row ? colors.cyan : colors.text2} strokeWidth={2} />)}
          </Svg>
        ) : null}
        {sel && row ? (
          <View pointerEvents="none" style={{ position: 'absolute', left: sel[0], top: sel[1], width: wide, alignItems: 'center' }}>
            <Strong size={13} numberOfLines={1} maxFontSizeMultiplier={1} style={{ backgroundColor: colors.raised, borderRadius: 4, paddingHorizontal: 6, overflow: 'hidden' }}>{row.name}</Strong>
          </View>
        ) : null}
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: 14, height: 14, borderRadius: 7, backgroundColor: colors.text, borderWidth: 3, borderColor: colors.bg }, dot]} />
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4 }}>
        {([['loss', 'You lose'], ['gain', 'You gain'], ['even', 'Level']] as const).map(([k, label]) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 16, height: k === 'loss' ? 6 : k === 'gain' ? 4 : 3, backgroundColor: HUE[k] }} /><Muted size={13}>{label}</Muted>
          </View>
        ))}
      </View>
    </View>
  );
});
