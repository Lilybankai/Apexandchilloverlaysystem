/** Choosing a button, looking after pages, the PC this phone presses, and the demo's own controls. */
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { Button, Muted } from '@/components/ui';
import { Label, PickRow, Sheet } from '@/features/compete/parts';
import { colors, fonts, radius } from '@/theme';
import { ACTIONS, worksIn, type Group, type Sim } from './actions';
import { MAX_PAGES, NAME_MAX, readyFor, type Board, type Page } from './layout';
import { SCENE_NAMES, SCENES, type Scene } from './race';

export const SIM_NAMES: Record<Sim, string> = { lmu: 'Le Mans Ultimate', iracing: 'iRacing', r3e: 'RaceRoom' };
export const LINKS = { good: 'Good', slow: 'Too slow', lost: 'Lost' } as const;
export type Link = keyof typeof LINKS;
const GROUPS: Group[] = ['Pit stop', 'Pit menu and driving aids', 'Overlays', 'Radio', 'Other'];

export function AddSheet({ open, onClose, sim, page, onToggle }: { open: boolean; onClose: () => void; sim: Sim; page: Page; onToggle: (action: string) => void }) {
  const list = ACTIONS.filter((a) => worksIn(a, sim));
  return (
    <Sheet turns title="Buttons on this page" open={open} onClose={onClose}>
      {sim === 'r3e' ? <Muted>RaceRoom has no way for another app to set its pit menu, so there are no pit buttons here.</Muted> : null}
      {GROUPS.map((g) => {
        const rows = list.filter((a) => a.group === g);
        return rows.length ? (
          <View key={g}>
            <Label>{g}</Label>
            {rows.map((a) => (
              <PickRow key={a.id} role="checkbox" title={a.label} on={page.keys.some((k) => k.action === a.id)} onPress={() => onToggle(a.id)}
                sub={[a.about, a.needsGame && 'Needs the game in front on your PC'].filter(Boolean).join('. ') || undefined} />
            ))}
          </View>
        ) : null;
      })}
    </Sheet>
  );
}

type PageTools = { open: boolean; onClose: () => void; sim: Sim; board: Board; page: Page; onRename: (n: string) => void; onReady: (i: number) => void; onBlank: () => void; onRemove: () => void; onReset: () => void };
export function PageSheet({ open, onClose, sim, board, page, onRename, onReady, onBlank, onRemove, onReset }: PageTools) {
  const full = board.pages.length >= MAX_PAGES;
  return (
    <Sheet turns title="Pages" open={open} onClose={onClose}>
      <Label>Name of this page</Label>
      <TextInput value={page.name} onChangeText={onRename} maxLength={NAME_MAX} accessibilityLabel="Name of this page" maxFontSizeMultiplier={1.3}
        style={{ height: 48, paddingHorizontal: 14, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.body, fontSize: 16 }} />
      <Label>{full ? `That is the most a board can hold: ${MAX_PAGES} pages.` : 'Add a page'}</Label>
      {full ? null : <>
        {readyFor(sim).map((r, i) => <PickRow key={r.name} title={r.name} sub={`Ready made, ${r.keys[sim].length} buttons`} on={false} onPress={() => onReady(i)} />)}
        <PickRow title="Empty page" on={false} onPress={onBlank} />
      </>}
      <View style={{ gap: 10, marginTop: 24 }}>
        <Button kind="danger" label={`Remove ${page.name || 'this page'}`} disabled={board.pages.length < 2} onPress={onRemove} />
        <Button kind="outline" label="Start again with the ready-made pages" onPress={onReset} />
      </View>
    </Sheet>
  );
}

export function PcSheet({ open, linked, onClose, onForget }: { open: boolean; linked: boolean; onClose: () => void; onForget: () => void }) {
  const [sure, setSure] = useState(false);
  const close = () => { setSure(false); onClose(); };
  return (
    <Sheet turns title="Your PC" open={open} onClose={close}>
      <Muted>{linked ? 'This phone is linked to your PC.' : 'This phone is not linked to your PC just now.'} To stop it from the PC, open Settings, Application, Button board, and remove it there.</Muted>
      <View style={{ gap: 10, marginTop: 24 }}>
        {sure ? <Muted>You will need a new code from your PC to use the board again. Your pages are kept.</Muted> : null}
        <Button kind="danger" label={sure ? 'Yes, forget it' : 'Forget this PC'} onPress={() => (sure ? onForget() : setSure(true))} />
        {sure ? <Button kind="outline" label="Keep it" onPress={() => setSure(false)} /> : null}
      </View>
    </Sheet>
  );
}

type DemoTools = { open: boolean; onClose: () => void; sim: Sim; onSim: (s: Sim) => void; scene: Scene; onScene: (s: Scene) => void; link: Link; onLink: (l: Link) => void };
export function DemoSheet({ open, onClose, sim, onSim, scene, onScene, link, onLink }: DemoTools) {
  return (
    <Sheet turns title="Demo" open={open} onClose={onClose}>
      <Muted>The race and the PC are made up here, and no button is sent anywhere.</Muted>
      <Label>Game</Label>
      {(Object.keys(SIM_NAMES) as Sim[]).map((s) => <PickRow key={s} title={SIM_NAMES[s]} on={s === sim} onPress={() => onSim(s)} />)}
      <Label>Live strip</Label>
      {SCENES.map((s) => <PickRow key={s} title={SCENE_NAMES[s]} on={s === scene} onPress={() => onScene(s)} />)}
      <Label>Link to the PC</Label>
      {(Object.keys(LINKS) as Link[]).map((l) => <PickRow key={l} title={LINKS[l]} on={l === link} onPress={() => onLink(l)}
        sub={l === 'slow' ? 'A press that arrives late is thrown away' : l === 'lost' ? 'A press fails at once' : undefined} />)}
    </Sheet>
  );
}
