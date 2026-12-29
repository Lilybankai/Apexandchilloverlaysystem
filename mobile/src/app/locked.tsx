import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Logo } from '@/components/Logo';
import { Body, Button, Muted, Title } from '@/components/ui';
import { AuthFrame, TextLink } from '@/features/account/Form';
import { membershipText } from '@/features/account/rules';
import { useAuth, type Entitlement } from '@/lib/auth';
import { errorText, rpc } from '@/lib/data';
import { colors } from '@/theme';

export default function Locked() {
  const { email, entitlement, recheck, signOut } = useAuth();
  const [busy, setBusy] = useState<'check' | 'out' | null>(null);
  const [note, setNote] = useState('');
  const check = async () => {
    setBusy('check'); setNote('');
    try {
      // Asked here first because recheck() keeps quiet about a lost connection.
      if ((await rpc<Entitlement>('entitlement_status')).entitled) await recheck();
      else setNote('Still not active. If you have just changed it, give it a minute.');
    } catch (e) { setNote(errorText(e)); }
    setBusy(null);
  };
  return (
    <AuthFrame>
      <View style={{ paddingTop: 48, paddingBottom: 32 }}><Logo height={52} /></View>
      <Title size={32}>Membership needed</Title>
      <Body size={17} color={colors.text2} style={{ marginTop: 6 }}>
        {`${membershipText(entitlement).sub} This app works with an active Apex membership, which you manage in the Windows app.`}
      </Body>
      {email ? <Muted color={colors.text2} style={{ marginTop: 14 }}>{`Signed in as ${email}`}</Muted> : null}
      <View style={{ gap: 12, marginTop: 24 }}>
        <Button label="Check again" onPress={() => void check()} busy={busy === 'check'} disabled={!!busy} />
        <Button kind="outline" label="Sign out" onPress={() => { setBusy('out'); void signOut(); }} busy={busy === 'out'} disabled={!!busy} style={{ backgroundColor: colors.panel }} />
        {note ? <Muted accessibilityRole="alert" color={colors.amber}>{note}</Muted> : null}
      </View>
      <View style={{ marginTop: 12 }}><TextLink label="Account and privacy" onPress={() => router.push('/account')} /></View>
    </AuthFrame>
  );
}
