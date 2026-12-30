/** The driver's own PC: presses go out, and what the PC says comes back. Same shape as useDemoPc. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Sim } from './actions';
import type { Saved } from './boardKeys';
import type { LinkState, Readings, State } from './link';
import { ANSWER_MS } from './press';
import { hear, NO_NEWS, withNews, type Race } from './race';
import { usePresses, type Answer } from './usePresses';
import { openWire, steady, type Wire } from './wire';

type View = { link: LinkState; /** Undefined until the PC has said. */ sim: Sim | null | undefined; onTrack: boolean; r: Readings; race: Race | null };
/** `active`: the board is on screen and the app is in front. Otherwise there is no line at all. */
export function useRealPc(userId: string, pcId: string, saved: Saved, active: boolean) {
  const [view, setView] = useState<View>({ link: 'joining', sim: undefined, onTrack: false, r: {}, race: null });
  const wire = useRef<Wire | null>(null), waiting = useRef(new Map<string, Answer>());
  const { key, phoneId } = saved;

  const { marks, press, after, clear } = usePresses((p, answer) => {
    if (!wire.current?.press({ id: p.id, action: p.action, dir: p.dir })) { answer('No link to your PC'); return; }
    waiting.current.set(p.id, answer);
    after(ANSWER_MS, () => { if (waiting.current.delete(p.id)) answer('No answer, check the game'); });
  });

  useEffect(() => {
    if (!active) return;
    let said: State | null = null, news = NO_NEWS;
    const look = () => {
      const link = w.link();
      // With no link nothing is known, so nothing stays lit. The game is kept: it decides which buttons are drawn.
      if (link !== 'up') said = null;
      setView((v) => ({ link: link === 'up' && !said && v.sim === undefined ? 'joining' : link, sim: said ? said.sim : v.sim, onTrack: !!said?.onTrack, r: said?.r ?? {}, race: said?.race ? withNews(said.race, news, steady()) : null }));
    };
    const w = openWire({
      userId, pcId, saved: { key, phoneId }, onChange: () => look(),
      onMessage: (m) => {
        if (m.t === 'state') { said = m; news = hear(news, m.race, steady()); }
        else if (m.t === 'ans') { const answer = waiting.current.get(m.id); waiting.current.delete(m.id); answer?.(m.ok ? undefined : m.why); }
      },
    });
    wire.current = w;
    const id = setInterval(look, 1000);
    return () => { clearInterval(id); w.close(); wire.current = null; setView((v) => ({ ...v, link: 'joining', r: {}, race: null })); };
  }, [userId, pcId, key, phoneId, active]);
  useEffect(clear, [view.sim, clear]);

  const { r } = view;
  return { ...view, read: useCallback((action: string) => r[action] ?? {}, [r]), marks, press };
}
