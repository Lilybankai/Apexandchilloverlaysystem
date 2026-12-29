/** A month to pick a day from. Weeks start on Monday. */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, Medium, Muted, Strong, tap } from '@/components/ui';
import { colors, radius } from '@/theme';
import { Sheet } from './parts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function DaySheet({ value, onPick, onClose }: { value: Date; onPick: (d: Date) => void; onClose: () => void }) {
  const [month, setMonth] = useState(new Date(value.getFullYear(), value.getMonth(), 1));
  const y = month.getFullYear(), m = month.getMonth(), days = new Date(y, m + 1, 0).getDate(), blank = (month.getDay() + 6) % 7, today = new Date().toDateString();
  const cells = [...Array<null>(blank).fill(null), ...Array.from({ length: days }, (_, i) => new Date(y, m, i + 1))];
  const turn = (by: number, label: string, d: string) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { tap(); setMonth(new Date(y, m + by, 1)); }} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}><Icon d={d} color={colors.cyan} width={2.5} /></Pressable>
  );
  return (
    <Sheet open title="Which day?" onClose={onClose}>
      <View style={{ maxWidth: 420, width: '100%', alignSelf: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {turn(-1, 'Month before', 'm15 5-7 7 7 7')}
          <Strong accessibilityLiveRegion="polite" style={{ flex: 1, textAlign: 'center' }}>{MONTHS[m]} {y}</Strong>
          {turn(1, 'Month after', 'm9 5 7 7-7 7')}
        </View>
        <View style={{ flexDirection: 'row' }}>{['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <Muted key={i} size={14} style={{ width: `${100 / 7}%`, textAlign: 'center' }}>{d}</Muted>)}</View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {cells.map((d, i) => {
            const on = d?.toDateString() === value.toDateString();
            return (
              <View key={i} style={{ width: `${100 / 7}%`, height: 48, padding: 2 }}>
                {d ? (
                  <Pressable accessibilityRole="button" accessibilityLabel={`${d.getDate()} ${MONTHS[m]}`} accessibilityState={{ selected: on }} onPress={() => { tap(); onPick(d); onClose(); }}
                    style={{ flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: on ? colors.cyan : 'transparent', borderWidth: d.toDateString() === today ? 1 : 0, borderColor: colors.lineStrong }}>
                    <Medium color={on ? colors.onCyan : colors.text}>{d.getDate()}</Medium>
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    </Sheet>
  );
}
