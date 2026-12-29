import { useEffect, useState } from 'react';
import { FlatList, Modal, Platform, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Muted, Num, Pill, Strong, tap } from '@/components/ui';
import { SheetClose } from '@/features/results/ResultSheet';
import { className, simName } from '@/features/results/names';
import { colors, gutter } from '@/theme';
import { pickKey } from './data';
import type { Pick } from './model';
import { LMU_CIRCUITS } from './typical';

const CLASSES = ['HYPERCAR', 'GT3', 'LMP2', 'LMP2_ELMS', 'LMP3', 'GTE'];

export function PickSheet({ open, current, recent, onPick, onClose }: { open: boolean; current: Pick | null; recent: Pick[]; onPick: (p: Pick) => void; onClose: () => void }) {
  const [cls, setCls] = useState('GT3');
  useEffect(() => { if (open && current?.sim === 'lmu' && CLASSES.includes(current.cls)) setCls(current.cls); }, [open, current]);
  const line = (p: Pick, sub: string | null) => {
    const on = current !== null && pickKey(current) === pickKey(p);
    return (
      <Pressable key={pickKey(p)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={sub ? `${p.track}, ${sub}` : p.track} onPress={() => { tap(); onPick(p); }}
        style={({ pressed }) => ({ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? 0.7 : 1 })}>
        <Strong size={17} numberOfLines={1} color={on ? colors.cyan : colors.text} style={{ flex: 1 }}>{p.track}</Strong>
        {sub ? <Muted numberOfLines={1} style={{ maxWidth: '50%' }}>{sub}</Muted> : null}
      </Pressable>
    );
  };
  return (
    <Modal visible={open} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={Platform.OS === 'ios' ? ['bottom'] : ['top', 'bottom']}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: gutter, paddingTop: 14 }}>
          <Num size={26} accessibilityRole="header" style={{ flex: 1 }}>Track and class</Num>
          <SheetClose onPress={onClose} />
        </View>
        <FlatList data={LMU_CIRCUITS} keyExtractor={(c) => c.slug} contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 24 }}
          renderItem={({ item }) => line({ sim: 'lmu', slug: item.slug, trackId: null, track: item.name, cls }, null)}
          ListHeaderComponent={(
            <View>
              {recent.length ? <Muted accessibilityRole="header" style={{ marginTop: 10 }}>You drove these last</Muted> : null}
              {recent.slice(0, 6).map((p) => line(p, `${className(p.cls, p.sim)}${p.sim === 'lmu' ? '' : `, ${simName(p.sim)}`}`))}
              <Muted accessibilityRole="header" style={{ marginTop: 24, marginBottom: 8 }}>Any LMU circuit, in</Muted>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter }} contentContainerStyle={{ gap: 6, paddingHorizontal: gutter, paddingBottom: 6 }}>
                {CLASSES.map((c) => <Pill key={c} label={className(c)} on={cls === c} onPress={() => setCls(c)} />)}
              </ScrollView>
            </View>
          )} />
      </SafeAreaView>
    </Modal>
  );
}
