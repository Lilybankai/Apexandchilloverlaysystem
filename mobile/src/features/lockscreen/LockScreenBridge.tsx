/** Looks after the lock-screen card for the life of the app. Mounted once, when somebody is signed in. */
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useAutoStart } from './auto';
import { readFollow, syncFollow, useFollow } from './follow';
import { surface } from './surface';
import './task';

function Bridge() {
  const follow = useFollow();
  const key = follow?.key, id = follow?.id;
  useAutoStart();

  useEffect(() => {
    void readFollow().then((f) => surface!.sweep(f?.key ?? null)).catch(() => {});
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void syncFollow(); });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!key) return;
    void syncFollow();
    const stop = surface!.onToken(key, (t) => void syncFollow(t));
    // By now the server has tried to reach the phone, and knows whether it can.
    const ask = setTimeout(() => void syncFollow(), 45_000);
    return () => { stop(); clearTimeout(ask); };
  }, [key, id]);
  return null;
}

export function LockScreenBridge() {
  const { demo } = useAuth();
  return surface && !demo ? <Bridge /> : null;
}
