/** The card drawn in ordinary React Native, for the demo and for reviewing the design. */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Medium, Muted, Num, Strong } from '@/components/ui';
import { clock } from '@/lib/format';
import { colors } from '@/theme';
import { quietText, type Card, type CardTone } from './card';

const TONE: Record<CardTone, string> = { now: colors.red, soon: colors.amber, ok: colors.green, plain: colors.text };

export function CardPreview({ card: c, now }: { card: Card; now: number }) {
  const left = !c.live ? null : c.ends ? clock(Math.max(0, c.ends - now / 1000)) : c.left === '–' ? null : c.left;
  const stat = (label: string, value: string, flex = 1) => (
    <View style={{ flex }}>
      <Muted size={12} numberOfLines={1}>{label}</Muted>
      <Num size={22} numberOfLines={1} adjustsFontSizeToFit>{value}</Num>
    </View>
  );
  return (
    <View accessible style={{ backgroundColor: colors.bg, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 14, gap: 12, borderWidth: 1, borderColor: colors.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Num size={56} color={colors.cyan} maxFontSizeMultiplier={1} style={{ lineHeight: 56, opacity: c.live ? 1 : 0.45 }}>{c.pos}</Num>
        <View style={{ flex: 1 }}>
          <Num size={c.live ? 24 : 20} numberOfLines={1} color={c.live ? TONE[c.tone] : colors.amber}>{c.live ? c.call : quietText(c)}</Num>
          <Muted size={14} numberOfLines={1}>{[c.who, c.cls].filter(Boolean).join(', ')}</Muted>
        </View>
        {left ? <View style={{ alignItems: 'flex-end' }}><Num size={20}>{left}</Num><Muted size={12}>left</Muted></View> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 10, opacity: c.live ? 1 : 0.45 }}>
        {stat(c.unit === 'energy' ? 'Energy laps' : c.unit ? 'Fuel laps' : 'Laps left', c.laps)}
        {stat(`Ahead ${c.aheadCar}`.trim(), c.ahead)}
        {stat(`Behind ${c.behindCar}`.trim(), c.behind)}
        {stat('Last lap', c.last, 1.3)}
      </View>
    </View>
  );
}

const Pill = ({ children }: { children: ReactNode }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', alignSelf: 'center', width: 230, height: 37, borderRadius: 19, paddingHorizontal: 14, backgroundColor: '#000' }}>{children}</View>
);
/** A lock screen and a Dynamic Island, near enough to judge the card by. */
export function LockScreenPreview({ card: c, now }: { card: Card; now: number }) {
  const d = new Date(now), two = (n: number) => String(n).padStart(2, '0');
  return (
    <View style={{ borderRadius: 28, paddingTop: 10, paddingBottom: 12, paddingHorizontal: 10, backgroundColor: '#16243a', borderWidth: 1, borderColor: colors.lineStrong }}>
      <Pill>
        <Strong size={16} color={colors.cyan}>{c.pos}</Strong>
        <Strong size={14} color={c.live ? TONE[c.tone] : colors.amber}>{!c.live ? 'No signal' : c.call === 'Box this lap' ? 'BOX' : c.laps === '–' ? c.last : `${c.laps} laps`}</Strong>
      </Pill>
      <View style={{ alignItems: 'center', paddingTop: 18, paddingBottom: 22 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Medium size={16} color={colors.text2}>{d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</Medium>
        <Num size={72} style={{ lineHeight: 76 }}>{two(d.getHours())}:{two(d.getMinutes())}</Num>
      </View>
      <CardPreview card={c} now={now} />
    </View>
  );
}
