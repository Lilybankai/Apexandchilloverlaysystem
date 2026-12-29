/** What slides up over the plan: a stint, fixing clashes, filling the plan in, a stop. */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button, Icon, icons, Medium, Muted, Num, Strong, tap } from '@/components/ui';
import { errorText } from '@/lib/data';
import { duration } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors, radius } from '@/theme';
import { Bad, Chip, H2, Sheet, Wrap } from './parts';
import { at, clashText, nameOf, stintNote, STRATEGY } from './plan-words';
import {
  availabilityOf, clashIf, generateDraft, hourAt, setTyres, strategyBlocks, usualStrategy,
  type Bundle, type Fix, type PlanRow, type Race, type Stint, type Strategy, type TyreChange,
} from './planner-calc';
import type { usePlanAction } from './planner';

export type Act = ReturnType<typeof usePlanAction>;
export function StintSheet({ b, race, index, me, act, onClose }: { b: Bundle; race: Race; index: number; me: string | null; act: Act; onClose: () => void }) {
  const r = race.rows[index], before = race.rows[index - 1];
  if (!r) return null;
  const fresh = !before || before.pitCall === 'fuel_tyres', last = index === race.rows.length - 1;
  const tyres = (on: boolean) => { const rows = setTyres(b, index, on); if (rows.length) act.mutate({ kind: 'sets', bundle: b, rows }); };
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
      {before ? (
        <View style={{ marginTop: 18 }}>
          <H2>Tyres for this stint</H2>
          <Wrap><Chip wide label="Four new" on={fresh} onPress={() => tyres(true)} /><Chip wide label="Keep the ones on" on={!fresh} onPress={() => tyres(false)} /></Wrap>
        </View>
      ) : null}
      <Bad text={act.error ? errorText(act.error) : null} />
      {last && before ? <Button kind="outline" label="Take this stint out" disabled={act.isPending} style={{ marginTop: 16 }} onPress={() => act.mutate({ kind: 'remove', stint: r.stint }, { onSuccess: onClose })} /> : null}
      <Muted size={14} style={{ marginTop: 12 }}>Saved for the whole team straight away. Nobody is told until you send the plan.</Muted>
    </Sheet>
  );
}

