import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Logo } from '@/components/Logo';
import { RacingLine } from '@/components/RacingLine';
import { GradientCard, Icon, icons, LinkRow, LiveDot, Medium, Muted, Num, Screen, Strong, tap } from '@/components/ui';
import { useCompeteSummary } from '@/features/compete/summary';
import { useReviewSummary } from '@/features/review/summary';
import { useSetupsSummary } from '@/features/setups/summary';
import { useTeamSummary, type Summary as TeamSummary } from '@/features/team/summary';
import { setBadge, type TabKey } from '@/lib/badges';
import { useMyPcs, type Pc } from '@/lib/companion';
import { ago, gap, ordinal } from '@/lib/format';
import { colors, gutter, radius } from '@/theme';
import { pcLine } from './pc-line';
import { WeekPanel } from './WeekPanel';

const Enter = ({ i, children }: { i: number; children: ReactNode }) => (
  <Animated.View entering={FadeInDown.duration(420).delay(60 + i * 70)}>{children}</Animated.View>
);

function HeaderButton({ d, label, href }: { d: string; label: string; href: '/alerts' | '/account' }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { tap(); router.push(href); }}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Icon d={d} size={24} />
    </Pressable>
  );
}

function RaceStrip({ team }: { team: TeamSummary }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${team.line}. ${team.headline}${team.clock ? `, ${team.clock}` : ''}`}
      onPress={() => { tap(); router.navigate('/team'); }} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1, marginBottom: 4 })}>
      <GradientCard style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 18 }}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <LiveDot color="#fff" />
            <Medium size={15} color="#fff" style={{ flexShrink: 1 }}>{team.line}</Medium>
          </View>
          <Num size={28} color="#fff" style={{ marginTop: 2 }}>{team.headline}</Num>
        </View>
        {team.clock ? <Num size={42} color="#fff" maxFontSizeMultiplier={1.1}>{team.clock}</Num> : null}
      </GradientCard>
    </Pressable>
  );
}

/** Polls only while Home is on screen: this is unmounted when it is not. */
function PcPoll({ onPcs }: { onPcs: (p: Pc[] | null) => void }) {
  const { data, error } = useMyPcs();
  useEffect(() => { onPcs(error && !data ? null : data ?? null); }, [data, error, onPcs]);
  return null;
}
function PcStatus() {
  const focused = useIsFocused();
  const [pcs, setPcs] = useState<Pc[] | null>(null);
  const line = pcs ? pcLine(pcs, ago) : null;
  return (
    <>
      {focused ? <PcPoll onPcs={setPcs} /> : null}
      {line ? (
        <Enter i={0}><Pressable accessibilityRole="button" accessibilityLabel={`${line.title}. ${line.sub}`} onPress={() => { tap(); router.push('/pc'); }}
          style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.6 : 1 })}>
          <LiveDot color={line.online ? colors.green : colors.faint} />
          <View style={{ flex: 1, paddingVertical: 6 }}>
            <Medium size={15}>{line.title}</Medium>
            <Muted size={14} color={colors.text2}>{line.sub}</Muted>
          </View>
          <Icon d={icons.chevron} size={16} color={colors.muted} />
        </Pressable></Enter>
      ) : null}
    </>
  );
}

const TOOLS = [
  { label: 'My PC', href: '/pc', icon: icons.pc },
  { label: 'Results', href: '/results', icon: icons.flag },
  { label: 'My stats', href: '/stats', icon: icons.person },
  { label: 'Fuel', a11y: 'Fuel calculator', href: '/fuel', icon: icons.fuel },
] as const;
function Tools() {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
      {TOOLS.map((t) => (
        <Pressable key={t.href} accessibilityRole="button" accessibilityLabel={'a11y' in t ? t.a11y : t.label} onPress={() => { tap(); router.push(t.href); }}
          style={({ pressed }) => ({ flex: 1, minHeight: 72, alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, opacity: pressed ? 0.7 : 1 })}>
          <Icon d={t.icon} size={20} color={colors.cyan} />
          <Strong size={14} numberOfLines={1} maxFontSizeMultiplier={1.1}>{t.label}</Strong>
        </Pressable>
      ))}
    </View>
  );
}

export function HomeScreen() {
  const qc = useQueryClient();
  const team = useTeamSummary(), review = useReviewSummary(), setups = useSetupsSummary(), compete = useCompeteSummary();
  const [refreshing, setRefreshing] = useState(false);
  const live = team?.live ? team : null;

  const badges: Record<TabKey, string | null> = {
    index: live ? 'Live' : null,
    team: live?.position && live.position > 0 ? `P${live.position}` : null,
    review: review?.isNew ? '1 new' : null,
    compete: compete?.boardRank && compete.boardRank > 0 ? ordinal(compete.boardRank) : null,
    setups: setups && setups.newCount > 0 ? `${setups.newCount} new` : null,
  };
  useEffect(() => { (Object.keys(badges) as TabKey[]).forEach((k) => setBadge(k, badges[k])); });
  // Signing out must not leave the last person's badges for the next one.
  useEffect(() => () => (['index', 'team', 'review', 'compete', 'setups'] as TabKey[]).forEach((k) => setBadge(k, null)), []);

  const refresh = async () => {
    setRefreshing(true);
    try { await qc.refetchQueries({ type: 'active' }); } finally { setRefreshing(false); }
  };
  const race = compete?.nextRace ?? null;
  return (
    <Screen background={<RacingLine />} onRefresh={() => void refresh()} refreshing={refreshing}
      header={
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, paddingBottom: 8, paddingLeft: gutter, paddingRight: 10 }}>
          <Logo height={30} />
          <View style={{ flexDirection: 'row' }}>
            <HeaderButton d={icons.bell} label="Choose your alerts" href="/alerts" />
            <HeaderButton d={icons.person} label="Your account" href="/account" />
          </View>
        </View>
      }>
      {live ? <Enter i={0}><RaceStrip team={live} /></Enter> : null}
      <PcStatus />
      <Enter i={1}><WeekPanel /></Enter>
      {review ? (
        <Enter i={2}><LinkRow title={review.title} sub={review.sub} onPress={() => router.navigate(review.href)}
          right={<Num color={review.gapMs > 0 ? colors.red : colors.green}>{gap(review.gapMs)}</Num>} /></Enter>
      ) : null}
      {setups ? (
        <Enter i={3}><LinkRow title={setups.title} sub={setups.sub} onPress={() => router.navigate('/setups')}
          right={setups.rating ? <Num color={colors.cyan}>{setups.rating.toFixed(1)}</Num> : undefined} /></Enter>
      ) : null}
      {race ? (
        <Enter i={4}><LinkRow title={race.title} sub={race.sub} right={race.when} onPress={() => router.navigate('/compete/schedule')} /></Enter>
      ) : null}
      <Enter i={5}><Tools /></Enter>
    </Screen>
  );
}
