/** One button. Lit solid when the PC says it is on; the icon turns to a tick or a cross with the answer. */
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Icon, Num, Strong } from '@/components/ui';
import { colors, fonts, radius } from '@/theme';
import { ICONS, type Action } from './actions';
import type { Reading } from './demo-pc';
import type { Colour, Key as BoardKey } from './layout';
import type { Mark } from './press';

export const HUE: Record<Colour, string> = { white: colors.text2, cyan: colors.cyan, violet: colors.violetText, amber: colors.amber, green: colors.green };
/** Long enough that a knock does not do it, short enough on a straight. */
const HOLD_MS = 650;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Props = {
  k: BoardKey; action: Action; w: number; h: number; reading: Reading; mark?: Mark;
  onPress: (dir: 1 | -1) => void;
  /** In edit mode a touch chooses the button and nothing is sent. */
  edit?: { selected: boolean; onSelect: () => void };
};
export function KeyView({ k, action, w, h, reading, mark, onPress, edit }: Props) {
  const hue = HUE[k.colour];
  const phase = edit ? undefined : mark?.phase;
  const lit = !!reading.on && phase !== 'failed';
  const ink = lit ? colors.onCyan : colors.text;
  const small = Math.min(w, h);
  const label = clamp(small * 0.155, 15, 32), icon = clamp(small * 0.32, 22, 76);
  const [hint, setHint] = useState(false);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => setHint(false), 1400);
    return () => clearTimeout(t);
  }, [hint]);
  const fill = useSharedValue(0);
  const rise = useAnimatedStyle(() => ({ height: `${fill.value * 100}%` }));

  const said = phase === 'waiting' ? 'Sending' : phase === 'done' ? 'Done' : phase === 'failed' ? mark!.why! : hint ? 'Keep holding' : reading.value;
  const saidInk = lit ? colors.onCyan : phase === 'failed' ? colors.red : phase === 'done' ? colors.green : hint ? colors.amber : colors.text2;
  const art = phase === 'done' ? ICONS.check : phase === 'failed' ? ICONS.cross : ICONS[action.icon];
  const artInk = lit ? colors.onCyan : phase === 'done' ? colors.green : phase === 'failed' ? colors.red : hue;
  const box = {
    width: w, height: h, borderRadius: clamp(small * 0.11, radius.md, 20), overflow: 'hidden' as const, borderWidth: 2,
    borderColor: edit?.selected ? colors.text : phase === 'failed' ? colors.red : phase === 'waiting' ? hue : lit ? hue : `${hue}40`,
    borderStyle: edit && !edit.selected ? 'dashed' as const : 'solid' as const,
    backgroundColor: lit ? hue : colors.panel,
  };
  const wash = lit ? null : <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: hue, opacity: 0.09 }} />;
  const spoken = [action.label, said].filter(Boolean).join(', ');

  if (action.step) {
    // On a narrow button the two halves go under the value: bigger to hit, and a word like Medium fits whole.
    const stacked = w < 270 && h >= 128;
    const side = clamp(w * 0.28, 64, 130), foot = Math.max(64, h * 0.46), value = reading.value ?? '-', name = clamp(label * 0.85, 14, 26);
    const size = clamp(Math.min(small * 0.27, (stacked ? w - 24 : w - side * 2 - 12) / (value.length * 0.62)), 15, 50);
    const half = (dir: 1 | -1) => {
      const sign = <Icon d={dir > 0 ? ICONS.plus : ICONS.minus} size={icon} color={hue} width={2.5} />;
      const look = (pressed: boolean) => ({ ...(stacked ? { flex: 1, height: foot } : { width: side }), alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: pressed ? `${hue}55` : `${hue}1f` });
      return edit ? <View style={look(false)}>{sign}</View> : (
        <Pressable accessibilityRole="button" accessibilityLabel={`${action.label}, ${dir > 0 ? 'more' : 'less'}`} onPress={() => onPress(dir)} style={({ pressed }) => look(pressed)}>{sign}</Pressable>
      );
    };
    const middle = (
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={spoken} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
        <Num size={size} numberOfLines={1} color={phase === 'failed' ? colors.red : phase === 'waiting' ? colors.muted : colors.text}>{value}</Num>
        <Strong size={name} numberOfLines={2} color={phase === 'failed' ? colors.red : colors.text2} style={{ textAlign: 'center', lineHeight: Math.round(name * 1.18), fontFamily: fonts.num }}>{phase === 'failed' ? mark!.why : action.label}</Strong>
      </View>
    );
    const body = stacked ? <View style={{ flex: 1 }}>{middle}<View style={{ flexDirection: 'row', gap: 2 }}>{half(-1)}{half(1)}</View></View> : <>{half(-1)}{middle}{half(1)}</>;
    return edit
      ? <Pressable accessibilityRole="button" accessibilityLabel={action.label} accessibilityState={{ selected: edit.selected }} onPress={edit.onSelect} style={box}><View pointerEvents="none" style={{ flex: 1, flexDirection: 'row' }}>{wash}{body}</View></Pressable>
      : <View style={[box, { flexDirection: 'row' }]}>{wash}{body}</View>;
  }

  const hold = k.hold && !edit;
  const flat = h < 92;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} accessibilityHint={hold ? 'Press and hold' : undefined}
      accessibilityState={{ selected: edit ? edit.selected : lit, busy: phase === 'waiting' }} aria-pressed={edit ? undefined : lit}
      delayLongPress={HOLD_MS}
      onPressIn={() => { if (hold) fill.value = withTiming(1, { duration: HOLD_MS }); }}
      onPressOut={() => { cancelAnimation(fill); fill.value = withTiming(0, { duration: 140 }); }}
      onLongPress={hold ? () => onPress(1) : undefined}
      onPress={() => (edit ? edit.onSelect() : hold ? setHint(true) : onPress(1))}
      style={({ pressed }) => [box, { flexDirection: flat ? 'row' : 'column', alignItems: 'center', justifyContent: 'center', gap: flat ? 10 : clamp(h * 0.05, 4, 12), paddingHorizontal: 6 }, pressed && !hold && { transform: [{ scale: 0.97 }], borderColor: hue }]}>
      {wash}
      {hold ? <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: hue, opacity: 0.45 }, rise]} /> : null}
      <Icon d={art} size={icon} color={artInk} width={2.2} />
      <View style={{ alignItems: flat ? 'flex-start' : 'center', flexShrink: 1 }}>
        <Strong size={label} numberOfLines={2} color={ink} style={{ textAlign: flat ? 'left' : 'center', lineHeight: Math.round(label * 1.18), fontFamily: fonts.num }}>{action.label}</Strong>
        {said ? <Strong size={clamp(label * 0.85, 14, 26)} numberOfLines={2} color={saidInk} style={{ textAlign: flat ? 'left' : 'center', lineHeight: Math.round(clamp(label * 0.85, 14, 26) * 1.18), marginTop: 2 }}>{said}</Strong>
          : hold ? <Strong size={clamp(label * 0.8, 14, 22)} color={colors.muted} style={{ marginTop: 2 }}>Hold</Strong> : null}
      </View>
    </Pressable>
  );
}
