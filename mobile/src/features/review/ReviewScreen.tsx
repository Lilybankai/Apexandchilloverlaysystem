import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { reviewCard } from '@/features/share/cards';
import { ShareButton } from '@/features/share/ShareButton';
import { useAuth } from '@/lib/auth';
import { Button, Card, Empty, Icon, icons, LinkRow, Loading, Muted, Num, Screen, Segments, Strong, Title, tap } from '@/components/ui';
import { errorText } from '@/lib/data';
import { gap, lapTime } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors, radius } from '@/theme';
import { byLoss, compareLaps, headline, windowOf, type Channel, type Comparison, type Row } from './compare.ts';
import { useCursor } from './cursor';
import { useLap, useMyLaps, useRivals, type MyLap, type Rival } from './data.ts';
import { LapSheet, RivalSheet } from './Pickers';
import { pickLap, pickRival, seenKey } from './pick.ts';
import { SEEN_PREF, useReviewSummary } from './summary.ts';
import { nameOf, tipFor } from './tips.ts';
import { LABEL, Readout, TraceChart } from './TraceChart';
import { TrackMap } from './TrackMap';
import { shortClass, shortTrack } from './tracks.ts';

type Params = { track?: string; cls?: string; rival?: string; sim?: string };
const their = (n: string) => (/s$/i.test(n) ? `${n}'` : `${n}'s`);
const tone = (ms: number) => (Math.round(ms) > 0 ? colors.red : Math.round(ms) < 0 ? colors.green : colors.text);

export function ReviewScreen() {
  const p = useLocalSearchParams<Params>();
  const { userId } = useAuth();
  useReviewSummary(); // keeps the tab's "1 new" right when this screen is opened first
  const [sheet, setSheet] = useState<'lap' | 'rival' | null>(null);
  const mine = useMyLaps();
  const lap = useMemo(() => (mine.data ? pickLap(mine.data, p) : null), [mine.data, p.track, p.cls, p.sim]);
  const rivals = useRivals(lap);
  const rival = useMemo(() => (rivals.data && lap?.traceMs ? pickRival(rivals.data, lap.traceMs, p.rival === userId ? undefined : p.rival) : null), [rivals.data, lap, p.rival, userId]);
  const me = useLap(lap?.traceMs ? userId : null, 'You', lap, lap?.traceMs ?? null);
  const them = useLap(rival?.id ?? null, rival?.name ?? '', lap, rival?.traceMs ?? null);
  const cmp = useMemo(() => (lap && me.data && them.data ? compareLaps(me.data, them.data, { name: lap.trackName, lengthM: lap.lengthM }) : null), [lap, me.data, them.data]);

  const [seen, setSeen, loaded] = usePref<string[]>(SEEN_PREF, []);
  const key = cmp && lap && rival ? seenKey(lap.trackId, lap.cls, rival.id, rival.traceMs) : null;
  useEffect(() => { if (loaded && key && !seen.includes(key)) setSeen([...seen, key].slice(-60)); }, [loaded, key, seen, setSeen]);

  const all = [mine, rivals, me, them];
  const failed = all.find((q) => q.isError);
  const retry = () => { void Promise.all(all.filter((q) => q.isError || q === mine || q === rivals).map((q) => q.refetch())); };
  const waiting = all.some((q) => q.isFetching && q.data === undefined);
  const go = (n: Params) => { setSheet(null); router.setParams({ track: n.track ?? undefined, cls: n.cls ?? undefined, sim: n.sim ?? undefined, rival: n.rival ?? undefined }); };

  const body = () => {
    if (cmp && lap && rival) return <Compared key={`${lap.trackId}|${lap.cls}|${rival.id}`} c={cmp} lap={lap} rival={rival} onLap={() => setSheet('lap')} onRival={() => setSheet('rival')} />;
    const top = <Title style={{ marginTop: 14 }}>Review</Title>;
    const laps = lap ? <LapLine text={`${shortTrack(lap.trackName)}, ${shortClass(lap.cls, lap.sim)}, ${lapTime(lap.traceMs ?? lap.boardMs)}`} onPress={() => setSheet('lap')} /> : null;
    if (waiting) return <>{top}{laps}<Loading label="Loading your laps" /></>;
    if (failed) return <>{top}{laps}<Empty title="Can't load this comparison" body={errorText(failed.error)} action="Try again" onAction={retry} /></>;
    if (!mine.data?.length) return <>{top}<Empty title="No laps to compare yet" body="Set a clean lap with Apex running on your PC. It joins the leaderboard and you can compare it here." action="See the leaderboards" onAction={() => router.navigate('/compete')} /></>;
    if (!lap) return <>{top}<Empty title="You have no lap here" body="Set a clean lap at this track in this class, then come back. Or look at one of your other laps." action="Choose one of your laps" onAction={() => setSheet('lap')} /></>;
    if (!lap.traceMs) return <>{top}{laps}<Empty title="This lap has no trace" body="Comparing needs the speed and pedals from the lap. Apex on your PC sends them with your next personal best here." action={mine.data.some((l) => l.traceMs) ? 'Choose another lap' : undefined} onAction={() => setSheet('lap')} /></>;
    if (!rivals.data?.length) return <>{top}{laps}<Empty title="Nobody to compare with yet" body="No one else on this board has shared a lap trace. Try another of your laps." action="Choose another lap" onAction={() => setSheet('lap')} /></>;
    if (!rival) return <>{top}{laps}<Empty title="No trace from this driver" body="Their lap is on the board without the speed and pedals behind it." action="Compare with someone else" onAction={() => setSheet('rival')} /></>;
    return <>{top}{laps}<Empty title="These laps can't be compared" body="One of the two traces is missing or incomplete." action="Compare with someone else" onAction={() => setSheet('rival')} /></>;
  };

  return (
    <Screen onRefresh={retry} refreshing={(mine.isRefetching || rivals.isRefetching) && !waiting}>
      {cmp && failed ? <Muted size={14} style={{ marginTop: 10, color: colors.amber }}>{errorText(failed.error)} Showing the last laps loaded.</Muted> : null}
      <View style={{ width: '100%', maxWidth: 720, alignSelf: 'center' }}>{body()}</View>
      <LapSheet open={sheet === 'lap'} onClose={() => setSheet(null)} laps={mine.data ?? []} current={lap} onPick={(l) => go({ track: l.trackId, cls: l.cls, sim: l.sim })} />
      <RivalSheet open={sheet === 'rival'} onClose={() => setSheet(null)} rivals={rivals.data ?? []} myMs={lap?.traceMs ?? 0} current={rival?.id}
        onPick={(r) => go({ track: lap?.trackId, cls: lap?.cls, sim: lap?.sim, rival: r.id })} />
    </Screen>
  );
}