export function FixSheet({ b, race, fix, me, act, onClose }: { b: Bundle; race: Race; fix: Fix; me: string | null; act: Act; onClose: () => void }) {
  const some = fix.changes.length > 0;
  return (
    <Sheet open title={!some ? 'No swap clears this' : fix.left ? 'This clears some of it' : 'This clears the clashes'} onClose={onClose}
      sub={some ? 'Nothing is saved until you say so.' : 'Nobody in the line-up is free for those stints. Ask for more hours, or add a driver to the race.'}>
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

const TYRES: [TyreChange, string][] = [['none', 'No change'], ['new4', 'All four'], ['fronts', 'Fronts'], ['rears', 'Rears'], ['left', 'Left side'], ['right', 'Right side']];
export function EndedSheet({ b, current, next, logged, act, onClose }: { b: Bundle; current: PlanRow; next: Stint | null; /** The stop was made earlier, not just now. */ logged?: TyreChange | null; act: Act; onClose: () => void }) {
  const planned: TyreChange = current.pitCall === 'fuel_tyres' ? 'new4' : 'none';
  const [t, setT] = useState<TyreChange>(logged ?? planned);
  return (
    <Sheet open title={logged === undefined ? 'Stint logged' : `Stop at ${at(current.end)}`} sub="Which tyres went on at this stop?" onClose={onClose}>
      <Wrap>{TYRES.map(([k, label]) => <Chip key={k} wide label={k === planned ? `${label}, planned` : label} on={t === k} onPress={() => setT(k)} />)}</Wrap>
      <Bad text={act.error ? errorText(act.error) : null} />
      <Button label="Save tyres" busy={act.isPending} style={{ marginTop: 16 }} onPress={() => act.mutate({ kind: 'tyres', stint: current.stint, change: t }, { onSuccess: onClose })} />
      <Button kind="outline" label="Undo, the stint is still running" disabled={act.isPending} style={{ marginTop: 10 }} onPress={() => act.mutate({ kind: 'undo_end', bundle: b, current: current.stint, next }, { onSuccess: onClose })} />
    </Sheet>
  );
}

export function FillSheet({ b, act, onClose }: { b: Bundle; act: Act; onClose: () => void }) {
  const e = b.event, usual = usualStrategy(e), [strategy, setStrategy] = useState<Strategy>((e.strategy as Strategy | null | undefined) ?? usual);
  const rows = generateDraft(b, strategy), sets = strategyBlocks(strategy, rows.length).length, have = Math.floor((e.tyre_allocation ?? 0) / 4), run = Math.max(...strategyBlocks(strategy, rows.length)) * e.planned_stint_min;
  const silent = b.drivers.filter((d) => !b.availability.some((a) => a.driver_id === d.id)).map((d) => d.display_name);
  return (
    <Sheet open title="Fill it in for me" sub={`${rows.length} stints of ${e.planned_stint_min} min, shared out by the hours people gave.`} onClose={onClose}>
      <H2>New tyres, and a new driver</H2>
      <Wrap>{(Object.keys(STRATEGY) as Strategy[]).filter((k) => k !== 'triples_doubles_ends' || e.strategy === k).map((k) => <Chip key={k} wide label={STRATEGY[k]} on={k === strategy} onPress={() => setStrategy(k)} />)}</Wrap>
      <Muted style={{ marginTop: 10 }}>{sets} {sets === 1 ? 'set' : 'sets'} of tyres, up to {duration(run * 60_000)} in the car at a time.</Muted>
      {have && sets > have ? <Medium size={15} color={colors.amber} style={{ marginTop: 6 }}>You may only use {have} sets. Change tyres less often.</Medium> : null}
      {run > e.max_continuous_min ? <Medium size={15} color={colors.amber} style={{ marginTop: 6 }}>That is longer than the {duration(e.max_continuous_min * 60_000).replace(' 0 min', '')} a driver may do.</Medium> : null}
      {silent.length ? <Muted style={{ marginTop: 6 }}>{silent.length === 1 ? `${silent[0]} has` : `${silent.length} drivers have`} not said when they are free, so check their stints.</Muted> : null}
      <Bad text={act.error ? errorText(act.error) : null} />
      <Button label={b.stints.length ? 'Replace the plan' : 'Fill it in'} busy={act.isPending} style={{ marginTop: 18 }} onPress={() => act.mutate({ kind: 'plan', bundle: b, rows, strategy }, { onSuccess: onClose })} />
      <Button kind="outline" label="Not now" style={{ marginTop: 10 }} onPress={onClose} />
    </Sheet>
  );
}

/** The four things to agree before getting in. Ticks stay on this phone. */
export const useTicks = (stint: string | undefined) => usePref<string[]>(`handover.${stint ?? 'none'}`, []);
export const CHECKS = 4;
export function HandoverSheet({ race, first, relief, ticks, setTicks, onClose }: { race: Race; first: PlanRow; relief: string; ticks: string[]; setTicks: (t: string[]) => void; onClose: () => void }) {
  const items = [
    ['tyres', 'Tyres and fuel agreed', `In the plan: ${stintNote(race, first).toLowerCase()}`], ['settings', 'Brake bias and settings agreed', 'Ask what has changed since your last stint'],
    ['audio', 'Audio and wheel checked', 'Voice on, wheel on, right profile'], ['relief', 'I know who relieves me', relief],
  ] as const;
  return (
    <Sheet open title="Before you get in" sub={`Your stint starts at about ${at(first.start)}.`} onClose={onClose}>
      {items.map(([key, title, sub]) => {
        const on = ticks.includes(key);
        return (
          <Pressable key={key} accessibilityRole="checkbox" accessibilityLabel={title} accessibilityState={{ checked: on }} aria-checked={on} onPress={() => { tap(); setTicks(on ? ticks.filter((t) => t !== key) : [...ticks, key]); }}
            style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14, borderBottomWidth: 1, borderColor: colors.line }}>
            <View style={{ width: 28, height: 28, borderRadius: radius.sm, borderWidth: 2, borderColor: on ? colors.green : colors.lineStrong, alignItems: 'center', justifyContent: 'center' }}>{on ? <Icon d="m5 12 5 5 9-10" size={18} color={colors.green} width={3} /> : null}</View>
            <View style={{ flex: 1 }}><Strong size={17}>{title}</Strong><Muted size={14}>{sub}</Muted></View>
          </Pressable>
        );
      })}
      <Button label="Done" style={{ marginTop: 18 }} onPress={onClose} />
    </Sheet>
  );
}
