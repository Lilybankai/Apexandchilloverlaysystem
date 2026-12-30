/** Presses, sent to the made-up PC. The same rules the real link keeps: once each, never late. */
import { useRef, useState } from 'react';
import type { Sim } from './actions';
import { reading, run, START, type PcState } from './demo-pc';
import { judge } from './press';
import type { Link } from './Sheets';
import { usePresses } from './usePresses';

const DELAY: Record<Link, number> = { good: 160, slow: 1900, lost: 0 };
export function useDemoPc(sim: Sim, link: Link) {
  const [pc, setPc] = useState<PcState>(START);
  const now = useRef(START), seen = useRef(new Set<string>());
  const { marks, press, after } = usePresses((p, answer) => {
    if (link === 'lost') { answer('No link to your PC'); return; }
    after(DELAY[link], () => {
      const verdict = judge(p, Date.now(), seen.current);
      if (verdict === 'late') { answer('Too late, not done'); return; }
      if (verdict === 'repeat') return;
      const r = run(now.current, p.action, p.dir, sim);
      now.current = r.state;
      setPc(r.state);
      answer(r.error);
    });
  });
  return { read: (action: string) => reading(pc, action, sim), marks, press };
}