function LapLine({ text, onPress }: { text: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${text}. Choose another of your laps`} onPress={() => { tap(); onPress(); }} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Muted style={{ flexShrink: 1 }}>{text}</Muted>
      <Icon d="m6 9 6 6 6-6" size={16} color={colors.muted} />
    </Pressable>
  );
}

function Compared({ c, lap, rival, onLap, onRival }: { c: Comparison; lap: MyLap; rival: Rival; onLap: () => void; onRival: () => void }) {
  const { width } = useWindowDimensions();
  const who = nameOf(rival.name);
  const short = useMemo(() => headline(c.rows), [c]);
  const [all, setAll] = useState(false);
  const [row, setRow] = useState<Row | null>(() => byLoss(c.rows)[0] ?? null);
  const [whole, setWhole] = useState(!row);
  const [channel, setChannel] = useState<Channel>('speed');
  const cursor = useCursor();
  const card = useMemo(() => reviewCard(lap, c.me.data), [lap, c]);
  const shown = all ? byLoss(c.rows) : short.length ? short : c.rows.slice(0, 4);
  const most = Math.max(1, ...c.rows.map((r) => Math.abs(r.lossMs)));
  const [a, b] = useMemo(() => windowOf(c, whole ? null : row), [c, whole, row]);
  const win = useMemo<[number, number]>(() => [a, b], [a, b]);
  const from = whole || !row ? 0 : row.from;
  const tip = row ? tipFor(row, c.lengthM, rival.name) : null;
  useEffect(() => { if (row) cursor.set(row.apexD); }, [row, cursor]);
  const pick = useCallback((r: Row) => { setRow(r); setWhole(false); }, []);

  const big = gap(c.gapMs), size = Math.round(82 * Math.min(1, 6 / big.length) * (width < 360 ? 0.76 : 1)), small = width < 360 ? 15 : 17;
  const old = [lap.traceMs !== lap.boardMs ? `Your board best is ${lapTime(lap.boardMs)}` : null, rival.traceMs !== rival.boardMs ? `${their(who)} is ${lapTime(rival.boardMs)}` : null].filter(Boolean);
  return (
    <>
      <LapLine text={`${shortTrack(lap.trackName)}, ${shortClass(lap.cls, lap.sim)}, your ${old.length ? 'lap' : 'best'} against ${their(who)}`} onPress={onLap} />
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8, marginTop: -8 }}>
        <Num size={size} color={tone(c.gapMs)} maxFontSizeMultiplier={1} accessibilityRole="header"
          accessibilityLabel={c.gapMs === 0 ? `Level with ${who}` : `${(Math.abs(c.gapMs) / 1000).toFixed(3)} seconds ${c.gapMs > 0 ? 'slower' : 'quicker'} than ${who}`} style={{ lineHeight: Math.round(size * 1.05) }}>{big}</Num>
        <View style={{ paddingBottom: 10, alignItems: 'flex-end', flexShrink: 1 }}>
          {([['You', c.me.lapMs, colors.cyan], [who, c.them.lapMs, colors.text]] as const).map(([n, ms, col]) => (
            <View key={n} style={{ flexDirection: 'row', gap: 5 }}>
              <Muted size={small} color={col} numberOfLines={1} maxFontSizeMultiplier={1.1} style={{ lineHeight: 25, flexShrink: 1 }}>{n}</Muted>
              <Muted size={small} color={col} maxFontSizeMultiplier={1.1} style={{ lineHeight: 25 }}>{lapTime(ms)}</Muted>
            </View>
          ))}
        </View>
      </View>
      {old.length ? <Muted size={14} style={{ marginBottom: 8 }}>{old.join('. ')}. This compares the laps that came with a trace.</Muted> : null}

      {c.rows.length ? (
        <>
          <Strong size={17} accessibilityRole="header" style={{ marginTop: 10, marginBottom: 8 }}>Where it goes</Strong>
          {shown.map((r) => <CornerRow key={r.key} r={r} on={!whole && r === row} most={most} onPress={() => pick(r)} />)}
          {all ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
              <Muted size={14}>Before the first corner {gap(Math.round(c.leadInMs))}.{Math.abs(c.residualMs) >= 1 ? ` The traces' own clocks differ from the timing by ${(Math.abs(c.residualMs) / 1000).toFixed(3)}.` : ''}</Muted>
            </View>
          ) : null}
          {c.rows.length > shown.length || all ? (
            <Pressable accessibilityRole="button" onPress={() => { tap(); setAll(!all); }} style={{ height: 44, justifyContent: 'center', paddingHorizontal: 12, alignSelf: 'flex-start' }}>
              <Strong size={15} color={colors.cyan}>{all ? 'Show the main ones' : `Show all ${c.rows.length} corners`}</Strong>
            </Pressable>
          ) : null}
        </>
      ) : null}

      <Card style={{ marginTop: 6, paddingVertical: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
          <Strong size={15} style={{ flexShrink: 1 }}>{LABEL[channel]} {whole || !row ? 'round the whole lap' : `through ${row.name}`}</Strong>
          {row ? (
            <Pressable accessibilityRole="button" accessibilityLabel={whole ? `Show ${row.name}` : 'Show the whole lap'} hitSlop={14} onPress={() => { tap(); setWhole(!whole); }}>
              <Strong size={14} color={colors.cyan} numberOfLines={1}>{whole ? 'Show corner' : 'Whole lap'}</Strong>
            </Pressable>
          ) : null}
        </View>
        <TraceChart c={c} channel={channel} win={win} from={from} who={who} cursor={cursor} />
        <Readout c={c} channel={channel} from={from} who={who} cursor={cursor} />
        {tip && !whole ? (
          <View accessibilityLiveRegion="polite" style={{ marginTop: 8, marginBottom: 14 }}>
            <Num size={21} style={{ lineHeight: 26 }}>{tip.tip}</Num>
            <Muted style={{ marginTop: 3 }}>{tip.detail}</Muted>
          </View>
        ) : <View style={{ height: 12 }} />}
        <Segments<Channel> value={channel} onChange={setChannel} items={[{ key: 'speed', label: 'Speed' }, { key: 'pedals', label: 'Pedals' }, { key: 'gear', label: 'Gear' }, { key: 'delta', label: 'Gap' }]} />
      </Card>

      <Button kind="outline" label="Compare with someone else" onPress={onRival} style={{ marginTop: 14, marginBottom: 10, minHeight: 50 }} />
      <ShareButton card={card} label="Share my best lap" />

      <Strong size={17} accessibilityRole="header" style={{ marginTop: 26, marginBottom: 6 }}>Round the lap</Strong>
      {c.line ? <TrackMap c={c} row={whole ? null : row} onPick={pick} cursor={cursor} win={win} />
        : <Muted>These laps were recorded before Apex kept the driven line, so there is no map.</Muted>}

      {c.sectors ? <Sectors c={c} who={who} /> : null}

      {c.them.setup?.isPublic ? (
        <View style={{ marginTop: 18, borderTopWidth: 1, borderColor: colors.line }}>
          <LinkRow title={`${their(who)} setup for this lap`} sub={c.them.setup.name} right={<Icon d={icons.chevron} color={colors.muted} />} last
            onPress={() => router.navigate(`/setups?setup=${encodeURIComponent(c.them.setup!.id)}`)} />
        </View>
      ) : null}
      <Muted size={14} style={{ marginTop: 18 }}>Only leaderboard laps are shared. Your practice and race reviews stay on your PC.</Muted>
    </>
  );
}

