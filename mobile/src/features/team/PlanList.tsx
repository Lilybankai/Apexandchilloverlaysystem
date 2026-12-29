/** The stints themselves, and who is free when. */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Icon, icons, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { nextAnswerText, type NextAnswer } from '@/features/answers/next';
import { colors, gutter } from '@/theme';
import { Pad } from './parts';
import { at, clashText, coverText, dayName, doneNote, nameOf, stintNote } from './plan-words';
import { CoverLine, gone, hasSaid, MAYBE } from './PlanParts';
import { availabilityOf, coverByHour, isOpen, tyresOf, type Bundle, type Clash, type PlanRow, type Race } from './planner-calc';

export function StintList({ b, race, clashes, current, ended, me, answers, currentNote, onOpen, onStop }: {
  b: Bundle; race: Race; clashes: Map<number, Clash>; current: PlanRow | null; ended: boolean; me: string | null; answers?: NextAnswer[]; currentNote: string;
  /** Managers: change a stint still to come. Anyone: put the last stop right. */
  onOpen?: (r: PlanRow) => void; onStop?: (r: PlanRow) => void;
}) {
  const [all, setAll] = useState(false);
  const done = race.rows.filter((r) => r.stint.status === 'done').length, hidden = all || ended || done < 4 ? 0 : done - 1;
  const short = tyresOf(b, race)?.shortAt ?? null, days = new Set(race.rows.map((r) => new Date(r.start).toDateString())).size > 1;
  return (
    <View>
      {hidden || (all && !ended) ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: all }} onPress={() => { tap(); setAll(!all); }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: gutter }}>
          <Medium size={15} color={colors.cyan}>{all ? 'Hide the stints already done' : `Show ${hidden} more stints already done`}</Medium>
        </Pressable>
      ) : null}
      {race.rows.slice(hidden).map((r, i, rows) => {
        const mine = !!me && b.drivers.find((d) => d.id === r.stint.driver_id)?.user_id === me, day = days && (i === 0 || new Date(r.start).toDateString() !== new Date(rows[i - 1]!.start).toDateString());
        const press = onOpen && !ended && isOpen(race, r) ? () => onOpen(r) : onStop && r.index === done - 1 ? () => onStop(r) : undefined;
        return (
          <View key={r.stint.id}>
            {day ? <Muted size={14} accessibilityRole="header" style={{ paddingHorizontal: gutter, paddingTop: 14, paddingBottom: 4 }}>{dayName(r.start)}</Muted> : null}
            <StintRow r={r} race={race} who={nameOf(b, r.stint.driver_id, me)} mine={mine} clash={ended ? undefined : clashes.get(r.index)} noTyres={!ended && r.index === short} driving={r === current} note={currentNote} me={me}
              answer={r.index === race.next ? answers?.find((a) => a.stint_id === r.stint.id) : undefined} onPress={press} />
          </View>
        );
      })}
    </View>
  );
}

function StintRow({ r, race, who, mine, clash, noTyres, driving, note, answer, me, onPress }: { r: PlanRow; race: Race; who: string; mine: boolean; clash?: Clash; noTyres: boolean; driving: boolean; note: string; answer?: NextAnswer; me: string | null; onPress?: () => void }) {
  const done = r.stint.status === 'done', warn = !!clash || noTyres;
  const text = clash ? clashText(clash, who) : noTyres ? 'No new tyres left for this stop' : answer ? nextAnswerText(answer, me) : driving ? note : done ? doneNote(r) : stintNote(race, r);
  const tone = warn ? colors.amber : answer ? (answer.answer === 'ready' ? colors.green : colors.amber) : driving ? colors.cyan : colors.muted;
  const right = warn ? 'Check' : driving ? 'Driving' : done ? 'Done' : '';
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} accessibilityLabel={`${at(r.start)}, ${who}, ${text}${right ? `, ${right}` : ''}`} onPress={() => { tap(); onPress?.(); }}
      style={({ pressed }) => ({
        minHeight: done ? 52 : 60, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: gutter, borderBottomWidth: 1,
        borderColor: colors.line, backgroundColor: driving ? colors.raised : warn ? colors.amberBg : 'transparent', opacity: pressed ? 0.7 : r.beyondFinish ? 0.5 : 1,
      })}>
      {mine && !done ? <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: colors.violet }} /> : null}
      <Num size={18} color={done ? colors.text2 : colors.text} style={{ width: 62 }}>{at(r.start)}</Num>
      <View style={{ flex: 1 }}>
        <Strong size={19} numberOfLines={1} color={done ? colors.text2 : colors.text} style={{ lineHeight: 23 }}>{who}</Strong>
        <Muted size={14} color={tone}>{text}</Muted>
      </View>
      {right ? <Medium size={14} color={tone}>{right}</Medium> : null}
      {onPress ? <Icon d={icons.chevron} size={15} color={colors.faint} /> : null}
    </Pressable>
  );
}

const NAME = 62;
export function Free({ b, now, me }: { b: Bundle; now: number; me: string | null }) {
  const cover = coverByHour(b), done = gone(cover, now), over = b.event.status === 'finished', line = over ? null : coverText(cover, now);
  if (!b.drivers.length) return null;
  return (
    <Pad top={16}>
      <Strong size={16} accessibilityRole="header" style={{ marginBottom: 8 }}>Who&apos;s free</Strong>
      <View>
        {[...b.drivers].sort((x, y) => x.sort - y.sort).map((d) => {
          const v = cover.map((c) => availabilityOf(b, d.id, c.hour)), who = nameOf(b, d.id, me), said = hasSaid(b, d.id);
          return (
            <View key={d.id} accessible accessibilityLabel={`${who}, ${said ? `free for ${v.filter((x) => x === 'Y').length} of ${cover.length} hours` : 'has not said'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 25 }}>
              <Body numberOfLines={1} style={{ width: NAME }}>{who}</Body>
              {said ? <View style={{ flex: 1, height: 9, backgroundColor: colors.raised, flexDirection: 'row' }}>{v.map((x, h) => <View key={h} style={{ flex: 1, backgroundColor: x === 'Y' ? colors.violet : x === 'M' ? MAYBE : 'transparent' }} />)}</View>
                : <Muted size={14} style={{ flex: 1 }}>{who === 'You' ? 'You have not said yet' : 'Has not said yet'}</Muted>}
            </View>
          );
        })}
        <View accessible accessibilityLabel={line ?? 'Every hour is covered'} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 25 }}>
          <Muted style={{ width: NAME }}>Cover</Muted><CoverLine cover={cover} />
        </View>
        {done > 0 && done < 1 ? <View pointerEvents="none" style={{ position: 'absolute', left: NAME + 10, right: 0, top: 0, bottom: 0 }}><View style={{ position: 'absolute', left: `${done * 100}%`, top: 4, bottom: 4, width: 2, backgroundColor: colors.text }} /></View> : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: NAME + 10, marginTop: 2 }}>
        <Muted size={13}>{at(cover[0]!.at)}</Muted>{b.availability.some((a) => a.value === 'M') ? <Muted size={13}>Darker is maybe</Muted> : null}<Muted size={13}>{at(cover.at(-1)!.at + 3_600_000)}</Muted>
      </View>
      {line ? <Medium size={14} color={colors.amber} style={{ marginTop: 6 }}>{line}</Medium> : null}
    </Pad>
  );
}
