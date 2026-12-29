/** When can you drive? One square an hour; tap one or drag across a run. */
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, Pressable, ScrollView, View } from 'react-native';
import { Button, Empty, Loading, Medium, Muted, Num, Screen, Strong, tap } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { colors, gutter, radius } from '@/theme';
import { useNow } from './live';
import { Bad, Chip, Pad, Wrap } from './parts';
import { at, coverText, nameOf, weekday } from './plan-words';
import { COVER, CoverLine, Frame, MAYBE, PlanHead, toPlan, useLinkedEvent, useWide } from './PlanParts';
import { availabilityOf, coverByHour, type Avail, type Bundle } from './planner-calc';
import { useBundle, usePlannerEvent, usePlannerLive, useSetHours } from './planner';

const WORD = { Y: 'Yes', M: 'Maybe', N: 'No' } as const;
const FILL = { Y: colors.violet, M: MAYBE, N: colors.raised } as const;
const GAP = 6, CELL = 60;

export function PlanHours() {
  const { overview, events, event, manager, pick } = usePlannerEvent(), bundle = useBundle(event?.id);
  useLinkedEvent(events.map((e) => e.id), pick);
  usePlannerLive(event?.id);
  // The page must hold still while a finger paints hours.
  const [painting, setPainting] = useState(false);
  const b = bundle.data?.event.id === event?.id ? bundle.data : undefined, error = overview.error ?? bundle.error;
  return (
    <Screen padded={false} scroll={false}>
      <ScrollView scrollEnabled={!painting} contentContainerStyle={{ paddingBottom: 28 }}>
        <Frame>
          <PlanHead title="When can you drive?" sub={event ? `${event.name}, in your own time` : undefined} />
          {b ? <Hours key={b.event.id} b={b} manager={manager} onPaint={setPainting} />
            : error ? <Pad><Empty title="Your hours did not load" body={errorText(error)} action="Try again" onAction={() => { void overview.refetch(); void bundle.refetch(); }} /></Pad>
              : overview.data && !event ? <Pad><Empty title="No race planned yet" body="Your hours go here once a team manager has set a race up." /></Pad>
                : <Loading label="Loading your hours" />}
        </Frame>
      </ScrollView>
    </Screen>
  );
}

