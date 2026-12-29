import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { BackHeader, Bar, Body, Button, Empty, Loading, Medium, Muted, Num, Pill, Screen, Segments, Strong, tap } from '@/components/ui';
import { pbCard } from '@/features/share/cards';
import { ShareButton } from '@/features/share/ShareButton';
import { className, simName, trackName } from '@/features/results/names';
import { errorText } from '@/lib/data';
import { dayLabel, duration, hhmm, lapTime } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { useActivity, useBests, useSessions } from './data';
import { bestsByTrack, between, bounds, clean, heat, inSim, monthOf, rank, shortDay, simsIn, totals, utcDay, weekStreak, type ActivityRow, type BestGroup, type HeatCell, type RangeKey, type Ranked } from './model';

const RANGES: { key: RangeKey; label: string }[] = [{ key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }, { key: 'year', label: 'Year' }, { key: 'all', label: 'All' }];
const WORDS: Record<RangeKey, { now: string; before: string }> = {
  week: { now: 'in the last 7 days', before: 'the 7 days before' }, month: { now: 'in the last 30 days', before: 'the 30 days before' },
  year: { now: 'in the last 12 months', before: 'the 12 months before' }, all: { now: 'since you started with Apex', before: '' },
};
const n0 = (n: number) => Math.round(n).toLocaleString('en-GB');
const plural = (n: number, one: string, many = `${one}s`) => `${n0(n)} ${n === 1 ? one : many}`;

