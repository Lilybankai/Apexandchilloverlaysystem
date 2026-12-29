import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Muted, Num, Strong, tap } from '@/components/ui';
import { lapTime } from '@/lib/format';
import { colors } from '@/theme';
import { InstallButton, InstallNote, useInstall } from './InstallButton';
import { ratingText, type Install, type Setup } from './logic';

export const SetupRow = memo(function SetupRow({ s, sub, state, note, label, off, onOpen }: { s: Setup; sub: string; state: Install['state']; note: string | null; label: string; off: boolean; onOpen: (id: string) => void }) {
  const it = useInstall(s, { state, label, note }, off);
  const r = ratingText(s, Date.now());
  return (
    <View style={{ paddingVertical: 16, borderBottomWidth: 1, borderColor: colors.line }}>
      <Pressable accessibilityRole="button" accessibilityHint="Shows the values, laps and notes" onPress={() => { tap(); onOpen(s.id); }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'flex-start', gap: 12, opacity: pressed ? 0.7 : 1 })}>
        <View style={{ flex: 1 }}>
          <Strong size={19} numberOfLines={2}>{s.title}</Strong>
          <Muted numberOfLines={3} style={{ marginTop: 3 }}>{sub}</Muted>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Num size={30} color={r.fresh ? colors.cyan : colors.text}>{r.big}</Num>
          <Muted>{r.small}</Muted>
        </View>
      </Pressable>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 }}>
        <Body size={16} color={colors.text2} style={{ flex: 1 }}>
          {s.bestLapMs ? <>{s.mine ? 'Your best ' : 'Their best '}<Strong size={16}>{lapTime(s.bestLapMs)}</Strong></> : 'No lap shared'}
        </Body>
        <InstallButton it={it} name={s.title} />
      </View>
      <InstallNote it={it} />
    </View>
  );
});
