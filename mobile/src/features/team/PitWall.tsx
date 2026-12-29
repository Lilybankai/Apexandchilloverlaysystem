import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Bar, Empty, LiveDot, Loading, Medium, Muted, Num, Screen, Strong, SwitchRow, tap, Title } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useCommands } from '@/lib/companion';
import { ApiError, errorText } from '@/lib/data';
import { ago, clock, dayLabel, known } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { GuestLinkButton } from '../guest/GuestLinkButton';
import { LockScreenButton } from '../lockscreen';
import { useFollow } from '../lockscreen/follow';
import { AskEngineer } from '../engineer/AskEngineer';
import { BoxCall, Messages, type Target } from './BoxCall';
import { RaceSoFar, SetupCard, Timing, TrackMap, Tyres, WeatherCard } from './Details';
import { useLastKnown, useNow, useWall, useWallSource, type Wall } from './live';
import { clockNow, damageOf, firstName, freshness, gapText, gapTo, gapWord, rangeOf, rivals, suggestCall, type GapTrend, type Payload, type Range, type Tone } from './model';
import { Chip, Column, Pad, TeamTabs, Wrap } from './parts';
import { at as clockAt } from './plan-words';
import { computeRace, type Bundle, type Race } from './planner-calc';
import { useBundle, usePlannerEvent } from './planner';
import { JoinTeam, Quiet, SourcePicker } from './Teams';

const KEEP = 'pit-wall';
const TONE: Record<Tone, string> = { good: colors.green, warn: colors.amber, plain: colors.muted };

export function PitWall() {
  const { userId } = useAuth();
  const src = useWallSource();
  const [pinned, setPinned] = useState<string | null>(null);
  const wall = useWall(src.team, src.ready, pinned);
  const now = useNow();
  const focused = useIsFocused();
  const plan = usePlannerEvent();
  const bundle = useBundle(plan.event && plan.event.status !== 'finished' ? plan.event.id : undefined);
  const race = bundle.data ? computeRace(bundle.data, now) : null;
  const active = wall.data?.active ?? null;
  const age = active && wall.data ? active.ageSec + Math.max(0, (now - wall.data.at) / 1000) : 0;
  const last = useLastKnown(wall.id, !active);

  const awake = focused && !!active && age < 30;
  useEffect(() => {
    if (!awake) return;
    void activateKeepAwakeAsync(KEEP).catch(() => {});
    return () => { void deactivateKeepAwake(KEEP).catch(() => {}); };
  }, [awake]);

  const teams = src.teams.data ?? [];
  const picker = <SourcePicker teams={teams} team={src.team} onPick={(id) => { setPinned(null); src.setPick(id); }} drivers={wall.data?.rows.filter((r) => r.driving)} pinned={pinned} onPin={setPinned} />;

  if (active && wall.data) {
    return <Live key={active.user_id} teamId={src.team?.id ?? null} pinned={pinned} wall={wall.data} trend={wall.trend} age={age} now={now} userId={userId} failing={wall.isError} plan={linkPlan(active, bundle.data, race)} picker={picker} />;
  }
  const failed = src.teams.data ? (wall.data ? null : wall.error) : src.teams.error;
  const nextLine = race && !race.started && race.start > now && plan.event ? `${plan.event.name} starts ${dayLabel(new Date(race.start), new Date(now)).replace(/^To/, 'to')} at ${clockAt(race.start)}` : null;
  const retry = () => { void src.teams.refetch(); if (src.ready) void wall.refetch(); };
  return (
    <Screen padded={false} onRefresh={retry}>
      <Column>
        <Pad top={18}><Title>Pit wall</Title></Pad>
        <TeamTabs value="wall" />
        <Pad top={20}>
          {failed ? <Empty title="The pit wall did not load" body={errorText(failed)} action="Try again" onAction={retry} />
            : !src.ready || !wall.data ? <Loading label="Looking for your car" />
              : (
                <View style={{ gap: 24 }}>
                  {!teams.length ? (
                    <View>
                      <Num size={30}>Watch your team from here</Num>
                      <Muted style={{ marginTop: 4 }}>Join your team and its car shows live on this phone while a teammate drives. On your own? Your car shows here too when you are on track.</Muted>
                    </View>
                  ) : <Quiet team={src.team} last={last} next={nextLine} userId={userId} now={now} />}
                  {wall.isError ? <Muted color={colors.amber}>{errorText(wall.error)}</Muted> : null}
                  {src.team ? null : <GuestLinkButton />}
                  {picker}
                  <JoinTeam onJoined={src.setPick} />
                </View>
              )}
        </Pad>
      </Column>
    </Screen>
  );
}

type Linked = { name: string; swap: boolean } | null;
/** Is the planned race the one this car is in? By who is driving, or the car number. */
function linkPlan(a: NonNullable<Wall['active']>, b: Bundle | undefined, race: Race | null): Linked {
  if (!b || !race?.started || race.over || race.current === null) return null;
  const cur = race.rows[race.current]!.stint.driver_id, driver = b.drivers.find((d) => d.id === cur);
  const num = a.payload.car?.carNumber;
  if (driver?.user_id !== a.user_id && !(num && b.event.car_number === num)) return null;
  const next = race.next === null ? null : race.rows[race.next]!;
  return { name: b.event.name, swap: !!next && !next.beyondFinish && !!next.stint.driver_id && next.stint.driver_id !== cur };
}

