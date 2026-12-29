import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Body, Button, Empty, Icon, icons, Loading, Medium, Muted, Num, Screen, Strong, tap, Title } from '@/components/ui';
import { nextAnswerText, useNextAnswers, type NextAnswer } from '@/features/answers/next';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { dayLabel, duration } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { useLapsNote } from './link';
import { useNow } from './live';
import { Bad, Chip, Column, Field, H2, Pad, Sheet, TeamTabs, Wrap } from './parts';
import { at, clashText, doneNote, nameOf, stintNote } from './plan-words';
import {
  availabilityOf, clashIf, computeRace, coverByHour, findClashes, fixClashes, hourAt, hoursOf, isOpen, nextAvail,
  type Avail, type Bundle, type Clash, type Fix, type PlanRow, type Race, type Stint, type TyreChange,
} from './planner-calc';
import { useBundle, useJoinPlanner, usePlanAction, usePlannerEvent, usePlannerLive, useSetHour } from './planner';

const SITE = 'planner.apexandchillracing.co.uk';
const openSite = () => void Linking.openURL(`https://${SITE}`).catch(() => {});
const long = (min: number) => duration(min * 60_000).replace(' 0 min', '');

export function Stints() {
  const { overview, events, event, team, manager, pick } = usePlannerEvent();
  const bundle = useBundle(event?.id, 30_000);
  usePlannerLive(event?.id);
  const [choosing, setChoosing] = useState(false);
  const refresh = () => { void overview.refetch(); if (event) void bundle.refetch(); };
  const b = bundle.data?.event.id === event?.id ? bundle.data : undefined;
  const failed = overview.data ? (b ? null : bundle.error) : overview.error;
  const sub = !b?.stints.length || b.event.status === 'finished' ? null : manager ? 'Tap a later stint to change the driver' : 'Managers can change the drivers';
  return (
    <Screen padded={false} onRefresh={refresh}>
      <Column>
        <Pad top={18}>
          <Title>Stint plan</Title>
          {sub ? <Muted style={{ marginTop: 4 }}>{sub}</Muted> : null}
        </Pad>
        <TeamTabs value="stints" />
        {failed ? <Pad><Empty title="The plan did not load" body={errorText(failed)} action="Try again" onAction={refresh} /></Pad>
          : overview.isPending ? <Loading label="Loading the plan" />
            : !overview.data?.teams.length ? <NoTeam />
              : !event ? (
                <Pad><Empty title="No race planned yet" body={`A manager makes the plan on a computer at ${SITE}. It shows here as soon as it is saved.`} action="Open the planner" onAction={openSite} /></Pad>
              ) : (
                <>
                  <Pressable accessibilityRole="button" accessibilityLabel={events.length > 1 ? `${event.name}. Change race` : event.name} disabled={events.length < 2} onPress={() => { tap(); setChoosing(true); }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44, paddingHorizontal: gutter, marginTop: 4 }}>
                    <Muted size={14} numberOfLines={1} style={{ flex: 1 }}>{[event.name, team?.name, dayLabel(new Date(event.start_at_utc)), long(event.length_min)].filter(Boolean).join(', ')}</Muted>
                    {events.length > 1 ? <Medium size={15} color={colors.cyan}>Change</Medium> : null}
                  </Pressable>
                  {b ? <Plan key={b.event.id} b={b} manager={manager} stale={bundle.isError} /> : <Loading label="Loading the plan" />}
                </>
              )}
      </Column>
      <Sheet open={choosing} title="Races" onClose={() => setChoosing(false)}>
        {events.map((e) => (
          <Pressable key={e.id} accessibilityRole="button" accessibilityState={{ selected: e.id === event?.id }} onPress={() => { tap(); pick(e.id); setChoosing(false); }}
            style={{ minHeight: 56, justifyContent: 'center', borderBottomWidth: 1, borderColor: colors.line }}>
            <Strong size={17} color={e.id === event?.id ? colors.cyan : colors.text}>{e.name}</Strong>
            <Muted size={14}>{[dayLabel(new Date(e.start_at_utc)), overview.data?.teams.find((t) => t.id === e.team_id)?.name, e.status === 'live' ? 'running' : e.status === 'finished' ? 'finished' : null].filter(Boolean).join(', ')}</Muted>
          </Pressable>
        ))}
      </Sheet>
    </Screen>
  );
}

