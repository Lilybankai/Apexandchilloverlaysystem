/** Keeps answers moving while the app is open. The answering itself is in background.native.ts and needs no screen. */
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { useAuth } from '@/lib/auth';
import type { Command } from '@/lib/companion';
import { flush, onAnswered, start, tidy } from './background';

function NativeBridge() {
  const qc = useQueryClient();
  const { userId } = useAuth();

  useEffect(() => {
    start();
    const wake = () => { void flush().catch(() => {}); void tidy().catch(() => {}); };
    wake();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') wake(); });
    // There is no "signal is back" event to wait for, so ask again every few seconds.
    const timer = setInterval(() => { if (AppState.currentState === 'active') void flush().catch(() => {}); }, 8_000);
    const stop = onAnswered(() => { for (const k of ['commands', 'next-answers']) void qc.invalidateQueries({ queryKey: [k] }); });
    // A call answered on a screen, or on the PC, needs no alert any more.
    const cache = qc.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.action.type === 'success' && e.query.queryKey[0] === 'commands') void tidy(e.query.state.data as Command[] | undefined).catch(() => {});
    });
    return () => { sub.remove(); clearInterval(timer); stop(); cache(); };
  }, [qc, userId]);
  return null;
}

/** Mount once, for a signed-in person. Draws nothing. */
export function AnswersBridge() {
  const { demo, userId } = useAuth();
  return Platform.OS === 'web' || demo || !userId ? null : <NativeBridge />;
}
