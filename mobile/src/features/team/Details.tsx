/** Tyres and timing from the design, and what else the PC's pit wall has that is worth having away from it. */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Line, Path, Polyline } from 'react-native-svg';
import { Bar, Body, LiveDot, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { known, lapTime } from '@/lib/format';
import { colors } from '@/theme';
import {
  classColor, CORNERS, fitTrack, gapText, gapTo, meOf, rainLine, timingRows, tyreRuns, tyreWindow,
  type History, type MapCar, type Payload, type Row, type Setup, type Shape, type Weather,
} from './model';
import { H2, Wrap } from './parts';

const deg = (n: number | undefined) => (known(n) ? `${Math.round(n)}°` : '–');
const lap = (sec: number | null | undefined) => lapTime(known(sec) ? sec * 1000 : null);
const wearColor = (w: number | null) => (w === null ? colors.muted : w > 0.5 ? colors.text : w > 0.25 ? colors.amber : colors.red);

export function Tyres({ p }: { p: Payload }) {
  const [open, setOpen] = useState<number | null>(null);
  const { width } = useWindowDimensions();
  const t = open === null ? null : p.car?.tyres?.[CORNERS[open]![0]];
  const win = t ? tyreWindow(t) : null;
  const cliff = p.tyrePlan?.lapsTo25;
  if (!p.car?.tyres) return <><H2>Tyre life left</H2><Muted>No tyre data from the car yet.</Muted></>;
  return (
    <View>
      <H2>Tyre life left</H2>
      <View style={{ flexDirection: 'row', gap: 8, marginHorizontal: -6 }}>
        {CORNERS.map(([key, short, long], i) => {
          const w = p.car!.tyres![key]?.wear, v = known(w) ? w : null, c = wearColor(v), on = open === i;
          return (
            <Pressable key={key} accessibilityRole="button" accessibilityState={{ expanded: on }} accessibilityLabel={`${long} tyre, ${v === null ? 'unknown' : `${Math.round(v * 100)}% left`}`}
              onPress={() => { tap(); setOpen(on ? null : i); }}
              style={{ flex: 1, padding: 6, borderRadius: 6, backgroundColor: on ? colors.raised : 'transparent' }}>
              <Body>{short}</Body>
              <Num size={width < 360 ? 24 : 30} color={c} maxFontSizeMultiplier={1.1} numberOfLines={1}>{v === null ? '–' : `${Math.round(v * 100)}%`}</Num>
              <View style={{ marginTop: 6 }}><Bar height={6} value={v ?? 0} color={c} /></View>
            </Pressable>
          );
        })}
      </View>
      {t && open !== null ? (
        <View style={{ marginTop: 10, padding: 14, borderRadius: 6, backgroundColor: colors.raised, gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Strong size={16}>{CORNERS[open]![2]}</Strong>
            {win ? <Medium size={15} color={win === 'in' ? colors.green : colors.amber}>{win === 'in' ? 'In its window' : win === 'cold' ? 'Too cold' : 'Too hot'}</Medium> : null}
          </View>
          <Facts items={[
            ['Inner, middle, outer', [t.innerC, t.middleC, t.outerC].some(known) ? `${deg(t.innerC)}  ${deg(t.middleC)}  ${deg(t.outerC)}` : deg(t.tempC)],
            ['Pressure', known(t.pressureKpa) ? `${Math.round(t.pressureKpa)} kPa` : '–'], ['Brake', known(t.brakeTempC) ? `${Math.round(t.brakeTempC)}°` : '–'], ['Compound', t.compound || '–'],
          ]} />
        </View>
      ) : <Muted size={14} style={{ marginTop: 8 }}>{known(cliff) ? `About ${Math.round(cliff)} laps until the worst one is down to 25%. ` : ''}Tap a tyre for temperatures.</Muted>}
    </View>
  );
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <View>{items.map(([k, v]) => (
      <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4 }}>
        <Muted style={{ flexShrink: 1 }}>{k}</Muted><Medium size={15}>{v}</Medium>
      </View>
    ))}</View>
  );
}

