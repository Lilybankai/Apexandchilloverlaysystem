/** The Android widget. Built into the app too, as its first picture before Apex has been opened: import nothing with an alias here. */
import { Box, Column, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, fillMaxSize, fillMaxWidth, height, openURL, paddingAll, size, width } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';
import type { WidgetEntry, WidgetProps } from './widget';

type Props = { entries: WidgetEntry[] };
/**
 * Turned into a string and run inside the widget, so it can use the imports above and nothing else from this file.
 * Android draws it only when told to, and has no ticking text here, so it shows dates that stay right and never "in 2 hours".
 */
const layout = ({ entries }: Props) => {
  'widget';
  const p = entries.filter((e, i) => i === 0 || e.at <= Date.now()).pop()!.props;
  const cyan = '#26bbf4', white = '#f4f6fb', soft = '#c3cad9', muted = '#9aa4b8', green = '#35d07f';
  const line = (text: string, fontSize: number, color: string, bold = false, maxLines = 1) =>
    <Text color={color} maxLines={maxLines} style={{ fontSize, fontWeight: bold ? 'bold' : 'normal' }}>{text}</Text>;
  return (
    <Column verticalAlignment="center" modifiers={[fillMaxSize(), background('#060a12'), cornerRadius(20), paddingAll(14), openURL(p.url)]}>
      {line(p.date, 14, cyan, true)}
      {p.note ? line(p.note, 18, white, true, 2) : line(p.name, 19, white, true)}
      {p.noteSub ? line(p.noteSub, 13, muted, false, 2) : null}
      {p.track ? line(p.track, 13, muted) : null}
      {p.week || p.pcDate ? <Spacer modifiers={[height(8)]} /> : null}
      {p.week ? (
        <Row verticalAlignment="center" modifiers={[fillMaxWidth(), openURL(p.weekUrl)]}>
          {line(p.week, 18, white, true)}
          <Spacer modifiers={[width(5)]} />
          {line(`${p.weekUnit}, ${p.weekDate}`, 12, soft)}
        </Row>
      ) : null}
      {p.pcDate ? (
        <Row verticalAlignment="center" modifiers={[fillMaxWidth(), openURL(p.pcUrl)]}>
          <Box modifiers={[size(7, 7), cornerRadius(4), background(p.pcOn ? green : muted)]} />
          <Spacer modifiers={[width(6)]} />
          {line(p.pcDate, 12, soft)}
        </Row>
      ) : null}
    </Column>
  );
};

const first = { date: 'Apex AIO', note: 'Open Apex to get started', url: 'apexaio://' } as WidgetProps;
const widget = createWidget<Props>('ApexNext', layout, { entries: [{ at: 0, props: first }] });
export const show = (entries: WidgetEntry[]) => widget.updateSnapshot({ entries });
