import { useMemo, useRef, useState } from 'react';
import { Modal, PixelRatio, Platform, Pressable, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Button, Icon, Muted, Num, Segments, tap } from '@/components/ui';
import { useLap, type MyLap } from '@/features/review/data';
import { useAuth } from '@/lib/auth';
import { colors, gutter, radius } from '@/theme';
import { lineOf, type ShareCard } from './cards';
import { CardView } from './CardView';
import { sceneOf, SIZE, type Shape } from './scene';
import { send, type Shot } from './send';

const SHARE = 'M12 15V3M7 8l5-5 5 5M5 12v8h14v-8';

/** Opens the share sheet for a card. An icon by itself, or a full button when given a `label`. Nothing at all without a card. */
export function ShareButton({ card, label }: { card: ShareCard | null; label?: string }) {
  const [open, setOpen] = useState(false);
  if (!card) return null;
  const what = { result: 'Share this result', pb: 'Share this lap', week: 'Share your week' }[card.kind];
  return (
    <>
      {label ? <Button kind="outline" label={label} onPress={() => setOpen(true)} /> : (
        <Pressable accessibilityRole="button" accessibilityLabel={what} onPress={() => { tap(); setOpen(true); }}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
          <Icon d={SHARE} size={22} color={colors.cyan} />
        </Pressable>
      )}
      <Modal visible={open} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={() => setOpen(false)}>
        <SafeAreaProvider>{open ? <Preview card={card} title={what} onClose={() => setOpen(false)} /> : null}</SafeAreaProvider>
      </Modal>
    </>
  );
}

/** A best lap's card gets the track's outline from my own trace there, if my PC sent one. */
function useOutlined(card: ShareCard): ShareCard {
  const { userId, demo } = useAuth();
  const lap = card.kind === 'pb' && !card.line ? card.lap : null;
  // The sample data has one traced track, and answers with it whatever is asked.
  const ask = lap && (!demo || lap.trackId.includes('imola'));
  // The read needs only the track and class out of a MyLap.
  const trace = useLap(ask ? userId : null, 'You', lap as MyLap | null, lap?.lapMs ?? null).data;
  return useMemo(() => (card.kind === 'pb' && !card.line && trace ? { ...card, line: lineOf(trace.data) } : card), [card, trace]);
}

function Preview({ card: given, title, onClose }: { card: ShareCard; title: string; onClose: () => void }) {
  const card = useOutlined(given);
  const [shape, setShape] = useState<Shape>('post');
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const ref = useRef<Shot>(null);
  const scene = useMemo(() => sceneOf(card, shape), [card, shape]);
  // Laid out at the picture's real pixel size and only shown smaller, so what is captured is never enlarged.
  const full = SIZE[shape].w / PixelRatio.get(), tall = SIZE[shape].h / PixelRatio.get();
  const k = Math.min(room.w / full, room.h / tall);
  const share = async () => {
    setBusy(true); setNote(null);
    try {
      if ((await send(scene, `${card.file}-${shape}`, ref)) === 'saved') setNote({ text: 'Picture saved to your downloads.' });
    } catch { setNote({ text: 'The picture could not be shared. Try again.', bad: true }); }
    setBusy(false);
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.panel }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: gutter, paddingBottom: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56 }}>
          <Num size={24} accessibilityRole="header" style={{ flex: 1 }}>{title}</Num>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={() => { tap(); onClose(); }} style={{ width: 44, height: 44, marginRight: -10, alignItems: 'center', justifyContent: 'center' }}>
            <Icon d="M5 5l14 14M19 5 5 19" color={colors.cyan} width={2.5} />
          </Pressable>
        </View>
        <View onLayout={(e) => setRoom({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          {k > 0 ? (
            <View accessible accessibilityRole="image" accessibilityLabel={[card.head, card.hero, card.note, card.title, card.sub, ...card.facts.map((f) => `${f.value} ${f.label}`)].filter(Boolean).join(', ')}
              style={{ width: full * k, height: tall * k, borderRadius: radius.md, overflow: 'hidden' }}>
              <View ref={ref} collapsable={false} style={{ position: 'absolute', left: 0, top: 0, width: full, height: tall, backgroundColor: colors.bg, transformOrigin: 'top left', transform: [{ scale: k }] }}>
                <CardView scene={scene} width={full} />
              </View>
            </View>
          ) : null}
        </View>
        <View style={{ gap: 12, marginTop: 14 }}>
          {note ? <Muted accessibilityLiveRegion="polite" color={note.bad ? colors.amber : colors.green} style={{ textAlign: 'center' }}>{note.text}</Muted> : null}
          <Segments items={[{ key: 'post', label: 'Post' }, { key: 'story', label: 'Story' }]} value={shape} onChange={(s) => { setShape(s); setNote(null); }} />
          <Button label={Platform.OS === 'web' ? 'Share or save' : 'Share'} busy={busy} onPress={() => void share()} />
        </View>
      </View>
    </SafeAreaView>
  );
}
