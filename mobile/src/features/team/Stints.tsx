/** The stint plan. Before the race: who drives when. During it: who is in, who is next, and logging the stop. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Body, Button, Empty, Icon, icons, Loading, Medium, Muted, Num, Screen, Strong, tap, Title } from '@/components/ui';
import { useNextAnswers } from '@/features/answers/next';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { dayLabel, duration } from '@/lib/format';
import { colors, gutter, radius } from '@/theme';
import { useLapsNote } from './link';
import { useNow } from './live';
import { Bad, Pad, Sheet, TeamTabs } from './parts';
import { at, circuitOf, dayName, lateText, long, nameOf, tellText, when, youDrive } from './plan-words';
import { Free, StintList } from './PlanList';
import { Columns, Frame, hasSaid, useLinkedEvent, useWide } from './PlanParts';
import { CHECKS, EndedSheet, FillSheet, FixSheet, HandoverSheet, StintSheet, useTicks } from './PlanSheets';
import { computeRace, findClashes, fixClashes, lateBy, runsOf, tyresOf, uncovered, type Bundle, type Fix, type PlanEvent, type PlanRow, type Race, type Stint, type TyreChange } from './planner-calc';
import { useBundle, usePlanAction, usePlannerEvent, usePlannerLive, usePlannerSetup, useTell } from './planner';
import { JoinTeam } from './Teams';

const editRace = (id?: string) => router.push(id ? { pathname: '/team/race', params: { id } } : '/team/race');
const editHours = () => router.push('/team/hours');

export function Stints() {
  const { overview, events, event, team, manager, pick } = usePlannerEvent(), setup = usePlannerSetup(), wide = useWide();
  const bundle = useBundle(event?.id, 30_000);
  usePlannerLive(event?.id);
  useLinkedEvent(events.map((e) => e.id), pick);
  const [choosing, setChoosing] = useState(false);
  const refresh = () => { setup.refresh(); if (event) void bundle.refetch(); };
  const b = bundle.data?.event.id === event?.id ? bundle.data : undefined;
  const failed = overview.data ? (b ? null : bundle.error) : overview.error;
  const canMake = !!setup.ready && setup.managed.length > 0, off = setup.ready === false;
  const races = events.filter((e) => e.status !== 'finished' || e.id === event?.id), several = races.length > 1 || canMake;
  return (
    <Screen padded={false} onRefresh={refresh}>
      <Frame>
        <Pad top={18}><Title>Stint plan</Title></Pad>
        <View style={{ maxWidth: wide ? 440 : undefined }}><TeamTabs value="stints" /></View>
        {failed ? <Pad><Empty title="The plan did not load" body={errorText(failed)} action="Try again" onAction={refresh} /></Pad>
          : overview.isPending ? <Loading label="Loading the plan" />
            : !event ? (
              <Pad top={24}>
                {setup.noTeam && !overview.data?.teams.length ? (
                  <View style={{ gap: 22 }}>
                    <View><Num size={30}>Plan a race with your team</Num><Muted style={{ marginTop: 4 }}>The plan belongs to your Apex team, the same one as the pit wall. Join it with its code, or start one and invite your drivers.</Muted></View>
                    <JoinTeam onJoined={setup.refresh} />
                  </View>
                ) : off ? <Empty title="Stint plans are nearly here" body="They are not switched on yet. There is nothing you need to do." />
                  : canMake ? <Empty title="No race planned yet" body="Set the race up, ask your drivers for their hours, then let Apex fill in the stints." action="Plan a race" onAction={() => editRace()} />
                    : setup.ready === null ? <Empty title="No race planned yet" body="We could not check your team just now." action="Try again" onAction={refresh} />
                      : <Empty title="No race planned yet" body="Your team's owner sets the race up here or in Apex on the PC. It shows as soon as it is saved." />}
              </Pad>
            ) : (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: gutter, marginTop: 10, width: wide ? '50%' : undefined }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={several ? `${event.name}. Change race` : event.name} disabled={!several} onPress={() => { tap(); setChoosing(true); }} style={{ flex: 1, minHeight: 48, justifyContent: 'center' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><Strong size={19} numberOfLines={1} style={{ flexShrink: 1 }}>{event.name}</Strong>{several ? <Icon d="m5 9 7 7 7-7" size={16} color={colors.cyan} /> : null}</View>
                    <Muted size={14} numberOfLines={1}>{[`${dayName(Date.parse(event.start_at_utc))} ${at(Date.parse(event.start_at_utc))}`, long(event.length_min), circuitOf(event.track_id)?.name, team?.name].filter(Boolean).join(', ')}</Muted>
                  </Pressable>
                  {manager && setup.ready ? <Pressable accessibilityRole="button" accessibilityLabel="Edit race" onPress={() => { tap(); editRace(event.id); }} style={{ minHeight: 48, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' }}><Medium size={15} color={colors.cyan}>Edit</Medium></Pressable> : null}
                </View>
                {b ? <Plan key={b.event.id} b={b} manager={manager} ready={setup.ready} stale={bundle.isError} /> : <Loading label="Loading the plan" />}
              </>
            )}
      </Frame>
      <Sheet open={choosing} title="Races" onClose={() => setChoosing(false)}>
        {races.map((e) => <RaceRow key={e.id} e={e} on={e.id === event?.id} team={overview.data?.teams.find((t) => t.id === e.team_id)?.name} onPress={() => { pick(e.id); setChoosing(false); }} />)}
        {canMake ? <Button kind="outline" label="Plan another race" style={{ marginTop: 16 }} onPress={() => { setChoosing(false); editRace(); }} /> : null}
      </Sheet>
    </Screen>
  );
}
function RaceRow({ e, on, team, onPress }: { e: PlanEvent; on: boolean; team?: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => { tap(); onPress(); }} style={{ minHeight: 60, justifyContent: 'center', borderBottomWidth: 1, borderColor: colors.line }}>
      <Strong size={17} color={on ? colors.cyan : colors.text}>{e.name}</Strong>
      <Muted size={14}>{[dayName(Date.parse(e.start_at_utc)), team, e.status === 'live' ? 'running' : e.status === 'finished' ? 'finished' : null].filter(Boolean).join(', ')}</Muted>
    </Pressable>
  );
}

type Open = { kind: 'stint'; index: number } | { kind: 'fix'; fix: Fix } | { kind: 'start' | 'fill' | 'handover' } | { kind: 'end' | 'ended'; current: PlanRow; next: Stint | null; logged?: TyreChange | null } | null;

function Plan({ b, manager, ready, stale }: { b: Bundle; manager: boolean; ready: boolean | null; stale: boolean }) {
  const { userId } = useAuth(), now = useNow(15_000), answers = useNextAnswers().data, act = usePlanAction(), wide = useWide();
  const race = computeRace(b, now), clashes = findClashes(b, race);
  const [open, setOpen] = useState<Open>(null);
  const close = () => { setOpen(null); act.reset(); };
  const show = (o: Open) => { act.reset(); setOpen(o); };
  const name = (id: string | null) => nameOf(b, id, userId), me = b.drivers.find((d) => d.user_id === userId);
  const ended = b.event.status === 'finished' || race.over;
  const cur = race.started && !ended && race.current !== null ? race.rows[race.current]! : null;
  const next = cur && race.next !== null && !race.rows[race.next]!.beyondFinish ? race.rows[race.next]! : null;
  const soon = !race.started && !ended && !!race.rows.length && race.start - now < 3_600_000;
  const laps = useLapsNote(b, cur);

  const runs = me ? runsOf(race, me.id) : [], upNext = !ended && runs[0] && (runs[0] === next || (soon && runs[0].index === 0)) ? runs[0] : null;
  const [ticks, setTicks] = useTicks(upNext?.stint.id);
  const relief = upNext && race.rows.find((r) => r.index > upNext.index && r.stint.driver_id !== upNext.stint.driver_id && !r.beyondFinish);
  const missing = uncovered(race), said = b.drivers.filter((d) => hasSaid(b, d.id)).length;
  const endLabel = !next ? 'End the last stint' : !next.stint.driver_id ? 'End this stint' : name(next.stint.driver_id) === 'You' ? 'End stint, you get in' : `End stint, ${name(next.stint.driver_id)} gets in`;
  const intoCar = (s: Stint) => (!s.driver_id ? 'starts the next one' : `puts ${name(s.driver_id) === 'You' ? 'you' : name(s.driver_id)} in the car`);
  const err = <Bad text={act.error ? errorText(act.error) : null} />;
  const putRight = (r: PlanRow) => {
    const n = race.rows[r.index + 1]?.stint ?? null;
    show({ kind: 'ended', logged: r.stint.tyre_change, next: n && { ...n, status: 'planned', actual_start_at: null }, current: { ...r, stint: { ...r.stint, status: 'on_track', actual_end_at: null } } });
  };

  const tell = manager && ready && !ended ? <Tell b={b} missing={b.drivers.length - said} /> : null;
  const top = (
    <View>
      {stale ? <Pad top={8}><Medium size={15} color={colors.amber}>No connection. This plan may be out of date.</Medium></Pad> : null}
      {manager && ready === false ? <Pad top={8}><Muted>You can read and change this plan. Making new ones and sending them is not switched on yet.</Muted></Pad> : null}
      {b.event.notes && !ended ? <Pad top={8}><Body color={colors.text2}>{b.event.notes}</Body></Pad> : null}
      {cur ? <NowIn b={b} race={race} cur={cur} next={next} now={now} me={userId} /> : null}
      {cur ? <Pad top={12}><Button kind={upNext ? 'primary' : 'outline'} label={endLabel} onPress={() => show({ kind: 'end', current: cur, next: next?.stint ?? null })} /></Pad> : null}
      {soon ? <Pad top={14}><Button kind="outline" label="Start the race clock" onPress={() => show({ kind: 'start' })} /></Pad> : null}

      {ended ? <Pad top={14}><Medium color={colors.muted}>This race is over.</Medium></Pad>
        : !me ? (b.drivers.length ? <Pad top={14}><Muted>You are not in this line-up. {manager ? 'Add yourself under Edit.' : 'A team manager can add you.'}</Muted></Pad> : null)
          : !race.started && !hasSaid(b, me.id) ? (
            <Pad top={14}>
              <Strong size={19}>When can you drive?</Strong>
              <Muted style={{ marginTop: 2, marginBottom: 12 }}>Fill in your hours so nobody plans you in at the wrong time.</Muted>
              <Button label="Fill in my hours" onPress={editHours} />
            </Pad>
          ) : runs.length ? <Pad top={16}><Num size={24}>{youDrive(runs.map((r) => r.start), now)}</Num></Pad>
            : race.rows.length ? <Pad top={14}><Medium color={colors.muted}>{cur?.stint.driver_id === me.id ? 'No more stints for you after this one.' : 'No stints for you still to come.'}</Medium></Pad> : null}
      {upNext ? (
        <Pressable accessibilityRole="button" onPress={() => { tap(); show({ kind: 'handover' }); }} style={({ pressed }) => ({ marginHorizontal: gutter, marginTop: 10, minHeight: 54, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: radius.md, backgroundColor: colors.panel, opacity: pressed ? 0.7 : 1 })}>
          <View style={{ flex: 1 }}><Strong size={16}>Before you get in</Strong><Muted size={14} color={ticks.length >= CHECKS ? colors.green : colors.muted}>{ticks.length >= CHECKS ? 'All checked' : `${ticks.length} of ${CHECKS} checked`}</Muted></View>
          <Icon d={icons.chevron} size={16} color={colors.muted} />
        </Pressable>
      ) : null}

      {ended ? null : (
        <Pad top={14}>
          {!race.rows.length ? (
            manager ? (
              <View>
                <Num size={24}>No stints yet</Num>
                <Muted style={{ marginTop: 4, marginBottom: 12 }}>{said} of {b.drivers.length} drivers have given their hours. {said < b.drivers.length ? 'Ask for the rest, or fill the plan in now and change it later.' : 'Ready to fill in.'}</Muted>
                <Button label="Fill it in for me" disabled={!b.drivers.length} onPress={() => show({ kind: 'fill' })} />
              </View>
            ) : <Empty title="No stints yet" body="They show here once a team manager has made the plan." />
          ) : clashes.size ? (
            manager ? <Button kind={cur ? 'outline' : 'primary'} label={clashes.size === 1 ? 'Sort out the clash' : `Sort out ${clashes.size} clashes`} onPress={() => show({ kind: 'fix', fix: fixClashes(b, race) })} />
              : <Medium color={colors.amber}>{clashes.size === 1 ? 'One clash' : `${clashes.size} clashes`} in the plan. A manager can sort {clashes.size === 1 ? 'it' : 'them'} out.</Medium>
          ) : <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Icon d="m5 12 5 5 9-10" size={18} color={colors.green} width={2.5} /><Medium color={colors.green}>The plan works for everyone</Medium></View>}
          {missing && race.rows.length ? (
            <View style={{ marginTop: 12 }}>
              <Medium size={15} color={colors.amber}>The plan stops {long(missing)} before the flag.</Medium>
              {manager ? <Button kind="outline" busy={act.isPending && act.variables?.kind === 'add'} label={addLabel(missing, race)} style={{ marginTop: 8 }} onPress={() => act.mutate({ kind: 'add', bundle: b, count: toAdd(missing, race) })} /> : null}
            </View>
          ) : null}
          {open ? null : err}
          {cur ? null : tell}
        </Pad>
      )}
    </View>
  );
  const foot = (
    <View>
      <Free b={b} now={now} me={userId} />
      <Pad top={14}>
        {ended || !(me || manager) ? null : <Button kind="outline" label={me ? 'Change my hours' : 'Change hours'} onPress={editHours} />}
        {manager && !race.started && !ended && race.rows.length ? <Button kind="outline" label="Fill it in again" style={{ marginTop: 10 }} onPress={() => show({ kind: 'fill' })} /> : null}
        {cur ? tell : null}
      </Pad>
    </View>
  );
  const stints = race.rows.length ? (
    <View style={{ marginTop: 16 }}>
      <View style={{ paddingHorizontal: gutter, paddingBottom: 4 }}>
        <Strong size={16} accessibilityRole="header">Stints</Strong>
        {manager && !ended ? <Muted size={14}>Tap one to change its driver or tyres</Muted> : null}
      </View>
      <StintList b={b} race={race} clashes={clashes} current={cur} ended={ended} me={userId} answers={answers} currentNote={laps ?? (cur ? `In the car for ${duration(Math.max(0, now - cur.start))}` : '')}
        onOpen={manager ? (r) => show({ kind: 'stint', index: r.index }) : undefined} onStop={race.over ? undefined : putRight} />
    </View>
  ) : null;

  return (
    <View>
      {wide ? <Columns left={<>{top}{foot}</>} right={stints} /> : <>{top}{stints}{foot}</>}
      {open?.kind === 'stint' ? <StintSheet b={b} race={race} index={open.index} me={userId} act={act} onClose={close} /> : null}
      {open?.kind === 'fix' ? <FixSheet b={b} race={race} fix={open.fix} me={userId} act={act} onClose={close} /> : null}
      {open?.kind === 'fill' ? <FillSheet b={b} act={act} onClose={close} /> : null}
      {open?.kind === 'handover' && upNext ? <HandoverSheet race={race} first={upNext} ticks={ticks} setTicks={setTicks} onClose={close} relief={relief ? `${name(relief.stint.driver_id)} at about ${at(relief.start)}` : 'Nobody, you take it to the flag'} /> : null}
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
      {open?.kind === 'ended' ? <EndedSheet b={b} current={open.current} next={open.next} logged={open.logged} act={act} onClose={close} /> : null}
    </View>
  );
}
const toAdd = (missing: number, race: Race) => Math.max(1, Math.ceil((missing * 60_000) / race.avgStintMs));
const addLabel = (missing: number, race: Race) => { const n = toAdd(missing, race); return n === 1 ? 'Add a stint' : `Add ${n} stints`; };

/** Who is in, who is next, and how the day is going. */
function NowIn({ b, race, cur, next, now, me }: { b: Bundle; race: Race; cur: PlanRow; next: PlanRow | null; now: number; me: string | null }) {
  const end = next?.start ?? Math.min(cur.end, race.flagAt), left = end - now, tyres = tyresOf(b, race);
  const side = (label: string, who: string, sub: string, color: string) => (
    <View accessible style={{ flex: 1, minWidth: 0 }}><Muted size={14}>{label}</Muted><Num size={30} numberOfLines={1} color={color}>{who}</Num><Muted color={colors.text2}>{sub}</Muted></View>
  );
  return (
    <Pad top={12}>
      <View style={{ flexDirection: 'row', gap: 16, paddingVertical: 14, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.panel, borderWidth: 1, borderColor: colors.line }}>
        {side('In the car', nameOf(b, cur.stint.driver_id, me), left > 60_000 ? `until about ${at(end)}` : 'due in now', colors.cyan)}
        <View style={{ width: 1, backgroundColor: colors.line }} />
        {next ? side('Next', nameOf(b, next.stint.driver_id, me), left > 60_000 ? `in ${duration(left)}` : 'any moment', colors.text) : side('Next', 'The flag', `at ${when(race.flagAt, now)}`, colors.text)}
      </View>
      {race.live ? <Medium size={14} color={colors.green} style={{ marginTop: 8 }}>Live from the car{race.live.lapsLeft !== null ? `: ${Math.floor(race.live.lapsLeft)} laps left in this stint` : ''}</Medium> : null}
      <Muted size={14} style={{ marginTop: race.live ? 2 : 8 }}>{[lateText(lateBy(race)), tyres ? `${tyres.left} tyres left, ${tyres.needed} needed` : null].filter(Boolean).join('. ')}.</Muted>
    </Pad>
  );
}

