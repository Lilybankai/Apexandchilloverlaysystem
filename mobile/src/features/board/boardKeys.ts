/**
 * What this phone keeps for each PC it may press buttons on: the key made from the code, and its own id there.
 * One entry for each account and PC, never sent anywhere, and not carried to another phone by a backup.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { isKey } from './link';

export type Saved = { key: string; phoneId: string };
const web = Platform.OS === 'web';
const HERE_ONLY = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const name = (userId: string, pcId: string) => `apex.board.${userId}.${pcId}`.toLowerCase();

export async function readKey(userId: string, pcId: string): Promise<Saved | null> {
  try {
    const raw = await (web ? AsyncStorage.getItem(name(userId, pcId)) : SecureStore.getItemAsync(name(userId, pcId)));
    const v = raw ? (JSON.parse(raw) as Partial<Saved>) : null;
    return v && isKey(v.key) && typeof v.phoneId === 'string' ? { key: v.key, phoneId: v.phoneId } : null;
  } catch { return null; }
}
export const saveKey = (userId: string, pcId: string, s: Saved) =>
  (web ? AsyncStorage.setItem(name(userId, pcId), JSON.stringify(s)) : SecureStore.setItemAsync(name(userId, pcId), JSON.stringify(s), HERE_ONLY));
export const dropKey = (userId: string, pcId: string) => (web ? AsyncStorage.removeItem(name(userId, pcId)) : SecureStore.deleteItemAsync(name(userId, pcId)));
