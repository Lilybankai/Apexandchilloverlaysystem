import { useEffect, useMemo, useState } from 'react';
import { FlatList, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Empty, Icon, Loading, Muted, Num, Pill, Strong, tap } from '@/components/ui';
import { resultCard } from '@/features/share/cards';
import { ShareButton } from '@/features/share/ShareButton';
import { ApiError, errorText } from '@/lib/data';
import { lapTime, ordinal } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { useEventResult } from './data';
import { classesIn, classification, eventTitle, gained, gainedText, headline, outcome, TYPE_NAMES, typeKey, type ResultHead, type Row } from './model';
import { carName, className, simName, trackName } from './names';

export function SheetClose({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => { tap(); onPress(); }}
      style={{ width: 44, height: 44, marginRight: -10, alignItems: 'center', justifyContent: 'center' }}>
      <Icon d="M5 5l14 14M19 5 5 19" color={colors.cyan} width={2.5} />
    </Pressable>
  );
}
function when(iso: string | null) {
  const d = new Date(iso ?? '');
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function Line({ r, sim }: { r: Row; sim: string }) {
  const car = carName(r.car), dead = outcome(r.status) === 'DNF' || outcome(r.status) === 'DQ';
  const who = r.name?.trim() || 'Unnamed driver';
  return (
    <View accessible accessibilityLabel={[r.mine ? 'You' : who, dead ? r.gap : r.place ? `position ${r.place}` : null, car, r.grid ? `started ${ordinal(r.grid)}` : null, dead ? null : r.gap, r.bestLapMs ? `best lap ${lapTime(r.bestLapMs)}` : null].filter(Boolean).join(', ')}
      style={[{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, minHeight: 60, paddingVertical: 8 }, r.mine && { backgroundColor: colors.raised, minHeight: 76 }]}>
      <Num size={r.mine ? 40 : 22} maxFontSizeMultiplier={1} color={r.mine ? colors.violetText : dead ? colors.muted : colors.text} style={{ width: r.mine ? 58 : 40 }}>{r.place ?? '–'}</Num>
      <View style={{ flex: 1, paddingRight: 10 }}>
        <Strong size={r.mine ? 19 : 16} numberOfLines={1}>{who}</Strong>
        <Muted size={14} numberOfLines={1}>{[car || className(r.carClass, sim), r.grid ? `from ${ordinal(r.grid)}` : null].filter(Boolean).join(', ')}</Muted>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Num size={18} color={dead ? colors.muted : colors.text}>{r.gap}</Num>
        <Muted size={14}>{r.bestLapMs ? lapTime(r.bestLapMs) : dead ? `${r.laps ?? 0} laps` : '–'}</Muted>
      </View>
    </View>
  );
}

export function ResultSheet({ eventKey, head, onClose }: { eventKey: string | null; head: ResultHead | null; onClose: () => void }) {
  const q = useEventResult(eventKey);
  const [cls, setCls] = useState<string | null>(null);
  const r = q.data ?? head, sim = r?.sim ?? 'lmu', me = r?.me ?? null;
  const classes = useMemo(() => classesIn(q.data?.classification ?? []), [q.data]);
  // Open on my own class: in a multi-class race that is the race I was in.
  const mine = me?.carClass ?? null;
  useEffect(() => { setCls(classes.length > 1 && classes.some((c) => c.cls === mine) ? mine : null); }, [eventKey, mine, classes]);
  const rows = useMemo(() => classification(q.data?.classification ?? [], cls, me), [q.data, cls, me]);
  const h = headline(me), move = gainedText(gained(me));
  const notYet = q.error instanceof ApiError && q.error.kind === 'not_deployed';
  const status = me && outcome(me.status);
  const line = !me ? null
    : status === 'DNF' ? `Did not finish, ${me.laps ?? 0} laps done` : status === 'DQ' ? 'Disqualified'
    : [`${className(me.carClass, sim)}${h.overall ? ', overall place' : ''}`, move && `${move}${classes.length > 1 ? ' overall' : ''}`, me.laps ? `${me.laps} laps` : null].filter(Boolean).join(', ');

  return (
    <Modal visible={!!eventKey} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom']}>
        <View style={{ flexDirection: 'row', paddingHorizontal: gutter, paddingTop: 14, gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Num size={28} accessibilityRole="header">{r ? eventTitle(r) : 'Result'}</Num>
            {r ? <Muted style={{ marginTop: 2 }}>{[r.name?.trim() ? trackName(r.track, sim) : null, when(r.started_at), typeKey(r.event_type) === 'race' ? simName(sim) : TYPE_NAMES[typeKey(r.event_type)]].filter(Boolean).join(', ')}</Muted> : null}
          </View>
          <ShareButton card={r ? resultCard(r) : null} />
          <SheetClose onPress={onClose} />
        </View>
        {me ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 14, paddingHorizontal: gutter, paddingTop: 10 }}>
            <Num size={h.text.length > 2 ? 54 : 84} maxFontSizeMultiplier={1} color={h.text === '1' ? colors.violetText : colors.text} style={{ lineHeight: h.text.length > 2 ? 58 : 86 }}>{h.text}</Num>
            <View style={{ flex: 1, paddingBottom: 10 }}>
              <Strong size={16}>{line}</Strong>
              <Muted>{me.bestLapMs ? `Best lap ${lapTime(me.bestLapMs)}` : 'No timed lap'}</Muted>
            </View>
          </View>
        ) : null}
        {classes.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0, marginTop: 12 }} contentContainerStyle={{ gap: 6, paddingHorizontal: gutter }}>
            {classes.map((c) => <Pill key={c.cls} label={`${className(c.cls, sim)} ${c.n}`} on={cls === c.cls} onPress={() => setCls(c.cls)} />)}
            <Pill label="Everyone" on={cls === null} onPress={() => setCls(null)} />
          </ScrollView>
        ) : null}
        <View style={{ height: 1, backgroundColor: colors.line, marginTop: 14 }} />
        <FlatList data={rows} keyExtractor={(x) => x.key} initialNumToRender={16} renderItem={({ item }) => <Line r={item} sim={sim} />}
          contentContainerStyle={{ paddingVertical: 6 }}
          ListEmptyComponent={<View style={{ paddingHorizontal: gutter }}>{q.isPending ? <Loading label="Loading the classification" />
            : q.isError ? <Empty title="No classification" body={notYet ? 'Full results are not switched on yet.' : errorText(q.error)} action={notYet ? undefined : 'Try again'} onAction={() => void q.refetch()} />
            : <Empty title="No classification" body="The server sent this race without its finishing order." />}</View>} />
      </SafeAreaView>
    </Modal>
  );
}
