import { useMemo, useState, type ReactNode } from 'react';
import { FlatList, Modal, Pressable, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Empty, LinkRow, Muted, Num, Title } from '@/components/ui';
import { dayLabel, gap, lapTime } from '@/lib/format';
import { colors, fonts, gutter, radius } from '@/theme';
import type { MyLap, Rival } from './data.ts';
import { shortClass, shortTrack } from './tracks.ts';

const SIM: Record<string, string> = { lmu: 'Le Mans Ultimate', iracing: 'iRacing', r3e: 'RaceRoom' };

function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(3,5,10,0.72)' }} />
        <View accessibilityViewIsModal style={{ maxHeight: '82%', width: '100%', maxWidth: 640, alignSelf: 'center', backgroundColor: colors.panel, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderTopWidth: 1, borderColor: colors.line, paddingHorizontal: gutter, paddingTop: 18, paddingBottom: inset.bottom + 14 }}>
          <Title size={24} style={{ marginBottom: 6 }}>{title}</Title>
          {children}
          <Button kind="outline" label="Close" onPress={onClose} style={{ marginTop: 12 }} />
        </View>
      </View>
    </Modal>
  );
}

export function RivalSheet({ open, onClose, rivals, myMs, current, onPick }: { open: boolean; onClose: () => void; rivals: Rival[]; myMs: number; current?: string; onPick: (r: Rival) => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => rivals.filter((r) => `${r.name} ${r.car}`.toLowerCase().includes(q.trim().toLowerCase())), [rivals, q]);
  return (
    <Sheet open={open} onClose={onClose} title="Compare with">
      <Muted size={14}>Drivers on this board who share a lap trace. Gaps are to your lap.</Muted>
      {rivals.length > 10 ? (
        <TextInput value={q} onChangeText={setQ} placeholder="Find a driver or car" placeholderTextColor={colors.faint} accessibilityLabel="Find a driver or car" autoCorrect={false}
          style={{ marginTop: 10, height: 46, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radius.sm, paddingHorizontal: 12, color: colors.text, fontFamily: fonts.body, fontSize: 16 }} />
      ) : null}
      <FlatList data={list} keyExtractor={(r) => r.id} keyboardShouldPersistTaps="handled" style={{ flexShrink: 1, marginTop: 4 }}
        ListEmptyComponent={<Muted style={{ paddingVertical: 20 }}>Nobody matches that.</Muted>}
        renderItem={({ item: r, index }) => (
          <LinkRow title={r.id === current ? `${r.name}, showing now` : r.name} last={index === list.length - 1} onPress={() => onPick(r)}
            sub={r.boardMs !== r.traceMs ? `${r.car}, board best ${lapTime(r.boardMs)}` : r.car}
            right={<View style={{ alignItems: 'flex-end' }}><Num size={20}>{lapTime(r.traceMs)}</Num><Num size={15} color={r.traceMs < myMs ? colors.red : colors.green}>{gap(r.traceMs - myMs)}</Num></View>} />
        )} />
    </Sheet>
  );
}

export function LapSheet({ open, onClose, laps, current, onPick }: { open: boolean; onClose: () => void; laps: MyLap[]; current: MyLap | null; onPick: (l: MyLap) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Your laps">
      <Muted size={14}>Your best at each track and class, newest first.</Muted>
      <FlatList data={laps} keyExtractor={(l) => `${l.trackId}|${l.cls}`} style={{ flexShrink: 1, marginTop: 4 }}
        ListEmptyComponent={<Empty title="No laps yet" />}
        renderItem={({ item: l, index }) => (
          <LinkRow title={`${shortTrack(l.trackName)}, ${shortClass(l.cls, l.sim)}`} last={index === laps.length - 1} onPress={() => onPick(l)}
            sub={[l.trackId === current?.trackId && l.cls === current.cls ? 'Showing now' : null, l.traceMs === null ? 'No trace' : null, `${dayLabel(new Date(l.setAt))}${l.sim === 'lmu' ? '' : `, ${SIM[l.sim] ?? l.sim}`}`].filter(Boolean).join('. ')}
            right={<Num size={20} color={l.traceMs === null ? colors.muted : colors.text}>{lapTime(l.traceMs ?? l.boardMs)}</Num>} />
        )} />
    </Sheet>
  );
}
