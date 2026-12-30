import { useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { BackHeader, Body, Card, Empty, Icon, icons, LinkRow, Loading, Medium, Muted, Num, Screen, Strong, SwitchRow } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useSendCommand, type Command, type Pc } from '@/lib/companion';
import { ApiError, errorText, isDemo } from '@/lib/data';
import { ago, hhmm } from '@/lib/format';
import { colors, gutter } from '@/theme';
import { PcFeed, useCommandsCache, usePcsCache } from './feed';
import { doing, facts, isWaiting, overlaysView, sentLine, type Tone } from './logic';
import { Pulse } from './Pulse';

const TONE: Record<Tone, string> = { good: colors.green, wait: colors.amber, bad: colors.red, quiet: colors.muted };
const Head = ({ children }: { children: string }) => <Num accessibilityRole="header" size={20} style={{ marginTop: 28, marginBottom: 6 }}>{children}</Num>;
const Line = ({ children }: { children: string }) => (
  <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 5 }}><View style={{ width: 5, height: 5, borderRadius: 3, marginTop: 8, backgroundColor: colors.cyan }} /><Body color={colors.text2} style={{ flex: 1 }}>{children}</Body></View>
);

function PcCard({ pc, seenAt, now, commands, only, moving, me }: { pc: Pc; seenAt: number; now: number; commands: Command[]; only: boolean; moving: boolean; me: string | null }) {
  const send = useSendCommand();
  const o = overlaysView(pc, commands, now, isDemo() ? 0 : seenAt, me);
  const age = Math.max(0, (now - seenAt) / 1000);
  const waiting = send.isPending || o.waiting;
  const note = !only ? 'More than one PC is open, so the phone cannot choose which. Use the PC itself.'
    : send.isError ? errorText(send.error) : o.note ?? (o.on === null ? 'Your PC has not said.' : o.on ? 'Showing over the game' : 'Hidden');
  return (
    <Card style={{ marginBottom: 14, borderColor: pc.online ? colors.lineStrong : colors.line }}>
      <View accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Pulse on={pc.online} moving={moving} color={pc.state.onTrack ? colors.cyan : colors.green} />
        <View style={{ flex: 1 }}>
          <Strong size={20}>{doing(pc)}</Strong>
          <Muted size={14}>{pc.online ? `Heard from ${ago(age)}` : `Last seen ${ago(age)}`}</Muted>
        </View>
      </View>
      <View style={{ marginTop: 12 }}>
        {(pc.online ? facts(pc.state) : facts({ appVersion: pc.state.appVersion, channel: pc.state.channel })).map(([k, v]) => (
          <View key={k} accessible style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16, paddingVertical: 6 }}><Muted>{k}</Muted><Medium style={{ flex: 1, textAlign: 'right' }}>{v}</Medium></View>
        ))}
      </View>
      {pc.online ? (
        <View style={{ marginTop: 6, marginBottom: -16, borderTopWidth: 1, borderColor: colors.line, overflow: 'hidden' }}>
          {/* The row brings its own bottom line; the card already has one. */}
          <View style={{ marginBottom: -1 }}><SwitchRow title="Overlays" sub={send.isPending ? 'Sending' : note} value={o.on === true} disabled={!only || waiting || o.on === null}
            onChange={(on) => send.mutate({ kind: 'overlays', payload: { on } })} /></View>
        </View>
      ) : <Muted size={14} style={{ marginTop: 8 }}>Open Apex on this PC to switch the overlays or get setups.</Muted>}
    </Card>
  );
}

