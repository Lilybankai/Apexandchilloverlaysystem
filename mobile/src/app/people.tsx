/** Teammates and anyone blocked: report or block them here. */
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { BackHeader, Empty, Loading, Medium, Muted, Screen, Strong, SwitchRow, tap } from '@/components/ui';
import { useBlock, useBlocked } from '@/features/safety/data';
import { ReportSheet } from '@/features/safety/ReportSheet';
import { useMyTeams } from '@/features/team/live';
import { useAuth } from '@/lib/auth';
import { errorText } from '@/lib/data';
import { colors } from '@/theme';

export default function People() {
  const { userId } = useAuth();
  const teams = useMyTeams(), blocked = useBlocked(), block = useBlock();
  const [about, setAbout] = useState<{ user_id: string; name: string } | null>(null);
  const banned = blocked.data?.people ?? [];
  const mates = new Map((teams.data ?? []).flatMap((t) => t.members).filter((m) => m.user_id !== userId).map((m) => [m.user_id, m.name]));
  for (const p of banned) if (!mates.has(p.user_id)) mates.set(p.user_id, p.name);
  const rows = [...mates].map(([user_id, name]) => ({ user_id, name }));
  const error = teams.error ?? blocked.error;
  return (
    <Screen header={<BackHeader title="People" sub="Report somebody, or stop them sending you things." />} edges={['top', 'bottom']}>
      {teams.isPending || blocked.isPending ? <Loading label="Loading people" />
        : error && !rows.length ? <Empty title="Could not load people" body={errorText(error)} action="Try again" onAction={() => { void teams.refetch(); void blocked.refetch(); }} />
        : !rows.length ? <Empty title="Nobody here yet" body="Your teammates show here once you join a team." />
        : rows.map((p) => {
          const on = banned.some((b) => b.user_id === p.user_id), busy = block.isPending && block.variables.who.user === p.user_id;
          return (
            <View key={p.user_id} style={{ paddingTop: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Strong style={{ flex: 1 }} numberOfLines={1}>{p.name}</Strong>
                <Pressable accessibilityRole="button" accessibilityLabel={`Report ${p.name}`} onPress={() => { tap(); setAbout(p); }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 }}>
                  <Medium color={colors.cyan}>Report</Medium>
                </Pressable>
              </View>
              {blocked.data?.ready ? <SwitchRow title="Blocked" sub={on ? 'They cannot send you anything' : undefined} value={busy ? block.variables.on : on} disabled={block.isPending}
                onChange={(v) => block.mutate({ who: { name: p.name, user: p.user_id }, on: v })} /> : null}
            </View>
          );
        })}
      {block.error ? <Muted accessibilityRole="alert" color={colors.amber} style={{ marginTop: 12 }}>{errorText(block.error)}</Muted> : null}
      {about ? <ReportSheet subject={{ kind: 'person', name: about.name, id: about.user_id }} onClose={() => setAbout(null)} /> : null}
    </Screen>
  );
}
