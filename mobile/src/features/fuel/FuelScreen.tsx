import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { BackHeader, Body, Icon, icons, Medium, Muted, Num, Pill, Screen, Segments, Strong, SwitchRow, tap } from '@/components/ui';
import { carName, className, trackName } from '@/features/results/names';
import { Section } from '@/features/stats/StatsScreen';
import { useAuth } from '@/lib/auth';
import { clock, lapTime } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors, gutter } from '@/theme';
import { pickKey, pickLabel, useLive, useOwn, useRecent } from './data';
import { FieldRow, NumberField, TypedNote } from './Fields';
import { DEFAULT_INPUTS, derive, groupStints, isEnergyClass, LIMITS, parseLapTime, parseNumber, raceLength, sanitise, solve, tidy, type Field, type FuelInputs, type Limit, type Own, type Pick, type Result } from './model';
import { PickSheet } from './PickSheet';
import type { StopOption } from './strategy';
import { LMU_CIRCUITS } from './typical';

const CHIPS = [20, 30, 45, 60, 120, 240, 360, 480, 720, 1440]; // the PC's quick picks
const stops = (n: number) => (n === 0 ? 'no stops' : `${n} stop${n === 1 ? '' : 's'}`);
const typed = (key: Limit, whole = false) => (t: string) => { const n = parseNumber(t); return n === null || n < LIMITS[key][0] || n > LIMITS[key][1] ? null : whole ? Math.round(n) : n; };
/** Next multiple of `by` in that direction, so 47 goes to 50 or 45. */
const snap = (by: number) => (n: number, dir: 1 | -1) => (dir > 0 ? Math.floor(n / by + 1e-9) + 1 : Math.ceil(n / by - 1e-9) - 1) * by;
const add = (by: number) => (n: number, dir: 1 | -1) => Number((n + dir * by).toFixed(2));

/** Sticks to the top while the numbers under it are changed. */
function Answer({ r, energy, minutes, mode }: { r: Result; energy: boolean; minutes: number; mode: 'time' | 'laps' }) {
  const wrap = { backgroundColor: colors.bg, paddingHorizontal: gutter, paddingTop: 6, paddingBottom: 14, borderBottomWidth: 1, borderColor: colors.line } as const;
  if (r.kind !== 'plan') {
    const need = r.kind === 'need' ? r.missing : [];
    return (
      <View style={wrap} accessibilityLiveRegion="polite">
        <Num size={24}>{r.kind === 'need' ? `Add ${need.length > 1 ? `${need.slice(0, -1).join(', ')} and ${need[need.length - 1]}` : need[0]}` : 'That cannot be driven'}</Num>
        <Muted>{r.kind === 'need' ? 'Pick a track and class to fill in what Apex knows.' : 'One tank does not cover the first stint. Check the use per lap.'}</Muted>
      </View>
    );
  }
  const { plan, unit } = r, second = plan.stints[1];
  const total = tidy(plan.totalUnits, 1), size = total.length > 5 ? 48 : total.length > 4 ? 54 : 64;
  const most = Math.max(...plan.stints.slice(1).map((s) => s.fill));
  return (
    <View style={wrap} accessible accessibilityLiveRegion="polite"
      accessibilityLabel={`${plan.totalUnits} ${energy ? 'percent energy' : 'litres'} in total, ${plan.raceLaps} laps, ${stops(plan.stops)}. Start on ${plan.startingFill}.`}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
        <Num size={size} maxFontSizeMultiplier={1} numberOfLines={1} adjustsFontSizeToFit style={{ lineHeight: 68, flexShrink: 1 }}>{total}<Num size={30} maxFontSizeMultiplier={1} color={colors.text2}>{unit === '%' ? '%' : ' L'}</Num></Num>
        <View style={{ flex: 1, minWidth: 110, alignItems: 'flex-end', paddingBottom: 6 }}>
          <Num size={26} color={colors.cyan}>{plan.stops === 0 ? 'No stops' : stops(plan.stops)}</Num>
          <Muted>{`${plan.raceLaps} laps${mode === 'time' ? ` in ${raceLength(minutes)}` : ''}`}</Muted>
        </View>
      </View>
      <Body color={colors.text2}>
        {`Start on ${tidy(plan.startingFill, 1)}${unit === '%' ? '%' : ' L'}${second ? `, then add ${plan.stops === 1 ? '' : 'up to '}${tidy(most, 1)}${unit === '%' ? '%' : ' L'}${plan.stops === 1 ? '' : ' a stop'}` : ''}.`}
      </Body>
    </View>
  );
}

