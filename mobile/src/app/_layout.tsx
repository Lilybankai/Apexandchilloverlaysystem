import { Barlow_400Regular, Barlow_500Medium, Barlow_600SemiBold } from '@expo-google-fonts/barlow';
import { BarlowSemiCondensed_600SemiBold, BarlowSemiCondensed_700Bold } from '@expo-google-fonts/barlow-semi-condensed';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useFonts } from 'expo-font';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, ScrollView, Text, View } from 'react-native';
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
  // Seen only if the splash has gone early: never an empty screen.
  if (!up) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}><ActivityIndicator color={colors.cyan} /></View>;
  // Named outright: left to itself, the router falls back to the unguarded page with the shortest name.
  const home = phase === 'ready' ? '(tabs)' : phase === 'locked' ? 'locked' : 'sign-in';
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
        {/* Every page belongs in one of these. One left out is where a signed-out phone would land. */}
        <Stack.Protected guard={phase === 'ready'} redirectTo={home}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="alerts" />
          <Stack.Screen name="people" />
          <Stack.Screen name="pc" />
          <Stack.Screen name="results" />
          <Stack.Screen name="stats" />
          <Stack.Screen name="fuel" />
          <Stack.Screen name="board" />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'locked'} redirectTo={home}><Stack.Screen name="locked" /></Stack.Protected>
        <Stack.Protected guard={phase === 'ready' || phase === 'locked'} redirectTo={home}>
          <Stack.Screen name="account" />
        </Stack.Protected>
        <Stack.Protected guard={phase === 'signed_out'} redirectTo={home}>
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

/** Plain parts only: whatever broke may be in the shared ones. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => { void SplashScreen.hideAsync(); }, []);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, gap: 14 }}>
      <Text style={{ color: colors.text, fontSize: 24, fontWeight: '700' }}>Something went wrong</Text>
      <Text style={{ color: colors.text2, fontSize: 16 }}>Try again. If it keeps happening, send us a screenshot of this.</Text>
      <Text selectable style={{ color: colors.muted, fontSize: 13 }}>{error.message}</Text>
      <Pressable accessibilityRole="button" onPress={() => void retry()} style={{ minHeight: 48, justifyContent: 'center' }}>
        <Text style={{ color: colors.cyan, fontSize: 17, fontWeight: '600' }}>Try again</Text>
      </Pressable>
    </ScrollView>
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