function Hours({ b, manager, onPaint }: { b: Bundle; manager: boolean; onPaint: (on: boolean) => void }) {
  const { userId } = useAuth(), now = useNow(60_000), wide = useWide();
  const me = b.drivers.find((d) => d.user_id === userId);
  const [who, setWho] = useState(me?.id ?? (manager ? b.drivers[0]?.id : undefined));
  const [brush, setBrush] = useState<Avail>('Y');
  const save = useSetHours(b), cover = coverByHour(b), n = cover.length, cols = wide ? 12 : 4;
  const driver = who ?? '', value = (h: number) => availabilityOf(b, driver, h), empty = cover.filter((c) => !value(c.hour)).map((c) => c.hour);
  const put = (hours: number[]) => { const change = hours.filter((h) => value(h) !== brush); if (change.length) save.mutate({ driver, hours: change, value: brush }); };

  const [run, setRun] = useState<[number, number] | null>(null);
  const grid = useRef<ComponentRef<typeof View>>(null), box = useRef({ x: 0, y: 0, w: 1 });
  const live = useRef({ put, run, cols, n });
  useEffect(() => { live.current = { put, run, cols, n }; });
  const drag = useMemo(() => {
    const cell = (x: number, y: number) => {
      const { cols: c, n: count } = live.current, step = box.current.w / c;
      const col = Math.min(c - 1, Math.max(0, Math.floor((x - box.current.x) / step))), row = Math.max(0, Math.floor((y - box.current.y) / CELL));
      return Math.min(count - 1, row * c + col);
    };
    const end = (keep: boolean) => {
      const r = live.current.run;
      onPaint(false); setRun(null);
      if (keep && r) live.current.put(Array.from({ length: Math.abs(r[1] - r[0]) + 1 }, (_, i) => Math.min(...r) + i));
    };
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: () => { grid.current?.measureInWindow((x, y, w) => { box.current = { x, y, w }; }); return false; },
      // Sideways starts a run; up and down still scrolls the page.
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderGrant: () => { onPaint(true); tap(); },
      onPanResponderMove: (_e, g) => { const next: [number, number] = [cell(g.x0, g.y0), cell(g.moveX, g.moveY)]; if (live.current.run?.[1] !== next[1]) setRun(next); },
      onPanResponderRelease: () => end(true), onPanResponderTerminate: () => end(false), onPanResponderTerminationRequest: () => false,
    });
  }, [onPaint]);

  if (!who) return <Pad><Empty title="You are not in this line-up" body="A team manager can add you to the race, then your hours go here." action="Back to the plan" onAction={toPlan} /></Pad>;
  const line = coverText(cover, now), name = nameOf(b, who, userId);
  return (
    <View>
      {manager && b.drivers.length > 1 ? (
        <Pad top={0} bottom={14}><Wrap>{[...b.drivers].sort((x, y) => x.sort - y.sort).map((d) => <Chip key={d.id} label={nameOf(b, d.id, userId)} on={d.id === who} onPress={() => setWho(d.id)} />)}</Wrap></Pad>
      ) : null}
      <Pad top={0} bottom={12}>
        <Muted style={{ marginBottom: 10 }}>Pick an answer, then tap an hour or drag across a run of them.</Muted>
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 8, maxWidth: 420 }}>
          {(['Y', 'M', 'N'] as const).map((v) => (
            <Pressable key={v} accessibilityRole="radio" accessibilityState={{ checked: brush === v }} accessibilityLabel={WORD[v]} onPress={() => { tap(); setBrush(v); }}
              style={{ flex: 1, height: 46, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: FILL[v], borderWidth: 2, borderColor: brush === v ? colors.text : 'transparent' }}>
              <Strong size={16} color={brush === v ? '#fff' : colors.text2}>{WORD[v]}</Strong>
            </Pressable>
          ))}
        </View>
      </Pad>
      <View ref={grid} {...drag.panHandlers} style={{ marginHorizontal: gutter - GAP / 2, flexDirection: 'row', flexWrap: 'wrap' }}>
        {cover.map((c, i) => {
          const inRun = !!run && i >= Math.min(...run) && i <= Math.max(...run), v = inRun ? brush : value(c.hour), day = i === 0 || new Date(c.at).getDate() !== new Date(cover[i - 1]!.at).getDate();
          return (
            <Pressable key={c.hour} accessibilityRole="button" accessibilityLabel={`${weekday(c.at)} ${at(c.at)}, ${v ? WORD[v] : 'not set'}`} onPress={() => { tap(); put([c.hour]); }}
              style={{ width: `${100 / cols}%`, padding: GAP / 2, height: CELL }}>
              <View style={{ flex: 1, borderRadius: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: v ? FILL[v] : 'transparent', borderWidth: 1, borderColor: inRun ? colors.text : v ? 'transparent' : colors.lineStrong }}>
                <Num size={17} maxFontSizeMultiplier={1.1} color={v === 'Y' || v === 'M' ? '#fff' : colors.muted}>{at(c.at)}</Num>
                <Medium size={12} maxFontSizeMultiplier={1.1} color={v === 'Y' || v === 'M' ? '#fff' : colors.muted}>{day ? weekday(c.at) : v ? WORD[v] : ' '}</Medium>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Pad top={12}>
        <Button kind="outline" label={`${WORD[brush]} to ${empty.length && empty.length < n ? 'the rest' : 'all of them'}`} style={{ maxWidth: 420 }} onPress={() => put(empty.length ? empty : cover.map((c) => c.hour))} />
        <Bad text={save.error ? errorText(save.error) : null} />
      </Pad>
      <Pad top={22}>
        <Strong size={16} accessibilityRole="header">Team cover</Strong>
        <Muted size={14} color={line ? colors.amber : colors.muted} style={{ marginTop: 2, marginBottom: 8 }}>{line ?? 'Every hour has enough drivers.'}</Muted>
        <View accessible accessibilityLabel={line ?? 'Every hour has enough drivers'} style={{ flexDirection: 'row' }}><CoverLine cover={cover} height={14} /></View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}><Muted size={13}>{at(cover[0]!.at)}</Muted><Muted size={13}>{at(cover[n - 1]!.at + 3_600_000)}</Muted></View>
        <Legend />
        <Button label="Done" style={{ marginTop: 18, width: '100%', maxWidth: 440, alignSelf: 'center' }} onPress={toPlan} />
        <Muted size={14} style={{ marginTop: 10, textAlign: 'center' }}>{name === 'You' ? 'Saved as you go.' : `Saved as you go, for ${name}.`}</Muted>
      </Pad>
    </View>
  );
}
export const Legend = () => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4, marginTop: 8 }}>
    {([['ok', 'Enough'], ['thin', 'Only with a maybe'], ['gap', 'Too few']] as const).map(([k, label]) => (
      <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><View style={{ width: 10, height: 10, backgroundColor: COVER[k] }} /><Muted size={13}>{label}</Muted></View>
    ))}
  </View>
);
