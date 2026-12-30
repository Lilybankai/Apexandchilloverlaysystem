/**
 * The live strip. Small while nothing is happening; it widens for news and settles again.
 * It grows inside room that is always kept for it, so the buttons under it never move.
 */
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { Icon, icons, Num, Strong } from '@/components/ui';
import { colors } from '@/theme';
import { ICONS } from './actions';
import { damageWords, pitWords, strip, type Race } from './race';

const SPRING = { damping: 18, stiffness: 190, mass: 0.8 };
export const stripRoom = (low: boolean, tablet: boolean) => (tablet ? 116 : low ? 60 : 96);

/** Said when there are no figures: off track, or no link (`bad`), which stays large until it is back. */
export type Note = { words: string; detail?: string; bad?: boolean };
const fixed = (v: number | null) => (v === null ? '-' : v.toFixed(1));
export function LiveStrip({ race, note, width, low, tablet }: { race: Race | null; note?: Note; width: number; low: boolean; tablet: boolean }) {
  const s = race ? strip(race) : { kind: 'note' as const, grown: !!note?.bad };
  const room = stripRoom(low, tablet), big = tablet ? 1.35 : 1;
  const w = s.grown ? Math.min(width, tablet ? 760 : 560) : Math.min(width, 340 * big);
  const h = s.grown ? room : Math.min(room, 60 * big);
  const width$ = useSharedValue(w), height$ = useSharedValue(h);
  useEffect(() => { width$.value = withSpring(w, SPRING); height$.value = withSpring(h, SPRING); }, [w, h, width$, height$]);
  const size = useAnimatedStyle(() => ({ width: width$.value, height: height$.value, borderRadius: Math.min(height$.value / 2, 30) }));

  const flag = s.kind === 'flag' ? race!.flag : null;
  const back = flag ? (flag.kind === 'yellow' ? colors.amber : '#2f7bff') : s.kind === 'damage' || s.kind === 'note' && s.grown ? colors.red : s.kind === 'pit' && s.grown ? colors.cyan : colors.raised;
  const ink = flag?.kind === 'blue' ? '#fff' : s.grown ? colors.onCyan : colors.text;
  const news = flag ? { icon: icons.flag, words: flag.words, detail: flag.detail }
    : s.kind === 'note' ? (s.grown ? { icon: ICONS.cross, words: note!.words, detail: note!.detail } : null)
      : s.kind === 'damage' ? { icon: ICONS.repair, words: damageWords(race!.damage!.repairSec), detail: race!.damage!.words ? `Damage: ${race!.damage!.words.toLowerCase()}` : undefined }
        : s.kind === 'pit' && s.grown ? { icon: ICONS.garage, words: pitWords(race!.pit!.inLaps), detail: 'Pit window is open' } : null;
  const calm = race ? [race.lap !== null && `Lap ${race.lap}`, race.fuelLaps !== null && `${race.fuelLaps.toFixed(1)} laps of fuel`,
    race.pit ? pitWords(race.pit.inLaps) : race.gapAhead !== null && `${race.gapAhead.toFixed(1)} seconds to the car ahead`].filter(Boolean).join('. ') : note?.words;
  return (
    <View style={{ height: room, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View accessible accessibilityLiveRegion={news ? 'assertive' : 'none'}
        accessibilityLabel={news ? [news.words, news.detail].filter(Boolean).join('. ') : calm}
        style={[{ backgroundColor: back, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 }, size]}>
        {news ? (
          <>
            <Icon d={news.icon} size={(low ? 30 : 42) * big} color={ink} width={2.4} />
            <View style={{ marginLeft: 16 * big, flexShrink: 1, ...(low && !tablet ? { flexDirection: 'row', alignItems: 'baseline', columnGap: 14 } : null) }}>
              <Num size={(low ? 28 : 34) * big} numberOfLines={1} adjustsFontSizeToFit color={ink}>{news.words}</Num>
              {news.detail ? <Strong size={17 * big} numberOfLines={1} color={ink} style={{ flexShrink: 1 }}>{news.detail}</Strong> : null}
            </View>
          </>
        ) : !race ? <Strong size={18 * big} color={colors.text2}>{note?.words}</Strong> : (
          <>
            <Figure value={race.lap === null ? '-' : String(race.lap)} label="Lap" big={big} />
            <Figure value={fixed(race.fuelLaps)} label="Fuel laps" big={big} color={race.fuelLaps !== null && race.fuelLaps < 1.5 ? colors.amber : undefined} />
            {race.pit ? <Figure value={race.pit.inLaps === null ? 'Soon' : race.pit.inLaps <= 0 ? 'Now' : `${race.pit.inLaps} ${race.pit.inLaps === 1 ? 'lap' : 'laps'}`} label="Box in" big={big} color={colors.cyan} />
              : <Figure value={fixed(race.gapAhead)} label="Gap ahead" big={big} />}
          </>
        )}
      </Animated.View>
    </View>
  );
}
function Figure({ value, label, big, color }: { value: string; label: string; big: number; color?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Num size={27 * big} color={color} style={{ lineHeight: Math.round(29 * big) }}>{value}</Num>
      <Strong size={14 * big} color={colors.text2} style={{ lineHeight: Math.round(16 * big) }}>{label}</Strong>
    </View>
  );
}
