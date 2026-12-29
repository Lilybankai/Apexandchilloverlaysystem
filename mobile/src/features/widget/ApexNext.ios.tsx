/** The iPhone widget. Built into the app too, as its first picture before Apex has been opened: import nothing with an alias here. */
import { Circle, HStack, Link, Rectangle, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { background, containerBackground, font, foregroundStyle, frame, lineLimit, minimumScaleFactor, monospacedDigit, padding, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import type { WidgetEntry, WidgetProps } from './widget';

/** Turned into a string and run inside the widget, so it can use the imports above and nothing else from this file. */
const layout = (p: WidgetProps, env: WidgetEnvironment) => {
  'widget';
  const bg = '#060a12', cyan = '#26bbf4', white = '#f4f6fb', soft = '#c3cad9', muted = '#9aa4b8', green = '#35d07f';
  type Weight = 'regular' | 'medium' | 'semibold' | 'bold';
  const look = (size: number, color: string, weight: Weight = 'regular', lines = 1) =>
    [font({ size, weight }), foregroundStyle(color), lineLimit(lines), minimumScaleFactor(0.8)];
  const start = new Date(p.startsAt), now = env.date ?? new Date();
  // The phone moves these on by itself.
  const countdown = (size: number, color = white) => (p.soon && start > now
    ? <Text timerInterval={{ lower: now, upper: start }} modifiers={[...look(size, color, 'bold'), monospacedDigit()]} />
    : <Text date={start} dateStyle="relative" modifiers={look(size * 0.72, color, 'bold')} />);
  const pcLine = (size: number) => (
    <HStack spacing={5}>
      <Circle modifiers={[foregroundStyle(p.pcOn ? green : muted), frame({ width: 6, height: 6 })]} />
      <Text modifiers={look(size, soft, 'medium')}>{p.pc}</Text>
    </HStack>
  );
  const fill = frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' });
  // iOS 16 has neither margins nor a container background of its own.
  const shell = env.widgetContentMargins ? [fill, containerBackground(bg, 'widget'), widgetURL(p.url)] : [padding({ all: 16 }), fill, background(bg), widgetURL(p.url)];

  if (env.widgetFamily === 'accessoryRectangular') {
    return (
      <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'leading' }), containerBackground('transparent', 'widget'), widgetURL(p.url)]}>
        <Text modifiers={look(15, white, 'semibold', p.note ? 2 : 1)}>{p.note || p.name}</Text>
        {p.note ? <Text modifiers={look(12, soft, 'regular', 2)}>{p.noteSub || p.when}</Text> : <Text modifiers={look(12, soft)}>{p.track ? `${p.when}, ${p.track}` : p.when}</Text>}
        {p.note ? null : countdown(20)}
      </VStack>
    );
  }

  const small = env.widgetFamily === 'systemSmall';
  const race = p.note ? (
    <VStack alignment="leading" spacing={4}>
      <Text modifiers={look(13, cyan, 'semibold')}>{p.when}</Text>
      <Text modifiers={look(18, white, 'bold', 3)}>{p.note}</Text>
      {p.noteSub ? <Text modifiers={look(13, muted, 'regular', 3)}>{p.noteSub}</Text> : null}
    </VStack>
  ) : (
    <VStack alignment="leading" spacing={1}>
      <Text modifiers={look(13, cyan, 'semibold')}>{p.when}</Text>
      <Text modifiers={look(small ? 15 : 18, white, 'semibold', small ? 1 : 2)}>{p.name}</Text>
      {p.track ? <Text modifiers={look(small ? 12 : 13, muted)}>{p.track}</Text> : null}
    </VStack>
  );

  if (small) {
    return (
      <VStack alignment="leading" spacing={0} modifiers={shell}>
        {race}
        <Spacer minLength={0} />
        {p.note ? null : countdown(27)}
        {p.week ? <Text modifiers={look(12, soft, 'medium')}>{`${p.week} ${p.weekUnit}`}</Text> : null}
        {p.pc ? pcLine(11) : null}
      </VStack>
    );
  }
  return (
    <HStack alignment="top" spacing={14} modifiers={shell}>
      <VStack alignment="leading" spacing={0} modifiers={[fill]}>
        {race}
        <Spacer minLength={0} />
        {p.note ? null : countdown(34)}
      </VStack>
      {p.week || p.pc ? <Rectangle modifiers={[foregroundStyle('#232c40'), frame({ width: 1 })]} /> : null}
      {p.week || p.pc ? (
        <VStack alignment="leading" spacing={0} modifiers={[frame({ width: 112, alignment: 'topLeading' })]}>
          {p.week ? (
            <Link destination={p.weekUrl}>
              <VStack alignment="leading" spacing={0}>
                <Text modifiers={look(13, soft, 'medium')}>{p.weekLabel}</Text>
                <Text modifiers={look(34, white, 'bold')}>{p.week}</Text>
                <Text modifiers={look(12, muted)}>{p.weekUnit}</Text>
                {p.weekTime ? <Text modifiers={look(12, muted)}>{`${p.weekTime} driven`}</Text> : null}
              </VStack>
            </Link>
          ) : null}
          <Spacer minLength={0} />
          {p.pc ? <Link destination={p.pcUrl}>{pcLine(12)}</Link> : null}
        </VStack>
      ) : null}
    </HStack>
  );
};

const first: Partial<WidgetProps> = { when: 'Apex AIO', note: 'Open Apex to get started', url: 'apexaio://' };
const widget = createWidget<WidgetProps>('ApexNext', layout, first as WidgetProps);
export const show = (timeline: WidgetEntry[]) => widget.updateTimeline(timeline.map((e) => ({ date: new Date(e.at), props: e.props })));
