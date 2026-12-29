import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Button, Empty, Icon, icons, LinkRow, Loading, Muted, Num, Strong, SwitchRow, tap } from '@/components/ui';
import { dayLabel, hhmm } from '@/lib/format';
import { usePref } from '@/lib/store';
import { colors, radius } from '@/theme';
import { useFeed } from './data';
import { LMU_VENUES, RACE_CLASSES } from './names';
import { CompeteScreen, Failed, Label, Note, PickRow, Sheet, StaleNote, useNarrow, useSearch } from './parts';
import { ALL, calendarNote, countdown, dailyRaces, leagueRaces, missing, raceLine, simgrid, type Race, type Runs } from './races';
import { localKey, toggleReminder, useReminders, type Outcome } from './reminders';
import { dailiesFromFeed, leagueFromFeed } from './scheduleCore';
import { useNow } from './useNow';

type Tab = 'league' | 'lmu';
const STEP = 12;

export function ScheduleScreen() {
  const feed = useFeed();
  const now = useNow(15_000);
  const [tab, setTab] = usePref<Tab>(localKey('scheduleTab'), 'league');
  const [only, setOnly] = usePref<boolean>(localKey('runsOnly'), false);
  const [runs, setRuns] = usePref<Runs>(localKey('runs'), ALL);
  const [sheet, setSheet] = useState(false);
  const [shown, setShown] = useState(STEP);
  const [said, setSaid] = useState<Outcome | null>(null);
  const { list, alertsOn } = useReminders();
  useEffect(() => { if (!said || said.fix) return; const t = setTimeout(() => setSaid(null), 5000); return () => clearTimeout(t); }, [said]);

  const cal = useMemo(() => {
    if (!feed.data) return null;
    const l = leagueFromFeed(feed.data, now), d = dailiesFromFeed(feed.data, now);
    return { leagues: l?.payload.leagues ?? [], league: leagueRaces(l?.payload), lmu: dailyRaces(d?.payload), leagueNote: l && calendarNote('league', l.ageSec), lmuNote: d && calendarNote(d.origin, d.ageSec) };
  }, [feed.data, now]);
  const all = cal?.[tab] ?? [];
  const races = only ? all.filter((r) => !missing(r, runs)) : all;
  const chosen = !!(runs.classes || runs.tracks);
  const note = tab === 'league' ? cal?.leagueNote : cal?.lmuNote;
  const refresh = () => void feed.refetch();
  const bell = async (r: Race) => setSaid(await toggleReminder({ id: r.id, title: r.title, track: r.track, startsAt: r.startsAt }, alertsOn));
  const on = new Set(list.map((r) => r.id));

  return (
    <CompeteScreen segment="schedule" onRefresh={refresh} refreshing={feed.isRefetching} below={
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', marginTop: 10, borderBottomWidth: 1, borderColor: colors.line }}>
        {([['league', 'League'], ['lmu', 'LMU']] as const).map(([k, label]) => (
          <Pressable key={k} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{ selected: tab === k }} onPress={() => { tap(); setTab(k); setShown(STEP); }}
            style={{ flex: 1, height: 46, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 3, borderColor: tab === k ? colors.cyan : 'transparent' }}>
            <Strong size={16} color={tab === k ? colors.text : colors.muted}>{label}</Strong>
          </Pressable>
        ))}
      </View>
    }>
      {!cal ? (feed.error ? <Failed what="The schedule" error={feed.error} onRetry={refresh} /> : <Loading label="Loading the schedule" />) : (
        <>
          <SwitchRow title="Only what I run" sub={`${races.length} of ${all.length} races shown`} value={only} onChange={(v) => { setOnly(v); setShown(STEP); if (v && !chosen) setSheet(true); }} />
          {only || chosen ? <LinkRow title="My classes and tracks" sub={chosen ? `${runs.classes ? runs.classes.join(', ') || 'No classes' : 'All classes'}. ${runs.tracks ? runs.tracks.length <= 3 ? runs.tracks.join(', ') || 'No tracks' : `${runs.tracks.length} tracks` : 'All tracks'}.` : 'Everything. Tap to choose.'} right={<Icon d={icons.chevron} color={colors.muted} />} onPress={() => setSheet(true)} /> : null}
          <View style={{ height: 10 }} />
          {feed.error ? <StaleNote error={feed.error} onRetry={refresh} /> : null}
          {note ? <Note text={note} /> : null}
          {!alertsOn && list.length ? <Note text="Race alerts are off, so your reminders are paused." action="Alerts" onAction={() => router.push('/alerts')} /> : null}
          {said ? <Note text={said.text} tone={said.fix ? colors.amber : colors.cyan} action={said.fix === 'settings' ? 'Settings' : said.fix === 'alerts' ? 'Alerts' : undefined}
            onAction={() => { if (said.fix === 'settings') void Linking.openSettings(); else router.push('/alerts'); setSaid(null); }} /> : null}
          {races.slice(0, shown).map((r, i) => <RaceRow key={r.id} r={r} first={i === 0} now={now} need={only ? null : missing(r, runs)} on={on.has(r.id)} onBell={() => void bell(r)} />)}
          {races.length > shown ? <Button kind="outline" label={`Show more, ${races.length - shown} left`} onPress={() => setShown((n) => n + STEP)} style={{ marginTop: 14 }} /> : null}
          {!races.length ? (all.length
            ? <Empty title="Nothing on your list" body="No race coming up is in a class and at a track you chose." action="Change my list" onAction={() => setSheet(true)} />
            : tab === 'league' ? <Empty title="No league races coming up" body="New rounds appear here once they are published on SimGrid." />
              : <Empty title="No daily races listed" body="The calendar has not reached Apex yet. Pull down to try again." />) : null}
          {tab === 'league' && !all.length ? cal.leagues.flatMap((l) => { const url = simgrid(l.url); return url ? [<LinkRow key={l.id} title={l.label ?? l.name} sub={`${l.hint ? `${l.hint}. ` : ''}Open on SimGrid`} right={<Icon d="M7 17 17 7M9 7h8v8" color={colors.cyan} />} onPress={() => void Linking.openURL(url)} />] : []; }) : null}
          {races.length ? <Muted size={14} style={{ marginTop: 14 }}>{`Times are in your phone's time zone.${tab === 'league' ? ' Tap a race to open it on SimGrid.' : ' The next starts of each daily race are listed; a bell is for that start only.'}`}</Muted> : null}
        </>
      )}
      <RunsSheet open={sheet} onClose={() => setSheet(false)} runs={runs} setRuns={setRuns} extra={[...new Set([...(cal?.league ?? []), ...(cal?.lmu ?? [])].map((r) => r.venue))]} />
    </CompeteScreen>
  );
}

