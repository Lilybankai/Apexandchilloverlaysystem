/**
 * The Live Activity: lock screen, Dynamic Island, and the small copy on a watch
 * or CarPlay. The 'widget' function is turned into text and run by the phone in
 * a separate process, so it can use nothing from outside itself except
 * @expo/ui. Every word on it comes from card.ts or the server.
 */
import { HStack, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import {
  activityBackgroundTint, font, foregroundStyle, frame, lineLimit, minimumScaleFactor, monospacedDigit, multilineTextAlignment, opacity, padding,
} from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';
import { CARD_NAME, type Card } from './card';

function RaceCard(c: Card, env: LiveActivityEnvironment) {
  'widget';
  const white = '#f4f6fb', soft = '#9aa4b8', cyan = '#26bbf4', amber = '#ffb020';
  const live = c.live && !env.isStale;
  const callColor = { now: '#ff5470', soon: amber, ok: '#35d07f', plain: white }[c.tone] || white;
  const two = (n: number) => (n < 10 ? '0' + n : '' + n);
  const heard = new Date(c.seen * 1000);
  const quiet = 'No signal since ' + two(heard.getHours()) + ':' + two(heard.getMinutes());
  const dim = live ? 1 : 0.45;

  const line = (text: string, size: number, color: string, weight: 'regular' | 'medium' | 'semibold' | 'bold' | 'heavy') => (
    <Text modifiers={[font({ size: size, weight: weight }), monospacedDigit(), foregroundStyle(color), lineLimit(1), minimumScaleFactor(0.6)]}>{text}</Text>
  );
  const position = (size: number) => (
    <Text modifiers={[font({ size: size, weight: 'heavy', design: 'rounded' }), monospacedDigit(), foregroundStyle(cyan), lineLimit(1), minimumScaleFactor(0.6), opacity(dim)]}>{c.pos}</Text>
  );
  const call = (size: number) => (live ? line(c.call, size, callColor, 'bold') : line(quiet, size - 2, amber, 'bold'));
  // The phone counts down by itself, so the clock is right between updates.
  const clock = (size: number, width: number) => (live && c.ends && c.ends > c.seen ? (
    <Text timerInterval={{ lower: new Date(c.seen * 1000), upper: new Date(c.ends * 1000) }} countsDown={true}
      modifiers={[font({ size: size, weight: 'semibold' }), monospacedDigit(), foregroundStyle(white), multilineTextAlignment('trailing'), lineLimit(1), frame({ width: width, alignment: 'trailing' })]} />
  ) : live && c.left !== '–' ? line(c.left, size, white, 'semibold') : null);
  const stat = (label: string, value: string) => (
    <VStack alignment="leading" spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      {line(label, 11, soft, 'medium')}
      {line(value, 19, white, 'semibold')}
    </VStack>
  );
  const stats = (
    <HStack alignment="top" spacing={8} modifiers={[opacity(dim)]}>
      {stat(c.unit === 'energy' ? 'Energy laps' : c.unit === 'fuel' ? 'Fuel laps' : 'Laps left', c.laps)}
      {stat(c.aheadCar ? 'Ahead ' + c.aheadCar : 'Ahead', c.ahead)}
      {stat(c.behindCar ? 'Behind ' + c.behindCar : 'Behind', c.behind)}
      {stat('Last lap', c.last)}
    </HStack>
  );

  return {
    banner: (
      <VStack alignment="leading" spacing={10} modifiers={[padding({ horizontal: 16, vertical: 14 }), activityBackgroundTint('#060a12')]}>
        <HStack alignment="center" spacing={12}>
          {position(50)}
          <VStack alignment="leading" spacing={1}>
            {call(20)}
            {line(c.cls ? c.who + ', ' + c.cls : c.who, 13, soft, 'medium')}
          </VStack>
          <Spacer minLength={4} />
          <VStack alignment="trailing" spacing={1}>
            {clock(18, 78)}
            {live && c.left !== '–' ? line('left', 11, soft, 'medium') : null}
          </VStack>
        </HStack>
        {stats}
      </VStack>
    ),
    bannerSmall: (
      <HStack alignment="center" spacing={8} modifiers={[padding({ all: 10 }), activityBackgroundTint('#060a12')]}>
        {position(30)}
        <VStack alignment="leading" spacing={0}>
          {call(15)}
          {live ? line(c.ahead + ' ahead, ' + c.behind + ' behind', 11, soft, 'medium') : null}
        </VStack>
      </HStack>
    ),
    compactLeading: position(16),
    compactTrailing: live ? line(c.call === 'Box this lap' ? 'BOX' : c.laps === '–' ? c.last : c.laps + ' laps', 14, callColor, 'bold') : line('No signal', 12, amber, 'semibold'),
    minimal: position(13),
    expandedLeading: position(40),
    expandedTrailing: (
      <VStack alignment="trailing" spacing={1}>
        {clock(18, 78)}
        {line(c.who, 12, soft, 'medium')}
      </VStack>
    ),
    expandedCenter: call(18),
    expandedBottom: stats,
  };
}

export const raceCard = createLiveActivity<Card>(CARD_NAME, RaceCard);
