import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Button, Empty, Icon, LinkRow, Loading, Muted, Num, Pill, Strong, tap } from '@/components/ui';
import { ReportSheet } from '@/features/safety/ReportSheet';
import { gap } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors } from '@/theme';
import { useClassLaps, useFeed, useMyLaps } from './data';
import { classLabel, conditionLabel, CONDITIONS, mend, shortTrack, SIMS } from './names';
import { CompeteScreen, Failed, Label, Opener, PickRow, Sheet, StaleNote, useSearch } from './parts';
import { localKey } from './reminders';
import { simgrid } from './races';
import { bar, headToHead, myClasses, rank, secondsApart, type ClassPick, type Rival } from './rivals';

type Pin = { id: string; name: string };
const LATEST = 5;
const versus = (ms: number) => (Math.abs(ms) < 5 ? 'level with you' : `${secondsApart(ms)} s ${ms > 0 ? 'quicker' : 'slower'}`);

export function RivalsScreen() {
  const mine = useMyLaps();
  const [saved, save] = usePref<ClassPick | null>(localKey('rivalClass'), null);
  const [pins, setPins] = usePref<Pin[]>(localKey('rivalPins'), []);
  const [who, setWho] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [sheet, setSheet] = useState<'class' | 'driver' | null>(null);
  const search = useSearch('Search drivers');

  const laps = mine.data ?? [];
  const held = saved && laps.some((l) => l.sim === saved.sim && l.car_class === saved.cls && l.condition === saved.condition) ? saved : null;
  // With only wet laps there is no dry class to open on, so take whichever surface has something.
  const pick: ClassPick | null = held ?? CONDITIONS.map((c) => myClasses(laps, c)[0]).find(Boolean) ?? null;
  const my = useMemo(() => laps.filter((l) => pick && l.sim === pick.sim && l.car_class === pick.cls && l.condition === pick.condition).map((l) => ({ ...l, driver_id: 'me' })), [mine.data, pick?.sim, pick?.cls, pick?.condition]);
  const q = useClassLaps(pick, useMemo(() => my.map((l) => l.track_id), [my]));
  const table = useMemo(() => (q.data ? rank(my, q.data.laps, q.data.names, 'me') : null), [q.data, my]);
  const refresh = () => { void mine.refetch(); if (pick) void q.refetch(); };

  const nearest = table && (table.below[0] ?? table.above.at(-1));
  const rival = table?.all.find((r) => r.id === who) ?? table?.all.find((r) => pins.some((p) => p.id === r.id)) ?? nearest ?? table?.all[0];
  const pinned = !!rival && pins.some((p) => p.id === rival.id);
  const choose = (id: string) => { setWho(id); setAll(false); };
  const ahead = table?.above.at(-1);
  const pinnedHere = table ? pins.flatMap((p) => table.all.filter((r) => r.id === p.id)) : [];
  const line = (r: Rival, pos: number) => {
    const on = r.id === rival?.id;
    return (
      <Pressable key={r.id} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${pos}, ${mend(r.name)}, ${versus(r.avgMs)} on average over ${r.tracks} tracks`} onPress={() => { tap(); choose(r.id); }}
        style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center' }}>
        <Strong color={on ? colors.cyan : colors.text} style={{ width: 40 }}>{pos}</Strong>
        <Strong numberOfLines={1} color={on ? colors.cyan : colors.text} style={{ flex: 1, fontFamily: on ? 'Barlow_600SemiBold' : 'Barlow_400Regular' }}>{mend(r.name)}</Strong>
        <Muted color={on ? colors.cyan : colors.text2} size={16}>{versus(r.avgMs)}</Muted>
      </Pressable>
    );
  };

  return (
    <CompeteScreen segment="rivals" onRefresh={refresh} refreshing={q.isRefetching}
      right={pick ? <Opener label={`${classLabel(pick.cls, pick.sim)}, ${pick.condition}`} hint="Choose a class" onPress={() => setSheet('class')}><Muted numberOfLines={1}>{`${classLabel(pick.cls, pick.sim)}, ${pick.condition}`}</Muted></Opener> : undefined}>
      {mine.isPending ? <Loading label="Loading your laps" />
        : !mine.data ? <Failed what="Your laps" error={mine.error} onRetry={refresh} />
          : !pick ? <Empty title="No laps to compare" body="Set a clean lap with Apex open on your PC. Drivers at the same tracks appear here." />
            : !table ? (q.error ? <Failed what="Rivals" error={q.error} onRetry={refresh} /> : <Loading label="Loading rivals" />)
              : (
                <>
                  {q.error || mine.error ? <StaleNote error={q.error ?? mine.error} onRetry={refresh} /> : null}
                  {table.ranked.length ? (
                    <>
                      <Muted size={14} style={{ marginBottom: 4 }}>{`Average best-lap gap to you, for drivers at ${table.min} or more of your tracks. Not championship points.`}</Muted>
                      {table.above.map((r, i) => line(r, table.pos - table.above.length + i))}
                      <View accessible accessibilityLabel={`You are ${table.pos} of ${table.ranked.length + 1}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 18, marginVertical: 4 }}>
                        <Num size={table.pos > 99 ? 60 : 96} color={colors.violetText} maxFontSizeMultiplier={1} style={{ lineHeight: 98 }}>{table.pos}</Num>
                        <View style={{ flex: 1 }}>
                          <Num size={34}>You</Num>
                          <Muted size={16} color={colors.text2} style={{ marginTop: 4 }}>{ahead ? `${secondsApart(ahead.avgMs)} s a lap off ${mend(ahead.name)}` : 'Quickest of the drivers you meet'}</Muted>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}><Num size={34}>{my.length}</Num><Muted size={14}>{my.length === 1 ? 'track' : 'tracks'}</Muted></View>
                      </View>
                      {table.below.map((r, i) => line(r, table.pos + 1 + i))}
                    </>
                  ) : <Muted style={{ marginBottom: 8 }}>{table.all.length ? 'Nobody shares enough tracks with you to rank yet.' : 'Nobody else has a lap at your tracks in this class yet.'}</Muted>}

                  {table.all.length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {pinnedHere.map((p) => <Pill key={p.id} label={mend(p.name)} on={p.id === rival?.id} onPress={() => choose(p.id)} />)}
                      <Pill label="Find a driver" onPress={() => setSheet('driver')} />
                    </View>
                  ) : null}
                  {rival && pick ? <HeadToHead key={`${rival.id}${pick.sim}${pick.cls}${pick.condition}`} rival={rival} my={my} laps={q.data!.laps} pick={pick} all={all} setAll={setAll} pinned={pinned}
                    togglePin={() => setPins(pinned ? pins.filter((p) => p.id !== rival.id) : [...pins, { id: rival.id, name: rival.name }])} /> : null}
                  <Standings />
                </>
              )}

      <Sheet title="Class and conditions" open={sheet === 'class'} onClose={() => setSheet(null)}>
        {CONDITIONS.map((c) => {
          const list = myClasses(laps, c);
          return list.length ? (
            <View key={c}>
              <Label>{conditionLabel(c)}</Label>
              {list.map((k) => <PickRow key={k.sim + k.cls} title={classLabel(k.cls, k.sim)} sub={`${SIMS.find((s) => s.key === k.sim)?.label ?? k.sim}, ${k.tracks} ${k.tracks === 1 ? 'track' : 'tracks'}`} on={pick?.sim === k.sim && pick.cls === k.cls && pick.condition === c}
                onPress={() => { save({ sim: k.sim, cls: k.cls, condition: c }); setWho(null); setAll(false); setSheet(null); }} />)}
            </View>
          ) : null;
        })}
      </Sheet>
      <Sheet title="Find a driver" open={sheet === 'driver'} onClose={() => { search.clear(); setSheet(null); }} search={search.props}>
        <Muted size={14} style={{ marginBottom: 4 }}>Drivers with a lap at one of your tracks in this class.</Muted>
        {[...(table?.all ?? [])].filter((r) => search.hit(mend(r.name))).sort((a, b) => mend(a.name).localeCompare(mend(b.name))).map((r) => (
          <PickRow key={r.id} title={mend(r.name)} sub={`${r.tracks} shared ${r.tracks === 1 ? 'track' : 'tracks'}, ${versus(r.avgMs)}`} on={r.id === rival?.id} onPress={() => { choose(r.id); search.clear(); setSheet(null); }} />
        ))}
        {table && !table.all.some((r) => search.hit(mend(r.name))) ? <Muted>No driver by that name here.</Muted> : null}
      </Sheet>
    </CompeteScreen>
  );
}

