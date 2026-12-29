/** The shared kit. Screens compose these; they do not restyle raw Text. */
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import {
  ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
  type StyleProp, type TextProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { colors, fonts, gutter, radius } from '@/theme';

type TProps = TextProps & { size?: number; color?: string; style?: StyleProp<TextStyle> };
const mk = (family: string, size: number, color: string, lh: number) =>
  function T({ size: s = size, color: c = color, style, ...rest }: TProps) {
    // Phone text-size settings are honoured, but capped: these are dense instruments.
    return <Text maxFontSizeMultiplier={1.3} {...rest}
      style={[{ fontFamily: family, fontSize: s, lineHeight: Math.round(s * lh), color: c, fontVariant: ['tabular-nums'] }, style]} />;
  };
export const Body = mk(fonts.body, 15, colors.text, 1.35);
export const Muted = mk(fonts.body, 15, colors.muted, 1.35);
export const Strong = mk(fonts.semi, 18, colors.text, 1.3);
export const Medium = mk(fonts.medium, 16, colors.text, 1.3);
/** Big numbers. */
export const Num = mk(fonts.display, 26, colors.text, 1.12);
export const Title = (p: TProps) => <Num accessibilityRole="header" size={26} {...p}
  style={[{ letterSpacing: 1, textTransform: 'uppercase' }, p.style]} />;

export const tap = () => { if (Platform.OS !== 'web') void Haptics.selectionAsync(); };

/** Page frame: safe area, optional wallpaper behind, pull to refresh. Bottom inset belongs to the tab bar. */
export function Screen({ children, scroll = true, background, header, onRefresh, refreshing = false, edges = ['top'], padded = true }: {
  children: ReactNode; scroll?: boolean; background?: ReactNode; header?: ReactNode;
  onRefresh?: () => void; refreshing?: boolean; edges?: ('top' | 'bottom')[]; padded?: boolean;
}) {
  const pad = padded ? { paddingHorizontal: gutter } : null;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {background}
      <SafeAreaView style={{ flex: 1 }} edges={edges}>
        {header}
        {scroll ? (
          <ScrollView contentContainerStyle={[{ paddingBottom: 28 }, pad]} keyboardShouldPersistTaps="handled"
            refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.cyan} colors={[colors.cyan]} progressBackgroundColor={colors.panel} /> : undefined}>
            {children}
          </ScrollView>
        ) : <View style={[{ flex: 1 }, pad]}>{children}</View>}
      </SafeAreaView>
    </View>
  );
}

export function BackHeader({ title, sub, backLabel = 'Back' }: { title: string; sub?: string; backLabel?: string }) {
  return (
    <View style={{ paddingHorizontal: gutter, paddingTop: 6, paddingBottom: 14 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={backLabel} hitSlop={8}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, alignSelf: 'flex-start' }}>
        <Icon d="m15 5-7 7 7 7" size={18} color={colors.cyan} width={2.5} />
        <Medium color={colors.cyan}>{backLabel}</Medium>
      </Pressable>
      <Title>{title}</Title>
      {sub ? <Muted style={{ marginTop: 4 }}>{sub}</Muted> : null}
    </View>
  );
}

export function Icon({ d, size = 20, color = colors.text, width = 2 }: { d: string; size?: number; color?: string; width?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none"><Path d={d} stroke={color} strokeWidth={width} /></Svg>;
}
export const icons = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z',
  team: 'M3 5h18v11H3zM8 20h8M7 12l3-3 3 2 4-4',
  review: 'M3 17l5-6 4 3 4-8 5 5M3 21h18',
  compete: 'M7 4h10v5a5 5 0 0 1-10 0zM12 14v6M8 20h8M7 5H4c0 4 1 5 3 5M17 5h3c0 4-1 5-3 5',
  setups: 'M6 3v6M6 13v8M12 3v10M12 17v4M18 3v3M18 10v11M4 11h4M10 15h4M16 8h4',
  bell: 'M6 10a6 6 0 0 1 12 0v5l2 3H4l2-3zM10 21h4',
  pc: 'M3 4h18v12H3zM9 20h6M12 16v4',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  fuel: 'M5 21V4h9v17M3 21h13M5 11h9M14 8l4 3v7a2 2 0 0 0 3 0V9l-3-3',
  flag: 'M5 21V4M5 4h13l-3 4 3 4H5',
  chevron: 'm9 5 7 7-7 7',
} as const;