export function Timing({ rows, full }: { rows: Row[]; full: boolean }) {
  const me = meOf(rows);
  const list = timingRows(rows, full);
  if (!list.length) return <Muted style={{ paddingVertical: 16 }}>The timing list fills as cars appear.</Muted>;
  return (
    <View>{list.map((r, i) => {
      const us = r === me, c = us ? colors.cyan : r.retired ? colors.faint : colors.text;
      const p = full ? r.position : r.classPosition;
      const right = us ? lap(r.lastLapSec) : r.retired ? 'Out' : me ? gapText(gapTo(r, me), true) : lap(r.lastLapSec);
      return (
        <View key={r.slotId} accessible accessibilityLabel={`${known(p) ? `P${p}, ` : ''}number ${r.carNumber}, ${r.driverName}, ${us ? `last lap ${right}` : right}${r.inPit ? ', in the pits' : ''}`}
          style={{ flexDirection: 'row', alignItems: 'center', minHeight: 36, gap: 8, borderTopWidth: i ? 1 : 0, borderColor: colors.raised }}>
          <Medium size={17} color={c} style={{ width: 26 }}>{known(p) ? p : '–'}</Medium>
          {full ? <View style={{ width: 4, height: 18, backgroundColor: classColor(r.carClass) }} /> : null}
          <Medium size={17} color={c} style={{ width: 48 }} numberOfLines={1}>#{r.carNumber || '–'}</Medium>
          <Medium size={17} color={c} numberOfLines={1} style={{ flex: 1 }}>{r.driverName || 'Driver'}</Medium>
          {r.penalties && r.penalties > 0 && !r.retired ? <Strong size={13} color={colors.amber}>{r.penaltyKind === 'drive-through' ? 'DT' : r.penaltyKind === 'stop-go' ? 'SG' : 'PEN'}</Strong> : null}
          {r.inPit && !r.retired ? <Strong size={13} color={colors.cyan}>PIT</Strong> : null}
          <Num size={17} color={c} style={{ minWidth: 58, textAlign: 'right' }}>{right}</Num>
        </View>
      );
    })}</View>
  );
}

const SKY: Record<string, string> = { clear: 'Clear', partlyCloudy: 'Part cloud', overcast: 'Overcast', lightRain: 'Light rain', rain: 'Rain', storm: 'Storm' };
export function WeatherCard({ w }: { w: Weather | null | undefined }) {
  if (!w) return <><H2>Weather</H2><Muted>No weather from this car.</Muted></>;
  const line = rainLine(w), trend = w.trackTrend === 'drying' ? ', drying' : w.trackTrend === 'wetting' ? ', getting wetter' : '';
  const slots = (w.forecast ?? []).slice(0, 5);
  const cond = w.trackCondition ? w.trackCondition[0]!.toUpperCase() + w.trackCondition.slice(1).toLowerCase() : null;
  return (
    <View>
      <H2>Weather</H2>
      {line ? <Strong>{line}</Strong> : null}
      <Muted style={{ marginTop: 2 }}>{[cond ? `${cond} track${trend}` : null, known(w.trackTempC) ? `track ${deg(w.trackTempC)}` : null, known(w.ambientTempC) ? `air ${deg(w.ambientTempC)}` : null].filter(Boolean).join(', ')}</Muted>
      {slots.length ? (
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
          {slots.map((f, i) => {
            const c = known(f.rainChance) ? Math.max(0, Math.min(1, f.rainChance)) : null;
            return (
              <View key={i} style={{ flex: 1 }}>
                <Muted size={13} numberOfLines={1}>{f.label || (f.minutesAhead === 0 ? 'Now' : known(f.minutesAhead) ? `+${f.minutesAhead} min` : '–')}</Muted>
                <View style={{ height: 44, justifyContent: 'flex-end', backgroundColor: colors.raised, marginVertical: 5 }}><View style={{ height: 44 * (c ?? 0), backgroundColor: (c ?? 0) >= 0.5 ? colors.cyan : colors.faint }} /></View>
                <Strong size={15}>{c === null ? '–' : `${Math.round(c * 100)}%`}</Strong>
                <Muted size={12} numberOfLines={2}>{SKY[f.sky ?? ''] ?? ''}</Muted>
              </View>
            );
          })}
        </View>
      ) : <Muted style={{ marginTop: 6 }}>This sim gives no forecast.</Muted>}
    </View>
  );
}

