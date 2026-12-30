/** The board may lie on its side. Every other screen stays upright (app.json starts the app that way). */
import * as ScreenOrientation from 'expo-screen-orientation';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Platform } from 'react-native';

export function useTurning() {
  useFocusEffect(useCallback(() => {
    if (Platform.OS === 'web') return; // a browser turns by itself, and will not be told
    void ScreenOrientation.unlockAsync().catch(() => {});
    return () => { void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {}); };
  }, []));
}
