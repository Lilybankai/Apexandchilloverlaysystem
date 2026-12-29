/** Small pieces the planner's screens share. */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Icon, Medium, Muted, tap, Title } from '@/components/ui';
import { colors, gutter } from '@/theme';
import { HOUR, type Bundle, type Cover } from './planner-calc';

/** Tablets, and a phone on its side: two columns instead of one stretched one. */
export const useWide = () => useWindowDimensions().width >= 760;
export function Frame({ children }: { children: ReactNode }) {
  return <View style={{ width: '100%', maxWidth: useWide() ? 1120 : 680, alignSelf: 'center' }}>{children}</View>;
}
/** Side by side when there is room, one after the other when not. */
export function Columns({ left, right }: { left: ReactNode; right: ReactNode }) {
  const wide = useWide();
  return <View style={{ flexDirection: wide ? 'row' : 'column', columnGap: 12 }}><View style={wide && { flex: 1 }}>{left}</View><View style={wide && { flex: 1 }}>{right}</View></View>;
}

export const toPlan = () => router.dismissTo('/team/stints');
export function PlanHead({ title, sub }: { title: string; sub?: string }) {
  return (
    <View style={{ paddingHorizontal: gutter, paddingTop: 6, paddingBottom: 10 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to the stint plan" hitSlop={8} onPress={() => { tap(); toPlan(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, alignSelf: 'flex-start' }}>
        <Icon d="m15 5-7 7 7 7" size={18} color={colors.cyan} width={2.5} /><Medium color={colors.cyan}>Stint plan</Medium>
      </Pressable>
      <Title>{title}</Title>
      {sub ? <Muted style={{ marginTop: 4 }}>{sub}</Muted> : null}
    </View>
  );
}
/** `?event=` in an alert's link picks that race. */
export function useLinkedEvent(ids: string[], pick: (id: string) => void) {
  const { event } = useLocalSearchParams<{ event?: string }>(), found = !!event && ids.includes(event);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (found) pick(event!); }, [event, found]);
}

export const MAYBE = '#4a3a86';
export const COVER = { ok: '#1d5a78', thin: colors.amber, gap: colors.red } as const;
/** One block an hour: enough drivers, only with a maybe, or too few. */
export function CoverLine({ cover, height = 12 }: { cover: Cover[]; height?: number }) {
  return <View style={{ flex: 1, height, flexDirection: 'row', gap: 1 }}>{cover.map((c) => <View key={c.hour} style={{ flex: 1, backgroundColor: COVER[c.level] }} />)}</View>;
}
export const hasSaid = (b: Bundle, driver: string) => b.availability.some((a) => a.driver_id === driver);
/** The part of the race that is gone, 0 to 1. */
export const gone = (cover: Cover[], now: number) => (cover.length ? (now - cover[0]!.at) / (cover.length * HOUR) : 0);