function NoTeam() {
  const [code, setCode] = useState('');
  const join = useJoinPlanner();
  return (
    <Pad top={24}>
      <Num size={30}>Join your team's plan</Num>
      <Muted style={{ marginTop: 4, marginBottom: 20 }}>Stint plans have their own team code, different from the pit wall's. Ask whoever made the plan for it.</Muted>
      <H2>Planner code</H2>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Field style={{ flex: 1, minWidth: 0 }} value={code} onChangeText={setCode} placeholder="8 letters and numbers" autoCapitalize="characters" autoCorrect={false} maxLength={12} accessibilityLabel="Planner code" />
        <Button label="Join" busy={join.isPending} disabled={code.trim().length < 8} onPress={() => join.mutate(code)} style={{ minWidth: 84 }} />
      </View>
      <Bad text={join.error ? errorText(join.error) : null} />
      <Muted style={{ marginTop: 24, marginBottom: 10 }}>Want to make a plan? That is done on a computer at {SITE}, with the same sign-in.</Muted>
      <Button kind="outline" label="Open the planner" onPress={openSite} />
    </Pad>
  );
}

type Open = { kind: 'driver'; index: number } | { kind: 'fix'; fix: Fix } | { kind: 'hours' | 'start' } | { kind: 'end' | 'ended'; current: PlanRow; next: Stint | null } | null;

