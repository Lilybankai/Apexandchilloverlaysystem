import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';

/** The same project and publishable key the desktop and web pit wall ship. RLS is the boundary. */
export const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? 'https://svtyxuhbsbbodsecbnsc.supabase.co';
export const SUPABASE_KEY = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? 'sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w';

/**
 * The session holds a refresh token, so it belongs in the Keychain/Keystore.
 * SecureStore values are best kept under 2 KB, and a session is bigger: chunk it.
 */
const CHUNK = 1800;
// Readable while the phone is locked, or an answer given from the lock screen could not be sent.
const LOCKED_OK = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
const secure = {
  async getItem(key: string) {
    const n = Number(await SecureStore.getItemAsync(`${key}.n`));
    if (!n) return null;
    const parts = await Promise.all(Array.from({ length: n }, (_, i) => SecureStore.getItemAsync(`${key}.${i}`)));
    return parts.some((p) => p === null) ? null : parts.join('');
  },
  async setItem(key: string, value: string) {
    const old = Number(await SecureStore.getItemAsync(`${key}.n`)) || 0;
    const parts = value.match(new RegExp(`[\\s\\S]{1,${CHUNK}}`, 'g')) ?? [];
    await Promise.all(parts.map((p, i) => SecureStore.setItemAsync(`${key}.${i}`, p, LOCKED_OK)));
    await SecureStore.setItemAsync(`${key}.n`, String(parts.length), LOCKED_OK);
    for (let i = parts.length; i < old; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
  },
  async removeItem(key: string) {
    const n = Number(await SecureStore.getItemAsync(`${key}.n`)) || 0;
    await SecureStore.deleteItemAsync(`${key}.n`);
    for (let i = 0; i < n; i++) await SecureStore.deleteItemAsync(`${key}.${i}`);
  },
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  // React Query does the retrying. Two layers of it left a screen loading for ages with no signal.
  db: { retry: false },
  auth: {
    storage: Platform.OS === 'web' ? AsyncStorage : secure,
    storageKey: 'apex.session', autoRefreshToken: true, persistSession: true, detectSessionInUrl: false,
  },
});

if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (s) => {
    if (s === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
