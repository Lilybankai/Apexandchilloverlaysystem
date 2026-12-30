/** "Show my team's races by itself": asked for once, then the card goes up when Apex sees the team racing. */
import { useEffect } from 'react';
import { useAuth } from '@/lib/auth';
import { rpc } from '@/lib/data';
import { usePref } from '@/lib/store';
import { useWallSource } from '@/features/team/live';
import { pickActiveSource, type RelayRow } from '@/features/team/model';
import { useTeamRacing } from '@/features/team/summary';
import { cardAt, worthShowing } from './card';
import { startFollow, useFollow } from './follow';
import { skipped } from './skip';

export const useAutoShow = () => usePref<boolean>('lockscreen.auto', false);

export function useAutoStart() {
  const { demo } = useAuth(), [auto] = useAutoShow(), follow = useFollow(), { team } = useWallSource(), racing = useTeamRacing();
  const id = team?.id ?? null, go = auto && !demo && racing && !follow && !!id;
  useEffect(() => {
    if (!go || !id) return;
    let off = false;
    const look = async () => {
      if (await skipped(id)) return;
      const r = await rpc<{ ok: boolean; sources?: RelayRow[] }>('team_relay_read', { p_team_id: id, p_shape_rev: null, p_history_rev: null });
      const a = r.ok ? pickActiveSource(r.sources ?? [], null, null) : null;
      if (off || !a || a.payload.session?.type !== 'race') return;
      const card = cardAt(a.payload, a.name, Date.now(), a.age_sec);
      if (worthShowing(card)) await startFollow(id, null, card);
    };
    const run = () => void look().catch((e) => console.warn('[lockscreen] by itself', e));
    run();
    const again = setInterval(run, 60_000);
    return () => { off = true; clearInterval(again); };
  }, [go, id]);
}
