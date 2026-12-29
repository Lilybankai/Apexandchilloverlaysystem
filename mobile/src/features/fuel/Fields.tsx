import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';
import { Medium, Muted, Num, tap } from '@/components/ui';
import { colors, fonts, radius } from '@/theme';

/** Label and note on the left, control on the right; on a narrow phone the control drops below. */
export function FieldRow({ label, note, children, last }: { label: string; note?: ReactNode; children: ReactNode; last?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 8, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderColor: colors.line }}>
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 126 }}>
        <Medium>{label}</Medium>
        {typeof note === 'string' ? <Muted size={14}>{note}</Muted> : note}
      </View>
      {children}
    </View>
  );
}

function Step({ label, sign, onStep, disabled }: { label: string; sign: '+' | '-'; onStep: () => void; disabled?: boolean }) {
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const latest = useRef(onStep);
  useEffect(() => { latest.current = onStep; });
  const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; };
  useEffect(() => stop, []);
  useEffect(() => { if (disabled) stop(); }, [disabled]);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled}
      onPress={() => { tap(); latest.current(); }} onLongPress={() => { stop(); timer.current = setInterval(() => latest.current(), 90); }} onPressOut={stop}
      style={({ pressed }) => ({ width: 46, height: 48, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : 1, backgroundColor: pressed ? colors.line : 'transparent' })}>
      <Num size={26} maxFontSizeMultiplier={1} color={colors.cyan}>{sign === '+' ? '+' : '–'}</Num>
    </Pressable>
  );
}

/**
 * A number with a step either side, or type it. The plan follows each keystroke,
 * as a number pad has no "done" key. `parse` returns null for anything unusable;
 * leaving the box like that puts back `own`, what the driver had set before (null: nothing).
 */
export function NumberField({ name, value, own, format, parse, step, onChange, unit, keyboard = 'decimal-pad', min, max, placeholder = '–' }: {
  name: string; value: number | null; own: number | null; format: (n: number) => string; parse: (t: string) => number | null; step: (n: number, dir: 1 | -1) => number;
  onChange: (n: number | null) => void; unit?: string; keyboard?: 'decimal-pad' | 'number-pad' | 'lap-time'; min: number; max: number; placeholder?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const start = useRef<number | null>(null);
  const shown = value === null ? '' : format(value);
  const commit = () => {
    if (draft === null) return;
    if (parse(draft) === null) { setBad(draft.trim() !== ''); if (own !== start.current) onChange(start.current); }
    setDraft(null);
  };
  const type = (t: string) => {
    const text = t.slice(0, 10), n = parse(text);
    setDraft(text);
    if (n !== null && n !== value) onChange(n);
  };
  const move = (dir: 1 | -1) => { setBad(false); setDraft(null); if (value !== null) onChange(Math.min(max, Math.max(min, step(value, dir)))); };
  const wide = keyboard === 'lap-time';
  return (
    <View style={{ alignItems: 'flex-end' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 50, borderWidth: 1, borderColor: bad ? colors.amber : draft !== null ? colors.cyan : colors.line, borderRadius: radius.md, backgroundColor: colors.panel, overflow: 'hidden' }}>
        <Step label={`${name}: less`} sign="-" onStep={() => move(-1)} disabled={value === null || value <= min} />
        <TextInput accessibilityLabel={unit ? `${name}, ${unit}` : name} value={draft ?? shown} placeholder={placeholder} placeholderTextColor={colors.faint} maxFontSizeMultiplier={1.1}
          onFocus={() => { setBad(false); start.current = own; setDraft(shown); }} onChangeText={type} onBlur={commit} onSubmitEditing={commit} selectTextOnFocus returnKeyType="done"
          keyboardType={keyboard === 'lap-time' ? (Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'number-pad') : keyboard} autoCorrect={false}
          style={[{ width: wide ? 100 : unit ? 56 : 72, height: 48, padding: 0, textAlign: unit ? 'right' : 'center', fontFamily: fonts.display, fontSize: 22, color: colors.text }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]} />
        {unit ? <Muted size={14} maxFontSizeMultiplier={1.1} numberOfLines={1} style={{ width: 34, paddingLeft: 4 }}>{unit}</Muted> : null}
        <Step label={`${name}: more`} sign="+" onStep={() => move(1)} disabled={value === null || value >= max} />
      </View>
      {bad ? <Muted size={13} color={colors.amber} style={{ marginTop: 4 }} accessibilityLiveRegion="polite">{wide ? 'Type it like 1:42.8' : `Use ${format(min)} to ${format(max)}`}</Muted> : null}
    </View>
  );
}

/** The way back from a typed number. */
export function TypedNote({ back, onBack }: { back: string; onBack: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => { tap(); onBack(); }} hitSlop={{ top: 10, bottom: 14, left: 10, right: 10 }} style={{ alignSelf: 'flex-start' }}>
      <Muted size={14} color={colors.cyan}>{back}</Muted>
    </Pressable>
  );
}