function Dot({ x, y, color, us, dim }: { x: number; y: number; color: string; us: boolean; dim: boolean }) {
  const tx = useSharedValue(x), ty = useSharedValue(y), size = us ? 16 : 9;
  // Reads land once a second: glide between them on the UI thread. A long way in one step is a jump, not driving.
  useEffect(() => {
    const far = Math.hypot(x - tx.value, y - ty.value) > 60, o = { duration: far ? 0 : 1000, easing: Easing.linear };
    tx.value = withTiming(x, o); ty.value = withTiming(y, o);
  }, [x, y, tx, ty]);
  const st = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value - size / 2 }, { translateY: ty.value - size / 2 }] }));
  return <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: size, height: size, borderRadius: size / 2, backgroundColor: us ? '#fff' : color, borderWidth: us ? 3 : 0, borderColor: colors.cyan, opacity: dim ? 0.35 : 1 }, st]} />;
}
const H = 220;
export function TrackMap({ p, shape }: { p: Payload; shape: Shape | null }) {
  const [w, setW] = useState(0);
  const pts = shape?.points && shape.points.length >= 8 ? shape.points : null;
  const fit = useMemo(() => (pts && w ? fitTrack(pts, w, H) : null), [pts, w]);
  const me = meOf(p.standings);
  const cls = new Map((p.standings ?? []).map((r) => [r.slotId, r.carClass]));
  const cars: MapCar[] = p.trackMap?.cars ?? [];
  const learning = p.trackMap && !p.trackMap.ready && known(p.trackMap.progress) ? Math.round(p.trackMap.progress * 100) : null;
  const isMe = (c: MapCar) => (me ? c.slotId === me.slotId : !!c.isPlayer);
  return (
    <View>
      <H2>On track</H2>
      <View onLayout={(e) => setW(Math.round(e.nativeEvent.layout.width))} accessible accessibilityLabel={`Track map with ${cars.length} cars`} style={{ height: pts ? H : undefined }}>
        {fit ? (
          <>
            <Svg width={w} height={H} style={{ position: 'absolute' }}>
              <Path d={fit.path} stroke={colors.line} strokeWidth={9} strokeLinejoin="round" fill="none" />
              <Path d={fit.path} stroke={colors.faint} strokeWidth={1.5} strokeLinejoin="round" fill="none" />
              <Tick fit={fit} f={0} long />
              {(p.trackMap?.sectors ?? []).filter((f) => f > 0.02 && f < 0.98).map((f) => <Tick key={f} fit={fit} f={f} />)}
            </Svg>
            {[...cars].sort((a, b) => Number(isMe(a)) - Number(isMe(b))).map((c) => { const xy = fit.car(c); return xy ? <Dot key={c.slotId} x={xy[0]} y={xy[1]} color={classColor(cls.get(c.slotId))} us={isMe(c)} dim={!!c.inPit} /> : null; })}
          </>
        ) : pts ? null : <Muted>{learning ? `Learning the track, ${learning}% so far.` : 'The map arrives once the driver has done a lap here.'}</Muted>}
      </View>
      {pts ? <Legend rows={p.standings ?? []} /> : null}
    </View>
  );
}
function Tick({ fit, f, long }: { fit: ReturnType<typeof fitTrack>; f: number; long?: boolean }) {
  const [x, y] = fit.onPath(f), a = fit.onPath(f - 0.004), b = fit.onPath(f + 0.004);
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = long ? 9 : 7, nx = ((b[1] - a[1]) / l) * k, ny = (-(b[0] - a[0]) / l) * k;
  return <Line x1={x - nx} y1={y - ny} x2={x + nx} y2={y + ny} stroke={long ? colors.text : colors.muted} strokeWidth={long ? 3 : 1} />;
}
const Legend = ({ rows }: { rows: Row[] }) => (
  <Wrap>
    <Key color="#fff" label="Your car" />
    {[...new Set(rows.map((r) => r.carClass).filter(Boolean))].map((c) => <Key key={c} color={classColor(c)} label={c!} />)}
  </Wrap>
);
const Key = ({ color, label }: { color: string; label: string }) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginRight: 8 }}><LiveDot color={color} /><Muted size={14}>{label}</Muted></View>;

