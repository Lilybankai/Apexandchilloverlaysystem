/** Small pieces shared by the pit wall and the stint plan. */
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View, type TextInputProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, Muted, Num, Segments, Strong, tap } from '@/components/ui';
import { colors, fonts, gutter, radius } from '@/theme';

/** Keeps lines readable on a tablet. */
export const Column = ({ children }: { children: ReactNode }) => <View style={{ width: '100%', maxWidth: 680, alignSelf: 'center' }}>{children}</View>;
export const Pad = ({ children, top = 12, bottom = 0, line }: { children: ReactNode; top?: number; bottom?: number; line?: boolean }) =>
  <View style={{ paddingHorizontal: gutter, paddingTop: top, paddingBottom: bottom, borderBottomWidth: line ? 1 : 0, borderColor: colors.line }}>{children}</View>;
export const H2 = ({ children }: { children: string }) => <Muted accessibilityRole="header" size={15} style={{ marginBottom: 6 }}>{children}</Muted>;

export const TeamTabs = ({ value }: { value: 'wall' | 'stints' }) => (
  <View style={{ marginTop: 12, marginHorizontal: gutter }}>
    <Segments items={[{ key: 'wall', label: 'Pit wall' }, { key: 'stints', label: 'Stints' }]} value={value}
      onChange={(k) => router.replace(k === 'wall' ? '/team' : '/team/stints')} />
  </View>
);

/** A panel that slides up over the screen. */
export function Sheet({ title, sub, open, onClose, children }: { title: string; sub?: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(3,5,10,0.7)' }} />
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 680, maxHeight: '88%', alignSelf: 'center', backgroundColor: colors.panel, borderTopWidth: 1, borderColor: colors.lineStrong, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingLeft: gutter, paddingRight: 8, paddingTop: 12 }}>
            <View style={{ flex: 1, paddingTop: 6 }}>
              <Num accessibilityRole="header" size={24}>{title}</Num>
              {sub ? <Muted style={{ marginTop: 2 }}>{sub}</Muted> : null}
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
              <Icon d="M6 6l12 12M18 6 6 18" color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: 12, paddingBottom: 20 + inset.bottom }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** A square-cornered choice that can be on or off. */
export function Chip({ label, on, onPress, wide, multi }: { label: string; on?: boolean; onPress: () => void; wide?: boolean; multi?: boolean }) {
  return (
    <Pressable accessibilityRole={multi ? 'checkbox' : 'button'} accessibilityState={multi ? { checked: !!on } : { selected: !!on }} aria-checked={multi ? !!on : undefined}
      onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minHeight: 44, flexGrow: wide ? 1 : 0, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: on ? colors.cyan : colors.line, backgroundColor: on ? colors.raised : colors.bg, opacity: pressed ? 0.7 : 1 })}>
      <Strong size={15} color={on ? colors.cyan : colors.text2}>{label}</Strong>
    </Pressable>
  );
}
export const Wrap = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>;
export const Field = (p: TextInputProps) => (
  <TextInput placeholderTextColor={colors.faint} maxFontSizeMultiplier={1.3} {...p}
    style={[{ minHeight: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.body, fontSize: 16, paddingHorizontal: 14 }, p.style]} />
);
export const Bad = ({ text }: { text: string | null | undefined }) => (text ? <Muted accessibilityLiveRegion="polite" color={colors.amber} style={{ marginTop: 10 }}>{text}</Muted> : null);
