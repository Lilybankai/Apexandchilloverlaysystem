import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { Logo } from '@/components/Logo';
import { Body, Button, Muted, Title } from '@/components/ui';
import { AuthFrame, Field, TextLink } from '@/features/account/Form';
import { emailProblem } from '@/features/account/rules';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { colors } from '@/theme';

export default function SignIn() {
  const { signIn, startDemo } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<{ email?: string | null; password?: string | null }>({});
  const [busy, setBusy] = useState(false);
  const pw = useRef<TextInputInstance>(null);

  const submit = async () => {
    if (busy) return;
    const p = { email: emailProblem(email), password: password ? null : 'Enter your password.' };
    setProblem(p);
    if (p.email || p.password) return;
    setBusy(true);
    try { await signIn(email, password); } catch (e) { setProblem({ password: errorText(e) }); setBusy(false); }
  };
  return (
    <AuthFrame>
      <View style={{ paddingTop: 48, paddingBottom: 32 }}><Logo height={52} /></View>
      <Title size={32}>Sign in</Title>
      <Body color={colors.text2} style={{ marginTop: 4 }}>Use the same account as Apex on your PC.</Body>
      <View style={{ gap: 16, marginTop: 22 }}>
        <Field label="Email" value={email} onChangeText={setEmail} error={problem.email} keyboardType="email-address" inputMode="email"
          autoComplete="email" textContentType="username" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => pw.current?.focus()} />
        <Field label="Password" secret inputRef={pw} value={password} onChangeText={setPassword} error={problem.password}
          autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={() => void submit()} />
        <Button label="Sign in" onPress={() => void submit()} busy={busy} disabled={busy} />
      </View>
      <View style={{ marginTop: 8 }}>
        <TextLink label="Forgot password" onPress={() => router.push({ pathname: '/reset-password', params: { email: email.trim() } })} />
      </View>
      <View style={{ flex: 1, minHeight: 24 }} />
      <Muted color={colors.text2} style={{ marginBottom: 14 }}>This app goes with Apex AIO for Windows. Use the same sign-in.</Muted>
      <Button kind="outline" label="Look around with demo data" onPress={startDemo} disabled={busy} style={{ backgroundColor: colors.panel }} />
    </AuthFrame>
  );
}
