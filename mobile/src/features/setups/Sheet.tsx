import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, Num } from '@/components/ui';
import { colors, gutter, radius } from '@/theme';

/** A panel that comes up over the screen. The caller keeps its own state; the Android back button closes it. */
export function Sheet({ open, title, onClose, onBack, footer, children, scrollKey }: {
  open: boolean; title: string; onClose: () => void; onBack?: () => void; footer?: ReactNode; children: ReactNode; scrollKey?: string;
}) {
  const inset = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onBack ?? onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end', alignItems: 'center' }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(3,5,10,0.72)' }]} />
        <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 640, height: '90%', backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, borderWidth: 1, borderBottomWidth: 0, borderColor: colors.line }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: gutter, paddingRight: 8, paddingTop: 10, paddingBottom: 6 }}>
            {onBack ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={{ width: 44, height: 44, marginLeft: -12, alignItems: 'center', justifyContent: 'center' }}>
                <Icon d="m15 5-7 7 7 7" size={20} color={colors.cyan} width={2.5} />
              </Pressable>
            ) : null}
            <Num accessibilityRole="header" size={24} numberOfLines={2} style={{ flex: 1 }}>{title}</Num>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
              <Icon d="M6 6l12 12M18 6 6 18" color={colors.muted} />
            </Pressable>
          </View>
          <ScrollView key={scrollKey} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: footer ? 20 : 20 + inset.bottom }}>{children}</ScrollView>
          {footer ? <View style={{ paddingHorizontal: gutter, paddingTop: 12, paddingBottom: 12 + inset.bottom, borderTopWidth: 1, borderColor: colors.line }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}
