import { memo, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, View, type AccessibilityActionEvent } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { ClipPath, Defs, G, Path, Rect } from 'react-native-svg';
import { Muted, Num, Strong } from '@/components/ui';
import { gap } from '@/lib/format';
import { colors } from '@/theme';
import { curve, deltaAt, readAt, type Channel, type Comparison, type Reading } from './compare.ts';
import { useCursorAt, type Cursor } from './cursor';

const H = 138, GRID = '#1d2536';
type Props = { c: Comparison; channel: Channel; win: [number, number]; from: number; who: string; cursor: Cursor };

/** Two laps over the same stretch of road: theirs grey, mine cyan. Drag to read both. */
export function TraceChart({ c, channel, win, from, who, cursor }: Props) {
  const [w, setW] = useState(0);
  const [a, b] = win;
  const box = useRef({ w: 0, a, b, x: 0 });
  box.current = { ...box.current, w, a, b };
  const pan = useMemo(() => {
    const go = (x: number) => { const q = box.current; if (q.w) cursor.set(q.a + (q.b - q.a) * Math.max(0, Math.min(1, x / q.w))); };
    let sideways = false;
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: (e) => { sideways = false; box.current.x = e.nativeEvent.locationX; go(box.current.x); },
      onPanResponderMove: (_e, g) => { if (Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy)) sideways = true; if (sideways) go(box.current.x + g.dx); },
      // A drag up or down belongs to the page.
      onPanResponderTerminationRequest: () => !sideways,
      onShouldBlockNativeResponder: () => false,
    });
  }, [cursor]);
  const line = useAnimatedStyle(() => ({ transform: [{ translateX: w * Math.max(0, Math.min(1, (cursor.sv.value - a) / (b - a))) - 1 }] }), [w, a, b]);
  const step = (e: AccessibilityActionEvent) => cursor.set(Math.max(a, Math.min(b, cursor.get() + ((b - a) / 20) * (e.nativeEvent.actionName === 'increment' ? 1 : -1))));

  return (
    <View accessible accessibilityRole="adjustable" accessibilityLabel={`${LABEL[channel]} trace, you against ${who}`} accessibilityHint="Swipe up or down to move along the road"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]} onAccessibilityAction={step}
      onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))} {...pan.panHandlers}
      style={[{ height: H, marginTop: 8 }, Platform.OS === 'web' && ({ touchAction: 'pan-y', cursor: 'ew-resize' } as object)]}>
      {w > 0 ? <Lines c={c} channel={channel} a={a} b={b} from={from} w={w} /> : null}
      <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, width: 2, backgroundColor: colors.text, opacity: 0.55 }, line]} />
    </View>
  );
}
export const LABEL: Record<Channel, string> = { speed: 'Speed', pedals: 'Pedals', gear: 'Gear', delta: 'Gap' };

