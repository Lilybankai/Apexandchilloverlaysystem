import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button, Empty, Loading, Muted, Num, Pill, Strong, tap } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { gap, lapTime } from '@/lib/format';
import { colors, radius } from '@/theme';
import { defaultBoard, gapFor, lapAge, layoutBoard, type BoardOption, type BoardPick, type BoardRow } from './board';
import { useBoard, useBoards, useMyLaps } from './data';
import { classLabel, conditionLabel, CONDITIONS, mend, shortTrack, tidyCar, type Sim } from './names';
import { CompeteScreen, Failed, Label, Opener, PickRow, Sheet, StaleNote, useSearch } from './parts';

/** Choices last while the app is open; a fresh start goes back to where I last set a time. */
let kept: { user: string | null; sim: Sim | null; picks: Partial<Record<Sim, BoardPick>> } = { user: null, sim: null, picks: {} };
const FIRST = 10, STEP = 20;

export function LeaderboardScreen() {
  const { userId } = useAuth();
  if (kept.user !== userId) kept = { user: userId, sim: null, picks: {} };
  const mine = useMyLaps(), boards = useBoards();
  const [, redraw] = useState(0);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(FIRST);

  const lastSim = mine.data?.find((l) => boards.bySim.has(l.sim as Sim))?.sim as Sim | undefined;
  const sim: Sim = kept.sim && boards.bySim.has(kept.sim) ? kept.sim : lastSim ?? boards.sims[0]?.key ?? 'lmu';
  const options = boards.bySim.get(sim) ?? [];
  // Wait for my own laps before choosing, or the page would open on one board and jump to another.
  const settled = !boards.loading && !mine.isPending;
  const at = settled ? defaultBoard(options, mine.data ?? [], sim, kept.picks[sim]) : null;
  const q = useBoard(sim, at);
  const choose = (s: Sim, p?: BoardPick) => { kept.sim = s; if (p) kept.picks[s] = p; setShown(FIRST); redraw((n) => n + 1); };
  const refresh = () => { void mine.refetch(); void boards.refetch(); void q.refetch(); };

  // Two fit beside the title, as designed; three need a line of their own.
  const sims = <View accessibilityLabel="Sim" style={{ flexDirection: 'row', gap: 4 }}>{boards.sims.map((s) => <Pill key={s.key} label={s.label} on={s.key === sim} onPress={() => choose(s.key)} />)}</View>;

  return (
    <CompeteScreen segment="index" onRefresh={refresh} refreshing={q.isRefetching}
      right={boards.sims.length === 2 ? sims : undefined} below={boards.sims.length > 2 ? <View style={{ marginTop: 10 }}>{sims}</View> : undefined}>
      {!settled ? <Loading label="Loading the boards" />
        : !at ? (boards.error ? <Failed what="The leaderboard" error={boards.error} onRetry={refresh} /> : <Empty title="No laps yet" body="Drive a clean lap with Apex open on your PC and the first board starts here." />)
          : (
            <>
              <Opener label={`${shortTrack(at.trackName)}, ${classLabel(at.cls, sim)}, ${at.condition}`} hint="Choose another board" onPress={() => setOpen(true)}>
                <Num size={30} numberOfLines={1} accessibilityRole="header">{shortTrack(at.trackName)}</Num>
              </Opener>
              {q.data ? <Board key={`${sim}${at.trackId}${at.cls}${at.condition}`} rows={q.data} sim={sim} at={at} shown={shown} more={() => setShown((n) => n + STEP)} error={q.error} retry={refresh} />
                : q.error ? <Failed what="This board" error={q.error} onRetry={refresh} /> : <Loading label="Loading this board" />}
              <BoardSheet open={open} onClose={() => setOpen(false)} options={options} at={at} sim={sim} onPick={(p) => { setOpen(false); choose(sim, p); }} />
            </>
          )}
    </CompeteScreen>
  );
}

function Board({ rows, sim, at, shown, more, error, retry }: { rows: BoardRow[]; sim: Sim; at: BoardOption; shown: number; more: () => void; error: unknown; retry: () => void }) {
  const now = Date.now();
  const me = rows.find((r) => r.is_you);
  const others = rows.filter((r) => !r.is_you);
  const can = others.some((r) => r.has_trace), all = others.every((r) => r.has_trace);
  const surface = at.condition === 'dry' ? '' : `, ${at.condition}`;
  const hint = !others.length ? '' : can ? ` Tap a lap to compare.${all ? '' : ' Greyed times have no telemetry.'}` : ' These laps have no telemetry, so they compare on time only.';
  return (
    <>
      <Muted style={{ marginTop: 2, marginBottom: 8 }}>{`${classLabel(at.cls, sim)}${surface}, ${rows.length} ${rows.length === 1 ? 'driver' : 'drivers'}.${hint}`}</Muted>
      {error ? <StaleNote error={error} onRetry={retry} /> : null}
      {!me && rows.length ? <Muted size={14} style={{ marginBottom: 6 }}>You have no lap here yet. Gaps are to the leader.</Muted> : null}
      {!rows.length ? <Empty title="Nobody here yet" body="Drive a clean lap here with Apex open and it will appear." /> : null}
      {layoutBoard(rows, rows.length - shown <= 3 ? rows.length : shown).map((it, i) => it.kind === 'more'
        ? <Button key={`more${i}`} kind="outline" label={`Show more, ${it.hidden} hidden`} onPress={more} style={{ marginVertical: 8 }} />
        : <Row key={it.row.driver_id} r={it.row} rows={rows} now={now} href={`/review?track=${encodeURIComponent(at.trackId)}&cls=${encodeURIComponent(at.cls)}&sim=${sim}&rival=${encodeURIComponent(it.row.driver_id)}`} />)}
    </>
  );
}