function Live({ teamId, pinned, wall, trend, age, now, userId, failing, plan, picker }: {
  teamId: string | null; pinned: string | null; wall: Wall; trend: GapTrend; age: number; now: number; userId: string | null; failing: boolean; plan: Linked; picker: ReactNode;
}) {
  const a = wall.active!, p = a.payload, car = p.car, s = p.session;
  const [timing, setTiming] = useState(false);
  const [full, setFull] = useState(false);
  const [repair, setRepair] = useState(true);
  const [changed, setChanged] = useState(false);
  const cmds = useCommands(useIsFocused());
  const follow = useFollow(), onLock = !!follow && follow.team === teamId && follow.driver === (teamId ? pinned : null);
  const off = cmds.error instanceof ApiError && cmds.error.kind === 'not_deployed';
  const target: Target = { userId: a.user_id, name: a.name, me: a.user_id === userId };
  const damage = damageOf(car?.damage);
  const fresh = freshness(age);
  const left = clockNow(s?.timeRemainingSec, age);
  const pos = [car?.classPosition, car?.position].find((n) => known(n) && n > 0);
  const driver = firstName(car?.driverName || a.name);
  const title = plan?.name ?? s?.track ?? 'On track';
  const inPit = !!car?.inPit || (!!car?.pit?.phase && car.pit.phase !== 'none');
  const pitLine = !inPit ? null : car?.pit?.working && known(car.pit.elapsedSec) ? `Stopped for ${Math.round(car.pit.elapsedSec)} seconds` : 'In the pit lane';
  const color = { live: colors.green, late: colors.amber, old: colors.red }[fresh];

  // Once the damage is gone, the next lot starts the question afresh.
  const hurt = !!damage, had = useRef(hurt);
  useEffect(() => { if (had.current && !hurt) { setRepair(true); setChanged(false); } had.current = hurt; }, [hurt]);

  return (
    <Screen padded={false}>
      <Column>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, paddingHorizontal: gutter, paddingTop: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
            <Num size={44} style={{ lineHeight: 46 }}>{pos ? `P${pos}` : '–'}</Num>
            <View style={{ flex: 1 }}>
              <Strong size={17} accessibilityRole="header" numberOfLines={1}>{title}</Strong>
              <Muted numberOfLines={1}>{driver}{car?.carNumber ? ` in #${car.carNumber}` : ''}</Muted>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Num size={20} style={{ lineHeight: 24 }}>{left !== null ? clock(left) : known(s?.lapsRemaining) && s.lapsRemaining >= 0 ? `${s.lapsRemaining} laps` : '–'}</Num>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }} accessible accessibilityLabel={fresh === 'live' ? 'Live' : `Last heard ${ago(age)}`}>
              <LiveDot color={color} />
              <Muted color={color}>{fresh === 'live' ? `Live, ${ago(age)}` : `Old, ${ago(age)}`}</Muted>
            </View>
          </View>
        </View>
        <TeamTabs value="wall" />
        {fresh === 'old' ? <Pad top={10}><Medium size={15} color={colors.red}>{failing ? 'No connection. These numbers are from the last time it worked.' : `Nothing new from ${driver}'s PC. These numbers are old.`}</Medium></Pad> : null}

        <LapsLeft range={rangeOf(p.fuel)} />
        <BoxCall suggestion={suggestCall(p, { repair, swap: !!plan?.swap })} target={target} commands={cmds.data ?? []} off={off} now={now} stale={fresh === 'old'} changed={changed} onSent={() => setChanged(false)} pitLine={pitLine} />
        <Gaps p={p} trend={trend} timing={timing} onPress={() => setTiming(!timing)} />
        <AskEngineer p={p} age={age} trend={trend} target={target} off={off} />
        <Pad bottom={14}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <View style={{ flexGrow: 1, flexBasis: onLock ? '100%' : 150 }}><LockScreenButton teamId={teamId} driverId={teamId ? pinned : null} payload={p} name={a.name} ageSec={age} /></View>
            {target.me ? <View style={{ flexGrow: 1, flexBasis: 150 }}><GuestLinkButton /></View> : null}
          </View>
        </Pad>

        {timing ? (
          <Pad top={10}>
            <View style={{ marginBottom: 8 }}><Wrap><Chip label="Class" on={!full} onPress={() => setFull(false)} /><Chip label="Full field" on={full} onPress={() => setFull(true)} /></Wrap></View>
            <Timing rows={p.standings ?? []} full={full} />
          </Pad>
        ) : (
          <>
            {damage ? (
              <View style={{ paddingHorizontal: gutter }}>
                <SwitchRow title={`${damage.title}${damage.pct !== null ? `, ${damage.pct}%` : ''}`} titleColor={colors.amber} value={repair} onChange={(v) => { setRepair(v); setChanged(true); }}
                  sub={`${repair ? 'Repair at the stop' : 'Leave it'}${damage.repairSec ? (repair ? `, adds ${damage.repairSec} seconds` : `, stop is ${damage.repairSec} seconds shorter`) : ''}. Changes the call, not the car`} />
              </View>
            ) : null}
            <Pad top={12} bottom={18} line><Tyres p={p} /></Pad>
            <Pad top={16} bottom={18} line><Messages target={target} commands={cmds.data ?? []} off={off} now={now} /></Pad>
            <Pad top={16} bottom={18} line><WeatherCard w={p.weather} /></Pad>
            <Pad top={16} bottom={18} line><TrackMap p={p} shape={wall.shape} /></Pad>
            <Pad top={16} bottom={18} line><RaceSoFar p={p} history={wall.history} /></Pad>
            <Pad top={16} bottom={18} line><SetupCard s={car?.setup} source={p.source} /></Pad>
            <Pad top={16}>{picker}</Pad>
          </>
        )}
      </Column>
    </Screen>
  );
}