function Countdown({ startsAt }: { startsAt: string }) {
  const now = useNow(1000);
  return <Num size={22} color={colors.cyan} accessibilityLabel={`Starts in ${countdown(Date.parse(startsAt) - now)}`}>{countdown(Date.parse(startsAt) - now)}</Num>;
}

function RaceRow({ r, first, now, need, on, onBell }: { r: Race; first: boolean; now: number; need: string | null; on: boolean; onBell: () => void }) {
  const at = new Date(r.startsAt), day = dayLabel(at, new Date(now)), time = hhmm(at);
  const narrow = useNarrow();
  const body = (
    <>
      <View style={{ width: 64 }}>
        <Num size={19} style={{ fontFamily: 'BarlowSemiCondensed_600SemiBold' }}>{time}</Num>
        <Muted size={14}>{day}</Muted>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Strong size={17}>{r.title}</Strong>
        <Muted size={14} style={{ marginTop: 3 }}>{raceLine(r).replace(/(\d) (min|hours)/g, '$1\u00a0$2')}</Muted>
        {need ? <Muted size={14} color={colors.amber} style={{ marginTop: 3 }}>{`Not on your list: ${need}`}</Muted> : null}
        {first ? <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6 }}><Muted size={14} numberOfLines={1}>Starts in</Muted><Countdown startsAt={r.startsAt} /></View> : null}
      </View>
      {first && r.map && !narrow ? <Svg width={52} height={52} viewBox={`-4 -4 ${r.map.view + 8} ${r.map.view + 8}`} accessibilityLabel={`Outline of ${r.track}`}><Path d={r.map.d} stroke={colors.text2} strokeWidth={5} strokeLinejoin="round" fill="none" /></Svg> : null}
    </>
  );
  const inner = { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 14 } as const;
  const url = r.url;
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 10 }, first ? { marginHorizontal: -12, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.raised } : { borderBottomWidth: 1, borderColor: colors.line }]}>
      {url ? <Pressable accessibilityRole="link" accessibilityLabel={`${r.title}, ${day} ${time}, ${raceLine(r)}. Open on SimGrid`} onPress={() => { tap(); void Linking.openURL(url); }} style={({ pressed }) => [inner, { opacity: pressed ? 0.7 : 1 }]}>{body}</Pressable> : <View style={inner}>{body}</View>}
      <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${on ? 'Reminder on' : 'Remind me'}: ${r.title}, ${day} ${time}`} onPress={() => { tap(); onBell(); }}
        style={{ width: 44, height: 44, borderWidth: 1, borderColor: on ? colors.cyan : 'transparent', backgroundColor: on ? colors.cyan : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        <Icon d={icons.bell} color={on ? colors.onCyan : colors.text} />
      </Pressable>
    </View>
  );
}

function RunsSheet({ open, onClose, runs, setRuns, extra }: { open: boolean; onClose: () => void; runs: Runs; setRuns: (r: Runs) => void; extra: string[] }) {
  const search = useSearch('Search tracks');
  const venues = [...new Set([...LMU_VENUES, ...extra])].sort((a, b) => a.localeCompare(b));
  const flip = (list: string[] | null, all: string[], x: string) => {
    const cur = list ?? all, next = cur.includes(x) ? cur.filter((y) => y !== x) : [...cur, x];
    return all.every((y) => next.includes(y)) ? null : next;
  };
  return (
    <Sheet title="What I run" open={open} onClose={() => { search.clear(); onClose(); }} search={search.props}>
      <Muted size={14}>Apex cannot see which cars and tracks you own, so pick them here. Kept on this phone.</Muted>
      {search.props.value ? null : (
        <>
          <Label>Classes</Label>
          {RACE_CLASSES.map((c) => <PickRow key={c} role="checkbox" title={c} on={!runs.classes || runs.classes.includes(c)} onPress={() => setRuns({ ...runs, classes: flip(runs.classes, RACE_CLASSES, c) })} />)}
        </>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
        <Label>Tracks</Label>
        <Pressable accessibilityRole="button" accessibilityLabel={runs.tracks ? 'Select all tracks' : 'Clear all tracks'} onPress={() => { tap(); setRuns({ ...runs, tracks: runs.tracks ? null : [] }); }} style={{ minHeight: 44, justifyContent: 'center' }}><Strong size={15} color={colors.cyan}>{runs.tracks ? 'Select all' : 'Clear all'}</Strong></Pressable>
      </View>
      {venues.filter((v) => search.hit(v)).map((v) => <PickRow key={v} role="checkbox" title={v} on={!runs.tracks || runs.tracks.includes(v)} onPress={() => setRuns({ ...runs, tracks: flip(runs.tracks, venues, v) })} />)}
    </Sheet>
  );
}