function Row({ r, rows, now, href }: { r: BoardRow; rows: BoardRow[]; now: number; href: string }) {
  const y = r.is_you, go = r.has_trace && !y;
  const gapMs = gapFor(r, rows);
  const wet = r.legacy_wet ? 'wet lap' : r.condition !== 'dry' && r.wetness ? `${Math.round(r.wetness * 100)}% wet` : '';
  const sub = [tidyCar(r.car), y ? `set ${lapAge(r.set_at, now)}` : lapAge(r.set_at, now, true), wet].filter(Boolean).join(', ');
  const right = y ? `P${r.rank}` : gapMs === 0 && r.rank === 1 ? 'Leader' : gap(gapMs);
  const name = y ? 'You' : mend(r.display_name);
  return (
    <Pressable accessibilityRole={go ? 'button' : undefined} disabled={!go} onPress={() => { tap(); router.push(href as never); }}
      accessibilityLabel={`${r.rank}, ${name}, ${lapTime(r.lap_ms)}, ${right}, ${sub}${go ? '. Compare with my lap' : y ? '' : '. No telemetry to compare'}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: y ? 104 : 64, paddingVertical: 6, paddingHorizontal: 12, marginHorizontal: -12, borderRadius: radius.md, backgroundColor: y ? colors.raised : pressed ? colors.panel : 'transparent' })}>
      <Num size={y ? (r.rank > 99 ? 48 : r.rank > 9 ? 64 : 92) : 24} color={y ? colors.violetText : colors.text} maxFontSizeMultiplier={1} numberOfLines={1} style={{ width: y ? 74 : 40, lineHeight: y ? 92 : 28 }}>{r.rank}</Num>
      <View style={{ flex: 1, paddingRight: 8 }}>
        {y ? <Strong size={26} numberOfLines={1}>{name}</Strong> : <Strong style={{ fontFamily: 'Barlow_500Medium' }} numberOfLines={1}>{name}</Strong>}
        <Muted numberOfLines={y ? 2 : 1}>{sub}</Muted>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Num size={21} color={go || y ? colors.text : colors.muted}>{lapTime(r.lap_ms)}</Num>
        <Muted>{right}</Muted>
      </View>
    </Pressable>
  );
}

function BoardSheet({ open, onClose, options, at, sim, onPick }: { open: boolean; onClose: () => void; options: BoardOption[]; at: BoardOption; sim: Sim; onPick: (p: BoardPick) => void }) {
  const [draft, setDraft] = useState<{ cls: string; condition: string } | null>(null);
  const search = useSearch('Search tracks');
  const cls = draft && options.some((o) => o.cls === draft.cls) ? draft.cls : at.cls;
  const surfaces = CONDITIONS.filter((c) => c === 'dry' || options.some((o) => o.cls === cls && o.condition === c));
  const condition = draft && surfaces.includes(draft.condition as never) ? draft.condition : surfaces.includes(at.condition as never) ? at.condition : 'dry';
  const count = (c: string) => options.filter((o) => o.cls === c).reduce((a, o) => a + o.laps, 0);
  const classes = [...new Set(options.map((o) => o.cls))].sort((a, b) => count(b) - count(a));
  const tracks = options.filter((o) => o.cls === cls && o.condition === condition).sort((a, b) => shortTrack(a.trackName).localeCompare(shortTrack(b.trackName)));
  const hits = tracks.filter((t) => search.hit(t.trackName, shortTrack(t.trackName)));
  const close = () => { setDraft(null); search.clear(); onClose(); };
  const strip = (items: string[], on: string, label: (s: string) => string, set: (s: string) => void) => (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 6 }}>{items.map((c) => <Pill key={c} label={label(c)} on={c === on} onPress={() => set(c)} />)}</ScrollView>
  );
  return (
    <Sheet title="Choose a board" open={open} onClose={close} search={search.props}>
      {strip(classes, cls, (c) => classLabel(c, sim), (c) => setDraft({ cls: c, condition }))}
      {surfaces.length > 1 ? <View style={{ marginTop: 8 }}>{strip(surfaces, condition, conditionLabel, (c) => setDraft({ cls, condition: c }))}</View> : null}
      <Label>{`Tracks with a ${condition} ${classLabel(cls, sim)} lap`}</Label>
      {hits.map((t) => <PickRow key={t.trackId} title={shortTrack(t.trackName)} sub={`${mend(t.trackName)}, ${t.laps} ${t.laps === 1 ? 'driver' : 'drivers'}`}
        on={t.trackId === at.trackId && t.cls === at.cls && t.condition === at.condition} onPress={() => { setDraft(null); search.clear(); onPick({ trackId: t.trackId, cls: t.cls, condition: t.condition }); }} />)}
      {!hits.length ? <Muted>{tracks.length ? 'No track by that name here.' : 'No laps in these conditions yet.'}</Muted> : null}
    </Sheet>
  );
}