/** Editing never tells anyone: these two do. */
function Tell({ b, missing }: { b: Bundle; missing: number }) {
  const tell = useTell(b), sent = b.event.sent_at ? new Date(b.event.sent_at) : null, busy = (k: 'send' | 'ask') => tell.isPending && tell.variables === k;
  const said = tell.data && !tell.isPending ? tellText(tell.variables!, tell.data) : null;
  if (!b.stints.length && !missing) return null;
  return (
    <View style={{ marginTop: 12 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {b.stints.length ? <Button kind="outline" label="Send plan to team" busy={busy('send')} disabled={tell.isPending} style={{ flex: 1, paddingHorizontal: 8 }} onPress={() => tell.mutate('send')} /> : null}
        {missing ? <Button kind="outline" label="Ask for hours" busy={busy('ask')} disabled={tell.isPending} style={{ flex: 1, paddingHorizontal: 8 }} onPress={() => tell.mutate('ask')} /> : null}
      </View>
      {said ? <Medium size={15} accessibilityLiveRegion="polite" color={said.good ? colors.green : colors.amber} style={{ marginTop: 8 }}>{said.text}</Medium>
        : tell.error ? <Bad text={errorText(tell.error)} />
          : <Muted size={14} style={{ marginTop: 8 }}>{sent ? `Last sent ${dayLabel(sent).replace(/^To/, 'to')} at ${at(sent.getTime())}` : b.stints.length ? 'Each driver is only told about their own stints.' : `${missing} ${missing === 1 ? 'driver has' : 'drivers have'} not filled in their hours.`}</Muted>}
    </View>
  );
}
