/**
 * The ongoing notification. As on iPhone, the 'widget' function runs as text in
 * the phone's own renderer and may use only @expo/ui. That renderer has no
 * shared widths, so the last column in a row takes what is left.
 */
import { Column, Row, Spacer, Text } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, height, padding, width } from '@expo/ui/jetpack-compose/modifiers';
import { createCustomNotification, type CustomNotificationEnvironment } from 'expo-widgets';
import { CARD_NAME, type Card } from './card';

function RaceNotice(c: Card, env: CustomNotificationEnvironment) {
  'widget';
  // Android draws the panel behind this in the phone's own theme.
  const dark = env.colorScheme === 'dark';
  const text = dark ? '#f4f6fb' : '#0b1220', soft = dark ? '#9aa4b8' : '#4b5568', cyan = dark ? '#26bbf4' : '#0a6fa0', amber = dark ? '#ffb020' : '#8a5a00';
  const callColor = { now: dark ? '#ff5470' : '#c81e3e', soon: amber, ok: dark ? '#35d07f' : '#12733f', plain: text }[c.tone] || text;
  const two = (n: number) => (n < 10 ? '0' + n : '' + n);
  const heard = new Date(c.seen * 1000);
  const quiet = 'No signal since ' + two(heard.getHours()) + ':' + two(heard.getMinutes());

  const line = (words: string, size: number, color: string, bold: boolean) => (
    <Text color={color} maxLines={1} style={{ fontSize: size, fontWeight: bold ? 'bold' : 'normal' }}>{words}</Text>
  );
  const call = (size: number) => (c.live ? line(c.call, size, callColor, true) : line(quiet, size, amber, true));
  const stat = (label: string, value: string, last: boolean) => (
    <Column modifiers={[last ? fillMaxWidth() : width(74)]}>
      {line(label, 11, soft, false)}
      {line(value, 16, c.live ? text : soft, true)}
    </Column>
  );
  const gaps = c.ahead + ' ahead, ' + c.behind + ' behind';

  return {
    collapsed: (
      <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
        <Column modifiers={[width(62)]}>{line(c.pos, 28, c.live ? cyan : soft, true)}</Column>
        <Column modifiers={[fillMaxWidth()]}>
          {call(15)}
          {line(c.live && c.laps !== '–' ? c.laps + ' laps. ' + gaps : gaps, 12, soft, false)}
        </Column>
      </Row>
    ),
    expanded: (
      <Column modifiers={[fillMaxWidth(), padding(0, 4, 0, 4)]}>
        <Row verticalAlignment="center" modifiers={[fillMaxWidth()]}>
          <Column modifiers={[width(88)]}>{line(c.pos, 42, c.live ? cyan : soft, true)}</Column>
          <Column modifiers={[fillMaxWidth()]}>
            {call(18)}
            {line(c.cls ? c.who + ', ' + c.cls : c.who, 13, soft, false)}
            {c.live && c.left !== '–' ? line(c.left + ' left', 13, text, false) : null}
          </Column>
        </Row>
        <Spacer modifiers={[height(8)]} />
        <Row modifiers={[fillMaxWidth()]}>
          {stat(c.unit === 'energy' ? 'Energy laps' : c.unit === 'fuel' ? 'Fuel laps' : 'Laps left', c.laps, false)}
          {stat(c.aheadCar ? 'Ahead ' + c.aheadCar : 'Ahead', c.ahead, false)}
          {stat(c.behindCar ? 'Behind ' + c.behindCar : 'Behind', c.behind, false)}
          {stat('Last lap', c.last, true)}
        </Row>
      </Column>
    ),
  };
}

export const raceNotice = createCustomNotification<Card>(CARD_NAME, RaceNotice);