export function Section({ title, sub }: { title: string; sub?: string }) {
  return (
    <View style={{ marginTop: 30, marginBottom: 8 }}>
      <Num size={22} accessibilityRole="header">{title}</Num>
      {sub ? <Muted size={14}>{sub}</Muted> : null}
    </View>
  );
}
function Figure({ value, unit, label }: { value: string; unit?: string; label: string }) {
  const { width } = useWindowDimensions();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}${unit ? ` ${unit}` : ''}`} style={{ flex: 1 }}>
      <Num size={width < 360 || value.length > 5 ? 23 : 28} maxFontSizeMultiplier={1.1} numberOfLines={1} adjustsFontSizeToFit>{value}{unit ? <Num size={16} color={colors.text2}>{` ${unit}`}</Num> : null}</Num>
      <Muted size={14}>{label}</Muted>
    </View>
  );
}

const HEAT = [colors.raised, '#114a66', '#17709a', '#1f98cb', colors.cyan] as const;
function HeatStrip({ rows, today }: { rows: ActivityRow[]; today: string }) {
  const { width } = useWindowDimensions();
  const w = Math.min(width, 640) - gutter * 2, gap = 4;
  const weeks = Math.max(12, Math.min(26, Math.floor((w + gap) / 24)));
  const size = Math.floor((w + gap) / weeks) - gap;
  const grid = heat(rows, today, weeks);
  const days = grid.flat(), driven = days.filter((d) => d.laps > 0);
  const best = driven.reduce<HeatCell | null>((a, d) => (!a || d.laps > a.laps ? d : a), null);
  return (
    <View>
      <Section title={`Last ${weeks} weeks`} sub={best ? `Driven on ${plural(driven.length, 'day')}. Busiest: ${shortDay(best.day)}, ${plural(best.laps, 'lap')}.` : 'Nothing driven in this time.'} />
      <View accessible accessibilityRole="image" accessibilityLabel={`Laps per day over the last ${weeks} weeks. ${best ? `Driven on ${driven.length} of ${days.filter((d) => !d.future).length} days. Busiest was ${shortDay(best.day)} with ${best.laps} laps.` : 'None.'}`}>
        <View style={{ flexDirection: 'row', gap }}>
          {grid.map((week, i) => {
            const m = monthOf(week[0]!.day), label = i === 0 || monthOf(grid[i - 1]![0]!.day) !== m;
            // A first label squeezed against the next month's would overlap it.
            const crowded = i === 0 && grid[1] && monthOf(grid[1][0]!.day) !== m;
            return (
              <View key={week[0]!.day} style={{ width: size, gap }}>
                <View style={{ height: 18 }}>{label && !crowded ? <View style={{ position: 'absolute', width: 40 }}><Muted size={13} maxFontSizeMultiplier={1}>{m}</Muted></View> : null}</View>
                {week.map((d) => <View key={d.day} style={{ height: size, borderRadius: 3, backgroundColor: d.future ? 'transparent' : HEAT[d.level] }} />)}
              </View>
            );
          })}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 10 }}>
        <Muted size={13} style={{ marginRight: 4 }}>Fewer laps</Muted>
        {HEAT.map((c) => <View key={c} style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: c }} />)}
        <Muted size={13} style={{ marginLeft: 4 }}>more</Muted>
      </View>
    </View>
  );
}

function RankedList({ rows, name, total }: { rows: Ranked[]; name: (r: Ranked) => string; total: number }) {
  const top = rows[0]?.laps ?? 1;
  return (
    <>
      {rows.slice(0, 5).map((r, i) => (
        <View key={r.key} accessible accessibilityLabel={`${name(r)}: ${plural(r.laps, 'lap')}, ${duration(r.drivingMs)}`} style={{ paddingVertical: 9 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', marginBottom: 6 }}>
            <Strong size={16} numberOfLines={1} style={{ flex: 1, paddingRight: 10 }}>{name(r)}</Strong>
            <Muted size={14} style={{ marginRight: 10 }}>{duration(r.drivingMs)}</Muted>
            <Num size={20} style={{ minWidth: 40, textAlign: 'right' }}>{n0(r.laps)}</Num>
          </View>
          <Bar value={r.laps / top} height={5} color={i === 0 ? colors.cyan : colors.faint} />
        </View>
      ))}
      {rows.length > 5 ? <Muted size={14} style={{ marginTop: 6 }}>{`${rows.length - 5} more, ${plural(total - rows.slice(0, 5).reduce((a, r) => a + r.laps, 0), 'lap')} between them.`}</Muted> : null}
    </>
  );
}

function BestTrack({ g, many }: { g: BestGroup; many: boolean }) {
  return (
    <View style={{ paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.line }}>
      <Strong size={17} accessibilityRole="header" style={{ marginTop: 4 }}>{trackName(g.track, g.sim)}{many ? <Muted size={14}>{`  ${simName(g.sim)}`}</Muted> : null}</Strong>
      {g.rows.map((r) => {
        const cls = className(r.car_class, r.sim), wet = r.condition && r.condition !== 'dry' ? `, ${r.condition}` : '', set = dayLabel(new Date(r.set_at));
        return (
          <View key={`${r.car_class}${r.condition}`} style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable accessibilityRole="button" accessibilityHint="Opens this lap in Review"
              accessibilityLabel={`${trackName(g.track, g.sim)}, ${cls}${wet}, ${lapTime(r.lap_ms)}, set ${set}`}
              onPress={() => { tap(); router.push(`/review?track=${encodeURIComponent(r.track_id)}&cls=${encodeURIComponent(r.car_class)}&sim=${encodeURIComponent(r.sim)}`); }}
              style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 44, opacity: pressed ? 0.7 : 1 })}>
              <Body style={{ flex: 1 }} numberOfLines={1} color={colors.text2}>{cls}{wet}<Muted size={14}>{`  ${set}`}</Muted></Body>
              <Num size={22}>{lapTime(r.lap_ms)}</Num>
            </Pressable>
            <ShareButton card={pbCard(r)} />
          </View>
        );
      })}
    </View>
  );
}

export function StatsScreen() {
  const [range, setRange] = useState<RangeKey>('month');
  const [picked, setSim] = useState('all');
  const [allBests, setAllBests] = useState(false);
  const activity = useActivity(), bests = useBests();
  const today = utcDay(new Date());
  const { rows, broken } = useMemo(() => clean(activity.data ?? []), [activity.data]);
  const sims = useMemo(() => simsIn(rows), [rows]);
  const sim = sims.includes(picked) ? picked : 'all';
  const b = bounds(range, today);
  const sessions = useSessions(b.from, sim);
  const mine = useMemo(() => inSim(rows, sim), [rows, sim]);
  // The PC may already be on tomorrow's date, so "until now" has no upper bound.
  const shown = useMemo(() => between(mine, b.from, null), [mine, b.from]);
  const t = totals(shown);
  const before = b.prevFrom && mine.some((r) => r.day < b.from!) ? totals(between(mine, b.prevFrom, b.prevTo)) : null;
  // Sized to fit beside its label: "12,345" on a small phone must not end in dots.
  const { width } = useWindowDimensions();
  const big = Math.min(96, Math.floor((Math.min(width, 640) - gutter * 2 - 124) / (n0(t.laps).length * 0.54)));
  const diff = before ? t.laps - before.laps : null;
  const streak = weekStreak(mine, today);
  const groups = useMemo(() => bestsByTrack((bests.data ?? []).filter((r) => sim === 'all' || r.sim === sim)), [bests.data, sim]);
  const refresh = () => { void activity.refetch(); void bests.refetch(); void sessions.refetch(); };
  const s = sessions.data, logged = s ? s.race + s.practice + s.qualifying : 0;
  const tracks = rank(shown, 'track'), classes = rank(shown, 'class');
  const simTag = (r: Ranked) => (sim === 'all' && sims.length > 1 && r.sim !== 'lmu' ? `, ${simName(r.sim)}` : '');

  return (
    <Screen header={<BackHeader title="My stats" />} onRefresh={refresh} refreshing={activity.isRefetching}>
      {!activity.data && activity.isPending ? <Loading label="Loading your stats" /> : null}
      {!activity.data && activity.error ? <Empty title="Could not load your stats" body={errorText(activity.error)} action="Try again" onAction={refresh} /> : null}
      {activity.data && !rows.length ? <Empty title="No laps yet" body="Drive with Apex open on your PC and your laps, hours and best times show up here." /> : null}
      {rows.length ? (
        <>
          <Segments items={RANGES} value={range} onChange={setRange} />
          {sims.length > 1 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
              {['all', ...sims].map((k) => <Pill key={k} label={k === 'all' ? 'All sims' : simName(k)} on={sim === k} onPress={() => setSim(k)} />)}
            </View>
          ) : null}
          {activity.isError ? <Muted color={colors.amber} style={{ marginTop: 12 }}>{`Could not update. These are from ${hhmm(new Date(activity.dataUpdatedAt))}.`}</Muted> : null}

          <View accessible style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: 12 }}>
            <Num size={big} maxFontSizeMultiplier={1} numberOfLines={1} style={{ lineHeight: big + 4 }}>{n0(t.laps)}</Num>
            <Body size={16} color={colors.text2} style={{ flex: 1, paddingBottom: 14 }}>{`${t.laps === 1 ? 'lap' : 'laps'} ${WORDS[range].now}`}</Body>
          </View>
          {diff !== null ? <Body color={colors.text2}>{diff === 0 ? `The same as ${WORDS[range].before}.` : `${plural(Math.abs(diff), 'lap')} ${diff > 0 ? 'more' : 'fewer'} than ${WORDS[range].before}.`}</Body> : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, paddingTop: 14, borderTopWidth: 1, borderColor: colors.line }}>
            <Figure value={t.cleanPct === null ? '–' : `${Math.round(t.cleanPct)}`} unit={t.cleanPct === null ? undefined : '%'} label="clean laps" />
            <Figure value={t.drivingMs < 36_000_000 ? (t.drivingMs / 3_600_000).toFixed(1) : n0(t.drivingMs / 3_600_000)} unit="h" label="on track" />
            <Figure value={n0(t.distanceKm)} unit="km" label="driven" />
          </View>
          {streak > 1 ? <Medium style={{ marginTop: 16 }}>{`You have driven ${streak} weeks in a row.`}</Medium> : null}

          <HeatStrip rows={mine} today={today} />

          {tracks.length ? <><Section title="Most driven tracks" /><RankedList rows={tracks} total={t.laps} name={(r) => `${trackName(r.label, r.sim)}${simTag(r)}`} /></> : null}
          {classes.length > 1 ? <><Section title="Most driven classes" /><RankedList rows={classes} total={t.laps} name={(r) => `${className(r.label, r.sim)}${simTag(r)}`} /></> : null}

          {s && logged > 0 ? (
            <>
              <Section title="Racing or practising" />
              <View accessible accessibilityRole="image" accessibilityLabel={`${s.race} race laps, ${s.practice} practice laps, ${s.qualifying} qualifying laps`} style={{ flexDirection: 'row', gap: 2, height: 12, marginTop: 4 }}>
                {([[s.race, colors.cyan], [s.practice, colors.faint], [s.qualifying, colors.violet]] as const).map(([v, c]) => (v ? <View key={c} style={{ flex: v, backgroundColor: c }} /> : null))}
              </View>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                {([['race', s.race, colors.cyan], ['practice', s.practice, colors.muted], ['qualifying', s.qualifying, colors.violetText]] as const).map(([k, v, c]) => (
                  <View key={k} style={{ flex: 1 }}><Num size={24} color={c}>{n0(v)}</Num><Muted size={14}>{k}</Muted></View>
                ))}
              </View>
              {s.stops ? <Muted size={14} style={{ marginTop: 8 }}>{`${plural(s.stops, 'pit stop')} made in races.`}</Muted> : null}
            </>
          ) : null}
        </>
      ) : null}

      {groups.length ? (
        <>
          <Section title="Personal bests" sub="Every best lap Apex has for you. Tap one to see where the time is." />
          {(allBests ? groups : groups.slice(0, 6)).map((g) => <BestTrack key={g.trackId} g={g} many={sims.length > 1 && sim === 'all'} />)}
          {groups.length > 6 && !allBests ? <Button kind="outline" label={`Show all ${groups.length} tracks`} onPress={() => setAllBests(true)} style={{ marginTop: 16 }} /> : null}
        </>
      ) : null}
      {!groups.length && bests.isError && rows.length ? <Muted style={{ marginTop: 24 }}>{`Personal bests could not be loaded. ${errorText(bests.error)}`}</Muted> : null}
      {rows.length ? <Muted size={14} style={{ marginTop: 22 }}>{`Days run midnight to midnight UTC, as they do on your PC.${broken ? ` ${plural(broken, 'day')} left out: the log said 24 hours of driving.` : ''}`}</Muted> : null}
    </Screen>
  );
}
