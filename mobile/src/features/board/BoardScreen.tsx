/** The button board: a trial, in the demo only. Nothing here talks to a PC. */
import { useKeepAwake } from 'expo-keep-awake';
import { Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Empty, Icon, Muted, Strong, tap, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { usePref } from '@/lib/store';
import { colors, fonts, radius } from '@/theme';
import { actionFor, type Sim } from './actions';
import { reading } from './demo-pc';
import { EditPanel } from './EditPanel';
import { KeyView } from './Key';
import { addBlank, addKey, addReady, changeKey, clean, fit, moveKey, readyFor, removeKey, removePage, renamePage, starter, type Board } from './layout';
import { LiveStrip, stripRoom } from './LiveStrip';
import { demoRace, type Scene } from './race';
import { AddSheet, DemoSheet, PageSheet, SIM_NAMES, type Link } from './Sheets';
import { useDemoPc } from './useDemoPc';

export function BoardScreen() {
  const { demo, phase } = useAuth();
  const [sim, setSim, loaded] = usePref<Sim>('board.sim', 'lmu');
  if (!demo) return <Redirect href={phase === 'signed_out' ? '/sign-in' : phase === 'locked' ? '/locked' : '/'} />;
  // One board for each game: they can do different things. The key starts a fresh screen for the other one.
  return <View style={{ flex: 1, backgroundColor: colors.bg }}>{loaded ? <Deck key={sim} sim={sim} onSim={setSim} /> : null}</View>;
}

const GAP = 10;
function Deck({ sim, onSim }: { sim: Sim; onSim: (s: Sim) => void }) {
  useKeepAwake();
  const [saved, save, loaded] = usePref<Board | null>(`board.${sim}`, null);
  const board = clean(saved, sim);
  const [at, setAt] = useState(0);
  const page = board.pages[Math.min(at, board.pages.length - 1)]!;
  const [scene, setScene] = useState<Scene>('auto');
  const [link, setLink] = useState<Link>('good');
  const [editing, setEditing] = useState(false);
  const [chosenId, setChosen] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  const [sheet, setSheet] = useState<'add' | 'page' | 'demo' | null>(null);
  const { pc, marks, press } = useDemoPc(sim, link);
  const race = useDemoRace(scene);

  const screen = useWindowDimensions();
  const tablet = Math.min(screen.width, screen.height) >= 600, wide = screen.width > screen.height, low = wide && !tablet;
  const [area, setArea] = useState({ width: 0, height: 0 });
  const pad = tablet ? 20 : 12;
  const chosen = page.keys.find((k) => k.id === chosenId);
  const choose = (id: number | null) => { setChosen(id); setMoving(false); };
  const go = (i: number) => { setAt(i); choose(null); };
  const change = (b: Board) => save(b);
  const shape = area.width ? fit(page.keys.map((k) => k.span), area.width, area.height, GAP) : null;
  if (!loaded) return null;

  const text = tablet ? 20 : screen.width < 360 ? 14 : 16;
  const tabs = <Tabs text={text} names={board.pages.map((p) => p.name)} at={board.pages.indexOf(page)} onGo={go} />;
  const tools = (
    <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'space-between' }}>
      <Bar icon="m15 5-7 7 7 7" label="Leave the board" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Bar label="Demo" text={text} onPress={() => setSheet('demo')} />
        <Bar label="Edit" text={text} onPress={() => { choose(null); setEditing(true); }} />
      </View>
    </View>
  );
  const panel = (
    <EditPanel page={page} chosen={chosen} moving={moving} side={wide} onAdd={() => setSheet('add')} onPage={() => setSheet('page')} onMove={() => setMoving(!moving)}
      onRemove={() => { change(removeKey(board, page.id, chosen!.id)); choose(null); }} onChange={(c) => change(changeKey(board, page.id, chosen!.id, c))} />
  );
  return (
    <SafeAreaView style={{ flex: 1 }} edges={['top', 'bottom', 'left', 'right']}>
      <View style={{ flex: 1, paddingHorizontal: pad, paddingTop: low ? 6 : 8, paddingBottom: 8, gap: low ? 8 : 12 }}>
        {editing ? (
          <View style={{ height: low ? 48 : stripRoom(low, tablet), flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flexShrink: 1 }}><Title size={24}>Edit board</Title>{low ? null : <Muted size={15}>{SIM_NAMES[sim]}</Muted>}</View>
            <Bar label="Done" strong onPress={() => { choose(null); setEditing(false); }} />
          </View>
        ) : <LiveStrip race={race} width={screen.width - pad * 2} low={low} tablet={tablet} />}

        <View style={{ flex: 1, flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }} onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setArea({ width, height }); }}>
            {!page.keys.length ? <Empty title="No buttons here yet" body="Add the ones you reach for most." action={editing ? undefined : 'Edit this page'} onAction={() => setEditing(true)} />
              : shape ? (
                <ScrollView scrollEnabled={shape.rows * (shape.h + GAP) - GAP > area.height + 1} contentContainerStyle={{ height: shape.rows * (shape.h + GAP) - GAP }}>
                  {page.keys.map((k, i) => {
                    const s = shape.slots[i]!, action = actionFor(k.action)!;
                    return (
                      <View key={k.id} style={{ position: 'absolute', left: s.col * (shape.w + GAP), top: s.row * (shape.h + GAP) }}>
                        <KeyView k={k} action={action} w={shape.w * s.span + GAP * (s.span - 1)} h={shape.h} reading={reading(pc, k.action, sim)} mark={marks[k.id]}
                          onPress={(dir) => press(k.id, k.action, dir)}
                          edit={editing ? { selected: k.id === chosenId, onSelect: () => {
                            tap();
                            if (moving && chosen) { change(moveKey(board, page.id, chosen.id, k.id)); setMoving(false); } else choose(k.id === chosenId ? null : k.id);
                          } } : undefined} />
                      </View>
                    );
                  })}
                </ScrollView>
              ) : null}
          </View>
          {editing && wide ? panel : null}
        </View>

        {editing && !wide ? panel : null}
        {editing ? tabs : wide ? <View style={{ flexDirection: 'row', gap: 16, alignItems: 'center' }}><View style={{ flex: 1 }}>{tabs}</View>{tools}</View> : <>{tabs}{tools}</>}
      </View>

      <AddSheet open={sheet === 'add'} onClose={() => setSheet(null)} sim={sim} page={page} onToggle={(a) => {
        const there = page.keys.find((k) => k.action === a);
        change(there ? removeKey(board, page.id, there.id) : addKey(board, page.id, a));
      }} />
      <PageSheet open={sheet === 'page'} onClose={() => setSheet(null)} sim={sim} board={board} page={page} onRename={(n) => change(renamePage(board, page.id, n))}
        onReady={(i) => { change(addReady(board, readyFor(sim)[i]!, sim)); setAt(board.pages.length); setSheet(null); }}
        onBlank={() => { change(addBlank(board)); setAt(board.pages.length); setSheet(null); }}
        onRemove={() => { change(removePage(board, page.id)); go(0); setSheet(null); }} onReset={() => { change(starter(sim)); go(0); setSheet(null); }} />
      <DemoSheet open={sheet === 'demo'} onClose={() => setSheet(null)} sim={sim} onSim={onSim} scene={scene} onScene={(s) => { setScene(s); setSheet(null); }} link={link} onLink={(l) => { setLink(l); setSheet(null); }} />
    </SafeAreaView>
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