function CornerRow({ r, on, most, onPress }: { r: Row; on: boolean; most: number; onPress: () => void }) {
  const col = tone(r.lossMs);
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${r.name}, ${(Math.abs(r.lossMs) / 1000).toFixed(3)} seconds ${r.lossMs > 0 ? 'lost' : 'gained'}`}
      onPress={() => { tap(); onPress(); }}
      style={{ minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, marginBottom: 4, borderRadius: radius.sm, backgroundColor: on ? colors.raised : 'transparent' }}>
      <Strong size={17} numberOfLines={1} style={[{ width: 122 }, !on && { fontFamily: 'Barlow_400Regular' }]}>{r.name}</Strong>
      <View style={{ flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.line }}>
        <View style={{ height: 10, borderRadius: 5, width: `${Math.max(5, (Math.abs(r.lossMs) / most) * 100)}%`, backgroundColor: col }} />
      </View>
      <Num size={20} color={col} style={{ width: 62, textAlign: 'right' }}>{gap(Math.round(r.lossMs))}</Num>
    </Pressable>
  );
}

function Sectors({ c, who }: { c: Comparison; who: string }) {
  const cell = { flex: 1, textAlign: 'right' } as const;
  return (
    <View style={{ marginTop: 26 }}>
      <Strong size={17} accessibilityRole="header">Sectors</Strong>
      <View style={{ flexDirection: 'row', paddingVertical: 8, gap: 8 }}>
        <Muted size={14} style={{ width: 28 }}> </Muted><Muted size={14} color={colors.cyan} style={cell}>You</Muted><Muted size={14} numberOfLines={1} style={cell}>{who}</Muted><Muted size={14} style={cell}>Gap</Muted>
      </View>
      {c.sectors!.map((s, i) => (
        <View key={i} accessible accessibilityLabel={`Sector ${i + 1}: you ${lapTime(s.me)}, ${who} ${lapTime(s.them)}, ${gap(s.diff)}`}
          style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingVertical: 11, borderTopWidth: 1, borderColor: colors.line }}>
          <Strong size={16} style={{ width: 28 }}>S{i + 1}</Strong><Num size={19} style={cell}>{lapTime(s.me)}</Num><Num size={19} color={colors.text2} style={cell}>{lapTime(s.them)}</Num><Num size={19} color={tone(s.diff)} style={cell}>{gap(s.diff)}</Num>
        </View>
      ))}
    </View>
  );
}
