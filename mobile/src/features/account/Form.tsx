/** The frame and fields the signed-out screens share. */
import { useState, type ReactNode, type Ref } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, TextInput, View, type TextInputInstance, type TextInputProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RacingLine } from '@/components/RacingLine';
import { Medium, Muted } from '@/components/ui';
import { colors, fonts, gutter, radius } from '@/theme';

/** The wallpaper sits outside the keyboard-avoiding part, so it does not jump when the keyboard opens. */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <RacingLine />
      <SafeAreaView style={{ flex: 1 }}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, paddingHorizontal: gutter, paddingBottom: 24, width: '100%', maxWidth: 480, alignSelf: 'center' }}>
            {children}
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

export function Field({ label, error, hint, secret, inputRef, ...input }: TextInputProps & { label: string; error?: string | null; hint?: string; secret?: boolean; inputRef?: Ref<TextInputInstance> }) {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Medium size={15} color={colors.text2}>{label}</Medium>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, backgroundColor: colors.panel, borderWidth: 1, borderRadius: radius.sm, borderColor: error ? colors.red : focus ? colors.cyan : colors.lineStrong }}>
        <TextInput ref={inputRef} accessibilityLabel={label} placeholderTextColor={colors.faint} selectionColor={colors.cyan} cursorColor={colors.cyan}
          autoCapitalize="none" autoCorrect={false} spellCheck={false} maxFontSizeMultiplier={1.3} {...input}
          secureTextEntry={secret && !show}
          onFocus={(e) => { setFocus(true); input.onFocus?.(e); }} onBlur={(e) => { setFocus(false); input.onBlur?.(e); }}
          style={[{ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 14, color: colors.text, fontFamily: fonts.body, fontSize: 17 }, { outlineStyle: 'none' } as object]} />
        {secret ? (
          <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'} onPress={() => setShow(!show)}
            style={{ minHeight: 48, minWidth: 60, alignItems: 'center', justifyContent: 'center' }}>
            <Medium size={15} color={colors.cyan}>{show ? 'Hide' : 'Show'}</Medium>
          </Pressable>
        ) : null}
      </View>
      {error ? <Muted accessibilityRole="alert" color={colors.red}>{error}</Muted> : hint ? <Muted size={14}>{hint}</Muted> : null}
    </View>
  );
}

export function TextLink({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', opacity: disabled ? 0.5 : 1 }}>
      <Medium color={colors.cyan}>{label}</Medium>
    </Pressable>
  );
}