export function SetupCard({ s, source }: { s: Setup | undefined; source?: string }) {
  return (
    <View>
      <H2>Setup on the car</H2>
      {!s ? <Muted>{source && source !== 'lmu' ? 'Le Mans Ultimate only for now.' : 'Nothing reported yet. It shows once the driver is in the car on the latest Apex.'}</Muted> : (
        <>
          <Strong>{s.name || 'Unnamed setup'}</Strong>
          {s.car ? <Muted>{s.car}</Muted> : null}
          {s.edited ? (
            <View style={{ marginTop: 8 }}>
              <Medium color={colors.amber}>Changed since it was saved</Medium>
              {(s.changes ?? []).map((c) => <Muted key={c.label} style={{ marginTop: 2 }}>{c.label}: {c.from} to {c.to}</Muted>)}
              {known(s.moreChanges) && s.moreChanges > 0 ? <Muted style={{ marginTop: 2 }}>and {s.moreChanges} more</Muted> : null}
            </View>
          ) : null}
          <View style={{ marginTop: 6 }}><Facts items={(s.key ?? []).map((k) => [k.label, String(k.value)])} /></View>
        </>
      )}
    </View>
  );
}

export function RaceSoFar({ p, history }: { p: Payload; history: History | null }) {
  const slot = meOf(p.standings)?.slotId ?? null;
  const runs = useMemo(() => tyreRuns(history, slot).reverse(), [history, slot]);
  const laps = useMemo(() => ((history?.cars?.find((c) => c.slotId === slot) ?? history?.cars?.find((c) => c.isPlayer))?.laps ?? []).slice(-40), [history, slot]);
  const c = p.car;
  return (
    <View>
      <H2>Race so far</H2>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {([['Last lap', lap(c?.lap?.last)], ['Best lap', lap(c?.lap?.best)], ['Stops', known(c?.pitStops) ? String(c.pitStops) : '–']] as const).map(([k, v], i) => (
          <View key={k} style={{ flex: i === 2 ? 0.6 : 1 }}><Muted size={14}>{k}</Muted><Num size={22} numberOfLines={1} adjustsFontSizeToFit>{v}</Num></View>
        ))}
      </View>
      <LapLine secs={laps.map((l) => l.lastSec ?? null)} />
      {runs.length ? (
        <View style={{ marginTop: 8 }}>{runs.map((r) => (
          <View key={r.from} style={{ flexDirection: 'row', gap: 12, paddingVertical: 8, borderTopWidth: 1, borderColor: colors.line }}>
            <Medium style={{ flex: 1 }}>{r.now ? 'These tyres' : `Laps ${r.from} to ${r.to}`}</Medium>
            <Muted>{r.laps} {r.laps === 1 ? 'lap' : 'laps'}</Muted>
            <Muted style={{ minWidth: 100, textAlign: 'right' }}>{r.bestSec ? `best ${lap(r.bestSec)}` : ''}</Muted>
          </View>
        ))}</View>
      ) : <Muted style={{ marginTop: 8 }}>Laps and tyre sets fill in as the race goes on.</Muted>}
    </View>
  );
}
/** Recent lap times. Stops and offs are clipped so the shape of the pace stays readable. */
function LapLine({ secs }: { secs: (number | null)[] }) {
  const [w, setW] = useState(0);
  const h = 64, good = secs.filter((s): s is number => s !== null && s > 0).sort((a, b) => a - b);
  if (good.length < 4) return null;
  const lo = good[0]!, mid = good[Math.floor(good.length / 2)]!, hi = Math.max(lo + 1, mid + (mid - lo) * 1.6);
  const x = (i: number) => 4 + (i / Math.max(1, secs.length - 1)) * (w - 8), y = (s: number) => h - 6 - ((Math.min(s, hi) - lo) / (hi - lo)) * (h - 12);
  return (
    <View style={{ marginTop: 10 }} onLayout={(e) => setW(e.nativeEvent.layout.width)} accessible accessibilityLabel={`Lap times for the last ${secs.length} laps`}>
      {w ? (
        <Svg width={w} height={h}>
          <Polyline points={secs.map((s, i) => (s ? `${x(i).toFixed(1)},${y(s).toFixed(1)}` : '')).filter(Boolean).join(' ')} stroke={colors.cyan} strokeWidth={2} fill="none" strokeLinejoin="round" />
          {secs.map((s, i) => (s && s > hi ? <Circle key={i} cx={x(i)} cy={y(s)} r={4} fill={colors.amber} /> : null))}
        </Svg>
      ) : <View style={{ height: h }} />}
      <Muted size={13}>Last {secs.length} laps, slower is higher. Dots are laps lost to a stop or an off.</Muted>
    </View>
  );
}
