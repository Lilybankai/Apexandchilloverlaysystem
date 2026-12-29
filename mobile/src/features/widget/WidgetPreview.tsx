/** The widget drawn in ordinary React Native, to look at in a browser. The real ones are ApexNext.ios.tsx and ApexNext.android.tsx: change them together. */
import { Text, View, type TextStyle } from 'react-native';
import { clock } from '@/lib/format';
import { colors } from '@/theme';
import { buildWidget, type WidgetState } from './widget';

export type PreviewSize = 'small' | 'medium' | 'lock' | 'android';
const HOUR = 3600000;
export const sampleData = (now: number): WidgetState => ({
  at: now, calendar: true,
  races: [{ title: 'GT3 Sprint Round 5', track: 'Monza', startsAt: new Date(now + 2 * HOUR + 14 * 60000 + 9000).toISOString(), belled: true }],
  week: { monday: new Date(now - ((new Date(now).getUTCDay() + 6) % 7) * 24 * HOUR).toISOString().slice(0, 10), clean: 41, laps: 49, drivingMs: 7800000, at: now },
  pc: { on: true, at: now - 20000 },
});
/** SwiftUI's own wording for a start more than a day off. */
const relative = (ms: number) => { const d = Math.floor(ms / (24 * HOUR)), h = Math.floor((ms % (24 * HOUR)) / HOUR); return `${d} ${d === 1 ? 'day' : 'days'}, ${h} hr`; };
const system = '-apple-system, "SF Pro Text", Roboto, "Segoe UI", sans-serif';

function T({ children, size, color, weight = '400', lines = 1 }: { children: string; size: number; color: string; weight?: TextStyle['fontWeight']; lines?: number }) {
  return <Text numberOfLines={lines} allowFontScaling={false} style={{ fontFamily: system, fontSize: size, lineHeight: Math.round(size * 1.2), color, fontWeight: weight, fontVariant: ['tabular-nums'] }}>{children}</Text>;
}

export function WidgetPreview({ size, data, now = Date.now() }: { size: PreviewSize; data?: WidgetState; now?: number }) {
  const p = buildWidget(data ?? sampleData(now), now), left = p.startsAt - now;
  const small = size === 'small';
  const countdown = (s: number) => (p.note ? null : p.soon ? <T size={s} weight="700" color={colors.text}>{clock(left / 1000)}</T> : <T size={Math.round(s * 0.72)} weight="700" color={colors.text}>{relative(left)}</T>);
  const dot = (d: number) => <View style={{ width: d, height: d, borderRadius: d, backgroundColor: p.pcOn ? colors.green : colors.muted }} />;
  const pcLine = (s: number, text: string, d = 6) => (text ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>{dot(d)}<T size={s} weight="500" color={colors.text2}>{text}</T></View> : null);
  const card = { backgroundColor: colors.bg, overflow: 'hidden' } as const;

  if (size === 'lock') return (
    <View style={{ width: 160, height: 72, justifyContent: 'center', gap: 1 }}>
      <T size={15} weight="600" color={colors.text} lines={p.note ? 2 : 1}>{p.note || p.name}</T>
      {p.note ? <T size={12} color={colors.text2} lines={2}>{p.noteSub || p.when}</T> : <T size={12} color={colors.text2}>{p.track ? `${p.when}, ${p.track}` : p.when}</T>}
      {countdown(20)}
    </View>
  );
  if (size === 'android') return (
    <View style={[card, { width: 250, height: 150, borderRadius: 20, padding: 14, justifyContent: 'center' }]}>
      <T size={14} weight="700" color={colors.cyan}>{p.date}</T>
      {p.note ? <T size={18} weight="700" color={colors.text} lines={2}>{p.note}</T> : <T size={19} weight="700" color={colors.text}>{p.name}</T>}
      {p.noteSub ? <T size={13} color={colors.muted} lines={2}>{p.noteSub}</T> : null}
      {p.track ? <T size={13} color={colors.muted}>{p.track}</T> : null}
      {p.week || p.pcDate ? <View style={{ height: 8 }} /> : null}
      {p.week ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}><T size={18} weight="700" color={colors.text}>{p.week}</T><T size={12} color={colors.text2}>{`${p.weekUnit}, ${p.weekDate}`}</T></View> : null}
      {pcLine(12, p.pcDate, 7)}
    </View>
  );
  const race = p.note ? (
    <View style={{ gap: 4 }}>
      <T size={13} weight="600" color={colors.cyan}>{p.when}</T>
      <T size={18} weight="700" color={colors.text} lines={3}>{p.note}</T>
      {p.noteSub ? <T size={13} color={colors.muted} lines={3}>{p.noteSub}</T> : null}
    </View>
  ) : (
    <View style={{ gap: 1 }}>
      <T size={13} weight="600" color={colors.cyan}>{p.when}</T>
      <T size={small ? 15 : 18} weight="600" color={colors.text} lines={small ? 1 : 2}>{p.name}</T>
      {p.track ? <T size={small ? 12 : 13} color={colors.muted}>{p.track}</T> : null}
    </View>
  );
  if (small) return (
    <View style={[card, { width: 158, height: 158, borderRadius: 22, padding: 16 }]}>
      {race}
      <View style={{ flex: 1 }} />
      {countdown(27)}
      {p.week ? <T size={12} weight="500" color={colors.text2}>{`${p.week} ${p.weekUnit}`}</T> : null}
      {pcLine(11, p.pc)}
    </View>
  );
  return (
    <View style={[card, { width: 338, height: 158, borderRadius: 22, padding: 16, flexDirection: 'row', gap: 14 }]}>
      <View style={{ flex: 1 }}>{race}<View style={{ flex: 1 }} />{countdown(34)}</View>
      {p.week || p.pc ? <View style={{ width: 1, backgroundColor: colors.line }} /> : null}
      {p.week || p.pc ? (
        <View style={{ width: 112 }}>
          {p.week ? (
            <>
              <T size={13} weight="500" color={colors.text2}>{p.weekLabel}</T>
              <T size={34} weight="700" color={colors.text}>{p.week}</T>
              <T size={12} color={colors.muted}>{p.weekUnit}</T>
              {p.weekTime ? <T size={12} color={colors.muted}>{`${p.weekTime} driven`}</T> : null}
            </>
          ) : null}
          <View style={{ flex: 1 }} />
          {pcLine(12, p.pc)}
        </View>
      ) : null}
    </View>
  );
}
