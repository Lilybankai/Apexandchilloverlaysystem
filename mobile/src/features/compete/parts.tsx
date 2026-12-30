/** Pieces the three Compete screens share. */
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Body, Empty, Icon, Medium, Muted, Screen, Segments, Strong, tap, Title } from '@/components/ui';
import { errorText } from '@/lib/data';
import { colors, fonts, gutter, radius } from '@/theme';
import { useCompeteBadge } from './summary';

export type Segment = 'index' | 'rivals' | 'schedule';
export const useNarrow = () => useWindowDimensions().width < 360;
const wide = { width: '100%', maxWidth: 720, alignSelf: 'center' } as const;

/** Title, the three segments, and a scrolling body. Segments replace the route, so Back never walks through them. */
export function CompeteScreen({ segment, right, below, children, onRefresh, refreshing }: { segment: Segment; right?: ReactNode; below?: ReactNode; children: ReactNode; onRefresh: () => void; refreshing: boolean }) {
  useCompeteBadge();
  const narrow = useNarrow();
  return (
    <Screen onRefresh={onRefresh} refreshing={refreshing} header={
      <View style={[wide, { maxWidth: wide.maxWidth + gutter * 2, paddingHorizontal: gutter, paddingTop: 10 }]}>
        <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Title>Compete</Title>
          {right}
        </View>
        <View style={{ marginTop: 8 }}>
          <Segments<Segment> value={segment} items={[{ key: 'index', label: narrow ? 'Boards' : 'Leaderboard' }, { key: 'rivals', label: 'Rivals' }, { key: 'schedule', label: 'Schedule' }]}
            onChange={(k) => router.replace(k === 'index' ? '/compete' : `/compete/${k}`)} />
        </View>
        {below}
      </View>
    }>
      <View style={[wide, { paddingTop: 12 }]}>{children}</View>
    </Screen>
  );
}

/** A quiet line above content: old data, or a result of what you just did. */
export function Note({ text, action, onAction, tone = colors.amber }: { text: string; action?: string; onAction?: () => void; tone?: string }) {
  return (
    <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, marginBottom: 8, paddingHorizontal: 12, borderRadius: radius.sm, backgroundColor: colors.panel, borderLeftWidth: 3, borderColor: tone }}>
      <Body size={14} color={colors.text2} style={{ flex: 1, paddingVertical: 8 }}>{text}</Body>
      {action ? <Pressable accessibilityRole="button" accessibilityLabel={action} onPress={onAction} style={{ minHeight: 44, justifyContent: 'center' }}><Strong size={14} color={colors.cyan}>{action}</Strong></Pressable> : null}
    </View>
  );
}
export const StaleNote = ({ error, onRetry }: { error: unknown; onRetry: () => void }) => <Note text={`Showing what was loaded last. ${errorText(error)}`} action="Try again" onAction={onRetry} />;
export const Failed = ({ what, error, onRetry }: { what: string; error: unknown; onRetry: () => void }) => <Empty title={`${what} did not load`} body={errorText(error)} action="Try again" onAction={onRetry} />;

/** A tappable name with a small arrow, for things that open a sheet. */
export function Opener({ label, hint, onPress, children }: { label: string; hint: string; onPress: () => void; children: ReactNode }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}. ${hint}`} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.7 : 1, flexShrink: 1 })}>
      <View style={{ flexShrink: 1 }}>{children}</View>
      <Icon d="m5 9 7 7 7-7" size={18} color={colors.cyan} width={2.5} />
    </Pressable>
  );
}

/** `turns`: for a screen that may lie on its side. An iPhone holds a sheet upright unless told. */
export function Sheet({ title, open, onClose, search, turns, children }: { title: string; open: boolean; onClose: () => void; turns?: boolean; search?: { value: string; set: (s: string) => void; label: string }; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={turns ? ['portrait', 'landscape'] : undefined}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(2,4,9,0.7)' }} />
        <View accessibilityViewIsModal style={[wide, { height: '82%', backgroundColor: colors.panel, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderWidth: 1, borderBottomWidth: 0, borderColor: colors.line }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingLeft: gutter, paddingRight: 8, paddingTop: 10 }}>
            <Title size={22} style={{ flex: 1 }}>{title}</Title>
            <Pressable accessibilityRole="button" accessibilityLabel="Done" onPress={onClose} style={{ minHeight: 44, minWidth: 60, alignItems: 'center', justifyContent: 'center' }}><Strong size={16} color={colors.cyan}>Done</Strong></Pressable>
          </View>
          {search ? (
            <TextInput value={search.value} onChangeText={search.set} placeholder={search.label} accessibilityLabel={search.label} placeholderTextColor={colors.muted} autoCorrect={false} clearButtonMode="while-editing" maxFontSizeMultiplier={1.3}
              style={{ height: 48, flexShrink: 0, marginHorizontal: gutter, marginTop: 6, paddingHorizontal: 14, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.body, fontSize: 16 }} />
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: 12, paddingBottom: 24 + insets.bottom }}>{children}</ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
export function useSearch(label: string) {
  const [value, set] = useState('');
  const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return { props: { value, set, label }, clear: () => set(''), hit: (...text: string[]) => fold(text.join(' ')).includes(fold(value.trim())) };
}

export function PickRow({ title, sub, on, onPress, role = 'button' }: { title: string; sub?: string; on: boolean; onPress: () => void; role?: 'button' | 'checkbox' }) {
  return (
    <Pressable accessibilityRole={role} accessibilityLabel={sub ? `${title}, ${sub}` : title} accessibilityState={role === 'checkbox' ? { checked: on } : { selected: on }} aria-checked={role === 'checkbox' ? on : undefined} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ flex: 1, paddingVertical: 6 }}>
        <Medium color={on ? colors.cyan : colors.text}>{title}</Medium>
        {sub ? <Muted size={14}>{sub}</Muted> : null}
      </View>
      {on ? <Icon d="m5 12 5 5 9-10" size={20} color={colors.cyan} width={2.5} /> : null}
    </Pressable>
  );
}
export const Label = ({ children }: { children: string }) => <Muted size={14} style={{ marginTop: 12, marginBottom: 8 }}>{children}</Muted>;
