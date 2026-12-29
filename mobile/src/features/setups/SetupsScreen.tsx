import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, View } from 'react-native';
import { Empty, Icon, Loading, Muted, Screen, tap, Title } from '@/components/ui';
import { ApiError, errorText } from '@/lib/data';
import { hhmm } from '@/lib/format';
import { writePref } from '@/lib/store';
import { colors, gutter } from '@/theme';
import { PcFeed, useCommandsCache, usePcsCache } from '@/features/pc/feed';
import { isWaiting } from '@/features/pc/logic';
import { useRecent, useSetups } from './data';
import { DetailSheet } from './DetailSheet';
import { FilterSheet } from './FilterSheet';
import { ALL, apply, className, defaultFilter, describe, filterLabel, installState, isNarrow, venue, type Filter } from './logic';
import { SetupRow } from './SetupRow';
import { OPENED } from './summary';

const notDeployed = (e: unknown) => e instanceof ApiError && e.kind === 'not_deployed';

export function SetupsScreen() {
  const focused = useIsFocused();
  const qc = useQueryClient();
  const setups = useSetups();
  const recent = useRecent();
  const pcs = usePcsCache();
  const cmds = useCommandsCache();
  const [filter, setFilter] = useState<Filter | null>(null);
  const [filtering, setFiltering] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);

  const rows = setups.data;
  const commands = cmds.data ?? [];
  const now = Date.now();
  const online = pcs.data?.some((p) => p.online) ?? false;
  const off = notDeployed(cmds.error) || notDeployed(pcs.error);
  const waiting = commands.some((c) => c.kind === 'setup_install' && isWaiting(c, now));

  // Pick the starting filter once, when it is known what I drive; after that it only changes by hand.
  useEffect(() => {
    if (filter || !rows || recent.isPending || (pcs.isPending && !pcs.isError)) return;
    const pc = pcs.data?.find((p) => p.online && p.state.simRunning && p.state.sim === 'lmu' && p.state.track);
    setFilter(defaultFilter(rows, pc ? { track: venue(pc.state.track), cls: className(pc.state.carClass), car: pc.state.car } : recent.data ?? null));
  }, [filter, rows, recent.isPending, recent.data, pcs.isPending, pcs.isError, pcs.data]);

  // Opened from a lap review: show that setup, then forget the link so closing it stays closed.
  const { setup: linked } = useLocalSearchParams<{ setup?: string }>();
  useEffect(() => {
    if (!linked || !rows) return;
    if (rows.some((s) => s.id === linked)) setOpenId(linked);
    router.setParams({ setup: undefined });
  }, [linked, rows]);

  // Seen: the badge on the tab and the card on Home start again from here.
  const loaded = !!rows;
  useEffect(() => { if (focused && loaded) void writePref(OPENED, Date.now()); }, [focused, loaded]);

  // The PC marks a setup as mine when it installs it, which is what unlocks rating it.
  const done = commands.filter((c) => c.kind === 'setup_install' && c.status === 'done').length;
  const doneBefore = useRef<number | null>(null);
  useEffect(() => {
    if (!cmds.data) return;
    if (doneBefore.current !== null && done > doneBefore.current) void qc.invalidateQueries({ queryKey: ['setups', 'browse'] });
    doneBefore.current = done;
  }, [done, cmds.data, qc]);

  const f = filter ?? ALL;
  const shown = useMemo(() => apply(rows ?? [], f), [rows, f]);
  const manyLayouts = useMemo(() => new Set(shown.map((s) => s.trackName)).size > 1, [shown]);
  const open = openId ? rows?.find((s) => s.id === openId) : undefined;
  const onOpen = useCallback((id: string) => setOpenId(id), []);
  const refresh = async () => {
    setPulling(true);
    await Promise.allSettled([setups.refetch(), qc.refetchQueries({ queryKey: ['commands'], type: 'active' }), qc.refetchQueries({ queryKey: ['pcs'], type: 'active' })]);
    setPulling(false);
  };
  const closeFilter = () => setFiltering(false);

  return (
    <Screen scroll={false} padded={false}>
      {focused ? <PcFeed fast={waiting && online} /> : null}
      <View style={{ paddingHorizontal: gutter, paddingTop: 10, flexDirection: 'row', alignItems: 'center', gap: 14, width: '100%', maxWidth: 760, alignSelf: 'center' }}>
        <Title>Setups</Title>
        <Pressable accessibilityRole="button" accessibilityLabel={`Filter: ${filter ? filterLabel(f) : 'loading'}`} disabled={!rows} onPress={() => { tap(); setFiltering(true); }}
          style={{ flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <Muted size={16} numberOfLines={2} style={{ flexShrink: 1, textAlign: 'right' }}>{filter ? filterLabel(f) : ''}</Muted>
          <Icon d="M4 7h16M7 12h10M10 17h4" size={20} color={colors.cyan} />
        </Pressable>
      </View>
      {setups.isError && rows ? <Muted size={14} color={colors.amber} style={{ paddingHorizontal: gutter, paddingTop: 4 }}>Could not refresh. Showing setups from {hhmm(new Date(setups.dataUpdatedAt))}.</Muted> : null}
      {!rows && setups.isError ? <View style={{ paddingHorizontal: gutter }}><Empty title="Setups did not load" body={errorText(setups.error)} action="Try again" onAction={() => void setups.refetch()} /></View>
        : !rows || !filter ? <Loading label="Loading setups" /> : (
          <FlatList data={shown} keyExtractor={(s) => s.id} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: gutter, paddingBottom: 28, width: '100%', maxWidth: 760, alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => void refresh()} tintColor={colors.cyan} colors={[colors.cyan]} progressBackgroundColor={colors.panel} />}
            renderItem={({ item }) => {
              const i = installState(commands, item, now, online);
              return <SetupRow s={item} sub={describe(item, f, manyLayouts)} state={i.state} label={i.label} note={i.note} off={off} onOpen={onOpen} />;
            }}
            ListEmptyComponent={isNarrow(f)
              ? <Empty title="No setups match" body="Nobody has shared one like that yet." action="Show all setups" onAction={() => setFilter(ALL)} />
              : <Empty title="No setups yet" body="Share one from the Setup tab in Apex on your PC and it shows up here." />}
            ListFooterComponent={shown.length ? <Muted style={{ marginTop: 14 }}>{off ? 'Sending to your PC is not switched on yet. You can still look at every setup.' : "Setups go into Le Mans Ultimate the next time Apex is open on your PC. You can rate one after you've used it."}</Muted> : undefined} />
        )}
      {rows ? <FilterSheet open={filtering} rows={rows} f={f} onChange={setFilter} onClose={closeFilter} /> : null}
      {open ? <DetailSheet key={open.id} s={open} rows={rows!} install={installState(commands, open, now, online)} off={off} onClose={() => setOpenId(null)} /> : null}
    </Screen>
  );
}
