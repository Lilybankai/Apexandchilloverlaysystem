/** Typing the code the PC shows. It never leaves this phone: only something signed with it does. */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, TextInput, useWindowDimensions, View } from 'react-native';
import { Body, Button, Muted } from '@/components/ui';
import { uuid } from '@/lib/companion';
import { colors, fonts, radius } from '@/theme';
import type { Saved } from './boardKeys';
import { CODE_LENGTH, cleanCode, groupCode, LINK_LIVES_MS, makeKey } from './link';
import { Page, useInFront } from './Page';
import { openWire, steady } from './wire';

const WORDS = {
  wrong: 'That code did not match. Check it, or get a new one on your PC. A code lasts 10 minutes.',
  silent: 'No answer from your PC. Check the code, and that Apex is open there with Button board on.',
  signal: 'No connection. Check your signal and try again.',
  store: 'This phone could not keep the key. Get a new code on your PC and try again.',
};
type Props = { userId: string; pcId: string; phoneId?: string; keep: (s: Saved) => Promise<void>; onDone: (s: Saved) => void; onCancel?: () => void };
export function Pairing({ userId, pcId, phoneId, keep, onDone, onCancel }: Props) {
  const active = useInFront(), low = useWindowDimensions().height < 500;
  const [code, setCode] = useState('');
  const [trying, setTrying] = useState<Saved | null>(null);
  const [done, setDone] = useState(false);
  const [fault, setFault] = useState<keyof typeof WORDS | null>(null);
  // One id for as long as this screen is open, so a second try is not a second phone to the PC.
  const [me] = useState(() => phoneId ?? uuid());
  const refusedAt = useRef(-Infinity);
  const ready = cleanCode(code).length === CODE_LENGTH;

  useEffect(() => {
    if (!trying || !active) return;
    let over = false;
    const end = (f: keyof typeof WORDS) => { if (!over) { over = true; setFault(f); setTrying(null); } };
    const wire = openWire({
      userId, pcId, saved: trying, onChange: () => {},
      onMessage: (m) => {
        if (over) return;
        if (m.t === 'who') { refusedAt.current = steady(); end('wrong'); }
        else if (m.t === 'here') { over = true; keep(trying).then(() => { setDone(true); AccessibilityInfo.announceForAccessibility('Done'); }, () => { setFault('store'); setTrying(null); }); }
      },
    });
    // The PC says "I do not know you" once in ten seconds, so silence soon after one means the same again.
    const t = setTimeout(() => end(!wire.joined() ? 'signal' : steady() - refusedAt.current < 20_000 ? 'wrong' : 'silent'), LINK_LIVES_MS);
    return () => { clearTimeout(t); wire.close(); };
  }, [trying, active, userId, pcId, keep]);
  useEffect(() => {
    if (!done || !trying) return;
    const t = setTimeout(() => onDone(trying), 900);
    return () => clearTimeout(t);
  }, [done, trying, onDone]);

  const check = () => { if (ready && !trying) { setFault(null); setTrying({ key: makeKey(userId, pcId, code), phoneId: me }); } };
  return (
    <Page sub="Allow this phone to press buttons on your PC.">
      <Body>On your PC: Settings, Application, Button board, Allow a phone. Then type the code it shows. Your PC needs the beta version of Apex for this.</Body>
      <TextInput value={code} onChangeText={(t) => { setCode(groupCode(t)); setFault(null); }} editable={!trying} onSubmitEditing={check}
        accessibilityLabel="Code from your PC" placeholder="ABCD-EFGH-JKMN" placeholderTextColor={colors.lineStrong} autoCapitalize="characters" autoCorrect={false} autoComplete="off" importantForAutofill="no" spellCheck={false} returnKeyType="done" maxFontSizeMultiplier={1.1}
        style={{ height: 64, marginTop: low ? 12 : 20, paddingHorizontal: 8, textAlign: 'center', borderRadius: radius.md, borderWidth: 2, borderColor: fault ? colors.red : ready ? colors.cyan : colors.lineStrong, backgroundColor: colors.panel, color: trying ? colors.muted : colors.text, fontFamily: fonts.display, fontSize: 28, letterSpacing: 1.5 }} />
      <View accessibilityLiveRegion="polite" style={{ minHeight: low ? 24 : 44, justifyContent: 'center', paddingVertical: 6 }}>
        <Muted color={fault ? colors.red : done ? colors.green : undefined}>{fault ? WORDS[fault] : done ? 'Done. This phone can press buttons on your PC.' : trying ? 'Checking with your PC' : 'O and 0, or I, L and 1: either will do.'}</Muted>
      </View>
      <View style={{ gap: 10 }}>
        {done ? <Button kind="done" label="Allowed" /> : <Button label="Allow this phone" disabled={!ready} busy={!!trying} onPress={check} />}
        {onCancel && !trying ? <Button kind="outline" label="Cancel" onPress={onCancel} /> : null}
      </View>
    </Page>
  );
}
