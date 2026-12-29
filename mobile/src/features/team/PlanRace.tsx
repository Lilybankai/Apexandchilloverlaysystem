/** Set up a race, or change one. Managers only; the server decides that, not this screen. */
import { useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button, Empty, Icon, icons, Loading, Medium, Muted, Screen, Strong, tap } from '@/components/ui';
import { useOwn, useRecent } from '@/features/fuel/data';
import { FieldRow, NumberField, TypedNote } from '@/features/fuel/Fields';
import { DEFAULT_INPUTS, derive, isEnergyClass, parseLapTime, parseNumber, tidy, type From, type Pick } from '@/features/fuel/model';
import { PickSheet } from '@/features/fuel/PickSheet';
import { className } from '@/features/results/names';
import { useAuth } from '@/lib/auth';
import { uuid } from '@/lib/companion';
import { errorText } from '@/lib/data';
import { hhmm, lapTime } from '@/lib/format';
import { colors, radius } from '@/theme';
import { Bad, Chip, Field, H2, Pad, Sheet, Wrap } from './parts';
import { circuitOf, dayName, long, parseClock, STRATEGY } from './plan-words';
import { DaySheet } from './PlanDate';
import { Columns, Frame, PlanHead, toPlan } from './PlanParts';
import { stintLength, usualStrategy, type Basis, type Bundle, type PlanDriver, type Strategy } from './planner-calc';
import { useBundle, useDeleteRace, usePlannerEvent, usePlannerSetup, useSaveRace } from './planner';

type Team = ReturnType<typeof usePlannerSetup>['managed'][number];
const HOURS = [4, 6, 8, 12, 24];
const between = (min: number, max: number, whole = false) => (t: string) => { const n = parseNumber(t); return n === null || n < min || n > max ? null : whole ? Math.round(n) : n; };
const add = (by: number) => (n: number, dir: 1 | -1) => Number((n + dir * by).toFixed(2));

export function PlanRace() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const setup = usePlannerSetup(), bundle = useBundle(id || undefined), old = id ? bundle.data : null;
  const teams = old ? setup.managed.filter((t) => t.id === old.event.team_id) : setup.managed;
  const waiting = setup.ready === null || (!!id && !old && !bundle.error);
  return (
    <Screen padded={false} scroll={false}>
      <ScrollView keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingBottom: 40 }}>
        <Frame>
          <PlanHead title={id ? 'Edit race' : 'New race'} />
          {teams.length ? <Form key={old?.event.id ?? 'new'} old={old ?? null} teams={teams} />
            : bundle.error ? <Pad><Empty title="The race did not load" body={errorText(bundle.error)} action="Try again" onAction={() => void bundle.refetch()} /></Pad>
              : waiting ? <Loading label="Loading your team" />
                : <Pad><Empty title={setup.ready ? 'Only a team manager can do this' : 'Not switched on yet'} body={setup.ready ? 'Ask whoever runs your Apex team to set the race up.' : 'Making plans in the app starts soon. There is nothing you need to do.'} action="Back to the plan" onAction={toPlan} /></Pad>}
        </Frame>
      </ScrollView>
    </Screen>
  );
}

const membersOf = (t: Team): PlanDriver[] => t.members.map((m, sort) => ({ id: uuid(), user_id: m.user_id, display_name: m.name || 'Driver', sort }));
function saturday() { const d = new Date(); d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7)); d.setHours(18, 0, 0, 0); return d; }