function OptionRow({ o, unit, base }: { o: StopOption; unit: '%' | 'L'; base: number }) {
  const fewer = o.savingPct != null, u = unit === '%' ? '%' : ' L';
  const target = `${tidy(o.perLapTarget)}${u} a lap`;
  const worth = o.lapsDelta ? `${Math.abs(o.lapsDelta)} lap${Math.abs(o.lapsDelta) === 1 ? '' : 's'} ${o.lapsDelta > 0 ? 'more' : 'fewer'} in the race` : o.deltaSec ? `About ${Math.abs(o.deltaSec)} s ${o.deltaSec < 0 ? 'quicker' : 'slower'}` : null;
  return (
    <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.line }}>
      <View style={{ width: 62 }}><Num size={34} maxFontSizeMultiplier={1} style={{ lineHeight: 36 }}>{o.stops}</Num><Muted size={14}>{o.stops === 1 ? 'stop' : 'stops'}</Muted></View>
      <View style={{ flex: 1 }}>
        <Strong size={17} color={fewer ? (o.feasible ? colors.green : colors.amber) : colors.text}>{fewer ? `Save ${tidy(base - o.perLapTarget)}${u} a lap` : `Push up to ${target}`}</Strong>
        <Muted size={14}>{[fewer ? `Use ${target}, ${tidy(o.savingPct!, 1)}% less` : null, worth, fewer && !o.feasible ? 'More than most drivers can save' : null].filter(Boolean).map((x) => `${x}.`).join(' ')}</Muted>
      </View>
    </View>
  );
}