export function PcScreen() {
  const focused = useIsFocused();
  const qc = useQueryClient();
  const { userId } = useAuth();
  const pcs = usePcsCache();
  const cmds = useCommandsCache();
  const [pulling, setPulling] = useState(false);
  const now = Date.now();
  const commands = cmds.data ?? [];
  const sent = commands.filter((c) => c.from_user === userId).slice(0, 12);
  const offline = pcs.error instanceof ApiError && pcs.error.kind === 'offline';
  const online = pcs.data?.filter((p) => p.online).length ?? 0;
  const off = pcs.error instanceof ApiError && pcs.error.kind === 'not_deployed';
  const refresh = async () => { setPulling(true); await Promise.allSettled([qc.refetchQueries({ queryKey: ['pcs'], type: 'active' }), qc.refetchQueries({ queryKey: ['commands'], type: 'active' })]); setPulling(false); };

  return (
    <Screen edges={['top', 'bottom']} header={<BackHeader title="My PC" />} onRefresh={() => void refresh()} refreshing={pulling}>
      {focused ? <PcFeed fast={online > 0 && commands.some((c) => c.kind !== 'pit_call' && isWaiting(c, now))} /> : null}
      <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
        {off ? <Empty title="Not switched on yet" body="The link between your phone and your PC is not live yet. Nothing you need to do." />
          : pcs.isError && !pcs.data ? <Empty title="Could not check your PC" body={errorText(pcs.error)} action="Try again" onAction={() => void refresh()} />
          : !pcs.data ? <Loading label="Looking for your PC" />
          : pcs.data.length === 0 ? (
            <View>
              <Num size={24}>No PC connected yet</Num>
              <Muted style={{ marginTop: 4, marginBottom: 10 }}>There is nothing to pair. Your PC shows up here by itself.</Muted>
              <Line>Update Apex on your PC to the latest version.</Line>
              <Line>Open it and sign in with the same account as this phone.</Line>
              <Line>Check that Phone companion is on in Settings, Application.</Line>
            </View>
          ) : (
            <>
              {pcs.isError ? <Muted size={14} color={colors.amber} style={{ marginBottom: 10 }}>{offline ? 'No connection.' : 'Could not refresh.'} Showing what was known at {hhmm(new Date(pcs.dataUpdatedAt))}.</Muted> : null}
              {pcs.data.map((p) => <PcCard key={p.pc_id} pc={p} now={now} seenAt={pcs.dataUpdatedAt - p.age_sec * 1000} commands={commands} only={online === 1} moving={focused} me={userId} />)}
              <LinkRow title="Button board" sub="Pit, overlay and radio buttons for your PC" right={<Icon d={icons.chevron} size={20} color={colors.cyan} />} onPress={() => router.push('/board')} />
            </>
          )}

        {off ? null : <>
          <Head>Sent from this account</Head>
          {cmds.isError && !cmds.data ? <Muted>{errorText(cmds.error)}</Muted> : !cmds.data ? <Loading /> : sent.length === 0 ? <Muted>Nothing yet. Setups, box calls and messages you send are listed here with what became of them.</Muted>
            : sent.map((c) => {
              const l = sentLine(c, now);
              const to = c.to_user !== userId ? `To ${c.to_name}, ` : '';
              return (
                <View key={c.id} accessible style={{ flexDirection: 'row', gap: 14, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.line }}>
                  <View style={{ flex: 1 }}>
                    <Medium numberOfLines={2}>{l.title}</Medium>
                    <Muted size={14}>{to}{ago(Math.max(0, (now - Date.parse(c.created_at)) / 1000))}</Muted>
                    {l.reason ? <Muted size={14} style={{ marginTop: 2 }} color={l.tone === 'bad' ? colors.red : colors.muted}>{l.reason}</Muted> : null}
                  </View>
                  <Strong size={15} color={TONE[l.tone]}>{l.status}</Strong>
                </View>
              );
            })}
        </>}

        <Head>What this phone can do</Head>
        <Line>Put a setup into Le Mans Ultimate.</Line>
        <Line>Turn the overlays on and off.</Line>
        <Line>Show and speak a box call or a message to you or a teammate.</Line>
        <Muted style={{ marginTop: 8 }}>It cannot open files or start programs. It presses pit and overlay buttons only if you allow this phone on your PC.</Muted>

        <Head>Turn it off</Head>
        <Muted style={{ paddingBottom: gutter }}>On your PC, open Settings, then Application, and switch off Phone companion. Your PC stops answering this phone straight away. The button board has its own switch there.</Muted>
      </View>
    </Screen>
  );
}
