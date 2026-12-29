import { useQuery, useQueryClient } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { BackHeader, Body, Button, Card, Icon, icons, LinkRow, Medium, Muted, Screen, Segments, Strong } from '@/components/ui';
import { Field } from '@/features/account/Form';
import { cleanName, membershipText, PRIVACY_URL } from '@/features/account/rules';
import { useAuth } from '@/lib/auth';
import { errorText, toApiError } from '@/lib/data';
import { usePref } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { colors } from '@/theme';

const Heading = ({ children }: { children: string }) => <Medium size={15} color={colors.muted} accessibilityRole="header" style={{ marginTop: 26, marginBottom: 10 }}>{children}</Medium>;

function NameField() {
  const { userId, name: signedInName, setName } = useAuth();
  const qc = useQueryClient();
  const key = ['my-name', userId];
  const { data: saved = signedInName } = useQuery({
    queryKey: key,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('display_name').eq('id', userId!).retry(false).maybeSingle();
      if (error) throw toApiError(error);
      return (data?.display_name as string | null) ?? '';
    },
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: boolean }>({});
  const clean = cleanName(draft ?? saved);
  const save = async () => {
    if (state.busy) return;
    if (!clean) { setState({ error: 'Enter a name.' }); return; }
    setState({ busy: true });
    try {
      const { data, error } = await supabase.from('profiles').update({ display_name: clean }).eq('id', userId!).select('id');
      if (error) throw toApiError(error);
      if (!data?.length) throw new Error('Your name could not be saved. Try again.');
      // The desktop greets you with the copy kept on the sign-in itself; the boards use the profile.
      await supabase.auth.updateUser({ data: { display_name: clean } }).catch(() => {});
      qc.setQueryData(key, clean);
      setName(clean);
      setDraft(null); setState({ done: true });
    } catch (e) { setState({ error: errorText(e) }); }
  };
  return (
    <View style={{ gap: 10 }}>
      <Field label="Name" value={draft ?? saved} onChangeText={(v) => { setDraft(v); setState({}); }} maxLength={60} autoCapitalize="words" autoComplete="name" textContentType="name"
        returnKeyType="done" onSubmitEditing={() => { if (draft !== null && clean !== saved) void save(); }} error={state.error} hint={state.done ? 'Saved.' : 'Shown to others on the leaderboards and in your team.'} />
      {draft !== null && clean !== saved ? <Button label="Save name" onPress={() => void save()} busy={state.busy} disabled={state.busy} /> : null}
    </View>
  );
}

function DeleteAccount() {
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const erase = async () => {
    if (busy) return;
    setBusy(true); setError('');
    const { data, error: e } = await supabase.functions.invoke<{ ok?: boolean }>('delete-account', { body: { confirm: 'DELETE' }, timeout: 30000 });
    if (e || !data?.ok) {
      // A refusal carries its reason in the response body; a lost connection has none.
      const body = await (e as { context?: { json?: () => Promise<{ error?: string }> } } | null)?.context?.json?.().catch(() => null);
      setError(body?.error ?? 'We could not confirm the deletion. Check your connection and try again.');
      setBusy(false);
      return;
    }
    await signOut();
  };
  if (!open) return <Button kind="danger" label="Delete account" onPress={() => setOpen(true)} />;
  return (
    <Card style={{ gap: 12, borderColor: colors.red }}>
      <Strong>Delete this account</Strong>
      <Body color={colors.text2}>This permanently erases your account and everything it owns on our servers: your profile, leaderboard laps and driving traces, shared setups and their ratings, engineer questions, usage history, feedback and billing record. Any membership is cancelled. It cannot be undone.</Body>
      <Body color={colors.text2}>Laps and settings stored on your PC are not touched.</Body>
      <Field label="Type DELETE to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoComplete="off" editable={!busy} error={error || null} />
      <Button kind="danger" label="Delete everything" disabled={typed.trim() !== 'DELETE' || busy} busy={busy} onPress={() => void erase()} />
      <Button kind="outline" label="Keep my account" disabled={busy} onPress={() => { setOpen(false); setTyped(''); setError(''); }} />
    </Card>
  );
}

export default function Account() {
  const { demo, email, entitlement, phase, recheck, signOut } = useAuth();
  const [unit, setUnit] = usePref<'c' | 'f'>('tempUnit', 'c');
  const [leaving, setLeaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const member = membershipText(entitlement);
  const chevron = <Icon d={icons.chevron} size={18} color={colors.muted} />;
  return (
    <Screen header={<BackHeader title="Account" />} edges={['top', 'bottom']} refreshing={refreshing}
      onRefresh={demo ? undefined : () => { setRefreshing(true); void recheck().finally(() => setRefreshing(false)); }}>
      {demo ? (
        <Card style={{ gap: 4 }}>
          <Strong>You are looking at the demo</Strong>
          <Muted>Every name, lap and result is made up. Sign in to see your own.</Muted>
          <Button label="Leave the demo" onPress={() => void signOut()} style={{ marginTop: 12 }} />
        </Card>
      ) : (
        <>
          <NameField />
          <View style={{ marginTop: 18 }}>
            <Medium size={15} color={colors.text2}>Email</Medium>
            <Body size={17} selectable style={{ marginTop: 2 }}>{email ?? '–'}</Body>
          </View>
          <Heading>Membership</Heading>
          <Card>
            <Strong>{member.title}</Strong>
            <Muted style={{ marginTop: 2 }}>{member.sub}</Muted>
          </Card>
        </>
      )}
      <Heading>Temperatures</Heading>
      <Segments items={[{ key: 'c', label: '°C' }, { key: 'f', label: '°F' }]} value={unit} onChange={setUnit} />
      <View style={{ marginTop: 14 }}>
        {phase === 'ready' ? <LinkRow title="Alerts" sub="Choose what this phone tells you" right={chevron} onPress={() => router.push('/alerts')} /> : null}
        {phase === 'ready' ? <LinkRow title="People" sub="Report or block somebody" right={chevron} onPress={() => router.push('/people')} /> : null}
        <LinkRow title="Privacy policy" sub="Opens in your browser" right={chevron} onPress={() => void Linking.openURL(PRIVACY_URL)} />
      </View>
      {demo ? null : (
        <View style={{ gap: 12, marginTop: 24 }}>
          <Button kind="outline" label="Sign out" busy={leaving} disabled={leaving} onPress={() => { setLeaving(true); void signOut(); }} />
          <DeleteAccount />
        </View>
      )}
      <Muted size={14} style={{ marginTop: 24, textAlign: 'center' }}>{`Apex AIO ${Constants.expoConfig?.version ?? ''}`.trim()}</Muted>
    </Screen>
  );
}
