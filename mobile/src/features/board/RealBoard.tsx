/** The board on the driver's own PC: which PC, is this phone allowed there, and what to say while there is no link. */
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button, Empty, Icon, icons, LinkRow, Loading, Muted } from '@/components/ui';
import { doing, facts } from '@/features/pc/logic';
import { useMyPcs, type Pc } from '@/lib/companion';
import { ApiError, errorText } from '@/lib/data';
import { ago } from '@/lib/format';
import { colors } from '@/theme';
import { Deck } from './Deck';
import { dropKey, readKey, saveKey, type Saved } from './boardKeys';
import type { Trouble } from './link';
import type { Note } from './LiveStrip';
import { Page, useInFront } from './Page';
import { Pairing } from './Pairing';
import { PcSheet, SIM_NAMES } from './Sheets';
import { useRealPc } from './useRealPc';

export function RealBoard({ userId }: { userId: string }) {
  const [pcId, setPc] = useState<string | null>(null);
  return pcId ? <OnePc userId={userId} pcId={pcId} /> : <Choose userId={userId} onPick={setPc} />;
}

const CLOSED = { title: 'Apex is not open on your PC', body: 'Open it and sign in with the same account. This screen carries on by itself.' };
function Choose({ userId, onPick }: { userId: string; onPick: (pc: string) => void }) {
  const { data, error, refetch } = useMyPcs();
  const open = data?.filter((p) => p.online) ?? [], only = open.length === 1 ? open[0]!.pc_id : null;
  useEffect(() => { if (only) onPick(only); }, [only, onPick]);
  if (open.length > 1) return (
    <Page sub="More than one PC is open. Which one is this for?">
      {open.map((p, i) => <PcRow key={p.pc_id} pc={p} userId={userId} last={i === open.length - 1} onPress={() => onPick(p.pc_id)} />)}
    </Page>
  );
  return (
    <Page>
      {!data && error ? (error instanceof ApiError && error.kind === 'not_deployed'
        ? <Empty title="Not switched on yet" body="The link between your phone and your PC is not live yet. Nothing you need to do." />
        : <Empty title="Could not check your PC" body={errorText(error)} action="Try again" onAction={() => void refetch()} />)
        : !data || only ? <Loading label="Looking for your PC" /> : <Empty {...CLOSED} />}
    </Page>
  );
}
function PcRow({ pc, userId, last, onPress }: { pc: Pc; userId: string; last: boolean; onPress: () => void }) {
  const [known, setKnown] = useState(false);
  useEffect(() => { void readKey(userId, pc.pc_id).then((k) => setKnown(!!k)); }, [userId, pc.pc_id]);
  return <LinkRow title={doing(pc)} last={last} onPress={onPress} right={<Icon d={icons.chevron} size={20} color={colors.cyan} />}
    sub={[...facts(pc.state).filter(([k]) => k !== 'Session').map(([, v]) => v), `heard from ${ago(pc.age_sec)}`, known && 'allows this phone'].filter(Boolean).join(', ')} />;
}

function OnePc({ userId, pcId }: { userId: string; pcId: string }) {
  const [saved, setSaved] = useState<Saved | null | undefined>(undefined);
  const [pairing, setPairing] = useState(false);
  useEffect(() => { void readKey(userId, pcId).then(setSaved); }, [userId, pcId]);
  const keep = useCallback((s: Saved) => saveKey(userId, pcId, s), [userId, pcId]);
  const done = useCallback((s: Saved) => { setSaved(s); setPairing(false); }, []);
  if (saved === undefined) return <Page><Loading /></Page>;
  // A phone that pairs again keeps its place on the PC's list, and its old key until the new one works.
  if (!saved || pairing) return <Pairing userId={userId} pcId={pcId} phoneId={saved?.phoneId} keep={keep} onDone={done} onCancel={saved ? () => setPairing(false) : undefined} />;
  return <Linked userId={userId} pcId={pcId} saved={saved} onPair={() => setPairing(true)} onForget={() => void dropKey(userId, pcId).then(() => setSaved(null))} />;
}

const NOTES: Record<'signal' | 'silent' | 'joining', Note> = {
  signal: { words: 'No link to your PC', detail: 'Check your signal', bad: true },
  silent: { words: 'No link to your PC', detail: 'It is not answering', bad: true },
  joining: { words: 'Connecting to your PC' },
};
function Linked({ userId, pcId, saved, onPair, onForget }: { userId: string; pcId: string; saved: Saved; onPair: () => void; onForget: () => void }) {
  const pc = useRealPc(userId, pcId, saved, useInFront());
  const [open, setOpen] = useState(false);
  const { link, sim } = pc;
  // Once the buttons are up they stay up through a lost link: the driver's hand knows where they are. They fail at once.
  if (sim && (link === 'up' || link === 'joining' || link === 'signal' || link === 'silent')) return (
    <>
      <Deck key={sim} sim={sim} pc={{ ...pc, note: link === 'up' ? { words: pc.onTrack ? SIM_NAMES[sim] : `${SIM_NAMES[sim]}, not on track` } : NOTES[link] }} menu={{ label: 'PC', onPress: () => setOpen(true) }} />
      <PcSheet open={open} linked={link === 'up'} onClose={() => setOpen(false)} onForget={onForget} />
    </>
  );
  return (
    <Page>
      {link === 'up' ? <Empty title="No game chosen on your PC" body="Choose one in Apex on your PC, and its buttons show up here." />
        : link === 'joining' ? <View><Loading label="Connecting to your PC" /><Muted style={{ textAlign: 'center' }}>Connecting to your PC</Muted></View>
          : <NoLink why={link} pcId={pcId} onPair={onPair} />}
      {link === 'joining' ? null : <><Button kind="outline" label="Forget this PC" onPress={() => setOpen(true)} /><PcSheet open={open} linked={link === 'up'} onClose={() => setOpen(false)} onForget={onForget} /></>}
    </Page>
  );
}
/** Asks whether Apex is open there, but only while there is something to explain. */
function NoLink({ why, pcId, onPair }: { why: Trouble; pcId: string; onPair: () => void }) {
  const { data } = useMyPcs();
  const again = { action: 'Pair this phone again', onAction: onPair };
  if (why === 'signal') return <Empty title="No connection" body="Check your signal. This screen keeps trying." />;
  if (why === 'off') return <Empty title="The button board is off" body="Turn it on in Apex on your PC: Settings, Application, Button board." />;
  if (why === 'removed') return <Empty title="Your PC removed this phone" body="Pair it again if you still want to use it." {...again} />;
  if (why === 'unknown') return <Empty title="This PC does not know this phone" body="Pair it again with a new code." {...again} />;
  if (data && !data.some((p) => p.pc_id === pcId && p.online)) return <Empty {...CLOSED} />;
  return <Empty title="Your PC is not answering" body="On your PC, open Settings, Application, Button board. Check that it is on and that this phone is on the list." {...again} />;
}