export function Button({ label, onPress, kind = 'primary', disabled, busy, style }: {
  label: string; onPress?: () => void; kind?: 'primary' | 'outline' | 'dark' | 'done' | 'danger'; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const fg = { primary: '#fff', outline: colors.text, dark: colors.text, done: colors.green, danger: colors.red }[kind];
  const border = { primary: 'transparent', outline: colors.lineStrong, dark: colors.bg, done: colors.green, danger: colors.red }[kind];
  const off = disabled || busy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off}
      onPress={() => { tap(); onPress?.(); }}
      style={({ pressed }) => [styles.btn, { borderColor: border, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }, kind === 'dark' && { backgroundColor: colors.bg }, style]}>
      {kind === 'primary' ? <LinearGradient colors={colors.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} /> : null}
      {busy ? <ActivityIndicator color={fg} /> : <Strong size={16} color={fg} style={{ textAlign: 'center' }}>{label}</Strong>}
    </Pressable>
  );
}

export function GradientCard({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <LinearGradient colors={colors.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[{ borderRadius: radius.md, padding: 16 }, style]}>{children}</LinearGradient>;
}
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 16 }, style]}>{children}</View>;
}

/** The boxed tab strip under a page title. */
export function Segments<K extends string>({ items, value, onChange }: { items: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  return (
    <View accessibilityRole="tablist" style={styles.segs}>
      {items.map((i) => {
        const on = i.key === value;
        return (
          <Pressable key={i.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => { if (!on) { tap(); onChange(i.key); } }}
            style={[styles.seg, on && { backgroundColor: colors.line }]}>
            <Strong size={15} numberOfLines={1} color={on ? colors.text : colors.muted}>{i.label}</Strong>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Pill({ label, on, onPress }: { label: string; on?: boolean; onPress?: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!on }} onPress={() => { tap(); onPress?.(); }}
      style={{ height: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: on ? colors.cyan : colors.line, backgroundColor: colors.panel, justifyContent: 'center' }}>
      <Strong size={15} numberOfLines={1} color={on ? colors.cyan : colors.text2}>{label}</Strong>
    </Pressable>
  );
}

/** A full-width row with a switch: the whole row is the target. */
export function SwitchRow({ title, sub, value, onChange, titleColor, disabled }: { title: string; sub?: string; value: boolean; onChange: (v: boolean) => void; titleColor?: string; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="switch" accessibilityLabel={title} accessibilityState={{ checked: value, disabled: !!disabled }} aria-checked={value} disabled={disabled}
      onPress={() => { tap(); onChange(!value); }}
      style={{ minHeight: 62, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 14, borderBottomWidth: 1, borderColor: colors.line, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ flex: 1 }}>
        <Medium size={17} color={titleColor}>{title}</Medium>
        {sub ? <Muted size={14} style={{ marginTop: 2 }}>{sub}</Muted> : null}
      </View>
      <View style={{ width: 48, height: 28, borderRadius: 14, padding: 3, alignItems: value ? 'flex-end' : 'flex-start', backgroundColor: value ? colors.cyan : colors.line }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: value ? colors.onCyan : colors.muted }} />
      </View>
    </Pressable>
  );
}

/** A tappable list line: title, sub, and something on the right. */
export function LinkRow({ title, sub, right, onPress, last }: { title: string; sub?: string; right?: ReactNode; onPress?: () => void; last?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={!onPress} onPress={() => { tap(); onPress?.(); }}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 16, paddingVertical: 15, borderBottomWidth: last ? 0 : 1, borderColor: colors.line, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flex: 1 }}>
        <Strong>{title}</Strong>
        {sub ? <Muted style={{ marginTop: 2 }}>{sub}</Muted> : null}
      </View>
      {typeof right === 'string' ? <Num>{right}</Num> : right}
    </Pressable>
  );
}

export function Bar({ value, color = colors.text, height = 10 }: { value: number; color?: string; height?: number }) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100;
  return <View style={{ height, backgroundColor: colors.line }}><View style={{ height, width: `${pct}%`, backgroundColor: color }} /></View>;
}

export function LiveDot({ color = colors.green, size = 8 }: { color?: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <View accessibilityLabel={label} style={{ padding: 40, alignItems: 'center' }}><ActivityIndicator color={colors.cyan} /></View>;
}
/** Empty and error states: say what is missing and what to do about it. */
export function Empty({ title, body, action, onAction }: { title: string; body?: string; action?: string; onAction?: () => void }) {
  return (
    <View style={{ paddingVertical: 32, gap: 6 }}>
      <Num size={24}>{title}</Num>
      {body ? <Muted>{body}</Muted> : null}
      {action ? <Button kind="outline" label={action} onPress={onAction} style={{ marginTop: 12 }} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: 48, borderRadius: radius.sm, borderWidth: 1, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  segs: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md },
  seg: { flex: 1, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, paddingHorizontal: 4 },
});
