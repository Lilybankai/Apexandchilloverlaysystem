/** What the phone does around a press, whoever answers it: the rules in press.ts, the buzz, and the words for a screen reader. */
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { uuid } from '@/lib/companion';
import { actionFor } from './actions';
import { blocked, settle, type Mark, type Press } from './press';

const SHOWN = { done: 1100, failed: 3500 };
const buzz = (f: () => Promise<void>) => { if (Platform.OS !== 'web') void f(); };
/** Called once with nothing for done, or the reason it was not. */
export type Answer = (why?: string) => void;

export function usePresses(send: (p: Press, answer: Answer) => void) {
  const [marks, setMarks] = useState<Record<number, Mark>>({});
  // The answer arrives later: it reads what is true then, not what was drawn when the button was touched.
  const now = useRef<Record<number, Mark>>({}), timers = useRef(new Set<ReturnType<typeof setTimeout>>()), out = useRef(send);
  useEffect(() => { out.current = send; });
  const after = useCallback((ms: number, f: () => void) => {
    const t = setTimeout(() => { timers.current.delete(t); f(); }, ms);
    timers.current.add(t);
  }, []);
  const mark = useCallback((key: number, m: Mark | undefined) => {
    const { [key]: _, ...rest } = now.current;
    now.current = m ? { ...rest, [key]: m } : rest;
    setMarks(now.current);
  }, []);
  useEffect(() => { const running = timers.current; return () => running.forEach(clearTimeout); }, []);

  const press = useCallback((key: number, action: string, dir: 1 | -1) => {
    const at = Date.now();
    if (blocked(now.current[key], !!actionFor(action)?.step, at)) return;
    const p: Press = { id: uuid(), action, dir, at };
    buzz(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
    mark(key, { phase: 'waiting', press: p.id, at });
    out.current(p, (why) => {
      const m = settle(now.current[key], p.id, Date.now(), why);
      if (!m || m === now.current[key]) return;
      mark(key, m);
      buzz(() => Haptics.notificationAsync(why ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Success));
      AccessibilityInfo.announceForAccessibility(why ?? 'Done');
      after(why ? SHOWN.failed : SHOWN.done, () => { if (now.current[key]?.press === p.id) mark(key, undefined); });
    });
  }, [after, mark]);
  /** Another game has another board, and its buttons have the same numbers. */
  const clear = useCallback(() => { now.current = {}; setMarks({}); }, []);
  return { marks, press, after, clear };
}