function LapsLeft({ range: r }: { range: Range | null }) {
  const laps = r?.laps ?? null;
  const c = laps === null ? colors.muted : r!.makesIt ? colors.green : laps < 1.5 || r!.boxNow ? colors.red : laps < 6 ? colors.amber : colors.text;
  const why = laps === null ? 'Learning how much\na lap uses' : r!.makesIt ? 'Enough to reach\nthe flag' : r!.energy ? `${r!.limiting === 'energy' ? 'Energy' : 'Fuel'} runs\nout first` : 'of fuel in\nthe tank';
  const big = laps !== null && laps >= 10 ? 104 : 124;
  const line = (label: string, frac: number | null, right: string, lead: boolean) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} accessible accessibilityLabel={`${label}, ${right}`}>
      <View style={{ width: 62 }}>{lead ? <Strong size={16}>{label}</Strong> : <Muted size={16} color={colors.text2}>{label}</Muted>}</View>
      <View style={{ flex: 1 }}><Bar value={frac ?? 0} color={lead && laps !== null ? c : colors.text} /></View>
      <View style={{ width: 74, alignItems: 'flex-end' }}>{lead ? <Strong size={16}>{right}</Strong> : <Muted size={16} color={colors.text2}>{right}</Muted>}</View>
    </View>
  );
  return (
    <View style={{ paddingHorizontal: gutter, paddingTop: 8, paddingBottom: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16 }} accessible accessibilityLabel={laps === null ? 'Laps left unknown' : `${laps.toFixed(1)} laps left. ${why.replace('\n', ' ')}`}>
        <Num size={big} color={c} maxFontSizeMultiplier={1} numberOfLines={1} style={{ lineHeight: big }}>{laps === null ? '–' : laps.toFixed(1)}</Num>
        <View style={{ paddingBottom: 10, flex: 1 }}>
          <Num size={26}>laps left</Num>
          <Muted size={16} color={colors.text2} style={{ marginTop: 4 }}>{why}</Muted>
        </View>
      </View>
      <View style={{ gap: 8, marginTop: 10 }}>
        {r?.energy ? line('Energy', r.energy.pct / 100, `${Math.round(r.energy.pct)}%`, r.limiting !== 'fuel') : null}
        {r?.fuel ? line('Fuel', r.fuel.frac, r.fuel.laps !== null ? `${r.fuel.laps.toFixed(1)} laps` : `${r.fuel.litres!.toFixed(0)} L`, r.limiting === 'fuel' || !r.energy) : null}
      </View>
    </View>
  );
}

function Gaps({ p, trend, timing, onPress }: { p: Payload; trend: GapTrend; timing: boolean; onPress: () => void }) {
  const { me, ahead, behind } = rivals(p.standings);
  const size = useWindowDimensions().width < 360 ? 32 : 40;
  const side = (label: string, which: 'ahead' | 'behind', r: typeof ahead) => {
    if (!me || !r) return <View style={{ flex: 1 }}><Muted>{label}</Muted><Num size={size} color={colors.faint}>–</Num></View>;
    const g = gapTo(r, me), w = gapWord(which, r, g.sec, trend.trend(r.slotId));
    return (
      <View style={{ flex: 1 }}>
        <Muted numberOfLines={1}>{label}, #{r.carNumber || '–'}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 6 }}>
          <Num size={size} color={w.tone === 'plain' ? colors.text : TONE[w.tone]}>{gapText(g)}</Num>
          {w.word ? <Muted color={TONE[w.tone]}>{w.word}</Muted> : null}
        </View>
      </View>
    );
  };
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: timing }} accessibilityLabel={timing ? 'Show the car' : 'Timing'} onPress={() => { tap(); onPress(); }}
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: gutter, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line }}>
      {side('Ahead', 'ahead', ahead)}
      {side('Behind', 'behind', behind)}
      <Strong size={15} color={colors.cyan} style={{ alignSelf: 'center' }}>{timing ? 'Car' : 'Timing'}</Strong>
    </Pressable>
  );
}
