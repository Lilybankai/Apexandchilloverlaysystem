/** The tools for the chosen button, or for the page when none is chosen. */
import { Pressable, ScrollView, View } from 'react-native';
import { Icon, Medium, Muted, Strong, tap } from '@/components/ui';
import { colors, radius } from '@/theme';
import { actionFor, ICONS } from './actions';
import { HUE } from './Key';
import { COLOURS, type Colour, type Key, type Page } from './layout';

const COLOUR_NAMES: Record<Colour, string> = { white: 'White', cyan: 'Blue', violet: 'Violet', amber: 'Amber', green: 'Green' };
type Tools = {
  page: Page; chosen?: Key; moving: boolean; side: boolean;
  onAdd: () => void; onPage: () => void; onMove: () => void; onRemove: () => void;
  onChange: (c: Partial<Pick<Key, 'span' | 'colour' | 'hold'>>) => void;
};
export function EditPanel({ page, chosen, moving, side, onAdd, onPage, onMove, onRemove, onChange }: Tools) {
  const step = !!chosen && !!actionFor(chosen.action)?.step;
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;
  return (
    <ScrollView style={side ? { width: 236, flexGrow: 0 } : { flexGrow: 0 }} contentContainerStyle={{ gap: 10, padding: 12, backgroundColor: colors.panel, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line }}>
      {chosen ? (
        <>
          <View>
            <Strong size={17} numberOfLines={1}>{actionFor(chosen.action)!.label}</Strong>
            <Muted size={14}>{moving ? 'Now touch the button whose place it should take.' : step ? 'Minus and plus, so always wide.' : chosen.hold ? 'You hold it down to press it.' : 'One touch presses it.'}</Muted>
          </View>
          <View style={row}>
            <Tool label="Move" on={moving} onPress={onMove} side={side} />
            {step ? null : <Tool label="Wide" on={chosen.span === 2} onPress={() => onChange({ span: chosen.span === 2 ? 1 : 2 })} side={side} />}
            {step ? null : <Tool label="Hold" on={chosen.hold} onPress={() => onChange({ hold: !chosen.hold })} side={side} />}
            <Tool label="Remove" danger onPress={onRemove} side={side} />
          </View>
          <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            {COLOURS.map((c) => {
              const on = c === chosen.colour;
              return (
                <Pressable key={c} accessibilityRole="radio" accessibilityLabel={COLOUR_NAMES[c]} accessibilityState={{ checked: on }} aria-checked={on} onPress={() => { tap(); onChange({ colour: c }); }}
                  style={{ width: side ? 40 : 52, height: 48, alignItems: 'center', justifyContent: 'center' }}>
                  <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: HUE[c], alignItems: 'center', justifyContent: 'center' }}>{on ? <Icon d={ICONS.check} size={22} color={colors.onCyan} width={3} /> : null}</View>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : (
        <>
          <Muted size={15}>{page.keys.length ? 'Touch a button to change it. Nothing is pressed while you edit.' : 'This page is empty. Choose its first button.'}</Muted>
          <View style={row}>
            <Tool label="Choose buttons" onPress={onAdd} side={side} wide />
            <Tool label="Pages" onPress={onPage} side={side} wide />
          </View>
        </>
      )}
    </ScrollView>
  );
}
function Tool({ label, on, danger, onPress, side, wide }: { label: string; on?: boolean; danger?: boolean; onPress: () => void; side: boolean; wide?: boolean }) {
  const ink = danger ? colors.red : on ? colors.onCyan : colors.text;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on }} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ flexGrow: 1, flexBasis: wide && side ? '100%' : side ? '45%' : 0, minHeight: 48, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1,
        borderColor: danger ? colors.red : on ? colors.cyan : colors.lineStrong, backgroundColor: on ? colors.cyan : colors.raised, opacity: pressed ? 0.7 : 1 })}>
      <Medium color={ink} numberOfLines={1}>{label}</Medium>
    </Pressable>
  );
}
