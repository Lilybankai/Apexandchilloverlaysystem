import { Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold } from '@expo-google-fonts/barlow';
import { BarlowSemiCondensed_600SemiBold, BarlowSemiCondensed_700Bold } from '@expo-google-fonts/barlow-semi-condensed';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NotificationsBridge } from '@/features/alerts/NotificationsBridge';
import { AnswersBridge } from '@/features/answers/AnswersBridge';
import { LockScreenBridge } from '@/features/lockscreen';
import { WidgetBridge } from '@/features/widget/WidgetBridge';
import { AuthProvider, useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/data';
import { colors } from '@/theme';

void SplashScreen.preventAutoHideAsync();
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.kind !== 'offline') } },
});
// React Query learns about focus from the browser; on a phone it must be told.
if (Platform.OS !== 'web') AppState.addEventListener('change', (s) => focusManager.setFocused(s === 'active'));

function Root({ fonts }: { fonts: boolean }) {
  const { phase } = useAuth();
  const up = fonts && phase !== 'loading';
  useEffect(() => { if (up) void SplashScreen.hideAsync(); }, [up]);
  if (!up) return null;
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Protected guard={phase === 'ready'}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="alerts" />
          <Stack.Screen name="people" />
          <Stack.Screen name="pc" />
          <Stack.Screen name="results" />
          <Stack.Screen name="stats" />
          <Stack.Screen name="fuel" />
        </Stack.Protected>
        {/* Before account: with the tabs guarded off, the first screen allowed is where a locked member lands. */}
        <Stack.Protected guard={phase === 'locked'}><Stack.Screen name="locked" /></Stack.Protected>
        <Stack.Protected guard={phase === 'ready' || phase === 'locked'}>
          <Stack.Screen name="account" />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'signed_out'}>
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
      </Stack>
      {phase === 'ready' ? <><NotificationsBridge /><AnswersBridge /><LockScreenBridge /></> : null}
      {/* Signed out as well: it takes the last account's figures off the home screen. */}
      <WidgetBridge />
    </>
  );
}

export default function Layout() {
  const [loaded, error] = useFonts({ Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold, BarlowSemiCondensed_600SemiBold, BarlowSemiCondensed_700Bold });
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <AuthProvider><Root fonts={loaded || !!error} /></AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
