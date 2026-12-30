/** The board's own page frame, for everything that is not the buttons. */
import { useIsFocused } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { AppState, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackHeader } from '@/components/ui';
import { gutter } from '@/theme';

/** On screen, and the app in front. Pulling down the notifications does not count as leaving. */
export function useInFront() {
  const focused = useIsFocused();
  const [front, setFront] = useState(AppState.currentState !== 'background');
  useEffect(() => { const s = AppState.addEventListener('change', (v) => setFront(v !== 'background')); return () => s.remove(); }, []);
  return focused && front;
}

/** It may lie on its side, so the notch can be left or right. */
export function Page({ sub, children }: { sub?: string; children: ReactNode }) {
  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
      <ScrollView automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: 28 }}>
        <BackHeader title="Button board" sub={sub} />
        <View style={{ paddingHorizontal: gutter }}>{children}</View>
      </ScrollView>
    </SafeAreaView>
  );
}