export function FuelScreen() {
  const { userId } = useAuth();
  const [saved, save, loaded] = usePref<FuelInputs | null>(`fuel.${userId}`, null);
  const [kept, keep] = usePref<{ key: string; own: Own | null } | null>(`fuel.own.${userId}`, null);
  const s = useMemo(() => sanitise(saved ?? DEFAULT_INPUTS), [saved]);
  const [sheet, setSheet] = useState(false);
  const [pitOpen, setPitOpen] = useState(false);
  const recent = useRecent(), live = useLive().data ?? null, mine = useOwn(s.pick);
  const set = useCallback((o: Partial<FuelInputs>) => save({ ...s, ...o }), [s, save]);

  // My numbers outlive the signal: the last answer for this track and class is kept on the phone.
  const key = s.pick ? pickKey(s.pick) : null;
  const own = mine.data !== undefined ? mine.data : kept && kept.key === key ? kept.own : null;
  useEffect(() => { if (key && mine.data !== undefined && (kept?.key !== key || JSON.stringify(kept.own) !== JSON.stringify(mine.data))) keep({ key, own: mine.data }); }, [key, mine.data, kept, keep]);

  const choose = useCallback((pick: Pick, more: Partial<FuelInputs> = {}) => {
    // Typed numbers belong to the last car: a new one starts from its own.
    save({ ...s, pick, unit: isEnergyClass(pick.sim, pick.cls) ? 'energy' : 'fuel', lapMs: null, perLap: null, tank: null, pit: { ...(s.pit.tyresEveryStints !== undefined ? { tyresEveryStints: s.pit.tyresEveryStints } : {}) }, ...more });
    setSheet(false);
  }, [s, save]);
  // First visit: start on the last thing I drove.
  const first = recent[0];
  useEffect(() => { if (loaded && saved === null && first) choose(first); }, [loaded, saved, first, choose]);

  const d = useMemo(() => derive(s, own), [s, own]);
  const r = useMemo(() => solve(d), [d]);
  const u = d.energy ? '%' : 'L', us = d.energy ? '%' : ' L';
  const cls = s.pick ? className(s.pick.cls, s.pick.sim) : '';
  const could = derive({ ...s, lapMs: null, perLap: null, tank: null }, own);
  const note = (f: Field, auto: Field, clear: Partial<FuelInputs>, what: string) =>
    f.from === 'you' ? (auto.from === 'none' ? 'Yours' : <TypedNote back={auto.from === 'own' ? 'Yours. Use my laps' : 'Yours. Use typical'} onBack={() => set(clear)} />)
    : f.from === 'own' ? `Your median, ${own!.laps} ${own!.race ? 'race' : 'clean'} laps`
    : f.from === 'typical' ? `Typical ${cls} here, ${d.typicalLaps.toLocaleString('en-GB')} laps` : what;
  const liveName = live ? trackName(live.track, live.sim) : '';
  const useLiveNow = () => {
    if (!live) return;
    const known = recent.find((p) => p.sim === live.sim && p.track === liveName && p.cls === live.cls);
    const energy = isEnergyClass(live.sim, live.cls);
    choose(known ?? { sim: live.sim, slug: live.sim === 'lmu' ? LMU_CIRCUITS.find((c) => c.name === liveName)?.slug ?? null : null, trackId: null, track: liveName, cls: live.cls },
      { ...(live.minutes ? { raceMode: 'time', raceMinutes: live.minutes } : {}), ...(energy ? {} : { perLap: live.perLap, tank: live.tank }) });
  };
  const setPit = (k: keyof FuelInputs['pit'], n: number | null) => { const { [k]: _old, ...rest } = s.pit; set({ pit: n === null ? rest : { ...rest, [k]: n } }); };
  const pit = d.pit, src = (k: 'pitLaneLossSec' | 'refuelRatePerSec' | 'tyreChangeSec', borrowed: string) => {
    const p = pit.provenance[k];
    if (p.source === 'you') return <TypedNote back="Yours. Undo" onBack={() => setPit(k, null)} />;
    return p.source === 'measured' ? `Measured, ${p.stops} race stops` : `Assumed: ${borrowed}`;
  };
  const groups = r.kind === 'plan' ? groupStints(r.plan.stints) : [];
  const assumed = (['pitLaneLossSec', 'refuelRatePerSec', 'tyreChangeSec'] as const).some((k) => pit.provenance[k].source === 'estimate');

  return (
    <Screen scroll={false} padded={false}>
      <ScrollView stickyHeaderIndices={[1]} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" automaticallyAdjustKeyboardInsets contentContainerStyle={{ paddingBottom: 40 }}>
        <BackHeader title="Fuel" />
        <View><Answer r={r} energy={d.energy} minutes={s.raceMinutes} mode={s.raceMode} /></View>
        <View style={{ paddingHorizontal: gutter }}>
          {r.kind === 'plan' && r.marginShort > 0 ? <Medium color={colors.amber} style={{ marginTop: 14 }}>{`Your margin does not fit: the last tank is ${tidy(r.marginShort, 1)}${us} short of it. Save a little, or cut the margin.`}</Medium> : null}
          {r.kind === 'plan' && r.litres?.overTank ? <Medium color={colors.amber} style={{ marginTop: 14 }}>{`The first stint needs ${tidy(r.litres.start, 1)} L of fuel as well, more than the tank holds. Plan it in fuel.`}</Medium> : null}
          {live ? (
            <Pressable accessibilityRole="button" onPress={() => { tap(); useLiveNow(); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, borderBottomWidth: 1, borderColor: colors.line }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.green }} />
              <View style={{ flex: 1 }}><Medium>{`Your PC is at ${liveName}, ${className(live.cls, live.sim)}`}</Medium>{live.perLap ? <Muted size={14}>{`Using ${tidy(live.perLap)} L a lap`}</Muted> : null}</View>
              <Strong size={15} color={colors.cyan}>Use it</Strong>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel={s.pick ? `Track and class: ${pickLabel(s.pick)}. Change` : 'Pick a track and class'} onPress={() => { tap(); setSheet(true); }}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.line, opacity: pressed ? 0.7 : 1 })}>
            <View style={{ flex: 1 }}>
              <Num size={28}>{s.pick ? s.pick.track : 'Pick a track'}</Num>
              <Muted>{s.pick ? [cls, own?.car ? carName(own.car) : null].filter(Boolean).join(', ') : 'Fills in lap time and use per lap'}</Muted>
            </View>
            <Icon d={icons.chevron} color={colors.cyan} width={2.5} />
          </Pressable>

          {!s.pick || isEnergyClass(s.pick.sim, s.pick.cls) ? (
            <View style={{ marginTop: 14 }}><Segments items={[{ key: 'energy', label: 'Virtual energy' }, { key: 'fuel', label: 'Fuel' }]} value={s.unit} onChange={(unit) => { const { refuelRatePerSec: _r, ...rest } = s.pit; set({ unit, perLap: null, pit: rest }); }} /></View>
          ) : null}
          <View style={{ marginTop: 10 }}><Segments items={[{ key: 'time', label: 'Timed race' }, { key: 'laps', label: 'Set laps' }]} value={s.raceMode} onChange={(raceMode) => set({ raceMode })} /></View>
          {s.raceMode === 'time' ? (
            <>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -gutter, marginTop: 10 }} contentContainerStyle={{ gap: 6, paddingHorizontal: gutter }}>
                {CHIPS.map((m) => <Pill key={m} label={m < 60 ? `${m} min` : `${m / 60} h`} on={s.raceMinutes === m} onPress={() => set({ raceMinutes: m })} />)}
              </ScrollView>
              <FieldRow label="Race length" note={s.raceMinutes > 60 && !CHIPS.includes(s.raceMinutes) ? raceLength(s.raceMinutes) : undefined}>
                <NumberField name="Race length" unit="min" value={s.raceMinutes} own={s.raceMinutes} format={(n) => String(n)} parse={typed('raceMinutes', true)} step={snap(5)} min={1} max={1440} keyboard="number-pad" onChange={(n) => set({ raceMinutes: n ?? s.raceMinutes })} />
              </FieldRow>
            </>
          ) : (
            <FieldRow label="Race length"><NumberField name="Race length" unit="laps" value={s.raceLaps} own={s.raceLaps} format={(n) => String(n)} parse={typed('raceLaps', true)} step={add(1)} min={1} max={999} keyboard="number-pad" onChange={(n) => set({ raceLaps: n ?? s.raceLaps })} /></FieldRow>
          )}
          <FieldRow label="Lap time" note={note(d.lapMs, could.lapMs, { lapMs: null }, 'Your race pace')}>
            <NumberField name="Lap time" value={d.lapMs.value} own={s.lapMs} format={lapTime} parse={parseLapTime} step={snap(100)} min={LIMITS.lapMs[0]} max={LIMITS.lapMs[1]} keyboard="lap-time" placeholder="m:ss.s" onChange={(n) => set({ lapMs: n })} />
          </FieldRow>
          <FieldRow label={d.energy ? 'Energy per lap' : 'Fuel per lap'} note={note(d.perLap, could.perLap, { perLap: null }, d.energy ? 'From the game’s display' : 'Average over a stint')}>
            <NumberField name={d.energy ? 'Energy per lap' : 'Fuel per lap'} unit={u} value={d.perLap.value} own={s.perLap} format={(n) => tidy(n)} parse={typed('perLap')} step={add(0.05)} min={LIMITS.perLap[0]} max={LIMITS.perLap[1]} onChange={(n) => set({ perLap: n })} />
          </FieldRow>
          {d.energy ? null : (
            <FieldRow label="Tank" note={d.tank.from === 'typical' ? `The usual ${cls} tank` : d.tank.from === 'own' ? 'Your car' : note(d.tank, could.tank, { tank: null }, 'How much it holds')}>
              <NumberField name="Tank" unit="L" value={d.tank.value} own={s.tank} format={(n) => tidy(n, 1)} parse={typed('tank')} step={snap(1)} min={LIMITS.tank[0]} max={LIMITS.tank[1]} onChange={(n) => set({ tank: n })} />
            </FieldRow>
          )}
          <FieldRow label="Margin" note={d.energy && s.safetyLaps === 0 ? <Muted size={14} color={colors.amber}>Running out of energy is a penalty</Muted> : 'Extra laps kept in the tank'}>
            <NumberField name="Margin" unit="laps" value={s.safetyLaps} own={s.safetyLaps} format={(n) => String(n)} parse={typed('safetyLaps', true)} step={add(1)} min={0} max={10} keyboard="number-pad" onChange={(n) => set({ safetyLaps: n ?? s.safetyLaps })} />
          </FieldRow>
          <SwitchRow title="Formation lap" sub="One more lap from the first tank" value={s.formationLap} onChange={(formationLap) => set({ formationLap })} />

          {r.kind === 'plan' ? (
            <>
              <Section title="Stints" sub={r.plan.stops ? `A tank lasts ${r.plan.maxLapsPerStint} laps. About ${clock(r.plan.totalPitTimeSec)} in the pits in all.` : undefined} />
              {r.plan.stops ? <Segments items={[{ key: 'maxFirst', label: 'Fill it up' }, { key: 'even', label: 'Even stints' }]} value={s.stintMode} onChange={(stintMode) => set({ stintMode })} /> : null}
              {groups.map((g) => (
                <View key={g.from} accessible style={{ paddingVertical: 13, borderBottomWidth: 1, borderColor: colors.line }}>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                    <Num size={24} style={{ flex: 1 }}>{g.laps}<Muted>{`  lap${g.laps === 1 ? '' : 's'}${g.to > g.from ? ` each, stints ${g.from} to ${g.to}` : `, stint ${g.from}`}${g.splash ? ', a splash' : ''}`}</Muted></Num>
                    <Num size={24}>{tidy(g.fill, 1)}{us}</Num>
                  </View>
                  {g.stop ? <Muted size={14} style={{ marginTop: 2 }}>{`${g.to > g.from ? 'Each stop' : 'Then a stop of'} about ${Math.round(g.stop.totalSec)} s: ${Math.round(g.stop.pitLaneSec)} lane, ${g.stop.refuelSec} ${d.energy ? 'energy' : 'fuel'}${g.stop.tyreSec ? `, ${Math.round(g.stop.tyreSec)} tyres` : ''}`}</Muted> : null}
                </View>
              ))}
              {r.litres ? <Muted style={{ marginTop: 12 }}>{`Fuel alongside: about ${tidy(r.litres.total, 1)} L in all, ${tidy(r.litres.start, 1)} L of it for the first stint.`}</Muted> : null}

              {r.options.length ? <Section title="Other ways to run it" /> : null}
              {r.options.map((o) => <OptionRow key={o.stops} o={o} unit={r.unit} base={r.plan.consumptionPerLap} />)}
              {r.plan.stops > 0 && !r.options.some((o) => o.savingPct != null) ? <Muted style={{ marginTop: 12 }}>Dropping a stop does not work out with whole laps at this length.</Muted> : null}

              {r.plan.stops > 0 ? (
                <>
                  <Pressable accessibilityRole="button" accessibilityState={{ expanded: pitOpen }} onPress={() => { tap(); setPitOpen(!pitOpen); }} style={{ minHeight: 64, marginTop: 22, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ flex: 1 }}><Num size={22}>Pit stop times</Num><Muted size={14}>{assumed ? 'Some of these are assumed. Check them.' : 'Measured from Apex drivers’ race stops.'}</Muted></View>
                    <Strong size={15} color={colors.cyan}>{pitOpen ? 'Hide' : 'Change'}</Strong>
                  </Pressable>
                  {pitOpen ? (
                    <>
                      <FieldRow label="Pit lane" note={src('pitLaneLossSec', 'the middle of 8 LMU circuits')}><NumberField name="Pit lane" unit="s" value={pit.pitLaneLossSec} own={s.pit.pitLaneLossSec ?? null} format={(n) => tidy(n, 1)} parse={typed('pitLaneLossSec')} step={snap(1)} min={0} max={180} onChange={(n) => setPit('pitLaneLossSec', n)} /></FieldRow>
                      <FieldRow label={d.energy ? 'Energy added' : 'Fuel added'} note={src('refuelRatePerSec', d.energy ? 'same as LMGT3' : 'same as LMP2')}><NumberField name={d.energy ? 'Energy added per second' : 'Fuel added per second'} unit={`${u}/s`} value={pit.refuelRatePerSec} own={s.pit.refuelRatePerSec ?? null} format={(n) => tidy(n)} parse={typed('refuelRatePerSec')} step={add(0.05)} min={0.1} max={20} onChange={(n) => setPit('refuelRatePerSec', n)} /></FieldRow>
                      <FieldRow label="Four tyres" note={src('tyreChangeSec', 'same as LMGT3')}><NumberField name="Four tyres" unit="s" value={pit.tyreChangeSec} own={s.pit.tyreChangeSec ?? null} format={(n) => tidy(n, 1)} parse={typed('tyreChangeSec')} step={snap(1)} min={0} max={180} onChange={(n) => setPit('tyreChangeSec', n)} /></FieldRow>
                      <FieldRow label="Tyres every" note={pit.tyresEveryStints === 0 ? 'Never changed' : pit.tyresEveryStints === 1 ? 'At each stop' : `At every ${pit.tyresEveryStints} stops`}><NumberField name="Tyres every so many stops" unit="stop" value={pit.tyresEveryStints} own={s.pit.tyresEveryStints ?? null} format={(n) => String(n)} parse={typed('tyresEveryStints', true)} step={add(1)} min={0} max={10} keyboard="number-pad" onChange={(n) => setPit('tyresEveryStints', n)} /></FieldRow>
                    </>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </View>
      </ScrollView>
      <PickSheet open={sheet} current={s.pick} recent={recent} onPick={(p) => choose(p)} onClose={() => setSheet(false)} />
    </Screen>
  );
}
