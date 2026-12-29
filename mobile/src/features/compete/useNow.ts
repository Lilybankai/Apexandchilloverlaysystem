import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
/** The time, refreshed while the screen is in front. */
export function useNow(everyMs: number): number {
  const focused = useIsFocused();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!focused) return;
    const tick = () => { if (AppState.currentState === 'active') setNow(Date.now()); };
    tick();
    const t = setInterval(tick, everyMs), s = AppState.addEventListener('change', tick);
    return () => { clearInterval(t); s.remove(); };
  }, [focused, everyMs]);
  return now;
}
