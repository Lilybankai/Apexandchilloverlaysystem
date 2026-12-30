/** The button board. For a member it is their own PC (RealBoard.tsx); in the demo the PC is made up. */
import { Redirect } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { usePref } from '@/lib/store';
import { colors } from '@/theme';
import type { Sim } from './actions';
import { Deck } from './Deck';
import { demoRace, type Scene } from './race';
import { RealBoard } from './RealBoard';
import { DemoSheet, type Link } from './Sheets';
import { useTurning } from './turning';
import { useDemoPc } from './useDemoPc';

export function BoardScreen() {
  const { demo, phase, userId } = useAuth();
  if (phase !== 'ready' || !userId) return <Redirect href={phase === 'locked' ? '/locked' : '/sign-in'} />;
  return <Turning>{demo ? <DemoBoard /> : <RealBoard key={userId} userId={userId} />}</Turning>;
}
function Turning({ children }: { children: ReactNode }) {
  useTurning();
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>{children}</View>;
}

function DemoBoard() {
  const [sim, setSim, loaded] = usePref<Sim>('board.sim', 'lmu');
  // One board for each game: they can do different things. The key starts a fresh screen for the other one.
  return loaded ? <DemoDeck key={sim} sim={sim} onSim={setSim} /> : null;
}
function DemoDeck({ sim, onSim }: { sim: Sim; onSim: (s: Sim) => void }) {
  const [scene, setScene] = useState<Scene>('auto');
  const [link, setLink] = useState<Link>('good');
  const [open, setOpen] = useState(false);
  const pc = useDemoPc(sim, link), race = useDemoRace(scene);
  return (
    <>
      <Deck sim={sim} pc={{ ...pc, race }} menu={{ label: 'Demo', onPress: () => setOpen(true) }} />
      <DemoSheet open={open} onClose={() => setOpen(false)} sim={sim} onSim={onSim} scene={scene} onScene={(s) => { setScene(s); setOpen(false); }} link={link} onLink={(l) => { setLink(l); setOpen(false); }} />
    </>
  );
}
function useDemoRace(scene: Scene) {
  const [t, setT] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setT((v) => v + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return demoRace(t, scene);
}