function Form({ old, teams }: { old: Bundle | null; teams: Team[] }) {
  const { userId } = useAuth(), e = old?.event, { pick: show } = usePlannerEvent();
  const [id] = useState(() => e?.id ?? uuid()), [team, setTeam] = useState(teams[0]!);
  const [name, setName] = useState(e?.name ?? '');
  const [car, setCar] = useState<Pick | null>(() => { const c = circuitOf(e?.track_id); return c && { sim: 'lmu', slug: c.slug, trackId: null, track: c.name, cls: e?.class || 'GT3' }; });
  const [start, setStart] = useState(() => (e ? new Date(e.start_at_utc) : saturday())), [clock, setClock] = useState(() => hhmm(start));
  const [hours, setHours] = useState((e?.length_min ?? 360) / 60);
  const [drivers, setDrivers] = useState<PlanDriver[]>(() => (old ? [...old.drivers].sort((x, y) => x.sort - y.sort) : membersOf(team)));
  // Everyone who can be picked keeps one id, so taking a driver off and putting them back is no change.
  const [known, setKnown] = useState(() => [...drivers, ...membersOf(team).filter((m) => !drivers.some((d) => d.user_id === m.user_id))]);
  const [guest, setGuest] = useState('');
  const [typed, setTyped] = useState({ tank: e?.basis?.tank ?? null, perLap: e?.basis?.perLap ?? null, lapSec: e?.basis?.lapSec ?? null, pitSec: e?.basis?.pitSec ?? null });
  const [stint, setStint] = useState<number | null>(() => (e && (!e.basis || stintLength(e.basis)?.min !== e.planned_stint_min) ? e.planned_stint_min : null));
  const [number, setNumber] = useState(e?.car_number ?? ''), [tyres, setTyres] = useState(e?.tyre_allocation ?? 0), [strategy, setStrategy] = useState<Strategy | null>((e?.strategy as Strategy | null | undefined) ?? null);
  const [need, setNeed] = useState(e?.min_drivers_per_hour ?? 2), [most, setMost] = useState((e?.max_continuous_min ?? 180) / 60), [notes, setNotes] = useState(e?.notes ?? '');
  const [open, setOpen] = useState<'track' | 'day' | 'delete' | null>(null), [numbers, setNumbers] = useState(false), [more, setMore] = useState(false), [problem, setProblem] = useState('');
  const recent = useRecent(), own = useOwn(car), save = useSaveRace(), remove = useDeleteRace();

  const energy = !!car && isEnergyClass(car.sim, car.cls), unit = energy ? '%' : 'L';
  const d = derive({ ...DEFAULT_INPUTS, pick: car, unit: energy ? 'energy' : 'fuel', tank: typed.tank, perLap: typed.perLap, lapMs: typed.lapSec && typed.lapSec * 1000 }, own.data ?? null);
  const basis: Basis = {
    tank: d.tank.value, perLap: d.perLap.value, lapSec: d.lapMs.value && d.lapMs.value / 1000, tyreSec: Math.round(d.pit.tyreChangeSec),
    pitSec: typed.pitSec ?? Math.round(d.pit.pitLaneLossSec + d.pit.refuelFixedSec + (d.tank.value ?? 0) / d.pit.refuelRatePerSec),
  };
  const worked = stintLength(basis), length = stint ?? worked?.min ?? null, minutes = Math.round(hours * 60);
  const type = (p: Partial<typeof typed>) => { setTyped({ ...typed, ...p }); setStint(null); };
  const from = (f: From) => (f === 'own' ? 'From your own laps' : f === 'typical' ? 'The usual for this track and class' : f === 'none' ? 'Type yours' : null);
  const source = (key: keyof typeof typed, f: From) => (typed[key] === null ? from(f) ?? '' : <TypedNote back="Yours. Use the usual one" onBack={() => type({ [key]: null })} />);

  const suggested = car ? `${car.track} ${long(minutes)}` : '';
  const submit = () => {
    const at = parseClock(clock);
    const wrong = !name.trim() && !suggested ? 'Give the race a name.' : at === null ? 'Type the start time like 20:00.' : !drivers.length ? 'Pick at least one driver.'
      : !length ? 'Pick a track, or type how long a stint is.' : null;
    setProblem(wrong ?? '');
    if (wrong || at === null || !length) return;
    const when = new Date(start); when.setHours(0, at, 0, 0);
    save.mutate({
      old, drivers: drivers.map((x, sort) => ({ ...x, sort })),
      event: {
        id, team_id: e?.team_id ?? team.id, name: (name.trim() || suggested).slice(0, 80), track_id: car ? car.slug ?? car.track : e?.track_id ?? null, class: car?.cls ?? e?.class ?? null, car_number: number.trim() || null,
        start_at_utc: when.toISOString(), length_min: minutes, planned_stint_min: length, tyre_allocation: tyres, min_drivers_per_hour: need, max_continuous_min: Math.round(most * 60),
        strategy: strategy ?? usualStrategy({ planned_stint_min: length, max_continuous_min: most * 60 }), basis: worked ? basis : null, notes: notes.trim() || null,
      },
    }, { onSuccess: () => { show(id); toPlan(); } });
  };
  const flip = (x: PlanDriver) => setDrivers(drivers.some((y) => y.id === x.id) ? drivers.filter((y) => y.id !== x.id) : [...drivers, x]);
  const addGuest = () => { const g: PlanDriver = { id: uuid(), user_id: null, display_name: guest.trim().slice(0, 60), sort: known.length }; setKnown([...known, g]); setDrivers([...drivers, g]); setGuest(''); };

  const left = (
    <>
      {teams.length > 1 ? <Block title="Team"><Wrap>{teams.map((t) => <Chip key={t.id} label={t.name} on={t.id === team.id} onPress={() => { const m = membersOf(t); setTeam(t); setDrivers(m); setKnown(m); }} />)}</Wrap></Block> : null}
      <Block title="Track and class">
        <Row label={car ? `${car.track}, ${className(car.cls, car.sim)}` : 'Choose a track'} faint={!car} onPress={() => setOpen('track')} />
      </Block>
      <Block title="Name"><Field value={name} onChangeText={setName} placeholder={suggested || 'Spa 6 Hours'} maxLength={80} accessibilityLabel="Race name" /></Block>
      <Block title="Start, in your own time">
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Row label={dayName(start.getTime(), false)} onPress={() => setOpen('day')} /></View>
          <Field style={{ width: 104, textAlign: 'center' }} value={clock} onChangeText={setClock} onBlur={() => { const t = parseClock(clock); if (t !== null) setClock(hhmm(new Date(2000, 0, 1, 0, t))); }} keyboardType="numbers-and-punctuation" maxLength={5} placeholder="20:00" accessibilityLabel="Start time" selectTextOnFocus />
        </View>
      </Block>
      <Block title="Race length">
        <Wrap>{HOURS.map((h) => <Chip key={h} wide label={`${h} h`} on={hours === h} onPress={() => setHours(h)} />)}</Wrap>
        <FieldRow label="Another length" last><NumberField name="Race length" unit="h" value={hours} own={hours} format={(n) => tidy(n)} parse={between(0.5, 48)} step={add(0.5)} min={0.5} max={48} onChange={(n) => { if (n) setHours(n); }} /></FieldRow>
      </Block>
    </>
  );
  const right = (
    <>
      <Block title="Drivers">
        <Wrap>{known.map((x) => <Chip key={x.id} multi label={x.user_id === userId ? 'You' : x.display_name} on={drivers.some((y) => y.id === x.id)} onPress={() => flip(x)} />)}</Wrap>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <Field style={{ flex: 1, minWidth: 0 }} value={guest} onChangeText={setGuest} placeholder="Add someone without Apex" maxLength={60} accessibilityLabel="Driver without Apex" />
          <Button kind="outline" label="Add" disabled={!guest.trim()} onPress={addGuest} />
        </View>
      </Block>
      <Block title="Stint length">
        <FieldRow last label={worked && stint === null ? `${worked.laps} laps and a stop` : stint !== null ? 'Typed by you' : 'Not known yet'}
          note={stint !== null && worked ? <TypedNote back={`Use the worked out ${worked.min} min`} onBack={() => setStint(null)} /> : worked ? `${Math.max(1, Math.ceil(minutes / worked.min))} stints to the flag` : 'Pick a track, or type it'}>
          <NumberField name="Stint length" unit="min" keyboard="number-pad" value={length} own={stint} format={(n) => tidy(n, 0)} parse={between(5, 600, true)} step={add(1)} min={5} max={600} onChange={setStint} />
        </FieldRow>
        <More label="Change what it is worked out from" open={numbers} onPress={() => setNumbers(!numbers)} />
        {numbers ? (
          <View>
            <FieldRow label="Lap time" note={source('lapSec', d.lapMs.from)}><NumberField name="Lap time" keyboard="lap-time" value={d.lapMs.value} own={typed.lapSec && typed.lapSec * 1000} format={(n) => lapTime(n).slice(0, -2)} parse={parseLapTime} step={add(500)} min={20_000} max={1_200_000} onChange={(n) => type({ lapSec: n && n / 1000 })} /></FieldRow>
            <FieldRow label={energy ? 'Energy per lap' : 'Fuel per lap'} note={source('perLap', d.perLap.from)}><NumberField name={energy ? 'Energy per lap' : 'Fuel per lap'} unit={unit} value={d.perLap.value} own={typed.perLap} format={(n) => tidy(n)} parse={between(0.05, 99)} step={add(0.1)} min={0.05} max={99} onChange={(perLap) => type({ perLap })} /></FieldRow>
            {energy ? null : <FieldRow label="Tank" note={source('tank', d.tank.from)}><NumberField name="Tank" unit="L" value={d.tank.value} own={typed.tank} format={(n) => tidy(n, 1)} parse={between(5, 250)} step={add(1)} min={5} max={250} onChange={(tank) => type({ tank })} /></FieldRow>}
            <FieldRow last label="Time lost at a stop" note={typed.pitSec === null ? 'Pit lane and a full tank' : source('pitSec', 'you')}><NumberField name="Time lost at a stop" unit="sec" keyboard="number-pad" value={basis.pitSec} own={typed.pitSec} format={(n) => tidy(n, 0)} parse={between(0, 600, true)} step={add(1)} min={0} max={600} onChange={(pitSec) => type({ pitSec })} /></FieldRow>
          </View>
        ) : null}
      </Block>
      <Block title="">
        <More label="More" sub="Tyres, car number, driving limits, notes" open={more} onPress={() => setMore(!more)} />
        {more ? (
          <View>
            <FieldRow label="Tyres you may use" note={tyres ? `${Math.floor(tyres / 4)} sets` : 'No limit'}><NumberField name="Tyres you may use" value={tyres} own={tyres} keyboard="number-pad" format={(n) => tidy(n, 0)} parse={between(0, 400, true)} step={add(4)} min={0} max={400} onChange={(n) => setTyres(n ?? 0)} /></FieldRow>
            <View style={{ paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line }}>
              <Medium style={{ marginBottom: 8 }}>New tyres</Medium>
              <Wrap>{(Object.keys(STRATEGY) as Strategy[]).filter((k) => k !== 'triples_doubles_ends' || strategy === k).map((k) => <Chip key={k} label={STRATEGY[k]} on={(strategy ?? (length ? usualStrategy({ planned_stint_min: length, max_continuous_min: most * 60 }) : null)) === k} onPress={() => setStrategy(k)} />)}</Wrap>
            </View>
            <FieldRow label="Car number"><Field style={{ width: 104, textAlign: 'center' }} value={number} onChangeText={setNumber} maxLength={10} accessibilityLabel="Car number" /></FieldRow>
            <FieldRow label="Longest time in the car"><NumberField name="Longest time in the car" unit="h" value={most} own={most} format={(n) => tidy(n)} parse={between(0.5, 24)} step={add(0.5)} min={0.5} max={24} onChange={(n) => { if (n) setMost(n); }} /></FieldRow>
            <FieldRow label="Drivers free each hour" note="Fewer than this is a warning"><NumberField name="Drivers free each hour" value={need} own={need} keyboard="number-pad" format={(n) => tidy(n, 0)} parse={between(0, 10, true)} step={add(1)} min={0} max={10} onChange={(n) => setNeed(n ?? 0)} /></FieldRow>
            <Medium style={{ marginTop: 12, marginBottom: 8 }}>Notes for the team</Medium>
            <Field multiline value={notes} onChangeText={setNotes} maxLength={1000} placeholder="Server, password, when to meet" accessibilityLabel="Notes for the team" style={{ minHeight: 96, paddingVertical: 12, textAlignVertical: 'top' }} />
            {old ? <Button kind="danger" label="Delete this race" style={{ marginTop: 20 }} onPress={() => setOpen('delete')} /> : null}
          </View>
        ) : null}
      </Block>
    </>
  );
  return (
    <View>
      <Columns left={left} right={right} />
      <Pad top={22}>
        <Button label={old ? 'Save changes' : 'Create race'} busy={save.isPending} onPress={submit} style={{ minHeight: 52, width: '100%', maxWidth: 440, alignSelf: 'center' }} />
        <Bad text={problem || (save.error ? errorText(save.error) : null)} />
        {old && old.stints.some((s) => s.status !== 'planned') ? <Muted size={14} style={{ marginTop: 10 }}>This race has started, so its stints stay as they are.</Muted> : null}
      </Pad>
      <PickSheet open={open === 'track'} current={car} recent={recent} onClose={() => setOpen(null)} onPick={(p) => { setCar(p); setTyped({ tank: null, perLap: null, lapSec: null, pitSec: null }); setOpen(null); }} />
      {open === 'day' ? <DaySheet value={start} onPick={setStart} onClose={() => setOpen(null)} /> : null}
      <Sheet open={open === 'delete'} title="Delete this race?" sub="The plan and everyone's hours go with it, for the whole team. It cannot be undone." onClose={() => setOpen(null)}>
        <Bad text={remove.error ? errorText(remove.error) : null} />
        <Button kind="danger" label="Delete it" busy={remove.isPending} style={{ marginTop: 8 }} onPress={() => remove.mutate(id, { onSuccess: toPlan })} />
        <Button kind="outline" label="Keep it" style={{ marginTop: 10 }} onPress={() => setOpen(null)} />
      </Sheet>
    </View>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => <Pad top={title ? 18 : 6}>{title ? <H2>{title}</H2> : null}{children}</Pad>;
function Row({ label, faint, onPress }: { label: string; faint?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { tap(); onPress(); }}
      style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.bg, opacity: pressed ? 0.7 : 1 })}>
      <Medium numberOfLines={1} color={faint ? colors.faint : colors.text} style={{ flex: 1 }}>{label}</Medium>
      <Icon d={icons.chevron} size={16} color={colors.muted} />
    </Pressable>
  );
}
function More({ label, sub, open, onPress }: { label: string; sub?: string; open: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => { tap(); onPress(); }} style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}><Strong size={16} color={colors.cyan}>{label}</Strong>{sub && !open ? <Muted size={14}>{sub}</Muted> : null}</View>
      <Icon d={open ? 'm5 15 7-7 7 7' : 'm5 9 7 7 7-7'} size={18} color={colors.cyan} />
    </Pressable>
  );
}
