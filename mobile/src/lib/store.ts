/** Small device-local preferences, shared across screens. */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';

const subs = new Map<string, Set<(v: unknown) => void>>();
export async function readPref<T>(key: string, fallback: T): Promise<T> {
  try { const raw = await AsyncStorage.getItem(`apex.${key}`); return raw === null ? fallback : (JSON.parse(raw) as T); } catch { return fallback; }
}
export async function writePref<T>(key: string, value: T) {
  subs.get(key)?.forEach((f) => f(value));
  try { await AsyncStorage.setItem(`apex.${key}`, JSON.stringify(value)); } catch { /* storage full: the value lasts for this run */ }
}
/** [value, set, loaded] */
export function usePref<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    const f = (v: unknown) => setValue(v as T);
    if (!subs.has(key)) subs.set(key, new Set());
    subs.get(key)!.add(f);
    void readPref(key, fallback).then((v) => { if (live) { setValue(v); setLoaded(true); } });
    return () => { live = false; subs.get(key)!.delete(f); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const set = useCallback((v: T) => { void writePref(key, v); }, [key]);
  return [value, set, loaded] as const;
}