const Lines = memo(function Lines({ c, channel, a, b, from, w }: { c: Comparison; channel: Channel; a: number; b: number; from: number; w: number }) {
  const p = useMemo(() => {
    const win: [number, number] = [a, b];
    const me = (d: number) => readAt(c.mine, c.me.data, d), them = (d: number) => readAt(c.theirs, c.them.data, d);
    const pair = (k: keyof Reading, y: (v: number) => number, stepped = false) => ({ me: curve((d) => me(d)[k], win, w, y, stepped), them: curve((d) => them(d)[k], win, w, y, stepped) });
    const range = (read: (d: number) => (number | null)[]) => {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i <= 120; i++) for (const v of read(a + ((b - a) * i) / 120)) if (v !== null) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      return [lo, hi] as const;
    };
    if (channel === 'speed') {
      const [lo, hi] = range((d) => [me(d).speed, them(d).speed]);
      return { sets: [pair('speed', (v) => 10 + (H - 24) * (1 - (v - lo) / Math.max(20, hi - lo)))] };
    }
    if (channel === 'pedals') return { sets: [pair('throttle', (v) => 62 - 54 * v), pair('brake', (v) => 132 - 54 * v)] };
    if (channel === 'gear') {
      const [lo, hi] = range((d) => [me(d).gear, them(d).gear]);
      return { sets: [pair('gear', (v) => 14 + (H - 28) * (1 - (v - lo) / Math.max(1, hi - lo)), true)] };
    }
    const base = deltaAt(c, from);
    const [lo, hi] = range((d) => [deltaAt(c, d) - base, 0]);
    const y = (v: number) => 12 + (H - 24) * (1 - (v - lo) / Math.max(0.02, hi - lo));
    const s = curve((d) => deltaAt(c, d) - base, win, w, y);
    return { sets: [], delta: { s, zero: y(0) } };
  }, [c, channel, a, b, from, w]);
  const ticks = b - a > 0.99 ? c.rows.map((r) => { const x = (r.apexD * w).toFixed(1); return `M${x} ${H - 6}V${H}`; }).join('') : '';
  const empty = p.sets.length > 0 && !p.sets.some((s) => s.me || s.them);
  return (
    <>
      <Svg width={w} height={H} pointerEvents="none">
        <Path d={channel === 'pedals' ? `M0 8H${w}M0 62H${w}M0 78H${w}M0 132H${w}` : `M0 34H${w}M0 74H${w}M0 114H${w}`} stroke={GRID} />
        {ticks ? <Path d={ticks} stroke={colors.faint} strokeWidth={2} /> : null}
        {p.sets.map((s, i) => (
          <G key={i} fill="none" strokeLinejoin="round">
            {s.them ? <Path d={s.them} stroke={colors.text2} strokeWidth={2.5} /> : null}
            {s.me ? <Path d={s.me} stroke={colors.cyan} strokeWidth={3} /> : null}
          </G>
        ))}
        {p.delta ? (
          <>
            <Defs>
              <ClipPath id="rvUp"><Rect x={0} y={0} width={w} height={p.delta.zero} /></ClipPath>
              <ClipPath id="rvDn"><Rect x={0} y={p.delta.zero} width={w} height={Math.max(0, H - p.delta.zero)} /></ClipPath>
            </Defs>
            <Path d={`${p.delta.s}L${w} ${p.delta.zero}L0 ${p.delta.zero}Z`} fill={colors.red} fillOpacity={0.28} clipPath="url(#rvUp)" />
            <Path d={`${p.delta.s}L${w} ${p.delta.zero}L0 ${p.delta.zero}Z`} fill={colors.green} fillOpacity={0.28} clipPath="url(#rvDn)" />
            <Path d={`M0 ${p.delta.zero}H${w}`} stroke={colors.faint} />
            <Path d={p.delta.s} stroke={colors.text} strokeWidth={2.5} fill="none" strokeLinejoin="round" />
          </>
        ) : null}
      </Svg>
      {channel === 'pedals' ? <><Muted size={12} style={{ position: 'absolute', left: 0, top: 20 }}>Throttle</Muted><Muted size={12} style={{ position: 'absolute', left: 0, top: 90 }}>Brake</Muted></> : null}
      {empty ? <Muted style={{ position: 'absolute', top: 56, left: 0, right: 0, textAlign: 'center' }}>These laps have no {LABEL[channel].toLowerCase()} recorded.</Muted> : null}
    </>
  );
});

const pct = (v: number | null) => (v === null ? '–' : `${Math.round(v * 100)}`);
const say = (r: Reading, ch: Channel) => (ch === 'speed' ? (r.speed === null ? '–' : String(Math.round(r.speed))) : ch === 'gear' ? (r.gear === null ? '–' : r.gear === 0 ? 'N' : r.gear < 0 ? 'R' : String(r.gear)) : `${pct(r.throttle)} / ${pct(r.brake)}`);
const UNIT: Record<Channel, string> = { speed: 'km/h', pedals: '%', gear: 'gear', delta: '' };

/** Both values under the cursor. */
export function Readout({ c, channel, from, who, cursor }: Omit<Props, 'win'>) {
  const d = useCursorAt(cursor);
  const metres = `${Math.round(d * c.lengthM).toLocaleString('en-GB')} m`;
  const dt = (deltaAt(c, d) - deltaAt(c, from)) * 1000;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 12, minHeight: 26, marginTop: 6 }}>
      {channel === 'delta'
        ? <Num size={18} color={dt > 0.5 ? colors.red : dt < -0.5 ? colors.green : colors.text}>{gap(Math.round(dt))}</Num>
        : <>
          <Strong size={15} color={colors.cyan}>You <Num size={18} color={colors.cyan}>{say(readAt(c.mine, c.me.data, d), channel)}</Num></Strong>
          <Strong size={15} color={colors.text2}>{who} <Num size={18} color={colors.text2}>{say(readAt(c.theirs, c.them.data, d), channel)}</Num></Strong>
          <Muted size={13}>{UNIT[channel]}</Muted>
        </>}
      <Muted size={13} style={{ marginLeft: 'auto' }}>{metres}</Muted>
    </View>
  );
}
