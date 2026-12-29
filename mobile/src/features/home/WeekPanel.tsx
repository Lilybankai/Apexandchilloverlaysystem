import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { Body, Medium, Muted, Num } from '@/components/ui';
import { useResults } from '@/features/results/data';
import { weekCard } from '@/features/share/cards';
import { ShareButton } from '@/features/share/ShareButton';
import { duration, hhmm } from '@/lib/format';
import { colors } from '@/theme';
import { useWeek } from './useWeek';
import { barHeight, type WeekDay } from './week';

function useCountUp(target: number) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(reduced ? target : 0);
  useEffect(() => {
    if (reduced) { setShown(target); return; }
    const t0 = Date.now();
    let from: number | null = null, raf = 0;
    const step = () => {
      const p = Math.min(1, (Date.now() - t0) / 800);
      setShown((cur) => { from ??= cur; return Math.round(from + (target - from) * (1 - (1 - p) ** 3)); });
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced]);
  return shown;
}

const BAR = 60;
function DayBar({ day, best, index }: { day: WeekDay; best: number; index: number }) {
  const reduced = useReducedMotion();
  const h = barHeight(day.clean, best);
  const grow = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (!reduced) grow.value = withDelay(120 + index * 55, withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
  }, [grow, index, reduced]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: grow.value }] }));
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: BAR, justifyContent: 'flex-end' }}>
        {h > 0
          ? <Animated.View style={[{ height: BAR * h, borderRadius: 3, backgroundColor: day.today ? colors.violet : colors.cyan, transformOrigin: 'bottom' }, style]} />
          : <View style={{ height: 3, backgroundColor: colors.line }} />}
      </View>
      <Muted size={14} numberOfLines={1} maxFontSizeMultiplier={1.1} color={day.today ? colors.text : colors.muted} style={{ textAlign: 'center', marginTop: 5 }}>{day.label}</Muted>
    </View>
  );
}

export function WeekPanel() {
  const { data, week, error, isPending, refetch, dataUpdatedAt } = useWeek();
  const results = useResults().data;
  // The big figure counts up a frame at a time; the card need not be made again for each.
  const card = useMemo(() => (data ? weekCard(data, results, new Date()) : null), [data, results]);
  const count = useCountUp(week?.clean ?? 0);
  const best = Math.max(0, ...(week?.days.map((d) => d.clean) ?? []));
  const idle = week && week.laps === 0;
  return (
    <View style={{ paddingTop: 22, paddingBottom: 18, borderBottomWidth: 1, borderColor: colors.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Medium size={15} color={colors.text2} accessibilityRole="header">Your week</Medium>
        <View style={{ marginVertical: -12, marginRight: -11 }}><ShareButton card={card} /></View>
      </View>
      <View accessible accessibilityLabel={week ? `${week.clean} clean laps, ${duration(week.drivingMs)} driven this week` : isPending ? 'Loading your week' : 'Your week could not be loaded'}
        style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: 2 }}>
        <Num size={104} color={week ? colors.text : colors.lineStrong} maxFontSizeMultiplier={1} style={{ lineHeight: 104 }}>{week ? count : '–'}</Num>
        <Body size={17} color={colors.text2} style={{ flex: 1, paddingBottom: 12 }}>
          {week ? `clean ${week.clean === 1 ? 'lap' : 'laps'}\n${idle ? 'nothing driven yet' : `${duration(week.drivingMs)} driven`}` : isPending ? 'Loading' : ''}
        </Body>
      </View>
      {week ? (
        <View accessible accessibilityRole="image" accessibilityLabel={`Clean laps each day, Monday to Sunday: ${week.days.map((d) => d.clean).join(', ')}`}
          style={{ flexDirection: 'row', gap: 9, marginTop: 14 }}>
          {week.days.map((d, i) => <DayBar key={d.key} day={d} best={best} index={i} />)}
        </View>
      ) : null}
      {idle ? <Body color={colors.text2} style={{ marginTop: 14 }}>Drive with Apex open on your PC and your laps show up here.</Body> : null}
      {error ? (
        <Pressable accessibilityRole="button" onPress={() => void refetch()} style={{ minHeight: 44, justifyContent: 'center', marginTop: 6 }}>
          <Muted color={colors.amber}>{week ? `Last updated ${hhmm(new Date(dataUpdatedAt))}. Tap to try again.` : `Your week could not be loaded. Tap to try again.`}</Muted>
        </Pressable>
      ) : null}
    </View>
  );
}
