import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { BackHeader, Empty, Loading, Medium, Muted, Num, Pill, Screen, Strong, tap } from '@/components/ui';
import { ApiError, errorText } from '@/lib/data';
import { hhmm, lapTime } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { useResults } from './data';
import { ResultSheet } from './ResultSheet';
import { byMonth, eventTitle, filterResults, gained, gainedText, headline, outcome, summarise, TYPE_NAMES, typeKey, type ResultHead, type TypeKey } from './model';
import { className, simName, trackName } from './names';

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const eventDay = (iso: string | null) => { const d = new Date(iso ?? ''); return Number.isNaN(d.getTime()) ? null : `${WD[d.getDay()]} ${d.getDate()}`; };

function Figure({ value, label }: { value: string; label: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flex: 1 }}>
      <Num size={38} style={{ lineHeight: 42 }}>{value}</Num>
      <Muted size={14}>{label}</Muted>
    </View>
  );
}

function ResultRow({ r, onPress }: { r: ResultHead; onPress: () => void }) {
  const sim = r.sim ?? 'lmu', h = headline(r.me), move = gained(r.me), moved = gainedText(move), won = h.text === '1';
  const out = h.text === 'DNF' || h.text === 'DQ';
  const type = typeKey(r.event_type);
  const under = [
    r.name?.trim() ? trackName(r.track, sim) : null, eventDay(r.started_at), type === 'race' ? simName(sim) : TYPE_NAMES[type],
  ].filter(Boolean).join(', ');
  const cls = r.me ? className(r.me.carClass, sim) : null;
  const place = out ? `${h.text === 'DQ' ? 'Disqualified' : 'Did not finish'} in ${cls}` : h.text === '–' ? 'No finishing place recorded' : `Position ${h.text} ${h.overall ? 'overall' : `in ${cls}`}`;
  return (
    <Pressable accessibilityRole="button" onPress={() => { tap(); onPress(); }}
      accessibilityLabel={[eventTitle(r), under, place, moved && `${moved} from the grid`, r.me?.bestLapMs ? `best lap ${lapTime(r.me.bestLapMs)}` : null].filter(Boolean).join(', ')}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 84, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 66 }}>
        <Num size={out ? 26 : 50} maxFontSizeMultiplier={1} color={won ? colors.violetText : out || h.text === '–' ? colors.muted : colors.text} style={{ lineHeight: out ? 30 : 52 }}>{h.text}</Num>
        {h.overall ? <Muted size={13}>overall</Muted> : null}
      </View>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Strong size={17} numberOfLines={1}>{eventTitle(r)}</Strong>
        <Muted size={14} numberOfLines={2}>{under}</Muted>
        {outcome(r.me?.status) === 'unknown' ? <Muted size={14}>Finish not confirmed</Muted> : null}
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Num size={20}>{lapTime(r.me?.bestLapMs)}</Num>
        <Muted size={14} color={move && move > 0 ? colors.green : colors.muted}>{moved ?? (r.me?.laps ? `${r.me.laps} laps` : 'no laps')}</Muted>
      </View>
    </Pressable>
  );
}

export function ResultsScreen() {
  const { event } = useLocalSearchParams<{ event?: string }>();
  const q = useResults();
  const [type, setType] = useState<TypeKey | 'all'>('all');
  const [sim, setSim] = useState('all');
  const [open, setOpen] = useState<string | null>(event ?? null);
  const all = q.data;
  const types = useMemo(() => (['league', 'daily', 'special', 'race'] as const).filter((t) => all?.some((r) => typeKey(r.event_type) === t)), [all]);
  const sims = useMemo(() => ['lmu', 'iracing', 'r3e'].filter((s) => all?.some((r) => (r.sim ?? 'lmu') === s)), [all]);
  const shown = useMemo(() => filterResults(all ?? [], { type, sim }), [all, type, sim]);
  const sum = summarise(shown);
  const head = all?.find((r) => r.event_key === open) ?? null;
  const notYet = q.error instanceof ApiError && q.error.kind === 'not_deployed';

  return (
    <Screen header={<BackHeader title="Results" />} onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      {!all && q.isPending ? <Loading label="Loading your results" /> : null}
      {!all && q.error ? (notYet
        ? <Empty title="Results are on the way" body="Your results are on the PC's Review page for now. They will show up here as soon as Apex switches this on." />
        : <Empty title="Could not load your results" body={errorText(q.error)} action="Try again" onAction={() => void q.refetch()} />) : null}
      {all && !all.length ? <Empty title="No races yet" body="Finish an online race with Apex open on your PC and the result shows up here." /> : null}
      {all?.length ? (
        <>
          {types.length > 1 || sims.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter }} contentContainerStyle={{ gap: 6, paddingHorizontal: gutter }}>
              <Pill label="All" on={type === 'all' && sim === 'all'} onPress={() => { setType('all'); setSim('all'); }} />
              {types.length > 1 ? types.filter((t) => t !== 'race').map((t) => <Pill key={t} label={TYPE_NAMES[t]} on={type === t} onPress={() => setType(type === t ? 'all' : t)} />) : null}
              {sims.length > 1 ? sims.map((s) => <Pill key={s} label={simName(s)} on={sim === s} onPress={() => setSim(sim === s ? 'all' : s)} />) : null}
            </ScrollView>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 8, paddingTop: 20, paddingBottom: 18, borderBottomWidth: 1, borderColor: colors.line }}>
            <Figure value={String(sum.races)} label={sum.races === 1 ? 'race' : 'races'} />
            <Figure value={String(sum.wins)} label={sum.wins === 1 ? 'win' : 'wins'} />
            <Figure value={String(sum.podiums)} label={sum.podiums === 1 ? 'podium' : 'podiums'} />
            <Figure value={sum.average === null ? '–' : sum.average.toFixed(1)} label="avg finish" />
          </View>
          {q.isError ? <Muted color={colors.amber} style={{ marginTop: 12 }}>{`Could not update. These are from ${hhmm(new Date(q.dataUpdatedAt))}.`}</Muted> : null}
          {!shown.length ? <Empty title="None of those" body="No race matches both filters." action="Show all races" onAction={() => { setType('all'); setSim('all'); }} /> : null}
          {byMonth(shown).map((g) => (
            <View key={g.title}>
              <Medium size={15} color={colors.muted} accessibilityRole="header" style={{ marginTop: 22 }}>{g.title}</Medium>
              {g.rows.map((r) => <ResultRow key={r.event_key} r={r} onPress={() => setOpen(r.event_key)} />)}
            </View>
          ))}
          {shown.length ? <Muted size={14} style={{ marginTop: 16 }}>Places are in class. Average finish leaves out races you did not finish.</Muted> : null}
        </>
      ) : null}
      <ResultSheet eventKey={open} head={head} onClose={() => setOpen(null)} />
    </Screen>
  );
}