function Plan({ b, manager, stale }: { b: Bundle; manager: boolean; stale: boolean }) {
  const { userId } = useAuth();
  const now = useNow(15_000);
  const race = computeRace(b, now);
  const clashes = findClashes(b, race);
  const answers = useNextAnswers().data;
  const act = usePlanAction();
  const [open, setOpen] = useState<Open>(null);
  const close = () => { setOpen(null); act.reset(); };
  const name = (id: string | null) => nameOf(b, id, userId);
  const me = b.drivers.find((d) => d.user_id === userId);
  const ended = b.event.status === 'finished' || race.over;
  const cur = race.started && !ended && race.current !== null ? race.rows[race.current]! : null;
  const next = cur && race.next !== null ? race.rows[race.next]! : null;
  const carNote = useLapsNote(b, cur);
  const soon = !race.started && !ended && race.start - now < 3_600_000;
  if (!race.rows.length) return <Pad><Empty title="No stints yet" body={`${b.event.name} is set up but nobody is in it yet. A manager adds the stints at ${SITE}.`} action="Open the planner" onAction={openSite} /></Pad>;
  const nextName = next ? name(next.stint.driver_id) : '';
  const err = <Bad text={act.error ? errorText(act.error) : null} />;
  const endLabel = !next ? 'End the last stint' : !next.stint.driver_id ? 'End this stint' : nextName === 'You' ? 'End stint, you get in' : `End stint, ${nextName} gets in`;
  const intoCar = (s: Stint) => (!s.driver_id ? 'starts the next one' : `puts ${name(s.driver_id) === 'You' ? 'you' : name(s.driver_id)} in the car`);

  return (
    <View>
      {stale ? <Pad top={2} bottom={6}><Medium size={15} color={colors.amber}>No connection. This plan may be out of date.</Medium></Pad> : null}
      <View>
        {race.rows.map((r) => (
          <StintRow key={r.stint.id} r={r} race={race} who={name(r.stint.driver_id)} clash={ended ? undefined : clashes.get(r.index)} driving={r === cur} answer={r === next ? answers?.find((a) => a.stint_id === r.stint.id) : undefined}
            note={r === cur ? carNote ?? `In the car for ${duration(Math.max(0, now - r.start))}` : undefined}
            onPress={manager && !ended && isOpen(race, r) ? () => setOpen({ kind: 'driver', index: r.index }) : undefined} />
        ))}
      </View>

      <Free b={b} race={race} now={now} me={userId} />
      <Pad top={14}>
        {ended ? null : !clashes.size ? <AllGood />
          : manager ? <Button label="Sort out the clashes" style={{ minHeight: 50 }} onPress={() => setOpen({ kind: 'fix', fix: fixClashes(b, race) })} />
            : <Medium color={colors.amber}>{clashes.size === 1 ? 'One clash' : `${clashes.size} clashes`} in the plan. A manager can sort {clashes.size === 1 ? 'it' : 'them'} out.</Medium>}
        {cur ? <Button kind="outline" label={endLabel} style={{ marginTop: 10 }} onPress={() => setOpen({ kind: 'end', current: cur, next: next?.stint ?? null })} /> : null}
        {soon ? <Button kind="outline" label="Start the race clock" style={{ marginTop: 10 }} onPress={() => setOpen({ kind: 'start' })} /> : null}
        {me && !ended ? <Button kind="outline" label="Set my hours" style={{ marginTop: 10 }} onPress={() => setOpen({ kind: 'hours' })} /> : null}
        {!me && !ended ? <Muted size={14} style={{ marginTop: 12 }}>You are not in this line-up. A manager adds drivers at {SITE}.</Muted> : null}
      </Pad>

      {open?.kind === 'driver' ? <DriverSheet b={b} race={race} index={open.index} me={userId} act={act} onClose={close} /> : null}
      {open?.kind === 'fix' ? <FixSheet b={b} race={race} fix={open.fix} me={userId} act={act} onClose={close} /> : null}
      {open?.kind === 'hours' && me ? <HoursSheet b={b} driver={me.id} onClose={close} /> : null}
      {open?.kind === 'end' ? (
        <Sheet open title={`End ${name(open.current.stint.driver_id) === 'You' ? 'your' : open.current.stint.driver_id ? `${name(open.current.stint.driver_id)}'s` : 'this'} stint?`} onClose={close}
          sub={open.next ? `Logs the stop at this moment and ${intoCar(open.next)}, for the whole team.` : 'Logs the end of the last stint and finishes the race for the whole team.'}>
          {err}
          <Button label="End the stint" busy={act.isPending} style={{ marginTop: 8 }}
            onPress={() => act.mutate({ kind: 'end', bundle: b, current: open.current.stint, next: open.next }, { onSuccess: () => setOpen({ ...open, kind: 'ended' }) })} />
          <Button kind="outline" label="Not yet" style={{ marginTop: 10 }} onPress={close} />
        </Sheet>
      ) : null}
      {open?.kind === 'start' ? (
        <Sheet open title="Start the race clock?" sub="Do this when the lights go green. Everyone on the team sees the clock start." onClose={close}>
          {err}
          <Button label="Start now" busy={act.isPending} style={{ marginTop: 8 }} onPress={() => act.mutate({ kind: 'start', bundle: b }, { onSuccess: close })} />
          <Button kind="outline" label="Not yet" style={{ marginTop: 10 }} onPress={close} />
        </Sheet>
      ) : null}
      {open?.kind === 'ended' ? <EndedSheet b={b} current={open.current} next={open.next} act={act} onClose={close} /> : null}
    </View>
  );
}
const AllGood = () => (
  <View style={{ minHeight: 50, borderRadius: 6, backgroundColor: colors.panel, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' }}>
    <Icon d="m5 12 5 5 9-10" size={18} color={colors.green} width={2.5} /><Strong size={17} color={colors.green}>Plan works for everyone</Strong>
  </View>
);

function StintRow({ r, race, who, clash, driving, note, answer, onPress }: { r: PlanRow; race: Race; who: string; clash?: Clash; driving: boolean; note?: string; answer?: NextAnswer; onPress?: () => void }) {
  const { userId } = useAuth();
  const done = r.stint.status === 'done';
  const text = answer ? nextAnswerText(answer, userId) : clash ? clashText(clash, who) : driving ? note! : done ? doneNote(r) : stintNote(race, r);
  const tone = answer ? (answer.answer === 'ready' ? colors.green : colors.amber) : clash ? colors.amber : driving ? colors.cyan : colors.muted;
  const right = clash ? 'Clash' : driving ? 'Driving' : done ? 'Done' : onPress ? 'Change' : '';
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} accessibilityLabel={`${at(r.start)}, ${who}, ${text}${right ? `, ${right}` : ''}`} onPress={() => { tap(); onPress?.(); }}
      style={({ pressed }) => ({
        minHeight: done ? 52 : driving ? 62 : 60, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: gutter, borderBottomWidth: 1,
        borderColor: driving ? colors.cyan : colors.line, backgroundColor: driving ? colors.raised : clash ? colors.amberBg : 'transparent', opacity: pressed ? 0.7 : r.beyondFinish ? 0.5 : 1,
      })}>
      <Num size={18} color={done ? colors.text2 : colors.text} style={{ width: 62 }}>{at(r.start)}</Num>
      <View style={{ flex: 1 }}>
        <Strong size={19} numberOfLines={1} color={done ? colors.text2 : colors.text} style={{ lineHeight: 23 }}>{who}</Strong>
        <Muted size={14} color={tone}>{text}</Muted>
      </View>
      <Medium size={14} color={tone}>{right}</Medium>
    </Pressable>
  );
}

const MAYBE = '#4a3a86';
function Free({ b, race, now, me }: { b: Bundle; race: Race; now: number; me: string | null }) {
  const n = hoursOf(b.event), done = race.started ? (now - race.start) / (race.flagAt - race.start) : 0;
  const drivers = [...b.drivers].sort((x, y) => x.sort - y.sort), gaps = coverByHour(b).filter((c) => c.gap && c.at + 3_600_000 > now);
  if (!drivers.length) return null;
  return (
    <Pad top={12}>
      <Strong size={16} accessibilityRole="header" style={{ marginBottom: 8 }}>Who's free</Strong>
      {drivers.map((d) => {
        const v = Array.from({ length: n }, (_, h) => availabilityOf(b, d.id, h)), yes = v.filter((x) => x === 'Y').length, set = v.some(Boolean), who = nameOf(b, d.id, me);
        return (
          <View key={d.id} accessible accessibilityLabel={`${who}, ${set ? `free for ${yes} of ${n} hours` : 'has not said'}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 25 }}>
            <Body numberOfLines={1} style={{ width: 62 }}>{who}</Body>
            {set ? (
              <View style={{ flex: 1, height: 9, backgroundColor: colors.raised, flexDirection: 'row' }}>
                {v.map((x, h) => <View key={h} style={{ flex: 1, backgroundColor: x === 'Y' ? colors.violet : x === 'M' ? MAYBE : 'transparent' }} />)}
                {done > 0 && done < 1 ? <View style={{ position: 'absolute', left: `${done * 100}%`, top: -4, width: 2, height: 17, backgroundColor: colors.text }} /> : null}
              </View>
            ) : <Muted size={14} style={{ flex: 1 }}>Has not said yet</Muted>}
          </View>
        );
      })}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 72, marginTop: 2 }}>
        <Muted size={13}>{at(race.start)}</Muted>{b.availability.some((a) => a.value === 'M') ? <Muted size={13}>Darker is maybe</Muted> : null}<Muted size={13}>{at(race.flagAt)}</Muted>
      </View>
      {gaps.length && b.event.status !== 'finished' ? <Medium size={14} color={colors.amber} style={{ marginTop: 6 }}>Too few drivers free from {at(gaps[0]!.at)}{gaps.length > 1 ? `, and in ${gaps.length - 1} more ${gaps.length === 2 ? 'hour' : 'hours'}` : ''}</Medium> : null}
    </Pad>
  );
}

type Act = ReturnType<typeof usePlanAction>;
function DriverSheet({ b, race, index, me, act, onClose }: { b: Bundle; race: Race; index: number; me: string | null; act: Act; onClose: () => void }) {
  const r = race.rows[index]!;
  return (
    <Sheet open title={`Who drives at ${at(r.start)}?`} sub={`${stintNote(race, r)}, about ${duration(Math.min(r.end, race.flagAt) - r.start)}`} onClose={onClose}>
      {[...b.drivers].sort((x, y) => x.sort - y.sort).map((d) => {
        const who = nameOf(b, d.id, me), c = clashIf(b, race, index, d.id), on = d.id === r.stint.driver_id, v = availabilityOf(b, d.id, hourAt(b, race, r.start));
        const free = c ? clashText(c, who) : v === 'Y' ? 'Free' : v === 'M' ? 'Maybe free' : 'Has not said';
        return (
          <Pressable key={d.id} accessibilityRole="button" accessibilityState={{ selected: on, busy: act.isPending }} disabled={act.isPending} accessibilityLabel={`Pick ${who}, ${free}`}
            onPress={() => { tap(); if (on) onClose(); else act.mutate({ kind: 'drivers', bundle: b, changes: [{ index, stintId: r.stint.id, from: r.stint.driver_id, to: d.id }] }, { onSuccess: onClose }); }}
            style={{ minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderColor: colors.line, opacity: act.isPending ? 0.5 : 1 }}>
            <View style={{ flex: 1 }}><Strong color={on ? colors.cyan : colors.text}>{who}</Strong><Muted size={14} color={c ? colors.amber : colors.muted}>{free}</Muted></View>
            {on ? <Icon d="m5 12 5 5 9-10" color={colors.cyan} width={2.5} /> : null}
          </Pressable>
        );
      })}
      <Bad text={act.error ? errorText(act.error) : null} />
      <Muted size={14} style={{ marginTop: 12 }}>Saved for the whole team straight away.</Muted>
    </Sheet>
  );
}

function FixSheet({ b, race, fix, me, act, onClose }: { b: Bundle; race: Race; fix: Fix; me: string | null; act: Act; onClose: () => void }) {
  const some = fix.changes.length > 0;
  return (
    <Sheet open title={!some ? 'No swap clears this' : fix.left ? 'This clears some of it' : 'This clears the clashes'} onClose={onClose}
      sub={some ? 'Nothing is saved until you say so.' : 'Nobody in the line-up is free for those stints. Ask for more hours, or add a driver at the planner.'}>
      {fix.changes.map((c) => (
        <View key={c.stintId} style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, borderColor: colors.line }}>
          <Num size={18} style={{ width: 62 }}>{at(race.rows[c.index]!.start)}</Num>
          <Muted size={17} style={{ flexShrink: 1 }} numberOfLines={1}>{nameOf(b, c.from, me)}</Muted>
          <Icon d={icons.chevron} size={16} color={colors.muted} />
          <Strong style={{ flex: 1 }} numberOfLines={1}>{nameOf(b, c.to, me)}</Strong>
        </View>
      ))}
      {fix.left && some ? <Medium size={15} color={colors.amber} style={{ marginTop: 12 }}>{fix.left === 1 ? 'One clash is' : `${fix.left} clashes are`} left that no swap clears.</Medium> : null}
      <Bad text={act.error ? errorText(act.error) : null} />
      {some ? <Button label="Save to the plan" busy={act.isPending} style={{ marginTop: 16 }} onPress={() => act.mutate({ kind: 'drivers', bundle: b, changes: fix.changes }, { onSuccess: onClose })} /> : null}
      <Button kind="outline" label={some ? 'Leave it as it is' : 'Close'} style={{ marginTop: 10 }} onPress={onClose} />
    </Sheet>
  );
}

const HOUR_WORD = { Y: 'Yes', M: 'Maybe', N: 'No' } as const;
function HoursSheet({ b, driver, onClose }: { b: Bundle; driver: string; onClose: () => void }) {
  const set = useSetHour(b);
  const hours = coverByHour(b);
  const put = (hour: number, value: Avail) => { if (availabilityOf(b, driver, hour) !== value) set.mutate({ driver, hour, value }); };
  return (
    <Sheet open title="When can you drive?" sub="Tap an hour to go from yes to maybe to no. It saves as you tap." onClose={onClose}>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <Button kind="outline" label="Yes to all" style={{ flex: 1 }} onPress={() => hours.forEach((h) => put(h.hour, 'Y'))} />
        <Button kind="outline" label="No to all" style={{ flex: 1 }} onPress={() => hours.forEach((h) => put(h.hour, 'N'))} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {hours.map((h) => {
          const v = availabilityOf(b, driver, h.hour), dull = v === 'N' || !v;
          return (
            <Pressable key={h.hour} accessibilityRole="button" accessibilityLabel={`${at(h.at)}, ${v ? HOUR_WORD[v] : 'not set'}`} onPress={() => { tap(); put(h.hour, nextAvail(v)); }}
              style={{ width: '30%', flexGrow: 1, minHeight: 60, borderRadius: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: dull ? colors.lineStrong : 'transparent', backgroundColor: v === 'Y' ? colors.violet : v === 'M' ? MAYBE : v === 'N' ? colors.bg : 'transparent' }}>
              <Num size={18} color={dull ? colors.muted : '#fff'}>{at(h.at)}</Num>
              <Medium size={14} color={dull ? colors.muted : '#fff'}>{v ? HOUR_WORD[v] : 'Not set'}</Medium>
            </Pressable>
          );
        })}
      </View>
      <Bad text={set.error ? errorText(set.error) : null} />
      <Button label="Done" style={{ marginTop: 16 }} onPress={onClose} />
    </Sheet>
  );
}

const TYRES: [TyreChange, string][] = [['none', 'No change'], ['new4', 'All four'], ['fronts', 'Fronts'], ['rears', 'Rears'], ['left', 'Left side'], ['right', 'Right side']];
function EndedSheet({ b, current, next, act, onClose }: { b: Bundle; current: PlanRow; next: Stint | null; act: Act; onClose: () => void }) {
  const planned: TyreChange = current.pitCall === 'fuel_tyres' ? 'new4' : 'none';
  const [t, setT] = useState<TyreChange>(planned);
  return (
    <Sheet open title="Stint logged" sub="Which tyres went on at this stop?" onClose={onClose}>
      <Wrap>{TYRES.map(([k, label]) => <Chip key={k} wide label={k === planned ? `${label}, planned` : label} on={t === k} onPress={() => setT(k)} />)}</Wrap>
      <Bad text={act.error ? errorText(act.error) : null} />
      <Button label="Save tyres" busy={act.isPending} style={{ marginTop: 16 }} onPress={() => act.mutate({ kind: 'tyres', stint: current.stint, change: t }, { onSuccess: onClose })} />
      <Button kind="outline" label="Undo, the stint is still running" disabled={act.isPending} style={{ marginTop: 10 }} onPress={() => act.mutate({ kind: 'undo_end', bundle: b, current: current.stint, next }, { onSuccess: onClose })} />
    </Sheet>
  );
}