function HeadToHead({ rival, my, laps, pick, all, setAll, pinned, togglePin }: {
  rival: Rival; my: { driver_id: string; track_id: string; track_name: string; lap_ms: number; set_at: string }[]; laps: Parameters<typeof headToHead>[1]; pick: ClassPick; all: boolean; setAll: (v: boolean) => void; pinned: boolean; togglePin: () => void;
}) {
  const h = headToHead(my, laps, rival.id), name = mend(rival.name);
  const [reporting, setReporting] = useState(false);
  const shown = all ? h.lines : h.lines.slice(0, LATEST);
  const biggest = Math.max(...shown.map((l) => Math.abs(l.gapMs)));
  const track = new Map(my.map((m) => [m.track_id, m.track_name]));
  return (
    <View style={{ marginTop: 12, paddingTop: 14, borderTopWidth: 1, borderColor: colors.line }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Num size={24} accessibilityRole="header">{h.me > h.them ? `You're quicker than ${name}` : h.me < h.them ? `${name} is quicker` : `Level with ${name}`}</Num>
          <Muted style={{ marginTop: 2 }}>{`Best laps at ${h.lines.length} ${h.lines.length === 1 ? 'track' : 'tracks'}${h.lines.length > LATEST && !all ? ', latest five below' : ''}`}</Muted>
        </View>
        <Num size={44} maxFontSizeMultiplier={1.1} accessibilityLabel={`${h.me} to you, ${h.them} to ${name}`} style={{ lineHeight: 48 }}><Num size={44} color={colors.violetText} maxFontSizeMultiplier={1.1}>{h.me}</Num><Num size={44} color={colors.faint} maxFontSizeMultiplier={1.1}>{' : '}</Num>{h.them}</Num>
      </View>
      <View style={{ marginTop: 8 }}>
        {shown.map((l) => {
          const mineUp = l.gapMs < 0, b = bar(l.gapMs, biggest), t = shortTrack(track.get(l.trackId));
          return (
            <Pressable key={l.trackId} accessibilityRole="button" accessibilityLabel={`${t}, ${mineUp ? 'you are' : `${name} is`} quicker by ${(Math.abs(l.gapMs) / 1000).toFixed(3)}. Compare laps`}
              onPress={() => { tap(); router.push(`/review?track=${encodeURIComponent(l.trackId)}&cls=${encodeURIComponent(pick.cls)}&sim=${pick.sim}&rival=${encodeURIComponent(rival.id)}` as never); }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, opacity: pressed ? 0.7 : 1 })}>
              <Muted size={16} color={colors.text} numberOfLines={2} style={{ width: 96 }}>{t}</Muted>
              <View style={{ flex: 1, height: 14 }}>
                <View style={{ position: 'absolute', left: '50%', top: -6, width: 1, height: 26, backgroundColor: colors.faint }} />
                <View style={{ position: 'absolute', top: 0, height: 14, left: `${b.left}%`, width: `${b.width}%`, backgroundColor: mineUp ? colors.violet : colors.text }} />
              </View>
              <Num size={17} color={mineUp ? colors.violetText : colors.text} style={{ width: 66, textAlign: 'right', fontFamily: 'BarlowSemiCondensed_600SemiBold' }}>{gap(l.gapMs)}</Num>
            </Pressable>
          );
        })}
      </View>
      <Muted size={14} style={{ marginTop: 4 }}>{`Minus means you are quicker. Tap a track to compare the laps.`}</Muted>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        {h.lines.length > LATEST ? <Button kind="outline" label={all ? 'Show latest five' : `Show all ${h.lines.length}`} onPress={() => setAll(!all)} style={{ flexGrow: 1 }} /> : null}
        <Button kind="outline" label={pinned ? `Unpin ${name}` : `Pin ${name}`} onPress={togglePin} style={{ flexGrow: 1 }} />
        <Button kind="outline" label={`Report ${name}`} onPress={() => setReporting(true)} style={{ flexGrow: 1 }} />
      </View>
      {reporting ? <ReportSheet subject={{ kind: 'person', name, id: rival.id }} who={{ name, user: rival.id }} onClose={() => setReporting(false)} /> : null}
    </View>
  );
}

/** Points live on SimGrid only, so send people there. */
function Standings() {
  const leagues = (useFeed().data?.league?.payload.leagues ?? []).flatMap((l) => { const url = simgrid(l.resultsUrl) ?? simgrid(l.url); return url ? [{ ...l, url }] : []; });
  if (!leagues.length) return null;
  return (
    <View style={{ marginTop: 20, borderTopWidth: 1, borderColor: colors.line }}>
      {leagues.map((l, i) => <LinkRow key={l.id} title={`${l.label ?? l.name} standings`} sub={`${l.hint ? `${l.hint}. ` : ''}Points are kept on SimGrid`} last={i === leagues.length - 1} right={<Icon d="M7 17 17 7M9 7h8v8" color={colors.cyan} />} onPress={() => void Linking.openURL(l.url)} />)}
    </View>
  );
}