function Tabs({ text, names, at, onGo }: { text: number; names: string[]; at: number; onGo: (i: number) => void }) {
  const few = names.length <= 4;
  const row = names.map((n, i) => {
    const on = i === at;
    return (
      <Pressable key={i} accessibilityRole="tab" accessibilityLabel={n} accessibilityState={{ selected: on }} aria-selected={on} onPress={() => { tap(); onGo(i); }}
        style={{ flex: few ? 1 : undefined, minHeight: 48, paddingHorizontal: few ? 2 : 16, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: on ? colors.line : 'transparent' }}>
        <Strong size={text} numberOfLines={1} color={on ? colors.text : colors.muted} style={{ fontFamily: fonts.num }}>{n || 'Page'}</Strong>
      </Pressable>
    );
  });
  const strip = { flexDirection: 'row', gap: 4 } as const;
  return few ? <View accessibilityRole="tablist" style={strip}>{row}</View>
    : <ScrollView horizontal accessibilityRole="tablist" showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={strip}>{row}</ScrollView>;
}

function Bar({ label, icon, strong, onPress, text = 16 }: { label: string; text?: number; icon?: string; strong?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minWidth: 64, height: 48, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: strong ? colors.cyan : colors.line, backgroundColor: strong ? colors.cyan : colors.panel, opacity: pressed ? 0.7 : 1 })}>
      {icon ? <Icon d={icon} size={20} color={colors.cyan} width={2.5} /> : <Strong size={text} color={strong ? colors.onCyan : colors.text2}>{label}</Strong>}
    </Pressable>
  );
}
