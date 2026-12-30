/** "Show on lock screen", for the pit wall. While its car is on the lock screen it also keeps the card up to date. */
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { Button, Muted, Strong, SwitchRow } from '@/components/ui';
import { Bad, Sheet } from '@/features/team/parts';
import type { Payload } from '@/features/team/model';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { useAutoShow } from './auto';
import { cardAt } from './card';
import { LockScreenPreview } from './CardPreview';
import { showCard, startFollow, takeOff, useFollow } from './follow';
import { unskip } from './skip';
import { problem, surface } from './surface';

type Props = {
  /** The team being watched, or null for my own car. */
  teamId: string | null;
  /** A driver picked by hand, when two are out at once. */
  driverId?: string | null;
  payload: Payload; name: string;
  /** How old the reading was when it arrived. */
  ageSec: number;
};

export function LockScreenButton(p: Props) {
  const { demo } = useAuth();
  if (demo) return <Preview {...p} />;
  if (surface) return <Live {...p} />;
  return problem ? <Muted size={14}>{problem}</Muted> : null;
}

function Live({ teamId, driverId = null, payload, name, ageSec }: Props) {
  const follow = useFollow(), [auto, setAuto] = useAutoShow();
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState<string | null>(null);
  const mine = !!follow && follow.team === teamId && follow.driver === driverId;

  useEffect(() => {
    if (mine) void showCard(cardAt(payload, name, Date.now(), ageSec)).catch(() => {});
  }, [mine, payload, name, ageSec]);

  const go = async (f: () => Promise<unknown>) => {
    setBusy(true); setBad(null);
    try { await f(); } catch (e) { setBad(errorText(e)); }
    setBusy(false);
  };
  const card = cardAt(payload, name, Date.now(), ageSec);
  if (mine) {
    return (
      <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ flex: 1 }}>
          <Strong size={16}>On your lock screen</Strong>
          <Muted size={14}>{follow.note ?? (follow.id ? `It keeps itself up to date for ${Platform.OS === 'ios' ? 8 : 12} hours, or until the race ends.` : 'It updates while Apex is open.')}</Muted>
        </View>
        <Button kind="outline" label="Take it off" busy={busy} onPress={() => void go(takeOff)} />
      </View>
      {teamId ? <SwitchRow title="Show my team's races by itself" sub="It goes up when you open Apex during a race." value={auto} onChange={setAuto} /> : null}
      </View>
    );
  }
  // A finished race has nothing left to follow.
  if (card.over) return null;
  return (
    <View>
      <Button kind="outline" label="Show on lock screen" busy={busy} onPress={() => void go(async () => { await unskip(); await startFollow(teamId, driverId, card); })} />
      <Bad text={bad} />
    </View>
  );
}

function Preview({ payload, name, ageSec }: Props) {
  const [open, setOpen] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const now = Date.now();
  return (
    <View>
      <Button kind="outline" label="Show on lock screen" onPress={() => setOpen(true)} />
      <Sheet title="On your lock screen" sub="Follow the race without unlocking your phone. This is a preview: the demo does not change your lock screen." open={open} onClose={() => { setOpen(false); setQuiet(false); }}>
        <LockScreenPreview card={cardAt(payload, name, quiet ? now - 240_000 : now, quiet ? 60 : ageSec)} now={now} />
        <Button kind="outline" label={quiet ? 'Show it live' : 'Show it with no signal'} onPress={() => setQuiet(!quiet)} style={{ marginTop: 14 }} />
      </Sheet>
    </View>
  );
}
