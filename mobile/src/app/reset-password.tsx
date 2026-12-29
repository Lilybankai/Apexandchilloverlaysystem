import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { Body, Button, Muted, Title } from '@/components/ui';
import { AuthFrame, Field, TextLink } from '@/features/account/Form';
import { requestCode, ResetError, setNewPassword } from '@/features/account/recovery';
import { cleanCode, emailProblem, MIN_PASSWORD, passwordProblem } from '@/features/account/rules';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { colors } from '@/theme';

type Problem = { email?: string | null; code?: string | null; password?: string | null };
const toSignIn = () => (router.canGoBack() ? router.back() : router.replace('/sign-in'));

export default function ResetPassword() {
  const { signIn } = useAuth();
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState(params.email ?? '');
  const [step, setStep] = useState<'email' | 'code' | 'done'>('email');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [problem, setProblem] = useState<Problem>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pw = useRef<TextInputInstance>(null);

  const send = async () => {
    if (busy) return;
    const bad = emailProblem(email);
    setProblem({ email: bad }); setNote('');
    if (bad) return;
    setBusy(true);
    try { await requestCode(email); if (step === 'code') setNote('Sent again. Use the newest email.'); setStep('code'); }
    catch (e) { setProblem(step === 'code' ? { code: errorText(e) } : { email: errorText(e) }); }
    setBusy(false);
  };
  const save = async () => {
    if (busy) return;
    const clean = cleanCode(code);
    const p = { code: clean ? null : 'Enter the code from the email.', password: passwordProblem(password) };
    setProblem(p); setNote('');
    if (!clean || p.password) return;
    setBusy(true);
    try { await setNewPassword(email, clean, password); }
    catch (e) { setProblem({ [e instanceof ResetError ? e.field : 'password']: errorText(e) }); setBusy(false); return; }
    // The password is changed from here on, whatever happens to the sign-in.
    try { await signIn(email, password); } catch { setStep('done'); setBusy(false); }
  };

  return (
    <AuthFrame>
      <View style={{ paddingTop: 6, paddingBottom: 18 }}><TextLink label="Back to sign in" onPress={toSignIn} /></View>
      <Title size={32}>{step === 'done' ? 'Password changed' : 'New password'}</Title>
      {step === 'email' ? (
        <>
          <Body color={colors.text2} style={{ marginTop: 4 }}>We will email you a code.</Body>
          <View style={{ gap: 16, marginTop: 22 }}>
            <Field label="Email" value={email} onChangeText={setEmail} error={problem.email} keyboardType="email-address" inputMode="email"
              autoComplete="email" textContentType="username" returnKeyType="send" onSubmitEditing={() => void send()} />
            <Button label="Email me a code" onPress={() => void send()} busy={busy} disabled={busy} />
          </View>
          <TextLink label="I already have a code" onPress={() => { const bad = emailProblem(email); setProblem({ email: bad }); if (!bad) setStep('code'); }} />
        </>
      ) : step === 'code' ? (
        <>
          <Body color={colors.text2} style={{ marginTop: 4 }}>{`If ${email.trim()} has an Apex account, the code is in its inbox.`}</Body>
          <View style={{ gap: 16, marginTop: 22 }}>
            <Field label="Code from the email" value={code} onChangeText={setCode} error={problem.code} autoComplete="one-time-code" textContentType="oneTimeCode"
              inputMode="numeric" returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => pw.current?.focus()} />
            <Field label="New password" secret inputRef={pw} value={password} onChangeText={setPassword} error={problem.password} hint={`At least ${MIN_PASSWORD} characters.`}
              autoComplete="new-password" textContentType="newPassword" returnKeyType="go" onSubmitEditing={() => void save()} />
            <Button label="Change password" onPress={() => void save()} busy={busy} disabled={busy} />
          </View>
          <TextLink label="Send another code" disabled={busy} onPress={() => void send()} />
          {note ? <Muted accessibilityRole="alert" color={colors.green}>{note}</Muted> : null}
        </>
      ) : (
        <View style={{ gap: 20, marginTop: 4 }}>
          <Body color={colors.text2}>Your new password is saved, but we could not sign you in. Try again from the sign-in screen.</Body>
          <Button label="Go to sign in" onPress={toSignIn} />
        </View>
      )}
    </AuthFrame>
  );
}
