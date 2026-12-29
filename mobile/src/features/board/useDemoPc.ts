/** Presses, sent to the made-up PC. The same rules a real link would keep: once each, never late. */
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { actionFor, type Sim } from './actions';
import { run, START, type PcState } from './demo-pc';
import { blocked, judge, settle, type Mark, type Press } from './press';
import type { Link } from './Sheets';

const DELAY: Record<Link, number> = { good: 160, slow: 1900, lost: 0 };
const SHOWN = { done: 1100, failed: 3500 };
const buzz = (f: () => Promise<void>) => { if (Platform.OS !== 'web') void f(); };

export function useDemoPc(sim: Sim, link: Link) {
  const [pc, setPc] = useState<PcState>(START);
  const [marks, setMarks] = useState<Record<number, Mark>>({});
  // The answer arrives later: it reads what is true then, not what was drawn when the button was touched.
  const now = useRef({ pc: START, marks: {} as Record<number, Mark> });
  const seen = useRef(new Set<string>()), count = useRef(0), timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const after = useCallback((ms: number, f: () => void) => {
    const t = setTimeout(() => { timers.current.delete(t); f(); }, ms);
    timers.current.add(t);
  }, []);
  const mark = useCallback((key: number, m: Mark | undefined) => {
    const { [key]: _, ...rest } = now.current.marks;
    now.current.marks = m ? { ...rest, [key]: m } : rest;
    setMarks(now.current.marks);
  }, []);
  useEffect(() => { const running = timers.current; return () => running.forEach(clearTimeout); }, []);

  const press = useCallback((key: number, action: string, dir: 1 | -1) => {
    const at = Date.now();
    if (blocked(now.current.marks[key], !!actionFor(action)?.step, at)) return;
    const p: Press = { id: String(++count.current), action, dir, at };
    buzz(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium));
    mark(key, { phase: 'waiting', press: p.id, at });
    const answer = (why?: string) => {
      const m = settle(now.current.marks[key], p.id, Date.now(), why);
      if (!m || m === now.current.marks[key]) return;
      mark(key, m);
      buzz(() => Haptics.notificationAsync(why ? Haptics.NotificationFeedbackType.Error : Haptics.NotificationFeedbackType.Success));
      AccessibilityInfo.announceForAccessibility(why ?? 'Done');
      after(why ? SHOWN.failed : SHOWN.done, () => { if (now.current.marks[key]?.press === p.id) mark(key, undefined); });
    };
    if (link === 'lost') { answer('No link to your PC'); return; }
    after(DELAY[link], () => {
      const verdict = judge(p, Date.now(), seen.current);
      if (verdict === 'late') { answer('Too late, not done'); return; }
      if (verdict === 'repeat') return;
      const r = run(now.current.pc, action, dir, sim);
      now.current.pc = r.state;
      setPc(r.state);
      answer(r.error);
    });
  }, [sim, link, after, mark]);
  return { pc, marks, press };
}
